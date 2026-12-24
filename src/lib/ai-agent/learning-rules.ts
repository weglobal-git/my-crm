import 'server-only';

import { Prisma } from '@prisma/client';
import prisma from '@/lib/prisma';
import type { PipelineActor } from '@/lib/pipeline-security';
import {
  computeRuleApprovalRate,
  isRuleEligibleForAutoExecute,
  normalizeLearningPattern,
  stepTypeToLearningCategory,
  type AgentLearningRuleDTO,
  type AiActionStepType,
  type AiLearningRuleCategory,
  type AiLearningRuleStatus,
  type AiStepPayload,
} from './types';
import {
  extractPrimaryStepPayloadText,
  isInternalTelemetryPattern,
} from './learning-policy';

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
 * Layer 1 (Clean Telemetry Capture — Zero Prompt Pollution):
 * - Immediately updates trust counters on applied ACTIVE rules (+approve / +edit / +reject).
 * - Tracks internal baseline approval metrics for Auto-Execute eligibility (never injected as prompt prose).
 * - Leaves raw edit diffs & skip/reject signals on AgentActionStep (consolidatedAt = null)
 *   so Layer 4 Dynamic Few-Shot learns immediately and Layer 2 LLM Consolidator distills
 *   reusable, conflict-free Playbook rules without bloating prompts with one-off edits.
 */
export async function recordStepLearningFeedback(params: {
  companyId: string | null;
  departmentId: string | null;
  actorId: string;
  actionType: AiActionStepType;
  proposedPayload: AiStepPayload;
  finalPayload: AiStepPayload | null;
  approved: boolean;
  wasEdited: boolean;
  appliedRuleIds: string[];
  cancelReasonTag?: string | null;
}) {
  const category = stepTypeToLearningCategory(params.actionType);
  const now = new Date();

  if (params.appliedRuleIds.length > 0) {
    const validIds = params.appliedRuleIds.slice(0, 12);
    if (params.approved && !params.wasEdited) {
      await prisma.agentLearningRule.updateMany({
        where: { id: { in: validIds }, category, status: 'ACTIVE' },
        data: { approveCount: { increment: 1 }, lastUsedAt: now },
      });
    } else if (params.approved && params.wasEdited) {
      await prisma.agentLearningRule.updateMany({
        where: { id: { in: validIds }, category, status: 'ACTIVE' },
        data: { editCount: { increment: 1 }, lastUsedAt: now },
      });
    } else {
      await prisma.agentLearningRule.updateMany({
        where: { id: { in: validIds }, category, status: 'ACTIVE' },
        data: { rejectCount: { increment: 1 }, lastUsedAt: now },
      });
    }
  }

  if (params.approved && !params.wasEdited) {
    const scopeKey = params.companyId
      ? `COMPANY:${params.companyId}`
      : params.departmentId
      ? `DEPT:${params.departmentId}`
      : 'GLOBAL';
    const baselinePattern = normalizeLearningPattern(`baseline ${params.actionType}`);
    const existing = await prisma.agentLearningRule.findUnique({
      where: {
        scopeKey_category_normalizedPattern: {
          scopeKey,
          category,
          normalizedPattern: baselinePattern,
        },
      },
    });
    const exampleText = extractPrimaryStepPayloadText(params.proposedPayload).slice(0, 180);
    if (existing) {
      const prevExamples = parseRawExamples(existing.rawExamples);
      const nextExamples =
        exampleText && !prevExamples.includes(exampleText)
          ? [exampleText, ...prevExamples].slice(0, 5)
          : prevExamples;
      await prisma.agentLearningRule.update({
        where: { id: existing.id },
        data: {
          approveCount: { increment: 1 },
          rawExamples: nextExamples as unknown as Prisma.InputJsonValue,
          lastUsedAt: now,
        },
      });
    } else {
      await prisma.agentLearningRule.create({
        data: {
          scopeKey,
          companyId: params.companyId,
          departmentId: params.companyId ? null : params.departmentId,
          category,
          status: 'ACTIVE',
          normalizedPattern: baselinePattern,
          instructionText: `สถิติความแม่นยำพื้นฐานของ ${params.actionType} (Internal Telemetry)`,
          rawExamples: (exampleText ? [exampleText] : []) as unknown as Prisma.InputJsonValue,
          approveCount: 1,
          editCount: 0,
          rejectCount: 0,
          createdById: params.actorId,
          lastUsedAt: now,
        },
      });
    }
  }
}

/**
 * Lists ACTIVE and PROPOSED rules for the AI Agent Memory drawer (Commercial 4-Layer Playbook).
 */
export async function listAgentLearningRulesForActor(params?: {
  companyId?: string | null;
  search?: string;
  includeRetired?: boolean;
}): Promise<AgentLearningRuleDTO[]> {
  const where: Prisma.AgentLearningRuleWhereInput = {
    status: params?.includeRetired
      ? { in: ['ACTIVE', 'PROPOSED', 'SUPERSEDED', 'ARCHIVED'] }
      : { in: ['ACTIVE', 'PROPOSED'] },
  };
  if (params?.companyId) {
    where.scopeKey = { in: [`COMPANY:${params.companyId}`, 'GLOBAL'] };
  }
  if (params?.search && params.search.trim()) {
    const q = params.search.trim();
    where.OR = [
      { instructionText: { contains: q, mode: 'insensitive' } },
      { normalizedPattern: { contains: q, mode: 'insensitive' } },
      { sourceSummary: { contains: q, mode: 'insensitive' } },
    ];
  }

  const rows = await prisma.agentLearningRule.findMany({
    where,
    orderBy: [{ status: 'desc' }, { isPinned: 'desc' }, { approveCount: 'desc' }, { lastUsedAt: 'desc' }],
    take: 160,
    include: {
      company: { select: { id: true, name: true, displayName: true } },
      department: { select: { id: true, name: true } },
    },
  });

  const visibleRows = rows.filter(
    (r) =>
      !isInternalTelemetryPattern(r.normalizedPattern) ||
      r.autoExecuteEnabled ||
      r.approveCount + r.editCount >= 10
  );

  const supersededIds = Array.from(
    new Set(
      visibleRows
        .map((r) => r.supersedesRuleId)
        .filter((id): id is string => Boolean(id))
    )
  );
  const supersededMap = new Map<string, string>();
  if (supersededIds.length > 0) {
    const oldRules = await prisma.agentLearningRule.findMany({
      where: { id: { in: supersededIds } },
      select: { id: true, instructionText: true },
    });
    for (const old of oldRules) {
      supersededMap.set(old.id, old.instructionText);
    }
  }

  return visibleRows.map((r) => {
    const category = r.category as AiLearningRuleCategory;
    return {
      id: r.id,
      scopeKey: r.scopeKey,
      companyId: r.companyId,
      companyName: r.company ? r.company.displayName || r.company.name : null,
      departmentId: r.departmentId,
      departmentName: r.department?.name ?? null,
      category,
      status: r.status as AiLearningRuleStatus,
      normalizedPattern: r.normalizedPattern,
      instructionText: r.instructionText,
      sourceSummary: r.sourceSummary ?? null,
      supersedesRuleId: r.supersedesRuleId ?? null,
      supersedesRuleText: r.supersedesRuleId ? supersededMap.get(r.supersedesRuleId) ?? null : null,
      preferredPayload: r.preferredPayloadJson ? parseJsonObject(r.preferredPayloadJson) : null,
      rawExamples: parseRawExamples(r.rawExamples),
      approveCount: r.approveCount,
      editCount: r.editCount,
      rejectCount: r.rejectCount,
      approvalRatePct: computeRuleApprovalRate(r.approveCount, r.editCount, r.rejectCount),
      isPinned: r.isPinned,
      autoExecuteEnabled: category === 'REPLY_STYLE' ? false : r.autoExecuteEnabled,
      eligibleForAutoExecute: isRuleEligibleForAutoExecute(
        category,
        r.approveCount,
        r.editCount,
        r.rejectCount
      ),
      reviewedAt: r.reviewedAt ? r.reviewedAt.toISOString() : null,
      lastUsedAt: r.lastUsedAt.toISOString(),
    };
  });
}

export async function createManualAgentLearningRuleForActor(
  actor: PipelineActor,
  input: {
    scope: 'GLOBAL' | 'COMPANY';
    companyId?: string | null;
    category: AiLearningRuleCategory;
    instructionText: string;
    isPinned?: boolean;
  }
): Promise<AgentLearningRuleDTO> {
  const cleanInstruction = input.instructionText.trim();
  if (!cleanInstruction) throw new Error('กรุณาระบุกฎหรือคำแนะนำที่ต้องการให้ AI จดจำ');

  const scopeKey =
    input.scope === 'COMPANY' && input.companyId ? `COMPANY:${input.companyId}` : 'GLOBAL';
  const normalizedPattern = normalizeLearningPattern(cleanInstruction.slice(0, 80));
  const nowTs = new Date();

  const created = await prisma.agentLearningRule.upsert({
    where: {
      scopeKey_category_normalizedPattern: {
        scopeKey,
        category: input.category,
        normalizedPattern,
      },
    },
    update: {
      instructionText: cleanInstruction,
      status: 'ACTIVE',
      isPinned: input.isPinned ?? true,
      sourceSummary: 'กฎ Playbook ที่ตั้งโดยผู้ดูแลระบบ',
      reviewedById: actor.id,
      reviewedAt: nowTs,
      lastUsedAt: nowTs,
    },
    create: {
      scopeKey,
      companyId: scopeKey.startsWith('COMPANY:') ? input.companyId : null,
      category: input.category,
      status: 'ACTIVE',
      normalizedPattern,
      instructionText: cleanInstruction,
      sourceSummary: 'กฎ Playbook ที่ตั้งโดยผู้ดูแลระบบ',
      rawExamples: [],
      isPinned: input.isPinned ?? true,
      createdById: actor.id,
      reviewedById: actor.id,
      reviewedAt: nowTs,
    },
    include: {
      company: { select: { id: true, name: true, displayName: true } },
      department: { select: { id: true, name: true } },
    },
  });

  const category = created.category as AiLearningRuleCategory;
  return {
    id: created.id,
    scopeKey: created.scopeKey,
    companyId: created.companyId,
    companyName: created.company ? created.company.displayName || created.company.name : null,
    departmentId: created.departmentId,
    departmentName: created.department?.name ?? null,
    category,
    status: created.status as AiLearningRuleStatus,
    normalizedPattern: created.normalizedPattern,
    instructionText: created.instructionText,
    sourceSummary: created.sourceSummary ?? null,
    supersedesRuleId: created.supersedesRuleId ?? null,
    supersedesRuleText: null,
    preferredPayload: null,
    rawExamples: parseRawExamples(created.rawExamples),
    approveCount: created.approveCount,
    editCount: created.editCount,
    rejectCount: created.rejectCount,
    approvalRatePct: computeRuleApprovalRate(
      created.approveCount,
      created.editCount,
      created.rejectCount
    ),
    isPinned: created.isPinned,
    autoExecuteEnabled: false,
    eligibleForAutoExecute: false,
    reviewedAt: created.reviewedAt ? created.reviewedAt.toISOString() : null,
    lastUsedAt: created.lastUsedAt.toISOString(),
  };
}

export async function updateAgentLearningRuleFlagsForActor(
  actor: PipelineActor,
  ruleId: string,
  updates: { isPinned?: boolean; autoExecuteEnabled?: boolean }
) {
  if (actor.role !== 'ADMIN' && actor.role !== 'MANAGEMENT') {
    throw new Error('Forbidden: Only Admin or Management can modify Agent Memory rules.');
  }

  const rule = await prisma.agentLearningRule.findUnique({ where: { id: ruleId } });
  if (!rule) throw new Error('Rule not found');

  let nextAutoExecute = rule.autoExecuteEnabled;
  if (updates.autoExecuteEnabled !== undefined) {
    if (updates.autoExecuteEnabled) {
      if (actor.role !== 'ADMIN') {
        throw new Error('Forbidden: Only Admin can enable Auto-Execute.');
      }
      if (
        !isRuleEligibleForAutoExecute(
          rule.category as AiLearningRuleCategory,
          rule.approveCount,
          rule.editCount,
          rule.rejectCount
        )
      ) {
        throw new Error(
          'กฎนี้ยังไม่ผ่านเกณฑ์เปิด Auto-Execute (ต้องไม่ใช่ข้อความส่งลูกค้า และมี Approval ≥ 90% อย่างน้อย 20 ครั้ง)'
        );
      }
      nextAutoExecute = true;
    } else {
      nextAutoExecute = false;
    }
  }

  return prisma.agentLearningRule.update({
    where: { id: ruleId },
    data: {
      ...(updates.isPinned !== undefined ? { isPinned: updates.isPinned } : {}),
      autoExecuteEnabled: nextAutoExecute,
    },
    select: { id: true, isPinned: true, autoExecuteEnabled: true },
  });
}

export async function deleteAgentLearningRuleForActor(actor: PipelineActor, ruleId: string) {
  if (actor.role !== 'ADMIN' && actor.role !== 'MANAGEMENT') {
    throw new Error('Forbidden: Only Admin or Management can delete Agent Memory rules.');
  }
  await prisma.agentLearningRule.delete({ where: { id: ruleId } });
  return { success: true, deletedId: ruleId };
}
