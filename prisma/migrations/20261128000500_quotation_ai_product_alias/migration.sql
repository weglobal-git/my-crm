-- CreateTable: Self-learning alias dictionary for AI Quick Quote (Phase 1 Text & Phase 2 Image)
CREATE TABLE IF NOT EXISTS "QuotationProductAlias" (
    "id" TEXT NOT NULL,
    "scopeKey" TEXT NOT NULL DEFAULT 'GLOBAL',
    "normalizedPhrase" TEXT NOT NULL,
    "rawExamples" JSONB,
    "productId" TEXT NOT NULL,
    "variantId" TEXT,
    "companyId" TEXT,
    "defaultUnitType" TEXT,
    "usageCount" INTEGER NOT NULL DEFAULT 1,
    "rejectCount" INTEGER NOT NULL DEFAULT 0,
    "createdById" TEXT,
    "lastUsedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "QuotationProductAlias_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "QuotationProductAlias_scopeKey_normalizedPhrase_key"
    ON "QuotationProductAlias"("scopeKey", "normalizedPhrase");

CREATE INDEX IF NOT EXISTS "QuotationProductAlias_normalizedPhrase_idx"
    ON "QuotationProductAlias"("normalizedPhrase");

CREATE INDEX IF NOT EXISTS "QuotationProductAlias_companyId_idx"
    ON "QuotationProductAlias"("companyId");

CREATE INDEX IF NOT EXISTS "QuotationProductAlias_productId_idx"
    ON "QuotationProductAlias"("productId");

CREATE INDEX IF NOT EXISTS "QuotationProductAlias_variantId_idx"
    ON "QuotationProductAlias"("variantId");

CREATE INDEX IF NOT EXISTS "QuotationProductAlias_lastUsedAt_idx"
    ON "QuotationProductAlias"("lastUsedAt" DESC);

-- AddForeignKeys (idempotent guards)
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'QuotationProductAlias_productId_fkey'
    ) THEN
        ALTER TABLE "QuotationProductAlias"
            ADD CONSTRAINT "QuotationProductAlias_productId_fkey"
            FOREIGN KEY ("productId") REFERENCES "Product"("id")
            ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'QuotationProductAlias_variantId_fkey'
    ) THEN
        ALTER TABLE "QuotationProductAlias"
            ADD CONSTRAINT "QuotationProductAlias_variantId_fkey"
            FOREIGN KEY ("variantId") REFERENCES "ProductVariant"("id")
            ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'QuotationProductAlias_companyId_fkey'
    ) THEN
        ALTER TABLE "QuotationProductAlias"
            ADD CONSTRAINT "QuotationProductAlias_companyId_fkey"
            FOREIGN KEY ("companyId") REFERENCES "Company"("id")
            ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'QuotationProductAlias_createdById_fkey'
    ) THEN
        ALTER TABLE "QuotationProductAlias"
            ADD CONSTRAINT "QuotationProductAlias_createdById_fkey"
            FOREIGN KEY ("createdById") REFERENCES "User"("id")
            ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
END $$;
