import { NextRequest, NextResponse } from "next/server";
import { requirePlanAdmin } from "@/lib/plan/auth";
import { createAccountGmailDraft } from "@/lib/gmail/account-gmail-draft";
import type { GmailOutgoingAttachment } from "@/lib/gmail/gmail-mime-core";
import { normalizeGmailSenderMode } from "@/lib/gmail/user-gmail-core";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  try {
    const actor = await requirePlanAdmin();
    const body = (await request.json().catch(() => ({}))) as {
      to?: string;
      cc?: string | null;
      bcc?: string | null;
      subject?: string;
      body?: string;
      signatureHtml?: string | null;
      signatureText?: string | null;
      attachments?: GmailOutgoingAttachment[] | null;
      senderMode?: string | null;
      threadId?: string | null;
      threadOwnerEmail?: string | null;
      inReplyTo?: string | null;
      references?: string | null;
      quotedText?: string | null;
    };

    const to = typeof body.to === "string" ? body.to.trim() : "";
    const subject = typeof body.subject === "string" ? body.subject.trim() : "";
    const textBody = typeof body.body === "string" ? body.body.trim() : "";
    if (!to || !subject || !textBody) {
      return NextResponse.json(
        { error: "Recipient, subject, and message body are required." },
        { status: 400 }
      );
    }

    const result = await createAccountGmailDraft({
      senderUserId: actor.userId,
      senderMode: normalizeGmailSenderMode(body.senderMode),
      mailboxSlot: "primary",
      threadOwnerEmail:
        typeof body.threadOwnerEmail === "string"
          ? body.threadOwnerEmail.trim() || null
          : null,
      to,
      cc: typeof body.cc === "string" ? body.cc.trim() || null : null,
      bcc: typeof body.bcc === "string" ? body.bcc.trim() || null : null,
      subject,
      body: textBody,
      signatureHtml: typeof body.signatureHtml === "string" ? body.signatureHtml : null,
      signatureText: typeof body.signatureText === "string" ? body.signatureText : null,
      attachments: Array.isArray(body.attachments) ? body.attachments : null,
      threadId: typeof body.threadId === "string" ? body.threadId.trim() || null : null,
      inReplyTo: typeof body.inReplyTo === "string" ? body.inReplyTo.trim() || null : null,
      references: typeof body.references === "string" ? body.references.trim() || null : null,
      quotedText: typeof body.quotedText === "string" ? body.quotedText : null,
    });

    return NextResponse.json({ success: true, draft: result });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to save Gmail draft";
    const status = msg.includes("Forbidden")
      ? 403
      : msg.includes("Unauthorized")
        ? 401
        : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}
