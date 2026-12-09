"use server";

import { Prisma, ProductStatus } from "@prisma/client";
import { getCachedServerSession } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { requireAnyMenuPermission } from "@/lib/access/menu-guard";
import {
  DEFAULT_USD_THB_RATE,
  ProductListItemDTO,
  ProductOverviewDTO,
  extractFallbackGrossWeight,
} from "@/lib/product/product-dto";
import {
  ProductCatalogHistoryDetailDTO,
  ProductCatalogHistoryListItemDTO,
  SaveProductCatalogHistoryInput,
  normalizeCatalogCurrency,
  parseCatalogManualOverridesSnapshot,
  parseProductCatalogItemsSnapshot,
  parseProductCatalogOptionsSnapshot,
  sanitizeCatalogName,
} from "@/lib/product/catalog-history-dto";

async function requireCatalogHistoryAccess() {
  const session = await getCachedServerSession();
  if (!session?.user?.id) throw new Error("Unauthorized");
  await requireAnyMenuPermission(session.user.id, session.user.role, [
    "product",
    "quotation",
    "pipeline.information",
    "pipeline.quotation",
  ]);
  return session;
}

const LIST_ITEM_SELECT = {
  id: true,
  name: true,
  currency: true,
  exchangeRate: true,
  layoutMode: true,
  pricingMode: true,
  itemCount: true,
  previewProductNames: true,
  creatorId: true,
  savedAt: true,
  createdAt: true,
  updatedAt: true,
  creator: {
    select: {
      name: true,
      email: true,
      image: true,
    },
  },
} satisfies Prisma.ProductCatalogHistorySelect;

const DETAIL_ITEM_SELECT = {
  ...LIST_ITEM_SELECT,
  optionsSnapshot: true,
  itemsSnapshot: true,
  manualOverridesSnapshot: true,
} satisfies Prisma.ProductCatalogHistorySelect;

type RawListRow = Prisma.ProductCatalogHistoryGetPayload<{
  select: typeof LIST_ITEM_SELECT;
}>;

type RawDetailRow = Prisma.ProductCatalogHistoryGetPayload<{
  select: typeof DETAIL_ITEM_SELECT;
}>;

function mapListRow(row: RawListRow): ProductCatalogHistoryListItemDTO {
  return {
    id: row.id,
    name: row.name,
    currency: normalizeCatalogCurrency(row.currency),
    exchangeRate:
      typeof row.exchangeRate === "number" && Number.isFinite(row.exchangeRate) && row.exchangeRate > 0
        ? row.exchangeRate
        : DEFAULT_USD_THB_RATE,
    layoutMode: row.layoutMode === "grid" ? "grid" : "list",
    pricingMode: row.pricingMode === "manual" ? "manual" : "auto",
    itemCount: row.itemCount,
    previewProductNames: row.previewProductNames || [],
    creatorId: row.creatorId,
    creatorName: row.creator?.name || row.creator?.email || "Unknown",
    creatorImage: row.creator?.image || null,
    savedAt: row.savedAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function mapDetailRow(row: RawDetailRow): ProductCatalogHistoryDetailDTO {
  return {
    ...mapListRow(row),
    optionsSnapshot: parseProductCatalogOptionsSnapshot(row.optionsSnapshot),
    itemsSnapshot: parseProductCatalogItemsSnapshot(row.itemsSnapshot),
    manualOverridesSnapshot: parseCatalogManualOverridesSnapshot(
      row.manualOverridesSnapshot
    ),
  };
}

export async function getProductCatalogHistories(params?: {
  limit?: number;
}): Promise<{ catalogs: ProductCatalogHistoryListItemDTO[] }> {
  await requireCatalogHistoryAccess();
  const take = Math.min(300, Math.max(1, params?.limit ?? 200));

  const rows = await prisma.productCatalogHistory.findMany({
    select: LIST_ITEM_SELECT,
    orderBy: [{ savedAt: "desc" }, { createdAt: "desc" }],
    take,
  });

  return {
    catalogs: rows.map(mapListRow),
  };
}

export async function getProductCatalogHistoryById(
  id: string
): Promise<ProductCatalogHistoryDetailDTO | null> {
  await requireCatalogHistoryAccess();
  if (!id || !id.trim()) return null;

  const row = await prisma.productCatalogHistory.findUnique({
    where: { id },
    select: DETAIL_ITEM_SELECT,
  });

  return row ? mapDetailRow(row) : null;
}

function validateSavePayload(input: SaveProductCatalogHistoryInput) {
  const cleanName = sanitizeCatalogName(input.name || "");
  if (!cleanName) {
    throw new Error("Please enter a catalog name before saving.");
  }

  const parsedOptions = parseProductCatalogOptionsSnapshot(input.options);
  const parsedItems = parseProductCatalogItemsSnapshot(input.items);
  if (parsedItems.length === 0) {
    throw new Error("Please add at least 1 product to the catalog before saving.");
  }

  const parsedOverrides = parseCatalogManualOverridesSnapshot(input.manualOverrides);
  const previewProductNames = parsedItems
    .slice(0, 6)
    .map((item) => item.name)
    .filter(Boolean);

  return {
    cleanName,
    parsedOptions,
    parsedItems,
    parsedOverrides,
    previewProductNames,
  };
}

export async function createProductCatalogHistory(
  input: SaveProductCatalogHistoryInput
): Promise<{ success: true; catalog: ProductCatalogHistoryDetailDTO }> {
  const session = await requireCatalogHistoryAccess();
  const {
    cleanName,
    parsedOptions,
    parsedItems,
    parsedOverrides,
    previewProductNames,
  } = validateSavePayload(input);

  const now = new Date();
  const created = await prisma.productCatalogHistory.create({
    data: {
      name: cleanName,
      currency: parsedOptions.currency,
      exchangeRate: parsedOptions.exchangeRate,
      layoutMode: parsedOptions.layoutMode,
      pricingMode: parsedOptions.pricingMode,
      itemCount: parsedItems.length,
      previewProductNames,
      optionsSnapshot: parsedOptions as unknown as Prisma.InputJsonValue,
      itemsSnapshot: parsedItems as unknown as Prisma.InputJsonValue,
      manualOverridesSnapshot: parsedOverrides as unknown as Prisma.InputJsonValue,
      creatorId: session.user.id,
      savedAt: now,
    },
    select: DETAIL_ITEM_SELECT,
  });

  return {
    success: true,
    catalog: mapDetailRow(created),
  };
}

export async function updateProductCatalogHistory(
  id: string,
  input: SaveProductCatalogHistoryInput
): Promise<{ success: true; catalog: ProductCatalogHistoryDetailDTO }> {
  await requireCatalogHistoryAccess();
  if (!id || !id.trim()) {
    throw new Error("Catalog not found.");
  }

  const existing = await prisma.productCatalogHistory.findUnique({
    where: { id },
    select: { id: true },
  });
  if (!existing) {
    throw new Error("Saved catalog not found.");
  }

  const {
    cleanName,
    parsedOptions,
    parsedItems,
    parsedOverrides,
    previewProductNames,
  } = validateSavePayload(input);

  const now = new Date();
  const updated = await prisma.productCatalogHistory.update({
    where: { id },
    data: {
      name: cleanName,
      currency: parsedOptions.currency,
      exchangeRate: parsedOptions.exchangeRate,
      layoutMode: parsedOptions.layoutMode,
      pricingMode: parsedOptions.pricingMode,
      itemCount: parsedItems.length,
      previewProductNames,
      optionsSnapshot: parsedOptions as unknown as Prisma.InputJsonValue,
      itemsSnapshot: parsedItems as unknown as Prisma.InputJsonValue,
      manualOverridesSnapshot: parsedOverrides as unknown as Prisma.InputJsonValue,
      savedAt: now,
    },
    select: DETAIL_ITEM_SELECT,
  });

  return {
    success: true,
    catalog: mapDetailRow(updated),
  };
}

export async function deleteProductCatalogHistory(
  id: string
): Promise<{ success: true; deletedId: string }> {
  const session = await requireCatalogHistoryAccess();

  const existing = await prisma.productCatalogHistory.findUnique({
    where: { id },
    select: { id: true, creatorId: true },
  });
  if (!existing) {
    throw new Error("Saved catalog not found.");
  }

  const canDelete =
    existing.creatorId === session.user.id ||
    session.user.role === "ADMIN" ||
    session.user.role === "MANAGEMENT";

  if (!canDelete) {
    throw new Error("Forbidden");
  }

  await prisma.productCatalogHistory.delete({
    where: { id },
  });

  return { success: true, deletedId: id };
}

export async function getCatalogRestorePayload(id: string): Promise<{
  catalog: ProductCatalogHistoryDetailDTO;
  selectedProducts: ProductListItemDTO[];
  initialOverviews: ProductOverviewDTO[];
  missingProductCount: number;
}> {
  await requireCatalogHistoryAccess();
  const catalog = await getProductCatalogHistoryById(id);
  if (!catalog) {
    throw new Error("Saved catalog not found.");
  }

  const productIds = Array.from(
    new Set(catalog.itemsSnapshot.map((item) => item.productId).filter(Boolean))
  );

  const rawProducts =
    productIds.length > 0
      ? await prisma.product.findMany({
          where: { id: { in: productIds } },
          include: {
            variants: {
              include: {
                customPrices: {
                  include: {
                    company: {
                      select: {
                        id: true,
                        name: true,
                        displayName: true,
                      },
                    },
                  },
                },
              },
              orderBy: [{ order: "asc" }, { createdAt: "asc" }, { id: "asc" }],
            },
          },
        })
      : [];

  const productMap = new Map(rawProducts.map((p) => [p.id, p]));
  const selectedProducts: ProductListItemDTO[] = [];
  const initialOverviews: ProductOverviewDTO[] = [];
  let missingProductCount = 0;

  for (const pid of productIds) {
    const p = productMap.get(pid);
    if (!p) {
      missingProductCount += 1;
      continue;
    }

    const variants = p.variants || [];
    const prices = variants.map((v) => v.price).filter((pr) => pr > 0);
    const defaultVariant = variants.find((v) => v.isDefault) || variants[0];
    const anyGwVariant = variants.find(
      (v) => v.cartonGrossWeight && v.cartonGrossWeight > 0
    );
    const fallbackGw = extractFallbackGrossWeight(p.websiteUrl);
    const grossWeights = variants
      .map((v) => v.cartonGrossWeight)
      .filter((w): w is number => typeof w === "number" && w > 0);
    const resolvedGw =
      (defaultVariant?.cartonGrossWeight && defaultVariant.cartonGrossWeight > 0
        ? defaultVariant.cartonGrossWeight
        : anyGwVariant?.cartonGrossWeight) ?? fallbackGw;

    const formulas = variants
      .map((v) => v.formula)
      .filter((f): f is string => Boolean(f && f.trim() !== ""));
    const availableFormulas = variants
      .filter((v) => (v.status ?? ProductStatus.AVAILABLE) === ProductStatus.AVAILABLE)
      .map((v) => v.formula)
      .filter((f): f is string => Boolean(f && f.trim() !== ""));

    selectedProducts.push({
      id: p.id,
      name: p.name,
      brand: p.brand,
      category: p.category,
      description: p.description,
      websiteUrl: p.websiteUrl,
      status: p.status,
      starRating: p.starRating || 0,
      hsCode: p.hsCode,
      cbm: p.cbm,
      cartonDimension: p.cartonDimension,
      cartonWidth: p.cartonWidth,
      cartonLength: p.cartonLength,
      cartonHeight: p.cartonHeight,
      cartonQuantity: p.cartonQuantity,
      cartonGrossWeight: resolvedGw,
      minGrossWeight: grossWeights.length > 0 ? Math.min(...grossWeights) : fallbackGw,
      maxGrossWeight: grossWeights.length > 0 ? Math.max(...grossWeights) : fallbackGw,
      variantCount: variants.length,
      minPrice: prices.length > 0 ? Math.min(...prices) : 0,
      maxPrice: prices.length > 0 ? Math.max(...prices) : 0,
      primaryImageUrl:
        defaultVariant?.imageUrl ||
        variants.find((v) => v.imageUrl && v.imageUrl.trim() !== "")?.imageUrl ||
        null,
      formulas,
      availableFormulas,
      createdAt: p.createdAt.toISOString(),
      updatedAt: p.updatedAt.toISOString(),
      revision: p.updatedAt.toISOString(),
    });

    initialOverviews.push({
      id: p.id,
      name: p.name,
      brand: p.brand,
      category: p.category,
      description: p.description,
      websiteUrl: p.websiteUrl,
      status: p.status,
      starRating: p.starRating || 0,
      hsCode: p.hsCode,
      cartonDimension: p.cartonDimension,
      cartonWidth: p.cartonWidth,
      cartonLength: p.cartonLength,
      cartonHeight: p.cartonHeight,
      cbm: p.cbm,
      cartonQuantity: p.cartonQuantity,
      cartonGrossWeight: resolvedGw,
      remark: p.remark,
      variants: variants.map((v) => ({
        id: v.id,
        productId: v.productId,
        sku: v.sku,
        fullName: v.fullName,
        thaiName: v.thaiName,
        formula: v.formula,
        imageUrl: v.imageUrl,
        price: v.price,
        productCost: v.productCost,
        priceCondition: v.priceCondition,
        netWeight: v.netWeight,
        cartonGrossWeight: v.cartonGrossWeight,
        status: v.status,
        isDefault: v.isDefault,
        order: v.order,
        customPrices: v.customPrices.map((cp) => ({
          id: cp.id,
          companyId: cp.companyId,
          companyName: cp.company.displayName || cp.company.name,
          price: cp.price,
        })),
      })),
      createdAt: p.createdAt.toISOString(),
      updatedAt: p.updatedAt.toISOString(),
    });
  }

  return {
    catalog,
    selectedProducts,
    initialOverviews,
    missingProductCount,
  };
}
