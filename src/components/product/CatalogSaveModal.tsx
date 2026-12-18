"use client";

import React, { useEffect, useRef, useState } from "react";
import { AlertCircle, Clock, Loader2, Printer, Save, X } from "lucide-react";
import { ModalShell } from "@/components/ui/overlays";
import { QuotationCurrency } from "@/lib/quotation/quotation-dto";
import {
  formatCatalogHistoryDateTime,
  sanitizeCatalogName,
} from "@/lib/product/catalog-history-dto";

interface CatalogSaveModalProps {
  initialName: string;
  editingCatalog: { id: string; name: string } | null;
  itemCount: number;
  currency: QuotationCurrency;
  exchangeRate: number;
  layoutMode: "grid" | "list";
  isSaving: boolean;
  error: string | null;
  onConfirm: (opts: {
    name: string;
    saveMode: "create" | "update";
    andPrint: boolean;
  }) => Promise<void>;
  onClose: () => void;
}

export function CatalogSaveModal({
  initialName,
  editingCatalog,
  itemCount,
  currency,
  exchangeRate,
  layoutMode,
  isSaving,
  error,
  onConfirm,
  onClose,
}: CatalogSaveModalProps) {
  const [name, setName] = useState<string>(initialName);
  const [saveMode, setSaveMode] = useState<"create" | "update">(
    editingCatalog ? "update" : "create"
  );
  const [openedIso] = useState<string>(() => new Date().toISOString());
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const el = inputRef.current;
    if (el) {
      el.focus();
      el.select();
    }
  }, []);

  const cleanName = sanitizeCatalogName(name);
  const canSubmit = Boolean(cleanName) && itemCount > 0 && !isSaving;

  const handleSubmit = (andPrint: boolean) => {
    if (!canSubmit) return;
    void onConfirm({
      name: cleanName,
      saveMode: editingCatalog ? saveMode : "create",
      andPrint,
    });
  };

  return (
    <ModalShell
      isOpen={true}
      onClose={() => {
        if (!isSaving) onClose();
      }}
      size="compact"
      layer="nestedModal"
      hideHeader
      closeOnBackdropClick={!isSaving}
      closeOnEscape={!isSaving}
      surfaceClassName="print-hidden"
      ariaLabel={
        editingCatalog && saveMode === "update"
          ? "Update Saved Catalog"
          : "Save Catalog to History"
      }
    >
      <div className="space-y-4">
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="w-8 h-8 rounded-xl bg-[#C7F33C]/15 border border-[#C7F33C]/30 text-[#C7F33C] flex items-center justify-center shrink-0">
              <Save className="w-4 h-4" />
            </span>
            <div>
              <h3 className="text-sm font-bold text-slate-100">
                {editingCatalog && saveMode === "update"
                  ? "Update Saved Catalog"
                  : "Save Catalog to History"}
              </h3>
              <p className="text-[11px] text-slate-400">
                Name this catalog snapshot so you can reopen, edit, or print it anytime.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={isSaving}
            onClick={onClose}
            className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-[#3A3B3C] transition-colors cursor-pointer disabled:opacity-40"
            title="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Update vs Save as New toggle when editing an existing catalog */}
        {editingCatalog && (
          <div className="grid grid-cols-2 gap-1 p-0.5 bg-[#18191A] rounded-lg border border-[#353638]">
            <button
              type="button"
              onClick={() => setSaveMode("update")}
              className={`py-1.5 rounded text-[11px] font-bold transition-colors cursor-pointer ${
                saveMode === "update"
                  ? "bg-[#C7F33C] text-black"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              Update Existing
            </button>
            <button
              type="button"
              onClick={() => setSaveMode("create")}
              className={`py-1.5 rounded text-[11px] font-bold transition-colors cursor-pointer ${
                saveMode === "create"
                  ? "bg-[#C7F33C] text-black"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              Save as New Copy
            </button>
          </div>
        )}

        {/* Catalog Name Input */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSubmit(false);
          }}
          className="space-y-3"
        >
          <div className="space-y-1.5">
            <label
              htmlFor="catalog-save-name-input"
              className="text-[10.5px] font-bold uppercase tracking-wider text-slate-400 block"
            >
              Catalog Name
            </label>
            <input
              ref={inputRef}
              id="catalog-save-name-input"
              type="text"
              maxLength={160}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Middle East Export Catalog - USD"
              className="w-full px-3 py-2 rounded-xl bg-[#3A3B3C] border border-[#4E4F50] text-xs font-medium text-slate-100 placeholder-slate-500 outline-none focus:border-[#C7F33C]"
            />
          </div>

          {/* Snapshot Summary & Timestamp */}
          <div className="px-3 py-2 rounded-xl bg-[#1C1D1E] border border-[#353638] space-y-1.5 text-[11px]">
            <div className="flex items-center justify-between gap-2 text-slate-300 tabular-nums">
              <span className="inline-flex items-center gap-1.5 text-slate-400">
                <Clock className="w-3.5 h-3.5 text-[#C7F33C]" />
                <span>Saved Date &amp; Time</span>
              </span>
              <span className="font-semibold text-slate-100">
                {formatCatalogHistoryDateTime(openedIso)}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2 text-[10.5px] text-slate-400 tabular-nums">
              <span>Snapshot Details</span>
              <span>
                {itemCount} {itemCount === 1 ? "item" : "items"} · {currency}
                {currency === "USD" ? ` (FX ${exchangeRate})` : ""} ·{" "}
                {layoutMode === "grid" ? "Grid" : "List"}
              </span>
            </div>
          </div>

          {error && (
            <div className="flex items-start gap-1.5 px-3 py-2 rounded-xl bg-red-900/30 border border-red-900/50 text-[11px] text-red-300 leading-snug">
              <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {/* Actions */}
          <div className="flex items-center justify-end gap-2 flex-wrap pt-1">
            <button
              type="button"
              disabled={isSaving}
              onClick={onClose}
              className="px-3 py-2 rounded-xl bg-[#3A3B3C] hover:bg-[#4E4F50] border border-[#4E4F50] text-xs font-semibold text-slate-200 cursor-pointer transition-colors disabled:opacity-45"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!canSubmit}
              onClick={() => handleSubmit(true)}
              className="px-3 py-2 rounded-xl bg-[#3A3B3C] hover:bg-[#4E4F50] border border-[#4E4F50] disabled:opacity-45 disabled:cursor-not-allowed text-xs font-semibold text-slate-100 inline-flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <Printer className="w-3.5 h-3.5 text-[#C7F33C]" />
              <span>Save &amp; Print</span>
            </button>
            <button
              type="submit"
              disabled={!canSubmit}
              className="px-4 py-2 rounded-xl bg-[#C7F33C] hover:bg-[#b0d635] disabled:opacity-45 disabled:cursor-not-allowed text-black text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              {isSaving ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Save className="w-3.5 h-3.5" />
              )}
              <span>
                {isSaving
                  ? "Saving..."
                  : editingCatalog && saveMode === "update"
                  ? "Update Catalog"
                  : "Save Catalog"}
              </span>
            </button>
          </div>
        </form>
      </div>
    </ModalShell>
  );
}
