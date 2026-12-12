import "server-only";

import prisma from "@/lib/prisma";
import { CRM_CACHE_TAGS, cachedQuery } from "@/lib/cache/crm-cache";
import { resolveCountryFromDeal } from "@/lib/dashboard/sales-overview";
import { EXPORT_HS_OPTIONS, getCountryDisplayName } from "./constants";
import {
  getExportPlanSnapshot,
  type ExportPlanFilters,
  type ExportPlanSnapshot,
} from "./plan-snapshot";
import type {
  TrackingCrmCountryDto,
  TrackingMocCountryRankDto,
  TrackingOwnerDto,
} from "./core/tracking-types";

/**
 * Cross-instance Next.js Data Cache wrappers for `/radar` reference & snapshot data.
 *
 * SECURITY: Callers MUST enforce `canUserAccessPlan()` / `requirePlanAdmin()`
 * BEFORE invoking any cached query here. Every write route under `/api/plan/**`
 * invalidates these tags immediately via `{ expire: 0 }`.
 */
export async function getCachedExportPlanSnapshot(
  filters: ExportPlanFilters = {}
): Promise<ExportPlanSnapshot> {
  const keyParts = [
    "export-plan-snapshot-v1",
    String(filters.year ?? "latest"),
    String(filters.month ?? "latest"),
    (filters.hsCode || "ALL").trim().toUpperCase(),
    (filters.country || "ALL").trim().toUpperCase(),
    String(filters.platform || "ALL"),
    String(filters.productId || "NONE"),
  ];

  return cachedQuery(
    () => getExportPlanSnapshot(filters),
    keyParts,
    {
      revalidate: 120,
      tags: [
        CRM_CACHE_TAGS.exportPlanData,
        CRM_CACHE_TAGS.exportMocStats,
        CRM_CACHE_TAGS.dashboardSales,
        CRM_CACHE_TAGS.productList,
      ],
    }
  );
}

/**
 * Cached per-HS6 Thailand MOC export rankings for the latest period.
 * Eliminates repeated scans of `ExportMocStat` on every `/radar` visit.
 */
export async function getCachedMocRankingsByHs(): Promise<
  Record<string, TrackingMocCountryRankDto[]>
> {
  return cachedQuery(
    async () => {
      const latestMocPeriod = await prisma.exportMocStat.findFirst({
        orderBy: [{ year: "desc" }, { month: "desc" }],
        select: { year: true, month: true },
      });

      const hs6Codes = EXPORT_HS_OPTIONS.filter((h) => h.code !== "ALL").map(
        (h) => h.code
      );
      const mocRows = latestMocPeriod
        ? await prisma.exportMocStat.findMany({
            where: {
              year: latestMocPeriod.year,
              month: latestMocPeriod.month,
              hsCode: { in: hs6Codes },
            },
            select: {
              hsCode: true,
              countryCode: true,
              countryNameEn: true,
              accValueThb: true,
            },
          })
        : [];

      const mocByHsMap = new Map<
        string,
        Map<string, { countryName: string; thExportYtdThb: number }>
      >();
      mocByHsMap.set("ALL", new Map());
      for (const code of hs6Codes) mocByHsMap.set(code, new Map());

      for (const row of mocRows) {
        const cc = row.countryCode.toUpperCase();
        if (cc === "TH" || cc === "XX" || cc === "ZZ") continue;
        const val = Number(row.accValueThb || 0);
        if (val <= 0) continue;
        const displayName = getCountryDisplayName(cc) || row.countryNameEn || cc;

        const addToBucket = (bucketKey: string) => {
          const bucket = mocByHsMap.get(bucketKey);
          if (!bucket) return;
          const existing = bucket.get(cc);
          if (existing) {
            existing.thExportYtdThb += val;
          } else {
            bucket.set(cc, { countryName: displayName, thExportYtdThb: val });
          }
        };

        addToBucket("ALL");
        addToBucket(row.hsCode);
      }

      const mocRankingsByHs: Record<string, TrackingMocCountryRankDto[]> = {};
      for (const [hsKey, countryMap] of mocByHsMap.entries()) {
        mocRankingsByHs[hsKey] = Array.from(countryMap.entries())
          .map(([countryCode, info]) => ({
            countryCode,
            countryName: info.countryName,
            thExportYtdThb: info.thExportYtdThb,
          }))
          .sort((a, b) => b.thExportYtdThb - a.thExportYtdThb);
      }

      return mocRankingsByHs;
    },
    ["export-moc-rankings-by-hs-v1"],
    {
      revalidate: 3600,
      tags: [CRM_CACHE_TAGS.exportMocStats],
    }
  );
}

/**
 * Cached WON CRM export sales countries with actual revenue (`value > 0`).
 * Invalidated immediately whenever Pipeline deals change via `dashboardSales`.
 */
export async function getCachedCrmExportedCountries(): Promise<
  TrackingCrmCountryDto[]
> {
  return cachedQuery(
    async () => {
      const crmWonDeals = await prisma.opportunity.findMany({
        where: {
          type: "SALES_DEAL",
          status: "WON",
          value: { gt: 0 },
        },
        select: {
          id: true,
          companyId: true,
          company: {
            select: {
              name: true,
              displayName: true,
              country: true,
              addresses: { select: { country: true }, take: 1 },
            },
          },
        },
      });

      const crmCountryMap = new Map<
        string,
        {
          countryCode: string;
          countryName: string;
          dealCount: number;
          accounts: Set<string>;
        }
      >();

      for (const deal of crmWonDeals) {
        const resolved = resolveCountryFromDeal({
          id: deal.id,
          topic: "",
          status: "WON",
          value: null,
          currency: null,
          goodsLoadingDate: null,
          companyId: deal.companyId,
          company: deal.company,
        });
        if (resolved.code === "TH") continue;
        const entry = crmCountryMap.get(resolved.code) || {
          countryCode: resolved.code,
          countryName: resolved.name,
          dealCount: 0,
          accounts: new Set<string>(),
        };
        entry.dealCount += 1;
        if (deal.companyId) {
          entry.accounts.add(deal.companyId);
        } else if (deal.company?.name) {
          entry.accounts.add(deal.company.name);
        }
        crmCountryMap.set(resolved.code, entry);
      }

      return Array.from(crmCountryMap.values())
        .map((entry) => ({
          countryCode: entry.countryCode,
          countryName: entry.countryName,
          dealCount: entry.dealCount,
          accountCount: entry.accounts.size,
        }))
        .sort(
          (a, b) =>
            b.dealCount - a.dealCount ||
            a.countryName.localeCompare(b.countryName)
        );
    },
    ["export-crm-won-countries-v1"],
    {
      revalidate: 300,
      tags: [CRM_CACHE_TAGS.dashboardSales],
    }
  );
}

/**
 * Cached staff directory eligible to own export tracking cards.
 */
export async function getCachedExportTrackingOwners(): Promise<
  TrackingOwnerDto[]
> {
  return cachedQuery(
    async () => {
      const rawOwners = await prisma.user.findMany({
        where: {
          isAiSystemUser: false,
          OR: [
            { role: "ADMIN" },
            { role: "MANAGEMENT" },
            {
              departments: {
                some: { name: { contains: "Export", mode: "insensitive" } },
              },
            },
          ],
        },
        select: { id: true, name: true, email: true, image: true },
        orderBy: { name: "asc" },
      });

      return rawOwners.map((u) => ({
        id: u.id,
        name: u.name || u.email || "Staff",
        email: u.email,
        image: u.image,
      }));
    },
    ["export-tracking-owners-v1"],
    {
      revalidate: 300,
      tags: [CRM_CACHE_TAGS.usersDirectory],
    }
  );
}
