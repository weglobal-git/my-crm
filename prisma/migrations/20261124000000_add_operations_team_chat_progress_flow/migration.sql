-- Additive migration: Room-scoped Attachments, Deal Team Chat, Production Progress Flow Engine & Opportunity denormalized summary columns

DO $$ BEGIN
  CREATE TYPE "AttachmentScope" AS ENUM ('ACTIVITY', 'TEAM_CHAT');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "ProgressStepStatus" AS ENUM ('LOCKED', 'ACTIVE', 'PENDING', 'COMPLETED', 'SKIPPED');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'TEAM_CHAT_MESSAGE';
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'PROGRESS_HANDOFF';
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'PROGRESS_DATE_CONFIRMED';

ALTER TABLE "Attachment"
  ADD COLUMN IF NOT EXISTS "scope" "AttachmentScope" NOT NULL DEFAULT 'ACTIVITY';

CREATE INDEX IF NOT EXISTS "Attachment_opportunityId_scope_createdAt_idx"
  ON "Attachment"("opportunityId", "scope", "createdAt" DESC);

ALTER TABLE "Opportunity"
  ADD COLUMN IF NOT EXISTS "progressBoardBucket" TEXT,
  ADD COLUMN IF NOT EXISTS "progressCurrentStepTitle" TEXT,
  ADD COLUMN IF NOT EXISTS "progressCompletedSteps" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "progressTotalSteps" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "progressSlaDueAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "factoryConfirmedReadyDate" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "factoryReadyDateAcknowledgedAt" TIMESTAMP(3);

CREATE INDEX IF NOT EXISTS "Opportunity_progressBoardBucket_idx"
  ON "Opportunity"("progressBoardBucket");

CREATE TABLE IF NOT EXISTS "DealTeamChatMessage" (
  "id" TEXT NOT NULL,
  "content" TEXT NOT NULL,
  "opportunityId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "parentId" TEXT,
  "isEdited" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "DealTeamChatMessage_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "DealTeamChatMessage_opportunityId_fkey" FOREIGN KEY ("opportunityId") REFERENCES "Opportunity"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "DealTeamChatMessage_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "DealTeamChatMessage_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "DealTeamChatMessage"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "DealTeamChatMessage_opportunityId_parentId_createdAt_idx"
  ON "DealTeamChatMessage"("opportunityId", "parentId", "createdAt" DESC);
CREATE INDEX IF NOT EXISTS "DealTeamChatMessage_parentId_idx"
  ON "DealTeamChatMessage"("parentId");

CREATE TABLE IF NOT EXISTS "ProgressFlowTemplate" (
  "id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "description" TEXT,
  "isDefault" BOOLEAN NOT NULL DEFAULT false,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "version" INTEGER NOT NULL DEFAULT 1,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ProgressFlowTemplate_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "ProgressFlowTemplate_name_key"
  ON "ProgressFlowTemplate"("name");

CREATE TABLE IF NOT EXISTS "ProgressFlowTemplateGroup" (
  "id" TEXT NOT NULL,
  "templateId" TEXT NOT NULL,
  "order" INTEGER NOT NULL,
  "code" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "description" TEXT,
  "ownerDepartmentId" TEXT,
  "boardBucket" TEXT NOT NULL DEFAULT 'WAITING_PLAN',
  "isOptional" BOOLEAN NOT NULL DEFAULT false,
  "allowRepeat" BOOLEAN NOT NULL DEFAULT false,
  "slaWorkingDays" INTEGER,
  "configJson" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ProgressFlowTemplateGroup_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ProgressFlowTemplateGroup_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "ProgressFlowTemplate"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ProgressFlowTemplateGroup_ownerDepartmentId_fkey" FOREIGN KEY ("ownerDepartmentId") REFERENCES "Department"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "ProgressFlowTemplateGroup_templateId_order_key"
  ON "ProgressFlowTemplateGroup"("templateId", "order");
CREATE INDEX IF NOT EXISTS "ProgressFlowTemplateGroup_templateId_idx"
  ON "ProgressFlowTemplateGroup"("templateId");
CREATE INDEX IF NOT EXISTS "ProgressFlowTemplateGroup_ownerDepartmentId_idx"
  ON "ProgressFlowTemplateGroup"("ownerDepartmentId");

CREATE TABLE IF NOT EXISTS "DealProgressFlow" (
  "id" TEXT NOT NULL,
  "opportunityId" TEXT NOT NULL,
  "templateId" TEXT,
  "templateName" TEXT NOT NULL,
  "templateVersion" INTEGER NOT NULL DEFAULT 1,
  "startedById" TEXT,
  "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "status" TEXT NOT NULL DEFAULT 'ACTIVE',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "DealProgressFlow_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "DealProgressFlow_opportunityId_fkey" FOREIGN KEY ("opportunityId") REFERENCES "Opportunity"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "DealProgressFlow_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "ProgressFlowTemplate"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "DealProgressFlow_startedById_fkey" FOREIGN KEY ("startedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "DealProgressFlow_opportunityId_key"
  ON "DealProgressFlow"("opportunityId");
CREATE INDEX IF NOT EXISTS "DealProgressFlow_status_idx"
  ON "DealProgressFlow"("status");

CREATE TABLE IF NOT EXISTS "DealProgressStep" (
  "id" TEXT NOT NULL,
  "flowId" TEXT NOT NULL,
  "order" INTEGER NOT NULL,
  "code" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "description" TEXT,
  "ownerDepartmentId" TEXT,
  "boardBucket" TEXT NOT NULL DEFAULT 'WAITING_PLAN',
  "isOptional" BOOLEAN NOT NULL DEFAULT false,
  "allowRepeat" BOOLEAN NOT NULL DEFAULT false,
  "slaWorkingDays" INTEGER,
  "slaStartedAt" TIMESTAMP(3),
  "slaDueAt" TIMESTAMP(3),
  "status" "ProgressStepStatus" NOT NULL DEFAULT 'LOCKED',
  "configSnapshotJson" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "dataJson" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "completedById" TEXT,
  "completedAt" TIMESTAMP(3),
  "updatedById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "DealProgressStep_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "DealProgressStep_flowId_fkey" FOREIGN KEY ("flowId") REFERENCES "DealProgressFlow"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "DealProgressStep_ownerDepartmentId_fkey" FOREIGN KEY ("ownerDepartmentId") REFERENCES "Department"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "DealProgressStep_completedById_fkey" FOREIGN KEY ("completedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "DealProgressStep_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "DealProgressStep_flowId_order_key"
  ON "DealProgressStep"("flowId", "order");
CREATE INDEX IF NOT EXISTS "DealProgressStep_flowId_idx"
  ON "DealProgressStep"("flowId");
CREATE INDEX IF NOT EXISTS "DealProgressStep_ownerDepartmentId_status_idx"
  ON "DealProgressStep"("ownerDepartmentId", "status");
