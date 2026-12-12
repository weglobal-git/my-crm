"use client";

import React, { useCallback, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { MapPin } from "lucide-react";
import { WORLD_MAP_FEATURES } from "@/lib/data/world-map-paths";
import type { ExportCountryRadarRow } from "@/lib/plan/plan-snapshot";
import type {
  GmailConnectionStatusDto,
  TrackingCountrySummaryDto,
  TrackingCrmCountryDto,
  TrackingMocCountryRankDto,
} from "@/lib/plan/core/tracking-types";
import { getCountryDisplayName } from "@/lib/plan/constants";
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
  const [ourSalesColor, setOurSalesColor] = useState<string>(() => {
    if (typeof window === "undefined") return DEFAULT_OUR_SALES_COLOR;
    const saved = window.localStorage.getItem(BORDER_COLOR_STORAGE_KEY);
    return saved && /^#[0-9a-fA-F]{6}$/.test(saved)
      ? saved
      : DEFAULT_OUR_SALES_COLOR;
  });
  const [isCollapsed, setIsCollapsed] = useState(false);
  const [isEditingGoal, setIsEditingGoal] = useState(false);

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
      {/* 1. Unified Single-Row Compact Top Bar */}
      <TrackingMapToolbar
        mode={mode}
        activeTrackedCount={activeTrackedCount}
        marketCount={marketCount}
        unreadRepliesCount={unreadRepliesCount}
        onSwitchMode={onSwitchMode}
        gmailStatus={gmailStatus}
        onlyUnreadReplies={onlyUnreadReplies}
        isSyncingGmail={isSyncingGmail}
        onToggleUnreadReplies={onToggleUnreadReplies}
        onSyncGmailReplies={onSyncGmailReplies}
        onDisconnectGmail={onDisconnectGmail}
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
    </section>
  );
});
