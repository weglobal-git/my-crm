"use client";

import { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import { ModalShell } from '@/components/ui/overlays';
import type { CalendarMonthItemDTO } from '@/lib/calendar/calendar-dto';
import { CalendarItemPill } from './CalendarItemPill';

interface CalendarDayItemsPopoverProps {
  date: Date;
  items: CalendarMonthItemDTO[];
  onClose: () => void;
  onItemClick?: (item: CalendarMonthItemDTO) => void;
  userId?: string;
}

export function CalendarDayItemsPopover({ date, items, onClose, onItemClick, userId }: CalendarDayItemsPopoverProps) {
  const sectionRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onPointerDown = (event: MouseEvent | TouchEvent) => {
      const target = event.target as Node;
      if (sectionRef.current && sectionRef.current.contains(target)) {
        return;
      }
      if ((target as Element)?.closest?.('[role="dialog"], [data-calendar-portal="true"], [role="listbox"]')) {
        return;
      }
      onClose();
    };

    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('touchstart', onPointerDown);

    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('touchstart', onPointerDown);
    };
  }, [onClose]);

  const dateKey = `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
  const label = new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'long', day: 'numeric' }).format(date);

  return (
    <ModalShell
      isOpen={true}
      onClose={onClose}
      size="compact"
      layer="modal"
      backdrop="none"
      hideHeader
      noBodyPadding
      surfaceClassName="max-h-[70vh]"
      ariaLabel={`All items for ${label}`}
    >
      <div ref={sectionRef} className="flex flex-col max-h-[70vh]">
        <header className="flex items-center justify-between border-b border-[#3A3B3C] px-4 py-3 shrink-0">
          <div className="min-w-0 pr-2">
            <h2 id="calendar-day-items-title" className="text-sm font-semibold text-slate-100 truncate">{label}</h2>
            <p className="mt-0.5 text-xs text-slate-400 truncate">{items.length} items · drag to another day</p>
          </div>
          <button type="button" onClick={onClose} className="flex h-8 w-8 items-center justify-center rounded-full text-slate-400 hover:bg-[#4E4F50] hover:text-slate-100 cursor-pointer" aria-label="Close">
            <X className="h-4 w-4" />
          </button>
        </header>
        <div className="flex flex-col gap-2 overflow-y-auto p-3">
          {items.map((item) => (
            <CalendarItemPill
              key={item.id}
              item={item}
              dragInstanceId={`popover-${dateKey}`}
              onClick={(selected) => { onClose(); onItemClick?.(selected); }}
              userId={userId}
            />
          ))}
        </div>
      </div>
    </ModalShell>
  );
}
