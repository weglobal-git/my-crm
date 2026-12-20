import "server-only";

import prisma from "@/lib/prisma";
import { buildOpportunityAccessWhere } from "@/lib/access/pipeline-policy";
import type { PipelineActor } from "@/lib/pipeline-security";
import { fetchPipelineBoardGmailAlertCompanyIds } from "@/lib/gmail/account-gmail";
import { fetchRecentGmailSignalsByCompanyIds } from "@/lib/gmail/account-gmail-signals";
import { formatDateToDateKey } from "@/lib/business-days";
import { extractCachedOverviewHeadline } from "@/lib/ai-agent/overview/snapshot-codec";
import { serializePlan } from "@/lib/ai-agent/plan-serialization";
import { getCompanyHolidaysAction, getUserLeavesAction } from "@/lib/actions/holiday";
import {
  buildPipelineAiQueueResponse,
  type PipelineAiQueueCandidate,
  type PipelineAiQueueResponseDTO,
} from "./ai-queue-core";
import {
  buildDealDecisionOptions,
  type ChannelRecencySignal,
} from "./decision-options";
import { extractProductionFlowSignal } from "./production-flow-signals";

/**
 * 0-Token RBAC-Scoped Pipeline AI Manager Queue:
 * - Default (`includeDetail = false`): fast lean payload for the top-bar badge trigger.
 * - Detail (`includeDetail = true`, on Drawer open): attaches active PENDING Action Plans
 *   for inline 1-click triage plus holiday/leave flags (respecting company_day_offs & user_leaves).
 */
export async function getPipelineAiQueueForActor(
  actor: PipelineActor,
  options?: { includeDetail?: boolean }
): Promise<PipelineAiQueueResponseDTO> {
  const accessWhere = buildOpportunityAccessWhere(actor);
  const now = new Date();

  const deals = await prisma.opportunity.findMany({
    where: {
      AND: [
        accessWhere,
        {
          status: "OPEN",
          OR: [
            { aiEnabled: true },
            { hasPendingAiPlan: true },
            {
              progressFlow: { is: { status: "ACTIVE" } },
              progressBoardBucket: { not: "COMPLETED" },
            },
          ],
        },
      ],
    },
    orderBy: [{ hasPendingAiPlan: "desc" }, { updatedAt: "desc" }],
    take: 120,
    select: {
      id: true,
      topic: true,
      value: true,
      currency: true,
      dueDate: true,
      aiEnabled: true,
      hasPendingAiPlan: true,
      aiRiskLevel: true,
      progressBoardBucket: true,
      progressCurrentStepTitle: true,
      progressSlaDueAt: true,
      factoryConfirmedReadyDate: true,
      factoryReadyDateAcknowledgedAt: true,
      goodsLoadingDate: true,
      updatedAt: true,
      ownerId: true,
      progressFlow: {
        select: {
          status: true,
          steps: {
            orderBy: { order: "asc" },
            select: {
              order: true,
              code: true,
              title: true,
              status: true,
              boardBucket: true,
              slaDueAt: true,
              dataJson: true,
              ownerDepartment: { select: { name: true } },
            },
          },
        },
      },
      company: {
        select: {
          id: true,
          name: true,
          displayName: true,
          phone: true,
          email: true,
          contacts: {
            where: { isActive: true },
            take: 1,
            select: { phone: true, email: true },
          },
        },
      },
      stage: {
        select: { name: true },
      },
      owner: {
        select: { name: true },
      },
      aiIntelligence: {
        select: {
          summaryText: true,
          commercialSnapshotJson: true,
        },
      },
      pinnedChannelThreads: {
        where: {
          status: "ACTIVE",
          platform: { in: ["WHATSAPP_COEX", "LINE_GROUP"] },
        },
        select: {
          platform: true,
          pinnedOpportunityId: true,
          lastMessageAt: true,
          lastCustomerMessageAt: true,
          lastStaffMessageAt: true,
        },
      },
      activityLogs: {
        where: { parentId: null, type: "COMMENT" },
        orderBy: { createdAt: "desc" },
        take: 1,
        select: { createdAt: true },
      },
    },
  });

  const companyIds = Array.from(
    new Set(deals.map((d) => d.company?.id).filter((id): id is string => Boolean(id)))
  );

  const [companyThreads, gmailAlertCompanyIds] = await Promise.all([
    companyIds.length > 0
      ? prisma.channelThread.findMany({
          where: {
            companyId: { in: companyIds },
            status: "ACTIVE",
            platform: { in: ["WHATSAPP_COEX", "LINE_GROUP"] },
          },
          select: {
            companyId: true,
            platform: true,
            pinnedOpportunityId: true,
            lastMessageAt: true,
            lastCustomerMessageAt: true,
            lastStaffMessageAt: true,
          },
        })
      : Promise.resolve([]),
    companyIds.length > 0
      ? fetchPipelineBoardGmailAlertCompanyIds(companyIds).catch(() => [] as string[])
      : Promise.resolve([] as string[]),
  ]);

  const gmailAlertSet = new Set(gmailAlertCompanyIds);
  const companyThreadsByCompany = new Map<
    string,
    Array<{
      platform: string;
      pinnedOpportunityId: string | null;
      lastMessageAt: Date | null;
      lastCustomerMessageAt: Date | null;
      lastStaffMessageAt: Date | null;
    }>
  >();
  for (const t of companyThreads) {
    if (!t.companyId) continue;
    const list = companyThreadsByCompany.get(t.companyId) ?? [];
    list.push(t);
    companyThreadsByCompany.set(t.companyId, list);
  }

  const nowMs = now.getTime();
  const todayKey = formatDateToDateKey(now);
  const candidates: PipelineAiQueueCandidate[] = deals.map((d) => {
    const allThreads = [
      ...d.pinnedChannelThreads,
      ...(d.company?.id ? companyThreadsByCompany.get(d.company.id) ?? [] : []),
    ];

    let unansweredWhatsapp = false;
    let unansweredLine = false;
    let latestCustomerMs = 0;

    for (const t of allThreads) {
      const custMs = t.lastCustomerMessageAt ? t.lastCustomerMessageAt.getTime() : 0;
      const staffMs = t.lastStaffMessageAt ? t.lastStaffMessageAt.getTime() : 0;
      if (custMs > latestCustomerMs) latestCustomerMs = custMs;
      const isUnanswered = custMs > 0 && custMs > staffMs;
      if (isUnanswered && t.platform === "WHATSAPP_COEX") unansweredWhatsapp = true;
      if (isUnanswered && t.platform === "LINE_GROUP") unansweredLine = true;
    }

    const unansweredGmail = Boolean(d.company?.id && gmailAlertSet.has(d.company.id));
    const dueKey = d.dueDate ? formatDateToDateKey(d.dueDate) : null;
    const isDueToday = dueKey !== null && dueKey === todayKey;
    const isOverdueDueDate = dueKey !== null && dueKey < todayKey;
    const progressSlaOverdue = Boolean(
      d.progressSlaDueAt && d.progressSlaDueAt.getTime() < nowMs
    );

    const cachedMeta = extractCachedOverviewHeadline(
      d.aiIntelligence?.commercialSnapshotJson,
      d.aiIntelligence?.summaryText
    );
    const productionFlow = extractProductionFlowSignal({
      progressBoardBucket: d.progressBoardBucket,
      progressCurrentStepTitle: d.progressCurrentStepTitle,
      progressSlaDueAt: d.progressSlaDueAt,
      factoryConfirmedReadyDate: d.factoryConfirmedReadyDate,
      factoryReadyDateAcknowledgedAt: d.factoryReadyDateAcknowledgedAt,
      goodsLoadingDate: d.goodsLoadingDate,
      flowStatus: d.progressFlow?.status ?? null,
      steps: d.progressFlow?.steps.map((s) => ({
        order: s.order,
        code: s.code,
        title: s.title,
        status: s.status,
        boardBucket: s.boardBucket,
        slaDueAt: s.slaDueAt,
        dataJson: s.dataJson,
        ownerDepartmentName: s.ownerDepartment?.name ?? null,
      })),
      recentContextText: [cachedMeta.headline, cachedMeta.closingNote]
        .filter(Boolean)
        .join(" "),
      now,
    });
    const riskLevel =
      d.aiRiskLevel === "CRITICAL" || d.aiRiskLevel === "WARNING" ? d.aiRiskLevel : null;

    return {
      id: d.id,
      topic: d.topic,
      companyId: d.company?.id ?? null,
      companyName: d.company?.displayName || d.company?.name || null,
      stageName: d.stage?.name ?? null,
      ownerId: d.ownerId,
      ownerName: d.owner?.name ?? null,
      value: d.value ? Number(d.value) : 0,
      currency: d.currency || "THB",
      aiEnabled: d.aiEnabled,
      hasPendingAiPlan: d.hasPendingAiPlan,
      aiRiskLevel: riskLevel,
      unansweredGmail,
      unansweredWhatsapp,
      unansweredLine,
      latestCustomerMsgAt: latestCustomerMs > 0 ? new Date(latestCustomerMs).toISOString() : null,
      isRedOverdue: isOverdueDueDate,
      isYellowDueToday: isDueToday,
      dueDate: d.dueDate ? d.dueDate.toISOString() : null,
      progressCurrentStepTitle: d.progressCurrentStepTitle ?? null,
      progressSlaOverdue,
      productionFlow,
      cachedHeadline: cachedMeta.headline,
      cachedClosingNote: cachedMeta.closingNote,
      cachedOverviewAt: cachedMeta.generatedAt,
      cachedOverviewScope: cachedMeta.scope,
      lastActivityAt: d.activityLogs[0]?.createdAt
        ? d.activityLogs[0].createdAt.toISOString()
        : null,
      updatedAt: d.updatedAt.toISOString(),
    };
  });

  const baseResponse = buildPipelineAiQueueResponse(candidates, now);
  if (!options?.includeDetail) {
    return baseResponse;
  }

  const pendingDealIds = baseResponse.items
    .filter((i) => i.hasPendingAiPlan)
    .map((i) => i.id);

  const [pendingPlanRows, companyHolidays, userLeaves, gmailSignalsByCompany, siblingDealGroups] =
    await Promise.all([
      pendingDealIds.length > 0
        ? prisma.agentActionPlan.findMany({
            where: {
              opportunityId: { in: pendingDealIds },
              status: "PENDING",
            },
            orderBy: { createdAt: "desc" },
            include: {
              decidedBy: { select: { name: true } },
              steps: { orderBy: { stepOrder: "asc" } },
            },
          })
        : Promise.resolve([]),
      getCompanyHolidaysAction().catch(() => [] as string[]),
      getUserLeavesAction().catch(() => []),
      companyIds.length > 0
        ? fetchRecentGmailSignalsByCompanyIds(companyIds).catch(() => new Map())
        : Promise.resolve(new Map()),
      companyIds.length > 0
        ? prisma.opportunity.groupBy({
            by: ["companyId"],
            where: { status: "OPEN", companyId: { in: companyIds } },
            _count: { _all: true },
          })
        : Promise.resolve([]),
    ]);

  const pendingPlanByDealId = new Map<string, ReturnType<typeof serializePlan>>();
  for (const row of pendingPlanRows) {
    if (!pendingPlanByDealId.has(row.opportunityId)) {
      pendingPlanByDealId.set(row.opportunityId, serializePlan(row));
    }
  }

  const siblingCountByCompany = new Map<string, number>();
  for (const grp of siblingDealGroups) {
    if (grp.companyId) siblingCountByCompany.set(grp.companyId, grp._count._all);
  }

  const dealById = new Map(deals.map((d) => [d.id, d]));
  const leaveDatesByUserId = new Map<string, string[]>();
  const onLeaveTodayUserIds = new Set<string>();
  for (const leave of userLeaves) {
    const list = leaveDatesByUserId.get(leave.userId) ?? [];
    list.push(leave.dateStr);
    leaveDatesByUserId.set(leave.userId, list);
    if (leave.dateStr === todayKey) onLeaveTodayUserIds.add(leave.userId);
  }

  const enrichedItems = baseResponse.items.map((item) => {
    const dealRow = dealById.get(item.id);
    const allThreads = [
      ...(dealRow?.pinnedChannelThreads ?? []),
      ...(item.companyId ? companyThreadsByCompany.get(item.companyId) ?? [] : []),
    ];

    // Pick freshest WhatsApp thread (preferring pinned thread on this deal)
    const waThreads = allThreads
      .filter((t) => t.platform === "WHATSAPP_COEX" && (t.lastMessageAt || t.lastCustomerMessageAt))
      .sort((a, b) => {
        const aPinned = a.pinnedOpportunityId === item.id ? 1 : 0;
        const bPinned = b.pinnedOpportunityId === item.id ? 1 : 0;
        if (bPinned !== aPinned) return bPinned - aPinned;
        const aMs = (a.lastMessageAt || a.lastCustomerMessageAt)?.getTime() ?? 0;
        const bMs = (b.lastMessageAt || b.lastCustomerMessageAt)?.getTime() ?? 0;
        return bMs - aMs;
      });
    const bestWa = waThreads[0];
    const whatsappSignal: ChannelRecencySignal | null = bestWa
      ? {
          lastMessageAt: (bestWa.lastMessageAt || bestWa.lastCustomerMessageAt)?.toISOString() ?? null,
          lastCustomerMessageAt: bestWa.lastCustomerMessageAt?.toISOString() ?? null,
          isUnanswered: Boolean(
            bestWa.lastCustomerMessageAt &&
              bestWa.lastCustomerMessageAt.getTime() >
                (bestWa.lastStaffMessageAt?.getTime() ?? 0)
          ),
          isPinnedToDeal: bestWa.pinnedOpportunityId === item.id,
        }
      : null;

    const ownerLeaveDates = leaveDatesByUserId.get(item.ownerId) ?? [];
    const liveGmailSignal = item.companyId
      ? gmailSignalsByCompany.get(item.companyId) ?? null
      : null;

    // Fallback: if this card's cached AI snapshot already recorded real Gmail overview data, honor it
    const snapObj = dealRow?.aiIntelligence?.commercialSnapshotJson as
      | { scopedOverviews?: { gmail?: { generatedAt?: string; highlightedPhrase?: string } } }
      | null
      | undefined;
    const cachedGmailMeta = snapObj?.scopedOverviews?.gmail;
    const fallbackCustomerEmail =
      dealRow?.company?.email || dealRow?.company?.contacts?.[0]?.email || null;
    const gmailSignal =
      liveGmailSignal ??
      (cachedGmailMeta?.generatedAt && fallbackCustomerEmail
        ? {
            latestDateIso: cachedGmailMeta.generatedAt,
            latestSubject: item.topic,
            isUnanswered: false,
            customerEmail: fallbackCustomerEmail,
            threadId: null,
            mailboxSlot: "primary" as const,
          }
        : null);

    const siblingOpenDealCount = item.companyId
      ? siblingCountByCompany.get(item.companyId) ?? 1
      : 1;
    const companyPhone =
      dealRow?.company?.phone || dealRow?.company?.contacts?.[0]?.phone || null;

    const decisionOptions = buildDealDecisionOptions({
      dealTopic: item.topic,
      cachedClosingNote: item.cachedClosingNote,
      cachedHeadline: item.cachedHeadline,
      lastActivityAt: item.lastActivityAt ?? null,
      siblingOpenDealCount,
      whatsapp: whatsappSignal,
      gmail: gmailSignal,
      companyPhone,
      productionFlow: item.productionFlow ?? null,
      isWatchingOnly: item.urgency === "WATCHING",
      companyHolidays,
      ownerLeaveDates,
      now,
    });

    return {
      ...item,
      pendingPlan: pendingPlanByDealId.get(item.id) ?? null,
      ownerOnLeaveToday: onLeaveTodayUserIds.has(item.ownerId),
      ownerLeaveDates,
      decisionOptions,
    };
  });

  return {
    ...baseResponse,
    isCompanyHolidayToday: companyHolidays.includes(todayKey),
    viewerOnLeaveToday: onLeaveTodayUserIds.has(actor.id),
    companyHolidays,
    items: enrichedItems,
  };
}
