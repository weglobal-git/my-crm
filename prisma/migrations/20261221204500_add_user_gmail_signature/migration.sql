-- Hybrid Team Inbox: store per-user Rich HTML Signature directly on User so
-- @carebeau-enjoy.com team members can configure their personal signature even
-- when sending through the shared Team Inbox (export@carebeau-enjoy.com).
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "gmailSignatureJson" JSONB;
