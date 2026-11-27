import crypto from "crypto";

export type ProductionFlowLineTone = "success" | "warning" | "danger" | "info";

export interface ProductionFlowFlexInput {
  opportunityId: string;
  title: string;
  message: string;
  dealTopic: string;
  companyName?: string | null;
  reserveId?: string | null;
  actorName?: string | null;
  stageLabel?: string | null;
  tone?: ProductionFlowLineTone;
  appBaseUrl: string;
}

export interface LineFlexPayload {
  altText: string;
  contents: Record<string, unknown>;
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
 * Accepts: "482913", "LINK 482913", "เชื่อมต่อ 482913", "#482913".
 * Rejects phone numbers (e.g. 0812345678) or multi-number sentences.
 */
export function extractSixDigitLinkCode(text: string): string | null {
  if (!text) return null;
  const trimmed = text.trim();
  const match = trimmed.match(
    /^(?:(?:link|code|connect|bind|รหัส|เชื่อมต่อ)\s*[:#-]?\s*|#)?(\d{6})$/i
  );
  return match ? match[1] : null;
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

function resolveToneColor(tone: ProductionFlowLineTone): {
  titleColor: string;
  buttonColor: string;
} {
  switch (tone) {
    case "danger":
      return { titleColor: "#DC2626", buttonColor: "#06C755" };
    case "warning":
      return { titleColor: "#D97706", buttonColor: "#06C755" };
    case "info":
      return { titleColor: "#06C755", buttonColor: "#06C755" };
    case "success":
    default:
      return { titleColor: "#06C755", buttonColor: "#06C755" };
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
  if (/ยกเลิก|cancel|overdue|เกินกำหนด/.test(combined)) return "danger";
  if (/เลื่อน|postpone|delay|estimate|est\.|waiting|รอ|revised|แก้ไข/.test(combined)) {
    return "warning";
  }
  if (type === "PROGRESS_DATE_CONFIRMED") return "success";
  return "info";
}

function capText(value: string, maxLen: number): string {
  const cleaned = value.replace(/\s+/g, " ").trim();
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, maxLen - 1)}…`;
}

/**
 * Builds a clean, high-contrast white LINE Flex Message bubble (matching LINE native card aesthetic)
 * with deal context and a full-width green CTA deep-link button into SB CRM.
 */
export function buildProductionFlowFlexMessage(
  input: ProductionFlowFlexInput
): LineFlexPayload {
  const tone = input.tone ?? "success";
  const { titleColor, buttonColor } = resolveToneColor(tone);
  const deepLink = buildProductionFlowDeepLink(
    input.appBaseUrl,
    input.opportunityId
  );

  const metaLines: string[] = [];
  metaLines.push(`งาน: ${input.dealTopic}`);
  if (input.companyName) metaLines.push(`ลูกค้า: ${input.companyName}`);
  if (input.reserveId) metaLines.push(`Reserve ID: ${input.reserveId}`);
  if (input.actorName) metaLines.push(`ผู้ดำเนินการ: ${input.actorName}`);

  const bodyContents: Record<string, unknown>[] = [
    {
      type: "text",
      text: capText(input.title, 120),
      weight: "bold",
      size: "lg",
      color: titleColor,
      wrap: true,
    },
    {
      type: "text",
      text: capText(input.message, 320),
      size: "sm",
      color: "#222222",
      wrap: true,
      margin: "md",
      lineSpacing: "4px",
    },
    {
      type: "separator",
      margin: "lg",
      color: "#EEEEEE",
    },
    {
      type: "box",
      layout: "vertical",
      margin: "md",
      spacing: "xs",
      contents: metaLines.map((line) => ({
        type: "text",
        text: capText(line, 120),
        size: "xs",
        color: "#555555",
        wrap: true,
      })),
    },
  ];

  const altText = capText(
    `[SB CRM] ${input.title} — ${input.message}`,
    390
  );

  return {
    altText,
    contents: {
      type: "bubble",
      size: "mega",
      body: {
        type: "box",
        layout: "vertical",
        paddingAll: "20px",
        contents: bodyContents,
      },
      footer: {
        type: "box",
        layout: "vertical",
        paddingStart: "20px",
        paddingEnd: "20px",
        paddingBottom: "20px",
        paddingTop: "4px",
        contents: [
          {
            type: "button",
            style: "primary",
            color: buttonColor,
            height: "sm",
            action: {
              type: "uri",
              label: "เปิดดูใน SB CRM",
              uri: deepLink,
            },
          },
        ],
      },
    },
  };
}

/**
 * Builds a clean test Flex Message card triggered from /profile -> Notifications.
 */
export function buildTestLineFlexMessage(
  userName: string,
  appBaseUrl: string
): LineFlexPayload {
  const cleanBase = appBaseUrl.trim().replace(/\/+$/, "");
  return {
    altText: "[SB CRM] ทดสอบการแจ้งเตือน LINE สำเร็จ",
    contents: {
      type: "bubble",
      size: "mega",
      body: {
        type: "box",
        layout: "vertical",
        paddingAll: "20px",
        contents: [
          {
            type: "text",
            text: "เชื่อมต่อ SB CRM สำเร็จ",
            weight: "bold",
            size: "lg",
            color: "#06C755",
            wrap: true,
          },
          {
            type: "text",
            text: `สวัสดีคุณ ${userName} ระบบพร้อมแจ้งเตือนความคืบหน้า Production Flow ผ่านบัญชี LINE นี้แล้วครับ`,
            size: "sm",
            color: "#222222",
            wrap: true,
            margin: "md",
            lineSpacing: "4px",
          },
          {
            type: "text",
            text: "ขอบเขตแจ้งเตือน: เฉพาะ Production Flow (ไม่รบกวนจาก Team Chat)",
            size: "xs",
            color: "#666666",
            wrap: true,
            margin: "md",
          },
        ],
      },
      footer: {
        type: "box",
        layout: "vertical",
        paddingStart: "20px",
        paddingEnd: "20px",
        paddingBottom: "20px",
        paddingTop: "4px",
        contents: [
          {
            type: "button",
            style: "primary",
            color: "#06C755",
            height: "sm",
            action: {
              type: "uri",
              label: "เปิด Pipeline",
              uri: `${cleanBase}/pipeline`,
            },
          },
        ],
      },
    },
  };
}
