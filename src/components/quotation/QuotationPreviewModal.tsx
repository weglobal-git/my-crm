"use client";

import React, { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { QuoteStatus } from "@prisma/client";
import {
  Check,
  CopyPlus,
  FileSpreadsheet,
  Link2,
  Printer,
  RefreshCw,
  X,
} from "lucide-react";
import {
  DEFAULT_BANK_ACCOUNT,
  DEFAULT_IMPORTANT_NOTES,
  QUOTATION_DOCUMENT_TYPE_META,
  QuotationDetailDTO,
  QuotationDocumentType,
  calculateFormalDocumentFinancials,
  sanitizeDocumentNumber,
} from "@/lib/quotation/quotation-dto";
import { syncQuotationPricesToCompanyPrice } from "@/lib/actions/quotation";
import {
  FormalDocumentData,
  FormalDocumentRowView,
  QuotationFormalDocument,
} from "./QuotationFormalDocument";
import { FlatSelect } from "@/components/ui/FormControls";

interface QuotationPreviewModalProps {
  quotation: QuotationDetailDTO;
  onClose: () => void;
  onStatusChange?: (id: string, nextStatus: QuoteStatus) => Promise<void>;
  onRequote?: (id: string, overrideDocType?: QuotationDocumentType) => void;
  onOpenLinkedDocument?: (id: string) => void;
  isRequoting?: boolean;
}

const STATUS_OPTIONS: Array<{ value: QuoteStatus; label: string }> = [
  { value: QuoteStatus.DRAFT, label: "Draft" },
  { value: QuoteStatus.SENT, label: "Sent" },
  { value: QuoteStatus.APPROVED, label: "Approved" },
  { value: QuoteStatus.REJECTED, label: "Rejected" },
  { value: QuoteStatus.INVOICED, label: "Invoiced" },
];

export function QuotationPreviewModal({
  quotation,
  onClose,
  onStatusChange,
  onRequote,
  onOpenLinkedDocument,
  isRequoting = false,
}: QuotationPreviewModalProps) {
  const [updatingStatus, setUpdatingStatus] = useState(false);
  const [isSyncingPrices, setIsSyncingPrices] = useState(false);
  const [syncResult, setSyncResult] = useState<{
    syncedCount: number;
    productCount: number;
  } | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);

  useEffect(() => {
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

  const handleSyncToCompanyPrice = async () => {
    if (isSyncingPrices || !hasSyncableFgPrices) return;
    setIsSyncingPrices(true);
    setSyncError(null);
    try {
      const res = await syncQuotationPricesToCompanyPrice(quotation.id);
      setSyncResult({
        syncedCount: res.syncedCount,
        productCount: res.productCount,
      });
    } catch (err) {
      console.error("Failed to sync quotation prices to CompanyPrice:", err);
      setSyncError(
        err instanceof Error
          ? err.message
          : "Failed to sync prices to Customer Price List."
      );
    } finally {
      setIsSyncingPrices(false);
    }
  };

  const docMeta =
    QUOTATION_DOCUMENT_TYPE_META[quotation.documentType] ||
    QUOTATION_DOCUMENT_TYPE_META.QUOTATION;

  const formalData = useMemo<FormalDocumentData>(() => {
    const rows: FormalDocumentRowView[] = quotation.items.map((item) => {
      const units =
        item.units > 0
          ? item.units
          : item.quantity > 0
          ? item.quantity *
            (item.cartonQtySnapshot && item.cartonQtySnapshot > 0
              ? item.cartonQtySnapshot
              : 1)
          : 0;

      const ctnNwTotal =
        typeof item.totalNetWeight === "number" && item.totalNetWeight > 0
          ? item.totalNetWeight
          : item.quantity > 0 && item.netWeightSnapshot && item.netWeightSnapshot > 0
          ? Math.round(
              item.quantity *
                (item.cartonQtySnapshot && item.cartonQtySnapshot > 0
                  ? item.cartonQtySnapshot
                  : 1) *
                item.netWeightSnapshot *
                1000
            ) / 1000
          : 0;

      return {
        rowKey: item.id,
        itemType: item.itemType,
        freeKeyCategory: item.freeKeyCategory ?? null,
        productId: item.productId,
        variantId: item.variantId,
        selectedFormulaName: item.formulaNameSnapshot,
        productName: item.productNameSnapshot,
        thaiDescription: item.thaiDescriptionSnapshot || "",
        brand: item.brandSnapshot,
        category: item.categorySnapshot,
        imageUrl: item.imageUrlSnapshot,
        websiteUrl: item.websiteUrlSnapshot,
        formulas: item.formulasSnapshot,
        hsCode: item.hsCodeSnapshot || "",
        cartonQty: item.cartonQtySnapshot,
        netWeight: item.netWeightSnapshot,
        cartonGw: item.cartonGwSnapshot,
        cartonDim: item.cartonDimSnapshot || "",
        cbm: item.cbmSnapshot,
        cartons: item.quantity,
        units,
        ctnNwTotal,
        ctnGwTotal: item.totalWeight || 0,
        cbmTotal: item.totalCBM || 0,
        unitPrice: item.unitPrice,
        lineTotal: item.totalPrice,
        isManualPrice: item.isManualPrice,
      };
    });

    const totalNetWeight =
      quotation.totalNetWeight > 0
        ? quotation.totalNetWeight
        : Math.round(rows.reduce((sum, r) => sum + r.ctnNwTotal, 0) * 1000) / 1000;

    const linesSum =
      Math.round(rows.reduce((sum, r) => sum + r.lineTotal, 0) * 100) / 100;
    const financials = calculateFormalDocumentFinancials({
      linesSum,
      discountType: quotation.discountType,
      discountValue: quotation.discountValue,
      vatRate: quotation.vatRate,
    });

    return {
      documentType: quotation.documentType,
      documentNumber: quotation.quoteNumber,
      documentDate: quotation.documentDate || quotation.createdAt,
      termOfDelivery: quotation.incoterm || "FACTORY EX-WORK",
      shippedFrom: quotation.shippedFrom || "Bangkok, Thailand",
      shippedTo: quotation.shippedTo || quotation.customerSnapshot.country || "",
      preparedBy: quotation.preparedBy || quotation.creatorName,
      customer: quotation.customerSnapshot,
      currency: quotation.currency,
      countryOfOrigin: quotation.countryOfOrigin || "Thailand",
      shippingMark: quotation.shippingMark || "",
      paymentTerm: quotation.paymentTerm || "",
      bankAccount: quotation.bankAccountSnapshot || DEFAULT_BANK_ACCOUNT,
      remarks: quotation.note || "",
      discountType: quotation.discountType,
      discountValue: quotation.discountValue,
      discountLabel: quotation.discountLabel || "",
      discountAmount: quotation.discountAmount || financials.discountAmount,
      vatRate: quotation.vatRate,
      vatAmount: quotation.vatAmount || financials.vatAmount,
      linesSum: financials.linesSum,
      subtotalAfterDiscount:
        quotation.subtotalAmount || financials.subtotalAfterDiscount,
      grandTotal: quotation.totalAmount || financials.grandTotal,
      totalCartons: quotation.totalCartons,
      totalNetWeight,
      totalWeight: quotation.totalWeight,
      totalCBM: quotation.totalCBM,
      totalUnits: quotation.totalPieces,
      importantNotes:
        quotation.importantNotes && quotation.importantNotes.length > 0
          ? quotation.importantNotes
          : [...DEFAULT_IMPORTANT_NOTES],
      layoutOptions: quotation.layoutOptions,
      rows,
    };
  }, [quotation]);

  const handleStatusSelect = async (next: QuoteStatus) => {
    if (!onStatusChange || next === quotation.status || updatingStatus) return;
    setUpdatingStatus(true);
    try {
      await onStatusChange(quotation.id, next);
    } finally {
      setUpdatingStatus(false);
    }
  };

  const handleExportCsv = () => {
    const headers = [
      "Document No",
      "Document Type",
      "Customer",
      "No.",
      "Product Descriptions",
      "Thai-Description",
      "HS.Code",
      "#CTN",
      "CTN-NW (KG)",
      "CTN-GW (KG)",
      "CBM",
      "Units",
      `Unit Price (${quotation.currency})`,
      `Total (${quotation.currency})`,
    ];
    const escapeCsv = (val: unknown) =>
      `"${String(val ?? "").replace(/"/g, '""')}"`;
    const csvRows = [headers.map(escapeCsv).join(",")];
    formalData.rows.forEach((r, idx) => {
      csvRows.push(
        [
          quotation.quoteNumber,
          quotation.documentType,
          quotation.customerSnapshot.companyName,
          idx + 1,
          r.productName,
          r.thaiDescription,
          r.hsCode,
          r.cartons || "",
          r.ctnNwTotal || "",
          r.ctnGwTotal || "",
          r.cbmTotal || "",
          r.units || "",
          r.unitPrice.toFixed(2),
          r.lineTotal.toFixed(2),
        ]
          .map(escapeCsv)
          .join(",")
      );
    });

    const blob = new Blob(["\uFEFF" + csvRows.join("\r\n")], {
      type: "text/csv;charset=utf-8;",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.setAttribute(
      "download",
      `${sanitizeDocumentNumber(quotation.quoteNumber)}.csv`
    );
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      id="quotation-preview-overlay"
      className="fixed inset-0 z-[210] flex items-center justify-center bg-black/80 p-3 sm:p-6 overflow-y-auto"
    >
      <style
        dangerouslySetInnerHTML={{
          __html: `
        @page {
          size: A4 portrait;
          margin: 10mm 0;
        }
        @media print {
          html,
          body {
            margin: 0 !important;
            padding: 0 !important;
            height: auto !important;
            min-height: 0 !important;
            overflow: visible !important;
            background: white !important;
            color: #0f172a !important;
          }
          body > *:not(#quotation-preview-overlay):not(:has(#quotation-preview-overlay)) {
            display: none !important;
          }
          #quotation-preview-overlay {
            position: static !important;
            inset: auto !important;
            width: 100% !important;
            height: auto !important;
            min-height: 0 !important;
            max-height: none !important;
            margin: 0 !important;
            padding: 0 !important;
            background: white !important;
            overflow: visible !important;
            display: block !important;
          }
          #quotation-preview-card {
            position: static !important;
            width: 100% !important;
            max-width: 100% !important;
            height: auto !important;
            min-height: 0 !important;
            max-height: none !important;
            overflow: visible !important;
            border: none !important;
            border-radius: 0 !important;
            background: white !important;
            margin: 0 !important;
            padding: 0 !important;
            display: block !important;
          }
          #quotation-preview-scroll {
            display: block !important;
            height: auto !important;
            min-height: 0 !important;
            overflow: visible !important;
            max-height: none !important;
            padding: 0 10mm !important;
            margin: 0 !important;
            background: white !important;
            box-sizing: border-box !important;
          }
          .formal-quotation-sheet {
            width: 100% !important;
            max-width: 100% !important;
            border: none !important;
            border-radius: 0 !important;
            padding: 2mm 0 !important;
            margin: 0 !important;
            box-sizing: border-box !important;
            -webkit-print-color-adjust: exact !important;
            print-color-adjust: exact !important;
          }
          .formal-quotation-sheet thead {
            display: table-header-group !important;
          }
          .formal-quotation-sheet tfoot {
            display: table-row-group !important;
          }
          .formal-doc-row {
            page-break-inside: avoid !important;
            break-inside: avoid !important;
          }
          #quotation-preview-overlay header.sb-header {
            display: flex !important;
            visibility: visible !important;
          }
          .print-hidden {
            display: none !important;
          }
        }
      `,
        }}
      />

      <div
        id="quotation-preview-card"
        className="w-full max-w-5xl h-[94vh] bg-[#252728] border border-[#4E4F50] rounded-2xl flex flex-col overflow-hidden my-auto"
      >
        {/* Top Action Bar (Hidden in Print) */}
        <div className="px-4 py-3 bg-[#1E1F21] border-b border-[#3A3B3C] flex flex-col gap-2 shrink-0 print-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="font-mono text-xs font-bold text-[#C7F33C] bg-[#C7F33C]/10 border border-[#C7F33C]/30 px-2.5 py-1 rounded-lg">
                {quotation.quoteNumber}
              </span>
              <span className="text-[10.5px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-md bg-[#3A3B3C] border border-[#4E4F50] text-slate-200">
                {docMeta.shortLabel}
              </span>
              <div className="min-w-0">
                <p className="text-xs font-semibold text-slate-100 truncate">
                  {quotation.customerSnapshot.companyName}
                </p>
                <p className="text-[11px] text-slate-400 truncate">
                  {quotation.itemCount} {quotation.itemCount === 1 ? "row" : "rows"} · By{" "}
                  {quotation.preparedBy || quotation.creatorName}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              {onStatusChange && (
                <div className="w-[148px]">
                  <FlatSelect
                    compact
                    ariaLabel="Document status"
                    disabled={updatingStatus}
                    value={quotation.status}
                    options={STATUS_OPTIONS.map((opt) => ({
                      value: opt.value,
                      label: `Status: ${opt.label}`,
                    }))}
                    onChange={(val) => handleStatusSelect(val as QuoteStatus)}
                    className="!bg-[#3A3B3C] !py-1.5 !px-2.5 !text-xs font-semibold"
                  />
                </div>
              )}

              {hasSyncableFgPrices && (
                <button
                  type="button"
                  disabled={isSyncingPrices}
                  onClick={() => void handleSyncToCompanyPrice()}
                  title="Sync FG unit prices from this document to Customer Price List (CompanyPrice in THB) for Overview Report & future quotes"
                  className={`px-2.5 py-1.5 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 ${
                    syncResult
                      ? "bg-emerald-950/60 border-emerald-700/70 text-emerald-300"
                      : "bg-[#3A3B3C] hover:bg-[#4E4F50] border-[#4E4F50] text-slate-100 hover:text-[#C7F33C]"
                  }`}
                >
                  {syncResult ? (
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                  ) : (
                    <RefreshCw
                      className={`w-3.5 h-3.5 text-[#C7F33C] ${
                        isSyncingPrices ? "animate-spin" : ""
                      }`}
                    />
                  )}
                  <span>
                    {isSyncingPrices
                      ? "Syncing..."
                      : syncResult
                      ? `Synced (${syncResult.syncedCount})`
                      : "Sync to Price List"}
                  </span>
                </button>
              )}

              {onRequote && (
                <>
                  <button
                    type="button"
                    disabled={isRequoting}
                    onClick={() => onRequote(quotation.id)}
                    className="px-3 py-1.5 rounded-xl bg-[#3A3B3C] hover:bg-[#4E4F50] border border-[#4E4F50] text-slate-100 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
                  >
                    <CopyPlus className="w-3.5 h-3.5 text-[#C7F33C]" />
                    <span>{isRequoting ? "Loading..." : "Re-quote"}</span>
                  </button>
                  {quotation.documentType === "QUOTATION" && (
                    <button
                      type="button"
                      disabled={isRequoting}
                      onClick={() => onRequote(quotation.id, "INVOICE")}
                      className="px-2.5 py-1.5 rounded-xl bg-[#3A3B3C] hover:bg-[#4E4F50] border border-[#4E4F50] text-slate-200 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
                      title="Copy items into a new Invoice and link automatically"
                    >
                      → Invoice
                    </button>
                  )}
                </>
              )}

              <button
                type="button"
                onClick={handleExportCsv}
                className="px-3 py-1.5 rounded-xl bg-[#3A3B3C] hover:bg-[#4E4F50] border border-[#4E4F50] text-slate-100 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-[#C7F33C]" />
                <span>CSV</span>
              </button>

              <button
                type="button"
                onClick={() => window.print()}
                className="px-3.5 py-1.5 rounded-xl bg-[#C7F33C] hover:bg-[#b0d635] text-black text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Print / PDF</span>
              </button>

              <button
                type="button"
                onClick={onClose}
                className="p-1.5 rounded-xl bg-[#3A3B3C] hover:bg-[#4E4F50] border border-[#4E4F50] text-slate-300 hover:text-white transition-colors cursor-pointer"
                title="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Linked Documents (Parent QT <-> Child Invoice / Revisions) & Sync Feedback */}
          {(quotation.revisionOfQuoteNumber ||
            (quotation.linkedChildren && quotation.linkedChildren.length > 0) ||
            syncError) && (
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-[#2E3032] text-[11px]">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="inline-flex items-center gap-1 text-slate-400 font-semibold">
                  <Link2 className="w-3 h-3 text-[#C7F33C]" />
                  <span>Linked:</span>
                </span>
                {quotation.revisionOfQuoteNumber && (
                  quotation.revisionOfId && onOpenLinkedDocument ? (
                    <button
                      type="button"
                      onClick={() => onOpenLinkedDocument(quotation.revisionOfId!)}
                      className="px-2 py-0.5 rounded-full bg-[#252728] hover:bg-[#3A3B3C] border border-[#4E4F50] text-slate-200 hover:text-[#C7F33C] font-mono text-[10.5px] font-semibold transition-colors cursor-pointer"
                    >
                      From {quotation.revisionOfQuoteNumber}
                    </button>
                  ) : (
                    <span className="px-2 py-0.5 rounded-full bg-[#252728] border border-[#4E4F50] text-slate-400 font-mono text-[10.5px]">
                      From {quotation.revisionOfQuoteNumber}
                    </span>
                  )
                )}
                {(quotation.linkedChildren || []).map((child) => (
                  <button
                    key={child.id}
                    type="button"
                    disabled={!onOpenLinkedDocument}
                    onClick={() => onOpenLinkedDocument?.(child.id)}
                    className="px-2 py-0.5 rounded-full bg-emerald-950/60 hover:bg-emerald-900/70 border border-emerald-800/70 text-emerald-300 font-mono text-[10.5px] font-bold transition-colors cursor-pointer disabled:cursor-default"
                  >
                    &rarr; {child.quoteNumber} (
                    {QUOTATION_DOCUMENT_TYPE_META[child.documentType]?.shortLabel ||
                      "Doc"}
                    )
                  </button>
                ))}
              </div>
              {syncError && (
                <span className="text-[11px] text-red-400 font-medium">
                  {syncError}
                </span>
              )}
            </div>
          )}
        </div>

        {/* Scrollable White A4 Document Preview */}
        <div
          id="quotation-preview-scroll"
          className="flex-1 overflow-y-auto p-4 sm:p-6 bg-[#18191A] flex flex-col items-center hide-scrollbar"
        >
          <QuotationFormalDocument data={formalData} editable={false} />
        </div>
      </div>
    </div>,
    document.body
  );
}
