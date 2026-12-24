import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { aiGateway } from "@/lib/ai/gateway";
import { requirePlanAdmin } from "@/lib/plan/auth";
import { getResolvedExportApiSecrets } from "@/lib/plan/config";
import { getCountryConfig } from "@/lib/plan/constants";
import { parseSbPartnerDossier } from "@/lib/plan/core/ai-auto-screen";
import {
  ensureFullCompanySignature,
  formatEmailDraftParagraphs,
} from "@/lib/plan/core/gmail-helpers";
import { getPitchBlocks } from "@/lib/plan/core/pitch-blocks";
import {
  extractSenderDisplayName,
  shortenCompanyNameForProse,
} from "@/lib/plan/core/pitch-builder";
import {
  B2B_HUMANIZER_PROMPT_RULES,
  humanizeOutreachText,
} from "@/lib/plan/core/pitch-humanizer";
import {
  computeBangkokCalendarDaysDiff,
  formatBangkokDateAnchor,
  type TrackingOverviewSource,
} from "@/lib/plan/core/tracking-ai-overview";
import type { GmailHistoryMessageDto } from "@/lib/plan/core/tracking-types";
import { fetchExportLearningPromptBlock } from "@/lib/plan/export-ai-learning";
import { fetchEntityGmailHistory } from "@/lib/plan/gmail-client";
import {
  buildLiveOutreachSignalsBlock,
  ENTERPRISE_B2B_OUTREACH_INSTINCT_RULES,
  resolveExplicitlyRequestedDraftAction,
  shouldAutoProvisionCatalogLink,
} from "@/lib/plan/core/outreach-ai-instinct";
import {
  createOrReuseTrackedCatalogLink,
  getEntityOutreachTrackingSummary,
  resolvePublicTrackingOrigin,
} from "@/lib/plan/outreach-tracking-server";
import type { AiHighlightAnnotation } from "@/lib/ai-agent/types";
import {
  buildHighlightAnnotationsPromptBlock,
  sanitizeHighlightAnnotations,
} from "@/lib/ai-agent/highlight-annotations";

export const dynamic = "force-dynamic";

export type TrackingAdvisorActionType = "SEND_EMAIL_REPLY" | "LOG_ACTIVITY";

export interface TrackingAdvisorDraftAction {
  actionType: TrackingAdvisorActionType;
  draftText: string;
  draftTextTh?: string | null;
  emailTo?: string | null;
  emailSubject?: string | null;
}

export interface TrackingAdvisorAskResponse {
  replyText: string;
  sources: TrackingOverviewSource[];
  clarifyingQuestions: string[];
  suggestedNextAction: TrackingAdvisorActionType | null;
  draftAction: TrackingAdvisorDraftAction | null;
}

interface RawGeminiAskOutput {
  replyText: string;
  sources?: string[];
  clarifyingQuestions?: string[];
  suggestedNextAction?: "SEND_EMAIL_REPLY" | "LOG_ACTIVITY" | null;
  draftAction?: {
    actionType: "SEND_EMAIL_REPLY" | "LOG_ACTIVITY";
    draftText: string;
    draftTextTh?: string | null;
    emailTo?: string | null;
    emailSubject?: string | null;
  } | null;
}

function normalizeSources(raw?: string[]): TrackingOverviewSource[] {
  const valid = new Set<TrackingOverviewSource>([
    "EMAIL",
    "ACTIVITY",
    "INTEL",
    "FINANCE",
  ]);
  if (!Array.isArray(raw)) return [];
  return Array.from(
    new Set(
      raw
        .map((s) => String(s || "").toUpperCase() as TrackingOverviewSource)
        .filter((s) => valid.has(s))
    )
  ).slice(0, 3);
}

const TRACKING_ADVISOR_ASK_SCHEMA = {
  type: "OBJECT",
  properties: {
    replyText: { type: "STRING" },
    sources: {
      type: "ARRAY",
      items: {
        type: "STRING",
        enum: ["EMAIL", "ACTIVITY", "INTEL", "FINANCE"],
      },
    },
    clarifyingQuestions: {
      type: "ARRAY",
      items: { type: "STRING" },
    },
    suggestedNextAction: {
      type: "STRING",
      enum: ["SEND_EMAIL_REPLY", "LOG_ACTIVITY"],
      nullable: true,
    },
    draftAction: {
      type: "OBJECT",
      nullable: true,
      properties: {
        actionType: {
          type: "STRING",
          enum: ["SEND_EMAIL_REPLY", "LOG_ACTIVITY"],
        },
        draftText: { type: "STRING" },
        draftTextTh: { type: "STRING", nullable: true },
        emailTo: { type: "STRING", nullable: true },
        emailSubject: { type: "STRING", nullable: true },
      },
      required: ["actionType", "draftText"],
    },
  },
  required: ["replyText", "sources"],
};

/**
 * POST /api/plan/tracking/[id]/ask
 *
 * Shared AI Mode advisor endpoint for /radar (Activity + Gmail History tabs).
 * Mirrors /pipeline's askDealAiAdvisor UX: conversational drill-down + editable
 * 1-click Gmail Reply Draft (with EN/TH preview & company signature) or Activity Log Draft.
 */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requirePlanAdmin();
    const { id: entityId } = await context.params;
    const body = (await request.json().catch(() => ({}))) as {
      question?: string;
      scope?: "activity" | "gmail";
      history?: Array<{ role: "user" | "assistant"; text: string }>;
      requestedActionType?: TrackingAdvisorActionType;
      annotations?: AiHighlightAnnotation[];
      threadMessages?: GmailHistoryMessageDto[];
      emailContext?: {
        to?: string;
        subject?: string;
      };
    };

    const question = typeof body.question === "string" ? body.question.trim() : "";
    const cleanAnnotations = sanitizeHighlightAnnotations(body.annotations);
    if (!question && cleanAnnotations.length === 0) {
      return NextResponse.json({ error: "Question is required" }, { status: 400 });
    }
    const effectiveQuestion =
      question ||
      cleanAnnotations.map((a) => `${a.exact} ${a.comment}`).join(" ").trim();

    const trackingOrigin = resolvePublicTrackingOrigin(request.nextUrl.origin);
    const [entity, latestArtifact, pitchBlocksState, secrets, initialTrackingSummary] =
      await Promise.all([
        prisma.exportEntity.findUnique({
          where: { id: entityId },
          select: {
            id: true,
            canonicalName: true,
            countryCode: true,
            generalEmail: true,
            whatsappDigits: true,
            trackingStage: true,
            trackingGoal: true,
            trackingNotes: true,
            lastEmailSentAt: true,
            lastReplyAt: true,
            lastActivityAt: true,
            nextFollowUpAt: true,
            carriedBrandsJson: true,
            qualificationSummaryTh: true,
            contacts: {
              where: { employmentStatus: { not: "DEPARTED" } },
              orderBy: [{ contactType: "asc" }, { confidence: "desc" }],
              select: {
                fullName: true,
                jobTitle: true,
                contactType: true,
                email: true,
                emailStatus: true,
                whatsappDigits: true,
                linkedinUrl: true,
              },
              take: 8,
            },
            trackingActivities: {
              where: {
                isDeleted: false,
                activityType: { notIn: ["STAGE_CHANGE", "SYSTEM", "CATALOG_LINK"] },
              },
              orderBy: { createdAt: "desc" },
              take: 10,
              select: {
                activityType: true,
                createdAt: true,
                emailSubject: true,
                emailFrom: true,
                emailTo: true,
                content: true,
              },
            },
          },
        }),
        prisma.exportResearchArtifact.findFirst({
          where: { entityId, reviewStatus: "APPROVED" },
          orderBy: { createdAt: "desc" },
          select: { summaryTh: true, structuredFindingsJson: true },
        }),
        getPitchBlocks(prisma),
        getResolvedExportApiSecrets(),
        getEntityOutreachTrackingSummary(entityId, trackingOrigin).catch(() => null),
      ]);

    if (!entity) {
      return NextResponse.json({ error: "Company not found" }, { status: 404 });
    }

    const geminiKey =
      secrets.geminiApiKey ||
      process.env.GOOGLE_GEMINI_API_KEY ||
      process.env.GEMINI_API_KEY ||
      "";
    if (!geminiKey.trim()) {
      return NextResponse.json(
        { error: "GOOGLE_GEMINI_API_KEY is not configured." },
        { status: 400 }
      );
    }

    const learningBlock = await fetchExportLearningPromptBlock({
      countryCode: entity.countryCode,
      aiCategory:
        entity.trackingGoal === "SERVICE_PARTNER"
          ? "PARTNER_SERVICE"
          : "B2B_BUYER_LEAD",
    }).catch(() => "");

    const activeScope: "activity" | "gmail" = body.scope === "gmail" ? "gmail" : "activity";
    let threadMessages: GmailHistoryMessageDto[] = Array.isArray(body.threadMessages)
      ? body.threadMessages
      : [];
    const explicitlyMentionsEmail =
      body.requestedActionType === "SEND_EMAIL_REPLY" ||
      /email|gmail|mail|อีเมล|เมล/i.test(effectiveQuestion);
    // Strict channel isolation: load full Gmail transcripts for Gmail tab (or when explicitly asked in Activity).
    // Activity tab still receives server-verified timeline dates (lastEmailSentAt/lastReplyAt) without mixing transcripts.
    if (threadMessages.length === 0 && (activeScope === "gmail" || explicitlyMentionsEmail)) {
      try {
        const fetched = await Promise.race([
          fetchEntityGmailHistory(entityId).then((res) => res.messages),
          new Promise<GmailHistoryMessageDto[]>((resolve) =>
            setTimeout(() => resolve([]), 2500)
          ),
        ]);
        threadMessages = fetched;
      } catch {
        threadMessages = [];
      }
    }

    const cfg = getCountryConfig(entity.countryCode);
    const shortCompany = shortenCompanyNameForProse(entity.canonicalName);
    const senderName = extractSenderDisplayName(pitchBlocksState.blocks);
    const signatureBlock = pitchBlocksState.blocks.find((b) => b.category === "SIGNATURE");
    const signatureEn =
      signatureBlock?.body ||
      `Best regards,\n${senderName}\nOverseas Sales Manager\nSB Interlab Co., Ltd. | Thailand\nwww.carebeau-enjoy.com`;
    const signatureTh =
      signatureBlock?.bodyTh ||
      `ขอแสดงความนับถือ\n${senderName}\nOverseas Sales Manager\nSB Interlab Co., Ltd. | Thailand\nwww.carebeau-enjoy.com`;

    const dossier = parseSbPartnerDossier(latestArtifact?.structuredFindingsJson);
    const now = new Date();
    const { todayIso, todayThaiDisplay } = formatBangkokDateAnchor(now);
    const humanMessages = threadMessages.filter((m) => !m.isAutomatedNoise);
    const recentThread = (humanMessages.length > 0 ? humanMessages : threadMessages).slice(-8);
    const lastMsg = recentThread[recentThread.length - 1] ?? null;
    const lastSentMsg = [...recentThread].reverse().find((m) => m.direction === "SENT") ?? null;
    const lastReceivedMsg =
      [...recentThread].reverse().find((m) => m.direction === "RECEIVED") ?? null;

    const latestOutboundDate = lastSentMsg?.date ?? entity.lastEmailSentAt ?? null;
    const latestInboundDate = lastReceivedMsg?.date ?? entity.lastReplyAt ?? null;
    const latestEmailDate = lastMsg?.date ?? latestOutboundDate ?? latestInboundDate ?? null;
    const daysSinceLastOutbound = computeBangkokCalendarDaysDiff(latestOutboundDate, now);
    const daysSinceLastInbound = computeBangkokCalendarDaysDiff(latestInboundDate, now);
    const daysSinceLastEmail = computeBangkokCalendarDaysDiff(latestEmailDate, now);
    const daysSinceLastActivity = computeBangkokCalendarDaysDiff(entity.lastActivityAt, now);

    const timelineMetricsBlock = [
      `CURRENT DATE & EXACT TIMELINE (SERVER-VERIFIED Asia/Bangkok):`,
      `- Today: ${todayThaiDisplay}`,
      `- Last email in thread: ${
        latestEmailDate
          ? `${new Date(latestEmailDate).toISOString().slice(0, 10)} (ผ่านมาแล้ว ${daysSinceLastEmail} วันปฏิทิน)`
          : "none"
      }`,
      `- Last outbound email sent by us: ${
        latestOutboundDate
          ? `${new Date(latestOutboundDate).toISOString().slice(0, 10)} (ผ่านมาแล้ว ${daysSinceLastOutbound} วันปฏิทิน)`
          : "none"
      }`,
      `- Last customer reply: ${
        latestInboundDate
          ? `${new Date(latestInboundDate).toISOString().slice(0, 10)} (ผ่านมาแล้ว ${daysSinceLastInbound} วันปฏิทิน)`
          : "none"
      }`,
      `- Last CRM activity: ${
        entity.lastActivityAt
          ? `${entity.lastActivityAt.toISOString().slice(0, 10)} (ผ่านมาแล้ว ${daysSinceLastActivity} วันปฏิทิน)`
          : "none"
      }`,
      `- Next follow-up scheduled: ${entity.nextFollowUpAt ? entity.nextFollowUpAt.toISOString().slice(0, 10) : "none"}`,
    ].join("\n");

    let catalogSummary = initialTrackingSummary?.catalog ?? null;
    if (
      !catalogSummary &&
      shouldAutoProvisionCatalogLink(effectiveQuestion, entity.trackingGoal)
    ) {
      try {
        const created = await createOrReuseTrackedCatalogLink({
          entityId,
          userId: actor.userId,
          origin: trackingOrigin,
        });
        catalogSummary = {
          catalogId: created.catalogId,
          url: created.url,
          viewCount: created.payload.viewCount,
          uniqueSessions: created.payload.uniqueSessions,
          lastViewedAt: created.payload.lastViewedAt,
          totalDurationSec: 0,
          clickedItems: [],
        };
      } catch {
        // Non-fatal if catalog link generation fails
      }
    }

    const outreachSignalsBlock = buildLiveOutreachSignalsBlock({
      trackingGoal: entity.trackingGoal,
      trackingStage: entity.trackingStage,
      messages: recentThread,
      lastEmailSentAt: entity.lastEmailSentAt,
      lastReplyAt: entity.lastReplyAt,
      nextFollowUpAt: entity.nextFollowUpAt,
      generalEmail: entity.generalEmail,
      companyWhatsappDigits: entity.whatsappDigits,
      contacts: entity.contacts,
      bouncedEmails: initialTrackingSummary?.bouncedEmails ?? [],
      catalog: catalogSummary,
      emailOpens: initialTrackingSummary?.emailOpens ?? null,
      nowMs: now.getTime(),
    });

    const fallbackRecipient =
      body.emailContext?.to?.trim() ||
      entity.contacts.find((c) => c.email?.trim() && c.emailStatus !== "BOUNCED")?.email?.trim() ||
      entity.generalEmail?.trim() ||
      "";
    const lastSubject =
      body.emailContext?.subject?.trim() ||
      lastMsg?.subject ||
      `Carebeau x ${shortCompany}`;
    const defaultReSubject = /^re:/i.test(lastSubject)
      ? lastSubject
      : lastMsg
        ? `Re: ${lastSubject}`
        : lastSubject;

    const threadTranscript =
      recentThread.length > 0
        ? recentThread
            .map((m, idx) => {
              const role =
                m.direction === "SENT" ? "US (SB Interlab)" : `CUSTOMER (${shortCompany})`;
              return [
                `--- Email ${idx + 1} [${role}] | Date: ${m.date} | Subject: ${m.subject} ---`,
                `From: ${m.from} -> To: ${m.to}`,
                m.bodyText.slice(0, 1200),
              ].join("\n");
            })
            .join("\n\n")
        : "No Gmail messages yet.";

    const activityLines =
      entity.trackingActivities.length > 0
        ? entity.trackingActivities
            .slice(0, 8)
            .map((a) => {
              const route =
                a.emailFrom || a.emailTo
                  ? ` (${a.emailFrom || "?"} -> ${a.emailTo || "?"})`
                  : "";
              return `- ${a.createdAt.toISOString().slice(0, 10)} [${a.activityType}]${route}${a.emailSubject ? ` "${a.emailSubject}"` : ""}: ${a.content.slice(0, 260)}`;
            })
            .join("\n")
        : "No recorded activities yet.";

    const historyLines = Array.isArray(body.history)
      ? body.history
          .slice(-8)
          .map(
            (h) =>
              `${h.role === "user" ? "SALES_USER" : "AI_ADVISOR"}: ${String(h.text || "").slice(0, 900)}`
          )
          .join("\n\n")
      : "";

    const allowedDraftActionType = resolveExplicitlyRequestedDraftAction({
      question: effectiveQuestion,
      requestedActionType: body.requestedActionType ?? null,
    });

    const systemInstruction = [
      `You are "SB Interlab Export AI Mode" advising ${senderName} (Overseas Sales Manager at SB Interlab Co., Ltd., Thailand — direct manufacturer of Carebeau skincare/hair care, 40+ years, 300+ SKUs, 40+ countries, ASEAN ATIGA Form D, ISO 22716 GMP, CICOT Halal).`,
      `1. Respond to the sales user in crisp, practical Thai (replyText) using short paragraphs, headings (###), bullet points, or Markdown tables (| ... |) with **bold** highlights, grounded 100% in the real Gmail / Activity / Intel facts below. Never invent prices, certifications, or promises not supported by context.`,
      `1b. STRICT TIME & IDENTITY ACCURACY: Today is ${todayIso} (${todayThaiDisplay}). ALWAYS use the SERVER-VERIFIED CURRENT DATE & EXACT TIMELINE numbers below. NEVER guess or swap who sent/received an email from the Contacts list — ONLY name a person (e.g. Mouad, Cindy) if that exact name or email appears in the message From/To/body; otherwise refer to the company name or exact email address.`,
      `2. Respect the team's trackingGoal (e.g. OBM_DISTRIBUTOR, OEM_ODM, SERVICE_PARTNER, RETAIL_MARKETPLACE) — never tell the team to abandon a live conversation.`,
      `3. ${
        allowedDraftActionType === "SEND_EMAIL_REPLY"
          ? `DRAFT REQUESTED: The user asked for an email draft. Return draftAction.actionType = "SEND_EMAIL_REPLY".`
          : allowedDraftActionType === "LOG_ACTIVITY"
            ? `LOG REQUESTED: The user asked to log an activity update. Return draftAction.actionType = "LOG_ACTIVITY".`
            : `NO DRAFT REQUESTED (ADVISORY ONLY): The user is asking for advice/analysis, NOT asking to post a log or draft yet. You MUST set draftAction=null and MUST NOT tell the user to click "บันทึกกิจกรรม" or "Approve & Post". Instead, set suggestedNextAction="SEND_EMAIL_REPLY" when an email follow-up is the best next move, and invite them to click the draft button or reply "ร่างเมลเลย".`
      }`,
      `4. When returning draftAction.actionType = "SEND_EMAIL_REPLY":`,
      `   - Put the exact English Gmail body in draftText (35-75 words for cold intro, 3-line referral, or follow-up bumps; 50-120 words for detailed active replies; plain warm human B2B email, ONE clear low-friction CTA, NO signature at the bottom because we append it verbatim).`,
      `   - ALWAYS format draftText and draftTextTh with clean blank-line paragraph breaks: greeting line (e.g. "Hi Name,"), blank line, 1-2 short readable body paragraphs separated by blank lines (never one unbroken wall of text).`,
      `   - Put a natural Thai translation of that email body in draftTextTh (NO signature).`,
      `   - Put recipient email in emailTo (default "${fallbackRecipient}") and subject in emailSubject (default "${defaultReSubject}").`,
      `5. When returning draftAction.actionType = "LOG_ACTIVITY":`,
      `   - Put a concise 1-3 sentence Thai CRM activity update summarizing real facts in draftText.`,
      `6. If the user is only asking a question without requesting a draft, set draftAction=null and optionally set suggestedNextAction to "SEND_EMAIL_REPLY" or "LOG_ACTIVITY" if helpful.`,
      ENTERPRISE_B2B_OUTREACH_INSTINCT_RULES,
      B2B_HUMANIZER_PROMPT_RULES,
    ].join("\n");

    const scopeIsolationRule =
      activeScope === "gmail"
        ? `STRICT CHANNEL SCOPE = GMAIL: Focus strictly on the Gmail conversation below. If there are no Gmail messages yet, state that directly instead of summarizing Activity logs.`
        : `STRICT CHANNEL SCOPE = ACTIVITY: Focus strictly on CRM Activity logs, tracking notes, company intel, and timeline dates below. Do not mix in Gmail thread content unless the user explicitly asks about email.`;

    const prompt = [
      timelineMetricsBlock,
      ``,
      outreachSignalsBlock,
      ``,
      scopeIsolationRule,
      ``,
      `COMPANY CONTEXT:`,
      `- Company: ${entity.canonicalName} (call them "${shortCompany}" in prose) | Market: ${cfg.name} (${entity.countryCode})`,
      `- Stage: ${entity.trackingStage || "PITCH_SENT"} | Goal: ${entity.trackingGoal || "OBM_DISTRIBUTOR"}`,
      `- Contacts: ${entity.contacts.map((c) => `${c.fullName || ""} (${c.jobTitle || c.contactType || ""}, ${c.email || ""}${c.emailStatus === "BOUNCED" ? " [BOUNCED]" : ""}${c.whatsappDigits ? `, WA:+${c.whatsappDigits}` : ""}${c.linkedinUrl ? `, LI:${c.linkedinUrl}` : ""})`).join(" ; ") || "N/A"}`,
      `- Known Brands: ${Array.isArray(entity.carriedBrandsJson) ? (entity.carriedBrandsJson as string[]).join(", ") : "N/A"}`,
      `- Tracking Notes: ${entity.trackingNotes || "N/A"}`,
      `- Research Summary: ${latestArtifact?.summaryTh || entity.qualificationSummaryTh || "N/A"}`,
      ...(dossier
        ? [
            `- Partner Verdict: ${dossier.verdict} | Conflict (${dossier.conflictRisk}): ${dossier.conflictNotes}`,
            `- Recommended Hero SKUs: ${dossier.recommendedHeroSkus.join(", ")}`,
            `- Entry Angle: ${dossier.pitchAngle}`,
          ]
        : []),
      ...(activeScope === "activity" || !recentThread.length
        ? [``, `RECENT ACTIVITY LOGS (newest first):`, activityLines]
        : []),
      ...(activeScope === "gmail" || explicitlyMentionsEmail
        ? [``, `GMAIL CONVERSATION (chronological, oldest to newest):`, threadTranscript]
        : []),
      ...(learningBlock ? ["", learningBlock] : []),
      ...(historyLines ? ["", "CONVERSATION SO FAR:", historyLines] : []),
      ``,
      `ACTIVE TAB SCOPE: ${activeScope}`,
      ...(body.requestedActionType
        ? [`REQUESTED ACTION TYPE: ${body.requestedActionType} (MUST return a ready-to-edit draftAction of this type)`]
        : []),
      ...(cleanAnnotations.length > 0
        ? [buildHighlightAnnotationsPromptBlock(cleanAnnotations, question)]
        : [`USER MESSAGE: ${question}`]),
    ].join("\n");

    const adapter = aiGateway.getAdapter("GOOGLE_GEMINI");
    let aiRes;
    try {
      aiRes = await adapter.generateStructured<RawGeminiAskOutput>({
        providerKey: "GOOGLE_GEMINI",
        modelId: "gemini-2.5-flash",
        usageFeature: "radar_ai_mode",
        secretKey: geminiKey.trim(),
        systemInstruction,
        prompt,
        schema: TRACKING_ADVISOR_ASK_SCHEMA,
        temperature: 0.45,
        maxOutputTokens: 1600,
        timeoutMs: 25_000,
      });
    } catch {
      aiRes = await adapter.generateStructured<RawGeminiAskOutput>({
        providerKey: "GOOGLE_GEMINI",
        modelId: "gemini-3.1-flash-lite",
        usageFeature: "radar_ai_mode",
        secretKey: geminiKey.trim(),
        systemInstruction,
        prompt,
        schema: TRACKING_ADVISOR_ASK_SCHEMA,
        temperature: 0.45,
        maxOutputTokens: 1600,
        timeoutMs: 20_000,
      });
    }

    const raw = aiRes.data;
    let normalizedDraft: TrackingAdvisorDraftAction | null = null;

    if (allowedDraftActionType && raw.draftAction && raw.draftAction.draftText?.trim()) {
      const actionType: TrackingAdvisorActionType = allowedDraftActionType;

      if (actionType === "SEND_EMAIL_REPLY") {
        const cleanEn = formatEmailDraftParagraphs(
          humanizeOutreachText(raw.draftAction.draftText)
        );
        const finalEn = ensureFullCompanySignature(cleanEn, signatureEn, "EN");
        const cleanTh = raw.draftAction.draftTextTh?.trim()
          ? formatEmailDraftParagraphs(raw.draftAction.draftTextTh)
          : "";
        const finalTh = cleanTh
          ? ensureFullCompanySignature(cleanTh, signatureTh, "TH")
          : null;

        normalizedDraft = {
          actionType: "SEND_EMAIL_REPLY",
          draftText: finalEn,
          draftTextTh: finalTh,
          emailTo: (raw.draftAction.emailTo || fallbackRecipient).trim() || null,
          emailSubject: humanizeOutreachText(
            raw.draftAction.emailSubject || defaultReSubject
          )
            .replace(/\s+/g, " ")
            .trim(),
        };
      } else {
        normalizedDraft = {
          actionType: "LOG_ACTIVITY",
          draftText: raw.draftAction.draftText.trim(),
          draftTextTh: null,
          emailTo: null,
          emailSubject: null,
        };
      }
    }

    const responsePayload: TrackingAdvisorAskResponse = {
      replyText: String(raw.replyText || "").trim(),
      sources: normalizeSources(raw.sources),
      clarifyingQuestions: Array.isArray(raw.clarifyingQuestions)
        ? raw.clarifyingQuestions.map((q) => String(q).trim()).filter(Boolean).slice(0, 3)
        : [],
      suggestedNextAction:
        raw.suggestedNextAction === "SEND_EMAIL_REPLY" ||
        raw.suggestedNextAction === "LOG_ACTIVITY"
          ? raw.suggestedNextAction
          : null,
      draftAction: normalizedDraft,
    };

    return NextResponse.json({ success: true, data: responsePayload });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to run AI Mode";
    const status = msg.includes("Forbidden")
      ? 403
      : msg.includes("Unauthorized")
        ? 401
        : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}
