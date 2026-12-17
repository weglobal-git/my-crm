/**
 * Pure formatting, sanitization, parsing, and caret-preservation helpers
 * for monetary / currency numeric text inputs with thousands commas.
 */

export function sanitizeMoneyInput(raw: string, allowDecimal = true): string {
  if (!raw) return "";

  const cleaned = allowDecimal
    ? raw.replace(/[^0-9.]/g, "")
    : raw.replace(/[^0-9]/g, "");

  if (!cleaned) return "";

  if (!allowDecimal) {
    return cleaned.replace(/^0+(?=\d)/, "");
  }

  const firstDotIndex = cleaned.indexOf(".");
  if (firstDotIndex === -1) {
    return cleaned.replace(/^0+(?=\d)/, "");
  }

  const intPartRaw = cleaned.slice(0, firstDotIndex);
  const decPart = cleaned.slice(firstDotIndex + 1).replace(/\./g, "");
  const intPart = intPartRaw.replace(/^0+(?=\d)/, "");
  return `${intPart}.${decPart}`;
}

export function normalizeMoneyInputOnBlur(raw: string, allowDecimal = true): string {
  const sanitized = sanitizeMoneyInput(raw, allowDecimal);
  if (!sanitized || sanitized === ".") return "";
  if (!allowDecimal) return sanitized;

  if (sanitized.startsWith(".")) {
    return `0${sanitized}`;
  }
  if (sanitized.endsWith(".")) {
    return sanitized.slice(0, -1);
  }
  return sanitized;
}

export function formatMoneyInputDisplay(
  raw: string | number | null | undefined,
  allowDecimal = true,
): string {
  if (raw === null || raw === undefined || raw === "") return "";
  const str = typeof raw === "number" ? (Number.isFinite(raw) ? String(raw) : "") : raw;
  const sanitized = sanitizeMoneyInput(str, allowDecimal);
  if (!sanitized) return "";

  const dotIndex = sanitized.indexOf(".");
  const intPart = dotIndex === -1 ? sanitized : sanitized.slice(0, dotIndex);
  const decPart = dotIndex === -1 ? null : sanitized.slice(dotIndex + 1);
  const formattedInt = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ",");

  return decPart === null ? formattedInt : `${formattedInt}.${decPart}`;
}

export function parseMoneyInput(
  raw: string | number | null | undefined,
): number | null {
  if (raw === null || raw === undefined || raw === "") return null;
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : null;
  const sanitized = sanitizeMoneyInput(raw, true);
  if (!sanitized || sanitized === ".") return null;
  const parsed = Number(sanitized);
  return Number.isFinite(parsed) ? parsed : null;
}

export function countMeaningfulMoneyChars(
  text: string,
  endIndex: number,
  allowDecimal = true,
): number {
  const limit = Math.max(0, Math.min(endIndex, text.length));
  let count = 0;
  for (let i = 0; i < limit; i++) {
    const ch = text[i];
    if ((ch >= "0" && ch <= "9") || (allowDecimal && ch === ".")) {
      count += 1;
    }
  }
  return count;
}

export function computeFormattedCaretIndex(
  formatted: string,
  meaningfulCharsBeforeCaret: number,
  allowDecimal = true,
): number {
  if (meaningfulCharsBeforeCaret <= 0) return 0;
  let seen = 0;
  for (let i = 0; i < formatted.length; i++) {
    const ch = formatted[i];
    if ((ch >= "0" && ch <= "9") || (allowDecimal && ch === ".")) {
      seen += 1;
      if (seen === meaningfulCharsBeforeCaret) {
        return i + 1;
      }
    }
  }
  return formatted.length;
}
