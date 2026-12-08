/**
 * Free Foreign Government FDA & Corporate Registry Sync Engine (Schema v2.1 — Phase 1 & Phase 2).
 *
 * Syncs authoritative T2 (MY_NPRA, SG_HSA) and T4 (SG_ACRA, optional UK_CH) open datasets
 * directly into `ExportEntity`, `ExportEntityAlias`, `ExportEntitySource`,
 * `ExportFdaRegistration`, `ExportCountryBrandEntity`, and `ExportApiUsageLog`.
 *
 * Compatible with BOTH Next.js server routes AND standalone Node/tsx CLI scripts
 * (`scripts/export-agent-job.ts sync-gov`). Zero Next.js server-only guard.
 */

import { createHash, randomUUID } from "node:crypto";
import { parse as parseCsvSync } from "csv-parse/sync";
import { Prisma, type PrismaClient } from "@prisma/client";
import { API_CACHE_TTL_MS, withApiFetchCache } from "./api-cache-lease";
import {
  classifyCosmeticHs6,
  extractThaiBrandsFromText,
  normalizeBrandKey,
} from "./brand-normalizer";
import { parseIsoDateStrict } from "./date-parser";
import {
  isNonTargetMncOrNoise,
  normalizeEntityName,
  shouldPreserveExistingAddressOverCoarser,
} from "./entity-normalizer";
import { resolveOrCreateEntity } from "./entity-resolver";
import { recomputeExportEntityRollups } from "./rollup-recomputer";
import { mergeEntityFields, type FieldProvenanceMap } from "./survivorship-merger";

export const MY_NPRA_CSV_URL =
  "https://storage.data.gov.my/healthcare/cosmetic_notifications.csv";
export const SG_HSA_RESOURCE_ID = "d_1ef20e7df81a229f4b4085beefeac2f9";
export const SG_ACRA_RESOURCE_ID = "d_3f960c10fed6145404ca7b821f263b87";

const FDA_BATCH_SIZE = 500;
const ROLLUP_BATCH_SIZE = 50;
const RESOLVE_CONCURRENCY = 6;
const EXPIRY_SWEEP_MIN_ROWS = 100;

async function runWithConcurrency<T>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<void>
): Promise<void> {
  if (items.length === 0) return;
  let index = 0;
  const workerCount = Math.min(Math.max(1, concurrency), items.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (index < items.length) {
        const current = index++;
        await worker(items[current]);
      }
    })
  );
}

function sha256Hex(input: string): string {
  return createHash("sha256").update(input).digest("hex");
}

function generateCuidLike(prefix: string): string {
  return `${prefix}_${randomUUID().replace(/-/g, "")}`;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchWithRetry(
  url: string,
  init: RequestInit = {},
  maxRetries: number = 4
): Promise<Response> {
  let lastError: unknown = null;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const res = await fetch(url, {
        ...init,
        cache: "no-store",
        signal: init.signal ?? AbortSignal.timeout(45_000),
      });
      if (res.status === 429 || res.status === 409 || res.status === 503 || res.status === 502) {
        if (attempt < maxRetries) {
          const retryAfter = Number(res.headers.get("retry-after") || "0");
          const backoffMs =
            Number.isFinite(retryAfter) && retryAfter > 0
              ? Math.min(15_000, retryAfter * 1000)
              : Math.min(10_000, 1200 * Math.pow(2, attempt));
          await sleep(backoffMs);
          continue;
        }
      }
      return res;
    } catch (err) {
      lastError = err;
      if (attempt < maxRetries) {
        await sleep(Math.min(8_000, 1000 * Math.pow(2, attempt)));
        continue;
      }
    }
  }
  throw lastError instanceof Error ? lastError : new Error(`Fetch failed for ${url}`);
}

interface FdaUpsertRow {
  entityId: string;
  countryCode: string;
  registrySource: string;
  recordKey: string;
  registrationNo: string | null;
  brandName: string | null;
  normalizedBrand: string | null;
  productName: string;
  hsCode6: string | null;
  originCountry: string | null;
  originSource: "OFFICIAL" | "BRAND_INFERRED";
  manufacturerName: string | null;
  notifiedDate: Date | null;
  expiryDate: Date | null;
  lastSeenInSyncAt: Date;
}

/**
 * Batched multi-row PostgreSQL upsert into `ExportFdaRegistration` (500 rows/chunk).
 * Deduplicates by `recordKey` within each batch so Postgres ON CONFLICT never collides on duplicates.
 */
async function batchUpsertFdaRegistrations(
  prisma: PrismaClient,
  rows: FdaUpsertRow[]
): Promise<{ upserted: number }> {
  if (rows.length === 0) return { upserted: 0 };

  // Global dedupe by (countryCode, registrySource, recordKey) keeping latest notifiedDate
  const deduped = new Map<string, FdaUpsertRow>();
  for (const r of rows) {
    const k = `${r.countryCode}|${r.registrySource}|${r.recordKey}`;
    const prev = deduped.get(k);
    if (!prev) {
      deduped.set(k, r);
    } else if (
      r.notifiedDate &&
      (!prev.notifiedDate || r.notifiedDate.getTime() > prev.notifiedDate.getTime())
    ) {
      deduped.set(k, r);
    }
  }

  const all = Array.from(deduped.values());
  let upserted = 0;

  for (let i = 0; i < all.length; i += FDA_BATCH_SIZE) {
    const chunk = all.slice(i, i + FDA_BATCH_SIZE);
    const valuesSql = Prisma.join(
      chunk.map(
        (r) => Prisma.sql`(
          ${generateCuidLike("fda")},
          ${r.entityId},
          ${r.countryCode},
          ${r.registrySource},
          ${r.recordKey},
          ${r.registrationNo},
          ${r.brandName},
          ${r.normalizedBrand},
          ${r.productName},
          ${r.hsCode6},
          ${r.originCountry},
          ${r.originSource},
          ${r.manufacturerName},
          'ACTIVE',
          ${r.notifiedDate}::date,
          ${r.expiryDate}::date,
          ${r.lastSeenInSyncAt},
          NOW()
        )`
      )
    );

    await prisma.$executeRaw(Prisma.sql`
      INSERT INTO "ExportFdaRegistration" (
        "id",
        "entityId",
        "countryCode",
        "registrySource",
        "recordKey",
        "registrationNo",
        "brandName",
        "normalizedBrand",
        "productName",
        "hsCode6",
        "originCountry",
        "originSource",
        "manufacturerName",
        "status",
        "notifiedDate",
        "expiryDate",
        "lastSeenInSyncAt",
        "fetchedAt"
      )
      VALUES ${valuesSql}
      ON CONFLICT ("countryCode", "registrySource", "recordKey")
      DO UPDATE SET
        "entityId" = EXCLUDED."entityId",
        "registrationNo" = COALESCE(EXCLUDED."registrationNo", "ExportFdaRegistration"."registrationNo"),
        "brandName" = COALESCE(EXCLUDED."brandName", "ExportFdaRegistration"."brandName"),
        "normalizedBrand" = COALESCE(EXCLUDED."normalizedBrand", "ExportFdaRegistration"."normalizedBrand"),
        "productName" = EXCLUDED."productName",
        "hsCode6" = COALESCE(EXCLUDED."hsCode6", "ExportFdaRegistration"."hsCode6"),
        "originCountry" = COALESCE(EXCLUDED."originCountry", "ExportFdaRegistration"."originCountry"),
        "originSource" = EXCLUDED."originSource",
        "manufacturerName" = COALESCE(EXCLUDED."manufacturerName", "ExportFdaRegistration"."manufacturerName"),
        "status" = 'ACTIVE',
        "notifiedDate" = COALESCE(EXCLUDED."notifiedDate", "ExportFdaRegistration"."notifiedDate"),
        "expiryDate" = COALESCE(EXCLUDED."expiryDate", "ExportFdaRegistration"."expiryDate"),
        "lastSeenInSyncAt" = EXCLUDED."lastSeenInSyncAt",
        "fetchedAt" = NOW()
    `);

    upserted += chunk.length;
  }

  return { upserted };
}

/**
 * Rebuilds active and expired `ExportCountryBrandEntity` rows for a given `(countryCode, registrySource)`
 * strictly from authoritative `ExportFdaRegistration` rows.
 */
async function syncFdaBrandLinks(
  prisma: PrismaClient,
  args: {
    countryCode: string;
    registrySource: string;
    activeEvidenceType: "FDA_BRAND_ACTIVE" | "FDA_SKU_EXACT";
    confidenceScore: number;
  }
): Promise<{ brandLinksUpserted: number; brandLinksExpired: number }> {
  const activeAgg = await prisma.$queryRaw<
    Array<{
      entityId: string;
      normalizedBrand: string;
      displayBrand: string | null;
      skuCount: number;
      latestDate: Date | null;
    }>
  >(Prisma.sql`
    SELECT
      "entityId",
      "normalizedBrand",
      MIN(NULLIF(TRIM("brandName"), '')) AS "displayBrand",
      COUNT(*)::int AS "skuCount",
      MAX("notifiedDate") AS "latestDate"
    FROM "ExportFdaRegistration"
    WHERE "countryCode" = ${args.countryCode}
      AND "registrySource" = ${args.registrySource}
      AND "status" = 'ACTIVE'
      AND "normalizedBrand" IS NOT NULL
      AND TRIM("normalizedBrand") <> ''
    GROUP BY "entityId", "normalizedBrand"
  `);

  const activePairs = new Set<string>();
  let brandLinksUpserted = 0;

  // Batch upsert active ExportCountryBrandEntity links (500/chunk)
  for (let i = 0; i < activeAgg.length; i += FDA_BATCH_SIZE) {
    const chunk = activeAgg.slice(i, i + FDA_BATCH_SIZE);
    for (const row of chunk) {
      activePairs.add(`${row.entityId}|${row.normalizedBrand}`);
    }

    const valuesSql = Prisma.join(
      chunk.map(
        (row) => Prisma.sql`(
          ${generateCuidLike("cbe")},
          ${args.countryCode},
          ${row.normalizedBrand},
          ${row.displayBrand ?? row.normalizedBrand},
          ${row.entityId},
          ${args.activeEvidenceType},
          ${args.confidenceScore},
          'APPROVED',
          ${Number(row.skuCount)},
          ${row.latestDate}::date,
          true,
          ${args.registrySource},
          NOW()
        )`
      )
    );

    await prisma.$executeRaw(Prisma.sql`
      INSERT INTO "ExportCountryBrandEntity" (
        "id",
        "countryCode",
        "normalizedBrand",
        "displayBrand",
        "entityId",
        "evidenceType",
        "confidenceScore",
        "reviewStatus",
        "activeSkuOrShipmentCount",
        "latestEvidenceDate",
        "isActive",
        "evidenceRefId",
        "updatedAt"
      )
      VALUES ${valuesSql}
      ON CONFLICT ("countryCode", "normalizedBrand", "entityId", "evidenceType")
      DO UPDATE SET
        "displayBrand" = COALESCE(EXCLUDED."displayBrand", "ExportCountryBrandEntity"."displayBrand"),
        "confidenceScore" = EXCLUDED."confidenceScore",
        "reviewStatus" = 'APPROVED',
        "activeSkuOrShipmentCount" = EXCLUDED."activeSkuOrShipmentCount",
        "latestEvidenceDate" = EXCLUDED."latestEvidenceDate",
        "isActive" = true,
        "evidenceRefId" = EXCLUDED."evidenceRefId",
        "updatedAt" = NOW()
    `);

    brandLinksUpserted += chunk.length;
  }

  // Downgrade previously active links for this registrySource whose SKUs are now all EXPIRED
  const existingActiveLinks = await prisma.exportCountryBrandEntity.findMany({
    where: {
      countryCode: args.countryCode,
      evidenceType: args.activeEvidenceType,
      evidenceRefId: args.registrySource,
      isActive: true,
    },
    select: {
      id: true,
      entityId: true,
      normalizedBrand: true,
      displayBrand: true,
      latestEvidenceDate: true,
    },
  });

  let brandLinksExpired = 0;
  for (const link of existingActiveLinks) {
    if (activePairs.has(`${link.entityId}|${link.normalizedBrand}`)) continue;

    await prisma.exportCountryBrandEntity.update({
      where: { id: link.id },
      data: { isActive: false, activeSkuOrShipmentCount: 0 },
    });

    await prisma.exportCountryBrandEntity.upsert({
      where: {
        countryCode_normalizedBrand_entityId_evidenceType: {
          countryCode: args.countryCode,
          normalizedBrand: link.normalizedBrand,
          entityId: link.entityId,
          evidenceType: "FDA_EXPIRED",
        },
      },
      create: {
        countryCode: args.countryCode,
        normalizedBrand: link.normalizedBrand,
        displayBrand: link.displayBrand,
        entityId: link.entityId,
        evidenceType: "FDA_EXPIRED",
        confidenceScore: 35,
        reviewStatus: "APPROVED",
        activeSkuOrShipmentCount: 0,
        latestEvidenceDate: link.latestEvidenceDate,
        isActive: false,
        evidenceRefId: args.registrySource,
      },
      update: {
        confidenceScore: 35,
        isActive: false,
        activeSkuOrShipmentCount: 0,
        latestEvidenceDate: link.latestEvidenceDate,
      },
    });
    brandLinksExpired += 1;
  }

  return { brandLinksUpserted, brandLinksExpired };
}

async function recomputeRollupsInBatches(
  prisma: PrismaClient,
  entityIds: string[]
): Promise<number> {
  const unique = Array.from(new Set(entityIds.filter(Boolean)));
  let processed = 0;
  for (let i = 0; i < unique.length; i += ROLLUP_BATCH_SIZE) {
    const chunk = unique.slice(i, i + ROLLUP_BATCH_SIZE);
    await recomputeExportEntityRollups(prisma, chunk);
    processed += chunk.length;
  }
  return processed;
}

// ============================================================================
// 1. Malaysia NPRA Daily Open Data Sync (`syncMyNpraV2`)
// ============================================================================

export interface FdaSyncResult {
  provider: "MY_NPRA" | "SG_HSA";
  rawRecordsScanned: number;
  matchedRecords: number;
  newEntities: number;
  updatedEntities: number;
  upsertedFdaSkus: number;
  expiredFdaSkus: number;
  brandLinksUpserted: number;
  brandLinksExpired: number;
  rollupsRecomputed: number;
  latencyMs: number;
}

/**
 * Syncs Malaysia NPRA official daily CSV (`storage.data.gov.my`) into Schema v2.1:
 * - RFC 4180 CSV parsing via `csv-parse/sync` (safe on quoted commas & `,,` empty fields)
 * - Word-boundary Thai brand detection strictly on `product` column (NEVER company name)
 * - Batched 500-row upserts + expiry sweep + `ExportCountryBrandEntity` + batched rollups
 */
export async function syncMyNpraV2(prisma: PrismaClient): Promise<FdaSyncResult> {
  const startedAt = Date.now();
  const syncStartedAt = new Date();

  const res = await fetchWithRetry(MY_NPRA_CSV_URL, {
    headers: { Accept: "text/csv,text/plain,*/*" },
  });
  if (!res.ok) {
    await prisma.exportApiUsageLog.create({
      data: {
        provider: "MY_NPRA",
        endpointKey: "cosmetic_notifications_csv",
        requestHash: sha256Hex(MY_NPRA_CSV_URL),
        status: res.status >= 500 ? "TRANSIENT_ERROR" : "PERMANENT_ERROR",
        httpStatus: res.status,
        recordsReturned: 0,
        creditsCharged: 0,
        estimatedCostUsd: 0,
        latencyMs: Date.now() - startedAt,
        errorCode: `HTTP_${res.status}`,
      },
    });
    throw new Error(`MY_NPRA CSV fetch failed with HTTP ${res.status}`);
  }

  const csvText = await res.text();
  const parsedRecords = parseCsvSync(csvText, {
    columns: true,
    skip_empty_lines: true,
    relax_column_count: true,
    relax_quotes: true,
    bom: true,
  }) as Array<Record<string, string | undefined>>;

  interface NpraMatchedRow {
    regNo: string | null;
    recordKey: string;
    productName: string;
    companyName: string;
    normCompany: string;
    brandName: string;
    normalizedBrand: string;
    hsCode6: string;
    notifiedDate: Date | null;
  }

  const matchedRows: NpraMatchedRow[] = [];
  const companyMap = new Map<
    string,
    { canonicalName: string; skuCount: number; brands: Set<string>; latestDate: Date | null }
  >();

  for (const row of parsedRecords) {
    const product = (row.product ?? row.PRODUCT ?? "").trim();
    const company = (row.company ?? row.COMPANY ?? "").trim();
    const regNo = (row.notif_no ?? row.NOTIF_NO ?? "").trim() || null;
    const dateRaw = (row.date_notif ?? row.DATE_NOTIF ?? "").trim();

    if (!product || !company) continue;

    // Strictly detect Thai cosmetic brands ONLY on the product column (never company name!)
    const thaiBrands = extractThaiBrandsFromText(product);
    if (thaiBrands.length === 0) continue;

    if (isNonTargetMncOrNoise(company)) continue;
    const normCompany = normalizeEntityName(company);
    if (!normCompany) continue;

    const primaryBrand = thaiBrands[0];
    const normalizedBrand = normalizeBrandKey(primaryBrand) ?? primaryBrand;
    const hsCode6 = classifyCosmeticHs6(product);
    const notifiedDate = parseIsoDateStrict(dateRaw, { provider: "MY_NPRA", hint: "NPRA" });
    const recordKey = regNo
      ? `reg:${regNo.toUpperCase()}`
      : `npra:${sha256Hex(`${normCompany}|${normalizedBrand}|${product.toLowerCase()}`)}`;

    matchedRows.push({
      regNo,
      recordKey,
      productName: product.slice(0, 500),
      companyName: company,
      normCompany,
      brandName: primaryBrand,
      normalizedBrand,
      hsCode6,
      notifiedDate,
    });

    const existing = companyMap.get(normCompany);
    if (!existing) {
      companyMap.set(normCompany, {
        canonicalName: company,
        skuCount: 1,
        brands: new Set([primaryBrand]),
        latestDate: notifiedDate,
      });
    } else {
      existing.skuCount += 1;
      existing.brands.add(primaryBrand);
      if (notifiedDate && (!existing.latestDate || notifiedDate > existing.latestDate)) {
        existing.latestDate = notifiedDate;
      }
    }
  }

  // 1. Resolve unique MY importer entities (T2_GOV_FDA, bounded concurrency for fast Neon sync)
  const entityIdByNorm = new Map<string, string>();
  let newEntities = 0;
  let updatedEntities = 0;

  await runWithConcurrency(
    Array.from(companyMap.entries()),
    RESOLVE_CONCURRENCY,
    async ([normCompany, info]) => {
      const resolved = await resolveOrCreateEntity(prisma, {
        countryCode: "MY",
        canonicalName: info.canonicalName,
        sourceTier: "T2_GOV_FDA",
        sourceLabel: "MY_NPRA",
        fetchedAt: syncStartedAt,
        entityRole: "IMPORTER_DISTRIBUTOR",
        importExperience: "PROVEN_FDA",
        verificationStatus: "VERIFIED_GOV",
        factoryFit: "HIGH",
        obmFit: true,
        enforceCountryConsistency: false,
        source: {
          sourceType: "MY_NPRA",
          sourceRecordKey: `my_npra:${normCompany}`,
          rawEntityName: info.canonicalName,
          sourceUrl: MY_NPRA_CSV_URL,
          confidenceScore: 95,
          sourceSnapshotJson: {
            skuCount: info.skuCount,
            brands: Array.from(info.brands).slice(0, 20),
            latestNotifiedDate: info.latestDate?.toISOString().slice(0, 10) ?? null,
          },
        },
      });
      entityIdByNorm.set(normCompany, resolved.entityId);
      if (resolved.action === "CREATED" || resolved.action === "CREATED_CONFLICT_SEPARATE") {
        newEntities += 1;
      } else if (resolved.action === "UPDATED") {
        updatedEntities += 1;
      }
    }
  );

  // 2. Batched upsert into ExportFdaRegistration (500 rows/chunk)
  const fdaRows: FdaUpsertRow[] = [];
  for (const m of matchedRows) {
    const entityId = entityIdByNorm.get(m.normCompany);
    if (!entityId) continue;
    fdaRows.push({
      entityId,
      countryCode: "MY",
      registrySource: "MY_NPRA",
      recordKey: m.recordKey,
      registrationNo: m.regNo,
      brandName: m.brandName,
      normalizedBrand: m.normalizedBrand,
      productName: m.productName,
      hsCode6: m.hsCode6,
      originCountry: "TH",
      originSource: "BRAND_INFERRED",
      manufacturerName: null,
      notifiedDate: m.notifiedDate,
      expiryDate: null,
      lastSeenInSyncAt: syncStartedAt,
    });
  }

  const { upserted: upsertedFdaSkus } = await batchUpsertFdaRegistrations(prisma, fdaRows);

  // 3. Expiry Sweep (guarded by matchedRows >= 100 so partial downloads never expire valid rows)
  let expiredFdaSkus = 0;
  const affectedEntityIds = new Set<string>(entityIdByNorm.values());

  if (matchedRows.length >= EXPIRY_SWEEP_MIN_ROWS) {
    const staleRows = await prisma.exportFdaRegistration.findMany({
      where: {
        countryCode: "MY",
        registrySource: "MY_NPRA",
        status: "ACTIVE",
        lastSeenInSyncAt: { lt: syncStartedAt },
      },
      select: { id: true, entityId: true },
    });

    if (staleRows.length > 0) {
      const staleIds = staleRows.map((r) => r.id);
      const swept = await prisma.exportFdaRegistration.updateMany({
        where: { id: { in: staleIds } },
        data: { status: "EXPIRED" },
      });
      expiredFdaSkus = swept.count;
      for (const r of staleRows) affectedEntityIds.add(r.entityId);
    }
  }

  // 4. Sync ExportCountryBrandEntity & recompute rollups in batches of 50
  const { brandLinksUpserted, brandLinksExpired } = await syncFdaBrandLinks(prisma, {
    countryCode: "MY",
    registrySource: "MY_NPRA",
    activeEvidenceType: "FDA_BRAND_ACTIVE",
    confidenceScore: 92,
  });

  const rollupsRecomputed = await recomputeRollupsInBatches(
    prisma,
    Array.from(affectedEntityIds)
  );

  const latencyMs = Date.now() - startedAt;

  // 5. Append-only ExportApiUsageLog ($0 Gov Open Data)
  await prisma.exportApiUsageLog.create({
    data: {
      provider: "MY_NPRA",
      endpointKey: "cosmetic_notifications_csv",
      requestHash: sha256Hex(MY_NPRA_CSV_URL),
      status: "SUCCESS",
      httpStatus: 200,
      recordsReturned: matchedRows.length,
      creditsCharged: 0,
      estimatedCostUsd: 0,
      latencyMs,
    },
  });

  return {
    provider: "MY_NPRA",
    rawRecordsScanned: parsedRecords.length,
    matchedRecords: matchedRows.length,
    newEntities,
    updatedEntities,
    upsertedFdaSkus,
    expiredFdaSkus,
    brandLinksUpserted,
    brandLinksExpired,
    rollupsRecomputed,
    latencyMs,
  };
}

// ============================================================================
// 2. Singapore HSA Full Paginated Open Data Sync (`syncSgHsaV2`)
// ============================================================================

/**
 * Syncs ALL paginated Singapore HSA Made-in-Thailand cosmetic notifications (~4,064 SKUs)
 * from `data.gov.sg` into Schema v2.1:
 * - Zero page cap / zero `.slice(0, 60)` cap
 * - Deterministic `recordKey = "hsa:" + sha256(normCompany|normBrand|normProduct)` & `registrationNo = null`
 * - `originCountry = "TH"`, `originSource = "OFFICIAL"`, Expiry Sweep, Brand Links & batched rollups
 */
export async function syncSgHsaV2(prisma: PrismaClient): Promise<FdaSyncResult> {
  const startedAt = Date.now();
  const syncStartedAt = new Date();
  const pageSize = 500;
  const filtersParam = encodeURIComponent(JSON.stringify({ CountryofManufacture: "THAILAND" }));

  const allRecords: Array<Record<string, string | null | undefined>> = [];
  let offset = 0;
  let expectedTotal: number | null = null;
  let completedCleanly = false;

  while (true) {
    const url = `https://data.gov.sg/api/action/datastore_search?resource_id=${SG_HSA_RESOURCE_ID}&filters=${filtersParam}&limit=${pageSize}&offset=${offset}`;
    const res = await fetchWithRetry(url, {
      headers: { Accept: "application/json" },
    });

    if (!res.ok) {
      await prisma.exportApiUsageLog.create({
        data: {
          provider: "SG_HSA",
          endpointKey: "datastore_search_thailand",
          requestHash: sha256Hex(`${SG_HSA_RESOURCE_ID}:THAILAND`),
          status: res.status >= 500 || res.status === 429 ? "TRANSIENT_ERROR" : "PERMANENT_ERROR",
          httpStatus: res.status,
          recordsReturned: allRecords.length,
          creditsCharged: 0,
          estimatedCostUsd: 0,
          latencyMs: Date.now() - startedAt,
          errorCode: `HTTP_${res.status}`,
        },
      });
      throw new Error(`SG_HSA API failed at offset=${offset} with HTTP ${res.status}`);
    }

    const json = (await res.json()) as {
      result?: {
        total?: number;
        records?: Array<Record<string, string | null | undefined>>;
      };
    };

    if (typeof json.result?.total === "number" && expectedTotal === null) {
      expectedTotal = json.result.total;
    }

    const batch = json.result?.records ?? [];
    if (batch.length === 0) {
      completedCleanly = true;
      break;
    }

    allRecords.push(...batch);
    offset += batch.length;

    if (batch.length < pageSize || (expectedTotal !== null && offset >= expectedTotal)) {
      completedCleanly = true;
      break;
    }

    // Polite throttle for data.gov.sg open API
    await sleep(350);
  }

  interface HsaMatchedRow {
    recordKey: string;
    productName: string;
    companyName: string;
    normCompany: string;
    brandName: string | null;
    normalizedBrand: string | null;
    hsCode6: string;
    notifiedDate: Date | null;
  }

  const matchedRows: HsaMatchedRow[] = [];
  const companyMap = new Map<
    string,
    { canonicalName: string; skuCount: number; brands: Set<string>; latestDate: Date | null }
  >();

  for (const r of allRecords) {
    const company = String(r.Company ?? "").trim();
    const rawBrand = String(r.Brandname ?? "").trim() || null;
    const product = String(r.Product ?? "").trim();
    const effectiveRaw = String(r.Effective ?? "").trim();

    if (!company || !product) continue;
    if (isNonTargetMncOrNoise(company)) continue;

    const normCompany = normalizeEntityName(company);
    if (!normCompany) continue;

    const combinedForBrand = `${rawBrand ?? ""} ${product}`.trim();
    const detectedThai = extractThaiBrandsFromText(combinedForBrand)[0] ?? null;
    const normalizedBrand = detectedThai ?? normalizeBrandKey(rawBrand);
    const normProduct = product.toLowerCase().replace(/\s+/g, " ").trim();
    const recordKey = `hsa:${sha256Hex(`${normCompany}|${normalizedBrand ?? ""}|${normProduct}`)}`;
    const hsCode6 = classifyCosmeticHs6(combinedForBrand);
    const notifiedDate = parseIsoDateStrict(effectiveRaw, { provider: "SG_HSA", hint: "HSA" });

    matchedRows.push({
      recordKey,
      productName: product.slice(0, 500),
      companyName: company,
      normCompany,
      brandName: rawBrand,
      normalizedBrand,
      hsCode6,
      notifiedDate,
    });

    const existing = companyMap.get(normCompany);
    const brandDisplay = rawBrand ?? detectedThai;
    if (!existing) {
      companyMap.set(normCompany, {
        canonicalName: company,
        skuCount: 1,
        brands: new Set(brandDisplay ? [brandDisplay] : []),
        latestDate: notifiedDate,
      });
    } else {
      existing.skuCount += 1;
      if (brandDisplay) existing.brands.add(brandDisplay);
      if (notifiedDate && (!existing.latestDate || notifiedDate > existing.latestDate)) {
        existing.latestDate = notifiedDate;
      }
    }
  }

  // 1. Resolve unique SG importer entities (T2_GOV_FDA, bounded concurrency for fast Neon sync)
  const entityIdByNorm = new Map<string, string>();
  let newEntities = 0;
  let updatedEntities = 0;

  await runWithConcurrency(
    Array.from(companyMap.entries()),
    RESOLVE_CONCURRENCY,
    async ([normCompany, info]) => {
      const resolved = await resolveOrCreateEntity(prisma, {
        countryCode: "SG",
        canonicalName: info.canonicalName,
        sourceTier: "T2_GOV_FDA",
        sourceLabel: "SG_HSA",
        fetchedAt: syncStartedAt,
        entityRole: "IMPORTER_DISTRIBUTOR",
        importExperience: "PROVEN_FDA",
        verificationStatus: "VERIFIED_GOV",
        factoryFit: "HIGH",
        obmFit: true,
        enforceCountryConsistency: false,
        source: {
          sourceType: "SG_HSA",
          sourceRecordKey: `sg_hsa:${normCompany}`,
          rawEntityName: info.canonicalName,
          sourceUrl: `https://data.gov.sg/datasets/${SG_HSA_RESOURCE_ID}/view`,
          confidenceScore: 95,
          sourceSnapshotJson: {
            skuCount: info.skuCount,
            brands: Array.from(info.brands).slice(0, 20),
            latestEffectiveDate: info.latestDate?.toISOString().slice(0, 10) ?? null,
          },
        },
      });
      entityIdByNorm.set(normCompany, resolved.entityId);
      if (resolved.action === "CREATED" || resolved.action === "CREATED_CONFLICT_SEPARATE") {
        newEntities += 1;
      } else if (resolved.action === "UPDATED") {
        updatedEntities += 1;
      }
    }
  );

  // 2. Batched upsert into ExportFdaRegistration (registrationNo strictly null for SG_HSA!)
  const fdaRows: FdaUpsertRow[] = [];
  for (const m of matchedRows) {
    const entityId = entityIdByNorm.get(m.normCompany);
    if (!entityId) continue;
    fdaRows.push({
      entityId,
      countryCode: "SG",
      registrySource: "SG_HSA",
      recordKey: m.recordKey,
      registrationNo: null,
      brandName: m.brandName,
      normalizedBrand: m.normalizedBrand,
      productName: m.productName,
      hsCode6: m.hsCode6,
      originCountry: "TH",
      originSource: "OFFICIAL",
      manufacturerName: null,
      notifiedDate: m.notifiedDate,
      expiryDate: null,
      lastSeenInSyncAt: syncStartedAt,
    });
  }

  const { upserted: upsertedFdaSkus } = await batchUpsertFdaRegistrations(prisma, fdaRows);

  // 3. Expiry Sweep (only if full pagination succeeded cleanly with >= 100 fetched records)
  let expiredFdaSkus = 0;
  const affectedEntityIds = new Set<string>(entityIdByNorm.values());

  if (completedCleanly && allRecords.length >= EXPIRY_SWEEP_MIN_ROWS) {
    const staleRows = await prisma.exportFdaRegistration.findMany({
      where: {
        countryCode: "SG",
        registrySource: "SG_HSA",
        status: "ACTIVE",
        lastSeenInSyncAt: { lt: syncStartedAt },
      },
      select: { id: true, entityId: true },
    });

    if (staleRows.length > 0) {
      const swept = await prisma.exportFdaRegistration.updateMany({
        where: { id: { in: staleRows.map((r) => r.id) } },
        data: { status: "EXPIRED" },
      });
      expiredFdaSkus = swept.count;
      for (const r of staleRows) affectedEntityIds.add(r.entityId);
    }
  }

  // 4. Sync ExportCountryBrandEntity & recompute rollups in batches of 50
  const { brandLinksUpserted, brandLinksExpired } = await syncFdaBrandLinks(prisma, {
    countryCode: "SG",
    registrySource: "SG_HSA",
    activeEvidenceType: "FDA_SKU_EXACT",
    confidenceScore: 95,
  });

  const rollupsRecomputed = await recomputeRollupsInBatches(
    prisma,
    Array.from(affectedEntityIds)
  );

  const latencyMs = Date.now() - startedAt;

  await prisma.exportApiUsageLog.create({
    data: {
      provider: "SG_HSA",
      endpointKey: "datastore_search_thailand",
      requestHash: sha256Hex(`${SG_HSA_RESOURCE_ID}:THAILAND`),
      status: "SUCCESS",
      httpStatus: 200,
      recordsReturned: allRecords.length,
      creditsCharged: 0,
      estimatedCostUsd: 0,
      latencyMs,
    },
  });

  return {
    provider: "SG_HSA",
    rawRecordsScanned: allRecords.length,
    matchedRecords: matchedRows.length,
    newEntities,
    updatedEntities,
    upsertedFdaSkus,
    expiredFdaSkus,
    brandLinksUpserted,
    brandLinksExpired,
    rollupsRecomputed,
    latencyMs,
  };
}

// ============================================================================
// 3. Singapore ACRA Corporate Registry Enrichment (`syncSgAcraV2`)
// ============================================================================

export interface SgAcraSyncResult {
  provider: "SG_ACRA";
  candidatesChecked: number;
  acraEnriched: number;
  archivedDeregistered: number;
  cacheHits: number;
  unmatched: number;
  rateLimitedStopped: boolean;
  latencyMs: number;
}

interface AcraRecord {
  uen?: string;
  entity_name?: string;
  uen_status_desc?: string;
  entity_type_desc?: string;
  uen_issue_date?: string;
  reg_street_name?: string;
  reg_postal_code?: string;
}

const ACRA_DEREGISTERED_STATUS_REGEX =
  /\b(?:deregistered|struck\s*off|ceased|dissolved|cancelled|liquidated)\b/i;

export function isAcraDeregisteredStatus(uenStatusDesc: string | null | undefined): boolean {
  return ACRA_DEREGISTERED_STATUS_REGEX.test(uenStatusDesc ?? "");
}

/**
 * Generates deduplicated exact `entity_name` query variants for Singapore ACRA datastore lookup
 * to handle `PTE LTD` vs `PTE. LTD.` vs `PTE.LTD.` vs `PRIVATE LIMITED` and spacing inside brackets.
 */
export function buildAcraExactQueryVariants(rawName: string): string[] {
  const base = rawName
    .trim()
    .toUpperCase()
    .replace(/\(\s*([^)]+?)\s*\)/g, "($1)")
    .replace(/\s+/g, " ");
  if (!base) return [];

  const variants = new Set<string>();
  const add = (s: string) => {
    const clean = s.replace(/\s+/g, " ").trim();
    if (clean) variants.add(clean);
  };

  add(base);

  // Canonical ACRA dotted form: "PTE. LTD." (most common in ACRA dataset!)
  const dottedPteLtd = base
    .replace(/\bPTE\.?\s*LTD\.?(?=\s|$)/g, "PTE. LTD.")
    .replace(/\bPRIVATE\s+LIMITED(?=\s|$)/g, "PTE. LTD.");
  add(dottedPteLtd);

  // Undotted "PTE LTD"
  const undottedPteLtd = base
    .replace(/\bPTE\.?\s*LTD\.?(?=\s|$)/g, "PTE LTD")
    .replace(/\bPRIVATE\s+LIMITED(?=\s|$)/g, "PTE LTD");
  add(undottedPteLtd);

  // Expanded "PRIVATE LIMITED"
  const privateLimited = base.replace(/\bPTE\.?\s*LTD\.?(?=\s|$)/g, "PRIVATE LIMITED");
  add(privateLimited);

  // Trailing-period-stripped variant (e.g. "LADDA PTE LTD." -> "LADDA PTE LTD" / "LADDA PTE. LTD.")
  const noTrailingDot = base.replace(/\.+$/, "").trim();
  add(noTrailingDot);

  return Array.from(variants);
}

/**
 * Builds a clean punctuation-free & bracket-stripped fallback `q=` query for ACRA full-text search.
 */
export function buildAcraFallbackSearchQuery(rawName: string, normalizedName: string): string {
  const stripped = rawName
    .replace(/\([^)]*\)/g, " ")
    .replace(/\b(?:pte\.?\s*ltd\.?|private\s+limited|limited|ltd\.?)\b/gi, " ")
    .replace(/[^\w\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (stripped.length >= 3) return stripped;
  return normalizedName.replace(/[^\w\s]/g, " ").replace(/\s+/g, " ").trim();
}

function formatAcraAddress(rec: AcraRecord): string | null {
  const street = (rec.reg_street_name ?? "").trim();
  const postal = (rec.reg_postal_code ?? "").trim();
  if (!street && !postal) return null;
  if (street && postal) return `${street}, Singapore ${postal}`;
  if (street) return `${street}, Singapore`;
  return `Singapore ${postal}`;
}

/**
 * Enriches active `SG` `ExportEntity` rows missing an authoritative `SG_UEN` alias using
 * the free `data.gov.sg` ACRA dataset (`d_3f960c10fed6145404ca7b821f263b87`).
 * - Normalizes `PTE. LTD.` / periods / brackets across exact & fallback queries
 * - Auto-archives `Deregistered`/`Struck Off`/`Ceased` companies (`status="ARCHIVED"`, `factoryFit="LOW"`, `baseFitScore=0`)
 * - Preserves fuller existing street-numbered addresses (Address Precision Guard)
 * - Strictly preserves `T2` FDA `canonicalName` and `verificationStatus`
 */
export async function syncSgAcraV2(
  prisma: PrismaClient,
  options?: { limit?: number; throttleMs?: number }
): Promise<SgAcraSyncResult> {
  const startedAt = Date.now();
  const limit = options?.limit ?? 35;
  const throttleMs = options?.throttleMs ?? 1100;

  const rawCandidates = await prisma.exportEntity.findMany({
    where: {
      countryCode: "SG",
      status: "ACTIVE",
      aliases: {
        none: { keyType: "SG_UEN", isAuthoritative: true },
      },
    },
    orderBy: [{ totalActiveFdaSkus: "desc" }, { baseFitScore: "desc" }],
    take: Math.min(200, Math.max(limit * 3, 60)),
    select: {
      id: true,
      countryCode: true,
      canonicalName: true,
      normalizedName: true,
      rootDomain: true,
      verificationStatus: true,
      importExperience: true,
      entityRole: true,
      factoryFit: true,
      obmFit: true,
      oemFit: true,
      website: true,
      phone: true,
      whatsappDigits: true,
      generalEmail: true,
      address: true,
      city: true,
      qualificationSummaryTh: true,
      aiOriginsJson: true,
      aiPitchesByProductJson: true,
      provenOriginsJson: true,
      fieldProvenanceJson: true,
      lockedFields: true,
    },
  });

  const candidates = rawCandidates
    .filter((ent) => !isNonTargetMncOrNoise(ent.canonicalName))
    .slice(0, limit);

  let acraEnriched = 0;
  let archivedDeregistered = 0;
  let cacheHits = 0;
  let unmatched = 0;
  let rateLimitedStopped = false;
  let liveCallsMade = 0;

  for (const entity of candidates) {
    if (rateLimitedStopped) break;

    const queryVariants = buildAcraExactQueryVariants(entity.canonicalName);
    const cacheQueryKey = queryVariants[1] ?? queryVariants[0] ?? entity.canonicalName.trim().toUpperCase();

    const cacheRes = await withApiFetchCache<AcraRecord | null>(
      prisma,
      {
        provider: "SG_ACRA",
        endpointKey: "entity_uen_lookup",
        params: { entityName: cacheQueryKey, v: 2 },
        successTtlMs: API_CACHE_TTL_MS.SUCCESS_MAX,
        emptyTtlMs: API_CACHE_TTL_MS.EMPTY,
      },
      async () => {
        let records: AcraRecord[] = [];

        // 1. Try normalized exact entity_name filter variants (PTE. LTD. / PTE LTD / PRIVATE LIMITED)
        for (const variant of queryVariants) {
          if (liveCallsMade > 0) await sleep(throttleMs);
          liveCallsMade += 1;

          const exactUrl =
            `https://data.gov.sg/api/action/datastore_search?resource_id=${SG_ACRA_RESOURCE_ID}&filters=` +
            encodeURIComponent(JSON.stringify({ entity_name: variant })) +
            `&limit=5`;

          const exactRes = await fetchWithRetry(
            exactUrl,
            { headers: { Accept: "application/json" } },
            2
          );
          if (exactRes.status === 429 || exactRes.status === 409) {
            rateLimitedStopped = true;
            return {
              status: "TRANSIENT_ERROR",
              httpStatus: exactRes.status,
              errorCode: `HTTP_${exactRes.status}`,
              recordsReturned: 0,
              creditsCharged: 0,
              estimatedCostUsd: 0,
            };
          }
          if (exactRes.ok) {
            const j = (await exactRes.json()) as { result?: { records?: AcraRecord[] } };
            const found = j.result?.records ?? [];
            if (found.length > 0) {
              records = found;
              break;
            }
          }
        }

        // 2. Fallback to punctuation-free & bracket-stripped full-text search
        if (records.length === 0) {
          const cleanQ = buildAcraFallbackSearchQuery(entity.canonicalName, entity.normalizedName);
          if (cleanQ.length >= 3) {
            await sleep(throttleMs);
            liveCallsMade += 1;
            const fuzzyUrl =
              `https://data.gov.sg/api/action/datastore_search?resource_id=${SG_ACRA_RESOURCE_ID}&q=` +
              encodeURIComponent(cleanQ) +
              `&limit=25`;
            const fuzzyRes = await fetchWithRetry(
              fuzzyUrl,
              { headers: { Accept: "application/json" } },
              2
            );
            if (fuzzyRes.status === 429 || fuzzyRes.status === 409) {
              rateLimitedStopped = true;
              return {
                status: "TRANSIENT_ERROR",
                httpStatus: fuzzyRes.status,
                errorCode: `HTTP_${fuzzyRes.status}`,
                recordsReturned: 0,
                creditsCharged: 0,
                estimatedCostUsd: 0,
              };
            }
            if (fuzzyRes.ok) {
              const fj = (await fuzzyRes.json()) as { result?: { records?: AcraRecord[] } };
              records = (fj.result?.records ?? []).filter(
                (rec) => normalizeEntityName(rec.entity_name) === entity.normalizedName
              );
            }
          }
        }

        const best =
          records.find((r) => (r.uen_status_desc ?? "").toLowerCase() === "registered" && r.uen) ??
          records.find((r) => Boolean(r.uen)) ??
          null;

        if (!best || !best.uen) {
          return {
            status: "EMPTY",
            httpStatus: 200,
            recordsReturned: 0,
            creditsCharged: 0,
            estimatedCostUsd: 0,
          };
        }

        return {
          status: "SUCCESS",
          data: best,
          responseSummary: best,
          httpStatus: 200,
          recordsReturned: 1,
          creditsCharged: 0,
          estimatedCostUsd: 0,
        };
      }
    );

    if (cacheRes.fromCache) cacheHits += 1;
    if (cacheRes.skippedInFlight || cacheRes.status === "TRANSIENT_ERROR") continue;

    const matched = (cacheRes.data ?? cacheRes.responseSummary) as AcraRecord | null;
    if (!matched || !matched.uen) {
      unmatched += 1;
      continue;
    }

    const uen = matched.uen.trim().toUpperCase();
    const acraAddress = formatAcraAddress(matched);
    const useAcraAddress =
      Boolean(acraAddress) && !shouldPreserveExistingAddressOverCoarser(entity.address, acraAddress);
    const isDeregistered = isAcraDeregisteredStatus(matched.uen_status_desc);
    const now = new Date();

    // Merge ONLY address (if more specific / empty) & city (NEVER overwrite T2 FDA canonicalName or verificationStatus!)
    const merged = mergeEntityFields(
      {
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
      },
      {
        ...(useAcraAddress && acraAddress ? { address: acraAddress } : {}),
        city: "Singapore",
      },
      "T4_CORP_REGISTRY",
      now,
      { sourceLabel: "SG_ACRA", enforceCountryConsistency: true }
    );

    if (merged.changedFields.length > 0 || isDeregistered) {
      await prisma.exportEntity.update({
        where: { id: entity.id },
        data: {
          ...(merged.changedFields.length > 0
            ? {
                address: merged.merged.address ?? entity.address,
                city: merged.merged.city ?? entity.city,
                fieldProvenanceJson: merged.fieldProvenanceJson as unknown as Prisma.InputJsonValue,
              }
            : {}),
          ...(isDeregistered
            ? {
                status: "ARCHIVED",
                factoryFit: "LOW",
                baseFitScore: 0,
              }
            : {}),
        },
      });
      if (isDeregistered) archivedDeregistered += 1;
    }

    // Persist authoritative SG_UEN alias (check ownership first so we never collide across entities)
    const existingUen = await prisma.exportEntityAlias.findUnique({
      where: {
        countryCode_keyType_normalizedValue: {
          countryCode: "SG",
          keyType: "SG_UEN",
          normalizedValue: uen,
        },
      },
      select: { id: true, entityId: true, isAuthoritative: true },
    });

    if (!existingUen) {
      await prisma.exportEntityAlias.create({
        data: {
          entityId: entity.id,
          countryCode: "SG",
          keyType: "SG_UEN",
          normalizedValue: uen,
          rawValue: uen,
          isAuthoritative: true,
          sourceType: "SG_ACRA",
        },
      });
    } else if (existingUen.entityId === entity.id && !existingUen.isAuthoritative) {
      await prisma.exportEntityAlias.update({
        where: { id: existingUen.id },
        data: { isAuthoritative: true, sourceType: "SG_ACRA" },
      });
    }

    // Record SG_ACRA provenance in ExportEntitySource
    await prisma.exportEntitySource.upsert({
      where: {
        sourceType_sourceRecordKey: {
          sourceType: "SG_ACRA",
          sourceRecordKey: `sg_acra:${uen}`,
        },
      },
      create: {
        entityId: entity.id,
        sourceType: "SG_ACRA",
        sourceRecordKey: `sg_acra:${uen}`,
        externalId: uen,
        rawEntityName: matched.entity_name ?? entity.canonicalName,
        sourceUrl: `https://data.gov.sg/datasets/${SG_ACRA_RESOURCE_ID}/view`,
        confidenceScore: 90,
        sourceSnapshotJson: matched as unknown as Prisma.InputJsonValue,
        payloadHash: sha256Hex(JSON.stringify(matched)),
        fetchedAt: now,
      },
      update: {
        rawEntityName: matched.entity_name ?? entity.canonicalName,
        sourceSnapshotJson: matched as unknown as Prisma.InputJsonValue,
        payloadHash: sha256Hex(JSON.stringify(matched)),
        fetchedAt: now,
      },
    });

    acraEnriched += 1;
  }

  return {
    provider: "SG_ACRA",
    candidatesChecked: candidates.length,
    acraEnriched,
    archivedDeregistered,
    cacheHits,
    unmatched,
    rateLimitedStopped,
    latencyMs: Date.now() - startedAt,
  };
}

// ============================================================================
// 4. Optional Free UK Companies House Sync (`syncUkChV2`)
// ============================================================================

export interface UkChSyncResult {
  provider: "UK_CH";
  skipped: boolean;
  newEntities: number;
  updatedEntities: number;
  recordsFetched: number;
  latencyMs: number;
}

export async function syncUkChV2(prisma: PrismaClient): Promise<UkChSyncResult> {
  const startedAt = Date.now();
  const apiKey = process.env.UK_COMPANIES_HOUSE_API_KEY?.trim();
  if (!apiKey) {
    return {
      provider: "UK_CH",
      skipped: true,
      newEntities: 0,
      updatedEntities: 0,
      recordsFetched: 0,
      latencyMs: 0,
    };
  }

  const url =
    "https://api.company-information.service.gov.uk/advanced-search/companies?sic_codes=46450&company_status=active&size=50";
  const authHeader = "Basic " + Buffer.from(`${apiKey}:`).toString("base64");
  const res = await fetchWithRetry(url, {
    headers: { Authorization: authHeader, Accept: "application/json" },
  });

  if (!res.ok) {
    await prisma.exportApiUsageLog.create({
      data: {
        provider: "UK_CH",
        endpointKey: "advanced_search_sic_46450",
        requestHash: sha256Hex(url),
        status: res.status >= 500 ? "TRANSIENT_ERROR" : "PERMANENT_ERROR",
        httpStatus: res.status,
        recordsReturned: 0,
        creditsCharged: 0,
        estimatedCostUsd: 0,
        latencyMs: Date.now() - startedAt,
        errorCode: `HTTP_${res.status}`,
      },
    });
    throw new Error(`UK_CH API failed with HTTP ${res.status}`);
  }

  const json = (await res.json()) as { items?: Array<Record<string, unknown>> };
  const items = json.items ?? [];
  const entityIds: string[] = [];
  let newEntities = 0;
  let updatedEntities = 0;

  for (const item of items) {
    const companyName = String(item.company_name ?? "").trim();
    const companyNumber = String(item.company_number ?? "").trim() || null;
    if (!companyName || isNonTargetMncOrNoise(companyName)) continue;

    const addrObj = (item.registered_office_address ?? {}) as Record<string, string | undefined>;
    const address = [
      addrObj.address_line_1,
      addrObj.locality,
      addrObj.postal_code,
      addrObj.country ?? "United Kingdom",
    ]
      .filter(Boolean)
      .join(", ");

    const resolved = await resolveOrCreateEntity(prisma, {
      countryCode: "GB",
      canonicalName: companyName,
      sourceTier: "T4_CORP_REGISTRY",
      sourceLabel: "UK_CH",
      address: address || null,
      city: addrObj.locality ?? null,
      entityRole: "WHOLESALER",
      enforceCountryConsistency: false,
      aliases: companyNumber
        ? [{ keyType: "UK_CH", value: companyNumber, isAuthoritative: true }]
        : [],
      source: {
        sourceType: "UK_CH",
        sourceRecordKey: `uk_ch:${companyNumber ?? normalizeEntityName(companyName)}`,
        externalId: companyNumber,
        rawEntityName: companyName,
        sourceSnapshotJson: {
          companyNumber,
          sicCodes: item.sic_codes ?? ["46450"],
          dateOfCreation: item.date_of_creation ?? null,
          address: address || null,
        },
      },
    });

    entityIds.push(resolved.entityId);
    if (resolved.action === "CREATED" || resolved.action === "CREATED_CONFLICT_SEPARATE") {
      newEntities += 1;
    } else if (resolved.action === "UPDATED") {
      updatedEntities += 1;
    }
  }

  await recomputeRollupsInBatches(prisma, entityIds);

  const latencyMs = Date.now() - startedAt;
  await prisma.exportApiUsageLog.create({
    data: {
      provider: "UK_CH",
      endpointKey: "advanced_search_sic_46450",
      requestHash: sha256Hex(url),
      status: "SUCCESS",
      httpStatus: 200,
      recordsReturned: items.length,
      creditsCharged: 0,
      estimatedCostUsd: 0,
      latencyMs,
    },
  });

  return {
    provider: "UK_CH",
    skipped: false,
    newEntities,
    updatedEntities,
    recordsFetched: items.length,
    latencyMs,
  };
}

// ============================================================================
// 5. Unified Free Government Sync Orchestrator (`runAllFreeGovSyncs`)
// ============================================================================

export interface RunAllFreeGovSyncsOptions {
  sources?: Array<"MY_NPRA" | "SG_HSA" | "SG_ACRA" | "UK_CH">;
  acraLimit?: number;
  acraThrottleMs?: number;
}

export interface RunAllFreeGovSyncsSummary {
  newEntities: number;
  updatedEntities: number;
  newFdaSkus: number;
  expiredFdaSkus: number;
  acraEnriched: number;
  ukChSynced: number;
  brandLinksUpserted: number;
  brandLinksExpired: number;
  errors: Array<{ provider: string; message: string }>;
  details: {
    myNpra?: FdaSyncResult;
    sgHsa?: FdaSyncResult;
    sgAcra?: SgAcraSyncResult;
    ukCh?: UkChSyncResult;
  };
}

/**
 * Orchestrates all free government open-data syncs (`MY_NPRA`, `SG_HSA`, `SG_ACRA`, and
 * optional `UK_CH` when `UK_COMPANIES_HOUSE_API_KEY` is configured).
 * Isolated per provider so a rate-limit or outage on one portal never blocks the others.
 */
export async function runAllFreeGovSyncs(
  prisma: PrismaClient,
  opts?: RunAllFreeGovSyncsOptions
): Promise<RunAllFreeGovSyncsSummary> {
  const enabled = new Set(opts?.sources ?? ["MY_NPRA", "SG_HSA", "SG_ACRA", "UK_CH"]);

  const summary: RunAllFreeGovSyncsSummary = {
    newEntities: 0,
    updatedEntities: 0,
    newFdaSkus: 0,
    expiredFdaSkus: 0,
    acraEnriched: 0,
    ukChSynced: 0,
    brandLinksUpserted: 0,
    brandLinksExpired: 0,
    errors: [],
    details: {},
  };

  if (enabled.has("MY_NPRA")) {
    try {
      const r = await syncMyNpraV2(prisma);
      summary.details.myNpra = r;
      summary.newEntities += r.newEntities;
      summary.updatedEntities += r.updatedEntities;
      summary.newFdaSkus += r.upsertedFdaSkus;
      summary.expiredFdaSkus += r.expiredFdaSkus;
      summary.brandLinksUpserted += r.brandLinksUpserted;
      summary.brandLinksExpired += r.brandLinksExpired;
    } catch (err) {
      summary.errors.push({
        provider: "MY_NPRA",
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  if (enabled.has("SG_HSA")) {
    try {
      const r = await syncSgHsaV2(prisma);
      summary.details.sgHsa = r;
      summary.newEntities += r.newEntities;
      summary.updatedEntities += r.updatedEntities;
      summary.newFdaSkus += r.upsertedFdaSkus;
      summary.expiredFdaSkus += r.expiredFdaSkus;
      summary.brandLinksUpserted += r.brandLinksUpserted;
      summary.brandLinksExpired += r.brandLinksExpired;
    } catch (err) {
      summary.errors.push({
        provider: "SG_HSA",
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  if (enabled.has("SG_ACRA")) {
    try {
      const r = await syncSgAcraV2(prisma, {
        limit: opts?.acraLimit,
        throttleMs: opts?.acraThrottleMs,
      });
      summary.details.sgAcra = r;
      summary.acraEnriched += r.acraEnriched;
    } catch (err) {
      summary.errors.push({
        provider: "SG_ACRA",
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  if (enabled.has("UK_CH")) {
    try {
      const r = await syncUkChV2(prisma);
      summary.details.ukCh = r;
      if (!r.skipped) {
        summary.newEntities += r.newEntities;
        summary.updatedEntities += r.updatedEntities;
        summary.ukChSynced += r.recordsFetched;
      }
    } catch (err) {
      summary.errors.push({
        provider: "UK_CH",
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return summary;
}
