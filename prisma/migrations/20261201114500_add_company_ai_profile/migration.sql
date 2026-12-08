-- Additive 1:1 Bounded Account Living Profile (~300 tokens max per Company)
CREATE TABLE IF NOT EXISTS "CompanyAiProfile" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "profileJson" JSONB NOT NULL DEFAULT '{}',
    "summaryText" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "lastRefreshedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CompanyAiProfile_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "CompanyAiProfile_companyId_key" ON "CompanyAiProfile"("companyId");
CREATE INDEX IF NOT EXISTS "CompanyAiProfile_lastRefreshedAt_idx" ON "CompanyAiProfile"("lastRefreshedAt");

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'CompanyAiProfile_companyId_fkey'
    ) THEN
        ALTER TABLE "CompanyAiProfile"
            ADD CONSTRAINT "CompanyAiProfile_companyId_fkey"
            FOREIGN KEY ("companyId") REFERENCES "Company"("id")
            ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;
