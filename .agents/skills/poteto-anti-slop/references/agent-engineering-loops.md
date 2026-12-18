# Agent Engineering Loops, Environment Design & Verification (`@poteto` / `pstack`)

Operational practices from Lauren Tan's (`@poteto`) *All Code Is Slop (Except Mine)* (AI Engineer CODE 2026), *Syntax #1064: Stop writing markdown for your AI*, `poteto.fyi`, and `pstack` (`/poteto-mode`).

---

## 1. Trust First, Then Parallel (Inner Loop vs. Outer Loop)

Velocity is a byproduct of trust, never of spawning more agents.

- **Inner Loop (Local Correctness):** One agent receives Goal + Done Check, edits code, passes Tiers 1–3 locally, and proves runtime behavior.
- **Outer Loop (Scale & Automation):** Parallel subagents, cloud workers, automated fuzzers, and alert-to-PR pipelines.

**Rule:** Never scale the Outer Loop while the Inner Loop still produces slop. Automating a messy inner loop multiplies unverified PRs and makes Tier-5 human review the bottleneck.

### Readiness Gate Before Parallelizing Agents
1. One command (`verify:all`) checks types, boundaries, lints, dead code, and core behavior deterministically.
2. Agents can execute a real verification harness (CLI, integration test, or live browser check) without hand-holding.
3. Every parallel worker owns an isolated branch/folder/slice with zero overlapping edits.

---

## 2. Environment Design Over Bigger Prompts (The "Dune" Pattern)

Agents imitate nearby code far more reliably than they obey `AGENTS.md`:

- **Ban Footgun APIs in Product Code:** Primitives requiring subtle mental models (raw React `useEffect`, direct cross-layer imports, untyped raw config/secret writes) get misused and copied everywhere. Restrict footguns to narrow framework internals and enforce the ban at Tier 2 with an error naming the approved wrapper.
- **Context in File Names & Isolated Feature Folders:** Encode ownership in directory boundaries and self-describing file names instead of sprawling markdown. Agents naturally take shortcuts by editing already-open files; isolated folders limit blast radius and keep context self-contained.
- **Clean Garden:** One leftover hack or legacy v1 path teaches future agents that hacks are accepted house style. Pull weeds immediately instead of warning against them in prose.

---

## 3. Verification-First Playbooks (`/poteto-mode` Loops)

A green build or passing mock test proves only that code compiles or mocks agree—never that user-facing behavior works.

- **Goal + Done Check Contract:** Define the observable proof of completion before writing code.
- **Reproduce-First Bug Loop:**
  1. Reproduce the failure visibly first (failing test, CLI trace, or live UI repro).
  2. Test root-cause hypotheses before editing.
  3. Apply the minimal structural fix.
  4. Re-run the exact same reproduction check to prove the failure is gone.
- **Skeptical Separation:** For non-trivial changes, compare competing designs before coding (`arena` / `architect`) and run a separate read-only audit pass (`comment-sicko` / verification review) to catch slop comments, suppressions, and regressions instead of letting the author grade its own homework.

---

## 4. Verification Leverage Ladder (Tier 3 Depth)

Match verification depth to blast radius:

| Rung | Mechanism | Catches |
| --- | --- | --- |
| **1. Static** | Strict TS, discriminated unions, ESLint boundaries, ratchets | Impossible states, forbidden imports, regressions in debt |
| **2. Behavioral** | Fast unit & integration tests against real domain code | Business logic, auth/RBAC, parsers, rollback concurrency |
| **3. Live App Harness** | Running app checks (HTTP/CLI/Playwright/DevTools, 0 console errors) | Broken routes, hydration/runtime bugs, cache desyncs |
| **4. Automated Fuzzing** | Randomized inputs & post-build app-crawling fuzzers | Edge-case crashes, UI dead ends, unhandled states |
| **5. Formal / Invariants** | Exhaustive state-machine tests or formal specs (e.g., TLA+) | Distributed locks, multi-user races, ledger/workflow invariants |
