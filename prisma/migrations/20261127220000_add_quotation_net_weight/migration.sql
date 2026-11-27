-- Additive migration: persist CTN-NW (Carton Net Weight) totals on Quotation and QuotationItem
ALTER TABLE "Quotation"
  ADD COLUMN IF NOT EXISTS "totalNetWeight" DOUBLE PRECISION NOT NULL DEFAULT 0;

ALTER TABLE "QuotationItem"
  ADD COLUMN IF NOT EXISTS "totalNetWeight" DOUBLE PRECISION;
