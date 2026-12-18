import 'server-only';

import prisma from '@/lib/prisma';
import { notifyPrivatePipelineUpdate, type PipelineActor } from '@/lib/pipeline-security';
import { leanOpportunityAiStateSelect } from '@/lib/pipeline-card-dto';
import { Prisma } from '@prisma/client';
import {
  normalizeLearningPattern,
  type AgentActionPlanDTO,
  type AiActionStepType,
  type AiCancelReasonTag,
  type AiLearningRuleCategory,
} from './types';
import {
  parseHumanAdvice,
  parseJsonObject,
  runBackgroundJob,
  serializePlan,
} from './plan-serialization';
import { recordStepLearningFeedback } from './learning-rules';
import { generateDealAiActionPlanForActor } from './plan-generator';

/**
 * Loads the latest PENDING AI Action Plan for a deal with On-Demand Lazy Synthesis:
 * - If no new unprocessed ExternalMessages exist -> 0 Gemini calls (instant DB hit).
 * - If new PENDING chat messages accumulated on this deal -> synthesizes & Rolling-Merges
 *   them into 1 unified plan on card open (saving 80-90% API quota).
 * - If new messages are pure noise -> skips cleanly while preserving any existing valid plan.
 */
export async function getPendingAiActionPlanForDeal(
  dealId: string,
  actor?: PipelineActor
): Promise<AgentActionPlanDTO | null> {
  const [existingPlan, boundThreads] = await Promise.all([
    prisma.agentActionPlan.findFirst({
      where: { opportunityId: dealId, status: 'PENDING' },
      orderBy: { createdAt: 'desc' },
      include: {
        decidedBy: { select: { name: true } },
        steps: { orderBy: { stepOrder: 'asc' } },
      },
    }),
    prisma.channelThread.findMany({
      where: { pinnedOpportunityId: dealId, status: 'ACTIVE' },
      select: { id: true },
    }),
  ]);

  const boundThreadIds = boundThreads.map((t) => t.id);
  const pendingExtCount = await prisma.externalMessage.count({
    where: {
      batchStatus: 'PENDING',
      ...(boundThreadIds.length > 0
        ? { OR: [{ opportunityId: dealId }, { threadId: { in: boundThreadIds } }] }
        : { opportunityId: dealId }),
    },
  });

  if (pendingExtCount > 0 && actor) {
    const synthesized = await generateDealAiActionPlanForActor(actor, dealId, {
      triggerSource: 'ON_DEMAND_CARD_OPEN',
    });
    if (synthesized.success && synthesized.plan) {
      return synthesized.plan;
    }
    if (existingPlan) {
      return serializePlan(existingPlan);
    }
    await prisma.opportunity.updateMany({
      where: { id: dealId, hasPendingAiPlan: true },
      data: { hasPendingAiPlan: false },
    });
    runBackgroundJob(async () => {
      await notifyPrivatePipelineUpdate(dealId, {
        action: 'AI_ACTION_PLAN_UPDATED',
        dealId,
        hasPendingAiPlan: false,
        plan: null,
        actorId: actor.id,
      }).catch(() => {});
    });
    return null;
  }

  if (existingPlan) {
    return serializePlan(existingPlan);
  }

  await prisma.opportunity.updateMany({
    where: { id: dealId, hasPendingAiPlan: true },
    data: { hasPendingAiPlan: false },
  });
  return null;
}

/**
 * Converts a PENDING plan's humanAdvice into a real To-Do Note in 1 click,
 * marks the plan APPROVED, and clears the red pending border on the card.
 */
export async function saveAiAdviceAsTodoForActor(
  actor: PipelineActor,
  planId: string
): Promise<{ success: boolean; createdNote?: unknown; error?: string }> {
  const plan = await prisma.agentActionPlan.findUnique({
    where: { id: planId },
    select: {
      id: true,
      opportunityId: true,
      status: true,
      humanAdviceJson: true,
      summaryHeadline: true,
      opportunity: { select: { companyId: true, aiInboxDepartmentId: true } },
    },
  });

  if (!plan || plan.status !== 'PENDING') {
    return { success: false, error: 'คำแนะนำนี้ถูกจัดการไปแล้ว' };
  }

  const advice = parseHumanAdvice(plan.humanAdviceJson);
  if (!advice) {
    return { success: false, error: 'ไม่พบคำแนะนำสำหรับบันทึกเป็น To-Do' };
  }

  const noteLines = [
    advice.suggestedTodoText ||
      `${advice.recommendedAction}${advice.contactRef ? ` (${advice.contactRef})` : ''}`,
    ...advice.talkingPoints.map((pt, i) => `${i + 1}. ${pt}`),
  ];

  const createdNote = await prisma.note.create({
    data: {
      opportunityId: plan.opportunityId,
      authorId: actor.id,
      content: noteLines.join('\n').trim(),
      isPinned: false,
      isCompleted: false,
    },
  });

  const primaryDeptId = actor.departmentIds?.[0] ?? plan.opportunity.aiInboxDepartmentId ?? null;
  await recordStepLearningFeedback({
    companyId: plan.opportunity.companyId,
    departmentId: primaryDeptId,
    actorId: actor.id,
    actionType: 'CREATE_TODO',
    proposedPayload: { content: advice.recommendedAction },
    finalPayload: { content: advice.recommendedAction },
    approved: true,
    wasEdited: false,
    appliedRuleIds: [],
  });

  await prisma.agentActionPlan.update({
    where: { id: plan.id },
    data: {
      status: 'APPROVED',
      decidedById: actor.id,
      decidedAt: new Date(),
    },
  });

  const remainingPending = await prisma.agentActionPlan.count({
    where: { opportunityId: plan.opportunityId, status: 'PENDING' },
  });

  const updatedState = await prisma.opportunity.update({
    where: { id: plan.opportunityId },
    data: { hasPendingAiPlan: remainingPending > 0 },
    select: leanOpportunityAiStateSelect,
  });

  runBackgroundJob(async () => {
    try {
      await notifyPrivatePipelineUpdate(plan.opportunityId, {
        action: 'NOTE_ADDED',
        dealId: plan.opportunityId,
        note: createdNote,
      });
      await notifyPrivatePipelineUpdate(plan.opportunityId, {
        action: 'AI_ACTION_PLAN_UPDATED',
        dealId: plan.opportunityId,
        hasPendingAiPlan: remainingPending > 0,
        plan: null,
        actorId: actor.id,
      });
      await notifyPrivatePipelineUpdate(plan.opportunityId, {
        action: 'OPPORTUNITY_UPDATED',
        deal: updatedState,
        dealId: plan.opportunityId,
        revision: updatedState.updatedAt ? new Date(updatedState.updatedAt).getTime() : Date.now(),
      });
    } catch (err) {
      console.error('[AI-ADVICE-TODO-PUSHER-ERROR]', err);
    }
  });

  return { success: true, createdNote };
}

/**
 * Records an explicit 👍 (+2) rating on an AI Advice card without forcing To-Do creation.
 */
export async function markAiAdviceHelpfulForActor(
  actor: PipelineActor,
  planId: string
): Promise<{ success: boolean; error?: string }> {
  const plan = await prisma.agentActionPlan.findUnique({
    where: { id: planId },
    select: {
      id: true,
      opportunityId: true,
      status: true,
      humanAdviceJson: true,
      opportunity: { select: { companyId: true, aiInboxDepartmentId: true } },
    },
  });
  if (!plan) return { success: false, error: 'ไม่พบคำแนะนำ AI นี้' };

  const advice = parseHumanAdvice(plan.humanAdviceJson);
  const primaryDeptId = actor.departmentIds?.[0] ?? plan.opportunity.aiInboxDepartmentId ?? null;
  await recordStepLearningFeedback({
    companyId: plan.opportunity.companyId,
    departmentId: primaryDeptId,
    actorId: actor.id,
    actionType: 'CREATE_TODO',
    proposedPayload: { content: advice?.recommendedAction || 'AI Advice' },
    finalPayload: { content: advice?.recommendedAction || 'AI Advice' },
    approved: true,
    wasEdited: false,
    appliedRuleIds: [],
  });
  return { success: true };
}

/**
 * Cancels a PENDING AgentActionPlan and records -2 rejection feedback into AgentLearningRule.
 */
export async function cancelAiActionPlanForActor(
  actor: PipelineActor,
  input: {
    planId: string;
    cancelReasonTag?: AiCancelReasonTag;
    feedbackNote?: string;
  }
): Promise<{ success: boolean; error?: string }> {
  const existingPlan = await prisma.agentActionPlan.findUnique({
    where: { id: input.planId },
    include: {
      steps: true,
      opportunity: { select: { id: true, companyId: true, aiInboxDepartmentId: true } },
    },
  });

  if (!existingPlan) {
    return { success: false, error: 'ไม่พบแผนงาน AI นี้' };
  }

  const updateRes = await prisma.agentActionPlan.updateMany({
    where: { id: input.planId, status: 'PENDING' },
    data: {
      status: 'CANCELLED',
      decidedById: actor.id,
      decidedAt: new Date(),
      cancelReasonTag: input.cancelReasonTag ?? null,
    },
  });

  if (updateRes.count === 0) {
    return { success: false, error: 'แผนงานนี้ถูกจัดการไปแล้ว' };
  }

  await prisma.agentActionStep.updateMany({
    where: { planId: input.planId },
    data: { status: 'REJECTED', feedbackScore: -2 },
  });

  const dealId = existingPlan.opportunity.id;
  const primaryDeptId = actor.departmentIds?.[0] ?? existingPlan.opportunity.aiInboxDepartmentId ?? null;

  for (const step of existingPlan.steps) {
    await recordStepLearningFeedback({
      companyId: existingPlan.opportunity.companyId,
      departmentId: primaryDeptId,
      actorId: actor.id,
      actionType: step.actionType as AiActionStepType,
      proposedPayload: parseJsonObject(step.proposedPayloadJson),
      finalPayload: null,
      approved: false,
      wasEdited: false,
      appliedRuleIds: step.appliedRuleIds || [],
      cancelReasonTag: input.cancelReasonTag ?? 'OTHER',
    });
  }

  if (
    existingPlan.steps.length === 0 &&
    existingPlan.humanAdviceJson &&
    ((input.cancelReasonTag && input.cancelReasonTag !== 'OTHER') ||
      (input.feedbackNote || '').trim().length > 0)
  ) {
    const advice = parseHumanAdvice(existingPlan.humanAdviceJson);
    if (advice) {
      await recordStepLearningFeedback({
        companyId: existingPlan.opportunity.companyId,
        departmentId: primaryDeptId,
        actorId: actor.id,
        actionType: 'CREATE_TODO',
        proposedPayload: { content: advice.recommendedAction },
        finalPayload: null,
        approved: false,
        wasEdited: false,
        appliedRuleIds: [],
        cancelReasonTag: input.cancelReasonTag ?? 'UNNECESSARY_STEP',
      });
    }
  }

  const cleanFeedbackNote = (input.feedbackNote || '').trim();
  if (cleanFeedbackNote.length >= 4) {
    const notePattern = normalizeLearningPattern(`feedback ${cleanFeedbackNote.slice(0, 70)}`);
    const scopeKey = existingPlan.opportunity.companyId
      ? `COMPANY:${existingPlan.opportunity.companyId}`
      : 'GLOBAL';
    const noteCategory: AiLearningRuleCategory =
      cleanFeedbackNote.toLowerCase().includes('stage') || cleanFeedbackNote.includes('ย้าย')
        ? 'STAGE_RULE'
        : cleanFeedbackNote.toLowerCase().includes('due') || cleanFeedbackNote.includes('วัน')
        ? 'DUE_DATE_RULE'
        : cleanFeedbackNote.includes('ตอบ') || cleanFeedbackNote.toLowerCase().includes('reply')
        ? 'REPLY_STYLE'
        : 'ACTIVITY_SUMMARY';
    const isManagerOrAdmin = actor.role === 'ADMIN' || actor.role === 'MANAGEMENT';
    const nowTs = new Date();

    await prisma.agentLearningRule.upsert({
      where: {
        scopeKey_category_normalizedPattern: {
          scopeKey,
          category: noteCategory,
          normalizedPattern: notePattern || 'feedback_custom',
        },
      },
      update: {
        instructionText: cleanFeedbackNote,
        status: isManagerOrAdmin ? 'ACTIVE' : 'PROPOSED',
        isPinned: isManagerOrAdmin,
        sourceSummary: isManagerOrAdmin
          ? 'คำสั่งสอนตรงจากผู้ดูแลขณะปิดแผนงาน AI'
          : `คำแนะนำจากทีมขาย (${actor.name || 'Sales'}) — รออนุมัติเข้า Playbook`,
        reviewedById: isManagerOrAdmin ? actor.id : null,
        reviewedAt: isManagerOrAdmin ? nowTs : null,
        lastUsedAt: nowTs,
      },
      create: {
        scopeKey,
        companyId: existingPlan.opportunity.companyId,
        category: noteCategory,
        status: isManagerOrAdmin ? 'ACTIVE' : 'PROPOSED',
        normalizedPattern: notePattern || 'feedback_custom',
        instructionText: cleanFeedbackNote,
        sourceSummary: isManagerOrAdmin
          ? 'คำสั่งสอนตรงจากผู้ดูแลขณะปิดแผนงาน AI'
          : `คำแนะนำจากทีมขาย (${actor.name || 'Sales'}) — รออนุมัติเข้า Playbook`,
        rawExamples: [cleanFeedbackNote] as unknown as Prisma.InputJsonValue,
        isPinned: isManagerOrAdmin,
        approveCount: isManagerOrAdmin ? 1 : 0,
        createdById: actor.id,
        reviewedById: isManagerOrAdmin ? actor.id : null,
        reviewedAt: isManagerOrAdmin ? nowTs : null,
      },
    });
  }

  const remainingPending = await prisma.agentActionPlan.count({
    where: { opportunityId: dealId, status: 'PENDING' },
  });

  const updatedState = await prisma.opportunity.update({
    where: { id: dealId },
    data: { hasPendingAiPlan: remainingPending > 0 },
    select: leanOpportunityAiStateSelect,
  });

  runBackgroundJob(async () => {
    try {
      await notifyPrivatePipelineUpdate(dealId, {
        action: 'AI_ACTION_PLAN_UPDATED',
        dealId,
        hasPendingAiPlan: remainingPending > 0,
        plan: null,
        actorId: actor.id,
      });
      await notifyPrivatePipelineUpdate(dealId, {
        action: 'OPPORTUNITY_UPDATED',
        deal: updatedState,
        dealId,
        revision: updatedState.updatedAt ? new Date(updatedState.updatedAt).getTime() : Date.now(),
      });
    } catch (err) {
      console.error('[AI-AGENT-CANCEL-PUSHER-ERROR]', err);
    }
  });

  return { success: true };
}
