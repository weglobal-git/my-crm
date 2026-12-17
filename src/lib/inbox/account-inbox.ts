import "server-only";

import prisma from "@/lib/prisma";
import {
  fetchChakraWhatsAppMessagesForPhone,
  getWhatsAppConfig,
  isWhatsAppCloudConfigured,
  normalizeWhatsAppPhoneE164,
  sendWhatsAppTextMessage,
} from "@/lib/whatsapp/whatsapp-client";
import {
  getLineConfig,
  isLineMessagingConfigured,
} from "@/lib/line/line-messaging";
import { extractLineMessageOcr } from "@/lib/ai-agent/line-ingestion";
import {
  fetchAccountGmailHistory,
  getAccountGmailStatus,
} from "@/lib/gmail/account-gmail";
import { notifyPrivatePipelineUpdate } from "@/lib/pipeline-security";
import {
  isCourtesyOnlyMessage,
  mapChakraHistoryMessage,
  normalizeWhatsAppInputE164,
  type AccountChatInboxResponse,
  type AccountChatMessageDTO,
  type AccountChatPlatform,
  type AccountChatThreadDTO,
  type AccountPhoneCandidateDTO,
  type AvailableLineGroupOption,
  type ChatInboxChannel,
  type DealChannelSummaryDTO,
  type RawChakraHistoryMessage,
} from "./account-inbox-core";

const CHAKRA_SYNC_COOLDOWN_MS = 60_000;
const chakraLastSyncByThread = new Map<string, number>();

/**
 * Pulls historical WhatsApp Coexistence messages for a bound thread from ChakraHQ
 * and persists new messages idempotently (`skipDuplicates: true` on `(threadId, externalMessageId)`).
 * Uses `batchStatus: "SKIPPED"` so historical backfill never triggers false red-card AI alerts,
 * while updating `lastMessageAt` / `lastCustomerMessageAt` / `lastStaffMessageAt` accurately.
 */
export async function syncChakraWhatsAppHistoryForThread(params: {
  threadId: string;
  phoneE164: string;
  displayName?: string | null;
  opportunityId?: string | null;
  currentLastMessageAt?: Date | null;
  currentLastCustomerMessageAt?: Date | null;
  currentLastStaffMessageAt?: Date | null;
  limit?: number;
  forceSync?: boolean;
}): Promise<{ syncedCount: number; totalFetched: number }> {
  const waCfg = getWhatsAppConfig();
  if (!waCfg.chakraApiKey) {
    return { syncedCount: 0, totalFetched: 0 };
  }

  const now = Date.now();
  if (!params.forceSync) {
    const prev = chakraLastSyncByThread.get(params.threadId) ?? 0;
    if (now - prev < CHAKRA_SYNC_COOLDOWN_MS) {
      return { syncedCount: 0, totalFetched: 0 };
    }
  }
  if (chakraLastSyncByThread.size > 500) {
    chakraLastSyncByThread.clear();
  }
  chakraLastSyncByThread.set(params.threadId, now);

  const fetched = await fetchChakraWhatsAppMessagesForPhone(
    params.phoneE164,
    params.limit ?? 60
  );
  if (!fetched.ok || fetched.messages.length === 0) {
    return { syncedCount: 0, totalFetched: 0 };
  }

  const customerLabel = params.displayName?.trim() || params.phoneE164;
  const dedupedByExternalId = new Map<string, ReturnType<typeof mapChakraHistoryMessage>>();
  for (const raw of fetched.messages) {
    const mapped = mapChakraHistoryMessage(raw as RawChakraHistoryMessage, customerLabel);
    if (!mapped) continue;
    if (!dedupedByExternalId.has(mapped.externalMessageId)) {
      dedupedByExternalId.set(mapped.externalMessageId, mapped);
    }
  }

  const mappedList = Array.from(dedupedByExternalId.values()).filter(
    (m): m is NonNullable<typeof m> => m !== null
  );
  if (mappedList.length === 0) {
    return { syncedCount: 0, totalFetched: fetched.messages.length };
  }

  const inserted = await prisma.externalMessage.createMany({
    data: mappedList.map((m) => ({
      threadId: params.threadId,
      externalMessageId: m.externalMessageId,
      direction: m.direction,
      senderType: m.senderType,
      senderExternalId: params.phoneE164,
      senderDisplayName: m.senderDisplayName,
      messageType: m.messageType,
      textContent: m.textContent,
      transcriptOrOcr: m.transcriptOrOcr,
      mediaMimeType: m.mediaMimeType,
      opportunityId: params.opportunityId ?? null,
      batchStatus: "SKIPPED",
      occurredAt: m.occurredAt,
    })),
    skipDuplicates: true,
  });

  let maxMsgMs = params.currentLastMessageAt?.getTime() ?? 0;
  let maxCustMs = params.currentLastCustomerMessageAt?.getTime() ?? 0;
  let maxStaffMs = params.currentLastStaffMessageAt?.getTime() ?? 0;
  let needsThreadUpdate = false;

  for (const m of mappedList) {
    const ts = m.occurredAt.getTime();
    if (ts > maxMsgMs) {
      maxMsgMs = ts;
      needsThreadUpdate = true;
    }
    if (m.senderType === "CUSTOMER" && ts > maxCustMs) {
      maxCustMs = ts;
      needsThreadUpdate = true;
    }
    if (m.senderType === "STAFF" && ts > maxStaffMs) {
      maxStaffMs = ts;
      needsThreadUpdate = true;
    }
  }

  if (needsThreadUpdate) {
    await prisma.channelThread.update({
      where: { id: params.threadId },
      data: {
        ...(maxMsgMs > 0 ? { lastMessageAt: new Date(maxMsgMs) } : {}),
        ...(maxCustMs > 0 ? { lastCustomerMessageAt: new Date(maxCustMs) } : {}),
        ...(maxStaffMs > 0 ? { lastStaffMessageAt: new Date(maxStaffMs) } : {}),
      },
    });
  }

  return { syncedCount: inserted.count, totalFetched: fetched.messages.length };
}

function collectAccountPhoneCandidates(params: {
  accountName: string;
  companyPhone?: string | null;
  companyPhones?: string[];
  contacts?: Array<{
    name?: string | null;
    phone?: string | null;
    phones?: string[];
  }>;
  boundThreadIdByPhone: ReadonlyMap<string, string>;
  ownBusinessPhoneE164: string;
}): AccountPhoneCandidateDTO[] {
  const seen = new Map<string, AccountPhoneCandidateDTO>();
  const ownDigits = params.ownBusinessPhoneE164.replace(/\D/g, "");

  const add = (
    raw: string | null | undefined,
    label: string,
    source: "ACCOUNT" | "CONTACT"
  ) => {
    if (!raw || !raw.trim()) return;
    const norm = normalizeWhatsAppInputE164(raw);
    if (!norm) return;
    const digits = norm.replace(/\D/g, "");
    if (ownDigits && digits === ownDigits) return;
    if (seen.has(norm)) return;
    const threadId = params.boundThreadIdByPhone.get(norm) ?? null;
    seen.set(norm, {
      phoneE164: norm,
      rawPhone: raw.trim(),
      label: label.trim() || params.accountName,
      source,
      connected: Boolean(threadId),
      threadId,
    });
  };

  add(params.companyPhone, params.accountName, "ACCOUNT");
  for (const p of params.companyPhones ?? []) {
    add(p, params.accountName, "ACCOUNT");
  }
  for (const c of params.contacts ?? []) {
    const contactLabel = c.name?.trim() || params.accountName;
    add(c.phone, contactLabel, "CONTACT");
    for (const p of c.phones ?? []) {
      add(p, contactLabel, "CONTACT");
    }
  }
  return Array.from(seen.values()).slice(0, 12);
}

/**
 * Fetches Account-level WhatsApp or LINE chat threads + chronological messages
 * (on-demand only when the user selects that channel tab inside Inbox).
 */
export async function fetchAccountChatInbox(params: {
  companyId?: string | null;
  dealId?: string | null;
  channel: ChatInboxChannel;
  maxMessagesPerThread?: number;
  forceSync?: boolean;
}): Promise<AccountChatInboxResponse> {
  const companyId = params.companyId?.trim() || null;
  const dealId = params.dealId?.trim() || null;
  const maxMsgs = Math.max(10, Math.min(params.maxMessagesPerThread ?? 60, 100));

  const waCfg = getWhatsAppConfig();
  const lineCfg = getLineConfig();
  const transportConfigured =
    params.channel === "whatsapp"
      ? isWhatsAppCloudConfigured()
      : isLineMessagingConfigured();
  const transportProviderLabel =
    params.channel === "whatsapp"
      ? waCfg.useChakraPassThrough
        ? "WhatsApp Business (Chakra Coexistence)"
        : "WhatsApp Cloud API"
      : `LINE OA (${lineCfg.botBasicId})`;

  const platformFilter =
    params.channel === "whatsapp"
      ? (["WHATSAPP_COEX"] as const)
      : (["LINE_GROUP", "LINE_1TO1_STAFF"] as const);

  const scopeOr: Array<Record<string, unknown>> = [];
  if (companyId) scopeOr.push({ companyId });
  if (dealId) scopeOr.push({ pinnedOpportunityId: dealId });

  const loadRawThreads = () =>
    scopeOr.length > 0
      ? prisma.channelThread.findMany({
          where: {
            status: "ACTIVE",
            platform: { in: [...platformFilter] },
            OR: scopeOr,
          },
          orderBy: [
            { lastMessageAt: { sort: "desc", nulls: "last" } },
            { createdAt: "desc" },
          ],
          take: 10,
          include: {
            pinnedOpportunity: { select: { topic: true } },
            messages: {
              orderBy: { occurredAt: "desc" },
              take: maxMsgs,
              select: {
                id: true,
                threadId: true,
                externalMessageId: true,
                direction: true,
                senderType: true,
                senderDisplayName: true,
                messageType: true,
                textContent: true,
                transcriptOrOcr: true,
                mediaMimeType: true,
                occurredAt: true,
                senderUser: { select: { name: true } },
              },
            },
          },
        })
      : Promise.resolve([]);

  const [initialRawThreads, company, rawLineGroups] = await Promise.all([
    loadRawThreads(),
    params.channel === "whatsapp" && companyId
      ? prisma.company.findUnique({
          where: { id: companyId },
          select: {
            name: true,
            displayName: true,
            phone: true,
            phones: true,
            contacts: {
              where: { isActive: true },
              select: { name: true, phone: true, phones: true },
            },
          },
        })
      : Promise.resolve(null),
    params.channel === "line"
      ? prisma.channelThread.findMany({
          where: { platform: "LINE_GROUP", status: "ACTIVE" },
          orderBy: [
            { lastMessageAt: { sort: "desc", nulls: "last" } },
            { createdAt: "desc" },
          ],
          take: 40,
          select: {
            id: true,
            externalThreadId: true,
            displayName: true,
            pinnedOpportunityId: true,
            pinnedOpportunity: { select: { topic: true } },
          },
        })
      : Promise.resolve([]),
  ]);
  let rawThreads = initialRawThreads;

  // Automatic ChakraHQ history backfill for bound WhatsApp threads that have 0 local messages
  // (or whenever the user clicks Refresh with forceSync=true).
  if (params.channel === "whatsapp" && waCfg.chakraApiKey && rawThreads.length > 0) {
    const threadsToSync = rawThreads.filter(
      (t) =>
        (params.forceSync || t.messages.length === 0) &&
        Boolean(t.phoneE164 || t.externalThreadId)
    );
    if (threadsToSync.length > 0) {
      const syncResults = await Promise.all(
        threadsToSync.map((t) =>
          syncChakraWhatsAppHistoryForThread({
            threadId: t.id,
            phoneE164: t.phoneE164 || t.externalThreadId,
            displayName: t.displayName,
            opportunityId: t.pinnedOpportunityId || dealId,
            currentLastMessageAt: t.lastMessageAt,
            currentLastCustomerMessageAt: t.lastCustomerMessageAt,
            currentLastStaffMessageAt: t.lastStaffMessageAt,
            limit: maxMsgs,
            forceSync: params.forceSync,
          }).catch(() => ({ syncedCount: 0, totalFetched: 0 }))
        )
      );
      if (syncResults.some((r) => r.syncedCount > 0)) {
        rawThreads = await loadRawThreads();
      }
    }
  }

  const threads: AccountChatThreadDTO[] = rawThreads.map((t) => {
    const orderedMsgs: AccountChatMessageDTO[] = [...t.messages]
      .reverse()
      .map((m) => ({
        id: m.id,
        threadId: m.threadId,
        externalMessageId: m.externalMessageId,
        direction: m.direction as AccountChatMessageDTO["direction"],
        senderType: m.senderType as AccountChatMessageDTO["senderType"],
        senderDisplayName:
          m.senderUser?.name ||
          m.senderDisplayName ||
          (m.senderType === "STAFF" ? "Export Team" : t.displayName || t.phoneE164 || "Customer"),
        messageType: m.messageType as AccountChatMessageDTO["messageType"],
        textContent: m.textContent,
        transcriptOrOcr: m.transcriptOrOcr,
        mediaMimeType: m.mediaMimeType,
        occurredAt: m.occurredAt.toISOString(),
      }));

    return {
      id: t.id,
      platform: t.platform as AccountChatPlatform,
      externalThreadId: t.externalThreadId,
      displayName: t.displayName || t.phoneE164 || t.externalThreadId,
      phoneE164: t.phoneE164,
      companyId: t.companyId,
      pinnedOpportunityId: t.pinnedOpportunityId,
      pinnedOpportunityTopic: t.pinnedOpportunity?.topic ?? null,
      lastMessageAt: t.lastMessageAt ? t.lastMessageAt.toISOString() : null,
      lastCustomerMessageAt: t.lastCustomerMessageAt
        ? t.lastCustomerMessageAt.toISOString()
        : null,
      lastStaffMessageAt: t.lastStaffMessageAt ? t.lastStaffMessageAt.toISOString() : null,
      messages: orderedMsgs,
    };
  });

  const boundThreadIdByPhone = new Map<string, string>();
  for (const t of threads) {
    const norm = normalizeWhatsAppInputE164(t.phoneE164 || t.externalThreadId);
    if (norm && !boundThreadIdByPhone.has(norm)) {
      boundThreadIdByPhone.set(norm, t.id);
    }
  }
  const accountPhones =
    params.channel === "whatsapp" && company
      ? collectAccountPhoneCandidates({
          accountName: company.displayName || company.name || "Account",
          companyPhone: company.phone,
          companyPhones: company.phones,
          contacts: company.contacts,
          boundThreadIdByPhone,
          ownBusinessPhoneE164: normalizeWhatsAppPhoneE164(waCfg.businessPhoneE164),
        })
      : [];
  const suggestedPhones = accountPhones
    .filter((p) => !p.connected)
    .map((p) => p.phoneE164);

  const boundThreadIds = new Set(threads.map((t) => t.id));
  const availableLineGroups: AvailableLineGroupOption[] = rawLineGroups
    .filter((g) => !boundThreadIds.has(g.id))
    .map((g) => ({
      id: g.id,
      externalThreadId: g.externalThreadId,
      displayName: g.displayName || g.externalThreadId,
      pinnedOpportunityId: g.pinnedOpportunityId,
      pinnedOpportunityTopic: g.pinnedOpportunity?.topic ?? null,
    }));

  return {
    channel: params.channel,
    transportConfigured,
    transportProviderLabel,
    ...(params.channel === "line" ? { botBasicId: lineCfg.botBasicId } : {}),
    threads,
    suggestedPhones,
    ...(params.channel === "whatsapp" ? { accountPhones } : {}),
    availableLineGroups,
  };
}

/**
 * Sends a direct 2-way human reply from CRM to a bound WhatsApp or LINE thread,
 * persists the outbound ExternalMessage (using returned wamid for echo deduplication),
 * clears red pending AI flag if set, and notifies connected viewers over existing Pusher channel.
 */
export async function sendAccountChatReply(params: {
  threadId: string;
  companyId?: string | null;
  dealId?: string | null;
  text: string;
  actorUserId: string;
  actorName: string;
}): Promise<{
  ok: boolean;
  message?: AccountChatMessageDTO;
  error?: string;
}> {
  const cleanText = params.text.trim();
  if (!cleanText) {
    return { ok: false, error: "Message text cannot be empty." };
  }

  const thread = await prisma.channelThread.findUnique({
    where: { id: params.threadId },
    select: {
      id: true,
      platform: true,
      externalThreadId: true,
      phoneE164: true,
      companyId: true,
      pinnedOpportunityId: true,
      status: true,
    },
  });

  if (!thread || thread.status !== "ACTIVE") {
    return { ok: false, error: "Connected chat thread not found." };
  }

  const matchesCompany =
    Boolean(params.companyId) && thread.companyId === params.companyId;
  const matchesDeal =
    Boolean(params.dealId) && thread.pinnedOpportunityId === params.dealId;
  if (!matchesCompany && !matchesDeal) {
    return { ok: false, error: "Thread does not belong to this Account or Deal." };
  }

  let externalMessageId = `crm-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  if (thread.platform === "WHATSAPP_COEX") {
    const targetPhone = thread.phoneE164 || thread.externalThreadId;
    const sendRes = await sendWhatsAppTextMessage(targetPhone, cleanText);
    if (!sendRes.ok) {
      return { ok: false, error: sendRes.error || "WhatsApp send failed." };
    }
    if (sendRes.messageId) {
      externalMessageId = sendRes.messageId;
    }
  } else if (thread.platform === "LINE_GROUP") {
    return {
      ok: false,
      error: "LINE is read-only to protect Push quota. Reply directly in the LINE app.",
    };
  } else {
    return {
      ok: false,
      error: `Direct CRM reply is not supported for platform ${thread.platform}.`,
    };
  }

  const now = new Date();
  const targetDealId = params.dealId || thread.pinnedOpportunityId || null;

  const created = await prisma.$transaction(async (tx) => {
    const msg = await tx.externalMessage.upsert({
      where: {
        threadId_externalMessageId: {
          threadId: thread.id,
          externalMessageId,
        },
      },
      update: {
        senderUserId: params.actorUserId,
        senderDisplayName: params.actorName,
        batchStatus: "PROCESSED",
      },
      create: {
        threadId: thread.id,
        externalMessageId,
        direction: "OUTBOUND_CRM",
        senderType: "STAFF",
        senderUserId: params.actorUserId,
        senderDisplayName: params.actorName,
        messageType: "TEXT",
        textContent: cleanText,
        opportunityId: targetDealId,
        batchStatus: "PROCESSED",
        occurredAt: now,
      },
    });

    await tx.channelThread.update({
      where: { id: thread.id },
      data: {
        lastMessageAt: now,
        lastStaffMessageAt: now,
      },
    });

    return msg;
  });

  // Clear pending red-border AI alert if a human just replied directly from CRM
  if (targetDealId) {
    const cleared = await prisma.opportunity.updateMany({
      where: { id: targetDealId, hasPendingAiPlan: true },
      data: { hasPendingAiPlan: false },
    });

    await notifyPrivatePipelineUpdate(targetDealId, {
      action: "EXTERNAL_CHAT_UPDATED",
      dealId: targetDealId,
      companyId: thread.companyId,
      threadId: thread.id,
      platform: thread.platform,
    }).catch(() => {});

    if (cleared.count > 0) {
      await notifyPrivatePipelineUpdate(targetDealId, {
        action: "AI_ACTION_PLAN_UPDATED",
        dealId: targetDealId,
        hasPendingAiPlan: false,
      }).catch(() => {});
    }
  }

  return {
    ok: true,
    message: {
      id: created.id,
      threadId: created.threadId,
      externalMessageId: created.externalMessageId,
      direction: created.direction as AccountChatMessageDTO["direction"],
      senderType: created.senderType as AccountChatMessageDTO["senderType"],
      senderDisplayName: params.actorName,
      messageType: created.messageType as AccountChatMessageDTO["messageType"],
      textContent: created.textContent,
      transcriptOrOcr: created.transcriptOrOcr,
      mediaMimeType: created.mediaMimeType,
      occurredAt: created.occurredAt.toISOString(),
    },
  };
}

/**
 * Connects a customer WhatsApp number at the Account level (works from BOTH Pipeline & Contact).
 */
export async function connectAccountWhatsAppThread(params: {
  companyId?: string | null;
  dealId?: string | null;
  phone: string;
  displayName?: string | null;
}): Promise<{ ok: boolean; threadId?: string; error?: string }> {
  const normalizedPhone = normalizeWhatsAppInputE164(params.phone);
  if (!normalizedPhone) {
    return {
      ok: false,
      error: "Please enter a valid customer WhatsApp number (e.g. +66812345678).",
    };
  }

  const waCfg = getWhatsAppConfig();
  const ownDigits = waCfg.businessPhoneE164.replace(/\D/g, "");
  if (ownDigits && normalizedPhone.replace(/\D/g, "") === ownDigits) {
    return {
      ok: false,
      error: "Please enter the customer's WhatsApp number, not your own business number.",
    };
  }

  const companyId = params.companyId?.trim() || null;
  const dealId = params.dealId?.trim() || null;

  if (!companyId) {
    return {
      ok: false,
      error: "Link an Account to this card and add the customer's phone in Account first.",
    };
  }

  // Enforce Account-only single source of truth:
  // Only phone numbers saved on the Account tab (Profile or People) can be connected to WhatsApp.
  const company = await prisma.company.findUnique({
    where: { id: companyId },
    select: {
      name: true,
      displayName: true,
      phone: true,
      phones: true,
      contacts: {
        where: { isActive: true },
        select: { name: true, phone: true, phones: true },
      },
    },
  });
  if (!company) {
    return { ok: false, error: "Account not found." };
  }

  const allowedCandidates = collectAccountPhoneCandidates({
    accountName: company.displayName || company.name || "Account",
    companyPhone: company.phone,
    companyPhones: company.phones,
    contacts: company.contacts,
    boundThreadIdByPhone: new Map(),
    ownBusinessPhoneE164: normalizeWhatsAppPhoneE164(waCfg.businessPhoneE164),
  });
  const matchedCandidate = allowedCandidates.find(
    (c) => c.phoneE164 === normalizedPhone
  );
  if (!matchedCandidate) {
    return {
      ok: false,
      error:
        "This phone number is not saved on the Account tab. Add it in Account > Profile or People first.",
    };
  }

  const label = matchedCandidate.label || params.displayName?.trim() || normalizedPhone;

  const saved = await prisma.$transaction(async (tx) => {
    const thread = await tx.channelThread.upsert({
      where: {
        platform_externalThreadId: {
          platform: "WHATSAPP_COEX",
          externalThreadId: normalizedPhone,
        },
      },
      update: {
        phoneE164: normalizedPhone,
        displayName: label,
        status: "ACTIVE",
        ...(companyId ? { companyId } : {}),
        ...(dealId ? { pinnedOpportunityId: dealId } : {}),
      },
      create: {
        platform: "WHATSAPP_COEX",
        externalThreadId: normalizedPhone,
        phoneE164: normalizedPhone,
        displayName: label,
        companyId,
        pinnedOpportunityId: dealId,
        status: "ACTIVE",
      },
      select: { id: true },
    });

    if (dealId) {
      await tx.opportunity.update({
        where: { id: dealId },
        data: { aiEnabled: true },
      });
    }
    return thread;
  });

  // Immediately backfill existing WhatsApp Coexistence chat history from ChakraHQ
  // so past conversations appear right away without waiting for a new inbound message.
  if (waCfg.chakraApiKey) {
    await syncChakraWhatsAppHistoryForThread({
      threadId: saved.id,
      phoneE164: normalizedPhone,
      displayName: label,
      opportunityId: dealId,
      limit: 60,
      forceSync: true,
    }).catch(() => {});
  }

  return { ok: true, threadId: saved.id };
}

/**
 * Connects a discovered LINE Group to this Account / Deal directly from the Unified Inbox.
 */
export async function connectAccountLineGroupThread(params: {
  threadId: string;
  companyId?: string | null;
  dealId?: string | null;
}): Promise<{ ok: boolean; threadId?: string; error?: string }> {
  const existing = await prisma.channelThread.findUnique({
    where: { id: params.threadId },
    select: { id: true, platform: true, companyId: true },
  });
  if (!existing || existing.platform !== "LINE_GROUP") {
    return { ok: false, error: "LINE group not found." };
  }

  const companyId = params.companyId?.trim() || existing.companyId || null;
  const dealId = params.dealId?.trim() || null;

  await prisma.$transaction(async (tx) => {
    await tx.channelThread.update({
      where: { id: existing.id },
      data: {
        companyId,
        ...(dealId ? { pinnedOpportunityId: dealId } : {}),
        status: "ACTIVE",
      },
    });
    if (dealId) {
      await tx.externalMessage.updateMany({
        where: { threadId: existing.id, opportunityId: null },
        data: { opportunityId: dealId },
      });
      await tx.opportunity.update({
        where: { id: dealId },
        data: { aiEnabled: true },
      });
    }
  });

  return { ok: true, threadId: existing.id };
}

/**
 * Disconnects a WhatsApp or LINE Group thread directly from the Unified Inbox
 * (archives WhatsApp threads so they leave the Coexistence whitelist; preserves past messages).
 */
export async function disconnectAccountChatThread(params: {
  threadId: string;
  companyId?: string | null;
  dealId?: string | null;
}): Promise<{ ok: boolean; error?: string }> {
  const existing = await prisma.channelThread.findUnique({
    where: { id: params.threadId },
    select: { id: true, platform: true, companyId: true, pinnedOpportunityId: true },
  });
  if (!existing) {
    return { ok: false, error: "Channel thread not found." };
  }

  const matchesCompany =
    Boolean(params.companyId) && existing.companyId === params.companyId;
  const matchesDeal =
    Boolean(params.dealId) && existing.pinnedOpportunityId === params.dealId;
  if (!matchesCompany && !matchesDeal) {
    return { ok: false, error: "Channel thread does not belong to this Account or Deal." };
  }

  await prisma.channelThread.update({
    where: { id: existing.id },
    data: {
      pinnedOpportunityId: null,
      ...(existing.platform === "WHATSAPP_COEX"
        ? { status: "ARCHIVED" }
        : { companyId: null }),
    },
  });

  return { ok: true };
}

/**
 * On-demand AI OCR / transcription for a single LINE image, PDF, or audio message.
 * Prevents automatic Gemini Vision token spend on irrelevant group images.
 */
export async function extractAccountLineMessageOcr(params: {
  messageId: string;
  companyId?: string | null;
  dealId?: string | null;
}): Promise<{ ok: boolean; transcriptOrOcr?: string; error?: string }> {
  const msg = await prisma.externalMessage.findUnique({
    where: { id: params.messageId },
    select: {
      id: true,
      externalMessageId: true,
      messageType: true,
      textContent: true,
      transcriptOrOcr: true,
      thread: {
        select: {
          id: true,
          platform: true,
          companyId: true,
          pinnedOpportunityId: true,
        },
      },
    },
  });

  if (!msg || msg.thread.platform !== "LINE_GROUP") {
    return { ok: false, error: "LINE message not found." };
  }

  const matchesCompany =
    Boolean(params.companyId) && msg.thread.companyId === params.companyId;
  const matchesDeal =
    Boolean(params.dealId) && msg.thread.pinnedOpportunityId === params.dealId;
  if (!matchesCompany && !matchesDeal) {
    return { ok: false, error: "Message does not belong to this Account or Deal." };
  }

  if (msg.transcriptOrOcr?.trim()) {
    return { ok: true, transcriptOrOcr: msg.transcriptOrOcr.trim() };
  }

  const fileNameMatch = msg.textContent?.match(/^\[ไฟล์:\s*(.+)\]$/);
  const extracted = await extractLineMessageOcr({
    externalMessageId: msg.externalMessageId,
    messageType: msg.messageType,
    fileName: fileNameMatch?.[1] || null,
  });

  if (!extracted.ok || !extracted.text) {
    return {
      ok: false,
      error: extracted.error || "Unable to extract text from this media.",
    };
  }

  await prisma.externalMessage.update({
    where: { id: msg.id },
    data: {
      transcriptOrOcr: extracted.text,
      ...(extracted.mimeType ? { mediaMimeType: extracted.mimeType } : {}),
    },
  });

  return { ok: true, transcriptOrOcr: extracted.text };
}

/**
 * Lightweight channel connectivity & actionable unread-count summary for a deal drawer.
 * Drives dynamic connected-only sub-tabs (Gmail / WhatsApp / LINE) and numeric badges
 * without loading full email bodies or chat histories upfront.
 */
export async function fetchDealChannelSummary(params: {
  dealId: string;
  companyId?: string | null;
}): Promise<DealChannelSummaryDTO> {
  const companyId = params.companyId || null;
  const threadWhereOr = [
    { pinnedOpportunityId: params.dealId },
    ...(companyId ? [{ companyId }] : []),
  ];

  let gmailTimeoutId: ReturnType<typeof setTimeout> | null = null;
  const gmailSummaryPromise = companyId
    ? Promise.race([
        fetchAccountGmailHistory({ companyId, maxPerMailbox: 8 }).catch(() => null),
        new Promise<null>((resolve) => {
          gmailTimeoutId = setTimeout(() => resolve(null), 1600);
        }),
      ]).finally(() => {
        if (gmailTimeoutId) clearTimeout(gmailTimeoutId);
      })
    : Promise.resolve(null);

  const [threads, companyEmailRow, gmailStatus, gmailSummary] = await Promise.all([
    prisma.channelThread.findMany({
      where: {
        status: "ACTIVE",
        platform: { in: ["WHATSAPP_COEX", "LINE_GROUP"] },
        OR: threadWhereOr,
      },
      select: {
        id: true,
        platform: true,
        lastMessageAt: true,
        lastStaffMessageAt: true,
        messages: {
          where: {
            direction: "INBOUND",
            senderType: "CUSTOMER",
          },
          orderBy: { occurredAt: "desc" },
          take: 20,
          select: { occurredAt: true, textContent: true, messageType: true },
        },
      },
    }),
    companyId
      ? prisma.company.findUnique({
          where: { id: companyId },
          select: {
            email: true,
            emails: true,
            contacts: {
              where: { isActive: true },
              take: 15,
              select: { email: true, emails: true },
            },
          },
        })
      : Promise.resolve(null),
    getAccountGmailStatus().catch(() => null),
    gmailSummaryPromise,
  ]);

  let whatsappThreads = 0;
  let whatsappUnread = 0;
  let whatsappHasMessages = false;
  let lineThreads = 0;
  let lineUnread = 0;
  let lineHasMessages = false;

  for (const t of threads) {
    const lastStaffMs = t.lastStaffMessageAt ? t.lastStaffMessageAt.getTime() : 0;
    const unanswered = t.messages.filter(
      (m) =>
        m.occurredAt.getTime() > lastStaffMs &&
        !isCourtesyOnlyMessage(m.textContent, m.messageType)
    ).length;
    const threadHasAnyMsg = Boolean(t.lastMessageAt || t.messages.length > 0);
    if (t.platform === "WHATSAPP_COEX") {
      whatsappThreads += 1;
      whatsappUnread += unanswered;
      if (threadHasAnyMsg) whatsappHasMessages = true;
    } else if (t.platform === "LINE_GROUP") {
      lineThreads += 1;
      lineUnread += unanswered;
      if (threadHasAnyMsg) lineHasMessages = true;
    }
  }

  const hasMailboxConnected = Boolean(gmailStatus?.hasAnyConnected);
  const hasCustomerEmail = Boolean(
    companyEmailRow &&
      (companyEmailRow.email?.trim() ||
        companyEmailRow.emails.some((e) => e.trim()) ||
        companyEmailRow.contacts.some(
          (c) => c.email?.trim() || c.emails.some((e) => e.trim())
        ))
  );

  const gmailUnreadCount = gmailSummary
    ? gmailSummary.threads.filter((thread) => {
        const latest = thread.lastHumanMessage ?? thread.lastMessage;
        return latest.direction === "RECEIVED" && !latest.isAutomatedNoise;
      }).length
    : 0;

  const gmailHasMessages = Boolean(gmailSummary && gmailSummary.threads.length > 0);
  // Strict Account-only: Gmail channel is only considered connected when Account has a customer email
  const gmailConnected = Boolean(hasMailboxConnected && hasCustomerEmail);

  return {
    gmail: {
      connected: gmailConnected,
      hasMailboxConnected,
      hasCustomerEmail,
      hasMessages: gmailHasMessages,
      unreadCount: gmailUnreadCount,
    },
    whatsapp: {
      connected: whatsappThreads > 0,
      hasMessages: whatsappHasMessages,
      threadCount: whatsappThreads,
      unreadCount: whatsappUnread,
    },
    line: {
      connected: lineThreads > 0,
      hasMessages: lineHasMessages,
      threadCount: lineThreads,
      unreadCount: lineUnread,
    },
  };
}
