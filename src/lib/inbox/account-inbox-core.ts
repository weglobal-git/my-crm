/**
 * Pure Unified Account Chat Inbox types & deterministic helpers (WhatsApp 2-way & LINE).
 * Zero `server-only` imports so client components, server actions, and unit tests share one contract.
 */

export type InboxChannelTab = "gmail" | "whatsapp" | "line";
export type ChatInboxChannel = "whatsapp" | "line";
export type AccountChatPlatform = "WHATSAPP_COEX" | "LINE_GROUP" | "LINE_1TO1_STAFF";

export interface AccountChatQuotedReplyDTO {
  externalMessageId: string;
  senderDisplayName: string;
  messageType: "TEXT" | "IMAGE" | "AUDIO" | "FILE" | "STICKER" | "OTHER";
  textContent: string | null;
}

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
  hasMedia?: boolean;
  mediaFilename?: string | null;
  replyTo?: AccountChatQuotedReplyDTO | null;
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
  hasMoreOlder?: boolean;
  totalMessagesCount?: number;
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

const ACTIONABLE_MEDIA_TYPES = new Set(["IMAGE", "FILE", "AUDIO", "VIDEO", "DOCUMENT"]);

const COMMERCIAL_OR_ACTION_KEYWORDS_RE =
  /\b(?:price|pricing|quote|quotation|moq|invoice|proforma|pi|po|order|deposit|payment|pay|paid|transfer|transferred|wire|swift|bank|ship|shipping|shipment|container|loading|eta|etd|sample|samples|formula|catalog|catalogue|brochure|certificate|coa|msds|fda|halal|gmp|distributor|agency|stock|ready|schedule|confirm|update|check|send|share|attach|attached|call|meeting|zoom|when|how\s+much|how\s+many|could\s+you|can\s+you|please\s+(?:send|check|advise|confirm|share|let|quote|update|call)|let\s+me\s+know|need|want|interested|problem|issue|delay|urgent|asap)\b|ราคา|ใบเสนอราคา|สั่ง|ออเดอร์|ส่ง|โอน|มัดจำ|ชำระ|จ่าย|ตัวอย่าง|สูตร|ตู้|เรือ|เมื่อไหร่|เมื่อไร|เท่าไหร่|กี่|ขอ(?:ราคา|ใบ|ข้อมูล|รายละเอียด|ตัวอย่าง|แค็ตตาล็อก|แคตตาล็อก|สเปก|สอบถาม|เช็ค|เช็ก|เพิ่ม|ลด|ปรับ|เปลี่ยน|ทราบ|ความคืบหน้า|ไฟล์|เอกสาร|ติดต่อ|นัด|ลิงก์|เบอร์)|ช่วย(?:ส่ง|เช็ค|เช็ก|ดู|ตรวจสอบ|แจ้ง|ทำ|ปรับ|เสนอ|ออก|คิด|ตาม|ติดต่อ|ส่งต่อ)|ยังไง|อย่างไร|ได้มั้ย|ได้ไหม|เช็ค|เช็ก|ตรวจสอบ|ยืนยัน|ปัญหา|ด่วน/i;

const COURTESY_EN_STANDALONE_RE =
  /^(?:(?:oh|ah|hi|hello|hey|dear|sir|madam|bro|brother|my\s+friend|team|all|guys)\b[\s,!-]*)*(?:(?:ok|okay|k|kk|alright|all\s+right|got\s+it|gotcha|noted|received|understood|copy\s+that|sounds\s+good|looks\s+good|great|perfect|awesome|wonderful|nice|fine|cool|will\s+do|thank\s+you|thanks|thx|tq|ty|tysm|many\s+thanks|thanks\s+a\s+lot|thank\s+you\s+(?:so|very)\s+much|much\s+appreciated|appreciate\s+(?:it|that|this|your\s+(?:help|support|time|kindness|reply|response|quick\s+response|prompt\s+reply|assistance|effort|cooperation))|really\s+appreciate(?:\s+it)?|well\s+received|noted\s+with\s+thanks|received\s+with\s+thanks|with\s+thanks|welcome|you(?:'|’)?re\s+welcome|no\s+problem|no\s+worries|my\s+pleasure|have\s+a\s+(?:great|good|nice|lovely|wonderful)\s+(?:day|week|weekend|evening|trip)|take\s+care|see\s+you(?:\s+soon)?|talk\s+(?:to\s+you\s+)?soon|best\s+regards|kind\s+regards|regards|cheers|bye|goodbye)(?:\s+(?:so\s+much|very\s+much|a\s+lot|again|for\s+(?:your\s+)?(?:help|support|the\s+update|updating|the\s+info|information|reply|response|quick\s+reply|quick\s+response|prompt\s+reply|time|kind\s+support|assistance|everything|sharing|sending|this|that)|sir|madam|team|my\s+friend|dear|everyone))*[\s,!&+./-]*)+$/i;

const COURTESY_TH_STANDALONE_RE =
  /^(?:(?:รับทราบ|ทราบ|โอเค|โอเคร|เค|เข้าใจแล้ว|ขอบคุณ|ขอบพระคุณ|ขอบใจ|ยินดี|ไม่เป็นไร|ด้วยความยินดี|เยี่ยม|ดีเลย|สุดยอด|เจอกัน|ไว้คุยกัน|ดูแลสุขภาพ|เดินทางปลอดภัย|พักผ่อน|ฝันดี|บ๊ายบาย|บาย)(?:[\s,!&+./-]*(?:ครับ|ค่ะ|คะ|จ้า|จ๊ะ|ค่า|คร้าบ|คับ|นะ|นะคะ|นะครับ|นะจ๊ะ|มาก|มากๆ|มากมาย|มากเลย|จริงๆ|สุดๆ|เลย|ด้วย|เช่นกัน|เหมือนกัน|และ|กับ|สำหรับ|ข้อมูล|รายละเอียด|การดูแล|การช่วยเหลือ|ความช่วยเหลือ|การประสานงาน|การอัปเดต|การตอบกลับ|คำตอบ|ทุกอย่าง|เอกสาร|อย่างดี|อย่างยิ่ง|ครับผม|ค่ะคุณ|คุณ[\u0E00-\u0E7F]{1,16}|พี่[\u0E00-\u0E7F]{1,16}|น้อง[\u0E00-\u0E7F]{1,16}))*[\s,!&+./-]*)+$/i;

const COURTESY_ZH_STANDALONE_RE =
  /^(?:(?:好的|收到|收到了|收到啦|明白|明白了|知道了|了解|谢谢|谢谢您|谢谢你|非常感谢|多谢|感谢|辛苦了|不客气|没事|没问题|太好了|再见|拜拜|好哒|好的呢)[，。！、\s]*)+$/;

/**
 * Zero-token courtesy / closing-message detector for WhatsApp & LINE alerts.
 * Returns true ONLY when a customer's message is purely an acknowledgment, emoji/sticker,
 * or polite thank-you note with zero questions, zero attachments, and zero action/commercial intent.
 * Conservative by design: any question mark, digit, media attachment, long paragraph (>160 chars),
 * or commercial/action keyword returns false so Sales never misses a genuine customer request.
 */
export function isCourtesyOnlyMessage(
  text: string | null | undefined,
  messageType?: string | null
): boolean {
  const normalizedType = (messageType || "TEXT").toUpperCase();
  if (ACTIONABLE_MEDIA_TYPES.has(normalizedType)) return false;

  const raw = (text || "").trim();
  if (!raw) {
    return normalizedType === "STICKER";
  }

  // Long messages may carry nuanced context; never silently suppress them with heuristics
  if (raw.length > 160) return false;
  // Any question or number (price, qty, date, phone) always requires attention
  if (/[?？\d$฿€£%]/.test(raw)) return false;
  if (COMMERCIAL_OR_ACTION_KEYWORDS_RE.test(raw)) return false;

  // Strip emojis, pictographs, and decorative punctuation to inspect semantic words
  const stripped = raw
    .replace(/[\p{Extended_Pictographic}\p{Emoji_Presentation}\uFE0F\u200D]/gu, " ")
    .replace(/[!.,~^*_()"'“”‘’`\-–—:;\\/]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  // Pure emoji / reaction message (e.g. "👍", "🙏❤️")
  if (!stripped) return true;

  if (COURTESY_EN_STANDALONE_RE.test(stripped)) return true;
  if (COURTESY_TH_STANDALONE_RE.test(stripped)) return true;
  if (COURTESY_ZH_STANDALONE_RE.test(stripped)) return true;

  return false;
}

/**
 * Returns true strictly when the customer sent the latest actionable message in the thread
 * and staff has not yet replied after it. Courtesy-only closings (e.g. "ขอบคุณครับ", "Thank you", "👍")
 * do not trigger a false "Needs Reply" badge when messages are supplied.
 */
export function hasUnansweredCustomerMessage(thread: {
  lastCustomerMessageAt: string | null;
  lastStaffMessageAt: string | null;
  messages?: Array<{
    senderType: string;
    occurredAt: string;
    textContent?: string | null;
    messageType?: string | null;
  }>;
}): boolean {
  const custMs = thread.lastCustomerMessageAt ? Date.parse(thread.lastCustomerMessageAt) : 0;
  if (!Number.isFinite(custMs) || custMs <= 0) return false;
  const staffMs = thread.lastStaffMessageAt ? Date.parse(thread.lastStaffMessageAt) : 0;
  const hasNewerTimestamp = !Number.isFinite(staffMs) || staffMs <= 0 || custMs > staffMs;
  if (!hasNewerTimestamp) return false;

  if (Array.isArray(thread.messages) && thread.messages.length > 0) {
    const newerCustomerMsgs = thread.messages.filter((m) => {
      if (m.senderType !== "CUSTOMER") return false;
      const msgMs = Date.parse(m.occurredAt);
      return Number.isFinite(msgMs) && msgMs > (Number.isFinite(staffMs) ? staffMs : 0);
    });
    if (newerCustomerMsgs.length > 0) {
      return newerCustomerMsgs.some(
        (m) => !isCourtesyOnlyMessage(m.textContent, m.messageType)
      );
    }
  }

  return true;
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

export const WA_MEDIA_REF_PREFIX = "wa-media:";

export function encodeWhatsAppMediaRef(mediaId: string | null | undefined): string | null {
  const clean = (mediaId || "").trim();
  return clean ? `${WA_MEDIA_REF_PREFIX}${clean}` : null;
}

export function extractWhatsAppMediaId(mediaUrl: string | null | undefined): string | null {
  const clean = (mediaUrl || "").trim();
  if (!clean.startsWith(WA_MEDIA_REF_PREFIX)) return null;
  const id = clean.slice(WA_MEDIA_REF_PREFIX.length).trim();
  return id || null;
}

export function extractChatMediaFilename(
  textContent: string | null | undefined,
  mediaMimeType: string | null | undefined,
  messageType?: string | null
): string | null {
  const match = (textContent || "").match(/^\[(?:File|ไฟล์):\s*([^\]]+)\]/i);
  if (match?.[1]?.trim()) return match[1].trim();
  const mime = (mediaMimeType || "").toLowerCase();
  if (mime.includes("pdf")) return "document.pdf";
  if (mime.includes("png")) return "image.png";
  if (mime.includes("jpeg") || mime.includes("jpg")) return "image.jpg";
  if (mime.includes("webp")) return "image.webp";
  if (mime.includes("ogg") || mime.includes("mpeg") || mime.includes("audio")) return "voice-note.ogg";
  if (messageType === "FILE") return "attachment";
  return null;
}

export interface RawChakraHistoryMessage {
  id?: string | null;
  externalId?: string | null;
  direction?: string | null;
  dataType?: string | null;
  text?: string | null;
  transcript?: string | null;
  inReplyTo?: string | null;
  context?: {
    id?: string | null;
    message_id?: string | null;
  } | null;
  attachments?: Array<{
    externalId?: string | null;
    filename?: string | null;
    filetype?: string | null;
  }> | null;
  body?: {
    id?: string | null;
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
  mediaUrl: string | null;
  mediaMimeType: string | null;
  replyToExternalMessageId: string | null;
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
  customerDisplayName: string,
  chakraIdToExternalId?: ReadonlyMap<string, string>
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
  const attach0 = Array.isArray(msg.attachments) ? msg.attachments[0] : null;
  const filename =
    (msg.body?.filename || "").trim() ||
    (attach0?.filename
      ? attach0.filetype && !attach0.filename.toLowerCase().endsWith(`.${attach0.filetype.toLowerCase()}`)
        ? `${attach0.filename}.${attach0.filetype}`
        : attach0.filename
      : "");
  const mediaMimeType = (msg.body?.mime_type || msg.body?.mimeType || "").trim() || null;
  const rawMediaId = (msg.body?.id || attach0?.externalId || "").trim() || null;
  const mediaUrl = encodeWhatsAppMediaRef(rawMediaId);

  const rawInReplyTo = (msg.inReplyTo || "").trim();
  const resolvedInReplyTo = rawInReplyTo
    ? chakraIdToExternalId?.get(rawInReplyTo) ??
      (rawInReplyTo.startsWith("wamid.") ? rawInReplyTo : `chakra:${rawInReplyTo}`)
    : null;
  const replyToExternalMessageId =
    (msg.context?.id || msg.context?.message_id || "").trim() || resolvedInReplyTo || null;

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
    mediaUrl,
    mediaMimeType,
    replyToExternalMessageId,
    occurredAt: parseChakraTimestampMs(msg.timestamp, msg.createdAt),
  };
}
