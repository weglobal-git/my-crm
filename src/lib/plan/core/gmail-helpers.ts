/**
 * Pure Gmail threading, recipient resolution, noise filtering, and signature helpers.
 * Zero `server-only` imports so client components, server routes, and unit tests share one contract.
 */

import {
  extractEmailAddress,
  type GmailHistoryMessageDto,
} from "./tracking-types";

export interface GmailThreadGroup {
  threadKey: string;
  threadId: string | null;
  subject: string;
  messages: GmailHistoryMessageDto[];
  lastMessage: GmailHistoryMessageDto;
  lastHumanMessage: GmailHistoryMessageDto | null;
  hasInbound: boolean;
  latestDateMs: number;
}

export interface ResolvedReplyDraftContext {
  to: string;
  cc: string;
  subject: string;
  threadId: string | null;
  inReplyTo: string | null;
  references: string | null;
  quotedText: string;
  isFollowUp: boolean;
  canReplyAll: boolean;
}

const NOISE_SENDER_PATTERN =
  /^(?:mailer-daemon|postmaster|no-?reply|donotreply|auto-?reply|bounce|notifications?|daemon)@/i;

const NOISE_SUBJECT_PATTERN =
  /\b(?:out of office|automatic reply|auto[- ]?reply|vacation reply|delivery status notification|undeliverable|mail delivery subsystem|returned mail|failure notice|auto-response)\b/i;

/**
 * Extracts all unique lowercase email addresses from an RFC 5322 header
 * such as `"Alice" <a@co.com>, b@co.com, Bob <c@co.com>`.
 */
export function parseEmailAddressList(
  headerValue: string | null | undefined
): string[] {
  if (!headerValue) return [];
  const matches = headerValue.match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi);
  if (!matches) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of matches) {
    const clean = raw.trim().toLowerCase();
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
  }
  return out;
}

/**
 * Checks whether an email address matches the connected Export Gmail account.
 */
export function isSelfEmailAddress(
  candidate: string | null | undefined,
  myEmail: string | null | undefined
): boolean {
  const cleanCandidate = extractEmailAddress(candidate);
  const cleanMine = extractEmailAddress(myEmail);
  return Boolean(cleanCandidate && cleanMine && cleanCandidate === cleanMine);
}

/**
 * Deterministic zero-cost RFC 3834 & heuristic filter for automated noise
 * (Out-of-Office, Mailer-Daemon bounces, bulk newsletters) so they never
 * hijack reply targets or falsely move Kanban cards to "Replied".
 */
export function isAutomatedNoiseEmail(params: {
  from?: string | null;
  subject?: string | null;
  autoSubmitted?: string | null;
  precedence?: string | null;
  listUnsubscribe?: string | null;
}): boolean {
  const fromEmail = extractEmailAddress(params.from) || "";
  if (fromEmail && NOISE_SENDER_PATTERN.test(fromEmail)) {
    return true;
  }

  const autoSubmitted = (params.autoSubmitted || "").trim().toLowerCase();
  if (autoSubmitted && autoSubmitted !== "no") {
    return true;
  }

  const precedence = (params.precedence || "").trim().toLowerCase();
  if (
    precedence === "bulk" ||
    precedence === "junk" ||
    precedence === "auto_reply" ||
    precedence === "list"
  ) {
    return true;
  }

  const subject = (params.subject || "").trim();
  if (subject && NOISE_SUBJECT_PATTERN.test(subject)) {
    return true;
  }

  if (params.listUnsubscribe && params.listUnsubscribe.trim().length > 0) {
    return true;
  }

  return false;
}

/**
 * Builds an RFC 5322 compliant `References` header by appending the target message's
 * `Message-ID` onto the existing thread `References` chain (deduplicated, bounded).
 * Keeps Outlook / Microsoft 365 clients properly threaded alongside Gmail's `threadId`.
 */
export function buildReferencesChain(
  existingReferences: string | null | undefined,
  inReplyTo: string | null | undefined
): string | null {
  const tokens: string[] = [];
  const seen = new Set<string>();

  const collect = (raw: string | null | undefined) => {
    if (!raw) return;
    const matches = raw.match(/<[^<>\s]+>/g);
    const items = matches && matches.length > 0 ? matches : [raw.trim()];
    for (const item of items) {
      const clean = item.trim();
      if (!clean || seen.has(clean)) continue;
      seen.add(clean);
      tokens.push(clean);
    }
  };

  collect(existingReferences);
  collect(inReplyTo);

  if (tokens.length === 0) return null;
  // Keep first root ID + latest 9 IDs if thread gets very long (RFC 5322 friendly)
  const bounded =
    tokens.length > 10 ? [tokens[0], ...tokens.slice(-9)] : tokens;
  return bounded.join(" ");
}

/**
 * Formats a clean plain-text Gmail-style quoted block of the target message
 * so Outlook / corporate mail clients show prior thread context cleanly.
 */
export function formatQuotedReplyBlock(msg: {
  from: string;
  date: string;
  bodyText: string;
}): string {
  const body = (msg.bodyText || "").trim();
  if (!body) return "";
  const d = new Date(msg.date);
  const formattedDate = Number.isNaN(d.getTime())
    ? msg.date
    : new Intl.DateTimeFormat("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      }).format(d);
  const clipped = body.length > 1600 ? `${body.slice(0, 1600)}...` : body;
  const quotedLines = clipped
    .split(/\r?\n/)
    .map((line) => (line.length > 0 ? `> ${line}` : ">"))
    .join("\n");
  return `On ${formattedDate}, ${msg.from} wrote:\n${quotedLines}`;
}

/**
 * Resolves exact `To`, `Cc`, `Subject`, `threadId`, `In-Reply-To`, `References`,
 * and `quotedText` when replying or following up on a specific email message.
 * Prevents self-replies, honors `Reply-To`, and supports `Reply All` with CC preservation.
 */
export function resolveReplyDraftContext(params: {
  targetMsg: GmailHistoryMessageDto | null;
  myEmail: string | null | undefined;
  fallbackEmail: string;
  fallbackSubject: string;
  replyAll?: boolean;
}): ResolvedReplyDraftContext {
  const { targetMsg, myEmail, fallbackEmail, fallbackSubject, replyAll = false } =
    params;
  const myClean = extractEmailAddress(myEmail);

  if (!targetMsg) {
    const safeFallback =
      fallbackEmail && !isSelfEmailAddress(fallbackEmail, myClean)
        ? fallbackEmail.trim()
        : "";
    return {
      to: safeFallback,
      cc: "",
      subject: fallbackSubject,
      threadId: null,
      inReplyTo: null,
      references: null,
      quotedText: "",
      isFollowUp: false,
      canReplyAll: false,
    };
  }

  const isFollowUp = targetMsg.direction === "SENT";
  const replyToAddrs = parseEmailAddressList(targetMsg.replyTo).filter(
    (a) => a !== myClean
  );
  const fromAddrs = parseEmailAddressList(targetMsg.from).filter(
    (a) => a !== myClean
  );
  const toAddrs = parseEmailAddressList(targetMsg.to).filter(
    (a) => a !== myClean
  );
  const ccAddrs = parseEmailAddressList(targetMsg.cc).filter(
    (a) => a !== myClean
  );

  let primaryToList: string[] = [];
  if (isFollowUp) {
    // Follow-up on our own sent email -> send to original recipient(s), never ourselves
    primaryToList = toAddrs.length > 0 ? toAddrs : [];
  } else {
    // Inbound customer email -> prefer Reply-To over From
    primaryToList = replyToAddrs.length > 0 ? replyToAddrs : fromAddrs;
  }

  if (
    primaryToList.length === 0 &&
    fallbackEmail &&
    !isSelfEmailAddress(fallbackEmail, myClean)
  ) {
    primaryToList = [fallbackEmail.trim().toLowerCase()];
  }

  const primarySet = new Set(primaryToList);
  const secondaryPool = [
    ...(isFollowUp ? [] : toAddrs),
    ...ccAddrs,
  ].filter((a) => !primarySet.has(a));
  const uniqueSecondary = Array.from(new Set(secondaryPool));
  const canReplyAll = uniqueSecondary.length > 0;

  const toStr = primaryToList.join(", ");
  const ccStr = replyAll ? uniqueSecondary.join(", ") : "";
  const baseSubj = targetMsg.subject?.trim() || fallbackSubject;
  const subject = /^re:/i.test(baseSubj) ? baseSubj : `Re: ${baseSubj}`;
  const inReplyTo = targetMsg.messageIdHeader?.trim() || null;
  const references = buildReferencesChain(
    targetMsg.referencesHeader,
    inReplyTo
  );

  return {
    to: toStr,
    cc: ccStr,
    subject,
    threadId: targetMsg.threadId || null,
    inReplyTo,
    references,
    quotedText: formatQuotedReplyBlock({
      from: targetMsg.from,
      date: targetMsg.date,
      bodyText: targetMsg.bodyText,
    }),
    isFollowUp,
    canReplyAll,
  };
}

/**
 * Groups flat chronological messages from an importer's Gmail history into distinct
 * conversation threads (ordered newest-activity first) so multi-topic companies
 * never mix up reply targets or subjects.
 */
export function groupMessagesByThread(
  messages: GmailHistoryMessageDto[]
): GmailThreadGroup[] {
  const byKey = new Map<string, GmailHistoryMessageDto[]>();
  for (const msg of messages) {
    const key = msg.threadId?.trim() || `msg:${msg.id}`;
    const list = byKey.get(key) ?? [];
    list.push(msg);
    byKey.set(key, list);
  }

  const groups: GmailThreadGroup[] = [];
  for (const [threadKey, msgs] of byKey.entries()) {
    const sorted = [...msgs].sort(
      (a, b) => new Date(a.date).getTime() - new Date(b.date).getTime()
    );
    const lastMessage = sorted[sorted.length - 1];
    const lastHumanMessage =
      [...sorted].reverse().find((m) => !m.isAutomatedNoise) ?? null;
    const rawSubject =
      sorted[0]?.subject?.replace(/^re:\s*/i, "").trim() ||
      lastMessage.subject ||
      "(No subject)";
    const latestDateMs = new Date(lastMessage.date).getTime() || 0;
    groups.push({
      threadKey,
      threadId: lastMessage.threadId || null,
      subject: rawSubject,
      messages: sorted,
      lastMessage,
      lastHumanMessage,
      hasInbound: sorted.some(
        (m) => m.direction === "RECEIVED" && !m.isAutomatedNoise
      ),
      latestDateMs,
    });
  }

  return groups.sort((a, b) => b.latestDateMs - a.latestDateMs);
}

/**
 * Ensures an AI-generated reply body always ends with the complete SB Interlab signature
 * (title, company, WhatsApp, website). If the model emitted only a bare sign-off like
 * `Best regards,\nJakkaphan` without company details, strips that stub and appends
 * the full signature so contact details are never silently lost.
 */
export function ensureFullCompanySignature(
  body: string,
  fullSignature: string,
  lang: "EN" | "TH"
): string {
  const trimmedBody = body.trim();
  const trimmedSig = fullSignature.trim();
  if (!trimmedSig) return trimmedBody;

  const hasCompanyFooter =
    /sb\s+interlab|carebeau-enjoy\.com/i.test(trimmedBody);
  if (hasCompanyFooter) {
    return trimmedBody;
  }

  const stubSignoffPattern =
    lang === "TH"
      ? /\n+(?:ขอแสดงความนับถือ|ด้วยความนับถือ|ด้วยความเคารพ|ขอบคุณครับ|ขอบคุณมากครับ)[\s\S]{0,120}$/
      : /\n+(?:best regards|kind regards|warm regards|regards|sincerely|cheers|thanks)[,.]?(?:\s*\n+[^\n]{1,60}){0,3}\s*$/i;

  const withoutStub = trimmedBody.replace(stubSignoffPattern, "").trimEnd();
  return `${withoutStub}\n\n${trimmedSig}`;
}

/**
 * Builds length-bounded Gmail search query strings scoped strictly to tracked
 * corporate domains and uncovered contact emails (e.g. generic @gmail.com contacts).
 * Keeps every query well under Gmail's query-length limit even at 100+ tracked companies.
 */
export function buildChunkedGmailSearchQueries(params: {
  prefix: string;
  operator: "from" | "to";
  domains: Iterable<string>;
  emails: Iterable<string>;
  maxQueryChars?: number;
  maxTermsPerChunk?: number;
}): string[] {
  const {
    prefix,
    operator,
    domains,
    emails,
    maxQueryChars = 420,
    maxTermsPerChunk = 20,
  } = params;

  const domainSet = new Set<string>();
  const terms: string[] = [];

  for (const rawDomain of domains) {
    const clean = rawDomain.trim().toLowerCase();
    if (!clean || domainSet.has(clean)) continue;
    domainSet.add(clean);
    terms.push(`${operator}:@${clean}`);
  }

  const seenEmails = new Set<string>();
  for (const rawEmail of emails) {
    const clean = rawEmail.trim().toLowerCase();
    if (!clean || !clean.includes("@") || seenEmails.has(clean)) continue;
    seenEmails.add(clean);
    const domainPart = clean.split("@")[1] || "";
    // Skip individual email if its entire corporate domain is already included
    if (domainPart && domainSet.has(domainPart)) continue;
    terms.push(`${operator}:${clean}`);
  }

  if (terms.length === 0) return [];

  const queries: string[] = [];
  let current: string[] = [];
  let currentLen = prefix.length + 4;

  for (const term of terms) {
    const addition = current.length === 0 ? term.length : term.length + 4; // " OR "
    if (
      current.length > 0 &&
      (current.length >= maxTermsPerChunk || currentLen + addition > maxQueryChars)
    ) {
      queries.push(`${prefix} (${current.join(" OR ")})`);
      current = [term];
      currentLen = prefix.length + 4 + term.length;
    } else {
      current.push(term);
      currentLen += addition;
    }
  }

  if (current.length > 0) {
    queries.push(`${prefix} (${current.join(" OR ")})`);
  }

  return queries;
}

/**
 * Runs an async worker over items with bounded concurrency (parallel batches)
 * to eliminate serial HTTP waterfall latency while respecting Gmail API rate limits.
 */
export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T) => Promise<R>
): Promise<R[]> {
  if (items.length === 0) return [];
  const limit = Math.max(1, Math.min(concurrency, items.length));
  const results = new Array<R>(items.length);
  let cursor = 0;

  await Promise.all(
    Array.from({ length: limit }, async () => {
      while (cursor < items.length) {
        const idx = cursor++;
        results[idx] = await worker(items[idx]);
      }
    })
  );

  return results;
}

/**
 * Auto Ping-Pong stage transition when a genuine customer reply arrives:
 * - Sent Email (PITCH_SENT) / legacy HOMEWORK / null -> REPLIED ("Action needed")
 * - Negotiate / Visit / Dropped stay untouched (never pulled backward).
 */
export function resolveStageAfterInboundReply(
  currentStage: string | null | undefined
): string {
  if (!currentStage || currentStage === "PITCH_SENT" || currentStage === "HOMEWORK") {
    return "REPLIED";
  }
  return currentStage;
}

/**
 * Auto Ping-Pong stage transition when WE send an email/reply to the prospect:
 * - Replied / legacy HOMEWORK / null -> PITCH_SENT ("Awaiting their reply")
 * - Negotiate / Visit / Dropped stay untouched (never pulled backward).
 */
export function resolveStageAfterOutboundEmail(
  currentStage: string | null | undefined
): string {
  if (!currentStage || currentStage === "REPLIED" || currentStage === "HOMEWORK") {
    return "PITCH_SENT";
  }
  return currentStage;
}
