-- Additive-only migration for formal Quotation / Invoice / Packing List document fields,
-- bank account & important notes snapshots, discount/VAT totals, and free-key line items.
ALTER TABLE "Quotation" ADD COLUMN IF NOT EXISTS "documentType" TEXT NOT NULL DEFAULT 'QUOTATION';
ALTER TABLE "Quotation" ADD COLUMN IF NOT EXISTS "documentDate" TIMESTAMP(3);
ALTER TABLE "Quotation" ADD COLUMN IF NOT EXISTS "shippedFrom" TEXT DEFAULT 'Bangkok, Thailand';
ALTER TABLE "Quotation" ADD COLUMN IF NOT EXISTS "shippedTo" TEXT;
ALTER TABLE "Quotation" ADD COLUMN IF NOT EXISTS "preparedBy" TEXT;
ALTER TABLE "Quotation" ADD COLUMN IF NOT EXISTS "countryOfOrigin" TEXT DEFAULT 'Thailand';
ALTER TABLE "Quotation" ADD COLUMN IF NOT EXISTS "shippingMark" TEXT;
ALTER TABLE "Quotation" ADD COLUMN IF NOT EXISTS "discountType" TEXT DEFAULT 'NONE';
ALTER TABLE "Quotation" ADD COLUMN IF NOT EXISTS "discountValue" DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE "Quotation" ADD COLUMN IF NOT EXISTS "discountLabel" TEXT;
ALTER TABLE "Quotation" ADD COLUMN IF NOT EXISTS "discountAmount" DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE "Quotation" ADD COLUMN IF NOT EXISTS "vatRate" DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE "Quotation" ADD COLUMN IF NOT EXISTS "vatAmount" DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE "Quotation" ADD COLUMN IF NOT EXISTS "subtotalAmount" DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE "Quotation" ADD COLUMN IF NOT EXISTS "bankAccountSnapshot" JSONB;
ALTER TABLE "Quotation" ADD COLUMN IF NOT EXISTS "importantNotes" JSONB;

CREATE INDEX IF NOT EXISTS "Quotation_documentType_createdAt_idx" ON "Quotation"("documentType", "createdAt" DESC);

ALTER TABLE "QuotationItem" ADD COLUMN IF NOT EXISTS "itemType" TEXT NOT NULL DEFAULT 'PRODUCT';
ALTER TABLE "QuotationItem" ADD COLUMN IF NOT EXISTS "units" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "QuotationItem" ADD COLUMN IF NOT EXISTS "formulaNameSnapshot" TEXT;
ALTER TABLE "QuotationItem" ADD COLUMN IF NOT EXISTS "thaiDescriptionSnapshot" TEXT;
ALTER TABLE "QuotationItem" ADD COLUMN IF NOT EXISTS "websiteUrlSnapshot" TEXT;
ALTER TABLE "QuotationItem" ADD COLUMN IF NOT EXISTS "netWeightSnapshot" DOUBLE PRECISION;
