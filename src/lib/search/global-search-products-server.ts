import "server-only";

import prisma from "@/lib/prisma";
import { CRM_CACHE_TAGS, cachedQuery } from "@/lib/cache/crm-cache";
import { prepareSmartSearchQuery, scoreSmartSearch } from "@/lib/smart-search";
import {
  buildGlobalSearchProductItem,
  resolveProductMatchHint,
  type GlobalSearchProductItem,
} from "./global-search-dto";

const MAX_PRODUCTS = 12;

interface IndexedProductEntry {
  item: GlobalSearchProductItem;
  description: string | null;
  allFormulas: string[];
  skus: string[];
  thaiNames: string[];
  fullNames: string[];
}

async function getCachedProductSearchIndex(): Promise<IndexedProductEntry[]> {
  return cachedQuery(
    async () => {
      const rows = await prisma.product.findMany({
        select: {
          id: true,
          name: true,
          brand: true,
          category: true,
          description: true,
          websiteUrl: true,
          status: true,
          starRating: true,
          hsCode: true,
          cartonDimension: true,
          cartonWidth: true,
          cartonLength: true,
          cartonHeight: true,
          cbm: true,
          cartonQuantity: true,
          variants: {
            select: {
              id: true,
              sku: true,
              fullName: true,
              thaiName: true,
              formula: true,
              imageUrl: true,
              price: true,
              priceCondition: true,
              cartonGrossWeight: true,
              status: true,
              isDefault: true,
            },
            orderBy: [{ order: "asc" }, { createdAt: "asc" }, { id: "asc" }],
          },
        },
        orderBy: [{ starRating: "desc" }, { updatedAt: "desc" }, { name: "asc" }],
      });

      return rows.map((row) => {
        const item = buildGlobalSearchProductItem(row);
        const allFormulas: string[] = [];
        const skus: string[] = [];
        const thaiNames: string[] = [];
        const fullNames: string[] = [];

        for (const v of row.variants) {
          if (v.formula?.trim()) allFormulas.push(v.formula.trim());
          if (v.sku?.trim()) skus.push(v.sku.trim());
          if (v.thaiName?.trim()) thaiNames.push(v.thaiName.trim());
          if (v.fullName?.trim()) fullNames.push(v.fullName.trim());
        }

        return {
          item,
          description: row.description,
          allFormulas,
          skus,
          thaiNames,
          fullNames,
        };
      });
    },
    ["crm-global-search-products-v1"],
    {
      revalidate: 300,
      tags: [CRM_CACHE_TAGS.productList],
    }
  );
}

export async function searchProductsForQuery(
  query: string
): Promise<GlobalSearchProductItem[]> {
  const index = await getCachedProductSearchIndex();
  const prepared = prepareSmartSearchQuery(query);
  if (prepared.tokens.length === 0) return [];

  const scored: Array<{
    entry: IndexedProductEntry;
    score: number;
    idx: number;
  }> = [];

  for (let idx = 0; idx < index.length; idx++) {
    const entry = index[idx];
    const baseScore = scoreSmartSearch(
      [entry.item.name, entry.item.brand, entry.item.category, entry.item.hsCode],
      [
        ...entry.allFormulas,
        ...entry.thaiNames,
        ...entry.skus,
        ...entry.fullNames,
        entry.description,
      ],
      prepared
    );

    if (baseScore > 0) {
      const availabilityBoost = entry.item.status === "AVAILABLE" ? 8 : 0;
      const topSellBoost = entry.item.isTopSell ? 3 : 0;
      scored.push({
        entry,
        score: baseScore + availabilityBoost + topSellBoost,
        idx,
      });
    }
  }

  scored.sort((a, b) => b.score - a.score || a.idx - b.idx);

  return scored.slice(0, MAX_PRODUCTS).map(({ entry }) => {
    const matchedHint = resolveProductMatchHint(
      {
        name: entry.item.name,
        hsCode: entry.item.hsCode,
        formulas: entry.allFormulas,
        skus: entry.skus,
        thaiNames: entry.thaiNames,
      },
      query
    );
    return matchedHint ? { ...entry.item, matchedHint } : entry.item;
  });
}
