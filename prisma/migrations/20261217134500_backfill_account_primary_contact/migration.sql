-- Data Migration: Ensure every Account (Company) has at least 1 active Contact (People)
-- 1. Reactivate the latest contact for accounts that only have inactive contact(s)
WITH inactive_only_accounts AS (
    SELECT c."id" AS company_id
    FROM "Company" c
    WHERE EXISTS (SELECT 1 FROM "Contact" ct WHERE ct."companyId" = c."id")
      AND NOT EXISTS (SELECT 1 FROM "Contact" ct WHERE ct."companyId" = c."id" AND ct."isActive" = true)
),
latest_contact_per_account AS (
    SELECT DISTINCT ON (ct."companyId") ct."id" AS contact_id
    FROM "Contact" ct
    INNER JOIN inactive_only_accounts ia ON ia.company_id = ct."companyId"
    ORDER BY ct."companyId", ct."updatedAt" DESC, ct."createdAt" DESC
)
UPDATE "Contact"
SET "isActive" = true, "updatedAt" = CURRENT_TIMESTAMP
WHERE "id" IN (SELECT contact_id FROM latest_contact_per_account);

-- 2. Create 1 default active Contact using the Account Display Name (fallback Legal Name)
--    for any Account that currently has 0 contacts (idempotent)
INSERT INTO "Contact" (
    "id",
    "name",
    "email",
    "phone",
    "emails",
    "phones",
    "isEmailVerified",
    "isPhoneVerified",
    "isActive",
    "type",
    "status",
    "companyId",
    "createdAt",
    "updatedAt"
)
SELECT
    'ct_primary_' || md5(c."id"),
    COALESCE(NULLIF(btrim(c."displayName"), ''), btrim(c."name")),
    COALESCE(NULLIF(btrim(c."email"), ''), c."emails"[1]),
    COALESCE(NULLIF(btrim(c."phone"), ''), c."phones"[1]),
    COALESCE(c."emails", ARRAY[]::TEXT[]),
    COALESCE(c."phones", ARRAY[]::TEXT[]),
    false,
    false,
    true,
    c."type",
    c."status",
    c."id",
    CURRENT_TIMESTAMP,
    CURRENT_TIMESTAMP
FROM "Company" c
WHERE NOT EXISTS (
    SELECT 1 FROM "Contact" ct WHERE ct."companyId" = c."id"
)
ON CONFLICT ("id") DO NOTHING;
