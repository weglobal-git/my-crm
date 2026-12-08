/**
 * Transactional System-of-Record Rollup Recomputer for `ExportEntity` (Schema v2.1, Part 3 §3.3).
 *
 * - Runs inside `prisma.$transaction` under ordered row locks
 *   `SELECT id FROM "ExportEntity" WHERE id = ANY($1) ORDER BY id FOR UPDATE`
 *   (deadlock-free and safe on Neon PgBouncer transaction pooling).
 * - Aggregates strictly from:
 *   - `ExportFdaRegistration` WHERE `status = 'ACTIVE'`
 *   - `ExportCustomsShipment` WHERE `consigneeRole = 'IMPORTER' AND canonicalShipmentId IS NULL`
 *   - `ExportCountryBrandEntity` WHERE `isActive = true AND reviewStatus = 'APPROVED'`
 * - Computes `avgValuedShipmentUsd` via PostgreSQL
 *   `AVG("valueUsd") FILTER (WHERE "valueUsd" > 0 AND "canonicalShipmentId" IS NULL)`
 *   (eliminating the legacy `valueHits` denominator bug).
 * - Keeps `provenOriginsJson` strictly isolated from `aiOriginsJson`.
 * - Computes filter-independent `baseFitScore` (HS filter boost applied at read time).
 *
 * Compatible with BOTH Next.js server routes and standalone Node/tsx CLI scripts.
 */

import { Prisma, type PrismaClient } from "@prisma/client";
import { normalizeBrandKey } from "./brand-normalizer";

export interface RecomputedEntityRollup {
  entityId: string;
  primaryHs6: string | null;
  fdaHsCounts: Record<string, number>;
  blHsCounts: Record<string, number>;
  carriedBrands: string[];
  provenOrigins: string[];
  topThaiSuppliers: string[];
  totalActiveFdaSkus: number;
  totalBlShipments24m: number;
  totalBlValueUsd24m: number;
  totalBlShipments: number;
  totalBlValueUsd: number;
  avgValuedShipmentUsd: number | null;
  totalWeightKg: number;
  lastFdaDate: Date | null;
  lastShipmentDate: Date | null;
  baseFitScore: number;
  rollupsComputedAt: Date;
}

export interface BaseFitScoreInput {
  status?: string;
  canonicalName: string;
  verificationStatus: string;
  importExperience: string;
  entityRole: string;
  factoryFit: string;
  obmFit: boolean;
  website: string | null;
  rootDomain: string | null;
  phone: string | null;
  generalEmail: string | null;
  sourceTypes: string[];
  contactsCount: number;
  totalActiveFdaSkus: number;
  totalBlShipments24m: number;
  totalBlValueUsd24m: number;
  totalBlShipments: number;
  provenOrigins: string[];
  carriedBrands: string[];
}

const CORP_REGISTRY_SOURCES = new Set([
  "SG_ACRA",
  "UK_CH",
  "AU_ABR",
  "JP_NTA",
  "FR_INSEE",
  "NO_BRREG",
  "FI_PRH",
]);

const B2B_NAME_REGEX =
  /\b(wholesale|wholesaler|distributor|distribution|importer|importers|trading|international|company|co\.|corp|inc\.|llc|l\.l\.c|sdn|bhd|pte|ltd|tnhh|jsc|group|supply|supplies|as\b|oy\b|sas\b|sarl\b)\b/i;

const SMALL_RETAIL_NAME_REGEX = /\b(shop|store)\b/i;
const GENERIC_SEO_PIN_REGEX = /^mỹ\s+phẩm\s+nhập\s+khẩu/i;

const MAX_CARRIED_BRANDS = 50;
const MAX_TOP_THAI_SUPPLIERS = 15;

/**
 * Pure filter-independent `baseFitScore` computation (0–100).
 * HS filter match boosts are intentionally omitted here and applied at read time in `plan-snapshot.ts`.
 */
export function computeBaseFitScore(input: BaseFitScoreInput): number {
  if (input.status === "ARCHIVED" || input.status === "MERGED") {
    return 0;
  }

  let score = 15;

  const hasProvenGovOrBl =
    input.totalActiveFdaSkus > 0 ||
    input.totalBlShipments > 0 ||
    input.verificationStatus === "VERIFIED_GOV" ||
    input.verificationStatus === "VERIFIED_BL";

  const hasCorpRegistry = input.sourceTypes.some((s) =>
    CORP_REGISTRY_SOURCES.has(s.toUpperCase())
  );
  const hasGooglePlaces = input.sourceTypes.some(
    (s) => s.toUpperCase() === "GOOGLE_PLACES"
  );

  if (hasProvenGovOrBl) {
    score += 38;
  } else if (input.verificationStatus === "HUMAN_VERIFIED") {
    score += 35;
  } else if (hasCorpRegistry) {
    score += 28;
  } else if (hasGooglePlaces) {
    score += 22;
  } else if (input.verificationStatus === "REJECTED") {
    score -= 10;
  } else {
    score += 14;
  }

  // Proven Thai origin or verified carried brands signal
  if (input.provenOrigins.includes("TH")) {
    score += 8;
  } else if (input.carriedBrands.length > 0) {
    score += 5;
  }

  // B2B legal/wholesale signal vs small retail shop or SEO pin title
  const trimmedName = input.canonicalName.trim();
  if (trimmedName) {
    const isB2b = B2B_NAME_REGEX.test(trimmedName);
    const isSmallRetail = SMALL_RETAIL_NAME_REGEX.test(trimmedName) && !isB2b;
    const isGenericSeoPin = GENERIC_SEO_PIN_REGEX.test(trimmedName) && !isB2b;
    if (isGenericSeoPin) score -= 6;
    else if (isB2b) score += 4;
    else if (isSmallRetail) score -= 4;
  }

  // Active 24-month shipment volume & active FDA SKU breadth (avoids dormant-2023 bias)
  if (
    input.totalBlValueUsd24m >= 50_000 ||
    input.totalBlShipments24m >= 5 ||
    input.totalActiveFdaSkus >= 5
  ) {
    score += 10;
  } else if (
    input.totalBlShipments24m >= 2 ||
    input.totalActiveFdaSkus >= 2 ||
    input.totalBlShipments >= 2
  ) {
    score += 5;
  }

  // Role & factory readiness
  if (
    input.entityRole === "SALON_EQUIPMENT" ||
    (input.entityRole === "BRAND_OWNER" && input.factoryFit === "LOW")
  ) {
    score -= 35;
  } else {
    if (input.factoryFit === "HIGH") score += 10;
    else if (input.factoryFit === "LOW") score -= 12;

    if (input.importExperience === "PROVEN_FDA" || input.importExperience === "PROVEN_BL") {
      score += 6;
    } else if (input.importExperience === "PROVEN_WEB") {
      score += 3;
    }
    if (input.obmFit) score += 2;
  }

  // Direct outreach contactability (capped at +16)
  let contactPts = 0;
  if (input.rootDomain || input.website) contactPts += 5;
  if (input.phone) contactPts += 5;
  if (input.generalEmail) contactPts += 3;
  if (input.contactsCount > 0) contactPts += 3;
  score += Math.min(16, contactPts);

  return Math.max(0, Math.min(100, Math.round(score)));
}

function normalizeHs6Code(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const digits = raw.replace(/\D/g, "");
  return digits.length >= 6 ? digits.slice(0, 6) : null;
}

function pickPrimaryHs6(
  fdaHsCounts: Record<string, number>,
  blHsCounts: Record<string, number>
): string | null {
  const combined = new Map<string, number>();
  for (const [hs, cnt] of Object.entries(fdaHsCounts)) {
    combined.set(hs, (combined.get(hs) ?? 0) + cnt);
  }
  for (const [hs, cnt] of Object.entries(blHsCounts)) {
    combined.set(hs, (combined.get(hs) ?? 0) + cnt);
  }
  let bestHs: string | null = null;
  let bestCount = -1;
  for (const [hs, cnt] of combined.entries()) {
    if (cnt > bestCount || (cnt === bestCount && (bestHs === null || hs < bestHs))) {
      bestHs = hs;
      bestCount = cnt;
    }
  }
  return bestHs;
}

function sortProvenOrigins(origins: Set<string>): string[] {
  return Array.from(origins).sort((a, b) => {
    if (a === "TH" && b !== "TH") return -1;
    if (b === "TH" && a !== "TH") return 1;
    return a.localeCompare(b);
  });
}

function toNumeric(val: unknown): number {
  if (val === null || val === undefined) return 0;
  const n = Number(val);
  return Number.isFinite(n) ? n : 0;
}

function toNullableNumeric(val: unknown): number | null {
  if (val === null || val === undefined) return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

interface BlAggRow {
  entityId: string;
  totalBlShipments: number;
  totalBlValueUsd: string | number | null;
  avgValuedShipmentUsd: string | number | null;
  totalWeightKg: string | number | null;
  totalBlShipments24m: number;
  totalBlValueUsd24m: string | number | null;
  lastShipmentDate: Date | null;
}

interface BlHsRow {
  entityId: string;
  hs6: string;
  cnt: number;
}

interface BlOriginRow {
  entityId: string;
  originCountry: string;
}

interface BlSupplierRow {
  entityId: string;
  exporterName: string;
  cnt: number;
}

interface BlBrandRow {
  entityId: string;
  brand: string;
  cnt: number;
}

interface FdaAggRow {
  entityId: string;
  totalActiveFdaSkus: number;
  lastFdaDate: Date | null;
}

interface FdaHsRow {
  entityId: string;
  hs6: string;
  cnt: number;
}

interface FdaOriginRow {
  entityId: string;
  originCountry: string;
}

interface FdaBrandRow {
  entityId: string;
  brandLabel: string;
  normalizedBrand: string | null;
  cnt: number;
}

/**
 * Core transactional implementation meant to run inside an existing `$transaction`
 * (used by both `recomputeExportEntityRollups` and `softMergeExportEntities`).
 * Acquires ordered `FOR UPDATE` row locks on all requested entity IDs first.
 */
export async function recomputeExportEntityRollupsInTx(
  tx: Prisma.TransactionClient,
  rawEntityIds: string[],
  options?: { now?: Date }
): Promise<RecomputedEntityRollup[]> {
  const sortedIds = Array.from(
    new Set(rawEntityIds.map((id) => id.trim()).filter(Boolean))
  ).sort();

  if (sortedIds.length === 0) return [];

  // 1. Ordered row lock to guarantee deadlock-free execution under Neon PgBouncer transaction pooling
  const lockedRows = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    SELECT "id"
    FROM "ExportEntity"
    WHERE "id" = ANY(${sortedIds})
    ORDER BY "id"
    FOR UPDATE
  `);

  const lockedIds = lockedRows.map((r) => r.id);
  if (lockedIds.length === 0) return [];

  const computedAt = options?.now ?? new Date();

  // 2. Load base entity metadata, source types, contact counts, and APPROVED brand links
  const [entities, sourceRows, contactCounts, approvedBrandLinks] = await Promise.all([
    tx.exportEntity.findMany({
      where: { id: { in: lockedIds } },
      select: {
        id: true,
        status: true,
        canonicalName: true,
        verificationStatus: true,
        importExperience: true,
        entityRole: true,
        factoryFit: true,
        obmFit: true,
        website: true,
        rootDomain: true,
        phone: true,
        generalEmail: true,
      },
    }),
    tx.exportEntitySource.findMany({
      where: { entityId: { in: lockedIds } },
      select: { entityId: true, sourceType: true },
    }),
    tx.exportEntityContact.groupBy({
      by: ["entityId"],
      where: {
        entityId: { in: lockedIds },
        employmentStatus: "ACTIVE",
        OR: [{ department: null }, { department: { not: "SUPPORT" } }],
      },
      _count: { _all: true },
    }),
    tx.exportCountryBrandEntity.findMany({
      where: {
        entityId: { in: lockedIds },
        isActive: true,
        reviewStatus: "APPROVED",
      },
      select: {
        entityId: true,
        normalizedBrand: true,
        displayBrand: true,
        confidenceScore: true,
        activeSkuOrShipmentCount: true,
      },
      orderBy: [{ confidenceScore: "desc" }, { activeSkuOrShipmentCount: "desc" }],
    }),
  ]);

  // 3. Authoritative SQL aggregations on ExportFdaRegistration (ACTIVE only) and
  //    ExportCustomsShipment (consigneeRole='IMPORTER' AND canonicalShipmentId IS NULL)
  const [
    fdaAggRows,
    fdaHsRows,
    fdaOriginRows,
    fdaBrandRows,
    blAggRows,
    blHsRows,
    blOriginRows,
    blSupplierRows,
    blBrandRows,
  ] = await Promise.all([
    tx.$queryRaw<FdaAggRow[]>(Prisma.sql`
      SELECT
        "entityId",
        COUNT(*)::int AS "totalActiveFdaSkus",
        MAX("notifiedDate") AS "lastFdaDate"
      FROM "ExportFdaRegistration"
      WHERE "entityId" = ANY(${lockedIds})
        AND "status" = 'ACTIVE'
      GROUP BY "entityId"
    `),
    tx.$queryRaw<FdaHsRow[]>(Prisma.sql`
      SELECT
        "entityId",
        "hsCode6" AS "hs6",
        COUNT(*)::int AS "cnt"
      FROM "ExportFdaRegistration"
      WHERE "entityId" = ANY(${lockedIds})
        AND "status" = 'ACTIVE'
        AND "hsCode6" IS NOT NULL
        AND "hsCode6" <> ''
      GROUP BY "entityId", "hsCode6"
    `),
    tx.$queryRaw<FdaOriginRow[]>(Prisma.sql`
      SELECT DISTINCT
        "entityId",
        UPPER(TRIM("originCountry")) AS "originCountry"
      FROM "ExportFdaRegistration"
      WHERE "entityId" = ANY(${lockedIds})
        AND "status" = 'ACTIVE'
        AND "originCountry" IS NOT NULL
        AND TRIM("originCountry") <> ''
    `),
    tx.$queryRaw<FdaBrandRow[]>(Prisma.sql`
      SELECT
        "entityId",
        COALESCE(NULLIF(TRIM("brandName"), ''), "normalizedBrand") AS "brandLabel",
        "normalizedBrand",
        COUNT(*)::int AS "cnt"
      FROM "ExportFdaRegistration"
      WHERE "entityId" = ANY(${lockedIds})
        AND "status" = 'ACTIVE'
        AND (NULLIF(TRIM("brandName"), '') IS NOT NULL OR NULLIF(TRIM("normalizedBrand"), '') IS NOT NULL)
      GROUP BY "entityId", COALESCE(NULLIF(TRIM("brandName"), ''), "normalizedBrand"), "normalizedBrand"
      ORDER BY "cnt" DESC
    `),
    tx.$queryRaw<BlAggRow[]>(Prisma.sql`
      SELECT
        "importerEntityId" AS "entityId",
        COUNT(*)::int AS "totalBlShipments",
        COALESCE(SUM("valueUsd"), 0) AS "totalBlValueUsd",
        AVG("valueUsd") FILTER (WHERE "valueUsd" > 0 AND "canonicalShipmentId" IS NULL) AS "avgValuedShipmentUsd",
        COALESCE(SUM("weightKg"), 0) AS "totalWeightKg",
        COUNT(*) FILTER (WHERE "shipmentDate" >= (CURRENT_DATE - INTERVAL '24 months'))::int AS "totalBlShipments24m",
        COALESCE(SUM("valueUsd") FILTER (WHERE "shipmentDate" >= (CURRENT_DATE - INTERVAL '24 months')), 0) AS "totalBlValueUsd24m",
        MAX("shipmentDate") AS "lastShipmentDate"
      FROM "ExportCustomsShipment"
      WHERE "importerEntityId" = ANY(${lockedIds})
        AND "consigneeRole" = 'IMPORTER'
        AND "canonicalShipmentId" IS NULL
      GROUP BY "importerEntityId"
    `),
    tx.$queryRaw<BlHsRow[]>(Prisma.sql`
      SELECT
        "importerEntityId" AS "entityId",
        COALESCE(NULLIF("inferredHs6", ''), NULLIF("declaredHs6", '')) AS "hs6",
        COUNT(*)::int AS "cnt"
      FROM "ExportCustomsShipment"
      WHERE "importerEntityId" = ANY(${lockedIds})
        AND "consigneeRole" = 'IMPORTER'
        AND "canonicalShipmentId" IS NULL
        AND COALESCE(NULLIF("inferredHs6", ''), NULLIF("declaredHs6", '')) IS NOT NULL
      GROUP BY "importerEntityId", COALESCE(NULLIF("inferredHs6", ''), NULLIF("declaredHs6", ''))
    `),
    tx.$queryRaw<BlOriginRow[]>(Prisma.sql`
      SELECT DISTINCT
        "importerEntityId" AS "entityId",
        UPPER(TRIM("originCountry")) AS "originCountry"
      FROM "ExportCustomsShipment"
      WHERE "importerEntityId" = ANY(${lockedIds})
        AND "consigneeRole" = 'IMPORTER'
        AND "canonicalShipmentId" IS NULL
        AND "originCountry" IS NOT NULL
        AND TRIM("originCountry") <> ''
    `),
    tx.$queryRaw<BlSupplierRow[]>(Prisma.sql`
      SELECT
        "importerEntityId" AS "entityId",
        MIN(TRIM("exporterName")) AS "exporterName",
        COUNT(*)::int AS "cnt"
      FROM "ExportCustomsShipment"
      WHERE "importerEntityId" = ANY(${lockedIds})
        AND "consigneeRole" = 'IMPORTER'
        AND "canonicalShipmentId" IS NULL
        AND UPPER(TRIM("originCountry")) = 'TH'
        AND "exporterName" IS NOT NULL
        AND TRIM("exporterName") <> ''
      GROUP BY "importerEntityId", COALESCE(NULLIF(TRIM("normalizedExporter"), ''), LOWER(TRIM("exporterName")))
      ORDER BY "cnt" DESC, MIN(TRIM("exporterName")) ASC
    `),
    tx.$queryRaw<BlBrandRow[]>(Prisma.sql`
      SELECT
        "importerEntityId" AS "entityId",
        b.brand AS "brand",
        COUNT(*)::int AS "cnt"
      FROM "ExportCustomsShipment",
           LATERAL unnest("detectedBrands") AS b(brand)
      WHERE "importerEntityId" = ANY(${lockedIds})
        AND "consigneeRole" = 'IMPORTER'
        AND "canonicalShipmentId" IS NULL
        AND TRIM(b.brand) <> ''
      GROUP BY "importerEntityId", b.brand
      ORDER BY "cnt" DESC
    `),
  ]);

  // 4. Index aggregated rows by entityId
  const sourcesByEntity = new Map<string, string[]>();
  for (const s of sourceRows) {
    const arr = sourcesByEntity.get(s.entityId) ?? [];
    arr.push(s.sourceType);
    sourcesByEntity.set(s.entityId, arr);
  }

  const contactsCountByEntity = new Map<string, number>();
  for (const c of contactCounts) {
    contactsCountByEntity.set(c.entityId, c._count._all);
  }

  const fdaAggByEntity = new Map(fdaAggRows.map((r) => [r.entityId, r]));
  const blAggByEntity = new Map(blAggRows.map((r) => [r.entityId, r]));

  const fdaHsByEntity = new Map<string, Record<string, number>>();
  for (const r of fdaHsRows) {
    const hs6 = normalizeHs6Code(r.hs6);
    if (!hs6) continue;
    const map = fdaHsByEntity.get(r.entityId) ?? {};
    map[hs6] = (map[hs6] ?? 0) + Number(r.cnt);
    fdaHsByEntity.set(r.entityId, map);
  }

  const blHsByEntity = new Map<string, Record<string, number>>();
  for (const r of blHsRows) {
    const hs6 = normalizeHs6Code(r.hs6);
    if (!hs6) continue;
    const map = blHsByEntity.get(r.entityId) ?? {};
    map[hs6] = (map[hs6] ?? 0) + Number(r.cnt);
    blHsByEntity.set(r.entityId, map);
  }

  const provenOriginsByEntity = new Map<string, Set<string>>();
  for (const r of [...fdaOriginRows, ...blOriginRows]) {
    if (!r.originCountry) continue;
    const set = provenOriginsByEntity.get(r.entityId) ?? new Set<string>();
    set.add(r.originCountry);
    provenOriginsByEntity.set(r.entityId, set);
  }

  const suppliersByEntity = new Map<string, string[]>();
  for (const r of blSupplierRows) {
    const list = suppliersByEntity.get(r.entityId) ?? [];
    if (list.length < MAX_TOP_THAI_SUPPLIERS && !list.includes(r.exporterName)) {
      list.push(r.exporterName);
      suppliersByEntity.set(r.entityId, list);
    }
  }

  // Deduplicated carried brands (priority: APPROVED ExportCountryBrandEntity -> ACTIVE FDA -> Canonical B/L)
  const brandsByEntity = new Map<string, Map<string, string>>();
  const addBrand = (entityId: string, rawLabel: string | null | undefined, normHint?: string | null) => {
    const trimmed = (rawLabel ?? "").trim();
    if (!trimmed) return;
    const key = (normHint && normHint.trim()) || normalizeBrandKey(trimmed) || trimmed.toLowerCase();
    const map = brandsByEntity.get(entityId) ?? new Map<string, string>();
    if (!map.has(key) && map.size < MAX_CARRIED_BRANDS) {
      map.set(key, trimmed);
      brandsByEntity.set(entityId, map);
    }
  };

  for (const link of approvedBrandLinks) {
    addBrand(link.entityId, link.displayBrand ?? link.normalizedBrand, link.normalizedBrand);
  }
  for (const r of fdaBrandRows) {
    addBrand(r.entityId, r.brandLabel, r.normalizedBrand);
  }
  for (const r of blBrandRows) {
    addBrand(r.entityId, r.brand, normalizeBrandKey(r.brand));
  }

  // 5. Persist updated rollups for every locked entity inside the same transaction
  const results: RecomputedEntityRollup[] = [];

  for (const entity of entities) {
    const fdaAgg = fdaAggByEntity.get(entity.id);
    const blAgg = blAggByEntity.get(entity.id);
    const fdaHsCounts = fdaHsByEntity.get(entity.id) ?? {};
    const blHsCounts = blHsByEntity.get(entity.id) ?? {};
    const primaryHs6 = pickPrimaryHs6(fdaHsCounts, blHsCounts);
    const provenOrigins = sortProvenOrigins(provenOriginsByEntity.get(entity.id) ?? new Set());
    const carriedBrands = Array.from((brandsByEntity.get(entity.id) ?? new Map()).values());
    const topThaiSuppliers = suppliersByEntity.get(entity.id) ?? [];

    const totalActiveFdaSkus = Number(fdaAgg?.totalActiveFdaSkus ?? 0);
    const totalBlShipments24m = Number(blAgg?.totalBlShipments24m ?? 0);
    const totalBlValueUsd24m = toNumeric(blAgg?.totalBlValueUsd24m);
    const totalBlShipments = Number(blAgg?.totalBlShipments ?? 0);
    const totalBlValueUsd = toNumeric(blAgg?.totalBlValueUsd);
    const avgValuedShipmentUsd = toNullableNumeric(blAgg?.avgValuedShipmentUsd);
    const totalWeightKg = toNumeric(blAgg?.totalWeightKg);
    const lastFdaDate = fdaAgg?.lastFdaDate ?? null;
    const lastShipmentDate = blAgg?.lastShipmentDate ?? null;

    const baseFitScore = computeBaseFitScore({
      status: entity.status,
      canonicalName: entity.canonicalName,
      verificationStatus: entity.verificationStatus,
      importExperience: entity.importExperience,
      entityRole: entity.entityRole,
      factoryFit: entity.factoryFit,
      obmFit: entity.obmFit,
      website: entity.website,
      rootDomain: entity.rootDomain,
      phone: entity.phone,
      generalEmail: entity.generalEmail,
      sourceTypes: sourcesByEntity.get(entity.id) ?? [],
      contactsCount: contactsCountByEntity.get(entity.id) ?? 0,
      totalActiveFdaSkus,
      totalBlShipments24m,
      totalBlValueUsd24m,
      totalBlShipments,
      provenOrigins,
      carriedBrands,
    });

    await tx.exportEntity.update({
      where: { id: entity.id },
      data: {
        primaryHs6,
        fdaHsCountsJson: fdaHsCounts as Prisma.InputJsonValue,
        blHsCountsJson: blHsCounts as Prisma.InputJsonValue,
        carriedBrandsJson: carriedBrands as Prisma.InputJsonValue,
        provenOriginsJson: provenOrigins as Prisma.InputJsonValue,
        topThaiSuppliersJson: topThaiSuppliers as Prisma.InputJsonValue,
        totalActiveFdaSkus,
        totalBlShipments24m,
        totalBlValueUsd24m: new Prisma.Decimal(totalBlValueUsd24m.toFixed(2)),
        totalBlShipments,
        totalBlValueUsd: new Prisma.Decimal(totalBlValueUsd.toFixed(2)),
        avgValuedShipmentUsd:
          avgValuedShipmentUsd !== null
            ? new Prisma.Decimal(avgValuedShipmentUsd.toFixed(2))
            : null,
        totalWeightKg: new Prisma.Decimal(totalWeightKg.toFixed(4)),
        lastFdaDate,
        lastShipmentDate,
        baseFitScore,
        rollupsDirtyAt: null,
        rollupsComputedAt: computedAt,
      },
    });

    results.push({
      entityId: entity.id,
      primaryHs6,
      fdaHsCounts,
      blHsCounts,
      carriedBrands,
      provenOrigins,
      topThaiSuppliers,
      totalActiveFdaSkus,
      totalBlShipments24m,
      totalBlValueUsd24m,
      totalBlShipments,
      totalBlValueUsd,
      avgValuedShipmentUsd,
      totalWeightKg,
      lastFdaDate,
      lastShipmentDate,
      baseFitScore,
      rollupsComputedAt: computedAt,
    });
  }

  return results;
}

/**
 * Deduplicates and sorts `entityIds`, opens a Prisma `$transaction`, acquires ordered
 * `FOR UPDATE` row locks, and recomputes all system-owned rollup columns atomically.
 */
export async function recomputeExportEntityRollups(
  prisma: PrismaClient,
  entityIds: string[],
  options?: { now?: Date; timeoutMs?: number }
): Promise<RecomputedEntityRollup[]> {
  const uniqueIds = Array.from(
    new Set(entityIds.map((id) => id.trim()).filter(Boolean))
  );
  if (uniqueIds.length === 0) return [];

  return prisma.$transaction(
    (tx) => recomputeExportEntityRollupsInTx(tx, uniqueIds, { now: options?.now }),
    { timeout: options?.timeoutMs ?? 30_000 }
  );
}
