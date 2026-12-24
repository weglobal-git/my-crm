import { NextRequest, NextResponse } from "next/server";
import { requirePlanAdmin } from "@/lib/plan/auth";
import { sendTrackedPitchEmail } from "@/lib/plan/gmail-client";
import { resolvePublicTrackingOrigin } from "@/lib/plan/outreach-tracking-server";
import type { GmailOutgoingAttachment } from "@/lib/gmail/gmail-mime-core";
import { normalizeGmailSenderMode } from "@/lib/gmail/user-gmail-core";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  try {
    const actor = await requirePlanAdmin();
    const body = (await request.json().catch(() => ({}))) as {
      entityId?: string;
      to?: string;
      cc?: string | null;
      bcc?: string | null;
      subject?: string;
      body?: string;
      signatureHtml?: string | null;
      signatureText?: string | null;
      attachments?: GmailOutgoingAttachment[] | null;
      senderMode?: string | null;
      followUpDays?: number;
      threadId?: string | null;
      threadOwnerEmail?: string | null;
      inReplyTo?: string | null;
      references?: string | null;
      quotedText?: string | null;
      enableOpenTracking?: boolean;
      isColdOutreach?: boolean;
    };

    const entityId = typeof body.entityId === "string" ? body.entityId.trim() : "";
    const to = typeof body.to === "string" ? body.to.trim() : "";
    const cc = typeof body.cc === "string" ? body.cc.trim() : null;
    const bcc = typeof body.bcc === "string" ? body.bcc.trim() : null;
    const subject = typeof body.subject === "string" ? body.subject.trim() : "";
    const messageBody = typeof body.body === "string" ? body.body.trim() : "";

    if (!entityId || !to || !subject || !messageBody) {
      return NextResponse.json(
        { error: "entityId, recipient email, subject, and body are required" },
        { status: 400 }
      );
    }

    const result = await sendTrackedPitchEmail({
      entityId,
      to,
      cc,
      bcc,
      subject,
      body: messageBody,
      signatureHtml: typeof body.signatureHtml === "string" ? body.signatureHtml : null,
      signatureText: typeof body.signatureText === "string" ? body.signatureText : null,
      attachments: Array.isArray(body.attachments) ? body.attachments : null,
      userId: actor.userId,
      senderMode: normalizeGmailSenderMode(body.senderMode),
      followUpDays: typeof body.followUpDays === "number" ? body.followUpDays : 5,
      threadId: typeof body.threadId === "string" ? body.threadId : null,
      threadOwnerEmail:
        typeof body.threadOwnerEmail === "string" ? body.threadOwnerEmail : null,
      inReplyTo: typeof body.inReplyTo === "string" ? body.inReplyTo : null,
      references: typeof body.references === "string" ? body.references : null,
      quotedText: typeof body.quotedText === "string" ? body.quotedText : null,
      enableOpenTracking: Boolean(body.enableOpenTracking),
      isColdOutreach: Boolean(body.isColdOutreach),
      trackingOrigin: resolvePublicTrackingOrigin(request.nextUrl.origin),
    });

    return NextResponse.json({ success: true, ...result });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to send email via Gmail";
    const status = msg.includes("Forbidden")
      ? 403
      : msg.includes("Unauthorized")
        ? 401
        : msg.includes("MY_GMAIL_NOT_CONNECTED") ||
            msg.includes("not connected") ||
            msg.includes("own connected Gmail") ||
            msg.includes("valid recipient")
          ? 400
          : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}
