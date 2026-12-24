/**
 * 4-Stage Decision-Maker & Verified Corporate Email Waterfall (Milestone DB-3 — Schema v2.1).
 *
 * Stages:
 * - Stage A (Free $0): Deep corporate website scrape (`/`, `/contact`, `/contact-us`, `/about`, `/team`)
 *   with SSRF defense, scoped CAPTCHA detection (NEVER bypasses), corporate/sibling domain emails,
 *   local + international phone extraction (`libphonenumber-js/max`), and mobile-only `whatsappDigits`.
 * - Stage B (Free $0 via Hunter Free 50/mo): `domain-search` + `email-verifier` strictly wrapped in
 *   `withApiFetchCache(prisma, { provider: "HUNTER", ... })` (90d TTL) + append-only `ExportApiUsageLog`
 *   (`$0.017/credit`). Upserts contacts at `T5_VERIFIED_CONTACT_API`.
 * - Stage C (Apollo 1-Month Blitz): `mixed_people/search` targeting key B2B buyer/executive titles,
 *   strictly wrapped in `withApiFetchCache(prisma, { provider: "APOLLO", ... })` (180d TTL) + append-only
 *   `ExportApiUsageLog` (`$0.02/credit`). Upserts contacts at `T5_VERIFIED_CONTACT_API`.
 * - Cross-Company Departure Detection: whenever a contact with `linkedinSlug` is verified at `entityId`,
 *   marks older `ACTIVE` contacts with the same `linkedinSlug` at OTHER entities as `employmentStatus = "DEPARTED"`.
 *
 * ZERO `import "server-only"`. Safe for both Next.js API routes and standalone Node/tsx CLI scripts.
 */

import { Prisma, type PrismaClient } from "@prisma/client";
import { withApiFetchCache } from "./api-cache-lease";
import {
  doesEmailMatchRootDomain,
  extractRegistrableDomain,
  isFreeEmailDomain,
  isPrivateOrLoopbackHost,
  isRoleInboxEmail,
  normalizeEmail,
  normalizeLinkedinSlug,
} from "./domain-extractor";
import {
  extractMobileWhatsappDigits,
  isLocationStrictlyInCountry,
  isNonTargetMncOrNoise,
  isPlaceholderContactName,
  normalizePhoneE164,
} from "./entity-normalizer";
import { resolveActiveEntityId, upsertEntityContact } from "./entity-resolver";
import { recomputeExportEntityRollups } from "./rollup-recomputer";
import {
  mergeEntityFields,
  type ContactEmailStatus,
  type ExportEntityMutableState,
  type FieldProvenanceMap,
} from "./survivorship-merger";

const DAY_MS = 24 * 60 * 60 * 1000;
export const HUNTER_CACHE_TTL_MS = 90 * DAY_MS;
export const APOLLO_CACHE_TTL_MS = 180 * DAY_MS;
export const HUNTER_COST_PER_CREDIT_USD = 0.017;
export const APOLLO_COST_PER_CREDIT_USD = 0.02;

const MAX_REDIRECTS = 3;
const WEBSITE_PROBE_PATHS = ["/", "/contact", "/contact-us", "/about", "/team"] as const;

export const APOLLO_TARGET_PERSON_TITLES = [
  "Import Manager", "Purchasing Manager", "Procurement",
  "Category Manager", "Buyer", "Brand Manager",
  "Merchandising Manager", "Business Development", "Head of Sourcing",
  "Product Manager", "Managing Director", "CEO",
  "Founder", "General Manager",
] as const;

const HARD_CAPTCHA_HTML_REGEX =
  /cf-challenge|challenge-platform|verify you are human|attention required!\s*\|\s*cloudflare|just a moment\.\.\.|px-captcha|datadome/i;

const INTERSTITIAL_TITLE_OR_SHORT_TEXT_REGEX =
  /\b(just a moment|access denied|verify you are human)\b|attention required!\s*\|\s*cloudflare/i;

const EMBEDDED_CAPTCHA_WIDGET_REGEX = /g-recaptcha|h-captcha|cf-turnstile/i;
const CAPTCHA_WIDGET_SHORT_PAGE_THRESHOLD = 600;

const ISO_DATE_LOOKALIKE_REGEX = /^(?:19|20)\d{2}[-/.]\d{1,2}[-/.]\d{1,2}$/;

// ============================================================================
// 1. Department Inference & Contact Extraction Helpers
// ============================================================================

export type ContactDepartment =
  | "PROCUREMENT"
  | "EXECUTIVE"
  | "COMMERCIAL"
  | "BRAND"
  | "REGULATORY"
  | "SUPPORT";

export function inferContactDepartment(
  jobTitle: string | null | undefined,
  email?: string | null
): ContactDepartment {
  const title = (jobTitle ?? "").trim().toLowerCase();
  const local = (email ?? "").trim().toLowerCase().split("@")[0]?.replace(/[._-]+/g, "") ?? "";

  if (
    /\b(?:purchas(?:ing|e)|procure(?:ment)?|import|sourcing|buyer|buying|supply\s*chain|merchandising|vendor)\b/i.test(
      title
    ) ||
    /^(?:purchasing|purchase|procurement|import|imports|buying|buyer|buyers|sourcing|supplychain)$/.test(
      local
    )
  ) {
    return "PROCUREMENT";
  }

  if (
    /\b(?:chief\s+executive|ceo|coo|cfo|managing\s+director|founder|co-founder|owner|president|chairman|general\s+manager|vp|vice\s+president|director)\b/i.test(
      title
    ) ||
    /^(?:ceo|md|mgmt|management|director|founder)$/.test(local)
  ) {
    return "EXECUTIVE";
  }

  if (
    /\b(?:regulatory|fda|npra|hsa|bpom|compliance|quality\s+assurance|qa\b|pharmacist|registration)\b/i.test(
      title
    ) ||
    /^(?:regulatory|compliance|qa|registration)$/.test(local)
  ) {
    return "REGULATORY";
  }

  if (
    /\b(?:brand\s+manager|category\s+manager|product\s+manager|marketing|brand)\b/i.test(title) ||
    /^(?:brand|brands|marketing)$/.test(local)
  ) {
    return "BRAND";
  }

  return "COMMERCIAL";
}

function stripHtmlToVisibleText(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|svg|iframe|canvas|head)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function extractHtmlTitle(html: string): string | null {
  const m = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  if (!m) return null;
  const cleaned = m[1].replace(/\s+/g, " ").trim();
  return cleaned ? cleaned.slice(0, 200) : null;
}

function isScopedCaptchaResponse(opts: {
  httpStatus: number | null;
  cfMitigated?: string | null;
  bodyText?: string;
}): boolean {
  if (opts.httpStatus === 403 || opts.httpStatus === 429 || opts.httpStatus === 503) {
    return true;
  }
  if (opts.cfMitigated) return true;
  const body = opts.bodyText ?? "";
  if (!body) return false;
  if (HARD_CAPTCHA_HTML_REGEX.test(body)) return true;

  const title = extractHtmlTitle(body);
  if (title && INTERSTITIAL_TITLE_OR_SHORT_TEXT_REGEX.test(title)) return true;

  const visible = stripHtmlToVisibleText(body);
  if (
    visible.length < CAPTCHA_WIDGET_SHORT_PAGE_THRESHOLD &&
    INTERSTITIAL_TITLE_OR_SHORT_TEXT_REGEX.test(visible)
  ) {
    return true;
  }
  if (EMBEDDED_CAPTCHA_WIDGET_REGEX.test(body)) {
    if (opts.httpStatus !== 200 || visible.length < CAPTCHA_WIDGET_SHORT_PAGE_THRESHOLD) {
      return true;
    }
  }
  return false;
}

export interface ExtractedWebsiteContacts {
  emails: string[];
  phones: string[];
  whatsappDigits: string[];
}

/**
 * Extracts validated corporate emails (exact OR sibling corporate stem),
 * E.164 validated phones (from both `+` international and local formats like `(65) 6287 6454`, `03-6137 1177`),
 * and strictly mobile-only `whatsappDigits` (including `wa.me/` links, never fixed landlines).
 */
export function extractPublicContactsFromHtmlOrText(
  htmlOrText: string,
  rootDomain: string | null,
  countryCode: string
): ExtractedWebsiteContacts {
  const emails = new Set<string>();
  const phones = new Set<string>();
  const whatsappDigits = new Set<string>();

  const visible = stripHtmlToVisibleText(htmlOrText);

  // 1. Emails from mailto: links and visible text
  const mailtoMatches = htmlOrText.match(/mailto:([^"'\s<>?&#]+)/gi) ?? [];
  const rawEmailMatches =
    `${mailtoMatches.join(" ")} ${visible}`.match(
      /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g
    ) ?? [];

  for (const raw of rawEmailMatches) {
    const norm = normalizeEmail(raw);
    if (!norm) continue;
    // Skip asset filenames masquerading as emails (e.g. hero@2x.png)
    if (/\.(?:png|jpe?g|gif|svg|webp|ico|css|js)$/i.test(norm)) continue;
    if (isFreeEmailDomain(norm)) continue;
    if (rootDomain && !doesEmailMatchRootDomain(norm, rootDomain)) continue;
    emails.add(norm);
    if (emails.size >= 15) break;
  }

  // 2. Explicit WhatsApp links (`wa.me/6586863080`, `api.whatsapp.com/send?phone=...`)
  const waLinkRegex =
    /(?:wa\.me\/|api\.whatsapp\.com\/send\?[^"'\s]*?phone=)(\+?\d{8,15})/gi;
  let waMatch: RegExpExecArray | null;
  while ((waMatch = waLinkRegex.exec(htmlOrText)) !== null) {
    const rawDigits = waMatch[1].replace(/\D/g, "");
    if (rawDigits.length >= 8 && rawDigits.length <= 15) {
      const mobile = extractMobileWhatsappDigits(`+${rawDigits}`, countryCode, true);
      if (mobile) {
        whatsappDigits.add(mobile);
      }
    }
  }

  // 3. Phone candidates: tel: links + international +XX... + local formats like (65) 6287 6454, 03-6137 1177
  const rawPhoneCandidates: string[] = [];
  const telRegex = /href=["']tel:([^"']+)["']/gi;
  let telMatch: RegExpExecArray | null;
  while ((telMatch = telRegex.exec(htmlOrText)) !== null) {
    rawPhoneCandidates.push(telMatch[1].trim());
  }

  const intlPhoneMatches = visible.match(/\+\d[\d\s\-().]{7,18}\d/g) ?? [];
  rawPhoneCandidates.push(...intlPhoneMatches);

  // Local non-`+` phone formats: `(65) 6287 6454`, `(02) 8888-1234`, `03-6137 1177`, `02-123-4567`, `012 345 6789`
  const localPhoneRegex =
    /(?<![\d/])(?:\(\d{2,4}\)\s*\d{3,4}[\s-]?\d{3,4}|\b0\d{1,3}[\s-]\d{3,4}[\s-]?\d{3,4})(?![\d/])/g;
  const localMatches = visible.match(localPhoneRegex) ?? [];
  rawPhoneCandidates.push(...localMatches);

  for (const raw of rawPhoneCandidates) {
    const cleaned = raw.replace(/\s+/g, " ").trim();
    if (!cleaned || ISO_DATE_LOOKALIKE_REGEX.test(cleaned)) continue;
    const digitsOnly = cleaned.replace(/\D/g, "");
    if (digitsOnly.length < 8 || digitsOnly.length > 15) continue;

    // Handle parenthesized country-code prefix without `+` like `(65) 6287 6454`
    let parsed = normalizePhoneE164(cleaned, countryCode);
    if (!parsed && /^\(\d{2,3}\)\s*\d/.test(cleaned)) {
      parsed = normalizePhoneE164(`+${digitsOnly}`, countryCode);
    }
    if (!parsed) continue;

    phones.add(parsed.e164);
    if (parsed.whatsappDigits) {
      whatsappDigits.add(parsed.whatsappDigits);
    }
    if (phones.size >= 10) break;
  }

  return {
    emails: Array.from(emails),
    phones: Array.from(phones),
    whatsappDigits: Array.from(whatsappDigits),
  };
}

// ============================================================================
// 2. SSRF-Safe Scoped-CAPTCHA Page Fetcher (Stage A)
// ============================================================================

async function safeGetPublicHtml(
  rawUrl: string,
  fetchImpl: typeof fetch,
  timeoutMs: number = 7000
): Promise<{
  ok: boolean;
  blockedCaptcha: boolean;
  httpStatus: number | null;
  finalUrl: string;
  bodyText: string;
}> {
  let currentUrl = rawUrl.trim();
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    let parsed: URL;
    try {
      parsed = new URL(currentUrl);
    } catch {
      return { ok: false, blockedCaptcha: false, httpStatus: null, finalUrl: currentUrl, bodyText: "" };
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return { ok: false, blockedCaptcha: false, httpStatus: null, finalUrl: currentUrl, bodyText: "" };
    }
    if (isPrivateOrLoopbackHost(parsed.hostname)) {
      return { ok: false, blockedCaptcha: false, httpStatus: null, finalUrl: currentUrl, bodyText: "" };
    }
    if (!extractRegistrableDomain(currentUrl).domain) {
      return { ok: false, blockedCaptcha: false, httpStatus: null, finalUrl: currentUrl, bodyText: "" };
    }

    let res: Response;
    try {
      res = await fetchImpl(currentUrl, {
        method: "GET",
        redirect: "manual",
        cache: "no-store",
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
          "User-Agent": "Mozilla/5.0 (compatible; SBInterlabExportResearch/2.1)",
          Accept: "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5",
        },
      });
    } catch {
      return { ok: false, blockedCaptcha: false, httpStatus: null, finalUrl: currentUrl, bodyText: "" };
    }

    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get("location");
      if (!loc || hop === MAX_REDIRECTS) {
        return {
          ok: false,
          blockedCaptcha: false,
          httpStatus: res.status,
          finalUrl: currentUrl,
          bodyText: "",
        };
      }
      try {
        currentUrl = new URL(loc, currentUrl).toString();
      } catch {
        return {
          ok: false,
          blockedCaptcha: false,
          httpStatus: res.status,
          finalUrl: currentUrl,
          bodyText: "",
        };
      }
      continue;
    }

    const contentType = res.headers.get("content-type");
    if (
      contentType &&
      !/^(?:text\/(?:html|plain|xml)|application\/(?:xhtml\+xml|xml|json))/i.test(contentType.trim())
    ) {
      await res.body?.cancel().catch(() => {});
      return {
        ok: false,
        blockedCaptcha: false,
        httpStatus: res.status,
        finalUrl: currentUrl,
        bodyText: "",
      };
    }

    const bodyText = (await res.text()).slice(0, 200_000);
    if (
      isScopedCaptchaResponse({
        httpStatus: res.status,
        cfMitigated: res.headers.get("cf-mitigated"),
        bodyText,
      })
    ) {
      return {
        ok: false,
        blockedCaptcha: true,
        httpStatus: res.status,
        finalUrl: currentUrl,
        bodyText: "",
      };
    }

    return {
      ok: res.status >= 200 && res.status < 400,
      blockedCaptcha: false,
      httpStatus: res.status,
      finalUrl: currentUrl,
      bodyText,
    };
  }

  return { ok: false, blockedCaptcha: false, httpStatus: null, finalUrl: currentUrl, bodyText: "" };
}

// ============================================================================
// 3. Cross-Company Departure Detection
// ============================================================================

function resolveCanonicalLinkedinSlug(rawUrlOrSlug: string | null | undefined): string | null {
  if (!rawUrlOrSlug) return null;
  const trimmed = rawUrlOrSlug.trim();
  if (!trimmed) return null;
  const fromUrl = normalizeLinkedinSlug(trimmed);
  if (fromUrl) return fromUrl;
  // Support already-normalized slug directly (e.g. "jane-doe-123")
  const lower = trimmed.toLowerCase().replace(/^\/+|\/+$/g, "");
  if (lower.length >= 2 && lower.length <= 120 && /^[a-z0-9%._-]+$/i.test(lower) && !lower.includes("/")) {
    return lower;
  }
  return null;
}

/**
 * Cross-Company Departure Detection:
 * Whenever a contact with a non-null `linkedinSlug` is verified at `currentEntityId`,
 * finds any OTHER `ACTIVE` `ExportEntityContact` holding the same `linkedinSlug` at a
 * DIFFERENT `entityId` and marks those older records `employmentStatus = "DEPARTED"`.
 */
export async function markDepartedContactsForLinkedinSlug(
  prisma: PrismaClient,
  currentEntityId: string,
  rawLinkedinUrlOrSlug: string | null | undefined
): Promise<{ departedCount: number; affectedEntityIds: string[] }> {
  const slug = resolveCanonicalLinkedinSlug(rawLinkedinUrlOrSlug);
  if (!slug) {
    return { departedCount: 0, affectedEntityIds: [] };
  }

  const staleContacts = await prisma.exportEntityContact.findMany({
    where: {
      linkedinSlug: slug,
      entityId: { not: currentEntityId },
      employmentStatus: "ACTIVE",
    },
    select: { id: true, entityId: true },
  });

  if (staleContacts.length === 0) {
    return { departedCount: 0, affectedEntityIds: [] };
  }

  const staleIds = staleContacts.map((c) => c.id);
  const res = await prisma.exportEntityContact.updateMany({
    where: { id: { in: staleIds }, employmentStatus: "ACTIVE" },
    data: { employmentStatus: "DEPARTED" },
  });

  return {
    departedCount: res.count,
    affectedEntityIds: Array.from(new Set(staleContacts.map((c) => c.entityId))),
  };
}

// ============================================================================
// 4. Stage B (Hunter.io) & Stage C (Apollo.io) Cached Payload Types
// ============================================================================

interface HunterCandidate {
  email: string;
  fullName: string | null;
  jobTitle: string | null;
  department: ContactDepartment;
  linkedinUrl: string | null;
  phone: string | null;
  verificationStatus: string | null; // "valid" | "accept_all" | "invalid" | "unknown" | null
  confidence: number;
  isGeneric: boolean;
}

interface HunterDomainCachePayload {
  domain: string;
  candidates: HunterCandidate[];
}

interface HunterVerifyCachePayload {
  email: string;
  status: string; // "valid" | "accept_all" | "invalid" | "unknown"
  score: number | null;
}

interface ApolloCandidate {
  fullName: string | null;
  jobTitle: string | null;
  department: ContactDepartment;
  email: string | null;
  emailStatusRaw: string | null;
  linkedinUrl: string | null;
  phone: string | null;
}

interface ApolloSearchCachePayload {
  rootDomain: string;
  countryCode: string;
  candidates: ApolloCandidate[];
}

function mapHunterStatusToContactEmailStatus(rawStatus: string | null | undefined): ContactEmailStatus {
  const s = (rawStatus ?? "").trim().toLowerCase();
  if (s === "valid" || s === "verified") return "VERIFIED";
  if (s === "accept_all" || s === "catch_all" || s === "webmail") return "CATCH_ALL";
  if (s === "invalid" || s === "disposable" || s === "bounced") return "BOUNCED";
  return "UNVERIFIED";
}

function mapApolloStatusToContactEmailStatus(rawStatus: string | null | undefined): ContactEmailStatus {
  const s = (rawStatus ?? "").trim().toLowerCase();
  if (s === "verified" || s === "valid") return "VERIFIED";
  if (s === "catch_all" || s === "extrapolated" || s === "likely to engage") return "CATCH_ALL";
  if (s === "bounced" || s === "unavailable" || s === "invalid") return "BOUNCED";
  return "UNVERIFIED";
}

const MAX_CACHE_SUMMARY_PAYLOAD_BYTES = 3600; // Stays strictly below capResponseSummaryJson's 4096B truncation cap

function fitCandidatesWithinByteBudget<T>(
  buildEnvelope: (candidates: T[]) => Record<string, unknown>,
  candidates: T[],
  maxBytes: number = MAX_CACHE_SUMMARY_PAYLOAD_BYTES
): T[] {
  const kept: T[] = [];
  for (const cand of candidates) {
    const next = [...kept, cand];
    const bytes = Buffer.byteLength(JSON.stringify(buildEnvelope(next)), "utf8");
    if (bytes > maxBytes) break;
    kept.push(cand);
  }
  return kept;
}

function selectPreferredGeneralEmail(emails: string[]): string | null {
  if (emails.length === 0) return null;
  const priorityPrefixes = [
    "purchasing@",
    "procurement@",
    "import@",
    "imports@",
    "buying@",
    "buyer@",
    "sourcing@",
    "sales@",
    "export@",
    "trade@",
    "enquiry@",
    "enquiries@",
    "inquiry@",
    "info@",
    "contact@",
  ];
  for (const prefix of priorityPrefixes) {
    const match = emails.find((e) => e.startsWith(prefix));
    if (match) return match;
  }
  return emails[0];
}

// ============================================================================
// 5. Main Waterfall Orchestrator (`enrichEntityContactsWaterfall`)
// ============================================================================

export interface EnrichEntityContactsOptions {
  hunterApiKey?: string | null;
  apolloApiKey?: string | null;
  freeWebsiteOnly?: boolean;
  skipWebsiteScrape?: boolean;
  verifyTopHunterEmails?: number;
  actorUserId?: string | null;
  fetchImpl?: typeof fetch;
  now?: Date;
}

export interface EnrichEntityContactsResult {
  entityId: string;
  countryCode: string;
  canonicalName: string;
  rootDomain: string | null;
  website: string | null;
  generalEmail: string | null;
  phone: string | null;
  whatsappDigits: string | null;
  stagesRun: Array<"STAGE_A_WEBSITE" | "STAGE_B_HUNTER" | "STAGE_C_APOLLO">;
  websitePagesChecked: number;
  websiteBlockedCaptcha: boolean;
  hunterCacheHit: boolean;
  apolloCacheHit: boolean;
  contactsCreated: number;
  contactsUpdated: number;
  contactsSkipped: number;
  verifiedEmailsCount: number;
  personContactsCount: number;
  departedContactsMarked: number;
  estimatedCostUsd: number;
  errors: Array<{ stage: string; message: string }>;
}

/**
 * Runs the 4-Stage Decision-Maker & Verified Corporate Email Waterfall on an `ExportEntity`:
 *   Stage A: Free `$0` deep corporate website scrape (`/`, `/contact`, `/contact-us`, `/about`, `/team`)
 *   Stage B: Hunter.io `domain-search` + `email-verifier` via `withApiFetchCache` (90d TTL, T5)
 *   Stage C: Apollo.io `mixed_people/search` via `withApiFetchCache` (180d TTL, T5)
 *   Cross-Company Departure Detection: marks older active contacts with same `linkedinSlug` at other entities `DEPARTED`.
 *   Rollup recomputation: refreshes `ExportEntity` rollups & `baseFitScore` for all touched entities.
 */
export async function enrichEntityContactsWaterfall(
  prisma: PrismaClient,
  rawEntityId: string,
  options?: EnrichEntityContactsOptions
): Promise<EnrichEntityContactsResult> {
  const now = options?.now ?? new Date();
  const fetchImpl = options?.fetchImpl ?? fetch;

  const activeEntityId = await resolveActiveEntityId(prisma, rawEntityId);
  if (!activeEntityId) {
    throw new Error(`ExportEntity not found: ${rawEntityId}`);
  }

  const entity = await prisma.exportEntity.findUnique({
    where: { id: activeEntityId },
  });
  if (!entity) {
    throw new Error(`ExportEntity not found: ${activeEntityId}`);
  }

  let state: ExportEntityMutableState = {
    countryCode: entity.countryCode,
    canonicalName: entity.canonicalName,
    normalizedName: entity.normalizedName,
    rootDomain:
      entity.rootDomain ??
      (entity.website ? extractRegistrableDomain(entity.website).domain : null),
    verificationStatus: entity.verificationStatus,
    importExperience: entity.importExperience,
    entityRole: entity.entityRole,
    factoryFit: entity.factoryFit,
    obmFit: entity.obmFit,
    oemFit: entity.oemFit,
    website: entity.website,
    phone: entity.phone,
    whatsappDigits: entity.whatsappDigits,
    generalEmail: entity.generalEmail,
    address: entity.address,
    city: entity.city,
    qualificationSummaryTh: entity.qualificationSummaryTh,
    aiOriginsJson: Array.isArray(entity.aiOriginsJson) ? (entity.aiOriginsJson as string[]) : [],
    aiPitchesByProductJson:
      entity.aiPitchesByProductJson &&
      typeof entity.aiPitchesByProductJson === "object" &&
      !Array.isArray(entity.aiPitchesByProductJson)
        ? (entity.aiPitchesByProductJson as Record<string, unknown>)
        : null,
    provenOriginsJson: Array.isArray(entity.provenOriginsJson)
      ? (entity.provenOriginsJson as string[])
      : [],
    fieldProvenanceJson:
      entity.fieldProvenanceJson &&
      typeof entity.fieldProvenanceJson === "object" &&
      !Array.isArray(entity.fieldProvenanceJson)
        ? (entity.fieldProvenanceJson as unknown as FieldProvenanceMap)
        : {},
    lockedFields: entity.lockedFields,
  };

  let nextWebsiteFailCount = entity.websiteFailCount;
  const stagesRun: EnrichEntityContactsResult["stagesRun"] = [];
  const errors: Array<{ stage: string; message: string }> = [];
  const rollupEntityIds = new Set<string>([entity.id]);

  let websitePagesChecked = 0;
  let websiteBlockedCaptcha = false;
  let hunterCacheHit = false;
  let apolloCacheHit = false;
  let contactsCreated = 0;
  let contactsUpdated = 0;
  let contactsSkipped = 0;
  let departedContactsMarked = 0;
  let estimatedCostUsd = 0;

  const trackUpsertOutcome = (action: "CREATED" | "UPDATED" | "UNCHANGED" | "SKIPPED") => {
    if (action === "CREATED") contactsCreated += 1;
    else if (action === "UPDATED") contactsUpdated += 1;
    else if (action === "SKIPPED") contactsSkipped += 1;
  };

  const effectiveRootDomain =
    state.rootDomain ??
    (state.website ? extractRegistrableDomain(state.website).domain : null);

  // ==========================================================================
  // STAGE A: Free $0 Deep Corporate Website Scrape (/, /contact, /contact-us, /about, /team)
  // ==========================================================================
  if (!options?.skipWebsiteScrape && (state.website || effectiveRootDomain)) {
    stagesRun.push("STAGE_A_WEBSITE");
    const baseUrlStr = state.website
      ? /^https?:\/\//i.test(state.website)
        ? state.website
        : `https://${state.website}`
      : `https://${effectiveRootDomain}`;

    const urlsToProbe: string[] = [];
    const seenUrls = new Set<string>();
    const addProbeUrl = (u: string) => {
      try {
        const normalized = new URL(u).toString();
        if (!seenUrls.has(normalized)) {
          seenUrls.add(normalized);
          urlsToProbe.push(normalized);
        }
      } catch {
        // ignore invalid URL
      }
    };

    addProbeUrl(baseUrlStr);
    try {
      const origin = new URL(baseUrlStr).origin;
      for (const p of WEBSITE_PROBE_PATHS) {
        addProbeUrl(`${origin}${p}`);
      }
    } catch {
      // ignore invalid origin
    }

    const foundEmails = new Set<string>();
    const foundPhones = new Set<string>();
    const foundWa = new Set<string>();
    let anyReachable = false;

    for (const url of urlsToProbe.slice(0, 5)) {
      websitePagesChecked += 1;
      const res = await safeGetPublicHtml(url, fetchImpl);
      if (res.blockedCaptcha) {
        websiteBlockedCaptcha = true;
        break; // NEVER retry or bypass CAPTCHA!
      }
      if (!res.ok) continue;

      anyReachable = true;
      const extracted = extractPublicContactsFromHtmlOrText(
        res.bodyText,
        effectiveRootDomain,
        entity.countryCode
      );
      for (const e of extracted.emails) foundEmails.add(e);
      for (const p of extracted.phones) foundPhones.add(p);
      for (const w of extracted.whatsappDigits) foundWa.add(w);
    }

    if (anyReachable) {
      nextWebsiteFailCount = 0;
      const emailList = Array.from(foundEmails);
      const bestGeneralEmail = selectPreferredGeneralEmail(emailList);
      const bestPhone = Array.from(foundPhones)[0] ?? null;
      const bestWa = Array.from(foundWa)[0] ?? null;

      if (bestGeneralEmail || bestPhone || bestWa) {
        const merged = mergeEntityFields(
          state,
          {
            ...(bestGeneralEmail ? { generalEmail: bestGeneralEmail } : {}),
            ...(bestPhone ? { phone: bestPhone } : {}),
            ...(bestWa ? { whatsappDigits: bestWa } : {}),
          },
          "T7_AI_AGENT",
          now,
          {
            sourceLabel: "WEBSITE_SCRAPE",
            enforceCountryConsistency: entity.countryCode !== "ZZ",
          }
        );
        state = merged.merged;
      }

      // Persist discovered corporate role inboxes as UNVERIFIED (T7)
      for (const email of emailList.slice(0, 6)) {
        if (!isRoleInboxEmail(email)) continue;
        const upsertRes = await upsertEntityContact(
          prisma,
          entity.id,
          {
            contactType: "ROLE_INBOX",
            email,
            emailStatus: "UNVERIFIED",
            verifiedAt: null,
            department: inferContactDepartment(null, email),
            sourceProvider: "WEBSITE_SCRAPE",
            confidence: 65,
          },
          "T7_AI_AGENT",
          {
            entityRootDomain: state.rootDomain ?? effectiveRootDomain,
            countryCode: entity.countryCode,
            fetchedAt: now,
          }
        );
        trackUpsertOutcome(upsertRes.action);
      }
    } else if (!websiteBlockedCaptcha) {
      // Law 2: NEVER null-clobber website on unreachable site; only increment websiteFailCount!
      nextWebsiteFailCount = entity.websiteFailCount + 1;
    }
  }

  // ==========================================================================
  // STAGE B: Hunter.io domain-search + email-verifier (90d Cache, T5)
  // ==========================================================================
  // Explicit `hunterApiKey: null` or `""` disables Hunter even if env var is set;
  // env fallback applies only when `options?.hunterApiKey === undefined`.
  const effectiveHunterKey = (
    options?.hunterApiKey !== undefined
      ? (options.hunterApiKey ?? "")
      : (process.env.HUNTER_API_KEY ?? "")
  ).trim();
  const rootDomForApis = state.rootDomain ?? effectiveRootDomain;

  if (!options?.freeWebsiteOnly && effectiveHunterKey && rootDomForApis) {
    stagesRun.push("STAGE_B_HUNTER");
    try {
      const domainSearchCacheRes = await withApiFetchCache<HunterDomainCachePayload>(
        prisma,
        {
          provider: "HUNTER",
          endpointKey: "domain_search",
          params: { rootDomain: rootDomForApis },
          successTtlMs: HUNTER_CACHE_TTL_MS,
          actorUserId: options?.actorUserId ?? null,
        },
        async () => {
          const url = `https://api.hunter.io/v2/domain-search?domain=${encodeURIComponent(
            rootDomForApis
          )}&limit=10&api_key=${encodeURIComponent(effectiveHunterKey)}`;
          const res = await fetchImpl(url, {
            method: "GET",
            cache: "no-store",
            signal: AbortSignal.timeout(12_000),
          });
          if (res.status === 401 || res.status === 403 || res.status === 400) {
            return {
              status: "PERMANENT_ERROR",
              httpStatus: res.status,
              errorCode: `HUNTER_HTTP_${res.status}`,
              creditsCharged: 0,
              estimatedCostUsd: 0,
            };
          }
          if (res.status === 429 || res.status >= 500) {
            return {
              status: "TRANSIENT_ERROR",
              httpStatus: res.status,
              errorCode: `HUNTER_HTTP_${res.status}`,
              creditsCharged: 0,
              estimatedCostUsd: 0,
            };
          }
          if (!res.ok) {
            return {
              status: "TRANSIENT_ERROR",
              httpStatus: res.status,
              errorCode: `HUNTER_HTTP_${res.status}`,
              creditsCharged: 0,
              estimatedCostUsd: 0,
            };
          }

          const json = (await res.json()) as {
            data?: {
              domain?: string;
              emails?: Array<{
                value?: string;
                type?: string;
                confidence?: number;
                first_name?: string | null;
                last_name?: string | null;
                position?: string | null;
                department?: string | null;
                linkedin?: string | null;
                phone_number?: string | null;
                verification?: { status?: string | null } | null;
              }>;
            };
          };

          const rawEmails = Array.isArray(json.data?.emails) ? json.data.emails : [];
          const candidates: HunterCandidate[] = [];

          for (const item of rawEmails) {
            const normEmail = normalizeEmail(item.value);
            if (!normEmail || isFreeEmailDomain(normEmail)) continue;
            const fullNameJoined = [item.first_name, item.last_name]
              .map((s) => (s ?? "").trim())
              .filter(Boolean)
              .join(" ")
              .trim();
            const fullName =
              fullNameJoined && !isPlaceholderContactName(fullNameJoined)
                ? fullNameJoined
                : null;
            const jobTitle = item.position?.trim() || null;
            candidates.push({
              email: normEmail,
              fullName,
              jobTitle,
              department: inferContactDepartment(jobTitle || item.department, normEmail),
              linkedinUrl: item.linkedin?.trim() || null,
              phone: item.phone_number?.trim() || null,
              verificationStatus: item.verification?.status?.trim().toLowerCase() ?? null,
              confidence:
                typeof item.confidence === "number" && Number.isFinite(item.confidence)
                  ? Math.max(10, Math.min(100, Math.round(item.confidence)))
                  : 80,
              isGeneric: item.type === "generic" || isRoleInboxEmail(normEmail),
            });
          }

          if (candidates.length === 0) {
            return {
              status: "EMPTY",
              httpStatus: res.status,
              recordsReturned: 0,
              creditsCharged: 0,
              estimatedCostUsd: 0,
              responseSummary: { domain: rootDomForApis, candidates: [] },
            };
          }

          const creditsCharged = 1;
          const cost = Number((HUNTER_COST_PER_CREDIT_USD * creditsCharged).toFixed(6));
          const boundedCandidates = fitCandidatesWithinByteBudget(
            (cands) => ({ domain: rootDomForApis, candidates: cands }),
            candidates.slice(0, 10)
          );
          const payload: HunterDomainCachePayload = {
            domain: rootDomForApis,
            candidates: boundedCandidates,
          };
          return {
            status: "SUCCESS",
            httpStatus: res.status,
            recordsReturned: candidates.length,
            creditsCharged,
            estimatedCostUsd: cost,
            data: payload,
            responseSummary: payload,
          };
        }
      );

      hunterCacheHit = domainSearchCacheRes.fromCache;
      if (!domainSearchCacheRes.fromCache && domainSearchCacheRes.status === "SUCCESS") {
        estimatedCostUsd = Number((estimatedCostUsd + HUNTER_COST_PER_CREDIT_USD).toFixed(6));
      }

      const hunterCandidates =
        domainSearchCacheRes.data && Array.isArray(domainSearchCacheRes.data.candidates)
          ? domainSearchCacheRes.data.candidates
          : [];

      const maxVerify = Math.max(0, Math.min(5, options?.verifyTopHunterEmails ?? 3));
      let verifiedCalls = 0;
      const validHunterEmails: string[] = [];

      for (const cand of hunterCandidates) {
        let emailStatus = mapHunterStatusToContactEmailStatus(cand.verificationStatus);
        let finalHunterStatusRaw = cand.verificationStatus;

        // Run Hunter email-verifier on top unverified candidates (strictly cached 90d!)
        if (emailStatus === "UNVERIFIED" && verifiedCalls < maxVerify) {
          verifiedCalls += 1;
          const verifyRes = await withApiFetchCache<HunterVerifyCachePayload>(
            prisma,
            {
              provider: "HUNTER",
              endpointKey: "email_verifier",
              params: { email: cand.email },
              successTtlMs: HUNTER_CACHE_TTL_MS,
              actorUserId: options?.actorUserId ?? null,
            },
            async () => {
              const vUrl = `https://api.hunter.io/v2/email-verifier?email=${encodeURIComponent(
                cand.email
              )}&api_key=${encodeURIComponent(effectiveHunterKey)}`;
              const vRes = await fetchImpl(vUrl, {
                method: "GET",
                cache: "no-store",
                signal: AbortSignal.timeout(10_000),
              });
              if (vRes.status === 401 || vRes.status === 403 || vRes.status === 400) {
                return {
                  status: "PERMANENT_ERROR",
                  httpStatus: vRes.status,
                  errorCode: `HUNTER_VERIFY_HTTP_${vRes.status}`,
                  creditsCharged: 0,
                  estimatedCostUsd: 0,
                };
              }
              if (!vRes.ok) {
                return {
                  status: "TRANSIENT_ERROR",
                  httpStatus: vRes.status,
                  errorCode: `HUNTER_VERIFY_HTTP_${vRes.status}`,
                  creditsCharged: 0,
                  estimatedCostUsd: 0,
                };
              }
              const vJson = (await vRes.json()) as {
                data?: { status?: string; score?: number };
              };
              const vStatus = vJson.data?.status?.trim().toLowerCase() ?? "unknown";
              const creditsCharged = 1;
              const cost = Number((HUNTER_COST_PER_CREDIT_USD * creditsCharged).toFixed(6));
              const vPayload: HunterVerifyCachePayload = {
                email: cand.email,
                status: vStatus,
                score: typeof vJson.data?.score === "number" ? vJson.data.score : null,
              };
              return {
                status: "SUCCESS",
                httpStatus: vRes.status,
                recordsReturned: 1,
                creditsCharged,
                estimatedCostUsd: cost,
                data: vPayload,
                responseSummary: vPayload,
              };
            }
          );

          if (!verifyRes.fromCache && verifyRes.status === "SUCCESS") {
            estimatedCostUsd = Number((estimatedCostUsd + HUNTER_COST_PER_CREDIT_USD).toFixed(6));
          }
          if (verifyRes.data?.status) {
            finalHunterStatusRaw = verifyRes.data.status;
            emailStatus = mapHunterStatusToContactEmailStatus(verifyRes.data.status);
          }
        }

        if (emailStatus !== "BOUNCED") {
          validHunterEmails.push(cand.email);
        }

        const safePhone =
          cand.phone &&
          (entity.countryCode === "ZZ" || isLocationStrictlyInCountry(entity.countryCode, { phone: cand.phone }))
            ? normalizePhoneE164(cand.phone, entity.countryCode)
            : null;

        const upsertRes = await upsertEntityContact(
          prisma,
          entity.id,
          {
            contactType: cand.fullName && !cand.isGeneric ? "PERSON" : "ROLE_INBOX",
            fullName: cand.fullName,
            jobTitle: cand.jobTitle,
            department: cand.department,
            email: cand.email,
            emailStatus,
            verifiedAt: emailStatus === "VERIFIED" ? now : null,
            phone: safePhone?.e164 ?? null,
            whatsappDigits: safePhone?.whatsappDigits ?? undefined,
            linkedinUrl: cand.linkedinUrl,
            sourceProvider: "HUNTER",
            confidence: cand.confidence,
            providerSignalsJson: {
              hunterVerificationStatus: finalHunterStatusRaw ?? emailStatus,
            },
          },
          "T5_VERIFIED_CONTACT_API",
          {
            entityRootDomain: rootDomForApis,
            countryCode: entity.countryCode,
            fetchedAt: now,
          }
        );
        trackUpsertOutcome(upsertRes.action);

        // Cross-Company Departure Detection ONLY when contact is not BOUNCED
        if (cand.linkedinUrl && upsertRes.action !== "SKIPPED" && emailStatus !== "BOUNCED") {
          const dep = await markDepartedContactsForLinkedinSlug(prisma, entity.id, cand.linkedinUrl);
          departedContactsMarked += dep.departedCount;
          for (const oldId of dep.affectedEntityIds) rollupEntityIds.add(oldId);
        }
      }

      // Fill entity generalEmail via T5 if missing using final post-verifier non-BOUNCED emails
      const bestHunterGeneral = selectPreferredGeneralEmail(validHunterEmails);
      if (bestHunterGeneral && !state.generalEmail) {
        const merged = mergeEntityFields(
          state,
          { generalEmail: bestHunterGeneral },
          "T5_VERIFIED_CONTACT_API",
          now,
          {
            sourceLabel: "HUNTER",
            enforceCountryConsistency: entity.countryCode !== "ZZ",
          }
        );
        state = merged.merged;
      }
    } catch (err) {
      errors.push({
        stage: "STAGE_B_HUNTER",
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // ==========================================================================
  // STAGE C: Apollo.io 2-Step API (`mixed_people/api_search` -> `people/bulk_match`, 180d Cache, T5)
  // ==========================================================================
  // Explicit `apolloApiKey: null` or `""` disables Apollo even if env var is set;
  // env fallback applies only when `options?.apolloApiKey === undefined`.
  const effectiveApolloKey = (
    options?.apolloApiKey !== undefined
      ? (options.apolloApiKey ?? "")
      : (process.env.APOLLO_API_KEY ?? "")
  ).trim();

  if (!options?.freeWebsiteOnly && effectiveApolloKey && rootDomForApis) {
    stagesRun.push("STAGE_C_APOLLO");
    try {
      const apolloCacheRes = await withApiFetchCache<ApolloSearchCachePayload>(
        prisma,
        {
          provider: "APOLLO",
          endpointKey: "people_search",
          params: { rootDomain: rootDomForApis, countryCode: entity.countryCode },
          successTtlMs: APOLLO_CACHE_TTL_MS,
          actorUserId: options?.actorUserId ?? null,
        },
        async () => {
          const apolloHeaders = {
            "Content-Type": "application/json",
            "Cache-Control": "no-cache",
            "x-api-key": effectiveApolloKey,
          };

          // Step 1 (0 credits): Prospect matching person IDs via live `mixed_people/api_search`
          const searchRes = await fetchImpl("https://api.apollo.io/api/v1/mixed_people/api_search", {
            method: "POST",
            cache: "no-store",
            signal: AbortSignal.timeout(15_000),
            headers: apolloHeaders,
            body: JSON.stringify({
              q_organization_domains_list: [rootDomForApis],
              person_titles: [...APOLLO_TARGET_PERSON_TITLES],
              per_page: 5,
              page: 1,
            }),
          });

          if (
            searchRes.status === 400 ||
            searchRes.status === 401 ||
            searchRes.status === 403 ||
            searchRes.status === 422
          ) {
            return {
              status: "PERMANENT_ERROR",
              httpStatus: searchRes.status,
              errorCode: `APOLLO_SEARCH_HTTP_${searchRes.status}`,
              creditsCharged: 0,
              estimatedCostUsd: 0,
            };
          }
          if (!searchRes.ok) {
            return {
              status: "TRANSIENT_ERROR",
              httpStatus: searchRes.status,
              errorCode: `APOLLO_SEARCH_HTTP_${searchRes.status}`,
              creditsCharged: 0,
              estimatedCostUsd: 0,
            };
          }

          const searchJson = (await searchRes.json()) as {
            people?: Array<{
              id?: string | null;
              has_email?: boolean | null;
            }>;
          };

          const searchedPeople = Array.isArray(searchJson.people) ? searchJson.people : [];
          // Prioritize candidates with email availability before capping at top 5 IDs
          const sortedIds = [...searchedPeople]
            .sort((a, b) => Number(b.has_email !== false) - Number(a.has_email !== false))
            .map((p) => (typeof p?.id === "string" ? p.id.trim() : ""))
            .filter(Boolean);
          const topIds = Array.from(new Set(sortedIds)).slice(0, 5);

          if (topIds.length === 0) {
            return {
              status: "EMPTY",
              httpStatus: searchRes.status,
              recordsReturned: 0,
              creditsCharged: 0,
              estimatedCostUsd: 0,
              responseSummary: {
                rootDomain: rootDomForApis,
                countryCode: entity.countryCode,
                candidates: [],
              },
            };
          }

          // Step 2 (billed only for top <= 5 matched IDs): Hydrate profiles via `people/bulk_match`
          const matchRes = await fetchImpl("https://api.apollo.io/api/v1/people/bulk_match", {
            method: "POST",
            cache: "no-store",
            signal: AbortSignal.timeout(15_000),
            headers: apolloHeaders,
            body: JSON.stringify({
              reveal_personal_emails: false,
              details: topIds.map((id) => ({ id })),
            }),
          });

          if (
            matchRes.status === 400 ||
            matchRes.status === 401 ||
            matchRes.status === 403 ||
            matchRes.status === 422
          ) {
            return {
              status: "PERMANENT_ERROR",
              httpStatus: matchRes.status,
              errorCode: `APOLLO_MATCH_HTTP_${matchRes.status}`,
              creditsCharged: 0,
              estimatedCostUsd: 0,
            };
          }
          if (!matchRes.ok) {
            return {
              status: "TRANSIENT_ERROR",
              httpStatus: matchRes.status,
              errorCode: `APOLLO_MATCH_HTTP_${matchRes.status}`,
              creditsCharged: 0,
              estimatedCostUsd: 0,
            };
          }

          const matchJson = (await matchRes.json()) as {
            matches?: Array<{
              name?: string | null;
              first_name?: string | null;
              last_name?: string | null;
              title?: string | null;
              email?: string | null;
              email_status?: string | null;
              linkedin_url?: string | null;
              sanitized_phone?: string | null;
              phone_numbers?: Array<{ sanitized_number?: string | null; raw_number?: string | null }>;
            } | null>;
            people?: Array<{
              name?: string | null;
              first_name?: string | null;
              last_name?: string | null;
              title?: string | null;
              email?: string | null;
              email_status?: string | null;
              linkedin_url?: string | null;
              sanitized_phone?: string | null;
              phone_numbers?: Array<{ sanitized_number?: string | null; raw_number?: string | null }>;
            } | null>;
          };

          const rawMatched = Array.isArray(matchJson.matches)
            ? matchJson.matches
            : Array.isArray(matchJson.people)
              ? matchJson.people
              : [];
          const candidates: ApolloCandidate[] = [];

          for (const p of rawMatched) {
            if (!p || typeof p !== "object") continue;
            const rawName =
              p.name?.trim() ||
              [p.first_name, p.last_name]
                .map((s) => (s ?? "").trim())
                .filter(Boolean)
                .join(" ")
                .trim();
            const fullName = rawName && !isPlaceholderContactName(rawName) ? rawName : null;
            const normEmail = normalizeEmail(p.email);
            const safeEmail = normEmail && !isFreeEmailDomain(normEmail) ? normEmail : null;
            const linkedinUrl = p.linkedin_url?.trim() || null;
            const rawPhone =
              p.sanitized_phone?.trim() ||
              p.phone_numbers?.[0]?.sanitized_number?.trim() ||
              p.phone_numbers?.[0]?.raw_number?.trim() ||
              null;

            if (!fullName && !safeEmail && !linkedinUrl) continue;
            const jobTitle = p.title?.trim() || null;

            candidates.push({
              fullName,
              jobTitle,
              department: inferContactDepartment(jobTitle, safeEmail),
              email: safeEmail,
              emailStatusRaw: p.email_status?.trim().toLowerCase() ?? null,
              linkedinUrl,
              phone: rawPhone,
            });
          }

          if (candidates.length === 0) {
            return {
              status: "EMPTY",
              httpStatus: matchRes.status,
              recordsReturned: 0,
              creditsCharged: 0,
              estimatedCostUsd: 0,
              responseSummary: {
                rootDomain: rootDomForApis,
                countryCode: entity.countryCode,
                candidates: [],
              },
            };
          }

          const emailBackedCount = candidates.filter((c) => Boolean(c.email)).length;
          const creditsCharged = Math.max(1, emailBackedCount);
          const cost = Number((APOLLO_COST_PER_CREDIT_USD * creditsCharged).toFixed(6));
          const boundedCandidates = fitCandidatesWithinByteBudget(
            (cands) => ({
              rootDomain: rootDomForApis,
              countryCode: entity.countryCode,
              candidates: cands,
            }),
            candidates.slice(0, 5)
          );
          const payload: ApolloSearchCachePayload = {
            rootDomain: rootDomForApis,
            countryCode: entity.countryCode,
            candidates: boundedCandidates,
          };
          return {
            status: "SUCCESS",
            httpStatus: matchRes.status,
            recordsReturned: candidates.length,
            creditsCharged,
            estimatedCostUsd: cost,
            data: payload,
            responseSummary: payload,
          };
        }
      );

      apolloCacheHit = apolloCacheRes.fromCache;
      const apolloCandidates =
        apolloCacheRes.data && Array.isArray(apolloCacheRes.data.candidates)
          ? apolloCacheRes.data.candidates
          : [];

      if (!apolloCacheRes.fromCache && apolloCacheRes.status === "SUCCESS" && apolloCandidates.length > 0) {
        const emailBackedCount = apolloCandidates.filter((c) => Boolean(c.email)).length;
        const credits = Math.max(1, emailBackedCount);
        estimatedCostUsd = Number((estimatedCostUsd + APOLLO_COST_PER_CREDIT_USD * credits).toFixed(6));
      }

      for (const cand of apolloCandidates) {
        const emailStatus = cand.email
          ? mapApolloStatusToContactEmailStatus(cand.emailStatusRaw)
          : "UNVERIFIED";

        const safePhone =
          cand.phone &&
          (entity.countryCode === "ZZ" || isLocationStrictlyInCountry(entity.countryCode, { phone: cand.phone }))
            ? normalizePhoneE164(cand.phone, entity.countryCode)
            : null;

        const upsertRes = await upsertEntityContact(
          prisma,
          entity.id,
          {
            contactType: cand.fullName ? "PERSON" : "ROLE_INBOX",
            fullName: cand.fullName,
            jobTitle: cand.jobTitle,
            department: cand.department,
            email: cand.email,
            emailStatus,
            verifiedAt: emailStatus === "VERIFIED" ? now : null,
            phone: safePhone?.e164 ?? null,
            whatsappDigits: safePhone?.whatsappDigits ?? undefined,
            linkedinUrl: cand.linkedinUrl,
            sourceProvider: "APOLLO",
            confidence: emailStatus === "VERIFIED" ? 90 : 80,
            providerSignalsJson: {
              apolloEmailStatus: cand.emailStatusRaw,
            },
          },
          "T5_VERIFIED_CONTACT_API",
          {
            entityRootDomain: rootDomForApis,
            countryCode: entity.countryCode,
            fetchedAt: now,
          }
        );
        trackUpsertOutcome(upsertRes.action);

        // Cross-Company Departure Detection ONLY when contact is not BOUNCED
        if (cand.linkedinUrl && upsertRes.action !== "SKIPPED" && emailStatus !== "BOUNCED") {
          const dep = await markDepartedContactsForLinkedinSlug(prisma, entity.id, cand.linkedinUrl);
          departedContactsMarked += dep.departedCount;
          for (const oldId of dep.affectedEntityIds) rollupEntityIds.add(oldId);
        }
      }
    } catch (err) {
      errors.push({
        stage: "STAGE_C_APOLLO",
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // Persist entity updates (survivorship-enforced state + websiteFailCount + enrichedAt)
  await prisma.exportEntity.update({
    where: { id: entity.id },
    data: {
      website: state.website ?? null,
      rootDomain: state.rootDomain ?? null,
      phone: state.phone ?? null,
      whatsappDigits: state.whatsappDigits ?? null,
      generalEmail: state.generalEmail ?? null,
      fieldProvenanceJson: (state.fieldProvenanceJson ?? {}) as unknown as Prisma.InputJsonValue,
      websiteFailCount: nextWebsiteFailCount,
      enrichedAt: now,
    },
  });

  // Recompute rollups transactionally for this entity AND any entity whose contact was marked DEPARTED
  await recomputeExportEntityRollups(prisma, Array.from(rollupEntityIds), { now });

  const [verifiedEmailsCount, personContactsCount] = await Promise.all([
    prisma.exportEntityContact.count({
      where: {
        entityId: entity.id,
        employmentStatus: "ACTIVE",
        emailStatus: "VERIFIED",
      },
    }),
    prisma.exportEntityContact.count({
      where: {
        entityId: entity.id,
        employmentStatus: "ACTIVE",
        contactType: "PERSON",
      },
    }),
  ]);

  return {
    entityId: entity.id,
    countryCode: entity.countryCode,
    canonicalName: entity.canonicalName,
    rootDomain: state.rootDomain ?? null,
    website: state.website ?? null,
    generalEmail: state.generalEmail ?? null,
    phone: state.phone ?? null,
    whatsappDigits: state.whatsappDigits ?? null,
    stagesRun,
    websitePagesChecked,
    websiteBlockedCaptcha,
    hunterCacheHit,
    apolloCacheHit,
    contactsCreated,
    contactsUpdated,
    contactsSkipped,
    verifiedEmailsCount,
    personContactsCount,
    departedContactsMarked,
    estimatedCostUsd,
    errors,
  };
}

// ============================================================================
// 6. Batch Runner (`runContactEnrichmentBatch`)
// ============================================================================

export interface RunContactEnrichmentBatchOptions {
  limit?: number;
  countryCode?: string | null;
  hunterApiKey?: string | null;
  apolloApiKey?: string | null;
  freeWebsiteOnly?: boolean;
  onlyMissingContacts?: boolean;
  actorUserId?: string | null;
  fetchImpl?: typeof fetch;
  now?: Date;
}

export interface RunContactEnrichmentBatchResult {
  processedCount: number;
  totalContactsCreated: number;
  totalContactsUpdated: number;
  totalVerifiedEmails: number;
  totalPersonContacts: number;
  totalDepartedMarked: number;
  hunterCacheHits: number;
  apolloCacheHits: number;
  totalEstimatedCostUsd: number;
  results: EnrichEntityContactsResult[];
}

export async function runContactEnrichmentBatch(
  prisma: PrismaClient,
  options?: RunContactEnrichmentBatchOptions
): Promise<RunContactEnrichmentBatchResult> {
  const limit = Math.max(1, Math.min(100, Math.floor(options?.limit ?? 10)));
  const countryCode = options?.countryCode ? options.countryCode.trim().toUpperCase() : null;
  const onlyMissing = options?.onlyMissingContacts ?? true;

  const candidates = await prisma.exportEntity.findMany({
    where: {
      status: "ACTIVE",
      verificationStatus: { not: "REJECTED" },
      factoryFit: { not: "LOW" },
      ...(countryCode ? { countryCode } : {}),
      OR: [{ website: { not: null } }, { rootDomain: { not: null } }],
      ...(onlyMissing
        ? {
            AND: [
              {
                OR: [
                  { generalEmail: null },
                  {
                    contacts: {
                      none: {
                        contactType: "PERSON",
                        employmentStatus: "ACTIVE",
                        emailStatus: "VERIFIED",
                      },
                    },
                  },
                ],
              },
            ],
          }
        : {}),
    },
    select: {
      id: true,
      canonicalName: true,
      verificationStatus: true,
      baseFitScore: true,
    },
    orderBy: [{ baseFitScore: "desc" }, { updatedAt: "desc" }],
    take: limit * 4,
  });

  const filtered = candidates
    .filter((c) => !isNonTargetMncOrNoise(c.canonicalName))
    .sort((a, b) => {
      const provA =
        a.verificationStatus === "VERIFIED_GOV" || a.verificationStatus === "VERIFIED_BL" ? 0 : 1;
      const provB =
        b.verificationStatus === "VERIFIED_GOV" || b.verificationStatus === "VERIFIED_BL" ? 0 : 1;
      if (provA !== provB) return provA - provB;
      return b.baseFitScore - a.baseFitScore;
    })
    .slice(0, limit);

  const results: EnrichEntityContactsResult[] = [];
  let totalContactsCreated = 0;
  let totalContactsUpdated = 0;
  let totalVerifiedEmails = 0;
  let totalPersonContacts = 0;
  let totalDepartedMarked = 0;
  let hunterCacheHits = 0;
  let apolloCacheHits = 0;
  let totalEstimatedCostUsd = 0;

  for (const cand of filtered) {
    const res = await enrichEntityContactsWaterfall(prisma, cand.id, {
      hunterApiKey: options?.hunterApiKey,
      apolloApiKey: options?.apolloApiKey,
      freeWebsiteOnly: options?.freeWebsiteOnly,
      actorUserId: options?.actorUserId,
      fetchImpl: options?.fetchImpl,
      now: options?.now,
    });
    results.push(res);
    totalContactsCreated += res.contactsCreated;
    totalContactsUpdated += res.contactsUpdated;
    totalVerifiedEmails += res.verifiedEmailsCount;
    totalPersonContacts += res.personContactsCount;
    totalDepartedMarked += res.departedContactsMarked;
    if (res.hunterCacheHit) hunterCacheHits += 1;
    if (res.apolloCacheHit) apolloCacheHits += 1;
    totalEstimatedCostUsd = Number((totalEstimatedCostUsd + res.estimatedCostUsd).toFixed(6));
  }

  return {
    processedCount: results.length,
    totalContactsCreated,
    totalContactsUpdated,
    totalVerifiedEmails,
    totalPersonContacts,
    totalDepartedMarked,
    hunterCacheHits,
    apolloCacheHits,
    totalEstimatedCostUsd,
    results,
  };
}
