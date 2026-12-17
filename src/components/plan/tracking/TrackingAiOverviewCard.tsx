"use client";

import React, { useEffect, useState } from "react";
import useSWR from "swr";
import {
  ArrowRight,
  ChevronDown,
  MessageSquarePlus,
  Send,
} from "lucide-react";
import type {
  TrackingAiOverviewDto,
  TrackingOverviewScope,
} from "@/lib/plan/core/tracking-ai-overview";
import {
  normalizeTrackingGoal,
  TRACKING_GOALS,
  type TrackingGoal,
} from "@/lib/plan/core/tracking-types";
import {
  AiOverviewShell,
  type AiOverviewShellChip,
  type AiOverviewShellSourceKind,
} from "@/components/ui/AiOverviewShell";
import type { TrackingAdvisorLaunchPayload } from "./TrackingAiAdvisorDrawer";

export interface TrackingAiOverviewCardProps {
  entityId: string;
  scope?: TrackingOverviewScope;
  trackingStage: string | null;
  trackingGoal: TrackingGoal;
  hasUnreadReply: boolean;
  latestActivityId: string | null;
  activitiesCount: number;
  isAwaitingCustomerReply?: boolean;
  advisorTurnCount?: number;
  onChangeGoal?: (nextGoal: TrackingGoal) => Promise<void>;
  onOpenAdvisor?: (req: TrackingAdvisorLaunchPayload) => void;
  onSelectSource?: (source: AiOverviewShellSourceKind) => void;
  onOverviewLoaded?: (overview: TrackingAiOverviewDto | null) => void;
}

async function fetchOverview(url: string): Promise<TrackingAiOverviewDto | null> {
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) return null;
  const data = (await res.json()) as { overview?: TrackingAiOverviewDto | null };
  return data.overview ?? null;
}

/**
 * Google-Style AI Overview card for /radar (Activity + Gmail History tabs),
 * powered by the shared AiOverviewShell so visual design, smooth show/hide animation,
 * Ask anything -> AI Mode flow, and smart reply chips stay 100% synced with /pipeline.
 */
export const TrackingAiOverviewCard = React.memo(function TrackingAiOverviewCard({
  entityId,
  scope = "activity",
  trackingStage,
  trackingGoal,
  hasUnreadReply,
  latestActivityId,
  activitiesCount,
  isAwaitingCustomerReply = false,
  advisorTurnCount = 0,
  onChangeGoal,
  onOpenAdvisor,
  onSelectSource,
  onOverviewLoaded,
}: TrackingAiOverviewCardProps) {
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isGoalMenuOpen, setIsGoalMenuOpen] = useState(false);
  const [isSavingGoal, setIsSavingGoal] = useState(false);

  const normalizedGoal = normalizeTrackingGoal(trackingGoal);
  const currentGoalMeta =
    TRACKING_GOALS.find((g) => g.id === normalizedGoal) ?? TRACKING_GOALS[0];

  const swrKey = entityId
    ? `/api/plan/tracking/${entityId}/overview?scope=${scope}&s=${encodeURIComponent(trackingStage || "")}&g=${encodeURIComponent(normalizedGoal)}&u=${hasUnreadReply ? "1" : "0"}&a=${encodeURIComponent(latestActivityId || "")}&n=${activitiesCount}`
    : null;

  const { data: overview, isLoading, mutate } = useSWR<TrackingAiOverviewDto | null>(
    swrKey,
    fetchOverview,
    {
      revalidateOnFocus: false,
      revalidateOnReconnect: false,
      dedupingInterval: 120_000,
      keepPreviousData: true,
    }
  );

  // Guard against rendering a stale overview belonging to the opposite scope during rapid tab switches
  const activeOverview =
    overview && (!overview.scope || overview.scope === scope) ? overview : null;

  useEffect(() => {
    onOverviewLoaded?.(activeOverview);
  }, [activeOverview, onOverviewLoaded]);

  const handleForceRefresh = async () => {
    if (isRefreshing || !entityId) return;
    setIsRefreshing(true);
    try {
      const fresh = await fetchOverview(
        `/api/plan/tracking/${entityId}/overview?scope=${scope}&refresh=1`
      );
      if (fresh) {
        await mutate(fresh, { revalidate: false });
      }
    } finally {
      setIsRefreshing(false);
    }
  };

  const handleSelectGoal = async (nextGoal: TrackingGoal) => {
    setIsGoalMenuOpen(false);
    if (!onChangeGoal || nextGoal === normalizedGoal) return;
    setIsSavingGoal(true);
    try {
      await onChangeGoal(nextGoal);
      const fresh = await fetchOverview(
        `/api/plan/tracking/${entityId}/overview?scope=${scope}&refresh=1`
      );
      if (fresh) {
        await mutate(fresh, { revalidate: false });
      }
    } finally {
      setIsSavingGoal(false);
    }
  };

  const tokenTitle = activeOverview
    ? activeOverview.cacheHit
      ? "Loaded from fingerprint cache (0 tokens)"
      : activeOverview.tokensUsed > 0
        ? `Generated via ${activeOverview.modelUsed} (${activeOverview.tokensUsed} tokens)`
        : `Generated locally (${activeOverview.modelUsed}, 0 tokens)`
    : undefined;

  const scopeBadge = scope === "gmail" ? "Gmail" : null;

  const chips: AiOverviewShellChip[] = onOpenAdvisor
    ? scope === "gmail"
      ? [
          {
            id: "draft-gmail-reply",
            label: isAwaitingCustomerReply ? "Draft follow-up" : "Draft Gmail reply",
            icon: <Send className="w-3 h-3 text-[#8AB4F8]" />,
            onClick: () =>
              onOpenAdvisor({
                mode: "ask",
                scope: "gmail",
                requestedActionType: "SEND_EMAIL_REPLY",
                displayLabel: isAwaitingCustomerReply
                  ? "Draft Gmail follow-up"
                  : "Draft Gmail reply",
                prompt: isAwaitingCustomerReply
                  ? "Draft a warm, concise B2B Gmail follow-up for this thread based on our latest sent email and company dossier."
                  : "Analyze the latest customer Gmail message and draft a concise, natural B2B reply tailored to our tracking goal.",
              }),
          },
          {
            id: "log-gmail-activity",
            label: "Log email to Activity",
            icon: <MessageSquarePlus className="w-3 h-3 text-[#8AB4F8]" />,
            onClick: () =>
              onOpenAdvisor({
                mode: "ask",
                scope: "gmail",
                requestedActionType: "LOG_ACTIVITY",
                displayLabel: "Log email to Activity",
                prompt:
                  "Summarize the latest Gmail thread progress into a concise 1-2 sentence CRM Activity update.",
              }),
          },
        ]
      : [
          {
            id: "draft-email",
            label: hasUnreadReply ? "Draft Gmail reply" : "Draft follow-up",
            icon: <Send className="w-3 h-3 text-[#8AB4F8]" />,
            onClick: () =>
              onOpenAdvisor({
                mode: "ask",
                scope: "activity",
                requestedActionType: "SEND_EMAIL_REPLY",
                displayLabel: hasUnreadReply
                  ? "Draft Gmail reply"
                  : "Draft follow-up email",
                prompt: hasUnreadReply
                  ? "Draft a clear B2B Gmail reply addressing the customer's latest email based on our goal and dossier."
                  : "Draft a concise, friendly B2B Gmail follow-up matching this company's current tracking stage and goal.",
              }),
          },
          {
            id: "log-activity",
            label: "Summarize to Activity",
            icon: <MessageSquarePlus className="w-3 h-3 text-[#8AB4F8]" />,
            onClick: () =>
              onOpenAdvisor({
                mode: "ask",
                scope: "activity",
                requestedActionType: "LOG_ACTIVITY",
                displayLabel: "Summarize to Activity",
                prompt:
                  "Summarize the latest progress and next action for this company into a short CRM Activity update.",
              }),
          },
        ]
    : [];

  return (
    <AiOverviewShell
      scopeBadge={scopeBadge}
      headerTitleTooltip={tokenTitle}
      content={activeOverview}
      isLoading={isLoading}
      isRefreshing={isRefreshing}
      onRefresh={() => void handleForceRefresh()}
      onSelectSource={onSelectSource}
      resetKey={`${entityId}:${scope}`}
      onAskQuestion={
        onOpenAdvisor
          ? (trimmed) =>
              onOpenAdvisor({
                mode: "ask",
                scope,
                prompt: scopeBadge ? `[Tab: ${scopeBadge}] ${trimmed}` : trimmed,
                displayLabel: trimmed,
              })
          : undefined
      }
      chips={chips}
      headerActions={
        activeOverview ? (
          <>
            {advisorTurnCount > 0 && onOpenAdvisor && (
              <button
                type="button"
                onClick={() => onOpenAdvisor({ mode: "resume", scope })}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#23437D]/60 hover:bg-[#23437D] text-[11px] font-medium text-[#E8F0FE] transition-colors cursor-pointer"
              >
                <span>AI Chat ({Math.ceil(advisorTurnCount / 2)})</span>
                <ArrowRight className="w-3 h-3" />
              </button>
            )}
            {onChangeGoal && (
              <div className="relative">
                <button
                  type="button"
                  disabled={isSavingGoal}
                  onClick={() => setIsGoalMenuOpen((v) => !v)}
                  title="Set relationship goal so AI tailors advice to your real intent"
                  className="inline-flex items-center gap-1 h-6 px-2 rounded-full bg-[#28292C] border border-[#3C4043] hover:border-[#C7F33C]/70 text-[10.5px] font-medium text-[#BDC1C6] hover:text-[#E8EAED] transition-colors cursor-pointer disabled:opacity-40"
                >
                  <span>{isSavingGoal ? "Saving..." : currentGoalMeta.shortLabel}</span>
                  <ChevronDown className="w-2.5 h-2.5 opacity-70" />
                </button>
                {isGoalMenuOpen && (
                  <div className="absolute right-0 mt-1 w-44 rounded-xl bg-[#1C1C1D] border border-[#4E4F50] p-1 z-30">
                    {TRACKING_GOALS.map((g) => (
                      <button
                        key={g.id}
                        type="button"
                        onClick={() => void handleSelectGoal(g.id)}
                        className={`w-full text-left px-2.5 py-1.5 rounded-lg text-[11px] transition-colors cursor-pointer ${
                          g.id === normalizedGoal
                            ? "bg-[#C7F33C]/12 text-[#C7F33C] font-semibold"
                            : "text-slate-200 hover:bg-[#2A2C2E]"
                        }`}
                      >
                        {g.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </>
        ) : null
      }
    />
  );
});
