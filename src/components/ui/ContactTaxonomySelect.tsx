"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, Search, Sparkles, X } from "lucide-react";
import { filterAndRankBySmartSearch } from "@/lib/smart-search";
import {
  CONTACT_DEPARTMENT_GROUPS,
  CONTACT_DEPARTMENT_OPTIONS,
  CONTACT_ROLE_GROUPS,
  CONTACT_ROLE_OPTIONS,
  findStandardContactDepartment,
  findStandardContactRole,
  suggestStandardContactDepartment,
  suggestStandardContactRole,
  type TaxonomyGroup,
  type TaxonomyOption,
} from "@/lib/data/contact-taxonomy";

interface BaseTaxonomySelectProps {
  value?: string | null;
  onChange: (value: string) => void;
  placeholder: string;
  searchPlaceholder: string;
  groups: TaxonomyGroup[];
  flatOptions: TaxonomyOption[];
  findCanonical: (value?: string | null) => TaxonomyOption | undefined;
  suggestCanonical: (value?: string | null) => TaxonomyOption | null;
  disabled?: boolean;
  className?: string;
  id?: string;
}

function BaseContactTaxonomySelect({
  value = "",
  onChange,
  placeholder,
  searchPlaceholder,
  groups,
  flatOptions,
  findCanonical,
  suggestCanonical,
  disabled = false,
  className = "",
  id,
}: BaseTaxonomySelectProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [openUpward, setOpenUpward] = useState(false);
  const [search, setSearch] = useState("");
  const containerRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const trimmedValue = (value || "").trim();
  const canonicalMatch = useMemo(
    () => findCanonical(trimmedValue),
    [findCanonical, trimmedValue]
  );
  const legacySuggestion = useMemo(
    () => (trimmedValue && !canonicalMatch ? suggestCanonical(trimmedValue) : null),
    [trimmedValue, canonicalMatch, suggestCanonical]
  );
  const isLegacyValue = Boolean(trimmedValue && !canonicalMatch);

  const filteredFlat = useMemo(() => {
    if (!search.trim()) return null;
    return filterAndRankBySmartSearch(flatOptions, search, (opt) => ({
      primary: [opt.label, opt.group],
      secondary: opt.searchTerms,
    }));
  }, [flatOptions, search]);

  const closeDropdown = useCallback(() => {
    setIsOpen(false);
    setSearch("");
  }, []);

  // Auto-detect whether dropdown should open upward inside scrollable drawers
  useEffect(() => {
    if (!isOpen || !containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const scrollParent = containerRef.current.closest(".overflow-y-auto");
    let effectiveSpaceBelow = window.innerHeight - rect.bottom;
    if (scrollParent) {
      const parentRect = scrollParent.getBoundingClientRect();
      effectiveSpaceBelow = Math.min(effectiveSpaceBelow, parentRect.bottom - rect.bottom);
    }
    setOpenUpward(effectiveSpaceBelow < 300 && rect.top > 220);
  }, [isOpen]);

  // Click outside listener
  useEffect(() => {
    if (!isOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        closeDropdown();
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [isOpen, closeDropdown]);

  // Focus search input when opening
  useEffect(() => {
    if (!isOpen) return;
    const timer = setTimeout(() => {
      searchInputRef.current?.focus();
    }, 40);
    return () => clearTimeout(timer);
  }, [isOpen]);

  const handleSelect = (optValue: string) => {
    onChange(optValue);
    closeDropdown();
  };

  const handleClear = (e: React.MouseEvent) => {
    e.stopPropagation();
    onChange("");
  };

  return (
    <div ref={containerRef} className={`relative w-full ${className}`}>
      <button
        id={id}
        type="button"
        disabled={disabled}
        onClick={() => {
          if (isOpen) {
            closeDropdown();
          } else {
            setIsOpen(true);
          }
        }}
        className={`w-full rounded-lg bg-[#2C2E30] border px-2.5 py-1.5 text-[13px] text-left flex items-center justify-between gap-2 transition-colors focus:outline-none focus:border-[#C7F33C] ${
          isLegacyValue
            ? "border-amber-500/40 hover:border-amber-400/60"
            : "border-[#3A3B3C]/80 hover:border-[#4E4F50]"
        } ${disabled ? "opacity-50 cursor-not-allowed" : "cursor-pointer"}`}
        title={
          isLegacyValue
            ? `Legacy value "${trimmedValue}" — select a standard English option`
            : trimmedValue || placeholder
        }
      >
        <div className="flex items-center gap-1.5 min-w-0 flex-1">
          {canonicalMatch ? (
            <span className="text-slate-100 truncate">{canonicalMatch.label}</span>
          ) : trimmedValue ? (
            <>
              <span className="text-slate-200 truncate">{trimmedValue}</span>
              <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 shrink-0">
                Legacy
              </span>
            </>
          ) : (
            <span className="text-slate-500 truncate">{placeholder}</span>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0 text-slate-400">
          {trimmedValue && !disabled && (
            <span
              role="button"
              tabIndex={0}
              onClick={handleClear}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  handleClear(e as unknown as React.MouseEvent);
                }
              }}
              className="p-0.5 hover:text-slate-200 rounded"
              title="Clear selection"
            >
              <X className="w-3 h-3" />
            </span>
          )}
          <ChevronDown
            className={`w-3.5 h-3.5 transition-transform duration-150 ${
              isOpen ? "rotate-180" : ""
            }`}
          />
        </div>
      </button>

      {isOpen && (
        <div
          className={`absolute left-0 right-0 z-[60] min-w-[230px] bg-[#252728] border border-[#4E4F50] rounded-xl overflow-hidden flex flex-col max-h-72 ${
            openUpward ? "bottom-full mb-1.5" : "top-full mt-1.5"
          }`}
        >
          {/* Search Input */}
          <div className="p-2 border-b border-[#3A3B3C] bg-[#2a2c2d] flex items-center gap-2 shrink-0">
            <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <input
              ref={searchInputRef}
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={searchPlaceholder}
              className="w-full bg-transparent text-xs text-slate-100 placeholder-slate-500 focus:outline-none"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch("")}
                className="text-slate-500 hover:text-slate-300 cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>

          {/* 1-click standardization suggestion for legacy free-text records */}
          {legacySuggestion && !search.trim() && (
            <div className="p-1.5 border-b border-[#3A3B3C] bg-[#2C2E30]/60 shrink-0">
              <button
                type="button"
                onClick={() => handleSelect(legacySuggestion.value)}
                className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[#C7F33C]/12 border border-[#C7F33C]/30 hover:bg-[#C7F33C]/20 text-left transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  <Sparkles className="w-3 h-3 text-[#C7F33C] shrink-0" />
                  <span className="text-[11.5px] font-medium text-[#C7F33C] truncate">
                    Standardize to {legacySuggestion.label}
                  </span>
                </div>
                <span className="text-[10px] text-slate-400 shrink-0">Recommended</span>
              </button>
            </div>
          )}

          {/* Options List */}
          <div className="overflow-y-auto custom-scrollbar flex-1 p-1">
            {filteredFlat !== null ? (
              filteredFlat.length === 0 ? (
                <div className="p-3 text-center text-xs text-slate-400">
                  No matching option for &quot;{search}&quot;
                </div>
              ) : (
                <div className="space-y-0.5">
                  {filteredFlat.map((opt) => {
                    const isSelected = canonicalMatch?.value === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => handleSelect(opt.value)}
                        className={`w-full px-2.5 py-1.5 rounded-lg text-left text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                          isSelected
                            ? "bg-[#C7F33C]/15 text-[#C7F33C] font-semibold"
                            : "text-slate-200 hover:bg-[#3A3B3C]"
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="truncate">{opt.label}</div>
                          <div className="text-[10px] text-slate-400 truncate">
                            {opt.group}
                          </div>
                        </div>
                        {isSelected && (
                          <Check className="w-3.5 h-3.5 text-[#C7F33C] shrink-0" />
                        )}
                      </button>
                    );
                  })}
                </div>
              )
            ) : (
              <div className="space-y-2 py-0.5">
                {groups.map((grp) => (
                  <div key={grp.group}>
                    <div className="px-2.5 pt-1 pb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                      {grp.group}
                    </div>
                    <div className="space-y-0.5">
                      {grp.options.map((opt) => {
                        const isSelected = canonicalMatch?.value === opt.value;
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            onClick={() => handleSelect(opt.value)}
                            className={`w-full px-2.5 py-1.5 rounded-lg text-left text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                              isSelected
                                ? "bg-[#C7F33C]/15 text-[#C7F33C] font-semibold"
                                : "text-slate-200 hover:bg-[#3A3B3C]"
                            }`}
                          >
                            <span className="truncate">{opt.label}</span>
                            {isSelected && (
                              <Check className="w-3.5 h-3.5 text-[#C7F33C] shrink-0" />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

interface StandardSelectProps {
  value?: string | null;
  onChange: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  id?: string;
}

export function ContactRoleSelect({
  value,
  onChange,
  placeholder = "Role / Title",
  disabled = false,
  className = "",
  id,
}: StandardSelectProps) {
  return (
    <BaseContactTaxonomySelect
      id={id}
      value={value}
      onChange={onChange}
      placeholder={placeholder}
      searchPlaceholder="Search role (e.g. Owner, Purchasing, MD)..."
      groups={CONTACT_ROLE_GROUPS}
      flatOptions={CONTACT_ROLE_OPTIONS}
      findCanonical={findStandardContactRole}
      suggestCanonical={suggestStandardContactRole}
      disabled={disabled}
      className={className}
    />
  );
}

export function ContactDepartmentSelect({
  value,
  onChange,
  placeholder = "Department",
  disabled = false,
  className = "",
  id,
}: StandardSelectProps) {
  return (
    <BaseContactTaxonomySelect
      id={id}
      value={value}
      onChange={onChange}
      placeholder={placeholder}
      searchPlaceholder="Search department (e.g. Procurement, R&D)..."
      groups={CONTACT_DEPARTMENT_GROUPS}
      flatOptions={CONTACT_DEPARTMENT_OPTIONS}
      findCanonical={findStandardContactDepartment}
      suggestCanonical={suggestStandardContactDepartment}
      disabled={disabled}
      className={className}
    />
  );
}
