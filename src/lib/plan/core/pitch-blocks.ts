/**
 * Reusable Modular Email Paragraph Patterns (`src/lib/plan/core/pitch-blocks.ts`).
 *
 * Allows Export Sales to maintain standard SB Interlab paragraphs (factory intro,
 * 300+ SKUs, Carebeau portfolio, one-stop services, GMP/Halal/ATIGA docs, routing CTA,
 * sample offer, signature) and toggle/add blocks per company so AI never misses
 * essential facts.
 *
 * Pure PrismaClient module — zero `server-only` imports.
 */

import type { PrismaClient } from "@prisma/client";
import { humanizeOutreachText } from "./pitch-humanizer";

export const PITCH_BLOCKS_CONFIG_ID = "export_plan_pitch_blocks";

export type PitchBlockCategory = "BODY" | "CTA" | "SIGNATURE";

export interface PitchParagraphBlock {
  id: string;
  title: string;
  category: PitchBlockCategory;
  body: string;
  bodyTh?: string;
  enabledByDefault: boolean;
  isSystemDefault?: boolean;
}

export interface PitchBlocksState {
  blocks: PitchParagraphBlock[];
  updatedAt: string | null;
}

export interface PitchBlockTokenContext {
  companyName: string;
  contactName: string;
  country: string;
  dutyAdvantage: string;
  retailers: string;
  productCategories?: string;
}

export const DEFAULT_PITCH_BLOCKS: readonly PitchParagraphBlock[] = [
  {
    id: "sb_credibility",
    title: "Direct Factory Credibility",
    category: "BODY",
    body: "I'm Jakkaphan, Overseas Sales Manager at SB Interlab in Thailand. We're the direct factory behind our brands (no trading middlemen), with over 40 years in business, more than 300 products, and exports to over 40 countries.",
    bodyTh: "ผมจักรพันธ์ ผู้จัดการฝ่ายขายต่างประเทศของ SB Interlab ที่ประเทศไทยครับ เราเป็นโรงงานผู้ผลิตโดยตรง (ไม่ผ่านตัวกลาง) ทำมาแล้วกว่า 40 ปี มีสินค้ากว่า 300 รายการ และส่งออกไปกว่า 40 ประเทศครับ",
    enabledByDefault: true,
    isSystemDefault: true,
  },
  {
    id: "sb_obm_distribution",
    title: "Carebeau Brand (OBM)",
    category: "BODY",
    body: "Right now we're looking for a strong distributor in {{country}} for our main brand, Carebeau. For your market, I'd start with {{productCategories}}.",
    bodyTh: "ตอนนี้เรากำลังมองหาตัวแทนจำหน่ายใน {{country}} สำหรับแบรนด์หลัก Carebeau ของเราครับ สำหรับตลาดฝั่งคุณ ผมแนะนำเริ่มจากกลุ่ม {{productCategories}}",
    enabledByDefault: true,
    isSystemDefault: true,
  },
  {
    id: "sb_commercial_advantage",
    title: "Factory Pricing, MOQ & ATIGA",
    category: "BODY",
    body: "Because you buy straight from our factory, we can offer factory-direct pricing, flexible starting MOQs, and {{dutyAdvantage}}. We also prepare the documents you need for local cosmetic registration.",
    bodyTh: "เนื่องจากซื้อตรงจากโรงงาน เราจึงให้ราคาโรงงานโดยตรง เงื่อนไข MOQ เริ่มต้นที่ยืดหยุ่น และ {{dutyAdvantage}} พร้อมเตรียมเอกสารประกอบการจดแจ้ง อย. ในประเทศปลายทางให้ครบครับ",
    enabledByDefault: true,
    isSystemDefault: true,
  },
  {
    id: "sb_oem_option",
    title: "OEM / Private Label",
    category: "BODY",
    body: "If your team ever wants to launch an exclusive line, we also do OEM / Private Label in-house with ready-made formulas and a packaging showroom you can pick from.",
    bodyTh: "หากทีมคุณสนใจพัฒนาสินค้าแบรนด์ของตัวเองเพิ่มเติม ทางโรงงานเรารับผลิต OEM / Private Label ครบวงจรด้วยครับ มีทั้งสูตรสำเร็จมาตรฐานและห้องตัวอย่างบรรจุภัณฑ์ให้เลือกได้เลย",
    enabledByDefault: false,
    isSystemDefault: true,
  },
  {
    id: "cta_evaluation",
    title: "Selection, MOQ & Samples",
    category: "CTA",
    body: "Happy to send over a short list of Carebeau items with rough prices, MOQ details, and samples if your team wants to try them.",
    bodyTh: "ผมยินดีส่งรายการสินค้า Carebeau ที่คัดให้เหมาะกับตลาด ราคาเบื้องต้น รายละเอียด MOQ และส่งตัวอย่างสินค้าไปให้ทีมคุณลองเทสต์ดูครับ",
    enabledByDefault: true,
    isSystemDefault: true,
  },
  {
    id: "cta_routing",
    title: "Connect Sourcing / BD",
    category: "CTA",
    body: "If someone else on your team handles new brand sourcing or business development, could you point me their way?",
    bodyTh: "หากมีท่านอื่นในทีมดูแลเรื่องการคัดเลือกแบรนด์ใหม่หรือพัฒนาธุรกิจ รบกวนช่วยส่งต่อหรือแนะนำช่องทางติดต่อให้ผมทีนะครับ",
    enabledByDefault: true,
    isSystemDefault: true,
  },
  {
    id: "cta_whatsapp_viber",
    title: "WhatsApp / Viber Option",
    category: "CTA",
    body: "Feel free to message me on WhatsApp too if that's easier.",
    bodyTh: "หรือถ้าสะดวกคุยทาง WhatsApp หรือ Viber ทักมาคุยกันได้ตลอดเลยครับ",
    enabledByDefault: true,
    isSystemDefault: true,
  },
  {
    id: "sb_signature",
    title: "Jakkaphan · Overseas Sales Manager",
    category: "SIGNATURE",
    body: "Best regards,\nJakkaphan (Boy) Jindarug\nOverseas Sales Manager\nSB Interlab Co., Ltd. | Thailand\nWhatsApp: +66 ...\nwww.carebeau-enjoy.com",
    bodyTh: "ขอแสดงความนับถือ\nจักรพันธ์ (บอย) จินดารักษ์\nOverseas Sales Manager\nSB Interlab Co., Ltd. | Thailand\nWhatsApp: +66 ...\nwww.carebeau-enjoy.com",
    enabledByDefault: true,
    isSystemDefault: true,
  },
];

const GENERAL_INBOX_LOCAL_RE =
  /^(?:admin|info|sales|contact|hello|hi|support|office|inquir(?:y|ies)|marketing|export|import|help|customercare|customer\.?care|general|team|mail|enquir(?:y|ies))$/i;

/**
 * Returns true if the company's known email is missing or a shared role inbox
 * (`admin@`, `info@`, `sales@`, etc.) rather than a named buyer's direct address.
 */
export function isGeneralInboxEmail(email: string | null | undefined): boolean {
  if (!email) return true;
  const trimmed = email.trim().toLowerCase();
  const at = trimmed.indexOf("@");
  if (at <= 0) return true;
  const local = trimmed.slice(0, at);
  return GENERAL_INBOX_LOCAL_RE.test(local);
}

/**
 * Resolves `{{token}}` placeholders cleanly inside a reusable paragraph block.
 */
export function resolvePitchBlockTokens(
  body: string,
  ctx: PitchBlockTokenContext
): string {
  const safeDuty =
    ctx.dutyAdvantage.trim() ||
    "export compliance support (ISO 22716 GMP and CICOT Halal)";
  const safeRetailers = ctx.retailers.trim() || `local retail in ${ctx.country}`;
  const safeCategories =
    ctx.productCategories?.trim() ||
    "body scrubs, massage oils, shower creams, body lotions, and spa care products";
  return body
    .replace(/\{\{\s*companyName\s*\}\}/gi, ctx.companyName)
    .replace(/\{\{\s*contactName\s*\}\}/gi, ctx.contactName)
    .replace(/\{\{\s*country\s*\}\}/gi, ctx.country)
    .replace(/\{\{\s*dutyAdvantage\s*\}\}/gi, safeDuty)
    .replace(/\{\{\s*retailers\s*\}\}/gi, safeRetailers)
    .replace(/\{\{\s*productCategories\s*\}\}/gi, safeCategories);
}

/**
 * Selects sensible default active block IDs for a target company:
 * - General inbox (`admin@`) or C-level without direct buyer email -> includes `cta_routing`
 * - Direct buyer email -> keeps `cta_evaluation` & `cta_whatsapp_viber` ON and turns `cta_routing` OFF (toggleable)
 */
export function getDefaultActiveBlockIds(
  blocks: readonly PitchParagraphBlock[],
  hasDirectBuyerEmail: boolean
): string[] {
  return blocks
    .filter((b) => {
      if (b.id === "cta_routing") return !hasDirectBuyerEmail;
      return b.enabledByDefault;
    })
    .map((b) => b.id);
}

export interface EmailParagraphSegment {
  key: string;
  text: string;
}

export const GREETING_SEGMENT_KEY = "__GREETING__";
export const AI_OPENER_SEGMENT_KEY = "__AI_OPENER__";

/**
 * Builds structured email segments keyed by `GREETING_SEGMENT_KEY`, `AI_OPENER_SEGMENT_KEY`,
 * or `block.id` so the UI can highlight the exact paragraph when hovering a pattern chip.
 */
export function assembleEmailSegmentsFromBlocks(args: {
  greeting: string;
  aiOpener?: string | null;
  includeAiOpener?: boolean;
  blocks: readonly PitchParagraphBlock[];
  activeBlockIds: readonly string[];
  blockParagraphs?: Record<string, string> | null;
  language?: "EN" | "TH";
  tokenContext: PitchBlockTokenContext;
}): EmailParagraphSegment[] {
  const isThai = args.language === "TH";
  const activeSet = new Set(args.activeBlockIds);
  const segments: EmailParagraphSegment[] = [];

  if (args.greeting.trim()) {
    segments.push({ key: GREETING_SEGMENT_KEY, text: args.greeting.trim() });
  }

  if (args.includeAiOpener !== false && args.aiOpener?.trim()) {
    segments.push({
      key: AI_OPENER_SEGMENT_KEY,
      text: isThai ? args.aiOpener.trim() : humanizeOutreachText(args.aiOpener.trim()),
    });
  }

  for (const block of args.blocks) {
    if (!activeSet.has(block.id)) continue;
    // Keep SIGNATURE blocks strictly verbatim so company name, domain, and WhatsApp stay exact.
    const aiVariant =
      block.category !== "SIGNATURE"
        ? args.blockParagraphs?.[block.id]?.trim()
        : null;
    const baseText = isThai ? block.bodyTh?.trim() || block.body : block.body;
    const rawText = aiVariant || baseText;
    const resolved = resolvePitchBlockTokens(rawText, args.tokenContext).trim();
    if (resolved) {
      segments.push({
        key: block.id,
        text:
          block.category === "SIGNATURE" || isThai
            ? resolved
            : humanizeOutreachText(resolved),
      });
    }
  }

  return segments;
}

/**
 * Assembles the final plain-text email cleanly from greeting, optional AI personalized
 * opener, and the user's selected standard paragraph blocks in order.
 */
export function assembleEmailFromBlocks(args: {
  greeting: string;
  aiOpener?: string | null;
  includeAiOpener?: boolean;
  blocks: readonly PitchParagraphBlock[];
  activeBlockIds: readonly string[];
  blockParagraphs?: Record<string, string> | null;
  language?: "EN" | "TH";
  tokenContext: PitchBlockTokenContext;
}): string {
  return assembleEmailSegmentsFromBlocks(args)
    .map((s) => s.text)
    .join("\n\n")
    .trim();
}

function normalizeCategory(raw: unknown): PitchBlockCategory {
  const s = typeof raw === "string" ? raw.trim().toUpperCase() : "";
  if (s === "CTA" || s === "SIGNATURE") return s;
  return "BODY";
}

export function normalizePitchBlocksList(raw: unknown): PitchParagraphBlock[] {
  if (!Array.isArray(raw)) {
    return DEFAULT_PITCH_BLOCKS.map((b) => ({ ...b }));
  }
  const seen = new Set<string>();
  const out: PitchParagraphBlock[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    const rawId = typeof rec.id === "string" ? rec.id.trim() : "";
    const title = typeof rec.title === "string" ? rec.title.trim().slice(0, 80) : "";
    const body = typeof rec.body === "string" ? rec.body.trim().slice(0, 1200) : "";
    if (!rawId || !title || !body) continue;
    const id = rawId.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 48);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const defaultMatch = DEFAULT_PITCH_BLOCKS.find((d) => d.id === id);
    const bodyTh =
      typeof rec.bodyTh === "string" && rec.bodyTh.trim()
        ? rec.bodyTh.trim().slice(0, 1200)
        : defaultMatch && defaultMatch.body.trim() === body
          ? defaultMatch.bodyTh
          : undefined;
    out.push({
      id,
      title,
      category: normalizeCategory(rec.category),
      body,
      ...(bodyTh ? { bodyTh } : {}),
      enabledByDefault: Boolean(rec.enabledByDefault),
      ...(rec.isSystemDefault ? { isSystemDefault: true } : {}),
    });
    if (out.length >= 20) break;
  }
  return out.length > 0 ? out : DEFAULT_PITCH_BLOCKS.map((b) => ({ ...b }));
}

export async function getPitchBlocks(
  prisma: PrismaClient
): Promise<PitchBlocksState> {
  try {
    const row = await prisma.systemConfig.findUnique({
      where: { id: PITCH_BLOCKS_CONFIG_ID },
      select: { googleRefreshToken: true, updatedAt: true },
    });
    if (!row?.googleRefreshToken) {
      return {
        blocks: DEFAULT_PITCH_BLOCKS.map((b) => ({ ...b })),
        updatedAt: null,
      };
    }
    const parsed = JSON.parse(row.googleRefreshToken) as {
      blocks?: unknown;
      updatedAt?: string;
    };
    return {
      blocks: normalizePitchBlocksList(parsed.blocks),
      updatedAt:
        typeof parsed.updatedAt === "string"
          ? parsed.updatedAt
          : row.updatedAt.toISOString(),
    };
  } catch {
    return {
      blocks: DEFAULT_PITCH_BLOCKS.map((b) => ({ ...b })),
      updatedAt: null,
    };
  }
}

export async function savePitchBlocks(
  prisma: PrismaClient,
  rawBlocks: unknown,
  updatedById?: string | null
): Promise<PitchBlocksState> {
  const blocks = normalizePitchBlocksList(rawBlocks);
  const nowIso = new Date().toISOString();
  const payload = JSON.stringify({
    blocks,
    updatedAt: nowIso,
    updatedById: updatedById ?? null,
  });

  await prisma.systemConfig.upsert({
    where: { id: PITCH_BLOCKS_CONFIG_ID },
    create: {
      id: PITCH_BLOCKS_CONFIG_ID,
      googleRefreshToken: payload,
    },
    update: {
      googleRefreshToken: payload,
    },
  });

  return { blocks, updatedAt: nowIso };
}
