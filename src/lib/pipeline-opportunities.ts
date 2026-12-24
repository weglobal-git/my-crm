import 'server-only';

import type { Prisma } from '@prisma/client';
import prisma from '@/lib/prisma';
import { getOpportunityAccessWhere, type PipelineActor } from '@/lib/pipeline-security';

import {
  pipelineCardSelect,
  operationsCardSelect,
  type KanbanCardDTO,
  type PipelineCardChannelAlerts,
  type PipelineCardDTO,
  type OperationsCardDTO,
} from './pipeline-card-dto';
import { isCourtesyOnlyMessage } from '@/lib/inbox/account-inbox-core';
import { hasAnyMenuPermission } from '@/lib/access/menu-guard';
import { recordPipelineActionMetric } from './pipeline-action-telemetry';
import { getAccountTargetPaceMap } from '@/lib/target-pace-server';

import { toBangkokDateParts, createBangkokDate, isDueDateFulfilled } from './business-days';
import { buildPrismaTokenSearchWhere } from './smart-search';

export { isDueDateFulfilled };
export const pipelineOpportunitySelect = pipelineCardSelect;
export { operationsCardSelect };
export type { KanbanCardDTO, PipelineCardDTO, OperationsCardDTO };

/**
 * Builds the authoritative server SQL search where clause for Pipeline.
 * Single token -> flat OR (100% SQL parity); Multi-token -> AND of per-token OR across all fields.
 * Matches: topic, company legal name, company displayName, deal owner name, invoiceId, and reserveId.
 */
export function buildPipelineSearchWhere(searchQuery?: string): Prisma.OpportunityWhereInput {
  const clause = buildPrismaTokenSearchWhere<Prisma.OpportunityWhereInput>(
    searchQuery,
    (token) => [
      { topic: { contains: token, mode: 'insensitive' } },
      { company: { name: { contains: token, mode: 'insensitive' } } },
      { company: { displayName: { contains: token, mode: 'insensitive' } } },
      { owner: { name: { contains: token, mode: 'insensitive' } } },
      { invoiceId: { contains: token, mode: 'insensitive' } },
      { reserveId: { contains: token, mode: 'insensitive' } },
    ]
  );
  return clause ?? {};
}

export async function getPipelineOpportunitiesListForActor(
  actor: PipelineActor,
  tab: string,
  searchQuery?: string,
  limit?: number,
  options?: { operationsOnly?: boolean },
): Promise<{ data: KanbanCardDTO[]; dbDurationMs: number; totalDurationMs: number }> {
  const startedAt = performance.now();
  const isCompleted = tab === 'completed';
  const useOperationsSelect =
    options?.operationsOnly !== undefined
      ? options.operationsOnly
      : actor.role !== 'ADMIN' &&
        !(await hasAnyMenuPermission(actor.id, actor.role, ['pipeline.activity']));

  const where: Prisma.OpportunityWhereInput = {
    ...getOpportunityAccessWhere(actor),
    status: isCompleted
      ? { in: ['WON', 'LOST', 'COMPLETED', 'CANCELLED'] }
      : 'OPEN',
    ...(isCompleted ? {} : { pipelineStageId: { not: null } }),
    // Operations Matrix Board (Factory / Warehouse) ONLY displays cards where Production Flow has been started
    ...(useOperationsSelect
      ? {
          progressFlow: isCompleted
            ? { isNot: null }
            : { is: { status: 'ACTIVE' } },
        }
      : {}),
  };

  if (searchQuery) {
    const searchWhere = buildPipelineSearchWhere(searchQuery);
    if (searchWhere.OR || searchWhere.AND) {
      where.AND = [searchWhere];
    }
  }

  // For completed archive, default page 1 limit is 20.
  // For active board, Kanban requires all active deals across stages to calculate
  // column cards, stage revenue totals, and client-side searching accurately.
  // We do not hard-cap active cards without a stage-level pagination or virtualization contract.
  const effectiveLimit = limit !== undefined ? limit : (isCompleted ? 20 : undefined);

  const dbStart = performance.now();
  const data = useOperationsSelect
    ? await prisma.opportunity.findMany({
        ...(process.env.NODE_ENV === 'production' ? { relationLoadStrategy: 'join' as const } : {}),
        where,
        select: operationsCardSelect,
        orderBy: isCompleted
          ? [{ closedAt: { sort: 'desc' as const, nulls: 'last' as const } }, { id: 'desc' as const }]
          : { updatedAt: 'desc' as const },
        take: effectiveLimit,
      })
    : await prisma.opportunity.findMany({
        // `npm run build` regenerates Prisma Client. A running dev process can
        // retain the older client in memory until it is restarted.
        ...(process.env.NODE_ENV === 'production' ? { relationLoadStrategy: 'join' as const } : {}),
        where,
        select: pipelineOpportunitySelect,
        orderBy: isCompleted
          ? [{ closedAt: { sort: 'desc' as const, nulls: 'last' as const } }, { id: 'desc' as const }]
          : { updatedAt: 'desc' as const },
        take: effectiveLimit,
      });
  const cards = data as unknown as KanbanCardDTO[];

  // Batched zero-N+1 channel action alerts (WhatsApp/LINE unanswered + linked Gmail unread).
  // Runs strictly on active Sales boards (~5-10ms DB-only; live Gmail check hydrates async via SWR).
  if (!isCompleted && !useOperationsSelect && cards.length > 0) {
    const dealIds = cards.map((c) => c.id);
    const companyIds = Array.from(
      new Set(
        cards
          .map((c) => c.company?.id)
          .filter((id): id is string => Boolean(id))
      )
    );

    const threadWhereOr: Prisma.ChannelThreadWhereInput[] = [];
    if (dealIds.length > 0) threadWhereOr.push({ pinnedOpportunityId: { in: dealIds } });
    if (companyIds.length > 0) threadWhereOr.push({ companyId: { in: companyIds } });

    const canSeeTargetPace =
      actor.role === 'ADMIN' ||
      (await hasAnyMenuPermission(actor.id, actor.role, [
        'pipeline.information',
        'contact.sale_target',
      ]));

    const [activeThreads, unreadExportEntities, targetPaceMap] = await Promise.all([
      threadWhereOr.length > 0
        ? prisma.channelThread.findMany({
            where: {
              status: 'ACTIVE',
              platform: { in: ['WHATSAPP_COEX', 'LINE_GROUP'] },
              lastCustomerMessageAt: { not: null },
              OR: threadWhereOr,
            },
            select: {
              platform: true,
              companyId: true,
              pinnedOpportunityId: true,
              lastCustomerMessageAt: true,
              lastStaffMessageAt: true,
              messages: {
                where: { direction: 'INBOUND', senderType: 'CUSTOMER' },
                orderBy: { occurredAt: 'desc' },
                take: 5,
                select: { occurredAt: true, textContent: true, messageType: true },
              },
            },
          })
        : Promise.resolve([]),
      companyIds.length > 0
        ? prisma.exportEntity.findMany({
            where: {
              crmCompanyId: { in: companyIds },
              hasUnreadReply: true,
            },
            select: { crmCompanyId: true },
          })
        : Promise.resolve([]),
      canSeeTargetPace && companyIds.length > 0
        ? getAccountTargetPaceMap(companyIds)
        : Promise.resolve(new Map()),
    ]);

    const waDealIds = new Set<string>();
    const waCompanyIds = new Set<string>();
    const lineDealIds = new Set<string>();
    const lineCompanyIds = new Set<string>();

    for (const t of activeThreads) {
      const custMs = t.lastCustomerMessageAt ? t.lastCustomerMessageAt.getTime() : 0;
      const staffMs = t.lastStaffMessageAt ? t.lastStaffMessageAt.getTime() : 0;
      if (custMs <= staffMs) continue;

      const hasActionable = t.messages.some(
        (m) =>
          m.occurredAt.getTime() > staffMs &&
          !isCourtesyOnlyMessage(m.textContent, m.messageType)
      );
      if (!hasActionable) continue;

      if (t.platform === 'WHATSAPP_COEX') {
        if (t.pinnedOpportunityId) waDealIds.add(t.pinnedOpportunityId);
        if (t.companyId) waCompanyIds.add(t.companyId);
      } else if (t.platform === 'LINE_GROUP') {
        if (t.pinnedOpportunityId) lineDealIds.add(t.pinnedOpportunityId);
        if (t.companyId) lineCompanyIds.add(t.companyId);
      }
    }

    const gmailCompanyIds = new Set(
      unreadExportEntities
        .map((e) => e.crmCompanyId)
        .filter((id): id is string => Boolean(id))
    );

    if (
      waDealIds.size > 0 ||
      waCompanyIds.size > 0 ||
      lineDealIds.size > 0 ||
      lineCompanyIds.size > 0 ||
      gmailCompanyIds.size > 0
    ) {
      for (const card of cards) {
        const cid = card.company?.id || '';
        const alerts: PipelineCardChannelAlerts = {};
        if (cid && gmailCompanyIds.has(cid)) alerts.gmail = true;
        if (waDealIds.has(card.id) || (cid && waCompanyIds.has(cid))) alerts.whatsapp = true;
        if (lineDealIds.has(card.id) || (cid && lineCompanyIds.has(cid))) alerts.line = true;
        if (alerts.gmail || alerts.whatsapp || alerts.line) {
          card.channelAlerts = alerts;
        }
      }
    }
    if (targetPaceMap.size > 0) {
      for (const card of cards) {
        if (card.type !== 'SALES_DEAL') continue;
        const cid = card.company?.id;
        if (!cid) continue;
        const pace = targetPaceMap.get(cid);
        if (pace) {
          card.companyTargetPace = pace;
        }
      }
    }
  }

  const dbDurationMs = performance.now() - dbStart;
  const totalDurationMs = performance.now() - startedAt;

  return { data: cards, dbDurationMs, totalDurationMs };
}

export async function getPipelineOpportunitiesForActor(
  actor: PipelineActor,
  tab: string,
  searchQuery?: string,
  limit?: number,
) {
  const isCompleted = tab === 'completed';
  const { data, dbDurationMs, totalDurationMs } = await getPipelineOpportunitiesListForActor(
    actor,
    tab,
    searchQuery,
    limit
  );

  const serialized = JSON.stringify(data);
  const payloadBytes = Buffer.byteLength(serialized, 'utf8');
  if (!isCompleted && payloadBytes > 1_500_000) {
    console.warn(`[PIPELINE_PAYLOAD_WARNING] Active board payload size (${payloadBytes} bytes, ${data.length} deals) exceeded 1.5MB budget for user ${actor.id}`);
  }

  recordPipelineActionMetric({
    action: 'getPipelineOpportunities',
    role: actor.role,
    status: 'SUCCESS',
    durationMs: totalDurationMs,
    dbDurationMs,
    payloadSizeBytes: payloadBytes,
  });

  return serialized;
}

/**
 * Maintenance helper to batch clean up legacy fulfilled due dates.
 * This is designed for governed background/cron jobs, NEVER interactive board reads.
 */
export async function maintainFulfilledDueDates(): Promise<number> {
  const nowParts = toBangkokDateParts(new Date());
  const endOfTodayBangkok = createBangkokDate(
    nowParts.year,
    nowParts.month,
    nowParts.date,
    23,
    59,
    59,
    999
  );

  const candidates = await prisma.opportunity.findMany({
    where: {
      dueDate: { lte: endOfTodayBangkok },
    },
    select: {
      id: true,
      dueDate: true,
      activityLogs: {
        where: {
          parentId: null,
          type: 'COMMENT',
          NOT: [
            { content: { startsWith: '[DUE DATE:' } },
            { content: { startsWith: '[URGENT_' } },
            { content: { startsWith: '[TIER:0H]' } },
          ],
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 1,
        select: { createdAt: true },
      },
    },
  });

  const expiredFulfilledIds: string[] = [];
  for (const opp of candidates) {
    if (opp.dueDate && opp.activityLogs.length > 0) {
      if (isDueDateFulfilled(opp.dueDate, opp.activityLogs[0].createdAt)) {
        expiredFulfilledIds.push(opp.id);
      }
    }
  }

  if (expiredFulfilledIds.length > 0) {
    const res = await prisma.opportunity.updateMany({
      where: { id: { in: expiredFulfilledIds } },
      data: { dueDate: null },
    });
    console.info(`[PIPELINE-MAINTENANCE] Cleared ${res.count} fulfilled due dates.`);
    return res.count;
  }
  return 0;
}
