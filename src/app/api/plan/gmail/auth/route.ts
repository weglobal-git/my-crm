import { NextRequest, NextResponse } from "next/server";
import { resolveAccessContext } from "@/lib/access/access-context";
import { canUserAccessPlan } from "@/lib/plan/auth";
import { buildAccountGmailAuthUrl } from "@/lib/gmail/account-gmail";
import {
  normalizeGmailMailboxSlot,
  sanitizeGmailReturnTo,
} from "@/lib/gmail/account-gmail-core";

export const dynamic = "force-dynamic";

async function requireGmailConnector() {
  const ctx = await resolveAccessContext();
  if (ctx.role === "ADMIN" || ctx.role === "MANAGEMENT") return ctx;
  const allowed = await canUserAccessPlan(ctx);
  if (!allowed) {
    throw new Error("Forbidden: Gmail connection requires Admin or Export access");
  }
  return ctx;
}

export async function GET(request: NextRequest) {
  try {
    await requireGmailConnector();
    const origin = request.nextUrl.origin;
    const slot = normalizeGmailMailboxSlot(request.nextUrl.searchParams.get("slot"));
    const returnTo = sanitizeGmailReturnTo(request.nextUrl.searchParams.get("returnTo"));
    const url = buildAccountGmailAuthUrl({ origin, slot, returnTo });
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
