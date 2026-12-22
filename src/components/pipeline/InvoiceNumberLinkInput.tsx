"use client";

import React, { useMemo, useRef, useState } from "react";
import useSWR from "swr";
import {
  Check,
  ChevronDown,
  Eye,
  FileText,
  Link2,
  Loader2,
  RefreshCw,
} from "lucide-react";
import { getQuotations } from "@/lib/actions/quotation";
import { accountDocumentsKey } from "@/components/contact/AccountDocumentsSection";
import type { QuotationListItemDTO } from "@/lib/quotation/quotation-dto";
import {
  computeInvoiceValueSync,
  filterAccountInvoices,
  findMatchingAccountInvoice,
  formatCompactInvoiceAmount,
  partitionInvoiceCandidates,
} from "@/lib/pipeline/invoice-link-core";

export interface InvoiceNumberLinkInputProps {
  dealId: string;
  companyId: string | null | undefined;
  value: string;
  currentDealValue: string | number;
  currentDealCurrency: string;
  activePreviewDocumentId?: string | null;
  onChangeText: (nextText: string) => void;
  onSelectInvoice: (doc: QuotationListItemDTO) => void;
  onSyncValueFromInvoice: (doc: QuotationListItemDTO) => void;
  onPreviewDocument?: (docId: string | null) => void;
}

function formatInvoiceShortDate(iso?: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

/**
 * Free-key + CRM Invoice Link combobox for Sale Deal's Invoice Number field.
 * - Filters strictly to INVOICE documents belonging to the deal's customer account
 * - Defaults to this deal's linked invoice + unlinked invoices (optional toggle for other deals)
 * - Supports 1-click left-companion A4 preview and value/currency sync
 * - Zero shadows, zero useEffect (outside-click handled natively via container onBlur)
 */
export function InvoiceNumberLinkInput({
  dealId,
  companyId,
  value,
  currentDealValue,
  currentDealCurrency,
  activePreviewDocumentId = null,
  onChangeText,
  onSelectInvoice,
  onSyncValueFromInvoice,
  onPreviewDocument,
}: InvoiceNumberLinkInputProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [isOpen, setIsOpen] = useState(false);
  const [isTypingQuery, setIsTypingQuery] = useState(false);
  const [showLinkedToOtherDeals, setShowLinkedToOtherDeals] = useState(false);

  const { data, isLoading } = useSWR(
    accountDocumentsKey(companyId),
    () => getQuotations({ companyId: companyId!, limit: 100 }),
    {
      revalidateOnFocus: false,
      dedupingInterval: 15_000,
    }
  );

  const accountInvoices = useMemo(
    () => filterAccountInvoices(data?.quotations ?? [], companyId),
    [data?.quotations, companyId]
  );

  const matchedInvoice = useMemo(
    () => findMatchingAccountInvoice(accountInvoices, value, dealId),
    [accountInvoices, value, dealId]
  );

  const partitions = useMemo(
    () =>
      partitionInvoiceCandidates(accountInvoices, {
        dealId,
        query: isTypingQuery ? value : "",
        showLinkedToOtherDeals,
      }),
    [accountInvoices, dealId, isTypingQuery, value, showLinkedToOtherDeals]
  );

  const valueSync = useMemo(
    () =>
      computeInvoiceValueSync({
        matchedInvoice,
        currentValue: currentDealValue,
        currentCurrency: currentDealCurrency,
      }),
    [matchedInvoice, currentDealValue, currentDealCurrency]
  );

  const isPreviewingMatched = Boolean(
    matchedInvoice && activePreviewDocumentId === matchedInvoice.id
  );

  const handleContainerBlur = (e: React.FocusEvent<HTMLDivElement>) => {
    const nextTarget = e.relatedTarget as Node | null;
    if (nextTarget && containerRef.current?.contains(nextTarget)) {
      return;
    }
    setIsOpen(false);
    setIsTypingQuery(false);
  };

  const handleSelect = (doc: QuotationListItemDTO) => {
    onSelectInvoice(doc);
    setIsOpen(false);
    setIsTypingQuery(false);
  };

  const handlePreview = (
    e: React.MouseEvent<HTMLButtonElement>,
    docId: string
  ) => {
    e.preventDefault();
    e.stopPropagation();
    if (!onPreviewDocument) return;
    onPreviewDocument(activePreviewDocumentId === docId ? null : docId);
  };

  const hasDropdown = Boolean(companyId);
  const showPreviewAction = Boolean(matchedInvoice && onPreviewDocument);
  const inputRightPadClass =
    showPreviewAction && hasDropdown
      ? "pr-14"
      : showPreviewAction || hasDropdown
        ? "pr-8"
        : "pr-2.5";

  const renderInvoiceRow = (doc: QuotationListItemDTO, isOtherDeal: boolean) => {
    const isMatched = matchedInvoice?.id === doc.id;
    const isCurrentDealLink = doc.opportunityId === dealId;
    const isPreviewing = activePreviewDocumentId === doc.id;
    const amountLabel = formatCompactInvoiceAmount(doc.totalAmount, doc.currency);

    return (
      <div
        key={doc.id}
        className={`group flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg transition-colors ${
          isMatched
            ? "bg-[#3A3B3C] text-[#C7F33C]"
            : "text-slate-200 hover:bg-[#323437]"
        }`}
      >
        <button
          type="button"
          onClick={() => handleSelect(doc)}
          className="flex-1 min-w-0 text-left cursor-pointer"
        >
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="font-mono text-xs font-semibold truncate">
              {doc.quoteNumber}
            </span>
            {isCurrentDealLink && (
              <span className="px-1.5 py-0.5 rounded bg-[#C7F33C]/15 text-[9.5px] font-semibold text-[#C7F33C] shrink-0">
                Linked
              </span>
            )}
            {isOtherDeal && (
              <span className="px-1.5 py-0.5 rounded bg-[#2B2D30] text-[9.5px] font-medium text-slate-400 truncate max-w-[120px]">
                {doc.opportunityTopic || "Other deal"}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5 text-[11px] text-slate-400 mt-0.5 tabular-nums">
            <span>{formatInvoiceShortDate(doc.documentDate)}</span>
            <span>·</span>
            <span>
              {doc.itemCount} {doc.itemCount === 1 ? "item" : "items"}
            </span>
            <span>·</span>
            <span className="text-slate-300 font-medium">{amountLabel}</span>
          </div>
        </button>

        <div className="flex items-center gap-1 shrink-0">
          {onPreviewDocument && (
            <button
              type="button"
              onClick={(e) => handlePreview(e, doc.id)}
              title={isPreviewing ? "Close invoice preview" : "Preview invoice"}
              aria-label={`Preview ${doc.quoteNumber}`}
              className={`w-6 h-6 rounded-md flex items-center justify-center transition-colors cursor-pointer ${
                isPreviewing
                  ? "bg-[#C7F33C]/20 text-[#C7F33C]"
                  : "text-slate-400 hover:text-white hover:bg-[#44464A]"
              }`}
            >
              <Eye className="w-3.5 h-3.5" />
            </button>
          )}
          {isMatched && <Check className="w-3.5 h-3.5 text-[#C7F33C] shrink-0" />}
        </div>
      </div>
    );
  };

  return (
    <div ref={containerRef} onBlur={handleContainerBlur} className="space-y-1.5">
      <div className="relative">
        {matchedInvoice ? (
          <Link2 className="w-3.5 h-3.5 text-[#C7F33C] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
        ) : (
          <FileText className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
        )}

        <input
          ref={inputRef}
          type="text"
          name="invoiceId"
          value={value}
          autoComplete="off"
          onFocus={() => {
            if (hasDropdown) {
              setIsOpen(true);
              setIsTypingQuery(false);
            }
          }}
          onChange={(e) => {
            onChangeText(e.target.value);
            if (hasDropdown) {
              setIsOpen(true);
              setIsTypingQuery(true);
            }
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape" && isOpen) {
              e.stopPropagation();
              setIsOpen(false);
              setIsTypingQuery(false);
            }
          }}
          placeholder="e.g. INV122026-010"
          className={`w-full bg-[#2C2E30] border rounded-lg pl-8 ${inputRightPadClass} py-1.5 text-slate-100 text-[13px] placeholder:text-slate-500 focus:outline-none transition-colors ${
            isOpen
              ? "border-[#C7F33C]"
              : "border-[#3A3B3C]/80 focus:border-[#C7F33C]"
          }`}
        />

        <div className="absolute right-1.5 top-1/2 -translate-y-1/2 flex items-center gap-0.5">
          {showPreviewAction && matchedInvoice && (
            <button
              type="button"
              onClick={(e) => handlePreview(e, matchedInvoice.id)}
              title={
                isPreviewingMatched ? "Close invoice preview" : "Preview linked invoice"
              }
              aria-label={
                isPreviewingMatched ? "Close invoice preview" : "Preview linked invoice"
              }
              className={`w-6 h-6 rounded-md flex items-center justify-center transition-colors cursor-pointer ${
                isPreviewingMatched
                  ? "bg-[#C7F33C]/15 text-[#C7F33C]"
                  : "text-slate-400 hover:text-[#C7F33C] hover:bg-[#3A3B3C]"
              }`}
            >
              <Eye className="w-3.5 h-3.5" />
            </button>
          )}

          {hasDropdown && (
            <button
              type="button"
              onClick={() => {
                setIsOpen((prev) => {
                  const next = !prev;
                  if (next) setIsTypingQuery(false);
                  return next;
                });
                inputRef.current?.focus();
              }}
              title="Select account invoice"
              aria-label="Toggle account invoices"
              aria-expanded={isOpen}
              className="w-6 h-6 rounded-md flex items-center justify-center text-slate-400 hover:text-white hover:bg-[#3A3B3C] transition-colors cursor-pointer"
            >
              <ChevronDown
                className={`w-3.5 h-3.5 transition-transform duration-150 ${
                  isOpen ? "rotate-180 text-[#C7F33C]" : ""
                }`}
              />
            </button>
          )}
        </div>

        {isOpen && hasDropdown && (
          <div
            tabIndex={-1}
            className="absolute right-0 top-full mt-1.5 w-full sm:w-[320px] max-w-[calc(100vw-32px)] bg-[#252728] border border-[#4E4F50] rounded-xl overflow-hidden z-50"
          >
            <div className="flex items-center justify-between px-3 py-2 border-b border-[#3A3B3C]/70">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                Account Invoices
              </span>
              <span className="text-[10.5px] text-slate-400 tabular-nums">
                {isLoading && !data
                  ? "Loading..."
                  : `${partitions.available.length} available`}
              </span>
            </div>

            <div className="max-h-60 overflow-y-auto custom-scrollbar p-1.5 space-y-0.5">
              {isLoading && !data ? (
                <div className="flex items-center justify-center gap-2 py-5 text-xs text-slate-400">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#C7F33C]" />
                  <span>Loading invoices...</span>
                </div>
              ) : partitions.available.length === 0 &&
                partitions.linkedOther.length === 0 ? (
                <div className="px-2.5 py-4 text-center space-y-1">
                  <p className="text-xs text-slate-300 font-medium">
                    No unlinked invoices found
                  </p>
                  <p className="text-[11px] text-slate-500">
                    Type any invoice number manually to save as free text.
                  </p>
                </div>
              ) : (
                <>
                  {partitions.available.map((doc) => renderInvoiceRow(doc, false))}
                  {partitions.linkedOther.length > 0 && (
                    <div className="pt-1.5 mt-1.5 border-t border-[#3A3B3C]/60 space-y-0.5">
                      <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                        Linked to other deals
                      </div>
                      {partitions.linkedOther.map((doc) =>
                        renderInvoiceRow(doc, true)
                      )}
                    </div>
                  )}
                </>
              )}
            </div>

            {partitions.linkedOtherTotal > 0 && (
              <div className="border-t border-[#3A3B3C]/70 px-2 py-1.5 bg-[#1F2023]">
                <button
                  type="button"
                  onClick={() => setShowLinkedToOtherDeals((prev) => !prev)}
                  className="w-full text-left px-1.5 py-1 rounded-md text-[11px] text-slate-400 hover:text-slate-200 hover:bg-[#2E3033] transition-colors cursor-pointer"
                >
                  {showLinkedToOtherDeals
                    ? "Hide linked to other deals"
                    : `Show linked to other deals (${partitions.linkedOtherTotal})`}
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {matchedInvoice && (valueSync.hasMismatch || valueSync.shouldAutoFill) && (
        <button
          type="button"
          onClick={() => onSyncValueFromInvoice(matchedInvoice)}
          className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-[#C7F33C]/10 hover:bg-[#C7F33C]/20 border border-[#C7F33C]/25 text-[11px] font-medium text-[#C7F33C] transition-colors cursor-pointer tabular-nums"
          title={`Apply ${valueSync.formattedAmount} (${matchedInvoice.currency}) from ${matchedInvoice.quoteNumber}`}
        >
          <RefreshCw className="w-3 h-3" />
          <span>
            {valueSync.shouldAutoFill
              ? `Fill ${valueSync.formattedAmount}`
              : `Sync ${valueSync.formattedAmount}`}
          </span>
        </button>
      )}
    </div>
  );
}
