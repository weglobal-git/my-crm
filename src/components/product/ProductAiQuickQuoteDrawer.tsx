"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Brain, FileText, Sparkles } from "lucide-react";
import { SlideOverPanel } from "@/components/ui/SlideOverPanel";
import { SlideOverSubBar } from "@/components/ui/SlideOverSubBar";
import { QuotationAiQuickQuoteWorkspace } from "@/components/quotation/QuotationAiQuickQuoteWorkspace";
import { QuotationDrawerHistoryList } from "@/components/quotation/QuotationDrawerHistoryList";
import { getQuotations } from "@/lib/actions/quotation";
import type {
  AiCatalogProductSummary,
  AiQuickQuoteAppliedItem,
} from "@/lib/quotation/quotation-ai-parser";
import type {
  QuotationDocumentType,
  QuotationListItemDTO,
} from "@/lib/quotation/quotation-dto";

export interface ProductAiQuickQuoteDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  onApplyAiItems: (
    items: AiQuickQuoteAppliedItem[],
    catalogProducts: AiCatalogProductSummary[]
  ) => void;
  onOpenBlankBuilder: () => void;
  onOpenHistoryDocument: (doc: QuotationListItemDTO) => void;
  onEditHistoryDocument: (doc: QuotationListItemDTO) => void;
  onDuplicateHistoryDocument: (
    doc: QuotationListItemDTO,
    overrideDocType?: QuotationDocumentType
  ) => void;
}

export function ProductAiQuickQuoteDrawer({
  isOpen,
  onClose,
  onApplyAiItems,
  onOpenBlankBuilder,
  onOpenHistoryDocument,
  onEditHistoryDocument,
  onDuplicateHistoryDocument,
}: ProductAiQuickQuoteDrawerProps) {
  const [subTab, setSubTab] = useState<"builder" | "history">("builder");
  const [showMemory, setShowMemory] = useState(false);
  const [memoryCount, setMemoryCount] = useState(0);

  // On-demand History list (only loaded when user clicks History tab)
  const [historyQuotations, setHistoryQuotations] = useState<QuotationListItemDTO[]>([]);
  const [historyLoaded, setHistoryLoaded] = useState(false);
  const [isLoadingHistory, setIsLoadingHistory] = useState(false);
  const [isRefreshingHistory, setIsRefreshingHistory] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);

  const loadHistory = useCallback(async (refresh = false) => {
    if (refresh) setIsRefreshingHistory(true);
    else setIsLoadingHistory(true);
    setHistoryError(null);
    try {
      const res = await getQuotations({ limit: 200 });
      setHistoryQuotations(res.quotations);
      setHistoryLoaded(true);
    } catch (err) {
      console.error("Failed to load quotation history in product drawer:", err);
      setHistoryError("Failed to load quotation history.");
    } finally {
      setIsLoadingHistory(false);
      setIsRefreshingHistory(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen || showMemory || subTab !== "history") return;
    if (!historyLoaded && !isLoadingHistory) {
      void loadHistory(false);
    }
  }, [isOpen, showMemory, subTab, historyLoaded, isLoadingHistory, loadHistory]);

  return (
    <SlideOverPanel
      isOpen={isOpen}
      onClose={onClose}
      widthClass="w-[650px]"
      title={
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="w-7 h-7 rounded-lg bg-[#242D16] border border-[#688523] flex items-center justify-center text-[#C7F33C] shrink-0">
            <Sparkles className="w-3.5 h-3.5" />
          </span>
          <span className="truncate">AI Quick Quote</span>
        </div>
      }
      subtitle="Paste shorthand order text or browse quotation history"
      subBar={
        <SlideOverSubBar
          tabs={[
            { id: "builder", label: "Builder" },
            { id: "history", label: "History" },
          ]}
          activeTab={showMemory ? "" : subTab}
          onTabChange={(id) => {
            setShowMemory(false);
            setSubTab(id as "builder" | "history");
          }}
          customActionSlot={
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setShowMemory((prev) => !prev)}
                className={`h-7 px-2 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer ${
                  showMemory
                    ? "bg-[#C7F33C] text-black"
                    : "bg-[#1C1C1D] text-slate-300 hover:text-white hover:bg-[#3A3B3C]"
                }`}
                title="Manage AI Product Memory & Nicknames"
              >
                <Brain className="w-3.5 h-3.5" />
                {memoryCount > 0 && (
                  <span className="text-[10px] tabular-nums">{memoryCount}</span>
                )}
              </button>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenBlankBuilder();
                }}
                className="h-7 px-2.5 rounded-lg bg-[#1C1C1D] hover:bg-[#3A3B3C] text-[11px] font-semibold text-slate-200 hover:text-[#C7F33C] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                title="Open blank Quotation Builder"
              >
                <FileText className="w-3 h-3" />
                <span>Open Builder</span>
              </button>
            </div>
          }
        />
      }
    >
      <div className="h-full flex flex-col overflow-hidden bg-[#252728]">
        {showMemory ? (
          <QuotationAiQuickQuoteWorkspace
            activeView="memory"
            companyId={null}
            companyName={null}
            onApplyItems={(items, catalog) => {
              onClose();
              onApplyAiItems(items, catalog);
            }}
            onMemoryCountChange={setMemoryCount}
          />
        ) : subTab === "builder" ? (
          <QuotationAiQuickQuoteWorkspace
            activeView="parse"
            companyId={null}
            companyName={null}
            onApplyItems={(items, catalog) => {
              onClose();
              onApplyAiItems(items, catalog);
            }}
            onMemoryCountChange={setMemoryCount}
            applyButtonLabel="Open in Quotation Builder"
          />
        ) : (
          <QuotationDrawerHistoryList
            quotations={historyQuotations}
            isLoading={isLoadingHistory}
            isRefreshing={isRefreshingHistory}
            error={historyError}
            onOpenDocument={(doc) => {
              onClose();
              onOpenHistoryDocument(doc);
            }}
            onEditDocument={(doc) => {
              onClose();
              onEditHistoryDocument(doc);
            }}
            onDuplicateDocument={(doc, docType) => {
              onClose();
              onDuplicateHistoryDocument(doc, docType);
            }}
            onRefresh={() => void loadHistory(true)}
            onOpenBlankBuilder={() => {
              onClose();
              onOpenBlankBuilder();
            }}
          />
        )}
      </div>
    </SlideOverPanel>
  );
}
