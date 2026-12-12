import { NextRequest, NextResponse } from "next/server";
import { requirePlanAdmin } from "@/lib/plan/auth";
import {
  disconnectGmailAccount,
  getGmailConnectionStatus,
} from "@/lib/plan/gmail-client";

export const dynamic = "force-dynamic";

function mapAuthErrorStatus(msg: string): number {
  if (msg.includes("Forbidden")) return 403;
  if (msg.includes("Unauthorized")) return 401;
  return 500;
}

export async function GET(request: NextRequest) {
  try {
    await requirePlanAdmin();
    const status = await getGmailConnectionStatus(request.nextUrl.origin);
    return NextResponse.json(status);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to check Gmail status";
    return NextResponse.json({ error: msg }, { status: mapAuthErrorStatus(msg) });
  }
}

export async function DELETE() {
  try {
    await requirePlanAdmin();
    await disconnectGmailAccount();
    return NextResponse.json({ success: true });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to disconnect Gmail";
    return NextResponse.json({ error: msg }, { status: mapAuthErrorStatus(msg) });
  }
}
