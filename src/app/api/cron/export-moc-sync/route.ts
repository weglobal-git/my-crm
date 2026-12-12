import { NextResponse } from "next/server";
import { invalidateCrmExportMocTags } from "@/lib/cache/crm-cache";
import { isCalendarReminderCronAuthorized } from "@/lib/calendar/calendar-reminder-policy";
import { syncMocExportStats } from "@/lib/plan/moc-client";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const configuredSecret = process.env.CRON_SECRET;
  if (!isCalendarReminderCronAuthorized(request.headers.get("authorization"), configuredSecret)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const result = await syncMocExportStats();
    invalidateCrmExportMocTags();
    console.info("[EXPORT-MOC-SYNC-CRON] Completed", result);
    return NextResponse.json({ success: true, ...result });
  } catch (err) {
    console.error("[EXPORT-MOC-SYNC-CRON] Failed:", err);
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
}
