"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import useSWR from "swr";
import { SquarePen, X } from "lucide-react";
import {
  fetchGmailHistoryClient,
  gmailHistoryKey,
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
import type { ExportImporterItem } from "@/lib/plan/plan-snapshot";
import { GeminiIcon } from "@/components/ui/GeminiIcon";
import { AiOverviewEmptyCtaBar } from "@/components/ui/AiOverviewShell";
import {
  DrawerChatDock,
  DRAWER_CHAT_ICON_BUTTON_CLASS,
  DRAWER_CHAT_PILL_BUTTON_CLASS,
} from "@/components/ui/DrawerChatDock";
import { ScrollableOverviewViewport } from "@/components/ui/ScrollableOverviewViewport";
import { TrackingAiOverviewCard } from "@/components/plan/tracking/TrackingAiOverviewCard";
import type { TrackingAdvisorLaunchPayload } from "@/components/plan/tracking/TrackingAiAdvisorDrawer";
import { TrackingGmailReplyCard } from "@/components/plan/tracking/TrackingGmailReplyCard";
import {
  TrackingGmailDisconnectedState,
  TrackingGmailEmptyState,
  TrackingGmailThreadActionPills,
  TrackingGmailThreadMessages,
} from "@/components/plan/tracking/TrackingGmailThreadMessages";
import {
  TrackingGmailInboxList,
  TrackingGmailThreadHeader,
  type GmailThreadViewMode,
} from "@/components/plan/tracking/TrackingGmailThreadHeader";

const GMAIL_VIEW_MODE_STORAGE_KEY = "radar_gmail_thread_view_mode";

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
    subject: string;
    body: string;
    followUpDays: number;
    threadId?: string | null;
    inReplyTo?: string | null;
    references?: string | null;
    quotedText?: string | null;
  }) => Promise<void>;
}

/**
 * Unified Gmail Thread View for /radar matching /pipeline AccountGmailInboxView:
 * - Shared docked AI Overview (Ask anything -> Slide-in AI Mode + smart reply chips)
 * - Lime-green border on the latest email message for instant visual focus
 * - Shared Activity-matched bottom quick-reply DrawerChatDock + full inline composer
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

  const [viewMode, setViewMode] = useState<GmailThreadViewMode>("inbox");
  const [inboxViewingThread, setInboxViewingThread] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const saved = window.localStorage.getItem(GMAIL_VIEW_MODE_STORAGE_KEY);
    if (saved === "dropdown" || saved === "inbox") {
      queueMicrotask(() => setViewMode(saved));
    }
  }, []);

  const handleChangeViewMode = (next: GmailThreadViewMode) => {
    setViewMode(next);
    if (next === "inbox") {
      setInboxViewingThread(false);
    }
    if (typeof window !== "undefined") {
      window.localStorage.setItem(GMAIL_VIEW_MODE_STORAGE_KEY, next);
    }
  };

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

  // Quick-reply bottom dock state (mirrors /pipeline AccountGmailInboxView)
  const [quickReplyText, setQuickReplyText] = useState("");
  const [quickSendError, setQuickSendError] = useState<string | null>(null);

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

  const openInlineComposer = (opts?: {
    mode?: "reply" | "replyAll" | "new";
    targetMsg?: GmailHistoryMessageDto | null;
    to?: string;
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

    setReplyTo(opts?.to || resolved.to);
    setReplyCc(resolved.cc);
    setShowCc(Boolean(resolved.cc));
    setReplySubject(opts?.subject || resolved.subject);
    if (opts?.body !== undefined) {
      setReplyBody(opts.body);
      setQuickReplyText("");
    }
    setReplyThreadId(resolved.threadId);
    setReplyInReplyTo(resolved.inReplyTo);
    setReplyReferences(resolved.references);
    setReplyQuotedText(resolved.quotedText);
    setIncludeQuotedContext(Boolean(resolved.quotedText));
    setComposerIsFollowUp(resolved.isFollowUp);
    setIsEditingSubject(isNew);
    setSendError(null);
    setQuickSendError(null);
    setIsComposerOpen(true);
    setInboxViewingThread(true);
    scrollToBottom();
  };

  // Consume optional draft handed off from AI Mode ("Full editor")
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

  const buildEmailContext = () => ({
    to: defaultReplyCtx.to,
    cc: defaultReplyCtx.cc || null,
    subject: defaultReplyCtx.subject,
    threadId: defaultReplyCtx.threadId,
    inReplyTo: defaultReplyCtx.inReplyTo,
    references: defaultReplyCtx.references,
    quotedText: defaultReplyCtx.quotedText || null,
    followUpDays,
  });

  const launchAiModeWithContext = (req: TrackingAdvisorLaunchPayload) => {
    onOpenAdvisor?.({
      ...req,
      scope: "gmail",
      threadMessages: messages,
      emailContext: req.emailContext ?? buildEmailContext(),
    });
  };

  const handleHelpMeReply = () => {
    if (!onOpenAdvisor) return;
    const cleanSubject = defaultReplyCtx.subject || `Carebeau from Thailand for ${card.companyName}`;
    launchAiModeWithContext({
      mode: "ask",
      requestedActionType: "SEND_EMAIL_REPLY",
      displayLabel: isAwaitingCustomerReply
        ? `Help me follow up: "${cleanSubject}"`
        : messages.length === 0
          ? `Help me write outreach to ${card.companyName}`
          : `Help me reply: "${cleanSubject}"`,
      prompt:
        messages.length === 0
          ? `Draft a warm, human B2B outreach email to ${card.companyName} tailored to our tracking goal and company research.`
          : isAwaitingCustomerReply
            ? `Draft a short, friendly B2B Gmail follow-up for "${cleanSubject}" since we are waiting for ${card.companyName}'s reply.`
            : `Analyze the latest customer email in "${cleanSubject}" and draft a clear, natural B2B Gmail reply addressing their points.`,
    });
  };

  const handleQuickReplySend = async () => {
    const body = quickReplyText.trim();
    if (!body || isSending || !defaultReplyCtx.to) return;
    const validRecipients = parseEmailAddressList(defaultReplyCtx.to).filter(
      (addr) => addr !== myEmail
    );
    if (validRecipients.length === 0) {
      setQuickSendError("Please add a valid customer email address first.");
      return;
    }

    setIsSending(true);
    setQuickSendError(null);
    try {
      await onSendGmailPitch({
        to: validRecipients.join(", "),
        cc: defaultReplyCtx.cc || null,
        subject: defaultReplyCtx.subject,
        body,
        followUpDays,
        threadId: defaultReplyCtx.threadId,
        inReplyTo: defaultReplyCtx.inReplyTo,
        references: defaultReplyCtx.references,
        quotedText: defaultReplyCtx.quotedText || null,
      });
      setQuickReplyText("");
      void refreshHistory();
    } catch (err) {
      setQuickSendError(err instanceof Error ? err.message : "Failed to send email");
    } finally {
      setIsSending(false);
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
      void refreshHistory();
    } catch (err) {
      setSendError(err instanceof Error ? err.message : "Failed to send email");
    } finally {
      setIsSending(false);
    }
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
    viewMode === "inbox" &&
    threadGroups.length > 1 &&
    !inboxViewingThread &&
    !isComposerOpen;

  const handleSelectThread = (threadKey: string) => {
    setSelectedThreadKey(threadKey);
    setInboxViewingThread(true);
    setIsComposerOpen(false);
  };

  const latestMessageId =
    allMessages.length > 0 ? allMessages[allMessages.length - 1]?.id ?? null : null;

  const gmailOverviewNode =
    !isLoading && allMessages.length === 0 ? (
      <AiOverviewEmptyCtaBar
        scopeBadge="Gmail"
        ctaLabel="Compose Email"
        onCtaClick={() =>
          openInlineComposer({
            mode: "new",
            subject: aiPitchDraft?.subject || undefined,
            body: aiPitchDraft?.body || "",
          })
        }
      />
    ) : allMessages.length > 0 ? (
      <TrackingAiOverviewCard
        entityId={card.id}
        scope="gmail"
        trackingStage={card.trackingStage}
        trackingGoal={card.trackingGoal}
        hasUnreadReply={card.hasUnreadReply}
        latestActivityId={latestMessageId}
        activitiesCount={allMessages.length}
        isAwaitingCustomerReply={isAwaitingCustomerReply}
        advisorTurnCount={advisorTurnCount}
        onChangeGoal={onChangeGoal}
        onOpenAdvisor={launchAiModeWithContext}
        onOverviewLoaded={onOverviewLoaded}
      />
    ) : null;

  return (
    <div className="flex flex-col flex-1 min-h-0">
      {/* Single 44px Gmail Header with 2-Mode Thread Switcher (Inbox List | Dropdown) */}
      <TrackingGmailThreadHeader
        threadGroups={threadGroups}
        activeThread={activeThread}
        viewMode={viewMode}
        isShowingInboxList={showInboxList}
        onChangeViewMode={handleChangeViewMode}
        onBackToInbox={() => {
          setInboxViewingThread(false);
          setIsComposerOpen(false);
        }}
        onSelectThread={handleSelectThread}
        isValidating={isValidating}
        connectedEmail={gmailStatus.emailAddress}
        isAiPanelOpen={false}
        onRefresh={() => void refreshHistory()}
        onComposeNew={() => openInlineComposer({ mode: "new" })}
        onToggleAiCoach={() => {
          if (advisorTurnCount > 0 && onOpenAdvisor) {
            launchAiModeWithContext({ mode: "resume" });
          } else {
            handleHelpMeReply();
          }
        }}
      />

      {/* Shared Split Viewport (docked fixed-height AI Overview on top, unobstructed Gmail below) */}
      <ScrollableOverviewViewport
        topOverview={gmailOverviewNode}
        scrollClassName="flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-4 py-3 hide-scrollbar"
        contentClassName="flex flex-col gap-3 min-w-0"
        initialScrollToBottom={!showInboxList && messages.length > 0}
        contentLength={showInboxList ? threadGroups.length : messages.length}
        warpBottomLabel="Jump to latest email"
        resetKey={`${card.id}:gmail:${activeThread?.threadKey || ""}:${showInboxList ? "list" : "thread"}`}
      >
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
        ) : showInboxList ? (
          <TrackingGmailInboxList
            threadGroups={threadGroups}
            onOpenThread={handleSelectThread}
          />
        ) : messages.length === 0 ? (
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
            onHelpWrite={onOpenAdvisor ? handleHelpMeReply : undefined}
          />
        ) : (
          <TrackingGmailThreadMessages
            messages={messages}
            expandedIds={expandedIds}
            onToggleExpand={(msgId, nextVal) =>
              setExpandedIds((prev) => ({ ...prev, [msgId]: nextVal }))
            }
            onReplyMessage={(msg) => openInlineComposer({ mode: "reply", targetMsg: msg })}
          />
        )}

        {/* Bottom-of-Thread Action Pills (Matches /pipeline AccountGmailInboxView) */}
        {!showInboxList && messages.length > 0 && !isComposerOpen && (
          <TrackingGmailThreadActionPills
            isAwaitingCustomerReply={isAwaitingCustomerReply}
            recipientEmail={defaultReplyCtx.to}
            canReplyAll={defaultReplyCtx.canReplyAll}
            onReply={() => openInlineComposer({ mode: "reply" })}
            onReplyAll={() => openInlineComposer({ mode: "replyAll" })}
            onHelpMeReply={onOpenAdvisor ? handleHelpMeReply : undefined}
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
            isSuggesting={false}
            sendError={sendError}
            canInsertPitch={Boolean(!replyThreadId && aiPitchDraft)}
            onInsertPitch={() => {
              if (!aiPitchDraft) return;
              if (aiPitchDraft.subject) setReplySubject(aiPitchDraft.subject);
              setReplyBody(aiPitchDraft.body);
            }}
            onAskAi={handleHelpMeReply}
            onDiscard={() => {
              setIsComposerOpen(false);
              setSendError(null);
            }}
            onSubmit={handleSendSubmit}
          />
        )}

        <div ref={bottomAnchorRef} />
      </ScrollableOverviewViewport>

      {/* Activity-Matched Bottom Quick-Reply Dock (Matches /pipeline AccountGmailInboxView) */}
      {!showInboxList && activeThread && defaultReplyCtx.to && !isComposerOpen && (
        <DrawerChatDock
          dockPortalId="tracking-panel-activity-dock"
          value={quickReplyText}
          onChange={(val) => {
            setQuickReplyText(val);
            if (quickSendError) setQuickSendError(null);
          }}
          onSubmit={() => void handleQuickReplySend()}
          submitOnEnter={false}
          isSending={isSending}
          placeholder={`Reply to ${defaultReplyCtx.to}...`}
          sendTitle="Send email reply (⌘Enter)"
          sendAriaLabel="Send email reply"
          topBanner={
            quickSendError ? (
              <div className="flex items-center justify-between gap-2 px-1 text-[11.5px] text-rose-300">
                <span className="truncate">{quickSendError}</span>
                <button
                  type="button"
                  onClick={() => setQuickSendError(null)}
                  className="p-0.5 text-slate-400 hover:text-white cursor-pointer shrink-0"
                  aria-label="Dismiss error"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            ) : quickReplyText.trim() ? (
              <div className="flex items-center justify-between gap-2 px-1 text-[11px] text-slate-400">
                <span className="truncate">
                  Replying to <span className="text-slate-200">{defaultReplyCtx.to}</span> · ⌘↵ to send
                </span>
                <button
                  type="button"
                  onClick={() =>
                    openInlineComposer({ mode: "reply", body: quickReplyText })
                  }
                  className="text-[#C7F33C] hover:underline font-medium shrink-0 cursor-pointer"
                >
                  Full editor
                </button>
              </div>
            ) : undefined
          }
          leftActions={
            <>
              <button
                type="button"
                onClick={() =>
                  openInlineComposer({ mode: "reply", body: quickReplyText })
                }
                className={DRAWER_CHAT_ICON_BUTTON_CLASS}
                title="Open full email editor (To, Cc, Subject)"
                aria-label="Open full email editor"
              >
                <SquarePen className="w-3.5 h-3.5" />
              </button>
              {onOpenAdvisor && (
                <button
                  type="button"
                  onClick={handleHelpMeReply}
                  className={DRAWER_CHAT_PILL_BUTTON_CLASS}
                  title="Draft email reply with AI Mode"
                >
                  <GeminiIcon className="w-3 h-3 text-[#8AB4F8] shrink-0" />
                  <span>AI Reply</span>
                </button>
              )}
            </>
          }
        />
      )}
    </div>
  );
});
