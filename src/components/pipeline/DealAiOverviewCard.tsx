'use client';

import React, { useState } from 'react';
import {
  ArrowRight,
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
  getCatalogOptionsForAiProductMapping,
  resolveDealUnknownProductTerm,
} from '@/lib/actions/ai-agent';
import { buildSmartOverviewChips } from '@/lib/ai-agent/overview-chips';
import { expandThaiCosmeticSearchText } from '@/lib/ai-agent/product-brain-policy';
import { FlatSelect } from '@/components/ui/FormControls';
import {
  AiOverviewShell,
  type AiOverviewShellSourceKind,
} from '@/components/ui/AiOverviewShell';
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
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isMarkingHandled, setIsMarkingHandled] = useState(false);
  const [showSources, setShowSources] = useState(false);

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
    setMappingPhrase(null);
    setShowSources(false);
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

  const handleAskQuestion = (trimmed: string) => {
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

  const hasCustomerChat = activeOverview
    ? activeOverview.sourcePreviews.some((s) => s.senderType === 'CUSTOMER')
    : false;
  const isEmptyScopeContent =
    isEmptyNewCard ||
    Boolean(
      activeOverview &&
        scope === 'activity' &&
        activeOverview.bullets.length === 0 &&
        activityCount === 0
    );
  const smartChips = activeOverview
    ? buildSmartOverviewChips({
        scope,
        hasPendingAiPlan: isEmptyScopeContent ? false : hasPendingAiPlan,
        hasCustomerChat,
        hasInteractiveChat: isEmptyScopeContent ? false : activeOverview.hasInteractiveChat,
        activeInteractiveChannel: isEmptyScopeContent
          ? null
          : activeOverview.activeInteractiveChannel,
        riskLevel: activeOverview.riskLevel,
        isEmptyNewCard: isEmptyScopeContent,
      })
    : [];

  const handleSelectShellSource = onSelectSource
    ? (src: AiOverviewShellSourceKind) => {
        if (src !== 'INTEL' && src !== 'FINANCE') {
          onSelectSource(src);
        }
      }
    : undefined;

  return (
    <AiOverviewShell
      scopeBadge={scopeTitleSuffix}
      content={activeOverview}
      isLoading={isLoading}
      isRefreshing={isRefreshing}
      onRefresh={() => void handleRefreshClick()}
      onSelectSource={handleSelectShellSource}
      onAskQuestion={handleAskQuestion}
      resetKey={scopeStateKey}
      chips={smartChips.map((chip) => ({
        id: chip.id,
        label: chip.label,
        icon: actionTypeIcon(chip.actionType, 'w-3 h-3 text-[#8AB4F8]'),
        onClick: () =>
          onOpenAdvisor({
            mode: 'ask',
            prompt: chip.prompt,
            requestedActionType: chip.actionType,
            displayLabel: chip.label,
          }),
      }))}
      headerActions={
        activeOverview ? (
          <>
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
            {activeOverview.sourcePreviews.length > 0 && (
              <button
                type="button"
                onClick={() => setShowSources((v) => !v)}
                className="px-2 py-1 rounded-lg text-[11px] text-[#9AA0A6] hover:text-[#E8EAED] hover:bg-[#303134] transition-colors cursor-pointer"
              >
                {showSources ? 'Hide chats' : `Chats (${activeOverview.sourcePreviews.length})`}
              </button>
            )}
          </>
        ) : null
      }
      topBodySlot={
        activeOverview && showSources && activeOverview.sourcePreviews.length > 0 ? (
          <div className="mb-3 rounded-xl bg-[#18191B] border border-[#323438] px-3 py-2.5 flex flex-col gap-1.5 max-h-36 overflow-y-auto custom-scrollbar">
            {activeOverview.sourcePreviews.map((msg, idx) => (
              <div key={msg.id || idx} className="text-[11px] leading-relaxed">
                <span className="font-semibold text-[#E8EAED]">{msg.senderName}: </span>
                <span className="text-[#9AA0A6] whitespace-pre-wrap break-words">
                  {msg.text}
                </span>
              </div>
            ))}
          </div>
        ) : null
      }
      extraBodySlot={
        activeOverview && activeOverview.unknownProducts.length > 0 && canDecide ? (
          <div className="mt-3.5 pt-3 border-t border-[#323438] flex flex-col gap-2">
            {activeOverview.unknownProducts.map((item) => {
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
        ) : null
      }
    />
  );
}
