import "server-only";

import prisma from "@/lib/prisma";
import { Prisma } from "@prisma/client";
import { dispatchNotification } from "@/lib/notification-dispatcher";
import {
  extractBouncedEmailAddress,
  isLikelyTrackingBot,
  type EmailOpenTrackingMeta,
} from "./core/outreach-playbook";

export async function notifyExportSystemAlert(params: {
  trackingOwnerId?: string | null;
  connectedByUserId?: string | null;
  title: string;
  message: string;
  referenceId: string;
}): Promise<number> {
  const ids = new Set<string>();
  if (params.trackingOwnerId) ids.add(params.trackingOwnerId);
  if (params.connectedByUserId) ids.add(params.connectedByUserId);

  let recipientIds: string[] = [];
  if (ids.size > 0) {
    const users = await prisma.user.findMany({
      where: { id: { in: Array.from(ids) } },
      select: { id: true },
    });
    recipientIds = users.map((u) => u.id);
  }
  if (recipientIds.length === 0) {
    const admins = await prisma.user.findMany({
      where: { role: "ADMIN" },
      select: { id: true },
      take: 5,
    });
    recipientIds = admins.map((a) => a.id);
  }

  let delivered = 0;
  for (const recipientId of recipientIds) {
    try {
      const existing = await prisma.notification.findFirst({
        where: { recipientId, type: "SYSTEM_ALERT", referenceId: params.referenceId },
        select: { id: true },
      });
      if (existing) continue;

      const created = await prisma.notification.create({
        data: {
          recipientId,
          senderId: null,
          type: "SYSTEM_ALERT",
          title: params.title.slice(0, 140),
          message: params.message.slice(0, 260),
          referenceId: params.referenceId,
          status: "PENDING",
        },
        include: {
          sender: { select: { id: true, name: true, image: true, role: true } },
        },
      });
      await dispatchNotification(recipientId, created);
      delivered++;
    } catch {
      // Never block sync/tracking on a single notification write
    }
  }
  return delivered;
}

export interface PendingBounceInput {
  entityId: string;
  companyName: string;
  trackingOwnerId?: string | null;
  gmailMessageId: string;
  gmailThreadId?: string | null;
  emailFrom: string;
  emailSubject: string | null;
  snippet: string;
  occurredAt: Date;
  myEmail: string;
  connectedByUserId?: string | null;
}

/**
 * Records a confirmed delivery bounce (idempotent by `(entityId, gmailMessageId)`),
 * flags matching `ExportEntityContact.emailStatus = "BOUNCED"`, and alerts the owner.
 */
async function recordExportEmailBounce(
  params: PendingBounceInput
): Promise<{ recorded: boolean; bouncedEmail: string | null }> {
  const bouncedEmail = extractBouncedEmailAddress({
    subject: params.emailSubject,
    snippet: params.snippet,
    myEmail: params.myEmail,
  });

  const summary = bouncedEmail
    ? `Delivery bounced for ${bouncedEmail} — verify address or switch contact.`
    : `Delivery bounced — check recipient email address.`;

  try {
    await prisma.$transaction(async (tx) => {
      await tx.exportEntityActivity.create({
        data: {
          entityId: params.entityId,
          userId: null,
          activityType: "EMAIL_BOUNCED",
          content: `${summary}\n\n${params.snippet.slice(0, 800)}`,
          emailSubject: params.emailSubject,
          emailFrom: params.emailFrom,
          emailTo: bouncedEmail,
          gmailThreadId: params.gmailThreadId ?? null,
          gmailMessageId: params.gmailMessageId,
          attachmentsJson: {
            kind: "EMAIL_BOUNCE",
            bouncedEmail,
          } as Prisma.InputJsonValue,
          createdAt: params.occurredAt,
        },
      });

      if (bouncedEmail) {
        await tx.exportEntityContact.updateMany({
          where: { entityId: params.entityId, emailNormalized: bouncedEmail },
          data: { emailStatus: "BOUNCED" },
        });
      }

      await tx.exportEntity.update({
        where: { id: params.entityId },
        data: {
          lastActivityAt: params.occurredAt,
          lastActivitySnippet: `Bounce: ${bouncedEmail || "email failed"}`.slice(0, 140),
        },
      });
    });

    await notifyExportSystemAlert({
      trackingOwnerId: params.trackingOwnerId,
      connectedByUserId: params.connectedByUserId,
      title: `⚠️ Email Bounced: ${params.companyName}`,
      message: summary,
      referenceId: `export-plan-bounce:${params.entityId}:${params.gmailMessageId}`,
    });

    return { recorded: true, bouncedEmail };
  } catch {
    return { recorded: false, bouncedEmail };
  }
}

export async function recordExportEmailBouncesBatch(
  items: readonly PendingBounceInput[]
): Promise<number> {
  let recordedCount = 0;
  for (const item of items) {
    const res = await recordExportEmailBounce(item);
    if (res.recorded) recordedCount++;
  }
  return recordedCount;
}

export async function recordEmailOpenPixelHit(params: {
  activityId: string;
  userAgent?: string | null;
}): Promise<{ recorded: boolean }> {
  if (!params.activityId || params.activityId.length > 64) {
    return { recorded: false };
  }
  const row = await prisma.exportEntityActivity.findUnique({
    where: { id: params.activityId },
    select: { id: true, activityType: true, isDeleted: true, attachmentsJson: true },
  });
  if (!row || row.isDeleted || row.activityType !== "EMAIL_SENT") {
    return { recorded: false };
  }
  const meta = row.attachmentsJson as Partial<EmailOpenTrackingMeta> | null;
  if (!meta || meta.kind !== "EMAIL_OPEN_TRACKING" || !meta.enabled) {
    return { recorded: false };
  }

  if (
    isLikelyTrackingBot({
      userAgent: params.userAgent,
      sentAtIso: meta.sentAt ?? null,
    })
  ) {
    return { recorded: false };
  }

  const nowIso = new Date().toISOString();
  const nextMeta: EmailOpenTrackingMeta = {
    kind: "EMAIL_OPEN_TRACKING",
    enabled: true,
    sentAt: meta.sentAt || nowIso,
    openCount: (typeof meta.openCount === "number" ? meta.openCount : 0) + 1,
    firstOpenedAt: meta.firstOpenedAt || nowIso,
    lastOpenedAt: nowIso,
    lastUserAgent: (params.userAgent || "").slice(0, 160),
  };

  await prisma.exportEntityActivity.update({
    where: { id: row.id },
    data: { attachmentsJson: nextMeta as unknown as Prisma.InputJsonValue },
  });

  return { recorded: true };
}
