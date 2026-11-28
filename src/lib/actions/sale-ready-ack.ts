"use server";

import prisma from "@/lib/prisma";
import { getCachedServerSession } from "@/lib/auth";
import { safePusherTrigger } from "@/lib/pusher-server";
import { requireOpportunityAccess } from "@/lib/pipeline-security";
import { requireAnyMenuPermission } from "@/lib/access/menu-guard";
import { addActivityLogForActor } from "@/lib/pipeline-activity-service";
import {
  buildSaleReadyActivityNote,
  type SaleReadyAckAlertDTO,
} from "@/lib/progress/sale-ready-ack";
import {
  executeSaleReadyAlertAcknowledge,
  reconcileDueSaleReadyAckAlerts,
  serializeSaleReadyAckAlert,
} from "@/lib/progress/sale-ready-ack-server";

async function requireSessionUser(): Promise<{ id: string; role: string }> {
  const session = await getCachedServerSession();
  if (!session?.user?.id) {
    throw new Error("Unauthorized");
  }
  return {
    id: session.user.id,
    role: ((session.user as Record<string, unknown>).role as string) || "GENERAL",
  };
}

/**
 * Fetches all un-dismissed SaleReadyAckAlerts for the logged-in user.
 * Also runs a fast scoped auto-ack reconciliation for any due alerts of this user
 * so SLA never slips even when external cron is delayed or in local dev.
 */
export async function getMyPendingSaleReadyAlerts(): Promise<
  SaleReadyAckAlertDTO[]
> {
  const user = await requireSessionUser();

  await reconcileDueSaleReadyAckAlerts({ ownerId: user.id }).catch((err) => {
    console.error("[SALE-READY-ACK-RECONCILE-ERROR]", err);
  });

  const rows = await prisma.saleReadyAckAlert.findMany({
    where: {
      ownerId: user.id,
      dismissedAt: null,
      status: { not: "SUPERSEDED" },
    },
    orderBy: { createdAt: "desc" },
    take: 20,
  });

  return rows.map(serializeSaleReadyAckAlert);
}

/**
 * One-click Acknowledged action directly from the top-right Stacked Card UI:
 * 1) Updates Production Flow (Stage 4 COMPLETED + factoryReadyDateAcknowledgedAt + goodsReadyDate)
 * 2) Logs the full customer notification message to Deal Activity
 * 3) Marks alert dismissed across all tabs (client copies customer message synchronously on click)
 */
export async function acknowledgeSaleReadyAlert(
  alertId: string
): Promise<{ alert: SaleReadyAckAlertDTO }> {
  const user = await requireSessionUser();
  const target = await prisma.saleReadyAckAlert.findUnique({
    where: { id: alertId },
    select: { id: true, ownerId: true },
  });
  if (!target) throw new Error("Alert not found");
  if (target.ownerId !== user.id && user.role !== "ADMIN") {
    throw new Error("Forbidden");
  }

  const res = await executeSaleReadyAlertAcknowledge({
    alertId,
    mode: "MANUAL",
    actorId: user.id,
    alsoLogActivity: true,
    alsoDismiss: true,
  });
  if (!res.alert) throw new Error("Alert not found");
  return { alert: res.alert };
}

/**
 * Records that Sale copied the English customer chat message from the popup.
 */
export async function markSaleReadyAlertCopied(
  alertId: string
): Promise<{ alert: SaleReadyAckAlertDTO }> {
  const user = await requireSessionUser();
  const target = await prisma.saleReadyAckAlert.findUnique({
    where: { id: alertId },
  });
  if (!target) throw new Error("ไม่พบรายการแจ้งเตือนนี้");
  if (target.ownerId !== user.id && user.role !== "ADMIN") {
    throw new Error("Forbidden");
  }

  const updated = target.copiedMessageAt
    ? target
    : await prisma.saleReadyAckAlert.update({
        where: { id: alertId },
        data: { copiedMessageAt: new Date() },
      });

  const dto = serializeSaleReadyAckAlert(updated);
  safePusherTrigger(`private-user-${updated.ownerId}`, "sale-ready-alert-updated", dto);
  return { alert: dto };
}

/**
 * Logs a clean Thai confirmation entry directly into the deal's Activity Feed
 * (idempotent per alert so Sale cannot accidentally create duplicate records).
 */
export async function logSaleReadyAlertToActivity(
  alertId: string
): Promise<{ alert: SaleReadyAckAlertDTO; alreadyLogged: boolean }> {
  const user = await requireSessionUser();
  const target = await prisma.saleReadyAckAlert.findUnique({
    where: { id: alertId },
  });
  if (!target) throw new Error("ไม่พบรายการแจ้งเตือนนี้");
  if (target.ownerId !== user.id && user.role !== "ADMIN") {
    throw new Error("Forbidden");
  }

  if (target.activityLoggedAt) {
    return { alert: serializeSaleReadyAckAlert(target), alreadyLogged: true };
  }

  const { actor } = await requireOpportunityAccess(target.opportunityId, {
    capability: "deal:comment",
  });
  await requireAnyMenuPermission(actor.id, actor.role, ["pipeline.activity"]);

  const content = buildSaleReadyActivityNote({
    confirmedReadyDate: target.confirmedReadyDate,
    freeStorageUntilDate: target.freeStorageUntilDate,
    companyName: target.companyName,
    codeName: target.codeName,
  });

  await addActivityLogForActor(actor, {
    opportunityId: target.opportunityId,
    content,
  });

  const updated = await prisma.saleReadyAckAlert.update({
    where: { id: alertId },
    data: { activityLoggedAt: new Date() },
  });

  const dto = serializeSaleReadyAckAlert(updated);
  safePusherTrigger(`private-user-${updated.ownerId}`, "sale-ready-alert-updated", dto);
  return { alert: dto, alreadyLogged: false };
}

/**
 * Dismisses an already-acknowledged SaleReadyAckAlert from the top-right popup stack
 * and syncs dismissal across all open browser tabs.
 */
export async function dismissSaleReadyAlert(
  alertId: string
): Promise<{ success: true }> {
  const user = await requireSessionUser();
  const target = await prisma.saleReadyAckAlert.findUnique({
    where: { id: alertId },
    select: { id: true, ownerId: true, status: true, opportunityId: true },
  });
  if (!target) return { success: true };
  if (target.ownerId !== user.id && user.role !== "ADMIN") {
    throw new Error("Forbidden");
  }
  if (target.status === "PENDING") {
    throw new Error("กรุณากดรับทราบก่อนปิดแจ้งเตือน");
  }

  await prisma.saleReadyAckAlert.update({
    where: { id: alertId },
    data: { dismissedAt: new Date() },
  });

  safePusherTrigger(
    `private-user-${target.ownerId}`,
    "sale-ready-alert-dismissed",
    { id: target.id, opportunityId: target.opportunityId }
  );

  return { success: true };
}
