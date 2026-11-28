"use client";

import React, { useEffect, useMemo, useState } from "react";
import { QuoteStatus } from "@prisma/client";
import {
  ChevronRight,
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
  QuotationListItemDTO,
  formatQuotationMoney,
} from "@/lib/quotation/quotation-dto";
import {
  formatHistoryShortDate,
  groupQuotationsByAccount,
} from "@/lib/quotation/quotation-history-tree";

interface QuotationHistorySidebarProps {
  quotations: QuotationListItemDTO[];
  isLoading: boolean;
  isRefreshing: boolean;
  error: string | null;
  selectedId: string | null;
  loadingDetailId: string | null;
  onSelectDocument: (id: string) => void;
  onRefresh: () => void;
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

export function QuotationHistorySidebar({
  quotations,
  isLoading,
  isRefreshing,
  error,
  selectedId,
  loadingDetailId,
  onSelectDocument,
  onRefresh,
}: QuotationHistorySidebarProps) {
  const [search, setSearch] = useState("");
  const [expandedFolders, setExpandedFolders] = useState<Set<string>>(new Set());

  const folders = useMemo(
    () => groupQuotationsByAccount(quotations, search),
    [quotations, search]
  );

  const selectedFolderId = useMemo(() => {
    if (!selectedId) return null;
    const hit = folders.find((f) => f.documents.some((d) => d.id === selectedId));
    return hit?.companyId ?? null;
  }, [folders, selectedId]);

  // Automatically expand the folder containing the active document (or first folder on initial load)
  useEffect(() => {
    if (selectedFolderId) {
      setExpandedFolders((prev) => {
        if (prev.has(selectedFolderId)) return prev;
        const next = new Set(prev);
        next.add(selectedFolderId);
        return next;
      });
      return;
    }
    if (folders.length > 0 && expandedFolders.size === 0) {
      setExpandedFolders(new Set([folders[0].companyId]));
    }
  }, [selectedFolderId, folders, expandedFolders.size]);

  const toggleFolder = (companyId: string) => {
    setExpandedFolders((prev) => {
      const next = new Set(prev);
      if (next.has(companyId)) {
        next.delete(companyId);
      } else {
        next.add(companyId);
      }
      return next;
    });
  };

  const isSearching = search.trim().length > 0;

  return (
    <div className="flex flex-col h-full min-h-0 gap-2.5">
      {/* Minimal borderless search row */}
      <div className="flex items-center gap-1.5 shrink-0">
        <div className="flex-1 min-w-0 flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-[#18191A] focus-within:bg-[#141516] transition-colors">
          <Search className="w-3.5 h-3.5 text-slate-500 shrink-0" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search account or doc no..."
            className="w-full bg-transparent border-0 outline-none text-[11.5px] text-slate-200 placeholder-slate-500"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch("")}
              className="text-slate-500 hover:text-slate-200 cursor-pointer shrink-0"
              title="Clear search"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>
        <button
          type="button"
          onClick={onRefresh}
          disabled={isRefreshing || isLoading}
          className="w-7 h-7 rounded-lg flex items-center justify-center text-slate-400 hover:text-white hover:bg-white/[0.06] transition-colors cursor-pointer disabled:opacity-40 shrink-0"
          title="Refresh history"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? "animate-spin" : ""}`} />
        </button>
      </div>

      {/* Subtle summary line */}
      <div className="flex items-center justify-between px-1 text-[10px] text-slate-500 shrink-0">
        <span>
          {folders.length} {folders.length === 1 ? "account" : "accounts"}
        </span>
        <span className="tabular-nums">
          {folders.reduce((sum, f) => sum + f.documents.length, 0)} docs
        </span>
      </div>

      {/* Error banner */}
      {error && (
        <div className="px-2.5 py-2 rounded-lg bg-red-950/40 text-[11px] text-red-300 leading-snug shrink-0">
          {error}
        </div>
      )}

      {/* Account Folder Hierarchy Tree */}
      <div className="flex-1 min-h-0 overflow-y-auto -mx-1 px-1 space-y-0.5 [&::-webkit-scrollbar]:hidden [scrollbar-width:none]">
        {isLoading && quotations.length === 0 ? (
          <div className="py-12 flex flex-col items-center justify-center gap-2 text-slate-500">
            <Loader2 className="w-4 h-4 animate-spin text-[#C7F33C]" />
            <span className="text-[11px]">Loading history...</span>
          </div>
        ) : folders.length === 0 ? (
          <div className="py-12 px-3 text-center space-y-1.5">
            <FileText className="w-6 h-6 mx-auto text-slate-600 stroke-[1.5]" />
            <p className="text-xs font-medium text-slate-400">
              {isSearching ? "No matching records" : "No saved documents yet"}
            </p>
            <p className="text-[10.5px] text-slate-500 leading-relaxed">
              {isSearching
                ? "Try another account name or document number."
                : "Saved quotations, invoices, and packing lists will appear here grouped by account."}
            </p>
          </div>
        ) : (
          folders.map((folder) => {
            const isExpanded = isSearching || expandedFolders.has(folder.companyId);
            const hasSelectedChild = folder.documents.some((d) => d.id === selectedId);

            return (
              <div key={folder.companyId} className="select-none">
                {/* Level 1: Account Folder Row (minimal, borderless) */}
                <button
                  type="button"
                  onClick={() => toggleFolder(folder.companyId)}
                  className={`w-full flex items-center gap-1.5 px-2 py-1.5 rounded-lg text-left transition-colors cursor-pointer group ${
                    hasSelectedChild
                      ? "text-white bg-white/[0.04]"
                      : "text-slate-300 hover:bg-white/[0.04] hover:text-white"
                  }`}
                >
                  <ChevronRight
                    className={`w-3 h-3 text-slate-500 shrink-0 transition-transform duration-150 ${
                      isExpanded ? "rotate-90 text-slate-300" : ""
                    }`}
                  />
                  {isExpanded ? (
                    <FolderOpen
                      className={`w-3.5 h-3.5 shrink-0 ${
                        hasSelectedChild ? "text-[#C7F33C]" : "text-slate-400 group-hover:text-slate-200"
                      }`}
                    />
                  ) : (
                    <Folder
                      className={`w-3.5 h-3.5 shrink-0 ${
                        hasSelectedChild ? "text-[#C7F33C]" : "text-slate-500 group-hover:text-slate-300"
                      }`}
                    />
                  )}
                  <span className="flex-1 min-w-0 text-[12px] font-medium truncate">
                    {folder.companyName}
                  </span>
                  <span className="text-[10px] text-slate-500 tabular-nums shrink-0 pl-1">
                    {folder.documents.length}
                  </span>
                </button>

                {/* Level 2: Indented Document Number + Date Hierarchy */}
                {isExpanded && (
                  <div className="ml-[15px] pl-2.5 my-0.5 border-l border-white/[0.07] space-y-0.5">
                    {folder.documents.map((doc) => {
                      const isSelected = doc.id === selectedId;
                      const isDocLoading = doc.id === loadingDetailId;
                      const docMeta =
                        QUOTATION_DOCUMENT_TYPE_META[doc.documentType] ||
                        QUOTATION_DOCUMENT_TYPE_META.QUOTATION;
                      const dateLabel = formatHistoryShortDate(
                        doc.documentDate || doc.createdAt
                      );

                      return (
                        <button
                          key={doc.id}
                          type="button"
                          onClick={() => onSelectDocument(doc.id)}
                          className={`relative w-full text-left px-2.5 py-1.5 rounded-lg transition-colors cursor-pointer flex flex-col gap-0.5 ${
                            isSelected
                              ? "bg-[#2C2E30] text-white"
                              : "text-slate-300 hover:bg-white/[0.04] hover:text-white"
                          }`}
                        >
                          {isSelected && (
                            <span className="absolute left-0 top-1.5 bottom-1.5 w-[2px] rounded-full bg-[#C7F33C]" />
                          )}

                          <div className="flex items-center justify-between gap-1.5 min-w-0">
                            <div className="flex items-center gap-1.5 min-w-0">
                              {isDocLoading ? (
                                <Loader2 className="w-2.5 h-2.5 animate-spin text-[#C7F33C] shrink-0" />
                              ) : (
                                <span
                                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${STATUS_DOT_CLASS[doc.status]}`}
                                  title={STATUS_LABEL[doc.status]}
                                />
                              )}
                              <span
                                className={`font-mono text-[11.5px] truncate ${
                                  isSelected ? "font-semibold text-[#C7F33C]" : "font-medium text-slate-200"
                                }`}
                              >
                                {doc.quoteNumber}
                              </span>
                            </div>

                            {doc.documentType !== "QUOTATION" && (
                              <span className="text-[9px] font-semibold uppercase tracking-wider text-slate-400 shrink-0">
                                {docMeta.prefix}
                              </span>
                            )}
                          </div>

                          <div className="flex items-center justify-between gap-2 pl-3 text-[10px] text-slate-500">
                            <span className="truncate">{dateLabel}</span>
                            {doc.documentType !== "PACKING_LIST" && doc.totalAmount > 0 && (
                              <span className="tabular-nums text-slate-400 shrink-0">
                                {formatQuotationMoney(doc.totalAmount, doc.currency)}
                              </span>
                            )}
                          </div>
                        </button>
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
