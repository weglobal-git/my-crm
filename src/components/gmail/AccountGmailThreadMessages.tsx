"use client";

import React from "react";
import { ChevronDown, ChevronUp, Paperclip, Reply } from "lucide-react";
import { parseEmailAddressList } from "@/lib/plan/core/gmail-helpers";
import { extractEmailAddress } from "@/lib/plan/core/tracking-types";
import type {
  AccountGmailMessageDTO,
  AccountGmailThreadDTO,
} from "@/lib/gmail/account-gmail-core";

export function formatGmailCompactDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);
}

export function parseGmailSenderDisplay(raw: string): { name: string; email: string } {
  const email = extractEmailAddress(raw) || raw.trim();
  const angleIdx = raw.indexOf("<");
  if (angleIdx > 0) {
    const label = raw
      .slice(0, angleIdx)
      .replace(/^["'\s]+|["'\s]+$/g, "")
      .trim();
    if (label) return { name: label, email };
  }
  const local = email.split("@")[0] || email;
  return { name: local, email };
}

export function shortMailboxTag(email: string): string {
  const clean = email.trim().toLowerCase();
  const at = clean.indexOf("@");
  return at > 0 ? `${clean.slice(0, at)}@` : clean;
}

function getAvatarLetter(label: string): string {
  const clean = label.replace(/[^a-zA-Z0-9]/g, "");
  return (clean[0] || "M").toUpperCase();
}

export interface AccountGmailThreadMessagesProps {
  thread: AccountGmailThreadDTO;
  expandedIds: Record<string, boolean>;
  onToggleExpand: (msgId: string, nextVal: boolean) => void;
  onReplyMessage: (msg: AccountGmailMessageDTO) => void;
}

export function AccountGmailThreadMessages({
  thread,
  expandedIds,
  onToggleExpand,
  onReplyMessage,
}: AccountGmailThreadMessagesProps) {
  const messages = thread.messages;

  return (
    <div className="text-slate-100 space-y-1">
      <div className="pb-2.5 border-b border-[#3A3B3C]/60 flex items-start justify-between gap-2">
        <h3 className="text-[13.5px] font-semibold text-slate-100 leading-snug break-words">
          {thread.subject}
        </h3>
        <div className="flex items-center gap-1 shrink-0">
          {thread.involvedMailboxes.map((mb) => (
            <span
              key={mb}
              title={mb}
              className="px-1.5 py-0.5 rounded bg-[#3A3B3C]/80 text-[10px] text-slate-300"
            >
              {shortMailboxTag(mb)}
            </span>
          ))}
        </div>
      </div>

      <div className="flex flex-col gap-1.5">
        {messages.map((msg, idx) => {
          const isLatest = idx === messages.length - 1;
          const isExpanded = expandedIds[msg.id] ?? isLatest;
          const isInbound = msg.direction === "RECEIVED";
          const sender = parseGmailSenderDisplay(msg.from);
          const displaySender = isInbound ? sender.name : shortMailboxTag(msg.mailboxEmail);
          const toList = parseEmailAddressList(msg.to);
          const displayTo = isInbound
            ? toList.length > 1
              ? `${shortMailboxTag(msg.mailboxEmail)} +${toList.length - 1}`
              : shortMailboxTag(msg.mailboxEmail)
            : toList.join(", ") || msg.to;

          return (
            <article
              key={`${msg.mailboxSlot}:${msg.id}`}
              className={
                isLatest
                  ? "rounded-2xl border border-[#C7F33C]/80 bg-[#2A2C2E]/60 px-3.5 py-3 mt-1"
                  : `py-3 first:pt-2 ${idx > 0 ? "border-t border-[#3A3B3C]/60" : ""}`
              }
            >
              <div
                role="button"
                tabIndex={0}
                onClick={() => onToggleExpand(msg.id, !isExpanded)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onToggleExpand(msg.id, !isExpanded);
                  }
                }}
                className="flex items-start gap-2.5 cursor-pointer group"
              >
                <span
                  className={`w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold shrink-0 mt-0.5 ${
                    msg.isAutomatedNoise
                      ? "bg-[#2C2E30] text-slate-500"
                      : isInbound
                        ? "bg-[#C7F33C] text-black"
                        : "bg-[#3A3B3C] text-slate-200"
                  }`}
                >
                  {getAvatarLetter(displaySender)}
                </span>

                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-baseline gap-1.5 min-w-0">
                      <span className="text-[12.5px] font-semibold text-slate-100 truncate">
                        {displaySender}
                      </span>
                      {msg.isAutomatedNoise && (
                        <span className="px-1.5 py-0.5 rounded bg-[#3A3B3C] text-[9.5px] text-slate-400 shrink-0">
                          Auto-reply
                        </span>
                      )}
                      {isExpanded && sender.email && (
                        <span className="text-[11px] text-slate-500 truncate hidden sm:inline">
                          &lt;{sender.email}&gt;
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <span className="text-[11px] text-slate-400 tabular-nums">
                        {formatGmailCompactDate(msg.date)}
                      </span>
                      {isExpanded && !msg.isAutomatedNoise && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onReplyMessage(msg);
                          }}
                          className="p-1 rounded-full text-slate-400 hover:text-slate-100 hover:bg-[#3A3B3C] cursor-pointer"
                          title={isInbound ? "Reply" : "Follow up in thread"}
                          aria-label={isInbound ? "Reply" : "Follow up in thread"}
                        >
                          <Reply className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {isExpanded ? (
                        <ChevronUp className="w-3.5 h-3.5 text-slate-500" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5 text-slate-500" />
                      )}
                    </div>
                  </div>

                  {isExpanded ? (
                    <div className="text-[11px] text-slate-400 truncate">
                      <span>to {displayTo}</span>
                      {msg.cc && <span className="text-slate-500"> · cc {msg.cc}</span>}
                    </div>
                  ) : (
                    <p className="text-[11.5px] text-slate-400 truncate mt-0.5">
                      {msg.snippet}
                    </p>
                  )}
                </div>
              </div>

              {isExpanded && (
                <div className="sm:pl-[42px] pt-2.5 space-y-2.5">
                  <div className="text-[12.5px] text-slate-200 whitespace-pre-line leading-[1.65] break-words">
                    {msg.bodyText}
                  </div>

                  {msg.attachmentNames.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {msg.attachmentNames.map((fileName) => (
                        <span
                          key={fileName}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-[#4E4F50] text-[11px] text-slate-300 max-w-full"
                        >
                          <Paperclip className="w-3 h-3 text-slate-400 shrink-0" />
                          <span className="truncate">{fileName}</span>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </article>
          );
        })}
      </div>
    </div>
  );
}
