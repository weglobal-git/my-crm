"use client";

import React, { useMemo, useState } from "react";
import { Check, Search, X } from "lucide-react";
import { EXPORT_HS_OPTIONS } from "@/lib/plan/constants";
import type { ExportCountryRadarRow } from "@/lib/plan/plan-snapshot";

export const PLAN_NONE_SENTINEL = "__NONE__";

interface PlanFilterSidebarProps {
  selectedHsCodes: string[];
  onSelectHsCodes: (hsCodes: string[]) => void;
  categorySkuCounts: Record<string, number>;
  selectedCountries: string[];
  onSelectCountries: (countryCodes: string[]) => void;
  countries: ExportCountryRadarRow[];
}

const CATEGORY_ITEMS = EXPORT_HS_OPTIONS.filter((h) => h.code !== "ALL").map((h) => ({
  code: h.code,
  name: h.label.replace(/\s*\([^)]+\)\s*$/, ""),
  short: h.shortLabel,
}));

const ALL_CATEGORY_CODES = CATEGORY_ITEMS.map((c) => c.code);

function fmtCompact(thb: number): string {
  if (thb <= 0) return "";
  if (thb >= 1_000_000_000) return `฿${(thb / 1_000_000_000).toFixed(1)}B`;
  if (thb >= 1_000_000) return `฿${(thb / 1_000_000).toFixed(0)}M`;
  return `฿${(thb / 1_000).toFixed(0)}K`;
}

export const PlanFilterSidebar = React.memo(function PlanFilterSidebar({
  selectedHsCodes,
  onSelectHsCodes,
  categorySkuCounts,
  selectedCountries,
  onSelectCountries,
  countries,
}: PlanFilterSidebarProps) {
  const [categorySearch, setCategorySearch] = useState("");
  const [countrySearch, setCountrySearch] = useState("");

  // Sorted list of countries shown in sidebar
  const sortedCountries = useMemo(
    () =>
      [...countries].sort(
        (a, b) =>
          (b.importerLeadsCount > 0 ? 1 : 0) - (a.importerLeadsCount > 0 ? 1 : 0) ||
          b.thExportYtdThb - a.thExportYtdThb
      ),
    [countries]
  );

  const visibleCountriesPool = useMemo(() => sortedCountries.slice(0, 60), [sortedCountries]);
  const allCountryCodes = useMemo(
    () => sortedCountries.map((c) => c.countryCode),
    [sortedCountries]
  );

  // ---- CATEGORY MULTI-SELECT STATE (100% matched with ProductFilterSidebar.tsx) ----
  const isNoneCategoriesActive =
    selectedHsCodes.length === 1 && selectedHsCodes[0] === PLAN_NONE_SENTINEL;
  const isAllCategoriesActive =
    !isNoneCategoriesActive &&
    (selectedHsCodes.length === 0 || selectedHsCodes.length >= ALL_CATEGORY_CODES.length);

  const categorySelectedCount = isNoneCategoriesActive
    ? 0
    : isAllCategoriesActive
      ? ALL_CATEGORY_CODES.length
      : selectedHsCodes.length;

  const isCategoryChecked = (code: string) => {
    if (isNoneCategoriesActive) return false;
    if (isAllCategoriesActive) return true;
    return selectedHsCodes.includes(code);
  };

  const handleToggleAllCategories = () => {
    if (isAllCategoriesActive) {
      onSelectHsCodes([PLAN_NONE_SENTINEL]);
    } else {
      onSelectHsCodes([]);
    }
  };

  const handleToggleSingleCategory = (code: string) => {
    if (isAllCategoriesActive) {
      const remaining = ALL_CATEGORY_CODES.filter((c) => c !== code);
      onSelectHsCodes(remaining.length === 0 ? [PLAN_NONE_SENTINEL] : remaining);
    } else if (isNoneCategoriesActive) {
      onSelectHsCodes([code]);
    } else if (selectedHsCodes.includes(code)) {
      const next = selectedHsCodes.filter((c) => c !== code);
      onSelectHsCodes(next.length === 0 ? [PLAN_NONE_SENTINEL] : next);
    } else {
      const next = [...selectedHsCodes, code];
      onSelectHsCodes(next.length >= ALL_CATEGORY_CODES.length ? [] : next);
    }
  };

  // ---- COUNTRY MULTI-SELECT STATE (100% matched with ProductFilterSidebar.tsx) ----
  const isNoneCountriesActive =
    selectedCountries.length === 1 && selectedCountries[0] === PLAN_NONE_SENTINEL;
  const isAllCountriesActive =
    !isNoneCountriesActive &&
    (selectedCountries.length === 0 ||
      (allCountryCodes.length > 0 && selectedCountries.length >= allCountryCodes.length));

  const countrySelectedCount = isNoneCountriesActive
    ? 0
    : isAllCountriesActive
      ? countries.length
      : selectedCountries.length;

  const isCountryChecked = (code: string) => {
    if (isNoneCountriesActive) return false;
    if (isAllCountriesActive) return true;
    return selectedCountries.includes(code);
  };

  const handleToggleAllCountries = () => {
    if (isAllCountriesActive) {
      onSelectCountries([PLAN_NONE_SENTINEL]);
    } else {
      onSelectCountries([]);
    }
  };

  const handleToggleSingleCountry = (code: string) => {
    if (isAllCountriesActive) {
      const remaining = allCountryCodes.filter((c) => c !== code);
      onSelectCountries(remaining.length === 0 ? [PLAN_NONE_SENTINEL] : remaining);
    } else if (isNoneCountriesActive) {
      onSelectCountries([code]);
    } else if (selectedCountries.includes(code)) {
      const next = selectedCountries.filter((c) => c !== code);
      onSelectCountries(next.length === 0 ? [PLAN_NONE_SENTINEL] : next);
    } else {
      const next = [...selectedCountries, code];
      onSelectCountries(next.length >= allCountryCodes.length ? [] : next);
    }
  };

  const filteredCategories = useMemo(() => {
    const q = categorySearch.trim().toLowerCase();
    if (!q) return CATEGORY_ITEMS;
    return CATEGORY_ITEMS.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.short.toLowerCase().includes(q) ||
        c.code.includes(q)
    );
  }, [categorySearch]);

  const filteredCountries = useMemo(() => {
    const q = countrySearch.trim().toLowerCase();
    if (!q) return visibleCountriesPool;
    return sortedCountries
      .filter(
        (c) =>
          c.countryName.toLowerCase().includes(q) ||
          c.countryNameTh.toLowerCase().includes(q) ||
          c.countryCode.toLowerCase().includes(q)
      )
      .slice(0, 60);
  }, [visibleCountriesPool, sortedCountries, countrySearch]);

  const totalCategorySkus = useMemo(
    () => CATEGORY_ITEMS.reduce((sum, c) => sum + (categorySkuCounts[c.code] || 0), 0),
    [categorySkuCounts]
  );

  const totalImportersAllCountries = useMemo(
    () => countries.reduce((sum, c) => sum + c.importerLeadsCount, 0),
    [countries]
  );

  return (
    <div className="hidden md:flex w-full md:w-60 lg:w-64 shrink-0 h-full flex-col select-none gap-2 pb-2">
      {/* TOP HALF (50%): CATEGORY (HS CODE) — 100% matched with ProductFilterSidebar */}
      <div className="flex-1 min-h-0 flex flex-col">
        <div className="h-10 flex items-center justify-between px-2 shrink-0">
          <span className="font-black text-xs uppercase text-slate-100 tracking-wider">
            CATEGORY
          </span>
          {!isAllCategoriesActive && (
            <button
              type="button"
              onClick={() => onSelectHsCodes([])}
              className="text-[11px] text-slate-400 hover:text-[#C7F33C] hover:underline cursor-pointer font-medium transition-colors tabular-nums"
            >
              Reset ({categorySelectedCount})
            </button>
          )}
        </div>

        {/* Category Search Input */}
        <div className="relative mb-2 mt-0.5 shrink-0">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400 pointer-events-none" />
          <input
            id="plan-sidebar-category-search"
            name="sidebarCategorySearch"
            type="text"
            value={categorySearch}
            onChange={(e) => setCategorySearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setCategorySearch("");
            }}
            placeholder="Search category..."
            className="w-full bg-[#3A3B3C] border border-transparent rounded-full pl-8 pr-7 py-1 text-xs text-slate-200 placeholder-slate-500 outline-none focus:border-[#C7F33C]/60 transition-all"
          />
          {categorySearch && (
            <button
              type="button"
              aria-label="Clear category search"
              onClick={() => setCategorySearch("")}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Scrollable Category Checkbox List */}
        <div className="flex-1 min-h-0 overflow-y-auto hide-scrollbar flex flex-col gap-0.5 pr-1">
          <button
            type="button"
            onClick={handleToggleAllCategories}
            title={isAllCategoriesActive ? "Deselect all categories" : "Select all categories"}
            className={`group/item w-full flex items-center justify-between gap-2 px-2.5 py-1.5 text-left transition-colors rounded-lg cursor-pointer border ${
              isAllCategoriesActive
                ? "bg-[#2D2E30] border-[#4E5052] text-slate-100 hover:bg-[#343638]"
                : categorySelectedCount > 0
                  ? "bg-[#252728] border-[#3E4042] text-slate-200 hover:bg-[#2C2D2F]"
                  : "bg-[#1C1C1D] border-transparent hover:bg-[#252728] text-slate-400"
            }`}
          >
            <div className="flex items-center gap-2.5 min-w-0 flex-1">
              <div className="w-4 h-4 rounded transition-all shrink-0 flex items-center justify-center border bg-[#2D2E30] border-[#4E5052] text-slate-200">
                {isAllCategoriesActive && <Check className="w-3 h-3 stroke-[2.5]" />}
                {!isAllCategoriesActive && categorySelectedCount > 0 && (
                  <div className="w-2 h-0.5 bg-[#C7F33C] rounded-full" />
                )}
              </div>
              <span className="text-xs font-bold uppercase tracking-wider truncate">
                ALL
              </span>
            </div>
            <span className="text-[11px] font-normal px-1.5 py-0.5 rounded shrink-0 text-slate-400 tabular-nums">
              {totalCategorySkus > 0 ? totalCategorySkus : CATEGORY_ITEMS.length}
            </span>
          </button>

          {filteredCategories.map((c) => {
            const isChecked = isCategoryChecked(c.code);
            const isHighlighted = !isAllCategoriesActive && isChecked;
            const skuCount = categorySkuCounts[c.code] || 0;

            return (
              <button
                key={c.code}
                type="button"
                onClick={() => handleToggleSingleCategory(c.code)}
                title={`${c.name} (HS ${c.code})`}
                className={`group/item w-full flex items-center justify-between gap-2 px-2.5 py-1 text-left transition-colors rounded-md cursor-pointer border-0 ${
                  isChecked
                    ? "bg-transparent hover:bg-[#323335] text-slate-200 hover:text-white"
                    : "bg-transparent hover:bg-[#2D2E30] text-slate-500 hover:text-slate-300"
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                  <div
                    className={`w-4 h-4 rounded transition-all shrink-0 flex items-center justify-center border ${
                      isHighlighted
                        ? "bg-[#242D16] border-[#688523] text-[#C7F33C]"
                        : isChecked
                          ? "bg-[#2D2E30] border-[#4E5052] text-slate-200"
                          : "bg-[#2D2E30] border-[#4E5052] group-hover/item:border-slate-400"
                    }`}
                  >
                    {isChecked && <Check className="w-3 h-3 stroke-[2.5]" />}
                  </div>
                  <span
                    className={`text-xs truncate tracking-wide ${
                      isHighlighted
                        ? "font-semibold text-[#C7F33C]"
                        : isChecked
                          ? "font-normal text-slate-200 group-hover/item:text-white"
                          : "font-normal text-slate-500 group-hover/item:text-slate-300"
                    }`}
                  >
                    {c.name}
                  </span>
                </div>
                <span
                  className={`text-[11px] font-normal px-1.5 py-0.5 rounded shrink-0 transition-colors tabular-nums ${
                    isHighlighted
                      ? "text-[#C7F33C]"
                      : isChecked
                        ? "text-slate-400 group-hover/item:text-slate-200"
                        : "bg-transparent text-slate-600 group-hover/item:text-slate-400"
                  }`}
                >
                  {skuCount}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* DIVIDER (Exact ProductFilterSidebar divider) */}
      <div className="border-t border-[#3A3B3C]/60 my-0.5 shrink-0" />

      {/* BOTTOM HALF (50%): COUNTRY — 100% matched with ProductFilterSidebar */}
      <div className="flex-1 min-h-0 flex flex-col">
        <div className="h-8 flex items-center justify-between px-2 shrink-0">
          <span className="font-black text-xs uppercase text-slate-100 tracking-wider">
            COUNTRY
          </span>
          {!isAllCountriesActive && (
            <button
              type="button"
              onClick={() => onSelectCountries([])}
              className="text-[11px] text-slate-400 hover:text-[#C7F33C] hover:underline cursor-pointer font-medium transition-colors tabular-nums"
            >
              Reset ({countrySelectedCount})
            </button>
          )}
        </div>

        {/* Country Search Input */}
        <div className="relative mb-2 mt-0.5 shrink-0">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400 pointer-events-none" />
          <input
            id="plan-sidebar-country-search"
            name="sidebarCountrySearch"
            type="text"
            value={countrySearch}
            onChange={(e) => setCountrySearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setCountrySearch("");
            }}
            placeholder="Search country..."
            className="w-full bg-[#3A3B3C] border border-transparent rounded-full pl-8 pr-7 py-1 text-xs text-slate-200 placeholder-slate-500 outline-none focus:border-[#C7F33C]/60 transition-all"
          />
          {countrySearch && (
            <button
              type="button"
              aria-label="Clear country search"
              onClick={() => setCountrySearch("")}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Scrollable Country Checkbox List */}
        <div className="flex-1 min-h-0 overflow-y-auto hide-scrollbar flex flex-col gap-0.5 pr-1">
          <button
            type="button"
            onClick={handleToggleAllCountries}
            title={isAllCountriesActive ? "Deselect all countries" : "Select all countries"}
            className={`group/item w-full flex items-center justify-between gap-2 px-2.5 py-1.5 text-left transition-colors rounded-lg cursor-pointer border ${
              isAllCountriesActive
                ? "bg-[#2D2E30] border-[#4E5052] text-slate-100 hover:bg-[#343638]"
                : countrySelectedCount > 0
                  ? "bg-[#252728] border-[#3E4042] text-slate-200 hover:bg-[#2C2D2F]"
                  : "bg-[#1C1C1D] border-transparent hover:bg-[#252728] text-slate-400"
            }`}
          >
            <div className="flex items-center gap-2.5 min-w-0 flex-1">
              <div className="w-4 h-4 rounded transition-all shrink-0 flex items-center justify-center border bg-[#2D2E30] border-[#4E5052] text-slate-200">
                {isAllCountriesActive && <Check className="w-3 h-3 stroke-[2.5]" />}
                {!isAllCountriesActive && countrySelectedCount > 0 && (
                  <div className="w-2 h-0.5 bg-[#C7F33C] rounded-full" />
                )}
              </div>
              <span className="text-xs font-bold uppercase tracking-wider truncate">
                ALL
              </span>
            </div>
            <span className="text-[11px] font-normal px-1.5 py-0.5 rounded shrink-0 text-slate-400 tabular-nums">
              {totalImportersAllCountries}
            </span>
          </button>

          {filteredCountries.map((c) => {
            const isChecked = isCountryChecked(c.countryCode);
            const isHighlighted = !isAllCountriesActive && isChecked;
            const hasImporters = c.importerLeadsCount > 0;

            return (
              <button
                key={c.countryCode}
                type="button"
                onClick={() => handleToggleSingleCountry(c.countryCode)}
                title={`${c.countryName} · ${c.importerLeadsCount} importers · TH Export ${fmtCompact(c.thExportYtdThb) || "—"}`}
                className={`group/item w-full flex items-center justify-between gap-2 px-2.5 py-1 text-left transition-colors rounded-md cursor-pointer border-0 ${
                  isChecked
                    ? "bg-transparent hover:bg-[#323335] text-slate-200 hover:text-white"
                    : "bg-transparent hover:bg-[#2D2E30] text-slate-500 hover:text-slate-300"
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                  <div
                    className={`w-4 h-4 rounded transition-all shrink-0 flex items-center justify-center border ${
                      isHighlighted
                        ? "bg-[#242D16] border-[#688523] text-[#C7F33C]"
                        : isChecked
                          ? "bg-[#2D2E30] border-[#4E5052] text-slate-200"
                          : "bg-[#2D2E30] border-[#4E5052] group-hover/item:border-slate-400"
                    }`}
                  >
                    {isChecked && <Check className="w-3 h-3 stroke-[2.5]" />}
                  </div>
                  <span
                    className={`text-xs truncate tracking-wide ${
                      isHighlighted
                        ? "font-semibold text-[#C7F33C]"
                        : isChecked
                          ? "font-normal text-slate-200 group-hover/item:text-white"
                          : "font-normal text-slate-500 group-hover/item:text-slate-300"
                    }`}
                  >
                    {c.countryName}
                  </span>
                </div>

                <span
                  className={`text-[11px] font-normal px-1.5 py-0.5 rounded shrink-0 transition-colors tabular-nums ${
                    isHighlighted
                      ? "text-[#C7F33C]"
                      : hasImporters && isChecked
                        ? "text-slate-400 group-hover/item:text-slate-200"
                        : "bg-transparent text-slate-600 group-hover/item:text-slate-400"
                  }`}
                >
                  {c.importerLeadsCount}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
});
