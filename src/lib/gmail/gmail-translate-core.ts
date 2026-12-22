import { createHash } from "node:crypto";
import {
  isPredominantlyThaiText,
  normalizeMultilineDraftText,
} from "@/lib/ai-agent/bilingual-draft-core";

export const GMAIL_TRANSLATE_CACHE_PROVIDER = "GEMINI_TRANSLATE";
export const GMAIL_TRANSLATE_CACHE_ENDPOINT = "gmail_message_en_to_th";
export const GMAIL_TRANSLATE_CACHE_TTL_MS = 180 * 24 * 60 * 60 * 1000; // 180 days (immutable emails)
export const MAX_GMAIL_TRANSLATE_CHARS = 5000;

export const GMAIL_MESSAGE_TRANSLATE_SCHEMA = {
  type: "OBJECT",
  properties: {
    translatedText: { type: "STRING" },
    translatedSubject: { type: "STRING", nullable: true },
  },
  required: ["translatedText"],
};

/**
 * Returns true when an incoming/outgoing email body is non-Thai and long enough
 * to benefit from the on-demand EN | TH reader toggle.
 */
export function shouldShowGmailTranslateToggle(mainText: string | null | undefined): boolean {
  const clean = (mainText || "").trim();
  if (clean.length < 8) return false;
  return !isPredominantlyThaiText(clean);
}

export function normalizeTextForTranslation(raw: string): string {
  const clean = raw.replace(/\r\n/g, "\n").trim();
  return clean.length > MAX_GMAIL_TRANSLATE_CHARS
    ? clean.slice(0, MAX_GMAIL_TRANSLATE_CHARS)
    : clean;
}

/**
 * Deterministic SHA-256 key so any staff member (Yui, Boy, Light) viewing the same
 * email across /pipeline or /radar reuses the team's cached Thai translation at 0 tokens.
 */
export function buildGmailTranslateCacheHash(params: {
  messageId?: string | null;
  text: string;
  subject?: string | null;
}): string {
  const canonical = JSON.stringify({
    v: 1,
    id: (params.messageId || "").trim() || null,
    subj: (params.subject || "").trim() || null,
    text: normalizeTextForTranslation(params.text),
  });
  return createHash("sha256").update(canonical).digest("hex");
}

/**
 * Ultra-lean (~70 token) system prompt for natural B2B Export/OEM email translation
 * that keeps paragraph breaks, bullet lists, numbers, brand names, and trade acronyms intact.
 */
export function buildGmailMessageTranslatePrompt(params: {
  text: string;
  subject?: string | null;
}): { systemInstruction: string; prompt: string } {
  const systemInstruction = `Translate this B2B export business email into clear, natural Thai for a Thai cosmetics export team (SB Interlab).
Rules:
1. Preserve EXACT paragraph breaks, blank lines, bullet lists (- / 1. / 2.), greetings, and sign-offs.
2. Keep brand names, people names, numbers, prices, dates, emails, URLs, and trade acronyms (FDA, LTO, MOQ, SKU, OEM, OBM, 3PL, EXW, FOB, CIF, PI, PO) accurate and untranslated where natural.
3. Translate faithfully — do NOT summarize, omit details, or add extra commentary.`;

  const boundedText = normalizeTextForTranslation(params.text);
  const cleanSubject = (params.subject || "").trim();
  const prompt = cleanSubject
    ? `Subject: ${cleanSubject}\n\nEmail Body:\n"""\n${boundedText}\n"""`
    : `Email Body:\n"""\n${boundedText}\n"""`;

  return { systemInstruction, prompt };
}

export function formatTranslatedEmailOutput(raw: string | null | undefined): string {
  return normalizeMultilineDraftText(raw, { isEmail: true });
}
