import 'server-only';

import { Prisma } from '@prisma/client';
import prisma from '@/lib/prisma';
import { aiGateway } from '@/lib/ai/gateway';
import { GoogleGeminiAdapter } from '@/lib/ai/adapters/gemini';
import type { PipelineActor } from '@/lib/pipeline-security';
import {
  normalizeLearningPattern,
  stepTypeToLearningCategory,
  type AiActionStepType,
  type AiMemoryConsolidationResult,
} from './types';
import {
  extractPrimaryStepPayloadText,
  formatDynamicFewShotPromptBlock,
  isInternalTelemetryPattern,
  rankAndSelectFewShotExamples,
  validateConsolidationDecision,
  type FewShotStepCandidate,
  type RawConsolidationDecision,
} from './learning-policy';

aiGateway.registerAdapter('GOOGLE_GEMINI', new GoogleGeminiAdapter());

function parseJsonObject(val: unknown): Record<string, unknown> {
  if (val && typeof val === 'object' && !Array.isArray(val)) {
    return val as Record<string, unknown>;
  }
  return {};
}

function parseRawExamples(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    .map((v) => v.trim())
    .slice(0, 5);
}

/**
 * Layer 4 (Dynamic Few-Shot Retrieval):
 * Fetches recent real APPROVED / EDITED_APPROVED steps and selects the 2–3 most relevant
 * examples for the current deal so AI adopts team tone/style immediately.
 */
export async function fetchDynamicFewShotPromptBlock(params: {
  companyId: string | null;
  dealType: string | null;
  hasInteractiveChat: boolean;
  hasNewEventInput: boolean;
}): Promise<string> {
  const ninetyDaysAgo = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000);

  const recentSteps = await prisma.agentActionStep.findMany({
    where: {
      status: { in: ['EDITED_APPROVED', 'APPROVED'] },
      updatedAt: { gte: ninetyDaysAgo },
    },
    orderBy: { updatedAt: 'desc' },
    take: 45,
    select: {
      id: true,
      actionType: true,
      status: true,
      proposedPayloadJson: true,
      finalPayloadJson: true,
      updatedAt: true,
      plan: {
        select: {
          opportunity: {
            select: {
              companyId: true,
              type: true,
              company: { select: { name: true, displayName: true } },
            },
          },
        },
      },
    },
  });

  const candidates: FewShotStepCandidate[] = recentSteps.map((s) => ({
    id: s.id,
    actionType: s.actionType as AiActionStepType,
    status: s.status as 'APPROVED' | 'EDITED_APPROVED',
    proposedPayload: parseJsonObject(s.proposedPayloadJson),
    finalPayload: s.finalPayloadJson ? parseJsonObject(s.finalPayloadJson) : null,
    companyId: s.plan.opportunity.companyId,
    companyName:
      s.plan.opportunity.company?.displayName || s.plan.opportunity.company?.name || null,
    dealType: s.plan.opportunity.type,
    updatedAt: s.updatedAt,
  }));

  const selected = rankAndSelectFewShotExamples(candidates, {
    companyId: params.companyId,
    dealType: params.dealType,
    hasInteractiveChat: params.hasInteractiveChat,
    hasNewEventInput: params.hasNewEventInput,
  });

  return formatDynamicFewShotPromptBlock(selected);
}

const MEMORY_CONSOLIDATION_SCHEMA = {
  type: 'object',
  properties: {
    decisions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: ['IGNORE', 'REINFORCE', 'MERGE', 'PROPOSE_NEW', 'SUPERSEDE'],
          },
          targetRuleId: {
            type: 'string',
            nullable: true,
            description: 'ID ของกฎเดิม (ต้องระบุเมื่อ action เป็น REINFORCE, MERGE หรือ SUPERSEDE)',
          },
          scopeKey: {
            type: 'string',
            description: 'เลือกจาก Scope ที่อนุญาตเท่านั้น (GLOBAL หรือ COMPANY:<id> หรือ DEPT:<id>)',
          },
          category: {
            type: 'string',
            enum: [
              'ACTIVITY_SUMMARY',
              'DUE_DATE_RULE',
              'TODO_RULE',
              'STAGE_RULE',
              'QUOTATION_RULE',
              'REPLY_STYLE',
              'ROUTING_RULE',
              'RISK_RULE',
            ],
          },
          instructionText: {
            type: 'string',
            nullable: true,
            description:
              'กฎที่กลั่นกรองแล้ว กระชับ 1-2 ประโยค นำไปใช้ซ้ำได้จริง ห้ามใส่ชื่อวัน/ชื่อดีลเฉพาะกิจ (ไม่ต้องระบุถ้า IGNORE/REINFORCE)',
          },
          reason: {
            type: 'string',
            description: 'เหตุผลสั้นๆ ภาษาไทยว่าทำไมจึงเสนอ/รวม/แทนที่กฎนี้',
          },
          exampleSnippet: {
            type: 'string',
            nullable: true,
          },
        },
        required: ['action', 'scopeKey', 'category', 'reason'],
      },
    },
  },
  required: ['decisions'],
};

interface ConsolidationJudgeResponse {
  decisions: RawConsolidationDecision[];
}

/**
 * Layer 2 (LLM Memory Consolidator & Conflict Arbitrator):
 * Periodically (or on-demand) inspects raw unconsolidated edits/skips/cancellations,
 * filters out one-off noise, resolves contradictions against ACTIVE Playbook rules,
 * and queues clean PROPOSED rules for 1-click Admin/Management approval.
 */
export async function consolidateAgentLearningMemory(options?: {
  minUnconsolidatedSignals?: number;
  actorId?: string | null;
  companyId?: string | null;
  force?: boolean;
}): Promise<AiMemoryConsolidationResult> {
  const minSignals = options?.minUnconsolidatedSignals ?? 3;
  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

  const stepWhere: Prisma.AgentActionStepWhereInput = {
    consolidatedAt: null,
    status: { in: ['EDITED_APPROVED', 'SKIPPED', 'REJECTED'] },
    updatedAt: { gte: thirtyDaysAgo },
    ...(options?.companyId
      ? { plan: { opportunity: { companyId: options.companyId } } }
      : {}),
  };

  const planWhere: Prisma.AgentActionPlanWhereInput = {
    consolidatedAt: null,
    status: 'CANCELLED',
    updatedAt: { gte: thirtyDaysAgo },
    steps: { none: {} },
    ...(options?.companyId ? { opportunity: { companyId: options.companyId } } : {}),
  };

  const [rawSteps, rawCancelledAdvicePlans] = await Promise.all([
    prisma.agentActionStep.findMany({
      where: stepWhere,
      orderBy: { updatedAt: 'desc' },
      take: 30,
      select: {
        id: true,
        actionType: true,
        status: true,
        proposedPayloadJson: true,
        finalPayloadJson: true,
        updatedAt: true,
        plan: {
          select: {
            cancelReasonTag: true,
            opportunity: {
              select: {
                topic: true,
                type: true,
                companyId: true,
                aiInboxDepartmentId: true,
                company: { select: { name: true, displayName: true } },
                stage: { select: { name: true } },
                owner: { select: { departments: { select: { id: true } } } },
              },
            },
          },
        },
      },
    }),
    prisma.agentActionPlan.findMany({
      where: planWhere,
      orderBy: { updatedAt: 'desc' },
      take: 15,
      select: {
        id: true,
        summaryHeadline: true,
        humanAdviceJson: true,
        cancelReasonTag: true,
        updatedAt: true,
        opportunity: {
          select: {
            topic: true,
            type: true,
            companyId: true,
            aiInboxDepartmentId: true,
            company: { select: { name: true, displayName: true } },
            stage: { select: { name: true } },
            owner: { select: { departments: { select: { id: true } } } },
          },
        },
      },
    }),
  ]);

  const totalSignals = rawSteps.length + rawCancelledAdvicePlans.length;
  if (totalSignals === 0) {
    return {
      inspectedStepCount: 0,
      inspectedPlanCount: 0,
      ignoredCount: 0,
      reinforcedCount: 0,
      proposedCount: 0,
      supersededProposalCount: 0,
      skippedReason: 'NO_NEW_SIGNALS',
    };
  }

  if (!options?.force && totalSignals < minSignals) {
    return {
      inspectedStepCount: 0,
      inspectedPlanCount: 0,
      ignoredCount: 0,
      reinforcedCount: 0,
      proposedCount: 0,
      supersededProposalCount: 0,
      skippedReason: 'BELOW_MIN_THRESHOLD',
    };
  }

  const apiKey =
    process.env.GOOGLE_GEMINI_API_KEY ||
    process.env.GEMINI_API_KEY ||
    process.env.GOOGLE_API_KEY ||
    '';
  if (!apiKey.trim()) {
    return {
      inspectedStepCount: 0,
      inspectedPlanCount: 0,
      ignoredCount: 0,
      reinforcedCount: 0,
      proposedCount: 0,
      supersededProposalCount: 0,
      skippedReason: 'GEMINI_KEY_MISSING',
    };
  }

  const allowedScopeKeys = new Set<string>(['GLOBAL']);
  const companyMap = new Map<string, string>();
  const registerOppScopes = (opp: {
    companyId: string | null;
    aiInboxDepartmentId: string | null;
    company: { name: string; displayName: string | null } | null;
    owner: { departments: Array<{ id: string }> };
  }) => {
    if (opp.companyId) {
      allowedScopeKeys.add(`COMPANY:${opp.companyId}`);
      companyMap.set(opp.companyId, opp.company?.displayName || opp.company?.name || opp.companyId);
    }
    if (opp.aiInboxDepartmentId) {
      allowedScopeKeys.add(`DEPT:${opp.aiInboxDepartmentId}`);
    }
    for (const d of opp.owner.departments) {
      allowedScopeKeys.add(`DEPT:${d.id}`);
    }
  };

  for (const s of rawSteps) registerOppScopes(s.plan.opportunity);
  for (const p of rawCancelledAdvicePlans) registerOppScopes(p.opportunity);

  const existingRulesRaw = await prisma.agentLearningRule.findMany({
    where: {
      scopeKey: { in: Array.from(allowedScopeKeys) },
      status: { in: ['ACTIVE', 'PROPOSED'] },
    },
    orderBy: [{ status: 'asc' }, { isPinned: 'desc' }, { lastUsedAt: 'desc' }],
    take: 45,
    select: {
      id: true,
      scopeKey: true,
      category: true,
      status: true,
      normalizedPattern: true,
      instructionText: true,
      approveCount: true,
      editCount: true,
      rejectCount: true,
      rawExamples: true,
    },
  });

  const existingPlaybookRules = existingRulesRaw.filter(
    (r) => !isInternalTelemetryPattern(r.normalizedPattern)
  );
  const validRuleIds = new Set(existingPlaybookRules.map((r) => r.id));
  const ruleById = new Map(existingPlaybookRules.map((r) => [r.id, r]));

  const traceLines: string[] = [];
  for (const s of rawSteps) {
    const opp = s.plan.opportunity;
    const scopeHint = opp.companyId ? `COMPANY:${opp.companyId}` : 'GLOBAL';
    const proposedText = extractPrimaryStepPayloadText(parseJsonObject(s.proposedPayloadJson)).slice(
      0,
      160
    );
    const finalText = extractPrimaryStepPayloadText(parseJsonObject(s.finalPayloadJson)).slice(
      0,
      160
    );
    const cat = stepTypeToLearningCategory(s.actionType as AiActionStepType);
    if (s.status === 'EDITED_APPROVED') {
      traceLines.push(
        `- [EDIT | ${cat} | ${scopeHint} | ${opp.type}/${opp.stage?.name || '-'}] เดิม: "${proposedText}" => ทีมแก้เป็น: "${finalText}"`
      );
    } else {
      traceLines.push(
        `- [${s.status} | ${cat} | ${scopeHint} | ${opp.type}/${opp.stage?.name || '-'}${
          s.plan.cancelReasonTag ? ` | reason=${s.plan.cancelReasonTag}` : ''
        }] ทีมตัดออก/ปฏิเสธ: "${proposedText}"`
      );
    }
  }

  for (const p of rawCancelledAdvicePlans) {
    const opp = p.opportunity;
    const scopeHint = opp.companyId ? `COMPANY:${opp.companyId}` : 'GLOBAL';
    const adviceObj = parseJsonObject(p.humanAdviceJson);
    const rec =
      typeof adviceObj.recommendedAction === 'string'
        ? adviceObj.recommendedAction.slice(0, 140)
        : p.summaryHeadline.slice(0, 140);
    traceLines.push(
      `- [ADVICE_REJECTED | TODO_RULE | ${scopeHint} | ${opp.type}/${opp.stage?.name || '-'}${
        p.cancelReasonTag ? ` | reason=${p.cancelReasonTag}` : ''
      }] ทีมปิด/ปฏิเสธคำแนะนำ: "${rec}"`
    );
  }

  const activeRulesSummary =
    existingPlaybookRules.length === 0
      ? '(ยังไม่มีกฎใน Playbook)'
      : existingPlaybookRules
          .map(
            (r) =>
              `- id="${r.id}" [${r.status} | ${r.scopeKey} | ${r.category} | ✓${r.approveCount} ✎${r.editCount} ✕${r.rejectCount}] ${r.instructionText}`
          )
          .join('\n');

  const systemInstruction = `คุณคือ "AI Memory Consolidator & Conflict Arbitrator" สำหรับระบบ SB Interlab Sales CRM
หน้าที่ของคุณคือคัดกรอง Raw Feedback (การแก้ไข / ตัด Step / ปฏิเสธของทีมขาย) ให้กลายเป็น Playbook ความจำที่สะอาด กระชับ ไม่ซ้ำซ้อน และไม่ขัดแย้งกันเอง

กติกาการตัดสิน (ต้องเข้มงวดเหมือนระบบระดับ Commercial):
1. IGNORE: หากเป็นการแก้ไขข้อมูลเฉพาะเคส (เช่น แก้ตัวเลข วันที่ ชื่อคน ชื่อสินค้าเฉพาะใบ แก้คำผิดเล็กน้อย หรือเกิดขึ้นครั้งเดียวแบบไม่เป็นหลักการทั่วไป) ให้ IGNORE เสมอ ห้ามสร้างกฎขยะ
2. REINFORCE: หาก Feedback สอดคล้องกับกฎ ACTIVE ที่มีอยู่แล้ว ให้ตอบ REINFORCE พร้อม targetRuleId นั้น
3. MERGE: หาก Feedback ช่วยขยาย/ทำให้กฎ ACTIVE เดิมคมชัดขึ้น (โดยไม่ขัดแย้ง) ให้ตอบ MERGE พร้อม targetRuleId และเขียน instructionText ใหม่ที่รวมความหมายไว้ในกฎเดียว (1-2 ประโยค)
4. SUPERSEDE: หากพฤติกรรมของทีมขาย **ขัดแย้งโดยตรง** กับกฎ ACTIVE เดิม (เช่น กฎเดิมบอกให้ทำ A แต่ทีมแก้เป็น B หรือตัด A ทิ้งซ้ำๆ) ให้ตอบ SUPERSEDE พร้อม targetRuleId ของกฎเดิมที่ขัดแย้ง และเขียน instructionText ใหม่ที่ถูกต้อง
5. PROPOSE_NEW: สร้างกฎใหม่เฉพาะเมื่อเห็นหลักการ/สไตล์/กติกาที่นำไปใช้ซ้ำได้จริงกับลูกค้าเจ้านี้ (COMPANY:<id>) หรือทั้งทีม (GLOBAL) และยังไม่ซ้ำกับกฎเดิม
6. ห้ามสร้างมากกว่า 5 decisions ใน 1 รอบ — เน้นคุณภาพและความกระชับ ภาษาไทยชัดเจน`;

  const prompt = `Scope Keys ที่อนุญาต:
${Array.from(allowedScopeKeys)
  .map((k) => {
    if (k.startsWith('COMPANY:')) {
      const cid = k.slice('COMPANY:'.length);
      return `- ${k} (${companyMap.get(cid) || cid})`;
    }
    return `- ${k}`;
  })
  .join('\n')}

กฎที่มีอยู่ใน Playbook ปัจจุบัน:
${activeRulesSummary}

รายการ Feedback ใหม่ที่ยังไม่เคยผ่านการกลั่นกรอง (${totalSignals} รายการ):
${traceLines.join('\n')}

กรุณาวิเคราะห์และส่งออกเป็น JSON ตาม Schema`;

  const adapter = aiGateway.getAdapter('GOOGLE_GEMINI');
  let judgeRes;
  try {
    judgeRes = await adapter.generateStructured<ConsolidationJudgeResponse>({
      providerKey: 'GOOGLE_GEMINI',
      modelId: 'gemini-2.5-flash',
      usageFeature: 'memory_consolidator',
      secretKey: apiKey,
      systemInstruction,
      prompt,
      schema: MEMORY_CONSOLIDATION_SCHEMA,
      temperature: 0.15,
      maxOutputTokens: 900,
      timeoutMs: 25000,
    });
  } catch (err) {
    console.warn('[AI-MEMORY-CONSOLIDATOR] gemini-2.5-flash failed, trying 3.1-flash-lite:', err);
    judgeRes = await adapter.generateStructured<ConsolidationJudgeResponse>({
      providerKey: 'GOOGLE_GEMINI',
      modelId: 'gemini-3.1-flash-lite',
      usageFeature: 'memory_consolidator',
      secretKey: apiKey,
      systemInstruction,
      prompt,
      schema: MEMORY_CONSOLIDATION_SCHEMA,
      temperature: 0.15,
      maxOutputTokens: 900,
      timeoutMs: 25000,
    });
  }

  const rawDecisions = Array.isArray(judgeRes?.data?.decisions)
    ? judgeRes.data.decisions.slice(0, 6)
    : [];

  let ignoredCount = 0;
  let reinforcedCount = 0;
  let proposedCount = 0;
  let supersededProposalCount = 0;
  const now = new Date();

  for (const rawDec of rawDecisions) {
    const validated = validateConsolidationDecision(rawDec, validRuleIds, allowedScopeKeys);
    if (!validated) continue;

    if (validated.action === 'IGNORE') {
      ignoredCount += 1;
      continue;
    }

    if (validated.action === 'REINFORCE' && validated.targetRuleId) {
      const targetRule = ruleById.get(validated.targetRuleId);
      if (!targetRule) continue;
      const prevExamples = parseRawExamples(targetRule.rawExamples);
      const nextExamples =
        validated.exampleSnippet && !prevExamples.includes(validated.exampleSnippet)
          ? [validated.exampleSnippet, ...prevExamples].slice(0, 5)
          : prevExamples;

      await prisma.agentLearningRule.update({
        where: { id: targetRule.id },
        data: {
          approveCount: { increment: 1 },
          rawExamples: nextExamples as unknown as Prisma.InputJsonValue,
          lastUsedAt: now,
        },
      });
      reinforcedCount += 1;
      continue;
    }

    // PROPOSE_NEW, MERGE, or SUPERSEDE -> queue cleanly as PROPOSED for 1-click Admin/Manager approval
    const companyId = validated.scopeKey.startsWith('COMPANY:')
      ? validated.scopeKey.slice('COMPANY:'.length)
      : null;
    const departmentId = validated.scopeKey.startsWith('DEPT:')
      ? validated.scopeKey.slice('DEPT:'.length)
      : null;

    const basePattern = normalizeLearningPattern(validated.instructionText.slice(0, 80));
    if (!basePattern) continue;

    const existingSamePattern = await prisma.agentLearningRule.findUnique({
      where: {
        scopeKey_category_normalizedPattern: {
          scopeKey: validated.scopeKey,
          category: validated.category,
          normalizedPattern: basePattern,
        },
      },
      select: { id: true, status: true, rawExamples: true },
    });

    if (existingSamePattern && existingSamePattern.status === 'ACTIVE') {
      // Already active with essentially the same pattern — reinforce instead of duplicating
      await prisma.agentLearningRule.update({
        where: { id: existingSamePattern.id },
        data: { approveCount: { increment: 1 }, lastUsedAt: now },
      });
      reinforcedCount += 1;
      continue;
    }

    const supersedesRuleId =
      validated.action === 'MERGE' || validated.action === 'SUPERSEDE'
        ? validated.targetRuleId
        : null;

    const summaryPrefix =
      validated.action === 'SUPERSEDE'
        ? 'แก้กฎขัดแย้ง (แทนที่กฎเดิม): '
        : validated.action === 'MERGE'
        ? 'รวมกฎให้กระชับขึ้น: '
        : 'สรุปจากรูปแบบการใช้งานทีม: ';
    const sourceSummary = `${summaryPrefix}${validated.reason}`.slice(0, 260);

    // If a PROPOSED rule already exists replacing the same targetRuleId, refresh it instead of creating duplicates
    const existingPendingForTarget = supersedesRuleId
      ? await prisma.agentLearningRule.findFirst({
          where: { status: 'PROPOSED', supersedesRuleId },
          select: { id: true, rawExamples: true },
        })
      : null;

    if (existingPendingForTarget) {
      const prevEx = parseRawExamples(existingPendingForTarget.rawExamples);
      const nextEx =
        validated.exampleSnippet && !prevEx.includes(validated.exampleSnippet)
          ? [validated.exampleSnippet, ...prevEx].slice(0, 5)
          : prevEx;
      await prisma.agentLearningRule.update({
        where: { id: existingPendingForTarget.id },
        data: {
          instructionText: validated.instructionText,
          sourceSummary,
          rawExamples: nextEx as unknown as Prisma.InputJsonValue,
          lastUsedAt: now,
        },
      });
      proposedCount += 1;
      if (validated.action === 'SUPERSEDE') supersededProposalCount += 1;
      continue;
    }

    if (existingSamePattern) {
      // Update existing PROPOSED / SUPERSEDED / ARCHIVED row cleanly
      const prevEx = parseRawExamples(existingSamePattern.rawExamples);
      const nextEx =
        validated.exampleSnippet && !prevEx.includes(validated.exampleSnippet)
          ? [validated.exampleSnippet, ...prevEx].slice(0, 5)
          : prevEx;
      await prisma.agentLearningRule.update({
        where: { id: existingSamePattern.id },
        data: {
          status: 'PROPOSED',
          instructionText: validated.instructionText,
          sourceSummary,
          supersedesRuleId,
          rawExamples: nextEx as unknown as Prisma.InputJsonValue,
          lastUsedAt: now,
        },
      });
    } else {
      await prisma.agentLearningRule.create({
        data: {
          scopeKey: validated.scopeKey,
          companyId,
          departmentId,
          category: validated.category,
          status: 'PROPOSED',
          normalizedPattern: basePattern,
          instructionText: validated.instructionText,
          sourceSummary,
          supersedesRuleId,
          rawExamples: (validated.exampleSnippet
            ? [validated.exampleSnippet]
            : []) as unknown as Prisma.InputJsonValue,
          approveCount: 0,
          editCount: 0,
          rejectCount: 0,
          isPinned: false,
          autoExecuteEnabled: false,
          createdById: options?.actorId ?? null,
          lastUsedAt: now,
        },
      });
    }

    proposedCount += 1;
    if (validated.action === 'SUPERSEDE') {
      supersededProposalCount += 1;
    }
  }

  // Mark all inspected traces as consolidated so they are never processed twice
  await Promise.all([
    rawSteps.length > 0
      ? prisma.agentActionStep.updateMany({
          where: { id: { in: rawSteps.map((s) => s.id) } },
          data: { consolidatedAt: now },
        })
      : Promise.resolve(),
    rawCancelledAdvicePlans.length > 0
      ? prisma.agentActionPlan.updateMany({
          where: { id: { in: rawCancelledAdvicePlans.map((p) => p.id) } },
          data: { consolidatedAt: now },
        })
      : Promise.resolve(),
  ]);

  return {
    inspectedStepCount: rawSteps.length,
    inspectedPlanCount: rawCancelledAdvicePlans.length,
    ignoredCount,
    reinforcedCount,
    proposedCount,
    supersededProposalCount,
  };
}

/**
 * Admin / Management 1-click approval or dismissal for a PROPOSED rule.
 * Approving a rule with `supersedesRuleId` atomically marks the old conflicting/merged rule SUPERSEDED.
 */
export async function reviewProposedAgentLearningRuleForActor(
  actor: PipelineActor,
  input: {
    ruleId: string;
    decision: 'APPROVE' | 'DISMISS';
    editedInstructionText?: string;
  }
): Promise<{ success: boolean; supersededRuleId?: string | null; error?: string }> {
  if (actor.role !== 'ADMIN' && actor.role !== 'MANAGEMENT') {
    throw new Error('Forbidden: Only Admin or Management can review proposed AI memory rules.');
  }

  const rule = await prisma.agentLearningRule.findUnique({
    where: { id: input.ruleId },
    select: {
      id: true,
      scopeKey: true,
      category: true,
      status: true,
      instructionText: true,
      normalizedPattern: true,
      supersedesRuleId: true,
    },
  });

  if (!rule) {
    return { success: false, error: 'ไม่พบกฎความจำนี้' };
  }

  const now = new Date();

  if (input.decision === 'DISMISS') {
    await prisma.agentLearningRule.update({
      where: { id: rule.id },
      data: {
        status: 'ARCHIVED',
        reviewedById: actor.id,
        reviewedAt: now,
      },
    });
    return { success: true };
  }

  const nextInstruction = (input.editedInstructionText || rule.instructionText).trim();
  if (!nextInstruction) {
    return { success: false, error: 'ข้อความกฎต้องไม่ว่าง' };
  }

  const nextPattern =
    nextInstruction !== rule.instructionText
      ? normalizeLearningPattern(nextInstruction.slice(0, 80)) || rule.normalizedPattern
      : rule.normalizedPattern;

  await prisma.$transaction(async (tx) => {
    // If another rule in the same scope/category holds the target normalizedPattern,
    // supersede it and release the unique key safely before activating this rule.
    if (nextPattern !== rule.normalizedPattern) {
      const colliding = await tx.agentLearningRule.findMany({
        where: {
          scopeKey: rule.scopeKey,
          category: rule.category,
          normalizedPattern: nextPattern,
          id: { not: rule.id },
        },
        select: { id: true, normalizedPattern: true },
      });
      for (const old of colliding) {
        await tx.agentLearningRule.update({
          where: { id: old.id },
          data: {
            status: 'SUPERSEDED',
            normalizedPattern: `superseded_${old.id.slice(-6)}_${old.normalizedPattern}`.slice(
              0,
              120
            ),
            isPinned: false,
            autoExecuteEnabled: false,
            reviewedById: actor.id,
            reviewedAt: now,
          },
        });
      }
    }

    await tx.agentLearningRule.update({
      where: { id: rule.id },
      data: {
        status: 'ACTIVE',
        instructionText: nextInstruction,
        normalizedPattern: nextPattern,
        approveCount: { increment: 1 },
        reviewedById: actor.id,
        reviewedAt: now,
        lastUsedAt: now,
      },
    });

    if (rule.supersedesRuleId) {
      await tx.agentLearningRule.updateMany({
        where: { id: rule.supersedesRuleId },
        data: {
          status: 'SUPERSEDED',
          isPinned: false,
          autoExecuteEnabled: false,
          reviewedById: actor.id,
          reviewedAt: now,
        },
      });
    }
  });

  return { success: true, supersededRuleId: rule.supersedesRuleId };
}
