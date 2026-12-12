import { NextResponse } from "next/server";
import { invalidateCrmExportPlanTags } from "@/lib/cache/crm-cache";
import { requirePlanAdmin } from "@/lib/plan/auth";
import { runSearchApiMarketScan } from "@/lib/plan/searchapi-client";
import type { MarketPlatform } from "@/lib/plan/constants";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    await requirePlanAdmin();
    const body = (await request.json()) as {
      countryCode?: string;
      hsCode?: string;
      platform?: Exclude<MarketPlatform, "ALL">;
      mode?: "category" | "thai_footprint";
      query?: string;
    };

    if (!body.countryCode || !body.platform) {
      return NextResponse.json({ error: "countryCode and platform are required" }, { status: 400 });
    }

    const result = await runSearchApiMarketScan({
      countryCode: body.countryCode,
      hsCode: body.hsCode || "330590",
      platform: body.platform,
      mode: body.mode || "category",
      query: body.query,
    });
    invalidateCrmExportPlanTags();

    return NextResponse.json({ success: true, ...result });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Market scan failed";
    const status = msg.includes("Forbidden")
      ? 403
      : msg.includes("Unauthorized")
        ? 401
        : msg.includes("not configured") || msg.includes("not available") || msg.includes("cap reached")
          ? 400
          : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}
