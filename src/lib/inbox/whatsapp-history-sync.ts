import "server-only";

import prisma from "@/lib/prisma";
import {
  fetchChakraWhatsAppMessagesForPhone,
  getWhatsAppConfig,
} from "@/lib/whatsapp/whatsapp-client";
import {
  mapChakraHistoryMessage,
  type AccountChatQuotedReplyDTO,
  type RawChakraHistoryMessage,
} from "./account-inbox-core";
import { expandMatchedChatWindows } from "@/lib/gmail/gmail-search-recall-core";

const CHAKRA_SYNC_COOLDOWN_MS = 60_000;
const CHAKRA_BACKFILL_MAX_LIMIT = 1000;
const chakraLastSyncByThread = new Map<string, number>();

/**
 * Pulls full 180-day historical WhatsApp Coexistence messages for a bound thread from ChakraHQ
 * (up to 1,000 messages) and persists new messages idempotently (`skipDuplicates: true`).
 * Also patches `mediaUrl` and `replyToExternalMessageId` on existing rows that were synced
 * prior to media/quoted-reply support, without touching `batchStatus` or firing AI alerts.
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
}): Promise<{ syncedCount: number; updatedCount: number; totalFetched: number }> {
  const waCfg = getWhatsAppConfig();
  if (!waCfg.chakraApiKey) {
    return { syncedCount: 0, updatedCount: 0, totalFetched: 0 };
  }

  const now = Date.now();
  if (!params.forceSync) {
    const prev = chakraLastSyncByThread.get(params.threadId) ?? 0;
    if (now - prev < CHAKRA_SYNC_COOLDOWN_MS) {
      return { syncedCount: 0, updatedCount: 0, totalFetched: 0 };
    }
  }
  if (chakraLastSyncByThread.size > 500) {
    chakraLastSyncByThread.clear();
  }
  chakraLastSyncByThread.set(params.threadId, now);

  const fetched = await fetchChakraWhatsAppMessagesForPhone(
    params.phoneE164,
    params.limit ?? CHAKRA_BACKFILL_MAX_LIMIT
  );
  if (!fetched.ok || fetched.messages.length === 0) {
    return { syncedCount: 0, updatedCount: 0, totalFetched: 0 };
  }

  const rawMessages = fetched.messages as RawChakraHistoryMessage[];
  // Build Chakra internal UUID -> Meta wamid map so `inReplyTo` links to our canonical externalMessageId
  const chakraIdToExternalId = new Map<string, string>();
  for (const raw of rawMessages) {
    const chakraId = (raw.id || "").trim();
    const extId = (raw.externalId || "").trim() || (chakraId ? `chakra:${chakraId}` : "");
    if (chakraId && extId) {
      chakraIdToExternalId.set(chakraId, extId);
    }
  }

  const customerLabel = params.displayName?.trim() || params.phoneE164;
  const dedupedByExternalId = new Map<string, ReturnType<typeof mapChakraHistoryMessage>>();
  for (const raw of rawMessages) {
    const mapped = mapChakraHistoryMessage(raw, customerLabel, chakraIdToExternalId);
    if (!mapped) continue;
    if (!dedupedByExternalId.has(mapped.externalMessageId)) {
      dedupedByExternalId.set(mapped.externalMessageId, mapped);
    }
  }

  const mappedList = Array.from(dedupedByExternalId.values()).filter(
    (m): m is NonNullable<typeof m> => m !== null
  );
  if (mappedList.length === 0) {
    return { syncedCount: 0, updatedCount: 0, totalFetched: fetched.messages.length };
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
      mediaUrl: m.mediaUrl,
      mediaMimeType: m.mediaMimeType,
      replyToExternalMessageId: m.replyToExternalMessageId,
      transcriptOrOcr: m.transcriptOrOcr,
      opportunityId: params.opportunityId ?? null,
      batchStatus: "SKIPPED",
      occurredAt: m.occurredAt,
    })),
    skipDuplicates: true,
  });

  // Backfill `mediaUrl` and `replyToExternalMessageId` on previously synced rows (idempotent & tiny)
  const patchCandidates = mappedList.filter(
    (m) => Boolean(m.mediaUrl || m.replyToExternalMessageId)
  );
  let updatedCount = 0;
  if (patchCandidates.length > 0) {
    const patchResults = await Promise.all(
      patchCandidates.slice(0, 60).map(async (m) => {
        let count = 0;
        if (m.mediaUrl) {
          const r = await prisma.externalMessage.updateMany({
            where: {
              threadId: params.threadId,
              externalMessageId: m.externalMessageId,
              mediaUrl: null,
            },
            data: { mediaUrl: m.mediaUrl },
          });
          count += r.count;
        }
        if (m.replyToExternalMessageId) {
          const r = await prisma.externalMessage.updateMany({
            where: {
              threadId: params.threadId,
              externalMessageId: m.externalMessageId,
              replyToExternalMessageId: null,
            },
            data: { replyToExternalMessageId: m.replyToExternalMessageId },
          });
          count += r.count;
        }
        return count;
      })
    );
    updatedCount = patchResults.reduce((acc, n) => acc + n, 0);
  }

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

  return {
    syncedCount: inserted.count,
    updatedCount,
    totalFetched: fetched.messages.length,
  };
}

/**
 * Resolves quoted-reply target previews for a list of loaded chat messages in 1 batched DB query
 * (only querying target `externalMessageId`s that aren't already present in the current page).
 */
export async function resolveQuotedRepliesForThreads(params: {
  threads: ReadonlyArray<{
    id: string;
    displayName: string | null;
    phoneE164: string | null;
    messages: ReadonlyArray<{
      externalMessageId: string;
      senderType: string;
      senderDisplayName: string | null;
      senderUser?: { name: string | null } | null;
      messageType: string;
      textContent: string | null;
      replyToExternalMessageId?: string | null;
    }>;
  }>;
}): Promise<Map<string, AccountChatQuotedReplyDTO>> {
  const byKey = new Map<string, AccountChatQuotedReplyDTO>();
  const missingByThread = new Map<string, Set<string>>();

  for (const t of params.threads) {
    const defaultCustomer = t.displayName || t.phoneE164 || "Customer";
    for (const m of t.messages) {
      byKey.set(`${t.id}:${m.externalMessageId}`, {
        externalMessageId: m.externalMessageId,
        senderDisplayName:
          m.senderUser?.name ||
          m.senderDisplayName ||
          (m.senderType === "STAFF" ? "Export Team" : defaultCustomer),
        messageType: m.messageType as AccountChatQuotedReplyDTO["messageType"],
        textContent: m.textContent,
      });
    }
  }

  for (const t of params.threads) {
    for (const m of t.messages) {
      const ref = m.replyToExternalMessageId?.trim();
      if (!ref) continue;
      if (!byKey.has(`${t.id}:${ref}`)) {
        const set = missingByThread.get(t.id) ?? new Set<string>();
        set.add(ref);
        missingByThread.set(t.id, set);
      }
    }
  }

  if (missingByThread.size > 0) {
    const orClauses = Array.from(missingByThread.entries()).map(([threadId, refs]) => ({
      threadId,
      externalMessageId: { in: Array.from(refs) },
    }));
    const rows = await prisma.externalMessage.findMany({
      where: { OR: orClauses },
      select: {
        threadId: true,
        externalMessageId: true,
        senderType: true,
        senderDisplayName: true,
        messageType: true,
        textContent: true,
        senderUser: { select: { name: true } },
      },
    });
    for (const r of rows) {
      byKey.set(`${r.threadId}:${r.externalMessageId}`, {
        externalMessageId: r.externalMessageId,
        senderDisplayName:
          r.senderUser?.name ||
          r.senderDisplayName ||
          (r.senderType === "STAFF" ? "Export Team" : "Customer"),
        messageType: r.messageType as AccountChatQuotedReplyDTO["messageType"],
        textContent: r.textContent,
      });
    }
  }

  return byKey;
}

export interface AdvisorExternalMessageRow {
  id: string;
  threadId: string;
  senderType: string;
  senderDisplayName: string | null;
  messageType: string;
  textContent: string | null;
  transcriptOrOcr: string | null;
  occurredAt: Date;
  thread: { platform: string };
}

/**
 * Expands matched WhatsApp/LINE ExternalMessage hits with ±2 surrounding messages
 * from the same thread so short 1-line chat replies ("30ml and 100ml?" -> "Yes")
 * preserve full conversational context across the entire 180-day history.
 */
export async function expandExternalMessageMatchesWithNeighbors(
  matched: readonly AdvisorExternalMessageRow[],
  radius = 2
): Promise<AdvisorExternalMessageRow[]> {
  if (matched.length === 0) return [];
  const matchedIds = new Set(matched.map((m) => m.id));
  const threadIds = Array.from(new Set(matched.map((m) => m.threadId))).slice(0, 4);
  const fullThreadRows = await prisma.externalMessage.findMany({
    where: { threadId: { in: threadIds } },
    orderBy: { occurredAt: "asc" },
    take: 1000,
    select: {
      id: true,
      threadId: true,
      senderType: true,
      senderDisplayName: true,
      messageType: true,
      textContent: true,
      transcriptOrOcr: true,
      occurredAt: true,
      thread: { select: { platform: true } },
    },
  });
  const byThread = new Map<string, AdvisorExternalMessageRow[]>();
  for (const row of fullThreadRows) {
    const list = byThread.get(row.threadId) ?? [];
    list.push(row);
    byThread.set(row.threadId, list);
  }
  const expanded: AdvisorExternalMessageRow[] = [];
  for (const list of byThread.values()) {
    expanded.push(...expandMatchedChatWindows(list, matchedIds, radius, 36));
  }
  return expanded
    .sort((a, b) => b.occurredAt.getTime() - a.occurredAt.getTime())
    .slice(0, 40);
}
