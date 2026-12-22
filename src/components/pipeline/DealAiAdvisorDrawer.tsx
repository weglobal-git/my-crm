'use client';

import React, { useEffect, useRef, useState } from 'react';
import { useSWRConfig } from 'swr';
import { clearPipelineCardChannelAlert } from '@/lib/pipeline-board-alerts';
import { Check, CornerDownRight, Loader2 } from 'lucide-react';
import {
  askDealAiAdvisor,
  executeDealAiAdvisorAction,
} from '@/lib/actions/ai-agent';
import {
  parseAdvisorSlashCommand,
  type AdvisorSlashCommandName,
} from '@/lib/ai-agent/slash-commands';
import {
  buildHighlightTurnDisplayText,
  reindexAnnotations,
} from '@/lib/ai-agent/highlight-annotations';
import { GeminiIcon } from '@/components/ui/GeminiIcon';
import { AiOverviewShell } from '@/components/ui/AiOverviewShell';
import { DrawerChatDock } from '@/components/ui/DrawerChatDock';
import {
  AiAnnotationChipBar,
  AiTurnAnnotationBadges,
} from '@/components/ui/AiAnnotationChipBar';
import {
  AiHighlightAnnotationLayer,
  type AiHighlightLayerHandle,
} from '@/components/ui/AiHighlightAnnotationLayer';
import { AiModeMediaGallery } from '@/components/ui/AiModeMediaGallery';
import {
  UnifiedGmailComposer,
  type UnifiedGmailComposeExtras,
} from '@/components/ui/gmail/UnifiedGmailComposer';
import { draftAccountGmailWithAiAction } from '@/lib/actions/account-gmail';
import { createDealEmailBilingualHandlers } from '@/lib/gmail/unified-gmail-bilingual-client';
import { BilingualDraftEditor } from '@/components/pipeline/BilingualDraftEditor';
import { DealUnknownProductsMapper } from '@/components/pipeline/DealUnknownProductsMapper';
import {
  AiModeDraftActionCard,
  AiModeFormattedText,
  AiModeSlideContainer,
} from '@/components/ui/AiModeSlideShell';
import type {
  AiAdvisorActionType,
  AiAdvisorDraftAction,
  AiAdvisorMediaAttachment,
  AiHighlightAnnotation,
  AiOverviewScope,
  AiOverviewSourceKind,
  AiOverviewUnknownProduct,
  DealAiOverviewDTO,
} from '@/lib/ai-agent/types';

export interface AiAdvisorEmailContext {
  to: string;
  cc?: string | null;
  subject: string;
  mailboxSlot: 'primary' | 'secondary';
  threadId?: string | null;
  inReplyTo?: string | null;
  references?: string | null;
}

export interface AiAdvisorTurn {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  annotations?: AiHighlightAnnotation[];
  sources?: AiOverviewSourceKind[];
  clarifyingQuestions?: string[];
  followUpSuggestions?: string[];
  attachments?: AiAdvisorMediaAttachment[];
  suggestedNextCommand?: AdvisorSlashCommandName | null;
  draftAction?: AiAdvisorDraftAction | null;
  editedDraftText?: string;
  editedDraftTextTh?: string | null;
  editedEmailTo?: string;
  editedEmailCc?: string;
  editedEmailSubject?: string;
  editedEmailSubjectTh?: string | null;
  editedEmailMailboxSlot?: 'primary' | 'secondary';
  isThaiDirty?: boolean;
  actionStatus?: 'IDLE' | 'EXECUTING' | 'DONE' | 'DISMISSED';
  actionNote?: string | null;
  unknownProducts?: AiOverviewUnknownProduct[];
}

export interface AiAdvisorLaunchRequest {
  id: number;
  mode: 'ask' | 'resume';
  prompt?: string;
  requestedActionType?: AiAdvisorActionType;
  displayLabel?: string;
  annotations?: AiHighlightAnnotation[];
  emailContext?: AiAdvisorEmailContext;
}

export interface DealAiAdvisorDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  dealId: string;
  dealTopic: string;
  scope?: AiOverviewScope;
  companyId?: string | null;
  companyName?: string | null;
  overview: DealAiOverviewDTO | null;
  canDecide: boolean;
  hasPendingAiPlan?: boolean;
  isEmptyNewCard?: boolean;
  turns: AiAdvisorTurn[];
  setTurnsForScope: (
    targetScope: AiOverviewScope,
    updater: React.SetStateAction<AiAdvisorTurn[]>
  ) => void;
  launchRequest: AiAdvisorLaunchRequest | null;
  onLaunchHandled: () => void;
  onRefreshOverview?: () => Promise<void>;
  onMarkHandled?: () => Promise<void>;
  onOverviewUpdated?: (next: DealAiOverviewDTO) => void;
  onActionExecuted?: (result: {
    actionType: AiAdvisorActionType;
    channel?: 'LINE_GROUP' | 'WHATSAPP_COEX' | 'EMAIL' | null;
    createdActivityLog?: unknown;
    createdNote?: unknown;
    updatedDeal?: unknown;
  }) => void;
  toast: (options: {
    title: string;
    description?: string;
    type?: 'success' | 'error' | 'warning' | 'info';
  }) => void;
}

function actionBadgeLabel(draft: AiAdvisorDraftAction): string {
  switch (draft.actionType) {
    case 'LOG_ACTIVITY':
      return 'Activity Update Draft';
    case 'CREATE_TODO':
      return 'To-Do Draft';
    case 'SET_DUE_DATE':
      return draft.dueDateIso ? `Due Date · ${draft.dueDateIso}` : 'Due Date Draft';
    case 'SEND_EXTERNAL_REPLY':
      return draft.channel === 'EMAIL'
        ? 'Gmail Reply Draft'
        : draft.channel === 'WHATSAPP_COEX'
        ? 'WhatsApp Reply Draft'
        : draft.channel === 'LINE_GROUP'
        ? 'LINE Reply Draft (Read-only)'
        : 'Customer Reply Draft';
  }
}

function approveButtonLabel(draft: AiAdvisorDraftAction): string {
  switch (draft.actionType) {
    case 'LOG_ACTIVITY':
      return 'Approve & Post';
    case 'CREATE_TODO':
      return 'Approve & Save To-Do';
    case 'SET_DUE_DATE':
      return 'Approve Due Date';
    case 'SEND_EXTERNAL_REPLY':
      return draft.channel === 'EMAIL'
        ? 'Send via Gmail'
        : draft.channel === 'WHATSAPP_COEX'
        ? 'Send to WhatsApp'
        : draft.channel === 'LINE_GROUP'
        ? 'Copy for LINE'
        : 'Confirm Reply';
  }
}

function buildOverviewSeedHistoryText(overview: DealAiOverviewDTO): string {
  const lead = [
    overview.leadBeforeHighlight,
    overview.highlightedPhrase,
    overview.leadAfterHighlight,
  ]
    .filter(Boolean)
    .join(' ');
  const bullets = overview.bullets.map((b) => `- ${b.label}: ${b.text}`).join('\n');
  return [lead, bullets, overview.closingNote || ''].filter(Boolean).join('\n');
}

export function DealAiAdvisorDrawer({
  isOpen,
  onClose,
  dealId,
  dealTopic,
  scope = 'activity',
  companyId,
  companyName,
  overview,
  canDecide,
  hasPendingAiPlan = false,
  isEmptyNewCard = false,
  turns,
  setTurnsForScope,
  launchRequest,
  onLaunchHandled,
  onRefreshOverview,
  onMarkHandled,
  onOverviewUpdated,
  onActionExecuted,
  toast,
}: DealAiAdvisorDrawerProps) {
  const [question, setQuestion] = useState('');
  const [askingScope, setAskingScope] = useState<AiOverviewScope | null>(null);
  const [isMarkingHandled, setIsMarkingHandled] = useState(false);
  const isAsking = askingScope === scope;
  const [pendingAnnotations, setPendingAnnotations] = useState<AiHighlightAnnotation[]>([]);
  const highlightLayerRef = useRef<AiHighlightLayerHandle | null>(null);

  const setTurns = (updater: React.SetStateAction<AiAdvisorTurn[]>) => {
    setTurnsForScope(scope, updater);
  };

  const scopeResetKey = `${dealId}:${scope}`;
  const [prevScopeResetKey, setPrevScopeResetKey] = useState(scopeResetKey);
  if (scopeResetKey !== prevScopeResetKey) {
    setPrevScopeResetKey(scopeResetKey);
    setPendingAnnotations([]);
  }

  const { mutate: globalMutate } = useSWRConfig();
  const [activeEmailCtx, setActiveEmailCtx] = useState<AiAdvisorEmailContext | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const lastDispatchedLaunchIdRef = useRef<number>(0);

  const runAsk = async (
    rawPrompt: string,
    requestedActionType?: AiAdvisorActionType,
    displayLabel?: string,
    snapshotTurns: AiAdvisorTurn[] = turns,
    emailContext?: AiAdvisorEmailContext | null,
    annotations?: AiHighlightAnnotation[]
  ) => {
    const trimmed = rawPrompt.trim();
    const attachedAnnotations = annotations && annotations.length > 0 ? annotations : undefined;
    if (!trimmed && !attachedAnnotations) return;

    const effectiveEmailCtx = emailContext !== undefined ? emailContext : activeEmailCtx;

    const parsedSlash = parseAdvisorSlashCommand(trimmed);
    const effectiveActionType = requestedActionType ?? parsedSlash.actionType ?? undefined;
    const userText =
      displayLabel ||
      (attachedAnnotations
        ? buildHighlightTurnDisplayText(attachedAnnotations, trimmed)
        : trimmed);
    const baseSeq = snapshotTurns.length + 1;
    const userTurnId = `u_${baseSeq}_${userText.length}`;

    const requestScope = scope;
    const overviewSeed =
      snapshotTurns.length === 0 && overview && (!overview.scope || overview.scope === requestScope)
        ? [{ role: 'assistant' as const, text: buildOverviewSeedHistoryText(overview) }]
        : [];

    const historySnapshot = [
      ...overviewSeed,
      ...snapshotTurns.map((t) => ({
        role: t.role,
        text:
          t.role === 'assistant' && t.clarifyingQuestions && t.clarifyingQuestions.length > 0
            ? `${t.text}\n${t.clarifyingQuestions.map((q, i) => `${i + 1}. ${q}`).join('\n')}`
            : t.text,
      })),
    ];

    setTurnsForScope(requestScope, (prev) => [
      ...prev,
      {
        id: userTurnId,
        role: 'user',
        text: attachedAnnotations && !trimmed ? '' : userText,
        annotations: attachedAnnotations,
      },
    ]);
    setQuestion('');
    setPendingAnnotations([]);
    highlightLayerRef.current?.syncVisuals([]);
    highlightLayerRef.current?.dismissFloating();
    setAskingScope(requestScope);

    try {
      const res = await askDealAiAdvisor({
        dealId,
        scope: requestScope,
        question: trimmed,
        history: historySnapshot,
        requestedActionType: effectiveActionType,
        annotations: attachedAnnotations,
      });

      if (!res.success || !res.data) {
        toast({
          title: 'AI Advisor error',
          description: res.error || 'Could not generate a response.',
          type: 'error',
        });
        return;
      }

      const data = res.data;
      const mergedDraft: AiAdvisorDraftAction | null = data.draftAction
        ? effectiveEmailCtx && data.draftAction.actionType === 'SEND_EXTERNAL_REPLY'
          ? {
              ...data.draftAction,
              channel:
                data.draftAction.channel === 'WHATSAPP_COEX' ||
                data.draftAction.channel === 'LINE_GROUP'
                  ? data.draftAction.channel
                  : 'EMAIL',
              emailTo: data.draftAction.emailTo || effectiveEmailCtx.to,
              emailCc: effectiveEmailCtx.cc ?? null,
              emailSubject: data.draftAction.emailSubject || effectiveEmailCtx.subject,
              emailMailboxSlot: effectiveEmailCtx.mailboxSlot,
              emailThreadId: effectiveEmailCtx.threadId ?? null,
              emailInReplyTo: effectiveEmailCtx.inReplyTo ?? null,
              emailReferences: effectiveEmailCtx.references ?? null,
            }
          : data.draftAction
        : null;

      setTurnsForScope(requestScope, (prev) => [
        ...prev,
        {
          id: `a_${prev.length + 1}_${data.replyText.length}`,
          role: 'assistant',
          text: data.replyText,
          sources: data.sources,
          clarifyingQuestions: data.clarifyingQuestions ?? [],
          followUpSuggestions: data.followUpSuggestions ?? [],
          attachments: data.attachments ?? [],
          suggestedNextCommand: data.suggestedNextCommand ?? null,
          draftAction: mergedDraft,
          editedDraftText: mergedDraft?.draftText ?? '',
          editedEmailTo: mergedDraft?.emailTo ?? effectiveEmailCtx?.to ?? '',
          editedEmailCc: mergedDraft?.emailCc ?? effectiveEmailCtx?.cc ?? '',
          editedEmailSubject: mergedDraft?.emailSubject ?? effectiveEmailCtx?.subject ?? '',
          editedEmailMailboxSlot:
            mergedDraft?.emailMailboxSlot ?? effectiveEmailCtx?.mailboxSlot ?? 'primary',
          actionStatus: 'IDLE',
          unknownProducts: data.unknownProducts,
        },
      ]);
    } catch (err) {
      toast({
        title: 'AI Advisor error',
        description: err instanceof Error ? err.message : 'Unexpected error',
        type: 'error',
      });
    } finally {
      setAskingScope((prev) => (prev === requestScope ? null : prev));
    }
  };

  useEffect(() => {
    if (!isOpen) {
      if (typeof document !== 'undefined' && document.activeElement === inputRef.current) {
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
      if (req.emailContext) {
        setActiveEmailCtx(req.emailContext);
      }
      if (req.mode === 'ask' && (req.prompt?.trim() || (req.annotations && req.annotations.length > 0))) {
        void runAsk(
          req.prompt ?? '',
          req.requestedActionType,
          req.displayLabel,
          currentTurns,
          req.emailContext ?? activeEmailCtx,
          req.annotations
        );
      } else {
        inputRef.current?.focus({ preventScroll: true });
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, launchRequest]);

  const handleSubmitInput = () => {
    const trimmed = question.trim();
    if ((!trimmed && pendingAnnotations.length === 0) || isAsking) return;
    void runAsk(
      trimmed,
      undefined,
      undefined,
      turns,
      activeEmailCtx,
      pendingAnnotations.length > 0 ? pendingAnnotations : undefined
    );
  };

  const handleRemoveAnnotation = (id: string) => {
    const next = reindexAnnotations(pendingAnnotations.filter((a) => a.id !== id));
    setPendingAnnotations(next);
    highlightLayerRef.current?.syncVisuals(next);
  };

  const handleClearAnnotations = () => {
    setPendingAnnotations([]);
    highlightLayerRef.current?.syncVisuals([]);
    highlightLayerRef.current?.dismissFloating();
  };

  const handleApproveDraft = async (
    turn: AiAdvisorTurn,
    options?: { saveAsGmailDraft?: boolean; extras?: UnifiedGmailComposeExtras }
  ) => {
    if (!canDecide || !turn.draftAction || turn.actionStatus === 'EXECUTING') return;
    const finalText = (turn.editedDraftText ?? turn.draftAction.draftText).trim();
    if (!finalText) return;
    const saveAsDraft = Boolean(options?.saveAsGmailDraft);

    setTurns((prev) =>
      prev.map((t) => (t.id === turn.id ? { ...t, actionStatus: 'EXECUTING' } : t))
    );

    try {
      if (
        turn.draftAction.actionType === 'SEND_EXTERNAL_REPLY' &&
        turn.draftAction.channel === 'LINE_GROUP'
      ) {
        try {
          await navigator.clipboard.writeText(finalText);
        } catch {
          // ignore clipboard error
        }
      }

      const res = await executeDealAiAdvisorAction({
        dealId,
        actionType: turn.draftAction.actionType,
        draftText: finalText,
        originalDraftText: turn.draftAction.draftText,
        channel: turn.draftAction.channel,
        emailTo:
          turn.draftAction.channel === 'EMAIL'
            ? (turn.editedEmailTo ?? turn.draftAction.emailTo ?? '').trim()
            : null,
        emailCc:
          turn.draftAction.channel === 'EMAIL'
            ? (turn.editedEmailCc ?? turn.draftAction.emailCc ?? '').trim() || null
            : null,
        emailBcc: turn.draftAction.channel === 'EMAIL' ? options?.extras?.bcc || null : null,
        emailSubject:
          turn.draftAction.channel === 'EMAIL'
            ? (turn.editedEmailSubject ?? turn.draftAction.emailSubject ?? '').trim()
            : null,
        emailMailboxSlot:
          turn.draftAction.channel === 'EMAIL'
            ? (turn.editedEmailMailboxSlot ?? turn.draftAction.emailMailboxSlot ?? 'primary')
            : null,
        emailSenderMode:
          turn.draftAction.channel === 'EMAIL' ? options?.extras?.senderMode ?? null : null,
        emailThreadId: turn.draftAction.emailThreadId ?? null,
        emailInReplyTo: turn.draftAction.emailInReplyTo ?? null,
        emailReferences: turn.draftAction.emailReferences ?? null,
        signatureHtml:
          turn.draftAction.channel === 'EMAIL' ? options?.extras?.signatureHtml ?? null : null,
        signatureText:
          turn.draftAction.channel === 'EMAIL' ? options?.extras?.signatureText ?? null : null,
        attachments:
          turn.draftAction.channel === 'EMAIL' ? options?.extras?.attachments ?? null : null,
        saveAsGmailDraft: saveAsDraft,
        grade: turn.draftAction.grade,
        dueDateIso: turn.draftAction.dueDateIso,
        dueDateReason: turn.draftAction.dueDateReason,
      });

      if (!res.success) {
        setTurns((prev) =>
          prev.map((t) => (t.id === turn.id ? { ...t, actionStatus: 'IDLE' } : t))
        );
        toast({
          title: 'Action failed',
          description: res.error || 'Could not execute action.',
          type: 'error',
        });
        return;
      }

      setTurns((prev) =>
        prev.map((t) =>
          t.id === turn.id
            ? { ...t, actionStatus: 'DONE', actionNote: res.deliveryNote || 'Approved' }
            : t
        )
      );
      onActionExecuted?.({
        actionType: turn.draftAction.actionType,
        channel: turn.draftAction.channel ?? null,
        createdActivityLog: res.createdActivityLog,
        createdNote: res.createdNote,
        updatedDeal: res.updatedDeal,
      });
      if (turn.draftAction.actionType === 'SEND_EXTERNAL_REPLY' && !saveAsDraft) {
        if (turn.draftAction.channel === 'EMAIL') {
          clearPipelineCardChannelAlert(globalMutate, 'gmail', companyId, dealId);
        } else if (turn.draftAction.channel === 'WHATSAPP_COEX') {
          clearPipelineCardChannelAlert(globalMutate, 'whatsapp', companyId, dealId);
        }
      }
      toast({ title: res.deliveryNote || 'Action completed', type: 'success' });
    } catch (err) {
      setTurns((prev) =>
        prev.map((t) => (t.id === turn.id ? { ...t, actionStatus: 'IDLE' } : t))
      );
      toast({
        title: 'Action failed',
        description: err instanceof Error ? err.message : 'Unexpected error',
        type: 'error',
      });
    }
  };

  const removeUnknownPhraseLocally = (phrase: string) => {
    const lower = phrase.trim().toLowerCase();
    if (overview && onOverviewUpdated) {
      onOverviewUpdated({
        ...overview,
        unknownProducts: overview.unknownProducts.filter(
          (u) => u.rawPhrase.trim().toLowerCase() !== lower
        ),
      });
    }
    setTurns((prev) =>
      prev.map((t) =>
        t.unknownProducts
          ? {
              ...t,
              unknownProducts: t.unknownProducts.filter(
                (u) => u.rawPhrase.trim().toLowerCase() !== lower
              ),
            }
          : t
      )
    );
  };

  const turnUnknownProducts: AiOverviewUnknownProduct[] = [];
  const seenUnknowns = new Set<string>();
  for (const item of turns.flatMap((t) => t.unknownProducts ?? [])) {
    const key = item.rawPhrase.trim().toLowerCase();
    if (!key || seenUnknowns.has(key)) continue;
    seenUnknowns.add(key);
    turnUnknownProducts.push(item);
  }

  void isEmptyNewCard;

  const isLaunchingPrompt = Boolean(
    isOpen &&
      launchRequest &&
      launchRequest.mode !== 'resume' &&
      (launchRequest.prompt?.trim() || (launchRequest.annotations && launchRequest.annotations.length > 0))
  );

  const lastAssistantTurnId =
    [...turns].reverse().find((t) => t.role === 'assistant')?.id ?? null;

  const channelLabel =
    scope === 'gmail'
      ? 'Gmail'
      : scope === 'whatsapp'
        ? 'WhatsApp'
        : scope === 'line'
          ? 'LINE'
          : 'Activity';
  const scopedOverview =
    overview && (!overview.scope || overview.scope === scope) ? overview : null;

  return (
    <AiModeSlideContainer
      isOpen={isOpen}
      onClose={() => {
        highlightLayerRef.current?.dismissFloating();
        onClose();
      }}
      portalHostId="deal-panel-ai-companion-host"
      splitLayout
      title={dealTopic}
      scopeBadge={channelLabel}
      backAriaLabel={`Back to ${channelLabel}`}
      canReset={turns.length > 0}
      onReset={() => {
        setTurns([]);
        handleClearAnnotations();
      }}
      headerActions={
        hasPendingAiPlan && canDecide && onMarkHandled ? (
          <button
            type="button"
            disabled={isMarkingHandled}
            onClick={async () => {
              if (isMarkingHandled) return;
              setIsMarkingHandled(true);
              try {
                await onMarkHandled();
              } finally {
                setIsMarkingHandled(false);
              }
            }}
            title="Mark unread alert as handled without posting an action"
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#303134] hover:bg-[#3A3C40] border border-[#4A4D52] text-[11px] font-medium text-[#E8EAED] transition-colors cursor-pointer disabled:opacity-40"
          >
            {isMarkingHandled ? (
              <Loader2 className="w-3 h-3 animate-spin text-[#C7F33C]" />
            ) : (
              <Check className="w-3 h-3 text-[#C7F33C]" />
            )}
            <span>Mark handled</span>
          </button>
        ) : undefined
      }
      isEmpty={turns.length === 0}
      isThinking={isAsking || isLaunchingPrompt}
      scrollTrigger={turns.length}
      onStreamScroll={() => highlightLayerRef.current?.dismissFloating()}
      dockedOverview={
        scopedOverview ? (
          <AiOverviewShell
            variant="bubble"
            scopeBadge={scope === 'activity' ? null : channelLabel}
            content={scopedOverview}
            isLoading={false}
            onRefresh={onRefreshOverview ? () => void onRefreshOverview() : undefined}
            resetKey={`${dealId}:${scope}:docked`}
          />
        ) : undefined
      }
      wrapStream={(stream) => (
        <AiHighlightAnnotationLayer
          ref={highlightLayerRef}
          surface="advisor"
          highlightKey="crm-ai-mode-pin"
          annotations={pendingAnnotations}
          onChangeAnnotations={setPendingAnnotations}
          disabled={isAsking}
          className="flex flex-col gap-5 flex-1"
        >
          {stream}
        </AiHighlightAnnotationLayer>
      )}
      emptyState={
        <div className="my-auto flex flex-col items-center text-center px-4 py-6 gap-3">
          <GeminiIcon className="w-6 h-6 text-[#8AB4F8]" />
          <div className="space-y-1 max-w-sm">
            <h3 className="text-[14.5px] font-medium text-[#E8EAED]">
              Ask anything about {channelLabel}
            </h3>
            <p className="text-[12.5px] text-[#9AA0A6] leading-relaxed">
              Isolated to this {channelLabel} channel — highlight text above to pin questions or ask AI to summarize or draft replies.
            </p>
          </div>
        </div>
      }
      bottomDock={
        <DrawerChatDock
          inputRef={inputRef}
          topBanner={
            <AiAnnotationChipBar
              annotations={pendingAnnotations}
              onRemove={handleRemoveAnnotation}
              onClearAll={handleClearAnnotations}
            />
          }
          value={question}
          onChange={setQuestion}
          onSubmit={handleSubmitInput}
          allowEmptySubmit={pendingAnnotations.length > 0}
          isSending={isAsking}
          placeholder={
            pendingAnnotations.length > 0
              ? 'Add an optional note or press Enter to ask about pinned highlights...'
              : 'Ask anything, highlight text to pin, or tell AI how to reply...'
          }
          sendTitle="Send (Enter)"
          sendAriaLabel="Send message"
        />
      }
    >
      <div className="flex flex-col gap-6">
        {turns.map((turn) => {
          const isEmailDraft =
            turn.draftAction?.actionType === 'SEND_EXTERNAL_REPLY' &&
            turn.draftAction?.channel === 'EMAIL';
          const isLatestAssistant = turn.id === lastAssistantTurnId;

          return (
            <div
              key={turn.id}
              className={`flex flex-col gap-3 ${
                turn.role === 'user' ? 'items-end' : 'items-start'
              }`}
            >
              {turn.role === 'user' ? (
                <div
                  data-annotation-ignore="true"
                  className="max-w-[88%] rounded-[20px] rounded-tr-[6px] bg-[#28292C] px-4 py-2.5 text-[14px] text-[#E8EAED] leading-relaxed whitespace-pre-wrap"
                >
                  <AiTurnAnnotationBadges annotations={turn.annotations} />
                  {turn.text ? <div>{turn.text}</div> : null}
                </div>
              ) : (
                <div className="w-full flex flex-col gap-3.5">
                  <div data-annotation-turn-id={turn.id}>
                    <AiModeFormattedText text={turn.text} sources={turn.sources} />
                  </div>

                  <AiModeMediaGallery attachments={turn.attachments} />

                  {turn.clarifyingQuestions && turn.clarifyingQuestions.length > 0 && (
                    <div
                      data-annotation-ignore="true"
                      className="rounded-2xl bg-[#252728] px-4 py-3 flex flex-col gap-1.5"
                    >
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

                  {isLatestAssistant &&
                    !isAsking &&
                    turn.followUpSuggestions &&
                    turn.followUpSuggestions.length > 0 && (
                      <div
                        data-annotation-ignore="true"
                        className="flex flex-wrap items-center gap-1.5 pt-0.5"
                      >
                        {turn.followUpSuggestions.map((suggestion, sIdx) => (
                          <button
                            key={sIdx}
                            type="button"
                            onClick={() => void runAsk(suggestion)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#28292C] hover:bg-[#35373A] border border-[#3C4043] hover:border-[#8AB4F8]/50 text-[12px] text-[#D8DBE0] hover:text-white transition-colors cursor-pointer text-left"
                          >
                            <CornerDownRight className="w-3 h-3 text-[#8AB4F8] shrink-0" />
                            <span>{suggestion}</span>
                          </button>
                        ))}
                      </div>
                    )}

                  {turn.draftAction && turn.actionStatus !== 'DISMISSED' && (
                    <div data-annotation-ignore="true">
                      {isEmailDraft ? (
                        <UnifiedGmailComposer
                          mode="reply"
                          replyTo={turn.editedEmailTo ?? turn.draftAction.emailTo ?? ''}
                          onReplyToChange={(val) =>
                            setTurns((prev) =>
                              prev.map((t) => (t.id === turn.id ? { ...t, editedEmailTo: val } : t))
                            )
                          }
                          replyCc={turn.editedEmailCc ?? turn.draftAction.emailCc ?? ''}
                          onReplyCcChange={(val) =>
                            setTurns((prev) =>
                              prev.map((t) => (t.id === turn.id ? { ...t, editedEmailCc: val } : t))
                            )
                          }
                          showCc={Boolean((turn.editedEmailCc ?? turn.draftAction.emailCc ?? '').trim())}
                          replySubject={turn.editedEmailSubject ?? turn.draftAction.emailSubject ?? ''}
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
                          draftBodyTh={
                            turn.editedDraftTextTh !== undefined
                              ? turn.editedDraftTextTh
                              : turn.draftAction.draftTextTh ?? null
                          }
                          onDraftBodyThChange={(val) =>
                            setTurns((prev) =>
                              prev.map((t) =>
                                t.id === turn.id ? { ...t, editedDraftTextTh: val } : t
                              )
                            )
                          }
                          emailSubjectTh={
                            turn.editedEmailSubjectTh !== undefined
                              ? turn.editedEmailSubjectTh
                              : turn.draftAction.emailSubjectTh ?? null
                          }
                          onEmailSubjectThChange={(val) =>
                            setTurns((prev) =>
                              prev.map((t) =>
                                t.id === turn.id ? { ...t, editedEmailSubjectTh: val } : t
                              )
                            )
                          }
                          rows={6}
                          isSending={turn.actionStatus === 'EXECUTING'}
                          isDone={turn.actionStatus === 'DONE' || !canDecide}
                          doneNote={turn.actionNote || (!canDecide ? 'Read-only' : 'Sent')}
                          primaryActionLabel="Send via Gmail"
                          {...createDealEmailBilingualHandlers({
                            dealId,
                            dealTopic,
                            getEnglishBody: () =>
                              turn.editedDraftText ?? turn.draftAction?.draftText ?? '',
                            getEnglishSubject: () =>
                              turn.editedEmailSubject ?? turn.draftAction?.emailSubject ?? '',
                            onSubjectEnSynced: (nextSubj) =>
                              setTurns((prev) =>
                                prev.map((t) =>
                                  t.id === turn.id ? { ...t, editedEmailSubject: nextSubj } : t
                                )
                              ),
                          })}
                          onSyncDirtyChange={(dirty) =>
                            setTurns((prev) =>
                              prev.map((t) => (t.id === turn.id ? { ...t, isThaiDirty: dirty } : t))
                            )
                          }
                          onAiDraft={async ({ instruction, refineMode }) => {
                            const res = await draftAccountGmailWithAiAction({
                              companyId,
                              dealId,
                              mode: 'reply',
                              instruction,
                              currentDraft:
                                (turn.editedDraftText ?? turn.draftAction?.draftText ?? '').trim() ||
                                null,
                              refineMode: refineMode ?? null,
                              recipientEmail:
                                (turn.editedEmailTo ?? turn.draftAction?.emailTo ?? '').trim() ||
                                null,
                              threadSubject:
                                (
                                  turn.editedEmailSubject ??
                                  turn.draftAction?.emailSubject ??
                                  ''
                                ).trim() || null,
                            });
                            if (!res.success || !res.data) {
                              throw new Error(res.error || 'Could not draft email with AI');
                            }
                            return {
                              subject: res.data.subject,
                              subjectTh: res.data.subjectTh,
                              bodyEn: res.data.bodyEn,
                              bodyTh: res.data.bodyTh,
                            };
                          }}
                          onSaveDraft={async (extras) => {
                            await handleApproveDraft(turn, { saveAsGmailDraft: true, extras });
                            return { saved: true, note: 'Saved to Gmail Drafts' };
                          }}
                          onDiscard={() =>
                            setTurns((prev) =>
                              prev.map((t) =>
                                t.id === turn.id ? { ...t, actionStatus: 'DISMISSED' } : t
                              )
                            )
                          }
                          onSubmit={(e, extras) => {
                            e.preventDefault();
                            void handleApproveDraft(turn, { extras });
                          }}
                        />
                      ) : (
                        <AiModeDraftActionCard
                          badgeLabel={actionBadgeLabel(turn.draftAction)}
                          draftText={turn.editedDraftText ?? turn.draftAction.draftText}
                          onChangeDraftText={(val) =>
                            setTurns((prev) =>
                              prev.map((t) =>
                                t.id === turn.id ? { ...t, editedDraftText: val } : t
                              )
                            )
                          }
                          approveDisabled={Boolean(turn.isThaiDirty)}
                          customEditor={
                            turn.draftAction.actionType === 'SEND_EXTERNAL_REPLY' ? (
                              <BilingualDraftEditor
                                dealId={dealId}
                                dealTopic={dealTopic}
                                channel={
                                  turn.draftAction.channel === 'WHATSAPP_COEX'
                                    ? 'WHATSAPP_COEX'
                                    : 'LINE_GROUP'
                                }
                                draftText={turn.editedDraftText ?? turn.draftAction.draftText}
                                onChangeDraftText={(val) =>
                                  setTurns((prev) =>
                                    prev.map((t) =>
                                      t.id === turn.id ? { ...t, editedDraftText: val } : t
                                    )
                                  )
                                }
                                draftTextTh={
                                  turn.editedDraftTextTh !== undefined
                                    ? turn.editedDraftTextTh
                                    : turn.draftAction.draftTextTh ?? null
                                }
                                onChangeDraftTextTh={(val) =>
                                  setTurns((prev) =>
                                    prev.map((t) =>
                                      t.id === turn.id ? { ...t, editedDraftTextTh: val } : t
                                    )
                                  )
                                }
                                rows={5}
                                disabled={
                                  turn.actionStatus === 'DONE' ||
                                  !canDecide ||
                                  turn.actionStatus === 'EXECUTING'
                                }
                                onSyncDirtyChange={(dirty) =>
                                  setTurns((prev) =>
                                    prev.map((t) =>
                                      t.id === turn.id ? { ...t, isThaiDirty: dirty } : t
                                    )
                                  )
                                }
                              />
                            ) : undefined
                          }
                          rows={turn.draftAction.actionType === 'SEND_EXTERNAL_REPLY' ? 5 : 4}
                          canApprove={canDecide}
                          isExecuting={turn.actionStatus === 'EXECUTING'}
                          isDone={turn.actionStatus === 'DONE'}
                          doneNote={turn.actionNote}
                          approveLabel={approveButtonLabel(turn.draftAction)}
                          onApprove={() => void handleApproveDraft(turn)}
                          onDismiss={() =>
                            setTurns((prev) =>
                              prev.map((t) =>
                                t.id === turn.id ? { ...t, actionStatus: 'DISMISSED' } : t
                              )
                            )
                          }
                        />
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Shared Product Brain Clarification */}
      {turnUnknownProducts.length > 0 && canDecide && (
        <DealUnknownProductsMapper
          dealId={dealId}
          companyId={companyId}
          companyName={companyName}
          unknownProducts={turnUnknownProducts}
          variant="advisor"
          onResolvedPhrase={removeUnknownPhraseLocally}
          onAfterMapSaved={() => void onRefreshOverview?.()}
          toast={toast}
        />
      )}
    </AiModeSlideContainer>
  );
}
