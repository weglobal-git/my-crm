-- Additive column for SerpApi (serpapi.com) vs SearchAPI.io selector
ALTER TABLE "ExportPlanApiConfig"
  ADD COLUMN IF NOT EXISTS "searchProvider" TEXT NOT NULL DEFAULT 'serpapi';
