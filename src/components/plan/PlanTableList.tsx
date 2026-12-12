"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Copy,
  FileBarChart2,
  Flag,
  Globe,
  Loader2,
  MapPin,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Ship,
  SlidersHorizontal,
  Sparkles,
  Upload,
  X,
} from "lucide-react";
import type { CountryMarketConfig, MarketPlatform } from "@/lib/plan/constants";
import { estimateManualAiMinutes } from "@/lib/plan/core/country-report-types";
import type { ExportPlanSnapshot } from "@/lib/plan/plan-snapshot";

interface PlanTableListProps {
  country: string | null;
  selectedCountries: string[];
  activeCountryDrawerCode: string | null;
  countryConfig: CountryMarketConfig | null;
  hsCode: string;
  selectedHsCodes: string[];
  countries: ExportPlanSnapshot["countries"];
  importers: ExportPlanSnapshot["importers"];
  listings: ExportPlanSnapshot["listings"];
  aiTargetCountries?: string[];
  pendingAiTargetCodes?: Record<string, boolean>;
  activeFilterCount: number;
  isLoading: boolean;
  isScanning: boolean;
  isFetchingImporters: boolean;
  blApiConfigured: boolean;
  ukConfigured: boolean;
  apifyConfigured: boolean;
  searchApiConfigured: boolean;
  onOpenCountryDetail: (countryCode: string) => void;
  onOpenAddImporter?: (countryCode?: string) => void;
  onToggleAiTargetCountry?: (countryCode: string) => Promise<void>;
  onClearAiTargetCountries?: () => Promise<void>;
  onCopyMultiTargetAiPrompt?: () => void;
  onFetchSource: (action: string, overrideCountryCode?: string) => Promise<void>;
  onUploadBlCsv: (csvText: string) => Promise<void>;
  onScanNow: (
    platform: Exclude<MarketPlatform, "ALL">,
    options?: { mode?: "category" | "thai_footprint"; countryCode?: string }
  ) => Promise<void>;
  onOpenSettingsDrawer: () => void;
  onOpenBriefModal: (overrideCountryCode?: string) => void;
  naturalFlow?: boolean;
}

function fmtCompact(thb: number): string {
  if (thb <= 0) return "—";
  if (thb >= 1_000_000_000) return `฿${(thb / 1_000_000_000).toFixed(2)}B`;
  if (thb >= 1_000_000) return `฿${(thb / 1_000_000).toFixed(1)}M`;
  return `฿${(thb / 1_000).toFixed(0)}K`;
}

export const PlanTableList = React.memo(function PlanTableList({
  country,
  selectedCountries,
  activeCountryDrawerCode,
  countryConfig,
  hsCode,
  selectedHsCodes,
  countries,
  importers,
  listings,
  aiTargetCountries = [],
  pendingAiTargetCodes = {},
  activeFilterCount,
  isLoading,
  isScanning,
  isFetchingImporters,
  blApiConfigured,
  ukConfigured,
  apifyConfigured,
  searchApiConfigured,
  onOpenCountryDetail,
  onOpenAddImporter,
  onToggleAiTargetCountry,
  onClearAiTargetCountries,
  onCopyMultiTargetAiPrompt,
  onFetchSource,
  onUploadBlCsv,
  onScanNow,
  onOpenSettingsDrawer,
  onOpenBriefModal,
  naturalFlow = false,
}: PlanTableListProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [isSearchExpanded, setIsSearchExpanded] = useState(false);
  const [plusMenuOpen, setPlusMenuOpen] = useState(false);
  const [onlyAiTargets, setOnlyAiTargets] = useState(false);

  const aiTargetSet = useMemo(() => new Set(aiTargetCountries), [aiTargetCountries]);
  const effectiveOnlyAiTargets = onlyAiTargets && aiTargetCountries.length > 0;

  const searchInputRef = useRef<HTMLInputElement>(null);
  const searchBoxRef = useRef<HTMLDivElement>(null);
  const plusMenuRef = useRef<HTMLDivElement>(null);
  const blCsvRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isSearchExpanded) {
      const t = setTimeout(() => searchInputRef.current?.focus(), 40);
      return () => clearTimeout(t);
    }
  }, [isSearchExpanded]);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(e.target as Node) && !searchQuery.trim()) {
        setIsSearchExpanded(false);
      }
      if (plusMenuRef.current && !plusMenuRef.current.contains(e.target as Node)) {
        setPlusMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [searchQuery]);

  const importersByCountry = useMemo(() => {
    const m = new Map<string, ExportPlanSnapshot["importers"]>();
    for (const imp of importers) {
      const arr = m.get(imp.countryCode) || [];
      arr.push(imp);
      m.set(imp.countryCode, arr);
    }
    return m;
  }, [importers]);

  const listingsCountByCountry = useMemo(() => {
    const m = new Map<string, number>();
    for (const l of listings) {
      m.set(l.countryCode, (m.get(l.countryCode) || 0) + 1);
    }
    return m;
  }, [listings]);

  const q = searchQuery.trim().toLowerCase();
  const isNoneHs = selectedHsCodes.length === 1 && selectedHsCodes[0] === "__NONE__";
  const isNoneCountries = selectedCountries.length === 1 && selectedCountries[0] === "__NONE__";

  const countryRows = useMemo(() => {
    if (isNoneHs || isNoneCountries) return [];
    let scoped =
      selectedCountries.length > 0
        ? countries.filter((c) => selectedCountries.includes(c.countryCode))
        : countries;
    if (effectiveOnlyAiTargets) {
      scoped = scoped.filter((c) => aiTargetSet.has(c.countryCode));
    }
    const sorted = [...scoped].sort((a, b) => b.thExportYtdThb - a.thExportYtdThb);

    return sorted
      .map((c) => {
        const countryImps = importersByCountry.get(c.countryCode) || [];
        const marketCount = listingsCountByCountry.get(c.countryCode) ?? c.marketListingsCount ?? 0;
        const importerCount = countryImps.length > 0 ? countryImps.length : c.importerLeadsCount;

        if (!q) {
          return { country: c, importerCount, marketCount, matchedCompany: null as string | null };
        }
        const countryMatches =
          c.countryName.toLowerCase().includes(q) ||
          c.countryNameTh.toLowerCase().includes(q) ||
          c.countryCode.toLowerCase().includes(q);
        const matchingImp = countryImps.find((i) =>
          `${i.companyName} ${i.phone || ""} ${i.email || ""} ${i.website || ""}`
            .toLowerCase()
            .includes(q)
        );
        if (!countryMatches && !matchingImp) return null;
        return {
          country: c,
          importerCount,
          marketCount,
          matchedCompany: !countryMatches && matchingImp ? matchingImp.companyName : null,
        };
      })
      .filter(
        (
          row
        ): row is {
          country: ExportPlanSnapshot["countries"][number];
          importerCount: number;
          marketCount: number;
          matchedCompany: string | null;
        } => row !== null
      )
      .slice(0, 80);
  }, [
    countries,
    importersByCountry,
    listingsCountByCountry,
    q,
    selectedCountries,
    isNoneHs,
    isNoneCountries,
    effectiveOnlyAiTargets,
    aiTargetSet,
  ]);

  const totalScopedCount =
    isNoneHs || isNoneCountries
      ? 0
      : selectedCountries.length > 0
        ? countries.filter((c) => selectedCountries.includes(c.countryCode)).length
        : countries.length;

  const defaultScanPlatform: Exclude<MarketPlatform, "ALL"> = countryConfig?.amazonDomain
    ? "amazon"
    : "local_retail";

  const handleBlCsvChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    e.target.value = "";
    await onUploadBlCsv(text);
  };

  return (
    <div className={naturalFlow ? "w-full min-w-0 flex flex-col" : "flex-1 min-w-0 h-full flex flex-col overflow-hidden w-full"}>
      <div className={naturalFlow ? "pb-4 select-none" : "flex-1 min-h-0 overflow-y-auto pb-8 hide-scrollbar select-none pr-1"}>
        {/* Unified Sticky Top Header (100% matched with ProductCardList.tsx) */}
        <div className={`flex h-10 items-center justify-between mb-2 px-3 bg-[#252728] z-20 gap-2 ${naturalFlow ? "" : "sticky top-0"}`}>
          <div className="flex items-center gap-2 min-w-0">
            <span className="font-black text-xs uppercase text-slate-100 tracking-wider">
              EXPORT MARKETS
            </span>
            <span className="text-[11px] font-normal text-slate-400 tabular-nums">
              {totalScopedCount}
            </span>
            {aiTargetCountries.length > 0 ? (
              <div className="inline-flex items-center gap-1 min-w-0">
                <button
                  type="button"
                  onClick={() => setOnlyAiTargets((v) => !v)}
                  title={`Manual AI Research Scope (${aiTargetCountries.join(", ")}) — Click to ${effectiveOnlyAiTargets ? "show all countries" : "filter only AI targets"}`}
                  className={`inline-flex items-center gap-1.5 h-6 px-2.5 rounded-full border text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    effectiveOnlyAiTargets
                      ? "bg-[#C7F33C] border-[#C7F33C] text-black"
                      : "bg-[#242D16] border-[#688523] text-[#C7F33C] hover:border-[#C7F33C]"
                  }`}
                >
                  <Sparkles className="w-3 h-3 shrink-0" />
                  <span className="tabular-nums">AI Scope ({aiTargetCountries.length})</span>
                </button>
                {onCopyMultiTargetAiPrompt && (
                  <button
                    type="button"
                    onClick={onCopyMultiTargetAiPrompt}
                    title={`Copy Manual $0 AI Prompt for ${aiTargetCountries.join(", ")} (Est. ${estimateManualAiMinutes(aiTargetCountries.length).label} — keep laptop open while running)`}
                    className="inline-flex items-center gap-1 h-6 px-2.5 rounded-full bg-[#C7F33C] hover:bg-[#b5dc35] text-black text-[10px] font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Copy className="w-2.5 h-2.5 shrink-0" />
                    <span>
                      Copy AI Prompt ({estimateManualAiMinutes(aiTargetCountries.length).label})
                    </span>
                  </button>
                )}
                {onClearAiTargetCountries && (
                  <button
                    type="button"
                    onClick={() => {
                      setOnlyAiTargets(false);
                      void onClearAiTargetCountries();
                    }}
                    title="Clear all AI target countries"
                    aria-label="Clear all AI target countries"
                    className="h-6 px-1.5 rounded-full border border-[#3A3B3C] bg-[#252728] text-[10px] font-semibold text-slate-400 hover:text-rose-300 hover:border-rose-500/40 transition-colors cursor-pointer shrink-0"
                  >
                    Clear
                  </button>
                )}
              </div>
            ) : (
              <span
                title="Manual-Only Mode — Toggle ON target countries below, then click Copy AI Prompt (no background cron runs)"
                className="hidden sm:inline-flex items-center gap-1.5 h-6 px-2.5 rounded-full border border-[#3A3B3C] bg-[#1C1C1D] text-[11px] font-medium text-slate-400 whitespace-nowrap"
              >
                <span className="w-1.5 h-1.5 rounded-full bg-slate-500 shrink-0" />
                <span>Manual AI (0 targets)</span>
              </span>
            )}
            {isLoading && <Loader2 className="w-3.5 h-3.5 text-[#C7F33C] animate-spin shrink-0" />}
          </div>

          {/* Right Header Controls (Clean /product icon-only toolbar) */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {/* Expandable Circular Search (matches Country OR Importer Company) */}
            <div ref={searchBoxRef}>
              {!isSearchExpanded ? (
                <button
                  type="button"
                  aria-label="Search country or importer"
                  onClick={() => setIsSearchExpanded(true)}
                  className={`flex items-center justify-center w-8 h-8 rounded-full transition-all shrink-0 cursor-pointer ${
                    searchQuery.trim()
                      ? "bg-[#252728] border border-[#C7F33C] text-[#C7F33C]"
                      : "bg-[#3A3B3C] hover:bg-[#4E4F50] text-slate-300 hover:text-white"
                  }`}
                  title="Search country or importer company"
                >
                  <Search className="w-3.5 h-3.5" />
                </button>
              ) : (
                <div className="flex items-center h-8 bg-[#252728] border border-[#C7F33C] rounded-full py-1 pl-3 pr-1.5 gap-1.5 w-48 xl:w-56 shrink-0">
                  <Search className="w-3.5 h-3.5 text-[#C7F33C] shrink-0" />
                  <input
                    id="plan-table-search"
                    name="tableSearch"
                    ref={searchInputRef}
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Escape") {
                        setSearchQuery("");
                        setIsSearchExpanded(false);
                      }
                    }}
                    placeholder="Country or company..."
                    className="flex-1 bg-transparent border-none outline-none text-xs text-slate-100 placeholder:text-slate-400 min-w-0"
                  />
                  <button
                    type="button"
                    aria-label="Clear search"
                    onClick={() => {
                      setSearchQuery("");
                      setIsSearchExpanded(false);
                    }}
                    className="text-slate-400 hover:text-white cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>

            {/* Filters & MOC Settings */}
            <button
              type="button"
              aria-label="Filters and MOC Settings"
              onClick={onOpenSettingsDrawer}
              className={`flex w-8 h-8 rounded-full items-center justify-center border transition-all cursor-pointer relative shrink-0 ${
                activeFilterCount > 0
                  ? "bg-[#C7F33C]/10 border-[#C7F33C] text-[#C7F33C] hover:bg-[#C7F33C]/20"
                  : "bg-[#252728] border-[#3A3B3C] text-slate-300 hover:text-white hover:bg-[#3A3B3C]"
              }`}
              title="Filters, MOC Period & Sync"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              {activeFilterCount > 0 && (
                <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-[#C7F33C] text-black text-[10px] font-bold flex items-center justify-center tabular-nums">
                  {activeFilterCount}
                </span>
              )}
            </button>

            {/* Executive Visual Brief (A4 PDF) */}
            <button
              type="button"
              aria-label="Executive Market Entry Brief"
              onClick={() => onOpenBriefModal()}
              className="hidden sm:flex w-8 h-8 rounded-full items-center justify-center border border-[#3A3B3C] bg-[#252728] text-slate-300 hover:text-[#C7F33C] hover:border-[#C7F33C] hover:bg-[#3A3B3C] transition-all cursor-pointer shrink-0"
              title="Executive Market Entry Brief (A4 PDF)"
            >
              <FileBarChart2 className="w-3.5 h-3.5" />
            </button>

            {/* Lime Primary Circular "+" Action Menu */}
            <div ref={plusMenuRef} className="relative">
              <input
                id="plan-bl-csv"
                name="blCsv"
                ref={blCsvRef}
                type="file"
                accept=".csv"
                className="hidden"
                onChange={handleBlCsvChange}
              />
              <button
                type="button"
                aria-label="Fetch Importers or Scan Market"
                disabled={isFetchingImporters || isScanning}
                onClick={() => setPlusMenuOpen((v) => !v)}
                className="w-8 h-8 rounded-full bg-[#C7F33C] text-black hover:bg-[#b5dc35] transition-colors flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-50"
                title="Fetch importers or scan market prices"
              >
                {isFetchingImporters || isScanning ? (
                  <Loader2 className="w-4 h-4 text-black animate-spin" />
                ) : (
                  <Plus className="w-4 h-4 text-black stroke-[2.5]" />
                )}
              </button>

              {plusMenuOpen && (
                <div className="absolute right-0 mt-2 w-72 rounded-xl border border-[#4E4F50] bg-[#252728] p-1.5 z-30 space-y-0.5">
                  {onOpenAddImporter && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setPlusMenuOpen(false);
                          onOpenAddImporter(activeCountryDrawerCode || country || undefined);
                        }}
                        className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-xs font-semibold text-[#C7F33C] bg-[#242D16]/70 hover:bg-[#2E3A1B] border border-[#688523]/60 cursor-pointer text-left mb-1"
                      >
                        <span className="flex items-center gap-1.5 truncate">
                          <Plus className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate">Add Company (Exhibition / Online)</span>
                        </span>
                        <span className="text-[10px] shrink-0">AI</span>
                      </button>
                    </>
                  )}
                  <div className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                    Fetch Importers ({country || "Select Country"})
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setPlusMenuOpen(false);
                      void onFetchSource("MY_NPRA");
                    }}
                    className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs text-slate-200 hover:bg-[#3A3B3C] cursor-pointer text-left"
                  >
                    <span className="truncate">MY NPRA Cosmetic FDA (Thai Brands)</span>
                    <span className="text-[10px] text-[#C7F33C] shrink-0">FREE</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPlusMenuOpen(false);
                      void onFetchSource("SG_HSA");
                    }}
                    className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs text-slate-200 hover:bg-[#3A3B3C] cursor-pointer text-left"
                  >
                    <span className="truncate">SG HSA Cosmetic FDA (Thai Brands)</span>
                    <span className="text-[10px] text-[#C7F33C] shrink-0">FREE</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPlusMenuOpen(false);
                      void onFetchSource("FR_INSEE");
                    }}
                    className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs text-slate-200 hover:bg-[#3A3B3C] cursor-pointer text-left"
                  >
                    <span className="truncate">France INSEE (46.45Z)</span>
                    <span className="text-[10px] text-[#C7F33C] shrink-0">FREE</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPlusMenuOpen(false);
                      void onFetchSource("NO_BRREG");
                    }}
                    className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs text-slate-200 hover:bg-[#3A3B3C] cursor-pointer text-left"
                  >
                    <span className="truncate">Norway BRREG (46.450)</span>
                    <span className="text-[10px] text-[#C7F33C] shrink-0">FREE</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPlusMenuOpen(false);
                      void onFetchSource("FI_PRH");
                    }}
                    className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs text-slate-200 hover:bg-[#3A3B3C] cursor-pointer text-left"
                  >
                    <span className="truncate">Finland PRH (46.450)</span>
                    <span className="text-[10px] text-[#C7F33C] shrink-0">FREE</span>
                  </button>
                  <button
                    type="button"
                    disabled={!apifyConfigured}
                    onClick={() => {
                      setPlusMenuOpen(false);
                      void onFetchSource("ID_BPOM");
                    }}
                    className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs text-slate-200 hover:bg-[#3A3B3C] disabled:opacity-40 cursor-pointer text-left"
                  >
                    <span className="truncate">ID BPOM Cosmetic FDA</span>
                    <span className="text-[10px] text-slate-400 shrink-0">{apifyConfigured ? "APIFY" : "OFF"}</span>
                  </button>
                  <button
                    type="button"
                    disabled={!apifyConfigured}
                    onClick={() => {
                      setPlusMenuOpen(false);
                      void onFetchSource("NG_NAFDAC");
                    }}
                    className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs text-slate-200 hover:bg-[#3A3B3C] disabled:opacity-40 cursor-pointer text-left"
                  >
                    <span className="truncate">NG NAFDAC Cosmetic FDA</span>
                    <span className="text-[10px] text-slate-400 shrink-0">{apifyConfigured ? "APIFY" : "OFF"}</span>
                  </button>
                  <button
                    type="button"
                    disabled={!country}
                    onClick={() => {
                      setPlusMenuOpen(false);
                      void onFetchSource("QUALIFY_TOP");
                    }}
                    className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs text-slate-200 hover:bg-[#3A3B3C] disabled:opacity-40 cursor-pointer text-left"
                  >
                    <span className="inline-flex items-center gap-1.5 min-w-0">
                      <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      <span className="truncate">AI Website Audit (Top 5)</span>
                    </span>
                    <span className="text-[10px] text-emerald-400 shrink-0">FREE</span>
                  </button>
                  <button
                    type="button"
                    disabled={!country}
                    onClick={() => {
                      setPlusMenuOpen(false);
                      void onFetchSource("GOOGLE_PLACES");
                    }}
                    className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs text-slate-200 hover:bg-[#3A3B3C] disabled:opacity-40 cursor-pointer text-left"
                  >
                    <span className="inline-flex items-center gap-1.5 min-w-0">
                      <MapPin className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                      <span className="truncate">
                        Google Maps B2B Distributors{country ? ` (${country})` : ""}
                      </span>
                    </span>
                  </button>
                  <button
                    type="button"
                    disabled={!country || !searchApiConfigured}
                    onClick={() => {
                      setPlusMenuOpen(false);
                      void onFetchSource("SERP_DISTRIBUTOR");
                    }}
                    className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs text-slate-200 hover:bg-[#3A3B3C] disabled:opacity-40 cursor-pointer text-left"
                  >
                    <span className="inline-flex items-center gap-1.5 min-w-0">
                      <Globe className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                      <span className="truncate">Web Distributors{country ? ` (${country})` : ""}</span>
                    </span>
                    <span className="text-[10px] text-sky-400 shrink-0">{searchApiConfigured ? "SERP" : "OFF"}</span>
                  </button>
                  {blApiConfigured && (
                    <button
                      type="button"
                      disabled={!country}
                      onClick={() => {
                        setPlusMenuOpen(false);
                        void onFetchSource("BL_API");
                      }}
                      className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs text-slate-200 hover:bg-[#3A3B3C] disabled:opacity-40 cursor-pointer text-left"
                    >
                      <span className="inline-flex items-center gap-1.5 min-w-0">
                        <Ship className="w-3.5 h-3.5 text-[#C7F33C] shrink-0" />
                        <span className="truncate">B/L Customs API{country ? ` (${country})` : ""}</span>
                      </span>
                    </button>
                  )}
                  {ukConfigured && (
                    <button
                      type="button"
                      onClick={() => {
                        setPlusMenuOpen(false);
                        void onFetchSource("UK_CH");
                      }}
                      className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs text-slate-200 hover:bg-[#3A3B3C] cursor-pointer text-left"
                    >
                      <span className="truncate">UK Companies House</span>
                      <span className="text-[10px] text-slate-400 shrink-0">FREE</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setPlusMenuOpen(false);
                      blCsvRef.current?.click();
                    }}
                    className="w-full flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs text-slate-200 hover:bg-[#3A3B3C] cursor-pointer text-left"
                  >
                    <Upload className="w-3.5 h-3.5 text-[#C7F33C] shrink-0" />
                    <span className="truncate">Upload Customs B/L CSV</span>
                  </button>

                  {searchApiConfigured && (
                    <>
                      <div className="border-t border-[#3A3B3C] my-1" />
                      <div className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                        Scan Market Prices ({country || "Select Country"})
                      </div>
                      <button
                        type="button"
                        disabled={!country}
                        onClick={() => {
                          setPlusMenuOpen(false);
                          void onScanNow(defaultScanPlatform, { mode: "category" });
                        }}
                        className="w-full flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs text-slate-200 hover:bg-[#3A3B3C] disabled:opacity-40 cursor-pointer text-left"
                      >
                        <RefreshCw className="w-3.5 h-3.5 text-slate-300 shrink-0" />
                        <span className="truncate">Scan Local Market Prices ({hsCode})</span>
                      </button>
                      <button
                        type="button"
                        disabled={!country}
                        onClick={() => {
                          setPlusMenuOpen(false);
                          void onScanNow(defaultScanPlatform, { mode: "thai_footprint" });
                        }}
                        className="w-full flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs text-slate-200 hover:bg-[#3A3B3C] disabled:opacity-40 cursor-pointer text-left"
                      >
                        <Flag className="w-3.5 h-3.5 text-[#C7F33C] shrink-0" />
                        <span className="truncate">Scan Thai Brands</span>
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* ==================== UNIFIED SINGLE COUNTRY TABLE (CLICK ROW → 650px SLIDEOVER DRAWER) ==================== */}
        <div>
          <div className="sticky top-10 z-10 bg-[#252728]/95 border-b border-[#4E4F50] backdrop-blur-md px-3 py-1.5 select-none">
            <div className="grid grid-cols-[minmax(0,1fr)_86px_76px_64px_94px_68px_84px] gap-2.5 items-center w-full text-[11px] font-bold uppercase tracking-wider text-slate-400">
              <div className="flex items-center gap-2">
                <span className="w-1.5 h-3.5 bg-[#C7F33C] rounded-full shrink-0" />
                <span>COUNTRY ({countryRows.length})</span>
              </div>
              <div className="text-center" title="Toggle ON to include this country in automated AI Research">
                AI TARGET
              </div>
              <div className="hidden sm:block text-right">IMPORTERS</div>
              <div className="hidden md:block text-right">MARKET</div>
              <div className="text-right">TH EXPORT</div>
              <div className="hidden sm:block text-right">YOY</div>
              <div className="hidden sm:block text-right">AVG ฿/KG</div>
            </div>
          </div>

          {countryRows.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-24 text-center">
              <Globe className="w-10 h-10 text-slate-600 mb-3" />
              <p className="text-sm font-bold text-slate-300">No countries match the current filters</p>
              <p className="text-xs text-slate-500 mt-1">
                Select a Category or Country in the left sidebar to view export markets.
              </p>
            </div>
          ) : (
            <div>
              {countryRows.map(({ country: r, importerCount, marketCount, matchedCompany }) => {
                const isOpen = activeCountryDrawerCode === r.countryCode;
                const isAiTarget = aiTargetSet.has(r.countryCode);
                const isTogglingAi = Boolean(pendingAiTargetCodes[r.countryCode]);

                return (
                  <div
                    key={r.countryCode}
                    role="button"
                    tabIndex={0}
                    onClick={() => onOpenCountryDetail(r.countryCode)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        onOpenCountryDetail(r.countryCode);
                      }
                    }}
                    title={`${r.countryName} · Click to view Importers, Market Prices & Reverse Ex-Work`}
                    className={`group/row w-full text-left transition-colors duration-100 cursor-pointer select-none px-3 py-1.5 flex items-center min-h-[36px] border-b border-[#3A3B3C]/60 ${
                      isOpen
                        ? "bg-[#2C2E30] text-white"
                        : isAiTarget
                          ? "bg-[#242D16]/25 text-slate-100 hover:bg-[#3A3B3C]/45"
                          : "text-slate-100 hover:bg-[#3A3B3C]/45"
                    }`}
                  >
                    <div className="grid grid-cols-[minmax(0,1fr)_86px_76px_64px_94px_68px_84px] gap-2.5 items-center w-full">
                      <div className="min-w-0 pr-2 flex items-center gap-2">
                        <span className="text-[11px] font-mono text-slate-500 w-5 shrink-0">
                          {r.countryCode}
                        </span>
                        <span
                          className={`text-[13px] truncate ${
                            isOpen ? "font-semibold text-[#C7F33C]" : "font-medium text-slate-100"
                          }`}
                        >
                          {r.countryName}
                        </span>
                        {r.crmWonYtdThb > 0 && (
                          <span className="hidden lg:inline text-[10px] font-semibold px-1.5 py-0.5 rounded bg-emerald-950/60 text-emerald-400 shrink-0 tabular-nums">
                            CRM {fmtCompact(r.crmWonYtdThb)}
                          </span>
                        )}
                        {matchedCompany && (
                          <span className="hidden md:inline text-[10px] px-1.5 py-0.5 rounded bg-[#3A3B3C] text-sky-300 truncate max-w-[160px]">
                            {matchedCompany}
                          </span>
                        )}
                      </div>

                      <div
                        className="flex items-center justify-center"
                        onClick={(e) => e.stopPropagation()}
                        onKeyDown={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          disabled={isTogglingAi || !onToggleAiTargetCountry}
                          aria-pressed={isAiTarget}
                          aria-label={`${isAiTarget ? "Disable" : "Enable"} AI Research for ${r.countryName}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            void onToggleAiTargetCountry?.(r.countryCode);
                          }}
                          title={
                            isAiTarget
                              ? `Manual AI Scope ON for ${r.countryName} — Click to remove from AI target list`
                              : `Manual AI Scope OFF for ${r.countryName} — Click to include in Manual AI Research`
                          }
                          className={`inline-flex items-center gap-1.5 h-6 px-2.5 rounded-full border text-[10px] font-bold transition-colors cursor-pointer disabled:opacity-50 ${
                            isAiTarget
                              ? "bg-[#242D16] border-[#688523] text-[#C7F33C] hover:border-[#C7F33C]"
                              : "bg-[#252728] border-[#3A3B3C] text-slate-500 hover:text-slate-200 hover:border-slate-500"
                          }`}
                        >
                          {isTogglingAi ? (
                            <Loader2 className="w-2.5 h-2.5 animate-spin shrink-0" />
                          ) : (
                            <span
                              className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                                isAiTarget ? "bg-[#C7F33C]" : "bg-slate-600"
                              }`}
                            />
                          )}
                          <span>{isAiTarget ? "ON" : "OFF"}</span>
                        </button>
                      </div>

                      <div className="hidden sm:block text-right text-xs tabular-nums">
                        <span
                          className={
                            importerCount > 0 ? "font-semibold text-[#C7F33C]" : "text-slate-600"
                          }
                        >
                          {importerCount}
                        </span>
                      </div>

                      <div className="hidden md:block text-right text-xs tabular-nums">
                        <span className={marketCount > 0 ? "text-sky-400 font-medium" : "text-slate-600"}>
                          {marketCount}
                        </span>
                      </div>

                      <div className="text-right text-xs font-semibold text-slate-100 tabular-nums">
                        {fmtCompact(r.thExportYtdThb)}
                      </div>

                      <div className="hidden sm:block text-right text-xs tabular-nums">
                        {r.yoyGrowthPct !== null ? (
                          <span className={r.yoyGrowthPct >= 0 ? "text-emerald-400" : "text-rose-400"}>
                            {r.yoyGrowthPct >= 0 ? "+" : ""}
                            {r.yoyGrowthPct.toFixed(1)}%
                          </span>
                        ) : (
                          <span className="text-slate-500">—</span>
                        )}
                      </div>

                      <div className="hidden sm:block text-right text-xs text-slate-400 tabular-nums">
                        {r.avgThbPerKg ? `฿${r.avgThbPerKg.toLocaleString()}/kg` : "—"}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
});
