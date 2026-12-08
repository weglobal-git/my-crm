import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { requirePlanAdmin } from "@/lib/plan/auth";
import { generateAiRdBrief } from "@/lib/plan/rd-brief-generator";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    await requirePlanAdmin();
    const body = (await request.json()) as {
      countryCode?: string;
      hsCode?: string;
      track?: "FAST_TRACK" | "FULL_RD";
      selectedProductId?: string | null;
      targetShelfPriceThb?: number | null;
      maxFobThb?: number | null;
      targetExWorkThb?: number | null;
      targetFactoryCostThb?: number | null;
    };
    if (!body.countryCode) {
      return NextResponse.json({ error: "countryCode is required" }, { status: 400 });
    }
    const brief = await generateAiRdBrief({
      countryCode: body.countryCode,
      hsCode: body.hsCode || "330590",
      track: body.track || "FAST_TRACK",
      selectedProductId: body.selectedProductId,
      targetShelfPriceThb: body.targetShelfPriceThb,
      maxFobThb: body.maxFobThb,
      targetExWorkThb: body.targetExWorkThb,
      targetFactoryCostThb: body.targetFactoryCostThb,
    });
    return NextResponse.json({ success: true, brief });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to generate R&D brief";
    const status = msg.includes("Forbidden") ? 403 : msg.includes("Unauthorized") ? 401 : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}

export async function PATCH(request: Request) {
  try {
    await requirePlanAdmin();
    const body = (await request.json()) as { id?: string; status?: string };
    if (!body.id || !body.status) {
      return NextResponse.json({ error: "id and status are required" }, { status: 400 });
    }
    const allowed = ["IDEA", "SENT_TO_RD", "SAMPLING", "APPROVED", "LAUNCHED"];
    if (!allowed.includes(body.status)) {
      return NextResponse.json({ error: "Invalid status" }, { status: 400 });
    }
    const updated = await prisma.exportRdBrief.update({
      where: { id: body.id },
      data: { status: body.status },
    });
    return NextResponse.json({ success: true, brief: updated });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to update brief";
    const status = msg.includes("Forbidden") ? 403 : msg.includes("Unauthorized") ? 401 : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}

export async function DELETE(request: Request) {
  try {
    await requirePlanAdmin();
    const { searchParams } = new URL(request.url);
    const id = searchParams.get("id");
    if (!id) return NextResponse.json({ error: "id is required" }, { status: 400 });
    await prisma.exportRdBrief.delete({ where: { id } });
    return NextResponse.json({ success: true });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to delete brief";
    const status = msg.includes("Forbidden") ? 403 : msg.includes("Unauthorized") ? 401 : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}
