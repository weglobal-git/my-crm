"use client";

import React from "react";
import { BookOpen, Brain, FileText } from "lucide-react";

interface QuotationQuickToolsPillProps {
  onOpenCatalog: () => void;
  onOpenQuotation: () => void;
  onOpenAliases?: () => void;
  selectedCount?: number;
  className?: string;
}

/**
 * Unified segmented long-pill toolbar group (Catalog | Quotation [| Product Aliases])
 * matching PipelineView's segmented pill standard (#252728, #3A3B3C border,
 * pipe dividers, flat zero-shadow CRM styling).
 */
export function QuotationQuickToolsPill({
  onOpenCatalog,
  onOpenQuotation,
  onOpenAliases,
  selectedCount = 0,
  className = "",
}: QuotationQuickToolsPillProps) {
  const hasSelection = selectedCount > 0;

  return (
    <div
      role="group"
      aria-label="Catalog and Quotation tools"
      className={`relative h-8 px-1 rounded-full flex items-center text-xs font-semibold shrink-0 select-none transition-colors ${
        hasSelection
          ? "bg-[#252728] border border-[#C7F33C]"
          : "bg-[#252728] border border-[#3A3B3C] hover:border-[#4E4F50]"
      } ${className}`}
    >
      <button
        type="button"
        onClick={onOpenCatalog}
        aria-label="Product Catalog"
        title={
          hasSelection
            ? `Product Catalog (${selectedCount} selected)`
            : "Product Catalog"
        }
        className={`h-6 px-2 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
          hasSelection
            ? "text-[#C7F33C] hover:bg-[#3A3B3C]"
            : "text-slate-300 hover:bg-[#3A3B3C] hover:text-white"
        }`}
      >
        <BookOpen className="w-3.5 h-3.5 shrink-0" />
      </button>

      <span className="text-slate-600 font-normal select-none" aria-hidden="true">
        |
      </span>

      <button
        type="button"
        onClick={onOpenQuotation}
        aria-label="Quotation Builder"
        title={
          hasSelection
            ? `Create Quotation (${selectedCount} selected)`
            : "Quotation Builder"
        }
        className={`h-6 px-2 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
          hasSelection
            ? "text-[#C7F33C] hover:bg-[#3A3B3C]"
            : "text-slate-300 hover:bg-[#3A3B3C] hover:text-white"
        }`}
      >
        <FileText className="w-3.5 h-3.5 shrink-0" />
      </button>

      {onOpenAliases && (
        <>
          <span className="text-slate-600 font-normal select-none" aria-hidden="true">
            |
          </span>

          <button
            type="button"
            onClick={onOpenAliases}
            aria-label="AI Product Aliases"
            title="AI Product Aliases (Global & Customer nicknames)"
            className="h-6 px-2 rounded-full flex items-center justify-center text-[#C7F33C] hover:bg-[#242D16] transition-colors cursor-pointer"
          >
            <Brain className="w-3.5 h-3.5 shrink-0" />
          </button>
        </>
      )}

      {hasSelection && (
        <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-[#C7F33C] text-black text-[10px] font-bold flex items-center justify-center tabular-nums pointer-events-none">
          {selectedCount}
        </span>
      )}
    </div>
  );
}
