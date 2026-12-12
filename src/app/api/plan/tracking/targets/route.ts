import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { requirePlanAdmin } from "@/lib/plan/auth";
import { getDefaultTargetYear } from "@/lib/plan/core/tracking-types";

export const dynamic = "force-dynamic";

function mapAuthErrorStatus(msg: string): number {
  if (msg.includes("Forbidden")) return 403;
  if (msg.includes("Unauthorized")) return 401;
  return 500;
}

export async function PUT(request: NextRequest) {
  try {
    const actor = await requirePlanAdmin();
    const body = (await request.json().catch(() => ({}))) as {
      countryCode?: string;
      year?: number;
      outreachQuota?: number;
      distributorTarget?: number;
      revenueTargetThb?: number;
      notes?: string | null;
    };

    const countryCode = (body.countryCode || "").trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(countryCode) || countryCode === "TH") {
      return NextResponse.json({ error: "Valid export ISO-2 countryCode is required" }, { status: 400 });
    }

    const year =
      typeof body.year === "number" && Number.isFinite(body.year) && body.year >= 2024 && body.year <= 2035
        ? Math.round(body.year)
        : getDefaultTargetYear();

    const outreachQuota = Math.max(0, Math.round(Number(body.outreachQuota) || 0));
    const distributorTarget = Math.max(0, Math.round(Number(body.distributorTarget) || 0));
    const revenueTargetThb = Math.max(0, Number(body.revenueTargetThb) || 0);
    const notes = typeof body.notes === "string" ? body.notes.trim() || null : null;

    const saved = await prisma.exportCountryTarget.upsert({
      where: { countryCode_year: { countryCode, year } },
      create: {
        countryCode,
        year,
        outreachQuota,
        distributorTarget,
        revenueTargetThb,
        notes,
        updatedById: actor.userId,
      },
      update: {
        outreachQuota,
        distributorTarget,
        revenueTargetThb,
        notes,
        updatedById: actor.userId,
      },
    });

    return NextResponse.json({
      success: true,
      target: {
        countryCode: saved.countryCode,
        year: saved.year,
        outreachQuota: saved.outreachQuota,
        distributorTarget: saved.distributorTarget,
        revenueTargetThb: saved.revenueTargetThb,
        notes: saved.notes,
      },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to save country target";
    return NextResponse.json({ error: msg }, { status: mapAuthErrorStatus(msg) });
  }
}
