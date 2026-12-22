"use server";

import prisma from "@/lib/prisma";
import { resolveAccessContext } from "@/lib/access/access-context";
import { requireAnyMenuPermission } from "@/lib/access/menu-guard";
import { requireOpportunityAccess } from "@/lib/pipeline-security";
import {
  disconnectAccountGmailMailbox,
  fetchAccountGmailHistory,
  getAccountGmailStatus,
  sendAccountGmailMessage,
} from "@/lib/gmail/account-gmail";
import {
  createAccountGmailDraft,
  type AccountGmailDraftResult,
} from "@/lib/gmail/account-gmail-draft";
import {
  generateInlineAccountGmailDraft,
  type InlineGmailAiDraftInput,
  type InlineGmailAiDraftResult,
} from "@/lib/gmail/gmail-inline-ai-draft";
import {
  normalizeGmailMailboxSlot,
  type AccountGmailHistoryResponse,
  type AccountGmailStatusResponse,
  type GmailMailboxSlot,
} from "@/lib/gmail/account-gmail-core";
import type { GmailOutgoingAttachment } from "@/lib/gmail/gmail-mime-core";
import type { GmailSenderMode } from "@/lib/gmail/user-gmail-core";

export interface AccountGmailActionResult<T> {
  success: boolean;
  data?: T;
  error?: string;
}

async function requireGmailWorkspaceActor() {
  const ctx = await resolveAccessContext();
  if (ctx.role !== "ADMIN" && ctx.role !== "MANAGEMENT") {
    await requireAnyMenuPermission(ctx.userId, ctx.role, ["pipeline", "contact", "export_plan"]);
  }
  return ctx;
}

export async function getAccountGmailStatusAction(): Promise<
  AccountGmailActionResult<AccountGmailStatusResponse>
> {
  try {
    await requireGmailWorkspaceActor();
    const data = await getAccountGmailStatus();
    return { success: true, data };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : "Failed to load Gmail status",
    };
  }
}

export async function getAccountGmailHistoryAction(input: {
  companyId: string;
  dealId?: string | null;
  keyword?: string | null;
}): Promise<AccountGmailActionResult<AccountGmailHistoryResponse>> {
  try {
    const ctx = await requireGmailWorkspaceActor();
    const companyId = input.companyId?.trim();
    if (!companyId) {
      return { success: false, error: "Account ID is required" };
    }

    if (input.dealId) {
      await requireOpportunityAccess(input.dealId, { context: ctx });
    } else if (ctx.role !== "ADMIN" && ctx.role !== "MANAGEMENT") {
      const exists = await prisma.company.findUnique({
        where: { id: companyId },
        select: { id: true },
      });
      if (!exists) {
        return { success: false, error: "Account not found" };
      }
    }

    const data = await fetchAccountGmailHistory({
      companyId,
      dealId: input.dealId || null,
      keyword: input.keyword?.trim() || null,
      maxPerMailbox: 25,
    });
    return { success: true, data };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : "Failed to load Gmail history",
    };
  }
}

export async function sendAccountGmailAction(input: {
  companyId: string;
  dealId?: string | null;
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
}): Promise<
  AccountGmailActionResult<{
    gmailMessageId: string | null;
    gmailThreadId: string | null;
    fromEmail: string;
    mailboxSlot: GmailMailboxSlot;
    sentTo: string[];
  }>
> {
  try {
    const ctx = await requireGmailWorkspaceActor();
    if (input.dealId) {
      await requireOpportunityAccess(input.dealId, { context: ctx });
    }

    const slot = normalizeGmailMailboxSlot(input.mailboxSlot);
    const data = await sendAccountGmailMessage({
      senderUserId: ctx.userId,
      senderMode: input.senderMode ?? null,
      mailboxSlot: slot,
      threadOwnerEmail: input.threadOwnerEmail ?? null,
      to: input.to,
      cc: input.cc || null,
      bcc: input.bcc || null,
      subject: input.subject,
      body: input.body,
      signatureHtml: input.signatureHtml ?? null,
      signatureText: input.signatureText ?? null,
      attachments: input.attachments ?? null,
      threadId: input.threadId || null,
      inReplyTo: input.inReplyTo || null,
      references: input.references || null,
      quotedText: input.quotedText || null,
    });

    return { success: true, data };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : "Failed to send email",
    };
  }
}

export async function saveAccountGmailDraftAction(input: {
  companyId: string;
  dealId?: string | null;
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
}): Promise<AccountGmailActionResult<AccountGmailDraftResult>> {
  try {
    const ctx = await requireGmailWorkspaceActor();
    if (input.dealId) {
      await requireOpportunityAccess(input.dealId, { context: ctx });
    }
    const slot = normalizeGmailMailboxSlot(input.mailboxSlot);
    const data = await createAccountGmailDraft({
      senderUserId: ctx.userId,
      senderMode: input.senderMode ?? null,
      mailboxSlot: slot,
      threadOwnerEmail: input.threadOwnerEmail ?? null,
      to: input.to,
      cc: input.cc || null,
      bcc: input.bcc || null,
      subject: input.subject,
      body: input.body,
      signatureHtml: input.signatureHtml ?? null,
      signatureText: input.signatureText ?? null,
      attachments: input.attachments ?? null,
      threadId: input.threadId || null,
      inReplyTo: input.inReplyTo || null,
      references: input.references || null,
      quotedText: input.quotedText || null,
    });
    return { success: true, data };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : "Failed to save Gmail draft",
    };
  }
}

export async function draftAccountGmailWithAiAction(
  input: InlineGmailAiDraftInput
): Promise<AccountGmailActionResult<InlineGmailAiDraftResult>> {
  try {
    const ctx = await requireGmailWorkspaceActor();
    if (input.dealId) {
      await requireOpportunityAccess(input.dealId, { context: ctx });
    }
    const data = await generateInlineAccountGmailDraft(input);
    return { success: true, data };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : "Failed to draft email with AI",
    };
  }
}

export async function disconnectAccountGmailMailboxAction(
  slot: GmailMailboxSlot
): Promise<AccountGmailActionResult<{ slot: GmailMailboxSlot }>> {
  try {
    const ctx = await resolveAccessContext();
    if (ctx.role !== "ADMIN" && ctx.role !== "MANAGEMENT") {
      return {
        success: false,
        error: "Only Admin or Management can disconnect shared Gmail mailboxes.",
      };
    }
    const normalized = normalizeGmailMailboxSlot(slot);
    await disconnectAccountGmailMailbox(normalized);
    return { success: true, data: { slot: normalized } };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : "Failed to disconnect mailbox",
    };
  }
}
