import "server-only";

import prisma from "@/lib/prisma";
import { aiGateway } from "@/lib/ai/gateway";
import { invalidateCrmExportPlanTags } from "@/lib/cache/crm-cache";
import { getResolvedExportApiSecrets } from "./config";
import { getCountryDisplayName } from "./constants";
import {
  buildReferencesChain,
  ensureFullCompanySignature,
  mapWithConcurrency,
} from "./core/gmail-helpers";
import { detectTeamRepliedInThread } from "./core/inbound-lead-triage";
import { getPitchBlocks } from "./core/pitch-blocks";
import { extractSenderDisplayName } from "./core/pitch-builder";
import {
  B2B_HUMANIZER_PROMPT_RULES,
  humanizeOutreachText,
} from "./core/pitch-humanizer";
import { extractEmailAddress } from "./core/tracking-types";
import {
  fetchExportLearningPromptBlock,
  recordExportReplyEditDiff,
} from "./export-ai-learning";
import { getAuthenticatedGmailClient } from "./gmail-client";

function getHeader(
  headers: Array<{ name?: string | null; value?: string | null }> | undefined,
  name: string
): string | null {
  if (!headers) return null;
  const target = name.toLowerCase();
  const hit = headers.find((h) => h.name?.toLowerCase() === target);
  return hit?.value ?? null;
}

function encodeMimeHeaderUtf8(value: string): string {
  const clean = value.replace(/[\r\n]+/g, " ").trim();
  if (/^[\x20-\x7E]*$/.test(clean)) return clean;
  return `=?UTF-8?B?${Buffer.from(clean, "utf8").toString("base64")}?=`;
}

function buildRawMimeReply(params: {
  from: string;
  to: string;
  subject: string;
  body: string;
  inReplyTo?: string | null;
  references?: string | null;
}): string {
  const referencesHeader = buildReferencesChain(params.references, params.inReplyTo);
  const lines = [
    `From: ${params.from}`,
    `To: ${params.to}`,
    `Subject: ${encodeMimeHeaderUtf8(params.subject)}`,
    ...(params.inReplyTo ? [`In-Reply-To: ${params.inReplyTo}`] : []),
    ...(referencesHeader ? [`References: ${referencesHeader}`] : []),
    "MIME-Version: 1.0",
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    Buffer.from(params.body, "utf8").toString("base64"),
  ];
  return Buffer.from(lines.join("\r\n"), "utf8")
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

type AuthenticatedGmailApi = NonNullable<
  Awaited<ReturnType<typeof getAuthenticatedGmailClient>>
>["gmail"];

async function checkSingleLogReplyStatus(
  gmail: AuthenticatedGmailApi,
  myEmail: string,
  log: {
    sourceType: string;
    fromEmail: string;
    gmailThreadId: string | null;
    emailDate: Date | null;
    createdAt: Date;
  }
): Promise<{
  replied: boolean;
  repliedAt: Date | null;
  repliedByEmail: string | null;
}> {
  const inboundDateMs = (log.emailDate ?? log.createdAt).getTime();
  let check = {
    replied: false,
    repliedAt: null as Date | null,
    repliedByEmail: null as string | null,
  };

  // 1. Thread-level check (fast metadata-only fetch)
  if (log.gmailThreadId && log.sourceType !== "WEBFLOW_FORM") {
    try {
      const tRes = await gmail.users.threads.get({
        userId: "me",
        id: log.gmailThreadId,
        format: "metadata",
        metadataHeaders: ["From", "To", "Date"],
      });
      const msgs = (tRes.data.messages || []).map((m) => ({
        fromRaw: getHeader(m.payload?.headers, "From"),
        labelIds: m.labelIds ?? [],
        dateMs: m.internalDate ? Number(m.internalDate) : 0,
      }));
      check = detectTeamRepliedInThread(msgs, inboundDateMs, myEmail);
    } catch {
      // Fall through to counterparty check
    }
  }

  // 2. Counterparty check (essential for Webflow Contact Forms & separate-thread replies)
  const customerEmail = extractEmailAddress(log.fromEmail);
  if (!check.replied && customerEmail) {
    try {
      const afterSec = Math.max(0, Math.floor((inboundDateMs - 60_000) / 1000));
      const listRes = await gmail.users.messages.list({
        userId: "me",
        q: `(to:${customerEmail}) after:${afterSec}`,
        maxResults: 5,
      });
      const candidateMsgs = listRes.data.messages || [];
      if (candidateMsgs.length > 0) {
        const metas = await Promise.all(
          candidateMsgs.slice(0, 3).map(async (cm) => {
            if (!cm.id) return null;
            try {
              const mRes = await gmail.users.messages.get({
                userId: "me",
                id: cm.id,
                format: "metadata",
                metadataHeaders: ["From"],
              });
              return {
                fromRaw: getHeader(mRes.data.payload?.headers, "From"),
                labelIds: mRes.data.labelIds ?? [],
                dateMs: mRes.data.internalDate ? Number(mRes.data.internalDate) : 0,
              };
            } catch {
              return null;
            }
          })
        );
        check = detectTeamRepliedInThread(
          metas.filter((x): x is NonNullable<typeof x> => Boolean(x)),
          inboundDateMs,
          myEmail
        );
      }
    } catch {
      // Ignore transient Gmail search error
    }
  }

  return check;
}

/**
 * 0-Token Reply Status Verification:
 * Checks all UNREPLIED inbound logs against Gmail threads (and direct sent emails
 * to the customer for Webflow Contact Forms) so emails already replied by Sales
 * automatically flip to REPLIED_BY_SALES without wasting a single AI token.
 */
export async function refreshInboundReplyStatuses(options?: {
  limit?: number;
}): Promise<{ checked: number; markedReplied: number }> {
  const auth = await getAuthenticatedGmailClient();
  if (!auth) return { checked: 0, markedReplied: 0 };

  const { gmail, emailAddress: myEmail } = auth;
  const limit = Math.max(1, Math.min(80, options?.limit ?? 40));

  const pendingLogs = await prisma.exportInboundEmailLog.findMany({
    where: {
      replyStatus: "UNREPLIED",
      isHumanLocked: false,
      OR: [
        { aiCategory: { in: ["B2B_BUYER_LEAD", "RETAIL_SMALL_ORDER"] } },
        { sourceType: "WEBFLOW_FORM", aiCategory: "PARTNER_SERVICE" },
      ],
    },
    orderBy: [{ emailDate: "desc" }],
    take: limit,
    select: {
      id: true,
      sourceType: true,
      fromEmail: true,
      gmailThreadId: true,
      emailDate: true,
      createdAt: true,
    },
  });

  if (pendingLogs.length === 0) return { checked: 0, markedReplied: 0 };

  let markedReplied = 0;

  await mapWithConcurrency(pendingLogs, 5, async (log) => {
    const check = await checkSingleLogReplyStatus(gmail, myEmail, log);
    if (check.replied) {
      markedReplied++;
      await prisma.exportInboundEmailLog.update({
        where: { id: log.id },
        data: {
          replyStatus: "REPLIED_BY_SALES",
          repliedAt: check.repliedAt ?? new Date(),
          repliedByEmail: check.repliedByEmail,
        },
      });
    }
  });

  return { checked: pendingLogs.length, markedReplied };
}

export interface InboundAiDraftReplyDto {
  subject: string;
  bodyEn: string;
  bodyTh: string;
  strategyTh: string;
  tokensUsed: number;
  learnedRulesApplied: boolean;
}

/**
 * Generates a humanized, self-learned AI reply draft for ANY inbound email
 * (B2B Lead, Retail 10-unit inquiry like Olga, or 3PL/Service Partner) right inside /radar.
 */
export async function draftAiReplyForInboundLog(
  logId: string,
  userGuidance?: string | null
): Promise<InboundAiDraftReplyDto> {
  const log = await prisma.exportInboundEmailLog.findUnique({
    where: { id: logId },
  });
  if (!log) throw new Error("Inbound email not found");

  const [pitchBlocksState, learningBlock, secrets] = await Promise.all([
    getPitchBlocks(prisma),
    fetchExportLearningPromptBlock({
      countryCode: log.countryCode,
      aiCategory: log.aiCategory,
    }),
    getResolvedExportApiSecrets(),
  ]);

  const senderName = extractSenderDisplayName(pitchBlocksState.blocks);
  const signatureBlock = pitchBlocksState.blocks.find((b) => b.category === "SIGNATURE");
  const signatureEn =
    signatureBlock?.body ||
    `Best regards,\n${senderName}\nOverseas Sales Manager\nSB Interlab Co., Ltd. | Thailand\nwww.carebeau-enjoy.com`;

  const cleanSubject =
    log.sourceType === "WEBFLOW_FORM"
      ? `Re: Your Carebeau Inquiry (${log.topic || "SB Interlab"})`
      : /^re:/i.test(log.subject)
        ? log.subject
        : `Re: ${log.subject}`;

  const geminiKey =
    secrets.geminiApiKey ||
    process.env.GOOGLE_GEMINI_API_KEY ||
    process.env.GEMINI_API_KEY ||
    "";

  if (!geminiKey.trim()) {
    const greeting = log.senderName ? `Hi ${log.senderName.split(" ")[0]},` : "Hi there,";
    const fallbackBody =
      log.aiCategory === "RETAIL_SMALL_ORDER"
        ? `${greeting}\n\nThank you for reaching out about Carebeau products. As we are the manufacturer in Thailand focusing on wholesale export shipments, small retail orders are usually much faster and more affordable through local online marketplaces or authorized resellers in your country. If you would still like a direct courier quote, please share your full delivery address and postal code.\n\n${signatureEn}`
        : `${greeting}\n\nThank you for contacting SB Interlab. We would be glad to explore this further — could you share a bit more about your company, target sales channels, and the Carebeau product categories you are most interested in?\n\n${signatureEn}`;

    await prisma.exportInboundEmailLog.update({
      where: { id: log.id },
      data: { aiDraftText: fallbackBody },
    });

    return {
      subject: cleanSubject,
      bodyEn: fallbackBody,
      bodyTh: "ร่างตอบกลับอัตโนมัติ (กรุณาตั้งค่า Gemini API Key เพื่อให้ AI วิเคราะห์ละเอียดขึ้น)",
      strategyTh: "ตอบกลับสุภาพพร้อมถามข้อมูลเพิ่มเติม",
      tokensUsed: 0,
      learnedRulesApplied: Boolean(learningBlock),
    };
  }

  const countryName = log.countryCode ? getCountryDisplayName(log.countryCode) : "International";

  const prompt = [
    `You are drafting a short, natural, human email reply for ${senderName} (Overseas Sales Manager at SB Interlab Co., Ltd., Thailand — Carebeau skincare & haircare manufacturer).`,
    ``,
    `INCOMING EMAIL CONTEXT:`,
    `- Source: ${log.sourceType} | AI Category: ${log.aiCategory} (Score ${log.aiScore})`,
    `- Sender: ${log.senderName || "-"} <${log.fromEmail}> | Company: ${log.companyName || "-"} | Country: ${countryName} (${log.countryCode || "?"})`,
    `- Subject: ${log.subject}`,
    `- Message: ${log.snippet.slice(0, 900)}`,
    `- Screening Note: ${log.aiReasonTh}`,
    ...(userGuidance?.trim() ? [`- Sales Manager Instruction: ${userGuidance.trim()}`] : []),
    ``,
    `CATEGORY REPLY POLICY:`,
    `- If RETAIL_SMALL_ORDER (e.g. 1-30 pieces): Reply warmly and helpfully. Explain we are the factory in Thailand specializing in B2B wholesale; suggest faster/cheaper local options if available, or ask for full shipping address & postal code if they still want a small parcel quote. Keep under 90 words.`,
    `- If PARTNER_SERVICE (3PL / freight / agency): Reply politely, acknowledge their services, and ask for a brief company profile or rate card for future reference. Keep under 80 words.`,
    `- If B2B_BUYER_LEAD (or missed historical lead): Reply warmly, apologize briefly ONLY if this is an older missed email, highlight factory-direct Carebeau OBM/OEM capability without quoting raw FOB prices yet, and ask 1-2 easy questions (target channels / preferred categories) + offer samples or a quick call. Keep under 120 words.`,
    ...(learningBlock ? [``, learningBlock] : []),
    ``,
    B2B_HUMANIZER_PROMPT_RULES,
    `End bodyEn with this exact signature:\n${signatureEn}`,
    `Write bodyTh as a faithful natural Thai translation so the Thai sales manager can verify the exact meaning before sending.`,
  ].join("\n");

  const schema = {
    type: "OBJECT",
    properties: {
      subject: { type: "STRING" },
      strategyTh: { type: "STRING" },
      bodyEn: { type: "STRING" },
      bodyTh: { type: "STRING" },
    },
    required: ["subject", "strategyTh", "bodyEn", "bodyTh"],
  };

  const res = await aiGateway.getAdapter("GOOGLE_GEMINI").generateStructured<{
    subject: string;
    strategyTh: string;
    bodyEn: string;
    bodyTh: string;
  }>({
    providerKey: "GOOGLE_GEMINI",
    modelId: "gemini-2.5-flash",
    usageFeature: "radar_gmail_reply",
    secretKey: geminiKey.trim(),
    prompt,
    schema,
    temperature: 0.25,
    maxOutputTokens: 650,
    timeoutMs: 16_000,
  });

  const finalBodyEn = ensureFullCompanySignature(
    humanizeOutreachText(res.data.bodyEn || ""),
    signatureEn,
    "EN"
  );

  // Store AI draft so we can compute Edit-Before-Send learning diff when Sales clicks Send
  await prisma.exportInboundEmailLog.update({
    where: { id: log.id },
    data: { aiDraftText: finalBodyEn },
  });

  return {
    subject: (res.data.subject || cleanSubject).trim(),
    bodyEn: finalBodyEn,
    bodyTh: (res.data.bodyTh || "").trim(),
    strategyTh: (res.data.strategyTh || "").trim().slice(0, 180),
    tokensUsed: res.usage.totalTokens || 0,
    learnedRulesApplied: Boolean(learningBlock),
  };
}

/**
 * Sends a real Gmail reply directly from /radar's Needs Reply Drawer,
 * updates replyStatus = REPLIED_BY_SALES, syncs linked Kanban card if any,
 * and triggers Universal AI Self-Learning from any human edits!
 */
export async function sendReplyForInboundLog(params: {
  logId: string;
  to?: string | null;
  subject: string;
  body: string;
  userId: string;
  forceSend?: boolean;
}): Promise<{
  gmailMessageId: string | null;
  gmailThreadId: string | null;
  learnedFromEdit: boolean;
  blockedAlreadyReplied?: boolean;
  repliedByEmail?: string | null;
  repliedAt?: string | null;
}> {
  const auth = await getAuthenticatedGmailClient();
  if (!auth) throw new Error("Gmail is not connected.");

  const log = await prisma.exportInboundEmailLog.findUnique({
    where: { id: params.logId },
  });
  if (!log) throw new Error("Inbound email log not found.");

  // Live Pre-Send Double-Reply Guard (0 AI tokens): blocks accidental duplicate replies
  // if a teammate already replied in Gmail since the last 15-minute Cron sync.
  if (!params.forceSend && log.replyStatus === "UNREPLIED") {
    const liveCheck = await checkSingleLogReplyStatus(
      auth.gmail,
      auth.emailAddress,
      log
    );
    if (liveCheck.replied) {
      await prisma.exportInboundEmailLog.update({
        where: { id: log.id },
        data: {
          replyStatus: "REPLIED_BY_SALES",
          repliedAt: liveCheck.repliedAt ?? new Date(),
          repliedByEmail: liveCheck.repliedByEmail,
        },
      });
      return {
        gmailMessageId: null,
        gmailThreadId: log.gmailThreadId,
        learnedFromEdit: false,
        blockedAlreadyReplied: true,
        repliedByEmail: liveCheck.repliedByEmail,
        repliedAt: liveCheck.repliedAt?.toISOString() ?? null,
      };
    }
  }

  const toEmail = extractEmailAddress(params.to || log.fromEmail);
  if (!toEmail) throw new Error("Recipient email address is invalid.");
  if (toEmail === auth.emailAddress.toLowerCase()) {
    throw new Error("Cannot send reply to your own Gmail address.");
  }

  // For Webflow Form notifications, NEVER reply inside the no-reply-forms@webflow.com thread!
  const attachThread = log.sourceType !== "WEBFLOW_FORM" && Boolean(log.gmailThreadId);

  const raw = buildRawMimeReply({
    from: auth.emailAddress,
    to: toEmail,
    subject: params.subject.trim(),
    body: params.body.trim(),
    inReplyTo: attachThread ? log.gmailMessageIdHeader : null,
    references: attachThread ? log.gmailReferencesHeader : null,
  });

  const sentRes = await auth.gmail.users.messages.send({
    userId: "me",
    requestBody: {
      raw,
      ...(attachThread && log.gmailThreadId ? { threadId: log.gmailThreadId } : {}),
    },
  });

  const now = new Date();
  await prisma.exportInboundEmailLog.update({
    where: { id: log.id },
    data: {
      replyStatus: "REPLIED_BY_SALES",
      repliedAt: now,
      repliedByEmail: auth.emailAddress,
      finalSentText: params.body.trim(),
      sentAt: now,
      isHumanLocked: true,
    },
  });

  // Sync linked ExportEntity card if this lead is already on the Kanban board
  if (log.linkedEntityId) {
    await prisma.exportEntityActivity
      .create({
        data: {
          entityId: log.linkedEntityId,
          userId: params.userId,
          activityType: "EMAIL_SENT",
          content: params.body.trim(),
          emailSubject: params.subject.trim(),
          emailFrom: auth.emailAddress,
          emailTo: toEmail,
          gmailThreadId: sentRes.data.threadId || null,
          gmailMessageId: sentRes.data.id || null,
        },
      })
      .catch(() => undefined);

    await prisma.exportEntity
      .update({
        where: { id: log.linkedEntityId },
        data: {
          hasUnreadReply: false,
          lastEmailSentAt: now,
          lastActivityAt: now,
          lastActivitySnippet: `Replied: ${params.subject.trim()}`.slice(0, 140),
        },
      })
      .catch(() => undefined);
    invalidateCrmExportPlanTags();
  }

  // Trigger Universal Self-Learning if Sales edited an AI-generated draft
  let learnedFromEdit = false;
  if (log.aiDraftText) {
    const learnRes = await recordExportReplyEditDiff({
      countryCode: log.countryCode,
      aiCategory: log.aiCategory,
      aiDraft: log.aiDraftText,
      finalSent: params.body.trim(),
      userId: params.userId,
    }).catch(() => ({ learned: false }));
    learnedFromEdit = learnRes.learned;
  }

  return {
    gmailMessageId: sentRes.data.id || null,
    gmailThreadId: sentRes.data.threadId || null,
    learnedFromEdit,
  };
}
