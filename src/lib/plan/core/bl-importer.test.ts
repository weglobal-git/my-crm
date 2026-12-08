import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { PrismaClient } from "@prisma/client";
import {
  detectBlColumnMapping,
  importCustomsBlCsv,
  normalizeBlSourceProvider,
  parseCustomsBlCsv,
  parseRfc4180Csv,
  searchCustomsShipments,
} from "./bl-importer";
import { resolveOrCreateEntity } from "./entity-resolver";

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

async function cleanupSyntheticBlData(): Promise<void> {
  const zzEntities = await prisma.exportEntity.findMany({
    where: { countryCode: TEST_COUNTRY },
    select: { id: true },
  });
  const ids = zzEntities.map((e) => e.id);

  await prisma.exportResearchArtifact.deleteMany({
    where: {
      OR: [{ countryCode: TEST_COUNTRY }, ...(ids.length ? [{ entityId: { in: ids } }] : [])],
    },
  });

  await prisma.exportCustomsShipment.updateMany({
    where: {
      OR: [
        { destinationCountry: TEST_COUNTRY },
        ...(ids.length ? [{ importerEntityId: { in: ids } }] : []),
      ],
    },
    data: { canonicalShipmentId: null },
  });
  await prisma.exportCustomsShipment.deleteMany({
    where: {
      OR: [
        { destinationCountry: TEST_COUNTRY },
        ...(ids.length ? [{ importerEntityId: { in: ids } }] : []),
      ],
    },
  });

  await prisma.exportCountryBrandEntity.deleteMany({
    where: {
      OR: [{ countryCode: TEST_COUNTRY }, ...(ids.length ? [{ entityId: { in: ids } }] : [])],
    },
  });

  if (ids.length > 0) {
    await prisma.exportEntityContact.deleteMany({ where: { entityId: { in: ids } } });
    await prisma.exportFdaRegistration.deleteMany({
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
  await cleanupSyntheticBlData();
});

after(async () => {
  try {
    await cleanupSyntheticBlData();
    const [leftoverEntities, leftoverShipments, leftoverBrands, leftoverArtifacts] =
      await Promise.all([
        prisma.exportEntity.count({ where: { countryCode: TEST_COUNTRY } }),
        prisma.exportCustomsShipment.count({ where: { destinationCountry: TEST_COUNTRY } }),
        prisma.exportCountryBrandEntity.count({ where: { countryCode: TEST_COUNTRY } }),
        prisma.exportResearchArtifact.count({ where: { countryCode: TEST_COUNTRY } }),
      ]);
    assert.equal(leftoverEntities, 0, "Zero synthetic ZZ entities must remain");
    assert.equal(leftoverShipments, 0, "Zero synthetic ZZ shipments must remain");
    assert.equal(leftoverBrands, 0, "Zero synthetic ZZ brand links must remain");
    assert.equal(leftoverArtifacts, 0, "Zero synthetic ZZ artifacts must remain");
  } finally {
    await prisma.$disconnect();
  }
});

// ============================================================================
// 1. Pure RFC 4180 CSV Parser & Multi-Provider Auto-Column Mapper Tests
// ============================================================================

test("bl-importer: pure RFC 4180 CSV parser handles BOM, quoted commas, multiline quotes, escaped quotes & empty fields", () => {
  const csv = [
    '\uFEFF"Date","Consignee","Notify Party","Goods Description","Value USD","Weight KG"',
    '"03/15/2026","Radiant, Beauty Corp",,"A BONNE ""SPA"" MILK SALT,\nBODY SCRUB 350G","6,500.50","1,200.25"',
    '"03/16/2026","Glow Co.",,LOLANE KERATIN MASK,,',
  ].join("\r\n");

  const parsed = parseRfc4180Csv(csv);
  assert.deepEqual(parsed.headers, [
    "Date",
    "Consignee",
    "Notify Party",
    "Goods Description",
    "Value USD",
    "Weight KG",
  ]);
  assert.equal(parsed.rows.length, 2);
  assert.equal(parsed.rows[0].Consignee, "Radiant, Beauty Corp");
  assert.equal(parsed.rows[0]["Notify Party"], "");
  assert.equal(
    parsed.rows[0]["Goods Description"],
    'A BONNE "SPA" MILK SALT,\nBODY SCRUB 350G'
  );
  assert.equal(parsed.rows[0]["Value USD"], "6,500.50");
  assert.equal(parsed.rows[1]["Value USD"], "");
  assert.equal(parsed.rows[1]["Weight KG"], "");
});

test("bl-importer: flexible auto-column mapper supports SEAIR, VOLZA, EXIMNEXT, BILLOFLADING, TRADEORBIT, IMPORTYETI", () => {
  assert.equal(normalizeBlSourceProvider("Seair"), "SEAIR_CSV");
  assert.equal(normalizeBlSourceProvider("BillOfLadingData"), "BILLOFLADING_CSV");
  assert.equal(normalizeBlSourceProvider("EximNext"), "EXIMNEXT_CSV");
  assert.equal(normalizeBlSourceProvider("Volza"), "VOLZA_API");
  assert.equal(normalizeBlSourceProvider("TradeOrbit"), "TRADEORBIT_CSV");
  assert.equal(normalizeBlSourceProvider("ImportYeti"), "IMPORTYETI");

  const seairMap = detectBlColumnMapping([
    "Arrival Date",
    "Importer Name",
    "Notify Party",
    "Exporter Name",
    "HS Code",
    "Product Description",
    "FOB Value USD",
    "Net Weight",
    "BL No",
    "Origin Country",
    "Destination Country",
    "Port of Loading",
    "Port of Discharge",
  ]);
  assert.equal(seairMap.importer, "Importer Name");
  assert.equal(seairMap.notifyParty, "Notify Party");
  assert.equal(seairMap.exporter, "Exporter Name");
  assert.equal(seairMap.valuationBasis, "FOB");
  assert.equal(seairMap.weightBasis, "NET");
  assert.equal(seairMap.billOfLadingNo, "BL No");

  const volzaCsv = [
    "Date,Consignee,Shipper,HS Code,Goods Description,CIF Value,Gross Weight,Weight Unit,Declaration No,Line Item No,Quantity,Unit",
    "15-Mar-2026,Beauty Hub ZZ,SB Interlab Co Ltd,33049990,A BONNE BODY SCRUB SALT,5000,1.2,MT,DEC-9901,1,240,CTNS",
  ].join("\n");
  const parsed = parseCustomsBlCsv({
    csvText: volzaCsv,
    provider: "VOLZA_API",
    defaultCountryCode: TEST_COUNTRY,
  });
  assert.equal(parsed.parsedRows.length, 1);
  const row = parsed.parsedRows[0];
  assert.equal(row.shipmentDateIso, "2026-03-15");
  assert.equal(row.valuationBasis, "CIF");
  assert.equal(row.weightBasis, "GROSS");
  assert.equal(row.weightKg, 1200, "1.2 MT must convert to 1200 kg");
  assert.equal(row.declaredHs6, "330499");
  assert.equal(row.inferredHs6, "330730");
  assert.deepEqual(row.detectedBrands, ["a bonne"]);
  assert.equal(row.declarationNo, "DEC-9901");
  assert.equal(row.lineItemNo, 1);
});

test("bl-importer regression #78: 2-pass column mapper prevents column stealing on ports, addresses, countries & unit price", () => {
  // Repro 1: Destination Port / Origin Port / Weight Unit must NOT be stolen by country / weight / quantityUnit
  const portHeaders = [
    "Date",
    "Importer",
    "Exporter",
    "HS Code",
    "Product Description",
    "Value USD",
    "Destination Port",
    "Origin Port",
    "Weight Unit",
  ];
  const m1 = detectBlColumnMapping(portHeaders);
  assert.equal(m1.portOfDischarge, "Destination Port");
  assert.equal(m1.destinationCountry, null);
  assert.equal(m1.portOfLoading, "Origin Port");
  assert.equal(m1.originCountry, null);
  assert.equal(m1.weightUnit, "Weight Unit");
  assert.equal(m1.weightKg, null);
  assert.equal(m1.quantityUnit, null);

  // Verify Destination Port="SINGAPORE" never corrupts fallback destinationCountry="PH"
  const portCsv = [
    portHeaders.join(","),
    "2026-05-10,Manila Beauty Corp,SB Interlab Co Ltd,330499,A BONNE MILK SALT,4500,SINGAPORE,LAEM CHABANG,KG",
  ].join("\n");
  const parsedPorts = parseCustomsBlCsv({
    csvText: portCsv,
    provider: "SEAIR_CSV",
    defaultCountryCode: "PH",
  });
  assert.equal(parsedPorts.parsedRows.length, 1);
  assert.equal(parsedPorts.parsedRows[0].destinationCountry, "PH");
  assert.equal(parsedPorts.parsedRows[0].portOfDischarge, "SINGAPORE");
  assert.equal(parsedPorts.parsedRows[0].originCountry, "TH");

  // Repro 2: Consignee Country / Importer Address / Shipper Country / Product Qty / Unit Price
  const m2 = detectBlColumnMapping([
    "Consignee Country",
    "Importer Address",
    "Shipper Country",
    "Product Qty",
    "Unit Price",
  ]);
  assert.equal(m2.destinationCountry, "Consignee Country");
  assert.equal(m2.consigneeAddress, "Importer Address");
  assert.equal(m2.originCountry, "Shipper Country");
  assert.equal(m2.quantity, "Product Qty");
  assert.equal(m2.importer, null);
  assert.equal(m2.exporter, null);
  assert.equal(m2.productDescription, null);
  assert.equal(m2.quantityUnit, null);
  assert.equal(m2.valueUsd, null);

  // Provider-prefixed unclaimed headers still resolve cleanly in Pass 2
  const m3 = detectBlColumnMapping([
    "Seair Consignee Name",
    "Volza FOB Value USD",
    "EximNext Exporter",
  ]);
  assert.equal(m3.importer, "Seair Consignee Name");
  assert.equal(m3.valueUsd, "Volza FOB Value USD");
  assert.equal(m3.valuationBasis, "FOB");
  assert.equal(m3.exporter, "EximNext Exporter");
});

// ============================================================================
// 2. Live Neon Round-Trip Tests (ZZ Synthetic Country, 0 Leftover Rows)
// ============================================================================

test("bl-importer LIVE Neon: split-container preservation + idempotent re-import + cross-provider 2x dedupe + BANK_LC notify_party promotion + AI artifact superseding + pg_trgm BODY SCRUB search", async () => {
  const fixedNow = new Date("2026-12-08T09:00:00.000Z");

  // Pre-seed an older PENDING_REVIEW AI artifact + pending AI_RESEARCH_CITED brand link for ZZ: "a bonne"
  // so we verify B/L import corroborates & supersedes it!
  const seededEnt = await resolveOrCreateEntity(prisma, {
    countryCode: TEST_COUNTRY,
    canonicalName: "Radiant Beauty ZZ Corp",
    sourceTier: "T7_AI_AGENT",
    fetchedAt: new Date("2026-11-01T00:00:00.000Z"),
    enforceCountryConsistency: false,
  });

  const oldAiArtifact = await prisma.exportResearchArtifact.create({
    data: {
      entityId: seededEnt.entityId,
      countryCode: TEST_COUNTRY,
      brandQuery: "A Bonne",
      researchType: "BRAND_IMPORTER_LOOKUP",
      sourceChannel: "LOCAL_ANTIGRAVITY_CRON",
      agentRunId: "zz_bl_test_old_ai_artifact",
      promptOrQuery: "brand_importer_discovery:ZZ:a bonne",
      summaryTh: "ผลวิจัย AI ก่อนนำเข้า B/L",
      reviewStatus: "PENDING_REVIEW",
      modelUsed: "antigravity-ultra-local",
      costUsd: 0,
    },
    select: { id: true },
  });

  await prisma.exportCountryBrandEntity.create({
    data: {
      countryCode: TEST_COUNTRY,
      normalizedBrand: "a bonne",
      displayBrand: "A Bonne",
      entityId: seededEnt.entityId,
      evidenceType: "AI_RESEARCH_CITED",
      confidenceScore: 70,
      reviewStatus: "PENDING_REVIEW",
      activeSkuOrShipmentCount: 1,
      isActive: true,
      evidenceRefId: oldAiArtifact.id,
    },
  });

  // 1. Dry-run first -> MUST perform zero DB writes
  const seairCsv = [
    "Date,Importer,Notify Party,Exporter,HS Code,Product Description,FOB Value USD,Net Weight KG,Quantity,Unit,Origin Country,Destination Country,Port Loading,Port Discharge",
    // Split container #1 (identical same-day row without BL number)
    '05/15/2026,"Radiant Beauty ZZ Corp","","SB Interlab Co., Ltd.",33049990,"A BONNE SPA MILK SALT BODY SCRUB 350G",6500.00,1200.00,200,CTNS,Thailand,ZZ,Laem Chabang,Port ZZ',
    // Split container #2 (identical same-day split container inside same file -> MUST BOTH BE PRESERVED!)
    '05/15/2026,"Radiant Beauty ZZ Corp","","SB Interlab Co., Ltd.",33049990,"A BONNE SPA MILK SALT BODY SCRUB 350G",6500.00,1200.00,200,CTNS,Thailand,ZZ,Laem Chabang,Port ZZ',
    // BANK_LC consignee with genuine IMPORTER notify_party -> MUST promote notify_party!
    '05/18/2026,"TO THE ORDER OF BDO UNIBANK INC.","Glam Import ZZ Trading","Lolane Thailand Co., Ltd.",33059000,"LOLANE NATURA KERATIN HAIR TREATMENT MASK",4200.00,850.00,120,CTNS,TH,ZZ,Bangkok,Port ZZ',
    // Pure Freight Forwarder with empty notify_party -> MUST NOT become ExportEntity!
    '05/19/2026,"DHL GLOBAL FORWARDING","","Thai Export Co Ltd",33049900,"HERBAL BODY SCRUB GEL 250ML",1800.00,300.00,50,CTNS,TH,ZZ,Bangkok,Port ZZ',
    // Giant MNC -> MUST NOT create ExportEntity!
    '05/20/2026,"UNILEVER PHILIPPINES INC.","","Thai Export Co Ltd",33051000,"SUNSILK SHAMPOO 400ML",9500.00,2000.00,400,CTNS,TH,ZZ,Laem Chabang,Port ZZ',
  ].join("\n");

  const dryRes = await importCustomsBlCsv(prisma, {
    csvText: seairCsv,
    provider: "SEAIR_CSV",
    countryCode: TEST_COUNTRY,
    dryRun: true,
    now: fixedNow,
  });
  assert.equal(dryRes.dryRun, true);
  assert.equal(dryRes.parsedRows, 5);
  assert.equal(dryRes.insertedShipments, 0);
  assert.equal(dryRes.promotedNotifyParties, 1);
  assert.equal(dryRes.skippedForwardersOrBanks, 1);
  assert.equal(dryRes.skippedMncOrNoise, 1);
  assert.equal(
    await prisma.exportCustomsShipment.count({ where: { destinationCountry: TEST_COUNTRY } }),
    0,
    "Dry-run must write 0 shipments"
  );

  // 2. Real SEAIR_CSV import
  const seairRes = await importCustomsBlCsv(prisma, {
    csvText: seairCsv,
    provider: "SEAIR_CSV",
    countryCode: TEST_COUNTRY,
    now: fixedNow,
  });

  assert.equal(seairRes.insertedShipments, 5, "All 5 parsed B/L rows (including 2 identical split containers) must insert");
  assert.equal(seairRes.skippedWithinProviderDuplicates, 0);
  assert.equal(seairRes.crossProviderReconciled, 0);
  assert.equal(seairRes.promotedNotifyParties, 1);
  assert.equal(seairRes.skippedForwardersOrBanks, 1);
  assert.equal(seairRes.skippedMncOrNoise, 1);
  assert.equal(seairRes.resolvedEntitiesCount, 2, "Only Radiant Beauty ZZ & Glam Import ZZ must resolve as ExportEntity");
  assert.ok(seairRes.supersededAiArtifacts >= 1, "Older AI artifact for corroborated brand must be marked SUPERSEDED");

  // Verify DHL / BDO Unibank / Unilever NEVER became ExportEntity!
  const allZzEntities = await prisma.exportEntity.findMany({
    where: { countryCode: TEST_COUNTRY },
  });
  assert.equal(allZzEntities.length, 2);
  const radiant = allZzEntities.find((e) => e.normalizedName.includes("radiant beauty zz"));
  const glam = allZzEntities.find((e) => e.normalizedName.includes("glam import zz"));
  assert.ok(radiant, "Radiant Beauty ZZ must exist");
  assert.ok(glam, "Promoted notify_party Glam Import ZZ must exist");
  assert.equal(radiant.verificationStatus, "VERIFIED_BL");
  assert.equal(radiant.importExperience, "PROVEN_BL");
  assert.equal(radiant.totalBlShipments, 2, "Both same-day split containers must count in rollup");
  assert.equal(Number(radiant.totalBlValueUsd), 13000);
  assert.equal(Number(radiant.avgValuedShipmentUsd), 6500);
  assert.equal(Number(radiant.totalWeightKg), 2400);
  assert.deepEqual(radiant.provenOriginsJson, ["TH"]);

  assert.equal(glam.verificationStatus, "VERIFIED_BL");
  assert.equal(glam.importExperience, "PROVEN_BL");
  assert.equal(glam.totalBlShipments, 1, "Promoted BANK_LC notify_party shipment must count in Glam Import rollup");

  // Verify DHL & Unilever shipment rows kept importerEntityId = null
  const dhlRow = await prisma.exportCustomsShipment.findFirstOrThrow({
    where: { destinationCountry: TEST_COUNTRY, consigneeRawName: "DHL GLOBAL FORWARDING" },
  });
  assert.equal(dhlRow.consigneeRole, "FORWARDER_BROKER");
  assert.equal(dhlRow.importerEntityId, null);

  const mncRow = await prisma.exportCustomsShipment.findFirstOrThrow({
    where: { destinationCountry: TEST_COUNTRY, consigneeRawName: "UNILEVER PHILIPPINES INC." },
  });
  assert.equal(mncRow.importerEntityId, null);

  // Verify BL_BRAND_RECENT APPROVED (90) + older AI artifact SUPERSEDED + AI link deactivated
  const blBrandLink = await prisma.exportCountryBrandEntity.findUniqueOrThrow({
    where: {
      countryCode_normalizedBrand_entityId_evidenceType: {
        countryCode: TEST_COUNTRY,
        normalizedBrand: "a bonne",
        entityId: radiant.id,
        evidenceType: "BL_BRAND_RECENT",
      },
    },
  });
  assert.equal(blBrandLink.reviewStatus, "APPROVED");
  assert.equal(blBrandLink.confidenceScore, 90);
  assert.equal(blBrandLink.activeSkuOrShipmentCount, 2);

  const oldAiArtReloaded = await prisma.exportResearchArtifact.findUniqueOrThrow({
    where: { id: oldAiArtifact.id },
  });
  assert.equal(oldAiArtReloaded.reviewStatus, "SUPERSEDED");

  const oldAiLinkReloaded = await prisma.exportCountryBrandEntity.findUniqueOrThrow({
    where: {
      countryCode_normalizedBrand_entityId_evidenceType: {
        countryCode: TEST_COUNTRY,
        normalizedBrand: "a bonne",
        entityId: radiant.id,
        evidenceType: "AI_RESEARCH_CITED",
      },
    },
  });
  assert.equal(oldAiLinkReloaded.isActive, false);

  // 3. Re-import exact same SEAIR_CSV file -> MUST be 100% idempotent (0 new rows, 5 skipped!)
  const reimportRes = await importCustomsBlCsv(prisma, {
    csvText: seairCsv,
    provider: "SEAIR_CSV",
    countryCode: TEST_COUNTRY,
    now: fixedNow,
  });
  assert.equal(reimportRes.insertedShipments, 0);
  assert.equal(reimportRes.skippedWithinProviderDuplicates, 5);

  // 4. Layer 2 Cross-Provider Reconciliation: overlapping VOLZA_API file (+5d date shift, +2% weight, +8% value)
  //    PLUS 1 genuinely new distinct shipment for Radiant Beauty ZZ!
  const volzaCsv = [
    "Date,Consignee,Shipper,HS Code,Goods Description,CIF Value USD,Gross Weight KG,Origin Country,Destination Country",
    // Overlap #1 matching Seair split container #1 (+5 days, +2% weight = 1224kg, +8% value = 7020 USD)
    '20-May-2026,"Radiant Beauty ZZ Corp","SB Interlab Co Ltd",330499,"A BONNE SPA MILK SALT BODY SCRUB 350G",7020.00,1224.00,TH,ZZ',
    // Overlap #2 matching Seair split container #2 (+5 days, +2% weight = 1224kg, +8% value = 7020 USD)
    '20-May-2026,"Radiant Beauty ZZ Corp","SB Interlab Co Ltd",330499,"A BONNE SPA MILK SALT BODY SCRUB 350G",7020.00,1224.00,TH,ZZ',
    // Distinct new shipment (different product/HS/weight/value -> MUST stay canonical!)
    '25-May-2026,"Radiant Beauty ZZ Corp","SB Interlab Co Ltd",330590,"LOLANE KERATIN HAIR TREATMENT MASK 500G",3200.00,500.00,TH,ZZ',
  ].join("\n");

  const volzaRes = await importCustomsBlCsv(prisma, {
    csvText: volzaCsv,
    provider: "VOLZA_API",
    countryCode: TEST_COUNTRY,
    now: fixedNow,
  });
  assert.equal(volzaRes.insertedShipments, 3);
  assert.equal(
    volzaRes.crossProviderReconciled,
    2,
    "Both overlapping Volza rows must reconcile to Seair primaries via canonicalShipmentId"
  );

  // Verify Radiant Beauty ZZ rollup did NOT double-count overlapping Volza shipments!
  const radiantAfterVolza = await prisma.exportEntity.findUniqueOrThrow({
    where: { id: radiant.id },
  });
  assert.equal(
    radiantAfterVolza.totalBlShipments,
    3,
    "2 Seair split containers + 1 distinct Volza shipment = 3 canonical shipments (NOT 5!)"
  );
  assert.equal(Number(radiantAfterVolza.totalBlValueUsd), 16200);

  // 5. pg_trgm "BODY SCRUB" Search (excludes cross-provider duplicates & returns Number()-serialized DTOs!)
  const scrubHits = await searchCustomsShipments(prisma, {
    query: "BODY SCRUB",
    countryCode: TEST_COUNTRY,
    limit: 20,
  });

  // Matches: 2 canonical Seair A Bonne BODY SCRUB + 1 DHL HERBAL BODY SCRUB = 3 (NOT the 2 reconciled Volza duplicates!)
  assert.equal(scrubHits.length, 3, "pg_trgm search must exclude reconciled cross-provider duplicates");
  for (const hit of scrubHits) {
    assert.equal(hit.canonicalShipmentId, null);
    assert.equal(typeof hit.valueUsd, "number", "valueUsd must be Number()-serialized");
    assert.equal(typeof hit.weightKg, "number", "weightKg must be Number()-serialized");
    assert.equal(typeof hit.usdPerKg, "number", "usdPerKg must be Number()-serialized");
    assert.equal(typeof hit.similarityScore, "number", "similarityScore must be Number()-serialized");
    assert.match(hit.shipmentDate, /^\d{4}-\d{2}-\d{2}$/);
  }
  const radiantHit = scrubHits.find((h) => h.importerEntityId === radiant.id);
  assert.ok(radiantHit);
  assert.equal(radiantHit.importerName, "Radiant Beauty ZZ Corp");
  assert.equal(radiantHit.inferredHs6, "330730");

  // Search filtered by HS6 + Exporter
  const hairHits = await searchCustomsShipments(prisma, {
    countryCode: TEST_COUNTRY,
    hsCode6: "330590",
    exporterQuery: "SB Interlab",
  });
  assert.equal(hairHits.length, 1);
  assert.equal(hairHits[0].sourceProvider, "VOLZA_API");
  assert.equal(hairHits[0].valueUsd, 3200);
});
