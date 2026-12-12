import { NextResponse } from "next/server";
import { isCalendarReminderCronAuthorized } from "@/lib/calendar/calendar-reminder-policy";
import {
  getGmailConnectionStatus,
  syncGmailRepliesForTrackedEntities,
} from "@/lib/plan/gmail-client";
import { runHistoricalBackfillChunk } from "@/lib/plan/inbound-backfill-engine";
import { runInboundGmailLeadScan } from "@/lib/plan/inbound-lead-scanner";

export const dynamic = "force-dynamic";

/**
 * AI Inbox Watchdog Cron (invoked every 15 min via cron-job.org with Bearer CRON_SECRET
 * or daily by Vercel Cron):
 * 1. Syncs replies on tracked cards & sends Follow-up Due alerts
 * 2. Forward Delta Sync via Gmail historyId for unknown inbound emails & Webflow Forms
 * 3. Self-Retiring Historical Backfill: runs 1 safe chunk ONLY while backfillStatus === "RUNNING",
 *    and automatically retires permanently (0 Gmail/AI calls) once COMPLETED!
 */
export async function GET(request: Request) {
  const configuredSecret = process.env.CRON_SECRET;
  if (
    !isCalendarReminderCronAuthorized(
      request.headers.get("authorization"),
      configuredSecret
    )
  ) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const status = await getGmailConnectionStatus();
    if (!status.connected) {
      return NextResponse.json({
        success: true,
        skipped: "GMAIL_NOT_CONNECTED",
      });
    }

    const result = await syncGmailRepliesForTrackedEntities({
      force: true,
      enableAiTriage: true,
      checkFollowUpDue: true,
    });

    const inboundScan = await runInboundGmailLeadScan({
      trigger: "CRON",
      maxAiPerRun: 5,
      lookbackDays: 7,
    }).catch((err) => {
      console.warn(
        "[EXPORT-GMAIL-WATCHDOG] Inbound lead scan failed:",
        err instanceof Error ? err.message : err
      );
      return null;
    });

    // Self-Retiring Historical Backfill: instant ~15ms no-op once COMPLETED / IDLE / PAUSED
    const backfillChunk = await runHistoricalBackfillChunk({
      trigger: "CRON",
      maxThreadsPerChunk: 45,
      maxAiPerChunk: 8,
    }).catch((err) => {
      console.warn(
        "[EXPORT-GMAIL-WATCHDOG] Backfill chunk failed:",
        err instanceof Error ? err.message : err
      );
      return null;
    });

    console.info("[EXPORT-GMAIL-WATCHDOG] Completed", {
      newReplies: result.newRepliesCount,
      skippedNoise: result.skippedNoiseCount,
      notifications: result.notificationsSentCount,
      followUpAlerts: result.followUpAlertsSentCount,
      inboundScanned: inboundScan?.emailsScanned ?? 0,
      inboundSkippedZeroToken: inboundScan?.skippedZeroToken ?? 0,
      inboundAiAnalyzed: inboundScan?.aiAnalyzedCount ?? 0,
      inboundLeadsCreated: inboundScan?.leadsCreated ?? 0,
      inboundTokens: inboundScan?.totalTokens ?? 0,
      backfillThreads: backfillChunk?.threadsInPage ?? 0,
      backfillSkippedReason: backfillChunk?.skippedReason ?? null,
      backfillCompletedNow: backfillChunk?.completedNow ?? false,
    });

    return NextResponse.json({
      success: true,
      ...result,
      inboundScan,
      backfillChunk,
    });
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : "Export Gmail watchdog failed";
    console.error("[EXPORT-GMAIL-WATCHDOG] Error:", msg);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
