import { createCipheriv, createHash, randomBytes } from "node:crypto";
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { PrismaClient } from "@prisma/client";
import { computeRequestHash } from "./api-cache-lease";
import {
  enrichEntityContactsWaterfall,
  extractPublicContactsFromHtmlOrText,
  markDepartedContactsForLinkedinSlug,
} from "./contact-enrichment";
import { isNonTargetMncOrNoise } from "./entity-normalizer";
import { resolveOrCreateEntity, upsertEntityContact } from "./entity-resolver";
import {
  mergeContactFields,
  shouldDowngradeCommercialToB2cSupport,
  type ExportContactMutableState,
} from "./survivorship-merger";
import {
  claimAgentWork,
  extractPublicContactsFromText,
} from "../../../../scripts/export-agent-job";
import { decryptCliStoredSecret } from "../../../../scripts/enrich-export-contacts";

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
const TEST_CRON_PROVIDER = "ZZ_DB3_TEST_CRON";
const TEST_DOMAINS = [
  "zz-stagea-test.example",
  "zz-captcha-test.example",
  "zz-waterfall-cache.example",
  "zz-depart-new.example",
  "zz-depart-old.example",
  "zz-bounced-test.example",
  "zz-large-cache.example",
];
const TEST_EMAILS = [
  "sarah.buyer@zz-waterfall-cache.example",
  "info@zz-waterfall-cache.example",
  "bounced.old@zz-bounced-test.example",
];
const prisma = new PrismaClient();

function buildSyntheticCacheHashes(): string[] {
  const hashes: string[] = [];
  for (const d of TEST_DOMAINS) {
    hashes.push(computeRequestHash({ rootDomain: d }));
    hashes.push(computeRequestHash({ rootDomain: d, countryCode: TEST_COUNTRY }));
  }
  for (const e of TEST_EMAILS) {
    hashes.push(computeRequestHash({ email: e }));
  }
  return hashes;
}

async function cleanupSyntheticEnrichData(): Promise<void> {
  const zzEntities = await prisma.exportEntity.findMany({
    where: { countryCode: TEST_COUNTRY },
    select: { id: true },
  });
  const ids = zzEntities.map((e) => e.id);
  const hashes = buildSyntheticCacheHashes();

  // Delete synthetic API cache & usage logs ONLY for our synthetic domains/test provider
  const synthCacheEntries = await prisma.exportApiCacheEntry.findMany({
    where: {
      OR: [{ provider: TEST_CRON_PROVIDER }, { requestHash: { in: hashes } }],
    },
    select: { id: true },
  });
  const cacheIds = synthCacheEntries.map((c) => c.id);

  await prisma.exportResearchArtifact.deleteMany({
    where: {
      OR: [{ countryCode: TEST_COUNTRY }, ...(ids.length ? [{ entityId: { in: ids } }] : [])],
    },
  });

  await prisma.exportApiUsageLog.deleteMany({
    where: {
      OR: [
        { provider: TEST_CRON_PROVIDER },
        { requestHash: { in: hashes } },
        ...(cacheIds.length ? [{ cacheEntryId: { in: cacheIds } }] : []),
      ],
    },
  });

  if (cacheIds.length > 0) {
    await prisma.exportApiCacheEntry.deleteMany({
      where: { id: { in: cacheIds } },
    });
  }

  await prisma.exportMarketListing.deleteMany({
    where: { countryCode: TEST_COUNTRY },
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
}

before(async () => {
  await cleanupSyntheticEnrichData();
});

after(async () => {
  try {
    await cleanupSyntheticEnrichData();
    const hashes = buildSyntheticCacheHashes();
    const [leftoverEntities, leftoverCache, leftoverUsage, leftoverListings] = await Promise.all([
      prisma.exportEntity.count({ where: { countryCode: TEST_COUNTRY } }),
      prisma.exportApiCacheEntry.count({
        where: { OR: [{ provider: TEST_CRON_PROVIDER }, { requestHash: { in: hashes } }] },
      }),
      prisma.exportApiUsageLog.count({
        where: { OR: [{ provider: TEST_CRON_PROVIDER }, { requestHash: { in: hashes } }] },
      }),
      prisma.exportMarketListing.count({ where: { countryCode: TEST_COUNTRY } }),
    ]);
    assert.equal(leftoverEntities, 0, "Zero synthetic ZZ entities must remain");
    assert.equal(leftoverCache, 0, "Zero synthetic cache entries must remain");
    assert.equal(leftoverUsage, 0, "Zero synthetic usage logs must remain");
    assert.equal(leftoverListings, 0, "Zero synthetic market listings must remain");
  } finally {
    await prisma.$disconnect();
  }
});

// ============================================================================
// 1. Pure Unit Tests: SME Sole-Inbox Guard & Broadened Local Phone Extraction
// ============================================================================

test("survivorship-merger: SME sole-inboxes stay COMMERCIAL while giant B2C hotlines downgrade to SUPPORT", () => {
  // SME sole-inboxes MUST stay COMMERCIAL
  assert.equal(
    shouldDowngradeCommercialToB2cSupport({
      email: "customercare@vanityconnections.com",
      jobTitle: null,
    }),
    false
  );
  assert.equal(
    shouldDowngradeCommercialToB2cSupport({
      email: "cus_ser@eritagroup.com",
      jobTitle: "Customer Service",
    }),
    false
  );

  // Giant B2C consumer/parent hotlines MUST downgrade to SUPPORT
  assert.equal(
    shouldDowngradeCommercialToB2cSupport({
      jobTitle: "Customer Care Hotline",
      email: "customercare@pigeon.com.sg",
    }),
    true
  );
  assert.equal(
    shouldDowngradeCommercialToB2cSupport({
      jobTitle: "Consumer Care",
      email: "care@giant.com",
    }),
    true
  );
  assert.equal(
    shouldDowngradeCommercialToB2cSupport({
      jobTitle: "Parent Care WhatsApp",
      email: null,
    }),
    true
  );

  const blankInbox: ExportContactMutableState = {
    contactType: "ROLE_INBOX",
    emailStatus: "UNVERIFIED",
    outreachStatus: "NEW",
    lockedFields: [],
  };

  const smeRes = mergeContactFields(
    blankInbox,
    {
      email: "customercare@vanityconnections.com",
      department: "COMMERCIAL",
    },
    "T7_AI_AGENT",
    new Date("2026-12-08T00:00:00Z"),
    { entityRootDomain: "vanityconnections.com", countryCode: "PH" }
  );
  assert.equal(smeRes.merged.department, "COMMERCIAL", "SME sole-inbox must remain COMMERCIAL");

  const eritaRes = mergeContactFields(
    blankInbox,
    {
      email: "cus_ser@eritagroup.com",
      jobTitle: "Customer Service",
      department: "COMMERCIAL",
    },
    "T7_AI_AGENT",
    new Date("2026-12-08T00:00:00Z"),
    { entityRootDomain: "eritagroup.com", countryCode: "MY" }
  );
  assert.equal(eritaRes.merged.department, "COMMERCIAL", "cus_ser@eritagroup.com must remain COMMERCIAL");

  const hotlineRes = mergeContactFields(
    blankInbox,
    {
      email: "customercare@pigeon.com.sg",
      jobTitle: "Customer Care Hotline",
      department: "COMMERCIAL",
    },
    "T7_AI_AGENT",
    new Date("2026-12-08T00:00:00Z"),
    { entityRootDomain: "pigeon.com.sg", countryCode: "SG" }
  );
  assert.equal(hotlineRes.merged.department, "SUPPORT", "Customer Care Hotline must downgrade to SUPPORT");
});

test("contact-enrichment & fetch-page: captures local non-+ phone formats, sibling corporate emails, and mobile-only WhatsApp", () => {
  const sgHtml = `
    <html><body>
      <p>Updated 2026-12-08. Office Tel: (65) 6287 6454 | Mobile: +65 8686 3080</p>
      <a href="https://wa.me/6586863080">WhatsApp Us</a>
      <a href="https://wa.me/6562876454">Bad Landline WA</a>
      <a href="mailto:mgmt@dattashree.com">Email</a>
      <p>Ignore gmail: sales@gmail.com and asset logo@2x.png</p>
    </body></html>
  `;

  const sgExtracted = extractPublicContactsFromHtmlOrText(sgHtml, "dattashree.com.sg", "SG");
  assert.deepEqual(sgExtracted.emails, ["mgmt@dattashree.com"]);
  assert.ok(sgExtracted.phones.includes("+6562876454"), "Must capture local (65) 6287 6454");
  assert.ok(sgExtracted.phones.includes("+6586863080"));
  assert.deepEqual(
    sgExtracted.whatsappDigits,
    ["6586863080"],
    "Must capture ONLY mobile WhatsApp digits and reject fixed-line +65 6287 6454"
  );

  const myText = "Malaysia HQ Office: 03-6137 1177 | Sales: sales@eritagroup.com.my";
  const myExtracted = extractPublicContactsFromHtmlOrText(myText, "eritagroup.com", "MY");
  assert.deepEqual(myExtracted.emails, ["sales@eritagroup.com.my"]);
  assert.ok(myExtracted.phones.includes("+60361371177"), "Must capture local MY 03-6137 1177");
  assert.deepEqual(myExtracted.whatsappDigits, [], "MY landline 03-6137 1177 must NOT set whatsappDigits");

  // Also test scripts/export-agent-job.ts broadened extractPublicContactsFromText
  const agentExtracted = extractPublicContactsFromText(
    "Tel: (65) 6287 6454 and MY 03-6137 1177 and date 2026-12-08 email info@eritagroup.com",
    "eritagroup.com"
  );
  assert.ok(agentExtracted.phones.includes("(65) 6287 6454"));
  assert.ok(agentExtracted.phones.includes("03-6137 1177"));
  assert.ok(!agentExtracted.phones.some((p) => p.includes("2026")));
  assert.deepEqual(agentExtracted.emails, ["info@eritagroup.com"]);
});

// ============================================================================
// 2. Live Neon Round-Trip Tests: Stage A + Hunter/Apollo Cache + Departure
// ============================================================================

test("contact-enrichment LIVE Neon: Stage A website scrape (scoped CAPTCHA + mobile WA) + real CAPTCHA clean stop", async () => {
  const ent = await resolveOrCreateEntity(prisma, {
    countryCode: TEST_COUNTRY,
    canonicalName: "Stage A Beauty ZZ Pte Ltd",
    sourceTier: "T4_CORP_REGISTRY",
    website: "https://zz-stagea-test.example",
    enforceCountryConsistency: false,
  });

  const richBodyPadding = "Leading beauty and personal care distributor in regional retail markets. ".repeat(15);
  const mockFetch: typeof fetch = async (input) => {
    const url = String(input);
    if (url.endsWith("/contact")) {
      return new Response(
        `<html><head><title>Contact Us</title></head><body>${richBodyPadding}<div class="g-recaptcha"></div><p>Email: purchasing@zz-stagea-test.example</p><p>Phone: +65 6287 6454</p><a href="https://wa.me/6586863080">WA</a></body></html>`,
        { status: 200, headers: { "content-type": "text/html" } }
      );
    }
    return new Response(
      `<html><head><title>Home</title></head><body>${richBodyPadding}<p>Welcome to Stage A Beauty ZZ</p></body></html>`,
      { status: 200, headers: { "content-type": "text/html" } }
    );
  };

  const stageARes = await enrichEntityContactsWaterfall(prisma, ent.entityId, {
    freeWebsiteOnly: true,
    fetchImpl: mockFetch,
  });

  assert.equal(stageARes.websiteBlockedCaptcha, false);
  assert.equal(stageARes.generalEmail, "purchasing@zz-stagea-test.example");
  assert.equal(stageARes.estimatedCostUsd, 0);
  assert.ok(stageARes.contactsCreated >= 1);

  // Verify real HTTP 403 CAPTCHA stops cleanly without clobbering website
  const captchaEnt = await resolveOrCreateEntity(prisma, {
    countryCode: TEST_COUNTRY,
    canonicalName: "Captcha Blocked ZZ Corp",
    sourceTier: "T4_CORP_REGISTRY",
    website: "https://zz-captcha-test.example",
    enforceCountryConsistency: false,
  });
  const captchaFetch: typeof fetch = async () =>
    new Response("<html><title>Just a moment...</title></html>", {
      status: 403,
      headers: { "content-type": "text/html", "cf-mitigated": "challenge" },
    });

  const captchaRes = await enrichEntityContactsWaterfall(prisma, captchaEnt.entityId, {
    freeWebsiteOnly: true,
    fetchImpl: captchaFetch,
  });
  assert.equal(captchaRes.websiteBlockedCaptcha, true);
  assert.equal(captchaRes.websitePagesChecked, 1, "Must stop immediately on CAPTCHA without retrying");
  assert.equal(captchaRes.website, "https://zz-captcha-test.example", "Must never null-clobber website");
});

test("contact-enrichment LIVE Neon: Hunter + Apollo waterfall hits withApiFetchCache (2nd call $0), preserves lockedFields & outreachStatus, detects cross-company LinkedIn departure", async () => {
  const fixedNow = new Date("2026-12-08T10:00:00.000Z");

  // 1. Create target entity + pre-existing locked/contacted buyer contact
  const targetEnt = await resolveOrCreateEntity(prisma, {
    countryCode: TEST_COUNTRY,
    canonicalName: "Waterfall Cache ZZ Trading",
    sourceTier: "T2_GOV_FDA",
    website: "https://zz-waterfall-cache.example",
    enforceCountryConsistency: false,
  });

  const existingLockedContact = await prisma.exportEntityContact.create({
    data: {
      entityId: targetEnt.entityId,
      contactType: "PERSON",
      fullName: "Sarah Buyer",
      normalizedName: "sarah buyer",
      jobTitle: "Human Locked Title - Head of Buying",
      department: "PROCUREMENT",
      email: "sarah.buyer@zz-waterfall-cache.example",
      emailNormalized: "sarah.buyer@zz-waterfall-cache.example",
      emailStatus: "UNVERIFIED",
      employmentStatus: "ACTIVE",
      sourceProvider: "MANUAL",
      outreachStatus: "CONTACTED", // Law 4: MUST NEVER be reset by T5!
      lockedFields: ["jobTitle"], // Law 1: MUST NEVER be overwritten by T5!
    },
    select: { id: true },
  });

  // 2. Create OLD company holding ACTIVE contact with same LinkedIn slug as Apollo's Managing Director
  const oldEmployer = await resolveOrCreateEntity(prisma, {
    countryCode: TEST_COUNTRY,
    canonicalName: "Old Employer ZZ Cosmetics",
    sourceTier: "T4_CORP_REGISTRY",
    website: "https://zz-depart-old.example",
    enforceCountryConsistency: false,
  });

  const oldContactRes = await upsertEntityContact(
    prisma,
    oldEmployer.entityId,
    {
      contactType: "PERSON",
      fullName: "Alex Tan",
      jobTitle: "Former Import Manager",
      department: "PROCUREMENT",
      linkedinUrl: "https://www.linkedin.com/in/alex-tan-zz-exec/",
      sourceProvider: "SERP_LINKEDIN",
    },
    "T7_AI_AGENT",
    { entityRootDomain: "zz-depart-old.example", countryCode: TEST_COUNTRY, fetchedAt: fixedNow }
  );
  assert.equal(oldContactRes.action, "CREATED");

  let hunterDomainCalls = 0;
  let hunterVerifyCalls = 0;
  let apolloApiSearchCalls = 0;
  let apolloBulkMatchCalls = 0;

  const mockApiFetch: typeof fetch = async (input, init) => {
    const url = String(input);
    if (url.startsWith("https://api.hunter.io/v2/domain-search")) {
      hunterDomainCalls += 1;
      return new Response(
        JSON.stringify({
          data: {
            domain: "zz-waterfall-cache.example",
            emails: [
              {
                value: "sarah.buyer@zz-waterfall-cache.example",
                type: "personal",
                confidence: 92,
                first_name: "Sarah",
                last_name: "Buyer",
                position: "Purchasing Specialist", // Must NOT overwrite lockedFields=["jobTitle"]!
                department: "procurement",
                linkedin: "https://www.linkedin.com/in/sarah-buyer-zz",
                verification: { status: "unknown" }, // Triggers email-verifier!
              },
              {
                value: "info@zz-waterfall-cache.example",
                type: "generic",
                confidence: 88,
                verification: { status: "valid" },
              },
            ],
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }

    if (url.startsWith("https://api.hunter.io/v2/email-verifier")) {
      hunterVerifyCalls += 1;
      return new Response(
        JSON.stringify({
          data: {
            email: "sarah.buyer@zz-waterfall-cache.example",
            status: "valid",
            score: 96,
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }

    if (url === "https://api.apollo.io/api/v1/mixed_people/api_search") {
      apolloApiSearchCalls += 1;
      const reqHeaders = new Headers(init?.headers);
      assert.equal(reqHeaders.get("x-api-key"), "test-apollo-key");
      const reqBody = JSON.parse(String(init?.body || "{}")) as Record<string, unknown>;
      assert.ok(
        Array.isArray(reqBody.q_organization_domains_list),
        "Apollo api_search must send q_organization_domains_list as an array"
      );
      assert.deepEqual(reqBody.q_organization_domains_list, ["zz-waterfall-cache.example"]);
      assert.equal(reqBody.per_page, 5);
      return new Response(
        JSON.stringify({
          people: [
            {
              id: "apollo_person_alex_001",
              first_name: "Alex",
              title: "Managing Director",
              has_email: true,
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }

    if (url === "https://api.apollo.io/api/v1/people/bulk_match") {
      apolloBulkMatchCalls += 1;
      const reqHeaders = new Headers(init?.headers);
      assert.equal(reqHeaders.get("x-api-key"), "test-apollo-key");
      const reqBody = JSON.parse(String(init?.body || "{}")) as {
        reveal_personal_emails?: boolean;
        details?: Array<{ id?: string }>;
      };
      assert.equal(reqBody.reveal_personal_emails, false);
      assert.deepEqual(reqBody.details, [{ id: "apollo_person_alex_001" }]);
      return new Response(
        JSON.stringify({
          matches: [
            {
              id: "apollo_person_alex_001",
              name: "Alex Tan",
              title: "Managing Director",
              email: "alex.tan@zz-waterfall-cache.example",
              email_status: "verified",
              linkedin_url: "https://www.linkedin.com/in/alex-tan-zz-exec",
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }

    return new Response("Not Found", { status: 404 });
  };

  // RUN 1: Cold cache -> invokes Hunter domain-search + email-verifier + Apollo 2-step api_search -> bulk_match
  const run1 = await enrichEntityContactsWaterfall(prisma, targetEnt.entityId, {
    skipWebsiteScrape: true,
    hunterApiKey: "test-hunter-key",
    apolloApiKey: "test-apollo-key",
    fetchImpl: mockApiFetch,
    now: fixedNow,
  });

  assert.equal(hunterDomainCalls, 1);
  assert.equal(hunterVerifyCalls, 1);
  assert.equal(apolloApiSearchCalls, 1);
  assert.equal(apolloBulkMatchCalls, 1);
  assert.equal(run1.hunterCacheHit, false);
  assert.equal(run1.apolloCacheHit, false);
  assert.equal(run1.departedContactsMarked, 1, "Old employer contact with same linkedinSlug must be marked DEPARTED");
  assert.equal(
    run1.estimatedCostUsd,
    Number((0.017 + 0.017 + 0.02).toFixed(6)),
    "Cost must sum Hunter domain + Hunter verify + Apollo search"
  );

  // Verify T5 preserved lockedFields=["jobTitle"] and outreachStatus="CONTACTED", while upgrading emailStatus -> VERIFIED!
  const sarahReloaded = await prisma.exportEntityContact.findUniqueOrThrow({
    where: { id: existingLockedContact.id },
  });
  assert.equal(sarahReloaded.jobTitle, "Human Locked Title - Head of Buying", "lockedFields must be preserved");
  assert.equal(sarahReloaded.outreachStatus, "CONTACTED", "CRM outreachStatus must NEVER be overwritten by T5");
  assert.equal(sarahReloaded.emailStatus, "VERIFIED", "T5 Hunter verifier must promote UNVERIFIED -> VERIFIED");
  assert.ok(sarahReloaded.verifiedAt instanceof Date, "verifiedAt must be stamped on T5 verification");
  assert.equal(sarahReloaded.linkedinSlug, "sarah-buyer-zz");

  // Verify Cross-Company Departure Detection flipped Old Employer's contact to DEPARTED!
  const oldAlexReloaded = await prisma.exportEntityContact.findUniqueOrThrow({
    where: { id: oldContactRes.contactId! },
  });
  assert.equal(oldAlexReloaded.employmentStatus, "DEPARTED");

  // Verify Apollo contact created ACTIVE + VERIFIED at targetEnt
  const newAlex = await prisma.exportEntityContact.findUniqueOrThrow({
    where: {
      entityId_linkedinSlug: {
        entityId: targetEnt.entityId,
        linkedinSlug: "alex-tan-zz-exec",
      },
    },
  });
  assert.equal(newAlex.employmentStatus, "ACTIVE");
  assert.equal(newAlex.emailStatus, "VERIFIED");
  assert.equal(newAlex.department, "EXECUTIVE");

  // Check append-only ExportApiUsageLog count after Run 1
  const hashes = [
    computeRequestHash({ rootDomain: "zz-waterfall-cache.example" }),
    computeRequestHash({ email: "sarah.buyer@zz-waterfall-cache.example" }),
    computeRequestHash({ rootDomain: "zz-waterfall-cache.example", countryCode: TEST_COUNTRY }),
  ];
  const usageLogsAfterRun1 = await prisma.exportApiUsageLog.count({
    where: { requestHash: { in: hashes } },
  });
  assert.equal(usageLogsAfterRun1, 3, "Must create 3 append-only usage log entries on cold run");

  // RUN 2: Warm cache -> ZERO new HTTP calls, ZERO new usage logs, $0 cost!
  const run2 = await enrichEntityContactsWaterfall(prisma, targetEnt.entityId, {
    skipWebsiteScrape: true,
    hunterApiKey: "test-hunter-key",
    apolloApiKey: "test-apollo-key",
    fetchImpl: mockApiFetch,
    now: fixedNow,
  });

  assert.equal(hunterDomainCalls, 1, "2nd call MUST hit Hunter domain_search cache (0 HTTP calls)");
  assert.equal(hunterVerifyCalls, 1, "2nd call MUST hit Hunter email_verifier cache (0 HTTP calls)");
  assert.equal(apolloApiSearchCalls, 1, "2nd call MUST hit Apollo cache (0 api_search calls)");
  assert.equal(apolloBulkMatchCalls, 1, "2nd call MUST hit Apollo cache (0 bulk_match calls)");
  assert.equal(run2.hunterCacheHit, true);
  assert.equal(run2.apolloCacheHit, true);
  assert.equal(run2.estimatedCostUsd, 0, "2nd call MUST cost $0");

  const usageLogsAfterRun2 = await prisma.exportApiUsageLog.count({
    where: { requestHash: { in: hashes } },
  });
  assert.equal(usageLogsAfterRun2, 3, "Cache hit must not add extra paid usage log entries");

  // Direct standalone test of markDepartedContactsForLinkedinSlug returns 0 when already departed
  const depNoop = await markDepartedContactsForLinkedinSlug(
    prisma,
    targetEnt.entityId,
    "alex-tan-zz-exec"
  );
  assert.equal(depNoop.departedCount, 0);
});

test("export-agent-job LIVE Neon: claim excludes factoryFit=LOW and Job 1 detects Thai brands from title + normalizedBrand", async () => {
  // 1. Seed a factoryFit=LOW entity vs HIGH entity in ZZ
  const lowFitEnt = await resolveOrCreateEntity(prisma, {
    countryCode: TEST_COUNTRY,
    canonicalName: "Low Fit ZZ Corp",
    sourceTier: "T4_CORP_REGISTRY",
    website: "https://zz-depart-old.example",
    factoryFit: "LOW",
    enforceCountryConsistency: false,
  });
  const highFitEnt = await resolveOrCreateEntity(prisma, {
    countryCode: TEST_COUNTRY,
    canonicalName: "High Fit ZZ Distributor",
    sourceTier: "T4_CORP_REGISTRY",
    website: "https://zz-depart-new.example",
    factoryFit: "HIGH",
    enforceCountryConsistency: false,
  });

  const auditClaim = await claimAgentWork(prisma, {
    jobType: "website_deep_audit",
    limit: 10,
    countryCode: TEST_COUNTRY,
    provider: TEST_CRON_PROVIDER,
  });
  assert.ok(auditClaim.claimedCount >= 1);
  assert.ok(
    auditClaim.items.some((i) => i.entityId === highFitEnt.entityId),
    "HIGH fit entity must be claimed"
  );
  assert.ok(
    auditClaim.items.every((i) => i.entityId !== lowFitEnt.entityId),
    "factoryFit=LOW entity must be excluded from website_deep_audit claim"
  );

  const contactClaim = await claimAgentWork(prisma, {
    jobType: "contact_catalog_verify",
    limit: 10,
    countryCode: TEST_COUNTRY,
    provider: TEST_CRON_PROVIDER,
  });
  assert.ok(
    contactClaim.items.every((i) => i.entityId !== lowFitEnt.entityId),
    "factoryFit=LOW entity must be excluded from contact_catalog_verify claim"
  );

  // 2. Seed ExportMarketListing where normalizedBrand="jam" ONLY matches Thai brand with title context ("Jam Rice Milk Soap")
  await prisma.exportMarketListing.create({
    data: {
      countryCode: TEST_COUNTRY,
      hsCode: "340111",
      platform: "watsons",
      query: "thai soap",
      title: "Jam Rice Milk Gluta Collagen Soap 65g",
      brand: "Jam",
      normalizedBrand: "jam",
      priceLocal: 120,
      currency: "USD",
      priceThb: 40,
      productUrl: "https://zz-store.example/jam-rice-milk-soap",
    },
  });

  const brandClaim = await claimAgentWork(prisma, {
    jobType: "brand_importer_discovery",
    limit: 5,
    countryCode: TEST_COUNTRY,
    provider: TEST_CRON_PROVIDER,
  });
  assert.equal(brandClaim.claimedCount, 1);
  assert.equal(brandClaim.items[0].normalizedBrand, "jam");
});

test("contact-enrichment regression #78: post-verifier BOUNCED excluded from generalEmail & departure, explicit null key disables env fallback, large cache stays <4KB", async () => {
  const fixedNow = new Date("2026-12-08T11:00:00.000Z");

  // 1. Create active contact at another company that MUST NOT be falsely marked DEPARTED by a BOUNCED email!
  const currentEmployer = await resolveOrCreateEntity(prisma, {
    countryCode: TEST_COUNTRY,
    canonicalName: "Current Employer ZZ Beauty",
    sourceTier: "T4_CORP_REGISTRY",
    website: "https://zz-depart-new.example",
    enforceCountryConsistency: false,
  });
  const activeContact = await upsertEntityContact(
    prisma,
    currentEmployer.entityId,
    {
      contactType: "PERSON",
      fullName: "Nadia Active",
      jobTitle: "Purchasing Director",
      department: "PROCUREMENT",
      linkedinUrl: "https://www.linkedin.com/in/nadia-active-zz-78/",
      sourceProvider: "SERP_LINKEDIN",
    },
    "T7_AI_AGENT",
    { entityRootDomain: "zz-depart-new.example", countryCode: TEST_COUNTRY, fetchedAt: fixedNow }
  );
  assert.equal(activeContact.action, "CREATED");

  const bouncedTarget = await resolveOrCreateEntity(prisma, {
    countryCode: TEST_COUNTRY,
    canonicalName: "Former Corp ZZ Cosmetics",
    sourceTier: "T4_CORP_REGISTRY",
    website: "https://zz-bounced-test.example",
    enforceCountryConsistency: false,
  });

  // 2. Explicit hunterApiKey: null / apolloApiKey: null MUST disable both stages even when env vars exist!
  const prevHunterEnv = process.env.HUNTER_API_KEY;
  const prevApolloEnv = process.env.APOLLO_API_KEY;
  process.env.HUNTER_API_KEY = "env-hunter-should-not-run";
  process.env.APOLLO_API_KEY = "env-apollo-should-not-run";
  let shouldNotCallCount = 0;
  try {
    const disabledRes = await enrichEntityContactsWaterfall(prisma, bouncedTarget.entityId, {
      skipWebsiteScrape: true,
      hunterApiKey: null,
      apolloApiKey: null,
      fetchImpl: async () => {
        shouldNotCallCount += 1;
        return new Response("unexpected", { status: 500 });
      },
      now: fixedNow,
    });
    assert.equal(shouldNotCallCount, 0, "Explicit null keys must disable Hunter/Apollo even when env vars are set");
    assert.deepEqual(disabledRes.stagesRun, []);
  } finally {
    if (prevHunterEnv === undefined) delete process.env.HUNTER_API_KEY;
    else process.env.HUNTER_API_KEY = prevHunterEnv;
    if (prevApolloEnv === undefined) delete process.env.APOLLO_API_KEY;
    else process.env.APOLLO_API_KEY = prevApolloEnv;
  }

  // 3. Hunter domain-search returns unknown -> email-verifier proves "invalid" (BOUNCED);
  //    Apollo also returns "bounced" for same LinkedIn slug -> NEITHER may write generalEmail OR mark Nadia DEPARTED!
  const bouncedMockFetch: typeof fetch = async (input) => {
    const url = String(input);
    if (url.startsWith("https://api.hunter.io/v2/domain-search")) {
      return new Response(
        JSON.stringify({
          data: {
            domain: "zz-bounced-test.example",
            emails: [
              {
                value: "bounced.old@zz-bounced-test.example",
                type: "personal",
                confidence: 70,
                first_name: "Nadia",
                last_name: "Active",
                position: "Buyer",
                linkedin: "https://www.linkedin.com/in/nadia-active-zz-78",
                verification: { status: "unknown" },
              },
            ],
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }
    if (url.startsWith("https://api.hunter.io/v2/email-verifier")) {
      return new Response(
        JSON.stringify({
          data: {
            email: "bounced.old@zz-bounced-test.example",
            status: "invalid",
            score: 0,
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }
    if (url === "https://api.apollo.io/api/v1/mixed_people/api_search") {
      return new Response(
        JSON.stringify({
          people: [{ id: "apollo_bounced_nadia_1", has_email: true }],
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }
    if (url === "https://api.apollo.io/api/v1/people/bulk_match") {
      return new Response(
        JSON.stringify({
          matches: [
            {
              id: "apollo_bounced_nadia_1",
              name: "Nadia Active",
              title: "Former Buyer",
              email: "bounced.old@zz-bounced-test.example",
              email_status: "bounced",
              linkedin_url: "https://www.linkedin.com/in/nadia-active-zz-78",
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }
    return new Response("Not Found", { status: 404 });
  };

  const bouncedRes = await enrichEntityContactsWaterfall(prisma, bouncedTarget.entityId, {
    skipWebsiteScrape: true,
    hunterApiKey: "test-hunter",
    apolloApiKey: "test-apollo",
    fetchImpl: bouncedMockFetch,
    now: fixedNow,
  });

  assert.equal(bouncedRes.generalEmail, null, "Post-verifier BOUNCED email must NEVER populate entity.generalEmail");
  assert.equal(bouncedRes.departedContactsMarked, 0, "BOUNCED contact must NEVER trigger cross-company DEPARTED");

  const nadiaReloaded = await prisma.exportEntityContact.findUniqueOrThrow({
    where: { id: activeContact.contactId! },
  });
  assert.equal(nadiaReloaded.employmentStatus, "ACTIVE", "Active contact at current employer must remain ACTIVE");

  // 4. Large 10-candidate verbose Hunter response stays < 4KB in ExportApiCacheEntry (never _truncated)
  const largeEnt = await resolveOrCreateEntity(prisma, {
    countryCode: TEST_COUNTRY,
    canonicalName: "Large Cache ZZ Distributor",
    sourceTier: "T4_CORP_REGISTRY",
    website: "https://zz-large-cache.example",
    enforceCountryConsistency: false,
  });

  const verboseEmails = Array.from({ length: 10 }, (_, idx) => ({
    value: `executive.purchasing.director.${idx}@zz-large-cache.example`,
    type: "personal",
    confidence: 95,
    first_name: `VerboseFirstName${idx}`,
    last_name: `VerboseLastName${idx}`,
    position: `Senior International Cosmetics Procurement & Regional Category Buying Director Division ${idx} `.repeat(3),
    linkedin: `https://www.linkedin.com/in/verbose-cosmetics-procurement-director-profile-${idx}-2026`,
    phone_number: "+65 8686 3080",
    verification: { status: "valid" },
  }));

  await enrichEntityContactsWaterfall(prisma, largeEnt.entityId, {
    skipWebsiteScrape: true,
    hunterApiKey: "test-hunter",
    apolloApiKey: null,
    verifyTopHunterEmails: 0,
    fetchImpl: async () =>
      new Response(JSON.stringify({ data: { domain: "zz-large-cache.example", emails: verboseEmails } }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    now: fixedNow,
  });

  const largeCacheRow = await prisma.exportApiCacheEntry.findUniqueOrThrow({
    where: {
      provider_endpointKey_requestHash: {
        provider: "HUNTER",
        endpointKey: "domain_search",
        requestHash: computeRequestHash({ rootDomain: "zz-large-cache.example" }),
      },
    },
  });
  const summaryObj = largeCacheRow.responseSummaryJson as Record<string, unknown>;
  assert.equal(summaryObj._truncated, undefined, "Hunter cache payload must never trigger 4KB truncation wrapper");
  assert.ok(Array.isArray(summaryObj.candidates) && summaryObj.candidates.length > 0);
  assert.ok(Buffer.byteLength(JSON.stringify(summaryObj), "utf8") <= 3800);

  // 5. Verify CLI DB-stored secret decryption matches config.ts env1 AES-256-GCM format & Mizuhada MNC filter
  assert.equal(
    isNonTargetMncOrNoise("MIZUHADA GROUP MLS SDN. BHD."),
    true,
    "Thai MizuMi subsidiary Mizuhada must be flagged as non-target brand-owner"
  );

  const prevEncKey = process.env.EXPORT_CONFIG_ENCRYPTION_KEY;
  process.env.EXPORT_CONFIG_ENCRYPTION_KEY = "test-cli-secret-seed-2026";
  try {
    const keyBuf = createHash("sha256")
      .update("export-plan-secret:test-cli-secret-seed-2026")
      .digest();
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", keyBuf, iv);
    let ct = cipher.update("apollo_live_key_9999", "utf8", "base64");
    ct += cipher.final("base64");
    const tag = cipher.getAuthTag().toString("base64");
    const payload = `env1:${iv.toString("base64")}:${tag}:${ct}`;
    assert.equal(decryptCliStoredSecret(payload), "apollo_live_key_9999");
    assert.equal(decryptCliStoredSecret("env1:bad:bad:bad"), null);
  } finally {
    if (prevEncKey === undefined) delete process.env.EXPORT_CONFIG_ENCRYPTION_KEY;
    else process.env.EXPORT_CONFIG_ENCRYPTION_KEY = prevEncKey;
  }
});
