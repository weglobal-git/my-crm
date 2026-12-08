import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { Prisma, PrismaClient } from "@prisma/client";
import {
  API_CACHE_TTL_MS,
  MAX_RESPONSE_SUMMARY_BYTES,
  acquireItemLease,
  acquireJobMutex,
  canonicalizeRequestParams,
  capResponseSummaryJson,
  completeItemLease,
  computeJobMutexHash,
  computeRequestHash,
  computeTransientBackoffMs,
  getMonthlyUsageFromLedger,
  releaseJobMutex,
  resolveTerminalTtlMs,
  withApiFetchCache,
} from "./api-cache-lease";

// Allow running `npx tsx --test src/lib/plan/core/api-cache-lease.test.ts` directly
// as well as via `node --env-file-if-exists=... --import tsx --test`.
if (!process.env.DATABASE_URL && typeof process.loadEnvFile === "function") {
  for (const candidate of [".env.local", ".env"]) {
    if (fs.existsSync(candidate)) {
      try {
        process.loadEnvFile(candidate);
      } catch {
        // Ignore if file cannot be loaded
      }
    }
  }
}

const TEST_PROVIDER = "TEST_LEASE_SPEC";

// ============================================================================
// 1. Pure Unit Tests (Zero DB)
// ============================================================================

test("canonicalizeRequestParams & computeRequestHash: deterministic sorted-key SHA-256", () => {
  const p1 = {
    country: "PH",
    hs: "330730",
    nested: { z: 3, a: 1, ignored: undefined },
    tags: ["salt", "scrub"],
  };
  const p2 = {
    tags: ["salt", "scrub"],
    nested: { a: 1, z: 3 },
    hs: "330730",
    country: "PH",
    extra: undefined,
  };

  assert.equal(canonicalizeRequestParams(p1), canonicalizeRequestParams(p2));
  const h1 = computeRequestHash(p1);
  const h2 = computeRequestHash(p2);
  assert.equal(h1, h2);
  assert.match(h1, /^[0-9a-f]{64}$/);

  // Array order MUST matter
  assert.notEqual(
    computeRequestHash({ tags: ["salt", "scrub"] }),
    computeRequestHash({ tags: ["scrub", "salt"] })
  );

  // Special values (Date, BigInt, NaN, Unicode)
  const d = new Date("2026-12-07T00:00:00.000Z");
  assert.equal(
    canonicalizeRequestParams({ d, n: BigInt(42), bad: Number.NaN, label: "Mỹ Phẩm" }),
    '{"bad":null,"d":"2026-12-07T00:00:00.000Z","label":"Mỹ Phẩm","n":"42"}'
  );
});

test("computeJobMutexHash: trims jobName and rejects empty string", () => {
  assert.equal(
    computeJobMutexHash("brand_importer_discovery"),
    computeJobMutexHash("  brand_importer_discovery  ")
  );
  assert.match(computeJobMutexHash("website_deep_audit"), /^[0-9a-f]{64}$/);
  assert.throws(() => computeJobMutexHash("   "));
});

test("capResponseSummaryJson: preserves small payloads and strictly caps >4KB payloads (ASCII & UTF-8)", () => {
  const small = { items: ["Haresh", "YCR"], count: 2 };
  assert.deepEqual(capResponseSummaryJson(small), small);
  assert.equal(capResponseSummaryJson(null), null);
  assert.equal(capResponseSummaryJson(undefined), null);

  // Large ASCII payload (12KB)
  const hugeAscii = { text: "A".repeat(12_000), count: 99 };
  const cappedAscii = capResponseSummaryJson(hugeAscii) as Record<string, unknown>;
  assert.equal(cappedAscii._truncated, true);
  assert.ok(typeof cappedAscii.originalBytes === "number" && cappedAscii.originalBytes > 12_000);
  assert.ok(
    Buffer.byteLength(JSON.stringify(cappedAscii), "utf8") <= MAX_RESPONSE_SUMMARY_BYTES
  );

  // Large multi-byte Thai payload (15KB UTF-8)
  const hugeThai = { summary: "ผู้นำเข้าเครื่องสำอางไทย ".repeat(400) };
  const cappedThai = capResponseSummaryJson(hugeThai) as Record<string, unknown>;
  assert.equal(cappedThai._truncated, true);
  const thaiBytes = Buffer.byteLength(JSON.stringify(cappedThai), "utf8");
  assert.ok(thaiBytes <= MAX_RESPONSE_SUMMARY_BYTES, `Expected <= 4096 bytes, got ${thaiBytes}`);
  assert.ok(
    typeof cappedThai.preview === "string" && !cappedThai.preview.includes("\uFFFD"),
    "UTF-8 truncation must never split multi-byte Thai characters"
  );
});

test("TTL defaults & transient backoff policy match Section 3.5", () => {
  assert.equal(resolveTerminalTtlMs("SUCCESS", 0), 90 * 24 * 60 * 60 * 1000);
  assert.equal(resolveTerminalTtlMs("EMPTY", 0), 30 * 24 * 60 * 60 * 1000);
  assert.equal(resolveTerminalTtlMs("PERMANENT_ERROR", 1), 30 * 24 * 60 * 60 * 1000);
  assert.equal(API_CACHE_TTL_MS.REJECTED, 180 * 24 * 60 * 60 * 1000);

  // Transient backoff: 15m -> 30m -> 60m -> 60m cap
  assert.equal(computeTransientBackoffMs(1), 15 * 60 * 1000);
  assert.equal(computeTransientBackoffMs(2), 30 * 60 * 1000);
  assert.equal(computeTransientBackoffMs(3), 60 * 60 * 1000);
  assert.equal(computeTransientBackoffMs(10), 60 * 60 * 1000);
});

// ============================================================================
// 2. Real Neon PostgreSQL Round-Trip Integration Tests (Synthetic TEST_LEASE_SPEC)
// ============================================================================

const prisma = new PrismaClient();

async function cleanupTestRows(): Promise<void> {
  await prisma.exportApiUsageLog.deleteMany({ where: { provider: TEST_PROVIDER } });
  await prisma.exportApiCacheEntry.deleteMany({ where: { provider: TEST_PROVIDER } });
}

before(async () => {
  await cleanupTestRows();
});

after(async () => {
  try {
    await cleanupTestRows();
    const remainingEntries = await prisma.exportApiCacheEntry.count({
      where: { provider: TEST_PROVIDER },
    });
    const remainingLogs = await prisma.exportApiUsageLog.count({
      where: { provider: TEST_PROVIDER },
    });
    assert.equal(remainingEntries, 0);
    assert.equal(remainingLogs, 0);
  } finally {
    await prisma.$disconnect();
  }
});

test("DB round-trip: fresh SUCCESS & EMPTY cache reuse at $0 cost + append-only ExportApiUsageLog", async () => {
  let fetchCount = 0;

  const first = await withApiFetchCache(
    prisma,
    {
      provider: TEST_PROVIDER,
      endpointKey: "brand_search",
      params: { country: "PH", brand: "A Bonne", limit: 10 },
    },
    async () => {
      fetchCount += 1;
      return {
        status: "SUCCESS",
        data: { importers: ["Vibelle Distribution", "Binondo Beauty"] },
        httpStatus: 200,
        recordsReturned: 2,
        creditsCharged: 1,
        estimatedCostUsd: 0.015,
      };
    }
  );

  assert.equal(fetchCount, 1);
  assert.equal(first.fromCache, false);
  assert.equal(first.skippedInFlight, false);
  assert.equal(first.status, "SUCCESS");
  assert.ok(first.cacheEntryId);
  assert.ok(first.usageLogId);
  assert.equal(first.lockLost, false);

  // Second call with reordered keys + undefined property MUST hit cache at $0 cost
  const second = await withApiFetchCache<{ importers: string[] }>(
    prisma,
    {
      provider: TEST_PROVIDER,
      endpointKey: "brand_search",
      params: { limit: 10, brand: "A Bonne", country: "PH", extra: undefined },
    },
    async () => {
      fetchCount += 1;
      return { status: "SUCCESS", data: { importers: ["SHOULD_NOT_RUN"] }, creditsCharged: 99 };
    }
  );

  assert.equal(fetchCount, 1, "Fetcher must NOT run on fresh cache hit");
  assert.equal(second.fromCache, true);
  assert.equal(second.skippedInFlight, false);
  assert.equal(second.status, "SUCCESS");
  assert.equal(second.usageLogId, null);
  assert.deepEqual(second.data, { importers: ["Vibelle Distribution", "Binondo Beauty"] });

  const logsForSuccess = await prisma.exportApiUsageLog.count({
    where: { provider: TEST_PROVIDER, endpointKey: "brand_search" },
  });
  assert.equal(logsForSuccess, 1, "Cache hit must not add a spend log");

  // EMPTY cache reuse
  let emptyFetchCount = 0;
  const empty1 = await withApiFetchCache(
    prisma,
    {
      provider: TEST_PROVIDER,
      endpointKey: "empty_check",
      params: { q: "nonexistent-brand-xyz" },
    },
    async () => {
      emptyFetchCount += 1;
      return { status: "EMPTY", httpStatus: 200, recordsReturned: 0, creditsCharged: 1 };
    }
  );
  assert.equal(empty1.fromCache, false);
  assert.equal(empty1.status, "EMPTY");

  const empty2 = await withApiFetchCache(
    prisma,
    {
      provider: TEST_PROVIDER,
      endpointKey: "empty_check",
      params: { q: "nonexistent-brand-xyz" },
    },
    async () => {
      emptyFetchCount += 1;
      return { status: "SUCCESS", data: { oops: true } };
    }
  );
  assert.equal(emptyFetchCount, 1, "Fresh EMPTY entry must prevent repeated burn");
  assert.equal(empty2.fromCache, true);
  assert.equal(empty2.status, "EMPTY");
});

test("DB round-trip: concurrent atomic IN_FLIGHT lease prevents double-spend", async () => {
  let executions = 0;
  let releaseBarrier!: () => void;
  const barrier = new Promise<void>((resolve) => {
    releaseBarrier = resolve;
  });
  let startedResolve!: () => void;
  const firstStarted = new Promise<void>((resolve) => {
    startedResolve = resolve;
  });

  const sharedOptions = {
    provider: TEST_PROVIDER,
    endpointKey: "concurrent_race",
    params: { domain: "dattashree.com.my" },
    leaseMinutes: 5,
  };

  const p1 = withApiFetchCache(prisma, sharedOptions, async () => {
    executions += 1;
    startedResolve();
    await barrier;
    return {
      status: "SUCCESS",
      data: { ok: true },
      recordsReturned: 1,
      creditsCharged: 1,
      estimatedCostUsd: 0.02,
    };
  });

  // Wait until Worker 1 definitely holds the IN_FLIGHT lease in Neon DB
  await firstStarted;

  const p2 = withApiFetchCache(prisma, sharedOptions, async () => {
    executions += 1;
    return { status: "SUCCESS", data: { duplicate: true }, creditsCharged: 1 };
  });

  const res2 = await p2;
  assert.equal(res2.fromCache, false);
  assert.equal(res2.skippedInFlight, true, "Concurrent caller must be skipped while IN_FLIGHT");
  assert.equal(res2.status, "IN_FLIGHT");
  assert.equal(res2.usageLogId, null);

  // Release Worker 1 and confirm exact single execution
  releaseBarrier();
  const res1 = await p1;
  assert.equal(res1.fromCache, false);
  assert.equal(res1.skippedInFlight, false);
  assert.equal(res1.status, "SUCCESS");
  assert.equal(executions, 1);

  const raceLogs = await prisma.exportApiUsageLog.count({
    where: { provider: TEST_PROVIDER, endpointKey: "concurrent_race" },
  });
  assert.equal(raceLogs, 1, "Exactly 1 spend log must exist after concurrent race");
});

test("DB round-trip: Refresh-Failure Preservation on TRANSIENT_ERROR & thrown fetcher error + append-only logs", async () => {
  const opts = {
    provider: TEST_PROVIDER,
    endpointKey: "refresh_preserve",
    params: { entityId: "ent_demo_1" },
  };

  // Step 1: Initial SUCCESS populates responseSummaryJson + fetchedAt
  const initial = await withApiFetchCache(prisma, opts, async () => ({
    status: "SUCCESS",
    data: { brands: ["A Bonne", "Yoko"], verified: true },
    httpStatus: 200,
    recordsReturned: 2,
    creditsCharged: 1,
    estimatedCostUsd: 0.01,
  }));
  assert.equal(initial.status, "SUCCESS");
  assert.ok(initial.cacheEntryId);

  const beforeRefresh = await prisma.exportApiCacheEntry.findUniqueOrThrow({
    where: { id: initial.cacheEntryId },
  });
  assert.ok(beforeRefresh.fetchedAt);
  const originalFetchedAtMs = beforeRefresh.fetchedAt.getTime();

  // Step 2: Force expiration in DB so next call triggers refresh
  await prisma.$executeRaw(Prisma.sql`
    UPDATE "ExportApiCacheEntry"
    SET "expiresAt" = NOW() - INTERVAL '5 minutes'
    WHERE "id" = ${initial.cacheEntryId}
  `);

  // Step 3: Refresh returns TRANSIENT_ERROR (503)
  const failedRefresh = await withApiFetchCache(prisma, opts, async () => ({
    status: "TRANSIENT_ERROR",
    httpStatus: 503,
    errorCode: "UPSTREAM_503",
    creditsCharged: 0,
    estimatedCostUsd: 0,
  }));

  assert.equal(failedRefresh.status, "TRANSIENT_ERROR");
  assert.equal(failedRefresh.preservedPriorSuccess, true);
  assert.deepEqual(failedRefresh.responseSummary, { brands: ["A Bonne", "Yoko"], verified: true });

  const afterTransient = await prisma.exportApiCacheEntry.findUniqueOrThrow({
    where: { id: initial.cacheEntryId },
  });
  assert.equal(afterTransient.status, "SUCCESS", "Prior SUCCESS status must NOT be overwritten");
  assert.deepEqual(afterTransient.responseSummaryJson, {
    brands: ["A Bonne", "Yoko"],
    verified: true,
  });
  assert.equal(
    afterTransient.fetchedAt?.getTime(),
    originalFetchedAtMs,
    "Prior fetchedAt must be preserved on refresh failure"
  );
  assert.equal(afterTransient.consecutiveErrors, 1);
  assert.equal(afterTransient.lockToken, null);
  assert.ok(afterTransient.expiresAt.getTime() > Date.now(), "Backoff expiresAt must be in the future");

  // During backoff window, another caller still gets cached prior SUCCESS at $0
  const duringBackoff = await withApiFetchCache(prisma, opts, async () => {
    throw new Error("Should not call fetcher during transient backoff");
  });
  assert.equal(duringBackoff.fromCache, true);
  assert.equal(duringBackoff.status, "SUCCESS");
  assert.deepEqual(duringBackoff.data, { brands: ["A Bonne", "Yoko"], verified: true });

  // Step 4: Expire again and throw an unhandled exception inside fetcher
  await prisma.$executeRaw(Prisma.sql`
    UPDATE "ExportApiCacheEntry"
    SET "expiresAt" = NOW() - INTERVAL '5 minutes'
    WHERE "id" = ${initial.cacheEntryId}
  `);

  await assert.rejects(
    () =>
      withApiFetchCache(prisma, opts, async () => {
        throw new Error("ECONNRESET");
      }),
    /ECONNRESET/
  );

  const afterException = await prisma.exportApiCacheEntry.findUniqueOrThrow({
    where: { id: initial.cacheEntryId },
  });
  assert.equal(afterException.status, "SUCCESS", "Prior SUCCESS must survive thrown fetcher error");
  assert.deepEqual(afterException.responseSummaryJson, {
    brands: ["A Bonne", "Yoko"],
    verified: true,
  });
  assert.equal(afterException.fetchedAt?.getTime(), originalFetchedAtMs);
  assert.equal(afterException.consecutiveErrors, 2);
  assert.equal(afterException.lockToken, null, "IN_FLIGHT lock must be released on exception");

  // Append-only ExportApiUsageLog must contain ALL 3 historical attempts (never overwritten!)
  const logs = await prisma.exportApiUsageLog.findMany({
    where: { cacheEntryId: initial.cacheEntryId },
    orderBy: { createdAt: "asc" },
  });
  assert.equal(logs.length, 3);
  assert.deepEqual(
    logs.map((l) => l.status),
    ["SUCCESS", "TRANSIENT_ERROR", "TRANSIENT_ERROR"]
  );
  assert.equal(logs[1].httpStatus, 503);
  assert.equal(logs[1].errorCode, "UPSTREAM_503");
});

test("DB round-trip: >4KB responseSummaryJson is capped before persisting to Postgres", async () => {
  const res = await withApiFetchCache(
    prisma,
    {
      provider: TEST_PROVIDER,
      endpointKey: "large_summary_cap",
      params: { id: "big-1" },
    },
    async () => ({
      status: "SUCCESS",
      data: { payload: "X".repeat(10_000) },
      recordsReturned: 1,
    })
  );

  assert.ok(res.cacheEntryId);
  const row = await prisma.exportApiCacheEntry.findUniqueOrThrow({
    where: { id: res.cacheEntryId },
  });
  const storedBytes = Buffer.byteLength(JSON.stringify(row.responseSummaryJson), "utf8");
  assert.ok(
    storedBytes <= MAX_RESPONSE_SUMMARY_BYTES,
    `Stored JSONB must be <= 4096 bytes, got ${storedBytes}`
  );
  assert.equal((row.responseSummaryJson as Record<string, unknown>)._truncated, true);
});

test("DB round-trip: Local Cron job_mutex acquire, contention, lockToken verification & immediate re-acquire on release", async () => {
  const jobName = "website_deep_audit_test";

  const m1 = await acquireJobMutex(prisma, jobName, 15, TEST_PROVIDER);
  assert.equal(m1.acquired, true);
  assert.ok(m1.lockToken);

  // Second concurrent run MUST be blocked
  const m2 = await acquireJobMutex(prisma, jobName, 15, TEST_PROVIDER);
  assert.equal(m2.acquired, false);
  assert.equal(m2.lockToken, null);

  // Wrong lockToken MUST fail to release
  const badRelease = await releaseJobMutex(prisma, jobName, "wrong-token", TEST_PROVIDER);
  assert.equal(badRelease.released, false);

  // Valid lockToken releases mutex cleanly (status='SUCCESS', expiresAt=NOW(), lockToken=null)
  const goodRelease = await releaseJobMutex(prisma, jobName, m1.lockToken, TEST_PROVIDER);
  assert.equal(goodRelease.released, true);

  const rowAfterRelease = await prisma.exportApiCacheEntry.findUniqueOrThrow({
    where: { id: m1.cacheEntryId! },
  });
  assert.equal(rowAfterRelease.status, "SUCCESS");
  assert.equal(rowAfterRelease.lockToken, null);
  assert.equal(rowAfterRelease.lockExpiresAt, null);

  // Next scheduled run can immediately acquire the released mutex
  const m3 = await acquireJobMutex(prisma, jobName, 15, TEST_PROVIDER);
  assert.equal(m3.acquired, true);
  assert.ok(m3.lockToken && m3.lockToken !== m1.lockToken);
  await releaseJobMutex(prisma, jobName, m3.lockToken, TEST_PROVIDER);
});

test("DB round-trip: item lease crash-reclaim & stale lockToken fencing + monthly ledger summary", async () => {
  const itemParams = { countryCode: "VN", brand: "Lolane" };

  const lease1 = await acquireItemLease(prisma, {
    provider: TEST_PROVIDER,
    endpointKey: "brand_importer_discovery",
    canonicalParams: itemParams,
    leaseMinutes: 15,
  });
  assert.equal(lease1.acquired, true);
  assert.ok(lease1.cacheEntryId && lease1.lockToken);

  // Active lease blocks second claim
  const blocked = await acquireItemLease(prisma, {
    provider: TEST_PROVIDER,
    endpointKey: "brand_importer_discovery",
    canonicalParams: itemParams,
    leaseMinutes: 15,
  });
  assert.equal(blocked.acquired, false);
  assert.equal(blocked.reason, "IN_FLIGHT");

  // Simulate Mac sleep / crash expiring Worker 1's lock
  await prisma.$executeRaw(Prisma.sql`
    UPDATE "ExportApiCacheEntry"
    SET "lockExpiresAt" = NOW() - INTERVAL '1 minute'
    WHERE "id" = ${lease1.cacheEntryId}
  `);

  // Worker 2 reclaims expired IN_FLIGHT lease
  const lease2 = await acquireItemLease(prisma, {
    provider: TEST_PROVIDER,
    endpointKey: "brand_importer_discovery",
    canonicalParams: itemParams,
    leaseMinutes: 15,
  });
  assert.equal(lease2.acquired, true);
  assert.ok(lease2.lockToken && lease2.lockToken !== lease1.lockToken);

  // Stale Worker 1 attempts to complete with old lockToken -> fenced (lockLost=true), still logged
  const staleComplete = await completeItemLease(prisma, {
    cacheEntryId: lease1.cacheEntryId,
    lockToken: lease1.lockToken,
    status: "SUCCESS",
    recordsReturned: 1,
    summary: { stale: true },
    creditsCharged: 1,
    estimatedCostUsd: 0.005,
    latencyMs: 950,
  });
  assert.equal(staleComplete.updated, false);
  assert.equal(staleComplete.lockLost, true);

  // Worker 2 completes with active lockToken -> succeeds
  const freshComplete = await completeItemLease(prisma, {
    cacheEntryId: lease2.cacheEntryId!,
    lockToken: lease2.lockToken,
    status: "SUCCESS",
    recordsReturned: 3,
    summary: { fresh: true, count: 3 },
    creditsCharged: 1,
    estimatedCostUsd: 0.005,
    latencyMs: 410,
  });
  assert.equal(freshComplete.updated, true);
  assert.equal(freshComplete.lockLost, false);

  const finalRow = await prisma.exportApiCacheEntry.findUniqueOrThrow({
    where: { id: lease2.cacheEntryId! },
  });
  assert.equal(finalRow.status, "SUCCESS");
  assert.deepEqual(finalRow.responseSummaryJson, { fresh: true, count: 3 });

  // Verify Decimal -> Number ledger aggregation helper
  const summary = await getMonthlyUsageFromLedger(prisma, {
    providers: [TEST_PROVIDER],
  });
  assert.equal(typeof summary.creditsCharged, "number");
  assert.equal(typeof summary.estimatedCostUsd, "number");
  assert.ok(summary.totalCalls >= 7, `Expected >= 7 append-only log rows, got ${summary.totalCalls}`);
  assert.ok(summary.creditsCharged >= 6, `Expected >= 6 credits, got ${summary.creditsCharged}`);
  assert.ok(summary.estimatedCostUsd > 0.04, `Expected > $0.04, got ${summary.estimatedCostUsd}`);
});

test("DB round-trip regression: prior EMPTY row (even with non-null summary) is NEVER promoted to SUCCESS on TRANSIENT_ERROR", async () => {
  const params = { countryCode: "SG", query: "empty-then-503" };

  // 1. Write EMPTY row with non-null summary via acquireItemLease + completeItemLease
  const l1 = await acquireItemLease(prisma, {
    provider: TEST_PROVIDER,
    endpointKey: "empty_transient_regression",
    canonicalParams: params,
  });
  assert.equal(l1.acquired, true);

  const c1 = await completeItemLease(prisma, {
    cacheEntryId: l1.cacheEntryId!,
    lockToken: l1.lockToken!,
    status: "EMPTY",
    summary: { checked: true, hits: 0 },
    recordsReturned: 0,
  });
  assert.equal(c1.updated, true);

  const emptyRow = await prisma.exportApiCacheEntry.findUniqueOrThrow({
    where: { id: l1.cacheEntryId! },
  });
  assert.equal(emptyRow.status, "EMPTY");
  assert.equal(emptyRow.fetchedAt, null, "EMPTY rows must not carry a SUCCESS fetchedAt");

  // 2. Expire EMPTY row, re-acquire lease, and fail via completeItemLease WITHOUT passing priorStatus
  await prisma.$executeRaw(Prisma.sql`
    UPDATE "ExportApiCacheEntry"
    SET "expiresAt" = NOW() - INTERVAL '5 minutes'
    WHERE "id" = ${l1.cacheEntryId!}
  `);

  const l2 = await acquireItemLease(prisma, {
    provider: TEST_PROVIDER,
    endpointKey: "empty_transient_regression",
    canonicalParams: params,
  });
  assert.equal(l2.acquired, true);
  assert.equal(l2.hasPriorSuccess, false);

  // Also simulate a crashed IN_FLIGHT reclaim on this EMPTY row before failing with 503
  await prisma.$executeRaw(Prisma.sql`
    UPDATE "ExportApiCacheEntry"
    SET "lockExpiresAt" = NOW() - INTERVAL '1 minute'
    WHERE "id" = ${l1.cacheEntryId!}
  `);

  const res503 = await withApiFetchCache(
    prisma,
    {
      provider: TEST_PROVIDER,
      endpointKey: "empty_transient_regression",
      params,
    },
    async () => ({
      status: "TRANSIENT_ERROR",
      httpStatus: 503,
      errorCode: "UPSTREAM_503",
    })
  );

  assert.equal(res503.preservedPriorSuccess, false);
  const after503 = await prisma.exportApiCacheEntry.findUniqueOrThrow({
    where: { id: l1.cacheEntryId! },
  });
  assert.equal(
    after503.status,
    "TRANSIENT_ERROR",
    "Prior EMPTY row must transition to TRANSIENT_ERROR, NEVER falsely promoted to SUCCESS"
  );
  assert.equal(after503.fetchedAt, null);
});
