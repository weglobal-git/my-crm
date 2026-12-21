import { NextRequest, NextResponse } from "next/server";
import { getCachedServerSession } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { loadAllCompanyMailboxSnapshot } from "@/lib/gmail/company-gmail-pool";
import { getCronHealthSnapshot } from "@/lib/cron/cron-health";
import { getMonthlyAiUsageSummary } from "@/lib/ai/usage-meter";
import type { MonthlyAiUsageSummaryDTO } from "@/lib/ai/usage-meter-core";
import type { EvaluatedCronHealthState } from "@/lib/cron/cron-health-core";

export const dynamic = "force-dynamic";

const NEON_FREE_LIMIT_BYTES = 512 * 1024 * 1024; // 512 MB reference limit
const CACHE_TTL_MS = 30_000;

export interface SystemHealthPayload {
  success: true;
  checkedAt: string;
  database: {
    sizeBytes: number;
    limitBytes: number;
    usedPercent: number;
    counts: {
      deals: number;
      activityLogs: number;
      externalMessages: number;
      pendingMessages: number;
      pendingAiPlans: number;
    };
  };
  gmail: {
    teamInboxConnected: boolean;
    connectedCount: number;
    keyMismatchCount: number;
    emails: string[];
  };
  channels: {
    whatsappThreads: number;
    whatsappLastMessageAt: string | null;
    lineThreads: number;
    lineLastMessageAt: string | null;
    pendingMessages: number;
  };
  cron: {
    totalJobs: number;
    healthyCount: number;
    issueCount: number;
    overallHealth: EvaluatedCronHealthState;
    jobs: Array<{
      id: string;
      label: string;
      health: string;
      lastRunAt: string | null;
      lastStatus: string | null;
    }>;
  };
  ai: MonthlyAiUsageSummaryDTO;
}

let cachedHealth: { expiresAt: number; payload: SystemHealthPayload } | null = null;

export async function GET(request: NextRequest) {
  const session = await getCachedServerSession();
  const isAdmin =
    session?.user?.role === "ADMIN" ||
    session?.user?.email === "weglobal.server@gmail.com";
  if (!session || !isAdmin) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const bypassCache = request.nextUrl.searchParams.get("refresh") === "1";
  const now = Date.now();
  if (!bypassCache && cachedHealth && cachedHealth.expiresAt > now) {
    return NextResponse.json(cachedHealth.payload);
  }

  try {
    const [
      dbSizeRows,
      deals,
      activityLogs,
      externalMessages,
      pendingMessages,
      pendingAiPlans,
      whatsappThreads,
      lineThreads,
      latestWaThread,
      latestLineThread,
      mailboxSnapshot,
      cronSnapshot,
      aiSummary,
    ] = await Promise.all([
      prisma.$queryRaw<Array<{ size_bytes: bigint }>>`
        SELECT pg_database_size(current_database())::bigint AS size_bytes
      `,
      prisma.opportunity.count(),
      prisma.activityLog.count(),
      prisma.externalMessage.count(),
      prisma.externalMessage.count({ where: { batchStatus: "PENDING" } }),
      prisma.agentActionPlan.count({ where: { status: "PENDING" } }),
      prisma.channelThread.count({
        where: { platform: "WHATSAPP_COEX", status: "ACTIVE" },
      }),
      prisma.channelThread.count({
        where: {
          platform: { in: ["LINE_GROUP", "LINE_1TO1_STAFF"] },
          status: "ACTIVE",
        },
      }),
      prisma.channelThread.findFirst({
        where: { platform: "WHATSAPP_COEX", lastMessageAt: { not: null } },
        orderBy: { lastMessageAt: "desc" },
        select: { lastMessageAt: true },
      }),
      prisma.channelThread.findFirst({
        where: {
          platform: { in: ["LINE_GROUP", "LINE_1TO1_STAFF"] },
          lastMessageAt: { not: null },
        },
        orderBy: { lastMessageAt: "desc" },
        select: { lastMessageAt: true },
      }),
      loadAllCompanyMailboxSnapshot(),
      getCronHealthSnapshot(),
      getMonthlyAiUsageSummary(),
    ]);

    const sizeBytes = Number(dbSizeRows[0]?.size_bytes ?? BigInt(0));
    const usedPercent = Math.min(100, (sizeBytes / NEON_FREE_LIMIT_BYTES) * 100);

    const activeEmails = mailboxSnapshot.active.map((m) => m.emailAddress);
    const teamInboxConnected = activeEmails.some(
      (e) => e.toLowerCase() === "export@carebeau-enjoy.com"
    );
    const keyMismatchCount = mailboxSnapshot.statuses.filter((s) => s.keyMismatch).length;

    const healthyCount = cronSnapshot.healthyCount;
    const issueCount = cronSnapshot.errorCount + cronSnapshot.staleCount;
    const overallHealth: EvaluatedCronHealthState =
      cronSnapshot.errorCount > 0
        ? "ERROR"
        : cronSnapshot.staleCount > 0
        ? "STALE"
        : cronSnapshot.healthyCount > 0
        ? "HEALTHY"
        : "NEVER_RUN";

    const payload: SystemHealthPayload = {
      success: true,
      checkedAt: new Date(now).toISOString(),
      database: {
        sizeBytes,
        limitBytes: NEON_FREE_LIMIT_BYTES,
        usedPercent,
        counts: {
          deals,
          activityLogs,
          externalMessages,
          pendingMessages,
          pendingAiPlans,
        },
      },
      gmail: {
        teamInboxConnected,
        connectedCount: activeEmails.length,
        keyMismatchCount,
        emails: activeEmails,
      },
      channels: {
        whatsappThreads,
        whatsappLastMessageAt: latestWaThread?.lastMessageAt?.toISOString() ?? null,
        lineThreads,
        lineLastMessageAt: latestLineThread?.lastMessageAt?.toISOString() ?? null,
        pendingMessages,
      },
      cron: {
        totalJobs: cronSnapshot.jobs.length,
        healthyCount,
        issueCount,
        overallHealth,
        jobs: cronSnapshot.jobs.map((j) => ({
          id: j.id,
          label: j.label,
          health: j.health,
          lastRunAt: j.lastRunAt,
          lastStatus: j.lastStatus,
        })),
      },
      ai: aiSummary,
    };

    cachedHealth = { expiresAt: now + CACHE_TTL_MS, payload };
    return NextResponse.json(payload);
  } catch (error) {
    console.error("[SYSTEM-HEALTH] Failed to gather health metrics:", error);
    return NextResponse.json(
      { success: false, error: "Failed to gather system health" },
      { status: 500 }
    );
  }
}
