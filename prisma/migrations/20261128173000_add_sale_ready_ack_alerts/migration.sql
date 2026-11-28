-- CreateTable
CREATE TABLE IF NOT EXISTS "SaleReadyAckAlert" (
    "id" TEXT NOT NULL,
    "opportunityId" TEXT NOT NULL,
    "flowId" TEXT,
    "stepId" TEXT,
    "ownerId" TEXT NOT NULL,
    "triggerAction" TEXT NOT NULL,
    "confirmedReadyDate" TIMESTAMP(3) NOT NULL,
    "freeStorageUntilDate" TIMESTAMP(3) NOT NULL,
    "dealTopic" TEXT NOT NULL,
    "codeName" TEXT,
    "companyName" TEXT,
    "actorName" TEXT,
    "slaStartedAt" TIMESTAMP(3) NOT NULL,
    "slaDeadlineAt" TIMESTAMP(3) NOT NULL,
    "scheduledAutoAckAt" TIMESTAMP(3) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "acknowledgedAt" TIMESTAMP(3),
    "copiedMessageAt" TIMESTAMP(3),
    "activityLoggedAt" TIMESTAMP(3),
    "dismissedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SaleReadyAckAlert_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "SaleReadyAckAlert_ownerId_dismissedAt_createdAt_idx" ON "SaleReadyAckAlert"("ownerId", "dismissedAt", "createdAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "SaleReadyAckAlert_status_scheduledAutoAckAt_idx" ON "SaleReadyAckAlert"("status", "scheduledAutoAckAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "SaleReadyAckAlert_opportunityId_status_idx" ON "SaleReadyAckAlert"("opportunityId", "status");

-- AddForeignKey
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'SaleReadyAckAlert_opportunityId_fkey'
    ) THEN
        ALTER TABLE "SaleReadyAckAlert" ADD CONSTRAINT "SaleReadyAckAlert_opportunityId_fkey" FOREIGN KEY ("opportunityId") REFERENCES "Opportunity"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;

-- AddForeignKey
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'SaleReadyAckAlert_ownerId_fkey'
    ) THEN
        ALTER TABLE "SaleReadyAckAlert" ADD CONSTRAINT "SaleReadyAckAlert_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;
