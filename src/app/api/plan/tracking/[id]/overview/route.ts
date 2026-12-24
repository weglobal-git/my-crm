import { NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import { aiGateway } from "@/lib/ai/gateway";
import { requirePlanAdmin } from "@/lib/plan/auth";
import { getResolvedExportApiSecrets } from "@/lib/plan/config";
import { getCountryDisplayName } from "@/lib/plan/constants";
import { parseSbPartnerDossier } from "@/lib/plan/core/ai-auto-screen";
import { computeRequestHash } from "@/lib/plan/core/api-cache-lease";
import { formatCompactCurrency } from "@/lib/plan/core/financial-profile";
import {
  buildCompactTrackingOverviewPrompt,
  buildZeroTokenEmptyOverview,
  computeBangkokCalendarDaysDiff,
  computeTrackingOverviewFingerprint,
  TRACKING_AI_OVERVIEW_SCHEMA,
  TRACKING_AI_OVERVIEW_SYSTEM_INSTRUCTION,
  TRACKING_GMAIL_OVERVIEW_SYSTEM_INSTRUCTION,
  type TrackingAiOverviewDto,
  type TrackingOverviewContextInput,
  type TrackingOverviewScope,
  type TrackingOverviewSource,
} from "@/lib/plan/core/tracking-ai-overview";
import { fetchEntityGmailHistory } from "@/lib/plan/gmail-client";
import { doesCardNeedEmailReply } from "@/lib/plan/core/tracking-types";
import { buildCompactOverviewSignalLine } from "@/lib/plan/core/outreach-ai-instinct";
import {
  getEntityOutreachTrackingSummary,
  resolvePublicTrackingOrigin,
} from "@/lib/plan/outreach-tracking-server";

export const dynamic = "force-dynamic";

const CACHE_PROVIDER = "GEMINI_AI_OVERVIEW";
const CACHE_ENDPOINT = "tracking_ai_overview";
const CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

interface CachedOverviewPayload {
  fingerprint?: string;
  overview?: TrackingAiOverviewDto;
}

interface GeminiOverviewRaw {
  leadBeforeHighlight: string;
  highlightedPhrase: string;
  leadAfterHighlight: string;
  leadSources?: string[];
  sectionHeading: string;
  bullets?: Array<{ label: string; text: string; sources?: string[] }>;
  closingNote?: string | null;
  riskLevel?: "NONE" | "WARNING" | "CRITICAL";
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

/**
 * GET /api/plan/tracking/[id]/overview
 *
 * Ultra-low-token, Google-style AI Overview for a tracked export company:
 * - 1 minimal Prisma read (~15ms, zero Gmail API call)
 * - Fingerprint cache in ExportApiCacheEntry -> 0 tokens (~40ms) whenever unchanged
 * - Deterministic 0-token overview for empty brand-new cards
 * - Uses gemini-2.5-flash-lite (thinkingBudget: 0, <=450 output tokens, <=450 input tokens)
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    await requirePlanAdmin();
    const { id } = await context.params;
    const { searchParams } = new URL(request.url);
    const forceRefresh = searchParams.get("refresh") === "1";
    const scope: TrackingOverviewScope =
      searchParams.get("scope") === "gmail" ? "gmail" : "activity";

    const requestHash = computeRequestHash(
      scope === "gmail" ? { entityId: id, scope } : { entityId: id }
    );

    // Parallel: minimal entity read + cache entry check + human activity count + outreach signals
    const origin = resolvePublicTrackingOrigin(new URL(request.url).origin);
    const [entity, cachedRow, totalHumanActivitiesCount, trackingSummary] = await Promise.all([
      prisma.exportEntity.findUnique({
        where: { id },
        select: {
          id: true,
          canonicalName: true,
          countryCode: true,
          generalEmail: true,
          whatsappDigits: true,
          trackingStage: true,
          trackingGoal: true,
          hasUnreadReply: true,
          lastEmailSentAt: true,
          lastReplyAt: true,
          lastActivityAt: true,
          nextFollowUpAt: true,
          trackingNotes: true,
          baseFitScore: true,
          qualificationSummaryTh: true,
          auditedRevenueUsd: true,
          auditedRevenueLocal: true,
          revenueCurrency: true,
          revenueFiscalYear: true,
          paidUpCapitalLocal: true,
          paidUpCapitalCurrency: true,
          financialUpdatedAt: true,
          contacts: {
            where: { employmentStatus: "ACTIVE" },
            orderBy: [{ contactType: "asc" }, { confidence: "desc" }],
            take: 5,
            select: {
              fullName: true,
              jobTitle: true,
              contactType: true,
              email: true,
              emailStatus: true,
              whatsappDigits: true,
              linkedinUrl: true,
            },
          },
          trackingActivities: {
            where: {
              isDeleted: false,
              activityType: { notIn: ["STAGE_CHANGE", "SYSTEM"] },
            },
            orderBy: { createdAt: "desc" },
            take: 6,
            select: {
              id: true,
              activityType: true,
              createdAt: true,
              emailSubject: true,
              emailFrom: true,
              content: true,
            },
          },
          researchArtifacts: {
            where: { reviewStatus: "APPROVED" },
            orderBy: { createdAt: "desc" },
            take: 1,
            select: {
              id: true,
              summaryTh: true,
              structuredFindingsJson: true,
            },
          },
        },
      }),
      prisma.exportApiCacheEntry.findUnique({
        where: {
          provider_endpointKey_requestHash: {
            provider: CACHE_PROVIDER,
            endpointKey: CACHE_ENDPOINT,
            requestHash,
          },
        },
        select: { id: true, status: true, responseSummaryJson: true },
      }),
      prisma.exportEntityActivity.count({
        where: {
          entityId: id,
          isDeleted: false,
          activityType: { notIn: ["STAGE_CHANGE", "SYSTEM", "CATALOG_LINK"] },
        },
      }),
      getEntityOutreachTrackingSummary(id, origin).catch(() => null),
    ]);

    if (!entity) {
      return NextResponse.json({ error: "Company not found" }, { status: 404 });
    }

    const latestResearch = entity.researchArtifacts[0] ?? null;
    const dossier = latestResearch
      ? parseSbPartnerDossier(latestResearch.structuredFindingsJson)
      : null;

    let financialOneLiner: string | null = null;
    if (entity.auditedRevenueUsd !== null) {
      const revUsd = Number(entity.auditedRevenueUsd);
      if (Number.isFinite(revUsd) && revUsd > 0) {
        const fy = entity.revenueFiscalYear ? ` FY${entity.revenueFiscalYear}` : "";
        financialOneLiner = `Audited Revenue ${formatCompactCurrency(revUsd, "USD")}${fy}`;
      }
    } else if (entity.paidUpCapitalLocal !== null) {
      const cap = Number(entity.paidUpCapitalLocal);
      if (Number.isFinite(cap) && cap > 0) {
        financialOneLiner = `Paid-Up Capital ${formatCompactCurrency(cap, entity.paidUpCapitalCurrency || "USD")}`;
      }
    }

    const lastContactCandidates = [
      entity.lastEmailSentAt,
      entity.lastReplyAt,
      entity.lastActivityAt,
    ].filter((d): d is Date => Boolean(d));
    const latestContactDate =
      lastContactCandidates.length > 0
        ? new Date(Math.max(...lastContactCandidates.map((d) => d.getTime())))
        : null;
    const daysSinceLastContact = computeBangkokCalendarDaysDiff(latestContactDate);

    const realNeedsReply = doesCardNeedEmailReply({
      trackingStage: entity.trackingStage,
      hasUnreadReply: entity.hasUnreadReply,
      lastReplyAt: entity.lastReplyAt?.toISOString() ?? null,
      lastEmailSentAt: entity.lastEmailSentAt?.toISOString() ?? null,
    });

    let scopedActivities = entity.trackingActivities.map((a) => ({
      id: a.id,
      activityType: a.activityType,
      createdAtIso: a.createdAt.toISOString(),
      emailSubject: a.emailSubject,
      emailFrom: a.emailFrom,
      content: a.content,
    }));

    if (scope === "gmail") {
      const emailOnlyActivities = scopedActivities.filter(
        (a) =>
          a.activityType === "EMAIL_SENT" ||
          a.activityType === "EMAIL_REPLY" ||
          a.activityType === "EMAIL_BOUNCED" ||
          a.activityType === "CATALOG_VIEWED"
      );
      if (emailOnlyActivities.length > 0) {
        scopedActivities = emailOnlyActivities;
      } else {
        try {
          const gmailHistory = await fetchEntityGmailHistory(id);
          const humanMsgs = gmailHistory.messages
            .filter((m) => !m.isAutomatedNoise)
            .slice(-6)
            .reverse();
          scopedActivities = humanMsgs.map((m) => ({
            id: m.id,
            activityType: m.direction === "RECEIVED" ? "EMAIL_REPLY" : "EMAIL_SENT",
            createdAtIso: m.date,
            emailSubject: m.subject,
            emailFrom: m.from,
            content: m.bodyText.slice(0, 320) || m.snippet,
          }));
        } catch {
          scopedActivities = [];
        }
      }
    }

    const outreachSignalLine = buildCompactOverviewSignalLine({
      trackingGoal: entity.trackingGoal,
      trackingStage: entity.trackingStage,
      lastEmailSentAt: entity.lastEmailSentAt,
      lastReplyAt: entity.lastReplyAt,
      nextFollowUpAt: entity.nextFollowUpAt,
      generalEmail: entity.generalEmail,
      companyWhatsappDigits: entity.whatsappDigits,
      contacts: entity.contacts,
      bouncedEmails: trackingSummary?.bouncedEmails ?? [],
      catalog: trackingSummary?.catalog ?? null,
      emailOpens: trackingSummary?.emailOpens ?? null,
    });

    const ctxInput: TrackingOverviewContextInput = {
      entityId: entity.id,
      scope,
      companyName: entity.canonicalName,
      countryCode: entity.countryCode,
      countryName: getCountryDisplayName(entity.countryCode),
      trackingStage: entity.trackingStage,
      trackingGoal: entity.trackingGoal,
      hasUnreadReply: realNeedsReply,
      daysSinceLastContact,
      nextFollowUpIso: entity.nextFollowUpAt?.toISOString() ?? null,
      trackingNotes: scope === "gmail" ? null : entity.trackingNotes,
      baseFitScore: entity.baseFitScore,
      summarySnippet:
        scope === "gmail"
          ? null
          : dossier?.verdictReason ||
            entity.qualificationSummaryTh ||
            latestResearch?.summaryTh ||
            null,
      verdict: scope === "gmail" ? null : dossier?.verdict ?? null,
      financialOneLiner: scope === "gmail" ? null : financialOneLiner,
      contacts: entity.contacts,
      recentActivities: scopedActivities,
      totalHumanActivitiesCount:
        scope === "gmail" ? scopedActivities.length : totalHumanActivitiesCount,
      latestResearchId: scope === "gmail" ? null : latestResearch?.id ?? null,
      financialUpdatedIso:
        scope === "gmail" ? null : entity.financialUpdatedAt?.toISOString() ?? null,
      outreachSignalLine,
    };

    const fingerprint = computeTrackingOverviewFingerprint(ctxInput);

    // 1. Zero-Token Instant Cache Hit (~40ms, $0)
    if (!forceRefresh && cachedRow?.status === "SUCCESS" && cachedRow.responseSummaryJson) {
      const parsedCache = cachedRow.responseSummaryJson as CachedOverviewPayload;
      if (parsedCache.fingerprint === fingerprint && parsedCache.overview) {
        return NextResponse.json({
          overview: {
            ...parsedCache.overview,
            cacheHit: true,
            tokensUsed: 0,
          },
        });
      }
    }

    // 2. Zero-Token Deterministic Fallback for Empty Brand-New Cards or Empty Gmail
    if (scope === "gmail" && ctxInput.recentActivities.length === 0) {
      return NextResponse.json({
        overview: {
          scope: "gmail",
          leadBeforeHighlight: `${ctxInput.companyName}:`,
          highlightedPhrase: "ยังไม่มีประวัติอีเมล Gmail กับลูกค้ารายนี้",
          leadAfterHighlight: "",
          leadSources: ["EMAIL"],
          sectionHeading: "สรุปอีเมล Gmail",
          bullets: [],
          closingNote:
            "เมื่อมีอีเมลโต้ตอบเข้ามากับลูกค้า AI Overview จะสรุปประเด็นและคำถามค้างให้อัตโนมัติ",
          riskLevel: "NONE",
          generatedAt: new Date().toISOString(),
          cacheHit: false,
          tokensUsed: 0,
          modelUsed: "zero-token-local",
        } satisfies TrackingAiOverviewDto,
      });
    }

    if (
      ctxInput.recentActivities.length === 0 &&
      !ctxInput.summarySnippet &&
      !ctxInput.trackingNotes?.trim()
    ) {
      return NextResponse.json({
        overview: buildZeroTokenEmptyOverview(ctxInput),
      });
    }

    // 3. Minimal-Token Gemini 2.5 Flash-Lite Call (~0.5s, ~600 total tokens)
    const secrets = await getResolvedExportApiSecrets();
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

    const compactPrompt = buildCompactTrackingOverviewPrompt(ctxInput);
    const adapter = aiGateway.getAdapter("GOOGLE_GEMINI");
    const systemInstruction =
      scope === "gmail"
        ? TRACKING_GMAIL_OVERVIEW_SYSTEM_INSTRUCTION
        : TRACKING_AI_OVERVIEW_SYSTEM_INSTRUCTION;

    let modelUsed = "gemini-3.1-flash-lite";
    let aiRes;
    try {
      aiRes = await adapter.generateStructured<GeminiOverviewRaw>({
        providerKey: "GOOGLE_GEMINI",
        modelId: modelUsed,
        usageFeature: "radar_ai_overview",
        secretKey: geminiKey.trim(),
        systemInstruction,
        prompt: compactPrompt,
        schema: TRACKING_AI_OVERVIEW_SCHEMA,
        temperature: 0.15,
        maxOutputTokens: 450,
        timeoutMs: 12_000,
      });
    } catch {
      modelUsed = "gemini-2.5-flash";
      aiRes = await adapter.generateStructured<GeminiOverviewRaw>({
        providerKey: "GOOGLE_GEMINI",
        modelId: modelUsed,
        usageFeature: "radar_ai_overview",
        secretKey: geminiKey.trim(),
        systemInstruction,
        prompt: compactPrompt,
        schema: TRACKING_AI_OVERVIEW_SCHEMA,
        temperature: 0.15,
        maxOutputTokens: 450,
        timeoutMs: 16_000,
      });
    }

    const raw = aiRes.data;
    const overview: TrackingAiOverviewDto = {
      scope,
      leadBeforeHighlight: String(raw.leadBeforeHighlight || "").trim(),
      highlightedPhrase: String(raw.highlightedPhrase || "").trim(),
      leadAfterHighlight: String(raw.leadAfterHighlight || "").trim(),
      leadSources: scope === "gmail" ? ["EMAIL"] : normalizeSources(raw.leadSources),
      sectionHeading:
        String(raw.sectionHeading || "").trim() ||
        "ประเด็นสำคัญและคำแนะนำสำหรับทีมขาย",
      bullets: Array.isArray(raw.bullets)
        ? raw.bullets
            .filter((b) => b && b.label && b.text)
            .slice(0, 4)
            .map((b) => ({
              label: String(b.label).trim(),
              text: String(b.text).trim(),
              sources: scope === "gmail" ? ["EMAIL"] : normalizeSources(b.sources),
            }))
        : [],
      closingNote: raw.closingNote ? String(raw.closingNote).trim() : null,
      riskLevel:
        raw.riskLevel === "CRITICAL" || raw.riskLevel === "WARNING"
          ? raw.riskLevel
          : "NONE",
      generatedAt: new Date().toISOString(),
      cacheHit: false,
      tokensUsed: aiRes.usage.totalTokens || 0,
      modelUsed,
    };

    const now = new Date();
    const cachePayload: CachedOverviewPayload = { fingerprint, overview };
    await prisma.exportApiCacheEntry.upsert({
      where: {
        provider_endpointKey_requestHash: {
          provider: CACHE_PROVIDER,
          endpointKey: CACHE_ENDPOINT,
          requestHash,
        },
      },
      create: {
        provider: CACHE_PROVIDER,
        endpointKey: CACHE_ENDPOINT,
        requestHash,
        canonicalParamsJson: { entityId: id, scope },
        status: "SUCCESS",
        httpStatus: 200,
        recordsReturned: 1,
        responseSummaryJson: cachePayload as unknown as Prisma.InputJsonValue,
        fetchedAt: now,
        expiresAt: new Date(now.getTime() + CACHE_TTL_MS),
      },
      update: {
        status: "SUCCESS",
        httpStatus: 200,
        recordsReturned: 1,
        responseSummaryJson: cachePayload as unknown as Prisma.InputJsonValue,
        fetchedAt: now,
        expiresAt: new Date(now.getTime() + CACHE_TTL_MS),
      },
    });

    return NextResponse.json({ overview });
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : "Failed to load AI Overview";
    const status = msg.includes("Forbidden")
      ? 403
      : msg.includes("Unauthorized")
        ? 401
        : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}
