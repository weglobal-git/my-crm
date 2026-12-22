"use client";

import React, { useCallback, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { createPortal } from "react-dom";
import useSWR, { useSWRConfig } from "swr";
import {
  ArrowLeft,
  CopyPlus,
  Edit3,
  FileText,
  Loader2,
  PanelLeftClose,
  Printer,
} from "lucide-react";
import {
  getQuotationById,
  getRequotePayload,
} from "@/lib/actions/quotation";
import { buildFormalDocumentDataFromDetail } from "@/lib/quotation/quotation-history-tree";
import {
  QUOTATION_DOCUMENT_TYPE_META,
  type QuotationDetailDTO,
  type RequoteSeed,
} from "@/lib/quotation/quotation-dto";
import type { ProductListItemDTO, ProductOverviewDTO } from "@/lib/product/product-dto";
import { QuotationFormalDocument } from "@/components/quotation/QuotationFormalDocument";
import {
  accountDocumentsKey,
  type AccountDocumentBuilderAction,
} from "./AccountDocumentsSection";

const ProductCatalogPrintModal = dynamic(
  () =>
    import("@/components/product/ProductCatalogPrintModal").then(
      (m) => m.ProductCatalogPrintModal
    ),
  { ssr: false }
);

interface BuilderModalSession {
  key: number;
  selectedProducts: ProductListItemDTO[];
  initialOverviews: ProductOverviewDTO[];
  initialSeed: RequoteSeed | null;
}

/**
 * Shared state hook driving the slide-out A4 Document Preview + lazy Quotation Builder modal
 * cleanly from BOTH EditDealPanel (/pipeline) and EditAccountPanel (/contact).
 */
export function useAccountDocumentCompanion(params: {
  resetKey: string;
  onOpenDocumentPreview?: () => void;
}) {
  const [activeDocumentId, setActiveDocumentId] = useState<string | null>(null);
  const [builderAction, setBuilderAction] = useState<
    (AccountDocumentBuilderAction & { seq: number }) | null
  >(null);
  const [prevResetKey, setPrevResetKey] = useState(params.resetKey);

  if (params.resetKey !== prevResetKey) {
    setPrevResetKey(params.resetKey);
    setActiveDocumentId(null);
    setBuilderAction(null);
  }

  const selectDocument = useCallback(
    (docId: string | null) => {
      setActiveDocumentId(docId);
      if (docId) {
        params.onOpenDocumentPreview?.();
      }
    },
    [params]
  );

  const openDocumentBuilder = useCallback((req: AccountDocumentBuilderAction) => {
    setBuilderAction({ ...req, seq: Date.now() });
  }, []);

  const clearBuilderAction = useCallback(() => setBuilderAction(null), []);

  return {
    activeDocumentId,
    setActiveDocumentId,
    selectDocument,
    builderAction,
    openDocumentBuilder,
    clearBuilderAction,
  };
}

export interface AccountDocumentCompanionOverlayProps {
  portalHostId: string;
  companyId: string | null | undefined;
  dealId?: string | null;
  documentId: string | null;
  onCloseDocument: () => void;
  onSelectDocument: (docId: string | null) => void;
  builderAction: (AccountDocumentBuilderAction & { seq: number }) | null;
  onConsumeBuilderAction: () => void;
  toast: (options: {
    title: string;
    description?: string;
    type?: "success" | "error" | "warning" | "info";
  }) => void;
}

/**
 * Side-by-side slide-out A4 Document Preview rendered inside SlideOverPanel's left companion
 * host (matching AI Mode's smooth zero-shift GPU slide) + lazy Quotation Builder modal for
 * Create / Edit / Duplicate. Zero shadows, zero useEffect.
 */
export function AccountDocumentCompanionOverlay({
  portalHostId,
  companyId,
  dealId = null,
  documentId,
  onCloseDocument,
  onSelectDocument,
  builderAction,
  onConsumeBuilderAction,
  toast,
}: AccountDocumentCompanionOverlayProps) {
  const { mutate: globalMutate } = useSWRConfig();
  const [builderSession, setBuilderSession] = useState<BuilderModalSession | null>(null);
  const [isLoadingBuilder, setIsLoadingBuilder] = useState(false);
  const [lastHandledSeq, setLastHandledSeq] = useState<number>(0);

  const { data: quotation, isLoading, error } = useSWR<QuotationDetailDTO | null>(
    documentId ? ["account-document-detail", documentId] : null,
    () => getQuotationById(documentId!),
    {
      revalidateOnFocus: false,
      dedupingInterval: 30_000,
    }
  );

  const formalData = useMemo(
    () => (quotation ? buildFormalDocumentDataFromDetail(quotation) : null),
    [quotation]
  );

  const launchBuilder = useCallback(
    async (action: AccountDocumentBuilderAction) => {
      if (isLoadingBuilder) return;
      if (action.mode === "new") {
        setBuilderSession({
          key: Date.now(),
          selectedProducts: [],
          initialOverviews: [],
          initialSeed: null,
        });
        return;
      }
      setIsLoadingBuilder(true);
      try {
        const payload = await getRequotePayload(action.docId, undefined, action.mode);
        setBuilderSession({
          key: Date.now(),
          selectedProducts: payload.selectedProducts,
          initialOverviews: payload.initialOverviews,
          initialSeed: payload.seed,
        });
      } catch (err) {
        toast({
          title: "Cannot open document",
          description: err instanceof Error ? err.message : "Please try again.",
          type: "error",
        });
      } finally {
        setIsLoadingBuilder(false);
      }
    },
    [isLoadingBuilder, toast]
  );

  if (builderAction && builderAction.seq !== lastHandledSeq) {
    setLastHandledSeq(builderAction.seq);
    onConsumeBuilderAction();
    void launchBuilder(builderAction);
  }

  const hostEl =
    typeof document !== "undefined" ? document.getElementById(portalHostId) : null;

  const docMeta = quotation
    ? QUOTATION_DOCUMENT_TYPE_META[quotation.documentType] ??
      QUOTATION_DOCUMENT_TYPE_META.QUOTATION
    : null;

  const previewNode = documentId ? (
    <div className="h-full w-full bg-[#1F2023] flex flex-col overflow-hidden text-[#E8EAED]">
      {/* Scoped Print CSS for crisp A4 output */}
      <style
        dangerouslySetInnerHTML={{
          __html: `
        @media print {
          body * { visibility: hidden !important; }
          #account-doc-print-area, #account-doc-print-area * { visibility: visible !important; }
          #account-doc-print-area {
            position: fixed !important;
            inset: 0 !important;
            width: 100% !important;
            background: #ffffff !important;
            overflow: visible !important;
            padding: 0 !important;
            margin: 0 !important;
          }
        }
      `,
        }}
      />

      {/* Top Action Header */}
      <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-[#1C1C1D] bg-[#1F2023] shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={onCloseDocument}
            aria-label="Back"
            title="Close preview"
            className="lg:hidden p-1.5 -ml-1 rounded-full text-slate-400 hover:text-white hover:bg-[#2E3033] cursor-pointer shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <FileText className="w-4 h-4 text-[#C7F33C] shrink-0" />
          <span className="font-mono text-[13px] font-semibold text-slate-100 truncate">
            {quotation?.quoteNumber || "Loading document..."}
          </span>
          {docMeta && (
            <span className="px-1.5 py-0.5 rounded bg-[#2B2D30] text-[10px] font-bold text-[#C7F33C] shrink-0">
              {docMeta.shortLabel}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {quotation && (
            <>
              <button
                type="button"
                onClick={() => window.print()}
                className="h-7 px-2.5 rounded-lg bg-[#C7F33C] hover:bg-[#b5dc35] text-black text-[11px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer"
                title="Print A4 PDF"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Print</span>
              </button>
              <button
                type="button"
                disabled={isLoadingBuilder}
                onClick={() => void launchBuilder({ mode: "duplicate", docId: quotation.id })}
                className="h-7 px-2 rounded-lg bg-[#2A2C2F] hover:bg-[#3A3B3C] border border-[#3E4042] text-slate-200 text-[11px] font-medium inline-flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-50"
                title="Duplicate to new document"
              >
                <CopyPlus className="w-3.5 h-3.5" />
                <span className="hidden xl:inline">Duplicate</span>
              </button>
              <button
                type="button"
                disabled={isLoadingBuilder}
                onClick={() => void launchBuilder({ mode: "edit", docId: quotation.id })}
                className="h-7 px-2 rounded-lg bg-[#2A2C2F] hover:bg-[#3A3B3C] border border-[#3E4042] text-slate-200 hover:text-[#C7F33C] text-[11px] font-medium inline-flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-50"
                title="Edit in Quotation Builder"
              >
                {isLoadingBuilder ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#C7F33C]" />
                ) : (
                  <Edit3 className="w-3.5 h-3.5" />
                )}
                <span>Edit</span>
              </button>
            </>
          )}
          <button
            type="button"
            onClick={onCloseDocument}
            aria-label="Close document preview"
            title="Close preview"
            className="hidden lg:inline-flex p-1.5 rounded-full text-slate-400 hover:text-white hover:bg-[#2E3033] transition-colors cursor-pointer"
          >
            <PanelLeftClose className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Scrollable A4 Sheet Viewport */}
      <div className="flex-1 min-h-0 overflow-y-auto overflow-x-auto custom-scrollbar p-4 bg-[#18191B]">
        {isLoading && !quotation ? (
          <div className="h-full flex flex-col items-center justify-center gap-2 text-xs text-slate-400">
            <Loader2 className="w-5 h-5 animate-spin text-[#C7F33C]" />
            <span>Loading document...</span>
          </div>
        ) : error || !formalData ? (
          <div className="py-12 text-center text-xs text-rose-300">
            Unable to load document preview.
          </div>
        ) : (
          <div
            id="account-doc-print-area"
            className="mx-auto w-full max-w-[780px] rounded-xl overflow-hidden bg-white border border-[#3A3B3C]"
          >
            <QuotationFormalDocument data={formalData} />
          </div>
        )}
      </div>
    </div>
  ) : null;

  return (
    <>
      {hostEl && previewNode ? createPortal(previewNode, hostEl) : null}

      {builderSession && (
        <ProductCatalogPrintModal
          key={builderSession.key}
          isOpen={true}
          onClose={() => setBuilderSession(null)}
          selectedProducts={builderSession.selectedProducts}
          initialOverviews={builderSession.initialOverviews}
          initialMode="quotation"
          initialQuotationTab="builder"
          defaultCompanyId={companyId ?? null}
          defaultOpportunityId={dealId ?? null}
          initialQuotationSeed={builderSession.initialSeed}
          onQuotationSaved={(saved) => {
            setBuilderSession(null);
            if (companyId) {
              void globalMutate(accountDocumentsKey(companyId));
            }
            void globalMutate(["account-document-detail", saved.id], saved, false);
            onSelectDocument(saved.id);
            toast({
              title: "Document saved",
              description: `${saved.quoteNumber} is ready to view.`,
              type: "success",
            });
          }}
        />
      )}
    </>
  );
}
