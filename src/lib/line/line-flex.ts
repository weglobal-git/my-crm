import crypto from "crypto";

export type ProductionFlowLineTone = "success" | "warning" | "danger" | "info";

/** Official SB Interlab logo teal-green (rgb(0, 196, 180) from public/sbinterlab logo.svg) */
export const SB_INTERLAB_LOGO_GREEN = "#00C4B4";
export const SB_INTERLAB_DARK_GREEN = "#00756B";
export const SB_INTERLAB_TINT_GREEN = "#E6FAF8";

export interface ProductionFlowFlexInput {
  opportunityId: string;
  title: string;
  message: string;
  dealTopic: string;
  companyName?: string | null;
  codeName?: string | null;
  reserveId?: string | null;
  invoiceId?: string | null;
  actorName?: string | null;
  stageLabel?: string | null;
  tone?: ProductionFlowLineTone;
  appBaseUrl: string;
  ctaLabel?: string;
  ctaUri?: string;
}

export interface LineFlexPayload {
  altText: string;
  contents: Record<string, unknown>;
}

/**
 * Validates that a LINE Channel Access Token contains only valid HTTP header ASCII bytes.
 * Catches accidental non-ASCII characters (such as a stray Thai letter like 'ท' / U+0E17)
 * before `fetch()` throws an opaque ByteString TypeError.
 */
export function getLineTokenValidationError(
  token: string | null | undefined
): string | null {
  const trimmed = (token || "").trim();
  if (!trimmed) {
    return "LINE_CHANNEL_ACCESS_TOKEN is not set on this server.";
  }
  for (let i = 0; i < trimmed.length; i++) {
    const code = trimmed.charCodeAt(i);
    if (code < 0x21 || code > 0x7e) {
      return `LINE_CHANNEL_ACCESS_TOKEN on this server contains an invalid character (Unicode ${code} at position ${i + 1}, e.g. a Thai letter or whitespace). Please re-copy the exact token from LINE Developers Console into Vercel Environment Variables and redeploy.`;
    }
  }
  return null;
}

/**
 * Verifies LINE webhook `x-line-signature` header using HMAC-SHA256 + timing-safe comparison.
 */
export function verifyLineWebhookSignature(
  rawBody: string,
  signature: string | null | undefined,
  channelSecret: string
): boolean {
  if (!signature || !channelSecret) return false;
  try {
    const expected = crypto
      .createHmac("sha256", channelSecret)
      .update(rawBody, "utf8")
      .digest("base64");
    const sigBuf = Buffer.from(signature.trim(), "utf8");
    const expBuf = Buffer.from(expected, "utf8");
    if (sigBuf.length !== expBuf.length) return false;
    return crypto.timingSafeEqual(sigBuf, expBuf);
  } catch {
    return false;
  }
}

/**
 * Extracts a standalone 6-digit pairing code from a user's LINE text message.
 * Accepts: "482913", "482 913", "482-913", "LINK 482913", "เชื่อมต่อ 482913", "#482913".
 * Rejects phone numbers (e.g. 0812345678) or multi-number sentences.
 */
export function extractSixDigitLinkCode(text: string): string | null {
  if (!text) return null;
  const trimmed = text.trim();
  const match = trimmed.match(
    /^(?:(?:link|code|connect|bind|รหัส|เชื่อมต่อ)\s*[:#-]?\s*|#)?(\d(?:[\s-]?\d){5})$/i
  );
  if (!match) return null;
  const digits = match[1].replace(/[\s-]+/g, "");
  return digits.length === 6 ? digits : null;
}

/**
 * Builds the canonical Production Flow deep-link URL that auto-opens the exact deal on the Progress tab.
 */
export function buildProductionFlowDeepLink(
  appBaseUrl: string,
  opportunityId: string
): string {
  const cleanBase = appBaseUrl.trim().replace(/\/+$/, "");
  return `${cleanBase}/pipeline?dealId=${encodeURIComponent(opportunityId)}&tab=progress`;
}

function resolveToneStyle(tone: ProductionFlowLineTone): {
  accentBar: string;
  badgeBg: string;
  badgeText: string;
  defaultBadgeLabel: string;
  ctaBg: string;
} {
  switch (tone) {
    case "danger":
      return {
        accentBar: "#EF4444",
        badgeBg: "#FEE2E2",
        badgeText: "#B91C1C",
        defaultBadgeLabel: "ปิด / ยกเลิก",
        ctaBg: SB_INTERLAB_DARK_GREEN,
      };
    case "warning":
      return {
        accentBar: SB_INTERLAB_LOGO_GREEN,
        badgeBg: "#FEF3C7",
        badgeText: "#92400E",
        defaultBadgeLabel: "แจ้งปรับแผน",
        ctaBg: SB_INTERLAB_DARK_GREEN,
      };
    case "success":
      return {
        accentBar: SB_INTERLAB_LOGO_GREEN,
        badgeBg: SB_INTERLAB_TINT_GREEN,
        badgeText: SB_INTERLAB_DARK_GREEN,
        defaultBadgeLabel: "ยืนยันแล้ว",
        ctaBg: SB_INTERLAB_DARK_GREEN,
      };
    case "info":
    default:
      return {
        accentBar: SB_INTERLAB_LOGO_GREEN,
        badgeBg: SB_INTERLAB_TINT_GREEN,
        badgeText: SB_INTERLAB_DARK_GREEN,
        defaultBadgeLabel: "ถึงคิวงาน",
        ctaBg: SB_INTERLAB_DARK_GREEN,
      };
  }
}

/**
 * Infers semantic accent tone from Production Flow title/type for instant visual scanning.
 */
export function inferProductionFlowTone(
  type: "PROGRESS_HANDOFF" | "PROGRESS_DATE_CONFIRMED",
  title: string,
  message: string
): ProductionFlowLineTone {
  const combined = `${title} ${message}`.toLowerCase();
  if (/ยกเลิก|ปิด\s*production|ปิด\s*flow|cancel|overdue|เกินกำหนด/.test(combined)) {
    return "danger";
  }
  if (/เลื่อน|postpone|delay|estimate|est\.|รอวัตถุดิบ|รออุปกรณ์|pending|revised|แก้ไขวัน/.test(combined)) {
    return "warning";
  }
  if (type === "PROGRESS_DATE_CONFIRMED" || /ยืนยัน/.test(title)) {
    return "success";
  }
  return "info";
}

function capText(value: string, maxLen: number): string {
  const cleaned = value.replace(/\s+/g, " ").trim();
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, maxLen - 1)}…`;
}

function buildInfoRow(
  label: string,
  value: string,
  options?: { valueColor?: string; bold?: boolean }
): Record<string, unknown> {
  return {
    type: "box",
    layout: "horizontal",
    spacing: "sm",
    contents: [
      {
        type: "text",
        text: label,
        size: "xs",
        color: "#64748B",
        flex: 4,
        wrap: true,
      },
      {
        type: "text",
        text: capText(value, 100),
        size: "xs",
        color: options?.valueColor || "#0F172A",
        weight: options?.bold ? "bold" : "regular",
        align: "end",
        flex: 7,
        wrap: true,
      },
    ],
  };
}

function buildTopAccentStripe(color: string): Record<string, unknown> {
  return {
    type: "box",
    layout: "vertical",
    backgroundColor: color,
    height: "5px",
    paddingAll: "0px",
    contents: [],
  };
}

function buildPrimaryFooter(
  label: string,
  uri: string,
  backgroundColor: string
): Record<string, unknown> {
  return {
    type: "box",
    layout: "vertical",
    backgroundColor: "#FFFFFF",
    paddingTop: "2px",
    paddingBottom: "18px",
    paddingStart: "20px",
    paddingEnd: "20px",
    contents: [
      {
        type: "box",
        layout: "vertical",
        backgroundColor,
        cornerRadius: "10px",
        paddingTop: "11px",
        paddingBottom: "11px",
        paddingStart: "16px",
        paddingEnd: "16px",
        alignItems: "center",
        justifyContent: "center",
        action: {
          type: "uri",
          label,
          uri,
        },
        contents: [
          {
            type: "text",
            text: label,
            color: "#FFFFFF",
            weight: "bold",
            size: "sm",
            align: "center",
          },
        ],
      },
    ],
  };
}

/**
 * Strips redundant `: <dealTopic>` suffix from notification titles since the deal topic
 * is displayed cleanly in the structured metadata card below.
 */
function stripTrailingTopic(title: string, dealTopic: string): string {
  const cleanTitle = title.trim();
  const cleanTopic = dealTopic.trim();
  if (!cleanTopic) return cleanTitle;
  const suffix = `: ${cleanTopic}`;
  if (cleanTitle.endsWith(suffix) && cleanTitle.length > suffix.length + 2) {
    return cleanTitle.slice(0, -suffix.length).trim();
  }
  return cleanTitle;
}

/**
 * Builds a minimal, stylish SB Interlab LINE Flex Message bubble:
 * - Razor-thin 5px SB Interlab logo green (#00C4B4) top accent stripe
 * - Clean white canvas with brand wordmark + semantic status pill
 * - Crisp dark Thai headline + concise summary message
 * - Soft #F8FAFC rounded 2-column info card with right-aligned values (Code Name highlighted in SB green)
 * - Sleek full-width deep SB green (#00756B) deep-link button
 */
export function buildProductionFlowFlexMessage(
  input: ProductionFlowFlexInput
): LineFlexPayload {
  const tone = input.tone ?? "success";
  const style = resolveToneStyle(tone);
  const ctaUri =
    input.ctaUri ||
    buildProductionFlowDeepLink(input.appBaseUrl, input.opportunityId);
  const ctaLabel = input.ctaLabel || "ดูรายละเอียด";
  const badgeLabel = input.stageLabel?.trim() || style.defaultBadgeLabel;

  const displayTitle = stripTrailingTopic(input.title, input.dealTopic);
  const metaRows: Record<string, unknown>[] = [
    buildInfoRow("งาน", input.dealTopic, { bold: true }),
  ];
  if (input.codeName) {
    metaRows.push(
      buildInfoRow("Code Name", input.codeName, {
        valueColor: SB_INTERLAB_DARK_GREEN,
        bold: true,
      })
    );
  }
  if (input.companyName) {
    metaRows.push(buildInfoRow("ลูกค้า", input.companyName));
  }
  if (input.reserveId) {
    metaRows.push(buildInfoRow("เลขที่ใบจอง", input.reserveId));
  }
  if (input.invoiceId) {
    metaRows.push(buildInfoRow("เลขที่ Invoice", input.invoiceId));
  }
  if (input.actorName) {
    metaRows.push(buildInfoRow("ผู้ดำเนินการ", input.actorName));
  }

  const bodyContents: Record<string, unknown>[] = [
    // 1. Minimal Brand Row + Semantic Pill Badge
    {
      type: "box",
      layout: "horizontal",
      alignItems: "center",
      contents: [
        {
          type: "box",
          layout: "horizontal",
          alignItems: "center",
          spacing: "sm",
          flex: 1,
          contents: [
            {
              type: "box",
              layout: "vertical",
              width: "8px",
              height: "8px",
              cornerRadius: "4px",
              backgroundColor: SB_INTERLAB_LOGO_GREEN,
              flex: 0,
              contents: [],
            },
            {
              type: "text",
              text: "SB INTERLAB",
              size: "xs",
              weight: "bold",
              color: "#0F172A",
              flex: 0,
            },
          ],
        },
        {
          type: "box",
          layout: "vertical",
          backgroundColor: style.badgeBg,
          cornerRadius: "12px",
          paddingTop: "4px",
          paddingBottom: "4px",
          paddingStart: "10px",
          paddingEnd: "10px",
          flex: 0,
          contents: [
            {
              type: "text",
              text: capText(badgeLabel, 24),
              size: "xs",
              weight: "bold",
              color: style.badgeText,
            },
          ],
        },
      ],
    },
    // 2. Crisp Dark Thai Headline
    {
      type: "text",
      text: capText(displayTitle, 120),
      weight: "bold",
      size: "md",
      color: "#0F172A",
      wrap: true,
      margin: "lg",
      lineSpacing: "4px",
    },
    // 3. Concise Action Summary
    {
      type: "text",
      text: capText(input.message, 320),
      size: "xs",
      color: "#475569",
      wrap: true,
      margin: "sm",
      lineSpacing: "5px",
    },
    // 4. Structured 2-Column Info Card
    {
      type: "box",
      layout: "vertical",
      backgroundColor: "#F8FAFC",
      borderWidth: "1px",
      borderColor: "#E2E8F0",
      cornerRadius: "12px",
      paddingTop: "12px",
      paddingBottom: "12px",
      paddingStart: "14px",
      paddingEnd: "14px",
      margin: "lg",
      spacing: "sm",
      contents: metaRows,
    },
  ];

  const altText = capText(
    `[SB INTERLAB] ${displayTitle} — ${input.dealTopic}${
      input.codeName ? ` (${input.codeName})` : ""
    }: ${input.message}`,
    390
  );

  return {
    altText,
    contents: {
      type: "bubble",
      size: "mega",
      header: buildTopAccentStripe(style.accentBar),
      body: {
        type: "box",
        layout: "vertical",
        backgroundColor: "#FFFFFF",
        paddingTop: "18px",
        paddingBottom: "14px",
        paddingStart: "20px",
        paddingEnd: "20px",
        contents: bodyContents,
      },
      footer: buildPrimaryFooter(ctaLabel, ctaUri, style.ctaBg),
    },
  };
}

/**
 * Builds the live Production Flow Flex Message preview used by the "Send Test" button in /profile,
 * so clicking Send Test always showcases the exact latest Production Flow card design.
 */
export function buildTestLineFlexMessage(
  userName: string,
  appBaseUrl: string
): LineFlexPayload {
  const cleanBase = appBaseUrl.trim().replace(/\/+$/, "");
  return buildProductionFlowFlexMessage({
    opportunityId: "preview",
    dealTopic: "Order Lot #12/2026",
    companyName: "Auday Intertrade",
    codeName: "ABC1234",
    reserveId: "56789/69",
    invoiceId: "INV-2026-089",
    actorName: userName,
    title: "โรงงานยืนยันวันสินค้าพร้อมเข้าคลังแล้ว",
    message:
      "สินค้าพร้อมเข้าคลังวันที่ 30 Nov 2026 — ตัวอย่างการ์ดแจ้งเตือน Production Flow ล่าสุดจาก SB CRM",
    stageLabel: "ยืนยันวันเข้าคลัง",
    tone: "success",
    appBaseUrl: cleanBase,
    ctaLabel: "เปิดดูใน SB CRM",
    ctaUri: `${cleanBase}/pipeline`,
  });
}
