/**
 * Single-Chokepoint Local Antigravity Scheduled Cron CLI (Phase 2 — Milestone DB-2).
 *
 * Security Boundary (Part 4 §4.1):
 * - Scheduled AI conversations NEVER read `.env`, `prisma/schema.prisma`, or access Postgres directly.
 * - All DB claims, public web fetches, 5-layer anti-hallucination ingestion, and free gov syncs pass
 *   strictly through these 4 subcommands:
 *     1. `claim`      — atomic job_mutex + per-item IN_FLIGHT leases + 24h tmp pruning
 *     2. `fetch-page` — SSRF + SKIP_DOMAINS + Anti-CAPTCHA + HTML/Jina Reader (<= 12KB)
 *     3. `ingest`     — deterministic 5-Layer Anti-Hallucination & Quarantine Gate (HTTP verify ALWAYS ON in CLI)
 *     4. `sync-gov`   — job_mutex-guarded free government FDA & registry syncs
 *
 * Pure Node + tsx compatible (zero Next.js server-only guard).
 */

import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { evaluateAutomatedAiScreening } from "../src/lib/plan/core/ai-auto-screen";
import {
  API_CACHE_TTL_MS,
  BRAND_ALIAS_MAP,
  DEFAULT_JOB_MUTEX_PROVIDER,
  acquireItemLease,
  acquireJobMutex,
  completeItemLease,
  doesEmailMatchRootDomain,
  extractRegistrableDomain,
  extractThaiBrandsFromText,
  geocodeExportEntity,
  getAiTargetCountries,
  isCoordinateWithinCountry,
  isEvidenceStale,
  isFreeEmailDomain,
  isLocationStrictlyInCountry,
  isNonTargetMncOrNoise,
  isPlaceholderContactName,
  isPrivateOrLoopbackHost,
  isRoleInboxEmail,
  mergeEntityFields,
  normalizeBrandKey,
  normalizeEmail,
  normalizeEntityName,
  normalizePhoneE164,
  parseIsoDateStrict,
  recomputeExportEntityRollups,
  releaseJobMutex,
  resolveActiveEntityId,
  resolveOrCreateEntity,
  runAllFreeGovSyncs,
  upsertEntityContact,
  type FieldProvenanceMap,
  type GeocodeEntityInput,
  type GeocodeResult,
} from "../src/lib/plan/core";

export const AGENT_TMP_DIR = path.resolve(process.cwd(), ".export-agent-tmp");
export const MAX_FETCH_TEXT_BYTES = 12 * 1024; // 12KB cap for agent context
export const MAX_STRUCTURED_FINDINGS_BYTES = 16 * 1024; // 16KB Layer 1 cap
export const MAX_SUMMARY_TH_CHARS = 1500;
export const MAX_CITATIONS_PER_ITEM = 10;
export const MAX_HTTP_REDIRECTS = 3;

export const BRAND_DISCOVERY_COUNTRIES = [
  "PH",
  "VN",
  "AE",
  "SA",
  "ID",
  "AU",
  "MM",
  "LA",
  "JP",
  "TW",
  "KH",
  "HK",
  "US",
  "GB",
  "NG",
  "KR",
  "IN",
] as const;

export const COLD_START_THAI_BRANDS = [
  "carebeau",
  "lolane",
  "a bonne",
  "mistine",
  "cathy doll",
  "snail white",
  "scentio",
  "yoko",
  "khaokho talaypu",
  "madame heng",
] as const;

const PRIORITY_MARKETS_ORDER: Record<string, number> = {
  ID: 1,
  AU: 2,
  MM: 3,
  LA: 4,
  PH: 5,
  VN: 6,
  AE: 7,
  SA: 8,
  JP: 9,
  TW: 10,
  KH: 11,
  HK: 12,
  US: 13,
  GB: 14,
  NG: 15,
  MY: 16,
  SG: 17,
  KR: 18,
  IN: 19,
};

const HARD_CAPTCHA_HTML_REGEX =
  /cf-challenge|challenge-platform|verify you are human|attention required!\s*\|\s*cloudflare|just a moment\.\.\.|px-captcha|datadome/i;

const INTERSTITIAL_TITLE_OR_SHORT_TEXT_REGEX =
  /\b(just a moment|access denied|verify you are human)\b|attention required!\s*\|\s*cloudflare/i;

const EMBEDDED_CAPTCHA_WIDGET_REGEX = /g-recaptcha|h-captcha|cf-turnstile/i;

const CAPTCHA_WIDGET_SHORT_PAGE_THRESHOLD = 600;

const SOFT_404_REGEX =
  /\b(404\s*(not\s*found|error)|page\s+not\s+found|error\s+404|domain\s+(is\s+)?for\s+sale|buy\s+this\s+domain|account\s+suspended|website\s+coming\s+soon)\b/i;

const INTERNAL_LINK_HINT_REGEX =
  /\/(about|about-us|brands?|contact|contact-us|products?|catalog|catalogue|distribut|wholesale|partner|company|our-brands)\b/i;

const STATIC_ASSET_PATH_REGEX =
  /\.(?:css|js|png|jpe?g|svg|webp|gif|ico|woff2?|pdf)$/i;

const GENERIC_CONTENT_TOKENS = new Set([
  "inc",
  "ltd",
  "llc",
  "corp",
  "pte",
  "sdn",
  "bhd",
  "co",
  "company",
  "trading",
  "beauty",
  "cosmetic",
  "cosmetics",
  "group",
  "international",
  "distribution",
  "distributor",
  "wholesale",
  "supply",
  "supplies",
  "enterprise",
  "enterprises",
  "official",
  "store",
  "shop",
  "the",
  "and",
  "for",
]);

export const PRIORITY_RESEARCH_QUEUE_CUTOFF = new Date("1971-01-01T00:00:00.000Z");

export type AgentJobType =
  | "brand_importer_discovery"
  | "website_deep_audit"
  | "contact_catalog_verify"
  | "deep_company_research";

const JOB_TO_RESEARCH_TYPE: Record<AgentJobType, string> = {
  brand_importer_discovery: "BRAND_IMPORTER_LOOKUP",
  website_deep_audit: "WEBSITE_DEEP_AUDIT",
  contact_catalog_verify: "CONTACT_CATALOG_VERIFY",
  deep_company_research: "DEEP_COMPANY_RESEARCH",
};

// ============================================================================
// 1. Safe Public Web Fetcher (`fetchPageForAgent` + Layer 2 Citation Verifier)
// ============================================================================

export interface FetchedPageResult {
  status:
    | "OK"
    | "BLOCKED_CAPTCHA"
    | "REJECTED_SSRF"
    | "REJECTED_SKIP_DOMAIN"
    | "DEAD_URL"
    | "SOFT_404"
    | "ERROR";
  url: string;
  finalUrl: string;
  rootDomain: string | null;
  httpStatus: number | null;
  title: string | null;
  publishedDate: string | null;
  text: string;
  internalLinks: string[];
  publicEmails: string[];
  publicPhones: string[];
  usedJinaReader: boolean;
  followedContactUrl?: string | null;
  reason?: string;
}

export interface CitationVerificationResult {
  url: string;
  finalUrl: string | null;
  rootDomain: string | null;
  ok: boolean;
  reason?:
    | "INVALID_URL"
    | "SSRF_BLOCKED"
    | "MARKETPLACE_ONLY_CITATION"
    | "BLOCKED_CAPTCHA"
    | "DEAD_URL_404"
    | "SOFT_404"
    | "CITATION_CONTENT_MISMATCH";
  httpStatus?: number | null;
  publishedDate?: Date | null;
  title?: string | null;
  matchedBrand?: boolean;
}

export type CitationVerifierFn = (
  url: string,
  expectedTokens: string[],
  brandTokens?: string[]
) => Promise<CitationVerificationResult>;

function truncateUtf8(text: string, maxBytes: number): string {
  const buf = Buffer.from(text, "utf8");
  if (buf.length <= maxBytes) return text;
  let end = maxBytes;
  while (end > 0 && (buf[end] & 0xc0) === 0x80) end -= 1;
  return buf.subarray(0, end).toString("utf8");
}

function validatePublicHttpUrl(rawUrl: string): {
  parsed: URL | null;
  rootDomain: string | null;
  rejectStatus?: "REJECTED_SSRF" | "REJECTED_SKIP_DOMAIN" | "ERROR";
  reason?: string;
} {
  const trimmed = rawUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { parsed: null, rootDomain: null, rejectStatus: "ERROR", reason: "INVALID_URL" };
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return {
      parsed: null,
      rootDomain: null,
      rejectStatus: "ERROR",
      reason: "DISALLOWED_PROTOCOL",
    };
  }

  if (isPrivateOrLoopbackHost(parsed.hostname)) {
    return {
      parsed: null,
      rootDomain: null,
      rejectStatus: "REJECTED_SSRF",
      reason: "PRIVATE_OR_LOOPBACK",
    };
  }

  const dom = extractRegistrableDomain(trimmed);
  if (!dom.domain) {
    const isSsrf = dom.reason === "PRIVATE_OR_LOOPBACK" || dom.reason === "IP_ADDRESS";
    return {
      parsed: null,
      rootDomain: null,
      rejectStatus: isSsrf ? "REJECTED_SSRF" : "REJECTED_SKIP_DOMAIN",
      reason: dom.reason ?? "SKIP_DOMAIN",
    };
  }

  return { parsed, rootDomain: dom.domain };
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

function extractMetaPublishedDate(html: string, lastModifiedHeader: string | null): Date | null {
  const patterns = [
    /<meta[^>]+(?:property|name)=["'](?:article:published_time|article:modified_time|og:updated_time|pubdate|publishdate|date|DC\.date\.issued)["'][^>]+content=["']([^"']+)["']/i,
    /<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["'](?:article:published_time|article:modified_time|og:updated_time|pubdate|publishdate|date)["']/i,
    /<time[^>]+datetime=["']([^"']+)["']/i,
  ];
  for (const rx of patterns) {
    const m = rx.exec(html);
    if (m?.[1]) {
      const parsed = parseIsoDateStrict(m[1].trim());
      if (parsed) return parsed;
    }
  }
  if (lastModifiedHeader) {
    const d = new Date(lastModifiedHeader);
    if (!Number.isNaN(d.getTime())) {
      const iso = d.toISOString().slice(0, 10);
      const parsed = parseIsoDateStrict(iso);
      if (parsed) return parsed;
    }
  }
  return null;
}

export function isCaptchaOrAntiBotChallenge(opts: {
  httpStatus: number | null;
  cfMitigated?: string | null;
  bodyText?: string;
  visibleText?: string;
}): boolean {
  if (opts.httpStatus === 403 || opts.httpStatus === 429 || opts.httpStatus === 503) {
    return true;
  }
  if (opts.cfMitigated) {
    return true;
  }
  const body = opts.bodyText ?? "";
  if (!body) {
    return false;
  }
  if (HARD_CAPTCHA_HTML_REGEX.test(body)) {
    return true;
  }
  const title = extractHtmlTitle(body);
  if (title && INTERSTITIAL_TITLE_OR_SHORT_TEXT_REGEX.test(title)) {
    return true;
  }
  const visible = opts.visibleText ?? stripHtmlToVisibleText(body);
  if (
    visible.length < CAPTCHA_WIDGET_SHORT_PAGE_THRESHOLD &&
    INTERSTITIAL_TITLE_OR_SHORT_TEXT_REGEX.test(visible)
  ) {
    return true;
  }
  if (EMBEDDED_CAPTCHA_WIDGET_REGEX.test(body)) {
    // Only treat embedded form widget tokens (g-recaptcha/h-captcha/cf-turnstile) as a
    // CAPTCHA gate on non-200 responses or short interstitial pages (< 600 visible chars).
    if (opts.httpStatus !== 200 || visible.length < CAPTCHA_WIDGET_SHORT_PAGE_THRESHOLD) {
      return true;
    }
  }
  return false;
}

export function extractInternalLinks(html: string, baseUrl: string, rootDomain: string): string[] {
  const out = new Set<string>();
  const hrefRegex = /href=["']([^"'#]+)["']/gi;
  let match: RegExpExecArray | null;
  while ((match = hrefRegex.exec(html)) !== null && out.size < 12) {
    const rawHref = match[1].trim();
    if (!rawHref || rawHref.startsWith("mailto:") || rawHref.startsWith("tel:") || rawHref.startsWith("javascript:")) {
      continue;
    }
    try {
      const resolved = new URL(rawHref, baseUrl);
      if (resolved.protocol !== "http:" && resolved.protocol !== "https:") continue;
      if (STATIC_ASSET_PATH_REGEX.test(resolved.pathname)) continue;
      if (!INTERNAL_LINK_HINT_REGEX.test(resolved.pathname)) continue;
      const dom = extractRegistrableDomain(resolved.toString());
      if (dom.domain === rootDomain) {
        out.add(resolved.toString());
      }
    } catch {
      // Ignore malformed relative hrefs
    }
  }
  return Array.from(out);
}

export function extractPublicContactsFromText(
  text: string,
  rootDomain: string,
  visibleTextForLocalPhones?: string
): { emails: string[]; phones: string[] } {
  const emailMatches = text.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g) ?? [];
  const emails = new Set<string>();
  for (const raw of emailMatches) {
    const norm = normalizeEmail(raw);
    if (!norm) continue;
    if (/\.(?:png|jpe?g|gif|svg|webp|ico|css|js)$/i.test(norm)) continue;
    if (isFreeEmailDomain(norm)) continue;
    if (!doesEmailMatchRootDomain(norm, rootDomain)) continue;
    emails.add(norm);
    if (emails.size >= 10) break;
  }

  const phones = new Set<string>();
  const addPhone = (raw: string) => {
    const cleaned = raw.replace(/\s+/g, " ").trim();
    if (!cleaned || /^(?:19|20)\d{2}[-/.]\d{1,2}[-/.]\d{1,2}$/.test(cleaned)) return;
    const digits = cleaned.replace(/\D/g, "");
    if (digits.length < 8 || digits.length > 15) return;
    if (cleaned.length >= 8 && cleaned.length <= 24 && phones.size < 10) {
      phones.add(cleaned);
    }
  };

  // 1. tel: links in raw HTML/text
  const telRegex = /href=["']tel:([^"']+)["']/gi;
  let telMatch: RegExpExecArray | null;
  while ((telMatch = telRegex.exec(text)) !== null) {
    addPhone(telMatch[1]);
  }

  // 2. International +-prefixed phones
  const intlPhoneMatches = text.match(/\+\d[\d\s\-().]{7,18}\d/g) ?? [];
  for (const raw of intlPhoneMatches) {
    addPhone(raw);
  }

  // 3. Local non-+ formats in visible text (e.g. `(65) 6287 6454`, `03-6137 1177`, `(02) 8888-1234`)
  const localSource = visibleTextForLocalPhones ?? stripHtmlToVisibleText(text);
  const localPhoneMatches =
    localSource.match(
      /(?<![\d/])(?:\(\d{2,4}\)\s*\d{3,4}[\s-]?\d{3,4}|\b0\d{1,3}[\s-]\d{3,4}[\s-]?\d{3,4})(?![\d/])/g
    ) ?? [];
  for (const raw of localPhoneMatches) {
    addPhone(raw);
  }

  return { emails: Array.from(emails), phones: Array.from(phones) };
}

async function safeManualRedirectFetch(
  rawUrl: string,
  opts: { method: "HEAD" | "GET"; timeoutMs: number }
): Promise<{
  ok: boolean;
  blockedCaptcha?: boolean;
  rejectStatus?: "REJECTED_SSRF" | "REJECTED_SKIP_DOMAIN" | "ERROR";
  reason?: string;
  httpStatus: number | null;
  finalUrl: string;
  rootDomain: string | null;
  bodyText: string;
  lastModified: string | null;
  contentType: string | null;
}> {
  let currentUrl = rawUrl.trim();
  let lastRootDomain: string | null = null;

  for (let hop = 0; hop <= MAX_HTTP_REDIRECTS; hop++) {
    const check = validatePublicHttpUrl(currentUrl);
    if (!check.parsed || !check.rootDomain) {
      return {
        ok: false,
        rejectStatus: check.rejectStatus ?? "ERROR",
        reason: check.reason,
        httpStatus: null,
        finalUrl: currentUrl,
        rootDomain: null,
        bodyText: "",
        lastModified: null,
        contentType: null,
      };
    }
    lastRootDomain = check.rootDomain;

    let res: Response;
    try {
      res = await fetch(currentUrl, {
        method: opts.method,
        redirect: "manual",
        cache: "no-store",
        signal: AbortSignal.timeout(opts.timeoutMs),
        headers: {
          "User-Agent": "Mozilla/5.0 (compatible; SBInterlabExportResearch/2.1)",
          Accept: "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5",
        },
      });
    } catch (err) {
      return {
        ok: false,
        reason: err instanceof Error ? err.name : "FETCH_FAILED",
        httpStatus: null,
        finalUrl: currentUrl,
        rootDomain: lastRootDomain,
        bodyText: "",
        lastModified: null,
        contentType: null,
      };
    }

    // Check redirect hop manually (validating target SSRF & SKIP_DOMAINS on next loop iteration!)
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get("location");
      if (!loc) {
        return {
          ok: false,
          reason: "REDIRECT_NO_LOCATION",
          httpStatus: res.status,
          finalUrl: currentUrl,
          rootDomain: lastRootDomain,
          bodyText: "",
          lastModified: null,
          contentType: null,
        };
      }
      if (hop === MAX_HTTP_REDIRECTS) {
        return {
          ok: false,
          reason: "TOO_MANY_REDIRECTS",
          httpStatus: res.status,
          finalUrl: currentUrl,
          rootDomain: lastRootDomain,
          bodyText: "",
          lastModified: null,
          contentType: null,
        };
      }
      try {
        currentUrl = new URL(loc, currentUrl).toString();
      } catch {
        return {
          ok: false,
          reason: "INVALID_REDIRECT_URL",
          httpStatus: res.status,
          finalUrl: currentUrl,
          rootDomain: lastRootDomain,
          bodyText: "",
          lastModified: null,
          contentType: null,
        };
      }
      continue;
    }

    const cfMitigated = res.headers.get("cf-mitigated");
    const contentType = res.headers.get("content-type");
    const isTextReadableMime =
      !contentType ||
      /^(?:text\/(?:html|plain|xml)|application\/(?:xhtml\+xml|xml|json))/i.test(
        contentType.trim()
      );

    if (opts.method === "GET" && !isTextReadableMime) {
      await res.body?.cancel().catch(() => {});
      return {
        ok: false,
        reason: "UNSUPPORTED_BINARY_CONTENT_TYPE",
        httpStatus: res.status,
        finalUrl: currentUrl,
        rootDomain: lastRootDomain,
        bodyText: "",
        lastModified: res.headers.get("last-modified"),
        contentType,
      };
    }

    const bodyText = opts.method === "GET" ? (await res.text()).slice(0, 250_000) : "";

    if (
      isCaptchaOrAntiBotChallenge({
        httpStatus: res.status,
        cfMitigated,
        bodyText,
      })
    ) {
      return {
        ok: false,
        blockedCaptcha: true,
        reason: "BLOCKED_CAPTCHA",
        httpStatus: res.status,
        finalUrl: currentUrl,
        rootDomain: lastRootDomain,
        bodyText: "",
        lastModified: res.headers.get("last-modified"),
        contentType,
      };
    }

    return {
      ok: res.status >= 200 && res.status < 400,
      httpStatus: res.status,
      finalUrl: currentUrl,
      rootDomain: lastRootDomain,
      bodyText,
      lastModified: res.headers.get("last-modified"),
      contentType,
    };
  }

  return {
    ok: false,
    reason: "TOO_MANY_REDIRECTS",
    httpStatus: null,
    finalUrl: currentUrl,
    rootDomain: lastRootDomain,
    bodyText: "",
    lastModified: null,
    contentType: null,
  };
}

/**
 * Safe public web page fetcher for `export-job:fetch-page`:
 * - Enforces http/https, SSRF block, SKIP_DOMAINS block across <= 3 redirects
 * - Detects CAPTCHA / 403 / 429 / 503 / cf-mitigated and stops cleanly (NEVER bypasses!)
 * - Falls back to public `r.jina.ai` for JS/SPA pages (< 200 visible chars, non-CAPTCHA)
 * - Caps output text strictly <= 12KB
 */
export async function fetchPageForAgent(rawUrl: string): Promise<FetchedPageResult> {
  const fetched = await safeManualRedirectFetch(rawUrl, { method: "GET", timeoutMs: 8000 });

  if (fetched.rejectStatus) {
    return {
      status: fetched.rejectStatus,
      url: rawUrl,
      finalUrl: fetched.finalUrl,
      rootDomain: null,
      httpStatus: null,
      title: null,
      publishedDate: null,
      text: "",
      internalLinks: [],
      publicEmails: [],
      publicPhones: [],
      usedJinaReader: false,
      reason: fetched.reason,
    };
  }

  if (fetched.blockedCaptcha) {
    return {
      status: "BLOCKED_CAPTCHA",
      url: rawUrl,
      finalUrl: fetched.finalUrl,
      rootDomain: fetched.rootDomain,
      httpStatus: fetched.httpStatus,
      title: null,
      publishedDate: null,
      text: "",
      internalLinks: [],
      publicEmails: [],
      publicPhones: [],
      usedJinaReader: false,
      reason: "BLOCKED_CAPTCHA",
    };
  }

  if (!fetched.ok || !fetched.rootDomain) {
    return {
      status: "DEAD_URL",
      url: rawUrl,
      finalUrl: fetched.finalUrl,
      rootDomain: fetched.rootDomain,
      httpStatus: fetched.httpStatus,
      title: null,
      publishedDate: null,
      text: "",
      internalLinks: [],
      publicEmails: [],
      publicPhones: [],
      usedJinaReader: false,
      reason: fetched.reason ?? `HTTP_${fetched.httpStatus ?? "ERR"}`,
    };
  }

  const title = extractHtmlTitle(fetched.bodyText);
  const pubDate = extractMetaPublishedDate(fetched.bodyText, fetched.lastModified);
  let visibleText = stripHtmlToVisibleText(fetched.bodyText);
  const internalLinks = extractInternalLinks(fetched.bodyText, fetched.finalUrl, fetched.rootDomain);

  if (title && SOFT_404_REGEX.test(title)) {
    return {
      status: "SOFT_404",
      url: rawUrl,
      finalUrl: fetched.finalUrl,
      rootDomain: fetched.rootDomain,
      httpStatus: fetched.httpStatus,
      title,
      publishedDate: pubDate?.toISOString().slice(0, 10) ?? null,
      text: "",
      internalLinks: [],
      publicEmails: [],
      publicPhones: [],
      usedJinaReader: false,
      reason: "SOFT_404",
    };
  }

  let usedJinaReader = false;

  // SPA fallback via public r.jina.ai ONLY when HTTP 200 HTML has < 200 visible chars and NO CAPTCHA
  if (visibleText.length < 200) {
    try {
      const jinaUrl = `https://r.jina.ai/${fetched.finalUrl}`;
      const jinaRes = await fetch(jinaUrl, {
        method: "GET",
        cache: "no-store",
        signal: AbortSignal.timeout(10_000),
        headers: {
          Accept: "text/plain",
          "X-Return-Format": "markdown",
        },
      });
      if (jinaRes.status === 403 || jinaRes.status === 429 || jinaRes.status === 503) {
        return {
          status: "BLOCKED_CAPTCHA",
          url: rawUrl,
          finalUrl: fetched.finalUrl,
          rootDomain: fetched.rootDomain,
          httpStatus: jinaRes.status,
          title,
          publishedDate: pubDate?.toISOString().slice(0, 10) ?? null,
          text: "",
          internalLinks,
          publicEmails: [],
          publicPhones: [],
          usedJinaReader: false,
          reason: "BLOCKED_CAPTCHA",
        };
      }
      if (jinaRes.ok) {
        const jinaText = (await jinaRes.text()).trim();
        if (
          isCaptchaOrAntiBotChallenge({
            httpStatus: jinaRes.status,
            cfMitigated: jinaRes.headers.get("cf-mitigated"),
            bodyText: jinaText,
            visibleText: jinaText,
          })
        ) {
          return {
            status: "BLOCKED_CAPTCHA",
            url: rawUrl,
            finalUrl: fetched.finalUrl,
            rootDomain: fetched.rootDomain,
            httpStatus: 403,
            title,
            publishedDate: pubDate?.toISOString().slice(0, 10) ?? null,
            text: "",
            internalLinks,
            publicEmails: [],
            publicPhones: [],
            usedJinaReader: false,
            reason: "BLOCKED_CAPTCHA",
          };
        }
        if (jinaText.length > visibleText.length) {
          visibleText = jinaText;
          usedJinaReader = true;
        }
      }
    } catch {
      // Keep original HTML text if Jina Reader times out
    }
  }

  let { emails, phones } = extractPublicContactsFromText(
    `${fetched.bodyText.slice(0, 80_000)} ${visibleText}`,
    fetched.rootDomain,
    visibleText
  );

  let followedContactUrl: string | null = null;
  // Auto-follow at most 1 /contact link when a non-contact page/homepage lacks corporate email
  if (emails.length === 0) {
    let isAlreadyContactPage = false;
    try {
      isAlreadyContactPage = /\/contact(?:-us)?(?:\/|$|\?|\.)/i.test(
        new URL(fetched.finalUrl).pathname
      );
    } catch {
      isAlreadyContactPage = false;
    }

    if (!isAlreadyContactPage) {
      const contactCandidate = internalLinks.find((link) => {
        try {
          return /\/contact(?:-us)?(?:\/|$|\?|\.)/i.test(new URL(link).pathname);
        } catch {
          return false;
        }
      });

      if (contactCandidate) {
        const contactRes = await safeManualRedirectFetch(contactCandidate, {
          method: "GET",
          timeoutMs: 6000,
        });
        if (
          contactRes.ok &&
          !contactRes.blockedCaptcha &&
          contactRes.rootDomain === fetched.rootDomain
        ) {
          followedContactUrl = contactRes.finalUrl;
          const contactVisible = stripHtmlToVisibleText(contactRes.bodyText);
          const contactExtracted = extractPublicContactsFromText(
            `${contactRes.bodyText.slice(0, 80_000)} ${contactVisible}`,
            fetched.rootDomain,
            contactVisible
          );
          emails = Array.from(new Set([...emails, ...contactExtracted.emails])).slice(0, 10);
          phones = Array.from(new Set([...phones, ...contactExtracted.phones])).slice(0, 10);
          if (contactVisible.length > 0) {
            visibleText = `${visibleText}\n\n[Contact Page: ${contactRes.finalUrl}] ${contactVisible.slice(0, 2500)}`;
          }
        }
      }
    }
  }

  const cappedText = truncateUtf8(visibleText, MAX_FETCH_TEXT_BYTES);

  return {
    status: "OK",
    url: rawUrl,
    finalUrl: fetched.finalUrl,
    rootDomain: fetched.rootDomain,
    httpStatus: fetched.httpStatus,
    title,
    publishedDate: pubDate?.toISOString().slice(0, 10) ?? null,
    text: cappedText,
    internalLinks,
    publicEmails: emails,
    publicPhones: phones,
    usedJinaReader,
    ...(followedContactUrl ? { followedContactUrl } : {}),
  };
}

function buildExpectedContentTokens(parts: Array<string | null | undefined>): string[] {
  const tokens = new Set<string>();
  for (const part of parts) {
    if (!part) continue;
    const norm = normalizeEntityName(part);
    const rawWords = `${part} ${norm}`
      .toLowerCase()
      .split(/[^a-z0-9\u0600-\u06ff\u0e00-\u0e7f\u3040-\u30ff\u4e00-\u9fff]+/i)
      .map((w) => w.trim())
      .filter((w) => w.length >= 3 && !GENERIC_CONTENT_TOKENS.has(w));
    for (const w of rawWords) tokens.add(w);
  }
  return Array.from(tokens);
}

function foldForBrandMatch(input: string): string {
  return input
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/['’`´]/g, "")
    .replace(/[^a-z0-9\u0600-\u06ff\u0e00-\u0e7f\u3040-\u30ff\u4e00-\u9fff]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Builds canonical brand & alias tokens used to verify that at least one fetched citation
 * actually mentions the target `brandQuery` (preventing unsubstantiated homepage-only brand links).
 */
export function buildBrandMatchTokens(brandQuery: string | null | undefined): string[] {
  if (!brandQuery || !brandQuery.trim()) return [];
  const tokens = new Set<string>();
  const add = (raw: string | null | undefined) => {
    if (!raw) return;
    const folded = foldForBrandMatch(raw);
    if (folded.length >= 3) {
      tokens.add(folded);
      const collapsed = folded.replace(/\s+/g, "");
      if (collapsed.length >= 5) tokens.add(collapsed);
    }
  };

  add(brandQuery);
  const norm = normalizeBrandKey(brandQuery);
  add(norm);

  if (norm) {
    for (const [aliasKey, canonical] of Object.entries(BRAND_ALIAS_MAP)) {
      if (canonical === norm) {
        add(aliasKey);
      }
    }
  }

  return Array.from(tokens);
}

/**
 * Strictly checks whether `haystack` (URL + title + visible page text) contains any target brand token
 * on alphanumeric word boundaries (preventing `"yoko"` -> `"yokohama"` substring false positives).
 */
export function matchesBrandTokensInText(brandTokens: string[], haystack: string): boolean {
  if (brandTokens.length === 0) return true;
  const foldedHaystack = foldForBrandMatch(haystack);
  if (!foldedHaystack) return false;

  for (const token of brandTokens) {
    const pattern = token
      .split(/\s+/)
      .filter(Boolean)
      .map(escapeRegExp)
      .join("[\\s-]+");
    if (!pattern) continue;
    const rx = new RegExp(`(?<![a-z0-9])${pattern}(?![a-z0-9])`, "i");
    if (rx.test(foldedHaystack)) return true;
  }
  return false;
}

/**
 * Production Layer 2 citation verifier (ALWAYS used by CLI `ingest` — zero bypass flag!).
 * Runs HEAD (6s timeout) -> GET (6s timeout) verifying SSRF, SKIP_DOMAINS across <=3 redirects,
 * HTTP 200–399, anti-CAPTCHA, soft-404, company/brand token presence, and target brand mention.
 */
export async function verifyCitationLive(
  rawUrl: string,
  expectedTokens: string[],
  brandTokens?: string[]
): Promise<CitationVerificationResult> {
  const check = validatePublicHttpUrl(rawUrl);
  if (!check.parsed || !check.rootDomain) {
    return {
      url: rawUrl,
      finalUrl: null,
      rootDomain: null,
      ok: false,
      reason:
        check.rejectStatus === "REJECTED_SSRF"
          ? "SSRF_BLOCKED"
          : check.rejectStatus === "REJECTED_SKIP_DOMAIN"
            ? "MARKETPLACE_ONLY_CITATION"
            : "INVALID_URL",
    };
  }

  // Fast HEAD probe first (6s timeout, <= 3 redirects)
  const headRes = await safeManualRedirectFetch(rawUrl, { method: "HEAD", timeoutMs: 6000 });
  if (headRes.rejectStatus) {
    return {
      url: rawUrl,
      finalUrl: headRes.finalUrl,
      rootDomain: null,
      ok: false,
      reason:
        headRes.rejectStatus === "REJECTED_SSRF"
          ? "SSRF_BLOCKED"
          : "MARKETPLACE_ONLY_CITATION",
    };
  }
  if (headRes.blockedCaptcha) {
    return {
      url: rawUrl,
      finalUrl: headRes.finalUrl,
      rootDomain: headRes.rootDomain,
      ok: false,
      httpStatus: headRes.httpStatus,
      reason: "BLOCKED_CAPTCHA",
    };
  }
  if (headRes.httpStatus === 404 || headRes.httpStatus === 410) {
    return {
      url: rawUrl,
      finalUrl: headRes.finalUrl,
      rootDomain: headRes.rootDomain,
      ok: false,
      httpStatus: headRes.httpStatus,
      reason: "DEAD_URL_404",
    };
  }

  // GET for content verification, soft-404, CAPTCHA HTML check, and publish date extraction
  const getRes = await safeManualRedirectFetch(headRes.finalUrl, { method: "GET", timeoutMs: 6000 });
  if (getRes.rejectStatus) {
    return {
      url: rawUrl,
      finalUrl: getRes.finalUrl,
      rootDomain: null,
      ok: false,
      reason:
        getRes.rejectStatus === "REJECTED_SSRF"
          ? "SSRF_BLOCKED"
          : "MARKETPLACE_ONLY_CITATION",
    };
  }
  if (getRes.blockedCaptcha) {
    return {
      url: rawUrl,
      finalUrl: getRes.finalUrl,
      rootDomain: getRes.rootDomain,
      ok: false,
      httpStatus: getRes.httpStatus,
      reason: "BLOCKED_CAPTCHA",
    };
  }
  if (!getRes.ok || !getRes.rootDomain) {
    return {
      url: rawUrl,
      finalUrl: getRes.finalUrl,
      rootDomain: getRes.rootDomain,
      ok: false,
      httpStatus: getRes.httpStatus,
      reason: "DEAD_URL_404",
    };
  }

  const title = extractHtmlTitle(getRes.bodyText);
  const visible = stripHtmlToVisibleText(getRes.bodyText);
  if ((title && SOFT_404_REGEX.test(title)) || (visible.length < 400 && SOFT_404_REGEX.test(visible))) {
    return {
      url: rawUrl,
      finalUrl: getRes.finalUrl,
      rootDomain: getRes.rootDomain,
      ok: false,
      httpStatus: getRes.httpStatus,
      reason: "SOFT_404",
    };
  }

  // Verify at least one meaningful token from company name or brand appears in title/text/URL
  const haystackRaw = `${getRes.finalUrl} ${title ?? ""} ${visible.slice(0, 40_000)}`;
  if (expectedTokens.length > 0) {
    const haystack = haystackRaw.toLowerCase();
    const matched = expectedTokens.some((tok) => haystack.includes(tok));
    if (!matched) {
      return {
        url: rawUrl,
        finalUrl: getRes.finalUrl,
        rootDomain: getRes.rootDomain,
        ok: false,
        httpStatus: getRes.httpStatus,
        reason: "CITATION_CONTENT_MISMATCH",
      };
    }
  }

  const matchedBrand =
    brandTokens && brandTokens.length > 0
      ? matchesBrandTokensInText(brandTokens, haystackRaw)
      : undefined;

  const publishedDate = extractMetaPublishedDate(getRes.bodyText, getRes.lastModified);
  return {
    url: rawUrl,
    finalUrl: getRes.finalUrl,
    rootDomain: getRes.rootDomain,
    ok: true,
    httpStatus: getRes.httpStatus,
    publishedDate,
    title,
    matchedBrand,
  };
}

// ============================================================================
// 2. Subcommand: `claim` (Job Mutex + Per-Item IN_FLIGHT Leases + 24h Pruning)
// ============================================================================

export function pruneStaleAgentTmpFiles(dir: string = AGENT_TMP_DIR, maxAgeHours: number = 24): number {
  fs.mkdirSync(dir, { recursive: true });
  const cutoffMs = Date.now() - maxAgeHours * 60 * 60 * 1000;
  let pruned = 0;
  for (const name of fs.readdirSync(dir)) {
    if (!name.endsWith(".json")) continue;
    const full = path.join(dir, name);
    try {
      const stat = fs.statSync(full);
      if (stat.isFile() && stat.mtimeMs < cutoffMs) {
        fs.unlinkSync(full);
        pruned += 1;
      }
    } catch {
      // Ignore transient unlink races
    }
  }
  return pruned;
}

export interface ClaimedAgentItem {
  itemKey: string;
  cacheEntryId: string;
  lockToken: string;
  countryCode: string;
  entityId?: string;
  canonicalName?: string;
  website?: string | null;
  rootDomain?: string | null;
  verificationStatus?: string;
  normalizedBrand?: string;
  sampleTitles?: string[];
  samplePlatforms?: string[];
}

export interface IngestSchemaHint {
  writePathTemplate: string;
  topLevelKeys: string[];
  requiredItemKeys: string[];
  jobSpecificItemKeys: string[];
  optionalItemKeys: string[];
  emptyOrBlockedReporting: {
    noResult: string;
    blockedCaptcha: string;
  };
  enums: {
    entityRole: readonly string[];
    factoryFit: readonly string[];
    contactType: readonly string[];
    contactDepartment: readonly string[];
  };
  contactItemKeys: string[];
}

export function buildIngestSchemaHint(jobType: AgentJobType): IngestSchemaHint {
  return {
    writePathTemplate: `${AGENT_TMP_DIR}/<runId>.json`,
    topLevelKeys: ["runId", "jobType", "jobMutexLockToken", "items"],
    requiredItemKeys: [
      "itemKey",
      "cacheEntryId",
      "lockToken",
      "countryCode",
      "summaryTh",
      "citations",
    ],
    jobSpecificItemKeys:
      jobType === "brand_importer_discovery"
        ? ["brandQuery (copy from claimed normalizedBrand)", "companyName", "website"]
        : ["entityId (copy from claimed entityId)", "companyName", "website"],
    optionalItemKeys: [
      "phone",
      "address",
      "city",
      "generalEmail",
      "entityRole",
      "factoryFit",
      "obmFit",
      "oemFit",
      "carriedBrands",
      "aiOrigins",
      "evidencePublishedAt (YYYY-MM-DD|null)",
      "confidenceScore (0..100, capped <=75)",
      "contacts",
      "noResult",
      "blockedCaptcha",
    ],
    emptyOrBlockedReporting: {
      noResult:
        "Set noResult: true, citations: [], and non-empty summaryTh when no verified non-marketplace importer/info is found -> logs NO_VERIFIED_IMPORTER_FOUND.",
      blockedCaptcha:
        "Set blockedCaptcha: true, noResult: true, citations: [], and non-empty summaryTh when blocked by CAPTCHA/403/429/503 (never bypass!) -> logs BLOCKED_CAPTCHA.",
    },
    enums: {
      entityRole: [
        "IMPORTER_DISTRIBUTOR",
        "RETAIL_CHAIN",
        "WHOLESALER",
        "SALON_EQUIPMENT",
        "BRAND_OWNER",
        "UNCLEAR",
      ],
      factoryFit: ["HIGH", "MEDIUM", "LOW", "UNKNOWN"],
      contactType: ["PERSON", "ROLE_INBOX"],
      contactDepartment: ["PROCUREMENT", "EXECUTIVE", "COMMERCIAL", "BRAND", "REGULATORY", "SUPPORT"],
    },
    contactItemKeys: [
      "contactType",
      "fullName",
      "jobTitle",
      "department",
      "email",
      "phone",
      "linkedinUrl",
    ],
  };
}

export interface ClaimWorkResult {
  runId: string | null;
  jobType: AgentJobType;
  jobMutexLockToken: string | null;
  skippedBusy: boolean;
  skippedNoTargetCountries?: boolean;
  targetCountries?: string[];
  prunedTmpFiles: number;
  claimedCount: number;
  items: ClaimedAgentItem[];
  ingestSchemaHint: IngestSchemaHint;
}

export async function claimAgentWork(
  prisma: PrismaClient,
  args: {
    jobType: AgentJobType;
    limit?: number;
    countryCode?: string | null;
    provider?: string;
    tmpDir?: string;
  }
): Promise<ClaimWorkResult> {
  const provider = args.provider ?? DEFAULT_JOB_MUTEX_PROVIDER;
  const limit = Math.max(1, Math.min(20, Math.floor(args.limit ?? 5)));
  const countryFilter = args.countryCode ? args.countryCode.trim().toUpperCase() : null;
  const prunedTmpFiles = pruneStaleAgentTmpFiles(args.tmpDir ?? AGENT_TMP_DIR);
  const ingestSchemaHint = buildIngestSchemaHint(args.jobType);

  const mutex = await acquireJobMutex(prisma, args.jobType, 15, provider);
  if (!mutex.acquired || !mutex.lockToken) {
    return {
      runId: null,
      jobType: args.jobType,
      jobMutexLockToken: null,
      skippedBusy: true,
      prunedTmpFiles,
      claimedCount: 0,
      items: [],
      ingestSchemaHint,
    };
  }

  const runId = `${args.jobType}_${Date.now()}_${randomUUID().slice(0, 8)}`;
  const items: ClaimedAgentItem[] = [];

  try {
    // Strict Fail-Closed Target Country Scope:
    // - If CLI / caller explicitly passes `--country XX`, honor that single country directly.
    // - Otherwise (unattended Local AI Cron sidecars), read the explicit user-selected
    //   `aiTargetCountries` list from `/plan`. If empty (`[]`), claim 0 items and stop cleanly.
    const scopedTargetCountries: string[] = countryFilter
      ? [countryFilter]
      : (await getAiTargetCountries(prisma)).countries;

    if (scopedTargetCountries.length === 0) {
      await releaseJobMutex(prisma, args.jobType, mutex.lockToken, provider);
      return {
        runId: null,
        jobType: args.jobType,
        jobMutexLockToken: null,
        skippedBusy: false,
        skippedNoTargetCountries: true,
        targetCountries: [],
        prunedTmpFiles,
        claimedCount: 0,
        items: [],
        ingestSchemaHint,
      };
    }

    if (args.jobType === "brand_importer_discovery") {
      const targetCountries = scopedTargetCountries;

      const [listings, approvedLinks, entityCountsRaw] = await Promise.all([
        prisma.exportMarketListing.findMany({
          where: {
            countryCode: { in: targetCountries },
          },
          select: {
            countryCode: true,
            normalizedBrand: true,
            title: true,
            platform: true,
          },
          orderBy: { fetchedAt: "desc" },
        }),
        prisma.exportCountryBrandEntity.findMany({
          where: {
            countryCode: { in: targetCountries },
            reviewStatus: "APPROVED",
            isActive: true,
          },
          select: { countryCode: true, normalizedBrand: true },
        }),
        prisma.exportEntity.groupBy({
          by: ["countryCode"],
          where: {
            countryCode: { in: targetCountries },
            status: "ACTIVE",
            verificationStatus: { not: "REJECTED" },
          },
          _count: { id: true },
        }),
      ]);

      const entityCountByCountry = new Map<string, number>();
      for (const row of entityCountsRaw) {
        entityCountByCountry.set(row.countryCode.toUpperCase(), row._count.id);
      }

      const approvedSet = new Set(
        approvedLinks.map((l) => `${l.countryCode}|${l.normalizedBrand}`)
      );

      const pairMap = new Map<
        string,
        {
          countryCode: string;
          normalizedBrand: string;
          titles: string[];
          platforms: Set<string>;
          isColdStart: boolean;
        }
      >();
      for (const l of listings) {
        // Strictly restrict Job 1 to proven Thai cosmetic brands using title + normalizedBrand context
        // (supports context-gated Thai brands like "Jam Rice Milk Soap" / "Bergamot Hair Tonic" & missing normalizedBrand).
        const detectedBrands = extractThaiBrandsFromText(
          `${l.title} ${l.normalizedBrand ?? ""}`
        );
        if (detectedBrands.length === 0) continue;
        const matchedFromNorm = l.normalizedBrand
          ? extractThaiBrandsFromText(l.normalizedBrand)[0]
          : null;
        const brandKey = matchedFromNorm ?? detectedBrands[0];
        const key = `${l.countryCode}|${brandKey}`;
        if (approvedSet.has(key)) continue;
        const existing = pairMap.get(key);
        if (!existing) {
          pairMap.set(key, {
            countryCode: l.countryCode,
            normalizedBrand: brandKey,
            titles: [l.title.slice(0, 120)],
            platforms: new Set([l.platform]),
            isColdStart: false,
          });
        } else {
          if (existing.titles.length < 3) existing.titles.push(l.title.slice(0, 120));
          existing.platforms.add(l.platform);
        }
      }

      // Cold-Start Auto-Seeding: For real target markets (excluding synthetic ZZ test country)
      // that have zero/few market listings, seed top proven exported Thai cosmetic brands so
      // empty countries (ID, AU, MM, LA, JP, TW, KH, HK, US, GB, NG, etc.) fill automatically at $0!
      for (const cc of targetCountries) {
        if (cc === "ZZ") continue;
        for (const seedBrand of COLD_START_THAI_BRANDS) {
          const key = `${cc}|${seedBrand}`;
          if (approvedSet.has(key) || pairMap.has(key)) continue;
          pairMap.set(key, {
            countryCode: cc,
            normalizedBrand: seedBrand,
            titles: [`[Cold-Start Seed] Official ${seedBrand} distributor / importer in ${cc}`],
            platforms: new Set(["cold_start_seed"]),
            isColdStart: true,
          });
        }
      }

      const sortedPairs = Array.from(pairMap.values()).sort((a, b) => {
        // 1. Prioritize real market-listing evidence first, EXCEPT give empty countries (0 entities) equal top priority
        const aEmpty = (entityCountByCountry.get(a.countryCode) ?? 0) === 0;
        const bEmpty = (entityCountByCountry.get(b.countryCode) ?? 0) === 0;
        if (aEmpty !== bEmpty) return aEmpty ? -1 : 1;
        if (a.isColdStart !== b.isColdStart) return a.isColdStart ? 1 : -1;
        const pa = PRIORITY_MARKETS_ORDER[a.countryCode] ?? 99;
        const pb = PRIORITY_MARKETS_ORDER[b.countryCode] ?? 99;
        if (pa !== pb) return pa - pb;
        return b.titles.length - a.titles.length;
      });

      for (const pair of sortedPairs) {
        if (items.length >= limit) break;
        const lease = await acquireItemLease(prisma, {
          provider,
          endpointKey: args.jobType,
          canonicalParams: {
            countryCode: pair.countryCode,
            normalizedBrand: pair.normalizedBrand,
          },
          leaseMinutes: 15,
        });
        if (!lease.acquired || !lease.cacheEntryId || !lease.lockToken) continue;

        items.push({
          itemKey: `${pair.countryCode}:${pair.normalizedBrand}`,
          cacheEntryId: lease.cacheEntryId,
          lockToken: lease.lockToken,
          countryCode: pair.countryCode,
          normalizedBrand: pair.normalizedBrand,
          sampleTitles: pair.titles,
          samplePlatforms: Array.from(pair.platforms),
        });
      }
    } else if (args.jobType === "website_deep_audit") {
      const now = new Date();
      const candidates = await prisma.exportEntity.findMany({
        where: {
          status: "ACTIVE",
          verificationStatus: { not: "REJECTED" },
          factoryFit: { not: "LOW" },
          website: { not: null },
          countryCode: { in: scopedTargetCountries },
          OR: [{ nextResearchAfter: null }, { nextResearchAfter: { lte: now } }],
        },
        select: {
          id: true,
          countryCode: true,
          canonicalName: true,
          website: true,
          rootDomain: true,
          verificationStatus: true,
          entityRole: true,
          qualifiedAt: true,
          baseFitScore: true,
          nextResearchAfter: true,
        },
        orderBy: [
          { nextResearchAfter: { sort: "asc", nulls: "last" } },
          { baseFitScore: "desc" },
        ],
        take: 150,
      });

      candidates.sort((a, b) => {
        const nextA = a.nextResearchAfter
          ? a.nextResearchAfter.getTime()
          : Number.POSITIVE_INFINITY;
        const nextB = b.nextResearchAfter
          ? b.nextResearchAfter.getTime()
          : Number.POSITIVE_INFINITY;
        if (nextA !== nextB) return nextA - nextB;

        const provA = a.verificationStatus === "VERIFIED_GOV" || a.verificationStatus === "VERIFIED_BL" ? 0 : 1;
        const provB = b.verificationStatus === "VERIFIED_GOV" || b.verificationStatus === "VERIFIED_BL" ? 0 : 1;
        if (provA !== provB) return provA - provB;

        const needsQualA = !a.qualifiedAt || a.entityRole === "UNCLEAR" ? 0 : 1;
        const needsQualB = !b.qualifiedAt || b.entityRole === "UNCLEAR" ? 0 : 1;
        if (needsQualA !== needsQualB) return needsQualA - needsQualB;

        const mktA = PRIORITY_MARKETS_ORDER[a.countryCode] ?? 99;
        const mktB = PRIORITY_MARKETS_ORDER[b.countryCode] ?? 99;
        if (mktA !== mktB) return mktA - mktB;

        return b.baseFitScore - a.baseFitScore;
      });

      for (const ent of candidates) {
        if (items.length >= limit) break;
        if (isNonTargetMncOrNoise(ent.canonicalName)) continue;
        const lease = await acquireItemLease(prisma, {
          provider,
          endpointKey: args.jobType,
          canonicalParams: { entityId: ent.id },
          leaseMinutes: 15,
        });
        if (!lease.acquired || !lease.cacheEntryId || !lease.lockToken) continue;

        items.push({
          itemKey: `entity:${ent.id}`,
          cacheEntryId: lease.cacheEntryId,
          lockToken: lease.lockToken,
          countryCode: ent.countryCode,
          entityId: ent.id,
          canonicalName: ent.canonicalName,
          website: ent.website,
          rootDomain: ent.rootDomain,
          verificationStatus: ent.verificationStatus,
        });
      }
    } else if (args.jobType === "contact_catalog_verify") {
      const now = new Date();
      const candidates = await prisma.exportEntity.findMany({
        where: {
          status: "ACTIVE",
          verificationStatus: { not: "REJECTED" },
          factoryFit: { not: "LOW" },
          website: { not: null },
          countryCode: { in: scopedTargetCountries },
          AND: [
            { OR: [{ nextResearchAfter: null }, { nextResearchAfter: { lte: now } }] },
            {
              OR: [
                { baseFitScore: { gte: 40 } },
                { verificationStatus: { in: ["VERIFIED_GOV", "VERIFIED_BL"] } },
              ],
            },
            {
              OR: [
                { generalEmail: null },
                { contacts: { none: { contactType: "ROLE_INBOX" } } },
                { contacts: { none: { contactType: "PERSON" } } },
              ],
            },
          ],
        },
        select: {
          id: true,
          countryCode: true,
          canonicalName: true,
          website: true,
          rootDomain: true,
          verificationStatus: true,
          baseFitScore: true,
          nextResearchAfter: true,
        },
        orderBy: [
          { nextResearchAfter: { sort: "asc", nulls: "last" } },
          { baseFitScore: "desc" },
        ],
        take: 150,
      });

      for (const ent of candidates) {
        if (items.length >= limit) break;
        if (isNonTargetMncOrNoise(ent.canonicalName)) continue;
        const lease = await acquireItemLease(prisma, {
          provider,
          endpointKey: args.jobType,
          canonicalParams: { entityId: ent.id },
          leaseMinutes: 15,
        });
        if (!lease.acquired || !lease.cacheEntryId || !lease.lockToken) continue;

        items.push({
          itemKey: `contact:${ent.id}`,
          cacheEntryId: lease.cacheEntryId,
          lockToken: lease.lockToken,
          countryCode: ent.countryCode,
          entityId: ent.id,
          canonicalName: ent.canonicalName,
          website: ent.website,
          rootDomain: ent.rootDomain,
          verificationStatus: ent.verificationStatus,
        });
      }
    } else if (args.jobType === "deep_company_research") {
      const candidates = await prisma.exportEntity.findMany({
        where: {
          status: "ACTIVE",
          verificationStatus: { not: "REJECTED" },
          nextResearchAfter: { lte: PRIORITY_RESEARCH_QUEUE_CUTOFF },
          countryCode: { in: scopedTargetCountries },
        },
        select: {
          id: true,
          countryCode: true,
          canonicalName: true,
          website: true,
          rootDomain: true,
          verificationStatus: true,
        },
        orderBy: [{ updatedAt: "desc" }],
        take: 100,
      });

      for (const ent of candidates) {
        if (items.length >= limit) break;
        const lease = await acquireItemLease(prisma, {
          provider,
          endpointKey: args.jobType,
          canonicalParams: { entityId: ent.id },
          leaseMinutes: 15,
        });
        if (!lease.acquired || !lease.cacheEntryId || !lease.lockToken) continue;

        items.push({
          itemKey: `deep:${ent.id}`,
          cacheEntryId: lease.cacheEntryId,
          lockToken: lease.lockToken,
          countryCode: ent.countryCode,
          entityId: ent.id,
          canonicalName: ent.canonicalName,
          website: ent.website,
          rootDomain: ent.rootDomain,
          verificationStatus: ent.verificationStatus,
        });
      }
    }

    // Release job_mutex immediately if 0 items were claimed
    if (items.length === 0) {
      await releaseJobMutex(prisma, args.jobType, mutex.lockToken, provider);
      return {
        runId,
        jobType: args.jobType,
        jobMutexLockToken: null,
        skippedBusy: false,
        skippedNoTargetCountries: false,
        targetCountries: scopedTargetCountries,
        prunedTmpFiles,
        claimedCount: 0,
        items: [],
        ingestSchemaHint,
      };
    }

    return {
      runId,
      jobType: args.jobType,
      jobMutexLockToken: mutex.lockToken,
      skippedBusy: false,
      skippedNoTargetCountries: false,
      targetCountries: scopedTargetCountries,
      prunedTmpFiles,
      claimedCount: items.length,
      items,
      ingestSchemaHint,
    };
  } catch (err) {
    await releaseJobMutex(prisma, args.jobType, mutex.lockToken, provider).catch(() => {});
    throw err;
  }
}

// ============================================================================
// 3. Subcommand: `ingest` — Deterministic 5-Layer Anti-Hallucination Gate
// ============================================================================

const IngestContactSchema = z.object({
  contactType: z.enum(["PERSON", "ROLE_INBOX"]).optional(),
  fullName: z.string().max(200).nullable().optional(),
  jobTitle: z.string().max(200).nullable().optional(),
  department: z
    .enum(["PROCUREMENT", "EXECUTIVE", "COMMERCIAL", "BRAND", "REGULATORY", "SUPPORT"])
    .nullable()
    .optional(),
  email: z.string().max(200).nullable().optional(),
  phone: z.string().max(60).nullable().optional(),
  linkedinUrl: z.string().max(500).nullable().optional(),
});

const IngestItemSchema = z.object({
  itemKey: z.string().trim().min(1).max(128),
  cacheEntryId: z.string().trim().min(1).max(128),
  lockToken: z.string().trim().min(1).max(128),
  countryCode: z.string().trim().regex(/^[A-Za-z]{2}$/, "countryCode must be ISO-2"),
  entityId: z.string().trim().min(1).max(128).nullable().optional(),
  brandQuery: z.string().trim().max(120).nullable().optional(),
  hsCode: z.string().trim().max(12).nullable().optional(),
  promptOrQuery: z.string().trim().max(500).optional(),
  companyName: z.string().trim().max(240).nullable().optional(),
  website: z.string().trim().max(500).nullable().optional(),
  phone: z.string().trim().max(60).nullable().optional(),
  address: z.string().trim().max(500).nullable().optional(),
  city: z.string().trim().max(120).nullable().optional(),
  generalEmail: z.string().trim().max(200).nullable().optional(),
  entityRole: z
    .enum(["IMPORTER_DISTRIBUTOR", "RETAIL_CHAIN", "WHOLESALER", "SALON_EQUIPMENT", "BRAND_OWNER", "UNCLEAR"])
    .optional(),
  factoryFit: z.enum(["HIGH", "MEDIUM", "LOW", "UNKNOWN"]).optional(),
  obmFit: z.boolean().optional(),
  oemFit: z.boolean().optional(),
  carriedBrands: z.array(z.string().trim().min(1).max(100)).max(30).optional(),
  aiOrigins: z.array(z.string().trim().min(2).max(40)).max(20).optional(),
  summaryTh: z.string().trim().min(1).max(MAX_SUMMARY_TH_CHARS),
  citations: z.array(z.string().trim().url().max(1000)).max(MAX_CITATIONS_PER_ITEM).default([]),
  evidencePublishedAt: z.string().trim().max(64).nullable().optional(),
  confidenceScore: z.number().min(0).max(100).optional(),
  structuredFindingsJson: z.record(z.string(), z.unknown()).optional(),
  contacts: z.array(IngestContactSchema).max(10).optional(),
  noResult: z.boolean().optional(),
  blockedCaptcha: z.boolean().optional(),
});

export const IngestPayloadSchema = z.object({
  runId: z.string().trim().min(1).max(128),
  jobType: z.enum([
    "brand_importer_discovery",
    "website_deep_audit",
    "contact_catalog_verify",
    "deep_company_research",
  ]),
  jobMutexLockToken: z.string().trim().min(1).max(128).nullable().optional(),
  modelUsed: z.string().trim().min(1).max(120).default("antigravity-ultra-local"),
  items: z.array(IngestItemSchema).max(25),
});

export type IngestPayload = z.infer<typeof IngestPayloadSchema>;

export interface IngestItemOutcome {
  itemKey: string;
  outcome:
    | "AUTO_APPROVED_FIRST_PARTY"
    | "QUARANTINED_PENDING_REVIEW"
    | "REJECTED"
    | "EMPTY"
    | "IDEMPOTENT_DUPLICATE"
    | "LOCK_LOST";
  artifactId?: string | null;
  entityId?: string | null;
  brandLinkId?: string | null;
  autoApproved?: boolean;
  autoApproveReason?: string;
  confidenceScore?: number;
  staleEvidence?: boolean;
  rejectionReason?: string | null;
  verifiedCitationsCount: number;
  rejectedContactsCount: number;
}

export interface IngestSummaryResult {
  runId: string;
  jobType: AgentJobType;
  autoApproved: number;
  acceptedQuarantined: number;
  rejected: number;
  empty: number;
  idempotentDuplicates: number;
  lockLost: number;
  mutexReleased: boolean;
  items: IngestItemOutcome[];
}

export interface AutoApproveDecision {
  autoApprove: boolean;
  reason: string;
}

/**
 * Zero-Human Automated Screening Gate:
 * Deterministically classifies every verified AI finding as APPROVED (auto-published)
 * or REJECTED (auto-dropped) with zero human review queue.
 */
export function evaluateFirstPartyAutoApprove(args: {
  jobType: AgentJobType;
  hasFirstPartyCitation: boolean;
  hasFirstPartyBrandMention: boolean;
  requiresBrandMention: boolean;
  staleEvidence: boolean;
  effectiveConfidence: number;
  countryMismatchCount: number;
  verifiedCitationsCount: number;
  isLowFitNonTarget?: boolean;
}): AutoApproveDecision {
  const res = evaluateAutomatedAiScreening(args);
  return { autoApprove: res.autoApprove, reason: res.reason };
}

function pickPrimaryRejectionReason(reasons: Array<string | undefined>): string {
  if (reasons.includes("BLOCKED_CAPTCHA")) return "BLOCKED_CAPTCHA";
  if (reasons.includes("MARKETPLACE_ONLY_CITATION")) return "MARKETPLACE_ONLY_CITATION";
  if (reasons.includes("CITATION_CONTENT_MISMATCH")) return "CITATION_CONTENT_MISMATCH";
  if (reasons.includes("SSRF_BLOCKED")) return "SSRF_BLOCKED";
  if (reasons.includes("SOFT_404")) return "SOFT_404";
  return "DEAD_URL_404";
}

/**
 * Runs the deterministic 5-Layer Anti-Hallucination & Quarantine Gate on an agent payload.
 * CLI always runs with `verifyCitationLive` (real HTTP verification); tests may inject `deps.verifyCitationUrl`.
 */
export async function ingestResearchPayload(
  prisma: PrismaClient,
  rawPayload: unknown,
  deps?: {
    verifyCitationUrl?: CitationVerifierFn;
    geocodeEntity?: (input: GeocodeEntityInput) => Promise<GeocodeResult | null>;
    provider?: string;
    now?: Date;
  }
): Promise<IngestSummaryResult> {
  // Layer 1: Strict Zod v4 schema validation
  const payload = IngestPayloadSchema.parse(rawPayload);
  const verifyCitation = deps?.verifyCitationUrl ?? verifyCitationLive;
  const geocodeEntity =
    deps?.geocodeEntity ??
    ((input: GeocodeEntityInput) => geocodeExportEntity(input, { timeoutMs: 6000 }));
  const provider = deps?.provider ?? DEFAULT_JOB_MUTEX_PROVIDER;
  const now = deps?.now ?? new Date();
  const researchType = JOB_TO_RESEARCH_TYPE[payload.jobType];

  const outcomes: IngestItemOutcome[] = [];
  let autoApproved = 0;
  const acceptedQuarantined = 0;
  let rejected = 0;
  let empty = 0;
  let idempotentDuplicates = 0;
  let lockLost = 0;

  for (const item of payload.items) {
    const itemStartedAt = Date.now();
    const getLatencyMs = () => Math.max(1, Date.now() - itemStartedAt);
    const countryCode = item.countryCode.toUpperCase();
    const agentRunId = `${payload.runId}:${item.itemKey}`;
    const promptOrQuery =
      item.promptOrQuery ||
      `${payload.jobType}:${countryCode}:${item.brandQuery ?? item.companyName ?? item.entityId ?? item.itemKey}`;

    // Idempotency check via ExportResearchArtifact @@unique([sourceChannel, agentRunId])
    const existingArtifact = await prisma.exportResearchArtifact.findUnique({
      where: {
        sourceChannel_agentRunId: {
          sourceChannel: "LOCAL_ANTIGRAVITY_CRON",
          agentRunId,
        },
      },
      select: { id: true, entityId: true, reviewStatus: true, rejectionReason: true },
    });

    if (existingArtifact) {
      idempotentDuplicates += 1;
      outcomes.push({
        itemKey: item.itemKey,
        outcome: "IDEMPOTENT_DUPLICATE",
        artifactId: existingArtifact.id,
        entityId: existingArtifact.entityId,
        rejectionReason: existingArtifact.rejectionReason,
        verifiedCitationsCount: 0,
        rejectedContactsCount: 0,
      });
      continue;
    }

    // Verify per-item lease lockToken BEFORE writing anything
    const cacheEntry = await prisma.exportApiCacheEntry.findUnique({
      where: { id: item.cacheEntryId },
      select: { id: true, lockToken: true, status: true },
    });
    if (!cacheEntry || cacheEntry.lockToken !== item.lockToken) {
      lockLost += 1;
      outcomes.push({
        itemKey: item.itemKey,
        outcome: "LOCK_LOST",
        verifiedCitationsCount: 0,
        rejectedContactsCount: 0,
      });
      continue;
    }

    // Layer 1 size cap check on structuredFindingsJson <= 16KB
    const rawFindings = item.structuredFindingsJson ?? {};
    const findingsBytes = Buffer.byteLength(JSON.stringify(rawFindings), "utf8");
    if (findingsBytes > MAX_STRUCTURED_FINDINGS_BYTES) {
      const leaseDone = await completeItemLease(prisma, {
        cacheEntryId: item.cacheEntryId,
        lockToken: item.lockToken,
        status: "PERMANENT_ERROR",
        expiresAt: new Date(now.getTime() + API_CACHE_TTL_MS.PERMANENT_ERROR),
        errorCode: "PAYLOAD_TOO_LARGE",
        latencyMs: getLatencyMs(),
        creditsCharged: 0,
        estimatedCostUsd: 0,
      });
      if (!leaseDone.updated || leaseDone.lockLost) {
        lockLost += 1;
        outcomes.push({
          itemKey: item.itemKey,
          outcome: "LOCK_LOST",
          verifiedCitationsCount: 0,
          rejectedContactsCount: 0,
        });
        continue;
      }
      const art = await prisma.exportResearchArtifact.create({
        data: {
          countryCode,
          hsCode: item.hsCode ?? null,
          brandQuery: item.brandQuery ?? null,
          researchType,
          sourceChannel: "LOCAL_ANTIGRAVITY_CRON",
          agentRunId,
          promptOrQuery,
          summaryTh: item.summaryTh.slice(0, MAX_SUMMARY_TH_CHARS),
          structuredFindingsJson: { error: "PAYLOAD_TOO_LARGE", originalBytes: findingsBytes },
          citationsJson: [],
          reviewStatus: "REJECTED",
          rejectionReason: "PAYLOAD_TOO_LARGE",
          modelUsed: payload.modelUsed,
          costUsd: 0,
          usageLogId: leaseDone.usageLogId,
        },
        select: { id: true },
      });
      rejected += 1;
      outcomes.push({
        itemKey: item.itemKey,
        outcome: "REJECTED",
        artifactId: art.id,
        rejectionReason: "PAYLOAD_TOO_LARGE",
        verifiedCitationsCount: 0,
        rejectedContactsCount: 0,
      });
      continue;
    }

    // Resolve existing entity if entityId provided (audit/contact/deep-research job)
    const resolvedExistingEntityId = item.entityId
      ? await resolveActiveEntityId(prisma, item.entityId)
      : null;
    const existingEntity = resolvedExistingEntityId
      ? await prisma.exportEntity.findUnique({ where: { id: resolvedExistingEntityId } })
      : null;

    // Clear priority-queue sentinel (nextResearchAfter <= 1971-01-01) after a terminal outcome commits
    const clearPriorityQueueIfQueued = async (cooldownMs: number) => {
      if (
        existingEntity?.nextResearchAfter &&
        existingEntity.nextResearchAfter.getTime() <= PRIORITY_RESEARCH_QUEUE_CUTOFF.getTime()
      ) {
        await prisma.exportEntity.update({
          where: { id: existingEntity.id },
          data: {
            nextResearchAfter: new Date(now.getTime() + cooldownMs),
            lastResearchRunId: payload.runId,
          },
        });
      }
    };

    // Explicit blockedCaptcha (clean REJECTED with BLOCKED_CAPTCHA — never bypass!)
    if (item.blockedCaptcha) {
      const leaseDone = await completeItemLease(prisma, {
        cacheEntryId: item.cacheEntryId,
        lockToken: item.lockToken,
        status: "PERMANENT_ERROR",
        expiresAt: new Date(now.getTime() + API_CACHE_TTL_MS.EMPTY),
        recordsReturned: 0,
        errorCode: "BLOCKED_CAPTCHA",
        summary: { blockedCaptcha: true, noResult: Boolean(item.noResult) },
        latencyMs: getLatencyMs(),
        creditsCharged: 0,
        estimatedCostUsd: 0,
      });
      if (!leaseDone.updated || leaseDone.lockLost) {
        lockLost += 1;
        outcomes.push({
          itemKey: item.itemKey,
          outcome: "LOCK_LOST",
          verifiedCitationsCount: 0,
          rejectedContactsCount: 0,
        });
        continue;
      }
      await clearPriorityQueueIfQueued(API_CACHE_TTL_MS.EMPTY);
      const art = await prisma.exportResearchArtifact.create({
        data: {
          entityId: existingEntity?.id ?? null,
          countryCode,
          hsCode: item.hsCode ?? null,
          brandQuery: item.brandQuery ?? null,
          researchType,
          sourceChannel: "LOCAL_ANTIGRAVITY_CRON",
          agentRunId,
          promptOrQuery,
          summaryTh: item.summaryTh,
          structuredFindingsJson: {
            ...rawFindings,
            blockedCaptcha: true,
          } as Prisma.InputJsonValue,
          citationsJson: [],
          reviewStatus: "REJECTED",
          rejectionReason: "BLOCKED_CAPTCHA",
          modelUsed: payload.modelUsed,
          costUsd: 0,
          usageLogId: leaseDone.usageLogId,
        },
        select: { id: true },
      });
      rejected += 1;
      outcomes.push({
        itemKey: item.itemKey,
        outcome: "REJECTED",
        artifactId: art.id,
        entityId: existingEntity?.id ?? null,
        rejectionReason: "BLOCKED_CAPTCHA",
        verifiedCitationsCount: 0,
        rejectedContactsCount: 0,
      });
      continue;
    }

    // Explicit noResult (clean EMPTY)
    if (item.noResult) {
      const leaseDone = await completeItemLease(prisma, {
        cacheEntryId: item.cacheEntryId,
        lockToken: item.lockToken,
        status: "EMPTY",
        expiresAt: new Date(now.getTime() + API_CACHE_TTL_MS.EMPTY),
        recordsReturned: 0,
        summary: { noResult: true },
        latencyMs: getLatencyMs(),
        creditsCharged: 0,
        estimatedCostUsd: 0,
      });
      if (!leaseDone.updated || leaseDone.lockLost) {
        lockLost += 1;
        outcomes.push({
          itemKey: item.itemKey,
          outcome: "LOCK_LOST",
          verifiedCitationsCount: 0,
          rejectedContactsCount: 0,
        });
        continue;
      }
      await clearPriorityQueueIfQueued(API_CACHE_TTL_MS.EMPTY);
      const art = await prisma.exportResearchArtifact.create({
        data: {
          entityId: existingEntity?.id ?? null,
          countryCode,
          hsCode: item.hsCode ?? null,
          brandQuery: item.brandQuery ?? null,
          researchType,
          sourceChannel: "LOCAL_ANTIGRAVITY_CRON",
          agentRunId,
          promptOrQuery,
          summaryTh: item.summaryTh,
          structuredFindingsJson: rawFindings as Prisma.InputJsonValue,
          citationsJson: [],
          reviewStatus: "REJECTED",
          rejectionReason: "NO_VERIFIED_IMPORTER_FOUND",
          modelUsed: payload.modelUsed,
          costUsd: 0,
          usageLogId: leaseDone.usageLogId,
        },
        select: { id: true },
      });
      empty += 1;
      outcomes.push({
        itemKey: item.itemKey,
        outcome: "EMPTY",
        artifactId: art.id,
        entityId: existingEntity?.id ?? null,
        rejectionReason: "NO_VERIFIED_IMPORTER_FOUND",
        verifiedCitationsCount: 0,
        rejectedContactsCount: 0,
      });
      continue;
    }

    const effectiveCompanyName = (item.companyName || existingEntity?.canonicalName || "").trim();

    // Layer 1: Reject missing company name or MNC/OEM/noise company names
    if (!effectiveCompanyName || isNonTargetMncOrNoise(effectiveCompanyName)) {
      const reason = !effectiveCompanyName ? "MISSING_COMPANY_NAME" : "MNC_OR_NOISE_REJECTED";
      const leaseDone = await completeItemLease(prisma, {
        cacheEntryId: item.cacheEntryId,
        lockToken: item.lockToken,
        status: "EMPTY",
        expiresAt: new Date(now.getTime() + API_CACHE_TTL_MS.EMPTY),
        recordsReturned: 0,
        errorCode: reason,
        latencyMs: getLatencyMs(),
        creditsCharged: 0,
        estimatedCostUsd: 0,
      });
      if (!leaseDone.updated || leaseDone.lockLost) {
        lockLost += 1;
        outcomes.push({
          itemKey: item.itemKey,
          outcome: "LOCK_LOST",
          verifiedCitationsCount: 0,
          rejectedContactsCount: 0,
        });
        continue;
      }
      await clearPriorityQueueIfQueued(API_CACHE_TTL_MS.EMPTY);

      // On MNC_OR_NOISE_REJECTED for an existing entity, downgrade commercial fit/role (respecting lockedFields)
      // so giant MNCs never stay at factoryFit=HIGH / top-lead score 85–100.
      if (reason === "MNC_OR_NOISE_REJECTED" && existingEntity) {
        const locked = new Set(existingEntity.lockedFields);
        const updateData: { factoryFit?: string; entityRole?: string } = {};
        if (!locked.has("factoryFit") && existingEntity.factoryFit !== "LOW") {
          updateData.factoryFit = "LOW";
        }
        if (!locked.has("entityRole") && existingEntity.entityRole !== "BRAND_OWNER") {
          updateData.entityRole = "BRAND_OWNER";
        }
        if (Object.keys(updateData).length > 0) {
          await prisma.exportEntity.update({
            where: { id: existingEntity.id },
            data: updateData,
          });
          await recomputeExportEntityRollups(prisma, [existingEntity.id], { now });
        }
      }

      const art = await prisma.exportResearchArtifact.create({
        data: {
          entityId: existingEntity?.id ?? null,
          countryCode,
          hsCode: item.hsCode ?? null,
          brandQuery: item.brandQuery ?? null,
          researchType,
          sourceChannel: "LOCAL_ANTIGRAVITY_CRON",
          agentRunId,
          promptOrQuery,
          summaryTh: item.summaryTh,
          structuredFindingsJson: rawFindings as Prisma.InputJsonValue,
          citationsJson: [],
          reviewStatus: "REJECTED",
          rejectionReason: reason,
          modelUsed: payload.modelUsed,
          costUsd: 0,
          usageLogId: leaseDone.usageLogId,
        },
        select: { id: true },
      });
      rejected += 1;
      outcomes.push({
        itemKey: item.itemKey,
        outcome: "REJECTED",
        artifactId: art.id,
        rejectionReason: reason,
        verifiedCitationsCount: 0,
        rejectedContactsCount: 0,
      });
      continue;
    }

    // Layer 2: Mandatory Programmatic Citation Verification (SSRF + SKIP_DOMAINS + HTTP 200 + Content Match + Brand Mention)
    const expectedTokens = buildExpectedContentTokens([
      effectiveCompanyName,
      item.brandQuery,
      ...(item.carriedBrands ?? []),
    ]);
    const brandTokensForDiscovery =
      payload.jobType === "brand_importer_discovery"
        ? buildBrandMatchTokens(item.brandQuery ?? item.carriedBrands?.[0])
        : [];

    const verifiedCitations: CitationVerificationResult[] = [];
    const failedReasons: Array<string | undefined> = [];

    for (const rawCite of item.citations) {
      const res = await verifyCitation(rawCite, expectedTokens, brandTokensForDiscovery);
      if (res.ok && res.finalUrl && res.rootDomain) {
        const effectiveMatchedBrand =
          res.matchedBrand !== undefined
            ? res.matchedBrand
            : brandTokensForDiscovery.length > 0
              ? matchesBrandTokensInText(
                  brandTokensForDiscovery,
                  `${res.finalUrl} ${res.title ?? ""}`
                )
              : undefined;
        verifiedCitations.push({
          ...res,
          matchedBrand: effectiveMatchedBrand,
        });
      } else {
        failedReasons.push(res.reason);
      }
    }

    // Hard Reject when 0 verified non-marketplace citations remain
    if (verifiedCitations.length === 0) {
      const rejectionReason =
        item.citations.length === 0
          ? "MISSING_CITATIONS"
          : pickPrimaryRejectionReason(failedReasons);

      const leaseDone = await completeItemLease(prisma, {
        cacheEntryId: item.cacheEntryId,
        lockToken: item.lockToken,
        status: rejectionReason === "BLOCKED_CAPTCHA" ? "PERMANENT_ERROR" : "EMPTY",
        expiresAt: new Date(now.getTime() + API_CACHE_TTL_MS.EMPTY),
        recordsReturned: 0,
        errorCode: rejectionReason,
        latencyMs: getLatencyMs(),
        creditsCharged: 0,
        estimatedCostUsd: 0,
      });

      if (!leaseDone.updated || leaseDone.lockLost) {
        lockLost += 1;
        outcomes.push({
          itemKey: item.itemKey,
          outcome: "LOCK_LOST",
          verifiedCitationsCount: 0,
          rejectedContactsCount: 0,
        });
        continue;
      }
      await clearPriorityQueueIfQueued(API_CACHE_TTL_MS.EMPTY);

      // ZERO writes to ExportEntity or ExportCountryBrandEntity!
      const art = await prisma.exportResearchArtifact.create({
        data: {
          entityId: existingEntity?.id ?? null,
          countryCode,
          hsCode: item.hsCode ?? null,
          brandQuery: item.brandQuery ?? null,
          researchType,
          sourceChannel: "LOCAL_ANTIGRAVITY_CRON",
          agentRunId,
          promptOrQuery,
          summaryTh: item.summaryTh,
          structuredFindingsJson: {
            ...rawFindings,
            gateRejectionDetails: { failedReasons, rawCitationsCount: item.citations.length },
          } as Prisma.InputJsonValue,
          citationsJson: [],
          reviewStatus: "REJECTED",
          rejectionReason,
          modelUsed: payload.modelUsed,
          costUsd: 0,
          usageLogId: leaseDone.usageLogId,
        },
        select: { id: true },
      });

      rejected += 1;
      outcomes.push({
        itemKey: item.itemKey,
        outcome: "REJECTED",
        artifactId: art.id,
        rejectionReason,
        verifiedCitationsCount: 0,
        rejectedContactsCount: 0,
      });
      continue;
    }

    // Layer 2b (brand_importer_discovery): Require at least 1 verified citation to actually mention target brandQuery!
    // Prevents unsubstantiated homepage-only citations from creating ExportCountryBrandEntity links.
    if (
      payload.jobType === "brand_importer_discovery" &&
      brandTokensForDiscovery.length > 0 &&
      !verifiedCitations.some((c) => c.matchedBrand === true)
    ) {
      const leaseDone = await completeItemLease(prisma, {
        cacheEntryId: item.cacheEntryId,
        lockToken: item.lockToken,
        status: "EMPTY",
        expiresAt: new Date(now.getTime() + API_CACHE_TTL_MS.EMPTY),
        recordsReturned: 0,
        errorCode: "BRAND_NOT_MENTIONED_IN_CITATIONS",
        latencyMs: getLatencyMs(),
        creditsCharged: 0,
        estimatedCostUsd: 0,
      });
      if (!leaseDone.updated || leaseDone.lockLost) {
        lockLost += 1;
        outcomes.push({
          itemKey: item.itemKey,
          outcome: "LOCK_LOST",
          verifiedCitationsCount: verifiedCitations.length,
          rejectedContactsCount: 0,
        });
        continue;
      }

      const art = await prisma.exportResearchArtifact.create({
        data: {
          entityId: existingEntity?.id ?? null,
          countryCode,
          hsCode: item.hsCode ?? null,
          brandQuery: item.brandQuery ?? null,
          researchType,
          sourceChannel: "LOCAL_ANTIGRAVITY_CRON",
          agentRunId,
          promptOrQuery,
          summaryTh: item.summaryTh,
          structuredFindingsJson: {
            ...rawFindings,
            gateRejectionDetails: {
              reason: "BRAND_NOT_MENTIONED_IN_CITATIONS",
              brandTokensChecked: brandTokensForDiscovery,
              verifiedUrls: verifiedCitations.map((c) => c.finalUrl),
            },
          } as Prisma.InputJsonValue,
          citationsJson: verifiedCitations.map((c) => c.finalUrl) as Prisma.InputJsonValue,
          reviewStatus: "REJECTED",
          rejectionReason: "BRAND_NOT_MENTIONED_IN_CITATIONS",
          modelUsed: payload.modelUsed,
          costUsd: 0,
          usageLogId: leaseDone.usageLogId,
        },
        select: { id: true },
      });

      rejected += 1;
      outcomes.push({
        itemKey: item.itemKey,
        outcome: "REJECTED",
        artifactId: art.id,
        rejectionReason: "BRAND_NOT_MENTIONED_IN_CITATIONS",
        verifiedCitationsCount: verifiedCitations.length,
        rejectedContactsCount: 0,
      });
      continue;
    }

    // Layer 4: Country-Consistency & Corporate Domain Gate
    const candidateWebsite = item.website ? item.website.trim() : null;
    const websiteDomRes = candidateWebsite ? extractRegistrableDomain(candidateWebsite) : null;
    const websiteDom = websiteDomRes?.domain ?? null;
    const websiteHost = websiteDomRes?.hostname ?? null;
    const validWebsite = websiteDom ? candidateWebsite : null;

    // Country-specific website signals: national 2-letter ccTLD (excluding generic .co/.io/.ai) or country subdomain (e.g. th./ae./sa.)
    const hasCountrySpecificWebsiteSignal = Boolean(
      websiteHost &&
        (/\.(?:th|my|sg|id|ph|vn|ae|sa|jp|au|uk|tw|kr|cn|fr|no|fi|ng|in|de|us|hk|nz|pk|bd)$/i.test(
          websiteHost
        ) ||
          /^(?:th|my|sg|id|ph|vn|ae|sa|jp|au|uk|tw|kr|cn)\./i.test(websiteHost))
    );

    const countryMismatchReasons: string[] = [];
    if (item.address && !isLocationStrictlyInCountry(countryCode, { address: item.address })) {
      countryMismatchReasons.push("ADDRESS_COUNTRY_MISMATCH");
    }
    if (item.phone && !isLocationStrictlyInCountry(countryCode, { phone: item.phone })) {
      countryMismatchReasons.push("PHONE_COUNTRY_MISMATCH");
    }
    if (
      validWebsite &&
      hasCountrySpecificWebsiteSignal &&
      !isLocationStrictlyInCountry(countryCode, { website: validWebsite })
    ) {
      countryMismatchReasons.push("WEBSITE_COUNTRY_MISMATCH");
    }

    if (
      payload.jobType === "brand_importer_discovery" &&
      !existingEntity &&
      countryMismatchReasons.length > 0
    ) {
      const leaseDone = await completeItemLease(prisma, {
        cacheEntryId: item.cacheEntryId,
        lockToken: item.lockToken,
        status: "EMPTY",
        expiresAt: new Date(now.getTime() + API_CACHE_TTL_MS.EMPTY),
        recordsReturned: 0,
        errorCode: "COUNTRY_MISMATCH",
        latencyMs: getLatencyMs(),
        creditsCharged: 0,
        estimatedCostUsd: 0,
      });
      if (!leaseDone.updated || leaseDone.lockLost) {
        lockLost += 1;
        outcomes.push({
          itemKey: item.itemKey,
          outcome: "LOCK_LOST",
          verifiedCitationsCount: verifiedCitations.length,
          rejectedContactsCount: 0,
        });
        continue;
      }

      const art = await prisma.exportResearchArtifact.create({
        data: {
          countryCode,
          hsCode: item.hsCode ?? null,
          brandQuery: item.brandQuery ?? null,
          researchType,
          sourceChannel: "LOCAL_ANTIGRAVITY_CRON",
          agentRunId,
          promptOrQuery,
          summaryTh: item.summaryTh,
          structuredFindingsJson: {
            ...rawFindings,
            gateRejectionDetails: {
              countryMismatchReasons,
              address: item.address ?? null,
              phone: item.phone ?? null,
              website: validWebsite ?? null,
            },
          } as Prisma.InputJsonValue,
          citationsJson: verifiedCitations.map((c) => c.finalUrl) as Prisma.InputJsonValue,
          reviewStatus: "REJECTED",
          rejectionReason: "COUNTRY_MISMATCH",
          modelUsed: payload.modelUsed,
          costUsd: 0,
          usageLogId: leaseDone.usageLogId,
        },
        select: { id: true },
      });

      rejected += 1;
      outcomes.push({
        itemKey: item.itemKey,
        outcome: "REJECTED",
        artifactId: art.id,
        rejectionReason: "COUNTRY_MISMATCH",
        verifiedCitationsCount: verifiedCitations.length,
        rejectedContactsCount: 0,
      });
      continue;
    }

    // Validate phone E.164 + country match
    const parsedPhone =
      item.phone && isLocationStrictlyInCountry(countryCode, { phone: item.phone })
        ? normalizePhoneE164(item.phone, countryCode)
        : null;
    const safeAddress =
      item.address && isLocationStrictlyInCountry(countryCode, { address: item.address })
        ? item.address
        : undefined;
    const safeWebsite =
      validWebsite &&
      (!hasCountrySpecificWebsiteSignal ||
        isLocationStrictlyInCountry(countryCode, { website: validWebsite }))
        ? validWebsite
        : undefined;

    const effectiveRootDomain = existingEntity?.rootDomain ?? (safeWebsite ? websiteDom : null);

    // Layer 3: 24-Month Staleness Gate & Confidence Capping (<=75, <=50 undated 3P, <=45 stale)
    // Reject synthetic evidencePublishedAt === todayUtc unless confirmed by fetched page metadata!
    const todayUtcIso = now.toISOString().slice(0, 10);
    const httpDetectedDate =
      verifiedCitations.find((c) => c.publishedDate)?.publishedDate ?? null;
    const rawParsedClaimDate = parseIsoDateStrict(item.evidencePublishedAt, { now });
    const isSyntheticTodayDate = Boolean(
      rawParsedClaimDate &&
        rawParsedClaimDate.toISOString().slice(0, 10) === todayUtcIso &&
        !httpDetectedDate
    );
    const parsedClaimDate = isSyntheticTodayDate ? null : rawParsedClaimDate;
    const evidencePublishedAt = parsedClaimDate ?? httpDetectedDate;
    const staleEvidence = evidencePublishedAt
      ? isEvidenceStale(evidencePublishedAt, now, 24)
      : false;
    const hasFirstPartyCitation = Boolean(
      effectiveRootDomain &&
        verifiedCitations.some((c) => c.rootDomain === effectiveRootDomain)
    );
    const hasFirstPartyBrandMention = Boolean(
      effectiveRootDomain &&
        verifiedCitations.some(
          (c) => c.rootDomain === effectiveRootDomain && c.matchedBrand === true
        )
    );

    let effectiveConfidence = Math.min(75, Math.max(10, Math.round(item.confidenceScore ?? 70)));
    if (staleEvidence) {
      effectiveConfidence = Math.min(effectiveConfidence, 45);
    } else if (!evidencePublishedAt && !hasFirstPartyCitation) {
      effectiveConfidence = Math.min(effectiveConfidence, 50);
    }

    const autoApproveDecision = evaluateFirstPartyAutoApprove({
      jobType: payload.jobType,
      hasFirstPartyCitation,
      hasFirstPartyBrandMention,
      requiresBrandMention:
        payload.jobType === "brand_importer_discovery" && brandTokensForDiscovery.length > 0,
      staleEvidence,
      effectiveConfidence,
      countryMismatchCount: countryMismatchReasons.length,
      verifiedCitationsCount: verifiedCitations.length,
      isLowFitNonTarget:
        payload.jobType !== "deep_company_research" &&
        item.factoryFit === "LOW" && item.obmFit === false && item.oemFit === false,
    });
    const targetReviewStatus = autoApproveDecision.autoApprove ? "APPROVED" : "REJECTED";

    // Zero-Human Automated Screening: auto-reject low-confidence / stale / uncorroborated / low-fit findings immediately
    if (!autoApproveDecision.autoApprove) {
      const autoRejectLease = await completeItemLease(prisma, {
        cacheEntryId: item.cacheEntryId,
        lockToken: item.lockToken,
        status: "PERMANENT_ERROR",
        expiresAt: new Date(now.getTime() + API_CACHE_TTL_MS.REJECTED),
        recordsReturned: 0,
        errorCode: autoApproveDecision.reason,
        summary: { autoRejected: true, reason: autoApproveDecision.reason, effectiveConfidence, staleEvidence },
        latencyMs: getLatencyMs(),
        creditsCharged: 0,
        estimatedCostUsd: 0,
      });
      if (!autoRejectLease.updated || autoRejectLease.lockLost) {
        lockLost += 1;
        outcomes.push({ itemKey: item.itemKey, outcome: "LOCK_LOST", verifiedCitationsCount: verifiedCitations.length, rejectedContactsCount: 0 });
        continue;
      }
      await clearPriorityQueueIfQueued(API_CACHE_TTL_MS.REJECTED);
      const rejectArt = await prisma.exportResearchArtifact.create({
        data: {
          entityId: existingEntity?.id ?? null, countryCode, hsCode: item.hsCode ?? null, brandQuery: item.brandQuery ?? null,
          researchType, sourceChannel: "LOCAL_ANTIGRAVITY_CRON", agentRunId, promptOrQuery, summaryTh: item.summaryTh,
          structuredFindingsJson: { ...rawFindings, staleEvidence, effectiveConfidence, autoRejected: true, autoRejectReason: autoApproveDecision.reason } as Prisma.InputJsonValue,
          citationsJson: verifiedCitations.map((c) => ({ url: c.finalUrl, rootDomain: c.rootDomain, title: c.title ?? null, publishedDate: c.publishedDate?.toISOString().slice(0, 10) ?? null })) as Prisma.InputJsonValue,
          evidencePublishedAt, reviewStatus: "REJECTED", reviewedAt: now, rejectionReason: autoApproveDecision.reason,
          modelUsed: payload.modelUsed, costUsd: 0, usageLogId: autoRejectLease.usageLogId,
        },
        select: { id: true },
      });
      rejected += 1;
      outcomes.push({
        itemKey: item.itemKey, outcome: "REJECTED", artifactId: rejectArt.id, entityId: existingEntity?.id ?? null,
        autoApproved: false, autoApproveReason: autoApproveDecision.reason, rejectionReason: autoApproveDecision.reason,
        confidenceScore: effectiveConfidence, staleEvidence, verifiedCitationsCount: verifiedCitations.length, rejectedContactsCount: 0,
      });
      continue;
    }

    // Strict email gate (non-free + exact match to non-null effectiveRootDomain)
    let safeGeneralEmail: string | undefined;
    if (item.generalEmail) {
      const normEmail = normalizeEmail(item.generalEmail);
      if (
        normEmail &&
        !isFreeEmailDomain(normEmail) &&
        effectiveRootDomain &&
        doesEmailMatchRootDomain(normEmail, effectiveRootDomain)
      ) {
        safeGeneralEmail = normEmail;
      }
    }

    // Guard against re-proposing a brand link that an Admin previously REJECTED!
    const rawBrandToLink =
      item.brandQuery ??
      (payload.jobType === "brand_importer_discovery" ? item.carriedBrands?.[0] : null);
    const normalizedBrand = normalizeBrandKey(rawBrandToLink);

    if (normalizedBrand) {
      let checkEntityId = existingEntity?.id ?? null;
      if (!checkEntityId) {
        const normCompanyName = normalizeEntityName(effectiveCompanyName);
        const existingMatch = await prisma.exportEntity.findFirst({
          where: {
            countryCode,
            status: "ACTIVE",
            OR: [
              ...(normCompanyName ? [{ normalizedName: normCompanyName }] : []),
              ...(effectiveRootDomain ? [{ rootDomain: effectiveRootDomain }] : []),
            ],
          },
          select: { id: true },
        });
        checkEntityId = existingMatch?.id ?? null;
      }

      if (checkEntityId) {
        const prevBrandLink = await prisma.exportCountryBrandEntity.findUnique({
          where: {
            countryCode_normalizedBrand_entityId_evidenceType: {
              countryCode,
              normalizedBrand,
              entityId: checkEntityId,
              evidenceType: "AI_RESEARCH_CITED",
            },
          },
          select: { id: true, reviewStatus: true },
        });

        if (prevBrandLink?.reviewStatus === "REJECTED") {
          const rejectLease = await completeItemLease(prisma, {
            cacheEntryId: item.cacheEntryId,
            lockToken: item.lockToken,
            status: "PERMANENT_ERROR",
            expiresAt: new Date(now.getTime() + API_CACHE_TTL_MS.REJECTED),
            recordsReturned: 0,
            errorCode: "ADMIN_PREVIOUSLY_REJECTED",
            latencyMs: getLatencyMs(),
            creditsCharged: 0,
            estimatedCostUsd: 0,
          });
          if (!rejectLease.updated || rejectLease.lockLost) {
            lockLost += 1;
            outcomes.push({
              itemKey: item.itemKey,
              outcome: "LOCK_LOST",
              verifiedCitationsCount: verifiedCitations.length,
              rejectedContactsCount: 0,
            });
            continue;
          }
          await clearPriorityQueueIfQueued(API_CACHE_TTL_MS.REJECTED);

          const rejArt = await prisma.exportResearchArtifact.create({
            data: {
              entityId: checkEntityId,
              countryCode,
              hsCode: item.hsCode ?? null,
              brandQuery: item.brandQuery ?? null,
              researchType,
              sourceChannel: "LOCAL_ANTIGRAVITY_CRON",
              agentRunId,
              promptOrQuery,
              summaryTh: item.summaryTh,
              structuredFindingsJson: {
                ...rawFindings,
                rejectedBrandLinkId: prevBrandLink.id,
              } as Prisma.InputJsonValue,
              citationsJson: verifiedCitations.map((c) => c.finalUrl) as Prisma.InputJsonValue,
              evidencePublishedAt,
              reviewStatus: "REJECTED",
              rejectionReason: "ADMIN_PREVIOUSLY_REJECTED",
              modelUsed: payload.modelUsed,
              costUsd: 0,
              usageLogId: rejectLease.usageLogId,
            },
            select: { id: true },
          });

          rejected += 1;
          outcomes.push({
            itemKey: item.itemKey,
            outcome: "REJECTED",
            artifactId: rejArt.id,
            entityId: checkEntityId,
            brandLinkId: prevBrandLink.id,
            rejectionReason: "ADMIN_PREVIOUSLY_REJECTED",
            verifiedCitationsCount: verifiedCitations.length,
            rejectedContactsCount: 0,
          });
          continue;
        }
      }
    }

    // Fence via completeItemLease BEFORE mutating ExportEntity / Artifact / BrandLink / Contacts!
    // If the lease expired & was reclaimed during slow HTTP verification, abort immediately with 0 DB writes.
    const leaseDone = await completeItemLease(prisma, {
      cacheEntryId: item.cacheEntryId,
      lockToken: item.lockToken,
      status: "SUCCESS",
      expiresAt: new Date(now.getTime() + API_CACHE_TTL_MS.SUCCESS),
      recordsReturned: 1,
      summary: {
        companyName: effectiveCompanyName,
        confidenceScore: effectiveConfidence,
        staleEvidence,
        verifiedCitationsCount: verifiedCitations.length,
      },
      latencyMs: getLatencyMs(),
      creditsCharged: 0,
      estimatedCostUsd: 0,
    });

    if (!leaseDone.updated || leaseDone.lockLost) {
      lockLost += 1;
      outcomes.push({
        itemKey: item.itemKey,
        outcome: "LOCK_LOST",
        verifiedCitationsCount: verifiedCitations.length,
        rejectedContactsCount: 0,
      });
      continue;
    }

    // Layer 5: Hard Quarantine & Write-Boundary Isolation (ZERO writes to FDA / B/L / authoritative aliases)
    let finalEntityId: string;
    let finalRootDomain: string | null = effectiveRootDomain;

    if (existingEntity) {
      const merged = mergeEntityFields(
        {
          countryCode: existingEntity.countryCode,
          canonicalName: existingEntity.canonicalName,
          normalizedName: existingEntity.normalizedName,
          rootDomain: existingEntity.rootDomain,
          verificationStatus: existingEntity.verificationStatus,
          importExperience: existingEntity.importExperience,
          entityRole: existingEntity.entityRole,
          factoryFit: existingEntity.factoryFit,
          obmFit: existingEntity.obmFit,
          oemFit: existingEntity.oemFit,
          website: existingEntity.website,
          phone: existingEntity.phone,
          whatsappDigits: existingEntity.whatsappDigits,
          generalEmail: existingEntity.generalEmail,
          address: existingEntity.address,
          city: existingEntity.city,
          qualificationSummaryTh: existingEntity.qualificationSummaryTh,
          aiOriginsJson: Array.isArray(existingEntity.aiOriginsJson)
            ? (existingEntity.aiOriginsJson as string[])
            : [],
          aiPitchesByProductJson:
            existingEntity.aiPitchesByProductJson &&
            typeof existingEntity.aiPitchesByProductJson === "object" &&
            !Array.isArray(existingEntity.aiPitchesByProductJson)
              ? (existingEntity.aiPitchesByProductJson as Record<string, unknown>)
              : null,
          provenOriginsJson: Array.isArray(existingEntity.provenOriginsJson)
            ? (existingEntity.provenOriginsJson as string[])
            : [],
          fieldProvenanceJson:
            existingEntity.fieldProvenanceJson &&
            typeof existingEntity.fieldProvenanceJson === "object" &&
            !Array.isArray(existingEntity.fieldProvenanceJson)
              ? (existingEntity.fieldProvenanceJson as unknown as FieldProvenanceMap)
              : {},
          lockedFields: existingEntity.lockedFields,
        },
        {
          ...(safeWebsite ? { website: safeWebsite } : {}),
          ...(parsedPhone
            ? {
                phone: parsedPhone.e164,
                ...(parsedPhone.whatsappDigits ? { whatsappDigits: parsedPhone.whatsappDigits } : {}),
              }
            : {}),
          ...(safeAddress ? { address: safeAddress } : {}),
          ...(item.city ? { city: item.city } : {}),
          ...(safeGeneralEmail ? { generalEmail: safeGeneralEmail } : {}),
          ...(item.entityRole ? { entityRole: item.entityRole } : {}),
          ...(item.factoryFit ? { factoryFit: item.factoryFit } : {}),
          ...(item.obmFit !== undefined ? { obmFit: item.obmFit } : {}),
          ...(item.oemFit !== undefined ? { oemFit: item.oemFit } : {}),
          qualificationSummaryTh: item.summaryTh,
          ...(item.aiOrigins && item.aiOrigins.length > 0 ? { aiOriginsJson: item.aiOrigins } : {}),
        },
        "T7_AI_AGENT",
        now,
        { sourceLabel: "ANTIGRAVITY_LOCAL_AGENT", enforceCountryConsistency: true }
      );

      finalEntityId = existingEntity.id;
      finalRootDomain = merged.merged.rootDomain ?? existingEntity.rootDomain;

      await prisma.exportEntity.update({
        where: { id: existingEntity.id },
        data: {
          website: merged.merged.website ?? existingEntity.website,
          rootDomain: finalRootDomain,
          phone: merged.merged.phone ?? existingEntity.phone,
          whatsappDigits: merged.merged.whatsappDigits ?? existingEntity.whatsappDigits,
          address: merged.merged.address ?? existingEntity.address,
          city: merged.merged.city ?? existingEntity.city,
          generalEmail: merged.merged.generalEmail ?? existingEntity.generalEmail,
          entityRole: merged.merged.entityRole,
          factoryFit: merged.merged.factoryFit,
          obmFit: merged.merged.obmFit,
          oemFit: merged.merged.oemFit,
          qualificationSummaryTh:
            merged.merged.qualificationSummaryTh ?? existingEntity.qualificationSummaryTh,
          aiOriginsJson: (merged.merged.aiOriginsJson ?? []) as Prisma.InputJsonValue,
          fieldProvenanceJson: merged.fieldProvenanceJson as unknown as Prisma.InputJsonValue,
          qualifiedAt: existingEntity.qualifiedAt ?? now,
          nextResearchAfter: new Date(now.getTime() + API_CACHE_TTL_MS.SUCCESS),
          lastResearchRunId: payload.runId,
        },
      });
    } else {
      const resolved = await resolveOrCreateEntity(prisma, {
        countryCode,
        canonicalName: effectiveCompanyName,
        sourceTier: "T7_AI_AGENT",
        sourceLabel: "ANTIGRAVITY_LOCAL_AGENT",
        fetchedAt: now,
        website: safeWebsite,
        phone: parsedPhone?.e164,
        whatsappDigits: parsedPhone?.whatsappDigits ?? undefined,
        address: safeAddress,
        city: item.city,
        generalEmail: safeGeneralEmail,
        entityRole: item.entityRole ?? "UNCLEAR",
        factoryFit: item.factoryFit ?? "UNKNOWN",
        obmFit: item.obmFit,
        oemFit: item.oemFit,
        importExperience: "LIKELY", // Strictly quarantined at LIKELY (never PROVEN_*)
        verificationStatus: "UNVERIFIED_AI", // Strictly quarantined at UNVERIFIED_AI
        qualificationSummaryTh: item.summaryTh,
        aiOriginsJson: item.aiOrigins,
        enforceCountryConsistency: true,
        source: {
          sourceType: "ANTIGRAVITY_LOCAL_AGENT",
          sourceRecordKey: `cron:${agentRunId}`,
          externalId: null,
          rawEntityName: effectiveCompanyName,
          sourceUrl: verifiedCitations[0].finalUrl ?? undefined,
          confidenceScore: effectiveConfidence,
          sourceSnapshotJson: {
            jobType: payload.jobType,
            brandQuery: item.brandQuery ?? null,
            citations: verifiedCitations.map((c) => c.finalUrl),
            staleEvidence,
          },
        },
      });

      finalEntityId = resolved.entityId;
      finalRootDomain = resolved.mergeResult.merged.rootDomain ?? finalRootDomain;

      await prisma.exportEntity.update({
        where: { id: finalEntityId },
        data: {
          qualifiedAt: now,
          nextResearchAfter: new Date(now.getTime() + API_CACHE_TTL_MS.SUCCESS),
          lastResearchRunId: payload.runId,
        },
      });
    }

    // Lightweight real-address geocoding for newly accepted entities that have an address and no coordinates yet
    try {
      const geoTarget = await prisma.exportEntity.findUnique({
        where: { id: finalEntityId },
        select: {
          countryCode: true,
          canonicalName: true,
          address: true,
          city: true,
          latitude: true,
        },
      });
      if (geoTarget && geoTarget.latitude === null && geoTarget.address?.trim()) {
        const geoHit = await geocodeEntity({
          countryCode: geoTarget.countryCode,
          companyName: geoTarget.canonicalName,
          address: geoTarget.address,
          city: geoTarget.city,
        });
        if (geoHit && isCoordinateWithinCountry(geoTarget.countryCode, geoHit.latitude, geoHit.longitude)) {
          await prisma.exportEntity.updateMany({
            where: { id: finalEntityId, latitude: null },
            data: {
              latitude: geoHit.latitude,
              longitude: geoHit.longitude,
              geocodeSource: geoHit.geocodeSource,
              geocodedAt: now,
            },
          });
        }
      }
    } catch {
      // Non-fatal: never block ingest persistence if external geocoder times out or returns empty
    }

    // Create ExportResearchArtifact (auto-APPROVED for strict 1st-party verified evidence; PENDING_REVIEW otherwise)
    const enrichedFindings = {
      ...rawFindings,
      ...(item.carriedBrands && item.carriedBrands.length > 0
        ? { carriedBrands: item.carriedBrands }
        : {}),
      staleEvidence,
      hasFirstPartyCitation,
      hasFirstPartyBrandMention,
      autoApprovedFirstParty: autoApproveDecision.autoApprove,
      autoApproveReason: autoApproveDecision.reason,
      effectiveConfidence,
      verifiedDomains: Array.from(new Set(verifiedCitations.map((c) => c.rootDomain))),
    };

    const artifact = await prisma.exportResearchArtifact.create({
      data: {
        entityId: finalEntityId,
        countryCode,
        hsCode: item.hsCode ?? null,
        brandQuery: item.brandQuery ?? null,
        researchType,
        sourceChannel: "LOCAL_ANTIGRAVITY_CRON",
        agentRunId,
        promptOrQuery,
        summaryTh: item.summaryTh,
        structuredFindingsJson: enrichedFindings as Prisma.InputJsonValue,
        citationsJson: verifiedCitations.map((c) => ({
          url: c.finalUrl,
          rootDomain: c.rootDomain,
          title: c.title ?? null,
          publishedDate: c.publishedDate?.toISOString().slice(0, 10) ?? null,
        })) as Prisma.InputJsonValue,
        evidencePublishedAt,
        reviewStatus: targetReviewStatus,
        ...(autoApproveDecision.autoApprove ? { reviewedAt: now } : {}),
        modelUsed: payload.modelUsed,
        costUsd: 0,
        usageLogId: leaseDone.usageLogId,
      },
      select: { id: true },
    });

    // Upsert ExportCountryBrandEntity (auto-APPROVED only for strict 1st-party live-verified brand mention; never overrides REJECTED)
    let brandLinkId: string | null = null;
    if (normalizedBrand) {
      const link = await prisma.exportCountryBrandEntity.upsert({
        where: {
          countryCode_normalizedBrand_entityId_evidenceType: {
            countryCode,
            normalizedBrand,
            entityId: finalEntityId,
            evidenceType: "AI_RESEARCH_CITED",
          },
        },
        create: {
          countryCode,
          normalizedBrand,
          displayBrand: rawBrandToLink?.trim() || normalizedBrand,
          entityId: finalEntityId,
          evidenceType: "AI_RESEARCH_CITED",
          confidenceScore: effectiveConfidence,
          reviewStatus: targetReviewStatus,
          activeSkuOrShipmentCount: 1,
          latestEvidenceDate: evidencePublishedAt,
          isActive: true,
          evidenceRefId: artifact.id,
        },
        update: {
          confidenceScore: effectiveConfidence,
          latestEvidenceDate: evidencePublishedAt,
          evidenceRefId: artifact.id,
          ...(autoApproveDecision.autoApprove
            ? { reviewStatus: "APPROVED", isActive: true }
            : {}),
        },
        select: { id: true },
      });
      brandLinkId = link.id;
    }

    // Layer 4 + Layer 5 Contact Upsert (UNVERIFIED, verifiedAt=null, strict corporate domain match!)
    let rejectedContactsCount = 0;
    const contactsToProcess = [...(item.contacts ?? [])];
    if (safeGeneralEmail && isRoleInboxEmail(safeGeneralEmail)) {
      contactsToProcess.push({
        contactType: "ROLE_INBOX",
        fullName: null,
        email: safeGeneralEmail,
      });
    }

    for (const c of contactsToProcess) {
      const cleanName = c.fullName?.trim() || null;
      const validName = cleanName && !isPlaceholderContactName(cleanName) ? cleanName : null;
      const normEmail = normalizeEmail(c.email);

      // Layer 4 strict corporate-domain email guard for T7
      let validEmail: string | null = null;
      if (normEmail) {
        if (
          isFreeEmailDomain(normEmail) ||
          !finalRootDomain ||
          !doesEmailMatchRootDomain(normEmail, finalRootDomain)
        ) {
          rejectedContactsCount += 1;
          continue;
        }
        validEmail = normEmail;
      }

      const validPhone =
        c.phone && isLocationStrictlyInCountry(countryCode, { phone: c.phone })
          ? normalizePhoneE164(c.phone, countryCode)
          : null;

      if (!validName && !validEmail && !validPhone && !c.linkedinUrl) {
        rejectedContactsCount += 1;
        continue;
      }

      const res = await upsertEntityContact(
        prisma,
        finalEntityId,
        {
          contactType: c.contactType ?? (validName ? "PERSON" : "ROLE_INBOX"),
          fullName: validName,
          jobTitle: c.jobTitle ?? null,
          department: c.department ?? null,
          email: validEmail,
          emailStatus: "UNVERIFIED", // Strictly forced UNVERIFIED!
          verifiedAt: null, // Strictly forced null!
          phone: validPhone?.e164 ?? null,
          whatsappDigits: validPhone?.whatsappDigits ?? undefined,
          linkedinUrl: c.linkedinUrl ?? null,
          sourceProvider: "ANTIGRAVITY_LOCAL_AGENT",
          confidence: effectiveConfidence,
        },
        "T7_AI_AGENT",
        {
          entityRootDomain: finalRootDomain,
          countryCode,
          fetchedAt: now,
        }
      );

      if (res.action === "SKIPPED") rejectedContactsCount += 1;
    }

    await recomputeExportEntityRollups(prisma, [finalEntityId], { now });

    autoApproved += 1;
    outcomes.push({
      itemKey: item.itemKey,
      outcome: "AUTO_APPROVED_FIRST_PARTY",
      artifactId: artifact.id,
      entityId: finalEntityId,
      brandLinkId,
      autoApproved: true,
      autoApproveReason: autoApproveDecision.reason,
      confidenceScore: effectiveConfidence,
      staleEvidence,
      verifiedCitationsCount: verifiedCitations.length,
      rejectedContactsCount,
    });
  }

  let mutexReleased = false;
  if (payload.jobMutexLockToken) {
    const rel = await releaseJobMutex(prisma, payload.jobType, payload.jobMutexLockToken, provider);
    mutexReleased = rel.released;
  }

  return {
    runId: payload.runId,
    jobType: payload.jobType,
    autoApproved,
    acceptedQuarantined,
    rejected,
    empty,
    idempotentDuplicates,
    lockLost,
    mutexReleased,
    items: outcomes,
  };
}

// ============================================================================
// 4. Subcommand: `sync-gov` (Mutex-Guarded Free Government Open Data Sync)
// ============================================================================

async function runSyncGovCommand(
  prisma: PrismaClient,
  sourcesArg: string,
  acraLimit?: number
): Promise<void> {
  const mutex = await acquireJobMutex(prisma, "gov_registry_sync", 30, DEFAULT_JOB_MUTEX_PROVIDER);
  if (!mutex.acquired || !mutex.lockToken) {
    console.log(
      JSON.stringify(
        {
          skippedBusy: true,
          summaryTh: "งานซิงก์ฐานข้อมูล อย./ทะเบียนรัฐกำลังรันอยู่ในรอบก่อนหน้า ข้ามรอบนี้เพื่อกันการทำงานซ้อน",
        },
        null,
        2
      )
    );
    return;
  }

  try {
    const allowed = new Set(["MY_NPRA", "SG_HSA", "SG_ACRA", "UK_CH"]);
    const parsedSources =
      sourcesArg.trim().toLowerCase() === "all"
        ? (["MY_NPRA", "SG_HSA", "SG_ACRA", "UK_CH"] as Array<
            "MY_NPRA" | "SG_HSA" | "SG_ACRA" | "UK_CH"
          >)
        : (sourcesArg
            .split(",")
            .map((s) => s.trim().toUpperCase())
            .filter((s) => allowed.has(s)) as Array<"MY_NPRA" | "SG_HSA" | "SG_ACRA" | "UK_CH">);

    const result = await runAllFreeGovSyncs(prisma, {
      sources: parsedSources.length > 0 ? parsedSources : undefined,
      acraLimit,
    });

    const summaryTh = [
      `สรุปซิงก์ข้อมูลรัฐฟรี (${parsedSources.join(", ")}) สำเร็จด้วยต้นทุน $0:`,
      `- บริษัทผู้นำเข้าใหม่: +${result.newEntities} ราย (อัปเดต ${result.updatedEntities} ราย)`,
      `- รายการ อย. (FDA SKUs) อัปเดต: ${result.newFdaSkus} รายการ · หมดอายุ (Expired Sweep): ${result.expiredFdaSkus} รายการ`,
      `- ลิงก์แบรนด์→ผู้นำเข้า (APPROVED): ${result.brandLinksUpserted} ลิงก์ · ยืนยันเลข UEN สิงคโปร์ (ACRA): +${result.acraEnriched} บริษัท`,
      `- ข้อผิดพลาด: ${result.errors.length === 0 ? "ไม่มี (0)" : result.errors.map((e) => `${e.provider}: ${e.message}`).join("; ")}`,
    ].join("\n");

    console.log(JSON.stringify({ skippedBusy: false, summaryTh, ...result }, null, 2));
  } finally {
    await releaseJobMutex(prisma, "gov_registry_sync", mutex.lockToken, DEFAULT_JOB_MUTEX_PROVIDER);
  }
}

// ============================================================================
// 5. CLI Argument Parser & Entrypoint
// ============================================================================

function parseCliFlags(argv: string[]): Record<string, string> {
  const flags: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (!token.startsWith("--")) continue;
    const eqIdx = token.indexOf("=");
    if (eqIdx !== -1) {
      flags[token.slice(2, eqIdx)] = token.slice(eqIdx + 1);
    } else {
      const next = argv[i + 1];
      if (next && !next.startsWith("--")) {
        flags[token.slice(2)] = next;
        i += 1;
      } else {
        flags[token.slice(2)] = "true";
      }
    }
  }
  return flags;
}

async function runCli(): Promise<void> {
  const [subcommand, ...rest] = process.argv.slice(2);
  const flags = parseCliFlags(rest);

  if (subcommand === "fetch-page") {
    const url = flags.url;
    if (!url) {
      console.error("Usage: export-agent-job.ts fetch-page --url <https://...>");
      process.exit(1);
    }
    const result = await fetchPageForAgent(url);
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  const prisma = new PrismaClient();
  try {
    if (subcommand === "claim") {
      const jobRaw = flags.job;
      if (
        jobRaw !== "brand_importer_discovery" &&
        jobRaw !== "website_deep_audit" &&
        jobRaw !== "contact_catalog_verify" &&
        jobRaw !== "deep_company_research"
      ) {
        console.error(
          "Usage: export-agent-job.ts claim --job brand_importer_discovery|website_deep_audit|contact_catalog_verify|deep_company_research [--limit 5] [--country XX]"
        );
        process.exit(1);
      }
      const limit = flags.limit ? parseInt(flags.limit, 10) : 5;
      const res = await claimAgentWork(prisma, {
        jobType: jobRaw,
        limit: Number.isFinite(limit) ? limit : 5,
        countryCode: flags.country ?? null,
      });
      console.log(JSON.stringify(res, null, 2));
      return;
    }

    if (subcommand === "ingest") {
      const fileArg = flags.file;
      if (!fileArg) {
        console.error("Usage: export-agent-job.ts ingest --file /Users/light/my-crm/.export-agent-tmp/<runId>.json");
        process.exit(1);
      }
      fs.mkdirSync(AGENT_TMP_DIR, { recursive: true });
      const resolvedFile = path.resolve(fileArg);
      const allowedRoot = path.resolve(AGENT_TMP_DIR) + path.sep;
      if (!resolvedFile.startsWith(allowedRoot) || !resolvedFile.endsWith(".json")) {
        throw new Error(
          `Security boundary violation: --file must be a .json file inside ${AGENT_TMP_DIR}`
        );
      }
      if (fs.lstatSync(resolvedFile).isSymbolicLink()) {
        throw new Error("Security boundary violation: symlink payloads are strictly forbidden");
      }
      const realAllowedRoot = fs.realpathSync(AGENT_TMP_DIR) + path.sep;
      const realFile = fs.realpathSync(resolvedFile);
      if (!realFile.startsWith(realAllowedRoot) || !realFile.endsWith(".json")) {
        throw new Error(
          `Security boundary violation: resolved file escapes ${AGENT_TMP_DIR}`
        );
      }
      const rawJson = JSON.parse(fs.readFileSync(realFile, "utf8"));
      // Production CLI ALWAYS uses real live HTTP Layer 2 verification (zero bypass flags!).
      const res = await ingestResearchPayload(prisma, rawJson);
      console.log(JSON.stringify(res, null, 2));
      return;
    }

    if (subcommand === "sync-gov") {
      const sources = flags.sources ?? "all";
      const acraLimit = flags["acra-limit"] ? parseInt(flags["acra-limit"], 10) : undefined;
      await runSyncGovCommand(
        prisma,
        sources,
        acraLimit && Number.isFinite(acraLimit) ? acraLimit : undefined
      );
      return;
    }

    console.error("Unknown subcommand. Expected one of: claim | fetch-page | ingest | sync-gov");
    process.exit(1);
  } finally {
    await prisma.$disconnect();
  }
}

const isDirectExecution =
  typeof process !== "undefined" &&
  process.argv[1] &&
  process.argv[1].endsWith("export-agent-job.ts");

if (isDirectExecution) {
  runCli().catch((err) => {
    console.error(
      JSON.stringify({
        error: err instanceof Error ? err.message : String(err),
      })
    );
    process.exit(1);
  });
}
