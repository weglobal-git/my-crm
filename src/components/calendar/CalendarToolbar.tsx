"use client";

import React from 'react';
import { ChevronLeft, ChevronRight, SlidersHorizontal, Plus, Search, Loader2, CalendarDays, PackageCheck, Truck, Coffee } from 'lucide-react';
import { useDroppable } from '@dnd-kit/core';
import {
  CALENDAR_NAV_NEXT_DROP_ID,
  CALENDAR_NAV_PREV_DROP_ID,
} from '@/lib/calendar/calendar-move';
import type { CalendarFilters } from '@/lib/calendar/calendar-filters';
import type { CalendarItemType } from '@/lib/calendar/calendar-dto';

interface CalendarToolbarProps {
  currentYear: number;
  currentMonth: number; // 1-12
  onPrevMonth: () => void;
  onNextMonth: () => void;
  onToday: () => void;
  activeFilterCount?: number;
  onOpenFilters?: () => void;
  onNewEventClick?: () => void;
  onOpenSearch?: () => void;
  onPrevMonthIntent?: () => void;
  onNextMonthIntent?: () => void;
  onOpenFiltersIntent?: () => void;
  onNewEventIntent?: () => void;
  onOpenSearchIntent?: () => void;
  isDragging?: boolean;
  isLoading?: boolean;
  filters?: CalendarFilters;
  onToggleSource?: (source: CalendarItemType) => void;
  onToggleDayoff?: () => void;
}

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

export const CalendarToolbar: React.FC<CalendarToolbarProps> = ({
  currentYear,
  currentMonth,
  onPrevMonth,
  onNextMonth,
  onToday,
  activeFilterCount = 0,
  onOpenFilters,
  onNewEventClick,
  onOpenSearch,
  onPrevMonthIntent,
  onNextMonthIntent,
  onOpenFiltersIntent,
  onNewEventIntent,
  onOpenSearchIntent,
  isDragging = false,
  isLoading = false,
  filters,
  onToggleSource,
  onToggleDayoff,
}: CalendarToolbarProps) => {
  const monthName = MONTH_NAMES[currentMonth - 1] ?? '';
  const { setNodeRef: setPrevDropRef, isOver: isPrevOver } = useDroppable({
    id: CALENDAR_NAV_PREV_DROP_ID,
    data: { action: 'navigate-prev' },
  });
  const { setNodeRef: setNextDropRef, isOver: isNextOver } = useDroppable({
    id: CALENDAR_NAV_NEXT_DROP_ID,
    data: { action: 'navigate-next' },
  });

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 pb-3 bg-[#252728]">
      {/* Left side: Month navigation */}
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={onToday}
          className="px-3 py-1.5 rounded-xl border border-[#4E4F50] bg-[#3A3B3C] text-xs font-semibold text-slate-200 hover:bg-[#4E4F50] hover:text-white transition-colors cursor-pointer"
        >
          Today
        </button>

        <div className="flex min-w-0 items-center gap-1 sm:gap-2">
          <button
            ref={setPrevDropRef}
            type="button"
            onClick={onPrevMonth}
            onPointerEnter={onPrevMonthIntent}
            onFocus={onPrevMonthIntent}
            aria-label="Previous Month"
            className={`w-14 h-7 flex items-center justify-center rounded-xl border transition-colors cursor-pointer ${
              isDragging && isPrevOver
                ? 'border-[#C7F33C] bg-[#C7F33C]/15 text-[#C7F33C]'
                : isDragging
                ? 'border-[#C7F33C]/45 bg-[#3A3B3C] text-slate-200'
                : 'border-[#4E4F50] bg-[#3A3B3C] text-slate-300 hover:bg-[#4E4F50] hover:text-white'
            }`}
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <div className="min-w-32 flex-1 flex items-center justify-center gap-2 sm:min-w-44">
            <h1 className="text-center text-base font-bold text-slate-100 tracking-tight sm:text-lg">
              {monthName} {currentYear}
            </h1>
            {isLoading && (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[#C7F33C] shrink-0" />
            )}
          </div>
          <button
            ref={setNextDropRef}
            type="button"
            onClick={onNextMonth}
            onPointerEnter={onNextMonthIntent}
            onFocus={onNextMonthIntent}
            aria-label="Next Month"
            className={`w-14 h-7 flex items-center justify-center rounded-xl border transition-colors cursor-pointer ${
              isDragging && isNextOver
                ? 'border-[#C7F33C] bg-[#C7F33C]/15 text-[#C7F33C]'
                : isDragging
                ? 'border-[#C7F33C]/45 bg-[#3A3B3C] text-slate-200'
                : 'border-[#4E4F50] bg-[#3A3B3C] text-slate-300 hover:bg-[#4E4F50] hover:text-white'
            }`}
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>

      </div>

      {/* Right side: Actions */}
      <div className="flex items-center justify-end gap-2">
        <button
          type="button"
          onClick={onOpenSearch}
          onPointerEnter={onOpenSearchIntent}
          onFocus={onOpenSearchIntent}
          aria-label="Search calendar"
          className="flex h-8 w-8 items-center justify-center rounded-full border border-[#4E4F50] bg-[#3A3B3C] text-slate-400 hover:bg-[#4E4F50] hover:text-white transition-colors"
        >
          <Search className="h-4 w-4" />
        </button>

        {/* Desktop Compact Filter: Event / Goods Ready Date / Goods Loading Date / Dayoff */}
        {filters && (
          <div className="hidden md:flex items-center rounded-xl bg-[#252728] border border-[#4E4F50] p-0.5 gap-0.5">
            <button
              type="button"
              onClick={() => onToggleSource?.('EVENT')}
              className={`flex h-7 w-7 items-center justify-center rounded-lg transition-colors cursor-pointer ${
                filters.sources.includes('EVENT')
                  ? 'bg-[#3A3B3C] text-[#C7F33C]'
                  : 'text-slate-500 hover:text-slate-300 hover:bg-[#3A3B3C]/50'
              }`}
              title={filters.sources.includes('EVENT') ? 'Hide Events' : 'Show Events'}
              aria-label="Events"
            >
              <CalendarDays className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => onToggleSource?.('DEAL_GOODS_READY')}
              className={`flex h-7 w-7 items-center justify-center rounded-lg transition-colors cursor-pointer ${
                filters.sources.includes('DEAL_GOODS_READY')
                  ? 'bg-[#3A3B3C] text-emerald-400'
                  : 'text-slate-500 hover:text-slate-300 hover:bg-[#3A3B3C]/50'
              }`}
              title={filters.sources.includes('DEAL_GOODS_READY') ? 'Hide Goods Ready Date' : 'Show Goods Ready Date'}
              aria-label="Goods Ready Date"
            >
              <PackageCheck className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => onToggleSource?.('DEAL_GOODS_LOADING')}
              className={`flex h-7 w-7 items-center justify-center rounded-lg transition-colors cursor-pointer ${
                filters.sources.includes('DEAL_GOODS_LOADING')
                  ? 'bg-[#3A3B3C] text-sky-400'
                  : 'text-slate-500 hover:text-slate-300 hover:bg-[#3A3B3C]/50'
              }`}
              title={filters.sources.includes('DEAL_GOODS_LOADING') ? 'Hide Goods Loading Date' : 'Show Goods Loading Date'}
              aria-label="Goods Loading Date"
            >
              <Truck className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={onToggleDayoff}
              className={`flex h-7 w-7 items-center justify-center rounded-lg transition-colors cursor-pointer ${
                filters.showDayoff !== false
                  ? 'bg-[#3A3B3C] text-amber-400'
                  : 'text-slate-500 hover:text-slate-300 hover:bg-[#3A3B3C]/50'
              }`}
              title={filters.showDayoff !== false ? 'Hide Dayoff & Leave' : 'Show Dayoff & Leave'}
              aria-label="Dayoff & Leave"
            >
              <Coffee className="h-4 w-4" />
            </button>
          </div>
        )}

        <button
          type="button"
          onClick={onOpenFilters}
          onPointerEnter={onOpenFiltersIntent}
          onFocus={onOpenFiltersIntent}
          aria-label="Filters"
          title="Filters"
          className={`relative flex h-8 w-8 items-center justify-center rounded-full border transition-all cursor-pointer shrink-0 ${
            activeFilterCount > 0
              ? 'bg-[#C7F33C]/10 border-[#C7F33C] text-[#C7F33C] hover:bg-[#C7F33C]/20'
              : 'bg-[#252728] border-[#3A3B3C] text-slate-300 hover:bg-[#3A3B3C] hover:text-white'
          }`}
        >
          <SlidersHorizontal className="w-3.5 h-3.5" />
          {activeFilterCount > 0 && (
            <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-[#C7F33C] text-black text-[10px] font-bold flex items-center justify-center tabular-nums">
              {activeFilterCount}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={onNewEventClick}
          onPointerEnter={onNewEventIntent}
          onFocus={onNewEventIntent}
          aria-label="Create a new event"
          className="flex h-8 w-8 items-center justify-center rounded-full bg-[#C7F33C] text-black hover:bg-[#b5dc35] transition-colors cursor-pointer shrink-0"
          title="Create a new event"
        >
          <Plus className="w-4 h-4 stroke-[2.5]" />
        </button>
      </div>
    </div>
  );
};
