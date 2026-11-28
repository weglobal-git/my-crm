import 'server-only';

import prisma from '@/lib/prisma';
import type { PipelineActor } from '@/lib/pipeline-security';
import { processPendingChannelBatches } from './line-ingestion';
import { consolidateAgentLearningMemory } from './memory-consolidator';
import {
  ensureAiAgentSystemUser,
  generateDealAiActionPlanForActor,
} from './service';
import {
  evaluateWatchdogEligibility,
  type WatchdogTriggerReason,
} from './watchdog-policy';

export interface SalesAiWatchdogResult {
  batchFlush: {
    threadsScanned: number;
    plansCreated: number;
    messagesProcessed: number;
  };
  scannedDeals: number;
  eligibleDeals: number;
  generatedPlans: number;
  generatedByReason: Record<WatchdogTriggerReason, number>;
  errors: string[];
  memoryConsolidation: {
    inspectedStepCount: number;
    inspectedPlanCount: number;
    proposedCount: number;
    reinforcedCount: number;
    ignoredCount: number;
    skippedReason?: string;
  } | null;
}

/**
 * Automated Sales AI Watchdog Worker:
 * 1. Flushes any buffered LINE Group / WhatsApp external messages that passed the quiet window.
 * 2. Scans aiEnabled OPEN deals with no pending plan for:
 *    - Unanswered customer chats (>= 2h without staff reply) -> generates reply + Mobile LINE 1-Click Approve
 *    - RED_OVERDUE stale deals (with strict 72h per-card cooldown) -> prepares AI Suggestion & Plan automatically
 * 3. Automatically runs background Memory Consolidation when >= 3 new Sales feedback traces accumulate.
 */
export async function runSalesAiWatchdog(options?: {
  maxPlansPerRun?: number;
  includeMemoryConsolidation?: boolean;
}): Promise<SalesAiWatchdogResult> {
  const maxPlansPerRun = Math.max(1, Math.min(15, options?.maxPlansPerRun ?? 6));
  const now = new Date();
  const errors: string[] = [];

  // Step 1: Flush any pending external chat batches first
  let batchFlush = { threadsScanned: 0, plansCreated: 0, messagesProcessed: 0 };
  try {
    batchFlush = await processPendingChannelBatches();
  } catch (err) {
    errors.push(
      `batchFlush: ${err instanceof Error ? err.message : 'unknown error'}`
    );
  }

  // Step 2: Scan aiEnabled OPEN deals that do not already have a pending AI plan
  const candidates = await prisma.opportunity.findMany({
    where: {
      aiEnabled: true,
      status: 'OPEN',
      hasPendingAiPlan: false,
    },
    orderBy: [{ updatedAt: 'asc' }],
    take: 80,
    select: {
      id: true,
      aiEnabled: true,
      status: true,
      hasPendingAiPlan: true,
      dueDate: true,
      createdAt: true,
      activityLogs: {
        where: { type: 'COMMENT' },
        orderBy: { createdAt: 'desc' },
        take: 1,
        select: { createdAt: true },
      },
      aiActionPlans: {
        orderBy: { createdAt: 'desc' },
        take: 1,
        select: { createdAt: true, decidedAt: true },
      },
      pinnedChannelThreads: {
        where: { status: 'ACTIVE' },
        select: {
          platform: true,
          lastCustomerMessageAt: true,
          lastStaffMessageAt: true,
        },
      },
    },
  });

  const eligibleList: Array<{
    dealId: string;
    reason: WatchdogTriggerReason;
    priority: number;
  }> = [];

  for (const opp of candidates) {
    const interactiveThreads = opp.pinnedChannelThreads.filter(
      (t) => t.platform === 'LINE_GROUP' || t.platform === 'WHATSAPP_COEX'
    );
    const latestCustomerMessageAt =
      interactiveThreads
        .map((t) => t.lastCustomerMessageAt)
        .filter((d): d is Date => Boolean(d))
        .sort((a, b) => b.getTime() - a.getTime())[0] ?? null;
    const latestStaffMessageAt =
      interactiveThreads
        .map((t) => t.lastStaffMessageAt)
        .filter((d): d is Date => Boolean(d))
        .sort((a, b) => b.getTime() - a.getTime())[0] ?? null;

    const latestPlan = opp.aiActionPlans[0];
    const latestPlanAt = latestPlan
      ? latestPlan.decidedAt && latestPlan.decidedAt > latestPlan.createdAt
        ? latestPlan.decidedAt
        : latestPlan.createdAt
      : null;

    const decision = evaluateWatchdogEligibility({
      dealId: opp.id,
      aiEnabled: opp.aiEnabled,
      status: opp.status,
      hasPendingAiPlan: opp.hasPendingAiPlan,
      dueDate: opp.dueDate,
      createdAt: opp.createdAt,
      latestActivityAt: opp.activityLogs[0]?.createdAt ?? null,
      latestPlanAt,
      latestCustomerMessageAt,
      latestStaffMessageAt,
      hasInteractiveChat: interactiveThreads.length > 0,
      now,
    });

    if (decision.eligible && decision.reason) {
      eligibleList.push({
        dealId: opp.id,
        reason: decision.reason,
        priority: decision.priority,
      });
    }
  }

  eligibleList.sort((a, b) => b.priority - a.priority);
  const toProcess = eligibleList.slice(0, maxPlansPerRun);

  const generatedByReason: Record<WatchdogTriggerReason, number> = {
    WATCHDOG_UNANSWERED: 0,
    WATCHDOG_STALE: 0,
  };
  let generatedPlans = 0;

  if (toProcess.length > 0) {
    const aiSystemUser = await ensureAiAgentSystemUser();
    const systemActor: PipelineActor = {
      id: aiSystemUser.id,
      name: aiSystemUser.name || 'AI Agent',
      role: 'ADMIN',
      departments: [],
      departmentIds: [],
    };

    for (const item of toProcess) {
      try {
        const res = await generateDealAiActionPlanForActor(systemActor, item.dealId, {
          triggerSource: item.reason,
        });
        if (res.success && res.plan) {
          generatedPlans += 1;
          generatedByReason[item.reason] += 1;
        }
      } catch (err) {
        errors.push(
          `deal:${item.dealId}: ${err instanceof Error ? err.message : 'generation failed'}`
        );
      }
    }
  }

  // Step 3: Automatic Memory Consolidation when >= 3 new Sales feedback traces accumulated
  let memoryConsolidation: SalesAiWatchdogResult['memoryConsolidation'] = null;
  if (options?.includeMemoryConsolidation !== false) {
    try {
      const res = await consolidateAgentLearningMemory({
        minUnconsolidatedSignals: 3,
        force: false,
      });
      memoryConsolidation = {
        inspectedStepCount: res.inspectedStepCount,
        inspectedPlanCount: res.inspectedPlanCount,
        proposedCount: res.proposedCount,
        reinforcedCount: res.reinforcedCount,
        ignoredCount: res.ignoredCount,
        ...(res.skippedReason ? { skippedReason: res.skippedReason } : {}),
      };
    } catch (err) {
      errors.push(
        `memoryConsolidation: ${err instanceof Error ? err.message : 'failed'}`
      );
    }
  }

  return {
    batchFlush,
    scannedDeals: candidates.length,
    eligibleDeals: eligibleList.length,
    generatedPlans,
    generatedByReason,
    errors,
    memoryConsolidation,
  };
}
