import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import {
  AI_TARGET_COUNTRIES_CONFIG_ID,
  API_CACHE_TTL_MS,
  acquireItemLease,
  acquireJobMutex,
  computeRequestHash,
  getAiTargetCountries,
  releaseJobMutex,
  setAiTargetCountries,
  toggleAiTargetCountry,
} from "../src/lib/plan/core";
import {
  BRAND_DISCOVERY_COUNTRIES,
  buildBrandMatchTokens,
  buildIngestSchemaHint,
  claimAgentWork,
  COLD_START_THAI_BRANDS,
  evaluateFirstPartyAutoApprove,
  extractInternalLinks,
  fetchPageForAgent,
  ingestResearchPayload,
  isCaptchaOrAntiBotChallenge,
  matchesBrandTokensInText,
  pruneStaleAgentTmpFiles,
  type CitationVerifierFn,
} from "./export-agent-job";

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

const TEST_COUNTRY = "ZZ";
const TEST_PROVIDER = "TEST_AGENT_JOB_SPEC";
const prisma = new PrismaClient();

async function cleanupTestAgentData(): Promise<void> {
  const zzEntities = await prisma.exportEntity.findMany({
    where: { countryCode: TEST_COUNTRY },
    select: { id: true },
  });
  const ids = zzEntities.map((e) => e.id);

  await prisma.exportResearchArtifact.deleteMany({
    where: {
      OR: [
        { countryCode: TEST_COUNTRY },
        ...(ids.length ? [{ entityId: { in: ids } }] : []),
      ],
    },
  });

  if (ids.length > 0) {
    await prisma.exportEntityContact.deleteMany({ where: { entityId: { in: ids } } });
    await prisma.exportCountryBrandEntity.deleteMany({
      where: { OR: [{ countryCode: TEST_COUNTRY }, { entityId: { in: ids } }] },
    });
    await prisma.exportEntitySource.deleteMany({ where: { entityId: { in: ids } } });
    await prisma.exportEntityAlias.deleteMany({
      where: { OR: [{ countryCode: TEST_COUNTRY }, { entityId: { in: ids } }] },
    });
    await prisma.exportEntity.updateMany({
      where: { id: { in: ids } },
      data: { mergedIntoEntityId: null, parentGroupId: null },
    });
    await prisma.exportEntity.deleteMany({ where: { id: { in: ids } } });
  }

  await prisma.exportApiUsageLog.deleteMany({ where: { provider: TEST_PROVIDER } });
  await prisma.exportApiCacheEntry.deleteMany({ where: { provider: TEST_PROVIDER } });
  await prisma.exportMarketListing.deleteMany({ where: { countryCode: TEST_COUNTRY } });
}

before(async () => {
  await cleanupTestAgentData();
});

after(async () => {
  try {
    await cleanupTestAgentData();
    const zzEnt = await prisma.exportEntity.count({ where: { countryCode: TEST_COUNTRY } });
    const zzArt = await prisma.exportResearchArtifact.count({
      where: { countryCode: TEST_COUNTRY },
    });
    const testCache = await prisma.exportApiCacheEntry.count({
      where: { provider: TEST_PROVIDER },
    });
    const testUsage = await prisma.exportApiUsageLog.count({
      where: { provider: TEST_PROVIDER },
    });
    assert.equal(zzEnt, 0);
    assert.equal(zzArt, 0);
    assert.equal(testCache, 0);
    assert.equal(testUsage, 0);
  } finally {
    await prisma.$disconnect();
  }
});

// ============================================================================
// 1. Static Security & Sidecar Configuration Tests
// ============================================================================

test("Manual-Only AI Mode audit: all 5 scheduled export Cron sidecars are removed (zero background token burn)", () => {
  const sidecarIds = [
    "export-brand-importer-discovery",
    "export-website-deep-audit",
    "export-contact-catalog-verifier",
    "export-gov-registry-sync",
    "export-priority-deep-research",
  ];
  const baseDir = path.join(os.homedir(), ".gemini", "config", "sidecars");

  for (const id of sidecarIds) {
    const p = path.join(baseDir, id, "sidecar.json");
    assert.equal(
      fs.existsSync(p),
      false,
      `${id} scheduled sidecar MUST stay removed in Manual-Only AI Mode`
    );
  }
});

test("Regression #57/#59: isCaptchaOrAntiBotChallenge distinguishes corporate form widgets from real CAPTCHA gates", () => {
  const longBodyCopy =
    "Welcome to Haresh Enterprises Cosmetics Distribution in Malaysia and Singapore. ".repeat(12); // > 900 chars

  // 1. Normal HTTP 200 corporate /contact page (>= 600 visible chars) with embedded form widget -> ALLOWED (not blocked!)
  for (const widget of ['class="g-recaptcha"', 'class="h-captcha"', 'class="cf-turnstile"']) {
    const corpContactHtml = `<html><head><title>Contact Us | Haresh Enterprises</title></head><body><h1>Contact Our Wholesale Team</h1><p>${longBodyCopy}</p><form><div ${widget}></div></form></body></html>`;
    assert.equal(
      isCaptchaOrAntiBotChallenge({ httpStatus: 200, cfMitigated: null, bodyText: corpContactHtml }),
      false,
      `HTTP 200 corporate page with ${widget} and >= 600 visible chars must NOT false-positive`
    );
  }

  // 2. Short HTTP 200 interstitial (< 600 visible chars) with embedded CAPTCHA widget -> HARD BLOCK
  for (const widget of ['class="g-recaptcha"', 'class="h-captcha"', 'class="cf-turnstile"']) {
    const shortGateHtml = `<html><head><title>Security Check</title></head><body><p>Please complete the security check to continue.</p><div ${widget}></div></body></html>`;
    assert.equal(
      isCaptchaOrAntiBotChallenge({ httpStatus: 200, cfMitigated: null, bodyText: shortGateHtml }),
      true,
      `Short HTTP 200 gate with ${widget} must be BLOCKED`
    );
  }

  // 3. Non-200 status with embedded CAPTCHA widget even on long page -> HARD BLOCK
  assert.equal(
    isCaptchaOrAntiBotChallenge({
      httpStatus: 401,
      cfMitigated: null,
      bodyText: `<html><body><p>${longBodyCopy}</p><div class="g-recaptcha"></div></body></html>`,
    }),
    true
  );

  // 4. Hard HTTP status codes (403, 429, 503) & cf-mitigated header -> ALWAYS BLOCK
  assert.equal(isCaptchaOrAntiBotChallenge({ httpStatus: 403, cfMitigated: null, bodyText: "" }), true);
  assert.equal(isCaptchaOrAntiBotChallenge({ httpStatus: 429, cfMitigated: null, bodyText: "" }), true);
  assert.equal(isCaptchaOrAntiBotChallenge({ httpStatus: 503, cfMitigated: null, bodyText: "" }), true);
  assert.equal(
    isCaptchaOrAntiBotChallenge({ httpStatus: 200, cfMitigated: "challenge", bodyText: `<p>${longBodyCopy}</p>` }),
    true
  );

  // 5. Interstitial phrases & titles -> ALWAYS BLOCK even on HTTP 200
  const hardPages = [
    `<html><head><title>Just a moment...</title></head><body><p>${longBodyCopy}</p></body></html>`,
    `<html><head><title>Attention Required! | Cloudflare</title></head><body><p>${longBodyCopy}</p></body></html>`,
    `<html><body><div id="cf-challenge-running"></div><p>${longBodyCopy}</p></body></html>`,
    `<html><body><p>Please verify you are human before continuing.</p><p>${longBodyCopy}</p></body></html>`,
    `<html><head><title>Access Denied</title></head><body><p>${longBodyCopy}</p></body></html>`,
    `<html><body><h1>Access Denied</h1><p>You do not have permission to view this page.</p></body></html>`,
    `<html><body><h1>Just a moment</h1><p>Checking your browser...</p></body></html>`,
  ];
  for (const html of hardPages) {
    assert.equal(
      isCaptchaOrAntiBotChallenge({ httpStatus: 200, cfMitigated: null, bodyText: html }),
      true
    );
  }
});

test("Regression #57/#59: extractInternalLinks ignores static assets (.css/.js/images/fonts/.pdf) and keeps real pages", () => {
  const html = `
    <html>
      <head>
        <link rel="stylesheet" href="/assets/brands.min.css?v=2">
        <link rel="stylesheet" href="/wp-content/plugins/contact-form-7/includes/css/styles.css?ver=5.9">
        <script src="/js/brands.js"></script>
        <link rel="preload" href="/fonts/brands.woff2">
        <link rel="icon" href="/contact.ico">
      </head>
      <body>
        <a href="/about-us.html">About</a>
        <a href="/our-brands/">Brands</a>
        <a href="https://www.dist-zz.example/contact-us/">Contact</a>
        <a href="/wp-content/uploads/brands-logo.png">PNG</a>
        <a href="/images/products-hero.jpg">JPG</a>
        <a href="/images/catalog.jpeg">JPEG</a>
        <a href="/icons/contact.svg">SVG</a>
        <a href="/media/wholesale.webp">WEBP</a>
        <a href="/media/partner.gif">GIF</a>
        <a href="/fonts/about.woff">WOFF</a>
        <a href="/docs/products-catalog-2026.pdf">PDF</a>
        <a href="https://external-site.example/about-us">External</a>
      </body>
    </html>
  `;
  const links = extractInternalLinks(html, "https://www.dist-zz.example/", "dist-zz.example");
  assert.deepEqual(links.sort(), [
    "https://www.dist-zz.example/about-us.html",
    "https://www.dist-zz.example/contact-us/",
    "https://www.dist-zz.example/our-brands/",
  ]);
});

test("Regression #57/#59: buildIngestSchemaHint returns exact Zod envelope, required keys, enums & blockedCaptcha guidance", () => {
  const brandHint = buildIngestSchemaHint("brand_importer_discovery");
  assert.deepEqual(brandHint.topLevelKeys, ["runId", "jobType", "jobMutexLockToken", "items"]);
  assert.ok(brandHint.requiredItemKeys.includes("summaryTh"));
  assert.ok(brandHint.requiredItemKeys.includes("citations"));
  assert.ok(brandHint.jobSpecificItemKeys.some((k) => k.startsWith("brandQuery")));
  assert.ok(brandHint.optionalItemKeys.includes("blockedCaptcha"));
  assert.ok(brandHint.optionalItemKeys.includes("noResult"));
  assert.ok(brandHint.enums.entityRole.includes("IMPORTER_DISTRIBUTOR"));
  assert.ok(brandHint.enums.factoryFit.includes("HIGH"));
  assert.ok(brandHint.enums.contactType.includes("ROLE_INBOX"));
  assert.ok(brandHint.enums.contactDepartment.includes("PROCUREMENT"));

  const auditHint = buildIngestSchemaHint("website_deep_audit");
  assert.ok(auditHint.jobSpecificItemKeys.some((k) => k.startsWith("entityId")));
});

test("fetchPageForAgent: blocks SSRF loopback/metadata IPs, disallowed protocols, and SKIP_DOMAINS without network access", async () => {
  const ssrf1 = await fetchPageForAgent("http://127.0.0.1:3003/api/plan");
  assert.equal(ssrf1.status, "REJECTED_SSRF");

  const ssrf2 = await fetchPageForAgent("http://169.254.169.254/latest/meta-data/");
  assert.equal(ssrf2.status, "REJECTED_SSRF");

  const skipShopee = await fetchPageForAgent("https://shopee.ph/a-bonne-official-store");
  assert.equal(skipShopee.status, "REJECTED_SKIP_DOMAIN");

  const skipIg = await fetchPageForAgent("https://www.instagram.com/yoko_official_ph/");
  assert.equal(skipIg.status, "REJECTED_SKIP_DOMAIN");

  const badProto = await fetchPageForAgent("file:///etc/passwd");
  assert.equal(badProto.status, "ERROR");
  assert.equal(badProto.reason, "DISALLOWED_PROTOCOL");
});

test("pruneStaleAgentTmpFiles: deletes .json files > 24h old and preserves fresh files", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "export-agent-prune-"));
  try {
    const oldFile = path.join(dir, "old.json");
    const freshFile = path.join(dir, "fresh.json");
    fs.writeFileSync(oldFile, "{}");
    fs.writeFileSync(freshFile, "{}");
    const past = new Date(Date.now() - 26 * 60 * 60 * 1000);
    fs.utimesSync(oldFile, past, past);

    const pruned = pruneStaleAgentTmpFiles(dir, 24);
    assert.equal(pruned, 1);
    assert.equal(fs.existsSync(oldFile), false);
    assert.equal(fs.existsSync(freshFile), true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ============================================================================
// 2. Live Neon 5-Layer Anti-Hallucination & Quarantine Gate Tests (countryCode = ZZ)
// ============================================================================

test("Layer 2 Hard Reject: Shopee/Instagram-only citations write REJECTED artifact and 0 Entity/Brand rows", async () => {
  const lease = await acquireItemLease(prisma, {
    provider: TEST_PROVIDER,
    endpointKey: "brand_importer_discovery",
    canonicalParams: { countryCode: TEST_COUNTRY, normalizedBrand: "yoko" },
  });
  assert.equal(lease.acquired, true);

  // Uses REAL verifyCitationLive (no mock needed — SKIP_DOMAINS rejects before any network call!)
  const res = await ingestResearchPayload(
    prisma,
    {
      runId: "zz_run_marketplace_reject",
      jobType: "brand_importer_discovery",
      items: [
        {
          itemKey: "ZZ:yoko",
          cacheEntryId: lease.cacheEntryId!,
          lockToken: lease.lockToken!,
          countryCode: TEST_COUNTRY,
          brandQuery: "Yoko",
          companyName: "Yoko Official Reseller ZZ",
          website: "https://shopee.ph/yoko-official",
          summaryTh: "พบร้านค้าใน Shopee และ Instagram อ้างว่าเป็นตัวแทนจำหน่าย Yoko",
          citations: [
            "https://shopee.ph/yoko-official-store",
            "https://www.instagram.com/yoko_zz_official",
          ],
          confidenceScore: 80,
        },
      ],
    },
    { provider: TEST_PROVIDER }
  );

  assert.equal(res.rejected, 1);
  assert.equal(res.acceptedQuarantined, 0);
  assert.equal(res.items[0].outcome, "REJECTED");
  assert.equal(res.items[0].rejectionReason, "MARKETPLACE_ONLY_CITATION");

  // Strictly 0 ExportEntity and 0 ExportCountryBrandEntity created!
  assert.equal(await prisma.exportEntity.count({ where: { countryCode: TEST_COUNTRY } }), 0);
  assert.equal(
    await prisma.exportCountryBrandEntity.count({ where: { countryCode: TEST_COUNTRY } }),
    0
  );

  // Artifact logged as REJECTED with $0 cost; cache entry marked EMPTY
  const art = await prisma.exportResearchArtifact.findUniqueOrThrow({
    where: { id: res.items[0].artifactId! },
  });
  assert.equal(art.reviewStatus, "REJECTED");
  assert.equal(art.rejectionReason, "MARKETPLACE_ONLY_CITATION");
  assert.equal(Number(art.costUsd), 0);

  const cacheRow = await prisma.exportApiCacheEntry.findUniqueOrThrow({
    where: { id: lease.cacheEntryId! },
  });
  assert.equal(cacheRow.status, "EMPTY");
});

test("Layer 3 Staleness Gate: >24m evidence capped <= 45, undated 3P capped <= 50", async () => {
  const now = new Date("2026-12-07T12:00:00.000Z");
  const mockVerify: CitationVerifierFn = async (url) => {
    const host = new URL(url).hostname.replace(/^www\./, "");
    return {
      url,
      finalUrl: url,
      rootDomain: host,
      ok: true,
      httpStatus: 200,
      title: "Verified Cosmetics Distributor",
      publishedDate: null,
    };
  };

  // 1. Stale 2021 evidence -> capped at 45
  const leaseStale = await acquireItemLease(prisma, {
    provider: TEST_PROVIDER,
    endpointKey: "brand_importer_discovery",
    canonicalParams: { countryCode: TEST_COUNTRY, normalizedBrand: "lolane" },
  });
  assert.equal(leaseStale.acquired, true);

  const staleRes = await ingestResearchPayload(
    prisma,
    {
      runId: "zz_run_stale_gate",
      jobType: "brand_importer_discovery",
      items: [
        {
          itemKey: "ZZ:lolane",
          cacheEntryId: leaseStale.cacheEntryId!,
          lockToken: leaseStale.lockToken!,
          countryCode: TEST_COUNTRY,
          brandQuery: "Lolane",
          companyName: "Stale Beauty Importers ZZ Corp",
          website: "https://stale-beauty-zz.example",
          summaryTh: "บทความข่าวปี 2021 ระบุเป็นผู้นำเข้าแบรนด์ Lolane",
          citations: ["https://stale-beauty-zz.example/brands/lolane"],
          evidencePublishedAt: "2021-01-29",
          confidenceScore: 95,
        },
      ],
    },
    { verifyCitationUrl: mockVerify, provider: TEST_PROVIDER, now }
  );

  assert.equal(staleRes.rejected, 1);
  assert.equal(staleRes.acceptedQuarantined, 0);
  assert.equal(staleRes.items[0].staleEvidence, true);
  assert.equal(staleRes.items[0].confidenceScore, 45);
  assert.equal(staleRes.items[0].rejectionReason, "STALE_EVIDENCE_OVER_24M");

  const staleArt = await prisma.exportResearchArtifact.findUniqueOrThrow({
    where: { id: staleRes.items[0].artifactId! },
  });
  assert.equal(staleArt.reviewStatus, "REJECTED");

  // 2. Undated 3rd-party citation -> capped at 50
  const leaseUndated = await acquireItemLease(prisma, {
    provider: TEST_PROVIDER,
    endpointKey: "brand_importer_discovery",
    canonicalParams: { countryCode: TEST_COUNTRY, normalizedBrand: "mistine" },
  });
  assert.equal(leaseUndated.acquired, true);

  const undatedRes = await ingestResearchPayload(
    prisma,
    {
      runId: "zz_run_undated_3p",
      jobType: "brand_importer_discovery",
      items: [
        {
          itemKey: "ZZ:mistine",
          cacheEntryId: leaseUndated.cacheEntryId!,
          lockToken: leaseUndated.lockToken!,
          countryCode: TEST_COUNTRY,
          brandQuery: "Mistine",
          companyName: "Undated Distributors ZZ Ltd",
          website: "https://undated-dist-zz.example",
          summaryTh: "แหล่งข่าวภายนอกไม่ระบุวันที่อ้างถึง Mistine",
          citations: ["https://thirdparty-beauty-news.example/mistine-dist"],
          evidencePublishedAt: null,
          confidenceScore: 88,
        },
      ],
    },
    { verifyCitationUrl: mockVerify, provider: TEST_PROVIDER, now }
  );

  assert.equal(undatedRes.rejected, 1);
  assert.equal(undatedRes.acceptedQuarantined, 0);
  assert.equal(undatedRes.items[0].confidenceScore, 50);
});

test("Layer 4 Country & Email Gate: rejects +66 Thai domestic leakage and strips free/mismatched emails", async () => {
  const mockVerify: CitationVerifierFn = async (url) => ({
    url,
    finalUrl: url,
    rootDomain: new URL(url).hostname.replace(/^www\./, ""),
    ok: true,
    httpStatus: 200,
    title: "Distributor",
    publishedDate: new Date("2026-08-01T00:00:00.000Z"),
  });

  // 1. Thai domestic company (+66 / Bangkok / .co.th) falsely submitted for foreign country ZZ -> HARD REJECT
  const leaseThai = await acquireItemLease(prisma, {
    provider: TEST_PROVIDER,
    endpointKey: "brand_importer_discovery",
    canonicalParams: { countryCode: TEST_COUNTRY, normalizedBrand: "srichand" },
  });
  assert.equal(leaseThai.acquired, true);

  const thaiReject = await ingestResearchPayload(
    prisma,
    {
      runId: "zz_run_country_reject",
      jobType: "brand_importer_discovery",
      items: [
        {
          itemKey: "ZZ:srichand",
          cacheEntryId: leaseThai.cacheEntryId!,
          lockToken: leaseThai.lockToken!,
          countryCode: TEST_COUNTRY,
          brandQuery: "Srichand",
          companyName: "Thai Domestic Exporter Co Ltd",
          website: "https://thai-exporter.co.th",
          phone: "+66 2 123 4567",
          address: "Sukhumvit Rd, Bangkok 10110, Thailand",
          summaryTh: "ผู้ส่งออกในประเทศไทย",
          citations: ["https://thai-exporter.co.th/products/srichand"],
        },
      ],
    },
    { verifyCitationUrl: mockVerify, provider: TEST_PROVIDER }
  );

  assert.equal(thaiReject.rejected, 1);
  assert.equal(thaiReject.items[0].rejectionReason, "COUNTRY_MISMATCH");

  // 2. Valid distributor with 1 free email + 1 mismatched domain email + 1 matching corporate role inbox
  const leaseEmail = await acquireItemLease(prisma, {
    provider: TEST_PROVIDER,
    endpointKey: "brand_importer_discovery",
    canonicalParams: { countryCode: TEST_COUNTRY, normalizedBrand: "a bonne" },
  });
  assert.equal(leaseEmail.acquired, true);

  const emailRes = await ingestResearchPayload(
    prisma,
    {
      runId: "zz_run_email_gate",
      jobType: "brand_importer_discovery",
      items: [
        {
          itemKey: "ZZ:abonne",
          cacheEntryId: leaseEmail.cacheEntryId!,
          lockToken: leaseEmail.lockToken!,
          countryCode: TEST_COUNTRY,
          brandQuery: "A Bonne",
          companyName: "Clean Beauty Hub ZZ Corp",
          website: "https://cleanbeauty-zz.example",
          generalEmail: "sales@gmail.com", // Free email MUST be blocked!
          summaryTh: "ผู้นำเข้าแบรนด์ A Bonne ยืนยันผ่านหน้าเว็บทางการของบริษัท",
          citations: ["https://cleanbeauty-zz.example/brands/a-bonne"],
          evidencePublishedAt: "2026-09-15",
          confidenceScore: 90, // Must be capped <= 75!
          contacts: [
            { fullName: "Executive Contact", email: "info@cleanbeauty-zz.example" },
            { fullName: "Bad Domain", email: "buyer@unrelated-agency.example" },
            { contactType: "ROLE_INBOX", email: "purchasing@cleanbeauty-zz.example" },
          ],
        },
      ],
    },
    { verifyCitationUrl: mockVerify, provider: TEST_PROVIDER }
  );

  assert.equal(emailRes.autoApproved, 1, "Verified 1st-party official site evidence auto-publishes");
  assert.equal(emailRes.acceptedQuarantined, 0);
  assert.equal(emailRes.items[0].outcome, "AUTO_APPROVED_FIRST_PARTY");
  assert.equal(emailRes.items[0].confidenceScore, 75, "AI confidence must be hard-capped <= 75");
  assert.ok(emailRes.items[0].rejectedContactsCount >= 1);

  const ent = await prisma.exportEntity.findUniqueOrThrow({
    where: { id: emailRes.items[0].entityId! },
    include: { contacts: true },
  });
  assert.equal(ent.generalEmail, null, "Free gmail.com must be rejected from generalEmail");
  assert.equal(ent.verificationStatus, "UNVERIFIED_AI");
  assert.equal(ent.importExperience, "LIKELY");
  assert.ok(ent.nextResearchAfter && ent.nextResearchAfter.getTime() > Date.now());
  assert.equal(ent.lastResearchRunId, "zz_run_email_gate");

  // Only valid corporate-domain contacts saved, strictly UNVERIFIED with verifiedAt=null, zero placeholder names
  const emailsSaved = ent.contacts.map((c) => c.emailNormalized).sort();
  assert.deepEqual(emailsSaved, ["info@cleanbeauty-zz.example", "purchasing@cleanbeauty-zz.example"]);
  for (const c of ent.contacts) {
    assert.equal(c.emailStatus, "UNVERIFIED");
    assert.equal(c.verifiedAt, null);
    assert.notEqual(c.fullName, "Executive Contact");
  }
});

test("Layer 5 Idempotency & job_mutex contention + release lifecycle", async () => {
  const mockVerify: CitationVerifierFn = async (url) => ({
    url,
    finalUrl: url,
    rootDomain: new URL(url).hostname.replace(/^www\./, ""),
    ok: true,
    httpStatus: 200,
    title: "Carebeau Distributor",
    publishedDate: new Date("2026-10-01T00:00:00.000Z"),
  });

  // 1. Acquire job_mutex and verify concurrent claimAgentWork returns skippedBusy=true
  const mutex = await acquireJobMutex(prisma, "website_deep_audit", 15, TEST_PROVIDER);
  assert.equal(mutex.acquired, true);

  const busyClaim = await claimAgentWork(prisma, {
    jobType: "website_deep_audit",
    limit: 5,
    countryCode: TEST_COUNTRY,
    provider: TEST_PROVIDER,
  });
  assert.equal(busyClaim.skippedBusy, true);
  assert.equal(busyClaim.claimedCount, 0);

  // 2. Acquire item lease & run ingest passing jobMutexLockToken -> releases mutex cleanly!
  const lease = await acquireItemLease(prisma, {
    provider: TEST_PROVIDER,
    endpointKey: "website_deep_audit",
    canonicalParams: { testKey: "zz-idempotent-1" },
  });
  assert.equal(lease.acquired, true);

  const payload = {
    runId: "zz_run_idempotent_mutex",
    jobType: "website_deep_audit" as const,
    jobMutexLockToken: mutex.lockToken!,
    items: [
      {
        itemKey: "entity:zz-1",
        cacheEntryId: lease.cacheEntryId!,
        lockToken: lease.lockToken!,
        countryCode: TEST_COUNTRY,
        brandQuery: "Carebeau",
        companyName: "Idempotent Beauty ZZ Co",
        website: "https://idempotent-zz.example",
        summaryTh: "ตรวจสอบเว็บไซต์พบว่าเป็นผู้นำเข้าเครื่องสำอาง B2B",
        citations: ["https://idempotent-zz.example/about"],
        evidencePublishedAt: "2026-10-01",
      },
    ],
  };

  const firstIngest = await ingestResearchPayload(prisma, payload, {
    verifyCitationUrl: mockVerify,
    provider: TEST_PROVIDER,
  });
  assert.equal(firstIngest.autoApproved, 1);
  assert.equal(firstIngest.acceptedQuarantined, 0);
  assert.equal(firstIngest.mutexReleased, true);

  // Mutex is now immediately re-acquirable!
  const reacquire = await acquireJobMutex(prisma, "website_deep_audit", 15, TEST_PROVIDER);
  assert.equal(reacquire.acquired, true);
  await releaseJobMutex(prisma, "website_deep_audit", reacquire.lockToken!, TEST_PROVIDER);

  // 3. Re-running exact same ingest payload MUST be a clean IDEMPOTENT_DUPLICATE no-op!
  const secondIngest = await ingestResearchPayload(prisma, payload, {
    verifyCitationUrl: mockVerify,
    provider: TEST_PROVIDER,
  });
  assert.equal(secondIngest.idempotentDuplicates, 1);
  assert.equal(secondIngest.autoApproved, 0);
  assert.equal(secondIngest.acceptedQuarantined, 0);
  assert.equal(secondIngest.items[0].outcome, "IDEMPOTENT_DUPLICATE");
});

test("Regression #49: 180d negative cache skips claimAgentWork, lost lockToken aborts with 0 DB writes, and admin-REJECTED brand link is never re-proposed", async () => {
  // (a) 180-day PERMANENT_ERROR negative cache for { countryCode, normalizedBrand } & { entityId } causes claimAgentWork to skip both!
  const listing = await prisma.exportMarketListing.create({
    data: {
      countryCode: TEST_COUNTRY,
      hsCode: "330730",
      platform: "local_retail",
      query: "thai scrub",
      title: "Carebeau Spa Salt ZZ",
      normalizedBrand: "carebeau",
    },
  });
  assert.ok(listing.id);

  const entity = await prisma.exportEntity.create({
    data: {
      countryCode: TEST_COUNTRY,
      canonicalName: "Negative Cache Guard ZZ Ltd",
      normalizedName: "negative cache guard zz",
      website: "https://negcache-zz.example",
      rootDomain: "negcache-zz.example",
      status: "ACTIVE",
      verificationStatus: "UNVERIFIED_AI",
    },
  });

  const negExpires = new Date(Date.now() + API_CACHE_TTL_MS.REJECTED);
  await prisma.exportApiCacheEntry.createMany({
    data: [
      {
        provider: TEST_PROVIDER,
        endpointKey: "brand_importer_discovery",
        requestHash: computeRequestHash({ countryCode: TEST_COUNTRY, normalizedBrand: "carebeau" }),
        status: "PERMANENT_ERROR",
        expiresAt: negExpires,
      },
      {
        provider: TEST_PROVIDER,
        endpointKey: "website_deep_audit",
        requestHash: computeRequestHash({ entityId: entity.id }),
        status: "PERMANENT_ERROR",
        expiresAt: negExpires,
      },
    ],
  });

  const claimBrand = await claimAgentWork(prisma, {
    jobType: "brand_importer_discovery",
    limit: 5,
    countryCode: TEST_COUNTRY,
    provider: TEST_PROVIDER,
  });
  assert.equal(claimBrand.claimedCount, 0, "180d negative cache must skip rejected (countryCode, normalizedBrand)");

  const claimAudit = await claimAgentWork(prisma, {
    jobType: "website_deep_audit",
    limit: 5,
    countryCode: TEST_COUNTRY,
    provider: TEST_PROVIDER,
  });
  assert.equal(claimAudit.claimedCount, 0, "180d negative cache must skip rejected { entityId }");

  // (b) Lost lockToken during slow HTTP verification MUST abort as LOCK_LOST with 0 DB writes!
  const staleLease = await acquireItemLease(prisma, {
    provider: TEST_PROVIDER,
    endpointKey: "brand_importer_discovery",
    canonicalParams: { countryCode: TEST_COUNTRY, normalizedBrand: "karmart" },
  });
  assert.equal(staleLease.acquired, true);

  const lockStealingVerify: CitationVerifierFn = async (url) => {
    // Simulate Worker 2 stealing/reclaiming the lease mid-flight during slow HTTP verification
    await prisma.exportApiCacheEntry.update({
      where: { id: staleLease.cacheEntryId! },
      data: { lockToken: "reclaimed-by-worker-2" },
    });
    return {
      url,
      finalUrl: url,
      rootDomain: new URL(url).hostname.replace(/^www\./, ""),
      ok: true,
      httpStatus: 200,
      title: "Karmart Importer",
      publishedDate: new Date("2026-10-01T00:00:00.000Z"),
    };
  };

  const lockLostRes = await ingestResearchPayload(
    prisma,
    {
      runId: "zz_run_lock_lost_race",
      jobType: "brand_importer_discovery",
      items: [
        {
          itemKey: "ZZ:karmart",
          cacheEntryId: staleLease.cacheEntryId!,
          lockToken: staleLease.lockToken!,
          countryCode: TEST_COUNTRY,
          brandQuery: "Karmart",
          companyName: "Should Never Be Created ZZ Corp",
          website: "https://never-created-zz.example",
          summaryTh: "ต้องไม่ถูกบันทึกเพราะ lockToken หมดอายุระหว่างตรวจ HTTP",
          citations: ["https://never-created-zz.example/karmart"],
        },
      ],
    },
    { verifyCitationUrl: lockStealingVerify, provider: TEST_PROVIDER }
  );

  assert.equal(lockLostRes.lockLost, 1);
  assert.equal(lockLostRes.acceptedQuarantined, 0);
  assert.equal(lockLostRes.items[0].outcome, "LOCK_LOST");
  assert.equal(
    await prisma.exportEntity.count({
      where: { countryCode: TEST_COUNTRY, rootDomain: "never-created-zz.example" },
    }),
    0,
    "LOCK_LOST must write ZERO ExportEntity rows"
  );
  assert.equal(
    await prisma.exportResearchArtifact.count({
      where: { sourceChannel: "LOCAL_ANTIGRAVITY_CRON", agentRunId: "zz_run_lock_lost_race:ZZ:karmart" },
    }),
    0,
    "LOCK_LOST must write ZERO ExportResearchArtifact rows"
  );

  // (c) Previously admin-REJECTED AI_RESEARCH_CITED brand link must NOT be re-proposed as PENDING_REVIEW!
  const rejectedBrandLink = await prisma.exportCountryBrandEntity.create({
    data: {
      countryCode: TEST_COUNTRY,
      normalizedBrand: "citra",
      displayBrand: "Citra",
      entityId: entity.id,
      evidenceType: "AI_RESEARCH_CITED",
      confidenceScore: 40,
      reviewStatus: "REJECTED",
      isActive: false,
    },
  });

  const leaseRepropose = await acquireItemLease(prisma, {
    provider: TEST_PROVIDER,
    endpointKey: "brand_importer_discovery",
    canonicalParams: { countryCode: TEST_COUNTRY, normalizedBrand: "citra" },
  });
  assert.equal(leaseRepropose.acquired, true);

  const okVerify: CitationVerifierFn = async (url) => ({
    url,
    finalUrl: url,
    rootDomain: new URL(url).hostname.replace(/^www\./, ""),
    ok: true,
    httpStatus: 200,
    title: "Citra ZZ",
    publishedDate: new Date("2026-10-01T00:00:00.000Z"),
  });

  const reproposeRes = await ingestResearchPayload(
    prisma,
    {
      runId: "zz_run_admin_rejected_brand",
      jobType: "brand_importer_discovery",
      items: [
        {
          itemKey: "ZZ:citra",
          cacheEntryId: leaseRepropose.cacheEntryId!,
          lockToken: leaseRepropose.lockToken!,
          countryCode: TEST_COUNTRY,
          brandQuery: "Citra",
          companyName: "Negative Cache Guard ZZ Ltd",
          website: "https://negcache-zz.example",
          summaryTh: "พยายามเสนอแบรนด์ Citra ซ้ำหลัง Admin ปฏิเสธไปแล้ว",
          citations: ["https://negcache-zz.example/citra"],
        },
      ],
    },
    { verifyCitationUrl: okVerify, provider: TEST_PROVIDER }
  );

  assert.equal(reproposeRes.rejected, 1);
  assert.equal(reproposeRes.acceptedQuarantined, 0);
  assert.equal(reproposeRes.items[0].outcome, "REJECTED");
  assert.equal(reproposeRes.items[0].rejectionReason, "ADMIN_PREVIOUSLY_REJECTED");

  const brandAfter = await prisma.exportCountryBrandEntity.findUniqueOrThrow({
    where: { id: rejectedBrandLink.id },
  });
  assert.equal(brandAfter.reviewStatus, "REJECTED");
  assert.equal(brandAfter.isActive, false);
});

test("Regression #57/#59: claim pre-filters MNCs & returns ingestSchemaHint; ingest logs blockedCaptcha cleanly and persists carriedBrands", async () => {
  // 1. Seed MNC with HIGHER baseFitScore (95) than independent distributor (60) in synthetic ZZ
  const mncEntity = await prisma.exportEntity.create({
    data: {
      countryCode: TEST_COUNTRY,
      canonicalName: "LION CORPORATION (ZZ) PTE LTD",
      normalizedName: "lion corporation zz",
      website: "https://lion-zz.example",
      rootDomain: "lion-zz.example",
      status: "ACTIVE",
      verificationStatus: "VERIFIED_GOV",
      baseFitScore: 95,
    },
  });

  const targetEntity = await prisma.exportEntity.create({
    data: {
      countryCode: TEST_COUNTRY,
      canonicalName: "Independent Beauty Hub ZZ Sdn Bhd",
      normalizedName: "independent beauty hub zz",
      website: "https://indie-beauty-zz.example",
      rootDomain: "indie-beauty-zz.example",
      status: "ACTIVE",
      verificationStatus: "VERIFIED_GOV",
      baseFitScore: 60,
    },
  });

  // 2. Claim for website_deep_audit (limit=1) -> must skip MNC, claim targetEntity, and include ingestSchemaHint
  const auditClaim = await claimAgentWork(prisma, {
    jobType: "website_deep_audit",
    limit: 1,
    countryCode: TEST_COUNTRY,
    provider: TEST_PROVIDER,
  });
  assert.equal(auditClaim.skippedBusy, false);
  assert.equal(auditClaim.claimedCount, 1);
  assert.equal(auditClaim.items[0].entityId, targetEntity.id);
  assert.notEqual(auditClaim.items[0].entityId, mncEntity.id);
  assert.ok(auditClaim.ingestSchemaHint);
  assert.ok(auditClaim.ingestSchemaHint.requiredItemKeys.includes("summaryTh"));

  // Ingest website_deep_audit WITH carriedBrands -> must persist carriedBrands in ExportResearchArtifact.structuredFindingsJson!
  const mockVerify: CitationVerifierFn = async (url) => ({
    url,
    finalUrl: url,
    rootDomain: new URL(url).hostname.replace(/^www\./, ""),
    ok: true,
    httpStatus: 200,
    title: "Independent Beauty Hub ZZ",
    publishedDate: new Date("2026-10-15T00:00:00.000Z"),
  });

  const auditIngest = await ingestResearchPayload(
    prisma,
    {
      runId: auditClaim.runId!,
      jobType: "website_deep_audit",
      jobMutexLockToken: auditClaim.jobMutexLockToken,
      items: [
        {
          itemKey: auditClaim.items[0].itemKey,
          cacheEntryId: auditClaim.items[0].cacheEntryId,
          lockToken: auditClaim.items[0].lockToken,
          countryCode: TEST_COUNTRY,
          entityId: targetEntity.id,
          companyName: targetEntity.canonicalName,
          website: targetEntity.website,
          entityRole: "IMPORTER_DISTRIBUTOR",
          factoryFit: "HIGH",
          carriedBrands: ["Lolane", "A Bonne", "Yoko"],
          summaryTh: "ตรวจสอบเว็บไซต์พบว่าเป็นผู้นำเข้าแบรนด์ความงามไทยหลายแบรนด์",
          citations: ["https://indie-beauty-zz.example/our-brands/"],
        },
      ],
    },
    { verifyCitationUrl: mockVerify, provider: TEST_PROVIDER }
  );
  assert.equal(auditIngest.autoApproved, 1);
  assert.equal(auditIngest.acceptedQuarantined, 0);
  assert.equal(auditIngest.mutexReleased, true);

  const auditArtifact = await prisma.exportResearchArtifact.findUniqueOrThrow({
    where: { id: auditIngest.items[0].artifactId! },
  });
  const auditFindings = auditArtifact.structuredFindingsJson as Record<string, unknown>;
  assert.deepEqual(auditFindings.carriedBrands, ["Lolane", "A Bonne", "Yoko"]);

  // Reset nextResearchAfter on targetEntity so contact_catalog_verify can claim it immediately
  await prisma.exportEntity.update({
    where: { id: targetEntity.id },
    data: { nextResearchAfter: null },
  });

  // 3. Claim for contact_catalog_verify (limit=1) -> must ALSO skip MNC and claim targetEntity
  const contactClaim = await claimAgentWork(prisma, {
    jobType: "contact_catalog_verify",
    limit: 1,
    countryCode: TEST_COUNTRY,
    provider: TEST_PROVIDER,
  });
  assert.equal(contactClaim.skippedBusy, false);
  assert.equal(contactClaim.claimedCount, 1);
  assert.equal(contactClaim.items[0].entityId, targetEntity.id);
  assert.ok(contactClaim.ingestSchemaHint);

  // 4. Ingest with blockedCaptcha: true & noResult: true -> logs BLOCKED_CAPTCHA (NOT NO_VERIFIED_IMPORTER_FOUND)!
  const blockedIngest = await ingestResearchPayload(
    prisma,
    {
      runId: contactClaim.runId!,
      jobType: "contact_catalog_verify",
      jobMutexLockToken: contactClaim.jobMutexLockToken,
      items: [
        {
          itemKey: contactClaim.items[0].itemKey,
          cacheEntryId: contactClaim.items[0].cacheEntryId,
          lockToken: contactClaim.items[0].lockToken,
          countryCode: TEST_COUNTRY,
          entityId: targetEntity.id,
          noResult: true,
          blockedCaptcha: true,
          summaryTh: "หน้า /contact ติด Cloudflare CAPTCHA จึงหยุดตรวจโดยไม่ bypass",
          citations: [],
        },
      ],
    },
    { provider: TEST_PROVIDER }
  );

  assert.equal(blockedIngest.rejected, 1);
  assert.equal(blockedIngest.empty, 0);
  assert.equal(blockedIngest.mutexReleased, true);
  assert.equal(blockedIngest.items[0].outcome, "REJECTED");
  assert.equal(blockedIngest.items[0].rejectionReason, "BLOCKED_CAPTCHA");

  const blockedArt = await prisma.exportResearchArtifact.findUniqueOrThrow({
    where: { id: blockedIngest.items[0].artifactId! },
  });
  assert.equal(blockedArt.entityId, targetEntity.id);
  assert.equal(blockedArt.reviewStatus, "REJECTED");
  assert.equal(blockedArt.rejectionReason, "BLOCKED_CAPTCHA");

  const blockedCache = await prisma.exportApiCacheEntry.findUniqueOrThrow({
    where: { id: contactClaim.items[0].cacheEntryId },
  });
  assert.equal(blockedCache.status, "PERMANENT_ERROR");
  assert.equal(blockedCache.lockToken, null);
  assert.ok(blockedArt.usageLogId);
  const blockedUsage = await prisma.exportApiUsageLog.findUniqueOrThrow({
    where: { id: blockedArt.usageLogId! },
  });
  assert.equal(blockedUsage.errorCode, "BLOCKED_CAPTCHA");
  assert.equal(Number(blockedUsage.estimatedCostUsd), 0);

  // 4b. Verify contact_catalog_verify ALSO persists carriedBrands into structuredFindingsJson!
  const leaseContactBrands = await acquireItemLease(prisma, {
    provider: TEST_PROVIDER,
    endpointKey: "contact_catalog_verify",
    canonicalParams: { testKey: "zz-contact-carried-brands" },
  });
  assert.equal(leaseContactBrands.acquired, true);

  const contactBrandsIngest = await ingestResearchPayload(
    prisma,
    {
      runId: "zz_run_contact_carried_brands",
      jobType: "contact_catalog_verify",
      items: [
        {
          itemKey: `contact:${targetEntity.id}`,
          cacheEntryId: leaseContactBrands.cacheEntryId!,
          lockToken: leaseContactBrands.lockToken!,
          countryCode: TEST_COUNTRY,
          entityId: targetEntity.id,
          companyName: targetEntity.canonicalName,
          website: targetEntity.website,
          carriedBrands: ["Mistine", "Carebeau"],
          summaryTh: "ยืนยันช่องทางติดต่อและแคตตาล็อกแบรนด์ไทยที่จำหน่ายอยู่ปัจจุบัน",
          citations: ["https://indie-beauty-zz.example/contact-us/"],
        },
      ],
    },
    { verifyCitationUrl: mockVerify, provider: TEST_PROVIDER }
  );
  assert.equal(contactBrandsIngest.autoApproved, 1);
  assert.equal(contactBrandsIngest.acceptedQuarantined, 0);
  const contactBrandsArt = await prisma.exportResearchArtifact.findUniqueOrThrow({
    where: { id: contactBrandsIngest.items[0].artifactId! },
  });
  assert.deepEqual(
    (contactBrandsArt.structuredFindingsJson as Record<string, unknown>).carriedBrands,
    ["Mistine", "Carebeau"]
  );

  // 5. Verify MNC had ZERO leases created for it!
  const mncAuditCache = await prisma.exportApiCacheEntry.findUnique({
    where: {
      provider_endpointKey_requestHash: {
        provider: TEST_PROVIDER,
        endpointKey: "website_deep_audit",
        requestHash: computeRequestHash({ entityId: mncEntity.id }),
      },
    },
  });
  const mncContactCache = await prisma.exportApiCacheEntry.findUnique({
    where: {
      provider_endpointKey_requestHash: {
        provider: TEST_PROVIDER,
        endpointKey: "contact_catalog_verify",
        requestHash: computeRequestHash({ entityId: mncEntity.id }),
      },
    },
  });
  assert.equal(mncAuditCache, null, "MNC must never have a website_deep_audit lease created");
  assert.equal(mncContactCache, null, "MNC must never have a contact_catalog_verify lease created");
});

test("Regression #63: Thai-brand-only Job 1 claim, BRAND_NOT_MENTIONED_IN_CITATIONS reject, synthetic today date stripped, latencyMs logged, mobile-only WhatsApp & sibling domain email", async () => {
  // 1. Seed 2 non-Thai foreign brands + 1 proven Thai brand in ZZ ExportMarketListing
  await prisma.exportMarketListing.createMany({
    data: [
      {
        countryCode: TEST_COUNTRY,
        hsCode: "330590",
        platform: "amazon",
        query: "keratin hair mask",
        title: "Morfose Milk Therapy Hair Mask 500ml",
        normalizedBrand: "morfose",
      },
      {
        countryCode: TEST_COUNTRY,
        hsCode: "330590",
        platform: "amazon",
        query: "keratin hair mask",
        title: "Vitalcare Keratin Oil",
        normalizedBrand: "vitalcare",
      },
      {
        countryCode: TEST_COUNTRY,
        hsCode: "330499",
        platform: "local_retail",
        query: "thai lotion",
        title: "Cathy Doll Whitening Body Lotion 150ml",
        normalizedBrand: "cathy doll",
      },
    ],
  });

  const thaiClaim = await claimAgentWork(prisma, {
    jobType: "brand_importer_discovery",
    limit: 5,
    countryCode: TEST_COUNTRY,
    provider: TEST_PROVIDER,
  });
  assert.equal(thaiClaim.skippedBusy, false);
  assert.equal(thaiClaim.claimedCount, 1, "Job 1 must claim ONLY proven Thai cosmetic brands (skip morfose/vitalcare)");
  assert.equal(thaiClaim.items[0].normalizedBrand, "cathy doll");

  // 2. Unsubstantiated homepage-only citation (does NOT mention target brand) -> REJECTED with BRAND_NOT_MENTIONED_IN_CITATIONS!
  const homepageOnlyVerify: CitationVerifierFn = async (url) => ({
    url,
    finalUrl: url,
    rootDomain: new URL(url).hostname.replace(/^www\./, ""),
    ok: true,
    httpStatus: 200,
    title: "Awarid Trading Company - Beauty Distributor",
    publishedDate: null,
    matchedBrand: false,
  });

  const unsubRes = await ingestResearchPayload(
    prisma,
    {
      runId: thaiClaim.runId!,
      jobType: "brand_importer_discovery",
      jobMutexLockToken: thaiClaim.jobMutexLockToken,
      items: [
        {
          itemKey: thaiClaim.items[0].itemKey,
          cacheEntryId: thaiClaim.items[0].cacheEntryId,
          lockToken: thaiClaim.items[0].lockToken,
          countryCode: TEST_COUNTRY,
          brandQuery: "Cathy Doll",
          companyName: "Unsubstantiated Homepage ZZ Ltd",
          website: "https://unsub-zz.example",
          summaryTh: "หน้าแรกไม่กล่าวถึงแบรนด์เป้าหมาย",
          citations: ["https://unsub-zz.example/"],
        },
      ],
    },
    { verifyCitationUrl: homepageOnlyVerify, provider: TEST_PROVIDER }
  );

  assert.equal(unsubRes.rejected, 1);
  assert.equal(unsubRes.acceptedQuarantined, 0);
  assert.equal(unsubRes.mutexReleased, true);
  assert.equal(unsubRes.items[0].outcome, "REJECTED");
  assert.equal(unsubRes.items[0].rejectionReason, "BRAND_NOT_MENTIONED_IN_CITATIONS");
  assert.equal(
    await prisma.exportEntity.count({
      where: { countryCode: TEST_COUNTRY, rootDomain: "unsub-zz.example" },
    }),
    0
  );
  assert.equal(
    await prisma.exportCountryBrandEntity.count({
      where: { countryCode: TEST_COUNTRY, normalizedBrand: "cathy doll" },
    }),
    0
  );

  // Verify brand-token word boundary matcher helper directly
  const abonneTokens = buildBrandMatchTokens("A Bonne");
  assert.equal(matchesBrandTokensInText(abonneTokens, "We distribute A Bonné Spa Milk Salt"), true);
  assert.equal(matchesBrandTokensInText(abonneTokens, "Welcome to Awarid Trading Homepage"), false);
  assert.equal(matchesBrandTokensInText(buildBrandMatchTokens("Yoko"), "Yokohama Beauty Corp"), false);

  // 3. Synthetic todayUtc evidencePublishedAt (with null HTTP meta date) MUST be cleared to null
  //    (so undated 3rd-party citation is capped <= 50), AND latencyMs must be logged > 0!
  const fixedNow = new Date("2026-12-07T15:00:00.000Z");
  const leaseToday = await acquireItemLease(prisma, {
    provider: TEST_PROVIDER,
    endpointKey: "brand_importer_discovery",
    canonicalParams: { countryCode: TEST_COUNTRY, normalizedBrand: "lolane-today-check" },
  });
  assert.equal(leaseToday.acquired, true);

  const undated3pVerify: CitationVerifierFn = async (url) => ({
    url,
    finalUrl: url,
    rootDomain: new URL(url).hostname.replace(/^www\./, ""),
    ok: true,
    httpStatus: 200,
    title: "Lolane Distributor Directory",
    publishedDate: null,
    matchedBrand: true,
  });

  const todayRes = await ingestResearchPayload(
    prisma,
    {
      runId: "zz_run_synthetic_today_check",
      jobType: "brand_importer_discovery",
      items: [
        {
          itemKey: "ZZ:lolane-today",
          cacheEntryId: leaseToday.cacheEntryId!,
          lockToken: leaseToday.lockToken!,
          countryCode: TEST_COUNTRY,
          brandQuery: "Lolane",
          companyName: "Datta Shree ZZ Sdn Bhd",
          website: "https://dattashree-zz.net",
          generalEmail: "mgmt@dattashree-zz.com", // sibling corporate domain (.com on .net) -> MUST PASS!
          summaryTh: "ทดสอบตัดวันที่ synthetic วันนี้และรับอีเมลโดเมนเครือเดียวกัน",
          citations: [
            "https://thirdparty-dir.example/brands/lolane",
            "https://beauty-trade-press.example/dattashree-lolane",
          ],
          evidencePublishedAt: "2026-12-07", // synthetic today == fixedNow UTC date!
          confidenceScore: 75,
          contacts: [
            {
              contactType: "ROLE_INBOX",
              jobTitle: "Customer Care Hotline",
              department: "COMMERCIAL",
              email: "customercare@dattashree-zz.com",
            },
          ],
        },
      ],
    },
    { verifyCitationUrl: undated3pVerify, provider: TEST_PROVIDER, now: fixedNow }
  );

  assert.equal(todayRes.autoApproved, 1);
  assert.equal(todayRes.acceptedQuarantined, 0);
  assert.equal(
    todayRes.items[0].confidenceScore,
    50,
    "Synthetic todayUtc date without HTTP meta must fall under undated 3P cap <= 50"
  );

  const todayArt = await prisma.exportResearchArtifact.findUniqueOrThrow({
    where: { id: todayRes.items[0].artifactId! },
  });
  assert.equal(todayArt.evidencePublishedAt, null, "Synthetic todayUtc must be cleared to null");
  assert.ok(todayArt.usageLogId);
  const usageLog = await prisma.exportApiUsageLog.findUniqueOrThrow({
    where: { id: todayArt.usageLogId! },
  });
  assert.ok(
    typeof usageLog.latencyMs === "number" && usageLog.latencyMs > 0,
    `Expected positive latencyMs on ANTIGRAVITY usage log, got ${usageLog.latencyMs}`
  );

  const savedEnt = await prisma.exportEntity.findUniqueOrThrow({
    where: { id: todayRes.items[0].entityId! },
    include: { contacts: true },
  });
  assert.equal(savedEnt.generalEmail, "mgmt@dattashree-zz.com");
  const ccContact = savedEnt.contacts.find((c) => c.emailNormalized === "customercare@dattashree-zz.com");
  assert.ok(ccContact, "Sibling corporate domain contact email must be saved");
  assert.equal(ccContact.department, "SUPPORT", "Customer Care Hotline must be downgraded from COMMERCIAL -> SUPPORT");
});

test("Priority deep_company_research queue: claim + ingest + nextResearchAfter 90d reset + ASC NULLS LAST priority on audit/contact jobs", async () => {
  const priorityEpoch = new Date("1970-01-01T00:00:00.000Z");

  // 1. Seed 3 synthetic ZZ entities:
  //    - unqueuedHighFit (score 90, nextResearchAfter = null)
  //    - queuedPriorityNoSite (score 40, nextResearchAfter = 1970-01-01, no website yet)
  //    - queuedWithSite (score 30, nextResearchAfter = 1970-01-01, has website — tests priority ordering in audit/contact jobs)
  const unqueuedHighFit = await prisma.exportEntity.create({
    data: {
      countryCode: TEST_COUNTRY,
      canonicalName: "Unqueued High Fit Beauty ZZ Ltd",
      normalizedName: "unqueued high fit beauty zz",
      website: "https://unqueued-high-zz.example",
      rootDomain: "unqueued-high-zz.example",
      status: "ACTIVE",
      verificationStatus: "VERIFIED_GOV",
      baseFitScore: 90,
      nextResearchAfter: null,
    },
  });

  const queuedPriorityNoSite = await prisma.exportEntity.create({
    data: {
      countryCode: TEST_COUNTRY,
      canonicalName: "User Queued Priority Importer ZZ Corp",
      normalizedName: "user queued priority importer zz",
      website: null,
      rootDomain: null,
      status: "ACTIVE",
      verificationStatus: "UNVERIFIED_AI",
      baseFitScore: 40,
      nextResearchAfter: priorityEpoch,
    },
  });

  // Simulate POST /api/plan/importers/[id]/queue-research upserting the EMPTY epoch cache entry
  const queuedHash = computeRequestHash({ entityId: queuedPriorityNoSite.id });
  await prisma.exportApiCacheEntry.upsert({
    where: {
      provider_endpointKey_requestHash: {
        provider: TEST_PROVIDER,
        endpointKey: "deep_company_research",
        requestHash: queuedHash,
      },
    },
    create: {
      provider: TEST_PROVIDER,
      endpointKey: "deep_company_research",
      requestHash: queuedHash,
      canonicalParamsJson: {
        entityId: queuedPriorityNoSite.id,
        companyName: queuedPriorityNoSite.canonicalName,
        countryCode: TEST_COUNTRY,
        priority: "USER_REQUESTED",
      },
      status: "EMPTY",
      expiresAt: priorityEpoch,
      lockToken: null,
      lockExpiresAt: null,
    },
    update: {
      status: "EMPTY",
      expiresAt: priorityEpoch,
      lockToken: null,
      lockExpiresAt: null,
    },
  });

  // 2. Claim deep_company_research -> must claim ONLY queuedPriorityNoSite (even without website), skip unqueuedHighFit!
  const deepClaim = await claimAgentWork(prisma, {
    jobType: "deep_company_research",
    limit: 5,
    countryCode: TEST_COUNTRY,
    provider: TEST_PROVIDER,
  });
  assert.equal(deepClaim.skippedBusy, false);
  assert.equal(deepClaim.claimedCount, 1);
  assert.equal(deepClaim.items[0].entityId, queuedPriorityNoSite.id);
  assert.notEqual(deepClaim.items[0].entityId, unqueuedHighFit.id);
  assert.ok(deepClaim.jobMutexLockToken);
  assert.equal(deepClaim.ingestSchemaHint.jobSpecificItemKeys[0].startsWith("entityId"), true);

  // Verify cache entry transitioned atomically to IN_FLIGHT with active lockExpiresAt
  const inFlightCache = await prisma.exportApiCacheEntry.findUniqueOrThrow({
    where: { id: deepClaim.items[0].cacheEntryId },
  });
  assert.equal(inFlightCache.status, "IN_FLIGHT");
  assert.equal(inFlightCache.lockToken, deepClaim.items[0].lockToken);
  assert.ok(inFlightCache.lockExpiresAt && inFlightCache.lockExpiresAt.getTime() > Date.now());

  // 3. Ingest deep_company_research findings -> merges website/role/fit/contacts/brands/summary, resets nextResearchAfter +90d, completes cache lease & releases mutex
  const fixedNow = new Date("2026-12-08T09:00:00.000Z");
  const mockVerify: CitationVerifierFn = async (url) => ({
    url,
    finalUrl: url,
    rootDomain: new URL(url).hostname.replace(/^www\./, ""),
    ok: true,
    httpStatus: 200,
    title: "User Queued Priority Importer ZZ Corp - Official Brands",
    publishedDate: new Date("2026-11-01T00:00:00.000Z"),
  });

  const deepIngest = await ingestResearchPayload(
    prisma,
    {
      runId: deepClaim.runId!,
      jobType: "deep_company_research",
      jobMutexLockToken: deepClaim.jobMutexLockToken,
      items: [
        {
          itemKey: deepClaim.items[0].itemKey,
          cacheEntryId: deepClaim.items[0].cacheEntryId,
          lockToken: deepClaim.items[0].lockToken,
          countryCode: TEST_COUNTRY,
          entityId: queuedPriorityNoSite.id,
          companyName: queuedPriorityNoSite.canonicalName,
          website: "https://priority-importer-zz.example",
          generalEmail: "import@priority-importer-zz.example",
          entityRole: "IMPORTER_DISTRIBUTOR",
          factoryFit: "HIGH",
          obmFit: true,
          oemFit: true,
          carriedBrands: ["Carebeau", "Mistine"],
          aiOrigins: ["TH", "KR"],
          summaryTh: "ผลวิจัยเชิงลึกยืนยันว่าเป็นผู้นำเข้าเครื่องสำอาง B2B นำเข้าแบรนด์ไทยหลายแบรนด์",
          citations: ["https://priority-importer-zz.example/about-us"],
          evidencePublishedAt: "2026-11-01",
          confidenceScore: 75,
          contacts: [
            {
              contactType: "PERSON",
              fullName: "Nadia Rahman",
              jobTitle: "Head of Procurement",
              department: "PROCUREMENT",
              email: "nadia@priority-importer-zz.example",
            },
            {
              contactType: "ROLE_INBOX",
              email: "purchasing@priority-importer-zz.example",
            },
          ],
        },
      ],
    },
    { verifyCitationUrl: mockVerify, provider: TEST_PROVIDER, now: fixedNow }
  );

  assert.equal(deepIngest.autoApproved, 1);
  assert.equal(deepIngest.acceptedQuarantined, 0);
  assert.equal(deepIngest.rejected, 0);
  assert.equal(deepIngest.mutexReleased, true);

  // Check ExportResearchArtifact (1st-party verified auto-publishes while keeping entity UNVERIFIED_AI)
  const deepArt = await prisma.exportResearchArtifact.findUniqueOrThrow({
    where: { id: deepIngest.items[0].artifactId! },
  });
  assert.equal(deepArt.entityId, queuedPriorityNoSite.id);
  assert.equal(deepArt.researchType, "DEEP_COMPANY_RESEARCH");
  assert.equal(deepArt.sourceChannel, "LOCAL_ANTIGRAVITY_CRON");
  assert.equal(deepArt.reviewStatus, "APPROVED");
  assert.equal(
    (deepArt.structuredFindingsJson as Record<string, unknown>).autoApprovedFirstParty,
    true
  );
  assert.equal(Number(deepArt.costUsd), 0);
  assert.deepEqual(
    (deepArt.structuredFindingsJson as Record<string, unknown>).carriedBrands,
    ["Carebeau", "Mistine"]
  );

  // Check ExportEntity merged fields + nextResearchAfter reset to NOW + 90d!
  const updatedQueued = await prisma.exportEntity.findUniqueOrThrow({
    where: { id: queuedPriorityNoSite.id },
    include: { contacts: true },
  });
  assert.equal(updatedQueued.website, "https://priority-importer-zz.example");
  assert.equal(updatedQueued.rootDomain, "priority-importer-zz.example");
  assert.equal(updatedQueued.generalEmail, "import@priority-importer-zz.example");
  assert.equal(updatedQueued.entityRole, "IMPORTER_DISTRIBUTOR");
  assert.equal(updatedQueued.factoryFit, "HIGH");
  assert.equal(updatedQueued.obmFit, true);
  assert.equal(updatedQueued.oemFit, true);
  assert.ok(updatedQueued.nextResearchAfter);
  assert.equal(
    updatedQueued.nextResearchAfter!.getTime(),
    fixedNow.getTime() + API_CACHE_TTL_MS.SUCCESS,
    "nextResearchAfter must reset to NOW() + 90d"
  );
  assert.ok(
    updatedQueued.contacts.some(
      (c) => c.contactType === "PERSON" && c.fullName === "Nadia Rahman" && c.emailStatus === "UNVERIFIED"
    ),
    "PERSON contact must be upserted with UNVERIFIED status"
  );
  assert.ok(
    updatedQueued.contacts.some(
      (c) => c.contactType === "ROLE_INBOX" && c.emailNormalized === "purchasing@priority-importer-zz.example"
    ),
    "ROLE_INBOX contact must be upserted"
  );

  // Check cache lease completed as SUCCESS with lockToken=null
  const completedCache = await prisma.exportApiCacheEntry.findUniqueOrThrow({
    where: { id: deepClaim.items[0].cacheEntryId },
  });
  assert.equal(completedCache.status, "SUCCESS");
  assert.equal(completedCache.lockToken, null);
  assert.equal(completedCache.lockExpiresAt, null);

  // Subsequent deep_company_research claim must return 0 (no longer queued)
  const emptyDeepClaim = await claimAgentWork(prisma, {
    jobType: "deep_company_research",
    limit: 5,
    countryCode: TEST_COUNTRY,
    provider: TEST_PROVIDER,
  });
  assert.equal(emptyDeepClaim.skippedBusy, false);
  assert.equal(emptyDeepClaim.claimedCount, 0);

  // 4. Verify website_deep_audit & contact_catalog_verify prioritize nextResearchAfter ASC NULLS LAST
  const queuedLowFitWithSite = await prisma.exportEntity.create({
    data: {
      countryCode: TEST_COUNTRY,
      canonicalName: "Queued Low Score Priority ZZ Sdn Bhd",
      normalizedName: "queued low score priority zz",
      website: "https://queued-low-zz.example",
      rootDomain: "queued-low-zz.example",
      status: "ACTIVE",
      verificationStatus: "VERIFIED_GOV",
      baseFitScore: 45,
      nextResearchAfter: priorityEpoch,
    },
  });

  const auditPriorityClaim = await claimAgentWork(prisma, {
    jobType: "website_deep_audit",
    limit: 1,
    countryCode: TEST_COUNTRY,
    provider: TEST_PROVIDER,
  });
  assert.equal(auditPriorityClaim.claimedCount, 1);
  assert.equal(
    auditPriorityClaim.items[0].entityId,
    queuedLowFitWithSite.id,
    "website_deep_audit must pick user-queued entity FIRST over higher-fit unqueued entity"
  );
  if (auditPriorityClaim.jobMutexLockToken) {
    await releaseJobMutex(prisma, "website_deep_audit", auditPriorityClaim.jobMutexLockToken, TEST_PROVIDER);
  }

  const contactPriorityClaim = await claimAgentWork(prisma, {
    jobType: "contact_catalog_verify",
    limit: 1,
    countryCode: TEST_COUNTRY,
    provider: TEST_PROVIDER,
  });
  assert.equal(contactPriorityClaim.claimedCount, 1);
  assert.equal(
    contactPriorityClaim.items[0].entityId,
    queuedLowFitWithSite.id,
    "contact_catalog_verify must pick user-queued entity FIRST over higher-fit unqueued entity"
  );
  if (contactPriorityClaim.jobMutexLockToken) {
    await releaseJobMutex(
      prisma,
      "contact_catalog_verify",
      contactPriorityClaim.jobMutexLockToken,
      TEST_PROVIDER
    );
  }
});

test("Tiered Auto-Publish Gate: evaluateFirstPartyAutoApprove & Weekday 08:30-17:30 Sidecar Schedules", () => {
  // 1. Strict 1st-party live-verified discovery with brand mention on 1st-party site -> AUTO APPROVE
  assert.equal(
    evaluateFirstPartyAutoApprove({
      jobType: "brand_importer_discovery",
      hasFirstPartyCitation: true,
      hasFirstPartyBrandMention: true,
      requiresBrandMention: true,
      staleEvidence: false,
      effectiveConfidence: 75,
      countryMismatchCount: 0,
      verifiedCitationsCount: 1,
    }).autoApprove,
    true
  );

  // 2. Discovery where brand is only on 3rd-party press (NOT on company's own site) -> QUARANTINE
  assert.deepEqual(
    evaluateFirstPartyAutoApprove({
      jobType: "brand_importer_discovery",
      hasFirstPartyCitation: true,
      hasFirstPartyBrandMention: false,
      requiresBrandMention: true,
      staleEvidence: false,
      effectiveConfidence: 75,
      countryMismatchCount: 0,
      verifiedCitationsCount: 2,
    }),
    { autoApprove: false, reason: "BRAND_NOT_ON_FIRST_PARTY_SITE" }
  );

  // 3. Single uncorroborated 3rd-party citation -> AUTO REJECT; 2+ fresh corroborated 3rd-party -> AUTO APPROVE
  assert.equal(
    evaluateFirstPartyAutoApprove({
      jobType: "website_deep_audit",
      hasFirstPartyCitation: false,
      hasFirstPartyBrandMention: false,
      requiresBrandMention: false,
      staleEvidence: false,
      effectiveConfidence: 70,
      countryMismatchCount: 0,
      verifiedCitationsCount: 1,
    }).autoApprove,
    false
  );
  assert.equal(
    evaluateFirstPartyAutoApprove({
      jobType: "website_deep_audit",
      hasFirstPartyCitation: false,
      hasFirstPartyBrandMention: false,
      requiresBrandMention: false,
      staleEvidence: false,
      effectiveConfidence: 50,
      countryMismatchCount: 0,
      verifiedCitationsCount: 2,
    }).autoApprove,
    true
  );

  // 4. Stale (>24m), low confidence (<60 on 1st-party), or low-fit MNC -> AUTO REJECT
  assert.equal(
    evaluateFirstPartyAutoApprove({
      jobType: "deep_company_research",
      hasFirstPartyCitation: true,
      hasFirstPartyBrandMention: false,
      requiresBrandMention: false,
      staleEvidence: true,
      effectiveConfidence: 45,
      countryMismatchCount: 0,
      verifiedCitationsCount: 1,
    }).autoApprove,
    false
  );
  assert.equal(
    evaluateFirstPartyAutoApprove({
      jobType: "contact_catalog_verify",
      hasFirstPartyCitation: true,
      hasFirstPartyBrandMention: false,
      requiresBrandMention: false,
      staleEvidence: false,
      effectiveConfidence: 55,
      countryMismatchCount: 0,
      verifiedCitationsCount: 1,
    }).autoApprove,
    false
  );
  assert.deepEqual(
    evaluateFirstPartyAutoApprove({
      jobType: "website_deep_audit",
      hasFirstPartyCitation: true,
      hasFirstPartyBrandMention: false,
      requiresBrandMention: false,
      staleEvidence: false,
      effectiveConfidence: 75,
      countryMismatchCount: 0,
      verifiedCitationsCount: 1,
      isLowFitNonTarget: true,
    }),
    { autoApprove: false, reason: "LOW_FIT_NON_TARGET" }
  );

  // 5. Wave 1-2 cold-start coverage includes all empty priority markets & benchmark Thai brands
  for (const code of ["ID", "AU", "MM", "LA", "JP", "TW", "KH", "HK", "US", "GB", "NG"]) {
    assert.ok(
      (BRAND_DISCOVERY_COUNTRIES as readonly string[]).includes(code),
      `BRAND_DISCOVERY_COUNTRIES must include ${code}`
    );
  }
  assert.ok(COLD_START_THAI_BRANDS.length >= 10);
  assert.ok((COLD_START_THAI_BRANDS as readonly string[]).includes("carebeau"));
});

test("Per-Country AI Research Target Scope: fail-closed when 0 selected, strict scoping when toggled ON", async () => {
  const originalRow = await prisma.systemConfig.findUnique({
    where: { id: AI_TARGET_COUNTRIES_CONFIG_ID },
    select: { googleRefreshToken: true },
  });

  try {
    // 1. Domestic TH and synthetic ZZ are strictly rejected
    await assert.rejects(() => toggleAiTargetCountry(prisma, "TH", true), /domestic/i);
    await assert.rejects(() => toggleAiTargetCountry(prisma, "ZZ", true), /synthetic/i);

    // 2. Clear all target countries -> Fail-Closed: ALL 4 unattended cron jobs claim 0 items!
    await setAiTargetCountries(prisma, []);
    const emptyState = await getAiTargetCountries(prisma);
    assert.deepEqual(emptyState.countries, []);

    for (const jobType of [
      "brand_importer_discovery",
      "website_deep_audit",
      "contact_catalog_verify",
      "deep_company_research",
    ] as const) {
      const res = await claimAgentWork(prisma, {
        jobType,
        limit: 3,
        provider: TEST_PROVIDER,
      });
      assert.equal(res.claimedCount, 0, `${jobType} MUST claim 0 items when no AI target countries are selected`);
      assert.equal(res.skippedNoTargetCountries, true, `${jobType} MUST flag skippedNoTargetCountries=true`);
      assert.deepEqual(res.targetCountries, []);
      assert.equal(res.jobMutexLockToken, null, `${jobType} MUST release mutex immediately`);
    }

    // 3. Toggle ONLY "PH" ON -> unattended cron claims strictly within ["PH"] (zero leak to other countries)
    const toggledOn = await toggleAiTargetCountry(prisma, "ph", true);
    assert.equal(toggledOn.enabled, true);
    assert.deepEqual(toggledOn.countries, ["PH"]);

    const phDiscoveryClaim = await claimAgentWork(prisma, {
      jobType: "brand_importer_discovery",
      limit: 2,
      provider: TEST_PROVIDER,
    });
    assert.equal(phDiscoveryClaim.skippedNoTargetCountries, false);
    assert.deepEqual(phDiscoveryClaim.targetCountries, ["PH"]);
    assert.ok(phDiscoveryClaim.claimedCount > 0, "Selected target country PH should claim cold-start/listing brands");
    for (const item of phDiscoveryClaim.items) {
      assert.equal(item.countryCode, "PH", "Every claimed item MUST strictly match selected target country PH");
    }
    if (phDiscoveryClaim.jobMutexLockToken) {
      await releaseJobMutex(prisma, "brand_importer_discovery", phDiscoveryClaim.jobMutexLockToken, TEST_PROVIDER);
    }

    // 4. Toggle "PH" back OFF -> returns to empty []
    const toggledOff = await toggleAiTargetCountry(prisma, "PH");
    assert.equal(toggledOff.enabled, false);
    assert.deepEqual(toggledOff.countries, []);
  } finally {
    // Clean up any synthetic test leases & restore exact original DB state
    await prisma.exportApiCacheEntry.deleteMany({
      where: { provider: TEST_PROVIDER },
    });
    if (originalRow) {
      await prisma.systemConfig.upsert({
        where: { id: AI_TARGET_COUNTRIES_CONFIG_ID },
        create: {
          id: AI_TARGET_COUNTRIES_CONFIG_ID,
          googleRefreshToken: originalRow.googleRefreshToken,
        },
        update: {
          googleRefreshToken: originalRow.googleRefreshToken,
        },
      });
    } else {
      await prisma.systemConfig.deleteMany({
        where: { id: AI_TARGET_COUNTRIES_CONFIG_ID },
      });
    }
  }
});
