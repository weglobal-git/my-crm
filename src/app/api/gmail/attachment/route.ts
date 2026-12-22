import { NextRequest, NextResponse } from "next/server";
import { resolveAccessContext } from "@/lib/access/access-context";
import { requireAnyMenuPermission } from "@/lib/access/menu-guard";
import { fetchAccountGmailAttachmentBinary } from "@/lib/gmail/account-gmail";
import { normalizeGmailMailboxSlot } from "@/lib/gmail/account-gmail-core";
import { buildSafeContentDisposition } from "@/lib/gmail/gmail-rich-body-core";

export const dynamic = "force-dynamic";

const SAFE_INLINE_MIMES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "application/pdf",
]);

function sanitizeDownloadFilename(raw: string): string {
  return (raw || "attachment")
    .replace(/[\r\n"\\/]+/g, "_")
    .trim()
    .slice(0, 140) || "attachment";
}

/**
 * GET /api/gmail/attachment?messageId=...&attachmentId=...&fileName=...&mimeType=...&mailboxSlot=primary|secondary&inline=1
 * Authenticated read-only binary stream for downloading or previewing inbound Gmail attachments.
 */
export async function GET(request: NextRequest) {
  try {
    const ctx = await resolveAccessContext();
    if (ctx.role !== "ADMIN" && ctx.role !== "MANAGEMENT") {
      await requireAnyMenuPermission(ctx.userId, ctx.role, [
        "pipeline",
        "contact",
        "export_plan",
      ]);
    }

    const sp = request.nextUrl.searchParams;
    const messageId = (sp.get("messageId") || "").trim();
    const attachmentId = (sp.get("attachmentId") || "").trim();
    const mailboxEmail = (sp.get("mailboxEmail") || "").trim().toLowerCase() || null;
    const mailboxSlot = normalizeGmailMailboxSlot(sp.get("mailboxSlot"));
    const rawMime = (sp.get("mimeType") || "application/octet-stream")
      .split(";")[0]
      .trim()
      .toLowerCase();
    const fileName = sanitizeDownloadFilename(sp.get("fileName") || "attachment");
    const wantInline = sp.get("inline") === "1";

    if (!messageId || !attachmentId) {
      return NextResponse.json(
        { error: "messageId and attachmentId are required" },
        { status: 400 }
      );
    }

    const bytes = await fetchAccountGmailAttachmentBinary({
      mailboxEmail,
      mailboxSlot,
      messageId,
      attachmentId,
    });

    const contentType = SAFE_INLINE_MIMES.has(rawMime)
      ? rawMime
      : "application/octet-stream";
    const disposition = buildSafeContentDisposition(
      wantInline && SAFE_INLINE_MIMES.has(rawMime) ? "inline" : "attachment",
      fileName
    );

    return new NextResponse(new Uint8Array(bytes), {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Content-Disposition": disposition,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, max-age=300",
      },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to fetch Gmail attachment";
    const status = msg.includes("Unauthorized")
      ? 401
      : msg.includes("Forbidden")
        ? 403
        : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}
