import { NextResponse } from "next/server";
import { requirePlanAdmin } from "@/lib/plan/auth";
import { getCachedExportPlanSnapshot } from "@/lib/plan/plan-snapshot-cache";
import type { MarketPlatform } from "@/lib/plan/constants";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    await requirePlanAdmin();
    const { searchParams } = new URL(request.url);
    const yearParam = searchParams.get("year");
    const monthParam = searchParams.get("month");
    const hsCode = searchParams.get("hs") || "ALL";
    const country = searchParams.get("country") || null;
    const platform = (searchParams.get("platform") || "ALL") as MarketPlatform;
    const productId = searchParams.get("productId") || null;

    const snapshot = await getCachedExportPlanSnapshot({
      year: yearParam ? parseInt(yearParam, 10) : undefined,
      month: monthParam ? parseInt(monthParam, 10) : undefined,
      hsCode,
      country,
      platform,
      productId,
    });

    return NextResponse.json(snapshot);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Server error";
    const status = msg.includes("Forbidden") ? 403 : msg.includes("Unauthorized") ? 401 : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}
