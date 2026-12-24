import "server-only";

import prisma from "@/lib/prisma";
import { bangkokBoundary, getBangkokYear } from "@/lib/dashboard/sales-overview";
import type { AccountTargetPaceSummary } from "@/lib/target-pace";

/**
 * Selects one primary annual target when a company defines multiple currencies in the same year:
 * prefers THB (canonical HQ currency), otherwise the highest numeric target amount.
 */
function pickPrimaryTarget<T extends { currency: string; amount: number }>(rows: T[]): T {
  const thb = rows.find((r) => r.currency === "THB");
  if (thb) return thb;
  return rows.slice().sort((a, b) => b.amount - a.amount || a.currency.localeCompare(b.currency))[0];
}

/**
 * Batched, zero-N+1 server aggregator returning current-year Target Pace summaries
 * ONLY for accounts in `companyIds` that actually have a `CompanySaleTarget` for `year`.
 *
 * - Actual (WON): matches Dashboard Overview's official rule (SALES_DEAL, WON, goodsLoadingDate in year, matching currency)
 * - Open Pipeline: active OPEN SALES_DEAL in current year (goodsLoadingDate in year OR not yet scheduled) matching currency
 */
export async function getAccountTargetPaceMap(
  companyIds: readonly string[],
  options?: { year?: number }
): Promise<Map<string, AccountTargetPaceSummary>> {
  const result = new Map<string, AccountTargetPaceSummary>();
  const uniqueIds = Array.from(new Set(companyIds.filter((id) => Boolean(id))));
  if (uniqueIds.length === 0) return result;

  const currentYear = getBangkokYear();
  const year = options?.year ?? currentYear;

  const rawTargets = await prisma.companySaleTarget.findMany({
    where: {
      companyId: { in: uniqueIds },
      year,
    },
    select: {
      companyId: true,
      year: true,
      amount: true,
      currency: true,
    },
  });
  if (rawTargets.length === 0) return result;

  const targetsByCompany = new Map<string, Array<{ currency: string; amount: number }>>();
  for (const t of rawTargets) {
    const list = targetsByCompany.get(t.companyId) ?? [];
    list.push({ currency: t.currency || "THB", amount: Number(t.amount) });
    targetsByCompany.set(t.companyId, list);
  }

  const primaryByCompany = new Map<string, { currency: string; amount: number }>();
  for (const [cid, list] of targetsByCompany.entries()) {
    primaryByCompany.set(cid, pickPrimaryTarget(list));
  }

  const targetCompanyIds = Array.from(primaryByCompany.keys());
  const yearStart = bangkokBoundary(year, 0);
  const yearEnd = bangkokBoundary(year + 1, 0);

  const [wonGroups, openGroups] = await Promise.all([
    prisma.opportunity.groupBy({
      by: ["companyId", "currency"],
      where: {
        companyId: { in: targetCompanyIds },
        type: "SALES_DEAL",
        status: "WON",
        value: { not: null },
        goodsLoadingDate: { gte: yearStart, lt: yearEnd },
      },
      _sum: { value: true },
    }),
    year === currentYear
      ? prisma.opportunity.groupBy({
          by: ["companyId", "currency"],
          where: {
            companyId: { in: targetCompanyIds },
            type: "SALES_DEAL",
            status: "OPEN",
            value: { gt: 0 },
            OR: [
              { goodsLoadingDate: { gte: yearStart, lt: yearEnd } },
              { goodsLoadingDate: null },
            ],
          },
          _sum: { value: true },
        })
      : Promise.resolve([]),
  ]);

  const wonMap = new Map<string, number>();
  for (const row of wonGroups) {
    if (!row.companyId) continue;
    const key = `${row.companyId}::${row.currency || "THB"}`;
    wonMap.set(key, (wonMap.get(key) ?? 0) + (row._sum.value ?? 0));
  }

  const openMap = new Map<string, number>();
  for (const row of openGroups) {
    if (!row.companyId) continue;
    const key = `${row.companyId}::${row.currency || "THB"}`;
    openMap.set(key, (openMap.get(key) ?? 0) + (row._sum.value ?? 0));
  }

  for (const [companyId, primary] of primaryByCompany.entries()) {
    const key = `${companyId}::${primary.currency}`;
    result.set(companyId, {
      year,
      currency: primary.currency,
      target: primary.amount,
      actual: wonMap.get(key) ?? 0,
      openPipeline: openMap.get(key) ?? 0,
    });
  }

  return result;
}

/**
 * Computes (actual WON, openPipeline) per (year, currency) for all target rows of a single account
 * in 1 lightweight query — powers the `Account > Target` tab progress bars.
 */
export async function getSingleAccountTargetProgressMap(
  companyId: string,
  years: readonly number[]
): Promise<Map<string, { actual: number; openPipeline: number }>> {
  const progressMap = new Map<string, { actual: number; openPipeline: number }>();
  if (years.length === 0) return progressMap;

  const currentYear = getBangkokYear();
  const minYear = Math.min(...years);
  const maxYear = Math.max(...years);
  const minStart = bangkokBoundary(minYear, 0);
  const maxEnd = bangkokBoundary(maxYear + 1, 0);

  const deals = await prisma.opportunity.findMany({
    where: {
      companyId,
      type: "SALES_DEAL",
      status: { in: ["WON", "OPEN"] },
      value: { gt: 0 },
      OR: [
        { goodsLoadingDate: { gte: minStart, lt: maxEnd } },
        { status: "OPEN", goodsLoadingDate: null },
      ],
    },
    select: {
      status: true,
      value: true,
      currency: true,
      goodsLoadingDate: true,
    },
  });

  const yearSet = new Set(years);
  for (const deal of deals) {
    const val = deal.value ?? 0;
    if (val <= 0) continue;
    const curr = deal.currency || "THB";

    if (deal.status === "WON") {
      if (!deal.goodsLoadingDate) continue;
      const dealYear = getBangkokYear(deal.goodsLoadingDate);
      if (!yearSet.has(dealYear)) continue;
      const key = `${dealYear}::${curr}`;
      const prev = progressMap.get(key) ?? { actual: 0, openPipeline: 0 };
      prev.actual += val;
      progressMap.set(key, prev);
    } else if (deal.status === "OPEN") {
      const dealYear = deal.goodsLoadingDate
        ? getBangkokYear(deal.goodsLoadingDate)
        : currentYear;
      if (dealYear !== currentYear || !yearSet.has(dealYear)) continue;
      const key = `${dealYear}::${curr}`;
      const prev = progressMap.get(key) ?? { actual: 0, openPipeline: 0 };
      prev.openPipeline += val;
      progressMap.set(key, prev);
    }
  }

  return progressMap;
}

/**
 * Compact parser helper for account AI summary flags (keeps contact.ts lean).
 */
export function parseCompanyAiSummaryFlags(
  aiConfigs: ReadonlyArray<{ id: string; googleRefreshToken: string | null }>
): Map<string, boolean> {
  const aiSummaryMap = new Map<string, boolean>();
  for (const conf of aiConfigs) {
    if (!conf.googleRefreshToken) continue;
    try {
      const parsed = JSON.parse(conf.googleRefreshToken);
      const hasSummary = Boolean(
        (typeof parsed.companyProfile?.businessSummary === "string" &&
          parsed.companyProfile.businessSummary.trim().length > 0) ||
          (typeof parsed.businessSummary === "string" &&
            parsed.businessSummary.trim().length > 0)
      );
      if (hasSummary) {
        aiSummaryMap.set(conf.id.replace("account_ai_", ""), true);
      }
    } catch {
      // ignore malformed JSON
    }
  }
  return aiSummaryMap;
}
