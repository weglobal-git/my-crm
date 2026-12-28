import 'server-only';

import { Prisma } from '@prisma/client';
import prisma from '@/lib/prisma';
import { aiGateway } from '@/lib/ai/gateway';
import { GoogleGeminiAdapter } from '@/lib/ai/adapters/gemini';
import { fetchAccountGmailHistory } from '@/lib/gmail/account-gmail';
import { buildDealIntelligenceContext } from './context';
import { formatDealWorkingMemoryForPrompt } from './memory-profile';
import { loadVerifiedCrossChannelDeltaForDeal } from './cross-channel-server';
import { parseCachedSnapshot } from './overview/snapshot-codec';
import {
  ACTIVITY_SYNC_DRAFT_SCHEMA,
  ACTIVITY_SYNC_MAX_LINE_CHARS,
  ACTIVITY_SYNC_MAX_MESSAGES_QUERY,
  ACTIVITY_SYNC_MAX_PROMPT_CHARS,
  ACTIVITY_SYNC_MAX_PROMPT_TURNS,
  buildActivitySyncPromptInputs,
  computePerChannelDraftLookbackMs,
  computePerChannelSyncCutoffMs,
  formatActivitySyncTruncationNotice,
  isMeaningfulSyncCandidate,
  isSubstantiveSyncActivityLog,
  mergeSyncedThroughByChannel,
  normalizeActivitySyncDraftText,
  SYNC_CUTOFF_GRACE_MS,
  type ActivitySyncChannelSummary,
  type ActivitySyncDraftCache,
  type ActivitySyncLlmResponse,
  type ActivitySyncSourceChannel,
  type ActivitySyncStatusDTO,
  type ActivitySyncStoredState,
} from './activity-sync-core';

aiGateway.registerAdapter('GOOGLE_GEMINI', new GoogleGeminiAdapter());

const MAX_SCAN_MSGS_PER_THREAD = 120;
const GMAIL_STATUS_TIMEOUT_MS = 1800;

const SUBSTANTIVE_ACTIVITY_WHERE: Prisma.ActivityLogWhereInput = {
  type: 'COMMENT',
  NOT: [
    { content: { startsWith: '[DUE DATE:' } },
    { content: { startsWith: '[TIER:0H]' } },
  ],
};

async function persistActivitySyncState(
  dealId: string,
  nextSyncState: ActivitySyncStoredState
): Promise<void> {
  const existingRow = await prisma.dealIntelligenceState.findUnique({
    where: { opportunityId: dealId },
    select: { commercialSnapshotJson: true },
  });
  const cached = parseCachedSnapshot(existingRow?.commercialSnapshotJson);
  const nextSnapshot = {
    aiOverview: cached.aiOverview,
    scopedOverviews: cached.scopedOverviews,
    scopedOverviewVersions: cached.scopedOverviewVersions,
    scopedFingerprints: cached.scopedFingerprints,
    dismissedUnknownPhrases: cached.dismissedUnknownPhrases,
    activitySyncState: nextSyncState,
  } as unknown as Prisma.InputJsonValue;

  await prisma.dealIntelligenceState.upsert({
    where: { opportunityId: dealId },
    update: { commercialSnapshotJson: nextSnapshot },
    create: { opportunityId: dealId, commercialSnapshotJson: nextSnapshot },
  });
}

/**
 * 0-LLM-token check for the 1B Purple Shimmer Activity Sync banner.
 * Uses per-channel watermarks (`LINE` / `WHATSAPP` / `GMAIL`), ignores `[DUE DATE:...]`
 * and `[TIER:0H]` posts, and enforces a 14-day ceiling to prevent Alert Fatigue.
 */
export async function getDealActivitySyncStatusForDeal(
  dealId: string
): Promise<ActivitySyncStatusDTO> {
  const [deal, intelligenceRow] = await Promise.all([
    prisma.opportunity.findUnique({
      where: { id: dealId },
      select: {
        id: true,
        companyId: true,
        activityLogs: {
          where: SUBSTANTIVE_ACTIVITY_WHERE,
          orderBy: { createdAt: 'desc' },
          take: 1,
          select: { createdAt: true },
        },
      },
    }),
    prisma.dealIntelligenceState.findUnique({
      where: { opportunityId: dealId },
      select: { commercialSnapshotJson: true },
    }),
  ]);

  if (!deal) {
    return {
      hasNewerUpdates: false,
      latestActivityAtIso: null,
      latestExternalAtIso: null,
      newerChannels: [],
      totalNewerCount: 0,
      unscannedMediaCount: 0,
      siblingOpenDealsCount: 0,
      cachedDraft: null,
      additionalNewerAfterDraftCount: 0,
    };
  }

  const nowMs = Date.now();
  const cachedSnapshot = parseCachedSnapshot(intelligenceRow?.commercialSnapshotJson);
  const stored = cachedSnapshot.activitySyncState;
  const latestActivityAtIso = deal.activityLogs[0]?.createdAt?.toISOString() ?? null;

  const lineCutoffMs = computePerChannelSyncCutoffMs({
    channel: 'LINE',
    latestSubstantiveActivityAtIso: latestActivityAtIso,
    dismissedUntilIso: stored.dismissedUntilIso,
    syncedThroughByChannel: stored.syncedThroughByChannel,
    nowMs,
  });
  const waCutoffMs = computePerChannelSyncCutoffMs({
    channel: 'WHATSAPP',
    latestSubstantiveActivityAtIso: latestActivityAtIso,
    dismissedUntilIso: stored.dismissedUntilIso,
    syncedThroughByChannel: stored.syncedThroughByChannel,
    nowMs,
  });
  const gmailCutoffMs = computePerChannelSyncCutoffMs({
    channel: 'GMAIL',
    latestSubstantiveActivityAtIso: latestActivityAtIso,
    dismissedUntilIso: stored.dismissedUntilIso,
    syncedThroughByChannel: stored.syncedThroughByChannel,
    nowMs,
  });

  const threadOr = deal.companyId
    ? [
        { pinnedOpportunityId: deal.id },
        {
          platform: { in: ['LINE_GROUP', 'WHATSAPP_COEX'] as ('LINE_GROUP' | 'WHATSAPP_COEX')[] },
          companyId: deal.companyId,
        },
      ]
    : [{ pinnedOpportunityId: deal.id }];

  const [threads, siblingCount, gmailRes] = await Promise.all([
    prisma.channelThread.findMany({
      where: {
        status: 'ACTIVE',
        platform: { in: ['LINE_GROUP', 'WHATSAPP_COEX'] },
        OR: threadOr,
      },
      select: {
        id: true,
        platform: true,
        messages: {
          orderBy: { occurredAt: 'desc' },
          take: MAX_SCAN_MSGS_PER_THREAD,
          select: {
            occurredAt: true,
            messageType: true,
            textContent: true,
            transcriptOrOcr: true,
          },
        },
      },
    }),
    deal.companyId
      ? prisma.opportunity.count({
          where: { companyId: deal.companyId, status: 'OPEN', id: { not: deal.id } },
        })
      : Promise.resolve(0),
    deal.companyId
      ? Promise.race([
          fetchAccountGmailHistory({
            companyId: deal.companyId,
            dealId: deal.id,
            maxPerMailbox: 5,
          }).catch(() => null),
          new Promise<null>((resolve) => setTimeout(() => resolve(null), GMAIL_STATUS_TIMEOUT_MS)),
        ])
      : Promise.resolve(null),
  ]);

  let validDraft: ActivitySyncDraftCache | null = stored.cachedDraft;
  if (validDraft) {
    const draftGenMs = Date.parse(validDraft.generatedAtIso);
    const actMs = latestActivityAtIso ? Date.parse(latestActivityAtIso) : 0;
    const disMs = stored.dismissedUntilIso ? Date.parse(stored.dismissedUntilIso) : 0;
    if (!Number.isFinite(draftGenMs) || draftGenMs < actMs || draftGenMs < disMs) {
      validDraft = null;
    }
  }
  const draftThroughMs = validDraft ? Date.parse(validDraft.draftedThroughIso) : 0;

  const newerChannels: ActivitySyncChannelSummary[] = [];
  let totalNewerCount = 0;
  let unscannedMediaCount = 0;
  let latestExternalMs = 0;
  let additionalNewerAfterDraftCount = 0;

  const byPlatform = new Map<'LINE' | 'WHATSAPP', { count: number; latestMs: number }>();
  for (const t of threads) {
    const ch: 'LINE' | 'WHATSAPP' = t.platform === 'LINE_GROUP' ? 'LINE' : 'WHATSAPP';
    const chCutoffMs = ch === 'LINE' ? lineCutoffMs : waCutoffMs;
    for (const m of t.messages) {
      const ms = m.occurredAt.getTime();
      if (ms > latestExternalMs) latestExternalMs = ms;
      const isMedia =
        m.messageType === 'IMAGE' || m.messageType === 'FILE' || m.messageType === 'AUDIO';
      const meaningful = isMeaningfulSyncCandidate({
        occurredAtMs: ms,
        messageType: m.messageType,
        text: m.textContent,
        hasMedia: isMedia,
        cutoffMs: chCutoffMs,
      });
      if (!meaningful) continue;

      const cur = byPlatform.get(ch) ?? { count: 0, latestMs: 0 };
      cur.count += 1;
      if (ms > cur.latestMs) cur.latestMs = ms;
      byPlatform.set(ch, cur);
      totalNewerCount += 1;
      if (isMedia && !m.transcriptOrOcr) unscannedMediaCount += 1;
      if (validDraft && Number.isFinite(draftThroughMs) && ms > draftThroughMs + SYNC_CUTOFF_GRACE_MS) {
        additionalNewerAfterDraftCount += 1;
      }
    }
  }

  for (const [ch, stats] of byPlatform.entries()) {
    if (stats.count > 0) {
      newerChannels.push({
        channel: ch,
        label: ch === 'LINE' ? 'LINE' : 'WhatsApp',
        newerCount: stats.count,
        latestAtIso: new Date(stats.latestMs).toISOString(),
      });
    }
  }

  const allGmailMsgs = gmailRes?.threads ? gmailRes.threads.flatMap((t) => t.messages) : [];
  let gmailCount = 0;
  let gmailLatestMs = 0;
  for (const gm of allGmailMsgs) {
    if (gm.isAutomatedNoise) continue;
    const ms = Date.parse(gm.date || '');
    if (!Number.isFinite(ms) || ms <= 0) continue;
    if (ms > latestExternalMs) latestExternalMs = ms;
    const meaningful = isMeaningfulSyncCandidate({
      occurredAtMs: ms,
      messageType: 'EMAIL',
      text: `${gm.subject} ${gm.snippet || ''}`,
      hasMedia: Boolean(gm.attachmentNames?.length),
      cutoffMs: gmailCutoffMs,
    });
    if (!meaningful) continue;
    gmailCount += 1;
    if (ms > gmailLatestMs) gmailLatestMs = ms;
    totalNewerCount += 1;
    if (gm.attachmentNames && gm.attachmentNames.length > 0) unscannedMediaCount += 1;
    if (validDraft && Number.isFinite(draftThroughMs) && ms > draftThroughMs + SYNC_CUTOFF_GRACE_MS) {
      additionalNewerAfterDraftCount += 1;
    }
  }
  if (gmailCount > 0) {
    newerChannels.push({
      channel: 'GMAIL',
      label: 'Gmail',
      newerCount: gmailCount,
      latestAtIso: new Date(gmailLatestMs).toISOString(),
    });
  }

  const suppressedByCachedIrrelevance = Boolean(
    validDraft && !validDraft.isRelevantToDeal && additionalNewerAfterDraftCount === 0
  );

  return {
    hasNewerUpdates: totalNewerCount > 0 && !suppressedByCachedIrrelevance,
    latestActivityAtIso,
    latestExternalAtIso: latestExternalMs > 0 ? new Date(latestExternalMs).toISOString() : null,
    newerChannels,
    totalNewerCount,
    unscannedMediaCount,
    siblingOpenDealsCount: siblingCount,
    cachedDraft: suppressedByCachedIrrelevance ? null : validDraft,
    additionalNewerAfterDraftCount,
  };
}

/**
 * Generates (and caches) a concise 3-5 line Thai Activity Sync Draft on explicit user click (`1B`).
 * Applies 7-Day Catch-Up Lookback (with Hard Floor on synced/dismissed watermarks) compared
 * against the last 5 substantive Activity logs to deduplicate and catch missed cross-channel updates.
 */
export async function generateDealActivitySyncDraftForDeal(
  dealId: string,
  options?: { ignoreDismiss?: boolean }
): Promise<{ success: boolean; data?: ActivitySyncDraftCache; error?: string }> {
  const apiKey =
    process.env.GOOGLE_GEMINI_API_KEY ||
    process.env.GEMINI_API_KEY ||
    process.env.GOOGLE_API_KEY ||
    '';
  if (!apiKey.trim()) {
    return { success: false, error: 'GOOGLE_GEMINI_API_KEY is not configured.' };
  }

  const [ctx, status, intelligenceRow] = await Promise.all([
    buildDealIntelligenceContext(dealId, {
      scope: 'activity',
      includeSiblingDeals: true,
      includeBoundChannels: true,
    }),
    getDealActivitySyncStatusForDeal(dealId),
    prisma.dealIntelligenceState.findUnique({
      where: { opportunityId: dealId },
      select: { commercialSnapshotJson: true },
    }),
  ]);

  if (!ctx) return { success: false, error: 'Deal not found.' };

  const nowMs = Date.now();
  const stored = parseCachedSnapshot(intelligenceRow?.commercialSnapshotJson).activitySyncState;
  const ignoreDismiss = Boolean(options?.ignoreDismiss);
  const cutoffFor = (channel: ActivitySyncSourceChannel) =>
    computePerChannelDraftLookbackMs({
      channel,
      latestSubstantiveActivityAtIso: status.latestActivityAtIso,
      dismissedUntilIso: stored.dismissedUntilIso,
      syncedThroughByChannel: stored.syncedThroughByChannel,
      ignoreDismiss,
      nowMs,
    });
  const channelCutoffsMs = {
    LINE: cutoffFor('LINE'),
    WHATSAPP: cutoffFor('WHATSAPP'),
    GMAIL: cutoffFor('GMAIL'),
  };

  const verifiedDelta = await loadVerifiedCrossChannelDeltaForDeal({
    dealId: ctx.deal.id,
    companyId: ctx.deal.companyId,
    dealTopic: ctx.deal.topic,
    dealType: ctx.deal.type,
    siblingOpenDeals: ctx.siblingOpenDeals.map(
      (s) => `${s.topic}${s.stageName ? ` (${s.stageName})` : ''}`
    ),
    latestActivityAtIso: status.latestActivityAtIso,
    channelCutoffsMs,
    maxMessagesQuery: ACTIVITY_SYNC_MAX_MESSAGES_QUERY,
    maxPromptTurnsPerChannel: ACTIVITY_SYNC_MAX_PROMPT_TURNS,
    maxPromptCharsPerChannel: ACTIVITY_SYNC_MAX_PROMPT_CHARS,
    maxLineChars: ACTIVITY_SYNC_MAX_LINE_CHARS,
  });

  if (verifiedDelta.includedChannels.length === 0) {
    return {
      success: false,
      error: 'ไม่พบความเคลื่อนไหวใหม่ใน LINE / WhatsApp / Gmail ที่ยังไม่ได้อัปเดตในช่วง 14 วันที่ผ่านมา',
    };
  }

  const coreMemoryBlock = formatDealWorkingMemoryForPrompt(ctx.dealWorkingMemory);
  const substantiveActivities = ctx.activities
    .filter((a) => isSubstantiveSyncActivityLog(a.content))
    .slice(0, 5)
    .reverse();
  const recentActivitiesBlock = substantiveActivities
    .map((a) => {
      const replyNotes = a.replies
        .slice(-2)
        .map((r) => `  ↳ [${r.createdAt.toISOString().slice(0, 10)} · ${r.authorName}]: ${r.content.replace(/\s+/g, ' ').slice(0, 180)}`)
        .join('\n');
      return `- [${a.createdAt.toISOString().slice(0, 10)} · ${a.authorName}]: ${a.content
        .replace(/\s+/g, ' ')
        .slice(0, 260)}${replyNotes ? `\n${replyNotes}` : ''}`;
    })
    .join('\n');

  const { systemInstruction, prompt } = buildActivitySyncPromptInputs({
    dealTopic: ctx.deal.topic,
    dealType: ctx.deal.type,
    coreMemoryBlock,
    recentActivitiesBlock,
    verifiedDeltaBlock: verifiedDelta.promptBlock,
    todayThaiDisplay: ctx.timing.todayThaiDisplay,
    offSystemRefDetected: verifiedDelta.offSystemRefDetected,
  });

  const adapter = aiGateway.getAdapter('GOOGLE_GEMINI');
  let aiRes;
  try {
    aiRes = await adapter.generateStructured<ActivitySyncLlmResponse>({
      providerKey: 'GOOGLE_GEMINI',
      modelId: 'gemini-2.5-flash',
      usageFeature: 'deal_ai_overview',
      secretKey: apiKey,
      systemInstruction,
      prompt,
      schema: ACTIVITY_SYNC_DRAFT_SCHEMA,
      temperature: 0.2,
      maxOutputTokens: 650,
      timeoutMs: 25000,
    });
  } catch (err) {
    console.warn('[ACTIVITY-SYNC-DRAFT] gemini-2.5-flash failed, trying fallback:', err);
    aiRes = await adapter.generateStructured<ActivitySyncLlmResponse>({
      providerKey: 'GOOGLE_GEMINI',
      modelId: 'gemini-3.1-flash-lite',
      usageFeature: 'deal_ai_overview',
      secretKey: apiKey,
      systemInstruction,
      prompt,
      schema: ACTIVITY_SYNC_DRAFT_SCHEMA,
      temperature: 0.2,
      maxOutputTokens: 650,
      timeoutMs: 25000,
    });
  }

  const parsed = aiRes.data;
  const nowIso = new Date().toISOString();
  const validSources: ActivitySyncSourceChannel[] = (
    Array.isArray(parsed.sources) && parsed.sources.length > 0
      ? parsed.sources
      : verifiedDelta.includedChannels
  ).filter((s): s is ActivitySyncSourceChannel => s === 'LINE' || s === 'WHATSAPP' || s === 'GMAIL');

  const draft: ActivitySyncDraftCache = {
    cutoffIso: status.latestActivityAtIso,
    draftedThroughIso: status.latestExternalAtIso ?? nowIso,
    draftText: normalizeActivitySyncDraftText(parsed.draftText || ''),
    sources: validSources,
    isRelevantToDeal: parsed.isRelevantToDeal !== false && Boolean(parsed.draftText?.trim()),
    irrelevanceReason: parsed.irrelevanceReason?.trim() || null,
    hasSiblingWarning: Boolean(parsed.hasSiblingWarning && ctx.siblingOpenDeals.length > 0),
    hasOffSystemWarning: Boolean(parsed.hasOffSystemWarning || verifiedDelta.offSystemRefDetected),
    truncationNotice: formatActivitySyncTruncationNotice(verifiedDelta.truncatedChannels),
    siblingCount: ctx.siblingOpenDeals.length,
    unscannedMediaLabels: verifiedDelta.unscannedMediaLabels.slice(0, 6),
    generatedAtIso: nowIso,
  };

  await persistActivitySyncState(dealId, {
    dismissedUntilIso: ignoreDismiss && draft.isRelevantToDeal ? null : stored.dismissedUntilIso,
    syncedThroughByChannel: stored.syncedThroughByChannel,
    cachedDraft: draft,
  });

  return { success: true, data: draft };
}

export interface DismissedActivitySyncSnapshot {
  previousDismissedUntilIso: string | null;
  previousCachedDraft: ActivitySyncDraftCache | null;
}

export async function dismissDealActivitySyncDraftForDeal(
  dealId: string,
  dismissThroughIso?: string | null
): Promise<DismissedActivitySyncSnapshot> {
  const existingRow = await prisma.dealIntelligenceState.findUnique({
    where: { opportunityId: dealId },
    select: { commercialSnapshotJson: true },
  });
  const stored = parseCachedSnapshot(existingRow?.commercialSnapshotJson).activitySyncState;
  const previous: DismissedActivitySyncSnapshot = {
    previousDismissedUntilIso: stored.dismissedUntilIso,
    previousCachedDraft: stored.cachedDraft,
  };
  const nextCutoff =
    dismissThroughIso && Number.isFinite(Date.parse(dismissThroughIso))
      ? dismissThroughIso
      : new Date().toISOString();
  await persistActivitySyncState(dealId, {
    dismissedUntilIso: nextCutoff,
    syncedThroughByChannel: stored.syncedThroughByChannel,
    cachedDraft: null,
  });
  return previous;
}

export async function restoreDealActivitySyncDraftForDeal(
  dealId: string,
  previous: DismissedActivitySyncSnapshot
): Promise<void> {
  const existingRow = await prisma.dealIntelligenceState.findUnique({
    where: { opportunityId: dealId },
    select: { commercialSnapshotJson: true },
  });
  const stored = parseCachedSnapshot(existingRow?.commercialSnapshotJson).activitySyncState;
  await persistActivitySyncState(dealId, {
    dismissedUntilIso: previous.previousDismissedUntilIso,
    syncedThroughByChannel: stored.syncedThroughByChannel,
    cachedDraft: previous.previousCachedDraft,
  });
}

/**
 * Advances per-channel watermarks ONLY for the channels included in the posted draft
 * (so syncing LINE never masks unsynced Gmail/WhatsApp), and optionally clears the same
 * message batch across sibling open deals of the same company to eliminate Multi-Deal Spam.
 */
export async function clearDealActivitySyncAfterPostForDeal(
  dealId: string,
  options?: {
    syncedChannels?: ActivitySyncSourceChannel[];
    syncedThroughIso?: string | null;
    alsoClearSiblingDeals?: boolean;
  }
): Promise<void> {
  const [deal, existingRow] = await Promise.all([
    prisma.opportunity.findUnique({
      where: { id: dealId },
      select: { companyId: true },
    }),
    prisma.dealIntelligenceState.findUnique({
      where: { opportunityId: dealId },
      select: { commercialSnapshotJson: true },
    }),
  ]);
  const stored = parseCachedSnapshot(existingRow?.commercialSnapshotJson).activitySyncState;
  const channels =
    options?.syncedChannels && options.syncedChannels.length > 0
      ? options.syncedChannels
      : stored.cachedDraft?.sources ?? [];
  const throughIso =
    options?.syncedThroughIso && Number.isFinite(Date.parse(options.syncedThroughIso))
      ? options.syncedThroughIso
      : stored.cachedDraft?.draftedThroughIso ?? new Date().toISOString();

  const nextSyncedMap = mergeSyncedThroughByChannel(
    stored.syncedThroughByChannel,
    channels,
    throughIso
  );

  await persistActivitySyncState(dealId, {
    dismissedUntilIso: stored.dismissedUntilIso,
    syncedThroughByChannel: nextSyncedMap,
    cachedDraft: null,
  });

  if (options?.alsoClearSiblingDeals && deal?.companyId && channels.length > 0) {
    const siblings = await prisma.opportunity.findMany({
      where: { companyId: deal.companyId, status: 'OPEN', id: { not: dealId } },
      select: { id: true, aiIntelligence: { select: { commercialSnapshotJson: true } } },
      take: 20,
    });
    const throughMs = Date.parse(throughIso);
    await Promise.all(
      siblings.map(async (sib) => {
        const sibStored = parseCachedSnapshot(
          sib.aiIntelligence?.commercialSnapshotJson
        ).activitySyncState;
        const sibDraftMs = sibStored.cachedDraft?.draftedThroughIso
          ? Date.parse(sibStored.cachedDraft.draftedThroughIso)
          : 0;
        const keepDraft =
          sibStored.cachedDraft && Number.isFinite(sibDraftMs) && sibDraftMs > throughMs
            ? sibStored.cachedDraft
            : null;
        await persistActivitySyncState(sib.id, {
          dismissedUntilIso: sibStored.dismissedUntilIso,
          syncedThroughByChannel: mergeSyncedThroughByChannel(
            sibStored.syncedThroughByChannel,
            channels,
            throughIso
          ),
          cachedDraft: keepDraft,
        });
      })
    );
  }
}
