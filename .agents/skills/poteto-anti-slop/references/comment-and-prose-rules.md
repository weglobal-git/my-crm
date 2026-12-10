# Comment Hygiene, Suppression Audit & Prose Pruning Rules

Distilled from Lauren Tan's `pstack` (`comment-sicko`, `no-comments`, `no-prose`, `correct`, and `unslop`).

## 1. Strict Comment Keep-List (Everything Else Dies)

Delete narration comments (`// increment counter`), decorative banners (`// ======`), commented-out code corpses, and workaround apologies (`// IMPORTANT: do not remove, fine for now`).

A comment survives ONLY if it matches one of these 5 exceptions:

1. **Legal or license headers.**
2. **External constraint:** Non-obvious behavior forced by an external vendor, browser, OS, protocol, or third-party library we cannot reshape (proven true today on a live path). Surprises inside *our own* code are NOT an exception — rename, type, or reshape the code instead.
3. **Public API contract docs:** Concise docstrings on exported library functions/types that define behavior not visible in the TypeScript signature.
4. **Issue / RFC / Spec links** explaining a business or protocol constraint code cannot express.
5. **Style-only formatter directives** (e.g., `// prettier-ignore`) where the rule is purely stylistic.

When uncertain whether a keep clause applies, delete the comment.

## 2. Lint & Type Suppression Audit

Treat every `eslint-disable`, `@ts-ignore`, `@ts-expect-error`, and `# type: ignore` as guilty until proven innocent:

- Look up the suppressed rule.
- If it guards **correctness, type safety, reactivity, or security** (e.g., `react-hooks/set-state-in-effect`, `no-explicit-any`, SSRF/auth checks): remove the suppression and fix the root cause.
- If a genuine rare exception must stay, require an inline reason plus an expiry/tracking link.

## 3. Prose Classification & Pruning (`AGENTS.md`, Skills, Plans)

Classify every claim in agent-facing markdown into one of three buckets:

| Bucket | Action |
| --- | --- |
| **Restates code, types, or existing lints** | **Delete immediately.** Duplicating code in prose rots fast and wastes context. |
| **Mechanically enforceable** (naming, forbidden imports, banned CSS classes, file size, required script calls) | **Promote to Tier 2** (type, ESLint rule, or guard script). Verify the check fails on a real violation, then **delete the prose**. |
| **Irreducible judgment call** (product tradeoffs, tone, operational/security policy not yet automated) | **Keep concisely** in an on-demand skill or a short **Rule -> Enforcer Table**. Never delete an active security/data-safety rule until enforcing code exists and passes. |

## 4. Unslopped Technical Prose Checklist

Apply to PR descriptions, docs, reports, and user replies:

- State the goal, decision, and measured facts directly.
- Cut filler AI vocabulary (`delve`, `pivotal`, `landscape`, `vibrant`, `testament`, `underscore`, `foster`, `crucial`, `leverage` when plain verbs work).
- Prefer `"is"` / `"has"` over `"serves as"` / `"stands as"` / `"boasts"`.
- Delete trailing `"-ing"` clauses that add no fact (`"...ensuring seamless scalability"`).
- Avoid forced rules-of-three and `"not just X, but Y"` framing.
- Name every number's exact scope and measurement source; never invent savings or percentages.
