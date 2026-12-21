import {
  extractOrderLinesDeterministically,
  matchExtractedLineAgainstMemoryAndCatalog,
  normalizeAliasPhrase,
  type AiAliasMemoryEntry,
  type AiCatalogProductSummary,
  type AiExtractedLine,
  type AiParsedOrderItemDTO,
} from "./quotation-ai-parser";

export interface PrefilterCatalogItem {
  id: string;
  name: string;
  brand?: string | null;
  category?: string | null;
  description?: string | null;
  variants: Array<{
    id: string;
    formula: string;
    fullName?: string | null;
    thaiName?: string | null;
  }>;
}

const THAI_TO_EN_CATALOG_SYNONYMS: Array<[RegExp, string[]]> = [
  [/น้ำมันนวด|นวด/i, ["massage", "oil"]],
  [/อาบน้ำ|เจลอาบน้ำ|สบู่เหลว/i, ["shower", "bath", "gel", "cream"]],
  [/โกทมิล|นมแพะ/i, ["goat", "milk"]],
  [/ดีย่า|deya/i, ["deya"]],
  [/วิตามินอี|วิตอี|vit\s*e/i, ["vitamin", "e"]],
  [/ทรีทเม้น|ทรีทเมนท์|แว็กซ์ผม|หมักผม/i, ["treatment", "wax", "hair"]],
  [/เคราติน/i, ["keratin"]],
  [/แชมพู|สระผม/i, ["shampoo"]],
  [/ครีมนวด|คอนดิชันเนอร์/i, ["conditioner"]],
  [/เซรั่ม/i, ["serum"]],
  [/โลชั่น|ทาตัว/i, ["lotion", "body"]],
  [/สครับ|ขัดผิว/i, ["scrub"]],
  [/สเปรย์|จัดแต่งทรง/i, ["spray", "styling"]],
  [/ครีมยืด|ยืดผม/i, ["straightening", "straight", "perm"]],
  [/เปลี่ยนสี|ย้อมผม|สีผม|แฟนตาซี/i, ["color", "colour", "fantasy", "wax"]],
  [/แคร์บิว|carebeau/i, ["carebeau"]],
  [/หอม|homm/i, ["homm"]],
  [/มิโอ|mioskin/i, ["mioskin"]],
  [/พูร่า|pura/i, ["pura"]],
  [/รักแร้|ใต้วงแขน/i, ["underarm", "armpit"]],
  [/กันแดด/i, ["sunscreen", "sun", "uv"]],
];

function extractSearchSignals(rawText: string): {
  tokens: string[];
  sizes: string[];
} {
  const lower = rawText.toLowerCase();
  const tokenSet = new Set<string>();

  for (const m of lower.matchAll(/[a-z0-9]{2,}|[\u0E00-\u0E7F]{2,}/g)) {
    const t = m[0];
    if (t.length >= 2) tokenSet.add(t);
  }
  for (const [pattern, extras] of THAI_TO_EN_CATALOG_SYNONYMS) {
    if (pattern.test(rawText)) {
      for (const word of extras) tokenSet.add(word);
    }
  }

  const sizeSet = new Set<string>();
  for (const m of lower.matchAll(/\b(\d{2,4})\s*(?:ml|g|gm|กรัม|มล)?\b/g)) {
    const num = Number(m[1]);
    if (num >= 30 && num <= 5000) sizeSet.add(m[1]);
  }

  return {
    tokens: Array.from(tokenSet).slice(0, 80),
    sizes: Array.from(sizeSet).slice(0, 20),
  };
}

/**
 * Selects only the most relevant candidate products (default max 28) for the Quotation AI
 * prompt instead of dumping the entire 100+ product catalog JSON on every parse click.
 * Always pins all alias-matched product IDs first so learned team shortcuts never miss.
 */
export function selectCandidateCatalogForOrder<T extends PrefilterCatalogItem>(params: {
  catalog: T[];
  rawText: string;
  matchedAliasProductIds: string[];
  maxProducts?: number;
}): T[] {
  const maxProducts = Math.max(10, params.maxProducts ?? 28);
  if (params.catalog.length <= maxProducts) {
    return params.catalog;
  }

  const pinnedIds = new Set(params.matchedAliasProductIds);
  const { tokens, sizes } = extractSearchSignals(params.rawText);

  const scored = params.catalog.map((product) => {
    const haystack = [
      product.name,
      product.brand || "",
      product.category || "",
      product.description || "",
      ...product.variants.map((v) => `${v.formula} ${v.fullName || ""} ${v.thaiName || ""}`),
    ]
      .join(" ")
      .toLowerCase();

    let score = pinnedIds.has(product.id) ? 1000 : 0;

    for (const token of tokens) {
      if (haystack.includes(token)) {
        score += token.length >= 4 ? 12 : 6;
      }
    }
    for (const sz of sizes) {
      if (haystack.includes(sz)) {
        score += 18;
      }
    }

    return { product, score };
  });

  scored.sort((a, b) => b.score - a.score || a.product.name.localeCompare(b.product.name));
  return scored.slice(0, maxProducts).map((s) => s.product);
}

const COMPLEX_ORDER_RE =
  /(?:ทุกสูตร|ทุกกลิ่น|ทุกสี|ทุกแบบ|all\s+formula|all\s+scent|อย่างละ|สูตรละ|ค่าส่ง|ค่าขนส่ง|lalamove|freight|shipping|sample|ค่าตัวอย่าง|อย่างน้อย|ส่วนลด|ราคาพิเศษ)/i;

/**
 * Zero-token fast-path: when every line of a pasted order resolves deterministically with
 * high confidence via learned aliases or exact catalog matches (and contains no complex
 * shipping/all-formula prose), skip Gemini completely (0 tokens, <20ms).
 */
export function tryZeroTokenDeterministicParse(params: {
  rawText: string;
  companyId: string | null;
  catalog: AiCatalogProductSummary[];
  aliases: AiAliasMemoryEntry[];
}): { extractedLines: AiExtractedLine[]; items: AiParsedOrderItemDTO[] } | null {
  if (!params.rawText.trim() || COMPLEX_ORDER_RE.test(params.rawText)) {
    return null;
  }
  const lines = extractOrderLinesDeterministically(params.rawText);
  if (lines.length === 0) return null;

  const items = lines.map((line, index) =>
    matchExtractedLineAgainstMemoryAndCatalog({
      lineId: `ai_line_${index + 1}`,
      extracted: line,
      companyId: params.companyId,
      catalog: params.catalog,
      aliases: params.aliases,
    })
  );

  const allResolvedCleanly = items.every(
    (it) =>
      it.itemIntent === "FG_PRODUCT" &&
      it.status === "MATCHED" &&
      Boolean(it.selectedProductId) &&
      (it.matchedAliasScope === "CUSTOMER" ||
        it.matchedAliasScope === "GLOBAL" ||
        (it.confidence >= 0.9 && normalizeAliasPhrase(it.productPhrase).length >= 3))
  );

  return allResolvedCleanly ? { extractedLines: lines, items } : null;
}
