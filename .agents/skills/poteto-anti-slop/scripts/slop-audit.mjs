#!/usr/bin/env node
/**
 * Universal Anti-Slop & Poteto Pyramid Repository Auditor (Zero Dependencies).
 * Usage: node .agents/skills/poteto-anti-slop/scripts/slop-audit.mjs [targetDir] [--json]
 */

import fs from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
const jsonMode = args.includes("--json");
const targetArg = args.find((a) => !a.startsWith("-")) || ".";
const rootDir = path.resolve(targetArg);

const IGNORE_DIRS = new Set([
  "node_modules",
  ".next",
  ".git",
  "dist",
  "build",
  "out",
  "coverage",
  ".turbo",
  ".vercel",
  ".cache",
  ".venv",
  "venv",
  "__pycache__",
  ".export-agent-tmp",
  "target",
  ".idea",
]);

const CODE_EXTS = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".py", ".go", ".rs"]);
const ENTRY_BASENAMES = new Set([
  "index",
  "page",
  "layout",
  "route",
  "loading",
  "error",
  "not-found",
  "global-error",
  "template",
  "default",
  "middleware",
  "proxy",
  "instrumentation",
  "main",
  "app",
  "server",
  "__init__",
]);

function walk(dir, predicate, out = []) {
  if (!fs.existsSync(dir)) return out;
  let stat;
  try {
    stat = fs.statSync(dir);
  } catch {
    return out;
  }
  if (!stat.isDirectory()) return out;

  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (IGNORE_DIRS.has(entry.name) || entry.name === ".DS_Store") continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full, predicate, out);
    } else if (predicate(full, entry.name)) {
      out.push(full);
    }
  }
  return out;
}

function rel(p) {
  return path.relative(rootDir, p).split(path.sep).join("/");
}

function readSafe(p) {
  try {
    return fs.readFileSync(p, "utf8");
  } catch {
    return "";
  }
}

function detectStack() {
  const pkgPath = path.join(rootDir, "package.json");
  const pkg = fs.existsSync(pkgPath) ? JSON.parse(readSafe(pkgPath) || "{}") : null;
  const deps = { ...(pkg?.dependencies || {}), ...(pkg?.devDependencies || {}) };
  const stack = [];
  if (deps.next) stack.push(`Next.js ${deps.next}`);
  else if (deps.react) stack.push(`React ${deps.react}`);
  if (deps.typescript || fs.existsSync(path.join(rootDir, "tsconfig.json"))) stack.push("TypeScript");
  if (deps.prisma || deps["@prisma/client"]) stack.push("Prisma");
  if (fs.existsSync(path.join(rootDir, "pyproject.toml")) || fs.existsSync(path.join(rootDir, "requirements.txt"))) {
    stack.push("Python");
  }
  if (fs.existsSync(path.join(rootDir, "go.mod"))) stack.push("Go");
  return { stack: stack.length ? stack : ["Unknown"], pkg };
}

function isCommentLine(trimmed, ext) {
  if (ext === ".py") return trimmed.startsWith("#");
  return trimmed.startsWith("//") || trimmed.startsWith("/*") || trimmed.startsWith("*");
}

function main() {
  if (!fs.existsSync(rootDir)) {
    console.error(`Target directory does not exist: ${rootDir}`);
    process.exit(1);
  }

  const { stack, pkg } = detectStack();
  const codeDirs = ["src", "app", "lib", "components", "packages", "scripts", "cmd", "internal", "pkg"]
    .map((d) => path.join(rootDir, d))
    .filter((d) => fs.existsSync(d) && fs.statSync(d).isDirectory());

  const codeFiles = [];
  if (codeDirs.length > 0) {
    for (const d of codeDirs) {
      walk(d, (f) => CODE_EXTS.has(path.extname(f)) && !f.endsWith(".d.ts"), codeFiles);
    }
  } else {
    walk(rootDir, (f) => CODE_EXTS.has(path.extname(f)) && !f.endsWith(".d.ts"), codeFiles);
  }

  const uniqueCodeFiles = Array.from(new Set(codeFiles));
  const fileContents = new Map();

  let totalLines = 0;
  let totalCommentLines = 0;
  let explicitAnyCount = 0;
  let eslintDisableCount = 0;
  let tsIgnoreCount = 0;
  let consoleLogCount = 0;
  let rawUseEffectCount = 0;

  const fileStats = [];
  const testFiles = [];
  const useEffectHotspots = [];

  for (const full of uniqueCodeFiles) {
    const r = rel(full);
    const ext = path.extname(full);
    const text = readSafe(full);
    fileContents.set(r, text);

    const lines = text.split("\n");
    totalLines += lines.length;

    let fComments = 0;
    for (const l of lines) {
      if (isCommentLine(l.trim(), ext)) fComments++;
    }
    totalCommentLines += fComments;

    const isTest = /\.(test|spec)\.[^.]+$|_test\.go$|test_[^/]+\.py$/.test(r);
    if (isTest) testFiles.push(r);

    if (!isTest) {
      const anyM = text.match(/:\s*any\b|\bas\s+any\b/g);
      if (anyM) explicitAnyCount += anyM.length;

      const esM = text.match(/eslint-disable/g);
      if (esM) eslintDisableCount += esM.length;

      const tsM = text.match(/@ts-(?:ignore|expect-error|nocheck)|#\s*type:\s*ignore/g);
      if (tsM) tsIgnoreCount += tsM.length;
    }

    if (!r.startsWith("scripts/") && !isTest) {
      const logM = text.match(/\bconsole\.log\s*\(/g);
      if (logM) consoleLogCount += logM.length;
    }

    if (ext === ".tsx" || ext === ".jsx" || ext === ".ts" || ext === ".js") {
      const effM = text.match(/\buseEffect\s*\(/g);
      if (effM && !isTest) {
        rawUseEffectCount += effM.length;
        useEffectHotspots.push({ file: r, count: effM.length });
      }
    }

    fileStats.push({
      file: r,
      lines: lines.length,
      comments: fComments,
      commentPct: Math.round((fComments / Math.max(1, lines.length)) * 100),
      isTest,
    });
  }

  fileStats.sort((a, b) => b.lines - a.lines);
  useEffectHotspots.sort((a, b) => b.count - a.count);

  // Candidate unreferenced files heuristic (fast first-pass; verify with knip/grep before deleting)
  const allEntries = Array.from(fileContents.entries());
  const candidateDeadFiles = [];
  for (const st of fileStats) {
    if (st.isTest) continue;
    if (!(st.file.startsWith("src/components/") || st.file.startsWith("src/lib/") || st.file.startsWith("components/") || st.file.startsWith("lib/"))) {
      continue;
    }
    const base = path.basename(st.file, path.extname(st.file));
    if (ENTRY_BASENAMES.has(base) || base.endsWith(".config")) continue;

    const noPrefix = st.file.replace(/^src\//, "").replace(/\.[^.]+$/, "");
    const baseRe = new RegExp(`["'\`][^"'\`]*\\/${base.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}["'\`]`);
    let referenced = false;
    for (const [otherFile, otherText] of allEntries) {
      if (otherFile === st.file) continue;
      if (otherText.includes(noPrefix) || baseRe.test(otherText)) {
        referenced = true;
        break;
      }
    }
    if (!referenced) {
      candidateDeadFiles.push({ file: st.file, lines: st.lines });
    }
  }
  candidateDeadFiles.sort((a, b) => b.lines - a.lines);

  // Prose inventory (AGENTS.md, GEMINI.md, CLAUDE.md, .agents, .cursor, plans, docs)
  const proseRootFiles = ["AGENTS.md", "GEMINI.md", "CLAUDE.md", ".cursorrules"]
    .map((f) => path.join(rootDir, f))
    .filter((f) => fs.existsSync(f));
  const proseDirs = [".agents", ".agent", ".cursor", "plans", "docs"]
    .map((d) => path.join(rootDir, d))
    .filter((d) => fs.existsSync(d) && fs.statSync(d).isDirectory());

  const proseFiles = [...proseRootFiles];
  for (const d of proseDirs) {
    walk(d, (f) => /\.(md|mdc)$/i.test(f), proseFiles);
  }

  let proseLines = 0;
  let proseBytes = 0;
  const proseByBucket = {};
  for (const f of proseFiles) {
    const r = rel(f);
    const txt = readSafe(f);
    const lc = txt.split("\n").length;
    proseLines += lc;
    proseBytes += Buffer.byteLength(txt, "utf8");
    const bucket = r.includes("/") ? r.split("/").slice(0, 2).join("/") : r;
    proseByBucket[bucket] = (proseByBucket[bucket] || 0) + lc;
  }

  // Tier-2 Static Analysis & Tier-3 Verification posture
  const tsconfigPath = path.join(rootDir, "tsconfig.json");
  const tsconfigRaw = fs.existsSync(tsconfigPath) ? readSafe(tsconfigPath) : "";
  const tsStrict = /"strict"\s*:\s*true/.test(tsconfigRaw);

  const eslintFiles = ["eslint.config.mjs", "eslint.config.js", "eslint.config.ts", ".eslintrc.json", ".eslintrc.js"]
    .map((f) => path.join(rootDir, f))
    .filter((f) => fs.existsSync(f));
  const eslintConfigFile = eslintFiles[0] ? rel(eslintFiles[0]) : null;
  const eslintRaw = eslintFiles[0] ? readSafe(eslintFiles[0]) : "";
  const eslintLines = eslintRaw ? eslintRaw.split("\n").length : 0;
  const hasCustomEslintGuards = /no-restricted-(imports|syntax)|max-lines|no-console/.test(eslintRaw);

  const scripts = pkg?.scripts || {};
  const scriptKeys = Object.keys(scripts);
  const allScriptValues = Object.values(scripts).join("\n");
  const wiredTestFilesCount = testFiles.filter((tf) => allScriptValues.includes(tf) || allScriptValues.includes(path.dirname(tf))).length;

  const hasLintScript = scriptKeys.some((k) => k === "lint" || k.startsWith("lint:"));
  const hasTypecheckScript = scriptKeys.some((k) => k === "typecheck" || k === "tsc" || k.startsWith("verify"));
  const hasVerifyAllScript = scriptKeys.some((k) => k === "verify:all" || k === "verify" || k === "check");
  const hasKnip = Boolean(pkg?.devDependencies?.knip || pkg?.dependencies?.knip || fs.existsSync(path.join(rootDir, "knip.json")));
  const hasCiWorkflows = fs.existsSync(path.join(rootDir, ".github", "workflows"));
  const hasPreCommitHooks = fs.existsSync(path.join(rootDir, ".husky")) || fs.existsSync(path.join(rootDir, ".lefthook.yml"));

  const report = {
    repo: rootDir,
    stack,
    tier1_codebase: {
      codeFilesCount: uniqueCodeFiles.length,
      totalCodeLines: totalLines,
      filesOver500Lines: fileStats.filter((f) => f.lines >= 500 && !f.isTest).length,
      filesOver1000Lines: fileStats.filter((f) => f.lines >= 1000 && !f.isTest).length,
      top10LargestFiles: fileStats.filter((f) => !f.isTest).slice(0, 10).map(({ file, lines, commentPct }) => ({ file, lines, commentPct })),
      candidateDeadFilesCount: candidateDeadFiles.length,
      candidateDeadFilesLines: candidateDeadFiles.reduce((s, f) => s + f.lines, 0),
      topCandidateDeadFiles: candidateDeadFiles.slice(0, 15),
      commentRatioPct: Number(((totalCommentLines / Math.max(1, totalLines)) * 100).toFixed(1)),
      topCommentDenseFiles: fileStats
        .filter((f) => !f.isTest && f.lines >= 120)
        .sort((a, b) => b.commentPct - a.commentPct)
        .slice(0, 8)
        .map(({ file, lines, commentPct }) => ({ file, lines, commentPct })),
      rawUseEffectTotal: rawUseEffectCount,
      topUseEffectFiles: useEffectHotspots.slice(0, 8),
    },
    tier2_static_analysis: {
      tsStrict,
      explicitAnyCount,
      tsIgnoreCount,
      eslintDisableCount,
      consoleLogCount,
      eslintConfigFile,
      eslintConfigLines: eslintLines,
      hasCustomEslintGuards,
      hasLintScript,
      hasTypecheckScript,
      hasKnip,
      hasCiWorkflows,
      hasPreCommitHooks,
    },
    tier3_verification: {
      testFilesCount: testFiles.length,
      wiredTestFilesEstimate: wiredTestFilesCount,
      hasVerifyAllScript,
      verifyScripts: scriptKeys.filter((k) => k.startsWith("verify") || k.startsWith("test")),
    },
    tier4_prose: {
      proseFilesCount: proseFiles.length,
      proseTotalLines: proseLines,
      proseTotalKB: Math.round(proseBytes / 1024),
      proseToCodeRatioPct: Number(((proseLines / Math.max(1, totalLines)) * 100).toFixed(1)),
      proseByBucket,
    },
  };

  if (jsonMode) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }

  console.log(`\n=== POTETO PYRAMID SLOP AUDIT: ${path.basename(rootDir)} ===`);
  console.log(`Stack: ${stack.join(", ")}`);
  console.log("\n[Tier 1 · Codebase]");
  console.log(`  Files: ${report.tier1_codebase.codeFilesCount} | Total LOC: ${totalLines.toLocaleString()} | Comment density: ${report.tier1_codebase.commentRatioPct}%`);
  console.log(`  God-files: ${report.tier1_codebase.filesOver500Lines} files >=500L, ${report.tier1_codebase.filesOver1000Lines} files >=1000L`);
  console.log(`  Candidate dead files (verify with knip/grep): ${candidateDeadFiles.length} files (${report.tier1_codebase.candidateDeadFilesLines.toLocaleString()} lines)`);
  console.log(`  Raw useEffect() in non-test code: ${rawUseEffectCount}`);
  if (report.tier1_codebase.top10LargestFiles.length > 0) {
    console.log("  Top 5 largest files:");
    for (const f of report.tier1_codebase.top10LargestFiles.slice(0, 5)) {
      console.log(`    - ${f.file}: ${f.lines}L (${f.commentPct}% comments)`);
    }
  }

  console.log("\n[Tier 2 · Static Analysis]");
  console.log(`  TS strict: ${tsStrict} | any: ${explicitAnyCount} | @ts-ignore: ${tsIgnoreCount} | eslint-disable: ${eslintDisableCount} | console.log: ${consoleLogCount}`);
  console.log(`  ESLint config: ${eslintConfigFile || "NONE"} (${eslintLines}L, custom guards: ${hasCustomEslintGuards})`);
  console.log(`  Scripts/Tools: lint=${hasLintScript}, typecheck=${hasTypecheckScript}, knip=${hasKnip}, CI=${hasCiWorkflows}, hooks=${hasPreCommitHooks}`);

  console.log("\n[Tier 3 · Verification]");
  console.log(`  Test files: ${testFiles.length} | verify:all=${hasVerifyAllScript}`);
  console.log(`  Scripts: ${report.tier3_verification.verifyScripts.join(", ") || "NONE"}`);

  console.log("\n[Tier 4 · Prose]");
  console.log(`  Markdown files: ${proseFiles.length} | Lines: ${proseLines.toLocaleString()} (${report.tier4_prose.proseTotalKB} KB) | Prose/Code: ${report.tier4_prose.proseToCodeRatioPct}%`);
  const topProseBuckets = Object.entries(proseByBucket)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([k, v]) => `${k}=${v}L`)
    .join(", ");
  if (topProseBuckets) {
    console.log(`  Top prose buckets: ${topProseBuckets}`);
  }
  console.log("");
}

main();
