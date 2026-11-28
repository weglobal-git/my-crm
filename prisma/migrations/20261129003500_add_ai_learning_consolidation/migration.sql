-- Commercial 4-Layer AI Agent Learning Architecture
-- Additive migration: rule lifecycle status, conflict superseding pointer, and feedback consolidation watermark

DO $$ BEGIN
  CREATE TYPE "AgentLearningRuleStatus" AS ENUM ('ACTIVE', 'PROPOSED', 'SUPERSEDED', 'ARCHIVED');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

ALTER TABLE "AgentLearningRule"
  ADD COLUMN IF NOT EXISTS "status" "AgentLearningRuleStatus" NOT NULL DEFAULT 'ACTIVE',
  ADD COLUMN IF NOT EXISTS "sourceSummary" TEXT,
  ADD COLUMN IF NOT EXISTS "supersedesRuleId" TEXT,
  ADD COLUMN IF NOT EXISTS "reviewedById" TEXT,
  ADD COLUMN IF NOT EXISTS "reviewedAt" TIMESTAMP(3);

ALTER TABLE "AgentActionStep"
  ADD COLUMN IF NOT EXISTS "consolidatedAt" TIMESTAMP(3);

ALTER TABLE "AgentActionPlan"
  ADD COLUMN IF NOT EXISTS "consolidatedAt" TIMESTAMP(3);

CREATE INDEX IF NOT EXISTS "AgentLearningRule_status_scopeKey_category_idx"
  ON "AgentLearningRule"("status", "scopeKey", "category");

CREATE INDEX IF NOT EXISTS "AgentActionStep_consolidatedAt_status_idx"
  ON "AgentActionStep"("consolidatedAt", "status");

CREATE INDEX IF NOT EXISTS "AgentActionPlan_consolidatedAt_status_idx"
  ON "AgentActionPlan"("consolidatedAt", "status");
