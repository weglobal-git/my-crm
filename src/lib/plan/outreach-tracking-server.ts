import "server-only";

import prisma from "@/lib/prisma";
import { Prisma } from "@prisma/client";
import { getCountryConfig } from "./constants";
import { parseSbPartnerDossier } from "./core/ai-auto-screen";
import {
  buildDutyAdvantagePhrase,
  detectPortfolioPositioning,
  extractSenderDisplayName,
} from "./core/pitch-builder";
import { getPitchBlocks } from "./core/pitch-blocks";
import {
  buildTrackedCatalogUrl,
  isLikelyTrackingBot,
  parseCatalogSheetPayload,
  type EmailOpenTrackingMeta,
  type TrackedCatalogSheetPayload,
} from "./core/outreach-playbook";
import { notifyExportSystemAlert } from "./outreach-bounce-server";

export function resolvePublicTrackingOrigin(requestOrigin?: string | null): string {
  const raw =
    process.env.NEXT_PUBLIC_APP_URL ||
    process.env.NEXTAUTH_URL ||
    requestOrigin ||
    "http://localhost:3003";
  return raw.replace(/\/+$/, "");
}

/**
 * Creates (or reuses a recent 30-day) buyer-specific 1-Page Carebeau Catalog Sheet link
 * backed directly by `ExportEntityActivity` (O(1) PK lookup, zero schema migration).
 */
export async function createOrReuseTrackedCatalogLink(params: {
  entityId: string;
  userId: string;
  origin: string;
  forceNew?: boolean;
}): Promise<{
  catalogId: string;
  url: string;
  payload: TrackedCatalogSheetPayload;
}> {
  const [entity, latestArtifact, pitchBlocksState] = await Promise.all([
    prisma.exportEntity.findUnique({
      where: { id: params.entityId },
      select: {
        id: true,
        canonicalName: true,
        countryCode: true,
        trackingGoal: true,
        carriedBrandsJson: true,
      },
    }),
    prisma.exportResearchArtifact.findFirst({
      where: { entityId: params.entityId, reviewStatus: "APPROVED" },
      orderBy: { createdAt: "desc" },
      select: { structuredFindingsJson: true },
    }),
    getPitchBlocks(prisma),
  ]);

  if (!entity) {
    throw new Error("Tracked company not found");
  }
  if (entity.trackingGoal === "SERVICE_PARTNER") {
    throw new Error("Carebeau catalog links are only available for buyer/distributor goals");
  }

  if (!params.forceNew) {
    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const existing = await prisma.exportEntityActivity.findFirst({
      where: {
        entityId: params.entityId,
        activityType: "CATALOG_LINK",
        isDeleted: false,
        createdAt: { gte: thirtyDaysAgo },
      },
      orderBy: { createdAt: "desc" },
      select: { id: true, attachmentsJson: true },
    });
    const parsed = parseCatalogSheetPayload(existing?.attachmentsJson);
    if (existing && parsed) {
      return {
        catalogId: existing.id,
        url: buildTrackedCatalogUrl(params.origin, existing.id),
        payload: parsed,
      };
    }
  }

  const cfg = getCountryConfig(entity.countryCode);
  const dossier = parseSbPartnerDossier(latestArtifact?.structuredFindingsJson);
  const carriedBrands = Array.isArray(entity.carriedBrandsJson)
    ? entity.carriedBrandsJson.filter((b): b is string => typeof b === "string")
    : [];
  const positioning = detectPortfolioPositioning({
    carriedBrands,
    conflictNotes: dossier?.conflictNotes,
  });

  const recommendedCategories = positioning.recommendedCategories
    .slice(0, 3)
    .map((c) => `${c.label}: ${c.highlights}`);
  const heroSkus =
    dossier && dossier.recommendedHeroSkus.length > 0
      ? dossier.recommendedHeroSkus
          .filter((s) => !/\b(oem|odm|custom)\b/i.test(s))
          .slice(0, 5)
      : [
          "Carebeau Spa Salt Scrub (Value & Salon Tubs)",
          "Carebeau Body Massage Oil & Aromatherapy",
          "Carebeau Goat Milk Shower Cream",
          "Carebeau Vitamin E Body Cream & Lotion",
          "Carebeau Keratin Hair Treatment",
        ];

  const senderName = extractSenderDisplayName(pitchBlocksState.blocks);
  const payload: TrackedCatalogSheetPayload = {
    kind: "CAREBEAU_CATALOG_SHEET",
    version: 1,
    entityId: entity.id,
    companyName: entity.canonicalName,
    countryCode: entity.countryCode,
    countryName: cfg.name,
    dutyAdvantage: buildDutyAdvantagePhrase(cfg.ftaDutyPct, cfg.regSummary),
    recommendedCategories,
    heroSkus,
    retailers: dossier?.keyRetailAccounts.slice(0, 3) ?? [],
    senderName:
      senderName === "Jakkaphan" ? "Jakkaphan (Boy) Jindarug" : senderName,
    senderEmail: "export@carebeau-enjoy.com",
    senderWhatsapp: "+66800517505",
    viewCount: 0,
    uniqueSessions: 0,
    lastViewedAt: null,
  };

  const created = await prisma.exportEntityActivity.create({
    data: {
      entityId: entity.id,
      userId: params.userId,
      activityType: "CATALOG_LINK",
      content: `Created Tracked 1-Page Carebeau Catalog Sheet for ${entity.canonicalName}`,
      attachmentsJson: payload as unknown as Prisma.InputJsonValue,
    },
    select: { id: true },
  });

  return {
    catalogId: created.id,
    url: buildTrackedCatalogUrl(params.origin, created.id),
    payload,
  };
}

export interface EntityOutreachTrackingSummaryDto {
  catalog: {
    catalogId: string;
    url: string;
    viewCount: number;
    uniqueSessions: number;
    lastViewedAt: string | null;
    totalDurationSec: number;
    clickedItems: string[];
  } | null;
  bouncedEmails: string[];
  emailOpens: {
    trackedEmailsCount: number;
    totalOpens: number;
    lastOpenedAt: string | null;
  };
}

export async function getEntityOutreachTrackingSummary(
  entityId: string,
  origin: string
): Promise<EntityOutreachTrackingSummaryDto> {
  const rows = await prisma.exportEntityActivity.findMany({
    where: {
      entityId,
      isDeleted: false,
      activityType: {
        in: ["CATALOG_LINK", "CATALOG_VIEWED", "EMAIL_BOUNCED", "EMAIL_SENT"],
      },
    },
    orderBy: { createdAt: "desc" },
    take: 60,
    select: {
      id: true,
      activityType: true,
      emailTo: true,
      attachmentsJson: true,
    },
  });

  let catalog: EntityOutreachTrackingSummaryDto["catalog"] = null;
  const bouncedSet = new Set<string>();
  const clickedSet = new Set<string>();
  let totalDurationSec = 0;
  let trackedEmailsCount = 0;
  let totalOpens = 0;
  let lastOpenedAt: string | null = null;

  for (const r of rows) {
    if (r.activityType === "CATALOG_LINK" && !catalog) {
      const parsed = parseCatalogSheetPayload(r.attachmentsJson);
      if (parsed) {
        catalog = {
          catalogId: r.id,
          url: buildTrackedCatalogUrl(origin, r.id),
          viewCount: parsed.viewCount,
          uniqueSessions: parsed.uniqueSessions,
          lastViewedAt: parsed.lastViewedAt,
          totalDurationSec: 0,
          clickedItems: [],
        };
      }
    } else if (r.activityType === "CATALOG_VIEWED") {
      const meta = r.attachmentsJson as Record<string, unknown> | null;
      if (meta && typeof meta.durationSec === "number") {
        totalDurationSec += meta.durationSec;
      }
      if (meta && Array.isArray(meta.clickedItems)) {
        for (const item of meta.clickedItems) {
          if (typeof item === "string" && item.trim()) clickedSet.add(item.trim());
        }
      }
    } else if (r.activityType === "EMAIL_BOUNCED") {
      if (r.emailTo) bouncedSet.add(r.emailTo.toLowerCase());
    } else if (r.activityType === "EMAIL_SENT") {
      const meta = r.attachmentsJson as Partial<EmailOpenTrackingMeta> | null;
      if (meta && meta.kind === "EMAIL_OPEN_TRACKING" && meta.enabled) {
        trackedEmailsCount++;
        const opens = typeof meta.openCount === "number" ? meta.openCount : 0;
        totalOpens += opens;
        if (
          typeof meta.lastOpenedAt === "string" &&
          (!lastOpenedAt || meta.lastOpenedAt > lastOpenedAt)
        ) {
          lastOpenedAt = meta.lastOpenedAt;
        }
      }
    }
  }

  if (catalog) {
    catalog.totalDurationSec = totalDurationSec;
    catalog.clickedItems = Array.from(clickedSet).slice(0, 6);
  }

  return {
    catalog,
    bouncedEmails: Array.from(bouncedSet),
    emailOpens: { trackedEmailsCount, totalOpens, lastOpenedAt },
  };
}

export async function getPublicCatalogSheetById(
  catalogId: string
): Promise<Omit<TrackedCatalogSheetPayload, "entityId"> | null> {
  if (!catalogId || catalogId.length > 64) return null;
  const row = await prisma.exportEntityActivity.findUnique({
    where: { id: catalogId },
    select: { activityType: true, isDeleted: true, attachmentsJson: true },
  });
  if (!row || row.isDeleted || row.activityType !== "CATALOG_LINK") {
    return null;
  }
  const parsed = parseCatalogSheetPayload(row.attachmentsJson);
  if (!parsed) return null;
  const { entityId: _hidden, ...publicPayload } = parsed;
  void _hidden;
  return publicPayload;
}

export async function recordCatalogSheetView(params: {
  catalogId: string;
  sessionId: string;
  durationSec: number;
  clickedItem?: string | null;
  userAgent?: string | null;
}): Promise<{ recorded: boolean }> {
  if (isLikelyTrackingBot({ userAgent: params.userAgent })) {
    return { recorded: false };
  }

  const catalogRow = await prisma.exportEntityActivity.findUnique({
    where: { id: params.catalogId },
    select: {
      id: true,
      entityId: true,
      activityType: true,
      isDeleted: true,
      attachmentsJson: true,
      entity: { select: { canonicalName: true, trackingOwnerId: true } },
    },
  });
  if (!catalogRow || catalogRow.isDeleted || catalogRow.activityType !== "CATALOG_LINK") {
    return { recorded: false };
  }

  const parsed = parseCatalogSheetPayload(catalogRow.attachmentsJson);
  if (!parsed) return { recorded: false };

  const safeSession = params.sessionId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 48);
  if (!safeSession) return { recorded: false };

  const safeDuration = Math.max(1, Math.min(3600, Math.round(params.durationSec || 2)));
  const viewKey = `catview:${params.catalogId}:${safeSession}`;
  const now = new Date();
  const nowIso = now.toISOString();

  const existingView = await prisma.exportEntityActivity.findUnique({
    where: {
      entityId_gmailMessageId: {
        entityId: catalogRow.entityId,
        gmailMessageId: viewKey,
      },
    },
    select: { id: true, attachmentsJson: true },
  });

  if (existingView) {
    const prev = (existingView.attachmentsJson as Record<string, unknown> | null) ?? {};
    const prevClicks = Array.isArray(prev.clickedItems)
      ? prev.clickedItems.filter((x): x is string => typeof x === "string")
      : [];
    const nextClicks =
      params.clickedItem && !prevClicks.includes(params.clickedItem)
        ? [...prevClicks, params.clickedItem.slice(0, 100)].slice(0, 8)
        : prevClicks;
    const maxDur = Math.max(
      typeof prev.durationSec === "number" ? prev.durationSec : 0,
      safeDuration
    );
    await prisma.exportEntityActivity.update({
      where: { id: existingView.id },
      data: {
        content: `Prospect viewed 1-Page Carebeau Catalog (${maxDur}s)${
          nextClicks.length > 0 ? ` · Interested in: ${nextClicks.join(", ")}` : ""
        }`,
        attachmentsJson: {
          kind: "CATALOG_VIEW",
          catalogId: params.catalogId,
          sessionId: safeSession,
          durationSec: maxDur,
          clickedItems: nextClicks,
          lastHeartbeatAt: nowIso,
        } as Prisma.InputJsonValue,
      },
    });
    return { recorded: true };
  }

  const nextPayload: TrackedCatalogSheetPayload = {
    ...parsed,
    viewCount: parsed.viewCount + 1,
    uniqueSessions: parsed.uniqueSessions + 1,
    lastViewedAt: nowIso,
  };

  await prisma.$transaction(async (tx) => {
    await tx.exportEntityActivity.create({
      data: {
        entityId: catalogRow.entityId,
        userId: null,
        activityType: "CATALOG_VIEWED",
        content: `Prospect viewed 1-Page Carebeau Catalog (${safeDuration}s)${
          params.clickedItem ? ` · Clicked: ${params.clickedItem}` : ""
        }`,
        gmailMessageId: viewKey,
        attachmentsJson: {
          kind: "CATALOG_VIEW",
          catalogId: params.catalogId,
          sessionId: safeSession,
          durationSec: safeDuration,
          clickedItems: params.clickedItem ? [params.clickedItem.slice(0, 100)] : [],
          firstViewedAt: nowIso,
        } as Prisma.InputJsonValue,
      },
    });

    await tx.exportEntityActivity.update({
      where: { id: catalogRow.id },
      data: {
        attachmentsJson: nextPayload as unknown as Prisma.InputJsonValue,
      },
    });

    await tx.exportEntity.update({
      where: { id: catalogRow.entityId },
      data: {
        lastActivityAt: now,
        lastActivitySnippet: `Catalog viewed (${nextPayload.uniqueSessions}x): ${parsed.companyName}`.slice(
          0,
          140
        ),
      },
    });
  });

  await notifyExportSystemAlert({
    trackingOwnerId: catalogRow.entity.trackingOwnerId,
    title: `👀 Catalog Viewed: ${parsed.companyName}`,
    message: `Prospect opened your 1-Page Carebeau Sheet (${nextPayload.uniqueSessions} session${
      nextPayload.uniqueSessions > 1 ? "s — possibly forwarded internally!" : ""
    }). Great timing for a quick follow-up!`,
    referenceId: `export-plan-catview:${params.catalogId}:${safeSession}`,
  });

  return { recorded: true };
}
