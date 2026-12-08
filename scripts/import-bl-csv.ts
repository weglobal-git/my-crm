/**
 * CLI: Universal Chunked Customs Bill of Lading (B/L) CSV Importer (Milestone DB-3).
 *
 * Usage:
 *   npm run export-job:import-bl -- --file /path/to/seair.csv --provider SEAIR_CSV [--country PH] [--origin TH] [--hs 330499] [--dry-run]
 *
 * Supported providers:
 *   SEAIR_CSV | BILLOFLADING_CSV | EXIMNEXT_CSV | VOLZA_API | TRADEORBIT_CSV | IMPORTYETI
 */

import fs from "node:fs";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import {
  BL_SOURCE_PROVIDERS,
  importCustomsBlCsv,
  normalizeBlSourceProvider,
} from "../src/lib/plan/core/bl-importer";

function parseCliFlags(argv: string[]): Record<string, string> {
  const flags: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (!token.startsWith("--")) continue;
    const eqIdx = token.indexOf("=");
    if (eqIdx !== -1) {
      flags[token.slice(2, eqIdx)] = token.slice(eqIdx + 1);
    } else {
      const next = argv[i + 1];
      if (next && !next.startsWith("--")) {
        flags[token.slice(2)] = next;
        i += 1;
      } else {
        flags[token.slice(2)] = "true";
      }
    }
  }
  return flags;
}

async function main(): Promise<void> {
  const flags = parseCliFlags(process.argv.slice(2));
  const filePath = flags.file;
  const providerRaw = flags.provider;

  if (!filePath || !providerRaw) {
    console.error(
      `Usage: import-bl-csv.ts --file <path> --provider ${BL_SOURCE_PROVIDERS.join("|")} [--country XX] [--origin TH] [--hs 330499] [--dry-run]`
    );
    process.exit(1);
  }

  const resolvedPath = path.resolve(filePath);
  if (!fs.existsSync(resolvedPath) || !fs.statSync(resolvedPath).isFile()) {
    console.error(`File not found: ${resolvedPath}`);
    process.exit(1);
  }

  const provider = normalizeBlSourceProvider(providerRaw);
  const csvText = fs.readFileSync(resolvedPath, "utf8");
  const dryRun = flags["dry-run"] === "true" || flags.dryRun === "true";

  const prisma = new PrismaClient();
  try {
    const result = await importCustomsBlCsv(prisma, {
      csvText,
      provider,
      countryCode: flags.country ?? null,
      originCountry: flags.origin ?? "TH",
      hsCode: flags.hs ?? null,
      dryRun,
    });
    console.log(JSON.stringify(result, null, 2));
  } finally {
    await prisma.$disconnect();
  }
}

const isDirectExecution =
  typeof process !== "undefined" &&
  process.argv[1] &&
  process.argv[1].endsWith("import-bl-csv.ts");

if (isDirectExecution) {
  main().catch((err) => {
    console.error(
      JSON.stringify({
        error: err instanceof Error ? err.message : String(err),
      })
    );
    process.exit(1);
  });
}
