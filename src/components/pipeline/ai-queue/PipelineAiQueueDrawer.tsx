"use client";

import React, { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import useSWR, { useSWRConfig } from "swr";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  Loader2,
  RefreshCw,
} from "lucide-react";
import { GeminiIcon } from "@/components/ui/GeminiIcon";
import { SlideOverPanel } from "@/components/ui/overlays";
import { useDialog } from "@/providers/DialogProvider";
import {
  approveDealAiActionPlan,
  prepareBatchDealAiPlans,
} from "@/lib/actions/ai-agent";
import {
  fetchDealAiOverview,
  fetchPipelineAiQueueDetailGet,
} from "@/lib/pipeline-drawer-fetchers";
import type { AgentActionPlanDTO, DealAiOverviewDTO } from "@/lib/ai-agent/types";
import {
  findSameAccountExternalReplyConflicts,
  type PipelineAiQueueItemDTO,
  type PipelineAiQueueResponseDTO,
} from "@/lib/pipeline/ai-queue/ai-queue-core";
import { AiQueueDealRow } from "./AiQueueDealRow";

export interface PipelineAiQueueDrawerProps {
  isOpen: boolean;
  onClose: () => void;
}

export function PipelineAiQueueDrawer({
  isOpen,
  onClose,
}: PipelineAiQueueDrawerProps) {
  const router = useRouter();
  const { toast } = useDialog();
  const { mutate: globalMutate } = useSWRConfig();

  const [showCaughtUp, setShowCaughtUp] = useState(false);
  const [expandedDealId, setExpandedDealId] = useState<string | null>(null);
  const [briefByDealId, setBriefByDealId] = useState<
    Record<string, DealAiOverviewDTO | null>
  >({});
  const [briefLoadingId, setBriefLoadingId] = useState<string | null>(null);
  const [briefErrorByDealId, setBriefErrorByDealId] = useState<
    Record<string, string | null>
  >({});

  const [instructionsByDealId, setInstructionsByDealId] = useState<
    Record<string, string>
  >({});
  const [batchErrorByDealId, setBatchErrorByDealId] = useState<
    Record<string, string | null>
  >({});
  const [isPreparingBatch, setIsPreparingBatch] = useState(false);
  const [isApprovingAll, setIsApprovingAll] = useState(false);

  const { data, isLoading, isValidating, mutate } =
    useSWR<PipelineAiQueueResponseDTO>(
      isOpen ? ["pipeline-ai-queue", "detail"] : null,
      fetchPipelineAiQueueDetailGet,
      {
        revalidateOnFocus: false,
        dedupingInterval: 15_000,
      }
    );

  const allItems = data?.items ?? [];
  const priorityItems = useMemo(
    () => allItems.filter((item) => item.urgency !== "WATCHING" || Boolean(item.pendingPlan)),
    [allItems]
  );
  const caughtUpItems = useMemo(
    () => allItems.filter((item) => item.urgency === "WATCHING" && !item.pendingPlan),
    [allItems]
  );

  const pendingInstructions = useMemo(
    () =>
      Object.entries(instructionsByDealId)
        .map(([dealId, instruction]) => ({ dealId, instruction: instruction.trim() }))
        .filter((entry) => entry.instruction.length > 0),
    [instructionsByDealId]
  );

  const readyPlanItems = useMemo(
    () =>
      allItems.filter(
        (item): item is PipelineAiQueueItemDTO & { pendingPlan: AgentActionPlanDTO } =>
          Boolean(
            item.pendingPlan &&
              item.pendingPlan.steps.some((s) => s.status === "PENDING")
          )
      ),
    [allItems]
  );

  const sameAccountReplyConflicts = useMemo(
    () => findSameAccountExternalReplyConflicts(readyPlanItems),
    [readyPlanItems]
  );

  const loadAllChannelBrief = async (dealId: string, forceRefresh = false) => {
    setBriefLoadingId(dealId);
    setBriefErrorByDealId((prev) => ({ ...prev, [dealId]: null }));
    try {
      const res = await fetchDealAiOverview(dealId, {
        scope: "all",
        forceRefresh,
      });
      if (!res.success || !res.data) {
        setBriefErrorByDealId((prev) => ({
          ...prev,
          [dealId]: res.error || "Unable to load summary.",
        }));
        return;
      }
      setBriefByDealId((prev) => ({ ...prev, [dealId]: res.data ?? null }));
    } catch (err) {
      setBriefErrorByDealId((prev) => ({
        ...prev,
        [dealId]: err instanceof Error ? err.message : "Failed to load summary.",
      }));
    } finally {
      setBriefLoadingId((curr) => (curr === dealId ? null : curr));
    }
  };

  const handleToggleDetails = (dealId: string) => {
    if (expandedDealId === dealId) {
      setExpandedDealId(null);
      return;
    }
    setExpandedDealId(dealId);
    if (!briefByDealId[dealId] && briefLoadingId !== dealId) {
      void loadAllChannelBrief(dealId, false);
    }
  };

  const handleOpenDeal = (item: PipelineAiQueueItemDTO) => {
    onClose();
    router.push(
      `/pipeline?dealId=${encodeURIComponent(item.id)}&tab=${encodeURIComponent(item.primaryTab)}`
    );
  };

  const handleOpenDealProgress = (item: PipelineAiQueueItemDTO) => {
    onClose();
    router.push(`/pipeline?dealId=${encodeURIComponent(item.id)}&tab=progress`);
  };

  const handlePlanResolved = (dealId: string) => {
    void mutate(
      (curr) => {
        if (!curr) return curr;
        const nextItems = curr.items.map((item) => {
          if (item.id !== dealId) return item;
          const nextReasons = item.reasons.filter((r) => r.code !== "PENDING_AI_PLAN");
          const hasCritical = nextReasons.some((r) => r.severity === "critical");
          return {
            ...item,
            hasPendingAiPlan: false,
            pendingPlan: null,
            reasons: nextReasons,
            urgency: hasCritical
              ? ("CRITICAL" as const)
              : nextReasons.length > 0
              ? ("ACTION_NEEDED" as const)
              : ("WATCHING" as const),
          };
        });
        return {
          ...curr,
          pendingPlanCount: Math.max(0, (curr.pendingPlanCount ?? 1) - 1),
          actionRequiredCount: nextItems.filter((i) => i.urgency !== "WATCHING").length,
          criticalCount: nextItems.filter((i) => i.urgency === "CRITICAL").length,
          items: nextItems,
        };
      },
      { revalidate: true }
    );
    void globalMutate("pipeline-ai-queue");
    void globalMutate((key) => Array.isArray(key) && key[0] === "pipeline-deals");
  };

  const handlePrepareBatchPlans = async () => {
    if (isPreparingBatch || pendingInstructions.length === 0) return;
    setIsPreparingBatch(true);
    setBatchErrorByDealId({});
    try {
      const res = await prepareBatchDealAiPlans(pendingInstructions);
      const planMap = new Map<string, AgentActionPlanDTO>();
      const errMap: Record<string, string | null> = {};
      const succeededIds = new Set<string>();

      for (const itemRes of res.results) {
        if (itemRes.success && itemRes.plan) {
          planMap.set(itemRes.dealId, itemRes.plan);
          succeededIds.add(itemRes.dealId);
        } else if (itemRes.error) {
          errMap[itemRes.dealId] = itemRes.error;
        }
      }

      if (Object.keys(errMap).length > 0) setBatchErrorByDealId(errMap);

      if (planMap.size > 0) {
        setInstructionsByDealId((prev) => {
          const next = { ...prev };
          for (const id of succeededIds) delete next[id];
          return next;
        });

        void mutate(
          (curr) => {
            if (!curr) return curr;
            const nextItems = curr.items.map((item) => {
              const createdPlan = planMap.get(item.id);
              if (!createdPlan) return item;
              return { ...item, hasPendingAiPlan: true, pendingPlan: createdPlan };
            });
            return {
              ...curr,
              pendingPlanCount: nextItems.filter((i) => Boolean(i.pendingPlan)).length,
              items: nextItems,
            };
          },
          { revalidate: false }
        );
        void globalMutate("pipeline-ai-queue");
        toast({
          title: `Prepared ${planMap.size} plan${planMap.size === 1 ? "" : "s"} for review`,
          description: "Review each draft below, then click Approve.",
          type: "success",
        });
      } else {
        toast({
          title: "Could not prepare plans",
          description: res.error || "Check instructions and try again.",
          type: "error",
        });
      }
    } catch (err) {
      toast({
        title: "Batch prepare failed",
        description: err instanceof Error ? err.message : "Unexpected error",
        type: "error",
      });
    } finally {
      setIsPreparingBatch(false);
    }
  };

  const handleApproveAllReady = async () => {
    if (isApprovingAll || readyPlanItems.length === 0) return;
    setIsApprovingAll(true);
    let approvedPlans = 0;
    let failedPlans = 0;

    try {
      for (const item of readyPlanItems) {
        const pendingSteps = item.pendingPlan.steps.filter((s) => s.status === "PENDING");
        if (pendingSteps.length === 0) continue;
        const res = await approveDealAiActionPlan({
          planId: item.pendingPlan.id,
          decisions: pendingSteps.map((s) => ({ stepId: s.id, approved: true })),
        });
        if (res.success) approvedPlans += 1;
        else failedPlans += 1;
      }

      await mutate();
      void globalMutate("pipeline-ai-queue");
      void globalMutate((key) => Array.isArray(key) && key[0] === "pipeline-deals");

      if (approvedPlans > 0) {
        toast({
          title: `Executed ${approvedPlans} plan${approvedPlans === 1 ? "" : "s"}`,
          description:
            failedPlans > 0 ? `${failedPlans} plan(s) need manual review.` : undefined,
          type: failedPlans > 0 ? "info" : "success",
        });
      } else {
        toast({ title: "No plans could be executed", type: "error" });
      }
    } finally {
      setIsApprovingAll(false);
    }
  };

  const handleDirectActionCompleted = () => {
    void mutate();
    void globalMutate("pipeline-ai-queue");
    void globalMutate((key) => Array.isArray(key) && key[0] === "pipeline-deals");
  };

  const renderRow = (item: PipelineAiQueueItemDTO, priorityRank: number | null) => (
    <AiQueueDealRow
      key={item.id}
      item={item}
      priorityRank={priorityRank}
      companyHolidays={data?.companyHolidays ?? []}
      isExpanded={expandedDealId === item.id}
      brief={briefByDealId[item.id]}
      isBriefLoading={briefLoadingId === item.id}
      briefError={briefErrorByDealId[item.id]}
      instruction={instructionsByDealId[item.id] ?? ""}
      batchError={batchErrorByDealId[item.id]}
      isPreparingBatch={isPreparingBatch}
      onOpenDeal={handleOpenDeal}
      onOpenDealProgress={handleOpenDealProgress}
      onToggleDetails={handleToggleDetails}
      onRefreshBrief={(id) => void loadAllChannelBrief(id, true)}
      onChangeInstruction={(id, val) =>
        setInstructionsByDealId((prev) => ({ ...prev, [id]: val }))
      }
      onClearInstruction={(id) =>
        setInstructionsByDealId((prev) => {
          const next = { ...prev };
          delete next[id];
          return next;
        })
      }
      onSubmitShortcut={() => void handlePrepareBatchPlans()}
      onPlanResolved={handlePlanResolved}
      onDirectActionCompleted={handleDirectActionCompleted}
    />
  );

  const hasBottomBar = pendingInstructions.length > 0 || readyPlanItems.length >= 2;

  return (
    <SlideOverPanel
      isOpen={isOpen}
      onClose={onClose}
      size="default"
      noBodyPadding
      ariaLabel="Pipeline AI Manager"
      title={
        <div className="flex items-center gap-2 min-w-0">
          <GeminiIcon
            thinking={isValidating || isPreparingBatch || Boolean(briefLoadingId)}
            className="w-4 h-4 text-[#A78BFA] shrink-0"
          />
          <span className="text-sm font-bold text-slate-100 truncate">AI Manager</span>
          {priorityItems.length > 0 && (
            <span className="text-xs text-slate-400 tabular-nums shrink-0">
              · {priorityItems.length} to do
            </span>
          )}
        </div>
      }
      headerRight={
        <button
          type="button"
          onClick={() => void mutate()}
          disabled={isValidating || isPreparingBatch}
          className="h-8 w-8 rounded-full hover:bg-[#3A3B3C] text-slate-400 hover:text-slate-100 inline-flex items-center justify-center cursor-pointer disabled:opacity-50"
          title="Refresh list"
          aria-label="Refresh list"
        >
          <RefreshCw
            className={`w-3.5 h-3.5 ${isValidating ? "animate-spin text-[#C7F33C]" : ""}`}
          />
        </button>
      }
    >
      {(data?.isCompanyHolidayToday || data?.viewerOnLeaveToday) && (
        <div className="px-5 py-2 border-b border-[#333538] bg-[#1F2023] text-[11px] text-slate-300 shrink-0">
          {data.viewerOnLeaveToday
            ? "You are marked on leave today."
            : "Company holiday today — scheduled alerts are paused."}
        </div>
      )}

      <div className="flex-1 overflow-y-auto custom-scrollbar">
        {isLoading && !data ? (
          <div className="py-16 flex flex-col items-center justify-center gap-2.5 text-slate-400 text-xs">
            <GeminiIcon thinking className="w-6 h-6 text-[#A78BFA]" />
            <span>Loading your priorities...</span>
          </div>
        ) : allItems.length === 0 ? (
          <div className="py-16 px-6 text-center space-y-1.5">
            <p className="text-sm font-medium text-slate-200">No AI-tracked cards yet</p>
            <p className="text-xs text-slate-400">
              Turn on AI on any Pipeline card to see recommended next actions here.
            </p>
          </div>
        ) : (
          <>
            {priorityItems.length === 0 ? (
              <div className="px-5 py-8 text-center space-y-1 border-b border-[#333538]">
                <p className="text-sm font-medium text-slate-100">All caught up</p>
                <p className="text-xs text-slate-400">
                  No urgent items need action right now.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-[#333538]">
                {priorityItems.map((item, idx) => renderRow(item, idx + 1))}
              </div>
            )}

            {caughtUpItems.length > 0 && (
              <div className="border-t border-[#333538]">
                <button
                  type="button"
                  onClick={() => setShowCaughtUp((v) => !v)}
                  className="w-full px-5 py-3 flex items-center justify-between text-xs text-slate-400 hover:text-slate-200 hover:bg-[#2C2E30]/50 transition-colors cursor-pointer"
                >
                  <span>Up to date ({caughtUpItems.length})</span>
                  {showCaughtUp ? (
                    <ChevronUp className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5" />
                  )}
                </button>

                {showCaughtUp && (
                  <div className="divide-y divide-[#333538] border-t border-[#333538]/70">
                    {caughtUpItems.map((item) => renderRow(item, null))}
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>

      {hasBottomBar && (
        <div className="px-5 py-3 border-t border-[#333538] bg-[#1F2023] space-y-2 shrink-0">
          {pendingInstructions.length === 0 && sameAccountReplyConflicts.length > 0 && (
            <div className="flex items-start gap-2 rounded-lg bg-[#E5B84B]/12 border border-[#E5B84B]/35 px-2.5 py-1.5 text-[11px] text-[#F3D06B]">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>
                Multiple replies ready for{" "}
                <strong>{sameAccountReplyConflicts.map((c) => c.companyName).join(", ")}</strong> —
                review individually to avoid sending duplicate messages.
              </span>
            </div>
          )}

          <div className="flex items-center justify-between gap-3">
            {pendingInstructions.length > 0 ? (
              <>
                <div className="flex items-center gap-2 text-xs text-slate-300">
                  <span>
                    {pendingInstructions.length} instruction
                    {pendingInstructions.length === 1 ? "" : "s"} queued
                  </span>
                  <button
                    type="button"
                    disabled={isPreparingBatch}
                    onClick={() => setInstructionsByDealId({})}
                    className="text-slate-500 hover:text-slate-200 cursor-pointer disabled:opacity-40"
                  >
                    Clear
                  </button>
                </div>

                <button
                  type="button"
                  disabled={isPreparingBatch}
                  onClick={() => void handlePrepareBatchPlans()}
                  className="h-8 px-4 rounded-full bg-[#C7F33C] hover:bg-[#b5df32] text-black text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {isPreparingBatch ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Preparing...</span>
                    </>
                  ) : (
                    <>
                      <GeminiIcon className="w-3.5 h-3.5" />
                      <span>Prepare Plans ({pendingInstructions.length})</span>
                    </>
                  )}
                </button>
              </>
            ) : (
              <>
                <span className="text-xs text-slate-300">
                  {readyPlanItems.length} plan{readyPlanItems.length === 1 ? "" : "s"} ready to run
                </span>

                <button
                  type="button"
                  disabled={isApprovingAll || sameAccountReplyConflicts.length > 0}
                  onClick={() => void handleApproveAllReady()}
                  className="h-8 px-4 rounded-full bg-[#C7F33C] hover:bg-[#b5df32] text-black text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45"
                >
                  {isApprovingAll ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Executing...</span>
                    </>
                  ) : (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      <span>Approve All ({readyPlanItems.length})</span>
                    </>
                  )}
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </SlideOverPanel>
  );
}
