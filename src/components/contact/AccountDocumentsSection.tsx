"use client";

import React, { useMemo, useState } from "react";
import useSWR from "swr";
import { QuoteStatus } from "@prisma/client";
import {
  CopyPlus,
  Edit3,
  FileText,
  Plus,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import { getQuotations } from "@/lib/actions/quotation";
import {
  formatQuotationMoney,
  QUOTATION_DOCUMENT_TYPE_META,
  type QuotationDocumentType,
  type QuotationListItemDTO,
} from "@/lib/quotation/quotation-dto";
import { matchesSmartSearch, prepareSmartSearchQuery } from "@/lib/smart-search";

export type AccountDocumentBuilderAction =
  | { mode: "new" }
  | { mode: "edit"; docId: string }
  | { mode: "duplicate"; docId: string };

export interface AccountDocumentsSectionProps {
  companyId: string;
  activeDocumentId?: string | null;
  onSelectDocument: (docId: string | null) => void;
  onOpenBuilder: (req: AccountDocumentBuilderAction) => void;
}

const STATUS_BADGE: Record<QuoteStatus, { label: string; cls: string }> = {
  [QuoteStatus.DRAFT]: {
    label: "Draft",
    cls: "bg-[#2A2C2F] text-slate-300 border-[#4A4C4F]",
  },
  [QuoteStatus.SENT]: {
    label: "Sent",
    cls: "bg-sky-950/60 text-sky-300 border-sky-800/70",
  },
  [QuoteStatus.APPROVED]: {
    label: "Approved",
    cls: "bg-[#C7F33C]/15 text-[#C7F33C] border-[#C7F33C]/40",
  },
  [QuoteStatus.REJECTED]: {
    label: "Rejected",
    cls: "bg-rose-950/60 text-rose-300 border-rose-800/70",
  },
  [QuoteStatus.INVOICED]: {
    label: "Invoiced",
    cls: "bg-emerald-950/60 text-emerald-300 border-emerald-800/70",
  },
};

const DOC_TYPE_PILLS: Array<{ id: QuotationDocumentType | "ALL"; label: string }> = [
  { id: "ALL", label: "All" },
  { id: "QUOTATION", label: "QT" },
  { id: "PROFORMA_INVOICE", label: "PI" },
  { id: "INVOICE", label: "INV" },
];

export function accountDocumentsKey(companyId: string | null | undefined) {
  return companyId ? (["account-documents", companyId] as const) : null;
}

function formatShortDate(iso?: string | null): string {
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
 * Account-scoped QT / PI / INV Document History list rendered inside Account > Documents
 * on both /pipeline and /contact. Clicking a document opens the slide-out A4 preview pane
 * on the left without navigating away. Flat dark surface, zero shadows, zero useEffect.
 */
export const AccountDocumentsSection = React.memo(function AccountDocumentsSection({
  companyId,
  activeDocumentId = null,
  onSelectDocument,
  onOpenBuilder,
}: AccountDocumentsSectionProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [docTypeFilter, setDocTypeFilter] = useState<QuotationDocumentType | "ALL">("ALL");

  const { data, error, isLoading, isValidating, mutate } = useSWR(
    accountDocumentsKey(companyId),
    () => getQuotations({ companyId, limit: 100 }),
    {
      revalidateOnFocus: false,
      dedupingInterval: 15_000,
    }
  );

  const quotations = useMemo(() => data?.quotations ?? [], [data?.quotations]);
  const preparedSearch = useMemo(() => prepareSmartSearchQuery(searchQuery), [searchQuery]);

  const filteredDocs = useMemo(() => {
    return quotations.filter((doc) => {
      if (docTypeFilter !== "ALL" && doc.documentType !== docTypeFilter) return false;
      if (preparedSearch.tokens.length === 0) return true;
      return matchesSmartSearch(
        [
          doc.quoteNumber,
          doc.documentType,
          doc.opportunityTopic,
          doc.creatorName,
          doc.currency,
        ],
        preparedSearch
      );
    });
  }, [quotations, docTypeFilter, preparedSearch]);

  return (
    <div className="p-4 space-y-3.5 text-slate-100">
      {/* Compact Search + Filter + New Document Bar */}
      <div className="space-y-2.5">
        <div className="flex items-center gap-2">
          <div className="relative flex-1 min-w-0">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search doc no. or deal..."
              className="w-full h-8 pl-8 pr-7 rounded-xl bg-[#1C1C1D] border border-[#3A3B3C] focus:border-[#C7F33C]/70 text-xs text-slate-100 placeholder:text-slate-500 outline-none transition-colors"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 text-slate-400 hover:text-white cursor-pointer"
                aria-label="Clear search"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>

          <button
            type="button"
            disabled={isValidating}
            onClick={() => void mutate()}
            className="w-8 h-8 rounded-xl bg-[#1C1C1D] border border-[#3A3B3C] hover:border-[#4E4F50] text-slate-300 hover:text-white flex items-center justify-center transition-colors cursor-pointer disabled:opacity-50 shrink-0"
            title="Refresh documents"
            aria-label="Refresh documents"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isValidating ? "animate-spin text-[#C7F33C]" : ""}`} />
          </button>

          <button
            type="button"
            onClick={() => onOpenBuilder({ mode: "new" })}
            className="h-8 px-3 rounded-xl bg-[#C7F33C] hover:bg-[#b5dc35] text-black text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer shrink-0"
          >
            <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
            <span>New</span>
          </button>
        </div>

        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1 bg-[#1C1C1D] p-0.5 rounded-lg border border-[#3A3B3C]/60">
            {DOC_TYPE_PILLS.map((pill) => {
              const active = docTypeFilter === pill.id;
              return (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => setDocTypeFilter(pill.id)}
                  className={`px-2.5 py-0.5 rounded-md text-[11px] font-semibold transition-colors cursor-pointer ${
                    active
                      ? "bg-[#3A3B3C] text-[#C7F33C]"
                      : "text-slate-400 hover:text-slate-200"
                  }`}
                >
                  {pill.label}
                </button>
              );
            })}
          </div>
          <span className="text-[11px] text-slate-400 tabular-nums">
            {filteredDocs.length} {filteredDocs.length === 1 ? "document" : "documents"}
          </span>
        </div>
      </div>

      {/* Document List */}
      {isLoading && !data ? (
        <div className="space-y-2 pt-1">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-16 rounded-xl bg-[#1F2023] animate-pulse" />
          ))}
        </div>
      ) : error && !data ? (
        <div className="rounded-xl bg-rose-950/25 border border-rose-900/40 p-4 text-center space-y-2">
          <p className="text-xs text-rose-300">Could not load account documents.</p>
          <button
            type="button"
            onClick={() => void mutate()}
            className="px-3 py-1 rounded-full bg-[#303134] hover:bg-[#3C4043] text-xs text-slate-100 cursor-pointer"
          >
            Retry
          </button>
        </div>
      ) : filteredDocs.length === 0 ? (
        <div className="py-10 text-center space-y-3 rounded-2xl border border-[#3A3B3C]/60 bg-[#1F2023]/60 px-4">
          <div className="w-9 h-9 rounded-full bg-[#2A2C2F] mx-auto flex items-center justify-center">
            <FileText className="w-4 h-4 text-slate-400" />
          </div>
          <div className="space-y-1">
            <p className="text-xs font-semibold text-slate-200">
              {searchQuery.trim() || docTypeFilter !== "ALL"
                ? "No matching documents"
                : "No documents for this account yet"}
            </p>
            <p className="text-[11.5px] text-slate-400">
              Create a Quotation, Proforma Invoice, or Invoice linked directly to this customer.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onOpenBuilder({ mode: "new" })}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#C7F33C]/12 border border-[#C7F33C]/30 hover:bg-[#C7F33C]/20 text-[#C7F33C] text-xs font-semibold transition-colors cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Create Document</span>
          </button>
        </div>
      ) : (
        <div className="space-y-2">
          {filteredDocs.map((doc: QuotationListItemDTO) => {
            const isSelected = activeDocumentId === doc.id;
            const typeMeta =
              QUOTATION_DOCUMENT_TYPE_META[doc.documentType] ??
              QUOTATION_DOCUMENT_TYPE_META.QUOTATION;
            const statusMeta = STATUS_BADGE[doc.status] ?? STATUS_BADGE.DRAFT;
            return (
              <div
                key={doc.id}
                role="button"
                tabIndex={0}
                onClick={() => onSelectDocument(isSelected ? null : doc.id)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onSelectDocument(isSelected ? null : doc.id);
                  }
                }}
                className={`group rounded-xl p-3 border transition-colors cursor-pointer flex items-center justify-between gap-3 ${
                  isSelected
                    ? "bg-[#242D16]/70 border-[#C7F33C]/70"
                    : "bg-[#1F2023] border-[#323438] hover:border-[#4E4F50] hover:bg-[#26282C]"
                }`}
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="font-mono text-[12.5px] font-semibold text-slate-100">
                      {doc.quoteNumber}
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-[#2B2D30] text-[10px] font-bold text-[#C7F33C] tracking-wide">
                      {typeMeta.shortLabel}
                    </span>
                    <span
                      className={`px-1.5 py-0.5 rounded border text-[10px] font-medium ${statusMeta.cls}`}
                    >
                      {statusMeta.label}
                    </span>
                  </div>

                  <div className="flex items-center gap-2 text-[11px] text-slate-400 flex-wrap">
                    <span className="tabular-nums">
                      {formatShortDate(doc.documentDate || doc.createdAt)}
                    </span>
                    <span>·</span>
                    <span className="tabular-nums">
                      {doc.itemCount} {doc.itemCount === 1 ? "item" : "items"}
                    </span>
                    <span>·</span>
                    <span className="font-semibold text-slate-200 tabular-nums">
                      {formatQuotationMoney(doc.totalAmount, doc.currency)}
                    </span>
                  </div>

                  {doc.opportunityTopic && (
                    <p className="text-[11px] text-slate-500 truncate">
                      Deal: {doc.opportunityTopic}
                    </p>
                  )}
                </div>

                <div
                  className="flex items-center gap-1 shrink-0"
                  onClick={(e) => e.stopPropagation()}
                >
                  <button
                    type="button"
                    onClick={() => onOpenBuilder({ mode: "duplicate", docId: doc.id })}
                    className="p-1.5 rounded-lg bg-[#2A2C2F] hover:bg-[#3A3B3C] text-slate-300 hover:text-white transition-colors cursor-pointer"
                    title="Duplicate document"
                    aria-label={`Duplicate ${doc.quoteNumber}`}
                  >
                    <CopyPlus className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenBuilder({ mode: "edit", docId: doc.id })}
                    className="p-1.5 rounded-lg bg-[#2A2C2F] hover:bg-[#3A3B3C] text-slate-300 hover:text-[#C7F33C] transition-colors cursor-pointer"
                    title="Edit in Builder"
                    aria-label={`Edit ${doc.quoteNumber}`}
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
});
