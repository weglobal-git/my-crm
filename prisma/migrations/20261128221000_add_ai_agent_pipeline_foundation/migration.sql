-- Additive & Idempotent Migration: Pipeline AI Agent Foundation (Slice 1)

-- 1. Enums (idempotent DO guards)
DO $$ BEGIN CREATE TYPE "ChannelPlatform" AS ENUM ('LINE_GROUP', 'LINE_1TO1_STAFF', 'WHATSAPP_COEX'); EXCEPTION WHEN duplicate_object THEN null; END $$;
DO $$ BEGIN CREATE TYPE "ChannelThreadStatus" AS ENUM ('ACTIVE', 'IGNORED', 'ARCHIVED'); EXCEPTION WHEN duplicate_object THEN null; END $$;
DO $$ BEGIN CREATE TYPE "ExternalMessageDirection" AS ENUM ('INBOUND', 'OUTBOUND_ECHO', 'OUTBOUND_CRM'); EXCEPTION WHEN duplicate_object THEN null; END $$;
DO $$ BEGIN CREATE TYPE "ExternalMessageSenderType" AS ENUM ('CUSTOMER', 'STAFF', 'SYSTEM'); EXCEPTION WHEN duplicate_object THEN null; END $$;
DO $$ BEGIN CREATE TYPE "ExternalMessageType" AS ENUM ('TEXT', 'IMAGE', 'FILE', 'AUDIO', 'OTHER'); EXCEPTION WHEN duplicate_object THEN null; END $$;
DO $$ BEGIN CREATE TYPE "ExternalMessageBatchStatus" AS ENUM ('PENDING', 'BATCHED', 'PROCESSED', 'SKIPPED'); EXCEPTION WHEN duplicate_object THEN null; END $$;
DO $$ BEGIN CREATE TYPE "AgentActionPlanStatus" AS ENUM ('PENDING', 'EXECUTING', 'APPROVED', 'PARTIALLY_APPROVED', 'CANCELLED', 'SUPERSEDED'); EXCEPTION WHEN duplicate_object THEN null; END $$;
DO $$ BEGIN CREATE TYPE "AgentActionStepType" AS ENUM ('LOG_ACTIVITY', 'SET_DUE_DATE', 'CREATE_TODO', 'MOVE_STAGE', 'DRAFT_QUOTATION', 'CREATE_DEAL', 'SEND_EXTERNAL_REPLY'); EXCEPTION WHEN duplicate_object THEN null; END $$;
DO $$ BEGIN CREATE TYPE "AgentActionStepStatus" AS ENUM ('PENDING', 'APPROVED', 'EDITED_APPROVED', 'SKIPPED', 'REJECTED', 'FAILED'); EXCEPTION WHEN duplicate_object THEN null; END $$;
DO $$ BEGIN CREATE TYPE "AgentLearningRuleCategory" AS ENUM ('ACTIVITY_SUMMARY', 'DUE_DATE_RULE', 'TODO_RULE', 'STAGE_RULE', 'QUOTATION_RULE', 'REPLY_STYLE', 'ROUTING_RULE', 'RISK_RULE'); EXCEPTION WHEN duplicate_object THEN null; END $$;

-- 2. Additive columns on existing tables
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "isAiSystemUser" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "Opportunity" ADD COLUMN IF NOT EXISTS "aiEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Opportunity" ADD COLUMN IF NOT EXISTS "aiInboxDepartmentId" TEXT;
ALTER TABLE "Opportunity" ADD COLUMN IF NOT EXISTS "hasPendingAiPlan" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Opportunity" ADD COLUMN IF NOT EXISTS "aiRiskLevel" TEXT;

CREATE INDEX IF NOT EXISTS "Opportunity_aiEnabled_status_idx" ON "Opportunity"("aiEnabled", "status");
CREATE INDEX IF NOT EXISTS "Opportunity_hasPendingAiPlan_status_idx" ON "Opportunity"("hasPendingAiPlan", "status");
CREATE INDEX IF NOT EXISTS "Opportunity_aiInboxDepartmentId_idx" ON "Opportunity"("aiInboxDepartmentId");

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Opportunity_aiInboxDepartmentId_fkey') THEN
        ALTER TABLE "Opportunity" ADD CONSTRAINT "Opportunity_aiInboxDepartmentId_fkey" FOREIGN KEY ("aiInboxDepartmentId") REFERENCES "Department"("id") ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
END $$;

-- 3. ChannelThread
CREATE TABLE IF NOT EXISTS "ChannelThread" (
    "id" TEXT NOT NULL,
    "platform" "ChannelPlatform" NOT NULL,
    "externalThreadId" TEXT NOT NULL,
    "displayName" TEXT,
    "phoneE164" TEXT,
    "companyId" TEXT,
    "pinnedOpportunityId" TEXT,
    "status" "ChannelThreadStatus" NOT NULL DEFAULT 'ACTIVE',
    "lastMessageAt" TIMESTAMP(3),
    "lastCustomerMessageAt" TIMESTAMP(3),
    "lastStaffMessageAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChannelThread_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "ChannelThread_platform_externalThreadId_key" ON "ChannelThread"("platform", "externalThreadId");
CREATE INDEX IF NOT EXISTS "ChannelThread_phoneE164_idx" ON "ChannelThread"("phoneE164");
CREATE INDEX IF NOT EXISTS "ChannelThread_companyId_idx" ON "ChannelThread"("companyId");
CREATE INDEX IF NOT EXISTS "ChannelThread_pinnedOpportunityId_idx" ON "ChannelThread"("pinnedOpportunityId");
CREATE INDEX IF NOT EXISTS "ChannelThread_status_lastMessageAt_idx" ON "ChannelThread"("status", "lastMessageAt" DESC);

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ChannelThread_companyId_fkey') THEN
        ALTER TABLE "ChannelThread" ADD CONSTRAINT "ChannelThread_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ChannelThread_pinnedOpportunityId_fkey') THEN
        ALTER TABLE "ChannelThread" ADD CONSTRAINT "ChannelThread_pinnedOpportunityId_fkey" FOREIGN KEY ("pinnedOpportunityId") REFERENCES "Opportunity"("id") ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
END $$;

-- 4. ExternalMessage
CREATE TABLE IF NOT EXISTS "ExternalMessage" (
    "id" TEXT NOT NULL,
    "threadId" TEXT NOT NULL,
    "externalMessageId" TEXT NOT NULL,
    "direction" "ExternalMessageDirection" NOT NULL,
    "senderType" "ExternalMessageSenderType" NOT NULL,
    "senderExternalId" TEXT,
    "senderDisplayName" TEXT,
    "senderUserId" TEXT,
    "messageType" "ExternalMessageType" NOT NULL DEFAULT 'TEXT',
    "textContent" TEXT,
    "mediaUrl" TEXT,
    "mediaMimeType" TEXT,
    "transcriptOrOcr" TEXT,
    "opportunityId" TEXT,
    "batchStatus" "ExternalMessageBatchStatus" NOT NULL DEFAULT 'PENDING',
    "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExternalMessage_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "ExternalMessage_threadId_externalMessageId_key" ON "ExternalMessage"("threadId", "externalMessageId");
CREATE INDEX IF NOT EXISTS "ExternalMessage_threadId_batchStatus_occurredAt_idx" ON "ExternalMessage"("threadId", "batchStatus", "occurredAt");
CREATE INDEX IF NOT EXISTS "ExternalMessage_opportunityId_occurredAt_idx" ON "ExternalMessage"("opportunityId", "occurredAt" DESC);
CREATE INDEX IF NOT EXISTS "ExternalMessage_batchStatus_occurredAt_idx" ON "ExternalMessage"("batchStatus", "occurredAt");

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ExternalMessage_threadId_fkey') THEN
        ALTER TABLE "ExternalMessage" ADD CONSTRAINT "ExternalMessage_threadId_fkey" FOREIGN KEY ("threadId") REFERENCES "ChannelThread"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ExternalMessage_senderUserId_fkey') THEN
        ALTER TABLE "ExternalMessage" ADD CONSTRAINT "ExternalMessage_senderUserId_fkey" FOREIGN KEY ("senderUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ExternalMessage_opportunityId_fkey') THEN
        ALTER TABLE "ExternalMessage" ADD CONSTRAINT "ExternalMessage_opportunityId_fkey" FOREIGN KEY ("opportunityId") REFERENCES "Opportunity"("id") ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
END $$;

-- 5. DealIntelligenceState
CREATE TABLE IF NOT EXISTS "DealIntelligenceState" (
    "id" TEXT NOT NULL,
    "opportunityId" TEXT NOT NULL,
    "summaryText" TEXT,
    "commercialSnapshotJson" JSONB NOT NULL DEFAULT '{}',
    "openCommitmentsJson" JSONB NOT NULL DEFAULT '[]',
    "riskFlagsJson" JSONB NOT NULL DEFAULT '[]',
    "lastAnalyzedMessageId" TEXT,
    "lastCustomerMsgAt" TIMESTAMP(3),
    "lastStaffReplyAt" TIMESTAMP(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DealIntelligenceState_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "DealIntelligenceState_opportunityId_key" ON "DealIntelligenceState"("opportunityId");
CREATE INDEX IF NOT EXISTS "DealIntelligenceState_lastCustomerMsgAt_idx" ON "DealIntelligenceState"("lastCustomerMsgAt");

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'DealIntelligenceState_opportunityId_fkey') THEN
        ALTER TABLE "DealIntelligenceState" ADD CONSTRAINT "DealIntelligenceState_opportunityId_fkey" FOREIGN KEY ("opportunityId") REFERENCES "Opportunity"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;

-- 6. AgentActionPlan
CREATE TABLE IF NOT EXISTS "AgentActionPlan" (
    "id" TEXT NOT NULL,
    "opportunityId" TEXT NOT NULL,
    "threadId" TEXT,
    "triggerSource" TEXT NOT NULL DEFAULT 'MANUAL_TEST',
    "sourceMessageIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "sourcePreviewJson" JSONB NOT NULL DEFAULT '[]',
    "summaryHeadline" TEXT NOT NULL,
    "status" "AgentActionPlanStatus" NOT NULL DEFAULT 'PENDING',
    "confidence" DOUBLE PRECISION,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "cancelReasonTag" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AgentActionPlan_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "AgentActionPlan_opportunityId_status_createdAt_idx" ON "AgentActionPlan"("opportunityId", "status", "createdAt" DESC);
CREATE INDEX IF NOT EXISTS "AgentActionPlan_status_createdAt_idx" ON "AgentActionPlan"("status", "createdAt" DESC);

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'AgentActionPlan_opportunityId_fkey') THEN
        ALTER TABLE "AgentActionPlan" ADD CONSTRAINT "AgentActionPlan_opportunityId_fkey" FOREIGN KEY ("opportunityId") REFERENCES "Opportunity"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'AgentActionPlan_threadId_fkey') THEN
        ALTER TABLE "AgentActionPlan" ADD CONSTRAINT "AgentActionPlan_threadId_fkey" FOREIGN KEY ("threadId") REFERENCES "ChannelThread"("id") ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'AgentActionPlan_decidedById_fkey') THEN
        ALTER TABLE "AgentActionPlan" ADD CONSTRAINT "AgentActionPlan_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
END $$;

-- 7. AgentActionStep
CREATE TABLE IF NOT EXISTS "AgentActionStep" (
    "id" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "stepOrder" INTEGER NOT NULL,
    "actionType" "AgentActionStepType" NOT NULL,
    "requiresHumanConfirm" BOOLEAN NOT NULL DEFAULT true,
    "title" TEXT NOT NULL,
    "proposedPayloadJson" JSONB NOT NULL DEFAULT '{}',
    "finalPayloadJson" JSONB,
    "status" "AgentActionStepStatus" NOT NULL DEFAULT 'PENDING',
    "feedbackScore" INTEGER,
    "appliedRuleIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "executedResultJson" JSONB,
    "errorMessage" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AgentActionStep_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "AgentActionStep_planId_stepOrder_key" ON "AgentActionStep"("planId", "stepOrder");
CREATE INDEX IF NOT EXISTS "AgentActionStep_planId_idx" ON "AgentActionStep"("planId");
CREATE INDEX IF NOT EXISTS "AgentActionStep_actionType_status_idx" ON "AgentActionStep"("actionType", "status");

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'AgentActionStep_planId_fkey') THEN
        ALTER TABLE "AgentActionStep" ADD CONSTRAINT "AgentActionStep_planId_fkey" FOREIGN KEY ("planId") REFERENCES "AgentActionPlan"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;

-- 8. AgentLearningRule
CREATE TABLE IF NOT EXISTS "AgentLearningRule" (
    "id" TEXT NOT NULL,
    "scopeKey" TEXT NOT NULL DEFAULT 'GLOBAL',
    "companyId" TEXT,
    "departmentId" TEXT,
    "category" "AgentLearningRuleCategory" NOT NULL,
    "normalizedPattern" TEXT NOT NULL,
    "instructionText" TEXT NOT NULL,
    "preferredPayloadJson" JSONB,
    "rawExamples" JSONB NOT NULL DEFAULT '[]',
    "approveCount" INTEGER NOT NULL DEFAULT 0,
    "editCount" INTEGER NOT NULL DEFAULT 0,
    "rejectCount" INTEGER NOT NULL DEFAULT 0,
    "isPinned" BOOLEAN NOT NULL DEFAULT false,
    "autoExecuteEnabled" BOOLEAN NOT NULL DEFAULT false,
    "createdById" TEXT,
    "lastUsedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AgentLearningRule_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "AgentLearningRule_scopeKey_category_normalizedPattern_key" ON "AgentLearningRule"("scopeKey", "category", "normalizedPattern");
CREATE INDEX IF NOT EXISTS "AgentLearningRule_scopeKey_category_idx" ON "AgentLearningRule"("scopeKey", "category");
CREATE INDEX IF NOT EXISTS "AgentLearningRule_companyId_idx" ON "AgentLearningRule"("companyId");
CREATE INDEX IF NOT EXISTS "AgentLearningRule_departmentId_idx" ON "AgentLearningRule"("departmentId");
CREATE INDEX IF NOT EXISTS "AgentLearningRule_lastUsedAt_idx" ON "AgentLearningRule"("lastUsedAt" DESC);

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'AgentLearningRule_companyId_fkey') THEN
        ALTER TABLE "AgentLearningRule" ADD CONSTRAINT "AgentLearningRule_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'AgentLearningRule_departmentId_fkey') THEN
        ALTER TABLE "AgentLearningRule" ADD CONSTRAINT "AgentLearningRule_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "Department"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'AgentLearningRule_createdById_fkey') THEN
        ALTER TABLE "AgentLearningRule" ADD CONSTRAINT "AgentLearningRule_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
END $$;
