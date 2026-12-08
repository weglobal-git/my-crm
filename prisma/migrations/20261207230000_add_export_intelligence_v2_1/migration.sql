-- Additive-only migration for Export Intelligence Schema v2.1 (10 Lean Tables + Minimal Deltas)
-- Strictly uses IF NOT EXISTS / pg_constraint guards (zero destructive DDL, zero DROP, zero ON DELETE CASCADE).

-- Minimal Additive Delta on ExportMarketListing
ALTER TABLE "ExportMarketListing"
    ADD COLUMN IF NOT EXISTS "normalizedBrand" TEXT;

-- 1. ExportEntity (Golden Master Entity)
CREATE TABLE IF NOT EXISTS "ExportEntity" (
    "id" TEXT NOT NULL,
    "countryCode" TEXT NOT NULL,
    "canonicalName" TEXT NOT NULL,
    "normalizedName" TEXT NOT NULL,
    "rootDomain" TEXT,
    "brandStemKey" TEXT,
    "matchingCoreKey" TEXT,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "mergedIntoEntityId" TEXT,
    "mergedAt" TIMESTAMP(3),
    "mergedById" TEXT,
    "mergeReason" TEXT,
    "parentGroupId" TEXT,
    "verificationStatus" TEXT NOT NULL DEFAULT 'UNVERIFIED_AI',
    "verifiedById" TEXT,
    "verifiedAt" TIMESTAMP(3),
    "fieldProvenanceJson" JSONB NOT NULL DEFAULT '{}',
    "lockedFields" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "websiteFailCount" INTEGER NOT NULL DEFAULT 0,
    "entityRole" TEXT NOT NULL DEFAULT 'UNCLEAR',
    "importExperience" TEXT NOT NULL DEFAULT 'UNKNOWN',
    "factoryFit" TEXT NOT NULL DEFAULT 'UNKNOWN',
    "obmFit" BOOLEAN NOT NULL DEFAULT false,
    "oemFit" BOOLEAN NOT NULL DEFAULT false,
    "baseFitScore" INTEGER NOT NULL DEFAULT 0,
    "website" TEXT,
    "phone" TEXT,
    "whatsappDigits" TEXT,
    "generalEmail" TEXT,
    "address" TEXT,
    "city" TEXT,
    "primaryHs6" TEXT,
    "fdaHsCountsJson" JSONB NOT NULL DEFAULT '{}',
    "blHsCountsJson" JSONB NOT NULL DEFAULT '{}',
    "carriedBrandsJson" JSONB NOT NULL DEFAULT '[]',
    "provenOriginsJson" JSONB NOT NULL DEFAULT '[]',
    "aiOriginsJson" JSONB NOT NULL DEFAULT '[]',
    "topThaiSuppliersJson" JSONB NOT NULL DEFAULT '[]',
    "totalActiveFdaSkus" INTEGER NOT NULL DEFAULT 0,
    "totalBlShipments24m" INTEGER NOT NULL DEFAULT 0,
    "totalBlValueUsd24m" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "totalBlShipments" INTEGER NOT NULL DEFAULT 0,
    "totalBlValueUsd" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "avgValuedShipmentUsd" DECIMAL(14,2),
    "totalWeightKg" DECIMAL(14,4) NOT NULL DEFAULT 0,
    "lastFdaDate" DATE,
    "lastShipmentDate" DATE,
    "rollupsDirtyAt" TIMESTAMP(3),
    "rollupsComputedAt" TIMESTAMP(3),
    "qualificationSummaryTh" TEXT,
    "aiPitchesByProductJson" JSONB,
    "qualifiedAt" TIMESTAMP(3),
    "enrichedAt" TIMESTAMP(3),
    "nextResearchAfter" TIMESTAMP(3),
    "lastResearchRunId" TEXT,
    "crmCompanyId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExportEntity_pkey" PRIMARY KEY ("id")
);

-- 2. ExportEntityAlias (Unified Identifiers, Aliases & Legacy Lead Map)
CREATE TABLE IF NOT EXISTS "ExportEntityAlias" (
    "id" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "countryCode" TEXT NOT NULL,
    "keyType" TEXT NOT NULL,
    "normalizedValue" TEXT NOT NULL,
    "rawValue" TEXT,
    "isAuthoritative" BOOLEAN NOT NULL DEFAULT false,
    "sourceType" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExportEntityAlias_pkey" PRIMARY KEY ("id")
);

-- 3. ExportEntitySource (Multi-Source Provenance Log)
CREATE TABLE IF NOT EXISTS "ExportEntitySource" (
    "id" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "sourceType" TEXT NOT NULL,
    "sourceRecordKey" TEXT NOT NULL,
    "externalId" TEXT,
    "rawEntityName" TEXT,
    "originalEntityId" TEXT,
    "sourceUrl" TEXT,
    "confidenceScore" INTEGER NOT NULL DEFAULT 80,
    "sourceSnapshotJson" JSONB,
    "payloadHash" TEXT,
    "fetchedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3),

    CONSTRAINT "ExportEntitySource_pkey" PRIMARY KEY ("id")
);

-- 4. ExportFdaRegistration (Foreign FDA / Cosmetic Notifications)
CREATE TABLE IF NOT EXISTS "ExportFdaRegistration" (
    "id" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "countryCode" TEXT NOT NULL,
    "registrySource" TEXT NOT NULL,
    "recordKey" TEXT NOT NULL,
    "registrationNo" TEXT,
    "brandName" TEXT,
    "normalizedBrand" TEXT,
    "productName" TEXT NOT NULL,
    "hsCode6" TEXT,
    "originCountry" TEXT,
    "originSource" TEXT NOT NULL DEFAULT 'OFFICIAL',
    "manufacturerName" TEXT,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "notifiedDate" DATE,
    "expiryDate" DATE,
    "lastSeenInSyncAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "fetchedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExportFdaRegistration_pkey" PRIMARY KEY ("id")
);

-- 5. ExportCustomsShipment (Customs Bill of Lading Vault)
CREATE TABLE IF NOT EXISTS "ExportCustomsShipment" (
    "id" TEXT NOT NULL,
    "importerEntityId" TEXT,
    "originCountry" TEXT NOT NULL DEFAULT 'TH',
    "destinationCountry" TEXT NOT NULL,
    "shipmentDate" DATE NOT NULL,
    "hsCode" TEXT NOT NULL,
    "declaredHs6" TEXT,
    "inferredHs6" TEXT,
    "consigneeRawName" TEXT,
    "notifyPartyRawName" TEXT,
    "consigneeRole" TEXT NOT NULL DEFAULT 'IMPORTER',
    "exporterName" TEXT,
    "normalizedExporter" TEXT,
    "productDescription" TEXT,
    "detectedBrands" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "billOfLadingNo" TEXT,
    "declarationNo" TEXT,
    "lineItemNo" INTEGER,
    "valuationBasis" TEXT,
    "weightBasis" TEXT,
    "valueUsd" DECIMAL(14,2),
    "weightKg" DECIMAL(14,4),
    "usdPerKg" DECIMAL(14,4),
    "quantity" DECIMAL(14,4),
    "quantityUnit" TEXT,
    "portOfLoading" TEXT,
    "portOfDischarge" TEXT,
    "sourceProvider" TEXT NOT NULL,
    "importBatchId" TEXT NOT NULL,
    "providerRowKey" TEXT NOT NULL,
    "canonicalShipmentId" TEXT,
    "importedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExportCustomsShipment_pkey" PRIMARY KEY ("id")
);

-- 6. ExportCountryBrandEntity (Multi-Importer Brand-to-Entity Link Table)
CREATE TABLE IF NOT EXISTS "ExportCountryBrandEntity" (
    "id" TEXT NOT NULL,
    "countryCode" TEXT NOT NULL,
    "normalizedBrand" TEXT NOT NULL,
    "displayBrand" TEXT,
    "entityId" TEXT NOT NULL,
    "evidenceType" TEXT NOT NULL,
    "confidenceScore" INTEGER NOT NULL,
    "reviewStatus" TEXT NOT NULL DEFAULT 'APPROVED',
    "activeSkuOrShipmentCount" INTEGER NOT NULL DEFAULT 0,
    "latestEvidenceDate" DATE,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "evidenceRefId" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExportCountryBrandEntity_pkey" PRIMARY KEY ("id")
);

-- 7. ExportEntityContact (Decision Makers & Role Inboxes)
CREATE TABLE IF NOT EXISTS "ExportEntityContact" (
    "id" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "contactType" TEXT NOT NULL DEFAULT 'PERSON',
    "fullName" TEXT,
    "normalizedName" TEXT,
    "jobTitle" TEXT,
    "department" TEXT,
    "email" TEXT,
    "emailNormalized" TEXT,
    "emailStatus" TEXT NOT NULL DEFAULT 'UNVERIFIED',
    "phone" TEXT,
    "whatsappDigits" TEXT,
    "linkedinUrl" TEXT,
    "linkedinSlug" TEXT,
    "employmentStatus" TEXT NOT NULL DEFAULT 'ACTIVE',
    "sourceProvider" TEXT NOT NULL,
    "confidence" INTEGER NOT NULL DEFAULT 80,
    "outreachStatus" TEXT NOT NULL DEFAULT 'NEW',
    "lockedFields" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "providerSignalsJson" JSONB NOT NULL DEFAULT '{}',
    "crmContactId" TEXT,
    "verifiedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExportEntityContact_pkey" PRIMARY KEY ("id")
);

-- 8. ExportResearchArtifact (AI Deep Research & Quarantine Vault)
CREATE TABLE IF NOT EXISTS "ExportResearchArtifact" (
    "id" TEXT NOT NULL,
    "entityId" TEXT,
    "countryCode" TEXT NOT NULL,
    "hsCode" TEXT,
    "brandQuery" TEXT,
    "researchType" TEXT NOT NULL,
    "sourceChannel" TEXT NOT NULL DEFAULT 'LOCAL_ANTIGRAVITY_CRON',
    "agentRunId" TEXT,
    "promptOrQuery" TEXT NOT NULL,
    "summaryTh" TEXT NOT NULL,
    "structuredFindingsJson" JSONB NOT NULL DEFAULT '{}',
    "citationsJson" JSONB NOT NULL DEFAULT '[]',
    "groundingMetadataJson" JSONB,
    "evidencePublishedAt" DATE,
    "reviewStatus" TEXT NOT NULL DEFAULT 'PENDING_REVIEW',
    "rejectionReason" TEXT,
    "reviewedById" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "modelUsed" TEXT NOT NULL,
    "costUsd" DECIMAL(12,6) NOT NULL DEFAULT 0,
    "usageLogId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExportResearchArtifact_pkey" PRIMARY KEY ("id")
);

-- 9. ExportApiCacheEntry (Mutable API Cache, Distributed IN_FLIGHT Lease & Local Cron Mutex)
CREATE TABLE IF NOT EXISTS "ExportApiCacheEntry" (
    "id" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "endpointKey" TEXT NOT NULL,
    "requestHash" TEXT NOT NULL,
    "canonicalParamsJson" JSONB,
    "status" TEXT NOT NULL DEFAULT 'IN_FLIGHT',
    "lockToken" TEXT,
    "lockExpiresAt" TIMESTAMP(3),
    "httpStatus" INTEGER,
    "recordsReturned" INTEGER NOT NULL DEFAULT 0,
    "consecutiveErrors" INTEGER NOT NULL DEFAULT 0,
    "responseSummaryJson" JSONB,
    "lastUsageLogId" TEXT,
    "fetchedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExportApiCacheEntry_pkey" PRIMARY KEY ("id")
);

-- 10. ExportApiUsageLog (Strictly Append-Only API Spend & Audit Ledger)
CREATE TABLE IF NOT EXISTS "ExportApiUsageLog" (
    "id" TEXT NOT NULL,
    "cacheEntryId" TEXT,
    "provider" TEXT NOT NULL,
    "endpointKey" TEXT NOT NULL,
    "requestHash" TEXT NOT NULL,
    "actorUserId" TEXT,
    "status" TEXT NOT NULL,
    "httpStatus" INTEGER,
    "recordsReturned" INTEGER NOT NULL DEFAULT 0,
    "creditsCharged" DECIMAL(12,4) NOT NULL DEFAULT 0,
    "estimatedCostUsd" DECIMAL(12,6) NOT NULL DEFAULT 0,
    "latencyMs" INTEGER,
    "errorCode" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExportApiUsageLog_pkey" PRIMARY KEY ("id")
);

-- Indexes: ExportEntity
CREATE INDEX IF NOT EXISTS "ExportEntity_countryCode_status_baseFitScore_idx"
    ON "ExportEntity"("countryCode", "status", "baseFitScore" DESC);
CREATE INDEX IF NOT EXISTS "ExportEntity_countryCode_status_normalizedName_idx"
    ON "ExportEntity"("countryCode", "status", "normalizedName");
CREATE INDEX IF NOT EXISTS "ExportEntity_countryCode_status_nextResearchAfter_idx"
    ON "ExportEntity"("countryCode", "status", "nextResearchAfter");
CREATE INDEX IF NOT EXISTS "ExportEntity_countryCode_entityRole_factoryFit_idx"
    ON "ExportEntity"("countryCode", "entityRole", "factoryFit");
CREATE INDEX IF NOT EXISTS "ExportEntity_countryCode_rootDomain_idx"
    ON "ExportEntity"("countryCode", "rootDomain");
CREATE INDEX IF NOT EXISTS "ExportEntity_countryCode_brandStemKey_idx"
    ON "ExportEntity"("countryCode", "brandStemKey");
CREATE INDEX IF NOT EXISTS "ExportEntity_countryCode_matchingCoreKey_idx"
    ON "ExportEntity"("countryCode", "matchingCoreKey");
CREATE INDEX IF NOT EXISTS "ExportEntity_mergedIntoEntityId_idx"
    ON "ExportEntity"("mergedIntoEntityId");
CREATE INDEX IF NOT EXISTS "ExportEntity_parentGroupId_idx"
    ON "ExportEntity"("parentGroupId");
CREATE INDEX IF NOT EXISTS "ExportEntity_rollupsDirtyAt_idx"
    ON "ExportEntity"("rollupsDirtyAt");
CREATE INDEX IF NOT EXISTS "ExportEntity_crmCompanyId_idx"
    ON "ExportEntity"("crmCompanyId");

-- Indexes: ExportEntityAlias
CREATE INDEX IF NOT EXISTS "ExportEntityAlias_entityId_keyType_idx"
    ON "ExportEntityAlias"("entityId", "keyType");
CREATE UNIQUE INDEX IF NOT EXISTS "ExportEntityAlias_countryCode_keyType_normalizedValue_key"
    ON "ExportEntityAlias"("countryCode", "keyType", "normalizedValue");

-- Indexes: ExportEntitySource
CREATE INDEX IF NOT EXISTS "ExportEntitySource_entityId_sourceType_idx"
    ON "ExportEntitySource"("entityId", "sourceType");
CREATE INDEX IF NOT EXISTS "ExportEntitySource_sourceType_fetchedAt_idx"
    ON "ExportEntitySource"("sourceType", "fetchedAt" DESC);
CREATE UNIQUE INDEX IF NOT EXISTS "ExportEntitySource_sourceType_sourceRecordKey_key"
    ON "ExportEntitySource"("sourceType", "sourceRecordKey");
CREATE UNIQUE INDEX IF NOT EXISTS "ExportEntitySource_sourceType_externalId_key"
    ON "ExportEntitySource"("sourceType", "externalId");

-- Indexes: ExportFdaRegistration
CREATE INDEX IF NOT EXISTS "ExportFdaRegistration_countryCode_registrySource_status_las_idx"
    ON "ExportFdaRegistration"("countryCode", "registrySource", "status", "lastSeenInSyncAt");
CREATE INDEX IF NOT EXISTS "ExportFdaRegistration_countryCode_normalizedBrand_idx"
    ON "ExportFdaRegistration"("countryCode", "normalizedBrand");
CREATE INDEX IF NOT EXISTS "ExportFdaRegistration_countryCode_hsCode6_idx"
    ON "ExportFdaRegistration"("countryCode", "hsCode6");
CREATE INDEX IF NOT EXISTS "ExportFdaRegistration_originCountry_countryCode_idx"
    ON "ExportFdaRegistration"("originCountry", "countryCode");
CREATE INDEX IF NOT EXISTS "ExportFdaRegistration_entityId_status_idx"
    ON "ExportFdaRegistration"("entityId", "status");
CREATE UNIQUE INDEX IF NOT EXISTS "ExportFdaRegistration_countryCode_registrySource_recordKey_key"
    ON "ExportFdaRegistration"("countryCode", "registrySource", "recordKey");

-- Indexes: ExportCustomsShipment
CREATE INDEX IF NOT EXISTS "ExportCustomsShipment_billOfLadingNo_idx"
    ON "ExportCustomsShipment"("billOfLadingNo");
CREATE INDEX IF NOT EXISTS "ExportCustomsShipment_canonicalShipmentId_idx"
    ON "ExportCustomsShipment"("canonicalShipmentId");
CREATE INDEX IF NOT EXISTS "ExportCustomsShipment_destinationCountry_declaredHs6_idx"
    ON "ExportCustomsShipment"("destinationCountry", "declaredHs6");
CREATE INDEX IF NOT EXISTS "ExportCustomsShipment_destinationCountry_inferredHs6_idx"
    ON "ExportCustomsShipment"("destinationCountry", "inferredHs6");
CREATE INDEX IF NOT EXISTS "ExportCustomsShipment_importerEntityId_shipmentDate_idx"
    ON "ExportCustomsShipment"("importerEntityId", "shipmentDate" DESC);
CREATE INDEX IF NOT EXISTS "ExportCustomsShipment_normalizedExporter_idx"
    ON "ExportCustomsShipment"("normalizedExporter");
CREATE INDEX IF NOT EXISTS "ExportCustomsShipment_detectedBrands_idx"
    ON "ExportCustomsShipment" USING GIN ("detectedBrands");
CREATE UNIQUE INDEX IF NOT EXISTS "ExportCustomsShipment_sourceProvider_providerRowKey_key"
    ON "ExportCustomsShipment"("sourceProvider", "providerRowKey");

-- Indexes: ExportCountryBrandEntity
CREATE INDEX IF NOT EXISTS "ExportCountryBrandEntity_countryCode_normalizedBrand_isActi_idx"
    ON "ExportCountryBrandEntity"("countryCode", "normalizedBrand", "isActive", "reviewStatus", "confidenceScore" DESC);
CREATE INDEX IF NOT EXISTS "ExportCountryBrandEntity_entityId_idx"
    ON "ExportCountryBrandEntity"("entityId");
CREATE UNIQUE INDEX IF NOT EXISTS "ExportCountryBrandEntity_countryCode_normalizedBrand_entity_key"
    ON "ExportCountryBrandEntity"("countryCode", "normalizedBrand", "entityId", "evidenceType");

-- Indexes: ExportEntityContact
CREATE INDEX IF NOT EXISTS "ExportEntityContact_entityId_normalizedName_idx"
    ON "ExportEntityContact"("entityId", "normalizedName");
CREATE INDEX IF NOT EXISTS "ExportEntityContact_entityId_department_idx"
    ON "ExportEntityContact"("entityId", "department");
CREATE INDEX IF NOT EXISTS "ExportEntityContact_email_idx"
    ON "ExportEntityContact"("email");
CREATE INDEX IF NOT EXISTS "ExportEntityContact_linkedinSlug_idx"
    ON "ExportEntityContact"("linkedinSlug");
CREATE INDEX IF NOT EXISTS "ExportEntityContact_crmContactId_idx"
    ON "ExportEntityContact"("crmContactId");
CREATE UNIQUE INDEX IF NOT EXISTS "ExportEntityContact_entityId_emailNormalized_key"
    ON "ExportEntityContact"("entityId", "emailNormalized");
CREATE UNIQUE INDEX IF NOT EXISTS "ExportEntityContact_entityId_linkedinSlug_key"
    ON "ExportEntityContact"("entityId", "linkedinSlug");

-- Indexes: ExportResearchArtifact
CREATE INDEX IF NOT EXISTS "ExportResearchArtifact_countryCode_brandQuery_idx"
    ON "ExportResearchArtifact"("countryCode", "brandQuery");
CREATE INDEX IF NOT EXISTS "ExportResearchArtifact_entityId_createdAt_idx"
    ON "ExportResearchArtifact"("entityId", "createdAt" DESC);
CREATE INDEX IF NOT EXISTS "ExportResearchArtifact_researchType_createdAt_idx"
    ON "ExportResearchArtifact"("researchType", "createdAt" DESC);
CREATE INDEX IF NOT EXISTS "ExportResearchArtifact_reviewStatus_createdAt_idx"
    ON "ExportResearchArtifact"("reviewStatus", "createdAt" DESC);
CREATE INDEX IF NOT EXISTS "ExportResearchArtifact_sourceChannel_reviewStatus_createdAt_idx"
    ON "ExportResearchArtifact"("sourceChannel", "reviewStatus", "createdAt" DESC);
CREATE INDEX IF NOT EXISTS "ExportResearchArtifact_usageLogId_idx"
    ON "ExportResearchArtifact"("usageLogId");
CREATE UNIQUE INDEX IF NOT EXISTS "ExportResearchArtifact_sourceChannel_agentRunId_key"
    ON "ExportResearchArtifact"("sourceChannel", "agentRunId");

-- Indexes: ExportApiCacheEntry
CREATE INDEX IF NOT EXISTS "ExportApiCacheEntry_expiresAt_idx"
    ON "ExportApiCacheEntry"("expiresAt");
CREATE INDEX IF NOT EXISTS "ExportApiCacheEntry_status_lockExpiresAt_idx"
    ON "ExportApiCacheEntry"("status", "lockExpiresAt");
CREATE UNIQUE INDEX IF NOT EXISTS "ExportApiCacheEntry_provider_endpointKey_requestHash_key"
    ON "ExportApiCacheEntry"("provider", "endpointKey", "requestHash");

-- Indexes: ExportApiUsageLog
CREATE INDEX IF NOT EXISTS "ExportApiUsageLog_provider_createdAt_idx"
    ON "ExportApiUsageLog"("provider", "createdAt" DESC);
CREATE INDEX IF NOT EXISTS "ExportApiUsageLog_provider_status_createdAt_idx"
    ON "ExportApiUsageLog"("provider", "status", "createdAt" DESC);
CREATE INDEX IF NOT EXISTS "ExportApiUsageLog_cacheEntryId_idx"
    ON "ExportApiUsageLog"("cacheEntryId");

-- Indexes: ExportMarketListing Additive Deltas
CREATE INDEX IF NOT EXISTS "ExportMarketListing_countryCode_normalizedBrand_idx"
    ON "ExportMarketListing"("countryCode", "normalizedBrand");
CREATE INDEX IF NOT EXISTS "ExportMarketListing_countryCode_hsCode_platform_query_idx"
    ON "ExportMarketListing"("countryCode", "hsCode", "platform", "query");

-- Foreign Keys (Idempotent, ZERO ON DELETE CASCADE — strictly RESTRICT or SET NULL)
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ExportEntity_crmCompanyId_fkey') THEN
        ALTER TABLE "ExportEntity"
            ADD CONSTRAINT "ExportEntity_crmCompanyId_fkey"
            FOREIGN KEY ("crmCompanyId") REFERENCES "Company"("id")
            ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ExportEntity_mergedIntoEntityId_fkey') THEN
        ALTER TABLE "ExportEntity"
            ADD CONSTRAINT "ExportEntity_mergedIntoEntityId_fkey"
            FOREIGN KEY ("mergedIntoEntityId") REFERENCES "ExportEntity"("id")
            ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ExportEntity_parentGroupId_fkey') THEN
        ALTER TABLE "ExportEntity"
            ADD CONSTRAINT "ExportEntity_parentGroupId_fkey"
            FOREIGN KEY ("parentGroupId") REFERENCES "ExportEntity"("id")
            ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ExportEntityAlias_entityId_fkey') THEN
        ALTER TABLE "ExportEntityAlias"
            ADD CONSTRAINT "ExportEntityAlias_entityId_fkey"
            FOREIGN KEY ("entityId") REFERENCES "ExportEntity"("id")
            ON DELETE RESTRICT ON UPDATE CASCADE;
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ExportEntitySource_entityId_fkey') THEN
        ALTER TABLE "ExportEntitySource"
            ADD CONSTRAINT "ExportEntitySource_entityId_fkey"
            FOREIGN KEY ("entityId") REFERENCES "ExportEntity"("id")
            ON DELETE RESTRICT ON UPDATE CASCADE;
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ExportFdaRegistration_entityId_fkey') THEN
        ALTER TABLE "ExportFdaRegistration"
            ADD CONSTRAINT "ExportFdaRegistration_entityId_fkey"
            FOREIGN KEY ("entityId") REFERENCES "ExportEntity"("id")
            ON DELETE RESTRICT ON UPDATE CASCADE;
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ExportCustomsShipment_importerEntityId_fkey') THEN
        ALTER TABLE "ExportCustomsShipment"
            ADD CONSTRAINT "ExportCustomsShipment_importerEntityId_fkey"
            FOREIGN KEY ("importerEntityId") REFERENCES "ExportEntity"("id")
            ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ExportCustomsShipment_canonicalShipmentId_fkey') THEN
        ALTER TABLE "ExportCustomsShipment"
            ADD CONSTRAINT "ExportCustomsShipment_canonicalShipmentId_fkey"
            FOREIGN KEY ("canonicalShipmentId") REFERENCES "ExportCustomsShipment"("id")
            ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ExportCountryBrandEntity_entityId_fkey') THEN
        ALTER TABLE "ExportCountryBrandEntity"
            ADD CONSTRAINT "ExportCountryBrandEntity_entityId_fkey"
            FOREIGN KEY ("entityId") REFERENCES "ExportEntity"("id")
            ON DELETE RESTRICT ON UPDATE CASCADE;
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ExportEntityContact_entityId_fkey') THEN
        ALTER TABLE "ExportEntityContact"
            ADD CONSTRAINT "ExportEntityContact_entityId_fkey"
            FOREIGN KEY ("entityId") REFERENCES "ExportEntity"("id")
            ON DELETE RESTRICT ON UPDATE CASCADE;
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ExportEntityContact_crmContactId_fkey') THEN
        ALTER TABLE "ExportEntityContact"
            ADD CONSTRAINT "ExportEntityContact_crmContactId_fkey"
            FOREIGN KEY ("crmContactId") REFERENCES "Contact"("id")
            ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ExportResearchArtifact_entityId_fkey') THEN
        ALTER TABLE "ExportResearchArtifact"
            ADD CONSTRAINT "ExportResearchArtifact_entityId_fkey"
            FOREIGN KEY ("entityId") REFERENCES "ExportEntity"("id")
            ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ExportResearchArtifact_usageLogId_fkey') THEN
        ALTER TABLE "ExportResearchArtifact"
            ADD CONSTRAINT "ExportResearchArtifact_usageLogId_fkey"
            FOREIGN KEY ("usageLogId") REFERENCES "ExportApiUsageLog"("id")
            ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ExportApiUsageLog_cacheEntryId_fkey') THEN
        ALTER TABLE "ExportApiUsageLog"
            ADD CONSTRAINT "ExportApiUsageLog_cacheEntryId_fkey"
            FOREIGN KEY ("cacheEntryId") REFERENCES "ExportApiCacheEntry"("id")
            ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
END $$;
