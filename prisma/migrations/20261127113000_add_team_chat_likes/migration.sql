-- Additive migration: add DealTeamChatLike table for LINE-style message likes (zero data loss)
CREATE TABLE IF NOT EXISTS "DealTeamChatLike" (
    "id" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DealTeamChatLike_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "DealTeamChatLike_messageId_userId_key" ON "DealTeamChatLike"("messageId", "userId");
CREATE INDEX IF NOT EXISTS "DealTeamChatLike_messageId_idx" ON "DealTeamChatLike"("messageId");
CREATE INDEX IF NOT EXISTS "DealTeamChatLike_userId_idx" ON "DealTeamChatLike"("userId");
CREATE INDEX IF NOT EXISTS "DealTeamChatMessage_opportunityId_createdAt_idx" ON "DealTeamChatMessage"("opportunityId", "createdAt" DESC);

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'DealTeamChatLike_messageId_fkey'
    ) THEN
        ALTER TABLE "DealTeamChatLike"
            ADD CONSTRAINT "DealTeamChatLike_messageId_fkey"
            FOREIGN KEY ("messageId") REFERENCES "DealTeamChatMessage"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'DealTeamChatLike_userId_fkey'
    ) THEN
        ALTER TABLE "DealTeamChatLike"
            ADD CONSTRAINT "DealTeamChatLike_userId_fkey"
            FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;
