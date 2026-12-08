"use client";

import { useMemo, useState } from "react";
import { ArrowRight, ChevronDown, ChevronUp, FlaskConical } from "lucide-react";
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
  onCreateRdBrief: (payload: {
    track: "FAST_TRACK" | "FULL_RD";
    selectedProductId?: string | null;
    targetShelfPriceThb: number;
    maxFobThb: number;
    targetExWorkThb: number;
    targetFactoryCostThb: number;
  }) => Promise<void>;
}

export function ReverseExWorkCalculator({
  countryConfig,
  selectedProduct,
  defaultShelfPriceThb,
  medianCompetitorPackG,
  onCreateRdBrief,
}: ReverseExWorkCalculatorProps) {
  const defaultPresetId = getDefaultChannelPresetForCountry(countryConfig?.code);
  const defaultPreset =
    EXPORT_CHANNEL_PRESETS.find((p) => p.id === defaultPresetId) || EXPORT_CHANNEL_PRESETS[0];

  // Progressive disclosure: collapsed by default so user sees the 3-second Verdict first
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
  const [isCreating, setIsCreating] = useState(false);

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
      ? { label: "GO · ขายได้", cls: "text-emerald-400" }
      : result.verdict === "ADJUST"
        ? { label: "ADJUST · ปรับขนาด/ราคา", cls: "text-amber-300" }
        : { label: "NEW R&D · พัฒนาสูตรใหม่", cls: "text-rose-400" };

  const triggerRd = async () => {
    setIsCreating(true);
    try {
      await onCreateRdBrief({
        track: result.verdict === "NEW_RD" ? "FULL_RD" : "FAST_TRACK",
        selectedProductId: selectedProduct?.id ?? null,
        targetShelfPriceThb: result.shelfPriceThb,
        maxFobThb: result.maxFobThb,
        targetExWorkThb: result.targetExWorkThb,
        targetFactoryCostThb: result.targetFactoryCostThb,
      });
    } finally {
      setIsCreating(false);
    }
  };

  const showPackMismatch =
    selectedProduct?.netWeight &&
    medianCompetitorPackG &&
    Math.abs(selectedProduct.netWeight * 1000 - medianCompetitorPackG) >= 150;

  const numCls =
    "bg-transparent border-b border-[#4E4F50] focus:border-[#C7F33C] text-right text-xs text-slate-100 outline-none tabular-nums";

  return (
    <div className="border-b border-[#3A3B3C] py-3.5 shrink-0">
      {/* 3-Second Executive Verdict Bar (Single Clean Row) */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-5 tabular-nums">
          {/* Shelf Price (Editable inline) */}
          <div className="flex items-baseline gap-2">
            <span className="text-xs text-slate-400">หน้าร้านเฉลี่ย</span>
            <span className="inline-flex items-baseline">
              <span className="text-xs text-slate-400 mr-0.5">฿</span>
              <input
                id="calc-shelf-price"
                name="shelfPriceThb"
                aria-label="Platform Shelf Price THB"
                type="number"
                min={1}
                step="0.1"
                value={shelfPriceThb}
                onChange={(e) => setShelfOverride(Math.max(0, parseFloat(e.target.value) || 0))}
                className="w-16 bg-transparent border-b border-[#4E4F50] focus:border-[#C7F33C] text-base font-bold text-slate-100 text-right outline-none tabular-nums"
              />
            </span>
          </div>

          <ArrowRight className="w-4 h-4 text-slate-600 shrink-0" />

          {/* Max Ex-Work + Verdict */}
          <div className="flex flex-wrap items-baseline gap-2.5">
            <span className="text-xs text-slate-400">Ex-Work สูงสุด</span>
            <span className="text-lg font-extrabold text-[#C7F33C]">
              ฿{result.targetExWorkThb.toFixed(1)}
            </span>
            <span className={`text-xs font-bold ${verdict.cls}`}>{verdict.label}</span>
          </div>

          {/* Factory Comparison */}
          <div className="flex flex-wrap items-center gap-2.5 text-xs text-slate-400">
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
              R&amp;D Cost{" "}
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

        {/* Right Controls: Toggle Formula + Create RD-03 */}
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="inline-flex items-center gap-1 text-xs text-slate-300 hover:text-white cursor-pointer"
          >
            <span>ปรับสมมติฐานต้นทุน</span>
            {expanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>

          <button
            type="button"
            disabled={isCreating || !countryConfig}
            onClick={() => void triggerRd()}
            title={countryConfig ? "สร้างใบขอตัวอย่าง FM RD-03 จากตัวเลขนี้" : "เลือกประเทศก่อน"}
            className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#3A3B3C] border border-[#4E4F50] text-xs font-semibold text-slate-100 hover:border-[#C7F33C] hover:text-[#C7F33C] disabled:opacity-40 cursor-pointer"
          >
            <FlaskConical className="w-3.5 h-3.5 text-[#C7F33C]" />
            <span>{isCreating ? "กำลังสร้าง..." : "สร้างใบขอแล็บ RD-03"}</span>
          </button>
        </div>
      </div>

      {/* Collapsible Full Cost Breakdown (Hidden until user asks to tweak assumptions) */}
      {expanded && (
        <div className="mt-4 pt-3 border-t border-[#3A3B3C]/70 space-y-3">
          {/* Channel Presets + Container */}
          <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-4">
              <span className="text-slate-500">ช่องทางขาย:</span>
              {EXPORT_CHANNEL_PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => applyPreset(p.id)}
                  className={`cursor-pointer ${
                    presetId === p.id ? "text-[#C7F33C] font-semibold" : "text-slate-400 hover:text-slate-100"
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2 text-slate-400 tabular-nums">
              <span>{(result.unitsPerContainer / 1000).toFixed(1)}k ชิ้น / ตู้</span>
              {(["20ft", "40ft"] as const).map((ct) => (
                <button
                  key={ct}
                  type="button"
                  onClick={() => setContainerType(ct)}
                  className={`px-2 py-0.5 rounded-full cursor-pointer ${
                    containerType === ct
                      ? "bg-[#3A3B3C] text-[#C7F33C] font-semibold"
                      : "hover:text-slate-100"
                  }`}
                >
                  {ct}
                </button>
              ))}
            </div>
          </div>

          {/* Spacious 2-Column Borderless Breakdown */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-x-10 text-xs tabular-nums">
            <div className="flex items-center justify-between py-2 border-b border-[#3A3B3C]/50">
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

            <div className="flex items-center justify-between py-2 border-b border-[#3A3B3C]/50">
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

            <div className="flex items-center justify-between py-2 border-b border-[#3A3B3C]/50">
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

            <div className="flex items-center justify-between py-2 border-b border-[#3A3B3C]/50">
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
