import { NextRequest, NextResponse } from "next/server";
import { requirePlanAdmin } from "@/lib/plan/auth";
import { syncGmailRepliesForTrackedEntities } from "@/lib/plan/gmail-client";

export const dynamic = "force-dynamic";

const AUTO_SYNC_COOLDOWN_MS = 5 * 60 * 1000;

export async function POST(request: NextRequest) {
  try {
    await requirePlanAdmin();
    const isAutoMode = request.nextUrl.searchParams.get("mode") === "auto";
    const result = await syncGmailRepliesForTrackedEntities({
      force: !isAutoMode,
      minIntervalMs: isAutoMode ? AUTO_SYNC_COOLDOWN_MS : 0,
      enableAiTriage: true,
      checkFollowUpDue: false,
    });
    return NextResponse.json({ success: true, ...result });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to sync Gmail replies";
    const status = msg.includes("Forbidden")
      ? 403
      : msg.includes("Unauthorized")
        ? 401
        : msg.includes("not connected")
          ? 400
          : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}
