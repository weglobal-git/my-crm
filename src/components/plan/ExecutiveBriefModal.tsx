"use client";

import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  FileBarChart2,
  Globe,
  Loader2,
  Printer,
  ShieldCheck,
  Ship,
  TrendingUp,
  X,
} from "lucide-react";
import type { ComtradeMarketShareSummary } from "@/lib/plan/comtrade-client";
import { getCountryConfig, getHsOption } from "@/lib/plan/constants";
import type { ExportCatalogProductDto, ExportPlanSnapshot } from "@/lib/plan/plan-snapshot";
import {
  calculateReverseExWork,
  computeRobustMedian,
  EXPORT_CHANNEL_PRESETS,
  getDefaultChannelPresetForCountry,
} from "@/lib/plan/pricing-waterfall";

interface ExecutiveBriefModalProps {
  isOpen: boolean;
  onClose: () => void;
  selectedCountry: string | null;
  selectedHsCode: string;
  countries: ExportPlanSnapshot["countries"];
  importers: ExportPlanSnapshot["importers"];
  listings: ExportPlanSnapshot["listings"];
  referenceProduct: ExportCatalogProductDto | null;
  onSelectCountry?: (countryCode: string) => void;
}

function fmtUsd(val: number): string {
  if (val <= 0) return "—";
  if (val >= 1_000_000_000) return `$${(val / 1_000_000_000).toFixed(2)}B`;
  if (val >= 1_000_000) return `$${(val / 1_000_000).toFixed(1)}M`;
  if (val >= 1_000) return `$${(val / 1_000).toFixed(0)}K`;
  return `$${Math.round(val)}`;
}

function fmtThb(val: number): string {
  if (val <= 0) return "—";
  if (val >= 1_000_000_000) return `฿${(val / 1_000_000_000).toFixed(2)}B`;
  if (val >= 1_000_000) return `฿${(val / 1_000_000).toFixed(1)}M`;
  if (val >= 1_000) return `฿${(val / 1_000).toFixed(0)}K`;
  return `฿${Math.round(val)}`;
}

export function ExecutiveBriefModal({
  isOpen,
  onClose,
  selectedCountry,
  selectedHsCode,
  countries,
  importers,
  listings,
  referenceProduct,
  onSelectCountry,
}: ExecutiveBriefModalProps) {
  const topSelectableCountries = useMemo(() => {
    return [...countries]
      .sort(
        (a, b) =>
          (b.importerLeadsCount > 0 ? 1 : 0) - (a.importerLeadsCount > 0 ? 1 : 0) ||
          b.thExportYtdThb - a.thExportYtdThb
      )
      .slice(0, 20);
  }, [countries]);

  const fallbackCountry = selectedCountry || topSelectableCountries[0]?.countryCode || "PH";
  const [localCountry, setLocalCountry] = useState<string>(fallbackCountry);
  const briefCountry = selectedCountry || localCountry;

  const effectiveHs = selectedHsCode === "ALL" ? "330590" : selectedHsCode;
  const fetchKey = `${briefCountry}:${effectiveHs}`;
  const [comtradeState, setComtradeState] = useState<{
    key: string;
    data: ComtradeMarketShareSummary | null;
  } | null>(null);

  const hsOption = getHsOption(effectiveHs);
  const countryCfg = getCountryConfig(briefCountry);
  const mocRow = countries.find((c) => c.countryCode === briefCountry) || null;

  useEffect(() => {
    if (!isOpen || !briefCountry) return;
    let cancelled = false;

    fetch(
      `/api/plan/market-share?country=${encodeURIComponent(briefCountry)}&hs=${encodeURIComponent(effectiveHs)}`,
      { cache: "no-store" }
    )
      .then((r) => (r.ok ? r.json() : null))
      .then((data: ComtradeMarketShareSummary | null) => {
        if (!cancelled) setComtradeState({ key: fetchKey, data });
      })
      .catch(() => {
        if (!cancelled) setComtradeState({ key: fetchKey, data: null });
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, briefCountry, effectiveHs, fetchKey]);

  const comtrade = comtradeState?.key === fetchKey ? comtradeState.data : null;
  const isLoadingComtrade = isOpen && Boolean(briefCountry) && comtradeState?.key !== fetchKey;

  // Scoped importers & listings for briefCountry
  const scopedImporters = useMemo(
    () => importers.filter((i) => i.countryCode === briefCountry),
    [importers, briefCountry]
  );

  const scopedListings = useMemo(
    () => listings.filter((l) => l.countryCode === briefCountry && l.priceThb && l.priceThb > 0),
    [listings, briefCountry]
  );

  const priceStats = useMemo(() => {
    const prices = scopedListings
      .map((l) => l.priceThb!)
      .sort((a, b) => a - b);
    if (prices.length === 0) return { min: null, median: null, max: null };
    return {
      min: prices[0],
      median: computeRobustMedian(prices),
      max: prices[prices.length - 1],
    };
  }, [scopedListings]);

  const waterfall = useMemo(() => {
    const shelf = priceStats.median ?? (referenceProduct?.price ? referenceProduct.price * 3.2 : 120);
    const presetId = getDefaultChannelPresetForCountry(briefCountry);
    const preset = EXPORT_CHANNEL_PRESETS.find((p) => p.id === presetId) || EXPORT_CHANNEL_PRESETS[0];
    return {
      isEstimatedShelf: priceStats.median === null,
      preset,
      calc: calculateReverseExWork({
        shelfPriceThb: shelf,
        vatPct: countryCfg.vatPct,
        platformGpPct: preset.platformGpPct,
        distributorMarginPct: preset.distributorMarginPct,
        localMarketingPct: preset.localMarketingPct,
        importDutyPct: countryCfg.ftaDutyPct,
        importClearancePct: preset.importClearancePct,
        freightContainerThb: countryCfg.freight20ftThb,
        cbmPerCarton: referenceProduct?.cbm,
        unitsPerCarton: referenceProduct?.cartonQuantity,
        currentExWorkPriceThb: referenceProduct?.price,
        currentFactoryCostThb: referenceProduct?.productCost,
      }),
    };
  }, [priceStats.median, briefCountry, countryCfg, referenceProduct]);

  const provenImportersCount = useMemo(
    () =>
      scopedImporters.filter(
        (i) =>
          ["SG_HSA", "MY_NPRA", "BL_API", "BL_CSV", "ID_BPOM", "NG_NAFDAC", "FR_INSEE", "NO_BRREG", "FI_PRH"].includes(
            i.source
          ) || i.qualification?.importExperience === "PROVEN"
      ).length,
    [scopedImporters]
  );

  const verdict = useMemo(() => {
    const raw = waterfall.calc.verdict;
    const share = comtrade?.thailandSharePct ?? 0;
    const hasMarketDemand = (comtrade?.totalImportUsd ?? 0) >= 5_000_000 || (mocRow?.thExportYtdThb ?? 0) >= 50_000_000;

    if (raw === "GO" && (provenImportersCount > 0 || scopedImporters.length >= 3 || share >= 5)) {
      return {
        code: "GO",
        label: "GO — Recommended Market Entry",
        cls: "bg-[#242D16] border-[#688523] text-[#C7F33C] print:bg-emerald-50 print:border-emerald-600 print:text-emerald-800",
        reason: `Ex-Work margin meets target (${
          waterfall.calc.estimatedGmPct !== null
            ? `GM ~${waterfall.calc.estimatedGmPct.toFixed(0)}%`
            : "viable margin"
        })${hasMarketDemand ? " with proven import demand" : ""} and ${scopedImporters.length} target ${
          scopedImporters.length === 1 ? "importer" : "importers"
        } ready for outreach.`,
      };
    }
    if (raw === "NEW_RD") {
      return {
        code: "NEW R&D",
        label: "NEW R&D — Reformulate / Reduce Cost",
        cls: "bg-rose-950/50 border-rose-500/50 text-rose-300 print:bg-rose-50 print:border-rose-600 print:text-rose-800",
        reason: `Max Ex-Work ceiling (฿${waterfall.calc.targetExWorkThb.toFixed(
          1
        )}) is below current factory cost. Recommend developing a cost-optimized SKU at ≤฿${waterfall.calc.targetFactoryCostThb.toFixed(
          1
        )} or prioritizing Modern Trade / OEM channels.`,
      };
    }
    return {
      code: "ADJUST",
      label: "ADJUST — Optimize Pack Size / Channel",
      cls: "bg-amber-950/50 border-amber-500/50 text-amber-300 print:bg-amber-50 print:border-amber-600 print:text-amber-800",
      reason: `Target Ex-Work price is ฿${waterfall.calc.targetExWorkThb.toFixed(1)} ${
        waterfall.isEstimatedShelf
          ? "(estimated benchmark — scan local retail prices to validate)"
          : "(close to current pricing)"
      }. Consider adjusting pack size or selling directly to distributors to reduce platform GP.`,
    };
  }, [waterfall, comtrade, mocRow, provenImportersCount, scopedImporters.length]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  // SVG Donut calculation for Thailand Share vs Top Competitor vs Rest
  const thPct = Math.min(100, Math.max(0, comtrade?.thailandSharePct || 0));
  const nonThTop = comtrade?.topCompetitors.find((c) => !c.isThailand);
  const topCompPct = Math.min(100 - thPct, Math.max(0, nonThTop?.sharePct || 0));
  const radius = 44;
  const circumference = 2 * Math.PI * radius;
  const thDash = (thPct / 100) * circumference;
  const compDash = (topCompPct / 100) * circumference;

  const wf = waterfall.calc;
  const wfBars = [
    { label: "Retail Shelf", value: wf.shelfPriceThb, color: "bg-slate-400 print:bg-slate-600", pct: 100 },
    {
      label: "After VAT & GP",
      value: wf.afterPlatformGpThb,
      color: "bg-sky-400 print:bg-sky-600",
      pct: Math.max(4, Math.round((wf.afterPlatformGpThb / Math.max(1, wf.shelfPriceThb)) * 100)),
    },
    {
      label: "Landed Cost (DDP)",
      value: wf.targetLandedDdpThb,
      color: "bg-amber-400 print:bg-amber-600",
      pct: Math.max(4, Math.round((wf.targetLandedDdpThb / Math.max(1, wf.shelfPriceThb)) * 100)),
    },
    {
      label: "Max FOB",
      value: wf.maxFobThb,
      color: "bg-emerald-400 print:bg-emerald-600",
      pct: Math.max(4, Math.round((wf.maxFobThb / Math.max(1, wf.shelfPriceThb)) * 100)),
    },
    {
      label: "Max Ex-Work",
      value: wf.targetExWorkThb,
      color: "bg-[#C7F33C] print:bg-lime-600",
      pct: Math.max(4, Math.round((wf.targetExWorkThb / Math.max(1, wf.shelfPriceThb)) * 100)),
    },
  ];

  const todayLabel = new Date().toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });

  return (
    <div
      className="fixed inset-0 z-[150] bg-black/75 flex items-center justify-center p-3 sm:p-6 print:static print:inset-auto print:bg-white print:p-0 print:block"
      onClick={onClose}
    >
      <div
        id="plan-executive-brief-print"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[960px] max-h-[92vh] bg-[#252728] border border-[#4E4F50] rounded-2xl flex flex-col overflow-hidden text-slate-100 print:max-w-none print:max-h-none print:rounded-none print:border-0 print:bg-white print:text-slate-900"
      >
        {/* Top Action Bar (Hidden in Print) */}
        <div className="no-print px-5 py-3 bg-[#1E1F21] border-b border-[#3A3B3C] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <FileBarChart2 className="w-4 h-4 text-[#C7F33C] shrink-0" />
            <span className="text-xs font-bold uppercase tracking-wider text-slate-100 truncate">
              Executive Market Entry Brief
            </span>
            <select
              aria-label="Brief target country"
              value={briefCountry}
              onChange={(e) => {
                setLocalCountry(e.target.value);
                onSelectCountry?.(e.target.value);
              }}
              className="ml-2 bg-[#252728] border border-[#4E4F50] rounded-lg px-2.5 py-1 text-xs text-slate-100 outline-none focus:border-[#C7F33C] cursor-pointer"
            >
              {topSelectableCountries.map((c) => (
                <option key={c.countryCode} value={c.countryCode}>
                  {c.countryName} ({c.countryCode})
                </option>
              ))}
            </select>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#C7F33C] text-black hover:bg-[#b5dc35] text-xs font-bold transition-colors cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print / Save PDF</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close executive brief"
              className="w-8 h-8 rounded-full bg-[#3A3B3C] hover:bg-[#4E4F50] text-slate-300 hover:text-white flex items-center justify-center cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Executive Brief Body */}
        <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-5 hide-scrollbar print:overflow-visible print:p-0 print:space-y-4">
          {/* 1. Document Masthead & Verdict Banner */}
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 border-b border-[#3A3B3C] pb-4 print:border-slate-300">
            <div>
              <div className="text-[11px] font-bold uppercase tracking-widest text-[#C7F33C] print:text-slate-600">
                SB Interlab Co., Ltd. · Export Feasibility Brief
              </div>
              <h2 className="text-xl font-black text-white mt-1 print:text-slate-900">
                {countryCfg.name} ({countryCfg.code}) — {hsOption.shortLabel}
              </h2>
              <p className="text-xs text-slate-400 mt-0.5 print:text-slate-600">
                HS {effectiveHs} ({hsOption.label}) · Generated {todayLabel}
              </p>
            </div>
            <div className={`rounded-xl border px-3.5 py-2.5 max-w-sm ${verdict.cls}`}>
              <div className="flex items-center gap-1.5 text-xs font-black uppercase tracking-wider">
                {verdict.code === "GO" ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                ) : (
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                )}
                <span>{verdict.label}</span>
              </div>
              <p className="text-[11px] mt-1 leading-relaxed opacity-90">{verdict.reason}</p>
            </div>
          </div>

          {/* 2. 4 Executive KPI Cards */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 print:grid-cols-4">
            <div className="rounded-xl bg-[#3A3B3C] border border-[#4E4F50] p-3.5 print:bg-slate-50 print:border-slate-300">
              <div className="text-[11px] text-slate-300 print:text-slate-600">
                Total Import Value (UN Comtrade)
              </div>
              <div className="text-lg font-black text-white mt-1 tabular-nums print:text-slate-900">
                {isLoadingComtrade ? (
                  <span className="inline-flex items-center gap-1.5 text-xs text-slate-400">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" /> Loading...
                  </span>
                ) : comtrade && comtrade.totalImportUsd > 0 ? (
                  fmtUsd(comtrade.totalImportUsd)
                ) : (
                  "—"
                )}
              </div>
              <div className="text-[11px] text-slate-400 mt-0.5 tabular-nums print:text-slate-600">
                {comtrade && comtrade.totalImportThb > 0
                  ? `≈ ${fmtThb(comtrade.totalImportThb)} (${comtrade.year})`
                  : mocRow
                    ? `TH MOC ${fmtThb(mocRow.thExportYtdThb)}`
                    : "Pending report"}
              </div>
            </div>

            <div className="rounded-xl bg-[#3A3B3C] border border-[#4E4F50] p-3.5 print:bg-slate-50 print:border-slate-300">
              <div className="text-[11px] text-slate-300 print:text-slate-600">
                Thailand Market Share
              </div>
              <div className="text-lg font-black text-[#C7F33C] mt-1 tabular-nums print:text-lime-700">
                {isLoadingComtrade
                  ? "..."
                  : comtrade && comtrade.totalImportUsd > 0
                    ? `${comtrade.thailandSharePct.toFixed(1)}%`
                    : "—"}
              </div>
              <div className="text-[11px] text-slate-400 mt-0.5 tabular-nums print:text-slate-600">
                {comtrade?.thailandRank
                  ? `Rank #${comtrade.thailandRank} · ${fmtUsd(comtrade.thailandImportUsd)}`
                  : mocRow?.yoyGrowthPct !== null && mocRow?.yoyGrowthPct !== undefined
                    ? `TH Export YoY ${mocRow.yoyGrowthPct >= 0 ? "+" : ""}${mocRow.yoyGrowthPct.toFixed(1)}%`
                    : "Bilateral share"}
              </div>
            </div>

            <div className="rounded-xl bg-[#3A3B3C] border border-[#4E4F50] p-3.5 print:bg-slate-50 print:border-slate-300">
              <div className="text-[11px] text-slate-300 print:text-slate-600">
                Max Ex-Work Ceiling
              </div>
              <div className="text-lg font-black text-white mt-1 tabular-nums print:text-slate-900">
                ฿{wf.targetExWorkThb.toFixed(1)}
              </div>
              <div className="text-[11px] text-slate-400 mt-0.5 tabular-nums print:text-slate-600">
                {referenceProduct?.price
                  ? `SB Ex-Work ฿${referenceProduct.price} · Cost ≤฿${wf.targetFactoryCostThb.toFixed(1)}`
                  : `Target Cost ≤฿${wf.targetFactoryCostThb.toFixed(1)}`}
              </div>
            </div>

            <div className="rounded-xl bg-[#3A3B3C] border border-[#4E4F50] p-3.5 print:bg-slate-50 print:border-slate-300">
              <div className="text-[11px] text-slate-300 print:text-slate-600">
                Target Importers
              </div>
              <div className="text-lg font-black text-white mt-1 tabular-nums print:text-slate-900">
                {scopedImporters.length} {scopedImporters.length === 1 ? "company" : "companies"}
              </div>
              <div className="text-[11px] text-emerald-400 mt-0.5 tabular-nums print:text-emerald-700">
                {provenImportersCount} verified via registry/web
              </div>
            </div>
          </div>

          {/* 3. Visual Charts Row: Left = UN Comtrade Donut + Competitor Share Bars, Right = Reverse Ex-Work Waterfall */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 print:grid-cols-2 print-avoid-break">
            {/* LEFT VISUAL: UN Comtrade Share Donut + Competitor Bars */}
            <div className="rounded-xl bg-[#3A3B3C] border border-[#4E4F50] p-4 space-y-3 print:bg-white print:border-slate-300">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-100 print:text-slate-900">
                  <Globe className="w-3.5 h-3.5 text-[#C7F33C] print:text-lime-700" />
                  <span>Market Size &amp; Thailand Share</span>
                </div>
                <span className="text-[10px] text-slate-400 tabular-nums print:text-slate-600">
                  {comtrade?.source === "UN_COMTRADE_LIVE" || comtrade?.source === "UN_COMTRADE_CACHED"
                    ? `UN Comtrade ${comtrade.year} · HS ${comtrade.hsCode}`
                    : "UN Comtrade"}
                </span>
              </div>

              {isLoadingComtrade ? (
                <div className="py-12 flex items-center justify-center gap-2 text-xs text-slate-400">
                  <Loader2 className="w-4 h-4 animate-spin text-[#C7F33C]" />
                  <span>Loading import data from UN Comtrade...</span>
                </div>
              ) : comtrade && comtrade.totalImportUsd > 0 ? (
                <>
                  <div className="flex items-center gap-4">
                    {/* Crisp SVG Donut Chart */}
                    <div className="relative w-28 h-28 shrink-0">
                      <svg viewBox="0 0 112 112" className="w-full h-full -rotate-90">
                        <circle
                          cx="56"
                          cy="56"
                          r={radius}
                          fill="none"
                          stroke="#252728"
                          strokeWidth="12"
                        />
                        {topCompPct > 0 && (
                          <circle
                            cx="56"
                            cy="56"
                            r={radius}
                            fill="none"
                            stroke="#38BDF8"
                            strokeWidth="12"
                            strokeDasharray={`${compDash} ${circumference - compDash}`}
                            strokeDashoffset={-thDash}
                          />
                        )}
                        {thPct > 0 && (
                          <circle
                            cx="56"
                            cy="56"
                            r={radius}
                            fill="none"
                            stroke="#C7F33C"
                            strokeWidth="12"
                            strokeDasharray={`${thDash} ${circumference - thDash}`}
                          />
                        )}
                      </svg>
                      <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
                        <span className="text-base font-black text-[#C7F33C] tabular-nums print:text-lime-700">
                          {thPct.toFixed(1)}%
                        </span>
                        <span className="text-[9px] uppercase tracking-wider text-slate-400 print:text-slate-600">
                          Thailand
                        </span>
                      </div>
                    </div>

                    {/* Legend & Price Tier Insight */}
                    <div className="flex-1 min-w-0 space-y-1.5 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-slate-200 print:text-slate-800">
                          <span className="w-2.5 h-2.5 rounded-full bg-[#C7F33C] shrink-0" />
                          Thailand {comtrade.thailandRank ? `(#${comtrade.thailandRank})` : ""}
                        </span>
                        <span className="font-bold tabular-nums text-[#C7F33C] print:text-lime-700">
                          {fmtUsd(comtrade.thailandImportUsd)}
                        </span>
                      </div>
                      {nonThTop && (
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 text-slate-300 truncate print:text-slate-700">
                            <span className="w-2.5 h-2.5 rounded-full bg-sky-400 shrink-0" />
                            {nonThTop.countryName} (#1 Competitor)
                          </span>
                          <span className="font-semibold tabular-nums text-sky-400 print:text-sky-700">
                            {nonThTop.sharePct.toFixed(1)}%
                          </span>
                        </div>
                      )}
                      <div className="pt-1 border-t border-[#4E4F50] text-[11px] text-slate-400 space-y-0.5 print:border-slate-200 print:text-slate-600">
                        {comtrade.thailandUsdPerKg && comtrade.avgWorldUsdPerKg && (
                          <div>
                            Thailand Avg{" "}
                            <strong className="text-slate-200 print:text-slate-900">
                              ${comtrade.thailandUsdPerKg.toFixed(2)}/kg
                            </strong>{" "}
                            vs. Market Avg ${comtrade.avgWorldUsdPerKg.toFixed(2)}/kg
                          </div>
                        )}
                        {mocRow && mocRow.thExportYtdThb > 0 && (
                          <div>
                            Thailand Export (MOC YTD):{" "}
                            <strong className="text-slate-200 print:text-slate-900">
                              {fmtThb(mocRow.thExportYtdThb)}
                            </strong>
                            {mocRow.yoyGrowthPct !== null && (
                              <span className={mocRow.yoyGrowthPct >= 0 ? " text-emerald-400" : " text-rose-400"}>
                                {" "}
                                ({mocRow.yoyGrowthPct >= 0 ? "+" : ""}
                                {mocRow.yoyGrowthPct.toFixed(1)}% YoY)
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Top Exporting Competitors Horizontal Bar Chart */}
                  <div className="space-y-1.5 pt-2 border-t border-[#4E4F50] print:border-slate-200">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 print:text-slate-600">
                      Top Exporting Countries into {countryCfg.code}
                    </div>
                    {comtrade.topCompetitors.slice(0, 6).map((comp) => (
                      <div key={comp.partnerCode} className="space-y-0.5">
                        <div className="flex items-center justify-between text-[11px] tabular-nums">
                          <span
                            className={
                              comp.isThailand
                                ? "font-bold text-[#C7F33C] print:text-lime-700"
                                : "text-slate-200 print:text-slate-800"
                            }
                          >
                            {comp.countryName}
                            {comp.usdPerKg ? ` · $${comp.usdPerKg.toFixed(1)}/kg` : ""}
                          </span>
                          <span className="text-slate-400 print:text-slate-700">
                            {fmtUsd(comp.valueUsd)} ({comp.sharePct.toFixed(1)}%)
                          </span>
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-[#252728] overflow-hidden print:bg-slate-200">
                          <div
                            className={`h-full rounded-full ${
                              comp.isThailand
                                ? "bg-[#C7F33C] print:bg-lime-600"
                                : "bg-sky-400/80 print:bg-sky-600"
                            }`}
                            style={{ width: `${Math.max(3, Math.min(100, comp.sharePct))}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              ) : (
                <div className="py-8 text-center space-y-1.5 text-xs text-slate-400">
                  <p>{comtrade?.note || "No UN Comtrade data available for this country and HS code yet."}</p>
                  {mocRow && mocRow.thExportYtdThb > 0 && (
                    <p className="text-slate-200 font-semibold print:text-slate-900">
                      Thailand MOC Reference: YTD exports to {countryCfg.name} totaled{" "}
                      {fmtThb(mocRow.thExportYtdThb)}
                    </p>
                  )}
                </div>
              )}
            </div>

            {/* RIGHT VISUAL: Reverse Ex-Work Waterfall + Local Price Corridor */}
            <div className="rounded-xl bg-[#3A3B3C] border border-[#4E4F50] p-4 space-y-3 print:bg-white print:border-slate-300">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-100 print:text-slate-900">
                  <TrendingUp className="w-3.5 h-3.5 text-[#C7F33C] print:text-lime-700" />
                  <span>Reverse Ex-Work Margin Waterfall</span>
                </div>
                <span className="text-[10px] text-slate-400 print:text-slate-600">
                  {waterfall.preset.label} · 20ft ({wf.unitsPerContainer.toLocaleString()} pcs)
                </span>
              </div>

              {/* Stepped Waterfall Horizontal Bars */}
              <div className="space-y-2.5 pt-1">
                {wfBars.map((bar) => (
                  <div key={bar.label} className="space-y-1">
                    <div className="flex items-center justify-between text-xs tabular-nums">
                      <span className="text-slate-200 print:text-slate-800">{bar.label}</span>
                      <span className="font-bold text-slate-100 print:text-slate-900">
                        ฿{bar.value.toFixed(1)}{" "}
                        <span className="text-[10px] font-normal text-slate-400">({bar.pct}%)</span>
                      </span>
                    </div>
                    <div className="h-2.5 w-full rounded-full bg-[#252728] overflow-hidden print:bg-slate-200">
                      <div className={`h-full rounded-full ${bar.color}`} style={{ width: `${bar.pct}%` }} />
                    </div>
                  </div>
                ))}
              </div>

              {/* Local Price Corridor */}
              <div className="pt-3 border-t border-[#4E4F50] space-y-2 print:border-slate-200">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-bold uppercase tracking-wider text-slate-300 print:text-slate-600">
                    Local Shelf Price Corridor ({scopedListings.length} listings)
                  </span>
                  {waterfall.isEstimatedShelf && (
                    <span className="text-amber-300 text-[10px] print:text-amber-700">Estimated Benchmark</span>
                  )}
                </div>

                {priceStats.min !== null && priceStats.median !== null && priceStats.max !== null ? (
                  <div className="grid grid-cols-3 gap-2 text-center bg-[#252728] border border-[#4E4F50] rounded-lg p-2 tabular-nums print:bg-slate-50 print:border-slate-300">
                    <div>
                      <div className="text-[10px] text-slate-400 print:text-slate-600">Lowest</div>
                      <div className="text-xs font-bold text-slate-200 print:text-slate-900">
                        ฿{Math.round(priceStats.min)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-[#C7F33C] print:text-lime-700">Median Shelf</div>
                      <div className="text-xs font-black text-[#C7F33C] print:text-lime-700">
                        ฿{Math.round(priceStats.median)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-400 print:text-slate-600">Premium</div>
                      <div className="text-xs font-bold text-slate-200 print:text-slate-900">
                        ฿{Math.round(priceStats.max)}
                      </div>
                    </div>
                  </div>
                ) : (
                  <p className="text-[11px] text-slate-300 print:text-slate-600">
                    No local retail prices scanned yet — using estimated benchmark shelf price of ฿
                    {wf.shelfPriceThb.toFixed(0)} for preliminary calculation.
                  </p>
                )}

                <div className="text-[11px] text-slate-400 flex flex-wrap gap-x-3 gap-y-1 tabular-nums print:text-slate-600">
                  <span>VAT {countryCfg.vatPct}%</span>
                  <span>FTA Duty {countryCfg.ftaDutyPct}%</span>
                  <span>20ft Sea {fmtThb(countryCfg.freight20ftThb)}</span>
                  <span>Freight/pc ฿{wf.seaFreightPerUnitThb.toFixed(1)}</span>
                </div>
              </div>
            </div>
          </div>

          {/* 4. Top 5 Verified Importers Ready to Pitch */}
          <div className="rounded-xl bg-[#3A3B3C] border border-[#4E4F50] p-4 space-y-2.5 print:bg-white print:border-slate-300 print-avoid-break">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-100 print:text-slate-900">
                <Building2 className="w-3.5 h-3.5 text-[#C7F33C] print:text-lime-700" />
                <span>Top 5 Target Importers in {countryCfg.name}</span>
              </div>
              <span className="text-[11px] text-slate-400 tabular-nums print:text-slate-600">
                Showing top {Math.min(5, scopedImporters.length)} of {scopedImporters.length}
              </span>
            </div>

            {scopedImporters.length > 0 ? (
              <div className="overflow-x-auto hide-scrollbar">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[#4E4F50] text-[10px] uppercase tracking-wider text-slate-400 print:border-slate-300 print:text-slate-600">
                      <th className="py-1.5 pr-3">Company</th>
                      <th className="py-1.5 pr-3">Source</th>
                      <th className="py-1.5 pr-3">Qualification</th>
                      <th className="py-1.5 pr-3">Contact</th>
                      <th className="py-1.5 text-right">Fit</th>
                    </tr>
                  </thead>
                  <tbody>
                    {scopedImporters.slice(0, 5).map((imp) => (
                      <tr
                        key={imp.id}
                        className="border-b border-[#4E4F50]/60 last:border-b-0 print:border-slate-200"
                      >
                        <td className="py-2 pr-3 font-semibold text-slate-100 print:text-slate-900">
                          {imp.companyName}
                        </td>
                        <td className="py-2 pr-3 text-emerald-400 print:text-emerald-700">{imp.source}</td>
                        <td className="py-2 pr-3 text-slate-300 print:text-slate-700">
                          {imp.qualification
                            ? `${imp.qualification.importExperience} · ${imp.qualification.businessRole.replace("_", " ")}`
                            : imp.shipmentCount
                              ? `${imp.shipmentCount} SKUs / Reg`
                              : "Ready to qualify"}
                        </td>
                        <td className="py-2 pr-3 text-slate-300 tabular-nums print:text-slate-700">
                          {imp.phone || imp.website || imp.email || "—"}
                        </td>
                        <td className="py-2 text-right font-bold text-[#C7F33C] tabular-nums print:text-lime-700">
                          {imp.fitScore}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-xs text-slate-300 py-3">
                No target importers recorded for {countryCfg.name} yet — use the &quot;+&quot; menu on the
                main toolbar to import from government registries or Google Maps.
              </p>
            )}
          </div>

          {/* 5. Regulatory, FTA & Entry Action Summary */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs print:grid-cols-3 print-avoid-break">
            <div className="rounded-xl bg-[#3A3B3C] border border-[#4E4F50] p-3.5 space-y-1 print:bg-slate-50 print:border-slate-300">
              <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-300 print:text-slate-600">
                <ShieldCheck className="w-3.5 h-3.5 text-[#C7F33C] print:text-lime-700" />
                <span>Regulatory &amp; Halal</span>
              </div>
              <p className="text-slate-200 leading-relaxed print:text-slate-800">{countryCfg.regSummary}</p>
              <div className="flex flex-wrap gap-1 pt-1">
                {countryCfg.riskTags.map((tag) => (
                  <span
                    key={tag}
                    className="px-2 py-0.5 rounded bg-[#252728] border border-[#4E4F50] text-[10px] text-slate-300 print:bg-white print:border-slate-300 print:text-slate-700"
                  >
                    {tag}
                  </span>
                ))}
              </div>
            </div>

            <div className="rounded-xl bg-[#3A3B3C] border border-[#4E4F50] p-3.5 space-y-1 print:bg-slate-50 print:border-slate-300">
              <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-300 print:text-slate-600">
                <Ship className="w-3.5 h-3.5 text-sky-400 print:text-sky-700" />
                <span>Logistics &amp; Tariff</span>
              </div>
              <p className="text-slate-200 leading-relaxed print:text-slate-800">
                FTA Duty <strong>{countryCfg.ftaDutyPct}%</strong> (MFN {countryCfg.mfnDutyPct}%) · VAT{" "}
                <strong>{countryCfg.vatPct}%</strong>
              </p>
              <p className="text-slate-400 print:text-slate-600">
                20ft Sea Freight est. {fmtThb(countryCfg.freight20ftThb)} · Risk: {countryCfg.riskLevel}
              </p>
            </div>

            <div className="rounded-xl bg-[#3A3B3C] border border-[#4E4F50] p-3.5 space-y-1 print:bg-slate-50 print:border-slate-300">
              <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-300 print:text-slate-600">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 print:text-emerald-700" />
                <span>Recommended Entry Mode</span>
              </div>
              <p className="text-slate-200 leading-relaxed print:text-slate-800">
                80% OBM (Carebeau / Enjoy / Homm) market pilot via 1–2 initial distributors (MOQ 3,000
                pcs/SKU), alongside 20% OEM proposals for private-label retail chains.
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
