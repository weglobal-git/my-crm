"use client";

import React, { useEffect, useState } from "react";
import Image from "next/image";
import {
  ArrowRight,
  ArrowUp,
  Building2,
  FileText,
  Landmark,
  Loader2,
  Package,
  RefreshCw,
} from "lucide-react";
import { GeminiIcon } from "@/components/ui/GeminiIcon";

export type AiOverviewShellSourceKind =
  | "EMAIL"
  | "ACTIVITY"
  | "WHATSAPP"
  | "LINE"
  | "QUOTATION"
  | "CATALOG"
  | "INTEL"
  | "FINANCE";

export interface AiOverviewShellBullet {
  label: string;
  text: string;
  sources?: AiOverviewShellSourceKind[];
}

export interface AiOverviewShellContent {
  leadBeforeHighlight: string;
  highlightedPhrase: string;
  leadAfterHighlight: string;
  leadSources: AiOverviewShellSourceKind[];
  sectionHeading: string;
  bullets: AiOverviewShellBullet[];
  closingNote?: string | null;
}

export interface AiOverviewShellChip {
  id: string;
  label: string;
  icon?: React.ReactNode;
  onClick: () => void;
}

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

export function AiOverviewSourcePill({
  source,
  onSelect,
  variant = "overview",
}: {
  source: AiOverviewShellSourceKind;
  onSelect?: (source: AiOverviewShellSourceKind) => void;
  variant?: "overview" | "mode";
}) {
  const icon =
    source === "LINE" ? (
      <Image src="/line-icon.svg" alt="" width={12} height={12} unoptimized className="shrink-0" />
    ) : source === "WHATSAPP" ? (
      <Image src="/whatsapp-icon.svg" alt="" width={12} height={12} unoptimized className="shrink-0" />
    ) : source === "EMAIL" ? (
      <Image src="/gmail-icon.svg" alt="" width={12} height={12} unoptimized className="shrink-0" />
    ) : source === "CATALOG" ? (
      <Package className="w-3 h-3 text-[#8AB4F8] shrink-0" />
    ) : source === "INTEL" ? (
      <Building2 className="w-3 h-3 text-[#9AA0A6] shrink-0" />
    ) : source === "FINANCE" ? (
      <Landmark className="w-3 h-3 text-[#9AA0A6] shrink-0" />
    ) : (
      <FileText className="w-3 h-3 text-[#9AA0A6] shrink-0" />
    );

  const label =
    source === "LINE"
      ? "LINE"
      : source === "WHATSAPP"
        ? "WhatsApp"
        : source === "EMAIL"
          ? "Email"
          : source === "QUOTATION"
            ? "Quotation"
            : source === "CATALOG"
              ? "Catalog"
              : source === "INTEL"
                ? "Intel"
                : source === "FINANCE"
                  ? "Finance"
                  : "Activity";

  const bgClass = variant === "mode" ? "bg-[#2B2C30]" : "bg-[#303134]";
  const canJump = Boolean(
    onSelect && (source === "EMAIL" || source === "WHATSAPP" || source === "LINE")
  );

  if (canJump) {
    return (
      <button
        type="button"
        onClick={() => onSelect?.(source)}
        title={`Open ${label} tab`}
        className={`inline-flex items-center gap-1 ml-1.5 px-2 py-0.5 rounded-full ${bgClass} hover:bg-[#3A3C40] text-[11px] font-medium text-[#BDC1C6] hover:text-white align-middle leading-none transition-colors cursor-pointer`}
      >
        {icon}
        <span>{label}</span>
      </button>
    );
  }

  return (
    <span
      className={`inline-flex items-center gap-1 ml-1.5 px-2 py-0.5 rounded-full ${bgClass} text-[11px] font-medium text-[#BDC1C6] align-middle leading-none`}
    >
      {icon}
      <span>{label}</span>
    </span>
  );
}

export interface AiOverviewEmptyCtaBarProps {
  scopeBadge?: string | null;
  ctaLabel?: string;
  ctaHref?: string;
  onCtaClick?: () => void;
}

/**
 * Compact 1-row AI Overview bar for unconnected or empty channel tabs (0 AI calls).
 * Shared across /pipeline and /radar so Gmail / WhatsApp / LINE setup cards match 100%.
 */
export function AiOverviewEmptyCtaBar({
  scopeBadge,
  ctaLabel,
  ctaHref,
  onCtaClick,
}: AiOverviewEmptyCtaBarProps) {
  const ctaClass =
    "inline-flex items-center gap-1 px-3 py-1 rounded-full bg-[#C7F33C]/12 border border-[#C7F33C]/30 hover:bg-[#C7F33C]/20 text-[11px] font-medium text-[#C7F33C] transition-colors cursor-pointer shrink-0";

  return (
    <div
      role="region"
      aria-label="AI Overview"
      className="shrink-0 w-full rounded-2xl bg-[#1F2023] border border-[#323438] px-3.5 py-2.5 flex items-center justify-between gap-2.5"
    >
      <div className="flex items-center gap-2 min-w-0">
        <GeminiIcon className="w-3.5 h-3.5 text-[#8AB4F8] shrink-0" />
        <span className="text-[12.5px] font-medium text-[#E8EAED] shrink-0">
          AI Overview
        </span>
        {scopeBadge && (
          <span className="px-2 py-0.5 rounded-full bg-[#303134] text-[10px] font-medium text-[#BDC1C6] shrink-0">
            {scopeBadge}
          </span>
        )}
      </div>

      {ctaLabel && ctaHref ? (
        <a href={ctaHref} className={ctaClass}>
          <span>{ctaLabel}</span>
          <ArrowRight className="w-3 h-3" />
        </a>
      ) : ctaLabel && onCtaClick ? (
        <button type="button" onClick={onCtaClick} className={ctaClass}>
          <span>{ctaLabel}</span>
          <ArrowRight className="w-3 h-3" />
        </button>
      ) : null}
    </div>
  );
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
  resetKey = "",
}: AiOverviewShellProps) {
  const [isHidden, setIsHidden] = useState<boolean>(() => readOverviewHiddenPref());
  const [question, setQuestion] = useState("");
  const [prevResetKey, setPrevResetKey] = useState(resetKey);

  if (resetKey !== prevResetKey) {
    setPrevResetKey(resetKey);
    setQuestion("");
  }

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onSync = (e: Event) => {
      const detail = (e as CustomEvent<boolean>).detail;
      if (typeof detail === "boolean") {
        setIsHidden(detail);
      }
    };
    window.addEventListener(AI_OVERVIEW_HIDDEN_EVENT, onSync);
    return () => window.removeEventListener(AI_OVERVIEW_HIDDEN_EVENT, onSync);
  }, []);

  const toggleHidden = () => {
    const next = !isHidden;
    writeOverviewHiddenPref(next);
    setIsHidden(next);
  };

  const handleLaunchAsk = () => {
    const trimmed = question.trim();
    if (!trimmed || !onAskQuestion) return;
    setQuestion("");
    onAskQuestion(trimmed);
  };

  if (!content && !isLoading) return null;

  return (
    <div
      role="region"
      aria-label="AI Overview"
      className="shrink-0 w-full rounded-2xl bg-[#1F2023] border border-[#323438] hover:border-[#4A4D52]/80 text-[#E8EAED] transition-colors duration-200"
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
          isHidden ? "rounded-2xl" : "rounded-t-2xl"
        }`}
      >
        <div className="flex items-center gap-2 min-w-0" title={headerTitleTooltip}>
          <GeminiIcon
            className={`w-4 h-4 text-[#8AB4F8] shrink-0 transition-transform duration-[260ms] ${
              isLoading && !content
                ? "animate-pulse"
                : isHidden
                  ? "scale-90 opacity-85"
                  : "scale-100 opacity-100"
            }`}
          />
          <span className="text-[13px] font-medium text-[#E8EAED] shrink-0">
            AI Overview
          </span>
          {scopeBadge && (
            <span className="px-2 py-0.5 rounded-full bg-[#303134] text-[10.5px] font-medium text-[#BDC1C6] shrink-0">
              {scopeBadge}
            </span>
          )}
          {isLoading && !content && (
            <Loader2 className="w-3.5 h-3.5 animate-spin text-[#8AB4F8] shrink-0" />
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
                <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar pr-1 flex flex-col">
                  {topBodySlot}

                  {/* Lead Paragraph with Google Blue Highlight + Inline Source Pills */}
                  <p className="text-[13px] leading-[1.7] text-[#E8EAED]">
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
                      <h4 className="text-[14px] font-semibold text-[#E8EAED] mb-2">
                        {content.sectionHeading}
                      </h4>
                      <ul className="flex flex-col gap-2.5 pl-1">
                        {content.bullets.map((b, idx) => (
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
                    <p className="mt-3 text-[13px] leading-[1.65] text-[#BDC1C6]">
                      {content.closingNote}
                    </p>
                  )}

                  {extraBodySlot}
                </div>

                {/* Pinned Bottom "Ask anything" Bar (single-row pill when no chips) */}
                {onAskQuestion && (
                  <div className="mt-2.5 shrink-0">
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
                            disabled={!question.trim()}
                            onClick={handleLaunchAsk}
                            title="Open AI Mode"
                            aria-label="Ask AI"
                            className={`w-8 h-8 rounded-full flex items-center justify-center transition-colors shrink-0 ${
                              question.trim()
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
                          disabled={!question.trim()}
                          onClick={handleLaunchAsk}
                          title="Open AI Mode"
                          aria-label="Ask AI"
                          className={`w-8 h-8 rounded-full flex items-center justify-center transition-colors shrink-0 ${
                            question.trim()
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
