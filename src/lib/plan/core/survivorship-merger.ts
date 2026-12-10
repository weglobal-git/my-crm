/**
 * Pure, zero-DB Multi-Source Field-Level Survivorship Engine (Schema v2.1, Part 3 Section 3.1).
 *
 * Enforces all 8 trust tiers, per-field precedence matrix, and all 4 Universal Survivorship Laws:
 * 1. Lock Law (`lockedFields` immutable to T2–T8)
 * 2. No Null-Clobber Law (T2–T8 never overwrite non-null values with null/""/[])
 * 3. Higher-Wins / Fill-If-Null Law (lower tiers may only fill null validated fields; same-rank newer fetchedAt wins)
 * 4. System-of-Record Isolation Law (T7/T8 cannot set PROVEN_FDA/PROVEN_BL, VERIFIED emails, or write system rollups / CRM outreach fields)
 *
 * ZERO `import "server-only"`.
 */

import {
  doesEmailMatchRootDomain,
  extractRegistrableDomain,
  isFreeEmailDomain,
  normalizeEmail,
  normalizeLinkedinSlug,
} from "./domain-extractor";
import {
  extractMobileWhatsappDigits,
  isB2cSupportContact,
  isLocationStrictlyInCountry,
  isPlaceholderContactName,
  normalizeEntityName,
  normalizePhoneE164,
  shouldPreserveExistingAddressOverCoarser,
} from "./entity-normalizer";

/**
 * 8-Tier Global Source Trust Hierarchy (Part 3 Section 3.1).
 */
export const SOURCE_TRUST_RANK = {
  T1_HUMAN_LOCKED: 100,
  T2_GOV_FDA: 90,
  T3_CUSTOMS_BL: 85,
  T4_CORP_REGISTRY: 80,
  T5_VERIFIED_CONTACT_API: 70,
  T6_GOOGLE_PLACES: 60,
  T7_AI_AGENT: 40,
  T8_HEURISTIC: 20,
} as const;

export type SourceTrustTier = keyof typeof SOURCE_TRUST_RANK;

export const IMPORT_EXPERIENCE_RANK = {
  UNKNOWN: 0,
  LOW: 1,
  LIKELY: 2,
  PROVEN_WEB: 3,
  PROVEN_BL: 4,
  PROVEN_FDA: 5,
} as const;

export type ImportExperienceLevel = keyof typeof IMPORT_EXPERIENCE_RANK;

export const VERIFICATION_STATUS_RANK = {
  REJECTED: 0,
  FLAGGED_CONFLICT: 1,
  UNVERIFIED_AI: 2,
  VERIFIED_BL: 3,
  VERIFIED_GOV: 4,
  HUMAN_VERIFIED: 5,
} as const;

export type VerificationStatus = keyof typeof VERIFICATION_STATUS_RANK;

export type EntityRole =
  | "IMPORTER_DISTRIBUTOR"
  | "RETAIL_CHAIN"
  | "WHOLESALER"
  | "SALON_EQUIPMENT"
  | "BRAND_OWNER"
  | "UNCLEAR";

export type FactoryFitLevel = "HIGH" | "MEDIUM" | "LOW" | "UNKNOWN";

export type ContactEmailStatus = "VERIFIED" | "CATCH_ALL" | "UNVERIFIED" | "BOUNCED";

export type ContactOutreachStatus = "NEW" | "CONTACTED" | "REPLIED" | "MEETING" | "DISQUALIFIED";

export type MergeSkipReason =
  | "LOCKED_FIELD"
  | "NO_NULL_CLOBBER"
  | "LOWER_TRUST_TIER"
  | "OLDER_OR_EQUAL_SAME_TIER"
  | "SYSTEM_COMPUTED_ONLY"
  | "SYSTEM_OF_RECORD_VIOLATION"
  | "MONOTONIC_DOWNGRADE_BLOCKED"
  | "ROLE_FLOOR_PROTECTED"
  | "INVALID_DOMAIN_OR_SKIP_DOMAIN"
  | "COUNTRY_MISMATCH"
  | "INVALID_EMAIL"
  | "FREE_EMAIL_BLOCKED"
  | "EMAIL_DOMAIN_MISMATCH"
  | "PLACEHOLDER_NAME_REJECTED"
  | "VERIFIED_EMAIL_PROTECTED"
  | "CRM_OUTREACH_PROTECTED"
  | "COARSER_ADDRESS_BLOCKED"
  | "NON_MOBILE_WHATSAPP_BLOCKED"
  | "UNCHANGED";

export interface FieldProvenanceEntry {
  tier: SourceTrustTier;
  rank: number;
  fieldRank?: number;
  source?: string;
  updatedAt: string;
}

export type FieldProvenanceMap = Record<string, FieldProvenanceEntry>;

/**
 * System-computed rollup fields that MUST ONLY be updated by `recomputeExportEntityRollups()`.
 * Direct writes via `mergeEntityFields()` are ALWAYS blocked under Law 4 (System-of-Record Isolation).
 */
export const SYSTEM_COMPUTED_ENTITY_FIELDS: ReadonlySet<string> = new Set([
  "primaryHs6",
  "fdaHsCountsJson",
  "blHsCountsJson",
  "carriedBrandsJson",
  "provenOriginsJson",
  "topThaiSuppliersJson",
  "totalActiveFdaSkus",
  "totalBlShipments24m",
  "totalBlValueUsd24m",
  "totalBlShipments",
  "totalBlValueUsd",
  "avgValuedShipmentUsd",
  "totalWeightKg",
  "lastFdaDate",
  "lastShipmentDate",
  "baseFitScore",
  "rollupsDirtyAt",
  "rollupsComputedAt",
]);

/**
 * Per-field precedence tables faithfully implementing Part 3 Section 3.1 of the blueprint:
 * - `canonicalName`, `normalizedName`: T1 > T4 > T2 > T3 > T6 > T5 > T7 > T8
 * - `website`, `rootDomain`:           T1 > T4 > T5 > T6 > T2 > T3 > T7 > T8
 * - `address`, `city`:                 T1 > T4 > T2 > T6 > T3 > T5 > T7 > T8
 * - `phone`, `whatsappDigits`:         T1 > T5 > T6 > T4 > T2 > T3 > T7 > T8
 * - `generalEmail`:                    T1 > T5 > T4 > T2 > T7 > T6 > T3 > T8
 * - `entityRole`, `factoryFit`, `obmFit`, `oemFit`: T1 > T2 = T3 > T7 > T6 > T4 > T5 > T8
 * - `qualificationSummaryTh`, `aiOriginsJson`, `aiPitchesByProductJson`: T1 > T7 > T8 (others below T7)
 */
const NAME_PRECEDENCE: Readonly<Record<SourceTrustTier, number>> = {
  T1_HUMAN_LOCKED: 100,
  T4_CORP_REGISTRY: 90,
  T2_GOV_FDA: 85,
  T3_CUSTOMS_BL: 80,
  T6_GOOGLE_PLACES: 60,
  T5_VERIFIED_CONTACT_API: 55,
  T7_AI_AGENT: 40,
  T8_HEURISTIC: 20,
};

const WEBSITE_PRECEDENCE: Readonly<Record<SourceTrustTier, number>> = {
  T1_HUMAN_LOCKED: 100,
  T4_CORP_REGISTRY: 85,
  T5_VERIFIED_CONTACT_API: 75,
  T6_GOOGLE_PLACES: 65,
  T2_GOV_FDA: 60,
  T3_CUSTOMS_BL: 55,
  T7_AI_AGENT: 40,
  T8_HEURISTIC: 20,
};

const ADDRESS_PRECEDENCE: Readonly<Record<SourceTrustTier, number>> = {
  T1_HUMAN_LOCKED: 100,
  T4_CORP_REGISTRY: 90,
  T2_GOV_FDA: 85,
  T6_GOOGLE_PLACES: 75,
  T3_CUSTOMS_BL: 65,
  T5_VERIFIED_CONTACT_API: 55,
  T7_AI_AGENT: 40,
  T8_HEURISTIC: 20,
};

const PHONE_PRECEDENCE: Readonly<Record<SourceTrustTier, number>> = {
  T1_HUMAN_LOCKED: 100,
  T5_VERIFIED_CONTACT_API: 85,
  T6_GOOGLE_PLACES: 80,
  T4_CORP_REGISTRY: 75,
  T2_GOV_FDA: 70,
  T3_CUSTOMS_BL: 60,
  T7_AI_AGENT: 40,
  T8_HEURISTIC: 20,
};

const GENERAL_EMAIL_PRECEDENCE: Readonly<Record<SourceTrustTier, number>> = {
  T1_HUMAN_LOCKED: 100,
  T5_VERIFIED_CONTACT_API: 85,
  T4_CORP_REGISTRY: 75,
  T2_GOV_FDA: 70,
  T7_AI_AGENT: 55,
  T6_GOOGLE_PLACES: 50,
  T3_CUSTOMS_BL: 45,
  T8_HEURISTIC: 20,
};

const ROLE_FIT_PRECEDENCE: Readonly<Record<SourceTrustTier, number>> = {
  T1_HUMAN_LOCKED: 100,
  T7_AI_AGENT: 60,
  T6_GOOGLE_PLACES: 50,
  T4_CORP_REGISTRY: 45,
  T5_VERIFIED_CONTACT_API: 40,
  T3_CUSTOMS_BL: 35,
  T2_GOV_FDA: 30,
  T8_HEURISTIC: 20,
};

const AI_SUMMARY_PRECEDENCE: Readonly<Record<SourceTrustTier, number>> = {
  T1_HUMAN_LOCKED: 100,
  T7_AI_AGENT: 60,
  T8_HEURISTIC: 20,
  T2_GOV_FDA: 15,
  T3_CUSTOMS_BL: 15,
  T4_CORP_REGISTRY: 15,
  T5_VERIFIED_CONTACT_API: 15,
  T6_GOOGLE_PLACES: 15,
};

const CONTACT_FIELD_PRECEDENCE: Readonly<Record<SourceTrustTier, number>> = {
  T1_HUMAN_LOCKED: 100,
  T5_VERIFIED_CONTACT_API: 85,
  T4_CORP_REGISTRY: 75,
  T2_GOV_FDA: 75,
  T3_CUSTOMS_BL: 65,
  T6_GOOGLE_PLACES: 60,
  T7_AI_AGENT: 40,
  T8_HEURISTIC: 20,
};

export const FIELD_PRECEDENCE_MATRIX: Readonly<Record<string, Readonly<Record<SourceTrustTier, number>>>> = {
  canonicalName: NAME_PRECEDENCE,
  normalizedName: NAME_PRECEDENCE,
  website: WEBSITE_PRECEDENCE,
  rootDomain: WEBSITE_PRECEDENCE,
  address: ADDRESS_PRECEDENCE,
  city: ADDRESS_PRECEDENCE,
  phone: PHONE_PRECEDENCE,
  whatsappDigits: PHONE_PRECEDENCE,
  generalEmail: GENERAL_EMAIL_PRECEDENCE,
  entityRole: ROLE_FIT_PRECEDENCE,
  factoryFit: ROLE_FIT_PRECEDENCE,
  obmFit: ROLE_FIT_PRECEDENCE,
  oemFit: ROLE_FIT_PRECEDENCE,
  qualificationSummaryTh: AI_SUMMARY_PRECEDENCE,
  aiOriginsJson: AI_SUMMARY_PRECEDENCE,
  aiPitchesByProductJson: AI_SUMMARY_PRECEDENCE,
};

/**
 * Returns the field-specific precedence rank for `(field, tier)`.
 */
export function getFieldPrecedenceRank(field: string, tier: SourceTrustTier): number {
  const table = FIELD_PRECEDENCE_MATRIX[field];
  return table ? table[tier] : SOURCE_TRUST_RANK[tier];
}

/**
 * Maps a raw provider / sourceType identifier to its canonical 8-tier `SourceTrustTier`.
 */
export function getSourceTrustTierForProvider(sourceType: string): SourceTrustTier {
  const s = (sourceType || "").trim().toUpperCase();
  if (s === "MANUAL" || s === "HUMAN" || s === "CRM_USER" || s === "T1_HUMAN_LOCKED") {
    return "T1_HUMAN_LOCKED";
  }
  if (
    s === "MY_NPRA" ||
    s === "SG_HSA" ||
    s === "ID_BPOM" ||
    s === "PH_FDA" ||
    s === "SA_SFDA" ||
    s === "TW_TFDA" ||
    s === "NG_NAFDAC" ||
    s === "T2_GOV_FDA"
  ) {
    return "T2_GOV_FDA";
  }
  if (
    s.startsWith("BL_") ||
    s === "VOLZA_API" ||
    s === "SEAIR_CSV" ||
    s === "EXIMNEXT_CSV" ||
    s === "BILLOFLADING_CSV" ||
    s === "IMPORTYETI" ||
    s === "T3_CUSTOMS_BL"
  ) {
    return "T3_CUSTOMS_BL";
  }
  if (
    s === "SG_ACRA" ||
    s === "UK_CH" ||
    s === "AU_ABR" ||
    s === "JP_NTA" ||
    s === "FR_INSEE" ||
    s === "NO_BRREG" ||
    s === "FI_PRH" ||
    s === "TH_MOC" ||
    s === "T4_CORP_REGISTRY"
  ) {
    return "T4_CORP_REGISTRY";
  }
  if (
    s === "APOLLO" ||
    s === "HUNTER" ||
    s === "PROSPEO" ||
    s === "SNOV" ||
    s === "T5_VERIFIED_CONTACT_API"
  ) {
    return "T5_VERIFIED_CONTACT_API";
  }
  if (s === "GOOGLE_PLACES" || s === "MANUAL_INTAKE" || s === "T6_GOOGLE_PLACES") {
    return "T6_GOOGLE_PLACES";
  }
  if (
    s === "ANTIGRAVITY_LOCAL_AGENT" ||
    s === "LOCAL_ANTIGRAVITY_CRON" ||
    s === "WEB_GEMINI_API" ||
    s === "AI_RESEARCH" ||
    s === "T7_AI_AGENT"
  ) {
    return "T7_AI_AGENT";
  }
  return "T8_HEURISTIC";
}

export interface ExportEntityMutableState {
  countryCode: string;
  canonicalName: string;
  normalizedName: string;
  rootDomain?: string | null;
  verificationStatus: VerificationStatus | string;
  importExperience: ImportExperienceLevel | string;
  entityRole: EntityRole | string;
  factoryFit: FactoryFitLevel | string;
  obmFit: boolean;
  oemFit: boolean;
  website?: string | null;
  phone?: string | null;
  whatsappDigits?: string | null;
  generalEmail?: string | null;
  address?: string | null;
  city?: string | null;
  qualificationSummaryTh?: string | null;
  aiOriginsJson?: string[] | null;
  aiPitchesByProductJson?: Record<string, unknown> | null;
  provenOriginsJson?: string[] | null;
  fieldProvenanceJson?: FieldProvenanceMap | Record<string, unknown> | null;
  lockedFields?: string[] | null;
  [key: string]: unknown;
}

export interface MergeEntityOptions {
  /** Optional provider label stored inside `fieldProvenanceJson[field].source` (e.g. `"MY_NPRA"`, `"SG_ACRA"`). */
  sourceLabel?: string;
  /** Enforces `isLocationStrictlyInCountry` for incoming address/phone from automated sources. Defaults to `true`. */
  enforceCountryConsistency?: boolean;
  /** When `sourceTier === "T1_HUMAN_LOCKED"`, automatically adds changed fields to `lockedFields`. Defaults to `false`. */
  autoLockHumanEdits?: boolean;
}

export interface DemotedEntityAlias {
  keyType: "LEGAL_NAME" | "DBA_NAME" | "BL_CONSIGNEE" | "FDA_NAME";
  rawValue: string;
  normalizedValue: string;
}

export interface MergeEntityResult {
  merged: ExportEntityMutableState;
  changedFields: string[];
  skippedFields: Array<{ field: string; reason: MergeSkipReason; incomingValue: unknown }>;
  conflicts: Array<{
    field: string;
    currentValue: unknown;
    incomingValue: unknown;
    reason: MergeSkipReason;
  }>;
  demotedAliases: DemotedEntityAlias[];
  fieldProvenanceJson: FieldProvenanceMap;
}

function isNonEmptyValue(val: unknown): boolean {
  if (val === null || val === undefined) return false;
  if (typeof val === "string") return val.trim().length > 0;
  if (Array.isArray(val)) return val.length > 0;
  if (typeof val === "object") return Object.keys(val as Record<string, unknown>).length > 0;
  return true;
}

function cloneProvenanceMap(raw: unknown): FieldProvenanceMap {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: FieldProvenanceMap = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (v && typeof v === "object" && !Array.isArray(v)) {
      const entry = v as Record<string, unknown>;
      const tier =
        typeof entry.tier === "string" && entry.tier in SOURCE_TRUST_RANK
          ? (entry.tier as SourceTrustTier)
          : undefined;
      if (tier) {
        out[k] = {
          tier,
          rank: typeof entry.rank === "number" ? entry.rank : SOURCE_TRUST_RANK[tier],
          fieldRank: typeof entry.fieldRank === "number" ? entry.fieldRank : undefined,
          source: typeof entry.source === "string" ? entry.source : undefined,
          updatedAt:
            typeof entry.updatedAt === "string" ? entry.updatedAt : new Date(0).toISOString(),
        };
      }
    }
  }
  return out;
}

function inferFallbackTierForExistingField(
  current: ExportEntityMutableState,
  field: string
): SourceTrustTier {
  if (field === "qualificationSummaryTh" || field === "aiOriginsJson" || field === "aiPitchesByProductJson") {
    return "T7_AI_AGENT";
  }
  switch (current.verificationStatus) {
    case "HUMAN_VERIFIED":
      return "T1_HUMAN_LOCKED";
    case "VERIFIED_GOV":
      return "T2_GOV_FDA";
    case "VERIFIED_BL":
      return "T3_CUSTOMS_BL";
    case "UNVERIFIED_AI":
      return "T7_AI_AGENT";
    default:
      return "T6_GOOGLE_PLACES";
  }
}

function aliasKeyTypeForTier(tier: SourceTrustTier): DemotedEntityAlias["keyType"] {
  if (tier === "T2_GOV_FDA") return "FDA_NAME";
  if (tier === "T3_CUSTOMS_BL") return "BL_CONSIGNEE";
  if (tier === "T4_CORP_REGISTRY") return "LEGAL_NAME";
  return "DBA_NAME";
}

function maxImportExperienceForTier(tier: SourceTrustTier): number {
  switch (tier) {
    case "T1_HUMAN_LOCKED":
      return IMPORT_EXPERIENCE_RANK.PROVEN_FDA;
    case "T2_GOV_FDA":
      return IMPORT_EXPERIENCE_RANK.PROVEN_FDA;
    case "T3_CUSTOMS_BL":
      return IMPORT_EXPERIENCE_RANK.PROVEN_BL;
    case "T4_CORP_REGISTRY":
    case "T5_VERIFIED_CONTACT_API":
    case "T6_GOOGLE_PLACES":
    case "T7_AI_AGENT":
    case "T8_HEURISTIC":
      return IMPORT_EXPERIENCE_RANK.LIKELY;
  }
}

function maxVerificationRankForTier(tier: SourceTrustTier): number {
  switch (tier) {
    case "T1_HUMAN_LOCKED":
      return VERIFICATION_STATUS_RANK.HUMAN_VERIFIED;
    case "T2_GOV_FDA":
      return VERIFICATION_STATUS_RANK.VERIFIED_GOV;
    case "T3_CUSTOMS_BL":
      return VERIFICATION_STATUS_RANK.VERIFIED_BL;
    default:
      return VERIFICATION_STATUS_RANK.UNVERIFIED_AI;
  }
}

function canWriteScalarField(args: {
  field: string;
  currentVal: unknown;
  incomingVal: unknown;
  sourceTier: SourceTrustTier;
  fetchedAt: Date;
  provenance: FieldProvenanceMap;
  current: ExportEntityMutableState;
  lockedSet: Set<string>;
}): { allowed: true; upgradeProvenanceOnly?: boolean } | { allowed: false; reason: MergeSkipReason } {
  const { field, currentVal, incomingVal, sourceTier, fetchedAt, provenance, current, lockedSet } =
    args;
  const isHuman = sourceTier === "T1_HUMAN_LOCKED";

  // Law 1: Lock Law
  if (lockedSet.has(field) && !isHuman) {
    return { allowed: false, reason: "LOCKED_FIELD" };
  }

  // Law 2: No Null-Clobber Law
  const incomingEmpty = !isNonEmptyValue(incomingVal);
  if (incomingEmpty) {
    if (!isHuman) {
      return { allowed: false, reason: "NO_NULL_CLOBBER" };
    }
    // Even for human T1, skip if already null/empty
    if (!isNonEmptyValue(currentVal)) {
      return { allowed: false, reason: "UNCHANGED" };
    }
    return { allowed: true };
  }

  // Law 3 (Part A): Fill-If-Null Law (any tier may fill an empty unlocked validated field)
  const currentEmpty = !isNonEmptyValue(currentVal);
  if (currentEmpty) {
    return { allowed: true };
  }

  const incomingRank = getFieldPrecedenceRank(field, sourceTier);
  const existingProv = provenance[field];
  const existingTier = existingProv?.tier ?? inferFallbackTierForExistingField(current, field);
  const existingRank = getFieldPrecedenceRank(field, existingTier);

  // Same value: no data change, but allow provenance upgrade when a higher-trust tier confirms the value
  const sameValue =
    typeof currentVal === "string" && typeof incomingVal === "string"
      ? currentVal.trim() === incomingVal.trim()
      : JSON.stringify(currentVal) === JSON.stringify(incomingVal);

  if (sameValue) {
    if (incomingRank > existingRank) {
      return { allowed: true, upgradeProvenanceOnly: true };
    }
    return { allowed: false, reason: "UNCHANGED" };
  }

  // Human override always wins
  if (isHuman) {
    return { allowed: true };
  }

  // Law 3 (Part B): Higher-Wins / Same-Tier Newer Timestamp
  if (incomingRank > existingRank) {
    return { allowed: true };
  }
  if (incomingRank === existingRank) {
    const existingMs = existingProv?.updatedAt ? Date.parse(existingProv.updatedAt) : 0;
    if (Number.isFinite(existingMs) && fetchedAt.getTime() > existingMs) {
      return { allowed: true };
    }
    return { allowed: false, reason: "OLDER_OR_EQUAL_SAME_TIER" };
  }

  return { allowed: false, reason: "LOWER_TRUST_TIER" };
}

/**
 * Merges incoming updates into an `ExportEntity` record strictly obeying the 8-tier Survivorship Matrix
 * and all 4 Universal Survivorship Laws (Lock Law, No Null-Clobber, Higher-Wins / Fill-If-Null, System-of-Record Isolation).
 * Does NOT mutate `current` or `incoming`.
 */
export function mergeEntityFields(
  current: ExportEntityMutableState,
  incoming: Partial<ExportEntityMutableState>,
  sourceTier: SourceTrustTier,
  fetchedAt: Date = new Date(),
  options?: MergeEntityOptions
): MergeEntityResult {
  const merged: ExportEntityMutableState = {
    ...current,
    aiOriginsJson: Array.isArray(current.aiOriginsJson) ? [...current.aiOriginsJson] : current.aiOriginsJson,
    aiPitchesByProductJson:
      current.aiPitchesByProductJson && typeof current.aiPitchesByProductJson === "object"
        ? { ...current.aiPitchesByProductJson }
        : current.aiPitchesByProductJson,
    lockedFields: Array.isArray(current.lockedFields) ? [...current.lockedFields] : [],
  };

  const provenance = cloneProvenanceMap(current.fieldProvenanceJson);
  const lockedSet = new Set<string>(Array.isArray(current.lockedFields) ? current.lockedFields : []);
  const changedFields: string[] = [];
  const skippedFields: MergeEntityResult["skippedFields"] = [];
  const conflicts: MergeEntityResult["conflicts"] = [];
  const demotedAliases: DemotedEntityAlias[] = [];
  const enforceCountry = options?.enforceCountryConsistency ?? true;
  const isHuman = sourceTier === "T1_HUMAN_LOCKED";
  const fetchedIso = fetchedAt.toISOString();

  const recordProv = (field: string) => {
    provenance[field] = {
      tier: sourceTier,
      rank: SOURCE_TRUST_RANK[sourceTier],
      fieldRank: getFieldPrecedenceRank(field, sourceTier),
      source: options?.sourceLabel,
      updatedAt: fetchedIso,
    };
  };

  const recordSkip = (
    field: string,
    reason: MergeSkipReason,
    incomingValue: unknown,
    isConflict = false
  ) => {
    skippedFields.push({ field, reason, incomingValue });
    if (isConflict) {
      conflicts.push({
        field,
        currentValue: current[field],
        incomingValue,
        reason,
      });
    }
  };

  // 1. Law 4: Reject any attempt to directly write System-Computed Rollup fields (including `provenOriginsJson`)
  for (const key of Object.keys(incoming)) {
    if (SYSTEM_COMPUTED_ENTITY_FIELDS.has(key) && incoming[key] !== undefined) {
      recordSkip(key, "SYSTEM_COMPUTED_ONLY", incoming[key], true);
    }
  }

  // 2. canonicalName & normalizedName
  if (incoming.canonicalName !== undefined) {
    const cleanName = typeof incoming.canonicalName === "string" ? incoming.canonicalName.trim() : null;
    const decision = canWriteScalarField({
      field: "canonicalName",
      currentVal: current.canonicalName,
      incomingVal: cleanName,
      sourceTier,
      fetchedAt,
      provenance,
      current,
      lockedSet,
    });
    if (decision.allowed) {
      if (!decision.upgradeProvenanceOnly && cleanName) {
        const oldName = current.canonicalName?.trim();
        const oldNorm = normalizeEntityName(oldName);
        const newNorm = normalizeEntityName(cleanName);
        if (oldName && oldNorm && oldNorm !== newNorm) {
          const oldTier =
            provenance.canonicalName?.tier ?? inferFallbackTierForExistingField(current, "canonicalName");
          demotedAliases.push({
            keyType: aliasKeyTypeForTier(oldTier),
            rawValue: oldName,
            normalizedValue: oldNorm,
          });
        }
        merged.canonicalName = cleanName;
        changedFields.push("canonicalName");
        if (!lockedSet.has("normalizedName") || isHuman) {
          if (newNorm && newNorm !== merged.normalizedName) {
            merged.normalizedName = newNorm;
            changedFields.push("normalizedName");
            recordProv("normalizedName");
          }
        }
      }
      recordProv("canonicalName");
    } else {
      recordSkip(
        "canonicalName",
        decision.reason,
        incoming.canonicalName,
        decision.reason === "LOCKED_FIELD" || decision.reason === "LOWER_TRUST_TIER"
      );
    }
  }

  // 3. verificationStatus (Monotonic Ladder + T7/T8 Isolation)
  if (incoming.verificationStatus !== undefined) {
    const incStatus = incoming.verificationStatus as VerificationStatus;
    const curStatus = (current.verificationStatus || "UNVERIFIED_AI") as VerificationStatus;
    if (lockedSet.has("verificationStatus") && !isHuman) {
      recordSkip("verificationStatus", "LOCKED_FIELD", incStatus, true);
    } else if (!isNonEmptyValue(incStatus)) {
      recordSkip("verificationStatus", "NO_NULL_CLOBBER", incStatus);
    } else if (incStatus === curStatus) {
      recordSkip("verificationStatus", "UNCHANGED", incStatus);
    } else if (isHuman) {
      merged.verificationStatus = incStatus;
      changedFields.push("verificationStatus");
      recordProv("verificationStatus");
    } else {
      const incRank = VERIFICATION_STATUS_RANK[incStatus];
      const curRank = VERIFICATION_STATUS_RANK[curStatus] ?? VERIFICATION_STATUS_RANK.UNVERIFIED_AI;
      const tierCap = maxVerificationRankForTier(sourceTier);

      if (curStatus === "REJECTED" || curStatus === "FLAGGED_CONFLICT") {
        // ONLY T1_HUMAN_LOCKED may un-reject a REJECTED entity or clear an unresolved FLAGGED_CONFLICT!
        recordSkip("verificationStatus", "SYSTEM_OF_RECORD_VIOLATION", incStatus, true);
      } else if (incRank === undefined) {
        recordSkip("verificationStatus", "SYSTEM_OF_RECORD_VIOLATION", incStatus, true);
      } else if (incRank > tierCap) {
        // e.g. T7/T8 attempting VERIFIED_GOV / VERIFIED_BL / HUMAN_VERIFIED
        recordSkip("verificationStatus", "SYSTEM_OF_RECORD_VIOLATION", incStatus, true);
      } else if (incRank < curRank) {
        // Monotonic: automated sources cannot downgrade verified entities
        recordSkip("verificationStatus", "MONOTONIC_DOWNGRADE_BLOCKED", incStatus, true);
      } else {
        merged.verificationStatus = incStatus;
        changedFields.push("verificationStatus");
        recordProv("verificationStatus");
      }
    }
  }

  // 4. importExperience (Monotonic Ladder: PROVEN_FDA > PROVEN_BL > PROVEN_WEB > LIKELY > LOW > UNKNOWN)
  if (incoming.importExperience !== undefined) {
    const incExp = incoming.importExperience as ImportExperienceLevel;
    const curExp = (current.importExperience || "UNKNOWN") as ImportExperienceLevel;
    if (lockedSet.has("importExperience") && !isHuman) {
      recordSkip("importExperience", "LOCKED_FIELD", incExp, true);
    } else if (!isNonEmptyValue(incExp)) {
      recordSkip("importExperience", "NO_NULL_CLOBBER", incExp);
    } else if (incExp === curExp) {
      recordSkip("importExperience", "UNCHANGED", incExp);
    } else if (isHuman) {
      merged.importExperience = incExp;
      changedFields.push("importExperience");
      recordProv("importExperience");
    } else {
      const incRank = IMPORT_EXPERIENCE_RANK[incExp];
      const curRank = IMPORT_EXPERIENCE_RANK[curExp] ?? IMPORT_EXPERIENCE_RANK.UNKNOWN;
      const tierCap = maxImportExperienceForTier(sourceTier);

      if (incRank === undefined || incRank > tierCap) {
        // Law 4: T7/T8 CANNOT set PROVEN_FDA, PROVEN_BL, or unapproved PROVEN_WEB
        recordSkip("importExperience", "SYSTEM_OF_RECORD_VIOLATION", incExp, true);
      } else if (incRank <= curRank) {
        recordSkip("importExperience", "MONOTONIC_DOWNGRADE_BLOCKED", incExp, true);
      } else {
        merged.importExperience = incExp;
        changedFields.push("importExperience");
        recordProv("importExperience");
      }
    }
  }

  // 5. website & rootDomain (SKIP_DOMAINS + SSRF validation, No Null-Clobber)
  if (incoming.website !== undefined) {
    const rawSite = typeof incoming.website === "string" ? incoming.website.trim() : null;
    if (!rawSite && !isHuman) {
      recordSkip("website", "NO_NULL_CLOBBER", incoming.website);
    } else if (rawSite) {
      const domRes = extractRegistrableDomain(rawSite);
      if (!domRes.domain) {
        recordSkip("website", "INVALID_DOMAIN_OR_SKIP_DOMAIN", rawSite, true);
      } else {
        const decision = canWriteScalarField({
          field: "website",
          currentVal: current.website,
          incomingVal: rawSite,
          sourceTier,
          fetchedAt,
          provenance,
          current,
          lockedSet,
        });
        if (decision.allowed) {
          if (!decision.upgradeProvenanceOnly) {
            merged.website = rawSite;
            changedFields.push("website");
            if ((!lockedSet.has("rootDomain") || isHuman) && domRes.domain !== merged.rootDomain) {
              merged.rootDomain = domRes.domain;
              changedFields.push("rootDomain");
              recordProv("rootDomain");
            }
          }
          recordProv("website");
        } else {
          recordSkip(
            "website",
            decision.reason,
            rawSite,
            decision.reason === "LOCKED_FIELD" || decision.reason === "LOWER_TRUST_TIER"
          );
        }
      }
    } else if (isHuman && current.website) {
      merged.website = null;
      changedFields.push("website");
      recordProv("website");
    }
  } else if (incoming.rootDomain !== undefined) {
    const rawDom = typeof incoming.rootDomain === "string" ? incoming.rootDomain.trim() : null;
    if (!rawDom && !isHuman) {
      recordSkip("rootDomain", "NO_NULL_CLOBBER", incoming.rootDomain);
    } else if (rawDom) {
      const domRes = extractRegistrableDomain(rawDom);
      if (!domRes.domain) {
        recordSkip("rootDomain", "INVALID_DOMAIN_OR_SKIP_DOMAIN", rawDom, true);
      } else {
        const decision = canWriteScalarField({
          field: "rootDomain",
          currentVal: current.rootDomain,
          incomingVal: domRes.domain,
          sourceTier,
          fetchedAt,
          provenance,
          current,
          lockedSet,
        });
        if (decision.allowed) {
          if (!decision.upgradeProvenanceOnly) {
            merged.rootDomain = domRes.domain;
            changedFields.push("rootDomain");
          }
          recordProv("rootDomain");
        } else {
          recordSkip("rootDomain", decision.reason, rawDom, decision.reason === "LOCKED_FIELD" || decision.reason === "LOWER_TRUST_TIER");
        }
      }
    }
  }

  // 6. address & city (Country-consistency validated)
  if (incoming.address !== undefined) {
    const rawAddr = typeof incoming.address === "string" ? incoming.address.trim() : null;
    if (!rawAddr && !isHuman) {
      recordSkip("address", "NO_NULL_CLOBBER", incoming.address);
    } else if (
      rawAddr &&
      !isHuman &&
      enforceCountry &&
      current.countryCode &&
      !isLocationStrictlyInCountry(current.countryCode, { address: rawAddr })
    ) {
      recordSkip("address", "COUNTRY_MISMATCH", rawAddr, true);
    } else if (
      rawAddr &&
      !isHuman &&
      shouldPreserveExistingAddressOverCoarser(current.address, rawAddr)
    ) {
      // Address Precision Guard: never clobber a fuller street-numbered address with a street-name-only string (e.g. ACRA)
      recordSkip("address", "COARSER_ADDRESS_BLOCKED", rawAddr, false);
    } else {
      const decision = canWriteScalarField({
        field: "address",
        currentVal: current.address,
        incomingVal: rawAddr,
        sourceTier,
        fetchedAt,
        provenance,
        current,
        lockedSet,
      });
      if (decision.allowed) {
        if (!decision.upgradeProvenanceOnly) {
          merged.address = rawAddr;
          changedFields.push("address");
        }
        recordProv("address");
      } else {
        recordSkip(
          "address",
          decision.reason,
          rawAddr,
          decision.reason === "LOCKED_FIELD" || decision.reason === "LOWER_TRUST_TIER"
        );
      }
    }
  }

  if (incoming.city !== undefined) {
    const rawCity = typeof incoming.city === "string" ? incoming.city.trim() : null;
    const decision = canWriteScalarField({
      field: "city",
      currentVal: current.city,
      incomingVal: rawCity,
      sourceTier,
      fetchedAt,
      provenance,
      current,
      lockedSet,
    });
    if (decision.allowed) {
      if (!decision.upgradeProvenanceOnly) {
        merged.city = rawCity;
        changedFields.push("city");
      }
      recordProv("city");
    } else {
      recordSkip("city", decision.reason, rawCity, decision.reason === "LOCKED_FIELD" || decision.reason === "LOWER_TRUST_TIER");
    }
  }

  // 7. phone & whatsappDigits (Country-consistency & E.164 validated)
  if (incoming.phone !== undefined) {
    const rawPhone = typeof incoming.phone === "string" ? incoming.phone.trim() : null;
    if (!rawPhone && !isHuman) {
      recordSkip("phone", "NO_NULL_CLOBBER", incoming.phone);
    } else if (
      rawPhone &&
      !isHuman &&
      enforceCountry &&
      current.countryCode &&
      !isLocationStrictlyInCountry(current.countryCode, { phone: rawPhone })
    ) {
      recordSkip("phone", "COUNTRY_MISMATCH", rawPhone, true);
    } else {
      const parsedPhone = rawPhone ? normalizePhoneE164(rawPhone, current.countryCode) : null;
      const valueToStore = parsedPhone ? parsedPhone.e164 : rawPhone;
      const decision = canWriteScalarField({
        field: "phone",
        currentVal: current.phone,
        incomingVal: valueToStore,
        sourceTier,
        fetchedAt,
        provenance,
        current,
        lockedSet,
      });
      if (decision.allowed) {
        if (!decision.upgradeProvenanceOnly) {
          merged.phone = valueToStore;
          changedFields.push("phone");
          if (parsedPhone?.whatsappDigits && (!lockedSet.has("whatsappDigits") || isHuman)) {
            if (parsedPhone.whatsappDigits !== merged.whatsappDigits) {
              merged.whatsappDigits = parsedPhone.whatsappDigits;
              changedFields.push("whatsappDigits");
              recordProv("whatsappDigits");
            }
          }
        }
        recordProv("phone");
      } else {
        recordSkip(
          "phone",
          decision.reason,
          rawPhone,
          decision.reason === "LOCKED_FIELD" || decision.reason === "LOWER_TRUST_TIER"
        );
      }
    }
  }

  if (incoming.whatsappDigits !== undefined && !changedFields.includes("whatsappDigits")) {
    const rawWa = typeof incoming.whatsappDigits === "string" ? incoming.whatsappDigits.replace(/\D/g, "") : null;
    const validatedWa =
      isHuman || !rawWa
        ? rawWa || null
        : extractMobileWhatsappDigits(`+${rawWa}`, current.countryCode, true);
    if (!isHuman && rawWa && !validatedWa) {
      recordSkip("whatsappDigits", "NON_MOBILE_WHATSAPP_BLOCKED", incoming.whatsappDigits, false);
    } else {
      const decision = canWriteScalarField({
        field: "whatsappDigits",
        currentVal: current.whatsappDigits,
        incomingVal: validatedWa,
        sourceTier,
        fetchedAt,
        provenance,
        current,
        lockedSet,
      });
      if (decision.allowed) {
        if (!decision.upgradeProvenanceOnly) {
          merged.whatsappDigits = validatedWa;
          changedFields.push("whatsappDigits");
        }
        recordProv("whatsappDigits");
      } else {
        recordSkip("whatsappDigits", decision.reason, incoming.whatsappDigits, decision.reason === "LOCKED_FIELD" || decision.reason === "LOWER_TRUST_TIER");
      }
    }
  }

  // 8. generalEmail (T7/T8 restricted to non-free corporate domain matching entity.rootDomain)
  if (incoming.generalEmail !== undefined) {
    const rawEmail = typeof incoming.generalEmail === "string" ? incoming.generalEmail.trim() : null;
    if (!rawEmail && !isHuman) {
      recordSkip("generalEmail", "NO_NULL_CLOBBER", incoming.generalEmail);
    } else if (rawEmail) {
      const normEmail = normalizeEmail(rawEmail);
      const effectiveRootDomain = merged.rootDomain || current.rootDomain || null;
      if (!normEmail) {
        recordSkip("generalEmail", "INVALID_EMAIL", rawEmail, true);
      } else if ((sourceTier === "T7_AI_AGENT" || sourceTier === "T8_HEURISTIC") && isFreeEmailDomain(normEmail)) {
        recordSkip("generalEmail", "FREE_EMAIL_BLOCKED", rawEmail, true);
      } else if (
        (sourceTier === "T7_AI_AGENT" || sourceTier === "T8_HEURISTIC") &&
        (!effectiveRootDomain || !doesEmailMatchRootDomain(normEmail, effectiveRootDomain))
      ) {
        recordSkip("generalEmail", "EMAIL_DOMAIN_MISMATCH", rawEmail, true);
      } else {
        const decision = canWriteScalarField({
          field: "generalEmail",
          currentVal: current.generalEmail,
          incomingVal: normEmail,
          sourceTier,
          fetchedAt,
          provenance,
          current,
          lockedSet,
        });
        if (decision.allowed) {
          if (!decision.upgradeProvenanceOnly) {
            merged.generalEmail = normEmail;
            changedFields.push("generalEmail");
          }
          recordProv("generalEmail");
        } else {
          recordSkip(
            "generalEmail",
            decision.reason,
            rawEmail,
            decision.reason === "LOCKED_FIELD" || decision.reason === "LOWER_TRUST_TIER"
          );
        }
      }
    } else if (isHuman && current.generalEmail) {
      merged.generalEmail = null;
      changedFields.push("generalEmail");
      recordProv("generalEmail");
    }
  }

  // 9. entityRole (Law 1 Lock Law first; T7 audited commercial role outranks T2/T3 naive FDA/BL defaults,
  //    while never letting automated sources degrade a known role back to UNCLEAR)
  if (incoming.entityRole !== undefined) {
    const incRole = incoming.entityRole;
    const curRole = current.entityRole;

    if (lockedSet.has("entityRole") && !isHuman) {
      recordSkip("entityRole", "LOCKED_FIELD", incRole, true);
    } else if (!isHuman && curRole && curRole !== "UNCLEAR" && incRole === "UNCLEAR") {
      recordSkip("entityRole", "ROLE_FLOOR_PROTECTED", incRole, true);
    } else if (!isHuman && curRole === "UNCLEAR" && isNonEmptyValue(incRole) && incRole !== "UNCLEAR") {
      merged.entityRole = incRole;
      changedFields.push("entityRole");
      recordProv("entityRole");
    } else {
      const decision = canWriteScalarField({
        field: "entityRole",
        currentVal: curRole === "UNCLEAR" ? null : curRole,
        incomingVal: incRole,
        sourceTier,
        fetchedAt,
        provenance,
        current,
        lockedSet,
      });
      if (decision.allowed) {
        if (!decision.upgradeProvenanceOnly && incRole) {
          merged.entityRole = incRole;
          changedFields.push("entityRole");
        }
        recordProv("entityRole");
      } else {
        recordSkip(
          "entityRole",
          decision.reason,
          incRole,
          decision.reason === "LOCKED_FIELD" || decision.reason === "LOWER_TRUST_TIER"
        );
      }
    }
  }

  // 10. factoryFit, obmFit, oemFit
  if (incoming.factoryFit !== undefined) {
    const decision = canWriteScalarField({
      field: "factoryFit",
      currentVal: current.factoryFit === "UNKNOWN" ? null : current.factoryFit,
      incomingVal: incoming.factoryFit === "UNKNOWN" ? null : incoming.factoryFit,
      sourceTier,
      fetchedAt,
      provenance,
      current,
      lockedSet,
    });
    if (decision.allowed) {
      if (!decision.upgradeProvenanceOnly && incoming.factoryFit) {
        merged.factoryFit = incoming.factoryFit;
        changedFields.push("factoryFit");
      }
      recordProv("factoryFit");
    } else {
      recordSkip("factoryFit", decision.reason, incoming.factoryFit, decision.reason === "LOCKED_FIELD" || decision.reason === "LOWER_TRUST_TIER");
    }
  }

  for (const boolField of ["obmFit", "oemFit"] as const) {
    if (incoming[boolField] !== undefined) {
      const decision = canWriteScalarField({
        field: boolField,
        currentVal: provenance[boolField] ? current[boolField] : current[boolField] ? true : null,
        incomingVal: incoming[boolField],
        sourceTier,
        fetchedAt,
        provenance,
        current,
        lockedSet,
      });
      if (decision.allowed) {
        if (!decision.upgradeProvenanceOnly && typeof incoming[boolField] === "boolean") {
          merged[boolField] = incoming[boolField];
          changedFields.push(boolField);
        }
        recordProv(boolField);
      } else {
        recordSkip(boolField, decision.reason, incoming[boolField], decision.reason === "LOCKED_FIELD" || decision.reason === "LOWER_TRUST_TIER");
      }
    }
  }

  // 11. qualificationSummaryTh, aiOriginsJson, aiPitchesByProductJson (T1 > T7 > T8; NEVER writes provenOriginsJson)
  if (incoming.qualificationSummaryTh !== undefined) {
    const rawSum = typeof incoming.qualificationSummaryTh === "string" ? incoming.qualificationSummaryTh.trim() : null;
    const decision = canWriteScalarField({
      field: "qualificationSummaryTh",
      currentVal: current.qualificationSummaryTh,
      incomingVal: rawSum,
      sourceTier,
      fetchedAt,
      provenance,
      current,
      lockedSet,
    });
    if (decision.allowed) {
      if (!decision.upgradeProvenanceOnly) {
        merged.qualificationSummaryTh = rawSum;
        changedFields.push("qualificationSummaryTh");
      }
      recordProv("qualificationSummaryTh");
    } else {
      recordSkip("qualificationSummaryTh", decision.reason, rawSum, decision.reason === "LOCKED_FIELD" || decision.reason === "LOWER_TRUST_TIER");
    }
  }

  if (incoming.aiOriginsJson !== undefined) {
    const cleanOrigins = Array.isArray(incoming.aiOriginsJson)
      ? Array.from(
          new Set(
            incoming.aiOriginsJson
              .map((o) => String(o || "").trim().toUpperCase())
              .filter(Boolean)
          )
        )
      : null;
    const decision = canWriteScalarField({
      field: "aiOriginsJson",
      currentVal: current.aiOriginsJson,
      incomingVal: cleanOrigins && cleanOrigins.length > 0 ? cleanOrigins : null,
      sourceTier,
      fetchedAt,
      provenance,
      current,
      lockedSet,
    });
    if (decision.allowed) {
      if (!decision.upgradeProvenanceOnly && cleanOrigins) {
        merged.aiOriginsJson = cleanOrigins;
        changedFields.push("aiOriginsJson");
      }
      recordProv("aiOriginsJson");
    } else {
      recordSkip("aiOriginsJson", decision.reason, incoming.aiOriginsJson, decision.reason === "LOCKED_FIELD" || decision.reason === "LOWER_TRUST_TIER");
    }
  }

  if (incoming.aiPitchesByProductJson !== undefined) {
    const incPitches =
      incoming.aiPitchesByProductJson &&
      typeof incoming.aiPitchesByProductJson === "object" &&
      !Array.isArray(incoming.aiPitchesByProductJson)
        ? incoming.aiPitchesByProductJson
        : null;
    if (lockedSet.has("aiPitchesByProductJson") && !isHuman) {
      recordSkip("aiPitchesByProductJson", "LOCKED_FIELD", incoming.aiPitchesByProductJson, true);
    } else if (!incPitches || Object.keys(incPitches).length === 0) {
      recordSkip("aiPitchesByProductJson", "NO_NULL_CLOBBER", incoming.aiPitchesByProductJson);
    } else {
      const existingProv = provenance.aiPitchesByProductJson;
      const existingRank = existingProv
        ? getFieldPrecedenceRank("aiPitchesByProductJson", existingProv.tier)
        : 0;
      const incomingRank = getFieldPrecedenceRank("aiPitchesByProductJson", sourceTier);
      if (isHuman || incomingRank >= existingRank) {
        merged.aiPitchesByProductJson = {
          ...(current.aiPitchesByProductJson || {}),
          ...incPitches,
        };
        changedFields.push("aiPitchesByProductJson");
        recordProv("aiPitchesByProductJson");
      } else {
        recordSkip("aiPitchesByProductJson", "LOWER_TRUST_TIER", incPitches, true);
      }
    }
  }

  // Optional auto-lock when human explicitly edits fields
  if (isHuman && options?.autoLockHumanEdits && changedFields.length > 0) {
    const updatedLocks = new Set<string>(merged.lockedFields || []);
    for (const f of changedFields) updatedLocks.add(f);
    merged.lockedFields = Array.from(updatedLocks);
  }

  merged.fieldProvenanceJson = provenance;

  return {
    merged,
    changedFields,
    skippedFields,
    conflicts,
    demotedAliases,
    fieldProvenanceJson: provenance,
  };
}

// ============================================================================
// CONTACT SURVIVORSHIP MERGER (`ExportEntityContact`)
// ============================================================================

export interface ExportContactMutableState {
  contactType: "PERSON" | "ROLE_INBOX" | string;
  fullName?: string | null;
  normalizedName?: string | null;
  jobTitle?: string | null;
  department?: string | null;
  email?: string | null;
  emailNormalized?: string | null;
  emailStatus: ContactEmailStatus | string;
  phone?: string | null;
  whatsappDigits?: string | null;
  linkedinUrl?: string | null;
  linkedinSlug?: string | null;
  employmentStatus?: string | null;
  sourceProvider?: string | null;
  confidence?: number;
  outreachStatus: ContactOutreachStatus | string;
  crmContactId?: string | null;
  verifiedAt?: Date | null;
  lockedFields?: string[] | null;
  countryCode?: string | null;
  [key: string]: unknown;
}

export interface MergeContactOptions {
  /** Entity's verified root domain — enforced on `T7`/`T8` email writes. */
  entityRootDomain?: string | null;
  /** Entity's ISO-2 country code — used for E.164 phone parsing. */
  countryCode?: string | null;
  /** Optional provider label to record when higher-ranked data updates the contact. */
  sourceProvider?: string;
}

export interface MergeContactResult {
  merged: ExportContactMutableState;
  changedFields: string[];
  skippedFields: Array<{ field: string; reason: MergeSkipReason; incomingValue: unknown }>;
  conflicts: Array<{
    field: string;
    currentValue: unknown;
    incomingValue: unknown;
    reason: MergeSkipReason;
  }>;
}

const GIANT_B2C_HOTLINE_TITLE_REGEX =
  /\b(?:customer\s*care\s*hotline|consumer\s*(?:care|service|support|hotline)|parent\s*(?:care|support|hotline)|care\s*hotline|careline|helpline|help\s*desk|after[- ]?sales\s*support|hotline)\b/i;

const GIANT_B2C_HOTLINE_EMAIL_LOCAL_REGEX =
  /^(?:consumer|consumercare|consumerservice|careline|parentcare|helpline|helpdesk|hotline)$/i;

/**
 * Refined B2C hotline guard for contact survivorship:
 * Keeps SME sole-inboxes (e.g. `customercare@vanityconnections.com`, `cus_ser@eritagroup.com`)
 * as `COMMERCIAL` unless paired with explicit giant B2C consumer/parent hotline signals
 * (`Customer Care Hotline`, `Consumer Care`, `Parent Care`, `Helpline`, `Careline`, etc.).
 */
export function shouldDowngradeCommercialToB2cSupport(contact: {
  fullName?: string | null;
  jobTitle?: string | null;
  email?: string | null;
}): boolean {
  if (!isB2cSupportContact(contact)) return false;
  const nameOrTitle = `${contact.fullName ?? ""} ${contact.jobTitle ?? ""}`.trim();
  if (nameOrTitle && GIANT_B2C_HOTLINE_TITLE_REGEX.test(nameOrTitle)) {
    return true;
  }
  const email = (contact.email ?? "").trim().toLowerCase();
  const atIdx = email.indexOf("@");
  if (atIdx > 0) {
    const localCompact = email.slice(0, atIdx).replace(/[._-]+/g, "");
    if (GIANT_B2C_HOTLINE_EMAIL_LOCAL_REGEX.test(localCompact)) {
      return true;
    }
  }
  return false;
}

function inferContactCurrentTier(current: ExportContactMutableState): SourceTrustTier {
  if (current.sourceProvider) {
    return getSourceTrustTierForProvider(current.sourceProvider);
  }
  if (current.emailStatus === "VERIFIED") return "T5_VERIFIED_CONTACT_API";
  return "T7_AI_AGENT";
}

/**
 * Merges incoming updates into an `ExportEntityContact` record enforcing:
 * - `lockedFields` protection (Law 1)
 * - No Null-Clobber (Law 2)
 * - Never downgrades `VERIFIED` email to `UNVERIFIED` / `CATCH_ALL`
 * - `T7`/`T8` can NEVER set `emailStatus="VERIFIED"` or non-null `verifiedAt`, and must match `entityRootDomain` (no free email)
 * - `T2–T8` can NEVER touch or reset `outreachStatus` or `crmContactId`
 * - Rejects placeholder contact names (`"Executive Contact"`, `"N/A"`, `"Admin"`)
 */
export function mergeContactFields(
  current: ExportContactMutableState,
  incoming: Partial<ExportContactMutableState>,
  sourceTier: SourceTrustTier,
  fetchedAt: Date = new Date(),
  options?: MergeContactOptions
): MergeContactResult {
  const merged: ExportContactMutableState = {
    ...current,
    lockedFields: Array.isArray(current.lockedFields) ? [...current.lockedFields] : [],
  };

  const lockedSet = new Set<string>(Array.isArray(current.lockedFields) ? current.lockedFields : []);
  const changedFields: string[] = [];
  const skippedFields: MergeContactResult["skippedFields"] = [];
  const conflicts: MergeContactResult["conflicts"] = [];

  const isHuman = sourceTier === "T1_HUMAN_LOCKED";
  const isAiOrHeuristic = sourceTier === "T7_AI_AGENT" || sourceTier === "T8_HEURISTIC";
  const canVerifyEmail = sourceTier === "T1_HUMAN_LOCKED" || sourceTier === "T5_VERIFIED_CONTACT_API";

  const currentTier = inferContactCurrentTier(current);
  const currentRank = CONTACT_FIELD_PRECEDENCE[currentTier];
  const incomingRank = CONTACT_FIELD_PRECEDENCE[sourceTier];

  const recordSkip = (
    field: string,
    reason: MergeSkipReason,
    incomingValue: unknown,
    isConflict = false
  ) => {
    skippedFields.push({ field, reason, incomingValue });
    if (isConflict) {
      conflicts.push({
        field,
        currentValue: current[field],
        incomingValue,
        reason,
      });
    }
  };

  // 1. Law 4: CRM / Outreach fields (`outreachStatus`, `crmContactId`) are T1 HUMAN/CRM ONLY!
  for (const protectedField of ["outreachStatus", "crmContactId"] as const) {
    if (incoming[protectedField] !== undefined) {
      if (!isHuman) {
        recordSkip(protectedField, "CRM_OUTREACH_PROTECTED", incoming[protectedField], true);
      } else if (incoming[protectedField] !== current[protectedField]) {
        merged[protectedField] = incoming[protectedField] as never;
        changedFields.push(protectedField);
      }
    }
  }

  // 2. fullName & normalizedName (reject placeholder names!)
  if (incoming.fullName !== undefined) {
    const rawName = typeof incoming.fullName === "string" ? incoming.fullName.trim() : null;
    if (lockedSet.has("fullName") && !isHuman) {
      recordSkip("fullName", "LOCKED_FIELD", rawName, true);
    } else if (!rawName && !isHuman) {
      recordSkip("fullName", "NO_NULL_CLOBBER", rawName);
    } else if (rawName && isPlaceholderContactName(rawName)) {
      recordSkip("fullName", "PLACEHOLDER_NAME_REJECTED", rawName, true);
    } else if (rawName) {
      const currentEmpty = !isNonEmptyValue(current.fullName) || isPlaceholderContactName(current.fullName);
      if (isHuman || currentEmpty || incomingRank > currentRank) {
        if (rawName !== current.fullName) {
          merged.fullName = rawName;
          merged.normalizedName = normalizeEntityName(rawName) || rawName.toLowerCase();
          changedFields.push("fullName", "normalizedName");
        }
      } else if (rawName !== current.fullName) {
        recordSkip("fullName", "LOWER_TRUST_TIER", rawName, true);
      }
    }
  }

  // 3. email, emailNormalized, emailStatus, verifiedAt
  const currentEmailVerified = current.emailStatus === "VERIFIED" && isNonEmptyValue(current.emailNormalized || current.email);
  const incomingEmailRaw = incoming.email !== undefined ? incoming.email : incoming.emailNormalized;

  if (incomingEmailRaw !== undefined) {
    const rawStr = typeof incomingEmailRaw === "string" ? incomingEmailRaw.trim() : null;
    if (lockedSet.has("email") && !isHuman) {
      recordSkip("email", "LOCKED_FIELD", rawStr, true);
    } else if (!rawStr && !isHuman) {
      recordSkip("email", "NO_NULL_CLOBBER", rawStr);
    } else if (rawStr) {
      const normEmail = normalizeEmail(rawStr);
      if (!normEmail) {
        recordSkip("email", "INVALID_EMAIL", rawStr, true);
      } else if (isAiOrHeuristic && isFreeEmailDomain(normEmail)) {
        recordSkip("email", "FREE_EMAIL_BLOCKED", rawStr, true);
      } else if (
        isAiOrHeuristic &&
        (!options?.entityRootDomain || !doesEmailMatchRootDomain(normEmail, options.entityRootDomain))
      ) {
        recordSkip("email", "EMAIL_DOMAIN_MISMATCH", rawStr, true);
      } else {
        const curNorm = normalizeEmail(current.emailNormalized || current.email);
        const sameEmail = curNorm === normEmail;
        const incomingWantsVerified = incoming.emailStatus === "VERIFIED" && canVerifyEmail;

        if (!isHuman && currentEmailVerified && !sameEmail && !incomingWantsVerified) {
          // NEVER replace a VERIFIED email with an UNVERIFIED / lower-trust email!
          recordSkip("email", "VERIFIED_EMAIL_PROTECTED", rawStr, true);
        } else if (isHuman || !curNorm || sameEmail || incomingRank > currentRank || incomingWantsVerified) {
          if (!sameEmail) {
            merged.email = normEmail;
            merged.emailNormalized = normEmail;
            changedFields.push("email", "emailNormalized");
          }
        } else {
          recordSkip("email", "LOWER_TRUST_TIER", rawStr, true);
        }
      }
    }
  }

  // emailStatus & verifiedAt rules
  if (incoming.emailStatus !== undefined || incoming.verifiedAt !== undefined) {
    const incStatus = incoming.emailStatus as ContactEmailStatus | undefined;
    const curStatus = (current.emailStatus || "UNVERIFIED") as ContactEmailStatus;

    if (lockedSet.has("emailStatus") && !isHuman) {
      recordSkip("emailStatus", "LOCKED_FIELD", incStatus, true);
    } else if (isHuman) {
      if (incStatus && incStatus !== curStatus) {
        merged.emailStatus = incStatus;
        changedFields.push("emailStatus");
      }
      if (incoming.verifiedAt !== undefined) {
        merged.verifiedAt = incoming.verifiedAt;
        changedFields.push("verifiedAt");
      } else if (incStatus === "VERIFIED" && !merged.verifiedAt) {
        merged.verifiedAt = fetchedAt;
        changedFields.push("verifiedAt");
      }
    } else {
      // Non-human rules:
      // 1. T7/T8 (and any non-T1/T5 tier) MUST NEVER set VERIFIED or non-null verifiedAt!
      let blockedStatusOrTimestamp = false;
      if (incStatus === "VERIFIED" && !canVerifyEmail) {
        recordSkip("emailStatus", "SYSTEM_OF_RECORD_VIOLATION", incStatus, true);
        blockedStatusOrTimestamp = true;
        if (curStatus !== "VERIFIED") {
          merged.emailStatus = curStatus || "UNVERIFIED";
          merged.verifiedAt = null;
        }
      }
      if (incoming.verifiedAt && !canVerifyEmail) {
        recordSkip("verifiedAt", "SYSTEM_OF_RECORD_VIOLATION", incoming.verifiedAt, true);
        blockedStatusOrTimestamp = true;
        if (curStatus !== "VERIFIED") {
          merged.verifiedAt = null;
        }
      }

      if (!blockedStatusOrTimestamp) {
        if (
          curStatus === "VERIFIED" &&
          incStatus &&
          incStatus !== "VERIFIED" &&
          !(incStatus === "BOUNCED" && sourceTier === "T5_VERIFIED_CONTACT_API")
        ) {
          // NEVER downgrade VERIFIED email to UNVERIFIED or CATCH_ALL!
          recordSkip("emailStatus", "VERIFIED_EMAIL_PROTECTED", incStatus, true);
        } else if (incStatus && incStatus !== curStatus) {
          // Allowed promotion (e.g. UNVERIFIED -> VERIFIED from T5, or UNVERIFIED -> CATCH_ALL)
          if (incStatus === "VERIFIED" && canVerifyEmail) {
            merged.emailStatus = "VERIFIED";
            merged.verifiedAt = incoming.verifiedAt ?? fetchedAt;
            changedFields.push("emailStatus", "verifiedAt");
          } else if (incStatus === "BOUNCED" && sourceTier === "T5_VERIFIED_CONTACT_API") {
            merged.emailStatus = "BOUNCED";
            changedFields.push("emailStatus");
          } else if (curStatus === "UNVERIFIED" && incStatus === "CATCH_ALL" && canVerifyEmail) {
            merged.emailStatus = "CATCH_ALL";
            changedFields.push("emailStatus");
          }
        }
      }
    }
  }

  // Enforce invariant: if emailStatus is NOT VERIFIED and source is T7/T8, verifiedAt must stay null unless previously verified
  if (isAiOrHeuristic && merged.emailStatus !== "VERIFIED") {
    merged.verifiedAt = null;
  }

  // 4. linkedinUrl & linkedinSlug
  if (incoming.linkedinUrl !== undefined) {
    const rawUrl = typeof incoming.linkedinUrl === "string" ? incoming.linkedinUrl.trim() : null;
    if (lockedSet.has("linkedinUrl") && !isHuman) {
      recordSkip("linkedinUrl", "LOCKED_FIELD", rawUrl, true);
    } else if (!rawUrl && !isHuman) {
      recordSkip("linkedinUrl", "NO_NULL_CLOBBER", rawUrl);
    } else if (rawUrl) {
      const slug = normalizeLinkedinSlug(rawUrl);
      if (slug) {
        const currentEmpty = !isNonEmptyValue(current.linkedinSlug);
        if (isHuman || currentEmpty || incomingRank > currentRank) {
          if (slug !== merged.linkedinSlug) {
            merged.linkedinUrl = rawUrl;
            merged.linkedinSlug = slug;
            changedFields.push("linkedinUrl", "linkedinSlug");
          }
        } else if (slug !== merged.linkedinSlug) {
          recordSkip("linkedinUrl", "LOWER_TRUST_TIER", rawUrl, true);
        }
      }
    }
  }

  // 5. jobTitle, department, phone, whatsappDigits, contactType
  for (const field of ["jobTitle", "department"] as const) {
    if (incoming[field] !== undefined) {
      let val = typeof incoming[field] === "string" ? incoming[field].trim() : null;
      if (
        field === "department" &&
        !isHuman &&
        val &&
        val.toUpperCase() === "COMMERCIAL" &&
        shouldDowngradeCommercialToB2cSupport({
          fullName: merged.fullName ?? (typeof incoming.fullName === "string" ? incoming.fullName : null),
          jobTitle: merged.jobTitle ?? (typeof incoming.jobTitle === "string" ? incoming.jobTitle : null),
          email: merged.emailNormalized ?? (typeof incoming.email === "string" ? incoming.email : null),
        })
      ) {
        // Downgrade giant B2C consumer/parent support hotlines from COMMERCIAL -> SUPPORT
        // while preserving SME distributor sole-inboxes (e.g. customercare@, cus_ser@) as COMMERCIAL.
        val = "SUPPORT";
      }
      if (lockedSet.has(field) && !isHuman) {
        recordSkip(field, "LOCKED_FIELD", val, true);
      } else if (!val && !isHuman) {
        recordSkip(field, "NO_NULL_CLOBBER", val);
      } else if (val) {
        const curVal = current[field];
        const currentEmpty = !isNonEmptyValue(curVal);
        if (isHuman || currentEmpty || incomingRank > currentRank) {
          if (val !== curVal) {
            merged[field] = val;
            changedFields.push(field);
          }
        } else if (val !== curVal) {
          recordSkip(field, "LOWER_TRUST_TIER", val, true);
        }
      }
    }
  }

  if (incoming.phone !== undefined) {
    const rawPhone = typeof incoming.phone === "string" ? incoming.phone.trim() : null;
    if (lockedSet.has("phone") && !isHuman) {
      recordSkip("phone", "LOCKED_FIELD", rawPhone, true);
    } else if (!rawPhone && !isHuman) {
      recordSkip("phone", "NO_NULL_CLOBBER", rawPhone);
    } else if (rawPhone) {
      const parsed = normalizePhoneE164(rawPhone, options?.countryCode || current.countryCode);
      const val = parsed ? parsed.e164 : rawPhone;
      const currentEmpty = !isNonEmptyValue(current.phone);
      if (isHuman || currentEmpty || incomingRank > currentRank) {
        if (val !== current.phone) {
          merged.phone = val;
          changedFields.push("phone");
          if (parsed?.whatsappDigits && (!lockedSet.has("whatsappDigits") || isHuman)) {
            merged.whatsappDigits = parsed.whatsappDigits;
            changedFields.push("whatsappDigits");
          }
        }
      } else if (val !== current.phone) {
        recordSkip("phone", "LOWER_TRUST_TIER", rawPhone, true);
      }
    }
  }

  if (incoming.whatsappDigits !== undefined && !changedFields.includes("whatsappDigits")) {
    const rawWa = typeof incoming.whatsappDigits === "string" ? incoming.whatsappDigits.replace(/\D/g, "") : null;
    if (lockedSet.has("whatsappDigits") && !isHuman) {
      recordSkip("whatsappDigits", "LOCKED_FIELD", rawWa, true);
    } else if (!rawWa && !isHuman) {
      recordSkip("whatsappDigits", "NO_NULL_CLOBBER", incoming.whatsappDigits);
    } else if (rawWa) {
      const validatedWa = isHuman
        ? rawWa
        : extractMobileWhatsappDigits(`+${rawWa}`, options?.countryCode || current.countryCode, true);
      if (!validatedWa) {
        recordSkip("whatsappDigits", "NON_MOBILE_WHATSAPP_BLOCKED", incoming.whatsappDigits, false);
      } else {
        const currentEmpty = !isNonEmptyValue(current.whatsappDigits);
        if (isHuman || currentEmpty || incomingRank > currentRank) {
          if (validatedWa !== merged.whatsappDigits) {
            merged.whatsappDigits = validatedWa;
            changedFields.push("whatsappDigits");
          }
        } else if (validatedWa !== merged.whatsappDigits) {
          recordSkip("whatsappDigits", "LOWER_TRUST_TIER", rawWa, true);
        }
      }
    } else if (isHuman && current.whatsappDigits) {
      merged.whatsappDigits = null;
      changedFields.push("whatsappDigits");
    }
  }

  if (incoming.contactType !== undefined && incoming.contactType !== current.contactType) {
    if (lockedSet.has("contactType") && !isHuman) {
      recordSkip("contactType", "LOCKED_FIELD", incoming.contactType, true);
    } else if (
      !isHuman &&
      current.contactType === "PERSON" &&
      !isPlaceholderContactName(merged.fullName) &&
      incoming.contactType === "ROLE_INBOX"
    ) {
      recordSkip("contactType", "LOWER_TRUST_TIER", incoming.contactType, true);
    } else if (isHuman || incomingRank > currentRank) {
      merged.contactType = incoming.contactType;
      changedFields.push("contactType");
    }
  }

  if (options?.sourceProvider && changedFields.length > 0 && (isHuman || incomingRank > currentRank)) {
    merged.sourceProvider = options.sourceProvider;
  }

  return {
    merged,
    changedFields: Array.from(new Set(changedFields)),
    skippedFields,
    conflicts,
  };
}
