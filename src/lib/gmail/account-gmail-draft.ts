import "server-only";

import { prepareAccountGmailCompose } from "@/lib/gmail/account-gmail";
import type { GmailMailboxSlot } from "@/lib/gmail/account-gmail-core";
import type { GmailOutgoingAttachment } from "@/lib/gmail/gmail-mime-core";
import {
  ALLOWED_COMPANY_GMAIL_DOMAIN,
  MY_GMAIL_NOT_CONNECTED_CODE,
  type GmailSenderMode,
} from "@/lib/gmail/user-gmail-core";

export interface AccountGmailDraftResult {
  savedToGmail: boolean;
  scopeMissing: boolean;
  notConnected: boolean;
  draftId: string | null;
  gmailMessageId: string | null;
  gmailThreadId: string | null;
  fromEmail: string | null;
  mailboxSlot: GmailMailboxSlot;
  to: string[];
  subject: string;
  body: string;
  warning?: string;
}

function isGmailScopeInsufficientError(err: unknown): boolean {
  const errObj = err as {
    code?: number;
    status?: number;
    message?: string;
    response?: { status?: number; data?: { error?: { message?: string; status?: string } } };
  };
  const status = errObj?.code ?? errObj?.status ?? errObj?.response?.status;
  const combinedMsg = [
    errObj?.message || "",
    errObj?.response?.data?.error?.message || "",
    errObj?.response?.data?.error?.status || "",
  ]
    .join(" ")
    .toLowerCase();

  if (
    combinedMsg.includes("insufficient authentication scopes") ||
    combinedMsg.includes("access_token_scope_insufficient") ||
    combinedMsg.includes("insufficientpermissions") ||
    combinedMsg.includes("insufficient permission")
  ) {
    return true;
  }
  return status === 403 && combinedMsg.includes("scope");
}

function isMailboxNotConnectedError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err || "");
  return (
    msg.includes(MY_GMAIL_NOT_CONNECTED_CODE) ||
    msg.toLowerCase().includes("is not connected")
  );
}

/**
 * Safely creates a real draft inside the logged-in user's OWN connected `@carebeau-enjoy.com`
 * Gmail Drafts folder (`users.drafts.create`). NEVER sends the email.
 */
export async function createAccountGmailDraft(params: {
  senderUserId: string;
  senderMode?: GmailSenderMode | null;
  mailboxSlot?: GmailMailboxSlot;
  threadOwnerEmail?: string | null;
  to: string;
  cc?: string | null;
  bcc?: string | null;
  subject: string;
  body: string;
  signatureHtml?: string | null;
  signatureText?: string | null;
  attachments?: GmailOutgoingAttachment[] | null;
  threadId?: string | null;
  inReplyTo?: string | null;
  references?: string | null;
  quotedText?: string | null;
}): Promise<AccountGmailDraftResult> {
  let prepared;
  try {
    prepared = await prepareAccountGmailCompose(params);
  } catch (err) {
    if (isMailboxNotConnectedError(err)) {
      return {
        savedToGmail: false,
        scopeMissing: false,
        notConnected: true,
        draftId: null,
        gmailMessageId: null,
        gmailThreadId: params.threadId?.trim() || null,
        fromEmail: null,
        mailboxSlot: params.mailboxSlot ?? "primary",
        to: params.to
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
        subject: params.subject.trim(),
        body: params.body.trim(),
        warning: `Connect your @${ALLOWED_COMPANY_GMAIL_DOMAIN} Gmail in Profile → My Gmail to save drafts or send emails.`,
      };
    }
    throw err;
  }

  try {
    const draftRes = await prepared.gmail.users.drafts.create({
      userId: "me",
      requestBody: {
        message: {
          raw: prepared.raw,
          ...(prepared.threadId ? { threadId: prepared.threadId } : {}),
        },
      },
    });

    return {
      savedToGmail: true,
      scopeMissing: false,
      notConnected: false,
      draftId: draftRes.data.id || null,
      gmailMessageId: draftRes.data.message?.id || null,
      gmailThreadId: draftRes.data.message?.threadId || prepared.threadId,
      fromEmail: prepared.fromEmail,
      mailboxSlot: prepared.mailboxSlot,
      to: prepared.externalTo,
      subject: prepared.cleanSubject,
      body: prepared.cleanBody,
    };
  } catch (err) {
    if (isGmailScopeInsufficientError(err)) {
      return {
        savedToGmail: false,
        scopeMissing: true,
        notConnected: false,
        draftId: null,
        gmailMessageId: null,
        gmailThreadId: prepared.threadId,
        fromEmail: prepared.fromEmail,
        mailboxSlot: prepared.mailboxSlot,
        to: prepared.externalTo,
        subject: prepared.cleanSubject,
        body: prepared.cleanBody,
        warning:
          "Gmail needs a one-time reconnect in Settings to grant Drafts permission. Draft kept ready in CRM.",
      };
    }
    throw err;
  }
}
