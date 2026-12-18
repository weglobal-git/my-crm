import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { isCalendarReminderCronAuthorized } from "@/lib/calendar/calendar-reminder-policy";
import { getCronHealthSnapshot } from "@/lib/cron/cron-health";

export const dynamic = "force-dynamic";

/**
 * Admin / Monitor endpoint to inspect live Cron Worker heartbeats & stale alerts.
 * Authorized via ADMIN session OR `Authorization: Bearer <CRON_SECRET>`.
 */
export async function GET(request: Request) {
  const isCronAuth = isCalendarReminderCronAuthorized(
    request.headers.get("authorization"),
    process.env.CRON_SECRET
  );

  if (!isCronAuth) {
    const session = await getServerSession(authOptions);
    const role = (session?.user as { role?: string } | undefined)?.role;
    if (!session?.user || role !== "ADMIN") {
      return NextResponse.json(
        { error: "Forbidden: Admin or CRON_SECRET required" },
        { status: 403 }
      );
    }
  }

  try {
    const snapshot = await getCronHealthSnapshot();
    const ok = snapshot.errorCount === 0 && snapshot.staleCount === 0;
    return NextResponse.json({
      success: true,
      ok,
      ...snapshot,
    });
  } catch (err) {
    console.error("[CRON-HEALTH-API] Failed:", err);
    return NextResponse.json(
      { success: false, error: "Failed to load cron health snapshot" },
      { status: 500 }
    );
  }
}
