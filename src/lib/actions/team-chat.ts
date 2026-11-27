"use server";

import { after } from "next/server";
import prisma from "@/lib/prisma";
import {
  notifyPrivatePipelineUpdate,
  requireOpportunityAccess,
  requirePipelineActor,
} from "@/lib/pipeline-security";
import { requireAnyMenuPermission } from "@/lib/access/menu-guard";
import { dispatchNotification } from "@/lib/notification-dispatcher";
import {
  buildTeamChatRealtimePayload,
  extractMentionedDepartmentIds,
  extractMentionedUserIds,
  stripMentionMarkupForPreview,
} from "@/lib/team-chat-mentions";

export interface DealTeamChatUserDTO {
  id: string;
  name: string | null;
  image: string | null;
  role: string;
  departments: { id: string; name: string }[];
}

export interface DealTeamChatLikeDTO {
  userId: string;
  userName: string | null;
}

export interface DealTeamChatReplyPreviewDTO {
  id: string;
  content: string;
  userId: string;
  userName: string | null;
}

export interface DealTeamChatMessageDTO {
  id: string;
  content: string;
  opportunityId: string;
  userId: string;
  parentId: string | null;
  isEdited: boolean;
  createdAt: string;
  updatedAt: string;
  user: DealTeamChatUserDTO;
  replyTo: DealTeamChatReplyPreviewDTO | null;
  likes: DealTeamChatLikeDTO[];
  replies: DealTeamChatMessageDTO[];
  mentionedUserIds?: string[];
  clientMessageId?: string;
}

const TEAM_CHAT_USER_SELECT = {
  id: true,
  name: true,
  image: true,
  role: true,
  departments: {
    select: {
      id: true,
      name: true,
    },
  },
} as const;

const TEAM_CHAT_MESSAGE_INCLUDE = {
  user: { select: TEAM_CHAT_USER_SELECT },
  mentions: { select: { mentionedUserId: true } },
  likes: {
    orderBy: { createdAt: "asc" as const },
    select: {
      userId: true,
      user: { select: { name: true } },
    },
  },
  parent: {
    select: {
      id: true,
      content: true,
      userId: true,
      user: { select: { name: true } },
    },
  },
} as const;

function runBackgroundJob(task: () => Promise<void> | void) {
  try {
    after(task);
  } catch {
    void Promise.resolve()
      .then(task)
      .catch((err) => {
        console.error("[TEAM-CHAT-BG-ERROR]", err);
      });
  }
}

type RawTeamChatMessage = {
  id: string;
  content: string;
  opportunityId: string;
  userId: string;
  parentId: string | null;
  isEdited: boolean;
  createdAt: Date;
  updatedAt: Date;
  user: {
    id: string;
    name: string | null;
    image: string | null;
    role: string;
    departments: { id: string; name: string }[];
  };
  parent?: {
    id: string;
    content: string;
    userId: string;
    user: { name: string | null };
  } | null;
  likes?: { userId: string; user: { name: string | null } }[];
  mentions?: { mentionedUserId: string }[];
};

function serializeTeamChatMessage(
  msg: RawTeamChatMessage,
  clientMessageId?: string
): DealTeamChatMessageDTO {
  return {
    id: msg.id,
    content: msg.content,
    opportunityId: msg.opportunityId,
    userId: msg.userId,
    parentId: msg.parentId,
    isEdited: msg.isEdited,
    createdAt: msg.createdAt.toISOString(),
    updatedAt: msg.updatedAt.toISOString(),
    user: {
      id: msg.user.id,
      name: msg.user.name,
      image: msg.user.image,
      role: msg.user.role,
      departments: msg.user.departments || [],
    },
    replyTo: msg.parent
      ? {
          id: msg.parent.id,
          content: msg.parent.content,
          userId: msg.parent.userId,
          userName: msg.parent.user?.name ?? null,
        }
      : null,
    likes: (msg.likes || []).map((l) => ({
      userId: l.userId,
      userName: l.user?.name ?? null,
    })),
    replies: [],
    ...(msg.mentions
      ? { mentionedUserIds: msg.mentions.map((m) => m.mentionedUserId) }
      : {}),
    ...(clientMessageId ? { clientMessageId } : {}),
  };
}

function summarizeMessageSnippet(content: string): string {
  const withoutAttachments = stripMentionMarkupForPreview(content)
    .replace(/\[ATTACHMENT:[^\]]+\]/g, "[Attachment]")
    .replace(/\s+/g, " ")
    .trim();
  if (!withoutAttachments) return "Sent an attachment in Team Chat";
  return withoutAttachments.length > 100
    ? `${withoutAttachments.slice(0, 100)}…`
    : withoutAttachments;
}

/**
 * Fetches flat chronological Team Chat messages (LINE-style: includes both root messages
 * and quoted replies in a unified stream, ordered newest-first for pagination and reversed
 * to oldest->newest in the UI).
 */
export async function getDealTeamChatMessages(
  opportunityId: string,
  limit = 60,
  cursor?: string
): Promise<{
  data: DealTeamChatMessageDTO[];
  nextCursor?: string;
  roomMembers: DealTeamChatUserDTO[];
}> {
  const { actor } = await requireOpportunityAccess(opportunityId, {
    capability: "deal:view",
  });
  await requireAnyMenuPermission(actor.id, actor.role, ["pipeline.teamChat"]);

  const safeLimit = Math.min(Math.max(1, limit), 100);
  const [rows, oppParticipants] = await Promise.all([
    prisma.dealTeamChatMessage.findMany({
      where: { opportunityId },
      take: safeLimit + 1,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      orderBy: { createdAt: "desc" },
      include: TEAM_CHAT_MESSAGE_INCLUDE,
    }),
    cursor
      ? Promise.resolve(null)
      : prisma.opportunity.findUnique({
          where: { id: opportunityId },
          select: {
            owner: { select: TEAM_CHAT_USER_SELECT },
            teamMembers: { select: TEAM_CHAT_USER_SELECT },
          },
        }),
  ]);

  let nextCursor: string | undefined;
  if (rows.length > safeLimit) {
    const popped = rows.pop();
    nextCursor = popped?.id;
  }

  // Deduplicate room members (owner + teamMembers)
  const memberMap = new Map<string, DealTeamChatUserDTO>();
  if (oppParticipants?.owner) {
    memberMap.set(oppParticipants.owner.id, {
      ...oppParticipants.owner,
      departments: oppParticipants.owner.departments || [],
    });
  }
  for (const m of oppParticipants?.teamMembers || []) {
    if (!memberMap.has(m.id)) {
      memberMap.set(m.id, {
        ...m,
        departments: m.departments || [],
      });
    }
  }

  return {
    data: rows.map((row) => serializeTeamChatMessage(row)),
    nextCursor,
    roomMembers: Array.from(memberMap.values()),
  };
}

/**
 * Adds a Team Chat message for a deal with structured Individual AND Department @mention tracking.
 * Strictly isolated from ActivityLog, Red/Yellow Card timers, Leaderboard XP, and AI Summary.
 */
export async function addDealTeamChatMessage(
  opportunityId: string,
  content: string,
  parentId?: string,
  clientMessageId?: string
): Promise<DealTeamChatMessageDTO> {
  const { actor } = await requireOpportunityAccess(opportunityId, {
    capability: "deal:comment",
  });
  await requireAnyMenuPermission(actor.id, actor.role, ["pipeline.teamChat"]);

  const trimmed = content.trim();
  if (!trimmed) {
    throw new Error("Message content cannot be empty");
  }
  if (trimmed.length > 10000) {
    throw new Error("Message is too long");
  }

  let parentAuthorId: string | null = null;
  if (parentId) {
    const parent = await prisma.dealTeamChatMessage.findUnique({
      where: { id: parentId },
      select: { id: true, opportunityId: true, userId: true },
    });
    if (!parent || parent.opportunityId !== opportunityId) {
      throw new Error("Invalid parent message");
    }
    parentAuthorId = parent.userId;
  }

  // Resolve authorized room participants (including their departments for @Department mentions)
  const opp = await prisma.opportunity.findUnique({
    where: { id: opportunityId },
    select: {
      topic: true,
      ownerId: true,
      owner: {
        select: { id: true, departments: { select: { id: true, name: true } } },
      },
      teamMembers: {
        select: { id: true, departments: { select: { id: true, name: true } } },
      },
    },
  });
  if (!opp) throw new Error("Opportunity not found");

  const participants = [
    ...(opp.owner ? [opp.owner] : []),
    ...opp.teamMembers,
  ];
  const roomParticipantIds = new Set<string>(participants.map((p) => p.id));

  // 1) Direct individual @mentions
  const rawUserMentionIds = extractMentionedUserIds(trimmed);
  // 2) Department @mentions -> expand to all room participants belonging to those departments
  const rawDeptMentionIds = extractMentionedDepartmentIds(trimmed);
  const deptMentionedUserIds: string[] = [];
  if (rawDeptMentionIds.length > 0) {
    const deptSet = new Set(rawDeptMentionIds);
    for (const p of participants) {
      if (p.departments.some((d) => deptSet.has(d.id))) {
        deptMentionedUserIds.push(p.id);
      }
    }
  }

  const candidateMentionIds = Array.from(
    new Set([...rawUserMentionIds, ...deptMentionedUserIds])
  ).filter((uid) => uid && uid !== actor.id);

  // Also include parentAuthorId in the same single authorization query if replying to someone else
  const shouldCheckParentAuthor = Boolean(
    parentAuthorId &&
      parentAuthorId !== actor.id &&
      !candidateMentionIds.includes(parentAuthorId)
  );
  const candidateAuthUserIds = shouldCheckParentAuthor
    ? [...candidateMentionIds, parentAuthorId!]
    : candidateMentionIds;

  // Verify mentioned / replied-to users are authorized participants (or ADMIN) with pipeline.teamChat permission
  let validMentionedIds: string[] = [];
  let canNotifyParentAuthor = false;
  if (candidateAuthUserIds.length > 0) {
    const eligibleUsers = await prisma.user.findMany({
      where: {
        id: { in: candidateAuthUserIds },
        OR: [
          { role: "ADMIN" },
          {
            id: { in: Array.from(roomParticipantIds) },
            departments: {
              some: {
                permissions: {
                  some: {
                    visible: true,
                    menuItem: { key: "pipeline.teamChat" },
                  },
                },
              },
            },
          },
        ],
      },
      select: { id: true },
    });
    const eligibleSet = new Set(eligibleUsers.map((u) => u.id));
    validMentionedIds = candidateMentionIds.filter((uid) => eligibleSet.has(uid));
    canNotifyParentAuthor = Boolean(
      shouldCheckParentAuthor && parentAuthorId && eligibleSet.has(parentAuthorId)
    );
  }

  const notifyTargets: Array<{ recipientId: string; title: string }> = [];
  for (const uid of validMentionedIds) {
    notifyTargets.push({
      recipientId: uid,
      title: `Mentioned you in Team Chat: ${opp.topic}`,
    });
  }
  if (canNotifyParentAuthor && parentAuthorId) {
    notifyTargets.push({
      recipientId: parentAuthorId,
      title: `Replied in Team Chat: ${opp.topic}`,
    });
  }
  const snippet = summarizeMessageSnippet(trimmed);

  // Persist message, structured mentions, and critical Bell notifications atomically in one transaction
  const { created, notifications } = await prisma.$transaction(async (tx) => {
    const msg = await tx.dealTeamChatMessage.create({
      data: {
        opportunityId,
        userId: actor.id,
        content: trimmed,
        parentId: parentId || null,
        ...(validMentionedIds.length > 0
          ? {
              mentions: {
                createMany: {
                  data: validMentionedIds.map((mentionedUserId) => ({
                    opportunityId,
                    mentionedUserId,
                    mentionedById: actor.id,
                  })),
                  skipDuplicates: true,
                },
              },
            }
          : {}),
      },
      include: TEAM_CHAT_MESSAGE_INCLUDE,
    });

    const createdNotifications =
      notifyTargets.length > 0
        ? await Promise.all(
            notifyTargets.map((target) =>
              tx.notification.create({
                data: {
                  type: "TEAM_CHAT_MESSAGE",
                  senderId: actor.id,
                  recipientId: target.recipientId,
                  referenceId: opportunityId,
                  title: target.title,
                  message: snippet,
                },
                include: {
                  sender: {
                    select: { id: true, name: true, image: true, role: true },
                  },
                },
              })
            )
          )
        : [];

    return { created: msg, notifications: createdNotifications };
  });

  const dto = serializeTeamChatMessage(created, clientMessageId);
  const realtimePayload = buildTeamChatRealtimePayload({
    action: "TEAM_CHAT_ADDED",
    dealId: opportunityId,
    message: dto,
    clientMessageId,
    mentionedUserIds: validMentionedIds,
  });

  runBackgroundJob(async () => {
    await notifyPrivatePipelineUpdate(opportunityId, realtimePayload);

    for (const n of notifications) {
      await dispatchNotification(n.recipientId, n);
    }
  });

  return dto;
}

/**
 * Toggles a Like reaction on a Team Chat message and broadcasts a lightweight delta.
 */
export async function toggleDealTeamChatLike(messageId: string): Promise<{
  messageId: string;
  liked: boolean;
  likes: DealTeamChatLikeDTO[];
}> {
  const actor = await requirePipelineActor();
  const existing = await prisma.dealTeamChatMessage.findUnique({
    where: { id: messageId },
    select: { id: true, opportunityId: true },
  });
  if (!existing) throw new Error("Message not found");

  await requireOpportunityAccess(existing.opportunityId, {
    actor,
    capability: "deal:view",
  });
  await requireAnyMenuPermission(actor.id, actor.role, ["pipeline.teamChat"]);

  const existingLike = await prisma.dealTeamChatLike.findUnique({
    where: {
      messageId_userId: { messageId, userId: actor.id },
    },
    select: { id: true },
  });

  let liked = false;
  if (existingLike) {
    await prisma.dealTeamChatLike.delete({ where: { id: existingLike.id } });
    liked = false;
  } else {
    await prisma.dealTeamChatLike.create({
      data: { messageId, userId: actor.id },
    });
    liked = true;
  }

  const allLikes = await prisma.dealTeamChatLike.findMany({
    where: { messageId },
    orderBy: { createdAt: "asc" },
    select: {
      userId: true,
      user: { select: { name: true } },
    },
  });

  const likes: DealTeamChatLikeDTO[] = allLikes.map((l) => ({
    userId: l.userId,
    userName: l.user?.name ?? null,
  }));

  runBackgroundJob(async () => {
    await notifyPrivatePipelineUpdate(existing.opportunityId, {
      action: "TEAM_CHAT_LIKED",
      dealId: existing.opportunityId,
      messageId,
      likes,
    });
  });

  return { messageId, liked, likes };
}

/**
 * Returns unread @mention counts per opportunityId for the authenticated user.
 */
export async function getUnreadTeamChatMentionCounts(
  opportunityIds: string[]
): Promise<Record<string, number>> {
  const actor = await requirePipelineActor();
  const safeIds = Array.from(
    new Set(
      opportunityIds.filter((id) => typeof id === "string" && id.trim().length > 0)
    )
  ).slice(0, 500);
  if (safeIds.length === 0) return {};

  const grouped = await prisma.dealTeamChatMention.groupBy({
    by: ["opportunityId"],
    where: {
      mentionedUserId: actor.id,
      readAt: null,
      opportunityId: { in: safeIds },
    },
    _count: { _all: true },
  });

  const counts: Record<string, number> = {};
  for (const row of grouped) {
    if (row._count._all > 0) {
      counts[row.opportunityId] = row._count._all;
    }
  }
  return counts;
}

/**
 * Marks all unread @mentions in a deal's Team Chat as read for the authenticated user.
 */
export async function markDealTeamChatMentionsRead(
  opportunityId: string
): Promise<{ clearedCount: number }> {
  const { actor } = await requireOpportunityAccess(opportunityId, {
    capability: "deal:view",
  });
  await requireAnyMenuPermission(actor.id, actor.role, ["pipeline.teamChat"]);

  const res = await prisma.dealTeamChatMention.updateMany({
    where: {
      opportunityId,
      mentionedUserId: actor.id,
      readAt: null,
    },
    data: { readAt: new Date() },
  });

  return { clearedCount: res.count };
}

export async function editDealTeamChatMessage(
  messageId: string,
  content: string
): Promise<DealTeamChatMessageDTO> {
  const actor = await requirePipelineActor();
  const existing = await prisma.dealTeamChatMessage.findUnique({
    where: { id: messageId },
    select: { id: true, opportunityId: true, userId: true },
  });
  if (!existing) throw new Error("Message not found");

  await requireOpportunityAccess(existing.opportunityId, {
    actor,
    capability: "deal:comment",
  });
  await requireAnyMenuPermission(actor.id, actor.role, ["pipeline.teamChat"]);

  if (existing.userId !== actor.id && actor.role !== "ADMIN") {
    throw new Error("Forbidden");
  }

  const trimmed = content.trim();
  if (!trimmed) throw new Error("Message content cannot be empty");
  if (trimmed.length > 10000) throw new Error("Message is too long");

  const updated = await prisma.dealTeamChatMessage.update({
    where: { id: messageId },
    data: {
      content: trimmed,
      isEdited: true,
    },
    include: TEAM_CHAT_MESSAGE_INCLUDE,
  });

  const dto = serializeTeamChatMessage(updated);
  const realtimePayload = buildTeamChatRealtimePayload({
    action: "TEAM_CHAT_UPDATED",
    dealId: existing.opportunityId,
    message: dto,
  });

  runBackgroundJob(async () => {
    await notifyPrivatePipelineUpdate(existing.opportunityId, realtimePayload);
  });

  return dto;
}

export async function deleteDealTeamChatMessage(
  messageId: string
): Promise<{ success: true; id: string }> {
  const actor = await requirePipelineActor();
  const existing = await prisma.dealTeamChatMessage.findUnique({
    where: { id: messageId },
    select: { id: true, opportunityId: true, userId: true },
  });
  if (!existing) throw new Error("Message not found");

  await requireOpportunityAccess(existing.opportunityId, {
    actor,
    capability: "deal:comment",
  });
  await requireAnyMenuPermission(actor.id, actor.role, ["pipeline.teamChat"]);

  if (existing.userId !== actor.id && actor.role !== "ADMIN") {
    throw new Error("Forbidden");
  }

  await prisma.dealTeamChatMessage.delete({
    where: { id: messageId },
  });

  runBackgroundJob(async () => {
    await notifyPrivatePipelineUpdate(existing.opportunityId, {
      action: "TEAM_CHAT_DELETED",
      dealId: existing.opportunityId,
      messageId,
    });
  });

  return { success: true, id: messageId };
}
