/**
 * Pure shared Reverse Ex-Work Pricing Engine (client & server safe — NO server-only imports).
 * Works backward from Destination Platform / Shelf Price through:
 *   Shelf -> -VAT -> -Platform/Retailer GP -> -Distributor Margin & Local Mkt ->
 *   -Import Duty (FTA) & Customs/FDA -> -Ocean Freight (from real SKU CBM) ->
 *   -Thailand Origin Export Clearance -> Target Ex-Work Factory Price (THB/unit).
 */

export type ExportChannelPresetId = "ecom" | "amazon_fba" | "modern_trade" | "wholesale";

export interface ExportChannelPreset {
  id: ExportChannelPresetId;
  label: string;
  platformGpPct: number;
  distributorMarginPct: number;
  localMarketingPct: number;
  importClearancePct: number;
}

export const EXPORT_CHANNEL_PRESETS: ExportChannelPreset[] = [
  {
    id: "ecom",
    label: "Lazada / Shopee",
    platformGpPct: 22,
    distributorMarginPct: 25,
    localMarketingPct: 5,
    importClearancePct: 5,
  },
  {
    id: "amazon_fba",
    label: "Amazon FBA",
    platformGpPct: 32,
    distributorMarginPct: 22,
    localMarketingPct: 6,
    importClearancePct: 5,
  },
  {
    id: "modern_trade",
    label: "Modern Trade",
    platformGpPct: 38,
    distributorMarginPct: 22,
    localMarketingPct: 5,
    importClearancePct: 5,
  },
  {
    id: "wholesale",
    label: "Wholesale Dist.",
    platformGpPct: 15,
    distributorMarginPct: 25,
    localMarketingPct: 3,
    importClearancePct: 5,
  },
];

export interface ReverseExWorkInput {
  shelfPriceThb: number;
  vatPct: number;
  platformGpPct: number;
  distributorMarginPct: number;
  localMarketingPct?: number;
  importDutyPct: number;
  importClearancePct?: number;
  containerType?: "20ft" | "40ft";
  freightContainerThb: number;
  thExportClearanceThb?: number;
  cbmPerCarton?: number | null;
  unitsPerCarton?: number | null;
  currentExWorkPriceThb?: number | null;
  currentFactoryCostThb?: number | null;
  targetGrossMarginPct?: number;
}

export type ExWorkVerdict = "GO" | "ADJUST" | "NEW_RD";

export interface ReverseExWorkOutput {
  shelfPriceThb: number;
  exVatPriceThb: number;
  afterPlatformGpThb: number;
  targetLandedDdpThb: number;
  targetCifThb: number;
  cartonsPerContainer: number;
  unitsPerContainer: number;
  seaFreightPerUnitThb: number;
  maxFobThb: number;
  thExportPerUnitThb: number;
  targetExWorkThb: number;
  targetFactoryCostThb: number;
  estimatedGmPct: number | null;
  exWorkGapThb: number | null;
  verdict: ExWorkVerdict;
}

export function getDefaultChannelPresetForCountry(countryCode?: string | null): ExportChannelPresetId {
  const code = (countryCode || "").trim().toUpperCase();
  if (["AE", "SA", "GB", "US", "JP", "AU", "DE", "IN"].includes(code)) {
    return "amazon_fba";
  }
  return "ecom";
}

/**
 * Computes a robust median shelf price in THB:
 * - Filters out non-positive/NaN values
 * - Strips extreme upper outliers (> 2.8x raw median when n >= 4, e.g. professional salon kits)
 * - Uses true median (average of middle two elements for even counts)
 */
export function computeRobustMedian(prices: number[]): number | null {
  const valid = prices.filter((v) => typeof v === "number" && Number.isFinite(v) && v > 0).sort((a, b) => a - b);
  if (valid.length === 0) return null;
  const rawMid = valid[Math.floor(valid.length / 2)];
  const trimmed =
    valid.length >= 4
      ? valid.filter((v) => v <= rawMid * 2.8 && v >= rawMid * 0.25)
      : valid;
  const arr = trimmed.length > 0 ? trimmed : valid;
  const m = Math.floor(arr.length / 2);
  const med = arr.length % 2 === 1 ? arr[m] : (arr[m - 1] + arr[m]) / 2;
  return Math.round(med * 100) / 100;
}

/**
 * Extracts pack weight/volume in grams/ml from a product title (e.g. "350g", "500 ml", "12oz" -> 355).
 */
export function extractPackSizeGramsOrMl(title: string): number | null {
  if (!title) return null;
  const gMatch = /(\d+(?:\.\d+)?)\s*(?:g|gm|gms|gram|grams|ml|mL)\b/i.exec(title);
  if (gMatch) {
    const n = parseFloat(gMatch[1]);
    if (Number.isFinite(n) && n >= 10 && n <= 5000) return Math.round(n);
  }
  const kgMatch = /(\d+(?:\.\d+)?)\s*(?:kg|l|liter|litre)\b/i.exec(title);
  if (kgMatch) {
    const n = parseFloat(kgMatch[1]) * 1000;
    if (Number.isFinite(n) && n >= 100 && n <= 10000) return Math.round(n);
  }
  const ozMatch = /(\d+(?:\.\d+)?)\s*(?:fl\.?\s*oz|oz|ounce)\b/i.exec(title);
  if (ozMatch) {
    const n = parseFloat(ozMatch[1]) * 29.57;
    if (Number.isFinite(n) && n >= 15 && n <= 5000) return Math.round(n);
  }
  return null;
}

export function computeUnitsPerContainer(
  cbmPerCarton?: number | null,
  unitsPerCarton?: number | null,
  containerType: "20ft" | "40ft" = "20ft"
): { cartonsPerContainer: number; unitsPerContainer: number } {
  const usableCbm = containerType === "40ft" ? 58 : 28;
  const cbm =
    typeof cbmPerCarton === "number" && Number.isFinite(cbmPerCarton) && cbmPerCarton > 0.001
      ? cbmPerCarton
      : 0.02;
  const pcs =
    typeof unitsPerCarton === "number" && Number.isFinite(unitsPerCarton) && unitsPerCarton > 0
      ? Math.round(unitsPerCarton)
      : 12;
  const cartonsPerContainer = Math.max(1, Math.floor(usableCbm / cbm));
  const unitsPerContainer = cartonsPerContainer * pcs;
  return { cartonsPerContainer, unitsPerContainer };
}

function safeFinite(v: unknown, fallback: number): number {
  return typeof v === "number" && Number.isFinite(v) ? v : fallback;
}

export function calculateReverseExWork(input: ReverseExWorkInput): ReverseExWorkOutput {
  const round2 = (n: number) => (Number.isFinite(n) ? Math.round(n * 100) / 100 : 0);
  const shelf = Math.max(0, safeFinite(input.shelfPriceThb, 0));
  const vatRate = Math.max(0, safeFinite(input.vatPct, 0)) / 100;
  const platGp = Math.min(0.85, Math.max(0, safeFinite(input.platformGpPct, 22) / 100));
  const distCombined = Math.min(
    0.85,
    Math.max(
      0,
      (safeFinite(input.distributorMarginPct, 25) + safeFinite(input.localMarketingPct, 0)) / 100
    )
  );
  const importProcessRate = Math.max(
    0,
    (safeFinite(input.importDutyPct, 0) + safeFinite(input.importClearancePct, 5)) / 100
  );
  const targetGm = Math.min(0.85, Math.max(0.1, safeFinite(input.targetGrossMarginPct, 50) / 100));

  const containerType = input.containerType ?? "20ft";
  const { cartonsPerContainer, unitsPerContainer } = computeUnitsPerContainer(
    input.cbmPerCarton,
    input.unitsPerCarton,
    containerType
  );

  // 40ft ocean freight is typically ~1.65x of 20ft baseline when user toggles container size
  const effectiveFreightThb = Math.max(0, safeFinite(input.freightContainerThb, 45000));
  const thExportTotalThb = Math.max(0, safeFinite(input.thExportClearanceThb, 15000));

  const seaFreightPerUnitThb = effectiveFreightThb / unitsPerContainer;
  const thExportPerUnitThb = thExportTotalThb / unitsPerContainer;

  const exVatPriceThb = shelf / (1 + vatRate);
  const afterPlatformGpThb = exVatPriceThb * (1 - platGp);
  const targetLandedDdpThb = afterPlatformGpThb * (1 - distCombined);
  const targetCifThb = targetLandedDdpThb / (1 + importProcessRate);
  const maxFobThb = Math.max(0, targetCifThb - seaFreightPerUnitThb);
  const targetExWorkThb = Math.max(0, maxFobThb - thExportPerUnitThb);
  const targetFactoryCostThb = targetExWorkThb * (1 - targetGm);

  const curExWork =
    typeof input.currentExWorkPriceThb === "number" && input.currentExWorkPriceThb > 0
      ? input.currentExWorkPriceThb
      : null;
  const curCost =
    typeof input.currentFactoryCostThb === "number" && input.currentFactoryCostThb > 0
      ? input.currentFactoryCostThb
      : null;

  const estimatedGmPct =
    curCost !== null && targetExWorkThb > 0
      ? Math.round(((targetExWorkThb - curCost) / targetExWorkThb) * 1000) / 10
      : null;
  const exWorkGapThb = curExWork !== null ? round2(targetExWorkThb - curExWork) : null;

  let verdict: ExWorkVerdict = "ADJUST";
  if (curExWork !== null) {
    if (targetExWorkThb >= curExWork * 0.95) verdict = "GO";
    else if (targetExWorkThb >= curExWork * 0.78) verdict = "ADJUST";
    else verdict = "NEW_RD";
  } else if (estimatedGmPct !== null) {
    if (estimatedGmPct >= 40) verdict = "GO";
    else if (estimatedGmPct >= 25) verdict = "ADJUST";
    else verdict = "NEW_RD";
  } else {
    if (targetExWorkThb >= 35) verdict = "GO";
    else if (targetExWorkThb >= 20) verdict = "ADJUST";
    else verdict = "NEW_RD";
  }

  return {
    shelfPriceThb: round2(shelf),
    exVatPriceThb: round2(exVatPriceThb),
    afterPlatformGpThb: round2(afterPlatformGpThb),
    targetLandedDdpThb: round2(targetLandedDdpThb),
    targetCifThb: round2(targetCifThb),
    cartonsPerContainer,
    unitsPerContainer,
    seaFreightPerUnitThb: round2(seaFreightPerUnitThb),
    maxFobThb: round2(maxFobThb),
    thExportPerUnitThb: round2(thExportPerUnitThb),
    targetExWorkThb: round2(targetExWorkThb),
    targetFactoryCostThb: round2(targetFactoryCostThb),
    estimatedGmPct,
    exWorkGapThb,
    verdict,
  };
}

/**
 * Evaluates how well a specific CRM SKU's ฿/kg fits a destination country's MOC average ฿/kg.
 */
export function evaluateSkuMarketPriceFit(
  skuThbPerKg: number | null,
  mocAvgThbPerKg: number | null
): "STRONG" | "OK" | "STRETCH" | null {
  if (!skuThbPerKg || skuThbPerKg <= 0 || !mocAvgThbPerKg || mocAvgThbPerKg <= 0) return null;
  const ratio = skuThbPerKg / mocAvgThbPerKg;
  if (ratio <= 1.25) return "STRONG";
  if (ratio <= 1.85) return "OK";
  return "STRETCH";
}
