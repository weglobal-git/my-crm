"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import dynamic from "next/dynamic";
import { Globe, MapPin, X } from "lucide-react";
import { WORLD_MAP_FEATURES } from "@/lib/data/world-map-paths";
import type { ExportCountryRadarRow } from "@/lib/plan/plan-snapshot";
import type {
  TrackingCountrySummaryDto,
  TrackingCrmCountryDto,
  TrackingMocCountryRankDto,
} from "@/lib/plan/core/tracking-types";
import { EXPORT_HS_OPTIONS, getCountryDisplayName } from "@/lib/plan/constants";
import { getCountrySeaPorts } from "@/lib/plan/core/country-ports";
import type { ExportMapPin } from "../ExportLocationMap";
import { TrackingMapGoalPopover } from "./TrackingMapGoalPopover";
import {
  OUR_SALES_COLOR_PRESETS,
  TrackingMapToolbar,
  type MapTopLimit,
  type MapViewMode,
} from "./TrackingMapToolbar";
import {
  TrackingMapCountryList,
  type RankedCountryListItem,
} from "./TrackingMapCountryList";
import { TrackingWorldSvgCanvas } from "./TrackingWorldSvgCanvas";

const ExportLocationMap = dynamic(
  () => import("../ExportLocationMap").then((m) => m.ExportLocationMap),
  {
    ssr: false,
    loading: () => (
      <div className="w-full h-full rounded-xl bg-[#1E1F21] flex items-center justify-center text-xs text-slate-500 animate-pulse">
        Loading OpenFreeMap...
      </div>
    ),
  }
);

interface TrackingWorldMapProps {
  mode: "tracking" | "markets";
  unreadRepliesCount: number;
  onSwitchMode: (next: "tracking" | "markets") => void;
  onHoverMarketsTab?: () => void;
  gmailConnected: boolean;
  onlyUnreadReplies: boolean;
  onToggleUnreadReplies: () => void;
  targetYear: number;
  onChangeTargetYear: (year: number) => void;
  selectedHsCode: string;
  onChangeHsCode: (hsCode: string) => void;
  mocCountries: ExportCountryRadarRow[];
  mocRankingsByHs: Record<string, TrackingMocCountryRankDto[]>;
  countrySummaries: Record<string, TrackingCountrySummaryDto>;
  crmExportedCountries: TrackingCrmCountryDto[];
  selectedCountryCode: string | null;
  onSelectCountry: (countryCode: string | null) => void;
  onSaveCountryTarget: (payload: {
    countryCode: string;
    year: number;
    outreachQuota: number;
    distributorTarget: number;
    revenueTargetThb: number;
  }) => Promise<void>;
  onOpenPickCompanies: (countryCode: string) => void;
  onOpenCountryInsights?: (countryCode: string) => void;
  inboxUnrepliedCount?: number;
  onOpenInbox?: () => void;
  onOpenManage: () => void;
  onOpenAddCompany: () => void;
  locationPins: ExportMapPin[];
  totalPinsPoolCount: number;
  hoveredPinId?: string | null;
  selectedPinId?: string | null;
  onSelectPin?: (id: string) => void;
  onHoverPin?: (id: string | null) => void;
}

const BORDER_COLOR_STORAGE_KEY = "plan_our_sales_border_color";
const DEFAULT_OUR_SALES_COLOR = OUR_SALES_COLOR_PRESETS[0].hex;

function computeRankShadeAlpha(rank: number, totalVisible: number): number {
  if (totalVisible <= 1) return 1;
  const clampedRank = Math.min(Math.max(rank, 1), totalVisible);
  const t = 1 - (clampedRank - 1) / (totalVisible - 1);
  return Number((0.16 + 0.84 * Math.pow(t, 1.15)).toFixed(2));
}

/**
 * Shared Fixed-Height Map Section (h-[310px] locked across BOTH World SVG and OpenFreeMap)
 * paired with the borderless right-side Country List. Stays pinned above the scrollable
 * Kanban Board (Progress Tracking) or Company Table (Market Intelligence).
 */
export const TrackingWorldMap = React.memo(function TrackingWorldMap({
  mode,
  unreadRepliesCount,
  onSwitchMode,
  onHoverMarketsTab,
  gmailConnected,
  onlyUnreadReplies,
  onToggleUnreadReplies,
  targetYear,
  onChangeTargetYear,
  selectedHsCode,
  onChangeHsCode,
  mocCountries,
  mocRankingsByHs,
  countrySummaries,
  crmExportedCountries,
  selectedCountryCode,
  onSelectCountry,
  onSaveCountryTarget,
  onOpenPickCompanies,
  onOpenCountryInsights,
  inboxUnrepliedCount = 0,
  onOpenInbox,
  onOpenManage,
  onOpenAddCompany,
  locationPins,
  totalPinsPoolCount,
  hoveredPinId = null,
  selectedPinId = null,
  onSelectPin,
  onHoverPin,
}: TrackingWorldMapProps) {
  const [mapViewMode, setMapViewMode] = useState<MapViewMode>("world");
  const [hoveredCountryCode, setHoveredCountryCode] = useState<string | null>(
    null
  );
  const [topLimit, setTopLimit] = useState<MapTopLimit>(30);
  const [showOurExports, setShowOurExports] = useState(false);
  const [ourSalesColor, setOurSalesColor] = useState<string>(
    DEFAULT_OUR_SALES_COLOR
  );

  useEffect(() => {
    if (typeof window === "undefined") return;
    const saved = window.localStorage.getItem(BORDER_COLOR_STORAGE_KEY);
    if (
      saved &&
      /^#[0-9a-fA-F]{6}$/.test(saved) &&
      saved !== DEFAULT_OUR_SALES_COLOR
    ) {
      queueMicrotask(() => setOurSalesColor(saved));
    }
  }, []);
  const [isCollapsed, setIsCollapsed] = useState(false);
  const [isEditingGoal, setIsEditingGoal] = useState(false);
  const [isWorldExpanded, setIsWorldExpanded] = useState(false);

  useEffect(() => {
    if (!isWorldExpanded) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        setIsWorldExpanded(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown, { capture: true });
    return () =>
      window.removeEventListener("keydown", handleKeyDown, { capture: true });
  }, [isWorldExpanded]);

  const handleChangeOurSalesColor = useCallback((hex: string) => {
    setOurSalesColor(hex);
    if (typeof window !== "undefined") {
      window.localStorage.setItem(BORDER_COLOR_STORAGE_KEY, hex);
    }
  }, []);

  const companyCountMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const c of mocCountries) {
      const code = c.countryCode.toUpperCase();
      if (c.importerLeadsCount > 0) {
        map.set(code, c.importerLeadsCount);
      }
    }
    return map;
  }, [mocCountries]);

  const {
    visibleTopMap,
    allRankedMap,
    rankedCountries,
    selectableCountries,
  } = useMemo(() => {
    const hsSource = mocRankingsByHs[selectedHsCode];
    const baseList: TrackingMocCountryRankDto[] =
      hsSource && hsSource.length > 0
        ? hsSource
        : mocCountries
            .filter(
              (c) =>
                c.countryCode.toUpperCase() !== "TH" && c.thExportYtdThb > 0
            )
            .map((c) => ({
              countryCode: c.countryCode.toUpperCase(),
              countryName: c.countryName || getCountryDisplayName(c.countryCode),
              thExportYtdThb: c.thExportYtdThb,
            }));

    const allSorted = [...baseList]
      .filter((c) => c.countryCode.toUpperCase() !== "TH" && c.thExportYtdThb > 0)
      .sort((a, b) => b.thExportYtdThb - a.thExportYtdThb);

    const allMap = new Map<
      string,
      { rank: number; thExportYtdThb: number; countryName: string }
    >();
    allSorted.forEach((row, idx) => {
      const code = row.countryCode.toUpperCase();
      allMap.set(code, {
        rank: idx + 1,
        thExportYtdThb: row.thExportYtdThb,
        countryName: row.countryName || getCountryDisplayName(code),
      });
    });

    const sliced =
      topLimit === "ALL" ? allSorted : allSorted.slice(0, topLimit);
    const totalVisible = sliced.length;

    const visMap = new Map<
      string,
      { rank: number; shadeAlpha: number; countryName: string }
    >();
    const listItems: RankedCountryListItem[] = [];

    sliced.forEach((row, idx) => {
      const code = row.countryCode.toUpperCase();
      const name = row.countryName || getCountryDisplayName(code);
      const rank = idx + 1;
      const shadeAlpha = computeRankShadeAlpha(rank, totalVisible);
      visMap.set(code, { rank, shadeAlpha, countryName: name });
      listItems.push({
        code,
        name,
        rank,
        shadeAlpha,
        thExportYtdThb: row.thExportYtdThb,
        companyCount: companyCountMap.get(code) || 0,
      });
    });

    const selectable = allSorted.slice(0, 50).map((row, idx) => {
      const code = row.countryCode.toUpperCase();
      return {
        code,
        name: `#${idx + 1} ${row.countryName || getCountryDisplayName(code)}`,
      };
    });

    return {
      visibleTopMap: visMap,
      allRankedMap: allMap,
      rankedCountries: listItems,
      selectableCountries: selectable,
    };
  }, [mocCountries, mocRankingsByHs, selectedHsCode, topLimit, companyCountMap]);

  const crmExportMap = useMemo(() => {
    const map = new Map<string, TrackingCrmCountryDto>();
    for (const item of crmExportedCountries) {
      const code = item.countryCode.toUpperCase();
      if (code === "TH") continue;
      map.set(code, { ...item, countryCode: code });
    }
    return map;
  }, [crmExportedCountries]);

  const selectedCodeUpper = selectedCountryCode?.toUpperCase() || null;
  const selectedTopInfo = selectedCodeUpper
    ? allRankedMap.get(selectedCodeUpper) ?? null
    : null;
  const selectedSummary = selectedCodeUpper
    ? countrySummaries[selectedCodeUpper] ?? null
    : null;
  const selectedCrmExport = selectedCodeUpper
    ? crmExportMap.get(selectedCodeUpper) ?? null
    : null;
  const selectedCountryDisplayName = selectedCodeUpper
    ? selectedTopInfo?.countryName ||
      selectedCrmExport?.countryName ||
      getCountryDisplayName(selectedCodeUpper)
    : null;

  const activeSeaPorts = useMemo(
    () => (selectedCodeUpper ? getCountrySeaPorts(selectedCodeUpper) : []),
    [selectedCodeUpper]
  );

  const ourExportFeatures = useMemo(
    () =>
      showOurExports
        ? WORLD_MAP_FEATURES.filter((f) => crmExportMap.has(f.id))
        : [],
    [showOurExports, crmExportMap]
  );

  const goalDefaultCode =
    selectedCodeUpper || selectableCountries[0]?.code || "PH";

  return (
    <section
      aria-label="Export target world map"
      className="w-full shrink-0 space-y-1.5"
    >
      {/* 1. Pipeline-Style Floating Pill Top Bar */}
      <TrackingMapToolbar
        mode={mode}
        unreadRepliesCount={unreadRepliesCount}
        onSwitchMode={onSwitchMode}
        onHoverMarketsTab={onHoverMarketsTab}
        gmailConnected={gmailConnected}
        onlyUnreadReplies={onlyUnreadReplies}
        onToggleUnreadReplies={onToggleUnreadReplies}
        mapViewMode={mapViewMode}
        onChangeMapViewMode={setMapViewMode}
        mappedPinCount={locationPins.length}
        selectedHsCode={selectedHsCode}
        onChangeHsCode={onChangeHsCode}
        selectedCountryCode={selectedCodeUpper}
        selectedRank={selectedTopInfo?.rank ?? null}
        selectedCountryName={selectedCountryDisplayName}
        selectedSummary={selectedSummary}
        selectedCrmExport={selectedCrmExport}
        showOurExports={showOurExports}
        ourExportsCount={crmExportMap.size}
        ourSalesColor={ourSalesColor}
        onChangeOurSalesColor={handleChangeOurSalesColor}
        isEditingGoal={isEditingGoal}
        isCollapsed={isCollapsed}
        onToggleOurExports={() => setShowOurExports((prev) => !prev)}
        onToggleEditGoal={() => setIsEditingGoal((prev) => !prev)}
        onToggleCollapsed={() => setIsCollapsed((prev) => !prev)}
        onOpenPickCompanies={onOpenPickCompanies}
        onOpenCountryInsights={onOpenCountryInsights}
        inboxUnrepliedCount={inboxUnrepliedCount}
        onOpenInbox={onOpenInbox}
        onOpenManage={onOpenManage}
        onOpenAddCompany={onOpenAddCompany}
        onClearSelectedCountry={() => onSelectCountry(null)}
      />

      {isEditingGoal && (
        <TrackingMapGoalPopover
          key={`${goalDefaultCode}-${targetYear}`}
          initialCountryCode={goalDefaultCode}
          countrySummaries={countrySummaries}
          targetYear={targetYear}
          onChangeTargetYear={onChangeTargetYear}
          allSelectableCountries={selectableCountries}
          onSave={onSaveCountryTarget}
          onClose={() => setIsEditingGoal(false)}
        />
      )}

      {/* 2. Strictly Fixed-Height Map (48vh locked across BOTH World SVG & OpenFreeMap) + Right List */}
      {!isCollapsed && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch px-2">
          <div className="lg:col-span-9 h-[48vh] min-h-[380px] max-h-[520px] relative overflow-hidden">
            {mapViewMode === "pins" ? (
              locationPins.length > 0 ? (
                <ExportLocationMap
                  mode="multi"
                  pins={locationPins}
                  ports={activeSeaPorts}
                  hoveredId={hoveredPinId}
                  selectedId={selectedPinId}
                  onSelectPin={onSelectPin}
                  onHoverPin={onHoverPin}
                  totalImportersCount={totalPinsPoolCount}
                  countryName={selectedCountryDisplayName}
                  className="!h-full !rounded-xl !border-0"
                />
              ) : (
                <div className="w-full h-full rounded-xl bg-[#1E1F21] flex flex-col items-center justify-center gap-2 text-center px-4">
                  <MapPin className="w-5 h-5 text-slate-600" />
                  <p className="text-xs text-slate-400">
                    {selectedCountryDisplayName
                      ? `No mapped company coordinates in ${selectedCountryDisplayName} yet.`
                      : "No mapped company coordinates in this view yet."}
                  </p>
                  <button
                    type="button"
                    onClick={() => setMapViewMode("world")}
                    className="text-[11px] font-semibold text-[#C7F33C] hover:underline cursor-pointer"
                  >
                    Switch back to World Map
                  </button>
                </div>
              )
            ) : (
              <TrackingWorldSvgCanvas
                visibleTopMap={visibleTopMap}
                allRankedMap={allRankedMap}
                companyCountMap={companyCountMap}
                crmExportMap={crmExportMap}
                ourExportFeatures={ourExportFeatures}
                countrySummaries={countrySummaries}
                showOurExports={showOurExports}
                ourSalesColor={ourSalesColor}
                selectedCodeUpper={selectedCodeUpper}
                hoveredCountryCode={hoveredCountryCode}
                onHoverCountry={setHoveredCountryCode}
                onSelectCountry={onSelectCountry}
                onRequestExpand={() => setIsWorldExpanded(true)}
              />
            )}
          </div>

          {/* Right: Borderless Country List strictly matched to h-[310px] */}
          <div className="lg:col-span-3 min-w-0">
            <TrackingMapCountryList
              topLimit={topLimit}
              onChangeTopLimit={setTopLimit}
              rankedCountries={rankedCountries}
              crmExportMap={crmExportMap}
              showOurExports={showOurExports}
              ourSalesColor={ourSalesColor}
              selectedCountryCode={selectedCodeUpper}
              hoveredCountryCode={hoveredCountryCode}
              onSelectCountry={onSelectCountry}
              onHoverCountry={setHoveredCountryCode}
            />
          </div>
        </div>
      )}

      {/* Near-Fullscreen World Trade Map Modal (96vw x 94vh) */}
      {isWorldExpanded &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            className="fixed inset-0 z-[150] bg-black/75 backdrop-blur-sm flex items-center justify-center p-2 sm:p-3"
            onClick={() => setIsWorldExpanded(false)}
          >
            <div
              className="w-[96vw] h-[94vh] bg-[#252728] border border-[#4E4F50] rounded-2xl overflow-hidden flex flex-col"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between gap-3 px-4 py-2 border-b border-[#1C1C1D] bg-[#252728] shrink-0 flex-wrap">
                <div className="flex items-center gap-2.5 min-w-0">
                  <Globe className="w-4 h-4 text-[#C7F33C] shrink-0" />
                  <h3 className="text-sm font-bold text-slate-100 truncate">
                    {selectedCountryDisplayName
                      ? `${selectedCountryDisplayName} — Thailand Export World Map`
                      : "Thailand Export World Map"}
                  </h3>
                  {selectedCodeUpper && (
                    <button
                      type="button"
                      onClick={() => onSelectCountry(null)}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 text-[11px] font-semibold hover:bg-amber-500/25 cursor-pointer"
                    >
                      <span>{selectedCodeUpper}</span>
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <div className="h-7 px-2.5 rounded-full bg-[#1C1C1D] border border-[#3A3B3C] flex items-center">
                    <select
                      aria-label="Filter Thailand export ranking by product category"
                      value={selectedHsCode}
                      onChange={(e) => onChangeHsCode(e.target.value)}
                      className="bg-transparent text-[11px] font-medium text-slate-200 outline-none cursor-pointer max-w-[180px]"
                    >
                      {EXPORT_HS_OPTIONS.map((opt) => (
                        <option
                          key={opt.code}
                          value={opt.code}
                          className="bg-[#252728] text-slate-100"
                        >
                          {opt.code === "ALL"
                            ? "All Categories (9 HS)"
                            : opt.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <button
                    type="button"
                    role="switch"
                    aria-checked={showOurExports}
                    onClick={() => setShowOurExports((prev) => !prev)}
                    className="h-7 px-2.5 rounded-full bg-[#1C1C1D] border border-[#3A3B3C] inline-flex items-center gap-1.5 text-[11px] font-medium cursor-pointer"
                  >
                    <span
                      className="relative inline-flex h-3 w-5 items-center rounded-full transition-colors"
                      style={{
                        backgroundColor: showOurExports
                          ? ourSalesColor
                          : "#3A3B3C",
                      }}
                    >
                      <span
                        className={`inline-block h-2 w-2 transform rounded-full transition-transform ${
                          showOurExports
                            ? "translate-x-2.5 bg-[#1C1C1D]"
                            : "translate-x-0.5 bg-slate-400"
                        }`}
                      />
                    </span>
                    <span
                      style={{
                        color: showOurExports ? ourSalesColor : undefined,
                      }}
                      className={showOurExports ? "" : "text-slate-300"}
                    >
                      Sales ({crmExportMap.size})
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setIsWorldExpanded(false)}
                    className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-lg bg-[#3A3B3C] border border-[#4E4F50] text-xs font-semibold text-slate-200 hover:text-white hover:border-slate-400 transition-colors cursor-pointer shrink-0"
                    aria-label="Close expanded world map"
                  >
                    <X className="w-3.5 h-3.5" />
                    <span>Close</span>
                  </button>
                </div>
              </div>

              <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-4 p-4 overflow-hidden">
                <div className="lg:col-span-9 h-full min-h-0 relative overflow-hidden">
                  <TrackingWorldSvgCanvas
                    visibleTopMap={visibleTopMap}
                    allRankedMap={allRankedMap}
                    companyCountMap={companyCountMap}
                    crmExportMap={crmExportMap}
                    ourExportFeatures={ourExportFeatures}
                    countrySummaries={countrySummaries}
                    showOurExports={showOurExports}
                    ourSalesColor={ourSalesColor}
                    selectedCodeUpper={selectedCodeUpper}
                    hoveredCountryCode={hoveredCountryCode}
                    onHoverCountry={setHoveredCountryCode}
                    onSelectCountry={onSelectCountry}
                  />
                </div>
                <div className="lg:col-span-3 h-full min-h-0 overflow-hidden border-l border-[#3A3B3C]/50 pl-4">
                  <TrackingMapCountryList
                    topLimit={topLimit}
                    onChangeTopLimit={setTopLimit}
                    rankedCountries={rankedCountries}
                    crmExportMap={crmExportMap}
                    showOurExports={showOurExports}
                    ourSalesColor={ourSalesColor}
                    selectedCountryCode={selectedCodeUpper}
                    hoveredCountryCode={hoveredCountryCode}
                    onSelectCountry={onSelectCountry}
                    onHoverCountry={setHoveredCountryCode}
                    heightClassName="h-full"
                  />
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}
    </section>
  );
});
