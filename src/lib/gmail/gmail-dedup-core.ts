import { extractEmailAddress } from "@/lib/plan/core/tracking-types";
import type {
  AccountGmailMessageDTO,
  GmailMailboxSlot,
} from "./account-gmail-core";

export function normalizeRfcMessageId(
  raw: string | null | undefined
): string | null {
  if (!raw) return null;
  const clean = raw.trim().toLowerCase();
  if (!clean) return null;
  const bracketed = clean.match(/<[^<>\s]+>/);
  return bracketed ? bracketed[0] : clean;
}

export function normalizeGmailSubjectKey(
  subject: string | null | undefined
): string {
  const stripped = (subject || "")
    .replace(/^(?:(?:re|fwd|fw)\s*:\s*)+/gi, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
  return stripped || "(no subject)";
}

function buildAutoForwardContentFingerprint(msg: {
  from: string;
  subject: string;
  snippet?: string;
  bodyText?: string;
}): string | null {
  const fromEmail = extractEmailAddress(msg.from);
  if (!fromEmail) return null;
  const subj = normalizeGmailSubjectKey(msg.subject);
  const bodySample = (msg.bodyText || msg.snippet || "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase()
    .slice(0, 90);
  if (!bodySample && subj === "(no subject)") return null;
  return `${fromEmail}|${subj}|${bodySample}`;
}

function pickCanonicalDuplicateWinner<
  T extends {
    mailboxEmail: string;
    mailboxSlot?: GmailMailboxSlot;
    direction: "SENT" | "RECEIVED";
    from: string;
  },
>(existing: T, candidate: T): T {
  const score = (m: T): number => {
    const mb = m.mailboxEmail.trim().toLowerCase();
    const fromEmail = extractEmailAddress(m.from);
    const isTrueSender = Boolean(fromEmail && fromEmail === mb);
    return (
      (isTrueSender ? 8 : 0) +
      (m.direction === "SENT" ? 4 : 0) +
      (m.mailboxSlot === "primary" ? 2 : 0)
    );
  };
  return score(candidate) > score(existing) ? candidate : existing;
}

/**
 * Merges messages fetched from multiple connected mailboxes (e.g. export@ & salesexport@)
 * and deduplicates copies of the same email (including Gmail auto-forwarded copies and Cc copies):
 * 1. Primary dedup by normalized RFC Message-ID
 * 2. Secondary cross-mailbox fingerprint dedup (same From + Subject + body prefix within 2 min)
 *    in case a mail gateway strips or rewrites Message-ID during forwarding
 * 3. Winner priority: true sender mailbox > SENT > primary (export@)
 */
export function mergeAndDeduplicateMailboxMessages(
  messages: readonly AccountGmailMessageDTO[]
): AccountGmailMessageDTO[] {
  const byDedupKey = new Map<string, AccountGmailMessageDTO>();
  const fingerprintEntries = new Map<
    string,
    Array<{ key: string; dateMs: number; mailbox: string }>
  >();

  for (const msg of messages) {
    const rfcId = normalizeRfcMessageId(msg.messageIdHeader);
    const mbLower = msg.mailboxEmail.trim().toLowerCase();
    const msgDateMs = new Date(msg.date).getTime() || 0;
    const fp = buildAutoForwardContentFingerprint(msg);

    let dedupKey = rfcId ? `rfc:${rfcId}` : `${mbLower}:${msg.id}`;
    if (!byDedupKey.has(dedupKey) && fp) {
      const hits = fingerprintEntries.get(fp) ?? [];
      const fpHit = hits.find(
        (h) => h.mailbox !== mbLower && Math.abs(msgDateMs - h.dateMs) <= 120_000
      );
      if (fpHit) {
        dedupKey = fpHit.key;
      }
    }

    const existing = byDedupKey.get(dedupKey);
    if (!existing) {
      byDedupKey.set(dedupKey, {
        ...msg,
        alsoSeenInMailboxes: [msg.mailboxEmail],
      });
      if (fp) {
        const list = fingerprintEntries.get(fp) ?? [];
        list.push({ key: dedupKey, dateMs: msgDateMs, mailbox: mbLower });
        fingerprintEntries.set(fp, list);
      }
      continue;
    }

    const seenSet = new Set(existing.alsoSeenInMailboxes ?? [existing.mailboxEmail]);
    seenSet.add(msg.mailboxEmail);
    const allSeen = Array.from(seenSet);
    const winner = pickCanonicalDuplicateWinner(existing, msg);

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
 * Resolves which external customer emails/domains are STILL awaiting a reply across ALL
 * connected company mailboxes. Prevents false unread badges when `export@` auto-forwards
 * to `salesexport@` and `salesexport@` replies without CC'ing `export@`.
 */
export function resolveCrossMailboxUnansweredTargets(params: {
  latestInboundByEmail: ReadonlyMap<string, number>;
  latestInboundByDomain: ReadonlyMap<string, number>;
  latestOutboundByEmail: ReadonlyMap<string, number>;
  latestOutboundByDomain: ReadonlyMap<string, number>;
}): { emails: Set<string>; domains: Set<string> } {
  const emails = new Set<string>();
  for (const [email, inboundMs] of params.latestInboundByEmail.entries()) {
    const outboundMs = params.latestOutboundByEmail.get(email) ?? 0;
    if (inboundMs > outboundMs) emails.add(email);
  }
  const domains = new Set<string>();
  for (const [dom, inboundMs] of params.latestInboundByDomain.entries()) {
    const outboundMs = params.latestOutboundByDomain.get(dom) ?? 0;
    if (inboundMs > outboundMs) domains.add(dom);
  }
  return { emails, domains };
}

/**
 * Shared cross-mailbox deduplicator for Radar Gmail history messages (handles both
 * identical RFC Message-ID and auto-forwarded relay copies within 2 min).
 */
export function deduplicateEntityGmailMessages<
  T extends {
    id: string;
    mailboxEmail?: string | null;
    direction: "SENT" | "RECEIVED";
    from: string;
    subject: string;
    date: string;
    snippet: string;
    bodyText: string;
    messageIdHeader?: string | null;
  },
>(messages: readonly T[]): T[] {
  const byKey = new Map<string, T>();
  const fpEntries = new Map<
    string,
    Array<{ key: string; dateMs: number; mailbox: string }>
  >();

  for (const msg of messages) {
    const rfcId = normalizeRfcMessageId(msg.messageIdHeader);
    const mb = (msg.mailboxEmail || "").trim().toLowerCase();
    const dateMs = new Date(msg.date).getTime() || 0;
    const fp = buildAutoForwardContentFingerprint(msg);

    let key = rfcId ? `rfc:${rfcId}` : `${mb}:${msg.id}`;
    if (!byKey.has(key) && fp) {
      const hit = (fpEntries.get(fp) ?? []).find(
        (h) => h.mailbox !== mb && Math.abs(dateMs - h.dateMs) <= 120_000
      );
      if (hit) key = hit.key;
    }

    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, msg);
      if (fp) {
        const list = fpEntries.get(fp) ?? [];
        list.push({ key, dateMs, mailbox: mb });
        fpEntries.set(fp, list);
      }
      continue;
    }

    const existingWrapped = {
      ...existing,
      mailboxEmail: existing.mailboxEmail || "",
    };
    const msgWrapped = { ...msg, mailboxEmail: msg.mailboxEmail || "" };
    const winner = pickCanonicalDuplicateWinner(existingWrapped, msgWrapped);
    byKey.set(key, winner === existingWrapped ? existing : msg);
  }

  return Array.from(byKey.values()).sort(
    (a, b) => new Date(a.date).getTime() - new Date(b.date).getTime()
  );
}
