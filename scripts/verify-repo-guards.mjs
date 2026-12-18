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
import {
  LEGACY_DEAD_ANIMATE_FILES,
  LEGACY_RAW_OVERLAY_FILES,
  LEGACY_SHADOW_FILES,
} from "./overlay-guard-baselines.mjs";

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

// All 55 existing non-test files >= 1,000 lines locked at current ceilings.
// Lower a file's ceiling in the same commit whenever you extract a module out of it.
export const GOD_FILE_LINE_CEILINGS = {
  "src/components/product/ProductLogisticsModal.tsx": 4810,
  "src/components/product/ProductOverviewReportModal.tsx": 4456,
  "src/components/product/ProductCatalogPrintModal.tsx": 4180,
  "src/lib/actions/contact.ts": 2461,
  "scripts/export-agent-job.ts": 3209,
  "src/lib/actions/progress-flow.ts": 2817,
  "src/components/pipeline/DealProgressTab.tsx": 2803,
  "src/components/quotation/useFormalQuotationComposer.ts": 2551,
  "src/lib/ai-agent/service.ts": 2322,
  "src/lib/actions/quotation.ts": 2284,
  "src/lib/plan/importer-connectors.ts": 2202,
  "src/components/product/EditProductPanel.tsx": 2052,
  "src/lib/plan/core/bl-importer.ts": 2035,
  "src/lib/plan/plan-snapshot.ts": 2018,
  "src/components/quotation/QuotationFormalDocument.tsx": 1952,
  "src/lib/actions/product.ts": 1922,
  "src/lib/plan/core/entity-resolver.ts": 1878,
  "src/components/pipeline/KanbanBoard.tsx": 1743,
  "src/lib/data/countries.ts": 1726,
  "src/lib/dashboard/leaderboard-data.ts": 1699,
  "src/components/pipeline/EditDealPanel.tsx": 1623,
  "src/lib/actions/opportunity.ts": 1674,
  "src/components/pipeline/DealProgressLinearPostpone.tsx": 1669,
  "src/lib/plan/core/gov-sync.ts": 1643,
  "src/lib/plan/core/survivorship-merger.ts": 1641,
  "src/components/quotation/QuotationAiQuickQuoteWorkspace.tsx": 1626,
  "src/lib/plan/core/contact-enrichment.ts": 1615,
  "src/lib/data/world-map-paths.ts": 1587,
  "src/lib/plan/gmail-client.ts": 1546,
  "src/components/plan/CountryDetailDrawer.tsx": 1458,
  "src/components/product/ManageTaxonomyPanel.tsx": 1396,
  "src/components/product/ProductCommercialReportModal.tsx": 1358,
  "src/components/contact/ContactView.tsx": 1344,
  "src/components/pipeline/ActivityFeedTab.tsx": 1298,
  "src/lib/pipeline-update-quality.ts": 1282,
  "src/components/plan/ExportLocationMap.tsx": 1254,
  "src/components/product/ProductView.tsx": 1264,
  "src/lib/quotation/quotation-ai-parser.ts": 1258,
  "src/components/pipeline/KanbanCard.tsx": 1242,
  "src/lib/plan/country-enrichment-runner.ts": 1253,
  "src/lib/plan/inbound-backfill-engine.ts": 1239,
  "src/components/calendar/CalendarView.tsx": 1220,
  "src/components/contact/AccountUnifiedTab.tsx": 1212,
  "src/lib/quotation/quotation-dto.ts": 1144,
  "src/components/plan/ExportPlanView.tsx": 1138,
  "src/components/plan/ImporterDetailDrawer.tsx": 1094,
  "src/lib/actions/calendar.ts": 1113,
  "src/lib/plan/core/api-cache-lease.ts": 1108,
  "src/lib/plan/inbound-lead-scanner.ts": 1076,
  "src/lib/ai-agent/line-ingestion.ts": 1066,
  "src/components/dashboard/WorldMapSection.tsx": 1055,
  "src/components/contact/CreateAccountPanel.tsx": 1051,
  "src/components/system/SystemGeneralClient.tsx": 1021,
  "src/lib/plan/core/geocoder.ts": 1011,
  "src/lib/dashboard/leaderboard-score-analysis.ts": 1001,
};

// Existing non-test files in src/ between 601 and 999 lines (cannot cross 999 lines).
// Any new file in src/ (excluding src/lib/data/ and tests) must stay <= NEW_SRC_FILE_MAX_LINES.
const GRANDFATHERED_SRC_MID_FILES = new Set([
  "src/app/api/plan/importers/[id]/enrich/route.ts",
  "src/components/calendar/CalendarEventPanel.tsx",
  "src/components/contact/AccountChannelsSection.tsx",
  "src/components/contact/AccountFiltersDrawer.tsx",
  "src/components/contact/AccountPeopleSection.tsx",
  "src/components/contact/AccountProfileSection.tsx",
  "src/components/dashboard/CategoryDetailDrawer.tsx",
  "src/components/dashboard/DailyLtcDrawer.tsx",
  "src/components/dashboard/DashboardCategoryColumns.tsx",
  "src/components/dashboard/DashboardFiltersDrawer.tsx",
  "src/components/dashboard/DashboardPrintReport.tsx",
  "src/components/dashboard/LeaderboardAnalyseModal.tsx",
  "src/components/gmail/AccountGmailInboxView.tsx",
  "src/components/inbox/AccountChatInboxView.tsx",
  "src/components/layout/GlobalFactoryReadyAlertStack.tsx",
  "src/components/layout/Header.tsx",
  "src/components/layout/LeaderboardDrawer.tsx",
  "src/components/layout/Sidebar.tsx",
  "src/components/pipeline/ActivityCommentItem.tsx",
  "src/components/pipeline/DealActionsDrawer.tsx",
  "src/components/pipeline/DealAiAdvisorDrawer.tsx",
  "src/components/pipeline/DealAiMemoryModal.tsx",
  "src/components/pipeline/DealMembersDrawer.tsx",
  "src/components/pipeline/OperationsBoard.tsx",
  "src/components/pipeline/PipelineView.tsx",
  "src/components/plan/AddImporterModal.tsx",
  "src/components/plan/ExecutiveBriefModal.tsx",
  "src/components/plan/ImporterFinancialCard.tsx",
  "src/components/plan/ImporterPitchComposerSection.tsx",
  "src/components/plan/InboundLeadReportModal.tsx",
  "src/components/plan/PlanTableList.tsx",
  "src/components/plan/tracking/PlanProgressTrackingView.tsx",
  "src/components/plan/tracking/RadarManageDrawer.tsx",
  "src/components/plan/tracking/TrackingAiAdvisorDrawer.tsx",
  "src/components/plan/tracking/TrackingEntityDrawer.tsx",
  "src/components/plan/tracking/TrackingGmailHistoryTab.tsx",
  "src/components/plan/tracking/TrackingIntelTab.tsx",
  "src/components/product/CatalogHistoryDocumentPreview.tsx",
  "src/components/product/CustomerPriceComparisonTab.tsx",
  "src/components/product/ProductCardRow.tsx",
  "src/components/product/ProductFiltersDrawer.tsx",
  "src/components/product/SortableVariantCard.tsx",
  "src/components/quotation/QuotationFgProductPicker.tsx",
  "src/components/quotation/QuotationHistoryView.tsx",
  "src/lib/actions/permission.ts",
  "src/lib/actions/quotation-ai.ts",
  "src/lib/ai-agent/advisor-tools.ts",
  "src/lib/ai-agent/context-formatter.ts",
  "src/lib/ai-agent/context.ts",
  "src/lib/ai-agent/memory-consolidator.ts",
  "src/lib/ai-agent/whatsapp-ingestion.ts",
  "src/lib/business-days.ts",
  "src/lib/dashboard/leaderboard-daily-sampling.ts",
  "src/lib/dashboard/leaderboard-scoring.ts",
  "src/lib/dashboard/sales-overview.ts",
  "src/lib/gmail/account-gmail.ts",
  "src/lib/inbox/account-inbox.ts",
  "src/lib/line/line-flex.ts",
  "src/lib/pipeline-activity-service.ts",
  "src/lib/pipeline-card-dto.ts",
  "src/lib/plan/config.ts",
  "src/lib/plan/constants.ts",
  "src/lib/plan/core/country-data-matrix.ts",
  "src/lib/plan/core/domain-extractor.ts",
  "src/lib/plan/core/entity-normalizer.ts",
  "src/lib/plan/core/financial-profile.ts",
  "src/lib/plan/core/gmail-helpers.ts",
  "src/lib/plan/core/inbound-lead-triage.ts",
  "src/lib/plan/core/manual-importer-intake.ts",
  "src/lib/plan/core/pitch-builder.ts",
  "src/lib/plan/core/rollup-recomputer.ts",
  "src/lib/plan/core/top30-gov-sync.ts",
  "src/lib/plan/core/tracking-types.ts",
  "src/lib/plan/crm-account-sync.ts",
  "src/lib/plan/searchapi-client.ts",
  "src/lib/product/catalog-history-dto.ts",
  "src/lib/product/container-loading.ts",
  "src/lib/product/product-dto.ts",
  "src/lib/progress/sale-ready-ack-server.ts",
]);

export const NEW_SRC_FILE_MAX_LINES = 600;
export const NEW_PLAN_FILE_MAX_LINES = NEW_SRC_FILE_MAX_LINES;
export const GRANDFATHERED_MID_FILE_MAX_LINES = 999;
export const MAX_SRC_CONSOLE_LOG_RATCHET = 0;
export const MAX_SRC_USE_EFFECT_RATCHET = 324;

export const USE_EFFECT_HOTSPOT_CEILINGS = {
  "src/components/pipeline/KanbanBoard.tsx": 27,
  "src/components/contact/ContactView.tsx": 21,
  "src/components/calendar/CalendarView.tsx": 13,
};

export const ALLOWED_GEMINI_MODEL_IDS = new Set([
  "gemini-2.5-flash",
  "gemini-2.5-flash-lite",
  "gemini-2.5-pro",
  "gemini-2.0-flash",
  "gemini-1.5-flash",
  "gemini-1.5-pro",
]);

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

export function checkGeminiModelAllowlist(filePath, content) {
  const hits = [];
  const lines = content.split("\n");
  const modelRe = /["'](gemini-\d+(?:\.\d+)?-[a-z0-9-]+)["']/gi;
  for (let i = 0; i < lines.length; i++) {
    for (const match of lines[i].matchAll(modelRe)) {
      const modelId = match[1].toLowerCase();
      if (!ALLOWED_GEMINI_MODEL_IDS.has(modelId)) {
        hits.push(
          `[GEMINI_MODEL_ALLOWLIST] ${filePath}:${i + 1} — unknown Gemini model "${match[1]}". Use an approved model (${[...ALLOWED_GEMINI_MODEL_IDS].join(", ")}).`
        );
      }
    }
  }
  return hits;
}

export function checkLineCountRatchet(relPath, lineCount) {
  const ceiling = GOD_FILE_LINE_CEILINGS[relPath];
  if (typeof ceiling === "number" && lineCount > ceiling) {
    return [
      `[GOD_FILE_LINE_RATCHET] ${relPath} is ${lineCount} lines (ratchet ceiling: ${ceiling}). Extract a focused module/subcomponent instead of growing this monolith.`,
    ];
  }

  if (relPath.includes(".test.") || relPath.includes(".spec.")) {
    return [];
  }

  if (GRANDFATHERED_SRC_MID_FILES.has(relPath)) {
    if (lineCount > GRANDFATHERED_MID_FILE_MAX_LINES) {
      return [
        `[MID_FILE_NO_PROMOTION] ${relPath} grew to ${lineCount} lines (max: ${GRANDFATHERED_MID_FILE_MAX_LINES}). Extract a module instead of creating a new >=1000L monolith.`,
      ];
    }
    return [];
  }

  const isScopedSrcFile =
    relPath.startsWith("src/") &&
    !relPath.startsWith("src/lib/data/") &&
    typeof ceiling !== "number";

  if (isScopedSrcFile && lineCount > NEW_SRC_FILE_MAX_LINES) {
    return [
      `[NEW_SRC_FILE_SIZE_CAP] ${relPath} is ${lineCount} lines (max: ${NEW_SRC_FILE_MAX_LINES}). Split responsibilities into focused modules inside an isolated feature folder.`,
    ];
  }
  return [];
}

export function checkUseEffectHotspot(relPath, useEffectCount) {
  const ceiling = USE_EFFECT_HOTSPOT_CEILINGS[relPath];
  if (typeof ceiling === "number" && useEffectCount > ceiling) {
    return [
      `[USE_EFFECT_HOTSPOT_RATCHET] ${relPath} has ${useEffectCount} useEffect() calls (max: ${ceiling}). Derive state during render or extract a dedicated hook instead.`,
    ];
  }
  return [];
}

const CANONICAL_OVERLAY_PREFIX = "src/components/ui/overlays/";
const CANONICAL_OVERLAY_FILES = new Set(["src/components/ui/SlideOverPanel.tsx"]);

export const WORKSPACE_MODAL_ALLOWLIST = new Set([
  "src/components/product/ProductCatalogPrintModal.tsx",
  "src/components/product/ProductLogisticsModal.tsx",
  "src/components/product/ProductOverviewReportModal.tsx",
  "src/components/plan/CountryDataMatrixModal.tsx",
  "src/components/plan/InboundLeadReportModal.tsx",
]);

function extractJsxOpeningTags(content, tagName) {
  const results = [];
  const re = new RegExp(`<${tagName}\\b`, "g");
  let m;
  while ((m = re.exec(content)) !== null) {
    let i = m.index + m[0].length;
    let brace = 0;
    let quote = null;
    while (i < content.length) {
      const ch = content[i];
      if (quote) {
        if (ch === "\\") {
          i += 2;
          continue;
        }
        if (ch === quote) quote = null;
      } else {
        if (ch === '"' || ch === "'" || ch === "`") quote = ch;
        else if (ch === "{") brace++;
        else if (ch === "}") brace--;
        else if (ch === ">" && brace === 0) break;
      }
      i++;
    }
    results.push(content.slice(m.index, i + 1));
  }
  return results;
}

export function checkNoNonStandardOverlaySize(relPath, content) {
  if (
    relPath.startsWith(CANONICAL_OVERLAY_PREFIX) ||
    CANONICAL_OVERLAY_FILES.has(relPath)
  ) {
    return [];
  }
  const hits = [];

  // 1. Disallow size="workspace" on ModalShell outside the 5 Report/Print/3D allowlisted modals
  for (const tag of extractJsxOpeningTags(content, "ModalShell")) {
    if (/\bsize\s*=\s*["']workspace["']/.test(tag) && !WORKSPACE_MODAL_ALLOWLIST.has(relPath)) {
      hits.push(
        `[NO_NONSTANDARD_OVERLAY_SIZE] ${relPath} — ModalShell size="workspace" (1400px) is strictly reserved for the 5 Report/Print/3D/Matrix modals. Use size="compact" (480px) or size="default" (960px).`
      );
    }
    const surfMatch = tag.match(/\bsurfaceClassName\s*=\s*["']([^"']+)["']/);
    if (surfMatch && /\b(?:max-w-|w-\[|md:w-)/.test(surfMatch[1])) {
      hits.push(
        `[NO_NONSTANDARD_OVERLAY_SIZE] ${relPath} — width override inside ModalShell surfaceClassName is forbidden ("${surfMatch[1]}"). Use canonical size="compact" | "default".`
      );
    }
  }

  // 2. Disallow legacy widthClass prop on SlideOverPanel
  for (const tag of extractJsxOpeningTags(content, "SlideOverPanel")) {
    if (/\bwidthClass\s*=/.test(tag)) {
      hits.push(
        `[NO_NONSTANDARD_OVERLAY_SIZE] ${relPath} — SlideOverPanel widthClass is removed. Use strictly size="compact" (480px) or size="default" (640px).`
      );
    }
  }

  return hits;
}

export function checkNoRawOverlayShell(relPath, content) {
  if (
    relPath.startsWith(CANONICAL_OVERLAY_PREFIX) ||
    CANONICAL_OVERLAY_FILES.has(relPath) ||
    LEGACY_RAW_OVERLAY_FILES.has(relPath)
  ) {
    return [];
  }
  const lines = content.split("\n");
  for (let i = 0; i < lines.length; i++) {
    if (/\bfixed\s+inset-0\b|(?<!\[)\brole=["']dialog["']/.test(lines[i])) {
      return [
        `[NO_RAW_OVERLAY_SHELL] ${relPath}:${i + 1} — raw overlay/dialog markup is forbidden. Import <SlideOverPanel>, <ModalShell>, or <LightboxShell> from "@/components/ui/overlays" (see src/components/ui/design-system.manifest.json).`,
      ];
    }
  }
  return [];
}

export function checkGlobalZeroShadows(relPath, content) {
  if (LEGACY_SHADOW_FILES.has(relPath)) return [];
  const hits = [];
  const lines = content.split("\n");
  for (let i = 0; i < lines.length; i++) {
    if (/(?:shadow-(?:2xs|xs|sm|md|lg|xl|2xl|inner|\[)|box-shadow|boxShadow|drop-shadow)/.test(lines[i])) {
      hits.push(
        `[GLOBAL_ZERO_SHADOWS] ${relPath}:${i + 1} — shadow utility/CSS is forbidden by the flat CRM design system. Use subtle borders (border-[#3A3B3C] / border-[#4E4F50]) instead.`
      );
    }
  }
  return hits;
}

export function checkNoDeadTailwindAnimate(relPath, content) {
  if (LEGACY_DEAD_ANIMATE_FILES.has(relPath)) return [];
  const hits = [];
  const lines = content.split("\n");
  for (let i = 0; i < lines.length; i++) {
    if (/\b(?:animate-in|slide-in-from-|zoom-in-)\b/.test(lines[i])) {
      hits.push(
        `[NO_DEAD_TAILWIND_ANIMATE] ${relPath}:${i + 1} — tailwindcss-animate is NOT installed so animate-in/slide-in-from-*/zoom-in-* are dead no-ops. Use canonical "@/components/ui/overlays" primitives or globals.css .crm-* animations.`
      );
    }
  }
  return hits;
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

  // 6, 7, 8 & 9. Line-count ratchets, console.log ratchet, useEffect ratchet, Gemini model allowlist
  const allSrcFiles = walkFiles(path.join(rootDir, "src"), [".ts", ".tsx"]);
  let srcConsoleLogCount = 0;
  let srcUseEffectCount = 0;

  for (const abs of allSrcFiles) {
    const r = rel(abs);
    const content = fs.readFileSync(abs, "utf8");
    const lines = content.split("\n").length;
    failures.push(...checkLineCountRatchet(r, lines));

    if (!r.includes(".test.") && !r.includes(".spec.")) {
      const m = content.match(/\bconsole\.log\s*\(/g);
      if (m) srcConsoleLogCount += m.length;

      const eff = content.match(/\buseEffect\s*\(/g);
      const effCount = eff ? eff.length : 0;
      srcUseEffectCount += effCount;
      failures.push(...checkUseEffectHotspot(r, effCount));

      failures.push(...checkGeminiModelAllowlist(r, content));

      if (
        r.startsWith("src/components/") ||
        r.startsWith("src/providers/") ||
        r.startsWith("src/app/")
      ) {
        failures.push(...checkNoRawOverlayShell(r, content));
        failures.push(...checkNoNonStandardOverlaySize(r, content));
        failures.push(...checkGlobalZeroShadows(r, content));
        failures.push(...checkNoDeadTailwindAnimate(r, content));
      }
    }
  }

  const agentJobPath = path.join(rootDir, "scripts/export-agent-job.ts");
  if (fs.existsSync(agentJobPath)) {
    const content = fs.readFileSync(agentJobPath, "utf8");
    const lines = content.split("\n").length;
    failures.push(...checkLineCountRatchet("scripts/export-agent-job.ts", lines));
    failures.push(...checkGeminiModelAllowlist("scripts/export-agent-job.ts", content));
  }

  const consoleRatchet = options.maxConsoleLogs ?? MAX_SRC_CONSOLE_LOG_RATCHET;
  if (srcConsoleLogCount > consoleRatchet) {
    failures.push(
      `[CONSOLE_LOG_RATCHET] Found ${srcConsoleLogCount} console.log() calls in src/ (ratchet max: ${consoleRatchet}). Remove stray console.log or use console.warn/console.error.`
    );
  }

  const useEffectRatchet = options.maxUseEffects ?? MAX_SRC_USE_EFFECT_RATCHET;
  if (srcUseEffectCount > useEffectRatchet) {
    failures.push(
      `[USE_EFFECT_RATCHET] Found ${srcUseEffectCount} raw useEffect() calls in src/ (ratchet max: ${useEffectRatchet}). Derive state during render or extract a reusable hook instead.`
    );
  }

  // 10. Manual-Only AI Mode: zero scheduled export Cron sidecars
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
      godFilesRatcheted: Object.keys(GOD_FILE_LINE_CEILINGS).length,
      srcConsoleLogCount,
      consoleRatchetMax: consoleRatchet,
      srcUseEffectCount,
      useEffectRatchetMax: useEffectRatchet,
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
    `REPO_GUARDS_OK · planUi=${result.metrics.planUiFilesChecked} · core=${result.metrics.coreFilesChecked} · godFiles=${result.metrics.godFilesRatcheted} · consoleLog=${result.metrics.srcConsoleLogCount}/${result.metrics.consoleRatchetMax} · useEffect=${result.metrics.srcUseEffectCount}/${result.metrics.useEffectRatchetMax}`
  );
}
