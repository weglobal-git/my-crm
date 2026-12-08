import "server-only";

import { parse } from "csv-parse/sync";
import prisma from "@/lib/prisma";
import { getCountryConfig, getHsOption, normalizeCountryCode } from "./constants";
import { getResolvedExportApiSecrets, incrementSearchApiUsage } from "./config";

export type ImporterSourceType =
  | "SG_HSA"
  | "MY_NPRA"
  | "UK_CH"
  | "FR_INSEE"
  | "NO_BRREG"
  | "FI_PRH"
  | "ID_BPOM"
  | "NG_NAFDAC"
  | "TH_MOC"
  | "GOOGLE_PLACES"
  | "ECOM_SELLER"
  | "SERP_DISTRIBUTOR"
  | "BL_API"
  | "BL_CSV";

export function classifyCosmeticHs6(text: string): string {
  const s = text.toLowerCase();
  if (/shampoo/.test(s)) return "330510";
  if (/hair|keratin|treatment|conditioner|dye|bleach|straighten|perm|scalp|tonic|color cream/.test(s)) {
    return "330590";
  }
  if (/shower|body wash|feminine|intimate|liquid soap|bath cream|bath gel/.test(s)) {
    return "340130";
  }
  if (/soap|facial foam|face wash|cleanser|cleansing foam/.test(s)) {
    return "340111";
  }
  if (/deodorant|antiperspirant|underarm|foot powder|roll[- ]?on/.test(s)) {
    return "330720";
  }
  if (/bath salt|spa salt|salt scrub|body scrub/.test(s)) {
    return "330730";
  }
  if (/toothpaste|tooth paste|oral|mouthwash/.test(s)) {
    return "330610";
  }
  if (/perfume|cologne|body mist|body spray|eau de/.test(s)) {
    return "330300";
  }
  return "330499";
}

function pickDominantHs(counts: Map<string, number>): string {
  let best = "330499";
  let max = -1;
  for (const [hs, c] of counts.entries()) {
    if (c > max) {
      max = c;
      best = hs;
    }
  }
  return best;
}

export function normalizeImporterName(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/\b(co\.?,?\s*ltd\.?|pte\.?\s*ltd\.?|sdn\.?\s*bhd\.?|inc\.?|llc|ltd\.?|corp\.?)\b/g, "")
    .replace(/[^a-z0-9\u0e00-\u0e7f]+/g, " ")
    .trim()
    .slice(0, 120);
}

/**
 * Deterministic blacklist removing MNC self-importers (shipping from their own Thai factories),
 * retail chains, hotels, freight forwarders, and non-cosmetic factories.
 */
const MNC_OR_NOISE_REGEX =
  /\b(unilever|procter\s*&?\s*gamble|p&g|colgate[- ]?palmolive|johnson\s*&?\s*johnson|lion\s+corp|beiersdorf|l'?oreal|kao\s+(singapore|malaysia|corp)|shiseido|kose\b|estee\s+lauder|coty\b|revlon|henkel|reckitt|kimberly[- ]?clark|louis\s+vuitton|lvmh\b|chanel\b|christian\s+dior|hermes\b|gucci\b|prada\b|amway|avon\b|oriflame|nu\s+skin|herbalife|mary\s+kay|dxn\b|milbon|hoyu\b|rohto|mandom|givaudan|symrise|karmarts|watson'?s?\s+personal|guardian\s+health|sephora|marina\s+bay\s+sands|banyan\s+tree|hotel|resort|umbrella\s+factory|airlines|duty\s+free|transportation|logistics|freight|forwarding|shipping\s+line|shopee|lazada|pinterest|facebook|instagram|tiktok|careerjet|jobstreet|shoppable|jobs\s+in|marketing\s+plan\s+on)\b/i;

/**
 * Excludes non-importer B2B noise that leaks from generic Maps queries:
 * OEM/ODM contract factories (competitors to SB Interlab), empty packaging makers,
 * raw cosmetic chemical suppliers, food/grocery wholesalers, garments & metal tools.
 */
const NON_IMPORTER_B2B_NOISE_REGEX =
  /\b(oem\b|odm\b|contract\s+manufactur|private\s+label\s+manufactur|manufacturing|manufacturer|factory|packaging|bottle\s+supplier|raw\s+material|chemicals?\b|hoachat|food\s+goods|foodstuff|grocery|groceries|garment|nail\s+clippers?|cuticle\s+nippers?|imcd\b|brenntag|basf\b|dow\s+chemical)\b/i;

/** Bare generic Google Maps placeholder pins with no real company/brand identity */
const GENERIC_PLACEHOLDER_PIN_REGEX =
  /^(?:salon\s+supplies\s+wholesale|provincial\s+distributor|cosmetics?\s+(?:store|shop|wholesale|supplier|distributor)|beauty\s+(?:supply|supplies|store|shop|wholesale))$/i;

export function isNonTargetMncOrNoise(companyName: string): boolean {
  if (!companyName || companyName.trim().length < 2) return true;
  const trimmed = companyName.trim();
  return (
    MNC_OR_NOISE_REGEX.test(trimmed) ||
    NON_IMPORTER_B2B_NOISE_REGEX.test(trimmed) ||
    GENERIC_PLACEHOLDER_PIN_REGEX.test(trimmed)
  );
}

/**
 * Extracts a normalized brand stem independent of website presence, Vietnamese/Arabic prefixes, or branch numbers.
 * Collapses e.g. "NANA BEAUTY - THIÊN ĐƯỜNG MỸ PHẨM", "MỸ PHẨM NANABEAUTY - CHI NHÁNH 2", and
 * "Mỹ Phẩm NANA Beauty & Cosmetics" into the exact same stem key ("nanabeauty").
 */
export function extractBrandStemKey(companyName: string): string {
  const latinPortion = companyName.replace(/[\u0600-\u06FF]+/g, " ").trim();
  const working = latinPortion.length >= 4 ? latinPortion : companyName;
  const stripped = working
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/\b(my\s+pham|thien\s+duong|chi\s+nhanh\s*\d*|cong\s+ty|tnhh|tmdv|cua\s+hang|nhap\s+khau|chinh\s+hang|showroom|branch|outlet|warehouse|philippines|malaysia|vietnam|dubai|riyadh|jeddah|saudi|arabia|sdn|bhd|pte|ltd|inc|corp|llc|co|company|cosmetics?|and)\b/g, " ")
    .replace(/[^a-z0-9]+/g, "")
    .trim();
  return stripped.length >= 5 ? `stem:${stripped.slice(0, 28)}` : `stem:${normalizeImporterName(working)}`;
}

/**
 * Extracts registrable root domain (strips www., ae., sa., shop., etc. -> "awarid.com", "cosderm.com.my").
 */
function extractRegistrableDomain(urlStr: string): string | null {
  try {
    const host = new URL(urlStr).hostname.toLowerCase().replace(/^www\./, "");
    if (!host || /(facebook|instagram|linkedin|google|wixsite|blogspot|wordpress|shopify|linktr|bit\.ly|shope\.ee)/i.test(host)) {
      return null;
    }
    const parts = host.split(".");
    if (parts.length >= 3) {
      const last2 = parts.slice(-2).join(".");
      // Keep 2-part ccTLD suffixes like .com.my, .com.ph, .com.vn, .com.sa, .co.uk
      if (/^(com|co|net|org)\.[a-z]{2}$/.test(last2)) {
        return parts.slice(-3).join(".");
      }
      return last2;
    }
    return host;
  } catch {
    return null;
  }
}

/**
 * Extracts a canonical root company/domain key for deduplicating multi-branch & bilingual chains
 * (e.g. "Nazih Cosmetics (Arouba Showroom)" vs "(Rawdah Showroom)" -> "dom:nazih.com";
 * "Al Awarid Cosmetics Trading" (ae.awarid.com) vs "عوارض للتجميل Awarid cosmetics" (awarid.com) -> "dom:awarid.com").
 */
export function extractRootCompanyKey(companyName: string, website?: string | null): string {
  if (website) {
    const regDom = extractRegistrableDomain(website);
    if (regDom) return `dom:${regDom}`;
  }
  // Strip Arabic script prefix if Latin brand exists alongside it, plus branch/showroom suffixes
  const latinPortion = companyName.replace(/[\u0600-\u06FF]+/g, " ").trim();
  const working = latinPortion.length >= 4 ? latinPortion : companyName;
  const base = working
    .replace(/\s*\([^)]*(?:branch|showroom|store|outlet|warehouse|office|riyadh|dubai|manila|hcm)[^)]*\)/gi, "")
    .replace(/\s*[-–—/]\s*(?:al\s+\w+\s+branch|branch|showroom|outlet|riyadh|dubai|warehouse|jeddah).*$/i, "")
    .replace(/^\s*al\s+/i, "")
    .trim();
  return `name:${normalizeImporterName(base || companyName)}`;
}

const COUNTRY_DIAL_PREFIX: Record<string, string> = {
  PH: "+63",
  MY: "+60",
  SG: "+65",
  VN: "+84",
  ID: "+62",
  AE: "+971",
  SA: "+966",
  TH: "+66",
  GB: "+44",
  FR: "+33",
  NO: "+47",
  FI: "+358",
  NG: "+234",
};

/**
 * Strictly verifies a Google Places address, phone dial code, and website subdomain belong to targetCountryCode.
 * Prevents cross-border leakage (e.g. Sharjah UAE "+971" / "ae.awarid.com" leaking into Saudi Arabia "SA").
 */
export function isLocationStrictlyInCountry(args: {
  targetCountryCode: string;
  address?: string | null;
  phone?: string | null;
  website?: string | null;
}): boolean {
  const code = args.targetCountryCode.trim().toUpperCase();
  const cfg = getCountryConfig(code);
  const addr = (args.address || "").toLowerCase();

  // 1. Check phone dial code if present: reject if it matches a DIFFERENT known country's prefix
  if (args.phone && args.phone.trim().startsWith("+")) {
    const compactPhone = args.phone.replace(/\s+/g, "");
    for (const [otherCode, prefix] of Object.entries(COUNTRY_DIAL_PREFIX)) {
      if (otherCode !== code && compactPhone.startsWith(prefix)) {
        return false;
      }
    }
  }

  // 2. Check website subdomain/ccTLD mismatch (e.g. ae.awarid.com in SA)
  if (args.website) {
    try {
      const host = new URL(args.website).hostname.toLowerCase();
      const subMatch = /^([a-z]{2})\./.exec(host);
      if (subMatch && subMatch[1] !== code.toLowerCase() && ["ae", "sa", "ph", "my", "vn", "sg", "id", "fr", "uk"].includes(subMatch[1])) {
        return false;
      }
    } catch {
      // ignore invalid URL
    }
  }

  // 3. Require formatted_address to match target country or major city
  if (!addr) return false;
  if (addr.includes(cfg.name.toLowerCase()) || addr.includes(cfg.majorCity.toLowerCase())) return true;
  if (code === "AE" && /\b(dubai|uae|abu dhabi|sharjah|ajman)\b/i.test(addr)) return true;
  if (code === "SA" && /\b(saudi|riyadh|jeddah|dammam|khobar|الرياض|جدة|السعودية)\b/i.test(addr)) return true;
  if (code === "VN" && /\b(vietnam|việt nam|hồ chí minh|ho chi minh|hà nội|hanoi|đà nẵng)\b/i.test(addr)) return true;
  if (code === "PH" && /\b(philippines|manila|makati|quezon city|caloocan|pasig|taguig|cebu)\b/i.test(addr)) return true;
  if (code === "MY" && /\b(malaysia|kuala lumpur|selangor|petaling jaya|johor|penang|puchong)\b/i.test(addr)) return true;
  return false;
}

const GENERIC_COMPANY_TOKENS = new Set([
  "sdn", "bhd", "pte", "ltd", "inc", "corp", "corporation", "llc", "co", "company",
  "trading", "enterprise", "enterprises", "international", "intl", "group", "holdings",
  "cosmetic", "cosmetics", "beauty", "skincare", "hair", "care", "personal", "health",
  "distribution", "distributor", "distributors", "supply", "supplies", "products",
  "marketing", "services", "solutions", "global", "asia", "pacific", "singapore",
  "malaysia", "philippines", "vietnam", "thailand", "dubai", "uae", "saudi", "arabia",
  "general", "import", "export", "wholesale", "wholesales", "store", "stores", "shop",
  "the", "and", "private", "limited", "pharma", "gallery",
]);

export function extractDistinctiveCompanyTokens(companyName: string): string[] {
  return companyName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .split(/\s+/)
    .filter((t) => t.length >= 4 && !GENERIC_COMPANY_TOKENS.has(t));
}

const BIDI_CONTROL_CHARS = /[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;
const NON_BUYER_ROLE_REGEX =
  /\b(warehouse\s+manager|human\s+resources|hr\s+director|hr\s+manager|recruiter|talent\s+acquisition|software\s+engineer|application\s+developer|senior\s+developer|product\s*&\s*data|data\s*&\s*ai|data\s+leader|administration|admin\s+manager|assistant\s+manager\s+admin|accountant|receptionist|cashier|driver|security\s+guard)\b/i;

export function stripLinkedInBoilerplate(text: string): string {
  return (text || "")
    .replace(BIDI_CONTROL_CHARS, "")
    // Strip multi-language LinkedIn mutual-connection / sidebar boilerplate!
    .replace(/xem\s+kết\s+nối\s+lẫn\s+nhau[\s\S]*$/i, "")
    .replace(/(?:có\s+thể\s+)?giới\s+thiệu\s+bạn\s+với\s+\d+\s+người[\s\S]*$/i, "")
    .replace(/maipapakilala\s+ka\s+ni[\s\S]*$/i, "")
    .replace(/tingnan\s+ang\s+inyong\s+mga[\s\S]*$/i, "")
    .replace(/introduce\s+you\s+to\s+\d+\s+people[\s\S]*$/i, "")
    .replace(/see\s+who\s+you\s+know\s+at[\s\S]*$/i, "")
    .replace(/view\s+mutual\s+connections[\s\S]*$/i, "")
    .replace(/(?:dapat|boleh)\s+memperkenalkan\s+anda[\s\S]*$/i, "")
    .replace(/lihat\s+kenalan\s+bersama[\s\S]*$/i, "")
    .replace(/يمكنه\s+تعريفك[\s\S]*$/i, "")
    .replace(/عرض\s+جهات\s+الاتصال\s+المشتركة[\s\S]*$/i, "")
    .replace(/สามารถแนะนำคุณให้รู้จัก[\s\S]*$/i, "")
    .trim();
}

export function isRelevantBuyerOrExecRole(title: string, snippet: string): boolean {
  const combined = `${title} ${snippet}`.replace(BIDI_CONTROL_CHARS, "");
  // Keep explicit commercial/procurement/executive titles even if snippet also mentions old dev roles
  if (
    /\b(commercial\s+director|category\s+manager|purchasing|procurement|import|buyer|supply\s+chain|business\s+development|managing\s+director|chief\s+operating|coo\b|ceo\b|founder|owner|general\s+manager|brand\s+manager|sales\s+director|export|distribution)\b/i.test(
      title
    )
  ) {
    return true;
  }
  return !NON_BUYER_ROLE_REGEX.test(combined);
}

export function parseCleanLinkedInContact(rawTitle: string, snippet: string, linkedinUrl: string): {
  name: string;
  title: string;
  snippet: string;
} {
  const cleanRawTitle = rawTitle.replace(BIDI_CONTROL_CHARS, "").replace(/\s*\|\s*LinkedIn.*$/i, "").trim();
  const cleanSnippet = stripLinkedInBoilerplate(snippet).slice(0, 140);
  const parts = cleanRawTitle.split(/\s+-\s+/);
  let name = (parts[0] || cleanRawTitle).trim();
  let title = (parts.slice(1).join(" - ") || "Decision Maker").trim();

  // Fix inverted LinkedIn titles like "CEO at Fakhruddin General Trading LLC - Dubai"
  if (/^(ceo|coo|cfo|cto|director|manager|head|founder|owner|vp)\s+(at|of)\s+/i.test(name)) {
    title = name;
    // Try extracting full name from start of snippet ("Mohammed Fakhruddin, alongside...") or LinkedIn URL slug
    const snippetNameMatch = /(?:·\s*|^)([A-Z][a-z]+(?:\s+[A-Z][a-z]+){1,2})\s*(?:,|·|-|\|)/m.exec(cleanSnippet);
    if (snippetNameMatch) {
      name = snippetNameMatch[1].trim();
    } else {
      const slug = /\/in\/([a-z0-9-]+)/i.exec(linkedinUrl)?.[1] || "";
      const humanSlug = slug
        .replace(/-[a-f0-9]{6,}$/i, "")
        .split("-")
        .filter(Boolean)
        .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
        .join(" ");
      name = humanSlug.length >= 3 ? humanSlug : "Executive Contact";
    }
  }

  // If LinkedIn title is just a bare location (e.g. "Zainab Fakhruddin - Dubai"), extract real role from snippet
  if (/^(dubai|abu\s+dhabi|riyadh|jeddah|manila|kuala\s+lumpur|ho\s+chi\s+minh|singapore|uae|vietnam|malaysia|philippines|saudi\s+arabia)$/i.test(title)) {
    const escapedName = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const afterName = cleanSnippet.replace(new RegExp(`^${escapedName}[.\\s·|-]+`, "i"), "").trim();
    if (afterName.length >= 6 && afterName.toLowerCase() !== cleanSnippet.toLowerCase()) {
      title = afterName.split(/\s*[·]\s*/)[0]?.trim() || title;
    }
  }

  return {
    name: name.slice(0, 70),
    title: title.slice(0, 110),
    snippet: cleanSnippet,
  };
}

/**
 * Strict LinkedIn X-Ray matcher: prevents fuzzy cross-company / cross-country / mutual-connection hallucinations.
 */
export function verifyLinkedInProfileMatch(args: {
  companyName: string;
  countryCode: string;
  linkedinUrl: string;
  title: string;
  snippet: string;
}): boolean {
  const url = args.linkedinUrl.toLowerCase();
  if (!url.includes("linkedin.com/in/")) return false;

  // Check country subdomain consistency (www.linkedin.com or matching ISO-2 subdomain)
  const subMatch = /^https?:\/\/([a-z]{2,3})\.linkedin\.com\//.exec(url);
  if (subMatch) {
    const sub = subMatch[1];
    const expected = args.countryCode.toLowerCase() === "gb" ? "uk" : args.countryCode.toLowerCase();
    if (sub !== "www" && sub !== expected) {
      return false;
    }
  }

  const cleanTitle = args.title.replace(BIDI_CONTROL_CHARS, "").trim();
  const cleanedSnippet = stripLinkedInBoilerplate(args.snippet);

  // Exclude non-buyer roles (HR Director, Warehouse Manager, Admin, Software Engineer, etc.)
  if (!isRelevantBuyerOrExecRole(cleanTitle, cleanedSnippet)) {
    return false;
  }

  // If the current LinkedIn headline explicitly names an employer ("... at <Employer>"),
  // reject profiles whose current employer is a DIFFERENT company (e.g. "at Akbar Ali ..." for "Fakhruddin General Trading")
  const headlineAtMatch = /\bat\s+([A-Za-z0-9&\s.'-]{3,60})/i.exec(cleanTitle);
  const tokens = extractDistinctiveCompanyTokens(args.companyName);
  if (headlineAtMatch && tokens.length > 0) {
    const currentEmp = headlineAtMatch[1].toLowerCase().trim();
    const matchesTargetInHeadline = tokens.some((tok) =>
      new RegExp(`\\b${tok.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(currentEmp)
    );
    if (!matchesTargetInHeadline) {
      return false;
    }
  }

  const haystack = `${cleanTitle} ${cleanedSnippet}`.toLowerCase();
  const cleanedFull = args.companyName
    .toLowerCase()
    .replace(/\b(sdn\.?\s*bhd\.?|pte\.?\s*ltd\.?|co\.?,?\s*ltd\.?|inc\.?|llc|corp\.?|private\s+limited|limited)\b/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

  if (cleanedFull.length >= 6 && haystack.includes(cleanedFull)) {
    return true;
  }

  if (tokens.length === 0) return false;

  // Require ALL distinctive tokens (up to first 2) to match as whole words in title or cleaned experience snippet
  const required = tokens.slice(0, 2);
  return required.every((tok) => new RegExp(`\\b${tok.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(haystack));
}

const THAI_COSMETIC_BRAND_REGEX =
  /\b(CAREBEAU|LOLANE|MISTINE|CATHY DOLL|SRICHAND|BIO WOMAN|DCASH|BEAUTY BUFFET|SNAIL\s*WHITE|CUTE PRESS|SMOOTH\s*E|ORIENTAL PRINCESS|BABY BRIGHT|CITRA|ABHAIBHUBEJHR|4U2|SIVANNA|ODBO|KHAOKHO|BROWIT|MILLE|NAMI|BENNETT|MADAME HENG|TWIN LOTUS|TEPTHAI|YOKO|A BONNE|TAOYEABLOK|KARMART)\b/i;

/**
 * 1. FREE Official Singapore HSA API (data.gov.sg) — Cosmetic Importers of Made-in-Thailand products
 */
export async function syncSingaporeHsaImporters(maxPages = 4): Promise<{ imported: number; totalThaiSkus: number }> {
  const companies = new Map<
    string,
    { companyName: string; skuCount: number; brands: Set<string>; hsCounts: Map<string, number>; latestDate: string }
  >();
  let totalThaiSkus = 0;

  for (let page = 0; page < maxPages; page++) {
    const url =
      "https://data.gov.sg/api/action/datastore_search?resource_id=d_1ef20e7df81a229f4b4085beefeac2f9&filters=" +
      encodeURIComponent(JSON.stringify({ CountryofManufacture: "THAILAND" })) +
      `&limit=500&offset=${page * 500}`;

    const res = await fetch(url, { cache: "no-store" });
    if (!res.ok) throw new Error(`Singapore HSA API HTTP ${res.status}`);
    const json = (await res.json()) as {
      result?: { total?: number; records?: Array<Record<string, string | null>> };
    };
    totalThaiSkus = json.result?.total || totalThaiSkus;
    const records = json.result?.records || [];
    if (records.length === 0) break;

    for (const r of records) {
      const company = (r.Company || "").trim();
      if (!company || isNonTargetMncOrNoise(company)) continue;
      const norm = normalizeImporterName(company);
      if (!norm) continue;
      const existing = companies.get(norm);
      const brandLabel = [r.Brandname, r.Product].filter(Boolean).join(" - ").slice(0, 70);
      const hs6 = classifyCosmeticHs6(brandLabel);
      const eff = (r.Effective || "").trim();
      if (!existing) {
        const hsCounts = new Map<string, number>([[hs6, 1]]);
        companies.set(norm, {
          companyName: company,
          skuCount: 1,
          brands: new Set(brandLabel ? [brandLabel] : []),
          hsCounts,
          latestDate: eff,
        });
      } else {
        existing.skuCount++;
        existing.hsCounts.set(hs6, (existing.hsCounts.get(hs6) || 0) + 1);
        if (brandLabel && existing.brands.size < 6) existing.brands.add(brandLabel);
        if (eff) existing.latestDate = eff;
      }
    }
    if (records.length < 500) break;
  }

  const topList = Array.from(companies.entries())
    .sort((a, b) => b[1].skuCount - a[1].skuCount)
    .slice(0, 60);

  const existingSg = await prisma.exportImporterLead.findMany({
    where: { countryCode: "SG", source: "SG_HSA" },
    select: { normalizedName: true, aiAnalysisJson: true },
  });
  const existingSgAi = new Map<string, Record<string, unknown>>(
    existingSg.map((r) => [
      r.normalizedName,
      r.aiAnalysisJson && typeof r.aiAnalysisJson === "object"
        ? (r.aiAnalysisJson as Record<string, unknown>)
        : {},
    ])
  );

  for (const [norm, info] of topList) {
    const dominantHs = pickDominantHs(info.hsCounts);
    const hsCountsObj = Object.fromEntries(info.hsCounts);
    const mergedAi = { ...(existingSgAi.get(norm) || {}), hsCounts: hsCountsObj };
    await prisma.exportImporterLead.upsert({
      where: {
        countryCode_normalizedName_source: {
          countryCode: "SG",
          normalizedName: norm,
          source: "SG_HSA",
        },
      },
      create: {
        countryCode: "SG",
        hsCode: dominantHs,
        companyName: info.companyName,
        normalizedName: norm,
        source: "SG_HSA",
        shipmentCount: info.skuCount,
        brandsOrProductsJson: Array.from(info.brands),
        lastActiveDate: info.latestDate || null,
        aiAnalysisJson: mergedAi as unknown as object,
      },
      update: {
        hsCode: dominantHs,
        shipmentCount: info.skuCount,
        brandsOrProductsJson: Array.from(info.brands),
        lastActiveDate: info.latestDate || null,
        aiAnalysisJson: mergedAi as unknown as object,
      },
    });
  }

  return { imported: topList.length, totalThaiSkus };
}

/**
 * 2. FREE Official Malaysia NPRA Daily Open Data (storage.data.gov.my) — Licensed Cosmetic Importers
 */
export async function syncMalaysiaNpraImporters(): Promise<{ imported: number; totalActiveSkus: number }> {
  const res = await fetch("https://storage.data.gov.my/healthcare/cosmetic_notifications.csv", {
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Malaysia NPRA Open Data HTTP ${res.status}`);
  const text = await res.text();
  const lines = text.split("\n");
  const totalActiveSkus = Math.max(0, lines.length - 2);

  const importers = new Map<
    string,
    { companyName: string; skuCount: number; samples: Set<string>; latestDate: string; hsCounts: Map<string, number> }
  >();

  const maxValidDate = new Date().toISOString().slice(0, 10);

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (!THAI_COSMETIC_BRAND_REGEX.test(line)) continue;
    const parts = line.match(/(".*?"|[^,]+)(?=\s*,|\s*$)/g);
    if (!parts || parts.length < 3) continue;
    const prod = (parts[1] || "").replace(/^"|"$/g, "").trim();
    const company = (parts[2] || "").replace(/^"|"$/g, "").trim();
    const dateNotif = (parts[3] || "").replace(/^"|"$/g, "").trim();
    if (!company || isNonTargetMncOrNoise(company)) continue;
    const norm = normalizeImporterName(company);
    if (!norm) continue;

    const hs6 = classifyCosmeticHs6(prod);
    const existing = importers.get(norm);
    const isPlausibleDate = /^\d{4}-\d{2}-\d{2}$/.test(dateNotif) && dateNotif <= maxValidDate;
    if (!existing) {
      importers.set(norm, {
        companyName: company,
        skuCount: 1,
        samples: new Set([prod.slice(0, 75)]),
        latestDate: isPlausibleDate ? dateNotif : "",
        hsCounts: new Map<string, number>([[hs6, 1]]),
      });
    } else {
      existing.skuCount++;
      existing.hsCounts.set(hs6, (existing.hsCounts.get(hs6) || 0) + 1);
      if (existing.samples.size < 6) existing.samples.add(prod.slice(0, 75));
      if (isPlausibleDate && dateNotif > existing.latestDate) existing.latestDate = dateNotif;
    }
  }

  const topList = Array.from(importers.entries())
    .sort((a, b) => b[1].skuCount - a[1].skuCount)
    .slice(0, 60);

  const existingMy = await prisma.exportImporterLead.findMany({
    where: { countryCode: "MY", source: "MY_NPRA" },
    select: { normalizedName: true, aiAnalysisJson: true },
  });
  const existingMyAi = new Map<string, Record<string, unknown>>(
    existingMy.map((r) => [
      r.normalizedName,
      r.aiAnalysisJson && typeof r.aiAnalysisJson === "object"
        ? (r.aiAnalysisJson as Record<string, unknown>)
        : {},
    ])
  );

  for (const [norm, info] of topList) {
    const dominantHs = pickDominantHs(info.hsCounts);
    const hsCountsObj = Object.fromEntries(info.hsCounts);
    const mergedAi = { ...(existingMyAi.get(norm) || {}), hsCounts: hsCountsObj };
    await prisma.exportImporterLead.upsert({
      where: {
        countryCode_normalizedName_source: {
          countryCode: "MY",
          normalizedName: norm,
          source: "MY_NPRA",
        },
      },
      create: {
        countryCode: "MY",
        hsCode: dominantHs,
        companyName: info.companyName,
        normalizedName: norm,
        source: "MY_NPRA",
        shipmentCount: info.skuCount,
        brandsOrProductsJson: Array.from(info.samples),
        lastActiveDate: info.latestDate || null,
        aiAnalysisJson: mergedAi as unknown as object,
      },
      update: {
        hsCode: dominantHs,
        shipmentCount: info.skuCount,
        brandsOrProductsJson: Array.from(info.samples),
        lastActiveDate: info.latestDate || null,
        aiAnalysisJson: mergedAi as unknown as object,
      },
    });
  }

  return { imported: topList.length, totalActiveSkus };
}

/**
 * 3. FREE Official UK Companies House API (SIC 46450 — Wholesale of perfume & cosmetics)
 */
export async function syncUkCompaniesHouseImporters(): Promise<{ imported: number }> {
  const secrets = await getResolvedExportApiSecrets();
  if (!secrets.ukChApiKey) {
    throw new Error("UK Companies House free API key not configured. Set UK_COMPANIES_HOUSE_API_KEY in .env.");
  }

  const url =
    "https://api.company-information.service.gov.uk/advanced-search/companies?sic_codes=46450&company_status=active&size=50";
  const authHeader = "Basic " + Buffer.from(`${secrets.ukChApiKey}:`).toString("base64");
  const res = await fetch(url, {
    headers: { Authorization: authHeader, Accept: "application/json" },
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`UK Companies House HTTP ${res.status}`);
  const json = (await res.json()) as { items?: Array<Record<string, unknown>> };
  const items = json.items || [];

  let imported = 0;
  for (const item of items) {
    const companyName = String(item.company_name || "").trim();
    if (!companyName) continue;
    const norm = normalizeImporterName(companyName);
    if (!norm) continue;
    const addrObj = (item.registered_office_address || {}) as Record<string, string>;
    const address = [addrObj.address_line_1, addrObj.locality, addrObj.postal_code, addrObj.country]
      .filter(Boolean)
      .join(", ");

    await prisma.exportImporterLead.upsert({
      where: {
        countryCode_normalizedName_source: {
          countryCode: "GB",
          normalizedName: norm,
          source: "UK_CH",
        },
      },
      create: {
        countryCode: "GB",
        hsCode: "3304",
        companyName,
        normalizedName: norm,
        source: "UK_CH",
        brandsOrProductsJson: ["SIC 46450 Wholesale Perfume & Cosmetics"],
        address: address || null,
        lastActiveDate: item.date_of_creation ? String(item.date_of_creation) : null,
      },
      update: {
        address: address || null,
      },
    });
    imported++;
  }
  return { imported };
}

const EUROPEAN_LUXURY_MNC_FILTER =
  /\b(clarins|sisley|guerlain|yves\s+rocher|pierre\s+fabre|nuxe|caudalie|l'?occitane|puig|parfums\s+givenchy|kenzo|bulgari|cartier|rituals|body\s+shop|lush\b|douglas|kiko|sally\s+beauty|weleda|laboratoires\s+expanscience|naos\b|biologique\s+recherche|oribe|davines|wella|schwarzkopf|revlon|givaudan|symrise|iff\b|man\s+e\b)\b/i;

function normalizeOfficialWebsite(raw?: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim().replace(/\s+/g, "");
  if (!trimmed || trimmed.length < 4 || !trimmed.includes(".")) return null;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

/**
 * 3B. FREE Official France INSEE Enterprise API (NACE 46.45Z — Wholesale of Perfume & Cosmetics)
 * Zero API key required; returns active French cosmetics wholesalers & salon distributors.
 */
export async function syncFranceInseeImporters(): Promise<{ imported: number; totalRegistry: number }> {
  let totalRegistry = 0;
  const candidates: Array<{
    companyName: string;
    norm: string;
    address: string | null;
    createdDate: string | null;
    establishments: number;
    staffBand: number;
    siren: string;
  }> = [];

  for (let page = 1; page <= 3; page++) {
    const url = `https://recherche-entreprises.api.gouv.fr/search?activite_principale=46.45Z&etat_administratif=A&per_page=25&page=${page}`;
    const res = await fetch(url, { cache: "no-store" });
    if (!res.ok) throw new Error(`France INSEE API HTTP ${res.status}`);
    const json = (await res.json()) as {
      total_results?: number;
      results?: Array<{
        siren?: string;
        nom_complet?: string;
        nom_raison_sociale?: string;
        date_creation?: string;
        tranche_effectif_salarie?: string | null;
        nombre_etablissements_ouverts?: number;
        siege?: { adresse?: string; libelle_commune?: string; code_postal?: string };
      }>;
    };
    totalRegistry = json.total_results || totalRegistry;
    const rows = json.results || [];
    if (rows.length === 0) break;

    for (const r of rows) {
      const companyName = (r.nom_complet || r.nom_raison_sociale || "").trim();
      if (!companyName || isNonTargetMncOrNoise(companyName) || EUROPEAN_LUXURY_MNC_FILTER.test(companyName)) {
        continue;
      }
      const norm = normalizeImporterName(companyName);
      if (!norm) continue;
      const staffCode = Number.parseInt(String(r.tranche_effectif_salarie || "0"), 10);
      const staffBand = Number.isFinite(staffCode) ? staffCode : 0;
      const address =
        r.siege?.adresse?.trim() ||
        [r.siege?.code_postal, r.siege?.libelle_commune, "France"].filter(Boolean).join(" ") ||
        null;

      candidates.push({
        companyName,
        norm,
        address,
        createdDate: r.date_creation || null,
        establishments: r.nombre_etablissements_ouverts || 1,
        staffBand,
        siren: r.siren || "",
      });
    }
  }

  // Prioritize active SME/mid-size B2B wholesalers with real staff & multi-branch presence
  const dedup = new Map<string, (typeof candidates)[number]>();
  for (const c of candidates) {
    if (!dedup.has(c.norm)) dedup.set(c.norm, c);
  }
  const topList = Array.from(dedup.values())
    .sort((a, b) => b.staffBand - a.staffBand || b.establishments - a.establishments)
    .slice(0, 35);

  for (const c of topList) {
    const evidence = [
      "INSEE NACE 46.45Z Wholesale Perfume & Cosmetics",
      c.siren ? `SIREN ${c.siren}` : "",
      c.establishments > 1 ? `${c.establishments} open branches` : "",
    ].filter(Boolean);

    await prisma.exportImporterLead.upsert({
      where: {
        countryCode_normalizedName_source: {
          countryCode: "FR",
          normalizedName: c.norm,
          source: "FR_INSEE",
        },
      },
      create: {
        countryCode: "FR",
        hsCode: "330590",
        companyName: c.companyName,
        normalizedName: c.norm,
        source: "FR_INSEE",
        shipmentCount: c.establishments > 1 ? c.establishments : null,
        brandsOrProductsJson: evidence,
        address: c.address,
        lastActiveDate: c.createdDate,
      },
      update: {
        address: c.address,
        brandsOrProductsJson: evidence,
        lastActiveDate: c.createdDate,
      },
    });
  }

  return { imported: topList.length, totalRegistry };
}

/**
 * 3C. FREE Official Norway Brønnøysund Register API (NACE 46.450 — Wholesale of Perfume & Cosmetics)
 * Zero API key required; includes official website (`hjemmeside`) and employee counts (`antallAnsatte`).
 */
export async function syncNorwayBrregImporters(): Promise<{ imported: number; totalRegistry: number }> {
  const url = "https://data.brreg.no/enhetsregisteret/api/enheter?naeringskode=46.450&size=100";
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) throw new Error(`Norway BRREG API HTTP ${res.status}`);
  const json = (await res.json()) as {
    page?: { totalElements?: number };
    _embedded?: {
      enheter?: Array<{
        organisasjonsnummer?: string;
        navn?: string;
        hjemmeside?: string;
        antallAnsatte?: number;
        stiftelsesdato?: string;
        konkurs?: boolean;
        underAvvikling?: boolean;
        forretningsadresse?: { adresse?: string[]; postnummer?: string; poststed?: string; land?: string };
      }>;
    };
  };

  const totalRegistry = json.page?.totalElements || 0;
  const rows = json._embedded?.enheter || [];
  const candidates: Array<{
    companyName: string;
    norm: string;
    website: string | null;
    address: string | null;
    employees: number;
    founded: string | null;
    orgNo: string;
  }> = [];

  for (const r of rows) {
    if (r.konkurs || r.underAvvikling) continue;
    const companyName = (r.navn || "").trim();
    if (!companyName || isNonTargetMncOrNoise(companyName) || EUROPEAN_LUXURY_MNC_FILTER.test(companyName)) {
      continue;
    }
    const norm = normalizeImporterName(companyName);
    if (!norm) continue;
    const website = normalizeOfficialWebsite(r.hjemmeside);
    const addr = r.forretningsadresse;
    const address = addr
      ? [...(addr.adresse || []), addr.postnummer, addr.poststed, addr.land || "Norway"].filter(Boolean).join(", ")
      : null;

    candidates.push({
      companyName,
      norm,
      website,
      address,
      employees: typeof r.antallAnsatte === "number" ? r.antallAnsatte : 0,
      founded: r.stiftelsesdato || null,
      orgNo: r.organisasjonsnummer || "",
    });
  }

  // Prioritize active importers with official websites and real staff
  const topList = candidates
    .sort(
      (a, b) =>
        (b.website ? 1 : 0) - (a.website ? 1 : 0) ||
        b.employees - a.employees ||
        a.companyName.localeCompare(b.companyName)
    )
    .slice(0, 35);

  for (const c of topList) {
    const evidence = [
      "BRREG NACE 46.450 Wholesale Perfume & Cosmetics",
      c.orgNo ? `Org.nr ${c.orgNo}` : "",
      c.employees > 0 ? `${c.employees} employees` : "",
    ].filter(Boolean);

    await prisma.exportImporterLead.upsert({
      where: {
        countryCode_normalizedName_source: {
          countryCode: "NO",
          normalizedName: c.norm,
          source: "NO_BRREG",
        },
      },
      create: {
        countryCode: "NO",
        hsCode: "330590",
        companyName: c.companyName,
        normalizedName: c.norm,
        source: "NO_BRREG",
        brandsOrProductsJson: evidence,
        website: c.website,
        address: c.address,
        lastActiveDate: c.founded,
      },
      update: {
        brandsOrProductsJson: evidence,
        ...(c.website ? { website: c.website } : {}),
        address: c.address,
        lastActiveDate: c.founded,
      },
    });
  }

  return { imported: topList.length, totalRegistry };
}

/**
 * 3D. FREE Official Finland PRH Open Data v3 API (TOL 46450 — Wholesale of Perfume & Cosmetics)
 * Zero API key required; includes official websites and business IDs.
 */
export async function syncFinlandPrhImporters(): Promise<{ imported: number; totalRegistry: number }> {
  let totalRegistry = 0;
  const candidates: Array<{
    companyName: string;
    norm: string;
    website: string | null;
    address: string | null;
    regDate: string | null;
    businessId: string;
  }> = [];

  for (let page = 1; page <= 2; page++) {
    const url = `https://avoindata.prh.fi/opendata-ytj-api/v3/companies?mainBusinessLine=46450&page=${page}`;
    const res = await fetch(url, { cache: "no-store" });
    if (!res.ok) throw new Error(`Finland PRH API HTTP ${res.status}`);
    const json = (await res.json()) as {
      totalResults?: number;
      companies?: Array<{
        businessId?: { value?: string };
        names?: Array<{ name?: string; type?: string; endDate?: string | null }>;
        website?: { url?: string } | null;
        addresses?: Array<{ street?: string; postCode?: string; postOffices?: Array<{ city?: string }> }>;
        registrationDate?: string;
        endDate?: string | null;
      }>;
    };
    totalRegistry = json.totalResults || totalRegistry;
    const rows = json.companies || [];
    if (rows.length === 0) break;

    for (const r of rows) {
      if (r.endDate) continue;
      const activeName =
        r.names?.find((n) => n.type === "1" && !n.endDate)?.name ||
        r.names?.find((n) => !n.endDate)?.name ||
        r.names?.[0]?.name ||
        "";
      const companyName = activeName.trim();
      if (!companyName || isNonTargetMncOrNoise(companyName) || EUROPEAN_LUXURY_MNC_FILTER.test(companyName)) {
        continue;
      }
      const norm = normalizeImporterName(companyName);
      if (!norm) continue;

      const website = normalizeOfficialWebsite(r.website?.url);
      const addrObj = r.addresses?.[0];
      const city = addrObj?.postOffices?.[0]?.city;
      const address = addrObj
        ? [addrObj.street, addrObj.postCode, city, "Finland"].filter(Boolean).join(", ")
        : null;

      candidates.push({
        companyName,
        norm,
        website,
        address,
        regDate: r.registrationDate || null,
        businessId: r.businessId?.value || "",
      });
    }
  }

  const dedup = new Map<string, (typeof candidates)[number]>();
  for (const c of candidates) {
    if (!dedup.has(c.norm)) dedup.set(c.norm, c);
  }
  const topList = Array.from(dedup.values())
    .sort((a, b) => (b.website ? 1 : 0) - (a.website ? 1 : 0) || a.companyName.localeCompare(b.companyName))
    .slice(0, 35);

  for (const c of topList) {
    const evidence = [
      "PRH TOL 46450 Wholesale Perfume & Cosmetics",
      c.businessId ? `Y-tunnus ${c.businessId}` : "",
    ].filter(Boolean);

    await prisma.exportImporterLead.upsert({
      where: {
        countryCode_normalizedName_source: {
          countryCode: "FI",
          normalizedName: c.norm,
          source: "FI_PRH",
        },
      },
      create: {
        countryCode: "FI",
        hsCode: "330590",
        companyName: c.companyName,
        normalizedName: c.norm,
        source: "FI_PRH",
        brandsOrProductsJson: evidence,
        website: c.website,
        address: c.address,
        lastActiveDate: c.regDate,
      },
      update: {
        brandsOrProductsJson: evidence,
        ...(c.website ? { website: c.website } : {}),
        address: c.address,
        lastActiveDate: c.regDate,
      },
    });
  }

  return { imported: topList.length, totalRegistry };
}

/**
 * 3E. Optional Apify Official Registry Connector for Indonesia BPOM (`ID_BPOM`) & Nigeria NAFDAC (`NG_NAFDAC`).
 * Requires APIFY_API_TOKEN in .env (returns clear guidance when not configured).
 */
export async function syncApifyRegistryImporters(params: {
  countryCode: "ID" | "NG";
  keyword?: string;
}): Promise<{ imported: number; source: "ID_BPOM" | "NG_NAFDAC" }> {
  const secrets = await getResolvedExportApiSecrets();
  const source: "ID_BPOM" | "NG_NAFDAC" = params.countryCode === "ID" ? "ID_BPOM" : "NG_NAFDAC";

  if (!secrets.apifyApiToken) {
    throw new Error(
      `Apify API token not configured. Set APIFY_API_TOKEN in .env to sync official ${
        params.countryCode === "ID" ? "Indonesia BPOM (NA49 Thai cosmetics)" : "Nigeria NAFDAC cosmetic registry"
      } importers.`
    );
  }

  const actorSlug = params.countryCode === "ID" ? "a-g-d~id-bpom" : "a-g-d~ng-nafdac";
  const query = params.keyword?.trim() || (params.countryCode === "ID" ? "NA49" : "cosmetic hair");
  const url = `https://api.apify.com/v2/acts/${actorSlug}/run-sync-get-dataset-items?token=${encodeURIComponent(
    secrets.apifyApiToken
  )}&timeout=60`;

  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ searchQuery: query, maxItems: 50 }),
    cache: "no-store",
  });
  if (!res.ok) {
    throw new Error(`Apify ${source} HTTP ${res.status}`);
  }

  const rows = (await res.json()) as Array<Record<string, unknown>>;
  const byCompany = new Map<
    string,
    { companyName: string; skuCount: number; brands: Set<string>; hsCounts: Map<string, number>; latestDate: string }
  >();

  for (const r of Array.isArray(rows) ? rows : []) {
    const companyName = String(
      r.registrar || r.importer || r.pendaftar || r.companyName || r.company || r.applicant || ""
    ).trim();
    if (!companyName || isNonTargetMncOrNoise(companyName)) continue;
    const norm = normalizeImporterName(companyName);
    if (!norm) continue;

    const prod = String(r.productName || r.namaProduk || r.brand || r.product || "").trim().slice(0, 75);
    const hs6 = classifyCosmeticHs6(prod || "cosmetics");
    const dt = String(r.issuedDate || r.tanggalTerbit || r.approvalDate || "").trim();

    const prev = byCompany.get(norm);
    if (!prev) {
      byCompany.set(norm, {
        companyName,
        skuCount: 1,
        brands: new Set(prod ? [prod] : [`${source} Registered Cosmetic Importer`]),
        hsCounts: new Map([[hs6, 1]]),
        latestDate: dt,
      });
    } else {
      prev.skuCount++;
      prev.hsCounts.set(hs6, (prev.hsCounts.get(hs6) || 0) + 1);
      if (prod && prev.brands.size < 6) prev.brands.add(prod);
      if (dt > prev.latestDate) prev.latestDate = dt;
    }
  }

  const topList = Array.from(byCompany.entries())
    .sort((a, b) => b[1].skuCount - a[1].skuCount)
    .slice(0, 40);

  for (const [norm, info] of topList) {
    const dominantHs = pickDominantHs(info.hsCounts);
    await prisma.exportImporterLead.upsert({
      where: {
        countryCode_normalizedName_source: {
          countryCode: params.countryCode,
          normalizedName: norm,
          source,
        },
      },
      create: {
        countryCode: params.countryCode,
        hsCode: dominantHs,
        companyName: info.companyName,
        normalizedName: norm,
        source,
        shipmentCount: info.skuCount,
        brandsOrProductsJson: Array.from(info.brands),
        lastActiveDate: info.latestDate || null,
        aiAnalysisJson: { hsCounts: Object.fromEntries(info.hsCounts) } as unknown as object,
      },
      update: {
        hsCode: dominantHs,
        shipmentCount: info.skuCount,
        brandsOrProductsJson: Array.from(info.brands),
        lastActiveDate: info.latestDate || null,
      },
    });
  }

  return { imported: topList.length, source };
}

/**
 * 4. FREE Official Thailand MOC Importer-Exporter API (Thai Trading Companies / Consolidators)
 */
export async function syncThaiMocExporters(keyword = "cosmetic"): Promise<{ imported: number }> {
  const url = `https://tradereport.moc.go.th/api/importersexporters?search_type=name&keyword=${encodeURIComponent(
    keyword
  )}&limit=50&page_index=1`;
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) throw new Error(`MOC Importer/Exporter API HTTP ${res.status}`);
  const json = (await res.json()) as { datas?: Array<{ name?: string; address?: string; phone?: string }> };
  const rows = json.datas || [];

  let imported = 0;
  for (const r of rows) {
    const companyName = (r.name || "").trim();
    if (!companyName) continue;
    const norm = normalizeImporterName(companyName);
    if (!norm) continue;
    await prisma.exportImporterLead.upsert({
      where: {
        countryCode_normalizedName_source: {
          countryCode: "TH",
          normalizedName: norm,
          source: "TH_MOC",
        },
      },
      create: {
        countryCode: "TH",
        hsCode: "3304",
        companyName,
        normalizedName: norm,
        source: "TH_MOC",
        brandsOrProductsJson: [`Thai Exporter/Trader (${keyword})`],
        address: r.address?.trim() || null,
        phone: r.phone?.trim() || null,
      },
      update: {
        address: r.address?.trim() || null,
        phone: r.phone?.trim() || null,
      },
    });
    imported++;
  }
  return { imported };
}

/**
 * 5. Google Places API B2B Distributor Finder (Uses existing GOOGLE_MAPS_API_KEY in .env)
 * Filters out consumer salons/clinics/MNCs and fetches verified phone + website via Place Details.
 */
const CONSUMER_SALON_NOISE =
  /\b(hair salon|beauty salon|nail salon|nail bar|barber\s*shop|massage\s+spa|aesthetic\s+clinic|skin\s+clinic|dermatology|dental|hospital|supermarket|hypermarket|mall|beauty\s+store|cosmetics\s+store|boutique|department\s+store|pharmacy\s+chain)\b/i;
const WHOLESALE_KEEP_SIGNAL =
  /\b(wholesale|wholesaler|distributor|distribution|trading|supply|supplies|import|importer|export|enterprise|inc\.|corp\.|sdn|pte|llc|l\.l\.c|company|co\.|tnhh|warehouse|b2b|hub|source)\b/i;

/**
 * Country-tailored local-language & B2B beauty wholesaler search profiles (G4 Pivot).
 * Prevents Google Places from returning OEM factories, raw chemical traders, food grocers, or nail tool makers.
 */
function buildPlacesQueriesForCountry(code: string, hs: string, majorCity: string, countryName: string, customKeyword?: string): string[] {
  if (customKeyword?.trim()) {
    return [`${customKeyword.trim()} in ${majorCity}, ${countryName}`];
  }
  if (code === "VN") {
    return [
      `nhà phân phối mỹ phẩm nhập khẩu tại Hồ Chí Minh, Vietnam`,
      `công ty phân phối mỹ phẩm chính hãng tại Hà Nội, Vietnam`,
    ];
  }
  if (code === "PH") {
    return [
      `beauty supply wholesale cosmetics distributor in Manila, Philippines`,
      `imported cosmetics skincare distributor wholesale in Makati, Philippines`,
    ];
  }
  if (code === "SA") {
    return [
      `salon supplies hair care beauty wholesale distributor in Riyadh, Saudi Arabia`,
      `cosmetics beauty products distributor wholesale in Jeddah, Saudi Arabia`,
    ];
  }
  if (code === "AE") {
    return [
      `hair care cosmetics wholesale distributor trading llc in Dubai, United Arab Emirates`,
    ];
  }
  const baseKeyword = hs.startsWith("3305")
    ? "hair care beauty supply wholesale distributor"
    : hs.startsWith("3401") || hs === "330730"
      ? "beauty supply cosmetics body care wholesale distributor"
      : "cosmetics beauty products wholesale distributor";
  return [`${baseKeyword} in ${majorCity}, ${countryName}`];
}

export async function searchGooglePlacesDistributors(params: {
  countryCode: string;
  hsCode?: string;
  keyword?: string;
}): Promise<{ imported: number; city: string }> {
  const secrets = await getResolvedExportApiSecrets();
  if (!secrets.googlePlacesKey) {
    throw new Error("Google Maps/Places API key not configured. Set GOOGLE_MAPS_API_KEY in .env.");
  }

  const code = params.countryCode.trim().toUpperCase();
  const cfg = getCountryConfig(code);
  const hs = params.hsCode || "ALL";
  const queries = buildPlacesQueriesForCountry(code, hs, cfg.majorCity, cfg.name, params.keyword);

  const rawPlaces: Array<{
    place_id?: string;
    name?: string;
    formatted_address?: string;
    business_status?: string;
    rating?: number;
    user_ratings_total?: number;
    queryUsed: string;
  }> = [];

  for (const query of queries) {
    const legacyUrl = `https://maps.googleapis.com/maps/api/place/textsearch/json?query=${encodeURIComponent(
      query
    )}&key=${encodeURIComponent(secrets.googlePlacesKey)}`;

    const res = await fetch(legacyUrl, { cache: "no-store" });
    if (!res.ok) throw new Error(`Google Places HTTP ${res.status}`);
    const json = (await res.json()) as {
      status?: string;
      error_message?: string;
      results?: Array<{
        place_id?: string;
        name?: string;
        formatted_address?: string;
        business_status?: string;
        rating?: number;
        user_ratings_total?: number;
      }>;
    };

    if (json.status && !["OK", "ZERO_RESULTS"].includes(json.status)) {
      throw new Error(`Google Places error (${json.status}): ${json.error_message || "Check Places API enabled"}`);
    }
    for (const p of (json.results || []).slice(0, 15)) {
      rawPlaces.push({ ...p, queryUsed: query });
    }
  }

  const seenRootKeys = new Set<string>();
  let imported = 0;

  for (const place of rawPlaces) {
    if (imported >= 15) break;
    if (place.business_status === "CLOSED_PERMANENTLY") continue;
    const companyName = (place.name || "").trim();
    if (!companyName || isNonTargetMncOrNoise(companyName)) continue;
    if (CONSUMER_SALON_NOISE.test(companyName) && !WHOLESALE_KEEP_SIGNAL.test(companyName)) continue;

    // Strictly verify Google Places address is actually inside targetCountryCode!
    if (!isLocationStrictlyInCountry({ targetCountryCode: code, address: place.formatted_address })) {
      continue;
    }

    const norm = normalizeImporterName(companyName);
    if (!norm) continue;

    let phone: string | null = null;
    let website: string | null = null;
    let email: string | null = null;
    if (place.place_id) {
      try {
        const detUrl = `https://maps.googleapis.com/maps/api/place/details/json?place_id=${encodeURIComponent(
          place.place_id
        )}&fields=international_phone_number,website&key=${encodeURIComponent(secrets.googlePlacesKey)}`;
        const detRes = await fetch(detUrl, { cache: "no-store" });
        if (detRes.ok) {
          const detJson = (await detRes.json()) as {
            result?: { international_phone_number?: string; website?: string };
          };
          phone = detJson.result?.international_phone_number || null;
          website = detJson.result?.website || null;
        }
      } catch {
        // Non-fatal
      }
    }

    // Re-check strict country match including dial code & website ccTLD (blocks +971 / ae.awarid.com in SA!)
    if (!isLocationStrictlyInCountry({ targetCountryCode: code, address: place.formatted_address, phone, website })) {
      continue;
    }

    // Deduplicate multi-branch & bilingual showrooms (e.g. Nazih / Al Awarid Arabic+English)
    const rootKey = extractRootCompanyKey(companyName, website);
    if (seenRootKeys.has(rootKey)) continue;
    seenRootKeys.add(rootKey);

    // Probe live website (0 SerpApi credits) to harvest business email, fallback 404 deep link to root, & drop 5xx
    if (website) {
      const probe = await probeWebsiteContacts(website);
      if (probe.resolvedUrl) website = probe.resolvedUrl;
      if (probe.email) email = probe.email;
      if (!phone && probe.phone) phone = probe.phone;
      if (!probe.reachable && (probe.statusCode >= 400 || probe.statusCode === 0)) {
        website = null;
      }
    }

    const metaTag = place.rating ? `Google ★${place.rating} (${place.user_ratings_total || 0})` : "Distributor";

    await prisma.exportImporterLead.upsert({
      where: {
        countryCode_normalizedName_source: {
          countryCode: code,
          normalizedName: norm,
          source: "GOOGLE_PLACES",
        },
      },
      create: {
        countryCode: code,
        hsCode: params.hsCode && params.hsCode !== "ALL" ? params.hsCode : "3305",
        companyName,
        normalizedName: norm,
        source: "GOOGLE_PLACES",
        brandsOrProductsJson: [metaTag, place.queryUsed.slice(0, 75)],
        address: place.formatted_address || null,
        phone,
        website,
        email,
        lastActiveDate: new Date().toISOString().slice(0, 10),
      },
      update: {
        address: place.formatted_address || undefined,
        phone: phone || undefined,
        website: website || undefined,
        ...(email ? { email } : {}),
      },
    });
    imported++;
  }

  return { imported, city: cfg.majorCity };
}

/**
 * 6. Commercial Bill-of-Lading (B/L) REST API Connector (BillOfLadingData / TradeImeX / Custom)
 */
export async function fetchBillOfLadingApiImporters(params: {
  countryCode: string;
  hsCode: string;
}): Promise<{ imported: number; provider: string }> {
  const secrets = await getResolvedExportApiSecrets();
  if (!secrets.blApiKey) {
    throw new Error(
      "Bill-of-Lading API key not configured. Set BL_API_KEY in .env, or upload an EximRadars/Volza CSV."
    );
  }

  const code = params.countryCode.trim().toUpperCase();
  const hs = params.hsCode === "ALL" ? "3305" : params.hsCode;

  let endpoint = secrets.blBaseUrl?.trim() || "";
  if (!endpoint) {
    endpoint =
      secrets.blProvider === "tradeimex"
        ? "https://api.tradeimex.in/v1/shipments"
        : "https://api.billofladingdata.com/v1/shipments";
  }

  const url = new URL(endpoint);
  url.searchParams.set("hs_code", hs);
  url.searchParams.set("origin_country", "TH");
  url.searchParams.set("destination_country", code);
  url.searchParams.set("limit", "100");

  const res = await fetch(url.toString(), {
    headers: {
      Authorization: `Bearer ${secrets.blApiKey}`,
      "x-api-key": secrets.blApiKey,
      Accept: "application/json",
    },
    cache: "no-store",
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`B/L API (${secrets.blProvider}) HTTP ${res.status}: ${errText.slice(0, 160)}`);
  }

  const json = (await res.json()) as Record<string, unknown>;
  const records = (Array.isArray(json.data)
    ? json.data
    : Array.isArray(json.shipments)
      ? json.shipments
      : Array.isArray(json.results)
        ? json.results
        : []) as Record<string, unknown>[];

  const grouped = aggregateShipmentRecords(records, code, hs);
  let imported = 0;

  for (const item of grouped) {
    await prisma.exportImporterLead.upsert({
      where: {
        countryCode_normalizedName_source: {
          countryCode: item.countryCode,
          normalizedName: item.normalizedName,
          source: "BL_API",
        },
      },
      create: {
        countryCode: item.countryCode,
        hsCode: item.hsCode,
        companyName: item.companyName,
        normalizedName: item.normalizedName,
        source: "BL_API",
        shipmentCount: item.shipmentCount,
        avgShipmentUsd: item.avgShipmentUsd,
        totalValueUsd: item.totalValueUsd,
        totalWeightKg: item.totalWeightKg,
        brandsOrProductsJson: item.products,
        topSuppliersJson: item.suppliers,
        address: item.address,
        lastActiveDate: item.lastDate,
      },
      update: {
        shipmentCount: item.shipmentCount,
        avgShipmentUsd: item.avgShipmentUsd,
        totalValueUsd: item.totalValueUsd,
        totalWeightKg: item.totalWeightKg,
        brandsOrProductsJson: item.products,
        topSuppliersJson: item.suppliers,
        lastActiveDate: item.lastDate,
      },
    });
    imported++;
  }

  return { imported, provider: secrets.blProvider };
}

export interface AggregatedBlImporter {
  countryCode: string;
  hsCode: string;
  companyName: string;
  normalizedName: string;
  shipmentCount: number;
  avgShipmentUsd: number | null;
  totalValueUsd: number | null;
  totalWeightKg: number | null;
  products: string[];
  suppliers: string[];
  address: string | null;
  lastDate: string | null;
}

function pickField(row: Record<string, unknown>, candidates: string[]): string {
  const keys = Object.keys(row);
  for (const cand of candidates) {
    const exact = keys.find((k) => k.toLowerCase().trim() === cand);
    if (exact && row[exact] !== undefined && row[exact] !== null && String(row[exact]).trim() !== "") {
      return String(row[exact]).trim();
    }
  }
  for (const cand of candidates) {
    const partial = keys.find((k) => k.toLowerCase().includes(cand));
    if (partial && row[partial] !== undefined && row[partial] !== null && String(row[partial]).trim() !== "") {
      return String(row[partial]).trim();
    }
  }
  return "";
}

function parseNumField(val: string): number {
  const n = parseFloat(val.replace(/[^0-9.-]/g, ""));
  return Number.isFinite(n) ? n : 0;
}

/**
 * Pure aggregator for EximRadars / Volza / TradeImeX / BillOfLadingData shipment rows.
 * Groups raw B/L shipments by Importer/Consignee to compute Frequency, Avg Shipment Value, Total Value & Suppliers.
 */
export function aggregateShipmentRecords(
  records: Record<string, unknown>[],
  fallbackCountryCode: string,
  fallbackHsCode: string
): AggregatedBlImporter[] {
  const map = new Map<
    string,
    {
      countryCode: string;
      hsCode: string;
      companyName: string;
      shipmentCount: number;
      totalValueUsd: number;
      valueHits: number;
      totalWeightKg: number;
      products: Set<string>;
      suppliers: Set<string>;
      address: string | null;
      lastDate: string | null;
    }
  >();

  for (const row of records) {
    const companyName = pickField(row, [
      "importer",
      "importer_name",
      "consignee",
      "consignee_name",
      "buyer",
      "buyer_name",
      "company",
      "company_name",
      "notify_party",
    ]);
    if (!companyName || /to order|n\/a|unknown|confidential/i.test(companyName)) continue;

    const norm = normalizeImporterName(companyName);
    if (!norm) continue;

    const rawCountry = pickField(row, [
      "destination_country",
      "importer_country",
      "country",
      "dest_country",
    ]);
    const countryCode = normalizeCountryCode(rawCountry) || fallbackCountryCode.toUpperCase();

    const rawHs = pickField(row, ["hs_code", "hscode", "hs", "tariff_code"]).replace(/[^0-9]/g, "");
    const hsCode = rawHs.slice(0, 6) || fallbackHsCode;

    const valUsd = parseNumField(
      pickField(row, ["value_usd", "fob_usd", "cif_usd", "total_value_usd", "value", "amount_usd", "fob"])
    );
    const weightKg = parseNumField(
      pickField(row, ["weight_kg", "net_weight", "gross_weight", "weight", "quantity_kg", "kg"])
    );
    const prodDesc = pickField(row, ["product_description", "description", "product", "goods_description"]).slice(
      0,
      75
    );
    const supplier = pickField(row, ["exporter", "exporter_name", "shipper", "shipper_name", "supplier"]).slice(
      0,
      65
    );
    const address = pickField(row, ["importer_address", "consignee_address", "address"]) || null;
    const shipDate = pickField(row, ["date", "shipment_date", "arrival_date", "bl_date"]) || null;
    const explicitCount = parseNumField(pickField(row, ["shipment_count", "shipments", "frequency"]));

    const key = `${countryCode}:${norm}`;
    const existing = map.get(key);
    const addCount = explicitCount > 0 ? Math.round(explicitCount) : 1;

    if (!existing) {
      map.set(key, {
        countryCode,
        hsCode,
        companyName,
        shipmentCount: addCount,
        totalValueUsd: valUsd,
        valueHits: valUsd > 0 ? 1 : 0,
        totalWeightKg: weightKg,
        products: new Set(prodDesc ? [prodDesc] : []),
        suppliers: new Set(supplier ? [supplier] : []),
        address,
        lastDate: shipDate,
      });
    } else {
      existing.shipmentCount += addCount;
      existing.totalValueUsd += valUsd;
      if (valUsd > 0) existing.valueHits += 1;
      existing.totalWeightKg += weightKg;
      if (prodDesc && existing.products.size < 6) existing.products.add(prodDesc);
      if (supplier && existing.suppliers.size < 6) existing.suppliers.add(supplier);
      if (!existing.address && address) existing.address = address;
      if (shipDate && (!existing.lastDate || shipDate > existing.lastDate)) existing.lastDate = shipDate;
    }
  }

  return Array.from(map.entries())
    .map(([key, v]) => {
      const normalizedName = key.split(":")[1] || normalizeImporterName(v.companyName);
      const totalVal = v.totalValueUsd > 0 ? Math.round(v.totalValueUsd) : null;
      const avgVal = totalVal !== null && v.shipmentCount > 0 ? Math.round(totalVal / v.shipmentCount) : null;
      return {
        countryCode: v.countryCode,
        hsCode: v.hsCode,
        companyName: v.companyName,
        normalizedName,
        shipmentCount: v.shipmentCount,
        avgShipmentUsd: avgVal,
        totalValueUsd: totalVal,
        totalWeightKg: v.totalWeightKg > 0 ? Math.round(v.totalWeightKg) : null,
        products: Array.from(v.products),
        suppliers: Array.from(v.suppliers),
        address: v.address,
        lastDate: v.lastDate,
      };
    })
    .sort((a, b) => (b.totalValueUsd || 0) - (a.totalValueUsd || 0) || b.shipmentCount - a.shipmentCount);
}

/**
 * 7. Smart CSV Drop-in for EximRadars / Volza / TradeImeX / ITC Trade Map Exports
 */
export async function importBillOfLadingCsv(params: {
  csvText: string;
  countryCode: string;
  hsCode: string;
}): Promise<{ imported: number; rawRows: number }> {
  const rawRows = parse(params.csvText, {
    columns: true,
    skip_empty_lines: true,
    bom: true,
    relax_column_count: true,
  }) as Record<string, unknown>[];

  const aggregated = aggregateShipmentRecords(
    rawRows,
    params.countryCode,
    params.hsCode === "ALL" ? "3305" : params.hsCode
  );

  for (const item of aggregated.slice(0, 150)) {
    await prisma.exportImporterLead.upsert({
      where: {
        countryCode_normalizedName_source: {
          countryCode: item.countryCode,
          normalizedName: item.normalizedName,
          source: "BL_CSV",
        },
      },
      create: {
        countryCode: item.countryCode,
        hsCode: item.hsCode,
        companyName: item.companyName,
        normalizedName: item.normalizedName,
        source: "BL_CSV",
        shipmentCount: item.shipmentCount,
        avgShipmentUsd: item.avgShipmentUsd,
        totalValueUsd: item.totalValueUsd,
        totalWeightKg: item.totalWeightKg,
        brandsOrProductsJson: item.products,
        topSuppliersJson: item.suppliers,
        address: item.address,
        lastActiveDate: item.lastDate,
      },
      update: {
        shipmentCount: item.shipmentCount,
        avgShipmentUsd: item.avgShipmentUsd,
        totalValueUsd: item.totalValueUsd,
        totalWeightKg: item.totalWeightKg,
        brandsOrProductsJson: item.products,
        topSuppliersJson: item.suppliers,
        address: item.address || undefined,
        lastActiveDate: item.lastDate || undefined,
      },
    });
  }

  return { imported: Math.min(aggregated.length, 150), rawRows: rawRows.length };
}

async function runSerpGoogleQuery(query: string, gl: string): Promise<Array<Record<string, unknown>>> {
  const secrets = await getResolvedExportApiSecrets();
  if (!secrets.searchApiKey) {
    throw new Error("SERPAPI_API_KEY is not configured in .env.");
  }
  if (secrets.searchApiUsedCount >= secrets.searchApiMonthlyBudget) {
    throw new Error("Market Search monthly credit cap reached. Increase EXPORT_SEARCH_MONTHLY_BUDGET in .env.");
  }
  const base =
    secrets.searchProvider === "serpapi"
      ? "https://serpapi.com/search.json"
      : "https://www.searchapi.io/api/v1/search";
  const url = new URL(base);
  url.searchParams.set("api_key", secrets.searchApiKey);
  url.searchParams.set("engine", "google");
  url.searchParams.set("q", query);
  url.searchParams.set("gl", gl);
  url.searchParams.set("hl", "en");
  url.searchParams.set("num", "15");

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 18_000);
  try {
    const res = await fetch(url.toString(), { signal: controller.signal, cache: "no-store" });
    if (!res.ok) throw new Error(`Search HTTP ${res.status}`);
    const json = (await res.json()) as Record<string, unknown>;
    if (typeof json.error === "string" && json.error) throw new Error(json.error);
    await incrementSearchApiUsage(1);
    return (Array.isArray(json.organic_results) ? json.organic_results : []) as Record<string, unknown>[];
  } finally {
    clearTimeout(timeout);
  }
}

const SKIP_DOMAINS =
  /(facebook\.com|instagram\.com|tiktok\.com|youtube\.com|wikipedia\.org|reddit\.com|pinterest\.com|amazon\.|lazada\.|shopee\.|alibaba\.|made-in-china\.|scribd\.com|linkedin\.com|yellowpages\.|kompass\.com|volza\.com|panjiva\.com|tendata\.|zauba\.com|importgenius\.|siccode\.co\.uk|dnb\.com|zoominfo\.com|statista\.com|medium\.com|quora\.com|yelp\.com|glassdoor\.|indeed\.|jobstreet\.|careerjet\.|kalibrr\.|mynimo\.|bayt\.|monster\.|shoppable\.ph|tradekey\.|globalsources\.|europages\.|exporthub\.|go4worldbusiness\.|\.edu\.|\.ac\.|repository\.|pdf$)/i;
const ARTICLE_SPAM_TITLE =
  /\b(top\s+\d+|best\s+\d+|list\s+of|how\s+to|directory|guide\s+to|market\s+report|sic\s+code|importers\s+list|buyers\s+list|pdf|blog|news|article|forum|ptpa|jobs?\s+in|hiring|careers?|vacancy|marketing\s+plan|thesis|suppliers\s+and\s+products\s+at\s+wholesale)\b/i;
const EMAIL_REGEX = /\b([a-zA-Z0-9._%+-]{2,}@[a-zA-Z0-9.-]+\.(?:com|net|org|co|io|ph|my|vn|sg|ae|sa|uk|th|id|info|biz|online|store|shop|beauty))\b/gi;
const BAD_EMAIL_REGEX =
  /(noreply|no-reply|sentry|wixpress|example\.com|yourdomain|email\.com|wordpress|shopify|cloudflare|privacy@|abuse@|schema\.org|brighthems\.com|theme[a-z]*\.com|placeholder|test@|demo@|sample@|admin@localhost|johndoe@)/i;
const PHONE_HTML_REGEX = /(?:tel:|phone|whatsapp|call)[^\d+]{0,12}(\+?\d[\d\s\-()]{8,18}\d)/i;
const ISO_DATE_LOOKALIKE = /^\d{4}[-/]\d{2}[-/]\d{2}$/;

function cleanExtractedPhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim().slice(0, 28);
  if (ISO_DATE_LOOKALIKE.test(trimmed)) return null;
  const digits = trimmed.replace(/\D/g, "");
  if (digits.length < 8 || digits.length > 16) return null;
  // Reject obvious date/year sequences like 20250424 or 2026-04-24
  if (/^20[12]\d\d{4}$/.test(digits)) return null;
  return trimmed;
}

export function extractCleanEmailFromHtml(html: string, siteUrl?: string | null): string | null {
  if (!html) return null;
  const siteRootDom = siteUrl ? extractRegistrableDomain(siteUrl) : null;
  const candidates: string[] = [];

  // Priority 1: explicit mailto: links
  const mailtoRx = /mailto:([a-zA-Z0-9._%+-]{2,}@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,6})(?=["'?\s<>]|$)/gi;
  let m: RegExpExecArray | null;
  while ((m = mailtoRx.exec(html)) !== null) {
    const c = m[1].trim().toLowerCase();
    if (!BAD_EMAIL_REGEX.test(c) && !candidates.includes(c)) candidates.push(c);
  }
  // Priority 2: strip scripts/styles/tags -> insert spaces so adjacent DOM nodes never concatenate
  const textOnly = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&#\d+;/gi, " ");
  const matches = textOnly.match(EMAIL_REGEX) || [];
  for (const raw of matches) {
    const c = raw.trim().toLowerCase();
    if (!BAD_EMAIL_REGEX.test(c) && !candidates.includes(c)) candidates.push(c);
  }

  if (candidates.length === 0) return null;
  // Prefer an email matching the company website's own root domain over generic/third-party emails
  if (siteRootDom) {
    const domainMatch = candidates.find((c) => c.endsWith(`@${siteRootDom}`) || c.endsWith(`.${siteRootDom}`));
    if (domainMatch) return domainMatch;
  }
  return candidates[0];
}

const FOREIGN_COUNTRY_NAMES: Array<{ code: string; rx: RegExp }> = [
  { code: "BD", rx: /\bbangladesh\b/i },
  { code: "ET", rx: /\bethiopia\b/i },
  { code: "PK", rx: /\bpakistan\b/i },
  { code: "IN", rx: /\bindia\b/i },
  { code: "NG", rx: /\bnigeria\b/i },
  { code: "KE", rx: /\bkenya\b/i },
  { code: "PH", rx: /\bphilippines\b/i },
  { code: "MY", rx: /\bmalaysia\b/i },
  { code: "VN", rx: /\bvietnam\b/i },
  { code: "AE", rx: /\b(dubai|united arab emirates|uae)\b/i },
  { code: "SA", rx: /\b(saudi arabia|riyadh|jeddah)\b/i },
];

function mentionsWrongCountry(text: string, targetCountryCode: string): boolean {
  for (const item of FOREIGN_COUNTRY_NAMES) {
    if (item.code !== targetCountryCode && item.rx.test(text)) {
      return true;
    }
  }
  return false;
}

const PARKED_OR_EXPIRED_HOST_REGEX =
  /(expireddomains\.com|sedoparking\.com|hugedomains\.com|dan\.com|afternic\.com|bodis\.com|parkingcrew\.net|domainmarket\.com|sav\.com|undeveloped\.com|godaddy\.com)/i;
const PARKED_OR_EXPIRED_HTML_REGEX =
  /(<title>[^<]*(?:domain\s+(?:is\s+)?for\s+sale|expired\s+domain|parked\s+domain|buy\s+this\s+domain|this\s+domain\s+may\s+be\s+for\s+sale|expireddomains)[^<]*<\/title>|sedoparking\.com|hugedomains\.com|expireddomains\.com\/domain\/)/i;

export function isParkedOrExpiredSite(finalUrl: string, htmlHead: string): boolean {
  try {
    const finalHost = new URL(finalUrl).hostname.toLowerCase();
    if (PARKED_OR_EXPIRED_HOST_REGEX.test(finalHost)) return true;
  } catch {
    // ignore malformed URL
  }
  return PARKED_OR_EXPIRED_HTML_REGEX.test(htmlHead.slice(0, 8_000));
}

async function probeSinglePage(urlStr: string): Promise<{
  reachable: boolean;
  statusCode: number;
  email: string | null;
  phone: string | null;
}> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(urlStr, {
      signal: controller.signal,
      redirect: "follow",
      headers: { "User-Agent": "Mozilla/5.0 (compatible; SBInterlabCRM/1.0)" },
      cache: "no-store",
    });
    if (!res.ok) return { reachable: false, statusCode: res.status, email: null, phone: null };
    const finalUrl = res.url || urlStr;
    const ct = res.headers.get("content-type") || "";
    if (!ct.includes("text/html") && !ct.includes("text/plain")) {
      return { reachable: !isParkedOrExpiredSite(finalUrl, ""), statusCode: res.status, email: null, phone: null };
    }
    const html = (await res.text()).slice(0, 140_000);
    if (isParkedOrExpiredSite(finalUrl, html)) {
      return { reachable: false, statusCode: 410, email: null, phone: null };
    }
    const email = extractCleanEmailFromHtml(html, finalUrl);
    const phoneMatch = PHONE_HTML_REGEX.exec(html);
    const phone = cleanExtractedPhone(phoneMatch?.[1]);
    return { reachable: true, statusCode: res.status, email, phone };
  } catch {
    return { reachable: false, statusCode: 0, email: null, phone: null };
  } finally {
    clearTimeout(timeout);
  }
}

async function probeWebsiteContacts(urlStr: string): Promise<{
  reachable: boolean;
  statusCode: number;
  resolvedUrl: string | null;
  email: string | null;
  phone: string | null;
}> {
  let effectiveUrl = urlStr;
  let main = await probeSinglePage(urlStr);

  // If a deep link returns HTTP 404 (e.g. /about-us/), fall back to origin homepage automatically!
  if (!main.reachable && main.statusCode === 404) {
    try {
      const originUrl = `${new URL(urlStr).origin}/`;
      if (originUrl !== urlStr) {
        const rootProbe = await probeSinglePage(originUrl);
        if (rootProbe.reachable) {
          main = rootProbe;
          effectiveUrl = originUrl;
        }
      }
    } catch {
      // Ignore malformed URL
    }
  }

  if (!main.reachable || main.email) {
    return { ...main, resolvedUrl: main.reachable ? effectiveUrl : null };
  }
  // Free contact-page fallback if homepage didn't expose an email
  try {
    const origin = new URL(effectiveUrl).origin;
    for (const suffix of ["/contact", "/contact-us"]) {
      const sub = await probeSinglePage(`${origin}${suffix}`);
      if (sub.reachable && (sub.email || sub.phone)) {
        return {
          reachable: true,
          statusCode: main.statusCode,
          resolvedUrl: effectiveUrl,
          email: sub.email || main.email,
          phone: main.phone || sub.phone,
        };
      }
    }
  } catch {
    // Ignore malformed URL
  }
  return { ...main, resolvedUrl: effectiveUrl };
}

/**
 * 8. Country-Locked SerpApi Local Cosmetics Distributor Discovery (Zero cross-country/PDF spam)
 */
export async function discoverTradeDistributorsViaSerpApi(params: {
  countryCode: string;
  hsCode?: string;
}): Promise<{ imported: number }> {
  const code = params.countryCode.trim().toUpperCase();
  const cfg = getCountryConfig(code);
  const hsOpt = getHsOption(params.hsCode || "330590");
  const categoryWord = hsOpt.code.startsWith("3305")
    ? "\"hair care\" OR \"salon supply\""
    : hsOpt.code.startsWith("3401") || hsOpt.code === "330730"
      ? "\"personal care\" OR \"body care\" OR \"cosmetics\""
      : "\"cosmetics\" OR \"beauty products\"";

  const entityHintByCountry: Record<string, string> = {
    PH: `("${cfg.majorCity}" OR "Philippines") ("Inc" OR "Corp" OR "Distributor" OR "Trading")`,
    MY: `("Sdn Bhd" OR "Malaysia") ("Distributor" OR "Trading" OR "Wholesale")`,
    AE: `("Dubai" OR "UAE") ("LLC" OR "Trading" OR "Distributor")`,
    SA: `("Riyadh" OR "Jeddah" OR "Saudi Arabia") ("Trading" OR "Distributor" OR "Cosmetics")`,
    VN: `("Vietnam" OR "Ho Chi Minh") ("Distributor" OR "Co., Ltd" OR "Trading")`,
    SG: `("Pte Ltd" OR "Singapore") ("Distributor" OR "Trading")`,
  };
  const geoClause = entityHintByCountry[code] || `"${cfg.majorCity}" "${cfg.name}"`;
  const tldClause = cfg.tld ? `site:${cfg.tld} ` : "";
  const query = `${tldClause}${geoClause} (${categoryWord}) ("distributor" OR "wholesale" OR "importer") -site:facebook.com -site:scribd.com -site:alibaba.com -site:linkedin.com -filetype:pdf`;
  const results = await runSerpGoogleQuery(query, cfg.gl);

  let imported = 0;
  for (const item of results.slice(0, 12)) {
    if (imported >= 8) break;
    const link = String(item.link || "").trim();
    const rawTitle = String(item.title || "").trim();
    const snippet = String(item.snippet || "").trim();
    if (!link || SKIP_DOMAINS.test(link)) continue;
    if (ARTICLE_SPAM_TITLE.test(rawTitle)) continue;
    if (mentionsWrongCountry(`${rawTitle} ${snippet} ${link}`, code)) continue;

    let companyName = rawTitle.split(/\s+[|\-–—:]\s+/)[0]?.trim().slice(0, 90) || "";
    // Avoid generic page H1 titles like "Wholesale Beauty Cosmetics" -> derive clean brand from domain
    if (/^(wholesale|home|about|contact|welcome|products|shop|beauty\s+cosmetics)/i.test(companyName)) {
      try {
        const hostBrand = new URL(link).hostname.replace(/^www\./, "").split(".")[0] || "";
        if (hostBrand.length >= 3) {
          companyName = `${hostBrand.charAt(0).toUpperCase()}${hostBrand.slice(1)} (${code} Wholesale)`;
        }
      } catch {
        // keep original
      }
    }
    if (companyName.length < 3 || isNonTargetMncOrNoise(companyName)) continue;
    const norm = normalizeImporterName(companyName);
    if (!norm) continue;

    // Verify website is reachable & extract real email/phone from HTML
    const probe = await probeWebsiteContacts(link);
    if (!probe.reachable) continue;

    const cleanSnippetEmail = extractCleanEmailFromHtml(snippet);
    const email = probe.email || cleanSnippetEmail || null;

    await prisma.exportImporterLead.upsert({
      where: {
        countryCode_normalizedName_source: {
          countryCode: code,
          normalizedName: norm,
          source: "SERP_DISTRIBUTOR",
        },
      },
      create: {
        countryCode: code,
        hsCode: params.hsCode === "ALL" ? "330590" : params.hsCode || "330590",
        companyName,
        normalizedName: norm,
        source: "SERP_DISTRIBUTOR",
        website: link,
        email,
        phone: probe.phone,
        brandsOrProductsJson: snippet ? [snippet.slice(0, 140)] : [],
        lastActiveDate: new Date().toISOString().slice(0, 10),
      },
      update: {
        website: link,
        ...(email ? { email } : {}),
        ...(probe.phone ? { phone: probe.phone } : {}),
        lastActiveDate: new Date().toISOString().slice(0, 10),
      },
    });
    imported++;
  }
  return { imported };
}

/**
 * 9A. Zero-SerpApi Contact Enricher (Uses FREE / existing GOOGLE_MAPS_API_KEY + Live Website HTML scrape)
 * Ideal for enriching MY_NPRA, SG_HSA, and GOOGLE_PLACES leads with verified phone/website/email at 0 SerpApi cost.
 */
export async function enrichImporterFreeContacts(importerId: string): Promise<{
  website: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
}> {
  const lead = await prisma.exportImporterLead.findUnique({ where: { id: importerId } });
  if (!lead) throw new Error("Importer lead not found");

  const cfg = getCountryConfig(lead.countryCode);
  let website = lead.website || null;
  let phone = lead.phone || null;
  let email = lead.email || null;
  let address = lead.address || null;
  const distinctiveTokens = extractDistinctiveCompanyTokens(lead.companyName);
  const secrets = await getResolvedExportApiSecrets();

  // Step 1: Google Places Text Search + Place Details (strict company token verification, 0 SerpApi credits)
  if ((!phone || !address || !website) && secrets.googlePlacesKey) {
    try {
      const cleanName = lead.companyName
        .replace(/\b(sdn\.?\s*bhd\.?|pte\.?\s*ltd\.?|co\.?,?\s*ltd\.?)\b/gi, "")
        .trim();
      const queries = [`${lead.companyName} ${cfg.name}`, `${cleanName} ${cfg.majorCity} ${cfg.name}`];
      for (const q of queries) {
        if (phone && website && address) break;
        const url = `https://maps.googleapis.com/maps/api/place/textsearch/json?query=${encodeURIComponent(
          q
        )}&key=${encodeURIComponent(secrets.googlePlacesKey)}`;
        const res = await fetch(url, { cache: "no-store" });
        if (!res.ok) continue;
        const j = (await res.json()) as { results?: Array<Record<string, unknown>> };
        const top = (j.results || []).find((cand) => {
          const candName = String(cand.name || "").toLowerCase();
          const candAddr = String(cand.formatted_address || "");
          if (cand.business_status === "CLOSED_PERMANENTLY") return false;
          if (!isLocationStrictlyInCountry({ targetCountryCode: lead.countryCode, address: candAddr })) {
            return false;
          }
          // NEVER blindly match when distinctiveTokens is empty (fixes "DC PHARMA" matching "DC Healthcare"!)
          if (distinctiveTokens.length === 0) {
            const strippedPrefix = normalizeImporterName(lead.companyName);
            return strippedPrefix.length >= 4 && candName.includes(strippedPrefix);
          }
          return distinctiveTokens.every((tok) => candName.includes(tok));
        });
        if (top) {
          if (!address && top.formatted_address) {
            const addrStr = String(top.formatted_address);
            // Guard against neighbor-company address snap (e.g. "DVET Holding Sdn. Bhd., ..." stamped onto Haresh Enterprises)
            const firstSeg = addrStr.split(",")[0] || "";
            const startsWithOtherEntity =
              /\b(sdn\.?\s*bhd\.?|pte\.?\s*ltd\.?|holding|inc\.?|corp\.?)\b/i.test(firstSeg) &&
              distinctiveTokens.length > 0 &&
              !distinctiveTokens.some((tok) => firstSeg.toLowerCase().includes(tok));
            if (!startsWithOtherEntity) {
              address = addrStr;
            }
          }
          if (top.place_id) {
            const detUrl = `https://maps.googleapis.com/maps/api/place/details/json?place_id=${encodeURIComponent(
              String(top.place_id)
            )}&fields=international_phone_number,website&key=${encodeURIComponent(secrets.googlePlacesKey)}`;
            const detRes = await fetch(detUrl, { cache: "no-store" });
            if (detRes.ok) {
              const det = (await detRes.json()) as {
                result?: { international_phone_number?: string; website?: string };
              };
              const candPhone = det.result?.international_phone_number || null;
              const candWeb = det.result?.website || null;
              if (
                isLocationStrictlyInCountry({
                  targetCountryCode: lead.countryCode,
                  address: String(top.formatted_address || ""),
                  phone: candPhone,
                  website: candWeb,
                })
              ) {
                if (!phone && candPhone) phone = candPhone;
                if (!website && candWeb) website = candWeb;
              }
            }
          }
          break;
        }
      }
    } catch {
      // Non-fatal
    }
  }

  // Step 2: Live website HTTP probe + clean HTML/contact-page email/phone extraction + 404 root fallback (0 SerpApi credits)
  if (website) {
    const probe = await probeWebsiteContacts(website);
    if (probe.resolvedUrl) website = probe.resolvedUrl;
    if (probe.email && !email) email = probe.email;
    if (probe.phone && !phone) phone = probe.phone;
    if (!probe.reachable && (probe.statusCode >= 400 || probe.statusCode === 0)) {
      website = null;
    }
  }

  await prisma.exportImporterLead.update({
    where: { id: importerId },
    data: { website, phone, email, address },
  });

  return { website, phone, email, address };
}

/**
 * 9B. Zero-Hallucination Contact & Decision-Maker Waterfall Enricher
 * Step A: Free-first Google Places + Live Website HTML scrape (0 SerpApi credits)
 * Step B: SerpApi Official Website search ONLY if website still missing
 * Step C: Strict Exact-Company + Country-Locked LinkedIn X-Ray (0 fake names!)
 */
export async function enrichImporterDecisionMakers(importerId: string): Promise<{
  website: string | null;
  phone: string | null;
  email: string | null;
  decisionMakersCount: number;
}> {
  // Run free Google Places + HTML contact scrape FIRST before spending any SerpApi credits
  const freeResult = await enrichImporterFreeContacts(importerId);

  const lead = await prisma.exportImporterLead.findUnique({ where: { id: importerId } });
  if (!lead) throw new Error("Importer lead not found");

  const cfg = getCountryConfig(lead.countryCode);
  let website = freeResult.website;
  let phone = freeResult.phone;
  let email = freeResult.email;
  const address = freeResult.address;
  const distinctiveTokens = extractDistinctiveCompanyTokens(lead.companyName);

  // Waterfall Step B: Search official website via SerpApi ONLY if still missing
  if (!website) {
    try {
      const webResults = await runSerpGoogleQuery(`"${lead.companyName}" ${cfg.name}`, cfg.gl);
      for (const r of webResults.slice(0, 5)) {
        const link = String(r.link || "").trim();
        const title = String(r.title || "");
        const snippet = String(r.snippet || "");
        if (!link || SKIP_DOMAINS.test(link)) continue;
        if (mentionsWrongCountry(`${title} ${snippet}`, lead.countryCode)) continue;
        const hay = `${title} ${link}`.toLowerCase();
        if (distinctiveTokens.length > 0 && !distinctiveTokens.some((t) => hay.includes(t))) continue;
        const probe = await probeWebsiteContacts(link);
        if (!probe.reachable) continue;
        website = link;
        if (probe.email && !email) email = probe.email;
        if (probe.phone && !phone) phone = probe.phone;
        break;
      }
    } catch {
      // Continue waterfall
    }
  }

  // Waterfall Step C: Strict Exact-Company + Country-Locked LinkedIn X-Ray
  const decisionMakers: Array<{ name: string; title: string; linkedinUrl: string; snippet?: string }> = [];
  try {
    const cleanCompany = lead.companyName
      .replace(/\b(sdn\.?\s*bhd\.?|pte\.?\s*ltd\.?|co\.?,?\s*ltd\.?|inc\.?|llc|corp\.?)\b/gi, "")
      .trim();
    const liSub = lead.countryCode.toLowerCase() === "gb" ? "uk" : lead.countryCode.toLowerCase();
    const liQuery = `(site:${liSub}.linkedin.com/in OR site:www.linkedin.com/in) "${cleanCompany}" ("Import" OR "Buyer" OR "Procurement" OR "Purchasing" OR "Brand Manager" OR "Managing Director" OR "Director" OR "Manager")`;
    const liResults = await runSerpGoogleQuery(liQuery, cfg.gl);
    for (const r of liResults.slice(0, 6)) {
      const link = String(r.link || "").trim();
      const rawTitle = String(r.title || "").replace(/\s*\|\s*LinkedIn.*$/i, "").trim();
      const snippet = String(r.snippet || "").trim();

      if (
        !verifyLinkedInProfileMatch({
          companyName: lead.companyName,
          countryCode: lead.countryCode,
          linkedinUrl: link,
          title: rawTitle,
          snippet,
        })
      ) {
        continue;
      }

      const parsed = parseCleanLinkedInContact(rawTitle, snippet, link);
      if (parsed.name.length < 2) continue;
      decisionMakers.push({
        name: parsed.name,
        title: parsed.title,
        linkedinUrl: link,
        snippet: parsed.snippet,
      });
    }
  } catch {
    // Allow partial enrichment
  }

  const existingAi =
    lead.aiAnalysisJson && typeof lead.aiAnalysisJson === "object"
      ? (lead.aiAnalysisJson as Record<string, unknown>)
      : {};

  await prisma.exportImporterLead.update({
    where: { id: importerId },
    data: {
      website,
      phone,
      email,
      address,
      aiAnalysisJson: {
        ...existingAi,
        decisionMakers,
        enrichedAt: new Date().toISOString(),
      } as unknown as object,
    },
  });

  return { website, phone, email, decisionMakersCount: decisionMakers.length };
}
