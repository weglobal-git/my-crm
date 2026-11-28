import type {
  DealTeamChatLikeDTO,
  DealTeamChatMessageDTO,
  DealTeamChatUserDTO,
} from "@/lib/actions/team-chat";

/**
 * Pure cache reducer for Team Chat realtime events.
 * Kept in a UI-free module so KanbanBoard, OperationsBoard, and EditDealPanel
 * can reconcile Team Chat SWR caches without bundling DealTeamChatTab (~1.4k LOC).
 */
export function applyTeamChatEvent<
  T extends {
    data: DealTeamChatMessageDTO[];
    nextCursor?: string;
    roomMembers?: DealTeamChatUserDTO[];
  }
>(
  current: T | undefined,
  event: {
    action?: string;
    message?: DealTeamChatMessageDTO;
    messageId?: string;
    clientMessageId?: string;
    likes?: DealTeamChatLikeDTO[];
  }
): T | undefined {
  if (!current) return current;
  const msg = event.message;

  if (event.action === "TEAM_CHAT_ADDED" && msg) {
    const incomingClientId = event.clientMessageId || msg.clientMessageId;
    if (current.data.some((m) => m.id === msg.id)) return current;
    const withoutOptimistic = incomingClientId
      ? current.data.filter((m) => m.clientMessageId !== incomingClientId)
      : current.data;
    return {
      ...current,
      data: [msg, ...withoutOptimistic],
    };
  }

  if (event.action === "TEAM_CHAT_UPDATED" && msg) {
    return {
      ...current,
      data: current.data.map((m) => (m.id === msg.id ? msg : m)),
    };
  }

  if (
    event.action === "TEAM_CHAT_LIKED" &&
    event.messageId &&
    Array.isArray(event.likes)
  ) {
    return {
      ...current,
      data: current.data.map((m) =>
        m.id === event.messageId ? { ...m, likes: event.likes! } : m
      ),
    };
  }

  if (event.action === "TEAM_CHAT_DELETED" && event.messageId) {
    return {
      ...current,
      data: current.data.filter(
        (m) => m.id !== event.messageId && m.parentId !== event.messageId
      ),
    };
  }

  return current;
}
