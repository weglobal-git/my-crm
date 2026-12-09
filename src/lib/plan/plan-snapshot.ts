import "server-only";

import { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import {
  CORE_MOC_HS_CODES,
  EXPORT_HS_OPTIONS,
  getCountryConfig,
  getCountryDisplayName,
  getRelatedHsCodesForImporters,
  inferMarketHsForProduct,
  matchesHsFilter,
  normalizeCountryCode,
  normalizeHs6,
  type MarketPlatform,
} from "./constants";
import { getMaskedExportApiConfig, type MaskedExportApiConfig } from "./config";
import {
  extractBrandStemKey,
  extractRootCompanyKey,
  isLocationStrictlyInCountry as isLegacyLocationStrictlyInCountry,
  isNonTargetMncOrNoise as isLegacyNonTargetMncOrNoise,
} from "./importer-connectors";
import { computeRequestHash } from "./core/api-cache-lease";
import { extractThaiBrandsFromText, normalizeBrandKey } from "./core/brand-normalizer";
import { formatIsoDateUtc } from "./core/date-parser";
import {
  isLocationStrictlyInCountry,
  isNonTargetMncOrNoise,
} from "./core/entity-normalizer";
import { resolveActiveEntityId } from "./core/entity-resolver";
import {
  getSourceTrustTierForProvider,
  SOURCE_TRUST_RANK,
} from "./core/survivorship-merger";
import type { ImporterBusinessRole, ImporterQualification } from "./importer-qualifier";
import {
  calculateReverseExWork,
  computeRobustMedian,
  computeUnitsPerContainer,
  EXPORT_CHANNEL_PRESETS,
  getDefaultChannelPresetForCountry,
} from "./pricing-waterfall";
import {
  isAmazonSponsoredOrSalonKit,
  isCategoryOrJunkListing,
  isDropshipperNoise,
  isWrongCategoryOrMiniForHs,
} from "./searchapi-client";

export interface ExportPlanFilters {
  year?: number;
  month?: number;
  hsCode?: string;
  country?: string | null;
  platform?: MarketPlatform;
  productId?: string | null;
}

export interface ExportCountryRadarRow {
  countryCode: string;
  countryName: string;
  countryNameTh: string;
  thExportYtdThb: number;
  thExportPrevYtdThb: number;
  yoyGrowthPct: number | null;
  thExportMonthThb: number;
  thExportYtdUsd: number;
  thExportTons: number;
  avgThbPerKg: number | null;
  crmWonYtdThb: number;
  crmOpenThb: number;
  crmCompaniesCount: number;
  importerLeadsCount: number;
  marketListingsCount: number;
  whiteSpaceScore: number;
  riskLevel: "LOW" | "MEDIUM" | "HIGH";
  riskTags: string[];
  regSummary: string;
}

export interface ExportCatalogProductDto {
  id: string;
  name: string;
  brand: string | null;
  category: string | null;
  hsCode: string | null;
  hs6: string | null;
  primaryMarketHs6: string;
  relatedHs6: string[];
  imageUrl: string | null;
  formula: string | null;
  price: number | null;
  productCost: number | null;
  netWeight: number | null;
  cbm: number | null;
  cartonQuantity: number | null;
  thbPerKg: number | null;
  unitsPer20ft: number;
}

export interface FmRd03Spec {
  rinseType?: "RINSE_OFF" | "LEAVE_ON";
  exportCountry?: string;
  usageArea?: string;
  colorSpec?: string;
  fragranceSpec?: string;
  netWeightSpec?: string;
  estimatedSalesPlan?: string;
  estimatedPoSpec?: string;
  desiredCharacteristics?: string;
  targetCostPerUnitThb?: number | null;
  raLegalRequired?: boolean;
  raLegalNotes?: string;
}

export interface ImporterDecisionMaker {
  name: string;
  title: string;
  linkedinUrl: string;
  snippet?: string;
}

export interface LinkedBrandImporter {
  id: string;
  companyName: string;
  evidenceType: string;
  confidenceScore: number;
  skuCount: number;
  verificationStatus: string;
}

export interface ExportImporterPrimaryContact {
  fullName: string | null;
  jobTitle: string | null;
  email: string | null;
  emailStatus: string;
  linkedinUrl: string | null;
}

export interface ExportImporterContactDto {
  id: string;
  contactType: string; // "PERSON" | "ROLE_INBOX"
  fullName: string | null;
  jobTitle: string | null;
  department: string | null;
  email: string | null;
  emailStatus: string;
  phone: string | null;
  whatsappDigits: string | null;
  linkedinUrl: string | null;
  sourceProvider: string;
}

export interface ExportImporterLatestResearchDto {
  id: string;
  researchType: string;
  sourceChannel: string;
  summary: string;
  reviewStatus: string;
  citations: Array<{ title?: string | null; url: string }>;
  createdAt: string;
}

export type ExportImporterDeepResearchStatus = "IDLE" | "QUEUED" | "IN_FLIGHT" | "DONE";

export interface ExportImporterItem {
  id: string;
  countryCode: string;
  hsCode: string | null;
  companyName: string;
  source: string;
  shipmentCount: number | null;
  avgShipmentUsd: number | null;
  totalValueUsd: number | null;
  totalWeightKg: number | null;
  brandsOrProducts: string[];
  topSuppliers: string[];
  address: string | null;
  latitude: number | null;
  longitude: number | null;
  geocodeSource: string | null;
  phone: string | null;
  whatsappDigits: string | null;
  website: string | null;
  email: string | null;
  lastActiveDate: string | null;
  fitScore: number;
  decisionMakers: ImporterDecisionMaker[];
  contacts: ExportImporterContactDto[];
  deepResearchStatus: ExportImporterDeepResearchStatus;
  latestResearch: ExportImporterLatestResearchDto | null;
  qualification: ImporterQualification | null;
  hsCounts: Record<string, number> | null;
  aiAnalysis: Record<string, unknown> | null;
  crmCompanyId: string | null;
  // Schema v2.1 enrichment metadata (additive & backward-compatible)
  verificationStatus?: string;
  importExperience?: string;
  totalFdaSkus?: number;
  totalBlShipments24m?: number;
  totalBlValueUsd24m?: number | null;
  contactsCount?: number;
  primaryContact?: ExportImporterPrimaryContact | null;
}

export interface ExportPlanSnapshot {
  period: {
    year: number;
    month: number;
    availablePeriods: Array<{ year: number; month: number }>;
    lastSyncedAt: string | null;
  };
  filters: {
    hsCode: string;
    hsCodes: string[];
    country: string | null;
    countries: string[];
    platform: MarketPlatform;
  };
  kpis: {
    totalThExportYtdThb: number;
    yoyGrowthPct: number | null;
    avgThbPerKg: number | null;
    sbCrmWonYtdThb: number;
    sbCrmOpenThb: number;
    whiteSpaceCountriesCount: number;
    totalImporterLeads: number;
    totalBestsellers: number;
    totalRdBriefs: number;
  };
  pendingReviewCount: number;
  countries: ExportCountryRadarRow[];
  allProducts: ExportCatalogProductDto[];
  catalogProducts: ExportCatalogProductDto[];
  selectedCountryConfig: ReturnType<typeof getCountryConfig> | null;
  priceFitSummary: {
    medianShelfThb: number | null;
    minShelfThb: number | null;
    maxShelfThb: number | null;
    mocAvgThbPerKg: number | null;
    maxFobThb: number | null;
    targetExWorkThb: number | null;
    targetFactoryCostThb: number | null;
  };
  listings: Array<{
    id: string;
    countryCode: string;
    hsCode: string;
    platform: string;
    query: string;
    title: string;
    brand: string | null;
    normalizedBrand: string | null;
    seller: string | null;
    priceLocal: number | null;
    currency: string | null;
    priceThb: number | null;
    itemsSold: number | null;
    rating: number | null;
    reviews: number | null;
    thumbnailUrl: string | null;
    productUrl: string | null;
    adActiveDays: number | null;
    snippet: string | null;
    fetchedAt: string;
    linkedImporters: LinkedBrandImporter[];
  }>;
  rdBriefs: Array<{
    id: string;
    countryCode: string;
    hsCode: string;
    track: string;
    title: string;
    conceptSummary: string;
    heroIngredients: string | null;
    packSizeSpec: string | null;
    shelfPriceMinThb: number | null;
    shelfPriceMaxThb: number | null;
    maxFobThb: number | null;
    targetFactoryCostThb: number | null;
    painPoints: string[];
    fmRd03: FmRd03Spec | null;
    regulatoryNotes: string | null;
    closestCatalogProduct: string | null;
    status: string;
    createdAt: string;
  }>;
  importers: ExportImporterItem[];
  apiStatus: MaskedExportApiConfig;
}

/**
 * Shared Entity Resolver for `/api/plan/importers/[id]/*` routes (Schema v2.1 + LEGACY_LEAD_ID fallback).
 * Resolves direct `ExportEntity.id` OR `ExportEntityAlias(keyType="LEGACY_LEAD_ID")`, then traverses
 * `mergedIntoEntityId` to the canonical `ACTIVE` root entity. Uses explicit `select` (zero JSONB blobs).
 */
export const RESOLVED_IMPORTER_ENTITY_SELECT = {
  id: true,
  countryCode: true,
  canonicalName: true,
  normalizedName: true,
  rootDomain: true,
  status: true,
  verificationStatus: true,
  importExperience: true,
  entityRole: true,
  factoryFit: true,
  obmFit: true,
  oemFit: true,
  baseFitScore: true,
  website: true,
  phone: true,
  whatsappDigits: true,
  generalEmail: true,
  address: true,
  city: true,
  latitude: true,
  longitude: true,
  geocodeSource: true,
  geocodedAt: true,
  primaryHs6: true,
  carriedBrandsJson: true,
  provenOriginsJson: true,
  aiOriginsJson: true,
  topThaiSuppliersJson: true,
  totalActiveFdaSkus: true,
  totalBlShipments24m: true,
  totalBlValueUsd24m: true,
  totalBlShipments: true,
  totalBlValueUsd: true,
  avgValuedShipmentUsd: true,
  totalWeightKg: true,
  lastFdaDate: true,
  lastShipmentDate: true,
  qualificationSummaryTh: true,
  aiPitchesByProductJson: true,
  qualifiedAt: true,
  enrichedAt: true,
  fieldProvenanceJson: true,
  lockedFields: true,
  websiteFailCount: true,
  crmCompanyId: true,
  sources: {
    select: { sourceType: true, confidenceScore: true },
    orderBy: { confidenceScore: "desc" as const },
    take: 5,
  },
} satisfies Prisma.ExportEntitySelect;

export type ResolvedImporterEntity = Prisma.ExportEntityGetPayload<{
  select: typeof RESOLVED_IMPORTER_ENTITY_SELECT;
}>;

export const EXPORT_ENTITY_SNAPSHOT_SELECT = {
  id: true,
  countryCode: true,
  canonicalName: true,
  normalizedName: true,
  rootDomain: true,
  brandStemKey: true,
  verificationStatus: true,
  importExperience: true,
  entityRole: true,
  factoryFit: true,
  obmFit: true,
  oemFit: true,
  baseFitScore: true,
  website: true,
  phone: true,
  whatsappDigits: true,
  generalEmail: true,
  address: true,
  latitude: true,
  longitude: true,
  geocodeSource: true,
  primaryHs6: true,
  fdaHsCountsJson: true,
  blHsCountsJson: true,
  carriedBrandsJson: true,
  provenOriginsJson: true,
  aiOriginsJson: true,
  topThaiSuppliersJson: true,
  totalActiveFdaSkus: true,
  totalBlShipments24m: true,
  totalBlValueUsd24m: true,
  totalBlShipments: true,
  totalBlValueUsd: true,
  avgValuedShipmentUsd: true,
  totalWeightKg: true,
  lastFdaDate: true,
  lastShipmentDate: true,
  qualificationSummaryTh: true,
  aiPitchesByProductJson: true,
  qualifiedAt: true,
  nextResearchAfter: true,
  crmCompanyId: true,
  sources: {
    select: { sourceType: true, confidenceScore: true },
    orderBy: { confidenceScore: "desc" as const },
    take: 5,
  },
  contacts: {
    where: { employmentStatus: { not: "DEPARTED" } },
    select: {
      id: true,
      contactType: true,
      fullName: true,
      jobTitle: true,
      department: true,
      email: true,
      emailStatus: true,
      phone: true,
      whatsappDigits: true,
      linkedinUrl: true,
      sourceProvider: true,
      confidence: true,
      createdAt: true,
    },
    orderBy: [{ contactType: "asc" as const }, { confidence: "desc" as const }, { createdAt: "asc" as const }],
    take: 40,
  },
} satisfies Prisma.ExportEntitySelect;

type SnapshotEntityRow = Prisma.ExportEntityGetPayload<{
  select: typeof EXPORT_ENTITY_SNAPSHOT_SELECT;
}>;

const ALL_COUNTRIES_PER_COUNTRY_LIMIT = 45;

async function fetchBalancedExportEntities(countryCodes: string[]): Promise<SnapshotEntityRow[]> {
  if (countryCodes.length > 0) {
    return prisma.exportEntity.findMany({
      where: {
        status: "ACTIVE",
        verificationStatus: { not: "REJECTED" },
        countryCode: { in: countryCodes },
      },
      select: EXPORT_ENTITY_SNAPSHOT_SELECT,
      orderBy: [
        { baseFitScore: "desc" },
        { totalBlValueUsd24m: "desc" },
        { totalActiveFdaSkus: "desc" },
        { updatedAt: "desc" },
      ],
      take: Math.max(250, countryCodes.length * 100),
    });
  }

  // Balanced per-country selection via window function so high-volume MY/SG gov registries
  // never crowd out PH/VN/ID/AE/SA/GB/JP/FR/NO/FI drawers when country=ALL!
  const rankedRows = await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    SELECT "id"
    FROM (
      SELECT
        "id",
        ROW_NUMBER() OVER (
          PARTITION BY "countryCode"
          ORDER BY "baseFitScore" DESC, "totalBlValueUsd24m" DESC, "totalActiveFdaSkus" DESC, "updatedAt" DESC
        ) AS rn
      FROM "ExportEntity"
      WHERE "status" = 'ACTIVE' AND "verificationStatus" != 'REJECTED'
    ) ranked
    WHERE ranked.rn <= ${ALL_COUNTRIES_PER_COUNTRY_LIMIT}
  `);

  const ids = rankedRows.map((r) => r.id);
  if (ids.length === 0) return [];

  return prisma.exportEntity.findMany({
    where: { id: { in: ids } },
    select: EXPORT_ENTITY_SNAPSHOT_SELECT,
    orderBy: [
      { baseFitScore: "desc" },
      { totalBlValueUsd24m: "desc" },
      { totalActiveFdaSkus: "desc" },
      { updatedAt: "desc" },
    ],
  });
}

export async function resolveImporterEntityById(
  rawId: string
): Promise<ResolvedImporterEntity | null> {
  const id = (rawId || "").trim();
  if (!id) return null;

  let candidateId: string | null = null;

  const direct = await prisma.exportEntity.findUnique({
    where: { id },
    select: { id: true },
  });
  if (direct) {
    candidateId = direct.id;
  } else {
    const legacyAlias = await prisma.exportEntityAlias.findFirst({
      where: {
        keyType: "LEGACY_LEAD_ID",
        normalizedValue: id,
      },
      select: { entityId: true },
    });
    if (legacyAlias) {
      candidateId = legacyAlias.entityId;
    }
  }

  if (!candidateId) return null;

  const activeId = await resolveActiveEntityId(prisma, candidateId);
  if (!activeId) return null;

  return prisma.exportEntity.findUnique({
    where: { id: activeId },
    select: RESOLVED_IMPORTER_ENTITY_SELECT,
  });
}

/**
 * Picks the highest-trust sourceType from `ExportEntitySource[]` for badge display & multi-category routing.
 */
export function pickPrimarySourceType(
  sources: Array<{ sourceType: string; confidenceScore?: number }>,
  verificationStatus: string
): string {
  if (sources.length > 0) {
    let best = sources[0];
    let bestRank = SOURCE_TRUST_RANK[getSourceTrustTierForProvider(best.sourceType)];
    for (let i = 1; i < sources.length; i++) {
      const s = sources[i];
      const rank = SOURCE_TRUST_RANK[getSourceTrustTierForProvider(s.sourceType)];
      if (
        rank > bestRank ||
        (rank === bestRank && (s.confidenceScore ?? 0) > (best.confidenceScore ?? 0))
      ) {
        best = s;
        bestRank = rank;
      }
    }
    return best.sourceType;
  }
  if (verificationStatus === "VERIFIED_GOV") return "GOV_REGISTRY";
  if (verificationStatus === "VERIFIED_BL") return "BL_CSV";
  return "AI_RESEARCH";
}

const EVIDENCE_STRENGTH_RANK: Readonly<Record<string, number>> = {
  FDA_SKU_EXACT: 6,
  FDA_BRAND_ACTIVE: 5,
  BL_BRAND_RECENT: 4,
  SELLER_MATCH: 3,
  AI_RESEARCH_CITED: 2,
  FDA_EXPIRED: 1,
};

const MULTI_CATEGORY_DISTRIBUTOR_SOURCES = new Set([
  "GOOGLE_PLACES",
  "SERP_DISTRIBUTOR",
  "FR_INSEE",
  "NO_BRREG",
  "FI_PRH",
  "UK_CH",
  "SG_ACRA",
  "AU_ABR",
  "JP_NTA",
  "AI_RESEARCH",
  "ANTIGRAVITY_LOCAL_AGENT",
]);

const VALID_BUSINESS_ROLES = new Set<ImporterBusinessRole>([
  "IMPORTER_DISTRIBUTOR",
  "RETAIL_CHAIN",
  "WHOLESALER",
  "SALON_EQUIPMENT",
  "BRAND_OWNER",
  "UNCLEAR",
]);

function parseHsCountJson(raw: unknown): Record<string, number> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const n = Number(v);
    if (Number.isFinite(n) && n > 0) {
      out[k] = Math.round(n);
    }
  }
  return out;
}

function mergeHsCounts(
  fdaCounts: Record<string, number>,
  blCounts: Record<string, number>
): Record<string, number> | null {
  const merged: Record<string, number> = { ...fdaCounts };
  for (const [hs, count] of Object.entries(blCounts)) {
    merged[hs] = (merged[hs] || 0) + count;
  }
  return Object.keys(merged).length > 0 ? merged : null;
}

const PRIORITY_RESEARCH_CUTOFF_MS = Date.UTC(1971, 0, 1);

const DEEP_RESEARCH_DONE_TYPES = new Set([
  "DEEP_COMPANY_RESEARCH",
  "WEBSITE_DEEP_AUDIT",
]);

function contactTypeSortRank(contactType: string): number {
  if (contactType === "PERSON") return 0;
  if (contactType === "ROLE_INBOX") return 1;
  return 2;
}

function emailStatusSortRank(emailStatus: string): number {
  if (emailStatus === "VERIFIED") return 0;
  if (emailStatus === "CATCH_ALL") return 1;
  if (emailStatus === "UNVERIFIED") return 2;
  return 3;
}

function parseResearchCitations(raw: unknown): Array<{ title?: string | null; url: string }> {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: Array<{ title?: string | null; url: string }> = [];
  for (const item of raw) {
    let url = "";
    let title: string | null = null;
    if (typeof item === "string") {
      url = item.trim();
    } else if (item && typeof item === "object" && !Array.isArray(item)) {
      const obj = item as Record<string, unknown>;
      if (typeof obj.url === "string") url = obj.url.trim();
      if (typeof obj.title === "string" && obj.title.trim()) {
        title = obj.title.trim();
      }
    }
    if (!url || !/^https?:\/\//i.test(url) || seen.has(url)) continue;
    seen.add(url);
    out.push({ title, url });
    if (out.length >= 10) break;
  }
  return out;
}

function deriveDeepResearchStatus(args: {
  nextResearchAfter: Date | null;
  cacheEntry?: {
    status: string;
    lockExpiresAt: Date | null;
    expiresAt: Date;
  } | null;
  hasDeepResearchArtifact: boolean;
  nowMs: number;
}): ExportImporterDeepResearchStatus {
  if (
    args.cacheEntry &&
    args.cacheEntry.status === "IN_FLIGHT" &&
    args.cacheEntry.lockExpiresAt &&
    args.cacheEntry.lockExpiresAt.getTime() > args.nowMs
  ) {
    return "IN_FLIGHT";
  }

  const isEntityPriorityQueued =
    args.nextResearchAfter !== null &&
    args.nextResearchAfter.getTime() <= PRIORITY_RESEARCH_CUTOFF_MS;
  const isCachePriorityQueued =
    Boolean(args.cacheEntry) &&
    args.cacheEntry!.status === "EMPTY" &&
    args.cacheEntry!.expiresAt.getTime() <= PRIORITY_RESEARCH_CUTOFF_MS;

  if (isEntityPriorityQueued || (isCachePriorityQueued && args.nextResearchAfter === null)) {
    return "QUEUED";
  }

  if (args.hasDeepResearchArtifact) {
    return "DONE";
  }

  return "IDLE";
}

function parseStringArray(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((item) => String(item || "").trim()).filter(Boolean);
}

function formatOriginLabel(codeOrName: string): string {
  const upper = codeOrName.trim().toUpperCase();
  if (upper.length === 2) {
    return getCountryDisplayName(upper);
  }
  return codeOrName.trim();
}

function mapEntityToQualification(entity: {
  verificationStatus: string;
  importExperience: string;
  entityRole: string;
  factoryFit: string;
  obmFit: boolean;
  oemFit: boolean;
  provenOriginsJson: unknown;
  aiOriginsJson: unknown;
  carriedBrandsJson: unknown;
  totalActiveFdaSkus: number;
  totalBlShipments: number;
  qualificationSummaryTh: string | null;
  qualifiedAt: Date | null;
}, primarySource: string): ImporterQualification | null {
  const hasVerdict =
    entity.qualifiedAt !== null ||
    Boolean(entity.qualificationSummaryTh?.trim()) ||
    entity.factoryFit !== "UNKNOWN" ||
    entity.verificationStatus === "VERIFIED_GOV" ||
    entity.verificationStatus === "VERIFIED_BL";

  if (!hasVerdict) return null;

  const businessRole: ImporterBusinessRole = VALID_BUSINESS_ROLES.has(
    entity.entityRole as ImporterBusinessRole
  )
    ? (entity.entityRole as ImporterBusinessRole)
    : entity.verificationStatus === "VERIFIED_GOV" || entity.verificationStatus === "VERIFIED_BL"
      ? "IMPORTER_DISTRIBUTOR"
      : "UNCLEAR";

  const importExperience: ImporterQualification["importExperience"] =
    entity.importExperience === "PROVEN_FDA" ||
    entity.importExperience === "PROVEN_BL" ||
    entity.importExperience === "PROVEN_WEB"
      ? "PROVEN"
      : entity.importExperience === "LIKELY"
        ? "LIKELY"
        : "LOW";

  const factoryFit: ImporterQualification["factoryFit"] =
    entity.factoryFit === "HIGH" || entity.factoryFit === "MEDIUM" || entity.factoryFit === "LOW"
      ? entity.factoryFit
      : entity.verificationStatus === "VERIFIED_GOV" || entity.verificationStatus === "VERIFIED_BL"
        ? "HIGH"
        : "MEDIUM";

  const origins = Array.from(
    new Set([
      ...parseStringArray(entity.provenOriginsJson).map(formatOriginLabel),
      ...parseStringArray(entity.aiOriginsJson).map(formatOriginLabel),
    ])
  ).slice(0, 8);

  const carriedBrands = parseStringArray(entity.carriedBrandsJson);
  const skuCount = entity.totalBlShipments || entity.totalActiveFdaSkus || carriedBrands.length;

  const summaryTh =
    entity.qualificationSummaryTh?.trim() ||
    (entity.verificationStatus === "VERIFIED_GOV" || entity.verificationStatus === "VERIFIED_BL"
      ? `ผู้นำเข้าที่ยืนยันจากฐานข้อมูลรัฐ/ศุลกากร (${primarySource}) พบรายการนำเข้า ${skuCount || 1} รายการ พร้อมเจรจาขายระดับโรงงาน`
      : "ผ่านการคัดกรองเบื้องต้นแล้ว");

  const method: ImporterQualification["method"] =
    entity.verificationStatus === "VERIFIED_GOV" || entity.verificationStatus === "VERIFIED_BL"
      ? "GOV_REGISTRY"
      : entity.qualifiedAt
        ? "AI_WEBSITE"
        : "HEURISTIC";

  return {
    businessRole,
    importExperience,
    factoryFit,
    obmFit: Boolean(entity.obmFit),
    oemFit: Boolean(entity.oemFit),
    carriedOriginCountries: origins,
    estimatedBrandCount: carriedBrands.length > 0 ? carriedBrands.length : null,
    summaryTh,
    verifiedAt: (entity.qualifiedAt || new Date()).toISOString(),
    method,
  };
}

function selectActivePitchAnalysis(
  rawPitches: unknown,
  preferredProductId?: string | null
): Record<string, unknown> | null {
  if (!rawPitches || typeof rawPitches !== "object" || Array.isArray(rawPitches)) {
    return null;
  }
  const map = rawPitches as Record<string, unknown>;
  const isValidPitchObj = (val: unknown): val is Record<string, unknown> =>
    Boolean(
      val &&
        typeof val === "object" &&
        !Array.isArray(val) &&
        ("pitchMessage" in (val as Record<string, unknown>) ||
          "profileSummary" in (val as Record<string, unknown>))
    );

  if (preferredProductId && isValidPitchObj(map[preferredProductId])) {
    return map[preferredProductId] as Record<string, unknown>;
  }
  if (isValidPitchObj(map.general)) {
    return map.general as Record<string, unknown>;
  }

  // Legacy flat object fallback or latest SKU entry
  if (isValidPitchObj(map)) {
    return map;
  }
  for (const val of Object.values(map)) {
    if (isValidPitchObj(val)) {
      return val;
    }
  }
  return null;
}

/**
 * Computes read-time HS filter boost on top of filter-independent `ExportEntity.baseFitScore`.
 */
function computeReadTimeFitScore(args: {
  baseFitScore: number;
  primaryHs6: string | null;
  hsCounts: Record<string, number> | null;
  activeHsFilters: string[];
}): number {
  let score = Number.isFinite(args.baseFitScore) ? args.baseFitScore : 30;
  const isAllHs = args.activeHsFilters.length === 0;
  if (isAllHs) {
    return Math.max(0, Math.min(100, Math.round(score)));
  }

  const exactHsSkuCount = args.hsCounts
    ? args.activeHsFilters.reduce((sum, code) => sum + Number(args.hsCounts?.[code] || 0), 0)
    : 0;

  if (exactHsSkuCount > 0) {
    score += 14 + Math.min(8, Math.round(Math.log2(exactHsSkuCount + 1) * 2));
  } else if (args.activeHsFilters.some((code) => matchesHsFilter(args.primaryHs6, code, true))) {
    score += 12;
  } else if (
    args.primaryHs6 &&
    args.activeHsFilters.some((code) =>
      getRelatedHsCodesForImporters(code).some((r) => matchesHsFilter(args.primaryHs6, r, true))
    )
  ) {
    score += 6;
  }

  return Math.max(0, Math.min(100, Math.round(score)));
}

const THAI_BRAND_SIGNAL =
  /\b(carebeau|lolane|mistine|cathy doll|srichand|bio woman|dcash|beauty buffet|snail\s*white|cute press|smooth\s*e|baby bright|citra|khaokho|twin lotus|bennett|madame heng|yoko|a bonne|thailand|thai)\b/i;

function computeLegacyImporterFitScore(imp: {
  companyName?: string;
  source: string;
  hsCode: string | null;
  shipmentCount: number | null;
  totalValueUsd: number | null;
  brands: string[];
  suppliers: string[];
  website: string | null;
  phone: string | null;
  email: string | null;
  decisionMakersCount: number;
  qualification: ImporterQualification | null;
  hsCounts: Record<string, number> | null;
  activeHsFilters: string[];
}): number {
  let score = 15;
  const combinedText = [...imp.brands, ...imp.suppliers].join(" ");
  if (["SG_HSA", "MY_NPRA", "BL_API", "BL_CSV", "ID_BPOM", "NG_NAFDAC"].includes(imp.source)) {
    score += 42;
  } else if (["FR_INSEE", "NO_BRREG", "FI_PRH", "UK_CH"].includes(imp.source)) {
    score += 32;
  } else if (imp.source === "GOOGLE_PLACES") {
    score += 28;
  } else if (imp.source === "SERP_DISTRIBUTOR") {
    score += 22;
  } else if (imp.source === "ECOM_SELLER") {
    score += 8;
  } else {
    score += 14;
  }
  if (THAI_BRAND_SIGNAL.test(combinedText) && imp.source !== "ECOM_SELLER") {
    score += 6;
  }

  if (imp.companyName) {
    const isB2b =
      /\b(wholesale|wholesaler|distributor|distribution|importer|importers|trading|international|company|co\.|corp|inc\.|llc|l\.l\.c|sdn|bhd|pte|ltd|tnhh|jsc|group|supply|supplies|as\b|oy\b|sas\b|sarl\b)\b/i.test(
        imp.companyName
      );
    const isSmallRetail = /\b(shop|store)\b/i.test(imp.companyName) && !isB2b;
    const isGenericSeoPin = /^mỹ\s+phẩm\s+nhập\s+khẩu/i.test(imp.companyName.trim()) && !isB2b;
    if (isGenericSeoPin) score -= 6;
    else if (isB2b) score += 4;
    else if (isSmallRetail) score -= 4;
  }

  const isAllHs = imp.activeHsFilters.length === 0;
  const exactHsSkuCount =
    !isAllHs && imp.hsCounts
      ? imp.activeHsFilters.reduce((sum, code) => sum + Number(imp.hsCounts?.[code] || 0), 0)
      : 0;
  if (exactHsSkuCount > 0) {
    score += 14 + Math.min(8, Math.round(Math.log2(exactHsSkuCount + 1) * 2));
  } else if (
    isAllHs ||
    imp.activeHsFilters.some((code) => matchesHsFilter(imp.hsCode, code, true))
  ) {
    score += 15;
  } else if (
    imp.hsCode &&
    imp.activeHsFilters.some((code) =>
      getRelatedHsCodesForImporters(code).some((r) => matchesHsFilter(imp.hsCode, r, true))
    )
  ) {
    score += 10;
  }

  if ((imp.totalValueUsd && imp.totalValueUsd >= 50_000) || (imp.shipmentCount && imp.shipmentCount >= 5)) {
    score += 10;
  } else if (imp.shipmentCount && imp.shipmentCount >= 2) {
    score += 5;
  }

  if (imp.qualification) {
    if (imp.qualification.businessRole === "SALON_EQUIPMENT") {
      score -= 35;
    } else {
      if (imp.qualification.factoryFit === "HIGH") score += 10;
      else if (imp.qualification.factoryFit === "LOW") score -= 12;
      if (imp.qualification.importExperience === "PROVEN") score += 6;
    }
  }

  let contactPts = 0;
  if (imp.website) {
    const isSocialOnly = /(facebook\.com|instagram\.com|shope\.ee)/i.test(imp.website);
    contactPts += isSocialOnly ? 2 : 6;
  }
  if (imp.phone) contactPts += 6;
  if (imp.email) contactPts += 4;
  if (imp.decisionMakersCount > 0) contactPts += 4;
  score += Math.min(18, contactPts);

  return Math.max(0, Math.min(100, score));
}

const NONE_SENTINEL = "__NONE__";

function parseMultiHsParam(raw?: string | null): { isAll: boolean; isNone: boolean; codes: string[] } {
  if (!raw) return { isAll: true, isNone: false, codes: [] };
  const trimmed = raw.trim().toUpperCase();
  if (!trimmed || trimmed === "ALL") return { isAll: true, isNone: false, codes: [] };
  if (trimmed === NONE_SENTINEL || trimmed === "NONE") return { isAll: false, isNone: true, codes: [] };
  const parts = trimmed
    .split(",")
    .map((s) => s.replace(/[^0-9A-Z]/g, ""))
    .filter((s) => s.length >= 4 && s !== "ALL");
  if (parts.length === 0) return { isAll: true, isNone: false, codes: [] };
  return { isAll: false, isNone: false, codes: Array.from(new Set(parts)) };
}

function parseMultiCountryParam(raw?: string | null): { isAll: boolean; isNone: boolean; codes: string[] } {
  if (!raw) return { isAll: true, isNone: false, codes: [] };
  const trimmed = raw.trim().toUpperCase();
  if (!trimmed || trimmed === "ALL") return { isAll: true, isNone: false, codes: [] };
  if (trimmed === NONE_SENTINEL || trimmed === "NONE") return { isAll: false, isNone: true, codes: [] };
  const parts = trimmed
    .split(",")
    .map((s) => s.replace(/[^A-Z]/g, ""))
    .filter((s) => s.length === 2);
  if (parts.length === 0) return { isAll: true, isNone: false, codes: [] };
  return { isAll: false, isNone: false, codes: Array.from(new Set(parts)) };
}

function resolveMocHsCodeFilter(hsCodes: string[]): string[] {
  if (hsCodes.length === 0) return [...CORE_MOC_HS_CODES];
  const out = new Set<string>();
  for (const code of hsCodes) {
    if (code.length === 6) {
      out.add(code);
    } else if (code.length === 4) {
      const children = EXPORT_HS_OPTIONS.filter((o) => o.parentHs4 === code).map((o) => o.code);
      if (children.length > 0) children.forEach((c) => out.add(c));
      else out.add(code);
    } else {
      out.add(code);
    }
  }
  return Array.from(out);
}

export async function getExportPlanSnapshot(rawFilters?: ExportPlanFilters): Promise<ExportPlanSnapshot> {
  const hsParsed = parseMultiHsParam(rawFilters?.hsCode);
  const countryParsed = parseMultiCountryParam(rawFilters?.country);
  const hsCodesState = hsParsed.isNone ? [NONE_SENTINEL] : hsParsed.codes;
  const primaryHsCode = hsParsed.codes[0] || (hsParsed.isNone ? NONE_SENTINEL : "ALL");
  const countriesState = countryParsed.isNone ? [NONE_SENTINEL] : countryParsed.codes;
  const primaryCountry = countryParsed.codes[0] || null;
  const platform: MarketPlatform = rawFilters?.platform || "ALL";

  // 1. Discover available synced periods (prefer periods having our 6-digit core codes)
  const distinctPeriods = await prisma.exportMocStat.groupBy({
    by: ["year", "month"],
    where: { hsCode: { in: [...CORE_MOC_HS_CODES] } },
    orderBy: [{ year: "desc" }, { month: "desc" }],
    take: 18,
  });

  const fallbackPeriods =
    distinctPeriods.length > 0
      ? distinctPeriods
      : await prisma.exportMocStat.groupBy({
          by: ["year", "month"],
          orderBy: [{ year: "desc" }, { month: "desc" }],
          take: 18,
        });

  const latestPeriod = fallbackPeriods[0] || {
    year: new Date().getFullYear(),
    month: Math.max(1, new Date().getMonth()),
  };
  const year = rawFilters?.year || latestPeriod.year;
  const month = rawFilters?.month || latestPeriod.month;
  const prevYear = year - 1;

  const targetMocHsCodes = resolveMocHsCodeFilter(hsParsed.codes);
  const yearStart = new Date(Date.UTC(year, 0, 1));
  const yearEnd = new Date(Date.UTC(year + 1, 0, 1));

  // 2. Parallel reads across MOC, CRM, ExportEntity (Schema v2.1 strict select), Brand Links, Listings, Briefs, Pending Reviews, API config
  const [
    mocRowsRaw,
    prevMocRowsRaw,
    crmProductsRaw,
    crmCompanies,
    crmOpps,
    entityCountsByCountry,
    listingsRaw,
    rdBriefsRaw,
    entitiesRaw,
    brandLinksRaw,
    pendingArtifactCount,
    pendingBrandLinkCount,
    apiStatus,
  ] = await Promise.all([
    prisma.exportMocStat.findMany({
      where: { year, month, hsCode: { in: targetMocHsCodes } },
    }),
    prisma.exportMocStat.findMany({
      where: { year: prevYear, month, hsCode: { in: targetMocHsCodes } },
    }),
    prisma.product.findMany({
      where: {
        status: "AVAILABLE",
        NOT: { category: "Service" },
      },
      select: {
        id: true,
        name: true,
        brand: true,
        category: true,
        hsCode: true,
        cbm: true,
        cartonQuantity: true,
        variants: {
          orderBy: [{ isDefault: "desc" }, { order: "asc" }],
          take: 1,
          select: {
            imageUrl: true,
            formula: true,
            price: true,
            productCost: true,
            netWeight: true,
          },
        },
      },
      orderBy: [{ starRating: "desc" }, { name: "asc" }],
    }),
    prisma.company.findMany({
      select: { id: true, country: true },
    }),
    prisma.opportunity.findMany({
      where: {
        status: { in: ["WON", "OPEN"] },
        OR: [
          { status: "OPEN" },
          { status: "WON", closedAt: { gte: yearStart, lt: yearEnd } },
        ],
      },
      select: {
        status: true,
        value: true,
        company: { select: { country: true } },
      },
    }),
    prisma.exportEntity.groupBy({
      by: ["countryCode"],
      where: { status: "ACTIVE", verificationStatus: { not: "REJECTED" } },
      _count: true,
    }),
    countryParsed.isNone || hsParsed.isNone
      ? Promise.resolve([])
      : prisma.exportMarketListing.findMany({
          where: {
            ...(countryParsed.codes.length > 0 ? { countryCode: { in: countryParsed.codes } } : {}),
            ...(platform !== "ALL" ? { platform } : {}),
          },
          select: {
            id: true,
            countryCode: true,
            hsCode: true,
            platform: true,
            query: true,
            title: true,
            brand: true,
            normalizedBrand: true,
            seller: true,
            priceLocal: true,
            currency: true,
            priceThb: true,
            itemsSold: true,
            rating: true,
            reviews: true,
            thumbnailUrl: true,
            productUrl: true,
            adActiveDays: true,
            snippet: true,
            fetchedAt: true,
          },
          orderBy: [{ itemsSold: "desc" }, { fetchedAt: "desc" }],
          take: 250,
        }),
    countryParsed.isNone || hsParsed.isNone
      ? Promise.resolve([])
      : prisma.exportRdBrief.findMany({
          where: {
            ...(countryParsed.codes.length > 0 ? { countryCode: { in: countryParsed.codes } } : {}),
          },
          orderBy: { createdAt: "desc" },
          take: 30,
        }),
    countryParsed.isNone || hsParsed.isNone
      ? Promise.resolve([])
      : fetchBalancedExportEntities(countryParsed.codes),
    countryParsed.isNone || hsParsed.isNone
      ? Promise.resolve([])
      : prisma.exportCountryBrandEntity.findMany({
          where: {
            isActive: true,
            reviewStatus: "APPROVED",
            ...(countryParsed.codes.length > 0 ? { countryCode: { in: countryParsed.codes } } : {}),
            entity: { status: "ACTIVE", verificationStatus: { not: "REJECTED" } },
          },
          select: {
            countryCode: true,
            normalizedBrand: true,
            evidenceType: true,
            confidenceScore: true,
            activeSkuOrShipmentCount: true,
            entity: {
              select: {
                id: true,
                canonicalName: true,
                verificationStatus: true,
                baseFitScore: true,
              },
            },
          },
          orderBy: [{ confidenceScore: "desc" }, { activeSkuOrShipmentCount: "desc" }],
          take: 2000,
        }),
    prisma.exportResearchArtifact.count({
      where: { reviewStatus: "PENDING_REVIEW" },
    }),
    prisma.exportCountryBrandEntity.count({
      where: { reviewStatus: "PENDING_REVIEW" },
    }),
    getMaskedExportApiConfig(),
  ]);

  const pendingReviewCount = pendingArtifactCount + pendingBrandLinkCount;

  // Fallback to legacy 4-digit rows if 6-digit sync hasn't run yet for a given period
  let mocRows = mocRowsRaw;
  if (mocRows.length === 0 && hsParsed.isAll) {
    mocRows = await prisma.exportMocStat.findMany({
      where: { year, month, hsCode: { in: ["3304", "3305", "3401", "3307"] } },
    });
  } else if (mocRows.length === 0 && hsParsed.codes.length === 1 && hsParsed.codes[0].length === 4) {
    mocRows = await prisma.exportMocStat.findMany({
      where: { year, month, hsCode: hsParsed.codes[0] },
    });
  }

  // Build (countryCode, normalizedBrand) -> sorted LinkedBrandImporter[] lookup map (top 5)
  const brandLinkMap = new Map<string, Array<LinkedBrandImporter & { _baseFit: number }>>();
  for (const row of brandLinksRaw) {
    const key = `${row.countryCode.toUpperCase()}:${row.normalizedBrand.toLowerCase()}`;
    const list = brandLinkMap.get(key) || [];
    const existingIdx = list.findIndex((item) => item.id === row.entity.id);
    const candidate: LinkedBrandImporter & { _baseFit: number } = {
      id: row.entity.id,
      companyName: row.entity.canonicalName,
      evidenceType: row.evidenceType,
      confidenceScore: row.confidenceScore,
      skuCount: row.activeSkuOrShipmentCount,
      verificationStatus: row.entity.verificationStatus,
      _baseFit: row.entity.baseFitScore,
    };
    if (existingIdx === -1) {
      list.push(candidate);
    } else {
      const prev = list[existingIdx];
      const prevEv = EVIDENCE_STRENGTH_RANK[prev.evidenceType] ?? 0;
      const candEv = EVIDENCE_STRENGTH_RANK[candidate.evidenceType] ?? 0;
      if (candEv > prevEv || (candEv === prevEv && candidate.confidenceScore > prev.confidenceScore)) {
        list[existingIdx] = candidate;
      }
    }
    brandLinkMap.set(key, list);
  }
  for (const list of brandLinkMap.values()) {
    list.sort(
      (a, b) =>
        (EVIDENCE_STRENGTH_RANK[b.evidenceType] ?? 0) -
          (EVIDENCE_STRENGTH_RANK[a.evidenceType] ?? 0) ||
        b.confidenceScore - a.confidenceScore ||
        b.skuCount - a.skuCount ||
        b._baseFit - a._baseFit
    );
  }

  // Filter listings and attach read-time linkedImporters from ExportCountryBrandEntity
  const linkedEntityIdsFromVisibleListings = new Set<string>();
  const listings = listingsRaw
    .filter((l) => {
      if (hsParsed.isNone) return false;
      if (!hsParsed.isAll && !hsParsed.codes.some((code) => matchesHsFilter(l.hsCode, code, true))) {
        return false;
      }
      if (isDropshipperNoise(l.seller, l.productUrl)) return false;
      if (isCategoryOrJunkListing(l.title, l.productUrl)) return false;
      if (l.platform === "amazon" && isAmazonSponsoredOrSalonKit({ title: l.title, link: l.productUrl })) {
        return false;
      }
      if (
        !hsParsed.isAll &&
        hsParsed.codes.length === 1 &&
        isWrongCategoryOrMiniForHs(l.title, hsParsed.codes[0], l.productUrl)
      ) {
        return false;
      }
      return true;
    })
    .sort((a, b) => {
      const aPriced = a.priceThb && a.priceThb > 0 ? 1 : 0;
      const bPriced = b.priceThb && b.priceThb > 0 ? 1 : 0;
      if (aPriced !== bPriced) return bPriced - aPriced;
      return (b.itemsSold || 0) - (a.itemsSold || 0) || b.fetchedAt.getTime() - a.fetchedAt.getTime();
    })
    .slice(0, 200)
    .map((l) => {
      const cc = l.countryCode.toUpperCase();
      const brandKeys: string[] = [];
      if (l.normalizedBrand) {
        brandKeys.push(l.normalizedBrand.toLowerCase());
      } else {
        const extracted = extractThaiBrandsFromText(`${l.title} ${l.brand || ""}`);
        for (const b of extracted) brandKeys.push(b);
        const normBrand = normalizeBrandKey(l.brand);
        if (normBrand && !brandKeys.includes(normBrand)) brandKeys.push(normBrand);
      }

      const mergedLinked = new Map<string, LinkedBrandImporter & { _baseFit: number }>();
      for (const bk of brandKeys) {
        const hits = brandLinkMap.get(`${cc}:${bk}`) || [];
        for (const h of hits) {
          const prev = mergedLinked.get(h.id);
          if (
            !prev ||
            (EVIDENCE_STRENGTH_RANK[h.evidenceType] ?? 0) >
              (EVIDENCE_STRENGTH_RANK[prev.evidenceType] ?? 0) ||
            h.confidenceScore > prev.confidenceScore
          ) {
            mergedLinked.set(h.id, h);
          }
        }
      }

      const linkedImporters: LinkedBrandImporter[] = Array.from(mergedLinked.values())
        .sort(
          (a, b) =>
            (EVIDENCE_STRENGTH_RANK[b.evidenceType] ?? 0) -
              (EVIDENCE_STRENGTH_RANK[a.evidenceType] ?? 0) ||
            b.confidenceScore - a.confidenceScore ||
            b.skuCount - a.skuCount ||
            b._baseFit - a._baseFit
        )
        .slice(0, 5)
        .map(({ _baseFit: _unused, ...rest }) => {
          void _unused;
          linkedEntityIdsFromVisibleListings.add(rest.id);
          return rest;
        });

      return {
        ...l,
        fetchedAt: l.fetchedAt.toISOString(),
        linkedImporters,
      };
    });

  const rdBriefs = rdBriefsRaw
    .filter(
      (b) =>
        !hsParsed.isNone &&
        (hsParsed.isAll || hsParsed.codes.some((code) => matchesHsFilter(b.hsCode, code, true)))
    )
    .slice(0, 25);

  // Build importers from Schema v2.1 ExportEntity (or graceful fallback to ExportImporterLead if 0 entities exist)
  const useV2Entities = entityCountsByCountry.length > 0;
  const relatedImpHs = Array.from(
    new Set(hsParsed.codes.flatMap((code) => getRelatedHsCodesForImporters(code)))
  );

  let impCountMap: Map<string, number>;
  let dedupedImporters: ExportImporterItem[];

  if (useV2Entities) {
    impCountMap = new Map<string, number>(
      entityCountsByCountry.map((r) => [r.countryCode.toUpperCase(), r._count])
    );

    // Guarantee every ExportEntity referenced by visible listing linkedImporters is loaded & clickable
    const loadedEntityIds = new Set(entitiesRaw.map((e) => e.id));
    const missingLinkedEntityIds = Array.from(linkedEntityIdsFromVisibleListings).filter(
      (id) => !loadedEntityIds.has(id)
    );
    const extraLinkedEntities =
      missingLinkedEntityIds.length > 0
        ? await prisma.exportEntity.findMany({
            where: {
              id: { in: missingLinkedEntityIds },
              status: "ACTIVE",
              verificationStatus: { not: "REJECTED" },
            },
            select: EXPORT_ENTITY_SNAPSHOT_SELECT,
          })
        : [];
    const combinedEntities =
      extraLinkedEntities.length > 0 ? [...entitiesRaw, ...extraLinkedEntities] : entitiesRaw;

    // Batch-fetch deep_company_research cache entries and non-REJECTED research artifacts for visible entities
    const combinedEntityIds = combinedEntities.map((e) => e.id);
    const hashToEntityId = new Map<string, string>();
    for (const id of combinedEntityIds) {
      hashToEntityId.set(computeRequestHash({ entityId: id }), id);
    }

    const [deepCacheRows, artifactRows] =
      combinedEntityIds.length > 0
        ? await Promise.all([
            prisma.exportApiCacheEntry.findMany({
              where: {
                provider: "ANTIGRAVITY_LOCAL_AGENT",
                endpointKey: "deep_company_research",
                requestHash: { in: Array.from(hashToEntityId.keys()) },
              },
              select: {
                requestHash: true,
                status: true,
                lockExpiresAt: true,
                expiresAt: true,
              },
            }),
            prisma.exportResearchArtifact.findMany({
              where: {
                entityId: { in: combinedEntityIds },
                reviewStatus: { not: "REJECTED" },
              },
              select: {
                id: true,
                entityId: true,
                researchType: true,
                sourceChannel: true,
                summaryTh: true,
                reviewStatus: true,
                citationsJson: true,
                createdAt: true,
              },
              orderBy: { createdAt: "desc" },
            }),
          ])
        : [[], []];

    const deepCacheByEntityId = new Map<
      string,
      { status: string; lockExpiresAt: Date | null; expiresAt: Date }
    >();
    for (const row of deepCacheRows) {
      const entId = hashToEntityId.get(row.requestHash);
      if (entId) {
        deepCacheByEntityId.set(entId, {
          status: row.status,
          lockExpiresAt: row.lockExpiresAt,
          expiresAt: row.expiresAt,
        });
      }
    }

    const latestResearchByEntityId = new Map<string, ExportImporterLatestResearchDto>();
    const deepDoneEntityIds = new Set<string>();
    for (const art of artifactRows) {
      if (!art.entityId) continue;
      if (DEEP_RESEARCH_DONE_TYPES.has(art.researchType)) {
        deepDoneEntityIds.add(art.entityId);
      }
      if (!latestResearchByEntityId.has(art.entityId)) {
        latestResearchByEntityId.set(art.entityId, {
          id: art.id,
          researchType: art.researchType,
          sourceChannel: art.sourceChannel,
          summary: art.summaryTh,
          reviewStatus: art.reviewStatus,
          citations: parseResearchCitations(art.citationsJson),
          createdAt: art.createdAt.toISOString(),
        });
      }
    }
    const snapshotNowMs = Date.now();

    const mappedEntities: ExportImporterItem[] = [];
    for (const e of combinedEntities) {
      if (hsParsed.isNone || countryParsed.isNone) continue;
      if (isNonTargetMncOrNoise(e.canonicalName)) continue;

      const primarySource = pickPrimarySourceType(e.sources, e.verificationStatus);
      if (
        primarySource === "GOOGLE_PLACES" &&
        e.address &&
        !isLocationStrictlyInCountry(e.countryCode, {
          address: e.address,
          phone: e.phone,
          website: e.website,
        })
      ) {
        continue;
      }

      const fdaHsCounts = parseHsCountJson(e.fdaHsCountsJson);
      const blHsCounts = parseHsCountJson(e.blHsCountsJson);
      const hsCounts = mergeHsCounts(fdaHsCounts, blHsCounts);

      const isMultiCat =
        MULTI_CATEGORY_DISTRIBUTOR_SOURCES.has(primarySource) &&
        e.totalActiveFdaSkus === 0 &&
        e.totalBlShipments === 0;
      const isLinkedFromVisibleListing = linkedEntityIdsFromVisibleListings.has(e.id);

      if (!hsParsed.isAll && !isMultiCat && !isLinkedFromVisibleListing && e.primaryHs6) {
        const matchesCounts =
          hsCounts !== null && hsParsed.codes.some((code) => Number(hsCounts[code] || 0) > 0);
        const matchesPrimary = hsParsed.codes.some((code) =>
          matchesHsFilter(e.primaryHs6, code, true)
        );
        const matchesRelated = relatedImpHs.some((rHs) =>
          matchesHsFilter(e.primaryHs6, rHs, true)
        );
        if (!matchesCounts && !matchesPrimary && !matchesRelated) {
          continue;
        }
      }

      // CRITICAL Next.js 16 RSC/JSON Serialization: convert EVERY Prisma Decimal via Number(...)
      const totalBlValueUsdNum = Number(e.totalBlValueUsd);
      const totalBlValueUsd24mNum = Number(e.totalBlValueUsd24m);
      const avgValuedShipmentUsdNum =
        e.avgValuedShipmentUsd !== null ? Number(e.avgValuedShipmentUsd) : null;
      const totalWeightKgNum = Number(e.totalWeightKg);

      const shipmentCount =
        e.totalBlShipments > 0
          ? e.totalBlShipments
          : e.totalActiveFdaSkus > 0
            ? e.totalActiveFdaSkus
            : null;

      const brandsOrProducts = parseStringArray(e.carriedBrandsJson).slice(0, 12);
      const topSuppliers = parseStringArray(e.topThaiSuppliersJson).slice(0, 10);

      // Sort non-DEPARTED contacts: PERSON first -> ROLE_INBOX -> VERIFIED email first -> confidence desc -> createdAt asc (cap 20)
      const sortedContacts = [...e.contacts]
        .sort(
          (a, b) =>
            contactTypeSortRank(a.contactType) - contactTypeSortRank(b.contactType) ||
            emailStatusSortRank(a.emailStatus) - emailStatusSortRank(b.emailStatus) ||
            b.confidence - a.confidence ||
            a.createdAt.getTime() - b.createdAt.getTime()
        )
        .slice(0, 20);

      const contacts: ExportImporterContactDto[] = sortedContacts.map((c) => ({
        id: c.id,
        contactType: c.contactType,
        fullName: c.fullName,
        jobTitle: c.jobTitle,
        department: c.department,
        email: c.email,
        emailStatus: c.emailStatus,
        phone: c.phone,
        whatsappDigits: c.whatsappDigits,
        linkedinUrl: c.linkedinUrl,
        sourceProvider: c.sourceProvider,
      }));

      // Map active contacts to Decision Makers + primary contact
      const decisionMakers: ImporterDecisionMaker[] = sortedContacts
        .filter((c) => c.contactType === "PERSON" && c.fullName)
        .map((c) => ({
          name: c.fullName!,
          title: c.jobTitle || "Decision Maker",
          linkedinUrl: c.linkedinUrl || "",
          snippet: c.email ? `${c.email} (${c.emailStatus})` : undefined,
        }));

      const primaryContactRow = sortedContacts[0] || null;
      const primaryContact: ExportImporterPrimaryContact | null = primaryContactRow
        ? {
            fullName: primaryContactRow.fullName,
            jobTitle: primaryContactRow.jobTitle,
            email: primaryContactRow.email,
            emailStatus: primaryContactRow.emailStatus,
            linkedinUrl: primaryContactRow.linkedinUrl,
          }
        : null;

      const deepResearchStatus = deriveDeepResearchStatus({
        nextResearchAfter: e.nextResearchAfter,
        cacheEntry: deepCacheByEntityId.get(e.id) ?? null,
        hasDeepResearchArtifact: deepDoneEntityIds.has(e.id),
        nowMs: snapshotNowMs,
      });
      const latestResearch = latestResearchByEntityId.get(e.id) ?? null;

      const latestDateObj =
        e.lastShipmentDate && e.lastFdaDate
          ? e.lastShipmentDate > e.lastFdaDate
            ? e.lastShipmentDate
            : e.lastFdaDate
          : e.lastShipmentDate || e.lastFdaDate || null;

      const qualification = mapEntityToQualification(e, primarySource);
      const aiAnalysis = selectActivePitchAnalysis(e.aiPitchesByProductJson, rawFilters?.productId);
      const fitScore = computeReadTimeFitScore({
        baseFitScore: e.baseFitScore,
        primaryHs6: e.primaryHs6,
        hsCounts,
        activeHsFilters: hsParsed.codes,
      });

      mappedEntities.push({
        id: e.id,
        countryCode: e.countryCode,
        hsCode: e.primaryHs6,
        companyName: e.canonicalName,
        source: primarySource,
        shipmentCount,
        avgShipmentUsd: avgValuedShipmentUsdNum !== null && avgValuedShipmentUsdNum > 0 ? Math.round(avgValuedShipmentUsdNum) : null,
        totalValueUsd: totalBlValueUsdNum > 0 ? Math.round(totalBlValueUsdNum) : null,
        totalWeightKg: totalWeightKgNum > 0 ? Math.round(totalWeightKgNum) : null,
        brandsOrProducts,
        topSuppliers,
        address: e.address,
        latitude: typeof e.latitude === "number" && Number.isFinite(e.latitude) ? e.latitude : null,
        longitude: typeof e.longitude === "number" && Number.isFinite(e.longitude) ? e.longitude : null,
        geocodeSource: e.geocodeSource ?? null,
        phone: e.phone,
        whatsappDigits: e.whatsappDigits,
        website: e.website,
        email: e.generalEmail || primaryContact?.email || null,
        lastActiveDate: latestDateObj ? formatIsoDateUtc(latestDateObj) : null,
        fitScore,
        decisionMakers,
        contacts,
        deepResearchStatus,
        latestResearch,
        qualification,
        hsCounts,
        aiAnalysis,
        crmCompanyId: e.crmCompanyId,
        verificationStatus: e.verificationStatus,
        importExperience: e.importExperience,
        totalFdaSkus: e.totalActiveFdaSkus,
        totalBlShipments24m: e.totalBlShipments24m,
        totalBlValueUsd24m: totalBlValueUsd24mNum > 0 ? Math.round(totalBlValueUsd24mNum) : null,
        contactsCount: contacts.length,
        primaryContact,
      });
    }

    mappedEntities.sort(
      (a, b) =>
        b.fitScore - a.fitScore ||
        (b.totalValueUsd || 0) - (a.totalValueUsd || 0) ||
        (b.shipmentCount || 0) - (a.shipmentCount || 0)
    );

    if (countryParsed.codes.length === 0) {
      // Preserve balanced per-country visibility when country=ALL while keeping all linked chips clickable
      const perCountryCounts = new Map<string, number>();
      const kept: ExportImporterItem[] = [];
      const keptIds = new Set<string>();
      for (const m of mappedEntities) {
        const count = perCountryCounts.get(m.countryCode) || 0;
        if (count < ALL_COUNTRIES_PER_COUNTRY_LIMIT || linkedEntityIdsFromVisibleListings.has(m.id)) {
          perCountryCounts.set(m.countryCode, count + 1);
          kept.push(m);
          keptIds.add(m.id);
        }
      }
      dedupedImporters = kept;
      void keptIds;
    } else {
      const topSlice = mappedEntities.slice(0, 350);
      const topIds = new Set(topSlice.map((m) => m.id));
      const missingLinked = mappedEntities.filter(
        (m) => linkedEntityIdsFromVisibleListings.has(m.id) && !topIds.has(m.id)
      );
      dedupedImporters = [...topSlice, ...missingLinked];
    }
  } else {
    // Graceful pre-backfill fallback to legacy ExportImporterLead
    const [legacyCounts, legacyRows] = await Promise.all([
      prisma.exportImporterLead.groupBy({
        by: ["countryCode"],
        where: { source: { not: "ECOM_SELLER" } },
        _count: true,
      }),
      countryParsed.isNone || hsParsed.isNone
        ? Promise.resolve([])
        : prisma.exportImporterLead.findMany({
            where: {
              ...(countryParsed.codes.length > 0 ? { countryCode: { in: countryParsed.codes } } : {}),
            },
            orderBy: [{ totalValueUsd: "desc" }, { shipmentCount: "desc" }, { updatedAt: "desc" }],
            take: 400,
          }),
    ]);

    impCountMap = new Map<string, number>(
      legacyCounts.map((r) => [r.countryCode.toUpperCase(), r._count])
    );

    const filteredLegacy = legacyRows.filter((imp) => {
      if (hsParsed.isNone || countryParsed.isNone) return false;
      if (imp.source === "ECOM_SELLER") return false;
      if (isLegacyNonTargetMncOrNoise(imp.companyName)) return false;
      if (
        imp.source === "GOOGLE_PLACES" &&
        imp.address &&
        !isLegacyLocationStrictlyInCountry({
          targetCountryCode: imp.countryCode,
          address: imp.address,
          phone: imp.phone,
          website: imp.website,
        })
      ) {
        return false;
      }
      if (hsParsed.isAll || !imp.hsCode) return true;
      if (MULTI_CATEGORY_DISTRIBUTOR_SOURCES.has(imp.source)) return true;
      const aiMap =
        imp.aiAnalysisJson && typeof imp.aiAnalysisJson === "object"
          ? (imp.aiAnalysisJson as Record<string, unknown>)
          : null;
      const hsCounts =
        aiMap?.hsCounts && typeof aiMap.hsCounts === "object"
          ? (aiMap.hsCounts as Record<string, number>)
          : null;
      if (hsCounts && hsParsed.codes.some((code) => Number(hsCounts[code] || 0) > 0)) return true;
      if (hsParsed.codes.some((code) => matchesHsFilter(imp.hsCode, code, true))) return true;
      return relatedImpHs.some((rHs) => matchesHsFilter(imp.hsCode, rHs, true));
    });

    const scoredLegacy: ExportImporterItem[] = filteredLegacy
      .map((i) => {
        const brands = Array.isArray(i.brandsOrProductsJson) ? (i.brandsOrProductsJson as string[]) : [];
        const suppliers = Array.isArray(i.topSuppliersJson) ? (i.topSuppliersJson as string[]) : [];
        const aiObj =
          i.aiAnalysisJson && typeof i.aiAnalysisJson === "object"
            ? (i.aiAnalysisJson as Record<string, unknown>)
            : null;
        const decisionMakers = Array.isArray(aiObj?.decisionMakers)
          ? (aiObj.decisionMakers as ImporterDecisionMaker[])
          : [];
        const qualification =
          aiObj?.qualification && typeof aiObj.qualification === "object"
            ? (aiObj.qualification as ImporterQualification)
            : null;
        const hsCounts =
          aiObj?.hsCounts && typeof aiObj.hsCounts === "object"
            ? (aiObj.hsCounts as Record<string, number>)
            : null;
        const fitScore = computeLegacyImporterFitScore({
          companyName: i.companyName,
          source: i.source,
          hsCode: i.hsCode,
          shipmentCount: i.shipmentCount,
          totalValueUsd: i.totalValueUsd,
          brands,
          suppliers,
          website: i.website,
          phone: i.phone,
          email: i.email,
          decisionMakersCount: decisionMakers.length,
          qualification,
          hsCounts,
          activeHsFilters: hsParsed.codes,
        });

        return {
          id: i.id,
          countryCode: i.countryCode,
          hsCode: i.hsCode,
          companyName: i.companyName,
          source: i.source,
          shipmentCount: i.shipmentCount,
          avgShipmentUsd: i.avgShipmentUsd,
          totalValueUsd: i.totalValueUsd,
          totalWeightKg: i.totalWeightKg,
          brandsOrProducts: brands,
          topSuppliers: suppliers,
          address: i.address,
          latitude: null,
          longitude: null,
          geocodeSource: null,
          phone: i.phone,
          whatsappDigits: null,
          website: i.website,
          email: i.email,
          lastActiveDate: i.lastActiveDate,
          fitScore,
          decisionMakers,
          contacts: [],
          deepResearchStatus: "IDLE" as const,
          latestResearch: null,
          qualification,
          hsCounts,
          aiAnalysis: aiObj,
          crmCompanyId: i.crmCompanyId,
        };
      })
      .sort(
        (a, b) =>
          b.fitScore - a.fitScore ||
          (b.totalValueUsd || 0) - (a.totalValueUsd || 0) ||
          (b.shipmentCount || 0) - (a.shipmentCount || 0)
      );

    const seenDomKeys = new Set<string>();
    const seenStemKeys = new Set<string>();
    dedupedImporters = scoredLegacy
      .filter((imp) => {
        const domKey = `${imp.countryCode}:${extractRootCompanyKey(imp.companyName, imp.website)}`;
        const stemKey = `${imp.countryCode}:${extractBrandStemKey(imp.companyName)}`;
        if (seenDomKeys.has(domKey) || seenStemKeys.has(stemKey)) return false;
        seenDomKeys.add(domKey);
        seenStemKeys.add(stemKey);
        return true;
      })
      .slice(0, 300);
  }

  // Build ALL SB Interlab CRM products with smart Dual-HS mapping (Product-First flow!)
  const allProducts: ExportCatalogProductDto[] = crmProductsRaw
    .map((p) => {
      const v = p.variants[0];
      const price = v?.price && v.price > 0 ? v.price : null;
      const productCost = v?.productCost && v.productCost > 0 ? v.productCost : null;
      const netWeight = v?.netWeight && v.netWeight > 0 ? v.netWeight : null;
      const thbPerKg = price && netWeight ? Math.round(price / netWeight) : null;
      const { unitsPerContainer } = computeUnitsPerContainer(p.cbm, p.cartonQuantity, "20ft");
      const inferred = inferMarketHsForProduct({ name: p.name, category: p.category, hsCode: p.hsCode });
      return {
        id: p.id,
        name: p.name,
        brand: p.brand,
        category: p.category,
        hsCode: p.hsCode,
        hs6: normalizeHs6(p.hsCode),
        primaryMarketHs6: inferred.primaryMarketHs6,
        relatedHs6: inferred.relatedHs6,
        imageUrl: v?.imageUrl || null,
        formula: v?.formula || null,
        price,
        productCost,
        netWeight,
        cbm: p.cbm,
        cartonQuantity: p.cartonQuantity,
        thbPerKg,
        unitsPer20ft: unitsPerContainer,
      };
    })
    .sort((a, b) => {
      const scoreA = (a.price ? 3 : 0) + (a.productCost ? 2 : 0) + (a.hsCode ? 1 : 0);
      const scoreB = (b.price ? 3 : 0) + (b.productCost ? 2 : 0) + (b.hsCode ? 1 : 0);
      return scoreB - scoreA || a.name.localeCompare(b.name);
    });

  const catalogProducts = hsParsed.isNone
    ? []
    : hsParsed.isAll
      ? allProducts
      : allProducts.filter((p) =>
          hsParsed.codes.some(
            (code) =>
              p.primaryMarketHs6 === code ||
              p.relatedHs6.includes(code) ||
              matchesHsFilter(p.hsCode, code, false)
          )
        );

  // Aggregate CRM by ISO-2 country
  const crmByCountry = new Map<string, { wonYtd: number; openVal: number; companies: number }>();
  for (const c of crmCompanies) {
    const code = normalizeCountryCode(c.country);
    if (!code || code === "TH") continue;
    const prev = crmByCountry.get(code) || { wonYtd: 0, openVal: 0, companies: 0 };
    prev.companies += 1;
    crmByCountry.set(code, prev);
  }
  for (const o of crmOpps) {
    const code = normalizeCountryCode(o.company?.country);
    if (!code || code === "TH") continue;
    const prev = crmByCountry.get(code) || { wonYtd: 0, openVal: 0, companies: 0 };
    if (o.status === "WON") prev.wonYtd += o.value || 0;
    else if (o.status === "OPEN") prev.openVal += o.value || 0;
    crmByCountry.set(code, prev);
  }

  const listingCountMap = new Map<string, number>();
  for (const l of listings) {
    const code = l.countryCode.toUpperCase();
    listingCountMap.set(code, (listingCountMap.get(code) || 0) + 1);
  }

  // Aggregate prior-year MOC YTD per country for YoY% growth
  const prevMocByCountry = new Map<string, number>();
  for (const r of prevMocRowsRaw) {
    const code = r.countryCode.toUpperCase();
    prevMocByCountry.set(code, (prevMocByCountry.get(code) || 0) + r.accValueThb);
  }

  // Aggregate current MOC stats by country
  const mocByCountry = new Map<
    string,
    {
      countryNameEn: string;
      countryNameTh: string;
      accThb: number;
      monthThb: number;
      accUsd: number;
      accQty: number;
      syncedAt: Date;
    }
  >();

  let latestSyncDate: Date | null = null;
  for (const r of mocRows) {
    const code = r.countryCode.toUpperCase();
    if (!latestSyncDate || r.syncedAt > latestSyncDate) latestSyncDate = r.syncedAt;
    const prev = mocByCountry.get(code);
    if (!prev) {
      mocByCountry.set(code, {
        countryNameEn: r.countryNameEn,
        countryNameTh: r.countryNameTh,
        accThb: r.accValueThb,
        monthThb: r.monthValueThb,
        accUsd: r.accValueUsd,
        accQty: r.accQty,
        syncedAt: r.syncedAt,
      });
    } else {
      prev.accThb += r.accValueThb;
      prev.monthThb += r.monthValueThb;
      prev.accUsd += r.accValueUsd;
      prev.accQty += r.accQty;
    }
  }

  const allCodes = new Set<string>([
    ...mocByCountry.keys(),
    ...crmByCountry.keys(),
    ...Array.from(impCountMap.keys()).filter((c) => c !== "TH"),
  ]);
  const countries: ExportCountryRadarRow[] = [];

  for (const code of allCodes) {
    const moc = mocByCountry.get(code);
    const prevAccThb = prevMocByCountry.get(code) || 0;
    const crm = crmByCountry.get(code) || { wonYtd: 0, openVal: 0, companies: 0 };
    const cfg = getCountryConfig(code);
    const accThb = moc?.accThb || 0;
    const accQty = moc?.accQty || 0;
    const avgThbPerKg = accQty > 0 ? Math.round(accThb / accQty) : null;
    const yoyGrowthPct =
      prevAccThb >= 100_000 && accThb > 0
        ? Math.round(((accThb - prevAccThb) / prevAccThb) * 1000) / 10
        : null;

    const volScore = Math.min(42, Math.round(Math.log10(Math.max(1, accThb / 1e6) + 1) * 16));
    const priceFitBonus =
      avgThbPerKg !== null && avgThbPerKg >= 80 && avgThbPerKg <= 450
        ? 22
        : avgThbPerKg !== null && avgThbPerKg <= 750
          ? 12
          : 5;
    const growthBonus =
      yoyGrowthPct !== null ? (yoyGrowthPct >= 15 ? 14 : yoyGrowthPct >= 0 ? 8 : 0) : 6;
    const gapBonus = crm.wonYtd < 500_000 && accThb > 50_000_000 ? 22 : crm.wonYtd < 3_000_000 ? 12 : 4;
    const riskPenalty = cfg.riskLevel === "HIGH" ? 12 : cfg.riskLevel === "MEDIUM" ? 4 : 0;
    const whiteSpaceScore = Math.max(
      0,
      Math.min(100, volScore + priceFitBonus + growthBonus + gapBonus - riskPenalty)
    );

    countries.push({
      countryCode: code,
      countryName: getCountryDisplayName(code, moc?.countryNameEn),
      countryNameTh: moc?.countryNameTh || cfg.name,
      thExportYtdThb: Math.round(accThb),
      thExportPrevYtdThb: Math.round(prevAccThb),
      yoyGrowthPct,
      thExportMonthThb: Math.round(moc?.monthThb || 0),
      thExportYtdUsd: Math.round(moc?.accUsd || 0),
      thExportTons: Math.round(accQty / 100) / 10,
      avgThbPerKg,
      crmWonYtdThb: Math.round(crm.wonYtd),
      crmOpenThb: Math.round(crm.openVal),
      crmCompaniesCount: crm.companies,
      importerLeadsCount: impCountMap.get(code) || 0,
      marketListingsCount: listingCountMap.get(code) || 0,
      whiteSpaceScore,
      riskLevel: cfg.riskLevel,
      riskTags: cfg.riskTags,
      regSummary: cfg.regSummary,
    });
  }

  countries.sort((a, b) => b.thExportYtdThb - a.thExportYtdThb || b.crmWonYtdThb - a.crmWonYtdThb);

  const scopedCountries =
    countryParsed.isNone || hsParsed.isNone
      ? []
      : countryParsed.codes.length > 0
        ? countries.filter((c) => countryParsed.codes.includes(c.countryCode))
        : countries;
  const totalThExportYtdThb = scopedCountries.reduce((s, r) => s + r.thExportYtdThb, 0);
  const totalPrevYtdThb = scopedCountries.reduce((s, r) => s + r.thExportPrevYtdThb, 0);
  const totalYoyPct =
    totalPrevYtdThb >= 1_000_000 && totalThExportYtdThb > 0
      ? Math.round(((totalThExportYtdThb - totalPrevYtdThb) / totalPrevYtdThb) * 1000) / 10
      : null;
  const totalTons = scopedCountries.reduce((s, r) => s + r.thExportTons, 0);
  const avgThbPerKg = totalTons > 0 ? Math.round(totalThExportYtdThb / (totalTons * 1000)) : null;
  const sbCrmWonYtdThb = scopedCountries.reduce((s, r) => s + r.crmWonYtdThb, 0);
  const sbCrmOpenThb = scopedCountries.reduce((s, r) => s + r.crmOpenThb, 0);
  const whiteSpaceCountriesCount = countries.filter(
    (c) => c.thExportYtdThb >= 100_000_000 && c.crmWonYtdThb < 1_000_000
  ).length;

  // Price Fit Summary combining Listings + MOC + Reverse Ex-Work Engine
  const listingPrices = listings
    .map((l) => l.priceThb)
    .filter((v): v is number => typeof v === "number" && Number.isFinite(v) && v > 0)
    .sort((a, b) => a - b);
  const medianShelfThb = computeRobustMedian(listingPrices);
  const minShelfThb = listingPrices.length > 0 ? listingPrices[0] : null;
  const maxShelfThb = listingPrices.length > 0 ? listingPrices[listingPrices.length - 1] : null;

  const selectedCfg = primaryCountry ? getCountryConfig(primaryCountry) : null;
  const refProduct =
    (rawFilters?.productId ? allProducts.find((p) => p.id === rawFilters.productId) : null) ||
    catalogProducts[0];
  const presetId = getDefaultChannelPresetForCountry(primaryCountry);
  const preset = EXPORT_CHANNEL_PRESETS.find((p) => p.id === presetId) || EXPORT_CHANNEL_PRESETS[0];
  const waterfallCalc =
    medianShelfThb !== null && selectedCfg
      ? calculateReverseExWork({
          shelfPriceThb: medianShelfThb,
          vatPct: selectedCfg.vatPct,
          platformGpPct: preset.platformGpPct,
          distributorMarginPct: preset.distributorMarginPct,
          localMarketingPct: preset.localMarketingPct,
          importDutyPct: selectedCfg.ftaDutyPct,
          importClearancePct: preset.importClearancePct,
          freightContainerThb: selectedCfg.freight20ftThb,
          cbmPerCarton: refProduct?.cbm,
          unitsPerCarton: refProduct?.cartonQuantity,
          currentExWorkPriceThb: refProduct?.price,
          currentFactoryCostThb: refProduct?.productCost,
        })
      : null;

  return {
    period: {
      year,
      month,
      availablePeriods: fallbackPeriods
        .filter((p) => p.year >= 2026 || fallbackPeriods.length <= 2)
        .map((p) => ({ year: p.year, month: p.month })),
      lastSyncedAt: latestSyncDate ? latestSyncDate.toISOString() : null,
    },
    filters: {
      hsCode: primaryHsCode,
      hsCodes: hsCodesState,
      country: primaryCountry,
      countries: countriesState,
      platform,
    },
    kpis: {
      totalThExportYtdThb,
      yoyGrowthPct: totalYoyPct,
      avgThbPerKg,
      sbCrmWonYtdThb,
      sbCrmOpenThb,
      whiteSpaceCountriesCount,
      totalImporterLeads: dedupedImporters.length,
      totalBestsellers: listings.length,
      totalRdBriefs: rdBriefs.length,
    },
    pendingReviewCount,
    countries,
    allProducts,
    catalogProducts,
    selectedCountryConfig: selectedCfg,
    priceFitSummary: {
      medianShelfThb,
      minShelfThb,
      maxShelfThb,
      mocAvgThbPerKg: avgThbPerKg,
      maxFobThb: waterfallCalc?.maxFobThb ?? null,
      targetExWorkThb: waterfallCalc?.targetExWorkThb ?? null,
      targetFactoryCostThb: waterfallCalc?.targetFactoryCostThb ?? null,
    },
    listings,
    rdBriefs: rdBriefs.map((b) => {
      const rawPain = b.painPointsJson as unknown;
      let painPoints: string[] = [];
      let fmRd03: FmRd03Spec | null = null;
      if (Array.isArray(rawPain)) {
        painPoints = rawPain as string[];
      } else if (rawPain && typeof rawPain === "object") {
        const obj = rawPain as { items?: unknown; fmRd03?: FmRd03Spec };
        painPoints = Array.isArray(obj.items) ? (obj.items as string[]) : [];
        fmRd03 = obj.fmRd03 || null;
      }
      return {
        id: b.id,
        countryCode: b.countryCode,
        hsCode: b.hsCode,
        track: b.track,
        title: b.title,
        conceptSummary: b.conceptSummary,
        heroIngredients: b.heroIngredients,
        packSizeSpec: b.packSizeSpec,
        shelfPriceMinThb: b.shelfPriceMinThb,
        shelfPriceMaxThb: b.shelfPriceMaxThb,
        maxFobThb: b.maxFobThb,
        targetFactoryCostThb: b.targetFactoryCostThb,
        painPoints,
        fmRd03,
        regulatoryNotes: b.regulatoryNotes,
        closestCatalogProduct: b.closestCatalogProduct,
        status: b.status,
        createdAt: b.createdAt.toISOString(),
      };
    }),
    importers: dedupedImporters,
    apiStatus,
  };
}
