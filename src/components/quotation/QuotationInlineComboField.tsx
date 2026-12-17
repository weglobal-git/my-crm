"use client";

import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, Loader2, Plus, Star, Trash2, X } from "lucide-react";

export interface InlineComboOption {
  id: string;
  value: string;
  label: string;
  sublabel?: string;
  badge?: string;
  isDefault?: boolean;
}

interface QuotationInlineComboFieldProps {
  value: string;
  editable: boolean;
  onChange?: (val: string) => void;
  onSelectOption?: (option: InlineComboOption) => void;
  options?: InlineComboOption[];
  placeholder?: string;
  ariaLabel?: string;
  title?: string;
  textClassName?: string;
  minMenuWidth?: number;
  allowClear?: boolean;
  allowCreate?: boolean;
  createLabelPrefix?: string;
  emptyText?: string;
  headerLabel?: string;
  onCreateOption?: (value: string) => Promise<void> | void;
  onSetDefaultOption?: (optionId: string) => Promise<void> | void;
  onDeleteOption?: (optionId: string) => Promise<void> | void;
  openOnFocusWhenEmpty?: boolean;
}

const inlineFieldClass =
  "bg-transparent border-0 outline-none rounded px-1 -mx-1 hover:bg-[#00C4B4]/10 focus:bg-[#00C4B4]/12 focus:ring-1 focus:ring-[#008C7F]/40 transition-colors";

/**
 * Hybrid inline input + flat dark portal popover for formal quotation fields
 * (Email, Phone, Address, Shipping Mark).
 * - Screen: direct typing for 0-friction edits + 1-click pick from Account-scoped options
 * - Print: pure crisp semantic text with zero UI chrome or placeholders
 * - Zero Tailwind shadows, zero native selects.
 */
export function QuotationInlineComboField({
  value,
  editable,
  onChange,
  onSelectOption,
  options = [],
  placeholder,
  ariaLabel,
  title,
  textClassName = "text-[9.5px] leading-[1.35] text-[#111827] print:text-black placeholder:text-slate-400",
  minMenuWidth = 240,
  allowClear = false,
  allowCreate = false,
  createLabelPrefix = "Save to Account",
  emptyText = "No saved options for this account",
  headerLabel,
  onCreateOption,
  onSetDefaultOption,
  onDeleteOption,
  openOnFocusWhenEmpty = false,
}: QuotationInlineComboFieldProps) {
  const [open, setOpen] = useState(false);
  const [busyActionId, setBusyActionId] = useState<string | null>(null);
  const [pos, setPos] = useState({ left: 0, top: 0, width: minMenuWidth });
  const containerRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const hasDropdown = options.length > 0 || allowCreate;

  const trimmedValue = (value || "").trim();
  const hasExactMatch = useMemo(
    () =>
      Boolean(
        trimmedValue &&
          options.some(
            (opt) => opt.value.trim().toLowerCase() === trimmedValue.toLowerCase()
          )
      ),
    [options, trimmedValue]
  );

  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const rect = containerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const estimatedHeight = Math.min(
        (headerLabel ? 30 : 0) +
          Math.max(options.length, 1) * 42 +
          (allowCreate && trimmedValue && !hasExactMatch ? 44 : 0) +
          16,
        290
      );
      const spaceBelow = window.innerHeight - rect.bottom;
      const top =
        spaceBelow >= estimatedHeight + 8
          ? rect.bottom + 5
          : Math.max(12, rect.top - estimatedHeight - 5);
      const width = Math.max(rect.width, minMenuWidth);
      const left = Math.min(
        Math.max(12, rect.left),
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
  }, [open, options.length, minMenuWidth, headerLabel, allowCreate, trimmedValue, hasExactMatch]);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (
        !containerRef.current?.contains(target) &&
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

  if (!editable || !onChange) {
    return <span className={`${textClassName} break-words`}>{value}</span>;
  }

  const handleSelect = (opt: InlineComboOption) => {
    if (onSelectOption) {
      onSelectOption(opt);
    } else {
      onChange(opt.value);
    }
    setOpen(false);
  };

  const handleCreate = async () => {
    if (!trimmedValue || !onCreateOption || busyActionId) return;
    setBusyActionId("__create__");
    try {
      await onCreateOption(trimmedValue);
      setOpen(false);
    } finally {
      setBusyActionId(null);
    }
  };

  const handleSetDefault = async (e: React.MouseEvent, optId: string) => {
    e.stopPropagation();
    if (!onSetDefaultOption || busyActionId) return;
    setBusyActionId(`def:${optId}`);
    try {
      await onSetDefaultOption(optId);
    } finally {
      setBusyActionId(null);
    }
  };

  const handleDelete = async (e: React.MouseEvent, optId: string) => {
    e.stopPropagation();
    if (!onDeleteOption || busyActionId) return;
    setBusyActionId(`del:${optId}`);
    try {
      await onDeleteOption(optId);
    } finally {
      setBusyActionId(null);
    }
  };

  const menu =
    open && hasDropdown && typeof document !== "undefined"
      ? createPortal(
          <div
            ref={menuRef}
            role="listbox"
            style={{ left: pos.left, top: pos.top, width: pos.width }}
            className="print-hidden fixed z-[430] bg-[#252728] border border-[#4E4F50] rounded-xl overflow-hidden flex flex-col"
          >
            {headerLabel && (
              <div className="px-3 py-1.5 border-b border-[#3A3B3C] text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                {headerLabel}
              </div>
            )}

            <div className="max-h-[240px] overflow-y-auto custom-scrollbar p-1.5 space-y-0.5">
              {allowCreate && onCreateOption && trimmedValue && !hasExactMatch && (
                <button
                  type="button"
                  disabled={Boolean(busyActionId)}
                  onClick={() => void handleCreate()}
                  className="w-full flex items-center justify-between gap-2 px-2.5 py-2 text-xs font-semibold rounded-lg bg-[#C7F33C]/12 border border-[#C7F33C]/30 text-[#C7F33C] hover:bg-[#C7F33C]/20 transition-colors text-left cursor-pointer mb-1 disabled:opacity-50"
                >
                  <span className="inline-flex items-center gap-1.5 min-w-0">
                    {busyActionId === "__create__" ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                    ) : (
                      <Plus className="w-3.5 h-3.5 shrink-0" />
                    )}
                    <span className="truncate">
                      {createLabelPrefix}: &ldquo;{trimmedValue}&rdquo;
                    </span>
                  </span>
                </button>
              )}

              {options.length === 0 ? (
                <div className="px-3 py-3 text-center text-[11px] text-slate-400">
                  {emptyText}
                </div>
              ) : (
                options.map((opt) => {
                  const isSelected =
                    trimmedValue.length > 0 &&
                    opt.value.trim().toLowerCase() === trimmedValue.toLowerCase();
                  const isBusyDef = busyActionId === `def:${opt.id}`;
                  const isBusyDel = busyActionId === `del:${opt.id}`;

                  return (
                    <div
                      key={opt.id}
                      className={`group/opt w-full flex items-center justify-between gap-1.5 px-2.5 py-1.5 rounded-lg transition-colors ${
                        isSelected
                          ? "bg-[#3A3B3C] text-[#C7F33C]"
                          : "text-slate-200 hover:bg-[#3A3B3C] hover:text-white"
                      }`}
                    >
                      <button
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        onClick={() => handleSelect(opt)}
                        className="min-w-0 flex-1 text-left cursor-pointer py-0.5"
                      >
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="text-xs font-medium truncate">
                            {opt.label}
                          </span>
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
                      </button>

                      <div className="flex items-center gap-0.5 shrink-0">
                        {onSetDefaultOption && !opt.isDefault && (
                          <button
                            type="button"
                            disabled={Boolean(busyActionId)}
                            onClick={(e) => void handleSetDefault(e, opt.id)}
                            title="Set as default for this account"
                            className="p-1 rounded text-slate-400 hover:text-[#C7F33C] hover:bg-[#4E4F50] opacity-70 group-hover/opt:opacity-100 transition-colors cursor-pointer"
                          >
                            {isBusyDef ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <Star className="w-3 h-3" />
                            )}
                          </button>
                        )}
                        {onDeleteOption && (
                          <button
                            type="button"
                            disabled={Boolean(busyActionId)}
                            onClick={(e) => void handleDelete(e, opt.id)}
                            title="Delete saved item"
                            className="p-1 rounded text-slate-400 hover:text-rose-400 hover:bg-[#4E4F50] opacity-70 group-hover/opt:opacity-100 transition-colors cursor-pointer"
                          >
                            {isBusyDel ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <Trash2 className="w-3 h-3" />
                            )}
                          </button>
                        )}
                        {isSelected && (
                          <Check className="w-3.5 h-3.5 text-[#C7F33C] shrink-0 ml-0.5" />
                        )}
                      </div>
                    </div>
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
      <div
        ref={containerRef}
        className="print-hidden flex items-center gap-0.5 flex-1 min-w-0 group/combo"
      >
        <input
          type="text"
          aria-label={ariaLabel}
          title={title}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onFocus={() => {
            if (openOnFocusWhenEmpty && hasDropdown && !trimmedValue) {
              setOpen(true);
            }
          }}
          placeholder={placeholder}
          className={`${inlineFieldClass} ${textClassName} flex-1 min-w-0`}
        />
        {allowClear && trimmedValue && (
          <button
            type="button"
            onClick={() => onChange("")}
            title="Clear field"
            aria-label={`Clear ${ariaLabel || "field"}`}
            className="p-0.5 rounded text-slate-400 hover:text-slate-700 hover:bg-slate-100 opacity-0 group-hover/combo:opacity-100 focus:opacity-100 transition-opacity cursor-pointer shrink-0"
          >
            <X className="w-2.5 h-2.5" />
          </button>
        )}
        {hasDropdown && (
          <button
            type="button"
            onClick={() => setOpen((prev) => !prev)}
            aria-label={ariaLabel ? `Choose ${ariaLabel}` : "Show saved options"}
            aria-haspopup="listbox"
            aria-expanded={open}
            title={
              options.length > 0
                ? `${options.length} saved ${options.length === 1 ? "option" : "options"} in this account`
                : "Saved options"
            }
            className="inline-flex items-center gap-0.5 px-1 py-0.5 rounded text-slate-400 hover:text-[#00756B] hover:bg-[#00C4B4]/12 transition-colors cursor-pointer shrink-0"
          >
            {options.length > 1 && (
              <span className="text-[7.5px] font-bold text-[#00756B] bg-[#E6F9F7] rounded-full px-1 leading-[13px] tabular-nums">
                {options.length}
              </span>
            )}
            <ChevronDown
              className={`w-2.5 h-2.5 transition-transform duration-150 ${
                open ? "rotate-180 text-[#00756B]" : ""
              }`}
            />
          </button>
        )}
      </div>
      <span className={`hidden print:inline ${textClassName} break-words`}>
        {value}
      </span>
      {menu}
    </>
  );
}
