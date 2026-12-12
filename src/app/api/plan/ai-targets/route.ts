import { NextResponse } from "next/server";
import { z } from "zod";
import prisma from "@/lib/prisma";
import { invalidateCrmExportPlanTags } from "@/lib/cache/crm-cache";
import { requirePlanAdmin } from "@/lib/plan/auth";
import {
  getAiTargetCountries,
  setAiTargetCountries,
  toggleAiTargetCountry,
} from "@/lib/plan/core/ai-target-countries";

export const dynamic = "force-dynamic";

const PatchAiTargetsSchema = z.union([
  z.object({
    countryCode: z.string().trim().min(2).max(2),
    enabled: z.boolean().optional(),
  }),
  z.object({
    countries: z.array(z.string().trim().min(2).max(2)).max(250),
  }),
]);

export async function GET() {
  try {
    await requirePlanAdmin();
    const state = await getAiTargetCountries(prisma);
    return NextResponse.json({ ok: true, ...state });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to load AI target countries";
    const status = msg.toLowerCase().includes("forbidden") ? 403 : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}

export async function PATCH(request: Request) {
  try {
    const actor = await requirePlanAdmin();
    const rawBody = await request.json().catch(() => null);
    const parsed = PatchAiTargetsSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid AI target countries payload" },
        { status: 400 }
      );
    }

    if ("countryCode" in parsed.data) {
      const updated = await toggleAiTargetCountry(
        prisma,
        parsed.data.countryCode,
        parsed.data.enabled,
        actor.userId
      );
      invalidateCrmExportPlanTags();
      return NextResponse.json({ ok: true, ...updated });
    }

    const updated = await setAiTargetCountries(prisma, parsed.data.countries, actor.userId);
    invalidateCrmExportPlanTags();
    return NextResponse.json({ ok: true, ...updated });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to update AI target countries";
    const status = msg.toLowerCase().includes("forbidden")
      ? 403
      : msg.toLowerCase().includes("invalid") || msg.toLowerCase().includes("domestic")
        ? 400
        : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}
