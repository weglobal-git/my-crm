/**
 * Enterprise B2B Outreach Skill & Instinct Engine for /radar AI Mode & AI Overview.
 *
 * Encodes proven B2B outbound methodologies directly into AI reasoning so sales reps
 * never have to click confusing toolbar buttons — AI diagnoses the exact stage,
 * recipient quality, bounce/catalog intent signals, and recommends or drafts the
 * highest-converting next move grounded in real thread facts.
 *
 * Pure module (zero `server-only` imports).
 */

import { isGeneralInboxEmail } from "./pitch-blocks";
import {
  computeOutreachSequenceState,
  isRoleInboxOnlyForContacts,
  type OutreachSequenceState,
} from "./outreach-playbook";
import type { GmailHistoryMessageDto } from "./tracking-types";

export interface OutreachContactSignal {
  fullName: string | null;
  jobTitle: string | null;
  contactType?: string | null;
  email: string | null;
  emailStatus?: string | null;
  whatsappDigits?: string | null;
  linkedinUrl?: string | null;
}

export interface LiveOutreachSignalInput {
  trackingGoal: string | null;
  trackingStage: string | null;
  messages?: readonly (Pick<
    GmailHistoryMessageDto,
    "direction" | "date" | "isAutomatedNoise"
  > & { to?: string | null; from?: string | null })[];
  lastEmailSentAt?: string | Date | null;
  lastReplyAt?: string | Date | null;
  nextFollowUpAt?: string | Date | null;
  generalEmail?: string | null;
  companyWhatsappDigits?: string | null;
  contacts: readonly OutreachContactSignal[];
  bouncedEmails?: readonly string[];
  catalog?: {
    url: string;
    uniqueSessions: number;
    totalDurationSec: number;
    lastViewedAt: string | null;
    clickedItems: string[];
  } | null;
  emailOpens?: {
    trackedEmailsCount: number;
    totalOpens: number;
    lastOpenedAt: string | null;
  } | null;
  nowMs?: number;
}

export interface EvaluatedOutreachContext {
  mode: "COLD_PRODUCT_OUTREACH" | "ACTIVE_TWO_WAY" | "SERVICE_PARTNER";
  sequence: OutreachSequenceState;
  isRoleInboxOnly: boolean;
  lastSentToRoleInbox: boolean;
  hasActiveBounce: boolean;
  bouncedEmails: string[];
  alternatePersonContacts: OutreachContactSignal[];
  hasWhatsapp: boolean;
  hasLinkedin: boolean;
  hasCatalogViews: boolean;
}

/**
 * Strictly separates true Cold Product Outreach (OBM/OEM/Retail with ZERO replies yet)
 * from Active 2-Way Conversations and 3PL/Service Partner collaborations so AI NEVER
 * pitches cold "Free Samples" or "Carebeau Catalog" to an active 3PL partner.
 */
export function evaluateOutreachContext(
  input: LiveOutreachSignalInput
): EvaluatedOutreachContext {
  const sequence = computeOutreachSequenceState({
    messages: input.messages,
    lastEmailSentAt: input.lastEmailSentAt,
    lastReplyAt: input.lastReplyAt,
    nextFollowUpAt: input.nextFollowUpAt,
    trackingStage: input.trackingStage,
    nowMs: input.nowMs,
  });

  const isServicePartner = input.trackingGoal === "SERVICE_PARTNER";
  const mode: EvaluatedOutreachContext["mode"] = isServicePartner
    ? "SERVICE_PARTNER"
    : sequence.hasCustomerReply
      ? "ACTIVE_TWO_WAY"
      : "COLD_PRODUCT_OUTREACH";

  const bouncedSet = new Set(
    (input.bouncedEmails ?? []).map((e) => e.trim().toLowerCase()).filter(Boolean)
  );
  for (const c of input.contacts) {
    if (c.emailStatus === "BOUNCED" && c.email) {
      bouncedSet.add(c.email.trim().toLowerCase());
    }
  }
  const bouncedEmails = Array.from(bouncedSet);

  const lastSentMsg = [...(input.messages ?? [])]
    .filter((m) => !m.isAutomatedNoise && m.direction === "SENT")
    .pop();
  const lastSentToRoleInbox = Boolean(
    lastSentMsg?.to &&
      lastSentMsg.to
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
        .every((addr) => isGeneralInboxEmail(addr))
  );

  const isRoleInboxOnly = isRoleInboxOnlyForContacts({
    generalEmail: input.generalEmail,
    contacts: input.contacts,
  });

  const alternatePersonContacts = input.contacts.filter((c) => {
    const email = (c.email || "").trim().toLowerCase();
    if (!email || bouncedSet.has(email)) return false;
    return (c.contactType || "").toUpperCase() === "PERSON" && !isGeneralInboxEmail(email);
  });

  const hasWhatsapp = Boolean(
    input.companyWhatsappDigits ||
      input.contacts.some((c) => Boolean(c.whatsappDigits))
  );
  const hasLinkedin = input.contacts.some((c) => Boolean(c.linkedinUrl));
  const hasCatalogViews = Boolean(input.catalog && input.catalog.uniqueSessions > 0);

  return {
    mode,
    sequence,
    isRoleInboxOnly,
    lastSentToRoleInbox,
    hasActiveBounce: bouncedEmails.length > 0,
    bouncedEmails,
    alternatePersonContacts,
    hasWhatsapp,
    hasLinkedin,
    hasCatalogViews,
  };
}

/**
 * Detects when the sales user asks AI Mode to include or create a tracked Carebeau
 * catalog / 1-page sheet link (only allowed for non-SERVICE_PARTNER goals).
 */
export function shouldAutoProvisionCatalogLink(
  question: string,
  trackingGoal: string | null
): boolean {
  if (trackingGoal === "SERVICE_PARTNER") return false;
  return /(?:catalog|catalogue|line\s*sheet|1-?page|tracked\s*link|แคตตาล็อก|แคตาล็อก|แค็ตตาล็อก|ลิงก์สินค้า|ลิงก์ดูสินค้า|ลิงค์สินค้า|เช็คคนเปิด|เช็คการเปิด)/i.test(
    question
  );
}

/**
 * Deterministic server gate preventing AI Mode from hallucinating an unrequested
 * `Activity Update Draft` ("Approve & Post") or email composer when the user only
 * asked an advisory/strategy question like "ควรทำยังไงต่อดี".
 */
export function resolveExplicitlyRequestedDraftAction(params: {
  question: string;
  requestedActionType?: "SEND_EMAIL_REPLY" | "LOG_ACTIVITY" | null;
}): "SEND_EMAIL_REPLY" | "LOG_ACTIVITY" | null {
  if (params.requestedActionType === "SEND_EMAIL_REPLY") return "SEND_EMAIL_REPLY";
  if (params.requestedActionType === "LOG_ACTIVITY") return "LOG_ACTIVITY";

  const q = params.question.trim();
  if (!q) return null;

  const asksForLog =
    /(?:บันทึก|จดโน้ต|จดลง|สรุปลง|ลง\s*activity|log\s*(?:this|it|update|activity|note)|save\s*(?:note|activity)|post\s*(?:an?\s*)?update)/i.test(
      q
    );
  const asksForEmailDraft =
    /(?:ร่าง|เขียนเมล|เขียนอีเมล|ตอบเมล|ตอบอีเมล|แต่งเมล|ทำเมล|ส่งเมล|ส่งอีเมล|draft\b|write\s+(?:an?\s+)?(?:email|reply|follow)|compose\b|reply\s+email|follow[- ]?up\s+email)/i.test(
      q
    );

  if (asksForEmailDraft) return "SEND_EMAIL_REPLY";
  if (asksForLog) return "LOG_ACTIVITY";
  return null;
}

/**
 * Structured live outreach diagnostic block injected into AI Mode (`/api/plan/tracking/[id]/ask`).
 */
export function buildLiveOutreachSignalsBlock(
  input: LiveOutreachSignalInput
): string {
  const ctx = evaluateOutreachContext(input);
  const lines: string[] = [
    `LIVE B2B OUTREACH DIAGNOSTICS (SERVER-VERIFIED):`,
    `- Relationship Mode: ${ctx.mode} (Goal=${input.trackingGoal || "OBM_DISTRIBUTOR"})`,
    `- Thread State: ${
      ctx.sequence.hasCustomerReply
        ? ctx.sequence.isAwaitingReply
          ? `Active 2-way conversation — we sent last (${ctx.sequence.daysSinceLastSent ?? 0}d ago, waiting on their reply)`
          : `Active 2-way conversation — customer replied last (OUR TURN to reply promptly)`
        : ctx.sequence.outboundTouchCount > 0
          ? `Cold prospect (0 replies so far) — ${ctx.sequence.outboundTouchCount} outbound touch(es) sent, last sent ${ctx.sequence.daysSinceLastSent ?? 0}d ago`
          : `Brand-new cold prospect (0 emails sent yet)`
    }`,
  ];

  if (ctx.mode === "COLD_PRODUCT_OUTREACH" && ctx.sequence.isAwaitingReply) {
    lines.push(
      `- Recommended Cold Sequence Step: ${ctx.sequence.recommendedStep.label} (${ctx.sequence.recommendedStep.strategyTh})`
    );
  }

  if (ctx.hasActiveBounce) {
    lines.push(
      `- CRITICAL DELIVERY BOUNCE: ${ctx.bouncedEmails.join(", ")} BOUNCED (undeliverable). Warn the rep immediately and switch to another valid contact or LinkedIn.`
    );
  }

  if (ctx.mode === "COLD_PRODUCT_OUTREACH" && (ctx.lastSentToRoleInbox || ctx.isRoleInboxOnly)) {
    lines.push(
      `- ROLE INBOX WARNING: Outreach is hitting a generic role inbox (admin@/info@/contact@) which rarely forwards long sales pitches (<5%). ${
        ctx.alternatePersonContacts.length > 0
          ? `We ALREADY have direct PERSON contact(s): ${ctx.alternatePersonContacts
              .slice(0, 3)
              .map((c) => `${c.fullName || c.email} (${c.jobTitle || "Staff"} <${c.email}>)`)
              .join(", ")} — recommend emailing them 1-to-1 instead!`
          : `No direct buyer email on file yet — recommend a 3-Line Referral Email (Salesforce/Aaron Ross method, zero sales pitch) asking who handles new personal care brand sourcing, or finding buyers on LinkedIn.`
      }`
    );
  }

  if (ctx.hasCatalogViews && input.catalog) {
    lines.push(
      `- HOT BUYING INTENT (TRACKED CATALOG VIEWED): Prospect opened our 1-Page Carebeau Sheet ${input.catalog.uniqueSessions} session(s) (${input.catalog.totalDurationSec}s total${
        input.catalog.clickedItems.length > 0
          ? `, clicked: ${input.catalog.clickedItems.join(", ")}`
          : ""
      }).${
        input.catalog.uniqueSessions >= 2
          ? " Multiple sessions suggest internal forwarding to decision-makers!"
          : ""
      }`
    );
  } else if (input.catalog?.url && ctx.mode !== "SERVICE_PARTNER") {
    lines.push(
      `- Tracked 1-Page Carebeau Catalog URL ready to embed when relevant: ${input.catalog.url}`
    );
  }

  if (input.emailOpens && input.emailOpens.totalOpens > 0) {
    lines.push(
      `- Optional Email Open Signal: ${input.emailOpens.totalOpens} tracked open(s) (treat as directional signal only; corporate mail scanners can pre-fetch).`
    );
  }

  const channelParts: string[] = [];
  if (ctx.hasWhatsapp) {
    const waDigits =
      input.contacts.find((c) => c.whatsappDigits)?.whatsappDigits ||
      input.companyWhatsappDigits;
    channelParts.push(`WhatsApp (+${String(waDigits).replace(/\D/g, "")})`);
  }
  if (ctx.hasLinkedin) {
    const liUrls = input.contacts
      .filter((c) => c.linkedinUrl)
      .slice(0, 2)
      .map((c) => `${c.fullName || "Contact"}: ${c.linkedinUrl}`);
    channelParts.push(`LinkedIn (${liUrls.join(" ; ")})`);
  }
  if (channelParts.length > 0) {
    lines.push(`- Available Omnichannel Paths: ${channelParts.join(" | ")}`);
  }

  return lines.join("\n");
}

/**
 * Compact 1-line signal summary for `buildCompactTrackingOverviewPrompt` (preserves <= 1800 char budget).
 */
export function buildCompactOverviewSignalLine(
  input: LiveOutreachSignalInput
): string | null {
  const ctx = evaluateOutreachContext(input);
  const parts: string[] = [];
  if (ctx.hasActiveBounce) {
    parts.push(`BOUNCED(${ctx.bouncedEmails[0]})`);
  }
  if (ctx.hasCatalogViews && input.catalog) {
    parts.push(`CATALOG_VIEWED(${input.catalog.uniqueSessions}x/${input.catalog.totalDurationSec}s)`);
  }
  if (ctx.mode === "COLD_PRODUCT_OUTREACH") {
    if (ctx.lastSentToRoleInbox || ctx.isRoleInboxOnly) parts.push("ROLE_INBOX_ONLY");
    if (ctx.sequence.isAwaitingReply) {
      parts.push(
        `COLD_TOUCH#${ctx.sequence.outboundTouchCount}->NEXT:${ctx.sequence.recommendedStep.code}`
      );
    }
  } else if (ctx.mode === "SERVICE_PARTNER") {
    parts.push("3PL_SERVICE_PARTNER(no_product_pitch)");
  } else if (ctx.sequence.isAwaitingReply) {
    parts.push("ACTIVE_2WAY_WAITING_THEIR_REPLY");
  }
  return parts.length > 0 ? parts.join(" | ") : null;
}

/**
 * Core Enterprise B2B Outbound Knowledge & Instinct baked directly into AI Mode.
 * Replaces manual UI button clutter with intelligent, situation-aware coaching & drafting.
 */
export const ENTERPRISE_B2B_OUTREACH_INSTINCT_RULES = `ENTERPRISE B2B OUTREACH INSTINCT (APPLY AUTOMATICALLY BASED ON LIVE DIAGNOSTICS ABOVE):
1. CONTEXT & GOAL DISCIPLINE (CRITICAL):
   - If Relationship Mode is SERVICE_PARTNER (3PL / Fulfillment / FDA Partner) OR ACTIVE_TWO_WAY (they already replied and we are mid-conversation): NEVER suggest cold Carebeau sales pitches, generic sample offers, or cold break-up templates. Analyze the exact open deliverable in the thread (e.g. pending LTO/CPN quote, launch timeline, pricing confirmation) and advise a crisp executive follow-up, multi-threading to another colleague on file, or a polite WhatsApp/LinkedIn nudge.
   - Only apply Cold Product Outreach tactics when Relationship Mode is COLD_PRODUCT_OUTREACH (0 customer replies yet on an OBM/OEM/Retail lead).
2. DELIVERABILITY & BOUNCE FIRST:
   - If CRITICAL DELIVERY BOUNCE is present, make fixing the recipient address priority #1 before any follow-up. Recommend switching to an alternate verified PERSON contact on file or finding one via LinkedIn.
   - Keep cold first-touch emails plain 1-to-1 (no attachments, no visible team CC, concise human subject like "Carebeau x [Company]").
3. ROLE INBOX VS MULTI-THREADING (SALESFORCE / AARON ROSS METHOD):
   - When a cold lead only has a role inbox (admin@, info@, contact@) and has not replied, explain briefly why long pitches get ignored there (<5% forward rate) and recommend EITHER emailing a named PERSON contact on file OR sending a 3-Line Referral Email (zero sales pitch — politely ask who handles new personal care brand sourcing; never ask "who is the decision maker?").
4. COLD FIRST-TOUCH (<75 WORDS, 1 SOFT CTA) & VALUE-ESCALATING FOLLOW-UPS (NEVER WRITE "JUST FOLLOWING UP"):
   - Cold Touch #1: <75 words, mobile-scannable in 10s, 1 tailored observation + 1 buyer-margin advantage (direct factory, Form D ATIGA duty support, local reg docs) + ONE low-friction interest-based Soft CTA (Gong/Lavender standard).
   - Cold Unanswered Follow-ups: escalate with a fresh angle every touch instead of repeating the first pitch:
     * Touch #2 (Day +4): Low-risk proof (local cosmetic registration docs ready + free Carebeau sample box, 35-55 words).
     * Touch #3 (Day +9): Product/market angle (2 non-competing Hero SKUs + ASEAN retail fit; embed the Tracked 1-Page Carebeau Catalog URL if available).
     * Touch #4 (Day +14): Ultra-short 2-sentence routing check confirming the right contact.
     * Touch #5 (Day +21+): Respectful Break-up Email closing the loop politely without guilt (often triggers replies via loss aversion).
5. OMNICHANNEL & BUYING INTENT SIGNALS:
   - If email is silent >= 4-5 days and WhatsApp or LinkedIn is available, proactively suggest a light multi-channel nudge (e.g. a <=280-char LinkedIn connect note or 2-line WhatsApp check-in referencing the email) alongside the email option.
   - If HOT BUYING INTENT (TRACKED CATALOG VIEWED) is present, highlight it immediately (including which SKU they clicked and whether multiple sessions suggest internal forwarding) and tailor the drafted follow-up directly around that SKU.
   - When recommending next steps in Thai (replyText), naturally explain WHY this tactic works in 1 concise line so the sales rep builds intuition and can immediately say "ร่างเลย" or ask to adjust.`;
