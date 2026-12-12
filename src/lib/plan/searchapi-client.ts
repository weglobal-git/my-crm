import "server-only";

import prisma from "@/lib/prisma";
import { getCountryConfig, getHsOption, type MarketPlatform } from "./constants";
import { extractPackSizeGramsOrMl } from "./pricing-waterfall";
import {
  getResolvedExportApiSecrets,
  incrementSearchApiUsage,
  type SearchProviderType,
} from "./config";
import { extractThaiBrandsFromText, normalizeBrandKey } from "./core/brand-normalizer";

export interface ScanMarketParams {
  countryCode: string;
  hsCode: string;
  platform: Exclude<MarketPlatform, "ALL">;
  mode?: "category" | "thai_footprint";
  query?: string;
  maxItems?: number;
}

export interface ScanMarketResult {
  provider: SearchProviderType;
  countryCode: string;
  hsCode: string;
  platform: string;
  query: string;
  insertedCount: number;
  filteredDropshippers: number;
  sellersDiscovered: number;
  creditsRemaining: number;
}

const SERPAPI_ENDPOINT = "https://serpapi.com/search.json";
const SEARCHAPI_ENDPOINT = "https://www.searchapi.io/api/v1/search";

/** Cross-border resellers/dropshippers that corrupt local shelf prices in ASEAN/MENA */
export const DROPSHIPPER_BLACKLIST =
  /(ubuy\.|desertcart\.|gosupps\.|fruugo\.|ebay\.|beautylish\.|iherb\.|fishpond\.|pinterest\.|facebook\.|instagram\.|tiktok\.com|reddit\.|quora\.|youtube\.|desertcart|ubuy|gosupps|fruugo)/i;

const NON_IMPORTER_MARKETPLACE_SELLER =
  /(shopee|lazada|watsons|guardian|amazon|noon|tokopedia|carrefour|hasaki|sociolla|pinterest|facebook|instagram|tiktok|youtube|aliexpress|ebay|ubuy|desertcart|gosupps|fruugo|qoo10|blibli|bukalapak|tiki|sendo|zalora)/i;

const CATEGORY_OR_JUNK_PATH_REGEX =
  /(\/list\/|\/tag\/|\/search\b|\/category\/|\/collections?\/|\/login|\/signin|\/pin\/|\/posts\/|\/groups\/|\/c\/|\/danh-muc\/|\/cam-nang\/|\/blog\/|\/article\/|\/news\/|\/top-\d+|\/review\/|\/cham-soc-co-the\/sua-tam\.html)/i;
const CATEGORY_OR_JUNK_TITLE_REGEX =
  /(^sign[- ]?in$|^https?:\/\/|^buy\s+.+\s+online\s+(with|at)\s+(best|a\s+better)\s+price|^shop\s+.+\s+online\b|^top\s+\d+\s+|^mua\s+.+\s+chính\s+hãng|^\s*sữa\/gel\s+tắm\s*\||\|\s*mua\s+online\s+tại\s+)/i;

export function isCategoryOrJunkListing(title: string | null | undefined, urlStr?: string | null): boolean {
  if (title && CATEGORY_OR_JUNK_TITLE_REGEX.test(title.trim())) return true;
  if (urlStr) {
    try {
      const parsed = new URL(urlStr);
      if (CATEGORY_OR_JUNK_PATH_REGEX.test(parsed.pathname)) return true;
    } catch {
      // ignore invalid URL
    }
  }
  return false;
}
const AMAZON_SALON_KIT_REGEX =
  /\b(straightening\s+(?:kit|treatment\s+kit)|brazilian\s+(?:complex\s+)?blowout|blowout\s+straightening|flat\s+iron|salon\s+kit|starter\s+kit)\b/i;

export function isDropshipperNoise(seller?: string | null, url?: string | null): boolean {
  return DROPSHIPPER_BLACKLIST.test(`${seller || ""} ${url || ""}`);
}

export function isAllowedLocalRetailUrl(
  urlStr: string | null | undefined,
  allowedDomains: string[] | undefined,
  title?: string | null
): boolean {
  if (!urlStr) return false;
  if (title && CATEGORY_OR_JUNK_TITLE_REGEX.test(title.trim())) return false;
  try {
    const parsed = new URL(urlStr);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
    if (CATEGORY_OR_JUNK_PATH_REGEX.test(parsed.pathname)) return false;
    if (!allowedDomains || allowedDomains.length === 0) {
      return !DROPSHIPPER_BLACKLIST.test(host);
    }
    return allowedDomains.some((dom) => {
      const clean = dom.toLowerCase().replace(/^www\./, "");
      return host === clean || host.endsWith(`.${clean}`);
    });
  } catch {
    return false;
  }
}

export function detectMultiPackCount(text: string): number {
  if (!text) return 1;
  // 1. Carton / multi-unit shorthand attached to size, e.g. "1000mlx12s", "500ml x 2 Pack", "350g x 3"
  const sizeXPack = /\d+\s*(?:ml|mL|g|gm|l|liter|litre)\s*[x×]\s*(2|3|4|5|6|8|10|12)s?\b/i.exec(text);
  if (sizeXPack) return parseInt(sizeXPack[1], 10) || 1;

  // 2. Multi-volume bundle lists like "(1liter-600ml-600ml)" or "500ml + 500ml + 500ml"
  // NOTE: Exclude "/" because "(354ml / 1L)" or "540/1000g" denotes size options, NOT a multi-pack!
  const multiVolMatch =
    /\b\d+\s*(?:liter|litre|l|ml)\s*(?:[-+&]\s*\d+\s*(?:liter|litre|l|ml))+/i.exec(text);
  if (multiVolMatch) {
    const count = (multiVolMatch[0].match(/\d+\s*(?:liter|litre|l|ml)/gi) || []).length;
    if (count >= 2 && count <= 12) return count;
  }

  const wordPack = /(?:set|bundle|pack|box|carton)\s+of\s+(2|3|4|5|6|8|10|12|two|three|four)/i.exec(text);
  if (wordPack) {
    const w = wordPack[1].toLowerCase();
    return w === "two" ? 2 : w === "three" ? 3 : w === "four" ? 4 : parseInt(w, 10) || 1;
  }
  const xPack = /\b(?:x|×)\s*(2|3|4|5|6|8|10|12)s?\b(?:\s*(?:pack|pcs|bottles?|jars?|pouches?|units?))?/i.exec(text);
  if (xPack) return parseInt(xPack[1], 10) || 1;
  const nPack = /\b(2|3|4|5|6|8|10|12)\s*(?:-|\s)?(?:pack|pcs|pieces|bottles)\b/i.exec(text);
  if (nPack) return parseInt(nPack[1], 10) || 1;
  if (/buy\s*1\s*(?:take|get)\s*1/i.test(text)) return 2;
  return 1;
}

/**
 * Prevents cross-HS contamination (e.g. 130g Bennett bar soaps leaking into HS 340130 Liquid Shower Cream)
 * and filters out travel-size minis (<=150ml/100g) from distorting full-size 500g-700g retail price medians.
 */
export function isWrongCategoryOrMiniForHs(title: string, hsCode: string, productUrl?: string | null): boolean {
  if (!title || !hsCode || hsCode === "ALL") return false;
  const combined = `${title} ${productUrl || ""}`;
  const s = combined.toLowerCase();
  if (hsCode === "340130") {
    // Reject solid bar soaps (HS 340111) & body/shower/cream/salt scrubs (HS 330730) from liquid shower cream
    const isExplicitLiquid = /\b(shower|body\s+wash|body\s+soap|liquid\s+soap|bath\s+cream|bath\s+gel|sữa\s*tắm|gel\s+mandian)\b/i.test(s);
    const isBarSoap = /\b(bennett|madame\s+heng|bar\s+soap|sabun\s+buku|orange\s+soap|papaya\s+soap|herbal\s+soap|whitening\s+soap)\b/i.test(s);
    if (isBarSoap && !isExplicitLiquid) return true;
    if (/\bsoap\b/i.test(s) && !isExplicitLiquid) return true;
    if (/\b(?:cream\s+scrub|shower\s+scrub|salt\s+scrub|body\s+scrub)\b/i.test(s)) return true;
    if (/\bscrub\b/i.test(title.toLowerCase()) && !/\b(shower|body\s+wash|sữa\s*tắm)\b/i.test(title.toLowerCase())) return true;
    const size = extractPackSizeGramsOrMl(combined);
    if (size !== null && size <= 150) return true;
  }
  if (hsCode === "330730") {
    const size = extractPackSizeGramsOrMl(combined);
    if (size !== null && size <= 120) return true;
  }
  return false;
}

export function isAmazonSponsoredOrSalonKit(item: {
  title?: string;
  link?: string | null;
  sponsored?: unknown;
}): boolean {
  if (item.sponsored === true) return true;
  if (item.link && /\/sspa\/click/i.test(item.link)) return true;
  if (item.title && AMAZON_SALON_KIT_REGEX.test(item.title)) return true;
  return false;
}

/**
 * Cleanly resolves `(brand, normalizedBrand)` for `ExportMarketListing` inserts.
 * - Prefers curated Thai cosmetic brand extraction (`extractThaiBrandsFromText`) on rawBrand, title,
 *   and carousel-stripped snippet.
 * - Falls back to stopword-filtered `normalizeBrandKey(rawBrand)` ONLY when an explicit product
 *   brand was provided (callers MUST NOT pass `seller` or ad `pageName` as `rawBrand`).
 */
export function resolveListingBrandAndNormalized(args: {
  rawBrand?: string | null;
  title?: string | null;
  snippet?: string | null;
}): { brand: string | null; normalizedBrand: string | null } {
  const cleanBrand = args.rawBrand?.trim() ? args.rawBrand.trim() : null;

  const thaiFromBrand = cleanBrand ? extractThaiBrandsFromText(cleanBrand) : [];
  if (thaiFromBrand.length > 0) {
    return { brand: cleanBrand, normalizedBrand: thaiFromBrand[0] };
  }

  const thaiFromTitle = args.title ? extractThaiBrandsFromText(args.title) : [];
  if (thaiFromTitle.length > 0) {
    return { brand: cleanBrand, normalizedBrand: thaiFromTitle[0] };
  }

  const cleanSnippet = args.snippet ? stripMarketplaceCarouselNoise(args.snippet) : "";
  const thaiFromSnippet = cleanSnippet ? extractThaiBrandsFromText(cleanSnippet) : [];
  if (thaiFromSnippet.length > 0) {
    return { brand: cleanBrand, normalizedBrand: thaiFromSnippet[0] };
  }

  const normalized = cleanBrand ? normalizeBrandKey(cleanBrand) : null;
  return { brand: cleanBrand, normalizedBrand: normalized };
}

function normalizeCompanyKey(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9\u0e00-\u0e7f]+/g, " ").trim().slice(0, 120);
}

function parseNumber(val: unknown): number | null {
  if (typeof val === "number" && Number.isFinite(val)) return val;
  if (typeof val === "string") {
    const cleaned = val.replace(/[^0-9.]/g, "");
    const n = parseFloat(cleaned);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function parseSoldCount(val: unknown): number | null {
  if (typeof val === "number" && Number.isFinite(val)) return Math.round(val);
  if (typeof val !== "string") return null;
  const s = val.toLowerCase().trim();
  const kMatch = /([\d.]+)\s*k/.exec(s);
  if (kMatch) return Math.round(parseFloat(kMatch[1]) * 1000);
  const n = parseInt(s.replace(/[^0-9]/g, ""), 10);
  return Number.isFinite(n) ? n : null;
}

/**
 * Detects & strips Shopee/marketplace truncated "Related Products" carousel noise from Google snippets:
 * e.g. "... Dettol 500MLRM13.39 · 4.BIOSHIELD", "... 9.(1 Day Ship) Satin OriginalRM57.13",
 * "JOJI MILKY SPA SALT SCRUB+SABUN GLUTARM13.50 · 4.Epsom Salt", "Perfect Beauty 350g₱59 · 3.A Bonne".
 */
export function stripMarketplaceCarouselNoise(text: string): string {
  if (!text) return "";
  return text
    .replace(/\bRelated\s+Products\b[\s\S]*$/i, "")
    // Cut off numbered carousel segments like "· 4.BIOSHIELD", "... 7.Laffair", "... 9.(1 Day Ship)"
    .replace(/(?:·|\.\.\.)\s*\d{1,2}\.(?!\d)[\s\S]*$/g, "")
    // Remove Shopee card prices glued directly onto the preceding word/unit/paren (zero whitespace before currency!)
    .replace(/[A-Za-z0-9)](?:RM|MYR|₱|PHP|Php|Rp\.?|S\$)\s*[\d,]+(?:\.\d{1,2})?/g, " ")
    .trim();
}

/** Returns true if a Shopee snippet's price came purely from a glued/numbered Related-Products carousel item */
export function hasShopeeCarouselPriceLeak(snippet: string | null | undefined, url?: string | null): boolean {
  if (!snippet) return false;
  const isShopee = Boolean(url && /shopee\./i.test(url));
  if (!isShopee) return false;
  return (
    /[A-Za-z0-9)](?:RM|MYR|₱|PHP|Php)\s*[\d,]+(?:\.\d{1,2})?/.test(snippet) ||
    /(?:·|\.\.\.)\s*\d{1,2}\.(?!\d)/.test(snippet)
  );
}

/**
 * Extracts a realistic local retail unit price from titles/snippets across ASEAN & MENA currencies.
 * Automatically divides obvious multi-pack bundles ("Set of 3", "Bundle of 2", "x3") into per-unit price.
 */
export function extractLocalPriceFromText(
  text: string,
  currency: string
): { rawPrice: number; unitPrice: number; bundleCount: number } | null {
  if (!text) return null;
  // Strip Shopee/Lazada Related-Products carousel snippets & glued neighbor prices before matching!
  const cleanText = stripMarketplaceCarouselNoise(text);
  if (!cleanText) return null;
  const cur = currency.toUpperCase();

  let match: RegExpExecArray | null = null;
  let parsed: number | null = null;

  if (cur === "PHP") {
    match = /(?:^|[\s([:])(?:₱|PHP\s*|Php\s*)([\d,]+(?:\.\d{1,2})?)/i.exec(cleanText);
    if (match) parsed = parseFloat(match[1].replace(/,/g, ""));
  } else if (cur === "MYR") {
    match = /(?:^|[\s([:])(?:RM\s*|MYR\s*)([\d,]+(?:\.\d{1,2})?)/i.exec(cleanText);
    if (match) parsed = parseFloat(match[1].replace(/,/g, ""));
  } else if (cur === "VND") {
    // Handles 85.000₫, 145,000 VND, 120.000đ
    match = /([\d.,]{4,10})\s*(?:₫|đ|VND)/i.exec(cleanText) || /(?:^|\s)(?:VND)\s*([\d.,]{4,10})/i.exec(cleanText);
    if (match) parsed = parseFloat(match[1].replace(/[.,]/g, ""));
  } else if (cur === "IDR") {
    match = /(?:^|[\s([:])(?:Rp\.?\s*|IDR\s*)([\d.,]{4,10})/i.exec(cleanText);
    if (match) parsed = parseFloat(match[1].replace(/[.,]/g, ""));
  } else if (cur === "SGD") {
    match = /(?:^|[\s([:])(?:S\$\s*|SGD\s*)([\d,]+(?:\.\d{1,2})?)/i.exec(cleanText);
    if (match) parsed = parseFloat(match[1].replace(/,/g, ""));
  } else if (cur === "AED") {
    match = /(?:^|[\s([:])(?:AED\s*|DHS\s*)([\d,]+(?:\.\d{1,2})?)/i.exec(cleanText) || /([\d,]+(?:\.\d{1,2})?)\s*AED/i.exec(cleanText);
    if (match) parsed = parseFloat(match[1].replace(/,/g, ""));
  } else if (cur === "SAR") {
    match = /(?:^|[\s([:])(?:SAR\s*|SR\s*)([\d,]+(?:\.\d{1,2})?)/i.exec(cleanText) || /([\d,]+(?:\.\d{1,2})?)\s*(?:SAR|ريال)/i.exec(cleanText);
    if (match) parsed = parseFloat(match[1].replace(/,/g, ""));
  } else {
    match = /(?:^|[\s([:])(?:\$|USD\s*|£|€)([\d,]+(?:\.\d{1,2})?)/i.exec(cleanText);
    if (match) parsed = parseFloat(match[1].replace(/,/g, ""));
  }

  if (!parsed || !Number.isFinite(parsed) || parsed <= 0) return null;

  // Detect bundle count so multi-packs don't inflate single-unit Reverse Ex-Work calculations
  const bundleCount = detectMultiPackCount(cleanText);

  return {
    rawPrice: parsed,
    unitPrice: Math.round((parsed / bundleCount) * 100) / 100,
    bundleCount,
  };
}

function extractDomainStoreName(urlStr: string): string | null {
  try {
    const host = new URL(urlStr).hostname.replace(/^www\./, "");
    if (host.includes("watsons")) return "Watsons";
    if (host.includes("guardian")) return "Guardian";
    if (host.includes("shopee")) return "Shopee";
    if (host.includes("lazada")) return "Lazada";
    if (host.includes("hasaki")) return "Hasaki";
    if (host.includes("sociolla")) return "Sociolla";
    if (host.includes("tokopedia")) return "Tokopedia";
    if (host.includes("nahdi")) return "Nahdi Pharmacy";
    if (host.includes("noon")) return "Noon";
    if (host.includes("carrefour")) return "Carrefour";
    if (host.includes("lifepharmacy")) return "Life Pharmacy";
    return host.split(".")[0] || null;
  } catch {
    return null;
  }
}

export function buildMarketSearchRequestUrl(args: {
  provider: SearchProviderType;
  apiKey: string;
  countryCode: string;
  platform: Exclude<MarketPlatform, "ALL">;
  query: string;
  sortBestSellers?: boolean;
}): URL {
  const countryCode = args.countryCode.trim().toUpperCase();
  const countryCfg = getCountryConfig(countryCode);
  const endpoint = args.provider === "serpapi" ? SERPAPI_ENDPOINT : SEARCHAPI_ENDPOINT;
  const url = new URL(endpoint);
  url.searchParams.set("api_key", args.apiKey);

  if (args.provider === "serpapi") {
    if (args.platform === "local_retail") {
      // Keep max 3 site: clauses so Google never drops domain filtering on longer queries
      const domains = (
        countryCfg.localRetailDomains?.length
          ? countryCfg.localRetailDomains
          : countryCfg.lazadaDomain
            ? [countryCfg.lazadaDomain]
            : []
      ).slice(0, 3);
      url.searchParams.set("engine", "google");
      const sitePrefix = domains.length > 0 ? `(${domains.map((d) => `site:${d}`).join(" OR ")}) ` : "";
      url.searchParams.set("q", `${sitePrefix}${args.query}`);
      url.searchParams.set("gl", countryCfg.gl);
      url.searchParams.set("hl", countryCfg.hl);
      url.searchParams.set("num", "15");
    } else if (args.platform === "lazada") {
      if (!countryCfg.lazadaDomain) {
        throw new Error(`Lazada is not available in ${countryCfg.name}. Use Local Retail or Amazon instead.`);
      }
      url.searchParams.set("engine", "google");
      url.searchParams.set("q", `site:${countryCfg.lazadaDomain} ${args.query}`);
      url.searchParams.set("gl", countryCfg.gl);
      url.searchParams.set("hl", countryCfg.hl);
      url.searchParams.set("num", "15");
    } else if (args.platform === "amazon") {
      if (!countryCfg.amazonDomain) {
        throw new Error(`Amazon storefront is not configured for ${countryCfg.name}. Use Local Retail instead.`);
      }
      url.searchParams.set("engine", "amazon");
      url.searchParams.set("k", args.query);
      url.searchParams.set("amazon_domain", countryCfg.amazonDomain);
      if (args.sortBestSellers) {
        url.searchParams.set("s", "exact-aware-popularity-rank");
      }
    } else if (args.platform === "google_shopping") {
      url.searchParams.set("engine", "google_shopping");
      url.searchParams.set("q", args.query);
      url.searchParams.set("gl", countryCfg.gl);
      url.searchParams.set("hl", countryCfg.hl);
    } else if (args.platform === "meta_ads") {
      url.searchParams.set("engine", "meta_ad_library");
      url.searchParams.set("q", args.query);
      url.searchParams.set("country", countryCode);
    } else if (args.platform === "tiktok_ads") {
      url.searchParams.set("engine", "tiktok_shop");
      url.searchParams.set("q", args.query);
      url.searchParams.set("sort", "best_seller");
    } else if (args.platform === "google_trends") {
      url.searchParams.set("engine", "google_trends");
      url.searchParams.set("q", args.query);
      url.searchParams.set("geo", countryCode);
      url.searchParams.set("data_type", "RELATED_QUERIES");
    }
    return url;
  }

  // SearchAPI.io native engines
  if (args.platform === "local_retail") {
    const domains = (countryCfg.localRetailDomains || []).slice(0, 3);
    url.searchParams.set("engine", "google");
    const sitePrefix = domains.length > 0 ? `(${domains.map((d) => `site:${d}`).join(" OR ")}) ` : "";
    url.searchParams.set("q", `${sitePrefix}${args.query}`);
    url.searchParams.set("gl", countryCfg.gl);
    url.searchParams.set("hl", countryCfg.hl);
  } else if (args.platform === "lazada") {
    if (!countryCfg.lazadaDomain) {
      throw new Error(`Lazada is not available in ${countryCfg.name}. Use Local Retail or Amazon instead.`);
    }
    url.searchParams.set("engine", "lazada_search");
    url.searchParams.set("q", args.query);
    url.searchParams.set("lazada_domain", countryCfg.lazadaDomain);
    if (args.sortBestSellers) {
      url.searchParams.set("sort", "popularity");
    }
  } else if (args.platform === "amazon") {
    if (!countryCfg.amazonDomain) {
      throw new Error(`Amazon storefront is not configured for ${countryCfg.name}. Use Lazada or Local Retail.`);
    }
    url.searchParams.set("engine", "amazon_search");
    url.searchParams.set("q", args.query);
    url.searchParams.set("amazon_domain", countryCfg.amazonDomain);
    if (args.sortBestSellers) {
      url.searchParams.set("sort_by", "best_sellers");
    }
    if (countryCfg.amazonDeliveryCity) {
      url.searchParams.set("delivery_city", countryCfg.amazonDeliveryCity);
    }
  } else if (args.platform === "google_shopping") {
    url.searchParams.set("engine", "google_shopping");
    url.searchParams.set("q", args.query);
    url.searchParams.set("gl", countryCfg.gl);
    url.searchParams.set("hl", countryCfg.hl);
  } else if (args.platform === "meta_ads") {
    url.searchParams.set("engine", "meta_ad_library");
    url.searchParams.set("q", args.query);
    url.searchParams.set("country", countryCode);
  } else if (args.platform === "tiktok_ads") {
    url.searchParams.set("engine", "tiktok_ads_library");
    url.searchParams.set("q", args.query);
    url.searchParams.set("country", countryCode);
  } else if (args.platform === "google_trends") {
    url.searchParams.set("engine", "google_trends");
    url.searchParams.set("q", args.query);
    url.searchParams.set("geo", countryCode);
    url.searchParams.set("data_type", "RELATED_QUERIES");
  }

  return url;
}

const ASEAN_LOCAL_PRIORITY = new Set(["PH", "MY", "VN", "ID", "SG"]);

export async function runSearchApiMarketScan(params: ScanMarketParams): Promise<ScanMarketResult> {
  const secrets = await getResolvedExportApiSecrets();
  const providerLabel = secrets.searchProvider === "serpapi" ? "SerpApi" : "SearchAPI.io";
  const envVarName = secrets.searchProvider === "serpapi" ? "SERPAPI_API_KEY" : "SEARCHAPI_API_KEY";

  if (!secrets.searchApiKey) {
    throw new Error(`${providerLabel} key is not configured. Set ${envVarName} in .env.`);
  }
  if (secrets.searchApiUsedCount >= secrets.searchApiMonthlyBudget) {
    throw new Error(
      `${providerLabel} monthly credit cap reached (${secrets.searchApiUsedCount}/${secrets.searchApiMonthlyBudget}). Increase EXPORT_SEARCH_MONTHLY_BUDGET in .env.`
    );
  }

  const countryCode = params.countryCode.trim().toUpperCase();
  const countryCfg = getCountryConfig(countryCode);
  const hsOpt = getHsOption(params.hsCode);

  // Auto-upgrade ASEAN google_shopping to local_retail (Watsons/Lazada/Shopee/Guardian/Hasaki) to prevent US dropshipper pollution
  const resolvedPlatform: Exclude<MarketPlatform, "ALL"> =
    params.platform === "google_shopping" && ASEAN_LOCAL_PRIORITY.has(countryCode)
      ? "local_retail"
      : params.platform;

  let defaultQuery = params.mode === "thai_footprint" ? hsOpt.thaiFootprintQuery : hsOpt.defaultQueryEn;
  if (resolvedPlatform === "amazon" && params.mode === "thai_footprint") {
    // Amazon search does not handle nested Boolean OR well; use clean Thai brand keywords
    defaultQuery = hsOpt.code.startsWith("3305")
      ? "thai keratin hair treatment carebeau lolane"
      : hsOpt.code === "330730"
        ? "thai spa milk salt scrub a bonne yoko"
        : `thai ${hsOpt.defaultQueryEn}`;
  } else if (resolvedPlatform === "local_retail" && params.mode === "thai_footprint") {
    defaultQuery = hsOpt.code === "330730"
      ? `("a bonne" OR "yoko" OR "carebeau") ("spa salt" OR "milk salt" OR "salt scrub")`
      : hsOpt.code === "340130"
        ? `("carebeau" OR "beauty buffet" OR "a bonne" OR "mistine") ("shower cream" OR "body wash" OR "shower gel")`
        : hsOpt.code === "340111"
          ? `("bennett" OR "madame heng" OR "beauty buffet") ("soap" OR "facial foam")`
          : hsOpt.code.startsWith("3305")
            ? `("lolane" OR "carebeau" OR "khaokho") ("hair treatment" OR "keratin" OR "shampoo")`
            : `("mistine" OR "cathy doll" OR "carebeau" OR "snail white") ${hsOpt.defaultQueryEn}`;
  } else if (resolvedPlatform === "local_retail") {
    // Concise local retail queries that reliably index product pages with local prices
    if (hsOpt.code === "330730") {
      defaultQuery = `"salt scrub" OR "milk salt" OR "spa salt"`;
    } else if (hsOpt.code === "340130" && countryCode === "VN") {
      defaultQuery = `"sữa tắm" ("goat milk" OR "sữa dê" OR "dưỡng ẩm")`;
    } else if (hsOpt.code === "340130") {
      defaultQuery = `"goat milk" ("shower cream" OR "body wash")`;
    }
  }

  const query = (params.query || defaultQuery).trim();
  const maxItems = Math.min(params.maxItems ?? 20, 30);
  const effectivePlatform: string = resolvedPlatform;

  const url = buildMarketSearchRequestUrl({
    provider: secrets.searchProvider,
    apiKey: secrets.searchApiKey,
    countryCode,
    platform: resolvedPlatform,
    query,
    sortBestSellers: params.mode !== "thai_footprint",
  });

  let json: Record<string, unknown> | null = null;
  let lastFetchErr: unknown = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 32_000);
    try {
      const res = await fetch(url.toString(), { signal: controller.signal, cache: "no-store" });
      if (!res.ok) {
        const txt = await res.text().catch(() => "");
        if (res.status >= 500 && attempt === 0) {
          lastFetchErr = new Error(`${providerLabel} HTTP ${res.status}: ${txt.slice(0, 180)}`);
          continue;
        }
        throw new Error(`${providerLabel} HTTP ${res.status}: ${txt.slice(0, 180)}`);
      }
      const parsed = (await res.json()) as Record<string, unknown>;
      if (typeof parsed.error === "string" && parsed.error.trim()) {
        throw new Error(`${providerLabel}: ${parsed.error.slice(0, 180)}`);
      }
      json = parsed;
      break;
    } catch (err) {
      lastFetchErr = err;
      const isAbort = err instanceof Error && (err.name === "AbortError" || /aborted/i.test(err.message));
      if (isAbort && attempt === 0) continue;
      throw err;
    } finally {
      clearTimeout(timeout);
    }
  }
  if (!json) {
    throw lastFetchErr instanceof Error ? lastFetchErr : new Error(`${providerLabel} request failed`);
  }

  await incrementSearchApiUsage(1);

  type ListingCreate = {
    countryCode: string;
    hsCode: string;
    platform: string;
    query: string;
    title: string;
    brand: string | null;
    normalizedBrand: string | null;
    seller: string | null;
    priceLocal: number | null;
    currency: string | null;
    priceThb: number | null;
    itemsSold: number | null;
    rating: number | null;
    reviews: number | null;
    thumbnailUrl: string | null;
    productUrl: string | null;
    adActiveDays: number | null;
    snippet: string | null;
  };

  const rows: ListingCreate[] = [];
  let filteredDropshippers = 0;
  const discoveredSellers = new Map<string, { seller: string; products: string[] }>();

  const registerSeller = (sellerName: string | null, title: string, urlStr?: string | null) => {
    if (!sellerName) return;
    if (isDropshipperNoise(sellerName, urlStr)) return;
    const clean = sellerName.trim();
    // Never auto-promote marketplace platforms, retail chains, or social media handles as B2B importers
    if (clean.length < 3 || NON_IMPORTER_MARKETPLACE_SELLER.test(clean) || clean.includes("·")) {
      return;
    }
    const key = normalizeCompanyKey(clean);
    if (!key) return;
    const existing = discoveredSellers.get(key);
    if (!existing) {
      discoveredSellers.set(key, { seller: clean, products: [title.slice(0, 80)] });
    } else if (existing.products.length < 5) {
      existing.products.push(title.slice(0, 80));
    }
  };

  if (resolvedPlatform === "local_retail" || resolvedPlatform === "lazada") {
    const items = (Array.isArray(json.organic_results) ? json.organic_results : []) as Record<string, unknown>[];
    const allowedDomains =
      resolvedPlatform === "lazada" && countryCfg.lazadaDomain
        ? [countryCfg.lazadaDomain]
        : countryCfg.localRetailDomains;

    for (const item of items.slice(0, maxItems)) {
      const title = String(item.title || "").trim();
      const link = item.link ? String(item.link) : null;
      if (!title || !link) continue;
      if (isDropshipperNoise(String(item.source || item.seller || ""), link)) {
        filteredDropshippers++;
        continue;
      }
      // Strictly enforce destination-country local retail hostname & reject /list/, /tag/, Pinterest, FB, wrong-country Shopee!
      if (!isAllowedLocalRetailUrl(link, allowedDomains, title)) {
        filteredDropshippers++;
        continue;
      }
      // Reject cross-HS products (e.g. Bennett bar soap / body scrub in 340130 Shower Cream) & travel minis
      if (isWrongCategoryOrMiniForHs(title, params.hsCode, link)) {
        filteredDropshippers++;
        continue;
      }

      const snippetText = item.snippet ? String(item.snippet) : "";
      const richTop = ((item.rich_snippet as Record<string, unknown> | undefined)?.top || {}) as Record<string, unknown>;
      const detected = (richTop.detected_extensions || {}) as Record<string, unknown>;

      // Priority 1: explicit structured Offer schema price (rich_snippet / extracted_price) — immune to Shopee Related-Products carousels!
      // Priority 2: clean carousel-stripped snippet/title regex (skipped if Shopee snippet is carousel soup)
      const rawDetectedPrice = parseNumber(item.extracted_price ?? item.price ?? detected.price);
      const regexPrice = hasShopeeCarouselPriceLeak(snippetText, link)
        ? null
        : extractLocalPriceFromText(`${title} ${snippetText}`, countryCfg.currency);
      let priceLocal: number | null = null;
      let bundleNote = "";
      if (rawDetectedPrice && rawDetectedPrice > 0) {
        const cleanBundleText = stripMarketplaceCarouselNoise(`${title} ${snippetText}`);
        const bundleCount = detectMultiPackCount(cleanBundleText);
        priceLocal = Math.round((rawDetectedPrice / bundleCount) * 100) / 100;
        if (bundleCount > 1) bundleNote = ` (÷${bundleCount} pack)`;
      } else if (regexPrice) {
        priceLocal = regexPrice.unitPrice;
        if (regexPrice.bundleCount > 1) bundleNote = ` (÷${regexPrice.bundleCount} pack)`;
      }

      const soldFromSnippet = /([\d.,]+\s*k?)\s*sold/i.exec(snippetText)?.[1];
      const ratingFromSnippet = /\b([345]\.\d)\b/.exec(snippetText)?.[1];
      const storeFromUrl = extractDomainStoreName(link);
      const seller = storeFromUrl || (item.source ? String(item.source).trim() : null);

      const priceThb =
        priceLocal !== null ? Math.round(priceLocal * countryCfg.fxToThb * 100) / 100 : null;
      const { brand, normalizedBrand } = resolveListingBrandAndNormalized({
        rawBrand: item.brand ? String(item.brand) : null,
        title,
        snippet: snippetText,
      });

      rows.push({
        countryCode,
        hsCode: params.hsCode,
        platform: effectivePlatform,
        query,
        title: `${title}${bundleNote}`.slice(0, 180),
        brand,
        normalizedBrand,
        seller,
        priceLocal,
        currency: countryCfg.currency,
        priceThb,
        itemsSold: parseSoldCount(item.extracted_items_sold ?? item.items_sold ?? soldFromSnippet),
        rating: parseNumber(item.rating ?? detected.rating ?? ratingFromSnippet),
        reviews: parseSoldCount(item.reviews ?? detected.reviews),
        thumbnailUrl: item.thumbnail ? String(item.thumbnail) : null,
        productUrl: link,
        adActiveDays: null,
        snippet: snippetText ? snippetText.slice(0, 180) : null,
      });
    }
  } else if (resolvedPlatform === "amazon") {
    const items = (Array.isArray(json.organic_results) ? json.organic_results : []) as Record<string, unknown>[];
    const seenAsins = new Set<string>();
    for (const item of items.slice(0, maxItems + 8)) {
      if (rows.length >= maxItems) break;
      const title = String(item.title || "").trim();
      const link = item.link ? String(item.link) : null;
      if (!title) continue;
      if (isDropshipperNoise(String(item.seller || ""), link)) {
        filteredDropshippers++;
        continue;
      }
      if (isAmazonSponsoredOrSalonKit({ title, link, sponsored: item.sponsored })) {
        filteredDropshippers++;
        continue;
      }
      const asin =
        (typeof item.asin === "string" && item.asin) ||
        (link ? /\/dp\/([A-Z0-9]{10})/i.exec(link)?.[1] : null);
      if (asin) {
        if (seenAsins.has(asin)) continue;
        seenAsins.add(asin);
      }

      const priceObj = item.price as Record<string, unknown> | string | number | undefined;
      let priceLocal =
        typeof priceObj === "object" && priceObj !== null
          ? parseNumber(priceObj.extracted_value ?? priceObj.value ?? priceObj.raw)
          : parseNumber(item.extracted_price ?? priceObj);
      let bundleNote = "";
      if (priceLocal === null) {
        const rx = extractLocalPriceFromText(`${title} ${String(item.price || "")}`, countryCfg.currency);
        if (rx) {
          priceLocal = rx.unitPrice;
          if (rx.bundleCount > 1) bundleNote = ` (÷${rx.bundleCount} pack)`;
        }
      } else {
        const bundleCount = detectMultiPackCount(title);
        if (bundleCount > 1) {
          priceLocal = Math.round((priceLocal / bundleCount) * 100) / 100;
          bundleNote = ` (÷${bundleCount} pack)`;
        }
      }

      const { brand, normalizedBrand } = resolveListingBrandAndNormalized({
        rawBrand: item.brand ? String(item.brand) : null,
        title,
      });
      const seller = item.seller ? String(item.seller).trim() : brand;
      rows.push({
        countryCode,
        hsCode: params.hsCode,
        platform: effectivePlatform,
        query,
        title: `${title}${bundleNote}`.slice(0, 180),
        brand,
        normalizedBrand,
        seller,
        priceLocal,
        currency: countryCfg.currency,
        priceThb: priceLocal !== null ? Math.round(priceLocal * countryCfg.fxToThb * 100) / 100 : null,
        itemsSold: parseSoldCount(item.bought_last_month ?? item.sales_volume),
        rating: parseNumber(item.rating),
        reviews: parseSoldCount(item.reviews),
        thumbnailUrl: item.thumbnail ? String(item.thumbnail) : item.image ? String(item.image) : null,
        productUrl: link,
        adActiveDays: null,
        snippet: item.is_prime ? "Prime" : null,
      });
    }
  } else if (resolvedPlatform === "google_shopping") {
    const items = (Array.isArray(json.shopping_results) ? json.shopping_results : []) as Record<string, unknown>[];
    for (const item of items.slice(0, maxItems)) {
      const title = String(item.title || "").trim();
      const link = item.product_link ? String(item.product_link) : item.link ? String(item.link) : null;
      const sellerRaw = item.source ?? item.seller;
      const seller = sellerRaw ? String(sellerRaw).trim() : null;
      if (!title) continue;
      if (isDropshipperNoise(seller, link)) {
        filteredDropshippers++;
        continue;
      }
      const priceLocal = parseNumber(item.extracted_price ?? item.price);
      const { brand, normalizedBrand } = resolveListingBrandAndNormalized({
        rawBrand: item.brand ? String(item.brand) : null,
        title,
      });
      registerSeller(seller, title, link);
      rows.push({
        countryCode,
        hsCode: params.hsCode,
        platform: effectivePlatform,
        query,
        title,
        brand,
        normalizedBrand,
        seller,
        priceLocal,
        currency: countryCfg.currency,
        priceThb: priceLocal !== null ? Math.round(priceLocal * countryCfg.fxToThb * 100) / 100 : null,
        itemsSold: null,
        rating: parseNumber(item.rating),
        reviews: parseSoldCount(item.reviews),
        thumbnailUrl: item.thumbnail ? String(item.thumbnail) : null,
        productUrl: link,
        adActiveDays: null,
        snippet: item.delivery ? String(item.delivery) : null,
      });
    }
  } else if (resolvedPlatform === "tiktok_ads" && secrets.searchProvider === "serpapi") {
    const rawItems = (
      Array.isArray(json.shopping_results)
        ? json.shopping_results
        : Array.isArray(json.organic_results)
          ? json.organic_results
          : Array.isArray(json.results)
            ? json.results
            : []
    ) as Record<string, unknown>[];

    for (const item of rawItems.slice(0, maxItems)) {
      const title = String(item.title || item.name || "").trim();
      if (!title) continue;
      const priceLocal = parseNumber(item.extracted_price ?? item.price);
      const sellerRaw = item.seller ?? item.shop_name ?? item.source;
      const seller = sellerRaw ? String(sellerRaw).trim() : null;
      // Never copy TikTok shop/seller name into product brand
      const { brand, normalizedBrand } = resolveListingBrandAndNormalized({
        rawBrand: item.brand ? String(item.brand) : null,
        title,
      });
      registerSeller(seller, title);
      rows.push({
        countryCode,
        hsCode: params.hsCode,
        platform: effectivePlatform,
        query,
        title,
        brand,
        normalizedBrand,
        seller,
        priceLocal,
        currency: countryCfg.currency,
        priceThb: priceLocal !== null ? Math.round(priceLocal * countryCfg.fxToThb * 100) / 100 : null,
        itemsSold: parseSoldCount(item.sold ?? item.items_sold ?? item.sales),
        rating: parseNumber(item.rating),
        reviews: parseSoldCount(item.reviews),
        thumbnailUrl: item.thumbnail ? String(item.thumbnail) : item.image ? String(item.image) : null,
        productUrl: item.link ? String(item.link) : item.product_link ? String(item.product_link) : null,
        adActiveDays: null,
        snippet: "TikTok Shop",
      });
    }
  } else if (resolvedPlatform === "meta_ads" || resolvedPlatform === "tiktok_ads") {
    const items = (
      Array.isArray(json.ads)
        ? json.ads
        : Array.isArray(json.results)
          ? json.results
          : Array.isArray(json.search_results)
            ? json.search_results
            : []
    ) as Record<string, unknown>[];
    const nowMs = Date.now();
    for (const item of items.slice(0, maxItems)) {
      const snapshot = (item.snapshot || {}) as Record<string, unknown>;
      const pageName = String(item.page_name || item.advertiser_name || snapshot.page_name || "Advertiser").trim();
      const bodyObj = (snapshot.body || {}) as Record<string, unknown>;
      const title = String(snapshot.title || bodyObj.text || item.ad_title || pageName).trim().slice(0, 180);
      const startRaw = item.start_date || item.first_shown_date;
      let activeDays: number | null = null;
      if (typeof startRaw === "number") {
        activeDays = Math.max(1, Math.round((nowMs - startRaw * 1000) / 86_400_000));
      } else if (typeof startRaw === "string") {
        const dt = Date.parse(startRaw);
        if (!Number.isNaN(dt)) activeDays = Math.max(1, Math.round((nowMs - dt) / 86_400_000));
      }
      const adSnippet = bodyObj.text ? String(bodyObj.text).slice(0, 200) : null;
      // Never copy Meta/TikTok advertiser pageName into product brand
      const { brand, normalizedBrand } = resolveListingBrandAndNormalized({
        rawBrand: item.brand ? String(item.brand) : null,
        title,
        snippet: adSnippet,
      });
      registerSeller(pageName, title);
      rows.push({
        countryCode,
        hsCode: params.hsCode,
        platform: effectivePlatform,
        query,
        title,
        brand,
        normalizedBrand,
        seller: pageName,
        priceLocal: null,
        currency: countryCfg.currency,
        priceThb: null,
        itemsSold: null,
        rating: null,
        reviews: null,
        thumbnailUrl: snapshot.page_profile_picture_url ? String(snapshot.page_profile_picture_url) : null,
        productUrl: snapshot.link_url ? String(snapshot.link_url) : item.ad_url ? String(item.ad_url) : null,
        adActiveDays: activeDays,
        snippet: adSnippet,
      });
    }
  } else if (resolvedPlatform === "google_trends") {
    const rq = (json.related_queries || {}) as Record<string, unknown>;
    const rising = (Array.isArray(rq.rising) ? rq.rising : []) as Record<string, unknown>[];
    const top = (Array.isArray(rq.top) ? rq.top : []) as Record<string, unknown>[];
    const combined = [...rising.slice(0, 12), ...top.slice(0, 8)];
    for (const item of combined) {
      const term = String(item.query || "").trim();
      if (!term) continue;
      const val = parseNumber(item.extracted_value ?? item.value);
      const { normalizedBrand } = resolveListingBrandAndNormalized({ title: term });
      rows.push({
        countryCode,
        hsCode: params.hsCode,
        platform: effectivePlatform,
        query,
        title: term,
        brand: null,
        normalizedBrand,
        seller: null,
        priceLocal: null,
        currency: null,
        priceThb: null,
        itemsSold: val !== null ? Math.round(val) : null,
        rating: null,
        reviews: null,
        thumbnailUrl: null,
        productUrl: item.link ? String(item.link) : null,
        adActiveDays: null,
        snippet: item.value ? `Trend: ${String(item.value)}` : null,
      });
    }
  }

  if (rows.length > 0) {
    // Non-destructive merge: only replace rows from the SAME query, and skip URLs already stored under another query
    const existingOther = await prisma.exportMarketListing.findMany({
      where: {
        countryCode,
        hsCode: params.hsCode,
        platform: effectivePlatform,
        NOT: { query },
      },
      select: { productUrl: true },
    });
    const existingUrls = new Set(
      existingOther.map((e) => (e.productUrl || "").trim()).filter(Boolean)
    );
    const dedupedRows = rows.filter((r) => !r.productUrl || !existingUrls.has(r.productUrl.trim()));

    await prisma.$transaction([
      prisma.exportMarketListing.deleteMany({
        where: { countryCode, hsCode: params.hsCode, platform: effectivePlatform, query },
      }),
      ...(dedupedRows.length > 0 ? [prisma.exportMarketListing.createMany({ data: dedupedRows })] : []),
    ]);
  }

  let sellersDiscovered = 0;
  for (const [normKey, info] of Array.from(discoveredSellers.entries()).slice(0, 15)) {
    await prisma.exportImporterLead.upsert({
      where: {
        countryCode_normalizedName_source: {
          countryCode,
          normalizedName: normKey,
          source: "ECOM_SELLER",
        },
      },
      create: {
        countryCode,
        hsCode: params.hsCode === "ALL" ? "330590" : params.hsCode,
        companyName: info.seller,
        normalizedName: normKey,
        source: "ECOM_SELLER",
        brandsOrProductsJson: info.products,
        lastActiveDate: new Date().toISOString().slice(0, 10),
      },
      update: {
        hsCode: params.hsCode === "ALL" ? undefined : params.hsCode,
        brandsOrProductsJson: info.products,
        lastActiveDate: new Date().toISOString().slice(0, 10),
      },
    });
    sellersDiscovered++;
  }

  return {
    provider: secrets.searchProvider,
    countryCode,
    hsCode: params.hsCode,
    platform: effectivePlatform,
    query,
    insertedCount: rows.length,
    filteredDropshippers,
    sellersDiscovered,
    creditsRemaining: Math.max(0, secrets.searchApiMonthlyBudget - (secrets.searchApiUsedCount + 1)),
  };
}
