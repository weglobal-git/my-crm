/**
 * Pure Account-Level Multi-Mailbox Gmail types & deterministic helpers.
 * Zero `server-only` imports so client components, server actions, AI tools,
 * and unit tests share one authoritative contract.
 */

import {
  extractCorporateDomainFromEmail,
  extractEmailAddress,
} from "@/lib/plan/core/tracking-types";
import {
  buildReferencesChain,
  formatQuotedReplyBlock,
  isInternalTeamEmail,
  parseEmailAddressList,
} from "@/lib/plan/core/gmail-helpers";
import type { GmailInboundAttachment } from "./gmail-mime-core";

export type GmailMailboxSlot = "primary" | "secondary";

export const DEFAULT_GMAIL_RETURN_PATH = "/radar?view=tracking";

export interface AccountGmailMailboxStatus {
  slot: GmailMailboxSlot;
  label: string;
  configured: boolean;
  connected: boolean;
  /** True when an encrypted token exists in DB but this environment's encryption key cannot decrypt it. */
  keyMismatch?: boolean;
  emailAddress: string | null;
  connectedAt: string | null;
  lastSyncedAt: string | null;
}

export interface AccountGmailStatusResponse {
  configured: boolean;
  hasAnyConnected: boolean;
  mailboxes: AccountGmailMailboxStatus[];
  redirectUriHint: string;
}

export interface AccountGmailMessageDTO {
  id: string;
  threadId: string | null;
  mailboxSlot: GmailMailboxSlot;
  mailboxEmail: string;
  alsoSeenInMailboxes?: string[];
  direction: "SENT" | "RECEIVED";
  from: string;
  to: string;
  cc: string | null;
  replyTo: string | null;
  subject: string;
  date: string;
  snippet: string;
  bodyText: string;
  messageIdHeader: string | null;
  referencesHeader: string | null;
  isAutomatedNoise: boolean;
  attachmentNames: string[];
  attachments?: GmailInboundAttachment[];
}

export interface AccountGmailThreadDTO {
  threadKey: string;
  threadId: string | null;
  primaryMailboxSlot: GmailMailboxSlot;
  primaryMailboxEmail: string;
  involvedMailboxes: string[];
  subject: string;
  messages: AccountGmailMessageDTO[];
  lastMessage: AccountGmailMessageDTO;
  lastHumanMessage: AccountGmailMessageDTO | null;
  hasInbound: boolean;
  latestDateMs: number;
}

export interface AccountGmailHistoryResponse {
  configured: boolean;
  hasAnyConnected: boolean;
  mailboxes: AccountGmailMailboxStatus[];
  matchedAddresses: string[];
  matchedDomains: string[];
  threads: AccountGmailThreadDTO[];
  totalMessages: number;
  queryApplied: string | null;
}

export interface GmailOAuthStatePayload {
  slot: GmailMailboxSlot;
  returnTo: string;
}

export function normalizeGmailMailboxSlot(
  raw: string | null | undefined
): GmailMailboxSlot {
  return raw === "secondary" ? "secondary" : "primary";
}

/**
 * Allows only relative in-app paths (prevents open-redirect attacks in OAuth state).
 */
export function sanitizeGmailReturnTo(raw: string | null | undefined): string {
  if (!raw || typeof raw !== "string") return DEFAULT_GMAIL_RETURN_PATH;
  const trimmed = raw.trim();
  if (
    !trimmed.startsWith("/") ||
    trimmed.startsWith("//") ||
    trimmed.includes("\\") ||
    /[\r\n]/.test(trimmed)
  ) {
    return DEFAULT_GMAIL_RETURN_PATH;
  }
  return trimmed.slice(0, 200);
}

export function encodeGmailOAuthState(payload: {
  slot?: GmailMailboxSlot | string | null;
  returnTo?: string | null;
}): string {
  const clean: GmailOAuthStatePayload = {
    slot: normalizeGmailMailboxSlot(payload.slot),
    returnTo: sanitizeGmailReturnTo(payload.returnTo),
  };
  const json = JSON.stringify(clean);
  if (typeof Buffer !== "undefined") {
    return Buffer.from(json, "utf8").toString("base64url");
  }
  return btoa(json).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function decodeGmailOAuthState(
  raw: string | null | undefined
): GmailOAuthStatePayload {
  const fallback: GmailOAuthStatePayload = {
    slot: "primary",
    returnTo: DEFAULT_GMAIL_RETURN_PATH,
  };
  if (!raw || typeof raw !== "string") return fallback;
  try {
    const normalized = raw.replace(/-/g, "+").replace(/_/g, "/");
    const decoded =
      typeof Buffer !== "undefined"
        ? Buffer.from(normalized, "base64").toString("utf8")
        : atob(normalized);
    const parsed = JSON.parse(decoded) as Partial<GmailOAuthStatePayload>;
    return {
      slot: normalizeGmailMailboxSlot(parsed.slot),
      returnTo: sanitizeGmailReturnTo(parsed.returnTo),
    };
  } catch {
    return fallback;
  }
}

export function appendQueryParamsToPath(
  relativePath: string,
  params: Record<string, string | null | undefined>
): string {
  const safePath = sanitizeGmailReturnTo(relativePath);
  const url = new URL(safePath, "https://crm.local");
  for (const [key, val] of Object.entries(params)) {
    if (val !== null && val !== undefined && val !== "") {
      url.searchParams.set(key, val);
    }
  }
  return `${url.pathname}${url.search}${url.hash}`;
}

export interface AccountEmailTargets {
  externalEmails: string[];
  corporateDomains: string[];
  internalDomains: string[];
}

function cleanWebsiteHost(website: string | null | undefined): string | null {
  if (!website) return null;
  try {
    const u = new URL(
      website.startsWith("http://") || website.startsWith("https://")
        ? website
        : `https://${website}`
    );
    const host = u.hostname.replace(/^www\./i, "").toLowerCase().trim();
    if (!host.includes(".")) return null;
    // Reuse extractCorporateDomainFromEmail to reject generic hosts like gmail.com
    return extractCorporateDomainFromEmail(`probe@${host}`);
  } catch {
    return null;
  }
}

/**
 * Resolves the exact external email addresses and non-public corporate domains
 * belonging to a CRM Account while strictly blocking our own internal mailboxes
 * and company domain (e.g., @carebeau-enjoy.com).
 */
export function collectAccountEmailTargets(params: {
  companyEmail?: string | null;
  companyEmails?: ReadonlyArray<string | null | undefined>;
  contactEmails?: ReadonlyArray<string | null | undefined>;
  boundChannelEmails?: ReadonlyArray<string | null | undefined>;
  exportEntityDomains?: ReadonlyArray<string | null | undefined>;
  exportEntityWebsites?: ReadonlyArray<string | null | undefined>;
  internalEmails: ReadonlyArray<string | null | undefined>;
}): AccountEmailTargets {
  const cleanInternals: string[] = [];
  const internalDomainSet = new Set<string>();
  for (const raw of params.internalEmails) {
    const clean = extractEmailAddress(raw);
    if (!clean) continue;
    cleanInternals.push(clean);
    const corpDom = extractCorporateDomainFromEmail(clean);
    if (corpDom) internalDomainSet.add(corpDom);
  }
  const primaryInternal = cleanInternals[0] || null;
  const isInternal = (addr: string) =>
    cleanInternals.includes(addr) ||
    isInternalTeamEmail(addr, primaryInternal, internalDomainSet);

  const emailSet = new Set<string>();
  const domainSet = new Set<string>();

  const addEmailsFrom = (raw: string | null | undefined) => {
    for (const addr of parseEmailAddressList(raw)) {
      if (!addr || isInternal(addr)) continue;
      emailSet.add(addr);
      const corp = extractCorporateDomainFromEmail(addr);
      if (corp && !internalDomainSet.has(corp)) {
        domainSet.add(corp);
      }
    }
  };

  addEmailsFrom(params.companyEmail);
  for (const e of params.companyEmails ?? []) addEmailsFrom(e);
  for (const e of params.contactEmails ?? []) addEmailsFrom(e);
  for (const e of params.boundChannelEmails ?? []) addEmailsFrom(e);

  for (const rawDom of params.exportEntityDomains ?? []) {
    const clean = rawDom?.trim().toLowerCase().replace(/^@+/, "") || "";
    const corp = clean ? extractCorporateDomainFromEmail(`probe@${clean}`) : null;
    if (corp && !internalDomainSet.has(corp)) {
      domainSet.add(corp);
    }
  }
  for (const rawWeb of params.exportEntityWebsites ?? []) {
    const corp = cleanWebsiteHost(rawWeb);
    if (corp && !internalDomainSet.has(corp)) {
      domainSet.add(corp);
    }
  }

  return {
    externalEmails: Array.from(emailSet),
    corporateDomains: Array.from(domainSet),
    internalDomains: Array.from(internalDomainSet),
  };
}

/**
 * Builds a bounded Gmail search query scoped strictly to an Account's external
 * emails and corporate domains, with optional user/AI keyword filter.
 */
export function buildAccountGmailSearchQuery(params: {
  externalEmails: readonly string[];
  corporateDomains: readonly string[];
  keyword?: string | null;
}): string | null {
  const terms: string[] = [];
  const coveredDomains = new Set<string>();

  for (const rawDom of params.corporateDomains.slice(0, 4)) {
    const dom = rawDom.trim().toLowerCase();
    if (!dom || coveredDomains.has(dom)) continue;
    coveredDomains.add(dom);
    terms.push(`from:@${dom}`, `to:@${dom}`, `cc:@${dom}`);
  }

  for (const rawEmail of params.externalEmails.slice(0, 8)) {
    const addr = rawEmail.trim().toLowerCase();
    if (!addr.includes("@")) continue;
    const dom = addr.split("@")[1] || "";
    if (dom && coveredDomains.has(dom)) continue;
    terms.push(`from:${addr}`, `to:${addr}`);
  }

  if (terms.length === 0) return null;
  const scopeClause = `(${terms.join(" OR ")})`;

  const cleanKeyword = (params.keyword || "")
    .replace(/[\r\n]+/g, " ")
    .replace(/[{}()]/g, " ")
    .trim()
    .slice(0, 100);

  if (!cleanKeyword) return scopeClause;
  return `${scopeClause} ${cleanKeyword}`;
}

function normalizeRfcMessageId(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const clean = raw.trim().toLowerCase();
  if (!clean) return null;
  const bracketed = clean.match(/<[^<>\s]+>/);
  return bracketed ? bracketed[0] : clean;
}

function normalizeSubjectKey(subject: string | null | undefined): string {
  const stripped = (subject || "")
    .replace(/^(?:(?:re|fwd|fw)\s*:\s*)+/gi, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
  return stripped || "(no subject)";
}

/**
 * Merges messages fetched from multiple connected mailboxes (e.g. export@ & salesexport@)
 * and deduplicates copies of the same RFC email (such as messages where both mailboxes were
 * in To/Cc), preferring the primary mailbox while noting all mailboxes that hold a copy.
 */
export function mergeAndDeduplicateMailboxMessages(
  messages: readonly AccountGmailMessageDTO[]
): AccountGmailMessageDTO[] {
  const byDedupKey = new Map<string, AccountGmailMessageDTO>();

  for (const msg of messages) {
    const rfcId = normalizeRfcMessageId(msg.messageIdHeader);
    const dedupKey = rfcId ? `rfc:${rfcId}` : `${msg.mailboxSlot}:${msg.id}`;
    const existing = byDedupKey.get(dedupKey);

    if (!existing) {
      byDedupKey.set(dedupKey, {
        ...msg,
        alsoSeenInMailboxes: [msg.mailboxEmail],
      });
      continue;
    }

    const seenSet = new Set(existing.alsoSeenInMailboxes ?? [existing.mailboxEmail]);
    seenSet.add(msg.mailboxEmail);
    const allSeen = Array.from(seenSet);

    // Prefer primary mailbox as canonical record, or SENT over RECEIVED if identical RFC ID
    const shouldReplace =
      (msg.mailboxSlot === "primary" && existing.mailboxSlot !== "primary") ||
      (msg.direction === "SENT" && existing.direction !== "SENT");

    const winner = shouldReplace ? msg : existing;
    byDedupKey.set(dedupKey, {
      ...winner,
      alsoSeenInMailboxes: allSeen,
    });
  }

  return Array.from(byDedupKey.values()).sort(
    (a, b) => new Date(a.date).getTime() - new Date(b.date).getTime()
  );
}

/**
 * Groups deduplicated multi-mailbox messages into clean conversation threads
 * ordered newest-activity first. Uses RFC Message-ID / References linkage when available
 * so a thread spanning export@ and salesexport@ still groups cleanly together.
 */
export function groupAccountGmailThreads(
  messages: readonly AccountGmailMessageDTO[]
): AccountGmailThreadDTO[] {
  const sorted = [...messages].sort(
    (a, b) => new Date(a.date).getTime() - new Date(b.date).getTime()
  );

  // Map RFC message IDs & mailbox-scoped threadIds to a canonical group key
  const rfcToGroup = new Map<string, string>();
  const mailboxThreadToGroup = new Map<string, string>();
  const subjectToGroup = new Map<string, string>();
  const buckets = new Map<string, AccountGmailMessageDTO[]>();

  for (const msg of sorted) {
    const rfcId = normalizeRfcMessageId(msg.messageIdHeader);
    const refIds = (msg.referencesHeader?.match(/<[^<>\s]+>/g) ?? []).map((r) =>
      r.toLowerCase()
    );
    const mbThreadKey = msg.threadId ? `${msg.mailboxSlot}:${msg.threadId}` : null;
    const subjKey = normalizeSubjectKey(msg.subject);

    let groupKey: string | undefined;
    if (mbThreadKey && mailboxThreadToGroup.has(mbThreadKey)) {
      groupKey = mailboxThreadToGroup.get(mbThreadKey);
    }
    if (!groupKey) {
      for (const ref of refIds) {
        if (rfcToGroup.has(ref)) {
          groupKey = rfcToGroup.get(ref);
          break;
        }
      }
    }
    if (!groupKey && rfcId && rfcToGroup.has(rfcId)) {
      groupKey = rfcToGroup.get(rfcId);
    }
    if (!groupKey && subjKey !== "(no subject)" && subjectToGroup.has(subjKey)) {
      groupKey = subjectToGroup.get(subjKey);
    }
    if (!groupKey) {
      groupKey = mbThreadKey || (rfcId ? `rfc:${rfcId}` : `msg:${msg.mailboxSlot}:${msg.id}`);
    }

    if (mbThreadKey) mailboxThreadToGroup.set(mbThreadKey, groupKey);
    if (rfcId) rfcToGroup.set(rfcId, groupKey);
    for (const ref of refIds) rfcToGroup.set(ref, groupKey);
    if (subjKey !== "(no subject)") subjectToGroup.set(subjKey, groupKey);

    const list = buckets.get(groupKey) ?? [];
    list.push(msg);
    buckets.set(groupKey, list);
  }

  const threads: AccountGmailThreadDTO[] = [];
  for (const [threadKey, list] of buckets.entries()) {
    const ordered = [...list].sort(
      (a, b) => new Date(a.date).getTime() - new Date(b.date).getTime()
    );
    const lastMessage = ordered[ordered.length - 1];
    const lastHumanMessage =
      [...ordered].reverse().find((m) => !m.isAutomatedNoise) ?? null;
    const anchor = lastHumanMessage ?? lastMessage;
    const rawSubject =
      ordered[0]?.subject?.replace(/^(?:re:\s*)+/i, "").trim() ||
      lastMessage.subject ||
      "(No subject)";
    const involved = new Set<string>();
    for (const m of ordered) {
      involved.add(m.mailboxEmail);
      for (const also of m.alsoSeenInMailboxes ?? []) involved.add(also);
    }

    threads.push({
      threadKey,
      threadId: anchor.threadId,
      primaryMailboxSlot: anchor.mailboxSlot,
      primaryMailboxEmail: anchor.mailboxEmail,
      involvedMailboxes: Array.from(involved),
      subject: rawSubject,
      messages: ordered,
      lastMessage,
      lastHumanMessage,
      hasInbound: ordered.some((m) => m.direction === "RECEIVED" && !m.isAutomatedNoise),
      latestDateMs: new Date(lastMessage.date).getTime() || 0,
    });
  }

  return threads.sort((a, b) => b.latestDateMs - a.latestDateMs);
}

export interface AccountReplyDraftContext {
  mailboxSlot: GmailMailboxSlot;
  to: string;
  cc: string;
  subject: string;
  /** Only populated when replying from the SAME mailbox that owns targetMsg.threadId */
  threadId: string | null;
  inReplyTo: string | null;
  references: string | null;
  quotedText: string;
  isFollowUp: boolean;
  canReplyAll: boolean;
}

/**
 * Multi-mailbox-safe reply draft resolver:
 * - Excludes ALL connected internal team mailboxes from To/Cc so we never reply to ourselves.
 * - Defaults `mailboxSlot` to the mailbox that handled `targetMsg` (or falls back to available).
 * - Only forwards Gmail `threadId` when sending from the SAME mailbox (Gmail threadIds are
 *   mailbox-scoped; cross-mailbox replies still thread cleanly via RFC In-Reply-To & References).
 */
export function resolveAccountReplyDraftContext(params: {
  targetMsg: AccountGmailMessageDTO | null;
  selectedMailboxSlot?: GmailMailboxSlot;
  connectedMailboxes: ReadonlyArray<{ slot: GmailMailboxSlot; emailAddress: string }>;
  fallbackEmail: string;
  fallbackSubject: string;
  replyAll?: boolean;
}): AccountReplyDraftContext {
  const internalSet = new Set(
    params.connectedMailboxes
      .map((m) => extractEmailAddress(m.emailAddress))
      .filter((e): e is string => Boolean(e))
  );
  const internalDomains = new Set(
    Array.from(internalSet)
      .map((e) => extractCorporateDomainFromEmail(e))
      .filter((d): d is string => Boolean(d))
  );
  const firstInternal = Array.from(internalSet)[0] || null;
  const isOwnOrInternal = (addr: string) =>
    internalSet.has(addr) || isInternalTeamEmail(addr, firstInternal, internalDomains);

  const defaultSlot: GmailMailboxSlot =
    params.selectedMailboxSlot ||
    (params.targetMsg &&
    params.connectedMailboxes.some((m) => m.slot === params.targetMsg?.mailboxSlot)
      ? params.targetMsg.mailboxSlot
      : params.connectedMailboxes[0]?.slot || "primary");

  if (!params.targetMsg) {
    const safeFallback =
      params.fallbackEmail && !isOwnOrInternal(params.fallbackEmail.trim().toLowerCase())
        ? params.fallbackEmail.trim()
        : "";
    return {
      mailboxSlot: defaultSlot,
      to: safeFallback,
      cc: "",
      subject: params.fallbackSubject,
      threadId: null,
      inReplyTo: null,
      references: null,
      quotedText: "",
      isFollowUp: false,
      canReplyAll: false,
    };
  }

  const msg = params.targetMsg;
  const isFollowUp = msg.direction === "SENT";
  const replyToAddrs = parseEmailAddressList(msg.replyTo).filter((a) => !isOwnOrInternal(a));
  const fromAddrs = parseEmailAddressList(msg.from).filter((a) => !isOwnOrInternal(a));
  const toAddrs = parseEmailAddressList(msg.to).filter((a) => !isOwnOrInternal(a));
  const ccAddrs = parseEmailAddressList(msg.cc).filter((a) => !isOwnOrInternal(a));

  let primaryTo = isFollowUp
    ? toAddrs
    : replyToAddrs.length > 0
      ? replyToAddrs
      : fromAddrs;

  if (primaryTo.length === 0 && params.fallbackEmail) {
    const cleanFallback = extractEmailAddress(params.fallbackEmail);
    if (cleanFallback && !isOwnOrInternal(cleanFallback)) {
      primaryTo = [cleanFallback];
    }
  }

  const primarySet = new Set(primaryTo);
  const secondary = Array.from(
    new Set([...(isFollowUp ? [] : toAddrs), ...ccAddrs].filter((a) => !primarySet.has(a)))
  );

  const baseSubj = msg.subject?.trim() || params.fallbackSubject;
  const subject = /^re:/i.test(baseSubj) ? baseSubj : `Re: ${baseSubj}`;
  const inReplyTo = msg.messageIdHeader?.trim() || null;
  const references = buildReferencesChain(msg.referencesHeader, inReplyTo);
  const sameMailbox = defaultSlot === msg.mailboxSlot;

  return {
    mailboxSlot: defaultSlot,
    to: primaryTo.join(", "),
    cc: params.replyAll ? secondary.join(", ") : "",
    subject,
    threadId: sameMailbox ? msg.threadId : null,
    inReplyTo,
    references,
    quotedText: formatQuotedReplyBlock({
      from: msg.from,
      date: msg.date,
      bodyText: msg.bodyText,
    }),
    isFollowUp,
    canReplyAll: secondary.length > 0,
  };
}
