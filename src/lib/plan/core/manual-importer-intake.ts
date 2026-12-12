/**
 * Manual Importer Intake & Multi-Layer Deduplication Engine (Schema v2.1).
 *
 * Allows Export Sales to add leads discovered at exhibitions, trade shows, or online
 * while strictly preventing duplicate entities within the same country (exact name,
 * alias/merged tombstone, corporate domain, E.164 phone, and brand-stem/core similarity)
 * and automatically queueing the company for $0 Local Antigravity Priority Deep Research.
 *
 * Pure PrismaClient module — zero `server-only` imports so CLI scripts and unit tests
 * can import and verify it directly.
 */

import type { Prisma, PrismaClient } from "@prisma/client";
import { computeRequestHash, DEFAULT_JOB_MUTEX_PROVIDER } from "./api-cache-lease";
import { SB_PARTNER_DOSSIER_PROMPT_GUIDE } from "./ai-auto-screen";
import {
  extractRegistrableDomain,
  isFreeEmailDomain,
  normalizeEmail,
} from "./domain-extractor";
import {
  computeBrandStemKey,
  computeMatchingCoreKey,
  normalizeEntityName,
  normalizePhoneE164,
} from "./entity-normalizer";
import {
  NAME_ALIAS_KEY_TYPES,
  resolveActiveEntityId,
  resolveOrCreateEntity,
  upsertEntityContact,
} from "./entity-resolver";
import { recomputeExportEntityRollups } from "./rollup-recomputer";

export type ManualIntakeChannel =
  | "EXHIBITION"
  | "ONLINE_DISCOVERY"
  | "REFERRAL"
  | "BUSINESS_CARD";

export type DuplicateMatchReason =
  | "EXACT_NAME"
  | "ALIAS_NAME"
  | "DOMAIN"
  | "PHONE"
  | "SIMILAR_NAME";

export interface DuplicateEntityHit {
  entityId: string;
  canonicalName: string;
  countryCode: string;
  status: "ACTIVE" | "DISMISSED";
  verificationStatus: string;
  website: string | null;
  phone: string | null;
  generalEmail: string | null;
  matchReason: DuplicateMatchReason;
}

export interface DuplicateLookupInput {
  countryCode: string;
  companyName?: string | null;
  website?: string | null;
  email?: string | null;
  phone?: string | null;
}

export interface ManualImporterIntakeInput {
  countryCode: string;
  companyName: string;
  intakeChannel?: ManualIntakeChannel;
  eventOrReference?: string | null;
  website?: string | null;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  city?: string | null;
  contactName?: string | null;
  contactJobTitle?: string | null;
  notes?: string | null;
  autoQueueAi?: boolean;
  addedByUserId?: string | null;
  /** When set to an existing ACTIVE entity ID, merges hints non-destructively instead of blocking. */
  mergeIntoExistingId?: string | null;
  /** When true and duplicate is ARCHIVED + REJECTED, restores it to ACTIVE instead of blocking. */
  allowRestoreDismissed?: boolean;
}

export interface ManualImporterIntakeResult {
  outcome:
    | "CREATED"
    | "MERGED_EXISTING"
    | "RESTORED"
    | "DUPLICATE_ACTIVE"
    | "DUPLICATE_DISMISSED";
  entityId?: string;
  companyName?: string;
  countryCode: string;
  queueStatus?: "QUEUED" | "IN_FLIGHT" | "SKIPPED";
  antigravityPrompt?: string;
  contactSaved?: boolean;
  addedToTracking?: boolean;
  duplicate?: DuplicateEntityHit;
}

const DEEP_RESEARCH_ENDPOINT_KEY = "deep_company_research";
const PRIORITY_QUEUE_EPOCH = new Date("1970-01-01T00:00:00.000Z");

export function buildPriorityDeepResearchPrompt(
  companyName: string,
  countryCode: string
): string {
  const cc = countryCode.trim().toUpperCase();
  return [
    `Run priority deep research for queued SB Interlab export importer "${companyName.trim()}" (${cc}) using: npm --prefix /Users/light/my-crm run export-job:claim -- --job deep_company_research --country ${cc} --limit 1, research via search_web and export-job:fetch-page, and ingest via export-job:ingest.`,
    SB_PARTNER_DOSSIER_PROMPT_GUIDE,
  ].join("\n");
}

function extractCorporateDomainFromWebsiteOrEmail(
  website?: string | null,
  email?: string | null
): string | null {
  if (website && website.trim()) {
    const dom = extractRegistrableDomain(website).domain;
    if (dom) return dom;
  }
  const normEmail = normalizeEmail(email);
  if (normEmail && !isFreeEmailDomain(normEmail)) {
    const at = normEmail.indexOf("@");
    if (at > 0) {
      const emailDomain = extractRegistrableDomain(normEmail.slice(at + 1)).domain;
      if (emailDomain) return emailDomain;
    }
  }
  return null;
}

function isSubstantiveStemKey(key: string | null | undefined): boolean {
  if (!key) return false;
  const colonIdx = key.indexOf(":");
  const payload = colonIdx >= 0 ? key.slice(colonIdx + 1) : key;
  return payload.length >= 5;
}

function toDuplicateHit(
  row: {
    id: string;
    canonicalName: string;
    countryCode: string;
    status: string;
    verificationStatus: string;
    website: string | null;
    phone: string | null;
    generalEmail: string | null;
  },
  matchReason: DuplicateMatchReason
): DuplicateEntityHit {
  return {
    entityId: row.id,
    canonicalName: row.canonicalName,
    countryCode: row.countryCode,
    status:
      row.status === "ARCHIVED" || row.verificationStatus === "REJECTED"
        ? "DISMISSED"
        : "ACTIVE",
    verificationStatus: row.verificationStatus,
    website: row.website,
    phone: row.phone,
    generalEmail: row.generalEmail,
    matchReason,
  };
}

const DUPLICATE_ENTITY_SELECT = {
  id: true,
  canonicalName: true,
  countryCode: true,
  status: true,
  verificationStatus: true,
  website: true,
  phone: true,
  generalEmail: true,
} as const;

/**
 * Multi-layer duplicate checker scoped to `countryCode`:
 * 1. Exact alias lookup (including merged tombstones via `resolveActiveEntityId`)
 * 2. Exact `normalizedName` (ACTIVE first, then ARCHIVED/REJECTED)
 * 3. Exact corporate `rootDomain` (from website or corporate email)
 * 4. Exact E.164 normalized `phone`
 * 5. Fuzzy `brandStemKey` / `matchingCoreKey` (catches suffix/punctuation variations)
 */
export async function findDuplicateImporterInCountry(
  prisma: PrismaClient,
  input: DuplicateLookupInput
): Promise<DuplicateEntityHit | null> {
  const countryCode = (input.countryCode || "").trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(countryCode)) return null;

  const trimmedName = (input.companyName || "").trim();
  const normalizedName = trimmedName ? normalizeEntityName(trimmedName) : "";
  const brandStemKey = trimmedName ? computeBrandStemKey(trimmedName) : null;
  const matchingCoreKey = trimmedName ? computeMatchingCoreKey(trimmedName) : null;
  const corporateDomain = extractCorporateDomainFromWebsiteOrEmail(input.website, input.email);
  const parsedPhone = input.phone ? normalizePhoneE164(input.phone, countryCode) : null;
  const rawPhoneTrimmed = input.phone?.trim() || null;
  const phoneCandidates = Array.from(
    new Set([parsedPhone?.e164, rawPhoneTrimmed].filter((v): v is string => Boolean(v)))
  );
  const whatsappCandidate = parsedPhone?.whatsappDigits ?? null;

  // Priority 1: Exact normalizedName on ExportEntity (ACTIVE preferred over ARCHIVED)
  if (normalizedName) {
    const exactByName = await prisma.exportEntity.findMany({
      where: {
        countryCode,
        normalizedName,
        status: { in: ["ACTIVE", "ARCHIVED"] },
      },
      select: DUPLICATE_ENTITY_SELECT,
      orderBy: [{ status: "asc" }, { updatedAt: "desc" }],
      take: 2,
    });
    const best = exactByName.find((r) => r.status === "ACTIVE") ?? exactByName[0];
    if (best) return toDuplicateHit(best, "EXACT_NAME");
  }

  // Priority 2: Alias lookup (follows mergedIntoEntityId tombstones to canonical root!)
  const aliasOr: Array<{ keyType: string; normalizedValue: string }> = [];
  if (normalizedName) {
    for (const keyType of NAME_ALIAS_KEY_TYPES) {
      aliasOr.push({ keyType, normalizedValue: normalizedName });
    }
  }
  if (corporateDomain) {
    aliasOr.push({ keyType: "VERIFIED_DOMAIN", normalizedValue: corporateDomain });
  }
  if (aliasOr.length > 0) {
    const aliasHit = await prisma.exportEntityAlias.findFirst({
      where: { countryCode, OR: aliasOr },
      select: { entityId: true, keyType: true },
      orderBy: { createdAt: "asc" },
    });
    if (aliasHit) {
      const rootId = await resolveActiveEntityId(prisma, aliasHit.entityId);
      if (rootId) {
        const rootEntity = await prisma.exportEntity.findUnique({
          where: { id: rootId },
          select: DUPLICATE_ENTITY_SELECT,
        });
        if (rootEntity && rootEntity.status !== "MERGED") {
          return toDuplicateHit(
            rootEntity,
            aliasHit.keyType === "VERIFIED_DOMAIN" ? "DOMAIN" : "ALIAS_NAME"
          );
        }
      }
    }
  }

  // Priority 3: Exact corporate rootDomain on ExportEntity
  if (corporateDomain) {
    const byDomain = await prisma.exportEntity.findMany({
      where: {
        countryCode,
        rootDomain: corporateDomain,
        status: { in: ["ACTIVE", "ARCHIVED"] },
      },
      select: DUPLICATE_ENTITY_SELECT,
      orderBy: [{ status: "asc" }, { updatedAt: "desc" }],
      take: 2,
    });
    const best = byDomain.find((r) => r.status === "ACTIVE") ?? byDomain[0];
    if (best) return toDuplicateHit(best, "DOMAIN");
  }

  // Priority 4: Exact E.164 / raw phone or WhatsApp digits match
  if (phoneCandidates.length > 0 || whatsappCandidate) {
    const phoneOr: Array<{ phone?: { in: string[] }; whatsappDigits?: string }> = [];
    if (phoneCandidates.length > 0) {
      phoneOr.push({ phone: { in: phoneCandidates } });
    }
    if (whatsappCandidate) {
      phoneOr.push({ whatsappDigits: whatsappCandidate });
    }
    const byPhone = await prisma.exportEntity.findMany({
      where: {
        countryCode,
        status: { in: ["ACTIVE", "ARCHIVED"] },
        OR: phoneOr,
      },
      select: DUPLICATE_ENTITY_SELECT,
      orderBy: [{ status: "asc" }, { updatedAt: "desc" }],
      take: 2,
    });
    const best = byPhone.find((r) => r.status === "ACTIVE") ?? byPhone[0];
    if (best) return toDuplicateHit(best, "PHONE");
  }

  // Priority 5: Fuzzy brandStemKey / matchingCoreKey (catches missing legal suffix / minor variants)
  const stemOr: Array<{ brandStemKey?: string; matchingCoreKey?: string }> = [];
  if (isSubstantiveStemKey(brandStemKey)) {
    stemOr.push({ brandStemKey: brandStemKey as string });
  }
  if (isSubstantiveStemKey(matchingCoreKey)) {
    stemOr.push({ matchingCoreKey: matchingCoreKey as string });
  }
  if (stemOr.length > 0) {
    const byStem = await prisma.exportEntity.findMany({
      where: {
        countryCode,
        status: { in: ["ACTIVE", "ARCHIVED"] },
        OR: stemOr,
      },
      select: DUPLICATE_ENTITY_SELECT,
      orderBy: [{ status: "asc" }, { updatedAt: "desc" }],
      take: 2,
    });
    const best = byStem.find((r) => r.status === "ACTIVE") ?? byStem[0];
    if (best) return toDuplicateHit(best, "SIMILAR_NAME");
  }

  return null;
}

/**
 * Enqueues an ExportEntity into the $0 Local Antigravity Priority Deep Research queue
 * (`nextResearchAfter = 1970-01-01` + `ExportApiCacheEntry` entry), respecting active IN_FLIGHT leases.
 */
export async function queueEntityForPriorityDeepResearch(
  prisma: PrismaClient,
  args: {
    entityId: string;
    countryCode: string;
    canonicalName: string;
    requestedById?: string | null;
    sourceNote?: string | null;
  }
): Promise<{ queueStatus: "QUEUED" | "IN_FLIGHT"; antigravityPrompt: string }> {
  const now = new Date();
  const requestHash = computeRequestHash({ entityId: args.entityId });
  const antigravityPrompt = buildPriorityDeepResearchPrompt(
    args.canonicalName,
    args.countryCode
  );

  const existingCache = await prisma.exportApiCacheEntry.findUnique({
    where: {
      provider_endpointKey_requestHash: {
        provider: DEFAULT_JOB_MUTEX_PROVIDER,
        endpointKey: DEEP_RESEARCH_ENDPOINT_KEY,
        requestHash,
      },
    },
    select: {
      status: true,
      lockExpiresAt: true,
    },
  });

  if (
    existingCache &&
    existingCache.status === "IN_FLIGHT" &&
    existingCache.lockExpiresAt &&
    existingCache.lockExpiresAt.getTime() > now.getTime()
  ) {
    return { queueStatus: "IN_FLIGHT", antigravityPrompt };
  }

  const canonicalParamsJson: Prisma.InputJsonValue = {
    entityId: args.entityId,
    companyName: args.canonicalName,
    countryCode: args.countryCode,
    priority: "USER_REQUESTED",
    ...(args.sourceNote ? { sourceNote: args.sourceNote } : {}),
    requestedAt: now.toISOString(),
    ...(args.requestedById ? { requestedById: args.requestedById } : {}),
  };

  await prisma.$transaction([
    prisma.exportEntity.update({
      where: { id: args.entityId },
      data: { nextResearchAfter: PRIORITY_QUEUE_EPOCH },
    }),
    prisma.exportApiCacheEntry.upsert({
      where: {
        provider_endpointKey_requestHash: {
          provider: DEFAULT_JOB_MUTEX_PROVIDER,
          endpointKey: DEEP_RESEARCH_ENDPOINT_KEY,
          requestHash,
        },
      },
      create: {
        provider: DEFAULT_JOB_MUTEX_PROVIDER,
        endpointKey: DEEP_RESEARCH_ENDPOINT_KEY,
        requestHash,
        canonicalParamsJson,
        status: "EMPTY",
        expiresAt: PRIORITY_QUEUE_EPOCH,
        lockToken: null,
        lockExpiresAt: null,
        fetchedAt: null,
      },
      update: {
        canonicalParamsJson,
        status: "EMPTY",
        expiresAt: PRIORITY_QUEUE_EPOCH,
        lockToken: null,
        lockExpiresAt: null,
        fetchedAt: null,
      },
    }),
  ]);

  return { queueStatus: "QUEUED", antigravityPrompt };
}

function buildSafeWebsiteUrl(raw?: string | null): string | null {
  if (!raw || !raw.trim()) return null;
  const trimmed = raw.trim();
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  const dom = extractRegistrableDomain(withScheme).domain;
  if (!dom) return null;
  try {
    const parsed = new URL(withScheme);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function buildSourceNoteLabel(
  channel: ManualIntakeChannel,
  eventOrReference?: string | null,
  notes?: string | null
): string {
  const parts: string[] = [channel];
  if (eventOrReference?.trim()) parts.push(eventOrReference.trim());
  if (notes?.trim()) parts.push(notes.trim().slice(0, 180));
  return parts.join(" · ");
}

/**
 * Adds a manually discovered overseas importer (exhibition / online / business card)
 * with strict duplicate prevention and automatic Priority Deep Research queueing.
 */
export async function intakeManualImporter(
  prisma: PrismaClient,
  input: ManualImporterIntakeInput
): Promise<ManualImporterIntakeResult> {
  const countryCode = (input.countryCode || "").trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(countryCode)) {
    throw new Error("Please select a valid 2-letter destination country.");
  }
  if (countryCode === "TH") {
    throw new Error("Thailand (TH) is domestic — please select an overseas destination country.");
  }

  const companyName = (input.companyName || "").trim().replace(/\s+/g, " ");
  if (companyName.length < 2) {
    throw new Error("Company name must be at least 2 characters.");
  }

  const normalizedName = normalizeEntityName(companyName);
  if (!normalizedName) {
    throw new Error("Unable to normalize company name — please enter a valid company name.");
  }

  const intakeChannel: ManualIntakeChannel = input.intakeChannel ?? "EXHIBITION";
  const safeWebsite = buildSafeWebsiteUrl(input.website);
  const parsedPhone = input.phone ? normalizePhoneE164(input.phone, countryCode) : null;
  const cleanPhone = parsedPhone?.e164 ?? (input.phone?.trim() || null);
  const cleanWhatsapp = parsedPhone?.whatsappDigits ?? null;
  const normEmail = normalizeEmail(input.email);
  const safeCorporateEmail =
    normEmail && !isFreeEmailDomain(normEmail) ? normEmail : null;
  const cleanAddress = input.address?.trim() || null;
  const cleanCity = input.city?.trim() || null;
  const cleanContactName = input.contactName?.trim() || null;
  const cleanContactTitle = input.contactJobTitle?.trim() || null;
  const sourceNote = buildSourceNoteLabel(
    intakeChannel,
    input.eventOrReference,
    input.notes
  );
  const shouldQueueAi = input.autoQueueAi !== false;
  const now = new Date();

  // 1. Run strict multi-layer duplicate check BEFORE writing anything
  const duplicate = await findDuplicateImporterInCountry(prisma, {
    countryCode,
    companyName,
    website: safeWebsite,
    email: normEmail,
    phone: cleanPhone,
  });

  if (duplicate) {
    if (duplicate.status === "ACTIVE") {
      if (input.mergeIntoExistingId !== duplicate.entityId) {
        return {
          outcome: "DUPLICATE_ACTIVE",
          countryCode,
          duplicate,
        };
      }
      // Explicitly requested merge into existing ACTIVE entity (zero duplicate row created!)
      const existing = await prisma.exportEntity.findUniqueOrThrow({
        where: { id: duplicate.entityId },
      });

      const resolved = await resolveOrCreateEntity(prisma, {
        countryCode,
        canonicalName: existing.canonicalName,
        sourceTier: "T6_GOOGLE_PLACES",
        sourceLabel: "MANUAL_INTAKE",
        fetchedAt: now,
        website: safeWebsite ?? undefined,
        phone: cleanPhone ?? undefined,
        whatsappDigits: cleanWhatsapp ?? undefined,
        generalEmail: safeCorporateEmail ?? undefined,
        address: cleanAddress ?? undefined,
        city: cleanCity ?? undefined,
        source: {
          sourceType: "MANUAL_INTAKE",
          sourceRecordKey: `manual:${countryCode}:${existing.id}:${intakeChannel.toLowerCase()}`,
          rawEntityName: companyName,
          sourceUrl: safeWebsite ?? undefined,
          confidenceScore: 80,
          sourceSnapshotJson: {
            intakeChannel,
            eventOrReference: input.eventOrReference?.trim() || null,
            notes: input.notes?.trim() || null,
            submittedName: companyName,
            addedByUserId: input.addedByUserId ?? null,
          },
        },
        enforceCountryConsistency: false,
      });

      let contactSaved = false;
      if (cleanContactName || normEmail || cleanPhone) {
        const contactRes = await upsertEntityContact(
          prisma,
          resolved.entityId,
          {
            contactType: cleanContactName ? "PERSON" : "ROLE_INBOX",
            fullName: cleanContactName,
            jobTitle: cleanContactTitle,
            email: normEmail,
            phone: cleanPhone,
            whatsappDigits: cleanWhatsapp,
            sourceProvider: "MANUAL_INTAKE",
            confidence: 85,
          },
          "T1_HUMAN_LOCKED",
          {
            entityRootDomain: existing.rootDomain,
            countryCode,
            fetchedAt: now,
          }
        );
        contactSaved = contactRes.action === "CREATED" || contactRes.action === "UPDATED";
      }

      await recomputeExportEntityRollups(prisma, [resolved.entityId], { now });

      const queueRes = shouldQueueAi
        ? await queueEntityForPriorityDeepResearch(prisma, {
            entityId: resolved.entityId,
            countryCode,
            canonicalName: existing.canonicalName,
            requestedById: input.addedByUserId,
            sourceNote,
          })
        : null;

      return {
        outcome: "MERGED_EXISTING",
        entityId: resolved.entityId,
        companyName: existing.canonicalName,
        countryCode,
        queueStatus: queueRes?.queueStatus ?? "SKIPPED",
        antigravityPrompt:
          queueRes?.antigravityPrompt ??
          buildPriorityDeepResearchPrompt(existing.canonicalName, countryCode),
        contactSaved,
      };
    }

    // Duplicate is previously DISMISSED (ARCHIVED / REJECTED)
    if (!input.allowRestoreDismissed) {
      return {
        outcome: "DUPLICATE_DISMISSED",
        countryCode,
        duplicate,
      };
    }

    // Human explicitly chose to restore the previously dismissed company
    const archivedRow = await prisma.exportEntity.findUniqueOrThrow({
      where: { id: duplicate.entityId },
      select: { id: true, canonicalName: true, rootDomain: true, lockedFields: true },
    });
    const unlockedFields = archivedRow.lockedFields.filter(
      (f) => f !== "verificationStatus" && f !== "factoryFit"
    );

    await prisma.exportEntity.update({
      where: { id: archivedRow.id },
      data: {
        status: "ACTIVE",
        verificationStatus: "UNVERIFIED_AI",
        factoryFit: "UNKNOWN",
        qualifiedAt: null,
        lockedFields: unlockedFields,
      },
    });

    await resolveOrCreateEntity(prisma, {
      countryCode,
      canonicalName: archivedRow.canonicalName,
      sourceTier: "T6_GOOGLE_PLACES",
      sourceLabel: "MANUAL_INTAKE",
      fetchedAt: now,
      website: safeWebsite ?? undefined,
      phone: cleanPhone ?? undefined,
      whatsappDigits: cleanWhatsapp ?? undefined,
      generalEmail: safeCorporateEmail ?? undefined,
      address: cleanAddress ?? undefined,
      city: cleanCity ?? undefined,
      source: {
        sourceType: "MANUAL_INTAKE",
        sourceRecordKey: `manual:${countryCode}:${archivedRow.id}:restored`,
        rawEntityName: companyName,
        sourceUrl: safeWebsite ?? undefined,
        confidenceScore: 80,
        sourceSnapshotJson: {
          intakeChannel,
          eventOrReference: input.eventOrReference?.trim() || null,
          notes: input.notes?.trim() || null,
          restoredFromDismissed: true,
          addedByUserId: input.addedByUserId ?? null,
        },
      },
      enforceCountryConsistency: false,
    });

    let contactSaved = false;
    if (cleanContactName || normEmail || cleanPhone) {
      const contactRes = await upsertEntityContact(
        prisma,
        archivedRow.id,
        {
          contactType: cleanContactName ? "PERSON" : "ROLE_INBOX",
          fullName: cleanContactName,
          jobTitle: cleanContactTitle,
          email: normEmail,
          phone: cleanPhone,
          whatsappDigits: cleanWhatsapp,
          sourceProvider: "MANUAL_INTAKE",
          confidence: 85,
        },
        "T1_HUMAN_LOCKED",
        {
          entityRootDomain: archivedRow.rootDomain,
          countryCode,
          fetchedAt: now,
        }
      );
      contactSaved = contactRes.action === "CREATED" || contactRes.action === "UPDATED";
    }

    await recomputeExportEntityRollups(prisma, [archivedRow.id], { now });

    const queueRes = shouldQueueAi
      ? await queueEntityForPriorityDeepResearch(prisma, {
          entityId: archivedRow.id,
          countryCode,
          canonicalName: archivedRow.canonicalName,
          requestedById: input.addedByUserId,
          sourceNote,
        })
      : null;

    return {
      outcome: "RESTORED",
      entityId: archivedRow.id,
      companyName: archivedRow.canonicalName,
      countryCode,
      queueStatus: queueRes?.queueStatus ?? "SKIPPED",
      antigravityPrompt:
        queueRes?.antigravityPrompt ??
        buildPriorityDeepResearchPrompt(archivedRow.canonicalName, countryCode),
      contactSaved,
    };
  }

  // 2. No duplicate found — create brand-new ACTIVE ExportEntity via single resolver chokepoint
  const resolved = await resolveOrCreateEntity(prisma, {
    countryCode,
    canonicalName: companyName,
    sourceTier: "T6_GOOGLE_PLACES",
    sourceLabel: "MANUAL_INTAKE",
    fetchedAt: now,
    website: safeWebsite ?? undefined,
    phone: cleanPhone ?? undefined,
    whatsappDigits: cleanWhatsapp ?? undefined,
    generalEmail: safeCorporateEmail ?? undefined,
    address: cleanAddress ?? undefined,
    city: cleanCity ?? undefined,
    verificationStatus: "UNVERIFIED_AI",
    importExperience: "LIKELY",
    source: {
      sourceType: "MANUAL_INTAKE",
      sourceRecordKey: `manual:${countryCode}:${normalizedName}`,
      rawEntityName: companyName,
      sourceUrl: safeWebsite ?? undefined,
      confidenceScore: 80,
      sourceSnapshotJson: {
        intakeChannel,
        eventOrReference: input.eventOrReference?.trim() || null,
        notes: input.notes?.trim() || null,
        addedByUserId: input.addedByUserId ?? null,
      },
    },
    enforceCountryConsistency: false,
  });

  let contactSaved = false;
  if (cleanContactName || (normEmail && normEmail !== safeCorporateEmail)) {
    const contactRes = await upsertEntityContact(
      prisma,
      resolved.entityId,
      {
        contactType: cleanContactName ? "PERSON" : "ROLE_INBOX",
        fullName: cleanContactName,
        jobTitle: cleanContactTitle,
        email: normEmail,
        phone: cleanPhone,
        whatsappDigits: cleanWhatsapp,
        sourceProvider: "MANUAL_INTAKE",
        confidence: 85,
      },
      "T1_HUMAN_LOCKED",
      {
        entityRootDomain: resolved.mergeResult.merged.rootDomain ?? null,
        countryCode,
        fetchedAt: now,
      }
    );
    contactSaved = contactRes.action === "CREATED" || contactRes.action === "UPDATED";
  }

  await recomputeExportEntityRollups(prisma, [resolved.entityId], { now });

  const queueRes = shouldQueueAi
    ? await queueEntityForPriorityDeepResearch(prisma, {
        entityId: resolved.entityId,
        countryCode,
        canonicalName: companyName,
        requestedById: input.addedByUserId,
        sourceNote,
      })
    : null;

  return {
    outcome: "CREATED",
    entityId: resolved.entityId,
    companyName,
    countryCode,
    queueStatus: queueRes?.queueStatus ?? "SKIPPED",
    antigravityPrompt:
      queueRes?.antigravityPrompt ??
      buildPriorityDeepResearchPrompt(companyName, countryCode),
    contactSaved,
  };
}
