"use client";

import React, { useMemo, useState } from "react";
import {
  Clock,
  Loader2,
  Package,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import {
  ProductCatalogHistoryListItemDTO,
  filterCatalogHistoryItems,
  formatCatalogHistoryDateTime,
} from "@/lib/product/catalog-history-dto";

interface CatalogHistorySidebarProps {
  catalogs: ProductCatalogHistoryListItemDTO[];
  isLoading: boolean;
  isRefreshing: boolean;
  error: string | null;
  selectedId: string | null;
  loadingDetailId: string | null;
  onSelectCatalog: (id: string) => void;
  onRefresh: () => void;
}

export function CatalogHistorySidebar({
  catalogs,
  isLoading,
  isRefreshing,
  error,
  selectedId,
  loadingDetailId,
  onSelectCatalog,
  onRefresh,
}: CatalogHistorySidebarProps) {
  const [search, setSearch] = useState("");

  const filteredCatalogs = useMemo(
    () => filterCatalogHistoryItems(catalogs, search),
    [catalogs, search]
  );

  const isSearching = search.trim().length > 0;

  return (
    <div className="flex flex-col h-full min-h-0 gap-2.5">
      {/* Minimal borderless search row (matches QuotationHistorySidebar) */}
      <div className="flex items-center gap-1.5 shrink-0">
        <div className="flex-1 min-w-0 flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-[#18191A] focus-within:bg-[#141516] transition-colors">
          <Search className="w-3.5 h-3.5 text-slate-500 shrink-0" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search catalog name or product..."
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
          title="Refresh catalog history"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? "animate-spin" : ""}`} />
        </button>
      </div>

      {/* Subtle summary line */}
      <div className="flex items-center justify-between px-1 text-[10px] text-slate-500 shrink-0">
        <span>
          {filteredCatalogs.length}{" "}
          {filteredCatalogs.length === 1 ? "saved catalog" : "saved catalogs"}
        </span>
        <span className="tabular-nums">Newest first</span>
      </div>

      {/* Error banner */}
      {error && (
        <div className="px-2.5 py-2 rounded-lg bg-red-950/40 text-[11px] text-red-300 leading-snug shrink-0">
          {error}
        </div>
      )}

      {/* Saved Catalog List */}
      <div className="flex-1 min-h-0 overflow-y-auto -mx-1 px-1 space-y-1 [&::-webkit-scrollbar]:hidden [scrollbar-width:none]">
        {isLoading && catalogs.length === 0 ? (
          <div className="py-12 flex flex-col items-center justify-center gap-2 text-slate-500">
            <Loader2 className="w-4 h-4 animate-spin text-[#C7F33C]" />
            <span className="text-[11px]">Loading history...</span>
          </div>
        ) : filteredCatalogs.length === 0 ? (
          <div className="py-12 px-3 text-center space-y-1.5">
            <Package className="w-6 h-6 mx-auto text-slate-600 stroke-[1.5]" />
            <p className="text-xs font-medium text-slate-400">
              {isSearching ? "No matching catalogs" : "No saved catalogs yet"}
            </p>
            <p className="text-[10.5px] text-slate-500 leading-relaxed">
              {isSearching
                ? "Try another catalog name, currency, or product name."
                : "Click Save Catalog in the Builder to keep named snapshots with date & time."}
            </p>
          </div>
        ) : (
          filteredCatalogs.map((cat) => {
            const isSelected = cat.id === selectedId;
            const isItemLoading = cat.id === loadingDetailId;
            const savedDateTime = formatCatalogHistoryDateTime(
              cat.savedAt || cat.createdAt
            );

            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => onSelectCatalog(cat.id)}
                className={`relative w-full text-left px-2.5 py-2 rounded-lg transition-colors cursor-pointer flex flex-col gap-1 ${
                  isSelected
                    ? "bg-[#2C2E30] text-white"
                    : "text-slate-300 hover:bg-white/[0.04] hover:text-white"
                }`}
              >
                {isSelected && (
                  <span className="absolute left-0 top-1.5 bottom-1.5 w-[2px] rounded-full bg-[#C7F33C]" />
                )}

                <div className="flex items-start justify-between gap-1.5 min-w-0">
                  <div className="flex items-center gap-1.5 min-w-0">
                    {isItemLoading ? (
                      <Loader2 className="w-3 h-3 animate-spin text-[#C7F33C] shrink-0" />
                    ) : (
                      <Package
                        className={`w-3 h-3 shrink-0 ${
                          isSelected ? "text-[#C7F33C]" : "text-slate-500"
                        }`}
                      />
                    )}
                    <span
                      className={`text-[11.5px] leading-snug truncate ${
                        isSelected
                          ? "font-semibold text-[#C7F33C]"
                          : "font-medium text-slate-100"
                      }`}
                      title={cat.name}
                    >
                      {cat.name}
                    </span>
                  </div>

                  <span
                    className={`text-[9px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded shrink-0 ${
                      cat.currency === "USD"
                        ? "bg-[#C7F33C]/15 text-[#C7F33C]"
                        : "bg-white/[0.06] text-slate-300"
                    }`}
                  >
                    {cat.currency}
                  </span>
                </div>

                {/* Saved Date & Time row */}
                <div className="flex items-center justify-between gap-2 pl-4.5 text-[10px] text-slate-400 tabular-nums">
                  <span className="inline-flex items-center gap-1 truncate">
                    <Clock className="w-2.5 h-2.5 text-slate-500 shrink-0" />
                    <span className="truncate">{savedDateTime}</span>
                  </span>
                  <span className="text-slate-400 shrink-0">
                    {cat.itemCount} {cat.itemCount === 1 ? "item" : "items"}
                  </span>
                </div>

                {/* Secondary meta: layout, FX rate if USD, creator */}
                <div className="flex items-center justify-between gap-2 pl-4.5 text-[9.5px] text-slate-500">
                  <span className="truncate">
                    {cat.layoutMode === "grid" ? "Grid" : "List"}
                    {cat.currency === "USD" ? ` · FX ${cat.exchangeRate}` : ""}
                    {cat.pricingMode === "manual" ? " · Manual" : ""}
                  </span>
                  <span className="truncate max-w-[96px]">{cat.creatorName}</span>
                </div>
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}
