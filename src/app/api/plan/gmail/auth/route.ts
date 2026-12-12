import { NextRequest, NextResponse } from "next/server";
import { requirePlanAdmin } from "@/lib/plan/auth";
import { buildGmailAuthUrl } from "@/lib/plan/gmail-client";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    await requirePlanAdmin();
    const origin = request.nextUrl.origin;
    const url = buildGmailAuthUrl(origin);
    return NextResponse.redirect(url);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to initiate Gmail OAuth";
    const status = msg.includes("Forbidden")
      ? 403
      : msg.includes("Unauthorized")
        ? 401
        : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}
