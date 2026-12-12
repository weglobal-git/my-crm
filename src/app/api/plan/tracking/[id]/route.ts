import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { requirePlanAdmin } from "@/lib/plan/auth";
import {
  getTrackingStageLabel,
  isValidTrackingStage,
  normalizeHomeworkChecklist,
  normalizeTrackingGoal,
  type HomeworkChecklistState,
} from "@/lib/plan/core/tracking-types";

export const dynamic = "force-dynamic";

function mapAuthErrorStatus(msg: string): number {
  if (msg.includes("Forbidden")) return 403;
  if (msg.includes("Unauthorized")) return 401;
  return 500;
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requirePlanAdmin();
    const { id } = await context.params;

    const existing = await prisma.exportEntity.findUnique({
      where: { id },
      select: {
        id: true,
        canonicalName: true,
        trackingStage: true,
        trackingOrder: true,
        trackingOwnerId: true,
        nextFollowUpAt: true,
        homeworkChecklistJson: true,
        trackingNotes: true,
        hasUnreadReply: true,
      },
    });

    if (!existing) {
      return NextResponse.json({ error: "Tracked entity not found" }, { status: 404 });
    }

    const body = (await request.json().catch(() => ({}))) as {
      trackingStage?: string | null;
      trackingOrder?: number;
      trackingOwnerId?: string | null;
      nextFollowUpAt?: string | null;
      homeworkChecklist?: HomeworkChecklistState;
      trackingNotes?: string | null;
      trackingGoal?: string | null;
      tagIds?: string[];
      markReplyRead?: boolean;
    };

    const now = new Date();
    const updateData: Record<string, unknown> = {};
    let stageChangedLog: string | null = null;

    if (body.trackingStage !== undefined) {
      if (body.trackingStage === null) {
        updateData.trackingStage = null;
      } else if (isValidTrackingStage(body.trackingStage)) {
        updateData.trackingStage = body.trackingStage;
        if (!existing.trackingStage) {
          updateData.trackedAt = now;
        }
        if (existing.trackingStage !== body.trackingStage) {
          stageChangedLog = `Moved from ${getTrackingStageLabel(existing.trackingStage)} to ${getTrackingStageLabel(body.trackingStage)}`;
        }
      } else {
        return NextResponse.json({ error: "Invalid trackingStage value" }, { status: 400 });
      }
    }

    if (typeof body.trackingOrder === "number" && Number.isFinite(body.trackingOrder)) {
      updateData.trackingOrder = Math.max(0, Math.round(body.trackingOrder));
    }

    if (body.trackingOwnerId !== undefined) {
      updateData.trackingOwnerId =
        typeof body.trackingOwnerId === "string" && body.trackingOwnerId.trim()
          ? body.trackingOwnerId.trim()
          : null;
    }

    if (body.nextFollowUpAt !== undefined) {
      if (body.nextFollowUpAt === null || body.nextFollowUpAt === "") {
        updateData.nextFollowUpAt = null;
      } else {
        const parsedDate = new Date(body.nextFollowUpAt);
        if (Number.isNaN(parsedDate.getTime())) {
          return NextResponse.json({ error: "Invalid nextFollowUpAt date" }, { status: 400 });
        }
        updateData.nextFollowUpAt = parsedDate;
      }
    }

    if (body.homeworkChecklist !== undefined) {
      updateData.homeworkChecklistJson = normalizeHomeworkChecklist(body.homeworkChecklist);
    }

    if (body.trackingNotes !== undefined) {
      updateData.trackingNotes =
        typeof body.trackingNotes === "string" ? body.trackingNotes.trim() || null : null;
    }

    if (body.trackingGoal !== undefined && typeof body.trackingGoal === "string") {
      updateData.trackingGoal = normalizeTrackingGoal(body.trackingGoal);
    }

    if (body.markReplyRead === true) {
      updateData.hasUnreadReply = false;
    }

    if (stageChangedLog) {
      updateData.lastActivityAt = now;
      updateData.lastActivitySnippet = stageChangedLog.slice(0, 140);
    }

    const updated = await prisma.$transaction(async (tx) => {
      if (Array.isArray(body.tagIds)) {
        const cleanTagIds = Array.from(
          new Set(
            body.tagIds
              .filter((t): t is string => typeof t === "string" && t.trim().length > 0)
              .map((t) => t.trim())
          )
        );
        await tx.exportEntityTag.deleteMany({ where: { entityId: id } });
        if (cleanTagIds.length > 0) {
          await tx.exportEntityTag.createMany({
            data: cleanTagIds.map((tagId) => ({ entityId: id, tagId })),
            skipDuplicates: true,
          });
        }
      }

      if (stageChangedLog) {
        await tx.exportEntityActivity.create({
          data: {
            entityId: id,
            userId: actor.userId,
            activityType: "STAGE_CHANGE",
            content: stageChangedLog,
          },
        });
      }

      return tx.exportEntity.update({
        where: { id },
        data: updateData,
        select: {
          id: true,
          trackingStage: true,
          trackingOrder: true,
          trackingOwnerId: true,
          nextFollowUpAt: true,
          homeworkChecklistJson: true,
          trackingNotes: true,
          trackingGoal: true,
          linkedOpportunityId: true,
          hasUnreadReply: true,
          lastActivityAt: true,
          lastActivitySnippet: true,
          trackingTags: {
            select: { tag: { select: { id: true, name: true, color: true } } },
          },
        },
      });
    });

    return NextResponse.json({
      success: true,
      entity: {
        ...updated,
        nextFollowUpAt: updated.nextFollowUpAt ? updated.nextFollowUpAt.toISOString() : null,
        lastActivityAt: updated.lastActivityAt ? updated.lastActivityAt.toISOString() : null,
        homeworkChecklist: normalizeHomeworkChecklist(updated.homeworkChecklistJson),
        tags: updated.trackingTags.map((t) => t.tag),
      },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to update tracked entity";
    return NextResponse.json({ error: msg }, { status: mapAuthErrorStatus(msg) });
  }
}

export async function DELETE(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    await requirePlanAdmin();
    const { id } = await context.params;

    await prisma.exportEntity.update({
      where: { id },
      data: { trackingStage: null, hasUnreadReply: false },
    });

    return NextResponse.json({ success: true, entityId: id });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to remove company from tracking";
    return NextResponse.json({ error: msg }, { status: mapAuthErrorStatus(msg) });
  }
}
