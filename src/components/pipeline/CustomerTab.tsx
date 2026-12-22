"use client";

import { useState, useMemo, useCallback, forwardRef, useImperativeHandle, useEffect, useRef } from "react";
import { useSWRConfig } from "swr";
import { OpportunityWithRelations } from "./KanbanCard";
import { updateOpportunity } from "@/lib/actions/opportunity";
import type { DealProgressResponse } from "@/lib/actions/progress-flow";
import { useDialog } from "@/providers/DialogProvider";
import {
  DollarSign,
  Package,
  Calendar,
  ChevronDown,
  Check,
  Factory,
  ArrowDownToLine,
} from "lucide-react";
import { CalendarDatePicker } from "@/components/ui/CalendarDatePicker";
import { CurrencyNumberInput } from "@/components/ui/CurrencyNumberInput";
import { formatDateToDateKey } from "@/lib/business-days";
import { parseMoneyInput } from "@/lib/format-currency-input";
import { accountDocumentsKey } from "@/components/contact/AccountDocumentsSection";
import { InvoiceNumberLinkInput } from "./InvoiceNumberLinkInput";
import {
  computeInvoiceValueSync,
  formatCompactInvoiceAmount,
} from "@/lib/pipeline/invoice-link-core";
import type { QuotationListItemDTO } from "@/lib/quotation/quotation-dto";

const CURRENCY_OPTIONS = [
  { value: "THB", label: "THB (฿)" },
  { value: "USD", label: "USD ($)" },
  { value: "EUR", label: "EUR (€)" },
  { value: "CNY", label: "CNY (¥)" },
] as const;

export interface CustomerTabRef {
  save: () => Promise<void>;
  isSaving: boolean;
}

export interface CustomerTabProps {
  deal: OpportunityWithRelations;
  onClose?: () => void;
  canEditDealDates?: boolean;
  saveHandleRef?: React.MutableRefObject<CustomerTabRef | null>;
  activeDocumentId?: string | null;
  onPreviewDocument?: (docId: string | null) => void;
}

function toInputDate(value: Date | string | null | undefined): string {
  if (!value) return "";
  const d = new Date(value);
  if (!Number.isFinite(d.getTime())) return "";
  return formatDateToDateKey(d);
}

function formatReadableDate(value: Date | string | null | undefined): string {
  if (!value) return "";
  const d = new Date(value);
  if (!Number.isFinite(d.getTime())) return "";
  return new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Bangkok",
  }).format(d);
}

export const CustomerTab = forwardRef<CustomerTabRef, CustomerTabProps>(function CustomerTab(
  { deal, canEditDealDates = false, saveHandleRef, activeDocumentId = null, onPreviewDocument },
  ref
) {
  const { mutate } = useSWRConfig();
  const { toast } = useDialog();
  const [isSaving, setIsSaving] = useState(false);
  const [showCurrencyMenu, setShowCurrencyMenu] = useState(false);
  const currencyMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (currencyMenuRef.current && !currencyMenuRef.current.contains(event.target as Node)) {
        setShowCurrencyMenu(false);
      }
    }
    if (showCurrencyMenu) {
      document.addEventListener("mousedown", handleClickOutside);
    }
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, [showCurrencyMenu]);

  const dealKey = `${deal.id}-${deal.value}-${deal.currency}-${deal.goodsReadyDate}-${deal.goodsLoadingDate}-${deal.reserveId}-${deal.invoiceId}`;

  const initialFormData = useMemo(
    () => ({
      value: deal.value !== null && deal.value !== undefined ? deal.value : "",
      currency: deal.currency || "THB",
      goodsReadyDate: toInputDate(deal.goodsReadyDate),
      goodsLoadingDate: toInputDate(deal.goodsLoadingDate),
      reserveId: deal.reserveId || "",
      invoiceId: deal.invoiceId || "",
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [dealKey]
  );

  const [formData, setFormData] = useState(initialFormData);
  const [selectedInvoiceQuotationId, setSelectedInvoiceQuotationId] = useState<
    string | null | undefined
  >(undefined);
  const [prevDealKey, setPrevDealKey] = useState(dealKey);
  if (dealKey !== prevDealKey) {
    setPrevDealKey(dealKey);
    setFormData(initialFormData);
    setSelectedInvoiceQuotationId(undefined);
  }

  const factoryConfirmedInputDate = useMemo(
    () => toInputDate(deal.factoryConfirmedReadyDate),
    [deal.factoryConfirmedReadyDate]
  );
  const factoryConfirmedLabel = useMemo(
    () => formatReadableDate(deal.factoryConfirmedReadyDate),
    [deal.factoryConfirmedReadyDate]
  );
  const hasPendingFactoryDate = Boolean(
    factoryConfirmedInputDate &&
      (!deal.factoryReadyDateAcknowledgedAt || formData.goodsReadyDate !== factoryConfirmedInputDate)
  );

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    setFormData((prev) => ({ ...prev, [e.target.name]: e.target.value }));
  };

  const handleSelectLinkedInvoice = (doc: QuotationListItemDTO) => {
    const syncState = computeInvoiceValueSync({
      matchedInvoice: doc,
      currentValue: formData.value,
      currentCurrency: formData.currency,
    });
    setSelectedInvoiceQuotationId(doc.id);
    setFormData((prev) => ({
      ...prev,
      invoiceId: doc.quoteNumber,
      ...(syncState.shouldAutoFill
        ? { value: String(doc.totalAmount), currency: doc.currency }
        : {}),
    }));
    if (syncState.shouldAutoFill) {
      toast({
        title: "Invoice linked & value filled",
        description: `Applied ${doc.quoteNumber} (${syncState.formattedAmount}). Click Save to confirm.`,
        type: "success",
      });
    }
  };

  const handleSyncValueFromInvoice = (doc: QuotationListItemDTO) => {
    const formatted = formatCompactInvoiceAmount(doc.totalAmount, doc.currency);
    setFormData((prev) => ({
      ...prev,
      value: String(doc.totalAmount),
      currency: doc.currency,
    }));
    toast({
      title: "Value synced from invoice",
      description: `Set Total Value to ${formatted} (${doc.currency}). Click Save to confirm.`,
      type: "success",
    });
  };

  const handleAcceptFactoryReadyDate = () => {
    if (!factoryConfirmedInputDate) return;
    setFormData((prev) => ({
      ...prev,
      goodsReadyDate: factoryConfirmedInputDate,
    }));
    toast({
      title: "Factory ready date applied",
      description: `Set Goods Ready Date to ${factoryConfirmedLabel}. Click Save to confirm.`,
      type: "success",
    });
  };

  const handleSave = useCallback(async () => {
    const previousFormData = { ...formData };
    const cleanReserveId = formData.reserveId.trim() || null;
    const cleanInvoiceId = formData.invoiceId.trim() || null;
    const loadingDateChanged = formData.goodsLoadingDate !== initialFormData.goodsLoadingDate;
    const nextLoadingDateObj = loadingDateChanged
      ? formData.goodsLoadingDate
        ? new Date(`${formData.goodsLoadingDate}T00:00:00+07:00`)
        : null
      : undefined;

    const updatedPayload = {
      value: parseMoneyInput(formData.value),
      currency: formData.currency,
      ...(formData.goodsReadyDate !== initialFormData.goodsReadyDate
        ? {
            goodsReadyDate: formData.goodsReadyDate ? new Date(`${formData.goodsReadyDate}T00:00:00+07:00`) : null,
          }
        : {}),
      ...(loadingDateChanged
        ? {
            goodsLoadingDate: nextLoadingDateObj,
          }
        : {}),
      reserveId: cleanReserveId,
      invoiceId: cleanInvoiceId,
      ...(selectedInvoiceQuotationId !== undefined
        ? { linkedInvoiceQuotationId: selectedInvoiceQuotationId }
        : {}),
    };

    const syncProgressFlowCache = (patch: {
      reserveId: string | null;
      invoiceId: string | null;
      goodsLoadingDate?: Date | string | null;
      goodsLoadingDateStr?: string | null;
    }) => {
      void mutate(
        ["deal-progress-flow", deal.id],
        (current: DealProgressResponse | undefined) => {
          if (!current) return current;
          const nextIso =
            patch.goodsLoadingDate !== undefined
              ? patch.goodsLoadingDate
                ? new Date(patch.goodsLoadingDate).toISOString()
                : null
              : current.flow?.goodsLoadingDate ?? null;

          return {
            ...current,
            opportunityReserveId: patch.reserveId,
            opportunityInvoiceId: patch.invoiceId,
            flow: current.flow
              ? {
                  ...current.flow,
                  opportunityReserveId: patch.reserveId,
                  opportunityInvoiceId: patch.invoiceId,
                  goodsLoadingDate: nextIso,
                  steps:
                    current.flow.status === "ACTIVE"
                      ? current.flow.steps.map((step) => {
                          if (step.config.kind !== "RESERVE_BOOKING") return step;
                          const prevDesired = step.data.desiredLoadingMonth ?? null;
                          const shouldSyncDesired =
                            patch.goodsLoadingDateStr !== undefined &&
                            (step.status !== "COMPLETED" ||
                              !prevDesired ||
                              /^\d{4}-\d{2}-\d{2}$/.test(prevDesired));
                          return {
                            ...step,
                            data: {
                              ...step.data,
                              reserveId: patch.reserveId,
                              invoiceId: patch.invoiceId,
                              ...(shouldSyncDesired
                                ? { desiredLoadingMonth: patch.goodsLoadingDateStr }
                                : {}),
                            },
                          };
                        })
                      : current.flow.steps,
                }
              : null,
          };
        },
        { revalidate: false }
      );
    };

    const acknowledgedNow =
      factoryConfirmedInputDate && formData.goodsReadyDate === factoryConfirmedInputDate
        ? new Date()
        : deal.factoryReadyDateAcknowledgedAt;

    void mutate(
      (key) => Array.isArray(key) && key[0] === "pipeline-deals",
      (currentDeals: OpportunityWithRelations[] | undefined) => {
        if (!currentDeals) return currentDeals;
        return currentDeals.map((d) =>
          d.id === deal.id
            ? {
                ...d,
                ...updatedPayload,
                factoryReadyDateAcknowledgedAt: acknowledgedNow ?? d.factoryReadyDateAcknowledgedAt,
              }
            : d
        );
      },
      false
    );

    syncProgressFlowCache({
      reserveId: cleanReserveId,
      invoiceId: cleanInvoiceId,
      ...(loadingDateChanged
        ? {
            goodsLoadingDate: nextLoadingDateObj,
            goodsLoadingDateStr: formData.goodsLoadingDate || null,
          }
        : {}),
    });

    toast({
      title: "Saved",
      description: "Sale deal information updated.",
      type: "success",
    });

    setIsSaving(true);
    try {
      const updatedDeal = await updateOpportunity(deal.id, updatedPayload);
      setSelectedInvoiceQuotationId(undefined);
      if (deal.company?.id) {
        void mutate(accountDocumentsKey(deal.company.id));
      }
      void mutate(
        (key) => Array.isArray(key) && key[0] === "pipeline-deals",
        (currentDeals: OpportunityWithRelations[] | undefined) => {
          if (!currentDeals) return currentDeals;
          return currentDeals.map((d) => (d.id === deal.id ? { ...d, ...updatedDeal } : d));
        },
        false
      );
      syncProgressFlowCache({
        reserveId: updatedDeal.reserveId ?? null,
        invoiceId: updatedDeal.invoiceId ?? null,
        ...(loadingDateChanged
          ? {
              goodsLoadingDate: updatedDeal.goodsLoadingDate ?? null,
              goodsLoadingDateStr: updatedDeal.goodsLoadingDate
                ? toInputDate(updatedDeal.goodsLoadingDate)
                : null,
            }
          : {}),
      });
    } catch (error: unknown) {
      setFormData(previousFormData);
      void mutate(
        (key) => Array.isArray(key) && key[0] === "pipeline-deals",
        (currentDeals: OpportunityWithRelations[] | undefined) => {
          if (!currentDeals) return currentDeals;
          return currentDeals.map((d) => (d.id === deal.id ? { ...d, ...deal } : d));
        },
        false
      );
      syncProgressFlowCache({
        reserveId: deal.reserveId ?? null,
        invoiceId: deal.invoiceId ?? null,
        ...(loadingDateChanged
          ? {
              goodsLoadingDate: deal.goodsLoadingDate ?? null,
              goodsLoadingDateStr: toInputDate(deal.goodsLoadingDate) || null,
            }
          : {}),
      });
      const message = error instanceof Error ? error.message : "Failed to save information.";
      toast({ title: "Error", description: message, type: "error" });
    } finally {
      setIsSaving(false);
    }
  }, [deal, factoryConfirmedInputDate, formData, initialFormData, mutate, selectedInvoiceQuotationId, toast]);

  useImperativeHandle(
    ref,
    () => ({
      save: handleSave,
      isSaving,
    }),
    [handleSave, isSaving]
  );

  useEffect(() => {
    if (!saveHandleRef) return;
    saveHandleRef.current = {
      save: handleSave,
      isSaving,
    };
    return () => {
      saveHandleRef.current = null;
    };
  }, [saveHandleRef, handleSave, isSaving]);

  return (
    <div className="flex flex-col px-2 py-2 pb-10 space-y-4">
      {/* Financials Section (/radar Flat Hairline Standard) */}
      <section className="space-y-2.5">
        <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
          <DollarSign className="w-3.5 h-3.5 text-slate-500" />
          <span>Financials</span>
        </h3>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <div className="space-y-1">
            <label className="text-[11px] font-medium text-slate-400 flex items-center gap-1">
              Total Value <span className="text-rose-500">*</span>
            </label>
            <CurrencyNumberInput
              name="value"
              value={formData.value}
              onValueChange={(rawValue) =>
                setFormData((prev) => ({ ...prev, value: rawValue }))
              }
              placeholder="0.00"
              className="w-full bg-[#2C2E30] border border-[#3A3B3C]/80 rounded-lg px-2.5 py-1.5 text-slate-100 text-[13px] placeholder:text-slate-500 focus:outline-none focus:border-[#C7F33C] transition-colors tabular-nums"
            />
          </div>
          <div className="space-y-1">
            <label className="text-[11px] font-medium text-slate-400 flex items-center gap-1">
              Currency <span className="text-rose-500">*</span>
            </label>
            <div className="relative" ref={currencyMenuRef}>
              <button
                type="button"
                onClick={() => setShowCurrencyMenu((prev) => !prev)}
                className={`w-full bg-[#2C2E30] border rounded-lg px-2.5 py-1.5 text-slate-100 text-[13px] transition-colors cursor-pointer flex items-center justify-between ${
                  showCurrencyMenu
                    ? "border-[#C7F33C]"
                    : "border-[#3A3B3C]/80 hover:border-[#4E4F50]"
                }`}
                aria-haspopup="listbox"
                aria-expanded={showCurrencyMenu}
              >
                <span>
                  {CURRENCY_OPTIONS.find((c) => c.value === formData.currency)?.label || formData.currency}
                </span>
                <ChevronDown
                  className={`w-3.5 h-3.5 text-slate-400 transition-transform duration-150 ${
                    showCurrencyMenu ? "rotate-180 text-[#C7F33C]" : ""
                  }`}
                />
              </button>

              {showCurrencyMenu && (
                <div className="absolute left-0 top-full mt-1.5 w-full min-w-[140px] bg-[#252728] border border-[#4E4F50] rounded-xl p-1.5 z-50 animate-in fade-in zoom-in-95 duration-150">
                  {CURRENCY_OPTIONS.map((option) => {
                    const isSelected = formData.currency === option.value;
                    return (
                      <button
                        key={option.value}
                        type="button"
                        onClick={() => {
                          setFormData((prev) => ({ ...prev, currency: option.value }));
                          setShowCurrencyMenu(false);
                        }}
                        className={`w-full flex items-center justify-between px-3 py-2 text-xs font-medium rounded-lg transition-colors text-left cursor-pointer ${
                          isSelected
                            ? "bg-[#3A3B3C] text-[#C7F33C]"
                            : "text-slate-200 hover:bg-[#3A3B3C] hover:text-white"
                        }`}
                      >
                        <span className="truncate">{option.label}</span>
                        {isSelected && <Check className="w-3.5 h-3.5 text-[#C7F33C] shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Shipment & Operations Section (/radar Hairline Divider) */}
      <section className="pt-3.5 border-t border-[#3A3B3C]/60 space-y-3">
        <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
          <Package className="w-3.5 h-3.5 text-slate-500" />
          <span>Shipment &amp; Operations</span>
        </h3>

        {/* Factory Confirmed Ready Date Notification Banner */}
        {hasPendingFactoryDate && (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 py-2.5 border-y border-[#C7F33C]/35">
            <div className="flex items-start gap-2.5 min-w-0">
              <div className="w-7 h-7 rounded-full bg-[#C7F33C]/12 border border-[#C7F33C]/25 text-[#C7F33C] flex items-center justify-center shrink-0 mt-0.5">
                <Factory className="w-3.5 h-3.5" />
              </div>
              <div className="flex flex-col min-w-0">
                <span className="text-xs font-semibold text-[#C7F33C]">
                  Factory Confirmed Goods Ready Date
                </span>
                <span className="text-xs text-slate-300">
                  Confirmed date: <strong className="text-slate-100">{factoryConfirmedLabel}</strong>
                </span>
              </div>
            </div>
            {canEditDealDates && (
              <button
                type="button"
                onClick={handleAcceptFactoryReadyDate}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-1 rounded-full bg-[#C7F33C]/12 border border-[#C7F33C]/25 hover:bg-[#C7F33C]/20 text-[#C7F33C] text-xs font-medium transition-colors shrink-0 cursor-pointer"
              >
                <ArrowDownToLine className="w-3.5 h-3.5" />
                <span>Accept Date</span>
              </button>
            )}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <div className="space-y-1">
            <label className="text-[11px] font-medium text-slate-400 flex items-center gap-1">
              Goods Ready Date
            </label>
            <CalendarDatePicker
              ariaLabel="Goods Ready Date"
              value={formData.goodsReadyDate}
              onChange={(date) =>
                setFormData((prev) => ({
                  ...prev,
                  goodsReadyDate: date,
                }))
              }
              disabled={!canEditDealDates}
            />
          </div>
          <div className="space-y-1">
            <label className="text-[11px] font-medium text-slate-400 flex items-center gap-1">
              Goods Loading Date <span className="text-rose-500">*</span>
            </label>
            <CalendarDatePicker
              ariaLabel="Goods Loading Date"
              value={formData.goodsLoadingDate}
              onChange={(date) =>
                setFormData((prev) => ({
                  ...prev,
                  goodsLoadingDate: date,
                }))
              }
              disabled={!canEditDealDates}
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <div className="space-y-1">
            <label className="text-[11px] font-medium text-slate-400 flex items-center gap-1">
              Reserve ID
            </label>
            <div className="relative">
              <Calendar className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                name="reserveId"
                value={formData.reserveId}
                onChange={handleChange}
                placeholder="e.g. RS-2026-001"
                className="w-full bg-[#2C2E30] border border-[#3A3B3C]/80 rounded-lg pl-8 pr-2.5 py-1.5 text-slate-100 text-[13px] placeholder:text-slate-500 focus:outline-none focus:border-[#C7F33C] transition-colors"
              />
            </div>
          </div>
          <div className="space-y-1">
            <label className="text-[11px] font-medium text-slate-400 flex items-center gap-1">
              Invoice Number <span className="text-rose-500">*</span>
            </label>
            <InvoiceNumberLinkInput
              dealId={deal.id}
              companyId={deal.company?.id}
              value={formData.invoiceId}
              currentDealValue={formData.value}
              currentDealCurrency={formData.currency}
              activePreviewDocumentId={activeDocumentId}
              onChangeText={(nextText) => {
                setSelectedInvoiceQuotationId(null);
                setFormData((prev) => ({ ...prev, invoiceId: nextText }));
              }}
              onSelectInvoice={handleSelectLinkedInvoice}
              onSyncValueFromInvoice={handleSyncValueFromInvoice}
              onPreviewDocument={onPreviewDocument}
            />
          </div>
        </div>
      </section>
    </div>
  );
});
