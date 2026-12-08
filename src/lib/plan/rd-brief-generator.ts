import "server-only";

import prisma from "@/lib/prisma";
import { aiGateway } from "@/lib/ai/gateway";
import { getCountryConfig, getHsOption, inferMarketHsForProduct, matchesHsFilter } from "./constants";
import { getResolvedExportApiSecrets } from "./config";
import {
  calculateReverseExWork,
  computeRobustMedian,
  EXPORT_CHANNEL_PRESETS,
  getDefaultChannelPresetForCountry,
} from "./pricing-waterfall";
import type { FmRd03Spec } from "./plan-snapshot";

export interface ReversePriceWaterfallInput {
  targetShelfPriceThb: number;
  vatPct: number;
  retailerMarginPct: number;
  distributorMarginPct: number;
  importDutyPct: number;
  freightPerUnitThb: number;
  targetGrossMarginPct?: number;
}

export interface ReversePriceWaterfallOutput {
  exVatPriceThb: number;
  retailerBuyThb: number;
  landedCostCapThb: number;
  maxFobThb: number;
  targetFactoryCostThb: number;
}

/**
 * Legacy-compatible Reverse Price Waterfall wrapper (also used by unit tests).
 */
export function calculateReversePriceWaterfall(
  input: ReversePriceWaterfallInput
): ReversePriceWaterfallOutput {
  const shelf = Math.max(0, input.targetShelfPriceThb);
  const vatRate = Math.max(0, input.vatPct) / 100;
  const retMargin = Math.min(0.85, Math.max(0, input.retailerMarginPct / 100));
  const distMargin = Math.min(0.85, Math.max(0, input.distributorMarginPct / 100));
  const dutyRate = Math.max(0, input.importDutyPct) / 100;
  const targetGm = Math.min(0.85, Math.max(0.1, (input.targetGrossMarginPct ?? 50) / 100));

  const exVatPriceThb = shelf / (1 + vatRate);
  const retailerBuyThb = exVatPriceThb * (1 - retMargin);
  const landedCostCapThb = retailerBuyThb * (1 - distMargin);
  const cifCapThb = landedCostCapThb / (1 + dutyRate);
  const maxFobThb = Math.max(0, cifCapThb - Math.max(0, input.freightPerUnitThb));
  const targetFactoryCostThb = maxFobThb * (1 - targetGm);

  const round2 = (n: number) => Math.round(n * 100) / 100;
  return {
    exVatPriceThb: round2(exVatPriceThb),
    retailerBuyThb: round2(retailerBuyThb),
    landedCostCapThb: round2(landedCostCapThb),
    maxFobThb: round2(maxFobThb),
    targetFactoryCostThb: round2(targetFactoryCostThb),
  };
}

export async function generateAiRdBrief(params: {
  countryCode: string;
  hsCode: string;
  track?: "FAST_TRACK" | "FULL_RD";
  selectedProductId?: string | null;
  targetShelfPriceThb?: number | null;
  maxFobThb?: number | null;
  targetExWorkThb?: number | null;
  targetFactoryCostThb?: number | null;
}) {
  const secrets = await getResolvedExportApiSecrets();
  const countryCode = params.countryCode.trim().toUpperCase();
  const hsCode = params.hsCode === "ALL" ? "330590" : params.hsCode;
  const hsOpt = getHsOption(hsCode);
  const cfg = getCountryConfig(countryCode);
  const track = params.track || "FAST_TRACK";

  const [listingsRaw, mocRows, allProducts] = await Promise.all([
    prisma.exportMarketListing.findMany({
      where: { countryCode },
      orderBy: [{ itemsSold: "desc" }, { fetchedAt: "desc" }],
      take: 40,
    }),
    prisma.exportMocStat.findMany({
      where: { countryCode, hsCode },
      orderBy: [{ year: "desc" }, { month: "desc" }],
      take: 1,
    }),
    prisma.product.findMany({
      where: { status: "AVAILABLE", NOT: { category: "Service" } },
      select: {
        id: true,
        name: true,
        brand: true,
        category: true,
        hsCode: true,
        cbm: true,
        cartonQuantity: true,
        variants: {
          orderBy: [{ isDefault: "desc" }, { order: "asc" }],
          take: 1,
          select: { price: true, productCost: true, formula: true, netWeight: true },
        },
      },
      take: 250,
    }),
  ]);

  const listings = listingsRaw.filter((l) => matchesHsFilter(l.hsCode, hsCode, true)).slice(0, 15);
  const catalogSample = allProducts
    .filter((p) => {
      const inferred = inferMarketHsForProduct({ name: p.name, category: p.category, hsCode: p.hsCode });
      return (
        inferred.primaryMarketHs6 === hsCode ||
        inferred.relatedHs6.includes(hsCode) ||
        matchesHsFilter(p.hsCode, hsCode, true)
      );
    })
    .slice(0, 15);
  const selectedProduct = params.selectedProductId
    ? allProducts.find((p) => p.id === params.selectedProductId) || catalogSample[0]
    : catalogSample[0];

  const pricesThb = listings
    .map((l) => l.priceThb)
    .filter((v): v is number => typeof v === "number" && Number.isFinite(v) && v > 0)
    .sort((a, b) => a - b);

  const robustMed = computeRobustMedian(pricesThb);
  const medianShelf =
    params.targetShelfPriceThb && params.targetShelfPriceThb > 0
      ? params.targetShelfPriceThb
      : robustMed ?? 165;
  const minShelf = pricesThb.length > 0 ? pricesThb[0] : Math.round(medianShelf * 0.75);
  const maxShelf = pricesThb.length > 0 ? pricesThb[pricesThb.length - 1] : Math.round(medianShelf * 1.4);

  const presetId = getDefaultChannelPresetForCountry(countryCode);
  const preset = EXPORT_CHANNEL_PRESETS.find((p) => p.id === presetId) || EXPORT_CHANNEL_PRESETS[0];

  const autoWaterfall = calculateReverseExWork({
    shelfPriceThb: medianShelf,
    vatPct: cfg.vatPct,
    platformGpPct: preset.platformGpPct,
    distributorMarginPct: preset.distributorMarginPct,
    localMarketingPct: preset.localMarketingPct,
    importDutyPct: cfg.ftaDutyPct,
    importClearancePct: preset.importClearancePct,
    freightContainerThb: cfg.freight20ftThb,
    cbmPerCarton: selectedProduct?.cbm,
    unitsPerCarton: selectedProduct?.cartonQuantity,
    currentExWorkPriceThb: selectedProduct?.variants[0]?.price,
    currentFactoryCostThb: selectedProduct?.variants[0]?.productCost,
  });

  const finalMaxFob = params.maxFobThb ?? autoWaterfall.maxFobThb;
  const finalTargetExWork = params.targetExWorkThb ?? autoWaterfall.targetExWorkThb;
  const finalTargetCost = params.targetFactoryCostThb ?? autoWaterfall.targetFactoryCostThb;

  const moc = mocRows[0];
  const avgThbPerKg = moc && moc.accQty > 0 ? Math.round(moc.accValueThb / moc.accQty) : null;

  const defaultFmRd03: FmRd03Spec = {
    rinseType: hsOpt.rinseType,
    exportCountry: `${cfg.name} (${countryCode})`,
    usageArea: hsOpt.usageArea,
    colorSpec: "ขาวมุก / เนื้อครีมเนียน (ตามมาตรฐานตลาดปลายทาง)",
    fragranceSpec: "กลิ่นหอมติดทนนาน 24 ชม. แนวพรีเมียมตลาดปลายทาง",
    netWeightSpec: track === "FAST_TRACK" ? "250–500 g/ml (และ Sachet 30 ml)" : "200–400 ml/g",
    estimatedSalesPlan: "12 เดือน (OBM 80% Launch)",
    estimatedPoSpec: `${autoWaterfall.unitsPerContainer.toLocaleString()} ชิ้น / ตู้ 20ft (MOQ เริ่มต้น 3,000 ชิ้น)`,
    desiredCharacteristics: "เนื้อบางเบา ไม่เหนียวเหนอะหนะ ทนอากาศร้อน ซีลฟอยล์กันรั่วระหว่างขนส่งทางเรือ",
    targetCostPerUnitThb: finalTargetCost,
    raLegalRequired: true,
    raLegalNotes: cfg.regSummary,
  };

  if (!secrets.geminiApiKey) {
    return prisma.exportRdBrief.create({
      data: {
        countryCode,
        hsCode,
        track,
        title: `${cfg.name} ${hsOpt.shortLabel} (${track === "FAST_TRACK" ? "30–60d" : "New R&D"})`,
        conceptSummary: `Target ${cfg.name} (${cfg.regSummary}). Max Ex-Work ฿${finalTargetExWork}/ชิ้น, Target Cost ≤ ฿${finalTargetCost}/ชิ้น.`,
        heroIngredients:
          hsCode.startsWith("3305")
            ? "Hydrolyzed Keratin, Rosemary Oil, Biotin, Argan Oil"
            : hsCode.startsWith("3401")
              ? "Goat Milk Extract, Niacinamide, Glutathione, Vitamin E"
              : "Vitamin E 10X, Niacinamide 5%, Ceramide, Botanical Oils",
        packSizeSpec: defaultFmRd03.netWeightSpec,
        shelfPriceMinThb: minShelf,
        shelfPriceMaxThb: maxShelf,
        maxFobThb: finalMaxFob,
        targetFactoryCostThb: finalTargetCost,
        painPointsJson: {
          items: [
            "Avoid sticky residue in warm/humid climate",
            "Long-lasting fragrance (24h)",
            "Leak-proof induction seal for sea transit",
          ],
          fmRd03: defaultFmRd03,
        } as unknown as object,
        regulatoryNotes: cfg.regSummary,
        closestCatalogProduct: selectedProduct?.name || hsOpt.label,
        status: "IDEA",
      },
    });
  }

  const adapter = aiGateway.getAdapter("GOOGLE_GEMINI");
  const prompt = [
    `Create a concise, actionable R&D Sample Request Brief aligned with SB Interlab's official lab form FM RD-03-19/06/69 (ใบขอตัวอย่างสินค้าจาก LAB) in Thai (with English INCI/active ingredient names).`,
    `Target Market: ${cfg.name} (${countryCode}), HS Code: ${hsCode} (${hsOpt.label}), Track: ${track === "FAST_TRACK" ? "FAST_TRACK (30-60d adaptation of existing base SKU)" : "FULL_RD (new hero formula)"}`,
    `Selected Reference SB SKU: ${selectedProduct ? `${selectedProduct.name} (Ex-Work ฿${selectedProduct.variants[0]?.price ?? "?"}, Cost ฿${selectedProduct.variants[0]?.productCost ?? "?"}, Net ${selectedProduct.variants[0]?.netWeight ?? "?"}kg, ${autoWaterfall.unitsPerContainer} pcs/20ft)` : "None"}`,
    `CRITICAL PACK-SIZE RULE: estimatedPoSpec MUST match the recommended packSizeSpec (e.g. if recommending a 300-350g refill pouch instead of a 700g jar, scale MOQ/20ft units to the recommended pack size or state "MOQ 5,000-10,000 pcs (350g pouch) — ~2x container capacity vs 700g jar", NEVER copy the 700g jar's exact 25,260/20ft figure onto a 350g pouch!).`,
    `MOC Export Data: ${moc ? `YTD ฿${Math.round(moc.accValueThb / 1e6)}M, ${Math.round(moc.accQty / 1000)} tons, avg ฿${avgThbPerKg}/kg` : "N/A"}`,
    `Reverse Ex-Work Economics: Shelf ฿${medianShelf} -> Max FOB ฿${finalMaxFob} -> Max Ex-Work ฿${finalTargetExWork}/unit -> Target R&D Cost ≤ ฿${finalTargetCost}/unit (Duty ${cfg.ftaDutyPct}%, VAT ${cfg.vatPct}%)`,
    `Regulatory Context: ${cfg.regSummary}`,
    `Top Online Bestsellers / Thai Competitors (${listings.length}):`,
    ...listings.slice(0, 12).map((l) => `- [${l.platform}] ${l.title} | ฿${l.priceThb ?? "?"} | sold:${l.itemsSold ?? "?"} | seller:${l.seller ?? "?"}`),
    `Matching SB Interlab CRM SKUs (${catalogSample.length}):`,
    ...catalogSample.slice(0, 10).map((p) => `- ${p.name} (Ex-Work ฿${p.variants[0]?.price ?? "?"}, Cost ฿${p.variants[0]?.productCost ?? "?"})`),
  ].join("\n");

  const schema = {
    type: "OBJECT",
    properties: {
      title: { type: "STRING" },
      conceptSummary: { type: "STRING" },
      heroIngredients: { type: "STRING" },
      packSizeSpec: { type: "STRING" },
      painPoints: { type: "ARRAY", items: { type: "STRING" } },
      regulatoryNotes: { type: "STRING" },
      closestCatalogProduct: { type: "STRING" },
      colorSpec: { type: "STRING" },
      fragranceSpec: { type: "STRING" },
      desiredCharacteristics: { type: "STRING" },
      estimatedPoSpec: { type: "STRING" },
    },
    required: [
      "title",
      "conceptSummary",
      "heroIngredients",
      "packSizeSpec",
      "painPoints",
      "regulatoryNotes",
      "closestCatalogProduct",
      "colorSpec",
      "fragranceSpec",
      "desiredCharacteristics",
      "estimatedPoSpec",
    ],
  };

  const aiResult = await adapter.generateStructured<{
    title: string;
    conceptSummary: string;
    heroIngredients: string;
    packSizeSpec: string;
    painPoints: string[];
    regulatoryNotes: string;
    closestCatalogProduct: string;
    colorSpec: string;
    fragranceSpec: string;
    desiredCharacteristics: string;
    estimatedPoSpec: string;
  }>({
    providerKey: "GOOGLE_GEMINI",
    modelId: "gemini-2.5-flash",
    secretKey: secrets.geminiApiKey,
    systemInstruction:
      "You are a senior global FMCG beauty R&D strategist advising SB Interlab Thailand. Fill concise, practical specifications matching SB Interlab's FM RD-03 lab sample request form.",
    prompt,
    schema,
    temperature: 0.3,
    maxOutputTokens: 1300,
    timeoutMs: 25_000,
  });

  const fmRd03: FmRd03Spec = {
    rinseType: hsOpt.rinseType,
    exportCountry: `${cfg.name} (${countryCode})`,
    usageArea: hsOpt.usageArea,
    colorSpec: aiResult.data.colorSpec,
    fragranceSpec: aiResult.data.fragranceSpec,
    netWeightSpec: aiResult.data.packSizeSpec,
    estimatedSalesPlan: track === "FAST_TRACK" ? "เปิดตัวใน 60 วัน (OBM 80%)" : "แผนพัฒนา 3–6 เดือน (12 เดือน/ปี)",
    estimatedPoSpec: aiResult.data.estimatedPoSpec,
    desiredCharacteristics: aiResult.data.desiredCharacteristics,
    targetCostPerUnitThb: finalTargetCost,
    raLegalRequired: true,
    raLegalNotes: aiResult.data.regulatoryNotes || cfg.regSummary,
  };

  return prisma.exportRdBrief.create({
    data: {
      countryCode,
      hsCode,
      track,
      title: aiResult.data.title.slice(0, 160),
      conceptSummary: aiResult.data.conceptSummary,
      heroIngredients: aiResult.data.heroIngredients,
      packSizeSpec: aiResult.data.packSizeSpec,
      shelfPriceMinThb: minShelf,
      shelfPriceMaxThb: maxShelf,
      maxFobThb: finalMaxFob,
      targetFactoryCostThb: finalTargetCost,
      painPointsJson: {
        items: aiResult.data.painPoints.slice(0, 5),
        fmRd03,
      } as unknown as object,
      regulatoryNotes: aiResult.data.regulatoryNotes,
      closestCatalogProduct: aiResult.data.closestCatalogProduct,
      status: "IDEA",
    },
  });
}

export async function analyzeImporterWithAi(importerId: string, preferredProductId?: string | null) {
  const lead = await prisma.exportImporterLead.findUnique({ where: { id: importerId } });
  if (!lead) throw new Error("Importer lead not found");

  const secrets = await getResolvedExportApiSecrets();
  const cfg = getCountryConfig(lead.countryCode);
  const brands = Array.isArray(lead.brandsOrProductsJson) ? (lead.brandsOrProductsJson as string[]) : [];
  const suppliers = Array.isArray(lead.topSuppliersJson) ? (lead.topSuppliersJson as string[]) : [];
  const existingAi =
    lead.aiAnalysisJson && typeof lead.aiAnalysisJson === "object"
      ? (lead.aiAnalysisJson as Record<string, unknown>)
      : {};

  // Match real SB Interlab products using Dual-HS mapping + explicitly prioritize active selected SKU
  const matchingSkus = await prisma.product.findMany({
    where: { status: "AVAILABLE", NOT: { category: "Service" } },
    select: {
      id: true,
      name: true,
      category: true,
      hsCode: true,
      variants: { orderBy: [{ isDefault: "desc" }, { order: "asc" }], take: 1, select: { price: true } },
    },
    take: 220,
  });
  const preferredProduct = preferredProductId
    ? matchingSkus.find((p) => p.id === preferredProductId) || null
    : null;
  const targetHs = lead.hsCode || preferredProduct?.hsCode || "330590";
  const relatedMatching = matchingSkus.filter((p) => {
    if (preferredProduct && p.id === preferredProduct.id) return false;
    const inferred = inferMarketHsForProduct({ name: p.name, category: p.category, hsCode: p.hsCode });
    return (
      inferred.primaryMarketHs6 === targetHs ||
      inferred.relatedHs6.includes(targetHs) ||
      matchesHsFilter(p.hsCode, targetHs, true)
    );
  });
  const orderedSkus = [
    ...(preferredProduct ? [preferredProduct] : []),
    ...relatedMatching,
  ].slice(0, 10);
  const relevantSkuList = orderedSkus.map(
    (p) => `${p.name}${p.variants[0]?.price ? ` (Ex-Work ฿${p.variants[0].price})` : ""}`
  );

  if (!secrets.geminiApiKey) {
    const fallback = {
      ...existingAi,
      fitScore: 78,
      profileSummary: `${lead.companyName} (${cfg.name}) — active via ${lead.source}.`,
      recommendedCarebeauSkus: relevantSkuList.slice(0, 3),
      pitchEmailSubject: `Thailand ISO 22716 / Halal Hair & Body Care — Direct Factory Partnership (Carebeau)`,
      pitchMessage: `Dear ${lead.companyName} Team,\n\nWe are SB Interlab Co., Ltd. (Thailand), a 40-year ISO 22716 & Halal certified manufacturer behind Carebeau. We noticed your strong beauty portfolio in ${cfg.name} and would love to share our high-margin export catalog & sample kit.\n\nBest regards,\nSB Interlab Export Team`,
      nextSteps: [
        "Run Buyer Waterfall Enrich to find Import/Category Manager on LinkedIn",
        "Send Export Catalog + ISO 22716 / CICOT Halal pack",
      ],
    };
    return prisma.exportImporterLead.update({
      where: { id: importerId },
      data: { aiAnalysisJson: fallback as unknown as object },
    });
  }

  const adapter = aiGateway.getAdapter("GOOGLE_GEMINI");
  const schema = {
    type: "OBJECT",
    properties: {
      fitScore: { type: "INTEGER" },
      profileSummary: { type: "STRING" },
      recommendedCarebeauSkus: { type: "ARRAY", items: { type: "STRING" } },
      pitchEmailSubject: { type: "STRING" },
      pitchMessage: { type: "STRING" },
      nextSteps: { type: "ARRAY", items: { type: "STRING" } },
    },
    required: [
      "fitScore",
      "profileSummary",
      "recommendedCarebeauSkus",
      "pitchEmailSubject",
      "pitchMessage",
      "nextSteps",
    ],
  };

  const prompt = [
    `Analyze this foreign cosmetic importer for SB Interlab Thailand (Carebeau / Fantasy / Homm — 40yr factory, ISO 22716, GMP, CICOT Halal, OBM 80% / OEM 20%).`,
    `Company: ${lead.companyName}`,
    `Country: ${cfg.name} (${lead.countryCode}), Source: ${lead.source}, HS: ${lead.hsCode || "330590/330499"}`,
    `Shipments/SKUs: ${lead.shipmentCount ?? "N/A"}, Avg Shipment USD: ${lead.avgShipmentUsd ?? "N/A"}, Total USD: ${lead.totalValueUsd ?? "N/A"}`,
    `Brands/Products Imported: ${brands.join(", ") || "N/A"}`,
    `Known Suppliers: ${suppliers.join(", ") || "N/A"}`,
    `Address: ${lead.address || "N/A"}, Website: ${lead.website || "N/A"}, Phone: ${lead.phone || "N/A"}`,
    `Regulatory Context: ${cfg.regSummary}`,
    `Lead Hero SKU to Feature First: ${preferredProduct ? `${preferredProduct.name} (Ex-Work ฿${preferredProduct.variants[0]?.price ?? "?"})` : relevantSkuList[0] || "Carebeau Hero Line"}`,
    `Available SB Interlab SKUs: ${relevantSkuList.join(" ; ") || "Carebeau Hair Treatment, Vitamin E Cream, Shower Cream"}`,
    `Return profileSummary & nextSteps in concise Thai, and pitchEmailSubject & pitchMessage in sharp business English referencing their existing portfolio/brands and explicitly featuring the Lead Hero SKU first in recommendedCarebeauSkus and pitchMessage.`,
  ].join("\n");

  const res = await adapter.generateStructured<{
    fitScore: number;
    profileSummary: string;
    recommendedCarebeauSkus: string[];
    pitchEmailSubject: string;
    pitchMessage: string;
    nextSteps: string[];
  }>({
    providerKey: "GOOGLE_GEMINI",
    modelId: "gemini-2.5-flash",
    secretKey: secrets.geminiApiKey,
    prompt,
    schema,
    temperature: 0.3,
    maxOutputTokens: 1100,
    timeoutMs: 25_000,
  });

  return prisma.exportImporterLead.update({
    where: { id: importerId },
    data: {
      aiAnalysisJson: {
        ...existingAi,
        ...res.data,
      } as unknown as object,
    },
  });
}
