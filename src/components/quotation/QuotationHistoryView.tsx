"use client";

import React, { useCallback, useMemo, useState } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { QuoteStatus } from "@prisma/client";
import {
  Briefcase,
  Building2,
  Calendar,
  CopyPlus,
  FileText,
  Loader2,
  Package,
  Plus,
  Printer,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  User,
  X,
} from "lucide-react";
import { WorkspaceLayout } from "@/components/layout/WorkspaceLayout";
import { FlatSelect } from "@/components/ui/FormControls";
import {
  QUOTATION_DOCUMENT_TYPE_META,
  QuotationDetailDTO,
  QuotationDocumentType,
  QuotationHistoryStats,
  QuotationListItemDTO,
  RequoteSeed,
  formatQuotationMoney,
} from "@/lib/quotation/quotation-dto";
import { ProductListItemDTO, ProductOverviewDTO } from "@/lib/product/product-dto";
import {
  deleteQuotation,
  getQuotationById,
  getQuotations,
  getRequotePayload,
  updateQuotationStatus,
} from "@/lib/actions/quotation";
import { QuotationPreviewModal } from "./QuotationPreviewModal";

const ProductCatalogPrintModal = dynamic(
  () =>
    import("@/components/product/ProductCatalogPrintModal").then(
      (mod) => mod.ProductCatalogPrintModal
    ),
  { ssr: false }
);

interface QuotationHistoryViewProps {
  initialQuotations: QuotationListItemDTO[];
  initialStats: QuotationHistoryStats;
  initialCustomerFilters: Array<{ id: string; name: string; count: number }>;
  availableCategories: { id?: string; category: string; count: number; order?: number; isDefault?: boolean }[];
  availableBrands: { id?: string; brand: string; count: number; order?: number; isDefault?: boolean }[];
  actorId: string;
  actorRole: string;
}

const STATUS_META: Record<
  QuoteStatus,
  { label: string; badgeClass: string }
> = {
  [QuoteStatus.DRAFT]: {
    label: "Draft",
    badgeClass: "bg-[#252728] text-slate-300 border-[#4E4F50]",
  },
  [QuoteStatus.SENT]: {
    label: "Sent",
    badgeClass: "bg-sky-950/60 text-sky-300 border-sky-800/70",
  },
  [QuoteStatus.APPROVED]: {
    label: "Approved",
    badgeClass: "bg-[#C7F33C]/15 text-[#C7F33C] border-[#C7F33C]/40",
  },
  [QuoteStatus.REJECTED]: {
    label: "Rejected",
    badgeClass: "bg-red-900/30 text-red-400 border-red-900/50",
  },
  [QuoteStatus.INVOICED]: {
    label: "Invoiced",
    badgeClass: "bg-emerald-950/60 text-emerald-300 border-emerald-800/70",
  },
};

function formatDate(iso?: string | null): string {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleDateString("en-GB", {
      day: "2-digit",
      month: "short",
      year: "numeric",
    });
  } catch {
    return "—";
  }
}

export function QuotationHistoryView({
  initialQuotations,
  initialStats,
  initialCustomerFilters,
  availableCategories,
  availableBrands,
  actorId,
  actorRole,
}: QuotationHistoryViewProps) {
  const [quotations, setQuotations] = useState<QuotationListItemDTO[]>(initialQuotations);
  const [stats, setStats] = useState<QuotationHistoryStats>(initialStats);
  const [customerFilters, setCustomerFilters] = useState(initialCustomerFilters);

  // Filters
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<QuoteStatus | "ALL">("ALL");
  const [docTypeFilter, setDocTypeFilter] = useState<QuotationDocumentType | "ALL">("ALL");
  const [companyFilter, setCompanyFilter] = useState<string>("ALL");
  const [onlyMine, setOnlyMine] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);

  // Preview / Re-quote Modal state
  const [previewQuotation, setPreviewQuotation] = useState<QuotationDetailDTO | null>(null);
  const [loadingPreviewId, setLoadingPreviewId] = useState<string | null>(null);
  const [requoteState, setRequoteState] = useState<{
    seed: RequoteSeed;
    selectedProducts: ProductListItemDTO[];
    initialOverviews: ProductOverviewDTO[];
    missingProductCount: number;
  } | null>(null);
  const [loadingRequoteId, setLoadingRequoteId] = useState<string | null>(null);
  const [isAiComposerOpen, setIsAiComposerOpen] = useState(false);

  // Inline delete confirm & status update tracking
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const refreshHistory = useCallback(async () => {
    setIsRefreshing(true);
    setActionError(null);
    try {
      const res = await getQuotations({ limit: 200 });
      setQuotations(res.quotations);
      setStats(res.stats);
      setCustomerFilters(res.customerFilters);
    } catch (err) {
      console.error("Failed to refresh quotations:", err);
      setActionError("Failed to refresh quotation list.");
    } finally {
      setIsRefreshing(false);
    }
  }, []);

  // Fast client-side filtering across loaded quotations
  const filteredQuotations = useMemo(() => {
    const q = search.trim().toLowerCase();
    return quotations.filter((item) => {
      if (statusFilter !== "ALL" && item.status !== statusFilter) return false;
      if (docTypeFilter !== "ALL" && item.documentType !== docTypeFilter) return false;
      if (companyFilter !== "ALL" && item.companyId !== companyFilter) return false;
      if (onlyMine && item.creatorId !== actorId && item.salesOwnerId !== actorId) return false;
      if (q) {
        const matchNum = item.quoteNumber.toLowerCase().includes(q);
        const matchCompany = item.companyName.toLowerCase().includes(q);
        const matchContact = (item.contactName || "").toLowerCase().includes(q);
        const matchCreator =
          item.creatorName.toLowerCase().includes(q) ||
          (item.salesOwnerName || "").toLowerCase().includes(q);
        const matchProducts = item.previewProductNames.some((p) =>
          p.toLowerCase().includes(q)
        );
        const matchDeal = (item.opportunityTopic || "").toLowerCase().includes(q);
        if (
          !matchNum &&
          !matchCompany &&
          !matchContact &&
          !matchCreator &&
          !matchProducts &&
          !matchDeal
        ) {
          return false;
        }
      }
      return true;
    });
  }, [quotations, search, statusFilter, docTypeFilter, companyFilter, onlyMine, actorId]);

  const handleOpenPreview = async (id: string) => {
    setLoadingPreviewId(id);
    setActionError(null);
    try {
      const detail = await getQuotationById(id);
      if (detail) {
        setPreviewQuotation(detail);
      }
    } catch (err) {
      console.error("Failed to load quotation preview:", err);
      setActionError("Unable to open quotation details.");
    } finally {
      setLoadingPreviewId(null);
    }
  };

  const handleStartRequote = async (
    id: string,
    overrideDocType?: QuotationDocumentType
  ) => {
    setLoadingRequoteId(id);
    setActionError(null);
    try {
      const payload = await getRequotePayload(id, overrideDocType);
      if (payload.selectedProducts.length === 0 && payload.seed.items.length === 0) {
        setActionError("No items found in this document.");
        return;
      }
      setPreviewQuotation(null);
      setRequoteState(payload);
    } catch (err) {
      console.error("Failed to prepare re-quote:", err);
      setActionError("Unable to load document for re-quote.");
    } finally {
      setLoadingRequoteId(null);
    }
  };

  const handleStatusChange = async (id: string, nextStatus: QuoteStatus) => {
    const prevList = quotations;
    const prevStats = stats;
    const target = quotations.find((q) => q.id === id);
    if (!target || target.status === nextStatus) return;

    const oldStatus = target.status;
    setQuotations((list) =>
      list.map((q) => (q.id === id ? { ...q, status: nextStatus } : q))
    );
    if (previewQuotation?.id === id) {
      setPreviewQuotation((prev) => (prev ? { ...prev, status: nextStatus } : null));
    }

    const adjustStats = (base: QuotationHistoryStats, from: QuoteStatus, to: QuoteStatus) => {
      const next = { ...base };
      const keyMap: Record<
        QuoteStatus,
        "draft" | "sent" | "approved" | "rejected" | "invoiced"
      > = {
        [QuoteStatus.DRAFT]: "draft",
        [QuoteStatus.SENT]: "sent",
        [QuoteStatus.APPROVED]: "approved",
        [QuoteStatus.REJECTED]: "rejected",
        [QuoteStatus.INVOICED]: "invoiced",
      };
      next[keyMap[from]] = Math.max(0, next[keyMap[from]] - 1);
      next[keyMap[to]] += 1;
      return next;
    };
    setStats((s) => adjustStats(s, oldStatus, nextStatus));

    try {
      const res = await updateQuotationStatus(id, nextStatus);
      setQuotations((list) =>
        list.map((q) =>
          q.id === id
            ? { ...q, status: res.status, sentAt: res.sentAt, updatedAt: res.updatedAt }
            : q
        )
      );
      if (previewQuotation?.id === id) {
        setPreviewQuotation((prev) =>
          prev
            ? { ...prev, status: res.status, sentAt: res.sentAt, updatedAt: res.updatedAt }
            : null
        );
      }
    } catch (err) {
      console.error("Failed to update quotation status:", err);
      setQuotations(prevList);
      setStats(prevStats);
      setActionError("Failed to update status. Changes were reverted.");
    }
  };

  const handleDelete = async (id: string) => {
    setDeletingId(id);
    setActionError(null);
    const prevList = quotations;
    const prevStats = stats;
    const target = quotations.find((q) => q.id === id);

    setQuotations((list) => list.filter((q) => q.id !== id));
    setConfirmDeleteId(null);

    if (target) {
      setStats((s) => {
        const nextByDocType = {
          ...(s.byDocumentType || {
            QUOTATION: 0,
            PROFORMA_INVOICE: 0,
            INVOICE: 0,
            PACKING_LIST: 0,
          }),
        };
        if (target.documentType && nextByDocType[target.documentType] !== undefined) {
          nextByDocType[target.documentType] = Math.max(
            0,
            nextByDocType[target.documentType] - 1
          );
        }
        const next = { ...s, all: Math.max(0, s.all - 1), byDocumentType: nextByDocType };
        if (target.status === QuoteStatus.DRAFT) next.draft = Math.max(0, next.draft - 1);
        else if (target.status === QuoteStatus.SENT) next.sent = Math.max(0, next.sent - 1);
        else if (target.status === QuoteStatus.APPROVED) next.approved = Math.max(0, next.approved - 1);
        else if (target.status === QuoteStatus.REJECTED) next.rejected = Math.max(0, next.rejected - 1);
        else if (target.status === QuoteStatus.INVOICED) next.invoiced = Math.max(0, next.invoiced - 1);
        return next;
      });
    }

    try {
      await deleteQuotation(id);
      if (previewQuotation?.id === id) {
        setPreviewQuotation(null);
      }
    } catch (err) {
      console.error("Failed to delete quotation:", err);
      setQuotations(prevList);
      setStats(prevStats);
      setActionError(
        err instanceof Error && err.message === "Forbidden"
          ? "Only the creator or management/admin can delete this quotation."
          : "Failed to delete quotation."
      );
    } finally {
      setDeletingId(null);
    }
  };

  const canDeleteQuotation = (q: QuotationListItemDTO) =>
    q.creatorId === actorId || actorRole === "ADMIN" || actorRole === "MANAGEMENT";

  const statusTabs: Array<{ key: QuoteStatus | "ALL"; label: string; count: number }> = [
    { key: "ALL", label: "All", count: stats.all },
    { key: QuoteStatus.SENT, label: "Sent", count: stats.sent },
    { key: QuoteStatus.DRAFT, label: "Draft", count: stats.draft },
    { key: QuoteStatus.APPROVED, label: "Approved", count: stats.approved },
    { key: QuoteStatus.REJECTED, label: "Rejected", count: stats.rejected },
  ];

  return (
    <WorkspaceLayout scrollMode="hidden">
      <div className="flex flex-col h-full bg-[#252728] overflow-hidden p-2 sm:p-4 gap-4">
        {/* Top Toolbar (Flat Dark UI, Zero Shadows) */}
        <div className="flex flex-col gap-3 shrink-0">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-[#3A3B3C] border border-[#4E4F50] flex items-center justify-center text-[#C7F33C]">
                <FileText className="w-4 h-4" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h1 className="text-base sm:text-lg font-bold text-slate-100 leading-tight">
                    Quotation History
                  </h1>
                  <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-[#3A3B3C] border border-[#4E4F50] text-slate-300 tabular-nums">
                    {filteredQuotations.length}
                  </span>
                </div>
                <p className="text-xs text-slate-400 leading-tight mt-0.5">
                  Review quotation history by customer, reprint PDFs, or re-quote in one click.
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={refreshHistory}
                disabled={isRefreshing}
                className="p-2 rounded-xl bg-[#3A3B3C] hover:bg-[#4E4F50] border border-[#4E4F50] text-slate-300 hover:text-white transition-colors cursor-pointer disabled:opacity-50"
                title="Refresh quotations"
              >
                <RefreshCw className={`w-4 h-4 ${isRefreshing ? "animate-spin" : ""}`} />
              </button>

              <button
                type="button"
                onClick={() => setIsAiComposerOpen(true)}
                className="px-3.5 py-2 rounded-xl bg-[#242D16] hover:bg-[#2E3A1C] border border-[#688523] text-[#C7F33C] text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                title="Create a new quotation instantly by pasting shorthand order text"
              >
                <Sparkles className="w-4 h-4" />
                <span>AI Quick Quote</span>
              </button>

              <Link
                href="/product"
                className="px-3.5 py-2 rounded-xl bg-[#C7F33C] hover:bg-[#b0d635] text-black text-xs font-bold inline-flex items-center gap-1.5 transition-colors"
              >
                <Plus className="w-4 h-4 stroke-[2.5]" />
                <span>New Quotation</span>
              </Link>
            </div>
          </div>

          {/* Search & Filter Row */}
          <div className="flex flex-wrap items-center gap-2">
            {/* Search Input */}
            <div className="flex-1 min-w-[220px] flex items-center gap-2 px-3 py-2 rounded-xl bg-[#3A3B3C] border border-[#4E4F50] focus-within:border-[#C7F33C] transition-colors">
              <Search className="w-4 h-4 text-slate-400 shrink-0" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search document no., customer, product, or sales rep..."
                className="w-full bg-transparent border-0 outline-none text-xs text-slate-100 placeholder-slate-400"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch("")}
                  className="text-slate-400 hover:text-white cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {/* Document Type Filter */}
            <div className="min-w-[165px]">
              <FlatSelect
                compact
                ariaLabel="Filter by document type"
                value={docTypeFilter}
                options={[
                  { value: "ALL", label: `All Types (${stats.all})` },
                  {
                    value: "QUOTATION",
                    label: `Quotation (${stats.byDocumentType?.QUOTATION || 0})`,
                  },
                  {
                    value: "PROFORMA_INVOICE",
                    label: `Proforma Invoice (${stats.byDocumentType?.PROFORMA_INVOICE || 0})`,
                  },
                  {
                    value: "INVOICE",
                    label: `Invoice (${stats.byDocumentType?.INVOICE || 0})`,
                  },
                  {
                    value: "PACKING_LIST",
                    label: `Packing List (${stats.byDocumentType?.PACKING_LIST || 0})`,
                  },
                ]}
                onChange={(val) =>
                  setDocTypeFilter(val as QuotationDocumentType | "ALL")
                }
                className="!bg-[#3A3B3C]"
              />
            </div>

            {/* Customer Filter */}
            <div className="min-w-[180px] max-w-[240px]">
              <FlatSelect
                compact
                ariaLabel="Filter by customer"
                value={companyFilter}
                options={[
                  { value: "ALL", label: `All Customers (${customerFilters.length})` },
                  ...customerFilters.map((c) => ({
                    value: c.id,
                    label: `${c.name} (${c.count})`,
                  })),
                ]}
                onChange={(val) => setCompanyFilter(val)}
                className="!bg-[#3A3B3C]"
              />
            </div>

            {/* My Quotes Toggle */}
            <button
              type="button"
              onClick={() => setOnlyMine((prev) => !prev)}
              className={`px-3 py-2 rounded-xl border text-xs font-semibold transition-colors cursor-pointer ${
                onlyMine
                  ? "bg-[#C7F33C] text-black border-[#C7F33C]"
                  : "bg-[#3A3B3C] text-slate-300 border-[#4E4F50] hover:bg-[#4E4F50]"
              }`}
            >
              My Quotes
            </button>
          </div>

          {/* Status Filter Pills */}
          <div className="flex items-center gap-1.5 flex-wrap">
            {statusTabs.map((tab) => {
              const active = statusFilter === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setStatusFilter(tab.key)}
                  className={`px-3 py-1.5 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 border transition-colors cursor-pointer ${
                    active
                      ? "bg-[#C7F33C] text-black border-[#C7F33C]"
                      : "bg-[#3A3B3C] text-slate-300 border-[#4E4F50] hover:bg-[#4E4F50]"
                  }`}
                >
                  <span>{tab.label}</span>
                  <span
                    className={`text-[10px] px-1.5 py-0.2 rounded-full tabular-nums ${
                      active ? "bg-black/15 text-black" : "bg-[#252728] text-slate-400"
                    }`}
                  >
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </div>

          {actionError && (
            <div className="px-3 py-2 rounded-xl bg-red-900/30 border border-red-900/50 text-xs text-red-300 flex items-center justify-between">
              <span>{actionError}</span>
              <button
                type="button"
                onClick={() => setActionError(null)}
                className="text-red-300 hover:text-white cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>

        {/* Quotation List Area */}
        <div className="flex-1 min-h-0 overflow-y-auto hide-scrollbar space-y-2.5 pb-6">
          {filteredQuotations.length === 0 ? (
            <div className="h-full min-h-[320px] flex flex-col items-center justify-center text-center bg-[#3A3B3C] border border-[#4E4F50] rounded-2xl p-8">
              <div className="w-14 h-14 rounded-full bg-[#252728] border border-[#4E4F50] flex items-center justify-center mb-4">
                <FileText className="w-6 h-6 text-[#C7F33C]" />
              </div>
              <h2 className="text-base font-bold text-slate-100 mb-1">
                {quotations.length === 0
                  ? "No quotation history yet"
                  : "No matching documents found"}
              </h2>
              <p className="text-xs text-slate-400 max-w-md mb-5 leading-relaxed">
                {quotations.length === 0
                  ? "Start from the Products page, select items, and switch to Quotation mode to save and print your first formal document."
                  : "Try clearing your search query or adjusting the type, status, or customer filter."}
              </p>
              {quotations.length === 0 ? (
                <Link
                  href="/product"
                  className="px-4 py-2.5 rounded-xl bg-[#C7F33C] hover:bg-[#b0d635] text-black text-xs font-bold inline-flex items-center gap-1.5 transition-colors"
                >
                  <Package className="w-4 h-4" />
                  <span>Select Products to Create Quotation</span>
                </Link>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setSearch("");
                    setStatusFilter("ALL");
                    setDocTypeFilter("ALL");
                    setCompanyFilter("ALL");
                    setOnlyMine(false);
                  }}
                  className="px-3.5 py-2 rounded-xl bg-[#252728] hover:bg-[#4E4F50] border border-[#4E4F50] text-xs font-semibold text-slate-200 cursor-pointer"
                >
                  Reset Filters
                </button>
              )}
            </div>
          ) : (
            filteredQuotations.map((q) => {
              const statusInfo = STATUS_META[q.status] || STATUS_META[QuoteStatus.DRAFT];
              const isOpening = loadingPreviewId === q.id;
              const isRequotingThis = loadingRequoteId === q.id;
              const extraProductCount = Math.max(0, q.itemCount - q.previewProductNames.length);

              return (
                <div
                  key={q.id}
                  onClick={() => void handleOpenPreview(q.id)}
                  className="group bg-[#3A3B3C] hover:bg-[#414244] border border-[#4E4F50] hover:border-[#C7F33C]/50 rounded-2xl p-4 transition-colors cursor-pointer flex flex-col lg:flex-row lg:items-center justify-between gap-3"
                >
                  {/* Left: Quote No., Customer, Products */}
                  <div className="flex-1 min-w-0 space-y-1.5">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono text-xs font-bold text-[#C7F33C] bg-[#252728] border border-[#4E4F50] px-2.5 py-0.5 rounded-lg">
                        {q.quoteNumber}
                      </span>
                      <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-md bg-[#252728] text-[#00C4B4] border border-[#00C4B4]/30">
                        {QUOTATION_DOCUMENT_TYPE_META[q.documentType]?.shortLabel || "Quotation"}
                      </span>
                      {q.revisionOfQuoteNumber && (
                        q.revisionOfId ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleOpenPreview(q.revisionOfId!);
                            }}
                            title={`Open parent document ${q.revisionOfQuoteNumber}`}
                            className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-[#252728] hover:bg-[#4E4F50] text-slate-300 hover:text-[#C7F33C] border border-[#4E4F50] font-mono transition-colors cursor-pointer"
                          >
                            From {q.revisionOfQuoteNumber}
                          </button>
                        ) : (
                          <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-[#252728] text-slate-400 border border-[#4E4F50] font-mono">
                            From {q.revisionOfQuoteNumber}
                          </span>
                        )
                      )}
                      {q.linkedChildren && q.linkedChildren.length > 0 && (
                        <>
                          {q.linkedChildren.slice(0, 3).map((child) => (
                            <button
                              key={child.id}
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                void handleOpenPreview(child.id);
                              }}
                              title={`Open linked ${QUOTATION_DOCUMENT_TYPE_META[child.documentType]?.shortLabel || "Document"} ${child.quoteNumber}`}
                              className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-950/60 hover:bg-emerald-900/70 text-emerald-300 border border-emerald-800/70 font-mono transition-colors cursor-pointer"
                            >
                              &rarr; {child.quoteNumber}
                            </button>
                          ))}
                          {q.linkedChildren.length > 3 && (
                            <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-[#252728] text-slate-400 border border-[#4E4F50]">
                              +{q.linkedChildren.length - 3} linked
                            </span>
                          )}
                        </>
                      )}
                      <span className="inline-flex items-center gap-1.5 text-sm font-bold text-slate-100 truncate">
                        <Building2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <span className="truncate">{q.companyName}</span>
                      </span>
                      {q.country && (
                        <span className="text-[11px] text-slate-400">· {q.country}</span>
                      )}
                    </div>

                    {/* Product Preview Summary */}
                    <div className="flex items-center gap-1.5 text-xs text-slate-300 min-w-0">
                      <Package className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span className="font-semibold text-slate-200 shrink-0">
                        {q.itemCount} {q.itemCount === 1 ? "item" : "items"}:
                      </span>
                      <span className="truncate text-slate-400">
                        {q.previewProductNames.join(", ")}
                        {extraProductCount > 0 ? ` +${extraProductCount} more` : ""}
                      </span>
                    </div>

                    {/* Metadata Line */}
                    <div className="flex items-center flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-400">
                      <span className="inline-flex items-center gap-1">
                        <Calendar className="w-3 h-3 text-slate-500" />
                        <span>{formatDate(q.createdAt)}</span>
                      </span>
                      {q.validUntil && (
                        <span>Valid until {formatDate(q.validUntil)}</span>
                      )}
                      <span className="inline-flex items-center gap-1">
                        <User className="w-3 h-3 text-slate-500" />
                        <span>{q.creatorName}</span>
                      </span>
                      {q.contactName && (
                        <span>Attn: {q.contactName}</span>
                      )}
                      {q.opportunityTopic && (
                        <span className="inline-flex items-center gap-1 text-slate-300">
                          <Briefcase className="w-3 h-3 text-[#C7F33C]" />
                          <span className="truncate max-w-[200px]">{q.opportunityTopic}</span>
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Right: Value / Rate Badge + Status + Quick Actions */}
                  <div
                    className="flex items-center justify-between lg:justify-end gap-3 shrink-0 pt-2 lg:pt-0 border-t lg:border-t-0 border-[#4E4F50]/60"
                    onClick={(e) => e.stopPropagation()}
                  >
                    {/* Total Amount or Rate Quote Pill */}
                    <div className="text-left lg:text-right min-w-[110px]">
                      {q.includeOrderQty && q.totalAmount > 0 ? (
                        <>
                          <div className="text-sm font-bold text-slate-100 tabular-nums">
                            {formatQuotationMoney(q.totalAmount, q.currency, 2)}
                          </div>
                          <div className="text-[10.5px] text-slate-400 tabular-nums">
                            {q.totalCartons.toLocaleString()} ctns · {q.incoterm || "EXW"}
                          </div>
                        </>
                      ) : (
                        <>
                          <div className="text-xs font-semibold text-slate-200">
                            Rate Quotation
                          </div>
                          <div className="text-[10.5px] text-slate-400">
                            {q.incoterm || "EXW"} · {q.currency}
                          </div>
                        </>
                      )}
                    </div>

                    {/* Interactive Status Dropdown */}
                    <div className="w-[116px]">
                      <FlatSelect
                        compact
                        ariaLabel="Quotation status"
                        value={q.status}
                        options={Object.values(QuoteStatus).map((st) => ({
                          value: st,
                          label: STATUS_META[st].label,
                        }))}
                        onChange={(val) =>
                          void handleStatusChange(q.id, val as QuoteStatus)
                        }
                        className={`!py-1.5 !px-2.5 !text-[11px] font-bold ${statusInfo.badgeClass}`}
                      />
                    </div>

                    {/* 1-Click Quick Actions */}
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={isOpening}
                        onClick={() => void handleOpenPreview(q.id)}
                        className="px-2.5 py-1.5 rounded-xl bg-[#252728] hover:bg-[#4E4F50] border border-[#4E4F50] text-slate-200 hover:text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                        title="View & Print PDF"
                      >
                        {isOpening ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-[#C7F33C]" />
                        ) : (
                          <Printer className="w-3.5 h-3.5 text-[#C7F33C]" />
                        )}
                        <span className="hidden sm:inline">View / PDF</span>
                      </button>

                      <button
                        type="button"
                        disabled={isRequotingThis}
                        onClick={() => void handleStartRequote(q.id)}
                        className="p-2 rounded-xl bg-[#252728] hover:bg-[#4E4F50] border border-[#4E4F50] text-slate-300 hover:text-[#C7F33C] transition-colors cursor-pointer"
                        title="Re-quote (Duplicate into editor)"
                      >
                        {isRequotingThis ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-[#C7F33C]" />
                        ) : (
                          <CopyPlus className="w-3.5 h-3.5" />
                        )}
                      </button>

                      {canDeleteQuotation(q) && (
                        confirmDeleteId === q.id ? (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              disabled={deletingId === q.id}
                              onClick={() => void handleDelete(q.id)}
                              className="px-2 py-1.5 rounded-xl bg-red-900/40 hover:bg-red-900/60 border border-red-900/60 text-red-300 text-[11px] font-bold cursor-pointer"
                            >
                              {deletingId === q.id ? "..." : "Confirm"}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="p-1.5 rounded-xl bg-[#252728] border border-[#4E4F50] text-slate-400 hover:text-white cursor-pointer"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(q.id)}
                            className="p-2 rounded-xl bg-[#252728] hover:bg-red-900/30 border border-[#4E4F50] hover:border-red-900/50 text-slate-400 hover:text-red-400 transition-colors cursor-pointer"
                            title="Delete quotation"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )
                      )}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Historical Snapshot Viewer & Reprint Modal */}
      {previewQuotation && (
        <QuotationPreviewModal
          quotation={previewQuotation}
          onClose={() => setPreviewQuotation(null)}
          onStatusChange={handleStatusChange}
          onRequote={(id, overrideType) => void handleStartRequote(id, overrideType)}
          onOpenLinkedDocument={(id) => void handleOpenPreview(id)}
          isRequoting={loadingRequoteId === previewQuotation.id}
        />
      )}

      {/* Re-quote Composer Modal (Pre-populated with saved customer, items, prices & options) */}
      {requoteState && (
        <ProductCatalogPrintModal
          isOpen={true}
          onClose={() => setRequoteState(null)}
          selectedProducts={requoteState.selectedProducts}
          availableCategories={availableCategories}
          availableBrands={availableBrands}
          initialMode="quotation"
          initialOverviews={requoteState.initialOverviews}
          initialQuotationSeed={requoteState.seed}
          onQuotationSaved={() => {
            void refreshHistory();
          }}
        />
      )}
      {/* AI Quick Quote Composer Modal (Starts directly in Quotation mode with AI Paste popup open) */}
      {isAiComposerOpen && (
        <ProductCatalogPrintModal
          isOpen={true}
          onClose={() => setIsAiComposerOpen(false)}
          selectedProducts={[]}
          availableCategories={availableCategories}
          availableBrands={availableBrands}
          initialMode="quotation"
          initialOpenAiQuickQuote={true}
          onQuotationSaved={() => {
            void refreshHistory();
          }}
        />
      )}
    </WorkspaceLayout>
  );
}
