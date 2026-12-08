import { NextResponse } from "next/server";
import { requirePlanAdmin } from "@/lib/plan/auth";
import { fetchUnComtradeMarketShare } from "@/lib/plan/comtrade-client";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    await requirePlanAdmin();
    const { searchParams } = new URL(request.url);
    const country = (searchParams.get("country") || "").trim().toUpperCase();
    const hs = (searchParams.get("hs") || "330590").trim();

    if (!country || country.length !== 2) {
      return NextResponse.json(
        { error: "Valid ISO-2 country code is required (e.g. ?country=PH&hs=330590)" },
        { status: 400 }
      );
    }

    const summary = await fetchUnComtradeMarketShare({
      countryCode: country,
      hsCode: hs,
    });
    return NextResponse.json(summary);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to fetch UN Comtrade market share";
    const status = msg.includes("Forbidden") ? 403 : msg.includes("Unauthorized") ? 401 : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}
