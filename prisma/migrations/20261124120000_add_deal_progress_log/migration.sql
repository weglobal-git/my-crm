-- CreateTable
CREATE TABLE IF NOT EXISTS "DealProgressLog" (
    "id" TEXT NOT NULL,
    "flowId" TEXT NOT NULL,
    "userId" TEXT,
    "actorDeptGroup" TEXT,
    "actionType" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DealProgressLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "DealProgressLog_flowId_createdAt_idx" ON "DealProgressLog"("flowId", "createdAt");

-- AddForeignKey
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'DealProgressLog_flowId_fkey'
    ) THEN
        ALTER TABLE "DealProgressLog"
            ADD CONSTRAINT "DealProgressLog_flowId_fkey"
            FOREIGN KEY ("flowId") REFERENCES "DealProgressFlow"("id")
            ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;

-- AddForeignKey
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'DealProgressLog_userId_fkey'
    ) THEN
        ALTER TABLE "DealProgressLog"
            ADD CONSTRAINT "DealProgressLog_userId_fkey"
            FOREIGN KEY ("userId") REFERENCES "User"("id")
            ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
END $$;
