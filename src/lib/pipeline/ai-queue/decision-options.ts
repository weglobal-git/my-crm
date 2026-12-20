import {
  addBusinessDays,
  formatBangkokDueDateShort,
  formatDateToDateKey,
  toBangkokDateParts,
} from "@/lib/business-days";
import type { ProductionFlowSignalDTO } from "./production-flow-signals";

export type AiDecisionActionKind =
  | "SET_DUE_DATE"
  | "REPLY_WHATSAPP"
  | "REPLY_GMAIL"
  | "LOG_UPDATE"
  | "OPEN_PROGRESS";

export interface AiDueDatePresetDTO {
  label: string;
  dateIso: string; // YYYY-MM-DD (Asia/Bangkok)
  displayShort: string; // e.g. "21 Dec"
}

export interface AiDecisionOptionDTO {
  id: string;
  kind: AiDecisionActionKind;
  label: string;
  recommended: boolean;
  /** Short transparent evidence shown directly beside the choice (e.g. "2d ago" or real Gmail subject) */
  evidenceHint?: string | null;
  /** Subtle caution if channel is shared across multiple open deals of this Account */
  sharedWarning?: string | null;
  /** Pre-filled concise reason for SET_DUE_DATE or starter prompt for LOG_UPDATE */
  defaultReason?: string | null;
  /** Holiday- and leave-aware working-day presets for SET_DUE_DATE */
  dueDatePresets?: AiDueDatePresetDTO[];
  /** Real Gmail thread metadata when kind === 'REPLY_GMAIL' */
  gmailContext?: {
    to: string | null;
    subject: string | null;
    threadId: string | null;
    mailboxSlot: "primary" | "secondary";
  };
  /** Optional production-grounded directive injected when drafting a WhatsApp/Gmail customer update */
  draftPromptHint?: string | null;
}

export interface ChannelRecencySignal {
  lastMessageAt: string | null;
  lastCustomerMessageAt: string | null;
  isUnanswered: boolean;
  isPinnedToDeal: boolean;
  latestTextSnippet?: string | null;
}

export interface GmailRecencySignal {
  latestDateIso: string | null;
  latestSubject: string | null;
  isUnanswered: boolean;
  customerEmail: string | null;
  threadId: string | null;
  mailboxSlot: "primary" | "secondary";
}

const MS_PER_HOUR = 3_600_000;
const MS_PER_DAY = 86_400_000;
const MAX_UNREPLIED_FRESH_DAYS = 30;
const MAX_ACTIVE_CHANNEL_DAYS = 120;

export function formatRelativeAgeShort(iso: string | null | undefined, now: Date): string | null {
  if (!iso) return null;
  const ms = new Date(iso).getTime();
  if (!Number.isFinite(ms)) return null;
  const diffMs = Math.max(0, now.getTime() - ms);
  const hours = Math.floor(diffMs / MS_PER_HOUR);
  if (hours < 1) return "just now";
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(diffMs / MS_PER_DAY);
  if (days < 30) return `${days}d ago`;
  const months = Math.floor(days / 30);
  return `${months}mo ago`;
}

const GENERIC_TOPIC_TOKENS = new Set([
  "order",
  "oem",
  "odm",
  "re",
  "fw",
  "fwd",
  "follow",
  "up",
  "the",
  "and",
  "for",
  "with",
  "cream",
  "lotion",
  "serum",
  "oil",
  "gel",
  "soap",
  "shampoo",
  "mask",
  "salt",
  "spa",
  "sample",
  "quotation",
  "quote",
  "invoice",
  "pi",
  "po",
  "price",
  "container",
  "product",
  "products",
  "new",
  "design",
]);

function normalizeMatchTokens(text: string): string[] {
  return (text || "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, " ")
    .split(/\s+/)
    .filter((tok) => tok.length >= 2 && !GENERIC_TOPIC_TOKENS.has(tok));
}

export function doesTextMatchDealTopic(
  candidateText: string | null | undefined,
  dealTopic: string,
  cachedHeadline?: string | null
): boolean {
  if (!candidateText || !candidateText.trim()) return false;
  const hay = candidateText.toLowerCase();
  const distinctiveTopicTokens = normalizeMatchTokens(dealTopic);
  if (distinctiveTopicTokens.some((tok) => hay.includes(tok))) return true;
  if (cachedHeadline) {
    const headlineTokens = normalizeMatchTokens(cachedHeadline).slice(0, 8);
    let hits = 0;
    for (const tok of headlineTokens) {
      if (hay.includes(tok)) hits += 1;
    }
    if (hits >= 2) return true;
  }
  return false;
}

function formatReadableShortDate(dt: Date): string {
  const raw = formatBangkokDueDateShort(dt, { includeYear: false, padDay: false });
  return raw.replace(/^(\d+)([A-Za-z]+)$/, "$1 $2");
}

/**
 * Computes holiday- and personal-leave-aware working-day Due Date presets via `addBusinessDays`.
 * Never lands on Sunday, company_day_offs, or the deal owner's recorded leave days.
 */
export function buildWorkingDayDueDatePresets(
  now: Date,
  offDayKeys: ReadonlySet<string>
): AiDueDatePresetDTO[] {
  const holidaySet = new Set(offDayKeys);
  const next1 = addBusinessDays(now, 1, holidaySet);
  const plus3 = addBusinessDays(now, 3, holidaySet);
  const plus5 = addBusinessDays(now, 5, holidaySet);

  const mk = (labelPrefix: string, dt: Date): AiDueDatePresetDTO => {
    const displayShort = formatReadableShortDate(dt);
    return {
      label: `${labelPrefix} (${displayShort})`,
      dateIso: formatDateToDateKey(dt),
      displayShort,
    };
  };

  return [mk("Next workday", next1), mk("+3 workdays", plus3), mk("+5 workdays", plus5)];
}

/**
 * Builds a 10-day Bangkok weekday lookup table for AI prompts so relative phrases like
 * "วันจันทร์" / "next Monday" / "วันพุธ" resolve to exact non-holiday YYYY-MM-DD dates.
 */
export function buildUpcomingBangkokCalendarHint(
  now: Date,
  companyHolidays: ReadonlyArray<string> = []
): string {
  const holidaySet = new Set(companyHolidays);
  const thaiDays = ["อาทิตย์", "จันทร์", "อังคาร", "พุธ", "พฤหัสบดี", "ศุกร์", "เสาร์"];
  const engDays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const lines: string[] = [];

  for (let offset = 0; offset <= 10; offset += 1) {
    const dt = new Date(now.getTime() + offset * MS_PER_DAY);
    const parts = toBangkokDateParts(dt);
    const iso = formatDateToDateKey(dt);
    const isSunday = parts.day === 0;
    const isHoliday = holidaySet.has(iso);
    const tag =
      offset === 0
        ? " (วันนี้)"
        : isSunday
        ? " (วันอาทิตย์ - วันหยุด)"
        : isHoliday
        ? " (วันหยุดบริษัท)"
        : "";
    lines.push(`- ${thaiDays[parts.day]}/${engDays[parts.day]} ${iso}${tag}`);
  }
  return lines.join("\n");
}

function buildDefaultDueReason(
  topic: string,
  cachedClosingNote: string | null | undefined,
  cachedHeadline: string | null | undefined
): string {
  const raw = (cachedClosingNote || cachedHeadline || "").trim();
  if (raw.length >= 12) return raw.slice(0, 140);
  return `Follow up on ${topic}`;
}

function extractSummaryThaiPhoneHint(text: string | null | undefined): string | null {
  const match = (text || "").match(/\b0\d[\d-]{7,11}\b/);
  return match ? match[0].trim() : null;
}

function inferSalesActionVerb(contextBlob: string): "PAYMENT" | "SAMPLE_QUOTE" | "GENERAL" {
  if (/(?:มัดจำ|โอนเงิน|ชำระเงิน|invoice|deposit|payment|จ่ายเงิน)/i.test(contextBlob)) {
    return "PAYMENT";
  }
  if (/(?:ตัวอย่าง|สูตร|กลิ่น|ใบเสนอราคา|ราคา|sample|formula|quotation|moq)/i.test(contextBlob)) {
    return "SAMPLE_QUOTE";
  }
  return "GENERAL";
}

function isExplicitlyWaitingForFutureDate(contextBlob: string): boolean {
  return /(?:ใกล้กำหนด\s*due|hold\s*ไว้ก่อน|hold\s*project|เลื่อนผลิต|รอโหลด\s*\d|รอประกาศผล|รอผลสัมภาษณ์)/i.test(
    contextBlob
  );
}

/**
 * Sales-First 3-Layer Deterministic Decision Ranking Engine (0 AI tokens on open):
 *  - Pushing revenue forward ALWAYS outranks postponing Due Dates:
 *      1. Unreplied customer message (WhatsApp / Gmail) -> 100
 *      2. Active matched customer channel (Follow up payment/quote on WhatsApp or Gmail) -> 92
 *      3. Concrete Phone Call when a phone number is present -> 84
 *      4. Shared multi-deal WhatsApp/Gmail channel -> 78 (with transparent shared warning)
 *      5. Log concrete progress / internal follow-up -> 74
 *      6. Reschedule Due Date -> 48 (ONLY rises to 80 if card is explicitly on Hold / waiting for a future date)
 *  - Up-to-date ("WATCHING") cards do NOT get a pushy Recommended badge.
 */
export function buildDealDecisionOptions(params: {
  dealTopic: string;
  cachedClosingNote: string | null;
  cachedHeadline: string | null;
  lastActivityAt: string | null;
  siblingOpenDealCount: number;
  whatsapp: ChannelRecencySignal | null;
  gmail: GmailRecencySignal | null;
  companyPhone?: string | null;
  productionFlow?: ProductionFlowSignalDTO | null;
  isWatchingOnly?: boolean;
  companyHolidays: ReadonlyArray<string>;
  ownerLeaveDates: ReadonlyArray<string>;
  now?: Date;
}): AiDecisionOptionDTO[] {
  const now = params.now ?? new Date();
  const nowMs = now.getTime();
  const lastActivityMs = params.lastActivityAt ? new Date(params.lastActivityAt).getTime() : 0;
  const offDayKeys = new Set([...params.companyHolidays, ...params.ownerLeaveDates]);
  const dueDatePresets = buildWorkingDayDueDatePresets(now, offDayKeys);
  const defaultReason = buildDefaultDueReason(
    params.dealTopic,
    params.cachedClosingNote,
    params.cachedHeadline
  );

  const contextBlob = `${params.dealTopic} ${params.cachedClosingNote || ""} ${params.cachedHeadline || ""}`;
  const salesIntent = inferSalesActionVerb(contextBlob);
  const summaryPhoneHint = extractSummaryThaiPhoneHint(
    `${params.cachedClosingNote || ""} ${params.cachedHeadline || ""}`
  );
  const waitingOnFutureSchedule = isExplicitlyWaitingForFutureDate(contextBlob);

  const isMultiDealAccount = params.siblingOpenDealCount >= 2;
  const prod = params.productionFlow ?? null;
  const prodNotifyReady =
    prod?.actionTrigger === "NOTIFY_CUSTOMER_READY_DATE" ||
    prod?.actionTrigger === "NOTIFY_CUSTOMER_RESCHEDULED";
  const prodFactoryDelay = prod?.actionTrigger === "NOTIFY_CUSTOMER_FACTORY_DELAY";
  const prodBlockedByOps = Boolean(prod?.blockedByInternalOps);
  const candidates: Array<{ score: number; option: AiDecisionOptionDTO }> = [];

  const buildProdPromptHint = (isEmail: boolean): string | null => {
    if (!prod) return null;
    const channelNote = isEmail
      ? "Write a clear, natural human B2B Gmail email (no robotic AI phrasing, no em dashes, never sign as Export Team)"
      : "Write a SHORT, natural WhatsApp chat message (2-3 casual polite sentences max, NEVER email format: NO Dear Mr., NO Good day!, NO Best regards, NO Export Team)";
    if (prod.actionTrigger === "NOTIFY_CUSTOMER_READY_DATE") {
      return `Production Flow confirms Factory ready date (${prod.detailHint || prod.confirmedReadyDateIso || "confirmed"}). ${channelNote} notifying the customer of this confirmed ready schedule and asking to confirm their loading/shipping plan. Include literal Thai translation in draftTextTh${isEmail ? " and emailSubjectTh" : ""} if written in English.`;
    }
    if (prod.actionTrigger === "NOTIFY_CUSTOMER_RESCHEDULED") {
      return `Production Flow updated the customer postponement round (${prod.detailHint || "updated schedule"}). ${channelNote} confirming this updated production/loading schedule clearly with the customer. Include literal Thai translation in draftTextTh${isEmail ? " and emailSubjectTh" : ""} if written in English.`;
    }
    if (prod.actionTrigger === "NOTIFY_CUSTOMER_FACTORY_DELAY") {
      return `Production Flow shows a Factory pending material / delay status (${prod.detailHint || prod.pendingReason || "revised ETA"}). ${channelNote} politely updating the customer on the latest estimated ready date and assuring them we are following up closely. Include literal Thai translation in draftTextTh${isEmail ? " and emailSubjectTh" : ""} if written in English.`;
    }
    return null;
  };

  // 1. Evaluate WhatsApp (ONLY if real conversation history exists within 120 days)
  if (params.whatsapp?.lastMessageAt) {
    const waMs = new Date(params.whatsapp.lastMessageAt).getTime();
    const ageDays = Number.isFinite(waMs) ? (nowMs - waMs) / MS_PER_DAY : 999;
    if (ageDays <= MAX_ACTIVE_CHANNEL_DAYS) {
      const custMs = params.whatsapp.lastCustomerMessageAt
        ? new Date(params.whatsapp.lastCustomerMessageAt).getTime()
        : waMs;
      const isFresherThanActivity = custMs > lastActivityMs;
      const topicMatched =
        params.whatsapp.isPinnedToDeal ||
        !isMultiDealAccount ||
        doesTextMatchDealTopic(
          params.whatsapp.latestTextSnippet,
          params.dealTopic,
          params.cachedHeadline
        );
      const ageLabel = formatRelativeAgeShort(params.whatsapp.lastMessageAt, now);

      let score = 68;
      if (prodNotifyReady && topicMatched) {
        score = 102;
      } else if (
        params.whatsapp.isUnanswered &&
        ageDays <= MAX_UNREPLIED_FRESH_DAYS &&
        isFresherThanActivity &&
        topicMatched
      ) {
        score = 100;
      } else if (prodFactoryDelay && topicMatched) {
        score = 82;
      } else if (prodBlockedByOps) {
        // Anti-nag guard: order is sitting in Warehouse/Factory queue — do not push Sale to nag customer
        score = 50;
      } else if (topicMatched && ageDays <= 30) {
        score = 92;
      } else if (!topicMatched && ageDays <= 30) {
        score = 78;
      }

      const waLabel = prod?.actionTrigger === "NOTIFY_CUSTOMER_READY_DATE"
        ? "Notify ready date on WhatsApp"
        : prod?.actionTrigger === "NOTIFY_CUSTOMER_RESCHEDULED"
        ? "Confirm new schedule on WhatsApp"
        : prodFactoryDelay && !params.whatsapp.isUnanswered
        ? "Update customer on delay (WhatsApp)"
        : params.whatsapp.isUnanswered
        ? "Reply on WhatsApp"
        : salesIntent === "PAYMENT"
        ? "Follow up payment on WhatsApp"
        : salesIntent === "SAMPLE_QUOTE"
        ? "Follow up quote / specs on WhatsApp"
        : "Follow up on WhatsApp";

      const waEvidence =
        (prodNotifyReady || prodFactoryDelay) && prod?.detailHint
          ? [prod.detailHint, ageLabel ? `last chat ${ageLabel}` : null].filter(Boolean).join(" · ")
          : ageLabel
          ? `last chat ${ageLabel}`
          : null;

      candidates.push({
        score,
        option: {
          id: "reply-whatsapp",
          kind: "REPLY_WHATSAPP",
          label: waLabel,
          recommended: false,
          evidenceHint: waEvidence,
          sharedWarning:
            !params.whatsapp.isPinnedToDeal && isMultiDealAccount
              ? `Shared WhatsApp across ${params.siblingOpenDealCount} open deals`
              : null,
          draftPromptHint:
            prodNotifyReady || (prodFactoryDelay && !params.whatsapp.isUnanswered)
              ? buildProdPromptHint(false)
              : null,
        },
      });
    }
  }

  // 2. Evaluate Gmail (ONLY if real email history exists within 120 days)
  if (params.gmail?.latestDateIso) {
    const gmMs = new Date(params.gmail.latestDateIso).getTime();
    const ageDays = Number.isFinite(gmMs) ? (nowMs - gmMs) / MS_PER_DAY : 999;
    if (ageDays <= MAX_ACTIVE_CHANNEL_DAYS) {
      const isFresherThanActivity = gmMs > lastActivityMs;
      const topicMatched =
        !isMultiDealAccount ||
        doesTextMatchDealTopic(
          params.gmail.latestSubject,
          params.dealTopic,
          params.cachedHeadline
        );
      const ageLabel = formatRelativeAgeShort(params.gmail.latestDateIso, now);
      const shortSubject = params.gmail.latestSubject
        ? params.gmail.latestSubject.trim().slice(0, 46)
        : null;

      let score = 65;
      if (prodNotifyReady && topicMatched) {
        score = 101;
      } else if (
        params.gmail.isUnanswered &&
        ageDays <= MAX_UNREPLIED_FRESH_DAYS &&
        isFresherThanActivity &&
        topicMatched
      ) {
        score = 98;
      } else if (prodFactoryDelay && topicMatched) {
        score = 80;
      } else if (prodBlockedByOps) {
        score = 48;
      } else if (topicMatched && ageDays <= 45) {
        score = 90;
      } else if (topicMatched) {
        score = 82;
      } else {
        score = 42; // Unrelated multi-deal email stays below action/due date
      }

      const gmailLabel = prod?.actionTrigger === "NOTIFY_CUSTOMER_READY_DATE"
        ? "Notify ready date via Gmail"
        : prod?.actionTrigger === "NOTIFY_CUSTOMER_RESCHEDULED"
        ? "Confirm new schedule via Gmail"
        : prodFactoryDelay && !params.gmail.isUnanswered
        ? "Update customer on delay (Gmail)"
        : params.gmail.isUnanswered
        ? "Reply via Gmail"
        : salesIntent === "PAYMENT"
        ? "Follow up payment via Gmail"
        : salesIntent === "SAMPLE_QUOTE"
        ? "Follow up quote / specs via Gmail"
        : "Draft / Follow up via Gmail";

      const gmailEvidence =
        (prodNotifyReady || prodFactoryDelay) && prod?.detailHint
          ? [prod.detailHint, ageLabel].filter(Boolean).join(" · ")
          : [shortSubject ? `"${shortSubject}"` : null, ageLabel].filter(Boolean).join(" · ");

      candidates.push({
        score,
        option: {
          id: "reply-gmail",
          kind: "REPLY_GMAIL",
          label: gmailLabel,
          recommended: false,
          evidenceHint: gmailEvidence,
          sharedWarning:
            isMultiDealAccount && !topicMatched
              ? `Account email may belong to another deal (${params.siblingOpenDealCount} open)`
              : null,
          gmailContext: {
            to: params.gmail.customerEmail,
            subject: params.gmail.latestSubject,
            threadId: params.gmail.threadId,
            mailboxSlot: params.gmail.mailboxSlot,
          },
          draftPromptHint:
            prodNotifyReady || (prodFactoryDelay && !params.gmail.isUnanswered)
              ? buildProdPromptHint(true)
              : null,
        },
      });
    }
  }

  // 2.5 Production Flow Closed-Loop Shortcut (Sale <-> Warehouse <-> Factory)
  if (prod?.actionTrigger) {
    const isStartOrPostpone =
      prod.actionTrigger === "SALE_OPEN_RESERVE_BOOKING" ||
      prod.actionTrigger === "CUSTOMER_POSTPONE_SIGNAL";
    const prodScore = isStartOrPostpone
      ? 94
      : prodBlockedByOps
      ? 88
      : prodNotifyReady
      ? 76
      : 70;
    const prodLabel =
      prod.actionTrigger === "SALE_OPEN_RESERVE_BOOKING"
        ? prod.hasActiveFlow
          ? "Complete Reserve Booking (Production Flow)"
          : "Start Production Flow (Reserve Booking)"
        : prod.actionTrigger === "CUSTOMER_POSTPONE_SIGNAL"
        ? "Update schedule in Production Flow"
        : prodNotifyReady
        ? "Confirm loading date in Production Flow"
        : prod.waitingOn === "WAREHOUSE"
        ? "Check Warehouse plan (Production Flow)"
        : "Check Factory status (Production Flow)";

    candidates.push({
      score: prodScore,
      option: {
        id: "open-progress",
        kind: "OPEN_PROGRESS",
        label: prodLabel,
        recommended: false,
        evidenceHint: prod.detailHint || prod.statusLabel,
      },
    });
  }

  // 3. Direct Activity Update (core daily CRM action after LINE, offline call, or internal work)
  const hasRealChannel = candidates.some(
    (c) => c.option.kind === "REPLY_WHATSAPP" || c.option.kind === "REPLY_GMAIL"
  );
  const logHint = summaryPhoneHint
    ? `Post update directly to this card · ${summaryPhoneHint}`
    : "Post update directly to this card";
  const logScore = !hasRealChannel && !prod?.actionTrigger ? 84 : 62;

  candidates.push({
    score: logScore,
    option: {
      id: "log-update",
      kind: "LOG_UPDATE",
      label: "Update Activity",
      recommended: false,
      evidenceHint: logHint,
    },
  });

  // 4. Reschedule / Set Due Date (secondary by default — NEVER pushes procrastination over closing!)
  const dueScore = waitingOnFutureSchedule && !hasRealChannel ? 80 : 48;
  candidates.push({
    score: dueScore,
    option: {
      id: "set-due-date",
      kind: "SET_DUE_DATE",
      label: "Set / reschedule Due Date",
      recommended: false,
      evidenceHint: dueDatePresets[0] ? `next workday ${dueDatePresets[0].displayShort}` : null,
      defaultReason,
      dueDatePresets,
    },
  });

  // Sort highest priority first, cap to max 3 structured options (+ UI renders #4 "Other...")
  return candidates
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
    .map((entry, idx) => ({
      ...entry.option,
      recommended: !params.isWatchingOnly && idx === 0,
    }));
}
