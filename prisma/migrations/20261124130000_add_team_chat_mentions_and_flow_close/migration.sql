-- Add close/archive columns to DealProgressFlow
ALTER TABLE "DealProgressFlow"
  ADD COLUMN IF NOT EXISTS "closedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "closedById" TEXT,
  ADD COLUMN IF NOT EXISTS "closeReason" TEXT,
  ADD COLUMN IF NOT EXISTS "closedHistoryJson" JSONB NOT NULL DEFAULT '[]'::jsonb;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'DealProgressFlow_closedById_fkey'
  ) THEN
    ALTER TABLE "DealProgressFlow"
      ADD CONSTRAINT "DealProgressFlow_closedById_fkey"
      FOREIGN KEY ("closedById") REFERENCES "User"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

-- Create DealTeamChatMention table
CREATE TABLE IF NOT EXISTS "DealTeamChatMention" (
  "id" TEXT NOT NULL,
  "messageId" TEXT NOT NULL,
  "opportunityId" TEXT NOT NULL,
  "mentionedUserId" TEXT NOT NULL,
  "mentionedById" TEXT NOT NULL,
  "readAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "DealTeamChatMention_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "DealTeamChatMention_messageId_mentionedUserId_key"
  ON "DealTeamChatMention"("messageId", "mentionedUserId");

CREATE INDEX IF NOT EXISTS "DealTeamChatMention_mentionedUserId_readAt_opportunityId_idx"
  ON "DealTeamChatMention"("mentionedUserId", "readAt", "opportunityId");

CREATE INDEX IF NOT EXISTS "DealTeamChatMention_opportunityId_mentionedUserId_idx"
  ON "DealTeamChatMention"("opportunityId", "mentionedUserId");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'DealTeamChatMention_messageId_fkey') THEN
    ALTER TABLE "DealTeamChatMention"
      ADD CONSTRAINT "DealTeamChatMention_messageId_fkey"
      FOREIGN KEY ("messageId") REFERENCES "DealTeamChatMessage"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'DealTeamChatMention_opportunityId_fkey') THEN
    ALTER TABLE "DealTeamChatMention"
      ADD CONSTRAINT "DealTeamChatMention_opportunityId_fkey"
      FOREIGN KEY ("opportunityId") REFERENCES "Opportunity"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'DealTeamChatMention_mentionedUserId_fkey') THEN
    ALTER TABLE "DealTeamChatMention"
      ADD CONSTRAINT "DealTeamChatMention_mentionedUserId_fkey"
      FOREIGN KEY ("mentionedUserId") REFERENCES "User"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'DealTeamChatMention_mentionedById_fkey') THEN
    ALTER TABLE "DealTeamChatMention"
      ADD CONSTRAINT "DealTeamChatMention_mentionedById_fkey"
      FOREIGN KEY ("mentionedById") REFERENCES "User"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
