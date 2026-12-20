import type { AgentActionPlanDTO, AiOverviewScope } from "@/lib/ai-agent/types";
import type { AiDecisionOptionDTO } from "./decision-options";
import type { ProductionFlowSignalDTO } from "./production-flow-signals";

export type AiQueueUrgency = "CRITICAL" | "ACTION_NEEDED" | "WATCHING";

export type AiQueueReasonCode =
  | "PENDING_AI_PLAN"
  | "PRODUCTION_SALE_TURN"
  | "UNREPLIED_GMAIL"
  | "UNREPLIED_WHATSAPP"
  | "UNREPLIED_LINE"
  | "AI_CRITICAL_RISK"
  | "AI_WARNING_RISK"
  | "RED_OVERDUE"
  | "YELLOW_DUE_TODAY"
  | "PRODUCTION_SLA";

export interface AiQueueReason {
  code: AiQueueReasonCode;
  label: string;
  severity: "critical" | "warning" | "info";
}

export interface PipelineAiQueueCandidate {
  id: string;
  topic: string;
  companyId: string | null;
  companyName: string | null;
  stageName: string | null;
  ownerId: string;
  ownerName: string | null;
  value: number;
  currency: string;
  aiEnabled: boolean;
  hasPendingAiPlan: boolean;
  aiRiskLevel: "WARNING" | "CRITICAL" | null;
  unansweredGmail: boolean;
  unansweredWhatsapp: boolean;
  unansweredLine: boolean;
  latestCustomerMsgAt: string | null;
  isRedOverdue: boolean;
  isYellowDueToday: boolean;
  dueDate: string | null;
  progressCurrentStepTitle: string | null;
  progressSlaOverdue: boolean;
  productionFlow?: ProductionFlowSignalDTO | null;
  cachedHeadline: string | null;
  cachedClosingNote: string | null;
  cachedOverviewAt: string | null;
  cachedOverviewScope: AiOverviewScope | null;
  lastActivityAt?: string | null;
  updatedAt: string;
}

export interface PipelineAiQueueItemDTO {
  id: string;
  topic: string;
  companyId: string | null;
  companyName: string | null;
  stageName: string | null;
  ownerId: string;
  ownerName: string | null;
  value: number;
  currency: string;
  aiEnabled: boolean;
  hasPendingAiPlan: boolean;
  aiRiskLevel: "WARNING" | "CRITICAL" | null;
  urgency: AiQueueUrgency;
  priorityScore: number;
  reasons: AiQueueReason[];
  primaryTab: "activity" | "gmail" | "whatsapp" | "line";
  dueDate: string | null;
  latestCustomerMsgAt: string | null;
  progressCurrentStepTitle: string | null;
  productionFlow?: ProductionFlowSignalDTO | null;
  cachedHeadline: string | null;
  cachedClosingNote: string | null;
  cachedOverviewAt: string | null;
  cachedOverviewScope: AiOverviewScope | null;
  lastActivityAt?: string | null;
  updatedAt: string;
  /** Loaded on-demand when AI Manager drawer opens (?detail=1) */
  pendingPlan?: AgentActionPlanDTO | null;
  ownerOnLeaveToday?: boolean;
  ownerLeaveDates?: string[];
  decisionOptions?: AiDecisionOptionDTO[];
}

export interface PipelineAiQueueResponseDTO {
  generatedAt: string;
  totalTracked: number;
  actionRequiredCount: number;
  criticalCount: number;
  unrepliedChannelCount: number;
  pendingPlanCount: number;
  isCompanyHolidayToday?: boolean;
  viewerOnLeaveToday?: boolean;
  companyHolidays?: string[];
  items: PipelineAiQueueItemDTO[];
}

export function scorePipelineAiQueueCandidate(
  c: PipelineAiQueueCandidate
): PipelineAiQueueItemDTO {
  const reasons: AiQueueReason[] = [];
  let score = 0;

  if (c.hasPendingAiPlan) {
    score += 100;
    reasons.push({
      code: "PENDING_AI_PLAN",
      label: "Pending AI Plan",
      severity: "critical",
    });
  }

  if (c.unansweredGmail) {
    score += 80;
    reasons.push({
      code: "UNREPLIED_GMAIL",
      label: "Unreplied Gmail",
      severity: "critical",
    });
  }

  if (c.unansweredWhatsapp) {
    score += 80;
    reasons.push({
      code: "UNREPLIED_WHATSAPP",
      label: "Unreplied WhatsApp",
      severity: "critical",
    });
  }

  if (c.unansweredLine) {
    score += 75;
    reasons.push({
      code: "UNREPLIED_LINE",
      label: "Unreplied LINE",
      severity: "critical",
    });
  }

  if (c.aiRiskLevel === "CRITICAL") {
    score += 70;
    reasons.push({
      code: "AI_CRITICAL_RISK",
      label: "Critical Risk",
      severity: "critical",
    });
  } else if (c.aiRiskLevel === "WARNING") {
    score += 35;
    reasons.push({
      code: "AI_WARNING_RISK",
      label: "Risk Warning",
      severity: "warning",
    });
  }

  if (c.isRedOverdue) {
    score += 60;
    reasons.push({
      code: "RED_OVERDUE",
      label: "Overdue",
      severity: "warning",
    });
  } else if (c.isYellowDueToday) {
    score += 30;
    reasons.push({
      code: "YELLOW_DUE_TODAY",
      label: "Clear Today",
      severity: "warning",
    });
  }

  if (
    c.productionFlow?.actionTrigger === "NOTIFY_CUSTOMER_READY_DATE" ||
    c.productionFlow?.actionTrigger === "NOTIFY_CUSTOMER_RESCHEDULED"
  ) {
    score += 85;
    reasons.push({
      code: "PRODUCTION_SALE_TURN",
      label: c.productionFlow.statusLabel,
      severity: "critical",
    });
  } else if (c.productionFlow?.actionTrigger === "CUSTOMER_POSTPONE_SIGNAL") {
    score += 75;
    reasons.push({
      code: "PRODUCTION_SALE_TURN",
      label: "Customer Schedule Change",
      severity: "warning",
    });
  } else if (c.productionFlow?.actionTrigger === "SALE_OPEN_RESERVE_BOOKING") {
    score += 62;
    reasons.push({
      code: "PRODUCTION_SALE_TURN",
      label: "Start Production Flow",
      severity: "warning",
    });
  }

  if (c.progressSlaOverdue) {
    score += 55;
    reasons.push({
      code: "PRODUCTION_SLA",
      label: "Production SLA",
      severity: "warning",
    });
  }

  if (c.value > 0) {
    score += Math.min(15, Math.floor(Math.log10(c.value + 1) * 2));
  }

  const hasCriticalReason = reasons.some((r) => r.severity === "critical");
  const urgency: AiQueueUrgency = hasCriticalReason
    ? "CRITICAL"
    : reasons.length > 0
    ? "ACTION_NEEDED"
    : "WATCHING";

  const primaryTab: "activity" | "gmail" | "whatsapp" | "line" = c.unansweredGmail
    ? "gmail"
    : c.unansweredWhatsapp
    ? "whatsapp"
    : c.unansweredLine
    ? "line"
    : "activity";

  return {
    id: c.id,
    topic: c.topic,
    companyId: c.companyId,
    companyName: c.companyName,
    stageName: c.stageName,
    ownerId: c.ownerId,
    ownerName: c.ownerName,
    value: c.value,
    currency: c.currency,
    aiEnabled: c.aiEnabled,
    hasPendingAiPlan: c.hasPendingAiPlan,
    aiRiskLevel: c.aiRiskLevel,
    urgency,
    priorityScore: score,
    reasons,
    primaryTab,
    dueDate: c.dueDate,
    latestCustomerMsgAt: c.latestCustomerMsgAt,
    progressCurrentStepTitle: c.progressCurrentStepTitle,
    productionFlow: c.productionFlow ?? null,
    cachedHeadline: c.cachedHeadline,
    cachedClosingNote: c.cachedClosingNote,
    cachedOverviewAt: c.cachedOverviewAt,
    cachedOverviewScope: c.cachedOverviewScope,
    lastActivityAt: c.lastActivityAt ?? null,
    updatedAt: c.updatedAt,
  };
}

export function buildPipelineAiQueueResponse(
  candidates: PipelineAiQueueCandidate[],
  now: Date = new Date()
): PipelineAiQueueResponseDTO {
  const items = candidates
    .map(scorePipelineAiQueueCandidate)
    .sort((a, b) => {
      if (b.priorityScore !== a.priorityScore) return b.priorityScore - a.priorityScore;
      return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
    });

  let actionRequiredCount = 0;
  let criticalCount = 0;
  let unrepliedChannelCount = 0;
  let pendingPlanCount = 0;

  for (const item of items) {
    if (item.urgency !== "WATCHING") actionRequiredCount += 1;
    if (item.urgency === "CRITICAL") criticalCount += 1;
    if (item.hasPendingAiPlan) pendingPlanCount += 1;
    if (
      item.reasons.some(
        (r) =>
          r.code === "UNREPLIED_GMAIL" ||
          r.code === "UNREPLIED_WHATSAPP" ||
          r.code === "UNREPLIED_LINE"
      )
    ) {
      unrepliedChannelCount += 1;
    }
  }

  return {
    generatedAt: now.toISOString(),
    totalTracked: items.length,
    actionRequiredCount,
    criticalCount,
    unrepliedChannelCount,
    pendingPlanCount,
    items,
  };
}

const INTERNAL_PLACEHOLDER_ACCOUNTS = new Set(["general", "internal"]);

/**
 * Guards batch approval against accidentally sending duplicate external customer messages
 * when 2+ ready plans belong to the same customer Account (e.g., Humphrey ตู้7 & ตู้8).
 */
export function findSameAccountExternalReplyConflicts(
  items: ReadonlyArray<PipelineAiQueueItemDTO>
): Array<{ companyId: string; companyName: string; dealTopics: string[] }> {
  const byCompany = new Map<string, { companyName: string; dealTopics: string[] }>();
  for (const item of items) {
    if (!item.companyId || !item.companyName || !item.pendingPlan) continue;
    if (INTERNAL_PLACEHOLDER_ACCOUNTS.has(item.companyName.trim().toLowerCase())) continue;
    const hasPendingExternal = item.pendingPlan.steps.some(
      (s) => s.status === "PENDING" && s.actionType === "SEND_EXTERNAL_REPLY"
    );
    if (!hasPendingExternal) continue;
    const entry = byCompany.get(item.companyId) ?? {
      companyName: item.companyName,
      dealTopics: [],
    };
    entry.dealTopics.push(item.topic);
    byCompany.set(item.companyId, entry);
  }
  return Array.from(byCompany.entries())
    .filter(([, entry]) => entry.dealTopics.length >= 2)
    .map(([companyId, entry]) => ({
      companyId,
      companyName: entry.companyName,
      dealTopics: entry.dealTopics,
    }));
}
