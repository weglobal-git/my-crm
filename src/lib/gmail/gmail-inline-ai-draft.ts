import "server-only";

import prisma from "@/lib/prisma";
import { aiGateway } from "@/lib/ai/gateway";
import {
  formatEmailDraftParagraphs,
  ensureFullCompanySignature,
} from "@/lib/plan/core/gmail-helpers";
import { getPitchBlocks } from "@/lib/plan/core/pitch-blocks";
import { extractSenderDisplayName } from "@/lib/plan/core/pitch-builder";
import {
  B2B_HUMANIZER_PROMPT_RULES,
  humanizeOutreachText,
} from "@/lib/plan/core/pitch-humanizer";
import { formatBangkokDateAnchor } from "@/lib/plan/core/tracking-ai-overview";
import {
  isPredominantlyThaiText,
  normalizeMultilineDraftText,
} from "@/lib/ai-agent/bilingual-draft-core";
import type {
  UnifiedGmailComposeMode,
  UnifiedGmailRefineMode,
} from "./unified-gmail-core";

export interface InlineGmailAiDraftInput {
  companyId?: string | null;
  dealId?: string | null;
  mode: UnifiedGmailComposeMode;
  instruction: string;
  currentDraft?: string | null;
  refineMode?: UnifiedGmailRefineMode | null;
  recipientEmail?: string | null;
  threadSubject?: string | null;
  threadMessages?: Array<{
    direction: "SENT" | "RECEIVED";
    from: string;
    to: string;
    date: string;
    subject: string;
    bodyText: string;
  }>;
}

export interface InlineGmailAiDraftResult {
  subject: string;
  subjectTh: string | null;
  bodyEn: string;
  bodyTh: string | null;
}

interface RawInlineEmailDraft {
  subject: string;
  subjectTh?: string | null;
  body: string;
  bodyTh?: string | null;
}

const INLINE_EMAIL_DRAFT_SCHEMA = {
  type: "OBJECT",
  properties: {
    subject: { type: "STRING" },
    subjectTh: { type: "STRING", nullable: true },
    body: { type: "STRING" },
    bodyTh: { type: "STRING", nullable: true },
  },
  required: ["subject", "body"],
};

function describeRefineInstruction(refineMode?: UnifiedGmailRefineMode | null): string {
  switch (refineMode) {
    case "shorter":
      return "Rewrite the current email draft to be noticeably shorter, crisper, and straight to the point (3-5 short lines) while keeping every real number, date, product name, and commitment intact.";
    case "polite":
      return "Rewrite the current email draft to be warmer, more courteous, and executive B2B polite while staying natural and human (zero stiff AI clichés).";
    case "regenerate":
      return "Write a fresh alternative version of the email with the same commercial intent and factual details, using cleaner flow and natural phrasing.";
    default:
      return "";
  }
}

/**
 * Shared Gemini inline email drafter powering the Gmail-style `Describe your message`
 * bar inside /pipeline AccountGmailInboxView (Reply, Reply All, Forward, New, Refine).
 */
export async function generateInlineAccountGmailDraft(
  input: InlineGmailAiDraftInput
): Promise<InlineGmailAiDraftResult> {
  const apiKey =
    process.env.GOOGLE_GEMINI_API_KEY ||
    process.env.GEMINI_API_KEY ||
    process.env.GOOGLE_API_KEY ||
    "";
  if (!apiKey.trim()) {
    throw new Error("GOOGLE_GEMINI_API_KEY is not configured.");
  }

  const [deal, pitchBlocksState] = await Promise.all([
    input.dealId
      ? prisma.opportunity.findUnique({
          where: { id: input.dealId },
          select: {
            topic: true,
            companyId: true,
            stage: { select: { name: true } },
            aiIntelligence: { select: { summaryText: true } },
            activityLogs: {
              where: { parentId: null, type: "COMMENT" },
              orderBy: { createdAt: "desc" },
              take: 6,
              select: { content: true, createdAt: true },
            },
          },
        })
      : Promise.resolve(null),
    getPitchBlocks(prisma),
  ]);

  const resolvedCompanyId = input.companyId || deal?.companyId || null;
  const company = resolvedCompanyId
    ? await prisma.company.findUnique({
        where: { id: resolvedCompanyId },
        select: {
          name: true,
          displayName: true,
          country: true,
          contacts: {
            where: { isActive: true },
            take: 5,
            select: { name: true, role: true, email: true },
          },
        },
      })
    : null;

  const companyName = company?.displayName || company?.name || "Customer";
  const senderName = extractSenderDisplayName(pitchBlocksState.blocks);
  const signatureBlock = pitchBlocksState.blocks.find((b) => b.category === "SIGNATURE");
  const signatureEn =
    signatureBlock?.body ||
    `Best regards,\n${senderName}\nOverseas Sales Manager\nSB Interlab Co., Ltd. | Thailand\nwww.carebeau-enjoy.com`;
  const signatureTh =
    signatureBlock?.bodyTh ||
    `ขอแสดงความนับถือ\n${senderName}\nOverseas Sales Manager\nSB Interlab Co., Ltd. | Thailand\nwww.carebeau-enjoy.com`;

  const { todayThaiDisplay } = formatBangkokDateAnchor();
  const threadLines = (input.threadMessages ?? [])
    .slice(-6)
    .map((m, idx) => {
      const role = m.direction === "SENT" ? "US (SB Interlab)" : "CUSTOMER";
      return `--- Email ${idx + 1} [${role}] | ${m.date.slice(0, 10)} | Subject: ${m.subject} ---\nFrom: ${m.from} -> To: ${m.to}\n${m.bodyText.slice(0, 1000)}`;
    })
    .join("\n\n");

  const recentActivities = (deal?.activityLogs ?? [])
    .map((a) => `- ${a.createdAt.toISOString().slice(0, 10)}: ${a.content.replace(/\[ATTACHMENT:[^\]]+\]/g, "[file]").slice(0, 220)}`)
    .join("\n");

  const refineNote = describeRefineInstruction(input.refineMode);
  const modeLabel =
    input.mode === "forward"
      ? "FORWARD (write a concise cover note introducing the forwarded email below — do NOT duplicate the forwarded email text itself)"
      : input.mode === "replyAll"
        ? "REPLY ALL (address the primary recipient and keep Cc stakeholders in mind)"
        : input.mode === "new"
          ? "NEW EMAIL"
          : "REPLY / FOLLOW-UP IN THREAD";

  const systemInstruction = [
    `You are an expert B2B Export Email writer for SB Interlab Co., Ltd. (Thailand — Carebeau skincare/hair care & OEM cosmetics), assisting ${senderName}.`,
    `1. Today (Asia/Bangkok): ${todayThaiDisplay}. Ground every product, price, invoice number, and date 100% in the real thread/deal context below — NEVER invent numbers or commitments.`,
    `2. Compose mode: ${modeLabel}.`,
    `3. Write the email body in the natural language appropriate for this recipient (usually warm, clear human B2B English unless the thread/customer is Thai or the user specifically asks for Thai).`,
    `4. Format body with crisp blank-line paragraph breaks (greeting line, blank line, 1-3 short readable paragraphs). Do NOT append a signature block at the bottom (we append the verified signature verbatim unless the draft is Thai).`,
    `5. Whenever \`body\` is in English (or non-Thai), ALWAYS provide a faithful, paragraph-matched Thai translation in \`bodyTh\` (NO signature, NO preamble like "ระบบได้ร่างข้อความ") and Thai subject translation in \`subjectTh\`. If \`body\` is already Thai, set \`bodyTh\` to null.`,
    B2B_HUMANIZER_PROMPT_RULES,
  ].join("\n");

  const prompt = [
    `ACCOUNT: ${companyName}${company?.country ? ` (${company.country})` : ""}`,
    ...(deal ? [`DEAL: ${deal.topic}${deal.stage?.name ? ` [${deal.stage.name}]` : ""}`] : []),
    ...(deal?.aiIntelligence?.summaryText
      ? [`DEAL SUMMARY: ${deal.aiIntelligence.summaryText.slice(0, 500)}`]
      : []),
    ...(input.recipientEmail ? [`RECIPIENT (To): ${input.recipientEmail}`] : []),
    ...(input.threadSubject ? [`CURRENT SUBJECT: ${input.threadSubject}`] : []),
    ...(recentActivities ? ["", "RECENT DEAL ACTIVITIES:", recentActivities] : []),
    ...(threadLines ? ["", "GMAIL THREAD HISTORY:", threadLines] : []),
    ...(input.currentDraft?.trim()
      ? ["", "CURRENT DRAFT IN COMPOSER:", input.currentDraft.trim().slice(0, 2000)]
      : []),
    "",
    refineNote ? `REFINE ACTION: ${refineNote}` : "",
    input.instruction.trim()
      ? `USER DIRECTION ("Describe your message"): ${input.instruction.trim()}`
      : "USER DIRECTION: Draft the best next email based on the latest thread message.",
  ]
    .filter(Boolean)
    .join("\n");

  const adapter = aiGateway.getAdapter("GOOGLE_GEMINI");
  let aiRes;
  try {
    aiRes = await adapter.generateStructured<RawInlineEmailDraft>({
      providerKey: "GOOGLE_GEMINI",
      modelId: "gemini-2.5-flash",
      usageFeature: "gmail_ai_draft",
      secretKey: apiKey.trim(),
      systemInstruction,
      prompt,
      schema: INLINE_EMAIL_DRAFT_SCHEMA,
      temperature: 0.4,
      maxOutputTokens: 1500,
      timeoutMs: 25_000,
    });
  } catch {
    aiRes = await adapter.generateStructured<RawInlineEmailDraft>({
      providerKey: "GOOGLE_GEMINI",
      modelId: "gemini-3.1-flash-lite",
      usageFeature: "gmail_ai_draft",
      secretKey: apiKey.trim(),
      systemInstruction,
      prompt,
      schema: INLINE_EMAIL_DRAFT_SCHEMA,
      temperature: 0.4,
      maxOutputTokens: 1500,
      timeoutMs: 20_000,
    });
  }

  const rawBody = normalizeMultilineDraftText(aiRes.data.body, { isEmail: true });
  const isThai = isPredominantlyThaiText(rawBody);
  const formattedBody = formatEmailDraftParagraphs(
    isThai ? rawBody : humanizeOutreachText(rawBody)
  );
  const finalBody = isThai
    ? formattedBody
    : ensureFullCompanySignature(formattedBody, signatureEn, "EN");

  const rawBodyTh = !isThai
    ? normalizeMultilineDraftText(aiRes.data.bodyTh, { isEmail: true })
    : "";
  const finalBodyTh = rawBodyTh
    ? ensureFullCompanySignature(formatEmailDraftParagraphs(rawBodyTh), signatureTh, "TH")
    : null;

  const subject = (aiRes.data.subject || input.threadSubject || `Update for ${companyName}`)
    .replace(/\s+/g, " ")
    .trim();
  const subjectTh =
    !isPredominantlyThaiText(subject) && aiRes.data.subjectTh?.trim()
      ? aiRes.data.subjectTh.trim()
      : null;

  return {
    subject,
    subjectTh,
    bodyEn: finalBody,
    bodyTh: finalBodyTh,
  };
}
