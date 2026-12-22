import "server-only";

import { after } from "next/server";
import prisma from "@/lib/prisma";
import {
  extractGeminiTokenUsage,
  mergeMonthlyAiUsageRecord,
  parseStoredMonthlyAiUsage,
  summarizeMonthlyAiUsage,
  type AiUsageFeatureKey,
  type GeminiUsageMetadataLike,
  type MonthlyAiUsageSummaryDTO,
} from "./usage-meter-core";

function currentYearMonth(): string {
  const now = new Date();
  return `${now.getFullYear()}_${String(now.getMonth() + 1).padStart(2, "0")}`;
}

function monthlyConfigId(yearMonth: string): string {
  return `ai_monthly_usage_${yearMonth}`;
}

// Serialize concurrent writes inside the same server instance so parallel Gemini calls
// never overwrite each other's monthly totals or per-feature breakdowns.
let writeQueue: Promise<void> = Promise.resolve();
let budgetCache: { expiresAt: number; limitUsd: number; monthlyCostUsd: number } | null = null;

export function invalidateAiBudgetCache(): void {
  budgetCache = null;
}

export async function readGlobalAiBudgetLimitUsd(): Promise<number> {
  try {
    const row = await prisma.systemConfig.findUnique({
      where: { id: "ai_budget_limit" },
      select: { googleRefreshToken: true },
    });
    if (row?.googleRefreshToken) {
      const parsed = JSON.parse(row.googleRefreshToken) as { limitUsd?: unknown };
      if (typeof parsed.limitUsd === "number" && parsed.limitUsd > 0) {
        return parsed.limitUsd;
      }
    }
  } catch {
    // fallback safely
  }
  return 1.0;
}

/**
 * Records token usage and verified USD/THB cost for ANY Gemini API call across the CRM.
 * Safe to invoke without breaking callers (never throws into request handlers).
 */
export function recordGeminiUsage(params: {
  feature: AiUsageFeatureKey;
  model: string;
  usageMetadata?: GeminiUsageMetadataLike | null;
  hasAudioInput?: boolean;
}): Promise<void> {
  const usage = extractGeminiTokenUsage(params.usageMetadata, {
    hasAudioInput: params.hasAudioInput,
  });
  if (usage.totalTokens === 0 && usage.inputTokens === 0 && usage.outputTokens === 0) {
    return Promise.resolve();
  }

  const task = writeQueue.then(async () => {
    try {
      const ym = currentYearMonth();
      const id = monthlyConfigId(ym);
      const [existingRow, budgetLimitUsd] = await Promise.all([
        prisma.systemConfig.findUnique({
          where: { id },
          select: { googleRefreshToken: true },
        }),
        readGlobalAiBudgetLimitUsd(),
      ]);

      const current = parseStoredMonthlyAiUsage(
        existingRow?.googleRefreshToken,
        ym,
        budgetLimitUsd
      );
      const next = mergeMonthlyAiUsageRecord(current, {
        feature: params.feature,
        model: params.model,
        usage,
      });

      await prisma.systemConfig.upsert({
        where: { id },
        create: { id, googleRefreshToken: JSON.stringify(next) },
        update: { googleRefreshToken: JSON.stringify(next) },
      });

      budgetCache = {
        expiresAt: Date.now() + 30_000,
        limitUsd: budgetLimitUsd,
        monthlyCostUsd: next.costUsd,
      };
    } catch (err) {
      console.warn(
        "[AI-USAGE-METER] Failed to record Gemini usage:",
        err instanceof Error ? err.message : err
      );
    }
  });

  writeQueue = task.catch(() => undefined);
  return task;
}

/**
 * Zero-latency usage recording hook: schedules DB persistence via Next.js `after()`
 * when inside a request scope (so Vercel waits for it without delaying the HTTP response),
 * falling back to fire-and-forget in scripts/background workers.
 */
export function scheduleGeminiUsageRecord(params: {
  feature: AiUsageFeatureKey;
  model: string;
  usageMetadata?: GeminiUsageMetadataLike | null;
  hasAudioInput?: boolean;
}): void {
  try {
    after(async () => {
      await recordGeminiUsage(params);
    });
  } catch {
    void recordGeminiUsage(params);
  }
}

export async function getMonthlyAiUsageSummary(): Promise<MonthlyAiUsageSummaryDTO> {
  const ym = currentYearMonth();
  const id = monthlyConfigId(ym);
  const rows = await prisma.systemConfig.findMany({
    where: { id: { in: ["ai_budget_limit", id] } },
    select: { id: true, googleRefreshToken: true },
  });
  const map = new Map(rows.map((r) => [r.id, r.googleRefreshToken]));

  let budgetLimitUsd = 1.0;
  const rawLimit = map.get("ai_budget_limit");
  if (rawLimit) {
    try {
      const parsed = JSON.parse(rawLimit) as { limitUsd?: unknown };
      if (typeof parsed.limitUsd === "number" && parsed.limitUsd > 0) {
        budgetLimitUsd = parsed.limitUsd;
      }
    } catch {
      // keep default
    }
  }

  const stored = parseStoredMonthlyAiUsage(map.get(id), ym, budgetLimitUsd);
  return summarizeMonthlyAiUsage(stored, budgetLimitUsd);
}

export async function checkMonthlyAiBudget(): Promise<{
  allowed: boolean;
  monthlyCostUsd: number;
  budgetLimitUsd: number;
}> {
  const now = Date.now();
  if (budgetCache && budgetCache.expiresAt > now) {
    return {
      allowed: budgetCache.monthlyCostUsd < budgetCache.limitUsd,
      monthlyCostUsd: budgetCache.monthlyCostUsd,
      budgetLimitUsd: budgetCache.limitUsd,
    };
  }
  const summary = await getMonthlyAiUsageSummary();
  budgetCache = {
    expiresAt: now + 30_000,
    limitUsd: summary.budgetLimit,
    monthlyCostUsd: summary.monthlyCost,
  };
  return {
    allowed: summary.monthlyCost < summary.budgetLimit,
    monthlyCostUsd: summary.monthlyCost,
    budgetLimitUsd: summary.budgetLimit,
  };
}
