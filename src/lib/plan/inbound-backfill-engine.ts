import "server-only";

import prisma from "@/lib/prisma";
import { aiGateway } from "@/lib/ai/gateway";
import { dispatchNotification } from "@/lib/notification-dispatcher";
import { getResolvedExportApiSecrets } from "./config";
import { mapWithConcurrency } from "./core/gmail-helpers";
import {
  buildCompactInboundLeadPrompt,
  CURRENT_CLASSIFIER_VERSION,
  CURRENT_PREFILTER_VERSION,
  detectTeamRepliedInThread,
  estimateGeminiFlashLiteCostUsd,
  estimateTargetedRecheckCost,
  extractSenderDisplayName,
  INBOUND_LEAD_TRIAGE_SCHEMA,
  INBOUND_LEAD_TRIAGE_SYSTEM_INSTRUCTION,
  isActionableReplyCategory,
  resolveCountryNameToIso2,
  shouldSkipInboundZeroToken,
  type InboundAiCategory,
  type InboundLeadAiResult,
} from "./core/inbound-lead-triage";
import {
  extractCorporateDomainFromEmail,
  extractEmailAddress,
} from "./core/tracking-types";
import {
  extractGmailBodyText,
  getAuthenticatedGmailClient,
  type GmailMimePart,
} from "./gmail-client";
import { refreshInboundReplyStatuses } from "./inbound-reply-service";

export const SYNC_STATE_ID = "export_gmail_sync";

export interface ExportInboxSyncStateDto {
  lastHistoryId: string | null;
  lastForwardSyncAt: string | null;
  backfillStatus: "IDLE" | "RUNNING" | "PAUSED" | "COMPLETED";
  backfillMonths: number;
  backfillCutoffDate: string | null;
  backfillOldestDateReached: string | null;
  backfillProcessedThreads: number;
  backfillTotalThreadsEstimate: number;
  progressPct: number;
  backfillSkippedZeroToken: number;
  backfillAiAnalyzed: number;
  backfillLeadsFound: number;
  backfillMissedUnreplied: number;
  backfillTokensUsed: number;
  backfillEstimatedCostUsd: number;
  backfillStartedAt: string | null;
  backfillCompletedAt: string | null;
  lastChunkAt: string | null;
  lastError: string | null;
}

export interface BackfillChunkResult {
  skippedReason?: string;
  threadsInPage: number;
  alreadyLoggedCount: number;
  skippedZeroToken: number;
  alreadyRepliedZeroToken: number;
  aiAnalyzedCount: number;
  deferredCount: number;
  missedLeadsFound: number;
  totalTokens: number;
  estimatedCostUsd: number;
  completedNow: boolean;
  latencyMs: number;
}

export type TargetedRecheckSlice =
  | "RETRY_DEFERRED"
  | "SPAM_CORP_ONLY"
  | "OLDER_VERSION"
  | "LAST_30D_NON_LEAD";

function getHeader(
  headers: Array<{ name?: string | null; value?: string | null }> | undefined,
  name: string
): string | null {
  if (!headers) return null;
  const target = name.toLowerCase();
  const hit = headers.find((h) => h.name?.toLowerCase() === target);
  return hit?.value ?? null;
}

function formatGmailAfterDate(d: Date): string {
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}/${m}/${day}`;
}

function cleanDomainFromUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .split("/")[0]
    .split(":")[0];
  return cleaned && cleaned.includes(".") ? cleaned : null;
}

export async function getExportInboxSyncState(): Promise<ExportInboxSyncStateDto> {
  const row = await prisma.exportInboxSyncState.findUnique({
    where: { id: SYNC_STATE_ID },
  });

  if (!row) {
    return {
      lastHistoryId: null,
      lastForwardSyncAt: null,
      backfillStatus: "IDLE",
      backfillMonths: 12,
      backfillCutoffDate: null,
      backfillOldestDateReached: null,
      backfillProcessedThreads: 0,
      backfillTotalThreadsEstimate: 0,
      progressPct: 0,
      backfillSkippedZeroToken: 0,
      backfillAiAnalyzed: 0,
      backfillLeadsFound: 0,
      backfillMissedUnreplied: 0,
      backfillTokensUsed: 0,
      backfillEstimatedCostUsd: 0,
      backfillStartedAt: null,
      backfillCompletedAt: null,
      lastChunkAt: null,
      lastError: null,
    };
  }

  const pct =
    row.backfillStatus === "COMPLETED"
      ? 100
      : row.backfillTotalThreadsEstimate > 0
        ? Math.min(
            99,
            Math.round(
              (row.backfillProcessedThreads / row.backfillTotalThreadsEstimate) * 100
            )
          )
        : 0;

  return {
    lastHistoryId: row.lastHistoryId,
    lastForwardSyncAt: row.lastForwardSyncAt?.toISOString() ?? null,
    backfillStatus:
      (row.backfillStatus as ExportInboxSyncStateDto["backfillStatus"]) || "IDLE",
    backfillMonths: row.backfillMonths,
    backfillCutoffDate: row.backfillCutoffDate?.toISOString() ?? null,
    backfillOldestDateReached: row.backfillOldestDateReached?.toISOString() ?? null,
    backfillProcessedThreads: row.backfillProcessedThreads,
    backfillTotalThreadsEstimate: row.backfillTotalThreadsEstimate,
    progressPct: pct,
    backfillSkippedZeroToken: row.backfillSkippedZeroToken,
    backfillAiAnalyzed: row.backfillAiAnalyzed,
    backfillLeadsFound: row.backfillLeadsFound,
    backfillMissedUnreplied: row.backfillMissedUnreplied,
    backfillTokensUsed: row.backfillTokensUsed,
    backfillEstimatedCostUsd: Number(row.backfillEstimatedCostUsd),
    backfillStartedAt: row.backfillStartedAt?.toISOString() ?? null,
    backfillCompletedAt: row.backfillCompletedAt?.toISOString() ?? null,
    lastChunkAt: row.lastChunkAt?.toISOString() ?? null,
    lastError: row.lastError,
  };
}

/**
 * Starts or resumes the Self-Retiring Historical Backfill (default 12 months).
 * Once started, the existing 15m watchdog cron processes 1 safe chunk per run
 * and AUTOMATICALLY retires (`backfillStatus = COMPLETED`) when Gmail has no more pages.
 */
export async function startOrResumeHistoricalBackfill(options?: {
  months?: number;
  reset?: boolean;
}): Promise<ExportInboxSyncStateDto> {
  const auth = await getAuthenticatedGmailClient();
  if (!auth) throw new Error("Gmail is not connected.");

  const existing = await prisma.exportInboxSyncState.findUnique({
    where: { id: SYNC_STATE_ID },
  });

  const months = Math.max(1, Math.min(120, options?.months ?? existing?.backfillMonths ?? 12));
  const isNewScope =
    Boolean(options?.reset) ||
    !existing ||
    existing.backfillStatus === "IDLE" ||
    existing.backfillStatus === "COMPLETED" ||
    existing.backfillMonths !== months;

  const cutoffDate = new Date();
  cutoffDate.setUTCMonth(cutoffDate.getUTCMonth() - months);

  let estimate = existing?.backfillTotalThreadsEstimate ?? 0;
  if (isNewScope || estimate === 0) {
    const q = `in:inbox -from:me after:${formatGmailAfterDate(cutoffDate)}`;
    const estRes = await auth.gmail.users.threads.list({
      userId: "me",
      q,
      maxResults: 1,
    });
    estimate = estRes.data.resultSizeEstimate || 0;
  }

  await prisma.exportInboxSyncState.upsert({
    where: { id: SYNC_STATE_ID },
    create: {
      id: SYNC_STATE_ID,
      backfillStatus: "RUNNING",
      backfillMonths: months,
      backfillCutoffDate: cutoffDate,
      backfillTotalThreadsEstimate: estimate,
      backfillStartedAt: new Date(),
    },
    update: {
      backfillStatus: "RUNNING",
      backfillMonths: months,
      ...(isNewScope
        ? {
            backfillCutoffDate: cutoffDate,
            backfillNextPageToken: null,
            backfillTotalThreadsEstimate: estimate,
            backfillStartedAt: new Date(),
            backfillCompletedAt: null,
            backfillProcessedThreads: 0,
            backfillSkippedZeroToken: 0,
            backfillAiAnalyzed: 0,
            backfillLeadsFound: 0,
            backfillMissedUnreplied: 0,
            backfillTokensUsed: 0,
            backfillEstimatedCostUsd: 0,
            backfillOldestDateReached: null,
          }
        : {}),
      lastError: null,
    },
  });

  return getExportInboxSyncState();
}

export async function pauseHistoricalBackfill(): Promise<ExportInboxSyncStateDto> {
  await prisma.exportInboxSyncState.upsert({
    where: { id: SYNC_STATE_ID },
    create: { id: SYNC_STATE_ID, backfillStatus: "PAUSED" },
    update: { backfillStatus: "PAUSED" },
  });
  return getExportInboxSyncState();
}

async function notifyBackfillCompletedAutoRetired(params: {
  months: number;
  processedThreads: number;
  missedUnreplied: number;
  tokensUsed: number;
  connectedByUserId?: string | null;
}) {
  const admins = await prisma.user.findMany({
    where: params.connectedByUserId
      ? { OR: [{ id: params.connectedByUserId }, { role: "ADMIN" }] }
      : { role: "ADMIN" },
    select: { id: true },
    take: 4,
  });

  for (const u of admins) {
    try {
      const created = await prisma.notification.create({
        data: {
          recipientId: u.id,
          senderId: null,
          type: "SYSTEM_ALERT",
          title: `✅ Historical Backfill (${params.months}M) เสร็จสมบูรณ์ — ปิดงานอัตโนมัติแล้ว`,
          message: `สแกนย้อนหลังครบ ${params.processedThreads.toLocaleString()} เธรด · พบ Missed Unreplied Leads ${params.missedUnreplied} รายการ · ใช้ ${params.tokensUsed.toLocaleString()} tokens (ระบบปิด Cron ย้อนหลังอัตโนมัติแล้ว 0 Overhead)`,
          referenceId: `export-backfill-done:${params.months}m:${new Date().toISOString().slice(0, 10)}`,
          status: "PENDING",
        },
        include: {
          sender: { select: { id: true, name: true, image: true, role: true } },
        },
      });
      await dispatchNotification(u.id, created);
    } catch {
      // Ignore single notification error
    }
  }
}

/**
 * Executes 1 safe, resumable Historical Backfill chunk (Metadata-First + 0-Token Reply Filter).
 * When called by CRON, returns in ~15ms with 0 Gmail/AI calls whenever backfillStatus !== "RUNNING"
 * (auto-retired upon completion!).
 */
export async function runHistoricalBackfillChunk(options: {
  trigger: "CRON" | "MANUAL";
  maxThreadsPerChunk?: number;
  maxAiPerChunk?: number;
}): Promise<BackfillChunkResult> {
  const startedAt = Date.now();
  const state = await prisma.exportInboxSyncState.findUnique({
    where: { id: SYNC_STATE_ID },
  });

  // Self-Retiring Gate: when COMPLETED, IDLE, or PAUSED, CRON does 0 work!
  if (!state || state.backfillStatus !== "RUNNING") {
    return {
      skippedReason: state?.backfillStatus || "IDLE",
      threadsInPage: 0,
      alreadyLoggedCount: 0,
      skippedZeroToken: 0,
      alreadyRepliedZeroToken: 0,
      aiAnalyzedCount: 0,
      deferredCount: 0,
      missedLeadsFound: 0,
      totalTokens: 0,
      estimatedCostUsd: 0,
      completedNow: false,
      latencyMs: Date.now() - startedAt,
    };
  }

  // Concurrency guard: prevent two overlapping chunks within 20 seconds
  if (
    state.lastChunkAt &&
    Date.now() - state.lastChunkAt.getTime() < 20_000 &&
    options.trigger === "CRON"
  ) {
    return {
      skippedReason: "CHUNK_LOCK_ACTIVE",
      threadsInPage: 0,
      alreadyLoggedCount: 0,
      skippedZeroToken: 0,
      alreadyRepliedZeroToken: 0,
      aiAnalyzedCount: 0,
      deferredCount: 0,
      missedLeadsFound: 0,
      totalTokens: 0,
      estimatedCostUsd: 0,
      completedNow: false,
      latencyMs: Date.now() - startedAt,
    };
  }

  const auth = await getAuthenticatedGmailClient();
  if (!auth) {
    return {
      skippedReason: "GMAIL_NOT_CONNECTED",
      threadsInPage: 0,
      alreadyLoggedCount: 0,
      skippedZeroToken: 0,
      alreadyRepliedZeroToken: 0,
      aiAnalyzedCount: 0,
      deferredCount: 0,
      missedLeadsFound: 0,
      totalTokens: 0,
      estimatedCostUsd: 0,
      completedNow: false,
      latencyMs: Date.now() - startedAt,
    };
  }

  await prisma.exportInboxSyncState.update({
    where: { id: SYNC_STATE_ID },
    data: { lastChunkAt: new Date(), lastError: null },
  });

  const maxThreads = Math.max(10, Math.min(80, options.maxThreadsPerChunk ?? 45));
  const maxAi = Math.max(1, Math.min(20, options.maxAiPerChunk ?? (options.trigger === "CRON" ? 8 : 12)));
  const cutoffDate =
    state.backfillCutoffDate ??
    new Date(Date.now() - state.backfillMonths * 30 * 24 * 60 * 60 * 1000);
  const query = `in:inbox -from:me after:${formatGmailAfterDate(cutoffDate)}`;

  const { gmail, emailAddress: myEmail, connectedByUserId } = auth;

  const listRes = await gmail.users.threads.list({
    userId: "me",
    q: query,
    maxResults: maxThreads,
    ...(state.backfillNextPageToken ? { pageToken: state.backfillNextPageToken } : {}),
  });

  const threads = listRes.data.threads || [];
  const nextPageToken = listRes.data.nextPageToken || null;
  const threadIds = threads
    .map((t) => t.id)
    .filter((id): id is string => Boolean(id));

  // Skip already-screened threads in 1 query (0 Gmail thread fetches!)
  const existingLogs = threadIds.length
    ? await prisma.exportInboundEmailLog.findMany({
        where: { gmailThreadId: { in: threadIds } },
        select: { gmailThreadId: true },
      })
    : [];
  const loggedThreadSet = new Set(
    existingLogs.map((l) => l.gmailThreadId).filter(Boolean)
  );
  const unseenThreadIds = threadIds.filter((id) => !loggedThreadSet.has(id));

  // Load known CRM + Tracked entities + Gemini key in parallel
  const [trackedEntities, crmCompanies, crmContacts, secrets] = await Promise.all([
    prisma.exportEntity.findMany({
      where: { status: "ACTIVE", trackingStage: { not: null } },
      select: {
        generalEmail: true,
        rootDomain: true,
        website: true,
        contacts: { select: { email: true } },
      },
    }),
    prisma.company.findMany({ select: { email: true, emails: true } }),
    prisma.contact.findMany({ select: { email: true, emails: true } }),
    getResolvedExportApiSecrets(),
  ]);

  const trackedEmails = new Set<string>();
  const trackedDomains = new Set<string>();
  for (const e of trackedEntities) {
    const ge = extractEmailAddress(e.generalEmail);
    if (ge) trackedEmails.add(ge);
    for (const c of e.contacts) {
      const ce = extractEmailAddress(c.email);
      if (ce) trackedEmails.add(ce);
    }
    const dom =
      e.rootDomain?.toLowerCase().trim() ||
      cleanDomainFromUrl(e.website) ||
      extractCorporateDomainFromEmail(e.generalEmail);
    if (dom) trackedDomains.add(dom);
  }

  const existingCrmEmails = new Set<string>();
  const existingCrmDomains = new Set<string>();
  for (const c of crmCompanies) {
    for (const raw of [c.email, ...c.emails]) {
      const em = extractEmailAddress(raw);
      if (em) {
        existingCrmEmails.add(em);
        const cd = extractCorporateDomainFromEmail(em);
        if (cd) existingCrmDomains.add(cd);
      }
    }
  }
  for (const ct of crmContacts) {
    for (const raw of [ct.email, ...ct.emails]) {
      const em = extractEmailAddress(raw);
      if (em) {
        existingCrmEmails.add(em);
        const cd = extractCorporateDomainFromEmail(em);
        if (cd) existingCrmDomains.add(cd);
      }
    }
  }

  // Stage 1: Metadata-Only Thread Fetch (20x lighter than format=full)
  const metaThreads = await mapWithConcurrency(unseenThreadIds, 6, async (tid) => {
    try {
      const res = await gmail.users.threads.get({
        userId: "me",
        id: tid,
        format: "metadata",
        metadataHeaders: [
          "From",
          "To",
          "Subject",
          "Date",
          "List-Unsubscribe",
          "Auto-Submitted",
          "Precedence",
          "Message-ID",
          "References",
        ],
      });
      const msgs = res.data.messages || [];
      if (msgs.length === 0) return null;

      const parsedMsgs = msgs.map((m) => ({
        id: m.id || "",
        fromRaw: getHeader(m.payload?.headers, "From") || "",
        subject: getHeader(m.payload?.headers, "Subject") || "(No subject)",
        messageIdHeader: getHeader(m.payload?.headers, "Message-ID"),
        referencesHeader: getHeader(m.payload?.headers, "References"),
        autoSubmitted: getHeader(m.payload?.headers, "Auto-Submitted"),
        precedence: getHeader(m.payload?.headers, "Precedence"),
        listUnsubscribe: getHeader(m.payload?.headers, "List-Unsubscribe"),
        labelIds: m.labelIds || [],
        snippet: (m.snippet || "").trim(),
        dateMs: m.internalDate ? Number(m.internalDate) : 0,
      }));

      // Pick the newest non-SENT message as the candidate inbound message
      const inboundCandidates = parsedMsgs.filter(
        (m) => !m.labelIds.includes("SENT") && m.id
      );
      const targetMsg =
        inboundCandidates[inboundCandidates.length - 1] ??
        parsedMsgs[parsedMsgs.length - 1];

      const teamReply = detectTeamRepliedInThread(
        parsedMsgs,
        targetMsg.dateMs,
        myEmail
      );

      return { threadId: tid, targetMsg, teamReply };
    } catch {
      return null;
    }
  });

  const validThreads = metaThreads.filter(
    (t): t is NonNullable<typeof t> => Boolean(t && t.targetMsg.id)
  );

  const scanRun = await prisma.exportInboundScanRun.create({
    data: {
      trigger: options.trigger === "CRON" ? "BACKFILL_CRON" : "BACKFILL_MANUAL",
    },
    select: { id: true },
  });

  const geminiKey =
    secrets.geminiApiKey ||
    process.env.GOOGLE_GEMINI_API_KEY ||
    process.env.GEMINI_API_KEY ||
    "";
  const adapter = geminiKey.trim() ? aiGateway.getAdapter("GOOGLE_GEMINI") : null;

  let skippedZeroToken = 0;
  let alreadyRepliedZeroToken = 0;
  let aiAnalyzedCount = 0;
  let deferredCount = 0;
  let missedLeadsFound = 0;
  let retailFiltered = 0;
  let partnersFound = 0;
  let spamIgnored = 0;
  let inputTokens = 0;
  let outputTokens = 0;
  let totalTokens = 0;
  let oldestDateMs = state.backfillOldestDateReached?.getTime() ?? Number.MAX_SAFE_INTEGER;

  for (const item of validThreads) {
    const m = item.targetMsg;
    if (m.dateMs > 0 && m.dateMs < oldestDateMs) {
      oldestDateMs = m.dateMs;
    }

    const emailDate = m.dateMs > 0 ? new Date(m.dateMs) : new Date();

    // Quick 0-token pre-filter using metadata + snippet first
    const preMeta = shouldSkipInboundZeroToken({
      fromRaw: m.fromRaw,
      subject: m.subject,
      bodyText: m.snippet,
      myEmail,
      autoSubmitted: m.autoSubmitted,
      precedence: m.precedence,
      listUnsubscribe: m.listUnsubscribe,
      trackedEmails,
      trackedDomains,
      existingCrmEmails,
      existingCrmDomains,
    });

    // Stage 2: Skip at 0 tokens if pre-filter hit OR team ALREADY replied in this historical thread!
    if (preMeta.skip || (item.teamReply.replied && !preMeta.isWebflow)) {
      skippedZeroToken++;
      if (item.teamReply.replied) alreadyRepliedZeroToken++;
      await prisma.exportInboundEmailLog
        .create({
          data: {
            runId: scanRun.id,
            gmailMessageId: m.id,
            gmailThreadId: item.threadId,
            gmailMessageIdHeader: m.messageIdHeader,
            gmailReferencesHeader: m.referencesHeader,
            sourceType: preMeta.sourceType,
            fromEmail: preMeta.effectiveEmail || m.fromRaw.slice(0, 120),
            senderName: extractSenderDisplayName(m.fromRaw),
            subject: m.subject.slice(0, 220),
            snippet: m.snippet.slice(0, 400),
            aiCategory: "SKIPPED_PREFILTER",
            aiScore: 0,
            aiReasonTh: item.teamReply.replied
              ? "ข้ามอัตโนมัติ (0 Token): เธรดย้อนหลังนี้ทีมงานตอบกลับไปแล้ว"
              : `ข้ามอัตโนมัติ (0 Token): ${preMeta.reason || "PREFILTER"}`,
            tokensUsed: 0,
            modelUsed: "zero-token-prefilter",
            replyStatus: item.teamReply.replied ? "REPLIED_BY_SALES" : "NOT_NEEDED",
            repliedAt: item.teamReply.repliedAt,
            repliedByEmail: item.teamReply.repliedByEmail,
            prefilterRuleVersion: CURRENT_PREFILTER_VERSION,
            classifierVersion: CURRENT_CLASSIFIER_VERSION,
            isBackfill: true,
            emailDate,
          },
        })
        .catch(() => undefined);
      continue;
    }

    // Budget cap guard: store as DEFERRED so Smart Recheck can process without losing the thread
    if (aiAnalyzedCount >= maxAi || !adapter) {
      deferredCount++;
      await prisma.exportInboundEmailLog
        .create({
          data: {
            runId: scanRun.id,
            gmailMessageId: m.id,
            gmailThreadId: item.threadId,
            gmailMessageIdHeader: m.messageIdHeader,
            gmailReferencesHeader: m.referencesHeader,
            sourceType: preMeta.sourceType,
            fromEmail: preMeta.effectiveEmail || m.fromRaw.slice(0, 120),
            senderName: extractSenderDisplayName(m.fromRaw),
            subject: m.subject.slice(0, 220),
            snippet: m.snippet.slice(0, 500),
            aiCategory: "DEFERRED",
            aiScore: 0,
            aiReasonTh: "รอคิววิเคราะห์ AI (ชนโควต้าต่อรอบ — กด Retry Deferred ใน Smart Recheck ได้ทันที)",
            tokensUsed: 0,
            replyStatus: "UNREPLIED",
            prefilterRuleVersion: CURRENT_PREFILTER_VERSION,
            classifierVersion: CURRENT_CLASSIFIER_VERSION,
            isBackfill: true,
            emailDate,
          },
        })
        .catch(() => undefined);
      continue;
    }

    // Stage 3: Fetch full body ONLY for genuine unreplied external threads!
    let fullBody = m.snippet;
    try {
      const fullRes = await gmail.users.messages.get({
        userId: "me",
        id: m.id,
        format: "full",
      });
      const extracted = extractGmailBodyText(
        fullRes.data.payload as GmailMimePart | undefined
      );
      if (extracted) fullBody = extracted;
    } catch {
      // Fall back to snippet safely
    }

    // Re-parse with full body for Webflow Contact Forms
    const preFull = preMeta.isWebflow
      ? shouldSkipInboundZeroToken({
          fromRaw: m.fromRaw,
          subject: m.subject,
          bodyText: fullBody,
          myEmail,
          autoSubmitted: m.autoSubmitted,
          precedence: m.precedence,
          listUnsubscribe: m.listUnsubscribe,
          trackedEmails,
          trackedDomains,
          existingCrmEmails,
          existingCrmDomains,
        })
      : preMeta;

    const compactPrompt = buildCompactInboundLeadPrompt({
      sourceType: preFull.sourceType,
      fromRaw: m.fromRaw,
      subject: m.subject,
      bodyText: fullBody,
      parsedWebflow: preFull.parsedWebflow,
    });

    let aiData: InboundLeadAiResult | null = null;
    let msgIn = 0;
    let msgOut = 0;
    let msgTok = 0;

    try {
      const aiRes = await adapter.generateStructured<InboundLeadAiResult>({
        providerKey: "GOOGLE_GEMINI",
        modelId: "gemini-2.5-flash",
        secretKey: geminiKey.trim(),
        systemInstruction: INBOUND_LEAD_TRIAGE_SYSTEM_INSTRUCTION,
        prompt: compactPrompt,
        schema: INBOUND_LEAD_TRIAGE_SCHEMA,
        temperature: 0.1,
        maxOutputTokens: 320,
        timeoutMs: 12_000,
      });
      aiData = aiRes.data;
      msgIn = aiRes.usage.inputTokens || 0;
      msgOut = aiRes.usage.outputTokens || 0;
      msgTok = aiRes.usage.totalTokens || msgIn + msgOut;
    } catch {
      deferredCount++;
      continue;
    }

    aiAnalyzedCount++;
    inputTokens += msgIn;
    outputTokens += msgOut;
    totalTokens += msgTok;

    const wf = preFull.parsedWebflow;
    const category: InboundAiCategory =
      aiData.category === "B2B_BUYER_LEAD" ||
      aiData.category === "PARTNER_SERVICE" ||
      aiData.category === "RETAIL_SMALL_ORDER" ||
      aiData.category === "SPAM_VENDOR"
        ? aiData.category
        : "SPAM_VENDOR";
    const aiScore = Math.max(0, Math.min(100, Math.round(Number(aiData.score) || 0)));
    const senderName =
      wf?.fullName ||
      aiData.senderName?.trim() ||
      extractSenderDisplayName(m.fromRaw) ||
      null;
    const companyName =
      wf?.companyName || (aiData.companyName?.trim() || null);
    const countryCode =
      wf?.countryCode || resolveCountryNameToIso2(aiData.countryCode) || null;
    const reasonTh = (aiData.reasonTh || "").trim().slice(0, 220) || "คัดกรองย้อนหลังโดย AI";

    if (category === "B2B_BUYER_LEAD" && aiScore >= 50) {
      missedLeadsFound++;
    } else if (category === "RETAIL_SMALL_ORDER") {
      retailFiltered++;
    } else if (category === "PARTNER_SERVICE") {
      partnersFound++;
    } else {
      spamIgnored++;
    }

    await prisma.exportInboundEmailLog
      .create({
        data: {
          runId: scanRun.id,
          gmailMessageId: m.id,
          gmailThreadId: item.threadId,
          gmailMessageIdHeader: m.messageIdHeader,
          gmailReferencesHeader: m.referencesHeader,
          sourceType: preFull.sourceType,
          fromEmail: preFull.effectiveEmail || m.fromRaw.slice(0, 120),
          senderName,
          companyName,
          countryCode,
          phone: wf?.phone || null,
          topic: wf?.topic || aiData.interestedProducts?.slice(0, 120) || null,
          subject: m.subject.slice(0, 220),
          snippet: (wf?.message || m.snippet || fullBody).slice(0, 600),
          aiCategory: category,
          aiScore,
          aiReasonTh: reasonTh,
          tokensUsed: msgTok,
          modelUsed: "gemini-2.5-flash",
          replyStatus: isActionableReplyCategory(category) ? "UNREPLIED" : "NOT_NEEDED",
          prefilterRuleVersion: CURRENT_PREFILTER_VERSION,
          classifierVersion: CURRENT_CLASSIFIER_VERSION,
          isBackfill: true,
          emailDate,
        },
      })
      .catch(() => undefined);
  }

  const estimatedCostUsd = estimateGeminiFlashLiteCostUsd(inputTokens, outputTokens);
  const latencyMs = Date.now() - startedAt;
  const completedNow = !nextPageToken;
  const nextProcessed = state.backfillProcessedThreads + threadIds.length;
  const nextEstimate = completedNow
    ? nextProcessed
    : Math.max(
        state.backfillTotalThreadsEstimate,
        nextProcessed + (listRes.data.resultSizeEstimate || 0)
      );
  const nextMissed = state.backfillMissedUnreplied + missedLeadsFound;
  const nextTokens = state.backfillTokensUsed + totalTokens;

  await Promise.all([
    prisma.exportInboundScanRun.update({
      where: { id: scanRun.id },
      data: {
        emailsScanned: validThreads.length,
        skippedZeroToken,
        aiAnalyzedCount,
        leadsCreated: missedLeadsFound,
        retailFiltered,
        partnersFound,
        spamIgnored,
        inputTokens,
        outputTokens,
        totalTokens,
        estimatedCostUsd,
        latencyMs,
        notes: completedNow
          ? `Backfill ${state.backfillMonths}M COMPLETED (${nextProcessed} threads) — auto-retired`
          : `Backfill chunk: ${threadIds.length} threads (${alreadyRepliedZeroToken} already replied, ${deferredCount} deferred)`,
      },
    }),
    prisma.exportInboxSyncState.update({
      where: { id: SYNC_STATE_ID },
      data: {
        backfillStatus: completedNow ? "COMPLETED" : "RUNNING",
        backfillNextPageToken: nextPageToken,
        backfillOldestDateReached:
          oldestDateMs < Number.MAX_SAFE_INTEGER ? new Date(oldestDateMs) : state.backfillOldestDateReached,
        backfillProcessedThreads: nextProcessed,
        backfillTotalThreadsEstimate: nextEstimate,
        backfillSkippedZeroToken: state.backfillSkippedZeroToken + skippedZeroToken,
        backfillAiAnalyzed: state.backfillAiAnalyzed + aiAnalyzedCount,
        backfillLeadsFound: state.backfillLeadsFound + missedLeadsFound,
        backfillMissedUnreplied: nextMissed,
        backfillTokensUsed: nextTokens,
        backfillEstimatedCostUsd: Number(state.backfillEstimatedCostUsd) + estimatedCostUsd,
        ...(completedNow ? { backfillCompletedAt: new Date() } : {}),
        lastChunkAt: new Date(),
      },
    }),
  ]);

  if (completedNow) {
    await notifyBackfillCompletedAutoRetired({
      months: state.backfillMonths,
      processedThreads: nextProcessed,
      missedUnreplied: nextMissed,
      tokensUsed: nextTokens,
      connectedByUserId,
    });
  }

  return {
    threadsInPage: threadIds.length,
    alreadyLoggedCount: loggedThreadSet.size,
    skippedZeroToken,
    alreadyRepliedZeroToken,
    aiAnalyzedCount,
    deferredCount,
    missedLeadsFound,
    totalTokens,
    estimatedCostUsd,
    completedNow,
    latencyMs,
  };
}

/**
 * Queries the exact candidate slice for Smart Targeted Recheck.
 * Strictly skips human-locked records (`isHumanLocked = true`) so verified rows are NEVER re-burned.
 */
async function findTargetedRecheckCandidates(
  slice: TargetedRecheckSlice,
  hardCap = 25
) {
  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  const where =
    slice === "RETRY_DEFERRED"
      ? { aiCategory: "DEFERRED", isHumanLocked: false }
      : slice === "SPAM_CORP_ONLY"
        ? {
            aiCategory: "SPAM_VENDOR",
            isHumanLocked: false,
            NOT: { fromEmail: { endsWith: "@gmail.com", mode: "insensitive" as const } },
          }
        : slice === "OLDER_VERSION"
          ? {
              classifierVersion: { lt: CURRENT_CLASSIFIER_VERSION },
              aiCategory: { not: "SKIPPED_PREFILTER" },
              isHumanLocked: false,
            }
          : {
              aiCategory: { in: ["SPAM_VENDOR", "DEFERRED"] },
              emailDate: { gte: thirtyDaysAgo },
              isHumanLocked: false,
            };

  const [totalMatching, rows] = await Promise.all([
    prisma.exportInboundEmailLog.count({ where }),
    prisma.exportInboundEmailLog.findMany({
      where,
      orderBy: [{ emailDate: "desc" }],
      take: hardCap,
    }),
  ]);

  return { totalMatching, rows };
}

/**
 * Dry-Run Preview for Smart Recheck (0 tokens spent): tells the user EXACTLY how many
 * threads will be re-evaluated and estimated tokens / USD / THB before they click confirm.
 */
export async function previewTargetedRecheck(slice: TargetedRecheckSlice) {
  const { totalMatching } = await findTargetedRecheckCandidates(slice, 25);
  return {
    slice,
    totalMatching,
    ...estimateTargetedRecheckCost(totalMatching, 25),
  };
}

/**
 * Executes a Targeted AI Recheck on up to 25 unlocked records in the selected slice.
 */
export async function executeTargetedRecheck(slice: TargetedRecheckSlice): Promise<{
  processed: number;
  upgradedToLead: number;
  tokensUsed: number;
  estimatedCostUsd: number;
}> {
  const { rows } = await findTargetedRecheckCandidates(slice, 25);
  if (rows.length === 0) {
    return { processed: 0, upgradedToLead: 0, tokensUsed: 0, estimatedCostUsd: 0 };
  }

  const secrets = await getResolvedExportApiSecrets();
  const geminiKey =
    secrets.geminiApiKey ||
    process.env.GOOGLE_GEMINI_API_KEY ||
    process.env.GEMINI_API_KEY ||
    "";
  if (!geminiKey.trim()) {
    throw new Error("GOOGLE_GEMINI_API_KEY is not configured.");
  }

  const adapter = aiGateway.getAdapter("GOOGLE_GEMINI");
  let processed = 0;
  let upgradedToLead = 0;
  let inputTokens = 0;
  let outputTokens = 0;
  let totalTokens = 0;

  for (const row of rows) {
    const prompt = buildCompactInboundLeadPrompt({
      sourceType: row.sourceType === "WEBFLOW_FORM" ? "WEBFLOW_FORM" : "INBOUND_GMAIL",
      fromRaw: row.senderName ? `${row.senderName} <${row.fromEmail}>` : row.fromEmail,
      subject: row.subject,
      bodyText: row.snippet,
    });

    try {
      const res = await adapter.generateStructured<InboundLeadAiResult>({
        providerKey: "GOOGLE_GEMINI",
        modelId: "gemini-2.5-flash",
        secretKey: geminiKey.trim(),
        systemInstruction: INBOUND_LEAD_TRIAGE_SYSTEM_INSTRUCTION,
        prompt,
        schema: INBOUND_LEAD_TRIAGE_SCHEMA,
        temperature: 0.1,
        maxOutputTokens: 320,
        timeoutMs: 12_000,
      });

      const d = res.data;
      const category: InboundAiCategory =
        d.category === "B2B_BUYER_LEAD" ||
        d.category === "PARTNER_SERVICE" ||
        d.category === "RETAIL_SMALL_ORDER" ||
        d.category === "SPAM_VENDOR"
          ? d.category
          : "SPAM_VENDOR";
      const aiScore = Math.max(0, Math.min(100, Math.round(Number(d.score) || 0)));
      const msgIn = res.usage.inputTokens || 0;
      const msgOut = res.usage.outputTokens || 0;
      const msgTok = res.usage.totalTokens || msgIn + msgOut;

      processed++;
      inputTokens += msgIn;
      outputTokens += msgOut;
      totalTokens += msgTok;
      if (category === "B2B_BUYER_LEAD" && row.aiCategory !== "B2B_BUYER_LEAD") {
        upgradedToLead++;
      }

      await prisma.exportInboundEmailLog.update({
        where: { id: row.id },
        data: {
          aiCategory: category,
          aiScore,
          aiReasonTh: (d.reasonTh || row.aiReasonTh).trim().slice(0, 220),
          companyName: d.companyName?.trim() || row.companyName,
          countryCode: resolveCountryNameToIso2(d.countryCode) || row.countryCode,
          tokensUsed: row.tokensUsed + msgTok,
          modelUsed: "gemini-2.5-flash",
          classifierVersion: CURRENT_CLASSIFIER_VERSION,
          replyStatus:
            row.replyStatus === "REPLIED_BY_SALES" || row.replyStatus === "MARKED_DONE"
              ? row.replyStatus
              : isActionableReplyCategory(category)
                ? "UNREPLIED"
                : "NOT_NEEDED",
        },
      });
    } catch {
      // Skip individual transient error
    }
  }

  await refreshInboundReplyStatuses({ limit: 25 }).catch(() => undefined);

  return {
    processed,
    upgradedToLead,
    tokensUsed: totalTokens,
    estimatedCostUsd: estimateGeminiFlashLiteCostUsd(inputTokens, outputTokens),
  };
}
