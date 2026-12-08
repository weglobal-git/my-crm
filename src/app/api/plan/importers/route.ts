import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { requirePlanAdmin } from "@/lib/plan/auth";
import {
  discoverTradeDistributorsViaSerpApi,
  fetchBillOfLadingApiImporters,
  searchGooglePlacesDistributors,
  syncApifyRegistryImporters,
  syncFinlandPrhImporters,
  syncFranceInseeImporters,
  syncMalaysiaNpraImporters,
  syncNorwayBrregImporters,
  syncSingaporeHsaImporters,
  syncThaiMocExporters,
  syncUkCompaniesHouseImporters,
} from "@/lib/plan/importer-connectors";
import { importCustomsBlCsv, normalizeBlSourceProvider } from "@/lib/plan/core/bl-importer";
import { qualifyImporterLead } from "@/lib/plan/importer-qualifier";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    await requirePlanAdmin();
    const body = (await request.json()) as {
      action?: string;
      countryCode?: string;
      originCountry?: string;
      hsCode?: string;
      keyword?: string;
      csvText?: string;
      provider?: string;
      dryRun?: boolean;
    };

    switch (body.action) {
      case "SG_HSA": {
        const res = await syncSingaporeHsaImporters();
        return NextResponse.json({ success: true, action: "SG_HSA", ...res });
      }
      case "MY_NPRA": {
        const res = await syncMalaysiaNpraImporters();
        return NextResponse.json({ success: true, action: "MY_NPRA", ...res });
      }
      case "UK_CH": {
        const res = await syncUkCompaniesHouseImporters();
        return NextResponse.json({ success: true, action: "UK_CH", ...res });
      }
      case "FR_INSEE": {
        const res = await syncFranceInseeImporters();
        return NextResponse.json({ success: true, action: "FR_INSEE", ...res });
      }
      case "NO_BRREG": {
        const res = await syncNorwayBrregImporters();
        return NextResponse.json({ success: true, action: "NO_BRREG", ...res });
      }
      case "FI_PRH": {
        const res = await syncFinlandPrhImporters();
        return NextResponse.json({ success: true, action: "FI_PRH", ...res });
      }
      case "ID_BPOM": {
        const res = await syncApifyRegistryImporters({ countryCode: "ID", keyword: body.keyword });
        return NextResponse.json({ success: true, action: "ID_BPOM", ...res });
      }
      case "NG_NAFDAC": {
        const res = await syncApifyRegistryImporters({ countryCode: "NG", keyword: body.keyword });
        return NextResponse.json({ success: true, action: "NG_NAFDAC", ...res });
      }
      case "QUALIFY_TOP": {
        const code = body.countryCode?.trim().toUpperCase();
        const leads = await prisma.exportImporterLead.findMany({
          where: {
            ...(code ? { countryCode: code } : {}),
            source: { not: "ECOM_SELLER" },
          },
          orderBy: [{ shipmentCount: "desc" }, { updatedAt: "desc" }],
          take: 30,
        });
        const pending = leads
          .filter((l) => {
            const ai = l.aiAnalysisJson as Record<string, unknown> | null;
            return !ai?.qualification;
          })
          .sort((a, b) => (b.website ? 1 : 0) - (a.website ? 1 : 0))
          .slice(0, 5);
        let qualifiedCount = 0;
        for (const lead of pending) {
          try {
            await qualifyImporterLead(lead.id);
            qualifiedCount++;
          } catch {
            // Skip single lead failure
          }
        }
        return NextResponse.json({
          success: true,
          action: "QUALIFY_TOP",
          imported: qualifiedCount,
          qualifiedCount,
        });
      }
      case "TH_MOC": {
        const res = await syncThaiMocExporters(body.keyword || "cosmetic");
        return NextResponse.json({ success: true, action: "TH_MOC", ...res });
      }
      case "SERP_DISTRIBUTOR": {
        if (!body.countryCode) {
          return NextResponse.json({ error: "Select a country first to discover distributors." }, { status: 400 });
        }
        const res = await discoverTradeDistributorsViaSerpApi({
          countryCode: body.countryCode,
          hsCode: body.hsCode,
        });
        return NextResponse.json({ success: true, action: "SERP_DISTRIBUTOR", ...res });
      }
      case "GOOGLE_PLACES": {
        if (!body.countryCode) {
          return NextResponse.json({ error: "Select a country first to search distributors." }, { status: 400 });
        }
        const res = await searchGooglePlacesDistributors({
          countryCode: body.countryCode,
          hsCode: body.hsCode,
          keyword: body.keyword,
        });
        return NextResponse.json({ success: true, action: "GOOGLE_PLACES", ...res });
      }
      case "BL_API": {
        if (!body.countryCode) {
          return NextResponse.json({ error: "Select a country first to fetch B/L shipments." }, { status: 400 });
        }
        const res = await fetchBillOfLadingApiImporters({
          countryCode: body.countryCode,
          hsCode: body.hsCode || "3305",
        });
        return NextResponse.json({ success: true, action: "BL_API", ...res });
      }
      case "BL_CSV": {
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
            ? body.hsCode.trim()
            : undefined;
        const res = await importCustomsBlCsv(prisma, {
          csvText: body.csvText,
          provider,
          countryCode: defaultCountry,
          originCountry: body.originCountry?.trim().toUpperCase() || undefined,
          hsCode: defaultHs,
          dryRun: body.dryRun === true,
        });
        return NextResponse.json({
          success: true,
          action: "BL_CSV",
          imported: res.resolvedEntitiesCount,
          rawRows: res.totalRows,
          ...res,
        });
      }
      default:
        return NextResponse.json({ error: "Unsupported importer action" }, { status: 400 });
    }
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
