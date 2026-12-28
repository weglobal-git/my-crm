import 'server-only';

import prisma from '@/lib/prisma';
import { fetchAccountGmailHistory } from '@/lib/gmail/account-gmail';
import {
  buildVerifiedCrossChannelDeltaBlock,
  type CrossChannelDeltaBucket,
  type CrossChannelRawMessage,
  type CrossChannelSourceKind,
  type CrossChannelTruncationInfo,
} from './cross-channel-core';
import {
  detectExternalOffSystemReferences,
  evaluateBoardCardGmailSync,
} from './activity-sync-core';
import { parseCachedSnapshot } from './overview/snapshot-codec';

const MAX_DELTA_MESSAGES_QUERY = 36;
const GMAIL_DELTA_TIMEOUT_MS = 2500;

/**
 * Loads bounded Delta Windows (up to 36 messages after `latestActivityAt` + 3 anchor messages)
 * across LINE, WhatsApp, and live Gmail ONLY for channels that actually have updates newer than
 * `latestActivityAt` (or recent messages when Activity is empty).
 */
export async function loadVerifiedCrossChannelDeltaForDeal(params: {
  dealId: string;
  companyId: string | null;
  dealTopic: string;
  dealType: string;
  siblingOpenDeals: readonly string[];
  connectedChannelLabels?: readonly string[];
  latestActivityAtIso: string | null;
  /** Optional per-channel cutoff overrides (ms) for 7-day Catch-Up Lookback with Hard Floor. */
  channelCutoffsMs?: Partial<Record<CrossChannelSourceKind, number>>;
  /** Override per-thread DB message fetch limit (default 36; Activity Sync passes 120). */
  maxMessagesQuery?: number;
  /** Override max prompt turns per channel after bubble merging (default 30; Activity Sync passes 60). */
  maxPromptTurnsPerChannel?: number;
  /** Override max prompt characters per channel (default 3800; Activity Sync passes 9000). */
  maxPromptCharsPerChannel?: number;
  /** Override max characters per merged line (default 260; Activity Sync passes 450). */
  maxLineChars?: number;
}): Promise<{
  promptBlock: string;
  unscannedMediaLabels: string[];
  includedChannels: Array<'LINE' | 'WHATSAPP' | 'GMAIL'>;
  truncatedChannels: CrossChannelTruncationInfo[];
  offSystemRefDetected: boolean;
}> {
  const maxMessagesQuery = params.maxMessagesQuery ?? MAX_DELTA_MESSAGES_QUERY;
  const latestActMs = params.latestActivityAtIso ? Date.parse(params.latestActivityAtIso) : 0;
  const defaultCutoffMs = Number.isFinite(latestActMs) && latestActMs > 0 ? latestActMs : 0;
  const resolveCutoffMs = (ch: CrossChannelSourceKind): number => {
    const ov = params.channelCutoffsMs?.[ch];
    return typeof ov === 'number' && Number.isFinite(ov) && ov >= 0 ? ov : defaultCutoffMs;
  };

  const threadOr = params.companyId
    ? [
        { pinnedOpportunityId: params.dealId },
        { platform: { in: ['LINE_GROUP', 'WHATSAPP_COEX'] as ('LINE_GROUP' | 'WHATSAPP_COEX')[] }, companyId: params.companyId },
      ]
    : [{ pinnedOpportunityId: params.dealId }];

  const [threads, gmailRes] = await Promise.all([
    prisma.channelThread.findMany({
      where: {
        status: 'ACTIVE',
        platform: { in: ['LINE_GROUP', 'WHATSAPP_COEX'] },
        OR: threadOr,
      },
      select: {
        id: true,
        platform: true,
        displayName: true,
        _count: { select: { messages: true } },
        messages: {
          orderBy: { occurredAt: 'desc' },
          take: maxMessagesQuery + 1,
          select: {
            occurredAt: true,
            direction: true,
            senderDisplayName: true,
            messageType: true,
            textContent: true,
            transcriptOrOcr: true,
          },
        },
      },
    }),
    params.companyId
      ? Promise.race([
          fetchAccountGmailHistory({
            companyId: params.companyId,
            dealId: params.dealId,
            maxPerMailbox: 8,
          }).catch(() => null),
          new Promise<null>((resolve) => setTimeout(() => resolve(null), GMAIL_DELTA_TIMEOUT_MS)),
        ])
      : Promise.resolve(null),
  ]);

  const buckets: CrossChannelDeltaBucket[] = [];

  for (const t of threads) {
    if (t.messages.length === 0) continue;
    const chKind: CrossChannelSourceKind = t.platform === 'LINE_GROUP' ? 'LINE' : 'WHATSAPP';
    const chCutoffMs = resolveCutoffMs(chKind);
    const latestMsgMs = t.messages[0]?.occurredAt?.getTime() ?? 0;
    if (chCutoffMs > 0 && latestMsgMs <= chCutoffMs + 60_000) {
      continue;
    }

    const hasQueryOverflow = t.messages.length > maxMessagesQuery;
    const overflowMsg = hasQueryOverflow ? t.messages[maxMessagesQuery] : null;
    const boundedRaw = hasQueryOverflow ? t.messages.slice(0, maxMessagesQuery) : t.messages;
    let queryOverflowCount = 0;
    if (
      overflowMsg &&
      (chCutoffMs <= 0 || overflowMsg.occurredAt.getTime() > chCutoffMs + 60_000)
    ) {
      const oldestKeptMs = boundedRaw[boundedRaw.length - 1]?.occurredAt?.getTime() ?? 0;
      if (oldestKeptMs > 0) {
        queryOverflowCount = await prisma.externalMessage.count({
          where: {
            threadId: t.id,
            occurredAt: {
              lt: new Date(oldestKeptMs),
              ...(chCutoffMs > 0 ? { gt: new Date(chCutoffMs + 60_000) } : {}),
            },
          },
        });
      }
    }

    // Keep all messages after cutoff + up to 3 anchor messages just before cutoff for continuity
    const chrono = [...boundedRaw].reverse();
    let sliced = chrono;
    if (chCutoffMs > 0) {
      const firstNewerIdx = chrono.findIndex((m) => m.occurredAt.getTime() > chCutoffMs);
      if (firstNewerIdx > 3) {
        sliced = chrono.slice(firstNewerIdx - 3);
      }
    }

    const mapped: CrossChannelRawMessage[] = sliced.map((m) => {
      const isMedia = m.messageType === 'IMAGE' || m.messageType === 'FILE' || m.messageType === 'AUDIO';
      const hasUnscanned = isMedia && !m.transcriptOrOcr;
      const body = [m.textContent?.trim(), m.transcriptOrOcr ? `[OCR]: ${m.transcriptOrOcr.trim()}` : '']
        .filter(Boolean)
        .join(' | ');
      const mediaLabel = hasUnscanned
        ? m.textContent?.trim() || `${t.platform === 'LINE_GROUP' ? 'LINE' : 'WhatsApp'} ${m.messageType} (${m.occurredAt.toISOString().slice(0, 10)})`
        : null;
      return {
        occurredAtIso: m.occurredAt.toISOString(),
        direction: m.direction,
        sender: m.senderDisplayName || (m.direction === 'INBOUND' ? 'Customer' : 'Staff'),
        messageType: m.messageType as CrossChannelRawMessage['messageType'],
        text: body || `[${m.messageType}]`,
        hasUnscannedMedia: hasUnscanned,
        mediaLabel,
      };
    });

    buckets.push({
      channel: t.platform === 'LINE_GROUP' ? 'LINE' : 'WHATSAPP',
      displayName: t.displayName || (t.platform === 'LINE_GROUP' ? 'LINE Group' : 'WhatsApp'),
      totalMessagesInChannel: t._count.messages,
      messages: mapped,
      cutoffMs: chCutoffMs,
      queryOverflowCount,
    });
  }

  const allGmailMsgs = gmailRes?.threads ? gmailRes.threads.flatMap((t) => t.messages) : [];
  if (allGmailMsgs.length > 0) {
    const gmailCutoffMs = resolveCutoffMs('GMAIL');
    const humanGmail = allGmailMsgs
      .filter((m) => !m.isAutomatedNoise)
      .sort((a, b) => Date.parse(a.date || '') - Date.parse(b.date || ''));
    const latestGmailMs = humanGmail.length > 0 ? Date.parse(humanGmail[humanGmail.length - 1].date || '') : 0;
    if (
      humanGmail.length > 0 &&
      (gmailCutoffMs <= 0 || (Number.isFinite(latestGmailMs) && latestGmailMs > gmailCutoffMs + 60_000))
    ) {
      const postCutoffGmail =
        gmailCutoffMs > 0
          ? humanGmail.filter((m) => Date.parse(m.date || '') > gmailCutoffMs + 60_000)
          : humanGmail;
      const gmailMax = params.maxMessagesQuery ? 15 : 10;
      const newerGmail =
        gmailCutoffMs > 0
          ? humanGmail.filter((m) => Date.parse(m.date || '') > gmailCutoffMs - 24 * 60 * 60 * 1000).slice(-gmailMax)
          : humanGmail.slice(-8);
      const gmailOverflow = Math.max(0, postCutoffGmail.length - newerGmail.length);
      if (newerGmail.length > 0) {
        buckets.push({
          channel: 'GMAIL',
          displayName: gmailRes?.matchedDomains?.[0] || 'Account Gmail',
          totalMessagesInChannel: humanGmail.length,
          cutoffMs: gmailCutoffMs,
          queryOverflowCount: gmailOverflow,
          messages: newerGmail.map((m) => {
            const hasAtt = Boolean(m.attachmentNames && m.attachmentNames.length > 0);
            return {
              occurredAtIso: m.date || new Date().toISOString(),
              direction: m.direction,
              sender: m.from || 'Email',
              messageType: 'EMAIL',
              text: `"${m.subject}" — ${(m.bodyText || m.snippet || '').slice(0, 220)}${
                hasAtt ? ` [Attachments: ${m.attachmentNames.join(', ')}]` : ''
              }`,
              hasUnscannedMedia: hasAtt,
              mediaLabel: hasAtt ? `Gmail attachment: ${m.attachmentNames.join(', ')}` : null,
            };
          }),
        });
      }
    }
  }

  const offSystemRefDetected = detectExternalOffSystemReferences(
    buckets.flatMap((b) => b.messages.map((m) => m.text))
  );

  const built = buildVerifiedCrossChannelDeltaBlock({
    dealTopic: params.dealTopic,
    dealType: params.dealType,
    siblingOpenDeals: params.siblingOpenDeals,
    connectedChannelLabels: params.connectedChannelLabels,
    latestActivityAtIso: params.latestActivityAtIso,
    buckets,
    maxMessagesPerChannel: params.maxPromptTurnsPerChannel,
    maxCharsPerChannel: params.maxPromptCharsPerChannel,
    maxLineChars: params.maxLineChars,
  });
  return { ...built, offSystemRefDetected };
}

/**
 * Resolves which open deals should show the purple AI Activity Sync star icon
 * due to Gmail updates newer than each deal's substantive Activity / Gmail watermark.
 */
export async function resolveBoardGmailSyncDealIds(
  latestGmailMsByCompanyId: Record<string, number>
): Promise<string[]> {
  const companyIds = Object.keys(latestGmailMsByCompanyId);
  if (companyIds.length === 0) return [];

  const openDeals = await prisma.opportunity.findMany({
    where: {
      companyId: { in: companyIds },
      status: 'OPEN',
      pipelineStageId: { not: null },
    },
    select: { id: true, companyId: true },
  });
  if (openDeals.length === 0) return [];

  const dealIds = openDeals.map((d) => d.id);
  const [latestActRows, intelRows] = await Promise.all([
    prisma.activityLog.groupBy({
      by: ['opportunityId'],
      where: {
        opportunityId: { in: dealIds },
        type: 'COMMENT',
        NOT: [
          { content: { startsWith: '[DUE DATE:' } },
          { content: { startsWith: '[TIER:0H]' } },
        ],
      },
      _max: { createdAt: true },
    }),
    prisma.dealIntelligenceState.findMany({
      where: { opportunityId: { in: dealIds } },
      select: { opportunityId: true, commercialSnapshotJson: true },
    }),
  ]);

  const actByDeal = new Map<string, string>();
  for (const r of latestActRows) {
    if (r._max.createdAt) actByDeal.set(r.opportunityId, r._max.createdAt.toISOString());
  }
  const stateByDeal = new Map(
    intelRows.map((r) => [
      r.opportunityId,
      parseCachedSnapshot(r.commercialSnapshotJson).activitySyncState,
    ])
  );

  const nowMs = Date.now();
  const matched: string[] = [];
  for (const deal of openDeals) {
    const gmailMs = deal.companyId ? latestGmailMsByCompanyId[deal.companyId] ?? 0 : 0;
    if (
      evaluateBoardCardGmailSync({
        latestGmailMs: gmailMs,
        latestActivityAtIso: actByDeal.get(deal.id) ?? null,
        storedState: stateByDeal.get(deal.id) ?? {
          dismissedUntilIso: null,
          syncedThroughByChannel: {},
          cachedDraft: null,
        },
        nowMs,
      })
    ) {
      matched.push(deal.id);
    }
  }
  return matched;
}
