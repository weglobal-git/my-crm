-- Model C: Per-User Company Gmail (@carebeau-enjoy.com) & Personal Rich HTML Signature
CREATE TABLE IF NOT EXISTS "UserGmailAccount" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "emailAddress" TEXT NOT NULL,
    "encryptedRefreshToken" TEXT NOT NULL,
    "signatureJson" JSONB,
    "connectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSyncedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UserGmailAccount_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "UserGmailAccount_userId_key" ON "UserGmailAccount"("userId");
CREATE UNIQUE INDEX IF NOT EXISTS "UserGmailAccount_emailAddress_key" ON "UserGmailAccount"("emailAddress");
CREATE INDEX IF NOT EXISTS "UserGmailAccount_emailAddress_idx" ON "UserGmailAccount"("emailAddress");

DO $$
BEGIN
    ALTER TABLE "UserGmailAccount"
        ADD CONSTRAINT "UserGmailAccount_userId_fkey"
        FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
    WHEN duplicate_object THEN NULL;
END $$;
