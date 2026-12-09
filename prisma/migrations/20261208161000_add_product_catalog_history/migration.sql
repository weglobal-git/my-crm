-- CreateTable: Saved Product Catalog History snapshots (named catalogs with saved timestamp)
CREATE TABLE IF NOT EXISTS "ProductCatalogHistory" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'THB',
    "exchangeRate" DOUBLE PRECISION NOT NULL DEFAULT 34,
    "layoutMode" TEXT NOT NULL DEFAULT 'list',
    "pricingMode" TEXT NOT NULL DEFAULT 'auto',
    "itemCount" INTEGER NOT NULL DEFAULT 0,
    "previewProductNames" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "optionsSnapshot" JSONB NOT NULL,
    "itemsSnapshot" JSONB NOT NULL,
    "manualOverridesSnapshot" JSONB,
    "creatorId" TEXT NOT NULL,
    "savedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProductCatalogHistory_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ProductCatalogHistory_savedAt_idx"
    ON "ProductCatalogHistory"("savedAt" DESC);

CREATE INDEX IF NOT EXISTS "ProductCatalogHistory_creatorId_savedAt_idx"
    ON "ProductCatalogHistory"("creatorId", "savedAt" DESC);

CREATE INDEX IF NOT EXISTS "ProductCatalogHistory_currency_savedAt_idx"
    ON "ProductCatalogHistory"("currency", "savedAt" DESC);

-- AddForeignKey (idempotent guard)
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'ProductCatalogHistory_creatorId_fkey'
    ) THEN
        ALTER TABLE "ProductCatalogHistory"
            ADD CONSTRAINT "ProductCatalogHistory_creatorId_fkey"
            FOREIGN KEY ("creatorId") REFERENCES "User"("id")
            ON DELETE RESTRICT ON UPDATE CASCADE;
    END IF;
END $$;
