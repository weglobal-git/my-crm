"use client";

import React, { useState } from "react";
import { Check, Copy, Reply, Sparkles, X } from "lucide-react";
import type { AiReplySuggestionDto } from "@/lib/plan/core/tracking-types";

interface TrackingGmailAiCoachCardProps {
  userGuidance: string;
  onUserGuidanceChange: (val: string) => void;
  isSuggesting: boolean;
  suggestError: string | null;
  suggestion: AiReplySuggestionDto | null;
  onGenerate: () => void;
  onClose: () => void;
  onInsertReply: (subject: string, bodyEn: string) => void;
}

/**
 * On-demand Gemini-in-Gmail style AI Reply Coach card.
 * Renders only when requested (0px overhead when closed).
 */
export const TrackingGmailAiCoachCard = React.memo(function TrackingGmailAiCoachCard({
  userGuidance,
  onUserGuidanceChange,
  isSuggesting,
  suggestError,
  suggestion,
  onGenerate,
  onClose,
  onInsertReply,
}: TrackingGmailAiCoachCardProps) {
  const [draftLang, setDraftLang] = useState<"EN" | "TH">("EN");
  const [copiedDraft, setCopiedDraft] = useState(false);

  const handleCopySuggested = async () => {
    if (!suggestion) return;
    const subj = draftLang === "TH" ? suggestion.replySubjectTh : suggestion.replySubject;
    const body = draftLang === "TH" ? suggestion.replyBodyTh : suggestion.replyBodyEn;
    await navigator.clipboard.writeText(`Subject: ${subj}\n\n${body}`);
    setCopiedDraft(true);
    setTimeout(() => setCopiedDraft(false), 1800);
  };

  return (
    <div className="rounded-2xl bg-[#1C1C1D] border border-[#3A3B3C] p-3.5 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <Sparkles className="w-3.5 h-3.5 text-[#C7F33C] shrink-0" />
          <span className="text-xs font-semibold text-slate-100">AI Reply Coach</span>
          {suggestion?.nextMoveTag && (
            <span className="px-2 py-0.5 rounded-full bg-[#C7F33C]/15 text-[#C7F33C] text-[10px] font-semibold truncate">
              {suggestion.nextMoveTag}
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-1 rounded-full text-slate-500 hover:text-slate-200 cursor-pointer"
          aria-label="Close AI coach"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="flex items-center gap-1.5">
        <input
          type="text"
          value={userGuidance}
          onChange={(e) => onUserGuidanceChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              onGenerate();
            }
          }}
          placeholder="Optional note (e.g. offer 500 pcs MOQ, propose video call)..."
          className="flex-1 h-8 rounded-full bg-[#252728] border border-[#3A3B3C] focus:border-[#C7F33C] px-3 text-[11.5px] text-slate-200 placeholder-slate-500 outline-none"
        />
        <button
          type="button"
          disabled={isSuggesting}
          onClick={onGenerate}
          className="h-8 px-3 rounded-full bg-[#3A3B3C] hover:bg-[#4E4F50] text-[11px] font-semibold text-[#C7F33C] cursor-pointer disabled:opacity-50 shrink-0"
        >
          {isSuggesting ? "..." : suggestion ? "Regenerate" : "Draft"}
        </button>
      </div>

      {suggestError && <p className="text-[11px] text-rose-300">{suggestError}</p>}

      {isSuggesting && !suggestion && (
        <div className="space-y-2 py-1">
          <div className="h-3 w-3/4 rounded bg-[#252728] animate-pulse" />
          <div className="h-14 w-full rounded-xl bg-[#252728] animate-pulse" />
        </div>
      )}

      {suggestion && (
        <div className="space-y-2.5">
          {suggestion.situationSummaryTh.length > 0 && (
            <ul className="space-y-1 text-[11.5px] text-slate-200 leading-relaxed pl-3.5 list-disc marker:text-[#C7F33C]">
              {suggestion.situationSummaryTh.map((bullet, idx) => (
                <li key={idx}>{bullet}</li>
              ))}
            </ul>
          )}

          {suggestion.recommendedStrategyTh && (
            <p className="text-[11.5px] text-slate-300 bg-[#252728] rounded-xl px-3 py-2 leading-relaxed">
              {suggestion.recommendedStrategyTh}
            </p>
          )}

          <div className="rounded-xl bg-[#252728] p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-slate-200 truncate">
                {draftLang === "TH"
                  ? suggestion.replySubjectTh
                  : suggestion.replySubject}
              </span>
              <div className="flex items-center gap-1.5 shrink-0">
                <div
                  role="tablist"
                  aria-label="Draft language"
                  className="inline-flex items-center rounded bg-[#1C1C1D] p-0.5 text-[10px]"
                >
                  {(["EN", "TH"] as const).map((lang) => (
                    <button
                      key={lang}
                      type="button"
                      role="tab"
                      aria-selected={draftLang === lang}
                      onClick={() => setDraftLang(lang)}
                      className={`px-1.5 py-0.5 rounded font-semibold cursor-pointer ${
                        draftLang === lang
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
                  onClick={() => void handleCopySuggested()}
                  className="p-1 rounded text-slate-400 hover:text-[#C7F33C] cursor-pointer"
                  title="Copy draft"
                >
                  {copiedDraft ? (
                    <Check className="w-3.5 h-3.5 text-[#C7F33C]" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>
            </div>

            <p className="text-[12px] text-slate-300 whitespace-pre-line leading-relaxed">
              {draftLang === "TH"
                ? suggestion.replyBodyTh
                : suggestion.replyBodyEn}
            </p>

            <div className="flex justify-end pt-1">
              <button
                type="button"
                onClick={() =>
                  onInsertReply(suggestion.replySubject, suggestion.replyBodyEn)
                }
                className="inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full bg-[#C7F33C] text-black text-[11px] font-bold hover:bg-[#b5dc35] cursor-pointer"
              >
                <Reply className="w-3 h-3" />
                <span>Insert into Reply</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
});
