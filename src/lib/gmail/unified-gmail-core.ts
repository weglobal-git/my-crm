import { extractEmailAddress } from "@/lib/plan/core/tracking-types";
import type { GmailInboundAttachment } from "./gmail-mime-core";

export type UnifiedGmailComposeMode = "reply" | "replyAll" | "forward" | "new";
export type UnifiedGmailRefineMode = "shorter" | "polite" | "regenerate";

export interface UnifiedGmailMessageItem {
  id: string;
  key: string;
  direction: "SENT" | "RECEIVED";
  from: string;
  to: string;
  cc: string | null;
  subject: string;
  date: string;
  snippet: string;
  bodyText: string;
  isAutomatedNoise: boolean;
  attachmentNames?: string[];
  attachments?: GmailInboundAttachment[];
  mailboxSlot?: "primary" | "secondary";
  mailboxEmail?: string | null;
  mailboxTag?: string | null;
}

export interface UnifiedGmailThreadItem {
  threadKey: string;
  subject: string;
  messages: UnifiedGmailMessageItem[];
  lastMessage: UnifiedGmailMessageItem;
  involvedMailboxes?: string[];
}

const NAMED_HTML_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ndash: "–",
  mdash: "—",
  hellip: "…",
};

/**
 * Decodes Gmail API snippet/subject HTML entities (e.g. `&#39;`, `&quot;`, `&amp;`)
 * into clean human-readable characters.
 */
export function decodeHtmlEntities(raw: string | null | undefined): string {
  if (!raw) return "";
  return raw.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, code: string) => {
    const lower = code.toLowerCase();
    if (lower.startsWith("#x")) {
      const num = Number.parseInt(lower.slice(2), 16);
      return Number.isFinite(num) && num > 0 ? String.fromCodePoint(num) : match;
    }
    if (lower.startsWith("#")) {
      const num = Number.parseInt(lower.slice(1), 10);
      return Number.isFinite(num) && num > 0 ? String.fromCodePoint(num) : match;
    }
    return NAMED_HTML_ENTITIES[lower] ?? match;
  });
}

export function formatGmailCompactDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);
}

export function parseGmailSenderDisplay(raw: string): { name: string; email: string } {
  const cleaned = decodeHtmlEntities(raw);
  const email = extractEmailAddress(cleaned) || cleaned.trim();
  const angleIdx = cleaned.indexOf("<");
  if (angleIdx > 0) {
    const label = cleaned
      .slice(0, angleIdx)
      .replace(/^["'\s]+|["'\s]+$/g, "")
      .trim();
    if (label) return { name: label, email };
  }
  const local = email.split("@")[0] || email;
  return { name: local, email };
}

export function shortMailboxTag(email: string): string {
  const clean = (email || "").trim().toLowerCase();
  const at = clean.indexOf("@");
  return at > 0 ? `${clean.slice(0, at)}@` : clean;
}

export function getGmailAvatarLetter(label: string): string {
  const clean = (label || "").replace(/[^a-zA-Z0-9\u0E00-\u0E7F]/g, "");
  return (clean[0] || "M").toUpperCase();
}

export function buildForwardSubject(rawSubject: string | null | undefined): string {
  const base = decodeHtmlEntities((rawSubject || "").trim()) || "(No subject)";
  const stripped = base.replace(/^(?:(?:re|fwd|fw)\s*:\s*)+/i, "").trim();
  return `Fwd: ${stripped || base}`;
}

/**
 * Formats a clean Gmail-style forwarded message block appended when forwarding an email.
 */
export function formatForwardedMessageBlock(msg: {
  from: string;
  to: string;
  cc?: string | null;
  date: string;
  subject: string;
  bodyText: string;
}): string {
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
  const body = (msg.bodyText || "").trim();
  const clipped = body.length > 2200 ? `${body.slice(0, 2200)}...` : body;

  return [
    "---------- Forwarded message ---------",
    `From: ${decodeHtmlEntities(msg.from)}`,
    `Date: ${formattedDate}`,
    `Subject: ${decodeHtmlEntities(msg.subject)}`,
    `To: ${decodeHtmlEntities(msg.to)}`,
    ...(msg.cc ? [`Cc: ${decodeHtmlEntities(msg.cc)}`] : []),
    "",
    clipped,
  ].join("\n");
}

export function applyUnifiedGmailBodyFormat(params: {
  text: string;
  start: number;
  end: number;
  action: "bold" | "italic" | "bullet" | "numbered" | "link";
  linkPayload?: { label: string; url: string };
}): { nextText: string; caret: number } {
  const { text, start, end, action, linkPayload } = params;
  const selected = text.slice(start, end);
  let replacement = selected;
  if (action === "bold") replacement = `**${selected || "bold text"}**`;
  else if (action === "italic") replacement = `*${selected || "italic text"}*`;
  else if (action === "bullet") {
    replacement = (selected || "Item")
      .split("\n")
      .map((l) => (l.startsWith("- ") ? l : `- ${l}`))
      .join("\n");
  } else if (action === "numbered") {
    replacement = (selected || "Item")
      .split("\n")
      .map((l, i) => `${i + 1}. ${l.replace(/^\d+\.\s+/, "")}`)
      .join("\n");
  } else if (action === "link" && linkPayload) {
    replacement = `[${selected || linkPayload.label}](${linkPayload.url})`;
  }
  return {
    nextText: `${text.slice(0, start)}${replacement}${text.slice(end)}`,
    caret: start + replacement.length,
  };
}
