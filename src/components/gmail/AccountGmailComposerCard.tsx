"use client";

import React from "react";
import { Loader2, Send, X } from "lucide-react";
import { parseEmailAddressList } from "@/lib/plan/core/gmail-helpers";
import type { GmailMailboxSlot } from "@/lib/gmail/account-gmail-core";
import { FlatSelect } from "@/components/ui/FormControls";

export interface AccountGmailComposerCardProps {
  title: string;
  connectedMailboxes: Array<{ slot: GmailMailboxSlot; emailAddress: string }>;
  selectedSlot: GmailMailboxSlot;
  onChangeSlot: (slot: GmailMailboxSlot) => void;
  replyTo: string;
  onChangeReplyTo: (val: string) => void;
  replyCc: string;
  onChangeReplyCc: (val: string) => void;
  showCc: boolean;
  onEnableCc: () => void;
  replySubject: string;
  onChangeReplySubject: (val: string) => void;
  replyBody: string;
  onChangeReplyBody: (val: string) => void;
  knownEmails: string[];
  hasQuotedText: boolean;
  includeQuoted: boolean;
  onToggleIncludeQuoted: (val: boolean) => void;
  isSending: boolean;
  sendError: string | null;
  onDiscard: () => void;
  onSubmit: (e: React.FormEvent) => void;
}

const TONAL_INPUT_CLASS =
  "w-full rounded-lg bg-[#2C2E30] border border-[#3A3B3C]/80 px-3 py-2 text-[13px] text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-[#C7F33C] transition-colors";

export function AccountGmailComposerCard({
  title,
  connectedMailboxes,
  selectedSlot,
  onChangeSlot,
  replyTo,
  onChangeReplyTo,
  replyCc,
  onChangeReplyCc,
  showCc,
  onEnableCc,
  replySubject,
  onChangeReplySubject,
  replyBody,
  onChangeReplyBody,
  knownEmails,
  hasQuotedText,
  includeQuoted,
  onToggleIncludeQuoted,
  isSending,
  sendError,
  onDiscard,
  onSubmit,
}: AccountGmailComposerCardProps) {
  const mailboxOptions = connectedMailboxes.map((m) => ({
    value: m.slot,
    label: `${m.emailAddress} (${m.slot === "primary" ? "Primary" : "Secondary"})`,
  }));

  const canSend =
    !isSending && Boolean(replyTo.trim() && replySubject.trim() && replyBody.trim());

  return (
    <form
      onSubmit={onSubmit}
      className="pt-3.5 border-t border-[#3A3B3C]/60 space-y-3 text-slate-100"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-[13px] font-medium text-[#E8EAED]">{title}</span>
        <button
          type="button"
          onClick={onDiscard}
          className="p-1.5 rounded-full text-[#9AA0A6] hover:text-[#E8EAED] hover:bg-[#303134] transition-colors cursor-pointer"
          aria-label="Close composer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Sender Mailbox */}
      <div className="space-y-1">
        <label className="text-[11px] font-medium text-[#9AA0A6]">From</label>
        {connectedMailboxes.length > 1 ? (
          <FlatSelect
            value={selectedSlot}
            onChange={(val) =>
              onChangeSlot(val === "secondary" ? "secondary" : "primary")
            }
            options={mailboxOptions}
            ariaLabel="Select sender Gmail mailbox"
          />
        ) : (
          <div className="px-3 py-2 rounded-lg bg-[#2C2E30] border border-[#3A3B3C]/80 text-[12.5px] text-slate-300">
            {connectedMailboxes[0]?.emailAddress || "Connected Gmail"}
          </div>
        )}
      </div>

      {/* To + Quick-pick chips */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <label className="text-[11px] font-medium text-[#9AA0A6]">To</label>
          {!showCc && (
            <button
              type="button"
              onClick={onEnableCc}
              className="text-[11px] font-medium text-[#9AA0A6] hover:text-[#E8EAED] transition-colors cursor-pointer"
            >
              + Cc
            </button>
          )}
        </div>
        <input
          type="text"
          value={replyTo}
          onChange={(e) => onChangeReplyTo(e.target.value)}
          placeholder="customer@company.com"
          className={TONAL_INPUT_CLASS}
        />
        {knownEmails.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {knownEmails.slice(0, 6).map((addr) => (
              <button
                key={addr}
                type="button"
                onClick={() => {
                  const existing = parseEmailAddressList(replyTo);
                  if (!existing.includes(addr)) {
                    onChangeReplyTo(
                      existing.length > 0 ? `${replyTo.trim()}, ${addr}` : addr
                    );
                  }
                }}
                className="px-2.5 py-0.5 rounded-full bg-[#303134] hover:bg-[#3A3C40] text-[11px] text-[#D2D5DA] transition-colors cursor-pointer"
              >
                {addr}
              </button>
            ))}
          </div>
        )}
      </div>

      {showCc && (
        <div className="space-y-1">
          <label className="text-[11px] font-medium text-[#9AA0A6]">Cc</label>
          <input
            type="text"
            value={replyCc}
            onChange={(e) => onChangeReplyCc(e.target.value)}
            placeholder="colleague@company.com"
            className={TONAL_INPUT_CLASS}
          />
        </div>
      )}

      <div className="space-y-1">
        <label className="text-[11px] font-medium text-[#9AA0A6]">Subject</label>
        <input
          type="text"
          value={replySubject}
          onChange={(e) => onChangeReplySubject(e.target.value)}
          placeholder="Email subject"
          className={TONAL_INPUT_CLASS}
        />
      </div>

      <div className="space-y-1">
        <label className="text-[11px] font-medium text-[#9AA0A6]">Message</label>
        <textarea
          rows={6}
          value={replyBody}
          onChange={(e) => onChangeReplyBody(e.target.value)}
          placeholder="Write your email..."
          className="w-full rounded-lg bg-[#2C2E30] border border-[#3A3B3C]/80 px-3 py-2 text-[13px] leading-[1.6] text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-[#C7F33C] transition-colors resize-y"
        />
      </div>

      {hasQuotedText && (
        <label className="inline-flex items-center gap-2 text-[11.5px] text-[#9AA0A6] cursor-pointer select-none">
          <input
            type="checkbox"
            checked={includeQuoted}
            onChange={(e) => onToggleIncludeQuoted(e.target.checked)}
            className="accent-[#C7F33C]"
          />
          <span>Include quoted previous message</span>
        </label>
      )}

      {sendError && (
        <div className="px-3.5 py-2 rounded-xl bg-rose-950/35 text-xs text-rose-300">
          {sendError}
        </div>
      )}

      <div className="flex items-center justify-end gap-2 pt-1">
        <button
          type="button"
          disabled={isSending}
          onClick={onDiscard}
          className="px-3.5 py-1.5 rounded-full text-xs font-medium text-[#9AA0A6] hover:text-[#E8EAED] hover:bg-[#303134] transition-colors cursor-pointer"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={!canSend}
          className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-[#C7F33C] hover:bg-[#b5dc35] text-black text-xs font-semibold transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
        >
          {isSending ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <Send className="w-3.5 h-3.5" />
          )}
          <span>{isSending ? "Sending..." : "Send"}</span>
        </button>
      </div>
    </form>
  );
}
