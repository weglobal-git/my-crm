import "server-only";

import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import { getSystemEncryption } from "@/lib/encryption";
import {
  getMonthlyUsageFromLedger,
  getUtcMonthRange,
  type ApiCacheTerminalStatus,
  type MonthlyLedgerUsageSummary,
} from "./core/api-cache-lease";

export type SearchProviderType = "serpapi" | "searchapi";
export type BlProviderType = "billofladingdata" | "tradeimex" | "custom";
export type SecretKeySource = "db" | "env" | "none";

export const SEARCH_LEDGER_PROVIDERS = ["SERPAPI", "SEARCHAPI"] as const;
const CONTACT_KEYS_CONFIG_ID = "export_plan_contact_api_keys";
const FALLBACK_ENC_PREFIX = "env1";
const MAX_API_KEY_LENGTH = 512;

export interface SearchApiUsageMeta {
  provider?: SearchProviderType;
  endpointKey?: string;
  requestHash?: string;
  actorUserId?: string | null;
  status?: ApiCacheTerminalStatus;
  httpStatus?: number | null;
  recordsReturned?: number;
  estimatedCostUsd?: number;
  latencyMs?: number | null;
  errorCode?: string | null;
  /** Set true if caller already wrote an append-only row into ExportApiUsageLog (e.g. via withApiFetchCache). */
  skipUsageLog?: boolean;
}

export interface ResolvedExportApiSecrets {
  searchProvider: SearchProviderType;
  searchApiKey: string | null;
  searchApiSource: "env" | "none";
  blProvider: BlProviderType;
  blApiKey: string | null;
  blBaseUrl: string | null;
  blSource: "env" | "none";
  ukChApiKey: string | null;
  ukChSource: "env" | "none";
  googlePlacesKey: string | null;
  googlePlacesSource: "env" | "none";
  apifyApiToken: string | null;
  apifySource: "env" | "none";
  hunterApiKey: string | null;
  hunterSource: SecretKeySource;
  apolloApiKey: string | null;
  apolloSource: SecretKeySource;
  geminiApiKey: string | null;
  searchApiMonthlyBudget: number;
  searchApiUsedMonth: string;
  searchApiUsedCount: number;
}

export interface MaskedExportApiConfig {
  hasHunterKey: boolean;
  hasApolloKey: boolean;
  searchApi: {
    provider: SearchProviderType;
    configured: boolean;
    source: "env" | "none";
    masked: string | null;
    monthlyBudget: number;
    usedThisMonth: number;
  };
  blApi: {
    configured: boolean;
    source: "env" | "none";
    provider: BlProviderType;
    baseUrl: string | null;
    masked: string | null;
  };
  ukCompaniesHouse: { configured: boolean; source: "env" | "none"; masked: string | null };
  googlePlaces: { configured: boolean; source: "env" | "none"; masked: string | null };
  apify: { configured: boolean; source: "env" | "none"; masked: string | null };
  hunter: {
    configured: boolean;
    source: SecretKeySource;
    masked: string | null;
    hasDbOverride: boolean;
    hasEnvFallback: boolean;
  };
  apollo: {
    configured: boolean;
    source: SecretKeySource;
    masked: string | null;
    hasDbOverride: boolean;
    hasEnvFallback: boolean;
  };
  builtInFree: {
    mocThailand: boolean;
    unComtrade: boolean;
    singaporeHsa: boolean;
    malaysiaNpra: boolean;
    franceInsee: boolean;
    norwayBrreg: boolean;
    finlandPrh: boolean;
    geminiAi: boolean;
  };
}

export interface MonthlyProviderUsageDto {
  provider: string;
  totalCalls: number;
  creditsCharged: number;
  estimatedCostUsd: number;
}

export interface ExportMonthlyUsageSummaryDto {
  yearMonth: string;
  totalCalls: number;
  totalCreditsCharged: number;
  totalEstimatedCostUsd: number;
  searchApiUsedCount: number;
  searchApiMonthlyBudget: number;
  hunterCallsThisMonth: number;
  hunterMonthlyFreeQuota: number;
  apolloCreditsThisMonth: number;
  byProvider: MonthlyProviderUsageDto[];
}

export interface SaveExportContactApiKeysInput {
  hunterApiKey?: string | null;
  apolloApiKey?: string | null;
  clearHunterKey?: boolean;
  clearApolloKey?: boolean;
}

interface StoredContactApiKeysPayload {
  hunterApiKeyEnc?: string | null;
  apolloApiKeyEnc?: string | null;
  updatedAt?: string;
}

export function maskSecretKey(raw?: string | null): string | null {
  if (!raw) return null;
  const t = raw.trim();
  if (!t) return null;
  if (t.length < 16) return "••••••••";
  return `••••${t.slice(-4)}`;
}

function getFallbackEncryptionKey(): Buffer | null {
  const seed =
    process.env.EXPORT_CONFIG_ENCRYPTION_KEY?.trim() ||
    process.env.NEXTAUTH_SECRET?.trim() ||
    process.env.AUTH_SECRET?.trim() ||
    null;
  if (!seed) return null;
  return createHash("sha256").update(`export-plan-secret:${seed}`).digest();
}

export function encryptPlanSecret(plaintext: string): string {
  try {
    return getSystemEncryption().encrypt(plaintext);
  } catch {
    const key = getFallbackEncryptionKey();
    if (!key) {
      throw new Error(
        "Server encryption secret is not configured. Set AI_SECRET_KEY_RING, EXPORT_CONFIG_ENCRYPTION_KEY, NEXTAUTH_SECRET, or AUTH_SECRET."
      );
    }
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key, iv);
    let encrypted = cipher.update(plaintext, "utf8", "base64");
    encrypted += cipher.final("base64");
    const authTag = cipher.getAuthTag();
    return `${FALLBACK_ENC_PREFIX}:${iv.toString("base64")}:${authTag.toString("base64")}:${encrypted}`;
  }
}

export function decryptPlanSecret(payload?: string | null): string | null {
  if (!payload || typeof payload !== "string") return null;
  const trimmed = payload.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith(`${FALLBACK_ENC_PREFIX}:`)) {
    const parts = trimmed.split(":");
    if (parts.length !== 4) return null;
    const key = getFallbackEncryptionKey();
    if (!key) return null;
    try {
      const iv = Buffer.from(parts[1], "base64");
      const authTag = Buffer.from(parts[2], "base64");
      const decipher = createDecipheriv("aes-256-gcm", key, iv);
      decipher.setAuthTag(authTag);
      let decrypted = decipher.update(parts[3], "base64", "utf8");
      decrypted += decipher.final("utf8");
      return decrypted.trim() || null;
    } catch {
      return null;
    }
  }

  try {
    return getSystemEncryption().decrypt(trimmed).trim() || null;
  } catch {
    return null;
  }
}

function parseStoredContactKeysPayload(raw?: string | null): StoredContactApiKeysPayload {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const rec = parsed as Record<string, unknown>;
    return {
      hunterApiKeyEnc: typeof rec.hunterApiKeyEnc === "string" ? rec.hunterApiKeyEnc : null,
      apolloApiKeyEnc: typeof rec.apolloApiKeyEnc === "string" ? rec.apolloApiKeyEnc : null,
      updatedAt: typeof rec.updatedAt === "string" ? rec.updatedAt : undefined,
    };
  } catch {
    return {};
  }
}

async function readStoredContactApiKeys(): Promise<{
  hunterApiKey: string | null;
  apolloApiKey: string | null;
  rawPayload: StoredContactApiKeysPayload;
}> {
  try {
    const row = await prisma.systemConfig.findUnique({
      where: { id: CONTACT_KEYS_CONFIG_ID },
      select: { googleRefreshToken: true },
    });
    const rawPayload = parseStoredContactKeysPayload(row?.googleRefreshToken);
    return {
      hunterApiKey: decryptPlanSecret(rawPayload.hunterApiKeyEnc),
      apolloApiKey: decryptPlanSecret(rawPayload.apolloApiKeyEnc),
      rawPayload,
    };
  } catch {
    return { hunterApiKey: null, apolloApiKey: null, rawPayload: {} };
  }
}

function validateOptionalApiKeyInput(label: string, raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length > MAX_API_KEY_LENGTH) {
    throw new Error(`${label} is too long (max ${MAX_API_KEY_LENGTH} characters).`);
  }
  if (/[\r\n\s]/.test(trimmed)) {
    throw new Error(`${label} must not contain whitespace or line breaks.`);
  }
  return trimmed;
}

function currentYearMonth(): string {
  const now = new Date();
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, "0");
  return `${y}-${m}`;
}

function resolveEnvBudget(): number {
  const raw = process.env.EXPORT_SEARCH_MONTHLY_BUDGET?.trim();
  if (!raw) return 1000;
  const parsed = parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 10) return 1000;
  return Math.min(50000, parsed);
}

function resolveActiveSearchProvider(): SearchProviderType {
  const envSerp = process.env.SERPAPI_API_KEY?.trim() || null;
  const envSearchApi = process.env.SEARCHAPI_API_KEY?.trim() || null;
  const explicitProvider = process.env.EXPORT_SEARCH_PROVIDER?.trim().toLowerCase();

  if (explicitProvider === "searchapi") return "searchapi";
  if (explicitProvider === "serpapi") return "serpapi";
  if (envSerp) return "serpapi";
  if (envSearchApi) return "searchapi";
  return "serpapi";
}

/**
 * Resolves all Export Plan (/plan) API keys strictly from server environment variables (.env).
 * Monthly usage is unified with the append-only `ExportApiUsageLog` ledger (falling back to the
 * legacy `ExportPlanApiConfig` monthly counter via `Math.max` during mid-month transition).
 */
export async function getResolvedExportApiSecrets(): Promise<ResolvedExportApiSecrets> {
  const envSerp = process.env.SERPAPI_API_KEY?.trim() || null;
  const envSearchApi = process.env.SEARCHAPI_API_KEY?.trim() || null;
  const searchProvider = resolveActiveSearchProvider();

  const searchApiKey = searchProvider === "serpapi" ? envSerp : envSearchApi;
  const searchApiSource: "env" | "none" = searchApiKey ? "env" : "none";

  const rawBlProvider = process.env.BL_PROVIDER?.trim().toLowerCase();
  const blProvider: BlProviderType =
    rawBlProvider === "tradeimex"
      ? "tradeimex"
      : rawBlProvider === "custom"
        ? "custom"
        : "billofladingdata";
  const blApiKey = process.env.BL_API_KEY?.trim() || null;
  const blBaseUrl = process.env.BL_BASE_URL?.trim() || null;
  const blSource: "env" | "none" = blApiKey ? "env" : "none";

  const ukChApiKey = process.env.UK_COMPANIES_HOUSE_API_KEY?.trim() || null;
  const ukChSource: "env" | "none" = ukChApiKey ? "env" : "none";

  const googlePlacesKey = process.env.GOOGLE_MAPS_API_KEY?.trim() || null;
  const googlePlacesSource: "env" | "none" = googlePlacesKey ? "env" : "none";

  const apifyApiToken = process.env.APIFY_API_TOKEN?.trim() || null;
  const apifySource: "env" | "none" = apifyApiToken ? "env" : "none";

  const envHunterKey = process.env.HUNTER_API_KEY?.trim() || null;
  const envApolloKey = process.env.APOLLO_API_KEY?.trim() || null;

  const ym = currentYearMonth();
  const [ledgerUsage, usageRow, storedContactKeys] = await Promise.all([
    getMonthlyUsageFromLedger(prisma, {
      providers: [...SEARCH_LEDGER_PROVIDERS],
      yearMonth: ym,
    }),
    prisma.exportPlanApiConfig.findUnique({
      where: { id: "global" },
      select: { searchApiUsedMonth: true, searchApiUsedCount: true },
    }),
    readStoredContactApiKeys(),
  ]);

  const hunterApiKey = storedContactKeys.hunterApiKey || envHunterKey;
  const hunterSource: SecretKeySource = storedContactKeys.hunterApiKey
    ? "db"
    : envHunterKey
      ? "env"
      : "none";

  const apolloApiKey = storedContactKeys.apolloApiKey || envApolloKey;
  const apolloSource: SecretKeySource = storedContactKeys.apolloApiKey
    ? "db"
    : envApolloKey
      ? "env"
      : "none";

  const ledgerCount = Math.round(ledgerUsage.creditsCharged);
  const legacyCount =
    usageRow?.searchApiUsedMonth === ym ? (usageRow.searchApiUsedCount || 0) : 0;
  const usedCount = Math.max(ledgerCount, legacyCount);

  return {
    searchProvider,
    searchApiKey,
    searchApiSource,
    blProvider,
    blApiKey,
    blBaseUrl,
    blSource,
    ukChApiKey,
    ukChSource,
    googlePlacesKey,
    googlePlacesSource,
    apifyApiToken,
    apifySource,
    hunterApiKey,
    hunterSource,
    apolloApiKey,
    apolloSource,
    geminiApiKey: process.env.GOOGLE_GEMINI_API_KEY?.trim() || null,
    searchApiMonthlyBudget: resolveEnvBudget(),
    searchApiUsedMonth: ym,
    searchApiUsedCount: usedCount,
  };
}

export async function getMaskedExportApiConfig(): Promise<MaskedExportApiConfig> {
  const s = await getResolvedExportApiSecrets();
  const hasEnvHunter = Boolean(process.env.HUNTER_API_KEY?.trim());
  const hasEnvApollo = Boolean(process.env.APOLLO_API_KEY?.trim());
  const hasHunterKey = Boolean(s.hunterApiKey);
  const hasApolloKey = Boolean(s.apolloApiKey);

  return {
    hasHunterKey,
    hasApolloKey,
    searchApi: {
      provider: s.searchProvider,
      configured: Boolean(s.searchApiKey),
      source: s.searchApiSource,
      masked: maskSecretKey(s.searchApiKey),
      monthlyBudget: s.searchApiMonthlyBudget,
      usedThisMonth: s.searchApiUsedCount,
    },
    blApi: {
      configured: Boolean(s.blApiKey),
      source: s.blSource,
      provider: s.blProvider,
      baseUrl: s.blBaseUrl,
      masked: maskSecretKey(s.blApiKey),
    },
    ukCompaniesHouse: {
      configured: Boolean(s.ukChApiKey),
      source: s.ukChSource,
      masked: maskSecretKey(s.ukChApiKey),
    },
    googlePlaces: {
      configured: Boolean(s.googlePlacesKey),
      source: s.googlePlacesSource,
      masked: maskSecretKey(s.googlePlacesKey),
    },
    apify: {
      configured: Boolean(s.apifyApiToken),
      source: s.apifySource,
      masked: maskSecretKey(s.apifyApiToken),
    },
    hunter: {
      configured: hasHunterKey,
      source: s.hunterSource,
      masked: maskSecretKey(s.hunterApiKey),
      hasDbOverride: s.hunterSource === "db",
      hasEnvFallback: hasEnvHunter,
    },
    apollo: {
      configured: hasApolloKey,
      source: s.apolloSource,
      masked: maskSecretKey(s.apolloApiKey),
      hasDbOverride: s.apolloSource === "db",
      hasEnvFallback: hasEnvApollo,
    },
    builtInFree: {
      mocThailand: true,
      unComtrade: true,
      singaporeHsa: true,
      malaysiaNpra: true,
      franceInsee: true,
      norwayBrreg: true,
      finlandPrh: true,
      geminiAi: Boolean(s.geminiApiKey),
    },
  };
}

/**
 * Encrypts and persists optional Hunter.io & Apollo.io API keys into `SystemConfig` JSON settings.
 * Never returns raw keys; always returns `MaskedExportApiConfig`.
 */
export async function saveExportContactApiKeys(
  input: SaveExportContactApiKeysInput
): Promise<MaskedExportApiConfig> {
  const existing = await readStoredContactApiKeys();
  const nextPayload: StoredContactApiKeysPayload = {
    hunterApiKeyEnc: existing.rawPayload.hunterApiKeyEnc ?? null,
    apolloApiKeyEnc: existing.rawPayload.apolloApiKeyEnc ?? null,
    updatedAt: new Date().toISOString(),
  };

  if (input.clearHunterKey === true || input.hunterApiKey === null || input.hunterApiKey === "") {
    nextPayload.hunterApiKeyEnc = null;
  } else if (typeof input.hunterApiKey === "string") {
    const clean = validateOptionalApiKeyInput("Hunter.io API key", input.hunterApiKey);
    nextPayload.hunterApiKeyEnc = encryptPlanSecret(clean);
  }

  if (input.clearApolloKey === true || input.apolloApiKey === null || input.apolloApiKey === "") {
    nextPayload.apolloApiKeyEnc = null;
  } else if (typeof input.apolloApiKey === "string") {
    const clean = validateOptionalApiKeyInput("Apollo.io API key", input.apolloApiKey);
    nextPayload.apolloApiKeyEnc = encryptPlanSecret(clean);
  }

  await prisma.systemConfig.upsert({
    where: { id: CONTACT_KEYS_CONFIG_ID },
    update: { googleRefreshToken: JSON.stringify(nextPayload) },
    create: {
      id: CONTACT_KEYS_CONFIG_ID,
      googleRefreshToken: JSON.stringify(nextPayload),
    },
  });

  return getMaskedExportApiConfig();
}

/**
 * Aggregates live monthly API usage from the append-only `ExportApiUsageLog` ledger
 * grouped by provider, strictly converting Prisma Decimals via `Number(...)`.
 */
export async function getExportMonthlyUsageBreakdown(
  yearMonth?: string
): Promise<ExportMonthlyUsageSummaryDto> {
  const { yearMonth: normalizedYm, start, end } = getUtcMonthRange(yearMonth);
  const [grouped, secrets] = await Promise.all([
    prisma.exportApiUsageLog.groupBy({
      by: ["provider"],
      where: {
        createdAt: { gte: start, lt: end },
      },
      _count: { _all: true },
      _sum: {
        creditsCharged: true,
        estimatedCostUsd: true,
      },
    }),
    getResolvedExportApiSecrets(),
  ]);

  const byProvider: MonthlyProviderUsageDto[] = grouped
    .map((row) => ({
      provider: row.provider,
      totalCalls: Number(row._count._all ?? 0),
      creditsCharged: Number(row._sum.creditsCharged ?? 0),
      estimatedCostUsd: Number(row._sum.estimatedCostUsd ?? 0),
    }))
    .sort((a, b) => b.totalCalls - a.totalCalls || a.provider.localeCompare(b.provider));

  let totalCalls = 0;
  let totalCreditsCharged = 0;
  let totalEstimatedCostUsd = 0;
  let hunterCallsThisMonth = 0;
  let apolloCreditsThisMonth = 0;

  for (const row of byProvider) {
    totalCalls += row.totalCalls;
    totalCreditsCharged += row.creditsCharged;
    totalEstimatedCostUsd += row.estimatedCostUsd;
    if (row.provider === "HUNTER") {
      hunterCallsThisMonth += Math.max(row.totalCalls, Math.round(row.creditsCharged));
    }
    if (row.provider === "APOLLO") {
      apolloCreditsThisMonth += Math.round(row.creditsCharged);
    }
  }

  return {
    yearMonth: normalizedYm,
    totalCalls,
    totalCreditsCharged: Math.round(totalCreditsCharged * 10000) / 10000,
    totalEstimatedCostUsd: Math.round(totalEstimatedCostUsd * 10000) / 10000,
    searchApiUsedCount: secrets.searchApiUsedCount,
    searchApiMonthlyBudget: secrets.searchApiMonthlyBudget,
    hunterCallsThisMonth,
    hunterMonthlyFreeQuota: 50,
    apolloCreditsThisMonth,
    byProvider,
  };
}

export async function getMonthlySearchApiUsage(
  yearMonth?: string
): Promise<MonthlyLedgerUsageSummary> {
  return getMonthlyUsageFromLedger(prisma, {
    providers: [...SEARCH_LEDGER_PROVIDERS],
    yearMonth: yearMonth ?? currentYearMonth(),
  });
}

/**
 * Records Search API monthly usage with atomic SQL increment on `ExportPlanApiConfig`
 * (eliminating the non-atomic findUnique -> upsert race) and appends an authoritative
 * audit row into `ExportApiUsageLog`.
 */
export async function incrementSearchApiUsage(
  calls: number,
  meta?: SearchApiUsageMeta
): Promise<void> {
  if (!Number.isFinite(calls) || calls <= 0) return;
  const ym = currentYearMonth();
  const intCalls = Math.max(1, Math.ceil(calls));
  const providerKey = (meta?.provider ?? resolveActiveSearchProvider()).toUpperCase();

  const tasks: Promise<unknown>[] = [
    prisma.$executeRaw(Prisma.sql`
      INSERT INTO "ExportPlanApiConfig" ("id", "searchApiUsedMonth", "searchApiUsedCount", "updatedAt")
      VALUES ('global', ${ym}, ${intCalls}, NOW())
      ON CONFLICT ("id")
      DO UPDATE SET
        "searchApiUsedCount" = CASE
          WHEN "ExportPlanApiConfig"."searchApiUsedMonth" = ${ym}
            THEN "ExportPlanApiConfig"."searchApiUsedCount" + ${intCalls}
          ELSE ${intCalls}
        END,
        "searchApiUsedMonth" = ${ym},
        "updatedAt" = NOW()
    `),
  ];

  if (!meta?.skipUsageLog) {
    tasks.push(
      prisma.exportApiUsageLog.create({
        data: {
          provider: providerKey,
          endpointKey: meta?.endpointKey ?? "search_api_call",
          requestHash: meta?.requestHash ?? `direct:${randomUUID()}`,
          actorUserId: meta?.actorUserId ?? null,
          status: meta?.status ?? "SUCCESS",
          httpStatus: meta?.httpStatus ?? null,
          recordsReturned: meta?.recordsReturned ?? 0,
          creditsCharged: calls,
          estimatedCostUsd: meta?.estimatedCostUsd ?? 0,
          latencyMs: meta?.latencyMs ?? null,
          errorCode: meta?.errorCode ?? null,
        },
      })
    );
  }

  await Promise.all(tasks);
}
