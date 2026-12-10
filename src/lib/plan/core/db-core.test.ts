import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { Prisma, PrismaClient } from "@prisma/client";
import {
  computeRequestHash,
  DEFAULT_JOB_MUTEX_PROVIDER,
  findDuplicateImporterInCountry,
  intakeManualImporter,
  MAX_SOURCE_SNAPSHOT_BYTES,
  recomputeExportEntityRollups,
  resolveActiveEntityId,
  resolveOrCreateEntity,
  softMergeExportEntities,
  upsertEntityContact,
} from "./index";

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
const prisma = new PrismaClient();

async function cleanupSyntheticEntities(): Promise<void> {
  const zzEntities = await prisma.exportEntity.findMany({
    where: { countryCode: TEST_COUNTRY },
    select: { id: true },
  });
  const ids = zzEntities.map((e) => e.id);

  // Delete child rows in FK-safe order (zero onDelete: Cascade!)
  await prisma.exportResearchArtifact.deleteMany({
    where: { OR: [{ countryCode: TEST_COUNTRY }, ...(ids.length ? [{ entityId: { in: ids } }] : [])] },
  });
  if (ids.length > 0) {
    await prisma.exportApiCacheEntry.deleteMany({
      where: {
        provider: DEFAULT_JOB_MUTEX_PROVIDER,
        endpointKey: "deep_company_research",
        requestHash: { in: ids.map((entityId) => computeRequestHash({ entityId })) },
      },
    });
    await prisma.exportEntityContact.deleteMany({ where: { entityId: { in: ids } } });
    await prisma.exportCountryBrandEntity.deleteMany({
      where: { OR: [{ countryCode: TEST_COUNTRY }, { entityId: { in: ids } }] },
    });
    await prisma.exportCustomsShipment.updateMany({
      where: {
        OR: [{ destinationCountry: TEST_COUNTRY }, { importerEntityId: { in: ids } }],
      },
      data: { canonicalShipmentId: null },
    });
    await prisma.exportCustomsShipment.deleteMany({
      where: {
        OR: [{ destinationCountry: TEST_COUNTRY }, { importerEntityId: { in: ids } }],
      },
    });
    await prisma.exportFdaRegistration.deleteMany({
      where: { OR: [{ countryCode: TEST_COUNTRY }, { entityId: { in: ids } }] },
    });
    await prisma.exportEntitySource.deleteMany({ where: { entityId: { in: ids } } });
    await prisma.exportEntityAlias.deleteMany({
      where: { OR: [{ countryCode: TEST_COUNTRY }, { entityId: { in: ids } }] },
    });
    // Clear self-FK pointers before removing entities
    await prisma.exportEntity.updateMany({
      where: { id: { in: ids } },
      data: { mergedIntoEntityId: null, parentGroupId: null },
    });
    await prisma.exportEntity.deleteMany({ where: { id: { in: ids } } });
  }
}

before(async () => {
  await cleanupSyntheticEntities();
});

after(async () => {
  try {
    await cleanupSyntheticEntities();
    const leftover = await prisma.exportEntity.count({ where: { countryCode: TEST_COUNTRY } });
    const leftoverAliases = await prisma.exportEntityAlias.count({
      where: { countryCode: TEST_COUNTRY },
    });
    const leftoverBl = await prisma.exportCustomsShipment.count({
      where: { destinationCountry: TEST_COUNTRY },
    });
    assert.equal(leftover, 0, "Zero synthetic ZZ entities must remain after test suite");
    assert.equal(leftoverAliases, 0, "Zero synthetic ZZ aliases must remain");
    assert.equal(leftoverBl, 0, "Zero synthetic ZZ B/L rows must remain");
  } finally {
    await prisma.$disconnect();
  }
});

test("Scenario (a): AI (T7) creates UNVERIFIED_AI -> Gov FDA (T2) resolves SAME entity, upgrades, preserves AI website/summary, blocks T7 overwrite", async () => {
  const t1 = new Date("2026-12-01T10:00:00.000Z");
  const t2 = new Date("2026-12-03T10:00:00.000Z");
  const t3 = new Date("2026-12-05T10:00:00.000Z");

  // 1. T7 AI Agent creates initial UNVERIFIED_AI entity with website, summary, role email & huge >16KB snapshot
  const aiCreate = await resolveOrCreateEntity(prisma, {
    countryCode: TEST_COUNTRY,
    canonicalName: "Beauty Hub ZZ Inc.",
    sourceTier: "T7_AI_AGENT",
    fetchedAt: t1,
    website: "https://www.beautyhub-zz.example",
    qualificationSummaryTh: "ตัวแทนนำเข้าแบรนด์ไทย A Bonne และ Yoko ในตลาดทดสอบ",
    aiOriginsJson: ["TH", "KR"],
    entityRole: "WHOLESALER",
    importExperience: "PROVEN_FDA", // Law 4: T7 MUST be blocked from setting PROVEN_FDA!
    verificationStatus: "VERIFIED_GOV", // Law 4: T7 MUST be blocked from setting VERIFIED_GOV!
    enforceCountryConsistency: false,
    source: {
      sourceType: "ANTIGRAVITY_LOCAL_AGENT",
      sourceRecordKey: "zz:ai:beautyhub:1",
      externalId: "   ", // Must be persisted as null, NEVER ""
      rawEntityName: "Beauty Hub ZZ Inc.",
      sourceSnapshotJson: { blob: "B".repeat(25_000) }, // Must be capped <= 16KB
    },
    contacts: [
      {
        fullName: "Executive Contact", // Placeholder MUST be rejected
        sourceProvider: "ANTIGRAVITY_LOCAL_AGENT",
      },
      {
        contactType: "ROLE_INBOX",
        email: "purchasing@beautyhub-zz.example",
        emailStatus: "VERIFIED", // Law 4: T7 MUST NOT set VERIFIED or verifiedAt!
        verifiedAt: t1,
        sourceProvider: "ANTIGRAVITY_LOCAL_AGENT",
      },
    ],
  });

  assert.equal(aiCreate.action, "CREATED");
  assert.ok(aiCreate.sourceId);

  const afterAi = await prisma.exportEntity.findUniqueOrThrow({
    where: { id: aiCreate.entityId },
    include: { sources: true, contacts: true },
  });
  assert.equal(afterAi.verificationStatus, "UNVERIFIED_AI");
  assert.equal(afterAi.importExperience, "UNKNOWN"); // PROVEN_FDA rejected by Law 4
  assert.equal(afterAi.website, "https://www.beautyhub-zz.example");
  assert.equal(afterAi.rootDomain, "beautyhub-zz.example");
  assert.equal(afterAi.qualificationSummaryTh, "ตัวแทนนำเข้าแบรนด์ไทย A Bonne และ Yoko ในตลาดทดสอบ");
  assert.equal(afterAi.sources.length, 1);
  assert.equal(afterAi.sources[0].externalId, null, "Blank externalId must persist as null");
  assert.ok(afterAi.sources[0].payloadHash);
  const snapBytes = Buffer.byteLength(JSON.stringify(afterAi.sources[0].sourceSnapshotJson), "utf8");
  assert.ok(snapBytes <= MAX_SOURCE_SNAPSHOT_BYTES, `Snapshot exceeded 16KB: ${snapBytes}`);

  // Contact verification: placeholder skipped, role inbox created UNVERIFIED with verifiedAt=null
  assert.equal(aiCreate.contactResults[0].action, "SKIPPED");
  assert.equal(aiCreate.contactResults[1].action, "CREATED");
  assert.equal(afterAi.contacts.length, 1);
  assert.equal(afterAi.contacts[0].emailNormalized, "purchasing@beautyhub-zz.example");
  assert.equal(afterAi.contacts[0].emailStatus, "UNVERIFIED");
  assert.equal(afterAi.contacts[0].verifiedAt, null);

  // 2. T2 Gov FDA arrives with legal name & official status (no website/summary)
  const govUpdate = await resolveOrCreateEntity(prisma, {
    countryCode: TEST_COUNTRY,
    canonicalName: "BEAUTY HUB ZZ SDN. BHD.",
    sourceTier: "T2_GOV_FDA",
    fetchedAt: t2,
    entityRole: "IMPORTER_DISTRIBUTOR",
    importExperience: "PROVEN_FDA",
    verificationStatus: "VERIFIED_GOV",
    enforceCountryConsistency: false,
    source: {
      sourceType: "MY_NPRA",
      sourceRecordKey: "zz:npra:beautyhub:1",
      rawEntityName: "BEAUTY HUB ZZ SDN. BHD.",
    },
  });

  assert.equal(govUpdate.entityId, aiCreate.entityId, "Gov FDA must resolve SAME entity (zero duplicate)");
  assert.equal(govUpdate.action, "UPDATED");

  const afterGov = await prisma.exportEntity.findUniqueOrThrow({
    where: { id: aiCreate.entityId },
  });
  assert.equal(afterGov.canonicalName, "BEAUTY HUB ZZ SDN. BHD.");
  assert.equal(afterGov.verificationStatus, "VERIFIED_GOV");
  assert.equal(afterGov.importExperience, "PROVEN_FDA");
  // T7 audited commercial role (fieldRank 60) is preserved over naive T2 FDA default (fieldRank 30) (#63)
  assert.equal(afterGov.entityRole, "WHOLESALER");
  // AI website, rootDomain, qualificationSummaryTh & aiOriginsJson MUST be preserved!
  assert.equal(afterGov.website, "https://www.beautyhub-zz.example");
  assert.equal(afterGov.rootDomain, "beautyhub-zz.example");
  assert.equal(afterGov.qualificationSummaryTh, "ตัวแทนนำเข้าแบรนด์ไทย A Bonne และ Yoko ในตลาดทดสอบ");
  assert.deepEqual(afterGov.aiOriginsJson, ["TH", "KR"]);

  // 3. Subsequent T7 AI run attempts to overwrite Gov canonicalName/status/importExperience -> BLOCKED,
  //    while T7 CAN refine commercial entityRole -> RETAIL_CHAIN (but CANNOT degrade to UNCLEAR)!
  const aiAttempt = await resolveOrCreateEntity(prisma, {
    countryCode: TEST_COUNTRY,
    canonicalName: "Beauty Hub ZZ Retail Shop",
    sourceTier: "T7_AI_AGENT",
    fetchedAt: t3,
    rootDomain: "beautyhub-zz.example",
    entityRole: "RETAIL_CHAIN",
    importExperience: "LIKELY",
    verificationStatus: "UNVERIFIED_AI",
    enforceCountryConsistency: false,
  });

  assert.equal(aiAttempt.entityId, aiCreate.entityId);
  const afterAiRetry = await prisma.exportEntity.findUniqueOrThrow({
    where: { id: aiCreate.entityId },
  });
  assert.equal(afterAiRetry.canonicalName, "BEAUTY HUB ZZ SDN. BHD.", "T7 must NOT overwrite T2 Gov name");
  assert.equal(afterAiRetry.entityRole, "RETAIL_CHAIN", "T7 website audit CAN refine commercial entityRole");
  assert.equal(afterAiRetry.verificationStatus, "VERIFIED_GOV");
  assert.equal(afterAiRetry.importExperience, "PROVEN_FDA");

  // Attempting to degrade entityRole back to UNCLEAR must still be blocked
  await resolveOrCreateEntity(prisma, {
    countryCode: TEST_COUNTRY,
    canonicalName: "BEAUTY HUB ZZ SDN. BHD.",
    sourceTier: "T7_AI_AGENT",
    fetchedAt: new Date("2026-12-06T10:00:00.000Z"),
    rootDomain: "beautyhub-zz.example",
    entityRole: "UNCLEAR",
    enforceCountryConsistency: false,
  });
  const afterUnclearAttempt = await prisma.exportEntity.findUniqueOrThrow({
    where: { id: aiCreate.entityId },
  });
  assert.equal(afterUnclearAttempt.entityRole, "RETAIL_CHAIN", "T7 must NOT degrade known role to UNCLEAR");

  // 4. Contact survivorship via upsertEntityContact: T5 verifies email -> T7 cannot downgrade VERIFIED or outreachStatus
  const t5Contact = await upsertEntityContact(
    prisma,
    aiCreate.entityId,
    {
      contactType: "ROLE_INBOX",
      email: "purchasing@beautyhub-zz.example",
      emailStatus: "VERIFIED",
      verifiedAt: t2,
      jobTitle: "Import Desk",
      sourceProvider: "APOLLO",
    },
    "T5_VERIFIED_CONTACT_API",
    { entityRootDomain: "beautyhub-zz.example", countryCode: TEST_COUNTRY, fetchedAt: t2 }
  );
  assert.equal(t5Contact.action, "UPDATED");

  // Human marks outreachStatus = REPLIED
  await upsertEntityContact(
    prisma,
    aiCreate.entityId,
    {
      email: "purchasing@beautyhub-zz.example",
      outreachStatus: "REPLIED",
      sourceProvider: "MANUAL",
    },
    "T1_HUMAN_LOCKED",
    { entityRootDomain: "beautyhub-zz.example", countryCode: TEST_COUNTRY, fetchedAt: t3 }
  );

  // T7 tries to reset outreachStatus & downgrade emailStatus -> blocked
  await upsertEntityContact(
    prisma,
    aiCreate.entityId,
    {
      email: "purchasing@beautyhub-zz.example",
      emailStatus: "UNVERIFIED",
      outreachStatus: "NEW",
      sourceProvider: "ANTIGRAVITY_LOCAL_AGENT",
    },
    "T7_AI_AGENT",
    { entityRootDomain: "beautyhub-zz.example", countryCode: TEST_COUNTRY, fetchedAt: t3 }
  );

  const finalContact = await prisma.exportEntityContact.findUniqueOrThrow({
    where: { id: t5Contact.contactId! },
  });
  assert.equal(finalContact.emailStatus, "VERIFIED");
  assert.ok(finalContact.verifiedAt);
  assert.equal(finalContact.outreachStatus, "REPLIED");
});

test("Scenario (b): Human lockedFields blocks T6/T7 overwrites of phone & entityRole", async () => {
  const created = await resolveOrCreateEntity(prisma, {
    countryCode: TEST_COUNTRY,
    canonicalName: "Locked Cosmetics ZZ Ltd",
    sourceTier: "T1_HUMAN_LOCKED",
    phone: "+1-415-555-0199",
    entityRole: "RETAIL_CHAIN",
    autoLockHumanEdits: true,
    enforceCountryConsistency: false,
  });

  const lockedRow = await prisma.exportEntity.findUniqueOrThrow({
    where: { id: created.entityId },
  });
  assert.ok(lockedRow.lockedFields.includes("phone"));
  assert.ok(lockedRow.lockedFields.includes("entityRole"));

  // T6 Google Places tries to overwrite phone; T7 AI tries to overwrite entityRole
  const placesAttempt = await resolveOrCreateEntity(prisma, {
    countryCode: TEST_COUNTRY,
    canonicalName: "Locked Cosmetics ZZ Ltd",
    sourceTier: "T6_GOOGLE_PLACES",
    phone: "+1-415-555-9999",
    entityRole: "WHOLESALER",
    enforceCountryConsistency: false,
  });
  assert.equal(placesAttempt.entityId, created.entityId);
  assert.ok(
    placesAttempt.mergeResult.skippedFields.some(
      (s) => s.field === "phone" && s.reason === "LOCKED_FIELD"
    )
  );
  assert.ok(
    placesAttempt.mergeResult.skippedFields.some(
      (s) => s.field === "entityRole" && s.reason === "LOCKED_FIELD"
    )
  );

  const aiAttempt = await resolveOrCreateEntity(prisma, {
    countryCode: TEST_COUNTRY,
    canonicalName: "Locked Cosmetics ZZ Ltd",
    sourceTier: "T7_AI_AGENT",
    phone: "+1-415-555-7777",
    entityRole: "SALON_EQUIPMENT",
    enforceCountryConsistency: false,
  });
  assert.equal(aiAttempt.entityId, created.entityId);

  const afterAttempts = await prisma.exportEntity.findUniqueOrThrow({
    where: { id: created.entityId },
  });
  assert.equal(afterAttempts.phone, "+1-415-555-0199");
  assert.equal(afterAttempts.entityRole, "RETAIL_CHAIN");
});

test("Scenario (c): softMergeExportEntities merges B -> A, reparents all children safely, and stops zombie re-creation", async () => {
  const entA = await resolveOrCreateEntity(prisma, {
    countryCode: TEST_COUNTRY,
    canonicalName: "Alpha Cosmetic Distributors ZZ Corp",
    sourceTier: "T2_GOV_FDA",
    website: "https://alpha-zz.example",
    entityRole: "IMPORTER_DISTRIBUTOR",
    enforceCountryConsistency: false,
    source: {
      sourceType: "MY_NPRA",
      sourceRecordKey: "zz:merge:alpha:1",
    },
    contacts: [
      {
        fullName: "Nadia Tan",
        email: "buyer@alpha-zz.example",
        emailStatus: "VERIFIED",
        verifiedAt: new Date("2026-12-01T00:00:00.000Z"),
        providerSignalsJson: { apolloId: "ap_alpha_1", sourceTag: "alpha" },
        sourceProvider: "APOLLO",
      },
    ],
  });

  const entB = await resolveOrCreateEntity(prisma, {
    countryCode: TEST_COUNTRY,
    canonicalName: "Beta Beauty Wholesale ZZ LLC",
    sourceTier: "T3_CUSTOMS_BL",
    phone: "+1-415-555-0188",
    entityRole: "IMPORTER_DISTRIBUTOR",
    enforceCountryConsistency: false,
    source: {
      sourceType: "BL_CSV",
      sourceRecordKey: "zz:merge:beta:1",
    },
    contacts: [
      {
        // Duplicate email with A -> must merge cleanly without P2002 while preserving outreachStatus/lockedFields/signals
        fullName: "Nadia Tan",
        jobTitle: "Head of Purchasing",
        email: "buyer@alpha-zz.example",
        providerSignalsJson: { betaFlag: true, sourceTag: "beta" },
        sourceProvider: "WEBSITE_SCRAPE",
      },
      {
        // Distinct contact -> must reparent to A
        fullName: "Marco Reyes",
        email: "marco@beta-zz.example",
        sourceProvider: "WEBSITE_SCRAPE",
      },
    ],
  });

  // Simulate human locks on entB's phone & duplicate contact's outreachStatus="REPLIED" + lockedFields
  await prisma.exportEntity.update({
    where: { id: entB.entityId },
    data: { lockedFields: ["phone"] },
  });
  await prisma.exportEntityContact.update({
    where: { id: entA.contactResults[0].contactId! },
    data: { lockedFields: ["jobTitle"] },
  });
  await prisma.exportEntityContact.update({
    where: { id: entB.contactResults[0].contactId! },
    data: { outreachStatus: "REPLIED", lockedFields: ["email"] },
  });

  // Add FDA SKU, B/L shipment, overlapping ExportCountryBrandEntity, and ResearchArtifact on B (and overlapping brand link on A)
  await prisma.exportFdaRegistration.create({
    data: {
      entityId: entB.entityId,
      countryCode: TEST_COUNTRY,
      registrySource: "MY_NPRA",
      recordKey: "reg:ZZ-MERGE-001",
      registrationNo: "ZZ-MERGE-001",
      brandName: "A Bonne",
      normalizedBrand: "a bonne",
      productName: "A Bonne Spa Milk Salt 350g",
      hsCode6: "330730",
      originCountry: "TH",
      status: "ACTIVE",
      notifiedDate: new Date("2026-07-15T00:00:00.000Z"),
    },
  });

  await prisma.exportCustomsShipment.create({
    data: {
      importerEntityId: entB.entityId,
      originCountry: "TH",
      destinationCountry: TEST_COUNTRY,
      shipmentDate: new Date("2026-09-10T00:00:00.000Z"),
      hsCode: "33073000",
      declaredHs6: "330730",
      inferredHs6: "330730",
      consigneeRole: "IMPORTER",
      exporterName: "A Bonne Thailand Co Ltd",
      normalizedExporter: "a bonne thailand",
      detectedBrands: ["a bonne"],
      valueUsd: new Prisma.Decimal("25000.00"),
      weightKg: new Prisma.Decimal("1200.0000"),
      sourceProvider: "SEAIR_CSV",
      importBatchId: "batch_zz_merge",
      providerRowKey: "zz:merge:bl:1",
    },
  });

  await prisma.exportCountryBrandEntity.createMany({
    data: [
      {
        countryCode: TEST_COUNTRY,
        normalizedBrand: "a bonne",
        displayBrand: "A Bonne",
        entityId: entA.entityId,
        evidenceType: "FDA_BRAND_ACTIVE",
        confidenceScore: 85,
        reviewStatus: "APPROVED",
        activeSkuOrShipmentCount: 2,
      },
      {
        countryCode: TEST_COUNTRY,
        normalizedBrand: "a bonne",
        displayBrand: "A Bonne",
        entityId: entB.entityId,
        evidenceType: "FDA_BRAND_ACTIVE",
        confidenceScore: 95,
        reviewStatus: "APPROVED",
        activeSkuOrShipmentCount: 3,
      },
    ],
  });

  await prisma.exportResearchArtifact.create({
    data: {
      entityId: entB.entityId,
      countryCode: TEST_COUNTRY,
      researchType: "WEBSITE_DEEP_AUDIT",
      sourceChannel: "LOCAL_ANTIGRAVITY_CRON",
      agentRunId: "zz-merge-artifact-1",
      promptOrQuery: "Audit Beta Beauty Wholesale ZZ",
      summaryTh: "สรุปผลการตรวจเว็บ Beta Beauty",
      modelUsed: "antigravity-ultra-local",
    },
  });

  // Execute transactional soft-merge B -> A
  const mergeRes = await softMergeExportEntities(prisma, {
    sourceId: entB.entityId,
    targetId: entA.entityId,
    reason: "Confirmed same legal entity via shared buyer & address",
    actorId: "admin_zz",
  });

  assert.equal(mergeRes.merged, true);
  assert.equal(mergeRes.conflictBlocked, false);
  assert.equal(mergeRes.reparentedCounts.sources, 1);
  assert.equal(mergeRes.reparentedCounts.fdaRegistrations, 1);
  assert.equal(mergeRes.reparentedCounts.customsShipments, 1);
  assert.equal(mergeRes.reparentedCounts.contacts, 1); // 1 reparented, 1 deduplicated
  assert.equal(mergeRes.reparentedCounts.researchArtifacts, 1);
  assert.ok(mergeRes.targetRollup);
  assert.equal(mergeRes.targetRollup.totalActiveFdaSkus, 1);
  assert.equal(mergeRes.targetRollup.totalBlShipments, 1);
  assert.equal(mergeRes.targetRollup.avgValuedShipmentUsd, 25000);

  // Verify tombstone state & active root resolution
  const bRow = await prisma.exportEntity.findUniqueOrThrow({ where: { id: entB.entityId } });
  assert.equal(bRow.status, "MERGED");
  assert.equal(bRow.mergedIntoEntityId, entA.entityId);
  assert.equal(await resolveActiveEntityId(prisma, entB.entityId), entA.entityId);

  // Verify entity lockedFields + phone carried from B -> A survived merge
  const aAfterMerge = await prisma.exportEntity.findUniqueOrThrow({ where: { id: entA.entityId } });
  assert.equal(aAfterMerge.phone, "+1-415-555-0188");
  assert.ok(
    aAfterMerge.lockedFields.includes("phone"),
    "Target entity must preserve unioned lockedFields from source"
  );

  // Verify duplicate contact preserved higher outreachStatus (REPLIED > NEW), unioned lockedFields, and merged providerSignalsJson
  const mergedDupContact = await prisma.exportEntityContact.findUniqueOrThrow({
    where: {
      entityId_emailNormalized: {
        entityId: entA.entityId,
        emailNormalized: "buyer@alpha-zz.example",
      },
    },
  });
  assert.equal(mergedDupContact.outreachStatus, "REPLIED");
  assert.ok(mergedDupContact.lockedFields.includes("jobTitle"));
  assert.ok(mergedDupContact.lockedFields.includes("email"));
  assert.deepEqual(mergedDupContact.providerSignalsJson, {
    betaFlag: true,
    apolloId: "ap_alpha_1",
    sourceTag: "alpha",
  });

  // Verify ExportEntitySource preserved originalEntityId = B
  const movedSource = await prisma.exportEntitySource.findUniqueOrThrow({
    where: {
      sourceType_sourceRecordKey: { sourceType: "BL_CSV", sourceRecordKey: "zz:merge:beta:1" },
    },
  });
  assert.equal(movedSource.entityId, entA.entityId);
  assert.equal(movedSource.originalEntityId, entB.entityId);

  // Verify overlapping ExportCountryBrandEntity summed counts (2 + 3 = 5) and maxed confidence (95)
  const mergedBrand = await prisma.exportCountryBrandEntity.findUniqueOrThrow({
    where: {
      countryCode_normalizedBrand_entityId_evidenceType: {
        countryCode: TEST_COUNTRY,
        normalizedBrand: "a bonne",
        entityId: entA.entityId,
        evidenceType: "FDA_BRAND_ACTIVE",
      },
    },
  });
  assert.equal(mergedBrand.activeSkuOrShipmentCount, 5);
  assert.equal(mergedBrand.confidenceScore, 95);

  // Verify Anti-Zombie: next ingestion of B's old name resolves directly to A (zero duplicate!)
  const reingestB = await resolveOrCreateEntity(prisma, {
    countryCode: TEST_COUNTRY,
    canonicalName: "Beta Beauty Wholesale ZZ LLC",
    sourceTier: "T3_CUSTOMS_BL",
    enforceCountryConsistency: false,
  });
  assert.equal(reingestB.entityId, entA.entityId, "Re-ingesting merged entity B MUST resolve directly to A");
  assert.equal(reingestB.matchedBy, "NON_AUTHORITATIVE_ALIAS");
});

test("Scenario (d): Authoritative Alias Conflict Guard blocks merging conflicting SG_UENs & enforces Law 4 on T7", async () => {
  // 1. T4 creates Entity 1 with authoritative SG_UEN = 200100001A
  const ent1 = await resolveOrCreateEntity(prisma, {
    countryCode: TEST_COUNTRY,
    canonicalName: "Horizon Beauty Trading ZZ Pte Ltd",
    sourceTier: "T4_CORP_REGISTRY",
    aliases: [{ keyType: "SG_UEN", value: "200100001A", isAuthoritative: true }],
    enforceCountryConsistency: false,
  });
  assert.equal(ent1.action, "CREATED");

  // 2. Incoming T4 record with identical company name BUT different authoritative SG_UEN = 200999999Z
  const ent2 = await resolveOrCreateEntity(prisma, {
    countryCode: TEST_COUNTRY,
    canonicalName: "Horizon Beauty Trading ZZ Pte Ltd",
    sourceTier: "T4_CORP_REGISTRY",
    aliases: [{ keyType: "SG_UEN", value: "200999999Z", isAuthoritative: true }],
    enforceCountryConsistency: false,
  });

  assert.equal(ent2.action, "CREATED_CONFLICT_SEPARATE");
  assert.equal(ent2.conflictDetected, true);
  assert.equal(ent2.conflictWithEntityId, ent1.entityId);
  assert.notEqual(ent2.entityId, ent1.entityId, "Conflicting authoritative SG_UEN MUST NOT auto-merge");
  assert.equal(ent2.authoritativeConflicts.length, 1);
  assert.equal(ent2.authoritativeConflicts[0].keyType, "SG_UEN");

  const ent2Row = await prisma.exportEntity.findUniqueOrThrow({ where: { id: ent2.entityId } });
  assert.equal(ent2Row.verificationStatus, "FLAGGED_CONFLICT");

  // 3. Explicit softMergeExportEntities between ent2 & ent1 MUST also block and flag both FLAGGED_CONFLICT
  const blockedMerge = await softMergeExportEntities(prisma, {
    sourceId: ent2.entityId,
    targetId: ent1.entityId,
    reason: "Should be blocked by authoritative conflict guard",
  });
  assert.equal(blockedMerge.merged, false);
  assert.equal(blockedMerge.conflictBlocked, true);
  assert.equal(blockedMerge.conflicts.length, 1);

  const [e1After, e2After] = await Promise.all([
    prisma.exportEntity.findUniqueOrThrow({ where: { id: ent1.entityId } }),
    prisma.exportEntity.findUniqueOrThrow({ where: { id: ent2.entityId } }),
  ]);
  assert.equal(e1After.status, "ACTIVE");
  assert.equal(e2After.status, "ACTIVE");
  assert.equal(e1After.verificationStatus, "FLAGGED_CONFLICT");
  assert.equal(e2After.verificationStatus, "FLAGGED_CONFLICT");

  // 4. Law 4 check: T7 AI attempting to write isAuthoritative=true is downgraded to false
  const aiAliasAttempt = await resolveOrCreateEntity(prisma, {
    countryCode: TEST_COUNTRY,
    canonicalName: "AI Unverified Importer ZZ",
    sourceTier: "T7_AI_AGENT",
    aliases: [{ keyType: "SG_UEN", value: "202699999X", isAuthoritative: true }],
    enforceCountryConsistency: false,
  });
  const storedAlias = await prisma.exportEntityAlias.findUniqueOrThrow({
    where: {
      countryCode_keyType_normalizedValue: {
        countryCode: TEST_COUNTRY,
        keyType: "SG_UEN",
        normalizedValue: "202699999X",
      },
    },
  });
  assert.equal(storedAlias.entityId, aiAliasAttempt.entityId);
  assert.equal(storedAlias.isAuthoritative, false, "T7 MUST NEVER write isAuthoritative=true");
});

test("Scenario (e): recomputeExportEntityRollups computes exact avgValuedShipmentUsd, 24m/lifetime split, ACTIVE FDA & provenOrigins isolation", async () => {
  const ent = await resolveOrCreateEntity(prisma, {
    countryCode: TEST_COUNTRY,
    canonicalName: "Rollup Precision Cosmetics ZZ Sdn Bhd",
    sourceTier: "T2_GOV_FDA",
    website: "https://rollup-zz.example",
    phone: "+1-415-555-0144",
    generalEmail: "import@rollup-zz.example",
    entityRole: "IMPORTER_DISTRIBUTOR",
    factoryFit: "HIGH",
    obmFit: true,
    aiOriginsJson: ["KR", "JP"], // Must remain untouched & isolated from provenOriginsJson!
    enforceCountryConsistency: false,
  });

  // Mark dirty before recompute
  await prisma.exportEntity.update({
    where: { id: ent.entityId },
    data: { rollupsDirtyAt: new Date("2026-12-06T00:00:00.000Z") },
  });

  // 2 ACTIVE FDA SKUs + 1 EXPIRED FDA SKU (must be excluded from counts, HS & provenOrigins)
  await prisma.exportFdaRegistration.createMany({
    data: [
      {
        entityId: ent.entityId,
        countryCode: TEST_COUNTRY,
        registrySource: "MY_NPRA",
        recordKey: "reg:ZZ-ROLL-1",
        brandName: "A Bonne",
        normalizedBrand: "a bonne",
        productName: "A Bonne Spa Milk Salt",
        hsCode6: "330730",
        originCountry: "TH",
        status: "ACTIVE",
        notifiedDate: new Date("2026-05-10T00:00:00.000Z"),
      },
      {
        entityId: ent.entityId,
        countryCode: TEST_COUNTRY,
        registrySource: "MY_NPRA",
        recordKey: "reg:ZZ-ROLL-2",
        brandName: "Yoko",
        normalizedBrand: "yoko",
        productName: "Yoko Spa Salt",
        hsCode6: "330730",
        originCountry: "TH",
        status: "ACTIVE",
        notifiedDate: new Date("2026-08-20T00:00:00.000Z"),
      },
      {
        entityId: ent.entityId,
        countryCode: TEST_COUNTRY,
        registrySource: "MY_NPRA",
        recordKey: "reg:ZZ-ROLL-EXPIRED",
        brandName: "OldBrand",
        normalizedBrand: "oldbrand",
        productName: "Expired Product",
        hsCode6: "330499",
        originCountry: "CN",
        status: "EXPIRED",
        notifiedDate: new Date("2020-01-01T00:00:00.000Z"),
      },
    ],
  });

  // B/L rows:
  // 1) Canonical IMPORTER, recent, valueUsd = 30000
  const bl1 = await prisma.exportCustomsShipment.create({
    data: {
      importerEntityId: ent.entityId,
      originCountry: "TH",
      destinationCountry: TEST_COUNTRY,
      shipmentDate: new Date("2026-06-01T00:00:00.000Z"),
      hsCode: "33049990",
      declaredHs6: "330499",
      inferredHs6: "330730",
      consigneeRole: "IMPORTER",
      exporterName: "Lolane Thailand",
      normalizedExporter: "lolane thailand",
      detectedBrands: ["a bonne"],
      valueUsd: new Prisma.Decimal("30000.00"),
      weightKg: new Prisma.Decimal("1500.0000"),
      sourceProvider: "SEAIR_CSV",
      importBatchId: "batch_zz_rollup",
      providerRowKey: "zz:roll:bl:1",
    },
  });

  // 2) Canonical IMPORTER, recent, valueUsd = 50000
  // 3) Canonical IMPORTER, >24m old (2022), valueUsd = 0 (must NOT dilute avgValuedShipmentUsd!)
  // 4) Canonical IMPORTER, recent, valueUsd = null (must NOT dilute avgValuedShipmentUsd!)
  // 5) Reconciled cross-provider duplicate (canonicalShipmentId = bl1.id) -> MUST BE EXCLUDED!
  // 6) FORWARDER_BROKER row -> MUST BE EXCLUDED!
  await prisma.exportCustomsShipment.createMany({
    data: [
      {
        importerEntityId: ent.entityId,
        originCountry: "TH",
        destinationCountry: TEST_COUNTRY,
        shipmentDate: new Date("2026-09-01T00:00:00.000Z"),
        hsCode: "33073000",
        declaredHs6: "330730",
        inferredHs6: "330730",
        consigneeRole: "IMPORTER",
        exporterName: "Lolane Thailand",
        normalizedExporter: "lolane thailand",
        detectedBrands: ["yoko"],
        valueUsd: new Prisma.Decimal("50000.00"),
        weightKg: new Prisma.Decimal("2500.0000"),
        sourceProvider: "SEAIR_CSV",
        importBatchId: "batch_zz_rollup",
        providerRowKey: "zz:roll:bl:2",
      },
      {
        importerEntityId: ent.entityId,
        originCountry: "TH",
        destinationCountry: TEST_COUNTRY,
        shipmentDate: new Date("2022-01-15T00:00:00.000Z"),
        hsCode: "33049900",
        declaredHs6: "330499",
        consigneeRole: "IMPORTER",
        exporterName: "Karmart Public Co Ltd",
        normalizedExporter: "karmart",
        valueUsd: new Prisma.Decimal("0.00"),
        weightKg: new Prisma.Decimal("500.0000"),
        sourceProvider: "SEAIR_CSV",
        importBatchId: "batch_zz_rollup",
        providerRowKey: "zz:roll:bl:3",
      },
      {
        importerEntityId: ent.entityId,
        originCountry: "TH",
        destinationCountry: TEST_COUNTRY,
        shipmentDate: new Date("2026-10-01T00:00:00.000Z"),
        hsCode: "33059000",
        declaredHs6: "330590",
        inferredHs6: "330590",
        consigneeRole: "IMPORTER",
        valueUsd: null,
        weightKg: new Prisma.Decimal("200.0000"),
        sourceProvider: "SEAIR_CSV",
        importBatchId: "batch_zz_rollup",
        providerRowKey: "zz:roll:bl:4",
      },
      {
        importerEntityId: ent.entityId,
        originCountry: "TH",
        destinationCountry: TEST_COUNTRY,
        shipmentDate: new Date("2026-06-03T00:00:00.000Z"),
        hsCode: "33073000",
        declaredHs6: "330730",
        consigneeRole: "IMPORTER",
        valueUsd: new Prisma.Decimal("30000.00"),
        weightKg: new Prisma.Decimal("1500.0000"),
        sourceProvider: "VOLZA_API",
        importBatchId: "batch_zz_rollup",
        providerRowKey: "zz:roll:bl:5-dup",
        canonicalShipmentId: bl1.id, // Reconciled cross-provider duplicate!
      },
      {
        importerEntityId: ent.entityId,
        originCountry: "TH",
        destinationCountry: TEST_COUNTRY,
        shipmentDate: new Date("2026-10-15T00:00:00.000Z"),
        hsCode: "33073000",
        declaredHs6: "330730",
        consigneeRole: "FORWARDER_BROKER", // Forwarder noise!
        valueUsd: new Prisma.Decimal("999999.00"),
        weightKg: new Prisma.Decimal("9999.0000"),
        sourceProvider: "SEAIR_CSV",
        importBatchId: "batch_zz_rollup",
        providerRowKey: "zz:roll:bl:6-fwd",
      },
    ],
  });

  // Pass duplicate entityId intentionally to verify deduplication + ordered FOR UPDATE
  const rollups = await recomputeExportEntityRollups(prisma, [ent.entityId, ent.entityId]);
  assert.equal(rollups.length, 1);
  const r = rollups[0];

  assert.equal(r.totalActiveFdaSkus, 2);
  assert.deepEqual(r.fdaHsCounts, { "330730": 2 });
  assert.equal(r.lastFdaDate?.toISOString().slice(0, 10), "2026-08-20");

  assert.equal(r.totalBlShipments, 4, "Must count 4 canonical IMPORTER shipments (exclude dup & forwarder)");
  assert.equal(r.totalBlShipments24m, 3, "Must exclude dormant 2022 shipment from 24m window");
  assert.equal(r.totalBlValueUsd, 80000);
  assert.equal(r.totalBlValueUsd24m, 80000);
  assert.equal(
    r.avgValuedShipmentUsd,
    40000,
    "AVG FILTER (valueUsd > 0 AND canonicalShipmentId IS NULL) must equal (30000+50000)/2 = 40000, NOT 80000/4"
  );
  assert.equal(r.totalWeightKg, 4700);
  assert.deepEqual(r.blHsCounts, { "330730": 2, "330499": 1, "330590": 1 });
  assert.equal(r.primaryHs6, "330730");
  assert.equal(r.lastShipmentDate?.toISOString().slice(0, 10), "2026-10-01");
  assert.deepEqual(r.provenOrigins, ["TH"]);
  assert.equal(r.topThaiSuppliers[0], "Lolane Thailand");
  assert.ok(r.baseFitScore >= 70 && r.baseFitScore <= 100);

  // Confirm DB persisted state & aiOriginsJson isolation
  const stored = await prisma.exportEntity.findUniqueOrThrow({ where: { id: ent.entityId } });
  assert.equal(stored.rollupsDirtyAt, null);
  assert.ok(stored.rollupsComputedAt);
  assert.equal(Number(stored.avgValuedShipmentUsd), 40000);
  assert.equal(Number(stored.totalBlValueUsd24m), 80000);
  assert.deepEqual(stored.provenOriginsJson, ["TH"]);
  assert.deepEqual(stored.aiOriginsJson, ["KR", "JP"], "provenOriginsJson rollup must NEVER overwrite or mix with aiOriginsJson");
});

test("Scenario (h): Anti-Resurrection Guard blocks re-importing ARCHIVED + REJECTED entities via Place ID, Name, or Domain", async () => {
  // 1. Initial Google Maps discovery creates a retail shop lead with GOOGLE_PLACE_ID + domain
  const initial = await resolveOrCreateEntity(prisma, {
    countryCode: TEST_COUNTRY,
    canonicalName: "Dismissed Retail Shop ZZ",
    sourceTier: "T6_GOOGLE_PLACES",
    website: "https://dismissed-retail-zz.example",
    aliases: [
      { keyType: "GOOGLE_PLACE_ID", value: "ChIJ_ZZ_DISMISSED_001", sourceType: "GOOGLE_PLACES" },
    ],
    enforceCountryConsistency: false,
  });
  assert.equal(initial.action, "CREATED");

  // 2. Human user dismisses / disqualifies the company (ARCHIVED + REJECTED)
  await prisma.exportEntity.update({
    where: { id: initial.entityId },
    data: {
      status: "ARCHIVED",
      verificationStatus: "REJECTED",
      factoryFit: "LOW",
      lockedFields: ["verificationStatus", "factoryFit"],
    },
  });

  // 3. Re-running Google Maps discovery with the same GOOGLE_PLACE_ID MUST NOT mutate or re-create
  const retryByPlaceId = await resolveOrCreateEntity(prisma, {
    countryCode: TEST_COUNTRY,
    canonicalName: "Dismissed Retail Shop ZZ Renamed",
    sourceTier: "T6_GOOGLE_PLACES",
    phone: "+6599998888",
    aliases: [
      { keyType: "GOOGLE_PLACE_ID", value: "ChIJ_ZZ_DISMISSED_001", sourceType: "GOOGLE_PLACES" },
    ],
    enforceCountryConsistency: false,
  });
  assert.equal(retryByPlaceId.action, "UNCHANGED");
  assert.equal(retryByPlaceId.skippedRejected, true);
  assert.equal(retryByPlaceId.entityId, initial.entityId);

  // 4. Re-running AI discovery with the same normalizedName (and no Place ID) MUST NOT create a duplicate
  const retryByName = await resolveOrCreateEntity(prisma, {
    countryCode: TEST_COUNTRY,
    canonicalName: "Dismissed Retail Shop ZZ",
    sourceTier: "T7_AI_AGENT",
    enforceCountryConsistency: false,
  });
  assert.equal(retryByName.action, "UNCHANGED");
  assert.equal(retryByName.skippedRejected, true);
  assert.equal(retryByName.entityId, initial.entityId);

  // 5. Re-running with a different name but the same rootDomain MUST NOT resurrect either
  const retryByDomain = await resolveOrCreateEntity(prisma, {
    countryCode: TEST_COUNTRY,
    canonicalName: "Brand New Alias Name ZZ",
    sourceTier: "T7_AI_AGENT",
    website: "https://www.dismissed-retail-zz.example/about",
    enforceCountryConsistency: false,
  });
  assert.equal(retryByDomain.action, "UNCHANGED");
  assert.equal(retryByDomain.skippedRejected, true);
  assert.equal(retryByDomain.entityId, initial.entityId);

  // Confirm DB still has ONLY the 1 ARCHIVED + REJECTED row and phone was NOT overwritten
  const allMatches = await prisma.exportEntity.findMany({
    where: {
      countryCode: TEST_COUNTRY,
      OR: [
        { id: initial.entityId },
        { rootDomain: "dismissed-retail-zz.example" },
      ],
    },
  });
  assert.equal(allMatches.length, 1);
  assert.equal(allMatches[0].status, "ARCHIVED");
  assert.equal(allMatches[0].verificationStatus, "REJECTED");
  assert.equal(allMatches[0].phone, null);
});

test("Scenario (i): Manual Importer Intake blocks duplicates (name/stem/domain/phone), merges hints, restores dismissed & queues $0 AI Deep Research", async () => {
  // 1. Rejects domestic Thailand (TH)
  await assert.rejects(
    () =>
      intakeManualImporter(prisma, {
        countryCode: "TH",
        companyName: "Local Thai Distributor Co., Ltd.",
      }),
    /domestic/i
  );

  // 2. Creates brand-new exhibition lead, saves business-card contact, and auto-queues Priority Deep Research
  const created = await intakeManualImporter(prisma, {
    countryCode: TEST_COUNTRY,
    companyName: "Cosmoprof Horizon Beauty Co., Ltd.",
    intakeChannel: "EXHIBITION",
    eventOrReference: "Cosmoprof Asia 2026 Booth 3E-12",
    website: "https://www.cosmoprof-horizon-zz.example",
    phone: "+6591234567",
    email: "maria@cosmoprof-horizon-zz.example",
    contactName: "Maria Santos",
    contactJobTitle: "Purchasing Manager",
    notes: "Interested in Carebeau Hair Treatment & Body Scrub",
    autoQueueAi: true,
  });

  assert.equal(created.outcome, "CREATED");
  assert.ok(created.entityId);
  assert.equal(created.queueStatus, "QUEUED");
  assert.equal(created.contactSaved, true);
  assert.ok(created.antigravityPrompt?.includes("deep_company_research"));

  const createdRow = await prisma.exportEntity.findUniqueOrThrow({
    where: { id: created.entityId },
    include: { contacts: true, sources: true },
  });
  assert.equal(createdRow.status, "ACTIVE");
  assert.equal(createdRow.rootDomain, "cosmoprof-horizon-zz.example");
  assert.ok(
    createdRow.nextResearchAfter &&
      createdRow.nextResearchAfter.getTime() <= new Date("1970-01-02T00:00:00Z").getTime()
  );
  assert.ok(createdRow.sources.some((s) => s.sourceType === "MANUAL_INTAKE"));
  assert.ok(
    createdRow.contacts.some(
      (c) => c.contactType === "PERSON" && c.fullName === "Maria Santos"
    )
  );

  // 3. Exact name duplicate is BLOCKED (zero duplicate row)
  const dupExact = await intakeManualImporter(prisma, {
    countryCode: TEST_COUNTRY,
    companyName: "Cosmoprof Horizon Beauty Co., Ltd.",
  });
  assert.equal(dupExact.outcome, "DUPLICATE_ACTIVE");
  assert.equal(dupExact.duplicate?.entityId, created.entityId);
  assert.equal(dupExact.duplicate?.matchReason, "EXACT_NAME");

  // 4. Similar stem (missing legal suffix) is BLOCKED
  const dupStem = await findDuplicateImporterInCountry(prisma, {
    countryCode: TEST_COUNTRY,
    companyName: "Cosmoprof Horizon Beauty",
  });
  assert.equal(dupStem?.entityId, created.entityId);
  assert.ok(dupStem?.matchReason === "EXACT_NAME" || dupStem?.matchReason === "SIMILAR_NAME");

  // 5. Different name with SAME corporate domain is BLOCKED
  const dupDomain = await intakeManualImporter(prisma, {
    countryCode: TEST_COUNTRY,
    companyName: "Totally Different Trade Name ZZ",
    website: "https://cosmoprof-horizon-zz.example/brands",
  });
  assert.equal(dupDomain.outcome, "DUPLICATE_ACTIVE");
  assert.equal(dupDomain.duplicate?.entityId, created.entityId);
  assert.equal(dupDomain.duplicate?.matchReason, "DOMAIN");

  // 6. Different name with SAME phone is BLOCKED
  const dupPhone = await intakeManualImporter(prisma, {
    countryCode: TEST_COUNTRY,
    companyName: "Another Phone Variant ZZ",
    phone: "+6591234567",
  });
  assert.equal(dupPhone.outcome, "DUPLICATE_ACTIVE");
  assert.equal(dupPhone.duplicate?.entityId, created.entityId);
  assert.equal(dupPhone.duplicate?.matchReason, "PHONE");

  // 7. Explicit mergeIntoExistingId updates hints & queues AI without creating a 2nd entity
  const merged = await intakeManualImporter(prisma, {
    countryCode: TEST_COUNTRY,
    companyName: "Cosmoprof Horizon Beauty",
    intakeChannel: "BUSINESS_CARD",
    contactName: "David Lim",
    contactJobTitle: "CEO",
    email: "david@cosmoprof-horizon-zz.example",
    mergeIntoExistingId: created.entityId,
    autoQueueAi: true,
  });
  assert.equal(merged.outcome, "MERGED_EXISTING");
  assert.equal(merged.entityId, created.entityId);
  assert.equal(merged.contactSaved, true);

  // 8. Dismissed (ARCHIVED + REJECTED) entity triggers DUPLICATE_DISMISSED, then explicit restore reactivates it
  await prisma.exportEntity.update({
    where: { id: created.entityId },
    data: {
      status: "ARCHIVED",
      verificationStatus: "REJECTED",
      factoryFit: "LOW",
      lockedFields: ["verificationStatus", "factoryFit"],
    },
  });

  const dupDismissed = await intakeManualImporter(prisma, {
    countryCode: TEST_COUNTRY,
    companyName: "Cosmoprof Horizon Beauty Co., Ltd.",
  });
  assert.equal(dupDismissed.outcome, "DUPLICATE_DISMISSED");
  assert.equal(dupDismissed.duplicate?.status, "DISMISSED");

  const restored = await intakeManualImporter(prisma, {
    countryCode: TEST_COUNTRY,
    companyName: "Cosmoprof Horizon Beauty Co., Ltd.",
    allowRestoreDismissed: true,
    autoQueueAi: true,
  });
  assert.equal(restored.outcome, "RESTORED");
  assert.equal(restored.entityId, created.entityId);
  assert.equal(restored.queueStatus, "QUEUED");

  const afterRestore = await prisma.exportEntity.findUniqueOrThrow({
    where: { id: created.entityId },
  });
  assert.equal(afterRestore.status, "ACTIVE");
  assert.equal(afterRestore.verificationStatus, "UNVERIFIED_AI");
  assert.equal(afterRestore.lockedFields.includes("verificationStatus"), false);
});
