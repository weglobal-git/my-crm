"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronUp,
  Globe,
  Loader2,
  Mail,
  MailCheck,
  MapPin,
  Palette,
  Pencil,
  Plus,
  RefreshCw,
  Unplug,
  X,
} from "lucide-react";
import type {
  GmailConnectionStatusDto,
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
  activeTrackedCount: number;
  marketCount: number;
  unreadRepliesCount: number;
  onSwitchMode: (next: "tracking" | "markets") => void;
  gmailStatus: GmailConnectionStatusDto;
  onlyUnreadReplies: boolean;
  isSyncingGmail: boolean;
  onToggleUnreadReplies: () => void;
  onSyncGmailReplies: () => Promise<void>;
  onDisconnectGmail: () => Promise<void>;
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
  onOpenAddCompany: () => void;
  onClearSelectedCountry: () => void;
}

/**
 * Unified single-row compact top bar for /plan:
 * Mode Tabs | Map Toggle & HS Filter | Selected Country | Our Sales | Replies & Gmail Sync | Collapse
 */
export const TrackingMapToolbar = React.memo(function TrackingMapToolbar({
  mode,
  activeTrackedCount,
  marketCount,
  unreadRepliesCount,
  onSwitchMode,
  gmailStatus,
  onlyUnreadReplies,
  isSyncingGmail,
  onToggleUnreadReplies,
  onSyncGmailReplies,
  onDisconnectGmail,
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
  onOpenAddCompany,
  onClearSelectedCountry,
}: TrackingMapToolbarProps) {
  const [isColorMenuOpen, setIsColorMenuOpen] = useState(false);
  const [showGmailHint, setShowGmailHint] = useState(false);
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
    <div className="flex items-center justify-between gap-2 border-b border-[#3A3B3C]/70 min-h-[34px] text-xs px-2">
      {/* Left: Mode Tabs + Map Mode + HS Category + Selected Country */}
      <div className="flex items-center gap-3 min-w-0 overflow-x-auto hide-scrollbar">
        <div className="flex items-center gap-4 shrink-0">
          <button
            type="button"
            onClick={() => onSwitchMode("tracking")}
            className={`relative py-1.5 text-xs font-bold tracking-wide transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
              mode === "tracking"
                ? "text-slate-100"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            <span>Progress Tracking</span>
            <span className="text-[11px] font-semibold text-slate-400 tabular-nums">
              {activeTrackedCount}
            </span>
            {unreadRepliesCount > 0 && (
              <span className="w-1.5 h-1.5 rounded-full bg-[#C7F33C]" />
            )}
            {mode === "tracking" && (
              <span className="absolute bottom-0 left-0 right-0 h-[2px] bg-[#C7F33C] rounded-full" />
            )}
          </button>

          <button
            type="button"
            onClick={() => onSwitchMode("markets")}
            className={`relative py-1.5 text-xs font-bold tracking-wide transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
              mode === "markets"
                ? "text-slate-100"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            <span>Market Intelligence</span>
            <span className="text-[11px] font-semibold text-slate-400 tabular-nums">
              {marketCount}
            </span>
            {mode === "markets" && (
              <span className="absolute bottom-0 left-0 right-0 h-[2px] bg-[#C7F33C] rounded-full" />
            )}
          </button>
        </div>

        <span aria-hidden="true" className="h-3.5 w-px bg-[#3A3B3C] shrink-0" />

        {/* Compact Icon Map Toggle */}
        <div
          className="inline-flex items-center bg-[#1C1C1D] p-0.5 rounded-md text-[11px] shrink-0"
          role="tablist"
          aria-label="Map display mode"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mapViewMode === "world"}
            onClick={() => onChangeMapViewMode("world")}
            title="World Trade Map"
            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded font-semibold transition-colors cursor-pointer ${
              mapViewMode === "world"
                ? "bg-[#3A3B3C] text-[#C7F33C]"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            <Globe className="w-3 h-3" />
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mapViewMode === "pins"}
            onClick={() => onChangeMapViewMode("pins")}
            title={`OpenFreeMap Locations (${mappedPinCount})`}
            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded font-semibold transition-colors cursor-pointer ${
              mapViewMode === "pins"
                ? "bg-[#3A3B3C] text-[#C7F33C]"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            <MapPin className="w-3 h-3" />
            {mappedPinCount > 0 && (
              <span className="text-[10px] tabular-nums">{mappedPinCount}</span>
            )}
          </button>
        </div>

        {/* Compact HS Category Select */}
        <select
          aria-label="Filter Thailand export ranking by product category"
          value={selectedHsCode}
          onChange={(e) => onChangeHsCode(e.target.value)}
          className="h-6 bg-transparent text-[11px] font-medium text-slate-300 hover:text-[#C7F33C] focus:text-[#C7F33C] outline-none cursor-pointer max-w-[165px] shrink-0"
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

        {/* Inline Selected Country Context */}
        {selectedCountryCode && (
          <div className="flex items-center gap-1.5 text-[11px] shrink-0">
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
            <button
              type="button"
              onClick={onToggleEditGoal}
              className={`inline-flex items-center gap-0.5 font-semibold cursor-pointer ${
                isEditingGoal ? "text-[#C7F33C]" : "text-slate-400 hover:text-slate-100"
              }`}
              title={`Edit ${selectedCountryCode} goal`}
            >
              <Pencil className="w-2.5 h-2.5" />
            </button>
            <button
              type="button"
              onClick={onClearSelectedCountry}
              className="text-slate-400 hover:text-slate-200 cursor-pointer"
              title="Clear country filter"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        )}
      </div>

      {/* Right: Our Sales + Replies + Gmail Sync + Map Collapse */}
      <div className="flex items-center gap-2.5 pb-0.5 shrink-0">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            role="switch"
            aria-checked={showOurExports}
            onClick={onToggleOurExports}
            className="inline-flex items-center gap-1.5 text-[11px] font-medium cursor-pointer group"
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
                  showOurExports ? "" : "text-slate-400 group-hover:text-slate-200"
                }
              >
                Sales ({ourExportsCount})
              </span>
            </span>
          </button>

          <div ref={colorMenuRef} className="relative">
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
              <div className="absolute right-0 top-6 z-30 rounded-xl border border-[#4E4F50] bg-[#1C1C1D] p-2.5 w-44 space-y-2">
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

        <span aria-hidden="true" className="h-3.5 w-px bg-[#3A3B3C]" />

        {/* Unread Replies Filter */}
        <button
          type="button"
          onClick={onToggleUnreadReplies}
          title="Filter cards with unread customer replies"
          className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[11px] font-semibold transition-colors cursor-pointer ${
            onlyUnreadReplies
              ? "bg-[#C7F33C] text-black"
              : unreadRepliesCount > 0
                ? "text-[#C7F33C] hover:bg-[#3A3B3C]"
                : "text-slate-400 hover:text-slate-200 hover:bg-[#3A3B3C]"
          }`}
        >
          <MailCheck className="w-3 h-3" />
          <span className="tabular-nums">{unreadRepliesCount}</span>
        </button>

        {/* Gmail Sync / Connect */}
        {gmailStatus.connected ? (
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => void onSyncGmailReplies()}
              disabled={isSyncingGmail}
              title={
                gmailStatus.emailAddress
                  ? `Connected: ${gmailStatus.emailAddress} — click to sync replies`
                  : "Sync Gmail replies"
              }
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#3A3B3C] hover:bg-[#4E4F50] text-[#C7F33C] text-[11px] font-semibold transition-colors cursor-pointer disabled:opacity-50"
            >
              {isSyncingGmail ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <RefreshCw className="w-3 h-3" />
              )}
              <span>{isSyncingGmail ? "Syncing" : "Sync"}</span>
            </button>
            <button
              type="button"
              onClick={() => void onDisconnectGmail()}
              className="p-0.5 rounded text-slate-500 hover:text-rose-400 cursor-pointer"
              title={
                gmailStatus.emailAddress
                  ? `Disconnect ${gmailStatus.emailAddress}`
                  : "Disconnect Gmail"
              }
              aria-label="Disconnect Gmail"
            >
              <Unplug className="w-3 h-3" />
            </button>
          </div>
        ) : (
          <div className="relative flex items-center gap-1.5">
            <a
              href="/api/plan/gmail/auth"
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#3A3B3C] hover:bg-[#4E4F50] text-[#C7F33C] text-[11px] font-semibold transition-colors"
            >
              <Mail className="w-3 h-3" />
              <span>Gmail</span>
            </a>
            <button
              type="button"
              onClick={() => setShowGmailHint((v) => !v)}
              className="text-[10.5px] text-slate-500 hover:text-slate-200 cursor-pointer"
            >
              ?
            </button>
            {showGmailHint && (
              <div className="absolute right-0 top-7 z-30 w-72 rounded-xl border border-[#4E4F50] bg-[#1C1C1D] p-3 text-[11px] text-slate-300 space-y-1.5">
                <div className="font-bold text-slate-100">Gmail Redirect URI</div>
                <code className="block break-all rounded bg-[#252728] px-2 py-1 text-[10px] text-[#C7F33C] select-all">
                  {gmailStatus.redirectUriHint}
                </code>
                <p className="text-[10px] text-slate-400">
                  Add this URI in Google Cloud Console with Gmail API enabled.
                </p>
              </div>
            )}
          </div>
        )}

        {/* Map Collapse Icon */}
        <button
          type="button"
          onClick={onToggleCollapsed}
          className="p-0.5 text-slate-400 hover:text-slate-100 cursor-pointer"
          title={isCollapsed ? "Show Map" : "Hide Map"}
          aria-label={isCollapsed ? "Show Map" : "Hide Map"}
        >
          {isCollapsed ? (
            <ChevronDown className="w-3.5 h-3.5" />
          ) : (
            <ChevronUp className="w-3.5 h-3.5" />
          )}
        </button>

        {/* Add New Company (+) */}
        <button
          type="button"
          onClick={onOpenAddCompany}
          className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-[#C7F33C] hover:bg-[#b5dc35] text-black transition-colors cursor-pointer shrink-0"
          title="Add new company"
          aria-label="Add new company"
        >
          <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
        </button>
      </div>
    </div>
  );
});
