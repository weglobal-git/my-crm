import test from "node:test";
import assert from "node:assert/strict";
import {
  computeFormattedCaretIndex,
  countMeaningfulMoneyChars,
  formatMoneyInputDisplay,
  normalizeMoneyInputOnBlur,
  parseMoneyInput,
  sanitizeMoneyInput,
} from "./format-currency-input";

test("formatMoneyInputDisplay formats integers, decimals, and pasted currency strings with commas", () => {
  assert.equal(formatMoneyInputDisplay(885000), "885,000");
  assert.equal(formatMoneyInputDisplay("885000"), "885,000");
  assert.equal(formatMoneyInputDisplay("885000.50"), "885,000.50");
  assert.equal(formatMoneyInputDisplay("885000."), "885,000.");
  assert.equal(formatMoneyInputDisplay("1234567890.12"), "1,234,567,890.12");
  assert.equal(formatMoneyInputDisplay("฿1,250,000.75"), "1,250,000.75");
  assert.equal(formatMoneyInputDisplay("0"), "0");
  assert.equal(formatMoneyInputDisplay("0.05"), "0.05");
  assert.equal(formatMoneyInputDisplay(""), "");
  assert.equal(formatMoneyInputDisplay(null), "");
  assert.equal(formatMoneyInputDisplay(undefined), "");
});

test("sanitizeMoneyInput strips invalid characters, keeps single decimal, and trims redundant leading zeros", () => {
  assert.equal(sanitizeMoneyInput("885,000"), "885000");
  assert.equal(sanitizeMoneyInput("0885"), "885");
  assert.equal(sanitizeMoneyInput("00"), "0");
  assert.equal(sanitizeMoneyInput("0.50"), "0.50");
  assert.equal(sanitizeMoneyInput("12.34.56"), "12.3456");
  assert.equal(sanitizeMoneyInput("12,345.67", false), "1234567");
  assert.equal(sanitizeMoneyInput("abc"), "");
});

test("normalizeMoneyInputOnBlur cleans trailing or leading dots", () => {
  assert.equal(normalizeMoneyInputOnBlur("885000."), "885000");
  assert.equal(normalizeMoneyInputOnBlur(".5"), "0.5");
  assert.equal(normalizeMoneyInputOnBlur("."), "");
  assert.equal(normalizeMoneyInputOnBlur("885,000.25"), "885000.25");
});

test("parseMoneyInput handles comma-formatted strings, numbers, and empty values", () => {
  assert.equal(parseMoneyInput("885,000"), 885000);
  assert.equal(parseMoneyInput("885,000.50"), 885000.5);
  assert.equal(parseMoneyInput(885000), 885000);
  assert.equal(parseMoneyInput(""), null);
  assert.equal(parseMoneyInput("."), null);
  assert.equal(parseMoneyInput(null), null);
});

test("caret preservation tracks exact digit offset across inserted commas", () => {
  // User had "885,000", cursor between 8 and 5 -> typed "2" -> browser produces "8825,000" with caret at 3
  const meaningful = countMeaningfulMoneyChars("8825,000", 3);
  assert.equal(meaningful, 3);
  const formatted = formatMoneyInputDisplay("8825,000");
  assert.equal(formatted, "8,825,000");
  const nextCaret = computeFormattedCaretIndex(formatted, meaningful);
  // "8,82|5,000" -> index 4
  assert.equal(nextCaret, 4);
  assert.equal(formatted.slice(0, nextCaret), "8,82");
});
