import type {
  AccountGmailHistoryResponse,
  AccountGmailMessageDTO,
  AccountGmailThreadDTO,
} from "./account-gmail-core";

const BOOLEAN_OPERATORS = new Set(["or", "and", "not"]);

/**
 * Extracts normalized search terms + light English singular/root variants from a Gmail query
 * so both thread-message selection and keyword-centered snippet extraction match words like
 * "attacks" <-> "attack", "outages" <-> "outage", "delayed" <-> "delay".
 */
export function parseGmailSearchTerms(query: string | null | undefined): {
  exactTerms: string[];
  stemTerms: string[];
} {
  if (!query) return { exactTerms: [], stemTerms: [] };
  const rawTokens = query
    .replace(/[()"']/g, " ")
    .split(/\s+/)
    .map((w) => w.trim().toLowerCase())
    .filter(
      (w) =>
        w.length >= 2 &&
        !BOOLEAN_OPERATORS.has(w) &&
        !w.includes(":")
    );

  const exactTerms = Array.from(new Set(rawTokens));
  const stemSet = new Set<string>();
  for (const term of exactTerms) {
    if (term.length >= 5 && term.endsWith("ies")) {
      stemSet.add(`${term.slice(0, -3)}y`);
    } else if (term.length >= 5 && (term.endsWith("es") || term.endsWith("ed"))) {
      stemSet.add(term.slice(0, -2));
      if (term.endsWith("es")) stemSet.add(term.slice(0, -1));
    } else if (term.length >= 6 && term.endsWith("ing")) {
      stemSet.add(term.slice(0, -3));
    } else if (term.length >= 4 && term.endsWith("s") && !term.endsWith("ss")) {
      stemSet.add(term.slice(0, -1));
    }
  }
  const stemTerms = Array.from(stemSet).filter(
    (s) => s.length >= 3 && !exactTerms.includes(s)
  );
  return { exactTerms, stemTerms };
}

function findFirstMatchIndex(
  lowerText: string,
  exactTerms: readonly string[],
  stemTerms: readonly string[]
): number {
  let bestIdx = -1;
  for (const term of exactTerms) {
    const idx = lowerText.indexOf(term);
    if (idx !== -1 && (bestIdx === -1 || idx < bestIdx)) {
      bestIdx = idx;
    }
  }
  if (bestIdx !== -1) return bestIdx;
  for (const stem of stemTerms) {
    const idx = lowerText.indexOf(stem);
    if (idx !== -1 && (bestIdx === -1 || idx < bestIdx)) {
      bestIdx = idx;
    }
  }
  return bestIdx;
}

/**
 * Selects the most relevant messages from a potentially long Gmail thread (up to 50 messages)
 * for an AI tool query. Keeps up to 4 query-matched messages + latest 2 chronological messages
 * so earlier matching emails in long threads (e.g. msg #11 of 19) are never dropped.
 */
export function selectRelevantThreadMessagesForQuery<
  T extends Pick<AccountGmailMessageDTO, "id" | "subject" | "bodyText" | "snippet" | "date">
>(messages: readonly T[], query: string | null | undefined, maxDefault = 5): T[] {
  if (!query || messages.length <= maxDefault) {
    return messages.slice(-maxDefault);
  }
  const { exactTerms, stemTerms } = parseGmailSearchTerms(query);
  if (exactTerms.length === 0) {
    return messages.slice(-maxDefault);
  }
  const matched = messages.filter((m) => {
    const hay = `${m.subject} ${m.bodyText} ${m.snippet}`.toLowerCase();
    return findFirstMatchIndex(hay, exactTerms, stemTerms) !== -1;
  });
  if (matched.length === 0) {
    return messages.slice(-maxDefault);
  }
  const picked = new Map<string, T>();
  for (const m of matched.slice(-4)) picked.set(m.id, m);
  for (const m of messages.slice(-2)) picked.set(m.id, m);
  return Array.from(picked.values()).sort(
    (a, b) => new Date(a.date).getTime() - new Date(b.date).getTime()
  );
}

function findFirstAndLastMatchIndex(
  lowerText: string,
  exactTerms: readonly string[],
  stemTerms: readonly string[]
): { firstIdx: number; lastIdx: number } {
  const scanTerms = (terms: readonly string[]) => {
    let firstIdx = -1;
    let lastIdx = -1;
    for (const term of terms) {
      const f = lowerText.indexOf(term);
      if (f !== -1 && (firstIdx === -1 || f < firstIdx)) firstIdx = f;
      const l = lowerText.lastIndexOf(term);
      if (l !== -1 && l > lastIdx) lastIdx = l;
    }
    return { firstIdx, lastIdx };
  };
  const exact = scanTerms(exactTerms);
  if (exact.firstIdx !== -1) return exact;
  return scanTerms(stemTerms);
}

function sliceCenteredWindow(clean: string, hitIdx: number, windowChars: number): string {
  const leadChars = Math.floor(windowChars * 0.375);
  let start = Math.max(0, hitIdx - leadChars);
  let end = Math.min(clean.length, start + windowChars);
  if (end === clean.length) {
    start = Math.max(0, end - windowChars);
  }
  if (start > 0) {
    const boundary = clean.slice(start, Math.min(start + 40, hitIdx)).search(/\s/);
    if (boundary > 0 && boundary < 40) {
      start += boundary + 1;
      end = Math.min(clean.length, start + windowChars);
    }
  }
  const prefix = start > 0 ? "..." : "";
  const suffix = end < clean.length ? "..." : "";
  return `${prefix}${clean.slice(start, end).trim()}${suffix}`;
}

/**
 * Extracts a bounded `maxChars` excerpt from a potentially long email body:
 * - Single match (or nearby matches): centers a 1,200-char window around the match.
 * - Distant multiple matches inside the SAME long email (e.g. char 300 & char 3,200):
 *   splits the same `maxChars` budget into 2 balanced windows (~590 chars each joined by `\n[...]\n`)
 *   so BOTH mentions survive at 0 extra tokens.
 */
export function extractKeywordCenteredExcerpt(
  bodyText: string | null | undefined,
  query: string | null | undefined,
  maxChars = 1200
): string {
  const clean = (bodyText || "").trim();
  if (!clean) return "";
  if (clean.length <= maxChars) return clean;

  const { exactTerms, stemTerms } = parseGmailSearchTerms(query);
  if (exactTerms.length === 0) {
    return clean.slice(0, maxChars);
  }

  const { firstIdx, lastIdx } = findFirstAndLastMatchIndex(
    clean.toLowerCase(),
    exactTerms,
    stemTerms
  );
  if (firstIdx === -1) {
    return clean.slice(0, maxChars);
  }

  // Multi-window mode when matches span further apart than a single window can hold
  if (lastIdx - firstIdx > maxChars - 260) {
    const halfBudget = Math.max(200, Math.floor((maxChars - 9) / 2));
    const firstSlice =
      firstIdx < halfBudget - 120
        ? `${clean.slice(0, halfBudget).trim()}...`
        : sliceCenteredWindow(clean, firstIdx, halfBudget);
    const secondSlice = sliceCenteredWindow(clean, lastIdx, halfBudget);
    return `${firstSlice}\n[...]\n${secondSlice}`;
  }

  // Single match already well inside the opening slice -> keep clean opening
  if (firstIdx < maxChars - 220 && lastIdx < maxChars - 120) {
    return clean.slice(0, maxChars);
  }

  return sliceCenteredWindow(clean, firstIdx, maxChars);
}

/**
 * Expands a list of matched chat messages with ±`radius` chronological neighbor messages
 * from the full thread list so short 1-line WhatsApp replies (e.g. "30ml and 100ml?" -> "Yes")
 * always keep their surrounding conversation context.
 */
export function expandMatchedChatWindows<T extends { id: string }>(
  orderedThreadMessages: readonly T[],
  matchedIds: ReadonlySet<string>,
  radius = 2,
  maxResult = 36
): T[] {
  const keepIndices = new Set<number>();
  for (let i = 0; i < orderedThreadMessages.length; i++) {
    if (!matchedIds.has(orderedThreadMessages[i].id)) continue;
    const from = Math.max(0, i - radius);
    const to = Math.min(orderedThreadMessages.length - 1, i + radius);
    for (let j = from; j <= to; j++) keepIndices.add(j);
  }
  const picked = Array.from(keepIndices)
    .sort((a, b) => a - b)
    .map((idx) => orderedThreadMessages[idx]);
  return picked.length > maxResult ? picked.slice(-maxResult) : picked;
}

export interface CompactGmailThreadIndexItem {
  subject: string;
  latestDateThai: string;
  messageCount: number;
  mailboxes: string[];
  latestSnippet: string;
}

/**
 * Builds a compact 1-line index for overflow threads (#7..#15) so AI sees the full 15-thread
 * landscape without duplicating tokens for threads #1..#6 already returned in detail.
 */
export function buildAdditionalGmailThreadsIndex(
  threads: readonly AccountGmailThreadDTO[],
  formatDateThai: (date: Date) => string,
  detailedCount = 6,
  maxTotalThreads = 15
): CompactGmailThreadIndexItem[] {
  if (threads.length <= detailedCount) return [];
  return threads.slice(detailedCount, maxTotalThreads).map((t) => {
    const latest = t.lastHumanMessage ?? t.lastMessage;
    const rawPreview = (latest.snippet || latest.bodyText || "").replace(/\s+/g, " ").trim();
    return {
      subject: t.subject,
      latestDateThai: formatDateThai(new Date(latest.date)),
      messageCount: t.messages.length,
      mailboxes: t.involvedMailboxes,
      latestSnippet: rawPreview.slice(0, 140),
    };
  });
}

/**
 * Formats an AccountGmailHistoryResult into the lean, high-recall JSON payload returned
 * by `search_account_gmail`: top 6 threads with query-matched messages + keyword-centered
 * 1,200-char excerpts, plus a compact index of overflow threads (#7..#15) when present.
 */
export function formatAdvisorGmailSearchResult(params: {
  history: AccountGmailHistoryResponse;
  query: string | null;
  formatDateThai: (date: Date) => string;
}): Record<string, unknown> {
  const { history, query, formatDateThai } = params;
  const additionalThreadsIndex = buildAdditionalGmailThreadsIndex(
    history.threads,
    formatDateThai,
    6,
    15
  );
  return {
    hasCompany: true,
    connected: true,
    checkedMailboxes: history.mailboxes
      .filter((m) => m.connected && m.emailAddress)
      .map((m) => ({ slot: m.slot, email: m.emailAddress })),
    matchedCustomerEmails: history.matchedAddresses,
    matchedCustomerDomains: history.matchedDomains,
    totalThreadsMatched: history.threads.length,
    totalMessages: history.totalMessages,
    threads: history.threads.slice(0, 6).map((t) => ({
      subject: t.subject,
      mailboxes: t.involvedMailboxes,
      messageCount: t.messages.length,
      messages: selectRelevantThreadMessagesForQuery(t.messages, query, 5).map((m) => ({
        dateThai: formatDateThai(new Date(m.date)),
        mailbox: m.mailboxEmail,
        direction: m.direction,
        from: m.from,
        to: m.to,
        cc: m.cc,
        attachments: m.attachmentNames,
        isAutomatedNoise: m.isAutomatedNoise,
        excerpt: extractKeywordCenteredExcerpt(m.bodyText, query, 1200),
      })),
    })),
    ...(additionalThreadsIndex.length > 0 ? { additionalThreadsIndex } : {}),
  };
}
