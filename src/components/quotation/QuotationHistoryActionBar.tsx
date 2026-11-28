"use client";

import React, { useEffect, useMemo, useState } from "react";
import { QuoteStatus } from "@prisma/client";
import {
  Check,
  CopyPlus,
  FileText,
  Link2,
  Loader2,
  RefreshCw,
  Trash2,
} from "lucide-react";
import {
  QuotationDetailDTO,
  QuotationDocumentType,
} from "@/lib/quotation/quotation-dto";
import { syncQuotationPricesToCompanyPrice } from "@/lib/actions/quotation";
import { FlatSelect } from "@/components/ui/FormControls";

interface QuotationHistoryActionBarProps {
  quotation: QuotationDetailDTO;
  canDelete: boolean;
  isRequoting: boolean;
  isDeleting: boolean;
  onStatusChange: (id: string, nextStatus: QuoteStatus) => Promise<void>;
  onRequote: (id: string, overrideDocType?: QuotationDocumentType) => void;
  onOpenLinkedDocument: (id: string) => void;
  onDelete: (id: string) => Promise<void>;
}

const STATUS_OPTIONS: Array<{ value: QuoteStatus; label: string }> = [
  { value: QuoteStatus.DRAFT, label: "Draft" },
  { value: QuoteStatus.SENT, label: "Sent" },
  { value: QuoteStatus.APPROVED, label: "Approved" },
  { value: QuoteStatus.REJECTED, label: "Rejected" },
  { value: QuoteStatus.INVOICED, label: "Invoiced" },
];

export function QuotationHistoryActionBar({
  quotation,
  canDelete,
  isRequoting,
  isDeleting,
  onStatusChange,
  onRequote,
  onOpenLinkedDocument,
  onDelete,
}: QuotationHistoryActionBarProps) {
  const [updatingStatus, setUpdatingStatus] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [isSyncingPrices, setIsSyncingPrices] = useState(false);
  const [syncResult, setSyncResult] = useState<{ syncedCount: number } | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);

  useEffect(() => {
    setConfirmDelete(false);
    setSyncResult(null);
    setSyncError(null);
  }, [quotation.id]);

  const hasSyncableFgPrices = useMemo(
    () =>
      quotation.items.some(
        (it) => it.itemType === "PRODUCT" && Boolean(it.variantId) && it.unitPrice > 0
      ),
    [quotation.items]
  );

  const handleStatusSelect = async (next: QuoteStatus) => {
    if (next === quotation.status || updatingStatus) return;
    setUpdatingStatus(true);
    try {
      await onStatusChange(quotation.id, next);
    } finally {
      setUpdatingStatus(false);
    }
  };

  const handleSyncPrices = async () => {
    if (isSyncingPrices || !hasSyncableFgPrices) return;
    setIsSyncingPrices(true);
    setSyncError(null);
    try {
      const res = await syncQuotationPricesToCompanyPrice(quotation.id);
      setSyncResult({ syncedCount: res.syncedCount });
    } catch (err) {
      setSyncError(
        err instanceof Error
          ? err.message
          : "Failed to sync prices to Customer Price List."
      );
    } finally {
      setIsSyncingPrices(false);
    }
  };

  return (
    <div className="w-full max-w-[820px] mb-3.5 space-y-1.5 print-hidden">
      <div className="px-3 py-2 rounded-xl bg-[#202123] flex flex-wrap items-center justify-between gap-2">
        {/* Left: Status + Linked QT <-> INV references */}
        <div className="flex items-center gap-2 flex-wrap min-w-0">
          <span className="font-mono text-xs font-semibold text-[#C7F33C]">
            {quotation.quoteNumber}
          </span>
          <span className="text-[11px] text-slate-400 truncate max-w-[180px]">
            {quotation.companyName}
          </span>

          <div className="w-[110px]">
            <FlatSelect
              value={quotation.status}
              onChange={(val) => void handleStatusSelect(val as QuoteStatus)}
              disabled={updatingStatus}
              options={STATUS_OPTIONS}
              className="py-1 text-[11px] bg-[#18191A] border-transparent hover:bg-[#2A2C2E]"
            />
          </div>

          {quotation.revisionOfId && quotation.revisionOfQuoteNumber && (
            <button
              type="button"
              onClick={() => onOpenLinkedDocument(quotation.revisionOfId!)}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] text-[10.5px] font-medium text-slate-300 hover:text-white cursor-pointer transition-colors"
              title={`Open source document ${quotation.revisionOfQuoteNumber}`}
            >
              <Link2 className="w-3 h-3 text-slate-400" />
              <span>From {quotation.revisionOfQuoteNumber}</span>
            </button>
          )}

          {quotation.linkedChildren?.map((child) => (
            <button
              key={child.id}
              type="button"
              onClick={() => onOpenLinkedDocument(child.id)}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-emerald-950/50 hover:bg-emerald-900/50 text-[10.5px] font-medium text-emerald-300 cursor-pointer transition-colors"
              title={`Open linked document ${child.quoteNumber}`}
            >
              <FileText className="w-3 h-3" />
              <span>{child.quoteNumber}</span>
            </button>
          ))}
        </div>

        {/* Right: Minimal borderless actions */}
        <div className="flex items-center gap-1.5 flex-wrap">
          {hasSyncableFgPrices && (
            <button
              type="button"
              disabled={isSyncingPrices}
              onClick={() => void handleSyncPrices()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] text-[11px] font-medium text-slate-200 hover:text-[#C7F33C] cursor-pointer transition-colors disabled:opacity-50"
              title="Sync prices from this document to Customer Price List (THB)"
            >
              <RefreshCw
                className={`w-3 h-3 text-[#C7F33C] ${isSyncingPrices ? "animate-spin" : ""}`}
              />
              <span>{syncResult ? "Synced" : "Sync Prices"}</span>
            </button>
          )}

          {(quotation.documentType === "QUOTATION" ||
            quotation.documentType === "PROFORMA_INVOICE") && (
            <button
              type="button"
              disabled={isRequoting}
              onClick={() => onRequote(quotation.id, "INVOICE")}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] text-[11px] font-medium text-slate-200 hover:text-white cursor-pointer transition-colors disabled:opacity-50"
              title="Create Invoice from this quotation in Builder"
            >
              {isRequoting ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <FileText className="w-3 h-3 text-[#C7F33C]" />
              )}
              <span>To Invoice</span>
            </button>
          )}

          <button
            type="button"
            disabled={isRequoting}
            onClick={() => onRequote(quotation.id)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#C7F33C]/15 hover:bg-[#C7F33C]/25 text-[11px] font-semibold text-[#C7F33C] cursor-pointer transition-colors disabled:opacity-50"
            title="Open a copy of this document in Builder to edit or re-quote"
          >
            {isRequoting ? (
              <Loader2 className="w-3 h-3 animate-spin" />
            ) : (
              <CopyPlus className="w-3 h-3" />
            )}
            <span>Re-quote</span>
          </button>

          {canDelete &&
            (confirmDelete ? (
              <div className="inline-flex items-center gap-1 pl-1">
                <button
                  type="button"
                  disabled={isDeleting}
                  onClick={() => void onDelete(quotation.id)}
                  className="px-2 py-1 rounded-lg bg-red-600/80 hover:bg-red-600 text-[10.5px] font-semibold text-white cursor-pointer transition-colors disabled:opacity-50"
                >
                  {isDeleting ? "Deleting..." : "Confirm"}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  className="px-2 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-[10.5px] text-slate-300 cursor-pointer transition-colors"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                className="p-1.5 rounded-lg text-slate-500 hover:text-red-400 hover:bg-red-950/40 cursor-pointer transition-colors"
                title="Delete document"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            ))}
        </div>
      </div>

      {syncResult && (
        <div className="px-3 py-1.5 rounded-lg bg-emerald-950/40 text-[11px] text-emerald-300 flex items-center gap-1.5">
          <Check className="w-3.5 h-3.5 shrink-0" />
          <span>
            Synced {syncResult.syncedCount} variant{" "}
            {syncResult.syncedCount === 1 ? "price" : "prices"} to Customer Price List (THB).
          </span>
        </div>
      )}
      {syncError && (
        <div className="px-3 py-1.5 rounded-lg bg-red-950/40 text-[11px] text-red-300">
          {syncError}
        </div>
      )}
    </div>
  );
}
