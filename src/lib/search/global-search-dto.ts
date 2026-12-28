import {
  DEFAULT_USD_THB_RATE,
  calculateTierPrice,
  extractFallbackGrossWeight,
  parsePriceConditions,
  type PriceStepTier,
} from "@/lib/product/product-dto";
import {
  formatCatalogPriceNumber,
  resolveCatalogVariantPricing,
} from "@/lib/product/catalog-pricing";
import type { QuotationCurrency } from "@/lib/quotation/quotation-dto";
import {
  matchesSmartSearch,
  normalizeSearchText,
  prepareSmartSearchQuery,
  toCompactSearchText,
} from "@/lib/smart-search";

export type GlobalSearchScope =
  | "all"
  | "products"
  | "accounts"
  | "contacts"
  | "deals"
  | "pages";

type GlobalSearchProductStatus =
  | "AVAILABLE"
  | "UNAVAILABLE"
  | "DISCONTINUED";

interface GlobalSearchProductStepTier {
  minQuantity: number;
  maxQuantity: number | null;
  discountPercent: number;
  priceThb: number;
}

export interface GlobalSearchProductItem {
  id: string;
  name: string;
  brand: string | null;
  category: string | null;
  status: GlobalSearchProductStatus;
  starRating: number;
  isTopSell: boolean;
  primaryImageUrl: string | null;
  productUrl: string | null;
  quotationPriceThb: number;
  minPriceThb: number;
  maxPriceThb: number;
  stepTiers: GlobalSearchProductStepTier[];
  formulas: string[];
  formulaCount: number;
  formulaNames: string;
  hsCode: string | null;
  cartonGrossWeight: number | null;
  cartonDimension: string | null;
  cartonQuantity: number | null;
  cbm: number | null;
  cartons20ft: number | null;
  cartons40ft: number | null;
  variantCount: number;
  matchedHint?: string | null;
}

interface GlobalSearchAccountContactPreview {
  id: string;
  name: string;
  role: string | null;
  email: string | null;
  phone: string | null;
  isMasked: boolean;
  departmentName: string | null;
}

export interface GlobalSearchAccountItem {
  id: string;
  displayName: string | null;
  name: string;
  country: string | null;
  type: string;
  status: string;
  starRating: number;
  email: string | null;
  phone: string | null;
  address: string | null;
  contactsCount: number;
  totalDealsCount: number;
  wonDealsCount: number;
  successRate: number;
  contacts: GlobalSearchAccountContactPreview[];
}

export interface GlobalSearchContactItem {
  id: string;
  name: string;
  role: string | null;
  contactDepartment: string | null;
  email: string | null;
  phone: string | null;
  emails: string[];
  phones: string[];
  isMasked: boolean;
  isActive: boolean;
  companyId: string;
  companyName: string;
  companyDisplayName: string | null;
  companyCountry: string | null;
  companyType: string;
  departmentName: string | null;
}

export interface GlobalSearchDealItem {
  id: string;
  topic: string;
  status: string;
  type: string;
  stageName: string | null;
  companyId: string | null;
  companyName: string | null;
  ownerName: string | null;
  value: number | null;
  currency: string | null;
  dueDate: string | null;
  goodsReadyDate: string | null;
  goodsLoadingDate: string | null;
}

export interface GlobalSearchCapabilities {
  canSearchProducts: boolean;
  canSearchAccounts: boolean;
  canSearchDeals: boolean;
  canOpenProductPage: boolean;
  canOpenContactPage: boolean;
  canOpenContactInbox: boolean;
  canOpenPipelinePage: boolean;
}

export interface GlobalSearchResponse {
  query: string;
  products: GlobalSearchProductItem[];
  accounts: GlobalSearchAccountItem[];
  contacts: GlobalSearchContactItem[];
  deals: GlobalSearchDealItem[];
  capabilities: GlobalSearchCapabilities;
}

interface RawGlobalSearchProductVariant {
  id: string;
  sku: string | null;
  fullName: string;
  thaiName: string | null;
  formula: string | null;
  imageUrl: string | null;
  price: number;
  priceCondition: string | null;
  cartonGrossWeight: number | null;
  status: GlobalSearchProductStatus;
  isDefault: boolean;
}

export interface RawGlobalSearchProduct {
  id: string;
  name: string;
  brand: string | null;
  category: string | null;
  description: string | null;
  websiteUrl: string | null;
  status: GlobalSearchProductStatus;
  starRating: number;
  hsCode: string | null;
  cartonDimension: string | null;
  cartonWidth: number | null;
  cartonLength: number | null;
  cartonHeight: number | null;
  cbm: number | null;
  cartonQuantity: number | null;
  variants: RawGlobalSearchProductVariant[];
}

export const GLOBAL_SEARCH_MIN_QUERY_LENGTH = 2;

export function buildGlobalSearchKey(
  query: string
): readonly [string, string] | null {
  const normalized = query.trim();
  if (normalized.length < GLOBAL_SEARCH_MIN_QUERY_LENGTH) return null;
  return ["global-search", normalized.toLowerCase()] as const;
}

function resolveCleanProductUrl(
  websiteUrl?: string | null
): string | null {
  if (!websiteUrl) return null;
  const cleaned = websiteUrl.replace(/(?:^|#|\?)gw=\d+(?:\.\d+)?/gi, "").trim();
  if (!cleaned) return null;
  if (/^https?:\/\//i.test(cleaned)) return cleaned;
  if (/^www\./i.test(cleaned)) return `https://${cleaned}`;
  return null;
}

export function formatCartonDimensionDisplay(
  dimension?: string | null,
  width?: number | null,
  length?: number | null,
  height?: number | null
): string {
  const raw = dimension?.trim();
  if (raw) {
    return raw.toLowerCase().endsWith("cm") ? raw : `${raw} cm`;
  }
  if (
    typeof width === "number" &&
    width > 0 &&
    typeof length === "number" &&
    length > 0 &&
    typeof height === "number" &&
    height > 0
  ) {
    const clean = (n: number) => Number(n.toFixed(2));
    return `${clean(width)}x${clean(length)}x${clean(height)} cm`;
  }
  return "—";
}

export function formatCartonWeightDisplay(weight?: number | null): string {
  if (typeof weight !== "number" || !Number.isFinite(weight) || weight <= 0) {
    return "—";
  }
  return `${Number(weight.toFixed(2))} kg`;
}

export function formatCartonQuantityDisplay(qty?: number | null): string {
  if (typeof qty !== "number" || !Number.isFinite(qty) || qty <= 0) {
    return "—";
  }
  return `${qty.toLocaleString("en-US")} pcs`;
}

function formatStepTierRange(
  tier: Pick<PriceStepTier, "minQuantity" | "maxQuantity">
): string {
  return tier.maxQuantity
    ? `${tier.minQuantity} - ${tier.maxQuantity} ctns`
    : `${tier.minQuantity}+ ctns`;
}

export function buildGlobalSearchProductItem(
  raw: RawGlobalSearchProduct
): GlobalSearchProductItem {
  const allVariants = raw.variants || [];
  const inStockVariants = allVariants.filter(
    (v) => (v.status ?? "AVAILABLE") === "AVAILABLE"
  );
  const selectableVariants =
    inStockVariants.length > 0 ? inStockVariants : allVariants;

  const primaryVariant =
    inStockVariants.find((v) => v.isDefault) ||
    inStockVariants[0] ||
    allVariants.find((v) => v.isDefault) ||
    allVariants[0] ||
    null;

  const prices = selectableVariants
    .map((v) => v.price)
    .filter((p) => typeof p === "number" && Number.isFinite(p) && p > 0);
  const minPriceThb = prices.length > 0 ? Math.min(...prices) : 0;
  const maxPriceThb = prices.length > 0 ? Math.max(...prices) : 0;
  const quotationPriceThb =
    primaryVariant && primaryVariant.price > 0
      ? primaryVariant.price
      : minPriceThb;

  const priceConditionSource =
    primaryVariant?.priceCondition?.trim() ||
    selectableVariants.find((v) => v.priceCondition?.trim())?.priceCondition ||
    null;
  const parsedTiers = parsePriceConditions(priceConditionSource);
  const stepTiers: GlobalSearchProductStepTier[] = parsedTiers.map((t) => ({
    minQuantity: t.minQuantity,
    maxQuantity: t.maxQuantity ?? null,
    discountPercent: t.discountPercent,
    priceThb: calculateTierPrice(quotationPriceThb, t.discountPercent),
  }));

  const formulas = selectableVariants
    .map((v) => v.formula?.trim() || "")
    .filter((f): f is string => Boolean(f));
  const formulaCount =
    formulas.length > 0 ? formulas.length : selectableVariants.length;
  const formulaNames =
    formulas.length > 0
      ? formulas.join(", ")
      : selectableVariants.length > 0
      ? "Standard"
      : "";

  const primaryImageUrl =
    primaryVariant?.imageUrl?.trim() ||
    selectableVariants.find((v) => v.imageUrl?.trim())?.imageUrl?.trim() ||
    allVariants.find((v) => v.imageUrl?.trim())?.imageUrl?.trim() ||
    null;

  const cartonGrossWeight =
    (primaryVariant?.cartonGrossWeight && primaryVariant.cartonGrossWeight > 0
      ? primaryVariant.cartonGrossWeight
      : null) ??
    selectableVariants.find(
      (v) => typeof v.cartonGrossWeight === "number" && v.cartonGrossWeight > 0
    )?.cartonGrossWeight ??
    allVariants.find(
      (v) => typeof v.cartonGrossWeight === "number" && v.cartonGrossWeight > 0
    )?.cartonGrossWeight ??
    extractFallbackGrossWeight(raw.websiteUrl);

  const numericCbm =
    typeof raw.cbm === "number" && Number.isFinite(raw.cbm) && raw.cbm > 0
      ? raw.cbm
      : null;

  const resolvedDim = formatCartonDimensionDisplay(
    raw.cartonDimension,
    raw.cartonWidth,
    raw.cartonLength,
    raw.cartonHeight
  );

  return {
    id: raw.id,
    name: raw.name,
    brand: raw.brand?.trim() || null,
    category: raw.category?.trim() || null,
    status: raw.status,
    starRating: raw.starRating || 0,
    isTopSell: (raw.starRating || 0) > 0,
    primaryImageUrl,
    productUrl: resolveCleanProductUrl(raw.websiteUrl),
    quotationPriceThb,
    minPriceThb,
    maxPriceThb,
    stepTiers,
    formulas,
    formulaCount,
    formulaNames,
    hsCode: raw.hsCode?.trim() || null,
    cartonGrossWeight,
    cartonDimension: resolvedDim === "—" ? null : resolvedDim,
    cartonQuantity:
      typeof raw.cartonQuantity === "number" && raw.cartonQuantity > 0
        ? raw.cartonQuantity
        : null,
    cbm: numericCbm,
    cartons20ft: numericCbm ? Math.floor(28 / numericCbm) : null,
    cartons40ft: numericCbm ? Math.floor(58 / numericCbm) : null,
    variantCount: allVariants.length,
  };
}

export function resolveProductMatchHint(
  doc: {
    name: string;
    hsCode: string | null;
    formulas: string[];
    skus: string[];
    thaiNames: string[];
  },
  query: string
): string | null {
  const prepared = prepareSmartSearchQuery(query);
  if (prepared.tokens.length === 0) return null;

  // If the product title alone already matches every query token, no secondary hint is needed.
  if (matchesSmartSearch([doc.name], prepared)) {
    return null;
  }

  const nameNorm = normalizeSearchText(doc.name);
  const nameCompact = toCompactSearchText(doc.name);
  const missingTokens = prepared.tokens.filter(
    (t) =>
      !nameNorm.includes(t.raw) &&
      !(t.compact && nameCompact.includes(t.compact))
  );

  for (const token of missingTokens) {
    if (doc.hsCode) {
      const hsCompact = toCompactSearchText(doc.hsCode);
      if (
        normalizeSearchText(doc.hsCode).includes(token.raw) ||
        (token.compact && hsCompact.includes(token.compact))
      ) {
        return `HS-Code: ${doc.hsCode}`;
      }
    }

    const matchedFormula = doc.formulas.find((f) =>
      matchesSmartSearch([f], token.raw)
    );
    if (matchedFormula) {
      return `Formula: ${matchedFormula}`;
    }

    const matchedSku = doc.skus.find((s) => matchesSmartSearch([s], token.raw));
    if (matchedSku) {
      return `SKU: ${matchedSku}`;
    }

    const matchedThai = doc.thaiNames.find((t) =>
      matchesSmartSearch([t], token.raw)
    );
    if (matchedThai) {
      return matchedThai;
    }
  }

  return null;
}

export function resolveDisplayProductPricing(
  product: Pick<GlobalSearchProductItem, "quotationPriceThb" | "stepTiers">,
  currency: QuotationCurrency,
  exchangeRate: number = DEFAULT_USD_THB_RATE
): {
  quotationPrice: number;
  quotationPriceFormatted: string;
  tiers: Array<{
    range: string;
    discountPercent: number;
    price: number;
    priceFormatted: string;
  }>;
} {
  const { finalExportPrice, resolveTierPrice } = resolveCatalogVariantPricing({
    rawBaseThb: product.quotationPriceThb,
    tiers: product.stepTiers,
    currency,
    exchangeRate,
    showOnlyStep: null,
    pricingMode: "auto",
  });

  const formatMoney = (amount: number) => {
    if (!Number.isFinite(amount) || amount <= 0) return "—";
    const num = formatCatalogPriceNumber(amount, currency);
    return currency === "USD" ? `$${num}` : `฿${num}`;
  };

  return {
    quotationPrice: finalExportPrice,
    quotationPriceFormatted: formatMoney(finalExportPrice),
    tiers: product.stepTiers.map((tier, idx) => {
      const price = resolveTierPrice(idx, tier.discountPercent);
      return {
        range: formatStepTierRange(tier),
        discountPercent: tier.discountPercent,
        price,
        priceFormatted: formatMoney(price),
      };
    }),
  };
}

export function formatProductSpecForClipboard(
  product: GlobalSearchProductItem,
  currency: QuotationCurrency = "THB",
  exchangeRate: number = DEFAULT_USD_THB_RATE
): string {
  const pricing = resolveDisplayProductPricing(product, currency, exchangeRate);
  const lines: string[] = [product.name];

  if (pricing.quotationPrice > 0) {
    lines.push(
      `Quotation Price: ${pricing.quotationPriceFormatted}/pc (Ex-Factory · ${currency})`
    );
  }

  if (pricing.tiers.length > 0) {
    lines.push("Step Price:");
    for (const tier of pricing.tiers) {
      lines.push(`- ${tier.range}: ${tier.priceFormatted}/pc`);
    }
  }

  if (product.category) {
    lines.push(`Type: ${product.category}`);
  }
  if (product.formulaNames) {
    const label =
      product.formulaCount === 1 ? "1 Formula" : `${product.formulaCount} Formulas`;
    lines.push(`${label}: ${product.formulaNames}`);
  }
  if (product.hsCode) {
    lines.push(`HS-Code: ${product.hsCode}`);
  }
  if (product.cartonGrossWeight) {
    lines.push(
      `Carton Gross Weight: ${formatCartonWeightDisplay(product.cartonGrossWeight)}`
    );
  }
  if (product.cartonDimension) {
    lines.push(`Carton Dimension: ${product.cartonDimension}`);
  }
  if (product.cartonQuantity) {
    lines.push(
      `Carton Quantity: ${formatCartonQuantityDisplay(product.cartonQuantity)}`
    );
  }
  if (product.cartons20ft && product.cartons40ft) {
    lines.push(
      `Container Capacity: 20ft ${product.cartons20ft.toLocaleString("en-US")} ctn · 40ft ${product.cartons40ft.toLocaleString("en-US")} ctn`
    );
  }

  return lines.join("\n");
}

export function clearUrlSearchParams(keys: readonly string[]): void {
  if (typeof window === "undefined" || keys.length === 0) return;
  const url = new URL(window.location.href);
  let changed = false;
  for (const key of keys) {
    if (url.searchParams.has(key)) {
      url.searchParams.delete(key);
      changed = true;
    }
  }
  if (changed) {
    window.history.replaceState(
      window.history.state,
      "",
      `${url.pathname}${url.search}${url.hash}`
    );
  }
}

