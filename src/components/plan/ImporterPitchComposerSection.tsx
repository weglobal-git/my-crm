"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  Copy,
  Loader2,
  MessageCircle,
  Plus,
  SlidersHorizontal,
  Sparkles,
} from "lucide-react";
import { getCountryConfig } from "@/lib/plan/constants";
import {
  AI_OPENER_SEGMENT_KEY,
  assembleEmailSegmentsFromBlocks,
  DEFAULT_PITCH_BLOCKS,
  getDefaultActiveBlockIds,
  isGeneralInboxEmail,
  type PitchParagraphBlock,
} from "@/lib/plan/core/pitch-blocks";
import {
  buildDefaultPitchSubject,
  buildDutyAdvantagePhrase,
  buildDutyAdvantagePhraseTh,
  extractCleanFirstName,
  formatPitchGreeting,
} from "@/lib/plan/core/pitch-builder";
import {
  PitchBlocksManagerPanel,
  type PitchBlocksManagerHandle,
} from "./PitchBlocksManagerPanel";

export interface ImporterAiPitchData {
  fitScore?: number;
  profileSummary?: string;
  positioningAngle?: string;
  recommendedCategories?: string[];
  recommendedCarebeauSkus?: string[];
  pitchEmailSubject?: string;
  pitchEmailSubjectTh?: string;
  aiOpener?: string;
  aiOpenerTh?: string;
  blockParagraphs?: Record<string, string>;
  blockParagraphsTh?: Record<string, string>;
  activeBlockIds?: string[];
  pitchMessage?: string;
  pitchMessageTh?: string;
  whatsappOpener?: string;
  whatsappOpenerTh?: string;
  targetContactName?: string | null;
  targetContactTitle?: string | null;
  portfolioUrl?: string;
  generatedAt?: string;
}

interface ImporterPitchComposerSectionProps {
  entityId: string;
  companyName: string;
  countryCode: string;
  countryName: string;
  generalEmail: string | null;
  primaryPersonName: string | null;
  primaryPersonEmail: string | null;
  companyWhatsappDigits: string | null;
  keyRetailAccounts: string[];
  ai: ImporterAiPitchData | null;
  isAnalyzing: boolean;
  onAnalyze: (activeBlockIds: string[]) => void;
}

let cachedPitchBlocks: PitchParagraphBlock[] | null = null;

export const ImporterPitchComposerSection = React.memo(
  function ImporterPitchComposerSection({
    entityId,
    companyName,
    countryCode,
    countryName,
    generalEmail,
    primaryPersonName,
    primaryPersonEmail,
    companyWhatsappDigits,
    keyRetailAccounts,
    ai,
    isAnalyzing,
    onAnalyze,
  }: ImporterPitchComposerSectionProps) {
    const [blocks, setBlocks] = useState<PitchParagraphBlock[]>(
      () => cachedPitchBlocks ?? DEFAULT_PITCH_BLOCKS.map((b) => ({ ...b }))
    );
    const [prevEntityId, setPrevEntityId] = useState<string>(entityId);

    const hasDirectBuyerEmail = useMemo(() => {
      if (primaryPersonEmail && !isGeneralInboxEmail(primaryPersonEmail)) return true;
      if (generalEmail && !isGeneralInboxEmail(generalEmail)) return true;
      return false;
    }, [primaryPersonEmail, generalEmail]);

    const [activeBlockIds, setActiveBlockIds] = useState<string[]>(() =>
      getDefaultActiveBlockIds(
        cachedPitchBlocks ?? DEFAULT_PITCH_BLOCKS,
        hasDirectBuyerEmail
      )
    );
    const [includeAiOpener, setIncludeAiOpener] = useState(true);
    const [langTab, setLangTab] = useState<"EN" | "TH">("EN");
    const [hoveredSegmentKey, setHoveredSegmentKey] = useState<string | null>(null);
    const [copiedEmail, setCopiedEmail] = useState(false);
    const [copiedWhatsapp, setCopiedWhatsapp] = useState(false);
    const [isManagerOpen, setIsManagerOpen] = useState(false);
    const [managerAddMode, setManagerAddMode] = useState(false);
    const [isSavingBlocks, setIsSavingBlocks] = useState(false);
    const [saveError, setSaveError] = useState<string | null>(null);
    const [locallyEditedBlockIds, setLocallyEditedBlockIds] = useState<string[]>([]);
    const [prevGeneratedAt, setPrevGeneratedAt] = useState<string | undefined>(
      ai?.generatedAt
    );
    const managerRef = useRef<PitchBlocksManagerHandle>(null);

    if (entityId !== prevEntityId) {
      setPrevEntityId(entityId);
      setActiveBlockIds(getDefaultActiveBlockIds(blocks, hasDirectBuyerEmail));
      setIncludeAiOpener(true);
      setCopiedEmail(false);
      setCopiedWhatsapp(false);
      setLocallyEditedBlockIds([]);
    }
    if (ai?.generatedAt !== prevGeneratedAt) {
      setPrevGeneratedAt(ai?.generatedAt);
      if (locallyEditedBlockIds.length > 0) {
        setLocallyEditedBlockIds([]);
      }
    }

    useEffect(() => {
      if (cachedPitchBlocks) return;
      let cancelled = false;
      void fetch("/api/plan/pitch-blocks", { cache: "no-store" })
        .then((res) => (res.ok ? res.json() : null))
        .then((data: { blocks?: PitchParagraphBlock[] } | null) => {
          if (cancelled || !data?.blocks || data.blocks.length === 0) return;
          cachedPitchBlocks = data.blocks;
          setBlocks(data.blocks);
          setActiveBlockIds(
            getDefaultActiveBlockIds(data.blocks, hasDirectBuyerEmail)
          );
        })
        .catch(() => {
          // Keep built-in defaults on transient failure
        });
      return () => {
        cancelled = true;
      };
    }, [hasDirectBuyerEmail]);

    const countryCfg = useMemo(() => getCountryConfig(countryCode), [countryCode]);
    const dutyAdvantage = useMemo(
      () => buildDutyAdvantagePhrase(countryCfg.ftaDutyPct, countryCfg.regSummary),
      [countryCfg.ftaDutyPct, countryCfg.regSummary]
    );
    const dutyAdvantageTh = useMemo(
      () => buildDutyAdvantagePhraseTh(countryCfg.ftaDutyPct, countryCfg.regSummary),
      [countryCfg.ftaDutyPct, countryCfg.regSummary]
    );

    const curatedProductCategories = useMemo(() => {
      const cats = (ai?.recommendedCategories ?? [])
        .map((c) => c.split(":")[0]?.trim().toLowerCase())
        .filter(Boolean);
      const picks: string[] = [];
      if (cats.some((c) => c.includes("spa"))) {
        picks.push("body scrubs", "massage oils", "spa care products");
      }
      if (cats.some((c) => c.includes("body"))) {
        picks.push("shower creams", "body lotions");
      }
      if (cats.some((c) => c.includes("hair care"))) {
        picks.push("keratin hair treatments", "shampoos");
      }
      if (cats.some((c) => c.includes("facial"))) {
        picks.push("herbal soaps", "facial cleansers");
      }
      const unique = Array.from(new Set(picks)).slice(0, 5);
      if (unique.length === 0) {
        return "body scrubs, massage oils, shower creams, body lotions, and spa care products";
      }
      return unique.length > 1
        ? `${unique.slice(0, -1).join(", ")}, and ${unique[unique.length - 1]}`
        : unique[0];
    }, [ai?.recommendedCategories]);

    const contactFirstName =
      extractCleanFirstName(ai?.targetContactName || primaryPersonName) || null;
    const greetingEn = formatPitchGreeting(
      contactFirstName,
      companyName,
      hasDirectBuyerEmail,
      "EN"
    );
    const greetingTh = formatPitchGreeting(
      contactFirstName,
      companyName,
      hasDirectBuyerEmail,
      "TH"
    );

    const aiOpenerText = ai?.aiOpener?.trim() || null;
    const aiOpenerTextTh = ai?.aiOpenerTh?.trim() || null;

    const effectiveBlockParagraphsEn = useMemo(() => {
      if (!ai?.blockParagraphs) return null;
      if (locallyEditedBlockIds.length === 0) return ai.blockParagraphs;
      const filtered: Record<string, string> = {};
      for (const [k, v] of Object.entries(ai.blockParagraphs)) {
        if (!locallyEditedBlockIds.includes(k)) filtered[k] = v;
      }
      return filtered;
    }, [ai?.blockParagraphs, locallyEditedBlockIds]);

    const effectiveBlockParagraphsTh = useMemo(() => {
      if (!ai?.blockParagraphsTh) return null;
      if (locallyEditedBlockIds.length === 0) return ai.blockParagraphsTh;
      const filtered: Record<string, string> = {};
      for (const [k, v] of Object.entries(ai.blockParagraphsTh)) {
        if (!locallyEditedBlockIds.includes(k)) filtered[k] = v;
      }
      return filtered;
    }, [ai?.blockParagraphsTh, locallyEditedBlockIds]);

    const segmentsEn = useMemo(
      () =>
        assembleEmailSegmentsFromBlocks({
          greeting: greetingEn,
          aiOpener: aiOpenerText,
          includeAiOpener: Boolean(aiOpenerText && includeAiOpener),
          blocks,
          activeBlockIds,
          blockParagraphs: effectiveBlockParagraphsEn,
          language: "EN",
          tokenContext: {
            companyName,
            contactName: contactFirstName || `${companyName} team`,
            country: countryName || countryCfg.name,
            dutyAdvantage,
            retailers: keyRetailAccounts.slice(0, 2).join(" and "),
            productCategories: curatedProductCategories,
          },
        }),
      [
        greetingEn,
        aiOpenerText,
        includeAiOpener,
        blocks,
        activeBlockIds,
        effectiveBlockParagraphsEn,
        companyName,
        contactFirstName,
        countryName,
        countryCfg.name,
        dutyAdvantage,
        keyRetailAccounts,
        curatedProductCategories,
      ]
    );

    const segmentsTh = useMemo(
      () =>
        assembleEmailSegmentsFromBlocks({
          greeting: greetingTh,
          aiOpener: aiOpenerTextTh,
          includeAiOpener: Boolean(aiOpenerTextTh && includeAiOpener),
          blocks,
          activeBlockIds,
          blockParagraphs: effectiveBlockParagraphsTh,
          language: "TH",
          tokenContext: {
            companyName,
            contactName: contactFirstName || companyName,
            country: countryName || countryCfg.name,
            dutyAdvantage: dutyAdvantageTh,
            retailers: keyRetailAccounts.slice(0, 2).join(" / "),
            productCategories: curatedProductCategories,
          },
        }),
      [
        greetingTh,
        aiOpenerTextTh,
        includeAiOpener,
        blocks,
        activeBlockIds,
        effectiveBlockParagraphsTh,
        companyName,
        contactFirstName,
        countryName,
        countryCfg.name,
        dutyAdvantageTh,
        keyRetailAccounts,
        curatedProductCategories,
      ]
    );

    const isThaiView = langTab === "TH";
    const displayedSegments = isThaiView ? segmentsTh : segmentsEn;
    const displayedEmail = useMemo(
      () => displayedSegments.map((s) => s.text).join("\n\n").trim(),
      [displayedSegments]
    );
    const activeHighlightedKey =
      hoveredSegmentKey && displayedSegments.some((s) => s.key === hoveredSegmentKey)
        ? hoveredSegmentKey
        : null;
    const effectiveSubjectEn =
      ai?.pitchEmailSubject || buildDefaultPitchSubject(companyName, "EN");
    const displayedSubject = isThaiView
      ? ai?.pitchEmailSubjectTh?.trim() || buildDefaultPitchSubject(companyName, "TH")
      : effectiveSubjectEn;
    const displayedWhatsapp = isThaiView
      ? ai?.whatsappOpenerTh?.trim() || ai?.whatsappOpener || null
      : ai?.whatsappOpener || null;
    const needsThaiRegenHint = Boolean(
      isThaiView &&
        ai &&
        !ai.aiOpenerTh &&
        (!ai.blockParagraphsTh || Object.keys(ai.blockParagraphsTh).length === 0)
    );

    const toggleBlock = (id: string) => {
      setActiveBlockIds((prev) =>
        prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
      );
    };

    const handleSaveBlocks = async (
      next: PitchParagraphBlock[],
      options?: {
        resetToDefaults?: boolean;
        newlyAddedId?: string;
        editedBlockId?: string;
      }
    ): Promise<boolean> => {
      setIsSavingBlocks(true);
      setSaveError(null);
      try {
        const res = await fetch("/api/plan/pitch-blocks", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(
            options?.resetToDefaults ? { resetToDefaults: true } : { blocks: next }
          ),
        });
        if (!res.ok) {
          const errData = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(errData.error || "Failed to save blocks");
        }
        const saved = (await res.json()) as { blocks: PitchParagraphBlock[] };
        cachedPitchBlocks = saved.blocks;
        setBlocks(saved.blocks);
        if (options?.resetToDefaults) {
          setActiveBlockIds(
            getDefaultActiveBlockIds(saved.blocks, hasDirectBuyerEmail)
          );
          setLocallyEditedBlockIds(saved.blocks.map((b) => b.id));
        } else if (options?.newlyAddedId) {
          const addedId = options.newlyAddedId;
          setActiveBlockIds((prev) =>
            prev.includes(addedId) ? prev : [...prev, addedId]
          );
          setLocallyEditedBlockIds((prev) =>
            prev.includes(addedId) ? prev : [...prev, addedId]
          );
        } else {
          if (options?.editedBlockId) {
            const editedId = options.editedBlockId;
            setLocallyEditedBlockIds((prev) =>
              prev.includes(editedId) ? prev : [...prev, editedId]
            );
          }
          const validIds = new Set(saved.blocks.map((b) => b.id));
          setActiveBlockIds((prev) => prev.filter((id) => validIds.has(id)));
        }
        return true;
      } catch (err) {
        setSaveError(err instanceof Error ? err.message : "Failed to save");
        return false;
      } finally {
        setIsSavingBlocks(false);
      }
    };

    const handleToggleManager = async () => {
      if (isManagerOpen && managerRef.current) {
        const res = await managerRef.current.savePendingDraft();
        if (!res.ok) return;
      }
      setManagerAddMode(false);
      setIsManagerOpen((v) => !v);
    };

    const handleTriggerAnalyze = async () => {
      let nextIds = activeBlockIds;
      if (isManagerOpen && managerRef.current) {
        const res = await managerRef.current.savePendingDraft();
        if (!res.ok) return;
        if (res.newlyAddedId && !nextIds.includes(res.newlyAddedId)) {
          nextIds = [...nextIds, res.newlyAddedId];
        }
      }
      onAnalyze(nextIds);
    };

    const handleCopyEmail = async () => {
      await navigator.clipboard.writeText(
        `Subject: ${displayedSubject}\n\n${displayedEmail}`
      );
      setCopiedEmail(true);
      setTimeout(() => setCopiedEmail(false), 1800);
    };

    const handleCopyWhatsapp = async () => {
      if (!displayedWhatsapp) return;
      await navigator.clipboard.writeText(displayedWhatsapp);
      setCopiedWhatsapp(true);
      setTimeout(() => setCopiedWhatsapp(false), 1800);
    };

    return (
      <section className="pt-3.5 border-t border-[#3A3B3C]/60 space-y-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2 min-w-0">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Email Composer
            </h3>
            {typeof ai?.fitScore === "number" && (
              <span className="text-[11px] font-semibold text-[#C7F33C] tabular-nums">
                Fit {ai.fitScore}/100
              </span>
            )}
          </div>

          <div className="flex items-center gap-3 text-[11px]">
            <button
              type="button"
              disabled={isSavingBlocks}
              onClick={() => void handleToggleManager()}
              className={`inline-flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-40 ${
                isManagerOpen
                  ? "text-[#C7F33C] font-semibold"
                  : "text-slate-400 hover:text-slate-100"
              }`}
            >
              <SlidersHorizontal className="w-3 h-3" />
              <span>{isManagerOpen ? "Done" : "Manage Blocks"}</span>
            </button>

            <button
              type="button"
              disabled={isAnalyzing || isSavingBlocks}
              onClick={() => void handleTriggerAnalyze()}
              className="inline-flex items-center gap-1 font-semibold text-slate-300 hover:text-[#C7F33C] transition-colors cursor-pointer disabled:opacity-40"
              title="Generate fresh humanized wording for every selected paragraph block"
            >
              {isAnalyzing ? (
                <Loader2 className="w-3 h-3 animate-spin text-[#C7F33C]" />
              ) : (
                <Sparkles className="w-3 h-3 text-[#C7F33C]" />
              )}
              <span>
                {isAnalyzing ? "Drafting..." : ai ? "Regenerate AI" : "Generate AI"}
              </span>
            </button>
          </div>
        </div>

        {ai &&
          ((ai.recommendedCategories && ai.recommendedCategories.length > 0) ||
            (ai.recommendedCarebeauSkus &&
              ai.recommendedCarebeauSkus.length > 0)) && (
            <div className="flex flex-wrap gap-1.5">
              {(ai.recommendedCategories ?? []).map((cat, idx) => (
                <span
                  key={`cat-${idx}`}
                  className="px-2 py-0.5 rounded bg-[#3A3B3C]/60 text-[10.5px] text-slate-300"
                >
                  {cat.split(":")[0]}
                </span>
              ))}
              {(ai.recommendedCarebeauSkus ?? []).map((sku, idx) => (
                <span
                  key={`sku-${idx}`}
                  className="px-2 py-0.5 rounded bg-[#C7F33C]/10 text-[10.5px] text-[#C7F33C]"
                >
                  {sku}
                </span>
              ))}
            </div>
          )}

        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[10px] uppercase tracking-wider text-slate-500">
            <span>Paragraph Patterns (AI rephrases each run)</span>
            <span className="normal-case text-slate-500">
              {hasDirectBuyerEmail ? "Direct email" : "General inbox routing"}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {aiOpenerText && (
              <button
                type="button"
                onClick={() => setIncludeAiOpener((v) => !v)}
                onMouseEnter={() => setHoveredSegmentKey(AI_OPENER_SEGMENT_KEY)}
                onMouseLeave={() =>
                  setHoveredSegmentKey((curr) =>
                    curr === AI_OPENER_SEGMENT_KEY ? null : curr
                  )
                }
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium transition-colors cursor-pointer ${
                  activeHighlightedKey === AI_OPENER_SEGMENT_KEY
                    ? "bg-[#C7F33C]/25 text-[#C7F33C]"
                    : includeAiOpener
                      ? "bg-[#C7F33C]/15 text-[#C7F33C]"
                      : "bg-[#3A3B3C]/40 text-slate-500 hover:text-slate-300"
                }`}
              >
                {includeAiOpener ? (
                  <Check className="w-2.5 h-2.5" />
                ) : (
                  <Plus className="w-2.5 h-2.5" />
                )}
                <span>AI Opener</span>
              </button>
            )}

            {blocks.map((block) => {
              const active = activeBlockIds.includes(block.id);
              const isHighlighted = activeHighlightedKey === block.id;
              return (
                <button
                  key={block.id}
                  type="button"
                  onClick={() => toggleBlock(block.id)}
                  onMouseEnter={() => setHoveredSegmentKey(block.id)}
                  onMouseLeave={() =>
                    setHoveredSegmentKey((curr) => (curr === block.id ? null : curr))
                  }
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium transition-colors cursor-pointer ${
                    isHighlighted
                      ? "bg-[#C7F33C]/20 text-[#C7F33C]"
                      : active
                        ? "bg-[#3A3B3C] text-slate-100"
                        : "bg-[#3A3B3C]/30 text-slate-500 hover:text-slate-300"
                  }`}
                >
                  {active ? (
                    <Check className="w-2.5 h-2.5 text-[#C7F33C]" />
                  ) : (
                    <Plus className="w-2.5 h-2.5" />
                  )}
                  <span>{block.title}</span>
                </button>
              );
            })}

            <button
              type="button"
              onClick={() => {
                setManagerAddMode(true);
                setIsManagerOpen(true);
              }}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] text-slate-400 hover:text-[#C7F33C] transition-colors cursor-pointer"
            >
              <Plus className="w-3 h-3" />
              <span>Add Paragraph</span>
            </button>
          </div>
        </div>

        {isManagerOpen && (
          <PitchBlocksManagerPanel
            ref={managerRef}
            key={managerAddMode ? "add" : "manage"}
            blocks={blocks}
            initialAddMode={managerAddMode}
            isSaving={isSavingBlocks}
            saveError={saveError}
            onSaveBlocks={handleSaveBlocks}
          />
        )}

        <div className="pt-1 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <span className="text-[10px] uppercase tracking-wider text-slate-500">
                Day-0 Email
                {contactFirstName
                  ? ` · To ${ai?.targetContactName || primaryPersonName}`
                  : ""}
              </span>
              <div className="text-[12px] font-medium text-slate-100 truncate">
                {displayedSubject}
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <div
                role="tablist"
                aria-label="Email language"
                className="inline-flex items-center rounded bg-[#1C1C1D] p-0.5 text-[10.5px]"
              >
                {(["EN", "TH"] as const).map((lang) => (
                  <button
                    key={lang}
                    type="button"
                    role="tab"
                    aria-selected={langTab === lang}
                    onClick={() => setLangTab(lang)}
                    className={`px-2 py-0.5 rounded font-semibold transition-colors cursor-pointer ${
                      langTab === lang
                        ? "bg-[#3A3B3C] text-[#C7F33C]"
                        : "text-slate-500 hover:text-slate-300"
                    }`}
                  >
                    {lang}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => void handleCopyEmail()}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#3A3B3C] text-[11px] font-medium text-slate-200 hover:text-[#C7F33C] shrink-0 cursor-pointer"
              >
                {copiedEmail ? (
                  <Check className="w-3 h-3 text-[#C7F33C]" />
                ) : (
                  <Copy className="w-3 h-3" />
                )}
                <span>{copiedEmail ? "Copied" : "Copy"}</span>
              </button>
            </div>
          </div>

          {needsThaiRegenHint && (
            <p className="text-[10.5px] text-amber-300/80">
              Click Regenerate AI above to generate synced TH wording for AI-rewritten paragraphs.
            </p>
          )}

          <div className="space-y-3 text-[11.5px] leading-relaxed">
            {displayedSegments.map((seg) => {
              const isMatched = activeHighlightedKey === seg.key;
              const isDimmed = Boolean(activeHighlightedKey && !isMatched);
              return (
                <p
                  key={seg.key}
                  className={`whitespace-pre-line rounded px-2 py-1 -mx-2 -my-1 mb-2 transition-colors duration-150 ${
                    isMatched
                      ? "bg-[#C7F33C]/12 text-slate-50"
                      : isDimmed
                        ? "text-slate-500"
                        : "text-slate-300"
                  }`}
                >
                  {seg.text}
                </p>
              );
            })}
          </div>
        </div>

        {displayedWhatsapp && (
          <div className="pt-2 border-t border-[#3A3B3C]/40 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] uppercase tracking-wider text-emerald-300">
                Day-2 WhatsApp Follow-Up ({langTab})
              </span>
              <div className="flex items-center gap-2 text-[11px]">
                <button
                  type="button"
                  onClick={() => void handleCopyWhatsapp()}
                  className="inline-flex items-center gap-1 text-slate-300 hover:text-[#C7F33C] cursor-pointer"
                >
                  {copiedWhatsapp ? (
                    <Check className="w-3 h-3 text-[#C7F33C]" />
                  ) : (
                    <Copy className="w-3 h-3" />
                  )}
                  <span>{copiedWhatsapp ? "Copied" : "Copy"}</span>
                </button>
                {companyWhatsappDigits && (
                  <a
                    href={`https://wa.me/${companyWhatsappDigits}?text=${encodeURIComponent(
                      displayedWhatsapp
                    )}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-emerald-300 hover:underline"
                  >
                    <MessageCircle className="w-3 h-3" />
                    <span>Open WA</span>
                  </a>
                )}
              </div>
            </div>
            <p className="text-[11.5px] text-slate-300 whitespace-pre-line leading-relaxed">
              {displayedWhatsapp}
            </p>
          </div>
        )}
      </section>
    );
  }
);
