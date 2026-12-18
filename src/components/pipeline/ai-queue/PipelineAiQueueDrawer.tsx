"use client";

import React, { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import useSWR from "swr";
import {
  ArrowUpRight,
  ChevronDown,
  ChevronUp,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import { GeminiIcon } from "@/components/ui/GeminiIcon";
import { SlideOverPanel } from "@/components/ui/overlays";
import {
  fetchDealAiOverview,
  fetchPipelineAiQueueGet,
} from "@/lib/pipeline-drawer-fetchers";
import type { DealAiOverviewDTO } from "@/lib/ai-agent/types";
import type {
  AiQueueReason,
  PipelineAiQueueItemDTO,
  PipelineAiQueueResponseDTO,
} from "@/lib/pipeline/ai-queue/ai-queue-core";

export interface PipelineAiQueueDrawerProps {
  isOpen: boolean;
  onClose: () => void;
}

type QueueFilterTab = "all" | "action" | "unreplied" | "watching";

const FILTER_TABS: Array<{ id: QueueFilterTab; label: string }> = [
  { id: "all", label: "All" },
  { id: "action", label: "Action Required" },
  { id: "unreplied", label: "Unreplied" },
  { id: "watching", label: "Watching" },
];

function reasonPillClass(reason: AiQueueReason): string {
  if (reason.code === "PENDING_AI_PLAN") {
    return "bg-[#A78BFA]/15 border-[#A78BFA]/45 text-[#DDD6FE]";
  }
  if (reason.severity === "critical") {
    return "bg-[#E05A5A]/15 border-[#E05A5A]/45 text-[#FCA5A5]";
  }
  if (reason.severity === "warning") {
    return "bg-[#E5B84B]/15 border-[#E5B84B]/45 text-[#F3D06B]";
  }
  return "bg-[#3A3B3C] border-[#4E4F50] text-slate-300";
}

function formatCompactValue(value: number, currency: string): string | null {
  if (!value || value <= 0) return null;
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: currency || "THB",
      maximumFractionDigits: 0,
    }).format(value);
  } catch {
    return `${currency || "THB"} ${value.toLocaleString()}`;
  }
}

export function PipelineAiQueueDrawer({
  isOpen,
  onClose,
}: PipelineAiQueueDrawerProps) {
  const router = useRouter();
  const [activeFilter, setActiveFilter] = useState<QueueFilterTab>("action");
  const [searchQuery, setSearchQuery] = useState("");
  const [expandedDealId, setExpandedDealId] = useState<string | null>(null);
  const [briefByDealId, setBriefByDealId] = useState<
    Record<string, DealAiOverviewDTO | null>
  >({});
  const [briefLoadingId, setBriefLoadingId] = useState<string | null>(null);
  const [briefErrorByDealId, setBriefErrorByDealId] = useState<
    Record<string, string | null>
  >({});

  const { data, isLoading, isValidating, mutate } =
    useSWR<PipelineAiQueueResponseDTO>(
      isOpen ? "pipeline-ai-queue" : null,
      fetchPipelineAiQueueGet,
      {
        revalidateOnFocus: false,
        dedupingInterval: 20_000,
      }
    );

  const filteredItems = useMemo(() => {
    const items = data?.items ?? [];
    const byTab = items.filter((item) => {
      if (activeFilter === "action") return item.urgency !== "WATCHING";
      if (activeFilter === "unreplied") {
        return item.reasons.some(
          (r) =>
            r.code === "UNREPLIED_GMAIL" ||
            r.code === "UNREPLIED_WHATSAPP" ||
            r.code === "UNREPLIED_LINE"
        );
      }
      if (activeFilter === "watching") return item.urgency === "WATCHING";
      return true;
    });

    const q = searchQuery.trim().toLowerCase();
    if (!q) return byTab;
    return byTab.filter((item) =>
      `${item.topic} ${item.companyName || ""} ${item.stageName || ""} ${item.ownerName || ""} ${item.cachedHeadline || ""}`
        .toLowerCase()
        .includes(q)
    );
  }, [data?.items, activeFilter, searchQuery]);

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
          [dealId]: res.error || "Unable to generate card brief.",
        }));
        return;
      }
      setBriefByDealId((prev) => ({ ...prev, [dealId]: res.data ?? null }));
    } catch (err) {
      setBriefErrorByDealId((prev) => ({
        ...prev,
        [dealId]: err instanceof Error ? err.message : "Failed to load brief.",
      }));
    } finally {
      setBriefLoadingId((curr) => (curr === dealId ? null : curr));
    }
  };

  const handleToggleBrief = (dealId: string) => {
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

  return (
    <SlideOverPanel
      isOpen={isOpen}
      onClose={onClose}
      size="default"
      noBodyPadding
      ariaLabel="Pipeline AI Action Queue"
      title={
        <div className="flex items-center gap-2 min-w-0">
          <GeminiIcon
            thinking={isValidating || Boolean(briefLoadingId)}
            className="w-4 h-4 text-[#A78BFA] shrink-0"
          />
          <span className="text-sm font-bold text-slate-100 truncate">
            AI Action Queue
          </span>
          <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-[#3A3B3C] text-slate-300 tabular-nums shrink-0">
            {data?.totalTracked ?? 0} tracked
          </span>
        </div>
      }
      headerRight={
        <button
          type="button"
          onClick={() => void mutate()}
          disabled={isValidating}
          className="h-8 px-2.5 rounded-full border border-[#4E4F50] hover:bg-[#3A3B3C] text-xs font-medium text-slate-200 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          title="Refresh queue (0 AI tokens)"
        >
          <RefreshCw
            className={`w-3.5 h-3.5 ${isValidating ? "animate-spin text-[#C7F33C]" : ""}`}
          />
          <span>Refresh</span>
        </button>
      }
      subBar={
        <div className="h-11 px-4 border-b border-[#333538] flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-1 overflow-x-auto hide-scrollbar">
            {FILTER_TABS.map((t) => {
              const active = activeFilter === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setActiveFilter(t.id)}
                  className={`px-2.5 py-1 rounded-full text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                    active
                      ? "bg-[#303235] text-[#C7F33C]"
                      : "text-slate-400 hover:text-slate-200"
                  }`}
                >
                  {t.label}
                </button>
              );
            })}
          </div>
        </div>
      }
    >
      {/* Summary Strip */}
      <div className="px-4 py-3 border-b border-[#333538] grid grid-cols-3 gap-3 shrink-0">
        <div>
          <div className="text-[11px] uppercase text-center tracking-wider text-slate-400 font-semibold">
            Action Needed
          </div>
          <div className="text-lg font-bold text-center text-[#C7F33C] tabular-nums">
            {data?.actionRequiredCount ?? 0}
          </div>
        </div>
        <div>
          <div className="text-[11px] uppercase text-center tracking-wider text-slate-400 font-semibold">
            Critical
          </div>
          <div className="text-lg font-bold text-center text-[#F07171] tabular-nums">
            {data?.criticalCount ?? 0}
          </div>
        </div>
        <div>
          <div className="text-[11px] uppercase text-center tracking-wider text-slate-400 font-semibold">
            Unreplied Inbox
          </div>
          <div className="text-lg font-bold text-center text-[#F3D06B] tabular-nums">
            {data?.unrepliedChannelCount ?? 0}
          </div>
        </div>
      </div>

      {/* Search Input */}
      <div className="px-4 py-2.5 border-b border-[#333538] shrink-0">
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Filter AI-tracked deals by topic, account, or owner..."
            className="w-full h-8 pl-8 pr-8 rounded-lg bg-[#2C2E30] border border-[#3A3B3C]/80 focus:outline-none focus:border-[#C7F33C] text-xs text-slate-200 placeholder-slate-500"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery("")}
              aria-label="Clear filter"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Queue Body */}
      <div className="flex-1 overflow-y-auto custom-scrollbar divide-y divide-[#3A3B3C]/60">
          {isLoading && !data ? (
            <div className="py-16 flex flex-col items-center justify-center gap-2.5 text-slate-400 text-xs">
              <GeminiIcon thinking className="w-6 h-6 text-[#A78BFA]" />
              <span>Scanning AI-tracked deals...</span>
            </div>
          ) : filteredItems.length === 0 ? (
            <div className="py-16 px-6 text-center space-y-1.5">
              <p className="text-sm font-medium text-slate-200">
                No matching AI-tracked deals
              </p>
              <p className="text-xs text-slate-400">
                Enable AI Overview on any Pipeline deal card to track actions and cross-channel briefings here.
              </p>
            </div>
          ) : (
            filteredItems.map((item) => {
              const isExpanded = expandedDealId === item.id;
              const brief = briefByDealId[item.id];
              const isBriefLoading = briefLoadingId === item.id;
              const briefError = briefErrorByDealId[item.id];
              const formattedVal = formatCompactValue(item.value, item.currency);

              return (
                <div key={item.id} className="px-4 py-3.5 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`w-2 h-2 rounded-full shrink-0 ${
                            item.urgency === "CRITICAL"
                              ? "bg-[#E05A5A]"
                              : item.urgency === "ACTION_NEEDED"
                              ? "bg-[#E5B84B]"
                              : "bg-slate-500"
                          }`}
                        />
                        <button
                          type="button"
                          onClick={() => handleOpenDeal(item)}
                          className="text-xs font-semibold text-slate-100 hover:text-[#C7F33C] truncate text-left cursor-pointer"
                        >
                          {item.topic}
                        </button>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-400">
                        {item.companyName && (
                          <span className="text-slate-300 font-medium truncate max-w-[200px]">
                            {item.companyName}
                          </span>
                        )}
                        {item.stageName && <span>· {item.stageName}</span>}
                        {item.ownerName && <span>· {item.ownerName}</span>}
                        {formattedVal && (
                          <span className="text-[#C7F33C] font-semibold tabular-nums">
                            · {formattedVal}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleToggleBrief(item.id)}
                        className="h-7 px-2.5 rounded-full bg-[#C7F33C]/12 border border-[#C7F33C]/25 hover:bg-[#C7F33C]/20 text-[11px] font-medium text-[#C7F33C] inline-flex items-center gap-1 cursor-pointer"
                        title="Generate or view All-Channel AI Brief for this card"
                      >
                        <GeminiIcon
                          thinking={isBriefLoading}
                          className="w-3.5 h-3.5 shrink-0"
                        />
                        <span>Brief</span>
                        {isExpanded ? (
                          <ChevronUp className="w-3 h-3" />
                        ) : (
                          <ChevronDown className="w-3 h-3" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleOpenDeal(item)}
                        className="h-7 px-2.5 rounded-full border border-[#4E4F50] hover:bg-[#3A3B3C] text-[11px] font-medium text-slate-200 inline-flex items-center gap-1 cursor-pointer"
                        title={`Open card (${item.primaryTab})`}
                      >
                        <span>Open</span>
                        <ArrowUpRight className="w-3 h-3" />
                      </button>
                    </div>
                  </div>

                  {/* Reason Pills */}
                  {item.reasons.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {item.reasons.map((r) => (
                        <span
                          key={r.code}
                          className={`px-2 py-0.5 rounded-full border text-[10px] font-semibold ${reasonPillClass(r)}`}
                        >
                          {r.label}
                        </span>
                      ))}
                    </div>
                  )}

                  {/* 0-Token Cached Summary Preview */}
                  {item.cachedHeadline && !isExpanded && (
                    <p className="text-xs text-slate-300 line-clamp-2 leading-relaxed">
                      {item.cachedHeadline}
                    </p>
                  )}

                  {/* On-Demand All-Channel Card Briefing Surface */}
                  {isExpanded && (
                    <div className="rounded-2xl bg-[#1F2023] border border-[#323438] px-4 py-3.5 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#C7F33C]">
                          <GeminiIcon thinking={isBriefLoading} className="w-4 h-4 shrink-0" />
                          <span>All-Channel Card Brief</span>
                        </div>
                        <button
                          type="button"
                          disabled={isBriefLoading}
                          onClick={() => void loadAllChannelBrief(item.id, true)}
                          className="text-[11px] text-slate-400 hover:text-slate-200 inline-flex items-center gap-1 cursor-pointer disabled:opacity-40"
                        >
                          <RefreshCw
                            className={`w-3 h-3 ${isBriefLoading ? "animate-spin" : ""}`}
                          />
                          <span>Refresh</span>
                        </button>
                      </div>

                      {isBriefLoading && !brief ? (
                        <div className="py-4 flex items-center gap-2.5 text-xs text-slate-400">
                          <GeminiIcon thinking className="w-4 h-4 text-[#A78BFA] shrink-0" />
                          <span>Synthesizing Activity, Gmail, WhatsApp &amp; LINE...</span>
                        </div>
                      ) : briefError ? (
                        <p className="text-xs text-rose-400">{briefError}</p>
                      ) : brief ? (
                        <div className="space-y-2 text-xs text-slate-200 leading-relaxed">
                          <p>
                            {brief.leadBeforeHighlight}{" "}
                            <span className="px-1 py-0.5 rounded bg-[#23437D]/70 text-[#E8F0FE] font-medium">
                              {brief.highlightedPhrase}
                            </span>{" "}
                            {brief.leadAfterHighlight}
                          </p>
                          {brief.bullets.length > 0 && (
                            <ul className="space-y-1.5 pt-1 border-t border-[#323438]">
                              {brief.bullets.map((b, idx) => (
                                <li key={idx} className="text-slate-300">
                                  <span className="font-semibold text-slate-100">
                                    {b.label}:{" "}
                                  </span>
                                  <span>{b.text}</span>
                                </li>
                              ))}
                            </ul>
                          )}
                          {brief.closingNote && (
                            <p className="pt-1 border-t border-[#323438] text-[11px] text-[#C7F33C]">
                              {brief.closingNote}
                            </p>
                          )}
                        </div>
                      ) : null}
                    </div>
                  )}
                </div>
              );
            })
          )}
      </div>
    </SlideOverPanel>
  );
}
