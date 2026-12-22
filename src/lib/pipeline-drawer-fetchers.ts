import type { ActivityLogPage } from "@/lib/pipeline-activity-cache";
import type {
  AgentLearningRuleDTO,
  AiOverviewScope,
  DealAiOverviewDTO,
} from "@/lib/ai-agent/types";
import type { PipelineAiQueueResponseDTO } from "@/lib/pipeline/ai-queue/ai-queue-core";
import type {
  AccountGmailHistoryResponse,
  AccountGmailStatusResponse,
} from "@/lib/gmail/account-gmail-core";
import type {
  AccountChatInboxResponse,
  ChatInboxChannel,
  DealChannelSummaryDTO,
} from "@/lib/inbox/account-inbox-core";
import type { DealProgressResponse } from "@/lib/actions/progress-flow";
import type { OpportunitySharedMediaResult } from "@/lib/actions/opportunity";
import type {
  getAccountOverview,
  OverviewCompanyLog,
  OverviewContactLog,
} from "@/lib/actions/contact";
import type { CompanySaleTargetDTO } from "@/lib/actions/sales-target";
import type { getAllUsers } from "@/lib/actions/users";

export type AccountOverviewResult = Awaited<ReturnType<typeof getAccountOverview>>;
export type CrmUsersDirectoryResult = Awaited<ReturnType<typeof getAllUsers>>;

async function fetchDrawerJson<T>(url: string): Promise<T> {
  const res = await fetch(url, {
    method: "GET",
    credentials: "same-origin",
  });

  const payload = await res.json().catch(() => null);
  if (!res.ok) {
    const serverErr =
      payload && typeof payload === "object" && "error" in payload && typeof payload.error === "string"
        ? payload.error
        : res.status === 401
        ? "Unauthorized"
        : res.status === 403
        ? "Forbidden"
        : `Request failed (${res.status})`;
    throw new Error(serverErr);
  }
  return payload as T;
}

export async function fetchDealActivityLogs(
  dealId: string,
  limit = 10,
  cursor?: string,
  type?: "COMMENT" | "SYSTEM_UPDATE"
): Promise<ActivityLogPage> {
  const params = new URLSearchParams({ dealId, limit: String(limit) });
  if (cursor) params.set("cursor", cursor);
  if (type) params.set("type", type);
  return fetchDrawerJson<ActivityLogPage>(
    `/api/pipeline/drawer/activity?${params.toString()}`
  );
}

export async function fetchDealAiOverview(
  dealId: string,
  options?: { forceRefresh?: boolean; cacheOnly?: boolean; scope?: AiOverviewScope }
): Promise<{ success: boolean; data?: DealAiOverviewDTO | null; cacheHit?: boolean; error?: string }> {
  const params = new URLSearchParams({ dealId });
  if (options?.forceRefresh) params.set("forceRefresh", "1");
  if (options?.cacheOnly) params.set("cacheOnly", "1");
  if (options?.scope && options.scope !== "activity") {
    params.set("scope", options.scope);
  }
  try {
    return await fetchDrawerJson<{
      success: boolean;
      data?: DealAiOverviewDTO | null;
      cacheHit?: boolean;
      error?: string;
    }>(`/api/pipeline/drawer/ai-overview?${params.toString()}`);
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : "Failed to load AI Overview",
    };
  }
}

export async function fetchDealChannelSummaryGet(input: {
  dealId: string;
  companyId?: string | null;
}): Promise<DealChannelSummaryDTO> {
  const params = new URLSearchParams({ dealId: input.dealId });
  if (input.companyId) params.set("companyId", input.companyId);
  return fetchDrawerJson<DealChannelSummaryDTO>(
    `/api/pipeline/drawer/channel-summary?${params.toString()}`
  );
}

export async function fetchAccountGmailStatusGet(): Promise<{
  success: boolean;
  data?: AccountGmailStatusResponse;
  error?: string;
}> {
  try {
    return await fetchDrawerJson<{
      success: boolean;
      data?: AccountGmailStatusResponse;
      error?: string;
    }>("/api/pipeline/drawer/gmail-status");
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : "Failed to load Gmail status",
    };
  }
}

export async function fetchAccountGmailHistoryGet(input: {
  companyId: string;
  dealId?: string | null;
  keyword?: string | null;
  forceRefresh?: boolean;
}): Promise<{
  success: boolean;
  data?: AccountGmailHistoryResponse;
  error?: string;
}> {
  const params = new URLSearchParams({ companyId: input.companyId });
  if (input.dealId) params.set("dealId", input.dealId);
  if (input.keyword?.trim()) params.set("keyword", input.keyword.trim());
  if (input.forceRefresh) params.set("refresh", "1");
  try {
    return await fetchDrawerJson<{
      success: boolean;
      data?: AccountGmailHistoryResponse;
      error?: string;
    }>(`/api/pipeline/drawer/inbox-gmail?${params.toString()}`);
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : "Failed to load Gmail history",
    };
  }
}

export async function fetchAccountChatInboxGet(input: {
  companyId?: string | null;
  dealId?: string | null;
  channel: ChatInboxChannel;
  forceSync?: boolean;
  beforeOccurredAt?: string | null;
  threadId?: string | null;
  limit?: number;
}): Promise<{
  success: boolean;
  data?: AccountChatInboxResponse;
  error?: string;
}> {
  const params = new URLSearchParams({ channel: input.channel });
  if (input.companyId) params.set("companyId", input.companyId);
  if (input.dealId) params.set("dealId", input.dealId);
  if (input.forceSync) params.set("sync", "1");
  if (input.beforeOccurredAt) params.set("before", input.beforeOccurredAt);
  if (input.threadId) params.set("threadId", input.threadId);
  if (input.limit) params.set("limit", String(input.limit));
  try {
    return await fetchDrawerJson<{
      success: boolean;
      data?: AccountChatInboxResponse;
      error?: string;
    }>(`/api/pipeline/drawer/inbox-chat?${params.toString()}`);
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : "Failed to load chat inbox",
    };
  }
}

export async function fetchAccountOverviewGet(
  companyId: string
): Promise<AccountOverviewResult> {
  const params = new URLSearchParams({ companyId });
  return fetchDrawerJson<AccountOverviewResult>(
    `/api/pipeline/drawer/account-overview?${params.toString()}`
  );
}

export async function fetchCompanySystemLogsGet(
  companyId: string
): Promise<OverviewCompanyLog[]> {
  const params = new URLSearchParams({ companyId });
  return fetchDrawerJson<OverviewCompanyLog[]>(
    `/api/pipeline/drawer/account-logs?${params.toString()}`
  );
}

export async function fetchContactSystemLogsGet(
  contactId: string
): Promise<OverviewContactLog[]> {
  const params = new URLSearchParams({ contactId });
  return fetchDrawerJson<OverviewContactLog[]>(
    `/api/pipeline/drawer/contact-logs?${params.toString()}`
  );
}

export async function fetchCompanySaleTargetsGet(
  companyId: string
): Promise<CompanySaleTargetDTO[]> {
  const params = new URLSearchParams({ companyId });
  return fetchDrawerJson<CompanySaleTargetDTO[]>(
    `/api/pipeline/drawer/sale-targets?${params.toString()}`
  );
}

export async function fetchDealProgressFlowGet(
  dealId: string,
  options?: { includeLogs?: boolean }
): Promise<DealProgressResponse> {
  const params = new URLSearchParams({
    dealId,
    includeLogs: options?.includeLogs ? "1" : "0",
  });
  return fetchDrawerJson<DealProgressResponse>(
    `/api/pipeline/drawer/progress?${params.toString()}`
  );
}

export async function fetchDealSharedMediaGet(
  dealId: string
): Promise<OpportunitySharedMediaResult> {
  const params = new URLSearchParams({ dealId });
  return fetchDrawerJson<OpportunitySharedMediaResult>(
    `/api/pipeline/drawer/shared-media?${params.toString()}`
  );
}

export async function fetchCrmUsersDirectory(): Promise<CrmUsersDirectoryResult> {
  return fetchDrawerJson<CrmUsersDirectoryResult>("/api/pipeline/drawer/users");
}

export async function fetchBoardGmailAlertsGet(
  companyIds: string[]
): Promise<{ success: boolean; companyIds: string[] }> {
  const clean = Array.from(new Set(companyIds.map((id) => id.trim()).filter(Boolean))).slice(
    0,
    200
  );
  if (clean.length === 0) return { success: true, companyIds: [] };
  const params = new URLSearchParams({ companyIds: clean.join(",") });
  return fetchDrawerJson<{ success: boolean; companyIds: string[] }>(
    `/api/pipeline/drawer/board-gmail-alerts?${params.toString()}`
  );
}

export async function fetchAgentLearningRulesGet(
  companyId?: string | null
): Promise<AgentLearningRuleDTO[]> {
  const params = new URLSearchParams();
  if (companyId) params.set("companyId", companyId);
  const qs = params.toString();
  return fetchDrawerJson<AgentLearningRuleDTO[]>(
    qs ? `/api/pipeline/drawer/ai-memory?${qs}` : "/api/pipeline/drawer/ai-memory"
  );
}

export async function fetchPipelineAiQueueGet(): Promise<PipelineAiQueueResponseDTO> {
  return fetchDrawerJson<PipelineAiQueueResponseDTO>("/api/pipeline/drawer/ai-queue");
}

export async function fetchPipelineAiQueueDetailGet(): Promise<PipelineAiQueueResponseDTO> {
  return fetchDrawerJson<PipelineAiQueueResponseDTO>("/api/pipeline/drawer/ai-queue?detail=1");
}

export function patchProgressFlowFromOpportunityUpdate(
  current: DealProgressResponse | undefined,
  incomingDeal: {
    reserveId?: string | null;
    invoiceId?: string | null;
    goodsLoadingDate?: Date | string | null;
    goodsReadyDate?: Date | string | null;
  }
): DealProgressResponse | undefined {
  if (!current) return current;
  const nextReserveId =
    incomingDeal.reserveId !== undefined
      ? (incomingDeal.reserveId ?? null)
      : current.opportunityReserveId;
  const nextInvoiceId =
    incomingDeal.invoiceId !== undefined
      ? (incomingDeal.invoiceId ?? null)
      : current.opportunityInvoiceId;
  const nextLoadingIso =
    incomingDeal.goodsLoadingDate !== undefined
      ? incomingDeal.goodsLoadingDate
        ? new Date(incomingDeal.goodsLoadingDate).toISOString()
        : null
      : current.flow?.goodsLoadingDate ?? null;
  const nextReadyIso =
    incomingDeal.goodsReadyDate !== undefined
      ? incomingDeal.goodsReadyDate
        ? new Date(incomingDeal.goodsReadyDate).toISOString()
        : null
      : current.flow?.goodsReadyDate ?? null;

  return {
    ...current,
    opportunityReserveId: nextReserveId,
    opportunityInvoiceId: nextInvoiceId,
    flow: current.flow
      ? {
          ...current.flow,
          opportunityReserveId: nextReserveId,
          opportunityInvoiceId: nextInvoiceId,
          goodsReadyDate: nextReadyIso,
          goodsLoadingDate: nextLoadingIso,
          steps:
            current.flow.status === "ACTIVE"
              ? current.flow.steps.map((step) =>
                  step.config.kind === "RESERVE_BOOKING"
                    ? {
                        ...step,
                        data: {
                          ...step.data,
                          reserveId: nextReserveId,
                          invoiceId: nextInvoiceId,
                        },
                      }
                    : step
                )
              : current.flow.steps,
        }
      : null,
  };
}

export function buildStartedFlowOpportunityPatch(res: {
  teamMembers: Array<{
    id: string;
    name: string | null;
    email: string | null;
    image: string | null;
    role?: string;
  }>;
  summary: {
    progressBoardBucket: string | null;
    progressCurrentStepTitle: string | null;
    progressCompletedSteps: number;
    progressTotalSteps: number;
    progressSlaDueAt: Date | string | null;
  };
  flow: {
    id: string;
    steps: Array<{
      order: number;
      code: string;
      title: string;
      status: string;
      isOptional: boolean;
      slaDueAt: Date | string | null;
      completedAt: Date | string | null;
      data?: { codeName?: string | null } | null;
      ownerDepartmentId?: string | null;
      ownerDepartmentName?: string | null;
    }>;
  };
}) {
  return {
    teamMembers: res.teamMembers,
    progressBoardBucket: res.summary.progressBoardBucket,
    progressCurrentStepTitle: res.summary.progressCurrentStepTitle,
    progressCompletedSteps: res.summary.progressCompletedSteps,
    progressTotalSteps: res.summary.progressTotalSteps,
    progressSlaDueAt: res.summary.progressSlaDueAt
      ? new Date(res.summary.progressSlaDueAt)
      : null,
    progressFlow: {
      id: res.flow.id,
      status: "ACTIVE" as const,
      steps: res.flow.steps.map((s) => ({
        order: s.order,
        code: s.code,
        title: s.title,
        status: s.status as
          | "LOCKED"
          | "ACTIVE"
          | "PENDING"
          | "COMPLETED"
          | "SKIPPED",
        isOptional: s.isOptional,
        slaDueAt: s.slaDueAt ? new Date(s.slaDueAt) : null,
        completedAt: s.completedAt ? new Date(s.completedAt) : null,
        dataJson:
          s.code === "WAREHOUSE_PLAN"
            ? { codeName: s.data?.codeName ?? null }
            : null,
        ownerDepartment: s.ownerDepartmentId
          ? { id: s.ownerDepartmentId, name: s.ownerDepartmentName || "" }
          : null,
      })),
    },
  };
}

export function mapSelectedDrawerUsersToTeamMembers(
  selectedUserIds: string[],
  drawerUsers: Array<{
    id: string;
    name: string | null;
    email: string | null;
    image: string | null;
    role?: string | null;
    departments?: Array<{ id?: string; name: string }> | null;
  }>
) {
  const userById = new Map(drawerUsers.map((u) => [u.id, u]));
  return selectedUserIds
    .map((uid) => userById.get(uid))
    .filter((u): u is NonNullable<typeof u> => Boolean(u))
    .map((u) => ({
      id: u.id,
      name: u.name,
      email: u.email,
      image: u.image,
      role: u.role || "GENERAL",
      departments: (u.departments || []).map((d, idx) => ({
        id: d.id || `dept-${idx}`,
        name: d.name,
      })),
    }));
}

export function patchDealFromProgressUpdateEvent<T extends object>(
  d: T,
  data: {
    summary?: {
      progressBoardBucket?: string | null;
      progressCurrentStepTitle?: string | null;
      progressCompletedSteps?: number;
      progressTotalSteps?: number;
      progressSlaDueAt?: string | null;
    };
    progressFlow?: {
      id: string;
      status?: string;
      steps: Array<{
        order: number;
        code: string;
        title: string;
        status: string;
        isOptional?: boolean;
        slaDueAt: string | null;
        completedAt: string | null;
        dataJson?: unknown;
        ownerDepartment: { id: string; name: string } | null;
      }>;
    };
    reserveId?: string | null;
    invoiceId?: string | null;
    goodsLoadingDate?: string | null;
    factoryConfirmedReadyDate?: string | null;
    factoryReadyDateAcknowledgedAt?: string | null;
  }
): T {
  const prev = d as Record<string, unknown>;
  return {
    ...d,
    progressBoardBucket: data.summary?.progressBoardBucket ?? prev.progressBoardBucket,
    progressCurrentStepTitle:
      data.summary?.progressCurrentStepTitle ?? prev.progressCurrentStepTitle,
    progressCompletedSteps:
      data.summary?.progressCompletedSteps ?? prev.progressCompletedSteps,
    progressTotalSteps: data.summary?.progressTotalSteps ?? prev.progressTotalSteps,
    progressSlaDueAt: data.summary?.progressSlaDueAt
      ? new Date(data.summary.progressSlaDueAt)
      : null,
    ...(data.progressFlow
      ? {
          progressFlow: {
            id: data.progressFlow.id,
            status: data.progressFlow.status || "ACTIVE",
            steps: data.progressFlow.steps.map((s) => ({
              ...s,
              status: s.status as
                | "LOCKED"
                | "ACTIVE"
                | "PENDING"
                | "COMPLETED"
                | "SKIPPED",
              slaDueAt: s.slaDueAt ? new Date(s.slaDueAt) : null,
              completedAt: s.completedAt ? new Date(s.completedAt) : null,
              dataJson: (s.dataJson ?? null) as never,
            })),
          },
        }
      : {}),
    ...(data.reserveId !== undefined ? { reserveId: data.reserveId } : {}),
    ...(data.invoiceId !== undefined ? { invoiceId: data.invoiceId } : {}),
    ...(data.goodsLoadingDate !== undefined
      ? { goodsLoadingDate: data.goodsLoadingDate ? new Date(data.goodsLoadingDate) : null }
      : {}),
    ...(data.factoryConfirmedReadyDate !== undefined
      ? {
          factoryConfirmedReadyDate: data.factoryConfirmedReadyDate
            ? new Date(data.factoryConfirmedReadyDate)
            : null,
        }
      : {}),
    ...(data.factoryReadyDateAcknowledgedAt !== undefined
      ? {
          factoryReadyDateAcknowledgedAt: data.factoryReadyDateAcknowledgedAt
            ? new Date(data.factoryReadyDateAcknowledgedAt)
            : null,
        }
      : {}),
  };
}
