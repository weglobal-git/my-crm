"use client";

import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Brain, Sparkles, X } from "lucide-react";
import {
  AiCatalogProductSummary,
  AiQuickQuoteAppliedItem,
} from "@/lib/quotation/quotation-ai-parser";
import { QuotationAiQuickQuoteWorkspace } from "./QuotationAiQuickQuoteWorkspace";

interface QuotationAiQuickQuoteModalProps {
  isOpen: boolean;
  companyId: string | null;
  companyName: string | null;
  onApplyItems: (
    items: AiQuickQuoteAppliedItem[],
    catalogProducts: AiCatalogProductSummary[]
  ) => void;
  onClose: () => void;
}

export function QuotationAiQuickQuoteModal({
  isOpen,
  companyId,
  companyName,
  onApplyItems,
  onClose,
}: QuotationAiQuickQuoteModalProps) {
  const [activeTab, setActiveTab] = useState<"parse" | "memory">("parse");
  const [memoryCount, setMemoryCount] = useState(0);
  const pointerDownOnBackdropRef = useRef(false);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [isOpen, onClose]);

  if (!isOpen || typeof document === "undefined") return null;

  return createPortal(
    <div
      className="print-hidden fixed inset-0 z-[450] bg-black/75 flex items-center justify-center p-4"
      onMouseDown={(e) => {
        pointerDownOnBackdropRef.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (pointerDownOnBackdropRef.current && e.target === e.currentTarget) {
          onClose();
        }
        pointerDownOnBackdropRef.current = false;
      }}
    >
      <div
        className="w-full max-w-4xl h-[84vh] max-h-[760px] bg-[#202123] border border-[#3E4042] rounded-2xl overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Modal Header */}
        <div className="px-4 py-3 bg-[#1B1C1E] border-b border-[#343537] flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-8 h-8 rounded-xl bg-[#242D16] border border-[#688523] flex items-center justify-center text-[#C7F33C] shrink-0">
              <Sparkles className="w-4 h-4" />
            </span>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-slate-100 leading-tight">
                AI Quick Quote
              </h3>
              <p className="text-[11px] text-slate-400 leading-tight mt-0.5 truncate">
                Paste shorthand order text — AI learns every confirmation into team memory.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1 p-0.5 rounded-xl bg-[#161718] border border-[#343537]">
              <button
                type="button"
                onClick={() => setActiveTab("parse")}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer ${
                  activeTab === "parse"
                    ? "bg-[#C7F33C] text-black font-bold"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                Parse Order
              </button>
              <button
                type="button"
                onClick={() => setActiveTab("memory")}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer ${
                  activeTab === "memory"
                    ? "bg-[#C7F33C] text-black font-bold"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                <Brain className="w-3 h-3" />
                <span>AI Memory</span>
                {memoryCount > 0 && (
                  <span className="text-[10px] opacity-80 tabular-nums">
                    ({memoryCount})
                  </span>
                )}
              </button>
            </div>

            <button
              type="button"
              onClick={onClose}
              className="w-7 h-7 rounded-full bg-[#2A2B2D] hover:bg-[#3A3B3C] border border-[#3E4042] text-slate-300 hover:text-white flex items-center justify-center transition-colors cursor-pointer shrink-0"
              aria-label="Close AI Quick Quote"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <QuotationAiQuickQuoteWorkspace
          activeView={activeTab}
          companyId={companyId}
          companyName={companyName}
          onApplyItems={(items, catalog) => {
            onApplyItems(items, catalog);
            onClose();
          }}
          onCancel={onClose}
          onMemoryCountChange={setMemoryCount}
        />
      </div>
    </div>,
    document.body
  );
}
