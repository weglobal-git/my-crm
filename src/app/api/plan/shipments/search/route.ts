import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { requirePlanAdmin } from "@/lib/plan/auth";
import { searchCustomsShipments } from "@/lib/plan/core/bl-importer";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    await requirePlanAdmin();
    const { searchParams } = new URL(request.url);

    const rawQuery = searchParams.get("q") ?? searchParams.get("query");
    const rawCountry = searchParams.get("country") ?? searchParams.get("countryCode");
    const rawOrigin = searchParams.get("origin") ?? searchParams.get("originCountry");
    const rawHs =
      searchParams.get("hs") ?? searchParams.get("hsCode") ?? searchParams.get("hsCode6");
    const rawExporter = searchParams.get("exporter") ?? searchParams.get("exporterQuery");
    const rawEntityId = searchParams.get("importerEntityId") ?? searchParams.get("entityId");
    const rawIncludeDupes = searchParams.get("includeDuplicates");
    const rawLimit = searchParams.get("limit");

    const query = rawQuery?.trim() || null;
    const countryCode =
      rawCountry && rawCountry.trim().toUpperCase() !== "ALL"
        ? rawCountry.trim().toUpperCase()
        : null;
    const originCountry =
      rawOrigin && rawOrigin.trim().toUpperCase() !== "ALL"
        ? rawOrigin.trim().toUpperCase()
        : null;
    const hsCode6 =
      rawHs && rawHs.trim().toUpperCase() !== "ALL" ? rawHs.trim() : null;
    const exporterQuery = rawExporter?.trim() || null;
    const importerEntityId = rawEntityId?.trim() || null;
    const includeDuplicates = rawIncludeDupes === "true" || rawIncludeDupes === "1";

    let limit = 30;
    if (rawLimit !== null && rawLimit.trim() !== "") {
      const parsed = Number.parseInt(rawLimit, 10);
      if (Number.isFinite(parsed) && parsed > 0) {
        limit = Math.min(100, Math.max(1, parsed));
      }
    }

    const shipments = await searchCustomsShipments(prisma, {
      query,
      countryCode,
      originCountry,
      hsCode6,
      exporterQuery,
      importerEntityId,
      includeDuplicates,
      limit,
    });

    return NextResponse.json({
      success: true,
      count: shipments.length,
      filters: {
        q: query,
        country: countryCode,
        origin: originCountry,
        hs: hsCode6,
        exporter: exporterQuery,
        importerEntityId,
        includeDuplicates,
        limit,
      },
      shipments,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Shipment search failed";
    const status = msg.includes("Forbidden")
      ? 403
      : msg.includes("Unauthorized")
        ? 401
        : msg.includes("Invalid")
          ? 400
          : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}
