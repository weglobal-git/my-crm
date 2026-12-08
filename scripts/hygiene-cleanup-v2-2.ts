/**
 * Idempotent Live DB Hygiene Cleanup Script (v2.2 — Audit #62 / Task #63).
 *
 * Safely performs all 5 additive/corrective hygiene passes on Neon PostgreSQL:
 *  (a) Strips fixed-line phone numbers from `whatsappDigits` across all `ExportEntity` and
 *      `ExportEntityContact` rows using `extractMobileWhatsappDigits` (`libphonenumber-js/max`),
 *      and downgrades B2C consumer support hotlines from `department="COMMERCIAL"` -> `"SUPPORT"`.
 *  (b) Soft-merges duplicate `LION CORPORATION (S) PTE LTD` into `LION CORPORATION (SINGAPORE) PTE LTD`
 *      via `softMergeExportEntities` (zero data loss, anti-zombie aliases preserved).
 *  (c) Marks MNC / brand-owner subsidiary entities matching expanded `isNonTargetMncOrNoise` as
 *      `factoryFit="LOW"`, `entityRole="BRAND_OWNER"` (preserving historical FDA rows & lockedFields),
 *      and archives SG ACRA `Deregistered` / `Struck Off` entities (`status="ARCHIVED"`, `baseFitScore=0`),
 *      then recomputes rollups via `recomputeExportEntityRollups`.
 *  (d) Clears the false-positive 30-day `PERMANENT_ERROR` cache lock on `Beauty Solutions Trading`
 *      (`beautysolutions-me.com`) without deleting append-only `ExportApiUsageLog` or `ExportResearchArtifact`.
 *
 * Strictly idempotent: running a second time produces 0 additional mutations.
 * Never deletes `ExportImporterLead`, `ExportFdaRegistration`, `ExportApiUsageLog`, or `ExportResearchArtifact`.
 */

import fs from "node:fs";
import { PrismaClient } from "@prisma/client";
import {
  extractMobileWhatsappDigits,
  isAcraDeregisteredStatus,
  isB2cSupportContact,
  isNonTargetMncOrNoise,
  recomputeExportEntityRollups,
  softMergeExportEntities,
} from "../src/lib/plan/core";

if (!process.env.DATABASE_URL && typeof process.loadEnvFile === "function") {
  for (const candidate of [".env.local", ".env"]) {
    if (fs.existsSync(candidate)) {
      try {
        process.loadEnvFile(candidate);
      } catch {
        // Ignore if file cannot be loaded
      }
    }
  }
}

export interface HygieneCleanupSummary {
  entityWhatsappStripped: number;
  entityWhatsappKeptMobile: number;
  contactWhatsappStripped: number;
  contactWhatsappKeptMobile: number;
  b2cContactsDowngradedToSupport: number;
  lionDuplicateMerged: boolean;
  mncEntitiesDowngraded: number;
  acraDeregisteredArchived: number;
  rollupsRecomputed: number;
  beautySolutionsCacheCleared: number;
}

export async function runHygieneCleanupV22(
  prisma: PrismaClient
): Promise<HygieneCleanupSummary> {
  const affectedEntityIds = new Set<string>();

  // --------------------------------------------------------------------------
  // (a) Strip fixed-line numbers from whatsappDigits on ExportEntity & ExportEntityContact
  //     + downgrade B2C consumer support hotlines from COMMERCIAL -> SUPPORT
  // --------------------------------------------------------------------------
  const entitiesWithWa = await prisma.exportEntity.findMany({
    where: { whatsappDigits: { not: null } },
    select: {
      id: true,
      countryCode: true,
      phone: true,
      whatsappDigits: true,
      lockedFields: true,
    },
  });

  let entityWhatsappStripped = 0;
  let entityWhatsappKeptMobile = 0;

  for (const ent of entitiesWithWa) {
    if (ent.lockedFields.includes("whatsappDigits")) {
      entityWhatsappKeptMobile += 1;
      continue;
    }
    const rawWa = (ent.whatsappDigits ?? "").replace(/\D/g, "");
    const validMobile =
      extractMobileWhatsappDigits(`+${rawWa}`, ent.countryCode, false) ??
      (ent.phone ? extractMobileWhatsappDigits(ent.phone, ent.countryCode, false) : null);

    if (!validMobile) {
      await prisma.exportEntity.update({
        where: { id: ent.id },
        data: { whatsappDigits: null },
      });
      entityWhatsappStripped += 1;
    } else if (validMobile !== ent.whatsappDigits) {
      await prisma.exportEntity.update({
        where: { id: ent.id },
        data: { whatsappDigits: validMobile },
      });
      entityWhatsappKeptMobile += 1;
    } else {
      entityWhatsappKeptMobile += 1;
    }
  }

  const contactsWithWaOrCommercial = await prisma.exportEntityContact.findMany({
    where: {
      OR: [{ whatsappDigits: { not: null } }, { department: "COMMERCIAL" }],
    },
    select: {
      id: true,
      entityId: true,
      fullName: true,
      jobTitle: true,
      department: true,
      emailNormalized: true,
      phone: true,
      whatsappDigits: true,
      lockedFields: true,
      entity: { select: { countryCode: true } },
    },
  });

  let contactWhatsappStripped = 0;
  let contactWhatsappKeptMobile = 0;
  let b2cContactsDowngradedToSupport = 0;

  for (const c of contactsWithWaOrCommercial) {
    const patch: { whatsappDigits?: string | null; department?: string } = {};

    if (c.whatsappDigits && !c.lockedFields.includes("whatsappDigits")) {
      const rawWa = c.whatsappDigits.replace(/\D/g, "");
      const validMobile =
        extractMobileWhatsappDigits(`+${rawWa}`, c.entity.countryCode, false) ??
        (c.phone ? extractMobileWhatsappDigits(c.phone, c.entity.countryCode, false) : null);
      if (!validMobile) {
        patch.whatsappDigits = null;
        contactWhatsappStripped += 1;
      } else {
        contactWhatsappKeptMobile += 1;
      }
    }

    if (
      c.department === "COMMERCIAL" &&
      !c.lockedFields.includes("department") &&
      isB2cSupportContact({
        fullName: c.fullName,
        jobTitle: c.jobTitle,
        email: c.emailNormalized,
      })
    ) {
      patch.department = "SUPPORT";
      b2cContactsDowngradedToSupport += 1;
      affectedEntityIds.add(c.entityId);
    }

    if (Object.keys(patch).length > 0) {
      await prisma.exportEntityContact.update({
        where: { id: c.id },
        data: patch,
      });
    }
  }

  // --------------------------------------------------------------------------
  // (b) Soft-merge duplicate LION CORPORATION (S) PTE LTD -> LION CORPORATION (SINGAPORE) PTE LTD
  // --------------------------------------------------------------------------
  let lionDuplicateMerged = false;
  const [lionTarget, lionDup] = await Promise.all([
    prisma.exportEntity.findFirst({
      where: {
        countryCode: "SG",
        status: "ACTIVE",
        canonicalName: { equals: "LION CORPORATION (SINGAPORE) PTE LTD", mode: "insensitive" },
      },
      select: { id: true },
    }),
    prisma.exportEntity.findFirst({
      where: {
        countryCode: "SG",
        status: "ACTIVE",
        canonicalName: { equals: "LION CORPORATION (S) PTE LTD", mode: "insensitive" },
      },
      select: { id: true },
    }),
  ]);

  if (lionTarget && lionDup && lionTarget.id !== lionDup.id) {
    const mergeRes = await softMergeExportEntities(prisma, {
      sourceId: lionDup.id,
      targetId: lionTarget.id,
      actorId: "system_hygiene_v2_2",
      reason: "Duplicate SG Lion Corporation subsidiary (#62/#63)",
    });
    if (mergeRes.merged) {
      lionDuplicateMerged = true;
      affectedEntityIds.add(lionTarget.id);
    }
  }

  // --------------------------------------------------------------------------
  // (c) Downgrade MNCs / brand-owner subsidiaries (preserve historical FDA rows)
  //     & archive SG ACRA Deregistered / Struck Off entities + recompute rollups
  // --------------------------------------------------------------------------
  const activeEntities = await prisma.exportEntity.findMany({
    where: { status: "ACTIVE" },
    select: {
      id: true,
      canonicalName: true,
      entityRole: true,
      factoryFit: true,
      lockedFields: true,
    },
  });

  let mncEntitiesDowngraded = 0;
  for (const ent of activeEntities) {
    if (!isNonTargetMncOrNoise(ent.canonicalName)) continue;
    const patch: { factoryFit?: string; entityRole?: string } = {};
    if (!ent.lockedFields.includes("factoryFit") && ent.factoryFit !== "LOW") {
      patch.factoryFit = "LOW";
    }
    if (!ent.lockedFields.includes("entityRole") && ent.entityRole !== "BRAND_OWNER") {
      patch.entityRole = "BRAND_OWNER";
    }
    if (Object.keys(patch).length > 0) {
      await prisma.exportEntity.update({
        where: { id: ent.id },
        data: patch,
      });
      mncEntitiesDowngraded += 1;
      affectedEntityIds.add(ent.id);
    }
  }

  const acraSources = await prisma.exportEntitySource.findMany({
    where: { sourceType: "SG_ACRA" },
    select: {
      entityId: true,
      sourceSnapshotJson: true,
      entity: { select: { id: true, status: true, factoryFit: true, baseFitScore: true } },
    },
  });

  let acraDeregisteredArchived = 0;
  for (const src of acraSources) {
    const snap = src.sourceSnapshotJson as Record<string, unknown> | null;
    const statusDesc = typeof snap?.uen_status_desc === "string" ? snap.uen_status_desc : "";
    if (!isAcraDeregisteredStatus(statusDesc)) continue;
    if (
      src.entity.status !== "ARCHIVED" ||
      src.entity.factoryFit !== "LOW" ||
      src.entity.baseFitScore !== 0
    ) {
      await prisma.exportEntity.update({
        where: { id: src.entityId },
        data: {
          status: "ARCHIVED",
          factoryFit: "LOW",
          baseFitScore: 0,
        },
      });
      acraDeregisteredArchived += 1;
      affectedEntityIds.add(src.entityId);
    }
  }

  const uniqueAffected = Array.from(affectedEntityIds);
  let rollupsRecomputed = 0;
  for (let i = 0; i < uniqueAffected.length; i += 50) {
    const chunk = uniqueAffected.slice(i, i + 50);
    await recomputeExportEntityRollups(prisma, chunk);
    rollupsRecomputed += chunk.length;
  }

  // --------------------------------------------------------------------------
  // (d) Clear false-positive 30-day PERMANENT_ERROR cache lock on Beauty Solutions Trading
  // --------------------------------------------------------------------------
  let beautySolutionsCacheCleared = 0;
  const beautySolutions = await prisma.exportEntity.findFirst({
    where: { rootDomain: "beautysolutions-me.com" },
    select: { id: true },
  });

  if (beautySolutions) {
    const cleared = await prisma.exportApiCacheEntry.deleteMany({
      where: {
        status: "PERMANENT_ERROR",
        canonicalParamsJson: { path: ["entityId"], equals: beautySolutions.id },
      },
    });
    beautySolutionsCacheCleared = cleared.count;
  }

  return {
    entityWhatsappStripped,
    entityWhatsappKeptMobile,
    contactWhatsappStripped,
    contactWhatsappKeptMobile,
    b2cContactsDowngradedToSupport,
    lionDuplicateMerged,
    mncEntitiesDowngraded,
    acraDeregisteredArchived,
    rollupsRecomputed,
    beautySolutionsCacheCleared,
  };
}

const isDirectExecution =
  typeof process !== "undefined" &&
  process.argv[1] &&
  process.argv[1].endsWith("hygiene-cleanup-v2-2.ts");

if (isDirectExecution) {
  const prisma = new PrismaClient();
  runHygieneCleanupV22(prisma)
    .then((summary) => {
      console.log(JSON.stringify(summary, null, 2));
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    })
    .finally(async () => {
      await prisma.$disconnect();
    });
}
