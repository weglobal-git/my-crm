# Greenfield Bootstrap & Brownfield Cleanup Playbook

Unified Tier-1/Tier-2 guardrail policy and lifecycle templates (zero conflicting thresholds).

## Unified File-Size & Hygiene Policy

- **New non-test code files:** Hard cap `<= 500` lines (`<= 600` in large legacy repos during transition), enforced as an **error** (never a soft ESLint `warn`). Exclude generated/static data modules and test files.
- **Existing Brownfield God-files (`>= 1000` lines):** Lock every monolith at its **exact current line count** in `scripts/verify-repo-guards.mjs`. Every refactor lowers the ceiling in the same commit.
- **Static error messages:** Every custom lint/guard failure MUST name the approved replacement file, hook, or API so an agent fixes it in one turn.

---

## Part 1: Greenfield Bootstrap

### 1. Strict TypeScript (`tsconfig.json`)
Enable `"strict": true`, `"noEmit": true`, `"noImplicitOverride": true`, `"noFallthroughCasesInSwitch": true`. Prefer discriminated unions and branded types so invalid states do not compile.

### 2. Structural ESLint (`eslint.config.mjs`)
```js
{
  ignores: ["**/*.test.{ts,tsx}", "**/*.spec.{ts,tsx}"],
  rules: {
    "no-console": ["error", { allow: ["warn", "error"] }],
    "max-lines": ["error", { max: 500, skipBlankLines: true, skipComments: true }],
  },
},
{
  files: ["src/lib/**/core/**/*.{ts,tsx}"],
  rules: {
    "no-restricted-imports": [
      "error",
      {
        paths: [
          {
            name: "server-only",
            message: "Core modules must stay pure for CLI/tests. Keep server-only in route handlers or adapters.",
          },
        ],
      },
    ],
  },
}
```

### 3. Single-Command Verification (`package.json`)
```json
{
  "scripts": {
    "typecheck": "tsc --noEmit",
    "lint": "eslint .",
    "check:dead-code": "knip",
    "verify:guards": "node scripts/verify-repo-guards.mjs",
    "verify:all": "npm run typecheck && npm run lint && npm run verify:guards && npm test"
  }
}
```

### 4. Lean Root `AGENTS.md` (Rule -> Enforcer Table)
Keep root instructions short and point every rule to its mechanical enforcer. Delete a prose row once Tier-1 architecture makes the mistake impossible.

---

## Part 2: Brownfield Cleanup Sequence

Never attempt a big-bang rewrite. Improve monotonically in 4 strict phases:

### Phase 1: Freeze New Slop (Tier 2 Ratchets + CI)
1. Run `node .agents/skills/poteto-anti-slop/scripts/slop-audit.mjs .` and save the baseline.
2. Lock **all** existing non-test monoliths (`>= 1000` lines) in `GOD_FILE_LINE_CEILINGS` and cap new files across `src/`.
3. Ratchet repo-wide `console.log`, raw `useEffect()`, and encode top 3–5 recurring mistakes (footgun APIs, legacy table writes, model ID typos, forbidden imports).
4. Add `knip` (`check:dead-code`), CI workflow running verification, and fast pre-commit guard hooks.
5. **Prove every guard fails** on a real violation via unit tests (`verify-repo-guards.test.*`).

### Phase 2: Confirm Verification Harness (Tier 3 Gate)
Before deleting files or splitting monoliths, verify that `verify:all` runs reliably AND add a minimal live smoke check (Rung 3: critical pages return HTTP 200 with 0 console errors) so deletions/refactors cannot silently break runtime flows.

### Phase 3: Pull Confirmed Weeds & Prune Prose (Tiers 1 & 4)
1. Cross-check `npx knip` + `slop-audit.mjs` dead-file candidates with `grep` across routes, dynamic imports, scripts, and config files. Never delete framework conventions (`page.tsx`, `layout.tsx`, `route.ts`, `middleware.ts`, `proxy.ts`).
2. Delete confirmed dead files and retired legacy v1 paths in small, domain-scoped batches; re-run `verify:all` after every batch.
3. Audit comments, suppressions, and prose bloat per [comment-and-prose-rules.md](./comment-and-prose-rules.md): remove duplicate/unused skills, archive finished plans, and drop prose rules already enforced at Tier 2.

### Phase 4: Boy-Scout De-Bloating (Isolated Feature Folders)
Refactor monoliths only when working in that domain or in focused cleanup slices:
- Split by real responsibility into **isolated feature folders** (pure logic -> `core/`, data/DTOs, UI drawer subcomponents), never arbitrary line chopping into flat mega-folders.
- Replace state-syncing `useEffect()` chains with derived render state, event handlers, or key-based resets.
- **Lower the file's ratchet ceiling in `verify-repo-guards.mjs` in the same commit** so gains are permanent.
