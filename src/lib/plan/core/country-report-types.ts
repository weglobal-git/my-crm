/**
 * Shared client + server DTO types for traceable Country Enrichment Execution Reports
 * and Manual $0 Antigravity AI Research prompts + Live Mini-Progress tracking.
 * Zero `server-only` imports.
 */

export type CountryStepStatus = "OK" | "WARN" | "ERROR" | "SKIPPED";

export interface CountryRunStepReport {
  stepId: string;
  label: string;
  status: CountryStepStatus;
  durationMs: number;
  summary: string;
  metrics: Record<string, number | string | boolean | null>;
  details?: string[];
  errorCode?: string | null;
  errorMessage?: string | null;
  remediation?: string | null;
}

export interface CountryPipelineReport {
  runId: string;
  countryCode: string;
  countryName: string;
  mode: string;
  startedAt: string;
  finishedAt: string;
  totalDurationMs: number;
  overallStatus: "OK" | "PARTIAL" | "ERROR";
  beforeImportersCount: number;
  afterImportersCount: number;
  netNewImporters: number;
  steps: CountryRunStepReport[];
  localCronCommand: string;
}

export interface AiManualProgressDto {
  isRunning: boolean;
  activeJobLabel: string | null;
  activeJobType: string | null;
  activeCountries: string[];
  inFlightCount: number;
  completedRecentCount: number;
  latestCompletedAt?: string | null;
  latestCompletedJobLabel?: string | null;
  elapsedSec: number;
  estimatedTotalMin: number;
  estimatedRemainingSec: number;
  progressPct: number;
  checkedAt: string;
}

export function estimateManualAiMinutes(countryCount: number): {
  min: number;
  max: number;
  label: string;
} {
  const n = Math.max(1, Math.min(20, Math.floor(countryCount || 1)));
  const min = n * 3;
  const max = n * 5;
  return { min, max, label: `~${min}–${max} min` };
}

export function buildSingleCountryAntigravityPrompt(
  countryCode: string,
  countryName: string
): string {
  const cc = countryCode.trim().toUpperCase();
  const eta = estimateManualAiMinutes(1);
  return [
    `Run a Manual $0 Local Antigravity AI Discovery & Verification pass for ${countryName} (${cc}).`,
    `Before starting, tell me the estimated time (${eta.label}) and keep a live mini-progress checklist (Step 1/3 -> 2/3 -> 3/3) so I know not to close my laptop until you explicitly state "ALL DONE — safe to close laptop":`,
    `1) [Step 1/3 · ~1–2 min] Run: npm --prefix /Users/light/my-crm run export-job:claim -- --job brand_importer_discovery --country ${cc} --limit 6, research each claimed Thai brand via search_web + export-job:fetch-page, ingest via export-job:ingest.`,
    `2) [Step 2/3 · ~1–2 min] Run: npm --prefix /Users/light/my-crm run export-job:claim -- --job website_deep_audit --country ${cc} --limit 6, audit websites + ingest.`,
    `3) [Step 3/3 · ~1 min] Run: npm --prefix /Users/light/my-crm run export-job:claim -- --job contact_catalog_verify --country ${cc} --limit 6, discover named PERSON buyers & corporate emails + ingest.`,
    `After each step, report mini-progress counts (claimed, autoApproved 1st-party, quarantined, empty, blockedCaptcha, rejected) and total elapsed time.`,
  ].join("\n");
}

export function buildMultiCountryAntigravityPrompt(countryCodes: string[]): string {
  const clean = Array.from(
    new Set(
      countryCodes
        .map((c) => c.trim().toUpperCase())
        .filter((c) => /^[A-Z]{2}$/.test(c) && c !== "TH" && c !== "ZZ")
    )
  );
  const eta = estimateManualAiMinutes(clean.length || 1);
  const label = clean.length > 0 ? clean.join(", ") : "selected AI Target countries";
  return [
    `Run a Manual $0 Local Antigravity AI Discovery & Verification pass strictly for my selected AI Target countries (${label}).`,
    `Before starting, tell me the estimated time (${eta.label}) and show a live mini-progress checklist (Step 1/4 -> 2/4 -> 3/4 -> 4/4) so I know not to close my laptop until you explicitly state "ALL DONE — safe to close laptop":`,
    `1) [Step 1/4] Run: npm --prefix /Users/light/my-crm run export-job:claim -- --job brand_importer_discovery --limit 6, research each claimed Thai brand via search_web + export-job:fetch-page, ingest via export-job:ingest.`,
    `2) [Step 2/4] Run: npm --prefix /Users/light/my-crm run export-job:claim -- --job website_deep_audit --limit 6, audit websites + ingest.`,
    `3) [Step 3/4] Run: npm --prefix /Users/light/my-crm run export-job:claim -- --job contact_catalog_verify --limit 6, discover named PERSON buyers & corporate emails + ingest.`,
    `4) [Step 4/4] Run: npm --prefix /Users/light/my-crm run export-job:claim -- --job deep_company_research --limit 3, research queued priority companies + ingest.`,
    `If any step returns claimedCount=0, skip it cleanly and move to the next step. After each step, report mini-progress counts and elapsed time.`,
  ].join("\n");
}
