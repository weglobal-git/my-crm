import { NextRequest, NextResponse } from "next/server";
import { requirePlanAdmin } from "@/lib/plan/auth";
import { completeGmailOAuthCallback } from "@/lib/plan/gmail-client";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const actor = await requirePlanAdmin();
    const code = request.nextUrl.searchParams.get("code");
    const oauthError = request.nextUrl.searchParams.get("error");

    if (oauthError) {
      return NextResponse.redirect(
        new URL(`/radar?view=tracking&gmail_error=${encodeURIComponent(oauthError)}`, request.url)
      );
    }

    if (!code) {
      return NextResponse.redirect(
        new URL("/radar?view=tracking&gmail_error=missing_code", request.url)
      );
    }

    await completeGmailOAuthCallback(code, request.nextUrl.origin, actor.userId);
    return NextResponse.redirect(new URL("/radar?view=tracking&gmail=connected", request.url));
  } catch (err) {
    const msg = err instanceof Error ? err.message : "oauth_failed";
    return NextResponse.redirect(
      new URL(`/radar?view=tracking&gmail_error=${encodeURIComponent(msg.slice(0, 120))}`, request.url)
    );
  }
}
