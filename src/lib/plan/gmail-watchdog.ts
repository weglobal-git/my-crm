import "server-only";

import prisma from "@/lib/prisma";
import { aiGateway } from "@/lib/ai/gateway";
import { dispatchNotification } from "@/lib/notification-dispatcher";
import { getResolvedExportApiSecrets } from "./config";
import { extractEmailAddress } from "./core/tracking-types";

export type InboundReplyIntent =
  | "HOT_INTEREST"
  | "REFERRED_CONTACT"
  | "QUESTION_INFO"
  | "NOT_INTERESTED"
  | "OUT_OF_OFFICE_NOISE";

export interface InboundReplyTriageResult {
  intent: InboundReplyIntent;
  urgency: "HIGH" | "MEDIUM" | "LOW";
  summaryTh: string;
  referredContactName: string | null;
  referredContactTitle: string | null;
  referredContactEmail: string | null;
  usedAi: boolean;
}

const DEFAULT_TRIAGE: InboundReplyTriageResult = {
  intent: "QUESTION_INFO",
  urgency: "MEDIUM",
  summaryTh: "",
  referredContactName: null,
  referredContactTitle: null,
  referredContactEmail: null,
  usedAi: false,
};

/**
 * Classifies a newly received inbound reply from a tracked importer using Gemini Flash.
 * Filters hidden OOO/noise, highlights hot commercial interest, and extracts referred contacts.
 * Always fails safely back to DEFAULT_TRIAGE so genuine customer replies are never lost.
 */
export async function triageInboundReplyWithAi(params: {
  companyName: string;
  countryCode: string;
  fromEmail: string;
  subject: string | null;
  snippet: string;
}): Promise<InboundReplyTriageResult> {
  try {
    const secrets = await getResolvedExportApiSecrets();
    if (!secrets.geminiApiKey) return DEFAULT_TRIAGE;

    const prompt = [
      `You are an Export Sales Inbox Watchdog for SB Interlab Co., Ltd. (Thailand skincare & hair care manufacturer).`,
      `Analyze this incoming email reply from a tracked distributor prospect and classify intent accurately.`,
      ``,
      `Company: ${params.companyName} (${params.countryCode})`,
      `From: ${params.fromEmail}`,
      `Subject: ${params.subject || "(No subject)"}`,
      `Message preview: ${params.snippet.slice(0, 900)}`,
      ``,
      `Classification rules:`,
      `- HOT_INTEREST: asking for catalog, prices, MOQ, samples, video call, meeting, or expressing clear commercial interest.`,
      `- REFERRED_CONTACT: forwarding or pointing us to another decision maker / buyer / purchasing contact (extract their name, title, and email if stated).`,
      `- QUESTION_INFO: asking about certifications, FDA, ingredients, or general clarifications.`,
      `- NOT_INTERESTED: explicit decline / not looking for new suppliers right now.`,
      `- OUT_OF_OFFICE_NOISE: automatic out-of-office reply, delivery bounce, system acknowledgment, or marketing newsletter.`,
      ``,
      `Write summaryTh in natural concise Thai (1 short sentence, max 110 chars) summarizing what the prospect said so the export manager knows immediately what to do.`,
    ].join("\n");

    const schema = {
      type: "OBJECT",
      properties: {
        intent: {
          type: "STRING",
          enum: [
            "HOT_INTEREST",
            "REFERRED_CONTACT",
            "QUESTION_INFO",
            "NOT_INTERESTED",
            "OUT_OF_OFFICE_NOISE",
          ],
        },
        urgency: { type: "STRING", enum: ["HIGH", "MEDIUM", "LOW"] },
        summaryTh: { type: "STRING" },
        referredContactName: { type: "STRING" },
        referredContactTitle: { type: "STRING" },
        referredContactEmail: { type: "STRING" },
      },
      required: ["intent", "urgency", "summaryTh"],
    };

    const adapter = aiGateway.getAdapter("GOOGLE_GEMINI");
    const res = await adapter.generateStructured<{
      intent: InboundReplyIntent;
      urgency: "HIGH" | "MEDIUM" | "LOW";
      summaryTh: string;
      referredContactName?: string;
      referredContactTitle?: string;
      referredContactEmail?: string;
    }>({
      providerKey: "GOOGLE_GEMINI",
      modelId: "gemini-3.1-flash-lite",
      usageFeature: "radar_inbound_triage",
      secretKey: secrets.geminiApiKey,
      prompt,
      schema,
      temperature: 0.2,
      maxOutputTokens: 280,
      timeoutMs: 12_000,
    });

    const cleanReferredEmail = extractEmailAddress(res.data.referredContactEmail);
    return {
      intent: res.data.intent || "QUESTION_INFO",
      urgency: res.data.urgency || "MEDIUM",
      summaryTh: (res.data.summaryTh || "").trim().slice(0, 140),
      referredContactName: (res.data.referredContactName || "").trim() || null,
      referredContactTitle: (res.data.referredContactTitle || "").trim() || null,
      referredContactEmail: cleanReferredEmail,
      usedAi: true,
    };
  } catch {
    return DEFAULT_TRIAGE;
  }
}

/**
 * Saves a decision-maker email referred inside a customer's reply into ExportEntityContact
 * idempotently (safe under Postgres NULLS DISTINCT unique constraint).
 */
export async function upsertReferredContactFromReply(params: {
  entityId: string;
  myEmail: string;
  fullName: string | null;
  jobTitle: string | null;
  email: string | null;
}): Promise<boolean> {
  const emailNorm = extractEmailAddress(params.email);
  if (!emailNorm || emailNorm === params.myEmail.toLowerCase()) return false;

  const fullName = params.fullName?.trim() || null;
  const normalizedName = fullName
    ? fullName.toLowerCase().replace(/\s+/g, " ").trim()
    : null;

  try {
    await prisma.exportEntityContact.upsert({
      where: {
        entityId_emailNormalized: {
          entityId: params.entityId,
          emailNormalized: emailNorm,
        },
      },
      create: {
        entityId: params.entityId,
        contactType: "PERSON",
        fullName,
        normalizedName,
        jobTitle: params.jobTitle?.trim() || null,
        email: emailNorm,
        emailNormalized: emailNorm,
        emailStatus: "UNVERIFIED",
        sourceProvider: "AI_RESEARCH",
        confidence: 85,
        outreachStatus: "NEW",
      },
      update: {
        ...(fullName ? { fullName, normalizedName } : {}),
        ...(params.jobTitle?.trim() ? { jobTitle: params.jobTitle.trim() } : {}),
      },
    });
    return true;
  } catch {
    return false;
  }
}

async function resolveExportAlertRecipients(params: {
  trackingOwnerId?: string | null;
  connectedByUserId?: string | null;
}): Promise<string[]> {
  const ids = new Set<string>();
  if (params.trackingOwnerId) ids.add(params.trackingOwnerId);
  if (params.connectedByUserId) ids.add(params.connectedByUserId);

  if (ids.size > 0) {
    const valid = await prisma.user.findMany({
      where: { id: { in: Array.from(ids) } },
      select: { id: true },
    });
    if (valid.length > 0) {
      return valid.map((u) => u.id);
    }
  }

  const admins = await prisma.user.findMany({
    where: { role: "ADMIN" },
    select: { id: true },
    take: 5,
  });
  return admins.map((a) => a.id);
}

/**
 * Persists a Bell Notification (Neon authoritative) and triggers realtime delivery
 * on the existing `private-user-{userId}` channel (0 extra Pusher sockets).
 */
export async function notifyExportGmailReply(params: {
  entityId: string;
  companyName: string;
  fromEmail: string;
  gmailMessageId: string;
  snippet: string;
  triage: InboundReplyTriageResult;
  trackingOwnerId?: string | null;
  connectedByUserId?: string | null;
}): Promise<number> {
  const recipients = await resolveExportAlertRecipients({
    trackingOwnerId: params.trackingOwnerId,
    connectedByUserId: params.connectedByUserId,
  });
  if (recipients.length === 0) return 0;

  const prefix =
    params.triage.intent === "HOT_INTEREST"
      ? "🔥"
      : params.triage.intent === "REFERRED_CONTACT"
        ? "↪️"
        : params.triage.intent === "NOT_INTERESTED"
          ? "ℹ️"
          : "📩";
  const title = `${prefix} Email Reply: ${params.companyName}`;
  const detail = params.triage.summaryTh || params.snippet.slice(0, 120);
  const message = `${params.fromEmail} — ${detail}`.slice(0, 260);
  const referenceId = `export-plan:${params.entityId}:${params.gmailMessageId}`;

  let delivered = 0;
  for (const recipientId of recipients) {
    try {
      const existing = await prisma.notification.findFirst({
        where: {
          recipientId,
          type: "SYSTEM_ALERT",
          referenceId,
        },
        select: { id: true },
      });
      if (existing) continue;

      const created = await prisma.notification.create({
        data: {
          recipientId,
          senderId: null,
          type: "SYSTEM_ALERT",
          title,
          message,
          referenceId,
          status: "PENDING",
        },
        include: {
          sender: { select: { id: true, name: true, image: true, role: true } },
        },
      });
      await dispatchNotification(recipientId, created);
      delivered++;
    } catch {
      // Never block sync if a single notification insert/push fails
    }
  }
  return delivered;
}

/**
 * Daily Follow-Up Watchdog: alerts the export owner via Bell Notification when
 * a Sent Email card reaches or passes `nextFollowUpAt` without a customer reply.
 * Idempotent per entity within a 3-day window so notifications never spam.
 */
export async function runExportFollowUpDueWatchdog(
  connectedByUserId?: string | null
): Promise<{ dueChecked: number; followUpAlertsSent: number }> {
  const now = new Date();
  const threeDaysAgo = new Date(now.getTime() - 3 * 24 * 60 * 60 * 1000);
  const todayKey = now.toISOString().slice(0, 10);

  const dueEntities = await prisma.exportEntity.findMany({
    where: {
      status: "ACTIVE",
      trackingStage: "PITCH_SENT",
      hasUnreadReply: false,
      nextFollowUpAt: { lte: now },
    },
    select: {
      id: true,
      canonicalName: true,
      countryCode: true,
      trackingOwnerId: true,
      nextFollowUpAt: true,
    },
    orderBy: { nextFollowUpAt: "asc" },
    take: 25,
  });

  let followUpAlertsSent = 0;

  for (const entity of dueEntities) {
    const recipients = await resolveExportAlertRecipients({
      trackingOwnerId: entity.trackingOwnerId,
      connectedByUserId,
    });
    if (recipients.length === 0) continue;

    const refPrefix = `export-plan-followup:${entity.id}:`;
    const referenceId = `${refPrefix}${todayKey}`;

    for (const recipientId of recipients) {
      try {
        const recentAlert = await prisma.notification.findFirst({
          where: {
            recipientId,
            type: "SYSTEM_ALERT",
            referenceId: { startsWith: refPrefix },
            createdAt: { gte: threeDaysAgo },
          },
          select: { id: true },
        });
        if (recentAlert) continue;

        const created = await prisma.notification.create({
          data: {
            recipientId,
            senderId: null,
            type: "SYSTEM_ALERT",
            title: `⏰ Follow-up Due: ${entity.canonicalName}`,
            message: `ครบกำหนดติดตามผลอีเมล (${entity.countryCode}) แล้ว ยังไม่ได้รับการตอบกลับ — กดเปิดเพื่อส่ง Follow-up ในเธรดเดิม`,
            referenceId,
            status: "PENDING",
          },
          include: {
            sender: { select: { id: true, name: true, image: true, role: true } },
          },
        });
        await dispatchNotification(recipientId, created);
        followUpAlertsSent++;
      } catch {
        // Ignore single notification error
      }
    }
  }

  return { dueChecked: dueEntities.length, followUpAlertsSent };
}

/**
 * Fires a Bell Notification when the Inbound Lead Monitor discovers a qualified
 * B2B buyer lead from Webflow Contact Form or cold Inbound Gmail.
 */
export async function notifyNewInboundLead(params: {
  entityId: string;
  companyName: string;
  countryCode: string;
  sourceType: "WEBFLOW_FORM" | "INBOUND_GMAIL";
  fromEmail: string;
  gmailMessageId: string;
  reasonTh: string;
  aiScore: number;
  connectedByUserId?: string | null;
}): Promise<number> {
  const recipients = await resolveExportAlertRecipients({
    connectedByUserId: params.connectedByUserId,
  });
  if (recipients.length === 0) return 0;

  const badge = params.sourceType === "WEBFLOW_FORM" ? "Webflow Form" : "Inbound Gmail";
  const title = `🎯 New B2B Lead (${badge}): ${params.companyName} (${params.countryCode})`;
  const message = `[Score ${params.aiScore}] ${params.fromEmail} — ${params.reasonTh}`.slice(0, 260);
  const referenceId = `export-plan-lead:${params.entityId}:${params.gmailMessageId}`;

  let delivered = 0;
  for (const recipientId of recipients) {
    try {
      const existing = await prisma.notification.findFirst({
        where: { recipientId, type: "SYSTEM_ALERT", referenceId },
        select: { id: true },
      });
      if (existing) continue;

      const created = await prisma.notification.create({
        data: {
          recipientId,
          senderId: null,
          type: "SYSTEM_ALERT",
          title,
          message,
          referenceId,
          status: "PENDING",
        },
        include: {
          sender: { select: { id: true, name: true, image: true, role: true } },
        },
      });
      await dispatchNotification(recipientId, created);
      delivered++;
    } catch {
      // Ignore single notification error
    }
  }
  return delivered;
}
