"use client";

import React, { useState } from "react";
import {
  ArrowLeft,
  Forward,
  MoreHorizontal,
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
import { splitQuotedEmailBody } from "@/lib/gmail/gmail-mime-core";
import { extractGoogleDriveLinksFromEmailBody } from "@/lib/gmail/gmail-rich-body-core";
import {
  GmailReaderLangToggle,
  shouldShowReaderTranslateToggle,
  useGmailThreadTranslations,
} from "./GmailMessageTranslateToggle";
import { GmailMessageDetailsPopover } from "./GmailMessageDetailsPopover";
import { GmailMessageMediaBlocks } from "./GmailMessageMediaBlocks";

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
  const {
    activeLangByKey,
    translatedByKey,
    loadingByKey,
    errorByKey,
    selectLanguage,
  } = useGmailThreadTranslations();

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

      {/* Unified Chronological Thread Stack (Gmail-standard aligned column — zero mismatched indentation) */}
      <div className="rounded-2xl border border-[#3A3B3C] bg-[#222426]/60 divide-y divide-[#3A3B3C]/70">
        {messages.map((msg, idx) => {
          const isFirst = idx === 0;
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
          const decodedBody = isExpanded ? decodeHtmlEntities(msg.bodyText) : "";
          const { mainText, quotedText } = isExpanded
            ? splitQuotedEmailBody(decodedBody)
            : { mainText: "", quotedText: "" };
          const { cleanedText, driveFiles } = isExpanded
            ? extractGoogleDriveLinksFromEmailBody(mainText)
            : { cleanedText: "", driveFiles: [] };
          const canTranslate = isExpanded && shouldShowReaderTranslateToggle(cleanedText);
          const activeLang = activeLangByKey[msg.key] ?? "EN";
          const cachedTh = translatedByKey[msg.key];
          const isTranslatingMsg = Boolean(loadingByKey[msg.key]);
          const translateErr = errorByKey[msg.key];

          return (
            <article
              key={msg.key}
              className={`px-3 py-2.5 transition-colors ${
                isFirst ? "rounded-t-2xl" : ""
              } ${isLatest ? "rounded-b-2xl" : ""} ${
                isExpanded
                  ? "bg-[#2A2C2E]/80"
                  : "hover:bg-white/[0.03]"
              }`}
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

                    <div className="flex items-center gap-1 shrink-0">
                      {canTranslate && (
                        <GmailReaderLangToggle
                          activeLang={activeLang}
                          hasTranslation={Boolean(cachedTh)}
                          isLoading={isTranslatingMsg}
                          onSelect={(lang) =>
                            void selectLanguage({
                              msgKey: msg.key,
                              messageId: msg.id,
                              mainText: cleanedText,
                              lang,
                            })
                          }
                        />
                      )}
                      <span className="text-[11px] text-slate-400 tabular-nums">
                        {formatGmailCompactDate(msg.date)}
                      </span>
                    </div>
                  </div>

                  {isExpanded ? (
                    <GmailMessageDetailsPopover
                      from={msg.from}
                      to={msg.to}
                      cc={msg.cc}
                      date={msg.date}
                      subject={decodedSubject}
                      mailboxEmail={msg.mailboxEmail}
                      displayTo={displayTo}
                    />
                  ) : (
                    <p className="text-[11.5px] text-slate-400 truncate mt-0.5">
                      {decodeHtmlEntities(msg.snippet)}
                    </p>
                  )}
                </div>
              </div>

              {isExpanded && (() => {
                const isQuoteOpen = Boolean(expandedQuotes[msg.key]);
                const visibleBodyText =
                  activeLang === "TH" && cachedTh?.translatedText
                    ? cachedTh.translatedText
                    : cleanedText;

                return (
                  <div className="sm:pl-[38px] pt-2 space-y-2">
                    {translateErr && (
                      <div className="text-[11px] text-rose-400">{translateErr}</div>
                    )}
                    {visibleBodyText && (
                      <div className="text-[12.5px] text-slate-200 whitespace-pre-line leading-[1.65] break-words">
                        {visibleBodyText}
                      </div>
                    )}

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

                    <GmailMessageMediaBlocks
                      msg={msg}
                      driveFiles={driveFiles}
                      buildAttachmentUrl={buildAttachmentUrl}
                      onOpenLightbox={(items, index) => setLightboxState({ items, index })}
                    />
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
