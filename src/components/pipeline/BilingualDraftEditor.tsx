"use client";

import React, { useState } from "react";
import {
  AlertTriangle,
  ArrowUp,
  Edit3,
  Languages,
  Loader2,
  RefreshCw,
} from "lucide-react";
import { syncBilingualExternalDraft } from "@/lib/actions/ai-agent";
import {
  normalizeMultilineDraftText,
  shouldShowBilingualHelper,
  type BilingualDraftChannel,
  type BilingualRewriteTone,
} from "@/lib/ai-agent/bilingual-draft-core";

export interface BilingualDraftEditorProps {
  dealId: string;
  dealTopic?: string;
  channel: BilingualDraftChannel;
  draftText: string;
  onChangeDraftText: (val: string) => void;
  draftTextTh?: string | null;
  onChangeDraftTextTh?: (val: string | null) => void;
  emailSubject?: string | null;
  onChangeEmailSubject?: (val: string) => void;
  emailSubjectTh?: string | null;
  onChangeEmailSubjectTh?: (val: string | null) => void;
  rows?: number;
  disabled?: boolean;
  placeholder?: string;
  variant?: "embedded" | "standalone";
  onSyncDirtyChange?: (isDirty: boolean) => void;
}

const TONE_OPTIONS: Array<{ id: BilingualRewriteTone; label: string }> = [
  { id: "DEFAULT", label: "Natural" },
  { id: "SHORTER", label: "Shorter" },
  { id: "POLITE", label: "Polite" },
];

/**
 * Shared flat, zero-border-fatigue Bilingual Draft Editor matching our Unified Drawer standard.
 * - `variant="embedded"` sits directly inside a parent unified composer (borderless textarea + 1px hairline into Thai strip).
 * - `variant="standalone"` provides one single `bg-[#1C1C1D] border-[#3A3B3C]` container with hairline dividers inside.
 */
export function BilingualDraftEditor({
  dealId,
  dealTopic,
  channel,
  draftText,
  onChangeDraftText,
  draftTextTh,
  onChangeDraftTextTh,
  emailSubject,
  onChangeEmailSubject,
  emailSubjectTh,
  onChangeEmailSubjectTh,
  rows = 5,
  disabled = false,
  placeholder = "Edit message before sending...",
  variant = "standalone",
  onSyncDirtyChange,
}: BilingualDraftEditorProps) {
  const [localThai, setLocalThai] = useState<string | null>(null);
  const [localSubjectTh, setLocalSubjectTh] = useState<string | null>(null);
  const [isEditingThai, setIsEditingThai] = useState(false);
  const [thaiInput, setThaiInput] = useState("");
  const [thaiSubjectInput, setThaiSubjectInput] = useState("");
  const [tone, setTone] = useState<BilingualRewriteTone>("DEFAULT");
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [missingNumbers, setMissingNumbers] = useState<string[]>([]);
  const [englishEditedSinceSync, setEnglishEditedSinceSync] = useState(false);

  const isEmail = channel === "EMAIL";
  const rawThai = draftTextTh !== undefined ? draftTextTh : localThai;
  const effectiveThai = normalizeMultilineDraftText(rawThai, { isEmail });
  const effectiveSubjectTh = (
    emailSubjectTh !== undefined ? emailSubjectTh : localSubjectTh
  )?.trim() || "";

  const showThaiPanel =
    isEditingThai || shouldShowBilingualHelper(draftText, effectiveThai);

  const computeDirty = (nextThai: string, nextSubjectTh: string) =>
    nextThai.trim() !== effectiveThai ||
    (isEmail &&
      Boolean(onChangeEmailSubject) &&
      nextSubjectTh.trim() !== effectiveSubjectTh);

  const isThaiDirty = isEditingThai && computeDirty(thaiInput, thaiSubjectInput);

  const updateThaiStore = (nextThai: string | null, nextSubjTh?: string | null) => {
    const cleanThai = nextThai
      ? normalizeMultilineDraftText(nextThai, { isEmail })
      : null;
    setLocalThai(cleanThai);
    onChangeDraftTextTh?.(cleanThai);
    if (nextSubjTh !== undefined) {
      setLocalSubjectTh(nextSubjTh);
      onChangeEmailSubjectTh?.(nextSubjTh);
    }
  };

  const handleOpenThaiEdit = () => {
    setThaiInput(effectiveThai);
    setThaiSubjectInput(effectiveSubjectTh);
    setSyncError(null);
    setIsEditingThai(true);
    onSyncDirtyChange?.(false);
  };

  const handleCancelThaiEdit = () => {
    setIsEditingThai(false);
    setThaiInput(effectiveThai);
    setThaiSubjectInput(effectiveSubjectTh);
    setSyncError(null);
    onSyncDirtyChange?.(false);
  };

  const handleChangeEnglish = (nextVal: string) => {
    onChangeDraftText(nextVal);
    setMissingNumbers([]);
    if (effectiveThai) {
      setEnglishEditedSinceSync(true);
    }
  };

  const handleTranslateEnToTh = async () => {
    if (isSyncing || disabled || !draftText.trim()) return;
    setIsSyncing(true);
    setSyncError(null);
    try {
      const res = await syncBilingualExternalDraft({
        dealId,
        dealTopic,
        mode: "EN_TO_TH",
        channel,
        englishText: draftText,
        emailSubjectEn: isEmail ? emailSubject : null,
      });
      if (!res.success || !res.data) {
        setSyncError(res.error || "Could not translate to Thai.");
        return;
      }
      updateThaiStore(res.data.draftTextTh, res.data.emailSubjectTh ?? null);
      setEnglishEditedSinceSync(false);
      setMissingNumbers([]);
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : "Translation failed.");
    } finally {
      setIsSyncing(false);
    }
  };

  const handleConvertThaiToEnglish = async () => {
    const cleanThai = thaiInput.trim();
    if (isSyncing || disabled || !cleanThai) return;
    setIsSyncing(true);
    setSyncError(null);
    onSyncDirtyChange?.(true);
    try {
      const res = await syncBilingualExternalDraft({
        dealId,
        dealTopic,
        mode: "TH_TO_EN",
        channel,
        tone,
        thaiText: cleanThai,
        referenceEnglish: draftText,
        emailSubjectEn: isEmail ? emailSubject : null,
        emailSubjectTh:
          isEmail && thaiSubjectInput.trim() ? thaiSubjectInput.trim() : null,
      });
      if (!res.success || !res.data) {
        setSyncError(res.error || "Could not convert Thai to English.");
        return;
      }
      onChangeDraftText(res.data.draftTextEn);
      if (isEmail && res.data.emailSubjectEn && onChangeEmailSubject) {
        onChangeEmailSubject(res.data.emailSubjectEn);
      }
      updateThaiStore(
        res.data.draftTextTh,
        isEmail ? (res.data.emailSubjectTh ?? null) : undefined
      );
      setMissingNumbers(res.data.missingNumbers);
      setEnglishEditedSinceSync(false);
      setIsEditingThai(false);
      onSyncDirtyChange?.(false);
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : "Conversion failed.");
    } finally {
      setIsSyncing(false);
    }
  };

  const wrapperClass =
    variant === "standalone"
      ? `rounded-xl bg-[#1C1C1D] border overflow-hidden transition-colors ${
          isThaiDirty ? "border-[#F3D06B]/60" : "border-[#3A3B3C]"
        }`
      : "";

  return (
    <div className={wrapperClass}>
      {/* Borderless English Draft Surface */}
      <textarea
        rows={rows}
        disabled={disabled || isSyncing}
        value={draftText}
        onChange={(e) => handleChangeEnglish(e.target.value)}
        placeholder={placeholder}
        className="w-full block bg-transparent px-3.5 py-3 text-[12.5px] text-slate-100 placeholder:text-slate-500 leading-[1.6] outline-none resize-y disabled:opacity-60 custom-scrollbar"
      />

      {/* Hairline-Separated Thai Translation & Thai Edit Strip (Zero Nested Box) */}
      {showThaiPanel && (
        <div
          className={`border-t px-3.5 py-2.5 space-y-2 transition-colors ${
            isThaiDirty
              ? "border-[#F3D06B]/50 bg-[#25241F]/70"
              : "border-[#3A3B3C]/60 bg-[#222426]/60"
          }`}
        >
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-1.5 min-w-0">
              <Languages className="w-3.5 h-3.5 text-[#A78BFA] shrink-0" />
              <span className="text-[11px] font-medium text-slate-400">
                Thai translation
              </span>
              {isThaiDirty && (
                <span className="text-[10.5px] font-medium text-[#F3D06B]">
                  · Update English before sending
                </span>
              )}
            </div>

            {!disabled && (
              <div className="flex items-center gap-3">
                {!isEditingThai ? (
                  <>
                    {(!effectiveThai || englishEditedSinceSync) && draftText.trim() && (
                      <button
                        type="button"
                        disabled={isSyncing}
                        onClick={() => void handleTranslateEnToTh()}
                        className="text-[11px] text-slate-400 hover:text-slate-100 inline-flex items-center gap-1 cursor-pointer disabled:opacity-45"
                      >
                        {isSyncing ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <RefreshCw className="w-3 h-3" />
                        )}
                        <span>{effectiveThai ? "Refresh Thai" : "Translate"}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={isSyncing}
                      onClick={handleOpenThaiEdit}
                      className="text-[11px] font-medium text-slate-300 hover:text-[#C7F33C] inline-flex items-center gap-1 cursor-pointer disabled:opacity-45 transition-colors"
                    >
                      <Edit3 className="w-3 h-3" />
                      <span>Edit in Thai</span>
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    disabled={isSyncing}
                    onClick={handleCancelThaiEdit}
                    className="text-[11px] text-slate-400 hover:text-slate-100 cursor-pointer disabled:opacity-45"
                  >
                    Cancel
                  </button>
                )}
              </div>
            )}
          </div>

          {!isEditingThai ? (
            <div className="space-y-1.5">
              {isEmail && effectiveSubjectTh && (
                <p className="text-[11px] text-slate-400">
                  Subject: <span className="text-slate-200">{effectiveSubjectTh}</span>
                </p>
              )}
              {effectiveThai ? (
                <p className="text-xs text-slate-300 leading-[1.65] whitespace-pre-wrap">
                  {effectiveThai}
                </p>
              ) : (
                <p className="text-[11px] text-slate-500">
                  Click Translate to preview meaning, or Edit in Thai to rewrite in Thai.
                </p>
              )}
            </div>
          ) : (
            <div className="space-y-2">
              {isEmail && onChangeEmailSubject && (
                <div className="flex items-center gap-2 border-b border-[#3A3B3C]/60 pb-1.5">
                  <span className="text-[11px] text-slate-500 shrink-0">Subject</span>
                  <input
                    type="text"
                    disabled={isSyncing}
                    value={thaiSubjectInput}
                    onChange={(e) => {
                      const next = e.target.value;
                      setThaiSubjectInput(next);
                      onSyncDirtyChange?.(computeDirty(thaiInput, next));
                    }}
                    placeholder="หัวข้ออีเมลเป็นภาษาไทย (ไม่บังคับ)..."
                    className="flex-1 min-w-0 bg-transparent text-xs text-slate-100 placeholder:text-slate-500 outline-none disabled:opacity-55"
                  />
                </div>
              )}

              <textarea
                rows={isEmail ? 5 : 3}
                disabled={isSyncing}
                value={thaiInput}
                onChange={(e) => {
                  const next = e.target.value;
                  setThaiInput(next);
                  onSyncDirtyChange?.(computeDirty(next, thaiSubjectInput));
                }}
                placeholder="แก้ไขหรือพิมพ์ข้อความที่ต้องการส่งเป็นภาษาไทย แล้วกด Update English..."
                className="w-full block bg-transparent text-xs text-slate-100 placeholder:text-slate-500 leading-[1.65] outline-none resize-y disabled:opacity-55 custom-scrollbar"
              />

              <div className="flex items-center justify-between gap-2 flex-wrap pt-1.5 border-t border-[#3A3B3C]/40">
                <div className="flex items-center gap-1">
                  {TONE_OPTIONS.map((opt) => {
                    const active = tone === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        disabled={isSyncing}
                        onClick={() => setTone(opt.id)}
                        className={`px-2 py-0.5 rounded-full text-[11px] font-medium transition-colors cursor-pointer ${
                          active
                            ? "bg-[#303235] text-[#C7F33C]"
                            : "text-slate-400 hover:text-slate-200"
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>

                <button
                  type="button"
                  disabled={isSyncing || !thaiInput.trim()}
                  onClick={() => void handleConvertThaiToEnglish()}
                  className="h-7 px-3 rounded-full bg-[#C7F33C] hover:bg-[#b5df32] text-black text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-45"
                >
                  {isSyncing ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <ArrowUp className="w-3 h-3" />
                  )}
                  <span>{isSyncing ? "Converting..." : "Update English"}</span>
                </button>
              </div>
            </div>
          )}

          {missingNumbers.length > 0 && (
            <div className="pt-1 text-[11px] text-[#F3D06B] flex items-start gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>
                Check numbers in English before sending:{" "}
                <strong className="font-semibold">{missingNumbers.join(", ")}</strong>
              </span>
            </div>
          )}

          {syncError && <p className="text-[11px] text-rose-400">{syncError}</p>}
        </div>
      )}
    </div>
  );
}
