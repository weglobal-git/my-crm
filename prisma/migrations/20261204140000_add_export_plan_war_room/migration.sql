-- DropForeignKey
ALTER TABLE "QuotationItem" DROP CONSTRAINT "QuotationItem_variantId_fkey";

-- DropIndex
DROP INDEX "Company_order_idx";

-- DropIndex
DROP INDEX "Company_status_order_createdAt_idx";

-- DropIndex
DROP INDEX "Product_order_idx";

-- DropIndex
DROP INDEX "Product_status_order_createdAt_idx";

-- AlterTable
ALTER TABLE "AgentActionPlan" ALTER COLUMN "updatedAt" DROP DEFAULT;

-- AlterTable
ALTER TABLE "AgentActionStep" ALTER COLUMN "updatedAt" DROP DEFAULT;

-- AlterTable
ALTER TABLE "AgentLearningRule" ALTER COLUMN "updatedAt" DROP DEFAULT;

-- AlterTable
ALTER TABLE "ChannelThread" ALTER COLUMN "updatedAt" DROP DEFAULT;

-- AlterTable
ALTER TABLE "Company" DROP COLUMN "order";

-- AlterTable
ALTER TABLE "CompanyAiProfile" ALTER COLUMN "updatedAt" DROP DEFAULT;

-- AlterTable
ALTER TABLE "DealIntelligenceState" ALTER COLUMN "updatedAt" DROP DEFAULT;

-- AlterTable
ALTER TABLE "DealProgressFlow" ALTER COLUMN "updatedAt" DROP DEFAULT;

-- AlterTable
ALTER TABLE "DealProgressStep" ALTER COLUMN "updatedAt" DROP DEFAULT;

-- AlterTable
ALTER TABLE "DealTeamChatMessage" ALTER COLUMN "updatedAt" DROP DEFAULT;

-- AlterTable
ALTER TABLE "Product" DROP COLUMN "order";

-- AlterTable
ALTER TABLE "ProgressFlowTemplate" ALTER COLUMN "updatedAt" DROP DEFAULT;

-- AlterTable
ALTER TABLE "ProgressFlowTemplateGroup" ALTER COLUMN "updatedAt" DROP DEFAULT;

-- AlterTable
ALTER TABLE "Quotation" ALTER COLUMN "incoterm" SET DEFAULT 'FACTORY EX-WORK';

-- AlterTable
ALTER TABLE "QuotationProductAlias" ALTER COLUMN "updatedAt" DROP DEFAULT;

-- CreateTable
CREATE TABLE "ExportPlanConfig" (
    "id" TEXT NOT NULL DEFAULT 'global',
    "serpApiKeyEncrypted" TEXT,
    "obmTargetPct" INTEGER NOT NULL DEFAULT 80,
    "oemTargetPct" INTEGER NOT NULL DEFAULT 20,
    "annualRevenueTargetTHB" DOUBLE PRECISION NOT NULL DEFAULT 100000000,
    "maxCountryExposurePct" INTEGER NOT NULL DEFAULT 20,
    "maxAccountExposurePct" INTEGER NOT NULL DEFAULT 12,
    "cronEnabled" BOOLEAN NOT NULL DEFAULT true,
    "monthlyCreditBudget" INTEGER NOT NULL DEFAULT 250,
    "creditsUsedThisMonth" INTEGER NOT NULL DEFAULT 0,
    "creditsResetMonth" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ExportPlanConfig_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExportMarketPlan" (
    "id" TEXT NOT NULL,
    "countryCode" TEXT NOT NULL,
    "countryName" TEXT NOT NULL,
    "countryNameTh" TEXT,
    "region" TEXT NOT NULL,
    "sprintWave" TEXT NOT NULL DEFAULT 'SPRINT_2',
    "entryMode" TEXT NOT NULL DEFAULT 'OBM_DISTRIBUTOR',
    "obmWeightPct" INTEGER NOT NULL DEFAULT 80,
    "scoreMarket" INTEGER NOT NULL DEFAULT 15,
    "scoreFit4d" INTEGER NOT NULL DEFAULT 15,
    "scoreRightToWin" INTEGER NOT NULL DEFAULT 12,
    "scoreRegTariff" INTEGER NOT NULL DEFAULT 10,
    "scoreMacroRisk" INTEGER NOT NULL DEFAULT 10,
    "totalScore" INTEGER NOT NULL DEFAULT 62,
    "fitProductSummary" TEXT,
    "fitThaiAffinity" TEXT,
    "fitPackagingSpec" TEXT,
    "fitPriceCorridor" TEXT,
    "ftaAgreement" TEXT,
    "regBody" TEXT,
    "regLeadTimeMonths" INTEGER,
    "regNotes" TEXT,
    "targetRevenueTHB" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ExportMarketPlan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExportTradeOrbitBatch" (
    "id" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "hsCode" TEXT NOT NULL,
    "hsLevel" TEXT,
    "hsDescription" TEXT,
    "periodStart" TEXT NOT NULL,
    "periodEnd" TEXT NOT NULL,
    "rowCount" INTEGER NOT NULL DEFAULT 0,
    "totalExportMTHB" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "totalImportMTHB" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "importedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExportTradeOrbitBatch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExportTradeOrbitRow" (
    "id" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "yearMonth" TEXT NOT NULL,
    "thaiYear" INTEGER,
    "direction" TEXT NOT NULL,
    "hsCode" TEXT NOT NULL,
    "hsLevel" TEXT,
    "countryTh" TEXT NOT NULL,
    "countryEn" TEXT NOT NULL,
    "countryCode" TEXT,
    "valueMTHB" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "quantity" DOUBLE PRECISION,
    "unit" TEXT,

    CONSTRAINT "ExportTradeOrbitRow_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExportRadarQuery" (
    "id" TEXT NOT NULL,
    "countryCode" TEXT NOT NULL,
    "countryName" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "engine" TEXT NOT NULL DEFAULT 'google_shopping',
    "queryText" TEXT NOT NULL,
    "domain" TEXT,
    "gl" TEXT NOT NULL DEFAULT 'vn',
    "hl" TEXT NOT NULL DEFAULT 'en',
    "currency" TEXT NOT NULL DEFAULT 'THB',
    "cronEnabled" BOOLEAN NOT NULL DEFAULT true,
    "lastScannedAt" TIMESTAMP(3),
    "lastResultCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ExportRadarQuery_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExportMarketSignal" (
    "id" TEXT NOT NULL,
    "queryId" TEXT NOT NULL,
    "countryCode" TEXT NOT NULL,
    "engine" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "brand" TEXT,
    "sourceStore" TEXT,
    "priceRaw" TEXT,
    "priceLocal" DOUBLE PRECISION,
    "currency" TEXT,
    "priceTHB" DOUBLE PRECISION,
    "packSizeMlG" DOUBLE PRECISION,
    "pricePer100UnitTHB" DOUBLE PRECISION,
    "rating" DOUBLE PRECISION,
    "reviews" INTEGER,
    "unitsSoldText" TEXT,
    "link" TEXT,
    "thumbnail" TEXT,
    "snippet" TEXT,
    "trendScore" INTEGER,
    "rawJson" JSONB,
    "fetchedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExportMarketSignal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExportRdWorkOrder" (
    "id" TEXT NOT NULL,
    "jobCode" TEXT NOT NULL,
    "revision" TEXT NOT NULL DEFAULT 'Rev.00',
    "status" TEXT NOT NULL DEFAULT 'BRIEFING',
    "speedTrack" TEXT NOT NULL DEFAULT 'FAST_TRACK_30D',
    "targetLaunchMonth" TEXT,
    "targetCountry" TEXT NOT NULL DEFAULT 'Vietnam',
    "category" TEXT NOT NULL DEFAULT 'Body Lotion',
    "brandTh" TEXT NOT NULL DEFAULT 'แคร์บิว',
    "brandEn" TEXT NOT NULL DEFAULT 'Carebeau',
    "fdaNameTh" TEXT NOT NULL,
    "fdaNameEn" TEXT NOT NULL,
    "designConcept" TEXT,
    "technologyInnovation" TEXT,
    "superiorSellingPoints" TEXT,
    "superiorMarketingClaims" TEXT,
    "competitorAnalysis" TEXT,
    "competitorBenchmarksJson" JSONB NOT NULL DEFAULT '[]',
    "pricingStructureJson" JSONB NOT NULL DEFAULT '{}',
    "formulaTagline" TEXT,
    "keyActivesJson" JSONB NOT NULL DEFAULT '[]',
    "propertiesTh" TEXT,
    "descriptionEn" TEXT,
    "netVolumeTh" TEXT,
    "netVolumeEn" TEXT,
    "volumeFontNoteTh" TEXT DEFAULT '*ขนาดของตัวอักษรและตัวเลขต้องไม่น้อยกว่า 6 มม.',
    "volumeFontNoteEn" TEXT DEFAULT '*The size of letters and numbers must not be less than 6 mm.',
    "directionsTh" TEXT,
    "directionsEn" TEXT,
    "cautionTh" TEXT DEFAULT '-',
    "cautionEn" TEXT DEFAULT '-',
    "suggestionTh" TEXT DEFAULT '-',
    "suggestionEn" TEXT DEFAULT '-',
    "ingredientsInci" TEXT,
    "fdaNotificationNo" TEXT DEFAULT 'รอเลขจดแจ้ง',
    "barcode" TEXT,
    "manufacturerTh" TEXT DEFAULT 'บริษัท เอสบี อินเตอร์แลบ จำกัด
เลขที่ 9/5 ม.6 ต.บึงทองหลาง อ.ลำลูกกา จ.ปทุมธานี 12150
โทรศัพท์ : 02-150-7790, 02-152-8825
www.carebeau-enjoy.com',
    "manufacturerEn" TEXT DEFAULT 'SB Interlab Co.,Ltd.
9/5 Moo 6, Bueng Thonglang, Lam Luk Ka, Pathum Thani 12150',
    "retailPriceText" TEXT DEFAULT 'ไม่ระบุ',
    "lotMfdNoteTh" TEXT DEFAULT 'ครั้งที่ผลิต วัน/เดือน/ปีผลิต หมดอายุ : ดูที่บรรจุภัณฑ์',
    "lotMfdNoteEn" TEXT DEFAULT 'LOT NO./MFD./EXP.: SEE ON THE PACKING',
    "originText" TEXT DEFAULT 'MADE IN THAILAND',
    "exportComplianceNotes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ExportRdWorkOrder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExportOemFormula" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "baseTechnology" TEXT,
    "heroActives" TEXT,
    "moqUnits" INTEGER NOT NULL DEFAULT 3000,
    "leadTimeDays" INTEGER NOT NULL DEFAULT 30,
    "estimatedCostTHB" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "suggestedFobTHB" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "stabilityReady" BOOLEAN NOT NULL DEFAULT true,
    "halalReady" BOOLEAN NOT NULL DEFAULT true,
    "iso22716Ready" BOOLEAN NOT NULL DEFAULT true,
    "exclusiveMaxSlots" INTEGER NOT NULL DEFAULT 3,
    "exclusiveReservedJson" JSONB NOT NULL DEFAULT '[]',
    "status" TEXT NOT NULL DEFAULT 'AVAILABLE',
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ExportOemFormula_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExportPackagingPartner" (
    "id" TEXT NOT NULL,
    "supplierName" TEXT NOT NULL,
    "contactName" TEXT,
    "phoneEmail" TEXT,
    "packagingTypes" TEXT NOT NULL,
    "moqRange" TEXT,
    "leadTimeDays" INTEGER,
    "showroomSlot" TEXT,
    "campaignStatus" TEXT NOT NULL DEFAULT 'INVITED',
    "sampleCount" INTEGER NOT NULL DEFAULT 0,
    "termsNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ExportPackagingPartner_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExportPriceScenario" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "countryCode" TEXT NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "fxRateToTHB" DOUBLE PRECISION NOT NULL DEFAULT 34.5,
    "incoterm" TEXT NOT NULL DEFAULT 'FOB',
    "freight20ftTHB" DOUBLE PRECISION NOT NULL DEFAULT 65000,
    "insurancePct" DOUBLE PRECISION NOT NULL DEFAULT 0.5,
    "dutyPct" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "vatPct" DOUBLE PRECISION NOT NULL DEFAULT 10,
    "distributorMarginPct" DOUBLE PRECISION NOT NULL DEFAULT 25,
    "retailerMarginPct" DOUBLE PRECISION NOT NULL DEFAULT 30,
    "itemsJson" JSONB NOT NULL DEFAULT '[]',
    "summaryJson" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ExportPriceScenario_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExportRiskSignal" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "category" TEXT NOT NULL DEFAULT 'POLITICS_BORDER',
    "severity" TEXT NOT NULL DEFAULT 'HIGH',
    "affectedCountries" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "impactSummary" TEXT NOT NULL,
    "mitigationPlaybook" TEXT NOT NULL,
    "deadlineDate" TIMESTAMP(3),
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ExportRiskSignal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExportActionItem" (
    "id" TEXT NOT NULL,
    "phase" TEXT NOT NULL DEFAULT 'PHASE_0_FOUNDATION',
    "sprintWave" TEXT,
    "country" TEXT,
    "title" TEXT NOT NULL,
    "detail" TEXT,
    "ownerRole" TEXT,
    "govToolTag" TEXT,
    "dueDate" TIMESTAMP(3),
    "status" TEXT NOT NULL DEFAULT 'TODO',
    "outcomeNote" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ExportActionItem_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ExportMarketPlan_countryCode_key" ON "ExportMarketPlan"("countryCode");

-- CreateIndex
CREATE INDEX "ExportMarketPlan_sprintWave_totalScore_idx" ON "ExportMarketPlan"("sprintWave", "totalScore" DESC);

-- CreateIndex
CREATE INDEX "ExportTradeOrbitBatch_hsCode_importedAt_idx" ON "ExportTradeOrbitBatch"("hsCode", "importedAt" DESC);

-- CreateIndex
CREATE INDEX "ExportTradeOrbitRow_hsCode_direction_yearMonth_idx" ON "ExportTradeOrbitRow"("hsCode", "direction", "yearMonth");

-- CreateIndex
CREATE INDEX "ExportTradeOrbitRow_countryEn_direction_hsCode_idx" ON "ExportTradeOrbitRow"("countryEn", "direction", "hsCode");

-- CreateIndex
CREATE INDEX "ExportTradeOrbitRow_batchId_direction_idx" ON "ExportTradeOrbitRow"("batchId", "direction");

-- CreateIndex
CREATE UNIQUE INDEX "ExportTradeOrbitRow_batchId_yearMonth_direction_hsCode_coun_key" ON "ExportTradeOrbitRow"("batchId", "yearMonth", "direction", "hsCode", "countryTh");

-- CreateIndex
CREATE INDEX "ExportRadarQuery_countryCode_engine_idx" ON "ExportRadarQuery"("countryCode", "engine");

-- CreateIndex
CREATE INDEX "ExportRadarQuery_cronEnabled_idx" ON "ExportRadarQuery"("cronEnabled");

-- CreateIndex
CREATE INDEX "ExportMarketSignal_queryId_fetchedAt_idx" ON "ExportMarketSignal"("queryId", "fetchedAt" DESC);

-- CreateIndex
CREATE INDEX "ExportMarketSignal_countryCode_category_fetchedAt_idx" ON "ExportMarketSignal"("countryCode", "category", "fetchedAt" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "ExportRdWorkOrder_jobCode_key" ON "ExportRdWorkOrder"("jobCode");

-- CreateIndex
CREATE INDEX "ExportRdWorkOrder_status_updatedAt_idx" ON "ExportRdWorkOrder"("status", "updatedAt" DESC);

-- CreateIndex
CREATE INDEX "ExportRdWorkOrder_targetCountry_idx" ON "ExportRdWorkOrder"("targetCountry");

-- CreateIndex
CREATE UNIQUE INDEX "ExportOemFormula_code_key" ON "ExportOemFormula"("code");

-- CreateIndex
CREATE INDEX "ExportOemFormula_category_status_idx" ON "ExportOemFormula"("category", "status");

-- CreateIndex
CREATE INDEX "ExportPackagingPartner_campaignStatus_idx" ON "ExportPackagingPartner"("campaignStatus");

-- CreateIndex
CREATE INDEX "ExportPriceScenario_countryCode_updatedAt_idx" ON "ExportPriceScenario"("countryCode", "updatedAt" DESC);

-- CreateIndex
CREATE INDEX "ExportRiskSignal_status_severity_idx" ON "ExportRiskSignal"("status", "severity");

-- CreateIndex
CREATE INDEX "ExportActionItem_phase_status_sortOrder_idx" ON "ExportActionItem"("phase", "status", "sortOrder");

-- CreateIndex
CREATE INDEX "Product_starRating_idx" ON "Product"("starRating");

-- CreateIndex
CREATE INDEX "Product_status_starRating_createdAt_idx" ON "Product"("status", "starRating" DESC, "createdAt" DESC);

-- AddForeignKey
ALTER TABLE "QuotationItem" ADD CONSTRAINT "QuotationItem_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "ProductVariant"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExportTradeOrbitRow" ADD CONSTRAINT "ExportTradeOrbitRow_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "ExportTradeOrbitBatch"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExportMarketSignal" ADD CONSTRAINT "ExportMarketSignal_queryId_fkey" FOREIGN KEY ("queryId") REFERENCES "ExportRadarQuery"("id") ON DELETE CASCADE ON UPDATE CASCADE;

