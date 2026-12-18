import { NextResponse } from "next/server";
import { isCalendarReminderCronAuthorized } from "@/lib/calendar/calendar-reminder-policy";
import { reconcileDueSaleReadyAckAlerts } from "@/lib/progress/sale-ready-ack-server";
import { recordCronHeartbeat } from "@/lib/cron/cron-health";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Server-side Sale 15-min SLA Auto-Ack Worker.
 * Can be called every 1–2 minutes by Vercel Pro Cron, n8n Schedule Trigger, or cron-job.org
 * using header: `Authorization: Bearer <CRON_SECRET>`.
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
    const result = await reconcileDueSaleReadyAckAlerts({ limit: 50 });
    await recordCronHeartbeat("sale-ready-sla", {
      status: "ok",
      durationMs: Date.now() - startedAt,
      summary: `checked=${result.checked} acknowledged=${result.acknowledged}`,
    });
    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    console.error("[SALE-READY-SLA-CRON] Worker failed:", error);
    await recordCronHeartbeat("sale-ready-sla", {
      status: "error",
      durationMs: Date.now() - startedAt,
      error: error instanceof Error ? error.message : "Internal Server Error",
    });
    return NextResponse.json(
      { error: "Internal Server Error" },
      { status: 500 }
    );
  }
}
