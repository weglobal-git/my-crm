import { DASHBOARD_TIME_ZONE } from "@/lib/dashboard/sales-overview";

export interface AccountTargetPaceSummary {
  year: number;
  currency: string;
  target: number;
  /** Closed WON sales revenue in the target year matching `currency`. */
  actual: number;
  /** Active OPEN pipeline sales value in the target year matching `currency`. */
  openPipeline: number;
}

export type TargetPaceStatus =
  | "achieved"
  | "on_pace"
  | "slightly_behind"
  | "behind"
  | "zero_target";

export interface YearElapsedInfo {
  elapsedDays: number;
  daysInYear: number;
  /** 0..1 fraction of the target year elapsed as of `now` (Asia/Bangkok). */
  elapsedRatio: number;
  remainingDays: number;
  remainingMonths: number;
  isCurrentYear: boolean;
  isPastYear: boolean;
}

export interface EvaluatedTargetPace {
  year: number;
  currency: string;
  target: number;
  actual: number;
  openPipeline: number;
  projectedTotal: number;
  /** Expected cumulative revenue by today (target * elapsedRatio). */
  expectedToDate: number;
  /** 0..100 marker position on the annual bar. */
  expectedPct: number;
  /** Actual % of annual target (can exceed 100). */
  actualPct: number;
  /** (Actual + Open Pipeline) % of annual target (can exceed 100). */
  projectedPct: number;
  /** Clamped 0..100 visual width for Actual solid fill. */
  actualBarPct: number;
  /** Clamped 0..100 visual width for Open Pipeline translucent extension (starts at actualBarPct). */
  openBarPct: number;
  /** Actual minus Expected-to-date (>0 ahead of pace, <0 behind pace). */
  paceGap: number;
  /** Actual / Expected-to-date (1.0 = exactly on pace). */
  paceRatio: number;
  /** Remaining revenue needed to hit 100% of annual target (min 0). */
  remainingToTarget: number;
  /** Average monthly revenue needed across remaining months to hit annual target. */
  monthlyNeeded: number | null;
  status: TargetPaceStatus;
  elapsed: YearElapsedInfo;
}

const CURRENCY_SYMBOLS: Record<string, string> = {
  THB: "฿",
  USD: "$",
  EUR: "€",
  CNY: "¥",
};

const DAYS_BEFORE_MONTH_COMMON = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];
const DAYS_BEFORE_MONTH_LEAP = [0, 31, 60, 91, 121, 152, 182, 213, 244, 274, 305, 335];

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function getBangkokDateParts(now = new Date()): {
  year: number;
  month: number;
  day: number;
} {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: DASHBOARD_TIME_ZONE,
    year: "numeric",
    month: "numeric",
    day: "numeric",
  }).formatToParts(now);

  let year = now.getUTCFullYear();
  let month = now.getUTCMonth() + 1;
  let day = now.getUTCDate();
  for (const part of parts) {
    if (part.type === "year") year = Number(part.value);
    else if (part.type === "month") month = Number(part.value);
    else if (part.type === "day") day = Number(part.value);
  }
  return { year, month, day };
}

/**
 * Day-of-Year elapsed progress in Asia/Bangkok timezone.
 * Ramps smoothly every day (e.g., Jan 15 ≈ 4.1%, Jun 30 ≈ 49.6%, Dec 31 = 100%)
 * so sales never face a sudden cliff on Day 1 of a new month.
 */
export function getYearElapsedInfo(year: number, now = new Date()): YearElapsedInfo {
  const { year: nowYear, month: nowMonth, day: nowDay } = getBangkokDateParts(now);
  const leap = isLeapYear(year);
  const daysInYear = leap ? 366 : 365;

  if (year < nowYear) {
    return {
      elapsedDays: daysInYear,
      daysInYear,
      elapsedRatio: 1,
      remainingDays: 0,
      remainingMonths: 0,
      isCurrentYear: false,
      isPastYear: true,
    };
  }

  if (year > nowYear) {
    return {
      elapsedDays: 0,
      daysInYear,
      elapsedRatio: 0,
      remainingDays: daysInYear,
      remainingMonths: 12,
      isCurrentYear: false,
      isPastYear: false,
    };
  }

  const table = leap ? DAYS_BEFORE_MONTH_LEAP : DAYS_BEFORE_MONTH_COMMON;
  const monthIdx = Math.min(Math.max(nowMonth - 1, 0), 11);
  const elapsedDays = Math.min(Math.max(table[monthIdx] + nowDay, 1), daysInYear);
  const elapsedRatio = elapsedDays / daysInYear;
  const remainingDays = Math.max(daysInYear - elapsedDays, 0);
  const remainingMonths = remainingDays / (daysInYear / 12);

  return {
    elapsedDays,
    daysInYear,
    elapsedRatio,
    remainingDays,
    remainingMonths,
    isCurrentYear: true,
    isPastYear: false,
  };
}

export function evaluateTargetPace(
  summary: AccountTargetPaceSummary,
  now = new Date()
): EvaluatedTargetPace {
  const target = Math.max(Number(summary.target) || 0, 0);
  const actual = Math.max(Number(summary.actual) || 0, 0);
  const openPipeline = Math.max(Number(summary.openPipeline) || 0, 0);
  const projectedTotal = actual + openPipeline;
  const elapsed = getYearElapsedInfo(summary.year, now);

  if (target <= 0) {
    return {
      year: summary.year,
      currency: summary.currency || "THB",
      target: 0,
      actual,
      openPipeline,
      projectedTotal,
      expectedToDate: 0,
      expectedPct: Math.round(elapsed.elapsedRatio * 1000) / 10,
      actualPct: 0,
      projectedPct: 0,
      actualBarPct: 0,
      openBarPct: 0,
      paceGap: actual,
      paceRatio: 1,
      remainingToTarget: 0,
      monthlyNeeded: null,
      status: "zero_target",
      elapsed,
    };
  }

  const expectedToDate = target * elapsed.elapsedRatio;
  const expectedPct = Math.min(Math.max(elapsed.elapsedRatio * 100, 0), 100);
  const actualPct = (actual / target) * 100;
  const projectedPct = (projectedTotal / target) * 100;
  const actualBarPct = Math.min(Math.max(actualPct, 0), 100);
  const openBarPct = Math.max(Math.min(projectedPct, 100) - actualBarPct, 0);
  const paceGap = actual - expectedToDate;
  const paceRatio = expectedToDate > 0 ? actual / expectedToDate : 1;
  const remainingToTarget = Math.max(target - actual, 0);
  const monthlyNeeded =
    elapsed.isCurrentYear && remainingToTarget > 0 && elapsed.remainingMonths >= 0.5
      ? remainingToTarget / elapsed.remainingMonths
      : null;

  let status: TargetPaceStatus;
  if (actual >= target) {
    status = "achieved";
  } else if (actual >= expectedToDate) {
    status = "on_pace";
  } else if (paceRatio >= 0.75) {
    status = "slightly_behind";
  } else {
    status = "behind";
  }

  return {
    year: summary.year,
    currency: summary.currency || "THB",
    target,
    actual,
    openPipeline,
    projectedTotal,
    expectedToDate,
    expectedPct,
    actualPct,
    projectedPct,
    actualBarPct,
    openBarPct,
    paceGap,
    paceRatio,
    remainingToTarget,
    monthlyNeeded,
    status,
    elapsed,
  };
}

export function getCurrencySymbol(currency: string): string {
  return CURRENCY_SYMBOLS[(currency || "THB").toUpperCase()] ?? `${currency} `;
}

function trimTrailingZero(n: number): string {
  const fixed = n.toFixed(1);
  return fixed.endsWith(".0") ? fixed.slice(0, -2) : fixed;
}

/**
 * Ultra-compact money formatter for cards & pills (e.g. ฿7.2M, ฿850K, $19.8K, ฿0).
 */
export function formatCompactTargetMoney(amount: number, currency = "THB"): string {
  const abs = Math.abs(amount);
  const sign = amount < 0 ? "-" : "";
  const symbol = getCurrencySymbol(currency);

  if (abs >= 1_000_000_000) {
    return `${sign}${symbol}${trimTrailingZero(abs / 1_000_000_000)}B`;
  }
  if (abs >= 1_000_000) {
    return `${sign}${symbol}${trimTrailingZero(abs / 1_000_000)}M`;
  }
  if (abs >= 1_000) {
    const k = abs / 1_000;
    return `${sign}${symbol}${k >= 100 ? Math.round(k) : trimTrailingZero(k)}K`;
  }
  return `${sign}${symbol}${Math.round(abs).toLocaleString("en-US")}`;
}

export function formatFullTargetMoney(amount: number, currency = "THB"): string {
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: currency || "THB",
      maximumFractionDigits: 0,
    }).format(Math.round(amount));
  } catch {
    return `${getCurrencySymbol(currency)}${Math.round(amount).toLocaleString("en-US")}`;
  }
}

export function formatSignedPaceGap(paceGap: number, currency = "THB"): string {
  if (Math.abs(paceGap) < 1) return "On pace";
  const prefix = paceGap > 0 ? "+" : "-";
  return `${prefix}${formatCompactTargetMoney(Math.abs(paceGap), currency)}`;
}

/**
 * Rich hover tooltip summarizing annual target, actual WON, open pipeline, and Day-of-Year pace.
 */
export function buildTargetPaceTooltip(pace: EvaluatedTargetPace): string {
  const lines = [
    `${pace.year} Target: ${formatFullTargetMoney(pace.target, pace.currency)}`,
    `Actual (WON): ${formatFullTargetMoney(pace.actual, pace.currency)} (${Math.round(pace.actualPct)}%)`,
  ];
  if (pace.openPipeline > 0) {
    lines.push(
      `Open Pipeline: +${formatFullTargetMoney(pace.openPipeline, pace.currency)} (Total ${Math.round(pace.projectedPct)}%)`
    );
  }
  if (pace.target > 0) {
    if (pace.elapsed.isPastYear) {
      lines.push(
        pace.status === "achieved"
          ? "Status: Annual target achieved"
          : `Shortfall: ${formatFullTargetMoney(pace.remainingToTarget, pace.currency)}`
      );
    } else {
      lines.push(
        `Pace by today (${Math.round(pace.expectedPct)}% of year): ${formatFullTargetMoney(pace.expectedToDate, pace.currency)}`
      );
      if (pace.status === "achieved") {
        lines.push("Status: Annual target achieved");
      } else if (pace.paceGap >= 0) {
        lines.push(`Ahead of pace: +${formatFullTargetMoney(pace.paceGap, pace.currency)}`);
      } else {
        lines.push(`Behind pace: -${formatFullTargetMoney(Math.abs(pace.paceGap), pace.currency)}`);
      }
      if (pace.monthlyNeeded !== null) {
        lines.push(
          `Need ~${formatCompactTargetMoney(pace.monthlyNeeded, pace.currency)}/mo for remaining months`
        );
      }
    }
  }
  return lines.join("\n");
}
