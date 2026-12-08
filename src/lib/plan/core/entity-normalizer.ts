/**
 * Pure, zero-DB entity name normalization, multi-script preservation,
 * brand-stem / matching-core blocking keys, MNC/noise & placeholder contact filters,
 * B/L consignee role classification, and strict country-location consistency checks.
 * ZERO `import "server-only"`.
 */

import { parsePhoneNumberFromString, type CountryCode } from "libphonenumber-js/max";
import { getCountryConfig } from "../constants";
import { parseRegistrableHost } from "./domain-extractor";

export type ConsigneeRole =
  | "IMPORTER"
  | "FORWARDER_BROKER"
  | "BANK_LC"
  | "CONSOLIDATOR"
  | "MASKED";

export interface LocationCheckInput {
  address?: string | null;
  phone?: string | null;
  website?: string | null;
}

const BIDI_AND_ZERO_WIDTH_REGEX = /[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g;
const ARABIC_DIACRITICS_AND_TATWEEL_REGEX = /[\u0640\u064b-\u065f\u0670]/g;

/**
 * Character class of preserved script characters (Latin, digits, Arabic, Thai, Lao, Khmer, Myanmar,
 * Hiragana, Katakana, CJK Unified Ideographs, Hangul, Cyrillic, Devanagari, Greek, Hebrew).
 */
const NON_ENTITY_CHAR_REGEX =
  /[^a-z0-9\u0370-\u03ff\u0400-\u04ff\u0590-\u05ff\u0600-\u06ff\u0750-\u077f\u0900-\u097f\u0e00-\u0e7f\u0e80-\u0eff\u1000-\u109f\u1780-\u17ff\u3040-\u30ff\u31f0-\u31ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]+/g;

const NON_LATIN_SCRIPT_REGEX =
  /[\u0370-\u03ff\u0400-\u04ff\u0590-\u05ff\u0600-\u06ff\u0750-\u077f\u0900-\u097f\u0e00-\u0e7f\u0e80-\u0eff\u1000-\u109f\u1780-\u17ff\u3040-\u30ff\u31f0-\u31ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]/;

/**
 * Folds Latin diacritics via Unicode NFD + stripping ONLY the Latin Combining Diacritical Marks block
 * (`\u0300-\u036f`), maps special Latin letters (`đ` -> `d`, `ø` -> `o`, `ł` -> `l`, `ß` -> `ss`),
 * normalizes Arabic tashkeel/tatweel/alef variants, and re-composes via NFC so Japanese dakuten/handakuten,
 * Thai tone marks & vowels, Korean Hangul, Chinese Hanzi, and Arabic letters remain 100% intact.
 */
function foldUnicodePreservingNonLatin(raw: string): string {
  return raw
    .replace(BIDI_AND_ZERO_WIDTH_REGEX, "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[đð]/gi, "d")
    .replace(/[ø]/gi, "o")
    .replace(/[ł]/gi, "l")
    .replace(/ß/g, "ss")
    .normalize("NFC")
    .replace(ARABIC_DIACRITICS_AND_TATWEEL_REGEX, "")
    .replace(/[أإآ]/g, "ا")
    .replace(/ى/g, "ي")
    .toLowerCase();
}

/**
 * Stage A: Unambiguous multi-country legal entity suffixes/prefixes & parenthesized jurisdiction tags.
 * Stripped BEFORE punctuation folding for dotted/parenthesized forms (`l.l.c.`, `(m)`, `(s)`), then again after.
 */
const PARENTHESIZED_REGION_TAG_REGEX =
  /\(\s*(?:m|s|my|sg|ph|vn|id|th|hk|tw|jp|au|uk|us|ae|sa|kl|jb)\s*\)/gi;

const PRE_PUNCT_LEGAL_REGEX =
  /\b(?:s\.?d\.?n\.?\s*b\.?h\.?d\.?|p\.?t\.?e\.?\s*l\.?t\.?d\.?|p\.?t\.?y\.?\s*l\.?t\.?d\.?|p\.?v\.?t\.?\s*l\.?t\.?d\.?|co\.?,?\s*ltd\.?|l\.l\.c\.?|l\.l\.p\.?|w\.l\.l\.?|s\.a\.r\.l\.?|s\.a\.s\.?|s\.r\.l\.?|inc\.?|corp\.?|ltd\.?|co\.)(?=\s|$|[,;.)\]-])/gi;

const TRAILING_DOTTED_EU_LEGAL_REGEX = /\s+(?:a\.s\.?|b\.v\.?|n\.v\.?|s\.a\.?)\s*$/i;

const LEADING_INDONESIAN_LEGAL_REGEX = /^\s*(?:p\.?t\.?|c\.?v\.?|u\.?d\.?)(?:\s+|\.(?=\s*\S))/i;

const MULTI_WORD_LEGAL_FORMS_REGEX =
  /\b(?:cong\s+ty\s+tnhh\s+mtv|cong\s+ty\s+tnhh|cong\s+ty\s+co\s+phan|cong\s+ty\s+cp|cong\s+ty|sendirian\s+berhad|sdn\s+bhd|pte\s+ltd|pty\s+ltd|pvt\s+ltd|private\s+limited|public\s+limited|public\s+co\s+ltd|co\s+ltd|joint\s+stock\s+company|joint\s+stock|limited\s+liability\s+company|limited\s+liability|tnhh\s+mtv|co\s+phan|tm\s+dv|sx\s+tm|l\s+l\s+c|l\s+l\s+p|w\s+l\s+l)\b/gi;

const SINGLE_TOKEN_LEGAL_FORMS_REGEX =
  /\b(?:sdn|bhd|berhad|pte|pty|pvt|llc|llp|wll|inc|incorporated|corp|corporation|limited|ltd|plc|tnhh|cty|jsc|tbk|fze|fzco|dmcc|gmbh|sarl|sas|srl|oyj|oy|tmdv|mtv|xnk)\b/gi;

const TRAILING_NORDIC_EU_LEGAL_REGEX = /\s+(?:as|ab|sa|bv|nv|ag|se|kg|ohg|kft|sp)$/i;

const NON_LATIN_LEGAL_FORMS_REGEX =
  /(?:株式会社|有限会社|合同会社|合資会社|合名会社|（株）|\(株\)|有限责任公司|股份有限公司|有限公司|บริษัท|ห้างหุ้นส่วนจำกัด|จำกัด|มหาชน|บจก\.?|บมจ\.?|หจก\.?|ش\.?ذ\.?م\.?م\.?|ذ\.?م\.?م\.?)/g;

const ARABIC_LEADING_COMPANY_WORD_REGEX = /^(?:شركة|مؤسسة|مجموعة)\s+/;

/** Stage B: Soft corporate suffixes stripped ONLY if meaningful brand tokens remain. */
const SOFT_CORPORATE_SUFFIX_REGEX =
  /\b(?:company|trading|co|est|establishment|general\s+trading)\b/gi;

function cleanupEntityWhitespace(s: string): string {
  return s.replace(NON_ENTITY_CHAR_REGEX, " ").replace(/\s+/g, " ").trim();
}

function hasMeaningfulContent(s: string): boolean {
  const compact = s.replace(/\s+/g, "");
  if (!compact) return false;
  if (NON_LATIN_SCRIPT_REGEX.test(compact)) return compact.length >= 1;
  return compact.length >= 2;
}

/**
 * Unified Unicode/NFD entity name normalizer:
 * - Folds Latin/Vietnamese diacritics cleanly (`"Công ty TNHH Mỹ Phẩm"` -> `"my pham"`)
 * - Preserves Non-Latin scripts (Arabic, Japanese, Chinese, Thai, Korean — NEVER strips to `""`)
 * - Strips multi-country legal suffixes (`sdn bhd`, `pte ltd`, `private limited`, `l.l.c.`, `llc`, `inc`, `corp`,
 *   `pt`, `cv`, `tnhh`, `cong ty`, `jsc`, `pty ltd`, `co ltd`, `(m)`, `(s)`, `limited`, `ltd`, `company`, `trading`, etc.)
 *   while guaranteeing core brand tokens are NEVER emptied.
 */
export function normalizeEntityName(raw: string | null | undefined): string {
  if (!raw || !raw.trim()) return "";

  const folded = foldUnicodePreservingNonLatin(raw);
  const baseCleaned = cleanupEntityWhitespace(folded);
  if (!baseCleaned) return "";

  // Stage A: Strip unambiguous legal wrappers & parenthesized region tags
  let stageA = folded
    .replace(NON_LATIN_LEGAL_FORMS_REGEX, " ")
    .replace(PARENTHESIZED_REGION_TAG_REGEX, " ")
    .replace(LEADING_INDONESIAN_LEGAL_REGEX, " ")
    .replace(TRAILING_DOTTED_EU_LEGAL_REGEX, " ")
    .replace(PRE_PUNCT_LEGAL_REGEX, " ");

  stageA = cleanupEntityWhitespace(stageA)
    .replace(MULTI_WORD_LEGAL_FORMS_REGEX, " ")
    .replace(SINGLE_TOKEN_LEGAL_FORMS_REGEX, " ")
    .replace(/^(?:pt|cv|ud)\s+/i, "")
    .replace(TRAILING_NORDIC_EU_LEGAL_REGEX, "")
    .replace(ARABIC_LEADING_COMPANY_WORD_REGEX, "")
    .replace(/\s+/g, " ")
    .trim();

  // Safety guard: if Stage A stripped everything (pure legal wrapper), return baseCleaned directly
  if (!hasMeaningfulContent(stageA)) {
    return baseCleaned.slice(0, 120);
  }
  const afterStageA = stageA;

  // Stage B: Strip soft corporate descriptors ("trading", "company", "co") ONLY if meaningful tokens remain
  const stageB = afterStageA
    .replace(SOFT_CORPORATE_SUFFIX_REGEX, " ")
    .replace(/\s+/g, " ")
    .trim();

  const finalNorm = hasMeaningfulContent(stageB) ? stageB : afterStageA;
  return finalNorm.slice(0, 120);
}

const BRANCH_AND_FILLER_STEM_REGEX =
  /\b(?:my\s+pham|thien\s+duong|chi\s+nhanh\s*\d*|cong\s+ty|tnhh|tmdv|cua\s+hang|nhap\s+khau|chinh\s+hang|showroom|branch|outlet|warehouse|office|philippines|malaysia|vietnam|singapore|indonesia|thailand|dubai|riyadh|jeddah|saudi|arabia|uae|manila|makati|hcm|hcmc|tokyo|osaka|sydney|melbourne|london|sdn|bhd|pte|pty|ltd|inc|corp|corporation|llc|co|company|cosmetics?|beauty|trading|general|distribution|distributors?|wholesale|wholesalers?|enterprises?|international|intl|group|holdings?|supply|supplies|products?|store|stores|shop|and|the|al)\b/gi;

const BRANCH_PAREN_SUFFIX_REGEX =
  /\s*\([^)]*(?:branch|showroom|store|outlet|warehouse|office|riyadh|dubai|jeddah|manila|makati|hcm|singapore|malaysia|philippines|vietnam|chi\s+nhanh)[^)]*\)/gi;

const BRANCH_DASH_SUFFIX_REGEX =
  /\s*[-–—/]\s*(?:al\s+\w+\s+branch|branch\s*\d*|chi\s+nhanh\s*\d*|showroom|outlet|warehouse|riyadh|dubai|jeddah|manila|hcm).*$/i;

/**
 * Computes a compact brand stem key (e.g. `"stem:nanabeauty"`, `"stem:nazih"`, `"stem:awarid"`)
 * to group multi-branch showrooms, bilingual Arabic/English names, and Vietnamese storefront variants.
 * Preserves Non-Latin scripts when no Latin brand exists. Returns `null` on empty input.
 */
export function computeBrandStemKey(raw: string | null | undefined): string | null {
  if (!raw || !raw.trim()) return null;

  // Prefer Latin brand portion when bilingual (e.g. "عوارض للتجميل Awarid cosmetics" -> "Awarid cosmetics")
  const withoutArabic = raw.replace(/[\u0600-\u06ff\u0750-\u077f]+/g, " ").trim();
  const working = withoutArabic.replace(/[^a-zA-Z0-9]/g, "").length >= 4 ? withoutArabic : raw;

  const folded = foldUnicodePreservingNonLatin(working)
    .replace(BRANCH_PAREN_SUFFIX_REGEX, " ")
    .replace(BRANCH_DASH_SUFFIX_REGEX, " ");

  const normBase = normalizeEntityName(folded);
  if (!normBase) return null;

  // For pure Non-Latin entities, preserve the normalized Non-Latin stem directly
  if (NON_LATIN_SCRIPT_REGEX.test(normBase) && !/[a-z0-9]{4,}/.test(normBase)) {
    const compactNonLatin = normBase.replace(/\s+/g, "").slice(0, 32);
    return compactNonLatin ? `stem:${compactNonLatin}` : null;
  }

  // Try stripping retail/branch/location filler while preserving distinctive brand words (including "beauty" when part of a compound brand like "nanabeauty")
  const strippedKeepBeauty = normBase
    .replace(
      /\b(?:my\s+pham|thien\s+duong|chi\s+nhanh\s*\d*|cua\s+hang|nhap\s+khau|chinh\s+hang|showroom|branch|outlet|warehouse|office|philippines|malaysia|vietnam|singapore|indonesia|thailand|dubai|riyadh|jeddah|saudi|arabia|uae|manila|makati|cosmetics?|trading|general|distribution|distributors?|wholesale|enterprises?|international|intl|group|holdings?|supply|supplies|products?|store|stores|shop|and|the|al)\b/gi,
      " "
    )
    .replace(/[^a-z0-9]+/g, "")
    .trim();

  if (strippedKeepBeauty.length >= 4) {
    return `stem:${strippedKeepBeauty.slice(0, 28)}`;
  }

  const strippedStrict = normBase
    .replace(BRANCH_AND_FILLER_STEM_REGEX, " ")
    .replace(/[^a-z0-9]+/g, "")
    .trim();

  if (strippedStrict.length >= 3) {
    return `stem:${strippedStrict.slice(0, 28)}`;
  }

  const fallback = normBase.replace(/[^a-z0-9]+/g, "").slice(0, 28);
  return fallback ? `stem:${fallback}` : null;
}

const MATCHING_CORE_GENERIC_TOKENS = new Set([
  "cosmetic",
  "cosmetics",
  "beauty",
  "skincare",
  "hair",
  "care",
  "personal",
  "health",
  "trading",
  "general",
  "enterprise",
  "enterprises",
  "distribution",
  "distributor",
  "distributors",
  "international",
  "intl",
  "global",
  "group",
  "holding",
  "holdings",
  "supply",
  "supplies",
  "product",
  "products",
  "marketing",
  "service",
  "services",
  "solution",
  "solutions",
  "import",
  "importer",
  "importers",
  "export",
  "exporter",
  "wholesale",
  "wholesaler",
  "wholesalers",
  "store",
  "stores",
  "shop",
  "retail",
  "branch",
  "showroom",
  "outlet",
  "warehouse",
  "office",
  "singapore",
  "malaysia",
  "philippines",
  "vietnam",
  "indonesia",
  "thailand",
  "dubai",
  "uae",
  "saudi",
  "arabia",
  "riyadh",
  "jeddah",
  "manila",
  "makati",
  "japan",
  "australia",
  "uk",
  "ph",
  "my",
  "sg",
  "vn",
  "id",
  "ae",
  "sa",
  "the",
  "and",
  "of",
  "al",
  "my",
  "pham",
  "thien",
  "duong",
  "chi",
  "nhanh",
  "cua",
  "hang",
  "nhap",
  "khau",
  "chinh",
  "hang",
]);

/**
 * Secondary fuzzy blocking key for matching truncated B/L consignee names against FDA & Google Maps records.
 * Deduplicates and strips generic business/geo descriptors while falling back safely if all tokens are generic.
 */
export function computeMatchingCoreKey(raw: string | null | undefined): string | null {
  if (!raw || !raw.trim()) return null;

  const withoutArabic = raw.replace(/[\u0600-\u06ff\u0750-\u077f]+/g, " ").trim();
  const working = withoutArabic.replace(/[^a-zA-Z0-9]/g, "").length >= 4 ? withoutArabic : raw;

  const preStripped = foldUnicodePreservingNonLatin(working)
    .replace(BRANCH_PAREN_SUFFIX_REGEX, " ")
    .replace(BRANCH_DASH_SUFFIX_REGEX, " ");

  const norm = normalizeEntityName(preStripped);
  if (!norm) return null;

  // Non-Latin fallback preserves full normalized script core
  if (NON_LATIN_SCRIPT_REGEX.test(norm) && !/[a-z0-9]{4,}/.test(norm)) {
    return `core:${norm.slice(0, 64)}`;
  }

  const rawTokens = norm.split(/\s+/).filter(Boolean);
  const distinctive = rawTokens.filter(
    (t) => t.length >= 2 && !MATCHING_CORE_GENERIC_TOKENS.has(t)
  );

  // Only drop generic tokens if the distinctive remainder is sufficiently identifying (>= 4 chars total)
  const distinctiveJoined = Array.from(new Set(distinctive)).sort().join(" ");
  if (distinctiveJoined.replace(/\s+/g, "").length >= 4) {
    return `core:${distinctiveJoined.slice(0, 64)}`;
  }

  // Otherwise keep distinctive + cosmetic/brand tokens (excluding pure geo/branch noise)
  const softTokens = rawTokens.filter(
    (t) =>
      t.length >= 2 &&
      ![
        "singapore",
        "malaysia",
        "philippines",
        "vietnam",
        "indonesia",
        "thailand",
        "dubai",
        "uae",
        "saudi",
        "arabia",
        "riyadh",
        "jeddah",
        "manila",
        "ph",
        "my",
        "sg",
        "vn",
        "id",
        "ae",
        "sa",
        "branch",
        "showroom",
        "outlet",
        "warehouse",
        "distribution",
        "distributor",
        "distributors",
        "trading",
        "enterprise",
        "enterprises",
        "general",
      ].includes(t)
  );
  const softJoined = Array.from(new Set(softTokens)).sort().join(" ");
  if (softJoined.replace(/\s+/g, "").length >= 3) {
    return `core:${softJoined.slice(0, 64)}`;
  }

  return `core:${norm.slice(0, 64)}`;
}

/**
 * Deterministic MNC, brand-owner subsidiary, luxury conglomerate, hotel/airline, marketplace, and logistics blacklist.
 * Covers major FMCG/cosmetic MNCs & brand-owner own-subsidiaries plus fixes the legacy `lion\s+corp` trailing `\b` bug.
 */
const MNC_OR_NOISE_NAME_REGEX =
  /\b(?:unilever|procter(?:\s*(?:&|and)\s*gamble)?|p&g|colgate(?:[- ]?palmolive)?|palmolive|johnson\s*(?:&|and)\s*johnson|lion\s+corp(?:oration)?|beiersdorf|l['’]?or[eé]al|loreal|kao|shiseido|kos[eé]|est[eé]e\s+lauder|coty|revlon|henkel|reckitt|glaxosmithkline|gsk|kenvue|pigeon|mandom|alliance\s+cosmetics|muji|ryohin\s+keikaku|haleon|lg\s*h\s*&\s*h|lg\s+household|ecolab|tupperware|amorepacific|panpuri|pañpuri|ssup|mizuhada|kimberly[- ]?clark|louis\s+vuitton|lvmh|chanel|christian\s+dior|herm[eè]s|gucci|prada|amway|avon|oriflame|nu\s+skin|herbalife|mary\s+kay|dxn|milbon|hoyu|rohto|givaudan|symrise|karmarts?|watson'?s?\s+personal|guardian\s+health|sephora|marina\s+bay\s+sands|banyan\s+tree|hotel|resort|umbrella\s+factory|airlines|duty\s+free|transportation|logistics|freight|forwarding|shipping\s+line|shopee|lazada|tokopedia|blibli|amazon|pinterest|facebook|instagram|tiktok|careerjet|jobstreet|shoppable|jobs\s+in|marketing\s+plan\s+on)\b/i;

const NON_IMPORTER_B2B_NAME_REGEX =
  /\b(?:oem|odm|contract\s+manufactur(?:er|ing)?|private\s+label\s+manufactur(?:er|ing)?|manufacturing|manufacturer|factory|packaging|bottle\s+supplier|raw\s+material|chemicals?|hoachat|food\s+goods|foodstuff|grocery|groceries|garment|nail\s+clippers?|cuticle\s+nippers?|imcd|brenntag|basf|dow\s+chemical)\b/i;

const GENERIC_PLACEHOLDER_PIN_REGEX =
  /^(?:salon\s+supplies\s+wholesale|provincial\s+distributor|cosmetics?\s+(?:store|shop|wholesale|supplier|distributor)|beauty\s+(?:supply|supplies|store|shop|wholesale))$/i;

/**
 * Extra-text noise filter: only matches explicit self-identification as a non-target business
 * (OEM/ODM factory, raw chemical supplier, packaging maker, freight forwarder, parked domain).
 * Intentionally does NOT reject real distributors merely mentioning MNC brands they distribute.
 */
const EXTRA_TEXT_NON_IMPORTER_REGEX =
  /\b(?:oem\s*\/?\s*odm\s+(?:factory|manufactur(?:er|ing))|contract\s+manufactur(?:er|ing)|private\s+label\s+manufactur(?:er|ing)|cosmetic\s+packaging\s+(?:supplier|manufacturer|factory)|raw\s+cosmetic\s+chemicals?|freight\s+forward(?:er|ing)|customs\s+broker(?:age)?|domain\s+(?:is\s+)?for\s+sale|parked\s+domain)\b/i;

/**
 * Returns `true` if the company name (or optional `extraText` business description) represents
 * an MNC self-importer, OEM/ODM factory competitor, packaging/chemical supplier, hotel, forwarder, or placeholder pin.
 */
export function isNonTargetMncOrNoise(
  name: string | null | undefined,
  extraText?: string | null
): boolean {
  if (!name || name.trim().length < 2) return true;
  const trimmed = name.trim();
  const foldedName = foldUnicodePreservingNonLatin(trimmed);

  if (
    MNC_OR_NOISE_NAME_REGEX.test(trimmed) ||
    MNC_OR_NOISE_NAME_REGEX.test(foldedName) ||
    NON_IMPORTER_B2B_NAME_REGEX.test(trimmed) ||
    NON_IMPORTER_B2B_NAME_REGEX.test(foldedName) ||
    GENERIC_PLACEHOLDER_PIN_REGEX.test(trimmed)
  ) {
    return true;
  }

  if (extraText && extraText.trim()) {
    if (EXTRA_TEXT_NON_IMPORTER_REGEX.test(extraText)) {
      return true;
    }
  }

  return false;
}

const PLACEHOLDER_CONTACT_NAMES = new Set([
  "executive contact",
  "decision maker",
  "key contact",
  "primary contact",
  "business contact",
  "contact",
  "contact us",
  "contact person",
  "n/a",
  "na",
  "none",
  "null",
  "nil",
  "undefined",
  "unknown",
  "tbd",
  "tba",
  "pending",
  "anonymous",
  "confidential",
  "private",
  "redacted",
  "hidden",
  "not available",
  "not disclosed",
  "admin",
  "administrator",
  "webmaster",
  "info",
  "information",
  "sales",
  "sales team",
  "sales department",
  "support",
  "customer service",
  "customer care",
  "customer support",
  "purchasing",
  "purchasing team",
  "purchasing department",
  "purchasing manager",
  "procurement",
  "procurement team",
  "import",
  "import manager",
  "import team",
  "buying team",
  "buyer",
  "management",
  "general manager",
  "owner",
  "director",
  "manager",
  "ceo",
  "coo",
  "cfo",
  "hr",
  "office",
  "staff",
  "team",
  "user",
  "test",
  "test user",
  "demo",
  "sample",
  "placeholder",
  "john doe",
  "jane doe",
  "mr",
  "ms",
  "mrs",
  "sir",
  "madam",
  "to whom it may concern",
]);

/**
 * Returns `true` if a contact `fullName` is empty, synthetic, a generic role label,
 * or a scraper placeholder (e.g. `"Executive Contact"`, `"N/A"`, `"Admin"`, `"Decision Maker"`).
 */
export function isPlaceholderContactName(name: string | null | undefined): boolean {
  if (!name) return true;
  const cleaned = foldUnicodePreservingNonLatin(name)
    .replace(/\s+/g, " ")
    .trim();

  if (cleaned.length < 2) return true;
  // Must contain at least one letter (Latin or Non-Latin)
  if (!/[a-z]/.test(cleaned) && !NON_LATIN_SCRIPT_REGEX.test(cleaned)) return true;

  const alphaOnly = cleaned.replace(/[._-]+/g, " ").replace(/\s+/g, " ").trim();
  if (PLACEHOLDER_CONTACT_NAMES.has(cleaned) || PLACEHOLDER_CONTACT_NAMES.has(alphaOnly)) {
    return true;
  }

  // Reject pure email addresses or URLs jammed into fullName
  if (cleaned.includes("@") || /^https?:\/\//i.test(cleaned)) return true;

  return false;
}

const MASKED_CONSIGNEE_REGEX =
  /^(?:masked|redacted|confidential|not\s+disclosed|undisclosed|not\s+available|n\/?a|none|unknown|private|withheld|hidden|available\s+on\s+request|click\s+to\s+view|as\s+per\s+b\/?l|same\s+as\s+(?:consignee|above|shipper)|notify\s+party|[*xX?.\-_\s]{2,})$/i;

const BANK_LC_REGEX =
  /\b(?:to\s+(?:the\s+)?order(?:\s+of)?|order\s+of|letter\s+of\s+credit|l\/c\b|bank|unibank|banque|banco|banca|banking|bdo\s+unibank|metrobank|landbank|chinabank|rcbc|maybank|cimb|public\s+bank|rhb\s+bank|hong\s+leong\s+bank|ambank|dbs\s+bank|ocbc|uob\s+bank|vietcombank|vietinbank|bidv|techcombank|sacombank|mbbank|vpbank|bank\s+mandiri|hsbc|standard\s+chartered|citibank|jpmorgan|bnp\s+paribas|mufg|smbc|mizuho|emirates\s+nbd|al\s+rajhi|kasikornbank|bangkok\s+bank|krungthai\s+bank)\b/i;

const CONSOLIDATOR_REGEX =
  /\b(?:nvocc|consolidator|consolidation|groupage|lcl\s+consol|ecu\s+worldwide|vanguard\s+logistics|shipco\s+transport|globelink|cwt\s+globelink|cargo\s+consol)\b/i;

const FORWARDER_BROKER_REGEX =
  /\b(?:dhl|kuehne\s*[+&]?\s*nagel|db\s+schenker|schenker|royal\s+cargo|gemadept|expeditors|nippon\s+express|yusen\s+logistics|dsv\s+(?:air|sea|ocean|solutions|global|transport|logistics)?|ceva\s+logistics|bollor[eé]\s+logistics|geodis|hellmann|dachser|agility\s+logistics|aramex|fedex|ups\s+(?:scs|supply\s+chain)|maersk|cma\s+cgm|hapag[- ]?lloyd|evergreen\s+marine|oocl|cosco\s+shipping|kintetsu\s+world\s+express|kerry\s+logistics|toll\s+global|sankyu|nissin\s+transport|logwin|jas\s+forwarding|mainfreight|rhenus|damco|transimex|sotrans|c\.?h\.?\s+robinson|flexport|savino\s+del\s+bene|seko\s+logistics|panalpina|sinotrans|cj\s+logistics|freight|logistics|forwarding|forwarders?|cargo|customs\s+broker(?:age)?|brokerage|shipping\s+(?:agency|line|services|corp|co|ltd)|maritime\s+(?:agency|services|transport)|air\s+express|clearing\s+(?:and|&)\s+forwarding|c\s*&\s*f\s+agent)\b/i;

/**
 * Classifies a raw Customs B/L consignee name into `BANK_LC`, `FORWARDER_BROKER`, `CONSOLIDATOR`, `MASKED`, or `IMPORTER`.
 * Prevents banks (L/C consignees) and freight forwarders from polluting `ExportEntity` as `PROVEN_BL` importers.
 */
export function classifyConsigneeRole(rawName: string | null | undefined): ConsigneeRole {
  if (!rawName || rawName.trim().length < 2) return "MASKED";
  const cleaned = foldUnicodePreservingNonLatin(rawName).replace(/\s+/g, " ").trim();
  if (!cleaned || cleaned.length < 2) return "MASKED";

  if (MASKED_CONSIGNEE_REGEX.test(cleaned)) return "MASKED";
  if (BANK_LC_REGEX.test(cleaned)) return "BANK_LC";
  if (CONSOLIDATOR_REGEX.test(cleaned)) return "CONSOLIDATOR";
  if (FORWARDER_BROKER_REGEX.test(cleaned)) return "FORWARDER_BROKER";

  return "IMPORTER";
}

/**
 * Longest-prefix-first dial-code table for strict cross-border phone validation fallback.
 */
const DIAL_CODE_ENTRIES: ReadonlyArray<{ prefix: string; countries: readonly string[] }> = [
  { prefix: "+971", countries: ["AE"] },
  { prefix: "+966", countries: ["SA"] },
  { prefix: "+973", countries: ["BH"] },
  { prefix: "+964", countries: ["IQ"] },
  { prefix: "+974", countries: ["QA"] },
  { prefix: "+965", countries: ["KW"] },
  { prefix: "+968", countries: ["OM"] },
  { prefix: "+886", countries: ["TW"] },
  { prefix: "+880", countries: ["BD"] },
  { prefix: "+856", countries: ["LA"] },
  { prefix: "+855", countries: ["KH"] },
  { prefix: "+852", countries: ["HK"] },
  { prefix: "+358", countries: ["FI"] },
  { prefix: "+234", countries: ["NG"] },
  { prefix: "+95", countries: ["MM"] },
  { prefix: "+92", countries: ["PK"] },
  { prefix: "+91", countries: ["IN"] },
  { prefix: "+86", countries: ["CN"] },
  { prefix: "+84", countries: ["VN"] },
  { prefix: "+82", countries: ["KR"] },
  { prefix: "+81", countries: ["JP"] },
  { prefix: "+66", countries: ["TH"] },
  { prefix: "+65", countries: ["SG"] },
  { prefix: "+64", countries: ["NZ"] },
  { prefix: "+63", countries: ["PH"] },
  { prefix: "+62", countries: ["ID"] },
  { prefix: "+61", countries: ["AU"] },
  { prefix: "+60", countries: ["MY"] },
  { prefix: "+49", countries: ["DE"] },
  { prefix: "+47", countries: ["NO"] },
  { prefix: "+45", countries: ["DK"] },
  { prefix: "+44", countries: ["GB"] },
  { prefix: "+33", countries: ["FR"] },
  { prefix: "+31", countries: ["NL"] },
  { prefix: "+7", countries: ["RU", "KZ"] },
  { prefix: "+1", countries: ["US", "CA"] },
];

/**
 * Genuine national ccTLDs (excluding global vanity ccTLDs like `.io`, `.ai`, `.co`, `.me`, `.tv`).
 */
const STRICT_NATIONAL_CCTLD_TO_ISO: Readonly<Record<string, string>> = {
  th: "TH",
  ph: "PH",
  my: "MY",
  sg: "SG",
  vn: "VN",
  id: "ID",
  ae: "AE",
  sa: "SA",
  jp: "JP",
  au: "AU",
  uk: "GB",
  gb: "GB",
  tw: "TW",
  fr: "FR",
  de: "DE",
  no: "NO",
  fi: "FI",
  dk: "DK",
  nl: "NL",
  ng: "NG",
  in: "IN",
  cn: "CN",
  kr: "KR",
  hk: "HK",
  nz: "NZ",
  kh: "KH",
  la: "LA",
  mm: "MM",
  bd: "BD",
  pk: "PK",
  iq: "IQ",
  bh: "BH",
  qa: "QA",
  kw: "KW",
  om: "OM",
  ru: "RU",
  ua: "UA",
  za: "ZA",
  br: "BR",
  mx: "MX",
};

const THAILAND_DOMESTIC_ADDRESS_REGEX =
  /[\u0e00-\u0e7f]|\b(?:thailand|bangkok|krung\s*thep|pathum\s*thani|nonthaburi|samut\s*prakan|chonburi|chiang\s*mai|phuket|rayong|samut\s*sakhon|ayutthaya|nakhon\s*pathom|khon\s*kaen|hat\s*yai|pattaya|sukhumvit|silom|sathorn|ratchada|lat\s*phrao|bang\s*na|bang\s*kapi|chatuchak|huai\s*khwang|don\s*mueang)\b/i;

const COUNTRY_ADDRESS_PATTERNS: Readonly<Record<string, RegExp>> = {
  PH: /\b(?:philippines|manila|metro\s+manila|makati|quezon\s*city|quezon|caloocan|pasig|taguig|cebu|davao|mandaluyong|paranaque|pasay|marikina|las\s+pinas|alabang|bgc|ortigas|binondo|cavite|laguna|bulacan|ncr)\b/i,
  VN: /\b(?:vietnam|viet\s+nam|ho\s+chi\s+minh|hcmc|saigon|ha\s+noi|hanoi|da\s+nang|binh\s+duong|dong\s+nai|hai\s+phong|can\s+tho|quan\s+\d+|phuong)\b/i,
  MY: /\b(?:malaysia|kuala\s+lumpur|selangor|petaling\s+jaya|johor|penang|pulau\s+pinang|puchong|subang\s+jaya|shah\s+alam|klang|cheras|ampang|cyberjaya|putrajaya|melaka|malacca|ipoh|perak|sabah|sarawak|kuching|kota\s+kinabalu)\b/i,
  SG: /\b(?:singapore|jurong|tuas|woodlands|tampines|changi|orchard|ubi|bedok|ang\s+mo\s+kio|bukit\s+merah|kallang|geylang|toa\s+payoh|yishun|serangoon)\b/i,
  ID: /\b(?:indonesia|jakarta|dki\s+jakarta|surabaya|bandung|medan|bekasi|tangerang|depok|semarang|makassar|palembang|batam|bali|denpasar|bogor|cikarang|karawang|jawa\s+(?:barat|timur|tengah))\b/i,
  AE: /\b(?:united\s+arab\s+emirates|uae|u\.a\.e|dubai|abu\s+dhabi|sharjah|ajman|ras\s+al\s+khaimah|fujairah|umm\s+al\s+quwain|jebel\s+ali|deira|bur\s+dubai|al\s+quoz|business\s+bay)\b|دبي|الإمارات|الشارقة|أبوظبي/i,
  SA: /\b(?:saudi\s+arabia|saudi|ksa|riyadh|jeddah|dammam|khobar|al\s+khobar|makkah|mecca|madinah|medina|jubail|yanbu|abha|tabuk)\b|الرياض|جدة|السعودية|الدمام|الخبر/i,
  JP: /\b(?:japan|tokyo|osaka|yokohama|nagoya|fukuoka|sapporo|kobe|kyoto|chiba|saitama|kanagawa|shibuya|shinjuku|minato)\b|日本|東京|大阪|横浜|名古屋|福岡|京都|神戸/i,
  AU: /\b(?:australia|sydney|melbourne|brisbane|perth|adelaide|canberra|gold\s+coast|hobart|darwin|new\s+south\s+wales|victoria|queensland|nsw|vic|qld)\b/i,
  GB: /\b(?:united\s+kingdom|uk|u\.k\.|england|scotland|wales|northern\s+ireland|london|manchester|birmingham|leeds|glasgow|liverpool|bristol|edinburgh|leicester|sheffield|surrey|kent|essex|middlesex)\b/i,
  TW: /\b(?:taiwan|taipei|new\s+taipei|taichung|kaohsiung|tainan|taoyuan|hsinchu)\b|台灣|臺灣|台北|臺北|新北|台中|臺中|高雄|桃園|台南/i,
  US: /\b(?:united\s+states|usa|u\.s\.a\.|california|los\s+angeles|new\s+york|texas|florida|illinois|new\s+jersey|chicago|miami|houston|dallas|san\s+francisco|seattle|atlanta|boston)\b/i,
  NG: /\b(?:nigeria|lagos|abuja|kano|ibadan|port\s+harcourt|ikeja|lekki|victoria\s+island|apapa|surulere|onitsha|aba)\b/i,
  FR: /\b(?:france|paris|lyon|marseille|toulouse|nice|nantes|bordeaux|lille|strasbourg|ile-de-france|cedex)\b/i,
  NO: /\b(?:norway|norge|oslo|bergen|trondheim|stavanger|drammen|kristiansand|tromso)\b/i,
  FI: /\b(?:finland|suomi|helsinki|espoo|tampere|vantaa|oulu|turku)\b/i,
  DE: /\b(?:germany|deutschland|berlin|munich|munchen|hamburg|frankfurt|cologne|koln|dusseldorf|stuttgart)\b/i,
  DK: /\b(?:denmark|danmark|copenhagen|kobenhavn|aarhus|odense|aalborg)\b/i,
  IN: /\b(?:india|mumbai|delhi|new\s+delhi|bengaluru|bangalore|chennai|hyderabad|kolkata|pune|ahmedabad|maharashtra|gujarat|karnataka|tamil\s+nadu)\b/i,
  CN: /\b(?:china|shanghai|beijing|guangzhou|shenzhen|hangzhou|yiwu|chengdu|nanjing)\b|中国|上海|北京|广州|深圳/i,
  KR: /\b(?:south\s+korea|korea|seoul|busan|incheon|daegu|gyeonggi)\b|대한민국|서울|부산/i,
  HK: /\b(?:hong\s+kong|kowloon|tsim\s+sha\s+tsui|causeway\s+bay|new\s+territories)\b|香港/i,
  KH: /\b(?:cambodia|phnom\s+penh|siem\s+reap|sihanoukville)\b/i,
  LA: /\b(?:laos|lao\s+pdr|vientiane|luang\s+prabang|pakse|savannakhet)\b/i,
  MM: /\b(?:myanmar|burma|yangon|mandalay|naypyidaw)\b/i,
  IQ: /\b(?:iraq|baghdad|basra|erbil|mosul|sulaymaniyah)\b|العراق|بغداد/i,
  BH: /\b(?:bahrain|manama|muharraq|riffa)\b|البحرين|المنامة/i,
  BD: /\b(?:bangladesh|dhaka|chittagong|chattogram|sylhet|gazipur)\b/i,
  RU: /\b(?:russia|russian\s+federation|moscow|saint\s+petersburg|novosibirsk|yekaterinburg)\b/i,
  TH: THAILAND_DOMESTIC_ADDRESS_REGEX,
};

const B2C_SUPPORT_CONTACT_REGEX =
  /\b(?:customer\s*(?:care|service|support|hotline)|consumer\s*(?:care|service|support|hotline)|parent\s*(?:care|support|hotline)|care\s*hotline|helpline|help\s*desk|after[- ]?sales\s*support)\b/i;

const B2C_SUPPORT_EMAIL_LOCAL_REGEX =
  /^(?:customercare|customerservice|customersupport|consumer|consumercare|careline|parentcare|helpline|helpdesk|support|cusser)$/i;

/**
 * Returns `true` if a contact represents a B2C consumer/parent support hotline or customer care desk
 * rather than a B2B commercial/procurement buyer (so it is downgraded from `COMMERCIAL` -> `SUPPORT`).
 */
export function isB2cSupportContact(contact: {
  fullName?: string | null;
  jobTitle?: string | null;
  email?: string | null;
}): boolean {
  const nameOrTitle = `${contact.fullName ?? ""} ${contact.jobTitle ?? ""}`.trim();
  if (nameOrTitle && B2C_SUPPORT_CONTACT_REGEX.test(nameOrTitle)) {
    return true;
  }
  const email = (contact.email ?? "").trim().toLowerCase();
  const atIdx = email.indexOf("@");
  if (atIdx > 0) {
    const localCompact = email.slice(0, atIdx).replace(/[._-]+/g, "");
    if (B2C_SUPPORT_EMAIL_LOCAL_REGEX.test(localCompact)) {
      return true;
    }
  }
  return false;
}

/**
 * Returns `true` if an address string contains a building/street number or unit/floor marker
 * (ignoring trailing postal codes such as `Singapore 639598`).
 */
export function hasStreetOrUnitNumber(addr: string | null | undefined): boolean {
  const trimmed = (addr ?? "").trim();
  if (!trimmed) return false;
  const withoutPostal = trimmed
    .replace(/\b(?:singapore|sg)\s+\d{5,6}\b/gi, "")
    .replace(/\b\d{5,6}\b$/g, "")
    .trim();
  if (
    /(?:#\d|\b(?:no\.?|blk\.?|block|lot|unit|suite|level|flr|floor)\s*\d)/i.test(withoutPostal)
  ) {
    return true;
  }
  if (/(?:^|,\s*)\d+[a-z]?(?:-\d+)?\s+[a-z]/i.test(withoutPostal)) {
    return true;
  }
  return false;
}

/**
 * Address Precision Guard: returns `true` if `existingAddr` is more specific (has street/unit numbers
 * or is a longer postal-coded address) than a street-name-only `incomingAddr` (e.g. ACRA street-only
 * `"PIONEER ROAD, Singapore 639598"` trying to overwrite `"118 Pioneer Road, Singapore 639598"`).
 */
export function shouldPreserveExistingAddressOverCoarser(
  existingAddr: string | null | undefined,
  incomingAddr: string | null | undefined
): boolean {
  const ex = (existingAddr ?? "").trim();
  const inc = (incomingAddr ?? "").trim();
  if (!ex || !inc) return false;

  const exHasStreetNum = hasStreetOrUnitNumber(ex);
  const incHasStreetNum = hasStreetOrUnitNumber(inc);

  if (exHasStreetNum && !incHasStreetNum) {
    return true;
  }
  const exHasPostal = /\b\d{5,6}\b/.test(ex);
  if (exHasPostal && !incHasStreetNum && ex.length > inc.length) {
    return true;
  }
  return false;
}

/**
 * Extracts digits-only WhatsApp number ONLY when `libphonenumber-js/max` classifies the number as
 * `MOBILE` (or `FIXED_LINE_OR_MOBILE` when `explicitlyLabeledWhatsapp === true`).
 * NEVER returns fixed landlines (e.g. `+65 6xxx`, `+60 3xxx`, `+971 4xxx`).
 */
export function extractMobileWhatsappDigits(
  rawPhone: string | null | undefined,
  countryCode?: string | null,
  explicitlyLabeledWhatsapp: boolean = false
): string | null {
  if (!rawPhone || !rawPhone.trim()) return null;
  const trimmed = rawPhone.trim();
  const target = countryCode?.trim().toUpperCase() || undefined;

  try {
    const parsed = trimmed.startsWith("+")
      ? parsePhoneNumberFromString(trimmed)
      : parsePhoneNumberFromString(trimmed, target as CountryCode | undefined);

    if (!parsed || !parsed.isValid()) return null;
    const detectedCountry = parsed.country ? String(parsed.country).toUpperCase() : null;
    if (target && detectedCountry && detectedCountry !== target) {
      return null;
    }

    const phoneType = parsed.getType();
    if (phoneType === "MOBILE") {
      return parsed.number.replace(/\D/g, "");
    }
    if (phoneType === "FIXED_LINE_OR_MOBILE" && explicitlyLabeledWhatsapp) {
      return parsed.number.replace(/\D/g, "");
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Validates and formats a phone string into strict E.164 (`+...`) + mobile-only `whatsappDigits`
 * using `libphonenumber-js/max`, verifying country consistency with `countryCode`.
 * Fixed landlines return `whatsappDigits: null` so dead `wa.me/` links are never created.
 */
export function normalizePhoneE164(
  rawPhone: string | null | undefined,
  countryCode?: string | null,
  options?: { explicitlyLabeledWhatsapp?: boolean }
): {
  e164: string;
  whatsappDigits: string | null;
  detectedCountry: string | null;
  phoneType: string | null;
} | null {
  if (!rawPhone || !rawPhone.trim()) return null;
  const trimmed = rawPhone.trim();
  const target = countryCode?.trim().toUpperCase() || undefined;

  try {
    const parsed = trimmed.startsWith("+")
      ? parsePhoneNumberFromString(trimmed)
      : parsePhoneNumberFromString(trimmed, target as CountryCode | undefined);

    if (!parsed || !parsed.isValid()) return null;
    const detectedCountry = parsed.country ? String(parsed.country).toUpperCase() : null;
    if (target && detectedCountry && detectedCountry !== target) {
      return null;
    }
    const e164 = parsed.number;
    const phoneType = parsed.getType() ?? null;
    const whatsappDigits =
      phoneType === "MOBILE" ||
      (phoneType === "FIXED_LINE_OR_MOBILE" && Boolean(options?.explicitlyLabeledWhatsapp))
        ? e164.replace(/\D/g, "")
        : null;
    return {
      e164,
      whatsappDigits,
      detectedCountry,
      phoneType,
    };
  } catch {
    return null;
  }
}

/**
 * Resolves the country implied by an international phone number (`+...`), or `null` if unknown/local.
 */
function detectPhoneCountries(phone: string): string[] | null {
  const trimmed = phone.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith("+")) {
    try {
      const parsed = parsePhoneNumberFromString(trimmed);
      if (parsed?.country) {
        return [String(parsed.country).toUpperCase()];
      }
    } catch {
      // Fall through to dial-prefix table
    }

    const compact = trimmed.replace(/[\s\-().]/g, "");
    for (const entry of DIAL_CODE_ENTRIES) {
      if (compact.startsWith(entry.prefix)) {
        return [...entry.countries];
      }
    }
  }
  return null;
}

/**
 * Strictly verifies that `{ address, phone, website }` are consistent with `countryCode`:
 * 1. Rejects `+66` / Thailand domestic addresses / `.co.th` / `.th` websites whenever targeting a foreign country (`countryCode !== "TH"`).
 * 2. Rejects cross-border phone dial codes (e.g. `+971` UAE leaking into `SA`) via `libphonenumber-js` + dial-code table.
 * 3. Rejects mismatched country subdomains (`ae.awarid.com` in `SA`) and mismatched national ccTLDs (`foo.com.my` in `SG`).
 * 4. Requires positive location confirmation from `address` (if present), or from `phone`/`website` ccTLD when `address` is omitted.
 */
export function isLocationStrictlyInCountry(
  countryCode: string,
  location: LocationCheckInput
): boolean {
  const target = (countryCode || "").trim().toUpperCase();
  if (!target || target.length !== 2) return false;

  const cfg = getCountryConfig(target);
  const rawAddr = (location.address || "").trim();
  const rawPhone = (location.phone || "").trim();
  const rawWebsite = (location.website || "").trim();

  if (!rawAddr && !rawPhone && !rawWebsite) return false;

  let confirmedByPhone = false;
  let confirmedByWebsite = false;

  // 1. Phone international prefix check
  if (rawPhone) {
    const phoneCountries = detectPhoneCountries(rawPhone);
    if (phoneCountries) {
      if (!phoneCountries.includes(target)) {
        return false;
      }
      confirmedByPhone = true;
    }
  }

  // 2. Website subdomain & national ccTLD consistency check
  if (rawWebsite) {
    const parsedHost = parseRegistrableHost(rawWebsite);
    const host = parsedHost.hostname;
    if (host) {
      // Country subdomain check (e.g. `ae.awarid.com` or `th.brand.com`)
      const subMatch = /^([a-z]{2})\./.exec(host);
      if (subMatch) {
        const subIso = STRICT_NATIONAL_CCTLD_TO_ISO[subMatch[1]];
        if (subIso && subIso !== target) {
          return false;
        }
        if (subIso === target) {
          confirmedByWebsite = true;
        }
      }

      // National ccTLD check (e.g. `.co.th`, `.th`, `.com.my`, `.ae`, `.sa`)
      const parts = host.split(".");
      const tld = parts[parts.length - 1];
      const tldIso = STRICT_NATIONAL_CCTLD_TO_ISO[tld];
      if (tldIso) {
        if (tldIso !== target) {
          return false;
        }
        confirmedByWebsite = true;
      }
    }
  }

  // 3. Address check
  if (rawAddr) {
    const foldedAddr = foldUnicodePreservingNonLatin(rawAddr);

    // Hard reject Thailand domestic addresses when targeting any foreign country
    if (target !== "TH" && (THAILAND_DOMESTIC_ADDRESS_REGEX.test(rawAddr) || THAILAND_DOMESTIC_ADDRESS_REGEX.test(foldedAddr))) {
      return false;
    }

    const targetRegex = COUNTRY_ADDRESS_PATTERNS[target];
    const matchesTarget =
      foldedAddr.includes(cfg.name.toLowerCase()) ||
      foldedAddr.includes(cfg.majorCity.toLowerCase()) ||
      (targetRegex ? targetRegex.test(rawAddr) || targetRegex.test(foldedAddr) : false);

    if (matchesTarget) {
      return true;
    }

    // Address was explicitly provided, did NOT match target country -> reject
    return false;
  }

  // 4. Address omitted: require explicit confirmation from matching international phone or national ccTLD
  return confirmedByPhone || confirmedByWebsite;
}
