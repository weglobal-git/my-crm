/**
 * DB-Backed Export Intelligence Entity Resolver, Contact Upserter & Soft-Merge Engine
 * (Schema v2.1, Part 3 §§3.1–3.2).
 *
 * Single chokepoint shared by BOTH Next.js server routes AND standalone Node/tsx CLI scripts
 * (`scripts/export-agent-job.ts`, Phase 1 backfill, gov sync, and B/L ingestion).
 * Accepts `PrismaClient` directly (zero Next.js server-only guard).
 */

import { Prisma, type PrismaClient } from "@prisma/client";
import { capResponseSummaryJson, computeRequestHash } from "./api-cache-lease";
import {
  extractRegistrableDomain,
  normalizeEmail,
  normalizeLinkedinSlug,
} from "./domain-extractor";
import {
  computeBrandStemKey,
  computeMatchingCoreKey,
  isPlaceholderContactName,
  normalizeEntityName,
} from "./entity-normalizer";
import {
  recomputeExportEntityRollupsInTx,
  type RecomputedEntityRollup,
} from "./rollup-recomputer";
import {
  getSourceTrustTierForProvider,
  mergeContactFields,
  mergeEntityFields,
  type ContactEmailStatus,
  type ContactOutreachStatus,
  type EntityRole,
  type ExportContactMutableState,
  type ExportEntityMutableState,
  type FactoryFitLevel,
  type FieldProvenanceMap,
  type ImportExperienceLevel,
  type MergeContactResult,
  type MergeEntityResult,
  type SourceTrustTier,
  type VerificationStatus,
} from "./survivorship-merger";

export const MAX_SOURCE_SNAPSHOT_BYTES = 16 * 1024; // 16KB strict JSONB cap (§3.6 #3)

export const AUTHORITATIVE_ALIAS_KEY_TYPES: ReadonlySet<string> = new Set([
  "SG_UEN",
  "MY_SSM",
  "ID_NPWP",
  "ID_NIB",
  "PH_LTO",
  "PH_SEC",
  "AU_ABN",
  "UK_CH",
  "FR_SIREN",
  "NO_ORGNR",
  "FI_YTUNNUS",
  "JP_NTA",
]);

export const EXACT_EXTERNAL_ALIAS_KEY_TYPES: ReadonlySet<string> = new Set([
  "GOOGLE_PLACE_ID",
  "LEGACY_LEAD_ID",
]);

export const NAME_ALIAS_KEY_TYPES: ReadonlySet<string> = new Set([
  "LEGAL_NAME",
  "DBA_NAME",
  "BL_CONSIGNEE",
  "FDA_NAME",
]);

const AUTHORITATIVE_WRITER_TIERS: ReadonlySet<SourceTrustTier> = new Set([
  "T1_HUMAN_LOCKED",
  "T2_GOV_FDA",
  "T4_CORP_REGISTRY",
]);

const EVIDENCE_REVIEW_RANK: Record<string, number> = {
  REJECTED: 0,
  PENDING_REVIEW: 1,
  APPROVED: 2,
};

const OUTREACH_PROGRESS_RANK: Record<string, number> = {
  NEW: 0,
  DISQUALIFIED: 1,
  CONTACTED: 2,
  REPLIED: 3,
  MEETING: 4,
};

type DbClient = PrismaClient | Prisma.TransactionClient;

// ============================================================================
// 1. Active Root Resolution (Anti-Zombie Tombstone Traversal)
// ============================================================================

/**
 * Follows `ExportEntity.mergedIntoEntityId` chain (up to `maxDepth`, default 10)
 * to resolve the canonical `ACTIVE` root entity ID.
 * Returns `null` if `entityId` does not exist; throws if a cycle or depth overflow occurs.
 */
export async function resolveActiveEntityId(
  prisma: DbClient,
  entityId: string,
  maxDepth: number = 10
): Promise<string | null> {
  const startId = entityId.trim();
  if (!startId) return null;

  let currentId = startId;
  const visited = new Set<string>();

  for (let depth = 0; depth <= maxDepth; depth++) {
    if (visited.has(currentId)) {
      throw new Error(`Circular mergedIntoEntityId chain detected at entity ${currentId}`);
    }
    visited.add(currentId);

    const row = await prisma.exportEntity.findUnique({
      where: { id: currentId },
      select: { id: true, status: true, mergedIntoEntityId: true },
    });

    if (!row) {
      return depth === 0 ? null : currentId;
    }

    if (row.status === "ACTIVE" || !row.mergedIntoEntityId) {
      return row.id;
    }

    currentId = row.mergedIntoEntityId;
  }

  throw new Error(
    `ExportEntity merge chain exceeded maxDepth=${maxDepth} starting from ${startId}`
  );
}

// ============================================================================
// 2. Alias Normalization & Authoritative Conflict Detection
// ============================================================================

export interface EntityAliasInput {
  keyType: string;
  value: string;
  isAuthoritative?: boolean;
  sourceType?: string | null;
}

interface NormalizedAliasRecord {
  keyType: string;
  normalizedValue: string;
  rawValue: string;
  isAuthoritative: boolean;
  sourceType: string | null;
}

export interface AuthoritativeAliasConflict {
  keyType: string;
  existingValue: string;
  incomingValue: string;
  existingEntityId: string;
}

function normalizeAliasValue(keyType: string, rawValue: string): string | null {
  const trimmed = rawValue.trim();
  if (!trimmed) return null;

  if (NAME_ALIAS_KEY_TYPES.has(keyType)) {
    const norm = normalizeEntityName(trimmed);
    return norm || null;
  }
  if (keyType === "VERIFIED_DOMAIN") {
    return extractRegistrableDomain(trimmed).domain;
  }
  if (EXACT_EXTERNAL_ALIAS_KEY_TYPES.has(keyType)) {
    return trimmed;
  }
  // Government / corporate registry IDs (SG_UEN, AU_ABN, UK_CH, PH_LTO, etc.)
  return trimmed.replace(/\s+/g, " ").toUpperCase();
}

function normalizeIncomingAliases(
  aliases: EntityAliasInput[] | undefined,
  sourceTier: SourceTrustTier,
  defaultSourceType: string | null
): NormalizedAliasRecord[] {
  if (!aliases || aliases.length === 0) return [];
  const canAuthoritative = AUTHORITATIVE_WRITER_TIERS.has(sourceTier);
  const deduped = new Map<string, NormalizedAliasRecord>();

  for (const raw of aliases) {
    const keyType = (raw.keyType || "").trim().toUpperCase();
    if (!keyType) continue;
    const normalizedValue = normalizeAliasValue(keyType, raw.value || "");
    if (!normalizedValue) continue;

    // Law 4: Only T1/T2/T4 may ever persist isAuthoritative=true; T3/T5-T8 MUST write false.
    const wantsAuth =
      raw.isAuthoritative !== undefined
        ? Boolean(raw.isAuthoritative)
        : AUTHORITATIVE_ALIAS_KEY_TYPES.has(keyType);
    const isAuthoritative = canAuthoritative && wantsAuth;

    const dedupeKey = `${keyType}|${normalizedValue}`;
    const existing = deduped.get(dedupeKey);
    if (!existing || (isAuthoritative && !existing.isAuthoritative)) {
      deduped.set(dedupeKey, {
        keyType,
        normalizedValue,
        rawValue: raw.value.trim(),
        isAuthoritative,
        sourceType: raw.sourceType ?? defaultSourceType,
      });
    }
  }

  return Array.from(deduped.values());
}

async function detectAuthoritativeConflictsAgainstEntity(
  prisma: DbClient,
  existingEntityId: string,
  incomingAuthAliases: NormalizedAliasRecord[]
): Promise<AuthoritativeAliasConflict[]> {
  // Only mutually-exclusive legal registry IDs (SG_UEN, AU_ABN, UK_CH, etc.) trigger conflicts;
  // N:1 migration pointers like LEGACY_LEAD_ID or multi-branch GOOGLE_PLACE_ID may legitimately coexist.
  const exclusiveIncoming = incomingAuthAliases.filter((a) =>
    AUTHORITATIVE_ALIAS_KEY_TYPES.has(a.keyType)
  );
  if (exclusiveIncoming.length === 0) return [];
  const keyTypes = Array.from(new Set(exclusiveIncoming.map((a) => a.keyType)));

  const existingAuth = await prisma.exportEntityAlias.findMany({
    where: {
      entityId: existingEntityId,
      isAuthoritative: true,
      keyType: { in: keyTypes },
    },
    select: { keyType: true, normalizedValue: true },
  });

  if (existingAuth.length === 0) return [];

  const conflicts: AuthoritativeAliasConflict[] = [];
  for (const inc of exclusiveIncoming) {
    for (const ex of existingAuth) {
      if (ex.keyType === inc.keyType && ex.normalizedValue !== inc.normalizedValue) {
        conflicts.push({
          keyType: inc.keyType,
          existingValue: ex.normalizedValue,
          incomingValue: inc.normalizedValue,
          existingEntityId,
        });
      }
    }
  }
  return conflicts;
}

function defaultAliasKeyTypeForTier(
  tier: SourceTrustTier
): "LEGAL_NAME" | "DBA_NAME" | "BL_CONSIGNEE" | "FDA_NAME" {
  if (tier === "T2_GOV_FDA") return "FDA_NAME";
  if (tier === "T3_CUSTOMS_BL") return "BL_CONSIGNEE";
  if (tier === "T4_CORP_REGISTRY") return "LEGAL_NAME";
  return "DBA_NAME";
}

function defaultVerificationStatusForTier(tier: SourceTrustTier): VerificationStatus {
  switch (tier) {
    case "T1_HUMAN_LOCKED":
      return "HUMAN_VERIFIED";
    case "T2_GOV_FDA":
      return "VERIFIED_GOV";
    case "T3_CUSTOMS_BL":
      return "VERIFIED_BL";
    default:
      return "UNVERIFIED_AI";
  }
}

function defaultImportExperienceForTier(tier: SourceTrustTier): ImportExperienceLevel {
  switch (tier) {
    case "T2_GOV_FDA":
      return "PROVEN_FDA";
    case "T3_CUSTOMS_BL":
      return "PROVEN_BL";
    case "T7_AI_AGENT":
      return "LIKELY";
    default:
      return "UNKNOWN";
  }
}

/**
 * Caps `ExportEntitySource.sourceSnapshotJson` strictly <= 16KB UTF-8 and computes its SHA-256 hash.
 */
export function capSourceSnapshotJson(
  snapshot: unknown,
  maxBytes: number = MAX_SOURCE_SNAPSHOT_BYTES
): { capped: Prisma.InputJsonValue | null; payloadHash: string | null } {
  const capped = capResponseSummaryJson(snapshot, maxBytes);
  if (capped === null) {
    return { capped: null, payloadHash: null };
  }
  return {
    capped,
    payloadHash: computeRequestHash(capped),
  };
}

// ============================================================================
// 3. Entity Contact Upsert with Survivorship (`upsertEntityContact`)
// ============================================================================

export interface EntityContactInput {
  contactType?: "PERSON" | "ROLE_INBOX";
  fullName?: string | null;
  jobTitle?: string | null;
  department?: string | null;
  email?: string | null;
  emailStatus?: ContactEmailStatus;
  phone?: string | null;
  whatsappDigits?: string | null;
  linkedinUrl?: string | null;
  sourceProvider: string;
  confidence?: number;
  verifiedAt?: Date | null;
  providerSignalsJson?: Record<string, unknown>;
  outreachStatus?: ContactOutreachStatus;
  crmContactId?: string | null;
}

export interface UpsertEntityContactResult {
  action: "CREATED" | "UPDATED" | "UNCHANGED" | "SKIPPED";
  contactId: string | null;
  skipReason?: string;
  mergeResult?: MergeContactResult;
}

/**
 * Deduplicates and upserts an `ExportEntityContact` by `(entityId, emailNormalized)`,
 * `(entityId, linkedinSlug)`, or `(entityId, normalizedName)` (for PERSON), strictly
 * enforcing `mergeContactFields()` survivorship rules and `NULL` (never `""`) uniqueness hygiene.
 */
export async function upsertEntityContact(
  prisma: DbClient,
  entityId: string,
  contactInput: EntityContactInput,
  sourceTier: SourceTrustTier,
  options?: {
    entityRootDomain?: string | null;
    countryCode?: string | null;
    fetchedAt?: Date;
  }
): Promise<UpsertEntityContactResult> {
  const fetchedAt = options?.fetchedAt ?? new Date();
  const normEmail = normalizeEmail(contactInput.email) ?? null;
  const linkedinSlug = normalizeLinkedinSlug(contactInput.linkedinUrl) ?? null;

  const rawFullName = contactInput.fullName?.trim() || null;
  const validFullName =
    rawFullName && !isPlaceholderContactName(rawFullName) ? rawFullName : null;
  const normalizedName = validFullName
    ? normalizeEntityName(validFullName) || validFullName.toLowerCase()
    : null;
  const rawPhone = contactInput.phone?.trim() || null;

  const contactType: "PERSON" | "ROLE_INBOX" =
    contactInput.contactType ?? (validFullName ? "PERSON" : "ROLE_INBOX");

  // Reject empty or placeholder-only contacts that have no real reachability handle
  if (!validFullName && !normEmail && !linkedinSlug && !rawPhone) {
    return {
      action: "SKIPPED",
      contactId: null,
      skipReason:
        rawFullName && isPlaceholderContactName(rawFullName)
          ? "PLACEHOLDER_NAME_REJECTED"
          : "NO_CONTACT_IDENTIFIERS",
    };
  }

  // Deterministic lookup within entityId: emailNormalized -> linkedinSlug -> normalizedName
  let existing = normEmail
    ? await prisma.exportEntityContact.findUnique({
        where: { entityId_emailNormalized: { entityId, emailNormalized: normEmail } },
      })
    : null;

  if (!existing && linkedinSlug) {
    existing = await prisma.exportEntityContact.findUnique({
      where: { entityId_linkedinSlug: { entityId, linkedinSlug } },
    });
  }

  if (!existing && contactType === "PERSON" && normalizedName) {
    existing = await prisma.exportEntityContact.findFirst({
      where: { entityId, normalizedName },
      orderBy: { createdAt: "asc" },
    });
  }

  const incomingPatch: Partial<ExportContactMutableState> = {
    contactType,
    fullName: contactInput.fullName !== undefined ? contactInput.fullName : undefined,
    jobTitle: contactInput.jobTitle !== undefined ? contactInput.jobTitle : undefined,
    department: contactInput.department !== undefined ? contactInput.department : undefined,
    email: contactInput.email !== undefined ? contactInput.email : undefined,
    emailStatus: contactInput.emailStatus !== undefined ? contactInput.emailStatus : undefined,
    phone: contactInput.phone !== undefined ? contactInput.phone : undefined,
    whatsappDigits:
      contactInput.whatsappDigits !== undefined ? contactInput.whatsappDigits : undefined,
    linkedinUrl: contactInput.linkedinUrl !== undefined ? contactInput.linkedinUrl : undefined,
    verifiedAt: contactInput.verifiedAt !== undefined ? contactInput.verifiedAt : undefined,
    outreachStatus:
      contactInput.outreachStatus !== undefined ? contactInput.outreachStatus : undefined,
    crmContactId:
      contactInput.crmContactId !== undefined ? contactInput.crmContactId : undefined,
  };

  const mergeOpts = {
    entityRootDomain: options?.entityRootDomain ?? null,
    countryCode: options?.countryCode ?? null,
    sourceProvider: contactInput.sourceProvider,
  };

  if (existing) {
    const currentState: ExportContactMutableState = {
      contactType: existing.contactType,
      fullName: existing.fullName,
      normalizedName: existing.normalizedName,
      jobTitle: existing.jobTitle,
      department: existing.department,
      email: existing.email,
      emailNormalized: existing.emailNormalized,
      emailStatus: existing.emailStatus,
      phone: existing.phone,
      whatsappDigits: existing.whatsappDigits,
      linkedinUrl: existing.linkedinUrl,
      linkedinSlug: existing.linkedinSlug,
      employmentStatus: existing.employmentStatus,
      sourceProvider: existing.sourceProvider,
      confidence: existing.confidence,
      outreachStatus: existing.outreachStatus,
      crmContactId: existing.crmContactId,
      verifiedAt: existing.verifiedAt,
      lockedFields: existing.lockedFields,
      countryCode: options?.countryCode ?? null,
    };

    const mergeResult = mergeContactFields(
      currentState,
      incomingPatch,
      sourceTier,
      fetchedAt,
      mergeOpts
    );

    if (mergeResult.changedFields.length === 0) {
      return { action: "UNCHANGED", contactId: existing.id, mergeResult };
    }

    // Guard against unique constraint collision if updating emailNormalized or linkedinSlug
    let safeEmailNormalized = mergeResult.merged.emailNormalized || null;
    let safeEmail = mergeResult.merged.email || null;
    if (safeEmailNormalized && safeEmailNormalized !== existing.emailNormalized) {
      const collision = await prisma.exportEntityContact.findUnique({
        where: {
          entityId_emailNormalized: { entityId, emailNormalized: safeEmailNormalized },
        },
        select: { id: true },
      });
      if (collision && collision.id !== existing.id) {
        safeEmailNormalized = existing.emailNormalized;
        safeEmail = existing.email;
      }
    }

    let safeLinkedinSlug = mergeResult.merged.linkedinSlug || null;
    let safeLinkedinUrl = mergeResult.merged.linkedinUrl || null;
    if (safeLinkedinSlug && safeLinkedinSlug !== existing.linkedinSlug) {
      const collision = await prisma.exportEntityContact.findUnique({
        where: {
          entityId_linkedinSlug: { entityId, linkedinSlug: safeLinkedinSlug },
        },
        select: { id: true },
      });
      if (collision && collision.id !== existing.id) {
        safeLinkedinSlug = existing.linkedinSlug;
        safeLinkedinUrl = existing.linkedinUrl;
      }
    }

    const mergedSignals =
      contactInput.providerSignalsJson &&
      typeof existing.providerSignalsJson === "object" &&
      existing.providerSignalsJson !== null &&
      !Array.isArray(existing.providerSignalsJson)
        ? {
            ...(existing.providerSignalsJson as Record<string, unknown>),
            ...contactInput.providerSignalsJson,
          }
        : (contactInput.providerSignalsJson ?? undefined);

    await prisma.exportEntityContact.update({
      where: { id: existing.id },
      data: {
        contactType: mergeResult.merged.contactType,
        fullName: mergeResult.merged.fullName ?? null,
        normalizedName: mergeResult.merged.normalizedName ?? null,
        jobTitle: mergeResult.merged.jobTitle ?? null,
        department: mergeResult.merged.department ?? null,
        email: safeEmail,
        emailNormalized: safeEmailNormalized,
        emailStatus: mergeResult.merged.emailStatus,
        phone: mergeResult.merged.phone ?? null,
        whatsappDigits: mergeResult.merged.whatsappDigits ?? null,
        linkedinUrl: safeLinkedinUrl,
        linkedinSlug: safeLinkedinSlug,
        sourceProvider: mergeResult.merged.sourceProvider ?? existing.sourceProvider,
        outreachStatus: mergeResult.merged.outreachStatus,
        crmContactId: mergeResult.merged.crmContactId ?? null,
        verifiedAt: mergeResult.merged.verifiedAt ?? null,
        ...(mergedSignals ? { providerSignalsJson: mergedSignals as Prisma.InputJsonValue } : {}),
      },
    });

    return { action: "UPDATED", contactId: existing.id, mergeResult };
  }

  // Create new contact by running mergeContactFields against a sterile default baseline
  // so Law 4 (T7/T8 restrictions on VERIFIED/verifiedAt/free emails/outreachStatus) runs identically.
  const emptyBaseline: ExportContactMutableState = {
    contactType,
    fullName: null,
    normalizedName: null,
    jobTitle: null,
    department: null,
    email: null,
    emailNormalized: null,
    emailStatus: "UNVERIFIED",
    phone: null,
    whatsappDigits: null,
    linkedinUrl: null,
    linkedinSlug: null,
    employmentStatus: "ACTIVE",
    sourceProvider: contactInput.sourceProvider,
    confidence: contactInput.confidence ?? 80,
    outreachStatus: "NEW",
    crmContactId: null,
    verifiedAt: null,
    lockedFields: [],
    countryCode: options?.countryCode ?? null,
  };

  const mergeResult = mergeContactFields(
    emptyBaseline,
    incomingPatch,
    sourceTier,
    fetchedAt,
    mergeOpts
  );

  // After survivorship validation, verify at least one valid handle or non-placeholder name survived
  const finalEmailNorm = mergeResult.merged.emailNormalized || null;
  const finalLinkedinSlug = mergeResult.merged.linkedinSlug || null;
  const finalFullName = mergeResult.merged.fullName || null;
  const finalPhone = mergeResult.merged.phone || null;

  if (!finalFullName && !finalEmailNorm && !finalLinkedinSlug && !finalPhone) {
    return {
      action: "SKIPPED",
      contactId: null,
      skipReason: mergeResult.skippedFields[0]?.reason ?? "VALIDATION_REJECTED",
      mergeResult,
    };
  }

  const created = await prisma.exportEntityContact.create({
    data: {
      entityId,
      contactType: mergeResult.merged.contactType,
      fullName: finalFullName,
      normalizedName: mergeResult.merged.normalizedName || null,
      jobTitle: mergeResult.merged.jobTitle || null,
      department: mergeResult.merged.department || null,
      email: mergeResult.merged.email || null,
      emailNormalized: finalEmailNorm, // Strictly null if absent, NEVER ""
      emailStatus: mergeResult.merged.emailStatus,
      phone: finalPhone,
      whatsappDigits: mergeResult.merged.whatsappDigits || null,
      linkedinUrl: mergeResult.merged.linkedinUrl || null,
      linkedinSlug: finalLinkedinSlug, // Strictly null if absent, NEVER ""
      employmentStatus: "ACTIVE",
      sourceProvider: contactInput.sourceProvider,
      confidence: contactInput.confidence ?? 80,
      outreachStatus: mergeResult.merged.outreachStatus,
      lockedFields: [],
      providerSignalsJson: (contactInput.providerSignalsJson ?? {}) as Prisma.InputJsonValue,
      crmContactId: mergeResult.merged.crmContactId ?? null,
      verifiedAt: mergeResult.merged.verifiedAt ?? null,
    },
    select: { id: true },
  });

  return { action: "CREATED", contactId: created.id, mergeResult };
}

// ============================================================================
// 4. Entity Resolution & Survivorship Persistence (`resolveOrCreateEntity`)
// ============================================================================

export interface EntitySourceInput {
  sourceType: string;
  sourceRecordKey: string;
  externalId?: string | null;
  rawEntityName?: string | null;
  sourceUrl?: string | null;
  confidenceScore?: number;
  sourceSnapshotJson?: unknown;
  expiresAt?: Date | null;
}

export interface ResolveOrCreateEntityInput {
  countryCode: string;
  canonicalName: string;
  sourceTier?: SourceTrustTier;
  sourceLabel?: string;
  fetchedAt?: Date;
  website?: string | null;
  rootDomain?: string | null;
  phone?: string | null;
  whatsappDigits?: string | null;
  generalEmail?: string | null;
  address?: string | null;
  city?: string | null;
  entityRole?: EntityRole | string;
  importExperience?: ImportExperienceLevel | string;
  verificationStatus?: VerificationStatus | string;
  factoryFit?: FactoryFitLevel | string;
  obmFit?: boolean;
  oemFit?: boolean;
  qualificationSummaryTh?: string | null;
  aiOriginsJson?: string[] | null;
  aiPitchesByProductJson?: Record<string, unknown> | null;
  aliases?: EntityAliasInput[];
  source?: EntitySourceInput;
  contacts?: EntityContactInput[];
  enforceCountryConsistency?: boolean;
  autoLockHumanEdits?: boolean;
}

export interface ResolveOrCreateEntityResult {
  entityId: string;
  action: "CREATED" | "UPDATED" | "UNCHANGED" | "CREATED_CONFLICT_SEPARATE";
  matchedBy:
    | "AUTHORITATIVE_ALIAS"
    | "NON_AUTHORITATIVE_ALIAS"
    | "EXACT_NORMALIZED_NAME"
    | "EXACT_ROOT_DOMAIN"
    | "NONE";
  conflictDetected: boolean;
  conflictWithEntityId: string | null;
  authoritativeConflicts: AuthoritativeAliasConflict[];
  mergeResult: MergeEntityResult;
  sourceId: string | null;
  contactResults: UpsertEntityContactResult[];
  skippedRejected?: boolean;
}

function toEntityMutableState(row: {
  countryCode: string;
  canonicalName: string;
  normalizedName: string;
  rootDomain: string | null;
  verificationStatus: string;
  importExperience: string;
  entityRole: string;
  factoryFit: string;
  obmFit: boolean;
  oemFit: boolean;
  website: string | null;
  phone: string | null;
  whatsappDigits: string | null;
  generalEmail: string | null;
  address: string | null;
  city: string | null;
  qualificationSummaryTh: string | null;
  aiOriginsJson: Prisma.JsonValue;
  aiPitchesByProductJson: Prisma.JsonValue | null;
  provenOriginsJson: Prisma.JsonValue;
  fieldProvenanceJson: Prisma.JsonValue;
  lockedFields: string[];
}): ExportEntityMutableState {
  return {
    countryCode: row.countryCode,
    canonicalName: row.canonicalName,
    normalizedName: row.normalizedName,
    rootDomain: row.rootDomain,
    verificationStatus: row.verificationStatus,
    importExperience: row.importExperience,
    entityRole: row.entityRole,
    factoryFit: row.factoryFit,
    obmFit: row.obmFit,
    oemFit: row.oemFit,
    website: row.website,
    phone: row.phone,
    whatsappDigits: row.whatsappDigits,
    generalEmail: row.generalEmail,
    address: row.address,
    city: row.city,
    qualificationSummaryTh: row.qualificationSummaryTh,
    aiOriginsJson: Array.isArray(row.aiOriginsJson) ? (row.aiOriginsJson as string[]) : [],
    aiPitchesByProductJson:
      row.aiPitchesByProductJson &&
      typeof row.aiPitchesByProductJson === "object" &&
      !Array.isArray(row.aiPitchesByProductJson)
        ? (row.aiPitchesByProductJson as Record<string, unknown>)
        : null,
    provenOriginsJson: Array.isArray(row.provenOriginsJson)
      ? (row.provenOriginsJson as string[])
      : [],
    fieldProvenanceJson:
      row.fieldProvenanceJson &&
      typeof row.fieldProvenanceJson === "object" &&
      !Array.isArray(row.fieldProvenanceJson)
        ? (row.fieldProvenanceJson as unknown as FieldProvenanceMap)
        : {},
    lockedFields: row.lockedFields,
  };
}

async function upsertAliasesSafely(
  prisma: DbClient,
  entityId: string,
  countryCode: string,
  aliases: NormalizedAliasRecord[]
): Promise<void> {
  for (const alias of aliases) {
    const existing = await prisma.exportEntityAlias.findUnique({
      where: {
        countryCode_keyType_normalizedValue: {
          countryCode,
          keyType: alias.keyType,
          normalizedValue: alias.normalizedValue,
        },
      },
      select: { id: true, entityId: true, isAuthoritative: true },
    });

    if (!existing) {
      try {
        await prisma.exportEntityAlias.create({
          data: {
            entityId,
            countryCode,
            keyType: alias.keyType,
            normalizedValue: alias.normalizedValue,
            rawValue: alias.rawValue,
            isAuthoritative: alias.isAuthoritative,
            sourceType: alias.sourceType,
          },
        });
      } catch (err) {
        // Ignore concurrent duplicate insert races on unique (countryCode, keyType, normalizedValue)
        if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002")) {
          throw err;
        }
      }
    } else if (existing.entityId === entityId && alias.isAuthoritative && !existing.isAuthoritative) {
      await prisma.exportEntityAlias.update({
        where: { id: existing.id },
        data: { isAuthoritative: true, rawValue: alias.rawValue },
      });
    }
    // Never silently steal an alias owned by a different entity.
  }
}

async function upsertEntitySourceSafely(
  prisma: DbClient,
  entityId: string,
  source: EntitySourceInput,
  fetchedAt: Date
): Promise<string> {
  const sourceType = source.sourceType.trim();
  const sourceRecordKey = source.sourceRecordKey.trim();
  if (!sourceType || !sourceRecordKey) {
    throw new Error("sourceType and sourceRecordKey must be non-empty strings");
  }

  // NULL vs "" hygiene: strictly write null when absent!
  const cleanExternalId = source.externalId?.trim() || null;
  const { capped, payloadHash } = capSourceSnapshotJson(source.sourceSnapshotJson);

  // Guard against (sourceType, externalId) collision with a different sourceRecordKey
  let safeExternalId = cleanExternalId;
  if (safeExternalId) {
    const extOwner = await prisma.exportEntitySource.findUnique({
      where: {
        sourceType_externalId: { sourceType, externalId: safeExternalId },
      },
      select: { sourceRecordKey: true },
    });
    if (extOwner && extOwner.sourceRecordKey !== sourceRecordKey) {
      safeExternalId = null;
    }
  }

  const saved = await prisma.exportEntitySource.upsert({
    where: {
      sourceType_sourceRecordKey: { sourceType, sourceRecordKey },
    },
    create: {
      entityId,
      sourceType,
      sourceRecordKey,
      externalId: safeExternalId,
      rawEntityName: source.rawEntityName?.trim() || null,
      sourceUrl: source.sourceUrl?.trim() || null,
      confidenceScore: source.confidenceScore ?? 80,
      sourceSnapshotJson: capped === null ? Prisma.JsonNull : capped,
      payloadHash,
      fetchedAt,
      expiresAt: source.expiresAt ?? null,
    },
    update: {
      externalId: safeExternalId,
      rawEntityName: source.rawEntityName?.trim() || undefined,
      sourceUrl: source.sourceUrl?.trim() || undefined,
      confidenceScore: source.confidenceScore ?? undefined,
      ...(capped !== null ? { sourceSnapshotJson: capped, payloadHash } : {}),
      fetchedAt,
      expiresAt: source.expiresAt !== undefined ? source.expiresAt : undefined,
    },
    select: { id: true },
  });

  return saved.id;
}

/**
 * Resolves an incoming company observation to an existing ACTIVE `ExportEntity` (strictly within
 * `countryCode`, following soft-merge tombstones to prevent zombie duplicates) or creates a new one,
 * enforcing the Authoritative Conflict Guard, 8-tier Survivorship Matrix, bounded 16KB source
 * snapshots, and contact deduplication.
 */
export async function resolveOrCreateEntity(
  prisma: PrismaClient,
  input: ResolveOrCreateEntityInput
): Promise<ResolveOrCreateEntityResult> {
  const countryCode = (input.countryCode || "").trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(countryCode)) {
    throw new Error(`Invalid ISO-2 countryCode: "${input.countryCode}"`);
  }

  const canonicalName = (input.canonicalName || "").trim();
  if (!canonicalName) {
    throw new Error("canonicalName must be a non-empty string");
  }

  const normalizedName = normalizeEntityName(canonicalName);
  if (!normalizedName) {
    throw new Error(`Unable to normalize canonicalName: "${canonicalName}"`);
  }

  const fetchedAt = input.fetchedAt ?? new Date();
  const sourceTier: SourceTrustTier =
    input.sourceTier ??
    (input.source ? getSourceTrustTierForProvider(input.source.sourceType) : "T8_HEURISTIC");
  const sourceLabel = input.sourceLabel ?? input.source?.sourceType ?? sourceTier;

  const domainFromWebsite = input.website ? extractRegistrableDomain(input.website).domain : null;
  const domainFromRoot = input.rootDomain ? extractRegistrableDomain(input.rootDomain).domain : null;
  const validRootDomain = domainFromWebsite ?? domainFromRoot;

  const brandStemKey = computeBrandStemKey(canonicalName);
  const matchingCoreKey = computeMatchingCoreKey(canonicalName);

  const normalizedAliases = normalizeIncomingAliases(
    input.aliases,
    sourceTier,
    input.source?.sourceType ?? null
  );
  const incomingAuthAliases = normalizedAliases.filter((a) => a.isAuthoritative);
  const exactIdAliases = normalizedAliases.filter(
    (a) => a.isAuthoritative || EXACT_EXTERNAL_ALIAS_KEY_TYPES.has(a.keyType)
  );
  const nonAuthAliases = normalizedAliases.filter(
    (a) => !a.isAuthoritative && !EXACT_EXTERNAL_ALIAS_KEY_TYPES.has(a.keyType)
  );

  // --------------------------------------------------------------------------
  // Resolution Order (strictly within countryCode, following mergedIntoEntityId)
  // --------------------------------------------------------------------------
  let candidateEntityId: string | null = null;
  let matchedBy: ResolveOrCreateEntityResult["matchedBy"] = "NONE";

  // Priority 1: Authoritative & Exact External ID Alias Lookup
  for (const alias of exactIdAliases) {
    const hit = await prisma.exportEntityAlias.findUnique({
      where: {
        countryCode_keyType_normalizedValue: {
          countryCode,
          keyType: alias.keyType,
          normalizedValue: alias.normalizedValue,
        },
      },
      select: { entityId: true },
    });
    if (hit) {
      const rootId = await resolveActiveEntityId(prisma, hit.entityId);
      if (rootId) {
        candidateEntityId = rootId;
        matchedBy = "AUTHORITATIVE_ALIAS";
        break;
      }
    }
  }

  // Priority 2: Non-Authoritative Alias Lookup (anti-zombie: follows mergedIntoEntityId -> ACTIVE root)
  if (!candidateEntityId) {
    const aliasLookups: Array<{ keyType: string; normalizedValue: string }> = [
      ...nonAuthAliases.map((a) => ({
        keyType: a.keyType,
        normalizedValue: a.normalizedValue,
      })),
      ...Array.from(NAME_ALIAS_KEY_TYPES).map((keyType) => ({
        keyType,
        normalizedValue: normalizedName,
      })),
    ];
    if (validRootDomain) {
      aliasLookups.push({ keyType: "VERIFIED_DOMAIN", normalizedValue: validRootDomain });
    }

    if (aliasLookups.length > 0) {
      const hit = await prisma.exportEntityAlias.findFirst({
        where: {
          countryCode,
          OR: aliasLookups,
        },
        select: { entityId: true },
        orderBy: { createdAt: "asc" },
      });
      if (hit) {
        const rootId = await resolveActiveEntityId(prisma, hit.entityId);
        if (rootId) {
          candidateEntityId = rootId;
          matchedBy = "NON_AUTHORITATIVE_ALIAS";
        }
      }
    }
  }

  // Priority 3: Active ExportEntity exact match on (countryCode, normalizedName) or (countryCode, rootDomain)
  if (!candidateEntityId) {
    const byName = await prisma.exportEntity.findFirst({
      where: { countryCode, status: "ACTIVE", normalizedName },
      select: { id: true },
      orderBy: { createdAt: "asc" },
    });
    if (byName) {
      candidateEntityId = byName.id;
      matchedBy = "EXACT_NORMALIZED_NAME";
    }
  }

  if (!candidateEntityId && validRootDomain) {
    const byDomain = await prisma.exportEntity.findFirst({
      where: { countryCode, status: "ACTIVE", rootDomain: validRootDomain },
      select: { id: true },
      orderBy: { createdAt: "asc" },
    });
    if (byDomain) {
      candidateEntityId = byDomain.id;
      matchedBy = "EXACT_ROOT_DOMAIN";
    }
  }

  // --------------------------------------------------------------------------
  // Authoritative Conflict Guard (§3.2):
  // NEVER merge two records holding conflicting isAuthoritative=true values for the same keyType!
  // --------------------------------------------------------------------------
  let conflictDetected = false;
  let conflictWithEntityId: string | null = null;
  let authoritativeConflicts: AuthoritativeAliasConflict[] = [];

  if (candidateEntityId && incomingAuthAliases.length > 0) {
    authoritativeConflicts = await detectAuthoritativeConflictsAgainstEntity(
      prisma,
      candidateEntityId,
      incomingAuthAliases
    );
    if (authoritativeConflicts.length > 0) {
      conflictDetected = true;
      conflictWithEntityId = candidateEntityId;
      candidateEntityId = null;
      matchedBy = "NONE";
    }
  }

  // Build incoming survivorship patch
  const incomingPatch: Partial<ExportEntityMutableState> = {
    canonicalName,
    normalizedName,
    ...(input.website !== undefined ? { website: input.website } : {}),
    ...(input.rootDomain !== undefined ? { rootDomain: input.rootDomain } : {}),
    ...(input.phone !== undefined ? { phone: input.phone } : {}),
    ...(input.whatsappDigits !== undefined ? { whatsappDigits: input.whatsappDigits } : {}),
    ...(input.generalEmail !== undefined ? { generalEmail: input.generalEmail } : {}),
    ...(input.address !== undefined ? { address: input.address } : {}),
    ...(input.city !== undefined ? { city: input.city } : {}),
    ...(input.entityRole !== undefined ? { entityRole: input.entityRole } : {}),
    ...(input.importExperience !== undefined
      ? { importExperience: input.importExperience }
      : { importExperience: defaultImportExperienceForTier(sourceTier) }),
    ...(input.verificationStatus !== undefined
      ? { verificationStatus: input.verificationStatus }
      : { verificationStatus: defaultVerificationStatusForTier(sourceTier) }),
    ...(input.factoryFit !== undefined ? { factoryFit: input.factoryFit } : {}),
    ...(input.obmFit !== undefined ? { obmFit: input.obmFit } : {}),
    ...(input.oemFit !== undefined ? { oemFit: input.oemFit } : {}),
    ...(input.qualificationSummaryTh !== undefined
      ? { qualificationSummaryTh: input.qualificationSummaryTh }
      : {}),
    ...(input.aiOriginsJson !== undefined ? { aiOriginsJson: input.aiOriginsJson } : {}),
    ...(input.aiPitchesByProductJson !== undefined
      ? { aiPitchesByProductJson: input.aiPitchesByProductJson }
      : {}),
  };

  let finalEntityId: string;
  let finalRootDomain: string | null;
  let action: ResolveOrCreateEntityResult["action"];
  let mergeResult: MergeEntityResult;

  if (candidateEntityId) {
    const existing = await prisma.exportEntity.findUniqueOrThrow({
      where: { id: candidateEntityId },
    });

    const currentState = toEntityMutableState(existing);

    // Anti-Resurrection Guard: Once a company has been soft-dismissed (ARCHIVED + REJECTED),
    // non-human ingestion tiers (Google Maps, AI Cron, SerpApi, legacy sync) MUST NEVER mutate
    // or re-create it.
    if (
      existing.status === "ARCHIVED" &&
      existing.verificationStatus === "REJECTED" &&
      sourceTier !== "T1_HUMAN_LOCKED"
    ) {
      return {
        entityId: existing.id,
        action: "UNCHANGED",
        matchedBy,
        conflictDetected: false,
        conflictWithEntityId: null,
        authoritativeConflicts: [],
        mergeResult: {
          merged: currentState,
          changedFields: [],
          skippedFields: [],
          conflicts: [],
          demotedAliases: [],
          fieldProvenanceJson: (currentState.fieldProvenanceJson ?? {}) as FieldProvenanceMap,
        },
        sourceId: null,
        contactResults: [],
        skippedRejected: true,
      };
    }

    mergeResult = mergeEntityFields(currentState, incomingPatch, sourceTier, fetchedAt, {
      sourceLabel,
      enforceCountryConsistency: input.enforceCountryConsistency ?? true,
      autoLockHumanEdits: input.autoLockHumanEdits ?? false,
    });

    const nextBrandStem = existing.brandStemKey ?? brandStemKey;
    const nextMatchingCore = existing.matchingCoreKey ?? matchingCoreKey;
    const hasMetadataBackfill =
      nextBrandStem !== existing.brandStemKey ||
      nextMatchingCore !== existing.matchingCoreKey;

    if (mergeResult.changedFields.length > 0 || hasMetadataBackfill) {
      await prisma.exportEntity.update({
        where: { id: existing.id },
        data: {
          canonicalName: mergeResult.merged.canonicalName,
          normalizedName: mergeResult.merged.normalizedName,
          rootDomain: mergeResult.merged.rootDomain ?? null,
          brandStemKey: nextBrandStem,
          matchingCoreKey: nextMatchingCore,
          verificationStatus: mergeResult.merged.verificationStatus,
          importExperience: mergeResult.merged.importExperience,
          entityRole: mergeResult.merged.entityRole,
          factoryFit: mergeResult.merged.factoryFit,
          obmFit: mergeResult.merged.obmFit,
          oemFit: mergeResult.merged.oemFit,
          website: mergeResult.merged.website ?? null,
          phone: mergeResult.merged.phone ?? null,
          whatsappDigits: mergeResult.merged.whatsappDigits ?? null,
          generalEmail: mergeResult.merged.generalEmail ?? null,
          address: mergeResult.merged.address ?? null,
          city: mergeResult.merged.city ?? null,
          qualificationSummaryTh: mergeResult.merged.qualificationSummaryTh ?? null,
          aiOriginsJson: (mergeResult.merged.aiOriginsJson ?? []) as Prisma.InputJsonValue,
          ...(mergeResult.merged.aiPitchesByProductJson
            ? {
                aiPitchesByProductJson:
                  mergeResult.merged.aiPitchesByProductJson as Prisma.InputJsonValue,
              }
            : {}),
          fieldProvenanceJson: mergeResult.fieldProvenanceJson as unknown as Prisma.InputJsonValue,
          lockedFields: mergeResult.merged.lockedFields ?? existing.lockedFields,
        },
      });
      action = "UPDATED";
    } else {
      action = "UNCHANGED";
    }

    finalEntityId = existing.id;
    finalRootDomain = mergeResult.merged.rootDomain ?? null;
  } else {
    // Anti-Resurrection Guard (Name / Domain): If a previously dismissed (ARCHIVED + REJECTED)
    // entity exists in the same country matching normalizedName or rootDomain, do NOT create a
    // brand-new ACTIVE duplicate row on subsequent automated runs.
    if (sourceTier !== "T1_HUMAN_LOCKED") {
      const rejectedHit = await prisma.exportEntity.findFirst({
        where: {
          countryCode,
          status: "ARCHIVED",
          verificationStatus: "REJECTED",
          OR: [
            { normalizedName },
            ...(validRootDomain ? [{ rootDomain: validRootDomain }] : []),
          ],
        },
        orderBy: { updatedAt: "desc" },
      });

      if (rejectedHit) {
        const rejectedState = toEntityMutableState(rejectedHit);
        return {
          entityId: rejectedHit.id,
          action: "UNCHANGED",
          matchedBy:
            rejectedHit.normalizedName === normalizedName
              ? "EXACT_NORMALIZED_NAME"
              : "EXACT_ROOT_DOMAIN",
          conflictDetected: false,
          conflictWithEntityId: null,
          authoritativeConflicts: [],
          mergeResult: {
            merged: rejectedState,
            changedFields: [],
            skippedFields: [],
            conflicts: [],
            demotedAliases: [],
            fieldProvenanceJson: (rejectedState.fieldProvenanceJson ?? {}) as FieldProvenanceMap,
          },
          sourceId: null,
          contactResults: [],
          skippedRejected: true,
        };
      }
    }

    // Create brand-new ACTIVE ExportEntity through mergeEntityFields so all survivorship laws
    // and fieldProvenanceJson timestamps are initialized consistently from day 1.
    const emptyBaseline: ExportEntityMutableState = {
      countryCode,
      canonicalName: "",
      normalizedName: "",
      rootDomain: null,
      verificationStatus: "UNVERIFIED_AI",
      importExperience: "UNKNOWN",
      entityRole: "UNCLEAR",
      factoryFit: "UNKNOWN",
      obmFit: false,
      oemFit: false,
      website: null,
      phone: null,
      whatsappDigits: null,
      generalEmail: null,
      address: null,
      city: null,
      qualificationSummaryTh: null,
      aiOriginsJson: [],
      aiPitchesByProductJson: null,
      provenOriginsJson: [],
      fieldProvenanceJson: {},
      lockedFields: [],
    };

    mergeResult = mergeEntityFields(emptyBaseline, incomingPatch, sourceTier, fetchedAt, {
      sourceLabel,
      enforceCountryConsistency: input.enforceCountryConsistency ?? true,
      autoLockHumanEdits: input.autoLockHumanEdits ?? false,
    });

    const createdVerificationStatus = conflictDetected
      ? "FLAGGED_CONFLICT"
      : mergeResult.merged.verificationStatus || defaultVerificationStatusForTier(sourceTier);

    const created = await prisma.exportEntity.create({
      data: {
        countryCode,
        canonicalName: mergeResult.merged.canonicalName || canonicalName,
        normalizedName: mergeResult.merged.normalizedName || normalizedName,
        rootDomain: mergeResult.merged.rootDomain ?? null,
        brandStemKey,
        matchingCoreKey,
        status: "ACTIVE",
        verificationStatus: createdVerificationStatus,
        importExperience: mergeResult.merged.importExperience || "UNKNOWN",
        entityRole: mergeResult.merged.entityRole || "UNCLEAR",
        factoryFit: mergeResult.merged.factoryFit || "UNKNOWN",
        obmFit: mergeResult.merged.obmFit,
        oemFit: mergeResult.merged.oemFit,
        website: mergeResult.merged.website ?? null,
        phone: mergeResult.merged.phone ?? null,
        whatsappDigits: mergeResult.merged.whatsappDigits ?? null,
        generalEmail: mergeResult.merged.generalEmail ?? null,
        address: mergeResult.merged.address ?? null,
        city: mergeResult.merged.city ?? null,
        qualificationSummaryTh: mergeResult.merged.qualificationSummaryTh ?? null,
        aiOriginsJson: (mergeResult.merged.aiOriginsJson ?? []) as Prisma.InputJsonValue,
        ...(mergeResult.merged.aiPitchesByProductJson
          ? {
              aiPitchesByProductJson:
                mergeResult.merged.aiPitchesByProductJson as Prisma.InputJsonValue,
            }
          : {}),
        fieldProvenanceJson: mergeResult.fieldProvenanceJson as unknown as Prisma.InputJsonValue,
        lockedFields: mergeResult.merged.lockedFields ?? [],
      },
      select: { id: true, rootDomain: true },
    });

    finalEntityId = created.id;
    finalRootDomain = created.rootDomain;
    action = conflictDetected ? "CREATED_CONFLICT_SEPARATE" : "CREATED";
  }

  // Persist incoming aliases + demoted names from survivorship upgrade + incoming raw name alias
  const aliasesToPersist: NormalizedAliasRecord[] = [...normalizedAliases];
  for (const demoted of mergeResult.demotedAliases) {
    aliasesToPersist.push({
      keyType: demoted.keyType,
      normalizedValue: demoted.normalizedValue,
      rawValue: demoted.rawValue,
      isAuthoritative: false,
      sourceType: sourceLabel,
    });
  }
  aliasesToPersist.push({
    keyType: defaultAliasKeyTypeForTier(sourceTier),
    normalizedValue: normalizedName,
    rawValue: canonicalName,
    isAuthoritative: false,
    sourceType: sourceLabel,
  });
  if (validRootDomain) {
    aliasesToPersist.push({
      keyType: "VERIFIED_DOMAIN",
      normalizedValue: validRootDomain,
      rawValue: validRootDomain,
      isAuthoritative: false,
      sourceType: sourceLabel,
    });
  }

  await upsertAliasesSafely(prisma, finalEntityId, countryCode, aliasesToPersist);

  // Upsert ExportEntitySource (<= 16KB JSONB cap + payloadHash + null externalId hygiene)
  let sourceId: string | null = null;
  if (input.source) {
    sourceId = await upsertEntitySourceSafely(prisma, finalEntityId, input.source, fetchedAt);
  }

  // Optionally upsert contacts with full survivorship + dedupe
  const contactResults: UpsertEntityContactResult[] = [];
  if (input.contacts && input.contacts.length > 0) {
    for (const c of input.contacts) {
      const res = await upsertEntityContact(prisma, finalEntityId, c, sourceTier, {
        entityRootDomain: finalRootDomain,
        countryCode,
        fetchedAt,
      });
      contactResults.push(res);
    }
  }

  return {
    entityId: finalEntityId,
    action,
    matchedBy,
    conflictDetected,
    conflictWithEntityId,
    authoritativeConflicts,
    mergeResult,
    sourceId,
    contactResults,
  };
}

// ============================================================================
// 5. Transactional Soft-Merge Tombstone (`softMergeExportEntities`)
// ============================================================================

export interface SoftMergeEntitiesInput {
  sourceId: string;
  targetId: string;
  reason?: string | null;
  actorId?: string | null;
}

export interface SoftMergeEntitiesResult {
  merged: boolean;
  alreadySameEntity: boolean;
  conflictBlocked: boolean;
  sourceEntityId: string;
  targetEntityId: string;
  conflicts: AuthoritativeAliasConflict[];
  reparentedCounts: {
    aliases: number;
    sources: number;
    fdaRegistrations: number;
    customsShipments: number;
    brandLinks: number;
    contacts: number;
    researchArtifacts: number;
  };
  targetRollup: RecomputedEntityRollup | null;
}

/**
 * Transactionally soft-merges `sourceId -> targetId`:
 * - Locks both rows in sorted ID order (`FOR UPDATE`) to prevent deadlocks.
 * - Enforces the Authoritative Conflict Guard (blocks merge and flags `FLAGGED_CONFLICT` if both
 *   hold conflicting `isAuthoritative=true` identifiers for the same `keyType`).
 * - Preserves `source`'s name & domain as aliases on `target` (Anti-Zombie!).
 * - Conflict-safely reparents ALL 7 child tables (aliases, sources with `originalEntityId`,
 *   FDA registrations, customs shipments, brand links, contacts, research artifacts).
 * - Marks `source` as `status="MERGED"`, `mergedIntoEntityId=target.id`, and flattens merge chains.
 * - Recomputes `target` rollups transactionally via `recomputeExportEntityRollupsInTx`.
 */
export async function softMergeExportEntities(
  prisma: PrismaClient,
  input: SoftMergeEntitiesInput
): Promise<SoftMergeEntitiesResult> {
  const emptyCounts = {
    aliases: 0,
    sources: 0,
    fdaRegistrations: 0,
    customsShipments: 0,
    brandLinks: 0,
    contacts: 0,
    researchArtifacts: 0,
  };

  return prisma.$transaction(
    async (tx) => {
      const resolvedSourceId = await resolveActiveEntityId(tx, input.sourceId);
      const resolvedTargetId = await resolveActiveEntityId(tx, input.targetId);

      if (!resolvedSourceId) {
        throw new Error(`Source ExportEntity not found: ${input.sourceId}`);
      }
      if (!resolvedTargetId) {
        throw new Error(`Target ExportEntity not found: ${input.targetId}`);
      }

      if (resolvedSourceId === resolvedTargetId) {
        return {
          merged: false,
          alreadySameEntity: true,
          conflictBlocked: false,
          sourceEntityId: resolvedSourceId,
          targetEntityId: resolvedTargetId,
          conflicts: [],
          reparentedCounts: emptyCounts,
          targetRollup: null,
        };
      }

      // 1. Ordered row lock on both entities (deadlock-free on Neon PgBouncer)
      const sortedPair = [resolvedSourceId, resolvedTargetId].sort();
      await tx.$queryRaw(Prisma.sql`
        SELECT "id"
        FROM "ExportEntity"
        WHERE "id" = ANY(${sortedPair})
        ORDER BY "id"
        FOR UPDATE
      `);

      const [source, target] = await Promise.all([
        tx.exportEntity.findUniqueOrThrow({ where: { id: resolvedSourceId } }),
        tx.exportEntity.findUniqueOrThrow({ where: { id: resolvedTargetId } }),
      ]);

      if (source.countryCode !== target.countryCode) {
        throw new Error(
          `Cannot soft-merge entities across different countries (${source.countryCode} vs ${target.countryCode})`
        );
      }

      // 2. Authoritative Conflict Guard (§3.2)
      const [sourceAuthAliases, targetAuthAliases] = await Promise.all([
        tx.exportEntityAlias.findMany({
          where: { entityId: source.id, isAuthoritative: true },
          select: { keyType: true, normalizedValue: true },
        }),
        tx.exportEntityAlias.findMany({
          where: { entityId: target.id, isAuthoritative: true },
          select: { keyType: true, normalizedValue: true },
        }),
      ]);

      const conflicts: AuthoritativeAliasConflict[] = [];
      for (const sa of sourceAuthAliases) {
        if (!AUTHORITATIVE_ALIAS_KEY_TYPES.has(sa.keyType)) continue;
        for (const ta of targetAuthAliases) {
          if (sa.keyType === ta.keyType && sa.normalizedValue !== ta.normalizedValue) {
            conflicts.push({
              keyType: sa.keyType,
              existingValue: ta.normalizedValue,
              incomingValue: sa.normalizedValue,
              existingEntityId: target.id,
            });
          }
        }
      }

      if (conflicts.length > 0) {
        // Flag both entities as FLAGGED_CONFLICT (unless HUMAN_VERIFIED) and refuse auto-merge
        const idsToFlag = [source, target]
          .filter((e) => e.verificationStatus !== "HUMAN_VERIFIED")
          .map((e) => e.id);
        if (idsToFlag.length > 0) {
          await tx.exportEntity.updateMany({
            where: { id: { in: idsToFlag } },
            data: { verificationStatus: "FLAGGED_CONFLICT" },
          });
        }

        return {
          merged: false,
          alreadySameEntity: false,
          conflictBlocked: true,
          sourceEntityId: source.id,
          targetEntityId: target.id,
          conflicts,
          reparentedCounts: emptyCounts,
          targetRollup: null,
        };
      }

      // 3. Merge complementary fields from source -> target via mergeEntityFields
      const sourceTier: SourceTrustTier =
        source.verificationStatus === "HUMAN_VERIFIED"
          ? "T1_HUMAN_LOCKED"
          : source.verificationStatus === "VERIFIED_GOV"
            ? "T2_GOV_FDA"
            : source.verificationStatus === "VERIFIED_BL"
              ? "T3_CUSTOMS_BL"
              : "T7_AI_AGENT";

      const targetState = toEntityMutableState(target);
      const sourceState = toEntityMutableState(source);
      const now = new Date();

      const mergedResult = mergeEntityFields(
        targetState,
        {
          website: sourceState.website,
          rootDomain: sourceState.rootDomain,
          phone: sourceState.phone,
          whatsappDigits: sourceState.whatsappDigits,
          generalEmail: sourceState.generalEmail,
          address: sourceState.address,
          city: sourceState.city,
          verificationStatus: sourceState.verificationStatus,
          importExperience: sourceState.importExperience,
          entityRole: sourceState.entityRole,
          factoryFit: sourceState.factoryFit,
          obmFit: sourceState.obmFit || undefined,
          oemFit: sourceState.oemFit || undefined,
          qualificationSummaryTh: sourceState.qualificationSummaryTh,
          aiOriginsJson: sourceState.aiOriginsJson,
          aiPitchesByProductJson: sourceState.aiPitchesByProductJson,
        },
        sourceTier,
        now,
        { sourceLabel: `MERGE_FROM:${source.id}`, enforceCountryConsistency: false }
      );

      const mergedEntityLockedFields = Array.from(
        new Set([...target.lockedFields, ...source.lockedFields])
      );

      await tx.exportEntity.update({
        where: { id: target.id },
        data: {
          rootDomain: mergedResult.merged.rootDomain ?? target.rootDomain,
          brandStemKey: target.brandStemKey ?? source.brandStemKey,
          matchingCoreKey: target.matchingCoreKey ?? source.matchingCoreKey,
          verificationStatus: mergedResult.merged.verificationStatus,
          importExperience: mergedResult.merged.importExperience,
          entityRole: mergedResult.merged.entityRole,
          factoryFit: mergedResult.merged.factoryFit,
          obmFit: mergedResult.merged.obmFit,
          oemFit: mergedResult.merged.oemFit,
          website: mergedResult.merged.website ?? target.website,
          phone: mergedResult.merged.phone ?? target.phone,
          whatsappDigits: mergedResult.merged.whatsappDigits ?? target.whatsappDigits,
          generalEmail: mergedResult.merged.generalEmail ?? target.generalEmail,
          address: mergedResult.merged.address ?? target.address,
          city: mergedResult.merged.city ?? target.city,
          qualificationSummaryTh:
            mergedResult.merged.qualificationSummaryTh ?? target.qualificationSummaryTh,
          aiOriginsJson: (mergedResult.merged.aiOriginsJson ?? []) as Prisma.InputJsonValue,
          ...(mergedResult.merged.aiPitchesByProductJson
            ? {
                aiPitchesByProductJson:
                  mergedResult.merged.aiPitchesByProductJson as Prisma.InputJsonValue,
              }
            : {}),
          crmCompanyId: target.crmCompanyId ?? source.crmCompanyId,
          lockedFields: mergedEntityLockedFields,
          fieldProvenanceJson:
            mergedResult.fieldProvenanceJson as unknown as Prisma.InputJsonValue,
        },
      });

      // 4. Conflict-safe reparenting of ExportEntityAlias
      const sourceAliases = await tx.exportEntityAlias.findMany({
        where: { entityId: source.id },
      });
      let reparentedAliases = 0;
      for (const sa of sourceAliases) {
        const dupOnTarget = await tx.exportEntityAlias.findUnique({
          where: {
            countryCode_keyType_normalizedValue: {
              countryCode: sa.countryCode,
              keyType: sa.keyType,
              normalizedValue: sa.normalizedValue,
            },
          },
          select: { id: true, entityId: true, isAuthoritative: true },
        });
        if (dupOnTarget && dupOnTarget.entityId === target.id) {
          if (sa.isAuthoritative && !dupOnTarget.isAuthoritative) {
            await tx.exportEntityAlias.update({
              where: { id: dupOnTarget.id },
              data: { isAuthoritative: true },
            });
          }
          await tx.exportEntityAlias.delete({ where: { id: sa.id } });
        } else if (!dupOnTarget || dupOnTarget.id === sa.id) {
          await tx.exportEntityAlias.update({
            where: { id: sa.id },
            data: { entityId: target.id },
          });
          reparentedAliases += 1;
        }
      }

      // Preserve source's old canonical name & rootDomain as aliases on target (Anti-Zombie!)
      const tombstoneAliases: NormalizedAliasRecord[] = [
        {
          keyType: "DBA_NAME",
          normalizedValue: source.normalizedName,
          rawValue: source.canonicalName,
          isAuthoritative: false,
          sourceType: "SOFT_MERGE_TOMBSTONE",
        },
      ];
      if (source.rootDomain) {
        tombstoneAliases.push({
          keyType: "VERIFIED_DOMAIN",
          normalizedValue: source.rootDomain,
          rawValue: source.rootDomain,
          isAuthoritative: false,
          sourceType: "SOFT_MERGE_TOMBSTONE",
        });
      }
      await upsertAliasesSafely(tx, target.id, target.countryCode, tombstoneAliases);

      // 5. Reparent ExportEntitySource preserving originalEntityId audit pointer
      const reparentedSources = await tx.$executeRaw(Prisma.sql`
        UPDATE "ExportEntitySource"
        SET
          "originalEntityId" = COALESCE("originalEntityId", "entityId"),
          "entityId" = ${target.id}
        WHERE "entityId" = ${source.id}
      `);

      // 6. Reparent ExportFdaRegistration & ExportCustomsShipment & ExportResearchArtifact
      const [fdaRes, blRes, artRes] = await Promise.all([
        tx.exportFdaRegistration.updateMany({
          where: { entityId: source.id },
          data: { entityId: target.id },
        }),
        tx.exportCustomsShipment.updateMany({
          where: { importerEntityId: source.id },
          data: { importerEntityId: target.id },
        }),
        tx.exportResearchArtifact.updateMany({
          where: { entityId: source.id },
          data: { entityId: target.id },
        }),
      ]);

      // 7. Conflict-safe reparenting of ExportCountryBrandEntity
      const sourceBrandLinks = await tx.exportCountryBrandEntity.findMany({
        where: { entityId: source.id },
      });
      let reparentedBrandLinks = 0;
      for (const sbl of sourceBrandLinks) {
        const dup = await tx.exportCountryBrandEntity.findUnique({
          where: {
            countryCode_normalizedBrand_entityId_evidenceType: {
              countryCode: sbl.countryCode,
              normalizedBrand: sbl.normalizedBrand,
              entityId: target.id,
              evidenceType: sbl.evidenceType,
            },
          },
        });
        if (dup) {
          const betterReviewStatus =
            (EVIDENCE_REVIEW_RANK[sbl.reviewStatus] ?? 0) >
            (EVIDENCE_REVIEW_RANK[dup.reviewStatus] ?? 0)
              ? sbl.reviewStatus
              : dup.reviewStatus;
          const latestDate =
            sbl.latestEvidenceDate && dup.latestEvidenceDate
              ? sbl.latestEvidenceDate > dup.latestEvidenceDate
                ? sbl.latestEvidenceDate
                : dup.latestEvidenceDate
              : (dup.latestEvidenceDate ?? sbl.latestEvidenceDate);

          await tx.exportCountryBrandEntity.update({
            where: { id: dup.id },
            data: {
              confidenceScore: Math.max(dup.confidenceScore, sbl.confidenceScore),
              activeSkuOrShipmentCount:
                dup.activeSkuOrShipmentCount + sbl.activeSkuOrShipmentCount,
              reviewStatus: betterReviewStatus,
              isActive: dup.isActive || sbl.isActive,
              latestEvidenceDate: latestDate,
            },
          });
          await tx.exportCountryBrandEntity.delete({ where: { id: sbl.id } });
        } else {
          await tx.exportCountryBrandEntity.update({
            where: { id: sbl.id },
            data: { entityId: target.id },
          });
          reparentedBrandLinks += 1;
        }
      }

      // 8. Conflict-safe reparenting of ExportEntityContact
      const sourceContacts = await tx.exportEntityContact.findMany({
        where: { entityId: source.id },
      });
      let reparentedContacts = 0;
      for (const sc of sourceContacts) {
        let dupContact = sc.emailNormalized
          ? await tx.exportEntityContact.findUnique({
              where: {
                entityId_emailNormalized: {
                  entityId: target.id,
                  emailNormalized: sc.emailNormalized,
                },
              },
            })
          : null;

        if (!dupContact && sc.linkedinSlug) {
          dupContact = await tx.exportEntityContact.findUnique({
            where: {
              entityId_linkedinSlug: {
                entityId: target.id,
                linkedinSlug: sc.linkedinSlug,
              },
            },
          });
        }

        if (dupContact) {
          const mergedContact = mergeContactFields(
            {
              contactType: dupContact.contactType,
              fullName: dupContact.fullName,
              normalizedName: dupContact.normalizedName,
              jobTitle: dupContact.jobTitle,
              department: dupContact.department,
              email: dupContact.email,
              emailNormalized: dupContact.emailNormalized,
              emailStatus: dupContact.emailStatus,
              phone: dupContact.phone,
              whatsappDigits: dupContact.whatsappDigits,
              linkedinUrl: dupContact.linkedinUrl,
              linkedinSlug: dupContact.linkedinSlug,
              employmentStatus: dupContact.employmentStatus,
              sourceProvider: dupContact.sourceProvider,
              confidence: dupContact.confidence,
              outreachStatus: dupContact.outreachStatus,
              crmContactId: dupContact.crmContactId,
              verifiedAt: dupContact.verifiedAt,
              lockedFields: dupContact.lockedFields,
              countryCode: target.countryCode,
            },
            {
              contactType: sc.contactType,
              fullName: sc.fullName,
              jobTitle: sc.jobTitle,
              department: sc.department,
              email: sc.email,
              emailStatus: sc.emailStatus,
              phone: sc.phone,
              whatsappDigits: sc.whatsappDigits,
              linkedinUrl: sc.linkedinUrl,
              verifiedAt: sc.verifiedAt,
            },
            getSourceTrustTierForProvider(sc.sourceProvider),
            now,
            {
              entityRootDomain: target.rootDomain,
              countryCode: target.countryCode,
              sourceProvider: sc.sourceProvider,
            }
          );

          // Delete source duplicate first so updating target cannot collide on unique email/linkedin
          await tx.exportEntityContact.delete({ where: { id: sc.id } });

          let nextEmailNorm = mergedContact.merged.emailNormalized ?? dupContact.emailNormalized;
          let nextEmail = mergedContact.merged.email ?? dupContact.email;
          if (nextEmailNorm && nextEmailNorm !== dupContact.emailNormalized) {
            const emailCollision = await tx.exportEntityContact.findUnique({
              where: {
                entityId_emailNormalized: { entityId: target.id, emailNormalized: nextEmailNorm },
              },
              select: { id: true },
            });
            if (emailCollision && emailCollision.id !== dupContact.id) {
              nextEmailNorm = dupContact.emailNormalized;
              nextEmail = dupContact.email;
            }
          }

          let nextLinkedinSlug = mergedContact.merged.linkedinSlug ?? dupContact.linkedinSlug;
          let nextLinkedinUrl = mergedContact.merged.linkedinUrl ?? dupContact.linkedinUrl;
          if (nextLinkedinSlug && nextLinkedinSlug !== dupContact.linkedinSlug) {
            const liCollision = await tx.exportEntityContact.findUnique({
              where: {
                entityId_linkedinSlug: { entityId: target.id, linkedinSlug: nextLinkedinSlug },
              },
              select: { id: true },
            });
            if (liCollision && liCollision.id !== dupContact.id) {
              nextLinkedinSlug = dupContact.linkedinSlug;
              nextLinkedinUrl = dupContact.linkedinUrl;
            }
          }

          const nextOutreachStatus =
            (OUTREACH_PROGRESS_RANK[sc.outreachStatus] ?? 0) >
            (OUTREACH_PROGRESS_RANK[dupContact.outreachStatus] ?? 0)
              ? sc.outreachStatus
              : dupContact.outreachStatus;

          const nextContactLockedFields = Array.from(
            new Set([...dupContact.lockedFields, ...sc.lockedFields])
          );

          const scSignals =
            sc.providerSignalsJson &&
            typeof sc.providerSignalsJson === "object" &&
            !Array.isArray(sc.providerSignalsJson)
              ? (sc.providerSignalsJson as Record<string, unknown>)
              : {};
          const dupSignals =
            dupContact.providerSignalsJson &&
            typeof dupContact.providerSignalsJson === "object" &&
            !Array.isArray(dupContact.providerSignalsJson)
              ? (dupContact.providerSignalsJson as Record<string, unknown>)
              : {};
          const mergedContactSignals = { ...scSignals, ...dupSignals };

          await tx.exportEntityContact.update({
            where: { id: dupContact.id },
            data: {
              fullName: mergedContact.merged.fullName ?? dupContact.fullName,
              normalizedName: mergedContact.merged.normalizedName ?? dupContact.normalizedName,
              jobTitle: mergedContact.merged.jobTitle ?? dupContact.jobTitle,
              department: mergedContact.merged.department ?? dupContact.department,
              email: nextEmail,
              emailNormalized: nextEmailNorm,
              emailStatus: mergedContact.merged.emailStatus,
              phone: mergedContact.merged.phone ?? dupContact.phone,
              whatsappDigits: mergedContact.merged.whatsappDigits ?? dupContact.whatsappDigits,
              linkedinUrl: nextLinkedinUrl,
              linkedinSlug: nextLinkedinSlug,
              verifiedAt: mergedContact.merged.verifiedAt ?? dupContact.verifiedAt,
              outreachStatus: nextOutreachStatus,
              lockedFields: nextContactLockedFields,
              providerSignalsJson: mergedContactSignals as Prisma.InputJsonValue,
              crmContactId: dupContact.crmContactId ?? sc.crmContactId,
            },
          });
        } else {
          await tx.exportEntityContact.update({
            where: { id: sc.id },
            data: { entityId: target.id },
          });
          reparentedContacts += 1;
        }
      }

      // 9. Flatten any prior tombstones pointing to `source` and mark `source` as MERGED
      await tx.exportEntity.updateMany({
        where: { mergedIntoEntityId: source.id },
        data: { mergedIntoEntityId: target.id },
      });

      await tx.exportEntity.update({
        where: { id: source.id },
        data: {
          status: "MERGED",
          mergedIntoEntityId: target.id,
          mergedAt: now,
          mergedById: input.actorId ?? null,
          mergeReason: input.reason ?? null,
        },
      });

      // 10. Recompute target rollups inside the same transaction
      const [targetRollup = null] = await recomputeExportEntityRollupsInTx(tx, [target.id], {
        now,
      });

      return {
        merged: true,
        alreadySameEntity: false,
        conflictBlocked: false,
        sourceEntityId: source.id,
        targetEntityId: target.id,
        conflicts: [],
        reparentedCounts: {
          aliases: reparentedAliases,
          sources: Number(reparentedSources),
          fdaRegistrations: fdaRes.count,
          customsShipments: blRes.count,
          brandLinks: reparentedBrandLinks,
          contacts: reparentedContacts,
          researchArtifacts: artRes.count,
        },
        targetRollup,
      };
    },
    { timeout: 30_000 }
  );
}
