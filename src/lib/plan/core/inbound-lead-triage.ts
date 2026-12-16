/**
 * Pure Inbound Gmail & Webflow Contact Form Lead Qualification Engine (v3).
 * Zero `server-only` imports so cron routes, API handlers, and unit tests
 * share one authoritative zero-token pre-filter & AI triage contract.
 */

import { COUNTRIES } from "@/lib/data/countries";
import {
  isAutomatedNoiseEmail,
  isInternalTeamEmail,
} from "./gmail-helpers";
import {
  BUYER_INTENT_PRIORITY_PATTERN,
  COUNTRY_NAME_ALIASES,
  OPERATIONAL_SUBJECT_PATTERNS,
  SYSTEM_PLATFORM_DOMAINS,
} from "./inbound-lead-rules";
import {
  extractCorporateDomainFromEmail,
  extractEmailAddress,
  type TrackingGoal,
} from "./tracking-types";

export type InboundSourceType = "WEBFLOW_FORM" | "INBOUND_GMAIL";

export const CURRENT_PREFILTER_VERSION = 3;
export const CURRENT_CLASSIFIER_VERSION = 3;

export type InboundAiCategory =
  | "B2B_BUYER_LEAD"
  | "RETAIL_SMALL_ORDER"
  | "PARTNER_SERVICE"
  | "OPERATIONAL_EXISTING"
  | "SPAM_VENDOR"
  | "SKIPPED_PREFILTER"
  | "DEFERRED";

export type InboundReplyStatus =
  | "UNREPLIED"
  | "REPLIED_BY_SALES"
  | "MARKED_DONE"
  | "NOT_NEEDED";

export type HumanFeedbackType =
  | "ACCURATE"
  | "FALSE_POSITIVE"
  | "FALSE_NEGATIVE"
  | "WRONG_CATEGORY";

/**
 * Categories that belong in the active Sales "Needs Reply" Inbox queue.
 * - B2B_BUYER_LEAD & RETAIL_SMALL_ORDER are always actionable buyer inquiries.
 * - Webflow Contact Forms (except Spam/Operational) are always surfaced so zero website inquiries are missed.
 * - Routine operational emails, vendor pitches, and cold PARTNER_SERVICE pitches stay OUT of Needs Reply.
 */
export function isActionableReplyCategory(
  category: string,
  sourceType?: string | null
): boolean {
  if (category === "B2B_BUYER_LEAD" || category === "RETAIL_SMALL_ORDER") {
    return true;
  }
  if (sourceType === "WEBFLOW_FORM" && category === "PARTNER_SERVICE") {
    return true;
  }
  return false;
}

/**
 * Computes deterministic queue priority so Webflow Contact Forms and genuine buyer inquiries
 * are ALWAYS analyzed before lower-signal external emails when hitting per-run AI caps.
 */
export function computeInboundQueuePriority(params: {
  isWebflow: boolean;
  subject: string;
  snippet?: string | null;
  effectiveDomain?: string | null;
}): number {
  if (params.isWebflow) return 100;
  const text = `${params.subject || ""} ${params.snippet || ""}`;
  if (BUYER_INTENT_PRIORITY_PATTERN.test(text)) return 75;
  if (params.effectiveDomain) return 35;
  return 15;
}

/**
 * Extracts attachment filenames from a Gmail message payload (metadata or full)
 * to improve AI distinction between buyer inquiries (Company_Profile.pdf)
 * and operational/HR docs (DRAFT_BL.pdf, Tax_Invoice.pdf, Resume_CV.pdf).
 */
export function extractAttachmentFilenames(
  payload:
    | {
        filename?: string | null;
        parts?: Array<{
          filename?: string | null;
          parts?: unknown[];
        }> | null;
      }
    | null
    | undefined
): string[] {
  if (!payload) return [];
  const names: string[] = [];
  const seen = new Set<string>();

  const walk = (node: { filename?: string | null; parts?: unknown[] | null }) => {
    const fn = (node.filename || "").trim();
    if (fn && !seen.has(fn.toLowerCase()) && names.length < 5) {
      seen.add(fn.toLowerCase());
      names.push(fn.slice(0, 80));
    }
    if (Array.isArray(node.parts)) {
      for (const child of node.parts) {
        if (child && typeof child === "object") {
          walk(child as { filename?: string | null; parts?: unknown[] | null });
        }
      }
    }
  };

  walk(payload);
  return names;
}

/**
 * Deterministic 0-token thread reply checker: returns true if ANY message in the thread
 * was sent by our team (*@carebeau-enjoy.com or SENT label) AFTER the inbound message arrived.
 */
export function detectTeamRepliedInThread(
  threadMessages: Array<{
    fromRaw?: string | null;
    labelIds?: string[] | null;
    dateMs: number;
  }>,
  inboundDateMs: number,
  myEmail: string
): { replied: boolean; repliedAt: Date | null; repliedByEmail: string | null } {
  let latestTeamMs = 0;
  let latestTeamEmail: string | null = null;

  for (const m of threadMessages) {
    if (!Number.isFinite(m.dateMs) || m.dateMs <= inboundDateMs + 5_000) continue;
    const fromEmail = extractEmailAddress(m.fromRaw);
    const isSentLabel = Array.isArray(m.labelIds) && m.labelIds.includes("SENT");
    const isTeamSender =
      isSentLabel || (fromEmail ? isInternalTeamEmail(fromEmail, myEmail) : false);
    if (isTeamSender && m.dateMs > latestTeamMs) {
      latestTeamMs = m.dateMs;
      latestTeamEmail = fromEmail || myEmail.toLowerCase();
    }
  }

  return latestTeamMs > 0
    ? {
        replied: true,
        repliedAt: new Date(latestTeamMs),
        repliedByEmail: latestTeamEmail,
      }
    : { replied: false, repliedAt: null, repliedByEmail: null };
}

/**
 * Dry-Run Cost Estimator shown to the user before running any Targeted AI Recheck.
 * Based on observed live averages (~725 total tokens/email on gemini-2.5-flash).
 */
export function estimateTargetedRecheckCost(
  candidateCount: number,
  hardCap = 25
): {
  cappedCount: number;
  estimatedInputTokens: number;
  estimatedOutputTokens: number;
  estimatedTotalTokens: number;
  estimatedUsd: number;
  estimatedThb: number;
} {
  const cappedCount = Math.max(0, Math.min(hardCap, Math.floor(candidateCount)));
  const estimatedInputTokens = cappedCount * 610;
  const estimatedOutputTokens = cappedCount * 115;
  const estimatedTotalTokens = estimatedInputTokens + estimatedOutputTokens;
  const estimatedUsd = Number(
    (
      (estimatedInputTokens / 1_000_000) * 0.3 +
      (estimatedOutputTokens / 1_000_000) * 2.5
    ).toFixed(5)
  );
  const estimatedThb = Number((estimatedUsd * 35).toFixed(2));
  return {
    cappedCount,
    estimatedInputTokens,
    estimatedOutputTokens,
    estimatedTotalTokens,
    estimatedUsd,
    estimatedThb,
  };
}

/**
 * Measures normalized word-level change ratio between an AI draft and final human-sent email
 * so the Universal Self-Learning engine captures meaningful style/content corrections only.
 */
export function computeEditDiffSignificance(
  aiDraft: string | null | undefined,
  finalSent: string | null | undefined
): { changed: boolean; changeRatio: number } {
  const clean = (s: string | null | undefined) =>
    (s || "")
      .toLowerCase()
      .replace(/\s+/g, " ")
      .replace(/[^\p{L}\p{N}\s]/gu, "")
      .trim();

  const a = clean(aiDraft);
  const b = clean(finalSent);
  if (!a || !b || a === b) return { changed: false, changeRatio: 0 };

  const wordsA = new Set(a.split(" ").filter((w) => w.length >= 2));
  const wordsB = new Set(b.split(" ").filter((w) => w.length >= 2));
  if (wordsA.size === 0 || wordsB.size === 0) {
    return { changed: true, changeRatio: 1 };
  }

  let shared = 0;
  for (const w of wordsA) {
    if (wordsB.has(w)) shared++;
  }
  const union = wordsA.size + wordsB.size - shared;
  const changeRatio = Number((1 - shared / Math.max(1, union)).toFixed(3));
  return { changed: changeRatio >= 0.08, changeRatio };
}

export interface ParsedWebflowForm {
  firstName: string | null;
  lastName: string | null;
  fullName: string | null;
  email: string | null;
  phone: string | null;
  companyName: string | null;
  formId: string | null;
  countryRaw: string | null;
  countryCode: string | null;
  topic: string | null;
  message: string | null;
}

export interface ZeroTokenPreFilterInput {
  fromRaw: string;
  subject: string;
  bodyText: string;
  myEmail: string;
  autoSubmitted?: string | null;
  precedence?: string | null;
  listUnsubscribe?: string | null;
  trackedEmails: ReadonlySet<string>;
  trackedDomains: ReadonlySet<string>;
  existingCrmEmails: ReadonlySet<string>;
  existingCrmDomains: ReadonlySet<string>;
  mutedEmails?: ReadonlySet<string>;
  mutedDomains?: ReadonlySet<string>;
}

export interface ZeroTokenPreFilterDecision {
  skip: boolean;
  reason: string | null;
  sourceType: InboundSourceType;
  isWebflow: boolean;
  effectiveEmail: string | null;
  effectiveDomain: string | null;
  parsedWebflow: ParsedWebflowForm | null;
}

export interface InboundLeadAiResult {
  category:
    | "B2B_BUYER_LEAD"
    | "RETAIL_SMALL_ORDER"
    | "PARTNER_SERVICE"
    | "OPERATIONAL_EXISTING"
    | "SPAM_VENDOR";
  score: number;
  companyName: string | null;
  senderName: string | null;
  countryCode: string | null;
  trackingGoal: TrackingGoal;
  interestedProducts: string | null;
  reasonTh: string;
}

const COUNTRY_CODE_SET = new Set(COUNTRIES.map((c) => c.code.toUpperCase()));
const COUNTRY_BY_LOWER_NAME = new Map(
  COUNTRIES.map((c) => [c.name.toLowerCase(), c.code.toUpperCase()])
);

export function resolveCountryNameToIso2(
  raw: string | null | undefined
): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(/\s+/g, " ");
  if (!cleaned) return null;

  const upper = cleaned.toUpperCase();
  if (/^[A-Z]{2}$/.test(upper) && COUNTRY_CODE_SET.has(upper)) {
    return upper;
  }

  const lower = cleaned.toLowerCase();
  if (COUNTRY_NAME_ALIASES[lower]) return COUNTRY_NAME_ALIASES[lower];
  const exact = COUNTRY_BY_LOWER_NAME.get(lower);
  if (exact) return exact;

  const parenMatch = cleaned.match(/\(([A-Z]{2})\)/);
  if (parenMatch && COUNTRY_CODE_SET.has(parenMatch[1])) {
    return parenMatch[1];
  }
  for (const [nameLower, code] of COUNTRY_BY_LOWER_NAME.entries()) {
    if (nameLower.length >= 4 && lower.includes(nameLower)) {
      return code;
    }
  }
  return null;
}

export function isWebflowContactFormEmail(
  fromRaw: string | null | undefined,
  subject: string | null | undefined
): boolean {
  const fromEmail = extractEmailAddress(fromRaw) || "";
  const subj = (subject || "").trim().toLowerCase();

  if (
    fromEmail === "no-reply-forms@webflow.com" ||
    fromEmail.endsWith("@webflow.com")
  ) {
    return true;
  }
  if (
    subj.includes("contact form site sb") ||
    subj.includes("new form submission")
  ) {
    return true;
  }
  return false;
}

/**
 * Deterministic 0-token parser for Webflow Contact Form notification emails
 * sent from carebeau-enjoy.com/contact.
 */
export function parseWebflowContactFormBody(
  bodyText: string
): ParsedWebflowForm {
  const normalized = (bodyText || "").replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");

  const fields = new Map<string, string>();
  const messageLines: string[] = [];
  let inMessage = false;

  const knownKeyRe =
    /^(First Name|Last Name|Email|Phone|Company Name|Company|form-id|Country|Your Country|Topic|Subject|Message)\s*:\s*(.*)$/i;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (
      line.startsWith("-----") ||
      /^if you believe this is a spam submission/i.test(line) ||
      /^unsubscribe from notifications/i.test(line)
    ) {
      inMessage = false;
      break;
    }

    const match = line.match(knownKeyRe);
    if (match) {
      const key = match[1].toLowerCase().trim();
      const val = match[2].trim();
      if (key === "message") {
        inMessage = true;
        if (val) messageLines.push(val);
      } else {
        inMessage = false;
        if (val) fields.set(key, val);
      }
      continue;
    }

    if (inMessage && line) {
      messageLines.push(line);
    }
  }

  const firstName = fields.get("first name") || null;
  const lastName = fields.get("last name") || null;
  const fullName =
    [firstName, lastName].filter(Boolean).join(" ").trim() || null;
  const email = extractEmailAddress(fields.get("email")) || null;
  const phone = fields.get("phone") || null;
  const companyName =
    fields.get("company name") || fields.get("company") || null;
  const formId = fields.get("form-id") || null;
  const countryRaw = fields.get("country") || fields.get("your country") || null;
  const countryCode = resolveCountryNameToIso2(countryRaw);
  const topic = fields.get("topic") || fields.get("subject") || null;
  const message =
    messageLines.length > 0 ? messageLines.join("\n").trim() : null;

  return {
    firstName,
    lastName,
    fullName,
    email,
    phone,
    companyName,
    formId,
    countryRaw,
    countryCode,
    topic,
    message,
  };
}

export function extractSenderDisplayName(fromRaw: string | null | undefined): string | null {
  if (!fromRaw) return null;
  const trimmed = fromRaw.trim();
  const angleIdx = trimmed.indexOf("<");
  if (angleIdx > 0) {
    const name = trimmed
      .slice(0, angleIdx)
      .replace(/^["'\s]+|["'\s]+$/g, "")
      .trim();
    if (name && !name.includes("@")) return name;
  }
  return null;
}

/**
 * Layer 1 — Zero-Token Deterministic Pre-Filter (v3).
 * Eliminates internal emails, newsletters, muted operational/vendor domains,
 * shipping/accounting/HR operations, qualified CRM accounts, and tracked entities
 * BEFORE spending a single AI token.
 */
export function shouldSkipInboundZeroToken(
  input: ZeroTokenPreFilterInput
): ZeroTokenPreFilterDecision {
  const isWebflow = isWebflowContactFormEmail(input.fromRaw, input.subject);

  if (isWebflow) {
    const parsedWebflow = parseWebflowContactFormBody(input.bodyText);
    const effectiveEmail = parsedWebflow.email;
    const effectiveDomain = extractCorporateDomainFromEmail(effectiveEmail);

    if (effectiveEmail && isInternalTeamEmail(effectiveEmail, input.myEmail)) {
      return {
        skip: true,
        reason: "INTERNAL_TEST_FORM",
        sourceType: "WEBFLOW_FORM",
        isWebflow: true,
        effectiveEmail,
        effectiveDomain,
        parsedWebflow,
      };
    }

    if (effectiveEmail && input.trackedEmails.has(effectiveEmail)) {
      return {
        skip: true,
        reason: "ALREADY_TRACKED_ENTITY",
        sourceType: "WEBFLOW_FORM",
        isWebflow: true,
        effectiveEmail,
        effectiveDomain,
        parsedWebflow,
      };
    }

    return {
      skip: false,
      reason: null,
      sourceType: "WEBFLOW_FORM",
      isWebflow: true,
      effectiveEmail,
      effectiveDomain,
      parsedWebflow,
    };
  }

  const effectiveEmail = extractEmailAddress(input.fromRaw);
  const effectiveDomain = extractCorporateDomainFromEmail(effectiveEmail);

  if (!effectiveEmail) {
    return {
      skip: true,
      reason: "MISSING_SENDER_EMAIL",
      sourceType: "INBOUND_GMAIL",
      isWebflow: false,
      effectiveEmail: null,
      effectiveDomain: null,
      parsedWebflow: null,
    };
  }

  if (isInternalTeamEmail(effectiveEmail, input.myEmail)) {
    return {
      skip: true,
      reason: "INTERNAL_SB_TEAM",
      sourceType: "INBOUND_GMAIL",
      isWebflow: false,
      effectiveEmail,
      effectiveDomain,
      parsedWebflow: null,
    };
  }

  if (
    (input.mutedEmails && input.mutedEmails.has(effectiveEmail)) ||
    (effectiveDomain && input.mutedDomains && input.mutedDomains.has(effectiveDomain))
  ) {
    return {
      skip: true,
      reason: "MUTED_OPERATIONAL_OR_VENDOR",
      sourceType: "INBOUND_GMAIL",
      isWebflow: false,
      effectiveEmail,
      effectiveDomain,
      parsedWebflow: null,
    };
  }

  if (
    isAutomatedNoiseEmail({
      from: input.fromRaw,
      subject: input.subject,
      autoSubmitted: input.autoSubmitted,
      precedence: input.precedence,
      listUnsubscribe: input.listUnsubscribe,
    })
  ) {
    return {
      skip: true,
      reason: "AUTOMATED_OR_NEWSLETTER",
      sourceType: "INBOUND_GMAIL",
      isWebflow: false,
      effectiveEmail,
      effectiveDomain,
      parsedWebflow: null,
    };
  }

  const rawDomain = effectiveEmail.split("@")[1]?.toLowerCase() || "";
  if (
    SYSTEM_PLATFORM_DOMAINS.has(rawDomain) ||
    (effectiveDomain && SYSTEM_PLATFORM_DOMAINS.has(effectiveDomain))
  ) {
    return {
      skip: true,
      reason: "PLATFORM_OR_CARRIER_SYSTEM",
      sourceType: "INBOUND_GMAIL",
      isWebflow: false,
      effectiveEmail,
      effectiveDomain,
      parsedWebflow: null,
    };
  }

  if (
    input.trackedEmails.has(effectiveEmail) ||
    (effectiveDomain && input.trackedDomains.has(effectiveDomain))
  ) {
    return {
      skip: true,
      reason: "ALREADY_TRACKED_ENTITY",
      sourceType: "INBOUND_GMAIL",
      isWebflow: false,
      effectiveEmail,
      effectiveDomain,
      parsedWebflow: null,
    };
  }

  if (
    input.existingCrmEmails.has(effectiveEmail) ||
    (effectiveDomain && input.existingCrmDomains.has(effectiveDomain))
  ) {
    return {
      skip: true,
      reason: "EXISTING_CRM_ACCOUNT",
      sourceType: "INBOUND_GMAIL",
      isWebflow: false,
      effectiveEmail,
      effectiveDomain,
      parsedWebflow: null,
    };
  }

  const subj = (input.subject || "").trim();
  if (OPERATIONAL_SUBJECT_PATTERNS.some((re) => re.test(subj))) {
    return {
      skip: true,
      reason: "OPERATIONAL_LOGISTICS_OR_INTERNAL",
      sourceType: "INBOUND_GMAIL",
      isWebflow: false,
      effectiveEmail,
      effectiveDomain,
      parsedWebflow: null,
    };
  }

  return {
    skip: false,
    reason: null,
    sourceType: "INBOUND_GMAIL",
    isWebflow: false,
    effectiveEmail,
    effectiveDomain,
    parsedWebflow: null,
  };
}

/**
 * Gemini 2.5 Flash-Lite / Flash cost estimator.
 */
export function estimateGeminiFlashLiteCostUsd(
  inputTokens: number,
  outputTokens: number
): number {
  const safeIn = Math.max(0, Number.isFinite(inputTokens) ? inputTokens : 0);
  const safeOut = Math.max(0, Number.isFinite(outputTokens) ? outputTokens : 0);
  const cost = (safeIn / 1_000_000) * 0.1 + (safeOut / 1_000_000) * 0.4;
  return Number(cost.toFixed(6));
}

export const INBOUND_LEAD_TRIAGE_SYSTEM_INSTRUCTION = `You screen incoming emails & website contact forms for SB Interlab Co., Ltd. (Thailand B2B skincare & haircare manufacturer — Carebeau OBM & OEM/ODM).

CRITICAL DIRECTIONAL TEST (apply first!):
Ask: Does the sender want to PAY SB Interlab to BUY SB's finished cosmetics/haircare (OBM wholesale or OEM/ODM manufacturing)?
OR is the sender trying to SELL something TO SB? OR coordinating existing shipping/accounting/HR operations?

Classify accurately into ONE category:
- B2B_BUYER_LEAD: Genuine B2B importer, distributor, wholesaler, pharmacy/salon chain, retail buyer, or OEM/ODM brand buyer wanting to BUY finished products or private-label manufacturing FROM SB Interlab (inquiring about distributorship, wholesale pricing, catalog, MOQ, bulk/container orders, or OEM/ODM).
- RETAIL_SMALL_ORDER: Individual end-consumer or micro-reseller asking to BUY small personal/retail quantities (e.g. 1-30 pieces, personal parcel) or vague personal wholesale request with no company/B2B details.
- OPERATIONAL_EXISTING: Existing logistics/freight/customs/trucking operations (booking trucks, Draft B/L, Export Entry, VGM, container local charges, shipping docs), domestic consignment/retail account ops (statements, POs, SKU codes, artwork checks, Mistine/Better Way/Friday), HR/internships/job applications/CVs, government/association training PR, calendar invites, or corporate admin notices. NOT a new buyer inquiry.
- SPAM_VENDOR: Unsolicited pitch trying to SELL goods or services TO SB Interlab — including packaging/bottles/jars/caps/cushioning, raw materials/essential oils, lab testing, trade-show booths/conferences/exhibitions (e.g. Scientex, BeautyIstanbul), regulatory/BPOM/FDA/Halal consulting cold pitches, freight rate sheets, bus/truck transport services, software/SEO/B2B portals, or automated account verifications.
- PARTNER_SERVICE: ONLY a genuine strategic overseas 3PL/marketplace enabler directly replying to SB's outreach or proposing a concrete joint overseas sales channel (NEVER routine shipping ops, NEVER cold booth/conference/consulting/vendor pitches).

Rules:
- score: 0-100 commercial B2B buyer quality (80-100 hot B2B buyer with company/country/clear intent; 55-79 credible B2B buyer; 25-54 retail/small buyer or strategic partner; 0-24 operational or spam/vendor).
- countryCode: ISO-2 uppercase (e.g. PH, VN, JO, TR, GH, US, MY) if inferable from text/country/phone/domain, else empty string.
- companyName: clean company name if stated or derivable from corporate domain; empty string if individual personal gmail with no company.
- trackingGoal: OBM_DISTRIBUTOR | OEM_ODM | SERVICE_PARTNER | RETAIL_MARKETPLACE.
- reasonTh: concise natural Thai (max 125 chars) explaining who they are and why this category was chosen.`;

export const INBOUND_LEAD_TRIAGE_SCHEMA = {
  type: "OBJECT",
  properties: {
    category: {
      type: "STRING",
      enum: [
        "B2B_BUYER_LEAD",
        "RETAIL_SMALL_ORDER",
        "PARTNER_SERVICE",
        "OPERATIONAL_EXISTING",
        "SPAM_VENDOR",
      ],
    },
    score: { type: "INTEGER" },
    companyName: { type: "STRING" },
    senderName: { type: "STRING" },
    countryCode: { type: "STRING" },
    trackingGoal: {
      type: "STRING",
      enum: [
        "OBM_DISTRIBUTOR",
        "OEM_ODM",
        "SERVICE_PARTNER",
        "RETAIL_MARKETPLACE",
      ],
    },
    interestedProducts: { type: "STRING" },
    reasonTh: { type: "STRING" },
  },
  required: ["category", "score", "trackingGoal", "reasonTh"],
} as const;

export function buildCompactInboundLeadPrompt(params: {
  sourceType: InboundSourceType;
  fromRaw: string;
  subject: string;
  bodyText: string;
  parsedWebflow?: ParsedWebflowForm | null;
  attachmentNames?: string[] | null;
}): string {
  const wf = params.parsedWebflow;
  if (params.sourceType === "WEBFLOW_FORM" && wf) {
    return [
      `SOURCE: WEBFLOW_CONTACT_FORM`,
      `NAME: ${wf.fullName || "-"}`,
      `EMAIL: ${wf.email || "-"}`,
      `PHONE: ${wf.phone || "-"}`,
      `COMPANY: ${wf.companyName || "-"}`,
      `COUNTRY: ${wf.countryRaw || "-"} (${wf.countryCode || "?"})`,
      `TOPIC: ${wf.topic || "-"}`,
      `MESSAGE: ${(wf.message || params.bodyText).slice(0, 700)}`,
    ].join("\n");
  }

  const lines = [
    `SOURCE: INBOUND_GMAIL`,
    `FROM: ${params.fromRaw.slice(0, 140)}`,
    `SUBJECT: ${params.subject.slice(0, 160)}`,
  ];
  if (params.attachmentNames && params.attachmentNames.length > 0) {
    lines.push(`ATTACHMENTS: ${params.attachmentNames.join(", ").slice(0, 180)}`);
  }
  lines.push(`BODY: ${params.bodyText.replace(/\s+/g, " ").trim().slice(0, 750)}`);
  return lines.join("\n");
}
