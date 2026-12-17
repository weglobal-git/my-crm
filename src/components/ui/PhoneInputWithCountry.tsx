"use client";

import { useState, useRef, useEffect, useMemo, useCallback } from "react";
import { Search, ChevronDown, Check, X, ShieldAlert } from "lucide-react";
import { parsePhoneNumberFromString, CountryCode } from "libphonenumber-js/max";
import { COUNTRIES, CountryData, DEFAULT_COUNTRY } from "@/lib/data/countries";
import { filterAndRankBySmartSearch } from "@/lib/smart-search";
import {
  detectInternationalRecovery,
  parseStoredPhoneValue,
  resolveAccountCountryHint,
  resolveSmartPhoneInput,
  resolveSmartPhonePaste,
  splitPastedPhoneSegments,
} from "@/lib/phone-smart-parser";

interface PhoneInputWithCountryProps {
  value?: string;
  onChange: (value: string) => void;
  /** Optional Account country name or ISO code (e.g. "Myanmar", "SA") for smart domestic disambiguation & default flag. */
  defaultCountryQuery?: string | null;
  /** Optional handler invoked when 2+ numbers are pasted (receives all resolved formatted phones in order). */
  onMultiPaste?: (formattedPhones: string[]) => void;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  id?: string;
}

export function PhoneInputWithCountry({
  value = "",
  onChange,
  defaultCountryQuery = null,
  onMultiPaste,
  placeholder = "Phone number",
  disabled = false,
  className = "",
  id,
}: PhoneInputWithCountryProps) {
  const [isDialDropdownOpen, setIsDialDropdownOpen] = useState(false);
  const [openUpward, setOpenUpward] = useState(false);
  const [search, setSearch] = useState("");
  const dropdownRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  // Auto-detect whether dropdown should open upwards or downwards based on available space
  useEffect(() => {
    if (isDialDropdownOpen && dropdownRef.current) {
      const rect = dropdownRef.current.getBoundingClientRect();
      const scrollParent = dropdownRef.current.closest(".overflow-y-auto");
      let effectiveSpaceBelow = window.innerHeight - rect.bottom;
      if (scrollParent) {
        const parentRect = scrollParent.getBoundingClientRect();
        effectiveSpaceBelow = Math.min(effectiveSpaceBelow, parentRect.bottom - rect.bottom);
      }
      if (effectiveSpaceBelow < 290 && rect.top > 220) {
        setOpenUpward(true);
      } else {
        setOpenUpward(false);
      }
    }
  }, [isDialDropdownOpen]);

  const accountCountry = useMemo(
    () => resolveAccountCountryHint(defaultCountryQuery),
    [defaultCountryQuery]
  );
  const fallbackCountry = accountCountry ?? DEFAULT_COUNTRY;

  const parsed = useMemo(
    () => parseStoredPhoneValue(value, fallbackCountry),
    [value, fallbackCountry]
  );
  const [manualCountry, setManualCountry] = useState<CountryData | null>(null);

  const activeCountry =
    value && value.trim().length > 0
      ? parsed.country
      : manualCountry ?? fallbackCountry;

  const filteredCountries = useMemo(() => {
    if (!search.trim()) return COUNTRIES;
    return filterAndRankBySmartSearch(COUNTRIES, search, (c) => ({
      primary: [c.name, c.code],
      secondary: [c.dialCode],
    }));
  }, [search]);

  const closeDialDropdown = useCallback(() => {
    setIsDialDropdownOpen(false);
    setSearch("");
  }, []);

  // Click outside to close dial picker
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        closeDialDropdown();
      }
    };
    if (isDialDropdownOpen) {
      document.addEventListener("mousedown", handleClickOutside);
    }
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, [isDialDropdownOpen, closeDialDropdown]);

  // Focus search on open
  useEffect(() => {
    if (isDialDropdownOpen) {
      const timer = setTimeout(() => {
        searchInputRef.current?.focus();
      }, 50);
      return () => clearTimeout(timer);
    }
  }, [isDialDropdownOpen]);

  const handleCountryChange = (country: CountryData) => {
    setManualCountry(country);
    closeDialDropdown();
    if (!parsed.nationalNumber) {
      onChange("");
      return;
    }

    const nationalDigits = parsed.nationalNumber.replace(/\D/g, "");
    const targetDialDigits = country.dialCode.replace(/\D/g, "");
    // If existing digits already begin with the chosen country's calling code (e.g. fixing "+66 959961611313" -> "+95"),
    // strip the redundant calling code cleanly via libphonenumber.
    if (nationalDigits.startsWith(targetDialDigits)) {
      const candidate = parsePhoneNumberFromString(`+${nationalDigits}`);
      if (
        candidate &&
        candidate.isValid() &&
        (candidate.country === country.code || `+${candidate.countryCallingCode}` === country.dialCode)
      ) {
        const resolved = resolveSmartPhoneInput({
          rawInput: `+${nationalDigits}`,
          currentCountry: country,
          accountCountry: country,
          isPaste: true,
        });
        onChange(resolved.formattedValue);
        return;
      }
    }

    const combined = `${country.dialCode} ${parsed.nationalNumber}`;
    onChange(combined);
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const rawPaste = e.clipboardData?.getData("text") ?? "";
    if (!rawPaste.trim()) return;

    const segments = splitPastedPhoneSegments(rawPaste);
    const pasteDigits = rawPaste.replace(/\D/g, "");
    const inputEl = e.currentTarget;
    const isFullReplace =
      !parsed.nationalNumber ||
      (inputEl.selectionStart === 0 && inputEl.selectionEnd === inputEl.value.length);

    const shouldIntercept =
      segments.length > 1 ||
      isFullReplace ||
      /^\s*(?:\+|00)/.test(rawPaste) ||
      pasteDigits.length >= 7;

    if (!shouldIntercept) return;

    const resolvedList = resolveSmartPhonePaste({
      rawPaste,
      currentCountry: activeCountry,
      accountCountry,
    });
    if (resolvedList.length === 0) return;

    e.preventDefault();
    setManualCountry(resolvedList[0].country);

    if (resolvedList.length > 1 && onMultiPaste) {
      onMultiPaste(resolvedList.map((r) => r.formattedValue));
      return;
    }

    onChange(resolvedList[0].formattedValue);
  };

  const handleNumberChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const rawVal = e.target.value;

    // Fallback multi-number detection if pasted via autofill or OS menu bypassing onPaste
    const segments = splitPastedPhoneSegments(rawVal);
    if (segments.length > 1) {
      const resolvedList = resolveSmartPhonePaste({
        rawPaste: rawVal,
        currentCountry: activeCountry,
        accountCountry,
      });
      if (resolvedList.length > 0) {
        setManualCountry(resolvedList[0].country);
        if (resolvedList.length > 1 && onMultiPaste) {
          onMultiPaste(resolvedList.map((r) => r.formattedValue));
          return;
        }
        onChange(resolvedList[0].formattedValue);
        return;
      }
    }

    const prevDigits = parsed.nationalNumber.replace(/\D/g, "");
    const nextDigits = rawVal.replace(/\D/g, "");
    const isDeleting = nextDigits.length < prevDigits.length;
    const isLikelyPaste = nextDigits.length - prevDigits.length >= 4;

    const resolved = resolveSmartPhoneInput({
      rawInput: rawVal,
      currentCountry: activeCountry,
      accountCountry,
      isPaste: isLikelyPaste,
      allowUnprefixedCountrySwitch: !isDeleting,
    });

    if (resolved.autoDetectedCountry) {
      setManualCountry(resolved.country);
    }

    onChange(resolved.formattedValue);
  };

  // Real-time phone number validation using Google's libphonenumber dataset
  const validationInfo = useMemo(() => {
    const rawDigits = parsed.nationalNumber.replace(/\D/g, "");
    if (!rawDigits || rawDigits.length < 3) {
      return { isValid: null, type: null, isPossible: null, rawLength: rawDigits.length };
    }

    const fullNumber = `${activeCountry.dialCode}${rawDigits}`;
    try {
      const p = parsePhoneNumberFromString(fullNumber, activeCountry.code as CountryCode);
      if (!p) {
        return { isValid: false, type: null, isPossible: false, rawLength: rawDigits.length };
      }
      return {
        isValid: p.isValid(),
        type: p.getType(),
        isPossible: p.isPossible(),
        rawLength: rawDigits.length,
      };
    } catch {
      return { isValid: false, type: null, isPossible: false, rawLength: rawDigits.length };
    }
  }, [activeCountry.dialCode, activeCountry.code, parsed.nationalNumber]);

  const recoverySuggestion = useMemo(() => {
    if (validationInfo.isValid !== false || validationInfo.rawLength < 8) {
      return null;
    }
    return detectInternationalRecovery({
      nationalNumber: parsed.nationalNumber,
      currentCountry: activeCountry,
      accountCountry,
    });
  }, [
    validationInfo.isValid,
    validationInfo.rawLength,
    parsed.nationalNumber,
    activeCountry,
    accountCountry,
  ]);

  return (
    <div
      className={`flex items-center rounded-lg bg-[#2C2E30] border transition-colors ${
        validationInfo.isValid === true
          ? "border-[#3A3B3C]/80 focus-within:border-[#C7F33C]"
          : validationInfo.isValid === false && validationInfo.rawLength >= 7
          ? "border-amber-500/40 focus-within:border-amber-400"
          : "border-[#3A3B3C]/80 focus-within:border-[#C7F33C]"
      } ${className}`}
    >
      {/* Dial Code Dropdown Button */}
      <div ref={dropdownRef} className="relative shrink-0">
        <button
          type="button"
          disabled={disabled}
          onClick={() => {
            if (isDialDropdownOpen) {
              closeDialDropdown();
            } else {
              setIsDialDropdownOpen(true);
            }
          }}
          className={`h-full px-2.5 py-1.5 flex items-center gap-1.5 bg-transparent hover:bg-[#3A3B3C]/60 text-slate-200 border-r border-[#3A3B3C]/80 rounded-l-lg transition-colors cursor-pointer text-[13px] ${
            disabled ? "opacity-50 cursor-not-allowed" : ""
          }`}
          title={`${activeCountry.name} (${activeCountry.dialCode})`}
        >
          <span className="text-base leading-none">{activeCountry.flag}</span>
          <span className="font-mono text-xs text-slate-100 font-semibold">
            {activeCountry.dialCode}
          </span>
          <ChevronDown
            className={`w-3 h-3 text-slate-400 transition-transform ${
              isDialDropdownOpen ? "rotate-180" : ""
            }`}
          />
        </button>

        {/* Dial Code Search Popover */}
        {isDialDropdownOpen && (
          <div
            className={`absolute left-0 z-[60] w-72 bg-[#252728] border border-[#4E4F50] rounded-xl overflow-hidden flex flex-col max-h-64 ${
              openUpward ? "bottom-full mb-1.5" : "top-full mt-1.5"
            }`}
          >
            {/* Search Input */}
            <div className="p-2 border-b border-[#3A3B3C] bg-[#2a2c2d] flex items-center gap-2">
              <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <input
                ref={searchInputRef}
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search country or code (+66)..."
                className="w-full bg-transparent text-xs text-slate-100 placeholder-slate-500 focus:outline-none"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch("")}
                  className="text-slate-400 hover:text-slate-200"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>

            {/* Country List */}
            <div className="overflow-y-auto max-h-52 p-1 divide-y divide-[#3A3B3C]/40">
              {filteredCountries.length === 0 ? (
                <div className="p-3 text-center text-xs text-slate-400">No country found</div>
              ) : (
                filteredCountries.map((c) => {
                  const isSelected = c.code === activeCountry.code;
                  return (
                    <button
                      key={c.code}
                      type="button"
                      onClick={() => handleCountryChange(c)}
                      className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs transition-colors text-left ${
                        isSelected
                          ? "bg-[#C7F33C]/15 text-[#C7F33C] font-semibold"
                          : "text-slate-300 hover:bg-[#3A3B3C] hover:text-white"
                      }`}
                    >
                      <div className="flex items-center gap-2 truncate">
                        <span className="text-base leading-none shrink-0">{c.flag}</span>
                        <span className="truncate">{c.name}</span>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <span className="font-mono text-xs text-slate-400 font-medium">
                          {c.dialCode}
                        </span>
                        {isSelected && <Check className="w-3.5 h-3.5 text-[#C7F33C]" />}
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        )}
      </div>

      {/* National Number Input */}
      <input
        id={id}
        type="tel"
        value={parsed.nationalNumber}
        onChange={handleNumberChange}
        onPaste={handlePaste}
        disabled={disabled}
        placeholder={placeholder}
        className="w-full bg-transparent px-2.5 py-1.5 text-[13px] text-slate-100 placeholder-slate-500 focus:outline-none"
      />

      {/* Action & Live Validation Badge */}
      <div className="flex items-center gap-1.5 pr-2.5 shrink-0 select-none">
        {parsed.nationalNumber && !disabled && (
          <button
            type="button"
            onClick={() => onChange("")}
            className="p-1 text-slate-500 hover:text-slate-300 rounded-full transition-colors cursor-pointer"
            title="Clear phone number"
          >
            <X className="w-3 h-3" />
          </button>
        )}

        {validationInfo.isValid === true && (
          <span
            className="text-xs font-bold text-[#C7F33C] bg-[#C7F33C]/10 border border-[#C7F33C]/30 px-2 py-0.5 rounded-full flex items-center gap-1 animate-in fade-in duration-150"
            title="Valid phone number format according to international telecom standards"
          >
            <Check className="w-2.5 h-2.5 text-[#C7F33C]" />
            <span>Valid</span>
          </span>
        )}

        {validationInfo.isValid === false &&
          validationInfo.rawLength >= 7 &&
          (recoverySuggestion && !disabled ? (
            <button
              type="button"
              onClick={() => {
                setManualCountry(recoverySuggestion.country);
                onChange(recoverySuggestion.formattedValue);
              }}
              className="text-xs font-semibold text-[#C7F33C] bg-[#C7F33C]/10 border border-[#C7F33C]/35 hover:bg-[#C7F33C]/20 px-2 py-0.5 rounded-full flex items-center gap-1 transition-colors cursor-pointer animate-in fade-in duration-150"
              title={`Switch to ${recoverySuggestion.country.name} (${recoverySuggestion.formattedValue})`}
            >
              <span>{recoverySuggestion.country.flag}</span>
              <span>Use {recoverySuggestion.country.dialCode}</span>
            </button>
          ) : (
            <span
              className="text-xs font-medium text-amber-400 bg-amber-400/10 border border-amber-400/20 px-2 py-0.5 rounded-full flex items-center gap-1 animate-in fade-in duration-150"
              title="Check number length or prefix for selected country"
            >
              <ShieldAlert className="w-2.5 h-2.5 text-amber-400" />
              <span>Check number</span>
            </span>
          ))}
      </div>
    </div>
  );
}
