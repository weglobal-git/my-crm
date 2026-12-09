"use client";

import { useMemo, useState } from "react";
import { ArrowRight, ChevronDown, ChevronUp } from "lucide-react";
import type { CountryMarketConfig } from "@/lib/plan/constants";
import type { ExportCatalogProductDto } from "@/lib/plan/plan-snapshot";
import {
  calculateReverseExWork,
  EXPORT_CHANNEL_PRESETS,
  getDefaultChannelPresetForCountry,
  type ExportChannelPresetId,
} from "@/lib/plan/pricing-waterfall";

interface ReverseExWorkCalculatorProps {
  countryConfig: CountryMarketConfig | null;
  selectedProduct: ExportCatalogProductDto | null;
  defaultShelfPriceThb: number | null;
  medianCompetitorPackG?: number | null;
}

export function ReverseExWorkCalculator({
  countryConfig,
  selectedProduct,
  defaultShelfPriceThb,
  medianCompetitorPackG,
}: ReverseExWorkCalculatorProps) {
  const defaultPresetId = getDefaultChannelPresetForCountry(countryConfig?.code);
  const defaultPreset =
    EXPORT_CHANNEL_PRESETS.find((p) => p.id === defaultPresetId) || EXPORT_CHANNEL_PRESETS[0];

  // Progressive disclosure: collapsed by default so user sees the executive verdict first
  const [expanded, setExpanded] = useState(false);
  const [presetId, setPresetId] = useState<ExportChannelPresetId>(defaultPresetId);
  const [containerType, setContainerType] = useState<"20ft" | "40ft">("20ft");
  const [shelfOverride, setShelfOverride] = useState<number | null>(null);
  const [vatOverride, setVatOverride] = useState<number | null>(null);
  const [platformGpPct, setPlatformGpPct] = useState<number>(defaultPreset.platformGpPct);
  const [distMarginPct, setDistMarginPct] = useState<number>(defaultPreset.distributorMarginPct);
  const [localMktPct, setLocalMktPct] = useState<number>(defaultPreset.localMarketingPct);
  const [dutyOverride, setDutyOverride] = useState<number | null>(null);
  const [clearancePct, setClearancePct] = useState<number>(defaultPreset.importClearancePct);
  const [thExportThb, setThExportThb] = useState<number>(15000);

  const resetKey = `${countryConfig?.code || "GLOBAL"}:${defaultShelfPriceThb ?? 0}`;
  const [lastResetKey, setLastResetKey] = useState(resetKey);
  if (lastResetKey !== resetKey) {
    const nextPresetId = getDefaultChannelPresetForCountry(countryConfig?.code);
    const nextPreset =
      EXPORT_CHANNEL_PRESETS.find((p) => p.id === nextPresetId) || EXPORT_CHANNEL_PRESETS[0];
    setLastResetKey(resetKey);
    setShelfOverride(null);
    setVatOverride(null);
    setDutyOverride(null);
    setPresetId(nextPresetId);
    setPlatformGpPct(nextPreset.platformGpPct);
    setDistMarginPct(nextPreset.distributorMarginPct);
    setLocalMktPct(nextPreset.localMarketingPct);
    setClearancePct(nextPreset.importClearancePct);
  }

  const shelfPriceThb =
    shelfOverride ??
    (defaultShelfPriceThb && defaultShelfPriceThb > 0 ? Math.round(defaultShelfPriceThb * 10) / 10 : 180);
  const vatPct = vatOverride ?? (countryConfig?.vatPct ?? 10);
  const importDutyPct = dutyOverride ?? (countryConfig?.ftaDutyPct ?? 0);
  const baseFreight20ft = countryConfig?.freight20ftThb ?? 45000;
  const freightContainerThb = containerType === "40ft" ? Math.round(baseFreight20ft * 1.65) : baseFreight20ft;

  const result = useMemo(
    () =>
      calculateReverseExWork({
        shelfPriceThb,
        vatPct,
        platformGpPct,
        distributorMarginPct: distMarginPct,
        localMarketingPct: localMktPct,
        importDutyPct,
        importClearancePct: clearancePct,
        containerType,
        freightContainerThb,
        thExportClearanceThb: thExportThb,
        cbmPerCarton: selectedProduct?.cbm,
        unitsPerCarton: selectedProduct?.cartonQuantity,
        currentExWorkPriceThb: selectedProduct?.price,
        currentFactoryCostThb: selectedProduct?.productCost,
        targetGrossMarginPct: 50,
      }),
    [
      shelfPriceThb,
      vatPct,
      platformGpPct,
      distMarginPct,
      localMktPct,
      importDutyPct,
      clearancePct,
      containerType,
      freightContainerThb,
      thExportThb,
      selectedProduct,
    ]
  );

  const applyPreset = (id: ExportChannelPresetId) => {
    const p = EXPORT_CHANNEL_PRESETS.find((x) => x.id === id);
    if (!p) return;
    setPresetId(id);
    setPlatformGpPct(p.platformGpPct);
    setDistMarginPct(p.distributorMarginPct);
    setLocalMktPct(p.localMarketingPct);
    setClearancePct(p.importClearancePct);
  };

  const verdict =
    result.verdict === "GO"
      ? { label: "GO — Ready to Quote", cls: "text-emerald-400" }
      : result.verdict === "ADJUST"
        ? { label: "ADJUST — Review Margin / Pack Size", cls: "text-amber-300" }
        : { label: "HIGH GAP — Re-evaluate Spec", cls: "text-rose-400" };

  const showPackMismatch =
    selectedProduct?.netWeight &&
    medianCompetitorPackG &&
    Math.abs(selectedProduct.netWeight * 1000 - medianCompetitorPackG) >= 150;

  const numCls =
    "bg-transparent border-b border-[#4E4F50] focus:border-[#C7F33C] text-right text-xs text-slate-100 outline-none tabular-nums";

  return (
    <div className="bg-[#3A3B3C] border border-[#4E4F50] rounded-2xl p-4 shrink-0">
      {/* Executive Verdict Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-4 tabular-nums">
          {/* Shelf Price (Editable inline) */}
          <div className="flex items-baseline gap-2">
            <span className="text-xs text-slate-400">Avg. Shelf</span>
            <span className="inline-flex items-baseline">
              <span className="text-xs text-slate-400 mr-0.5">฿</span>
              <input
                id="calc-shelf-price"
                name="shelfPriceThb"
                aria-label="Average Shelf Price THB"
                type="number"
                min={1}
                step="0.1"
                value={shelfPriceThb}
                onChange={(e) => setShelfOverride(Math.max(0, parseFloat(e.target.value) || 0))}
                className="w-16 bg-transparent border-b border-[#4E4F50] focus:border-[#C7F33C] text-base font-bold text-slate-100 text-right outline-none tabular-nums"
              />
            </span>
          </div>

          <ArrowRight className="w-4 h-4 text-slate-500 shrink-0" />

          {/* Max Ex-Work + Verdict */}
          <div className="flex flex-wrap items-baseline gap-2">
            <span className="text-xs text-slate-400">Max Ex-Work</span>
            <span className="text-lg font-extrabold text-[#C7F33C]">
              ฿{result.targetExWorkThb.toFixed(1)}
            </span>
            <span className={`text-xs font-bold ${verdict.cls}`}>{verdict.label}</span>
          </div>

          {/* Factory Comparison */}
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
            {selectedProduct?.price && (
              <span>
                SB <strong className="text-slate-200">฿{selectedProduct.price}</strong>
                {showPackMismatch && (
                  <span className="text-amber-300 ml-1">
                    ({Math.round((selectedProduct.netWeight || 0) * 1000)}g vs ~{medianCompetitorPackG}g)
                  </span>
                )}
              </span>
            )}
            <span>·</span>
            <span>
              Target Cost{" "}
              <strong className="text-slate-200">≤ ฿{result.targetFactoryCostThb.toFixed(1)}</strong>
            </span>
            {result.estimatedGmPct !== null && (
              <>
                <span>·</span>
                <span
                  className={
                    result.estimatedGmPct >= 40
                      ? "text-emerald-400 font-medium"
                      : result.estimatedGmPct >= 20
                        ? "text-amber-300 font-medium"
                        : "text-rose-400 font-medium"
                  }
                >
                  GM {result.estimatedGmPct.toFixed(1)}%
                </span>
              </>
            )}
          </div>
        </div>

        {/* Right Control: Toggle Cost Assumptions */}
        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#252728] border border-[#4E4F50] text-xs font-semibold text-slate-300 hover:text-white hover:border-slate-400 transition-colors cursor-pointer"
          >
            <span>Cost Assumptions</span>
            {expanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {/* Collapsible Full Cost Breakdown */}
      {expanded && (
        <div className="mt-3.5 pt-3.5 border-t border-[#4E4F50]/60 space-y-3">
          {/* Channel Presets + Container */}
          <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-slate-400 font-medium">Channel:</span>
              {EXPORT_CHANNEL_PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => applyPreset(p.id)}
                  className={`cursor-pointer transition-colors ${
                    presetId === p.id ? "text-[#C7F33C] font-semibold" : "text-slate-400 hover:text-slate-100"
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2 text-slate-400 tabular-nums">
              <span>{(result.unitsPerContainer / 1000).toFixed(1)}k pcs / container</span>
              {(["20ft", "40ft"] as const).map((ct) => (
                <button
                  key={ct}
                  type="button"
                  onClick={() => setContainerType(ct)}
                  className={`px-2 py-0.5 rounded-full cursor-pointer transition-colors ${
                    containerType === ct
                      ? "bg-[#252728] border border-[#4E4F50] text-[#C7F33C] font-semibold"
                      : "hover:text-slate-100"
                  }`}
                >
                  {ct}
                </button>
              ))}
            </div>
          </div>

          {/* 2-Column Breakdown */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs tabular-nums">
            <div className="flex items-center justify-between bg-[#252728] border border-[#4E4F50]/60 rounded-xl px-3 py-2">
              <span className="text-slate-400">− VAT / Platform GP</span>
              <div className="flex items-center gap-3">
                <span>
                  <input
                    id="calc-vat-pct"
                    name="vatPct"
                    aria-label="VAT %"
                    type="number"
                    min={0}
                    max={40}
                    value={vatPct}
                    onChange={(e) => setVatOverride(Math.max(0, parseFloat(e.target.value) || 0))}
                    className={`${numCls} w-8`}
                  />
                  <span className="text-slate-500 mx-1">/</span>
                  <input
                    id="calc-platform-gp"
                    name="platformGpPct"
                    aria-label="Platform GP %"
                    type="number"
                    min={0}
                    max={70}
                    value={platformGpPct}
                    onChange={(e) => setPlatformGpPct(Math.max(0, parseFloat(e.target.value) || 0))}
                    className={`${numCls} w-8`}
                  />
                  <span className="text-slate-400 ml-0.5">%</span>
                </span>
                <span className="w-16 text-right text-slate-200">฿{result.afterPlatformGpThb.toFixed(1)}</span>
              </div>
            </div>

            <div className="flex items-center justify-between bg-[#252728] border border-[#4E4F50]/60 rounded-xl px-3 py-2">
              <span className="text-slate-400">− Distributor + Marketing</span>
              <div className="flex items-center gap-3">
                <span>
                  <input
                    id="calc-dist-margin"
                    name="distMarginPct"
                    aria-label="Distributor Margin %"
                    type="number"
                    min={0}
                    max={60}
                    value={distMarginPct}
                    onChange={(e) => setDistMarginPct(Math.max(0, parseFloat(e.target.value) || 0))}
                    className={`${numCls} w-8`}
                  />
                  <span className="text-slate-500 mx-1">+</span>
                  <input
                    id="calc-local-mkt"
                    name="localMktPct"
                    aria-label="Local Marketing %"
                    type="number"
                    min={0}
                    max={40}
                    value={localMktPct}
                    onChange={(e) => setLocalMktPct(Math.max(0, parseFloat(e.target.value) || 0))}
                    className={`${numCls} w-7`}
                  />
                  <span className="text-slate-400 ml-0.5">%</span>
                </span>
                <span className="w-16 text-right text-slate-200">฿{result.targetLandedDdpThb.toFixed(1)}</span>
              </div>
            </div>

            <div className="flex items-center justify-between bg-[#252728] border border-[#4E4F50]/60 rounded-xl px-3 py-2">
              <span className="text-slate-400">− Import Duty + Clearance/FDA</span>
              <div className="flex items-center gap-3">
                <span>
                  <input
                    id="calc-import-duty"
                    name="importDutyPct"
                    aria-label="Import Duty %"
                    type="number"
                    min={0}
                    max={50}
                    value={importDutyPct}
                    onChange={(e) => setDutyOverride(Math.max(0, parseFloat(e.target.value) || 0))}
                    className={`${numCls} w-8`}
                  />
                  <span className="text-slate-500 mx-1">+</span>
                  <input
                    id="calc-clearance-pct"
                    name="clearancePct"
                    aria-label="Clearance and FDA %"
                    type="number"
                    min={0}
                    max={30}
                    value={clearancePct}
                    onChange={(e) => setClearancePct(Math.max(0, parseFloat(e.target.value) || 0))}
                    className={`${numCls} w-7`}
                  />
                  <span className="text-slate-400 ml-0.5">%</span>
                </span>
                <span className="w-16 text-right text-slate-200">฿{result.targetCifThb.toFixed(1)}</span>
              </div>
            </div>

            <div className="flex items-center justify-between bg-[#252728] border border-[#4E4F50]/60 rounded-xl px-3 py-2">
              <span className="text-slate-400">
                − Sea Freight (฿{(freightContainerThb / 1000).toFixed(0)}k) + TH Export
              </span>
              <div className="flex items-center gap-3">
                <span>
                  <span className="text-slate-400 mr-0.5">฿</span>
                  <input
                    id="calc-th-export"
                    name="thExportThb"
                    aria-label="TH Export Clearance THB per container"
                    type="number"
                    min={0}
                    step={1000}
                    value={thExportThb}
                    onChange={(e) => setThExportThb(Math.max(0, parseFloat(e.target.value) || 0))}
                    className={`${numCls} w-14`}
                  />
                </span>
                <span className="w-16 text-right text-emerald-400 font-medium">
                  FOB ฿{result.maxFobThb.toFixed(1)}
                </span>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
