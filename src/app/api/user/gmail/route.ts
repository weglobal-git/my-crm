import { NextRequest, NextResponse } from "next/server";
import { resolveAccessContext } from "@/lib/access/access-context";
import {
  disconnectMyGmailAccount,
  getMyGmailAccountStatus,
  updateMyGmailSignature,
} from "@/lib/gmail/user-gmail-account";
import { invalidateAccountGmailCaches } from "@/lib/gmail/account-gmail";

export const dynamic = "force-dynamic";

function mapStatus(msg: string): number {
  if (msg.includes("Unauthorized")) return 401;
  if (msg.includes("Forbidden")) return 403;
  if (msg.includes("Connect your")) return 400;
  return 500;
}

/**
 * GET /api/user/gmail — returns the logged-in user's personal @carebeau-enjoy.com Gmail status & DB signature.
 */
export async function GET(request: NextRequest) {
  try {
    const ctx = await resolveAccessContext();
    const returnTo = request.nextUrl.searchParams.get("returnTo");
    const status = await getMyGmailAccountStatus(ctx.userId, returnTo);
    return NextResponse.json(status);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to load Gmail status";
    return NextResponse.json({ error: msg }, { status: mapStatus(msg) });
  }
}

/**
 * PATCH /api/user/gmail — persists the logged-in user's personal Rich HTML Signature to Neon DB.
 */
export async function PATCH(request: NextRequest) {
  try {
    const ctx = await resolveAccessContext();
    const body = (await request.json().catch(() => ({}))) as {
      signature?: unknown;
    };
    if (!body || typeof body.signature !== "object" || body.signature === null) {
      return NextResponse.json(
        { error: "signature object is required" },
        { status: 400 }
      );
    }
    const signature = await updateMyGmailSignature(ctx.userId, body.signature);
    return NextResponse.json({ success: true, signature });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to save signature";
    return NextResponse.json({ error: msg }, { status: mapStatus(msg) });
  }
}

/**
 * DELETE /api/user/gmail — disconnects the logged-in user's own @carebeau-enjoy.com Gmail account.
 */
export async function DELETE() {
  try {
    const ctx = await resolveAccessContext();
    await disconnectMyGmailAccount(ctx.userId);
    invalidateAccountGmailCaches();
    return NextResponse.json({ success: true });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to disconnect Gmail";
    return NextResponse.json({ error: msg }, { status: mapStatus(msg) });
  }
}
