"use client";

import React, { useState } from "react";
import useSWR from "swr";
import {
  Building2,
  ChevronDown,
  ChevronUp,
  FileText,
  Landmark,
  Loader2,
  Mail,
  RefreshCw,
} from "lucide-react";
import type {
  TrackingAiOverviewDto,
  TrackingOverviewSource,
} from "@/lib/plan/core/tracking-ai-overview";
import {
  normalizeTrackingGoal,
  TRACKING_GOALS,
  type TrackingGoal,
} from "@/lib/plan/core/tracking-types";

interface TrackingAiOverviewCardProps {
  entityId: string;
  trackingStage: string | null;
  trackingGoal: TrackingGoal;
  hasUnreadReply: boolean;
  latestActivityId: string | null;
  activitiesCount: number;
  onChangeGoal?: (nextGoal: TrackingGoal) => Promise<void>;
}

function GeminiFourPointStar({ className = "w-4 h-4" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <defs>
        <linearGradient id="radar-ai-star" x1="0" y1="0" x2="24" y2="24" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#8AB4F8" />
          <stop offset="50%" stopColor="#669DF6" />
          <stop offset="100%" stopColor="#A8C7FA" />
        </linearGradient>
      </defs>
      <path
        d="M12 2C12.8 7.6 16.4 11.2 22 12C16.4 12.8 12.8 16.4 12 22C11.2 16.4 7.6 12.8 2 12C7.6 11.2 11.2 7.6 12 2Z"
        fill="url(#radar-ai-star)"
      />
    </svg>
  );
}

function SourcePill({ source }: { source: TrackingOverviewSource }) {
  const meta =
    source === "EMAIL"
      ? { label: "Email", Icon: Mail }
      : source === "INTEL"
        ? { label: "Intel", Icon: Building2 }
        : source === "FINANCE"
          ? { label: "Finance", Icon: Landmark }
          : { label: "Activity", Icon: FileText };

  const Icon = meta.Icon;
  return (
    <span className="inline-flex items-center gap-1 ml-1.5 px-1.5 py-0.5 rounded-md bg-[#303134] text-[10.5px] font-medium text-[#BDC1C6] align-middle select-none">
      <Icon className="w-2.5 h-2.5 text-[#9AA0A6] shrink-0" />
      <span>{meta.label}</span>
    </span>
  );
}

async function fetchOverview(url: string): Promise<TrackingAiOverviewDto | null> {
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) return null;
  const data = (await res.json()) as { overview?: TrackingAiOverviewDto | null };
  return data.overview ?? null;
}

/**
 * Google-Style AI Overview card for /radar Progress Tracking Activity tab,
 * matching /pipeline's DealAiOverviewCard design with fingerprint caching (0-token repeat loads).
 */
export const TrackingAiOverviewCard = React.memo(function TrackingAiOverviewCard({
  entityId,
  trackingStage,
  trackingGoal,
  hasUnreadReply,
  latestActivityId,
  activitiesCount,
  onChangeGoal,
}: TrackingAiOverviewCardProps) {
  const [isCollapsed, setIsCollapsed] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isGoalMenuOpen, setIsGoalMenuOpen] = useState(false);
  const [isSavingGoal, setIsSavingGoal] = useState(false);

  const normalizedGoal = normalizeTrackingGoal(trackingGoal);
  const currentGoalMeta =
    TRACKING_GOALS.find((g) => g.id === normalizedGoal) ?? TRACKING_GOALS[0];

  const swrKey = entityId
    ? `/api/plan/tracking/${entityId}/overview?s=${encodeURIComponent(trackingStage || "")}&g=${encodeURIComponent(normalizedGoal)}&u=${hasUnreadReply ? "1" : "0"}&a=${encodeURIComponent(latestActivityId || "")}&n=${activitiesCount}`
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

  const handleForceRefresh = async () => {
    if (isRefreshing || !entityId) return;
    setIsRefreshing(true);
    try {
      const fresh = await fetchOverview(
        `/api/plan/tracking/${entityId}/overview?refresh=1`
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
        `/api/plan/tracking/${entityId}/overview?refresh=1`
      );
      if (fresh) {
        await mutate(fresh, { revalidate: false });
      }
    } finally {
      setIsSavingGoal(false);
    }
  };

  if (isLoading && !overview) {
    return (
      <div
        role="region"
        aria-label="AI Overview"
        className="shrink-0 w-full rounded-2xl bg-[#1F2023] border border-[#323438] px-4 py-3.5 flex flex-col gap-3"
      >
        <div className="flex items-center gap-2">
          <GeminiFourPointStar className="w-4 h-4 animate-pulse" />
          <span className="text-[13px] font-medium text-[#E8EAED]">AI Overview</span>
          <Loader2 className="w-3.5 h-3.5 animate-spin text-[#8AB4F8] ml-1" />
        </div>
        <div className="flex flex-col gap-2 animate-pulse">
          <div className="h-3.5 w-11/12 rounded bg-[#303134]" />
          <div className="h-3.5 w-4/5 rounded bg-[#23437D]/60" />
          <div className="h-3 w-3/5 rounded bg-[#303134] mt-1" />
          <div className="h-3 w-5/6 rounded bg-[#303134]" />
        </div>
      </div>
    );
  }

  if (!overview) return null;

  const tokenTitle = overview.cacheHit
    ? "Loaded from fingerprint cache (0 tokens)"
    : overview.tokensUsed > 0
      ? `Generated via ${overview.modelUsed} (${overview.tokensUsed} tokens)`
      : `Generated locally (${overview.modelUsed}, 0 tokens)`;

  return (
    <div
      role="region"
      aria-label="AI Overview"
      className="shrink-0 w-full rounded-2xl bg-[#1F2023] border border-[#323438] px-4 py-3.5 text-[#E8EAED]"
    >
      {/* Header Row matching /pipeline DealAiOverviewCard */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0" title={tokenTitle}>
          <GeminiFourPointStar className="w-4 h-4 shrink-0" />
          <span className="text-[13px] font-medium text-[#E8EAED]">
            AI Overview
          </span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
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
          <button
            type="button"
            disabled={isRefreshing}
            onClick={() => void handleForceRefresh()}
            title="Refresh AI Overview"
            aria-label="Refresh AI Overview"
            className="p-1.5 rounded-lg text-[#9AA0A6] hover:text-[#E8EAED] hover:bg-[#303134] transition-colors cursor-pointer disabled:opacity-40"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${isRefreshing ? "animate-spin" : ""}`}
            />
          </button>
          <button
            type="button"
            onClick={() => setIsCollapsed((v) => !v)}
            title={isCollapsed ? "Expand AI Overview" : "Collapse AI Overview"}
            aria-label={isCollapsed ? "Expand AI Overview" : "Collapse AI Overview"}
            className="p-1.5 rounded-lg text-[#9AA0A6] hover:text-[#E8EAED] hover:bg-[#303134] transition-colors cursor-pointer"
          >
            {isCollapsed ? (
              <ChevronDown className="w-3.5 h-3.5" />
            ) : (
              <ChevronUp className="w-3.5 h-3.5" />
            )}
          </button>
        </div>
      </div>

      {!isCollapsed && (
        <div className="mt-3 flex flex-col">
          {/* Lead Paragraph with Google Blue Highlight + Inline Source Pills */}
          <p className="text-[13px] leading-[1.7] text-[#E8EAED]">
            {overview.leadBeforeHighlight ? `${overview.leadBeforeHighlight} ` : ""}
            <mark className="bg-[#23437D] text-[#E8F0FE] rounded-[4px] px-1.5 py-0.5 font-normal">
              {overview.highlightedPhrase}
            </mark>
            {overview.leadAfterHighlight ? ` ${overview.leadAfterHighlight}` : ""}
            {overview.leadSources.map((src) => (
              <SourcePill key={src} source={src} />
            ))}
          </p>

          {/* Structured Advisor Section */}
          {overview.bullets.length > 0 && (
            <div className="mt-3.5">
              <h4 className="text-[14px] font-semibold text-[#E8EAED] mb-2">
                {overview.sectionHeading}
              </h4>
              <ul className="flex flex-col gap-2.5 pl-1">
                {overview.bullets.map((b, idx) => (
                  <li
                    key={idx}
                    className="text-[13px] leading-[1.65] text-[#D2D5DA] flex items-start gap-2"
                  >
                    <span className="text-[#9AA0A6] mt-0.5 select-none shrink-0">
                      •
                    </span>
                    <div className="min-w-0">
                      <span className="font-semibold text-[#E8EAED]">
                        {b.label}:{" "}
                      </span>
                      <span>{b.text}</span>
                      {b.sources?.map((src) => (
                        <SourcePill key={src} source={src} />
                      ))}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {overview.closingNote && (
            <p className="mt-3 text-[13px] leading-[1.65] text-[#BDC1C6]">
              {overview.closingNote}
            </p>
          )}
        </div>
      )}
    </div>
  );
});
