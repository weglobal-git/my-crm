"use client";

import React, { useEffect, useMemo, useState } from "react";
import { QuoteStatus } from "@prisma/client";
import {
  ChevronRight,
  CopyPlus,
  ExternalLink,
  FileText,
  Folder,
  FolderOpen,
  Loader2,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import {
  QUOTATION_DOCUMENT_TYPE_META,
  QuotationDocumentType,
  QuotationListItemDTO,
  formatQuotationMoney,
} from "@/lib/quotation/quotation-dto";
import {
  formatHistoryShortDate,
  groupQuotationsByAccount,
} from "@/lib/quotation/quotation-history-tree";

interface QuotationDrawerHistoryListProps {
  quotations: QuotationListItemDTO[];
  isLoading: boolean;
  isRefreshing?: boolean;
  error?: string | null;
  scopedCompanyName?: string | null;
  activeOpportunityId?: string | null;
  onOpenDocument: (doc: QuotationListItemDTO) => void;
  onRequoteDocument?: (
    doc: QuotationListItemDTO,
    overrideDocType?: QuotationDocumentType
  ) => void;
  onRefresh?: () => void;
  onOpenBlankBuilder?: () => void;
}

const STATUS_DOT_CLASS: Record<QuoteStatus, string> = {
  [QuoteStatus.DRAFT]: "bg-slate-500",
  [QuoteStatus.SENT]: "bg-sky-400",
  [QuoteStatus.APPROVED]: "bg-[#C7F33C]",
  [QuoteStatus.REJECTED]: "bg-red-400",
  [QuoteStatus.INVOICED]: "bg-emerald-400",
};

const STATUS_LABEL: Record<QuoteStatus, string> = {
  [QuoteStatus.DRAFT]: "Draft",
  [QuoteStatus.SENT]: "Sent",
  [QuoteStatus.APPROVED]: "Approved",
  [QuoteStatus.REJECTED]: "Rejected",
  [QuoteStatus.INVOICED]: "Invoiced",
};

export function QuotationDrawerHistoryList({
  quotations,
  isLoading,
  isRefreshing = false,
  error = null,
  scopedCompanyName = null,
  activeOpportunityId = null,
  onOpenDocument,
  onRequoteDocument,
  onRefresh,
  onOpenBlankBuilder,
}: QuotationDrawerHistoryListProps) {
  const [search, setSearch] = useState("");
  const [expandedFolders, setExpandedFolders] = useState<Set<string>>(new Set());

  const folders = useMemo(
    () => groupQuotationsByAccount(quotations, search),
    [quotations, search]
  );

  // Auto-expand when scoped to a single Account or on initial load of top folder
  useEffect(() => {
    if (folders.length === 1) {
      setExpandedFolders(new Set([folders[0].companyId]));
    } else if (folders.length > 0 && expandedFolders.size === 0) {
      setExpandedFolders(new Set([folders[0].companyId]));
    }
  }, [folders, expandedFolders.size]);

  const toggleFolder = (companyId: string) => {
    setExpandedFolders((prev) => {
      const next = new Set(prev);
      if (next.has(companyId)) next.delete(companyId);
      else next.add(companyId);
      return next;
    });
  };

  const isSearching = search.trim().length > 0;
  const totalDocs = folders.reduce((sum, f) => sum + f.documents.length, 0);

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden p-4 gap-3">
      {/* Minimal borderless search & refresh bar */}
      <div className="flex items-center gap-2 shrink-0">
        <div className="flex-1 min-w-0 flex items-center gap-2 px-3 py-2 rounded-xl bg-[#1A1B1D] focus-within:bg-[#141516] transition-colors">
          <Search className="w-3.5 h-3.5 text-slate-500 shrink-0" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={
              scopedCompanyName
                ? `Search ${scopedCompanyName} documents...`
                : "Search account, doc no., or product..."
            }
            className="w-full bg-transparent border-0 outline-none text-xs text-slate-200 placeholder:text-slate-500"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch("")}
              className="text-slate-500 hover:text-slate-200 cursor-pointer shrink-0"
              title="Clear search"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {onRefresh && (
          <button
            type="button"
            onClick={onRefresh}
            disabled={isRefreshing || isLoading}
            className="w-8 h-8 rounded-xl flex items-center justify-center text-slate-400 hover:text-white hover:bg-white/[0.06] transition-colors cursor-pointer disabled:opacity-40 shrink-0"
            title="Refresh history"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? "animate-spin" : ""}`} />
          </button>
        )}
      </div>

      {/* Calm metadata line */}
      <div className="flex items-center justify-between px-1 text-[11px] text-slate-500 shrink-0">
        <span>
          {scopedCompanyName ? (
            <>
              Account: <strong className="text-slate-300 font-medium">{scopedCompanyName}</strong>
            </>
          ) : (
            `${folders.length} ${folders.length === 1 ? "account" : "accounts"}`
          )}
        </span>
        <span className="tabular-nums">
          {totalDocs} {totalDocs === 1 ? "document" : "documents"}
        </span>
      </div>

      {error && (
        <div className="px-3 py-2 rounded-xl bg-red-950/40 text-xs text-red-300 shrink-0">
          {error}
        </div>
      )}

      {/* Minimal Borderless Account Folder Hierarchy */}
      <div className="flex-1 min-h-0 overflow-y-auto -mx-1 px-1 space-y-1 [&::-webkit-scrollbar]:hidden [scrollbar-width:none]">
        {isLoading && quotations.length === 0 ? (
          <div className="py-16 flex flex-col items-center justify-center gap-2.5 text-slate-500">
            <Loader2 className="w-5 h-5 animate-spin text-[#C7F33C]" />
            <span className="text-xs">Loading document history...</span>
          </div>
        ) : folders.length === 0 ? (
          <div className="py-16 px-4 text-center space-y-2.5">
            <FileText className="w-8 h-8 mx-auto text-slate-600 stroke-[1.25]" />
            <p className="text-xs font-medium text-slate-300">
              {isSearching
                ? "No matching documents"
                : scopedCompanyName
                ? `No documents yet for ${scopedCompanyName}`
                : "No saved documents yet"}
            </p>
            <p className="text-[11px] text-slate-500 max-w-xs mx-auto leading-relaxed">
              {isSearching
                ? "Try searching another document number, date, or product name."
                : "Create a quotation in Builder or open the full Quotation Builder to save one."}
            </p>
            {!isSearching && onOpenBlankBuilder && (
              <button
                type="button"
                onClick={onOpenBlankBuilder}
                className="mt-1 px-3.5 py-1.5 rounded-xl bg-[#C7F33C] hover:bg-[#b0d635] text-black text-xs font-bold cursor-pointer transition-colors"
              >
                Open Quotation Builder
              </button>
            )}
          </div>
        ) : (
          folders.map((folder) => {
            const isExpanded =
              isSearching ||
              Boolean(scopedCompanyName) ||
              expandedFolders.has(folder.companyId);

            return (
              <div key={folder.companyId} className="select-none">
                {/* Level 1: Account Folder Row */}
                <button
                  type="button"
                  onClick={() => toggleFolder(folder.companyId)}
                  className="w-full flex items-center gap-2 px-2.5 py-2 rounded-xl text-left text-slate-200 hover:bg-white/[0.04] transition-colors cursor-pointer group"
                >
                  <ChevronRight
                    className={`w-3.5 h-3.5 text-slate-500 shrink-0 transition-transform duration-150 ${
                      isExpanded ? "rotate-90 text-slate-300" : ""
                    }`}
                  />
                  {isExpanded ? (
                    <FolderOpen className="w-4 h-4 text-[#C7F33C] shrink-0" />
                  ) : (
                    <Folder className="w-4 h-4 text-slate-500 group-hover:text-slate-300 shrink-0" />
                  )}
                  <span className="flex-1 min-w-0 text-xs font-semibold truncate">
                    {folder.companyName}
                  </span>
                  <span className="text-[11px] text-slate-500 tabular-nums shrink-0">
                    {folder.documents.length}
                  </span>
                </button>

                {/* Level 2: Indented Document No + Date Rows */}
                {isExpanded && (
                  <div className="ml-[18px] pl-3 my-0.5 border-l border-white/[0.07] space-y-0.5">
                    {folder.documents.map((doc) => {
                      const docMeta =
                        QUOTATION_DOCUMENT_TYPE_META[doc.documentType] ||
                        QUOTATION_DOCUMENT_TYPE_META.QUOTATION;
                      const dateLabel = formatHistoryShortDate(
                        doc.documentDate || doc.createdAt
                      );
                      const isThisDeal = Boolean(
                        activeOpportunityId && doc.opportunityId === activeOpportunityId
                      );

                      return (
                        <div
                          key={doc.id}
                          onClick={() => onOpenDocument(doc)}
                          role="button"
                          tabIndex={0}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              onOpenDocument(doc);
                            }
                          }}
                          className="group/row flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl hover:bg-white/[0.05] transition-colors cursor-pointer"
                        >
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="flex items-center gap-2 min-w-0 flex-wrap">
                              <span
                                className={`w-1.5 h-1.5 rounded-full shrink-0 ${STATUS_DOT_CLASS[doc.status]}`}
                                title={STATUS_LABEL[doc.status]}
                              />
                              <span className="font-mono text-xs font-semibold text-slate-100 group-hover/row:text-[#C7F33C] transition-colors truncate">
                                {doc.quoteNumber}
                              </span>
                              {doc.documentType !== "QUOTATION" && (
                                <span className="text-[9.5px] font-semibold uppercase tracking-wider text-slate-400">
                                  {docMeta.prefix}
                                </span>
                              )}
                              {isThisDeal && (
                                <span className="text-[9.5px] font-semibold px-1.5 py-[1px] rounded-full bg-[#C7F33C]/15 text-[#C7F33C]">
                                  This Deal
                                </span>
                              )}
                              <span className="text-[10px] text-slate-500">
                                {STATUS_LABEL[doc.status]}
                              </span>
                            </div>

                            <div className="flex items-center gap-2.5 pl-3.5 text-[11px] text-slate-500">
                              <span>{dateLabel}</span>
                              {doc.itemCount > 0 && (
                                <span className="tabular-nums">
                                  {doc.itemCount}{" "}
                                  {doc.itemCount === 1 ? "item" : "items"}
                                </span>
                              )}
                              {doc.documentType !== "PACKING_LIST" &&
                                doc.totalAmount > 0 && (
                                  <span className="tabular-nums text-slate-300 font-medium">
                                    {formatQuotationMoney(doc.totalAmount, doc.currency)}
                                  </span>
                                )}
                            </div>
                          </div>

                          {/* Minimal hover actions */}
                          <div
                            className="flex items-center gap-1 opacity-70 group-hover/row:opacity-100 transition-opacity shrink-0"
                            onClick={(e) => e.stopPropagation()}
                          >
                            {onRequoteDocument && (
                              <button
                                type="button"
                                onClick={() => onRequoteDocument(doc)}
                                className="p-1.5 rounded-lg text-slate-400 hover:text-[#C7F33C] hover:bg-white/[0.08] transition-colors cursor-pointer"
                                title="Re-quote in Builder"
                              >
                                <CopyPlus className="w-3.5 h-3.5" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => onOpenDocument(doc)}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.08] transition-colors cursor-pointer"
                              title="Open document preview"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
