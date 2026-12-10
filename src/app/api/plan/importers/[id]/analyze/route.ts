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
import { findNearestCountryPort } from "@/lib/plan/core/country-ports";
import {
  buildExportPitchPrompt,
  buildFallbackExportPitch,
  CAREBEAU_PORTFOLIO_URL,
  DEFAULT_THB_PER_USD,
  detectPortfolioPositioning,
  formatThbToUsdRange,
  pickBestPitchContact,
  type ExportPitchContext,
} from "@/lib/plan/core/pitch-builder";
import {
  mergeEntityFields,
  type ExportEntityMutableState,
  type FieldProvenanceMap,
} from "@/lib/plan/core/survivorship-merger";
import { computeRobustMedian } from "@/lib/plan/pricing-waterfall";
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

    const [matchingSkus, contacts, latestArtifact, marketListings] = await Promise.all([
      prisma.product.findMany({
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
      }),
      prisma.exportEntityContact.findMany({
        where: {
          entityId: entity.id,
          employmentStatus: { not: "DEPARTED" },
        },
        select: {
          contactType: true,
          fullName: true,
          jobTitle: true,
          department: true,
          email: true,
          whatsappDigits: true,
        },
        orderBy: [{ contactType: "asc" }, { confidence: "desc" }, { createdAt: "asc" }],
        take: 25,
      }),
      prisma.exportResearchArtifact.findFirst({
        where: {
          entityId: entity.id,
          reviewStatus: "APPROVED",
        },
        orderBy: { createdAt: "desc" },
        select: { summaryTh: true },
      }),
      prisma.exportMarketListing.findMany({
        where: {
          countryCode: entity.countryCode,
          priceLocal: { gt: 0 },
        },
        select: { priceLocal: true, currency: true, priceThb: true },
        orderBy: { fetchedAt: "desc" },
        take: 40,
      }),
    ]);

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
      ...matchingSkus.filter(
        (p) =>
          p.id !== preferredProduct?.id && !relatedMatching.some((r) => r.id === p.id)
      ),
    ].slice(0, 10);

    const skuPricesThb = orderedSkus
      .map((p) => (p.variants[0]?.price ? Number(p.variants[0].price) : null))
      .filter((v): v is number => v !== null && Number.isFinite(v) && v > 0);
    const fobUsdRangeLabel = formatThbToUsdRange(skuPricesThb, DEFAULT_THB_PER_USD);
    const sampleSkuLinesUsd = orderedSkus.map((p) => {
      const thb = p.variants[0]?.price ? Number(p.variants[0].price) : null;
      if (thb && Number.isFinite(thb) && thb > 0) {
        const usd = (thb / DEFAULT_THB_PER_USD).toFixed(2);
        return `${p.name} (~$${usd} FOB)`;
      }
      return p.name;
    });

    const bestContact = pickBestPitchContact(contacts);
    const hasCoords =
      typeof entity.latitude === "number" &&
      typeof entity.longitude === "number" &&
      Number.isFinite(entity.latitude) &&
      Number.isFinite(entity.longitude);
    const nearestPortHit = hasCoords
      ? findNearestCountryPort(
          entity.countryCode,
          entity.latitude as number,
          entity.longitude as number
        )
      : null;
    const researchSummary = latestArtifact?.summaryTh || entity.qualificationSummaryTh || null;
    const positioning = detectPortfolioPositioning({
      carriedBrands: brands,
      researchSummary,
    });

    const localPrices = marketListings
      .map((l) => (l.priceLocal ? Number(l.priceLocal) : null))
      .filter((v): v is number => v !== null && Number.isFinite(v) && v > 0);
    const medianLocal = computeRobustMedian(localPrices);
    const shelfCurrency = marketListings.find((l) => l.currency)?.currency || cfg.currency;
    const medianShelfLocalLabel =
      medianLocal && medianLocal > 0
        ? `Median online shelf ~${Math.round(medianLocal).toLocaleString()} ${shelfCurrency}`
        : null;

    const now = new Date();
    const shipmentCount = entity.totalBlShipments || entity.totalActiveFdaSkus || null;
    const avgValuedUsd =
      entity.avgValuedShipmentUsd !== null ? Number(entity.avgValuedShipmentUsd) : null;
    const totalBlValueUsd = Number(entity.totalBlValueUsd);

    const pitchCtx: ExportPitchContext = {
      companyName: entity.canonicalName,
      countryCode: entity.countryCode,
      countryName: cfg.name,
      currency: cfg.currency,
      ftaDutyPct: cfg.ftaDutyPct,
      regSummary: cfg.regSummary,
      primarySource,
      verificationStatus: entity.verificationStatus,
      entityRole: entity.entityRole,
      obmFit: entity.obmFit,
      oemFit: entity.oemFit,
      shipmentCount,
      avgValuedUsd,
      totalBlValueUsd: totalBlValueUsd > 0 ? totalBlValueUsd : null,
      carriedBrands: brands,
      topSuppliers: suppliers,
      website: entity.website,
      researchSummary,
      bestContact,
      nearestPortName: nearestPortHit?.port.name ?? null,
      nearestPortDistanceKm: nearestPortHit?.distanceKm ?? null,
      fobUsdRangeLabel,
      medianShelfLocalLabel,
      positioning,
      preferredSkuName: preferredProduct?.name ?? null,
      sampleSkuLinesUsd,
    };

    let pitchPayload: {
      fitScore: number;
      profileSummary: string;
      positioningAngle: string;
      recommendedCategories: string[];
      recommendedCarebeauSkus: string[];
      pitchEmailSubject: string;
      pitchMessage: string;
      whatsappOpener: string;
      nextSteps: string[];
      targetContactName: string | null;
      targetContactTitle: string | null;
      nearestPortName: string | null;
      portfolioUrl: string;
      pitchVersion: string;
      productId: string | null;
      generatedAt: string;
    };

    if (!secrets.geminiApiKey) {
      const fallback = buildFallbackExportPitch(pitchCtx, entity.baseFitScore || 78);
      pitchPayload = {
        ...fallback,
        targetContactName: bestContact?.fullName ?? null,
        targetContactTitle: bestContact?.jobTitle ?? null,
        nearestPortName: nearestPortHit?.port.name ?? null,
        portfolioUrl: CAREBEAU_PORTFOLIO_URL,
        pitchVersion: "v2_hybrid_40countries",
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
          positioningAngle: { type: "STRING" },
          recommendedCategories: { type: "ARRAY", items: { type: "STRING" } },
          recommendedCarebeauSkus: { type: "ARRAY", items: { type: "STRING" } },
          pitchEmailSubject: { type: "STRING" },
          pitchMessage: { type: "STRING" },
          whatsappOpener: { type: "STRING" },
          nextSteps: { type: "ARRAY", items: { type: "STRING" } },
        },
        required: [
          "fitScore",
          "profileSummary",
          "positioningAngle",
          "recommendedCategories",
          "recommendedCarebeauSkus",
          "pitchEmailSubject",
          "pitchMessage",
          "whatsappOpener",
          "nextSteps",
        ],
      };

      const prompt = buildExportPitchPrompt(pitchCtx);

      const aiRes = await adapter.generateStructured<{
        fitScore: number;
        profileSummary: string;
        positioningAngle: string;
        recommendedCategories: string[];
        recommendedCarebeauSkus: string[];
        pitchEmailSubject: string;
        pitchMessage: string;
        whatsappOpener: string;
        nextSteps: string[];
      }>({
        providerKey: "GOOGLE_GEMINI",
        modelId: "gemini-2.5-flash",
        secretKey: secrets.geminiApiKey,
        prompt,
        schema,
        temperature: 0.3,
        maxOutputTokens: 1500,
        timeoutMs: 28_000,
      });

      pitchPayload = {
        ...aiRes.data,
        targetContactName: bestContact?.fullName ?? null,
        targetContactTitle: bestContact?.jobTitle ?? null,
        nearestPortName: nearestPortHit?.port.name ?? null,
        portfolioUrl: CAREBEAU_PORTFOLIO_URL,
        pitchVersion: "v2_hybrid_40countries",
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
