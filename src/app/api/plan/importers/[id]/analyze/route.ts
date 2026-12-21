import { NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import { aiGateway } from "@/lib/ai/gateway";
import { invalidateCrmExportPlanTags } from "@/lib/cache/crm-cache";
import { requirePlanAdmin } from "@/lib/plan/auth";
import { getResolvedExportApiSecrets } from "@/lib/plan/config";
import {
  getCountryConfig,
  inferMarketHsForProduct,
  matchesHsFilter,
} from "@/lib/plan/constants";
import { findNearestCountryPort } from "@/lib/plan/core/country-ports";
import {
  buildCuratedProductCategoriesPhrase,
  buildDutyAdvantagePhrase,
  buildDutyAdvantagePhraseTh,
  buildExportPitchPrompt,
  buildFallbackExportPitch,
  buildPitchGreeting,
  CAREBEAU_PORTFOLIO_URL,
  detectPortfolioPositioning,
  pickBestPitchContact,
  pickNextPitchVariationAngle,
  type ExportPitchContext,
  type PreviousPitchSummary,
} from "@/lib/plan/core/pitch-builder";
import {
  assembleEmailFromBlocks,
  getDefaultActiveBlockIds,
  getPitchBlocks,
  isGeneralInboxEmail,
} from "@/lib/plan/core/pitch-blocks";
import { parseSbPartnerDossier } from "@/lib/plan/core/ai-auto-screen";
import { humanizeGeneratedPitch, humanizeOutreachText } from "@/lib/plan/core/pitch-humanizer";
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
      activeBlockIds?: string[] | null;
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

    const [matchingSkus, contacts, latestArtifact, pitchBlocksState] =
      await Promise.all([
      prisma.product.findMany({
        where: { status: "AVAILABLE", NOT: { category: "Service" } },
        select: {
          id: true,
          name: true,
          category: true,
          hsCode: true,
        },
        take: 80,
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
        select: { summaryTh: true, structuredFindingsJson: true },
      }),
      getPitchBlocks(prisma),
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

    const fobUsdRangeLabel: string | null = null;
    const sampleSkuLinesUsd = orderedSkus.map((p) => p.name);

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
    const partnerDossier = parseSbPartnerDossier(latestArtifact?.structuredFindingsJson);
    const artifactRaw =
      latestArtifact?.structuredFindingsJson &&
      typeof latestArtifact.structuredFindingsJson === "object" &&
      !Array.isArray(latestArtifact.structuredFindingsJson)
        ? (latestArtifact.structuredFindingsJson as Record<string, unknown>)
        : null;
    const artifactBrands = Array.isArray(artifactRaw?.carriedBrands)
      ? artifactRaw.carriedBrands.filter((b): b is string => typeof b === "string" && b.trim().length > 0)
      : [];
    const enrichedBrands = Array.from(
      new Set([
        ...brands,
        ...artifactBrands,
        ...(partnerDossier?.thaiBrandsCarried ?? []),
      ])
    );
    const positioning = detectPortfolioPositioning({
      carriedBrands: enrichedBrands,
      researchSummary,
      conflictNotes: partnerDossier?.conflictNotes ?? null,
    });
    const hasDirectBuyerEmail = Boolean(
      bestContact?.email && !isGeneralInboxEmail(bestContact.email)
    );

    const medianShelfLocalLabel: string | null = null;

    const existingPitchesMap = normalizeExistingPitchesMap(entity.aiPitchesByProductJson);
    const prevRaw = existingPitchesMap?.[pitchKey];
    const prevObj =
      prevRaw && typeof prevRaw === "object" && !Array.isArray(prevRaw)
        ? (prevRaw as Record<string, unknown>)
        : null;
    const previousPitch: PreviousPitchSummary | null = prevObj
      ? {
          subject: typeof prevObj.pitchEmailSubject === "string" ? prevObj.pitchEmailSubject : null,
          aiOpener: typeof prevObj.aiOpener === "string" ? prevObj.aiOpener : null,
          blockParagraphs:
            prevObj.blockParagraphs &&
            typeof prevObj.blockParagraphs === "object" &&
            !Array.isArray(prevObj.blockParagraphs)
              ? (prevObj.blockParagraphs as Record<string, string>)
              : null,
          variationAngleId:
            typeof prevObj.variationAngleId === "string" ? prevObj.variationAngleId : null,
        }
      : null;
    const variationAngle = pickNextPitchVariationAngle(previousPitch?.variationAngleId);
    const variationNonce = `${variationAngle.id}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

    const now = new Date();
    const shipmentCount = entity.totalBlShipments || entity.totalActiveFdaSkus || null;
    const avgValuedUsd =
      entity.avgValuedShipmentUsd !== null ? Number(entity.avgValuedShipmentUsd) : null;
    const totalBlValueUsd = Number(entity.totalBlValueUsd);

    const pitchBlocks = pitchBlocksState.blocks;
    const requestedBlockIds = Array.isArray(body.activeBlockIds)
      ? body.activeBlockIds.filter((id): id is string => typeof id === "string" && id.trim().length > 0)
      : [];
    const effectiveActiveBlockIds =
      requestedBlockIds.length > 0
        ? requestedBlockIds
        : getDefaultActiveBlockIds(pitchBlocks, hasDirectBuyerEmail);
    const selectedBlocks = pitchBlocks.filter((b) =>
      effectiveActiveBlockIds.includes(b.id)
    );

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
      carriedBrands: enrichedBrands,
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
      partnerDossier,
      hasDirectBuyerEmail,
      selectedBlocks,
      variationAngle,
      variationNonce,
      previousPitch,
    };

    let pitchPayload: {
      fitScore: number;
      profileSummary: string;
      positioningAngle: string;
      recommendedCategories: string[];
      recommendedCarebeauSkus: string[];
      pitchEmailSubject: string;
      pitchEmailSubjectTh: string;
      aiOpener: string;
      aiOpenerTh: string;
      blockParagraphs: Record<string, string>;
      blockParagraphsTh: Record<string, string>;
      activeBlockIds: string[];
      pitchMessage: string;
      pitchMessageTh: string;
      whatsappOpener: string;
      whatsappOpenerTh: string;
      nextSteps: string[];
      variationAngleId: string;
      targetContactName: string | null;
      targetContactTitle: string | null;
      nearestPortName: string | null;
      portfolioUrl: string;
      pitchVersion: string;
      productId: string | null;
      generatedAt: string;
    };

    if (!secrets.geminiApiKey) {
      const fallback = buildFallbackExportPitch(pitchCtx, entity.baseFitScore || 78, pitchBlocks);
      pitchPayload = {
        ...fallback,
        blockParagraphs: {},
        blockParagraphsTh: {},
        activeBlockIds: effectiveActiveBlockIds,
        variationAngleId: variationAngle.id,
        targetContactName: bestContact?.fullName ?? null,
        targetContactTitle: bestContact?.jobTitle ?? null,
        nearestPortName: nearestPortHit?.port.name ?? null,
        portfolioUrl: CAREBEAU_PORTFOLIO_URL,
        pitchVersion: "v7_bilingual_fast_varied",
        productId: preferredProductId,
        generatedAt: now.toISOString(),
      };
    } else {
      const adapter = aiGateway.getAdapter("GOOGLE_GEMINI");
      // Lean schema: skip duplicating full pitchMessage/pitchMessageTh (assembled in 0.1ms below) to cut output tokens & latency by ~55%.
      const schema = {
        type: "OBJECT",
        properties: {
          fitScore: { type: "INTEGER" },
          recommendedCategories: { type: "ARRAY", items: { type: "STRING" } },
          recommendedCarebeauSkus: { type: "ARRAY", items: { type: "STRING" } },
          pitchEmailSubject: { type: "STRING" },
          pitchEmailSubjectTh: { type: "STRING" },
          aiOpener: { type: "STRING" },
          aiOpenerTh: { type: "STRING" },
          blockParagraphs: {
            type: "ARRAY",
            items: {
              type: "OBJECT",
              properties: {
                blockId: { type: "STRING" },
                text: { type: "STRING" },
              },
              required: ["blockId", "text"],
            },
          },
          blockParagraphsTh: {
            type: "ARRAY",
            items: {
              type: "OBJECT",
              properties: {
                blockId: { type: "STRING" },
                text: { type: "STRING" },
              },
              required: ["blockId", "text"],
            },
          },
          whatsappOpener: { type: "STRING" },
          whatsappOpenerTh: { type: "STRING" },
        },
        required: [
          "fitScore",
          "recommendedCategories",
          "recommendedCarebeauSkus",
          "pitchEmailSubject",
          "pitchEmailSubjectTh",
          "aiOpener",
          "aiOpenerTh",
          "blockParagraphs",
          "blockParagraphsTh",
          "whatsappOpener",
          "whatsappOpenerTh",
        ],
      };

      const prompt = buildExportPitchPrompt(pitchCtx);

      const aiRes = await adapter.generateStructured<{
        fitScore: number;
        recommendedCategories: string[];
        recommendedCarebeauSkus: string[];
        pitchEmailSubject: string;
        pitchEmailSubjectTh: string;
        aiOpener: string;
        aiOpenerTh: string;
        blockParagraphs: Array<{ blockId: string; text: string }>;
        blockParagraphsTh: Array<{ blockId: string; text: string }>;
        whatsappOpener: string;
        whatsappOpenerTh: string;
      }>({
        providerKey: "GOOGLE_GEMINI",
        modelId: "gemini-2.5-flash",
        usageFeature: "radar_importer_ai",
        secretKey: secrets.geminiApiKey,
        prompt,
        schema,
        temperature: 0.95,
        maxOutputTokens: 2000,
        timeoutMs: 25_000,
      });

      const signatureIds = new Set(
        pitchBlocks.filter((b) => b.category === "SIGNATURE").map((b) => b.id)
      );
      const blockParagraphMap: Record<string, string> = {};
      if (Array.isArray(aiRes.data.blockParagraphs)) {
        for (const item of aiRes.data.blockParagraphs) {
          if (!item?.blockId || !item?.text || signatureIds.has(item.blockId)) continue;
          const cleaned = humanizeOutreachText(item.text);
          if (cleaned) blockParagraphMap[item.blockId] = cleaned;
        }
      }
      const blockParagraphMapTh: Record<string, string> = {};
      if (Array.isArray(aiRes.data.blockParagraphsTh)) {
        for (const item of aiRes.data.blockParagraphsTh) {
          if (!item?.blockId || !item?.text || signatureIds.has(item.blockId)) continue;
          const cleaned = item.text.trim();
          if (cleaned) blockParagraphMapTh[item.blockId] = cleaned;
        }
      }

      const curatedCats = buildCuratedProductCategoriesPhrase(positioning, partnerDossier);
      const retailersStr = partnerDossier?.keyRetailAccounts.slice(0, 2).join(" and ") || "";
      const cleanOpener = humanizeOutreachText(aiRes.data.aiOpener);
      const cleanOpenerTh = (aiRes.data.aiOpenerTh || "").trim();

      const assembledMessage = assembleEmailFromBlocks({
        greeting: buildPitchGreeting(pitchCtx, "EN"),
        aiOpener: cleanOpener,
        includeAiOpener: true,
        blocks: pitchBlocks,
        activeBlockIds: effectiveActiveBlockIds,
        blockParagraphs: blockParagraphMap,
        language: "EN",
        tokenContext: {
          companyName: entity.canonicalName,
          contactName: bestContact?.firstName || `${entity.canonicalName} team`,
          country: cfg.name,
          dutyAdvantage: buildDutyAdvantagePhrase(cfg.ftaDutyPct, cfg.regSummary),
          retailers: retailersStr,
          productCategories: curatedCats,
        },
      });
      const assembledMessageTh = assembleEmailFromBlocks({
        greeting: buildPitchGreeting(pitchCtx, "TH"),
        aiOpener: cleanOpenerTh,
        includeAiOpener: true,
        blocks: pitchBlocks,
        activeBlockIds: effectiveActiveBlockIds,
        blockParagraphs: blockParagraphMapTh,
        language: "TH",
        tokenContext: {
          companyName: entity.canonicalName,
          contactName: bestContact?.firstName || `ทีมงาน ${entity.canonicalName}`,
          country: cfg.name,
          dutyAdvantage: buildDutyAdvantagePhraseTh(cfg.ftaDutyPct, cfg.regSummary),
          retailers: retailersStr,
          productCategories: curatedCats,
        },
      });

      const derivedProfileSummary = `${entity.canonicalName} (${cfg.name}) - ${entity.entityRole.replace(/_/g, " ").toLowerCase()}${enrichedBrands.length > 0 ? `, carrying ${enrichedBrands.slice(0, 3).join(", ")}` : ""}.`;
      const derivedNextSteps = [
        bestContact?.email
          ? `Send email to ${bestContact.fullName} (${bestContact.email}) with curated 4-6 Carebeau SKUs`
          : "Route via general inbox to Business Development / Brand Sourcing Manager",
        `Prepare 1-2 page Product Opportunity Sheet for ${entity.canonicalName}`,
        `Follow up via WhatsApp / Viber after 2 business days`,
      ];

      const humanized = humanizeGeneratedPitch({
        ...aiRes.data,
        profileSummary: derivedProfileSummary,
        positioningAngle: positioning.avoidCannibalizingNote,
        nextSteps: derivedNextSteps,
        aiOpener: cleanOpener,
        aiOpenerTh: cleanOpenerTh,
        blockParagraphs: blockParagraphMap,
        blockParagraphsTh: blockParagraphMapTh,
        pitchMessage: assembledMessage,
        pitchMessageTh: assembledMessageTh,
      });
      pitchPayload = {
        ...humanized,
        pitchEmailSubjectTh: (aiRes.data.pitchEmailSubjectTh || "").trim(),
        aiOpenerTh: cleanOpenerTh,
        blockParagraphs: blockParagraphMap,
        blockParagraphsTh: blockParagraphMapTh,
        activeBlockIds: effectiveActiveBlockIds,
        pitchMessageTh: assembledMessageTh,
        whatsappOpenerTh: (aiRes.data.whatsappOpenerTh || "").trim(),
        variationAngleId: variationAngle.id,
        targetContactName: bestContact?.fullName ?? null,
        targetContactTitle: bestContact?.jobTitle ?? null,
        nearestPortName: nearestPortHit?.port.name ?? null,
        portfolioUrl: CAREBEAU_PORTFOLIO_URL,
        pitchVersion: "v7_bilingual_fast_varied",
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

    if (pitchWasWritten) {
      invalidateCrmExportPlanTags();
    }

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
