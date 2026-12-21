"use client";

import React, { useState } from "react";
import {
  AlertTriangle,
  Check,
  FileText,
  Image as ImageIcon,
  Loader2,
  Pencil,
  X,
} from "lucide-react";
import { normalizeMultilineDraftText } from "@/lib/ai-agent/bilingual-draft-core";
import {
  bodyAlreadyContainsSignature,
  formatAttachmentBytes,
  type GmailOutgoingAttachment,
  type GmailSignatureFields,
} from "@/lib/gmail/gmail-mime-core";

export interface UnifiedGmailThaiSyncResult {
  bodyEn: string;
  bodyTh?: string | null;
  subjectEn?: string | null;
  subjectTh?: string | null;
  missingTokens?: string[];
}

export interface UnifiedGmailBodyEditorProps {
  textareaRef?: React.RefObject<HTMLTextAreaElement | null>;
  previewLang: "EN" | "TH";
  isTranslating?: boolean;
  onExitThaiToEnglish: () => void;
  replyBody: string;
  onReplyBodyChange: (val: string) => void;
  draftBodyTh: string | null;
  onDraftBodyThChange: (val: string | null) => void;
  emailSubjectTh?: string | null;
  onEmailSubjectThChange?: (val: string | null) => void;
  attachments?: GmailOutgoingAttachment[];
  onRemoveAttachment?: (index: number) => void;
  signature?: GmailSignatureFields | null;
  onOpenSignaturePopover?: () => void;
  placeholder: string;
  disabled?: boolean;
  onSyncThaiToEnglish?: (params: {
    thaiBody: string;
    thaiSubject?: string | null;
  }) => Promise<UnifiedGmailThaiSyncResult | null>;
  onSyncDirtyChange?: (dirty: boolean) => void;
}

/**
 * High-reading-space, auto-growing borderless email body editor:
 * - Zero top status chrome (EN|TH lives in the top recipient bar, saving +36px)
 * - Pure CSS Grid auto-grow (168px..380px, 0 useEffect) so full emails read comfortably
 * - Renders compact removable attachment chips & a subtle 1-line signature cue only when active
 */
export function UnifiedGmailBodyEditor({
  textareaRef,
  previewLang,
  isTranslating = false,
  onExitThaiToEnglish,
  replyBody,
  onReplyBodyChange,
  draftBodyTh,
  onDraftBodyThChange,
  emailSubjectTh = null,
  onEmailSubjectThChange,
  attachments = [],
  onRemoveAttachment,
  signature = null,
  onOpenSignaturePopover,
  placeholder,
  disabled = false,
  onSyncThaiToEnglish,
  onSyncDirtyChange,
}: UnifiedGmailBodyEditorProps) {
  const [isEditingThai, setIsEditingThai] = useState(false);
  const [thaiDraftInput, setThaiDraftInput] = useState("");
  const [thaiSubjectInput, setThaiSubjectInput] = useState("");
  const [isSyncingEn, setIsSyncingEn] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [missingTokens, setMissingTokens] = useState<string[]>([]);

  const normalizedThai = draftBodyTh
    ? normalizeMultilineDraftText(draftBodyTh, { isEmail: true })
    : null;
  const hasThai = Boolean(normalizedThai && normalizedThai.trim());
  const showingThai = previewLang === "TH" && (hasThai || isTranslating || isEditingThai);

  const showSignatureCue = Boolean(
    signature?.enabled &&
      !showingThai &&
      !bodyAlreadyContainsSignature(replyBody)
  );

  const handleStartEditThai = () => {
    setThaiDraftInput(normalizedThai || "");
    setThaiSubjectInput(emailSubjectTh || "");
    setIsEditingThai(true);
    setSyncError(null);
    setMissingTokens([]);
    onSyncDirtyChange?.(true);
  };

  const handleUpdateEnglishFromThai = async () => {
    if (!onSyncThaiToEnglish || !thaiDraftInput.trim() || isSyncingEn) return;
    setIsSyncingEn(true);
    setSyncError(null);
    setMissingTokens([]);
    try {
      const res = await onSyncThaiToEnglish({
        thaiBody: thaiDraftInput.trim(),
        thaiSubject: thaiSubjectInput.trim() || null,
      });
      if (!res) return;
      onReplyBodyChange(res.bodyEn);
      onDraftBodyThChange(
        normalizeMultilineDraftText(res.bodyTh ?? thaiDraftInput.trim(), { isEmail: true })
      );
      if (res.subjectTh !== undefined) {
        onEmailSubjectThChange?.(res.subjectTh);
      }
      setMissingTokens(res.missingTokens ?? []);
      setIsEditingThai(false);
      onSyncDirtyChange?.(false);
      onExitThaiToEnglish();
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : "Could not update English draft");
    } finally {
      setIsSyncingEn(false);
    }
  };

  return (
    <div className="relative">
      {showingThai ? (
        isTranslating ? (
          <div className="px-3.5 py-8 flex items-center gap-2 text-xs text-slate-400">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-[#8AB4F8]" />
            <span>Translating email into Thai...</span>
          </div>
        ) : isEditingThai ? (
          <div className="px-3.5 py-2.5 space-y-2">
            {emailSubjectTh !== null && onEmailSubjectThChange && (
              <div className="flex items-center gap-2 border-b border-[#3A3B3C]/50 pb-1.5">
                <span className="text-[10.5px] text-slate-500 shrink-0">Subject (TH)</span>
                <input
                  type="text"
                  value={thaiSubjectInput}
                  disabled={isSyncingEn}
                  onChange={(e) => setThaiSubjectInput(e.target.value)}
                  placeholder="Thai subject..."
                  className="flex-1 min-w-0 bg-transparent text-xs text-slate-100 placeholder-slate-500 outline-none"
                />
              </div>
            )}
            <div className="max-h-[340px] overflow-y-auto">
              <div className="grid">
                <div
                  aria-hidden="true"
                  className="col-start-1 row-start-1 invisible whitespace-pre-wrap break-words text-[13px] leading-[1.65] min-h-[150px]"
                >
                  {`${thaiDraftInput || " "}\n`}
                </div>
                <textarea
                  value={thaiDraftInput}
                  disabled={isSyncingEn}
                  onChange={(e) => {
                    setThaiDraftInput(e.target.value);
                    onSyncDirtyChange?.(true);
                  }}
                  placeholder="Edit your email message in Thai..."
                  className="col-start-1 row-start-1 w-full h-full bg-transparent text-[13px] text-slate-100 placeholder-slate-500 outline-none resize-none leading-[1.65] overflow-hidden"
                />
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-1 border-t border-[#3A3B3C]/40">
              <button
                type="button"
                disabled={isSyncingEn}
                onClick={() => {
                  setIsEditingThai(false);
                  onSyncDirtyChange?.(false);
                }}
                className="px-2.5 py-1 rounded-full text-[11px] text-slate-400 hover:text-slate-100 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isSyncingEn || !thaiDraftInput.trim()}
                onClick={() => void handleUpdateEnglishFromThai()}
                className="inline-flex items-center gap-1 h-7 px-3 rounded-full bg-[#F3D06B] hover:bg-[#f7dc88] text-black text-[11px] font-semibold cursor-pointer disabled:opacity-45"
              >
                {isSyncingEn ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <Check className="w-3 h-3" />
                )}
                <span>{isSyncingEn ? "Updating EN..." : "Update English"}</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="px-3.5 py-2.5 max-h-[380px] overflow-y-auto space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10.5px] text-slate-500">
                Thai preview (EN version will be sent)
              </span>
              {onSyncThaiToEnglish && !disabled && (
                <button
                  type="button"
                  onClick={handleStartEditThai}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#252728] hover:bg-[#303134] border border-[#3A3B3C] text-[10.5px] font-medium text-slate-200 hover:text-white cursor-pointer transition-colors shrink-0"
                >
                  <Pencil className="w-2.5 h-2.5" />
                  <span>Edit in Thai</span>
                </button>
              )}
            </div>
            {emailSubjectTh && (
              <p className="text-xs font-medium text-slate-200 border-b border-[#3A3B3C]/50 pb-1.5">
                {emailSubjectTh}
              </p>
            )}
            <p className="text-[13px] text-slate-200 leading-[1.68] whitespace-pre-wrap">
              {normalizedThai}
            </p>
          </div>
        )
      ) : (
        <div className="max-h-[380px] overflow-y-auto px-3.5 py-2.5">
          <div className="grid">
            <div
              aria-hidden="true"
              className="col-start-1 row-start-1 invisible whitespace-pre-wrap break-words text-[13px] leading-[1.68] min-h-[168px]"
            >
              {`${replyBody || " "}\n`}
            </div>
            <textarea
              ref={textareaRef}
              required
              disabled={disabled}
              value={replyBody}
              onChange={(e) => onReplyBodyChange(e.target.value)}
              placeholder={placeholder}
              className="col-start-1 row-start-1 w-full h-full bg-transparent text-[13px] text-slate-100 placeholder-slate-500 outline-none resize-none leading-[1.68] overflow-hidden disabled:opacity-65"
            />
          </div>

          {showSignatureCue && signature && (
            <button
              type="button"
              onClick={onOpenSignaturePopover}
              title="Preview or edit Rich HTML Signature"
              className="mt-2 pt-2 border-t border-dashed border-[#3A3B3C]/65 w-full text-left text-[11px] text-slate-500 hover:text-slate-300 transition-colors cursor-pointer truncate"
            >
              <span className="text-slate-400 font-medium">{signature.greeting}</span>{" "}
              <span>{signature.fullName}</span>
              {signature.jobTitle && (
                <span className="text-[#E87A48]/80 italic"> · {signature.jobTitle}</span>
              )}
              {signature.companyName && <span> · {signature.companyName}</span>}
            </button>
          )}
        </div>
      )}

      {attachments.length > 0 && (
        <div className="px-3.5 pb-2 flex flex-wrap gap-1.5">
          {attachments.map((att, idx) => {
            const isImg = att.mimeType.startsWith("image/");
            return (
              <div
                key={att.id || `${att.fileName}-${idx}`}
                className="inline-flex items-center gap-1.5 pl-2 pr-1.5 py-1 rounded-lg bg-[#252728] border border-[#3A3B3C] text-[11px] text-slate-200 max-w-full"
              >
                {isImg ? (
                  <ImageIcon className="w-3.5 h-3.5 text-[#8AB4F8] shrink-0" />
                ) : (
                  <FileText className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                )}
                <span className="truncate max-w-[160px]">{att.fileName}</span>
                {att.sizeBytes > 0 && (
                  <span className="text-[10px] text-slate-500 shrink-0">
                    {formatAttachmentBytes(att.sizeBytes)}
                  </span>
                )}
                {onRemoveAttachment && !disabled && (
                  <button
                    type="button"
                    onClick={() => onRemoveAttachment(idx)}
                    aria-label={`Remove ${att.fileName}`}
                    className="p-0.5 rounded hover:bg-[#3A3B3C] text-slate-400 hover:text-white cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}

      {syncError && (
        <p className="px-3.5 pb-1.5 text-[11px] text-rose-300">{syncError}</p>
      )}
      {missingTokens.length > 0 && (
        <div className="mx-3.5 mb-2 rounded-lg bg-[#25241F] border border-[#F3D06B]/40 px-2.5 py-1.5 text-[11px] text-[#F3D06B] flex items-start gap-1.5">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          <span>
            Double-check numbers/codes from Thai edit: {missingTokens.join(", ")}
          </span>
        </div>
      )}
    </div>
  );
}
