"use client";

import React, { useEffect, useState } from "react";
import { ArrowUp, RefreshCw } from "lucide-react";
import { GeminiIcon } from "@/components/ui/GeminiIcon";
import {
  AiOverviewSourcePill,
  type AiOverviewShellChip,
  type AiOverviewShellContent,
  type AiOverviewShellSourceKind,
} from "./AiOverviewPrimitives";

export {
  AiOverviewEmptyCtaBar,
  AiOverviewSourcePill,
  type AiOverviewEmptyCtaBarProps,
  type AiOverviewShellBullet,
  type AiOverviewShellChip,
  type AiOverviewShellContent,
  type AiOverviewShellSourceKind,
} from "./AiOverviewPrimitives";

const AI_OVERVIEW_HIDDEN_STORAGE_KEY = "sb_crm_ai_overview_hidden";
const AI_OVERVIEW_HIDDEN_EVENT = "sb-crm-ai-overview-hidden-change";
let cachedOverviewHiddenPref: boolean | null = null;

function readOverviewHiddenPref(): boolean {
  if (cachedOverviewHiddenPref !== null) return cachedOverviewHiddenPref;
  if (typeof window === "undefined") return false;
  try {
    const stored = window.localStorage.getItem(AI_OVERVIEW_HIDDEN_STORAGE_KEY);
    cachedOverviewHiddenPref = stored === "1";
    return cachedOverviewHiddenPref;
  } catch {
    return false;
  }
}

function writeOverviewHiddenPref(hidden: boolean): void {
  cachedOverviewHiddenPref = hidden;
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(AI_OVERVIEW_HIDDEN_STORAGE_KEY, hidden ? "1" : "0");
    window.dispatchEvent(new CustomEvent<boolean>(AI_OVERVIEW_HIDDEN_EVENT, { detail: hidden }));
  } catch {
    // Ignore storage access errors in restricted environments
  }
}

export interface AiOverviewShellProps {
  scopeBadge?: string | null;
  headerTitleTooltip?: string;
  content: AiOverviewShellContent | null;
  isLoading: boolean;
  isRefreshing?: boolean;
  onRefresh?: () => void;
  headerActions?: React.ReactNode;
  topBodySlot?: React.ReactNode;
  extraBodySlot?: React.ReactNode;
  onSelectSource?: (source: AiOverviewShellSourceKind) => void;
  onAskQuestion?: (question: string) => void;
  askPlaceholder?: string;
  chips?: AiOverviewShellChip[];
  composerTopSlot?: React.ReactNode;
  allowEmptyAsk?: boolean;
  bodyWrapper?: (body: React.ReactNode) => React.ReactNode;
  onBodyScroll?: () => void;
  /** Visual mode: "launcher" (1-row right bar that opens AI Mode), "bubble" (docked in Left AI Mode), or "card" (standalone). */
  variant?: "card" | "launcher" | "bubble";
  /** Click handler for variant="launcher" to open Left AI Mode. */
  onLaunchAiMode?: () => void;
  /** Increment to auto-collapse AI Overview locally (e.g. when entering a Gmail thread/composer). */
  collapseSignal?: number;
  resetKey?: string;
}

/**
 * Shared Google-Style AI Overview Shell consumed by BOTH /pipeline (DealAiOverviewCard)
 * and /radar (TrackingAiOverviewCard) across Activity, Gmail, WhatsApp, and LINE tabs.
 *
 * Guarantees identical visual language, smooth 260ms CSS Grid show/hide animation,
 * persistent cross-tab hide/show memory, and bottom "Ask anything" -> slide-in AI Mode box.
 */
export function AiOverviewShell({
  scopeBadge = null,
  headerTitleTooltip,
  content,
  isLoading,
  isRefreshing = false,
  onRefresh,
  headerActions,
  topBodySlot,
  extraBodySlot,
  onSelectSource,
  onAskQuestion,
  askPlaceholder = "Ask anything",
  chips = [],
  composerTopSlot,
  allowEmptyAsk = false,
  bodyWrapper,
  onBodyScroll,
  variant = "card",
  onLaunchAiMode,
  collapseSignal = 0,
  resetKey = "",
}: AiOverviewShellProps) {
  const isBubble = variant === "bubble";
  const isLauncher = variant === "launcher";
  const [isHidden, setIsHidden] = useState<boolean>(() =>
    isBubble ? false : readOverviewHiddenPref()
  );
  const [question, setQuestion] = useState("");
  const [prevResetKey, setPrevResetKey] = useState(resetKey);
  const [prevCollapseSignal, setPrevCollapseSignal] = useState(collapseSignal);

  if (resetKey !== prevResetKey) {
    setPrevResetKey(resetKey);
    setQuestion("");
  }

  if (collapseSignal !== prevCollapseSignal) {
    setPrevCollapseSignal(collapseSignal);
    if (collapseSignal > 0 && !isHidden) {
      setIsHidden(true);
    }
  }

  useEffect(() => {
    if (isBubble || typeof window === "undefined") return;
    const onSync = (e: Event) => {
      const detail = (e as CustomEvent<boolean>).detail;
      if (typeof detail === "boolean") {
        setIsHidden(detail);
      }
    };
    window.addEventListener(AI_OVERVIEW_HIDDEN_EVENT, onSync);
    return () => window.removeEventListener(AI_OVERVIEW_HIDDEN_EVENT, onSync);
  }, [isBubble]);

  const toggleHidden = () => {
    const next = !isHidden;
    if (!isBubble) writeOverviewHiddenPref(next);
    setIsHidden(next);
  };

  const canLaunchAsk = Boolean(question.trim()) || allowEmptyAsk;

  const handleLaunchAsk = () => {
    const trimmed = question.trim();
    if (!canLaunchAsk || !onAskQuestion) return;
    setQuestion("");
    onAskQuestion(trimmed);
  };

  if (!content && !isLoading && !isLauncher) return null;

  if (isLauncher) {
    return (
      <div
        role="button"
        tabIndex={0}
        onClick={() => onLaunchAiMode?.()}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onLaunchAiMode?.();
          }
        }}
        title={headerTitleTooltip || "Click to open AI Mode"}
        aria-label="Open AI Mode"
        className="shrink-0 w-full rounded-2xl bg-[#1F2023] border border-[#323438] hover:border-[#8AB4F8]/55 hover:bg-[#26282C] text-[#E8EAED] transition-colors duration-200 flex items-center justify-between gap-2 cursor-pointer select-none py-2 px-3"
      >
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <GeminiIcon thinking={Boolean(isLoading || isRefreshing)} className="w-4 h-4 text-[#8AB4F8] shrink-0" />
          <span className="text-[13px] font-medium text-[#E8EAED] shrink-0">AI Overview</span>
          {scopeBadge && (
            <span data-ai-overview-badge="true" className="px-2 py-0.5 rounded-full bg-[#303134] text-[10.5px] font-medium text-[#BDC1C6] shrink-0">
              {scopeBadge}
            </span>
          )}
          {content?.highlightedPhrase && (
            <span className="text-[11.5px] text-[#9AA0A6] truncate hidden sm:inline">
              · {content.highlightedPhrase}
            </span>
          )}
        </div>
        {headerActions && (
          <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
            {headerActions}
          </div>
        )}
      </div>
    );
  }

  return (
    <div
      role="region"
      aria-label="AI Overview"
      className={
        isBubble
          ? "shrink-0 w-full rounded-[22px] rounded-tl-[6px] bg-[#252728] border border-[#383A40] hover:border-[#4E5157] text-[#E8EAED] transition-colors duration-200"
          : "shrink-0 w-full rounded-2xl bg-[#1F2023] border border-[#323438] hover:border-[#4A4D52]/80 text-[#E8EAED] transition-colors duration-200"
      }
    >
      {/* Unified Header Row — click anywhere to smoothly toggle Show/Hide */}
      <div
        role="button"
        tabIndex={0}
        onClick={toggleHidden}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            toggleHidden();
          }
        }}
        aria-expanded={!isHidden}
        title={isHidden ? "Click to show AI Overview" : "Click to hide AI Overview"}
        className={`flex items-center justify-between gap-2 shrink-0 cursor-pointer select-none py-2 px-3 hover:bg-[#26282C]/70 transition-colors ${
          isHidden
            ? isBubble
              ? "rounded-[22px] rounded-tl-[6px]"
              : "rounded-2xl"
            : isBubble
              ? "rounded-t-[22px] rounded-tl-[6px]"
              : "rounded-t-2xl"
        }`}
      >
        <div className="flex items-center gap-2 min-w-0" title={headerTitleTooltip}>
          <GeminiIcon
            thinking={Boolean(isLoading || isRefreshing)}
            className={`w-4 h-4 text-[#8AB4F8] shrink-0 transition-transform duration-[260ms] ${
              isLoading || isRefreshing
                ? "scale-105 opacity-100"
                : isHidden
                  ? "scale-90 opacity-85"
                  : "scale-100 opacity-100"
            }`}
          />
          <span className="text-[13px] font-medium text-[#E8EAED] shrink-0">
            AI Overview
          </span>
          {scopeBadge && (
            <span
              data-ai-overview-badge="true"
              className="px-2 py-0.5 rounded-full bg-[#303134] text-[10.5px] font-medium text-[#BDC1C6] shrink-0"
            >
              {scopeBadge}
            </span>
          )}
        </div>

        {content && (headerActions || onRefresh) && (
          <div
            className={`flex items-center gap-1 shrink-0 transition-opacity duration-200 ${
              isHidden ? "opacity-0 pointer-events-none" : "opacity-100"
            }`}
            onClick={(e) => e.stopPropagation()}
          >
            {headerActions}
            {onRefresh && (
              <button
                type="button"
                disabled={isRefreshing}
                onClick={onRefresh}
                title="Refresh AI Overview"
                aria-label="Refresh AI Overview"
                className="p-1.5 rounded-lg text-[#9AA0A6] hover:text-[#E8EAED] hover:bg-[#303134] transition-colors cursor-pointer disabled:opacity-40"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? "animate-spin" : ""}`} />
              </button>
            )}
          </div>
        )}
      </div>

      {/* Smooth CSS Grid Accordion Body (height + opacity + subtle slide) */}
      <div
        aria-hidden={isHidden}
        className={`grid transition-[grid-template-rows,opacity] duration-[260ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${
          isHidden ? "grid-rows-[0fr] opacity-0 pointer-events-none" : "grid-rows-[1fr] opacity-100"
        }`}
      >
        <div className="overflow-hidden min-h-0 rounded-b-2xl">
          <div
            className={`px-4 pb-3 pt-1 flex flex-col max-h-[52vh] transition-transform duration-[260ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${
              isHidden ? "-translate-y-1.5" : "translate-y-0"
            }`}
          >
            {isLoading && !content ? (
              <div className="flex flex-col gap-2 py-2 animate-pulse">
                <div className="h-3.5 w-11/12 rounded bg-[#303134]" />
                <div className="h-3.5 w-4/5 rounded bg-[#23437D]/60" />
                <div className="h-3 w-3/5 rounded bg-[#303134] mt-1.5" />
                <div className="h-3 w-5/6 rounded bg-[#303134]" />
              </div>
            ) : content ? (
              <>
                <div
                  onScroll={onBodyScroll}
                  className="flex-1 min-h-0 overflow-y-auto custom-scrollbar pr-1 flex flex-col"
                >
                  {topBodySlot}

                  {(() => {
                    const overviewTextNode = (
                      <>
                        {/* Lead Paragraph with Google Blue Highlight + Inline Source Pills */}
                        <p
                          data-annotation-block="true"
                          data-ai-overview-lead="true"
                          className="text-[13px] leading-[1.7] text-[#E8EAED]"
                        >
                          {content.leadBeforeHighlight ? `${content.leadBeforeHighlight} ` : ""}
                          <mark className="bg-[#23437D] text-[#E8F0FE] rounded-[4px] px-1.5 py-0.5 font-normal">
                            {content.highlightedPhrase}
                          </mark>
                          {content.leadAfterHighlight ? ` ${content.leadAfterHighlight}` : ""}
                          {content.leadSources.map((src) => (
                            <AiOverviewSourcePill
                              key={src}
                              source={src}
                              onSelect={onSelectSource}
                            />
                          ))}
                        </p>

                        {/* Structured Advisor Bullets */}
                        {content.bullets.length > 0 && (
                          <div className="mt-3.5">
                            <h4
                              data-annotation-block="true"
                              className="text-[14px] font-semibold text-[#E8EAED] mb-2"
                            >
                              {content.sectionHeading}
                            </h4>
                            <ul className="flex flex-col gap-2.5 pl-1">
                              {content.bullets.map((b, idx) => (
                                <li
                                  key={idx}
                                  data-annotation-block="true"
                                  className="text-[13px] leading-[1.65] text-[#D2D5DA] flex items-start gap-2"
                                >
                                  <span
                                    data-annotation-ignore="true"
                                    className="text-[#9AA0A6] mt-0.5 select-none shrink-0"
                                  >
                                    •
                                  </span>
                                  <div className="min-w-0">
                                    <span className="font-semibold text-[#E8EAED]">
                                      {b.label}:{" "}
                                    </span>
                                    <span>{b.text}</span>
                                    {b.sources?.map((src) => (
                                      <AiOverviewSourcePill
                                        key={src}
                                        source={src}
                                        onSelect={onSelectSource}
                                      />
                                    ))}
                                  </div>
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}

                        {content.closingNote && (
                          <p
                            data-annotation-block="true"
                            className="mt-3 text-[13px] leading-[1.65] text-[#BDC1C6]"
                          >
                            {content.closingNote}
                          </p>
                        )}
                      </>
                    );
                    return bodyWrapper ? bodyWrapper(overviewTextNode) : overviewTextNode;
                  })()}

                  {extraBodySlot}
                </div>

                {/* Pinned Bottom "Ask anything" Bar (hidden when docked as bubble inside AI Mode) */}
                {!isBubble && onAskQuestion && (
                  <div className="mt-2.5 shrink-0">
                    {composerTopSlot}
                    {chips.length > 0 ? (
                      <div className="rounded-[22px] bg-[#28292C] px-3.5 pt-2.5 pb-2 flex flex-col gap-2">
                        <textarea
                          rows={question.includes("\n") || question.length > 65 ? 2 : 1}
                          value={question}
                          onChange={(e) => setQuestion(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" && !e.shiftKey) {
                              e.preventDefault();
                              handleLaunchAsk();
                            }
                          }}
                          placeholder={askPlaceholder}
                          className="w-full bg-transparent text-[13.5px] text-[#E8EAED] placeholder:text-[#9AA0A6] focus:outline-none resize-none leading-relaxed max-h-24"
                        />
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                            {chips.map((chip) => (
                              <button
                                key={chip.id}
                                type="button"
                                onClick={chip.onClick}
                                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium bg-[#303134] hover:bg-[#3A3C40] text-[#D2D5DA] hover:text-white transition-colors cursor-pointer"
                              >
                                {chip.icon}
                                <span>{chip.label}</span>
                              </button>
                            ))}
                          </div>
                          <button
                            type="button"
                            disabled={!canLaunchAsk}
                            onClick={handleLaunchAsk}
                            title="Open AI Mode"
                            aria-label="Ask AI"
                            className={`w-8 h-8 rounded-full flex items-center justify-center transition-colors shrink-0 ${
                              canLaunchAsk
                                ? "bg-[#8AB4F8] text-[#111317] hover:bg-[#A8C7FA] cursor-pointer"
                                : "bg-[#303134] text-[#5F6368] cursor-not-allowed"
                            }`}
                          >
                            <ArrowUp className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="rounded-[22px] bg-[#28292C] pl-3.5 pr-2 py-2 flex items-end gap-2">
                        <textarea
                          rows={question.includes("\n") || question.length > 58 ? 2 : 1}
                          value={question}
                          onChange={(e) => setQuestion(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" && !e.shiftKey) {
                              e.preventDefault();
                              handleLaunchAsk();
                            }
                          }}
                          placeholder={askPlaceholder}
                          className="flex-1 min-w-0 bg-transparent text-[13.5px] text-[#E8EAED] placeholder:text-[#9AA0A6] focus:outline-none resize-none leading-relaxed max-h-24 py-0.5"
                        />
                        <button
                          type="button"
                          disabled={!canLaunchAsk}
                          onClick={handleLaunchAsk}
                          title="Open AI Mode"
                          aria-label="Ask AI"
                          className={`w-8 h-8 rounded-full flex items-center justify-center transition-colors shrink-0 ${
                            canLaunchAsk
                              ? "bg-[#8AB4F8] text-[#111317] hover:bg-[#A8C7FA] cursor-pointer"
                              : "bg-[#303134] text-[#5F6368] cursor-not-allowed"
                          }`}
                        >
                          <ArrowUp className="w-4 h-4" />
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
