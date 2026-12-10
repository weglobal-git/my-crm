---
name: poteto-anti-slop
description: >-
  Prevents and removes AI code slop across any greenfield or brownfield repository using
  Lauren Tan's (@poteto) Poteto Pyramid and core pstack principles (architecture first,
  automated static analysis, dead-code removal, comment/prose pruning, and evidence-first
  verification). Use when setting up anti-slop guardrails on a new project, auditing or
  cleaning technical debt/dead code/bloat on an existing repo, encoding recurring agent
  mistakes into lints/types/tests, or when the user mentions slop, Poteto Pyramid, pstack,
  unslop, dead code, comment cleanup, or cleaning up a codebase.
---

# Poteto Anti-Slop (Universal Greenfield & Brownfield Playbook)

Keep agent-written codebases clean by pushing correctness UP the **Poteto Pyramid** — from fragile prose rules into architecture, types, linters, and executable verification.

## The Poteto Pyramid (Enforce Highest Layer First)

Always solve a problem at the highest tier that works:

1. **Codebase (Architecture & Hygiene)** — One owner per state, one supported way per task, hide internals, delete dead files and legacy v1 paths so agents cannot copy old patterns.
2. **Static Analysis (Lints, Types, Ratchets, CI)** — Strict compiler settings, custom ESLint boundary rules whose error message names the replacement, dead-code detection (`knip`), and line-count ratchets.
3. **Verification (Behavior Tests & Real Evidence)** — One command (`verify:all`) running typecheck + lint + guards + tests, plus real runtime proof (command outputs, browser console = 0 errors, screenshots) instead of "it compiles".
4. **Prose (`AGENTS.md`, `GEMINI.md`, Skills)** — Narrowest written layer. Keep only irreducible judgment calls and a **Rule -> Enforcer Table**. Delete prose once code or a check enforces it.
5. **Human Review** — Humans review evidence and product decisions, not line-by-line style/boundary violations.

## Core Principles (Distilled from `cursor/plugins/pstack`)

- **Subtract Before You Add:** Delete dead code, unused components, and redundant wrappers before building on top.
- **Migrate Callers Then Delete Legacy APIs:** Never leave v1 and v2 side by side for future agents to imitate; migrate and delete in the same wave.
- **Encode Lessons in Structure:** If a mistake repeats twice, never add another bullet to `AGENTS.md`. Turn it into a type, lint rule, ratchet check, or failing test, prove the check catches the violation, then delete the prose.
- **Prove It Works:** Verify the actual running artifact (CLI output, DB state, live page/screenshot), never a proxy or assumption.
- **Ban Permission-Slip Comments:** Delete narration, section banners, commented-out code, and workaround excuses. Keep only strict exceptions (see [comment-and-prose-rules.md](./references/comment-and-prose-rules.md)).

---

## Step 0: Always Measure First (Zero Assumptions)

Before changing code or proposing refactors, run the bundled universal auditor against the target repository:

```bash
node ~/.gemini/config/skills/poteto-anti-slop/scripts/slop-audit.mjs .
```

Use `--json` when you need machine-readable output. Report the measured numbers honestly: file count, God-files (`>= 500` / `>= 1000` lines), candidate dead files, `any` / `@ts-ignore` / `eslint-disable`, raw `useEffect` hotspots, test script coverage, static analysis gaps, and prose bloat (lines & KB).

---

## Choose Your Mode

### Mode A: Greenfield Project (Start Clean from Day 1)

Use when initializing a new repository or early MVP before slop accumulates.
Read [greenfield-bootstrap.md](./references/greenfield-bootstrap.md) for templates, then execute:

1. **Lock Compiler & Boundaries:** Enable TypeScript `strict: true`, `noUncheckedIndexedAccess` (when feasible), and explicit module boundaries (e.g., pure `core/` cannot import framework/server-only modules).
2. **Install Tier-2 Static Gates on Day 1:** Configure flat `eslint.config.*` with custom boundary/hygiene rules, add `knip` for dead-code checks, and wire `lint`, `typecheck`, `check:dead-code`, `verify:guards`, and `verify:all` into `package.json`.
3. **Create a Lean Root Instruction File:** Keep `AGENTS.md` / `GEMINI.md` concise with a **Rule -> Enforcer Table** so rules point to real commands rather than walls of text.
4. **Verify Setup:** Run `npm run verify:all` and prove a deliberate violation fails the new guard, then remove the test violation.

### Mode B: Brownfield Project (Clean & Ratchet an Existing Repo)

Use on mature repositories with accumulated dead code, God-files, or prose bloat.
Read [brownfield-cleanup.md](./references/brownfield-cleanup.md) for the full safe sequence, then execute in order:

1. **Freeze New Slop First (Tier 2 Ratchets):** Do NOT rewrite huge files on day one. First add custom ESLint rules, repo guard scripts, `verify:all`, and a **line-count ratchet** that forbids existing God-files from growing further while capping new files.
2. **Pull Confirmed Weeds (Tier 1 Subtraction):** Cross-check candidate dead files from `slop-audit.mjs` (and `npx knip` for JS/TS repos) with `grep` across routes, dynamic imports, and config files. Delete confirmed 0-reference files in focused, reversible batches and re-run `verify:all` after each batch.
3. **Audit Comments & Suppressions:** Apply [comment-and-prose-rules.md](./references/comment-and-prose-rules.md) to scoped diffs or target modules — remove narration/corpses/excuses and fix the root cause behind safety/correctness suppressions.
4. **Prune Prose Bloat (Tier 4):** Inventory `AGENTS.md`, `.agents/**`, `.cursor/**`, `plans/**`, and `docs/**`. Move enforceable rules up to Tier 2, archive completed historical plans, and delete prose that duplicates compiler/linter checks.
5. **Evidence-First Verification (Tier 3):** Run `verify:all` plus real runtime/UI checks (0 console errors, HTTP 200, live screenshot when UI changed). Show concrete before/after metrics.

### Mode C: Recurring Correction Loop (Turn Any Mistake into a Guard)

Use whenever the user corrects the agent for a pattern that has happened twice:

1. Identify the root mistake class (not just the single line).
2. Pick the highest Poteto Pyramid tier that blocks it:
   - Architecture/API redesign -> Type constraint -> Lint/Guard rule whose error message names the approved alternative -> Behavior test -> Prose (last resort).
3. **Prove the check fails** on the bad pattern (unit test or dry-run), then fix the code and confirm green.
4. Update the repo's **Rule -> Enforcer Table** and delete any redundant prose rule.

---

## Reference Index (Read On Demand)

- [scripts/slop-audit.mjs](./scripts/slop-audit.mjs) — Zero-dependency universal repository slop & pyramid auditor
- [references/greenfield-bootstrap.md](./references/greenfield-bootstrap.md) — Day-1 static gates, `verify:all`, ratchet guard, and lean `AGENTS.md` templates
- [references/brownfield-cleanup.md](./references/brownfield-cleanup.md) — Safe 4-phase brownfield cleanup, dead-code verification, and God-file ratcheting
- [references/comment-and-prose-rules.md](./references/comment-and-prose-rules.md) — Comment-killer exceptions, suppression rules, prose classification, and unslopped writing checklist
