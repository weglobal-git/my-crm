import 'server-only';

import { Prisma } from '@prisma/client';
import prisma from '@/lib/prisma';
import { notifyPrivatePipelineUpdate, type PipelineActor } from '@/lib/pipeline-security';
import { dispatchDashboardInvalidation } from '@/lib/dashboard/dashboard-realtime-server';
import { isDueDateFulfilled } from '@/lib/business-days';
import { pipelineCardSelect } from '@/lib/pipeline-card-dto';
import { syncOpportunityDueDateWithTimeline } from '@/lib/pipeline-activity-service';
import { AI_AGENT_DISPLAY_NAME, AI_AGENT_SYSTEM_EMAIL } from '../types';
import { parseJsonObject, runBackgroundJob } from '../plan-serialization';
import { recordStepLearningFeedback } from '../learning-rules';
import { buildAiAutoActivityContent, isAiAutoActivityContent } from './automation-policy';

async function getOrCreateAiSystemUser() {
  const existing = await prisma.user.findFirst({
    where: { OR: [{ isAiSystemUser: true }, { email: AI_AGENT_SYSTEM_EMAIL }] },
    select: { id: true, name: true, email: true, isAiSystemUser: true },
  });
  if (existing) return existing;

  return prisma.user.create({
    data: {
      name: AI_AGENT_DISPLAY_NAME,
      email: AI_AGENT_SYSTEM_EMAIL,
      role: 'GENERAL',
      isAiSystemUser: true,
      lineNotifyEnabled: false,
    },
    select: { id: true, name: true, email: true, isAiSystemUser: true },
  });
}

/**
 * Executes a verified Tier 1 internal `LOG_ACTIVITY` step automatically when policy is `TIER1_SAFE_AUTO`.
 * - Attributes the log to the virtual `AI Agent` user (zero human XP pollution)
 * - Tags content with `[AI:AUTO:<SOURCE>]` so staff see a 1-click Undo button in Activity
 * - Never touches external replies (Tier 3) or state mutations (Tier 2)
 */
export async function autoExecuteTier1ActivityLog(params: {
  dealId: string;
  dealDueDate: Date | null;
  planId: string;
  stepId: string;
  summaryText: string;
  grade: 'PROGRESS_27H' | 'OUTREACH_27H';
  sourceTag: string;
  proposedPayload: Record<string, unknown>;
  totalStepsInPlan: number;
  hasHumanAdvice: boolean;
}): Promise<{
  activityLog: Record<string, unknown>;
  executedResult: Record<string, unknown>;
  planFullyAutoCompleted: boolean;
  updatedDeal: unknown | null;
}> {
  const aiUser = await getOrCreateAiSystemUser();
  const now = new Date();
  const content = buildAiAutoActivityContent({
    summaryText: params.summaryText,
    grade: params.grade,
    sourceTag: params.sourceTag,
  });

  const log = await prisma.activityLog.create({
    data: {
      opportunityId: params.dealId,
      userId: aiUser.id,
      type: 'COMMENT',
      content,
    },
    include: { user: true },
  });

  let boardDealChanged = false;
  if (params.dealDueDate && isDueDateFulfilled(params.dealDueDate, log.createdAt)) {
    const dueCleared = await prisma.opportunity.updateMany({
      where: { id: params.dealId, dueDate: params.dealDueDate },
      data: { dueDate: null },
    });
    if (dueCleared.count > 0) boardDealChanged = true;
  }

  const executedResult: Record<string, unknown> = {
    activityLogId: log.id,
    autoExecuted: true,
    undoable: true,
    grade: params.grade,
    sourceTag: params.sourceTag,
    executedAt: now.toISOString(),
  };

  await prisma.agentActionStep.update({
    where: { id: params.stepId },
    data: {
      status: 'APPROVED',
      requiresHumanConfirm: false,
      finalPayloadJson: params.proposedPayload as unknown as Prisma.InputJsonValue,
      executedResultJson: executedResult as unknown as Prisma.InputJsonValue,
    },
  });

  const planFullyAutoCompleted = params.totalStepsInPlan === 1 && !params.hasHumanAdvice;
  if (planFullyAutoCompleted) {
    await prisma.agentActionPlan.update({
      where: { id: params.planId },
      data: {
        status: 'APPROVED',
        decidedById: aiUser.id,
        decidedAt: now,
      },
    });
    const remainingPending = await prisma.agentActionPlan.count({
      where: { opportunityId: params.dealId, status: 'PENDING' },
    });
    if (remainingPending === 0) {
      await prisma.opportunity.updateMany({
        where: { id: params.dealId, hasPendingAiPlan: true },
        data: { hasPendingAiPlan: false },
      });
      boardDealChanged = true;
    }
  }

  const updatedDeal = boardDealChanged
    ? await prisma.opportunity.findUnique({
        where: { id: params.dealId },
        select: pipelineCardSelect,
      })
    : null;

  return {
    activityLog: { ...log, replies: [] },
    executedResult,
    planFullyAutoCompleted,
    updatedDeal,
  };
}

/**
 * 1-Click Undo for any Tier 1 AI Auto-Logged activity entry:
 * 1. Deletes the auto-logged ActivityLog and reconciles card Due Date / latest timeline state
 * 2. Marks the originating AgentActionStep as REJECTED (`feedbackScore: -2`) with undo audit metadata
 * 3. Feeds negative reinforcement into AgentLearningRule so bad rules demote automatically
 * 4. Broadcasts realtime `ACTIVITY_DELETED` (+ `OPPORTUNITY_UPDATED` if due date restored) via Pusher
 */
export async function undoAutoExecutedActivityForActor(
  actor: PipelineActor,
  input: {
    dealId: string;
    activityLogId: string;
  }
): Promise<{
  success: boolean;
  dealId?: string;
  activityLogId?: string;
  learningFeedbackRecorded?: boolean;
  error?: string;
}> {
  const existingLog = await prisma.activityLog.findFirst({
    where: { id: input.activityLogId, opportunityId: input.dealId },
    select: {
      id: true,
      opportunityId: true,
      type: true,
      parentId: true,
      content: true,
      user: { select: { isAiSystemUser: true } },
    },
  });

  if (!existingLog) {
    return { success: false, error: 'Activity entry not found or already removed.' };
  }

  const isAutoLog =
    isAiAutoActivityContent(existingLog.content) || Boolean(existingLog.user?.isAiSystemUser);
  if (!isAutoLog) {
    return {
      success: false,
      error: 'Only AI Auto-logged activities can be undone with this action.',
    };
  }

  const [deal, recentLogSteps] = await Promise.all([
    prisma.opportunity.findUnique({
      where: { id: input.dealId },
      select: { id: true, companyId: true, aiInboxDepartmentId: true },
    }),
    prisma.agentActionStep.findMany({
      where: {
        actionType: 'LOG_ACTIVITY',
        plan: { opportunityId: input.dealId },
      },
      orderBy: { id: 'desc' },
      take: 20,
      include: {
        plan: {
          select: {
            id: true,
            status: true,
            decidedBy: { select: { isAiSystemUser: true } },
            _count: { select: { steps: true } },
          },
        },
      },
    }),
  ]);

  const matchedStep = recentLogSteps.find((step) => {
    const exec = parseJsonObject(step.executedResultJson);
    return exec.activityLogId === input.activityLogId;
  });

  await prisma.activityLog.delete({
    where: { id: existingLog.id },
  });

  const reconciledDeal =
    existingLog.type === 'COMMENT' && !existingLog.parentId
      ? await syncOpportunityDueDateWithTimeline(input.dealId, {
          hadDueDateLogMutation: false,
        })
      : null;

  let learningFeedbackRecorded = false;
  if (matchedStep) {
    const now = new Date();
    const prevResult = parseJsonObject(matchedStep.executedResultJson);
    await prisma.agentActionStep.update({
      where: { id: matchedStep.id },
      data: {
        status: 'REJECTED',
        feedbackScore: -2,
        executedResultJson: {
          ...prevResult,
          undone: true,
          undoneAt: now.toISOString(),
          undoneById: actor.id,
          undoneByName: actor.name || null,
        } as unknown as Prisma.InputJsonValue,
      },
    });

    if (
      matchedStep.plan.status === 'APPROVED' &&
      matchedStep.plan.decidedBy?.isAiSystemUser &&
      matchedStep.plan._count.steps === 1
    ) {
      await prisma.agentActionPlan.update({
        where: { id: matchedStep.plan.id },
        data: {
          status: 'CANCELLED',
          cancelReasonTag: 'AUTO_LOG_UNDONE',
          decidedById: actor.id,
          decidedAt: now,
        },
      });
    }

    const primaryDeptId = actor.departmentIds?.[0] ?? deal?.aiInboxDepartmentId ?? null;
    await recordStepLearningFeedback({
      companyId: deal?.companyId ?? null,
      departmentId: primaryDeptId,
      actorId: actor.id,
      actionType: 'LOG_ACTIVITY',
      proposedPayload: parseJsonObject(matchedStep.proposedPayloadJson),
      finalPayload: null,
      approved: false,
      wasEdited: false,
      appliedRuleIds: matchedStep.appliedRuleIds || [],
      cancelReasonTag: 'AUTO_LOG_UNDONE',
    });
    learningFeedbackRecorded = true;
  }

  runBackgroundJob(async () => {
    try {
      const nextLatestLog = await prisma.activityLog.findFirst({
        where: {
          opportunityId: input.dealId,
          parentId: null,
          type: 'COMMENT',
          AND: [
            {
              OR: [
                { NOT: { content: { startsWith: '[DUE DATE:' } } },
                { content: { startsWith: '[DUE DATE: Removed]' } },
              ],
            },
            { NOT: { content: { startsWith: '[URGENT_' } } },
            { NOT: { content: { startsWith: '[TIER:0H]' } } },
          ],
        },
        orderBy: { createdAt: 'desc' },
        include: {
          user: true,
          replies: { include: { user: true }, orderBy: { createdAt: 'asc' } },
        },
      });

      if (reconciledDeal) {
        await notifyPrivatePipelineUpdate(input.dealId, {
          action: 'OPPORTUNITY_UPDATED',
          deal: reconciledDeal,
          dealId: input.dealId,
        });
      }

      await notifyPrivatePipelineUpdate(input.dealId, {
        action: 'ACTIVITY_DELETED',
        dealId: input.dealId,
        logId: existingLog.id,
        nextLatestLog,
      });

      void dispatchDashboardInvalidation({ resources: ['leaderboard'] }).catch(() => {});
    } catch (err) {
      console.error('[AI-AUTO-UNDO-PUSHER-ERROR]', err);
    }
  });

  return {
    success: true,
    dealId: input.dealId,
    activityLogId: existingLog.id,
    learningFeedbackRecorded,
  };
}
