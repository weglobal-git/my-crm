-- Additive Migration: CompanyAddress.companyName & CompanyShippingMark per Account

ALTER TABLE "CompanyAddress"
    ADD COLUMN IF NOT EXISTS "companyName" TEXT;

CREATE TABLE IF NOT EXISTS "CompanyShippingMark" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "mark" TEXT NOT NULL,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "usageCount" INTEGER NOT NULL DEFAULT 1,
    "lastUsedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CompanyShippingMark_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "CompanyShippingMark_companyId_mark_key"
    ON "CompanyShippingMark"("companyId", "mark");

CREATE INDEX IF NOT EXISTS "CompanyShippingMark_companyId_isDefault_lastUsedAt_idx"
    ON "CompanyShippingMark"("companyId", "isDefault" DESC, "lastUsedAt" DESC);

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'CompanyShippingMark_companyId_fkey'
    ) THEN
        ALTER TABLE "CompanyShippingMark"
            ADD CONSTRAINT "CompanyShippingMark_companyId_fkey"
            FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;

-- Backfill existing historical shipping marks from past Quotations per Account (idempotent)
INSERT INTO "CompanyShippingMark" ("id", "companyId", "mark", "isDefault", "usageCount", "lastUsedAt", "createdAt", "updatedAt")
SELECT
    'csm_' || md5(q."companyId" || '::' || btrim(q."shippingMark")),
    q."companyId",
    btrim(q."shippingMark") AS mark,
    false,
    COUNT(*)::INTEGER AS usage_count,
    MAX(COALESCE(q."documentDate", q."createdAt")) AS last_used_at,
    MIN(q."createdAt") AS created_at,
    CURRENT_TIMESTAMP AS updated_at
FROM "Quotation" q
WHERE q."shippingMark" IS NOT NULL
  AND btrim(q."shippingMark") <> ''
GROUP BY q."companyId", btrim(q."shippingMark")
ON CONFLICT ("companyId", "mark") DO NOTHING;
