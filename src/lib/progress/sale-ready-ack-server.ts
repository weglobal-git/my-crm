import "server-only";

import type { ProgressStepStatus, SaleReadyAckAlert } from "@prisma/client";
import prisma from "@/lib/prisma";
import { safePusherTrigger } from "@/lib/pusher-server";
import {
  notifyPrivatePipelineUpdate,
  type PipelineActor,
} from "@/lib/pipeline-security";
import { addActivityLogForActor } from "@/lib/pipeline-activity-service";
import {
  getCompanyHolidaysAction,
  getUserLeavesAction,
} from "@/lib/actions/holiday";
import {
  arePriorMandatoryStepsComplete,
  computeStepUnlockTransitions,
  summarizeFlowProgress,
  type EngineStepLike,
} from "@/lib/progress/flow-engine";
import {
  extractWarehouseCodeName,
  type ProgressStepConfig,
  type ProgressStepData,
} from "@/lib/progress/flow-types";
import {
  buildSaleReadyActivityNote,
  computeFreeStorageUntilDate,
  computeSaleReadySlaSchedule,
  type SaleReadyAckAlertDTO,
  type SaleReadyAckAlertStatus,
} from "@/lib/progress/sale-ready-ack";

export function serializeSaleReadyAckAlert(
  row: SaleReadyAckAlert
): SaleReadyAckAlertDTO {
  return {
    id: row.id,
    opportunityId: row.opportunityId,
    flowId: row.flowId,
    stepId: row.stepId,
    ownerId: row.ownerId,
    triggerAction: row.triggerAction,
    confirmedReadyDate: row.confirmedReadyDate.toISOString(),
    freeStorageUntilDate: row.freeStorageUntilDate.toISOString(),
    dealTopic: row.dealTopic,
    codeName: row.codeName,
    companyName: row.companyName,
    actorName: row.actorName,
    slaStartedAt: row.slaStartedAt.toISOString(),
    slaDeadlineAt: row.slaDeadlineAt.toISOString(),
    scheduledAutoAckAt: row.scheduledAutoAckAt.toISOString(),
    status: row.status as SaleReadyAckAlertStatus,
    acknowledgedAt: row.acknowledgedAt?.toISOString() ?? null,
    copiedMessageAt: row.copiedMessageAt?.toISOString() ?? null,
    activityLoggedAt: row.activityLoggedAt?.toISOString() ?? null,
    dismissedAt: row.dismissedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

function parseJsonObject<T extends object>(raw: unknown): T {
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    return raw as T;
  }
  return {} as T;
}

/**
 * Supersedes any active/un-dismissed SaleReadyAckAlert for an opportunity
 * (e.g., when Factory reverts a confirmed date back to Estimate or closes flow).
 */
export async function supersedeOpportunitySaleReadyAlerts(
  opportunityId: string
): Promise<void> {
  const activeAlerts = await prisma.saleReadyAckAlert.findMany({
    where: {
      opportunityId,
      dismissedAt: null,
      status: { not: "SUPERSEDED" },
    },
    select: { id: true, ownerId: true },
  });
  if (activeAlerts.length === 0) return;

  const now = new Date();
  await prisma.saleReadyAckAlert.updateMany({
    where: { id: { in: activeAlerts.map((a) => a.id) } },
    data: { status: "SUPERSEDED", dismissedAt: now },
  });

  for (const a of activeAlerts) {
    safePusherTrigger(`private-user-${a.ownerId}`, "sale-ready-alert-dismissed", {
      id: a.id,
      opportunityId,
    });
  }
}

/**
 * Marks any PENDING SaleReadyAckAlert for an opportunity as MANUAL_ACK
 * when Sale manually completes Stage 4 inside DealProgressTab or acknowledges in Sale Deal.
 */
export async function markOpportunitySaleReadyAlertsAcknowledged(
  opportunityId: string
): Promise<void> {
  const pending = await prisma.saleReadyAckAlert.findMany({
    where: {
      opportunityId,
      status: "PENDING",
    },
  });
  if (pending.length === 0) return;

  const now = new Date();
  await prisma.saleReadyAckAlert.updateMany({
    where: { id: { in: pending.map((p) => p.id) }, status: "PENDING" },
    data: { status: "MANUAL_ACK", acknowledgedAt: now },
  });

  const refreshed = await prisma.saleReadyAckAlert.findMany({
    where: { id: { in: pending.map((p) => p.id) } },
  });
  for (const row of refreshed) {
    safePusherTrigger(
      `private-user-${row.ownerId}`,
      "sale-ready-alert-updated",
      serializeSaleReadyAckAlert(row)
    );
  }
}

/**
 * Persists a new SaleReadyAckAlert in Neon DB whenever Factory/Warehouse confirms a ready date,
 * supersedes any stale alert on the same card so Sale never copies an outdated date,
 * and pushes realtime `sale-ready-alert` onto the owner's existing `private-user-{ownerId}` channel.
 */
export async function createAndDispatchSaleReadyAckAlert(params: {
  opportunityId: string;
  flowId: string;
  stepId: string;
  triggerAction: string;
  confirmedReadyDate: Date;
  actorId: string;
  confirmedAt?: Date;
}): Promise<SaleReadyAckAlertDTO | null> {
  const now = params.confirmedAt ?? new Date();

  const [opp, actorUser, holidays, allLeaves] = await Promise.all([
    prisma.opportunity.findUnique({
      where: { id: params.opportunityId },
      select: {
        id: true,
        topic: true,
        ownerId: true,
        company: { select: { name: true, displayName: true } },
        progressFlow: {
          select: {
            steps: {
              where: { code: "WAREHOUSE_PLAN" },
              select: { code: true, dataJson: true },
            },
          },
        },
      },
    }),
    prisma.user.findUnique({
      where: { id: params.actorId },
      select: { name: true },
    }),
    getCompanyHolidaysAction(),
    getUserLeavesAction(),
  ]);

  if (!opp || !opp.ownerId) return null;

  const holidaySet = new Set(holidays);
  const ownerLeaveSet = new Set(
    allLeaves.filter((l) => l.userId === opp.ownerId).map((l) => l.dateStr)
  );

  const schedule = computeSaleReadySlaSchedule(now, holidaySet, ownerLeaveSet);
  const freeStorageUntilDate = computeFreeStorageUntilDate(
    params.confirmedReadyDate
  );
  const codeName = extractWarehouseCodeName(opp.progressFlow);
  const companyName = opp.company?.displayName || opp.company?.name || null;

  // Supersede previous alerts for this card atomically before inserting the fresh confirmation
  const previousActive = await prisma.saleReadyAckAlert.findMany({
    where: {
      opportunityId: opp.id,
      dismissedAt: null,
      status: { not: "SUPERSEDED" },
    },
    select: { id: true, ownerId: true },
  });

  const created = await prisma.$transaction(async (tx) => {
    if (previousActive.length > 0) {
      await tx.saleReadyAckAlert.updateMany({
        where: { id: { in: previousActive.map((a) => a.id) } },
        data: { status: "SUPERSEDED", dismissedAt: now },
      });
    }

    return tx.saleReadyAckAlert.create({
      data: {
        opportunityId: opp.id,
        flowId: params.flowId,
        stepId: params.stepId,
        ownerId: opp.ownerId,
        triggerAction: params.triggerAction,
        confirmedReadyDate: params.confirmedReadyDate,
        freeStorageUntilDate,
        dealTopic: opp.topic,
        codeName,
        companyName,
        actorName: actorUser?.name ?? null,
        slaStartedAt: schedule.slaStartedAt,
        slaDeadlineAt: schedule.slaDeadlineAt,
        scheduledAutoAckAt: schedule.scheduledAutoAckAt,
        status: "PENDING",
      },
    });
  });

  // Dismiss superseded popups first, then push fresh popup onto existing private-user channel (0 new sockets)
  for (const prev of previousActive) {
    safePusherTrigger(
      `private-user-${prev.ownerId}`,
      "sale-ready-alert-dismissed",
      { id: prev.id, opportunityId: opp.id }
    );
  }

  const dto = serializeSaleReadyAckAlert(created);
  safePusherTrigger(`private-user-${opp.ownerId}`, "sale-ready-alert", dto);
  return dto;
}

/**
 * Atomically acknowledges a PENDING SaleReadyAckAlert (either MANUAL by Sale or AUTO safety-net).
 * - Uses conditional `WHERE status = 'PENDING'` so concurrent manual click + cron worker never race or duplicate.
 * - Updates Opportunity (`goodsReadyDate`, `factoryReadyDateAcknowledgedAt`) and completes Stage 4 (`SALE_CONFIRM_LOADING`)
 *   recording Sale Owner as the completer (clean Sale acknowledgment per business rule).
 * - Keeps `dismissedAt = NULL` so the top-right popup stays pinned until Sale copies/logs/dismisses.
 */
export async function executeSaleReadyAlertAcknowledge(params: {
  alertId: string;
  mode: "MANUAL" | "AUTO";
  actorId?: string;
  now?: Date;
  alsoLogActivity?: boolean;
  alsoDismiss?: boolean;
}): Promise<{
  claimed: boolean;
  alert: SaleReadyAckAlertDTO | null;
}> {
  const now = params.now ?? new Date();
  const targetStatus: SaleReadyAckAlertStatus =
    params.mode === "MANUAL" ? "MANUAL_ACK" : "AUTO_ACK";
  const shouldLogActivity = params.alsoLogActivity ?? true;
  const shouldDismiss = params.alsoDismiss ?? params.mode === "MANUAL";

  const holidays = await getCompanyHolidaysAction();
  const holidaySet = new Set(holidays);

  const txResult = await prisma.$transaction(async (tx) => {
    const existing = await tx.saleReadyAckAlert.findUnique({
      where: { id: params.alertId },
    });
    if (!existing) {
      return { claimed: false, alertRow: null, broadcast: null, completerUserId: null };
    }
    if (existing.status !== "PENDING") {
      return { claimed: false, alertRow: existing, broadcast: null, completerUserId: null };
    }

    // Atomic conditional claim (Compare-And-Swap)
    const claimRes = await tx.saleReadyAckAlert.updateMany({
      where: { id: existing.id, status: "PENDING" },
      data: {
        status: targetStatus,
        acknowledgedAt: now,
        ...(params.mode === "MANUAL" ? { copiedMessageAt: now } : {}),
        ...(shouldDismiss ? { dismissedAt: now } : {}),
      },
    });
    if (claimRes.count === 0) {
      const current = await tx.saleReadyAckAlert.findUnique({
        where: { id: existing.id },
      });
      return { claimed: false, alertRow: current, broadcast: null, completerUserId: null };
    }

    const opp = await tx.opportunity.findUnique({
      where: { id: existing.opportunityId },
      select: {
        id: true,
        ownerId: true,
        reserveId: true,
        invoiceId: true,
        goodsLoadingDate: true,
        factoryConfirmedReadyDate: true,
        progressFlow: {
          include: {
            steps: {
              orderBy: { order: "asc" },
              include: {
                ownerDepartment: { select: { id: true, name: true } },
              },
            },
          },
        },
      },
    });

    const completerUserId = params.actorId || opp?.ownerId || existing.ownerId;
    let broadcastPayload: Record<string, unknown> | null = null;

    if (opp) {
      const confirmedDateToSync =
        opp.factoryConfirmedReadyDate ?? existing.confirmedReadyDate;

      const flow = opp.progressFlow;
      if (flow && flow.status === "ACTIVE") {
        const engineSteps: EngineStepLike[] = flow.steps.map((s) => ({
          id: s.id,
          order: s.order,
          code: s.code,
          title: s.title,
          ownerDepartmentId: s.ownerDepartmentId,
          ownerDepartmentName: s.ownerDepartment?.name ?? null,
          boardBucket: s.boardBucket,
          isOptional: s.isOptional,
          allowRepeat: s.allowRepeat,
          slaWorkingDays: s.slaWorkingDays,
          slaStartedAt: s.slaStartedAt,
          slaDueAt: s.slaDueAt,
          status: s.status as EngineStepLike["status"],
          config: parseJsonObject<ProgressStepConfig>(s.configSnapshotJson),
          data: parseJsonObject<ProgressStepData>(s.dataJson),
        }));

        const stage4 = engineSteps.find(
          (s) => s.code === "SALE_CONFIRM_LOADING"
        );
        const canCompleteStage4 = Boolean(
          stage4 &&
            stage4.status !== "COMPLETED" &&
            arePriorMandatoryStepsComplete(engineSteps, stage4.order)
        );

        let updatedSteps = engineSteps;
        let unlockedTransitions: ReturnType<typeof computeStepUnlockTransitions> = [];

        if (canCompleteStage4 && stage4) {
          await tx.dealProgressStep.update({
            where: { id: stage4.id },
            data: {
              status: "COMPLETED" as ProgressStepStatus,
              completedById: completerUserId,
              completedAt: now,
              updatedById: completerUserId,
            },
          });

          updatedSteps = engineSteps.map((s) =>
            s.id === stage4.id ? { ...s, status: "COMPLETED" as const } : s
          );

          unlockedTransitions = computeStepUnlockTransitions(
            updatedSteps,
            now,
            holidaySet
          );

          for (const tr of unlockedTransitions) {
            await tx.dealProgressStep.update({
              where: { id: tr.stepId },
              data: {
                status: tr.status,
                slaStartedAt: tr.slaStartedAt,
                slaDueAt: tr.slaDueAt,
              },
            });
          }

          updatedSteps = updatedSteps.map((s) => {
            const tr = unlockedTransitions.find((u) => u.stepId === s.id);
            return tr
              ? {
                  ...s,
                  status: tr.status,
                  slaStartedAt: tr.slaStartedAt,
                  slaDueAt: tr.slaDueAt,
                }
              : s;
          });

          await tx.dealProgressLog.create({
            data: {
              flowId: flow.id,
              userId: completerUserId,
              actorDeptGroup: "EXPORT",
              actionType: "STEP_COMPLETED",
              content: `Completed Step ${stage4.order}: ${stage4.title}.`,
            },
          });
        } else {
          await tx.dealProgressLog.create({
            data: {
              flowId: flow.id,
              userId: completerUserId,
              actorDeptGroup: "EXPORT",
              actionType: "SALE_READY_ACK",
              content: `Acknowledged confirmed order ready date.`,
            },
          });
        }

        const summary = summarizeFlowProgress(updatedSteps);
        const updatedOpp = await tx.opportunity.update({
          where: { id: opp.id },
          data: {
            goodsReadyDate: confirmedDateToSync,
            factoryReadyDateAcknowledgedAt: now,
            progressBoardBucket: summary.progressBoardBucket,
            progressCurrentStepTitle: summary.progressCurrentStepTitle,
            progressCompletedSteps: summary.progressCompletedSteps,
            progressTotalSteps: summary.progressTotalSteps,
            progressSlaDueAt: summary.progressSlaDueAt,
          },
          select: {
            reserveId: true,
            invoiceId: true,
            goodsLoadingDate: true,
            factoryConfirmedReadyDate: true,
            factoryReadyDateAcknowledgedAt: true,
          },
        });

        broadcastPayload = {
          action: "PROGRESS_UPDATED",
          dealId: opp.id,
          summary: {
            ...summary,
            progressSlaDueAt: summary.progressSlaDueAt?.toISOString() ?? null,
          },
          progressFlow: {
            id: flow.id,
            status: flow.status,
            steps: updatedSteps.map((s) => ({
              order: s.order,
              code: s.code,
              title: s.title,
              status: s.status,
              isOptional: s.isOptional,
              slaDueAt: s.slaDueAt?.toISOString() ?? null,
              completedAt:
                s.id === stage4?.id && canCompleteStage4
                  ? now.toISOString()
                  : flow.steps
                      .find((raw) => raw.id === s.id)
                      ?.completedAt?.toISOString() ?? null,
              dataJson:
                s.code === "WAREHOUSE_PLAN"
                  ? { codeName: s.data.codeName ?? null }
                  : null,
              ownerDepartment: s.ownerDepartmentId
                ? {
                    id: s.ownerDepartmentId,
                    name: s.ownerDepartmentName || "",
                  }
                : null,
            })),
          },
          reserveId: updatedOpp.reserveId,
          invoiceId: updatedOpp.invoiceId,
          goodsLoadingDate: updatedOpp.goodsLoadingDate?.toISOString() ?? null,
          factoryConfirmedReadyDate:
            updatedOpp.factoryConfirmedReadyDate?.toISOString() ?? null,
          factoryReadyDateAcknowledgedAt:
            updatedOpp.factoryReadyDateAcknowledgedAt?.toISOString() ?? null,
        };
      } else {
        await tx.opportunity.update({
          where: { id: opp.id },
          data: {
            goodsReadyDate: confirmedDateToSync,
            factoryReadyDateAcknowledgedAt: now,
          },
        });
      }
    }

    const updatedAlert = await tx.saleReadyAckAlert.findUnique({
      where: { id: existing.id },
    });

    return {
      claimed: true,
      alertRow: updatedAlert,
      broadcast: broadcastPayload,
      completerUserId,
    };
  });

  if (txResult.claimed && txResult.alertRow) {
    let finalRow = txResult.alertRow;

    // Step 2 of 3-in-1 Acknowledged: automatically log full customer message to Deal Activity
    if (shouldLogActivity && !finalRow.activityLoggedAt && txResult.completerUserId) {
      try {
        const actorUser = await prisma.user.findUnique({
          where: { id: txResult.completerUserId },
          select: {
            id: true,
            name: true,
            email: true,
            role: true,
            departments: { select: { id: true, name: true } },
          },
        });
        if (actorUser) {
          const pipelineActor: PipelineActor = {
            id: actorUser.id,
            name: actorUser.name,
            role: actorUser.role,
            departmentIds: actorUser.departments.map((d) => d.id),
            departments: actorUser.departments.map((d) => d.name),
          };
          const content = buildSaleReadyActivityNote({
            confirmedReadyDate: finalRow.confirmedReadyDate,
            freeStorageUntilDate: finalRow.freeStorageUntilDate,
            companyName: finalRow.companyName,
            codeName: finalRow.codeName,
          });
          await addActivityLogForActor(pipelineActor, {
            opportunityId: finalRow.opportunityId,
            content,
          });
          finalRow = await prisma.saleReadyAckAlert.update({
            where: { id: finalRow.id },
            data: { activityLoggedAt: now },
          });
        }
      } catch (err) {
        console.error("[SALE-READY-ACK-ACTIVITY-LOG-ERROR]", err);
      }
    }

    const dto = serializeSaleReadyAckAlert(finalRow);
    if (shouldDismiss) {
      safePusherTrigger(
        `private-user-${finalRow.ownerId}`,
        "sale-ready-alert-dismissed",
        { id: finalRow.id, opportunityId: finalRow.opportunityId }
      );
    } else {
      safePusherTrigger(
        `private-user-${finalRow.ownerId}`,
        "sale-ready-alert-updated",
        dto
      );
    }
    if (txResult.broadcast) {
      void notifyPrivatePipelineUpdate(
        finalRow.opportunityId,
        txResult.broadcast
      );
    }
    return { claimed: true, alert: dto };
  }

  return {
    claimed: false,
    alert: txResult.alertRow
      ? serializeSaleReadyAckAlert(txResult.alertRow)
      : null,
  };
}

/**
 * Reconciles all PENDING SaleReadyAckAlerts whose `scheduledAutoAckAt <= now`.
 * Used by:
 * 1) Server Cron (`/api/cron/sale-ready-sla`)
 * 2) Client safety-net reconcile when Sale loads CRM or scheduled timer fires
 */
export async function reconcileDueSaleReadyAckAlerts(options?: {
  ownerId?: string;
  now?: Date;
  limit?: number;
}): Promise<{ checked: number; acknowledged: number }> {
  const now = options?.now ?? new Date();
  const dueAlerts = await prisma.saleReadyAckAlert.findMany({
    where: {
      status: "PENDING",
      scheduledAutoAckAt: { lte: now },
      ...(options?.ownerId ? { ownerId: options.ownerId } : {}),
    },
    orderBy: { scheduledAutoAckAt: "asc" },
    take: options?.limit ?? 30,
    select: { id: true, scheduledAutoAckAt: true },
  });

  let acknowledged = 0;
  for (const item of dueAlerts) {
    const res = await executeSaleReadyAlertAcknowledge({
      alertId: item.id,
      mode: "AUTO",
      now,
    });
    if (res.claimed) acknowledged += 1;
  }

  return { checked: dueAlerts.length, acknowledged };
}
