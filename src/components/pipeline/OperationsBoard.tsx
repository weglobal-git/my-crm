"use client";

import React, { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { useSearchParams } from "next/navigation";
import useSWR, { useSWRConfig } from "swr";
import dynamic from "next/dynamic";
import { useSession } from "next-auth/react";
import { Check, Loader2, Inbox, MessagesSquare } from "lucide-react";
import {
  matchesPipelineCardSearch,
  type KanbanCardDTO,
  type OperationsCardDTO,
} from "@/lib/pipeline-card-dto";
import { getPipelineOpportunities } from "@/lib/actions/opportunity";
import { getCompletedOpportunitiesCursor } from "@/lib/actions/completed-deals";
import {
  getUnreadTeamChatMentionCounts,
  type DealTeamChatLikeDTO,
  type DealTeamChatMessageDTO,
} from "@/lib/actions/team-chat";
import { acquireChannelWhenConnected } from "@/lib/pusher-subscription-manager";
import {
  broadcastEventAcrossTabs,
  PIPELINE_REALTIME_BRIDGE_EVENT,
} from "@/lib/pusher-connection-manager";
import { evaluateBusinessDaySla } from "@/lib/business-days";
import { isDealWaitingForDepartments } from "@/lib/progress/flow-engine";
import { extractWarehouseCodeName } from "@/lib/progress/flow-types";
import {
  DepartmentGlyph,
  resolveProgressDeptKind,
} from "@/components/pipeline/ProgressDepartmentIcon";
import { applyTeamChatEvent } from "@/lib/deal-team-chat-sync";
import type { TabType } from "@/components/pipeline/EditDealPanel";

const EditDealPanel = dynamic(
  () => import("./EditDealPanel").then((m) => m.EditDealPanel),
  { ssr: false }
);

export interface OperationsBoardProps {
  currentUserId: string;
  initialOpportunities: OperationsCardDTO[];
  initialHolidays: string[];
  activeTab: string; // 'workspace' | 'completed'
  activeSearch: string;
  onTotalChange?: (total: number) => void;
  onPendingCountChange?: (count: number) => void;
}

type BoardStepLite = {
  order: number;
  code: string;
  title: string;
  status: string;
  isOptional: boolean;
  slaDueAt: Date | string | null;
  completedAt: Date | string | null;
  dataJson?: unknown;
  ownerDepartment: { id: string; name: string } | null;
};

interface StageColumnDef {
  code: string;
  label: string;
  deptHint?: string;
  isOptional?: boolean;
}

const DEFAULT_STAGE_COLUMNS: StageColumnDef[] = [
  { code: "RESERVE_BOOKING", label: "เปิดใบจอง", deptHint: "Export" },
  { code: "WAREHOUSE_PLAN", label: "ลงแผนผลิตสินค้า", deptHint: "Warehouse" },
  { code: "FACTORY_CONFIRM", label: "ยืนยันแผนเข้าคลัง", deptHint: "Factory" },
  { code: "SALE_CONFIRM_LOADING", label: "รับทราบและแจ้งลูกค้า", deptHint: "Export" },
];

const SHORT_LABEL_BY_CODE: Record<string, string> = {
  RESERVE_BOOKING: "เปิดใบจอง",
  WAREHOUSE_PLAN: "ลงแผนผลิตสินค้า",
  FACTORY_CONFIRM: "ยืนยันแผนเข้าคลัง",
  SALE_CONFIRM_LOADING: "รับทราบและแจ้งลูกค้า",
  CUSTOMER_POSTPONE: "เปลี่ยนแปลงแผน",
};

function formatCompactDate(dateVal?: Date | string | null): string | null {
  if (!dateVal) return null;
  const d = new Date(dateVal);
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    timeZone: "Asia/Bangkok",
  }).format(d);
}

/**
 * Browser-safe base64url encoder for completed-deal keyset cursors.
 * Avoids Node-only Buffer base64url encoding which throws in browser polyfills.
 */
function encodeCompletedCursorClient(
  closedAt: Date | string | null | undefined,
  id: string
): string {
  const iso = closedAt ? new Date(closedAt).toISOString() : "";
  const raw = `v1|${iso}|${id}`;
  if (typeof window !== "undefined" && typeof window.btoa === "function") {
    const bytes = new TextEncoder().encode(raw);
    let binary = "";
    for (let i = 0; i < bytes.length; i++) {
      binary += String.fromCharCode(bytes[i]);
    }
    return window
      .btoa(binary)
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/g, "");
  }
  return raw;
}

export function OperationsBoard({
  currentUserId,
  initialOpportunities,
  initialHolidays,
  activeTab,
  activeSearch,
  onTotalChange,
  onPendingCountChange,
}: OperationsBoardProps) {
  const { data: session } = useSession();
  const { mutate: globalMutate } = useSWRConfig();
  const searchParams = useSearchParams();
  const consumedDeepLinkRef = useRef<string | null>(null);
  const sessionUser = session?.user as
    | { departmentIds?: string[]; departments?: string[]; role?: string }
    | undefined;
  const userDeptIds = useMemo(
    () => sessionUser?.departmentIds || [],
    [sessionUser?.departmentIds]
  );
  const userDeptNames = useMemo(
    () => sessionUser?.departments || [],
    [sessionUser?.departments]
  );

  const isCompletedTab = activeTab === "completed";
  const swrKey = useMemo(
    () => ["pipeline-deals", activeTab, isCompletedTab ? activeSearch : ""],
    [activeTab, isCompletedTab, activeSearch]
  );

  const {
    data: dealsData,
    mutate,
    isLoading,
  } = useSWR<OperationsCardDTO[]>(
    swrKey,
    async () => {
      const jsonStr = await getPipelineOpportunities(
        activeTab,
        isCompletedTab ? activeSearch : undefined
      );
      return JSON.parse(jsonStr) as OperationsCardDTO[];
    },
    {
      fallbackData: initialOpportunities,
      revalidateOnFocus: false,
      revalidateOnMount: false,
      dedupingInterval: 10000,
    }
  );

  // Completed Archive cursor pagination
  const [extraArchived, setExtraArchived] = useState<OperationsCardDTO[]>([]);
  const [archiveCursor, setArchiveCursor] = useState<string | null>(null);
  const [hasMoreArchive, setHasMoreArchive] = useState<boolean>(
    isCompletedTab && (initialOpportunities?.length ?? 0) >= 20
  );
  const [isLoadingMore, setIsLoadingMore] = useState(false);

  useEffect(() => {
    setExtraArchived([]);
    setArchiveCursor(null);
    setHasMoreArchive(isCompletedTab && (dealsData?.length ?? 0) >= 20);
  }, [activeTab, activeSearch, isCompletedTab, dealsData?.length]);

  const handleLoadMoreArchived = async () => {
    if (isLoadingMore || !hasMoreArchive) return;
    setIsLoadingMore(true);
    try {
      const allCurrent = [...(dealsData || []), ...extraArchived];
      const last = allCurrent[allCurrent.length - 1];
      const cursorToUse =
        archiveCursor ||
        (last ? encodeCompletedCursorClient(last.closedAt, last.id) : null);
      const res = await getCompletedOpportunitiesCursor(
        cursorToUse,
        activeSearch || undefined,
        20
      );
      setExtraArchived((prev) => {
        const seen = new Set([
          ...(dealsData || []).map((d) => d.id),
          ...prev.map((d) => d.id),
        ]);
        const fresh = (res.items as unknown as OperationsCardDTO[]).filter(
          (i) => !seen.has(i.id)
        );
        return [...prev, ...fresh];
      });
      setArchiveCursor(res.nextCursor);
      setHasMoreArchive(res.hasMore);
    } catch (err) {
      console.error("[OperationsBoard] Failed to load more archived deals:", err);
    } finally {
      setIsLoadingMore(false);
    }
  };

  const [selectedDealId, setSelectedDealId] = useState<string | null>(null);
  const [selectedDealInitialTab, setSelectedDealInitialTab] = useState<
    "progress" | "teamChat"
  >("progress");
  const [selectedDealActiveTab, setSelectedDealActiveTab] =
    useState<TabType>("progress");

  // Compute visible deals: Production Matrix Board ONLY shows cards where Production Flow has started
  const allDeals = useMemo(() => {
    const base = dealsData || [];
    const combined =
      !isCompletedTab || extraArchived.length === 0
        ? base
        : [
            ...base,
            ...extraArchived.filter(
              (d) => !new Set(base.map((b) => b.id)).has(d.id)
            ),
          ];

    return combined.filter((d) => {
      if (!d.progressFlow) return false;
      if (isCompletedTab) return true;
      const status = (d.progressFlow as { status?: string }).status ?? "ACTIVE";
      return status === "ACTIVE";
    });
  }, [dealsData, extraArchived, isCompletedTab]);

  const dealIdsKey = useMemo(
    () =>
      allDeals
        .map((d) => d.id)
        .sort()
        .join(","),
    [allDeals]
  );

  // Single indexed groupBy query for unread @mentions per deal (0 extra sockets)
  const { data: unreadMentions = {}, mutate: mutateUnreadMentions } = useSWR<
    Record<string, number>
  >(
    currentUserId && dealIdsKey
      ? ["team-chat-unread-mentions", currentUserId, dealIdsKey]
      : null,
    () => getUnreadTeamChatMentionCounts(dealIdsKey.split(",")),
    { revalidateOnFocus: false, dedupingInterval: 10000 }
  );

  // Realtime sync over existing private-pipeline-${userId} channel (+ cross-tab BroadcastChannel)
  useEffect(() => {
    if (!currentUserId) return;
    const channelName = `private-pipeline-${currentUserId}`;
    return acquireChannelWhenConnected(channelName, (channel) => {
      type OpsRealtimePayload = {
        action?: string;
        dealId?: string;
        deal?: OperationsCardDTO;
        message?: DealTeamChatMessageDTO;
        messageId?: string;
        clientMessageId?: string;
        mentionedUserIds?: string[];
        likes?: DealTeamChatLikeDTO[];
        requiresRefetch?: boolean;
        summary?: {
          progressBoardBucket?: string;
          progressCurrentStepTitle?: string | null;
          progressCompletedSteps?: number;
          progressTotalSteps?: number;
          progressSlaDueAt?: string | null;
        };
        progressFlow?: {
          id: string;
          status?: string;
          steps: BoardStepLite[];
        };
        reserveId?: string | null;
        invoiceId?: string | null;
        goodsLoadingDate?: string | null;
        factoryConfirmedReadyDate?: string | null;
        factoryReadyDateAcknowledgedAt?: string | null;
      };

      const handleEvent = (data?: OpsRealtimePayload, fromBridge = false) => {
        if (!data?.action) return;
        if (!fromBridge) {
          broadcastEventAcrossTabs(channelName, "pipeline-updated", data);
        }

        if (data.action.startsWith("TEAM_CHAT_") && data.dealId) {
          // Keep warm Team Chat SWR cache fresh even while drawer is closed or on another tab
          if (data.requiresRefetch) {
            void globalMutate(["deal-team-chat", data.dealId]);
          } else {
            void globalMutate(
              ["deal-team-chat", data.dealId],
              (
                current:
                  | { data: DealTeamChatMessageDTO[]; nextCursor?: string }
                  | undefined
              ) =>
                applyTeamChatEvent(current, {
                  action: data.action,
                  message: data.message,
                  messageId: data.messageId,
                  clientMessageId: data.clientMessageId,
                  likes: data.likes,
                }),
              { revalidate: false }
            );
          }

          if (
            data.action === "TEAM_CHAT_ADDED" &&
            Array.isArray(data.mentionedUserIds) &&
            data.mentionedUserIds.includes(currentUserId)
          ) {
            // Increment unread mention badge live unless user is actively viewing Team Chat on that deal
            if (
              selectedDealId !== data.dealId ||
              selectedDealActiveTab !== "teamChat"
            ) {
              void mutateUnreadMentions(
                (prev) => ({
                  ...(prev || {}),
                  [data.dealId!]: ((prev && prev[data.dealId!]) || 0) + 1,
                }),
                { revalidate: false }
              );
            }
          }
          return;
        }

        if (data.action === "PROGRESS_UPDATED" && data.dealId) {
          void mutate(
            (prev) => {
              if (!prev) return prev;
              const exists = prev.some((d) => d.id === data.dealId);
              if (!exists) {
                // Newly started flow assigned to this user -> prepend immediately
                if (
                  data.deal &&
                  (data.progressFlow?.status ?? "ACTIVE") === "ACTIVE"
                ) {
                  return [data.deal, ...prev];
                }
                return prev;
              }
              return prev.map((d) =>
                d.id === data.dealId
                  ? {
                      ...d,
                      ...(data.summary
                        ? {
                            progressBoardBucket:
                              data.summary.progressBoardBucket ??
                              d.progressBoardBucket,
                            progressCurrentStepTitle:
                              data.summary.progressCurrentStepTitle ??
                              d.progressCurrentStepTitle,
                            progressCompletedSteps:
                              data.summary.progressCompletedSteps ??
                              d.progressCompletedSteps,
                            progressTotalSteps:
                              data.summary.progressTotalSteps ??
                              d.progressTotalSteps,
                            progressSlaDueAt: data.summary.progressSlaDueAt
                              ? new Date(data.summary.progressSlaDueAt)
                              : null,
                          }
                        : {}),
                      ...(data.progressFlow
                        ? {
                            progressFlow: {
                              id: data.progressFlow.id,
                              status: data.progressFlow.status || "ACTIVE",
                              steps: data.progressFlow.steps.map((s) => ({
                                ...s,
                                slaDueAt: s.slaDueAt ? new Date(s.slaDueAt) : null,
                                completedAt: s.completedAt
                                  ? new Date(s.completedAt)
                                  : null,
                              })),
                            } as OperationsCardDTO["progressFlow"],
                          }
                        : {}),
                      ...(data.reserveId !== undefined
                        ? { reserveId: data.reserveId }
                        : {}),
                      ...(data.invoiceId !== undefined
                        ? { invoiceId: data.invoiceId }
                        : {}),
                      ...(data.goodsLoadingDate !== undefined
                        ? {
                            goodsLoadingDate: data.goodsLoadingDate
                              ? new Date(data.goodsLoadingDate)
                              : null,
                          }
                        : {}),
                      ...(data.factoryConfirmedReadyDate !== undefined
                        ? {
                            factoryConfirmedReadyDate:
                              data.factoryConfirmedReadyDate
                                ? new Date(data.factoryConfirmedReadyDate)
                                : null,
                          }
                        : {}),
                      ...(data.factoryReadyDateAcknowledgedAt !== undefined
                        ? {
                            factoryReadyDateAcknowledgedAt:
                              data.factoryReadyDateAcknowledgedAt
                                ? new Date(data.factoryReadyDateAcknowledgedAt)
                                : null,
                          }
                        : {}),
                    }
                  : d
              );
            },
            { revalidate: false }
          );
          return;
        }

        if (data.action === "OPPORTUNITY_UPDATED" && data.dealId && data.deal) {
          void mutate(
            (prev) =>
              prev?.map((d) =>
                d.id === data.dealId ? { ...d, ...data.deal } : d
              ),
            { revalidate: false }
          );
          return;
        }

        if (
          data.action === "OPPORTUNITY_CREATED" ||
          data.action === "MEMBERS_ADDED" ||
          data.action === "MEMBER_ADDED" ||
          data.action === "MEMBER_REMOVED" ||
          data.action === "OPPORTUNITY_DELETED"
        ) {
          void mutate();
        }
      };

      const handleBridgeEvent = (e: Event) => {
        const detail = (e as CustomEvent<OpsRealtimePayload>).detail;
        if (detail) handleEvent(detail, true);
      };

      channel.bind("pipeline-updated", handleEvent);
      window.addEventListener(PIPELINE_REALTIME_BRIDGE_EVENT, handleBridgeEvent);
      return () => {
        channel.unbind("pipeline-updated", handleEvent);
        window.removeEventListener(
          PIPELINE_REALTIME_BRIDGE_EVENT,
          handleBridgeEvent
        );
      };
    });
  }, [
    currentUserId,
    globalMutate,
    mutate,
    mutateUnreadMentions,
    selectedDealId,
    selectedDealActiveTab,
  ]);

  const holidaySet = useMemo(() => new Set(initialHolidays || []), [initialHolidays]);

  const filteredDeals = useMemo(() => {
    const q = activeSearch.trim();
    if (!q) return allDeals;
    return allDeals.filter((d) => matchesPipelineCardSearch(d, q));
  }, [allDeals, activeSearch]);

  useEffect(() => {
    onTotalChange?.(filteredDeals.length);
  }, [filteredDeals.length, onTotalChange]);

  const opsPendingCount = useMemo(() => {
    if (isCompletedTab) return 0;
    let count = 0;
    for (const deal of allDeals) {
      if (
        isDealWaitingForDepartments(deal, userDeptIds, userDeptNames, {
          id: currentUserId,
          role: sessionUser?.role,
        })
      ) {
        count += 1;
      }
    }
    return count;
  }, [
    isCompletedTab,
    allDeals,
    userDeptIds,
    userDeptNames,
    currentUserId,
    sessionUser?.role,
  ]);

  useEffect(() => {
    onPendingCountChange?.(opsPendingCount);
  }, [opsPendingCount, onPendingCountChange]);

  // Derive stage columns dynamically from active flows (falling back to standard 4 stages)
  const stageColumns = useMemo<StageColumnDef[]>(() => {
    const map = new Map<string, StageColumnDef>();
    const hasTriggeredPostpone = filteredDeals.some((d) =>
      d.progressFlow?.steps?.some(
        (s) => s.code === "CUSTOMER_POSTPONE" && s.status !== "LOCKED"
      )
    );

    const anyFlow = filteredDeals.find(
      (d) => d.progressFlow && d.progressFlow.steps.length > 0
    );

    if (!anyFlow) {
      return DEFAULT_STAGE_COLUMNS;
    }

    for (const d of filteredDeals) {
      const steps = d.progressFlow?.steps || [];
      for (const s of steps) {
        if (s.isOptional && s.code === "CUSTOMER_POSTPONE" && !hasTriggeredPostpone) {
          continue;
        }
        if (!map.has(s.code)) {
          map.set(s.code, {
            code: s.code,
            label:
              SHORT_LABEL_BY_CODE[s.code] ||
              (s.title.length > 16 ? `${s.title.slice(0, 15)}…` : s.title),
            deptHint: s.ownerDepartment?.name,
            isOptional: s.isOptional,
          });
        }
      }
    }

    return map.size > 0 ? Array.from(map.values()) : DEFAULT_STAGE_COLUMNS;
  }, [filteredDeals]);

  const selectedDeal = useMemo(
    () => allDeals.find((d) => d.id === selectedDealId) || null,
    [allDeals, selectedDealId]
  );

  // Auto-open deal drawer from LINE / Bell deep-link (?dealId=<id>&tab=progress|teamChat)
  const deepLinkDealId = searchParams.get("dealId");
  const deepLinkTab = searchParams.get("tab");
  useEffect(() => {
    if (!deepLinkDealId || consumedDeepLinkRef.current === deepLinkDealId) return;
    const match = allDeals.find((d) => d.id === deepLinkDealId);
    if (!match) return;
    consumedDeepLinkRef.current = deepLinkDealId;
    const targetTab: "progress" | "teamChat" =
      deepLinkTab === "teamChat" ? "teamChat" : "progress";
    setSelectedDealInitialTab(targetTab);
    setSelectedDealActiveTab(targetTab);
    setSelectedDealId(match.id);
    if (typeof window !== "undefined") {
      const nextUrl = new URL(window.location.href);
      nextUrl.searchParams.delete("dealId");
      nextUrl.searchParams.delete("tab");
      window.history.replaceState({}, "", nextUrl.toString());
    }
  }, [deepLinkDealId, deepLinkTab, allDeals]);

  const handleRowClick = useCallback((deal: OperationsCardDTO) => {
    setSelectedDealInitialTab("progress");
    setSelectedDealActiveTab("progress");
    setSelectedDealId(deal.id);
  }, []);

  const handleOpenTeamChat = useCallback(
    (deal: OperationsCardDTO) => {
      setSelectedDealInitialTab("teamChat");
      setSelectedDealActiveTab("teamChat");
      setSelectedDealId(deal.id);
      void mutateUnreadMentions(
        (prev) => {
          if (!prev || !prev[deal.id]) return prev;
          const next = { ...prev };
          delete next[deal.id];
          return next;
        },
        { revalidate: false }
      );
    },
    [mutateUnreadMentions]
  );

  if (isLoading && allDeals.length === 0) {
    return (
      <div className="flex-1 flex items-center justify-center gap-2 text-sm text-slate-400">
        <Loader2 className="w-5 h-5 animate-spin text-[#C7F33C]" />
        <span>Loading pipeline...</span>
      </div>
    );
  }

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      {filteredDeals.length === 0 ? (
        <div className="flex-1 flex flex-col items-center justify-center py-20 text-center gap-2">
          <Inbox className="w-9 h-9 text-slate-600" />
          <p className="text-sm font-medium text-slate-300">
            {isCompletedTab ? "No archived items" : "No active items"}
          </p>
          <p className="text-xs text-slate-500">
            {isCompletedTab
              ? "Archived cards with a Production Flow will appear here."
              : "Cards with an active Production Flow where you are a member will appear here."}
          </p>
        </div>
      ) : (
        <div className="flex-1 min-h-0 overflow-auto custom-scrollbar">
          <table className="w-full border-collapse text-left min-w-[780px]">
            {/* Minimal Sticky Header — border-b only */}
            <thead className="sticky top-0 z-10 bg-[#252728]">
              <tr className="border-b border-[#3A3B3C]">
                <th className="py-2.5 pl-3 pr-4 text-[11px] font-medium uppercase tracking-wider text-slate-400 min-w-[240px]">
                  Item
                </th>
                <th className="py-2.5 px-2 text-[11px] font-medium uppercase tracking-wider text-slate-400 whitespace-nowrap w-[72px] text-center">
                  Chat
                </th>
                {stageColumns.map((col) => {
                  const deptKind = resolveProgressDeptKind({
                    code: col.code,
                    departmentName: col.deptHint,
                  });
                  return (
                    <th
                      key={col.code}
                      className="py-2.5 px-3 text-[11px] font-medium uppercase tracking-wider text-slate-400 whitespace-nowrap w-[136px]"
                    >
                      <div className="flex items-center gap-1.5">
                        <span className="w-5 h-5 rounded-md bg-[#3A3B3C] border border-[#4E4F50] text-slate-100 inline-flex items-center justify-center shrink-0">
                          <DepartmentGlyph kind={deptKind} className="w-3 h-3" />
                        </span>
                        <div className="min-w-0">
                          <div className="text-slate-200 normal-case tracking-normal text-[11px] font-semibold leading-tight">
                            {col.label}
                          </div>
                          {col.deptHint && (
                            <div className="text-[10px] font-normal normal-case tracking-normal text-slate-500 leading-tight">
                              {col.deptHint}
                            </div>
                          )}
                        </div>
                      </div>
                    </th>
                  );
                })}
                <th className="py-2.5 px-3 text-[11px] font-medium uppercase tracking-wider text-slate-400 whitespace-nowrap w-[124px]">
                  Dates
                </th>
                <th className="py-2.5 pl-3 pr-3 text-[11px] font-medium uppercase tracking-wider text-slate-400 whitespace-nowrap w-[140px]">
                  Progress
                </th>
              </tr>
            </thead>

            <tbody>
              {filteredDeals.map((deal) => {
                const steps = (deal.progressFlow?.steps || []) as BoardStepLite[];
                const stepByCode = new Map(steps.map((s) => [s.code, s]));

                const totalSteps =
                  deal.progressTotalSteps ??
                  steps.filter((s) => !s.isOptional).length;
                const completedSteps =
                  deal.progressCompletedSteps ??
                  steps.filter((s) => !s.isOptional && s.status === "COMPLETED").length;
                const progressPct =
                  totalSteps > 0
                    ? Math.min(100, Math.round((completedSteps / totalSteps) * 100))
                    : 0;

                const companyLabel =
                  deal.company?.displayName || deal.company?.name || "";
                const warehouseCodeName = extractWarehouseCodeName(
                  deal.progressFlow
                );
                const readyLabel = formatCompactDate(
                  deal.goodsReadyDate || deal.factoryConfirmedReadyDate
                );
                const loadingLabel = formatCompactDate(deal.goodsLoadingDate);

                const isPending = deal.progressBoardBucket === "PENDING_MATERIAL";
                const isPostponed = deal.progressBoardBucket === "POSTPONED";
                const isMyTurn =
                  !isCompletedTab &&
                  isDealWaitingForDepartments(deal, userDeptIds, userDeptNames, {
                    id: currentUserId,
                    role: sessionUser?.role,
                  });

                // Match KanbanCard compact highlight style ONLY for rows waiting on the viewer's department
                const accentBarClass = isMyTurn ? "bg-[#C7F33C]" : "bg-transparent";
                const rowBgClass = isMyTurn
                  ? "bg-[#C7F33C]/[0.07] hover:bg-[#C7F33C]/[0.12]"
                  : "bg-transparent hover:bg-[#3A3B3C]/35";

                return (
                  <tr
                    key={deal.id}
                    onClick={() => handleRowClick(deal)}
                    className={`group border-b border-[#3A3B3C] transition-colors cursor-pointer ${rowBgClass}`}
                  >
                    {/* Leftmost Column: Item */}
                    <td className="py-2.5 pl-2 pr-4 align-middle">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className={`w-[3px] h-7 rounded-full shrink-0 ${accentBarClass}`}
                        />
                        <div className="w-7 h-7 rounded-full bg-[#3A3B3C] border border-[#4E4F50] overflow-hidden shrink-0 flex items-center justify-center text-[11px] font-semibold text-slate-300">
                          {deal.owner?.image ? (
                            <img
                              src={deal.owner.image}
                              alt={deal.owner.name || "Owner"}
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            (deal.owner?.name?.charAt(0) || "S").toUpperCase()
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div
                            className={`text-[13px] truncate ${
                              isMyTurn
                                ? "font-semibold text-white"
                                : "font-medium text-slate-200 group-hover:text-white"
                            }`}
                            title={
                              warehouseCodeName
                                ? `${deal.topic} (${warehouseCodeName})`
                                : deal.topic
                            }
                          >
                            <span>{deal.topic}</span>
                            {warehouseCodeName && (
                              <span className="ml-1.5 font-normal text-slate-400">
                                ({warehouseCodeName})
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-400 truncate">
                            {companyLabel || deal.owner?.name || "—"}
                          </div>
                        </div>
                      </div>
                    </td>

                    {/* Team Chat Icon + Unread @Mention Counter */}
                    <td className="py-2.5 px-2 align-middle text-center">
                      {(() => {
                        const mentionCount = unreadMentions[deal.id] || 0;
                        return (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleOpenTeamChat(deal);
                            }}
                            title={
                              mentionCount > 0
                                ? `Open Team Chat — ${mentionCount} unread @mention${
                                    mentionCount > 1 ? "s" : ""
                                  }`
                                : "Open Team Chat"
                            }
                            aria-label={
                              mentionCount > 0
                                ? `Open Team Chat (${mentionCount} unread mentions)`
                                : "Open Team Chat"
                            }
                            className={`inline-flex items-center justify-center gap-1 rounded-full transition-colors cursor-pointer ${
                              mentionCount > 0
                                ? "h-7 px-2.5 bg-[#C7F33C]/15 border border-[#C7F33C]/60 text-[#C7F33C] hover:bg-[#C7F33C]/25"
                                : "w-7 h-7 text-slate-500 hover:text-slate-200 hover:bg-[#3A3B3C]"
                            }`}
                          >
                            <MessagesSquare className="w-3.5 h-3.5 shrink-0" />
                            {mentionCount > 0 && (
                              <span className="text-[11px] font-bold tabular-nums leading-none">
                                @{mentionCount}
                              </span>
                            )}
                          </button>
                        );
                      })()}
                    </td>

                    {/* Stage Columns */}
                    {stageColumns.map((col) => {
                      const step = stepByCode.get(col.code);
                      if (!step) {
                        return (
                          <td
                            key={col.code}
                            className="py-2.5 px-3 align-middle text-xs text-slate-600"
                          >
                            —
                          </td>
                        );
                      }

                      if (step.status === "COMPLETED") {
                        const doneDate = formatCompactDate(step.completedAt);
                        return (
                          <td key={col.code} className="py-2.5 px-3 align-middle">
                            <div className="inline-flex items-center gap-1.5 text-xs text-slate-200 whitespace-nowrap">
                              <span className="w-4 h-4 rounded-full bg-white text-[#1C1C1D] flex items-center justify-center shrink-0">
                                <Check className="w-2.5 h-2.5 stroke-[3]" />
                              </span>
                              <span className="text-slate-300 tabular-nums">
                                {doneDate || "Done"}
                              </span>
                            </div>
                          </td>
                        );
                      }

                      if (step.status === "PENDING") {
                        return (
                          <td key={col.code} className="py-2.5 px-3 align-middle">
                            <div className="inline-flex items-center gap-1.5 text-xs text-slate-200 font-medium whitespace-nowrap">
                              <span className="w-2 h-2 rounded-full border border-white shrink-0" />
                              <span>Pending</span>
                            </div>
                          </td>
                        );
                      }

                      if (step.status === "ACTIVE") {
                        const sla = step.slaDueAt
                          ? evaluateBusinessDaySla(
                              new Date(step.slaDueAt),
                              new Date(),
                              holidaySet
                            )
                          : null;

                        return (
                          <td key={col.code} className="py-2.5 px-3 align-middle">
                            <div className="inline-flex items-center gap-1.5 text-xs whitespace-nowrap">
                              <span
                                className={`w-2 h-2 rounded-full shrink-0 ${
                                  sla?.isOverdue ? "bg-red-400" : "bg-white"
                                }`}
                              />
                              <span
                                className={
                                  sla?.isOverdue
                                    ? "text-red-400 font-medium tabular-nums"
                                    : "text-white font-medium tabular-nums"
                                }
                              >
                                {sla
                                  ? sla.isOverdue
                                    ? `-${Math.abs(sla.remainingWorkingDays)}d SLA`
                                    : sla.isDueToday
                                    ? "Due today"
                                    : `${sla.remainingWorkingDays}d left`
                                  : "Active"}
                              </span>
                            </div>
                          </td>
                        );
                      }

                      return (
                        <td
                          key={col.code}
                          className="py-2.5 px-3 align-middle text-xs text-slate-600"
                        >
                          —
                        </td>
                      );
                    })}

                    {/* Compact Dates Column */}
                    <td className="py-2.5 px-3 align-middle whitespace-nowrap">
                      {readyLabel || loadingLabel ? (
                        <div className="text-[11px] leading-tight space-y-0.5 tabular-nums">
                          {readyLabel && (
                            <div className="text-slate-200">
                              <span className="text-slate-500 mr-1">Ready</span>
                              {readyLabel}
                            </div>
                          )}
                          {loadingLabel && (
                            <div className="text-slate-400">
                              <span className="text-slate-500 mr-1">Load</span>
                              {loadingLabel}
                            </div>
                          )}
                        </div>
                      ) : (
                        <span className="text-xs text-slate-600">—</span>
                      )}
                    </td>

                    {/* Progress Bar Column */}
                    <td className="py-2.5 pl-3 pr-3 align-middle">
                      {totalSteps > 0 ? (
                        <div className="flex items-center gap-2.5">
                          <div className="flex-1 h-1.5 rounded-full bg-[#3A3B3C] overflow-hidden min-w-[64px]">
                            <div
                              className={`h-full transition-all duration-300 ${
                                isPending
                                  ? "bg-orange-400"
                                  : isPostponed
                                  ? "bg-red-400"
                                  : "bg-[#C7F33C]"
                              }`}
                              style={{ width: `${progressPct}%` }}
                            />
                          </div>
                          <span className="text-xs font-medium text-slate-300 tabular-nums w-8 text-right shrink-0">
                            {completedSteps}/{totalSteps}
                          </span>
                        </div>
                      ) : (
                        <span className="text-[11px] text-slate-500">
                          Not started
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>

          {isCompletedTab && hasMoreArchive && (
            <div className="py-5 flex justify-center">
              <button
                type="button"
                disabled={isLoadingMore}
                onClick={() => void handleLoadMoreArchived()}
                className="px-4 py-1.5 rounded-full border border-[#4E4F50] text-xs font-medium text-slate-300 hover:border-[#C7F33C] hover:text-white flex items-center gap-2 cursor-pointer"
              >
                {isLoadingMore && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Load more
              </button>
            </div>
          )}
        </div>
      )}

      {/* Shared EditDealPanel (opens on Progress or Team Chat tab depending on click target) */}
      {selectedDeal && (
        <EditDealPanel
          deal={selectedDeal as unknown as KanbanCardDTO}
          initialTab={selectedDealInitialTab}
          isOpen={Boolean(selectedDeal)}
          onClose={() => setSelectedDealId(null)}
          onActiveTabChange={setSelectedDealActiveTab}
        />
      )}
    </div>
  );
}
