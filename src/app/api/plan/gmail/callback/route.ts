import { NextRequest, NextResponse } from "next/server";
import { resolveAccessContext } from "@/lib/access/access-context";
import { canUserAccessPlan } from "@/lib/plan/auth";
import { completeAccountGmailOAuthCallback } from "@/lib/gmail/account-gmail";
import {
  appendQueryParamsToPath,
  decodeGmailOAuthState,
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
  const oauthState = decodeGmailOAuthState(request.nextUrl.searchParams.get("state"));
  const redirectWithParams = (params: Record<string, string | null | undefined>) =>
    NextResponse.redirect(
      new URL(appendQueryParamsToPath(oauthState.returnTo, params), request.url)
    );

  try {
    const actor = await requireGmailConnector();
    const code = request.nextUrl.searchParams.get("code");
    const oauthError = request.nextUrl.searchParams.get("error");

    if (oauthError) {
      return redirectWithParams({ gmail_error: oauthError, slot: oauthState.slot });
    }

    if (!code) {
      return redirectWithParams({ gmail_error: "missing_code", slot: oauthState.slot });
    }

    await completeAccountGmailOAuthCallback({
      code,
      origin: request.nextUrl.origin,
      userId: actor.userId,
      slot: oauthState.slot,
    });

    return redirectWithParams({ gmail: "connected", slot: oauthState.slot });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "oauth_failed";
    return redirectWithParams({
      gmail_error: msg.slice(0, 140),
      slot: oauthState.slot,
    });
  }
}
