import { buildReferencesChain } from "@/lib/plan/core/gmail-helpers";

export const MAX_GMAIL_ATTACHMENTS = 8;
/** Keep safely below Vercel's 4.5 MB serverless request payload limit (base64 adds ~33%). */
export const MAX_GMAIL_TOTAL_ATTACHMENT_BYTES = 3_000_000;

export interface GmailOutgoingAttachment {
  id?: string;
  fileName: string;
  mimeType: string;
  /** Raw base64 payload (no `data:...;base64,` prefix) */
  base64Data: string;
  sizeBytes: number;
}

export interface GmailInboundAttachment {
  attachmentId: string;
  fileName: string;
  mimeType: string;
  sizeBytes?: number;
}

export interface GmailSignatureFields {
  enabled: boolean;
  greeting: string;
  fullName: string;
  jobTitle: string;
  mobile: string;
  email: string;
  companyName: string;
  addressLine1: string;
  addressLine2: string;
  tel: string;
  websiteLabel: string;
  websiteUrl: string;
}

const SIGNATURE_STORAGE_PREFIX = "sb_crm_gmail_signature_v1:";

export function getDefaultGmailSignature(mailboxEmail?: string | null): GmailSignatureFields {
  const email = (mailboxEmail || "export@carebeau-enjoy.com").trim().toLowerCase();
  return {
    enabled: true,
    greeting: "Warm Regards,",
    fullName: "Mr. Jakkaphan Jindarug",
    jobTitle: "Oversea Sale Manager",
    mobile: "(+66) 80-051-7505 (WhatsApp, Line)",
    email,
    companyName: "SB INTERLAB CO.,LTD",
    addressLine1: "9/1 Moo 6 Buengthonglang Lamlukka",
    addressLine2: "Pathumtanee Thailand 12150",
    tel: "02-1507790",
    websiteLabel: "See Our Products",
    websiteUrl: "www.carebeau-enjoy.com",
  };
}

export function readSavedGmailSignature(
  mailboxKey: string,
  fallbackEmail?: string | null
): GmailSignatureFields {
  const defaults = getDefaultGmailSignature(fallbackEmail);
  if (typeof window === "undefined") return defaults;
  try {
    const raw = window.localStorage.getItem(`${SIGNATURE_STORAGE_PREFIX}${mailboxKey}`);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<GmailSignatureFields>;
    return {
      ...defaults,
      ...parsed,
      enabled: typeof parsed.enabled === "boolean" ? parsed.enabled : defaults.enabled,
      email: parsed.email?.trim() || defaults.email,
    };
  } catch {
    return defaults;
  }
}

export function writeSavedGmailSignature(
  mailboxKey: string,
  sig: GmailSignatureFields
): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      `${SIGNATURE_STORAGE_PREFIX}${mailboxKey}`,
      JSON.stringify(sig)
    );
  } catch {
    // ignore storage quota / privacy mode errors
  }
}

export function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function normalizeSafeHref(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed) || /^mailto:/i.test(trimmed)) {
    return trimmed;
  }
  if (/^www\./i.test(trimmed)) {
    return `https://${trimmed}`;
  }
  return null;
}

export function bodyAlreadyContainsSignature(body: string): boolean {
  const tail = body.trim().split(/\r?\n/).slice(-10).join("\n").toLowerCase();
  const hasCompanyFooter =
    tail.includes("sb interlab") &&
    (tail.includes("carebeau-enjoy.com") ||
      tail.includes("pathumtanee") ||
      tail.includes("tel") ||
      tail.includes("oversea") ||
      tail.includes("sales manager") ||
      tail.includes("thailand"));
  return hasCompanyFooter || tail.includes("jindarug");
}

export function buildRichSignatureHtml(sig: GmailSignatureFields): string {
  const emailHref = `mailto:${encodeURIComponent(sig.email.trim())}`;
  const webHref = normalizeSafeHref(sig.websiteUrl) || "https://www.carebeau-enjoy.com";
  return [
    `<div style="margin-top:20px;font-family:Arial,Helvetica,sans-serif;font-size:13.5px;line-height:1.55;color:#222222;">`,
    sig.greeting
      ? `<div style="font-weight:700;margin-bottom:12px;">${escapeHtml(sig.greeting)}</div>`
      : "",
    `<div style="font-size:14px;color:#222222;">${escapeHtml(sig.fullName)}</div>`,
    sig.jobTitle
      ? `<div style="color:#d9531e;font-weight:700;font-style:italic;margin-bottom:6px;">${escapeHtml(sig.jobTitle)}</div>`
      : "",
    `<div style="color:#888888;letter-spacing:-0.5px;margin-bottom:6px;">-------------------------------------</div>`,
    sig.mobile
      ? `<div><strong>M:</strong>${escapeHtml(sig.mobile)}</div>`
      : "",
    sig.email
      ? `<div><strong>E:</strong> <a href="${emailHref}" style="color:#1155cc;text-decoration:underline;">${escapeHtml(sig.email)}</a></div>`
      : "",
    sig.companyName
      ? `<div style="font-weight:700;margin-top:2px;">${escapeHtml(sig.companyName)}</div>`
      : "",
    sig.addressLine1 ? `<div>${escapeHtml(sig.addressLine1)}</div>` : "",
    sig.addressLine2 ? `<div>${escapeHtml(sig.addressLine2)}</div>` : "",
    sig.tel ? `<div>TEL : ${escapeHtml(sig.tel)}</div>` : "",
    sig.websiteUrl
      ? `<div style="margin-top:12px;"><div style="font-weight:700;">${escapeHtml(sig.websiteLabel || "See Our Products")}</div><a href="${escapeHtml(webHref)}" style="color:#1155cc;font-weight:700;text-decoration:underline;">${escapeHtml(sig.websiteUrl)}</a></div>`
      : "",
    `</div>`,
  ]
    .filter(Boolean)
    .join("");
}

export function buildRichSignaturePlainText(sig: GmailSignatureFields): string {
  return [
    sig.greeting,
    "",
    sig.fullName,
    sig.jobTitle,
    "-------------------------------------",
    sig.mobile ? `M:${sig.mobile}` : "",
    sig.email ? `E: ${sig.email}` : "",
    sig.companyName,
    sig.addressLine1,
    sig.addressLine2,
    sig.tel ? `TEL : ${sig.tel}` : "",
    "",
    sig.websiteLabel,
    sig.websiteUrl,
  ]
    .filter((line, idx, arr) => line !== "" || (idx > 0 && arr[idx - 1] !== ""))
    .join("\n")
    .trim();
}

function renderInlineRichMarkdownToHtml(line: string): string {
  const tokens: string[] = [];
  const stash = (html: string) => {
    const id = `\u0000TOK${tokens.length}\u0000`;
    tokens.push(html);
    return id;
  };

  // Extract explicit markdown links [label](url) first before HTML-escaping
  let work = line.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label: string, url: string) => {
    const href = normalizeSafeHref(url);
    if (!href) return label;
    return stash(
      `<a href="${escapeHtml(href)}" style="color:#1155cc;text-decoration:underline;">${escapeHtml(label)}</a>`
    );
  });

  // Extract bare URLs (https://... or www....)
  work = work.replace(/(^|[\s(])((?:https?:\/\/|www\.)[^\s)<]+)/gi, (full, pre: string, url: string) => {
    const cleanUrl = url.replace(/[.,;!?]+$/, "");
    const trailing = url.slice(cleanUrl.length);
    const href = normalizeSafeHref(cleanUrl);
    if (!href) return full;
    return `${pre}${stash(
      `<a href="${escapeHtml(href)}" style="color:#1155cc;text-decoration:underline;">${escapeHtml(cleanUrl)}</a>`
    )}${trailing}`;
  });

  let escaped = escapeHtml(work);
  escaped = escaped.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  escaped = escaped.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, "$1<em>$2</em>");

  return escaped.replace(/\u0000TOK(\d+)\u0000/g, (_, idx) => tokens[Number(idx)] ?? "");
}

export function formatEmailBodyToHtml(
  bodyText: string,
  options?: { signatureHtml?: string | null; quotedText?: string | null }
): string {
  const normalized = bodyText.replace(/\r\n/g, "\n").trim();
  const blocks = normalized ? normalized.split(/\n{2,}/) : [];
  const htmlBlocks: string[] = [];

  for (const block of blocks) {
    const lines = block.split("\n");
    const isBulletList =
      lines.length > 0 && lines.every((l) => /^\s*[-•]\s+/.test(l));
    const isOrderedList =
      lines.length > 0 && lines.every((l) => /^\s*\d+\.\s+/.test(l));

    if (isBulletList) {
      const items = lines
        .map((l) => `<li style="margin:2px 0;">${renderInlineRichMarkdownToHtml(l.replace(/^\s*[-•]\s+/, ""))}</li>`)
        .join("");
      htmlBlocks.push(`<ul style="margin:0 0 12px 20px;padding:0;">${items}</ul>`);
    } else if (isOrderedList) {
      const items = lines
        .map((l) => `<li style="margin:2px 0;">${renderInlineRichMarkdownToHtml(l.replace(/^\s*\d+\.\s+/, ""))}</li>`)
        .join("");
      htmlBlocks.push(`<ol style="margin:0 0 12px 20px;padding:0;">${items}</ol>`);
    } else {
      const joined = lines.map(renderInlineRichMarkdownToHtml).join("<br/>");
      htmlBlocks.push(`<p style="margin:0 0 12px 0;">${joined}</p>`);
    }
  }

  const sigHtml =
    options?.signatureHtml && !bodyAlreadyContainsSignature(normalized)
      ? options.signatureHtml
      : "";

  const quotedHtml = options?.quotedText?.trim()
    ? `<div style="margin-top:18px;padding-left:12px;border-left:2px solid #cccccc;color:#555555;font-size:12.5px;line-height:1.5;">${escapeHtml(
        options.quotedText.replace(/\r\n/g, "\n").trim()
      ).replace(/\n/g, "<br/>")}</div>`
    : "";

  return `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.6;color:#222222;">${htmlBlocks.join("")}${sigHtml}${quotedHtml}</div>`;
}

export function stripFormattingMarkersForPlainText(bodyText: string): string {
  return bodyText
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, "$1 ($2)")
    .replace(/\*\*([^*]+)\*\*/g, "$1");
}

function encodeMimeHeaderUtf8(value: string): string {
  const clean = value.replace(/[\r\n]+/g, " ").trim();
  if (/^[\x20-\x7E]*$/.test(clean)) return clean;
  return `=?UTF-8?B?${Buffer.from(clean, "utf8").toString("base64")}?=`;
}

function wrapBase6476(b64: string): string {
  const clean = b64.replace(/\s+/g, "");
  const lines: string[] = [];
  for (let i = 0; i < clean.length; i += 76) {
    lines.push(clean.slice(i, i + 76));
  }
  return lines.join("\r\n");
}

function sanitizeAttachmentFileName(name: string): string {
  return (name || "attachment")
    .replace(/[\r\n"\\]/g, "_")
    .trim()
    .slice(0, 140) || "attachment";
}

export function sanitizeOutgoingAttachments(
  raw: GmailOutgoingAttachment[] | null | undefined
): GmailOutgoingAttachment[] {
  if (!Array.isArray(raw) || raw.length === 0) return [];
  const valid: GmailOutgoingAttachment[] = [];
  let totalBytes = 0;
  for (const item of raw) {
    if (!item || typeof item.base64Data !== "string" || !item.base64Data.trim()) continue;
    const cleanB64 = item.base64Data
      .replace(/^data:[^;]+;base64,/i, "")
      .replace(/\s+/g, "");
    if (!cleanB64) continue;
    const estimatedBytes = Math.floor((cleanB64.length * 3) / 4);
    if (estimatedBytes <= 0) continue;
    if (totalBytes + estimatedBytes > MAX_GMAIL_TOTAL_ATTACHMENT_BYTES) {
      throw new Error(
        `Total attachments exceed the ${(MAX_GMAIL_TOTAL_ATTACHMENT_BYTES / 1_000_000).toFixed(0)} MB CRM limit. For larger files, share a Google Drive link instead.`
      );
    }
    totalBytes += estimatedBytes;
    valid.push({
      fileName: sanitizeAttachmentFileName(item.fileName),
      mimeType: (item.mimeType || "application/octet-stream").replace(/[\r\n;]/g, "").trim() || "application/octet-stream",
      base64Data: cleanB64,
      sizeBytes: estimatedBytes,
    });
    if (valid.length >= MAX_GMAIL_ATTACHMENTS) break;
  }
  return valid;
}

/**
 * Canonical RFC 2822 / RFC 2045 MIME builder shared across /pipeline and /radar
 * (Send + Save Draft). Emits `multipart/alternative` (text/plain + text/html) and
 * wraps in `multipart/mixed` when file/image attachments are present.
 */
export function buildRichRawMimeMessage(params: {
  from: string;
  to: string;
  cc?: string | null;
  bcc?: string | null;
  replyTo?: string | null;
  subject: string;
  body: string;
  quotedText?: string | null;
  signatureHtml?: string | null;
  signatureText?: string | null;
  attachments?: GmailOutgoingAttachment[] | null;
  inReplyTo?: string | null;
  references?: string | null;
  trackingPixelHtml?: string | null;
}): string {
  const cleanBody = params.body.trim();
  const cleanQuote = params.quotedText?.trim() || "";
  const appendSig =
    Boolean(params.signatureText?.trim() || params.signatureHtml?.trim()) &&
    !bodyAlreadyContainsSignature(cleanBody);

  const plainParts = [
    stripFormattingMarkersForPlainText(cleanBody),
    ...(appendSig && params.signatureText?.trim() ? [params.signatureText.trim()] : []),
    ...(cleanQuote ? [cleanQuote] : []),
  ];
  const plainWire = plainParts.join("\n\n");
  const baseHtmlWire = formatEmailBodyToHtml(cleanBody, {
    signatureHtml: appendSig ? params.signatureHtml ?? null : null,
    quotedText: cleanQuote || null,
  });
  const htmlWire = params.trackingPixelHtml?.trim()
    ? `${baseHtmlWire}${params.trackingPixelHtml.trim()}`
    : baseHtmlWire;

  const attachments = sanitizeOutgoingAttachments(params.attachments);
  const referencesHeader = buildReferencesChain(params.references, params.inReplyTo);
  const stamp = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const altBoundary = `sb_alt_${stamp}`;
  const mixBoundary = `sb_mix_${stamp}`;

  const altPart = [
    `--${altBoundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    wrapBase6476(Buffer.from(plainWire, "utf8").toString("base64")),
    `--${altBoundary}`,
    'Content-Type: text/html; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    wrapBase6476(Buffer.from(htmlWire, "utf8").toString("base64")),
    `--${altBoundary}--`,
  ].join("\r\n");

  const safeReplyTo = params.replyTo?.replace(/[\r\n]+/g, " ").trim() || null;
  const headers = [
    `From: ${params.from}`,
    `To: ${params.to}`,
    ...(params.cc ? [`Cc: ${params.cc}`] : []),
    ...(params.bcc ? [`Bcc: ${params.bcc}`] : []),
    ...(safeReplyTo ? [`Reply-To: ${safeReplyTo}`] : []),
    `Subject: ${encodeMimeHeaderUtf8(params.subject)}`,
    ...(params.inReplyTo ? [`In-Reply-To: ${params.inReplyTo}`] : []),
    ...(referencesHeader ? [`References: ${referencesHeader}`] : []),
    "MIME-Version: 1.0",
  ];

  let mimeDocument: string;
  if (attachments.length === 0) {
    mimeDocument = [
      ...headers,
      `Content-Type: multipart/alternative; boundary="${altBoundary}"`,
      "",
      altPart,
    ].join("\r\n");
  } else {
    const attachmentParts = attachments.map((att) => {
      const encodedName = encodeMimeHeaderUtf8(att.fileName);
      return [
        `--${mixBoundary}`,
        `Content-Type: ${att.mimeType}; name="${encodedName}"`,
        `Content-Disposition: attachment; filename="${encodedName}"`,
        "Content-Transfer-Encoding: base64",
        "",
        wrapBase6476(att.base64Data),
      ].join("\r\n");
    });

    mimeDocument = [
      ...headers,
      `Content-Type: multipart/mixed; boundary="${mixBoundary}"`,
      "",
      `--${mixBoundary}`,
      `Content-Type: multipart/alternative; boundary="${altBoundary}"`,
      "",
      altPart,
      ...attachmentParts,
      `--${mixBoundary}--`,
    ].join("\r\n");
  }

  return Buffer.from(mimeDocument, "utf8")
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

export interface GmailRawMimePartLike {
  filename?: string | null;
  mimeType?: string | null;
  body?: { attachmentId?: string | null; size?: number | null } | null;
  parts?: GmailRawMimePartLike[] | null;
}

/**
 * Recursively extracts downloadable Gmail attachments (with real `attachmentId`)
 * from a Gmail API `format: "full"` message payload.
 */
export function extractGmailInboundAttachments(
  payload: GmailRawMimePartLike | null | undefined
): GmailInboundAttachment[] {
  const items: GmailInboundAttachment[] = [];
  const seen = new Set<string>();
  const walk = (part?: GmailRawMimePartLike | null) => {
    if (!part) return;
    const rawFileName = (part.filename || "").trim();
    const mimeType = (part.mimeType || "application/octet-stream").trim();
    const attachmentId = (part.body?.attachmentId || "").trim();
    const fallbackImageName =
      !rawFileName && mimeType.toLowerCase().startsWith("image/")
        ? `image.${mimeType.split("/")[1]?.split(";")[0]?.replace(/[^a-z0-9]/gi, "") || "png"}`
        : "";
    const fileName = rawFileName || fallbackImageName;
    if (fileName && attachmentId && !seen.has(attachmentId)) {
      seen.add(attachmentId);
      items.push({
        attachmentId,
        fileName,
        mimeType,
        sizeBytes: typeof part.body?.size === "number" ? part.body.size : undefined,
      });
    }
    if (Array.isArray(part.parts)) {
      for (const child of part.parts) walk(child);
    }
  };
  walk(payload);
  return items;
}

/**
 * Separates the fresh message content from trailing quoted reply chains
 * (`On ... wrote:`, `> ...`, `>> ...`, `-----Original Message-----`) so the
 * thread view can collapse repeated quotes behind a clean Gmail-style `•••` pill.
 */
export function splitQuotedEmailBody(bodyText: string): {
  mainText: string;
  quotedText: string | null;
} {
  const lines = (bodyText || "").replace(/\r\n/g, "\n").split("\n");
  let splitIdx = -1;

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (
      /^On\s.+wrote:\s*$/i.test(trimmed) ||
      /^-{3,}\s*(?:Original Message|Forwarded message)\s*-{3,}$/i.test(trimmed) ||
      /^เมื่อ\s.+เขียนว่า:\s*$/.test(trimmed)
    ) {
      splitIdx = i;
      break;
    }
    if (/^>+\s?/.test(trimmed)) {
      // Check if previous line was a wrapped "On ... wrote:" header
      const prev = i > 0 ? lines[i - 1].trim() : "";
      splitIdx = /wrote:\s*$/i.test(prev) ? i - 1 : i;
      break;
    }
  }

  if (splitIdx <= 0) {
    return { mainText: bodyText.trim(), quotedText: null };
  }

  const mainText = lines.slice(0, splitIdx).join("\n").trim();
  const quotedText = lines.slice(splitIdx).join("\n").trim();
  if (!mainText || !quotedText) {
    return { mainText: bodyText.trim(), quotedText: null };
  }

  return { mainText, quotedText };
}

export function formatAttachmentBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
