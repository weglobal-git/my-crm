#!/usr/bin/env node
/**
 * Rung-3 Live App Smoke Harness (Poteto Verification Ladder).
 * Verifies real Next.js SSR pages, unauthenticated API auth boundaries, and
 * authenticated cron-health JSON against a live running server.
 *
 * Usage:
 *   node scripts/verify-smoke.mjs [--base-url=http://localhost:3003] [--start]
 */

import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const SERVER_CRASH_MARKERS = [
  "__next_error__",
  "NEXT_HTTP_ERROR_FALLBACK;500",
  "Application error: a server-side exception",
];

export const SMOKE_PAGE_CHECKS = [
  { name: "Root / Login", path: "/", allowedStatuses: [200, 302, 303, 307, 308] },
  { name: "Pipeline Page (unauth)", path: "/pipeline", allowedStatuses: [200, 302, 303, 307, 308] },
  { name: "Contact Page (unauth)", path: "/contact", allowedStatuses: [200, 302, 303, 307, 308] },
  { name: "Radar Page (unauth)", path: "/radar", allowedStatuses: [200, 302, 303, 307, 308] },
  { name: "Dashboard Overview (unauth)", path: "/dashboard/overview", allowedStatuses: [200, 302, 303, 307, 308] },
  { name: "Calendar Page (unauth)", path: "/calendar", allowedStatuses: [200, 302, 303, 307, 308] },
  { name: "Product Page (unauth)", path: "/product", allowedStatuses: [200, 302, 303, 307, 308] },
  { name: "System General (unauth)", path: "/system/general", allowedStatuses: [200, 302, 303, 307, 308] },
];

export const SMOKE_API_AUTH_CHECKS = [
  { name: "API /api/system/cron-health (unauth)", path: "/api/system/cron-health", allowedStatuses: [403] },
  { name: "API /api/system/ai-automation (unauth)", path: "/api/system/ai-automation", allowedStatuses: [401] },
  { name: "API /api/system/storage (unauth)", path: "/api/system/storage", allowedStatuses: [401] },
  { name: "API /api/system/google/status (unauth)", path: "/api/system/google/status", allowedStatuses: [401] },
  { name: "API /api/pipeline/drawer/ai-queue (unauth)", path: "/api/pipeline/drawer/ai-queue", allowedStatuses: [401] },
  { name: "API /api/cron/ai-agent-watchdog (unauth)", path: "/api/cron/ai-agent-watchdog", allowedStatuses: [401] },
  { name: "API /api/cron/export-gmail-watchdog (unauth)", path: "/api/cron/export-gmail-watchdog", allowedStatuses: [401] },
  { name: "API /api/cron/archive (unauth)", path: "/api/cron/archive", allowedStatuses: [401] },
];

export function evaluateSmokeResponse(check, response) {
  const { status, body = "" } = response;
  if (status >= 500) {
    return { ok: false, reason: `HTTP ${status} server error` };
  }
  if (!check.allowedStatuses.includes(status)) {
    return {
      ok: false,
      reason: `Expected HTTP ${check.allowedStatuses.join("|")}, got ${status}`,
    };
  }
  for (const marker of SERVER_CRASH_MARKERS) {
    if (body.includes(marker)) {
      return { ok: false, reason: `Crash marker detected in body: ${marker}` };
    }
  }
  if (typeof check.validateJson === "function") {
    let parsed;
    try {
      parsed = JSON.parse(body);
    } catch {
      return { ok: false, reason: "Expected valid JSON response body" };
    }
    const jsonErr = check.validateJson(parsed);
    if (jsonErr) return { ok: false, reason: jsonErr };
  }
  return { ok: true, reason: `HTTP ${status}` };
}

export function readEnvValueFromFile(filePath, key) {
  if (!fs.existsSync(filePath)) return null;
  const raw = fs.readFileSync(filePath, "utf8");
  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    const k = trimmed.slice(0, eq).trim();
    if (k !== key) continue;
    let val = trimmed.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    return val || null;
  }
  return null;
}

function resolveEnvSecret(key) {
  return (
    process.env[key]?.trim() ||
    readEnvValueFromFile(path.join(process.cwd(), ".env.local"), key) ||
    readEnvValueFromFile(path.join(process.cwd(), ".env"), key) ||
    null
  );
}

async function isServerReachable(baseUrl) {
  try {
    const res = await fetch(`${baseUrl}/api/system/storage`, {
      redirect: "manual",
      signal: AbortSignal.timeout(45_000),
    });
    return res.status > 0;
  } catch {
    return false;
  }
}

async function waitForServer(baseUrl, child, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child && child.exitCode !== null) return false;
    if (await isServerReachable(baseUrl)) return true;
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

async function runSingleCheck(baseUrl, check, headers = {}) {
  const startedAt = Date.now();
  try {
    const res = await fetch(`${baseUrl}${check.path}`, {
      redirect: "manual",
      headers,
      signal: AbortSignal.timeout(45_000),
    });
    const body = await res.text();
    const evaluated = evaluateSmokeResponse(check, { status: res.status, body });
    return {
      name: check.name,
      path: check.path,
      ok: evaluated.ok,
      reason: evaluated.reason,
      durationMs: Date.now() - startedAt,
    };
  } catch (err) {
    return {
      name: check.name,
      path: check.path,
      ok: false,
      reason: err instanceof Error ? err.message : "Network error",
      durationMs: Date.now() - startedAt,
    };
  }
}

async function main() {
  const args = process.argv.slice(2);
  const startServer = args.includes("--start");
  const baseUrlArg = args.find((a) => a.startsWith("--base-url="))?.split("=")[1];
  const port = startServer && !baseUrlArg ? 3099 : 3003;
  const baseUrl = (baseUrlArg || process.env.SMOKE_BASE_URL || `http://127.0.0.1:${port}`).replace(
    /\/$/,
    ""
  );

  let child = null;
  try {
    const reachable = await isServerReachable(baseUrl);
    if (!reachable) {
      if (!startServer) {
        console.error(
          `SMOKE_SKIPPED: Server is not running at ${baseUrl}. Start dev server or pass --start.`
        );
        process.exit(1);
      }
      console.log(`[verify:smoke] Starting temporary Next.js server at ${baseUrl}...`);
      const startStderr = [];
      const nextCmd = args.includes("--prod")
        ? ["next", "start", "-p", String(port)]
        : ["next", "dev", "-p", String(port), "--webpack"];
      child = spawn("npx", nextCmd, {
        cwd: process.cwd(),
        stdio: ["ignore", "ignore", "pipe"],
        env: { ...process.env, PORT: String(port) },
      });
      child.stderr?.on("data", (chunk) => {
        if (startStderr.length < 20) startStderr.push(String(chunk).trim());
      });
      const ready = await waitForServer(baseUrl, child, 60_000);
      if (!ready) {
        const detail = startStderr.filter(Boolean).slice(-3).join(" | ");
        console.error(
          `SMOKE_FAILED: Server at ${baseUrl} did not become ready.${detail ? ` (${detail})` : ""}`
        );
        process.exit(1);
      }
    }

    const checks = [
      ...SMOKE_PAGE_CHECKS.map((c) => ({ check: c, headers: {} })),
      ...SMOKE_API_AUTH_CHECKS.map((c) => ({ check: c, headers: {} })),
    ];

    const cronSecret = resolveEnvSecret("CRON_SECRET");
    if (cronSecret) {
      checks.push({
        check: {
          name: "API /api/system/cron-health (CRON_SECRET auth)",
          path: "/api/system/cron-health",
          allowedStatuses: [200],
          validateJson: (json) => {
            if (!json?.success || !Array.isArray(json.jobs) || json.jobs.length !== 8) {
              return `Expected 8 registered cron jobs, got ${json?.jobs?.length ?? "none"}`;
            }
            return null;
          },
        },
        headers: { Authorization: `Bearer ${cronSecret}` },
      });
    }

    const smokeCookie = process.env.SMOKE_COOKIE?.trim();
    if (smokeCookie) {
      for (const p of ["/pipeline", "/contact", "/radar", "/dashboard/overview"]) {
        checks.push({
          check: {
            name: `Auth SSR ${p}`,
            path: p,
            allowedStatuses: [200],
          },
          headers: { Cookie: smokeCookie },
        });
      }
    }

    const results = [];
    for (const item of checks) {
      results.push(await runSingleCheck(baseUrl, item.check, item.headers));
    }

    const failed = results.filter((r) => !r.ok);
    for (const r of results) {
      const icon = r.ok ? "PASS" : "FAIL";
      console.log(`  [${icon}] ${r.name} (${r.reason}, ${r.durationMs}ms)`);
    }

    if (failed.length > 0) {
      console.error(`\nSMOKE_FAILED: ${failed.length}/${results.length} checks failed.`);
      process.exit(1);
    }

    console.log(`\nSMOKE_OK · ${results.length}/${results.length} checks passed at ${baseUrl}`);
  } finally {
    if (child && !child.killed) {
      child.kill("SIGTERM");
    }
  }
}

const isMain =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  void main();
}
