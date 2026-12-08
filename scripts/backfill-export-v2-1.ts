/**
 * Idempotent Phase 1 (Milestone DB-1) Backfill Script:
 * 1. Migrates all rows from legacy `ExportImporterLead` (240 rows, strictly read-only — NEVER mutated/deleted)
 *    into Schema v2.1 (`ExportEntity`, `ExportEntityAlias(LEGACY_LEAD_ID)`, `ExportEntitySource`, `ExportEntityContact`).
 * 2. Backfills `ExportMarketListing.normalizedBrand` for all existing shelf listings so read-time joins to
 *    `ExportCountryBrandEntity` work immediately.
 *
 * Usage:
 *   node --env-file-if-exists=.env.local --env-file-if-exists=.env --import tsx scripts/backfill-export-v2-1.ts
 *   node --env-file-if-exists=.env.local --env-file-if-exists=.env --import tsx scripts/backfill-export-v2-1.ts --with-gov-sync
 */

import { Prisma, PrismaClient } from "@prisma/client";
import { normalizeCountryCode } from "../src/lib/plan/constants";
import {
  extractThaiBrandsFromText,
  isPlaceholderContactName,
  isRoleInboxEmail,
  normalizeBrandKey,
  normalizeEmail,
  recomputeExportEntityRollups,
  resolveOrCreateEntity,
  runAllFreeGovSyncs,
  upsertEntityContact,
  type EntityContactInput,
  type EntityRole,
  type FactoryFitLevel,
  type ImportExperienceLevel,
  type SourceTrustTier,
  type VerificationStatus,
} from "../src/lib/plan/core";

const ROLLUP_BATCH_SIZE = 50;

function mapLegacySourceToTrustTier(source: string): SourceTrustTier {
  const s = (source || "").trim().toUpperCase();
  if (["MY_NPRA", "SG_HSA", "ID_BPOM", "NG_NAFDAC", "PH_FDA", "SA_SFDA", "TW_TFDA"].includes(s)) {
    return "T2_GOV_FDA";
  }
  if (["BL_CSV", "BL_API", "TRADEORBIT_CSV", "VOLZA_API", "SEAIR_CSV", "EXIMNEXT_CSV"].includes(s)) {
    return "T3_CUSTOMS_BL";
  }
  if (["UK_CH", "FR_INSEE", "NO_BRREG", "FI_PRH", "SG_ACRA", "AU_ABR", "JP_NTA"].includes(s)) {
    return "T4_CORP_REGISTRY";
  }
  if (s === "GOOGLE_PLACES") {
    return "T6_GOOGLE_PLACES";
  }
  if (["SERP_DISTRIBUTOR", "AI_RESEARCH"].includes(s)) {
    return "T7_AI_AGENT";
  }
  return "T8_HEURISTIC";
}

function mapLegacyVerificationStatus(tier: SourceTrustTier): VerificationStatus {
  if (tier === "T2_GOV_FDA") return "VERIFIED_GOV";
  if (tier === "T3_CUSTOMS_BL") return "VERIFIED_BL";
  return "UNVERIFIED_AI";
}

function mapLegacyEntityRole(raw: unknown, tier: SourceTrustTier): EntityRole {
  const val = typeof raw === "string" ? raw.trim().toUpperCase() : "";
  const allowed: EntityRole[] = [
    "IMPORTER_DISTRIBUTOR",
    "RETAIL_CHAIN",
    "WHOLESALER",
    "SALON_EQUIPMENT",
    "BRAND_OWNER",
    "UNCLEAR",
  ];
  if (allowed.includes(val as EntityRole)) return val as EntityRole;
  if (tier === "T2_GOV_FDA" || tier === "T3_CUSTOMS_BL") return "IMPORTER_DISTRIBUTOR";
  if (tier === "T4_CORP_REGISTRY") return "WHOLESALER";
  return "UNCLEAR";
}

function mapLegacyFactoryFit(raw: unknown): FactoryFitLevel {
  const val = typeof raw === "string" ? raw.trim().toUpperCase() : "";
  if (val === "HIGH" || val === "MEDIUM" || val === "LOW" || val === "UNKNOWN") {
    return val;
  }
  return "UNKNOWN";
}

function mapLegacyImportExperience(
  raw: unknown,
  tier: SourceTrustTier
): ImportExperienceLevel {
  if (tier === "T2_GOV_FDA") return "PROVEN_FDA";
  if (tier === "T3_CUSTOMS_BL") return "PROVEN_BL";
  const val = typeof raw === "string" ? raw.trim().toUpperCase() : "";
  if (val === "PROVEN" || val === "PROVEN_WEB" || val === "LIKELY") return "LIKELY";
  if (val === "LOW") return "LOW";
  return "UNKNOWN";
}

function normalizeOriginList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out = new Set<string>();
  for (const item of raw) {
    const str = String(item ?? "").trim();
    if (!str) continue;
    const iso = normalizeCountryCode(str);
    if (iso && /^[A-Z]{2}$/.test(iso)) {
      out.add(iso);
    } else if (/^[A-Za-z]{2}$/.test(str)) {
      out.add(str.toUpperCase());
    }
  }
  return Array.from(out);
}

function parseOptionalIsoDate(raw: unknown): Date | null {
  if (!raw || typeof raw !== "string") return null;
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? null : d;
}

function extractLegacyContacts(
  leadEmail: string | null,
  aiObj: Record<string, unknown> | null,
  sourceProvider: string
): EntityContactInput[] {
  const contacts: EntityContactInput[] = [];
  const rawDms = Array.isArray(aiObj?.decisionMakers)
    ? (aiObj.decisionMakers as Array<Record<string, unknown>>)
    : [];

  for (const dm of rawDms) {
    const rawName = typeof dm.name === "string" ? dm.name.trim() : null;
    const email = typeof dm.email === "string" ? normalizeEmail(dm.email) : null;
    const linkedinUrl = typeof dm.linkedinUrl === "string" ? dm.linkedinUrl.trim() || null : null;
    const phone = typeof dm.phone === "string" ? dm.phone.trim() || null : null;
    const jobTitle = typeof dm.title === "string" ? dm.title.trim() || null : null;

    if (rawName && isPlaceholderContactName(rawName) && !email && !linkedinUrl) {
      continue;
    }

    contacts.push({
      contactType: rawName && !isPlaceholderContactName(rawName) ? "PERSON" : "ROLE_INBOX",
      fullName: rawName && !isPlaceholderContactName(rawName) ? rawName : null,
      jobTitle,
      email,
      emailStatus: "UNVERIFIED",
      phone,
      linkedinUrl,
      sourceProvider: linkedinUrl ? "SERP_LINKEDIN" : sourceProvider,
      confidence: linkedinUrl ? 75 : 65,
      verifiedAt: null,
      providerSignalsJson:
        typeof dm.snippet === "string" ? { snippet: dm.snippet.slice(0, 300) } : undefined,
    });
  }

  const normLeadEmail = normalizeEmail(leadEmail);
  if (normLeadEmail && isRoleInboxEmail(normLeadEmail)) {
    contacts.push({
      contactType: "ROLE_INBOX",
      fullName: null,
      email: normLeadEmail,
      emailStatus: "UNVERIFIED",
      sourceProvider: "WEBSITE_SCRAPE",
      confidence: 70,
      verifiedAt: null,
    });
  }

  return contacts;
}

export async function runBackfillExportV21(prisma: PrismaClient): Promise<{
  legacyLeadsTotal: number;
  legacyLeadsSkippedNoise: number;
  entitiesCreated: number;
  entitiesUpdated: number;
  entitiesUnchanged: number;
  legacyAliasesLinked: number;
  contactsCreated: number;
  contactsUpdated: number;
  contactsSkipped: number;
  rollupsRecomputed: number;
  marketListingsTotal: number;
  marketListingsUpdated: number;
  marketListingsWithBrand: number;
}> {
  const leads = await prisma.exportImporterLead.findMany({
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });

  let legacyLeadsSkippedNoise = 0;
  let entitiesCreated = 0;
  let entitiesUpdated = 0;
  let entitiesUnchanged = 0;
  let legacyAliasesLinked = 0;
  let contactsCreated = 0;
  let contactsUpdated = 0;
  let contactsSkipped = 0;

  const touchedEntityIds = new Set<string>();

  for (const lead of leads) {
    const aiObj =
      lead.aiAnalysisJson &&
      typeof lead.aiAnalysisJson === "object" &&
      !Array.isArray(lead.aiAnalysisJson)
        ? (lead.aiAnalysisJson as Record<string, unknown>)
        : null;

    const qualObj =
      aiObj?.qualification &&
      typeof aiObj.qualification === "object" &&
      !Array.isArray(aiObj.qualification)
        ? (aiObj.qualification as Record<string, unknown>)
        : null;

    // Filter out ECOM_SELLER noise
    const rawRole = String(qualObj?.businessRole ?? aiObj?.entityRole ?? "").trim().toUpperCase();
    if (lead.source.toUpperCase() === "ECOM_SELLER" || rawRole === "ECOM_SELLER") {
      legacyLeadsSkippedNoise += 1;
      continue;
    }

    const countryCode = normalizeCountryCode(lead.countryCode) || lead.countryCode.trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(countryCode)) {
      legacyLeadsSkippedNoise += 1;
      continue;
    }

    const sourceTier = mapLegacySourceToTrustTier(lead.source);
    const entityRole = mapLegacyEntityRole(qualObj?.businessRole ?? aiObj?.entityRole, sourceTier);
    const factoryFit = mapLegacyFactoryFit(qualObj?.factoryFit ?? aiObj?.factoryFit);
    const importExperience = mapLegacyImportExperience(qualObj?.importExperience, sourceTier);
    const verificationStatus = mapLegacyVerificationStatus(sourceTier);

    const obmFit = typeof qualObj?.obmFit === "boolean" ? qualObj.obmFit : undefined;
    const oemFit = typeof qualObj?.oemFit === "boolean" ? qualObj.oemFit : undefined;
    const summaryTh =
      typeof qualObj?.summaryTh === "string"
        ? qualObj.summaryTh.trim() || null
        : typeof aiObj?.summaryTh === "string"
          ? aiObj.summaryTh.trim() || null
          : null;
    const aiOrigins = normalizeOriginList(
      qualObj?.carriedOriginCountries ?? aiObj?.carriedOrigins
    );

    const generalPitch: Record<string, unknown> = {};
    for (const key of [
      "pitchMessage",
      "pitchEmailSubject",
      "profileSummary",
      "nextSteps",
      "recommendedCarebeauSkus",
    ] as const) {
      if (aiObj && aiObj[key] !== undefined && aiObj[key] !== null) {
        generalPitch[key] = aiObj[key];
      }
    }

    const brandsArray = Array.isArray(lead.brandsOrProductsJson) ? lead.brandsOrProductsJson : [];
    const suppliersArray = Array.isArray(lead.topSuppliersJson) ? lead.topSuppliersJson : [];

    const resolved = await resolveOrCreateEntity(prisma, {
      countryCode,
      canonicalName: lead.companyName,
      sourceTier,
      sourceLabel: lead.source,
      fetchedAt: lead.updatedAt,
      website: lead.website,
      phone: lead.phone,
      generalEmail: lead.email,
      address: lead.address,
      entityRole,
      factoryFit,
      obmFit,
      oemFit,
      importExperience,
      verificationStatus,
      qualificationSummaryTh: summaryTh,
      aiOriginsJson: aiOrigins.length > 0 ? aiOrigins : undefined,
      aiPitchesByProductJson:
        Object.keys(generalPitch).length > 0 ? { general: generalPitch } : undefined,
      enforceCountryConsistency: false, // Existing audited leads already passed country filtering
      aliases: [
        {
          keyType: "LEGACY_LEAD_ID",
          value: lead.id,
          isAuthoritative: true,
          sourceType: "BACKFILL_V2_1",
        },
      ],
      source: {
        sourceType: lead.source,
        sourceRecordKey: `legacy_lead:${lead.id}`,
        externalId: null,
        rawEntityName: lead.companyName,
        confidenceScore: sourceTier === "T2_GOV_FDA" ? 95 : sourceTier === "T4_CORP_REGISTRY" ? 85 : 75,
        sourceSnapshotJson: {
          legacyLeadId: lead.id,
          hsCode: lead.hsCode,
          shipmentCount: lead.shipmentCount,
          lastActiveDate: lead.lastActiveDate,
          brandsSample: brandsArray.slice(0, 15),
          suppliersSample: suppliersArray.slice(0, 10),
          hsCounts: aiObj?.hsCounts ?? null,
        },
      },
    });

    touchedEntityIds.add(resolved.entityId);

    if (resolved.action === "CREATED" || resolved.action === "CREATED_CONFLICT_SEPARATE") {
      entitiesCreated += 1;
    } else if (resolved.action === "UPDATED") {
      entitiesUpdated += 1;
    } else {
      entitiesUnchanged += 1;
    }

    // Ensure LEGACY_LEAD_ID alias is strictly recorded with isAuthoritative=true even for T6/T7 leads
    // (supports fast O(1) idempotency & /api/plan/importers/[id]/* legacy fallback without conflict blocking).
    const existingLegacyAlias = await prisma.exportEntityAlias.findUnique({
      where: {
        countryCode_keyType_normalizedValue: {
          countryCode,
          keyType: "LEGACY_LEAD_ID",
          normalizedValue: lead.id,
        },
      },
      select: { id: true, isAuthoritative: true },
    });
    if (!existingLegacyAlias) {
      await prisma.exportEntityAlias.create({
        data: {
          entityId: resolved.entityId,
          countryCode,
          keyType: "LEGACY_LEAD_ID",
          normalizedValue: lead.id,
          rawValue: lead.id,
          isAuthoritative: true,
          sourceType: "BACKFILL_V2_1",
        },
      });
      legacyAliasesLinked += 1;
    } else if (!existingLegacyAlias.isAuthoritative) {
      await prisma.exportEntityAlias.update({
        where: { id: existingLegacyAlias.id },
        data: { isAuthoritative: true, sourceType: "BACKFILL_V2_1" },
      });
      legacyAliasesLinked += 1;
    }

    // Preserve qualifiedAt, enrichedAt, crmCompanyId (non-clobbering fill-if-null)
    const qualifiedAt = parseOptionalIsoDate(qualObj?.verifiedAt ?? aiObj?.qualifiedAt);
    const enrichedAt = parseOptionalIsoDate(aiObj?.enrichedAt);

    if (qualifiedAt || enrichedAt || lead.crmCompanyId) {
      const currentEnt = await prisma.exportEntity.findUnique({
        where: { id: resolved.entityId },
        select: { qualifiedAt: true, enrichedAt: true, crmCompanyId: true },
      });
      const metaPatch: Prisma.ExportEntityUpdateInput = {};
      if (qualifiedAt && !currentEnt?.qualifiedAt) metaPatch.qualifiedAt = qualifiedAt;
      if (enrichedAt && !currentEnt?.enrichedAt) metaPatch.enrichedAt = enrichedAt;
      if (lead.crmCompanyId && !currentEnt?.crmCompanyId) {
        metaPatch.crmCompany = { connect: { id: lead.crmCompanyId } };
      }
      if (Object.keys(metaPatch).length > 0) {
        await prisma.exportEntity.update({
          where: { id: resolved.entityId },
          data: metaPatch,
        });
      }
    }

    // Upsert legacy decisionMakers & corporate role inboxes via contact survivorship
    const legacyContacts = extractLegacyContacts(lead.email, aiObj, lead.source);
    if (legacyContacts.length > 0) {
      const entityDomain = await prisma.exportEntity.findUnique({
        where: { id: resolved.entityId },
        select: { rootDomain: true },
      });
      for (const c of legacyContacts) {
        // Use T6 for scraped/LinkedIn legacy contacts so non-free verified emails without rootDomain aren't lost,
        // while keeping emailStatus="UNVERIFIED" and verifiedAt=null strictly enforced.
        const contactTier: SourceTrustTier = c.linkedinUrl
          ? "T6_GOOGLE_PLACES"
          : sourceTier === "T7_AI_AGENT"
            ? "T7_AI_AGENT"
            : "T6_GOOGLE_PLACES";
        const cRes = await upsertEntityContact(prisma, resolved.entityId, c, contactTier, {
          entityRootDomain: entityDomain?.rootDomain ?? null,
          countryCode,
          fetchedAt: lead.updatedAt,
        });
        if (cRes.action === "CREATED") contactsCreated += 1;
        else if (cRes.action === "UPDATED") contactsUpdated += 1;
        else if (cRes.action === "SKIPPED") contactsSkipped += 1;
      }
    }
  }

  // Recompute rollups for all touched entities in batches of 50
  const touchedList = Array.from(touchedEntityIds);
  let rollupsRecomputed = 0;
  for (let i = 0; i < touchedList.length; i += ROLLUP_BATCH_SIZE) {
    const chunk = touchedList.slice(i, i + ROLLUP_BATCH_SIZE);
    await recomputeExportEntityRollups(prisma, chunk);
    rollupsRecomputed += chunk.length;
  }

  // Part B: Backfill ExportMarketListing.normalizedBrand (idempotent)
  const listings = await prisma.exportMarketListing.findMany({
    select: { id: true, title: true, brand: true, normalizedBrand: true },
  });

  let marketListingsUpdated = 0;
  let marketListingsWithBrand = 0;

  for (const listing of listings) {
    const combined = `${listing.title} ${listing.brand ?? ""}`.trim();
    const detected =
      extractThaiBrandsFromText(combined)[0] ?? normalizeBrandKey(listing.brand) ?? null;
    if (detected) marketListingsWithBrand += 1;

    if (listing.normalizedBrand !== detected) {
      await prisma.exportMarketListing.update({
        where: { id: listing.id },
        data: { normalizedBrand: detected },
      });
      marketListingsUpdated += 1;
    }
  }

  return {
    legacyLeadsTotal: leads.length,
    legacyLeadsSkippedNoise,
    entitiesCreated,
    entitiesUpdated,
    entitiesUnchanged,
    legacyAliasesLinked,
    contactsCreated,
    contactsUpdated,
    contactsSkipped,
    rollupsRecomputed,
    marketListingsTotal: listings.length,
    marketListingsUpdated,
    marketListingsWithBrand,
  };
}

async function main() {
  const withGovSync = process.argv.includes("--with-gov-sync");
  const prisma = new PrismaClient();
  try {
    const startedAt = Date.now();
    const backfillStats = await runBackfillExportV21(prisma);
    console.log("=== Backfill Export v2.1 Summary ===");
    console.log(JSON.stringify({ ...backfillStats, elapsedMs: Date.now() - startedAt }, null, 2));

    if (withGovSync) {
      const govStarted = Date.now();
      const govStats = await runAllFreeGovSyncs(prisma);
      console.log("=== Free Gov Sync Summary ===");
      console.log(JSON.stringify({ ...govStats, elapsedMs: Date.now() - govStarted }, null, 2));
    }
  } finally {
    await prisma.$disconnect();
  }
}

const isDirectExecution =
  typeof process !== "undefined" &&
  process.argv[1] &&
  process.argv[1].endsWith("backfill-export-v2-1.ts");

if (isDirectExecution) {
  main().catch((err) => {
    console.error("backfill-export-v2-1 failed:", err);
    process.exit(1);
  });
}
