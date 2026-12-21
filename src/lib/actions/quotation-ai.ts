"use server";

import { Prisma, ProductStatus } from "@prisma/client";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { getUserVisibleMenuKeys } from "@/lib/actions/permission";
import { aiGateway } from "@/lib/ai/gateway";
import { GoogleGeminiAdapter } from "@/lib/ai/adapters/gemini";
import { normalizeFreeKeyCategory } from "@/lib/quotation/quotation-dto";
import { buildPrismaTokenSearchWhere } from "@/lib/smart-search";
import {
  AiAliasMemoryEntry,
  AiCatalogProductSummary,
  AiExtractedLine,
  AiLearningFeedbackInput,
  AiOrderUnitType,
  AiParsedOrderItemDTO,
  QuotationProductAliasDTO,
  extractOrderLinesDeterministically,
  matchExtractedLineAgainstMemoryAndCatalog,
  normalizeAliasPhrase,
  resolveQuotationAliasWriteStrategy,
  selectRelevantQuotationAliases,
} from "@/lib/quotation/quotation-ai-parser";
import {
  selectCandidateCatalogForOrder,
  tryZeroTokenDeterministicParse,
} from "@/lib/quotation/quotation-ai-prefilter";

aiGateway.registerAdapter("GOOGLE_GEMINI", new GoogleGeminiAdapter());

async function requireQuotationAiAccess() {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    throw new Error("Unauthorized");
  }
  const role = session.user.role || "GENERAL";
  if (role !== "ADMIN") {
    const visibleKeys = await getUserVisibleMenuKeys(session.user.id);
    if (
      !visibleKeys.includes("quotation") &&
      !visibleKeys.includes("product") &&
      !visibleKeys.includes("pipeline.quotation") &&
      !visibleKeys.includes("pipeline.information")
    ) {
      throw new Error("Forbidden");
    }
  }
  return session;
}

interface GeminiParsedResponse {
  items: Array<{
    rawLine: string;
    itemIntent: "FG_PRODUCT" | "FREE_KEY";
    productPhrase: string;
    formulaHint?: string | null;
    sizeHint?: string | null;
    selectAllFormulas?: boolean;
    quantity?: number;
    unitType?: "CARTON" | "UNIT" | "NONE";
    unitPriceOverride?: number | null;
    freeKeyCategory?: string | null;
    freeKeyDescription?: string | null;
    matchedProductId?: string | null;
    matchedVariantId?: string | null;
    confidence?: number | null;
  }>;
}

const GEMINI_ORDER_PARSE_SCHEMA = {
  type: "OBJECT",
  properties: {
    items: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          rawLine: { type: "STRING" },
          itemIntent: { type: "STRING", enum: ["FG_PRODUCT", "FREE_KEY"] },
          productPhrase: { type: "STRING" },
          formulaHint: { type: "STRING", nullable: true },
          sizeHint: { type: "STRING", nullable: true },
          selectAllFormulas: { type: "BOOLEAN" },
          quantity: { type: "NUMBER" },
          unitType: { type: "STRING", enum: ["CARTON", "UNIT", "NONE"] },
          unitPriceOverride: { type: "NUMBER", nullable: true },
          freeKeyCategory: {
            type: "STRING",
            enum: ["SHIPPING", "SAMPLE", "FEE", "CUSTOM"],
          },
          freeKeyDescription: { type: "STRING", nullable: true },
          matchedProductId: { type: "STRING", nullable: true },
          matchedVariantId: { type: "STRING", nullable: true },
          confidence: { type: "NUMBER", nullable: true },
        },
        required: [
          "rawLine",
          "itemIntent",
          "productPhrase",
          "selectAllFormulas",
          "quantity",
          "unitType",
        ],
      },
    },
  },
  required: ["items"],
};

function parseRawExamples(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
    .map((v) => v.trim())
    .slice(0, 6);
}

export async function parseQuotationOrderText(input: {
  rawText: string;
  companyId?: string | null;
}): Promise<{
  items: AiParsedOrderItemDTO[];
  usedLlm: boolean;
  fallbackNotice: string | null;
  learnedAliasCount: number;
  catalogProducts: AiCatalogProductSummary[];
}> {
  await requireQuotationAiAccess();

  const rawText = (input.rawText || "").trim();
  if (!rawText) {
    throw new Error("Please paste order text before analyzing.");
  }
  const boundedText = rawText.length > 6000 ? rawText.slice(0, 6000) : rawText;
  const companyId = input.companyId || null;

  const scopeKeys = companyId ? [companyId, "GLOBAL"] : ["GLOBAL"];

  const [rawProducts, rawAliases] = await Promise.all([
    prisma.product.findMany({
      where: { status: ProductStatus.AVAILABLE },
      orderBy: [{ name: "asc" }],
      select: {
        id: true,
        name: true,
        brand: true,
        category: true,
        description: true,
        cartonQuantity: true,
        variants: {
          where: { status: ProductStatus.AVAILABLE },
          orderBy: [{ order: "asc" }, { createdAt: "asc" }, { id: "asc" }],
          select: {
            id: true,
            formula: true,
            fullName: true,
            thaiName: true,
            price: true,
            imageUrl: true,
            isDefault: true,
          },
        },
      },
    }),
    prisma.quotationProductAlias.findMany({
      where: { scopeKey: { in: scopeKeys } },
      orderBy: [{ usageCount: "desc" }, { lastUsedAt: "desc" }],
      take: 400,
    }),
  ]);

  const catalog: AiCatalogProductSummary[] = rawProducts
    .filter((p) => p.variants.length > 0)
    .map((p) => {
      const defVar = p.variants.find((v) => v.isDefault) || p.variants[0];
      return {
        id: p.id,
        name: p.name,
        brand: p.brand,
        category: p.category,
        description: p.description,
        primaryImageUrl:
          defVar?.imageUrl ||
          p.variants.find((v) => v.imageUrl && v.imageUrl.trim() !== "")?.imageUrl ||
          null,
        cartonQuantity: p.cartonQuantity,
        variants: p.variants.map((v) => ({
          id: v.id,
          formula: v.formula?.trim() || v.fullName || "Standard",
          fullName: v.fullName,
          thaiName: v.thaiName,
          price: v.price,
          imageUrl: v.imageUrl,
        })),
      };
    });

  const aliases: AiAliasMemoryEntry[] = rawAliases.map((a) => ({
    id: a.id,
    scopeKey: a.scopeKey,
    companyId: a.companyId,
    normalizedPhrase: a.normalizedPhrase,
    rawExamples: parseRawExamples(a.rawExamples),
    productId: a.productId,
    variantId: a.variantId,
    defaultUnitType:
      a.defaultUnitType === "UNIT"
        ? "UNIT"
        : a.defaultUnitType === "CARTON"
        ? "CARTON"
        : null,
    usageCount: a.usageCount,
    rejectCount: a.rejectCount,
    lastUsedAt: a.lastUsedAt.toISOString(),
  }));

  let extractedLines: AiExtractedLine[] = [];
  let usedLlm = false;
  let fallbackNotice: string | null = null;

  const fastPath = tryZeroTokenDeterministicParse({
    rawText: boundedText,
    companyId,
    catalog,
    aliases,
  });
  if (fastPath) {
    return {
      items: fastPath.items,
      usedLlm: false,
      fallbackNotice: null,
      learnedAliasCount: aliases.length,
      catalogProducts: catalog,
    };
  }

  const apiKey =
    process.env.GOOGLE_GEMINI_API_KEY ||
    process.env.GEMINI_API_KEY ||
    process.env.GOOGLE_API_KEY ||
    "";

  if (apiKey.trim()) {
    try {
      const catalogById = new Map(catalog.map((p) => [p.id, p]));
      const relevantAliases = selectRelevantQuotationAliases({
        aliases,
        rawText: boundedText,
        companyId,
        validProductIds: new Set(catalogById.keys()),
        limit: 60,
      });

      const candidateCatalog = selectCandidateCatalogForOrder({
        catalog,
        rawText: boundedText,
        matchedAliasProductIds: relevantAliases.map((a) => a.productId),
        maxProducts: 28,
      });
      const compactCatalog = candidateCatalog.map((p) => ({
        id: p.id,
        n: p.name,
        th: p.description ? p.description.slice(0, 40) : undefined,
        v: p.variants.map((v) => ({
          id: v.id,
          f: v.formula,
        })),
      }));

      const learnedHints = relevantAliases.map((a) => {
        const prod = catalogById.get(a.productId)!;
        const vari = a.variantId
          ? prod.variants.find((v) => v.id === a.variantId)
          : null;
        return `"${a.normalizedPhrase}" => productId=${prod.id} (${prod.name}${
          vari ? ` / variantId=${vari.id} ${vari.formula}` : ""
        })`;
      });

      const systemInstruction = `You are an expert B2B Export Order Parser for SB Interlab (Thai hair & body cosmetics manufacturer: Carebeau, Homm, Deya, Pura, Mioskin, Beauty Nature).
Extract every order line from casual Thai, English, or mixed chat messages (LINE / WhatsApp / Email) into clean JSON items.
Rules:
1. Ignore greetings or polite filler ("สวัสดีครับ", "ขอใบเสนอราคา", "ขอบคุณครับ").
2. Separate product orders (itemIntent="FG_PRODUCT") from non-product charges like shipping/Lalamove/freight/customs/sample fees (itemIntent="FREE_KEY").
3. CRITICAL — Bare Pack Sizes vs Order Quantity:
   - In Thai cosmetic shorthand, bare numbers like "450", "500", "700", "900", "1000", "3000" (without "ลัง"/"ctn"/"ชิ้น"/"pcs") mean PACK SIZE in ml or g!
   - Example: "น้ำมันนวด 450 ทุกสูตร อย่างละ 2 ลัง" => productPhrase="น้ำมันนวด 450", sizeHint="450", selectAllFormulas=true, quantity=2, unitType="CARTON".
   - Example: "อาบน้ำโกทมิล 1000" => productPhrase="อาบน้ำโกทมิล 1000", sizeHint="1000" (matches 1000g or 1000ml), quantity=0, unitType="NONE" (rate quote — DO NOT invent a carton quantity!).
   - Example: "ดีย่าเจล 1000" => Deya Shower Gel (1000g), sizeHint="1000", quantity=0, unitType="NONE".
   - Example: "วิตามินอีครีม 500" => Carebeau Vitamin E Moisturizing Cream (500ml), sizeHint="500", quantity=0, unitType="NONE".
4. Detect "all formulas" phrases carefully:
   - "ทุกสูตร", "ทุกกลิ่น", "ทุกสี", "ทุกแบบ", "all formulas", "all scents" => selectAllFormulas=true, matchedVariantId=null.
   - "อย่างละ 2 ลัง", "สูตรละ 2 ลัง", "2 ctns each" => quantity=2, unitType="CARTON" (applied to each formula).
5. Detect unitType carefully:
   - "ลัง", "หีบ", "กล่อง", "ctn", "ctns", "carton", "box" => "CARTON"
   - "ชิ้น", "ขวด", "กระปุก", "ซอง", "หลอด", "pcs", "unit" => "UNIT"
   - If NO order quantity is mentioned on the line (e.g. "อาบน้ำโกทมิล 1000" or "วิตามินอีครีม 500"), set quantity=0 and unitType="NONE".
6. Extract productPhrase cleanly WITHOUT quantity/unit/all-formulas words (keep pack size if part of the shorthand, e.g. "น้ำมันนวด 450", "ชุดคู่", "ครีมยืด").
7. Match ONLY to exact productId and variantId from the provided ACTIVE CATALOG or LEARNED ALIASES. If unsure (e.g. unknown shorthand like "ชุดคู่" not in Learned Aliases), set matchedProductId=null or lower confidence (0.4-0.65). NEVER invent IDs.`;

      const prompt = `${
        learnedHints.length > 0
          ? `LEARNED TEAM ALIASES (highest priority):\n${learnedHints.join("\n")}\n\n`
          : ""
      }ACTIVE CATALOG (JSON):\n${JSON.stringify(compactCatalog)}\n\nRAW CUSTOMER ORDER TEXT:\n"""\n${boundedText}\n"""`;

      const adapter = aiGateway.getAdapter("GOOGLE_GEMINI");
      let aiRes;
      try {
        aiRes = await adapter.generateStructured<GeminiParsedResponse>({
          providerKey: "GOOGLE_GEMINI",
          modelId: "gemini-2.5-flash",
          usageFeature: "quotation_ai",
          secretKey: apiKey,
          systemInstruction,
          prompt,
          schema: GEMINI_ORDER_PARSE_SCHEMA,
          temperature: 0.1,
          timeoutMs: 25000,
          maxOutputTokens: 2048,
        });
      } catch {
        aiRes = await adapter.generateStructured<GeminiParsedResponse>({
          providerKey: "GOOGLE_GEMINI",
          modelId: "gemini-3.1-flash-lite",
          usageFeature: "quotation_ai",
          secretKey: apiKey,
          systemInstruction,
          prompt,
          schema: GEMINI_ORDER_PARSE_SCHEMA,
          temperature: 0.1,
          timeoutMs: 25000,
          maxOutputTokens: 2048,
        });
      }

      if (aiRes?.data?.items && Array.isArray(aiRes.data.items) && aiRes.data.items.length > 0) {
        usedLlm = true;
        extractedLines = aiRes.data.items
          .filter((it) => Boolean(it && (it.productPhrase || it.rawLine)))
          .map((it) => {
            const unitType: AiOrderUnitType =
              it.unitType === "UNIT"
                ? "UNIT"
                : it.unitType === "NONE"
                ? "NONE"
                : "CARTON";
            const quantity =
              unitType === "NONE"
                ? 0
                : typeof it.quantity === "number" &&
                  Number.isFinite(it.quantity) &&
                  it.quantity > 0
                ? Math.floor(it.quantity)
                : 0;
            return {
              rawLine: String(it.rawLine || it.productPhrase || "").trim(),
              itemIntent: it.itemIntent === "FREE_KEY" ? "FREE_KEY" : "FG_PRODUCT",
              productPhrase: String(it.productPhrase || it.rawLine || "").trim(),
              formulaHint: it.formulaHint?.trim() || null,
              sizeHint: it.sizeHint?.trim() || null,
              selectAllFormulas: Boolean(it.selectAllFormulas),
              quantity,
              unitType: quantity === 0 && unitType !== "NONE" ? "NONE" : unitType,
              unitPriceOverride:
                typeof it.unitPriceOverride === "number" &&
                Number.isFinite(it.unitPriceOverride) &&
                it.unitPriceOverride > 0
                  ? it.unitPriceOverride
                  : null,
              freeKeyCategory: normalizeFreeKeyCategory(it.freeKeyCategory),
              freeKeyDescription: it.freeKeyDescription?.trim() || null,
              llmProductId: it.matchedProductId?.trim() || null,
              llmVariantId: it.matchedVariantId?.trim() || null,
              llmConfidence:
                typeof it.confidence === "number" && Number.isFinite(it.confidence)
                  ? it.confidence
                  : null,
            };
          });
      }
    } catch (err) {
      console.warn("[Quotation AI] Gemini extraction failed, falling back to local parser:", err);
      fallbackNotice =
        "AI cloud parser timed out — matched using local Self-Learning Memory & Catalog.";
    }
  } else {
    fallbackNotice =
      "Running in local Self-Learning Memory & Catalog mode (Gemini API key not configured).";
  }

  if (extractedLines.length === 0) {
    extractedLines = extractOrderLinesDeterministically(boundedText);
  }

  const parsedItems: AiParsedOrderItemDTO[] = extractedLines.map((line, idx) =>
    matchExtractedLineAgainstMemoryAndCatalog({
      lineId: `ai_line_${idx + 1}`,
      extracted: line,
      companyId,
      aliases,
      catalog,
    })
  );

  return {
    items: parsedItems,
    usedLlm,
    fallbackNotice,
    learnedAliasCount: aliases.length,
    catalogProducts: catalog,
  };
}

/**
 * Self-Learning Feedback Loop:
 * Persists user confirmations & corrections into QuotationProductAlias (Global or Customer-Specific),
 * increments usageCount on confirmed aliases, and increments rejectCount when correcting a wrong alias.
 */
export async function saveQuotationProductAliases(
  entries: AiLearningFeedbackInput[]
): Promise<{ success: true; learnedCount: number }> {
  const session = await requireQuotationAiAccess();
  const userId = session.user.id;

  if (!Array.isArray(entries) || entries.length === 0) {
    return { success: true, learnedCount: 0 };
  }

  const productIds = Array.from(new Set(entries.map((e) => e.productId).filter(Boolean)));
  const validProducts = await prisma.product.findMany({
    where: { id: { in: productIds } },
    select: {
      id: true,
      variants: { select: { id: true } },
    },
  });
  const productVariantMap = new Map(
    validProducts.map((p) => [p.id, new Set(p.variants.map((v) => v.id))])
  );

  let learnedCount = 0;
  const now = new Date();

  for (const entry of entries) {
    const phrase = normalizeAliasPhrase(entry.normalizedPhrase || entry.rawPhrase);
    if (!phrase || phrase.length < 2) continue;

    const validVariants = productVariantMap.get(entry.productId);
    if (!validVariants) continue;

    const resolvedVariantId =
      entry.variantId && validVariants.has(entry.variantId) ? entry.variantId : null;

    const existingGlobal =
      entry.scope === "GLOBAL"
        ? await prisma.quotationProductAlias.findUnique({
            where: {
              scopeKey_normalizedPhrase: {
                scopeKey: "GLOBAL",
                normalizedPhrase: phrase,
              },
            },
            select: { id: true, productId: true, variantId: true, usageCount: true },
          })
        : null;

    const writeStrategy = resolveQuotationAliasWriteStrategy({
      requestedScope: entry.scope,
      companyId: entry.companyId,
      nextProductId: entry.productId,
      nextVariantId: resolvedVariantId,
      existingGlobalAlias: existingGlobal,
    });

    const scopeKey = writeStrategy.targetScopeKey;
    const resolvedCompanyId = writeStrategy.targetCompanyId;
    const rawTrimmed = (entry.rawPhrase || phrase).trim().slice(0, 120);

    const existing = await prisma.quotationProductAlias.findUnique({
      where: {
        scopeKey_normalizedPhrase: {
          scopeKey,
          normalizedPhrase: phrase,
        },
      },
    });

    // Self-correction: if the user rejected a different older alias row, demote it
    // (Skip demoting when redirected to CUSTOMER override so trusted GLOBAL alias stays intact for other customers)
    if (
      entry.previousAliasId &&
      !writeStrategy.redirectedToCustomerOverride &&
      entry.previousAliasId !== existing?.id
    ) {
      const prev = await prisma.quotationProductAlias.findUnique({
        where: { id: entry.previousAliasId },
        select: { id: true, productId: true, variantId: true },
      });
      if (
        prev &&
        (prev.productId !== entry.productId ||
          (prev.variantId && resolvedVariantId && prev.variantId !== resolvedVariantId))
      ) {
        await prisma.quotationProductAlias.update({
          where: { id: prev.id },
          data: { rejectCount: { increment: 1 } },
        });
      }
    }

    if (existing) {
      const prevExamples = parseRawExamples(existing.rawExamples);
      const isSameMapping =
        existing.productId === entry.productId && existing.variantId === resolvedVariantId;
      const nextExamples = isSameMapping
        ? prevExamples.includes(rawTrimmed)
          ? prevExamples
          : [rawTrimmed, ...prevExamples].slice(0, 5)
        : [rawTrimmed];

      await prisma.quotationProductAlias.update({
        where: { id: existing.id },
        data: {
          productId: entry.productId,
          variantId: resolvedVariantId,
          defaultUnitType: entry.defaultUnitType || existing.defaultUnitType,
          rawExamples: nextExamples as unknown as Prisma.InputJsonValue,
          // Never inherit the old product's trust score when overwriting to a different product
          usageCount: isSameMapping ? existing.usageCount + 1 : 1,
          rejectCount: isSameMapping ? existing.rejectCount : 0,
          lastUsedAt: now,
        },
      });
    } else {
      await prisma.quotationProductAlias.create({
        data: {
          scopeKey,
          companyId: resolvedCompanyId,
          normalizedPhrase: phrase,
          rawExamples: [rawTrimmed] as unknown as Prisma.InputJsonValue,
          productId: entry.productId,
          variantId: resolvedVariantId,
          defaultUnitType: entry.defaultUnitType || null,
          usageCount: 1,
          rejectCount: 0,
          createdById: userId,
          lastUsedAt: now,
        },
      });
    }

    learnedCount += 1;
  }

  return { success: true, learnedCount };
}

export async function getQuotationProductAliases(params?: {
  search?: string;
  companyId?: string | null;
}): Promise<QuotationProductAliasDTO[]> {
  await requireQuotationAiAccess();

  const where: Prisma.QuotationProductAliasWhereInput = {};
  if (params?.companyId) {
    where.scopeKey = { in: [params.companyId, "GLOBAL"] };
  }
  if (params?.search && params.search.trim()) {
    const searchClause = buildPrismaTokenSearchWhere<Prisma.QuotationProductAliasWhereInput>(
      params.search,
      (token) => [
        { normalizedPhrase: { contains: token, mode: "insensitive" } },
        { product: { name: { contains: token, mode: "insensitive" } } },
      ]
    );
    if (searchClause) {
      Object.assign(where, searchClause);
    }
  }

  const rows = await prisma.quotationProductAlias.findMany({
    where,
    orderBy: [{ usageCount: "desc" }, { lastUsedAt: "desc" }],
    take: 200,
    include: {
      product: { select: { id: true, name: true } },
      variant: { select: { id: true, formula: true, fullName: true } },
      company: { select: { id: true, name: true, displayName: true } },
    },
  });

  return rows.map((r) => ({
    id: r.id,
    scopeKey: r.scopeKey,
    companyId: r.companyId,
    companyName: r.company ? r.company.displayName || r.company.name : null,
    normalizedPhrase: r.normalizedPhrase,
    rawExamples: parseRawExamples(r.rawExamples),
    productId: r.productId,
    productName: r.product.name,
    variantId: r.variantId,
    variantFormula: r.variant?.formula?.trim() || r.variant?.fullName || null,
    defaultUnitType:
      r.defaultUnitType === "UNIT"
        ? "UNIT"
        : r.defaultUnitType === "CARTON"
        ? "CARTON"
        : null,
    usageCount: r.usageCount,
    rejectCount: r.rejectCount,
    lastUsedAt: r.lastUsedAt.toISOString(),
  }));
}

export async function getQuotationAiMemoryData(params?: {
  companyId?: string | null;
}): Promise<{
  aliases: QuotationProductAliasDTO[];
  catalogProducts: AiCatalogProductSummary[];
}> {
  await requireQuotationAiAccess();

  const [aliases, rawProducts] = await Promise.all([
    getQuotationProductAliases({ companyId: params?.companyId }),
    prisma.product.findMany({
      where: { status: ProductStatus.AVAILABLE },
      orderBy: [{ starRating: "desc" }, { name: "asc" }],
      select: {
        id: true,
        name: true,
        brand: true,
        category: true,
        description: true,
        cartonQuantity: true,
        variants: {
          where: { status: ProductStatus.AVAILABLE },
          orderBy: [{ order: "asc" }, { createdAt: "asc" }, { id: "asc" }],
          select: {
            id: true,
            formula: true,
            fullName: true,
            thaiName: true,
            price: true,
            imageUrl: true,
            isDefault: true,
          },
        },
      },
    }),
  ]);

  const catalogProducts: AiCatalogProductSummary[] = rawProducts
    .filter((p) => p.variants.length > 0)
    .map((p) => {
      const defVar = p.variants.find((v) => v.isDefault) || p.variants[0];
      return {
        id: p.id,
        name: p.name,
        brand: p.brand,
        category: p.category,
        description: p.description,
        primaryImageUrl:
          defVar?.imageUrl ||
          p.variants.find((v) => v.imageUrl && v.imageUrl.trim() !== "")?.imageUrl ||
          null,
        cartonQuantity: p.cartonQuantity,
        variants: p.variants.map((v) => ({
          id: v.id,
          formula: v.formula?.trim() || v.fullName || "Standard",
          fullName: v.fullName,
          thaiName: v.thaiName,
          price: v.price,
          imageUrl: v.imageUrl,
        })),
      };
    });

  return { aliases, catalogProducts };
}

export async function deleteQuotationProductAlias(
  id: string
): Promise<{ success: true; deletedId: string }> {
  await requireQuotationAiAccess();
  if (!id) throw new Error("Alias ID is required.");
  await prisma.quotationProductAlias.delete({ where: { id } });
  return { success: true, deletedId: id };
}
