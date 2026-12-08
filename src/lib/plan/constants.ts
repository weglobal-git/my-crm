import { COUNTRIES } from "@/lib/data/countries";

export interface HsCodeOption {
  code: string;
  shortLabel: string;
  label: string;
  parentHs4: string;
  defaultQueryEn: string;
  thaiFootprintQuery: string;
  rinseType: "RINSE_OFF" | "LEAVE_ON";
  usageArea: string;
}

/**
 * 9 exact 6-digit HS codes mapped 1:1 from SB Interlab's CRM Product catalog (205 SKUs).
 * Eliminates 4-digit noise (e.g., lipsticks in 330410 or industrial soap noodles in 340120).
 */
export const EXPORT_HS_OPTIONS: HsCodeOption[] = [
  {
    code: "ALL",
    shortLabel: "All HS (9)",
    label: "All 9 SB Interlab Categories",
    parentHs4: "ALL",
    defaultQueryEn: "keratin hair treatment mask",
    thaiFootprintQuery: "made in thailand hair treatment OR lolane OR carebeau OR mistine",
    rinseType: "RINSE_OFF",
    usageArea: "เส้นผม/หนังศีรษะ",
  },
  {
    code: "330590",
    shortLabel: "330590 Hair",
    label: "Hair Treatment, Dye, Serum & Mask (3305.90)",
    parentHs4: "3305",
    defaultQueryEn: "keratin hair treatment mask serum",
    thaiFootprintQuery: "\"made in thailand\" hair treatment OR keratin OR lolane OR carebeau",
    rinseType: "RINSE_OFF",
    usageArea: "เส้นผม/หนังศีรษะ",
  },
  {
    code: "330510",
    shortLabel: "330510 Shampoo",
    label: "Hair Shampoo (3305.10)",
    parentHs4: "3305",
    defaultQueryEn: "keratin biotin hair shampoo",
    thaiFootprintQuery: "\"made in thailand\" shampoo OR lolane OR khaokho OR carebeau",
    rinseType: "RINSE_OFF",
    usageArea: "เส้นผม/หนังศีรษะ",
  },
  {
    code: "330499",
    shortLabel: "330499 Skin & Lotion",
    label: "Body Lotion, Cream, Serum & Massage Oil (3304.99)",
    parentHs4: "3304",
    defaultQueryEn: "vitamin e body cream whitening lotion",
    thaiFootprintQuery: "\"made in thailand\" body cream OR lotion OR cathy doll OR mistine OR snail white",
    rinseType: "LEAVE_ON",
    usageArea: "ผิวกาย",
  },
  {
    code: "340111",
    shortLabel: "340111 Soap",
    label: "Toilet Soap, Facial Foam & Cleanser (3401.11)",
    parentHs4: "3401",
    defaultQueryEn: "whitening herbal beauty soap facial foam",
    thaiFootprintQuery: "\"made in thailand\" whitening soap OR bennett OR madame heng OR beauty buffet",
    rinseType: "RINSE_OFF",
    usageArea: "ผิวหน้า / ผิวกาย",
  },
  {
    code: "340130",
    shortLabel: "340130 Shower",
    label: "Liquid Shower Cream & Body Wash (3401.30)",
    parentHs4: "3401",
    defaultQueryEn: "goat milk perfume whitening shower cream body wash",
    thaiFootprintQuery: "\"made in thailand\" shower cream OR body wash OR carebeau OR beauty buffet",
    rinseType: "RINSE_OFF",
    usageArea: "ผิวกาย",
  },
  {
    code: "330720",
    shortLabel: "330720 Deo",
    label: "Deodorant & Foot Powder (3307.20)",
    parentHs4: "3307",
    defaultQueryEn: "whitening underarm deodorant powder",
    thaiFootprintQuery: "\"made in thailand\" deodorant powder OR taoyeablok",
    rinseType: "LEAVE_ON",
    usageArea: "ผิวกาย",
  },
  {
    code: "330730",
    shortLabel: "330730 Salt & Scrub",
    label: "Perfumed Bath Salt & Body Scrub (3307.30)",
    parentHs4: "3307",
    defaultQueryEn: "milk spa salt body scrub whitening",
    thaiFootprintQuery: "\"made in thailand\" spa salt scrub OR yoko OR a bonne",
    rinseType: "RINSE_OFF",
    usageArea: "ผิวกาย",
  },
  {
    code: "330610",
    shortLabel: "330610 Oral",
    label: "Herbal Toothpaste (3306.10)",
    parentHs4: "3306",
    defaultQueryEn: "thai herbal whitening toothpaste",
    thaiFootprintQuery: "\"made in thailand\" herbal toothpaste OR twin lotus OR tepthai",
    rinseType: "RINSE_OFF",
    usageArea: "ช่องปากและฟัน",
  },
  {
    code: "330300",
    shortLabel: "330300 Mist",
    label: "Body Fresh Spray & Perfume Mist (3303.00)",
    parentHs4: "3303",
    defaultQueryEn: "perfume body mist spray long lasting",
    thaiFootprintQuery: "\"made in thailand\" body mist OR perfume spray OR mistine",
    rinseType: "LEAVE_ON",
    usageArea: "ผิวกาย",
  },
];

export const CORE_MOC_HS_CODES = [
  "330590",
  "330510",
  "330499",
  "340111",
  "340130",
  "330720",
  "330730",
  "330610",
  "330300",
] as const;

export type CoreMocHsCode = (typeof CORE_MOC_HS_CODES)[number];

/** Normalize raw HS strings like "3305.90.00" -> "330590" (6 digits) or 4-digit fallback */
export function normalizeHs6(raw?: string | null): string | null {
  if (!raw) return null;
  const digits = raw.replace(/[^0-9]/g, "");
  if (digits.length >= 6) return digits.slice(0, 6);
  if (digits.length >= 4) return digits.slice(0, 4);
  return null;
}

/**
 * Matches a product/importer HS code against the active filter (supports ALL, 6-digit, and legacy 4-digit URLs).
 */
export function matchesHsFilter(
  itemHs: string | null | undefined,
  filterHs: string,
  allowParentFallback = false
): boolean {
  const f = filterHs.replace(/[^0-9A-Z]/gi, "").toUpperCase();
  if (!f || f === "ALL") return true;
  const norm = normalizeHs6(itemHs);
  if (!norm) return false;
  if (norm === f) return true;
  // Filter is 4-digit (e.g. legacy ?hs=3401) -> matches 340111, 340130
  if (f.length === 4 && norm.startsWith(f)) return true;
  // Filter is 6-digit (e.g. 330590), item only had 4-digit (3305)
  if (allowParentFallback && f.length === 6 && norm.length === 4 && f.startsWith(norm)) return true;
  return false;
}

export function getHsOption(code: string): HsCodeOption {
  const clean = code.replace(/[^0-9A-Z]/gi, "").toUpperCase();
  return (
    EXPORT_HS_OPTIONS.find((h) => h.code === clean) ||
    EXPORT_HS_OPTIONS.find((h) => h.parentHs4 === clean) ||
    EXPORT_HS_OPTIONS[1]
  );
}

/**
 * Product-First Dual-HS Resolver:
 * Maps a real CRM Product (e.g. "Carebeau Spa Lightening Salt 700g" tagged 3304.99.90 in CRM)
 * to BOTH its true MOC trade-category HS6 ("330730") AND its CRM customs HS6 ("330499").
 */
export function inferMarketHsForProduct(product: {
  name: string;
  category?: string | null;
  hsCode?: string | null;
}): { primaryMarketHs6: string; crmHs6: string | null; relatedHs6: string[] } {
  const crmHs6 = normalizeHs6(product.hsCode);
  const text = `${product.name || ""} ${product.category || ""}`.toLowerCase();

  let primaryMarketHs6: string | null = null;
  const extras: string[] = [];

  if (/(salt|scrub)/i.test(text) && !/facial\s*(scrub|foam|cleanser)/i.test(text) && !/sponge/i.test(text)) {
    primaryMarketHs6 = "330730";
    extras.push("330499");
  } else if (/(shower|body wash|feminine|intimate)/i.test(text)) {
    primaryMarketHs6 = "340130";
    extras.push("340111");
  } else if (/shampoo/i.test(text)) {
    primaryMarketHs6 = "330510";
    extras.push("330590");
  } else if (/(hair|keratin|treatment|conditioner|dye|color|bleach|straighten|serum.*hair|leave[- ]?on|tonic)/i.test(text)) {
    primaryMarketHs6 = "330590";
    extras.push("330510");
  } else if (/(soap|facial foam|face wash|facial scrub|cleanser)/i.test(text)) {
    primaryMarketHs6 = "340111";
    extras.push("340130", "330499");
  } else if (/(deodorant|foot.*powder|underarm)/i.test(text)) {
    primaryMarketHs6 = "330720";
  } else if (/toothpaste/i.test(text)) {
    primaryMarketHs6 = "330610";
  } else if (
    /(body.*spray|body.*mist|perfume)/i.test(text) &&
    !/(lotion|cream|shower|body\s+wash|soap|scrub|shampoo)/i.test(text)
  ) {
    primaryMarketHs6 = "330300";
  }

  const finalPrimary = primaryMarketHs6 || (crmHs6 && crmHs6.length === 6 ? crmHs6 : "330499");
  const relatedSet = new Set<string>([finalPrimary, ...extras]);
  if (crmHs6 && crmHs6.length === 6) relatedSet.add(crmHs6);

  return {
    primaryMarketHs6: finalPrimary,
    crmHs6,
    relatedHs6: Array.from(relatedSet),
  };
}

/** Related HS codes used to broaden importer visibility without returning 0 rows on niche HS6 like 330730 */
export function getRelatedHsCodesForImporters(hsCode: string): string[] {
  const clean = hsCode.replace(/[^0-9A-Z]/gi, "").toUpperCase();
  if (!clean || clean === "ALL") return [];
  const map: Record<string, string[]> = {
    "330730": ["330730", "330499", "340111", "340130"],
    "340130": ["340130", "340111", "330499"],
    "340111": ["340111", "340130", "330499"],
    "330590": ["330590", "330510"],
    "330510": ["330510", "330590"],
    "330499": ["330499", "330730"],
    "330720": ["330720", "330499"],
    "330610": ["330610", "340111"],
    "330300": ["330300", "330499"],
  };
  return map[clean] || [clean];
}

export type MarketPlatform =
  | "ALL"
  | "local_retail"
  | "lazada"
  | "amazon"
  | "google_shopping"
  | "meta_ads"
  | "tiktok_ads"
  | "google_trends";

export interface CountryMarketConfig {
  code: string;
  name: string;
  currency: string;
  fxToThb: number;
  gl: string;
  hl: string;
  tld?: string;
  localRetailDomains?: string[];
  lazadaDomain?: string;
  amazonDomain?: string;
  amazonDeliveryCity?: string;
  majorCity: string;
  ftaDutyPct: number;
  mfnDutyPct: number;
  vatPct: number;
  freight20ftThb: number;
  riskLevel: "LOW" | "MEDIUM" | "HIGH";
  riskTags: string[];
  regSummary: string;
}

export const COUNTRY_MARKET_CONFIGS: Record<string, CountryMarketConfig> = {
  PH: {
    code: "PH", name: "Philippines", currency: "PHP", fxToThb: 0.60, gl: "ph", hl: "en",
    tld: ".ph",
    localRetailDomains: ["watsons.com.ph", "shopee.ph", "lazada.com.ph"],
    lazadaDomain: "lazada.com.ph", majorCity: "Manila",
    ftaDutyPct: 0, mfnDutyPct: 7, vatPct: 12, freight20ftThb: 38000,
    riskLevel: "LOW", riskTags: ["ATIGA 0%", "FDA 5yr"],
    regSummary: "FDA Philippines e-Portal (5yr validity) via local LTO holder; ATIGA Form D 0%",
  },
  VN: {
    code: "VN", name: "Vietnam", currency: "VND", fxToThb: 0.00138, gl: "vn", hl: "vi",
    tld: ".vn",
    localRetailDomains: ["hasaki.vn", "watsons.vn", "guardian.com.vn", "lazada.vn", "shopee.vn"],
    lazadaDomain: "lazada.vn", majorCity: "Ho Chi Minh City",
    ftaDutyPct: 0, mfnDutyPct: 15, vatPct: 10, freight20ftThb: 28000,
    riskLevel: "LOW", riskTags: ["ATIGA 0%", "DAV 3yr"],
    regSummary: "Vietnam MoH DAV proclamation (3yr) + Legalized Thai FDA e-CFS; ATIGA 0%",
  },
  MY: {
    code: "MY", name: "Malaysia", currency: "MYR", fxToThb: 7.85, gl: "my", hl: "en",
    tld: ".my",
    localRetailDomains: ["watsons.com.my", "guardian.com.my", "bigpharmacy.com.my", "shopee.com.my", "lazada.com.my"],
    lazadaDomain: "lazada.com.my", majorCity: "Kuala Lumpur",
    ftaDutyPct: 0, mfnDutyPct: 0, vatPct: 10, freight20ftThb: 26000,
    riskLevel: "LOW", riskTags: ["ATIGA 0%", "NPRA", "Halal"],
    regSummary: "NPRA QUEST3+ notification; CICOT Halal strongly boosts retail conversion",
  },
  ID: {
    code: "ID", name: "Indonesia", currency: "IDR", fxToThb: 0.00218, gl: "id", hl: "id",
    tld: ".id",
    localRetailDomains: ["watsons.co.id", "guardianindonesia.co.id", "sociolla.com", "shopee.co.id", "tokopedia.com"],
    lazadaDomain: "lazada.co.id", majorCity: "Jakarta",
    ftaDutyPct: 0, mfnDutyPct: 10, vatPct: 11, freight20ftThb: 34000,
    riskLevel: "MEDIUM", riskTags: ["Halal Oct 2028", "BPOM"],
    regSummary: "BPOM Notifkos NA required; Mandatory BPJPH Halal extended to Oct 17, 2028 (GR 40/2026)",
  },
  SG: {
    code: "SG", name: "Singapore", currency: "SGD", fxToThb: 25.8, gl: "sg", hl: "en",
    tld: ".sg",
    localRetailDomains: ["watsons.com.sg", "guardian.com.sg", "shopee.sg", "lazada.sg"],
    lazadaDomain: "lazada.sg", majorCity: "Singapore",
    ftaDutyPct: 0, mfnDutyPct: 0, vatPct: 9, freight20ftThb: 24000,
    riskLevel: "LOW", riskTags: ["ATIGA 0%", "HSA"],
    regSummary: "HSA PRISM cosmetic notification via local entity; 0% import duty",
  },
  AE: {
    code: "AE", name: "United Arab Emirates", currency: "AED", fxToThb: 9.4, gl: "ae", hl: "en",
    tld: ".ae",
    localRetailDomains: ["amazon.ae", "noon.com", "carrefouruae.com", "lifepharmacy.com"],
    amazonDomain: "amazon.ae", amazonDeliveryCity: "dubai", majorCity: "Dubai",
    ftaDutyPct: 5, mfnDutyPct: 5, vatPct: 5, freight20ftThb: 68000,
    riskLevel: "LOW", riskTags: ["GCC Hub", "Halal", "5% MFN"],
    regSummary: "Dubai Municipality Montaji registration + Halal; 5% GCC MFN duty (CEPA pending); Jebel Ali hub",
  },
  SA: {
    code: "SA", name: "Saudi Arabia", currency: "SAR", fxToThb: 9.2, gl: "sa", hl: "ar",
    tld: ".sa",
    localRetailDomains: ["amazon.sa", "nahdionline.com", "noon.com"],
    amazonDomain: "amazon.sa", amazonDeliveryCity: "riyadh", majorCity: "Riyadh",
    ftaDutyPct: 5, mfnDutyPct: 5, vatPct: 15, freight20ftThb: 78000,
    riskLevel: "MEDIUM", riskTags: ["SFDA eCosma", "Arabic Label", "Halal"],
    regSummary: "SFDA eCosma + Arabic/EN bilingual label + strict MIT/MCIT & heavy-metal testing",
  },
  IQ: {
    code: "IQ", name: "Iraq", currency: "USD", fxToThb: 34.5, gl: "iq", hl: "ar",
    majorCity: "Baghdad",
    ftaDutyPct: 10, mfnDutyPct: 10, vatPct: 0, freight20ftThb: 85000,
    riskLevel: "HIGH", riskTags: ["Payment Risk", "EXIM Shield"],
    regSummary: "Require 100% TT before loading or EXIM Shield; strong OEM container demand",
  },
  BH: {
    code: "BH", name: "Bahrain", currency: "BHD", fxToThb: 91.5, gl: "bh", hl: "en",
    majorCity: "Manama",
    ftaDutyPct: 5, mfnDutyPct: 5, vatPct: 10, freight20ftThb: 72000,
    riskLevel: "LOW", riskTags: ["GCC", "Halal"],
    regSummary: "NHRA / GSO cosmetic standards; proven high-repeat GCC buyer base",
  },
  NG: {
    code: "NG", name: "Nigeria", currency: "USD", fxToThb: 34.5, gl: "ng", hl: "en",
    majorCity: "Lagos",
    ftaDutyPct: 20, mfnDutyPct: 20, vatPct: 7.5, freight20ftThb: 115000,
    riskLevel: "HIGH", riskTags: ["FX/Payment", "NAFDAC", "OAPI Hub"],
    regSummary: "NAFDAC registration; 100% TT / EXIM Shield; high hair & body cream demand",
  },
  LA: {
    code: "LA", name: "Laos", currency: "THB", fxToThb: 1, gl: "la", hl: "th",
    majorCity: "Vientiane",
    ftaDutyPct: 0, mfnDutyPct: 10, vatPct: 10, freight20ftThb: 18000,
    riskLevel: "LOW", riskTags: ["Land Freight", "ATIGA 0%"],
    regSummary: "Lao MoH FDD notification; low land freight cost from Pathum Thani",
  },
  KH: {
    code: "KH", name: "Cambodia", currency: "USD", fxToThb: 34.5, gl: "kh", hl: "en",
    majorCity: "Phnom Penh",
    ftaDutyPct: 0, mfnDutyPct: 15, vatPct: 10, freight20ftThb: 20000,
    riskLevel: "MEDIUM", riskTags: ["Low ฿/kg", "ATIGA 0%"],
    regSummary: "Cambodia MoH DDF notification + Khmer sticker; price-sensitive market",
  },
  MM: {
    code: "MM", name: "Myanmar", currency: "THB", fxToThb: 1, gl: "mm", hl: "en",
    majorCity: "Yangon",
    ftaDutyPct: 0, mfnDutyPct: 15, vatPct: 5, freight20ftThb: 25000,
    riskLevel: "HIGH", riskTags: ["Border/FX Risk", "Cap ≤20%", "Bulk SKD"],
    regSummary: "Political/border/import license risk; diversify beyond single account + offer Bulk SKD",
  },
  IN: {
    code: "IN", name: "India", currency: "INR", fxToThb: 0.41, gl: "in", hl: "en",
    amazonDomain: "amazon.in", majorCity: "Mumbai",
    ftaDutyPct: 10, mfnDutyPct: 20, vatPct: 18, freight20ftThb: 52000,
    riskLevel: "MEDIUM", riskTags: ["CDSCO", "High Duty", "OEM Focus"],
    regSummary: "CDSCO Form COS-2 import registration; focus high-margin Hair Oil/Serum & OEM",
  },
  CN: {
    code: "CN", name: "China", currency: "CNY", fxToThb: 4.78, gl: "cn", hl: "zh-cn",
    majorCity: "Shanghai",
    ftaDutyPct: 0, mfnDutyPct: 6.5, vatPct: 13, freight20ftThb: 32000,
    riskLevel: "MEDIUM", riskTags: ["NMPA / CBEC", "RCEP"],
    regSummary: "Use Cross-Border E-Commerce (Tmall/Douyin) to bypass long NMPA general-trade filing",
  },
  JP: {
    code: "JP", name: "Japan", currency: "JPY", fxToThb: 0.23, gl: "jp", hl: "ja",
    amazonDomain: "amazon.co.jp", majorCity: "Tokyo",
    ftaDutyPct: 0, mfnDutyPct: 0, vatPct: 10, freight20ftThb: 42000,
    riskLevel: "LOW", riskTags: ["RCEP 0%", "PMDA Strict"],
    regSummary: "Strict PMDA cosmetic importer license; huge Thai Hair Care export volume (#1)",
  },
  GB: {
    code: "GB", name: "United Kingdom", currency: "GBP", fxToThb: 43.8, gl: "uk", hl: "en",
    amazonDomain: "amazon.co.uk", majorCity: "London",
    ftaDutyPct: 0, mfnDutyPct: 0, vatPct: 20, freight20ftThb: 128000,
    riskLevel: "MEDIUM", riskTags: ["Red Sea +14d", "UK SCPN", "ISO 22716"],
    regSummary: "UK SCPN + Responsible Person + CPSR/PIF; high freight favors Tier S/A high-value/CBM",
  },
  AU: {
    code: "AU", name: "Australia", currency: "AUD", fxToThb: 22.5, gl: "au", hl: "en",
    amazonDomain: "amazon.com.au", majorCity: "Sydney",
    ftaDutyPct: 0, mfnDutyPct: 5, vatPct: 10, freight20ftThb: 65000,
    riskLevel: "LOW", riskTags: ["TAFTA/RCEP 0%", "AICIS"],
    regSummary: "AICIS ingredient compliance; 0% duty under TAFTA/RCEP; huge Hair Care market",
  },
  US: {
    code: "US", name: "United States", currency: "USD", fxToThb: 34.5, gl: "us", hl: "en",
    amazonDomain: "amazon.com", majorCity: "Los Angeles",
    ftaDutyPct: 12.5, mfnDutyPct: 12.5, vatPct: 0, freight20ftThb: 135000,
    riskLevel: "HIGH", riskTags: ["US Tariff 12.5%", "MoCRA"],
    regSummary: "US FDA MoCRA facility registration + Section 301/reciprocal tariff headwinds",
  },
  TW: {
    code: "TW", name: "Taiwan", currency: "TWD", fxToThb: 1.07, gl: "tw", hl: "zh-tw",
    majorCity: "Taipei",
    ftaDutyPct: 0, mfnDutyPct: 0, vatPct: 5, freight20ftThb: 35000,
    riskLevel: "LOW", riskTags: ["TFDA PIF", "+51% Growth"],
    regSummary: "TFDA cosmetic notification + PIF; strong Thai beauty affinity",
  },
  RU: {
    code: "RU", name: "Russian Federation", currency: "USD", fxToThb: 34.5, gl: "ru", hl: "ru",
    majorCity: "Moscow",
    ftaDutyPct: 6.5, mfnDutyPct: 6.5, vatPct: 20, freight20ftThb: 145000,
    riskLevel: "HIGH", riskTags: ["Sanctions/SWIFT", "100% TT"],
    regSummary: "Strict payment compliance & EAC declaration; require 100% prepayment",
  },
  BD: {
    code: "BD", name: "Bangladesh", currency: "USD", fxToThb: 34.5, gl: "bd", hl: "en",
    majorCity: "Dhaka",
    ftaDutyPct: 25, mfnDutyPct: 25, vatPct: 15, freight20ftThb: 58000,
    riskLevel: "HIGH", riskTags: ["LC/FX Crisis", "High Duty"],
    regSummary: "High import duties + bank L/C bottleneck; require Confirmed L/C or EXIM Shield",
  },
  DK: {
    code: "DK", name: "Denmark", currency: "EUR", fxToThb: 37.2, gl: "dk", hl: "en",
    majorCity: "Copenhagen",
    ftaDutyPct: 0, mfnDutyPct: 0, vatPct: 25, freight20ftThb: 132000,
    riskLevel: "MEDIUM", riskTags: ["Red Sea +14d", "EU CPNP"],
    regSummary: "EU Regulation 1223/2009 + CPNP + ISO 22716; focus Spa/High-Margin SKUs",
  },
  DE: {
    code: "DE", name: "Germany", currency: "EUR", fxToThb: 37.2, gl: "de", hl: "de",
    amazonDomain: "amazon.de", majorCity: "Berlin",
    ftaDutyPct: 0, mfnDutyPct: 0, vatPct: 19, freight20ftThb: 130000,
    riskLevel: "MEDIUM", riskTags: ["Red Sea +14d", "EU CPNP"],
    regSummary: "EU CPNP + PIF + ISO 22716; high-value/CBM spa & natural hair care",
  },
  FR: {
    code: "FR", name: "France", currency: "EUR", fxToThb: 37.2, gl: "fr", hl: "fr",
    tld: ".fr",
    amazonDomain: "amazon.fr", majorCity: "Paris",
    ftaDutyPct: 0, mfnDutyPct: 0, vatPct: 20, freight20ftThb: 130000,
    riskLevel: "MEDIUM", riskTags: ["EU CPNP", "ISO 22716", "INSEE 46.45Z"],
    regSummary: "EU Reg 1223/2009 + CPNP + Responsible Person + CPSR/PIF; strong salon & natural spa demand",
  },
  NO: {
    code: "NO", name: "Norway", currency: "NOK", fxToThb: 3.18, gl: "no", hl: "no",
    tld: ".no", majorCity: "Oslo",
    ftaDutyPct: 0, mfnDutyPct: 0, vatPct: 25, freight20ftThb: 136000,
    riskLevel: "LOW", riskTags: ["EEA CPNP", "High Margin", "BRREG 46.450"],
    regSummary: "EEA aligned with EU Reg 1223/2009 (CPNP + PIF); high retail price tier fits premium OBM/OEM",
  },
  FI: {
    code: "FI", name: "Finland", currency: "EUR", fxToThb: 37.2, gl: "fi", hl: "fi",
    tld: ".fi", majorCity: "Helsinki",
    ftaDutyPct: 0, mfnDutyPct: 0, vatPct: 25.5, freight20ftThb: 138000,
    riskLevel: "LOW", riskTags: ["EU CPNP", "High Margin", "PRH 46450"],
    regSummary: "EU Reg 1223/2009 + CPNP + Finnish/Swedish labels; strong spa, natural & hair care retail",
  },
};

const COUNTRY_NAME_ALIASES: Record<string, string> = {
  "u.s.a.": "US",
  "usa": "US",
  "united states": "US",
  "united states of america": "US",
  "สหรัฐอเมริกา": "US",
  "lao pdr": "LA",
  "laos": "LA",
  "สปป. ลาว": "LA",
  "ลาว": "LA",
  "s. korea": "KR",
  "south korea": "KR",
  "korea, south": "KR",
  "republic of korea": "KR",
  "เกาหลีใต้": "KR",
  "hong kong": "HK",
  "hong kong sar china": "HK",
  "ฮ่องกง": "HK",
  "china": "CN",
  "จีน": "CN",
  "myanmar": "MM",
  "burma": "MM",
  "เมียนมา": "MM",
  "พม่า": "MM",
  "philippines": "PH",
  "ฟิลิปปินส์": "PH",
  "vietnam": "VN",
  "viet nam": "VN",
  "เวียดนาม": "VN",
  "malaysia": "MY",
  "มาเลเซีย": "MY",
  "indonesia": "ID",
  "อินโดนีเซีย": "ID",
  "singapore": "SG",
  "สิงคโปร์": "SG",
  "cambodia": "KH",
  "กัมพูชา": "KH",
  "united arab emirates": "AE",
  "uae": "AE",
  "สหรัฐอาหรับเอมิเรตส์": "AE",
  "saudi arabia": "SA",
  "ซาอุดีอาระเบีย": "SA",
  "iraq": "IQ",
  "อิรัก": "IQ",
  "bahrain": "BH",
  "บาห์เรน": "BH",
  "nigeria": "NG",
  "ไนจีเรีย": "NG",
  "cote d'ivoire": "CI",
  "ivory coast": "CI",
  "โกตดิวัวร์": "CI",
  "senegal": "SN",
  "เซเนกัล": "SN",
  "ghana": "GH",
  "กานา": "GH",
  "cameroon": "CM",
  "แคเมอรูน": "CM",
  "mali": "ML",
  "มาลี": "ML",
  "united kingdom": "GB",
  "uk": "GB",
  "สหราชอาณาจักร": "GB",
  "russia": "RU",
  "russian federation": "RU",
  "รัสเซีย": "RU",
  "ukraine": "UA",
  "ยูเครน": "UA",
  "india": "IN",
  "อินเดีย": "IN",
  "japan": "JP",
  "ญี่ปุ่น": "JP",
  "australia": "AU",
  "ออสเตรเลีย": "AU",
  "new zealand": "NZ",
  "นิวซีแลนด์": "NZ",
  "taiwan": "TW",
  "ไต้หวัน": "TW",
  "bangladesh": "BD",
  "บังกลาเทศ": "BD",
  "denmark": "DK",
  "เดนมาร์ก": "DK",
  "germany": "DE",
  "เยอรมนี": "DE",
  "france": "FR",
  "ฝรั่งเศส": "FR",
  "netherlands": "NL",
  "เนเธอร์แลนด์": "NL",
  "canada": "CA",
  "แคนาดา": "CA",
  "south africa": "ZA",
  "แอฟริกาใต้": "ZA",
  "pakistan": "PK",
  "ปากีสถาน": "PK",
  "sri lanka": "LK",
  "ศรีลังกา": "LK",
  "israel": "IL",
  "อิสราเอล": "IL",
  "kuwait": "KW",
  "คูเวต": "KW",
  "oman": "OM",
  "โอมาน": "OM",
  "qatar": "QA",
  "กาตาร์": "QA",
  "bhutan": "BT",
  "ภูฎาน": "BT",
  "ภูฏาน": "BT",
  "thailand": "TH",
  "ไทย": "TH",
};

const countryByLowerName = new Map<string, string>(
  COUNTRIES.map((c) => [c.name.toLowerCase(), c.code.toUpperCase()])
);
const countryByCode = new Map<string, string>(
  COUNTRIES.map((c) => [c.code.toUpperCase(), c.name])
);

try {
  const thDisplay = new Intl.DisplayNames(["th"], { type: "region" });
  for (const c of COUNTRIES) {
    const code = c.code.toUpperCase();
    const thName = thDisplay.of(code);
    if (thName) {
      const lowerTh = thName.toLowerCase().trim();
      if (!countryByLowerName.has(lowerTh)) {
        countryByLowerName.set(lowerTh, code);
      }
    }
  }
} catch {
  // Fallback safely if ICU Thai locale unavailable
}

export function normalizeCountryCode(raw?: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const upper = trimmed.toUpperCase();
  if (upper.length === 2 && countryByCode.has(upper)) {
    return upper;
  }
  const lower = trimmed.toLowerCase();
  if (COUNTRY_NAME_ALIASES[lower]) return COUNTRY_NAME_ALIASES[lower];
  if (countryByLowerName.has(lower)) return countryByLowerName.get(lower)!;

  for (const [alias, code] of Object.entries(COUNTRY_NAME_ALIASES)) {
    if (lower.includes(alias) && alias.length >= 4) return code;
  }
  return upper.length === 2 ? upper : null;
}

export function getCountryDisplayName(code: string, fallbackName?: string | null): string {
  const upper = code.trim().toUpperCase();
  return (
    COUNTRY_MARKET_CONFIGS[upper]?.name ||
    countryByCode.get(upper) ||
    fallbackName ||
    upper
  );
}

export function getCountryConfig(code: string): CountryMarketConfig {
  const upper = code.trim().toUpperCase();
  if (COUNTRY_MARKET_CONFIGS[upper]) return COUNTRY_MARKET_CONFIGS[upper];
  const name = getCountryDisplayName(upper);
  return {
    code: upper,
    name,
    currency: "USD",
    fxToThb: 34.5,
    gl: upper.toLowerCase(),
    hl: "en",
    majorCity: name,
    ftaDutyPct: 5,
    mfnDutyPct: 10,
    vatPct: 10,
    freight20ftThb: 85000,
    riskLevel: "MEDIUM",
    riskTags: ["Standard"],
    regSummary: "Verify local cosmetic notification & import duty with local distributor",
  };
}
