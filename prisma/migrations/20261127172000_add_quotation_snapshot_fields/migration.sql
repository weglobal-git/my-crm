-- Additive-only migration for immutable Quotation snapshots, flexible Order Qty mode, and history indexing
ALTER TABLE "Quotation" ADD COLUMN IF NOT EXISTS "title" TEXT;
ALTER TABLE "Quotation" ADD COLUMN IF NOT EXISTS "currency" TEXT NOT NULL DEFAULT 'THB';
ALTER TABLE "Quotation" ADD COLUMN IF NOT EXISTS "exchangeRate" DOUBLE PRECISION;
ALTER TABLE "Quotation" ADD COLUMN IF NOT EXISTS "incoterm" TEXT DEFAULT 'EXW';
ALTER TABLE "Quotation" ADD COLUMN IF NOT EXISTS "paymentTerm" TEXT;
ALTER TABLE "Quotation" ADD COLUMN IF NOT EXISTS "note" TEXT;
ALTER TABLE "Quotation" ADD COLUMN IF NOT EXISTS "includeOrderQty" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Quotation" ADD COLUMN IF NOT EXISTS "totalCartons" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Quotation" ADD COLUMN IF NOT EXISTS "totalPieces" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Quotation" ADD COLUMN IF NOT EXISTS "customerSnapshot" JSONB;
ALTER TABLE "Quotation" ADD COLUMN IF NOT EXISTS "layoutOptions" JSONB;
ALTER TABLE "Quotation" ADD COLUMN IF NOT EXISTS "sentAt" TIMESTAMP(3);
ALTER TABLE "Quotation" ADD COLUMN IF NOT EXISTS "revisionOfId" TEXT;

CREATE INDEX IF NOT EXISTS "Quotation_companyId_createdAt_idx" ON "Quotation"("companyId", "createdAt" DESC);
CREATE INDEX IF NOT EXISTS "Quotation_creatorId_createdAt_idx" ON "Quotation"("creatorId", "createdAt" DESC);
CREATE INDEX IF NOT EXISTS "Quotation_status_createdAt_idx" ON "Quotation"("status", "createdAt" DESC);
CREATE INDEX IF NOT EXISTS "Quotation_createdAt_idx" ON "Quotation"("createdAt" DESC);
CREATE INDEX IF NOT EXISTS "Quotation_revisionOfId_idx" ON "Quotation"("revisionOfId");

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'Quotation_revisionOfId_fkey'
    ) THEN
        ALTER TABLE "Quotation"
            ADD CONSTRAINT "Quotation_revisionOfId_fkey"
            FOREIGN KEY ("revisionOfId") REFERENCES "Quotation"("id") ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
END $$;

ALTER TABLE "QuotationItem" ALTER COLUMN "variantId" DROP NOT NULL;
ALTER TABLE "QuotationItem" ALTER COLUMN "quantity" SET DEFAULT 0;
ALTER TABLE "QuotationItem" ALTER COLUMN "totalPrice" SET DEFAULT 0;

ALTER TABLE "QuotationItem" ADD COLUMN IF NOT EXISTS "sortOrder" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "QuotationItem" ADD COLUMN IF NOT EXISTS "productId" TEXT;
ALTER TABLE "QuotationItem" ADD COLUMN IF NOT EXISTS "productNameSnapshot" TEXT NOT NULL DEFAULT '';
ALTER TABLE "QuotationItem" ADD COLUMN IF NOT EXISTS "brandSnapshot" TEXT;
ALTER TABLE "QuotationItem" ADD COLUMN IF NOT EXISTS "categorySnapshot" TEXT;
ALTER TABLE "QuotationItem" ADD COLUMN IF NOT EXISTS "imageUrlSnapshot" TEXT;
ALTER TABLE "QuotationItem" ADD COLUMN IF NOT EXISTS "formulasSnapshot" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "QuotationItem" ADD COLUMN IF NOT EXISTS "hsCodeSnapshot" TEXT;
ALTER TABLE "QuotationItem" ADD COLUMN IF NOT EXISTS "cartonQtySnapshot" INTEGER;
ALTER TABLE "QuotationItem" ADD COLUMN IF NOT EXISTS "cartonGwSnapshot" DOUBLE PRECISION;
ALTER TABLE "QuotationItem" ADD COLUMN IF NOT EXISTS "cartonDimSnapshot" TEXT;
ALTER TABLE "QuotationItem" ADD COLUMN IF NOT EXISTS "cbmSnapshot" DOUBLE PRECISION;
ALTER TABLE "QuotationItem" ADD COLUMN IF NOT EXISTS "stepTiersSnapshot" JSONB;
ALTER TABLE "QuotationItem" ADD COLUMN IF NOT EXISTS "isManualPrice" BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS "QuotationItem_productId_idx" ON "QuotationItem"("productId");
