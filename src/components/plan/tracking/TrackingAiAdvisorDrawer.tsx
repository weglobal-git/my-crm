"use client";

import React, { useEffect, useRef, useState } from "react";
import type {
  TrackingAiOverviewDto,
  TrackingOverviewScope,
  TrackingOverviewSource,
} from "@/lib/plan/core/tracking-ai-overview";
import type {
  AiReplySuggestionDto,
  GmailHistoryMessageDto,
  TrackingActivityType,
} from "@/lib/plan/core/tracking-types";
import { parseEmailAddressList } from "@/lib/plan/core/gmail-helpers";
import { GeminiIcon } from "@/components/ui/GeminiIcon";
import { AiOverviewShell } from "@/components/ui/AiOverviewShell";
import { AiTurnAnnotationBadges } from "@/components/ui/AiAnnotationChipBar";
import { DrawerChatDock } from "@/components/ui/DrawerChatDock";
import type { AiHighlightAnnotation } from "@/lib/ai-agent/types";
import { buildHighlightTurnDisplayText } from "@/lib/ai-agent/highlight-annotations";
import {
  UnifiedGmailComposer,
  type UnifiedGmailComposeExtras,
} from "@/components/ui/gmail/UnifiedGmailComposer";
import type { GmailOutgoingAttachment } from "@/lib/gmail/gmail-mime-core";
import {
  AiModeDraftActionCard,
  AiModeFormattedText,
  AiModeSlideContainer,
} from "@/components/ui/AiModeSlideShell";

export type TrackingAdvisorActionType = "SEND_EMAIL_REPLY" | "LOG_ACTIVITY";

export interface TrackingAdvisorEmailContext {
  to: string;
  cc?: string | null;
  subject: string;
  threadId?: string | null;
  inReplyTo?: string | null;
  references?: string | null;
  quotedText?: string | null;
  followUpDays?: number;
}

export interface TrackingAdvisorDraftAction {
  actionType: TrackingAdvisorActionType;
  draftText: string;
  draftTextTh?: string | null;
  emailTo?: string | null;
  emailSubject?: string | null;
  emailCc?: string | null;
  emailThreadId?: string | null;
  emailInReplyTo?: string | null;
  emailReferences?: string | null;
  emailQuotedText?: string | null;
}

export interface TrackingAdvisorTurn {
  id: string;
  role: "user" | "assistant";
  text: string;
  annotations?: AiHighlightAnnotation[];
  sources?: TrackingOverviewSource[];
  clarifyingQuestions?: string[];
  suggestedNextAction?: TrackingAdvisorActionType | null;
  draftAction?: TrackingAdvisorDraftAction | null;
  editedDraftText?: string;
  editedEmailTo?: string;
  editedEmailCc?: string;
  editedEmailSubject?: string;
  actionStatus?: "IDLE" | "EXECUTING" | "DONE" | "DISMISSED";
  actionNote?: string | null;
}

export interface TrackingAdvisorLaunchPayload {
  mode: "ask" | "resume";
  scope?: TrackingOverviewScope;
  prompt?: string;
  requestedActionType?: TrackingAdvisorActionType;
  displayLabel?: string;
  annotations?: AiHighlightAnnotation[];
  threadMessages?: GmailHistoryMessageDto[];
  emailContext?: TrackingAdvisorEmailContext;
}

export interface TrackingAdvisorLaunchRequest extends TrackingAdvisorLaunchPayload {
  id: number;
}

export interface TrackingAiAdvisorDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  entityId: string;
  companyName: string;
  scope?: TrackingOverviewScope;
  connectedEmail?: string | null;
  fallbackRecipient?: string | null;
  overview: TrackingAiOverviewDto | null;
  turns: TrackingAdvisorTurn[];
  setTurnsForScope: (
    targetScope: TrackingOverviewScope,
    updater: React.SetStateAction<TrackingAdvisorTurn[]>
  ) => void;
  launchRequest: TrackingAdvisorLaunchRequest | null;
  onLaunchHandled: () => void;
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
    inReplyTo?: string | null;
    references?: string | null;
    quotedText?: string | null;
    isColdOutreach?: boolean;
  }) => Promise<void>;
  onLogActivity: (payload: {
    activityType: TrackingActivityType;
    content: string;
    autoAdvanceStage?: boolean;
  }) => Promise<void>;
  onEditInGmailComposer?: (draft: {
    to?: string;
    subject: string;
    body: string;
  }) => void;
}

function buildOverviewSeedHistoryText(overview: TrackingAiOverviewDto): string {
  const lead = [
    overview.leadBeforeHighlight,
    overview.highlightedPhrase,
    overview.leadAfterHighlight,
  ]
    .filter(Boolean)
    .join(" ");
  const bullets = overview.bullets.map((b) => `- ${b.label}: ${b.text}`).join("\n");
  return [lead, bullets, overview.closingNote || ""].filter(Boolean).join("\n");
}

/**
 * Shared Slide-in AI Mode drawer for /radar (Activity + Gmail History tabs).
 * Powered by AiModeSlideShell so design, streaming layout, editable Gmail drafts,
 * and follow-up drill-downs match /pipeline's DealAiAdvisorDrawer 100%.
 */
export const TrackingAiAdvisorDrawer = React.memo(function TrackingAiAdvisorDrawer({
  isOpen,
  onClose,
  entityId,
  companyName,
  scope = "activity",
  connectedEmail,
  fallbackRecipient,
  overview,
  turns,
  setTurnsForScope,
  launchRequest,
  onLaunchHandled,
  onSendGmailPitch,
  onLogActivity,
  onEditInGmailComposer,
}: TrackingAiAdvisorDrawerProps) {
  const [question, setQuestion] = useState("");
  const [askingScope, setAskingScope] = useState<TrackingOverviewScope | null>(null);
  const isAsking = askingScope === scope;
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [activeEmailCtx, setActiveEmailCtx] =
    useState<TrackingAdvisorEmailContext | null>(null);
  const [activeThreadMsgs, setActiveThreadMsgs] = useState<
    GmailHistoryMessageDto[] | undefined
  >(undefined);

  const setTurns = (updater: React.SetStateAction<TrackingAdvisorTurn[]>) => {
    setTurnsForScope(scope, updater);
  };

  const inputRef = useRef<HTMLTextAreaElement>(null);
  const lastDispatchedLaunchIdRef = useRef<number>(0);

  const runAsk = async (
    rawPrompt: string,
    opts?: {
      scope?: TrackingOverviewScope;
      requestedActionType?: TrackingAdvisorActionType;
      displayLabel?: string;
      annotations?: AiHighlightAnnotation[];
      snapshotTurns?: TrackingAdvisorTurn[];
      threadMessages?: GmailHistoryMessageDto[];
      emailContext?: TrackingAdvisorEmailContext | null;
    }
  ) => {
    const trimmed = rawPrompt.trim();
    const attachedAnnotations =
      opts?.annotations && opts.annotations.length > 0 ? opts.annotations : undefined;
    if (!trimmed && !attachedAnnotations) return;

    const currentTurns = opts?.snapshotTurns ?? turns;
    const effectiveScope: TrackingOverviewScope = opts?.scope ?? scope;
    const effectiveEmailCtx =
      opts?.emailContext !== undefined ? opts.emailContext : activeEmailCtx;
    const effectiveThreadMsgs =
      effectiveScope === "gmail"
        ? opts?.threadMessages !== undefined
          ? opts.threadMessages
          : activeThreadMsgs
        : undefined;

    const userText =
      opts?.displayLabel ||
      (attachedAnnotations
        ? buildHighlightTurnDisplayText(attachedAnnotations, trimmed)
        : trimmed);
    const userTurnId = `u_${currentTurns.length + 1}_${userText.length}`;

    const overviewSeed =
      currentTurns.length === 0 && overview && (!overview.scope || overview.scope === effectiveScope)
        ? [{ role: "assistant" as const, text: buildOverviewSeedHistoryText(overview) }]
        : [];

    const historySnapshot = [
      ...overviewSeed,
      ...currentTurns.map((t) => ({
        role: t.role,
        text:
          t.role === "assistant" &&
          t.clarifyingQuestions &&
          t.clarifyingQuestions.length > 0
            ? `${t.text}\n${t.clarifyingQuestions.map((q, i) => `${i + 1}. ${q}`).join("\n")}`
            : t.text,
      })),
    ];

    setTurnsForScope(effectiveScope, (prev) => [
      ...prev,
      {
        id: userTurnId,
        role: "user",
        text: attachedAnnotations && !trimmed ? "" : userText,
        annotations: attachedAnnotations,
      },
    ]);
    setQuestion("");
    setErrorBanner(null);
    setAskingScope(effectiveScope);

    try {
      const res = await fetch(`/api/plan/tracking/${entityId}/ask`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question: trimmed,
          scope: effectiveScope,
          history: historySnapshot,
          requestedActionType: opts?.requestedActionType,
          annotations: attachedAnnotations,
          threadMessages: effectiveThreadMsgs,
          emailContext: effectiveEmailCtx
            ? {
                to: effectiveEmailCtx.to,
                subject: effectiveEmailCtx.subject,
              }
            : undefined,
        }),
      });
      const json = (await res.json()) as {
        success?: boolean;
        error?: string;
        data?: {
          replyText: string;
          sources: TrackingOverviewSource[];
          clarifyingQuestions?: string[];
          suggestedNextAction?: TrackingAdvisorActionType | null;
          draftAction?: TrackingAdvisorDraftAction | null;
        };
      };

      if (!res.ok || !json.data) {
        throw new Error(json.error || "Unable to generate AI Mode response");
      }

      const data = json.data;
      const mergedDraft: TrackingAdvisorDraftAction | null = data.draftAction
        ? data.draftAction.actionType === "SEND_EMAIL_REPLY"
          ? {
              ...data.draftAction,
              emailTo:
                data.draftAction.emailTo ||
                effectiveEmailCtx?.to ||
                fallbackRecipient ||
                "",
              emailSubject:
                data.draftAction.emailSubject ||
                effectiveEmailCtx?.subject ||
                `Carebeau from Thailand for ${companyName}`,
              emailCc: effectiveEmailCtx?.cc ?? null,
              emailThreadId: effectiveEmailCtx?.threadId ?? null,
              emailInReplyTo: effectiveEmailCtx?.inReplyTo ?? null,
              emailReferences: effectiveEmailCtx?.references ?? null,
              emailQuotedText: effectiveEmailCtx?.quotedText ?? null,
            }
          : data.draftAction
        : null;

      setTurnsForScope(effectiveScope, (prev) => [
        ...prev,
        {
          id: `a_${prev.length + 1}_${data.replyText.length}`,
          role: "assistant",
          text: data.replyText,
          sources: data.sources,
          clarifyingQuestions: data.clarifyingQuestions ?? [],
          suggestedNextAction: data.suggestedNextAction ?? null,
          draftAction: mergedDraft,
          editedDraftText: mergedDraft?.draftText ?? "",
          editedEmailTo:
            mergedDraft?.emailTo ||
            effectiveEmailCtx?.to ||
            fallbackRecipient ||
            "",
          editedEmailCc:
            mergedDraft?.emailCc ?? effectiveEmailCtx?.cc ?? "",
          editedEmailSubject:
            mergedDraft?.emailSubject || effectiveEmailCtx?.subject || "",
          actionStatus: "IDLE",
        },
      ]);
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : "Failed to get AI response"
      );
    } finally {
      setAskingScope((prev) => (prev === effectiveScope ? null : prev));
    }
  };

  useEffect(() => {
    if (!isOpen) {
      if (typeof document !== "undefined" && document.activeElement === inputRef.current) {
        inputRef.current?.blur();
      }
      return;
    }
    if (!launchRequest) return;
    if (launchRequest.id === lastDispatchedLaunchIdRef.current) return;
    lastDispatchedLaunchIdRef.current = launchRequest.id;

    const req = launchRequest;
    const currentTurns = turns;

    queueMicrotask(() => {
      onLaunchHandled();
      if (req.emailContext) setActiveEmailCtx(req.emailContext);
      if (req.threadMessages) setActiveThreadMsgs(req.threadMessages);

      if (
        req.mode === "ask" &&
        (req.prompt?.trim() || (req.annotations && req.annotations.length > 0))
      ) {
        void runAsk(req.prompt ?? "", {
          scope: req.scope ?? scope,
          requestedActionType: req.requestedActionType,
          displayLabel: req.displayLabel,
          annotations: req.annotations,
          snapshotTurns: currentTurns,
          threadMessages: req.threadMessages ?? activeThreadMsgs,
          emailContext: req.emailContext ?? activeEmailCtx,
        });
      } else {
        inputRef.current?.focus({ preventScroll: true });
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, launchRequest]);

  const handleSubmitInput = () => {
    const trimmed = question.trim();
    if (!trimmed || isAsking) return;
    void runAsk(trimmed);
  };

  const handleApproveDraft = async (
    turn: TrackingAdvisorTurn,
    extras?: UnifiedGmailComposeExtras
  ) => {
    if (!turn.draftAction || turn.actionStatus === "EXECUTING") return;
    const finalText = (turn.editedDraftText ?? turn.draftAction.draftText).trim();
    if (!finalText) return;

    if (turn.draftAction.actionType === "SEND_EMAIL_REPLY") {
      const myLower = (connectedEmail || "").toLowerCase();
      const rawTo = (turn.editedEmailTo ?? turn.draftAction.emailTo ?? "").trim();
      const validRecipients = parseEmailAddressList(rawTo).filter(
        (addr) => addr !== myLower
      );
      if (validRecipients.length === 0) {
        setErrorBanner("Please enter a valid customer recipient email (To).");
        return;
      }
      const subject = (
        turn.editedEmailSubject ??
        turn.draftAction.emailSubject ??
        ""
      ).trim();
      if (!subject) {
        setErrorBanner("Email subject is required before sending.");
        return;
      }

      setTurns((prev) =>
        prev.map((t) =>
          t.id === turn.id ? { ...t, actionStatus: "EXECUTING" } : t
        )
      );
      setErrorBanner(null);

      try {
        const cleanCc = (
          turn.editedEmailCc ??
          turn.draftAction.emailCc ??
          ""
        ).trim();
        await onSendGmailPitch({
          to: validRecipients.join(", "),
          cc: cleanCc || null,
          bcc: extras?.bcc || null,
          subject,
          body: finalText,
          signatureHtml: extras?.signatureHtml ?? null,
          signatureText: extras?.signatureText ?? null,
          attachments: extras?.attachments ?? null,
          senderMode: extras?.senderMode ?? null,
          followUpDays: activeEmailCtx?.followUpDays ?? 5,
          threadId: turn.draftAction.emailThreadId ?? null,
          inReplyTo: turn.draftAction.emailInReplyTo ?? null,
          references: turn.draftAction.emailReferences ?? null,
          quotedText: turn.draftAction.emailQuotedText ?? null,
          isColdOutreach: !turn.draftAction.emailThreadId,
        });
        setTurns((prev) =>
          prev.map((t) =>
            t.id === turn.id
              ? { ...t, actionStatus: "DONE", actionNote: "Sent via Gmail" }
              : t
          )
        );
      } catch (err) {
        setTurns((prev) =>
          prev.map((t) => (t.id === turn.id ? { ...t, actionStatus: "IDLE" } : t))
        );
        setErrorBanner(
          err instanceof Error ? err.message : "Failed to send email"
        );
      }
      return;
    }

    // LOG_ACTIVITY
    setTurns((prev) =>
      prev.map((t) =>
        t.id === turn.id ? { ...t, actionStatus: "EXECUTING" } : t
      )
    );
    setErrorBanner(null);
    try {
      await onLogActivity({
        activityType: "COMMENT",
        content: finalText,
        autoAdvanceStage: false,
      });
      setTurns((prev) =>
        prev.map((t) =>
          t.id === turn.id
            ? { ...t, actionStatus: "DONE", actionNote: "Posted to Activity" }
            : t
        )
      );
    } catch (err) {
      setTurns((prev) =>
        prev.map((t) => (t.id === turn.id ? { ...t, actionStatus: "IDLE" } : t))
      );
      setErrorBanner(
        err instanceof Error ? err.message : "Failed to save activity"
      );
    }
  };

  const isLaunchingPrompt = Boolean(
    isOpen &&
      launchRequest &&
      launchRequest.mode !== "resume" &&
      (launchRequest.prompt?.trim() ||
        (launchRequest.annotations && launchRequest.annotations.length > 0))
  );

  const channelLabel = scope === "gmail" ? "Gmail" : "Activity";
  const scopedOverview =
    overview && (!overview.scope || overview.scope === scope) ? overview : null;

  return (
    <AiModeSlideContainer
      isOpen={isOpen}
      onClose={onClose}
      portalHostId="tracking-panel-ai-companion-host"
      splitLayout
      title={companyName}
      scopeBadge={channelLabel}
      backAriaLabel={`Back to ${channelLabel}`}
      canReset={turns.length > 0}
      onReset={() => {
        setTurns([]);
        setErrorBanner(null);
      }}
      isEmpty={turns.length === 0}
      isThinking={isAsking || isLaunchingPrompt}
      scrollTrigger={turns.length}
      dockedOverview={
        scopedOverview ? (
          <AiOverviewShell
            variant="bubble"
            scopeBadge={scope === "gmail" ? "Gmail" : null}
            content={scopedOverview}
            isLoading={false}
            resetKey={`${entityId}:${scope}:docked`}
          />
        ) : undefined
      }
      emptyState={
        <div className="my-auto flex flex-col items-center text-center px-4 py-6 gap-3">
          <GeminiIcon className="w-6 h-6 text-[#8AB4F8]" />
          <div className="space-y-1 max-w-sm">
            <h3 className="text-[14.5px] font-medium text-[#E8EAED]">
              Ask anything about {channelLabel}
            </h3>
            <p className="text-[12.5px] text-[#9AA0A6] leading-relaxed">
              Isolated to this {channelLabel} channel for {companyName} — ask to summarize or draft a reply.
            </p>
          </div>
        </div>
      }
      bottomDock={
        <DrawerChatDock
          inputRef={inputRef}
          value={question}
          onChange={setQuestion}
          onSubmit={handleSubmitInput}
          isSending={isAsking}
          placeholder="Ask anything or tell AI how to reply..."
          sendTitle="Send (Enter)"
          sendAriaLabel="Send message"
          topBanner={
            errorBanner ? (
              <div className="flex items-center justify-between gap-2 px-1 text-[11.5px] text-rose-300">
                <span className="truncate">{errorBanner}</span>
                <button
                  type="button"
                  onClick={() => setErrorBanner(null)}
                  className="text-slate-400 hover:text-white text-[11px] cursor-pointer shrink-0"
                >
                  Dismiss
                </button>
              </div>
            ) : undefined
          }
        />
      }
    >
      {turns.map((turn) => {
        const isEmailDraft =
          turn.draftAction?.actionType === "SEND_EMAIL_REPLY";

        return (
          <div
            key={turn.id}
            className={`flex flex-col gap-3 ${
              turn.role === "user" ? "items-end" : "items-start"
            }`}
          >
            {turn.role === "user" ? (
              <div className="max-w-[85%] rounded-[20px] rounded-tr-[6px] bg-[#28292C] px-4 py-2.5 text-[14px] text-[#E8EAED] leading-relaxed whitespace-pre-wrap flex flex-col gap-1.5">
                {turn.annotations && turn.annotations.length > 0 && (
                  <AiTurnAnnotationBadges annotations={turn.annotations} />
                )}
                {turn.text && <span>{turn.text}</span>}
              </div>
            ) : (
              <div className="w-full flex flex-col gap-3.5">
                <AiModeFormattedText text={turn.text} sources={turn.sources} />

                {turn.clarifyingQuestions &&
                  turn.clarifyingQuestions.length > 0 && (
                    <div className="rounded-2xl bg-[#252728] px-4 py-3 flex flex-col gap-1.5">
                      <span className="text-[11px] font-medium text-[#8AB4F8]">
                        Quick details to confirm
                      </span>
                      <ol className="flex flex-col gap-1 text-[13px] leading-relaxed text-[#E8EAED]">
                        {turn.clarifyingQuestions.map((q, idx) => (
                          <li key={idx} className="flex items-start gap-2">
                            <span className="text-[#8AB4F8] font-medium shrink-0">
                              {idx + 1}.
                            </span>
                            <span>{q}</span>
                          </li>
                        ))}
                      </ol>
                    </div>
                  )}

                {turn.draftAction && turn.actionStatus !== "DISMISSED" && (
                  isEmailDraft ? (
                    <UnifiedGmailComposer
                      mode="reply"
                      replyTo={turn.editedEmailTo ?? turn.draftAction.emailTo ?? ""}
                      onReplyToChange={(val) =>
                        setTurns((prev) =>
                          prev.map((t) => (t.id === turn.id ? { ...t, editedEmailTo: val } : t))
                        )
                      }
                      replyCc={turn.editedEmailCc ?? turn.draftAction.emailCc ?? ""}
                      onReplyCcChange={(val) =>
                        setTurns((prev) =>
                          prev.map((t) => (t.id === turn.id ? { ...t, editedEmailCc: val } : t))
                        )
                      }
                      showCc={Boolean((turn.editedEmailCc ?? turn.draftAction.emailCc ?? "").trim())}
                      replySubject={turn.editedEmailSubject ?? turn.draftAction.emailSubject ?? ""}
                      onReplySubjectChange={(val) =>
                        setTurns((prev) =>
                          prev.map((t) =>
                            t.id === turn.id ? { ...t, editedEmailSubject: val } : t
                          )
                        )
                      }
                      isEditingSubject
                      replyBody={turn.editedDraftText ?? turn.draftAction.draftText}
                      onReplyBodyChange={(val) =>
                        setTurns((prev) =>
                          prev.map((t) =>
                            t.id === turn.id ? { ...t, editedDraftText: val } : t
                          )
                        )
                      }
                      draftBodyTh={turn.draftAction.draftTextTh ?? null}
                      rows={6}
                      isSending={turn.actionStatus === "EXECUTING"}
                      isDone={turn.actionStatus === "DONE"}
                      doneNote={turn.actionNote || "Sent via Gmail"}
                      primaryActionLabel="Send via Gmail"
                      secondaryAction={
                        onEditInGmailComposer
                          ? {
                              label: "Full editor",
                              onClick: () => {
                                onEditInGmailComposer({
                                  to:
                                    turn.editedEmailTo ??
                                    turn.draftAction?.emailTo ??
                                    undefined,
                                  subject:
                                    turn.editedEmailSubject ??
                                    turn.draftAction?.emailSubject ??
                                    "",
                                  body:
                                    turn.editedDraftText ??
                                    turn.draftAction?.draftText ??
                                    "",
                                });
                              },
                            }
                          : undefined
                      }
                      onSaveDraft={async (extras) => {
                        const res = await fetch("/api/plan/gmail/draft", {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({
                            to: (turn.editedEmailTo ?? turn.draftAction?.emailTo ?? "").trim(),
                            cc: (turn.editedEmailCc ?? turn.draftAction?.emailCc ?? "").trim() || null,
                            bcc: extras.bcc || null,
                            subject: (
                              turn.editedEmailSubject ??
                              turn.draftAction?.emailSubject ??
                              `Carebeau from Thailand for ${companyName}`
                            ).trim(),
                            body: (turn.editedDraftText ?? turn.draftAction?.draftText ?? "").trim(),
                            signatureHtml: extras.signatureHtml,
                            signatureText: extras.signatureText,
                            attachments: extras.attachments,
                            senderMode: extras.senderMode,
                            threadId: turn.draftAction?.emailThreadId ?? null,
                            inReplyTo: turn.draftAction?.emailInReplyTo ?? null,
                            references: turn.draftAction?.emailReferences ?? null,
                            quotedText: turn.draftAction?.emailQuotedText ?? null,
                          }),
                        });
                        const json = (await res.json()) as {
                          error?: string;
                          draft?: { savedToGmail: boolean; warning?: string };
                        };
                        if (!res.ok || !json.draft) {
                          return { saved: false, note: json.error || "Could not save draft" };
                        }
                        if (!json.draft.savedToGmail) {
                          return {
                            saved: false,
                            note: json.draft.warning || "Reconnect Gmail to enable Drafts",
                          };
                        }
                        return { saved: true, note: "Saved to Gmail Drafts" };
                      }}
                      onAiDraft={async ({ instruction, refineMode }) => {
                        const res = await fetch("/api/plan/gmail/suggest-reply", {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({
                            entityId,
                            messages: activeThreadMsgs,
                            mode: "reply",
                            userGuidance: instruction || undefined,
                            currentDraft:
                              (turn.editedDraftText ?? turn.draftAction?.draftText ?? "").trim() ||
                              undefined,
                            refineMode: refineMode ?? undefined,
                          }),
                        });
                        const json = (await res.json()) as {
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
                      onDiscard={() =>
                        setTurns((prev) =>
                          prev.map((t) =>
                            t.id === turn.id ? { ...t, actionStatus: "DISMISSED" } : t
                          )
                        )
                      }
                      onSubmit={(e, extras) => {
                        e.preventDefault();
                        void handleApproveDraft(turn, extras);
                      }}
                    />
                  ) : (
                    <AiModeDraftActionCard
                      badgeLabel="Activity Update Draft"
                      draftText={turn.editedDraftText ?? turn.draftAction.draftText}
                      onChangeDraftText={(val) =>
                        setTurns((prev) =>
                          prev.map((t) =>
                            t.id === turn.id ? { ...t, editedDraftText: val } : t
                          )
                        )
                      }
                      rows={4}
                      canApprove={true}
                      isExecuting={turn.actionStatus === "EXECUTING"}
                      isDone={turn.actionStatus === "DONE"}
                      doneNote={turn.actionNote}
                      approveLabel="Approve & Post"
                      onApprove={() => void handleApproveDraft(turn)}
                      onDismiss={() =>
                        setTurns((prev) =>
                          prev.map((t) =>
                            t.id === turn.id ? { ...t, actionStatus: "DISMISSED" } : t
                          )
                        )
                      }
                    />
                  )
                )}

                {!turn.draftAction &&
                  turn.suggestedNextAction === "SEND_EMAIL_REPLY" && (
                    <div className="flex items-center gap-2 pt-0.5">
                      <button
                        type="button"
                        disabled={isAsking}
                        onClick={() =>
                          void runAsk(
                            "Draft the recommended follow-up email based on your analysis above.",
                            {
                              requestedActionType: "SEND_EMAIL_REPLY",
                              displayLabel: "Draft recommended email",
                            }
                          )
                        }
                        className="h-8 px-3.5 rounded-full bg-[#C7F33C]/12 border border-[#C7F33C]/30 hover:bg-[#C7F33C]/20 text-xs font-semibold text-[#C7F33C] inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <GeminiIcon className="w-3.5 h-3.5 shrink-0" />
                        <span>Draft Recommended Email</span>
                      </button>
                    </div>
                  )}
              </div>
            )}
          </div>
        );
      })}
    </AiModeSlideContainer>
  );
});
