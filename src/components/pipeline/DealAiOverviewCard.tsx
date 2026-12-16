'use client';

import React, { useState } from 'react';
import Image from 'next/image';
import {
  ArrowRight,
  ArrowUp,
  CalendarClock,
  Check,
  ChevronDown,
  ChevronUp,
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
  getCatalogOptionsForAiProductMapping,
  resolveDealUnknownProductTerm,
} from '@/lib/actions/ai-agent';
import { buildSmartOverviewChips } from '@/lib/ai-agent/overview-chips';
import { expandThaiCosmeticSearchText } from '@/lib/ai-agent/product-brain-policy';
import { FlatSelect } from '@/components/ui/FormControls';
import { GeminiIcon } from '@/components/ui/GeminiIcon';
import type {
  AiAdvisorActionType,
  AiOverviewScope,
  AiOverviewSourceKind,
  CatalogProductPickerOption,
  DealAiOverviewDTO,
} from '@/lib/ai-agent/types';

export interface DealAiOverviewCardProps {
  dealId: string;
  companyId?: string | null;
  companyName?: string | null;
  scope?: AiOverviewScope;
  overview: DealAiOverviewDTO | null;
  isLoading: boolean;
  canDecide: boolean;
  hasPendingAiPlan?: boolean;
  activityCount?: number;
  advisorTurnCount?: number;
  onOpenAdvisor: (request: {
    mode: 'ask' | 'resume';
    prompt?: string;
    requestedActionType?: AiAdvisorActionType;
    displayLabel?: string;
  }) => void;
  onMarkHandled?: () => Promise<void>;
  onRefreshOverview: () => Promise<void>;
  onOverviewUpdated: (next: DealAiOverviewDTO) => void;
  onSelectSource?: (source: AiOverviewSourceKind) => void;
  toast: (options: {
    title: string;
    description?: string;
    type?: 'success' | 'error' | 'warning' | 'info';
  }) => void;
}

function GeminiFourPointStar({ className = 'w-4 h-4' }: { className?: string }) {
  return <GeminiIcon className={`${className} text-[#8AB4F8]`} />;
}

function SourcePill({
  source,
  onSelect,
}: {
  source: AiOverviewSourceKind;
  onSelect?: (source: AiOverviewSourceKind) => void;
}) {
  const icon =
    source === 'LINE' ? (
      <Image src="/line-icon.svg" alt="" width={12} height={12} unoptimized className="shrink-0" />
    ) : source === 'WHATSAPP' ? (
      <Image src="/whatsapp-icon.svg" alt="" width={12} height={12} unoptimized className="shrink-0" />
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

  const canJump = Boolean(
    onSelect && (source === 'EMAIL' || source === 'WHATSAPP' || source === 'LINE')
  );

  if (canJump) {
    return (
      <button
        type="button"
        onClick={() => onSelect?.(source)}
        title={`Open ${label} tab`}
        className="inline-flex items-center gap-1 ml-1.5 px-2 py-0.5 rounded-full bg-[#303134] hover:bg-[#3A3C40] text-[11px] font-medium text-[#BDC1C6] hover:text-white align-middle leading-none transition-colors cursor-pointer"
      >
        {icon}
        <span>{label}</span>
      </button>
    );
  }

  return (
    <span className="inline-flex items-center gap-1 ml-1.5 px-2 py-0.5 rounded-full bg-[#303134] text-[11px] font-medium text-[#BDC1C6] align-middle leading-none">
      {icon}
      <span>{label}</span>
    </span>
  );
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

export function DealAiOverviewCard({
  dealId,
  companyId,
  companyName,
  scope = 'activity',
  overview,
  isLoading,
  canDecide,
  hasPendingAiPlan = false,
  activityCount,
  advisorTurnCount = 0,
  onOpenAdvisor,
  onMarkHandled,
  onRefreshOverview,
  onOverviewUpdated,
  onSelectSource,
  toast,
}: DealAiOverviewCardProps) {
  const [isHidden, setIsHidden] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isMarkingHandled, setIsMarkingHandled] = useState(false);
  const [showSources, setShowSources] = useState(false);
  const [question, setQuestion] = useState('');

  // Shared Product Brain unknown-term mapping state
  const [mappingPhrase, setMappingPhrase] = useState<string | null>(null);
  const [catalogOptions, setCatalogOptions] = useState<CatalogProductPickerOption[]>([]);
  const [isLoadingCatalog, setIsLoadingCatalog] = useState(false);
  const [catalogSearch, setCatalogSearch] = useState('');
  const [selectedProductId, setSelectedProductId] = useState('');
  const [selectedVariantId, setSelectedVariantId] = useState('');
  const [mappingScope, setMappingScope] = useState<'GLOBAL' | 'CUSTOMER'>('GLOBAL');
  const [resolvingPhrase, setResolvingPhrase] = useState<string | null>(null);

  const scopeStateKey = `${dealId}:${scope}`;
  const [prevScopeStateKey, setPrevScopeStateKey] = useState(scopeStateKey);
  if (scopeStateKey !== prevScopeStateKey) {
    setPrevScopeStateKey(scopeStateKey);
    setQuestion('');
    setMappingPhrase(null);
    setShowSources(false);
    setIsHidden(false);
  }

  // Strict scope guard: never render an overview belonging to another tab during fast switching
  const activeOverview =
    overview && (!overview.scope || overview.scope === scope) ? overview : null;

  const scopeTitleSuffix =
    scope === 'gmail'
      ? 'Gmail'
      : scope === 'whatsapp'
      ? 'WhatsApp'
      : scope === 'line'
      ? 'LINE'
      : null;

  const isEmptyNewCard = Boolean(
    scope === 'activity' &&
      activeOverview &&
      activityCount === 0 &&
      activeOverview.sourcePreviews.length === 0 &&
      !hasPendingAiPlan &&
      advisorTurnCount === 0
  );

  const handleRefreshClick = async () => {
    if (isRefreshing) return;
    setIsRefreshing(true);
    try {
      await onRefreshOverview();
    } finally {
      setIsRefreshing(false);
    }
  };

  const handleLaunchAsk = () => {
    const trimmed = question.trim();
    if (!trimmed) return;
    setQuestion('');
    const promptWithScope = scopeTitleSuffix
      ? `[Tab: ${scopeTitleSuffix}] ${trimmed}`
      : trimmed;
    onOpenAdvisor({
      mode: 'ask',
      prompt: promptWithScope,
      displayLabel: trimmed,
    });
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
      const target = [p.productName, p.brand || '', ...p.variants.map((v) => v.formula)]
        .join(' ')
        .toLowerCase();
      return target.includes(q) || expandedTokens.some((tok) => target.includes(tok));
    })
    .slice(0, 12);

  const selectedProductObj = catalogOptions.find((p) => p.productId === selectedProductId) || null;

  if (isLoading && !activeOverview) {
    return (
      <div
        role="region"
        aria-label="AI Overview"
        className="shrink-0 w-full h-[215px] rounded-2xl bg-[#1F2023] border border-[#323438] px-4 py-3 flex flex-col gap-3"
      >
        <div className="flex items-center gap-2">
          <GeminiFourPointStar className="w-4 h-4 animate-pulse" />
          <span className="text-[13px] font-medium text-[#E8EAED]">
            AI Overview{scopeTitleSuffix ? ` · ${scopeTitleSuffix}` : ''}
          </span>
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

  if (!activeOverview || !overview) return null;

  const hasCustomerChat = activeOverview.sourcePreviews.some((s) => s.senderType === 'CUSTOMER');
  const isEmptyScopeContent =
    isEmptyNewCard ||
    (scope === 'activity' && activeOverview.bullets.length === 0 && activityCount === 0);
  const smartChips = buildSmartOverviewChips({
    scope,
    hasPendingAiPlan: isEmptyScopeContent ? false : hasPendingAiPlan,
    hasCustomerChat,
    hasInteractiveChat: isEmptyScopeContent ? false : activeOverview.hasInteractiveChat,
    activeInteractiveChannel: isEmptyScopeContent ? null : activeOverview.activeInteractiveChannel,
    riskLevel: activeOverview.riskLevel,
    isEmptyNewCard: isEmptyScopeContent,
  });

  if (isHidden) {
    return (
      <div
        role="region"
        aria-label="AI Overview"
        className="shrink-0 w-full rounded-2xl bg-[#1F2023] border border-[#323438] hover:border-[#4A4D52] transition-colors"
      >
        <button
          type="button"
          onClick={() => setIsHidden(false)}
          className="w-full h-[42px] px-3.5 flex items-center justify-between gap-2 text-left cursor-pointer"
          aria-expanded={false}
          title="Show AI Overview"
        >
          <div className="flex items-center gap-2 min-w-0">
            <GeminiFourPointStar className="w-3.5 h-3.5 shrink-0" />
            <span className="text-[12.5px] font-medium text-[#E8EAED] shrink-0">
              AI Overview
            </span>
            {scopeTitleSuffix && (
              <span className="px-2 py-0.5 rounded-full bg-[#303134] text-[10px] font-medium text-[#BDC1C6] shrink-0">
                {scopeTitleSuffix}
              </span>
            )}
          </div>
          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-400 shrink-0">
            <span>Show</span>
            <ChevronDown className="w-3.5 h-3.5" />
          </span>
        </button>
      </div>
    );
  }

  return (
    <div
      role="region"
      aria-label="AI Overview"
      className="shrink-0 w-full rounded-2xl bg-[#1F2023] border border-[#323438] px-4 py-3 text-[#E8EAED] flex flex-col max-h-[58vh]"
    >
      {/* Header Row */}
      <div className="flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <GeminiFourPointStar className="w-4 h-4 shrink-0" />
          <span className="text-[13px] font-medium text-[#E8EAED] shrink-0">
            AI Overview
          </span>
          {scopeTitleSuffix && (
            <span className="px-2 py-0.5 rounded-full bg-[#303134] text-[10.5px] font-medium text-[#BDC1C6] shrink-0">
              {scopeTitleSuffix}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {advisorTurnCount > 0 && (
            <button
              type="button"
              onClick={() => onOpenAdvisor({ mode: 'resume' })}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#23437D]/60 hover:bg-[#23437D] text-[11px] font-medium text-[#E8F0FE] transition-colors cursor-pointer"
            >
              <span>AI Chat ({Math.ceil(advisorTurnCount / 2)})</span>
              <ArrowRight className="w-3 h-3" />
            </button>
          )}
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
            onClick={() => setIsHidden(true)}
            title="Hide AI Overview"
            aria-label="Hide AI Overview"
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium text-[#9AA0A6] hover:text-[#E8EAED] hover:bg-[#303134] transition-colors cursor-pointer"
          >
            <span>Hide</span>
            <ChevronUp className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Scrollable Summary Content (uniform fixed height in compact, tall in expanded) */}
      <div className="mt-2.5 flex-1 min-h-0 overflow-y-auto custom-scrollbar pr-1 flex flex-col">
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
              <SourcePill key={src} source={src} onSelect={onSelectSource} />
            ))}
          </p>

          {/* Structured Advisor Bullets */}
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
                        <SourcePill key={src} source={src} onSelect={onSelectSource} />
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

          {/* Shared Product Brain Clarification */}
          {overview.unknownProducts.length > 0 && canDecide && (
            <div className="mt-3.5 pt-3 border-t border-[#323438] flex flex-col gap-2">
              {overview.unknownProducts.map((item) => {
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
                            className="w-full bg-[#1F2023] border border-[#3C4043] rounded-lg pl-8 pr-7 py-1.5 text-xs text-[#E8EAED] placeholder:text-[#9AA0A6] focus:outline-none focus:border-[#C7F33C]"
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
                              className="px-2.5 py-1 rounded-lg text-[11px] text-[#9AA0A6] hover:text-[#E8EAED] cursor-pointer"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              disabled={!selectedProductId || isBusy}
                              onClick={() => void handleSaveProductMapping()}
                              className="px-3 py-1 rounded-lg text-[11px] font-semibold bg-[#C7F33C] text-black inline-flex items-center gap-1 cursor-pointer disabled:opacity-40"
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

      </div>

      {/* Pinned Bottom "Ask anything" Bar + Smart Chips */}
      <div className="mt-2.5 shrink-0">
        <div className="rounded-[22px] bg-[#28292C] px-3.5 pt-2.5 pb-2 flex flex-col gap-2">
          <textarea
            rows={question.includes('\n') || question.length > 65 ? 2 : 1}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                handleLaunchAsk();
              }
            }}
            placeholder="Ask anything"
            className="w-full bg-transparent text-[13.5px] text-[#E8EAED] placeholder:text-[#9AA0A6] focus:outline-none resize-none leading-relaxed max-h-24"
          />
          <div className="flex items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5 min-w-0">
              {smartChips.map((chip) => (
                <button
                  key={chip.id}
                  type="button"
                  onClick={() =>
                    onOpenAdvisor({
                      mode: 'ask',
                      prompt: chip.prompt,
                      requestedActionType: chip.actionType,
                      displayLabel: chip.label,
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium bg-[#35373A]/70 hover:bg-[#3C4043] text-[#BDC1C6] hover:text-[#F1F3F4] transition-colors cursor-pointer"
                >
                  {actionTypeIcon(chip.actionType, 'w-3 h-3 text-[#8AB4F8]')}
                  <span>{chip.label}</span>
                </button>
              ))}
            </div>

            <button
              type="button"
              disabled={!question.trim()}
              onClick={handleLaunchAsk}
              title="Ask AI Mode"
              aria-label="Ask AI Mode"
              className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 transition-colors cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed ${
                question.trim()
                  ? 'bg-[#5E97F6] hover:bg-[#74A7F8] text-[#1F2023]'
                  : 'bg-[#35373A] text-[#9AA0A6]'
              }`}
            >
              <ArrowUp className="w-4 h-4 stroke-[2.5]" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
