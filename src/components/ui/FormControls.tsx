"use client";

import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown } from "lucide-react";

/** Standard CRM flat dark input class (unified #2C2E30 surface · zero shadows) */
export const FLAT_INPUT_CLASS =
  "w-full bg-[#2C2E30] border border-[#3A3B3C]/80 rounded-lg px-2.5 py-1.5 text-slate-100 text-[13px] placeholder:text-slate-500 focus:outline-none focus:border-[#C7F33C] transition-colors disabled:opacity-50 disabled:cursor-not-allowed";

/** Standard CRM flat dark multi-line textarea class */
export const FLAT_TEXTAREA_CLASS =
  "w-full bg-[#2C2E30] border border-[#3A3B3C]/80 rounded-lg px-2.5 py-1.5 text-slate-100 text-[13px] placeholder:text-slate-500 focus:outline-none focus:border-[#C7F33C] transition-colors leading-relaxed resize-y disabled:opacity-50 disabled:cursor-not-allowed";

export interface RoundCheckboxProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label?: string;
  title?: string;
  disabled?: boolean;
  size?: "sm" | "md";
}

/**
 * Standard CRM round checkbox (matches NotesTab circular lime check button).
 */
export function RoundCheckbox({
  checked,
  onChange,
  label,
  title,
  disabled = false,
  size = "md",
}: RoundCheckboxProps) {
  const boxSize = size === "sm" ? "w-4 h-4" : "w-5 h-5";
  const iconSize = size === "sm" ? "w-2.5 h-2.5" : "w-3 h-3";

  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      disabled={disabled}
      title={title || label}
      onClick={(e) => {
        e.stopPropagation();
        if (!disabled) onChange(!checked);
      }}
      className={`inline-flex items-center gap-2 select-none transition-colors ${
        disabled ? "opacity-50 cursor-not-allowed" : "cursor-pointer"
      }`}
    >
      <span
        className={`${boxSize} rounded-full border-2 flex items-center justify-center shrink-0 transition-all ${
          checked
            ? "bg-[#C7F33C] border-[#C7F33C] text-black hover:bg-[#b8e332]"
            : "border-slate-400 hover:border-[#C7F33C] hover:bg-[#C7F33C]/10"
        }`}
      >
        {checked && <Check className={`${iconSize} stroke-[3]`} />}
      </span>
      {label && <span className="text-xs text-slate-200">{label}</span>}
    </button>
  );
}

export interface FlatSelectOption {
  value: string;
  label: string;
}

export interface FlatSelectProps {
  value: string;
  options: FlatSelectOption[];
  onChange: (value: string) => void;
  placeholder?: string;
  ariaLabel?: string;
  disabled?: boolean;
  compact?: boolean;
  className?: string;
}

/**
 * Standard CRM custom dropdown selector (matches CustomerTab Currency menu).
 * Renders its options menu via Portal to avoid clipping inside scrollable drawers.
 */
export function FlatSelect({
  value,
  options,
  onChange,
  placeholder = "Select...",
  ariaLabel,
  disabled = false,
  compact = false,
  className = "",
}: FlatSelectProps) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState({ left: 0, top: 0, width: 180 });
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const rect = triggerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const estimatedHeight = Math.min(options.length * 36 + 16, 260);
      const spaceBelow = window.innerHeight - rect.bottom;
      const top =
        spaceBelow >= estimatedHeight + 8
          ? rect.bottom + 6
          : Math.max(12, rect.top - estimatedHeight - 6);
      const width = Math.max(rect.width, 150);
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
  }, [open, options.length]);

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
            className="fixed z-[425] max-h-[260px] overflow-y-auto custom-scrollbar bg-[#252728] border border-[#4E4F50] rounded-xl p-1.5"
          >
            {options.map((opt) => {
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
                  <span className="truncate">{opt.label}</span>
                  {isSelected && (
                    <Check className="w-3.5 h-3.5 text-[#C7F33C] shrink-0" />
                  )}
                </button>
              );
            })}
          </div>,
          document.body
        )
      : null;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
        className={`w-full bg-[#2C2E30] border rounded-lg text-slate-100 text-[13px] transition-colors flex items-center justify-between gap-2 ${
          compact ? "px-2.5 py-1.5" : "px-2.5 py-1.5"
        } ${
          open
            ? "border-[#C7F33C]"
            : "border-[#3A3B3C]/80 hover:border-[#4E4F50]"
        } ${
          disabled ? "opacity-50 cursor-not-allowed" : "cursor-pointer"
        } ${className}`}
      >
        <span
          className={`truncate ${
            selectedOption ? "text-slate-100" : "text-slate-500"
          }`}
        >
          {selectedOption ? selectedOption.label : placeholder}
        </span>
        <ChevronDown
          className={`w-3.5 h-3.5 text-slate-400 shrink-0 transition-transform duration-150 ${
            open ? "rotate-180 text-[#C7F33C]" : ""
          }`}
        />
      </button>
      {menu}
    </>
  );
}
