import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { requirePlanAdmin } from "@/lib/plan/auth";
import {
  TRACKING_ACTIVITY_TYPES,
  type TrackingActivityDto,
  type TrackingActivityType,
} from "@/lib/plan/core/tracking-types";

export const dynamic = "force-dynamic";

const ALLOWED_ACTIVITY_TYPES = new Set<string>(TRACKING_ACTIVITY_TYPES);

function mapAuthErrorStatus(msg: string): number {
  if (msg.includes("Forbidden")) return 403;
  if (msg.includes("Unauthorized")) return 401;
  return 500;
}

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    await requirePlanAdmin();
    const { id } = await context.params;

    const rows = await prisma.exportEntityActivity.findMany({
      where: { entityId: id, isDeleted: false },
      select: {
        id: true,
        entityId: true,
        activityType: true,
        content: true,
        emailSubject: true,
        emailFrom: true,
        emailTo: true,
        gmailThreadId: true,
        gmailMessageId: true,
        createdAt: true,
        user: { select: { id: true, name: true, email: true, image: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 100,
    });

    const activities: TrackingActivityDto[] = rows.map((r) => ({
      id: r.id,
      entityId: r.entityId,
      activityType: (ALLOWED_ACTIVITY_TYPES.has(r.activityType)
        ? r.activityType
        : "COMMENT") as TrackingActivityType,
      content: r.content,
      emailSubject: r.emailSubject,
      emailFrom: r.emailFrom,
      emailTo: r.emailTo,
      gmailThreadId: r.gmailThreadId,
      gmailMessageId: r.gmailMessageId,
      createdAt: r.createdAt.toISOString(),
      author: r.user
        ? {
            id: r.user.id,
            name: r.user.name || r.user.email || "Staff",
            image: r.user.image,
          }
        : null,
    }));

    return NextResponse.json({ activities });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to load activity feed";
    return NextResponse.json({ error: msg }, { status: mapAuthErrorStatus(msg) });
  }
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requirePlanAdmin();
    const { id } = await context.params;

    const body = (await request.json().catch(() => ({}))) as {
      activityType?: string;
      content?: string;
      emailSubject?: string | null;
      emailTo?: string | null;
      emailFrom?: string | null;
      autoAdvanceStage?: boolean;
      followUpDays?: number | null;
    };

    const content = typeof body.content === "string" ? body.content.trim() : "";
    if (!content) {
      return NextResponse.json({ error: "Activity content is required" }, { status: 400 });
    }

    const activityType: TrackingActivityType =
      body.activityType && ALLOWED_ACTIVITY_TYPES.has(body.activityType)
        ? (body.activityType as TrackingActivityType)
        : "COMMENT";

    const entity = await prisma.exportEntity.findUnique({
      where: { id },
      select: { id: true, trackingStage: true, nextFollowUpAt: true, trackingOwnerId: true },
    });
    if (!entity) {
      return NextResponse.json({ error: "Entity not found" }, { status: 404 });
    }

    const now = new Date();
    const autoFollowUp =
      typeof body.followUpDays === "number" && body.followUpDays > 0
        ? new Date(now.getTime() + body.followUpDays * 24 * 60 * 60 * 1000)
        : null;

    let nextStage = entity.trackingStage || "PITCH_SENT";
    if (body.autoAdvanceStage !== false) {
      if (activityType === "EMAIL_SENT" && nextStage === "HOMEWORK") {
        nextStage = "PITCH_SENT";
      } else if (
        activityType === "EMAIL_REPLY" &&
        (nextStage === "HOMEWORK" || nextStage === "PITCH_SENT")
      ) {
        nextStage = "REPLIED";
      } else if (
        activityType === "VIDEO_CALL" &&
        (nextStage === "HOMEWORK" || nextStage === "PITCH_SENT" || nextStage === "REPLIED")
      ) {
        nextStage = "NEGOTIATE";
      } else if (
        activityType === "MEETING_VISIT" &&
        nextStage !== "VISIT"
      ) {
        nextStage = "VISIT";
      }
    }

    const snippetPrefix =
      activityType === "EMAIL_SENT"
        ? "Email sent: "
        : activityType === "EMAIL_REPLY"
          ? "Reply: "
          : activityType === "VIDEO_CALL"
            ? "VDO Call: "
            : activityType === "CALL_WHATSAPP"
              ? "Call/WA: "
              : activityType === "MEETING_VISIT"
                ? "Visit: "
                : activityType === "SAMPLE_SENT"
                  ? "Sample: "
                  : "";
    const snippet = `${snippetPrefix}${body.emailSubject ? `${body.emailSubject} — ` : ""}${content}`.slice(
      0,
      140
    );

    const created = await prisma.$transaction(async (tx) => {
      const act = await tx.exportEntityActivity.create({
        data: {
          entityId: id,
          userId: actor.userId,
          activityType,
          content,
          emailSubject: body.emailSubject?.trim() || null,
          emailTo: body.emailTo?.trim().toLowerCase() || null,
          emailFrom: body.emailFrom?.trim().toLowerCase() || null,
        },
        select: {
          id: true,
          entityId: true,
          activityType: true,
          content: true,
          emailSubject: true,
          emailFrom: true,
          emailTo: true,
          gmailThreadId: true,
          gmailMessageId: true,
          createdAt: true,
          user: { select: { id: true, name: true, email: true, image: true } },
        },
      });

      if (entity.trackingStage && entity.trackingStage !== nextStage) {
        await tx.exportEntityActivity.create({
          data: {
            entityId: id,
            userId: actor.userId,
            activityType: "STAGE_CHANGE",
            content: `Auto-moved stage to ${nextStage} after ${activityType.toLowerCase().replace(/_/g, " ")}`,
          },
        });
      }

      await tx.exportEntity.update({
        where: { id },
        data: {
          trackingStage: nextStage,
          trackedAt: entity.trackingStage ? undefined : now,
          trackingOwnerId: entity.trackingOwnerId || actor.userId,
          lastActivityAt: now,
          lastActivitySnippet: snippet,
          ...(activityType === "EMAIL_SENT" ? { lastEmailSentAt: now } : {}),
          ...(activityType === "EMAIL_REPLY"
            ? { lastReplyAt: now, hasUnreadReply: false }
            : {}),
          ...(autoFollowUp ? { nextFollowUpAt: autoFollowUp } : {}),
        },
      });

      return act;
    });

    const dto: TrackingActivityDto = {
      id: created.id,
      entityId: created.entityId,
      activityType: created.activityType as TrackingActivityType,
      content: created.content,
      emailSubject: created.emailSubject,
      emailFrom: created.emailFrom,
      emailTo: created.emailTo,
      gmailThreadId: created.gmailThreadId,
      gmailMessageId: created.gmailMessageId,
      createdAt: created.createdAt.toISOString(),
      author: created.user
        ? {
            id: created.user.id,
            name: created.user.name || created.user.email || "Staff",
            image: created.user.image,
          }
        : null,
    };

    return NextResponse.json({
      success: true,
      activity: dto,
      nextStage,
      nextFollowUpAt: autoFollowUp ? autoFollowUp.toISOString() : null,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to save activity";
    return NextResponse.json({ error: msg }, { status: mapAuthErrorStatus(msg) });
  }
}
