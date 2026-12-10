# Greenfield Anti-Slop Bootstrap (Day-1 Setup)

Apply these foundations before writing product features so agents stay clean from commit #1.

## 1. Strict TypeScript Baseline (`tsconfig.json`)

```json
{
  "compilerOptions": {
    "strict": true,
    "noEmit": true,
    "noImplicitOverride": true,
    "noFallthroughCasesInSwitch": true
  }
}
```

Prefer discriminated unions and branded types over loose strings/booleans so illegal states do not compile.

## 2. Structural ESLint Guardrails (`eslint.config.mjs`)

Every error message MUST name the approved replacement file, hook, or API so an agent fixes it in one turn without guessing:

```js
// Add as an extra block inside eslint.config.mjs
{
  rules: {
    "no-console": ["error", { allow: ["warn", "error"] }],
    "max-lines": ["warn", { max: 500, skipBlankLines: true, skipComments: true }],
  },
},
{
  // Example: keep pure core modules free of framework/server-only imports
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

## 3. Single-Command Verification (`package.json`)

Always provide a single deterministic command every agent runs before declaring done:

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

## 4. Minimal `scripts/verify-repo-guards.mjs` Template

Encode project-specific design/architecture invariants that ESLint does not natively cover (e.g., design-system bans, language-only UI checks, forbidden legacy table calls, line-count ratchets):

```js
import fs from "node:fs";
import path from "node:path";

const failures = [];
// Example: ban box shadows inside a flat design-system directory
// Walk target dirs, push clear "file:line - violation -> use X instead" strings into `failures`.

if (failures.length > 0) {
  console.error("Repo guard failures:\n" + failures.join("\n"));
  process.exit(1);
}
console.log("REPO_GUARDS_OK");
```

## 5. Lean Root `AGENTS.md` (Rule -> Enforcer Table)

Keep root instructions short and tie every rule to its mechanical enforcer. Drop a prose row as soon as the architecture makes the mistake impossible.

```markdown
# Repo Guardrails

Run `npm run verify:all` before ending any code task.

| Invariant | Enforced By |
| --- | --- |
| Strict types & zero `@ts-ignore` | `npm run typecheck` |
| Module boundaries & no `console.log` | `npm run lint` |
| Zero dead files / unused exports | `npm run check:dead-code` |
| Design system & domain invariants | `npm run verify:guards` |
| User-facing behavior & regressions | `npm test` + live evidence |
```
