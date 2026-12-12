"use client";

import React from "react";
import { Loader2, MoreHorizontal, Pencil, Reply, Send, Sparkles, Trash2 } from "lucide-react";

interface TrackingGmailReplyCardProps {
  replyTo: string;
  onReplyToChange: (val: string) => void;
  replyCc: string;
  onReplyCcChange: (val: string) => void;
  showCc: boolean;
  onEnableCc: () => void;
  replySubject: string;
  onReplySubjectChange: (val: string) => void;
  replyBody: string;
  onReplyBodyChange: (val: string) => void;
  isEditingSubject: boolean;
  onEnableSubjectEdit: () => void;
  isFollowUp: boolean;
  hasQuotedContext: boolean;
  includeQuotedContext: boolean;
  onToggleQuotedContext: () => void;
  knownEmails: string[];
  followUpDays: number;
  onFollowUpDaysChange: (days: number) => void;
  isSending: boolean;
  isSuggesting: boolean;
  sendError: string | null;
  canInsertPitch: boolean;
  onInsertPitch: () => void;
  onAskAi: () => void;
  onDiscard: () => void;
  onSubmit: (e: React.FormEvent) => void;
}

/**
 * Gmail native inline reply / follow-up / compose card positioned beneath the active thread.
 */
export const TrackingGmailReplyCard = React.memo(function TrackingGmailReplyCard({
  replyTo,
  onReplyToChange,
  replyCc,
  onReplyCcChange,
  showCc,
  onEnableCc,
  replySubject,
  onReplySubjectChange,
  replyBody,
  onReplyBodyChange,
  isEditingSubject,
  onEnableSubjectEdit,
  isFollowUp,
  hasQuotedContext,
  includeQuotedContext,
  onToggleQuotedContext,
  knownEmails,
  followUpDays,
  onFollowUpDaysChange,
  isSending,
  isSuggesting,
  sendError,
  canInsertPitch,
  onInsertPitch,
  onAskAi,
  onDiscard,
  onSubmit,
}: TrackingGmailReplyCardProps) {
  return (
    <form
      onSubmit={onSubmit}
      className="rounded-2xl bg-[#1C1C1D] border border-[#3A3B3C] overflow-hidden"
    >
      {/* Recipient, CC & Subject Strip */}
      <div className="px-3.5 py-2 border-b border-[#3A3B3C]/60 space-y-1.5">
        <div className="flex items-center gap-2 text-xs">
          <Reply className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          <input
            type="text"
            required
            value={replyTo}
            onChange={(e) => onReplyToChange(e.target.value)}
            placeholder="To (comma-separated emails)..."
            className="flex-1 bg-transparent text-xs text-slate-100 placeholder-slate-500 outline-none min-w-0"
          />
          <div className="flex items-center gap-2 shrink-0">
            {!showCc && (
              <button
                type="button"
                onClick={onEnableCc}
                className="text-[10.5px] text-slate-500 hover:text-slate-200 cursor-pointer"
                title="Add Cc recipients"
              >
                Cc
              </button>
            )}
            {!isEditingSubject && (
              <button
                type="button"
                onClick={onEnableSubjectEdit}
                className="inline-flex items-center gap-1 text-[10.5px] text-slate-500 hover:text-slate-200 cursor-pointer"
                title="Edit subject"
              >
                <Pencil className="w-2.5 h-2.5" />
                <span>Subject</span>
              </button>
            )}
          </div>
        </div>

        {showCc && (
          <div className="flex items-center gap-2 pl-5 border-t border-[#3A3B3C]/40 pt-1.5">
            <span className="text-[11px] text-slate-500 shrink-0">Cc</span>
            <input
              type="text"
              value={replyCc}
              onChange={(e) => onReplyCcChange(e.target.value)}
              placeholder="cc1@company.com, cc2@company.com"
              className="flex-1 bg-transparent text-xs text-slate-200 placeholder-slate-500 outline-none min-w-0"
            />
          </div>
        )}

        {knownEmails.length > 1 && (
          <div className="flex flex-wrap gap-1 pl-5">
            {knownEmails.map((em) => (
              <button
                key={em}
                type="button"
                onClick={() => onReplyToChange(em)}
                className={`px-2 py-0.5 rounded-full text-[10px] cursor-pointer ${
                  replyTo.toLowerCase().includes(em.toLowerCase())
                    ? "bg-[#3A3B3C] text-[#C7F33C]"
                    : "bg-[#252728] text-slate-400 hover:text-slate-200"
                }`}
              >
                {em}
              </button>
            ))}
          </div>
        )}

        {isEditingSubject && (
          <input
            type="text"
            required
            value={replySubject}
            onChange={(e) => onReplySubjectChange(e.target.value)}
            placeholder="Subject"
            className="w-full pl-5 bg-transparent text-xs font-medium text-slate-200 placeholder-slate-500 outline-none border-t border-[#3A3B3C]/40 pt-1.5"
          />
        )}
      </div>

      {/* Clean Borderless Gmail Textarea */}
      <textarea
        autoFocus
        rows={7}
        required
        value={replyBody}
        onChange={(e) => onReplyBodyChange(e.target.value)}
        placeholder={isFollowUp ? "Write your follow-up..." : "Write your reply..."}
        className="w-full bg-transparent px-3.5 py-3 text-[12.5px] text-slate-100 placeholder-slate-500 outline-none resize-y leading-[1.6]"
      />

      {/* Gmail-style Trimmed Quote Toggle */}
      {hasQuotedContext && (
        <div className="px-3.5 pb-2 flex items-center gap-2">
          <button
            type="button"
            onClick={onToggleQuotedContext}
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#252728] text-[10.5px] cursor-pointer transition-colors ${
              includeQuotedContext
                ? "text-slate-300 hover:text-white"
                : "text-slate-500 line-through hover:text-slate-300"
            }`}
            title="Include quoted previous message for Outlook and email thread context"
          >
            <MoreHorizontal className="w-3.5 h-3.5" />
            <span>
              {includeQuotedContext
                ? "Quoting previous email in thread"
                : "Quote hidden (click to include)"}
            </span>
          </button>
        </div>
      )}

      {sendError && (
        <p className="px-3.5 pb-2 text-[11px] text-rose-300">{sendError}</p>
      )}

      {/* Gmail Bottom Action Bar */}
      <div className="flex items-center justify-between gap-2 px-3 py-2 border-t border-[#3A3B3C]/50 bg-[#252728]/50">
        <div className="flex items-center gap-2">
          <button
            type="submit"
            disabled={isSending}
            className="inline-flex items-center gap-1.5 h-8 px-4 rounded-full bg-[#C7F33C] hover:bg-[#b5dc35] text-black text-xs font-bold cursor-pointer disabled:opacity-40"
          >
            {isSending ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Send className="w-3 h-3" />
            )}
            <span>{isSending ? "Sending..." : "Send"}</span>
          </button>

          <button
            type="button"
            disabled={isSuggesting}
            onClick={onAskAi}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium text-[#C7F33C] hover:bg-[#3A3B3C] cursor-pointer disabled:opacity-50"
            title="Ask AI Reply Coach to draft"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>AI</span>
          </button>

          {canInsertPitch && (
            <button
              type="button"
              onClick={onInsertPitch}
              className="text-[11px] text-slate-400 hover:text-[#C7F33C] cursor-pointer"
            >
              Insert Pitch
            </button>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <select
            aria-label="Follow-up reminder"
            value={followUpDays}
            onChange={(e) => onFollowUpDaysChange(Number(e.target.value))}
            className="h-7 rounded-full bg-transparent hover:bg-[#3A3B3C] px-2 text-[11px] text-slate-400 outline-none cursor-pointer"
            title="Auto follow-up reminder"
          >
            <option value={0} className="bg-[#252728]">No reminder</option>
            <option value={3} className="bg-[#252728]">+3d</option>
            <option value={5} className="bg-[#252728]">+5d</option>
            <option value={7} className="bg-[#252728]">+7d</option>
          </select>

          <button
            type="button"
            onClick={onDiscard}
            className="p-1.5 rounded-full text-slate-500 hover:text-rose-400 hover:bg-[#3A3B3C] cursor-pointer"
            title="Discard draft"
            aria-label="Discard draft"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </form>
  );
});
