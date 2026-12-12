"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Globe,
  MailCheck,
  MapPin,
  Palette,
  Pencil,
  Plus,
  SlidersHorizontal,
  X,
} from "lucide-react";
import type {
  TrackingCountrySummaryDto,
  TrackingCrmCountryDto,
} from "@/lib/plan/core/tracking-types";
import { EXPORT_HS_OPTIONS, getCountryDisplayName } from "@/lib/plan/constants";

export type MapTopLimit = 5 | 10 | 20 | 30 | "ALL";
export type MapViewMode = "world" | "pins";

export const OUR_SALES_COLOR_PRESETS = [
  { hex: "#F8FAFC", label: "White" },
  { hex: "#F97316", label: "Coral" },
  { hex: "#FB7185", label: "Rose" },
  { hex: "#FACC15", label: "Gold" },
  { hex: "#A78BFA", label: "Violet" },
  { hex: "#34D399", label: "Emerald" },
] as const;

interface TrackingMapToolbarProps {
  mode: "tracking" | "markets";
  unreadRepliesCount: number;
  onSwitchMode: (next: "tracking" | "markets") => void;
  onHoverMarketsTab?: () => void;
  gmailConnected: boolean;
  onlyUnreadReplies: boolean;
  onToggleUnreadReplies: () => void;
  mapViewMode: MapViewMode;
  onChangeMapViewMode: (mode: MapViewMode) => void;
  mappedPinCount: number;
  selectedHsCode: string;
  onChangeHsCode: (hsCode: string) => void;
  selectedCountryCode: string | null;
  selectedRank: number | null;
  selectedCountryName: string | null;
  selectedSummary: TrackingCountrySummaryDto | null;
  selectedCrmExport: TrackingCrmCountryDto | null;
  showOurExports: boolean;
  ourExportsCount: number;
  ourSalesColor: string;
  onChangeOurSalesColor: (hex: string) => void;
  isEditingGoal: boolean;
  isCollapsed: boolean;
  onToggleOurExports: () => void;
  onToggleEditGoal: () => void;
  onToggleCollapsed: () => void;
  onOpenPickCompanies: (countryCode: string) => void;
  onOpenCountryInsights?: (countryCode: string) => void;
  onOpenManage: () => void;
  onOpenAddCompany: () => void;
  onClearSelectedCountry: () => void;
}

/**
 * Pipeline-style floating pill toolbar for /radar:
 * - Left: clean PROGRESS TRACKING / MARKET INTELLIGENCE pills (zero numbers)
 * - Right: h-8 rounded-full border-[#3A3B3C] control pills + Manage + signature lime (+) CTA
 */
export const TrackingMapToolbar = React.memo(function TrackingMapToolbar({
  mode,
  unreadRepliesCount,
  onSwitchMode,
  onHoverMarketsTab,
  gmailConnected,
  onlyUnreadReplies,
  onToggleUnreadReplies,
  mapViewMode,
  onChangeMapViewMode,
  mappedPinCount,
  selectedHsCode,
  onChangeHsCode,
  selectedCountryCode,
  selectedRank,
  selectedCountryName,
  selectedCrmExport,
  showOurExports,
  ourExportsCount,
  ourSalesColor,
  onChangeOurSalesColor,
  isEditingGoal,
  isCollapsed,
  onToggleOurExports,
  onToggleEditGoal,
  onToggleCollapsed,
  onOpenPickCompanies,
  onOpenCountryInsights,
  onOpenManage,
  onOpenAddCompany,
  onClearSelectedCountry,
}: TrackingMapToolbarProps) {
  const [isColorMenuOpen, setIsColorMenuOpen] = useState(false);
  const colorMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isColorMenuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (
        colorMenuRef.current &&
        !colorMenuRef.current.contains(e.target as Node)
      ) {
        setIsColorMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [isColorMenuOpen]);

  return (
    <div className="flex items-center justify-between gap-3 flex-wrap pt-0.5 pb-1.5 text-xs">
      {/* Left: Clean /pipeline-style Mode Pill Tabs (zero numbers) */}
      <div className="flex items-center gap-1.5 bg-[#252728] p-1 rounded-full shrink-0">
        <button
          type="button"
          onClick={() => onSwitchMode("tracking")}
          className={`px-4 py-1.5 text-xs font-semibold uppercase tracking-wide flex items-center gap-1.5 rounded-full transition-colors cursor-pointer ${
            mode === "tracking"
              ? "bg-[#3A3B3C] text-slate-100"
              : "text-slate-400 hover:text-slate-200"
          }`}
        >
          <span>Progress Tracking</span>
          {unreadRepliesCount > 0 && (
            <span className="w-1.5 h-1.5 rounded-full bg-[#C7F33C]" />
          )}
        </button>

        <button
          type="button"
          onClick={() => onSwitchMode("markets")}
          onMouseEnter={onHoverMarketsTab}
          onFocus={onHoverMarketsTab}
          className={`px-4 py-1.5 text-xs font-semibold uppercase tracking-wide flex items-center gap-1.5 rounded-full transition-colors cursor-pointer ${
            mode === "markets"
              ? "bg-[#3A3B3C] text-slate-100"
              : "text-slate-400 hover:text-slate-200"
          }`}
        >
          <span>Market Intelligence</span>
        </button>
      </div>

      {/* Right: /pipeline-style Rounded Pill Controls + Signature Lime (+) */}
      <div className="flex items-center gap-1.5 ml-auto flex-wrap shrink-0">
        {/* Selected Country Context Pill */}
        {selectedCountryCode && (
          <div className="h-8 px-3 rounded-full bg-[#252728] border border-amber-400/50 flex items-center gap-1.5 text-[11px] shrink-0">
            <span className="font-bold text-amber-300">
              {selectedCountryName || getCountryDisplayName(selectedCountryCode)}
              {selectedRank !== null ? ` #${selectedRank}` : ""}
            </span>
            {selectedCrmExport && (
              <span
                className="font-semibold tabular-nums"
                style={{ color: ourSalesColor }}
              >
                · {selectedCrmExport.dealCount}
              </span>
            )}
            <button
              type="button"
              onClick={() => onOpenPickCompanies(selectedCountryCode)}
              className="inline-flex items-center gap-0.5 text-[#C7F33C] hover:underline font-semibold cursor-pointer"
              title="Browse importers in this country"
            >
              <Plus className="w-3 h-3" />
              <span>Pick</span>
            </button>
            {onOpenCountryInsights && (
              <button
                type="button"
                onClick={() => onOpenCountryInsights(selectedCountryCode)}
                className="p-0.5 text-slate-400 hover:text-[#C7F33C] cursor-pointer"
                title={`Open ${selectedCountryCode} Country Insights`}
                aria-label={`Open ${selectedCountryCode} Country Insights`}
              >
                <ExternalLink className="w-3 h-3" />
              </button>
            )}
            <button
              type="button"
              onClick={onToggleEditGoal}
              className={`p-0.5 cursor-pointer ${
                isEditingGoal
                  ? "text-[#C7F33C]"
                  : "text-slate-400 hover:text-slate-100"
              }`}
              title={`Edit ${selectedCountryCode} goal`}
              aria-label={`Edit ${selectedCountryCode} goal`}
            >
              <Pencil className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={onClearSelectedCountry}
              className="p-0.5 text-slate-400 hover:text-slate-100 cursor-pointer"
              title="Clear country filter"
              aria-label="Clear country filter"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        )}

        {/* HS Category Filter Pill */}
        <div className="h-8 px-3 rounded-full bg-[#252728] border border-[#3A3B3C] hover:border-[#4E4F50] flex items-center shrink-0 transition-colors">
          <select
            aria-label="Filter Thailand export ranking by product category"
            value={selectedHsCode}
            onChange={(e) => onChangeHsCode(e.target.value)}
            className="bg-transparent text-[11.5px] font-medium text-slate-200 hover:text-[#C7F33C] focus:text-[#C7F33C] outline-none cursor-pointer max-w-[165px]"
          >
            {EXPORT_HS_OPTIONS.map((opt) => (
              <option
                key={opt.code}
                value={opt.code}
                className="bg-[#252728] text-slate-100"
              >
                {opt.code === "ALL" ? "All Categories (9 HS)" : opt.label}
              </option>
            ))}
          </select>
        </div>

        {/* Our Sales Border Toggle + Color Swatch Pill */}
        <div className="h-8 px-2.5 rounded-full bg-[#252728] border border-[#3A3B3C] hover:border-[#4E4F50] flex items-center gap-2 shrink-0 transition-colors">
          <button
            type="button"
            role="switch"
            aria-checked={showOurExports}
            onClick={onToggleOurExports}
            className="inline-flex items-center gap-1.5 text-[11.5px] font-medium cursor-pointer group"
            title="Highlight borders of countries with WON sales (linked with Dashboard)"
          >
            <span
              className="relative inline-flex h-3.5 w-6 items-center rounded-full transition-colors"
              style={{
                backgroundColor: showOurExports ? ourSalesColor : "#3A3B3C",
              }}
            >
              <span
                className={`inline-block h-2.5 w-2.5 transform rounded-full transition-transform ${
                  showOurExports
                    ? "translate-x-3 bg-[#1C1C1D]"
                    : "translate-x-0.5 bg-slate-400"
                }`}
              />
            </span>
            <span
              className="tabular-nums hidden sm:inline"
              style={{ color: showOurExports ? ourSalesColor : undefined }}
            >
              <span
                className={
                  showOurExports
                    ? ""
                    : "text-slate-300 group-hover:text-slate-100"
                }
              >
                Sales ({ourExportsCount})
              </span>
            </span>
          </button>

          <div ref={colorMenuRef} className="relative flex items-center">
            <button
              type="button"
              onClick={() => setIsColorMenuOpen((v) => !v)}
              className="w-4 h-4 rounded-full border border-[#4E4F50] hover:border-slate-200 flex items-center justify-center cursor-pointer"
              title="Change Our Sales border highlight color"
              aria-label="Choose Our Sales border color"
            >
              <span
                className="w-2.5 h-2.5 rounded-full"
                style={{ backgroundColor: ourSalesColor }}
              />
            </button>

            {isColorMenuOpen && (
              <div className="absolute right-0 top-7 z-30 rounded-xl border border-[#4E4F50] bg-[#1C1C1D] p-2.5 w-44 space-y-2">
                <div className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  <Palette className="w-3 h-3" />
                  <span>Border Color</span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {OUR_SALES_COLOR_PRESETS.map((preset) => {
                    const isActive =
                      ourSalesColor.toUpperCase() === preset.hex.toUpperCase();
                    return (
                      <button
                        key={preset.hex}
                        type="button"
                        onClick={() => {
                          onChangeOurSalesColor(preset.hex);
                          setIsColorMenuOpen(false);
                        }}
                        title={preset.label}
                        aria-label={`Select ${preset.label}`}
                        className={`w-5 h-5 rounded-full border-2 cursor-pointer ${
                          isActive ? "border-[#C7F33C]" : "border-transparent"
                        }`}
                        style={{ backgroundColor: preset.hex }}
                      />
                    );
                  })}
                  <label
                    className="w-5 h-5 rounded-full border border-dashed border-slate-400 hover:border-[#C7F33C] flex items-center justify-center cursor-pointer text-[10px] text-slate-300"
                    title="Custom color"
                  >
                    <span>+</span>
                    <input
                      type="color"
                      value={ourSalesColor}
                      onChange={(e) => onChangeOurSalesColor(e.target.value)}
                      className="sr-only"
                      aria-label="Pick custom border color"
                    />
                  </label>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Unread Replies Filter Pill */}
        <button
          type="button"
          onClick={onToggleUnreadReplies}
          title="Filter cards with unread customer replies"
          className={`h-8 px-2.5 rounded-full border inline-flex items-center gap-1.5 text-xs font-semibold tabular-nums transition-colors cursor-pointer shrink-0 ${
            onlyUnreadReplies
              ? "bg-[#C7F33C] border-[#C7F33C] text-black"
              : unreadRepliesCount > 0
                ? "bg-[#252728] border-[#C7F33C]/60 text-[#C7F33C] hover:bg-[#C7F33C]/10"
                : "bg-[#252728] border-[#3A3B3C] text-slate-400 hover:border-[#4E4F50] hover:text-slate-200"
          }`}
        >
          <MailCheck className="w-3.5 h-3.5 shrink-0" />
          <span>{unreadRepliesCount}</span>
        </button>

        {/* Map View Mode Switcher Pill (matching /pipeline view switcher) */}
        <div
          className="h-8 p-0.5 rounded-full bg-[#252728] border border-[#3A3B3C] flex items-center gap-0.5 shrink-0"
          role="tablist"
          aria-label="Map display mode"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mapViewMode === "world"}
            onClick={() => onChangeMapViewMode("world")}
            title="World Trade Map"
            aria-label="World Trade Map"
            className={`w-7 h-7 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
              mapViewMode === "world"
                ? "bg-[#3A3B3C] text-[#C7F33C]"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            <Globe className="w-3.5 h-3.5 shrink-0" />
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mapViewMode === "pins"}
            onClick={() => onChangeMapViewMode("pins")}
            title={`OpenFreeMap Locations (${mappedPinCount})`}
            aria-label="OpenFreeMap Locations"
            className={`w-7 h-7 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
              mapViewMode === "pins"
                ? "bg-[#3A3B3C] text-[#C7F33C]"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            <MapPin className="w-3.5 h-3.5 shrink-0" />
          </button>
        </div>

        {/* Map Collapse Circular Pill */}
        <button
          type="button"
          onClick={onToggleCollapsed}
          className="w-8 h-8 rounded-full bg-[#252728] border border-[#3A3B3C] hover:border-[#4E4F50] flex items-center justify-center text-slate-400 hover:text-slate-100 transition-colors cursor-pointer shrink-0"
          title={isCollapsed ? "Show Map" : "Hide Map"}
          aria-label={isCollapsed ? "Show Map" : "Hide Map"}
        >
          {isCollapsed ? (
            <ChevronDown className="w-3.5 h-3.5" />
          ) : (
            <ChevronUp className="w-3.5 h-3.5" />
          )}
        </button>

        {/* Manage & Integrations Circular Pill (matching /pipeline Manage & Filters) */}
        <button
          type="button"
          onClick={onOpenManage}
          className="relative w-8 h-8 rounded-full bg-[#252728] border border-[#3A3B3C] hover:border-[#4E4F50] flex items-center justify-center text-slate-300 hover:text-white transition-colors cursor-pointer shrink-0"
          title={
            gmailConnected
              ? "Manage & Integrations (Gmail connected, B/L CSV, MOC, API Keys)"
              : "Manage & Integrations (Connect Gmail, B/L CSV, MOC, API Keys)"
          }
          aria-label="Manage and Integrations"
        >
          <SlidersHorizontal className="w-3.5 h-3.5" />
          {!gmailConnected && (
            <span
              className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-amber-400"
              aria-hidden="true"
            />
          )}
        </button>

        {/* Signature Lime (+) Circular CTA (matching /pipeline CreateDealButton) */}
        <button
          type="button"
          onClick={onOpenAddCompany}
          className="w-8 h-8 rounded-full bg-[#C7F33C] hover:bg-[#b5dc35] text-black flex items-center justify-center transition-colors cursor-pointer shrink-0"
          title="Add new company"
          aria-label="Add new company"
        >
          <Plus className="w-4 h-4 stroke-[2.5]" />
        </button>
      </div>
    </div>
  );
});
