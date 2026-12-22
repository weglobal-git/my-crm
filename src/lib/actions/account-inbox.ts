"use server";

import prisma from "@/lib/prisma";
import { resolveAccessContext } from "@/lib/access/access-context";
import { requireAnyMenuPermission } from "@/lib/access/menu-guard";
import { requireOpportunityAccess } from "@/lib/pipeline-security";
import {
  connectAccountLineGroupThread,
  connectAccountWhatsAppThread,
  disconnectAccountChatThread,
  extractAccountLineMessageOcr,
  fetchAccountChatInbox,
  sendAccountChatReply,
} from "@/lib/inbox/account-inbox";
import type {
  AccountChatInboxResponse,
  AccountChatMessageDTO,
  ChatInboxChannel,
} from "@/lib/inbox/account-inbox-core";

export interface AccountInboxActionResult<T> {
  success: boolean;
  data?: T;
  error?: string;
}

async function requireInboxWorkspaceActor() {
  const ctx = await resolveAccessContext();
  if (ctx.role !== "ADMIN" && ctx.role !== "MANAGEMENT") {
    await requireAnyMenuPermission(ctx.userId, ctx.role, ["pipeline", "contact"]);
  }
  return ctx;
}

async function verifyInboxScopeAccess(params: {
  ctx: Awaited<ReturnType<typeof resolveAccessContext>>;
  companyId?: string | null;
  dealId?: string | null;
}) {
  if (params.dealId) {
    await requireOpportunityAccess(params.dealId, { context: params.ctx });
    return;
  }
  if (params.companyId && params.ctx.role !== "ADMIN" && params.ctx.role !== "MANAGEMENT") {
    const exists = await prisma.company.findUnique({
      where: { id: params.companyId },
      select: { id: true },
    });
    if (!exists) {
      throw new Error("Account not found");
    }
  }
}

export async function getAccountChatInboxAction(input: {
  companyId?: string | null;
  dealId?: string | null;
  channel: ChatInboxChannel;
}): Promise<AccountInboxActionResult<AccountChatInboxResponse>> {
  try {
    const ctx = await requireInboxWorkspaceActor();
    await verifyInboxScopeAccess({
      ctx,
      companyId: input.companyId,
      dealId: input.dealId,
    });

    const data = await fetchAccountChatInbox({
      companyId: input.companyId || null,
      dealId: input.dealId || null,
      channel: input.channel === "line" ? "line" : "whatsapp",
    });
    return { success: true, data };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : "Failed to load chat inbox",
    };
  }
}

export async function sendAccountChatReplyAction(input: {
  threadId: string;
  companyId?: string | null;
  dealId?: string | null;
  text: string;
  replyToExternalMessageId?: string | null;
}): Promise<AccountInboxActionResult<AccountChatMessageDTO>> {
  try {
    const ctx = await requireInboxWorkspaceActor();
    await verifyInboxScopeAccess({
      ctx,
      companyId: input.companyId,
      dealId: input.dealId,
    });

    const res = await sendAccountChatReply({
      threadId: input.threadId,
      companyId: input.companyId || null,
      dealId: input.dealId || null,
      text: input.text,
      replyToExternalMessageId: input.replyToExternalMessageId || null,
      actorUserId: ctx.userId,
      actorName: ctx.name || "Export Team",
    });
    if (!res.ok || !res.message) {
      return { success: false, error: res.error || "Failed to send message" };
    }
    return { success: true, data: res.message };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : "Failed to send message",
    };
  }
}

export async function connectAccountWhatsAppAction(input: {
  companyId?: string | null;
  dealId?: string | null;
  phone: string;
  displayName?: string | null;
}): Promise<AccountInboxActionResult<{ threadId: string }>> {
  try {
    const ctx = await requireInboxWorkspaceActor();
    await verifyInboxScopeAccess({
      ctx,
      companyId: input.companyId,
      dealId: input.dealId,
    });

    const res = await connectAccountWhatsAppThread({
      companyId: input.companyId || null,
      dealId: input.dealId || null,
      phone: input.phone,
      displayName: input.displayName || null,
    });
    if (!res.ok || !res.threadId) {
      return { success: false, error: res.error || "Failed to connect WhatsApp" };
    }
    return { success: true, data: { threadId: res.threadId } };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : "Failed to connect WhatsApp",
    };
  }
}

export async function connectAccountLineGroupAction(input: {
  threadId: string;
  companyId?: string | null;
  dealId?: string | null;
}): Promise<AccountInboxActionResult<{ threadId: string }>> {
  try {
    const ctx = await requireInboxWorkspaceActor();
    await verifyInboxScopeAccess({
      ctx,
      companyId: input.companyId,
      dealId: input.dealId,
    });

    const res = await connectAccountLineGroupThread({
      threadId: input.threadId,
      companyId: input.companyId || null,
      dealId: input.dealId || null,
    });
    if (!res.ok || !res.threadId) {
      return { success: false, error: res.error || "Failed to connect LINE group" };
    }
    return { success: true, data: { threadId: res.threadId } };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : "Failed to connect LINE group",
    };
  }
}

export async function disconnectAccountChatThreadAction(input: {
  threadId: string;
  companyId?: string | null;
  dealId?: string | null;
}): Promise<AccountInboxActionResult<{ threadId: string }>> {
  try {
    const ctx = await requireInboxWorkspaceActor();
    await verifyInboxScopeAccess({
      ctx,
      companyId: input.companyId,
      dealId: input.dealId,
    });

    const res = await disconnectAccountChatThread({
      threadId: input.threadId,
      companyId: input.companyId || null,
      dealId: input.dealId || null,
    });
    if (!res.ok) {
      return { success: false, error: res.error || "Failed to disconnect channel" };
    }
    return { success: true, data: { threadId: input.threadId } };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : "Failed to disconnect channel",
    };
  }
}

export async function extractAccountLineMessageOcrAction(input: {
  messageId: string;
  companyId?: string | null;
  dealId?: string | null;
}): Promise<AccountInboxActionResult<{ messageId: string; transcriptOrOcr: string }>> {
  try {
    const ctx = await requireInboxWorkspaceActor();
    await verifyInboxScopeAccess({
      ctx,
      companyId: input.companyId,
      dealId: input.dealId,
    });

    const res = await extractAccountLineMessageOcr({
      messageId: input.messageId,
      companyId: input.companyId || null,
      dealId: input.dealId || null,
    });
    if (!res.ok || !res.transcriptOrOcr) {
      return { success: false, error: res.error || "Failed to extract text" };
    }
    return {
      success: true,
      data: { messageId: input.messageId, transcriptOrOcr: res.transcriptOrOcr },
    };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : "Failed to extract text",
    };
  }
}
