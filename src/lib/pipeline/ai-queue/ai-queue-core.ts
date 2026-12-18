import type { AiOverviewScope } from "@/lib/ai-agent/types";

export type AiQueueUrgency = "CRITICAL" | "ACTION_NEEDED" | "WATCHING";

export type AiQueueReasonCode =
  | "PENDING_AI_PLAN"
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
  cachedHeadline: string | null;
  cachedClosingNote: string | null;
  cachedOverviewAt: string | null;
  cachedOverviewScope: AiOverviewScope | null;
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
  cachedHeadline: string | null;
  cachedClosingNote: string | null;
  cachedOverviewAt: string | null;
  cachedOverviewScope: AiOverviewScope | null;
  updatedAt: string;
}

export interface PipelineAiQueueResponseDTO {
  generatedAt: string;
  totalTracked: number;
  actionRequiredCount: number;
  criticalCount: number;
  unrepliedChannelCount: number;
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

  if (c.progressSlaOverdue) {
    score += 55;
    reasons.push({
      code: "PRODUCTION_SLA",
      label: "Production SLA",
      severity: "warning",
    });
  }

  // Deterministic tie-breaker for higher-value deals (capped at +15 so urgency always wins)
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
    cachedHeadline: c.cachedHeadline,
    cachedClosingNote: c.cachedClosingNote,
    cachedOverviewAt: c.cachedOverviewAt,
    cachedOverviewScope: c.cachedOverviewScope,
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

  for (const item of items) {
    if (item.urgency !== "WATCHING") actionRequiredCount += 1;
    if (item.urgency === "CRITICAL") criticalCount += 1;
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
    items,
  };
}
