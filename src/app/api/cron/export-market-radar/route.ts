import { NextResponse } from "next/server";
import { invalidateCrmExportPlanTags } from "@/lib/cache/crm-cache";
import { isCalendarReminderCronAuthorized } from "@/lib/calendar/calendar-reminder-policy";
import { getResolvedExportApiSecrets } from "@/lib/plan/config";
import { runSearchApiMarketScan } from "@/lib/plan/searchapi-client";

export const dynamic = "force-dynamic";

const WEEKLY_RADAR_PRESETS: Array<{
  countryCode: string;
  hsCode: string;
  platform: "lazada" | "amazon" | "google_shopping";
  query: string;
}> = [
  { countryCode: "PH", hsCode: "330590", platform: "lazada", query: "keratin hair treatment mask" },
  { countryCode: "VN", hsCode: "330590", platform: "lazada", query: "kem ủ tóc keratin thái lan" },
  { countryCode: "MY", hsCode: "340130", platform: "lazada", query: "goat milk shower cream halal" },
  { countryCode: "AE", hsCode: "330590", platform: "amazon", query: "keratin hair mask serum" },
  { countryCode: "SA", hsCode: "330590", platform: "amazon", query: "keratin hair treatment cream" },
  { countryCode: "PH", hsCode: "330499", platform: "lazada", query: "vitamin e body cream lotion" },
];

export async function GET(request: Request) {
  const configuredSecret = process.env.CRON_SECRET;
  if (!isCalendarReminderCronAuthorized(request.headers.get("authorization"), configuredSecret)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const secrets = await getResolvedExportApiSecrets();
  if (!secrets.searchApiKey) {
    return NextResponse.json({ success: true, skipped: "SEARCHAPI_NOT_CONFIGURED" });
  }

  const results = [];
  for (const preset of WEEKLY_RADAR_PRESETS) {
    // On SerpApi, prefer native Google Shopping for SEA presets instead of site-scoped Lazada
    const effectivePlatform =
      secrets.searchProvider === "serpapi" && preset.platform === "lazada"
        ? "google_shopping"
        : preset.platform;
    try {
      const r = await runSearchApiMarketScan({ ...preset, platform: effectivePlatform });
      results.push({ ok: true, ...r });
    } catch (err) {
      results.push({
        ok: false,
        countryCode: preset.countryCode,
        platform: effectivePlatform,
        error: err instanceof Error ? err.message : "Scan failed",
      });
    }
  }

  invalidateCrmExportPlanTags();

  return NextResponse.json({ success: true, scanned: results.length, results });
}
