'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  CalendarClock,
  Check,
  ListTodo,
  Loader2,
  MessageSquarePlus,
  Search,
  Send,
  X,
} from 'lucide-react';
import {
  askDealAiAdvisor,
  executeDealAiAdvisorAction,
  getCatalogOptionsForAiProductMapping,
  resolveDealUnknownProductTerm,
} from '@/lib/actions/ai-agent';
import {
  parseAdvisorSlashCommand,
  type AdvisorSlashCommandName,
} from '@/lib/ai-agent/slash-commands';
import { buildSmartOverviewChips } from '@/lib/ai-agent/overview-chips';
import { expandThaiCosmeticSearchText } from '@/lib/ai-agent/product-brain-policy';
import { FlatSelect } from '@/components/ui/FormControls';
import { GeminiIcon } from '@/components/ui/GeminiIcon';
import { DrawerChatDock } from '@/components/ui/DrawerChatDock';
import {
  AiModeDraftActionCard,
  AiModeFormattedText,
  AiModeSlideContainer,
} from '@/components/ui/AiModeSlideShell';
import type {
  AiAdvisorActionType,
  AiAdvisorDraftAction,
  AiOverviewSourceKind,
  AiOverviewUnknownProduct,
  CatalogProductPickerOption,
  DealAiOverviewDTO,
} from '@/lib/ai-agent/types';

export interface AiAdvisorEmailContext {
  to: string;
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
  sources?: AiOverviewSourceKind[];
  clarifyingQuestions?: string[];
  suggestedNextCommand?: AdvisorSlashCommandName | null;
  draftAction?: AiAdvisorDraftAction | null;
  editedDraftText?: string;
  editedEmailTo?: string;
  editedEmailSubject?: string;
  editedEmailMailboxSlot?: 'primary' | 'secondary';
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
  emailContext?: AiAdvisorEmailContext;
}

export interface DealAiAdvisorDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  dealId: string;
  dealTopic: string;
  companyId?: string | null;
  companyName?: string | null;
  overview: DealAiOverviewDTO | null;
  canDecide: boolean;
  hasPendingAiPlan?: boolean;
  isEmptyNewCard?: boolean;
  turns: AiAdvisorTurn[];
  setTurns: React.Dispatch<React.SetStateAction<AiAdvisorTurn[]>>;
  launchRequest: AiAdvisorLaunchRequest | null;
  onLaunchHandled: () => void;
  onRefreshOverview?: () => Promise<void>;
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

function actionTypeIcon(actionType: AiAdvisorActionType, className = 'w-3.5 h-3.5') {
  switch (actionType) {
    case 'SEND_EXTERNAL_REPLY':
      return <Send className={className} />;
    case 'LOG_ACTIVITY':
      return <MessageSquarePlus className={className} />;
    case 'CREATE_TODO':
      return <ListTodo className={className} />;
    case 'SET_DUE_DATE':
      return <CalendarClock className={className} />;
  }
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

function suggestedNextActionMeta(cmd: AdvisorSlashCommandName): {
  label: string;
  actionType: AiAdvisorActionType;
  prompt: string;
} {
  switch (cmd) {
    case 'reply':
      return {
        label: 'Draft customer reply',
        actionType: 'SEND_EXTERNAL_REPLY',
        prompt: 'ช่วยร่างข้อความตอบกลับลูกค้าจากข้อมูลที่คุยกันล่าสุดให้พร้อมส่ง',
      };
    case 'activity':
      return {
        label: 'Save to Activity',
        actionType: 'LOG_ACTIVITY',
        prompt: 'ช่วยสรุปความคืบหน้าล่าสุดเป็นบันทึก Activity สั้นกระชับ',
      };
    case 'todo':
      return {
        label: 'Create To-Do',
        actionType: 'CREATE_TODO',
        prompt: 'ช่วยสร้างรายการ To-Do ที่ต้องทำต่อจากเรื่องที่คุยกัน',
      };
    case 'due':
      return {
        label: 'Set follow-up date',
        actionType: 'SET_DUE_DATE',
        prompt: 'ช่วยแนะนำและตั้งวันติดตามงาน (Due Date) ที่เหมาะสม',
      };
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
  companyId,
  companyName,
  overview,
  canDecide,
  hasPendingAiPlan = false,
  isEmptyNewCard = false,
  turns,
  setTurns,
  launchRequest,
  onLaunchHandled,
  onRefreshOverview,
  onOverviewUpdated,
  onActionExecuted,
  toast,
}: DealAiAdvisorDrawerProps) {
  const [question, setQuestion] = useState('');
  const [isAsking, setIsAsking] = useState(false);

  // Shared Product Brain mapper state
  const [mappingPhrase, setMappingPhrase] = useState<string | null>(null);
  const [catalogOptions, setCatalogOptions] = useState<CatalogProductPickerOption[]>([]);
  const [isLoadingCatalog, setIsLoadingCatalog] = useState(false);
  const [catalogSearch, setCatalogSearch] = useState('');
  const [selectedProductId, setSelectedProductId] = useState('');
  const [selectedVariantId, setSelectedVariantId] = useState('');
  const [mappingScope, setMappingScope] = useState<'GLOBAL' | 'CUSTOMER'>('GLOBAL');
  const [resolvingPhrase, setResolvingPhrase] = useState<string | null>(null);

  const inputRef = useRef<HTMLTextAreaElement>(null);
  const lastDispatchedLaunchIdRef = useRef<number>(0);

  const runAsk = async (
    rawPrompt: string,
    requestedActionType?: AiAdvisorActionType,
    displayLabel?: string,
    snapshotTurns: AiAdvisorTurn[] = turns,
    emailContext?: AiAdvisorEmailContext
  ) => {
    const trimmed = rawPrompt.trim();
    if (!trimmed) return;

    const parsedSlash = parseAdvisorSlashCommand(trimmed);
    const effectiveActionType = requestedActionType ?? parsedSlash.actionType ?? undefined;
    const userText = displayLabel || trimmed;
    const baseSeq = snapshotTurns.length + 1;
    const userTurnId = `u_${baseSeq}_${userText.length}`;

    const overviewSeed =
      snapshotTurns.length === 0 && overview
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

    setTurns((prev) => [...prev, { id: userTurnId, role: 'user', text: userText }]);
    setQuestion('');
    setIsAsking(true);

    try {
      const res = await askDealAiAdvisor({
        dealId,
        question: trimmed,
        history: historySnapshot,
        requestedActionType: effectiveActionType,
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
        ? emailContext && data.draftAction.actionType === 'SEND_EXTERNAL_REPLY'
          ? {
              ...data.draftAction,
              channel: 'EMAIL',
              emailTo: data.draftAction.emailTo || emailContext.to,
              emailSubject: data.draftAction.emailSubject || emailContext.subject,
              emailMailboxSlot: emailContext.mailboxSlot,
              emailThreadId: emailContext.threadId ?? null,
              emailInReplyTo: emailContext.inReplyTo ?? null,
              emailReferences: emailContext.references ?? null,
            }
          : data.draftAction
        : null;

      setTurns((prev) => [
        ...prev,
        {
          id: `a_${prev.length + 1}_${data.replyText.length}`,
          role: 'assistant',
          text: data.replyText,
          sources: data.sources,
          clarifyingQuestions: data.clarifyingQuestions ?? [],
          suggestedNextCommand: data.suggestedNextCommand ?? null,
          draftAction: mergedDraft,
          editedDraftText: mergedDraft?.draftText ?? '',
          editedEmailTo: mergedDraft?.emailTo ?? emailContext?.to ?? '',
          editedEmailSubject: mergedDraft?.emailSubject ?? emailContext?.subject ?? '',
          editedEmailMailboxSlot:
            mergedDraft?.emailMailboxSlot ?? emailContext?.mailboxSlot ?? 'primary',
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
      setIsAsking(false);
    }
  };

  useEffect(() => {
    if (!isOpen || !launchRequest) return;
    if (launchRequest.id === lastDispatchedLaunchIdRef.current) return;
    lastDispatchedLaunchIdRef.current = launchRequest.id;

    const req = launchRequest;
    const currentTurns = turns;

    queueMicrotask(() => {
      onLaunchHandled();
      if (req.mode === 'ask' && req.prompt?.trim()) {
        void runAsk(
          req.prompt,
          req.requestedActionType,
          req.displayLabel,
          currentTurns,
          req.emailContext
        );
      } else {
        inputRef.current?.focus();
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, launchRequest]);

  const handleSubmitInput = () => {
    const trimmed = question.trim();
    if (!trimmed || isAsking) return;
    void runAsk(trimmed);
  };

  const handleApproveDraft = async (turn: AiAdvisorTurn) => {
    if (!canDecide || !turn.draftAction || turn.actionStatus === 'EXECUTING') return;
    const finalText = (turn.editedDraftText ?? turn.draftAction.draftText).trim();
    if (!finalText) return;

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
        emailSubject:
          turn.draftAction.channel === 'EMAIL'
            ? (turn.editedEmailSubject ?? turn.draftAction.emailSubject ?? '').trim()
            : null,
        emailMailboxSlot:
          turn.draftAction.channel === 'EMAIL'
            ? (turn.editedEmailMailboxSlot ?? turn.draftAction.emailMailboxSlot ?? 'primary')
            : null,
        emailThreadId: turn.draftAction.emailThreadId ?? null,
        emailInReplyTo: turn.draftAction.emailInReplyTo ?? null,
        emailReferences: turn.draftAction.emailReferences ?? null,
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

  const handleOpenProductMapper = async (rawPhrase: string) => {
    setMappingPhrase(rawPhrase);
    setCatalogSearch(rawPhrase);
    setSelectedProductId('');
    setSelectedVariantId('');
    setMappingScope('GLOBAL');

    if (catalogOptions.length === 0 && !isLoadingCatalog) {
      setIsLoadingCatalog(true);
      try {
        const res = await getCatalogOptionsForAiProductMapping();
        if (res.success && res.data) {
          setCatalogOptions(res.data);
        }
      } finally {
        setIsLoadingCatalog(false);
      }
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

  const handleSaveProductMapping = async () => {
    if (!mappingPhrase || !selectedProductId || resolvingPhrase) return;
    setResolvingPhrase(mappingPhrase);
    try {
      const res = await resolveDealUnknownProductTerm({
        dealId,
        rawPhrase: mappingPhrase,
        decision: 'MAP_TO_PRODUCT',
        productId: selectedProductId,
        variantId: selectedVariantId || null,
        scope: mappingScope,
      });
      if (!res.success) {
        toast({ title: 'Failed to save product mapping', description: res.error, type: 'error' });
        return;
      }
      removeUnknownPhraseLocally(mappingPhrase);
      setMappingPhrase(null);
      toast({
        title: 'Saved to Shared AI Product Memory',
        description: 'Both AI Advisor and AI Quick Quote now recognize this term.',
        type: 'success',
      });
      void onRefreshOverview?.();
    } finally {
      setResolvingPhrase(null);
    }
  };

  const handleDismissNotOurProduct = async (rawPhrase: string) => {
    if (resolvingPhrase) return;
    setResolvingPhrase(rawPhrase);
    try {
      const res = await resolveDealUnknownProductTerm({
        dealId,
        rawPhrase,
        decision: 'NOT_OUR_PRODUCT',
      });
      if (!res.success) {
        toast({ title: 'Could not dismiss term', description: res.error, type: 'error' });
        return;
      }
      removeUnknownPhraseLocally(rawPhrase);
      if (mappingPhrase === rawPhrase) setMappingPhrase(null);
      toast({
        title: 'Marked as non-catalog product',
        description: `"${rawPhrase}" will not be saved to Product Memory.`,
        type: 'info',
      });
    } finally {
      setResolvingPhrase(null);
    }
  };

  const filteredCatalog = catalogOptions
    .filter((p) => {
      const q = catalogSearch.trim().toLowerCase();
      if (!q) return true;
      const expandedTokens = expandThaiCosmeticSearchText(q)
        .split(/\s+/)
        .filter((tok) => tok.length >= 2);
      const target = [p.productName, p.brand || '', ...p.variants.map((v) => v.formula)]
        .join(' ')
        .toLowerCase();
      return target.includes(q) || expandedTokens.some((tok) => target.includes(tok));
    })
    .slice(0, 12);

  const selectedProductObj = catalogOptions.find((p) => p.productId === selectedProductId) || null;

  const turnUnknownProducts: AiOverviewUnknownProduct[] = [];
  const seenUnknowns = new Set<string>();
  for (const item of turns.flatMap((t) => t.unknownProducts ?? [])) {
    const key = item.rawPhrase.trim().toLowerCase();
    if (!key || seenUnknowns.has(key)) continue;
    seenUnknowns.add(key);
    turnUnknownProducts.push(item);
  }

  const hasCustomerChat = Boolean(
    overview?.sourcePreviews.some((s) => s.senderType === 'CUSTOMER')
  );
  const smartChips = buildSmartOverviewChips({
    hasPendingAiPlan,
    hasCustomerChat,
    hasInteractiveChat: Boolean(overview?.hasInteractiveChat),
    activeInteractiveChannel: overview?.activeInteractiveChannel ?? null,
    riskLevel: overview?.riskLevel ?? 'NONE',
    isEmptyNewCard,
  });

  const isLaunchingPrompt = Boolean(
    isOpen && launchRequest && launchRequest.mode !== 'resume' && launchRequest.prompt?.trim()
  );

  return (
    <AiModeSlideContainer
      isOpen={isOpen}
      onClose={onClose}
      portalHostId="deal-panel-slide-host"
      title={dealTopic}
      backAriaLabel="Back to Activity"
      canReset={turns.length > 0}
      onReset={() => setTurns([])}
      isEmpty={turns.length === 0}
      isThinking={isAsking || isLaunchingPrompt}
      scrollTrigger={turns.length}
      emptyState={
        <div className="my-auto flex flex-col items-center text-center px-4 py-8 gap-3">
          <GeminiIcon className="w-7 h-7 text-[#8AB4F8]" />
          <div className="space-y-1.5 max-w-sm">
            <h3 className="text-[15px] font-medium text-[#E8EAED]">
              Ask anything about this deal
            </h3>
            <p className="text-[13px] text-[#9AA0A6] leading-relaxed">
              Ask follow-ups, check catalog specs, verify quotations, or tell AI what to reply.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
            {smartChips.map((chip) => (
              <button
                key={chip.id}
                type="button"
                onClick={() => void runAsk(chip.prompt, chip.actionType, chip.label)}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-medium bg-[#28292C] hover:bg-[#323438] text-[#E8EAED] transition-colors cursor-pointer"
              >
                {actionTypeIcon(chip.actionType, 'w-3.5 h-3.5 text-[#8AB4F8]')}
                <span>{chip.label}</span>
              </button>
            ))}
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
          placeholder="Ask anything..."
          sendTitle="Send (Enter)"
          sendAriaLabel="Send message"
          topBanner={
            smartChips.length > 0 ? (
              <div className="flex flex-wrap items-center gap-1.5 px-0.5">
                {smartChips.slice(0, 3).map((chip) => (
                  <button
                    key={chip.id}
                    type="button"
                    disabled={isAsking}
                    onClick={() => void runAsk(chip.prompt, chip.actionType, chip.label)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium bg-[#28292C] hover:bg-[#3A3B3C] border border-[#3A3B3C] text-slate-300 hover:text-white transition-colors cursor-pointer disabled:opacity-40"
                  >
                    {actionTypeIcon(chip.actionType, 'w-3 h-3 text-[#8AB4F8]')}
                    <span>{chip.label}</span>
                  </button>
                ))}
              </div>
            ) : undefined
          }
        />
      }
    >
      {turns.map((turn) => {
        const nextActionMeta =
          turn.suggestedNextCommand && !turn.draftAction
            ? suggestedNextActionMeta(turn.suggestedNextCommand)
            : null;
        const isEmailDraft =
          turn.draftAction?.actionType === 'SEND_EXTERNAL_REPLY' &&
          turn.draftAction?.channel === 'EMAIL';

        return (
          <div
            key={turn.id}
            className={`flex flex-col gap-3 ${
              turn.role === 'user' ? 'items-end' : 'items-start'
            }`}
          >
            {turn.role === 'user' ? (
              <div className="max-w-[85%] rounded-[20px] rounded-tr-[6px] bg-[#28292C] px-4 py-2.5 text-[14px] text-[#E8EAED] leading-relaxed whitespace-pre-wrap">
                {turn.text}
              </div>
            ) : (
              <div className="w-full flex flex-col gap-3.5">
                <AiModeFormattedText text={turn.text} sources={turn.sources} />

                {turn.clarifyingQuestions && turn.clarifyingQuestions.length > 0 && (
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

                {nextActionMeta && (
                  <div className="flex items-center">
                    <button
                      type="button"
                      disabled={isAsking}
                      onClick={() =>
                        void runAsk(
                          nextActionMeta.prompt,
                          nextActionMeta.actionType,
                          nextActionMeta.label
                        )
                      }
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#28292C] hover:bg-[#323438] text-xs font-medium text-[#8AB4F8] transition-colors cursor-pointer disabled:opacity-40"
                    >
                      {actionTypeIcon(nextActionMeta.actionType, 'w-3.5 h-3.5')}
                      <span>{nextActionMeta.label}</span>
                    </button>
                  </div>
                )}

                {turn.draftAction && turn.actionStatus !== 'DISMISSED' && (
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
                    emailConfig={
                      isEmailDraft
                        ? {
                            to: turn.editedEmailTo ?? turn.draftAction.emailTo ?? '',
                            onChangeTo: (val) =>
                              setTurns((prev) =>
                                prev.map((t) =>
                                  t.id === turn.id ? { ...t, editedEmailTo: val } : t
                                )
                              ),
                            subject:
                              turn.editedEmailSubject ?? turn.draftAction.emailSubject ?? '',
                            onChangeSubject: (val) =>
                              setTurns((prev) =>
                                prev.map((t) =>
                                  t.id === turn.id ? { ...t, editedEmailSubject: val } : t
                                )
                              ),
                            mailboxSlot: turn.editedEmailMailboxSlot ?? 'primary',
                            onChangeMailboxSlot: (slot) =>
                              setTurns((prev) =>
                                prev.map((t) =>
                                  t.id === turn.id
                                    ? { ...t, editedEmailMailboxSlot: slot }
                                    : t
                                )
                              ),
                          }
                        : undefined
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
        );
      })}

      {/* Shared Product Brain Clarification */}
      {turnUnknownProducts.length > 0 && canDecide && (
        <div className="flex flex-col gap-2">
          {turnUnknownProducts.map((item) => {
            const isMappingThis = mappingPhrase === item.rawPhrase;
            const isBusy = resolvingPhrase === item.rawPhrase;
            return (
              <div
                key={item.rawPhrase}
                className="rounded-2xl bg-[#28292C] px-3.5 py-3 flex flex-col gap-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs text-[#D2D5DA] min-w-0">
                    <span className="text-[#9AA0A6]">Not in Product Catalog: </span>
                    <span className="font-semibold text-[#E8EAED]">
                      &ldquo;{item.rawPhrase}&rdquo;
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleOpenProductMapper(item.rawPhrase)}
                      className="px-2.5 py-1 rounded-full text-[11px] font-medium bg-[#35373A] hover:bg-[#424549] text-[#E8EAED] cursor-pointer disabled:opacity-40"
                    >
                      Map to Catalog
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleDismissNotOurProduct(item.rawPhrase)}
                      className="px-2.5 py-1 rounded-full text-[11px] font-medium text-[#9AA0A6] hover:text-[#E8EAED] hover:bg-[#35373A] cursor-pointer disabled:opacity-40"
                    >
                      Not our product
                    </button>
                  </div>
                </div>

                {isMappingThis && (
                  <div className="pt-2 flex flex-col gap-2">
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-[#9AA0A6] absolute left-2.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={catalogSearch}
                        onChange={(e) => setCatalogSearch(e.target.value)}
                        placeholder="Search SB Interlab product catalog..."
                        className="w-full bg-[#1F2023] border border-[#3C4043] rounded-xl pl-8 pr-7 py-1.5 text-xs text-[#E8EAED] placeholder:text-[#9AA0A6] focus:outline-none focus:border-[#C7F33C]"
                      />
                      {catalogSearch && (
                        <button
                          type="button"
                          onClick={() => setCatalogSearch('')}
                          aria-label="Clear search"
                          className="absolute right-2 top-1/2 -translate-y-1/2 text-[#9AA0A6] hover:text-[#E8EAED] cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>

                    {isLoadingCatalog ? (
                      <div className="py-3 flex items-center justify-center gap-2 text-xs text-[#9AA0A6]">
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>Loading catalog...</span>
                      </div>
                    ) : (
                      <div className="max-h-36 overflow-y-auto flex flex-col gap-1 custom-scrollbar">
                        {filteredCatalog.length === 0 ? (
                          <span className="text-[11px] text-[#9AA0A6] py-2 text-center">
                            No matching products in catalog
                          </span>
                        ) : (
                          filteredCatalog.map((prod) => {
                            const active = selectedProductId === prod.productId;
                            return (
                              <button
                                key={prod.productId}
                                type="button"
                                onClick={() => {
                                  setSelectedProductId(prod.productId);
                                  setSelectedVariantId(
                                    prod.variants.length === 1 ? prod.variants[0].id : ''
                                  );
                                }}
                                className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                                  active
                                    ? 'bg-[#35373A] text-white border border-[#C7F33C]/70'
                                    : 'bg-[#1F2023] text-[#D2D5DA] hover:bg-[#303134] border border-transparent'
                                }`}
                              >
                                <span className="truncate font-medium">
                                  {prod.productName}
                                </span>
                                {prod.cartonQuantity && (
                                  <span className="text-[10px] text-[#9AA0A6] shrink-0">
                                    {prod.cartonQuantity}/ctn
                                  </span>
                                )}
                              </button>
                            );
                          })
                        )}
                      </div>
                    )}

                    {selectedProductObj && selectedProductObj.variants.length > 1 && (
                      <FlatSelect
                        compact
                        value={selectedVariantId}
                        onChange={setSelectedVariantId}
                        ariaLabel="Select product formula"
                        options={[
                          { value: '', label: 'All formulas (product-level)' },
                          ...selectedProductObj.variants.map((v) => ({
                            value: v.id,
                            label: `${v.formula}${v.price > 0 ? ` (฿${v.price})` : ''}`,
                          })),
                        ]}
                      />
                    )}

                    <div className="flex items-center justify-between gap-2 pt-1">
                      {companyId ? (
                        <div className="flex items-center gap-1 text-[11px]">
                          <button
                            type="button"
                            onClick={() => setMappingScope('GLOBAL')}
                            className={`px-2 py-0.5 rounded-md cursor-pointer ${
                              mappingScope === 'GLOBAL'
                                ? 'bg-[#35373A] text-[#E8EAED] font-medium'
                                : 'text-[#9AA0A6]'
                            }`}
                          >
                            Global
                          </button>
                          <button
                            type="button"
                            onClick={() => setMappingScope('CUSTOMER')}
                            className={`px-2 py-0.5 rounded-md cursor-pointer ${
                              mappingScope === 'CUSTOMER'
                                ? 'bg-[#35373A] text-[#E8EAED] font-medium'
                                : 'text-[#9AA0A6]'
                            }`}
                          >
                            {companyName || 'This customer'}
                          </button>
                        </div>
                      ) : (
                        <span className="text-[10px] text-[#9AA0A6]">
                          Shared with AI Quick Quote
                        </span>
                      )}

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setMappingPhrase(null)}
                          className="px-2.5 py-1 rounded-full text-[11px] text-[#9AA0A6] hover:text-[#E8EAED] cursor-pointer"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          disabled={!selectedProductId || isBusy}
                          onClick={() => void handleSaveProductMapping()}
                          className="px-3 py-1 rounded-full text-[11px] font-semibold bg-[#C7F33C] text-black inline-flex items-center gap-1 cursor-pointer disabled:opacity-40"
                        >
                          {isBusy ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Check className="w-3 h-3" />
                          )}
                          <span>Save</span>
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </AiModeSlideContainer>
  );
}
