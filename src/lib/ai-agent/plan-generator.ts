import 'server-only';

import { Prisma } from '@prisma/client';
import prisma from '@/lib/prisma';
import { aiGateway } from '@/lib/ai/gateway';
import { GoogleGeminiAdapter } from '@/lib/ai/adapters/gemini';
import { notifyPrivatePipelineUpdate, type PipelineActor } from '@/lib/pipeline-security';
import { isLineMessagingConfigured } from '@/lib/line/line-messaging';
import {
  isNonRevenueGeneralTask,
  type AgentActionPlanDTO,
  type AiChannelPlatform,
  type AiLearningRuleCategory,
  type AiLearningRuleStatus,
  type AiSourcePreviewItem,
} from './types';
import { selectActivePlaybookRulesForPrompt } from './learning-policy';
import { fetchDynamicFewShotPromptBlock } from './memory-consolidator';
import { buildDealIntelligenceContext } from './context';
import {
  AI_ACTION_PLAN_SCHEMA,
  parseJsonObject,
  runBackgroundJob,
  serializePlan,
  type GeneratedPlanLlmResponse,
} from './plan-serialization';
import { buildPlanGenerationPrompt, buildVerifiedPlanSteps } from './plan-prompt-builder';
import { dispatchMobileLineOneClickApproval } from './plan-line-notifier';
import {
  evaluateTier1AutoLogEligibility,
  resolvePrimaryCustomerEmailForDraft,
  routeMessageAcrossAccountDeals,
  verifyEvidenceQuoteAgainstCorpus,
} from './automation/automation-policy';
import { getAiAutomationPolicy } from './automation/automation-config-server';
import { autoExecuteTier1ActivityLog } from './automation/tier1-auto-executor';
import { getCompanyHolidaysAction } from '@/lib/actions/holiday';
import { buildUpcomingBangkokCalendarHint } from '@/lib/pipeline/ai-queue/decision-options';

aiGateway.registerAdapter('GOOGLE_GEMINI', new GoogleGeminiAdapter());

/**
 * Generates a concrete Step 1, 2, 3... AgentActionPlan grounded in SB Interlab deal data,
 * Production Flow status, learned AgentLearningRules, Evidence-Grounding verification,
 * and 2-Stage Multi-Card Disambiguation.
 */
export async function generateDealAiActionPlanForActor(
  actor: PipelineActor,
  dealId: string,
  options?: {
    pastedChatText?: string;
    userInstruction?: string;
    triggerSource?: string;
    threadId?: string | null;
    sourceMessageIds?: string[];
    sourcePreviews?: AiSourcePreviewItem[];
    channelHint?: AiChannelPlatform;
  }
): Promise<{ success: boolean; plan?: AgentActionPlanDTO; skippedAsNoise?: boolean; error?: string }> {
  const apiKey =
    process.env.GOOGLE_GEMINI_API_KEY ||
    process.env.GEMINI_API_KEY ||
    process.env.GOOGLE_API_KEY ||
    '';
  if (!apiKey.trim()) {
    return { success: false, error: 'ยังไม่ได้ตั้งค่า GOOGLE_GEMINI_API_KEY ในระบบ' };
  }

  const [ctx, stages, automationPolicy, companyHolidays] = await Promise.all([
    buildDealIntelligenceContext(dealId, { gmailTimeoutMs: 3500, gmailBodyLimit: 600 }),
    prisma.pipelineStage.findMany({
      orderBy: { order: 'asc' },
      select: { id: true, name: true, order: true },
    }),
    getAiAutomationPolicy(),
    getCompanyHolidaysAction().catch(() => [] as string[]),
  ]);

  if (!ctx) {
    return { success: false, error: 'ไม่พบการ์ดดีลนี้' };
  }

  const { deal } = ctx;
  const pendingExtMessages = ctx.externalMessages
    .filter((m) => m.batchStatus === 'PENDING')
    .slice()
    .reverse();

  const newChatInput = (options?.pastedChatText || '').trim();
  const userInstruction = (options?.userInstruction || '').trim();
  const hasNewEventInput = Boolean(
    newChatInput || userInstruction || pendingExtMessages.length > 0
  );
  const activeInteractiveChannel =
    options?.channelHint === 'LINE_GROUP' || options?.channelHint === 'WHATSAPP_COEX'
      ? options.channelHint
      : ctx.boundChannels.find(
          (ch) => ch.platform === 'LINE_GROUP' || ch.platform === 'WHATSAPP_COEX'
        )?.platform ?? null;
  const allowExternalReplyStep = Boolean(activeInteractiveChannel);
  const hasRealGmailOrEmailRequest =
    (ctx.recentGmailThreads?.length ?? 0) > 0 ||
    /(?:email|gmail|เมล|อีเมล)/i.test(userInstruction);
  const draftEmailRecipient =
    !allowExternalReplyStep && hasRealGmailOrEmailRequest
      ? resolvePrimaryCustomerEmailForDraft(deal.company)
      : null;
  const latestGmailSubject = ctx.recentGmailThreads?.[0]?.subject ?? null;

  const scopeKeys: string[] = ['GLOBAL'];
  if (deal.companyId) scopeKeys.push(`COMPANY:${deal.companyId}`);
  for (const deptId of deal.owner?.departments?.map((d) => d.id) ?? []) {
    scopeKeys.push(`DEPT:${deptId}`);
  }

  const [learnedRules, dynamicFewShotBlock] = await Promise.all([
    prisma.agentLearningRule.findMany({
      where: { scopeKey: { in: scopeKeys }, status: 'ACTIVE' },
      orderBy: [{ isPinned: 'desc' }, { lastUsedAt: 'desc' }],
      take: 40,
    }),
    fetchDynamicFewShotPromptBlock({
      companyId: deal.companyId,
      dealType: deal.type,
      hasInteractiveChat: allowExternalReplyStep,
      hasNewEventInput,
    }).catch(() => ''),
  ]);

  const { positiveRules, negativeRules } = selectActivePlaybookRulesForPrompt(
    learnedRules.map((r) => ({
      ...r,
      category: r.category as AiLearningRuleCategory,
      status: r.status as AiLearningRuleStatus,
    })),
    { maxPositive: 12, maxNegative: 6 }
  );

  const activeRules = [...positiveRules, ...negativeRules];
  const rulesText = [
    `กฎ Playbook ที่ผ่านการคัดกรองและยืนยันแล้ว (ต้องทำตาม):\n${
      positiveRules.length === 0
        ? 'ยังไม่มีกฎเพิ่มเติม'
        : positiveRules
            .map((r) => `- [${r.scopeKey}/${r.category}${r.isPinned ? ' PINNED' : ''}] ${r.instructionText}`)
            .join('\n')
    }`,
    `สิ่งที่ทีมเคยปฏิเสธ/ห้ามทำซ้ำ:\n${
      negativeRules.length === 0
        ? 'ยังไม่มีรายการที่ทีมปฏิเสธ'
        : negativeRules
            .map((r) => `- [ห้ามทำซ้ำ · ${r.category} · ถูกปฏิเสธ ${r.rejectCount} ครั้ง] ${r.instructionText}`)
            .join('\n')
    }`,
    dynamicFewShotBlock,
  ]
    .filter(Boolean)
    .join('\n\n');

  const existingPendingPlan = await prisma.agentActionPlan.findFirst({
    where: { opportunityId: dealId, status: 'PENDING' },
    orderBy: { createdAt: 'desc' },
    select: { id: true, sourceMessageIds: true, summaryHeadline: true, createdAt: true },
  });

  const priorUnapprovedIds = (existingPendingPlan?.sourceMessageIds || []).filter(Boolean);
  const priorUnapprovedRows =
    priorUnapprovedIds.length > 0
      ? await prisma.externalMessage.findMany({
          where: { id: { in: priorUnapprovedIds } },
          orderBy: { occurredAt: 'asc' },
          take: 25,
          select: {
            id: true,
            threadId: true,
            senderType: true,
            senderDisplayName: true,
            textContent: true,
            transcriptOrOcr: true,
            occurredAt: true,
            thread: { select: { platform: true } },
          },
        })
      : [];

  const mergedById = new Map<
    string,
    {
      id: string;
      threadId: string;
      platform: AiChannelPlatform;
      senderType: string;
      senderDisplayName: string | null;
      textContent: string | null;
      transcriptOrOcr: string | null;
      occurredAt: Date;
    }
  >();

  for (const row of priorUnapprovedRows) {
    mergedById.set(row.id, { ...row, platform: row.thread.platform as AiChannelPlatform });
  }
  for (const m of pendingExtMessages) {
    mergedById.set(m.id, { ...m });
  }

  const rollingWindowMessages = Array.from(mergedById.values())
    .sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime())
    .slice(-35);

  const newPendingMessageIds = pendingExtMessages.map((m) => m.id);
  const effectiveSourceMessageIds = Array.from(
    new Set([...rollingWindowMessages.map((m) => m.id), ...(options?.sourceMessageIds ?? [])])
  );
  const isRollingMergeUpdate = Boolean(
    existingPendingPlan && (newPendingMessageIds.length > 0 || newChatInput)
  );

  const sourcePreviews: AiSourcePreviewItem[] =
    options?.sourcePreviews && options.sourcePreviews.length > 0 && !isRollingMergeUpdate
      ? options.sourcePreviews
      : newChatInput && rollingWindowMessages.length === 0
      ? [
          {
            senderType: 'CUSTOMER',
            senderName: deal.company?.displayName || deal.company?.name || 'Customer',
            text: newChatInput.slice(0, 1200),
            occurredAt: new Date().toISOString(),
            platform: options?.channelHint ?? 'MANUAL',
          },
        ]
      : rollingWindowMessages.slice(-12).map((m) => ({
          id: m.id,
          senderType:
            m.senderType === 'STAFF' || m.senderType === 'SYSTEM' ? m.senderType : 'CUSTOMER',
          senderName: m.senderDisplayName || 'Customer',
          text: [m.textContent, m.transcriptOrOcr ? `(OCR/PDF: ${m.transcriptOrOcr})` : '']
            .filter(Boolean)
            .join(' ')
            .slice(0, 600),
          occurredAt: m.occurredAt.toISOString(),
          platform: m.platform,
        }));

  const resolvedThreadId =
    options?.threadId ??
    rollingWindowMessages[rollingWindowMessages.length - 1]?.threadId ??
    ctx.boundChannels[0]?.id ??
    null;

  const rollingTranscript =
    rollingWindowMessages.length > 0
      ? rollingWindowMessages
          .map((m) => {
            const body = [m.textContent, m.transcriptOrOcr ? `(OCR/PDF: ${m.transcriptOrOcr})` : '']
              .filter(Boolean)
              .join(' ')
              .slice(0, 600);
            return `[${m.senderType === 'STAFF' ? 'ทีมงาน' : 'ลูกค้า'}: ${m.senderDisplayName || 'Unknown'}] ${body}`;
          })
          .join('\n')
      : '';

  const { systemInstruction, prompt } = buildPlanGenerationPrompt({
    ctx,
    stages,
    rulesText,
    hasNewEventInput,
    allowExternalReplyStep,
    activeInteractiveChannel,
    draftEmailRecipient,
    latestGmailSubject,
    canSuggestStageMove: !isNonRevenueGeneralTask(deal.type, deal.stage?.name),
    isRollingMergeUpdate,
    existingPendingHeadline: existingPendingPlan?.summaryHeadline,
    rollingTranscript,
    rollingCount: rollingWindowMessages.length,
    rollingMessageIds: rollingWindowMessages.map((m) => m.id),
    newChatInput,
    userInstruction: userInstruction || undefined,
    upcomingCalendarHint: buildUpcomingBangkokCalendarHint(new Date(), companyHolidays),
  });

  const adapter = aiGateway.getAdapter('GOOGLE_GEMINI');
  let aiResult;
  try {
    aiResult = await adapter.generateStructured<GeneratedPlanLlmResponse>({
      providerKey: 'GOOGLE_GEMINI',
      modelId: 'gemini-2.5-flash',
      usageFeature: 'deal_ai_plan',
      secretKey: apiKey,
      systemInstruction,
      prompt,
      schema: AI_ACTION_PLAN_SCHEMA,
      temperature: 0.2,
      maxOutputTokens: 1200,
      timeoutMs: 25000,
    });
  } catch (err) {
    console.warn('[AI-AGENT] gemini-2.5-flash failed, trying gemini-3.1-flash-lite:', err);
    try {
      aiResult = await adapter.generateStructured<GeneratedPlanLlmResponse>({
        providerKey: 'GOOGLE_GEMINI',
        modelId: 'gemini-3.1-flash-lite',
        usageFeature: 'deal_ai_plan',
        secretKey: apiKey,
        systemInstruction,
        prompt,
        schema: AI_ACTION_PLAN_SCHEMA,
        temperature: 0.2,
        maxOutputTokens: 1200,
        timeoutMs: 25000,
      });
    } catch (fallbackErr) {
      const msg = fallbackErr instanceof Error ? fallbackErr.message : 'AI generation failed';
      return { success: false, error: msg };
    }
  }

  const parsed = aiResult.data;
  const appliedRuleIds = activeRules.map((r) => r.id);
  const validStageMap = new Map(stages.map((s) => [s.id, s.name]));

  if (hasNewEventInput && !userInstruction && parsed.shouldSkipPlan) {
    const idsToSkip =
      existingPendingPlan && newPendingMessageIds.length > 0
        ? newPendingMessageIds
        : effectiveSourceMessageIds;
    if (idsToSkip.length > 0) {
      await prisma.externalMessage.updateMany({
        where: { id: { in: idsToSkip } },
        data: { batchStatus: 'SKIPPED', opportunityId: dealId },
      });
    }
    if (!existingPendingPlan) {
      await prisma.opportunity.updateMany({
        where: { id: dealId, hasPendingAiPlan: true },
        data: { hasPendingAiPlan: false },
      });
    }
    return {
      success: false,
      skippedAsNoise: true,
      error:
        (parsed.skipReason || '').trim() ||
        'ข้อความใหม่เป็นเพียงการทักทาย/คุยทั่วไป ไม่มีประเด็นงานที่ต้องสร้างแผน',
    };
  }

  const evidenceCheck = verifyEvidenceQuoteAgainstCorpus({
    evidenceQuote: parsed.evidenceQuote,
    corpusTexts: [
      newChatInput,
      userInstruction,
      rollingTranscript,
      ...ctx.activities.map((a) => a.content),
      ...ctx.notes.map((n) => n.content),
      ...(ctx.recentGmailThreads?.map((g) => `${g.subject} ${g.snippet}`) ?? []),
    ],
    rawConfidence: typeof parsed.confidence === 'number' ? parsed.confidence : 0.85,
  });

  const routingCheck =
    hasNewEventInput && ctx.siblingOpenDeals.length > 0
      ? routeMessageAcrossAccountDeals({
          messageText: newChatInput || rollingTranscript,
          currentDeal: {
            id: deal.id,
            topic: deal.topic,
            stageName: deal.stage?.name,
            summaryText: ctx.aiSummaryText,
          },
          siblingOpenDeals: ctx.siblingOpenDeals,
        })
      : null;

  let effectiveConfidence = evidenceCheck.adjustedConfidence;
  if (routingCheck?.needsDisambiguation) {
    effectiveConfidence = Math.min(effectiveConfidence, routingCheck.confidence);
  }

  const triggerSrc = options?.triggerSource ?? 'AUTO_CONTEXT_ANALYZE';
  const allowDueDateStep = Boolean(
    userInstruction || (hasNewEventInput && !triggerSrc.startsWith('WATCHDOG'))
  );
  const { stepsToCreate, humanAdvice } = buildVerifiedPlanSteps({
    parsed,
    dealTopic: deal.topic,
    dealType: deal.type,
    dealStageId: deal.pipelineStageId,
    dealStageName: deal.stage?.name ?? null,
    todayBangkokIso: ctx.timing.todayBangkokIso,
    hasNewEventInput,
    allowDueDateStep,
    allowExternalReplyStep,
    activeInteractiveChannel,
    draftEmailRecipient,
    latestGmailSubject,
    sourceChannel: options?.channelHint ?? triggerSrc,
    validStageMap,
    appliedRuleIds,
    evidenceCheck,
    routingCheck,
  });

  if (stepsToCreate.length === 0 && !humanAdvice) {
    return { success: false, error: 'AI ไม่พบขั้นตอนงานหรือคำแนะนำใหม่ที่ต้องดำเนินการในการ์ดนี้' };
  }

  const nextRiskLevel = parsed.riskLevel === 'NONE' ? null : parsed.riskLevel;
  const isShadowRun = automationPolicy.mode === 'SHADOW' && triggerSrc.startsWith('WATCHDOG');
  const rawHeadline = (parsed.summaryHeadline || 'AI เสนอแผนอัปเดตการ์ด').trim();
  const finalHeadline = (
    routingCheck?.needsDisambiguation
      ? `[ตรวจการ์ดซ้ำ] ${rawHeadline}`
      : isShadowRun
      ? `[Shadow] ${rawHeadline}`
      : rawHeadline
  ).slice(0, 220);

  const createdPlan = await prisma.$transaction(async (tx) => {
    await tx.agentActionPlan.updateMany({
      where: { opportunityId: dealId, status: 'PENDING' },
      data: { status: 'SUPERSEDED' },
    });

    const plan = await tx.agentActionPlan.create({
      data: {
        opportunityId: dealId,
        threadId: resolvedThreadId,
        triggerSource: triggerSrc,
        sourceMessageIds: effectiveSourceMessageIds,
        sourcePreviewJson: sourcePreviews as unknown as Prisma.InputJsonValue,
        humanAdviceJson: humanAdvice
          ? (humanAdvice as unknown as Prisma.InputJsonValue)
          : Prisma.JsonNull,
        summaryHeadline: finalHeadline,
        status: 'PENDING',
        confidence: Math.max(0, Math.min(1, effectiveConfidence)),
        steps: { create: stepsToCreate },
      },
      include: {
        decidedBy: { select: { name: true } },
        steps: { orderBy: { stepOrder: 'asc' } },
      },
    });

    if (effectiveSourceMessageIds.length > 0) {
      await tx.externalMessage.updateMany({
        where: { id: { in: effectiveSourceMessageIds } },
        data: { batchStatus: 'PROCESSED', opportunityId: dealId },
      });
    }

    await tx.opportunity.update({
      where: { id: dealId },
      data: {
        aiEnabled: true,
        hasPendingAiPlan: true,
        ...(nextRiskLevel ? { aiRiskLevel: nextRiskLevel } : {}),
      },
    });

    await tx.dealIntelligenceState.upsert({
      where: { opportunityId: dealId },
      update: {
        summaryText: parsed.activitySummary?.trim() || rawHeadline,
        riskFlagsJson: (nextRiskLevel ? [nextRiskLevel] : []) as unknown as Prisma.InputJsonValue,
        version: { increment: 1 },
      },
      create: {
        opportunityId: dealId,
        summaryText: parsed.activitySummary?.trim() || rawHeadline,
        riskFlagsJson: (nextRiskLevel ? [nextRiskLevel] : []) as unknown as Prisma.InputJsonValue,
      },
    });

    return plan;
  });

  let planDto = serializePlan(createdPlan);
  let autoLoggedActivity: Record<string, unknown> | null = null;
  let autoUpdatedDeal: unknown | null = null;
  let hasPendingAfterAuto = true;

  // Never auto-execute when a human explicitly typed a directive — always show for review first
  const logStep = !userInstruction
    ? createdPlan.steps.find((s) => s.actionType === 'LOG_ACTIVITY')
    : undefined;
  if (logStep) {
    const logPayload = parseJsonObject(logStep.proposedPayloadJson);
    const summaryText = String(logPayload.summaryText || '').trim();
    const eligibility = evaluateTier1AutoLogEligibility({
      policy: automationPolicy,
      hasNewEventInput,
      evidenceGrounded: evidenceCheck.grounded,
      needsDisambiguation: Boolean(routingCheck?.needsDisambiguation),
      effectiveConfidence,
      summaryText,
    });
    if (eligibility.eligible) {
      const autoRes = await autoExecuteTier1ActivityLog({
        dealId,
        dealDueDate: deal.dueDate,
        planId: createdPlan.id,
        stepId: logStep.id,
        summaryText,
        grade: logPayload.grade === 'OUTREACH_27H' ? 'OUTREACH_27H' : 'PROGRESS_27H',
        sourceTag: String(logPayload.sourceChannel || triggerSrc),
        proposedPayload: logPayload,
        totalStepsInPlan: createdPlan.steps.length,
        hasHumanAdvice: Boolean(humanAdvice),
      });
      autoLoggedActivity = autoRes.activityLog;
      autoUpdatedDeal = autoRes.updatedDeal;
      hasPendingAfterAuto = !autoRes.planFullyAutoCompleted;
      planDto = {
        ...planDto,
        status: autoRes.planFullyAutoCompleted ? 'APPROVED' : planDto.status,
        steps: planDto.steps.map((s) =>
          s.id === logStep.id
            ? {
                ...s,
                status: 'APPROVED',
                requiresHumanConfirm: false,
                finalPayload: logPayload,
                executedResult: autoRes.executedResult,
              }
            : s
        ),
      };
    }
  }

  const recentlyNotifiedExistingPlan = Boolean(
    existingPendingPlan &&
      Date.now() - existingPendingPlan.createdAt.getTime() < 2 * 60 * 60 * 1000
  );
  const shouldNotifyMobileLine =
    !isShadowRun &&
    hasPendingAfterAuto &&
    triggerSrc === 'WATCHDOG_UNANSWERED' &&
    !recentlyNotifiedExistingPlan &&
    planDto.steps.some((s) => s.status === 'PENDING');

  runBackgroundJob(async () => {
    try {
      await notifyPrivatePipelineUpdate(dealId, {
        action: 'AI_ACTION_PLAN_UPDATED',
        dealId,
        hasPendingAiPlan: hasPendingAfterAuto,
        aiEnabled: true,
        aiRiskLevel: nextRiskLevel,
        plan: hasPendingAfterAuto ? planDto : null,
        actorId: actor.id,
      });

      if (autoLoggedActivity) {
        await notifyPrivatePipelineUpdate(dealId, {
          action: 'ACTIVITY_ADDED',
          dealId,
          activityLog: autoLoggedActivity,
        });
      }

      if (autoUpdatedDeal) {
        await notifyPrivatePipelineUpdate(dealId, {
          action: 'OPPORTUNITY_UPDATED',
          deal: autoUpdatedDeal,
          dealId,
        });
      }

      if (shouldNotifyMobileLine && isLineMessagingConfigured()) {
        await dispatchMobileLineOneClickApproval({
          dealId,
          dealTopic: deal.topic,
          companyName: deal.company?.displayName || deal.company?.name || null,
          ownerId: deal.ownerId,
          isUnclaimedAiLead: Boolean(deal.owner.isAiSystemUser),
          plan: planDto,
          channelLabel: triggerSrc.startsWith('WHATSAPP') ? 'WhatsApp' : 'LINE กลุ่ม',
        });
      }
    } catch (err) {
      console.error('[AI-AGENT-PLAN-PUSHER-ERROR]', err);
    }
  });

  return { success: true, plan: planDto };
}
