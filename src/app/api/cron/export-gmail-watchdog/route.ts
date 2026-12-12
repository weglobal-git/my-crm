import { NextResponse } from "next/server";
import { isCalendarReminderCronAuthorized } from "@/lib/calendar/calendar-reminder-policy";
import {
  getGmailConnectionStatus,
  syncGmailRepliesForTrackedEntities,
} from "@/lib/plan/gmail-client";

export const dynamic = "force-dynamic";

/**
 * Daily Vercel Hobby-safe AI Inbox Watchdog Cron (09:00 BKK / 02:00 UTC).
 * Can also be invoked on a tighter cadence (e.g. every 15 min) by an external free scheduler
 * passing `Authorization: Bearer $CRON_SECRET`.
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

    console.info("[EXPORT-GMAIL-WATCHDOG] Completed", {
      newReplies: result.newRepliesCount,
      skippedNoise: result.skippedNoiseCount,
      notifications: result.notificationsSentCount,
      followUpAlerts: result.followUpAlertsSentCount,
    });

    return NextResponse.json({ success: true, ...result });
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : "Export Gmail watchdog failed";
    console.error("[EXPORT-GMAIL-WATCHDOG] Error:", msg);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
