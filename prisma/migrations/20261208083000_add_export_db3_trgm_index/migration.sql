-- Milestone DB-3: Enable pg_trgm extension and add GIN trigram index on ExportCustomsShipment.productDescription
-- Idempotent migration: safe to run repeatedly on Neon PostgreSQL.

CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE INDEX IF NOT EXISTS "ExportCustomsShipment_productDescription_trgm_idx"
  ON "ExportCustomsShipment" USING gin ("productDescription" gin_trgm_ops);
