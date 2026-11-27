"use server";

import crypto from "crypto";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import prisma from "@/lib/prisma";
import {
  getLineConfig,
  isLineMessagingConfigured,
  sendTestLineNotificationToUser,
} from "@/lib/line/line-messaging";

export interface MyLineIntegrationStatus {
  isConfigured: boolean;
  botBasicId: string;
  isLinked: boolean;
  lineDisplayName: string | null;
  lineNotifyEnabled: boolean;
  activeLinkCode: string | null;
  activeLinkCodeExpiresAt: string | null;
}

async function requireAuthenticatedUserId(): Promise<{
  id: string;
  name: string;
}> {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    throw new Error("Unauthorized");
  }
  return {
    id: session.user.id,
    name: session.user.name || session.user.email || "User",
  };
}

export async function getMyLineIntegrationStatus(): Promise<MyLineIntegrationStatus> {
  const actor = await requireAuthenticatedUserId();
  const { botBasicId } = getLineConfig();
  const isConfigured = isLineMessagingConfigured();

  const user = await prisma.user.findUnique({
    where: { id: actor.id },
    select: {
      lineUserId: true,
      lineDisplayName: true,
      lineNotifyEnabled: true,
      lineLinkCode: true,
      lineLinkCodeExpiresAt: true,
    },
  });

  const now = Date.now();
  const hasValidCode = Boolean(
    user?.lineLinkCode &&
      user.lineLinkCodeExpiresAt &&
      user.lineLinkCodeExpiresAt.getTime() > now
  );

  return {
    isConfigured,
    botBasicId,
    isLinked: Boolean(user?.lineUserId),
    lineDisplayName: user?.lineDisplayName ?? null,
    lineNotifyEnabled: user?.lineNotifyEnabled ?? true,
    activeLinkCode: hasValidCode ? user!.lineLinkCode! : null,
    activeLinkCodeExpiresAt: hasValidCode
      ? user!.lineLinkCodeExpiresAt!.toISOString()
      : null,
  };
}

export async function generateMyLineLinkCode(): Promise<{
  code: string;
  expiresAt: string;
}> {
  const actor = await requireAuthenticatedUserId();
  if (!isLineMessagingConfigured()) {
    throw new Error("LINE Messaging API is not configured on this server");
  }

  const expiresAt = new Date(Date.now() + 10 * 60 * 1000); // 10 minutes

  for (let attempt = 0; attempt < 5; attempt++) {
    const code = String(crypto.randomInt(100000, 1000000));
    try {
      await prisma.user.update({
        where: { id: actor.id },
        data: {
          lineLinkCode: code,
          lineLinkCodeExpiresAt: expiresAt,
        },
      });
      return { code, expiresAt: expiresAt.toISOString() };
    } catch {
      // Retry on rare unique-code collision
    }
  }

  throw new Error("ไม่สามารถสร้างรหัสเชื่อมต่อได้ กรุณาลองใหม่อีกครั้ง");
}

export async function toggleMyLineNotifications(
  enabled: boolean
): Promise<{ lineNotifyEnabled: boolean }> {
  const actor = await requireAuthenticatedUserId();
  const updated = await prisma.user.update({
    where: { id: actor.id },
    data: { lineNotifyEnabled: Boolean(enabled) },
    select: { lineNotifyEnabled: true },
  });
  return { lineNotifyEnabled: updated.lineNotifyEnabled };
}

export async function disconnectMyLineAccount(): Promise<{ success: true }> {
  const actor = await requireAuthenticatedUserId();
  await prisma.user.update({
    where: { id: actor.id },
    data: {
      lineUserId: null,
      lineDisplayName: null,
      lineLinkCode: null,
      lineLinkCodeExpiresAt: null,
    },
  });
  return { success: true };
}

export async function sendMyTestLineNotification(): Promise<{
  ok: boolean;
  error?: string;
}> {
  const actor = await requireAuthenticatedUserId();
  const user = await prisma.user.findUnique({
    where: { id: actor.id },
    select: { lineUserId: true, name: true },
  });
  if (!user?.lineUserId) {
    return { ok: false, error: "ยังไม่ได้เชื่อมต่อบัญชี LINE" };
  }
  return sendTestLineNotificationToUser({
    lineUserId: user.lineUserId,
    userName: user.name || actor.name,
  });
}
