import { FreeKeyCategory, normalizeFreeKeyCategory } from "./quotation-dto";

export type AiOrderUnitType = "CARTON" | "UNIT" | "NONE";
export type AiOrderItemIntent = "FG_PRODUCT" | "FREE_KEY";
export type AiMatchSource =
  | "CUSTOMER_ALIAS"
  | "GLOBAL_ALIAS"
  | "LLM_RANKED"
  | "EXACT_CATALOG"
  | "FUZZY_CATALOG";

export type AiParsedItemStatus =
  | "MATCHED"
  | "NEEDS_FORMULA"
  | "NEEDS_CONFIRM"
  | "UNMATCHED"
  | "FREE_KEY";

export interface AiExtractedLine {
  rawLine: string;
  itemIntent: AiOrderItemIntent;
  productPhrase: string;
  formulaHint: string | null;
  sizeHint: string | null;
  selectAllFormulas?: boolean;
  quantity: number;
  unitType: AiOrderUnitType;
  unitPriceOverride: number | null;
  freeKeyCategory: FreeKeyCategory;
  freeKeyDescription: string | null;
  llmProductId?: string | null;
  llmVariantId?: string | null;
  llmConfidence?: number | null;
}

export interface AiCatalogVariantSummary {
  id: string;
  formula: string;
  fullName: string;
  thaiName: string | null;
  price: number;
  imageUrl: string | null;
}

export interface AiCatalogProductSummary {
  id: string;
  name: string;
  brand: string | null;
  category: string | null;
  description: string | null;
  primaryImageUrl: string | null;
  cartonQuantity: number | null;
  variants: AiCatalogVariantSummary[];
}

export interface AiAliasMemoryEntry {
  id: string;
  scopeKey: string;
  companyId: string | null;
  normalizedPhrase: string;
  rawExamples: string[];
  productId: string;
  variantId: string | null;
  defaultUnitType: AiOrderUnitType | null;
  usageCount: number;
  rejectCount: number;
  lastUsedAt: string;
}

export interface AiCatalogCandidate {
  productId: string;
  productName: string;
  brand: string | null;
  category: string | null;
  primaryImageUrl: string | null;
  cartonQuantity: number | null;
  variantId: string | null;
  variantFormula: string | null;
  variantImageUrl: string | null;
  variantPrice: number;
  score: number;
  matchSource: AiMatchSource;
  aliasId?: string | null;
  aliasUsageCount?: number;
  availableVariants: Array<{
    id: string;
    formula: string;
    fullName: string;
    price: number;
    imageUrl: string | null;
  }>;
}

export interface AiParsedOrderItemDTO {
  lineId: string;
  rawLine: string;
  normalizedPhrase: string;
  productPhrase: string;
  formulaHint: string | null;
  sizeHint: string | null;
  selectAllFormulas: boolean;
  itemIntent: AiOrderItemIntent;
  quantity: number;
  unitType: AiOrderUnitType;
  unitPriceOverride: number | null;
  freeKeyCategory: FreeKeyCategory;
  freeKeyDescription: string | null;
  status: AiParsedItemStatus;
  confidence: number;
  matchedAliasId: string | null;
  matchedAliasScope: "CUSTOMER" | "GLOBAL" | null;
  matchedAliasUsageCount: number;
  selectedProductId: string | null;
  selectedVariantId: string | null;
  selectedVariantIds?: string[];
  candidates: AiCatalogCandidate[];
}

export interface QuotationProductAliasDTO {
  id: string;
  scopeKey: string;
  companyId: string | null;
  companyName: string | null;
  normalizedPhrase: string;
  rawExamples: string[];
  productId: string;
  productName: string;
  variantId: string | null;
  variantFormula: string | null;
  defaultUnitType: AiOrderUnitType | null;
  usageCount: number;
  rejectCount: number;
  lastUsedAt: string;
}

export interface AiLearningFeedbackInput {
  rawPhrase: string;
  normalizedPhrase?: string;
  productId: string;
  variantId: string | null;
  scope: "GLOBAL" | "CUSTOMER";
  companyId?: string | null;
  defaultUnitType?: AiOrderUnitType | null;
  previousAliasId?: string | null;
}

export interface AiQuickQuoteAppliedItem {
  itemType: "PRODUCT" | "FREE_KEY";
  productId?: string | null;
  variantId?: string | null;
  freeKeyCategory?: FreeKeyCategory;
  freeKeyName?: string;
  freeKeyDescription?: string;
  cartons: number;
  directUnits: number;
  manualUnitPrice: number | null;
}

/**
 * Thai <-> English synonym dictionary for common SB Interlab cosmetic terms & formulas.
 * Helps match shorthand Thai orders even on the very first run before an alias is learned.
 */
const THAI_TO_EN_SYNONYMS: Array<[string, string[]]> = [
  ["ปิดผมขาว", ["hair color shampoo", "color shampoo", "hair color"]],
  ["ย้อมผม", ["hair color", "color cream", "color shampoo"]],
  ["ครีมยืดผม", ["hair straightener", "straightener cream"]],
  ["ครีมยืด", ["hair straightener", "straightener cream"]],
  ["น้ำยายืด", ["hair straightener", "straightener cream"]],
  ["ยืดผม", ["hair straightener", "straightener cream"]],
  ["เคราติน", ["keratin"]],
  ["แชมพู", ["shampoo"]],
  ["ครีมนวด", ["conditioner"]],
  ["ทรีทเม้นท์", ["treatment", "hair treatment", "wax"]],
  ["ทรีทเมนท์", ["treatment", "hair treatment", "wax"]],
  ["แว็กซ์", ["wax", "treatment wax"]],
  ["หมักผม", ["hair treatment", "treatment"]],
  ["เกลือขัดผิว", ["salt scrub", "lightening salt", "body salt"]],
  ["สครับ", ["scrub", "salt scrub", "body scrub"]],
  ["ขัดผิว", ["salt scrub", "scrub"]],
  ["ครีมอาบน้ำ", ["body shower cream", "shower cream", "shower gel"]],
  ["สบู่อาบน้ำ", ["body shower cream", "shower cream", "shower gel"]],
  ["อาบน้ำ", ["body shower cream", "shower cream", "shower gel"]],
  ["โกทมิลค์", ["goat milk"]],
  ["โกทมิล", ["goat milk"]],
  ["โกตมิลค์", ["goat milk"]],
  ["โกตมิล", ["goat milk"]],
  ["นมแพะ", ["goat milk"]],
  ["ดีย่า", ["deya"]],
  ["ดีญ่า", ["deya"]],
  ["แคร์บิว", ["carebeau"]],
  ["แฟนตาซี", ["fantasy"]],
  ["พิวร่า", ["pura"]],
  ["พูร่า", ["pura"]],
  ["มิโอสกิน", ["mioskin"]],
  ["วิตามินอี", ["vitamin e"]],
  ["วิตอี", ["vitamin e"]],
  ["วิตามินซี", ["vitamin c"]],
  ["วิตซี", ["vitamin c"]],
  ["ครีม", ["cream", "moisturizing cream"]],
  ["เจล", ["gel", "shower gel", "massage gel"]],
  ["โลชั่น", ["body lotion", "lotion", "setting lotion"]],
  ["น้ำมันนวด", ["body massage oil", "massage oil"]],
  ["เจลนวด", ["massage gel"]],
  ["ว่านหางจระเข้", ["aloe vera"]],
  ["ว่านหาง", ["aloe vera"]],
  ["เซรั่ม", ["serum"]],
  ["ออยล์", ["oil", "hair oil"]],
  ["น้ำมันใส่ผม", ["hair oil", "silky hair oil"]],
  ["กัดสีผม", ["bleaching", "bleaching cream"]],
  ["ฟอกสีผม", ["bleaching"]],
  ["ดีเวลลอปเปอร์", ["developer"]],
  ["ไฮโดรเจน", ["developer"]],
  ["น้ำยาดัด", ["perm", "setting lotion"]],
  ["จับลอน", ["curlpro", "setting lotion"]],
  ["จุดซ่อนเร้น", ["feminine cleanser"]],
  ["ล้างจุดซ่อนเร้น", ["feminine cleanser"]],
  ["สเปรย์", ["spray"]],
  ["มะพร้าว", ["coconut"]],
  ["กาแฟ", ["coffee"]],
  ["ชาร์โคล", ["char coal", "charcoal"]],
  ["ถ่าน", ["char coal", "charcoal"]],
  ["หอยทาก", ["snail"]],
  ["บัวหิมะ", ["bao fu ling"]],
  ["ขมิ้น", ["turmeric"]],
  ["มะละกอ", ["papaya"]],
  ["แครอท", ["carrot"]],
  ["สตรอเบอร์รี่", ["strawberry"]],
  ["ซากุระ", ["sakura"]],
  ["อัญชัน", ["blue pea"]],
  ["ทับทิม", ["pomegranate"]],
  ["อโวคาโด", ["avocado"]],
  ["มัลเบอร์รี่", ["mulberry"]],
  ["นมผึ้ง", ["royal jelly"]],
  ["เก๋ากี้", ["goji berry"]],
  ["มะหาด", ["lakoocha"]],
  ["สีดำ", ["black", "natural black"]],
  ["ดำธรรมชาติ", ["natural black", "black"]],
  ["ดำ", ["black"]],
  ["น้ำตาลเข้ม", ["dark brown"]],
  ["น้ำตาลธรรมชาติ", ["natural brown", "brown"]],
  ["น้ำตาล", ["brown"]],
  ["แดง", ["red", "wine red"]],
  ["ม่วง", ["purple", "violet"]],
  ["สีขาว", ["white"]],
  ["ขาว", ["white"]],
  ["สีชมพู", ["pink"]],
  ["ชมพู", ["pink"]],
];

/**
 * Known SB Interlab cosmetic pack sizes (in g or ml).
 * When these appear as bare numbers without an explicit quantity unit (e.g. "น้ำมันนวด 450",
 * "อาบน้ำโกทมิล 1000", "วิตามินอีครีม 500"), treat them as pack size hints, NOT order quantities!
 */
const KNOWN_BARE_PACK_SIZES = new Set<number>([
  50, 55, 58, 70, 100, 120, 150, 170, 200, 220, 240, 250, 270, 280, 300, 350,
  400, 450, 500, 540, 600, 700, 765, 800, 900, 1000, 2800, 3000,
]);

const ALL_FORMULAS_PATTERN =
  /(?:ทุกสูตร|ทุกกลิ่น|ทุกสี|ทุกแบบ|ทุกรุ่น|all\s+formulas?|all\s+scents?|all\s+colors?|all\s+variants?|every\s+formula)/i;

const EACH_PREFIX_PATTERN =
  /(?:อย่างละ|สูตรละ|กลิ่นละ|สีละ|แบบละ|ตัวละ|each)\s*/i;

const PRODUCT_TYPE_DISCRIMINATORS = [
  "ออยล์",
  "น้ำมัน",
  "เซรั่ม",
  "ทรีทเม้นท์",
  "ทรีทเมนท์",
  "แว็กซ์",
  "ครีมนวด",
  "แชมพู",
  "โลชั่น",
  "เจล",
  "สครับ",
  "เกลือขัดผิว",
  "สเปรย์",
  "ครีมอาบน้ำ",
  "อาบน้ำ",
  "ยืด",
  "กัดสี",
  "ฟอกสี",
  "oil",
  "serum",
  "treatment",
  "wax",
  "conditioner",
  "shampoo",
  "lotion",
  "gel",
  "scrub",
  "spray",
  "shower",
  "straightener",
  "bleaching",
  "developer",
];

function containsDistinctProductType(residualText: string): boolean {
  const norm = normalizeTextForSearch(residualText);
  if (!norm) return false;
  return PRODUCT_TYPE_DISCRIMINATORS.some((kw) => norm.includes(kw));
}

const FREE_KEY_KEYWORDS: Array<{ pattern: RegExp; category: FreeKeyCategory }> = [
  { pattern: /(ค่าส่ง|ค่าขนส่ง|ขนส่ง|lalamove|grab|ส่งของ|freight|shipping|delivery|courier)/i, category: "SHIPPING" },
  { pattern: /(ค่าตัวอย่าง|ตัวอย่าง|sample\s*fee|sample\s*charge)/i, category: "SAMPLE" },
  { pattern: /(ค่าเอกสาร|ศุลกากร|customs|certificate|fumigation|pallet|artwork|plate|setup\s*fee|service\s*fee|ค่าบริการ|ค่าดำเนินการ)/i, category: "FEE" },
];

/**
 * Normalizes a shorthand Thai/English product phrase into a canonical lookup key
 * so "1. ปิดผมขาว 5 ลัง" and "ปิดผมขาว" resolve to the same learned alias.
 */
export function normalizeAliasPhrase(raw: string): string {
  let s = (raw || "").trim().toLowerCase();
  if (!s) return "";

  // Remove leading list bullets or numbering ("1.", "2)", "-", "•", "*")
  s = s.replace(/^\s*(?:\d+\s*[.)]\s*|[-•*–—]+\s*)/g, "");

  // Normalize common separators & brackets
  s = s.replace(/[()[\]{},:;'"“”‘’]/g, " ");
  s = s.replace(/\s+/g, " ").trim();

  // Strip "all formulas" & "each" modifiers so aliases learn the clean product phrase
  // (e.g. "ชุดคู่ ทุกสูตร อย่างละ 2 ลัง" -> "ชุดคู่", "น้ำมันนวด 450 ทุกสูตร อย่างละ 2 ลัง" -> "น้ำมันนวด 450")
  s = s
    .replace(
      /(?:ทุกสูตร|ทุกกลิ่น|ทุกสี|ทุกแบบ|ทุกรุ่น|all\s+formulas?|all\s+scents?|all\s+colors?|all\s+variants?|every\s+formula)/gi,
      " "
    )
    .replace(/(?:อย่างละ|สูตรละ|กลิ่นละ|สีละ|แบบละ|ตัวละ|each)\s*/gi, " ");

  // Strip trailing quantity + unit expressions ("x 5 ลัง", "5 ลัง", "10 ctns", "2 pcs", "350 บาท")
  s = s
    .replace(
      /(?:\s*[x×*=@]\s*\d+(?:\.\d+)?\s*(?:ลัง|หีบ|กล่อง|ctn|ctns|carton|cartons|box|boxes|ชิ้น|ขวด|กระปุก|ซอง|หลอด|pcs|pc|unit|units|บาท|thb|usd)?)\s*$/i,
      ""
    )
    .replace(
      /(?:\s+\d+(?:\.\d+)?\s*(?:ลัง|หีบ|กล่อง|ctn|ctns|carton|cartons|box|boxes|ชิ้น|ขวด|กระปุก|ซอง|หลอด|pcs|pc|unit|units|บาท|thb|usd))\s*$/i,
      ""
    )
    .replace(/(?:\s*(?:จำนวน|qty|quantity)\s*:?\s*\d+.*$)/i, "")
    .replace(/\s+/g, " ")
    .trim();

  return s;
}

function normalizeTextForSearch(raw: string): string {
  return (raw || "")
    .toLowerCase()
    .replace(/[()[\]{},:;./\\\-_'"“”‘’]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function expandSearchTerms(phrase: string): {
  exactPhrases: string[];
  tokens: string[];
} {
  const norm = normalizeTextForSearch(phrase);
  if (!norm) return { exactPhrases: [], tokens: [] };

  const exactPhrases = new Set<string>([norm]);
  const tokens = new Set<string>(
    norm.split(" ").filter((t) => t.length >= 2)
  );

  for (const [thai, enList] of THAI_TO_EN_SYNONYMS) {
    if (norm.includes(thai)) {
      for (const en of enList) {
        exactPhrases.add(en);
        // Keep full multi-word phrases like "vitamin e" / "vitamin c" intact instead of leaking bare "vitamin"
        const parts = en.split(" ");
        const hasSingleCharDiscriminator = parts.some((p) => p.length === 1);
        if (!hasSingleCharDiscriminator) {
          parts.forEach((tok) => {
            if (tok.length >= 2) tokens.add(tok);
          });
        }
      }
    }
  }

  return {
    exactPhrases: Array.from(exactPhrases),
    tokens: Array.from(tokens).filter((t) => !exactPhrases.has(t)),
  };
}

function normalizeSizeToken(sizeRaw: string | null | undefined): string {
  if (!sizeRaw) return "";
  return sizeRaw
    .toLowerCase()
    .replace(/\s+/g, "")
    .replace(/กรัม/g, "g")
    .replace(/มล\.?/g, "ml");
}

function extractSizeNumericValue(sizeRaw: string | null | undefined): number | null {
  if (!sizeRaw) return null;
  const m = sizeRaw.match(/(\d+(?:\.\d+)?)/);
  if (!m) return null;
  const n = parseFloat(m[1]);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function extractExplicitSizeHint(text: string): string | null {
  const m = text.match(
    /(\d+(?:\.\d+)?)\s*(?:(ml|g|kg|l)\b|(กรัม|มล\.?)(?=$|[\s,.)/]))/i
  );
  if (!m) return null;
  return normalizeSizeToken(`${m[1]}${m[2] || m[3] || ""}`);
}

function extractProductSizes(productName: string): Array<{ token: string; num: number; unit: string }> {
  const results: Array<{ token: string; num: number; unit: string }> = [];
  const regex = /(\d+(?:\.\d+)?)\s*(ml|g|kg|l)\b/gi;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(productName)) !== null) {
    const num = parseFloat(m[1]);
    const unit = m[2].toLowerCase();
    if (Number.isFinite(num) && num > 0) {
      results.push({ token: `${num}${unit}`, num, unit });
    }
  }
  return results;
}

/**
 * Checks whether a customer's sizeHint (either explicit "450ml"/"1000g" OR bare numeric "450"/"1000")
 * matches a catalog product's declared pack size (unit-agnostic for bare numbers: "1000" matches both 1000g & 1000ml!).
 */
function evaluateSizeMatch(
  sizeHint: string | null | undefined,
  productName: string
): "EXACT" | "NUMERIC_MATCH" | "MISMATCH" | "NONE" {
  const targetToken = normalizeSizeToken(sizeHint);
  const targetNum = extractSizeNumericValue(targetToken);
  if (!targetToken || targetNum === null) return "NONE";

  const productSizes = extractProductSizes(productName);
  if (productSizes.length === 0) return "NONE";

  const hasExplicitUnit = /(ml|g|kg|l)$/i.test(targetToken);
  if (hasExplicitUnit && productSizes.some((ps) => ps.token === targetToken)) {
    return "EXACT";
  }
  // Bare number like "450", "500", "1000" OR cross-unit typo ("1000ml" vs "1000g") matches numerically!
  if (productSizes.some((ps) => ps.num === targetNum)) {
    return hasExplicitUnit ? "NUMERIC_MATCH" : "EXACT";
  }
  return "MISMATCH";
}

/**
 * Deterministic fallback & pre-parser for raw multi-line Thai/English order text.
 * Supports:
 * - "น้ำมันนวด 450 ทุกสูตร อย่างละ 2 ลัง" (bare pack size 450 + all formulas + 2 ctns each)
 * - "อาบน้ำโกทมิล 1000" / "ดีย่าเจล 1000" / "วิตามินอีครีม 500" (bare pack size + no qty -> rate quote, #CTN blank)
 * - "ครีมยืด 5 ลัง" (explicit cartons)
 * - "สครับมะพร้าว 700g 2 ชิ้น" (explicit loose units)
 * - "ค่าส่ง Lalamove 350" (Free-Key charge)
 */
export function extractOrderLinesDeterministically(rawText: string): AiExtractedLine[] {
  const lines = (rawText || "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !/^[-=_*]{3,}$/.test(l));

  const results: AiExtractedLine[] = [];

  for (const rawLine of lines) {
    // Skip obvious greeting/header lines without numbers or product intent
    if (
      /^(?:(?:สวัสดี|ขอบคุณ|รบกวน|ขอใบเสนอราคา|รายการสั่งซื้อ)|(?:dear|hello|hi|please quote|order list)\b)/i.test(
        rawLine
      ) &&
      !/\d/.test(rawLine)
    ) {
      continue;
    }

    const cleanedLine = rawLine
      .replace(/^\s*["'“”‘’]+|["'“”‘’]+\s*$/g, "")
      .replace(/^\s*(?:\d+\s*[.)]\s*|[-•*–—]+\s*)/, "")
      .trim();
    if (!cleanedLine) continue;

    // Detect Free-Key charges (shipping, lalamove, customs, sample fee)
    const freeKeyHit = FREE_KEY_KEYWORDS.find((fk) => fk.pattern.test(cleanedLine));
    if (freeKeyHit) {
      const priceMatch = cleanedLine.match(/(?:฿|thb|\$|usd|ราคา|@)?\s*(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s*(?:บาท|thb|usd|\$)?\s*$/i);
      const parsedPrice = priceMatch
        ? parseFloat(priceMatch[1].replace(/,/g, ""))
        : null;
      const titleClean = priceMatch
        ? cleanedLine.slice(0, priceMatch.index).trim() || cleanedLine
        : cleanedLine;

      results.push({
        rawLine,
        itemIntent: "FREE_KEY",
        productPhrase: titleClean,
        formulaHint: null,
        sizeHint: null,
        selectAllFormulas: false,
        quantity: 1,
        unitType: "UNIT",
        unitPriceOverride:
          parsedPrice !== null && Number.isFinite(parsedPrice) && parsedPrice > 0
            ? parsedPrice
            : null,
        freeKeyCategory: freeKeyHit.category,
        freeKeyDescription: null,
      });
      continue;
    }

    // 1. Detect "all formulas" intent (e.g. "ทุกสูตร", "ทุกกลิ่น", "all formulas")
    const selectAllFormulas = ALL_FORMULAS_PATTERN.test(cleanedLine);
    let workingLine = cleanedLine.replace(new RegExp(ALL_FORMULAS_PATTERN.source, "gi"), " ");

    // 2. Extract explicit unit-tagged pack size first (e.g. "700g", "1000ml")
    let sizeHint = extractExplicitSizeHint(workingLine);
    let lineWithoutExplicitSize = workingLine.replace(
      /\d+(?:\.\d+)?\s*(?:(?:ml|g|kg|l)\b|(?:กรัม|มล\.?)(?=$|[\s,.)/]))/gi,
      " "
    );

    // Default to NONE (no cartons filled) when no explicit order quantity is mentioned!
    let quantity = 0;
    let unitType: AiOrderUnitType = "NONE";
    let unitPriceOverride: number | null = null;
    let phrasePart = workingLine;

    // 3. Optional explicit price like "@95" or "ราคา 95" or "฿95"
    const explicitPriceMatch = lineWithoutExplicitSize.match(
      /(?:@|ราคา\s*|฿)\s*(\d+(?:\.\d+)?)/i
    );
    if (explicitPriceMatch) {
      const p = parseFloat(explicitPriceMatch[1]);
      if (Number.isFinite(p) && p > 0) unitPriceOverride = p;
      phrasePart = phrasePart.replace(/(?:@|ราคา\s*|฿)\s*\d+(?:\.\d+)?/i, " ");
      lineWithoutExplicitSize = lineWithoutExplicitSize.replace(
        /(?:@|ราคา\s*|฿)\s*\d+(?:\.\d+)?/i,
        " "
      );
    }

    // 4. Match explicit carton or unit expressions (including "อย่างละ 2 ลัง", "สูตรละ 2 ลัง", "2 ctns each")
    const cartonPattern =
      /(?:(?:อย่างละ|สูตรละ|กลิ่นละ|สีละ|แบบละ|ตัวละ)\s*|[x×*=]\s*)?(\d+)\s*(?:(?:ลัง|หีบ|กล่อง)(?=$|[\s,.)/])|(?:ctns?|cartons?|boxes?)\b)(?:\s*each\b)?/i;
    const unitPattern =
      /(?:(?:อย่างละ|สูตรละ|กลิ่นละ|สีละ|แบบละ|ตัวละ)\s*|[x×*=]\s*)?(\d+)\s*(?:(?:ชิ้น|ขวด|กระปุก|ซอง|หลอด|อัน)(?=$|[\s,.)/])|(?:pcs?|units?|bottles?|jars?)\b)(?:\s*each\b)?/i;
    const eachBarePattern =
      /(?:อย่างละ|สูตรละ|กลิ่นละ|สีละ|แบบละ|ตัวละ)\s*(\d+)(?=$|[\s,.)/])/i;
    const explicitMultiplyPattern = /[x×*=]\s*(\d+)\s*$/i;

    const cartonMatch = lineWithoutExplicitSize.match(cartonPattern);
    const unitMatch = lineWithoutExplicitSize.match(unitPattern);
    const eachBareMatch = lineWithoutExplicitSize.match(eachBarePattern);
    const multiplyMatch = lineWithoutExplicitSize.match(explicitMultiplyPattern);

    if (cartonMatch) {
      quantity = Math.max(1, parseInt(cartonMatch[1], 10) || 1);
      unitType = "CARTON";
      phrasePart = phrasePart.replace(cartonPattern, " ");
      lineWithoutExplicitSize = lineWithoutExplicitSize.replace(cartonPattern, " ");
    } else if (unitMatch) {
      quantity = Math.max(1, parseInt(unitMatch[1], 10) || 1);
      unitType = "UNIT";
      phrasePart = phrasePart.replace(unitPattern, " ");
      lineWithoutExplicitSize = lineWithoutExplicitSize.replace(unitPattern, " ");
    } else if (eachBareMatch) {
      quantity = Math.max(1, parseInt(eachBareMatch[1], 10) || 1);
      unitType = "CARTON";
      phrasePart = phrasePart.replace(eachBarePattern, " ");
      lineWithoutExplicitSize = lineWithoutExplicitSize.replace(eachBarePattern, " ");
    } else if (multiplyMatch) {
      quantity = Math.max(1, parseInt(multiplyMatch[1], 10) || 1);
      unitType = "CARTON";
      phrasePart = phrasePart.replace(explicitMultiplyPattern, " ");
      lineWithoutExplicitSize = lineWithoutExplicitSize.replace(explicitMultiplyPattern, " ");
    }

    // 5. Inspect any remaining bare number(s) in the phrase:
    //    - If it matches a known cosmetic pack size (450, 500, 1000, 250, 700, etc.) -> treat as sizeHint (NOT qty)!
    //    - Otherwise if it's a small trailing order number (< 50, e.g. "ครีมยืด 5") and no qty was found -> treat as CARTON qty!
    if (!sizeHint) {
      const bareNumbers = Array.from(lineWithoutExplicitSize.matchAll(/(?:^|\s)(\d{2,4})(?=$|[\s,.)/])/g));
      for (const m of bareNumbers) {
        const num = parseInt(m[1], 10);
        if (KNOWN_BARE_PACK_SIZES.has(num)) {
          sizeHint = String(num);
          break;
        }
      }
    }

    if (unitType === "NONE") {
      const bareTrailing = lineWithoutExplicitSize.match(/\s+(\d+)\s*$/);
      if (bareTrailing) {
        const num = parseInt(bareTrailing[1], 10);
        if (num > 0 && num < 50 && !KNOWN_BARE_PACK_SIZES.has(num)) {
          quantity = num;
          unitType = "CARTON";
          phrasePart = phrasePart.replace(/\s+\d+\s*$/, " ");
        }
      }
    }

    phrasePart = phrasePart
      .replace(new RegExp(EACH_PREFIX_PATTERN.source, "gi"), " ")
      .replace(/\s+/g, " ")
      .trim();

    // Detect formula hint if line uses "สูตร ..." or "สี ..." or "- <formula>"
    let formulaHint: string | null = null;
    if (!selectAllFormulas) {
      const explicitFormula = phrasePart.match(/(?:สูตร|กลิ่น|สี)\s*([^\s,/\-()]+(?:\s+[^\s,/\-()]+)?)/i);
      if (explicitFormula) {
        formulaHint = explicitFormula[1].trim();
      } else if (phrasePart.includes(" - ")) {
        const parts = phrasePart.split(" - ");
        if (parts.length === 2 && parts[1].trim()) {
          phrasePart = parts[0].trim();
          formulaHint = parts[1].trim();
        }
      }
    }

    results.push({
      rawLine,
      itemIntent: "FG_PRODUCT",
      productPhrase: phrasePart || cleanedLine,
      formulaHint,
      sizeHint,
      selectAllFormulas,
      quantity,
      unitType,
      unitPriceOverride,
      freeKeyCategory: "CUSTOM",
      freeKeyDescription: null,
    });
  }

  return results;
}

/**
 * Matches a formula hint (Thai or English) against a product's in-stock variants.
 */
export function matchVariantByFormulaHint(
  product: AiCatalogProductSummary,
  formulaHint: string | null | undefined,
  fullPhrase?: string
): AiCatalogVariantSummary | null {
  if (product.variants.length === 0) return null;
  if (product.variants.length === 1) return product.variants[0];

  const combinedHint = [formulaHint || "", fullPhrase || ""].join(" ").trim();
  if (!combinedHint) return null;

  const { exactPhrases, tokens } = expandSearchTerms(combinedHint);
  const expanded = [...exactPhrases, ...tokens];
  let bestVariant: AiCatalogVariantSummary | null = null;
  let bestScore = 0;

  for (const v of product.variants) {
    const vText = normalizeTextForSearch(
      `${v.formula || ""} ${v.fullName || ""} ${v.thaiName || ""}`
    );
    if (!vText) continue;

    let score = 0;
    const vFormulaNorm = normalizeTextForSearch(v.formula || "");
    if (formulaHint && vFormulaNorm && normalizeTextForSearch(formulaHint) === vFormulaNorm) {
      score += 100;
    }
    for (const term of expanded) {
      if (term.length < 2) continue;
      if (vFormulaNorm && vFormulaNorm.includes(term)) {
        score += term.length >= 4 ? 35 : 20;
      } else if (vText.includes(term)) {
        score += 10;
      }
    }

    if (score > bestScore) {
      bestScore = score;
      bestVariant = v;
    }
  }

  return bestScore >= 20 ? bestVariant : null;
}

function toCandidateVariants(product: AiCatalogProductSummary) {
  return product.variants.map((v) => ({
    id: v.id,
    formula: v.formula?.trim() || v.fullName || "Standard",
    fullName: v.fullName,
    price: v.price,
    imageUrl: v.imageUrl,
  }));
}

/**
 * Core Hybrid Matcher:
 * 1. Customer-Specific Learned Alias (highest priority)
 * 2. Global Learned Alias
 * 3. LLM-Suggested Catalog IDs (validated strictly against active DB products)
 * 4. Deterministic Thai/English Fuzzy Catalog Scoring
 */
export function matchExtractedLineAgainstMemoryAndCatalog(params: {
  lineId: string;
  extracted: AiExtractedLine;
  companyId: string | null;
  aliases: AiAliasMemoryEntry[];
  catalog: AiCatalogProductSummary[];
}): AiParsedOrderItemDTO {
  const { lineId, extracted, companyId, aliases, catalog } = params;
  const catalogById = new Map(catalog.map((p) => [p.id, p]));

  const basePhrase = extracted.productPhrase || extracted.rawLine;
  const selectAllFormulas = Boolean(
    extracted.selectAllFormulas || ALL_FORMULAS_PATTERN.test(extracted.rawLine)
  );
  const normalizedPhrase = normalizeAliasPhrase(basePhrase);
  const fullNormalized = normalizeAliasPhrase(
    [extracted.productPhrase, extracted.formulaHint, extracted.sizeHint]
      .filter(Boolean)
      .join(" ")
  );
  const resolvedUnitType: AiOrderUnitType =
    extracted.unitType === "UNIT"
      ? "UNIT"
      : extracted.unitType === "CARTON"
      ? "CARTON"
      : "NONE";
  const resolvedQuantity =
    resolvedUnitType === "NONE"
      ? 0
      : Math.max(1, Math.floor(extracted.quantity || 1));

  // Free-Key shortcut (shipping, lalamove, customs, sample fee)
  if (extracted.itemIntent === "FREE_KEY") {
    return {
      lineId,
      rawLine: extracted.rawLine,
      normalizedPhrase,
      productPhrase: basePhrase,
      formulaHint: null,
      sizeHint: null,
      selectAllFormulas: false,
      itemIntent: "FREE_KEY",
      quantity: Math.max(1, Math.floor(extracted.quantity || 1)),
      unitType: "UNIT",
      unitPriceOverride: extracted.unitPriceOverride,
      freeKeyCategory: normalizeFreeKeyCategory(extracted.freeKeyCategory),
      freeKeyDescription: extracted.freeKeyDescription || null,
      status: "FREE_KEY",
      confidence: 0.95,
      matchedAliasId: null,
      matchedAliasScope: null,
      matchedAliasUsageCount: 0,
      selectedProductId: null,
      selectedVariantId: null,
      selectedVariantIds: [],
      candidates: [],
    };
  }

  // Tier 1: Self-Learning Alias Memory Lookup (Customer-specific first, then Global)
  // Guard 1: Skip any alias whose target product has a conflicting pack size (e.g. "1000g" alias will NOT hijack "270")
  const healthyAliases = aliases.filter((a) => {
    const prod = catalogById.get(a.productId);
    if (!prod || a.usageCount < a.rejectCount) return false;
    if (
      extracted.sizeHint &&
      evaluateSizeMatch(extracted.sizeHint, prod.name) === "MISMATCH"
    ) {
      return false;
    }
    return true;
  });

  const findBestAlias = (targetScope: string): AiAliasMemoryEntry | null => {
    const scoped = healthyAliases.filter((a) => a.scopeKey === targetScope);
    if (scoped.length === 0) return null;

    // 1a. Exact match on full normalized phrase (e.g. "สครับมะพร้าว 700g")
    if (fullNormalized) {
      const exactFull = scoped.find((a) => a.normalizedPhrase === fullNormalized);
      if (exactFull) return exactFull;
    }
    // 1b. Exact match on base product phrase (e.g. "เคราติน" matches "เคราติน 5 ลัง" exactly!)
    if (normalizedPhrase) {
      const exactBase = scoped.find((a) => a.normalizedPhrase === normalizedPhrase);
      if (exactBase) return exactBase;
    }
    // 1c. Guarded substring containment for specific multi-word / long phrases:
    //     Prevents short broad aliases (like "เคราติน") from hijacking distinct product types (like "ออยล์เคราติน 58ml")!
    const searchTarget = fullNormalized || normalizedPhrase;
    if (searchTarget.length >= 3) {
      const contained = scoped
        .filter((a) => {
          const phrase = a.normalizedPhrase;
          if (phrase.length < 4) return false;
          if (!searchTarget.includes(phrase)) return false;

          const residual = searchTarget.replace(phrase, " ").trim();
          // If the extra words in the customer's text mention a distinct product type (e.g. oil, serum, gel, scrub), NEVER hijack!
          if (residual && containsDistinctProductType(residual)) {
            return false;
          }
          // Short single-word aliases (< 8 chars without space) require exact match unless residual is only a size/color
          const isBroadSingleWord = !phrase.includes(" ") && phrase.length < 8;
          if (isBroadSingleWord && residual.length > 0) {
            return false;
          }
          return true;
        })
        .sort(
          (a, b) =>
            b.normalizedPhrase.length - a.normalizedPhrase.length ||
            b.usageCount - a.usageCount
        );
      if (contained.length > 0) return contained[0];
    }
    return null;
  };

  const matchedCustomerAlias = companyId ? findBestAlias(companyId) : null;
  const matchedGlobalAlias = !matchedCustomerAlias ? findBestAlias("GLOBAL") : null;
  const matchedAlias = matchedCustomerAlias || matchedGlobalAlias;

  if (matchedAlias) {
    const prod = catalogById.get(matchedAlias.productId)!;
    const learnedVariant = matchedAlias.variantId
      ? prod.variants.find((v) => v.id === matchedAlias.variantId) || null
      : null;

    const residualLineForFormula = extracted.rawLine
      .toLowerCase()
      .replace(matchedAlias.normalizedPhrase, " ")
      .trim();
    const resolvedVariant = selectAllFormulas
      ? null
      : learnedVariant ||
        matchVariantByFormulaHint(prod, extracted.formulaHint, residualLineForFormula) ||
        (prod.variants.length === 1 ? prod.variants[0] : null);

    const allVariantIds = prod.variants.map((v) => v.id);
    const selectedVariantIds = selectAllFormulas
      ? allVariantIds
      : resolvedVariant
      ? [resolvedVariant.id]
      : [];

    const candidate: AiCatalogCandidate = {
      productId: prod.id,
      productName: prod.name,
      brand: prod.brand,
      category: prod.category,
      primaryImageUrl: prod.primaryImageUrl,
      cartonQuantity: prod.cartonQuantity,
      variantId: resolvedVariant?.id || null,
      variantFormula: resolvedVariant?.formula || null,
      variantImageUrl: resolvedVariant?.imageUrl || prod.primaryImageUrl,
      variantPrice: resolvedVariant?.price || prod.variants[0]?.price || 0,
      score: 100,
      matchSource: matchedCustomerAlias ? "CUSTOMER_ALIAS" : "GLOBAL_ALIAS",
      aliasId: matchedAlias.id,
      aliasUsageCount: matchedAlias.usageCount,
      availableVariants: toCandidateVariants(prod),
    };

    return {
      lineId,
      rawLine: extracted.rawLine,
      normalizedPhrase: normalizedPhrase || fullNormalized,
      productPhrase: basePhrase,
      formulaHint: extracted.formulaHint,
      sizeHint: extracted.sizeHint,
      selectAllFormulas,
      itemIntent: "FG_PRODUCT",
      quantity: resolvedQuantity,
      unitType: resolvedUnitType,
      unitPriceOverride: extracted.unitPriceOverride,
      freeKeyCategory: "CUSTOM",
      freeKeyDescription: null,
      status: selectedVariantIds.length > 0 ? "MATCHED" : "NEEDS_FORMULA",
      confidence: selectedVariantIds.length > 0 ? 0.98 : 0.9,
      matchedAliasId: matchedAlias.id,
      matchedAliasScope: matchedCustomerAlias ? "CUSTOMER" : "GLOBAL",
      matchedAliasUsageCount: matchedAlias.usageCount,
      selectedProductId: prod.id,
      selectedVariantId: selectedVariantIds.length === 1 ? selectedVariantIds[0] : null,
      selectedVariantIds,
      candidates: [candidate],
    };
  }

  // Tier 2: Score active catalog products (Deterministic + LLM-validated boost)
  // Exclude bare numbers from text-token overlap so pack size is scored cleanly by evaluateSizeMatch
  const expanded = expandSearchTerms(
    [extracted.productPhrase, extracted.formulaHint]
      .filter(Boolean)
      .join(" ")
  );
  const exactPhrases = expanded.exactPhrases.filter((t) => !/^\d+$/.test(t));
  const searchTokens = expanded.tokens.filter((t) => !/^\d+$/.test(t));
  const allTerms = [...exactPhrases, ...searchTokens];

  const scoredCandidates: Array<AiCatalogCandidate & { rawScore: number }> = [];

  for (const prod of catalog) {
    if (prod.variants.length === 0) continue;

    const normProdName = normalizeTextForSearch(prod.name);
    const normBrand = normalizeTextForSearch(prod.brand || "");
    const normMeta = normalizeTextForSearch(
      `${prod.category || ""} ${prod.description || ""}`
    );
    const variantTexts = prod.variants
      .map((v) =>
        normalizeTextForSearch(`${v.formula || ""} ${v.thaiName || ""} ${v.fullName || ""}`)
      )
      .join(" ");

    let rawScore = 0;

    // Exact product name match
    if (normalizedPhrase && normProdName === normalizedPhrase) {
      rawScore += 120;
    } else if (normalizedPhrase && normProdName.includes(normalizedPhrase)) {
      rawScore += 75;
    }

    // Explicit brand match bonus (e.g. "ดีย่า" -> Deya, "แคร์บิว" -> Carebeau, "พิวร่า" -> Pura)
    if (
      normBrand &&
      allTerms.some(
        (term) => term === normBrand || (term.length >= 4 && normBrand.includes(term))
      )
    ) {
      rawScore += 45;
    }

    // Full multi-word phrase matches (e.g. "vitamin e", "body massage oil", "goat milk", "shower gel")
    // weigh strongly when matched directly in Product Name!
    let matchedTokenCount = 0;
    for (const phrase of exactPhrases) {
      if (phrase.length < 2) continue;
      if (normProdName.includes(phrase)) {
        rawScore += phrase.includes(" ") ? 48 : phrase.length >= 5 ? 28 : 18;
        matchedTokenCount += 1;
      } else if (normMeta.includes(phrase)) {
        rawScore += phrase.includes(" ") ? 20 : 12;
        matchedTokenCount += 1;
      } else if (variantTexts.includes(phrase)) {
        rawScore += 12;
        matchedTokenCount += 1;
      }
    }

    // Single-word token overlap (Product Name > Category/Thai Description > Variants)
    for (const term of searchTokens) {
      if (term.length < 2) continue;
      if (normProdName.includes(term)) {
        rawScore += term.length >= 5 ? 18 : 12;
        matchedTokenCount += 1;
      } else if (normMeta.includes(term)) {
        rawScore += term.length >= 5 ? 9 : 6;
        matchedTokenCount += 1;
      } else if (variantTexts.includes(term)) {
        rawScore += 6;
        matchedTokenCount += 1;
      }
    }

    // Unit-agnostic pack size bonus / multiplicative mismatch penalty
    // Guarantees wrong-size siblings (e.g. 270g vs 1000g) NEVER tie or beat the exact size!
    const sizeMatch = evaluateSizeMatch(extracted.sizeHint, prod.name);
    if (sizeMatch === "EXACT") {
      rawScore += 45;
    } else if (sizeMatch === "NUMERIC_MATCH") {
      rawScore += 32;
    } else if (sizeMatch === "MISMATCH") {
      rawScore = Math.round(rawScore * 0.42);
    }

    // LLM-suggested boost (strictly validated against real catalog IDs!)
    const isLlmPick = Boolean(extracted.llmProductId && extracted.llmProductId === prod.id);
    if (isLlmPick) {
      const llmConf =
        typeof extracted.llmConfidence === "number" && Number.isFinite(extracted.llmConfidence)
          ? Math.max(0.3, Math.min(1, extracted.llmConfidence))
          : 0.75;
      rawScore = Math.max(rawScore + 45, Math.round(llmConf * 120));
    }

    if (rawScore < 20 && !isLlmPick) continue;

    // Resolve best variant
    let chosenVariant: AiCatalogVariantSummary | null = null;
    if (!selectAllFormulas) {
      if (isLlmPick && extracted.llmVariantId) {
        chosenVariant =
          prod.variants.find((v) => v.id === extracted.llmVariantId) || null;
      }
      if (!chosenVariant) {
        chosenVariant = matchVariantByFormulaHint(
          prod,
          extracted.formulaHint,
          extracted.formulaHint ? extracted.rawLine : ""
        );
      }
      if (!chosenVariant && prod.variants.length === 1) {
        chosenVariant = prod.variants[0];
      }
    }

    const displayScore = Math.min(99, Math.max(1, Math.round((rawScore / 130) * 99)));
    const matchSource: AiMatchSource = isLlmPick
      ? "LLM_RANKED"
      : matchedTokenCount >= 2 && displayScore >= 75
      ? "EXACT_CATALOG"
      : "FUZZY_CATALOG";

    scoredCandidates.push({
      productId: prod.id,
      productName: prod.name,
      brand: prod.brand,
      category: prod.category,
      primaryImageUrl: prod.primaryImageUrl,
      cartonQuantity: prod.cartonQuantity,
      variantId: chosenVariant?.id || null,
      variantFormula: chosenVariant?.formula || null,
      variantImageUrl: chosenVariant?.imageUrl || prod.primaryImageUrl,
      variantPrice: chosenVariant?.price || prod.variants[0]?.price || 0,
      score: displayScore,
      rawScore,
      matchSource,
      availableVariants: toCandidateVariants(prod),
    });
  }

  scoredCandidates.sort(
    (a, b) => b.rawScore - a.rawScore || a.productName.localeCompare(b.productName)
  );
  const topWithRaw = scoredCandidates.slice(0, 4);
  const top = topWithRaw[0] || null;
  const second = topWithRaw[1] || null;
  const topCandidates: AiCatalogCandidate[] = topWithRaw.map(
    ({ rawScore: _raw, ...rest }) => rest
  );

  if (!top) {
    return {
      lineId,
      rawLine: extracted.rawLine,
      normalizedPhrase: normalizedPhrase || fullNormalized,
      productPhrase: basePhrase,
      formulaHint: extracted.formulaHint,
      sizeHint: extracted.sizeHint,
      selectAllFormulas,
      itemIntent: "FG_PRODUCT",
      quantity: resolvedQuantity,
      unitType: resolvedUnitType,
      unitPriceOverride: extracted.unitPriceOverride,
      freeKeyCategory: "CUSTOM",
      freeKeyDescription: null,
      status: "UNMATCHED",
      confidence: 0,
      matchedAliasId: null,
      matchedAliasScope: null,
      matchedAliasUsageCount: 0,
      selectedProductId: null,
      selectedVariantId: null,
      selectedVariantIds: [],
      candidates: [],
    };
  }

  const rawGapToSecond = second ? top.rawScore - second.rawScore : 50;
  const isClearHighConfidence =
    top.rawScore >= 95 && (rawGapToSecond >= 18 || top.matchSource === "LLM_RANKED");

  let status: AiParsedItemStatus;
  let selectedVariantIds: string[] = [];
  if (isClearHighConfidence && selectAllFormulas) {
    status = "MATCHED";
    selectedVariantIds = top.availableVariants.map((v) => v.id);
  } else if (isClearHighConfidence && top.variantId) {
    status = "MATCHED";
    selectedVariantIds = [top.variantId];
  } else if (isClearHighConfidence && !top.variantId) {
    status = "NEEDS_FORMULA";
  } else {
    status = "NEEDS_CONFIRM";
  }

  return {
    lineId,
    rawLine: extracted.rawLine,
    normalizedPhrase: normalizedPhrase || fullNormalized,
    productPhrase: basePhrase,
    formulaHint: extracted.formulaHint,
    sizeHint: extracted.sizeHint,
    selectAllFormulas,
    itemIntent: "FG_PRODUCT",
    quantity: resolvedQuantity,
    unitType: resolvedUnitType,
    unitPriceOverride: extracted.unitPriceOverride,
    freeKeyCategory: "CUSTOM",
    freeKeyDescription: null,
    status,
    confidence: Math.round((top.score / 100) * 100) / 100,
    matchedAliasId: null,
    matchedAliasScope: null,
    matchedAliasUsageCount: 0,
    selectedProductId: status === "MATCHED" || status === "NEEDS_FORMULA" ? top.productId : null,
    selectedVariantId: selectedVariantIds.length === 1 ? selectedVariantIds[0] : null,
    selectedVariantIds,
    candidates: topCandidates,
  };
}

export const QUOTATION_GLOBAL_ALIAS_PROTECTION_MIN_USAGE = 3;

/**
 * Selects the top relevant learned aliases to pass into Gemini's prompt (cap 60):
 * prioritizes aliases matching tokens/substrings in the pasted order text AND
 * customer-specific aliases before falling back to top-used global aliases.
 */
export function selectRelevantQuotationAliases(params: {
  aliases: AiAliasMemoryEntry[];
  rawText: string;
  companyId?: string | null;
  validProductIds: Set<string>;
  limit?: number;
}): AiAliasMemoryEntry[] {
  const limit = params.limit ?? 60;
  const normalizedOrderText = normalizeAliasPhrase(params.rawText);
  const orderTokens = new Set(
    normalizedOrderText
      .split(/\s+/)
      .filter((tok) => tok.length >= 2)
  );

  const scored = params.aliases
    .filter((a) => a.usageCount >= a.rejectCount && params.validProductIds.has(a.productId))
    .map((alias) => {
      let score = Math.min(25, Math.max(0, alias.usageCount - alias.rejectCount));

      if (params.companyId && alias.scopeKey === params.companyId) {
        score += 45;
      }

      if (alias.normalizedPhrase && normalizedOrderText.includes(alias.normalizedPhrase)) {
        score += 120;
      } else {
        const aliasTokens = alias.normalizedPhrase
          .split(/\s+/)
          .filter((tok) => tok.length >= 2);
        if (aliasTokens.length > 0 && orderTokens.size > 0) {
          let overlap = 0;
          for (const tok of aliasTokens) {
            if (orderTokens.has(tok) || normalizedOrderText.includes(tok)) {
              overlap += 1;
            }
          }
          if (overlap > 0) {
            score += Math.round((overlap / aliasTokens.length) * 70);
          }
        }
      }

      return { alias, score };
    });

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return b.alias.usageCount - a.alias.usageCount;
  });

  return scored.slice(0, limit).map((s) => s.alias);
}

export interface AliasWriteStrategyDecision {
  targetScopeKey: string;
  targetCompanyId: string | null;
  redirectedToCustomerOverride: boolean;
  resetUsageCountOnOverwrite: boolean;
}

/**
 * Prevents a single customer-specific correction from silently corrupting a high-trust
 * company-wide GLOBAL alias (usageCount >= 3) or inheriting the old product's trust score.
 */
export function resolveQuotationAliasWriteStrategy(params: {
  requestedScope: "GLOBAL" | "CUSTOMER";
  companyId?: string | null;
  nextProductId: string;
  nextVariantId: string | null;
  existingGlobalAlias?: {
    productId: string;
    variantId: string | null;
    usageCount: number;
  } | null;
}): AliasWriteStrategyDecision {
  if (params.requestedScope === "CUSTOMER" && params.companyId) {
    return {
      targetScopeKey: params.companyId,
      targetCompanyId: params.companyId,
      redirectedToCustomerOverride: false,
      resetUsageCountOnOverwrite: true,
    };
  }

  const existing = params.existingGlobalAlias;
  const isDifferentMapping = Boolean(
    existing &&
      (existing.productId !== params.nextProductId ||
        existing.variantId !== params.nextVariantId)
  );

  // Protect high-trust GLOBAL alias when editing inside a specific customer's deal/quote
  if (
    isDifferentMapping &&
    existing &&
    existing.usageCount >= QUOTATION_GLOBAL_ALIAS_PROTECTION_MIN_USAGE &&
    params.companyId
  ) {
    return {
      targetScopeKey: params.companyId,
      targetCompanyId: params.companyId,
      redirectedToCustomerOverride: true,
      resetUsageCountOnOverwrite: true,
    };
  }

  return {
    targetScopeKey: "GLOBAL",
    targetCompanyId: null,
    redirectedToCustomerOverride: false,
    resetUsageCountOnOverwrite: true,
  };
}
