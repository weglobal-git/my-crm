import { NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import { aiGateway } from "@/lib/ai/gateway";
import { invalidateCrmExportPlanTags } from "@/lib/cache/crm-cache";
import { requirePlanAdmin } from "@/lib/plan/auth";
import { getResolvedExportApiSecrets } from "@/lib/plan/config";
import {
  buildFinancialPdfExtractionPrompt,
  convertToUsd,
  normalizeCurrencyCode,
  serializeEntityFinancialProfile,
  type FinancialConfidenceLevel,
  type FinancialHistoryPayload,
  type FinancialYearEntry,
} from "@/lib/plan/core/financial-profile";
import { fetchSouthKoreaOpenDartFinancials } from "@/lib/plan/core/kr-gov-sync";
import { fetchSingleEntityGovFinancials } from "@/lib/plan/core/top30-gov-sync";
import { resolveImporterEntityById } from "@/lib/plan/plan-snapshot";

export const dynamic = "force-dynamic";

const MAX_UPLOAD_BYTES = 12 * 1024 * 1024;
const ALLOWED_MIME_TYPES = new Set([
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp",
]);

interface GeminiExtractedFinancials {
  currency: string;
  companyRegistrationNo?: string | null;
  auditorName?: string | null;
  paidUpCapitalLocal?: number | null;
  paidUpCapitalCurrency?: string | null;
  employeeCount?: number | null;
  notes?: string | null;
  years: Array<{
    fiscalYear: number;
    revenueLocal?: number | null;
    netProfitLocal?: number | null;
    totalAssetsLocal?: number | null;
    totalLiabilitiesLocal?: number | null;
    equityLocal?: number | null;
  }>;
}

const FINANCIAL_EXTRACTION_SCHEMA = {
  type: "OBJECT",
  properties: {
    currency: { type: "STRING" },
    companyRegistrationNo: { type: "STRING", nullable: true },
    auditorName: { type: "STRING", nullable: true },
    paidUpCapitalLocal: { type: "NUMBER", nullable: true },
    paidUpCapitalCurrency: { type: "STRING", nullable: true },
    employeeCount: { type: "INTEGER", nullable: true },
    notes: { type: "STRING", nullable: true },
    years: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          fiscalYear: { type: "INTEGER" },
          revenueLocal: { type: "NUMBER", nullable: true },
          netProfitLocal: { type: "NUMBER", nullable: true },
          totalAssetsLocal: { type: "NUMBER", nullable: true },
          totalLiabilitiesLocal: { type: "NUMBER", nullable: true },
          equityLocal: { type: "NUMBER", nullable: true },
        },
        required: ["fiscalYear"],
      },
    },
  },
  required: ["currency", "years"],
};

function defaultFinancialSourceForCountry(countryCode: string): string {
  switch (countryCode.toUpperCase()) {
    case "PH":
      return "PH_SEC_AFS";
    case "MY":
      return "MY_SSM_EINFO";
    case "SG":
      return "SG_ACRA_BIZFILE";
    case "IN":
      return "IN_MCA_TOFLER";
    case "GB":
      return "UK_CH_ACCOUNTS";
    case "KR":
      return "KR_OPENDART";
    case "DE":
      return "DE_UNTERNEHMENSREGISTER";
    case "RU":
      return "RU_FNS_BFO";
    default:
      return "OFFICIAL_FILING_PDF";
  }
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    await requirePlanAdmin();
    const { id } = await context.params;
    const entity = await resolveImporterEntityById(id);
    if (!entity) {
      return NextResponse.json(
        { error: "Importer entity not found" },
        { status: 404 }
      );
    }

    const contentType = request.headers.get("content-type") || "";
    const now = new Date();

    // MODE 1: Official AFS / SSM / ACRA / Credit Report PDF Upload -> Gemini 2.5 Flash Extraction
    if (contentType.includes("multipart/form-data")) {
      const formData = await request.formData();
      const file = formData.get("file");
      const sourceOverride = String(formData.get("source") || "").trim();
      const confidenceOverride = String(formData.get("confidence") || "").trim();

      if (!(file instanceof File)) {
        return NextResponse.json(
          { error: "Please attach a PDF or image financial statement file." },
          { status: 400 }
        );
      }
      if (file.size <= 0 || file.size > MAX_UPLOAD_BYTES) {
        return NextResponse.json(
          { error: "File must be between 1 byte and 12 MB." },
          { status: 400 }
        );
      }

      const mimeType = file.type || "application/pdf";
      if (!ALLOWED_MIME_TYPES.has(mimeType)) {
        return NextResponse.json(
          {
            error:
              "Unsupported file type. Upload a PDF, PNG, JPG, or WEBP financial statement.",
          },
          { status: 400 }
        );
      }

      const secrets = await getResolvedExportApiSecrets();
      if (!secrets.geminiApiKey) {
        return NextResponse.json(
          {
            error:
              "GEMINI_API_KEY is not configured in .env (required for automatic PDF extraction).",
          },
          { status: 400 }
        );
      }

      const bytes = Buffer.from(await file.arrayBuffer());
      const dataBase64 = bytes.toString("base64");
      const adapter = aiGateway.getAdapter("GOOGLE_GEMINI");

      const aiRes = await adapter.generateStructured<GeminiExtractedFinancials>({
        providerKey: "GOOGLE_GEMINI",
        modelId: "gemini-2.5-flash",
        usageFeature: "radar_importer_ai",
        secretKey: secrets.geminiApiKey,
        prompt: buildFinancialPdfExtractionPrompt({
          companyName: entity.canonicalName,
          countryCode: entity.countryCode,
        }),
        inlineParts: [{ mimeType, dataBase64 }],
        schema: FINANCIAL_EXTRACTION_SCHEMA,
        temperature: 0.05,
        maxOutputTokens: 2048,
        timeoutMs: 45_000,
      });

      const extracted = aiRes.data;
      const currency = normalizeCurrencyCode(extracted.currency);
      const years: FinancialYearEntry[] = (extracted.years || [])
        .filter(
          (y) =>
            Number.isFinite(y.fiscalYear) &&
            y.fiscalYear >= 1990 &&
            y.fiscalYear <= 2100
        )
        .map((y) => {
          const rev =
            typeof y.revenueLocal === "number" && Number.isFinite(y.revenueLocal)
              ? y.revenueLocal
              : null;
          return {
            fiscalYear: Math.trunc(y.fiscalYear),
            revenueLocal: rev,
            revenueUsd: convertToUsd(rev, currency),
            netProfitLocal:
              typeof y.netProfitLocal === "number" &&
              Number.isFinite(y.netProfitLocal)
                ? y.netProfitLocal
                : null,
            totalAssetsLocal:
              typeof y.totalAssetsLocal === "number" &&
              Number.isFinite(y.totalAssetsLocal)
                ? y.totalAssetsLocal
                : null,
            totalLiabilitiesLocal:
              typeof y.totalLiabilitiesLocal === "number" &&
              Number.isFinite(y.totalLiabilitiesLocal)
                ? y.totalLiabilitiesLocal
                : null,
            equityLocal:
              typeof y.equityLocal === "number" &&
              Number.isFinite(y.equityLocal)
                ? y.equityLocal
                : null,
            currency,
          };
        })
        .sort((a, b) => b.fiscalYear - a.fiscalYear);

      const latestYear = years[0] ?? null;
      const effectiveConfidence: FinancialConfidenceLevel =
        confidenceOverride === "CREDIT_BUREAU_REPORT"
          ? "CREDIT_BUREAU_REPORT"
          : "AUDITED_GOV_FILING";
      const effectiveSource =
        sourceOverride || defaultFinancialSourceForCountry(entity.countryCode);

      const historyPayload: FinancialHistoryPayload = {
        years,
        auditorName: extracted.auditorName || null,
        filingFileName: file.name,
        companyRegistrationNo: extracted.companyRegistrationNo || null,
        notes: extracted.notes || null,
        extractedAt: now.toISOString(),
      };

      const capLocal =
        typeof extracted.paidUpCapitalLocal === "number" &&
        Number.isFinite(extracted.paidUpCapitalLocal) &&
        extracted.paidUpCapitalLocal > 0
          ? extracted.paidUpCapitalLocal
          : null;
      const empCount =
        typeof extracted.employeeCount === "number" &&
        Number.isFinite(extracted.employeeCount) &&
        extracted.employeeCount > 0
          ? Math.trunc(extracted.employeeCount)
          : null;

      const updated = await prisma.exportEntity.update({
        where: { id: entity.id },
        data: {
          auditedRevenueLocal: latestYear?.revenueLocal ?? null,
          auditedRevenueUsd: latestYear?.revenueUsd ?? null,
          auditedNetProfitLocal: latestYear?.netProfitLocal ?? null,
          auditedTotalAssetsLocal: latestYear?.totalAssetsLocal ?? null,
          auditedEquityLocal: latestYear?.equityLocal ?? null,
          revenueCurrency: latestYear ? currency : null,
          revenueFiscalYear: latestYear?.fiscalYear ?? null,
          financialConfidence: effectiveConfidence,
          financialSource: effectiveSource,
          financialHistoryJson:
            historyPayload as unknown as Prisma.InputJsonValue,
          ...(capLocal !== null
            ? {
                paidUpCapitalLocal: capLocal,
                paidUpCapitalCurrency: normalizeCurrencyCode(
                  extracted.paidUpCapitalCurrency || currency
                ),
              }
            : {}),
          ...(empCount !== null ? { employeeCount: empCount } : {}),
          financialUpdatedAt: now,
        },
      });

      invalidateCrmExportPlanTags();
      return NextResponse.json({
        success: true,
        mode: "UPLOAD_PDF",
        yearsExtracted: years.length,
        financialProfile: serializeEntityFinancialProfile(updated),
      });
    }

    // JSON Modes: FETCH_GOV | MANUAL
    const body = (await request.json().catch(() => ({}))) as {
      mode?: "FETCH_GOV" | "MANUAL";
      fiscalYear?: number | null;
      currency?: string | null;
      revenueLocal?: number | null;
      netProfitLocal?: number | null;
      totalAssetsLocal?: number | null;
      equityLocal?: number | null;
      paidUpCapitalLocal?: number | null;
      employeeCount?: number | null;
      source?: string | null;
      confidence?: FinancialConfidenceLevel | null;
      notes?: string | null;
    };

    if (body.mode === "FETCH_GOV") {
      const res =
        entity.countryCode.toUpperCase() === "KR"
          ? await fetchSouthKoreaOpenDartFinancials(
              prisma,
              entity,
              process.env.KR_OPENDART_API_KEY || null
            )
          : await fetchSingleEntityGovFinancials(prisma, entity, {
              jpGbizToken: process.env.JP_GBIZINFO_API_TOKEN || null,
              ukChApiKey: process.env.UK_COMPANIES_HOUSE_API_KEY || null,
            });
      if (res.updated) {
        invalidateCrmExportPlanTags();
      }
      return NextResponse.json({
        success: true,
        mode: "FETCH_GOV",
        updated: res.updated,
        message: res.message,
        financialProfile: res.financialProfile,
      });
    }

    // MODE 3: MANUAL verified entry
    const currency = normalizeCurrencyCode(body.currency || "USD");
    const fiscalYear =
      typeof body.fiscalYear === "number" &&
      body.fiscalYear >= 1990 &&
      body.fiscalYear <= 2100
        ? Math.trunc(body.fiscalYear)
        : null;
    const revLocal =
      typeof body.revenueLocal === "number" && Number.isFinite(body.revenueLocal)
        ? body.revenueLocal
        : null;
    const revUsd = convertToUsd(revLocal, currency);
    const netLocal =
      typeof body.netProfitLocal === "number" &&
      Number.isFinite(body.netProfitLocal)
        ? body.netProfitLocal
        : null;
    const assetsLocal =
      typeof body.totalAssetsLocal === "number" &&
      Number.isFinite(body.totalAssetsLocal)
        ? body.totalAssetsLocal
        : null;
    const equityLocal =
      typeof body.equityLocal === "number" && Number.isFinite(body.equityLocal)
        ? body.equityLocal
        : null;
    const capLocal =
      typeof body.paidUpCapitalLocal === "number" &&
      Number.isFinite(body.paidUpCapitalLocal)
        ? body.paidUpCapitalLocal
        : null;
    const empCount =
      typeof body.employeeCount === "number" &&
      Number.isFinite(body.employeeCount) &&
      body.employeeCount > 0
        ? Math.trunc(body.employeeCount)
        : null;

    const historyEntry: FinancialYearEntry | null =
      fiscalYear && (revLocal !== null || assetsLocal !== null)
        ? {
            fiscalYear,
            revenueLocal: revLocal,
            revenueUsd: revUsd,
            netProfitLocal: netLocal,
            totalAssetsLocal: assetsLocal,
            totalLiabilitiesLocal: null,
            equityLocal,
            currency,
          }
        : null;

    const historyPayload: FinancialHistoryPayload = {
      years: historyEntry ? [historyEntry] : [],
      notes: body.notes?.trim() || null,
      extractedAt: now.toISOString(),
    };

    const updated = await prisma.exportEntity.update({
      where: { id: entity.id },
      data: {
        auditedRevenueLocal: revLocal,
        auditedRevenueUsd: revUsd,
        auditedNetProfitLocal: netLocal,
        auditedTotalAssetsLocal: assetsLocal,
        auditedEquityLocal: equityLocal,
        revenueCurrency: revLocal !== null || assetsLocal !== null ? currency : null,
        revenueFiscalYear: fiscalYear,
        financialConfidence:
          body.confidence ||
          (revLocal !== null ? "AUDITED_GOV_FILING" : "GOV_REGISTRY_SIGNAL"),
        financialSource:
          body.source?.trim() ||
          defaultFinancialSourceForCountry(entity.countryCode),
        financialHistoryJson:
          historyPayload as unknown as Prisma.InputJsonValue,
        paidUpCapitalLocal: capLocal,
        paidUpCapitalCurrency: capLocal !== null ? currency : null,
        employeeCount: empCount,
        financialUpdatedAt: now,
      },
    });

    invalidateCrmExportPlanTags();
    return NextResponse.json({
      success: true,
      mode: "MANUAL",
      financialProfile: serializeEntityFinancialProfile(updated),
    });
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : "Failed to process financial data";
    const status = msg.includes("Forbidden")
      ? 403
      : msg.includes("Unauthorized")
        ? 401
        : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}
