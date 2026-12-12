import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { requirePlanAdmin } from "@/lib/plan/auth";
import { getExportTrackingSnapshot } from "@/lib/plan/tracking-snapshot";
import { isValidTrackingStage, type TrackingStage } from "@/lib/plan/core/tracking-types";

export const dynamic = "force-dynamic";

function mapAuthErrorStatus(msg: string): number {
  if (msg.includes("Forbidden")) return 403;
  if (msg.includes("Unauthorized")) return 401;
  return 500;
}

export async function GET(request: NextRequest) {
  try {
    await requirePlanAdmin();
    const params = request.nextUrl.searchParams;
    const yearParam = params.get("year");
    const includeArchived = params.get("archived") === "1";

    const snapshot = await getExportTrackingSnapshot({
      targetYear: yearParam ? parseInt(yearParam, 10) : undefined,
      includeArchived,
    });
    return NextResponse.json(snapshot);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to load tracking snapshot";
    return NextResponse.json({ error: msg }, { status: mapAuthErrorStatus(msg) });
  }
}

export async function POST(request: NextRequest) {
  try {
    const actor = await requirePlanAdmin();
    const body = (await request.json().catch(() => ({}))) as {
      entityId?: string;
      entityIds?: string[];
      stage?: string;
      ownerId?: string | null;
      tagIds?: string[];
    };

    const ids = Array.from(
      new Set(
        [
          ...(typeof body.entityId === "string" ? [body.entityId] : []),
          ...(Array.isArray(body.entityIds) ? body.entityIds : []),
        ]
          .map((s) => (typeof s === "string" ? s.trim() : ""))
          .filter(Boolean)
      )
    );

    if (ids.length === 0) {
      return NextResponse.json({ error: "At least one entityId is required" }, { status: 400 });
    }

    const stage: TrackingStage = isValidTrackingStage(body.stage) ? body.stage : "PITCH_SENT";
    const ownerId =
      typeof body.ownerId === "string" && body.ownerId.trim()
        ? body.ownerId.trim()
        : actor.userId;
    const tagIds = Array.isArray(body.tagIds)
      ? body.tagIds.filter((t): t is string => typeof t === "string" && t.trim().length > 0)
      : [];

    const existingEntities = await prisma.exportEntity.findMany({
      where: { id: { in: ids }, status: "ACTIVE" },
      select: { id: true, canonicalName: true, trackingStage: true },
    });

    if (existingEntities.length === 0) {
      return NextResponse.json({ error: "No active entities found" }, { status: 404 });
    }

    const now = new Date();
    let addedCount = 0;
    let alreadyTrackedCount = 0;

    await prisma.$transaction(async (tx) => {
      for (const entity of existingEntities) {
        if (entity.trackingStage && entity.trackingStage !== "DROPPED") {
          alreadyTrackedCount++;
          continue;
        }

        await tx.exportEntity.update({
          where: { id: entity.id },
          data: {
            trackingStage: stage,
            trackingOwnerId: ownerId,
            trackedAt: now,
            lastActivityAt: now,
            lastActivitySnippet: "Added to Progress Tracking board",
          },
        });

        await tx.exportEntityActivity.create({
          data: {
            entityId: entity.id,
            userId: actor.userId,
            activityType: "SYSTEM",
            content: "Added to Progress Tracking (Sent Email stage)",
          },
        });

        if (tagIds.length > 0) {
          await tx.exportEntityTag.createMany({
            data: tagIds.map((tagId) => ({ entityId: entity.id, tagId })),
            skipDuplicates: true,
          });
        }
        addedCount++;
      }
    });

    return NextResponse.json({
      success: true,
      addedCount,
      alreadyTrackedCount,
      entityIds: existingEntities.map((e) => e.id),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to add companies to tracking";
    return NextResponse.json({ error: msg }, { status: mapAuthErrorStatus(msg) });
  }
}
