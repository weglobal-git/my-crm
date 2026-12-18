import { NextResponse } from "next/server";
import { isCalendarReminderCronAuthorized } from "@/lib/calendar/calendar-reminder-policy";
import {
  getGmailConnectionStatus,
  syncGmailRepliesForTrackedEntities,
} from "@/lib/plan/gmail-client";
import { runHistoricalBackfillChunk } from "@/lib/plan/inbound-backfill-engine";
import { runInboundGmailLeadScan } from "@/lib/plan/inbound-lead-scanner";
import { recordCronHeartbeat } from "@/lib/cron/cron-health";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * AI Inbox Watchdog Cron (invoked every 15 min via cron-job.org with Bearer CRON_SECRET
 * or daily by Vercel Cron):
 * 1. Syncs replies on tracked cards & sends Follow-up Due alerts
 * 2. Forward Delta Sync via Gmail historyId for unknown inbound emails & Webflow Forms
 * 3. Self-Retiring Historical Backfill: runs 1 safe chunk ONLY while backfillStatus === "RUNNING",
 *    and automatically retires permanently (0 Gmail/AI calls) once COMPLETED!
 *
 * Strictly budgeted to stay < 15s end-to-end so cron-job.org's free 30s timeout never trips.
 */
export async function GET(request: Request) {
  const startedAt = Date.now();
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
      await recordCronHeartbeat("export-gmail-watchdog", {
        status: "skipped",
        durationMs: Date.now() - startedAt,
        summary: "GMAIL_NOT_CONNECTED",
      });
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
      maxAiPerRun: 3,
      lookbackDays: 7,
    }).catch((err) => {
      console.warn(
        "[EXPORT-GMAIL-WATCHDOG] Inbound lead scan failed:",
        err instanceof Error ? err.message : err
      );
      return null;
    });

    // Time-budget guard: only run Backfill chunk if elapsed < 12s (protects cron-job.org 30s limit)
    const elapsedBeforeBackfillMs = Date.now() - startedAt;
    const backfillChunk =
      elapsedBeforeBackfillMs < 12_000
        ? await runHistoricalBackfillChunk({
            trigger: "CRON",
            maxThreadsPerChunk: 30,
            maxAiPerChunk: 4,
          }).catch((err) => {
            console.warn(
              "[EXPORT-GMAIL-WATCHDOG] Backfill chunk failed:",
              err instanceof Error ? err.message : err
            );
            return null;
          })
        : {
            skippedReason: "CRON_TIME_BUDGET_GUARD",
            threadsInPage: 0,
            alreadyLoggedCount: 0,
            skippedZeroToken: 0,
            alreadyRepliedZeroToken: 0,
            aiAnalyzedCount: 0,
            deferredCount: 0,
            missedLeadsFound: 0,
            totalTokens: 0,
            estimatedCostUsd: 0,
            completedNow: false,
            latencyMs: 0,
          };

    console.info("[EXPORT-GMAIL-WATCHDOG] Completed", {
      totalLatencyMs: Date.now() - startedAt,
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

    const totalLatencyMs = Date.now() - startedAt;
    await recordCronHeartbeat("export-gmail-watchdog", {
      status: "ok",
      durationMs: totalLatencyMs,
      summary: `replies=${result.newRepliesCount} inboundScanned=${inboundScan?.emailsScanned ?? 0} leads=${inboundScan?.leadsCreated ?? 0}`,
    });

    return NextResponse.json({
      success: true,
      totalLatencyMs,
      ...result,
      inboundScan,
      backfillChunk,
    });
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : "Export Gmail watchdog failed";
    console.error("[EXPORT-GMAIL-WATCHDOG] Error:", msg);
    await recordCronHeartbeat("export-gmail-watchdog", {
      status: "error",
      durationMs: Date.now() - startedAt,
      error: msg,
    });
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
