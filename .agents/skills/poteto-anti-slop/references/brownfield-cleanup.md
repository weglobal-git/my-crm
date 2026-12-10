# Brownfield Cleanup & Ratchet Playbook (Existing Repositories)

Never attempt a risky big-bang rewrite of a mature repo. Follow this 4-phase sequence so quality improves monotonically with zero regressions.

## Phase 1: Install Tier-2 Ratchets Before Deleting Anything

1. Run `node ~/.gemini/config/skills/poteto-anti-slop/scripts/slop-audit.mjs .` and save the baseline counts.
2. Add missing `typecheck`, `lint`, `verify:guards`, and `verify:all` scripts in `package.json`.
3. Add **ratchet checks** in `scripts/verify-repo-guards.mjs` for existing debt so the codebase cannot get worse while you clean it:
   - Lock current God-files (`>= 800` lines) with a per-file line ceiling (`{ "src/big/File.tsx": 1999 }`) so agents must extract modules instead of bloating them further.
   - Cap new files at `<= 500` lines (excluding generated/data files).
   - Encode the repo's top 3–5 recurring mistakes (banned classes, forbidden imports, legacy table writes, forbidden `revalidatePath` calls).
4. **Prove every new guard works:** Test each check against a real violation (or unit test) to confirm it fails with a message naming the approved replacement.

## Phase 2: Pull Confirmed Weeds (Dead Code & Legacy Splits)

1. For JS/TS repos, run `npx knip` alongside `slop-audit.mjs` candidate dead files.
2. Before deleting any candidate file, verify 0 references across:
   - Static imports, dynamic `import()`, string paths, `next.config.*`, `package.json`, `scripts/`, and tests.
   - Framework conventions (`app/**/page.tsx`, `layout.tsx`, `route.ts`, `middleware.ts`, `proxy.ts`, Storybook/MDX).
3. Delete confirmed dead files in small, domain-scoped batches (e.g., `/plan` first, then `/contact`, then `/pipeline`).
4. **Migrate-Then-Delete Legacy Layers:** When v1 and v2 APIs/tables coexist (e.g., legacy table + new Knowledge Graph), migrate remaining callers and delete the v1 write path in the same wave so future agents never resurrect split-brain bugs.
5. Run `npm run verify:all` after every batch.

## Phase 3: Prune Comment & Prose Bloat

1. Audit agent-facing markdown (`AGENTS.md`, `.agents/**`, `.cursor/**`, `plans/**`, `docs/**`) using [comment-and-prose-rules.md](./comment-and-prose-rules.md).
2. Delete every prose rule now enforced by Tier-2 checks (avoid keeping duplicate text next to a lint rule).
3. Move completed historical plans into an `archive/` folder (or delete if captured in git history) so grep/context searches stop surfacing outdated specs.
4. Run a targeted comment & suppression sweep on touched files (`eslint-disable`, `@ts-ignore`, commented-out blocks, workaround sermons).

## Phase 4: Boy-Scout Refactoring for God-Files & `useEffect` Hotspots

Only refactor monoliths when working in that area or in dedicated cleanup slices:
- Split by real responsibility boundaries (pure domain logic -> `core/`, data DTO/mapping, UI drawer tabs/modals), never by arbitrary line splitting.
- Replace state-syncing `useEffect` chains with derived render values, event handlers, or key-based resets (React 19 standard).
- Lower the file's ratchet ceiling in `verify-repo-guards.mjs` in the same change so the win is locked permanently.
- Attach concrete evidence to every cleanup report: before/after LOC, deleted files, test pass counts, and live UI/runtime check results.
