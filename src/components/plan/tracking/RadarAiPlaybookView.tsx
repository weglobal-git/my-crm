"use client";

import React, { useState } from "react";
import { ArrowUp, Loader2, Pin, Trash2 } from "lucide-react";

export interface PlaybookRuleItem {
  id: string;
  scopeKey: string;
  category: string;
  instructionText: string;
  sourceSummary: string | null;
  approveCount: number;
  editCount: number;
  isPinned: boolean;
}

export interface PlaybookApiResponse {
  rules: PlaybookRuleItem[];
  recentEditPairsCount: number;
  feedbackCount: number;
}

interface RadarAiPlaybookViewProps {
  data: PlaybookApiResponse | undefined;
  onNotice: (msg: string) => void;
  onMutate: () => Promise<unknown>;
}

function GeminiFourPointStar({ className = "w-4 h-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
      <path
        d="M12 2C12.7 7.1 16.9 11.3 22 12C16.9 12.7 12.7 16.9 12 22C11.3 16.9 7.1 12.7 2 12C7.1 11.3 11.3 7.1 12 2Z"
        fill="#8AB4F8"
      />
    </svg>
  );
}

/**
 * Shared Export AI Self-Learning Playbook rendered in exact /pipeline DealAiOverviewCard style.
 */
export function RadarAiPlaybookView({
  data,
  onNotice,
  onMutate,
}: RadarAiPlaybookViewProps) {
  const [newRuleText, setNewRuleText] = useState("");
  const [newRuleScope, setNewRuleScope] = useState("DEPT:EXPORT");
  const [isSaving, setIsSaving] = useState(false);

  const handlePinRule = async () => {
    if (newRuleText.trim().length < 6 || isSaving) return;
    setIsSaving(true);
    try {
      const res = await fetch("/api/plan/ai-learning", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "PIN_RULE",
          instructionText: newRuleText.trim(),
          category: "REPLY_STYLE",
          scopeKey: newRuleScope,
        }),
      });
      if (res.ok) {
        setNewRuleText("");
        onNotice("Pinned to shared Export AI Playbook");
        await onMutate();
      }
    } finally {
      setIsSaving(false);
    }
  };

  const handleArchiveRule = async (ruleId: string) => {
    await fetch("/api/plan/ai-learning", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "ARCHIVE_RULE", ruleId }),
    });
    await onMutate();
  };

  return (
    <div className="py-2 flex flex-col">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <GeminiFourPointStar className="w-4 h-4 shrink-0" />
          <span className="text-[13px] font-semibold text-[#E8EAED]">
            AI Self-Learning Memory
          </span>
        </div>
        <span className="text-[11px] text-[#9AA0A6] tabular-nums">
          {data?.recentEditPairsCount ?? 0} reply edits learned
        </span>
      </div>

      <p className="mt-3 text-[13px] leading-[1.7] text-[#E8EAED]">
        Rules learned here are shared across{" "}
        <mark className="bg-[#23437D] text-[#E8F0FE] rounded-[4px] px-1.5 py-0.5 font-normal">
          /radar &amp; /pipeline
        </mark>{" "}
        automatically whenever you edit an AI draft before sending.
      </p>

      <div className="mt-3.5">
        <h4 className="text-[14px] font-semibold text-[#E8EAED] mb-2">
          Active Export Playbook Rules
        </h4>
        {(data?.rules ?? []).length === 0 ? (
          <p className="text-[13px] text-[#9AA0A6] leading-relaxed">
            No rules yet. Pin your first reply or screening rule below.
          </p>
        ) : (
          <ul className="flex flex-col gap-2.5 pl-1">
            {(data?.rules ?? []).map((r) => (
              <li
                key={r.id}
                className="text-[13px] leading-[1.65] text-[#D2D5DA] flex items-start justify-between gap-2"
              >
                <div className="flex items-start gap-2 min-w-0">
                  <span className="text-[#9AA0A6] mt-0.5 select-none shrink-0">•</span>
                  <div className="min-w-0">
                    <span className="font-semibold text-[#E8EAED]">
                      {r.scopeKey}:{" "}
                    </span>
                    <span>{r.instructionText}</span>
                    <span className="inline-flex items-center ml-1.5 px-2 py-0.5 rounded-full bg-[#303134] text-[10.5px] font-medium text-[#BDC1C6] align-middle leading-none">
                      {r.isPinned ? "Pinned" : `${r.editCount} edits`}
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void handleArchiveRule(r.id)}
                  className="p-1 text-[#9AA0A6] hover:text-rose-400 cursor-pointer shrink-0"
                  title="Archive rule"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Bottom Minimal Pill Input (no bg-color block) */}
      <div className="mt-4 rounded-[22px] border border-[#3C4043] focus-within:border-[#8AB4F8]/60 px-3.5 pt-2 pb-1.5 flex flex-col gap-1.5 transition-colors">
        <textarea
          rows={1}
          value={newRuleText}
          onChange={(e) => setNewRuleText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void handlePinRule();
            }
          }}
          placeholder="Teach AI a permanent reply rule (e.g. For Vietnam retail <30 pcs, suggest Shopee VN)..."
          className="w-full bg-transparent text-[13px] text-[#E8EAED] placeholder:text-[#9AA0A6] focus:outline-none resize-none leading-relaxed"
        />
        <div className="flex items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: "DEPT:EXPORT", label: "Export" },
                { id: "GLOBAL", label: "Global" },
                { id: "COUNTRY:VN", label: "VN" },
                { id: "COUNTRY:PH", label: "PH" },
              ] as const
            ).map((sc) => (
              <button
                key={sc.id}
                type="button"
                onClick={() => setNewRuleScope(sc.id)}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium border transition-colors cursor-pointer ${
                  newRuleScope === sc.id
                    ? "bg-[#23437D]/60 border-[#8AB4F8]/45 text-[#8AB4F8]"
                    : "bg-[#303134] border-transparent text-[#BDC1C6] hover:bg-[#3A3C40] hover:text-[#F1F3F4]"
                }`}
              >
                <Pin className="w-2.5 h-2.5" />
                <span>{sc.label}</span>
              </button>
            ))}
          </div>
          <button
            type="button"
            disabled={isSaving || newRuleText.trim().length < 6}
            onClick={() => void handlePinRule()}
            className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 transition-colors cursor-pointer disabled:opacity-35 ${
              newRuleText.trim().length >= 6
                ? "bg-[#E8EAED] text-[#1F2023] hover:bg-white"
                : "bg-[#35373A] text-[#9AA0A6]"
            }`}
            title="Pin rule"
          >
            {isSaving ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <ArrowUp className="w-4 h-4" />
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
