import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { requirePlanAdmin } from "@/lib/plan/auth";
import {
  DEFAULT_PITCH_BLOCKS,
  getPitchBlocks,
  savePitchBlocks,
} from "@/lib/plan/core/pitch-blocks";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await requirePlanAdmin();
    const state = await getPitchBlocks(prisma);
    return NextResponse.json(state);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to load pitch blocks";
    const status = msg.toLowerCase().includes("forbidden") ? 403 : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}

export async function PUT(request: Request) {
  try {
    const user = await requirePlanAdmin();
    const body = (await request.json().catch(() => ({}))) as {
      blocks?: unknown;
      resetToDefaults?: boolean;
    };

    const nextBlocks = body.resetToDefaults
      ? DEFAULT_PITCH_BLOCKS
      : body.blocks;

    if (!Array.isArray(nextBlocks) || nextBlocks.length === 0) {
      return NextResponse.json(
        { error: "Provide at least one valid paragraph block" },
        { status: 400 }
      );
    }

    const saved = await savePitchBlocks(prisma, nextBlocks, user.userId);
    return NextResponse.json(saved);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to save pitch blocks";
    const status = msg.toLowerCase().includes("forbidden") ? 403 : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}
