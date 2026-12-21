import assert from "node:assert/strict";
import test from "node:test";
import {
  selectCandidateCatalogForOrder,
  tryZeroTokenDeterministicParse,
} from "./quotation-ai-prefilter";
import type { AiAliasMemoryEntry, AiCatalogProductSummary } from "./quotation-ai-parser";

function makeCatalog(count: number): AiCatalogProductSummary[] {
  const items: AiCatalogProductSummary[] = [
    {
      id: "prod_vite_500",
      name: "Carebeau Vitamin E Moisturizing Cream 500ml",
      brand: "Carebeau",
      category: "Body Cream",
      description: "ครีมวิตามินอี 500 มล",
      primaryImageUrl: null,
      cartonQuantity: 24,
      variants: [
        {
          id: "var_vite_orig",
          formula: "Original",
          fullName: "Carebeau Vitamin E Cream 500ml Original",
          thaiName: "วิตามินอี 500",
          price: 85,
          imageUrl: null,
        },
      ],
    },
    {
      id: "prod_massage_450",
      name: "Carebeau Spa Massage Oil 450ml",
      brand: "Carebeau",
      category: "Massage Oil",
      description: "น้ำมันนวดสปา 450 มล",
      primaryImageUrl: null,
      cartonQuantity: 24,
      variants: [
        {
          id: "var_msg_lav",
          formula: "Lavender",
          fullName: "Lavender",
          thaiName: "ลาเวนเดอร์",
          price: 95,
          imageUrl: null,
        },
      ],
    },
  ];
  for (let i = 0; i < count; i++) {
    items.push({
      id: `prod_filler_${i}`,
      name: `Filler Cosmetic Item ${i} 100ml`,
      brand: "Other",
      category: "Misc",
      description: null,
      primaryImageUrl: null,
      cartonQuantity: 12,
      variants: [
        {
          id: `var_filler_${i}`,
          formula: "Standard",
          fullName: `Filler ${i}`,
          thaiName: null,
          price: 50,
          imageUrl: null,
        },
      ],
    });
  }
  return items;
}

test("quotation-ai-prefilter: shrinks 100+ catalog down to top 28 candidates while pinning matched aliases", () => {
  const catalog = makeCatalog(104); // 106 total products
  const selected = selectCandidateCatalogForOrder({
    catalog,
    rawText: "น้ำมันนวด 450 2 ลัง\nวิตามินอีครีม 500 3 ลัง",
    matchedAliasProductIds: ["prod_filler_99"],
    maxProducts: 28,
  });

  assert.equal(selected.length, 28);
  const ids = new Set(selected.map((p) => p.id));
  assert.ok(ids.has("prod_filler_99"), "Pinned alias product must always be included");
  assert.ok(ids.has("prod_massage_450"), "Thai synonym + size match must be included");
  assert.ok(ids.has("prod_vite_500"), "Vitamin E 500ml match must be included");
});

test("quotation-ai-prefilter: triggers 0-token fast-path on clean alias orders and defers complex orders to LLM", () => {
  const catalog = makeCatalog(30);
  const aliases: AiAliasMemoryEntry[] = [
    {
      id: "alias_1",
      scopeKey: "GLOBAL",
      companyId: null,
      normalizedPhrase: "วิตามินอี 500",
      rawExamples: ["วิตามินอี 500"],
      productId: "prod_vite_500",
      variantId: "var_vite_orig",
      defaultUnitType: "CARTON",
      usageCount: 10,
      rejectCount: 0,
      lastUsedAt: new Date().toISOString(),
    },
  ];

  const cleanHit = tryZeroTokenDeterministicParse({
    rawText: "วิตามินอี 500 2 ลัง",
    companyId: null,
    catalog,
    aliases,
  });
  assert.ok(cleanHit, "Clean learned alias line should resolve with 0 LLM tokens");
  assert.equal(cleanHit.items[0]?.selectedProductId, "prod_vite_500");

  const complexMiss = tryZeroTokenDeterministicParse({
    rawText: "น้ำมันนวด 450 ทุกสูตร อย่างละ 2 ลัง\nค่าขนส่ง Lalamove 450 บาท",
    companyId: null,
    catalog,
    aliases,
  });
  assert.equal(complexMiss, null, "All-formulas / shipping prose must still route to LLM");
});
