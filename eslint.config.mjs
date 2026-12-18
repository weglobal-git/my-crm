import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    rules: {
      "@next/next/no-img-element": "off",
    },
  },
  // Tier-2 Structural Guardrail: pure core modules must never import server-only
  {
    files: ["src/lib/plan/core/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "server-only",
              message:
                "src/lib/plan/core/* must stay pure PrismaClient for standalone CLI scripts and unit tests. Keep server-only in route handlers or adapters.",
            },
          ],
        },
      ],
    },
  },
  // Tier-2 Structural Guardrail: forbid full-page pipeline cache wipes in Server Actions
  {
    files: ["src/lib/actions/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector:
            "CallExpression[callee.name='revalidatePath'][arguments.0.value='/pipeline']",
          message:
            "Never call revalidatePath('/pipeline') in Server Actions. Use granular SWR/Pusher sync per AGENTS.md.",
        },
      ],
    },
  },
  // Tier-2 Structural Guardrail: prevent v1 ExportImporterLead split-brain in /plan API routes
  {
    files: ["src/app/api/plan/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector: "MemberExpression[property.name='exportImporterLead']",
          message:
            "Legacy ExportImporterLead (v1) is forbidden in /plan API routes. Use Schema v2.1 ExportEntity via resolveOrCreateEntity() instead.",
        },
      ],
    },
  },
  // Tier-2 Hygiene Guardrail: block console.log across all non-test src/ runtime modules
  {
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["**/*.test.{ts,tsx}", "**/*.spec.{ts,tsx}"],
    rules: {
      "no-console": ["error", { allow: ["warn", "error", "info"] }],
    },
  },
  // Tier-2 Hygiene Guardrail: stricter no-console in /plan runtime modules
  {
    files: [
      "src/app/plan/**/*.{ts,tsx}",
      "src/app/api/plan/**/*.{ts,tsx}",
      "src/components/plan/**/*.{ts,tsx}",
      "src/lib/plan/**/*.{ts,tsx}",
    ],
    ignores: ["**/*.test.{ts,tsx}", "**/*.spec.{ts,tsx}"],
    rules: {
      "no-console": ["error", { allow: ["warn", "error"] }],
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    "scratch/**",
    ".agents/**",
    "archive/**",
    ".export-agent-tmp/**",
    ".codex-network-proxy.cjs",
  ]),
]);

export default eslintConfig;
