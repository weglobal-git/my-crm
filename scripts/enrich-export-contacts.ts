/**
 * CLI: 4-Stage Export Contact & Decision-Maker Enrichment Waterfall (Milestone DB-3).
 *
 * Usage:
 *   npm run export-job:enrich-contacts -- [--limit 10] [--country MY] [--entity-id <id>] [--free-only]
 *
 * Resolves optional `HUNTER_API_KEY` and `APOLLO_API_KEY` matching `src/lib/plan/config.ts`
 * precedence: UI-saved AES-256-GCM encrypted keys in `SystemConfig(id="export_plan_contact_api_keys")`
 * first, then falling back to `HUNTER_API_KEY`/`APOLLO_API_KEY` environment variables
 * (using `AI_SECRET_KEY_RING` or `EXPORT_CONFIG_ENCRYPTION_KEY`/`NEXTAUTH_SECRET`/`AUTH_SECRET` —
 * NEVER `DATABASE_URL`!). Pass `--free-only` to force Stage A website scrape only.
 * All Hunter & Apollo calls are strictly wrapped in `withApiFetchCache` (90d / 180d TTL) + `ExportApiUsageLog`.
 */

import { createDecipheriv, createHash } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { getSystemEncryption } from "../src/lib/encryption";
import {
  enrichEntityContactsWaterfall,
  runContactEnrichmentBatch,
} from "../src/lib/plan/core/contact-enrichment";

const CONTACT_KEYS_CONFIG_ID = "export_plan_contact_api_keys";
const FALLBACK_ENC_PREFIX = "env1";

function getCliFallbackEncryptionKey(): Buffer | null {
  const seed =
    process.env.EXPORT_CONFIG_ENCRYPTION_KEY?.trim() ||
    process.env.NEXTAUTH_SECRET?.trim() ||
    process.env.AUTH_SECRET?.trim() ||
    null;
  if (!seed) return null;
  return createHash("sha256").update(`export-plan-secret:${seed}`).digest();
}

export function decryptCliStoredSecret(payload?: string | null): string | null {
  if (!payload || typeof payload !== "string") return null;
  const trimmed = payload.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith(`${FALLBACK_ENC_PREFIX}:`)) {
    const parts = trimmed.split(":");
    if (parts.length !== 4) return null;
    const key = getCliFallbackEncryptionKey();
    if (!key) return null;
    try {
      const iv = Buffer.from(parts[1], "base64");
      const authTag = Buffer.from(parts[2], "base64");
      const decipher = createDecipheriv("aes-256-gcm", key, iv);
      decipher.setAuthTag(authTag);
      let decrypted = decipher.update(parts[3], "base64", "utf8");
      decrypted += decipher.final("utf8");
      return decrypted.trim() || null;
    } catch {
      return null;
    }
  }

  try {
    return getSystemEncryption().decrypt(trimmed).trim() || null;
  } catch {
    return null;
  }
}

export async function resolveCliContactApiKeys(
  prisma: PrismaClient,
  opts?: { freeWebsiteOnly?: boolean }
): Promise<{
  hunterApiKey: string | null;
  apolloApiKey: string | null;
}> {
  if (opts?.freeWebsiteOnly) {
    return { hunterApiKey: null, apolloApiKey: null };
  }

  let dbHunterApiKey: string | null = null;
  let dbApolloApiKey: string | null = null;

  try {
    const row = await prisma.systemConfig.findUnique({
      where: { id: CONTACT_KEYS_CONFIG_ID },
      select: { googleRefreshToken: true },
    });
    if (row?.googleRefreshToken) {
      const parsed = JSON.parse(row.googleRefreshToken) as Record<string, unknown>;
      if (typeof parsed.hunterApiKeyEnc === "string") {
        dbHunterApiKey = decryptCliStoredSecret(parsed.hunterApiKeyEnc);
      }
      if (typeof parsed.apolloApiKeyEnc === "string") {
        dbApolloApiKey = decryptCliStoredSecret(parsed.apolloApiKeyEnc);
      }
    }
  } catch {
    // Non-fatal: fall back to environment variables (or free website scrape)
  }

  // Match `src/lib/plan/config.ts` precedence: UI-saved DB override wins over .env fallback
  const hunterApiKey = dbHunterApiKey || process.env.HUNTER_API_KEY?.trim() || null;
  const apolloApiKey = dbApolloApiKey || process.env.APOLLO_API_KEY?.trim() || null;

  return { hunterApiKey, apolloApiKey };
}

function parseCliFlags(argv: string[]): Record<string, string> {
  const flags: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (!token.startsWith("--")) continue;
    const eqIdx = token.indexOf("=");
    if (eqIdx !== -1) {
      flags[token.slice(2, eqIdx)] = token.slice(eqIdx + 1);
    } else {
      const next = argv[i + 1];
      if (next && !next.startsWith("--")) {
        flags[token.slice(2)] = next;
        i += 1;
      } else {
        flags[token.slice(2)] = "true";
      }
    }
  }
  return flags;
}

async function main(): Promise<void> {
  const flags = parseCliFlags(process.argv.slice(2));
  const freeWebsiteOnly = flags["free-only"] === "true" || flags.freeOnly === "true";
  const entityId = flags["entity-id"] || flags.entityId || null;
  const countryCode = flags.country || null;
  const limitRaw = flags.limit ? Number.parseInt(flags.limit, 10) : 10;
  const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? limitRaw : 10;

  const prisma = new PrismaClient();
  try {
    const { hunterApiKey, apolloApiKey } = await resolveCliContactApiKeys(prisma, {
      freeWebsiteOnly,
    });

    if (entityId) {
      const result = await enrichEntityContactsWaterfall(prisma, entityId, {
        hunterApiKey,
        apolloApiKey,
        freeWebsiteOnly,
      });
      console.log(JSON.stringify(result, null, 2));
      return;
    }

    const batch = await runContactEnrichmentBatch(prisma, {
      limit,
      countryCode,
      hunterApiKey,
      apolloApiKey,
      freeWebsiteOnly,
    });
    console.log(JSON.stringify(batch, null, 2));
  } finally {
    await prisma.$disconnect();
  }
}

const isDirectExecution =
  typeof process !== "undefined" &&
  process.argv[1] &&
  process.argv[1].endsWith("enrich-export-contacts.ts");

if (isDirectExecution) {
  main().catch((err) => {
    console.error(
      JSON.stringify({
        error: err instanceof Error ? err.message : String(err),
      })
    );
    process.exit(1);
  });
}
