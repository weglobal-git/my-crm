import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { invalidateCrmExportPlanTags } from "@/lib/cache/crm-cache";
import { requirePlanAdmin } from "@/lib/plan/auth";
import { importCustomsBlCsv, normalizeBlSourceProvider } from "@/lib/plan/core/bl-importer";
import { runCountryEnrichmentPipeline } from "@/lib/plan/country-enrichment-runner";

export const dynamic = "force-dynamic";

const DEFAULT_COUNTRY_BY_ACTION: Record<string, string> = {
  SG_HSA: "SG",
  MY_NPRA: "MY",
  UK_CH: "GB",
  FR_INSEE: "FR",
  NO_BRREG: "NO",
  FI_PRH: "FI",
  ID_BPOM: "ID",
  NG_NAFDAC: "NG",
  TH_MOC: "TH",
};

const SUPPORTED_PIPELINE_ACTIONS = new Set([
  "AUTO_ENRICH",
  "GOOGLE_PLACES",
  "QUALIFY_TOP",
  "SG_HSA",
  "MY_NPRA",
  "UK_CH",
  "FR_INSEE",
  "NO_BRREG",
  "FI_PRH",
  "ID_BPOM",
  "NG_NAFDAC",
  "TH_MOC",
  "SERP_DISTRIBUTOR",
  "BL_API",
]);

export async function POST(request: Request) {
  try {
    await requirePlanAdmin();
    const body = (await request.json()) as {
      action?: string;
      countryCode?: string;
      govAction?: string | null;
      originCountry?: string;
      hsCode?: string;
      keyword?: string;
      csvText?: string;
      provider?: string;
      dryRun?: boolean;
    };

    if (body.action === "BL_CSV") {
      if (!body.csvText?.trim()) {
        return NextResponse.json({ error: "csvText is required" }, { status: 400 });
      }
      const provider = normalizeBlSourceProvider(body.provider);
      const defaultCountry =
        body.countryCode && body.countryCode.trim().toUpperCase() !== "AUTO"
          ? body.countryCode.trim().toUpperCase()
          : undefined;
      const defaultHs =
        body.hsCode && body.hsCode.trim().toUpperCase() !== "ALL"
          ? body.hsCode.trim().toUpperCase()
          : undefined;
      const res = await importCustomsBlCsv(prisma, {
        csvText: body.csvText,
        provider,
        countryCode: defaultCountry,
        originCountry: body.originCountry?.trim().toUpperCase() || undefined,
        hsCode: defaultHs,
        dryRun: body.dryRun === true,
      });
      if (!body.dryRun) {
        invalidateCrmExportPlanTags();
      }
      return NextResponse.json({
        success: true,
        action: "BL_CSV",
        imported: res.resolvedEntitiesCount,
        rawRows: res.totalRows,
        ...res,
      });
    }

    if (!body.action || !SUPPORTED_PIPELINE_ACTIONS.has(body.action)) {
      return NextResponse.json({ error: "Unsupported importer action" }, { status: 400 });
    }

    const resolvedCountry =
      body.countryCode?.trim().toUpperCase() || DEFAULT_COUNTRY_BY_ACTION[body.action];
    if (!resolvedCountry) {
      return NextResponse.json(
        { error: "Select a country first to run this action." },
        { status: 400 }
      );
    }

    const { report, imported, qualifiedCount } = await runCountryEnrichmentPipeline({
      action: body.action,
      countryCode: resolvedCountry,
      hsCode: body.hsCode,
      keyword: body.keyword,
      govAction: body.govAction,
    });

    invalidateCrmExportPlanTags();
    return NextResponse.json({
      success: report.overallStatus !== "ERROR",
      action: body.action,
      imported,
      qualifiedCount,
      report,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Importer fetch failed";
    const status = msg.includes("Forbidden")
      ? 403
      : msg.includes("Unauthorized")
        ? 401
        : msg.includes("not configured") ||
            msg.includes("Select a country") ||
            msg.includes("Unsupported B/L provider")
          ? 400
          : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}
