import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { requirePlanAdmin } from "@/lib/plan/auth";
import { TRACKING_TAG_PRESET_COLORS } from "@/lib/plan/core/tracking-types";

export const dynamic = "force-dynamic";

function mapAuthErrorStatus(msg: string): number {
  if (msg.includes("Forbidden")) return 403;
  if (msg.includes("Unauthorized")) return 401;
  return 500;
}

function normalizeColor(raw?: string | null): string {
  if (raw && /^#[0-9A-Fa-f]{6}$/.test(raw.trim())) {
    return raw.trim().toUpperCase();
  }
  return TRACKING_TAG_PRESET_COLORS[0];
}

export async function GET() {
  try {
    await requirePlanAdmin();
    const rows = await prisma.exportTrackingTag.findMany({
      select: {
        id: true,
        name: true,
        color: true,
        _count: { select: { entities: true } },
      },
      orderBy: { name: "asc" },
    });
    return NextResponse.json({
      tags: rows.map((r) => ({
        id: r.id,
        name: r.name,
        color: r.color,
        usageCount: r._count.entities,
      })),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to load tags";
    return NextResponse.json({ error: msg }, { status: mapAuthErrorStatus(msg) });
  }
}

export async function POST(request: NextRequest) {
  try {
    await requirePlanAdmin();
    const body = (await request.json().catch(() => ({}))) as {
      name?: string;
      color?: string;
    };
    const name = typeof body.name === "string" ? body.name.trim().slice(0, 40) : "";
    if (!name) {
      return NextResponse.json({ error: "Tag name is required" }, { status: 400 });
    }

    const existing = await prisma.exportTrackingTag.findFirst({
      where: { name: { equals: name, mode: "insensitive" } },
      select: { id: true, name: true, color: true, _count: { select: { entities: true } } },
    });
    if (existing) {
      return NextResponse.json({
        success: true,
        reused: true,
        tag: {
          id: existing.id,
          name: existing.name,
          color: existing.color,
          usageCount: existing._count.entities,
        },
      });
    }

    const created = await prisma.exportTrackingTag.create({
      data: { name, color: normalizeColor(body.color) },
      select: { id: true, name: true, color: true },
    });

    return NextResponse.json({
      success: true,
      reused: false,
      tag: { ...created, usageCount: 0 },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to create tag";
    return NextResponse.json({ error: msg }, { status: mapAuthErrorStatus(msg) });
  }
}

export async function PATCH(request: NextRequest) {
  try {
    await requirePlanAdmin();
    const body = (await request.json().catch(() => ({}))) as {
      id?: string;
      name?: string;
      color?: string;
    };
    const id = typeof body.id === "string" ? body.id.trim() : "";
    if (!id) {
      return NextResponse.json({ error: "Tag id is required" }, { status: 400 });
    }

    const data: { name?: string; color?: string } = {};
    if (typeof body.name === "string" && body.name.trim()) {
      data.name = body.name.trim().slice(0, 40);
    }
    if (typeof body.color === "string" && body.color.trim()) {
      data.color = normalizeColor(body.color);
    }

    const updated = await prisma.exportTrackingTag.update({
      where: { id },
      data,
      select: { id: true, name: true, color: true, _count: { select: { entities: true } } },
    });

    return NextResponse.json({
      success: true,
      tag: {
        id: updated.id,
        name: updated.name,
        color: updated.color,
        usageCount: updated._count.entities,
      },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to update tag";
    return NextResponse.json({ error: msg }, { status: mapAuthErrorStatus(msg) });
  }
}

export async function DELETE(request: NextRequest) {
  try {
    await requirePlanAdmin();
    const id = request.nextUrl.searchParams.get("id")?.trim();
    if (!id) {
      return NextResponse.json({ error: "Tag id is required" }, { status: 400 });
    }
    await prisma.exportTrackingTag.delete({ where: { id } });
    return NextResponse.json({ success: true, id });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to delete tag";
    return NextResponse.json({ error: msg }, { status: mapAuthErrorStatus(msg) });
  }
}
