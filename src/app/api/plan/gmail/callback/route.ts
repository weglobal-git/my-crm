import { NextRequest, NextResponse } from "next/server";
import { resolveAccessContext } from "@/lib/access/access-context";
import { canUserAccessPlan } from "@/lib/plan/auth";
import {
  completeAccountGmailOAuthCallback,
  invalidateAccountGmailCaches,
} from "@/lib/gmail/account-gmail";
import { completeUserGmailOAuthCallback } from "@/lib/gmail/user-gmail-account";
import {
  appendQueryParamsToPath,
  decodeGmailOAuthState,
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
  const oauthState = decodeGmailOAuthState(request.nextUrl.searchParams.get("state"));
  const redirectWithParams = (params: Record<string, string | null | undefined>) =>
    NextResponse.redirect(
      new URL(appendQueryParamsToPath(oauthState.returnTo, params), request.url)
    );

  try {
    const code = request.nextUrl.searchParams.get("code");
    const oauthError = request.nextUrl.searchParams.get("error");

    if (oauthError) {
      return redirectWithParams({
        gmail_error: oauthError,
        mode: oauthState.mode,
        slot: oauthState.slot,
      });
    }

    if (!code) {
      return redirectWithParams({
        gmail_error: "missing_code",
        mode: oauthState.mode,
        slot: oauthState.slot,
      });
    }

    if (oauthState.mode === "user") {
      const actor = await resolveAccessContext();
      await completeUserGmailOAuthCallback({
        code,
        origin: request.nextUrl.origin,
        userId: actor.userId,
      });
      invalidateAccountGmailCaches();
      return redirectWithParams({ gmail: "connected", mode: "user" });
    }

    const actor = await requireSharedGmailConnector();
    await completeAccountGmailOAuthCallback({
      code,
      origin: request.nextUrl.origin,
      userId: actor.userId,
      slot: oauthState.slot,
    });

    return redirectWithParams({
      gmail: "connected",
      mode: "shared",
      slot: oauthState.slot,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "oauth_failed";
    return redirectWithParams({
      gmail_error: msg.slice(0, 160),
      mode: oauthState.mode,
      slot: oauthState.slot,
    });
  }
}
