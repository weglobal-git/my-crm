import { NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import prisma from "@/lib/prisma";
import { invalidateCrmExportPlanTags } from "@/lib/cache/crm-cache";
import { requirePlanAdmin } from "@/lib/plan/auth";
import {
  API_CACHE_TTL_MS,
  capResponseSummaryJson,
  computeRequestHash,
  DEFAULT_JOB_MUTEX_PROVIDER,
} from "@/lib/plan/core/api-cache-lease";
import { normalizeBrandKey } from "@/lib/plan/core/brand-normalizer";
import { resolveActiveEntityId } from "@/lib/plan/core/entity-resolver";
import { recomputeExportEntityRollups } from "@/lib/plan/core/rollup-recomputer";
import {
  IMPORT_EXPERIENCE_RANK,
  mergeEntityFields,
  type ExportEntityMutableState,
  type FieldProvenanceMap,
  type ImportExperienceLevel,
} from "@/lib/plan/core/survivorship-merger";
import {
  resolveImporterEntityById,
  type ResolvedImporterEntity,
} from "@/lib/plan/plan-snapshot";

export const dynamic = "force-dynamic";

const ReviewActionSchema = z.object({
  kind: z.enum(["artifact", "brand_link"]),
  action: z.enum(["approve", "reject"]),
  promoteEntity: z.boolean().optional().default(false),
  rejectionReason: z.string().trim().max(300).optional(),
});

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
    aiPitchesByProductJson:
      entity.aiPitchesByProductJson &&
      typeof entity.aiPitchesByProductJson === "object" &&
      !Array.isArray(entity.aiPitchesByProductJson)
        ? (entity.aiPitchesByProductJson as Record<string, unknown>)
        : null,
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

function mapResearchTypeToEndpointKey(researchType?: string | null): string {
  switch ((researchType || "").toUpperCase()) {
    case "BRAND_IMPORTER_LOOKUP":
      return "brand_importer_discovery";
    case "WEBSITE_DEEP_AUDIT":
      return "website_deep_audit";
    case "CONTACT_CATALOG_VERIFY":
      return "contact_catalog_verify";
    default:
      return "brand_importer_discovery";
  }
}

async function promoteUnverifiedAiEntity(
  entityId: string,
  actorUserId: string,
  now: Date
): Promise<boolean> {
  const entity = await resolveImporterEntityById(entityId);
  if (!entity || entity.verificationStatus !== "UNVERIFIED_AI") {
    return false;
  }

  const currentExpRank =
    IMPORT_EXPERIENCE_RANK[entity.importExperience as ImportExperienceLevel] ?? 0;
  const shouldPromoteExp = currentExpRank < IMPORT_EXPERIENCE_RANK.PROVEN_WEB;

  const mergeRes = mergeEntityFields(
    toMutableState(entity),
    {
      verificationStatus: "HUMAN_VERIFIED",
      ...(shouldPromoteExp ? { importExperience: "PROVEN_WEB" } : {}),
    },
    "T1_HUMAN_LOCKED",
    now,
    { sourceLabel: "ADMIN_REVIEW_APPROVE" }
  );

  await prisma.exportEntity.update({
    where: { id: entity.id },
    data: {
      verificationStatus: mergeRes.merged.verificationStatus,
      importExperience: mergeRes.merged.importExperience,
      verifiedById: actorUserId,
      verifiedAt: now,
      fieldProvenanceJson: mergeRes.fieldProvenanceJson as unknown as Prisma.InputJsonValue,
    },
  });

  return true;
}

async function writeNegativeCache180d(args: {
  endpointKey: string;
  canonicalParams: Record<string, unknown>;
  summary: Record<string, unknown>;
  now: Date;
}): Promise<Date> {
  const expiresAt = new Date(args.now.getTime() + API_CACHE_TTL_MS.REJECTED);
  const requestHash = computeRequestHash(args.canonicalParams);
  const cappedSummary = capResponseSummaryJson(args.summary);

  await prisma.exportApiCacheEntry.upsert({
    where: {
      provider_endpointKey_requestHash: {
        provider: DEFAULT_JOB_MUTEX_PROVIDER,
        endpointKey: args.endpointKey,
        requestHash,
      },
    },
    create: {
      provider: DEFAULT_JOB_MUTEX_PROVIDER,
      endpointKey: args.endpointKey,
      requestHash,
      canonicalParamsJson: args.canonicalParams as Prisma.InputJsonValue,
      status: "PERMANENT_ERROR",
      lockToken: null,
      lockExpiresAt: null,
      recordsReturned: 0,
      consecutiveErrors: 1,
      responseSummaryJson: cappedSummary ?? undefined,
      fetchedAt: args.now,
      expiresAt,
    },
    update: {
      canonicalParamsJson: args.canonicalParams as Prisma.InputJsonValue,
      status: "PERMANENT_ERROR",
      lockToken: null,
      lockExpiresAt: null,
      recordsReturned: 0,
      consecutiveErrors: { increment: 1 },
      responseSummaryJson: cappedSummary ?? undefined,
      fetchedAt: args.now,
      expiresAt,
    },
  });

  return expiresAt;
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requirePlanAdmin();
    const { id } = await context.params;
    if (!id) {
      return NextResponse.json({ error: "Missing review item id" }, { status: 400 });
    }

    const rawBody = await request.json().catch(() => null);
    const parsed = ReviewActionSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid review request payload", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const { kind, action, promoteEntity, rejectionReason } = parsed.data;
    const now = new Date();
    const affectedEntityIds = new Set<string>();
    let linkedUpdatedCount = 0;
    let promoted = false;
    let negativeCacheExpiresAt: Date | null = null;

    if (kind === "artifact") {
      const artifact = await prisma.exportResearchArtifact.findUnique({
        where: { id },
        select: {
          id: true,
          entityId: true,
          countryCode: true,
          brandQuery: true,
          researchType: true,
          reviewStatus: true,
        },
      });
      if (!artifact) {
        return NextResponse.json({ error: "Research artifact not found" }, { status: 404 });
      }

      const activeEntityId = artifact.entityId
        ? (await resolveActiveEntityId(prisma, artifact.entityId)) ?? artifact.entityId
        : null;
      const candidateEntityIds = Array.from(
        new Set([artifact.entityId, activeEntityId].filter((v): v is string => Boolean(v)))
      );

      const normBrand = normalizeBrandKey(artifact.brandQuery);
      const brandLinkWhere: Prisma.ExportCountryBrandEntityWhereInput = {
        evidenceType: "AI_RESEARCH_CITED",
        reviewStatus:
          action === "reject" ? { in: ["PENDING_REVIEW", "APPROVED"] } : "PENDING_REVIEW",
        OR: [
          { evidenceRefId: artifact.id },
          ...(candidateEntityIds.length > 0 && normBrand
            ? [
                {
                  countryCode: artifact.countryCode,
                  entityId: { in: candidateEntityIds },
                  normalizedBrand: normBrand,
                },
              ]
            : []),
        ],
      };

      const matchingLinks = await prisma.exportCountryBrandEntity.findMany({
        where: brandLinkWhere,
        select: { id: true, entityId: true, normalizedBrand: true },
      });

      if (activeEntityId) affectedEntityIds.add(activeEntityId);
      for (const link of matchingLinks) affectedEntityIds.add(link.entityId);

      if (action === "approve") {
        await prisma.$transaction([
          prisma.exportResearchArtifact.update({
            where: { id: artifact.id },
            data: {
              reviewStatus: "APPROVED",
              reviewedById: actor.userId,
              reviewedAt: now,
              rejectionReason: null,
            },
          }),
          ...(matchingLinks.length > 0
            ? [
                prisma.exportCountryBrandEntity.updateMany({
                  where: { id: { in: matchingLinks.map((l) => l.id) } },
                  data: { reviewStatus: "APPROVED", isActive: true },
                }),
              ]
            : []),
        ]);
        linkedUpdatedCount = matchingLinks.length;

        if (promoteEntity && activeEntityId) {
          promoted = await promoteUnverifiedAiEntity(activeEntityId, actor.userId, now);
        }
      } else {
        const cleanReason = rejectionReason || "ADMIN_REJECTED";
        await prisma.$transaction([
          prisma.exportResearchArtifact.update({
            where: { id: artifact.id },
            data: {
              reviewStatus: "REJECTED",
              reviewedById: actor.userId,
              reviewedAt: now,
              rejectionReason: cleanReason,
            },
          }),
          ...(matchingLinks.length > 0
            ? [
                prisma.exportCountryBrandEntity.updateMany({
                  where: { id: { in: matchingLinks.map((l) => l.id) } },
                  data: { reviewStatus: "REJECTED", isActive: false },
                }),
              ]
            : []),
        ]);
        linkedUpdatedCount = matchingLinks.length;

        const endpointKey = mapResearchTypeToEndpointKey(artifact.researchType);
        const effectiveNormBrand = normBrand || matchingLinks[0]?.normalizedBrand || null;
        // Exact canonicalParams parity with scripts/export-agent-job.ts `claimAgentWork`!
        const canonicalParams: Record<string, unknown> =
          endpointKey === "brand_importer_discovery" && effectiveNormBrand
            ? {
                countryCode: artifact.countryCode.toUpperCase(),
                normalizedBrand: effectiveNormBrand,
              }
            : activeEntityId &&
                (endpointKey === "website_deep_audit" || endpointKey === "contact_catalog_verify")
              ? { entityId: activeEntityId }
              : {
                  countryCode: artifact.countryCode.toUpperCase(),
                  entityId: activeEntityId,
                  researchType: artifact.researchType,
                };

        negativeCacheExpiresAt = await writeNegativeCache180d({
          endpointKey,
          canonicalParams,
          summary: {
            rejected: true,
            kind: "artifact",
            artifactId: artifact.id,
            entityId: activeEntityId,
            rejectionReason: cleanReason,
            rejectedById: actor.userId,
            rejectedAt: now.toISOString(),
          },
          now,
        });

        // Push active entity cooldown forward 180d on rejected website/contact audits so cron skips it
        if (
          activeEntityId &&
          (artifact.researchType === "WEBSITE_DEEP_AUDIT" ||
            artifact.researchType === "CONTACT_CATALOG_VERIFY")
        ) {
          await prisma.exportEntity.update({
            where: { id: activeEntityId },
            data: { nextResearchAfter: negativeCacheExpiresAt },
          });
        }
      }
    } else {
      // kind === "brand_link"
      const brandLink = await prisma.exportCountryBrandEntity.findUnique({
        where: { id },
        select: {
          id: true,
          countryCode: true,
          normalizedBrand: true,
          entityId: true,
          evidenceType: true,
          evidenceRefId: true,
          reviewStatus: true,
        },
      });
      if (!brandLink) {
        return NextResponse.json({ error: "Brand link not found" }, { status: 404 });
      }

      const activeBrandEntityId =
        (await resolveActiveEntityId(prisma, brandLink.entityId)) ?? brandLink.entityId;
      affectedEntityIds.add(activeBrandEntityId);

      const linkedPendingArtifact = brandLink.evidenceRefId
        ? await prisma.exportResearchArtifact.findFirst({
            where: { id: brandLink.evidenceRefId, reviewStatus: "PENDING_REVIEW" },
            select: { id: true },
          })
        : null;

      if (action === "approve") {
        await prisma.$transaction([
          prisma.exportCountryBrandEntity.update({
            where: { id: brandLink.id },
            data: { reviewStatus: "APPROVED", isActive: true },
          }),
          ...(linkedPendingArtifact
            ? [
                prisma.exportResearchArtifact.update({
                  where: { id: linkedPendingArtifact.id },
                  data: {
                    reviewStatus: "APPROVED",
                    reviewedById: actor.userId,
                    reviewedAt: now,
                    rejectionReason: null,
                  },
                }),
              ]
            : []),
        ]);
        linkedUpdatedCount = linkedPendingArtifact ? 1 : 0;

        if (promoteEntity) {
          promoted = await promoteUnverifiedAiEntity(activeBrandEntityId, actor.userId, now);
        }
      } else {
        const cleanReason = rejectionReason || "ADMIN_REJECTED";
        await prisma.$transaction([
          prisma.exportCountryBrandEntity.update({
            where: { id: brandLink.id },
            data: { reviewStatus: "REJECTED", isActive: false },
          }),
          ...(linkedPendingArtifact
            ? [
                prisma.exportResearchArtifact.update({
                  where: { id: linkedPendingArtifact.id },
                  data: {
                    reviewStatus: "REJECTED",
                    reviewedById: actor.userId,
                    reviewedAt: now,
                    rejectionReason: cleanReason,
                  },
                }),
              ]
            : []),
        ]);
        linkedUpdatedCount = linkedPendingArtifact ? 1 : 0;

        // Exact canonicalParams parity with scripts/export-agent-job.ts `claimAgentWork`!
        negativeCacheExpiresAt = await writeNegativeCache180d({
          endpointKey: "brand_importer_discovery",
          canonicalParams: {
            countryCode: brandLink.countryCode.toUpperCase(),
            normalizedBrand: brandLink.normalizedBrand,
          },
          summary: {
            rejected: true,
            kind: "brand_link",
            brandLinkId: brandLink.id,
            entityId: activeBrandEntityId,
            rejectionReason: cleanReason,
            rejectedById: actor.userId,
            rejectedAt: now.toISOString(),
          },
          now,
        });
      }
    }

    if (affectedEntityIds.size > 0) {
      await recomputeExportEntityRollups(prisma, Array.from(affectedEntityIds));
    }
    invalidateCrmExportPlanTags();

    return NextResponse.json({
      success: true,
      kind,
      id,
      action,
      linkedUpdatedCount,
      promotedEntity: promoted,
      negativeCacheExpiresAt: negativeCacheExpiresAt ? negativeCacheExpiresAt.toISOString() : null,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to process review action";
    const statusCode = msg.includes("Forbidden")
      ? 403
      : msg.includes("Unauthorized")
        ? 401
        : msg.includes("not found")
          ? 404
          : 500;
    return NextResponse.json({ error: msg }, { status: statusCode });
  }
}
