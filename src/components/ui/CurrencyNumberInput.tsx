"use client";

import React, { useLayoutEffect, useRef, useState } from "react";
import {
  computeFormattedCaretIndex,
  countMeaningfulMoneyChars,
  formatMoneyInputDisplay,
  normalizeMoneyInputOnBlur,
  parseMoneyInput,
  sanitizeMoneyInput,
} from "@/lib/format-currency-input";

export interface CurrencyNumberInputProps
  extends Omit<
    React.InputHTMLAttributes<HTMLInputElement>,
    "type" | "value" | "defaultValue" | "onChange" | "inputMode"
  > {
  value: string | number | null | undefined;
  onValueChange: (rawValue: string, numericValue: number | null) => void;
  allowDecimal?: boolean;
}

export function CurrencyNumberInput({
  value,
  onValueChange,
  allowDecimal = true,
  onBlur,
  onFocus,
  onKeyDown,
  ...rest
}: CurrencyNumberInputProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const pendingCaretRef = useRef<number | null>(null);
  const [isFocused, setIsFocused] = useState(false);
  const [localRaw, setLocalRaw] = useState<string | null>(null);

  const propSanitized =
    value === null || value === undefined || value === ""
      ? ""
      : sanitizeMoneyInput(String(value), allowDecimal);

  // Preserve in-progress decimal typing (e.g. "885000.", "885000.0", or "0.") even when
  // the parent stores a numeric value, while immediately syncing external value changes.
  const propNumeric = parseMoneyInput(propSanitized);
  const localNumeric = localRaw !== null ? parseMoneyInput(localRaw) : null;
  const activeRaw =
    isFocused &&
    localRaw !== null &&
    (localRaw === propSanitized ||
      localNumeric === propNumeric ||
      (propSanitized === "" && localRaw !== "" && (localNumeric === 0 || localNumeric === null)))
      ? localRaw
      : propSanitized;

  const displayValue = formatMoneyInputDisplay(activeRaw, allowDecimal);

  useLayoutEffect(() => {
    const caret = pendingCaretRef.current;
    const el = inputRef.current;
    if (caret !== null && el && document.activeElement === el) {
      pendingCaretRef.current = null;
      try {
        el.setSelectionRange(caret, caret);
      } catch {
        // Ignore selection errors on unsupported environments
      }
    }
  });

  const applyRawChange = (nextRaw: string, meaningfulBeforeCaret: number) => {
    const sanitized = sanitizeMoneyInput(nextRaw, allowDecimal);
    const nextFormatted = formatMoneyInputDisplay(sanitized, allowDecimal);
    pendingCaretRef.current = computeFormattedCaretIndex(
      nextFormatted,
      meaningfulBeforeCaret,
      allowDecimal,
    );
    setLocalRaw(sanitized);
    onValueChange(sanitized, parseMoneyInput(sanitized));
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const rawInput = e.target.value;
    const caretPos = e.target.selectionStart ?? rawInput.length;
    const meaningfulBefore = countMeaningfulMoneyChars(
      rawInput,
      caretPos,
      allowDecimal,
    );
    applyRawChange(rawInput, meaningfulBefore);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    onKeyDown?.(e);
    if (e.defaultPrevented) return;

    const el = e.currentTarget;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    if (start === null || end === null || start !== end) return;

    if (e.key === "Backspace" && start > 0 && displayValue[start - 1] === ",") {
      e.preventDefault();
      const targetIndex = start - 2;
      if (targetIndex < 0) return;
      const nextDisplay =
        displayValue.slice(0, targetIndex) + displayValue.slice(start);
      const meaningfulBefore = countMeaningfulMoneyChars(
        displayValue,
        targetIndex,
        allowDecimal,
      );
      applyRawChange(nextDisplay, meaningfulBefore);
    } else if (
      e.key === "Delete" &&
      start < displayValue.length &&
      displayValue[start] === ","
    ) {
      e.preventDefault();
      const nextDisplay =
        displayValue.slice(0, start) + displayValue.slice(start + 2);
      const meaningfulBefore = countMeaningfulMoneyChars(
        displayValue,
        start,
        allowDecimal,
      );
      applyRawChange(nextDisplay, meaningfulBefore);
    }
  };

  const handleFocus = (e: React.FocusEvent<HTMLInputElement>) => {
    setIsFocused(true);
    setLocalRaw(propSanitized);
    onFocus?.(e);
  };

  const handleBlur = (e: React.FocusEvent<HTMLInputElement>) => {
    setIsFocused(false);
    const normalized = normalizeMoneyInputOnBlur(activeRaw, allowDecimal);
    setLocalRaw(null);
    if (normalized !== activeRaw) {
      onValueChange(normalized, parseMoneyInput(normalized));
    }
    onBlur?.(e);
  };

  return (
    <input
      {...rest}
      ref={inputRef}
      type="text"
      inputMode={allowDecimal ? "decimal" : "numeric"}
      autoComplete="off"
      value={displayValue}
      onChange={handleChange}
      onKeyDown={handleKeyDown}
      onFocus={handleFocus}
      onBlur={handleBlur}
    />
  );
}
