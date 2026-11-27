import "server-only";

import prisma from "@/lib/prisma";
import {
  buildProductionFlowFlexMessage,
  buildTestLineFlexMessage,
  inferProductionFlowTone,
  type ProductionFlowLineTone,
} from "@/lib/line/line-flex";

const LINE_API_BASE = "https://api.line.me/v2/bot";
const DEFAULT_APP_PUBLIC_URL = "https://my-crm-tau-seven.vercel.app";

export function getLineConfig() {
  return {
    channelId: process.env.LINE_CHANNEL_ID || "",
    channelSecret: process.env.LINE_CHANNEL_SECRET || "",
    channelAccessToken: process.env.LINE_CHANNEL_ACCESS_TOKEN || "",
    botBasicId:
      process.env.LINE_BOT_BASIC_ID ||
      process.env.NEXT_PUBLIC_LINE_BOT_BASIC_ID ||
      "@694nilze",
    appPublicUrl: (
      process.env.APP_PUBLIC_URL ||
      process.env.NEXT_PUBLIC_APP_URL ||
      DEFAULT_APP_PUBLIC_URL
    ).replace(/\/+$/, ""),
  };
}

export function isLineMessagingConfigured(): boolean {
  const cfg = getLineConfig();
  return Boolean(cfg.channelAccessToken && cfg.channelSecret);
}

async function callLineApi(
  path: string,
  options: { method: "GET" | "POST"; body?: unknown }
): Promise<{ ok: boolean; status: number; data?: unknown; error?: string }> {
  const { channelAccessToken } = getLineConfig();
  if (!channelAccessToken) {
    return { ok: false, status: 0, error: "LINE_CHANNEL_ACCESS_TOKEN is not set" };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);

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
 * Fetches a linked user's LINE display name (zero quota cost).
 */
export async function getLineUserProfile(
  lineUserId: string
): Promise<{ displayName: string | null }> {
  if (!lineUserId) return { displayName: null };
  const res = await callLineApi(`/profile/${encodeURIComponent(lineUserId)}`, {
    method: "GET",
  });
  if (!res.ok) return { displayName: null };
  const data = (res.data || {}) as { displayName?: string };
  return { displayName: data.displayName || null };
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
  reserveId?: string | null;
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
      reserveId: params.reserveId,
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
