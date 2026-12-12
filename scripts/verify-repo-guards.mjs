#!/usr/bin/env node
/**
 * Tier-2 Automated Repository Guards & Ratchets (Poteto Pyramid).
 * Fast deterministic check (<1s) that blocks recurring slop before human review.
 *
 * Usage: node scripts/verify-repo-guards.mjs
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const IGNORE_DIRS = new Set([
  "node_modules",
  ".next",
  ".git",
  "dist",
  "build",
  "out",
  ".agents",
  ".export-agent-tmp",
]);

export const GOD_FILE_LINE_CEILINGS = {
  "src/components/product/ProductLogisticsModal.tsx": 4835,
  "src/components/product/ProductOverviewReportModal.tsx": 4475,
  "src/components/product/ProductCatalogPrintModal.tsx": 4190,
  "src/lib/actions/contact.ts": 3225,
  "scripts/export-agent-job.ts": 3210,
  "src/lib/actions/progress-flow.ts": 2895,
  "src/components/pipeline/DealProgressTab.tsx": 2820,
  "src/lib/ai-agent/service.ts": 2675,
  "src/components/quotation/useFormalQuotationComposer.ts": 2675,
  "src/lib/actions/quotation.ts": 2415,
  "src/lib/plan/importer-connectors.ts": 2210,
  "src/lib/plan/plan-snapshot.ts": 2018,
  "src/components/pipeline/EditDealPanel.tsx": 2005,
  "src/components/pipeline/KanbanBoard.tsx": 1900,
  "src/lib/plan/core/entity-resolver.ts": 1885,
  "src/lib/plan/core/bl-importer.ts": 2045,
  "src/lib/plan/core/gov-sync.ts": 1650,
  "src/lib/plan/core/api-cache-lease.ts": 1115,
  "src/lib/plan/core/geocoder.ts": 1020,
  "src/lib/plan/core/entity-normalizer.ts": 975,
  "src/lib/plan/core/domain-extractor.ts": 935,
  "src/lib/plan/core/manual-importer-intake.ts": 785,
  "src/components/plan/CountryDetailDrawer.tsx": 1460,
  "src/components/plan/ImporterDetailDrawer.tsx": 1400,
  "src/components/plan/ExportLocationMap.tsx": 1280,
  "src/components/plan/ExportPlanView.tsx": 1150,
  "src/components/plan/PlanTableList.tsx": 805,
};

// Grandfathered existing /plan files already above 750 lines (cannot grow past their ceiling)
const GRANDFATHERED_PLAN_LARGE_FILES = new Set([
  "src/components/plan/AddImporterModal.tsx",
  "src/components/plan/CountryDetailDrawer.tsx",
  "src/components/plan/ExecutiveBriefModal.tsx",
  "src/components/plan/ExportLocationMap.tsx",
  "src/components/plan/ExportPlanView.tsx",
  "src/components/plan/ImporterDetailDrawer.tsx",
  "src/components/plan/PlanFiltersDrawer.tsx",
  "src/components/plan/PlanTableList.tsx",
  "src/lib/plan/core/api-cache-lease.ts",
  "src/lib/plan/core/bl-importer.ts",
  "src/lib/plan/core/contact-enrichment.ts",
  "src/lib/plan/core/domain-extractor.ts",
  "src/lib/plan/core/entity-normalizer.ts",
  "src/lib/plan/core/entity-resolver.ts",
  "src/lib/plan/core/geocoder.ts",
  "src/lib/plan/core/gov-sync.ts",
  "src/lib/plan/core/manual-importer-intake.ts",
  "src/lib/plan/core/survivorship-merger.ts",
]);

export const NEW_PLAN_FILE_MAX_LINES = 750;
export const MAX_SRC_CONSOLE_LOG_RATCHET = 33;

const EXPORT_CRON_SIDECAR_IDS = [
  "export-brand-importer-discovery",
  "export-website-deep-audit",
  "export-contact-catalog-verifier",
  "export-gov-registry-sync",
  "export-priority-deep-research",
];

function walkFiles(dir, exts, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (IGNORE_DIRS.has(entry.name) || entry.name === ".DS_Store") continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, exts, out);
    } else if (exts.some((e) => entry.name.endsWith(e))) {
      out.push(full);
    }
  }
  return out;
}

export function checkPlanZeroShadows(filePath, content) {
  const hits = [];
  const lines = content.split("\n");
  for (let i = 0; i < lines.length; i++) {
    if (/(?:shadow-|box-shadow|drop-shadow)/.test(lines[i])) {
      hits.push(
        `[ZERO_SHADOWS_PLAN] ${filePath}:${i + 1} — shadow utility/CSS forbidden in /plan UI. Use flat borders (border-[#4E4F50]) instead.`
      );
    }
  }
  return hits;
}

export function checkPlanEnglishOnly(filePath, content) {
  const hits = [];
  const lines = content.split("\n");
  // Thai block U+0E00..U+0E7F excluding Thai Baht currency symbol U+0E3F (฿)
  const thaiLetterRe = /[\u0E00-\u0E3E\u0E40-\u0E7F]+/;
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(thaiLetterRe);
    if (m) {
      hits.push(
        `[ENGLISH_ONLY_PLAN_UI] ${filePath}:${i + 1} — Thai UI text "${m[0]}" forbidden in /plan components (only ฿ symbol allowed). Replace with English copy.`
      );
    }
  }
  return hits;
}

export function checkCoreNoServerOnly(filePath, content) {
  if (/^\s*import\s+["']server-only["']/m.test(content)) {
    return [
      `[CORE_NO_SERVER_ONLY] ${filePath} — pure core modules must NOT import "server-only". Move server-only into route handlers or adapters.`,
    ];
  }
  return [];
}

export function checkNoRevalidatePipeline(filePath, content) {
  if (/revalidatePath\(\s*["']\/pipeline["']\s*\)/.test(content)) {
    return [
      `[NO_REVALIDATE_PIPELINE] ${filePath} — revalidatePath('/pipeline') is forbidden. Use granular SWR/Pusher updates instead.`,
    ];
  }
  return [];
}

export function checkNoV1LeadInPlanApi(filePath, content) {
  if (/\bexportImporterLead\b/.test(content)) {
    return [
      `[NO_V1_LEAD_IN_PLAN_API] ${filePath} — legacy ExportImporterLead (v1) forbidden in /plan API routes. Use v2.1 ExportEntity via resolveOrCreateEntity().`,
    ];
  }
  return [];
}

export function checkLineCountRatchet(relPath, lineCount) {
  const ceiling = GOD_FILE_LINE_CEILINGS[relPath];
  if (typeof ceiling === "number" && lineCount > ceiling) {
    return [
      `[GOD_FILE_LINE_RATCHET] ${relPath} is ${lineCount} lines (ratchet ceiling: ${ceiling}). Extract a focused module/subcomponent instead of growing this monolith.`,
    ];
  }

  const isScopedNewPlanFile =
    (relPath.startsWith("src/components/plan/") || relPath.startsWith("src/lib/plan/core/")) &&
    !relPath.includes(".test.") &&
    !relPath.includes(".spec.") &&
    !GRANDFATHERED_PLAN_LARGE_FILES.has(relPath);

  if (isScopedNewPlanFile && lineCount > NEW_PLAN_FILE_MAX_LINES) {
    return [
      `[NEW_PLAN_FILE_SIZE_CAP] ${relPath} is ${lineCount} lines (max: ${NEW_PLAN_FILE_MAX_LINES}). Split responsibilities into smaller modules.`,
    ];
  }
  return [];
}

export function runRepoGuards(rootDir = process.cwd(), options = {}) {
  const failures = [];
  const rel = (abs) => path.relative(rootDir, abs).split(path.sep).join("/");

  // 1 & 2. /radar & /plan UI Zero-Shadows & English-Only checks
  const planUiFiles = [
    ...walkFiles(path.join(rootDir, "src/components/plan"), [".ts", ".tsx"]),
    ...walkFiles(path.join(rootDir, "src/app/radar"), [".ts", ".tsx"]),
    ...walkFiles(path.join(rootDir, "src/app/plan"), [".ts", ".tsx"]),
  ];
  for (const abs of planUiFiles) {
    const r = rel(abs);
    const content = fs.readFileSync(abs, "utf8");
    failures.push(...checkPlanZeroShadows(r, content));
    failures.push(...checkPlanEnglishOnly(r, content));
  }

  // 3. Pure core boundary check
  const coreFiles = walkFiles(path.join(rootDir, "src/lib/plan/core"), [".ts", ".tsx"]).filter(
    (f) => !f.includes(".test.")
  );
  for (const abs of coreFiles) {
    failures.push(...checkCoreNoServerOnly(rel(abs), fs.readFileSync(abs, "utf8")));
  }

  // 4. Forbidden revalidatePath('/pipeline') check
  const actionAndApiFiles = [
    ...walkFiles(path.join(rootDir, "src/lib/actions"), [".ts", ".tsx"]),
    ...walkFiles(path.join(rootDir, "src/app/api"), [".ts", ".tsx"]),
  ].filter((f) => !f.includes(".test."));
  for (const abs of actionAndApiFiles) {
    failures.push(...checkNoRevalidatePipeline(rel(abs), fs.readFileSync(abs, "utf8")));
  }

  // 5. Forbidden legacy ExportImporterLead in /plan API routes
  const planApiFiles = walkFiles(path.join(rootDir, "src/app/api/plan"), [".ts", ".tsx"]).filter(
    (f) => !f.includes(".test.")
  );
  for (const abs of planApiFiles) {
    failures.push(...checkNoV1LeadInPlanApi(rel(abs), fs.readFileSync(abs, "utf8")));
  }

  // 6 & 7. Line-count ratchets + console.log ratchet across src/ and scripts/
  const allSrcFiles = walkFiles(path.join(rootDir, "src"), [".ts", ".tsx"]);
  let srcConsoleLogCount = 0;

  for (const abs of allSrcFiles) {
    const r = rel(abs);
    const content = fs.readFileSync(abs, "utf8");
    const lines = content.split("\n").length;
    failures.push(...checkLineCountRatchet(r, lines));

    if (!r.includes(".test.") && !r.includes(".spec.")) {
      const m = content.match(/\bconsole\.log\s*\(/g);
      if (m) srcConsoleLogCount += m.length;
    }
  }

  const agentJobPath = path.join(rootDir, "scripts/export-agent-job.ts");
  if (fs.existsSync(agentJobPath)) {
    const lines = fs.readFileSync(agentJobPath, "utf8").split("\n").length;
    failures.push(...checkLineCountRatchet("scripts/export-agent-job.ts", lines));
  }

  const consoleRatchet = options.maxConsoleLogs ?? MAX_SRC_CONSOLE_LOG_RATCHET;
  if (srcConsoleLogCount > consoleRatchet) {
    failures.push(
      `[CONSOLE_LOG_RATCHET] Found ${srcConsoleLogCount} console.log() calls in src/ (ratchet max: ${consoleRatchet}). Remove stray console.log or use console.warn/console.error.`
    );
  }

  // 8. Manual-Only AI Mode: zero scheduled export Cron sidecars
  if (options.checkSidecars !== false) {
    const sidecarsDir = options.sidecarsDir ?? path.join(os.homedir(), ".gemini", "config", "sidecars");
    for (const id of EXPORT_CRON_SIDECAR_IDS) {
      const p = path.join(sidecarsDir, id, "sidecar.json");
      if (fs.existsSync(p)) {
        failures.push(
          `[MANUAL_ONLY_AI_MODE] Scheduled sidecar "${id}" exists at ${p}. Export AI runs in Manual-Only mode.`
        );
      }
    }
  }

  return {
    ok: failures.length === 0,
    failures,
    metrics: {
      planUiFilesChecked: planUiFiles.length,
      coreFilesChecked: coreFiles.length,
      srcConsoleLogCount,
      consoleRatchetMax: consoleRatchet,
    },
  };
}

const isMain =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  const result = runRepoGuards(process.cwd());
  if (!result.ok) {
    console.error(`REPO_GUARDS_FAILED (${result.failures.length} violations):\n`);
    for (const f of result.failures) {
      console.error(`  - ${f}`);
    }
    process.exit(1);
  }
  console.log(
    `REPO_GUARDS_OK · planUi=${result.metrics.planUiFilesChecked} · core=${result.metrics.coreFilesChecked} · consoleLog=${result.metrics.srcConsoleLogCount}/${result.metrics.consoleRatchetMax}`
  );
}
