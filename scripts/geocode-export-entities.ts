/**
 * Idempotent Live Backfill CLI: Real-Coordinate Geocoding for `ExportEntity`.
 *
 * Usage:
 *   npm run export-job:geocode -- [--country PH,VN] [--limit 500] [--dry-run]
 *
 * Guarantees:
 * - ZERO fabricated, random, or country-centroid fallback coordinates!
 * - Prioritizes Tier 1 & 2 markets (PH, VN, MY, SG, AE, SA, ID), then Europe/Nordics (FR, NO, FI).
 * - Only writes verified coordinates that strictly pass `isCoordinateWithinCountry(countryCode, lat, lng)`.
 * - Reports exact live coverage by country and `geocodeSource`, plus a 100% post-write bbox audit.
 */

import { PrismaClient } from "@prisma/client";
import {
  geocodeExportEntity,
  isCoordinateWithinCountry,
  isNonTargetMncOrNoise,
} from "../src/lib/plan/core";

const COUNTRY_PRIORITY_RANK: Readonly<Record<string, number>> = {
  PH: 1,
  VN: 2,
  MY: 3,
  SG: 4,
  AE: 5,
  SA: 6,
  ID: 7,
  FR: 8,
  NO: 9,
  FI: 10,
};

function getCountryPriority(code: string): number {
  return COUNTRY_PRIORITY_RANK[code.trim().toUpperCase()] ?? 99;
}

function parseCliFlags(argv: string[]): Record<string, string> {
  const flags: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (!token.startsWith("--")) continue;
    const eqIdx = token.indexOf("=");
    if (eqIdx !== -1) {
      flags[token.slice(2, eqIdx)] = token.slice(eqIdx + 1);
    } else {
      const next = argv[i + 1];
      if (next && !next.startsWith("--")) {
        flags[token.slice(2)] = next;
        i += 1;
      } else {
        flags[token.slice(2)] = "true";
      }
    }
  }
  return flags;
}

export interface BackfillGeoSummary {
  dryRun: boolean;
  scanned: number;
  geocodedThisRun: number;
  unresolvedThisRun: number;
  bySourceThisRun: Record<string, number>;
  unresolvedSamples: Array<{
    id: string;
    countryCode: string;
    canonicalName: string;
    address: string | null;
    city: string | null;
  }>;
  liveCoverageByCountry: Array<{
    countryCode: string;
    totalNonMnc: number;
    withAddrOrCity: number;
    geocoded: number;
    coverageOfAddrPct: number;
  }>;
  liveCoverageBySource: Record<string, number>;
  bboxAudit: {
    totalStoredCoords: number;
    validCoords: number;
    invalidCoords: number;
  };
}

export async function runGeocodeBackfill(
  prisma: PrismaClient,
  opts?: {
    countries?: string[];
    limit?: number;
    dryRun?: boolean;
  }
): Promise<BackfillGeoSummary> {
  const dryRun = Boolean(opts?.dryRun);
  const limit = opts?.limit && opts.limit > 0 ? opts.limit : 1000;
  const countryFilter =
    opts?.countries && opts.countries.length > 0
      ? opts.countries.map((c) => c.trim().toUpperCase()).filter(Boolean)
      : null;

  const candidatesRaw = await prisma.exportEntity.findMany({
    where: {
      status: "ACTIVE",
      verificationStatus: { not: "REJECTED" },
      latitude: null,
      ...(countryFilter ? { countryCode: { in: countryFilter } } : {}),
      OR: [{ address: { not: null } }, { city: { not: null } }],
    },
    select: {
      id: true,
      countryCode: true,
      canonicalName: true,
      address: true,
      city: true,
      baseFitScore: true,
      totalBlValueUsd24m: true,
      totalActiveFdaSkus: true,
      sources: {
        select: {
          sourceType: true,
          sourceSnapshotJson: true,
        },
        orderBy: { confidenceScore: "desc" },
        take: 5,
      },
    },
  });

  // Strictly filter out MNC/noise entities and entities whose address & city are blank whitespace
  const candidates = candidatesRaw
    .filter((e) => {
      if (isNonTargetMncOrNoise(e.canonicalName)) return false;
      const hasAddr = Boolean(e.address?.trim());
      const hasCity = Boolean(e.city?.trim());
      return hasAddr || hasCity;
    })
    .sort((a, b) => {
      const pa = getCountryPriority(a.countryCode);
      const pb = getCountryPriority(b.countryCode);
      if (pa !== pb) return pa - pb;
      if (b.baseFitScore !== a.baseFitScore) return b.baseFitScore - a.baseFitScore;
      const valDiff = Number(b.totalBlValueUsd24m) - Number(a.totalBlValueUsd24m);
      if (valDiff !== 0) return valDiff;
      return b.totalActiveFdaSkus - a.totalActiveFdaSkus;
    })
    .slice(0, limit);

  let oneMapUnauthorized = false;
  let geocodedThisRun = 0;
  let unresolvedThisRun = 0;
  const bySourceThisRun: Record<string, number> = {};
  const unresolvedSamples: BackfillGeoSummary["unresolvedSamples"] = [];

  for (let idx = 0; idx < candidates.length; idx++) {
    const entity = candidates[idx];
    const cc = entity.countryCode.trim().toUpperCase();

    const hit = await geocodeExportEntity(
      {
        countryCode: cc,
        companyName: entity.canonicalName,
        address: entity.address,
        city: entity.city,
        sourceSnapshots: entity.sources,
      },
      {
        skipOneMap: oneMapUnauthorized,
        onOneMapUnauthorized: () => {
          oneMapUnauthorized = true;
        },
      }
    );

    if (hit && isCoordinateWithinCountry(cc, hit.latitude, hit.longitude)) {
      if (!dryRun) {
        await prisma.exportEntity.updateMany({
          where: { id: entity.id, latitude: null },
          data: {
            latitude: hit.latitude,
            longitude: hit.longitude,
            geocodeSource: hit.geocodeSource,
            geocodedAt: new Date(),
          },
        });
      }
      geocodedThisRun += 1;
      bySourceThisRun[hit.geocodeSource] = (bySourceThisRun[hit.geocodeSource] || 0) + 1;
    } else {
      unresolvedThisRun += 1;
      if (unresolvedSamples.length < 30) {
        unresolvedSamples.push({
          id: entity.id,
          countryCode: cc,
          canonicalName: entity.canonicalName,
          address: entity.address,
          city: entity.city,
        });
      }
    }

    if ((idx + 1) % 25 === 0 || idx === candidates.length - 1) {
      console.error(
        `[geocode-export-entities] progress ${idx + 1}/${candidates.length} | geocoded=${geocodedThisRun} unresolved=${unresolvedThisRun}`
      );
    }
  }

  // Live audit across ALL ACTIVE non-REJECTED non-MNC entities in DB
  const allActive = await prisma.exportEntity.findMany({
    where: {
      status: "ACTIVE",
      verificationStatus: { not: "REJECTED" },
      ...(countryFilter ? { countryCode: { in: countryFilter } } : {}),
    },
    select: {
      id: true,
      countryCode: true,
      canonicalName: true,
      address: true,
      city: true,
      latitude: true,
      longitude: true,
      geocodeSource: true,
    },
  });

  const byCountryMap = new Map<
    string,
    { totalNonMnc: number; withAddrOrCity: number; geocoded: number }
  >();
  const liveCoverageBySource: Record<string, number> = {};
  let totalStoredCoords = 0;
  let validCoords = 0;
  let invalidCoords = 0;

  for (const row of allActive) {
    const cc = row.countryCode.trim().toUpperCase();
    const hasCoords =
      typeof row.latitude === "number" &&
      Number.isFinite(row.latitude) &&
      typeof row.longitude === "number" &&
      Number.isFinite(row.longitude);

    if (hasCoords) {
      totalStoredCoords += 1;
      if (isCoordinateWithinCountry(cc, row.latitude!, row.longitude!)) {
        validCoords += 1;
      } else {
        invalidCoords += 1;
      }
    }

    if (isNonTargetMncOrNoise(row.canonicalName)) continue;

    const bucket = byCountryMap.get(cc) ?? {
      totalNonMnc: 0,
      withAddrOrCity: 0,
      geocoded: 0,
    };
    bucket.totalNonMnc += 1;
    if (row.address?.trim() || row.city?.trim()) {
      bucket.withAddrOrCity += 1;
    }
    if (hasCoords) {
      bucket.geocoded += 1;
      const src = row.geocodeSource ?? "UNKNOWN";
      liveCoverageBySource[src] = (liveCoverageBySource[src] || 0) + 1;
    }
    byCountryMap.set(cc, bucket);
  }

  const liveCoverageByCountry = Array.from(byCountryMap.entries())
    .sort((a, b) => getCountryPriority(a[0]) - getCountryPriority(b[0]) || a[0].localeCompare(b[0]))
    .map(([countryCode, stats]) => ({
      countryCode,
      totalNonMnc: stats.totalNonMnc,
      withAddrOrCity: stats.withAddrOrCity,
      geocoded: stats.geocoded,
      coverageOfAddrPct:
        stats.withAddrOrCity > 0
          ? Math.round((stats.geocoded / stats.withAddrOrCity) * 1000) / 10
          : 0,
    }));

  return {
    dryRun,
    scanned: candidates.length,
    geocodedThisRun,
    unresolvedThisRun,
    bySourceThisRun,
    unresolvedSamples,
    liveCoverageByCountry,
    liveCoverageBySource,
    bboxAudit: {
      totalStoredCoords,
      validCoords,
      invalidCoords,
    },
  };
}

async function main(): Promise<void> {
  const flags = parseCliFlags(process.argv.slice(2));
  const dryRun = flags["dry-run"] === "true" || flags.dryRun === "true";
  const countries = flags.country
    ? flags.country
        .split(",")
        .map((c) => c.trim().toUpperCase())
        .filter(Boolean)
    : undefined;
  const limitRaw = flags.limit ? Number.parseInt(flags.limit, 10) : 1000;
  const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? limitRaw : 1000;

  const prisma = new PrismaClient();
  try {
    const summary = await runGeocodeBackfill(prisma, {
      countries,
      limit,
      dryRun,
    });
    console.log(JSON.stringify(summary, null, 2));
    if (summary.bboxAudit.invalidCoords > 0) {
      process.exitCode = 1;
    }
  } finally {
    await prisma.$disconnect();
  }
}

const isDirectExecution =
  typeof process !== "undefined" &&
  process.argv[1] &&
  process.argv[1].endsWith("geocode-export-entities.ts");

if (isDirectExecution) {
  main().catch((err) => {
    console.error(
      JSON.stringify({
        error: err instanceof Error ? err.message : String(err),
      })
    );
    process.exit(1);
  });
}
