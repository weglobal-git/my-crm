import "server-only";

import type { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import { getCountryConfig } from "./constants";
import { getResolvedExportApiSecrets } from "./config";
import {
  buildSingleCountryAntigravityPrompt,
  type CountryPipelineReport,
  type CountryRunStepReport,
} from "./core/country-report-types";
import {
  extractRegistrableDomain,
  isFreeEmailDomain,
  normalizeEmail,
} from "./core/domain-extractor";
import { normalizeEntityName, normalizePhoneE164 } from "./core/entity-normalizer";
import { resolveOrCreateEntity } from "./core/entity-resolver";
import {
  geocodeExportEntity,
  isCoordinateWithinCountry,
} from "./core/geocoder";
import { runAllFreeGovSyncs } from "./core/gov-sync";
import { recomputeExportEntityRollups } from "./core/rollup-recomputer";
import {
  mergeEntityFields,
  type ExportEntityMutableState,
  type FieldProvenanceMap,
  type SourceTrustTier,
} from "./core/survivorship-merger";
import {
  discoverTradeDistributorsViaSerpApi,
  extractCleanEmailFromHtml,
  extractRootCompanyKey,
  fetchBillOfLadingApiImporters,
  isLocationStrictlyInCountry,
  isNonTargetMncOrNoise,
  syncApifyRegistryImporters,
  syncFinlandPrhImporters,
  syncFranceInseeImporters,
  syncNorwayBrregImporters,
  syncThaiMocExporters,
} from "./importer-connectors";
import { heuristicQualifyImporter } from "./importer-qualifier";

const CONSUMER_SALON_NOISE =
  /\b(beauty\s+salon|hair\s+salon|nail\s+salon|nail\s+bar|barber\s*shop|spa\s+&\s+massage|massage\s+spa|dermatology\s+clinic|aesthetic\s+clinic|waxing\s+studio|eyelash|brow\s+bar|hair\s+studio|makeup\s+artist|tatoo|tattoo)\b/i;
const RETAIL_SHOP_OR_MALL_NOISE =
  /\b(skincare\s+shop|cosmetic(?:s)?\s+shop|cosmetic(?:s)?\s+center|beauty\s+shop|beauty\s+store|beauty\s+center|junction\s+city|myanmar\s+plaza|times\s+city|city\s+mall|shopping\s+mall|shopping\s+center|plaza\s+branch|mall\s+branch)\b|\([^)]*(?:junction\s+city|plaza|mall|branch|outlet)[^)]*\)|\((?:ii|iii|iv|v|[2-9])\)\s*$/i;
const INGREDIENT_FRAGRANCE_HOUSE_NOISE =
  /\b(iberchem|givaudan|symrise|firmenich|dsm-firmenich|international\s+flavors|iff\b|mane\s+sa|robertet|takasago|croda|evonik|clariant|brenntag|basf|flavor(?:s)?\s*&\s*fragrance(?:s)?|fragrance\s+house|chemical\s+raw\s+material)\b/i;
const WHOLESALE_KEEP_SIGNAL =
  /\b(wholesale|wholesaler|distributor|distribution|supply|supplies|importer|import|trading|agency|agencies|warehouse|cash\s*&\s*carry|b2b|dealer|corp|inc|ltd|llc|pte|sdn\s+bhd|co\.,?\s*ltd)\b/i;

export function classifyGooglePlaceNoiseReason(companyName: string): string | null {
  const name = companyName.trim();
  if (!name) return "EMPTY_NAME";
  if (isNonTargetMncOrNoise(name)) return "MNC_OR_NON_TARGET";
  if (INGREDIENT_FRAGRANCE_HOUSE_NOISE.test(name)) return "RAW_MATERIAL_FRAGRANCE_HOUSE";
  if (CONSUMER_SALON_NOISE.test(name) && !WHOLESALE_KEEP_SIGNAL.test(name)) {
    return "CONSUMER_SALON_OR_CLINIC";
  }
  if (RETAIL_SHOP_OR_MALL_NOISE.test(name) && !WHOLESALE_KEEP_SIGNAL.test(name)) {
    return "RETAIL_SHOP_OR_MALL_BRANCH";
  }
  return null;
}

function buildPlacesQueriesForCountry(
  code: string,
  hsCode: string,
  majorCity: string,
  countryName: string,
  customKeyword?: string
): string[] {
  if (customKeyword?.trim()) {
    return [`${customKeyword.trim()} in ${majorCity}, ${countryName}`];
  }
  const hs = hsCode.toUpperCase();
  if (code === "VN") {
    return [
      `công ty phân phối mỹ phẩm nhập khẩu sỉ tại TP.HCM, Vietnam`,
      `công ty phân phối mỹ phẩm chính hãng tại Hà Nội, Vietnam`,
    ];
  }
  if (code === "PH") {
    return [
      `beauty supply wholesale cosmetics distributor in Manila, Philippines`,
      `imported cosmetics skincare distributor wholesale in Makati, Philippines`,
    ];
  }
  if (code === "SA") {
    return [
      `salon supplies hair care beauty wholesale distributor in Riyadh, Saudi Arabia`,
      `cosmetics beauty products distributor wholesale in Jeddah, Saudi Arabia`,
    ];
  }
  if (code === "AE") {
    return [
      `hair care cosmetics wholesale distributor trading llc in Dubai, United Arab Emirates`,
    ];
  }
  if (code === "MM") {
    return [
      `cosmetics beauty products wholesale distributor importer in Yangon, Myanmar`,
      `hair care personal care trading company wholesale in Mandalay, Myanmar`,
    ];
  }
  if (code === "ID") {
    return [
      `distributor kosmetik skincare hair care wholesale in Jakarta, Indonesia`,
      `importir kosmetik kecantikan distributor in Surabaya, Indonesia`,
    ];
  }
  const baseKeyword = hs.startsWith("3305")
    ? "hair care beauty supply wholesale distributor"
    : hs.startsWith("3401") || hs === "330730"
      ? "beauty supply cosmetics body care wholesale distributor"
      : "cosmetics beauty products wholesale distributor";
  return [`${baseKeyword} in ${majorCity}, ${countryName}`];
}

function stripHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&amp;|&quot;|&#39;/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

async function probePublicSiteLight(urlStr: string): Promise<{
  reachable: boolean;
  statusCode: number;
  resolvedUrl: string | null;
  textSample: string;
  email: string | null;
}> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(urlStr, {
      signal: controller.signal,
      redirect: "follow",
      headers: { "User-Agent": "Mozilla/5.0 (compatible; SBInterlabCRM/1.0)" },
      cache: "no-store",
    });
    const ct = res.headers.get("content-type") || "";
    if (!res.ok || (!ct.includes("text/html") && !ct.includes("text/plain"))) {
      return {
        reachable: false,
        statusCode: res.status,
        resolvedUrl: res.url || urlStr,
        textSample: "",
        email: null,
      };
    }
    const html = (await res.text()).slice(0, 90_000);
    const email = extractCleanEmailFromHtml(html);
    return {
      reachable: true,
      statusCode: res.status,
      resolvedUrl: res.url || urlStr,
      textSample: stripHtml(html).slice(0, 3_500),
      email,
    };
  } catch {
    return {
      reachable: false,
      statusCode: 0,
      resolvedUrl: null,
      textSample: "",
      email: null,
    };
  } finally {
    clearTimeout(timer);
  }
}

function mapLegacySourceToTier(source: string): SourceTrustTier {
  if (source === "MY_NPRA" || source === "SG_HSA" || source === "ID_BPOM" || source === "NG_NAFDAC") {
    return "T2_GOV_FDA";
  }
  if (source === "BL_API" || source === "BL_CSV") return "T3_CUSTOMS_BL";
  if (
    source === "UK_CH" ||
    source === "FR_INSEE" ||
    source === "NO_BRREG" ||
    source === "FI_PRH"
  ) {
    return "T4_CORP_REGISTRY";
  }
  return "T6_GOOGLE_PLACES";
}

function mapLegacyOriginsToIso2(origins: string[]): string[] {
  const set = new Set<string>();
  for (const raw of origins) {
    const low = raw.trim().toLowerCase();
    if (low === "th" || low.includes("thailand") || low === "thai") set.add("TH");
    else if (low === "kr" || low.includes("korea")) set.add("KR");
    else if (low === "jp" || low.includes("japan")) set.add("JP");
    else if (low === "cn" || low.includes("china")) set.add("CN");
    else if (low === "us" || low.includes("usa") || low.includes("united states")) set.add("US");
    else if (low === "eu" || low.includes("europe")) set.add("EU");
    else if (low === "fr" || low.includes("france")) set.add("FR");
    else if (low === "gb" || low === "uk") set.add("GB");
  }
  return Array.from(set);
}

/**
 * Bridges any legacy `ExportImporterLead` rows in `countryCode` into Schema v2.1 `ExportEntity`
 * so zero discovered rows are ever stranded invisibly in the v1 table.
 */
export async function syncLegacyCountryLeadsToEntities(
  countryCode: string
): Promise<CountryRunStepReport & { syncedEntityIds: string[] }> {
  const started = Date.now();
  const code = countryCode.trim().toUpperCase();
  const leads = await prisma.exportImporterLead.findMany({
    where: {
      countryCode: code,
      source: { not: "ECOM_SELLER" },
    },
    orderBy: [{ updatedAt: "desc" }],
    take: 80,
  });

  if (leads.length === 0) {
    return {
      stepId: "sync_legacy_bridge",
      label: "Sync Legacy v1 Leads → v2.1 Knowledge Graph",
      status: "SKIPPED",
      durationMs: Date.now() - started,
      summary: `No stranded legacy rows found for ${code}.`,
      metrics: { legacyRowsScanned: 0, created: 0, updated: 0 },
      syncedEntityIds: [],
    };
  }

  const now = new Date();
  let created = 0;
  let updated = 0;
  let unchanged = 0;
  const syncedEntityIds: string[] = [];
  const sampleNames: string[] = [];

  for (const lead of leads) {
    const parsedPhone = normalizePhoneE164(lead.phone, code);
    const domainRes = lead.website ? extractRegistrableDomain(lead.website) : null;
    const corporateWebsite = domainRes?.domain ? lead.website : null;
    const normEmail = normalizeEmail(lead.email);
    const safeEmail =
      normEmail && !isFreeEmailDomain(normEmail) ? normEmail : null;
    const tier = mapLegacySourceToTier(lead.source);

    const res = await resolveOrCreateEntity(prisma, {
      countryCode: code,
      canonicalName: lead.companyName,
      sourceTier: tier,
      sourceLabel: lead.source,
      fetchedAt: lead.updatedAt || now,
      website: corporateWebsite,
      phone: parsedPhone?.e164 ?? lead.phone ?? undefined,
      whatsappDigits: parsedPhone?.whatsappDigits ?? undefined,
      generalEmail: safeEmail ?? undefined,
      address: lead.address ?? undefined,
      verificationStatus:
        tier === "T2_GOV_FDA" || tier === "T4_CORP_REGISTRY"
          ? "VERIFIED_GOV"
          : tier === "T3_CUSTOMS_BL"
            ? "VERIFIED_BL"
            : "UNVERIFIED_AI",
      importExperience:
        tier === "T2_GOV_FDA"
          ? "PROVEN_FDA"
          : tier === "T3_CUSTOMS_BL"
            ? "PROVEN_BL"
            : "LIKELY",
      aliases: [
        {
          keyType: "LEGACY_LEAD_ID",
          value: lead.id,
          sourceType: lead.source,
        },
      ],
      source: {
        sourceType: lead.source,
        sourceRecordKey: `legacy:${lead.id}`,
        externalId: lead.id,
        rawEntityName: lead.companyName,
        sourceUrl: lead.website ?? undefined,
        confidenceScore: tier === "T2_GOV_FDA" ? 95 : 65,
        sourceSnapshotJson: {
          bridgedFromLegacyLeadId: lead.id,
          rawWebsite: lead.website ?? null,
          hsCode: lead.hsCode ?? null,
        },
      },
      enforceCountryConsistency: false,
    });

    if (res.skippedRejected) {
      unchanged += 1;
      continue;
    }

    syncedEntityIds.push(res.entityId);
    if (res.action === "CREATED" || res.action === "CREATED_CONFLICT_SEPARATE") {
      created += 1;
      if (sampleNames.length < 6) sampleNames.push(`+ ${lead.companyName}`);
    } else if (res.action === "UPDATED") {
      updated += 1;
    } else {
      unchanged += 1;
    }
  }

  if (syncedEntityIds.length > 0) {
    await recomputeExportEntityRollups(prisma, Array.from(new Set(syncedEntityIds)), { now });
  }

  return {
    stepId: "sync_legacy_bridge",
    label: "Sync Legacy v1 Leads → v2.1 Knowledge Graph",
    status: "OK",
    durationMs: Date.now() - started,
    summary: `Synced ${leads.length} rows into v2.1 ExportEntity (${created} new, ${updated} updated, ${unchanged} existing).`,
    metrics: {
      legacyRowsScanned: leads.length,
      created,
      updated,
      unchanged,
    },
    details: sampleNames,
    syncedEntityIds,
  };
}

/**
 * Schema v2.1 native Google Places B2B importer discovery with exact funnel metrics,
 * direct lat/lng geometry persistence, mobile-only WhatsApp extraction, and traceable drop reasons.
 */
export async function runGooglePlacesDiscoveryV2(params: {
  countryCode: string;
  hsCode?: string;
  keyword?: string;
}): Promise<CountryRunStepReport & { affectedEntityIds: string[]; created: number; updated: number }> {
  const started = Date.now();
  const code = params.countryCode.trim().toUpperCase();
  const cfg = getCountryConfig(code);
  const secrets = await getResolvedExportApiSecrets();

  if (!secrets.googlePlacesKey) {
    return {
      stepId: "google_places_b2b",
      label: "Google Maps B2B Discovery (v2.1)",
      status: "ERROR",
      durationMs: Date.now() - started,
      summary: "Google Maps / Places API key is missing.",
      metrics: { rawPlacesFetched: 0, created: 0, updated: 0 },
      errorCode: "MISSING_GOOGLE_PLACES_KEY",
      errorMessage: "GOOGLE_MAPS_API_KEY is not configured in .env or API Config.",
      remediation: "Set GOOGLE_MAPS_API_KEY in .env (with Places API enabled in Google Cloud Console).",
      affectedEntityIds: [],
      created: 0,
      updated: 0,
    };
  }

  const queries = buildPlacesQueriesForCountry(
    code,
    params.hsCode || "ALL",
    cfg.majorCity,
    cfg.name,
    params.keyword
  );

  interface RawPlaceRow {
    place_id?: string;
    name?: string;
    formatted_address?: string;
    business_status?: string;
    rating?: number;
    user_ratings_total?: number;
    geometry?: { location?: { lat?: number; lng?: number } };
    queryUsed: string;
  }

  const rawPlaces: RawPlaceRow[] = [];
  const apiErrors: string[] = [];

  for (const query of queries) {
    try {
      const url = `https://maps.googleapis.com/maps/api/place/textsearch/json?query=${encodeURIComponent(
        query
      )}&key=${encodeURIComponent(secrets.googlePlacesKey)}`;
      const res = await fetch(url, { cache: "no-store" });
      if (!res.ok) {
        apiErrors.push(`HTTP ${res.status} on query "${query}"`);
        continue;
      }
      const json = (await res.json()) as {
        status?: string;
        error_message?: string;
        results?: Array<Omit<RawPlaceRow, "queryUsed">>;
      };
      if (json.status && !["OK", "ZERO_RESULTS"].includes(json.status)) {
        apiErrors.push(`${json.status}: ${json.error_message || "Google Places API error"}`);
        continue;
      }
      for (const p of (json.results || []).slice(0, 15)) {
        rawPlaces.push({ ...p, queryUsed: query });
      }
    } catch (err) {
      apiErrors.push(err instanceof Error ? err.message : "Network fetch error");
    }
  }

  if (rawPlaces.length === 0 && apiErrors.length > 0) {
    return {
      stepId: "google_places_b2b",
      label: "Google Maps B2B Discovery (v2.1)",
      status: "ERROR",
      durationMs: Date.now() - started,
      summary: `Google Places returned 0 results due to API error.`,
      metrics: { queriesRun: queries.length, rawPlacesFetched: 0, apiErrors: apiErrors.length },
      errorCode: "GOOGLE_PLACES_API_ERROR",
      errorMessage: apiErrors.join(" | "),
      remediation: "Verify Places API billing & key restrictions in Google Cloud Console.",
      affectedEntityIds: [],
      created: 0,
      updated: 0,
    };
  }

  // Pre-load dismissed (ARCHIVED + REJECTED) entities & GOOGLE_PLACE_ID aliases so re-runs never
  // waste Place Details API calls or resurrect user-disqualified retail shops.
  const rejectedEntities = await prisma.exportEntity.findMany({
    where: {
      countryCode: code,
      status: "ARCHIVED",
      verificationStatus: "REJECTED",
    },
    select: {
      normalizedName: true,
      aliases: {
        where: { keyType: "GOOGLE_PLACE_ID" },
        select: { normalizedValue: true },
      },
    },
  });
  const rejectedPlaceIds = new Set<string>();
  const rejectedNormalizedNames = new Set<string>();
  for (const r of rejectedEntities) {
    if (r.normalizedName) rejectedNormalizedNames.add(r.normalizedName);
    for (const a of r.aliases) {
      if (a.normalizedValue) rejectedPlaceIds.add(a.normalizedValue);
    }
  }

  const seenRootKeys = new Set<string>();
  const now = new Date();
  let droppedClosed = 0;
  let droppedMncOrSalon = 0;
  let droppedRetailOrIngredient = 0;
  let droppedPreviouslyRejected = 0;
  let droppedWrongCountry = 0;
  let droppedDuplicate = 0;
  let created = 0;
  let updated = 0;
  let unchanged = 0;
  let geocodedWithPlaces = 0;
  let processed = 0;
  const affectedEntityIds: string[] = [];
  const details: string[] = [];

  for (const place of rawPlaces) {
    if (processed >= 18) break;
    if (place.business_status === "CLOSED_PERMANENTLY") {
      droppedClosed += 1;
      continue;
    }
    const companyName = (place.name || "").trim();
    const normCompanyName = normalizeEntityName(companyName);
    if (
      (place.place_id && rejectedPlaceIds.has(place.place_id.trim())) ||
      (normCompanyName && rejectedNormalizedNames.has(normCompanyName))
    ) {
      droppedPreviouslyRejected += 1;
      continue;
    }
    const noiseReason = classifyGooglePlaceNoiseReason(companyName);
    if (noiseReason) {
      if (
        noiseReason === "RETAIL_SHOP_OR_MALL_BRANCH" ||
        noiseReason === "RAW_MATERIAL_FRAGRANCE_HOUSE"
      ) {
        droppedRetailOrIngredient += 1;
      } else {
        droppedMncOrSalon += 1;
      }
      continue;
    }
    if (!isLocationStrictlyInCountry({ targetCountryCode: code, address: place.formatted_address })) {
      droppedWrongCountry += 1;
      continue;
    }

    let phone: string | null = null;
    let rawWebsite: string | null = null;
    let email: string | null = null;

    if (place.place_id) {
      try {
        const detUrl = `https://maps.googleapis.com/maps/api/place/details/json?place_id=${encodeURIComponent(
          place.place_id
        )}&fields=international_phone_number,website&key=${encodeURIComponent(secrets.googlePlacesKey)}`;
        const detRes = await fetch(detUrl, { cache: "no-store" });
        if (detRes.ok) {
          const detJson = (await detRes.json()) as {
            result?: { international_phone_number?: string; website?: string };
          };
          phone = detJson.result?.international_phone_number || null;
          rawWebsite = detJson.result?.website || null;
        }
      } catch {
        // Non-fatal
      }
    }

    if (
      !isLocationStrictlyInCountry({
        targetCountryCode: code,
        address: place.formatted_address,
        phone,
        website: rawWebsite,
      })
    ) {
      droppedWrongCountry += 1;
      continue;
    }

    const rootKey = extractRootCompanyKey(companyName, rawWebsite);
    if (seenRootKeys.has(rootKey)) {
      droppedDuplicate += 1;
      continue;
    }
    seenRootKeys.add(rootKey);

    // Separate corporate website vs social media page (never store facebook.com as rootDomain!)
    const domRes = rawWebsite ? extractRegistrableDomain(rawWebsite) : null;
    let corporateWebsite: string | null = domRes?.domain ? rawWebsite : null;

    if (corporateWebsite) {
      const probe = await probePublicSiteLight(corporateWebsite);
      if (probe.reachable) {
        if (probe.resolvedUrl) {
          const resolvedDom = extractRegistrableDomain(probe.resolvedUrl);
          if (resolvedDom.domain) corporateWebsite = probe.resolvedUrl;
        }
        if (probe.email && !isFreeEmailDomain(probe.email)) {
          email = normalizeEmail(probe.email);
        }
      } else if (probe.statusCode >= 400 || probe.statusCode === 0) {
        corporateWebsite = null;
      }
    }

    const parsedPhone = normalizePhoneE164(phone, code);
    const lat = place.geometry?.location?.lat;
    const lng = place.geometry?.location?.lng;
    const hasValidCoords =
      typeof lat === "number" &&
      typeof lng === "number" &&
      isCoordinateWithinCountry(code, lat, lng);

    const resolveRes = await resolveOrCreateEntity(prisma, {
      countryCode: code,
      canonicalName: companyName,
      sourceTier: "T6_GOOGLE_PLACES",
      sourceLabel: "GOOGLE_PLACES",
      fetchedAt: now,
      website: corporateWebsite,
      phone: parsedPhone?.e164 ?? phone ?? undefined,
      whatsappDigits: parsedPhone?.whatsappDigits ?? undefined,
      generalEmail: email ?? undefined,
      address: place.formatted_address ?? undefined,
      verificationStatus: "UNVERIFIED_AI",
      importExperience: "LIKELY",
      aliases: place.place_id
        ? [{ keyType: "GOOGLE_PLACE_ID", value: place.place_id, sourceType: "GOOGLE_PLACES" }]
        : [],
      source: {
        sourceType: "GOOGLE_PLACES",
        sourceRecordKey: place.place_id ? `gplace:${place.place_id}` : `gplace:${code}:${rootKey}`,
        externalId: place.place_id ?? null,
        rawEntityName: companyName,
        sourceUrl: rawWebsite ?? undefined,
        confidenceScore: 68,
        sourceSnapshotJson: {
          queryUsed: place.queryUsed,
          rating: place.rating ?? null,
          userRatingsTotal: place.user_ratings_total ?? null,
          rawWebsite: rawWebsite ?? null,
          lat: hasValidCoords ? lat : null,
          lng: hasValidCoords ? lng : null,
        },
      },
      enforceCountryConsistency: true,
    });

    if (resolveRes.skippedRejected) {
      droppedPreviouslyRejected += 1;
      continue;
    }

    if (hasValidCoords) {
      await prisma.exportEntity.updateMany({
        where: { id: resolveRes.entityId, latitude: null },
        data: {
          latitude: lat,
          longitude: lng,
          geocodeSource: "GOOGLE_GEOCODE",
          geocodedAt: now,
        },
      });
      geocodedWithPlaces += 1;
    }

    affectedEntityIds.push(resolveRes.entityId);
    processed += 1;

    if (resolveRes.action === "CREATED" || resolveRes.action === "CREATED_CONFLICT_SEPARATE") {
      created += 1;
      if (details.length < 10) {
        details.push(
          `+ ${companyName}${corporateWebsite ? ` (${extractRegistrableDomain(corporateWebsite).domain})` : rawWebsite ? " (social page only)" : " (no website)"}${hasValidCoords ? " · mapped" : ""}`
        );
      }
    } else if (resolveRes.action === "UPDATED") {
      updated += 1;
      if (details.length < 10) details.push(`↻ ${companyName} (updated)`);
    } else {
      unchanged += 1;
    }
  }

  if (affectedEntityIds.length > 0) {
    await recomputeExportEntityRollups(prisma, Array.from(new Set(affectedEntityIds)), { now });
  }

  const totalDropped =
    droppedClosed +
    droppedMncOrSalon +
    droppedRetailOrIngredient +
    droppedPreviouslyRejected +
    droppedWrongCountry +
    droppedDuplicate;
  const status =
    created + updated > 0
      ? apiErrors.length > 0
        ? "WARN"
        : "OK"
      : rawPlaces.length === 0
        ? "WARN"
        : "OK";

  return {
    stepId: "google_places_b2b",
    label: `Google Maps B2B Discovery (${cfg.majorCity}, ${cfg.name})`,
    status,
    durationMs: Date.now() - started,
    summary:
      rawPlaces.length === 0
        ? `0 raw Google Maps results for "${queries[0]}".`
        : `Fetched ${rawPlaces.length} places → ${created} new, ${updated} updated, ${unchanged} existing (${totalDropped} filtered: ${droppedRetailOrIngredient} retail/ingredient, ${droppedPreviouslyRejected} dismissed, ${droppedMncOrSalon} salon/MNC, ${droppedWrongCountry} wrong country, ${droppedDuplicate} dup, ${droppedClosed} closed).`,
    metrics: {
      queriesRun: queries.length,
      rawPlacesFetched: rawPlaces.length,
      created,
      updated,
      unchanged,
      geocodedWithPlaces,
      filteredOut: totalDropped,
      droppedRetailOrIngredient,
      droppedPreviouslyRejected,
    },
    details,
    errorCode: apiErrors.length > 0 ? "PARTIAL_GOOGLE_PLACES_ERROR" : null,
    errorMessage: apiErrors.length > 0 ? apiErrors.join(" | ") : null,
    remediation:
      rawPlaces.length === 0
        ? "Try running the $0 Antigravity Local AI Discovery prompt below, or upload a Customs B/L CSV for this market."
        : null,
    affectedEntityIds,
    created,
    updated,
  };
}

/**
 * Geocodes any active ExportEntity rows in `countryCode` that have an address but missing lat/lng.
 */
export async function runGeocodeMissingForCountry(
  countryCode: string,
  limit = 12
): Promise<CountryRunStepReport> {
  const started = Date.now();
  const code = countryCode.trim().toUpperCase();
  const targets = await prisma.exportEntity.findMany({
    where: {
      countryCode: code,
      status: "ACTIVE",
      verificationStatus: { not: "REJECTED" },
      latitude: null,
      address: { not: null },
    },
    select: {
      id: true,
      countryCode: true,
      canonicalName: true,
      address: true,
      city: true,
    },
    take: limit,
  });

  if (targets.length === 0) {
    return {
      stepId: "geocode_entities",
      label: "Geocode Coordinates & Sea Port Distance",
      status: "SKIPPED",
      durationMs: Date.now() - started,
      summary: "All active companies with addresses already have verified map coordinates.",
      metrics: { checked: 0, geocoded: 0, failed: 0 },
    };
  }

  const now = new Date();
  let geocoded = 0;
  let failed = 0;
  const details: string[] = [];

  for (const t of targets) {
    try {
      const hit = await geocodeExportEntity(
        {
          countryCode: t.countryCode,
          companyName: t.canonicalName,
          address: t.address,
          city: t.city,
        },
        { timeoutMs: 6000 }
      );
      if (hit && isCoordinateWithinCountry(t.countryCode, hit.latitude, hit.longitude)) {
        await prisma.exportEntity.update({
          where: { id: t.id },
          data: {
            latitude: hit.latitude,
            longitude: hit.longitude,
            geocodeSource: hit.geocodeSource,
            geocodedAt: now,
          },
        });
        geocoded += 1;
        if (details.length < 8) {
          details.push(`📍 ${t.canonicalName} (${hit.geocodeSource})`);
        }
      } else {
        failed += 1;
        if (details.length < 8) details.push(`✕ ${t.canonicalName} (no in-country geocode hit)`);
      }
    } catch {
      failed += 1;
    }
  }

  return {
    stepId: "geocode_entities",
    label: "Geocode Coordinates & Sea Port Distance",
    status: geocoded > 0 ? (failed > 0 ? "WARN" : "OK") : "WARN",
    durationMs: Date.now() - started,
    summary: `Geocoded ${geocoded}/${targets.length} companies with real verified coordinates${failed > 0 ? ` (${failed} unresolved)` : ""}.`,
    metrics: { checked: targets.length, geocoded, failed },
    details,
  };
}

/**
 * Schema v2.1 native AI/Heuristic Qualification operating directly on `ExportEntity`
 * (replaces the broken legacy `ExportImporterLead`-only `QUALIFY_TOP` action).
 */
export async function runQualifyEntitiesV2(
  countryCode: string,
  limit = 8
): Promise<CountryRunStepReport & { qualifiedCount: number }> {
  const started = Date.now();
  const code = countryCode.trim().toUpperCase();
  const candidates = await prisma.exportEntity.findMany({
    where: {
      countryCode: code,
      status: "ACTIVE",
      verificationStatus: { not: "REJECTED" },
      qualifiedAt: null,
    },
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
      totalActiveFdaSkus: true,
      totalBlShipments: true,
      carriedBrandsJson: true,
      sources: { select: { sourceType: true }, take: 3 },
    },
    orderBy: [{ website: "desc" }, { baseFitScore: "desc" }],
    take: limit,
  });

  if (candidates.length === 0) {
    return {
      stepId: "qualify_entities_v2",
      label: "Verify & Classify Companies (v2.1)",
      status: "SKIPPED",
      durationMs: Date.now() - started,
      summary: `No unqualified companies remaining in ${code}.`,
      metrics: { checked: 0, qualified: 0, websitesReachable: 0, noWebsiteCount: 0 },
      qualifiedCount: 0,
    };
  }

  const now = new Date();
  let qualified = 0;
  let websitesReachable = 0;
  let websitesBlockedOrDown = 0;
  let noWebsiteCount = 0;
  const affectedIds: string[] = [];
  const details: string[] = [];

  for (const ent of candidates) {
    let websiteText = "";
    let siteNote = "no website (classified from name/address)";
    if (ent.website) {
      const probe = await probePublicSiteLight(ent.website);
      if (probe.reachable && probe.textSample.length > 0) {
        websiteText = probe.textSample;
        websitesReachable += 1;
        siteNote = `HTTP ${probe.statusCode} website audited`;
      } else {
        websitesBlockedOrDown += 1;
        siteNote = probe.statusCode > 0 ? `website HTTP ${probe.statusCode}` : "website unreachable/timeout";
      }
    } else {
      noWebsiteCount += 1;
    }

    const brands = Array.isArray(ent.carriedBrandsJson) ? (ent.carriedBrandsJson as string[]) : [];
    const primarySource = ent.sources[0]?.sourceType || "GOOGLE_PLACES";
    const qual = heuristicQualifyImporter({
      companyName: ent.canonicalName,
      source: primarySource,
      shipmentCount: ent.totalBlShipments || ent.totalActiveFdaSkus || null,
      brands,
      websiteText,
    });

    const mutable: ExportEntityMutableState = {
      countryCode: ent.countryCode,
      canonicalName: ent.canonicalName,
      normalizedName: ent.normalizedName,
      rootDomain: ent.rootDomain,
      verificationStatus: ent.verificationStatus,
      importExperience: ent.importExperience,
      entityRole: ent.entityRole,
      factoryFit: ent.factoryFit,
      obmFit: ent.obmFit,
      oemFit: ent.oemFit,
      website: ent.website,
      phone: ent.phone,
      whatsappDigits: ent.whatsappDigits,
      generalEmail: ent.generalEmail,
      address: ent.address,
      city: ent.city,
      qualificationSummaryTh: ent.qualificationSummaryTh,
      aiOriginsJson: Array.isArray(ent.aiOriginsJson) ? (ent.aiOriginsJson as string[]) : [],
      aiPitchesByProductJson:
        ent.aiPitchesByProductJson &&
        typeof ent.aiPitchesByProductJson === "object" &&
        !Array.isArray(ent.aiPitchesByProductJson)
          ? (ent.aiPitchesByProductJson as Record<string, unknown>)
          : null,
      provenOriginsJson: Array.isArray(ent.provenOriginsJson)
        ? (ent.provenOriginsJson as string[])
        : [],
      fieldProvenanceJson:
        ent.fieldProvenanceJson &&
        typeof ent.fieldProvenanceJson === "object" &&
        !Array.isArray(ent.fieldProvenanceJson)
          ? (ent.fieldProvenanceJson as unknown as FieldProvenanceMap)
          : {},
      lockedFields: ent.lockedFields,
    };

    const aiOriginsIso = mapLegacyOriginsToIso2(qual.carriedOriginCountries);
    const merged = mergeEntityFields(
      mutable,
      {
        entityRole: qual.businessRole,
        factoryFit: qual.factoryFit,
        obmFit: qual.obmFit,
        oemFit: qual.oemFit,
        qualificationSummaryTh: qual.summaryTh,
        ...(aiOriginsIso.length > 0 ? { aiOriginsJson: aiOriginsIso } : {}),
      },
      "T7_AI_AGENT",
      now,
      { sourceLabel: "WEB_QUALIFIER" }
    );

    await prisma.exportEntity.update({
      where: { id: ent.id },
      data: {
        entityRole: merged.merged.entityRole,
        factoryFit: merged.merged.factoryFit,
        obmFit: merged.merged.obmFit,
        oemFit: merged.merged.oemFit,
        qualificationSummaryTh:
          merged.merged.qualificationSummaryTh ?? ent.qualificationSummaryTh,
        aiOriginsJson: (merged.merged.aiOriginsJson ?? []) as Prisma.InputJsonValue,
        fieldProvenanceJson: merged.fieldProvenanceJson as unknown as Prisma.InputJsonValue,
        qualifiedAt: now,
      },
    });

    affectedIds.push(ent.id);
    qualified += 1;
    if (details.length < 10) {
      details.push(
        `✓ ${ent.canonicalName} → ${qual.businessRole} · ${qual.factoryFit} fit (${siteNote})`
      );
    }
  }

  if (affectedIds.length > 0) {
    await recomputeExportEntityRollups(prisma, affectedIds, { now });
  }

  return {
    stepId: "qualify_entities_v2",
    label: "Verify & Classify Companies (v2.1)",
    status: qualified > 0 ? "OK" : "WARN",
    durationMs: Date.now() - started,
    summary: `Classified ${qualified}/${candidates.length} companies (${websitesReachable} websites audited, ${noWebsiteCount} without corporate site, ${websitesBlockedOrDown} unreachable).`,
    metrics: {
      checked: candidates.length,
      qualified,
      websitesReachable,
      noWebsiteCount,
      websitesBlockedOrDown,
    },
    details,
    qualifiedCount: qualified,
  };
}

/**
 * Runs a single manual action OR the full `AUTO_ENRICH` country pipeline on `countryCode`
 * and returns a complete, traceable `CountryPipelineReport` for debugging & transparency.
 */
export async function runCountryEnrichmentPipeline(params: {
  action: string;
  countryCode: string;
  hsCode?: string;
  keyword?: string;
  govAction?: string | null;
}): Promise<{
  report: CountryPipelineReport;
  imported: number;
  qualifiedCount: number;
}> {
  const startedAt = new Date();
  const startedMs = startedAt.getTime();
  const code = params.countryCode.trim().toUpperCase();
  const cfg = getCountryConfig(code);
  const runId = `country_run_${code}_${startedMs}`;

  const beforeImportersCount = await prisma.exportEntity.count({
    where: { countryCode: code, status: "ACTIVE", verificationStatus: { not: "REJECTED" } },
  });

  const steps: CountryRunStepReport[] = [];
  let imported = 0;
  let qualifiedCount = 0;

  const runGovSourceV2 = async (source: "MY_NPRA" | "SG_HSA" | "UK_CH") => {
    const sStart = Date.now();
    try {
      const govRes = await runAllFreeGovSyncs(prisma, {
        sources: source === "SG_HSA" ? ["SG_HSA", "SG_ACRA"] : [source],
      });
      const stepErrors = govRes.errors.map((e) => `${e.provider}: ${e.message}`);
      imported += govRes.newEntities + govRes.updatedEntities;
      steps.push({
        stepId: `gov_${source.toLowerCase()}`,
        label: `Official Gov Registry Sync (${source})`,
        status: stepErrors.length > 0 && govRes.newEntities === 0 ? "ERROR" : stepErrors.length > 0 ? "WARN" : "OK",
        durationMs: Date.now() - sStart,
        summary: `Synced ${source}: +${govRes.newEntities} new entities, ${govRes.updatedEntities} updated, ${govRes.newFdaSkus} FDA SKUs, ${govRes.brandLinksUpserted} Thai brand links.`,
        metrics: {
          newEntities: govRes.newEntities,
          updatedEntities: govRes.updatedEntities,
          fdaSkus: govRes.newFdaSkus,
          brandLinks: govRes.brandLinksUpserted,
          acraEnriched: govRes.acraEnriched,
        },
        errorCode: stepErrors.length > 0 ? "GOV_SYNC_ERROR" : null,
        errorMessage: stepErrors.length > 0 ? stepErrors.join(" | ") : null,
      });
    } catch (err) {
      steps.push({
        stepId: `gov_${source.toLowerCase()}`,
        label: `Official Gov Registry Sync (${source})`,
        status: "ERROR",
        durationMs: Date.now() - sStart,
        summary: `Gov registry sync ${source} failed.`,
        metrics: {},
        errorCode: "GOV_SYNC_EXCEPTION",
        errorMessage: err instanceof Error ? err.message : String(err),
      });
    }
  };

  const runLegacyConnectorWithBridge = async (
    stepId: string,
    label: string,
    fn: () => Promise<{ imported?: number; [key: string]: unknown }>
  ) => {
    const sStart = Date.now();
    try {
      const res = await fn();
      const rawImported = Number(res.imported ?? 0);
      const bridge = await syncLegacyCountryLeadsToEntities(code);
      imported += rawImported;
      steps.push({
        stepId,
        label,
        status: rawImported > 0 || bridge.syncedEntityIds.length > 0 ? "OK" : "WARN",
        durationMs: Date.now() - sStart,
        summary: `Fetched ${rawImported} records → bridged ${bridge.syncedEntityIds.length} to v2.1 ExportEntity (${bridge.metrics.created} new, ${bridge.metrics.updated} updated).`,
        metrics: {
          rawFetched: rawImported,
          v2Created: Number(bridge.metrics.created ?? 0),
          v2Updated: Number(bridge.metrics.updated ?? 0),
        },
        details: bridge.details,
      });
    } catch (err) {
      steps.push({
        stepId,
        label,
        status: "ERROR",
        durationMs: Date.now() - sStart,
        summary: `${label} failed.`,
        metrics: {},
        errorCode: `${stepId.toUpperCase()}_ERROR`,
        errorMessage: err instanceof Error ? err.message : String(err),
      });
    }
  };

  if (params.action === "AUTO_ENRICH") {
    // Step 0: Bridge any stranded legacy leads for this country first
    const legacyBridge = await syncLegacyCountryLeadsToEntities(code);
    if (legacyBridge.status !== "SKIPPED") {
      steps.push(legacyBridge);
      imported += Number(legacyBridge.metrics.created ?? 0);
    }

    // Step 1: Primary discovery (Gov Registry when available, otherwise Google Maps B2B v2.1)
    const gov = params.govAction?.toUpperCase() || null;
    if (gov === "MY_NPRA" || gov === "SG_HSA" || gov === "UK_CH") {
      await runGovSourceV2(gov);
    } else if (gov === "FR_INSEE") {
      await runLegacyConnectorWithBridge("fr_insee", "France INSEE Registry Sync", () =>
        syncFranceInseeImporters()
      );
    } else if (gov === "NO_BRREG") {
      await runLegacyConnectorWithBridge("no_brreg", "Norway Brønnøysund Registry Sync", () =>
        syncNorwayBrregImporters()
      );
    } else if (gov === "FI_PRH") {
      await runLegacyConnectorWithBridge("fi_prh", "Finland PRH Registry Sync", () =>
        syncFinlandPrhImporters()
      );
    } else {
      const gRes = await runGooglePlacesDiscoveryV2({
        countryCode: code,
        hsCode: params.hsCode,
        keyword: params.keyword,
      });
      steps.push(gRes);
      imported += gRes.created + gRes.updated;
    }

    // Step 2: Geocode any entities missing real coordinates
    const geoStep = await runGeocodeMissingForCountry(code, 20);
    steps.push(geoStep);

    // Step 3: Verify & classify ALL remaining unqualified entities in v2.1 ExportEntity (up to 25/run)
    const qualStep = await runQualifyEntitiesV2(code, 25);
    steps.push(qualStep);
    qualifiedCount = qualStep.qualifiedCount;

    // Step 4: Queue top corporate-site companies for Manual $0 Local Antigravity Deep Research
    const qStart = Date.now();
    const priorityEpoch = new Date(0);
    const queueCandidates = await prisma.exportEntity.findMany({
      where: {
        countryCode: code,
        status: "ACTIVE",
        verificationStatus: { not: "REJECTED" },
        OR: [{ nextResearchAfter: null }, { nextResearchAfter: { gt: priorityEpoch } }],
      },
      select: { id: true, canonicalName: true, website: true },
      orderBy: [{ website: "desc" }, { baseFitScore: "desc" }],
      take: 3,
    });
    if (queueCandidates.length > 0) {
      await prisma.exportEntity.updateMany({
        where: { id: { in: queueCandidates.map((c) => c.id) } },
        data: { nextResearchAfter: priorityEpoch },
      });
    }
    steps.push({
      stepId: "queue_local_ai_cron",
      label: "Queue Top Candidates for Manual $0 AI Deep Research",
      status: queueCandidates.length > 0 ? "OK" : "SKIPPED",
      durationMs: Date.now() - qStart,
      summary:
        queueCandidates.length > 0
          ? `Queued ${queueCandidates.length} top companies for Manual $0 AI Deep Research (no background cron — click Copy AI Prompt below to run · est. ~3–5 min).`
          : "Top companies in this country are already queued for Manual $0 AI Deep Research.",
      metrics: { queuedForLocalAi: queueCandidates.length },
      details: queueCandidates.map(
        (c) => `⏱ ${c.canonicalName}${c.website ? ` (${c.website})` : " (search_web research)"}`
      ),
    });
  } else if (params.action === "GOOGLE_PLACES") {
    const legacyBridge = await syncLegacyCountryLeadsToEntities(code);
    if (legacyBridge.status !== "SKIPPED" && Number(legacyBridge.metrics.created ?? 0) > 0) {
      steps.push(legacyBridge);
    }
    const gRes = await runGooglePlacesDiscoveryV2({
      countryCode: code,
      hsCode: params.hsCode,
      keyword: params.keyword,
    });
    steps.push(gRes);
    imported = gRes.created + gRes.updated;
    const geoStep = await runGeocodeMissingForCountry(code, 8);
    if (geoStep.status !== "SKIPPED") steps.push(geoStep);
  } else if (params.action === "QUALIFY_TOP") {
    const qualStep = await runQualifyEntitiesV2(code, 8);
    steps.push(qualStep);
    qualifiedCount = qualStep.qualifiedCount;
    imported = qualStep.qualifiedCount;
  } else if (params.action === "MY_NPRA" || params.action === "SG_HSA" || params.action === "UK_CH") {
    await runGovSourceV2(params.action);
  } else if (params.action === "FR_INSEE") {
    await runLegacyConnectorWithBridge("fr_insee", "France INSEE Registry Sync", () =>
      syncFranceInseeImporters()
    );
  } else if (params.action === "NO_BRREG") {
    await runLegacyConnectorWithBridge("no_brreg", "Norway Brønnøysund Registry Sync", () =>
      syncNorwayBrregImporters()
    );
  } else if (params.action === "FI_PRH") {
    await runLegacyConnectorWithBridge("fi_prh", "Finland PRH Registry Sync", () =>
      syncFinlandPrhImporters()
    );
  } else if (params.action === "ID_BPOM") {
    await runLegacyConnectorWithBridge("id_bpom", "Indonesia BPOM Registry Sync", () =>
      syncApifyRegistryImporters({ countryCode: "ID", keyword: params.keyword })
    );
  } else if (params.action === "NG_NAFDAC") {
    await runLegacyConnectorWithBridge("ng_nafdac", "Nigeria NAFDAC Registry Sync", () =>
      syncApifyRegistryImporters({ countryCode: "NG", keyword: params.keyword })
    );
  } else if (params.action === "SERP_DISTRIBUTOR") {
    await runLegacyConnectorWithBridge("serp_distributor", "Web B2B Distributor Search (SerpApi)", () =>
      discoverTradeDistributorsViaSerpApi({ countryCode: code, hsCode: params.hsCode })
    );
  } else if (params.action === "BL_API") {
    await runLegacyConnectorWithBridge("bl_api", "Bill of Lading REST API Sync", () =>
      fetchBillOfLadingApiImporters({ countryCode: code, hsCode: params.hsCode || "3305" })
    );
  } else if (params.action === "TH_MOC") {
    await runLegacyConnectorWithBridge("th_moc", "Thailand MOC Exporter Registry", () =>
      syncThaiMocExporters(params.keyword || "cosmetic")
    );
  }

  const afterImportersCount = await prisma.exportEntity.count({
    where: { countryCode: code, status: "ACTIVE", verificationStatus: { not: "REJECTED" } },
  });

  const hasError = steps.some((s) => s.status === "ERROR");
  const hasOk = steps.some((s) => s.status === "OK");
  const overallStatus = hasError ? (hasOk ? "PARTIAL" : "ERROR") : "OK";
  const finishedAt = new Date();

  const report: CountryPipelineReport = {
    runId,
    countryCode: code,
    countryName: cfg.name,
    mode: params.action,
    startedAt: startedAt.toISOString(),
    finishedAt: finishedAt.toISOString(),
    totalDurationMs: finishedAt.getTime() - startedMs,
    overallStatus,
    beforeImportersCount,
    afterImportersCount,
    netNewImporters: afterImportersCount - beforeImportersCount,
    steps,
    localCronCommand: buildSingleCountryAntigravityPrompt(code, cfg.name),
  };

  return { report, imported, qualifiedCount };
}
