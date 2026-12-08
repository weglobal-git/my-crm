import {
  DEFAULT_USD_THB_RATE,
  PriceStepTier,
  calculateTierPrice,
} from "./product-dto";
import {
  QuotationCurrency,
  convertThbToQuoteCurrency,
  getCurrencySymbol,
} from "@/lib/quotation/quotation-dto";

export interface CatalogVariantPriceOverride {
  exportPrice?: number;
  stepPrices?: Record<number, number>;
}

export type CatalogManualOverridesMap = Record<
  string,
  Record<string, CatalogVariantPriceOverride>
>;

export type CatalogManualOverridesByCurrency = Record<
  QuotationCurrency,
  CatalogManualOverridesMap
>;

export function createEmptyCatalogManualOverrides(): CatalogManualOverridesByCurrency {
  return { THB: {}, USD: {} };
}

/**
 * Resolves Product Catalog display prices using the exact same THB -> USD conversion
 * and step-tier rounding pipeline as Formal Quotation (`convertThbToQuoteCurrency` + `calculateTierPrice`).
 */
export function resolveCatalogVariantPricing({
  rawBaseThb,
  tiers,
  currency,
  exchangeRate = DEFAULT_USD_THB_RATE,
  showOnlyStep,
  pricingMode,
  vOverride,
}: {
  rawBaseThb: number;
  tiers: PriceStepTier[];
  currency: QuotationCurrency;
  exchangeRate?: number;
  showOnlyStep: number | null;
  pricingMode: "auto" | "manual";
  vOverride?: CatalogVariantPriceOverride;
}): {
  baseExportPrice: number;
  finalExportPrice: number;
  targetStepIdx: number;
  resolveTierPrice: (tierIdx: number, discountPercent: number) => number;
} {
  const autoBasePrice = convertThbToQuoteCurrency(rawBaseThb, currency, exchangeRate);
  const baseExportPrice =
    pricingMode === "manual" && vOverride?.exportPrice !== undefined
      ? vOverride.exportPrice
      : autoBasePrice;

  const resolveTierPrice = (tierIdx: number, discountPercent: number): number => {
    const autoTierPrice = calculateTierPrice(baseExportPrice, discountPercent);
    if (pricingMode === "manual" && vOverride?.stepPrices?.[tierIdx] !== undefined) {
      return vOverride.stepPrices[tierIdx];
    }
    return autoTierPrice;
  };

  if (showOnlyStep === null || tiers.length === 0) {
    return {
      baseExportPrice,
      finalExportPrice: baseExportPrice,
      targetStepIdx: -1,
      resolveTierPrice,
    };
  }

  const targetStepIdx = Math.min(showOnlyStep - 1, tiers.length - 1);
  const finalExportPrice = resolveTierPrice(
    targetStepIdx,
    tiers[targetStepIdx].discountPercent
  );

  return {
    baseExportPrice,
    finalExportPrice,
    targetStepIdx,
    resolveTierPrice,
  };
}

export function formatCatalogPriceNumber(
  num: number | null | undefined,
  currency: QuotationCurrency
): string {
  if (num === null || num === undefined || !Number.isFinite(num)) return "—";
  return num.toLocaleString("en-US", {
    minimumFractionDigits: currency === "USD" ? 2 : 0,
    maximumFractionDigits: 2,
  });
}

export function formatCatalogCsvTierPrice(
  tier: PriceStepTier,
  tierPrice: number,
  currency: QuotationCurrency
): string {
  const symbol = getCurrencySymbol(currency);
  const range = `${tier.minQuantity}-${tier.maxQuantity || "+"} ctns`;
  return `${range}: ${symbol}${formatCatalogPriceNumber(tierPrice, currency)}`;
}
