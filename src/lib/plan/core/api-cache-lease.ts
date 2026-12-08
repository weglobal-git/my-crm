import { createHash, randomUUID } from "node:crypto";
import { Prisma, type PrismaClient } from "@prisma/client";

// Pure Node + Next.js compatible module (zero Next.js server-only guard).
// Accepts a PrismaClient instance so both Next.js server routes and standalone
// Node/tsx CLI scripts (`scripts/export-agent-job.ts`) share the exact same
// atomic cache-lease, mutex, and append-only spend-ledger semantics.

export type ApiCacheTerminalStatus =
  | "SUCCESS"
  | "EMPTY"
  | "TRANSIENT_ERROR"
  | "PERMANENT_ERROR";

export type ApiCacheStatus = "IN_FLIGHT" | ApiCacheTerminalStatus;

export const MAX_RESPONSE_SUMMARY_BYTES = 4096;

const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export const API_CACHE_TTL_MS = {
  SUCCESS: 90 * DAY_MS,
  SUCCESS_MAX: 180 * DAY_MS,
  EMPTY: 30 * DAY_MS,
  PERMANENT_ERROR: 30 * DAY_MS,
  TRANSIENT_ERROR_MIN: 15 * MINUTE_MS,
  TRANSIENT_ERROR_MAX: 60 * MINUTE_MS,
  REJECTED: 180 * DAY_MS,
  DEFAULT_LEASE_MS: 15 * MINUTE_MS,
} as const;

export const DEFAULT_JOB_MUTEX_PROVIDER = "ANTIGRAVITY_LOCAL_AGENT";
export const JOB_MUTEX_ENDPOINT_KEY = "job_mutex";

// ============================================================================
// 1. Canonicalization, Hashing & Payload Bounding
// ============================================================================

function canonicalizeValue(value: unknown): unknown {
  if (value === null || value === undefined) return null;
  if (typeof value === "boolean" || typeof value === "string") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "bigint") return value.toString();
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString();
  }
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeValue(item));
  }
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) {
      const v = record[key];
      if (v === undefined) continue;
      sorted[key] = canonicalizeValue(v);
    }
    return sorted;
  }
  return String(value);
}

/**
 * Produces a deterministic sorted-key JSON representation of arbitrary request params.
 * Undefined object properties are omitted so `{ a: 1, b: undefined }` hashes identically to `{ a: 1 }`.
 */
export function canonicalizeRequestParams(params: unknown): string {
  return JSON.stringify(canonicalizeValue(params));
}

/**
 * Computes a deterministic SHA-256 hex digest over the canonicalized request params.
 */
export function computeRequestHash(params: unknown): string {
  return createHash("sha256").update(canonicalizeRequestParams(params)).digest("hex");
}

/**
 * Computes the deterministic SHA-256 key for a Local Cron job_mutex (`sha256(jobName)`).
 */
export function computeJobMutexHash(jobName: string): string {
  const normalized = jobName.trim();
  if (!normalized) {
    throw new Error("jobName must be a non-empty string");
  }
  return createHash("sha256").update(normalized).digest("hex");
}

function sliceUtf8ToBytes(input: string, maxBytes: number): string {
  if (maxBytes <= 0) return "";
  const buf = Buffer.from(input, "utf8");
  if (buf.length <= maxBytes) return input;
  // Walk back from UTF-8 continuation bytes (10xxxxxx) so we never split a multi-byte char
  let end = maxBytes;
  while (end > 0 && (buf[end] & 0xc0) === 0x80) {
    end -= 1;
  }
  return buf.subarray(0, end).toString("utf8");
}

/**
 * Ensures any JSON summary persisted to `ExportApiCacheEntry.responseSummaryJson`
 * strictly fits within `maxBytes` (default 4KB) and contains only JSON-safe values.
 */
export function capResponseSummaryJson(
  summary: unknown,
  maxBytes: number = MAX_RESPONSE_SUMMARY_BYTES
): Prisma.InputJsonValue | null {
  if (summary === undefined || summary === null) return null;
  const canonical = canonicalizeValue(summary);
  const serialized = JSON.stringify(canonical);
  const originalBytes = Buffer.byteLength(serialized, "utf8");
  if (originalBytes <= maxBytes) {
    return JSON.parse(serialized) as Prisma.InputJsonValue;
  }

  // Reserve overhead for wrapper JSON envelope + escaped preview string
  const envelopeOverhead = Buffer.byteLength(
    JSON.stringify({ _truncated: true, originalBytes, preview: "" }),
    "utf8"
  );
  // Conservative budget because JSON.stringify escapes quotes/backslashes/newlines inside preview
  let previewBudget = Math.max(0, maxBytes - envelopeOverhead - 32);
  let preview = sliceUtf8ToBytes(serialized, previewBudget);
  let wrapped = { _truncated: true, originalBytes, preview };
  let wrappedBytes = Buffer.byteLength(JSON.stringify(wrapped), "utf8");

  while (wrappedBytes > maxBytes && preview.length > 0) {
    const excess = wrappedBytes - maxBytes;
    previewBudget = Math.max(0, Buffer.byteLength(preview, "utf8") - Math.max(excess, 16));
    preview = sliceUtf8ToBytes(serialized, previewBudget);
    wrapped = { _truncated: true, originalBytes, preview };
    wrappedBytes = Buffer.byteLength(JSON.stringify(wrapped), "utf8");
  }

  if (wrappedBytes > maxBytes) {
    return { _truncated: true, originalBytes } as Prisma.InputJsonValue;
  }
  return wrapped as Prisma.InputJsonValue;
}

/**
 * Exponential backoff for TRANSIENT_ERROR: 15m -> 30m -> 60m cap.
 */
export function computeTransientBackoffMs(consecutiveErrors: number): number {
  const attempt = Math.max(1, Math.floor(consecutiveErrors));
  const multiplier = Math.pow(2, Math.min(attempt - 1, 2));
  const raw = API_CACHE_TTL_MS.TRANSIENT_ERROR_MIN * multiplier;
  return Math.min(API_CACHE_TTL_MS.TRANSIENT_ERROR_MAX, raw);
}

/**
 * Resolves a strict positive TTL in milliseconds for any terminal status.
 */
export function resolveTerminalTtlMs(
  status: ApiCacheTerminalStatus,
  consecutiveErrors: number,
  overrides?: {
    successTtlMs?: number;
    emptyTtlMs?: number;
    permanentErrorTtlMs?: number;
    transientErrorTtlMs?: number;
    ttlMs?: number;
  }
): number {
  if (overrides?.ttlMs !== undefined && Number.isFinite(overrides.ttlMs) && overrides.ttlMs > 0) {
    return Math.floor(overrides.ttlMs);
  }
  switch (status) {
    case "SUCCESS":
      return overrides?.successTtlMs && overrides.successTtlMs > 0
        ? Math.floor(overrides.successTtlMs)
        : API_CACHE_TTL_MS.SUCCESS;
    case "EMPTY":
      return overrides?.emptyTtlMs && overrides.emptyTtlMs > 0
        ? Math.floor(overrides.emptyTtlMs)
        : API_CACHE_TTL_MS.EMPTY;
    case "PERMANENT_ERROR":
      return overrides?.permanentErrorTtlMs && overrides.permanentErrorTtlMs > 0
        ? Math.floor(overrides.permanentErrorTtlMs)
        : API_CACHE_TTL_MS.PERMANENT_ERROR;
    case "TRANSIENT_ERROR":
      return overrides?.transientErrorTtlMs && overrides.transientErrorTtlMs > 0
        ? Math.floor(overrides.transientErrorTtlMs)
        : computeTransientBackoffMs(consecutiveErrors);
  }
}

function generateCacheRowId(): string {
  return `ace_${randomUUID().replace(/-/g, "")}`;
}

function clampLeaseMs(leaseMinutes?: number): number {
  const mins =
    leaseMinutes !== undefined && Number.isFinite(leaseMinutes) && leaseMinutes > 0
      ? leaseMinutes
      : 15;
  return Math.max(1000, Math.floor(mins * MINUTE_MS));
}

// ============================================================================
// 2. Internal Atomic SQL Lease Primitive
// ============================================================================

interface AtomicLeaseRow {
  id: string;
  status: string;
  lockToken: string | null;
  lockExpiresAt: Date | null;
  expiresAt: Date;
  recordsReturned: number;
  consecutiveErrors: number;
  responseSummaryJson: Prisma.JsonValue | null;
  fetchedAt: Date | null;
  priorStatus: string | null;
}

async function tryAcquireAtomicLease(
  prisma: PrismaClient,
  args: {
    provider: string;
    endpointKey: string;
    requestHash: string;
    canonicalParamsJson: string | null;
    leaseMs: number;
  }
): Promise<AtomicLeaseRow | null> {
  const newId = generateCacheRowId();
  const lockToken = randomUUID();

  // Single atomic statement:
  // - `prior` captures pre-update status in the same snapshot so we know whether
  //   a refresh had a prior SUCCESS payload (for Refresh-Failure Preservation).
  // - `ON CONFLICT DO UPDATE ... WHERE` guarantees we NEVER overwrite a fresh
  //   non-IN_FLIGHT cache entry OR an active IN_FLIGHT lease held by another worker.
  const rows = await prisma.$queryRaw<AtomicLeaseRow[]>(Prisma.sql`
    WITH prior AS (
      SELECT "id", "status"
      FROM "ExportApiCacheEntry"
      WHERE "provider" = ${args.provider}
        AND "endpointKey" = ${args.endpointKey}
        AND "requestHash" = ${args.requestHash}
    ),
    upserted AS (
      INSERT INTO "ExportApiCacheEntry" (
        "id",
        "provider",
        "endpointKey",
        "requestHash",
        "canonicalParamsJson",
        "status",
        "lockToken",
        "lockExpiresAt",
        "expiresAt",
        "updatedAt"
      )
      VALUES (
        ${newId},
        ${args.provider},
        ${args.endpointKey},
        ${args.requestHash},
        ${args.canonicalParamsJson}::jsonb,
        'IN_FLIGHT',
        ${lockToken},
        NOW() + (${args.leaseMs}::double precision * INTERVAL '1 millisecond'),
        NOW() + (${args.leaseMs}::double precision * INTERVAL '1 millisecond'),
        NOW()
      )
      ON CONFLICT ("provider", "endpointKey", "requestHash")
      DO UPDATE SET
        "canonicalParamsJson" = COALESCE(EXCLUDED."canonicalParamsJson", "ExportApiCacheEntry"."canonicalParamsJson"),
        "status" = 'IN_FLIGHT',
        "lockToken" = EXCLUDED."lockToken",
        "lockExpiresAt" = EXCLUDED."lockExpiresAt",
        "expiresAt" = EXCLUDED."expiresAt",
        "updatedAt" = NOW()
      WHERE
        ("ExportApiCacheEntry"."status" != 'IN_FLIGHT' AND "ExportApiCacheEntry"."expiresAt" <= NOW())
        OR ("ExportApiCacheEntry"."status" = 'IN_FLIGHT' AND COALESCE("ExportApiCacheEntry"."lockExpiresAt", TIMESTAMP '1970-01-01') <= NOW())
      RETURNING
        "id",
        "status",
        "lockToken",
        "lockExpiresAt",
        "expiresAt",
        "recordsReturned",
        "consecutiveErrors",
        "responseSummaryJson",
        "fetchedAt"
    )
    SELECT
      u."id",
      u."status",
      u."lockToken",
      u."lockExpiresAt",
      u."expiresAt",
      u."recordsReturned",
      u."consecutiveErrors",
      u."responseSummaryJson",
      u."fetchedAt",
      p."status" AS "priorStatus"
    FROM upserted u
    LEFT JOIN prior p ON p."id" = u."id"
  `);

  return rows[0] ?? null;
}

function detectPriorSuccess(row: {
  priorStatus?: string | null;
  fetchedAt: Date | null;
  responseSummaryJson: Prisma.JsonValue | null;
}): boolean {
  if (row.priorStatus === "SUCCESS") return true;
  if (
    row.priorStatus === "EMPTY" ||
    row.priorStatus === "TRANSIENT_ERROR" ||
    row.priorStatus === "PERMANENT_ERROR"
  ) {
    return false;
  }
  // Only SUCCESS stamps a non-null `fetchedAt` (EMPTY explicitly clears `fetchedAt = NULL`),
  // so reclaiming a crashed IN_FLIGHT refresh of a prior SUCCESS row safely detects it
  // without ever promoting a prior EMPTY row to SUCCESS on TRANSIENT_ERROR.
  return row.fetchedAt !== null && row.responseSummaryJson !== null;
}

async function finalizeCacheEntryAndLog(
  prisma: PrismaClient,
  args: {
    cacheEntryId: string;
    provider: string;
    endpointKey: string;
    requestHash: string;
    lockToken: string;
    status: ApiCacheTerminalStatus;
    hasPriorSuccess: boolean;
    priorConsecutiveErrors: number;
    ttlMs: number;
    explicitExpiresAt?: Date;
    recordsReturned?: number;
    summary?: unknown;
    httpStatus?: number | null;
    creditsCharged?: number;
    estimatedCostUsd?: number;
    latencyMs?: number | null;
    errorCode?: string | null;
    actorUserId?: string | null;
  }
): Promise<{
  usageLogId: string;
  updated: boolean;
  lockLost: boolean;
  preservedPriorSuccess: boolean;
  effectiveCacheStatus: ApiCacheTerminalStatus;
  fetchedAt: Date | null;
  expiresAt: Date | null;
}> {
  const safeRecords =
    args.recordsReturned !== undefined && Number.isFinite(args.recordsReturned)
      ? Math.max(0, Math.floor(args.recordsReturned))
      : 0;
  const safeCredits =
    args.creditsCharged !== undefined && Number.isFinite(args.creditsCharged)
      ? Math.max(0, args.creditsCharged)
      : 0;
  const safeCost =
    args.estimatedCostUsd !== undefined && Number.isFinite(args.estimatedCostUsd)
      ? Math.max(0, args.estimatedCostUsd)
      : 0;
  const safeLatency =
    args.latencyMs !== undefined && args.latencyMs !== null && Number.isFinite(args.latencyMs)
      ? Math.max(0, Math.round(args.latencyMs))
      : null;

  // 1. Strictly APPEND-ONLY financial & audit record (NEVER updated or deleted).
  const usageLog = await prisma.exportApiUsageLog.create({
    data: {
      cacheEntryId: args.cacheEntryId,
      provider: args.provider,
      endpointKey: args.endpointKey,
      requestHash: args.requestHash,
      actorUserId: args.actorUserId ?? null,
      status: args.status,
      httpStatus: args.httpStatus ?? null,
      recordsReturned: safeRecords,
      creditsCharged: safeCredits,
      estimatedCostUsd: safeCost,
      latencyMs: safeLatency,
      errorCode: args.errorCode ?? null,
    },
    select: { id: true },
  });

  // 2. Conditional update on ExportApiCacheEntry verifying lockToken still matches.
  const preservePrior = args.status === "TRANSIENT_ERROR" && args.hasPriorSuccess;
  const nextConsecutiveErrors =
    args.status === "TRANSIENT_ERROR" || args.status === "PERMANENT_ERROR"
      ? args.priorConsecutiveErrors + 1
      : 0;

  const expiresExpr = args.explicitExpiresAt
    ? Prisma.sql`${args.explicitExpiresAt}`
    : Prisma.sql`NOW() + (${args.ttlMs}::double precision * INTERVAL '1 millisecond')`;

  let updatedRows: Array<{ fetchedAt: Date | null; expiresAt: Date }> = [];

  if (preservePrior) {
    // Refresh-Failure Preservation:
    // Keep prior SUCCESS status, responseSummaryJson, fetchedAt, and recordsReturned intact!
    // Only bump consecutiveErrors, record lastUsageLogId, release lock, and set backoff expiresAt.
    updatedRows = await prisma.$queryRaw<Array<{ fetchedAt: Date | null; expiresAt: Date }>>(Prisma.sql`
      UPDATE "ExportApiCacheEntry"
      SET
        "status" = 'SUCCESS',
        "lockToken" = NULL,
        "lockExpiresAt" = NULL,
        "consecutiveErrors" = ${nextConsecutiveErrors},
        "lastUsageLogId" = ${usageLog.id},
        "expiresAt" = ${expiresExpr},
        "updatedAt" = NOW()
      WHERE "id" = ${args.cacheEntryId}
        AND "lockToken" = ${args.lockToken}
      RETURNING "fetchedAt", "expiresAt"
    `);
  } else if (args.status === "SUCCESS") {
    const cappedSummary = capResponseSummaryJson(args.summary);
    const summaryJsonStr = cappedSummary === null ? null : JSON.stringify(cappedSummary);
    updatedRows = await prisma.$queryRaw<Array<{ fetchedAt: Date | null; expiresAt: Date }>>(Prisma.sql`
      UPDATE "ExportApiCacheEntry"
      SET
        "status" = 'SUCCESS',
        "lockToken" = NULL,
        "lockExpiresAt" = NULL,
        "httpStatus" = ${args.httpStatus ?? null},
        "recordsReturned" = ${safeRecords},
        "consecutiveErrors" = ${nextConsecutiveErrors},
        "responseSummaryJson" = ${summaryJsonStr}::jsonb,
        "lastUsageLogId" = ${usageLog.id},
        "fetchedAt" = NOW(),
        "expiresAt" = ${expiresExpr},
        "updatedAt" = NOW()
      WHERE "id" = ${args.cacheEntryId}
        AND "lockToken" = ${args.lockToken}
      RETURNING "fetchedAt", "expiresAt"
    `);
  } else if (args.status === "EMPTY") {
    // Explicitly clear fetchedAt = NULL and recordsReturned = 0 so EMPTY rows are never
    // mistaken for prior SUCCESS rows if a later refresh hits TRANSIENT_ERROR.
    const cappedSummary = capResponseSummaryJson(args.summary);
    const summaryJsonStr = cappedSummary === null ? null : JSON.stringify(cappedSummary);
    updatedRows = await prisma.$queryRaw<Array<{ fetchedAt: Date | null; expiresAt: Date }>>(Prisma.sql`
      UPDATE "ExportApiCacheEntry"
      SET
        "status" = 'EMPTY',
        "lockToken" = NULL,
        "lockExpiresAt" = NULL,
        "httpStatus" = ${args.httpStatus ?? null},
        "recordsReturned" = 0,
        "consecutiveErrors" = ${nextConsecutiveErrors},
        "responseSummaryJson" = ${summaryJsonStr}::jsonb,
        "lastUsageLogId" = ${usageLog.id},
        "fetchedAt" = NULL,
        "expiresAt" = ${expiresExpr},
        "updatedAt" = NOW()
      WHERE "id" = ${args.cacheEntryId}
        AND "lockToken" = ${args.lockToken}
      RETURNING "fetchedAt", "expiresAt"
    `);
  } else {
    // TRANSIENT_ERROR (no prior SUCCESS) or PERMANENT_ERROR
    updatedRows = await prisma.$queryRaw<Array<{ fetchedAt: Date | null; expiresAt: Date }>>(Prisma.sql`
      UPDATE "ExportApiCacheEntry"
      SET
        "status" = ${args.status},
        "lockToken" = NULL,
        "lockExpiresAt" = NULL,
        "httpStatus" = ${args.httpStatus ?? null},
        "recordsReturned" = ${safeRecords},
        "consecutiveErrors" = ${nextConsecutiveErrors},
        "lastUsageLogId" = ${usageLog.id},
        "expiresAt" = ${expiresExpr},
        "updatedAt" = NOW()
      WHERE "id" = ${args.cacheEntryId}
        AND "lockToken" = ${args.lockToken}
      RETURNING "fetchedAt", "expiresAt"
    `);
  }

  const updatedRow = updatedRows[0] ?? null;

  return {
    usageLogId: usageLog.id,
    updated: updatedRow !== null,
    lockLost: updatedRow === null,
    preservedPriorSuccess: preservePrior,
    effectiveCacheStatus: preservePrior ? "SUCCESS" : args.status,
    fetchedAt: updatedRow?.fetchedAt ?? null,
    expiresAt: updatedRow?.expiresAt ?? null,
  };
}

// ============================================================================
// 3. High-Level API Fetch Cache Wrapper (`withApiFetchCache`)
// ============================================================================

export interface ApiFetchCacheOptions {
  provider: string;
  endpointKey: string;
  params: unknown;
  actorUserId?: string | null;
  leaseMinutes?: number;
  successTtlMs?: number;
  emptyTtlMs?: number;
  permanentErrorTtlMs?: number;
  transientErrorTtlMs?: number;
}

export interface ApiFetcherResult<T = unknown> {
  status: ApiCacheTerminalStatus;
  data?: T;
  /** Compact summary stored in `ExportApiCacheEntry.responseSummaryJson` (auto-capped <= 4KB). Defaults to `data` when `status === "SUCCESS"`. */
  responseSummary?: unknown;
  httpStatus?: number | null;
  recordsReturned?: number;
  creditsCharged?: number;
  estimatedCostUsd?: number;
  errorCode?: string | null;
  ttlMs?: number;
}

export interface ApiFetchCacheResult<T = unknown> {
  fromCache: boolean;
  skippedInFlight: boolean;
  status: ApiCacheStatus;
  requestHash: string;
  cacheEntryId: string | null;
  usageLogId: string | null;
  data?: T;
  responseSummary: Prisma.JsonValue | null;
  recordsReturned: number;
  fetchedAt: Date | null;
  expiresAt: Date | null;
  preservedPriorSuccess: boolean;
  lockLost: boolean;
  errorCode: string | null;
}

/**
 * Executes an external API call protected by PostgreSQL atomic IN_FLIGHT leasing,
 * non-destructive cache reuse ($0 on hit), Refresh-Failure Preservation on transient errors,
 * and strictly append-only spend logging into `ExportApiUsageLog`.
 */
export async function withApiFetchCache<T = unknown>(
  prisma: PrismaClient,
  options: ApiFetchCacheOptions,
  fetcher: () => Promise<ApiFetcherResult<T>>
): Promise<ApiFetchCacheResult<T>> {
  const provider = options.provider.trim();
  const endpointKey = options.endpointKey.trim();
  if (!provider || !endpointKey) {
    throw new Error("provider and endpointKey must be non-empty strings");
  }

  const canonicalParamsJson = canonicalizeRequestParams(options.params);
  const requestHash = computeRequestHash(options.params);
  const leaseMs = clampLeaseMs(options.leaseMinutes);

  // Attempt atomic lease acquisition (retry once if an existing entry expired between check & insert).
  let leased: AtomicLeaseRow | null = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    leased = await tryAcquireAtomicLease(prisma, {
      provider,
      endpointKey,
      requestHash,
      canonicalParamsJson,
      leaseMs,
    });
    if (leased) break;

    const existingRows = await prisma.$queryRaw<
      Array<{
        id: string;
        status: string;
        lockExpiresAt: Date | null;
        expiresAt: Date;
        recordsReturned: number;
        responseSummaryJson: Prisma.JsonValue | null;
        fetchedAt: Date | null;
        dbNow: Date;
      }>
    >(Prisma.sql`
      SELECT
        "id",
        "status",
        "lockExpiresAt",
        "expiresAt",
        "recordsReturned",
        "responseSummaryJson",
        "fetchedAt",
        NOW() AS "dbNow"
      FROM "ExportApiCacheEntry"
      WHERE "provider" = ${provider}
        AND "endpointKey" = ${endpointKey}
        AND "requestHash" = ${requestHash}
      LIMIT 1
    `);

    const existing = existingRows[0];
    if (!existing) {
      // Entry disappeared concurrently; retry once.
      continue;
    }

    const dbNowMs = existing.dbNow.getTime();
    if (existing.status === "IN_FLIGHT") {
      if (existing.lockExpiresAt && existing.lockExpiresAt.getTime() > dbNowMs) {
        return {
          fromCache: false,
          skippedInFlight: true,
          status: "IN_FLIGHT",
          requestHash,
          cacheEntryId: existing.id,
          usageLogId: null,
          data: undefined,
          responseSummary: existing.responseSummaryJson,
          recordsReturned: existing.recordsReturned,
          fetchedAt: existing.fetchedAt,
          expiresAt: existing.expiresAt,
          preservedPriorSuccess: false,
          lockLost: false,
          errorCode: null,
        };
      }
      // Lease just expired; retry atomic acquire once.
      continue;
    }

    if (existing.expiresAt.getTime() > dbNowMs) {
      return {
        fromCache: true,
        skippedInFlight: false,
        status: existing.status as ApiCacheStatus,
        requestHash,
        cacheEntryId: existing.id,
        usageLogId: null,
        data: (existing.responseSummaryJson as unknown as T) ?? undefined,
        responseSummary: existing.responseSummaryJson,
        recordsReturned: existing.recordsReturned,
        fetchedAt: existing.fetchedAt,
        expiresAt: existing.expiresAt,
        preservedPriorSuccess: false,
        lockLost: false,
        errorCode: null,
      };
    }
  }

  if (!leased || !leased.lockToken) {
    return {
      fromCache: false,
      skippedInFlight: true,
      status: "IN_FLIGHT",
      requestHash,
      cacheEntryId: null,
      usageLogId: null,
      data: undefined,
      responseSummary: null,
      recordsReturned: 0,
      fetchedAt: null,
      expiresAt: null,
      preservedPriorSuccess: false,
      lockLost: false,
      errorCode: null,
    };
  }

  const hasPriorSuccess = detectPriorSuccess(leased);
  const startedAt = Date.now();

  let fetchOutcome: ApiFetcherResult<T>;
  let thrownError: unknown = null;

  try {
    fetchOutcome = await fetcher();
  } catch (err) {
    thrownError = err;
    const errorCode =
      err instanceof Error && err.name ? err.name.slice(0, 64) : "FETCHER_EXCEPTION";
    fetchOutcome = {
      status: "TRANSIENT_ERROR",
      errorCode,
      recordsReturned: 0,
      creditsCharged: 0,
      estimatedCostUsd: 0,
    };
  }

  const latencyMs = Date.now() - startedAt;
  const nextErrorCount =
    fetchOutcome.status === "TRANSIENT_ERROR" || fetchOutcome.status === "PERMANENT_ERROR"
      ? leased.consecutiveErrors + 1
      : 0;

  const ttlMs = resolveTerminalTtlMs(fetchOutcome.status, nextErrorCount, {
    successTtlMs: options.successTtlMs,
    emptyTtlMs: options.emptyTtlMs,
    permanentErrorTtlMs: options.permanentErrorTtlMs,
    transientErrorTtlMs: options.transientErrorTtlMs,
    ttlMs: fetchOutcome.ttlMs,
  });

  const summaryToPersist =
    fetchOutcome.responseSummary !== undefined
      ? fetchOutcome.responseSummary
      : fetchOutcome.status === "SUCCESS"
        ? fetchOutcome.data
        : null;

  const finalized = await finalizeCacheEntryAndLog(prisma, {
    cacheEntryId: leased.id,
    provider,
    endpointKey,
    requestHash,
    lockToken: leased.lockToken,
    status: fetchOutcome.status,
    hasPriorSuccess,
    priorConsecutiveErrors: leased.consecutiveErrors,
    ttlMs,
    recordsReturned: fetchOutcome.recordsReturned,
    summary: summaryToPersist,
    httpStatus: fetchOutcome.httpStatus,
    creditsCharged: fetchOutcome.creditsCharged,
    estimatedCostUsd: fetchOutcome.estimatedCostUsd,
    latencyMs,
    errorCode: fetchOutcome.errorCode,
    actorUserId: options.actorUserId,
  });

  if (thrownError !== null) {
    throw thrownError;
  }

  const storedSummary = finalized.preservedPriorSuccess
    ? leased.responseSummaryJson
    : fetchOutcome.status === "SUCCESS" || fetchOutcome.status === "EMPTY"
      ? (capResponseSummaryJson(summaryToPersist) as Prisma.JsonValue | null)
      : leased.responseSummaryJson;

  return {
    fromCache: false,
    skippedInFlight: false,
    status: fetchOutcome.status,
    requestHash,
    cacheEntryId: leased.id,
    usageLogId: finalized.usageLogId,
    data:
      fetchOutcome.data !== undefined
        ? fetchOutcome.data
        : finalized.preservedPriorSuccess
          ? (leased.responseSummaryJson as unknown as T)
          : undefined,
    responseSummary: storedSummary,
    recordsReturned: finalized.preservedPriorSuccess
      ? leased.recordsReturned
      : (fetchOutcome.recordsReturned ?? 0),
    fetchedAt: finalized.preservedPriorSuccess
      ? leased.fetchedAt
      : (finalized.fetchedAt ?? leased.fetchedAt),
    expiresAt: finalized.expiresAt ?? new Date(Date.now() + ttlMs),
    preservedPriorSuccess: finalized.preservedPriorSuccess,
    lockLost: finalized.lockLost,
    errorCode: fetchOutcome.errorCode ?? null,
  };
}

// ============================================================================
// 4. Local Cron Mutex & Item Lease Helpers (Phase 2 `scripts/export-agent-job.ts`)
// ============================================================================

export interface JobMutexAcquireResult {
  acquired: boolean;
  cacheEntryId: string | null;
  lockToken: string | null;
  lockExpiresAt: Date | null;
  requestHash: string;
}

/**
 * Acquires a singleton job-level mutex in `ExportApiCacheEntry` (`endpointKey="job_mutex"`).
 * Sleep/crash safe: stuck leases expire automatically after `leaseMinutes` (default 15m).
 */
export async function acquireJobMutex(
  prisma: PrismaClient,
  jobName: string,
  leaseMinutes: number = 15,
  provider: string = DEFAULT_JOB_MUTEX_PROVIDER
): Promise<JobMutexAcquireResult> {
  const requestHash = computeJobMutexHash(jobName);
  const leaseMs = clampLeaseMs(leaseMinutes);
  const canonicalParamsJson = canonicalizeRequestParams({ jobName: jobName.trim() });

  const leased = await tryAcquireAtomicLease(prisma, {
    provider,
    endpointKey: JOB_MUTEX_ENDPOINT_KEY,
    requestHash,
    canonicalParamsJson,
    leaseMs,
  });

  if (leased && leased.lockToken) {
    return {
      acquired: true,
      cacheEntryId: leased.id,
      lockToken: leased.lockToken,
      lockExpiresAt: leased.lockExpiresAt,
      requestHash,
    };
  }

  const existing = await prisma.exportApiCacheEntry.findUnique({
    where: {
      provider_endpointKey_requestHash: {
        provider,
        endpointKey: JOB_MUTEX_ENDPOINT_KEY,
        requestHash,
      },
    },
    select: { id: true, lockExpiresAt: true },
  });

  return {
    acquired: false,
    cacheEntryId: existing?.id ?? null,
    lockToken: null,
    lockExpiresAt: existing?.lockExpiresAt ?? null,
    requestHash,
  };
}

/**
 * Releases a held job mutex by verifying `lockToken` and setting
 * `status='SUCCESS'`, `expiresAt=NOW()`, `lockToken=NULL`, `lockExpiresAt=NULL`
 * so the next scheduled run can acquire immediately.
 */
export async function releaseJobMutex(
  prisma: PrismaClient,
  jobName: string,
  lockToken: string,
  provider: string = DEFAULT_JOB_MUTEX_PROVIDER
): Promise<{ released: boolean }> {
  const requestHash = computeJobMutexHash(jobName);
  const affected = await prisma.$executeRaw(Prisma.sql`
    UPDATE "ExportApiCacheEntry"
    SET
      "status" = 'SUCCESS',
      "expiresAt" = NOW(),
      "lockToken" = NULL,
      "lockExpiresAt" = NULL,
      "updatedAt" = NOW()
    WHERE "provider" = ${provider}
      AND "endpointKey" = ${JOB_MUTEX_ENDPOINT_KEY}
      AND "requestHash" = ${requestHash}
      AND "lockToken" = ${lockToken}
  `);

  return { released: affected > 0 };
}

export interface AcquireItemLeaseInput {
  provider: string;
  endpointKey: string;
  canonicalParams: unknown;
  leaseMinutes?: number;
}

export interface AcquireItemLeaseResult {
  acquired: boolean;
  reason?: "IN_FLIGHT" | "CACHED_FRESH";
  cacheEntryId: string | null;
  lockToken: string | null;
  lockExpiresAt: Date | null;
  requestHash: string;
  existingStatus?: ApiCacheStatus;
  priorStatus?: ApiCacheStatus | null;
  hasPriorSuccess?: boolean;
  consecutiveErrors?: number;
}

/**
 * Atomically claims a per-item IN_FLIGHT lease in `ExportApiCacheEntry`.
 * Never steals an active IN_FLIGHT lease or overwrites a fresh cached result.
 */
export async function acquireItemLease(
  prisma: PrismaClient,
  input: AcquireItemLeaseInput
): Promise<AcquireItemLeaseResult> {
  const provider = input.provider.trim();
  const endpointKey = input.endpointKey.trim();
  if (!provider || !endpointKey) {
    throw new Error("provider and endpointKey must be non-empty strings");
  }

  const canonicalParamsJson = canonicalizeRequestParams(input.canonicalParams);
  const requestHash = computeRequestHash(input.canonicalParams);
  const leaseMs = clampLeaseMs(input.leaseMinutes);

  const leased = await tryAcquireAtomicLease(prisma, {
    provider,
    endpointKey,
    requestHash,
    canonicalParamsJson,
    leaseMs,
  });

  if (leased && leased.lockToken) {
    return {
      acquired: true,
      cacheEntryId: leased.id,
      lockToken: leased.lockToken,
      lockExpiresAt: leased.lockExpiresAt,
      requestHash,
      priorStatus: (leased.priorStatus as ApiCacheStatus | null) ?? null,
      hasPriorSuccess: detectPriorSuccess(leased),
      consecutiveErrors: leased.consecutiveErrors,
    };
  }

  const existing = await prisma.exportApiCacheEntry.findUnique({
    where: {
      provider_endpointKey_requestHash: { provider, endpointKey, requestHash },
    },
    select: {
      id: true,
      status: true,
      lockExpiresAt: true,
    },
  });

  const existingStatus = (existing?.status as ApiCacheStatus | undefined) ?? "IN_FLIGHT";
  return {
    acquired: false,
    reason: existingStatus === "IN_FLIGHT" ? "IN_FLIGHT" : "CACHED_FRESH",
    cacheEntryId: existing?.id ?? null,
    lockToken: null,
    lockExpiresAt: existing?.lockExpiresAt ?? null,
    requestHash,
    existingStatus,
  };
}

export interface CompleteItemLeaseInput {
  cacheEntryId: string;
  lockToken: string;
  status: ApiCacheTerminalStatus;
  /** Optional prior status returned by `acquireItemLease` for explicit Refresh-Failure Preservation. */
  priorStatus?: ApiCacheStatus | null;
  expiresAt?: Date;
  recordsReturned?: number;
  summary?: unknown;
  errorCode?: string | null;
  latencyMs?: number | null;
  httpStatus?: number | null;
  creditsCharged?: number;
  estimatedCostUsd?: number;
  actorUserId?: string | null;
}

export interface CompleteItemLeaseResult {
  updated: boolean;
  lockLost: boolean;
  usageLogId: string;
  preservedPriorSuccess: boolean;
  effectiveCacheStatus: ApiCacheTerminalStatus;
  fetchedAt: Date | null;
  expiresAt: Date | null;
}

/**
 * Transitions a leased `ExportApiCacheEntry` from `IN_FLIGHT` to a terminal status
 * (only when `lockToken` still matches), enforces the 4KB summary cap and
 * Refresh-Failure Preservation, and ALWAYS inserts an append-only row into `ExportApiUsageLog`.
 */
export async function completeItemLease(
  prisma: PrismaClient,
  input: CompleteItemLeaseInput
): Promise<CompleteItemLeaseResult> {
  const entry = await prisma.exportApiCacheEntry.findUnique({
    where: { id: input.cacheEntryId },
    select: {
      id: true,
      provider: true,
      endpointKey: true,
      requestHash: true,
      consecutiveErrors: true,
      fetchedAt: true,
      responseSummaryJson: true,
    },
  });

  if (!entry) {
    throw new Error(`ExportApiCacheEntry not found: ${input.cacheEntryId}`);
  }

  const hasPriorSuccess = detectPriorSuccess({
    priorStatus: input.priorStatus,
    fetchedAt: entry.fetchedAt,
    responseSummaryJson: entry.responseSummaryJson,
  });

  const nextErrorCount =
    input.status === "TRANSIENT_ERROR" || input.status === "PERMANENT_ERROR"
      ? entry.consecutiveErrors + 1
      : 0;
  const ttlMs = resolveTerminalTtlMs(input.status, nextErrorCount);

  return finalizeCacheEntryAndLog(prisma, {
    cacheEntryId: entry.id,
    provider: entry.provider,
    endpointKey: entry.endpointKey,
    requestHash: entry.requestHash,
    lockToken: input.lockToken,
    status: input.status,
    hasPriorSuccess,
    priorConsecutiveErrors: entry.consecutiveErrors,
    ttlMs,
    explicitExpiresAt: input.expiresAt,
    recordsReturned: input.recordsReturned,
    summary: input.summary,
    httpStatus: input.httpStatus,
    creditsCharged: input.creditsCharged,
    estimatedCostUsd: input.estimatedCostUsd,
    latencyMs: input.latencyMs,
    errorCode: input.errorCode,
    actorUserId: input.actorUserId,
  });
}

// ============================================================================
// 5. Append-Only Spend Ledger Monthly Read Helper (Decimal -> Number safe)
// ============================================================================

export interface MonthlyLedgerUsageSummary {
  yearMonth: string;
  totalCalls: number;
  creditsCharged: number;
  estimatedCostUsd: number;
}

export function getUtcMonthRange(yearMonth?: string): {
  yearMonth: string;
  start: Date;
  end: Date;
} {
  let y: number;
  let m: number;
  if (yearMonth && /^\d{4}-\d{2}$/.test(yearMonth)) {
    const [ys, ms] = yearMonth.split("-");
    y = parseInt(ys, 10);
    m = parseInt(ms, 10);
  } else {
    const now = new Date();
    y = now.getUTCFullYear();
    m = now.getUTCMonth() + 1;
  }
  const normalizedYm = `${y}-${String(m).padStart(2, "0")}`;
  const start = new Date(Date.UTC(y, m - 1, 1, 0, 0, 0, 0));
  const end = new Date(Date.UTC(y, m, 1, 0, 0, 0, 0));
  return { yearMonth: normalizedYm, start, end };
}

/**
 * Aggregates monthly API usage directly from the append-only `ExportApiUsageLog`.
 * Always converts Prisma Decimal sums via `Number()` so callers never hit RSC serialization errors.
 */
export async function getMonthlyUsageFromLedger(
  prisma: PrismaClient,
  options: {
    providers?: string[];
    yearMonth?: string;
  } = {}
): Promise<MonthlyLedgerUsageSummary> {
  const { yearMonth, start, end } = getUtcMonthRange(options.yearMonth);
  const where: Prisma.ExportApiUsageLogWhereInput = {
    createdAt: { gte: start, lt: end },
    ...(options.providers && options.providers.length > 0
      ? { provider: { in: options.providers } }
      : {}),
  };

  const agg = await prisma.exportApiUsageLog.aggregate({
    where,
    _count: { _all: true },
    _sum: {
      creditsCharged: true,
      estimatedCostUsd: true,
    },
  });

  return {
    yearMonth,
    totalCalls: agg._count._all,
    creditsCharged: Number(agg._sum.creditsCharged ?? 0),
    estimatedCostUsd: Number(agg._sum.estimatedCostUsd ?? 0),
  };
}
