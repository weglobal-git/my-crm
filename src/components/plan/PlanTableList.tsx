"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  FileBarChart2,
  Flag,
  FlaskConical,
  Globe,
  Loader2,
  MapPin,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Ship,
  SlidersHorizontal,
  Upload,
  X,
} from "lucide-react";
import type { CountryMarketConfig, MarketPlatform } from "@/lib/plan/constants";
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
  rdBriefCount: number;
  activeFilterCount: number;
  isLoading: boolean;
  isScanning: boolean;
  isFetchingImporters: boolean;
  blApiConfigured: boolean;
  ukConfigured: boolean;
  apifyConfigured: boolean;
  searchApiConfigured: boolean;
  onOpenCountryDetail: (countryCode: string) => void;
  onFetchSource: (action: string, overrideCountryCode?: string) => Promise<void>;
  onUploadBlCsv: (csvText: string) => Promise<void>;
  onScanNow: (
    platform: Exclude<MarketPlatform, "ALL">,
    options?: { mode?: "category" | "thai_footprint"; countryCode?: string }
  ) => Promise<void>;
  onOpenSettingsDrawer: () => void;
  onOpenRdDrawer: () => void;
  onOpenBriefModal: (overrideCountryCode?: string) => void;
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
  rdBriefCount,
  activeFilterCount,
  isLoading,
  isScanning,
  isFetchingImporters,
  blApiConfigured,
  ukConfigured,
  apifyConfigured,
  searchApiConfigured,
  onOpenCountryDetail,
  onFetchSource,
  onUploadBlCsv,
  onScanNow,
  onOpenSettingsDrawer,
  onOpenRdDrawer,
  onOpenBriefModal,
}: PlanTableListProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [isSearchExpanded, setIsSearchExpanded] = useState(false);
  const [plusMenuOpen, setPlusMenuOpen] = useState(false);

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
    const scoped =
      selectedCountries.length > 0
        ? countries.filter((c) => selectedCountries.includes(c.countryCode))
        : countries;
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
  }, [countries, importersByCountry, listingsCountByCountry, q, selectedCountries, isNoneHs, isNoneCountries]);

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
    <div className="flex-1 min-w-0 h-full flex flex-col overflow-hidden w-full">
      <div className="flex-1 min-h-0 overflow-y-auto pb-8 hide-scrollbar select-none pr-1">
        {/* Unified Sticky Top Header (100% matched with ProductCardList.tsx) */}
        <div className="flex h-10 items-center justify-between mb-2 px-3 sticky top-0 bg-[#252728] z-20 gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="font-black text-xs uppercase text-slate-100 tracking-wider">
              EXPORT MARKETS
            </span>
            <span className="text-[11px] font-normal text-slate-400 tabular-nums">
              {totalScopedCount}
            </span>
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
                  title="ค้นหาประเทศหรือชื่อบริษัทผู้นำเข้า"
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
              title="สรุปผู้บริหาร Executive Brief (A4 PDF)"
            >
              <FileBarChart2 className="w-3.5 h-3.5" />
            </button>

            {/* FM RD-03 Lab Briefs */}
            <button
              type="button"
              aria-label="FM RD-03 Lab Briefs"
              onClick={onOpenRdDrawer}
              className={`hidden sm:flex w-8 h-8 rounded-full items-center justify-center border transition-all cursor-pointer relative shrink-0 ${
                rdBriefCount > 0
                  ? "bg-[#C7F33C]/10 border-[#C7F33C] text-[#C7F33C] hover:bg-[#C7F33C]/20"
                  : "bg-[#252728] border-[#3A3B3C] text-slate-300 hover:text-white hover:bg-[#3A3B3C]"
              }`}
              title={`FM RD-03 Lab Requests (${rdBriefCount})`}
            >
              <FlaskConical className="w-3.5 h-3.5" />
              {rdBriefCount > 0 && (
                <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-[#C7F33C] text-black text-[10px] font-bold flex items-center justify-center tabular-nums">
                  {rdBriefCount}
                </span>
              )}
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
                title="ดึงรายชื่อผู้นำเข้า / สแกนราคาตลาด"
              >
                {isFetchingImporters || isScanning ? (
                  <Loader2 className="w-4 h-4 text-black animate-spin" />
                ) : (
                  <Plus className="w-4 h-4 text-black stroke-[2.5]" />
                )}
              </button>

              {plusMenuOpen && (
                <div className="absolute right-0 mt-2 w-64 rounded-xl border border-[#4E4F50] bg-[#252728] p-1.5 z-30 space-y-0.5">
                  <div className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                    ดึงรายชื่อผู้นำเข้า ({country || "เลือกประเทศฝั่งซ้าย"})
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setPlusMenuOpen(false);
                      void onFetchSource("MY_NPRA");
                    }}
                    className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs text-slate-200 hover:bg-[#3A3B3C] cursor-pointer"
                  >
                    <span>อย. มาเลเซีย NPRA (แบรนด์ไทย)</span>
                    <span className="text-[10px] text-[#C7F33C]">FREE</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPlusMenuOpen(false);
                      void onFetchSource("SG_HSA");
                    }}
                    className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs text-slate-200 hover:bg-[#3A3B3C] cursor-pointer"
                  >
                    <span>อย. สิงคโปร์ HSA (แบรนด์ไทย)</span>
                    <span className="text-[10px] text-[#C7F33C]">FREE</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPlusMenuOpen(false);
                      void onFetchSource("FR_INSEE");
                    }}
                    className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs text-slate-200 hover:bg-[#3A3B3C] cursor-pointer"
                  >
                    <span>ฝรั่งเศส INSEE (46.45Z)</span>
                    <span className="text-[10px] text-[#C7F33C]">FREE</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPlusMenuOpen(false);
                      void onFetchSource("NO_BRREG");
                    }}
                    className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs text-slate-200 hover:bg-[#3A3B3C] cursor-pointer"
                  >
                    <span>นอร์เวย์ BRREG (46.450)</span>
                    <span className="text-[10px] text-[#C7F33C]">FREE</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPlusMenuOpen(false);
                      void onFetchSource("FI_PRH");
                    }}
                    className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs text-slate-200 hover:bg-[#3A3B3C] cursor-pointer"
                  >
                    <span>ฟินแลนด์ PRH (46450)</span>
                    <span className="text-[10px] text-[#C7F33C]">FREE</span>
                  </button>
                  <button
                    type="button"
                    disabled={!apifyConfigured}
                    onClick={() => {
                      setPlusMenuOpen(false);
                      void onFetchSource("ID_BPOM");
                    }}
                    className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs text-slate-200 hover:bg-[#3A3B3C] disabled:opacity-40 cursor-pointer"
                  >
                    <span>อย. อินโดนีเซีย BPOM</span>
                    <span className="text-[10px] text-slate-400">{apifyConfigured ? "APIFY" : "OFF"}</span>
                  </button>
                  <button
                    type="button"
                    disabled={!apifyConfigured}
                    onClick={() => {
                      setPlusMenuOpen(false);
                      void onFetchSource("NG_NAFDAC");
                    }}
                    className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs text-slate-200 hover:bg-[#3A3B3C] disabled:opacity-40 cursor-pointer"
                  >
                    <span>อย. ไนจีเรีย NAFDAC</span>
                    <span className="text-[10px] text-slate-400">{apifyConfigured ? "APIFY" : "OFF"}</span>
                  </button>
                  <button
                    type="button"
                    disabled={!country}
                    onClick={() => {
                      setPlusMenuOpen(false);
                      void onFetchSource("QUALIFY_TOP");
                    }}
                    className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs text-slate-200 hover:bg-[#3A3B3C] disabled:opacity-40 cursor-pointer"
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                      AI ตรวจเว็บผู้นำเข้า (Top 5)
                    </span>
                    <span className="text-[10px] text-emerald-400">FREE</span>
                  </button>
                  <button
                    type="button"
                    disabled={!country}
                    onClick={() => {
                      setPlusMenuOpen(false);
                      void onFetchSource("GOOGLE_PLACES");
                    }}
                    className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs text-slate-200 hover:bg-[#3A3B3C] disabled:opacity-40 cursor-pointer"
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <MapPin className="w-3.5 h-3.5 text-amber-400" />
                      Google Maps {country ? `(${country})` : ""}
                    </span>
                  </button>
                  <button
                    type="button"
                    disabled={!country || !searchApiConfigured}
                    onClick={() => {
                      setPlusMenuOpen(false);
                      void onFetchSource("SERP_DISTRIBUTOR");
                    }}
                    className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs text-slate-200 hover:bg-[#3A3B3C] disabled:opacity-40 cursor-pointer"
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <Globe className="w-3.5 h-3.5 text-sky-400" />
                      Web Distributor {country ? `(${country})` : ""}
                    </span>
                    <span className="text-[10px] text-sky-400">{searchApiConfigured ? "SERP" : "OFF"}</span>
                  </button>
                  {blApiConfigured && (
                    <button
                      type="button"
                      disabled={!country}
                      onClick={() => {
                        setPlusMenuOpen(false);
                        void onFetchSource("BL_API");
                      }}
                      className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs text-slate-200 hover:bg-[#3A3B3C] disabled:opacity-40 cursor-pointer"
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <Ship className="w-3.5 h-3.5 text-[#C7F33C]" />
                        B/L API {country ? `(${country})` : ""}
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
                      className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs text-slate-200 hover:bg-[#3A3B3C] cursor-pointer"
                    >
                      <span>UK Companies House</span>
                      <span className="text-[10px] text-slate-400">FREE</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setPlusMenuOpen(false);
                      blCsvRef.current?.click();
                    }}
                    className="w-full flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs text-slate-200 hover:bg-[#3A3B3C] cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5 text-[#C7F33C]" />
                    <span>อัปโหลด B/L CSV</span>
                  </button>

                  {searchApiConfigured && (
                    <>
                      <div className="border-t border-[#3A3B3C] my-1" />
                      <div className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                        สแกนราคาตลาด ({country || "เลือกประเทศ"})
                      </div>
                      <button
                        type="button"
                        disabled={!country}
                        onClick={() => {
                          setPlusMenuOpen(false);
                          void onScanNow(defaultScanPlatform, { mode: "category" });
                        }}
                        className="w-full flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs text-slate-200 hover:bg-[#3A3B3C] disabled:opacity-40 cursor-pointer"
                      >
                        <RefreshCw className="w-3.5 h-3.5 text-slate-300" />
                        <span>สแกนราคาขายจริง ({hsCode})</span>
                      </button>
                      <button
                        type="button"
                        disabled={!country}
                        onClick={() => {
                          setPlusMenuOpen(false);
                          void onScanNow(defaultScanPlatform, { mode: "thai_footprint" });
                        }}
                        className="w-full flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs text-slate-200 hover:bg-[#3A3B3C] disabled:opacity-40 cursor-pointer"
                      >
                        <Flag className="w-3.5 h-3.5 text-[#C7F33C]" />
                        <span>สแกนแบรนด์ไทยในตลาด</span>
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
          <div className="sticky top-10 z-10 bg-[#252728]/95 border-b border-[#4E5052] backdrop-blur-md px-3 py-1.5 select-none">
            <div className="grid grid-cols-[minmax(0,1fr)_82px_68px_98px_72px_88px] gap-3 items-center w-full text-[11px] font-bold uppercase tracking-wider text-slate-400">
              <div className="flex items-center gap-2">
                <span className="w-1.5 h-3.5 bg-[#C7F33C] rounded-full shrink-0" />
                <span>COUNTRY ({countryRows.length})</span>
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
              <p className="text-sm font-bold text-slate-300">ไม่มีประเทศที่ตรงกับตัวกรอง</p>
              <p className="text-xs text-slate-500 mt-1">
                ติ๊กเลือก Category หรือ Country ในแถบด้านซ้ายเพื่อแสดงตลาดส่งออก
              </p>
            </div>
          ) : (
            <div>
              {countryRows.map(({ country: r, importerCount, marketCount, matchedCompany }) => {
                const isOpen = activeCountryDrawerCode === r.countryCode;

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
                    title={`${r.countryName} · คลิกเพื่อเปิดดู Importers, Market Prices & Reverse Ex-Work`}
                    className={`group/row w-full text-left transition-colors duration-100 cursor-pointer select-none px-3 py-1.5 flex items-center min-h-[36px] border-b border-[#3A3B3C]/60 ${
                      isOpen ? "bg-[#2C2E30] text-white" : "text-slate-100 hover:bg-[#3A3B3C]/45"
                    }`}
                  >
                    <div className="grid grid-cols-[minmax(0,1fr)_82px_68px_98px_72px_88px] gap-3 items-center w-full">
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
