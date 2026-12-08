import {
  normalizeAliasPhrase,
  selectRelevantQuotationAliases,
  type AiAliasMemoryEntry,
} from '@/lib/quotation/quotation-ai-parser';
import type { AiOverviewUnknownProduct } from './types';

export interface ProductBrainCatalogVariant {
  id: string;
  formula: string;
  fullName: string | null;
  thaiName: string | null;
  price: number;
}

export interface ProductBrainCatalogItem {
  id: string;
  name: string;
  brand: string | null;
  category: string | null;
  description: string | null;
  cartonQuantity: number | null;
  variants: ProductBrainCatalogVariant[];
}

export interface MatchedProductBrainResult {
  matchedAliases: Array<{
    alias: AiAliasMemoryEntry;
    product: ProductBrainCatalogItem;
    variant: ProductBrainCatalogVariant | null;
  }>;
  matchedProducts: ProductBrainCatalogItem[];
  promptBlock: string;
}

const THAI_COSMETIC_SYNONYMS: ReadonlyArray<readonly [string, string[]]> = [
  ['ว่านหางจระเข้', ['aloe', 'aloe vera']],
  ['ว่านหาง', ['aloe', 'aloe vera']],
  ['อโล', ['aloe', 'aloe vera']],
  ['เจล', ['gel']],
  ['น้ำมัน', ['oil']],
  ['นวด', ['massage']],
  ['แชมพู', ['shampoo']],
  ['ครีมนวด', ['conditioner']],
  ['ครีม', ['cream']],
  ['โลชั่น', ['lotion']],
  ['สครับ', ['scrub']],
  ['สบู่', ['soap']],
  ['เซรั่ม', ['serum']],
  ['มาส์ก', ['mask']],
  ['กันแดด', ['sunscreen', 'uv']],
  ['อาบน้ำ', ['shower', 'bath']],
  ['บำรุงผิว', ['body', 'skin']],
  ['เปปเปอร์มินต์', ['peppermint']],
  ['ลาเวนเดอร์', ['lavender']],
  ['กุหลาบ', ['rose']],
  ['น้ำนมข้าว', ['rice milk']],
];

/**
 * Expands Thai cosmetic terms into English equivalents so both Shared Product Brain
 * and the Map-to-Catalog picker match English SB Interlab product names reliably.
 */
export function expandThaiCosmeticSearchText(raw: string): string {
  const norm = normalizeAliasPhrase(raw);
  if (!norm) return '';
  const extras: string[] = [];
  for (const [thaiTerm, englishTerms] of THAI_COSMETIC_SYNONYMS) {
    if (norm.includes(thaiTerm)) {
      extras.push(...englishTerms);
    }
  }
  return extras.length > 0 ? `${norm} ${extras.join(' ')}` : norm;
}

function tokenizeForBrain(raw: string): string[] {
  return expandThaiCosmeticSearchText(raw)
    .split(/\s+/)
    .filter((tok) => tok.length >= 2);
}

/**
 * Shared Product Brain Matcher (unified with AI Quick Quote's QuotationProductAlias + Product Catalog):
 * Ranks learned aliases (CUSTOMER > GLOBAL) and catalog products matching the deal's chat/activity
 * or the user's "Ask anything" question so AI answers with real cartonQuantity, formulas, and prices.
 */
export function matchSharedProductBrain(params: {
  searchText: string;
  companyId: string | null;
  catalog: ProductBrainCatalogItem[];
  aliases: AiAliasMemoryEntry[];
  maxProducts?: number;
  maxAliases?: number;
}): MatchedProductBrainResult {
  const maxProducts = params.maxProducts ?? 14;
  const maxAliases = params.maxAliases ?? 12;
  const catalogById = new Map(params.catalog.map((p) => [p.id, p]));
  const normalizedSearch = expandThaiCosmeticSearchText(params.searchText);
  const searchTokens = new Set(tokenizeForBrain(params.searchText));

  // 1. Reuse AI Quick Quote's exact relevance selector for QuotationProductAlias
  const rankedAliases = selectRelevantQuotationAliases({
    aliases: params.aliases,
    rawText: params.searchText,
    companyId: params.companyId,
    validProductIds: new Set(catalogById.keys()),
    limit: maxAliases,
  });

  const matchedAliases: MatchedProductBrainResult['matchedAliases'] = [];
  const aliasBoostProductIds = new Set<string>();

  for (const alias of rankedAliases) {
    const product = catalogById.get(alias.productId);
    if (!product) continue;

    // Only keep aliases that actually relate to the text OR belong to this company
    const aliasTokens = tokenizeForBrain(alias.normalizedPhrase);
    const hasMatch =
      (alias.normalizedPhrase && normalizedSearch.includes(alias.normalizedPhrase)) ||
      aliasTokens.some((t) => searchTokens.has(t) || normalizedSearch.includes(t)) ||
      Boolean(params.companyId && alias.scopeKey === params.companyId);

    if (!hasMatch) continue;

    const variant = alias.variantId
      ? product.variants.find((v) => v.id === alias.variantId) ?? null
      : null;
    matchedAliases.push({ alias, product, variant });
    aliasBoostProductIds.add(product.id);
  }

  // 2. Match live Product catalog directly (English/Thai names, brands, categories, formulas)
  const scoredProducts: Array<{ product: ProductBrainCatalogItem; score: number }> = [];
  for (const prod of params.catalog) {
    let score = aliasBoostProductIds.has(prod.id) ? 100 : 0;

    const haystack = normalizeAliasPhrase(
      [
        prod.name,
        prod.brand || '',
        prod.category || '',
        prod.description ? prod.description.slice(0, 80) : '',
        ...prod.variants.slice(0, 8).map((v) => `${v.formula} ${v.thaiName || ''} ${v.fullName || ''}`),
      ].join(' ')
    );

    if (haystack && normalizedSearch) {
      const prodTokens = tokenizeForBrain(prod.name);
      let hitCount = 0;
      for (const tok of prodTokens) {
        if (tok.length >= 3 && (searchTokens.has(tok) || normalizedSearch.includes(tok))) {
          hitCount += 1;
        }
      }
      if (hitCount > 0) {
        score += hitCount * 28;
      }

      // Bonus for formula/Thai name hits
      for (const v of prod.variants.slice(0, 10)) {
        const vNorm = normalizeAliasPhrase(`${v.formula} ${v.thaiName || ''}`);
        if (vNorm.length >= 3 && normalizedSearch.includes(vNorm)) {
          score += 22;
          break;
        }
      }
    }

    if (score > 0) {
      scoredProducts.push({ product: prod, score });
    }
  }

  scoredProducts.sort((a, b) => b.score - a.score);
  const matchedProducts = scoredProducts.slice(0, maxProducts).map((s) => s.product);

  const aliasLines = matchedAliases.map(({ alias, product, variant }) => {
    const scopeTag = alias.scopeKey === 'GLOBAL' ? 'Global' : 'Customer';
    const ctnText = product.cartonQuantity ? `${product.cartonQuantity} pcs/ctn` : 'pcs/ctn N/A';
    const varText = variant ? ` / สูตร ${variant.formula} (฿${variant.price})` : '';
    return `- "${alias.normalizedPhrase}" [${scopeTag} Alias] => ${product.name}${varText} · ${ctnText}`;
  });

  const productLines = matchedProducts.map((p) => {
    const ctnText = p.cartonQuantity ? `${p.cartonQuantity} ชิ้น/ลัง` : 'ไม่ระบุจำนวนต่อลัง';
    const formulas = p.variants
      .slice(0, 6)
      .map((v) => `${v.formula}${v.price > 0 ? ` (฿${v.price})` : ''}`)
      .join(', ');
    return `- ${p.name}${p.brand ? ` [${p.brand}]` : ''} · บรรจุ ${ctnText}${
      formulas ? ` · สูตร: ${formulas}` : ''
    }`;
  });

  const sections: string[] = [];
  if (aliasLines.length > 0) {
    sections.push(`พจนานุกรมคำย่อสินค้าที่ทีมสอนไว้ (เชื่อมจาก AI Quick Quote):\n${aliasLines.join('\n')}`);
  }
  if (productLines.length > 0) {
    sections.push(`สินค้าในแค็ตตาล็อก SB Interlab ที่ใกล้เคียงกับบริบทนี้:\n${productLines.join('\n')}`);
  } else {
    sections.push(
      'สินค้าในแค็ตตาล็อก SB Interlab ที่ตรงกับบริบทนี้: ยังไม่พบสินค้าที่ตรงชื่อชัดเจนในแค็ตตาล็อก (หากลูกค้าเอ่ยถึงชื่อสินค้าที่ยังไม่รู้จัก ให้ใส่ใน unknownProducts เพื่อให้ทีมระบุว่าคือสินค้าตัวไหน หรือไม่ใช่สินค้าโรงงาน)'
    );
  }

  return {
    matchedAliases,
    matchedProducts,
    promptBlock: sections.join('\n\n'),
  };
}

/**
 * Removes dismissed non-catalog phrases and already-learned exact aliases from unknownProducts
 * so AI never keeps asking about terms the team already resolved.
 */
export function filterUnknownProductTerms(params: {
  rawTerms: AiOverviewUnknownProduct[];
  dismissedNormalizedPhrases: Set<string>;
  knownAliasNormalizedPhrases: Set<string>;
}): AiOverviewUnknownProduct[] {
  const seen = new Set<string>();
  const out: AiOverviewUnknownProduct[] = [];

  for (const item of params.rawTerms) {
    const cleanPhrase = (item.rawPhrase || '').trim().slice(0, 80);
    const norm = normalizeAliasPhrase(cleanPhrase);
    if (!norm || norm.length < 2) continue;
    if (seen.has(norm)) continue;
    if (params.dismissedNormalizedPhrases.has(norm)) continue;
    if (params.knownAliasNormalizedPhrases.has(norm)) continue;

    seen.add(norm);
    out.push({
      rawPhrase: cleanPhrase,
      contextNote: item.contextNote?.trim().slice(0, 140) || null,
    });
    if (out.length >= 3) break;
  }

  return out;
}
