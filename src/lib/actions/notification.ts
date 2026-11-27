"use server";

import { after } from "next/server";
import prisma from "@/lib/prisma";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { Prisma } from "@prisma/client";

import { 
  notifyPrivatePipelineUpdate, 
  requireOpportunityAccess,
  invalidatePipelineRecipientCache,
  invalidateOpportunityReadAccess,
} from "@/lib/pipeline-security";
import { pipelineOpportunitySelect } from "@/lib/pipeline-opportunities";
import { dispatchNotification } from "@/lib/notification-dispatcher";
import { dispatchDashboardInvalidation } from "@/lib/dashboard/dashboard-realtime-server";
import { withSerializableRetry } from "@/lib/serializable-transaction";
import {
  countRemainingActiveWorkdaysAfter,
  RED_CARD_WORKING_MS_THRESHOLD,
  resolveDueDateSchedule,
  resolveWorkdayTimerSchedule,
  WORK_HOURS_PER_DAY,
} from "@/lib/business-days";
import { encodeTierPrefix, getCommentGrantMs } from "@/lib/pipeline-update-quality";

function runBackgroundJob(task: () => Promise<void> | void) {
  try {
    after(task);
  } catch {
    void Promise.resolve().then(task).catch((err) => {
      console.error("[NOTIFICATION-BG-JOB-ERROR]", err);
    });
  }
}

export interface NotificationItem {
  id: string;
  recipientId: string;
  senderId: string | null;
  type: string;
  title: string;
  message: string | null;
  referenceId: string | null;
  status: string;
  readAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  sender: {
    id: string;
    name: string | null;
    image: string | null;
    role: string | null;
  } | null;
}

export type GetMyNotificationsResult = 
  | { success: true; data: NotificationItem[] }
  | { success: false; data: NotificationItem[]; error: string };

export async function getMyNotifications(limit = 30): Promise<GetMyNotificationsResult> {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return { success: true, data: [] };
    }

    const notifications = await prisma.notification.findMany({
      where: { 
        recipientId: session.user.id,
        status: 'PENDING'
      },
      take: limit,
      select: {
        id: true,
        recipientId: true,
        senderId: true,
        type: true,
        title: true,
        message: true,
        referenceId: true,
        status: true,
        readAt: true,
        createdAt: true,
        updatedAt: true,
        sender: {
          select: {
            id: true,
            name: true,
            image: true,
            role: true,
          }
        }
      },
      orderBy: { createdAt: 'desc' }
    });
    
    return { success: true, data: notifications };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Database error loading notifications";
    console.error("[getMyNotifications] Error:", msg);
    return { success: false, data: [], error: msg };
  }
}

// Mark notification as read (updates readAt timestamp without breaking workflow status)
export async function markNotificationAsRead(notificationId: string) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) throw new Error("Unauthorized");

  await prisma.notification.updateMany({
    where: {
      id: notificationId,
      recipientId: session.user.id,
    },
    data: {
      readAt: new Date(),
    },
  });

  return { success: true };
}

// Mark all notifications as read
export async function markAllNotificationsAsRead() {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) throw new Error("Unauthorized");

  await prisma.notification.updateMany({
    where: {
      recipientId: session.user.id,
      readAt: null,
    },
    data: {
      readAt: new Date(),
    },
  });

  return { success: true };
}

export async function dismissNotification(notificationId: string) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) throw new Error("Unauthorized");

  const updated = await prisma.notification.updateMany({
    where: {
      id: notificationId,
      recipientId: session.user.id,
      type: {
        in: [
          'CALENDAR_REMINDER',
          'SYSTEM_ALERT',
          'DEAL_COMMENT',
          'TEAM_CHAT_MESSAGE',
          'PROGRESS_HANDOFF',
          'PROGRESS_DATE_CONFIRMED',
        ],
      },
      status: 'PENDING',
    },
    data: { status: 'READ', readAt: new Date() },
  });
  if (updated.count !== 1) throw new Error('Notification cannot be dismissed');
  return { success: true };
}

// Request to transfer ownership
export async function requestDealTransfer(dealId: string, newOwnerId: string) {
  const { actor } = await requireOpportunityAccess(dealId, { capability: 'deal:transfer_owner' });

  const [deal, newOwner] = await Promise.all([
    prisma.opportunity.findUnique({
      where: { id: dealId },
      select: { id: true, ownerId: true, topic: true },
    }),
    prisma.user.findUnique({
      where: { id: newOwnerId },
      select: { name: true },
    }),
  ]);
  
  if (!deal) throw new Error("Deal not found");
  if (deal.ownerId === newOwnerId) throw new Error("Already the owner");

  const { notification, transferLog, alreadyExists } = await withSerializableRetry(() =>
    prisma.$transaction(async (tx) => {
      const existingPending = await tx.notification.findFirst({
        where: {
          recipientId: newOwnerId,
          referenceId: dealId,
          type: 'DEAL_TRANSFER_REQUEST',
          status: 'PENDING',
        },
        include: {
          sender: {
            select: { id: true, name: true, image: true, role: true },
          },
        },
      });

      if (existingPending) {
        return { notification: existingPending, transferLog: null, alreadyExists: true };
      }

      const notification = await tx.notification.create({
        data: {
          recipientId: newOwnerId,
          senderId: actor.id,
          type: 'DEAL_TRANSFER_REQUEST',
          title: 'Deal Transfer Request',
          message: `requests to transfer deal "${deal.topic}" to you.`,
          referenceId: dealId,
        },
        include: {
          sender: {
            select: { id: true, name: true, image: true, role: true },
          },
        },
      });

      const transferLog = await tx.activityLog.create({
        data: {
          content: `Requested ownership transfer to ${newOwner?.name || 'user'}`,
          opportunity: { connect: { id: dealId } },
          user: { connect: { id: actor.id } },
          type: 'SYSTEM_UPDATE',
        },
        include: {
          user: true,
        },
      });

      return { notification, transferLog, alreadyExists: false };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable })
  );

  if (alreadyExists || !transferLog) {
    return { success: true, notification, alreadyExists: true };
  }

  runBackgroundJob(async () => {
    void notifyPrivatePipelineUpdate(dealId, {
      action: 'ACTIVITY_ADDED',
      dealId,
      activityLog: transferLog,
    }).catch(() => {});

    await dispatchNotification(newOwnerId, notification);
  });

  return { success: true, notification };
}

// Request to invite to team
export async function requestTeamInvite(dealId: string, userId: string) {
  const { actor } = await requireOpportunityAccess(dealId, { capability: 'deal:manage_members' });

  const deal = await prisma.opportunity.findUnique({
    where: { id: dealId },
    include: { teamMembers: true }
  });
  
  if (!deal) throw new Error("Deal not found");
  if (deal.ownerId === userId) throw new Error("User is already the owner");
  if (deal.teamMembers.some((tm: { id: string }) => tm.id === userId)) throw new Error("User is already a team member");

  // Idempotency check: avoid duplicate pending request
  const existingPending = await prisma.notification.findFirst({
    where: {
      recipientId: userId,
      referenceId: dealId,
      type: 'TEAM_INVITE_REQUEST',
      status: 'PENDING',
    },
    include: {
      sender: {
        select: { id: true, name: true, image: true, role: true }
      }
    }
  });

  if (existingPending) {
    return { success: true, notification: existingPending, alreadyExists: true };
  }

  const notification = await prisma.notification.create({
    data: {
      recipientId: userId,
      senderId: actor.id,
      type: 'TEAM_INVITE_REQUEST',
      title: 'Team Invite Request',
      message: `requests you to join the team for deal "${deal.topic}".`,
      referenceId: dealId
    },
    include: {
      sender: {
        select: { id: true, name: true, image: true, role: true }
      }
    }
  });

  runBackgroundJob(async () => {
    await dispatchNotification(userId, notification);
  });
  return { success: true, notification };
}

// Respond to notification (transfer or invite)
export async function respondToNotification(notificationId: string, accept: boolean) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) throw new Error("Unauthorized");

  const notification = await prisma.notification.findUnique({
    where: { id: notificationId }
  });
  
  if (!notification) throw new Error("Notification not found");
  if (notification.recipientId !== session.user.id) throw new Error("Unauthorized");
  if (!['DEAL_TRANSFER_REQUEST', 'TEAM_INVITE_REQUEST'].includes(notification.type) || !notification.referenceId) {
    throw new Error("Invalid notification type");
  }
  if (notification.status !== 'PENDING') throw new Error("Notification already handled");

  const [sender, previousDeal] = await Promise.all([
    notification.senderId
      ? prisma.user.findUnique({ where: { id: notification.senderId }, select: { name: true } })
      : Promise.resolve(null),
    prisma.opportunity.findUnique({
      where: { id: notification.referenceId },
      select: { ownerId: true, dueDate: true, createdAt: true, teamMembers: { select: { id: true } } },
    }),
  ]);
  if (!previousDeal) throw new Error("Deal not found");

  const { updatedDeal, handoverComment } = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    const claimed = await tx.notification.updateMany({
      where: { id: notificationId, recipientId: session.user.id, status: 'PENDING' },
      data: { status: accept ? 'ACCEPTED' : 'REJECTED', readAt: new Date() },
    });
    if (claimed.count !== 1) throw new Error("Notification already handled");
    if (!accept) return { updatedDeal: null, handoverComment: null };

    if (notification.type === 'DEAL_TRANSFER_REQUEST') {
      const now = new Date();
      const teamMembersUpdate: Prisma.OpportunityUpdateInput['teamMembers'] = {};
      if (!previousDeal.teamMembers.some((tm: { id: string }) => tm.id === previousDeal.ownerId)) {
        teamMembersUpdate.connect = [{ id: previousDeal.ownerId }];
      }
      if (previousDeal.teamMembers.some((tm: { id: string }) => tm.id === session.user.id)) {
        teamMembersUpdate.disconnect = [{ id: session.user.id }];
      }

      const shouldClearExpiredDueDate =
        Boolean(previousDeal.dueDate) &&
        now.getTime() > resolveDueDateSchedule(previousDeal.dueDate!).yellowEnd.getTime();

      const fullDeal = await tx.opportunity.update({
        where: { id: notification.referenceId! },
        data: { 
          ownerId: session.user.id,
          ...(shouldClearExpiredDueDate ? { dueDate: null } : {}),
          ...(Object.keys(teamMembersUpdate).length > 0 && { teamMembers: teamMembersUpdate })
        },
        select: pipelineOpportunitySelect,
      });

      const prevTopLog = fullDeal.activityLogs?.[0];
      const prevBaseDate = prevTopLog?.createdAt
        ? new Date(prevTopLog.createdAt)
        : new Date(previousDeal.createdAt);
      const prevGrantMs = prevTopLog
        ? getCommentGrantMs(prevTopLog.content)
        : RED_CARD_WORKING_MS_THRESHOLD;
      const prevSchedule = resolveWorkdayTimerSchedule(prevBaseDate, prevGrantMs);
      const remainingWorkdays = countRemainingActiveWorkdaysAfter(now, prevSchedule.yellowStart);
      const preservedCeilingHours = Math.max(
        WORK_HOURS_PER_DAY,
        remainingWorkdays * WORK_HOURS_PER_DAY
      );
      const handoverContent = encodeTierPrefix(
        `[HANDOVER:${previousDeal.ownerId}->${session.user.id}] รับโอนงานต่อจาก ${sender?.name || 'เจ้าของเดิม'}`,
        'BRIEF_9H',
        preservedCeilingHours
      );

      const createdHandoverComment = await tx.activityLog.create({
        data: {
          content: handoverContent,
          type: 'COMMENT',
          opportunityId: notification.referenceId!,
          userId: session.user.id,
        },
        include: {
          user: true,
          replies: { include: { user: true }, orderBy: { createdAt: 'asc' } },
        },
      });

      await tx.activityLog.create({
        data: {
          content: `Ownership transferred from ${sender?.name || 'Unknown'} to ${session.user.name || 'Unknown'}`,
          type: 'SYSTEM_UPDATE', opportunityId: notification.referenceId!, userId: session.user.id,
        },
      });

      const dealWithFreshLog = {
        ...fullDeal,
        activityLogs: [
          {
            id: createdHandoverComment.id,
            content: createdHandoverComment.content,
            type: createdHandoverComment.type,
            createdAt: createdHandoverComment.createdAt,
            user: {
              name: createdHandoverComment.user?.name ?? null,
              image: createdHandoverComment.user?.image ?? null,
            },
          },
        ],
      };

      return { updatedDeal: dealWithFreshLog, handoverComment: createdHandoverComment };
    } else {
      const fullDeal = await tx.opportunity.update({
        where: { id: notification.referenceId! },
        data: { teamMembers: { connect: { id: session.user.id } } },
        select: pipelineOpportunitySelect,
      });
      await tx.activityLog.create({
        data: {
          content: `${session.user.name || 'Unknown'} joined the team`,
          type: 'SYSTEM_UPDATE', opportunityId: notification.referenceId!, userId: session.user.id,
        },
      });
      return { updatedDeal: fullDeal, handoverComment: null };
    }
  });

  if (accept && notification.referenceId) {
    invalidateOpportunityReadAccess(notification.referenceId);
    invalidatePipelineRecipientCache(notification.referenceId);
    const dealId = notification.referenceId;
    runBackgroundJob(async () => {
      if (handoverComment) {
        await notifyPrivatePipelineUpdate(dealId, {
          action: 'ACTIVITY_ADDED',
          dealId,
          activityLog: handoverComment,
        }).catch(() => {});
      }
      await notifyPrivatePipelineUpdate(
        dealId,
        {
          action: 'RECONCILE_OPPORTUNITY',
          dealId,
          deal: updatedDeal,
        },
        [previousDeal.ownerId, session.user.id],
      );
      void dispatchDashboardInvalidation({
        resources: ['leaderboard'],
      }).catch(() => {});
    });
  }

  return { success: true, deal: updatedDeal };
}
