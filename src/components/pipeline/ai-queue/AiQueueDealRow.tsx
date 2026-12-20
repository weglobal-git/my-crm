"use client";

import React from "react";
import {
  ArrowUpRight,
  ChevronDown,
  ChevronUp,
  RefreshCw,
} from "lucide-react";
import { GeminiIcon } from "@/components/ui/GeminiIcon";
import type { DealAiOverviewDTO } from "@/lib/ai-agent/types";
import type { PipelineAiQueueItemDTO } from "@/lib/pipeline/ai-queue/ai-queue-core";
import { formatRelativeAgeShort } from "@/lib/pipeline/ai-queue/decision-options";
import { AiQueueDecisionPanel } from "./AiQueueDecisionPanel";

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

function getReplyWaitingHint(item: PipelineAiQueueItemDTO): string | null {
  if (item.reasons.some((r) => r.code === "UNREPLIED_WHATSAPP")) return "WhatsApp reply waiting";
  if (item.reasons.some((r) => r.code === "UNREPLIED_GMAIL")) return "Gmail reply waiting";
  if (item.reasons.some((r) => r.code === "UNREPLIED_LINE")) return "LINE reply waiting";
  return null;
}

export interface AiQueueDealRowProps {
  item: PipelineAiQueueItemDTO;
  priorityRank: number | null;
  companyHolidays: ReadonlyArray<string>;
  isExpanded: boolean;
  brief: DealAiOverviewDTO | null | undefined;
  isBriefLoading: boolean;
  briefError: string | null | undefined;
  instruction: string;
  batchError: string | null | undefined;
  isPreparingBatch: boolean;
  onOpenDeal: (item: PipelineAiQueueItemDTO) => void;
  onOpenDealProgress: (item: PipelineAiQueueItemDTO) => void;
  onToggleDetails: (dealId: string) => void;
  onRefreshBrief: (dealId: string) => void;
  onChangeInstruction: (dealId: string, val: string) => void;
  onClearInstruction: (dealId: string) => void;
  onSubmitShortcut: () => void;
  onPlanResolved: (dealId: string) => void;
  onDirectActionCompleted: (dealId: string) => void;
}

export function AiQueueDealRow({
  item,
  priorityRank,
  companyHolidays,
  isExpanded,
  brief,
  isBriefLoading,
  briefError,
  instruction,
  batchError,
  isPreparingBatch,
  onOpenDeal,
  onOpenDealProgress,
  onToggleDetails,
  onRefreshBrief,
  onChangeInstruction,
  onClearInstruction,
  onSubmitShortcut,
  onPlanResolved,
  onDirectActionCompleted,
}: AiQueueDealRowProps) {
  const formattedVal = formatCompactValue(item.value, item.currency);
  const replyHint = getReplyWaitingHint(item);

  const lastUpdateAge = formatRelativeAgeShort(item.lastActivityAt, new Date());

  const metaParts: string[] = [];
  if (item.companyName) metaParts.push(item.companyName);
  if (item.ownerName) metaParts.push(item.ownerName);
  if (formattedVal) metaParts.push(formattedVal);
  if (lastUpdateAge) metaParts.push(`Updated ${lastUpdateAge}`);
  if (item.ownerOnLeaveToday) metaParts.push("On leave today");

  const situationLine = (item.cachedHeadline || "").trim();
  const nextLine = (item.cachedClosingNote || "").trim();
  const showDistinctNext = Boolean(
    nextLine && nextLine.toLowerCase() !== situationLine.toLowerCase()
  );
  const indentClass = priorityRank !== null ? "pl-7" : "";

  return (
    <div className="px-5 py-4 space-y-2.5">
      {/* Title & Minimal Meta */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2.5 min-w-0 flex-1">
          {priorityRank !== null && (
            <span className="w-5 h-5 mt-0.5 rounded-full bg-[#303235] text-[11px] font-bold text-slate-200 flex items-center justify-center shrink-0 tabular-nums">
              {priorityRank}
            </span>
          )}
          <div className="min-w-0 flex-1">
            <button
              type="button"
              onClick={() => onOpenDeal(item)}
              className="group inline-flex items-center gap-1 text-[13px] font-semibold text-slate-100 hover:text-[#C7F33C] text-left max-w-full cursor-pointer"
            >
              <span className="truncate">{item.topic}</span>
              <ArrowUpRight className="w-3.5 h-3.5 text-slate-500 group-hover:text-[#C7F33C] shrink-0 transition-colors" />
            </button>

            {metaParts.length > 0 && (
              <div className="text-[11px] text-slate-400 mt-0.5 truncate">
                {metaParts.join(" · ")}
                {replyHint && <span className="text-[#F3D06B]"> · {replyHint}</span>}
              </div>
            )}

            {item.productionFlow && (
              <button
                type="button"
                onClick={() => onOpenDealProgress(item)}
                className="mt-1 inline-flex items-center gap-1 text-[11px] text-left max-w-full hover:underline cursor-pointer"
              >
                <span
                  className={`font-medium shrink-0 ${
                    item.productionFlow.slaOverdue
                      ? "text-[#F07171]"
                      : item.productionFlow.waitingOn === "SALE"
                      ? "text-[#C7F33C]"
                      : item.productionFlow.blockedByInternalOps
                      ? "text-[#F3D06B]"
                      : "text-slate-300"
                  }`}
                >
                  {item.productionFlow.statusLabel}
                </span>
                {item.productionFlow.detailHint && (
                  <span className="text-slate-400 truncate">
                    · {item.productionFlow.detailHint}
                  </span>
                )}
              </button>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={() => onToggleDetails(item.id)}
          className="text-[11px] text-slate-400 hover:text-slate-100 inline-flex items-center gap-1 pt-0.5 shrink-0 cursor-pointer"
        >
          <span>{isExpanded ? "Hide" : "Summary"}</span>
          {isExpanded ? (
            <ChevronUp className="w-3 h-3" />
          ) : (
            <ChevronDown className="w-3 h-3" />
          )}
        </button>
      </div>

      {/* Current Situation (primary) + Next Step Hint (secondary) */}
      {(situationLine || nextLine) && !isExpanded && (
        <div className={`space-y-1 ${indentClass}`}>
          {situationLine && (
            <p className="text-xs text-slate-200 leading-relaxed line-clamp-3">
              {situationLine}
            </p>
          )}
          {showDistinctNext && (
            <p className="text-[11px] text-slate-400 leading-relaxed line-clamp-2">
              <span className="text-slate-300 font-medium">Next: </span>
              {nextLine}
            </p>
          )}
        </div>
      )}

      {/* On-Demand Full Summary */}
      {isExpanded && (
        <div
          className={`rounded-xl bg-[#1F2023] border border-[#323438] px-3.5 py-3 space-y-2 ${
            priorityRank !== null ? "ml-7" : ""
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-medium text-slate-400">Full deal summary</span>
            <button
              type="button"
              disabled={isBriefLoading}
              onClick={() => onRefreshBrief(item.id)}
              className="text-[11px] text-slate-400 hover:text-slate-200 inline-flex items-center gap-1 cursor-pointer disabled:opacity-40"
            >
              <RefreshCw className={`w-3 h-3 ${isBriefLoading ? "animate-spin" : ""}`} />
              <span>Refresh</span>
            </button>
          </div>

          {isBriefLoading && !brief ? (
            <div className="py-2 flex items-center gap-2 text-xs text-slate-400">
              <GeminiIcon thinking className="w-3.5 h-3.5 text-[#A78BFA] shrink-0" />
              <span>Reading Activity, Gmail, WhatsApp &amp; LINE...</span>
            </div>
          ) : briefError ? (
            <p className="text-xs text-rose-400">{briefError}</p>
          ) : brief ? (
            <div className="space-y-1.5 text-xs text-slate-200 leading-relaxed">
              <p>
                {brief.leadBeforeHighlight} {brief.highlightedPhrase} {brief.leadAfterHighlight}
              </p>
              {brief.bullets.length > 0 && (
                <ul className="space-y-1 pt-1 border-t border-[#323438] text-slate-300">
                  {brief.bullets.map((b, idx) => (
                    <li key={idx}>
                      <span className="font-medium text-slate-100">{b.label}: </span>
                      <span>{b.text}</span>
                    </li>
                  ))}
                </ul>
              )}
              {brief.closingNote && (
                <p className="pt-1 border-t border-[#323438] text-[11px] text-[#C7F33C]">
                  Next: {brief.closingNote}
                </p>
              )}
            </div>
          ) : null}
        </div>
      )}

      {/* Uniform Structured Decision Choices on every card (Pending AI Plan integrates as choice #1) */}
      <div className={indentClass}>
        <AiQueueDecisionPanel
          dealId={item.id}
          dealTopic={item.topic}
          options={item.decisionOptions ?? []}
          pendingPlan={item.pendingPlan}
          companyHolidays={companyHolidays}
          ownerLeaveDates={item.ownerLeaveDates ?? []}
          otherInstruction={instruction}
          batchError={batchError}
          isPreparingBatch={isPreparingBatch}
          onChangeOtherInstruction={onChangeInstruction}
          onClearOtherInstruction={onClearInstruction}
          onSubmitOtherShortcut={onSubmitShortcut}
          onPlanResolved={onPlanResolved}
          onOpenDealProgress={() => onOpenDealProgress(item)}
          onActionCompleted={onDirectActionCompleted}
        />
      </div>
    </div>
  );
}
