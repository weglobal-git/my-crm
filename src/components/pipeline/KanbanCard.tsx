"use client";
import React, { createContext, useContext, useEffect, useState, useMemo, useCallback, useRef } from "react";
import { createPortal } from "react-dom";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { BellRing, Bot, Clock, FileText, Loader2, Star, ListTodo, Flame } from "lucide-react";
import { DealTypeIcon } from "./DealTypeBadge";
import { usePermissions } from "@/providers/PermissionProvider";
import { getOptimizedCloudinaryUrl } from "@/lib/utils";
import { preload, useSWRConfig } from "swr";
import { getOpportunityActivityLogs, updateOpportunityHotNote } from "@/lib/actions/opportunity";
import { toggleOpportunityAiEnabled } from "@/lib/actions/ai-agent";
import type { DealTodoItem } from "@/lib/actions/notes";
import { formatBangkokDueDateShort } from "@/lib/business-days";

function formatShortDueDate(dateVal: Date | string): string {
  return formatBangkokDueDateShort(dateVal, { includeYear: false, padDay: true });
}

function formatDealCurrency(val: number, curr?: string | null): string {
  try {
    return new Intl.NumberFormat('th-TH', {
      style: 'currency',
      currency: curr || 'THB',
      maximumFractionDigits: 0,
    }).format(val);
  } catch {
    return `฿${val.toLocaleString()}`;
  }
}


import { parseLogContent, type ParsedLogAttachment } from "@/lib/pipeline-activity-cache";
export { parseLogContent, type ParsedLogAttachment };

import type { PendingAcceleratorInfo } from "@/lib/actions/ai-accelerator";
import type { PipelineCardDensity } from "@/lib/pipeline-card-density-shared";
import {
  checkIsRedCard,
  checkIsYellowCard,
  evaluateCardTimingState,
  getRedThreshold,
  type CardTimingState,
  type KanbanCardDTO,
  type PipelineCardDTO,
} from "@/lib/pipeline-card-dto";

export { checkIsRedCard, checkIsYellowCard, getRedThreshold };
export type { CardTimingState, KanbanCardDTO, PipelineCardDTO };
export type OpportunityWithRelations = KanbanCardDTO;

const EMPTY_DEAL_TODOS: DealTodoItem[] = [];
const HOVER_PREFETCH_DELAY_MS = 120;

export const PendingAcceleratorsContext = createContext<Record<string, PendingAcceleratorInfo | number>>({});
export const PendingTodosContext = createContext<Record<string, DealTodoItem[]>>({});

export interface OwnerFilterContextType {
  ownerFilter: string;
  onOwnerFilterChange?: (ownerId: string) => void;
  searchQuery?: string;
  onSearchChange?: (query: string) => void;
}

export const OwnerFilterContext = createContext<OwnerFilterContextType>({ ownerFilter: 'ALL' });
export const CompanyHolidaysContext = createContext<Set<string>>(new Set());
export const UserLeavesContext = createContext<Map<string, Set<string>>>(new Map());

export interface PinnedDealsContextType {
  pinnedDealIds: Set<string>;
  togglePinDeal: (dealId: string) => void;
}

export const PinnedDealsContext = createContext<PinnedDealsContextType>({
  pinnedDealIds: new Set(),
  togglePinDeal: () => {},
});

export const CardDensityContext = createContext<PipelineCardDensity>("compact");

interface KanbanCardProps {
  deal: OpportunityWithRelations;
  isCompactProp?: boolean;
  onOpenPanel?: (tab: string) => void;
  onDealClick?: (deal: OpportunityWithRelations, tab?: string) => void;
  onPanelIntent?: () => void;
  currentUserId?: string;
  currentUserRole?: string;
  currentOwnerFilter?: string;
  onFilterByOwner?: (ownerId: string) => void;
  searchQuery?: string;
  onSearchChange?: (query: string) => void;
  // Pre-resolved scalar/slice props from KanbanColumn to avoid 6-Context fan-out across 200+ cards
  isRedProp?: boolean;
  isYellowProp?: boolean;
  yellowStartProp?: Date | null;
  isDueTodayProp?: boolean;
  isPostHolidayCheckInProp?: boolean;
  pendingCountProp?: number;
  dealTodosProp?: DealTodoItem[];
  isPinnedProp?: boolean;
  onTogglePinDeal?: (dealId: string) => void;
  isCompanyFilteredProp?: boolean;
  isOwnerFilteredProp?: boolean;
}

interface ResolvedCardBodyProps {
  deal: OpportunityWithRelations;
  isDragging?: boolean;
  isCompact?: boolean;
  onOpenPanel?: (tab: string) => void;
  onPanelIntent?: () => void;
  currentUserId?: string;
  currentUserRole?: string;
  highlight: boolean;
  isYellow: boolean;
  yellowStart: Date | null;
  isDueToday: boolean;
  isPostHolidayCheckIn: boolean;
  pendingCount: number;
  dealTodos: DealTodoItem[];
  isPinned: boolean;
  onTogglePinDeal: (dealId: string) => void;
  isCompanyFiltered: boolean;
  isOwnerFiltered: boolean;
  handleOwnerFilterChange?: (ownerId: string) => void;
  handleSearchChange?: (query: string) => void;
}

const KanbanCardResolvedBody = React.memo(function KanbanCardResolvedBody({
  deal,
  isDragging,
  isCompact = false,
  onOpenPanel,
  onPanelIntent,
  currentUserId,
  currentUserRole,
  highlight,
  isYellow,
  yellowStart,
  isDueToday,
  isPostHolidayCheckIn,
  pendingCount,
  dealTodos,
  isPinned,
  onTogglePinDeal,
  isCompanyFiltered,
  isOwnerFiltered,
  handleOwnerFilterChange,
  handleSearchChange,
}: ResolvedCardBodyProps) {
  const { canSee } = usePermissions();
  const { mutate: globalMutate } = useSWRConfig();

  const hasPriorityTodo = dealTodos.some(t => t.isPinned);

  const [isTodoPopoverOpen, setIsTodoPopoverOpen] = useState(false);
  const [todoPopoverPos, setTodoPopoverPos] = useState({ left: 0, top: 0 });
  const todoButtonRef = useRef<HTMLButtonElement>(null);
  const todoLeaveTimerRef = useRef<NodeJS.Timeout | null>(null);
  const hoverPrefetchTimerRef = useRef<NodeJS.Timeout | null>(null);

  const updateTodoPopoverPosition = useCallback(() => {
    const rect = todoButtonRef.current?.getBoundingClientRect();
    if (!rect) return;
    const popoverWidth = 270;
    const estimatedHeight = 180;
    const spaceBelow = window.innerHeight - rect.bottom - 8;
    const top = spaceBelow >= estimatedHeight ? rect.bottom + 6 : Math.max(8, rect.top - estimatedHeight - 6);
    const left = Math.min(Math.max(8, rect.right - popoverWidth), window.innerWidth - popoverWidth - 8);
    setTodoPopoverPos({ left, top });
  }, []);

  const handleTodoMouseEnter = useCallback(() => {
    if (isDragging) return;
    if (todoLeaveTimerRef.current) {
      clearTimeout(todoLeaveTimerRef.current);
      todoLeaveTimerRef.current = null;
    }
    updateTodoPopoverPosition();
    setIsTodoPopoverOpen(true);
  }, [isDragging, updateTodoPopoverPosition]);

  const handleTodoMouseLeave = useCallback(() => {
    todoLeaveTimerRef.current = setTimeout(() => {
      setIsTodoPopoverOpen(false);
    }, 150);
  }, []);

  useEffect(() => {
    return () => {
      if (todoLeaveTimerRef.current) {
        clearTimeout(todoLeaveTimerRef.current);
      }
      if (hoverPrefetchTimerRef.current) {
        clearTimeout(hoverPrefetchTimerRef.current);
      }
    };
  }, []);

  if (isDragging && isTodoPopoverOpen) {
    setIsTodoPopoverOpen(false);
  }

  useEffect(() => {
    if (!isTodoPopoverOpen) return;
    window.addEventListener('resize', updateTodoPopoverPosition);
    window.addEventListener('scroll', updateTodoPopoverPosition, true);
    return () => {
      window.removeEventListener('resize', updateTodoPopoverPosition);
      window.removeEventListener('scroll', updateTodoPopoverPosition, true);
    };
  }, [isTodoPopoverOpen, updateTodoPopoverPosition]);

  const [hotNote, setHotNote] = useState(deal.hotNote || '');
  const [isSavingHotNote, setIsSavingHotNote] = useState(false);
  const isHotNoteFocusedRef = useRef(false);
  const hotNoteMutationIdRef = useRef(0);
  const lastSavedHotNoteRef = useRef(deal.hotNote || '');
  const inFlightHotNoteRef = useRef<string | null>(null);

  useEffect(() => {
    // Only synchronize from deal.hotNote if the input is not currently focused by the user
    // and no mutation is in-flight for this card
    if (!isHotNoteFocusedRef.current && inFlightHotNoteRef.current === null) {
      setHotNote(deal.hotNote || '');
      lastSavedHotNoteRef.current = deal.hotNote || '';
    }
  }, [deal.hotNote]);

  const hasHotNote = Boolean((hotNote && hotNote.trim().length > 0) || (deal.hotNote && deal.hotNote.trim().length > 0));

  const handleTogglePin = useCallback(() => {
    onTogglePinDeal(deal.id);
  }, [deal.id, onTogglePinDeal]);

  const saveHotNote = useCallback(async (textToSave: string) => {
    const trimmed = textToSave.trim();
    const currentSaved = lastSavedHotNoteRef.current;
    if (trimmed === currentSaved || inFlightHotNoteRef.current === trimmed) return;

    const previousSaved = currentSaved;
    lastSavedHotNoteRef.current = trimmed;
    inFlightHotNoteRef.current = trimmed;
    const mutationId = ++hotNoteMutationIdRef.current;
    setIsSavingHotNote(true);
    void globalMutate(
      (key) => Array.isArray(key) && key[0] === 'pipeline-deals',
      (current: OpportunityWithRelations[] | undefined) => {
        if (!current) return current;
        return current.map(item => item.id === deal.id ? { ...item, hotNote: trimmed || null } : item);
      },
      { revalidate: false }
    );

    try {
      await updateOpportunityHotNote(deal.id, trimmed || null);
    } catch (error) {
      console.error('Failed to save quick note:', error);
      if (mutationId === hotNoteMutationIdRef.current) {
        lastSavedHotNoteRef.current = previousSaved;
        setHotNote(previousSaved);
        void globalMutate((key) => Array.isArray(key) && key[0] === 'pipeline-deals');
      }
    } finally {
      if (inFlightHotNoteRef.current === trimmed) {
        inFlightHotNoteRef.current = null;
      }
      if (mutationId === hotNoteMutationIdRef.current) {
        setIsSavingHotNote(false);
      }
    }
  }, [deal.id, globalMutate]);

  const handleBlurHotNote = () => {
    isHotNoteFocusedRef.current = false;
    void saveHotNote(hotNote);
  };

  const handleFocusHotNote = () => {
    isHotNoteFocusedRef.current = true;
  };
  
  const canView = useCallback((tabKey: string) => canSee(`pipeline.${tabKey}`), [canSee]);
  const canViewInformation = canView('information');

  // Compute display values
  const isInternal = deal.type === 'INTERNAL_TASK';
  const customerName = isInternal 
    ? (deal.company?.displayName || deal.company?.name || null)
    : (deal.company?.displayName || deal.company?.name || "No Customer");
  const rawCompanyName = deal.company?.displayName || deal.company?.name;
  const isAiVirtualOwner = Boolean(deal.owner?.isAiSystemUser);
  const contactName = isAiVirtualOwner
    ? "AI Agent"
    : (deal.owner.name || deal.owner.email || "Unknown Contact");
  const targetOwnerId = deal.ownerId || deal.owner?.id;
  const hasPendingAiPlan = Boolean(deal.hasPendingAiPlan);
  const hasAiRisk = deal.aiRiskLevel === 'WARNING' || deal.aiRiskLevel === 'CRITICAL';
  void pendingCount;

  // Per-card AI Agent active toggle (Optimistic <10ms + rollback on failure)
  const [aiEnabled, setAiEnabled] = useState(Boolean(deal.aiEnabled));
  const [isTogglingAi, setIsTogglingAi] = useState(false);
  const aiToggleInFlightRef = useRef(false);

  useEffect(() => {
    if (!aiToggleInFlightRef.current) {
      setAiEnabled(Boolean(deal.aiEnabled));
    }
  }, [deal.aiEnabled]);

  const canToggleAi = Boolean(
    deal.status === 'OPEN' &&
      (currentUserRole === 'ADMIN' ||
        currentUserRole === 'MANAGEMENT' ||
        (currentUserId && (deal.ownerId === currentUserId || deal.owner?.id === currentUserId)))
  );

  const handleToggleAi = useCallback(async () => {
    if (!canToggleAi || aiToggleInFlightRef.current) return;
    const prevValue = aiEnabled;
    const nextValue = !prevValue;
    aiToggleInFlightRef.current = true;
    setAiEnabled(nextValue);
    setIsTogglingAi(true);

    void globalMutate(
      (key) => Array.isArray(key) && key[0] === 'pipeline-deals',
      (current: OpportunityWithRelations[] | undefined) => {
        if (!current) return current;
        return current.map((item) =>
          item.id === deal.id ? { ...item, aiEnabled: nextValue } : item
        );
      },
      { revalidate: false }
    );

    try {
      await toggleOpportunityAiEnabled(deal.id, nextValue);
    } catch (err) {
      console.error('Failed to toggle AI Agent on card:', err);
      setAiEnabled(prevValue);
      void globalMutate(
        (key) => Array.isArray(key) && key[0] === 'pipeline-deals',
        (current: OpportunityWithRelations[] | undefined) => {
          if (!current) return current;
          return current.map((item) =>
            item.id === deal.id ? { ...item, aiEnabled: prevValue } : item
          );
        },
        { revalidate: false }
      );
    } finally {
      aiToggleInFlightRef.current = false;
      setIsTogglingAi(false);
    }
  }, [aiEnabled, canToggleAi, deal.id, globalMutate]);

  const latestLog = useMemo(() => {
    if (isCompact) return undefined;
    return deal.activityLogs?.find(
      (log) =>
        log.type === 'COMMENT' &&
        !log.content.startsWith('[DUE DATE:') &&
        !log.content.startsWith('[URGENT_') &&
        !log.content.startsWith('[TIER:0H]')
    );
  }, [deal.activityLogs, isCompact]);

  const parsedLog = useMemo(() => {
    if (isCompact || !latestLog?.content) return null;
    return parseLogContent(latestLog.content);
  }, [isCompact, latestLog]);
  
  const handlePrefetchEnter = useCallback(() => {
    onPanelIntent?.();
    if (hoverPrefetchTimerRef.current) {
      clearTimeout(hoverPrefetchTimerRef.current);
    }
    hoverPrefetchTimerRef.current = setTimeout(() => {
      hoverPrefetchTimerRef.current = null;
      if (!canView('activity')) return;
      void preload(
        ['activity-logs', deal.id, 'COMMENT', ''],
        async ([, id, typeFilter, cursor]: [string, string, string, string]) => {
          try {
            return await getOpportunityActivityLogs(
              id,
              10,
              cursor || undefined,
              typeFilter as 'COMMENT' | 'SYSTEM_UPDATE',
            );
          } catch (error) {
            if (error instanceof Error && error.message === 'Forbidden') {
              return { data: [], nextCursor: undefined };
            }
            throw error;
          }
        }
      ).catch((error: unknown) => {
        console.error('Failed to prefetch opportunity activity logs', error);
      });
    }, HOVER_PREFETCH_DELAY_MS);
  }, [canView, deal.id, onPanelIntent]);

  const handlePrefetchLeave = useCallback(() => {
    if (hoverPrefetchTimerRef.current) {
      clearTimeout(hoverPrefetchTimerRef.current);
      hoverPrefetchTimerRef.current = null;
    }
  }, []);

  if (isCompact) {
    const compactAccountLabel = isInternal
      ? (rawCompanyName || "Internal")
      : (rawCompanyName || "No Customer");

    const statusBarClass = hasPendingAiPlan
      ? "bg-rose-500"
      : highlight
      ? "bg-[#C7F33C]"
      : isYellow
      ? "bg-[#FACC15]"
      : "bg-transparent";

    const rowBgClass = hasPendingAiPlan
      ? "bg-rose-500/[0.07] hover:bg-rose-500/[0.13]"
      : highlight
      ? "bg-[#C7F33C]/[0.05] hover:bg-[#C7F33C]/[0.10]"
      : isYellow
      ? "bg-[#FACC15]/[0.03] hover:bg-[#3A3B3C]/45"
      : "bg-transparent hover:bg-[#3A3B3C]/45";

    return (
      <div
        id={`deal-card-${deal.id}`}
        data-deal-id={deal.id}
        style={{ outline: 'none' }}
        className={`
          flex items-center gap-2.5 pl-1.5 pr-2 py-2.5 border-b border-[#3A3B3C]/80 relative group/card transition-colors duration-150 outline-none focus:outline-none focus-visible:outline-none focus:ring-0 focus-visible:ring-0 select-none
          ${hasPendingAiPlan ? "ring-1 ring-inset ring-rose-500/60" : ""}
          ${rowBgClass}
          ${isDragging ? "opacity-30" : "cursor-pointer"}
        `}
        onClick={() => onOpenPanel?.('')}
        onMouseEnter={handlePrefetchEnter}
        onMouseLeave={handlePrefetchLeave}
      >
        {/* Minimal Left Status Indicator Bar (3px) */}
        <span
          aria-hidden="true"
          className={`w-[3px] h-7 rounded-full shrink-0 ${statusBarClass}`}
        />

        {/* Card Owner Avatar */}
        <div
          onClick={(e) => {
            e.stopPropagation();
            if (e.metaKey || e.ctrlKey) {
              if (targetOwnerId && handleOwnerFilterChange) {
                handleOwnerFilterChange(isOwnerFiltered ? 'ALL' : targetOwnerId);
                return;
              }
            }
            if (canView('collaborate')) onOpenPanel?.('collaborate');
          }}
          title={
            isAiVirtualOwner
              ? "AI Agent (รอมอบหมาย — กด Approve เพื่อรับดูแลการ์ดนี้)"
              : isOwnerFiltered
              ? `${contactName} (⌘+Click or Esc to clear filter)`
              : `${contactName} (⌘+Click to filter by owner)`
          }
          className={`w-7 h-7 rounded-full overflow-hidden flex items-center justify-center shrink-0 cursor-pointer transition-all ${
            isAiVirtualOwner
              ? 'bg-rose-500/15 text-rose-400 ring-1 ring-rose-500/60'
              : isOwnerFiltered
              ? 'ring-2 ring-[#C7F33C] ring-offset-1 ring-offset-[#252728]'
              : 'ring-1 ring-white/10 hover:ring-white/30'
          }`}
        >
          {isAiVirtualOwner ? (
            <Bot className="w-3.5 h-3.5" />
          ) : (
            <img
              src={
                deal.owner.image
                  ? getOptimizedCloudinaryUrl(deal.owner.image, 100)
                  : `https://api.dicebear.com/7.x/notionists/svg?seed=${deal.owner.name || deal.owner.email || "Unknown"}`
              }
              alt={contactName}
              loading="lazy"
              decoding="async"
              className="w-full h-full object-cover"
            />
          )}
        </div>

        {/* Right: Line 1 (Card Topic + AI Plan / AI Toggle / Pin) & Line 2 (Account · Quick Note) */}
        <div className="flex flex-col flex-1 min-w-0 gap-0.5">
          <div className="flex items-center justify-between gap-1.5 min-w-0">
            <div
              className={`text-[13px] leading-snug truncate flex-1 min-w-0 ${
                hasPendingAiPlan
                  ? 'text-rose-200 font-semibold'
                  : highlight
                  ? 'text-slate-100 font-medium'
                  : 'text-slate-200 font-normal'
              }`}
              title={deal.topic}
            >
              {deal.topic}
            </div>

            <div className="flex items-center gap-1 shrink-0">
              {hasPendingAiPlan && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenPanel?.('activity');
                  }}
                  title="มีแผนงาน AI รอตรวจอนุมัติ"
                  className="text-[10px] font-semibold text-rose-400 hover:text-rose-300 flex items-center gap-1 cursor-pointer"
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-rose-500 animate-pulse shrink-0" />
                  <span>AI</span>
                </button>
              )}

              {(canToggleAi || aiEnabled) && (
                <button
                  type="button"
                  disabled={!canToggleAi || isTogglingAi}
                  aria-label={aiEnabled ? "Disable AI Agent for this card" : "Enable AI Agent for this card"}
                  title={
                    aiEnabled
                      ? canToggleAi
                        ? "AI Agent Active (คลิกเพื่อปิด)"
                        : "AI Agent Active"
                      : "เปิดให้ AI Agent ช่วยดูแลการ์ดนี้"
                  }
                  onClick={(e) => {
                    e.stopPropagation();
                    void handleToggleAi();
                  }}
                  className={`w-5 h-5 rounded flex items-center justify-center shrink-0 transition-opacity ${
                    canToggleAi ? 'cursor-pointer' : 'cursor-default'
                  } ${
                    aiEnabled
                      ? hasPendingAiPlan || hasAiRisk
                        ? 'opacity-100 text-rose-400'
                        : 'opacity-100 text-violet-400'
                      : 'opacity-0 group-hover/card:opacity-100 pointer-events-none group-hover/card:pointer-events-auto text-slate-500 hover:text-violet-400'
                  }`}
                >
                  {isTogglingAi ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <Bot className="w-3 h-3" />
                  )}
                </button>
              )}

              <button
                type="button"
                aria-label={isPinned ? "Unpin deal" : "Pin deal to top"}
                title={isPinned ? "Unpin deal (currently pinned to top)" : "Pin deal to top of column"}
                onClick={(e) => {
                  e.stopPropagation();
                  void handleTogglePin();
                }}
                className={`w-5 h-5 rounded flex items-center justify-center shrink-0 transition-opacity cursor-pointer ${
                  isPinned
                    ? 'opacity-100 text-amber-400'
                    : 'opacity-0 group-hover/card:opacity-100 pointer-events-none group-hover/card:pointer-events-auto text-slate-500 hover:text-amber-400'
                }`}
              >
                <Star className={`w-3 h-3 ${isPinned ? 'fill-amber-400 text-amber-400' : ''}`} />
              </button>
            </div>
          </div>

          <div className="flex items-center gap-1.5 min-w-0 text-xs leading-tight">
            <span
              onClick={(e) => {
                if (e.metaKey || e.ctrlKey) {
                  e.stopPropagation();
                  if (rawCompanyName && handleSearchChange) {
                    handleSearchChange(isCompanyFiltered ? '' : rawCompanyName);
                  }
                  return;
                }
                if (rawCompanyName) {
                  e.stopPropagation();
                  if (canViewInformation && deal.type === 'SALES_DEAL') {
                    onOpenPanel?.('information');
                  } else if (canView('notes')) {
                    onOpenPanel?.('notes');
                  } else {
                    onOpenPanel?.('activity');
                  }
                }
              }}
              className={`truncate max-w-[46%] shrink-0 transition-colors ${
                isCompanyFiltered
                  ? "text-[#C7F33C] font-semibold underline underline-offset-2"
                  : rawCompanyName
                  ? "text-slate-400 hover:text-slate-200"
                  : "text-slate-500"
              }`}
              title={
                rawCompanyName
                  ? isCompanyFiltered
                    ? `${compactAccountLabel} (⌘+Click to clear search)`
                    : `${compactAccountLabel} (⌘+Click to search account)`
                  : compactAccountLabel
              }
            >
              {compactAccountLabel}
            </span>

            {/* Inline Quick Note (flat text when viewing, subtle input frame on focus) */}
            <div
              onPointerDown={(e) => e.stopPropagation()}
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => e.stopPropagation()}
              className={`relative flex items-center gap-1.5 flex-1 min-w-0 transition-opacity duration-150 ${
                hasHotNote
                  ? 'opacity-100 pointer-events-auto'
                  : 'opacity-0 group-hover/card:opacity-100 focus-within:opacity-100 pointer-events-none group-hover/card:pointer-events-auto focus-within:pointer-events-auto'
              }`}
            >
              <span className="text-slate-600 select-none shrink-0" aria-hidden="true">
                ·
              </span>
              <input
                type="text"
                value={hotNote}
                onPointerDown={(e) => e.stopPropagation()}
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => e.stopPropagation()}
                onFocus={handleFocusHotNote}
                onChange={(e) => setHotNote(e.target.value)}
                onBlur={handleBlurHotNote}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void saveHotNote(hotNote);
                    e.currentTarget.blur();
                  }
                }}
                placeholder="+ Quick Note"
                title={hotNote.trim() ? hotNote : "Press Enter to save Quick Note"}
                className={`w-full min-w-0 bg-transparent focus:bg-[#1C1C1D] px-0 focus:px-1.5 py-0.5 rounded text-xs leading-tight outline-none border border-transparent focus:border-[#4E4F50] truncate cursor-text transition-colors ${
                  isSavingHotNote ? 'pr-4' : ''
                } ${
                  hasHotNote
                    ? 'text-slate-300 focus:text-slate-100 placeholder:text-slate-600'
                    : 'text-slate-400 focus:text-slate-100 placeholder:text-slate-500'
                }`}
              />
              {isSavingHotNote && (
                <span className="absolute right-1 top-1/2 -translate-y-1/2 flex items-center pointer-events-none">
                  <Loader2 className="w-3 h-3 text-amber-400 animate-spin" />
                </span>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      id={`deal-card-${deal.id}`}
      data-deal-id={deal.id}
      style={{ outline: 'none' }}
      className={`
        flex flex-col gap-2 p-2.5 md:p-2 rounded-2xl md:rounded-[24px] relative overflow-visible group/card h-[220px] transition-all duration-150 outline-none focus:outline-none focus-visible:outline-none focus:ring-0 focus-visible:ring-0 select-none hover:z-30
        ${highlight ? "bg-[#C7F33C]" : "bg-[#3A3B3C]"}
        ${hasPendingAiPlan ? "border-2 border-rose-500" : !highlight && isYellow ? "border-2 border-[#FACC15]" : ""}
        ${isDragging ? "opacity-30" : "cursor-pointer"}
      `}
      onClick={() => onOpenPanel?.('')}
      onMouseEnter={handlePrefetchEnter}
      onMouseLeave={handlePrefetchLeave}
    >
      {/* Quick Note Capsule Input */}
      <div 
        onPointerDown={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
        className={`absolute -top-3.5 left-1/2 -translate-x-1/2 z-40 transition-all duration-200 ${
          hasHotNote
            ? 'opacity-100 pointer-events-auto'
            : 'opacity-0 group-hover/card:opacity-100 focus-within:opacity-100 pointer-events-none group-hover/card:pointer-events-auto focus-within:pointer-events-auto'
        }`}
      >
        <div 
          className="relative flex items-center shadow-md rounded-full"
          onPointerDown={(e) => e.stopPropagation()}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
        >
          <input
            type="text"
            value={hotNote}
            onPointerDown={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            onFocus={handleFocusHotNote}
            onChange={(e) => setHotNote(e.target.value)}
            onBlur={handleBlurHotNote}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Enter') {
                e.preventDefault();
                void saveHotNote(hotNote);
                e.currentTarget.blur();
              }
            }}
            placeholder="Quick Note"
            title="Press Enter to save"
            className="w-32 sm:w-44 h-7 px-3 text-xs font-semibold text-slate-800 bg-slate-200 rounded-full border border-[#3A3B3C] outline-none placeholder:text-slate-400 text-center cursor-text truncate focus:w-48 transition-all"
          />
          {isSavingHotNote && (
            <span className="absolute right-2.5 top-1/2 -translate-y-1/2 flex items-center">
              <Loader2 className="w-3 h-3 text-amber-500 animate-spin" />
            </span>
          )}
        </div>
      </div>


      {/* Top row: Avatar, Name, Company, Arrow/Bell */}
      <div className="flex justify-between items-start gap-2">
        <div className="flex items-center pt-2 gap-2 flex-1 min-w-0">
          <div className="relative flex-shrink-0">
            <div 
              onClick={(e) => { 
                e.stopPropagation(); 
                if (e.metaKey || e.ctrlKey) {
                  if (targetOwnerId && handleOwnerFilterChange) {
                    handleOwnerFilterChange(isOwnerFiltered ? 'ALL' : targetOwnerId);
                    return;
                  }
                }
                if (canView('collaborate')) onOpenPanel?.('collaborate'); 
              }}
              title={
                isAiVirtualOwner
                  ? "AI Agent (รอมอบหมาย — กด Approve แผนงานเพื่อรับดูแลการ์ดนี้)"
                  : isOwnerFiltered
                  ? `${contactName} (⌘+Click or Esc to clear filter)`
                  : `${contactName} (⌘+Click to filter by owner)`
              }
              className={`w-12 h-12 rounded-full overflow-hidden flex items-center justify-center shrink-0 border-2 cursor-pointer hover:border-black/50 hover:border-solid transition-all relative ${
                isAiVirtualOwner
                  ? 'bg-rose-500/15 text-rose-400 border-rose-500/70'
                  : isOwnerFiltered
                  ? 'ring-2 ring-white ring-offset-2 ring-offset-[#1C1C1D] border-white'
                  : hasPendingAiPlan
                  ? 'border-rose-500'
                  : highlight
                  ? 'border-[#C7F33C]'
                  : isYellow
                  ? 'border-[#FACC15]'
                  : 'border-[#3A3B3C]'
              }`}
            >
              {isAiVirtualOwner ? (
                <Bot className="w-6 h-6" />
              ) : (
                <img 
                  src={deal.owner.image ? getOptimizedCloudinaryUrl(deal.owner.image, 100) : `https://api.dicebear.com/7.x/notionists/svg?seed=${deal.owner.name || deal.owner.email || "Unknown"}`} 
                  alt={contactName}
                  loading="lazy"
                  decoding="async"
                  className="w-full h-full object-cover" 
                />
              )}
            </div>
            {deal.teamMembers && deal.teamMembers.length > 0 && (
              <div 
                className={`absolute -bottom-1 -right-1 w-6 h-6 rounded-full border-2 flex items-center justify-center text-[12px] font-bold z-20 cursor-pointer ${highlight ? 'bg-black text-[#C7F33C] border-[#C7F33C]' : 'bg-slate-300 text-black border-[#3A3B3C]'}`}
                title={`${deal.teamMembers.length} team members`}
                onClick={(e) => { 
                  e.stopPropagation(); 
                  if (canView('collaborate')) onOpenPanel?.('collaborate'); 
                }}
              >
                {deal.teamMembers.length}
              </div>
            )}
            
            <div className={`absolute -bottom-1 -left-1 w-6 h-6 rounded-full flex items-center justify-center z-20 ${highlight ? 'border-[#a7cc31]' : 'border-[#3A3B3C]'}`}>
              <DealTypeIcon type={deal.type} size="sm" highlight={highlight} isOrange={false} />
            </div>
          </div>
          <div className="flex flex-col flex-1 min-w-0 pr-1 pl-1">
            <div className="flex items-center gap-1.5 mb-1">
              <div className={`font-semibold text-[13px] leading-tight truncate ${highlight ? 'text-slate-900' : 'text-slate-100'}`} title={deal.topic}>{deal.topic}</div>
            </div>
            <div className={`flex items-center gap-1.5 text-xs truncate ${highlight ? 'text-slate-700' : 'text-slate-400'}`}>
              <span className="truncate">{contactName}</span>
              {canViewInformation && deal.type === 'SALES_DEAL' && deal.value != null && deal.value > 0 && (
                <span className={`inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-semibold shrink-0 tabular-nums ${
                  highlight 
                    ? 'bg-black/15 text-slate-900 border border-black/10' 
                    : 'bg-[#252728] text-[#C7F33C] border border-[#C7F33C]'
                }`}>
                  {formatDealCurrency(deal.value, deal.currency)}
                </span>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Middle row: Action box & Log */}
      <div 
        onClick={(e) => { 
          e.stopPropagation(); 
          if (canView('activity')) onOpenPanel?.('activity'); 
        }}
        className="flex flex-col gap-2 cursor-pointer hover:opacity-90 transition-opacity flex-1 overflow-hidden"
      >
        {(() => {
          if (!latestLog) {
            return (
              <div className="flex flex-col justify-center gap-1 mt-1">
                <p className={`text-xs font-medium italic ${highlight ? 'text-slate-600' : 'text-slate-500'}`}>No activity yet</p>
              </div>
            );
          }
          
          const cleanText = parsedLog?.cleanText || '';
          const images = parsedLog?.images || [];
          const otherFiles = parsedLog?.otherFiles || [];
          
          return (
            <div className="flex flex-col gap-2 mt-1 flex-1 overflow-hidden">
              <div className="flex flex-col gap-1.5">
                <div className="flex items-start gap-2 px-2">
                  <div className={`w-5 h-5 rounded-full overflow-hidden shrink-0 flex items-center justify-center ${highlight ? 'bg-white/40' : 'bg-[#4E4F50]'}`}>
                    {latestLog.user?.image ? (
                      <img src={getOptimizedCloudinaryUrl(latestLog.user.image, 100)} alt={latestLog.user.name || ''} loading="lazy" decoding="async" className="w-full h-full object-cover" />
                    ) : (
                      <span className={`text-[9px] font-medium ${highlight ? 'text-slate-700' : 'text-slate-300'}`}>
                        {latestLog.user?.name?.charAt(0).toUpperCase() || 'U'}
                      </span>
                    )}
                  </div>
                  <div className="flex-1 min-w-0 flex flex-col gap-1 overflow-hidden">
                    {cleanText && (
                      <div className={`text-xs font-medium whitespace-pre-wrap break-words ${images.length > 0 ? 'line-clamp-2' : 'line-clamp-4'} leading-tight mt-0.5 ${highlight ? 'text-slate-800' : 'text-slate-300'}`}>
                        {cleanText}
                      </div>
                    )}

                    {images.length > 0 && (
                      <div className="flex items-center gap-1.5 mt-0.5">
                        {images.slice(0, 3).map((img, idx) => (
                          <div
                            key={idx}
                            className={`${cleanText ? 'w-10 h-10' : 'w-12 h-12'} rounded-lg overflow-hidden border border-[#4E4F50]/60 bg-[#1C1C1D] shrink-0 relative flex items-center justify-center`}
                          >
                            {img.url === 'uploading...' ? (
                              <div className="w-full h-full flex items-center justify-center bg-[#252728]">
                                <Loader2 className="w-4 h-4 animate-spin text-slate-400" />
                              </div>
                            ) : (
                              <img
                                src={
                                  img.url.startsWith('blob:') || img.url.startsWith('data:')
                                    ? img.url
                                    : getOptimizedCloudinaryUrl(img.url, 150)
                                }
                                alt={img.filename}
                                loading="lazy"
                                decoding="async"
                                className="w-full h-full object-cover"
                                onError={(e) => {
                                  e.currentTarget.onerror = null;
                                  e.currentTarget.src = "https://placehold.co/100x100/252728/4E4F50?text=IMG";
                                }}
                              />
                            )}
                          </div>
                        ))}
                        {images.length > 3 && (
                          <div className={`${cleanText ? 'w-10 h-10' : 'w-12 h-12'} rounded-lg bg-[#252728] border border-[#4E4F50] flex items-center justify-center text-xs font-bold text-slate-300 shrink-0`}>
                            +{images.length - 3}
                          </div>
                        )}
                      </div>
                    )}

                    {images.length === 0 && otherFiles.length > 0 && (
                      <div className="flex items-center gap-1.5 text-xs text-slate-300 bg-[#252728] px-2 py-1 rounded-md border border-[#4E4F50]/60 w-fit max-w-full mt-0.5">
                        <FileText className="w-3.5 h-3.5 text-orange-400 shrink-0" />
                        <span className="truncate">{otherFiles[0].filename}</span>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          );
        })()}
      </div>

      {/* Bottom row: Customer Name & Quick Go */}
      <div className="flex justify-between items-end mt-auto gap-2">
        {customerName ? (
          <div 
            onClick={(e) => { 
              e.stopPropagation(); 
              if (e.metaKey || e.ctrlKey) {
                if (rawCompanyName && handleSearchChange) {
                  handleSearchChange(isCompanyFiltered ? '' : rawCompanyName);
                  return;
                }
              }
              if (canViewInformation && deal.type === 'SALES_DEAL') {
                onOpenPanel?.('information');
              } else if (canView('notes')) {
                onOpenPanel?.('notes');
              } else {
                onOpenPanel?.('activity');
              }
            }}
            className={`px-3 py-1.5 rounded-full text-xs font-medium flex items-center justify-center cursor-pointer transition-colors max-w-[130px] shrink-0
              ${isCompanyFiltered ? "ring-2 ring-white ring-offset-2 ring-offset-[#1C1C1D] border-white font-bold" : ""}
              ${highlight ? "border-transparent bg-black/20 font-mono tracking-wide hover:bg-black/40 text-slate-700" : "bg-[#4E4F50] text-slate-100 hover:bg-slate-500"}
            `}
            title={
              rawCompanyName
                ? isCompanyFiltered
                  ? `${customerName} (⌘+Click to clear search)`
                  : `${customerName} (⌘+Click to search account)`
                : customerName
            }
          >
            <span className="truncate">{customerName}</span>
          </div>
        ) : (
          <div />
        )}

        {/* Quick Go Shortcut Buttons */}
        <div 
          className="flex items-center gap-0.5 ml-auto shrink-0 min-h-[28px]" 
          onClick={(e) => e.stopPropagation()}
        >
          {hasPendingAiPlan && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onOpenPanel?.('activity');
              }}
              className="px-2 py-1 rounded-full bg-rose-500/15 border border-rose-500/60 text-rose-300 font-semibold text-[11px] tracking-wide flex items-center gap-1 cursor-pointer hover:bg-rose-500/25 shrink-0 transition-all duration-150"
              title="มีแผนงาน AI รอตรวจอนุมัติในแท็บ Activity"
            >
              <span className="w-1.5 h-1.5 rounded-full bg-rose-500 animate-pulse shrink-0" />
              <span>AI Plan</span>
            </button>
          )}

          {/* Per-Card AI Agent Active Toggle Button (adjacent to Star Pin) */}
          {(canToggleAi || aiEnabled) && (
            <button
              type="button"
              disabled={!canToggleAi || isTogglingAi}
              aria-label={aiEnabled ? "Disable AI Agent for this card" : "Enable AI Agent for this card"}
              aria-pressed={aiEnabled}
              title={
                aiEnabled
                  ? canToggleAi
                    ? "AI Agent Active — คลิกเพื่อปิด"
                    : "AI Agent Active"
                  : "เปิดให้ AI Agent ช่วยดูแลการ์ดนี้"
              }
              onClick={(e) => {
                e.stopPropagation();
                void handleToggleAi();
              }}
              className={`w-7 h-7 rounded-full flex items-center justify-center transition-all ${
                canToggleAi ? 'cursor-pointer' : 'cursor-default'
              } ${
                aiEnabled
                  ? 'opacity-100'
                  : 'opacity-0 group-hover/card:opacity-100 pointer-events-none group-hover/card:pointer-events-auto'
              } ${
                aiEnabled
                  ? highlight
                    ? 'bg-black/25 text-slate-950 border border-black/20'
                    : hasPendingAiPlan || hasAiRisk
                    ? 'bg-rose-500/20 text-rose-300 border border-rose-500/50'
                    : 'bg-violet-500/20 text-violet-300 border border-violet-400/50'
                  : highlight
                  ? 'bg-black/15 text-slate-700 hover:bg-black/25 hover:text-slate-900'
                  : 'bg-[#252728] text-slate-400 hover:bg-[#4E4F50] hover:text-violet-300'
              }`}
            >
              {isTogglingAi ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Bot className="w-3.5 h-3.5" />
              )}
            </button>
          )}

          {/* Star Pin Button (visible on hover, or always when pinned) */}
          <button
            type="button"
            aria-label={isPinned ? "Unpin deal" : "Pin deal to top"}
            title={isPinned ? "Unpin deal (currently pinned to top)" : "Pin deal to top of column"}
            onClick={(e) => {
              e.stopPropagation();
              void handleTogglePin();
            }}
            className={`w-7 h-7 rounded-full flex items-center justify-center transition-all ${
              isPinned
                ? 'opacity-100'
                : 'opacity-0 group-hover/card:opacity-100 pointer-events-none group-hover/card:pointer-events-auto'
            } ${
              isPinned
                ? highlight
                  ? 'bg-black/25 text-amber-500 shadow-sm'
                  : 'bg-amber-400/20 text-amber-400 border border-amber-400/50 shadow-sm'
                : highlight
                ? 'bg-black/15 text-slate-700 hover:bg-black/25 hover:text-slate-900'
                : 'bg-[#252728] text-slate-400 hover:bg-[#4E4F50] hover:text-amber-400'
            }`}
          >
            <Star className={`w-3.5 h-3.5 ${isPinned ? 'fill-amber-400 text-amber-400' : ''}`} />
          </button>

          {/* To-Do Shortcut Button (only when there are incomplete todos) */}
          {dealTodos.length > 0 ? (
            <button
              ref={todoButtonRef}
              type="button"
              aria-label={`View ${dealTodos.length} pending To-Do tasks`}
              title={`To-Do: ${dealTodos.length} pending tasks (Click to open)`}
              onClick={(e) => {
                e.stopPropagation();
                if (canView('notes')) onOpenPanel?.('notes');
              }}
              onMouseEnter={handleTodoMouseEnter}
              onMouseLeave={handleTodoMouseLeave}
              className={`h-7 px-2.5 rounded-full flex items-center gap-1 text-xs font-medium tracking-wide transition-all duration-150 animate-in fade-in ${
                highlight
                  ? 'bg-black/15 text-slate-900 hover:bg-black/25'
                  : hasPriorityTodo
                  ? 'bg-amber-400/20 text-amber-400 border border-amber-400/40 hover:bg-amber-400/30'
                  : 'bg-[#252728] text-sky-400 hover:bg-[#4E4F50]'
              }`}
            >
              <ListTodo className="w-3.5 h-3.5 shrink-0" />
              <span className="font-mono">{dealTodos.length}</span>
            </button>
          ) : null}

          {/* Yellow / Due Date / Next Check-In Transparency Pill */}
          {deal.dueDate ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                if (canView('activity')) onOpenPanel?.('activity');
              }}
              title={
                isDueToday
                  ? `Yellow Card (Due Today): Clear before 08:00 next working day (${new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }).format(new Date(deal.dueDate))})`
                  : `Due: ${new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }).format(new Date(deal.dueDate))}`
              }
              className={`h-7 px-2.5 rounded-full flex items-center gap-1 text-xs font-medium tracking-wide transition-colors cursor-pointer ${
                highlight
                  ? 'bg-black/15 text-slate-900 hover:bg-black/25'
                  : isDueToday
                  ? 'bg-[#FACC15]/20 text-[#FDE047] border border-[#FACC15]/60 hover:bg-[#FACC15]/30 font-semibold'
                  : 'bg-[#252728] text-[#C7F33C] hover:bg-[#4E4F50]'
              }`}
            >
              <BellRing className="w-3.5 h-3.5 shrink-0" />
              <span className="font-mono">{isDueToday && !highlight ? 'Due Today' : formatShortDueDate(deal.dueDate)}</span>
            </button>
          ) : isYellow && !highlight ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                if (canView('activity')) onOpenPanel?.('activity');
              }}
              title={
                isPostHolidayCheckIn
                  ? 'Post-Holiday Yellow Card: Update today (turns Red at 08:00 next working day)'
                  : 'Yellow Card: Clear today — turns Red at 08:00 next working day'
              }
              className="h-7 px-2.5 rounded-full flex items-center gap-1 text-xs font-semibold tracking-wide transition-colors bg-[#FACC15]/20 text-[#FDE047] border border-[#FACC15]/60 hover:bg-[#FACC15]/30 cursor-pointer"
            >
              {isPostHolidayCheckIn ? (
                <BellRing className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <Clock className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>{isPostHolidayCheckIn ? 'Check-in' : 'Clear Today'}</span>
            </button>
          ) : !highlight && deal.status === 'OPEN' && yellowStart ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                if (canView('activity')) onOpenPanel?.('activity');
              }}
              title={`Next check-in (Yellow Card): ${new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }).format(new Date(yellowStart))} — turns Red at 08:00 the working day after`}
              className="h-7 px-2 rounded-full flex items-center gap-1 text-[11px] font-medium tracking-wide transition-colors bg-[#252728] text-slate-400 border border-[#4E4F50]/60 hover:bg-[#4E4F50]/60 hover:text-slate-200 cursor-pointer"
            >
              <Clock className="w-3 h-3 shrink-0" />
              <span className="font-mono">{formatShortDueDate(yellowStart)}</span>
            </button>
          ) : null}


        </div>
      </div>

      {/* Portaled To-Do Hover Popover Modal */}
      {isTodoPopoverOpen && dealTodos.length > 0 && typeof document !== 'undefined' && createPortal(
        <div
          onPointerDown={(e) => e.stopPropagation()}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
          onMouseEnter={handleTodoMouseEnter}
          onMouseLeave={handleTodoMouseLeave}
          style={{
            position: 'fixed',
            left: todoPopoverPos.left,
            top: todoPopoverPos.top,
            zIndex: 450,
            width: 270,
          }}
          className="rounded-xl border border-[#4E4F50] bg-[#252728] p-2 shadow-2xl text-xs text-slate-200 animate-in fade-in zoom-in-95 duration-100 select-none cursor-default"
        >
          {/* Header */}
          <div className="flex items-center justify-between px-1.5 pb-1.5 border-b border-[#3A3B3C] text-[11px] font-semibold text-slate-300">
            <div className="flex items-center gap-1.5">
              <ListTodo className="w-3.5 h-3.5 text-sky-400 shrink-0" />
              <span>To-Do List</span>
            </div>
            <span className="text-[10px] font-mono text-slate-400 bg-[#3A3B3C] px-1.5 py-0.5 rounded-full font-medium">
              {dealTodos.length} pending
            </span>
          </div>

          {/* Todo Items List */}
          <div className="custom-scrollbar max-h-56 overflow-y-auto pt-1.5 flex flex-col gap-1 pr-0.5">
            {dealTodos.map((todo) => (
              <div
                key={todo.id}
                className={`flex items-start gap-1.5 px-2 py-1.5 rounded-lg text-left transition-colors ${
                  todo.isPinned
                    ? 'bg-amber-500/15 border border-amber-500/30 text-amber-200'
                    : 'bg-[#1E1F20]/60 hover:bg-[#3A3B3C]/50 text-slate-200'
                }`}
              >
                {todo.isPinned ? (
                  <Flame className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                ) : (
                  <div className="w-3.5 h-3.5 flex items-center justify-center shrink-0 mt-0.5">
                    <span className="w-1.5 h-1.5 rounded-full bg-slate-500" />
                  </div>
                )}
                <span className="text-xs break-words line-clamp-3 leading-snug flex-1">
                  {todo.content}
                </span>
              </div>
            ))}
          </div>

          {/* Footer with Click Action Hint */}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setIsTodoPopoverOpen(false);
              if (canView('notes')) onOpenPanel?.('notes');
            }}
            className="w-full mt-1.5 pt-1.5 border-t border-[#3A3B3C] text-[10px] text-center text-slate-400 hover:text-sky-300 transition-colors cursor-pointer"
          >
            Click to open To-Do tab ↗
          </button>
        </div>,
        document.body
      )}
    </div>
  );
});

/**
 * Fallback context-reading card wrapper used when rendered outside KanbanColumn (e.g. DragOverlay, Archived grid).
 */
export const KanbanCardUI = React.memo(function KanbanCardUI({
  deal,
  isDragging,
  isCompactProp,
  onOpenPanel,
  onPanelIntent,
  currentUserId,
  currentUserRole,
  currentOwnerFilter,
  onFilterByOwner,
  searchQuery,
  onSearchChange,
}: KanbanCardProps & { isDragging?: boolean }) {
  const pendingAcceleratorsMap = useContext(PendingAcceleratorsContext);
  const pendingTodosMap = useContext(PendingTodosContext);
  const { pinnedDealIds, togglePinDeal } = useContext(PinnedDealsContext);
  const contextCardDensity = useContext(CardDensityContext);
  const {
    ownerFilter: contextOwnerFilter,
    onOwnerFilterChange: contextOnOwnerFilterChange,
    searchQuery: contextSearchQuery,
    onSearchChange: contextOnSearchChange,
  } = useContext(OwnerFilterContext);
  const companyHolidays = useContext(CompanyHolidaysContext);
  const userLeavesByOwner = useContext(UserLeavesContext);

  const timing = evaluateCardTimingState(deal, companyHolidays, userLeavesByOwner);
  const pendingEntry = pendingAcceleratorsMap[deal.id];
  const pendingCount = typeof pendingEntry === 'number' ? pendingEntry : (pendingEntry?.count || 0);
  const dealTodos = pendingTodosMap[deal.id] || EMPTY_DEAL_TODOS;
  const isPinned = pinnedDealIds.has(deal.id) || (pinnedDealIds.size === 0 && Boolean(deal.isPinned));
  const isCompact = isCompactProp ?? (contextCardDensity === "compact");

  const activeOwnerFilter = currentOwnerFilter ?? contextOwnerFilter;
  const handleOwnerFilterChange = onFilterByOwner ?? contextOnOwnerFilterChange;
  const activeSearchQuery = searchQuery ?? contextSearchQuery;
  const handleSearchChange = onSearchChange ?? contextOnSearchChange;

  const rawCompanyName = deal.company?.displayName || deal.company?.name;
  const isCompanyFiltered = Boolean(
    rawCompanyName &&
    activeSearchQuery &&
    activeSearchQuery.trim().toLowerCase() === rawCompanyName.trim().toLowerCase()
  );
  const targetOwnerId = deal.ownerId || deal.owner?.id;
  const isOwnerFiltered = Boolean(targetOwnerId && activeOwnerFilter === targetOwnerId);

  return (
    <KanbanCardResolvedBody
      deal={deal}
      isDragging={isDragging}
      isCompact={isCompact}
      onOpenPanel={onOpenPanel}
      onPanelIntent={onPanelIntent}
      currentUserId={currentUserId}
      currentUserRole={currentUserRole}
      highlight={timing.isRed}
      isYellow={timing.isYellow}
      yellowStart={timing.yellowStart}
      isDueToday={timing.isDueToday}
      isPostHolidayCheckIn={timing.isPostHolidayCheckIn}
      pendingCount={pendingCount}
      dealTodos={dealTodos}
      isPinned={isPinned}
      onTogglePinDeal={togglePinDeal}
      isCompanyFiltered={isCompanyFiltered}
      isOwnerFiltered={isOwnerFiltered}
      handleOwnerFilterChange={handleOwnerFilterChange}
      handleSearchChange={handleSearchChange}
    />
  );
});

const NOOP_TOGGLE_PIN = () => {};

export const KanbanCard = React.memo(function KanbanCard({ 
  deal, 
  isCompactProp,
  onOpenPanel, 
  onDealClick,
  onPanelIntent, 
  currentUserId, 
  currentUserRole,
  currentOwnerFilter,
  onFilterByOwner,
  searchQuery,
  onSearchChange,
  isRedProp,
  isYellowProp,
  yellowStartProp,
  isDueTodayProp,
  isPostHolidayCheckInProp,
  pendingCountProp,
  dealTodosProp,
  isPinnedProp,
  onTogglePinDeal,
  isCompanyFilteredProp,
  isOwnerFilteredProp,
}: KanbanCardProps) {
  const canDrag = currentUserRole === 'ADMIN' || deal.ownerId === currentUserId;

  const {
    setNodeRef,
    attributes,
    listeners,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: deal.id,
    data: {
      type: "Deal",
      deal,
    },
    disabled: !canDrag,
  });

  const style: React.CSSProperties = {
    transition,
    transform: CSS.Transform.toString(transform),
  };

  const handleOpenPanel = useCallback((tab: string) => {
    if (onOpenPanel) {
      onOpenPanel(tab);
    } else if (onDealClick) {
      onDealClick(deal, tab);
    }
  }, [onOpenPanel, onDealClick, deal]);

  const hasFastProps = isRedProp !== undefined;

  return (
    <div
      ref={setNodeRef}
      style={{ ...style, outline: 'none' }}
      {...attributes}
      tabIndex={-1}
      {...(canDrag ? listeners : {})}
      onPointerEnter={onPanelIntent}
      onFocusCapture={onPanelIntent}
      data-deal-id={deal.id}
      className={`${isDragging ? 'touch-none' : 'touch-manipulation'} ${canDrag ? 'cursor-grab active:cursor-pointer' : ''} outline-none focus:outline-none focus-visible:outline-none focus:ring-0 focus-visible:ring-0 relative hover:z-30 focus-within:z-30`}
    >
      {hasFastProps ? (
        <KanbanCardResolvedBody
          deal={deal}
          isDragging={isDragging}
          isCompact={Boolean(isCompactProp)}
          onOpenPanel={handleOpenPanel}
          onPanelIntent={onPanelIntent}
          currentUserId={currentUserId}
          currentUserRole={currentUserRole}
          highlight={Boolean(isRedProp)}
          isYellow={Boolean(isYellowProp)}
          yellowStart={yellowStartProp ?? null}
          isDueToday={Boolean(isDueTodayProp)}
          isPostHolidayCheckIn={Boolean(isPostHolidayCheckInProp)}
          pendingCount={pendingCountProp ?? 0}
          dealTodos={dealTodosProp ?? EMPTY_DEAL_TODOS}
          isPinned={Boolean(isPinnedProp)}
          onTogglePinDeal={onTogglePinDeal ?? NOOP_TOGGLE_PIN}
          isCompanyFiltered={Boolean(isCompanyFilteredProp)}
          isOwnerFiltered={Boolean(isOwnerFilteredProp)}
          handleOwnerFilterChange={onFilterByOwner}
          handleSearchChange={onSearchChange}
        />
      ) : (
        <KanbanCardUI 
          deal={deal} 
          isDragging={isDragging} 
          isCompactProp={isCompactProp}
          onOpenPanel={handleOpenPanel} 
          onPanelIntent={onPanelIntent} 
          currentUserId={currentUserId}
          currentUserRole={currentUserRole}
          currentOwnerFilter={currentOwnerFilter}
          onFilterByOwner={onFilterByOwner}
          searchQuery={searchQuery}
          onSearchChange={onSearchChange}
        />
      )}
    </div>
  );
});
