import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { resolveAccessContext } from "@/lib/access/access-context";
import { canUserAccessPlan } from "@/lib/plan/auth";
import { buildAccountGmailAuthUrl } from "@/lib/gmail/account-gmail";
import { buildUserGmailAuthUrl } from "@/lib/gmail/user-gmail-account";
import {
  normalizeGmailMailboxSlot,
  normalizeGmailOAuthMode,
  sanitizeGmailReturnTo,
} from "@/lib/gmail/account-gmail-core";

export const dynamic = "force-dynamic";

async function requireSharedGmailConnector() {
  const ctx = await resolveAccessContext();
  if (ctx.role === "ADMIN" || ctx.role === "MANAGEMENT") return ctx;
  const allowed = await canUserAccessPlan(ctx);
  if (!allowed) {
    throw new Error("Forbidden: Shared Gmail connection requires Admin or Export access");
  }
  return ctx;
}

export async function GET(request: NextRequest) {
  try {
    const origin = request.nextUrl.origin;
    const mode = normalizeGmailOAuthMode(request.nextUrl.searchParams.get("mode"));
    const returnTo = sanitizeGmailReturnTo(request.nextUrl.searchParams.get("returnTo"));

    if (mode === "user") {
      // Any authenticated CRM user may connect their OWN @carebeau-enjoy.com Gmail
      const actor = await resolveAccessContext();
      const user = await prisma.user.findUnique({
        where: { id: actor.userId },
        select: { email: true },
      });
      const url = buildUserGmailAuthUrl({
        origin,
        returnTo,
        loginHintEmail: user?.email ?? null,
      });
      return NextResponse.redirect(url);
    }

    await requireSharedGmailConnector();
    const slot = normalizeGmailMailboxSlot(request.nextUrl.searchParams.get("slot"));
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
