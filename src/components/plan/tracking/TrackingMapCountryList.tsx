"use client";

import React from "react";
import type { TrackingCrmCountryDto } from "@/lib/plan/core/tracking-types";
import type { MapTopLimit } from "./TrackingMapToolbar";

export interface RankedCountryListItem {
  code: string;
  name: string;
  rank: number;
  shadeAlpha: number;
  thExportYtdThb: number;
  companyCount: number;
}

interface TrackingMapCountryListProps {
  topLimit: MapTopLimit;
  onChangeTopLimit: (limit: MapTopLimit) => void;
  rankedCountries: RankedCountryListItem[];
  crmExportMap: Map<string, TrackingCrmCountryDto>;
  showOurExports: boolean;
  ourSalesColor: string;
  selectedCountryCode: string | null;
  hoveredCountryCode: string | null;
  onSelectCountry: (countryCode: string | null) => void;
  onHoverCountry: (countryCode: string | null) => void;
  heightClassName?: string;
}

const TOP_LIMIT_OPTIONS: Array<{ value: MapTopLimit; label: string }> = [
  { value: 5, label: "Top 5" },
  { value: 10, label: "10" },
  { value: 20, label: "20" },
  { value: 30, label: "30" },
  { value: "ALL", label: "All" },
];

function formatCompactExportThb(amount: number): string {
  if (amount <= 0) return "—";
  if (amount >= 1_000_000_000) return `฿${(amount / 1_000_000_000).toFixed(2)}B`;
  if (amount >= 1_000_000) return `฿${(amount / 1_000_000).toFixed(1)}M`;
  if (amount >= 1_000) return `฿${Math.round(amount / 1_000)}K`;
  return `฿${Math.round(amount)}`;
}

/**
 * Borderless, transparent-background right-side country list synced with
 * TrackingWorldMap. Shows Thailand's MOC export value on the right (updated
 * dynamically by HS Category & Top-N filter) with no separate "Other" section.
 */
export const TrackingMapCountryList = React.memo(function TrackingMapCountryList({
  topLimit,
  onChangeTopLimit,
  rankedCountries,
  crmExportMap,
  showOurExports,
  ourSalesColor,
  selectedCountryCode,
  hoveredCountryCode,
  onSelectCountry,
  onHoverCountry,
  heightClassName = "h-[48vh] min-h-[380px] max-h-[520px]",
}: TrackingMapCountryListProps) {
  return (
    <div className={`flex flex-col min-w-0 ${heightClassName}`}>
      {/* Inline Top-N Filter Strip (Zero border / bg boxes) */}
      <div className="flex items-center justify-between gap-2 pb-1.5 mb-1 border-b border-[#3A3B3C]/60 shrink-0">
        <div className="flex items-center gap-2 text-[11px]">
          {TOP_LIMIT_OPTIONS.map((opt) => {
            const isActive = topLimit === opt.value;
            return (
              <button
                key={String(opt.value)}
                type="button"
                onClick={() => onChangeTopLimit(opt.value)}
                className={`transition-colors cursor-pointer ${
                  isActive
                    ? "font-bold text-[#C7F33C]"
                    : "font-medium text-slate-500 hover:text-slate-200"
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>

        <span className="text-[10px] text-slate-500 tabular-nums">
          {rankedCountries.length}
        </span>
      </div>

      {/* Borderless Scrollable Country List (hidden scrollbar, fixed height synced with map) */}
      <div className="flex-1 min-h-0 overflow-y-auto hide-scrollbar mb-3.5 pr-0.5 space-y-0.5">
        {rankedCountries.length === 0 ? (
          <p className="py-4 text-xs text-slate-500">No export markets found.</p>
        ) : (
          rankedCountries.map((row) => {
            const isSelected = selectedCountryCode === row.code;
            const isHovered = hoveredCountryCode === row.code;
            const crmEntry = crmExportMap.get(row.code);

            return (
              <button
                key={row.code}
                type="button"
                onClick={() => onSelectCountry(isSelected ? null : row.code)}
                onMouseEnter={() => onHoverCountry(row.code)}
                onMouseLeave={() => onHoverCountry(null)}
                className={`w-full flex items-center justify-between gap-2 py-1 px-1.5 rounded-md text-left transition-colors cursor-pointer [content-visibility:auto] [contain-intrinsic-size:auto_28px] ${
                  isSelected
                    ? "text-amber-300 font-semibold"
                    : isHovered
                      ? "text-white bg-[#3A3B3C]/35"
                      : "text-slate-300 hover:text-white hover:bg-[#3A3B3C]/30"
                }`}
              >
                <div className="flex items-center gap-1.5 min-w-0 flex-1">
                  <span
                    className="w-2 h-2 rounded-[2px] shrink-0"
                    style={{
                      backgroundColor: isSelected
                        ? "#F59E0B"
                        : `rgba(199, 243, 60, ${row.shadeAlpha})`,
                    }}
                  />
                  <span className="w-5 text-[10px] text-slate-500 tabular-nums shrink-0">
                    #{row.rank}
                  </span>
                  <span className="text-xs truncate">{row.name}</span>
                  {row.companyCount > 0 && (
                    <span
                      className="text-[10px] text-slate-400 bg-[#3A3B3C]/70 px-1.5 py-px rounded-full shrink-0 tabular-nums leading-tight"
                      title={`${row.companyCount} ${row.companyCount === 1 ? "company" : "companies"}`}
                    >
                      {row.companyCount}
                    </span>
                  )}
                  {showOurExports && crmEntry && (
                    <span
                      className="w-2 h-2 rounded-full border-[1.5px] shrink-0"
                      style={{ borderColor: ourSalesColor }}
                      title={`Recorded sales in Dashboard (${crmEntry.dealCount} won orders)`}
                    />
                  )}
                </div>

                <span
                  className={`shrink-0 text-[11px] tabular-nums ${
                    isSelected ? "text-amber-300" : "text-slate-400"
                  }`}
                >
                  {formatCompactExportThb(row.thExportYtdThb)}
                </span>
              </button>
            );
          })
        )}
      </div>
    </div>
  );
});
