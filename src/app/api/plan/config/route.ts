import { NextResponse } from "next/server";
import { invalidateCrmExportPlanTags } from "@/lib/cache/crm-cache";
import { requirePlanStrictAdmin } from "@/lib/plan/auth";
import {
  getExportMonthlyUsageBreakdown,
  getMaskedExportApiConfig,
  saveExportContactApiKeys,
} from "@/lib/plan/config";

export const dynamic = "force-dynamic";

function mapErrorStatus(msg: string): number {
  if (msg.includes("Forbidden")) return 403;
  if (msg.includes("Unauthorized")) return 401;
  if (
    msg.includes("Invalid") ||
    msg.includes("must not contain") ||
    msg.includes("too long") ||
    msg.includes("Expected JSON")
  ) {
    return 400;
  }
  return 500;
}

export async function GET() {
  try {
    await requirePlanStrictAdmin();
    const [config, monthlyUsage] = await Promise.all([
      getMaskedExportApiConfig(),
      getExportMonthlyUsageBreakdown(),
    ]);
    return NextResponse.json({
      success: true,
      config,
      hasHunterKey: config.hasHunterKey,
      hasApolloKey: config.hasApolloKey,
      monthlyUsage,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to load Export Plan API config";
    return NextResponse.json({ error: msg }, { status: mapErrorStatus(msg) });
  }
}

async function handleSaveConfig(request: Request) {
  try {
    await requirePlanStrictAdmin();
    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      return NextResponse.json({ error: "Expected JSON body" }, { status: 400 });
    }
    if (!rawBody || typeof rawBody !== "object" || Array.isArray(rawBody)) {
      return NextResponse.json({ error: "Invalid request payload" }, { status: 400 });
    }

    const body = rawBody as Record<string, unknown>;
    const hunterApiKey =
      body.hunterApiKey === null || typeof body.hunterApiKey === "string"
        ? body.hunterApiKey
        : undefined;
    const apolloApiKey =
      body.apolloApiKey === null || typeof body.apolloApiKey === "string"
        ? body.apolloApiKey
        : undefined;
    const clearHunterKey = body.clearHunterKey === true;
    const clearApolloKey = body.clearApolloKey === true;

    const config = await saveExportContactApiKeys({
      hunterApiKey,
      apolloApiKey,
      clearHunterKey,
      clearApolloKey,
    });
    const monthlyUsage = await getExportMonthlyUsageBreakdown();
    invalidateCrmExportPlanTags();

    return NextResponse.json({
      success: true,
      config,
      hasHunterKey: config.hasHunterKey,
      hasApolloKey: config.hasApolloKey,
      monthlyUsage,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to update Export Plan API config";
    return NextResponse.json({ error: msg }, { status: mapErrorStatus(msg) });
  }
}

export async function POST(request: Request) {
  return handleSaveConfig(request);
}

export async function PATCH(request: Request) {
  return handleSaveConfig(request);
}
