"use client";

import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, Search, X } from "lucide-react";
import { filterAndRankBySmartSearch } from "@/lib/smart-search";

export interface DocumentSelectOption {
  value: string;
  label: string;
  sublabel?: string;
  badge?: string;
  searchKeywords?: string[];
}

interface QuotationDocumentSelectProps {
  value: string;
  options: DocumentSelectOption[];
  onChange: (value: string) => void;
  ariaLabel?: string;
  title?: string;
  triggerClassName?: string;
  chevronClassName?: string;
  showChevron?: boolean;
  align?: "left" | "center" | "right";
  minMenuWidth?: number;
  searchable?: boolean;
  searchPlaceholder?: string;
  emptyText?: string;
  openTriggerTick?: number;
  renderTriggerLabel?: (selected: DocumentSelectOption | undefined) => React.ReactNode;
}

/**
 * Portal-rendered dropdown for inline triggers on the formal white quotation paper.
 * Uses the exact standard CRM FlatSelect menu styling (#252728, #4E4F50 border,
 * #3A3B3C hover/active, #C7F33C accent, zero shadows) so there are zero native OS selects.
 */
export function QuotationDocumentSelect({
  value,
  options,
  onChange,
  ariaLabel,
  title,
  triggerClassName = "",
  chevronClassName = "w-3 h-3 text-[#00756B]",
  showChevron = true,
  align = "left",
  minMenuWidth = 180,
  searchable = false,
  searchPlaceholder = "Search...",
  emptyText = "No matching options",
  openTriggerTick = 0,
  renderTriggerLabel,
}: QuotationDocumentSelectProps) {
  const [open, setOpen] = useState(false);
  const [prevOpenTriggerTick, setPrevOpenTriggerTick] = useState(openTriggerTick);
  if (openTriggerTick !== prevOpenTriggerTick) {
    setPrevOpenTriggerTick(openTriggerTick);
    if (openTriggerTick > 0) {
      setOpen(true);
    }
  }
  const [query, setQuery] = useState("");
  const [pos, setPos] = useState({ left: 0, top: 0, width: minMenuWidth });
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const filteredOptions = useMemo(() => {
    if (!searchable || !query.trim()) return options;
    return filterAndRankBySmartSearch(options, query, (opt) => ({
      primary: [opt.label],
      secondary: [opt.sublabel, ...(opt.searchKeywords || [])],
    }));
  }, [options, query, searchable]);

  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const rect = triggerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const estimatedHeight = Math.min(
        (searchable ? 46 : 0) + options.length * 40 + 16,
        300
      );
      const spaceBelow = window.innerHeight - rect.bottom;
      const top =
        spaceBelow >= estimatedHeight + 8
          ? rect.bottom + 6
          : Math.max(12, rect.top - estimatedHeight - 6);
      const width = Math.max(rect.width, minMenuWidth);
      let desiredLeft = rect.left;
      if (align === "center") {
        desiredLeft = rect.left + rect.width / 2 - width / 2;
      } else if (align === "right") {
        desiredLeft = rect.right - width;
      }
      const left = Math.min(
        Math.max(12, desiredLeft),
        window.innerWidth - width - 12
      );
      setPos({ left, top, width });
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open, options.length, align, minMenuWidth, searchable]);

  useEffect(() => {
    if (!open) {
      setQuery("");
      return;
    }
    if (searchable) {
      const timer = setTimeout(() => searchInputRef.current?.focus(), 20);
      return () => clearTimeout(timer);
    }
  }, [open, searchable]);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (
        !triggerRef.current?.contains(target) &&
        !menuRef.current?.contains(target)
      ) {
        setOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKey);
    };
  }, [open]);

  const selectedOption = options.find((opt) => opt.value === value);

  const menu =
    open && typeof document !== "undefined"
      ? createPortal(
          <div
            ref={menuRef}
            role="listbox"
            style={{ left: pos.left, top: pos.top, width: pos.width }}
            className="print-hidden fixed z-[430] bg-[#252728] border border-[#4E4F50] rounded-xl overflow-hidden flex flex-col"
          >
            {searchable && (
              <div className="p-2 border-b border-[#3A3B3C]">
                <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#18191A] border border-[#3E4042] focus-within:border-[#C7F33C]">
                  <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <input
                    ref={searchInputRef}
                    type="text"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder={searchPlaceholder}
                    className="w-full bg-transparent border-0 outline-none text-xs text-slate-100 placeholder:text-slate-500"
                  />
                  {query && (
                    <button
                      type="button"
                      onClick={() => setQuery("")}
                      className="text-slate-400 hover:text-white cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>
              </div>
            )}

            <div className="max-h-[250px] overflow-y-auto custom-scrollbar p-1.5 space-y-0.5">
              {filteredOptions.length === 0 ? (
                <div className="px-3 py-4 text-center text-xs text-slate-400">
                  {emptyText}
                </div>
              ) : (
                filteredOptions.map((opt) => {
                  const isSelected = opt.value === value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      onClick={() => {
                        onChange(opt.value);
                        setOpen(false);
                      }}
                      className={`w-full flex items-center justify-between gap-2 px-3 py-2 text-xs font-medium rounded-lg transition-colors text-left cursor-pointer ${
                        isSelected
                          ? "bg-[#3A3B3C] text-[#C7F33C]"
                          : "text-slate-200 hover:bg-[#3A3B3C] hover:text-white"
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="truncate">{opt.label}</span>
                          {opt.badge && (
                            <span className="text-[9.5px] font-semibold px-1.5 py-[1px] rounded-full bg-[#C7F33C]/15 border border-[#C7F33C]/30 text-[#C7F33C] shrink-0">
                              {opt.badge}
                            </span>
                          )}
                        </div>
                        {opt.sublabel && (
                          <div className="text-[10px] text-slate-400 truncate mt-0.5">
                            {opt.sublabel}
                          </div>
                        )}
                      </div>
                      {isSelected && (
                        <Check className="w-3.5 h-3.5 text-[#C7F33C] shrink-0" />
                      )}
                    </button>
                  );
                })
              )}
            </div>
          </div>,
          document.body
        )
      : null;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        title={title}
        onClick={() => setOpen((prev) => !prev)}
        className={`print-hidden inline-flex items-center gap-1 outline-none transition-colors cursor-pointer ${triggerClassName}`}
      >
        <span className="truncate">
          {renderTriggerLabel
            ? renderTriggerLabel(selectedOption)
            : selectedOption?.label || ""}
        </span>
        {showChevron && (
          <ChevronDown
            className={`shrink-0 transition-transform duration-150 ${chevronClassName} ${
              open ? "rotate-180" : ""
            }`}
          />
        )}
      </button>
      {menu}
    </>
  );
}
