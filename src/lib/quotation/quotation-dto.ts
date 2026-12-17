import { QuoteStatus } from "@prisma/client";
import {
  DEFAULT_USD_THB_RATE,
  PriceStepTier,
  calculateTierPrice,
} from "@/lib/product/product-dto";

export type QuotationCurrency = "THB" | "USD";
export type QuotationIncoterm = "FACTORY EX-WORK" | "FOB BANGKOK" | "CIF" | "DDP" | string;

export type QuotationDocumentType =
  | "QUOTATION"
  | "PROFORMA_INVOICE"
  | "INVOICE"
  | "PACKING_LIST";

export type QuotationDiscountType = "NONE" | "PERCENT" | "FIXED";
export type QuotationItemType = "PRODUCT" | "FREE_KEY";
export type FreeKeyCategory = "SHIPPING" | "SAMPLE" | "FEE" | "CUSTOM";

export const FREE_KEY_CATEGORY_META: Record<
  FreeKeyCategory,
  { label: string; shortLabel: string }
> = {
  SHIPPING: { label: "Shipping & Delivery", shortLabel: "Shipping" },
  SAMPLE: { label: "Sample Fee", shortLabel: "Sample" },
  FEE: { label: "Service & Documentation Fee", shortLabel: "Service Fee" },
  CUSTOM: { label: "Custom Item", shortLabel: "Custom" },
};

export interface FreeKeyChargePreset {
  id: string;
  category: FreeKeyCategory;
  title: string;
  description: string;
}

export const FREE_KEY_CHARGE_PRESETS: FreeKeyChargePreset[] = [
  {
    id: "lalamove",
    category: "SHIPPING",
    title: "Transportation Charge (Lalamove)",
    description: "Domestic delivery from factory to designated drop-off",
  },
  {
    id: "freight",
    category: "SHIPPING",
    title: "Sea / Air Freight Charge",
    description: "International freight forwarding charge",
  },
  {
    id: "customs_doc",
    category: "FEE",
    title: "Export Documentation & Customs Fee",
    description: "Certificate of Origin / Phytosanitary / Customs clearance",
  },
  {
    id: "fumigation",
    category: "FEE",
    title: "Fumigation & Palletization Charge",
    description: "ISPM-15 export palletization & fumigation certificate",
  },
  {
    id: "sample_fee",
    category: "SAMPLE",
    title: "Product Sample Preparation Fee",
    description: "Sample pack & courier handling fee",
  },
  {
    id: "artwork_oem",
    category: "FEE",
    title: "OEM Packaging / Artwork Setup Fee",
    description: "One-time plate / cylinder / label setup charge",
  },
];

export interface QuotationSalesRepOptionDTO {
  id: string;
  name: string;
  email: string | null;
  departmentName: string | null;
}

export interface CustomerLastQuotedPriceDTO {
  productId: string | null;
  variantId: string | null;
  unitPrice: number;
  currency: QuotationCurrency;
  quoteNumber: string;
  documentType: QuotationDocumentType;
  documentDate: string;
  cartons: number;
  units: number;
  status: QuoteStatus;
}

export interface LinkedDocumentSummaryDTO {
  id: string;
  quoteNumber: string;
  documentType: QuotationDocumentType;
  status: QuoteStatus;
  createdAt: string;
  totalAmount: number;
  currency: QuotationCurrency;
}

export interface RequoteWarningDTO {
  type: "PRODUCT_DELETED" | "VARIANT_UNAVAILABLE";
  productName: string;
  formulaName: string | null;
  fallbackFormulaName?: string | null;
}

export interface PriceComparisonResult {
  savedPrice: number;
  exportStepPrice: number;
  delta: number; // savedPrice - exportStepPrice (> 0 means saved is MORE expensive)
  percentDiff: number; // ((saved - export) / export) * 100
  isSavedHigherThanExport: boolean;
  isSavedLowerThanExport: boolean;
}

export function normalizeFreeKeyCategory(raw?: string | null): FreeKeyCategory {
  const upper = (raw || "").trim().toUpperCase();
  if (upper === "SHIPPING") return "SHIPPING";
  if (upper === "SAMPLE") return "SAMPLE";
  if (upper === "FEE") return "FEE";
  return "CUSTOM";
}

export function compareCustomerVsExportPrice(
  savedPrice: number | null | undefined,
  exportStepPrice: number | null | undefined
): PriceComparisonResult | null {
  if (
    typeof savedPrice !== "number" ||
    !Number.isFinite(savedPrice) ||
    savedPrice <= 0 ||
    typeof exportStepPrice !== "number" ||
    !Number.isFinite(exportStepPrice) ||
    exportStepPrice <= 0
  ) {
    return null;
  }
  const delta = Math.round((savedPrice - exportStepPrice) * 100) / 100;
  const percentDiff = Math.round((delta / exportStepPrice) * 1000) / 10;
  return {
    savedPrice: Math.round(savedPrice * 100) / 100,
    exportStepPrice: Math.round(exportStepPrice * 100) / 100,
    delta,
    percentDiff,
    isSavedHigherThanExport: delta > 0.005,
    isSavedLowerThanExport: delta < -0.005,
  };
}

export interface QuotationProductCategoryLink {
  id: string;
  label: string;
  iconPath: string;
  url: string;
}

export const SB_PRODUCT_CATEGORY_LINKS: readonly QuotationProductCategoryLink[] = [
  {
    id: "all-product",
    label: "All Products",
    iconPath: "/category%20icons/all-products.svg",
    url: "https://www.carebeau-enjoy.com/menu-categories/all-product",
  },
  {
    id: "body-care",
    label: "Body Care",
    iconPath: "/category%20icons/body-care.svg",
    url: "https://www.carebeau-enjoy.com/menu-categories/body-care",
  },
  {
    id: "hair-care",
    label: "Hair Care",
    iconPath: "/category%20icons/hair-care.svg",
    url: "https://www.carebeau-enjoy.com/menu-categories/hair-care",
  },
  {
    id: "hair-style",
    label: "Hair Style",
    iconPath: "/category%20icons/hair-style.svg",
    url: "https://www.carebeau-enjoy.com/menu-categories/hair-style",
  },
  {
    id: "facial-care",
    label: "Facial Care",
    iconPath: "/category%20icons/facial-care.svg",
    url: "https://www.carebeau-enjoy.com/menu-categories/facial-care",
  },
  {
    id: "oral-care",
    label: "Oral Care",
    iconPath: "/category%20icons/oral-care.svg",
    url: "https://www.carebeau-enjoy.com/menu-categories/oral-care",
  },
  {
    id: "spa",
    label: "Spa",
    iconPath: "/category%20icons/spa.svg",
    url: "https://www.carebeau-enjoy.com/menu-categories/spa",
  },
] as const;

export const SB_DOCUMENT_COMPANY_INFO = {
  logoPath: "/sbinterlab%20logo.svg",
  featuredBrandsPath: "/sb-featured-brands.png",
  featuredBrandsUrl: "https://www.carebeau-enjoy.com/menu-categories/all-product",
  brandPrefix: "sb",
  brandSuffix: "interlab co., ltd",
  legalName: "SB INTERLAB COMPANY LIMITED",
  address: "9/5 Moo 6 Buengthonglang Lamlookka Pathumtanee 12150 Thailand",
  emails: "salesexport@carebeau-enjoy.com, export@carebeau-enjoy.com",
  taxId: "0135552007611",
  tel: "+662 150 7790",
  brandGreen: "#00C4B4",
  brandGreenDark: "#008B80",
  brandInk: "#0F1820",
} as const;

export interface QuotationBankAccount {
  id: string;
  shortLabel: string;
  accountName: string;
  accountNumber: string;
  bankName: string;
  swiftCode: string;
  bankAddress: string;
}

export const SB_BANK_ACCOUNTS: QuotationBankAccount[] = [
  {
    id: "kbank",
    shortLabel: "Kasikorn Bank (100-1-05808-4)",
    accountName: "SB Interlab Co., Ltd",
    accountNumber: "100-1-05808-4",
    bankName: "Kasikorn Bank",
    swiftCode: "KASITHBK",
    bankAddress: "400/22 Phahonyothin Road, Sam Sen Nai, Phayathai, Bangkok 10400",
  },
  {
    id: "scb",
    shortLabel: "Siam Commercial Bank (369-3-00434-8)",
    accountName: "SB Interlab Co., Ltd",
    accountNumber: "369-3-00434-8",
    bankName: "Siam Commercial Bank",
    swiftCode: "SICOTHBK",
    bankAddress: "9 Ratchadaphisek Road, Chatuchak, Bangkok 10900",
  },
  {
    id: "bbl",
    shortLabel: "Bangkok Bank (008-8-04595-0)",
    accountName: "SB Interlab Co., Ltd",
    accountNumber: "008-8-04595-0",
    bankName: "Bangkok Bank",
    swiftCode: "BKKBTHBK",
    bankAddress: "333 Silom Road, Silom, Bangrak, Bangkok 10500",
  },
  {
    id: "ttb",
    shortLabel: "TMBThanachart / TTB (108-1-06080-6)",
    accountName: "SB Interlab Co., Ltd",
    accountNumber: "108-1-06080-6",
    bankName: "TMBThanachart (TTB)",
    swiftCode: "TMBKTHBK",
    bankAddress: "3000 Phaholyothin Road, Chom Phon, Chatuchak, Bangkok 10900",
  },
];

export const DEFAULT_BANK_ACCOUNT: QuotationBankAccount = SB_BANK_ACCOUNTS[0];

export const DEFAULT_IMPORTANT_NOTES: string[] = [
  "This document is valid for 30 days from the issuance date.",
  "Prices and terms are subject to change, with prior notification.",
  "The prices stated in this document apply exclusively to export customers and do not include customers who sell products domestically. If it is found that products are being distributed within the domestic market, the company reserves the right to terminate the sale.",
  "In cases where the customer assigns the company to deliver goods to the designated location on the agreed date and time, but delays caused by extended waiting times for delivery beyond the agreed schedule result in damages or penalties imposed by the shipping company, the customer will be responsible for covering all incurred penalties.",
];

export const QUOTATION_DOCUMENT_TYPE_META: Record<
  QuotationDocumentType,
  {
    title: string;
    shortLabel: string;
    prefix: string;
    computerNoticeSubject: string;
    hidePricingByDefault: boolean;
  }
> = {
  QUOTATION: {
    title: "QUOTATION",
    shortLabel: "Quotation",
    prefix: "QT",
    computerNoticeSubject: "Quotation",
    hidePricingByDefault: false,
  },
  PROFORMA_INVOICE: {
    title: "PROFORMA INVOICE",
    shortLabel: "Proforma Invoice",
    prefix: "PI",
    computerNoticeSubject: "Proforma Invoice",
    hidePricingByDefault: false,
  },
  INVOICE: {
    title: "INVOICE",
    shortLabel: "Invoice",
    prefix: "INV",
    computerNoticeSubject: "Invoice",
    hidePricingByDefault: false,
  },
  PACKING_LIST: {
    title: "PACKING LIST",
    shortLabel: "Packing List",
    prefix: "PL",
    computerNoticeSubject: "Packing List",
    hidePricingByDefault: true,
  },
};

export const QUOTATION_DELIVERY_TERM_PRESETS = [
  "FACTORY EX-WORK",
  "FOB BANGKOK",
  "CIF",
  "DDP",
] as const;

export const QUOTATION_PAYMENT_TERM_PRESETS = [
  "100% Before Loading",
  "50% Deposit, 50% Before Loading",
  "100% T/T Before Shipment",
  "30% Deposit, 70% Against B/L Copy",
  "Net 30 Days",
] as const;

export const QUOTATION_VALIDITY_DAYS_OPTIONS = [15, 30, 60] as const;

export interface QuotationCustomerSnapshot {
  companyId: string;
  addressId?: string | null;
  accountDisplayName?: string | null;
  companyName: string;
  contactName: string | null;
  email: string | null;
  phone: string | null;
  address: string | null;
  country: string | null;
  taxId?: string | null;
}

export interface QuotationLayoutOptions {
  layoutMode: "grid" | "list";
  sortBy: "type" | "brand" | "default";
  groupByCategory: boolean;
  showImage: boolean;
  showClickImageLink: boolean;
  showType: boolean;
  showTopSell: boolean;
  showFormulas: boolean;
  showThaiDescription: boolean;
  showHsCode: boolean;
  showProductNetWeight: boolean;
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
  includeOrderQty: boolean;
  // Formal document section visibility toggles
  showShipmentDetails: boolean;
  showPaymentTerms: boolean;
  showBankAccount: boolean;
  showRemarks: boolean;
  showImportantNotes: boolean;
  showFeaturedBrands: boolean;
  showPricingColumns: boolean;
}

export const DEFAULT_QUOTATION_LAYOUT_OPTIONS: QuotationLayoutOptions = {
  layoutMode: "list",
  sortBy: "type",
  groupByCategory: true,
  showImage: true,
  showClickImageLink: true,
  showType: true,
  showTopSell: true,
  showFormulas: false,
  showThaiDescription: true,
  showHsCode: true,
  showProductNetWeight: true,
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
  includeOrderQty: true,
  showShipmentDetails: true,
  showPaymentTerms: true,
  showBankAccount: true,
  showRemarks: true,
  showImportantNotes: true,
  showFeaturedBrands: true,
  showPricingColumns: true,
};

export interface QuotationStepTierSnapshot {
  minQuantity: number;
  maxQuantity: number | null;
  discountPercent: number;
  unitPrice: number;
}

export interface QuotationItemInput {
  sortOrder: number;
  itemType: QuotationItemType;
  freeKeyCategory?: FreeKeyCategory | null;
  productId: string | null;
  variantId: string | null;
  productNameSnapshot: string;
  formulaNameSnapshot: string | null;
  thaiDescriptionSnapshot: string | null;
  brandSnapshot: string | null;
  categorySnapshot: string | null;
  imageUrlSnapshot: string | null;
  websiteUrlSnapshot: string | null;
  formulasSnapshot: string[];
  hsCodeSnapshot: string | null;
  cartonQtySnapshot: number | null;
  netWeightSnapshot: number | null;
  cartonGwSnapshot: number | null;
  cartonDimSnapshot: string | null;
  cbmSnapshot: number | null;
  stepTiersSnapshot: QuotationStepTierSnapshot[];
  quantity: number; // #CTN (0 when loose units / free-key without cartons)
  units: number; // Units (cartons * cartonQty OR directly entered loose units / free-key qty)
  unitPrice: number; // Unit Price in quote currency
  discount: number; // applied step discount percent (0 - 100)
  totalPrice: number; // Units * unitPrice
  totalNetWeight?: number | null; // CTN-NW total for row
  totalWeight: number | null; // CTN-GW total for row
  totalCBM: number | null; // CBM total for row
  isManualPrice: boolean;
}

export interface QuotationItemDTO extends QuotationItemInput {
  id: string;
  quotationId: string;
}

export interface QuotationListItemDTO {
  id: string;
  quoteNumber: string;
  documentType: QuotationDocumentType;
  documentDate: string;
  title: string | null;
  status: QuoteStatus;
  currency: QuotationCurrency;
  incoterm: string | null;
  includeOrderQty: boolean;
  totalCartons: number;
  totalPieces: number;
  subtotalAmount: number;
  discountAmount: number;
  vatAmount: number;
  totalAmount: number;
  totalNetWeight: number;
  totalWeight: number;
  totalCBM: number;
  companyId: string;
  companyName: string;
  contactId: string | null;
  contactName: string | null;
  country: string | null;
  opportunityId: string | null;
  opportunityTopic: string | null;
  creatorId: string;
  creatorName: string;
  creatorImage: string | null;
  salesOwnerId: string | null;
  salesOwnerName: string | null;
  revisionOfId: string | null;
  revisionOfQuoteNumber: string | null;
  linkedChildren: LinkedDocumentSummaryDTO[];
  validUntil: string | null;
  sentAt: string | null;
  createdAt: string;
  updatedAt: string;
  itemCount: number;
  previewProductNames: string[];
}

export interface QuotationDetailDTO extends QuotationListItemDTO {
  exchangeRate: number | null;
  shippedFrom: string | null;
  shippedTo: string | null;
  preparedBy: string | null;
  countryOfOrigin: string | null;
  shippingMark: string | null;
  paymentTerm: string | null;
  note: string | null;
  discountType: QuotationDiscountType;
  discountValue: number;
  discountLabel: string | null;
  vatRate: number;
  customerSnapshot: QuotationCustomerSnapshot;
  bankAccountSnapshot: QuotationBankAccount | null;
  importantNotes: string[];
  layoutOptions: QuotationLayoutOptions;
  items: QuotationItemDTO[];
}

export interface QuotationCustomerAddressOptionDTO {
  id: string;
  title: string | null;
  companyName: string;
  type: string;
  isDefault: boolean;
  address: string;
  country: string | null;
  taxId: string | null;
  branchNumber: string | null;
}

export interface QuotationShippingMarkOptionDTO {
  id: string;
  mark: string;
  isDefault: boolean;
  usageCount: number;
  lastUsedAt: string;
}

export interface QuotationCustomerOptionDTO {
  id: string;
  name: string;
  displayName: string | null;
  country: string | null;
  email: string | null;
  emails: string[];
  phone: string | null;
  phones: string[];
  address: string | null;
  taxId: string | null;
  addresses: QuotationCustomerAddressOptionDTO[];
  shippingMarks: QuotationShippingMarkOptionDTO[];
  contacts: Array<{
    id: string;
    name: string;
    email: string | null;
    emails: string[];
    phone: string | null;
    phones: string[];
    role: string | null;
  }>;
  openOpportunities: Array<{
    id: string;
    topic: string;
  }>;
  lastQuotedAt: string | null;
  lastQuoteNumber: string | null;
  lastQuoteItemCount: number;
  quoteCount: number;
}

export interface QuotationHistoryStats {
  all: number;
  draft: number;
  sent: number;
  approved: number;
  rejected: number;
  invoiced: number;
  byDocumentType: Record<QuotationDocumentType, number>;
}

export interface RequoteSeed {
  editQuotationId?: string | null;
  sourceQuoteNumber?: string | null;
  sourceDocumentDate?: string | null;
  revisionOfId: string | null;
  revisionOfQuoteNumber: string | null;
  documentType: QuotationDocumentType;
  companyId: string;
  contactId: string | null;
  opportunityId: string | null;
  salesOwnerId: string | null;
  customerSnapshot: QuotationCustomerSnapshot;
  currency: QuotationCurrency;
  exchangeRate: number;
  incoterm: string;
  shippedFrom: string;
  shippedTo: string;
  preparedBy: string;
  countryOfOrigin: string;
  shippingMark: string;
  paymentTerm: string;
  note: string;
  title: string;
  discountType: QuotationDiscountType;
  discountValue: number;
  discountLabel: string;
  vatRate: number;
  bankAccount: QuotationBankAccount | null;
  importantNotes: string[];
  layoutOptions: QuotationLayoutOptions;
  items: QuotationItemInput[];
  warnings?: RequoteWarningDTO[];
  itemQuantitiesByProductId: Record<string, number>;
  manualPricesByProductId: Record<
    string,
    {
      exportPrice?: number;
      stepPrices?: Record<number, number>;
    }
  >;
}

export function normalizeDocumentType(raw?: string | null): QuotationDocumentType {
  const upper = (raw || "").trim().toUpperCase();
  if (upper === "INVOICE") return "INVOICE";
  if (upper === "PROFORMA_INVOICE" || upper === "PROFORMA INVOICE") return "PROFORMA_INVOICE";
  if (upper === "PACKING_LIST" || upper === "PACKING LIST") return "PACKING_LIST";
  return "QUOTATION";
}

export function normalizeDiscountType(raw?: string | null): QuotationDiscountType {
  const upper = (raw || "").trim().toUpperCase();
  if (upper === "PERCENT") return "PERCENT";
  if (upper === "FIXED") return "FIXED";
  return "NONE";
}

/**
 * Formats document prefix matching INV112026-006 pattern:
 * {PREFIX}{MM}{YYYY}-  (e.g. QT112026-, INV112026-, PI112026-, PL112026-)
 */
export function getDocumentNumberPrefix(
  documentType: QuotationDocumentType,
  year: number,
  month: number
): string {
  const meta = QUOTATION_DOCUMENT_TYPE_META[documentType] || QUOTATION_DOCUMENT_TYPE_META.QUOTATION;
  const safeYear = Math.max(2000, Math.floor(year));
  const safeMonth = Math.min(12, Math.max(1, Math.floor(month)));
  return `${meta.prefix}${String(safeMonth).padStart(2, "0")}${safeYear}-`;
}

/**
 * Formats sequential document number matching PDF convention:
 * e.g. INV112026-006, QT112026-001, PI112026-001, PL112026-001
 */
export function formatDocumentNumber(
  documentType: QuotationDocumentType,
  year: number,
  month: number,
  seq: number
): string {
  const prefix = getDocumentNumberPrefix(documentType, year, month);
  const safeSeq = Math.max(1, Math.floor(seq));
  return `${prefix}${String(safeSeq).padStart(3, "0")}`;
}

/**
 * Legacy-compatible alias (defaults to QUOTATION -> QTMMYYYY-NNN)
 */
export function formatQuoteNumber(
  year: number,
  month: number,
  seq: number,
  documentType: QuotationDocumentType = "QUOTATION"
): string {
  return formatDocumentNumber(documentType, year, month, seq);
}

/**
 * Extracts numeric sequence from a document number matching a given prefix.
 */
export function parseQuoteSequence(quoteNumber: string, prefix: string): number {
  if (!quoteNumber.toUpperCase().startsWith(prefix.toUpperCase())) return 0;
  const tail = quoteNumber.slice(prefix.length);
  const match = tail.match(/^(\d+)/);
  if (!match) return 0;
  const parsed = parseInt(match[1], 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

export function sanitizeDocumentNumber(raw: string): string {
  return raw.trim().replace(/\s+/g, "-").toUpperCase();
}

export function convertThbToQuoteCurrency(
  thbAmount: number,
  currency: QuotationCurrency,
  exchangeRate: number = DEFAULT_USD_THB_RATE
): number {
  if (!Number.isFinite(thbAmount) || thbAmount <= 0) return 0;
  if (currency === "THB") return Math.round(thbAmount * 100) / 100;
  const safeRate =
    Number.isFinite(exchangeRate) && exchangeRate > 0
      ? exchangeRate
      : DEFAULT_USD_THB_RATE;
  return Math.round((thbAmount / safeRate) * 100) / 100;
}

export function getCurrencySymbol(currency: QuotationCurrency | string): string {
  return currency === "USD" ? "$" : "฿";
}

export function getCurrencyFullLabel(currency: QuotationCurrency | string): string {
  return currency === "USD" ? "US DOLLAR" : "THAI BAHT";
}

export function formatQuotationNumber(
  num: number | null | undefined,
  maxDecimals: number = 2,
  minDecimals: number = 0
): string {
  if (num === null || num === undefined || !Number.isFinite(num)) return "—";
  return num.toLocaleString("en-US", {
    minimumFractionDigits: minDecimals,
    maximumFractionDigits: maxDecimals,
  });
}

export function formatQuotationMoney(
  amount: number | null | undefined,
  currency: QuotationCurrency | string = "THB",
  minDecimals: number = 2
): string {
  if (amount === null || amount === undefined || !Number.isFinite(amount)) return "—";
  const formatted = formatQuotationNumber(amount, 2, minDecimals);
  return currency === "USD" ? `$${formatted}` : `฿${formatted}`;
}

export function formatSpacedDimension(dim?: string | null): string {
  if (!dim || !dim.trim()) return "—";
  const cleaned = dim
    .trim()
    .replace(/\s*cm$/i, "")
    .replace(/\s*[x×X]\s*/g, " x ");
  return `${cleaned} CM`;
}

export function buildStepTierSnapshots(
  baseUnitPrice: number,
  tiers: PriceStepTier[],
  manualStepPrices?: Record<number, number>
): QuotationStepTierSnapshot[] {
  return tiers.map((tier, idx) => {
    const manual = manualStepPrices?.[idx];
    const unitPrice =
      typeof manual === "number" && Number.isFinite(manual) && manual >= 0
        ? Math.round(manual * 100) / 100
        : calculateTierPrice(baseUnitPrice, tier.discountPercent);
    return {
      minQuantity: tier.minQuantity,
      maxQuantity: tier.maxQuantity ?? null,
      discountPercent: tier.discountPercent,
      unitPrice,
    };
  });
}

export function resolveAppliedStepTier(
  tiers: QuotationStepTierSnapshot[],
  quantityCartons: number
): { tierIndex: number; discountPercent: number; unitPrice: number } | null {
  if (!Number.isFinite(quantityCartons) || quantityCartons <= 0 || tiers.length === 0) {
    return null;
  }

  let matchedIndex = -1;
  for (let i = 0; i < tiers.length; i++) {
    const t = tiers[i];
    const meetsMin = quantityCartons >= t.minQuantity;
    const meetsMax = t.maxQuantity === null || quantityCartons <= t.maxQuantity;
    if (meetsMin && meetsMax) {
      matchedIndex = i;
      break;
    }
    if (meetsMin) {
      matchedIndex = i;
    }
  }

  if (matchedIndex < 0) return null;
  const matched = tiers[matchedIndex];
  return {
    tierIndex: matchedIndex,
    discountPercent: matched.discountPercent,
    unitPrice: matched.unitPrice,
  };
}

export interface QuotationLineCalculation {
  quantityCartons: number;
  piecesPerCarton: number;
  totalPieces: number;
  appliedUnitPrice: number;
  appliedDiscountPercent: number;
  appliedTierIndex: number;
  lineTotal: number;
  lineNetWeightKg: number;
  lineWeightKg: number;
  lineCbm: number;
}

/**
 * Supports BOTH ordering modes seamlessly:
 * 1) Carton mode (#CTN > 0): Units = #CTN * cartonQty, CTN-NW = #CTN * cartonQty * productNetWeight,
 *    CTN-GW = #CTN * cartonGW, CBM = #CTN * cbm, auto step-tier match
 * 2) Direct Units mode (#CTN = 0, directUnits > 0): CTN-NW = 0, CTN-GW = 0, CBM = 0,
 *    Units = directUnits, Total = directUnits * unitPrice
 *    (matches loose sample rows & free-key rows like "Transportation Charge (Lalamove) | 1 | 350 | 350")
 */
export function calculateQuotationLineTotals({
  baseUnitPrice,
  tiers,
  quantityCartons,
  directUnits,
  cartonQuantity,
  productNetWeight,
  cartonGrossWeight,
  cbm,
  applyStepTiers = true,
  manualNetWeightOverride,
  manualWeightOverride,
  manualCbmOverride,
}: {
  baseUnitPrice: number;
  tiers: QuotationStepTierSnapshot[];
  quantityCartons: number;
  directUnits?: number | null;
  cartonQuantity: number | null | undefined;
  productNetWeight?: number | null;
  cartonGrossWeight: number | null | undefined;
  cbm: number | null | undefined;
  applyStepTiers?: boolean;
  manualNetWeightOverride?: number | null;
  manualWeightOverride?: number | null;
  manualCbmOverride?: number | null;
}): QuotationLineCalculation {
  const safeCartons =
    Number.isFinite(quantityCartons) && quantityCartons > 0
      ? Math.floor(quantityCartons)
      : 0;
  const pcsPerCtn =
    typeof cartonQuantity === "number" &&
    Number.isFinite(cartonQuantity) &&
    cartonQuantity > 0
      ? Math.floor(cartonQuantity)
      : 1;

  const hasDirectUnits =
    safeCartons === 0 &&
    typeof directUnits === "number" &&
    Number.isFinite(directUnits) &&
    directUnits > 0;

  const totalPieces =
    safeCartons > 0
      ? safeCartons * pcsPerCtn
      : hasDirectUnits
      ? Math.floor(directUnits!)
      : 0;

  const matchedTier =
    applyStepTiers && safeCartons > 0
      ? resolveAppliedStepTier(tiers, safeCartons)
      : null;

  const appliedUnitPrice =
    matchedTier !== null
      ? matchedTier.unitPrice
      : Math.round(Math.max(0, baseUnitPrice || 0) * 100) / 100;
  const appliedDiscountPercent = matchedTier?.discountPercent ?? 0;
  const appliedTierIndex = matchedTier?.tierIndex ?? -1;

  const lineTotal =
    totalPieces > 0
      ? Math.round(totalPieces * appliedUnitPrice * 100) / 100
      : 0;

  const unitNw =
    typeof productNetWeight === "number" &&
    Number.isFinite(productNetWeight) &&
    productNetWeight > 0
      ? productNetWeight
      : 0;
  const gw =
    typeof cartonGrossWeight === "number" &&
    Number.isFinite(cartonGrossWeight) &&
    cartonGrossWeight > 0
      ? cartonGrossWeight
      : 0;
  const unitCbm =
    typeof cbm === "number" && Number.isFinite(cbm) && cbm > 0 ? cbm : 0;

  const computedNetWeight =
    typeof manualNetWeightOverride === "number" &&
    Number.isFinite(manualNetWeightOverride) &&
    manualNetWeightOverride >= 0
      ? Math.round(manualNetWeightOverride * 1000) / 1000
      : Math.round(totalPieces * unitNw * 1000) / 1000;

  // Full cartons: cartons × Carton GW.
  // Loose units (non-full carton): Pro-rata Units × (Carton GW / Carton Qty) so mixed boxes never double-count outer box tare.
  const computedWeight =
    typeof manualWeightOverride === "number" &&
    Number.isFinite(manualWeightOverride) &&
    manualWeightOverride >= 0
      ? Math.round(manualWeightOverride * 1000) / 1000
      : safeCartons > 0
      ? Math.round(safeCartons * gw * 1000) / 1000
      : totalPieces > 0 && gw > 0 && pcsPerCtn > 0
      ? Math.round(totalPieces * (gw / pcsPerCtn) * 1000) / 1000
      : 0;

  const computedCbm =
    typeof manualCbmOverride === "number" &&
    Number.isFinite(manualCbmOverride) &&
    manualCbmOverride >= 0
      ? Math.round(manualCbmOverride * 10000) / 10000
      : Math.round(safeCartons * unitCbm * 10000) / 10000;

  return {
    quantityCartons: safeCartons,
    piecesPerCarton: pcsPerCtn,
    totalPieces,
    appliedUnitPrice,
    appliedDiscountPercent,
    appliedTierIndex,
    lineTotal,
    lineNetWeightKg: computedNetWeight,
    lineWeightKg: computedWeight,
    lineCbm: computedCbm,
  };
}

export interface FormalDocumentFinancials {
  linesSum: number;
  discountAmount: number;
  subtotalAfterDiscount: number;
  vatAmount: number;
  grandTotal: number;
}

export function calculateFormalDocumentFinancials({
  linesSum,
  discountType,
  discountValue,
  vatRate = 0,
}: {
  linesSum: number;
  discountType: QuotationDiscountType;
  discountValue: number;
  vatRate?: number;
}): FormalDocumentFinancials {
  const safeSum = Number.isFinite(linesSum) && linesSum > 0 ? linesSum : 0;
  const safeVal = Number.isFinite(discountValue) && discountValue > 0 ? discountValue : 0;

  let rawDiscount = 0;
  if (discountType === "PERCENT") {
    const pct = Math.min(100, safeVal);
    rawDiscount = (safeSum * pct) / 100;
  } else if (discountType === "FIXED") {
    rawDiscount = Math.min(safeSum, safeVal);
  }

  const discountAmount = Math.round(rawDiscount * 100) / 100;
  const subtotalAfterDiscount = Math.max(
    0,
    Math.round((safeSum - discountAmount) * 100) / 100
  );
  const safeVat = Number.isFinite(vatRate) && vatRate > 0 ? Math.min(100, vatRate) : 0;
  const vatAmount =
    safeVat > 0 ? Math.round(((subtotalAfterDiscount * safeVat) / 100) * 100) / 100 : 0;
  const grandTotal = Math.round((subtotalAfterDiscount + vatAmount) * 100) / 100;

  return {
    linesSum: Math.round(safeSum * 100) / 100,
    discountAmount,
    subtotalAfterDiscount,
    vatAmount,
    grandTotal,
  };
}

export function calculateQuotationTotals(
  items: Array<{
    quantity: number;
    units?: number;
    cartonQtySnapshot?: number | null;
    totalPrice: number;
    totalNetWeight?: number | null;
    totalWeight?: number | null;
    totalCBM?: number | null;
  }>,
  financialConfig?: {
    discountType?: QuotationDiscountType;
    discountValue?: number;
    vatRate?: number;
  }
): {
  totalCartons: number;
  totalPieces: number;
  linesSum: number;
  discountAmount: number;
  subtotalAmount: number;
  vatAmount: number;
  totalAmount: number;
  totalNetWeight: number;
  totalWeight: number;
  totalCBM: number;
} {
  let totalCartons = 0;
  let totalPieces = 0;
  let linesSum = 0;
  let totalNetWeight = 0;
  let totalWeight = 0;
  let totalCBM = 0;

  for (const item of items) {
    const cartons = Math.max(0, Math.floor(item.quantity || 0));
    const pcsPerCtn =
      typeof item.cartonQtySnapshot === "number" && item.cartonQtySnapshot > 0
        ? item.cartonQtySnapshot
        : 1;
    const units =
      typeof item.units === "number" && item.units >= 0
        ? Math.floor(item.units)
        : cartons * pcsPerCtn;

    totalCartons += cartons;
    totalPieces += units;
    linesSum += Number.isFinite(item.totalPrice) ? item.totalPrice : 0;
    totalNetWeight +=
      typeof item.totalNetWeight === "number" && Number.isFinite(item.totalNetWeight)
        ? item.totalNetWeight
        : 0;
    totalWeight +=
      typeof item.totalWeight === "number" && Number.isFinite(item.totalWeight)
        ? item.totalWeight
        : 0;
    totalCBM +=
      typeof item.totalCBM === "number" && Number.isFinite(item.totalCBM)
        ? item.totalCBM
        : 0;
  }

  const financials = calculateFormalDocumentFinancials({
    linesSum,
    discountType: financialConfig?.discountType || "NONE",
    discountValue: financialConfig?.discountValue || 0,
    vatRate: financialConfig?.vatRate || 0,
  });

  return {
    totalCartons,
    totalPieces,
    linesSum: financials.linesSum,
    discountAmount: financials.discountAmount,
    subtotalAmount: financials.subtotalAfterDiscount,
    vatAmount: financials.vatAmount,
    totalAmount: financials.grandTotal,
    totalNetWeight: Math.round(totalNetWeight * 1000) / 1000,
    totalWeight: Math.round(totalWeight * 1000) / 1000,
    totalCBM: Math.round(totalCBM * 10000) / 10000,
  };
}

export function parseQuotationLayoutOptions(raw: unknown): QuotationLayoutOptions {
  if (!raw || typeof raw !== "object") {
    return { ...DEFAULT_QUOTATION_LAYOUT_OPTIONS };
  }
  const obj = raw as Partial<QuotationLayoutOptions>;
  return {
    ...DEFAULT_QUOTATION_LAYOUT_OPTIONS,
    ...obj,
    layoutMode: obj.layoutMode === "grid" ? "grid" : "list",
    sortBy:
      obj.sortBy === "brand" || obj.sortBy === "default" ? obj.sortBy : "type",
    maxSteps:
      obj.maxSteps === 1 || obj.maxSteps === 2 || obj.maxSteps === 3
        ? obj.maxSteps
        : "all",
    showOnlyStep:
      obj.showOnlyStep === 1 || obj.showOnlyStep === 2 || obj.showOnlyStep === 3
        ? obj.showOnlyStep
        : null,
  };
}

export function parseBankAccountSnapshot(raw: unknown): QuotationBankAccount | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Partial<QuotationBankAccount>;
  if (!obj.accountNumber && !obj.bankName) return null;
  return {
    id: obj.id || "custom",
    shortLabel: obj.shortLabel || `${obj.bankName || "Bank"} (${obj.accountNumber || ""})`,
    accountName: obj.accountName || "SB Interlab Co., Ltd",
    accountNumber: obj.accountNumber || "",
    bankName: obj.bankName || "",
    swiftCode: obj.swiftCode || "",
    bankAddress: obj.bankAddress || "",
  };
}

export function parseImportantNotes(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [...DEFAULT_IMPORTANT_NOTES];
  return raw
    .map((entry) => (typeof entry === "string" ? entry.trim() : ""))
    .filter(Boolean);
}

export function parseStepTiersSnapshot(raw: unknown): QuotationStepTierSnapshot[] {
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
      unitPrice: Math.max(0, Number(entry.unitPrice) || 0),
    }));
}
