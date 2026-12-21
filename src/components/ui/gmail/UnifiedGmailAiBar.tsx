"use client";

import React, { useRef, useState } from "react";
import {
  ArrowUp,
  BookmarkCheck,
  Check,
  ChevronDown,
  Clock,
  Image as ImageIcon,
  Loader2,
  Paperclip,
  PenTool,
  Send,
  Sparkles,
  Trash2,
  Type,
} from "lucide-react";
import type { UnifiedGmailRefineMode } from "@/lib/gmail/unified-gmail-core";
import type { GmailSignatureFields } from "@/lib/gmail/gmail-mime-core";
import {
  UnifiedGmailFormattingStrip,
  type UnifiedGmailFormatAction,
} from "./UnifiedGmailFormattingStrip";
import { UnifiedGmailSignaturePopover } from "./UnifiedGmailSignaturePopover";

const FOLLOW_UP_OPTIONS: Array<{ value: number; label: string; short: string }> = [
  { value: 0, label: "No reminder", short: "Off" },
  { value: 3, label: "Follow up in 3 days", short: "+3d" },
  { value: 5, label: "Follow up in 5 days", short: "+5d" },
  { value: 7, label: "Follow up in 7 days", short: "+7d" },
];

export interface UnifiedGmailAiBarAndToolbarProps {
  hasAiDrafter: boolean;
  isAiBarOpen: boolean;
  onToggleAiBar: () => void;
  aiPrompt: string;
  onAiPromptChange: (val: string) => void;
  isAiDrafting: boolean;
  hasBodyText: boolean;
  onRunAiDraft: (refineMode?: UnifiedGmailRefineMode) => void;
  onApplyFormat?: (
    action: UnifiedGmailFormatAction,
    linkPayload?: { label: string; url: string }
  ) => void;
  onPickFiles?: (files: FileList | null) => void;
  signature?: GmailSignatureFields | null;
  signatureFallbackEmail?: string | null;
  onChangeSignature?: (next: GmailSignatureFields) => void;
  isSignatureOpen?: boolean;
  onToggleSignatureOpen?: () => void;
  sendError: string | null;
  aiError: string | null;
  draftSavedNote: string | null;
  canSend: boolean;
  isSending: boolean;
  primaryActionLabel?: string;
  hasSaveDraft: boolean;
  isSavingDraft: boolean;
  onSaveDraft?: () => void;
  canInsertPitch?: boolean;
  onInsertPitch?: () => void;
  secondaryAction?: { label: string; onClick: () => void };
  followUpDays?: number;
  onFollowUpDaysChange?: (days: number) => void;
  embedded?: boolean;
  isDone?: boolean;
  doneNote?: string | null;
  onDiscard: () => void;
}

/**
 * Minimal, calm single-row Gmail bottom toolbar:
 * - Formatting strip (`Aa`) and AI writer (`✦`) stay hidden (0px) until toggled,
 *   maximizing vertical reading space for the email body.
 * - Includes Attach File (`📎`), Attach Photo (`🖼️`), Rich HTML Signature (`🖋️`),
 *   Save Draft (`🔖`), Follow-up reminder, and Discard (`🗑️`).
 */
export function UnifiedGmailAiBarAndToolbar({
  hasAiDrafter,
  isAiBarOpen,
  onToggleAiBar,
  aiPrompt,
  onAiPromptChange,
  isAiDrafting,
  hasBodyText,
  onRunAiDraft,
  onApplyFormat,
  onPickFiles,
  signature = null,
  signatureFallbackEmail = null,
  onChangeSignature,
  isSignatureOpen = false,
  onToggleSignatureOpen,
  sendError,
  aiError,
  draftSavedNote,
  canSend,
  isSending,
  primaryActionLabel = "Send",
  hasSaveDraft,
  isSavingDraft,
  onSaveDraft,
  canInsertPitch = false,
  onInsertPitch,
  secondaryAction,
  followUpDays,
  onFollowUpDaysChange,
  embedded = false,
  isDone = false,
  doneNote = null,
  onDiscard,
}: UnifiedGmailAiBarAndToolbarProps) {
  const [isFormatOpen, setIsFormatOpen] = useState(false);
  const [isReminderMenuOpen, setIsReminderMenuOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const photoInputRef = useRef<HTMLInputElement | null>(null);

  const activeReminder =
    FOLLOW_UP_OPTIONS.find((opt) => opt.value === (followUpDays ?? 0)) ??
    FOLLOW_UP_OPTIONS[0];

  return (
    <>
      {onApplyFormat && isFormatOpen && !isDone && (
        <UnifiedGmailFormattingStrip onApplyFormat={onApplyFormat} />
      )}

      {hasAiDrafter && isAiBarOpen && !isDone && (
        <div className="px-3 py-2 border-t border-[#3A3B3C]/45 space-y-1.5">
          <div className="rounded-full bg-[#252728] border border-[#3C4043] focus-within:border-[#8AB4F8] pl-3 pr-1.5 py-1 flex items-center gap-2 transition-colors">
            <Sparkles className="w-3.5 h-3.5 text-[#8AB4F8] shrink-0" />
            <input
              type="text"
              value={aiPrompt}
              disabled={isAiDrafting}
              onChange={(e) => onAiPromptChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  onRunAiDraft();
                }
              }}
              placeholder="Describe your message..."
              className="flex-1 min-w-0 bg-transparent text-[12.5px] text-slate-100 placeholder-slate-400 outline-none disabled:opacity-50"
            />
            <button
              type="button"
              disabled={isAiDrafting}
              onClick={() => onRunAiDraft()}
              title="Draft email with AI (Enter)"
              aria-label="Draft email with AI"
              className="w-6 h-6 rounded-full bg-[#8AB4F8] hover:bg-[#A8C7FA] text-[#111317] flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-50 transition-colors"
            >
              {isAiDrafting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <ArrowUp className="w-3.5 h-3.5" />
              )}
            </button>
          </div>

          {hasBodyText && !isAiDrafting && (
            <div className="flex flex-wrap items-center gap-1.5 pl-1">
              {(
                [
                  { id: "shorter", label: "Shorter" },
                  { id: "polite", label: "More polite" },
                  { id: "regenerate", label: "Regenerate" },
                ] as const
              ).map((chip) => (
                <button
                  key={chip.id}
                  type="button"
                  onClick={() => onRunAiDraft(chip.id)}
                  className="px-2.5 py-0.5 rounded-full bg-[#252728] hover:bg-[#303134] border border-[#3C4043] text-[10.5px] text-slate-300 hover:text-white transition-colors cursor-pointer"
                >
                  {chip.label}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {(sendError || aiError) && (
        <p className="px-3.5 pb-2 text-[11px] text-rose-300">{sendError || aiError}</p>
      )}
      {draftSavedNote && !sendError && !aiError && (
        <p className="px-3.5 pb-2 text-[11px] text-[#C7F33C] inline-flex items-center gap-1">
          <Check className="w-3 h-3" />
          <span>{draftSavedNote}</span>
        </p>
      )}

      {onPickFiles && (
        <>
          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => {
              onPickFiles(e.target.files);
              e.target.value = "";
            }}
          />
          <input
            ref={photoInputRef}
            type="file"
            accept="image/*"
            multiple
            className="hidden"
            onChange={(e) => {
              onPickFiles(e.target.files);
              e.target.value = "";
            }}
          />
        </>
      )}

      {/* Calm Single-Row Gmail Bottom Toolbar */}
      {!embedded && (
        <div className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-b-2xl border-t border-[#3A3B3C]/50 bg-[#252728]/50">
          {isDone ? (
            <div className="flex items-center gap-1.5 text-xs font-medium text-[#C7F33C] py-0.5">
              <Check className="w-3.5 h-3.5" />
              <span>{doneNote || "Sent"}</span>
            </div>
          ) : (
            <>
              <div className="flex items-center gap-0.5 flex-wrap">
                <button
                  type="submit"
                  disabled={!canSend}
                  className="inline-flex items-center gap-1.5 h-7 px-3.5 mr-1 rounded-full bg-[#C7F33C] hover:bg-[#b5dc35] text-black text-xs font-bold cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                >
                  {isSending ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Send className="w-3 h-3" />
                  )}
                  <span>{isSending ? "Sending..." : primaryActionLabel}</span>
                </button>

                {onApplyFormat && (
                  <button
                    type="button"
                    onClick={() => setIsFormatOpen((v) => !v)}
                    title="Formatting options (Bold, Italic, List, Link)"
                    aria-label="Formatting options"
                    className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                      isFormatOpen
                        ? "bg-[#3A3B3C] text-slate-100"
                        : "text-slate-400 hover:text-slate-100 hover:bg-[#3A3B3C]"
                    }`}
                  >
                    <Type className="w-3.5 h-3.5" />
                  </button>
                )}

                {hasAiDrafter && (
                  <button
                    type="button"
                    onClick={onToggleAiBar}
                    title={isAiBarOpen ? "Hide AI writer" : "Help me write with AI"}
                    aria-label="Toggle AI email writer"
                    className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                      isAiBarOpen
                        ? "bg-[#8AB4F8]/18 text-[#8AB4F8]"
                        : "text-slate-400 hover:text-slate-100 hover:bg-[#3A3B3C]"
                    }`}
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                  </button>
                )}

                {onPickFiles && (
                  <>
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      title="Attach files (PDF, Excel, Word — up to 3 MB)"
                      aria-label="Attach files"
                      className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-[#3A3B3C] transition-colors cursor-pointer"
                    >
                      <Paperclip className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => photoInputRef.current?.click()}
                      title="Attach photo"
                      aria-label="Attach photo"
                      className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-[#3A3B3C] transition-colors cursor-pointer"
                    >
                      <ImageIcon className="w-3.5 h-3.5" />
                    </button>
                  </>
                )}

                {signature && onChangeSignature && onToggleSignatureOpen && (
                  <div className="relative">
                    <button
                      type="button"
                      onClick={onToggleSignatureOpen}
                      title={
                        signature.enabled
                          ? "Rich HTML Signature (ON) — click to preview or edit"
                          : "Rich HTML Signature (OFF) — click to enable"
                      }
                      aria-label="Signature settings"
                      className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                        isSignatureOpen
                          ? "bg-[#3A3B3C] text-[#C7F33C]"
                          : signature.enabled
                            ? "text-[#C7F33C]/85 hover:text-[#C7F33C] hover:bg-[#3A3B3C]"
                            : "text-slate-500 hover:text-slate-200 hover:bg-[#3A3B3C]"
                      }`}
                    >
                      <PenTool className="w-3.5 h-3.5" />
                    </button>
                    {isSignatureOpen && (
                      <UnifiedGmailSignaturePopover
                        signature={signature}
                        fallbackEmail={signatureFallbackEmail}
                        onChange={onChangeSignature}
                        onClose={onToggleSignatureOpen}
                      />
                    )}
                  </div>
                )}

                {hasSaveDraft && onSaveDraft && (
                  <button
                    type="button"
                    disabled={isSavingDraft || isSending || !hasBodyText}
                    onClick={onSaveDraft}
                    title="Save to Gmail Drafts without sending"
                    aria-label="Save to Gmail Drafts"
                    className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-[#3A3B3C] cursor-pointer disabled:opacity-40 transition-colors"
                  >
                    {isSavingDraft ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <BookmarkCheck className="w-3.5 h-3.5" />
                    )}
                  </button>
                )}

                {canInsertPitch && onInsertPitch && (
                  <button
                    type="button"
                    onClick={onInsertPitch}
                    className="text-[11px] text-slate-400 hover:text-[#C7F33C] px-1.5 cursor-pointer"
                  >
                    Pitch
                  </button>
                )}

                {secondaryAction && (
                  <button
                    type="button"
                    disabled={isSending}
                    onClick={secondaryAction.onClick}
                    className="text-[11px] text-slate-400 hover:text-slate-100 px-1.5 cursor-pointer disabled:opacity-40"
                  >
                    {secondaryAction.label}
                  </button>
                )}
              </div>

              <div className="flex items-center gap-0.5 shrink-0">
                {onFollowUpDaysChange && (
                  <div className="relative">
                    <button
                      type="button"
                      onClick={() => setIsReminderMenuOpen((v) => !v)}
                      title="Auto follow-up reminder"
                      className="inline-flex items-center gap-1 h-7 px-2 rounded-lg hover:bg-[#3A3B3C] text-[11px] text-slate-400 hover:text-slate-200 cursor-pointer transition-colors"
                    >
                      <Clock className="w-3 h-3" />
                      <span>{activeReminder.short}</span>
                      <ChevronDown className="w-2.5 h-2.5" />
                    </button>
                    {isReminderMenuOpen && (
                      <div className="absolute right-0 bottom-8 z-40 w-44 rounded-xl bg-[#252728] border border-[#4E4F50] p-1 space-y-0.5">
                        {FOLLOW_UP_OPTIONS.map((opt) => (
                          <button
                            key={opt.value}
                            type="button"
                            onClick={() => {
                              onFollowUpDaysChange(opt.value);
                              setIsReminderMenuOpen(false);
                            }}
                            className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-[11.5px] cursor-pointer ${
                              opt.value === activeReminder.value
                                ? "bg-[#3A3B3C] text-[#C7F33C] font-medium"
                                : "text-slate-200 hover:bg-[#303134]"
                            }`}
                          >
                            <span>{opt.label}</span>
                            {opt.value === activeReminder.value && (
                              <Check className="w-3 h-3 shrink-0" />
                            )}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                <button
                  type="button"
                  onClick={onDiscard}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-[#3A3B3C] cursor-pointer transition-colors"
                  title="Discard draft"
                  aria-label="Discard draft"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </>
  );
}
