'use client';

import React, { useState, useRef, useEffect } from 'react';
import Image from 'next/image';
import {
  ArrowUp,
  CalendarClock,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  FileText,
  ListTodo,
  Loader2,
  MessageSquarePlus,
  Package,
  RefreshCw,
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
  ADVISOR_SLASH_COMMANDS,
  applyAdvisorSlashCommand,
  getAdvisorSlashMenuState,
  parseAdvisorSlashCommand,
  type AdvisorSlashCommandName,
} from '@/lib/ai-agent/slash-commands';
import { expandThaiCosmeticSearchText } from '@/lib/ai-agent/product-brain-policy';
import type {
  AiAdvisorActionType,
  AiAdvisorDraftAction,
  AiOverviewSourceKind,
  AiOverviewUnknownProduct,
  CatalogProductPickerOption,
  DealAiOverviewDTO,
} from '@/lib/ai-agent/types';

export interface DealAiOverviewCardProps {
  dealId: string;
  companyId?: string | null;
  companyName?: string | null;
  overview: DealAiOverviewDTO | null;
  isLoading: boolean;
  canDecide: boolean;
  hasPendingAiPlan?: boolean;
  onMarkHandled?: () => Promise<void>;
  onRefreshOverview: () => Promise<void>;
  onOverviewUpdated: (next: DealAiOverviewDTO) => void;
  onActionExecuted?: (result: {
    actionType: AiAdvisorActionType;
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

interface AdvisorTurn {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  sources?: AiOverviewSourceKind[];
  clarifyingQuestions?: string[];
  suggestedNextCommand?: AdvisorSlashCommandName | null;
  draftAction?: AiAdvisorDraftAction | null;
  editedDraftText?: string;
  actionStatus?: 'IDLE' | 'EXECUTING' | 'DONE' | 'DISMISSED';
  actionNote?: string | null;
  unknownProducts?: AiOverviewUnknownProduct[];
}

function GeminiFourPointStar({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <path
        d="M12 2C12.7 7.1 16.9 11.3 22 12C16.9 12.7 12.7 16.9 12 22C11.3 16.9 7.1 12.7 2 12C7.1 11.3 11.3 7.1 12 2Z"
        fill="#8AB4F8"
      />
    </svg>
  );
}

function SourcePill({ source }: { source: AiOverviewSourceKind }) {
  const icon =
    source === 'LINE' ? (
      <Image src="/line-icon.svg" alt="" width={12} height={12} unoptimized className="shrink-0" />
    ) : source === 'WHATSAPP' ? (
      <Image
        src="/whatsapp-icon.svg"
        alt=""
        width={12}
        height={12}
        unoptimized
        className="shrink-0"
      />
    ) : source === 'EMAIL' ? (
      <Image src="/gmail-icon.svg" alt="" width={12} height={12} unoptimized className="shrink-0" />
    ) : source === 'CATALOG' ? (
      <Package className="w-3 h-3 text-[#8AB4F8] shrink-0" />
    ) : (
      <FileText className="w-3 h-3 text-[#9AA0A6] shrink-0" />
    );

  const label =
    source === 'LINE'
      ? 'LINE'
      : source === 'WHATSAPP'
      ? 'WhatsApp'
      : source === 'EMAIL'
      ? 'Email'
      : source === 'QUOTATION'
      ? 'Quotation'
      : source === 'CATALOG'
      ? 'Catalog'
      : 'Activity';

  return (
    <span className="inline-flex items-center gap-1 ml-1.5 px-2 py-0.5 rounded-full bg-[#303134] text-[11px] font-medium text-[#BDC1C6] align-middle leading-none">
      {icon}
      <span>{label}</span>
    </span>
  );
}

function slashCommandIcon(name: AdvisorSlashCommandName, className = 'w-3.5 h-3.5') {
  switch (name) {
    case 'reply':
      return <Send className={className} />;
    case 'activity':
      return <MessageSquarePlus className={className} />;
    case 'todo':
      return <ListTodo className={className} />;
    case 'due':
      return <CalendarClock className={className} />;
  }
}

function actionBadgeLabel(draft: AiAdvisorDraftAction): string {
  switch (draft.actionType) {
    case 'LOG_ACTIVITY':
      return 'Activity Draft';
    case 'CREATE_TODO':
      return 'To-Do Draft';
    case 'SET_DUE_DATE':
      return draft.dueDateIso ? `Due Date · ${draft.dueDateIso}` : 'Due Date Draft';
    case 'SEND_EXTERNAL_REPLY':
      return draft.channel === 'WHATSAPP_COEX'
        ? 'WhatsApp Reply Draft'
        : draft.channel === 'LINE_GROUP'
        ? 'LINE Reply Draft'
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
      return draft.channel === 'WHATSAPP_COEX'
        ? 'Approve & Send WhatsApp'
        : draft.channel === 'LINE_GROUP'
        ? 'Approve & Send LINE'
        : 'Confirm Reply';
  }
}

export function DealAiOverviewCard({
  dealId,
  companyId,
  companyName,
  overview,
  isLoading,
  canDecide,
  hasPendingAiPlan = false,
  onMarkHandled,
  onRefreshOverview,
  onOverviewUpdated,
  onActionExecuted,
  toast,
}: DealAiOverviewCardProps) {
  const [isCollapsed, setIsCollapsed] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isMarkingHandled, setIsMarkingHandled] = useState(false);
  const [showSources, setShowSources] = useState(false);

  // Ask anything + slash-command composer state
  const [question, setQuestion] = useState('');
  const [isAsking, setIsAsking] = useState(false);
  const [slashDismissed, setSlashDismissed] = useState(false);
  const [slashHighlightIdx, setSlashHighlightIdx] = useState(0);
  const [turns, setTurns] = useState<AdvisorTurn[]>([]);
  const [copiedTurnId, setCopiedTurnId] = useState<string | null>(null);

  // Shared Product Brain unknown-term mapping state
  const [mappingPhrase, setMappingPhrase] = useState<string | null>(null);
  const [catalogOptions, setCatalogOptions] = useState<CatalogProductPickerOption[]>([]);
  const [isLoadingCatalog, setIsLoadingCatalog] = useState(false);
  const [catalogSearch, setCatalogSearch] = useState('');
  const [selectedProductId, setSelectedProductId] = useState('');
  const [selectedVariantId, setSelectedVariantId] = useState('');
  const [mappingScope, setMappingScope] = useState<'GLOBAL' | 'CUSTOMER'>('GLOBAL');
  const [resolvingPhrase, setResolvingPhrase] = useState<string | null>(null);

  const composerRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const slashMenu = getAdvisorSlashMenuState(question);
  const isSlashMenuOpen = slashMenu.isOpen && !slashDismissed;
  const activeSlashCommand = parseAdvisorSlashCommand(question).command;
  const clampedSlashIdx =
    slashMenu.matches.length > 0 ? Math.min(slashHighlightIdx, slashMenu.matches.length - 1) : 0;

  useEffect(() => {
    if (!isSlashMenuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (composerRef.current && !composerRef.current.contains(e.target as Node)) {
        setSlashDismissed(true);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [isSlashMenuOpen]);

  // Reset local conversation when switching deals
  const [prevDealId, setPrevDealId] = useState(dealId);
  if (dealId !== prevDealId) {
    setPrevDealId(dealId);
    setTurns([]);
    setQuestion('');
    setMappingPhrase(null);
    setSlashDismissed(false);
    setSlashHighlightIdx(0);
    setShowSources(false);
  }

  const handleSelectSlashCommand = (
    cmdName: AdvisorSlashCommandName,
    options?: { allowToggleOff?: boolean }
  ) => {
    const trimmed = question.trim();
    if (options?.allowToggleOff && trimmed.toLowerCase() === `/${cmdName}`) {
      setQuestion('');
      setSlashDismissed(false);
      requestAnimationFrame(() => textareaRef.current?.focus());
      return;
    }

    const nextText = applyAdvisorSlashCommand(question, cmdName);
    setQuestion(nextText);
    setSlashDismissed(false);
    setSlashHighlightIdx(0);

    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(nextText.length, nextText.length);
    });
  };

  const handleRefreshClick = async () => {
    if (isRefreshing) return;
    setIsRefreshing(true);
    try {
      await onRefreshOverview();
    } finally {
      setIsRefreshing(false);
    }
  };

  const handleAsk = async (
    customPrompt?: string,
    requestedActionType?: AiAdvisorActionType,
    displayLabel?: string
  ) => {
    const rawQ = (customPrompt ?? question).trim();
    if (!rawQ || isAsking) return;

    const parsedSlash = parseAdvisorSlashCommand(rawQ);
    const effectiveActionType = requestedActionType ?? parsedSlash.actionType ?? undefined;
    const userText = displayLabel || rawQ;
    const userTurnId = `u_${Date.now()}`;
    const historySnapshot = turns.map((t) => ({
      role: t.role,
      text:
        t.role === 'assistant' && t.clarifyingQuestions && t.clarifyingQuestions.length > 0
          ? `${t.text}\n${t.clarifyingQuestions.map((q, i) => `${i + 1}. ${q}`).join('\n')}`
          : t.text,
    }));

    setTurns((prev) => [...prev, { id: userTurnId, role: 'user', text: userText }]);
    if (!customPrompt) setQuestion('');
    setSlashDismissed(false);
    setSlashHighlightIdx(0);
    setIsAsking(true);

    try {
      const res = await askDealAiAdvisor({
        dealId,
        question: rawQ,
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
      setTurns((prev) => [
        ...prev,
        {
          id: `a_${Date.now()}`,
          role: 'assistant',
          text: data.replyText,
          sources: data.sources,
          clarifyingQuestions: data.clarifyingQuestions ?? [],
          suggestedNextCommand: data.suggestedNextCommand ?? null,
          draftAction: data.draftAction,
          editedDraftText: data.draftAction?.draftText ?? '',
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

  const handleApproveDraft = async (turn: AdvisorTurn) => {
    if (!canDecide || !turn.draftAction || turn.actionStatus === 'EXECUTING') return;
    const finalText = (turn.editedDraftText ?? turn.draftAction.draftText).trim();
    if (!finalText) return;

    setTurns((prev) =>
      prev.map((t) => (t.id === turn.id ? { ...t, actionStatus: 'EXECUTING' } : t))
    );

    try {
      const res = await executeDealAiAdvisorAction({
        dealId,
        actionType: turn.draftAction.actionType,
        draftText: finalText,
        originalDraftText: turn.draftAction.draftText,
        channel: turn.draftAction.channel,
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
        createdActivityLog: res.createdActivityLog,
        createdNote: res.createdNote,
        updatedDeal: res.updatedDeal,
      });
      toast({
        title: res.deliveryNote || 'Action completed',
        type: 'success',
      });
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
    if (overview) {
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
        toast({
          title: 'Failed to save product mapping',
          description: res.error,
          type: 'error',
        });
        return;
      }
      removeUnknownPhraseLocally(mappingPhrase);
      setMappingPhrase(null);
      toast({
        title: 'Saved to Shared AI Product Memory',
        description: 'Both AI Overview and AI Quick Quote now recognize this term.',
        type: 'success',
      });
      // Refresh Overview with real catalog carton quantity / pricing
      void handleRefreshClick();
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
        toast({
          title: 'Could not dismiss term',
          description: res.error,
          type: 'error',
        });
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
      const target = [
        p.productName,
        p.brand || '',
        ...p.variants.map((v) => v.formula),
      ]
        .join(' ')
        .toLowerCase();
      return target.includes(q) || expandedTokens.some((tok) => target.includes(tok));
    })
    .slice(0, 12);

  const selectedProductObj = catalogOptions.find((p) => p.productId === selectedProductId) || null;

  // Gather all active unknown products across Overview + latest Advisor turns
  const activeUnknownProducts: AiOverviewUnknownProduct[] = [];
  const seenUnknowns = new Set<string>();
  for (const item of [
    ...(overview?.unknownProducts ?? []),
    ...turns.flatMap((t) => t.unknownProducts ?? []),
  ]) {
    const key = item.rawPhrase.trim().toLowerCase();
    if (!key || seenUnknowns.has(key)) continue;
    seenUnknowns.add(key);
    activeUnknownProducts.push(item);
  }

  // Loading Skeleton (Google AI Overview shimmer)
  if (isLoading && !overview) {
    return (
      <div
        role="region"
        aria-label="AI Overview"
        className="shrink-0 w-full rounded-2xl bg-[#1F2023] border border-[#323438] px-4 py-3.5 flex flex-col gap-3"
      >
        <div className="flex items-center gap-2">
          <GeminiFourPointStar className="w-4 h-4 animate-pulse" />
          <span className="text-[13px] font-medium text-[#E8EAED]">AI Overview</span>
          <Loader2 className="w-3.5 h-3.5 animate-spin text-[#8AB4F8] ml-1" />
        </div>
        <div className="flex flex-col gap-2 animate-pulse">
          <div className="h-3.5 w-11/12 rounded bg-[#303134]" />
          <div className="h-3.5 w-4/5 rounded bg-[#23437D]/60" />
          <div className="h-3 w-3/5 rounded bg-[#303134] mt-1.5" />
          <div className="h-3 w-5/6 rounded bg-[#303134]" />
        </div>
      </div>
    );
  }

  if (!overview) return null;

  return (
    <div
      role="region"
      aria-label="AI Overview"
      className="shrink-0 w-full rounded-2xl bg-[#1F2023] border border-[#323438] px-4 py-3.5 text-[#E8EAED]"
    >
      {/* Header Row — Faithful to Google AI Overview */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <GeminiFourPointStar className="w-4 h-4 shrink-0" />
          <span className="text-[13px] font-medium text-[#E8EAED]">AI Overview</span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {hasPendingAiPlan && canDecide && onMarkHandled && (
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
              className="inline-flex items-center gap-1 px-2 py-1 rounded-full bg-[#303134] hover:bg-[#3A3C40] border border-[#4A4D52] text-[11px] font-medium text-[#E8EAED] transition-colors cursor-pointer disabled:opacity-40"
            >
              {isMarkingHandled ? (
                <Loader2 className="w-3 h-3 animate-spin text-[#C7F33C]" />
              ) : (
                <Check className="w-3 h-3 text-[#C7F33C]" />
              )}
              <span>Mark handled</span>
            </button>
          )}
          {overview.sourcePreviews.length > 0 && (
            <button
              type="button"
              onClick={() => setShowSources((v) => !v)}
              className="px-2 py-1 rounded-lg text-[11px] text-[#9AA0A6] hover:text-[#E8EAED] hover:bg-[#303134] transition-colors cursor-pointer"
            >
              {showSources ? 'Hide chats' : `Chats (${overview.sourcePreviews.length})`}
            </button>
          )}
          <button
            type="button"
            disabled={isRefreshing}
            onClick={() => void handleRefreshClick()}
            title="Refresh AI Overview"
            aria-label="Refresh AI Overview"
            className="p-1.5 rounded-lg text-[#9AA0A6] hover:text-[#E8EAED] hover:bg-[#303134] transition-colors cursor-pointer disabled:opacity-40"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            onClick={() => setIsCollapsed((v) => !v)}
            title={isCollapsed ? 'Expand AI Overview' : 'Collapse AI Overview'}
            aria-label={isCollapsed ? 'Expand AI Overview' : 'Collapse AI Overview'}
            className="p-1.5 rounded-lg text-[#9AA0A6] hover:text-[#E8EAED] hover:bg-[#303134] transition-colors cursor-pointer"
          >
            {isCollapsed ? (
              <ChevronDown className="w-3.5 h-3.5" />
            ) : (
              <ChevronUp className="w-3.5 h-3.5" />
            )}
          </button>
        </div>
      </div>

      {!isCollapsed && (
        <div className="mt-3 flex flex-col">
          {/* Expandable Raw Source Chats */}
          {showSources && overview.sourcePreviews.length > 0 && (
            <div className="mb-3 rounded-xl bg-[#18191B] border border-[#323438] px-3 py-2.5 flex flex-col gap-1.5 max-h-36 overflow-y-auto custom-scrollbar">
              {overview.sourcePreviews.map((msg, idx) => (
                <div key={msg.id || idx} className="text-[11px] leading-relaxed">
                  <span className="font-semibold text-[#E8EAED]">{msg.senderName}: </span>
                  <span className="text-[#9AA0A6] whitespace-pre-wrap break-words">
                    {msg.text}
                  </span>
                </div>
              ))}
            </div>
          )}

          {/* Lead Paragraph with Google Blue Highlight + Inline Source Pills */}
          <p className="text-[13px] leading-[1.7] text-[#E8EAED]">
            {overview.leadBeforeHighlight ? `${overview.leadBeforeHighlight} ` : ''}
            <mark className="bg-[#23437D] text-[#E8F0FE] rounded-[4px] px-1.5 py-0.5 font-normal">
              {overview.highlightedPhrase}
            </mark>
            {overview.leadAfterHighlight ? ` ${overview.leadAfterHighlight}` : ''}
            {overview.leadSources.map((src) => (
              <SourcePill key={src} source={src} />
            ))}
          </p>

          {/* Structured Advisor Section */}
          {overview.bullets.length > 0 && (
            <div className="mt-3.5">
              <h4 className="text-[14px] font-semibold text-[#E8EAED] mb-2">
                {overview.sectionHeading}
              </h4>
              <ul className="flex flex-col gap-2.5 pl-1">
                {overview.bullets.map((b, idx) => (
                  <li
                    key={idx}
                    className="text-[13px] leading-[1.65] text-[#D2D5DA] flex items-start gap-2"
                  >
                    <span className="text-[#9AA0A6] mt-0.5 select-none shrink-0">•</span>
                    <div className="min-w-0">
                      <span className="font-semibold text-[#E8EAED]">{b.label}: </span>
                      <span>{b.text}</span>
                      {b.sources?.map((src) => (
                        <SourcePill key={src} source={src} />
                      ))}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {overview.closingNote && (
            <p className="mt-3 text-[13px] leading-[1.65] text-[#BDC1C6]">
              {overview.closingNote}
            </p>
          )}

          {/* Shared Product Brain Clarification (only when unrecognized product term found) */}
          {activeUnknownProducts.length > 0 && canDecide && (
            <div className="mt-3.5 pt-3 border-t border-[#323438] flex flex-col gap-2">
              {activeUnknownProducts.map((item) => {
                const isMappingThis = mappingPhrase === item.rawPhrase;
                const isBusy = resolvingPhrase === item.rawPhrase;
                return (
                  <div
                    key={item.rawPhrase}
                    className="rounded-xl bg-[#28292C] border border-[#3C4043] px-3 py-2.5 flex flex-col gap-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-xs text-[#D2D5DA] min-w-0">
                        <span className="text-[#9AA0A6]">Not in Product Catalog: </span>
                        <span className="font-semibold text-[#E8EAED]">
                          &ldquo;{item.rawPhrase}&rdquo;
                        </span>
                        {item.contextNote && (
                          <span className="text-[#9AA0A6]"> · {item.contextNote}</span>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleOpenProductMapper(item.rawPhrase)}
                          className="px-2.5 py-1 rounded-lg text-[11px] font-medium bg-[#35373A] hover:bg-[#424549] text-[#E8EAED] cursor-pointer disabled:opacity-40"
                        >
                          Map to Catalog
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleDismissNotOurProduct(item.rawPhrase)}
                          className="px-2.5 py-1 rounded-lg text-[11px] font-medium text-[#9AA0A6] hover:text-[#E8EAED] hover:bg-[#35373A] cursor-pointer disabled:opacity-40"
                        >
                          Not our product
                        </button>
                      </div>
                    </div>

                    {isMappingThis && (
                      <div className="pt-2 border-t border-[#3C4043] flex flex-col gap-2">
                        <div className="relative">
                          <Search className="w-3.5 h-3.5 text-[#9AA0A6] absolute left-2.5 top-1/2 -translate-y-1/2" />
                          <input
                            type="text"
                            value={catalogSearch}
                            onChange={(e) => setCatalogSearch(e.target.value)}
                            placeholder="Search SB Interlab product catalog..."
                            className="w-full bg-[#1F2023] border border-[#3C4043] rounded-lg pl-8 pr-7 py-1.5 text-xs text-[#E8EAED] placeholder:text-[#9AA0A6] focus:outline-none focus:border-[#8AB4F8]/60"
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
                                    <span className="truncate font-medium">{prod.productName}</span>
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
                          <select
                            value={selectedVariantId}
                            onChange={(e) => setSelectedVariantId(e.target.value)}
                            className="w-full bg-[#1F2023] border border-[#3C4043] rounded-lg px-2.5 py-1.5 text-xs text-[#E8EAED] focus:outline-none"
                          >
                            <option value="">All formulas (product-level)</option>
                            {selectedProductObj.variants.map((v) => (
                              <option key={v.id} value={v.id}>
                                {v.formula} {v.price > 0 ? `(฿${v.price})` : ''}
                              </option>
                            ))}
                          </select>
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
                              className="px-2.5 py-1 rounded-lg text-[11px] text-[#9AA0A6] hover:text-[#E8EAED] cursor-pointer"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              disabled={!selectedProductId || isBusy}
                              onClick={() => void handleSaveProductMapping()}
                              className="px-3 py-1 rounded-lg text-[11px] font-semibold bg-[#C7F33C] text-slate-950 inline-flex items-center gap-1 cursor-pointer disabled:opacity-40"
                            >
                              {isBusy ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : (
                                <Check className="w-3 h-3" />
                              )}
                              <span>Save to AI Memory</span>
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

          {/* Follow-Up Conversation Thread */}
          {turns.length > 0 && (
            <div className="mt-3.5 pt-3 border-t border-[#323438] flex flex-col gap-3">
              {turns.map((turn) => (
                <div
                  key={turn.id}
                  className={
                    turn.role === 'user'
                      ? 'self-end max-w-[88%] rounded-2xl bg-[#303134] px-3.5 py-2 text-[13px] text-[#E8EAED] leading-relaxed'
                      : 'self-start w-full flex flex-col gap-2'
                  }
                >
                  {turn.role === 'user' ? (
                    (() => {
                      const parsedTurn = parseAdvisorSlashCommand(turn.text);
                      if (parsedTurn.command) {
                        return (
                          <span className="whitespace-pre-wrap">
                            <span className="font-mono font-semibold text-[#8AB4F8]">
                              {parsedTurn.command.slash}
                            </span>
                            {parsedTurn.instruction ? ` ${parsedTurn.instruction}` : ''}
                          </span>
                        );
                      }
                      return <span className="whitespace-pre-wrap">{turn.text}</span>;
                    })()
                  ) : (
                    <>
                      <p className="text-[13px] leading-[1.65] text-[#E8EAED] whitespace-pre-wrap">
                        {turn.text}
                        {turn.sources?.map((src) => (
                          <SourcePill key={src} source={src} />
                        ))}
                      </p>

                      {/* Strictly Necessary Clarifying Questions from Senior Sales Advisor */}
                      {turn.clarifyingQuestions && turn.clarifyingQuestions.length > 0 && (
                        <div className="rounded-xl bg-[#26282B] border border-[#35373A] px-3 py-2.5 flex flex-col gap-1.5">
                          <span className="text-[11px] font-medium text-[#8AB4F8]">
                            ขอเช็กเพิ่มเติมก่อนดำเนินการต่อ
                          </span>
                          <ol className="flex flex-col gap-1 text-[12.5px] leading-[1.55] text-[#D2D5DA]">
                            {turn.clarifyingQuestions.map((q, idx) => (
                              <li key={idx} className="flex items-start gap-1.5">
                                <span className="text-[#8AB4F8]/85 font-medium shrink-0">
                                  {idx + 1}.
                                </span>
                                <span>{q}</span>
                              </li>
                            ))}
                          </ol>
                        </div>
                      )}

                      {/* Optional Non-Pushy Next Command Shortcut */}
                      {turn.suggestedNextCommand && !turn.draftAction && (
                        <div className="flex items-center">
                          <button
                            type="button"
                            onClick={() =>
                              handleSelectSlashCommand(turn.suggestedNextCommand!)
                            }
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#28292C] hover:bg-[#35373A] border border-[#3C4043] text-[11px] font-medium text-[#8AB4F8] transition-colors cursor-pointer"
                          >
                            {slashCommandIcon(turn.suggestedNextCommand, 'w-3 h-3')}
                            <span>Use /{turn.suggestedNextCommand}</span>
                          </button>
                        </div>
                      )}

                      {/* Tailor-made Editable Draft Action (Requires Explicit Human Approve) */}
                      {turn.draftAction && turn.actionStatus !== 'DISMISSED' && (
                        <div className="rounded-xl bg-[#18191B] border border-[#3C4043] p-3 flex flex-col gap-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] font-semibold text-[#BDC1C6]">
                              {actionBadgeLabel(turn.draftAction)}
                            </span>
                            {turn.actionStatus === 'DONE' && (
                              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#C7F33C]">
                                <Check className="w-3 h-3" />
                                <span>{turn.actionNote || 'Approved'}</span>
                              </span>
                            )}
                          </div>

                          <textarea
                            rows={turn.draftAction.actionType === 'SEND_EXTERNAL_REPLY' ? 4 : 3}
                            disabled={turn.actionStatus === 'DONE' || !canDecide}
                            value={turn.editedDraftText ?? turn.draftAction.draftText}
                            onChange={(e) =>
                              setTurns((prev) =>
                                prev.map((t) =>
                                  t.id === turn.id ? { ...t, editedDraftText: e.target.value } : t
                                )
                              )
                            }
                            className="w-full rounded-lg bg-[#252728] border border-[#3C4043] px-3 py-2 text-xs text-[#E8EAED] leading-relaxed focus:outline-none focus:border-[#8AB4F8]/60 resize-y disabled:opacity-65"
                          />

                          {turn.actionStatus !== 'DONE' && canDecide && (
                            <div className="flex items-center justify-between gap-2">
                              <div>
                                {turn.draftAction.actionType === 'SEND_EXTERNAL_REPLY' && (
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      try {
                                        await navigator.clipboard.writeText(
                                          turn.editedDraftText ?? turn.draftAction!.draftText
                                        );
                                        setCopiedTurnId(turn.id);
                                        setTimeout(() => setCopiedTurnId(null), 1500);
                                      } catch {
                                        // ignore
                                      }
                                    }}
                                    className="px-2.5 py-1 rounded-lg text-[11px] text-[#BDC1C6] hover:text-white hover:bg-[#303134] inline-flex items-center gap-1 cursor-pointer"
                                  >
                                    {copiedTurnId === turn.id ? (
                                      <Check className="w-3 h-3 text-[#C7F33C]" />
                                    ) : (
                                      <Copy className="w-3 h-3" />
                                    )}
                                    <span>{copiedTurnId === turn.id ? 'Copied' : 'Copy'}</span>
                                  </button>
                                )}
                              </div>

                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={turn.actionStatus === 'EXECUTING'}
                                  onClick={() =>
                                    setTurns((prev) =>
                                      prev.map((t) =>
                                        t.id === turn.id ? { ...t, actionStatus: 'DISMISSED' } : t
                                      )
                                    )
                                  }
                                  className="px-2.5 py-1 rounded-lg text-[11px] text-[#9AA0A6] hover:text-[#E8EAED] cursor-pointer"
                                >
                                  Cancel
                                </button>
                                <button
                                  type="button"
                                  disabled={turn.actionStatus === 'EXECUTING'}
                                  onClick={() => void handleApproveDraft(turn)}
                                  className="px-3 py-1 rounded-lg text-[11px] font-semibold bg-[#C7F33C] hover:bg-[#d2f85a] text-slate-950 inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                                >
                                  {turn.actionStatus === 'EXECUTING' ? (
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                  ) : (
                                    <Check className="w-3 h-3" />
                                  )}
                                  <span>{approveButtonLabel(turn.draftAction)}</span>
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                    </>
                  )}
                </div>
              ))}

              {isAsking && (
                <div className="flex items-center gap-2 text-xs text-[#9AA0A6]">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#8AB4F8]" />
                  <span>Thinking...</span>
                </div>
              )}
            </div>
          )}

          {/* Bottom "Ask anything" Pill Box with Action Pills & `/` Slash-Command Dropup */}
          <div className="mt-4 relative" ref={composerRef}>
            {isSlashMenuOpen && (
              <div
                role="listbox"
                aria-label="AI slash commands"
                className="absolute bottom-full left-0 right-0 mb-2 rounded-xl bg-[#222326] border border-[#3C4043] py-1 shadow-2xl overflow-hidden z-20"
              >
                {slashMenu.matches.map((cmd, idx) => {
                  const isHighlighted = idx === clampedSlashIdx;
                  return (
                    <button
                      key={cmd.name}
                      type="button"
                      role="option"
                      aria-selected={isHighlighted}
                      onMouseEnter={() => setSlashHighlightIdx(idx)}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        handleSelectSlashCommand(cmd.name);
                      }}
                      className={`w-full text-left px-3 py-2 flex items-center gap-2.5 text-xs transition-colors cursor-pointer ${
                        isHighlighted ? 'bg-[#303134]' : 'hover:bg-[#2B2D30]'
                      }`}
                    >
                      <span className="text-[#9AA0A6] shrink-0">
                        {slashCommandIcon(cmd.name, 'w-3.5 h-3.5')}
                      </span>
                      <span className="font-semibold text-[#F1F3F4] shrink-0 min-w-[64px]">
                        {cmd.label}
                      </span>
                      <span className="text-[#9AA0A6] truncate">{cmd.description}</span>
                    </button>
                  );
                })}
              </div>
            )}

            <div className="rounded-[24px] bg-[#28292C] border border-[#3C4043] focus-within:border-[#8AB4F8]/60 px-3.5 pt-2.5 pb-2 flex flex-col gap-2 transition-colors">
              <textarea
                ref={textareaRef}
                rows={question.includes('\n') || question.length > 65 ? 2 : 1}
                value={question}
                onChange={(e) => {
                  setQuestion(e.target.value);
                  setSlashDismissed(false);
                  setSlashHighlightIdx(0);
                }}
                onKeyDown={(e) => {
                  if (isSlashMenuOpen && slashMenu.matches.length > 0) {
                    if (e.key === 'ArrowDown') {
                      e.preventDefault();
                      setSlashHighlightIdx((idx) => (idx + 1) % slashMenu.matches.length);
                      return;
                    }
                    if (e.key === 'ArrowUp') {
                      e.preventDefault();
                      setSlashHighlightIdx(
                        (idx) => (idx - 1 + slashMenu.matches.length) % slashMenu.matches.length
                      );
                      return;
                    }
                    if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) {
                      const picked = slashMenu.matches[clampedSlashIdx];
                      if (picked) {
                        e.preventDefault();
                        handleSelectSlashCommand(picked.name);
                        return;
                      }
                    }
                    if (e.key === 'Escape') {
                      e.preventDefault();
                      setSlashDismissed(true);
                      return;
                    }
                  }

                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void handleAsk();
                  }
                }}
                placeholder={
                  activeSlashCommand
                    ? activeSlashCommand.placeholder
                    : 'Ask anything, or type / for commands'
                }
                className="w-full bg-transparent text-[13px] text-[#E8EAED] placeholder:text-[#9AA0A6] focus:outline-none resize-none leading-relaxed max-h-28"
              />
              <div className="flex items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                  {ADVISOR_SLASH_COMMANDS.map((cmd) => {
                    const isActive = activeSlashCommand?.name === cmd.name;
                    return (
                      <button
                        key={cmd.name}
                        type="button"
                        disabled={isAsking}
                        title={cmd.description}
                        onClick={() => handleSelectSlashCommand(cmd.name, { allowToggleOff: true })}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium border transition-colors cursor-pointer disabled:opacity-40 ${
                          isActive
                            ? 'bg-[#23437D]/60 border-[#8AB4F8]/45 text-[#8AB4F8]'
                            : 'bg-[#303134] border-transparent text-[#BDC1C6] hover:bg-[#3A3C40] hover:text-[#F1F3F4]'
                        }`}
                      >
                        {slashCommandIcon(cmd.name, 'w-3 h-3')}
                        <span>{cmd.slash}</span>
                      </button>
                    );
                  })}
                </div>

                <button
                  type="button"
                  disabled={isAsking || !question.trim()}
                  onClick={() => void handleAsk()}
                  title="Send"
                  aria-label="Send question"
                  className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 transition-colors cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed ${
                    question.trim()
                      ? 'bg-[#E8EAED] text-[#1F2023] hover:bg-white'
                      : 'bg-[#35373A] text-[#9AA0A6]'
                  }`}
                >
                  {isAsking ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <ArrowUp className="w-4 h-4" />
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
