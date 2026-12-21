"use client";

import React, { useState } from "react";
import {
  Check,
  ChevronDown,
  Forward,
  Languages,
  Loader2,
  Pencil,
  Reply,
  ReplyAll,
  SquarePen,
} from "lucide-react";
import { parseEmailAddressList } from "@/lib/plan/core/gmail-helpers";
import {
  shortMailboxTag,
  type UnifiedGmailComposeMode,
} from "@/lib/gmail/unified-gmail-core";
import type {
  GmailSenderMode,
  GmailSenderOptionDTO,
} from "@/lib/gmail/user-gmail-core";
import type { UnifiedGmailMailboxOption } from "./UnifiedGmailComposer";

export interface UnifiedGmailRecipientHeaderProps {
  mode: UnifiedGmailComposeMode;
  canSwitchMode: boolean;
  canReplyAll: boolean;
  isFollowUp: boolean;
  isDone: boolean;
  onChangeMode?: (nextMode: UnifiedGmailComposeMode) => void;
  replyTo: string;
  onReplyToChange: (val: string) => void;
  senderOptions?: GmailSenderOptionDTO[];
  selectedSenderMode?: GmailSenderMode;
  onChangeSenderMode?: (mode: GmailSenderMode) => void;
  connectedMailboxes: UnifiedGmailMailboxOption[];
  selectedMailboxSlot: "primary" | "secondary";
  onChangeMailboxSlot?: (slot: "primary" | "secondary") => void;
  showCc: boolean;
  onEnableCc: () => void;
  replyCc: string;
  onReplyCcChange?: (val: string) => void;
  showBcc: boolean;
  onEnableBcc: () => void;
  replyBcc: string;
  onReplyBccChange: (val: string) => void;
  showSubjectRow: boolean;
  onEnableSubjectEdit: () => void;
  replySubject: string;
  onReplySubjectChange: (val: string) => void;
  knownEmails: string[];
  showLangTabs: boolean;
  previewLang: "EN" | "TH";
  hasThai: boolean;
  isTranslating: boolean;
  onSelectLang: (lang: "EN" | "TH") => void;
}

/**
 * Compact 1-row recipient strip (To / From / Cc / Bcc / Subject / EN|TH) for UnifiedGmailComposer.
 * Tucks EN|TH right into the recipient row so the email body gets maximum vertical reading space.
 */
export function UnifiedGmailRecipientHeader({
  mode,
  canSwitchMode,
  canReplyAll,
  isFollowUp,
  isDone,
  onChangeMode,
  replyTo,
  onReplyToChange,
  senderOptions = [],
  selectedSenderMode = "team",
  onChangeSenderMode,
  connectedMailboxes,
  selectedMailboxSlot,
  onChangeMailboxSlot,
  showCc,
  onEnableCc,
  replyCc,
  onReplyCcChange,
  showBcc,
  onEnableBcc,
  replyBcc,
  onReplyBccChange,
  showSubjectRow,
  onEnableSubjectEdit,
  replySubject,
  onReplySubjectChange,
  knownEmails,
  showLangTabs,
  previewLang,
  hasThai,
  isTranslating,
  onSelectLang,
}: UnifiedGmailRecipientHeaderProps) {
  const [isModeMenuOpen, setIsModeMenuOpen] = useState(false);
  const [isSenderMenuOpen, setIsSenderMenuOpen] = useState(false);
  void connectedMailboxes;
  void selectedMailboxSlot;
  void onChangeMailboxSlot;

  const activeSender =
    senderOptions.find((o) => o.mode === selectedSenderMode) ??
    senderOptions[0] ??
    null;

  return (
    <div className="px-3 py-2 border-b border-[#3A3B3C]/60 space-y-1.5">
      <div className="flex items-center gap-1.5 text-xs">
        <div className="relative shrink-0">
          {canSwitchMode ? (
            <>
              <button
                type="button"
                onClick={() => setIsModeMenuOpen((v) => !v)}
                className="inline-flex items-center gap-0.5 px-1.5 py-1 rounded-md text-slate-300 hover:bg-[#3A3B3C] cursor-pointer transition-colors"
                title="Change reply type"
              >
                {mode === "replyAll" ? (
                  <ReplyAll className="w-3.5 h-3.5" />
                ) : mode === "forward" ? (
                  <Forward className="w-3.5 h-3.5" />
                ) : (
                  <Reply className="w-3.5 h-3.5" />
                )}
                <ChevronDown className="w-2.5 h-2.5 text-slate-400" />
              </button>
              {isModeMenuOpen && (
                <div className="absolute left-0 top-8 z-40 w-44 rounded-xl bg-[#252728] border border-[#4E4F50] p-1 space-y-0.5">
                  <button
                    type="button"
                    onClick={() => {
                      setIsModeMenuOpen(false);
                      onChangeMode?.("reply");
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs text-slate-200 hover:bg-[#3A3B3C] cursor-pointer"
                  >
                    <Reply className="w-3.5 h-3.5 text-slate-400" />
                    <span>{isFollowUp ? "Follow up" : "Reply"}</span>
                  </button>
                  {canReplyAll && (
                    <button
                      type="button"
                      onClick={() => {
                        setIsModeMenuOpen(false);
                        onChangeMode?.("replyAll");
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs text-slate-200 hover:bg-[#3A3B3C] cursor-pointer"
                    >
                      <ReplyAll className="w-3.5 h-3.5 text-slate-400" />
                      <span>Reply all</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setIsModeMenuOpen(false);
                      onChangeMode?.("forward");
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs text-slate-200 hover:bg-[#3A3B3C] cursor-pointer"
                  >
                    <Forward className="w-3.5 h-3.5 text-slate-400" />
                    <span>Forward</span>
                  </button>
                </div>
              )}
            </>
          ) : (
            <span className="inline-flex items-center px-1 text-slate-400">
              {mode === "new" ? (
                <SquarePen className="w-3.5 h-3.5" />
              ) : (
                <Reply className="w-3.5 h-3.5" />
              )}
            </span>
          )}
        </div>

        <input
          type="text"
          required
          disabled={isDone}
          value={replyTo}
          onChange={(e) => onReplyToChange(e.target.value)}
          placeholder={mode === "forward" ? "Forward to email..." : "Recipient email"}
          className="flex-1 min-w-0 bg-transparent text-xs text-slate-100 placeholder-slate-500 outline-none disabled:opacity-65"
        />

        <div className="flex items-center gap-1.5 shrink-0 text-[11px] text-slate-400">
          {activeSender && senderOptions.length > 1 && onChangeSenderMode ? (
            <div className="relative">
              <button
                type="button"
                disabled={isDone}
                onClick={() => setIsSenderMenuOpen((v) => !v)}
                title={`Sending from ${activeSender.emailAddress}${
                  activeSender.routesRepliesToTeam
                    ? " (replies route back to export@)"
                    : " (Department Team Inbox)"
                }`}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#252728] border border-[#3A3B3C] hover:border-[#4E4F50] text-[10.5px] text-slate-200 cursor-pointer disabled:opacity-60 max-w-[155px]"
              >
                <span className="w-1.5 h-1.5 rounded-full bg-[#C7F33C] shrink-0" />
                <span className="truncate">{activeSender.label}</span>
                <ChevronDown className="w-2.5 h-2.5 text-slate-400 shrink-0" />
              </button>
              {isSenderMenuOpen && (
                <div className="absolute right-0 top-7 z-40 w-64 rounded-xl bg-[#252728] border border-[#4E4F50] p-1 space-y-0.5">
                  {senderOptions.map((opt) => (
                    <button
                      key={opt.mode}
                      type="button"
                      onClick={() => {
                        setIsSenderMenuOpen(false);
                        onChangeSenderMode(opt.mode);
                      }}
                      className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-left cursor-pointer ${
                        opt.mode === activeSender.mode
                          ? "bg-[#3A3B3C] text-[#C7F33C]"
                          : "text-slate-200 hover:bg-[#303134]"
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="text-[11px] font-medium truncate">
                          {opt.emailAddress}
                        </div>
                        <div className="text-[10px] text-slate-400 truncate">
                          {opt.mode === "team"
                            ? "Export Team Inbox · Replies stay in export@"
                            : opt.routesRepliesToTeam
                              ? "Personal · Auto Reply-To & Cc export@"
                              : "Personal company mailbox"}
                        </div>
                      </div>
                      {opt.mode === activeSender.mode && (
                        <Check className="w-3 h-3 shrink-0" />
                      )}
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : activeSender ? (
            <span
              title={`Sending from ${activeSender.emailAddress}`}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#252728] border border-[#3A3B3C] text-[10.5px] text-slate-300 max-w-[150px] truncate"
            >
              <span className="w-1.5 h-1.5 rounded-full bg-[#C7F33C] shrink-0" />
              <span className="truncate">{shortMailboxTag(activeSender.emailAddress)}</span>
            </span>
          ) : null}

          {!showCc && onReplyCcChange && !isDone && (
            <button
              type="button"
              onClick={onEnableCc}
              className="hover:text-slate-200 cursor-pointer"
            >
              Cc
            </button>
          )}
          {!showBcc && !isDone && (
            <button
              type="button"
              onClick={onEnableBcc}
              className="hover:text-slate-200 cursor-pointer"
            >
              Bcc
            </button>
          )}
          {!showSubjectRow && !isDone && (
            <button
              type="button"
              onClick={onEnableSubjectEdit}
              title="Edit subject"
              className="inline-flex items-center gap-0.5 hover:text-slate-200 cursor-pointer"
            >
              <Pencil className="w-2.5 h-2.5" />
              <span>Subject</span>
            </button>
          )}

          {showLangTabs && (
            <div
              role="tablist"
              aria-label="Draft language preview"
              className="inline-flex items-center rounded-full bg-[#252728] border border-[#3A3B3C] p-0.5 text-[10px]"
            >
              {(["EN", "TH"] as const).map((lang) => (
                <button
                  key={lang}
                  type="button"
                  role="tab"
                  aria-selected={previewLang === lang}
                  disabled={isTranslating}
                  onClick={() => onSelectLang(lang)}
                  className={`px-1.5 py-0.5 rounded-full font-semibold cursor-pointer transition-colors inline-flex items-center gap-0.5 ${
                    previewLang === lang
                      ? "bg-[#3A3B3C] text-[#C7F33C]"
                      : "text-slate-400 hover:text-slate-200"
                  }`}
                >
                  {lang === "TH" && isTranslating ? (
                    <Loader2 className="w-2.5 h-2.5 animate-spin" />
                  ) : lang === "TH" && !hasThai ? (
                    <Languages className="w-2.5 h-2.5" />
                  ) : null}
                  <span>{lang}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {knownEmails.length > 1 && !isDone && (
        <div className="flex flex-wrap gap-1 pl-6">
          {knownEmails.slice(0, 5).map((addr) => {
            const selected = parseEmailAddressList(replyTo).includes(addr.toLowerCase());
            return (
              <button
                key={addr}
                type="button"
                onClick={() => onReplyToChange(addr)}
                className={`px-2 py-0.5 rounded-full text-[10.5px] transition-colors cursor-pointer ${
                  selected
                    ? "bg-[#C7F33C]/15 text-[#C7F33C]"
                    : "bg-[#252728] text-slate-400 hover:text-slate-200"
                }`}
              >
                {addr}
              </button>
            );
          })}
        </div>
      )}

      {showCc && onReplyCcChange && (
        <div className="flex items-center gap-2 text-xs pt-1 border-t border-[#3A3B3C]/40">
          <span className="text-[11px] text-slate-500 w-7 pl-1 shrink-0">Cc</span>
          <input
            type="text"
            disabled={isDone}
            value={replyCc}
            onChange={(e) => onReplyCcChange(e.target.value)}
            placeholder="Comma-separated CC emails"
            className="flex-1 min-w-0 bg-transparent text-xs text-slate-100 placeholder-slate-500 outline-none disabled:opacity-65"
          />
        </div>
      )}

      {showBcc && (
        <div className="flex items-center gap-2 text-xs pt-1 border-t border-[#3A3B3C]/40">
          <span className="text-[11px] text-slate-500 w-7 pl-1 shrink-0">Bcc</span>
          <input
            type="text"
            disabled={isDone}
            value={replyBcc}
            onChange={(e) => onReplyBccChange(e.target.value)}
            placeholder="Comma-separated BCC emails"
            className="flex-1 min-w-0 bg-transparent text-xs text-slate-100 placeholder-slate-500 outline-none disabled:opacity-65"
          />
        </div>
      )}

      {showSubjectRow && (
        <div className="flex items-center gap-2 text-xs pt-1 border-t border-[#3A3B3C]/40 pl-7">
          <input
            type="text"
            required
            disabled={isDone}
            value={replySubject}
            onChange={(e) => onReplySubjectChange(e.target.value)}
            placeholder="Subject"
            className="w-full bg-transparent text-xs font-medium text-slate-100 placeholder-slate-500 outline-none disabled:opacity-65"
          />
        </div>
      )}
    </div>
  );
}
