import "server-only";

import prisma from "@/lib/prisma";
import {
  buildProductionFlowFlexMessage,
  buildTestLineFlexMessage,
  getLineTokenValidationError,
  inferProductionFlowTone,
  type ProductionFlowLineTone,
} from "@/lib/line/line-flex";

const LINE_API_BASE = "https://api.line.me/v2/bot";
const DEFAULT_APP_PUBLIC_URL = "https://my-crm-tau-seven.vercel.app";

let cachedWebhookStatus: {
  checkedAt: number;
  result: { ok: boolean; endpoint?: string | null; active?: boolean | null; error?: string };
} | null = null;

export function getLineConfig() {
  return {
    channelId: (process.env.LINE_CHANNEL_ID || "").trim(),
    channelSecret: (process.env.LINE_CHANNEL_SECRET || "").trim(),
    channelAccessToken: (process.env.LINE_CHANNEL_ACCESS_TOKEN || "").trim(),
    botBasicId: (
      process.env.LINE_BOT_BASIC_ID ||
      process.env.NEXT_PUBLIC_LINE_BOT_BASIC_ID ||
      "@694nilze"
    ).trim(),
    appPublicUrl: (
      process.env.APP_PUBLIC_URL ||
      process.env.NEXT_PUBLIC_APP_URL ||
      DEFAULT_APP_PUBLIC_URL
    )
      .trim()
      .replace(/\/+$/, ""),
  };
}

export function isLineMessagingConfigured(): boolean {
  const cfg = getLineConfig();
  return Boolean(cfg.channelAccessToken && cfg.channelSecret);
}

export function getLineAccessTokenError(): string | null {
  const { channelAccessToken } = getLineConfig();
  return getLineTokenValidationError(channelAccessToken);
}

async function callLineApi(
  path: string,
  options: { method: "GET" | "POST"; body?: unknown; timeoutMs?: number }
): Promise<{ ok: boolean; status: number; data?: unknown; error?: string }> {
  const { channelAccessToken } = getLineConfig();
  const tokenErr = getLineTokenValidationError(channelAccessToken);
  if (tokenErr) {
    return { ok: false, status: 0, error: tokenErr };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? 8000);

  try {
    const res = await fetch(`${LINE_API_BASE}${path}`, {
      method: options.method,
      headers: {
        Authorization: `Bearer ${channelAccessToken}`,
        ...(options.body ? { "Content-Type": "application/json" } : {}),
      },
      ...(options.body ? { body: JSON.stringify(options.body) } : {}),
      signal: controller.signal,
    });

    const text = await res.text();
    let parsed: unknown = undefined;
    try {
      parsed = text ? JSON.parse(text) : undefined;
    } catch {
      parsed = text;
    }

    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        data: parsed,
        error: `LINE API ${res.status}: ${text.slice(0, 300)}`,
      };
    }

    return { ok: true, status: res.status, data: parsed };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      error: err instanceof Error ? err.message : "LINE API network error",
    };
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Verifies the configured LINE OA credentials via GET /v2/bot/info (zero quota cost).
 */
export async function getLineBotInfo(): Promise<{
  ok: boolean;
  displayName?: string;
  basicId?: string;
  userId?: string;
  error?: string;
}> {
  const res = await callLineApi("/info", { method: "GET" });
  if (!res.ok) return { ok: false, error: res.error };
  const data = (res.data || {}) as {
    displayName?: string;
    basicId?: string;
    userId?: string;
  };
  return {
    ok: true,
    displayName: data.displayName,
    basicId: data.basicId,
    userId: data.userId,
  };
}

/**
 * Checks the configured LINE Messaging API webhook endpoint & active toggle (zero quota cost).
 * Cached in-memory for 30s so polling /profile never adds repeated external network latency.
 */
export async function getLineWebhookStatus(forceRefresh = false): Promise<{
  ok: boolean;
  endpoint?: string | null;
  active?: boolean | null;
  error?: string;
}> {
  const now = Date.now();
  if (!forceRefresh && cachedWebhookStatus && now - cachedWebhookStatus.checkedAt < 30_000) {
    return cachedWebhookStatus.result;
  }
  const res = await callLineApi("/channel/webhook/endpoint", {
    method: "GET",
    timeoutMs: 4000,
  });
  if (!res.ok) {
    const failed = { ok: false, error: res.error };
    cachedWebhookStatus = { checkedAt: now, result: failed };
    return failed;
  }
  const data = (res.data || {}) as {
    endpoint?: string;
    active?: boolean;
  };
  const result = {
    ok: true,
    endpoint: data.endpoint ?? null,
    active: typeof data.active === "boolean" ? data.active : null,
  };
  cachedWebhookStatus = { checkedAt: now, result };
  return result;
}

/**
 * Fetches a linked user's LINE display name (zero quota cost, fast 3s timeout).
 */
export async function getLineUserProfile(
  lineUserId: string
): Promise<{ displayName: string | null }> {
  if (!lineUserId) return { displayName: null };
  const res = await callLineApi(`/profile/${encodeURIComponent(lineUserId)}`, {
    method: "GET",
    timeoutMs: 3000,
  });
  if (!res.ok) return { displayName: null };
  const data = (res.data || {}) as { displayName?: string };
  return { displayName: data.displayName || null };
}

/**
 * Fetches a LINE Group's summary (groupName & pictureUrl) via Messaging API (0 quota cost).
 */
export async function getLineGroupSummary(
  groupId: string
): Promise<{ groupName: string | null; pictureUrl?: string | null }> {
  if (!groupId) return { groupName: null };
  const res = await callLineApi(`/group/${encodeURIComponent(groupId)}/summary`, {
    method: "GET",
    timeoutMs: 4000,
  });
  if (!res.ok) return { groupName: null };
  const data = (res.data || {}) as { groupName?: string; pictureUrl?: string };
  return {
    groupName: data.groupName || null,
    pictureUrl: data.pictureUrl || null,
  };
}

/**
 * Fetches a LINE Group member's profile display name (0 quota cost).
 */
export async function getLineGroupMemberProfile(
  groupId: string,
  userId: string
): Promise<{ displayName: string | null }> {
  if (!groupId || !userId) return { displayName: null };
  const res = await callLineApi(
    `/group/${encodeURIComponent(groupId)}/member/${encodeURIComponent(userId)}`,
    { method: "GET", timeoutMs: 3000 }
  );
  if (!res.ok) return { displayName: null };
  const data = (res.data || {}) as { displayName?: string };
  return { displayName: data.displayName || null };
}

/**
 * Downloads binary content (audio / image / file) of a LINE message from api-data.line.me.
 * Capped at maxBytes (default 8MB) to keep serverless memory predictable.
 */
export async function downloadLineMessageContent(
  messageId: string,
  maxBytes: number = 8 * 1024 * 1024
): Promise<{ ok: boolean; buffer?: Buffer; mimeType?: string; error?: string }> {
  const { channelAccessToken } = getLineConfig();
  const tokenErr = getLineTokenValidationError(channelAccessToken);
  if (tokenErr) return { ok: false, error: tokenErr };

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12_000);

  try {
    const res = await fetch(
      `https://api-data.line.me/v2/bot/message/${encodeURIComponent(messageId)}/content`,
      {
        method: "GET",
        headers: { Authorization: `Bearer ${channelAccessToken}` },
        signal: controller.signal,
      }
    );
    if (!res.ok) {
      return { ok: false, error: `LINE Data API ${res.status}` };
    }
    const contentLength = Number(res.headers.get("content-length") || 0);
    if (contentLength > maxBytes) {
      return { ok: false, error: `File exceeds ${Math.round(maxBytes / 1024 / 1024)}MB limit` };
    }
    const arrayBuf = await res.arrayBuffer();
    if (arrayBuf.byteLength > maxBytes) {
      return { ok: false, error: `File exceeds ${Math.round(maxBytes / 1024 / 1024)}MB limit` };
    }
    const mimeType =
      (res.headers.get("content-type") || "application/octet-stream").split(";")[0].trim();
    return {
      ok: true,
      buffer: Buffer.from(arrayBuf),
      mimeType,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Failed to download LINE media",
    };
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Sends a text message to a LINE userId or groupId via Push API.
 * For external customer groups, MUST ONLY be invoked after explicit human Approve confirmation.
 */
export async function pushLineText(
  to: string,
  text: string
): Promise<{ ok: boolean; error?: string }> {
  if (!to || !text.trim()) {
    return { ok: false, error: "Missing recipient or text" };
  }
  const res = await callLineApi("/message/push", {
    method: "POST",
    body: {
      to,
      messages: [{ type: "text", text: text.trim().slice(0, 4900) }],
    },
  });
  if (!res.ok) {
    console.error("[LINE-PUSH-TEXT-ERROR]", res.error);
    return { ok: false, error: res.error };
  }
  return { ok: true };
}

/**
 * Sends a Reply message using a webhook replyToken (FREE — 0 monthly push quota).
 */
export async function replyLineText(
  replyToken: string,
  text: string
): Promise<boolean> {
  if (!replyToken || !text.trim()) return false;
  const res = await callLineApi("/message/reply", {
    method: "POST",
    body: {
      replyToken,
      messages: [{ type: "text", text }],
    },
  });
  if (!res.ok) {
    console.error("[LINE-REPLY-ERROR]", res.error);
    return false;
  }
  return true;
}

/**
 * Sends a Flex Message via LINE Multicast API (chunks up to 500 user IDs per request).
 * Never throws so Production Flow commits and Pusher updates are never disrupted.
 */
export async function multicastLineFlex(
  lineUserIds: string[],
  altText: string,
  contents: Record<string, unknown>
): Promise<{ ok: boolean; sentCount: number; error?: string }> {
  if (!isLineMessagingConfigured()) {
    return { ok: false, sentCount: 0, error: "LINE Messaging API not configured" };
  }

  const uniqueIds = Array.from(
    new Set(lineUserIds.map((id) => id.trim()).filter((id) => id.length > 0))
  );
  if (uniqueIds.length === 0) {
    return { ok: true, sentCount: 0 };
  }

  let sentCount = 0;
  let lastError: string | undefined;

  for (let i = 0; i < uniqueIds.length; i += 500) {
    const batch = uniqueIds.slice(i, i + 500);
    const res = await callLineApi("/message/multicast", {
      method: "POST",
      body: {
        to: batch,
        messages: [
          {
            type: "flex",
            altText,
            contents,
          },
        ],
      },
    });
    if (res.ok) {
      sentCount += batch.length;
    } else {
      lastError = res.error;
      console.error("[LINE-MULTICAST-ERROR]", res.error);
    }
  }

  return {
    ok: sentCount > 0 && !lastError,
    sentCount,
    ...(lastError ? { error: lastError } : {}),
  };
}

/**
 * Dispatches 1-to-1 LINE Flex Message notifications ONLY for Production Flow events
 * to recipients who have linked their LINE account and enabled LINE alerts.
 */
export async function sendProductionFlowLineNotifications(params: {
  opportunityId: string;
  dealTopic: string;
  companyName?: string | null;
  codeName?: string | null;
  reserveId?: string | null;
  invoiceId?: string | null;
  actorName?: string | null;
  type: "PROGRESS_HANDOFF" | "PROGRESS_DATE_CONFIRMED";
  title: string;
  message: string;
  recipientUserIds: string[];
  tone?: ProductionFlowLineTone;
}): Promise<{ sentCount: number }> {
  if (!isLineMessagingConfigured() || params.recipientUserIds.length === 0) {
    return { sentCount: 0 };
  }

  try {
    const linkedUsers = await prisma.user.findMany({
      where: {
        id: { in: params.recipientUserIds },
        lineUserId: { not: null },
        lineNotifyEnabled: true,
      },
      select: { lineUserId: true },
    });

    const lineUserIds = linkedUsers
      .map((u) => u.lineUserId)
      .filter((id): id is string => Boolean(id));

    if (lineUserIds.length === 0) {
      return { sentCount: 0 };
    }

    const { appPublicUrl } = getLineConfig();
    const flex = buildProductionFlowFlexMessage({
      opportunityId: params.opportunityId,
      dealTopic: params.dealTopic,
      companyName: params.companyName,
      codeName: params.codeName,
      reserveId: params.reserveId,
      invoiceId: params.invoiceId,
      actorName: params.actorName,
      title: params.title,
      message: params.message,
      tone:
        params.tone ??
        inferProductionFlowTone(params.type, params.title, params.message),
      appBaseUrl: appPublicUrl,
    });

    const result = await multicastLineFlex(
      lineUserIds,
      flex.altText,
      flex.contents
    );
    return { sentCount: result.sentCount };
  } catch (err) {
    console.error("[LINE-PRODUCTION-FLOW-ERROR]", err);
    return { sentCount: 0 };
  }
}

/**
 * Sends a single test Flex Message directly to a linked LINE user from /profile.
 */
export async function sendTestLineNotificationToUser(params: {
  lineUserId: string;
  userName: string;
}): Promise<{ ok: boolean; error?: string }> {
  const { appPublicUrl } = getLineConfig();
  const flex = buildTestLineFlexMessage(params.userName, appPublicUrl);
  const res = await multicastLineFlex(
    [params.lineUserId],
    flex.altText,
    flex.contents
  );
  return { ok: res.ok, error: res.error };
}
