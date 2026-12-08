import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { requirePlanAdmin } from "@/lib/plan/auth";
import { formatIsoDateUtc, isEvidenceStale } from "@/lib/plan/core/date-parser";
import { extractRegistrableDomain } from "@/lib/plan/core/domain-extractor";

export const dynamic = "force-dynamic";

const ALLOWED_REVIEW_STATUSES = new Set(["PENDING_REVIEW", "APPROVED", "REJECTED"]);

function parseCitations(raw: unknown): Array<{ url: string; host: string | null }> {
  if (!Array.isArray(raw)) return [];
  const out: Array<{ url: string; host: string | null }> = [];
  for (const item of raw) {
    const url =
      typeof item === "string"
        ? item.trim()
        : item && typeof item === "object" && "url" in (item as Record<string, unknown>)
          ? String((item as Record<string, unknown>).url || "").trim()
          : "";
    if (!url || !/^https?:\/\//i.test(url)) continue;
    const domRes = extractRegistrableDomain(url);
    out.push({ url, host: domRes.hostname || domRes.domain });
  }
  return out.slice(0, 10);
}

export async function GET(request: Request) {
  try {
    await requirePlanAdmin();

    const { searchParams } = new URL(request.url);
    const rawStatus = (searchParams.get("status") || "PENDING_REVIEW").trim().toUpperCase();
    const status = ALLOWED_REVIEW_STATUSES.has(rawStatus) ? rawStatus : "PENDING_REVIEW";
    const rawCountry = (searchParams.get("country") || "").trim().toUpperCase();
    const country = /^[A-Z]{2}$/.test(rawCountry) ? rawCountry : null;
    const rawLimit = Number.parseInt(searchParams.get("limit") || "50", 10);
    const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(100, rawLimit)) : 50;

    const [
      artifactsRaw,
      brandLinksRaw,
      pendingArtifacts,
      pendingBrandLinks,
      approvedArtifacts,
      approvedBrandLinks,
      rejectedArtifacts,
      rejectedBrandLinks,
    ] = await Promise.all([
      prisma.exportResearchArtifact.findMany({
        where: {
          reviewStatus: status,
          ...(country ? { countryCode: country } : {}),
        },
        select: {
          id: true,
          entityId: true,
          countryCode: true,
          hsCode: true,
          brandQuery: true,
          researchType: true,
          sourceChannel: true,
          summaryTh: true,
          citationsJson: true,
          structuredFindingsJson: true,
          evidencePublishedAt: true,
          reviewStatus: true,
          rejectionReason: true,
          reviewedAt: true,
          modelUsed: true,
          costUsd: true,
          createdAt: true,
          entity: {
            select: {
              id: true,
              canonicalName: true,
              verificationStatus: true,
              importExperience: true,
              website: true,
              rootDomain: true,
              entityRole: true,
            },
          },
        },
        orderBy: { createdAt: "desc" },
        take: limit,
      }),
      prisma.exportCountryBrandEntity.findMany({
        where: {
          reviewStatus: status,
          ...(status !== "PENDING_REVIEW" ? { evidenceType: "AI_RESEARCH_CITED" } : {}),
          ...(country ? { countryCode: country } : {}),
        },
        select: {
          id: true,
          countryCode: true,
          normalizedBrand: true,
          displayBrand: true,
          evidenceType: true,
          confidenceScore: true,
          reviewStatus: true,
          activeSkuOrShipmentCount: true,
          latestEvidenceDate: true,
          isActive: true,
          evidenceRefId: true,
          updatedAt: true,
          entity: {
            select: {
              id: true,
              canonicalName: true,
              verificationStatus: true,
              importExperience: true,
              website: true,
              rootDomain: true,
              entityRole: true,
            },
          },
        },
        orderBy: [{ confidenceScore: "desc" }, { updatedAt: "desc" }],
        take: limit,
      }),
      prisma.exportResearchArtifact.count({
        where: { reviewStatus: "PENDING_REVIEW", ...(country ? { countryCode: country } : {}) },
      }),
      prisma.exportCountryBrandEntity.count({
        where: { reviewStatus: "PENDING_REVIEW", ...(country ? { countryCode: country } : {}) },
      }),
      prisma.exportResearchArtifact.count({
        where: { reviewStatus: "APPROVED", ...(country ? { countryCode: country } : {}) },
      }),
      prisma.exportCountryBrandEntity.count({
        where: {
          reviewStatus: "APPROVED",
          evidenceType: "AI_RESEARCH_CITED",
          ...(country ? { countryCode: country } : {}),
        },
      }),
      prisma.exportResearchArtifact.count({
        where: { reviewStatus: "REJECTED", ...(country ? { countryCode: country } : {}) },
      }),
      prisma.exportCountryBrandEntity.count({
        where: {
          reviewStatus: "REJECTED",
          evidenceType: "AI_RESEARCH_CITED",
          ...(country ? { countryCode: country } : {}),
        },
      }),
    ]);

    const now = new Date();

    const artifacts = artifactsRaw.map((a) => {
      const citations = parseCitations(a.citationsJson);
      const isStale = isEvidenceStale(a.evidencePublishedAt, now, 24);
      const entityRoot = a.entity?.rootDomain?.toLowerCase() || null;
      const hasFirstPartyCitation =
        Boolean(entityRoot) &&
        citations.some((c) => {
          const dom = extractRegistrableDomain(c.url).domain;
          return dom === entityRoot;
        });
      const isUndatedThirdParty =
        !a.evidencePublishedAt && citations.length > 0 && !hasFirstPartyCitation;

      return {
        id: a.id,
        entityId: a.entityId,
        countryCode: a.countryCode,
        hsCode: a.hsCode,
        brandQuery: a.brandQuery,
        researchType: a.researchType,
        sourceChannel: a.sourceChannel,
        summaryTh: a.summaryTh,
        citations,
        structuredFindingsJson: a.structuredFindingsJson,
        evidencePublishedAt: a.evidencePublishedAt ? formatIsoDateUtc(a.evidencePublishedAt) : null,
        isStale,
        isUndatedThirdParty,
        reviewStatus: a.reviewStatus,
        rejectionReason: a.rejectionReason,
        reviewedAt: a.reviewedAt ? a.reviewedAt.toISOString() : null,
        modelUsed: a.modelUsed,
        costUsd: Number(a.costUsd),
        createdAt: a.createdAt.toISOString(),
        entity: a.entity,
      };
    });

    const brandLinks = brandLinksRaw.map((b) => ({
      id: b.id,
      countryCode: b.countryCode,
      normalizedBrand: b.normalizedBrand,
      displayBrand: b.displayBrand,
      evidenceType: b.evidenceType,
      confidenceScore: b.confidenceScore,
      reviewStatus: b.reviewStatus,
      activeSkuOrShipmentCount: b.activeSkuOrShipmentCount,
      latestEvidenceDate: b.latestEvidenceDate ? formatIsoDateUtc(b.latestEvidenceDate) : null,
      isStale: isEvidenceStale(b.latestEvidenceDate, now, 24),
      isActive: b.isActive,
      evidenceRefId: b.evidenceRefId,
      updatedAt: b.updatedAt.toISOString(),
      entity: b.entity,
    }));

    return NextResponse.json({
      status,
      country,
      artifacts,
      brandLinks,
      counts: {
        pendingArtifacts,
        pendingBrandLinks,
        totalPending: pendingArtifacts + pendingBrandLinks,
        totalApproved: approvedArtifacts + approvedBrandLinks,
        totalRejected: rejectedArtifacts + rejectedBrandLinks,
      },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to load AI review queue";
    const statusCode = msg.includes("Forbidden")
      ? 403
      : msg.includes("Unauthorized")
        ? 401
        : 500;
    return NextResponse.json({ error: msg }, { status: statusCode });
  }
}
