import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { requirePlanAdmin } from "@/lib/plan/auth";
import { DEFAULT_JOB_MUTEX_PROVIDER } from "@/lib/plan/core/api-cache-lease";
import type { AiManualProgressDto } from "@/lib/plan/core/country-report-types";

export const dynamic = "force-dynamic";

const JOB_LABELS: Record<string, string> = {
  brand_importer_discovery: "Thai-Brand Importer Discovery",
  website_deep_audit: "Website Deep Audit",
  contact_catalog_verify: "Buyer & Email Discovery",
  deep_company_research: "Priority Company Deep Research",
};

const SEC_PER_ITEM: Record<string, number> = {
  brand_importer_discovery: 35,
  website_deep_audit: 25,
  contact_catalog_verify: 30,
  deep_company_research: 40,
};

const RESEARCH_ENDPOINTS = Object.keys(JOB_LABELS);

/**
 * GET /api/plan/ai-progress
 *
 * Lightweight read-only telemetry endpoint for the floating Manual AI Mini-Progress Bar on `/plan`.
 * Inspects active `job_mutex` and `IN_FLIGHT` item leases written by `export-job:claim` / `ingest`
 * so the user can see live progress, elapsed time, and estimated minutes remaining without
 * closing their laptop mid-run.
 */
export async function GET() {
  try {
    await requirePlanAdmin();
    const now = new Date();
    const tenMinAgo = new Date(now.getTime() - 10 * 60 * 1000);

    const rows = await prisma.exportApiCacheEntry.findMany({
      where: {
        provider: DEFAULT_JOB_MUTEX_PROVIDER,
        endpointKey: { in: ["job_mutex", ...RESEARCH_ENDPOINTS] },
        OR: [
          { status: "IN_FLIGHT", lockExpiresAt: { gt: now } },
          {
            endpointKey: { in: RESEARCH_ENDPOINTS },
            status: { in: ["SUCCESS", "EMPTY", "PERMANENT_ERROR"] },
            updatedAt: { gte: tenMinAgo },
          },
        ],
      },
      select: {
        endpointKey: true,
        status: true,
        canonicalParamsJson: true,
        lockExpiresAt: true,
        fetchedAt: true,
        updatedAt: true,
      },
      take: 80,
    });

    const activeMutexJobs: Array<{ jobName: string; startedAt: Date }> = [];
    const activeItems: Array<{
      endpointKey: string;
      countryCode: string | null;
      startedAt: Date;
    }> = [];
    let completedRecentCount = 0;
    let latestCompletedMs = 0;
    let latestCompletedJobLabel: string | null = null;

    for (const row of rows) {
      const params =
        row.canonicalParamsJson &&
        typeof row.canonicalParamsJson === "object" &&
        !Array.isArray(row.canonicalParamsJson)
          ? (row.canonicalParamsJson as Record<string, unknown>)
          : {};

      const isActiveLease =
        row.status === "IN_FLIGHT" &&
        row.lockExpiresAt !== null &&
        row.lockExpiresAt.getTime() > now.getTime();

      if (row.endpointKey === "job_mutex" && isActiveLease) {
        const jobName = typeof params.jobName === "string" ? params.jobName : null;
        if (jobName && JOB_LABELS[jobName]) {
          activeMutexJobs.push({ jobName, startedAt: row.updatedAt });
        }
        continue;
      }

      if (RESEARCH_ENDPOINTS.includes(row.endpointKey)) {
        if (isActiveLease) {
          const cc =
            typeof params.countryCode === "string" && /^[A-Za-z]{2}$/.test(params.countryCode)
              ? params.countryCode.toUpperCase()
              : null;
          activeItems.push({
            endpointKey: row.endpointKey,
            countryCode: cc,
            startedAt: row.updatedAt,
          });
        } else if (
          (row.status === "SUCCESS" ||
            row.status === "EMPTY" ||
            row.status === "PERMANENT_ERROR") &&
          row.updatedAt.getTime() >= tenMinAgo.getTime()
        ) {
          completedRecentCount += 1;
          const completedTs = Math.max(
            row.fetchedAt ? row.fetchedAt.getTime() : 0,
            row.updatedAt.getTime()
          );
          if (completedTs > latestCompletedMs) {
            latestCompletedMs = completedTs;
            latestCompletedJobLabel = JOB_LABELS[row.endpointKey] ?? row.endpointKey;
          }
        }
      }
    }

    const isRunning = activeMutexJobs.length > 0 || activeItems.length > 0;
    const primaryJobType =
      activeItems[0]?.endpointKey ?? activeMutexJobs[0]?.jobName ?? null;
    const activeJobLabel = primaryJobType ? JOB_LABELS[primaryJobType] ?? primaryJobType : null;
    const activeCountries = Array.from(
      new Set(
        activeItems
          .map((i) => i.countryCode)
          .filter((c): c is string => Boolean(c) && c !== "ZZ")
      )
    );

    const startTimestamps = [
      ...activeMutexJobs.map((m) => m.startedAt.getTime()),
      ...activeItems.map((i) => i.startedAt.getTime()),
    ];
    const earliestStartMs =
      startTimestamps.length > 0 ? Math.min(...startTimestamps) : now.getTime();
    const elapsedSec = isRunning
      ? Math.max(0, Math.round((now.getTime() - earliestStartMs) / 1000))
      : 0;

    const inFlightCount = activeItems.length;
    const perItemSec = (primaryJobType && SEC_PER_ITEM[primaryJobType]) || 30;
    const estimatedBatchItems = Math.max(1, inFlightCount + completedRecentCount);
    const estimatedTotalSec = isRunning
      ? Math.max(60, Math.max(1, inFlightCount) * perItemSec)
      : 0;
    const estimatedTotalMin = isRunning ? Math.max(1, Math.ceil(estimatedTotalSec / 60)) : 0;
    const estimatedRemainingSec = isRunning
      ? Math.max(15, estimatedTotalSec - elapsedSec)
      : 0;

    let progressPct = 0;
    if (isRunning) {
      const completedRatio =
        completedRecentCount > 0 ? completedRecentCount / estimatedBatchItems : 0;
      const timeRatio = Math.min(0.88, elapsedSec / Math.max(60, estimatedTotalSec));
      progressPct = Math.round(Math.max(12, Math.min(92, Math.max(completedRatio, timeRatio) * 100)));
    } else if (completedRecentCount > 0) {
      progressPct = 100;
    }

    const payload: AiManualProgressDto = {
      isRunning,
      activeJobLabel,
      activeJobType: primaryJobType,
      activeCountries,
      inFlightCount,
      completedRecentCount,
      latestCompletedAt:
        latestCompletedMs > 0 ? new Date(latestCompletedMs).toISOString() : null,
      latestCompletedJobLabel,
      elapsedSec,
      estimatedTotalMin,
      estimatedRemainingSec,
      progressPct,
      checkedAt: now.toISOString(),
    };

    return NextResponse.json(payload);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to check AI progress";
    const status = msg.toLowerCase().includes("forbidden") ? 403 : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}
