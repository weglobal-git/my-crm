-- Additive Data Integrity migration for Quotation, QuotationItem, and CompanyPrice
ALTER TABLE "Quotation"
  ADD COLUMN IF NOT EXISTS "contactId" TEXT,
  ADD COLUMN IF NOT EXISTS "salesOwnerId" TEXT;

ALTER TABLE "QuotationItem"
  ADD COLUMN IF NOT EXISTS "freeKeyCategory" TEXT;

ALTER TABLE "CompanyPrice"
  ADD COLUMN IF NOT EXISTS "currency" TEXT NOT NULL DEFAULT 'THB',
  ADD COLUMN IF NOT EXISTS "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ADD COLUMN IF NOT EXISTS "sourceQuotationId" TEXT;

CREATE INDEX IF NOT EXISTS "Quotation_contactId_idx" ON "Quotation"("contactId");
CREATE INDEX IF NOT EXISTS "Quotation_salesOwnerId_createdAt_idx" ON "Quotation"("salesOwnerId", "createdAt" DESC);
CREATE INDEX IF NOT EXISTS "CompanyPrice_sourceQuotationId_idx" ON "CompanyPrice"("sourceQuotationId");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'Quotation_contactId_fkey'
  ) THEN
    ALTER TABLE "Quotation"
      ADD CONSTRAINT "Quotation_contactId_fkey"
      FOREIGN KEY ("contactId") REFERENCES "Contact"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'Quotation_salesOwnerId_fkey'
  ) THEN
    ALTER TABLE "Quotation"
      ADD CONSTRAINT "Quotation_salesOwnerId_fkey"
      FOREIGN KEY ("salesOwnerId") REFERENCES "User"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'CompanyPrice_sourceQuotationId_fkey'
  ) THEN
    ALTER TABLE "CompanyPrice"
      ADD CONSTRAINT "CompanyPrice_sourceQuotationId_fkey"
      FOREIGN KEY ("sourceQuotationId") REFERENCES "Quotation"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
