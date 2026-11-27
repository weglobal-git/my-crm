/**
 * Canonical mention token grammar for Team Chat:
 *   - Individual member: @[Display Name](userId)
 *   - Department group:  @[Department Name](dept:departmentId)
 *
 * Stored cleanly in `DealTeamChatMessage.content` and indexed in `DealTeamChatMention`
 * so mentions survive renames, render as crisp inline pills, and never break plain search.
 */

export const DEPT_MENTION_PREFIX = "dept:";
export const MENTION_TOKEN_REGEX =
  /@\[([^\]]+)\]\(((?:dept:)?[a-zA-Z0-9_-]+)\)/g;

export type MentionSegment =
  | { type: "text"; value: string }
  | { type: "mention"; name: string; userId: string }
  | { type: "dept_mention"; name: string; departmentId: string };

export function formatMentionToken(name: string, userId: string): string {
  const safeName = name.replace(/[\[\]]/g, "").trim() || "Member";
  return `@[${safeName}](${userId})`;
}

export function formatDepartmentMentionToken(
  departmentName: string,
  departmentId: string
): string {
  const safeName = departmentName.replace(/[\[\]]/g, "").trim() || "Department";
  return `@[${safeName}](${DEPT_MENTION_PREFIX}${departmentId})`;
}

/**
 * Extracts unique individual mentioned user IDs from canonical `@[Name](userId)` tokens.
 * Excludes department tokens (`dept:...`).
 */
export function extractMentionedUserIds(content: string): string[] {
  if (!content) return [];
  const ids = new Set<string>();
  const regex = new RegExp(MENTION_TOKEN_REGEX.source, "g");
  let match: RegExpExecArray | null;
  while ((match = regex.exec(content)) !== null) {
    const rawId = match[2];
    if (rawId && !rawId.startsWith(DEPT_MENTION_PREFIX)) {
      ids.add(rawId);
    }
  }
  return Array.from(ids);
}

/**
 * Extracts unique mentioned department IDs from canonical `@[Dept](dept:deptId)` tokens.
 */
export function extractMentionedDepartmentIds(content: string): string[] {
  if (!content) return [];
  const ids = new Set<string>();
  const regex = new RegExp(MENTION_TOKEN_REGEX.source, "g");
  let match: RegExpExecArray | null;
  while ((match = regex.exec(content)) !== null) {
    const rawId = match[2];
    if (rawId && rawId.startsWith(DEPT_MENTION_PREFIX)) {
      const deptId = rawId.slice(DEPT_MENTION_PREFIX.length);
      if (deptId) ids.add(deptId);
    }
  }
  return Array.from(ids);
}

/**
 * Splits message text into alternating plain text, member mention, and department mention segments
 * for rendering inline mention pills.
 */
export function parseMentionSegments(content: string): MentionSegment[] {
  if (!content) return [];
  const segments: MentionSegment[] = [];
  const regex = new RegExp(MENTION_TOKEN_REGEX.source, "g");
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(content)) !== null) {
    if (match.index > lastIndex) {
      segments.push({
        type: "text",
        value: content.slice(lastIndex, match.index),
      });
    }
    const rawId = match[2];
    if (rawId.startsWith(DEPT_MENTION_PREFIX)) {
      segments.push({
        type: "dept_mention",
        name: match[1],
        departmentId: rawId.slice(DEPT_MENTION_PREFIX.length),
      });
    } else {
      segments.push({
        type: "mention",
        name: match[1],
        userId: rawId,
      });
    }
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < content.length) {
    segments.push({
      type: "text",
      value: content.slice(lastIndex),
    });
  }

  return segments;
}

/**
 * Converts canonical `@[Display Name](userId)` and `@[Dept](dept:id)` into readable `@Display Name`
 * for Bell notifications, quoted reply snippets, and search matching.
 */
export function stripMentionMarkupForPreview(content: string): string {
  if (!content) return "";
  return content.replace(
    new RegExp(MENTION_TOKEN_REGEX.source, "g"),
    (_full, name: string) => `@${name}`
  );
}

const ATTACHMENT_BLOCK_REGEX = /\n?\[ATTACHMENT:[^\]]+\]/g;

/**
 * Splits a message into its editable text body and preserved raw `[ATTACHMENT:...]` blocks
 * so editing message copy never exposes raw URLs or accidentally deletes attachments.
 */
export function splitMessageAttachments(content: string): {
  textBody: string;
  attachmentSuffix: string;
} {
  if (!content) return { textBody: "", attachmentSuffix: "" };
  const attachments: string[] = [];
  const textBody = content
    .replace(ATTACHMENT_BLOCK_REGEX, (match) => {
      const cleaned = match.trim();
      if (cleaned) attachments.push(cleaned);
      return "";
    })
    .trim();
  return {
    textBody,
    attachmentSuffix:
      attachments.length > 0 ? `\n${attachments.join("\n")}` : "",
  };
}

/**
 * Conservative UTF-8 byte cap below Pusher's 10KB per-event hard limit.
 * Thai characters consume 3 bytes in UTF-8, so long messages must fall back to a compact invalidation envelope.
 */
export const MAX_TEAM_CHAT_PUSHER_BYTES = 7500;

export function buildTeamChatRealtimePayload<TMessage extends { id: string }>(input: {
  action: "TEAM_CHAT_ADDED" | "TEAM_CHAT_UPDATED";
  dealId: string;
  message: TMessage;
  clientMessageId?: string;
  mentionedUserIds?: string[];
  maxBytes?: number;
}): Record<string, unknown> {
  const fullPayload: Record<string, unknown> = {
    action: input.action,
    dealId: input.dealId,
    message: input.message,
    ...(input.clientMessageId ? { clientMessageId: input.clientMessageId } : {}),
    ...(input.mentionedUserIds !== undefined
      ? { mentionedUserIds: input.mentionedUserIds }
      : {}),
  };

  const limit = input.maxBytes ?? MAX_TEAM_CHAT_PUSHER_BYTES;
  const serializedBytes = new TextEncoder().encode(
    JSON.stringify(fullPayload)
  ).length;

  if (serializedBytes <= limit) {
    return fullPayload;
  }

  return {
    action: input.action,
    dealId: input.dealId,
    messageId: input.message.id,
    requiresRefetch: true,
    ...(input.clientMessageId ? { clientMessageId: input.clientMessageId } : {}),
    ...(input.mentionedUserIds !== undefined
      ? { mentionedUserIds: input.mentionedUserIds }
      : {}),
  };
}
