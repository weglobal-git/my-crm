import {
  calculateElapsedWorkingMs,
  formatDateToDateKey,
  RED_CARD_WORKING_MS_THRESHOLD,
  toBangkokDateParts,
  WORK_DAY_END_HOUR,
  WORK_DAY_START_HOUR,
  WORK_MS_PER_DAY,
} from '@/lib/business-days';

export const WATCHDOG_PLAN_COOLDOWN_HOURS = 72;
export const WATCHDOG_UNANSWERED_CUSTOMER_MINUTES = 120; // 2 working hours
export const WATCHDOG_GMAIL_COOLDOWN_HOURS = 12;

export type WatchdogTriggerReason =
  | 'WATCHDOG_UNANSWERED'
  | 'WATCHDOG_UNANSWERED_GMAIL'
  | 'WATCHDOG_STALE';

export interface WatchdogCandidateInput {
  dealId: string;
  aiEnabled: boolean;
  status: string;
  hasPendingAiPlan: boolean;
  /** True only when an actual synthesized PENDING AgentActionPlan row exists in DB. */
  hasSynthesizedPendingPlan?: boolean;
  dueDate: Date | null;
  createdAt: Date;
  latestActivityAt: Date | null;
  latestPlanAt: Date | null;
  latestCustomerMessageAt: Date | null;
  latestStaffMessageAt: Date | null;
  hasInteractiveChat: boolean;
  hasUnansweredGmail?: boolean;
  companyHolidays?: Set<string>;
  ownerPersonalLeaves?: Set<string>;
  /** Defaults to true — prevents waking Sales at night, on Sundays, holidays, or personal leave. */
  respectWorkingHours?: boolean;
  now?: Date;
}

export interface WatchdogEligibilityDecision {
  eligible: boolean;
  reason: WatchdogTriggerReason | null;
  priority: number;
  silenceBusinessDays: number;
  skippedOutsideWorkHours?: boolean;
}

/**
 * Checks whether `now` falls within active SB Interlab working hours in Asia/Bangkok:
 * - 08:00–17:00 Bangkok time
 * - Not Sunday (day 0)
 * - Not a company holiday / Dayoff Saturday
 * - Not an approved personal leave day for the card owner
 */
export function isWithinStaffWorkingHours(
  now: Date,
  companyHolidays?: Set<string>,
  ownerPersonalLeaves?: Set<string>
): boolean {
  const parts = toBangkokDateParts(now);
  if (parts.day === 0) return false;
  if (parts.hours < WORK_DAY_START_HOUR || parts.hours >= WORK_DAY_END_HOUR) {
    return false;
  }
  const dateKey = formatDateToDateKey(now);
  if (companyHolidays?.has(dateKey)) return false;
  if (ownerPersonalLeaves?.has(dateKey)) return false;
  return true;
}

/**
 * Pure policy deciding whether an aiEnabled OPEN card needs an automatic AI Action Plan / Advice
 * without human clicking — strictly respecting staff working hours, holidays, personal leaves,
 * 2-working-hour unanswered SLA, and 72-hour stale cooldown.
 */
export function evaluateWatchdogEligibility(
  input: WatchdogCandidateInput
): WatchdogEligibilityDecision {
  if (!input.aiEnabled || input.status !== 'OPEN') {
    return { eligible: false, reason: null, priority: 0, silenceBusinessDays: 0 };
  }

  const now = input.now ?? new Date();
  const nowMs = now.getTime();
  const holidays = input.companyHolidays ?? new Set<string>();
  const personalLeaves = input.ownerPersonalLeaves ?? new Set<string>();
  const hasSynthesizedPlan =
    input.hasSynthesizedPendingPlan !== undefined
      ? input.hasSynthesizedPendingPlan
      : input.hasPendingAiPlan;

  // Hard Staff Work-Hours Gate: never wake or alert off-duty / holiday / on-leave staff
  if (
    input.respectWorkingHours !== false &&
    !isWithinStaffWorkingHours(now, holidays, personalLeaves)
  ) {
    return {
      eligible: false,
      reason: null,
      priority: 0,
      silenceBusinessDays: 0,
      skippedOutsideWorkHours: true,
    };
  }

  // Priority 1: Customer sent a message on LINE Group / WhatsApp and Sales hasn't replied
  // for >= 2 WORKING hours (pauses nights, Sundays, holidays, and owner's personal leaves).
  if (input.hasInteractiveChat && input.latestCustomerMessageAt) {
    const custMs = input.latestCustomerMessageAt.getTime();
    const staffMs = input.latestStaffMessageAt ? input.latestStaffMessageAt.getTime() : 0;
    const planMs = input.latestPlanAt ? input.latestPlanAt.getTime() : 0;

    const isUnansweredByStaff = custMs > staffMs;
    const hasNoPlanSinceCustomerMsg = planMs < custMs;

    if (isUnansweredByStaff && hasNoPlanSinceCustomerMsg) {
      const elapsedWorkingMs = calculateElapsedWorkingMs(
        input.latestCustomerMessageAt,
        now,
        holidays,
        {
          ceilingMs: 24 * 3600 * 1000,
          personalLeaves,
        }
      );
      const workingMinutesWaiting = elapsedWorkingMs / (60 * 1000);

      if (workingMinutesWaiting >= WATCHDOG_UNANSWERED_CUSTOMER_MINUTES) {
        return {
          eligible: true,
          reason: 'WATCHDOG_UNANSWERED',
          priority: 1000 + Math.min(5000, Math.round(workingMinutesWaiting)),
          silenceBusinessDays: 0,
        };
      }
    }
  }

  // Priority 1.5: Unanswered inbound Gmail detected on this deal's Account
  if (input.hasUnansweredGmail && !hasSynthesizedPlan) {
    const hoursSincePlan = input.latestPlanAt
      ? (nowMs - input.latestPlanAt.getTime()) / (3600 * 1000)
      : Infinity;
    if (hoursSincePlan >= WATCHDOG_GMAIL_COOLDOWN_HOURS) {
      return {
        eligible: true,
        reason: 'WATCHDOG_UNANSWERED_GMAIL',
        priority: 950,
        silenceBusinessDays: 0,
      };
    }
  }

  // Priority 2: Card is RED_OVERDUE (27 working hours silence or overdue Due Date)
  // and has no synthesized pending plan + passed 72h cooldown.
  if (hasSynthesizedPlan) {
    return { eligible: false, reason: null, priority: 0, silenceBusinessDays: 0 };
  }

  const activityCandidates = [
    input.latestActivityAt,
    input.latestCustomerMessageAt,
    input.latestStaffMessageAt,
  ].filter((d): d is Date => Boolean(d));
  const lastTouch =
    activityCandidates.length > 0
      ? new Date(Math.max(...activityCandidates.map((d) => d.getTime())))
      : input.createdAt;

  const elapsedWorkMs = calculateElapsedWorkingMs(lastTouch, now, holidays, {
    ceilingMs: RED_CARD_WORKING_MS_THRESHOLD * 30,
    personalLeaves,
  });
  const silenceBusinessDays = Math.floor(elapsedWorkMs / WORK_MS_PER_DAY);

  const isDueDateOverdue = Boolean(
    input.dueDate && formatDateToDateKey(input.dueDate) < formatDateToDateKey(now)
  );
  const isRedOverdue = elapsedWorkMs >= RED_CARD_WORKING_MS_THRESHOLD || isDueDateOverdue;

  if (isRedOverdue) {
    const cooldownMs = WATCHDOG_PLAN_COOLDOWN_HOURS * 60 * 60 * 1000;
    const cooldownElapsed =
      !input.latestPlanAt || nowMs - input.latestPlanAt.getTime() >= cooldownMs;

    if (cooldownElapsed) {
      return {
        eligible: true,
        reason: 'WATCHDOG_STALE',
        priority: 100 + Math.min(500, silenceBusinessDays),
        silenceBusinessDays,
      };
    }
  }

  return {
    eligible: false,
    reason: null,
    priority: 0,
    silenceBusinessDays,
  };
}
