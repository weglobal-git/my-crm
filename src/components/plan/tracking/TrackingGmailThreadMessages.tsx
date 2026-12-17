"use client";

import React from "react";
import { ChevronDown, ChevronUp, Reply, ReplyAll, SquarePen } from "lucide-react";
import {
  extractEmailAddress,
  type GmailHistoryMessageDto,
} from "@/lib/plan/core/tracking-types";
import { parseEmailAddressList } from "@/lib/plan/core/gmail-helpers";
import { GeminiIcon } from "@/components/ui/GeminiIcon";
import { AiOverviewEmptyCtaBar } from "@/components/ui/AiOverviewShell";
import { ScrollableOverviewViewport } from "@/components/ui/ScrollableOverviewViewport";

function formatGmailDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);
}

function parseSenderDisplay(raw: string): { name: string; email: string } {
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

function getAvatarLetter(label: string): string {
  const clean = label.replace(/[^a-zA-Z0-9]/g, "");
  return (clean[0] || "M").toUpperCase();
}

interface TrackingGmailThreadMessagesProps {
  messages: GmailHistoryMessageDto[];
  expandedIds: Record<string, boolean>;
  onToggleExpand: (msgId: string, nextVal: boolean) => void;
  onReplyMessage: (msg: GmailHistoryMessageDto) => void;
}

/**
 * Gmail thread message list for /radar matching /pipeline AccountGmailThreadMessages:
 * highlights the newest message with a crisp lime-green border for instant visual focus.
 */
export const TrackingGmailThreadMessages = React.memo(
  function TrackingGmailThreadMessages({
    messages,
    expandedIds,
    onToggleExpand,
    onReplyMessage,
  }: TrackingGmailThreadMessagesProps) {
    return (
      <div className="flex flex-col gap-1.5">
        {messages.map((msg, idx) => {
          const isLatest = idx === messages.length - 1;
          const isExpanded = expandedIds[msg.id] ?? isLatest;
          const isInbound = msg.direction === "RECEIVED";
          const sender = parseSenderDisplay(msg.from);
          const displaySender = isInbound ? sender.name : "Me";
          const toList = parseEmailAddressList(msg.to);
          const displayTo = isInbound
            ? toList.length > 1
              ? `me +${toList.length - 1}`
              : "me"
            : toList.join(", ") || msg.to;

          return (
            <article
              key={msg.id}
              className={
                isLatest
                  ? "rounded-2xl border border-[#C7F33C]/80 bg-[#2A2C2E]/60 px-3.5 py-3 mt-1"
                  : `py-3 first:pt-1 ${idx > 0 ? "border-t border-[#3A3B3C]/50" : ""}`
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
                        {formatGmailDate(msg.date)}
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
                          aria-label={isInbound ? "Reply to email" : "Follow up in thread"}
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
                      {msg.cc && (
                        <span className="text-slate-500"> · cc {msg.cc}</span>
                      )}
                    </div>
                  ) : (
                    <p className="text-[11.5px] text-slate-400 truncate mt-0.5">
                      {msg.snippet}
                    </p>
                  )}
                </div>
              </div>

              {isExpanded && (
                <div className="sm:pl-[42px] pt-2.5">
                  <div className="text-[12.5px] text-slate-200 whitespace-pre-line leading-[1.65] break-words">
                    {msg.bodyText}
                  </div>
                </div>
              )}
            </article>
          );
        })}
      </div>
    );
  }
);

export function TrackingGmailDisconnectedState({
  entityId,
  companyName,
}: {
  entityId: string;
  companyName: string;
}) {
  return (
    <div className="flex flex-col flex-1 min-h-0">
      <ScrollableOverviewViewport
        topOverview={
          <AiOverviewEmptyCtaBar
            scopeBadge="Gmail"
            ctaLabel="Connect Gmail"
            ctaHref="/api/plan/gmail/auth"
          />
        }
        scrollClassName="flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-4 py-4 hide-scrollbar"
        contentClassName="flex flex-col gap-3 min-w-0"
        initialScrollToBottom={false}
        resetKey={`${entityId}:gmail:disconnected`}
      >
        <div className="rounded-2xl border border-[#3A3B3C] bg-[#1C1C1D] p-5 space-y-3 text-xs text-slate-300">
          <div className="flex items-center gap-2 font-semibold text-slate-100">
            <img
              src="/gmail-icon.svg"
              alt="Gmail"
              className="w-4 h-4 object-contain shrink-0"
            />
            <span>Connect Gmail</span>
          </div>
          <p className="text-slate-400 leading-relaxed">
            Connect your Export Gmail account to read full email threads with{" "}
            {companyName}, reply directly in-thread, and use AI Mode reply drafting.
          </p>
          <a
            href="/api/plan/gmail/auth"
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#C7F33C] text-black font-bold text-[11px]"
          >
            <img
              src="/gmail-icon.svg"
              alt=""
              className="w-3.5 h-3.5 object-contain shrink-0"
            />
            <span>Connect Gmail</span>
          </a>
        </div>
      </ScrollableOverviewViewport>
    </div>
  );
}

export function TrackingGmailEmptyState({
  companyName,
  checkedEmail,
  matchedDomain,
  onCompose,
  onHelpWrite,
}: {
  companyName: string;
  checkedEmail?: string | null;
  matchedDomain?: string | null;
  onCompose: () => void;
  onHelpWrite?: () => void;
}) {
  return (
    <div className="py-10 text-center space-y-3">
      <div className="w-10 h-10 rounded-full bg-[#1C1C1D] border border-[#3A3B3C] mx-auto flex items-center justify-center">
        <img
          src="/gmail-icon.svg"
          alt="Gmail"
          className="w-5 h-5 object-contain opacity-85"
        />
      </div>
      <div className="space-y-1">
        <p className="text-xs font-medium text-slate-200">
          No email history with {companyName} yet
        </p>
        <p className="text-[11px] text-slate-500">
          Checked {checkedEmail}
          {matchedDomain ? ` for @${matchedDomain}` : ""}
        </p>
      </div>
      <div className="flex items-center justify-center gap-2 pt-1">
        <button
          type="button"
          onClick={onCompose}
          className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-[#C7F33C]/12 border border-[#C7F33C]/25 hover:bg-[#C7F33C]/20 text-[#C7F33C] text-xs font-medium cursor-pointer transition-colors"
        >
          <SquarePen className="w-3.5 h-3.5" />
          <span>Compose Email</span>
        </button>
        {onHelpWrite && (
          <button
            type="button"
            onClick={onHelpWrite}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full border border-[#4E4F50] text-slate-200 hover:bg-[#3A3B3C] text-xs font-medium cursor-pointer transition-colors"
          >
            <GeminiIcon className="w-3.5 h-3.5 text-[#8AB4F8]" />
            <span>Help me write</span>
          </button>
        )}
      </div>
    </div>
  );
}

export function TrackingGmailThreadActionPills({
  isAwaitingCustomerReply,
  recipientEmail,
  canReplyAll,
  onReply,
  onReplyAll,
  onHelpMeReply,
}: {
  isAwaitingCustomerReply: boolean;
  recipientEmail: string;
  canReplyAll: boolean;
  onReply: () => void;
  onReplyAll: () => void;
  onHelpMeReply?: () => void;
}) {
  return (
    <div className="sm:pl-[42px] pt-1 flex flex-wrap items-center gap-2">
      <button
        type="button"
        onClick={onReply}
        className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full border border-[#4E4F50] hover:bg-[#3A3B3C] text-xs font-medium text-slate-200 transition-colors cursor-pointer"
        title={
          isAwaitingCustomerReply
            ? `Follow up to ${recipientEmail} in this thread`
            : `Reply to ${recipientEmail}`
        }
      >
        <Reply className="w-3.5 h-3.5" />
        <span>{isAwaitingCustomerReply ? "Follow up" : "Reply"}</span>
      </button>

      {canReplyAll && (
        <button
          type="button"
          onClick={onReplyAll}
          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full border border-[#4E4F50] hover:bg-[#3A3B3C] text-xs font-medium text-slate-200 transition-colors cursor-pointer"
          title="Reply including all Cc recipients"
        >
          <ReplyAll className="w-3.5 h-3.5" />
          <span>Reply all</span>
        </button>
      )}

      {onHelpMeReply && (
        <button
          type="button"
          onClick={onHelpMeReply}
          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#C7F33C]/12 border border-[#C7F33C]/25 hover:bg-[#C7F33C]/20 text-xs font-medium text-[#C7F33C] transition-colors cursor-pointer"
        >
          <GeminiIcon className="w-3.5 h-3.5" />
          <span>
            {isAwaitingCustomerReply ? "Help me follow up" : "Help me reply"}
          </span>
        </button>
      )}
    </div>
  );
}
