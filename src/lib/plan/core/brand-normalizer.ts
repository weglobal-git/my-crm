/**
 * Pure, zero-DB brand normalization, word-boundary Thai cosmetic brand extraction,
 * and hardened HS6 cosmetic product classification.
 * ZERO `import "server-only"`.
 */

/**
 * Generic cosmetic, ingredient, and retail noise tokens that MUST NEVER be stored as a standalone `normalizedBrand`.
 */
export const GENERIC_BRAND_STOPWORDS: ReadonlySet<string> = new Set([
  // Required core stopwords
  "spa",
  "bio",
  "natural",
  "milk",
  "gold",
  "care",
  "skin",
  "hair",
  "body",
  "beauty",
  "cream",
  "pure",
  "white",
  "thai",
  "thailand",
  "herbal",
  "organic",
  "salon",
  "pro",
  "plus",
  "official",
  "store",
  "shop",
  // Additional generic cosmetic / product / retail filler tokens
  "cosmetic",
  "cosmetics",
  "skincare",
  "haircare",
  "bodycare",
  "personal",
  "health",
  "soap",
  "scrub",
  "salt",
  "shampoo",
  "conditioner",
  "lotion",
  "serum",
  "mask",
  "gel",
  "oil",
  "foam",
  "wash",
  "mist",
  "spray",
  "powder",
  "balm",
  "essence",
  "toner",
  "cleanser",
  "whitening",
  "brightening",
  "moisturizing",
  "hydrating",
  "collagen",
  "vitamin",
  "keratin",
  "glutathione",
  "gluta",
  "aloe",
  "vera",
  "goat",
  "snail",
  "honey",
  "coconut",
  "tamarind",
  "turmeric",
  "ginger",
  "herb",
  "herbs",
  "fresh",
  "soft",
  "smooth",
  "glow",
  "extra",
  "super",
  "ultra",
  "max",
  "mini",
  "new",
  "original",
  "classic",
  "premium",
  "luxury",
  "professional",
  "mall",
  "mart",
  "market",
  "global",
  "trading",
  "international",
  "import",
  "export",
  "wholesale",
  "distributor",
  "distribution",
  "supply",
  "supplies",
  "company",
  "brand",
  "brands",
  "product",
  "products",
  "collection",
  "series",
  "line",
  "set",
  "pack",
  "refill",
  "made",
  "none",
  "null",
  "unknown",
  "other",
  "generic",
  "unbranded",
  "nobrand",
  "oem",
  "odm",
  "flagship",
  "outlet",
  "online",
  "direct",
  "pharma",
  "clinic",
]);

/**
 * Canonical brand alias map (keys are lowercase diacritic-folded variants -> canonical `normalizedBrand` key).
 */
export const BRAND_ALIAS_MAP: Readonly<Record<string, string>> = Object.freeze({
  "a bonne": "a bonne",
  abonne: "a bonne",
  "a bonnee": "a bonne",
  "a bonne spa": "a bonne",
  "abonne spa": "a bonne",
  yoko: "yoko",
  "yoko spa": "yoko",
  lolane: "lolane",
  "lolane natura": "lolane",
  "lolane pixxel": "lolane",
  "lolane intense care": "lolane",
  "cathy doll": "cathy doll",
  cathydoll: "cathy doll",
  "snail white": "snail white",
  snailwhite: "snail white",
  "namu life": "snail white",
  "namu life snailwhite": "snail white",
  "namu life snail white": "snail white",
  srichand: "srichand",
  "sri chand": "srichand",
  karmart: "karmart",
  karmarts: "karmart",
  mistine: "mistine",
  "bio woman": "bio woman",
  biowoman: "bio woman",
  khaokho: "khaokho talaypu",
  "khaokho talaypu": "khaokho talaypu",
  "khao kho": "khaokho talaypu",
  "khao kho talaypu": "khaokho talaypu",
  "smooth e": "smooth e",
  smoothe: "smooth e",
  abhaibhubejhr: "abhaibhubejhr",
  abhai: "abhaibhubejhr",
  "julas herb": "julas herb",
  "jula s herb": "julas herb",
  julaherb: "julas herb",
  rojukiss: "rojukiss",
  "babi mild": "babi mild",
  babimild: "babi mild",
  "madame heng": "madame heng",
  madameheng: "madame heng",
  "madam heng": "madame heng",
  bennett: "bennett",
  bennet: "bennett",
  citra: "citra",
  sunsilk: "sunsilk",
  nami: "nami",
  "nami i m fresh": "nami",
  "nami make up pro": "nami",
  smooto: "smooto",
  "smooto japan": "smooto",
  mizumi: "mizumi",
  "4u2": "4u2",
  "4u2 cosmetics": "4u2",
  "cute press": "cute press",
  cutepress: "cute press",
  "oriental princess": "oriental princess",
  orientalprincess: "oriental princess",
  "beauty buffet": "beauty buffet",
  beautybuffet: "beauty buffet",
  scentio: "scentio",
  "beauty buffet scentio": "scentio",
  dentiste: "dentiste",
  "dentiste plus white": "dentiste",
  tepthai: "tepthai",
  "tep thai": "tepthai",
  "twin lotus": "twin lotus",
  twinlotus: "twin lotus",
  "dok bua ku": "dok bua ku",
  dokbuaku: "dok bua ku",
  "grace deodorant": "grace deodorant",
  "grace crystal": "grace deodorant",
  krystal: "krystal",
  bhaesaj: "bhaesaj",
  "baby bright": "baby bright",
  babybright: "baby bright",
  nongnaka: "nongnaka",
  sivanna: "sivanna",
  "sivanna colors": "sivanna",
  odbo: "odbo",
  farger: "farger",
  berina: "berina",
  carebeau: "carebeau",
  "care beau": "carebeau",
  "just modern": "just modern",
  justmodern: "just modern",
  cruset: "cruset",
  dcash: "dcash",
  "d cash": "dcash",
  nigao: "nigao",
  dipso: "dipso",
  audace: "audace",
  bergamot: "bergamot",
  kokliang: "kokliang",
  "kok liang": "kokliang",
  poompuksa: "poompuksa",
  "poom puksa": "poompuksa",
  supaporn: "supaporn",
  isme: "isme",
  rasyan: "rasyan",
  "isme rasyan": "isme rasyan",
  "k brothers": "k brothers",
  kbrothers: "k brothers",
  jam: "jam",
  "jam soap": "jam",
  bumebime: "bumebime",
  "gluta wink": "gluta wink",
  glutawink: "gluta wink",
  "wink white": "wink white",
  winkwhite: "wink white",
  taoyeablok: "taoyeablok",
  "tao yeab lok": "taoyeablok",
  browit: "browit",
  "browit by nongchat": "browit",
  mille: "mille",
  "mille beaute": "mille",
  in2it: "in2it",
  "in 2 it": "in2it",
  sb: "sb interlab",
  "sb interlab": "sb interlab",
});

const TRAILING_STORE_NOISE_REGEX =
  /\s+(?:official\s+store|official\s+shop|flagship\s+store|official|store|shop|cosmetics?|beauty|thailand|thai|mall)$/i;

function foldLatinDiacriticsPreservingScripts(input: string): string {
  return input
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[đð]/gi, "d")
    .normalize("NFC");
}

function cleanBrandTokenString(raw: string): string {
  return foldLatinDiacriticsPreservingScripts(raw)
    .toLowerCase()
    .replace(/[™®©]/g, " ")
    // Collapse possessive apostrophes (`Jula's` -> `Julas`, `A Bonne'` -> `A Bonne`)
    .replace(/([a-z0-9])['’`´]s\b/g, "$1s")
    .replace(/['’`´]/g, "")
    .replace(/[^a-z0-9\u0600-\u06ff\u0e00-\u0e7f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function hasNonLatinScript(text: string): boolean {
  return /[\u0600-\u06ff\u0e00-\u0e7f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af]/.test(text);
}

/**
 * Normalizes a brand name into a canonical `normalizedBrand` key.
 * Returns `null` if the input is empty, a generic stopword (or entirely composed of stopwords),
 * or shorter than 3 characters (unless explicitly mapped in `BRAND_ALIAS_MAP` or CJK >= 2 chars).
 */
export function normalizeBrandKey(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = cleanBrandTokenString(raw);
  if (!cleaned) return null;

  // 1. Direct alias map match (including explicit short aliases like "sb", "jam", "4u2")
  if (BRAND_ALIAS_MAP[cleaned]) return BRAND_ALIAS_MAP[cleaned];
  const collapsed = cleaned.replace(/\s+/g, "");
  if (BRAND_ALIAS_MAP[collapsed]) return BRAND_ALIAS_MAP[collapsed];

  // 2. Strip trailing store/retail noise (e.g. "Carebeau Official Store" -> "carebeau")
  let trimmedNoise = cleaned;
  let prev = "";
  while (trimmedNoise !== prev) {
    prev = trimmedNoise;
    trimmedNoise = trimmedNoise.replace(TRAILING_STORE_NOISE_REGEX, "").trim();
  }
  if (trimmedNoise) {
    if (BRAND_ALIAS_MAP[trimmedNoise]) return BRAND_ALIAS_MAP[trimmedNoise];
    const trimmedCollapsed = trimmedNoise.replace(/\s+/g, "");
    if (BRAND_ALIAS_MAP[trimmedCollapsed]) return BRAND_ALIAS_MAP[trimmedCollapsed];
  }

  const candidate = trimmedNoise || cleaned;

  // 3. Reject generic stopwords (single token or all tokens are stopwords)
  if (GENERIC_BRAND_STOPWORDS.has(candidate)) return null;
  const tokens = candidate.split(" ").filter(Boolean);
  if (tokens.length === 0) return null;
  if (tokens.every((t) => GENERIC_BRAND_STOPWORDS.has(t))) return null;

  // 4. Reject too-short tokens (< 3 non-space chars for Latin; < 2 for Non-Latin CJK/Thai/Arabic)
  const compactLen = candidate.replace(/\s+/g, "").length;
  const minLen = hasNonLatinScript(candidate) ? 2 : 3;
  if (compactLen < minLen) return null;

  return candidate.slice(0, 60);
}

interface CuratedBrandPattern {
  brandKey: string;
  regex: RegExp;
}

/**
 * Curated Thai cosmetic brand patterns — strictly word-boundary anchored (`(?<![a-z0-9])...(?![a-z0-9])`).
 * NEVER uses unanchored `.includes()`.
 */
export const THAI_COSMETIC_BRAND_PATTERNS: readonly CuratedBrandPattern[] = [
  { brandKey: "a bonne", regex: /(?<![a-z0-9])a[\s-]*bonne['’e]?(?![a-z0-9])/i },
  { brandKey: "yoko", regex: /(?<![a-z0-9])yoko(?![a-z0-9])/i },
  { brandKey: "lolane", regex: /(?<![a-z0-9])lolane(?![a-z0-9])/i },
  { brandKey: "cathy doll", regex: /(?<![a-z0-9])cathy[\s-]*doll(?![a-z0-9])/i },
  { brandKey: "snail white", regex: /(?<![a-z0-9])(?:namu\s+life\s+)?snail[\s-]*white(?![a-z0-9])/i },
  { brandKey: "srichand", regex: /(?<![a-z0-9])sri[\s-]*chand(?![a-z0-9])/i },
  { brandKey: "karmart", regex: /(?<![a-z0-9])karmarts?(?![a-z0-9])/i },
  { brandKey: "mistine", regex: /(?<![a-z0-9])mistine(?![a-z0-9])/i },
  { brandKey: "bio woman", regex: /(?<![a-z0-9])bio[\s-]*woman(?![a-z0-9])/i },
  { brandKey: "khaokho talaypu", regex: /(?<![a-z0-9])khao[\s-]*kho(?:\s+talaypu)?(?![a-z0-9])/i },
  { brandKey: "smooth e", regex: /(?<![a-z0-9])smooth[\s-]+e(?![a-z0-9])/i },
  { brandKey: "abhaibhubejhr", regex: /(?<![a-z0-9])abhaibhubejhr(?![a-z0-9])/i },
  { brandKey: "julas herb", regex: /(?<![a-z0-9])jula['’]?s[\s-]*herb(?![a-z0-9])/i },
  { brandKey: "rojukiss", regex: /(?<![a-z0-9])rojukiss(?![a-z0-9])/i },
  { brandKey: "babi mild", regex: /(?<![a-z0-9])babi[\s-]*mild(?![a-z0-9])/i },
  { brandKey: "madame heng", regex: /(?<![a-z0-9])madame?[\s-]+heng(?![a-z0-9])/i },
  { brandKey: "bennett", regex: /(?<![a-z0-9])bennett(?![a-z0-9])/i },
  { brandKey: "citra", regex: /(?<![a-z0-9])citra(?![a-z0-9])/i },
  { brandKey: "sunsilk", regex: /(?<![a-z0-9])sunsilk(?![a-z0-9])/i },
  { brandKey: "nami", regex: /(?<![a-z0-9])nami(?![a-z0-9])/i },
  { brandKey: "smooto", regex: /(?<![a-z0-9])smooto(?![a-z0-9])/i },
  { brandKey: "mizumi", regex: /(?<![a-z0-9])mizumi(?![a-z0-9])/i },
  { brandKey: "4u2", regex: /(?<![a-z0-9])4u2(?![a-z0-9])/i },
  { brandKey: "cute press", regex: /(?<![a-z0-9])cute[\s-]*press(?![a-z0-9])/i },
  { brandKey: "oriental princess", regex: /(?<![a-z0-9])oriental[\s-]+princess(?![a-z0-9])/i },
  { brandKey: "beauty buffet", regex: /(?<![a-z0-9])beauty[\s-]+buffet(?![a-z0-9])/i },
  { brandKey: "scentio", regex: /(?<![a-z0-9])scentio(?![a-z0-9])/i },
  { brandKey: "dentiste", regex: /(?<![a-z0-9])dentiste['’]?(?![a-z0-9])/i },
  { brandKey: "tepthai", regex: /(?<![a-z0-9])tep[\s-]*thai(?![a-z0-9])/i },
  { brandKey: "twin lotus", regex: /(?<![a-z0-9])twin[\s-]+lotus(?![a-z0-9])/i },
  { brandKey: "dok bua ku", regex: /(?<![a-z0-9])dok[\s-]*bua[\s-]*ku(?![a-z0-9])/i },
  {
    brandKey: "grace deodorant",
    regex: /(?<![a-z0-9])grace\s+(?:deodorant|crystal|alum|natural\s+mineral)(?![a-z0-9])/i,
  },
  { brandKey: "krystal", regex: /(?<![a-z0-9])krystal(?![a-z0-9])/i },
  { brandKey: "bhaesaj", regex: /(?<![a-z0-9])bhaesaj(?![a-z0-9])/i },
  { brandKey: "baby bright", regex: /(?<![a-z0-9])baby[\s-]+bright(?![a-z0-9])/i },
  { brandKey: "nongnaka", regex: /(?<![a-z0-9])nongnaka(?![a-z0-9])/i },
  { brandKey: "sivanna", regex: /(?<![a-z0-9])sivanna(?![a-z0-9])/i },
  { brandKey: "odbo", regex: /(?<![a-z0-9])odbo(?![a-z0-9])/i },
  { brandKey: "farger", regex: /(?<![a-z0-9])farger(?![a-z0-9])/i },
  { brandKey: "berina", regex: /(?<![a-z0-9])berina(?![a-z0-9])/i },
  { brandKey: "carebeau", regex: /(?<![a-z0-9])care[\s-]*beau(?![a-z0-9])/i },
  { brandKey: "just modern", regex: /(?<![a-z0-9])just[\s-]+modern(?![a-z0-9])/i },
  { brandKey: "cruset", regex: /(?<![a-z0-9])cruset(?![a-z0-9])/i },
  { brandKey: "dcash", regex: /(?<![a-z0-9])d[\s-]?cash(?![a-z0-9])/i },
  { brandKey: "nigao", regex: /(?<![a-z0-9])nigao(?![a-z0-9])/i },
  { brandKey: "dipso", regex: /(?<![a-z0-9])dipso(?![a-z0-9])/i },
  { brandKey: "audace", regex: /(?<![a-z0-9])audace(?![a-z0-9])/i },
  {
    // Strictly match Thai Bergamot hair-care brand phrasing (avoid Bergamot scent/ingredient in Western perfumes/lotions/wipes)
    brandKey: "bergamot",
    regex:
      /(?:^|(?<![a-z0-9]))bergamot\s+(?:the\s+original|original|extra\s+delicate|detoxify|hair\s*(?:tonic|treatment|fall|lotion|serum|shampoo|conditioner)|anti[-\s]*hair[-\s]*fall|herb(?:al)?\s+shampoo)(?![a-z0-9])/i,
  },
  { brandKey: "kokliang", regex: /(?<![a-z0-9])kok[\s-]*liang(?![a-z0-9])/i },
  { brandKey: "poompuksa", regex: /(?<![a-z0-9])poom[\s-]*puksa(?![a-z0-9])/i },
  { brandKey: "supaporn", regex: /(?<![a-z0-9])supaporn(?![a-z0-9])/i },
  { brandKey: "isme", regex: /(?<![a-z0-9])isme(?![a-z0-9])/i },
  { brandKey: "rasyan", regex: /(?<![a-z0-9])rasyan(?![a-z0-9])/i },
  { brandKey: "k brothers", regex: /(?<![a-z0-9])k\.?\s*brothers(?![a-z0-9])/i },
  {
    // Strictly match Thai Jam Soap brand phrasing (avoid Bahasa Melayu "48 JAM" = 48 hours and Western/K-beauty "Lip Jam" / fruit jam)
    brandKey: "jam",
    regex:
      /(?<![a-z0-9])jam\s+(?:rice\s*milk|gluta|collagen|turmeric|tamarind|goat\s*milk|galangal|mangosteen|herbal|thai|soap)(?![a-z0-9])/i,
  },
  { brandKey: "bumebime", regex: /(?<![a-z0-9])bumebime(?![a-z0-9])/i },
  { brandKey: "gluta wink", regex: /(?<![a-z0-9])gluta[\s-]*wink(?![a-z0-9])/i },
  { brandKey: "wink white", regex: /(?<![a-z0-9])wink[\s-]*white(?![a-z0-9])/i },
  { brandKey: "taoyeablok", regex: /(?<![a-z0-9])tao[\s-]*yeab[\s-]*lok(?![a-z0-9])/i },
  { brandKey: "browit", regex: /(?<![a-z0-9])browit(?![a-z0-9])/i },
  { brandKey: "mille", regex: /(?<![a-z0-9])mille(?![a-z0-9])/i },
  { brandKey: "in2it", regex: /(?<![a-z0-9])in[\s-]*2[\s-]*it(?![a-z0-9])/i },
];

/**
 * Extracts curated Thai cosmetic brands from product names, B/L descriptions, or FDA titles
 * using strict word-boundary matching (never unanchored `.includes()`).
 */
export function extractThaiBrandsFromText(text: string | null | undefined): string[] {
  if (!text || !text.trim()) return [];
  const folded = foldLatinDiacriticsPreservingScripts(text);
  const found: string[] = [];
  const seen = new Set<string>();

  for (const { brandKey, regex } of THAI_COSMETIC_BRAND_PATTERNS) {
    if (regex.test(folded) && !seen.has(brandKey)) {
      seen.add(brandKey);
      found.push(brandKey);
    }
  }
  return found;
}

/**
 * Classifies a cosmetic product description into a 6-digit HS code with hardened precedence:
 * - `"Hair Removal Cream"` / depilatories -> `"330790"` (NOT `330590`)
 * - `"Shower Cream Scrub"` / `"Body Scrub"` / `"Spa Milk Salt"` -> `"330730"` (checked BEFORE shower cream)
 * - `"Facial Foam"` / `"Face Wash"` / `"Whitening Soap"` -> `"340111"` (matches `constants.ts:62`)
 * - `"Whitening Body Treatment"` / `"Facial Treatment Essence"` -> `"330499"` (NOT `330590`)
 * - `"Lolane Keratin Hair Treatment Mask"` -> `"330590"`
 * - `"Khaokho Herbal Hair Shampoo"` -> `"330510"`
 */
export function classifyCosmeticHs6(text: string): string {
  const s = foldLatinDiacriticsPreservingScripts(text || "").toLowerCase();
  if (!s.trim()) return "330499";

  // 1. Depilatories & Hair Removal (WCO HS 3307.90 — MUST run before hair care 330590!)
  if (
    /\b(hair\s+removal|hair\s+remover|depilator(?:y|ies)|waxing\s+(?:strip|cream|gel|kit)|wax\s+strips?)\b/.test(
      s
    )
  ) {
    return "330790";
  }

  // 2. Perfumed Bath Salt & Body Scrub (3307.30 — MUST run before shower cream 340130!)
  // Exclude facial scrubs (those belong under facial cleansers 340111)
  const isFacialScrub = /\b(?:facial|face)\s+scrub\b/.test(s);
  if (
    !isFacialScrub &&
    (/\b(bath\s+salt|spa\s+(?:milk\s+|lightening\s+|whitening\s+|herbal\s+)?salt|milk\s+salt|salt\s+scrub|body\s+scrub|sugar\s+scrub|coffee\s+scrub|body\s+polish|exfoliating\s+body)\b/.test(
      s
    ) ||
      (/\b(?:shower|body\s+wash)\b/.test(s) && /\bscrub\b/.test(s)))
  ) {
    return "330730";
  }

  // 3. Oral / Dental Care (3306.10)
  if (/\b(toothpaste|tooth\s+paste|tooth\s+powder|mouthwash|mouth\s+wash|oral\s+rinse)\b/.test(s)) {
    return "330610";
  }

  // 4. Deodorants, Antiperspirants & Foot Powder (3307.20)
  if (
    /\b(deodorant|antiperspirant|anti-perspirant|underarm|foot\s+powder|roll[- ]?on|alum\s+(?:crystal|stick|powder))\b/.test(
      s
    )
  ) {
    return "330720";
  }

  // 5. Liquid Shower Cream, Body Wash, Body Shampoo & Liquid Soap (3401.30 — before hair shampoo & bar soap)
  if (
    /\b(body\s+shampoo|shower\s+(?:cream|gel|foam|oil|milk|wash)|shower|body\s+wash|feminine\s+(?:wash|cleanser)|intimate\s+(?:wash|cleanser)|liquid\s+soap|bath\s+cream|bath\s+gel|bath\s+foam)\b/.test(
      s
    )
  ) {
    return "340130";
  }

  // 6. Hair Shampoo (3305.10)
  if (/\bshampoo\b/.test(s)) {
    return "330510";
  }

  // 7. Toilet Soap, Facial Foam & Facial Cleanser (3401.11 — preserves `constants.ts:62` contract)
  if (
    /\b(soap|facial\s+foam|face\s+wash|facial\s+wash|facial\s+scrub|face\s+scrub|facial\s+cleanser|face\s+cleanser|cleansing\s+foam|cleansing\s+gel|cleanser)\b/.test(
      s
    )
  ) {
    return "340111";
  }

  // 8. Hair Preparations other than Shampoo (3305.90 — requires hair/scalp/keratin/conditioner context, NOT bare "treatment")
  if (
    /\b(hair|scalp|keratin|conditioner|rebonding|perming|pomade|dandruff|hairline|split\s+ends?|bleaching\s+powder|hair\s+dye|color\s+cream|colour\s+cream|straightening\s+cream|leave[- ]?in)\b/.test(
      s
    )
  ) {
    return "330590";
  }

  // 9. Perfumes, Colognes & Body Mists (3303.00 — exclude scented lotions/creams/serums)
  if (
    /\b(perfume|parfum|cologne|body\s+mist|body\s+spray|fragrance\s+mist|eau\s+de)\b/.test(s) &&
    !/\b(lotion|cream|butter|serum|moisturiz(?:er|ing)|oil)\b/.test(s)
  ) {
    return "330300";
  }

  // 10. Skin Care, Lotions, Creams, Serums, Whitening Body Treatments (3304.99)
  return "330499";
}
