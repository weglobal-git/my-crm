-- Additive-only migration for 1-to-1 LINE Messaging API user binding (Production Flow alerts)
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "lineUserId" TEXT;
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "lineDisplayName" TEXT;
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "lineNotifyEnabled" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "lineLinkCode" TEXT;
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "lineLinkCodeExpiresAt" TIMESTAMP(3);

CREATE UNIQUE INDEX IF NOT EXISTS "User_lineUserId_key" ON "User"("lineUserId");
CREATE UNIQUE INDEX IF NOT EXISTS "User_lineLinkCode_key" ON "User"("lineLinkCode");
