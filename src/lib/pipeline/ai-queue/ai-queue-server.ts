import "server-only";

import prisma from "@/lib/prisma";
import { buildOpportunityAccessWhere } from "@/lib/access/pipeline-policy";
import type { PipelineActor } from "@/lib/pipeline-security";
import { fetchPipelineBoardGmailAlertCompanyIds } from "@/lib/gmail/account-gmail";
import { formatDateToDateKey } from "@/lib/business-days";
import { extractCachedOverviewHeadline } from "@/lib/ai-agent/overview/snapshot-codec";
import {
  buildPipelineAiQueueResponse,
  type PipelineAiQueueCandidate,
  type PipelineAiQueueResponseDTO,
} from "./ai-queue-core";

/**
 * 0-Token RBAC-Scoped Pipeline AI Action Queue:
 * Queries only OPEN deals visible to `actor` with `aiEnabled = true` OR `hasPendingAiPlan = true`,
 * combines deterministic DB signals (overdue, channel alerts, SLA, pending AI plan) with cached
 * DealIntelligenceState summaries (never invokes Gemini on open).
 */
export async function getPipelineAiQueueForActor(
  actor: PipelineActor
): Promise<PipelineAiQueueResponseDTO> {
  const accessWhere = buildOpportunityAccessWhere(actor);
  const now = new Date();

  const deals = await prisma.opportunity.findMany({
    where: {
      AND: [
        accessWhere,
        {
          status: "OPEN",
          OR: [{ aiEnabled: true }, { hasPendingAiPlan: true }],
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
      progressCurrentStepTitle: true,
      progressSlaDueAt: true,
      updatedAt: true,
      ownerId: true,
      company: {
        select: { id: true, name: true, displayName: true },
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
          lastCustomerMessageAt: true,
          lastStaffMessageAt: true,
        },
      },
    },
  });

  const companyIds = Array.from(
    new Set(deals.map((d) => d.company?.id).filter((id): id is string => Boolean(id)))
  );

  // Also check company-level active WA/LINE threads + 2-minute cached Gmail unread detector in parallel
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
      cachedHeadline: cachedMeta.headline,
      cachedClosingNote: cachedMeta.closingNote,
      cachedOverviewAt: cachedMeta.generatedAt,
      cachedOverviewScope: cachedMeta.scope,
      updatedAt: d.updatedAt.toISOString(),
    };
  });

  return buildPipelineAiQueueResponse(candidates, now);
}
