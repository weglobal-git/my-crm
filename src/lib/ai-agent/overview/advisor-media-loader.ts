import 'server-only';

import prisma from '@/lib/prisma';
import { formatThaiTimestamp } from '../context-formatter';
import {
  buildDealMediaCatalog,
  type DealMediaCatalogEntry,
} from '../deal-media-core';

/**
 * Loads all verified images belonging strictly to `dealId` (Activity logs + replies,
 * Attachment records, and bound ExternalMessage images) so AI Mode can surface
 * real, non-hallucinated clickable photos on demand.
 */
export async function loadVerifiedDealMediaCatalog(
  dealId: string
): Promise<DealMediaCatalogEntry[]> {
  const [activityLogs, attachments, externalImages] = await Promise.all([
    prisma.activityLog.findMany({
      where: {
        opportunityId: dealId,
        OR: [
          { content: { contains: '[ATTACHMENT:' } },
          { replies: { some: { content: { contains: '[ATTACHMENT:' } } } },
        ],
      },
      orderBy: { createdAt: 'desc' },
      take: 60,
      select: {
        content: true,
        createdAt: true,
        user: { select: { name: true } },
        replies: {
          where: { content: { contains: '[ATTACHMENT:' } },
          orderBy: { createdAt: 'asc' },
          select: {
            content: true,
            createdAt: true,
            user: { select: { name: true } },
          },
        },
      },
    }),
    prisma.attachment.findMany({
      where: {
        opportunityId: dealId,
        cloudinaryUrl: { not: null },
        fileType: { startsWith: 'image/' },
      },
      orderBy: { createdAt: 'desc' },
      take: 60,
      select: {
        cloudinaryUrl: true,
        fileName: true,
        fileType: true,
        createdAt: true,
        uploader: { select: { name: true } },
      },
    }),
    prisma.externalMessage.findMany({
      where: {
        opportunityId: dealId,
        messageType: 'IMAGE',
        mediaUrl: { not: null },
      },
      orderBy: { occurredAt: 'desc' },
      take: 30,
      select: {
        mediaUrl: true,
        senderDisplayName: true,
        textContent: true,
        transcriptOrOcr: true,
        occurredAt: true,
        thread: { select: { platform: true } },
      },
    }),
  ]);

  const flatActivities: Array<{ content: string; dateThai: string; author: string }> = [];
  for (const log of activityLogs) {
    if (log.content.includes('[ATTACHMENT:')) {
      flatActivities.push({
        content: log.content,
        dateThai: formatThaiTimestamp(log.createdAt),
        author: log.user?.name || 'Team',
      });
    }
    for (const r of log.replies) {
      flatActivities.push({
        content: r.content,
        dateThai: formatThaiTimestamp(r.createdAt),
        author: r.user?.name || 'Team',
      });
    }
  }

  return buildDealMediaCatalog({
    activities: flatActivities,
    attachments: attachments.map((a) => ({
      cloudinaryUrl: a.cloudinaryUrl,
      fileName: a.fileName,
      fileType: a.fileType,
      dateThai: formatThaiTimestamp(a.createdAt),
      author: a.uploader?.name || 'Team',
    })),
    externalImages: externalImages.map((m) => ({
      mediaUrl: m.mediaUrl,
      platform: m.thread.platform === 'WHATSAPP_COEX' ? 'WHATSAPP' : 'LINE',
      dateThai: formatThaiTimestamp(m.occurredAt),
      author: m.senderDisplayName || 'Chat',
      caption: m.textContent || m.transcriptOrOcr || '',
    })),
  });
}
