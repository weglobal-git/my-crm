"use client";

import React, { useMemo, useRef, useState } from "react";
import useSWR from "swr";
import {
  Loader2,
  Mail,
  RefreshCw,
  Reply,
  ReplyAll,
  Sparkles,
  SquarePen,
} from "lucide-react";
import {
  extractEmailAddress,
  fetchGmailHistoryClient,
  gmailHistoryKey,
  type AiReplySuggestionDto,
  type GmailConnectionStatusDto,
  type GmailHistoryMessageDto,
  type GmailHistoryResponseDto,
  type TrackingCardDto,
} from "@/lib/plan/core/tracking-types";
import {
  groupMessagesByThread,
  parseEmailAddressList,
  resolveReplyDraftContext,
} from "@/lib/plan/core/gmail-helpers";
import type { ExportImporterItem } from "@/lib/plan/plan-snapshot";
import { TrackingGmailAiCoachCard } from "@/components/plan/tracking/TrackingGmailAiCoachCard";
import { TrackingGmailReplyCard } from "@/components/plan/tracking/TrackingGmailReplyCard";

interface TrackingGmailHistoryTabProps {
  card: TrackingCardDto;
  importerDetail: ExportImporterItem | null;
  gmailStatus: GmailConnectionStatusDto;
  onSendGmailPitch: (payload: {
    to: string;
    cc?: string | null;
    subject: string;
    body: string;
    followUpDays: number;
    threadId?: string | null;
    inReplyTo?: string | null;
    references?: string | null;
    quotedText?: string | null;
  }) => Promise<void>;
}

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

/**
 * Modern Gmail-inspired Thread View + Gemini-style on-demand AI Reply Coach.
 * Multi-thread safe, supports Reply-To / Cc / Reply All, Outlook References chain,
 * smart Follow-up vs Reply labels, and automated noise filtering.
 */
export const TrackingGmailHistoryTab = React.memo(function TrackingGmailHistoryTab({
  card,
  importerDetail,
  gmailStatus,
  onSendGmailPitch,
}: TrackingGmailHistoryTabProps) {
  const {
    data: history,
    isLoading,
    isValidating,
    mutate: refreshHistory,
  } = useSWR<GmailHistoryResponseDto>(
    gmailStatus.connected ? gmailHistoryKey(card.id) : null,
    fetchGmailHistoryClient,
    {
      revalidateOnFocus: false,
      dedupingInterval: 15_000,
    }
  );

  const allMessages = useMemo(() => history?.messages ?? [], [history?.messages]);
  const threadGroups = useMemo(
    () => groupMessagesByThread(allMessages),
    [allMessages]
  );

  const [selectedThreadKey, setSelectedThreadKey] = useState<string | null>(null);
  const activeThread = useMemo(() => {
    if (threadGroups.length === 0) return null;
    if (selectedThreadKey) {
      const found = threadGroups.find((g) => g.threadKey === selectedThreadKey);
      if (found) return found;
    }
    return threadGroups[0];
  }, [threadGroups, selectedThreadKey]);

  const messages = useMemo(
    () => activeThread?.messages ?? [],
    [activeThread]
  );
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const bottomAnchorRef = useRef<HTMLDivElement>(null);

  const myEmail = (
    history?.connectedEmail ||
    gmailStatus.emailAddress ||
    ""
  ).toLowerCase();

  // On-demand Gemini-style AI Coach state (0px when closed)
  const [isAiPanelOpen, setIsAiPanelOpen] = useState(false);
  const [userGuidance, setUserGuidance] = useState("");
  const [isSuggesting, setIsSuggesting] = useState(false);
  const [suggestError, setSuggestError] = useState<string | null>(null);
  const [suggestion, setSuggestion] = useState<AiReplySuggestionDto | null>(null);

  const knownEmails = useMemo(() => {
    const set = new Set<string>();
    const add = (raw?: string | null) => {
      for (const addr of parseEmailAddressList(raw)) {
        if (addr && addr !== myEmail) set.add(addr);
      }
    };
    add(card.email);
    for (const c of importerDetail?.contacts || []) add(c.email);
    for (const addr of history?.matchedAddresses || []) add(addr);
    return Array.from(set);
  }, [card.email, importerDetail?.contacts, history?.matchedAddresses, myEmail]);

  const aiPitchDraft = useMemo(() => {
    const analysis = importerDetail?.aiAnalysis;
    if (!analysis || typeof analysis !== "object") return null;
    const obj = analysis as {
      pitchMessage?: unknown;
      pitchEmailSubject?: unknown;
      emailPitch?: unknown;
      pitchDraft?: unknown;
    };
    const body =
      (typeof obj.pitchMessage === "string" && obj.pitchMessage.trim()) ||
      (typeof obj.emailPitch === "string" && obj.emailPitch.trim()) ||
      (typeof obj.pitchDraft === "string" && obj.pitchDraft.trim()) ||
      null;
    if (!body) return null;
    const subject =
      typeof obj.pitchEmailSubject === "string" && obj.pitchEmailSubject.trim()
        ? obj.pitchEmailSubject.trim()
        : null;
    return { subject, body };
  }, [importerDetail?.aiAnalysis]);

  // Inline Gmail Reply / Follow-up / Compose state
  const [isComposerOpen, setIsComposerOpen] = useState(false);
  const [isEditingSubject, setIsEditingSubject] = useState(false);
  const [showCc, setShowCc] = useState(false);
  const [replyTo, setReplyTo] = useState(knownEmails[0] || "");
  const [replyCc, setReplyCc] = useState("");
  const [replySubject, setReplySubject] = useState("");
  const [replyBody, setReplyBody] = useState("");
  const [replyThreadId, setReplyThreadId] = useState<string | null>(null);
  const [replyInReplyTo, setReplyInReplyTo] = useState<string | null>(null);
  const [replyReferences, setReplyReferences] = useState<string | null>(null);
  const [replyQuotedText, setReplyQuotedText] = useState("");
  const [includeQuotedContext, setIncludeQuotedContext] = useState(true);
  const [composerIsFollowUp, setComposerIsFollowUp] = useState(false);
  const [followUpDays, setFollowUpDays] = useState(5);
  const [isSending, setIsSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);

  const primaryReplyTarget =
    activeThread?.lastHumanMessage ?? activeThread?.lastMessage ?? null;
  const threadSubject = activeThread?.subject || "Gmail";

  // Context preview for bottom action pills (Reply vs Follow up, Reply All availability)
  const defaultReplyCtx = useMemo(
    () =>
      resolveReplyDraftContext({
        targetMsg: primaryReplyTarget,
        myEmail,
        fallbackEmail: knownEmails[0] || "",
        fallbackSubject:
          aiPitchDraft?.subject || `Carebeau from Thailand for ${card.companyName}`,
        replyAll: false,
      }),
    [primaryReplyTarget, myEmail, knownEmails, aiPitchDraft?.subject, card.companyName]
  );

  const isAwaitingCustomerReply = Boolean(
    primaryReplyTarget && primaryReplyTarget.direction === "SENT"
  );

  const scrollToBottom = () => {
    requestAnimationFrame(() => {
      bottomAnchorRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
    });
  };

  const openInlineComposer = (opts?: {
    mode?: "reply" | "replyAll" | "new";
    targetMsg?: GmailHistoryMessageDto | null;
    subject?: string;
    body?: string;
  }) => {
    const isNew = opts?.mode === "new" || !primaryReplyTarget;
    const refMsg = isNew ? null : opts?.targetMsg ?? primaryReplyTarget;
    const resolved = resolveReplyDraftContext({
      targetMsg: refMsg,
      myEmail,
      fallbackEmail: knownEmails[0] || "",
      fallbackSubject:
        aiPitchDraft?.subject || `Carebeau from Thailand for ${card.companyName}`,
      replyAll: opts?.mode === "replyAll",
    });

    setReplyTo(resolved.to);
    setReplyCc(resolved.cc);
    setShowCc(Boolean(resolved.cc));
    setReplySubject(opts?.subject || resolved.subject);
    if (opts?.body !== undefined) {
      setReplyBody(opts.body);
    }
    setReplyThreadId(resolved.threadId);
    setReplyInReplyTo(resolved.inReplyTo);
    setReplyReferences(resolved.references);
    setReplyQuotedText(resolved.quotedText);
    setIncludeQuotedContext(Boolean(resolved.quotedText));
    setComposerIsFollowUp(resolved.isFollowUp);
    setIsEditingSubject(isNew);
    setSendError(null);
    setIsComposerOpen(true);
    scrollToBottom();
  };

  const handleSuggestReply = async () => {
    if (isSuggesting) return;
    setIsAiPanelOpen(true);
    setIsSuggesting(true);
    setSuggestError(null);
    scrollToBottom();
    try {
      const res = await fetch("/api/plan/gmail/suggest-reply", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          entityId: card.id,
          messages,
          userGuidance: userGuidance.trim() || undefined,
        }),
      });
      const data = (await res.json()) as {
        suggestion?: AiReplySuggestionDto;
        error?: string;
      };
      if (!res.ok || !data.suggestion) {
        throw new Error(data.error || "Unable to generate AI reply suggestion");
      }
      setSuggestion(data.suggestion);
      scrollToBottom();
    } catch (err) {
      setSuggestError(err instanceof Error ? err.message : "AI suggestion failed");
    } finally {
      setIsSuggesting(false);
    }
  };

  const handleSendSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!replyTo.trim() || !replySubject.trim() || !replyBody.trim() || isSending) {
      return;
    }

    const validRecipients = parseEmailAddressList(replyTo).filter(
      (addr) => addr !== myEmail
    );
    if (validRecipients.length === 0) {
      setSendError(
        myEmail
          ? `Cannot send to your own connected Gmail address (${myEmail}). Enter a customer email.`
          : "Please enter a valid recipient email address."
      );
      return;
    }

    setIsSending(true);
    setSendError(null);
    try {
      await onSendGmailPitch({
        to: validRecipients.join(", "),
        cc: replyCc.trim() || null,
        subject: replySubject.trim(),
        body: replyBody.trim(),
        followUpDays,
        threadId: replyThreadId,
        inReplyTo: replyInReplyTo,
        references: replyReferences,
        quotedText: includeQuotedContext ? replyQuotedText || null : null,
      });
      setReplyBody("");
      setIsComposerOpen(false);
      setIsAiPanelOpen(false);
      void refreshHistory();
    } catch (err) {
      setSendError(err instanceof Error ? err.message : "Failed to send email");
    } finally {
      setIsSending(false);
    }
  };

  if (!gmailStatus.connected) {
    return (
      <div className="flex-1 min-h-0 overflow-y-auto p-5 hide-scrollbar">
        <div className="rounded-2xl border border-[#3A3B3C] bg-[#1C1C1D] p-5 space-y-3 text-xs text-slate-300">
          <div className="flex items-center gap-2 font-semibold text-slate-100">
            <Mail className="w-4 h-4 text-[#C7F33C]" />
            <span>Connect Gmail</span>
          </div>
          <p className="text-slate-400 leading-relaxed">
            Connect your Export Gmail account to read full email threads with{" "}
            {card.companyName}, reply directly in-thread, and get AI reply coaching.
          </p>
          <a
            href="/api/plan/gmail/auth"
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#C7F33C] text-black font-bold text-[11px]"
          >
            <Mail className="w-3.5 h-3.5" />
            <span>Connect Gmail</span>
          </a>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col flex-1 min-h-0">
      {/* Single 44px Gmail Thread Subject Header */}
      <div className="flex items-center justify-between gap-2 px-4 py-2 border-b border-[#1C1C1D] bg-[#252728] shrink-0 min-h-[44px]">
        <div className="flex items-center gap-2 min-w-0">
          <h3
            className="text-[13px] font-medium text-slate-100 truncate"
            title={threadSubject}
          >
            {threadSubject}
          </h3>
          {messages.length > 0 && (
            <span className="px-1.5 py-0.5 rounded bg-[#3A3B3C] text-[10px] font-medium text-slate-300 tabular-nums shrink-0">
              {messages.length}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            disabled={isValidating}
            onClick={() => void refreshHistory()}
            className="p-1.5 rounded-full text-slate-400 hover:text-slate-100 hover:bg-[#3A3B3C] transition-colors cursor-pointer disabled:opacity-40"
            title={
              gmailStatus.emailAddress
                ? `Refresh (${gmailStatus.emailAddress})`
                : "Refresh thread"
            }
            aria-label="Refresh Gmail history"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isValidating ? "animate-spin" : ""}`} />
          </button>
          <button
            type="button"
            onClick={() => openInlineComposer({ mode: "new" })}
            className="p-1.5 rounded-full text-slate-400 hover:text-slate-100 hover:bg-[#3A3B3C] transition-colors cursor-pointer"
            title="Compose new email"
            aria-label="Compose new email"
          >
            <SquarePen className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => {
              if (isAiPanelOpen) {
                setIsAiPanelOpen(false);
              } else if (suggestion) {
                setIsAiPanelOpen(true);
                scrollToBottom();
              } else {
                void handleSuggestReply();
              }
            }}
            className={`p-1.5 rounded-full transition-colors cursor-pointer ${
              isAiPanelOpen
                ? "bg-[#C7F33C]/20 text-[#C7F33C]"
                : "text-slate-400 hover:text-[#C7F33C] hover:bg-[#3A3B3C]"
            }`}
            title="AI Reply Coach"
            aria-label="AI Reply Coach"
          >
            <Sparkles className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Compact Multi-Thread Switcher (only shown if company has 2+ distinct threads) */}
      {threadGroups.length > 1 && (
        <div className="flex items-center gap-1.5 px-4 py-1.5 border-b border-[#1C1C1D] bg-[#202223] overflow-x-auto hide-scrollbar shrink-0">
          {threadGroups.map((group) => {
            const isActive = group.threadKey === activeThread?.threadKey;
            return (
              <button
                key={group.threadKey}
                type="button"
                onClick={() => {
                  setSelectedThreadKey(group.threadKey);
                  setIsComposerOpen(false);
                  setSuggestion(null);
                }}
                className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-medium shrink-0 max-w-[210px] cursor-pointer transition-colors ${
                  isActive
                    ? "bg-[#3A3B3C] text-[#C7F33C]"
                    : "text-slate-400 hover:text-slate-200 hover:bg-[#2A2C2D]"
                }`}
                title={group.subject}
              >
                <span className="truncate">{group.subject}</span>
                <span className="text-[10px] opacity-70 tabular-nums shrink-0">
                  {group.messages.length}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {/* Scrollable Gmail Thread Body */}
      <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-4 py-3 space-y-3 hide-scrollbar">
        {isLoading && messages.length === 0 ? (
          <div className="space-y-4 pt-2">
            {[1, 2].map((i) => (
              <div key={i} className="flex gap-3 animate-pulse">
                <div className="w-8 h-8 rounded-full bg-[#3A3B3C] shrink-0" />
                <div className="flex-1 space-y-2">
                  <div className="h-3 w-40 rounded bg-[#3A3B3C]" />
                  <div className="h-16 w-full rounded-xl bg-[#3A3B3C]/70" />
                </div>
              </div>
            ))}
          </div>
        ) : messages.length === 0 ? (
          <div className="py-10 text-center space-y-3">
            <div className="w-10 h-10 rounded-full bg-[#3A3B3C] mx-auto flex items-center justify-center text-slate-400">
              <Mail className="w-4 h-4" />
            </div>
            <div className="space-y-1">
              <p className="text-xs font-medium text-slate-200">
                No email history with {card.companyName} yet
              </p>
              <p className="text-[11px] text-slate-500">
                Checked {history?.connectedEmail || gmailStatus.emailAddress}
                {history?.matchedDomain ? ` for @${history.matchedDomain}` : ""}
              </p>
            </div>
            <div className="flex items-center justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={() =>
                  openInlineComposer({
                    mode: "new",
                    subject: aiPitchDraft?.subject || undefined,
                    body: aiPitchDraft?.body || "",
                  })
                }
                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-[#C7F33C] text-black text-xs font-semibold hover:bg-[#b5dc35] cursor-pointer"
              >
                <SquarePen className="w-3.5 h-3.5" />
                <span>Compose Email</span>
              </button>
              <button
                type="button"
                onClick={() => void handleSuggestReply()}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full border border-[#4E4F50] text-slate-200 hover:bg-[#3A3B3C] text-xs font-medium cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5 text-[#C7F33C]" />
                <span>Help me write</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="divide-y divide-[#3A3B3C]/50">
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
                <article key={msg.id} className="py-3 first:pt-1">
                  {/* Gmail Message Header Row */}
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() =>
                      setExpandedIds((prev) => ({
                        ...prev,
                        [msg.id]: !isExpanded,
                      }))
                    }
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        setExpandedIds((prev) => ({
                          ...prev,
                          [msg.id]: !isExpanded,
                        }));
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
                                openInlineComposer({ mode: "reply", targetMsg: msg });
                              }}
                              className="p-1 rounded-full text-slate-400 hover:text-slate-100 hover:bg-[#3A3B3C] cursor-pointer"
                              title={isInbound ? "Reply" : "Follow up in thread"}
                              aria-label={isInbound ? "Reply to email" : "Follow up in thread"}
                            >
                              <Reply className="w-3.5 h-3.5" />
                            </button>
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
        )}

        {/* Gmail Bottom-of-Thread Action Pills (Dynamic: Follow up vs Reply / Reply all) */}
        {messages.length > 0 && !isComposerOpen && (
          <div className="sm:pl-[42px] pt-1 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => openInlineComposer({ mode: "reply" })}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full border border-[#4E4F50] hover:bg-[#3A3B3C] text-xs font-medium text-slate-200 transition-colors cursor-pointer"
              title={
                isAwaitingCustomerReply
                  ? `Follow up to ${defaultReplyCtx.to} in this thread`
                  : `Reply to ${defaultReplyCtx.to}`
              }
            >
              <Reply className="w-3.5 h-3.5" />
              <span>{isAwaitingCustomerReply ? "Follow up" : "Reply"}</span>
            </button>

            {defaultReplyCtx.canReplyAll && (
              <button
                type="button"
                onClick={() => openInlineComposer({ mode: "replyAll" })}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full border border-[#4E4F50] hover:bg-[#3A3B3C] text-xs font-medium text-slate-200 transition-colors cursor-pointer"
                title="Reply including all Cc recipients"
              >
                <ReplyAll className="w-3.5 h-3.5" />
                <span>Reply all</span>
              </button>
            )}

            <button
              type="button"
              disabled={isSuggesting}
              onClick={() => void handleSuggestReply()}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-[#C7F33C]/12 hover:bg-[#C7F33C]/20 text-xs font-medium text-[#C7F33C] transition-colors cursor-pointer disabled:opacity-50"
            >
              {isSuggesting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" />
              )}
              <span>
                {isSuggesting
                  ? "Thinking..."
                  : isAwaitingCustomerReply
                    ? "Help me follow up"
                    : "Help me reply"}
              </span>
            </button>
          </div>
        )}

        {/* On-Demand Gemini-in-Gmail AI Reply Coach */}
        {isAiPanelOpen && (
          <TrackingGmailAiCoachCard
            userGuidance={userGuidance}
            onUserGuidanceChange={setUserGuidance}
            isSuggesting={isSuggesting}
            suggestError={suggestError}
            suggestion={suggestion}
            onGenerate={() => void handleSuggestReply()}
            onClose={() => setIsAiPanelOpen(false)}
            onInsertReply={(subject, bodyEn) =>
              openInlineComposer({
                mode: defaultReplyCtx.canReplyAll ? "replyAll" : primaryReplyTarget ? "reply" : "new",
                subject,
                body: bodyEn,
              })
            }
          />
        )}

        {/* Native Gmail Inline Reply / Follow-up / Compose Card */}
        {isComposerOpen && (
          <TrackingGmailReplyCard
            replyTo={replyTo}
            onReplyToChange={setReplyTo}
            replyCc={replyCc}
            onReplyCcChange={setReplyCc}
            showCc={showCc}
            onEnableCc={() => setShowCc(true)}
            replySubject={replySubject}
            onReplySubjectChange={setReplySubject}
            replyBody={replyBody}
            onReplyBodyChange={setReplyBody}
            isEditingSubject={isEditingSubject}
            onEnableSubjectEdit={() => setIsEditingSubject(true)}
            isFollowUp={composerIsFollowUp}
            hasQuotedContext={Boolean(replyQuotedText)}
            includeQuotedContext={includeQuotedContext}
            onToggleQuotedContext={() => setIncludeQuotedContext((v) => !v)}
            knownEmails={knownEmails}
            followUpDays={followUpDays}
            onFollowUpDaysChange={setFollowUpDays}
            isSending={isSending}
            isSuggesting={isSuggesting}
            sendError={sendError}
            canInsertPitch={Boolean(!replyThreadId && aiPitchDraft)}
            onInsertPitch={() => {
              if (!aiPitchDraft) return;
              if (aiPitchDraft.subject) setReplySubject(aiPitchDraft.subject);
              setReplyBody(aiPitchDraft.body);
            }}
            onAskAi={() => void handleSuggestReply()}
            onDiscard={() => {
              setIsComposerOpen(false);
              setSendError(null);
            }}
            onSubmit={handleSendSubmit}
          />
        )}

        <div ref={bottomAnchorRef} />
      </div>
    </div>
  );
});
