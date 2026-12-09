-- AlterTable: Add verified real-world geocode coordinates to ExportEntity
ALTER TABLE "ExportEntity"
    ADD COLUMN IF NOT EXISTS "latitude" DOUBLE PRECISION,
    ADD COLUMN IF NOT EXISTS "longitude" DOUBLE PRECISION,
    ADD COLUMN IF NOT EXISTS "geocodeSource" TEXT,
    ADD COLUMN IF NOT EXISTS "geocodedAt" TIMESTAMP(3);
