import 'server-only';

import prisma from '@/lib/prisma';
import { fetchAccountGmailHistory } from '@/lib/gmail/account-gmail';
import {
  buildVerifiedCrossChannelDeltaBlock,
  type CrossChannelDeltaBucket,
  type CrossChannelRawMessage,
  type CrossChannelSourceKind,
} from './cross-channel-core';
import { detectExternalOffSystemReferences } from './activity-sync-core';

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
}): Promise<{
  promptBlock: string;
  unscannedMediaLabels: string[];
  includedChannels: Array<'LINE' | 'WHATSAPP' | 'GMAIL'>;
  offSystemRefDetected: boolean;
}> {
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
          take: MAX_DELTA_MESSAGES_QUERY,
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

    // Keep all messages after cutoff + up to 3 anchor messages just before cutoff for continuity
    const chrono = [...t.messages].reverse();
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
      const newerGmail = gmailCutoffMs > 0
        ? humanGmail.filter((m) => Date.parse(m.date || '') > gmailCutoffMs - 24 * 60 * 60 * 1000).slice(-10)
        : humanGmail.slice(-8);
      if (newerGmail.length > 0) {
        buckets.push({
          channel: 'GMAIL',
          displayName: gmailRes?.matchedDomains?.[0] || 'Account Gmail',
          totalMessagesInChannel: humanGmail.length,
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
  });
  return { ...built, offSystemRefDetected };
}
