import { NextResponse } from "next/server";
import { invalidateCrmExportMocTags } from "@/lib/cache/crm-cache";
import { isCalendarReminderCronAuthorized } from "@/lib/calendar/calendar-reminder-policy";
import { recordCronHeartbeat } from "@/lib/cron/cron-health";
import { syncMocExportStats } from "@/lib/plan/moc-client";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: Request) {
  const startedAt = Date.now();
  const configuredSecret = process.env.CRON_SECRET;
  if (!isCalendarReminderCronAuthorized(request.headers.get("authorization"), configuredSecret)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const result = await syncMocExportStats();
    invalidateCrmExportMocTags();
    console.info("[EXPORT-MOC-SYNC-CRON] Completed", result);
    await recordCronHeartbeat("export-moc-sync", {
      status: "ok",
      durationMs: Date.now() - startedAt,
      summary: `upserted=${result.rowsUpserted} errors=${result.errors.length}`,
    });
    return NextResponse.json({ success: true, ...result });
  } catch (err) {
    console.error("[EXPORT-MOC-SYNC-CRON] Failed:", err);
    await recordCronHeartbeat("export-moc-sync", {
      status: "error",
      durationMs: Date.now() - startedAt,
      error: err instanceof Error ? err.message : "Internal Server Error",
    });
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
}
