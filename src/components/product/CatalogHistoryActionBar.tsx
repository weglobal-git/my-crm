"use client";

import React, { useState } from "react";
import { Clock, CopyPlus, Edit3, Loader2, Trash2 } from "lucide-react";
import {
  ProductCatalogHistoryDetailDTO,
  formatCatalogHistoryDateTime,
} from "@/lib/product/catalog-history-dto";

interface CatalogHistoryActionBarProps {
  catalog: ProductCatalogHistoryDetailDTO;
  canDelete: boolean;
  isLoadingAction: boolean;
  isDeleting: boolean;
  onEdit: (id: string) => void;
  onDuplicate: (id: string) => void;
  onDelete: (id: string) => Promise<void>;
}

export function CatalogHistoryActionBar({
  catalog,
  canDelete,
  isLoadingAction,
  isDeleting,
  onEdit,
  onDuplicate,
  onDelete,
}: CatalogHistoryActionBarProps) {
  const [confirmDeleteForId, setConfirmDeleteForId] = useState<string | null>(null);
  const confirmDelete = confirmDeleteForId === catalog.id;
  const savedDateTime = formatCatalogHistoryDateTime(
    catalog.savedAt || catalog.createdAt
  );

  return (
    <div className="w-full max-w-[820px] mb-3.5 print-hidden">
      <div className="px-3 py-2 rounded-xl bg-[#202123] flex flex-wrap items-center justify-between gap-2">
        {/* Left: Saved Catalog Name + Timestamp + Metadata */}
        <div className="flex flex-col gap-0.5 min-w-0">
          <div className="flex items-center gap-2 flex-wrap min-w-0">
            <span className="text-xs font-bold text-[#C7F33C] truncate max-w-[320px]">
              {catalog.name}
            </span>
            <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-white/[0.06] text-slate-200 tabular-nums shrink-0">
              {catalog.currency}
              {catalog.currency === "USD" ? ` · FX ${catalog.exchangeRate}` : ""}
            </span>
            <span className="text-[10.5px] text-slate-400 tabular-nums shrink-0">
              {catalog.itemCount} {catalog.itemCount === 1 ? "item" : "items"}
            </span>
          </div>
          <div className="flex items-center gap-2 text-[10.5px] text-slate-400 tabular-nums flex-wrap">
            <span className="inline-flex items-center gap-1">
              <Clock className="w-3 h-3 text-slate-500 shrink-0" />
              <span>Saved {savedDateTime}</span>
            </span>
            <span className="text-slate-600">·</span>
            <span className="truncate">by {catalog.creatorName}</span>
          </div>
        </div>

        {/* Right: Actions (matches QuotationHistoryActionBar) */}
        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            type="button"
            disabled={isLoadingAction}
            onClick={() => onDuplicate(catalog.id)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] text-[11px] font-medium text-slate-200 hover:text-white cursor-pointer transition-colors disabled:opacity-50"
            title="Duplicate into Builder as a new catalog"
          >
            {isLoadingAction ? (
              <Loader2 className="w-3 h-3 animate-spin" />
            ) : (
              <CopyPlus className="w-3 h-3 text-slate-300" />
            )}
            <span>Duplicate</span>
          </button>

          <button
            type="button"
            disabled={isLoadingAction}
            onClick={() => onEdit(catalog.id)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#C7F33C]/15 hover:bg-[#C7F33C]/25 text-[11px] font-semibold text-[#C7F33C] cursor-pointer transition-colors disabled:opacity-50"
            title="Open this saved catalog in Builder to edit"
          >
            {isLoadingAction ? (
              <Loader2 className="w-3 h-3 animate-spin" />
            ) : (
              <Edit3 className="w-3 h-3" />
            )}
            <span>Edit</span>
          </button>

          {canDelete &&
            (confirmDelete ? (
              <div className="inline-flex items-center gap-1 pl-1">
                <button
                  type="button"
                  disabled={isDeleting}
                  onClick={() => void onDelete(catalog.id)}
                  className="px-2 py-1 rounded-lg bg-red-600/80 hover:bg-red-600 text-[10.5px] font-semibold text-white cursor-pointer transition-colors disabled:opacity-50"
                >
                  {isDeleting ? "Deleting..." : "Confirm"}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDeleteForId(null)}
                  className="px-2 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-[10.5px] text-slate-300 cursor-pointer transition-colors"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmDeleteForId(catalog.id)}
                className="p-1.5 rounded-lg text-slate-500 hover:text-red-400 hover:bg-red-950/40 cursor-pointer transition-colors"
                title="Delete saved catalog"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            ))}
        </div>
      </div>
    </div>
  );
}
