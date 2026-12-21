"use client";

import React, { useState } from "react";
import {
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  Download,
  Forward,
  Image as ImageIcon,
  MoreHorizontal,
  Paperclip,
  RefreshCw,
  Reply,
  ReplyAll,
  SquarePen,
} from "lucide-react";
import { LightboxShell } from "@/components/ui/overlays";
import { parseEmailAddressList } from "@/lib/plan/core/gmail-helpers";
import {
  decodeHtmlEntities,
  formatGmailCompactDate,
  getGmailAvatarLetter,
  parseGmailSenderDisplay,
  shortMailboxTag,
  type UnifiedGmailMessageItem,
  type UnifiedGmailThreadItem,
} from "@/lib/gmail/unified-gmail-core";
import {
  formatAttachmentBytes,
  splitQuotedEmailBody,
} from "@/lib/gmail/gmail-mime-core";

export interface UnifiedGmailThreadListProps {
  threads: UnifiedGmailThreadItem[];
  showMailboxTags?: boolean;
  onSelectThread: (threadKey: string) => void;
}

/**
 * High-density hairline Gmail thread list shared identically across /pipeline and /radar.
 * Zero extra header chrome so threads fill 100% of available vertical height.
 */
export const UnifiedGmailThreadList = React.memo(function UnifiedGmailThreadList({
  threads,
  showMailboxTags = false,
  onSelectThread,
}: UnifiedGmailThreadListProps) {
  return (
    <div className="divide-y divide-[#3A3B3C]/60">
      {threads.map((thread) => {
        const last = thread.lastMessage;
        const sender = parseGmailSenderDisplay(last.from);
        const isInboundLatest =
          last.direction === "RECEIVED" && !last.isAutomatedNoise;
        const subjectText = decodeHtmlEntities(thread.subject) || "(No subject)";
        const previewText = decodeHtmlEntities(
          last.snippet || last.bodyText.slice(0, 140)
        );

        return (
          <button
            key={thread.threadKey}
            type="button"
            onClick={() => onSelectThread(thread.threadKey)}
            className="w-full text-left py-2.5 first:pt-1 px-1 -mx-1 hover:bg-white/[0.03] transition-colors cursor-pointer space-y-0.5"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                    isInboundLatest ? "bg-[#C7F33C]" : "bg-slate-600"
                  }`}
                />
                <span className="text-[12.5px] font-semibold text-slate-100 truncate">
                  {subjectText}
                </span>
                {thread.messages.length > 1 && (
                  <span className="px-1.5 py-0.5 rounded bg-[#3A3B3C]/80 text-[10px] text-slate-300 tabular-nums shrink-0">
                    {thread.messages.length}
                  </span>
                )}
              </div>
              <span className="text-[11px] text-slate-400 tabular-nums shrink-0">
                {formatGmailCompactDate(last.date)}
              </span>
            </div>

            <div className="flex items-center justify-between gap-2 pl-3.5">
              <p className="text-[11.5px] text-slate-400 truncate">
                <span className="text-slate-300">
                  {last.direction === "SENT" ? "Me" : sender.name}:
                </span>{" "}
                {previewText}
              </p>
              {showMailboxTags &&
                thread.involvedMailboxes &&
                thread.involvedMailboxes.length > 0 && (
                  <div className="flex items-center gap-1 shrink-0">
                    {thread.involvedMailboxes.map((mb) => (
                      <span key={mb} className="text-[10px] text-slate-500">
                        {shortMailboxTag(mb)}
                      </span>
                    ))}
                  </div>
                )}
            </div>
          </button>
        );
      })}
    </div>
  );
});

export interface UnifiedGmailThreadDetailProps {
  thread: UnifiedGmailThreadItem;
  canGoBack: boolean;
  totalThreadsCount?: number;
  onBackToList?: () => void;
  showMailboxTags?: boolean;
  headerActions?: {
    isValidating?: boolean;
    onRefresh?: () => void;
    onComposeNew?: () => void;
  };
  expandedIds: Record<string, boolean>;
  onToggleExpand: (msgId: string, nextVal: boolean) => void;
  isComposerOpen: boolean;
  isAwaitingCustomerReply: boolean;
  canReplyAll: boolean;
  onReply: (targetMsg?: UnifiedGmailMessageItem) => void;
  onReplyAll: (targetMsg?: UnifiedGmailMessageItem) => void;
  onForward: (targetMsg?: UnifiedGmailMessageItem) => void;
}

/**
 * Unified compact Gmail thread view shared across /pipeline and /radar:
 * - Single slim 36px subject header (Back arrow + Subject + count + optional actions)
 * - Compact 1-row collapsed older messages & highlighted auto-expanded latest message
 * - Gmail-native 3 action pills underneath: Reply (or Follow up), Reply all, Forward
 */
export const UnifiedGmailThreadDetail = React.memo(function UnifiedGmailThreadDetail({
  thread,
  canGoBack,
  totalThreadsCount,
  onBackToList,
  showMailboxTags = false,
  headerActions,
  expandedIds,
  onToggleExpand,
  isComposerOpen,
  isAwaitingCustomerReply,
  canReplyAll,
  onReply,
  onReplyAll,
  onForward,
}: UnifiedGmailThreadDetailProps) {
  const [expandedQuotes, setExpandedQuotes] = useState<Record<string, boolean>>({});
  const [lightboxState, setLightboxState] = useState<{
    items: Array<{ url: string; name?: string }>;
    index: number;
  } | null>(null);

  const messages = thread.messages;
  const decodedSubject = decodeHtmlEntities(thread.subject) || "(No subject)";

  const buildAttachmentUrl = (
    msg: UnifiedGmailMessageItem,
    att: { attachmentId: string; fileName: string; mimeType: string },
    inline: boolean
  ) => {
    const q = new URLSearchParams({
      messageId: msg.id,
      attachmentId: att.attachmentId,
      fileName: att.fileName,
      mimeType: att.mimeType,
      mailboxSlot: msg.mailboxSlot || "primary",
      ...(msg.mailboxEmail ? { mailboxEmail: msg.mailboxEmail } : {}),
      ...(inline ? { inline: "1" } : {}),
    });
    return `/api/gmail/attachment?${q.toString()}`;
  };

  return (
    <div className="text-slate-100 flex flex-col gap-1.5">
      {/* Ultra-Slim Single Subject Bar (~34px) */}
      <div className="pb-2 border-b border-[#3A3B3C]/60 flex items-center justify-between gap-2 min-h-[32px]">
        <div className="flex items-center gap-1.5 min-w-0 flex-1">
          {canGoBack && onBackToList && (
            <button
              type="button"
              onClick={onBackToList}
              title={
                totalThreadsCount
                  ? `Back to all ${totalThreadsCount} threads`
                  : "Back to thread list"
              }
              aria-label="Back to thread list"
              className="p-1 -ml-1 rounded-full text-slate-400 hover:text-slate-100 hover:bg-[#3A3B3C] transition-colors cursor-pointer shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
            </button>
          )}
          <h3
            className="text-[13px] font-semibold text-slate-100 truncate"
            title={decodedSubject}
          >
            {decodedSubject}
          </h3>
          {messages.length > 1 && (
            <span className="px-1.5 py-0.5 rounded bg-[#3A3B3C]/80 text-[10px] text-slate-300 tabular-nums shrink-0">
              {messages.length}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {showMailboxTags &&
            thread.involvedMailboxes?.map((mb) => (
              <span
                key={mb}
                title={mb}
                className="px-1.5 py-0.5 rounded bg-[#3A3B3C]/80 text-[10px] text-slate-300"
              >
                {shortMailboxTag(mb)}
              </span>
            ))}
          {headerActions?.onRefresh && (
            <button
              type="button"
              onClick={headerActions.onRefresh}
              disabled={headerActions.isValidating}
              title="Refresh Gmail"
              aria-label="Refresh Gmail"
              className="p-1 rounded-full text-slate-400 hover:text-slate-100 hover:bg-[#3A3B3C] transition-colors cursor-pointer disabled:opacity-40"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${headerActions.isValidating ? "animate-spin" : ""}`}
              />
            </button>
          )}
          {headerActions?.onComposeNew && (
            <button
              type="button"
              onClick={headerActions.onComposeNew}
              title="Compose new email"
              aria-label="Compose new email"
              className="p-1 rounded-full text-slate-400 hover:text-slate-100 hover:bg-[#3A3B3C] transition-colors cursor-pointer"
            >
              <SquarePen className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Expandable / Collapsible Message Stack */}
      <div className="flex flex-col gap-1">
        {messages.map((msg, idx) => {
          const isLatest = idx === messages.length - 1;
          const isExpanded = expandedIds[msg.id] ?? isLatest;
          const isInbound = msg.direction === "RECEIVED";
          const sender = parseGmailSenderDisplay(msg.from);
          const displaySender = isInbound
            ? sender.name
            : msg.mailboxTag || "Me";
          const toList = parseEmailAddressList(msg.to);
          const displayTo = isInbound
            ? toList.length > 1
              ? `${msg.mailboxTag || "me"} +${toList.length - 1}`
              : msg.mailboxTag || "me"
            : toList.join(", ") || msg.to;

          return (
            <article
              key={msg.key}
              className={
                isLatest
                  ? "rounded-2xl border border-[#C7F33C]/75 bg-[#2A2C2E]/55 px-3 py-2.5 mt-0.5"
                  : `py-2 first:pt-1 ${idx > 0 ? "border-t border-[#3A3B3C]/50" : ""}`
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
                  className={`w-7 h-7 rounded-full flex items-center justify-center text-[11px] font-bold shrink-0 mt-0.5 ${
                    msg.isAutomatedNoise
                      ? "bg-[#2C2E30] text-slate-500"
                      : isInbound
                        ? "bg-[#C7F33C] text-black"
                        : "bg-[#3A3B3C] text-slate-200"
                  }`}
                >
                  {getGmailAvatarLetter(displaySender)}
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

                    <div className="flex items-center gap-0.5 shrink-0">
                      <span className="text-[11px] text-slate-400 tabular-nums mr-0.5">
                        {formatGmailCompactDate(msg.date)}
                      </span>
                      {isExpanded && !msg.isAutomatedNoise && (
                        <>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onReply(msg);
                            }}
                            className="p-1 rounded-full text-slate-400 hover:text-slate-100 hover:bg-[#3A3B3C] cursor-pointer"
                            title={isInbound ? "Reply" : "Follow up"}
                            aria-label={isInbound ? "Reply" : "Follow up"}
                          >
                            <Reply className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onForward(msg);
                            }}
                            className="p-1 rounded-full text-slate-400 hover:text-slate-100 hover:bg-[#3A3B3C] cursor-pointer"
                            title="Forward"
                            aria-label="Forward"
                          >
                            <Forward className="w-3.5 h-3.5" />
                          </button>
                        </>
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
                      {decodeHtmlEntities(msg.snippet)}
                    </p>
                  )}
                </div>
              </div>

              {isExpanded && (() => {
                const decodedBody = decodeHtmlEntities(msg.bodyText);
                const { mainText, quotedText } = splitQuotedEmailBody(decodedBody);
                const isQuoteOpen = Boolean(expandedQuotes[msg.key]);
                const richAttachments = msg.attachments ?? [];
                const imageAttachments = richAttachments.filter((a) =>
                  a.mimeType.toLowerCase().startsWith("image/")
                );

                return (
                  <div className="sm:pl-[38px] pt-2 space-y-2">
                    <div className="text-[12.5px] text-slate-200 whitespace-pre-line leading-[1.65] break-words">
                      {mainText}
                    </div>

                    {quotedText && (
                      <div className="space-y-1.5" data-annotation-ignore="true">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedQuotes((prev) => ({
                              ...prev,
                              [msg.key]: !prev[msg.key],
                            }))
                          }
                          title={isQuoteOpen ? "Hide quoted text" : "Show trimmed quoted text"}
                          aria-label={isQuoteOpen ? "Hide quoted text" : "Show quoted text"}
                          className="inline-flex items-center px-2 py-0.5 rounded bg-[#252728] hover:bg-[#3A3B3C] border border-[#3A3B3C] text-slate-400 hover:text-slate-100 transition-colors cursor-pointer"
                        >
                          <MoreHorizontal className="w-3.5 h-3.5" />
                        </button>
                        {isQuoteOpen && (
                          <div className="pl-3 border-l-2 border-[#3A3B3C] text-[12px] text-slate-400 whitespace-pre-line leading-[1.55] break-words">
                            {quotedText}
                          </div>
                        )}
                      </div>
                    )}

                    {richAttachments.length > 0 ? (
                      <div
                        className="flex flex-wrap gap-1.5 pt-1"
                        data-annotation-ignore="true"
                      >
                        {richAttachments.map((att) => {
                          const isImg = att.mimeType.toLowerCase().startsWith("image/");
                          const isPdf = att.mimeType.toLowerCase() === "application/pdf";
                          const sizeText = formatAttachmentBytes(att.sizeBytes);
                          if (isImg) {
                            const imgIdx = imageAttachments.findIndex(
                              (i) => i.attachmentId === att.attachmentId
                            );
                            return (
                              <button
                                key={att.attachmentId}
                                type="button"
                                onClick={() =>
                                  setLightboxState({
                                    items: imageAttachments.map((i) => ({
                                      url: buildAttachmentUrl(msg, i, true),
                                      name: i.fileName,
                                    })),
                                    index: Math.max(0, imgIdx),
                                  })
                                }
                                title={`Preview ${att.fileName}`}
                                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#252728] hover:bg-[#3A3B3C] border border-[#4E4F50] text-[11px] text-slate-200 hover:text-white transition-colors cursor-pointer max-w-full"
                              >
                                <ImageIcon className="w-3 h-3 text-[#8AB4F8] shrink-0" />
                                <span className="truncate max-w-[180px]">{att.fileName}</span>
                                {sizeText && (
                                  <span className="text-[10px] text-slate-500 shrink-0">
                                    {sizeText}
                                  </span>
                                )}
                              </button>
                            );
                          }
                          return (
                            <a
                              key={att.attachmentId}
                              href={buildAttachmentUrl(msg, att, isPdf)}
                              target={isPdf ? "_blank" : undefined}
                              rel={isPdf ? "noopener noreferrer" : undefined}
                              download={isPdf ? undefined : att.fileName}
                              title={isPdf ? `Open ${att.fileName}` : `Download ${att.fileName}`}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#252728] hover:bg-[#3A3B3C] border border-[#4E4F50] text-[11px] text-slate-200 hover:text-[#C7F33C] transition-colors cursor-pointer max-w-full"
                            >
                              <Download className="w-3 h-3 text-slate-400 shrink-0" />
                              <span className="truncate max-w-[180px]">{att.fileName}</span>
                              {sizeText && (
                                <span className="text-[10px] text-slate-500 shrink-0">
                                  {sizeText}
                                </span>
                              )}
                            </a>
                          );
                        })}
                      </div>
                    ) : msg.attachmentNames && msg.attachmentNames.length > 0 ? (
                      <div className="flex flex-wrap gap-1.5 pt-0.5">
                        {msg.attachmentNames.map((fileName) => (
                          <span
                            key={fileName}
                            className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border border-[#4E4F50] text-[11px] text-slate-300 max-w-full"
                          >
                            <Paperclip className="w-3 h-3 text-slate-400 shrink-0" />
                            <span className="truncate">{fileName}</span>
                          </span>
                        ))}
                      </div>
                    ) : null}
                  </div>
                );
              })()}
            </article>
          );
        })}
      </div>

      {/* Gmail-Native 3 Action Pills beneath Thread (Reply / Reply all / Forward) */}
      {!isComposerOpen && messages.length > 0 && (
        <div className="sm:pl-[38px] pt-1.5 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onReply()}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full border border-[#4E4F50] hover:bg-[#3A3B3C] text-xs font-medium text-slate-200 transition-colors cursor-pointer"
          >
            <Reply className="w-3.5 h-3.5" />
            <span>{isAwaitingCustomerReply ? "Follow up" : "Reply"}</span>
          </button>

          {canReplyAll && (
            <button
              type="button"
              onClick={() => onReplyAll()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full border border-[#4E4F50] hover:bg-[#3A3B3C] text-xs font-medium text-slate-200 transition-colors cursor-pointer"
            >
              <ReplyAll className="w-3.5 h-3.5" />
              <span>Reply all</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => onForward()}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full border border-[#4E4F50] hover:bg-[#3A3B3C] text-xs font-medium text-slate-200 transition-colors cursor-pointer"
          >
            <Forward className="w-3.5 h-3.5" />
            <span>Forward</span>
          </button>
        </div>
      )}

      {lightboxState && (
        <LightboxShell
          isOpen
          items={lightboxState.items}
          currentIndex={lightboxState.index}
          onIndexChange={(idx) =>
            setLightboxState((prev) => (prev ? { ...prev, index: idx } : null))
          }
          onClose={() => setLightboxState(null)}
        />
      )}
    </div>
  );
});
