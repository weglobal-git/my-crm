/**
 * Per-Country AI Research Target Scope Configuration (Schema v2.1).
 *
 * Persists the explicit allowlist of ISO-2 destination countries that automated
 * Local Antigravity AI Cron Jobs are permitted to research.
 *
 * Fail-Closed Rule:
 * - When `countries` is empty (`[]`), unattended AI research cron jobs MUST claim 0 items
 *   and perform ZERO discovery/audit/contact research until the user selects at least
 *   one target country on `/plan`.
 *
 * Pure PrismaClient module — zero `server-only` imports so Next.js routes, standalone
 * CLI cron scripts (`scripts/export-agent-job.ts`), and unit tests share one source of truth.
 */

import type { PrismaClient } from "@prisma/client";

export const AI_TARGET_COUNTRIES_CONFIG_ID = "export_plan_ai_target_countries";

interface StoredAiTargetCountriesPayload {
  countries?: unknown;
  updatedAt?: string;
  updatedById?: string | null;
}

export interface AiTargetCountriesState {
  countries: string[];
  updatedAt: string | null;
}

const EXCLUDED_TARGET_CODES = new Set(["TH", "ZZ"]);

/**
 * Normalizes and validates an arbitrary list of country codes into unique uppercase ISO-2 codes,
 * excluding domestic Thailand (`TH`) and synthetic test country (`ZZ`).
 */
export function normalizeAiTargetCountryList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const code = item.trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(code)) continue;
    if (EXCLUDED_TARGET_CODES.has(code)) continue;
    if (seen.has(code)) continue;
    seen.add(code);
    out.push(code);
  }
  return out;
}

function parseStoredPayload(raw: string | null | undefined): AiTargetCountriesState {
  if (!raw || !raw.trim()) {
    return { countries: [], updatedAt: null };
  }
  try {
    const parsed = JSON.parse(raw) as StoredAiTargetCountriesPayload;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { countries: [], updatedAt: null };
    }
    return {
      countries: normalizeAiTargetCountryList(parsed.countries),
      updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : null,
    };
  } catch {
    return { countries: [], updatedAt: null };
  }
}

/**
 * Reads the persisted list of AI research target countries.
 * Fail-closed: returns `countries: []` when unconfigured or empty.
 */
export async function getAiTargetCountries(
  prisma: PrismaClient
): Promise<AiTargetCountriesState> {
  try {
    const row = await prisma.systemConfig.findUnique({
      where: { id: AI_TARGET_COUNTRIES_CONFIG_ID },
      select: { googleRefreshToken: true, updatedAt: true },
    });
    if (!row) {
      return { countries: [], updatedAt: null };
    }
    const parsed = parseStoredPayload(row.googleRefreshToken);
    return {
      countries: parsed.countries,
      updatedAt: parsed.updatedAt ?? row.updatedAt.toISOString(),
    };
  } catch {
    return { countries: [], updatedAt: null };
  }
}

/**
 * Replaces the persisted list of AI research target countries atomically.
 */
export async function setAiTargetCountries(
  prisma: PrismaClient,
  countries: string[],
  actorUserId?: string | null
): Promise<AiTargetCountriesState> {
  const normalized = normalizeAiTargetCountryList(countries);
  const updatedAt = new Date().toISOString();
  const serialized = JSON.stringify({
    countries: normalized,
    updatedAt,
    updatedById: actorUserId ?? null,
  } satisfies StoredAiTargetCountriesPayload);

  await prisma.systemConfig.upsert({
    where: { id: AI_TARGET_COUNTRIES_CONFIG_ID },
    create: {
      id: AI_TARGET_COUNTRIES_CONFIG_ID,
      googleRefreshToken: serialized,
    },
    update: {
      googleRefreshToken: serialized,
    },
  });

  return { countries: normalized, updatedAt };
}

/**
 * Atomically enables, disables, or toggles a single ISO-2 country in the AI target list.
 */
export async function toggleAiTargetCountry(
  prisma: PrismaClient,
  rawCountryCode: string,
  enabled?: boolean,
  actorUserId?: string | null
): Promise<AiTargetCountriesState & { countryCode: string; enabled: boolean }> {
  const code = (rawCountryCode || "").trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(code)) {
    throw new Error("Invalid ISO-2 country code.");
  }
  if (code === "TH") {
    throw new Error("Thailand (TH) is domestic and cannot be an export AI target.");
  }
  if (code === "ZZ") {
    throw new Error("Synthetic test country ZZ cannot be added to AI target countries.");
  }

  return prisma.$transaction(async (tx) => {
    const existing = await tx.systemConfig.findUnique({
      where: { id: AI_TARGET_COUNTRIES_CONFIG_ID },
      select: { googleRefreshToken: true },
    });
    const current = parseStoredPayload(existing?.googleRefreshToken).countries;
    const isCurrentlyEnabled = current.includes(code);
    const nextEnabled = typeof enabled === "boolean" ? enabled : !isCurrentlyEnabled;

    const nextCountries = nextEnabled
      ? isCurrentlyEnabled
        ? current
        : [...current, code]
      : current.filter((c) => c !== code);

    const updatedAt = new Date().toISOString();
    const serialized = JSON.stringify({
      countries: nextCountries,
      updatedAt,
      updatedById: actorUserId ?? null,
    } satisfies StoredAiTargetCountriesPayload);

    await tx.systemConfig.upsert({
      where: { id: AI_TARGET_COUNTRIES_CONFIG_ID },
      create: {
        id: AI_TARGET_COUNTRIES_CONFIG_ID,
        googleRefreshToken: serialized,
      },
      update: {
        googleRefreshToken: serialized,
      },
    });

    return {
      countryCode: code,
      enabled: nextEnabled,
      countries: nextCountries,
      updatedAt,
    };
  });
}
