import { NextResponse } from "next/server";
import { z } from "zod";
import prisma from "@/lib/prisma";
import { requirePlanAdmin } from "@/lib/plan/auth";
import {
  promoteInboundEmailLogToLeads,
  saveInboundEmailLogToFuturePool,
} from "@/lib/plan/inbound-lead-scanner";
import {
  draftAiReplyForInboundLog,
  refreshInboundReplyStatuses,
  sendReplyForInboundLog,
} from "@/lib/plan/inbound-reply-service";

export const dynamic = "force-dynamic";

const InboxActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("DRAFT_REPLY"),
    logId: z.string().min(1),
    guidance: z.string().trim().max(400).optional().nullable(),
  }),
  z.object({
    action: z.literal("SEND_REPLY"),
    logId: z.string().min(1),
    to: z.string().trim().max(180).optional().nullable(),
    subject: z.string().trim().min(1).max(240),
    body: z.string().trim().min(3).max(8000),
  }),
  z.object({
    action: z.literal("MARK_DONE"),
    logId: z.string().min(1),
  }),
  z.object({
    action: z.literal("REOPEN"),
    logId: z.string().min(1),
  }),
  z.object({
    action: z.literal("REFRESH_REPLY_STATUS"),
  }),
  z.object({
    action: z.literal("PROMOTE_TO_LEADS"),
    logId: z.string().min(1),
  }),
  z.object({
    action: z.literal("SAVE_FUTURE_POOL"),
    logId: z.string().min(1),
  }),
]);

/**
 * GET /api/plan/inbound-inbox
 * Returns actionable inbound emails (Retail, Partner, B2B Leads, and Missed Backfill Leads)
 * with exact reply status (UNREPLIED | REPLIED_BY_SALES | MARKED_DONE) so Export Sales
 * never misses a human inquiry while working 100% inside /radar.
 */
export async function GET() {
  try {
    await requirePlanAdmin();

    const [items, unrepliedCount, missedBackfillCount] = await Promise.all([
      prisma.exportInboundEmailLog.findMany({
        where: {
          aiCategory: {
            in: ["B2B_BUYER_LEAD", "RETAIL_SMALL_ORDER", "PARTNER_SERVICE"],
          },
        },
        orderBy: [{ emailDate: "desc" }, { createdAt: "desc" }],
        take: 100,
      }),
      prisma.exportInboundEmailLog.count({
        where: {
          replyStatus: "UNREPLIED",
          aiCategory: {
            in: ["B2B_BUYER_LEAD", "RETAIL_SMALL_ORDER", "PARTNER_SERVICE"],
          },
        },
      }),
      prisma.exportInboundEmailLog.count({
        where: {
          isBackfill: true,
          replyStatus: "UNREPLIED",
          aiCategory: {
            in: ["B2B_BUYER_LEAD", "PARTNER_SERVICE"],
          },
        },
      }),
    ]);

    return NextResponse.json({
      unrepliedCount,
      missedBackfillCount,
      items: items.map((l) => ({
        id: l.id,
        sourceType: l.sourceType,
        fromEmail: l.fromEmail,
        senderName: l.senderName,
        companyName: l.companyName,
        countryCode: l.countryCode,
        phone: l.phone,
        topic: l.topic,
        subject: l.subject,
        snippet: l.snippet,
        aiCategory: l.aiCategory,
        aiScore: l.aiScore,
        aiReasonTh: l.aiReasonTh,
        replyStatus: l.replyStatus,
        repliedAt: l.repliedAt ? l.repliedAt.toISOString() : null,
        repliedByEmail: l.repliedByEmail,
        aiDraftText: l.aiDraftText,
        finalSentText: l.finalSentText,
        sentAt: l.sentAt ? l.sentAt.toISOString() : null,
        linkedEntityId: l.linkedEntityId,
        crmCompanyId: l.crmCompanyId,
        isBackfill: l.isBackfill,
        emailDate: l.emailDate
          ? l.emailDate.toISOString()
          : l.createdAt.toISOString(),
      })),
    });
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : "Failed to load Radar Inbox";
    const status = msg.includes("Forbidden")
      ? 403
      : msg.includes("Unauthorized")
        ? 401
        : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}

export async function POST(request: Request) {
  try {
    const actor = await requirePlanAdmin();
    const raw = await request.json().catch(() => null);
    const parsed = InboxActionSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid request" },
        { status: 400 }
      );
    }

    const body = parsed.data;

    if (body.action === "DRAFT_REPLY") {
      const draft = await draftAiReplyForInboundLog(body.logId, body.guidance);
      return NextResponse.json({ success: true, draft });
    }

    if (body.action === "SEND_REPLY") {
      const result = await sendReplyForInboundLog({
        logId: body.logId,
        to: body.to,
        subject: body.subject,
        body: body.body,
        userId: actor.userId,
      });
      return NextResponse.json({ success: true, ...result });
    }

    if (body.action === "MARK_DONE") {
      await prisma.exportInboundEmailLog.update({
        where: { id: body.logId },
        data: {
          replyStatus: "MARKED_DONE",
          repliedAt: new Date(),
          isHumanLocked: true,
        },
      });
      return NextResponse.json({ success: true });
    }

    if (body.action === "REOPEN") {
      await prisma.exportInboundEmailLog.update({
        where: { id: body.logId },
        data: {
          replyStatus: "UNREPLIED",
          isHumanLocked: false,
        },
      });
      return NextResponse.json({ success: true });
    }

    if (body.action === "REFRESH_REPLY_STATUS") {
      const result = await refreshInboundReplyStatuses({ limit: 50 });
      return NextResponse.json({ success: true, ...result });
    }

    if (body.action === "PROMOTE_TO_LEADS") {
      const res = await promoteInboundEmailLogToLeads(body.logId, actor.userId);
      return NextResponse.json({ success: true, ...res });
    }

    if (body.action === "SAVE_FUTURE_POOL") {
      const res = await saveInboundEmailLogToFuturePool(body.logId);
      return NextResponse.json({ success: true, ...res });
    }

    return NextResponse.json({ error: "Unsupported action" }, { status: 400 });
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : "Radar Inbox action failed";
    const status = msg.includes("Forbidden")
      ? 403
      : msg.includes("Unauthorized")
        ? 401
        : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}
