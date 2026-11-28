-- Additive idempotent column for structured AI Advice / Call Script separated from autonomous AI Action Steps
ALTER TABLE "AgentActionPlan" ADD COLUMN IF NOT EXISTS "humanAdviceJson" JSONB;
