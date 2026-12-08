-- Additive-only migration for Admin-Only Export Intelligence & Importer Plan (/plan)
-- Strictly uses CREATE TABLE IF NOT EXISTS / CREATE INDEX IF NOT EXISTS (zero destructive DDL).

CREATE TABLE IF NOT EXISTS "ExportPlanApiConfig" (
    "id" TEXT NOT NULL DEFAULT 'global',
    "searchProvider" TEXT NOT NULL DEFAULT 'serpapi',
    "searchApiKeyEnc" TEXT,
    "blProvider" TEXT NOT NULL DEFAULT 'billofladingdata',
    "blApiKeyEnc" TEXT,
    "blBaseUrl" TEXT,
    "ukChApiKeyEnc" TEXT,
    "googlePlacesKeyEnc" TEXT,
    "searchApiMonthlyBudget" INTEGER NOT NULL DEFAULT 1000,
    "searchApiUsedMonth" TEXT,
    "searchApiUsedCount" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExportPlanApiConfig_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "ExportMocStat" (
    "id" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "month" INTEGER NOT NULL,
    "hsCode" TEXT NOT NULL,
    "countryCode" TEXT NOT NULL,
    "countryNameEn" TEXT NOT NULL,
    "countryNameTh" TEXT NOT NULL,
    "monthQty" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "accQty" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "monthValueUsd" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "accValueUsd" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "monthValueThb" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "accValueThb" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "syncedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExportMocStat_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "ExportMarketListing" (
    "id" TEXT NOT NULL,
    "countryCode" TEXT NOT NULL,
    "hsCode" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "query" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "brand" TEXT,
    "seller" TEXT,
    "priceLocal" DOUBLE PRECISION,
    "currency" TEXT,
    "priceThb" DOUBLE PRECISION,
    "itemsSold" INTEGER,
    "rating" DOUBLE PRECISION,
    "reviews" INTEGER,
    "thumbnailUrl" TEXT,
    "productUrl" TEXT,
    "adActiveDays" INTEGER,
    "snippet" TEXT,
    "fetchedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExportMarketListing_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "ExportRdBrief" (
    "id" TEXT NOT NULL,
    "countryCode" TEXT NOT NULL,
    "hsCode" TEXT NOT NULL,
    "track" TEXT NOT NULL DEFAULT 'FAST_TRACK',
    "title" TEXT NOT NULL,
    "conceptSummary" TEXT NOT NULL,
    "heroIngredients" TEXT,
    "packSizeSpec" TEXT,
    "shelfPriceMinThb" DOUBLE PRECISION,
    "shelfPriceMaxThb" DOUBLE PRECISION,
    "maxFobThb" DOUBLE PRECISION,
    "targetFactoryCostThb" DOUBLE PRECISION,
    "painPointsJson" JSONB NOT NULL DEFAULT '[]',
    "regulatoryNotes" TEXT,
    "closestCatalogProduct" TEXT,
    "status" TEXT NOT NULL DEFAULT 'IDEA',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExportRdBrief_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "ExportImporterLead" (
    "id" TEXT NOT NULL,
    "countryCode" TEXT NOT NULL,
    "hsCode" TEXT,
    "companyName" TEXT NOT NULL,
    "normalizedName" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "shipmentCount" INTEGER,
    "avgShipmentUsd" DOUBLE PRECISION,
    "totalValueUsd" DOUBLE PRECISION,
    "totalWeightKg" DOUBLE PRECISION,
    "brandsOrProductsJson" JSONB NOT NULL DEFAULT '[]',
    "topSuppliersJson" JSONB NOT NULL DEFAULT '[]',
    "address" TEXT,
    "phone" TEXT,
    "website" TEXT,
    "email" TEXT,
    "lastActiveDate" TEXT,
    "aiAnalysisJson" JSONB,
    "crmCompanyId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExportImporterLead_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "ExportMocStat_year_month_hsCode_countryCode_key"
  ON "ExportMocStat"("year", "month", "hsCode", "countryCode");
CREATE INDEX IF NOT EXISTS "ExportMocStat_year_month_hsCode_idx"
  ON "ExportMocStat"("year", "month", "hsCode");
CREATE INDEX IF NOT EXISTS "ExportMocStat_countryCode_hsCode_idx"
  ON "ExportMocStat"("countryCode", "hsCode");

CREATE INDEX IF NOT EXISTS "ExportMarketListing_countryCode_platform_fetchedAt_idx"
  ON "ExportMarketListing"("countryCode", "platform", "fetchedAt" DESC);
CREATE INDEX IF NOT EXISTS "ExportMarketListing_countryCode_hsCode_idx"
  ON "ExportMarketListing"("countryCode", "hsCode");

CREATE INDEX IF NOT EXISTS "ExportRdBrief_countryCode_createdAt_idx"
  ON "ExportRdBrief"("countryCode", "createdAt" DESC);
CREATE INDEX IF NOT EXISTS "ExportRdBrief_status_idx"
  ON "ExportRdBrief"("status");

CREATE UNIQUE INDEX IF NOT EXISTS "ExportImporterLead_countryCode_normalizedName_source_key"
  ON "ExportImporterLead"("countryCode", "normalizedName", "source");
CREATE INDEX IF NOT EXISTS "ExportImporterLead_countryCode_source_idx"
  ON "ExportImporterLead"("countryCode", "source");
CREATE INDEX IF NOT EXISTS "ExportImporterLead_countryCode_hsCode_idx"
  ON "ExportImporterLead"("countryCode", "hsCode");
CREATE INDEX IF NOT EXISTS "ExportImporterLead_crmCompanyId_idx"
  ON "ExportImporterLead"("crmCompanyId");
