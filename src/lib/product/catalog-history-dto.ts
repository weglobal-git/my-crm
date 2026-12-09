import {
  DEFAULT_USD_THB_RATE,
  ProductListItemDTO,
  ProductOverviewDTO,
  parsePriceConditions,
  resolveCatalogPrintProductVariants,
} from "./product-dto";
import {
  CatalogManualOverridesByCurrency,
  CatalogManualOverridesMap,
  createEmptyCatalogManualOverrides,
  formatCatalogCsvTierPrice,
  resolveCatalogVariantPricing,
} from "./catalog-pricing";
import { QuotationCurrency } from "@/lib/quotation/quotation-dto";
import { matchesSmartSearch, prepareSmartSearchQuery } from "@/lib/smart-search";

export interface ProductCatalogOptionsSnapshot {
  layoutMode: "grid" | "list";
  sortBy: "type" | "brand" | "default";
  groupByCategory: boolean;
  showImage: boolean;
  showClickImageLink: boolean;
  showType: boolean;
  showTopSell: boolean;
  showFormulas: boolean;
  showHsCode: boolean;
  showCartonGrossWeight: boolean;
  showCartonDimension: boolean;
  showCartonQuantity: boolean;
  showCbmContainer: boolean;
  showExportPrice: boolean;
  showStepPrice: boolean;
  maxSteps: number | "all";
  showOnlyStep: number | null;
  showExclusiveDistributor: boolean;
  showDocHeader: boolean;
  showDocFooter: boolean;
  pricingMode: "auto" | "manual";
  currency: QuotationCurrency;
  exchangeRate: number;
}

export const DEFAULT_PRODUCT_CATALOG_OPTIONS: ProductCatalogOptionsSnapshot = {
  layoutMode: "list",
  sortBy: "type",
  groupByCategory: true,
  showImage: true,
  showClickImageLink: true,
  showType: true,
  showTopSell: true,
  showFormulas: true,
  showHsCode: true,
  showCartonGrossWeight: true,
  showCartonDimension: true,
  showCartonQuantity: true,
  showCbmContainer: false,
  showExportPrice: true,
  showStepPrice: true,
  maxSteps: "all",
  showOnlyStep: null,
  showExclusiveDistributor: false,
  showDocHeader: true,
  showDocFooter: true,
  pricingMode: "auto",
  currency: "THB",
  exchangeRate: DEFAULT_USD_THB_RATE,
};

export interface ProductCatalogStepTierSnapshot {
  minQuantity: number;
  maxQuantity: number | null;
  discountPercent: number;
  price: number;
}

export interface ProductCatalogCsvVariantSnapshot {
  variantId: string;
  formulaName: string;
  sku: string;
  formula: string;
  finalExportPrice: number;
  grossWeight: number | null;
  status: string;
  stepTiers: ProductCatalogStepTierSnapshot[];
}

export interface ProductCatalogItemSnapshot {
  productId: string;
  name: string;
  brand: string | null;
  category: string | null;
  primaryImageUrl: string | null;
  websiteUrl: string | null;
  hsCode: string | null;
  starRating: number;
  cartonQuantity: number | null;
  cartonDimension: string | null;
  cartonGrossWeight: number | null;
  cbm: number | null;
  status: string;
  formulaCount: number;
  formulaNames: string;
  formulaList: string[];
  primaryVariantId: string;
  rawBaseThb: number;
  baseExportPrice: number;
  finalExportPrice: number;
  stepTiers: ProductCatalogStepTierSnapshot[];
  csvVariants: ProductCatalogCsvVariantSnapshot[];
}

export interface ProductCatalogHistoryListItemDTO {
  id: string;
  name: string;
  currency: QuotationCurrency;
  exchangeRate: number;
  layoutMode: "grid" | "list";
  pricingMode: "auto" | "manual";
  itemCount: number;
  previewProductNames: string[];
  creatorId: string;
  creatorName: string;
  creatorImage: string | null;
  savedAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface ProductCatalogHistoryDetailDTO extends ProductCatalogHistoryListItemDTO {
  optionsSnapshot: ProductCatalogOptionsSnapshot;
  itemsSnapshot: ProductCatalogItemSnapshot[];
  manualOverridesSnapshot: CatalogManualOverridesByCurrency;
}

export interface SaveProductCatalogHistoryInput {
  name: string;
  options: ProductCatalogOptionsSnapshot;
  items: ProductCatalogItemSnapshot[];
  manualOverrides?: CatalogManualOverridesByCurrency;
}

export function normalizeCatalogCurrency(raw?: string | null): QuotationCurrency {
  return raw?.trim().toUpperCase() === "USD" ? "USD" : "THB";
}

export function sanitizeCatalogName(raw: string): string {
  return raw.replace(/\s+/g, " ").trim().slice(0, 160);
}

export function sanitizeCatalogFileName(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/[<>:"/\\|?*\u0000-\u001F]+/g, "")
    .replace(/\s+/g, "_")
    .slice(0, 80);
  return cleaned || "SB_Product_Catalog";
}

export function formatCatalogHistoryShortDate(
  iso?: string | null,
  timeZone: string = "Asia/Bangkok"
): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-GB", {
    timeZone,
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

export function formatCatalogHistoryDateTime(
  iso?: string | null,
  timeZone: string = "Asia/Bangkok"
): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  const datePart = d.toLocaleDateString("en-GB", {
    timeZone,
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
  const timePart = d.toLocaleTimeString("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  return `${datePart}, ${timePart}`;
}

export function buildDefaultCatalogSaveName(
  currency: QuotationCurrency,
  now: Date = new Date(),
  timeZone: string = "Asia/Bangkok"
): string {
  const dateStr = formatCatalogHistoryShortDate(now.toISOString(), timeZone);
  return `Product Catalog (${currency}) - ${dateStr}`;
}

export function parseProductCatalogOptionsSnapshot(
  raw: unknown
): ProductCatalogOptionsSnapshot {
  if (!raw || typeof raw !== "object") {
    return { ...DEFAULT_PRODUCT_CATALOG_OPTIONS };
  }
  const obj = raw as Partial<ProductCatalogOptionsSnapshot>;
  const safeMaxSteps: number | "all" =
    obj.maxSteps === "all" || obj.maxSteps === 1 || obj.maxSteps === 2 || obj.maxSteps === 3
      ? obj.maxSteps
      : DEFAULT_PRODUCT_CATALOG_OPTIONS.maxSteps;
  const safeShowOnlyStep: number | null =
    obj.showOnlyStep === 1 || obj.showOnlyStep === 2 || obj.showOnlyStep === 3
      ? obj.showOnlyStep
      : null;
  const safeExchangeRate =
    typeof obj.exchangeRate === "number" &&
    Number.isFinite(obj.exchangeRate) &&
    obj.exchangeRate > 0
      ? obj.exchangeRate
      : DEFAULT_USD_THB_RATE;

  return {
    layoutMode: obj.layoutMode === "grid" ? "grid" : "list",
    sortBy:
      obj.sortBy === "brand" || obj.sortBy === "default" ? obj.sortBy : "type",
    groupByCategory:
      typeof obj.groupByCategory === "boolean"
        ? obj.groupByCategory
        : DEFAULT_PRODUCT_CATALOG_OPTIONS.groupByCategory,
    showImage:
      typeof obj.showImage === "boolean"
        ? obj.showImage
        : DEFAULT_PRODUCT_CATALOG_OPTIONS.showImage,
    showClickImageLink:
      typeof obj.showClickImageLink === "boolean"
        ? obj.showClickImageLink
        : DEFAULT_PRODUCT_CATALOG_OPTIONS.showClickImageLink,
    showType:
      typeof obj.showType === "boolean"
        ? obj.showType
        : DEFAULT_PRODUCT_CATALOG_OPTIONS.showType,
    showTopSell:
      typeof obj.showTopSell === "boolean"
        ? obj.showTopSell
        : DEFAULT_PRODUCT_CATALOG_OPTIONS.showTopSell,
    showFormulas:
      typeof obj.showFormulas === "boolean"
        ? obj.showFormulas
        : DEFAULT_PRODUCT_CATALOG_OPTIONS.showFormulas,
    showHsCode:
      typeof obj.showHsCode === "boolean"
        ? obj.showHsCode
        : DEFAULT_PRODUCT_CATALOG_OPTIONS.showHsCode,
    showCartonGrossWeight:
      typeof obj.showCartonGrossWeight === "boolean"
        ? obj.showCartonGrossWeight
        : DEFAULT_PRODUCT_CATALOG_OPTIONS.showCartonGrossWeight,
    showCartonDimension:
      typeof obj.showCartonDimension === "boolean"
        ? obj.showCartonDimension
        : DEFAULT_PRODUCT_CATALOG_OPTIONS.showCartonDimension,
    showCartonQuantity:
      typeof obj.showCartonQuantity === "boolean"
        ? obj.showCartonQuantity
        : DEFAULT_PRODUCT_CATALOG_OPTIONS.showCartonQuantity,
    showCbmContainer:
      typeof obj.showCbmContainer === "boolean"
        ? obj.showCbmContainer
        : DEFAULT_PRODUCT_CATALOG_OPTIONS.showCbmContainer,
    showExportPrice:
      typeof obj.showExportPrice === "boolean"
        ? obj.showExportPrice
        : DEFAULT_PRODUCT_CATALOG_OPTIONS.showExportPrice,
    showStepPrice:
      typeof obj.showStepPrice === "boolean"
        ? obj.showStepPrice
        : DEFAULT_PRODUCT_CATALOG_OPTIONS.showStepPrice,
    maxSteps: safeMaxSteps,
    showOnlyStep: safeShowOnlyStep,
    showExclusiveDistributor:
      typeof obj.showExclusiveDistributor === "boolean"
        ? obj.showExclusiveDistributor
        : DEFAULT_PRODUCT_CATALOG_OPTIONS.showExclusiveDistributor,
    showDocHeader:
      typeof obj.showDocHeader === "boolean"
        ? obj.showDocHeader
        : DEFAULT_PRODUCT_CATALOG_OPTIONS.showDocHeader,
    showDocFooter:
      typeof obj.showDocFooter === "boolean"
        ? obj.showDocFooter
        : DEFAULT_PRODUCT_CATALOG_OPTIONS.showDocFooter,
    pricingMode: obj.pricingMode === "manual" ? "manual" : "auto",
    currency: normalizeCatalogCurrency(obj.currency),
    exchangeRate: safeExchangeRate,
  };
}

function parseStepTierList(raw: unknown): ProductCatalogStepTierSnapshot[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object"))
    .map((entry) => ({
      minQuantity: Math.max(1, Number(entry.minQuantity) || 1),
      maxQuantity:
        entry.maxQuantity !== null &&
        entry.maxQuantity !== undefined &&
        Number(entry.maxQuantity) > 0
          ? Number(entry.maxQuantity)
          : null,
      discountPercent: Math.max(0, Number(entry.discountPercent) || 0),
      price: Number.isFinite(Number(entry.price)) ? Number(entry.price) : 0,
    }));
}

export function parseProductCatalogItemsSnapshot(
  raw: unknown
): ProductCatalogItemSnapshot[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object"))
    .map((entry) => {
      const csvVariantsRaw = Array.isArray(entry.csvVariants) ? entry.csvVariants : [];
      const csvVariants: ProductCatalogCsvVariantSnapshot[] = csvVariantsRaw
        .filter((v): v is Record<string, unknown> => Boolean(v && typeof v === "object"))
        .map((v) => ({
          variantId: String(v.variantId || "default"),
          formulaName: String(v.formulaName || "Standard"),
          sku: String(v.sku || ""),
          formula: String(v.formula || ""),
          finalExportPrice: Number.isFinite(Number(v.finalExportPrice))
            ? Number(v.finalExportPrice)
            : 0,
          grossWeight:
            v.grossWeight !== null &&
            v.grossWeight !== undefined &&
            Number.isFinite(Number(v.grossWeight))
              ? Number(v.grossWeight)
              : null,
          status: String(v.status || "AVAILABLE"),
          stepTiers: parseStepTierList(v.stepTiers),
        }));

      const formulaList = Array.isArray(entry.formulaList)
        ? entry.formulaList.map((f) => String(f)).filter(Boolean)
        : [];

      return {
        productId: String(entry.productId || ""),
        name: String(entry.name || ""),
        brand: typeof entry.brand === "string" ? entry.brand : null,
        category: typeof entry.category === "string" ? entry.category : null,
        primaryImageUrl:
          typeof entry.primaryImageUrl === "string" ? entry.primaryImageUrl : null,
        websiteUrl: typeof entry.websiteUrl === "string" ? entry.websiteUrl : null,
        hsCode: typeof entry.hsCode === "string" ? entry.hsCode : null,
        starRating: Number.isFinite(Number(entry.starRating)) ? Number(entry.starRating) : 0,
        cartonQuantity:
          entry.cartonQuantity !== null &&
          entry.cartonQuantity !== undefined &&
          Number.isFinite(Number(entry.cartonQuantity))
            ? Number(entry.cartonQuantity)
            : null,
        cartonDimension:
          typeof entry.cartonDimension === "string" ? entry.cartonDimension : null,
        cartonGrossWeight:
          entry.cartonGrossWeight !== null &&
          entry.cartonGrossWeight !== undefined &&
          Number.isFinite(Number(entry.cartonGrossWeight))
            ? Number(entry.cartonGrossWeight)
            : null,
        cbm:
          entry.cbm !== null &&
          entry.cbm !== undefined &&
          Number.isFinite(Number(entry.cbm))
            ? Number(entry.cbm)
            : null,
        status: String(entry.status || "AVAILABLE"),
        formulaCount: Number.isFinite(Number(entry.formulaCount))
          ? Number(entry.formulaCount)
          : formulaList.length,
        formulaNames: typeof entry.formulaNames === "string" ? entry.formulaNames : "",
        formulaList,
        primaryVariantId: String(entry.primaryVariantId || "default"),
        rawBaseThb: Number.isFinite(Number(entry.rawBaseThb)) ? Number(entry.rawBaseThb) : 0,
        baseExportPrice: Number.isFinite(Number(entry.baseExportPrice))
          ? Number(entry.baseExportPrice)
          : 0,
        finalExportPrice: Number.isFinite(Number(entry.finalExportPrice))
          ? Number(entry.finalExportPrice)
          : 0,
        stepTiers: parseStepTierList(entry.stepTiers),
        csvVariants,
      };
    })
    .filter((item) => Boolean(item.productId && item.name));
}

function sanitizeOverridesMap(raw: unknown): CatalogManualOverridesMap {
  if (!raw || typeof raw !== "object") return {};
  const result: CatalogManualOverridesMap = {};
  for (const [productId, variantsRaw] of Object.entries(raw as Record<string, unknown>)) {
    if (!variantsRaw || typeof variantsRaw !== "object") continue;
    const varMap: Record<string, { exportPrice?: number; stepPrices?: Record<number, number> }> =
      {};
    for (const [variantId, overrideRaw] of Object.entries(
      variantsRaw as Record<string, unknown>
    )) {
      if (!overrideRaw || typeof overrideRaw !== "object") continue;
      const ov = overrideRaw as Record<string, unknown>;
      const cleaned: { exportPrice?: number; stepPrices?: Record<number, number> } = {};
      if (typeof ov.exportPrice === "number" && Number.isFinite(ov.exportPrice)) {
        cleaned.exportPrice = ov.exportPrice;
      }
      if (ov.stepPrices && typeof ov.stepPrices === "object") {
        const steps: Record<number, number> = {};
        for (const [k, v] of Object.entries(ov.stepPrices as Record<string, unknown>)) {
          const idx = Number(k);
          if (Number.isInteger(idx) && idx >= 0 && typeof v === "number" && Number.isFinite(v)) {
            steps[idx] = v;
          }
        }
        if (Object.keys(steps).length > 0) {
          cleaned.stepPrices = steps;
        }
      }
      if (cleaned.exportPrice !== undefined || cleaned.stepPrices !== undefined) {
        varMap[variantId] = cleaned;
      }
    }
    if (Object.keys(varMap).length > 0) {
      result[productId] = varMap;
    }
  }
  return result;
}

export function parseCatalogManualOverridesSnapshot(
  raw: unknown
): CatalogManualOverridesByCurrency {
  if (!raw || typeof raw !== "object") {
    return createEmptyCatalogManualOverrides();
  }
  const obj = raw as Record<string, unknown>;
  return {
    THB: sanitizeOverridesMap(obj.THB),
    USD: sanitizeOverridesMap(obj.USD),
  };
}

export function filterCatalogHistoryItems(
  items: ProductCatalogHistoryListItemDTO[],
  searchQuery: string = ""
): ProductCatalogHistoryListItemDTO[] {
  const prepared = prepareSmartSearchQuery(searchQuery);
  const filtered =
    prepared.tokens.length === 0
      ? [...items]
      : items.filter((item) =>
          matchesSmartSearch(
            [
              item.name,
              item.currency,
              item.layoutMode,
              item.creatorName,
              formatCatalogHistoryDateTime(item.savedAt || item.createdAt),
              ...item.previewProductNames,
            ],
            prepared
          )
        );

  return filtered.sort((a, b) => {
    const aTs = Date.parse(a.savedAt || a.createdAt || "") || 0;
    const bTs = Date.parse(b.savedAt || b.createdAt || "") || 0;
    if (bTs !== aTs) return bTs - aTs;
    return a.name.localeCompare(b.name);
  });
}

function cleanSnapshotUrl(websiteUrl?: string | null): string | null {
  if (!websiteUrl) return null;
  const cleaned = websiteUrl.replace(/(?:^|#|\?)gw=\d+(?:\.\d+)?/gi, "").trim();
  if (!cleaned) return null;
  if (/^https?:\/\//i.test(cleaned)) return cleaned;
  if (/^www\./i.test(cleaned)) return `https://${cleaned}`;
  return null;
}

/**
 * Freezes the current Catalog Builder products & calculated prices into a deterministic
 * snapshot so History preview, A4 printing, and CSV export match the saved state exactly.
 */
export function buildCatalogHistoryItemsSnapshot({
  products,
  detailsCache,
  options,
  activeManualOverrides,
}: {
  products: ProductListItemDTO[];
  detailsCache: Record<string, ProductOverviewDTO>;
  options: ProductCatalogOptionsSnapshot;
  activeManualOverrides: CatalogManualOverridesMap;
}): ProductCatalogItemSnapshot[] {
  return products.map((sp) => {
    const dp = detailsCache[sp.id] || null;
    const { selectableVariants, primaryVariant, formulaList, formulaCount, formulaNames } =
      resolveCatalogPrintProductVariants(sp, dp);

    const grossWeight =
      primaryVariant?.cartonGrossWeight ??
      dp?.cartonGrossWeight ??
      dp?.variants?.[0]?.cartonGrossWeight ??
      sp.cartonGrossWeight ??
      sp.minGrossWeight ??
      null;
    const dimension = dp?.cartonDimension || sp.cartonDimension || null;
    const cartonQty = dp?.cartonQuantity ?? sp.cartonQuantity ?? null;
    const numericCbm =
      typeof (dp?.cbm ?? sp.cbm) === "number"
        ? Number(dp?.cbm ?? sp.cbm)
        : parseFloat(String(dp?.cbm ?? sp.cbm ?? "")) || null;
    const productUrl = cleanSnapshotUrl(dp?.websiteUrl || sp.websiteUrl);

    const primaryVarId = primaryVariant?.id || "default";
    const primaryOverride = activeManualOverrides[sp.id]?.[primaryVarId];
    const rawBaseThb = primaryVariant?.price || sp.minPrice || 0;
    const primaryTiers = primaryVariant
      ? parsePriceConditions(primaryVariant.priceCondition)
      : [];

    const primaryPricing = resolveCatalogVariantPricing({
      rawBaseThb,
      tiers: primaryTiers,
      currency: options.currency,
      exchangeRate: options.exchangeRate,
      showOnlyStep: options.showOnlyStep,
      pricingMode: options.pricingMode,
      vOverride: primaryOverride,
    });

    const stepTiers: ProductCatalogStepTierSnapshot[] = primaryTiers.map((tier, idx) => ({
      minQuantity: tier.minQuantity,
      maxQuantity: tier.maxQuantity ?? null,
      discountPercent: tier.discountPercent,
      price: primaryPricing.resolveTierPrice(idx, tier.discountPercent),
    }));

    const hasLoadedVariants = Boolean(dp && dp.variants.length > 0);
    const csvVariants: ProductCatalogCsvVariantSnapshot[] = [];

    if (hasLoadedVariants) {
      for (const v of selectableVariants) {
        const vOverride = activeManualOverrides[sp.id]?.[v.id];
        const vTiers = parsePriceConditions(v.priceCondition);
        const vPricing = resolveCatalogVariantPricing({
          rawBaseThb: v.price || sp.minPrice || 0,
          tiers: vTiers,
          currency: options.currency,
          exchangeRate: options.exchangeRate,
          showOnlyStep: options.showOnlyStep,
          pricingMode: options.pricingMode,
          vOverride,
        });
        csvVariants.push({
          variantId: v.id,
          formulaName: v.formula || v.fullName || "Standard",
          sku: v.sku || "",
          formula: v.formula || "",
          finalExportPrice: vPricing.finalExportPrice,
          grossWeight: v.cartonGrossWeight ?? grossWeight,
          status: v.status || sp.status || "AVAILABLE",
          stepTiers: vTiers.map((tier, idx) => ({
            minQuantity: tier.minQuantity,
            maxQuantity: tier.maxQuantity ?? null,
            discountPercent: tier.discountPercent,
            price: vPricing.resolveTierPrice(idx, tier.discountPercent),
          })),
        });
      }
    } else if (formulaList.length > 0) {
      const defOverride = activeManualOverrides[sp.id]?.["default"];
      const defPricing = resolveCatalogVariantPricing({
        rawBaseThb: sp.minPrice || 0,
        tiers: [],
        currency: options.currency,
        exchangeRate: options.exchangeRate,
        showOnlyStep: null,
        pricingMode: options.pricingMode,
        vOverride: defOverride,
      });
      for (const formulaName of formulaList) {
        csvVariants.push({
          variantId: "default",
          formulaName,
          sku: "",
          formula: "",
          finalExportPrice: defPricing.finalExportPrice,
          grossWeight,
          status: sp.status || "AVAILABLE",
          stepTiers: [],
        });
      }
    } else {
      const defOverride = activeManualOverrides[sp.id]?.["default"];
      const defPricing = resolveCatalogVariantPricing({
        rawBaseThb: sp.minPrice || 0,
        tiers: [],
        currency: options.currency,
        exchangeRate: options.exchangeRate,
        showOnlyStep: null,
        pricingMode: options.pricingMode,
        vOverride: defOverride,
      });
      csvVariants.push({
        variantId: "default",
        formulaName: "Standard",
        sku: "",
        formula: "",
        finalExportPrice: defPricing.finalExportPrice,
        grossWeight,
        status: sp.status || "AVAILABLE",
        stepTiers: [],
      });
    }

    return {
      productId: sp.id,
      name: sp.name,
      brand: sp.brand || null,
      category: sp.category || null,
      primaryImageUrl: sp.primaryImageUrl || null,
      websiteUrl: productUrl,
      hsCode: sp.hsCode || dp?.hsCode || null,
      starRating: sp.starRating || dp?.starRating || 0,
      cartonQuantity: cartonQty,
      cartonDimension: dimension,
      cartonGrossWeight: grossWeight,
      cbm: numericCbm,
      status: sp.status || "AVAILABLE",
      formulaCount,
      formulaNames,
      formulaList,
      primaryVariantId: primaryVarId,
      rawBaseThb,
      baseExportPrice: primaryPricing.baseExportPrice,
      finalExportPrice: primaryPricing.finalExportPrice,
      stepTiers,
      csvVariants,
    };
  });
}

export function exportSavedCatalogHistoryCsv(
  detail: ProductCatalogHistoryDetailDTO
): void {
  const opts = detail.optionsSnapshot;
  const currency = opts.currency;
  const headers = [
    "Catalog Name",
    "Saved At",
    "Product Name",
    "Formula / Variant Name",
    "Brand",
    "Category",
    "SKU",
    "Formula Code",
    "HS-Code",
    `Quotation Price (${currency})`,
    "Step Tier 1",
    "Step Tier 2",
    "Step Tier 3",
    "Exclusive Support",
    "Carton Gross Weight (kg)",
    "Carton Dimensions (cm)",
    "Carton Quantity (pcs)",
    "CBM",
    "20ft Container (ctns)",
    "40ft Container (ctns)",
    "Website URL",
    "Status",
  ];

  const escapeCsv = (val: unknown) => {
    if (val === null || val === undefined) return '""';
    return `"${String(val).replace(/"/g, '""')}"`;
  };

  const savedAtLabel = formatCatalogHistoryDateTime(detail.savedAt || detail.createdAt);
  const rows: string[] = [headers.map(escapeCsv).join(",")];

  for (const item of detail.itemsSnapshot) {
    const numericCbm = item.cbm && item.cbm > 0 ? item.cbm : 0;
    const cartons20ft = numericCbm > 0 ? Math.floor(28 / numericCbm) : "";
    const cartons40ft = numericCbm > 0 ? Math.floor(58 / numericCbm) : "";
    const dimText = item.cartonDimension?.trim()
      ? item.cartonDimension.trim().toLowerCase().endsWith("cm")
        ? item.cartonDimension.trim()
        : `${item.cartonDimension.trim()} cm`
      : "";

    const variantsToExport =
      item.csvVariants.length > 0
        ? item.csvVariants
        : [
            {
              variantId: item.primaryVariantId,
              formulaName: item.formulaNames || "Standard",
              sku: "",
              formula: "",
              finalExportPrice: item.finalExportPrice,
              grossWeight: item.cartonGrossWeight,
              status: item.status,
              stepTiers: item.stepTiers,
            },
          ];

    for (const v of variantsToExport) {
      const formatTier = (idx: number) => {
        if (opts.showOnlyStep !== null || !v.stepTiers[idx]) return "";
        const t = v.stepTiers[idx];
        return formatCatalogCsvTierPrice(t, t.price, currency);
      };

      rows.push(
        [
          detail.name,
          savedAtLabel,
          item.name,
          v.formulaName,
          item.brand || "",
          item.category || "",
          v.sku,
          v.formula,
          item.hsCode || "",
          v.finalExportPrice ? v.finalExportPrice.toFixed(2) : "",
          formatTier(0),
          formatTier(1),
          formatTier(2),
          "5% Distribution Support",
          v.grossWeight ? Number(v.grossWeight).toFixed(2) : "",
          dimText,
          item.cartonQuantity ?? "",
          numericCbm > 0 ? numericCbm.toFixed(4) : "",
          cartons20ft,
          cartons40ft,
          item.websiteUrl || "",
          v.status,
        ]
          .map(escapeCsv)
          .join(",")
      );
    }
  }

  const csvContent = rows.join("\r\n");
  const blob = new Blob(["\uFEFF" + csvContent], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.setAttribute(
    "download",
    `${sanitizeCatalogFileName(detail.name)}_${currency}.csv`
  );
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
