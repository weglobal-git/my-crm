-- Additive Migration: Export Progress Tracking (Kanban, Activities, Custom Tags, Per-Country Targets, Gmail Reply Tracking)

ALTER TABLE "ExportEntity"
    ADD COLUMN IF NOT EXISTS "trackingStage" TEXT,
    ADD COLUMN IF NOT EXISTS "trackingOrder" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS "trackingOwnerId" TEXT,
    ADD COLUMN IF NOT EXISTS "nextFollowUpAt" TIMESTAMP(3),
    ADD COLUMN IF NOT EXISTS "homeworkChecklistJson" JSONB NOT NULL DEFAULT '{}'::jsonb,
    ADD COLUMN IF NOT EXISTS "trackingNotes" TEXT,
    ADD COLUMN IF NOT EXISTS "lastActivityAt" TIMESTAMP(3),
    ADD COLUMN IF NOT EXISTS "lastActivitySnippet" TEXT,
    ADD COLUMN IF NOT EXISTS "lastEmailSentAt" TIMESTAMP(3),
    ADD COLUMN IF NOT EXISTS "lastReplyAt" TIMESTAMP(3),
    ADD COLUMN IF NOT EXISTS "hasUnreadReply" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS "trackedAt" TIMESTAMP(3);

CREATE INDEX IF NOT EXISTS "ExportEntity_trackingStage_trackingOrder_idx" ON "ExportEntity"("trackingStage", "trackingOrder");
CREATE INDEX IF NOT EXISTS "ExportEntity_trackingStage_countryCode_idx" ON "ExportEntity"("trackingStage", "countryCode");
CREATE INDEX IF NOT EXISTS "ExportEntity_trackingOwnerId_idx" ON "ExportEntity"("trackingOwnerId");
CREATE INDEX IF NOT EXISTS "ExportEntity_hasUnreadReply_idx" ON "ExportEntity"("hasUnreadReply");

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'ExportEntity_trackingOwnerId_fkey'
    ) THEN
        ALTER TABLE "ExportEntity"
            ADD CONSTRAINT "ExportEntity_trackingOwnerId_fkey"
            FOREIGN KEY ("trackingOwnerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
END $$;

CREATE TABLE IF NOT EXISTS "ExportEntityActivity" (
    "id" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "userId" TEXT,
    "activityType" TEXT NOT NULL DEFAULT 'COMMENT',
    "content" TEXT NOT NULL,
    "emailSubject" TEXT,
    "emailFrom" TEXT,
    "emailTo" TEXT,
    "gmailThreadId" TEXT,
    "gmailMessageId" TEXT,
    "attachmentsJson" JSONB,
    "isDeleted" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ExportEntityActivity_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "ExportEntityActivity_entityId_gmailMessageId_key" ON "ExportEntityActivity"("entityId", "gmailMessageId");
CREATE INDEX IF NOT EXISTS "ExportEntityActivity_entityId_createdAt_idx" ON "ExportEntityActivity"("entityId", "createdAt" DESC);
CREATE INDEX IF NOT EXISTS "ExportEntityActivity_gmailThreadId_idx" ON "ExportEntityActivity"("gmailThreadId");
CREATE INDEX IF NOT EXISTS "ExportEntityActivity_activityType_createdAt_idx" ON "ExportEntityActivity"("activityType", "createdAt" DESC);

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'ExportEntityActivity_entityId_fkey'
    ) THEN
        ALTER TABLE "ExportEntityActivity"
            ADD CONSTRAINT "ExportEntityActivity_entityId_fkey"
            FOREIGN KEY ("entityId") REFERENCES "ExportEntity"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'ExportEntityActivity_userId_fkey'
    ) THEN
        ALTER TABLE "ExportEntityActivity"
            ADD CONSTRAINT "ExportEntityActivity_userId_fkey"
            FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
END $$;

CREATE TABLE IF NOT EXISTS "ExportTrackingTag" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "color" TEXT NOT NULL DEFAULT '#10B981',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ExportTrackingTag_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "ExportTrackingTag_name_key" ON "ExportTrackingTag"("name");

CREATE TABLE IF NOT EXISTS "ExportEntityTag" (
    "entityId" TEXT NOT NULL,
    "tagId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ExportEntityTag_pkey" PRIMARY KEY ("entityId", "tagId")
);

CREATE INDEX IF NOT EXISTS "ExportEntityTag_tagId_idx" ON "ExportEntityTag"("tagId");

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'ExportEntityTag_entityId_fkey'
    ) THEN
        ALTER TABLE "ExportEntityTag"
            ADD CONSTRAINT "ExportEntityTag_entityId_fkey"
            FOREIGN KEY ("entityId") REFERENCES "ExportEntity"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'ExportEntityTag_tagId_fkey'
    ) THEN
        ALTER TABLE "ExportEntityTag"
            ADD CONSTRAINT "ExportEntityTag_tagId_fkey"
            FOREIGN KEY ("tagId") REFERENCES "ExportTrackingTag"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;

CREATE TABLE IF NOT EXISTS "ExportCountryTarget" (
    "id" TEXT NOT NULL,
    "countryCode" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "outreachQuota" INTEGER NOT NULL DEFAULT 0,
    "distributorTarget" INTEGER NOT NULL DEFAULT 0,
    "revenueTargetThb" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "notes" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ExportCountryTarget_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "ExportCountryTarget_countryCode_year_key" ON "ExportCountryTarget"("countryCode", "year");
CREATE INDEX IF NOT EXISTS "ExportCountryTarget_year_idx" ON "ExportCountryTarget"("year");
