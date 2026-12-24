/**
 * Pure B2B Export Outbound Playbook Engine (`src/lib/plan/core/outreach-playbook.ts`).
 *
 * Zero `server-only` imports so client components, API routes, and unit tests
 * share one authoritative contract for:
 * - Delivery bounce detection & recipient extraction
 * - 5-step multi-touch follow-up sequence calculation (Sample -> Hero SKU -> Referral -> Break-up)
 * - 3-line Role-Inbox referral drafts (EN + TH)
 * - LinkedIn & WhatsApp omnichannel quick-touch drafts
 * - Bot/scanner filtering & payload codecs for Tracked Catalog Links and optional Open Pixel
 */

import { humanizeOutreachText } from "./pitch-humanizer";
import { isGeneralInboxEmail } from "./pitch-blocks";
import { shortenCompanyNameForProse } from "./pitch-builder";
import { extractEmailAddress, type GmailHistoryMessageDto } from "./tracking-types";

// ============================================================================
// 1. Delivery Bounce Detection (Separate from OOO / Newsletter Noise)
// ============================================================================

const BOUNCE_SENDER_RE =
  /^(?:mailer-daemon|postmaster|mail-daemon|bounce|bounces|returnedmail)@/i;

const BOUNCE_SUBJECT_RE =
  /\b(?:delivery status notification\s*\(?(?:failure|delay)?\)?|undeliverable|mail delivery (?:failed|subsystem)|returned mail|failure notice|address not found|delivery failure|message not delivered|permanent error)\b/i;

const BOUNCE_BODY_RE =
  /\b(?:address not found|user unknown|no such user|mailbox (?:unavailable|not found|full)|does not exist|550[\s-]5\.1\.1|550\s+requested action not taken|recipient address rejected|message wasn't delivered|delivery has failed|your message couldn't be delivered|permanent fatal errors)\b/i;

export function isDeliveryBounceEmail(params: {
  from?: string | null;
  subject?: string | null;
  snippet?: string | null;
}): boolean {
  const fromEmail = extractEmailAddress(params.from) || "";
  const subject = (params.subject || "").trim();
  const snippet = (params.snippet || "").trim();

  if (fromEmail && BOUNCE_SENDER_RE.test(fromEmail)) {
    if (!subject && !snippet) return true;
    // Exclude purely informational delivery receipts unless failure keywords match
    if (/\b(?:relayed|expanded|delivered)\b/i.test(subject) && !BOUNCE_BODY_RE.test(snippet)) {
      return false;
    }
    return true;
  }

  if (subject && BOUNCE_SUBJECT_RE.test(subject)) {
    return true;
  }

  if (snippet && BOUNCE_BODY_RE.test(snippet)) {
    return true;
  }

  return false;
}

/**
 * Extracts the failed recipient address from a bounce snippet/subject/body,
 * skipping our own sender address and mailer-daemon addresses.
 */
export function extractBouncedEmailAddress(params: {
  subject?: string | null;
  snippet?: string | null;
  bodyText?: string | null;
  myEmail?: string | null;
}): string | null {
  const myClean = extractEmailAddress(params.myEmail);
  const haystack = [params.snippet || "", params.bodyText || "", params.subject || ""].join(" ");
  const matches = haystack.match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi);
  if (!matches) return null;

  for (const raw of matches) {
    const clean = raw.trim().toLowerCase();
    if (!clean) continue;
    if (clean === myClean) continue;
    if (BOUNCE_SENDER_RE.test(clean)) continue;
    if (clean.endsWith("@googlemail.com") || clean.endsWith("@mailer-daemon")) continue;
    if (clean.endsWith("@carebeau-enjoy.com")) continue;
    return clean;
  }
  return null;
}

// ============================================================================
// 2. Multi-Touch Follow-Up Sequence Engine (Touch #1 -> #5)
// ============================================================================

type OutreachSequenceStepCode =
  | "FIRST_TOUCH"
  | "ROLE_REFERRAL"
  | "SAMPLE_PROOF"
  | "HERO_SKU_ANGLE"
  | "REFERRAL_CHECK"
  | "BREAKUP";

export interface OutreachSequenceStepDef {
  stepNumber: 1 | 2 | 3 | 4 | 5;
  code: OutreachSequenceStepCode;
  label: string;
  shortLabel: string;
  waitDaysAfterPrev: number;
  nextFollowUpDays: number;
  aiGoalEn: string;
  strategyTh: string;
}

export const OUTREACH_SEQUENCE_STEPS: readonly OutreachSequenceStepDef[] = [
  {
    stepNumber: 1,
    code: "FIRST_TOUCH",
    label: "Step 1: Short Intro",
    shortLabel: "Step 1 · Intro",
    waitDaysAfterPrev: 0,
    nextFollowUpDays: 4,
    aiGoalEn:
      "Write a crisp cold first-touch email under 75 words with ONE soft interest-based CTA (ask if you can send a short list of top-selling Carebeau items and factory MOQs). No price numbers, no attachments, no multiple CTAs.",
    strategyTh: "ส่งอีเมลแรกสั้นกระชับไม่เกิน 75 คำ พร้อม Soft CTA เดียว เพื่อเปิดบทสนทนาแรก",
  },
  {
    stepNumber: 2,
    code: "SAMPLE_PROOF",
    label: "Step 2: Free Samples & FDA Docs",
    shortLabel: "Step 2 · Samples",
    waitDaysAfterPrev: 4,
    nextFollowUpDays: 5,
    aiGoalEn:
      "Write a very short (35-55 words) Thread Reply follow-up focusing ONLY on removing risk: mention that SB Interlab prepares full local cosmetic registration docs and is happy to ship a free Carebeau sample box for their team to test. Do NOT repeat the full pitch and do NOT write 'just following up'.",
    strategyTh: "Follow-up #2 เน้นลดความเสี่ยง: แจ้งเตรียมเอกสารจดแจ้งให้ครบ + เสนอส่ง Sample Box ฟรีให้ทีมลองเทสต์",
  },
  {
    stepNumber: 3,
    code: "HERO_SKU_ANGLE",
    label: "Step 3: Hero SKU & Market Fit",
    shortLabel: "Step 3 · Hero SKU",
    waitDaysAfterPrev: 5,
    nextFollowUpDays: 5,
    aiGoalEn:
      "Write a short (45-65 words) Thread Reply follow-up from a product/market angle: highlight 2 specific non-competing Carebeau hero items (such as Spa Salt Scrub and Body Massage Oil or Goat Milk Shower Cream) that perform well in ASEAN modern trade with Form D duty support. End with one easy question.",
    strategyTh: "Follow-up #3 เปลี่ยนมุมเป็นสินค้า Hero SKU ที่ขายดีในอาเซียนและไม่ชนแบรนด์เดิมของลูกค้า",
  },
  {
    stepNumber: 4,
    code: "REFERRAL_CHECK",
    label: "Step 4: Quick Routing Check",
    shortLabel: "Step 4 · Routing",
    waitDaysAfterPrev: 5,
    nextFollowUpDays: 7,
    aiGoalEn:
      "Write an ultra-short 2-sentence (25-40 words) Thread Reply asking politely if someone else on their team handles new skincare or body care brand sourcing and could be looped in. Keep it warm and zero-pressure.",
    strategyTh: "Follow-up #4 สั้นแค่ 2 ประโยค ถามอย่างสุภาพว่าควรติดต่อท่านอื่นในทีมที่ดูแลรับแบรนด์ใหม่แทนไหม",
  },
  {
    stepNumber: 5,
    code: "BREAKUP",
    label: "Step 5: Polite Break-up",
    shortLabel: "Step 5 · Break-up",
    waitDaysAfterPrev: 7,
    nextFollowUpDays: 0,
    aiGoalEn:
      "Write a warm, respectful 2-3 sentence (35-50 words) break-up email closing the loop: acknowledge timing may not be right for adding a Thai body care line now, say you will not keep following up, and leave the door open if they revisit new brands next quarter. Zero guilt-tripping.",
    strategyTh: "Follow-up #5 (Break-up Email) ปิดลูปอย่างสุภาพไม่กดดัน กระตุ้นให้ลูกค้าที่ยังสนใจรีบตอบกลับ",
  },
] as const;

export function getSequenceStepDef(
  stepNumber: number
): OutreachSequenceStepDef {
  const clamped = Math.max(1, Math.min(5, Math.round(stepNumber)));
  return (
    OUTREACH_SEQUENCE_STEPS.find((s) => s.stepNumber === clamped) ??
    OUTREACH_SEQUENCE_STEPS[0]
  );
}

export interface OutreachSequenceState {
  outboundTouchCount: number;
  hasCustomerReply: boolean;
  isAwaitingReply: boolean;
  daysSinceLastSent: number | null;
  recommendedStep: OutreachSequenceStepDef;
  isFollowUpDue: boolean;
}

export function computeOutreachSequenceState(params: {
  messages?: readonly Pick<
    GmailHistoryMessageDto,
    "direction" | "date" | "isAutomatedNoise"
  >[];
  lastEmailSentAt?: string | Date | null;
  lastReplyAt?: string | Date | null;
  nextFollowUpAt?: string | Date | null;
  trackingStage?: string | null;
  nowMs?: number;
}): OutreachSequenceState {
  const nowMs = params.nowMs ?? Date.now();
  const humanMsgs = (params.messages ?? []).filter((m) => !m.isAutomatedNoise);

  let outboundTouchCount = 0;
  let hasCustomerReply = false;
  let lastSentMs = 0;
  let lastReplyMs = 0;

  if (humanMsgs.length > 0) {
    const sorted = [...humanMsgs].sort(
      (a, b) => Date.parse(a.date || "") - Date.parse(b.date || "")
    );
    let consecutiveOutbound = 0;
    for (const m of sorted) {
      const ts = Date.parse(m.date || "");
      const validTs = Number.isFinite(ts) ? ts : 0;
      if (m.direction === "RECEIVED") {
        hasCustomerReply = true;
        consecutiveOutbound = 0;
        if (validTs > lastReplyMs) lastReplyMs = validTs;
      } else {
        consecutiveOutbound++;
        if (validTs > lastSentMs) lastSentMs = validTs;
      }
    }
    outboundTouchCount = consecutiveOutbound;
  } else {
    const sentMs = params.lastEmailSentAt
      ? new Date(params.lastEmailSentAt).getTime()
      : 0;
    const replyMs = params.lastReplyAt
      ? new Date(params.lastReplyAt).getTime()
      : 0;
    if (Number.isFinite(sentMs) && sentMs > 0) lastSentMs = sentMs;
    if (Number.isFinite(replyMs) && replyMs > 0) {
      lastReplyMs = replyMs;
      hasCustomerReply = true;
    }
    if (lastSentMs > 0 && lastSentMs >= lastReplyMs) {
      outboundTouchCount = 1;
    }
  }

  const isAwaitingReply =
    params.trackingStage !== "DROPPED" &&
    lastSentMs > 0 &&
    lastSentMs >= lastReplyMs;

  const daysSinceLastSent =
    lastSentMs > 0
      ? Math.max(0, Math.floor((nowMs - lastSentMs) / (24 * 60 * 60 * 1000)))
      : null;

  const nextStepNumber = !isAwaitingReply
    ? 1
    : Math.min(5, Math.max(2, outboundTouchCount + 1));
  const recommendedStep = getSequenceStepDef(nextStepNumber);

  const nextFollowUpMs = params.nextFollowUpAt
    ? new Date(params.nextFollowUpAt).getTime()
    : 0;
  const dueBySchedule =
    Number.isFinite(nextFollowUpMs) && nextFollowUpMs > 0 && nextFollowUpMs <= nowMs;
  const dueByElapsed =
    isAwaitingReply &&
    daysSinceLastSent !== null &&
    outboundTouchCount < 5 &&
    daysSinceLastSent >= recommendedStep.waitDaysAfterPrev;

  const isFollowUpDue =
    isAwaitingReply &&
    params.trackingStage !== "DROPPED" &&
    (dueBySchedule || dueByElapsed);

  return {
    outboundTouchCount,
    hasCustomerReply,
    isAwaitingReply,
    daysSinceLastSent,
    recommendedStep,
    isFollowUpDue,
  };
}

// ============================================================================
// 3. 3-Line Role-Inbox Referral Draft (EN + TH)
// ============================================================================

export function buildRoleInboxReferralDraft(params: {
  companyName: string;
  countryName?: string | null;
  retailers?: readonly string[] | null;
  senderName?: string | null;
  signatureEn?: string | null;
}): {
  subject: string;
  subjectTh: string;
  bodyEn: string;
  bodyTh: string;
} {
  const shortCompany = shortenCompanyNameForProse(params.companyName);
  const sender = (params.senderName || "Jakkaphan").trim();
  const retailerHint =
    params.retailers && params.retailers.length > 0
      ? ` for ${params.retailers.slice(0, 2).join(" and ")}`
      : params.countryName
        ? ` in ${params.countryName}`
        : "";

  const subject = `Quick question - ${shortCompany}`;
  const subjectTh = `สอบถามผู้รับผิดชอบฝ่ายคัดเลือกแบรนด์ใหม่ - ${shortCompany}`;

  const coreEn = humanizeOutreachText(
    [
      `Hi ${shortCompany} team,`,
      `I'm ${sender} at SB Interlab in Thailand (manufacturer of the Carebeau body and spa care brand).`,
      `Could you point me to the right person on your team who handles new personal care brand sourcing or business development${retailerHint}?`,
      `Thanks so much for your help.`,
    ].join("\n\n")
  );

  const bodyEn = params.signatureEn?.trim()
    ? `${coreEn}\n\n${params.signatureEn.trim()}`
    : `${coreEn}\n\nBest regards,\n${sender}\nOverseas Sales Manager\nSB Interlab Co., Ltd. | Thailand`;

  const bodyTh = [
    `สวัสดีทีมงาน ${shortCompany} ครับ`,
    `ผม${sender === "Jakkaphan" ? "จักรพันธ์" : sender} จากโรงงาน SB Interlab ประเทศไทย (ผู้ผลิตแบรนด์ Carebeau)`,
    `รบกวนช่วยแนะนำชื่อหรืออีเมลของท่านที่ดูแลการคัดเลือกแบรนด์สินค้ากลุ่ม Personal Care / Body Care ใหม่ๆ ของทีมหน่อยได้ไหมครับ`,
    `ขอบคุณมากครับ`,
  ].join("\n\n");

  return { subject, subjectTh, bodyEn, bodyTh };
}

// ============================================================================
// 4. Omnichannel Quick-Touch Builders (LinkedIn <= 280 chars & WhatsApp)
// ============================================================================

export function buildLinkedInTouchNote(params: {
  firstName?: string | null;
  companyName: string;
  senderName?: string | null;
  mode: "connect" | "dm";
}): string {
  const shortCompany = shortenCompanyNameForProse(params.companyName);
  const sender = (params.senderName || "Jakkaphan").trim();
  const greet = params.firstName?.trim() ? `Hi ${params.firstName.trim()},` : `Hi ${shortCompany} team,`;

  if (params.mode === "connect") {
    const raw = humanizeOutreachText(
      `${greet} I'm ${sender} from SB Interlab in Thailand (Carebeau body & spa care). I sent a short email to your team about bringing our line to ${shortCompany}, and I'd love to connect here too.`
    );
    return raw.length > 280 ? `${raw.slice(0, 277).trim()}...` : raw;
  }

  return humanizeOutreachText(
    `${greet} Just checking in briefly. I sent a short email about our Thai factory-direct brand Carebeau for ${shortCompany} in case it landed in a busy inbox. Happy to share our top 5 items and free samples if relevant.`
  );
}

export function buildWhatsAppFollowUpDraft(params: {
  firstName?: string | null;
  companyName: string;
  senderName?: string | null;
  catalogUrl?: string | null;
}): string {
  const shortCompany = shortenCompanyNameForProse(params.companyName);
  const sender = (params.senderName || "Jakkaphan").trim();
  const greet = params.firstName?.trim() ? `Hi ${params.firstName.trim()},` : `Hi ${shortCompany} team,`;
  const lines = [
    `${greet} this is ${sender} from SB Interlab in Thailand.`,
    `I sent an email about our Carebeau body and spa care line for ${shortCompany}, just checking in here in case it got buried in your inbox.`,
  ];
  if (params.catalogUrl?.trim()) {
    lines.push(`Here is a quick 1-page overview of our top items: ${params.catalogUrl.trim()}`);
  } else {
    lines.push(
      `Happy to send over a short list of our best-sellers, rough MOQs, or free samples for your team to test.`
    );
  }
  return humanizeOutreachText(lines.join("\n"));
}

// ============================================================================
// 5. Tracked Catalog Sheet & Optional Open Pixel Helpers
// ============================================================================

export interface TrackedCatalogSheetPayload {
  kind: "CAREBEAU_CATALOG_SHEET";
  version: 1;
  entityId: string;
  companyName: string;
  countryCode: string;
  countryName: string;
  dutyAdvantage: string;
  recommendedCategories: string[];
  heroSkus: string[];
  retailers: string[];
  senderName: string;
  senderEmail: string;
  senderWhatsapp: string;
  viewCount: number;
  uniqueSessions: number;
  lastViewedAt: string | null;
}

export interface EmailOpenTrackingMeta {
  kind: "EMAIL_OPEN_TRACKING";
  enabled: boolean;
  sentAt: string;
  openCount: number;
  firstOpenedAt: string | null;
  lastOpenedAt: string | null;
  lastUserAgent?: string | null;
}

const TRACKING_BOT_UA_RE =
  /(?:googleimageproxy|googlebot|bingbot|slurp|duckduckbot|baiduspider|yandex|facebookexternalhit|whatsapp|slackbot|linkedinbot|twitterbot|discordbot|telegrambot|mimecast|proofpoint|barracuda|fortiguard|symantec|messagelabs|sophos|trendmicro|defender|safelinks|headlesschrome|phantomjs|puppeteer|playwright|python-requests|curl\/|wget\/|axios|node-fetch|go-http-client|apache-httpclient|java\/)/i;

/**
 * Filters automated security gateways, email proxies, and link-preview crawlers.
 * For Open Pixel hits, also ignores hits arriving within `minDelayMs` (default 4s)
 * of sending since corporate firewalls pre-fetch images immediately on receipt.
 */
export function isLikelyTrackingBot(params: {
  userAgent?: string | null;
  sentAtIso?: string | null;
  nowMs?: number;
  minDelayMs?: number;
}): boolean {
  const ua = (params.userAgent || "").trim();
  if (!ua || ua.length < 12) return true;
  if (TRACKING_BOT_UA_RE.test(ua)) return true;

  if (params.sentAtIso) {
    const sentMs = Date.parse(params.sentAtIso);
    const nowMs = params.nowMs ?? Date.now();
    const minDelay = params.minDelayMs ?? 4_000;
    if (Number.isFinite(sentMs) && nowMs - sentMs < minDelay) {
      return true;
    }
  }
  return false;
}

export function buildTrackedCatalogUrl(origin: string, catalogId: string): string {
  const base = origin.replace(/\/+$/, "");
  return `${base}/c/${encodeURIComponent(catalogId)}`;
}

export function buildOpenTrackingPixelHtml(origin: string, activityId: string): string {
  const base = origin.replace(/\/+$/, "");
  const src = `${base}/api/track/open/${encodeURIComponent(activityId)}`;
  return `<img src="${src}" alt="" width="1" height="1" border="0" style="display:block;width:1px;height:1px;border:0;opacity:0;" />`;
}

export function parseCatalogSheetPayload(
  raw: unknown
): TrackedCatalogSheetPayload | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (obj.kind !== "CAREBEAU_CATALOG_SHEET") return null;
  if (typeof obj.companyName !== "string" || typeof obj.countryCode !== "string") {
    return null;
  }
  return {
    kind: "CAREBEAU_CATALOG_SHEET",
    version: 1,
    entityId: typeof obj.entityId === "string" ? obj.entityId : "",
    companyName: obj.companyName,
    countryCode: obj.countryCode,
    countryName: typeof obj.countryName === "string" ? obj.countryName : obj.countryCode,
    dutyAdvantage: typeof obj.dutyAdvantage === "string" ? obj.dutyAdvantage : "",
    recommendedCategories: Array.isArray(obj.recommendedCategories)
      ? obj.recommendedCategories.filter((x): x is string => typeof x === "string")
      : [],
    heroSkus: Array.isArray(obj.heroSkus)
      ? obj.heroSkus.filter((x): x is string => typeof x === "string")
      : [],
    retailers: Array.isArray(obj.retailers)
      ? obj.retailers.filter((x): x is string => typeof x === "string")
      : [],
    senderName: typeof obj.senderName === "string" ? obj.senderName : "Jakkaphan (Boy) Jindarug",
    senderEmail: typeof obj.senderEmail === "string" ? obj.senderEmail : "export@carebeau-enjoy.com",
    senderWhatsapp: typeof obj.senderWhatsapp === "string" ? obj.senderWhatsapp : "+66800517505",
    viewCount: typeof obj.viewCount === "number" ? obj.viewCount : 0,
    uniqueSessions: typeof obj.uniqueSessions === "number" ? obj.uniqueSessions : 0,
    lastViewedAt: typeof obj.lastViewedAt === "string" ? obj.lastViewedAt : null,
  };
}

export function isRoleInboxOnlyForContacts(params: {
  generalEmail?: string | null;
  contacts?: readonly { contactType?: string | null; email?: string | null; emailStatus?: string | null }[];
}): boolean {
  const activeEmails: string[] = [];
  for (const c of params.contacts ?? []) {
    if (c.emailStatus === "BOUNCED") continue;
    if (c.email && c.email.trim()) {
      if ((c.contactType || "").toUpperCase() === "PERSON" && !isGeneralInboxEmail(c.email)) {
        return false;
      }
      activeEmails.push(c.email.trim());
    }
  }
  if (params.generalEmail && params.generalEmail.trim()) {
    if (!isGeneralInboxEmail(params.generalEmail)) return false;
    activeEmails.push(params.generalEmail.trim());
  }
  return activeEmails.length > 0;
}
