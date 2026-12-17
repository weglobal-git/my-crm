/**
 * Pure Unified Account Chat Inbox types & deterministic helpers (WhatsApp 2-way & LINE).
 * Zero `server-only` imports so client components, server actions, and unit tests share one contract.
 */

export type InboxChannelTab = "gmail" | "whatsapp" | "line";
export type ChatInboxChannel = "whatsapp" | "line";
export type AccountChatPlatform = "WHATSAPP_COEX" | "LINE_GROUP" | "LINE_1TO1_STAFF";

export interface AccountChatMessageDTO {
  id: string;
  threadId: string;
  externalMessageId: string;
  direction: "INBOUND" | "OUTBOUND_ECHO" | "OUTBOUND_CRM";
  senderType: "CUSTOMER" | "STAFF" | "SYSTEM";
  senderDisplayName: string;
  messageType: "TEXT" | "IMAGE" | "AUDIO" | "FILE" | "STICKER" | "OTHER";
  textContent: string | null;
  transcriptOrOcr: string | null;
  mediaMimeType: string | null;
  occurredAt: string;
  isOptimistic?: boolean;
}

export interface AccountChatThreadDTO {
  id: string;
  platform: AccountChatPlatform;
  externalThreadId: string;
  displayName: string;
  phoneE164: string | null;
  companyId: string | null;
  pinnedOpportunityId: string | null;
  pinnedOpportunityTopic: string | null;
  lastMessageAt: string | null;
  lastCustomerMessageAt: string | null;
  lastStaffMessageAt: string | null;
  messages: AccountChatMessageDTO[];
}

export interface AvailableLineGroupOption {
  id: string;
  externalThreadId: string;
  displayName: string;
  pinnedOpportunityId: string | null;
  pinnedOpportunityTopic: string | null;
}

export interface AccountPhoneCandidateDTO {
  phoneE164: string;
  rawPhone: string;
  label: string;
  source: "ACCOUNT" | "CONTACT";
  connected: boolean;
  threadId: string | null;
}

export interface AccountChatInboxResponse {
  channel: ChatInboxChannel;
  transportConfigured: boolean;
  transportProviderLabel: string;
  botBasicId?: string;
  threads: AccountChatThreadDTO[];
  suggestedPhones: string[];
  accountPhones?: AccountPhoneCandidateDTO[];
  availableLineGroups: AvailableLineGroupOption[];
}

export interface DealChannelSummaryDTO {
  gmail: {
    connected: boolean;
    hasMailboxConnected: boolean;
    hasCustomerEmail: boolean;
    hasMessages: boolean;
    unreadCount: number;
  };
  whatsapp: {
    connected: boolean;
    hasMessages: boolean;
    threadCount: number;
    unreadCount: number;
  };
  line: {
    connected: boolean;
    hasMessages: boolean;
    threadCount: number;
    unreadCount: number;
  };
}

export function dealChannelSummaryKey(
  dealId?: string | null,
  companyId?: string | null,
  enabled = true
): ["deal-channel-summary", string, string] | null {
  if (!enabled || !dealId) return null;
  return ["deal-channel-summary", dealId, companyId || ""];
}

export interface WhatsAppReplyWindowInfo {
  status: "OPEN" | "EXPIRED" | "NO_INBOUND_YET";
  hoursRemaining: number;
  minutesRemaining: number;
  expiresAtIso: string | null;
}

const WHATSAPP_WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * Computes Meta WhatsApp Cloud API's 24-hour Customer Service Window
 * from the customer's latest inbound message timestamp.
 */
export function computeWhatsAppReplyWindow(
  lastCustomerMessageAt: string | Date | null | undefined,
  nowMs: number = Date.now()
): WhatsAppReplyWindowInfo {
  if (!lastCustomerMessageAt) {
    return {
      status: "NO_INBOUND_YET",
      hoursRemaining: 0,
      minutesRemaining: 0,
      expiresAtIso: null,
    };
  }
  const ts =
    typeof lastCustomerMessageAt === "string"
      ? Date.parse(lastCustomerMessageAt)
      : lastCustomerMessageAt.getTime();
  if (!Number.isFinite(ts) || ts <= 0) {
    return {
      status: "NO_INBOUND_YET",
      hoursRemaining: 0,
      minutesRemaining: 0,
      expiresAtIso: null,
    };
  }

  const expiresAtMs = ts + WHATSAPP_WINDOW_MS;
  const remainingMs = expiresAtMs - nowMs;
  if (remainingMs <= 0) {
    return {
      status: "EXPIRED",
      hoursRemaining: 0,
      minutesRemaining: 0,
      expiresAtIso: new Date(expiresAtMs).toISOString(),
    };
  }

  const totalMinutes = Math.ceil(remainingMs / 60_000);
  return {
    status: "OPEN",
    hoursRemaining: Math.floor(totalMinutes / 60),
    minutesRemaining: totalMinutes % 60,
    expiresAtIso: new Date(expiresAtMs).toISOString(),
  };
}

/**
 * Strict On-Demand SWR cache key factory for WhatsApp / LINE Unified Inbox views.
 * Returns `null` whenever inactive or missing scope -> 0 DB queries when not viewing that channel.
 */
export function accountChatInboxKey(
  companyId: string | null | undefined,
  dealId: string | null | undefined,
  channel: InboxChannelTab,
  isOpen: boolean
): readonly [string, ChatInboxChannel, string, string] | null {
  if (!isOpen) return null;
  if (channel !== "whatsapp" && channel !== "line") return null;
  const cleanCompany = companyId?.trim() || "";
  const cleanDeal = dealId?.trim() || "";
  if (!cleanCompany && !cleanDeal) return null;
  return ["account-chat-inbox", channel, cleanCompany, cleanDeal] as const;
}

/**
 * Normalizes a customer phone input into canonical E.164 (`+<digits>`),
 * converting local Thai mobile numbers (`08...`, `09...`, `06...`) to `+66...`.
 */
export function normalizeWhatsAppInputE164(raw: string | null | undefined): string {
  const cleaned = (raw || "").trim().replace(/[\s().-]+/g, "");
  if (!cleaned) return "";
  if (cleaned.startsWith("+")) {
    const digits = cleaned.slice(1).replace(/\D/g, "");
    return digits.length >= 8 ? `+${digits}` : "";
  }
  const digits = cleaned.replace(/\D/g, "");
  if (!digits) return "";
  if (digits.startsWith("0") && digits.length >= 9 && digits.length <= 10) {
    return `+66${digits.slice(1)}`;
  }
  return digits.length >= 8 ? `+${digits}` : "";
}

/**
 * Builds an official `https://wa.me/<digits>` deep link for opening a chat
 * directly in the WhatsApp Business app (e.g., to initiate outside the 24h window).
 */
export function buildWhatsAppDeepLink(
  phoneE164: string | null | undefined,
  draftText?: string | null
): string | null {
  const digits = (phoneE164 || "").replace(/\D/g, "");
  if (digits.length < 8) return null;
  const base = `https://wa.me/${digits}`;
  const cleanDraft = (draftText || "").trim();
  return cleanDraft ? `${base}?text=${encodeURIComponent(cleanDraft)}` : base;
}

/**
 * Returns true strictly when the customer sent the latest message in the thread
 * and staff has not yet replied after it.
 */
export function hasUnansweredCustomerMessage(thread: {
  lastCustomerMessageAt: string | null;
  lastStaffMessageAt: string | null;
}): boolean {
  const custMs = thread.lastCustomerMessageAt ? Date.parse(thread.lastCustomerMessageAt) : 0;
  if (!Number.isFinite(custMs) || custMs <= 0) return false;
  const staffMs = thread.lastStaffMessageAt ? Date.parse(thread.lastStaffMessageAt) : 0;
  if (!Number.isFinite(staffMs) || staffMs <= 0) return true;
  return custMs > staffMs;
}

/**
 * Pure optimistic append helper for instant (<10ms) Beeper-style message display on Send.
 */
export function appendOptimisticChatMessage(
  data: AccountChatInboxResponse | undefined,
  threadId: string,
  optimisticMsg: AccountChatMessageDTO
): AccountChatInboxResponse | undefined {
  if (!data) return data;
  return {
    ...data,
    threads: data.threads.map((t) =>
      t.id === threadId
        ? {
            ...t,
            lastMessageAt: optimisticMsg.occurredAt,
            lastStaffMessageAt: optimisticMsg.occurredAt,
            messages: [...t.messages, optimisticMsg],
          }
        : t
    ),
  };
}

/**
 * Replaces a temporary optimistic message with the server-persisted row
 * (deduplicating cleanly if a live Pusher/echo refresh already added the same externalMessageId).
 */
export function reconcileSentChatMessage(
  data: AccountChatInboxResponse | undefined,
  threadId: string,
  tempId: string,
  persistedMsg: AccountChatMessageDTO
): AccountChatInboxResponse | undefined {
  if (!data) return data;
  return {
    ...data,
    threads: data.threads.map((t) => {
      if (t.id !== threadId) return t;
      const withoutDupes = t.messages.filter(
        (m) =>
          m.id !== tempId &&
          m.id !== persistedMsg.id &&
          m.externalMessageId !== persistedMsg.externalMessageId
      );
      return {
        ...t,
        lastMessageAt: persistedMsg.occurredAt,
        lastStaffMessageAt: persistedMsg.occurredAt,
        messages: [...withoutDupes, persistedMsg].sort(
          (a, b) => Date.parse(a.occurredAt) - Date.parse(b.occurredAt)
        ),
      };
    }),
  };
}

export interface RawChakraHistoryMessage {
  id?: string | null;
  externalId?: string | null;
  direction?: string | null;
  dataType?: string | null;
  text?: string | null;
  transcript?: string | null;
  body?: {
    body?: string | null;
    caption?: string | null;
    filename?: string | null;
    mime_type?: string | null;
    mimeType?: string | null;
  } | null;
  timestamp?: number | string | null;
  createdAt?: number | string | null;
}

export interface MappedChakraHistoryMessage {
  externalMessageId: string;
  direction: "INBOUND" | "OUTBOUND_ECHO";
  senderType: "CUSTOMER" | "STAFF";
  senderDisplayName: string;
  messageType: "TEXT" | "IMAGE" | "AUDIO" | "FILE" | "OTHER";
  textContent: string | null;
  transcriptOrOcr: string | null;
  mediaMimeType: string | null;
  occurredAt: Date;
}

function parseChakraTimestampMs(
  primary: number | string | null | undefined,
  fallback: number | string | null | undefined
): Date {
  const candidates = [primary, fallback];
  for (const raw of candidates) {
    if (raw === null || raw === undefined || raw === "") continue;
    const num = typeof raw === "number" ? raw : Number(raw);
    if (Number.isFinite(num) && num > 1_000_000_000) {
      return new Date(num > 1_000_000_000_000 ? num : num * 1000);
    }
    if (typeof raw === "string") {
      const parsed = Date.parse(raw);
      if (Number.isFinite(parsed) && parsed > 0) return new Date(parsed);
    }
  }
  return new Date();
}

/**
 * Pure mapper converting a ChakraHQ `list-chat-messages-for-phone-number` message
 * into our canonical `ExternalMessage` row format (using Meta `wamid.*` as `externalMessageId`
 * for 100% deduplication with real-time webhooks & CRM-sent replies).
 */
export function mapChakraHistoryMessage(
  msg: RawChakraHistoryMessage,
  customerDisplayName: string
): MappedChakraHistoryMessage | null {
  const rawType = (msg.dataType || "text").toLowerCase().trim();
  if (rawType === "error" || rawType === "reaction" || rawType === "unsupported") {
    return null;
  }

  const externalMessageId =
    (msg.externalId || "").trim() || (msg.id ? `chakra:${msg.id.trim()}` : "");
  if (!externalMessageId) return null;

  const isInbound = (msg.direction || "").toUpperCase() === "INBOUND";
  const direction: "INBOUND" | "OUTBOUND_ECHO" = isInbound ? "INBOUND" : "OUTBOUND_ECHO";
  const senderType: "CUSTOMER" | "STAFF" = isInbound ? "CUSTOMER" : "STAFF";
  const senderDisplayName = isInbound ? customerDisplayName : "Export Team (WhatsApp)";

  const bodyText = (msg.body?.body || "").trim();
  const fallbackText = (msg.text || "").trim();
  const caption = (msg.body?.caption || "").trim();
  const filename = (msg.body?.filename || "").trim();
  const mediaMimeType = (msg.body?.mime_type || msg.body?.mimeType || "").trim() || null;

  let messageType: MappedChakraHistoryMessage["messageType"] = "OTHER";
  let textContent: string | null = null;
  const transcriptOrOcr: string | null = (msg.transcript || "").trim() || null;

  if (rawType === "text") {
    messageType = "TEXT";
    textContent = bodyText || fallbackText || null;
  } else if (rawType === "image") {
    messageType = "IMAGE";
    textContent = caption || fallbackText || null;
  } else if (rawType === "audio" || rawType === "voice") {
    messageType = "AUDIO";
    textContent = fallbackText || null;
  } else if (rawType === "document" || rawType === "file") {
    messageType = "FILE";
    if (filename) {
      textContent = caption ? `[File: ${filename}] ${caption}` : `[File: ${filename}]`;
    } else {
      textContent = caption || fallbackText || "[Document]";
    }
  } else if (rawType === "video") {
    messageType = "OTHER";
    textContent = caption || fallbackText || "[Video]";
  } else {
    messageType = "OTHER";
    textContent = bodyText || caption || fallbackText || null;
  }

  // Skip completely empty non-media placeholders
  if (!textContent && !transcriptOrOcr && messageType === "TEXT") {
    return null;
  }

  return {
    externalMessageId,
    direction,
    senderType,
    senderDisplayName,
    messageType,
    textContent,
    transcriptOrOcr,
    mediaMimeType,
    occurredAt: parseChakraTimestampMs(msg.timestamp, msg.createdAt),
  };
}
