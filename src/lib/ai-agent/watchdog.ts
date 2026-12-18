import 'server-only';

import prisma from '@/lib/prisma';
import type { PipelineActor } from '@/lib/pipeline-security';
import { parseHolidayDates, parseUserLeaves } from '@/lib/holiday-config';
import { fetchPipelineBoardGmailAlertCompanyIds } from '@/lib/gmail/account-gmail';
import { consolidateAgentLearningMemory } from './memory-consolidator';
import {
  ensureAiAgentSystemUser,
  generateDealAiActionPlanForActor,
} from './service';
import {
  evaluateWatchdogEligibility,
  isWithinStaffWorkingHours,
  type WatchdogTriggerReason,
} from './watchdog-policy';

export interface SalesAiWatchdogResult {
  outsideCompanyWorkingHours: boolean;
  scannedDeals: number;
  skippedOffDutyDeals: number;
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
 * Automated Sales AI Watchdog Worker (Working-Hours & Leave Aware):
 * 1. Respects SB Interlab working hours (08:00–17:00 Bangkok), Sundays, Company Holidays,
 *    and individual staff personal leaves — NEVER wakes or buzzes off-duty staff.
 * 2. Scans aiEnabled OPEN deals for:
 *    - Unanswered customer chats (>= 2 WORKING hours without staff reply) -> Rolling Merge Plan + Mobile LINE 1-Click Approve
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

  // Load Company Holidays & Personal Leaves from systemConfig in 1 query
  const scheduleConfigs = await prisma.systemConfig.findMany({
    where: { id: { in: ['company_day_offs', 'user_leaves'] } },
    select: { id: true, googleRefreshToken: true },
  });
  const holidayRow = scheduleConfigs.find((c) => c.id === 'company_day_offs');
  const leaveRow = scheduleConfigs.find((c) => c.id === 'user_leaves');
  const companyHolidays = new Set(parseHolidayDates(holidayRow?.googleRefreshToken));
  const allLeaves = parseUserLeaves(leaveRow?.googleRefreshToken);
  const leavesByUser = new Map<string, Set<string>>();
  for (const lv of allLeaves) {
    if (!leavesByUser.has(lv.userId)) leavesByUser.set(lv.userId, new Set());
    leavesByUser.get(lv.userId)!.add(lv.dateStr);
  }

  const outsideCompanyWorkingHours = !isWithinStaffWorkingHours(now, companyHolidays);

  const generatedByReason: Record<WatchdogTriggerReason, number> = {
    WATCHDOG_UNANSWERED: 0,
    WATCHDOG_UNANSWERED_GMAIL: 0,
    WATCHDOG_STALE: 0,
  };

  let scannedDeals = 0;
  let skippedOffDutyDeals = 0;
  let eligibleDeals = 0;
  let generatedPlans = 0;

  // Only scan and alert Sales during active company working hours
  if (!outsideCompanyWorkingHours) {
    const candidates = await prisma.opportunity.findMany({
      where: {
        aiEnabled: true,
        status: 'OPEN',
      },
      orderBy: [{ updatedAt: 'asc' }],
      take: 100,
      select: {
        id: true,
        ownerId: true,
        companyId: true,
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
          select: { status: true, createdAt: true, decidedAt: true },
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

    scannedDeals = candidates.length;
    const candidateCompanyIds = Array.from(
      new Set(candidates.map((c) => c.companyId).filter((id): id is string => Boolean(id)))
    );
    const gmailAlertCompanyIds =
      candidateCompanyIds.length > 0
        ? await fetchPipelineBoardGmailAlertCompanyIds(candidateCompanyIds).catch(() => [] as string[])
        : [];
    const gmailAlertSet = new Set(gmailAlertCompanyIds);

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
      const hasSynthesizedPendingPlan = latestPlan?.status === 'PENDING';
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
        hasSynthesizedPendingPlan,
        dueDate: opp.dueDate,
        createdAt: opp.createdAt,
        latestActivityAt: opp.activityLogs[0]?.createdAt ?? null,
        latestPlanAt,
        latestCustomerMessageAt,
        latestStaffMessageAt,
        hasInteractiveChat: interactiveThreads.length > 0,
        hasUnansweredGmail: Boolean(opp.companyId && gmailAlertSet.has(opp.companyId)),
        companyHolidays,
        ownerPersonalLeaves: leavesByUser.get(opp.ownerId),
        now,
      });

      if (decision.skippedOutsideWorkHours) {
        skippedOffDutyDeals += 1;
        continue;
      }

      if (decision.eligible && decision.reason) {
        eligibleList.push({
          dealId: opp.id,
          reason: decision.reason,
          priority: decision.priority,
        });
      }
    }

    eligibleDeals = eligibleList.length;
    eligibleList.sort((a, b) => b.priority - a.priority);
    const toProcess = eligibleList.slice(0, maxPlansPerRun);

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
  }

  // Background Memory Consolidation can run anytime (does not alert staff)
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
    outsideCompanyWorkingHours,
    scannedDeals,
    skippedOffDutyDeals,
    eligibleDeals,
    generatedPlans,
    generatedByReason,
    errors,
    memoryConsolidation,
  };
}
