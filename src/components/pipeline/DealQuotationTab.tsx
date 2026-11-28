"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import useSWR, { useSWRConfig } from "swr";
import { Building2, Loader2 } from "lucide-react";
import type { OpportunityWithRelations } from "./KanbanCard";
import {
  QuotationAiQuickQuoteWorkspace,
  type AiWorkspaceDraftSnapshot,
} from "@/components/quotation/QuotationAiQuickQuoteWorkspace";
import { QuotationDrawerHistoryList } from "@/components/quotation/QuotationDrawerHistoryList";
import {
  getQuotations,
  getRequotePayload,
} from "@/lib/actions/quotation";
import type {
  AiCatalogProductSummary,
  AiQuickQuoteAppliedItem,
} from "@/lib/quotation/quotation-ai-parser";
import type {
  QuotationDetailDTO,
  QuotationDocumentType,
  QuotationListItemDTO,
  RequoteSeed,
} from "@/lib/quotation/quotation-dto";
import type {
  ProductListItemDTO,
  ProductOverviewDTO,
} from "@/lib/product/product-dto";
import {
  clearDealDraft,
  getDealDraft,
  setDealDraft,
  type QuotationAiDraft,
} from "@/lib/deal-draft-store";
import { dealQuotationHistoryKey } from "@/lib/pipeline-activity-cache";

const ProductCatalogPrintModal = dynamic(
  () =>
    import("@/components/product/ProductCatalogPrintModal").then(
      (mod) => mod.ProductCatalogPrintModal
    ),
  { ssr: false }
);

export interface DealQuotationTabProps {
  deal: OpportunityWithRelations;
  subTab: "builder" | "history";
  showMemory: boolean;
  openBlankBuilderTick: number;
  isOpen: boolean;
  onMemoryCountChange?: (count: number) => void;
}

interface ModalLaunchState {
  key: number;
  initialMode: "catalog" | "quotation";
  initialQuotationTab: "builder" | "history";
  initialHistoryDocumentId: string | null;
  initialAiAppliedItems: {
    items: AiQuickQuoteAppliedItem[];
    catalogProducts: AiCatalogProductSummary[];
  } | null;
  initialQuotationSeed: RequoteSeed | null;
  selectedProducts: ProductListItemDTO[];
  initialOverviews: ProductOverviewDTO[];
}

export function DealQuotationTab({
  deal,
  subTab,
  showMemory,
  openBlankBuilderTick,
  isOpen,
  onMemoryCountChange,
}: DealQuotationTabProps) {
  const { mutate: globalMutate } = useSWRConfig();
  const companyId = deal.company?.id || null;
  const companyName = deal.company?.displayName || deal.company?.name || null;

  // Preserve pasted order & parsed review lines across tab switches via deal-draft-store
  const initialDraft = getDealDraft<QuotationAiDraft>(deal.id, "quotation");
  const initialWorkspaceDraft: AiWorkspaceDraftSnapshot | null = initialDraft
    ? {
        rawText: initialDraft.rawText,
        reviewLines: initialDraft.reviewLines as AiWorkspaceDraftSnapshot["reviewLines"],
        catalogProducts:
          initialDraft.catalogProducts as AiWorkspaceDraftSnapshot["catalogProducts"],
        parseMeta: initialDraft.parseMeta,
      }
    : null;

  const handleDraftChange = useCallback(
    (snapshot: AiWorkspaceDraftSnapshot) => {
      setDealDraft<QuotationAiDraft>(deal.id, "quotation", {
        rawText: snapshot.rawText,
        reviewLines: snapshot.reviewLines,
        catalogProducts: snapshot.catalogProducts,
        parseMeta: snapshot.parseMeta,
        lastUpdated: Date.now(),
      });
    },
    [deal.id]
  );

  // On-demand Account History (ONLY fetched when viewing Quotation -> History sub-tab)
  const historySwrKey = dealQuotationHistoryKey(
    companyId,
    "quotation",
    showMemory ? "memory" : subTab,
    isOpen
  );
  const {
    data: historyResponse,
    error: historyError,
    isLoading: isLoadingHistory,
    isValidating: isValidatingHistory,
    mutate: mutateHistory,
  } = useSWR(
    historySwrKey,
    ([, cid]) => getQuotations({ companyId: cid, limit: 150 }),
    {
      revalidateOnFocus: false,
      dedupingInterval: 15_000,
    }
  );

  // Shared Central Modal Launch State (code-split via next/dynamic)
  const [modalLaunch, setModalLaunch] = useState<ModalLaunchState | null>(null);
  const [isLoadingRequote, setIsLoadingRequote] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const prevBlankTickRef = useRef(openBlankBuilderTick);

  const launchBlankBuilder = useCallback(() => {
    setActionError(null);
    setModalLaunch({
      key: Date.now(),
      initialMode: "quotation",
      initialQuotationTab: "builder",
      initialHistoryDocumentId: null,
      initialAiAppliedItems: null,
      initialQuotationSeed: null,
      selectedProducts: [],
      initialOverviews: [],
    });
  }, []);

  useEffect(() => {
    if (openBlankBuilderTick !== prevBlankTickRef.current) {
      prevBlankTickRef.current = openBlankBuilderTick;
      if (openBlankBuilderTick > 0) {
        launchBlankBuilder();
      }
    }
  }, [openBlankBuilderTick, launchBlankBuilder]);

  const handleApplyAiItems = useCallback(
    (items: AiQuickQuoteAppliedItem[], catalogProducts: AiCatalogProductSummary[]) => {
      clearDealDraft(deal.id, "quotation");
      setActionError(null);
      setModalLaunch({
        key: Date.now(),
        initialMode: "quotation",
        initialQuotationTab: "builder",
        initialHistoryDocumentId: null,
        initialAiAppliedItems: { items, catalogProducts },
        initialQuotationSeed: null,
        selectedProducts: [],
        initialOverviews: [],
      });
    },
    [deal.id]
  );

  const handleOpenHistoryDoc = useCallback((doc: QuotationListItemDTO) => {
    setActionError(null);
    setModalLaunch({
      key: Date.now(),
      initialMode: "quotation",
      initialQuotationTab: "history",
      initialHistoryDocumentId: doc.id,
      initialAiAppliedItems: null,
      initialQuotationSeed: null,
      selectedProducts: [],
      initialOverviews: [],
    });
  }, []);

  const handleOpenInBuilderFromHistory = useCallback(
    async (
      doc: QuotationListItemDTO,
      mode: "edit" | "duplicate",
      overrideDocType?: QuotationDocumentType
    ) => {
      setIsLoadingRequote(true);
      setActionError(null);
      try {
        const payload = await getRequotePayload(doc.id, overrideDocType, mode);
        setModalLaunch({
          key: Date.now(),
          initialMode: "quotation",
          initialQuotationTab: "builder",
          initialHistoryDocumentId: null,
          initialAiAppliedItems: null,
          initialQuotationSeed: {
            ...payload.seed,
            opportunityId: mode === "edit" ? payload.seed.opportunityId : deal.id,
          },
          selectedProducts: payload.selectedProducts,
          initialOverviews: payload.initialOverviews,
        });
      } catch (err) {
        console.error("Failed to load document into Builder from deal drawer:", err);
        setActionError("Failed to open document in Builder.");
      } finally {
        setIsLoadingRequote(false);
      }
    },
    [deal.id]
  );

  const handleQuotationSaved = useCallback(
    (saved: QuotationDetailDTO) => {
      // Refresh Account History cache immediately without full page reload
      if (companyId) {
        void globalMutate(["deal-quotation-history", companyId]);
      }
      void mutateHistory();
      // Refresh System Activity Logs for this Deal card
      if (saved.opportunityId === deal.id) {
        void globalMutate(
          (key) =>
            Array.isArray(key) &&
            key[0] === "activity-logs" &&
            key[1] === deal.id
        );
      }
    },
    [companyId, deal.id, globalMutate, mutateHistory]
  );

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden bg-[#252728]">
      {/* Subtle notice when card has no Account linked yet */}
      {!companyId && !showMemory && (
        <div className="mx-4 mt-3 px-3 py-2 rounded-xl bg-[#1E1F21] flex items-center gap-2 text-[11px] text-slate-400 shrink-0">
          <Building2 className="w-3.5 h-3.5 text-amber-400 shrink-0" />
          <span>
            No CRM Account linked to this card yet — you can still draft with AI Quote and select the Account inside Quotation Builder.
          </span>
        </div>
      )}

      {isLoadingRequote && (
        <div className="mx-4 mt-3 px-3 py-2 rounded-xl bg-[#1E1F21] flex items-center gap-2 text-xs text-slate-300 shrink-0">
          <Loader2 className="w-3.5 h-3.5 animate-spin text-[#C7F33C]" />
          <span>Opening document in Quotation Builder...</span>
        </div>
      )}

      {actionError && (
        <div className="mx-4 mt-3 px-3 py-2 rounded-xl bg-red-950/40 text-xs text-red-300 shrink-0">
          {actionError}
        </div>
      )}

      {/* Main Content: AI Memory OR Builder (AI Quick Quote) OR Account History */}
      {showMemory ? (
        <QuotationAiQuickQuoteWorkspace
          activeView="memory"
          companyId={companyId}
          companyName={companyName}
          onApplyItems={handleApplyAiItems}
          onMemoryCountChange={onMemoryCountChange}
        />
      ) : subTab === "builder" ? (
        <QuotationAiQuickQuoteWorkspace
          activeView="parse"
          companyId={companyId}
          companyName={companyName}
          initialDraft={initialWorkspaceDraft}
          onDraftChange={handleDraftChange}
          onApplyItems={handleApplyAiItems}
          onMemoryCountChange={onMemoryCountChange}
          applyButtonLabel="Open in Quotation Builder"
        />
      ) : !companyId ? (
        <div className="flex-1 flex flex-col items-center justify-center p-6 text-center space-y-2.5">
          <Building2 className="w-9 h-9 text-slate-600 stroke-[1.25]" />
          <p className="text-xs font-semibold text-slate-300">
            No CRM Account Linked
          </p>
          <p className="text-[11px] text-slate-500 max-w-xs leading-relaxed">
            Link an Account to this card to browse its quotation history here, or open the Quotation Builder to browse all accounts.
          </p>
          <button
            type="button"
            onClick={() =>
              setModalLaunch({
                key: Date.now(),
                initialMode: "quotation",
                initialQuotationTab: "history",
                initialHistoryDocumentId: null,
                initialAiAppliedItems: null,
                initialQuotationSeed: null,
                selectedProducts: [],
                initialOverviews: [],
              })
            }
            className="mt-1 px-3.5 py-1.5 rounded-xl bg-[#3A3B3C] hover:bg-[#4E4F50] text-xs font-semibold text-[#C7F33C] cursor-pointer transition-colors"
          >
            Browse All Accounts History
          </button>
        </div>
      ) : (
        <QuotationDrawerHistoryList
          quotations={historyResponse?.quotations || []}
          isLoading={isLoadingHistory}
          isRefreshing={isValidatingHistory}
          error={historyError ? "Failed to load account quotation history." : null}
          scopedCompanyName={companyName}
          activeOpportunityId={deal.id}
          onOpenDocument={handleOpenHistoryDoc}
          onEditDocument={(doc) => void handleOpenInBuilderFromHistory(doc, "edit")}
          onDuplicateDocument={(doc, docType) =>
            void handleOpenInBuilderFromHistory(doc, "duplicate", docType)
          }
          onRefresh={() => void mutateHistory()}
          onOpenBlankBuilder={launchBlankBuilder}
        />
      )}

      {/* Shared Central Catalog / Quotation Builder Modal */}
      {modalLaunch && (
        <ProductCatalogPrintModal
          key={modalLaunch.key}
          isOpen={true}
          onClose={() => setModalLaunch(null)}
          selectedProducts={modalLaunch.selectedProducts}
          initialOverviews={modalLaunch.initialOverviews}
          initialMode={modalLaunch.initialMode}
          initialQuotationTab={modalLaunch.initialQuotationTab}
          defaultCompanyId={companyId}
          defaultOpportunityId={deal.id}
          initialAiAppliedItems={modalLaunch.initialAiAppliedItems}
          initialHistoryDocumentId={modalLaunch.initialHistoryDocumentId}
          initialHistoryCompanyId={companyId}
          initialHistoryCompanyName={companyName}
          initialQuotationSeed={modalLaunch.initialQuotationSeed}
          onQuotationSaved={handleQuotationSaved}
        />
      )}
    </div>
  );
}
