import { NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import { aiGateway } from "@/lib/ai/gateway";
import { requirePlanAdmin } from "@/lib/plan/auth";
import { getResolvedExportApiSecrets } from "@/lib/plan/config";
import {
  getCountryConfig,
  inferMarketHsForProduct,
  matchesHsFilter,
} from "@/lib/plan/constants";
import {
  mergeEntityFields,
  type ExportEntityMutableState,
  type FieldProvenanceMap,
} from "@/lib/plan/core/survivorship-merger";
import {
  pickPrimarySourceType,
  resolveImporterEntityById,
  type ResolvedImporterEntity,
} from "@/lib/plan/plan-snapshot";

export const dynamic = "force-dynamic";

function normalizeExistingPitchesMap(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if ("pitchMessage" in obj || "profileSummary" in obj) {
    return { general: obj };
  }
  return obj;
}

function toMutableState(entity: ResolvedImporterEntity): ExportEntityMutableState {
  return {
    countryCode: entity.countryCode,
    canonicalName: entity.canonicalName,
    normalizedName: entity.normalizedName,
    rootDomain: entity.rootDomain,
    verificationStatus: entity.verificationStatus,
    importExperience: entity.importExperience,
    entityRole: entity.entityRole,
    factoryFit: entity.factoryFit,
    obmFit: entity.obmFit,
    oemFit: entity.oemFit,
    website: entity.website,
    phone: entity.phone,
    whatsappDigits: entity.whatsappDigits,
    generalEmail: entity.generalEmail,
    address: entity.address,
    city: entity.city,
    qualificationSummaryTh: entity.qualificationSummaryTh,
    aiOriginsJson: Array.isArray(entity.aiOriginsJson) ? (entity.aiOriginsJson as string[]) : [],
    aiPitchesByProductJson: normalizeExistingPitchesMap(entity.aiPitchesByProductJson),
    provenOriginsJson: Array.isArray(entity.provenOriginsJson)
      ? (entity.provenOriginsJson as string[])
      : [],
    fieldProvenanceJson:
      entity.fieldProvenanceJson &&
      typeof entity.fieldProvenanceJson === "object" &&
      !Array.isArray(entity.fieldProvenanceJson)
        ? (entity.fieldProvenanceJson as unknown as FieldProvenanceMap)
        : {},
    lockedFields: entity.lockedFields,
  };
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    await requirePlanAdmin();
    const { id } = await context.params;
    if (!id) return NextResponse.json({ error: "Missing importer id" }, { status: 400 });

    const entity = await resolveImporterEntityById(id);
    if (!entity) {
      return NextResponse.json({ error: "Importer entity not found" }, { status: 404 });
    }

    const body = (await request.json().catch(() => ({}))) as {
      preferredProductId?: string | null;
      selectedProductId?: string | null;
      productId?: string | null;
    };
    const preferredProductId =
      body.preferredProductId || body.selectedProductId || body.productId || null;
    const pitchKey = preferredProductId || "general";

    const secrets = await getResolvedExportApiSecrets();
    const cfg = getCountryConfig(entity.countryCode);
    const primarySource = pickPrimarySourceType(entity.sources, entity.verificationStatus);
    const brands = Array.isArray(entity.carriedBrandsJson)
      ? (entity.carriedBrandsJson as string[])
      : [];
    const suppliers = Array.isArray(entity.topThaiSuppliersJson)
      ? (entity.topThaiSuppliersJson as string[])
      : [];

    const matchingSkus = await prisma.product.findMany({
      where: { status: "AVAILABLE", NOT: { category: "Service" } },
      select: {
        id: true,
        name: true,
        category: true,
        hsCode: true,
        variants: {
          orderBy: [{ isDefault: "desc" }, { order: "asc" }],
          take: 1,
          select: { price: true },
        },
      },
      take: 220,
    });

    const preferredProduct = preferredProductId
      ? matchingSkus.find((p) => p.id === preferredProductId) || null
      : null;
    const targetHs = entity.primaryHs6 || preferredProduct?.hsCode || "330590";
    const relatedMatching = matchingSkus.filter((p) => {
      if (preferredProduct && p.id === preferredProduct.id) return false;
      const inferred = inferMarketHsForProduct({
        name: p.name,
        category: p.category,
        hsCode: p.hsCode,
      });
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

    const now = new Date();
    const shipmentCount = entity.totalBlShipments || entity.totalActiveFdaSkus || null;
    const avgValuedUsd =
      entity.avgValuedShipmentUsd !== null ? Number(entity.avgValuedShipmentUsd) : null;
    const totalBlValueUsd = Number(entity.totalBlValueUsd);

    let pitchPayload: {
      fitScore: number;
      profileSummary: string;
      recommendedCarebeauSkus: string[];
      pitchEmailSubject: string;
      pitchMessage: string;
      nextSteps: string[];
      productId: string | null;
      generatedAt: string;
    };

    if (!secrets.geminiApiKey) {
      pitchPayload = {
        fitScore: entity.baseFitScore || 78,
        profileSummary: `${entity.canonicalName} (${cfg.name}) — active via ${primarySource}.`,
        recommendedCarebeauSkus: relevantSkuList.slice(0, 3),
        pitchEmailSubject:
          "Thailand ISO 22716 / Halal Hair & Body Care — Direct Factory Partnership (Carebeau)",
        pitchMessage: `Dear ${entity.canonicalName} Team,\n\nWe are SB Interlab Co., Ltd. (Thailand), a 40-year ISO 22716 & Halal certified manufacturer behind Carebeau. We noticed your strong beauty portfolio in ${cfg.name} and would love to share our high-margin export catalog & sample kit.\n\nBest regards,\nSB Interlab Export Team`,
        nextSteps: [
          "Run Buyer Waterfall Enrich to find Import/Category Manager on LinkedIn",
          "Send Export Catalog + ISO 22716 / CICOT Halal pack",
        ],
        productId: preferredProductId,
        generatedAt: now.toISOString(),
      };
    } else {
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
        `Company: ${entity.canonicalName}`,
        `Country: ${cfg.name} (${entity.countryCode}), Source: ${primarySource}, Verification: ${entity.verificationStatus}, HS: ${entity.primaryHs6 || "330590/330499"}`,
        `Shipments/SKUs: ${shipmentCount ?? "N/A"}, Avg Shipment USD: ${avgValuedUsd ?? "N/A"}, Total USD: ${totalBlValueUsd > 0 ? totalBlValueUsd : "N/A"}`,
        `Brands/Products Imported: ${brands.join(", ") || "N/A"}`,
        `Known Suppliers: ${suppliers.join(", ") || "N/A"}`,
        `Address: ${entity.address || "N/A"}, Website: ${entity.website || "N/A"}, Phone: ${entity.phone || "N/A"}`,
        `Regulatory Context: ${cfg.regSummary}`,
        `Lead Hero SKU to Feature First: ${preferredProduct ? `${preferredProduct.name} (Ex-Work ฿${preferredProduct.variants[0]?.price ?? "?"})` : relevantSkuList[0] || "Carebeau Hero Line"}`,
        `Available SB Interlab SKUs: ${relevantSkuList.join(" ; ") || "Carebeau Hair Treatment, Vitamin E Cream, Shower Cream"}`,
        `Return profileSummary & nextSteps in concise Thai, and pitchEmailSubject & pitchMessage in sharp business English referencing their existing portfolio/brands and explicitly featuring the Lead Hero SKU first in recommendedCarebeauSkus and pitchMessage.`,
      ].join("\n");

      const aiRes = await adapter.generateStructured<{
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

      pitchPayload = {
        ...aiRes.data,
        productId: preferredProductId,
        generatedAt: now.toISOString(),
      };
    }

    // Merge into per-SKU pitch map (preserves all other products' pitches & strictly respects lockedFields!)
    const mergeRes = mergeEntityFields(
      toMutableState(entity),
      {
        aiPitchesByProductJson: {
          [pitchKey]: pitchPayload,
        },
      },
      "T7_AI_AGENT",
      now,
      { sourceLabel: "WEB_GEMINI_API" }
    );

    const pitchWasWritten = mergeRes.changedFields.includes("aiPitchesByProductJson");
    if (pitchWasWritten && mergeRes.merged.aiPitchesByProductJson) {
      await prisma.exportEntity.update({
        where: { id: entity.id },
        data: {
          aiPitchesByProductJson:
            mergeRes.merged.aiPitchesByProductJson as unknown as Prisma.InputJsonValue,
          fieldProvenanceJson: mergeRes.fieldProvenanceJson as unknown as Prisma.InputJsonValue,
        },
      });
    }

    const effectivePitch =
      pitchWasWritten
        ? pitchPayload
        : ((mergeRes.merged.aiPitchesByProductJson?.[pitchKey] as Record<string, unknown> | undefined) ??
          null);

    return NextResponse.json({
      success: true,
      entityId: entity.id,
      pitchKey,
      locked: !pitchWasWritten,
      aiAnalysis: effectivePitch,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to analyze importer";
    const status = msg.includes("Forbidden")
      ? 403
      : msg.includes("Unauthorized")
        ? 401
        : msg.includes("not found")
          ? 404
          : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}
