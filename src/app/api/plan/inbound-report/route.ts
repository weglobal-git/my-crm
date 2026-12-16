import { NextResponse } from "next/server";
import { z } from "zod";
import prisma from "@/lib/prisma";
import { requirePlanAdmin } from "@/lib/plan/auth";
import {
  executeTargetedRecheck,
  getExportInboxSyncState,
  pauseHistoricalBackfill,
  previewTargetedRecheck,
  runHistoricalBackfillChunk,
  startOrResumeHistoricalBackfill,
} from "@/lib/plan/inbound-backfill-engine";
import {
  promoteInboundEmailLogToLeads,
  runInboundGmailLeadScan,
  saveInboundEmailLogToFuturePool,
} from "@/lib/plan/inbound-lead-scanner";
import { refreshInboundReplyStatuses } from "@/lib/plan/inbound-reply-service";

export const dynamic = "force-dynamic";

const PostActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("SCAN_NOW"),
    lookbackDays: z.number().int().min(1).max(30).optional(),
    maxAiPerRun: z.number().int().min(1).max(20).optional(),
  }),
  z.object({
    action: z.literal("FEEDBACK"),
    logId: z.string().min(1),
    feedback: z.enum([
      "ACCURATE",
      "FALSE_POSITIVE",
      "FALSE_NEGATIVE",
      "WRONG_CATEGORY",
    ]),
    correctCategory: z
      .enum([
        "B2B_BUYER_LEAD",
        "PARTNER_SERVICE",
        "RETAIL_SMALL_ORDER",
        "OPERATIONAL_EXISTING",
        "SPAM_VENDOR",
        "SKIPPED_PREFILTER",
      ])
      .optional()
      .nullable(),
    note: z.string().trim().max(300).optional().nullable(),
  }),
  z.object({
    action: z.literal("PROMOTE_TO_LEADS"),
    logId: z.string().min(1),
  }),
  z.object({
    action: z.literal("SAVE_FUTURE_POOL"),
    logId: z.string().min(1),
  }),
  z.object({
    action: z.literal("BACKFILL_START"),
    months: z.number().int().min(1).max(120).optional(),
    reset: z.boolean().optional(),
  }),
  z.object({
    action: z.literal("BACKFILL_PAUSE"),
  }),
  z.object({
    action: z.literal("BACKFILL_RUN_CHUNK"),
  }),
  z.object({
    action: z.literal("RECHECK_REFRESH_REPLIES"),
  }),
  z.object({
    action: z.literal("RECHECK_PREVIEW"),
    slice: z.enum([
      "RETRY_DEFERRED",
      "SPAM_CORP_ONLY",
      "OLDER_VERSION",
      "LAST_30D_NON_LEAD",
    ]),
  }),
  z.object({
    action: z.literal("RECHECK_EXECUTE"),
    slice: z.enum([
      "RETRY_DEFERRED",
      "SPAM_CORP_ONLY",
      "OLDER_VERSION",
      "LAST_30D_NON_LEAD",
    ]),
  }),
]);

/**
 * GET /api/plan/inbound-report
 * Returns aggregated token efficiency, 0-token pre-filter savings, human-verified accuracy,
 * scan run history, and screened email audit logs for the Inbound AI Lead Watchdog.
 */
export async function GET() {
  try {
    await requirePlanAdmin();

    const [runAgg, runs, logs, feedbackCounts, syncState] = await Promise.all([
      prisma.exportInboundScanRun.aggregate({
        _count: { id: true },
        _sum: {
          emailsScanned: true,
          skippedZeroToken: true,
          aiAnalyzedCount: true,
          leadsCreated: true,
          retailFiltered: true,
          partnersFound: true,
          spamIgnored: true,
          inputTokens: true,
          outputTokens: true,
          totalTokens: true,
          estimatedCostUsd: true,
        },
      }),
      prisma.exportInboundScanRun.findMany({
        orderBy: { createdAt: "desc" },
        take: 25,
      }),
      prisma.exportInboundEmailLog.findMany({
        orderBy: [{ emailDate: "desc" }, { createdAt: "desc" }],
        take: 100,
      }),
      prisma.exportInboundEmailLog.groupBy({
        by: ["humanFeedback"],
        where: { humanFeedback: { not: null } },
        _count: { id: true },
      }),
      getExportInboxSyncState(),
    ]);

    const totalEmailsScanned = runAgg._sum.emailsScanned ?? 0;
    const totalSkippedZeroToken = runAgg._sum.skippedZeroToken ?? 0;
    const totalAiAnalyzed = runAgg._sum.aiAnalyzedCount ?? 0;
    const totalTokens = runAgg._sum.totalTokens ?? 0;
    const estimatedCostUsd = Number(runAgg._sum.estimatedCostUsd ?? 0);

    let accurateCount = 0;
    let inaccurateCount = 0;
    for (const row of feedbackCounts) {
      if (row.humanFeedback === "ACCURATE") {
        accurateCount += row._count.id;
      } else if (row.humanFeedback) {
        inaccurateCount += row._count.id;
      }
    }
    const reviewedCount = accurateCount + inaccurateCount;

    return NextResponse.json({
      syncState,
      summary: {
        totalRuns: runAgg._count.id,
        totalEmailsScanned,
        totalSkippedZeroToken,
        preFilterSavePct:
          totalEmailsScanned > 0
            ? Math.round((totalSkippedZeroToken / totalEmailsScanned) * 100)
            : 0,
        totalAiAnalyzed,
        totalInputTokens: runAgg._sum.inputTokens ?? 0,
        totalOutputTokens: runAgg._sum.outputTokens ?? 0,
        totalTokens,
        avgTokensPerAiEmail:
          totalAiAnalyzed > 0 ? Math.round(totalTokens / totalAiAnalyzed) : 0,
        estimatedCostUsd,
        leadsCreated: runAgg._sum.leadsCreated ?? 0,
        retailFiltered: runAgg._sum.retailFiltered ?? 0,
        partnersFound: runAgg._sum.partnersFound ?? 0,
        spamIgnored: runAgg._sum.spamIgnored ?? 0,
        reviewedCount,
        accurateCount,
        inaccurateCount,
        accuracyPct:
          reviewedCount > 0
            ? Math.round((accurateCount / reviewedCount) * 100)
            : null,
      },
      runs: runs.map((r) => ({
        id: r.id,
        trigger: r.trigger,
        emailsScanned: r.emailsScanned,
        skippedZeroToken: r.skippedZeroToken,
        aiAnalyzedCount: r.aiAnalyzedCount,
        leadsCreated: r.leadsCreated,
        retailFiltered: r.retailFiltered,
        partnersFound: r.partnersFound,
        spamIgnored: r.spamIgnored,
        inputTokens: r.inputTokens,
        outputTokens: r.outputTokens,
        totalTokens: r.totalTokens,
        estimatedCostUsd: Number(r.estimatedCostUsd),
        latencyMs: r.latencyMs,
        notes: r.notes,
        createdAt: r.createdAt.toISOString(),
      })),
      logs: logs.map((l) => ({
        id: l.id,
        runId: l.runId,
        gmailMessageId: l.gmailMessageId,
        gmailThreadId: l.gmailThreadId,
        sourceType: l.sourceType,
        fromEmail: l.fromEmail,
        senderName: l.senderName,
        companyName: l.companyName,
        countryCode: l.countryCode,
        phone: l.phone,
        topic: l.topic,
        subject: l.subject,
        snippet: l.snippet,
        aiCategory: l.aiCategory,
        aiScore: l.aiScore,
        aiReasonTh: l.aiReasonTh,
        tokensUsed: l.tokensUsed,
        modelUsed: l.modelUsed,
        linkedEntityId: l.linkedEntityId,
        crmCompanyId: l.crmCompanyId,
        replyStatus: l.replyStatus,
        repliedAt: l.repliedAt ? l.repliedAt.toISOString() : null,
        isHumanLocked: l.isHumanLocked,
        isBackfill: l.isBackfill,
        humanFeedback: l.humanFeedback,
        humanCorrectCategory: l.humanCorrectCategory,
        humanNote: l.humanNote,
        reviewedAt: l.reviewedAt ? l.reviewedAt.toISOString() : null,
        emailDate: l.emailDate ? l.emailDate.toISOString() : l.createdAt.toISOString(),
        createdAt: l.createdAt.toISOString(),
      })),
    });
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : "Failed to load inbound screening report";
    const status = msg.includes("Forbidden")
      ? 403
      : msg.includes("Unauthorized")
        ? 401
        : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}

/**
 * POST /api/plan/inbound-report
 * Supports manual scan trigger, human accuracy feedback tagging,
 * 1-click promote to Leads board, and 1-click save to CRM Future Pool (OFF).
 */
export async function POST(request: Request) {
  try {
    const actor = await requirePlanAdmin();
    const raw = await request.json().catch(() => null);
    const parsed = PostActionSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid request body" },
        { status: 400 }
      );
    }

    const body = parsed.data;

    if (body.action === "SCAN_NOW") {
      const scanResult = await runInboundGmailLeadScan({
        trigger: "MANUAL",
        lookbackDays: body.lookbackDays ?? 14,
        maxAiPerRun: body.maxAiPerRun ?? 8,
      });
      return NextResponse.json({ success: true, scanResult });
    }

    if (body.action === "FEEDBACK") {
      await prisma.exportInboundEmailLog.update({
        where: { id: body.logId },
        data: {
          humanFeedback: body.feedback,
          humanCorrectCategory: body.correctCategory ?? null,
          humanNote: body.note ?? null,
          reviewedAt: new Date(),
          isHumanLocked: body.feedback === "ACCURATE",
        },
      });
      return NextResponse.json({ success: true });
    }

    if (body.action === "PROMOTE_TO_LEADS") {
      const res = await promoteInboundEmailLogToLeads(body.logId, actor.userId);
      return NextResponse.json({ success: true, ...res });
    }

    if (body.action === "SAVE_FUTURE_POOL") {
      const res = await saveInboundEmailLogToFuturePool(body.logId);
      return NextResponse.json({ success: true, ...res });
    }

    if (body.action === "BACKFILL_START") {
      const syncState = await startOrResumeHistoricalBackfill({
        months: body.months ?? 12,
        reset: body.reset,
      });
      return NextResponse.json({ success: true, syncState });
    }

    if (body.action === "BACKFILL_PAUSE") {
      const syncState = await pauseHistoricalBackfill();
      return NextResponse.json({ success: true, syncState });
    }

    if (body.action === "BACKFILL_RUN_CHUNK") {
      const chunk = await runHistoricalBackfillChunk({
        trigger: "MANUAL",
        maxThreadsPerChunk: 45,
        maxAiPerChunk: 10,
      });
      const syncState = await getExportInboxSyncState();
      return NextResponse.json({ success: true, chunk, syncState });
    }

    if (body.action === "RECHECK_REFRESH_REPLIES") {
      const result = await refreshInboundReplyStatuses({ limit: 60 });
      return NextResponse.json({ success: true, result });
    }

    if (body.action === "RECHECK_PREVIEW") {
      const preview = await previewTargetedRecheck(body.slice);
      return NextResponse.json({ success: true, preview });
    }

    if (body.action === "RECHECK_EXECUTE") {
      const result = await executeTargetedRecheck(body.slice);
      return NextResponse.json({ success: true, result });
    }

    return NextResponse.json({ error: "Unsupported action" }, { status: 400 });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Inbound report action failed";
    const status = msg.includes("Forbidden")
      ? 403
      : msg.includes("Unauthorized")
        ? 401
        : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}
