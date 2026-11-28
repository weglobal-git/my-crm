import { computeSilenceMetrics } from './context';

export const WATCHDOG_PLAN_COOLDOWN_HOURS = 72;
export const WATCHDOG_UNANSWERED_CUSTOMER_MINUTES = 120;

export type WatchdogTriggerReason = 'WATCHDOG_UNANSWERED' | 'WATCHDOG_STALE';

export interface WatchdogCandidateInput {
  dealId: string;
  aiEnabled: boolean;
  status: string;
  hasPendingAiPlan: boolean;
  dueDate: Date | null;
  createdAt: Date;
  latestActivityAt: Date | null;
  latestPlanAt: Date | null;
  latestCustomerMessageAt: Date | null;
  latestStaffMessageAt: Date | null;
  hasInteractiveChat: boolean;
  now?: Date;
}

export interface WatchdogEligibilityDecision {
  eligible: boolean;
  reason: WatchdogTriggerReason | null;
  priority: number;
  silenceBusinessDays: number;
}

/**
 * Pure policy deciding whether an aiEnabled OPEN card needs an automatic AI Action Plan / Advice
 * without human clicking — strictly respecting cooldowns so Sales is never spammed.
 */
export function evaluateWatchdogEligibility(
  input: WatchdogCandidateInput
): WatchdogEligibilityDecision {
  if (!input.aiEnabled || input.status !== 'OPEN' || input.hasPendingAiPlan) {
    return { eligible: false, reason: null, priority: 0, silenceBusinessDays: 0 };
  }

  const now = input.now ?? new Date();
  const nowMs = now.getTime();

  // Priority 1: Customer sent a message on LINE Group / WhatsApp and Sales hasn't replied for >= 2 hours
  if (input.hasInteractiveChat && input.latestCustomerMessageAt) {
    const custMs = input.latestCustomerMessageAt.getTime();
    const staffMs = input.latestStaffMessageAt ? input.latestStaffMessageAt.getTime() : 0;
    const planMs = input.latestPlanAt ? input.latestPlanAt.getTime() : 0;
    const minutesWaiting = (nowMs - custMs) / (60 * 1000);

    const isUnansweredByStaff = custMs > staffMs;
    const hasNoPlanSinceCustomerMsg = planMs < custMs;

    if (
      isUnansweredByStaff &&
      hasNoPlanSinceCustomerMsg &&
      minutesWaiting >= WATCHDOG_UNANSWERED_CUSTOMER_MINUTES
    ) {
      return {
        eligible: true,
        reason: 'WATCHDOG_UNANSWERED',
        priority: 1000 + Math.min(5000, Math.round(minutesWaiting)),
        silenceBusinessDays: 0,
      };
    }
  }

  // Priority 2: Card is RED_OVERDUE and no AI plan/advice was generated in the last 72 hours
  const metrics = computeSilenceMetrics({
    now,
    status: input.status,
    dueDate: input.dueDate,
    createdAt: input.createdAt,
    latestActivityAt: input.latestActivityAt,
    latestExternalMessageAt: input.latestCustomerMessageAt ?? input.latestStaffMessageAt,
  });

  if (metrics.timingStatus === 'RED_OVERDUE') {
    const cooldownMs = WATCHDOG_PLAN_COOLDOWN_HOURS * 60 * 60 * 1000;
    const cooldownElapsed =
      !input.latestPlanAt || nowMs - input.latestPlanAt.getTime() >= cooldownMs;

    if (cooldownElapsed) {
      return {
        eligible: true,
        reason: 'WATCHDOG_STALE',
        priority: 100 + Math.min(500, metrics.silenceBusinessDays),
        silenceBusinessDays: metrics.silenceBusinessDays,
      };
    }
  }

  return {
    eligible: false,
    reason: null,
    priority: 0,
    silenceBusinessDays: metrics.silenceBusinessDays,
  };
}
