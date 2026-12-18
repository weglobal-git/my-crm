---
name: poteto-anti-slop
description: >-
  Prevents and removes AI code slop across greenfield or brownfield repositories using
  Lauren Tan's (@poteto) Poteto Pyramid and pstack principles (architecture first,
  footgun API bans, automated static ratchets, verification-first loops, dead-code removal,
  and comment/prose pruning). Use when setting up anti-slop guardrails, auditing or cleaning
  technical debt/dead code/bloat, encoding recurring agent mistakes into lints/types/tests,
  or scaling coding agents safely.
---

# Poteto Anti-Slop Playbook

Keep agent-written codebases clean by moving correctness toward **Tier 1 (strongest deterministic enforcement)** of the Poteto Pyramid.

## The Poteto Pyramid (Strongest -> Weakest)

Always solve a problem at the strongest tier that works:

1. **Tier 1 · Codebase & Architecture (Strongest)** — Narrow safe APIs, ban footgun primitives in product code (e.g., raw `useEffect`, raw untyped config writes), isolated feature folders with self-describing file names, one owner per state, delete dead code and legacy v1 paths.
2. **Tier 2 · Static Analysis & CI** — Strict TypeScript, custom ESLint boundary rules whose error message names the approved replacement, dead-code checks (`knip`), line-count/`useEffect`/`console.log` ratchets, CI + pre-commit gates.
3. **Tier 3 · Verification & Runtime Proof** — Single verification command (`verify:all`) + live app harness (HTTP 200, 0 console errors, real interaction proof), fuzzing, and state-machine invariants. A green build or passing mock test is NOT proof.
4. **Tier 4 · Prose (`AGENTS.md`, Skills)** — Narrowest written layer. Keep only irreducible judgment calls and a **Rule -> Enforcer Table**. Delete prose as soon as Tiers 1–3 enforce it.
5. **Tier 5 · Human Review (Last Resort)** — Humans review product decisions and verification evidence, never recurring style or boundary defects.

## Core Invariants

- **Trust First, Then Parallel:** Harden the local **Inner Loop** (Tiers 1–3 green) before scaling the **Outer Loop** (parallel subagents, background bots, fuzzers).
- **Clean Garden:** Agents imitate nearby code faster than they obey `AGENTS.md`. Pull weeds, hacks, and legacy v1 paths before they get copied.
- **Subtract Before You Add:** Delete dead code and redundant wrappers before building on top.
- **Prove It Works (Reproduce First):** Pair every task with a concrete done check; for bugs, reproduce the failure visibly before patching and re-verify the exact same path after.
- **No Permission-Slip Comments:** Delete narration, banners, dead code, and workaround excuses (strict keep-list in [comment-and-prose-rules.md](./references/comment-and-prose-rules.md)).

---

## Step 0: Measure First (Zero Assumptions)

Before editing or proposing refactors, run the repository auditor:

```bash
node .agents/skills/poteto-anti-slop/scripts/slop-audit.mjs .
```

Use `--json` for machine-readable output. Report exact measured numbers (non-test LOC, God-files `>= 500L` / `>= 1000L`, candidate dead files, non-test `any` / `@ts-ignore` / `eslint-disable` / `console.log` / `useEffect`, CI/knip/hooks status, and top prose buckets).

---

## Modes

### Mode A: Greenfield Setup (Day-1 Guardrails)
Read [guards-and-workflows.md](./references/guards-and-workflows.md#part-1-greenfield-bootstrap) and install strict TS, structural ESLint errors (never soft `warn` for boundaries/file caps), `knip`, `verify:guards`, `verify:all`, CI, and a lean **Rule -> Enforcer Table** in `AGENTS.md`. Prove every new guard fails on a real violation.

### Mode B: Brownfield Cleanup (Safe 4-Phase Sequence)
Read [guards-and-workflows.md](./references/guards-and-workflows.md#part-2-brownfield-cleanup-sequence) and execute strictly in order:
1. **Freeze New Slop (Tier 2):** Lock existing God-files (`>= 1000L`) at current line counts, cap new files (`<= 500–600L` hard error), ratchet `useEffect` / `console.log`, and wire `knip` + CI.
2. **Confirm Verification Harness (Tier 3):** Ensure `verify:all` + a live smoke check work BEFORE deleting or refactoring code.
3. **Pull Weeds & Prune Prose (Tiers 1 & 4):** Delete confirmed 0-reference dead code in small domain batches, remove legacy v1 paths, strip bad comments/suppressions ([comment-and-prose-rules.md](./references/comment-and-prose-rules.md)), and cut redundant markdown/skills.
4. **Boy-Scout De-Bloat (Tier 1):** Split monoliths into isolated feature folders by real responsibility and lower each file's ratchet ceiling in the same commit.

### Mode C: Recurring Correction Loop (Never Yell Twice)
When a mistake repeats twice, treat it as an environment bug:
1. Identify the root mistake class, not just the single line.
2. Enforce at the strongest tier: Tier 1 API/type redesign -> Tier 2 ESLint/guard (error names the replacement) -> Tier 3 regression test -> Tier 4 prose (last resort).
3. **Prove the check fails** on the bad pattern, fix the code, confirm green, then update the **Rule -> Enforcer Table** and delete redundant prose.

### Mode D: Scaling Agents & Verification Loops
Read [agent-engineering-loops.md](./references/agent-engineering-loops.md) before launching parallel subagents or autonomous workflows: verify the Inner Loop gate, pair every brief with Goal + Done Check, separate writing from skeptical read-only review on high-risk diffs, and climb the Verification Leverage Ladder.

---

## References (One Owner Per Topic)

- [scripts/slop-audit.mjs](./scripts/slop-audit.mjs) — Zero-dependency Poteto Pyramid repo auditor
- [references/guards-and-workflows.md](./references/guards-and-workflows.md) — Greenfield Day-1 templates + Brownfield 4-phase cleanup & unified file-size policy
- [references/agent-engineering-loops.md](./references/agent-engineering-loops.md) — Inner vs. Outer Loop, Dune footgun bans, `/poteto-mode` playbooks, and the 5-rung Verification Leverage Ladder
- [references/comment-and-prose-rules.md](./references/comment-and-prose-rules.md) — Strict comment keep-list, suppression audit, prose pruning, and unslopped technical writing
