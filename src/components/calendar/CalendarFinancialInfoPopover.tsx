"use client";

import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import useSWR, { useSWRConfig } from 'swr';
import { createPortal } from 'react-dom';
import { MobileSheetShell } from '@/components/ui/overlays';
import { addDays } from 'date-fns';
import { Archive, Save, X } from 'lucide-react';
import { getCalendarFinancialInfoAction, updateCalendarSaleDealAction } from '@/lib/actions/calendar';
import type { CalendarFinancialInfoDTO } from '@/lib/calendar/calendar-dto';
import { useCalendarDialog } from '@/lib/calendar/use-calendar-dialog';
import { calendarFinancialInfoKey } from '@/lib/calendar/calendar-cache';
import type { CalendarMonthSnapshotDTO } from '@/lib/calendar/calendar-dto';
import { CalendarSelect } from './CalendarSelect';
import { CalendarDatePicker } from '@/components/ui/CalendarDatePicker';
import { CurrencyNumberInput } from '@/components/ui/CurrencyNumberInput';
import { parseMoneyInput } from '@/lib/format-currency-input';

interface Props {
  opportunityId: string;
  initialData?: CalendarFinancialInfoDTO | null;
  anchorRect?: DOMRect;
  triggerRef?: React.RefObject<HTMLElement | null>;
  presentation?: 'popover' | 'sheet';
  userId?: string;
  onClose: () => void;
}
function localDate(value: string | null) { if (!value) return ''; const date = new Date(value); return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`; }

export function CalendarFinancialInfoPopover({ opportunityId, initialData, anchorRect, triggerRef, presentation = 'popover', userId, onClose }: Props) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [popoverStyle, setPopoverStyle] = useState<React.CSSProperties>({ left: 12, top: 12, width: 420 });
  const { mutate: globalMutate } = useSWRConfig();
  useCalendarDialog(true, panelRef, onClose);
  const key = useMemo(() => calendarFinancialInfoKey(userId || 'default', opportunityId), [opportunityId, userId]);
  const { data, isLoading, mutate } = useSWR(
    key,
    async () => {
      const response = await getCalendarFinancialInfoAction(opportunityId);
      if (!response.success || !response.data) throw new Error(response.error || 'Unable to load');
      return response.data;
    },
    {
      fallbackData: initialData ?? undefined,
      revalidateOnFocus: false,
      dedupingInterval: 30_000,
    }
  );
  const [draft, setDraft] = useState(() => ({
    totalValue: initialData?.totalValue == null ? '' : String(initialData.totalValue),
    currency: initialData?.currency || 'THB',
    reserveId: initialData?.reserveId || '',
    invoiceNumber: initialData?.invoiceNumber || '',
    goodsReadyDate: localDate(initialData?.goodsReadyDate ?? null),
    goodsLoadingDate: localDate(initialData?.goodsLoadingDate ?? null),
  }));
  const [prevData, setPrevData] = useState(data);

  if (data && data !== prevData) {
    setPrevData(data);
    setDraft({
      totalValue: data.totalValue == null ? '' : String(data.totalValue),
      currency: data.currency || 'THB',
      reserveId: data.reserveId || '',
      invoiceNumber: data.invoiceNumber || '',
      goodsReadyDate: localDate(data.goodsReadyDate),
      goodsLoadingDate: localDate(data.goodsLoadingDate),
    });
  }
  useEffect(() => {
    const outside = (event: MouseEvent | TouchEvent) => {
      const target = event.target as Node;
      if (panelRef.current?.contains(target) || triggerRef?.current?.contains(target)) return;
      // Do not dismiss when interacting with portaled child pickers/dropdowns (CalendarDatePicker / CalendarSelect)
      if ((target as Element)?.closest?.('[data-calendar-portal="true"], [role="listbox"]')) return;
      onClose();
    };
    document.addEventListener('mousedown', outside);
    document.addEventListener('touchstart', outside);
    return () => {
      document.removeEventListener('mousedown', outside);
      document.removeEventListener('touchstart', outside);
    };
  }, [onClose, triggerRef]);
  useLayoutEffect(() => {
    if (presentation !== 'popover' || !anchorRect) return;
    const place = () => {
      const width = Math.min(420, window.innerWidth - 24);
      const height = Math.min(panelRef.current?.offsetHeight || 520, window.innerHeight - 24);
      const left = Math.min(Math.max(12, anchorRect.left), window.innerWidth - width - 12);
      const below = anchorRect.bottom + 8;
      const preferredTop = below + height <= window.innerHeight - 12 ? below : anchorRect.top - height - 8;
      const top = Math.min(Math.max(12, preferredTop), window.innerHeight - height - 12);
      setPopoverStyle({ left, top, width, maxHeight: window.innerHeight - 24 });
    };
    place(); const frame = requestAnimationFrame(place);
    window.addEventListener('resize', place); window.addEventListener('scroll', place, true);
    return () => { cancelAnimationFrame(frame); window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true); };
  }, [anchorRect, data, presentation]);
  if (typeof document === 'undefined') return null;
  const fieldClass = 'mt-1 w-full rounded-xl border border-[#4E4F50] bg-[#252728] px-3 py-2.5 text-sm text-slate-100 outline-none transition-colors focus:border-[#C7F33C] disabled:cursor-not-allowed disabled:opacity-60';
  const displayData = data ?? initialData;
  const set = (field: keyof typeof draft) => (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setDraft((current) => ({ ...current, [field]: event.target.value }));
  const save = async () => {
    if (!displayData?.canEdit || isSaving) return;
    setIsSaving(true); setError(null);
    const previous = data;
    const optimistic: CalendarFinancialInfoDTO = {
      ...displayData,
      totalValue: parseMoneyInput(draft.totalValue),
      currency: draft.currency,
      reserveId: draft.reserveId || null,
      invoiceNumber: draft.invoiceNumber || null,
      goodsReadyDate: draft.goodsReadyDate ? new Date(`${draft.goodsReadyDate}T00:00:00`).toISOString() : null,
      goodsLoadingDate: draft.goodsLoadingDate ? new Date(`${draft.goodsLoadingDate}T00:00:00`).toISOString() : null,
    };

    // 1. Optimistic update on financial detail
    await mutate(optimistic, false);

    // 2. Optimistic update on affected calendar-month items
    if (globalMutate) {
      void globalMutate(
        (k) => Array.isArray(k) && k[0] === 'calendar-month' && (userId ? k[1] === userId : true),
        (current: CalendarMonthSnapshotDTO | undefined) => {
          if (!current) return current;
          let changed = false;
          const updatedItems = current.items.flatMap((item) => {
            if (item.sourceId !== opportunityId) return [item];
            if (item.sourceType === 'DEAL_GOODS_READY') {
              changed = true;
              if (!optimistic.goodsReadyDate) return [];
              const nextEnd = addDays(new Date(optimistic.goodsReadyDate), 1).toISOString();
              return [{ ...item, startAt: optimistic.goodsReadyDate, endAt: nextEnd }];
            }
            if (item.sourceType === 'DEAL_GOODS_LOADING') {
              changed = true;
              if (!optimistic.goodsLoadingDate) return [];
              const nextEnd = addDays(new Date(optimistic.goodsLoadingDate), 1).toISOString();
              return [{ ...item, startAt: optimistic.goodsLoadingDate, endAt: nextEnd }];
            }
            return [item];
          });
          return changed ? { ...current, items: updatedItems } : current;
        },
        false
      );

      // 3. Optimistic update on pipeline deals
      void globalMutate(
        (k) => Array.isArray(k) && k[0] === 'pipeline-deals',
        (deals: Array<Record<string, unknown>> | undefined) => deals?.map((deal) => {
          if (deal.id !== opportunityId) return deal;
          return {
            ...deal,
            goodsReadyDate: optimistic.goodsReadyDate,
            goodsLoadingDate: optimistic.goodsLoadingDate,
            totalValue: optimistic.totalValue,
            currency: optimistic.currency,
          };
        }),
        false
      );
    }

    const response = await updateCalendarSaleDealAction({
      opportunityId,
      totalValue: optimistic.totalValue,
      currency: draft.currency,
      reserveId: draft.reserveId || null,
      invoiceNumber: draft.invoiceNumber || null,
      goodsReadyDate: draft.goodsReadyDate || null,
      goodsLoadingDate: draft.goodsLoadingDate || null,
      expectedRevision: displayData.revision,
      mutationId: crypto.randomUUID(),
    });

    if (!response.success) {
      await mutate(previous, false);
      if (globalMutate) {
        void globalMutate((k) => Array.isArray(k) && k[0] === 'calendar-month');
        void globalMutate((k) => Array.isArray(k) && k[0] === 'pipeline-deals');
      }
      setError(response.error === 'CONFLICT' ? 'This Sale Deal was updated elsewhere. Reload and try again.' : response.error || 'Unable to save');
      setIsSaving(false);
      return;
    }

    const confirmedRevision = response.revision;
    await mutate((current) => current ? { ...current, revision: confirmedRevision ?? current.revision } : current, false);
    if (globalMutate && confirmedRevision !== undefined) {
      void globalMutate(
        (k) => Array.isArray(k) && k[0] === 'calendar-month' && (userId ? k[1] === userId : true),
        (current: CalendarMonthSnapshotDTO | undefined) => {
          if (!current) return current;
          return {
            ...current,
            items: current.items.map((item) =>
              item.sourceId === opportunityId ? { ...item, revision: confirmedRevision } : item
            ),
          };
        },
        false
      );
    }
    setIsSaving(false);
  };

  const showFinancialFields = displayData?.canViewFinancials !== false;
  const isArchivedStatus = Boolean(displayData && ['WON', 'LOST', 'COMPLETED', 'CANCELLED'].includes(displayData.status));
  const titleLabel = showFinancialFields ? 'Sale Deal' : 'Card Info';

  const cardInner = (
    <>
      <header className="mb-4 flex items-start justify-between gap-3 border-b border-[#4E4F50] pb-3"><div><h2 className="text-base font-semibold text-slate-100">{titleLabel}</h2><p className="mt-0.5 text-xs text-slate-400">{displayData?.accountName || 'Account unavailable'} · {displayData?.topicName || 'Loading…'}</p></div><button type="button" onClick={onClose} className="flex h-8 w-8 items-center justify-center rounded-full text-slate-400 hover:bg-[#4E4F50] hover:text-white cursor-pointer" aria-label="Close"><X className="h-4 w-4" /></button></header>
      {!displayData ? <div className="py-8 text-center text-sm text-slate-400">Loading…</div> : <div className="space-y-4">
        {!displayData.canEdit && (
          <div className="flex gap-2 rounded-xl border border-amber-700/40 bg-amber-950/30 p-3 text-xs text-amber-200">
            <Archive className="h-4 w-4 shrink-0" />
            <span>
              {isArchivedStatus
                ? 'This project is archived. Its details and milestone dates are read-only.'
                : 'Read-only shipment & document information. Dates can only be edited by Sale.'}
            </span>
          </div>
        )}
        {error && <div className="rounded-xl border border-red-900/50 bg-red-900/30 p-3 text-xs text-red-300">{error}</div>}
        <div className="grid grid-cols-2 gap-3">
          {showFinancialFields && (
            <>
              <label className="col-span-2 text-xs text-slate-400">Total Value<CurrencyNumberInput className={`${fieldClass} tabular-nums`} value={draft.totalValue} onValueChange={(rawValue) => setDraft((current) => ({ ...current, totalValue: rawValue }))} placeholder="0.00" disabled={!displayData.canEdit} /></label>
              <div className="text-xs text-slate-400">Currency<div className="mt-1"><CalendarSelect ariaLabel="Currency" value={draft.currency} onChange={(currency) => setDraft((current) => ({ ...current, currency }))} disabled={!displayData.canEdit} options={['THB','USD','EUR','CNY'].map((value) => ({ value, label: value }))} /></div></div>
            </>
          )}
          <label className={`${showFinancialFields ? '' : 'col-span-2'} text-xs text-slate-400`}>Reserve ID<input className={fieldClass} value={draft.reserveId} onChange={set('reserveId')} disabled={!displayData.canEdit} /></label>
          <div className="text-xs text-slate-400">Goods Ready<div className="mt-1"><CalendarDatePicker ariaLabel="Goods Ready" value={draft.goodsReadyDate} onChange={(goodsReadyDate) => setDraft((current) => ({ ...current, goodsReadyDate }))} disabled={!displayData.canEdit} /></div></div>
          <div className="text-xs text-slate-400">Goods Loading<div className="mt-1"><CalendarDatePicker ariaLabel="Goods Loading" value={draft.goodsLoadingDate} onChange={(goodsLoadingDate) => setDraft((current) => ({ ...current, goodsLoadingDate }))} disabled={!displayData.canEdit} /></div></div>
          <label className="col-span-2 text-xs text-slate-400">Invoice Number<input className={fieldClass} value={draft.invoiceNumber} onChange={set('invoiceNumber')} disabled={!displayData.canEdit} /></label>
        </div>
        {displayData.canEdit && showFinancialFields && <button type="button" onClick={save} disabled={isSaving} className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#C7F33C] px-4 py-2.5 text-sm font-semibold text-black hover:bg-[#b0d635] disabled:opacity-60 cursor-pointer"><Save className="h-4 w-4" />{isSaving ? 'Saving…' : 'Save changes'}</button>}
      </div>}
    </>
  );

  if (presentation === 'sheet') {
    return (
      <MobileSheetShell isOpen={true} onClose={onClose} placement="bottom" layer="modalOverlay" ariaLabel={titleLabel}>
        <div ref={panelRef} data-calendar-portal="true" className="max-h-[calc(100dvh-24px)] overflow-y-auto border border-[#4E4F50] bg-[#3A3B3C] p-4 rounded-t-[2rem]">
          {cardInner}
        </div>
      </MobileSheetShell>
    );
  }

  return createPortal(
    <div ref={panelRef} data-calendar-portal="true" aria-label={titleLabel} tabIndex={-1} style={popoverStyle} onClick={(event) => event.stopPropagation()} className="calendar-dialog crm-modal-enter fixed z-[350] max-h-[calc(100dvh-24px)] overflow-y-auto border border-[#4E4F50] bg-[#3A3B3C] p-4 rounded-2xl">
      {cardInner}
    </div>,
    document.body
  );
}
