"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import useSWR from "swr";
import { AlertTriangle, Eye, RefreshCw, SquarePen } from "lucide-react";
import {
  fetchGmailHistoryClient,
  gmailHistoryKey,
  type AiReplySuggestionDto,
  type GmailConnectionStatusDto,
  type GmailHistoryMessageDto,
  type GmailHistoryResponseDto,
  type TrackingCardDto,
  type TrackingGoal,
} from "@/lib/plan/core/tracking-types";
import type { TrackingAiOverviewDto } from "@/lib/plan/core/tracking-ai-overview";
import {
  groupMessagesByThread,
  parseEmailAddressList,
  resolveReplyDraftContext,
} from "@/lib/plan/core/gmail-helpers";
import {
  buildForwardSubject,
  formatForwardedMessageBlock,
  shortMailboxTag,
  type UnifiedGmailComposeMode,
  type UnifiedGmailMessageItem,
  type UnifiedGmailThreadItem,
} from "@/lib/gmail/unified-gmail-core";
import type { ExportImporterItem } from "@/lib/plan/plan-snapshot";
import { ScrollableOverviewViewport } from "@/components/ui/ScrollableOverviewViewport";
import { TrackingAiOverviewCard } from "@/components/plan/tracking/TrackingAiOverviewCard";
import type { TrackingAdvisorLaunchPayload } from "@/components/plan/tracking/TrackingAiAdvisorDrawer";
import {
  TrackingGmailDisconnectedState,
  TrackingGmailEmptyState,
} from "@/components/plan/tracking/TrackingGmailThreadMessages";
import {
  UnifiedGmailThreadDetail,
  UnifiedGmailThreadList,
} from "@/components/ui/gmail/UnifiedGmailThreadView";
import {
  UnifiedGmailComposer,
  type UnifiedGmailComposeExtras,
} from "@/components/ui/gmail/UnifiedGmailComposer";
import type { GmailOutgoingAttachment } from "@/lib/gmail/gmail-mime-core";

interface TrackingGmailHistoryTabProps {
  card: TrackingCardDto;
  importerDetail: ExportImporterItem | null;
  gmailStatus: GmailConnectionStatusDto;
  advisorTurnCount?: number;
  pendingComposerDraft?: {
    id: number;
    to?: string;
    subject: string;
    body: string;
  } | null;
  onConsumeComposerDraft?: () => void;
  onOpenAdvisor?: (req: TrackingAdvisorLaunchPayload) => void;
  onOverviewLoaded?: (overview: TrackingAiOverviewDto | null) => void;
  onChangeGoal?: (nextGoal: TrackingGoal) => Promise<void>;
  onSendGmailPitch: (payload: {
    to: string;
    cc?: string | null;
    bcc?: string | null;
    subject: string;
    body: string;
    signatureHtml?: string | null;
    signatureText?: string | null;
    attachments?: GmailOutgoingAttachment[] | null;
    senderMode?: "team" | "personal" | null;
    followUpDays: number;
    threadId?: string | null;
    threadOwnerEmail?: string | null;
    inReplyTo?: string | null;
    references?: string | null;
    quotedText?: string | null;
    enableOpenTracking?: boolean;
    isColdOutreach?: boolean;
  }) => Promise<void>;
}

function toUnifiedMessage(msg: GmailHistoryMessageDto): UnifiedGmailMessageItem {
  return {
    id: msg.id,
    key: msg.mailboxEmail ? `${msg.mailboxEmail}:${msg.id}` : msg.id,
    direction: msg.direction,
    from: msg.from,
    to: msg.to,
    cc: msg.cc ?? null,
    subject: msg.subject,
    date: msg.date,
    snippet: msg.snippet,
    bodyText: msg.bodyText,
    isAutomatedNoise: Boolean(msg.isAutomatedNoise),
    attachmentNames: msg.attachmentNames,
    attachments: msg.attachments,
    mailboxSlot: "primary",
    mailboxEmail: msg.mailboxEmail ?? null,
    mailboxTag: msg.mailboxEmail ? shortMailboxTag(msg.mailboxEmail) : "Me",
  };
}

/**
 * Unified High-Vertical-Space Gmail Thread View for /radar matching /pipeline 100%:
 * - Shared UnifiedGmailThreadList / UnifiedGmailThreadDetail / UnifiedGmailComposer
 * - Auto-collapsing AI Overview when opening a thread or composer
 * - Reply / Reply all / Forward + inline Gmail "Describe your message" AI bar + Save Draft
 */
export const TrackingGmailHistoryTab = React.memo(function TrackingGmailHistoryTab({
  card,
  importerDetail,
  gmailStatus,
  advisorTurnCount = 0,
  pendingComposerDraft = null,
  onConsumeComposerDraft,
  onOpenAdvisor,
  onOverviewLoaded,
  onChangeGoal,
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
      revalidateOnReconnect: false,
      dedupingInterval: 180_000,
    }
  );

  const [inboxViewingThread, setInboxViewingThread] = useState(false);
  const [overviewCollapseSignal, setOverviewCollapseSignal] = useState(0);

  const allMessages = useMemo(() => history?.messages ?? [], [history?.messages]);
  const threadGroups = useMemo(
    () => groupMessagesByThread(allMessages),
    [allMessages]
  );

  const unifiedThreads: UnifiedGmailThreadItem[] = useMemo(
    () =>
      threadGroups.map((g) => ({
        threadKey: g.threadKey,
        subject: g.subject,
        messages: g.messages.map(toUnifiedMessage),
        lastMessage: toUnifiedMessage(g.lastMessage),
      })),
    [threadGroups]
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

  const activeUnifiedThread = useMemo(() => {
    if (!activeThread) return null;
    return unifiedThreads.find((t) => t.threadKey === activeThread.threadKey) ?? null;
  }, [activeThread, unifiedThreads]);

  const messages = useMemo(() => activeThread?.messages ?? [], [activeThread]);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const bottomAnchorRef = useRef<HTMLDivElement>(null);

  const myEmail = (
    history?.connectedEmail ||
    gmailStatus.emailAddress ||
    ""
  ).toLowerCase();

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

  const [isComposerOpen, setIsComposerOpen] = useState(false);
  const [composerMode, setComposerMode] = useState<UnifiedGmailComposeMode>("reply");
  const [composerTargetMsg, setComposerTargetMsg] = useState<GmailHistoryMessageDto | null>(null);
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

  const findRadarMessageById = (
    item?: UnifiedGmailMessageItem
  ): GmailHistoryMessageDto | null => {
    if (!item) return null;
    return messages.find((m) => m.id === item.id) ?? null;
  };

  const openInlineComposer = (opts?: {
    mode?: UnifiedGmailComposeMode;
    targetMsg?: GmailHistoryMessageDto | null;
    to?: string;
    subject?: string;
    body?: string;
    preserveBody?: boolean;
  }) => {
    const requestedMode = opts?.mode ?? "reply";
    const isNew = requestedMode === "new" || !primaryReplyTarget;
    const isForward = requestedMode === "forward" && !isNew;
    const refMsg = isNew ? null : opts?.targetMsg ?? primaryReplyTarget;
      const resolved = resolveReplyDraftContext({
      targetMsg: isForward ? null : refMsg,
      myEmail,
      fallbackEmail: isForward ? "" : knownEmails[0] || "",
      fallbackSubject:
        isForward && refMsg
          ? buildForwardSubject(refMsg.subject)
          : aiPitchDraft?.subject || `Carebeau x ${card.companyName}`,
      replyAll: requestedMode === "replyAll",
    });

    setComposerMode(isNew ? "new" : requestedMode);
    setComposerTargetMsg(isForward ? null : refMsg);
    setReplyTo(opts?.to ?? (isForward ? "" : resolved.to));
    setReplyCc(isForward ? "" : resolved.cc);
    setShowCc(!isForward && Boolean(resolved.cc));
    setReplySubject(
      opts?.subject ||
        (isForward && refMsg ? buildForwardSubject(refMsg.subject) : resolved.subject)
    );
    if (opts?.body !== undefined) {
      setReplyBody(opts.body);
    } else if (!opts?.preserveBody) {
      setReplyBody("");
    }
    setReplyThreadId(isForward ? null : resolved.threadId);
    setReplyInReplyTo(isForward ? null : resolved.inReplyTo);
    setReplyReferences(isForward ? null : resolved.references);
    const quoted =
      isForward && refMsg
        ? formatForwardedMessageBlock(refMsg)
        : resolved.quotedText;
    setReplyQuotedText(quoted);
    setIncludeQuotedContext(Boolean(quoted));
    setComposerIsFollowUp(!isForward && resolved.isFollowUp);
    setIsEditingSubject(isNew || isForward);
    setSendError(null);
    setIsComposerOpen(true);
    setInboxViewingThread(true);
    setOverviewCollapseSignal((n) => n + 1);
    scrollToBottom();
  };

  const consumedDraftIdRef = useRef<number>(0);
  useEffect(() => {
    if (!pendingComposerDraft || pendingComposerDraft.id === consumedDraftIdRef.current) {
      return;
    }
    consumedDraftIdRef.current = pendingComposerDraft.id;
    const draft = pendingComposerDraft;
    queueMicrotask(() => {
      openInlineComposer({
        mode: defaultReplyCtx.canReplyAll
          ? "replyAll"
          : primaryReplyTarget
            ? "reply"
            : "new",
        to: draft.to,
        subject: draft.subject,
        body: draft.body,
      });
      onConsumeComposerDraft?.();
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingComposerDraft]);

  const buildEmailContext = () => {
    const replyAllCtx = resolveReplyDraftContext({
      targetMsg: primaryReplyTarget,
      myEmail,
      fallbackEmail: knownEmails[0] || "",
      fallbackSubject:
        aiPitchDraft?.subject || `Carebeau from Thailand for ${card.companyName}`,
      replyAll: true,
    });
    return {
      to: replyAllCtx.to,
      cc: replyAllCtx.cc || null,
      subject: replyAllCtx.subject,
      threadId: replyAllCtx.threadId,
      inReplyTo: replyAllCtx.inReplyTo,
      references: replyAllCtx.references,
      quotedText: replyAllCtx.quotedText || null,
      followUpDays,
    };
  };

  const launchAiModeWithContext = (req: TrackingAdvisorLaunchPayload) => {
    onOpenAdvisor?.({
      ...req,
      scope: "gmail",
      threadMessages: messages,
      emailContext: req.emailContext ?? buildEmailContext(),
    });
  };

  const handleSendSubmit = async (
    e: React.FormEvent,
    extras?: UnifiedGmailComposeExtras
  ) => {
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
        bcc: extras?.bcc || null,
        subject: replySubject.trim(),
        body: replyBody.trim(),
        signatureHtml: extras?.signatureHtml ?? null,
        signatureText: extras?.signatureText ?? null,
        attachments: extras?.attachments ?? null,
        senderMode: extras?.senderMode ?? null,
        followUpDays,
        threadId: composerMode === "forward" ? null : replyThreadId,
        threadOwnerEmail: composerTargetMsg?.mailboxEmail ?? null,
        inReplyTo: composerMode === "forward" ? null : replyInReplyTo,
        references: composerMode === "forward" ? null : replyReferences,
        quotedText: includeQuotedContext ? replyQuotedText || null : null,
        isColdOutreach: composerMode === "new" || !replyThreadId,
      });
      setReplyBody("");
      setIsComposerOpen(false);
      void refreshHistory();
    } catch (err) {
      setSendError(err instanceof Error ? err.message : "Failed to send email");
    } finally {
      setIsSending(false);
    }
  };

  const handleSaveDraft = async (
    extras?: UnifiedGmailComposeExtras
  ): Promise<{ saved: boolean; note?: string }> => {
    const res = await fetch("/api/plan/gmail/draft", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        to: replyTo.trim(),
        cc: replyCc.trim() || null,
        bcc: extras?.bcc || null,
        subject: replySubject.trim() || `Carebeau from Thailand for ${card.companyName}`,
        body: replyBody.trim(),
        signatureHtml: extras?.signatureHtml ?? null,
        signatureText: extras?.signatureText ?? null,
        attachments: extras?.attachments ?? null,
        senderMode: extras?.senderMode ?? null,
        threadId: composerMode === "forward" ? null : replyThreadId,
        threadOwnerEmail: composerTargetMsg?.mailboxEmail ?? null,
        inReplyTo: composerMode === "forward" ? null : replyInReplyTo,
        references: composerMode === "forward" ? null : replyReferences,
        quotedText: includeQuotedContext ? replyQuotedText || null : null,
      }),
    });
    const json = (await res.json()) as {
      success?: boolean;
      error?: string;
      draft?: { savedToGmail: boolean; warning?: string };
    };
    if (!res.ok || !json.draft) {
      return { saved: false, note: json.error || "Could not save draft" };
    }
    if (!json.draft.savedToGmail) {
      return { saved: false, note: json.draft.warning || "Reconnect Gmail to enable Drafts" };
    }
    return { saved: true, note: "Saved to Gmail Drafts" };
  };

  if (!gmailStatus.connected) {
    return (
      <TrackingGmailDisconnectedState
        entityId={card.id}
        companyName={card.companyName}
      />
    );
  }

  const showInboxList =
    threadGroups.length > 1 && !inboxViewingThread && !isComposerOpen;

  const handleSelectThread = (threadKey: string) => {
    setSelectedThreadKey(threadKey);
    setInboxViewingThread(true);
    setIsComposerOpen(false);
    setOverviewCollapseSignal((n) => n + 1);
  };

  const latestMessageId =
    allMessages.length > 0 ? allMessages[allMessages.length - 1]?.id ?? null : null;

  return (
    <div className="flex flex-col flex-1 min-h-0">
      {allMessages.length > 0 && (
        <TrackingAiOverviewCard
          headless
          entityId={card.id}
          scope="gmail"
          trackingStage={card.trackingStage}
          trackingGoal={card.trackingGoal}
          hasUnreadReply={card.hasUnreadReply}
          latestActivityId={latestMessageId}
          activitiesCount={allMessages.length}
          isAwaitingCustomerReply={isAwaitingCustomerReply}
          advisorTurnCount={advisorTurnCount}
          collapseSignal={overviewCollapseSignal}
          onChangeGoal={onChangeGoal}
          onOpenAdvisor={launchAiModeWithContext}
          onOverviewLoaded={onOverviewLoaded}
        />
      )}
      <ScrollableOverviewViewport
        scrollClassName="flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-4 py-2.5 hide-scrollbar"
        contentClassName="flex flex-col gap-2 min-w-0"
        initialScrollToBottom={!showInboxList && messages.length > 0}
        contentLength={showInboxList ? threadGroups.length : messages.length}
        warpBottomLabel="Jump to latest email"
        resetKey={`${card.id}:gmail:${activeThread?.threadKey || ""}:${showInboxList ? "list" : "thread"}`}
      >
        {card.hasBouncedEmail && (
          <button
            type="button"
            onClick={() =>
              launchAiModeWithContext({
                mode: "ask",
                prompt:
                  "Our last email bounced. Analyze which alternate verified contact we should email instead and draft the best outreach email.",
                requestedActionType: "SEND_EMAIL_REPLY",
                displayLabel: "Fix bounced recipient in AI Mode",
              })
            }
            className="w-full flex items-center justify-between gap-2 rounded-lg bg-rose-500/10 border border-rose-500/30 px-2.5 py-1.5 text-[11px] text-rose-300 hover:bg-rose-500/15 transition-colors cursor-pointer text-left"
          >
            <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-rose-400" />
              <span className="truncate">
                Last email bounced — ask AI Mode to switch contact
              </span>
            </span>
          </button>
        )}

        {(card.catalogViewCount ?? 0) > 0 && (
          <button
            type="button"
            onClick={() =>
              launchAiModeWithContext({
                mode: "ask",
                prompt:
                  "The prospect just viewed our tracked 1-Page Carebeau Catalog Sheet. Recommend the best timing/angle and draft a short follow-up email.",
                requestedActionType: "SEND_EMAIL_REPLY",
                displayLabel: "Follow up on Catalog view in AI Mode",
              })
            }
            className="w-full flex items-center justify-between gap-2 rounded-lg bg-[#C7F33C]/10 border border-[#C7F33C]/30 px-2.5 py-1.5 text-[11px] text-[#C7F33C] hover:bg-[#C7F33C]/15 transition-colors cursor-pointer text-left"
          >
            <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
              <Eye className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">
                Prospect viewed your 1-Page Carebeau Catalog ({card.catalogViewCount}x) — ask AI Mode to follow up
              </span>
            </span>
          </button>
        )}

        {isLoading && messages.length === 0 ? (
          <div className="space-y-4 pt-2">
            {[1, 2].map((i) => (
              <div key={i} className="flex gap-3 animate-pulse">
                <div className="w-7 h-7 rounded-full bg-[#3A3B3C] shrink-0" />
                <div className="flex-1 space-y-2">
                  <div className="h-3 w-40 rounded bg-[#3A3B3C]" />
                  <div className="h-14 w-full rounded-xl bg-[#3A3B3C]/70" />
                </div>
              </div>
            ))}
          </div>
        ) : showInboxList ? (
          <>
            {/* Minimal 28px list utility row (Refresh + Compose) — zero extra 44px bar */}
            <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-[#3A3B3C]/60">
              <span className="text-[11.5px] font-medium text-slate-400">
                {threadGroups.length} conversations
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => void refreshHistory()}
                  disabled={isValidating}
                  title="Refresh Gmail"
                  aria-label="Refresh Gmail"
                  className="p-1 rounded-full text-slate-400 hover:text-slate-100 hover:bg-[#3A3B3C] transition-colors cursor-pointer disabled:opacity-40"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isValidating ? "animate-spin" : ""}`} />
                </button>
                <button
                  type="button"
                  onClick={() => openInlineComposer({ mode: "new" })}
                  title="Compose new email"
                  aria-label="Compose new email"
                  className="p-1 rounded-full text-slate-400 hover:text-slate-100 hover:bg-[#3A3B3C] transition-colors cursor-pointer"
                >
                  <SquarePen className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <UnifiedGmailThreadList
              threads={unifiedThreads}
              showMailboxTags={(history?.connectedMailboxes?.length ?? 0) > 1}
              onSelectThread={handleSelectThread}
            />
          </>
        ) : messages.length === 0 || !activeUnifiedThread ? (
          <TrackingGmailEmptyState
            companyName={card.companyName}
            checkedEmail={history?.connectedEmail || gmailStatus.emailAddress}
            matchedDomain={history?.matchedDomain}
            onCompose={() =>
              openInlineComposer({
                mode: "new",
                subject: aiPitchDraft?.subject || undefined,
                body: aiPitchDraft?.body || "",
              })
            }
          />
        ) : (
          <UnifiedGmailThreadDetail
            thread={activeUnifiedThread}
            canGoBack={threadGroups.length > 1}
            totalThreadsCount={threadGroups.length}
            onBackToList={() => {
              setInboxViewingThread(false);
              setIsComposerOpen(false);
            }}
            showMailboxTags={(history?.connectedMailboxes?.length ?? 0) > 1}
            headerActions={{
              isValidating,
              onRefresh: () => void refreshHistory(),
              onComposeNew: () => openInlineComposer({ mode: "new" }),
            }}
            expandedIds={expandedIds}
            onToggleExpand={(msgId, nextVal) =>
              setExpandedIds((prev) => ({ ...prev, [msgId]: nextVal }))
            }
            isComposerOpen={isComposerOpen}
            isAwaitingCustomerReply={isAwaitingCustomerReply}
            canReplyAll={defaultReplyCtx.canReplyAll}
            onReply={(msg) =>
              openInlineComposer({ mode: "reply", targetMsg: findRadarMessageById(msg) })
            }
            onReplyAll={(msg) =>
              openInlineComposer({ mode: "replyAll", targetMsg: findRadarMessageById(msg) })
            }
            onForward={(msg) =>
              openInlineComposer({ mode: "forward", targetMsg: findRadarMessageById(msg) })
            }
          />
        )}

        {isComposerOpen && (
          <UnifiedGmailComposer
            mode={composerMode}
            canReplyAll={defaultReplyCtx.canReplyAll}
            onChangeMode={(nextMode) =>
              openInlineComposer({
                mode: nextMode,
                targetMsg: composerTargetMsg ?? primaryReplyTarget,
                preserveBody: true,
              })
            }
            replyTo={replyTo}
            onReplyToChange={setReplyTo}
            replyCc={replyCc}
            onReplyCcChange={setReplyCc}
            showCc={showCc}
            onEnableCc={() => setShowCc(true)}
            replySubject={replySubject}
            onReplySubjectChange={setReplySubject}
            isEditingSubject={isEditingSubject}
            onEnableSubjectEdit={() => setIsEditingSubject(true)}
            replyBody={replyBody}
            onReplyBodyChange={setReplyBody}
            knownEmails={knownEmails}
            hasQuotedContext={Boolean(replyQuotedText)}
            includeQuotedContext={includeQuotedContext}
            onToggleQuotedContext={() => setIncludeQuotedContext((v) => !v)}
            isFollowUp={composerIsFollowUp}
            followUpDays={followUpDays}
            onFollowUpDaysChange={setFollowUpDays}
            isSending={isSending}
            sendError={sendError}
            canInsertPitch={Boolean(!replyThreadId && aiPitchDraft)}
            onInsertPitch={() => {
              if (!aiPitchDraft) return;
              if (aiPitchDraft.subject) setReplySubject(aiPitchDraft.subject);
              setReplyBody(aiPitchDraft.body);
            }}
            onSaveDraft={handleSaveDraft}
            onAiDraft={async ({ instruction, refineMode }) => {
              const res = await fetch("/api/plan/gmail/suggest-reply", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  entityId: card.id,
                  messages,
                  mode: composerMode,
                  userGuidance: instruction || undefined,
                  currentDraft: replyBody.trim() || undefined,
                  refineMode: refineMode ?? undefined,
                }),
              });
              const json = (await res.json()) as {
                success?: boolean;
                error?: string;
                suggestion?: AiReplySuggestionDto;
              };
              if (!res.ok || !json.suggestion) {
                throw new Error(json.error || "Could not generate email draft");
              }
              return {
                subject: json.suggestion.replySubject,
                bodyEn: json.suggestion.replyBodyEn,
                bodyTh: json.suggestion.replyBodyTh,
              };
            }}
            onDiscard={() => {
              setIsComposerOpen(false);
              setSendError(null);
            }}
            onSubmit={handleSendSubmit}
          />
        )}

        <div ref={bottomAnchorRef} />
      </ScrollableOverviewViewport>
    </div>
  );
});
