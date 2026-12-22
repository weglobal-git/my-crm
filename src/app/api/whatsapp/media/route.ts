import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { resolveAccessContext } from "@/lib/access/access-context";
import { requireAnyMenuPermission } from "@/lib/access/menu-guard";
import { requireOpportunityAccess } from "@/lib/pipeline-security";
import { downloadWhatsAppMedia } from "@/lib/whatsapp/whatsapp-client";
import {
  extractChatMediaFilename,
  extractWhatsAppMediaId,
} from "@/lib/inbox/account-inbox-core";
import { buildSafeContentDisposition } from "@/lib/gmail/gmail-rich-body-core";

export const dynamic = "force-dynamic";

const MAX_WHATSAPP_MEDIA_PROXY_BYTES = 16 * 1024 * 1024; // 16 MB

/**
 * Authenticated proxy streaming WhatsApp images / PDFs / documents stored as `wa-media:<mediaId>`
 * on `ExternalMessage.mediaUrl`. Never exposes ChakraHQ / Meta bearer tokens to the browser.
 */
export async function GET(req: NextRequest) {
  try {
    const messageId = req.nextUrl.searchParams.get("messageId")?.trim();
    const forceDownload = req.nextUrl.searchParams.get("download") === "1";

    if (!messageId) {
      return NextResponse.json({ error: "messageId is required" }, { status: 400 });
    }

    const ctx = await resolveAccessContext();
    if (ctx.role !== "ADMIN" && ctx.role !== "MANAGEMENT") {
      await requireAnyMenuPermission(ctx.userId, ctx.role, ["pipeline", "contact"]);
    }

    const message = await prisma.externalMessage.findUnique({
      where: { id: messageId },
      select: {
        id: true,
        messageType: true,
        textContent: true,
        mediaUrl: true,
        mediaMimeType: true,
        opportunityId: true,
        thread: {
          select: {
            platform: true,
            companyId: true,
            pinnedOpportunityId: true,
          },
        },
      },
    });

    if (!message || message.thread.platform !== "WHATSAPP_COEX") {
      return NextResponse.json({ error: "WhatsApp media not found" }, { status: 404 });
    }

    const dealId = message.opportunityId || message.thread.pinnedOpportunityId;
    if (dealId) {
      await requireOpportunityAccess(dealId, { context: ctx });
    }

    const mediaId = extractWhatsAppMediaId(message.mediaUrl);
    if (!mediaId) {
      return NextResponse.json(
        { error: "Media file is no longer available from WhatsApp" },
        { status: 404 }
      );
    }

    const downloaded = await downloadWhatsAppMedia(mediaId, MAX_WHATSAPP_MEDIA_PROXY_BYTES);
    if (!downloaded.ok || !downloaded.buffer) {
      return NextResponse.json(
        { error: downloaded.error || "Unable to fetch WhatsApp media" },
        { status: 502 }
      );
    }

    const mimeType =
      downloaded.mimeType || message.mediaMimeType || "application/octet-stream";
    const filename =
      extractChatMediaFilename(message.textContent, mimeType, message.messageType) ||
      "whatsapp-file";

    const headers = new Headers();
    headers.set("Content-Type", mimeType);
    headers.set("Content-Length", String(downloaded.buffer.byteLength));
    headers.set(
      "Content-Disposition",
      buildSafeContentDisposition(forceDownload ? "attachment" : "inline", filename)
    );
    headers.set("Cache-Control", "private, max-age=3600");
    headers.set("X-Content-Type-Options", "nosniff");

    return new NextResponse(new Uint8Array(downloaded.buffer), {
      status: 200,
      headers,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to fetch WhatsApp media";
    const status = /unauthorized|forbidden|permission/i.test(msg) ? 403 : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}
