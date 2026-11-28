"use server";

import { after } from "next/server";
import { getServerSession } from "next-auth";
import { Prisma, ProgressStepStatus } from "@prisma/client";
import prisma from "@/lib/prisma";
import { authOptions } from "@/lib/auth";
import {
  invalidateOpportunityReadAccess,
  invalidatePipelineRecipientCache,
  notifyPrivatePipelineUpdate,
  requireOpportunityAccess,
} from "@/lib/pipeline-security";
import { operationsCardSelect } from "@/lib/pipeline-card-dto";
import {
  hasAnyMenuPermission,
  requireAnyMenuPermission,
} from "@/lib/access/menu-guard";
import { dispatchNotification } from "@/lib/notification-dispatcher";
import { sendProductionFlowLineNotifications } from "@/lib/line/line-messaging";
import {
  createAndDispatchSaleReadyAckAlert,
  markOpportunitySaleReadyAlertsAcknowledged,
  supersedeOpportunitySaleReadyAlerts,
} from "@/lib/progress/sale-ready-ack-server";
import { getCompanyHolidaysAction } from "@/lib/actions/holiday";
import { addBusinessDays } from "@/lib/business-days";
import {
  DEFAULT_PRODUCTION_FLOW_DESCRIPTION,
  DEFAULT_PRODUCTION_FLOW_GROUPS,
  DEFAULT_PRODUCTION_FLOW_NAME,
} from "@/lib/progress/default-template";
import {
  actorMatchesDepartment,
  arePriorMandatoryStepsComplete,
  canActorEditProgressStep,
  canActorEditStepOwner,
  canActorManageDealSaleFlow,
  computeStepRelockTransitions,
  computeStepUnlockTransitions,
  countFactoryRevisions,
  isDownstreamMandatoryCompleted,
  isSaleFlowStep,
  summarizeFlowProgress,
  type DealOwnershipContext,
  type EngineStepLike,
  type FlowActor,
  type FlowSummarySnapshot,
} from "@/lib/progress/flow-engine";
import {
  extractWarehouseCodeName,
  getRoundBranch,
  isFactoryDepartmentName,
  isWarehouseDepartmentName,
  type ClosedProgressFlowArchive,
  type DealProgressFlowDTO,
  type FactoryRevisionRecord,
  type PendingMaterialItem,
  type PostponeRoundItem,
  type ProgressBoardBucket,
  type ProgressLogDTO,
  type ProgressStepConfig,
  type ProgressStepData,
  type ProgressStepDTO,
} from "@/lib/progress/flow-types";

function runBackgroundJob(task: () => Promise<void> | void) {
  try {
    after(task);
  } catch {
    void Promise.resolve()
      .then(task)
      .catch((err) => {
        console.error("[PROGRESS-FLOW-BG-ERROR]", err);
      });
  }
}

async function requireAdminSession() {
  const session = await getServerSession(authOptions);
  if (!session?.user) throw new Error("Unauthorized");
  if (session.user.role !== "ADMIN") throw new Error("Forbidden");
  return session.user;
}

/**
 * Fetches fresh department memberships from DB for an actor so changes made by Admin
 * in /system/general take effect immediately without requiring logout/login.
 */
async function resolveFreshActorDepartments(
  userId: string,
  fallbackIds: string[] = [],
  fallbackNames: string[] = []
): Promise<{ departmentIds: string[]; departments: string[] }> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      departments: { select: { id: true, name: true } },
    },
  });
  if (!user) {
    return { departmentIds: fallbackIds, departments: fallbackNames };
  }
  return {
    departmentIds: user.departments.map((d) => d.id),
    departments: user.departments.map((d) => d.name),
  };
}

function resolveActorDeptGroup(actor: FlowActor): "SALE" | "OPS" | "ADMIN" {
  const isOps = actor.departments.some((d) =>
    /factory|warehouse|production|plant|คลัง|โรงงาน/i.test(d)
  );
  if (isOps) return "OPS";
  if (actor.role === "ADMIN") return "ADMIN";
  return "SALE";
}

function formatLogDate(dateStr?: string | null): string {
  if (!dateStr) return "-";
  const trimmed = dateStr.trim();
  const d = /^\d{4}-\d{2}-\d{2}$/.test(trimmed)
    ? new Date(`${trimmed}T00:00:00+07:00`)
    : new Date(trimmed);
  if (Number.isNaN(d.getTime())) return trimmed;
  return new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Bangkok",
  }).format(d);
}

function parseJsonObject<T>(val: unknown, fallback: T): T {
  if (val && typeof val === "object" && !Array.isArray(val)) {
    return val as T;
  }
  return fallback;
}

function parseStepConfig(val: unknown): ProgressStepConfig {
  const raw = parseJsonObject<Partial<ProgressStepConfig>>(val, {});
  return {
    kind: raw.kind || "SIMPLE_CHECK",
    syncField: raw.syncField ?? null,
    equipmentOptions: Array.isArray(raw.equipmentOptions)
      ? raw.equipmentOptions
      : undefined,
    ingredientOptions: Array.isArray(raw.ingredientOptions)
      ? raw.ingredientOptions
      : undefined,
    factoryDepartmentId: raw.factoryDepartmentId ?? null,
    warehouseDepartmentId: raw.warehouseDepartmentId ?? null,
    factoryDeptName: raw.factoryDeptName,
    warehouseDeptName: raw.warehouseDeptName,
    customFields: Array.isArray(raw.customFields)
      ? raw.customFields
      : undefined,
  };
}

function parseStepData(val: unknown): ProgressStepData {
  const raw = parseJsonObject<Partial<ProgressStepData>>(val, {});
  return {
    note: typeof raw.note === "string" ? raw.note : undefined,
    reserveId: raw.reserveId !== undefined ? raw.reserveId : undefined,
    invoiceId: raw.invoiceId !== undefined ? raw.invoiceId : undefined,
    codeName:
      typeof raw.codeName === "string"
        ? raw.codeName
        : raw.codeName === null
        ? null
        : undefined,
    desiredLoadingMonth:
      typeof raw.desiredLoadingMonth === "string"
        ? raw.desiredLoadingMonth
        : raw.desiredLoadingMonth === null
        ? null
        : undefined,
    confirmedLoadingDate:
      typeof raw.confirmedLoadingDate === "string"
        ? raw.confirmedLoadingDate
        : raw.confirmedLoadingDate === null
        ? null
        : undefined,
    customValues:
      raw.customValues && typeof raw.customValues === "object"
        ? raw.customValues
        : undefined,
    factoryDecision: raw.factoryDecision ?? null,
    estimatedReadyDate: raw.estimatedReadyDate ?? null,
    pendingReason:
      typeof raw.pendingReason === "string" ? raw.pendingReason : null,
    pendingItems: Array.isArray(raw.pendingItems)
      ? raw.pendingItems
      : undefined,
    confirmedReadyDate: raw.confirmedReadyDate ?? null,
    firstConfirmedAt:
      typeof raw.firstConfirmedAt === "string" ? raw.firstConfirmedAt : null,
    revisions: Array.isArray(raw.revisions) ? raw.revisions : undefined,
    postponeRounds: Array.isArray(raw.postponeRounds)
      ? raw.postponeRounds
      : undefined,
  };
}

function sanitizePendingItems(
  items?: PendingMaterialItem[]
): PendingMaterialItem[] {
  return (items || [])
    .map((item, idx) => ({
      id: item.id || `item-${Date.now()}-${idx}`,
      category:
        item.category === "INGREDIENT"
          ? ("INGREDIENT" as const)
          : ("EQUIPMENT" as const),
      itemName: (item.itemName || "").trim(),
      detail: item.detail?.trim() || "",
      etaDate: item.etaDate?.trim() || null,
      received: Boolean(item.received),
    }))
    .filter((item) => item.itemName.length > 0);
}

async function ensureDefaultProgressTemplate() {
  const count = await prisma.progressFlowTemplate.count();
  if (count > 0) return;

  const departments = await prisma.department.findMany({
    select: { id: true, name: true },
  });
  const deptByLower = new Map(
    departments.map((d) => [d.name.trim().toLowerCase(), d.id])
  );

  const factoryId = deptByLower.get("factory") ?? null;
  const warehouseId = deptByLower.get("warehouse") ?? null;

  await prisma.progressFlowTemplate.create({
    data: {
      name: DEFAULT_PRODUCTION_FLOW_NAME,
      description: DEFAULT_PRODUCTION_FLOW_DESCRIPTION,
      isDefault: true,
      isActive: true,
      version: 1,
      groups: {
        create: DEFAULT_PRODUCTION_FLOW_GROUPS.map((g) => {
          const hydratedConfig: ProgressStepConfig =
            g.config.kind === "POSTPONE_MULTI_ROUND"
              ? {
                  ...g.config,
                  factoryDepartmentId: factoryId,
                  warehouseDepartmentId: warehouseId,
                }
              : g.config;
          return {
            order: g.order,
            code: g.code,
            title: g.title,
            description: g.description,
            ownerDepartmentId:
              deptByLower.get(g.ownerDepartmentName.trim().toLowerCase()) ??
              null,
            boardBucket: g.boardBucket,
            isOptional: g.isOptional,
            allowRepeat: g.allowRepeat,
            slaWorkingDays: g.slaWorkingDays,
            configJson: hydratedConfig as unknown as Prisma.InputJsonValue,
          };
        }),
      },
    },
  });
}

function buildBoardFlowSnapshot(flow: DealProgressFlowDTO) {
  return {
    id: flow.id,
    status: flow.status,
    steps: flow.steps.map((s) => ({
      order: s.order,
      code: s.code,
      title: s.title,
      status: s.status,
      isOptional: s.isOptional,
      slaDueAt: s.slaDueAt,
      completedAt: s.completedAt,
      dataJson:
        s.code === "WAREHOUSE_PLAN"
          ? { codeName: s.data.codeName ?? null }
          : null,
      ownerDepartment: s.ownerDepartmentId
        ? { id: s.ownerDepartmentId, name: s.ownerDepartmentName || "" }
        : null,
    })),
  };
}

// ============================================================================
// DEAL PROGRESS RUNTIME ACTIONS (Pipeline Progress Tab)
// ============================================================================

const DEAL_PROGRESS_FLOW_INCLUDE = {
  startedBy: { select: { id: true, name: true } },
  closedBy: { select: { id: true, name: true } },
  steps: {
    orderBy: { order: "asc" as const },
    include: {
      ownerDepartment: { select: { id: true, name: true } },
      completedBy: { select: { id: true, name: true } },
      updatedBy: { select: { id: true, name: true } },
    },
  },
  logs: {
    orderBy: { createdAt: "desc" as const },
    take: 200,
    include: {
      user: { select: { id: true, name: true, image: true, email: true } },
    },
  },
} as const;

type RawFlowWithSteps = Prisma.DealProgressFlowGetPayload<{
  include: typeof DEAL_PROGRESS_FLOW_INCLUDE;
}>;

function parseClosedHistory(val: unknown): ClosedProgressFlowArchive[] {
  if (!Array.isArray(val)) return [];
  return val.filter(
    (item): item is ClosedProgressFlowArchive =>
      Boolean(item && typeof item === "object" && "closeReason" in item)
  );
}

function toEngineStep(s: RawFlowWithSteps["steps"][number]): EngineStepLike {
  return {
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
    status: s.status,
    config: parseStepConfig(s.configSnapshotJson),
    data: parseStepData(s.dataJson),
  };
}

function serializeDealProgressFlow(
  flow: RawFlowWithSteps,
  oppMeta: {
    reserveId: string | null;
    invoiceId: string | null;
    goodsReadyDate: Date | null;
    goodsLoadingDate: Date | null;
    factoryConfirmedReadyDate: Date | null;
    factoryReadyDateAcknowledgedAt: Date | null;
  }
): DealProgressFlowDTO {
  const engineSteps = flow.steps.map(toEngineStep);
  const isActiveFlow = flow.status === "ACTIVE";
  const logs: ProgressLogDTO[] = (flow.logs || []).map((l) => ({
    id: l.id,
    flowId: l.flowId,
    userId: l.userId,
    userName: l.user?.name ?? null,
    userImage: l.user?.image ?? null,
    userEmail: l.user?.email ?? null,
    actorDeptGroup:
      l.actorDeptGroup === "OPS" ||
      l.actorDeptGroup === "SALE" ||
      l.actorDeptGroup === "ADMIN"
        ? l.actorDeptGroup
        : null,
    actionType: l.actionType,
    content: l.content,
    createdAt: l.createdAt.toISOString(),
  }));

  return {
    id: flow.id,
    opportunityId: flow.opportunityId,
    templateId: flow.templateId,
    templateName: flow.templateName,
    templateVersion: flow.templateVersion,
    startedById: flow.startedById,
    startedByName: flow.startedBy?.name ?? null,
    startedAt: flow.startedAt.toISOString(),
    status: flow.status,
    closedAt: flow.closedAt?.toISOString() ?? null,
    closedById: flow.closedById ?? null,
    closedByName: flow.closedBy?.name ?? null,
    closeReason: flow.closeReason ?? null,
    closedHistory: parseClosedHistory(flow.closedHistoryJson),
    opportunityReserveId: oppMeta.reserveId,
    opportunityInvoiceId: oppMeta.invoiceId,
    goodsReadyDate: oppMeta.goodsReadyDate?.toISOString() ?? null,
    goodsLoadingDate: oppMeta.goodsLoadingDate?.toISOString() ?? null,
    factoryConfirmedReadyDate:
      oppMeta.factoryConfirmedReadyDate?.toISOString() ?? null,
    factoryReadyDateAcknowledgedAt:
      oppMeta.factoryReadyDateAcknowledgedAt?.toISOString() ?? null,
    factoryRevisionCount: countFactoryRevisions(engineSteps),
    steps: flow.steps.map((s): ProgressStepDTO => {
      const config = parseStepConfig(s.configSnapshotJson);
      const parsedData = parseStepData(s.dataJson);
      // Keep active Stage 1 (RESERVE_BOOKING) synced with Opportunity.reserveId & Opportunity.invoiceId as single source of truth
      const syncedData: ProgressStepData =
        config.kind === "RESERVE_BOOKING"
          ? {
              ...parsedData,
              reserveId: isActiveFlow
                ? oppMeta.reserveId
                : parsedData.reserveId ?? oppMeta.reserveId,
              invoiceId: isActiveFlow
                ? oppMeta.invoiceId
                : parsedData.invoiceId ?? oppMeta.invoiceId,
            }
          : parsedData;

      return {
        id: s.id,
        flowId: s.flowId,
        order: s.order,
        code: s.code,
        title: s.title,
        description: s.description,
        ownerDepartmentId: s.ownerDepartmentId,
        ownerDepartmentName: s.ownerDepartment?.name ?? null,
        boardBucket: (s.boardBucket as ProgressBoardBucket) || "WAITING_PLAN",
        isOptional: s.isOptional,
        allowRepeat: s.allowRepeat,
        slaWorkingDays: s.slaWorkingDays,
        slaStartedAt: s.slaStartedAt?.toISOString() ?? null,
        slaDueAt: s.slaDueAt?.toISOString() ?? null,
        status: s.status,
        config,
        data: syncedData,
        completedById: s.completedById,
        completedByName: s.completedBy?.name ?? null,
        completedAt: s.completedAt?.toISOString() ?? null,
        updatedByName: s.updatedBy?.name ?? null,
        updatedAt: s.updatedAt.toISOString(),
      };
    }),
    logs,
  };
}

function buildDealOwnershipContext(
  ownerId: string | null | undefined,
  ownerDepartments?: ReadonlyArray<{ id: string; name: string }> | null
): DealOwnershipContext {
  return {
    ownerId: ownerId ?? null,
    ownerDepartmentIds: (ownerDepartments || []).map((d) => d.id),
    ownerDepartmentNames: (ownerDepartments || []).map((d) => d.name),
  };
}

export interface DealProgressResponse {
  flow: DealProgressFlowDTO | null;
  availableTemplates: Array<{
    id: string;
    name: string;
    description: string | null;
    isDefault: boolean;
    groupCount: number;
  }>;
  canStartFlow: boolean;
  canManageSaleFlow: boolean;
  companyHolidays: string[];
  actorId: string;
  actorRole: string;
  actorDepartments: string[];
  actorDepartmentIds: string[];
  dealOwnerId: string | null;
  dealOwnerDepartmentIds: string[];
  dealOwnerDepartmentNames: string[];
  isAdmin: boolean;
  opportunityStatus: string;
  opportunityReserveId: string | null;
  opportunityInvoiceId: string | null;
}

export async function getDealProgressFlow(
  opportunityId: string
): Promise<DealProgressResponse> {
  const { actor } = await requireOpportunityAccess(opportunityId, {
    capability: "deal:view",
  });
  await requireAnyMenuPermission(actor.id, actor.role, ["pipeline.progress"]);

  const [opp, templates, companyHolidays, hasSaleInfoMenu, freshDepts] =
    await Promise.all([
      prisma.opportunity.findUnique({
        where: { id: opportunityId },
        select: {
          id: true,
          ownerId: true,
          owner: {
            select: {
              id: true,
              departments: { select: { id: true, name: true } },
            },
          },
          status: true,
          reserveId: true,
          invoiceId: true,
          goodsReadyDate: true,
          goodsLoadingDate: true,
          factoryConfirmedReadyDate: true,
          factoryReadyDateAcknowledgedAt: true,
          progressFlow: {
            include: DEAL_PROGRESS_FLOW_INCLUDE,
          },
        },
      }),
      prisma.progressFlowTemplate.findMany({
        where: { isActive: true },
        orderBy: [{ isDefault: "desc" }, { updatedAt: "desc" }],
        select: {
          id: true,
          name: true,
          description: true,
          isDefault: true,
          _count: { select: { groups: true } },
        },
      }),
      getCompanyHolidaysAction(),
      hasAnyMenuPermission(actor.id, actor.role, ["pipeline.information"]),
      resolveFreshActorDepartments(
        actor.id,
        actor.departmentIds,
        actor.departments
      ),
    ]);

  if (!opp) throw new Error("Opportunity not found");

  const flowActor: FlowActor = {
    id: actor.id,
    role: actor.role,
    departmentIds: freshDepts.departmentIds,
    departments: freshDepts.departments,
  };
  const dealOwner = buildDealOwnershipContext(
    opp.ownerId,
    opp.owner?.departments
  );
  const canManageSaleFlow = canActorManageDealSaleFlow(flowActor, dealOwner);
  const canStartFlow = Boolean(hasSaleInfoMenu && canManageSaleFlow);

  return {
    flow: opp.progressFlow
      ? serializeDealProgressFlow(opp.progressFlow, opp)
      : null,
    availableTemplates: templates.map((t) => ({
      id: t.id,
      name: t.name,
      description: t.description,
      isDefault: t.isDefault,
      groupCount: t._count.groups,
    })),
    canStartFlow,
    canManageSaleFlow,
    companyHolidays,
    actorId: actor.id,
    actorRole: actor.role,
    actorDepartments: freshDepts.departments,
    actorDepartmentIds: freshDepts.departmentIds,
    dealOwnerId: dealOwner.ownerId,
    dealOwnerDepartmentIds: [...(dealOwner.ownerDepartmentIds || [])],
    dealOwnerDepartmentNames: [...(dealOwner.ownerDepartmentNames || [])],
    isAdmin: actor.role === "ADMIN",
    opportunityStatus: opp.status,
    opportunityReserveId: opp.reserveId,
    opportunityInvoiceId: opp.invoiceId,
  };
}

export async function deleteDealProgressLog(logId: string) {
  await requireAdminSession();
  const target = await prisma.dealProgressLog.findUnique({
    where: { id: logId },
    select: { id: true, flow: { select: { opportunityId: true } } },
  });
  if (!target) throw new Error("Progress system log not found");
  await prisma.dealProgressLog.delete({ where: { id: logId } });
  return { success: true, opportunityId: target.flow.opportunityId };
}

async function notifyDealMembersForProgress(params: {
  opportunityId: string;
  topic: string;
  senderId: string;
  type: "PROGRESS_HANDOFF" | "PROGRESS_DATE_CONFIRMED";
  title: string;
  message: string;
  recipientUserIds?: string[];
  targetDepartmentIds?: string[];
  targetDepartmentNames?: string[];
  skipLine?: boolean;
  sentLineUserIds?: Set<string>;
}) {
  try {
    const opp = await prisma.opportunity.findUnique({
      where: { id: params.opportunityId },
      select: {
        ownerId: true,
        reserveId: true,
        invoiceId: true,
        company: {
          select: { name: true, displayName: true },
        },
        progressFlow: {
          select: {
            steps: {
              where: { code: "WAREHOUSE_PLAN" },
              select: { code: true, dataJson: true },
            },
          },
        },
        owner: {
          select: {
            id: true,
            departments: { select: { id: true, name: true } },
          },
        },
        teamMembers: {
          select: {
            id: true,
            departments: { select: { id: true, name: true } },
          },
        },
      },
    });
    if (!opp) return;

    const recipientSet = new Set<string>();

    if (params.recipientUserIds && params.recipientUserIds.length > 0) {
      for (const uid of params.recipientUserIds) {
        if (uid && uid !== params.senderId) recipientSet.add(uid);
      }
    } else {
      const deptIdSet = new Set(
        (params.targetDepartmentIds || []).filter(Boolean)
      );
      const deptNameSet = new Set(
        (params.targetDepartmentNames || []).map((n) => n.trim().toLowerCase())
      );

      const allParticipants = [
        ...(opp.owner ? [opp.owner] : []),
        ...(opp.teamMembers || []),
      ];

      for (const user of allParticipants) {
        if (!user.id || user.id === params.senderId) continue;
        if (deptIdSet.size === 0 && deptNameSet.size === 0) {
          recipientSet.add(user.id);
          continue;
        }
        const matched = user.departments.some(
          (d) =>
            deptIdSet.has(d.id) ||
            deptNameSet.has(d.name.trim().toLowerCase())
        );
        if (matched) recipientSet.add(user.id);
      }
    }

    const recipients = Array.from(recipientSet);
    if (recipients.length === 0) return;

    const created = await prisma.$transaction(
      recipients.map((recipientId) =>
        prisma.notification.create({
          data: {
            type: params.type,
            senderId: params.senderId,
            recipientId,
            referenceId: params.opportunityId,
            title: params.title,
            message: params.message,
          },
          include: { sender: true },
        })
      )
    );

    for (const notif of created) {
      void dispatchNotification(notif.recipientId, notif);
    }

    if (!params.skipLine) {
      const lineRecipients = params.sentLineUserIds
        ? recipients.filter((uid) => !params.sentLineUserIds!.has(uid))
        : recipients;
      if (lineRecipients.length > 0) {
        if (params.sentLineUserIds) {
          for (const uid of lineRecipients) params.sentLineUserIds.add(uid);
        }
        const codeName = extractWarehouseCodeName(opp.progressFlow);
        await sendProductionFlowLineNotifications({
          opportunityId: params.opportunityId,
          dealTopic: params.topic,
          companyName: opp.company?.displayName || opp.company?.name || null,
          codeName,
          reserveId: opp.reserveId ?? null,
          invoiceId: opp.invoiceId ?? null,
          actorName: created[0]?.sender?.name ?? null,
          type: params.type,
          title: params.title,
          message: params.message,
          recipientUserIds: lineRecipients,
        });
      }
    }
  } catch (err) {
    console.error("[PROGRESS-NOTIFY-ERROR]", err);
  }
}

/**
 * Manually starts (or restarts after closing) a Production Flow on a Sales Deal (Sale / Admin).
 * Enforces >= 1 Factory member AND >= 1 Warehouse member on the card and immediately adds
 * newly selected members to `opportunity.teamMembers` so Operations Board updates in real time.
 */
export async function startDealProgressFlow(
  opportunityId: string,
  options?:
    | string
    | {
        templateId?: string;
        memberUserIds?: string[];
      }
): Promise<{
  flow: DealProgressFlowDTO;
  summary: FlowSummarySnapshot;
  teamMembers: Array<{
    id: string;
    name: string | null;
    email: string | null;
    image: string | null;
  }>;
}> {
  const { actor } = await requireOpportunityAccess(opportunityId, {
    capability: "deal:view",
  });
  await requireAnyMenuPermission(actor.id, actor.role, ["pipeline.progress"]);
  await requireAnyMenuPermission(actor.id, actor.role, ["pipeline.information"]);

  await ensureDefaultProgressTemplate();

  const templateId =
    typeof options === "string" ? options : options?.templateId;
  const requestedMemberIds = Array.from(
    new Set(
      (typeof options === "object" && Array.isArray(options?.memberUserIds)
        ? options.memberUserIds
        : []
      ).filter((id): id is string => typeof id === "string" && id.trim().length > 0)
    )
  );

  const [opp, companyHolidays, freshDepts] = await Promise.all([
    prisma.opportunity.findUnique({
      where: { id: opportunityId },
      select: {
        id: true,
        topic: true,
        type: true,
        status: true,
        ownerId: true,
        owner: {
          select: {
            id: true,
            departments: { select: { id: true, name: true } },
          },
        },
        reserveId: true,
        invoiceId: true,
        goodsReadyDate: true,
        goodsLoadingDate: true,
        factoryConfirmedReadyDate: true,
        factoryReadyDateAcknowledgedAt: true,
        teamMembers: {
          select: {
            id: true,
            name: true,
            email: true,
            image: true,
            departments: { select: { id: true, name: true } },
          },
        },
        progressFlow: {
          include: DEAL_PROGRESS_FLOW_INCLUDE,
        },
      },
    }),
    getCompanyHolidaysAction(),
    resolveFreshActorDepartments(
      actor.id,
      actor.departmentIds,
      actor.departments
    ),
  ]);

  if (!opp) throw new Error("Opportunity not found");
  const startFlowActor: FlowActor = {
    id: actor.id,
    role: actor.role,
    departmentIds: freshDepts.departmentIds,
    departments: freshDepts.departments,
  };
  if (
    !canActorManageDealSaleFlow(
      startFlowActor,
      buildDealOwnershipContext(opp.ownerId, opp.owner?.departments)
    )
  ) {
    throw new Error(
      "เฉพาะเจ้าของ Deal, หัวหน้าแผนก หรือ Admin เท่านั้นที่สามารถเริ่ม Production Flow ได้"
    );
  }
  if (opp.type !== "SALES_DEAL") {
    throw new Error("Production Flow is only available for Sales Deal cards");
  }
  if (opp.progressFlow && opp.progressFlow.status === "ACTIVE") {
    throw new Error("An active Production Flow is already running on this card");
  }

  const template = templateId
    ? await prisma.progressFlowTemplate.findUnique({
        where: { id: templateId },
        include: {
          groups: {
            orderBy: { order: "asc" },
            include: { ownerDepartment: { select: { id: true, name: true } } },
          },
        },
      })
    : await prisma.progressFlowTemplate.findFirst({
        where: { isActive: true },
        orderBy: [{ isDefault: "desc" }, { updatedAt: "desc" }],
        include: {
          groups: {
            orderBy: { order: "asc" },
            include: { ownerDepartment: { select: { id: true, name: true } } },
          },
        },
      });

  if (!template || template.groups.length === 0) {
    throw new Error("No active flow template found");
  }

  // Validate >= 1 Factory member AND >= 1 Warehouse member across existing + newly selected team members
  const existingTeamIds = new Set(opp.teamMembers.map((m) => m.id));
  const newlySelectedIds = requestedMemberIds.filter(
    (uid) => uid !== opp.ownerId && !existingTeamIds.has(uid)
  );

  const newlySelectedUsers =
    newlySelectedIds.length > 0
      ? await prisma.user.findMany({
          where: { id: { in: newlySelectedIds } },
          select: {
            id: true,
            name: true,
            email: true,
            image: true,
            departments: { select: { id: true, name: true } },
          },
        })
      : [];

  const combinedTeam = [...opp.teamMembers, ...newlySelectedUsers];
  const factoryDeptId =
    template.groups.find((g) => g.code === "FACTORY_CONFIRM")
      ?.ownerDepartmentId ?? null;
  const warehouseDeptId =
    template.groups.find((g) => g.code === "WAREHOUSE_PLAN")
      ?.ownerDepartmentId ?? null;

  const hasFactoryMember = combinedTeam.some((u) =>
    u.departments.some((d) =>
      factoryDeptId ? d.id === factoryDeptId : isFactoryDepartmentName(d.name)
    )
  );
  const hasWarehouseMember = combinedTeam.some((u) =>
    u.departments.some((d) =>
      warehouseDeptId
        ? d.id === warehouseDeptId
        : isWarehouseDepartmentName(d.name)
    )
  );

  if (!hasFactoryMember || !hasWarehouseMember) {
    const missing: string[] = [];
    if (!hasFactoryMember) missing.push("Factory");
    if (!hasWarehouseMember) missing.push("Warehouse");
    throw new Error(
      `Please select at least 1 ${missing.join(" and 1 ")} member before starting the Production Flow.`
    );
  }

  const now = new Date();
  const holidaySet = new Set(companyHolidays);
  const actorDeptGroup = resolveActorDeptGroup({
    id: actor.id,
    role: actor.role,
    departmentIds: freshDepts.departmentIds,
    departments: freshDepts.departments,
  });

  const buildStepsCreatePayload = () =>
    template.groups.map((g, index) => {
      const isFirst = index === 0;
      const cfg = parseStepConfig(g.configJson);
      const initialData: ProgressStepData = {};
      if (cfg.kind === "RESERVE_BOOKING") {
        if (opp.reserveId) initialData.reserveId = opp.reserveId;
        if (opp.invoiceId) initialData.invoiceId = opp.invoiceId;
        if (opp.goodsLoadingDate) {
          const bkkDate = new Intl.DateTimeFormat("en-CA", {
            timeZone: "Asia/Bangkok",
            year: "numeric",
            month: "2-digit",
            day: "2-digit",
          }).format(new Date(opp.goodsLoadingDate));
          if (/^\d{4}-\d{2}-\d{2}$/.test(bkkDate)) {
            initialData.desiredLoadingMonth = bkkDate;
          }
        }
      }
      const slaStartedAt = isFirst && g.slaWorkingDays ? now : null;
      const slaDueAt =
        isFirst && g.slaWorkingDays
          ? addBusinessDays(now, g.slaWorkingDays, holidaySet)
          : null;
      return {
        order: g.order,
        code: g.code,
        title: g.title,
        description: g.description,
        ownerDepartmentId: g.ownerDepartmentId,
        boardBucket: g.boardBucket,
        isOptional: g.isOptional,
        allowRepeat: g.allowRepeat,
        slaWorkingDays: g.slaWorkingDays,
        slaStartedAt,
        slaDueAt,
        status: isFirst
          ? ProgressStepStatus.ACTIVE
          : ProgressStepStatus.LOCKED,
        configSnapshotJson: g.configJson as Prisma.InputJsonValue,
        dataJson: initialData as unknown as Prisma.InputJsonValue,
        updatedById: actor.id,
      };
    });

  const addedNames = newlySelectedUsers
    .map((u) => u.name || u.email || "Member")
    .join(", ");

  const { createdFlow, summary, boardCardDeal } = await prisma.$transaction(
    async (tx) => {
      // 1. Immediately connect newly selected Factory / Warehouse members onto the card
      if (newlySelectedUsers.length > 0) {
        await tx.opportunity.update({
          where: { id: opportunityId },
          data: {
            teamMembers: {
              connect: newlySelectedUsers.map((u) => ({ id: u.id })),
            },
          },
        });
      }

      let flow: RawFlowWithSteps;

      if (opp.progressFlow && opp.progressFlow.status === "CLOSED") {
        // Restarting after a previously closed cycle: archive the closed cycle into closedHistoryJson
        const existingHistory = parseClosedHistory(
          opp.progressFlow.closedHistoryJson
        );
        const prevMandatory = opp.progressFlow.steps.filter((s) => !s.isOptional);
        const archivedCycle: ClosedProgressFlowArchive = {
          cycleNumber: existingHistory.length + 1,
          templateName: opp.progressFlow.templateName,
          startedAt: opp.progressFlow.startedAt.toISOString(),
          startedByName: opp.progressFlow.startedBy?.name ?? null,
          closedAt: (
            opp.progressFlow.closedAt || opp.progressFlow.updatedAt
          ).toISOString(),
          closedById: opp.progressFlow.closedById ?? null,
          closedByName: opp.progressFlow.closedBy?.name ?? null,
          closeReason: opp.progressFlow.closeReason || "Closed",
          completedSteps: prevMandatory.filter((s) => s.status === "COMPLETED")
            .length,
          totalSteps: prevMandatory.length,
          stepsSummary: opp.progressFlow.steps.map((s) => ({
            order: s.order,
            title: s.title,
            status: s.status,
            ownerDepartmentName: s.ownerDepartment?.name ?? null,
            completedAt: s.completedAt?.toISOString() ?? null,
            completedByName: s.completedBy?.name ?? null,
          })),
        };

        await tx.dealProgressStep.deleteMany({
          where: { flowId: opp.progressFlow.id },
        });

        flow = await tx.dealProgressFlow.update({
          where: { id: opp.progressFlow.id },
          data: {
            templateId: template.id,
            templateName: template.name,
            templateVersion: template.version,
            startedById: actor.id,
            startedAt: now,
            status: "ACTIVE",
            closedAt: null,
            closedById: null,
            closeReason: null,
            closedHistoryJson: [
              ...existingHistory,
              archivedCycle,
            ] as unknown as Prisma.InputJsonValue,
            steps: { create: buildStepsCreatePayload() },
            logs: {
              create: {
                userId: actor.id,
                actorDeptGroup,
                actionType: "FLOW_STARTED",
                content: `Started new production flow cycle #${
                  existingHistory.length + 2
                } "${template.name}".${
                  addedNames ? ` Assigned members: ${addedNames}.` : ""
                }`,
              },
            },
          },
          include: DEAL_PROGRESS_FLOW_INCLUDE,
        });
      } else {
        flow = await tx.dealProgressFlow.create({
          data: {
            opportunityId,
            templateId: template.id,
            templateName: template.name,
            templateVersion: template.version,
            startedById: actor.id,
            status: "ACTIVE",
            steps: { create: buildStepsCreatePayload() },
            logs: {
              create: {
                userId: actor.id,
                actorDeptGroup,
                actionType: "FLOW_STARTED",
                content: `Started production flow "${template.name}".${
                  addedNames ? ` Assigned members: ${addedNames}.` : ""
                }`,
              },
            },
          },
          include: DEAL_PROGRESS_FLOW_INCLUDE,
        });
      }

      const engineSteps = flow.steps.map(toEngineStep);
      const nextSummary = summarizeFlowProgress(engineSteps);

      const updatedOpp = await tx.opportunity.update({
        where: { id: opportunityId },
        data: {
          progressBoardBucket: nextSummary.progressBoardBucket,
          progressCurrentStepTitle: nextSummary.progressCurrentStepTitle,
          progressCompletedSteps: nextSummary.progressCompletedSteps,
          progressTotalSteps: nextSummary.progressTotalSteps,
          progressSlaDueAt: nextSummary.progressSlaDueAt,
        },
        select: operationsCardSelect,
      });

      if (newlySelectedUsers.length > 0) {
        await tx.activityLog.create({
          data: {
            opportunityId,
            userId: actor.id,
            type: "SYSTEM_UPDATE",
            content: `Started Production Flow and added ${addedNames} to the team.`,
          },
        });
      }

      return { createdFlow: flow, summary: nextSummary, boardCardDeal: updatedOpp };
    }
  );

  if (newlySelectedUsers.length > 0) {
    invalidateOpportunityReadAccess(opportunityId);
    invalidatePipelineRecipientCache(opportunityId);
  }

  const dto = serializeDealProgressFlow(createdFlow, opp);

  runBackgroundJob(async () => {
    await notifyPrivatePipelineUpdate(opportunityId, {
      action: "PROGRESS_UPDATED",
      dealId: opportunityId,
      deal: boardCardDeal,
      summary: {
        ...summary,
        progressSlaDueAt: summary.progressSlaDueAt?.toISOString() ?? null,
      },
      progressFlow: buildBoardFlowSnapshot(dto),
      ...(newlySelectedUsers.length > 0
        ? {
            addedMembers: newlySelectedUsers.map((u) => ({
              id: u.id,
              name: u.name,
              email: u.email,
              image: u.image,
            })),
          }
        : {}),
    });

    const sentLineUserIds = new Set<string>();
    if (newlySelectedUsers.length > 0) {
      await notifyDealMembersForProgress({
        opportunityId,
        topic: opp.topic,
        senderId: actor.id,
        type: "PROGRESS_HANDOFF",
        title: `เริ่มแผนผลิตใหม่: ${opp.topic}`,
        message: `คุณได้รับมอบหมายเข้าร่วมแผนผลิตของงาน "${opp.topic}" เรียบร้อยแล้ว`,
        recipientUserIds: newlySelectedUsers.map((u) => u.id),
        sentLineUserIds,
      });
    }

    const firstStep = createdFlow.steps[0];
    if (firstStep?.ownerDepartmentId) {
      await notifyDealMembersForProgress({
        opportunityId,
        topic: opp.topic,
        senderId: actor.id,
        type: "PROGRESS_HANDOFF",
        title: `เริ่มแผนผลิตใหม่: ${opp.topic}`,
        message: `ถึงขั้นตอนที่ 1: ${firstStep.title} กรุณาตรวจสอบและดำเนินการต่อ`,
        targetDepartmentIds: [firstStep.ownerDepartmentId],
        sentLineUserIds,
      });
    }
  });

  return {
    flow: dto,
    summary,
    teamMembers: combinedTeam.map((u) => ({
      id: u.id,
      name: u.name,
      email: u.email,
      image: u.image,
    })),
  };
}

/**
 * Closes / cancels an active Production Flow with a mandatory reason.
 * Preserves full history in `DealProgressLog` and on `DealProgressFlow` while removing
 * the card from the active Production Matrix Board.
 */
export async function closeDealProgressFlow(
  opportunityId: string,
  reason: string
): Promise<{ flow: DealProgressFlowDTO }> {
  const { actor } = await requireOpportunityAccess(opportunityId, {
    capability: "deal:view",
  });
  await requireAnyMenuPermission(actor.id, actor.role, ["pipeline.progress"]);
  await requireAnyMenuPermission(actor.id, actor.role, ["pipeline.information"]);

  const cleanReason = (reason || "").trim();
  if (!cleanReason) {
    throw new Error("Please enter a reason for closing this Production Flow");
  }

  const [opp, freshDepts] = await Promise.all([
    prisma.opportunity.findUnique({
      where: { id: opportunityId },
      select: {
        id: true,
        topic: true,
        ownerId: true,
        owner: {
          select: {
            id: true,
            departments: { select: { id: true, name: true } },
          },
        },
        reserveId: true,
        invoiceId: true,
        goodsReadyDate: true,
        goodsLoadingDate: true,
        factoryConfirmedReadyDate: true,
        factoryReadyDateAcknowledgedAt: true,
        progressFlow: { select: { id: true, status: true, templateName: true } },
      },
    }),
    resolveFreshActorDepartments(
      actor.id,
      actor.departmentIds,
      actor.departments
    ),
  ]);

  if (!opp) throw new Error("Opportunity not found");
  const closeFlowActor: FlowActor = {
    id: actor.id,
    role: actor.role,
    departmentIds: freshDepts.departmentIds,
    departments: freshDepts.departments,
  };
  if (
    !canActorManageDealSaleFlow(
      closeFlowActor,
      buildDealOwnershipContext(opp.ownerId, opp.owner?.departments)
    )
  ) {
    throw new Error(
      "เฉพาะเจ้าของ Deal, หัวหน้าแผนก หรือ Admin เท่านั้นที่สามารถปิด Production Flow ได้"
    );
  }
  if (!opp.progressFlow || opp.progressFlow.status !== "ACTIVE") {
    throw new Error("No active Production Flow found on this card");
  }

  const now = new Date();
  const actorDeptGroup = resolveActorDeptGroup({
    id: actor.id,
    role: actor.role,
    departmentIds: freshDepts.departmentIds,
    departments: freshDepts.departments,
  });

  const closedFlow = await prisma.$transaction(async (tx) => {
    const updated = await tx.dealProgressFlow.update({
      where: { id: opp.progressFlow!.id },
      data: {
        status: "CLOSED",
        closedAt: now,
        closedById: actor.id,
        closeReason: cleanReason,
        logs: {
          create: {
            userId: actor.id,
            actorDeptGroup,
            actionType: "FLOW_CLOSED",
            content: `Closed Production Flow. Reason: ${cleanReason}`,
          },
        },
      },
      include: DEAL_PROGRESS_FLOW_INCLUDE,
    });

    await tx.opportunity.update({
      where: { id: opportunityId },
      data: {
        progressBoardBucket: null,
        progressCurrentStepTitle: null,
        progressCompletedSteps: 0,
        progressTotalSteps: 0,
        progressSlaDueAt: null,
      },
    });

    return updated;
  });

  const dto = serializeDealProgressFlow(closedFlow, opp);

  await supersedeOpportunitySaleReadyAlerts(opportunityId).catch((err) => {
    console.error("[SALE-READY-ACK-CLOSE-SUPERSEDE-ERROR]", err);
  });

  runBackgroundJob(async () => {
    await notifyPrivatePipelineUpdate(opportunityId, {
      action: "PROGRESS_UPDATED",
      dealId: opportunityId,
      summary: {
        progressBoardBucket: "NOT_STARTED",
        progressCurrentStepTitle: null,
        progressCompletedSteps: 0,
        progressTotalSteps: 0,
        progressSlaDueAt: null,
      },
      progressFlow: buildBoardFlowSnapshot(dto),
    });

    await notifyDealMembersForProgress({
      opportunityId,
      topic: opp.topic,
      senderId: actor.id,
      type: "PROGRESS_HANDOFF",
      title: `ปิดแผนผลิตแล้ว: ${opp.topic}`,
      message: `ปิดแผนผลิตโดย ${actor.name || "ฝ่ายขาย"} — เหตุผล: ${cleanReason}`,
    });
  });

  return { flow: dto };
}

export interface SaveProgressStepInput {
  stepId: string;
  action:
    | "SAVE_DRAFT"
    | "COMPLETE"
    | "SET_CONFIRMED_LOADING_DATE"
    | "REOPEN"
    | "FACTORY_PENDING"
    | "FACTORY_CONFIRM"
    | "FACTORY_REVISE_PRE_STEP4"
    | "ADD_POSTPONE_ROUND"
    | "FACTORY_POSTPONE_DECISION"
    | "WAREHOUSE_STOCK_IN"
    | "RECORD_MEETING_SUMMARY"
    | "ADD_FACTORY_DELAY_ROUND"
    | "UPDATE_FACTORY_DELAY_ROUND"
    | "CONFIRM_FACTORY_DELAY_DATE"
    | "EXPORT_CONFIRM_FACTORY_DELAY";
  note?: string;
  reserveId?: string | null;
  invoiceId?: string | null;
  codeName?: string | null; // Stage 2 (Warehouse -> Factory reference code name)
  desiredLoadingMonth?: string | null; // YYYY-MM or YYYY-MM-DD (Stage 1 customer target loading)
  confirmedLoadingDate?: string | null; // YYYY-MM-DD (Stage 4 customer confirmed loading date)
  customValues?: Record<string, string>;
  // Group 3 (Factory Estimate / Confirm / Pre-Step-4 Revise)
  revisionMode?: "ESTIMATE" | "CONFIRMED";
  estimatedReadyDate?: string | null;
  pendingReason?: string | null;
  pendingItems?: PendingMaterialItem[];
  confirmedReadyDate?: string | null;
  // Group 5 (Linear Post-Confirmation Schedule Changes: Stage 5->6->7->8...)
  roundId?: string;
  postponeType?: "SCHEDULED" | "INDEFINITE" | "CANCEL" | "INDEFINITE_OR_CANCEL";
  newLoadingDate?: string | null;
  reason?: string;
  factoryChoice?: "CAN_POSTPONE" | "CANNOT_POSTPONE";
  factoryNote?: string;
  warehouseStockInDate?: string | null;
  warehouseNote?: string;
  meetingDateTime?: string | null;
  meetingSummary?: string;
  // Branch 2: Factory Postponement mini-loop
  factoryDelayMode?: "ESTIMATE" | "CONFIRMED";
  exportNewLoadingDate?: string | null;
  exportNote?: string;
}

function parseBangkokDateOnly(dateStr: string): Date {
  const cleaned = dateStr.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleaned)) {
    throw new Error("Invalid date format (expected YYYY-MM-DD)");
  }
  const d = new Date(`${cleaned}T00:00:00+07:00`);
  if (Number.isNaN(d.getTime())) {
    throw new Error("Invalid date value");
  }
  return d;
}

export async function saveDealProgressStep(
  input: SaveProgressStepInput
): Promise<{ flow: DealProgressFlowDTO; summary: FlowSummarySnapshot }> {
  const targetRecord = await prisma.dealProgressStep.findUnique({
    where: { id: input.stepId },
    include: {
      ownerDepartment: { select: { id: true, name: true } },
      flow: {
        include: {
          opportunity: {
            select: {
              id: true,
              topic: true,
              ownerId: true,
              owner: {
                select: {
                  id: true,
                  departments: { select: { id: true, name: true } },
                },
              },
              status: true,
              reserveId: true,
              invoiceId: true,
              goodsReadyDate: true,
              goodsLoadingDate: true,
              factoryConfirmedReadyDate: true,
              factoryReadyDateAcknowledgedAt: true,
            },
          },
          steps: {
            orderBy: { order: "asc" },
            include: {
              ownerDepartment: { select: { id: true, name: true } },
              completedBy: { select: { id: true, name: true } },
              updatedBy: { select: { id: true, name: true } },
            },
          },
        },
      },
    },
  });

  if (!targetRecord) throw new Error("Progress step not found");
  if (targetRecord.flow.status !== "ACTIVE") {
    throw new Error("This Production Flow has been closed and can no longer be edited");
  }

  const opp = targetRecord.flow.opportunity;
  const { actor } = await requireOpportunityAccess(opp.id, {
    capability: "deal:view",
  });
  await requireAnyMenuPermission(actor.id, actor.role, ["pipeline.progress"]);

  const freshDepts = await resolveFreshActorDepartments(
    actor.id,
    actor.departmentIds,
    actor.departments
  );

  const flowActor: FlowActor = {
    id: actor.id,
    role: actor.role,
    departmentIds: freshDepts.departmentIds,
    departments: freshDepts.departments,
  };
  const actorDeptGroup = resolveActorDeptGroup(flowActor);

  const allEngineSteps = targetRecord.flow.steps.map(toEngineStep);
  const currentEngineStep = allEngineSteps.find(
    (s) => s.id === targetRecord.id
  )!;
  const stepConfig = currentEngineStep.config;
  const currentData: ProgressStepData = { ...currentEngineStep.data };

  // 1. Sequential lock guard (must complete all prior mandatory steps)
  if (
    !arePriorMandatoryStepsComplete(allEngineSteps, currentEngineStep.order)
  ) {
    throw new Error("Please complete all previous mandatory steps first");
  }

  // 2. Resolve Factory/Warehouse department bindings (from current step or Step 5 / Step 2 / Step 3)
  const postponeStepRef = allEngineSteps.find(
    (s) => s.config.kind === "POSTPONE_MULTI_ROUND"
  );
  const factoryStepRef = allEngineSteps.find(
    (s) => s.config.kind === "FACTORY_CONFIRM_SLA"
  );
  const warehouseStepRef = allEngineSteps.find(
    (s) => s.code === "WAREHOUSE_PLAN"
  );

  const factoryDeptId =
    stepConfig.factoryDepartmentId ??
    postponeStepRef?.config.factoryDepartmentId ??
    factoryStepRef?.ownerDepartmentId ??
    null;
  const warehouseDeptId =
    stepConfig.warehouseDepartmentId ??
    postponeStepRef?.config.warehouseDepartmentId ??
    warehouseStepRef?.ownerDepartmentId ??
    null;
  const factoryDeptName =
    stepConfig.factoryDeptName ||
    postponeStepRef?.config.factoryDeptName ||
    factoryStepRef?.ownerDepartmentName ||
    "Factory";
  const warehouseDeptName =
    stepConfig.warehouseDeptName ||
    postponeStepRef?.config.warehouseDeptName ||
    warehouseStepRef?.ownerDepartmentName ||
    "Warehouse";

  const dealOwner = buildDealOwnershipContext(
    opp.ownerId,
    opp.owner?.departments
  );

  // 3. Action-level permission checks (ID-first, rename-safe + Hybrid Ownership Policy)
  if (
    [
      "SAVE_DRAFT",
      "COMPLETE",
      "SET_CONFIRMED_LOADING_DATE",
      "REOPEN",
      "FACTORY_PENDING",
      "FACTORY_CONFIRM",
      "FACTORY_REVISE_PRE_STEP4",
    ].includes(input.action)
  ) {
    if (!canActorEditStepOwner(flowActor, currentEngineStep)) {
      throw new Error(
        `This step is restricted to the ${
          currentEngineStep.ownerDepartmentName || "assigned"
        } department`
      );
    }
    if (!canActorEditProgressStep(flowActor, currentEngineStep, dealOwner)) {
      throw new Error(
        "เฉพาะเจ้าของ Deal, หัวหน้าแผนก หรือ Admin เท่านั้นที่สามารถแก้ไขขั้นตอนฝ่ายขายนี้ได้"
      );
    }
  } else if (
    input.action === "ADD_POSTPONE_ROUND" ||
    input.action === "EXPORT_CONFIRM_FACTORY_DELAY"
  ) {
    const canSale = await hasAnyMenuPermission(actor.id, actor.role, [
      "pipeline.information",
    ]);
    if (!canSale && !canActorEditStepOwner(flowActor, currentEngineStep)) {
      throw new Error("Only Sale / Export can perform this action");
    }
    if (!canActorManageDealSaleFlow(flowActor, dealOwner)) {
      throw new Error(
        "เฉพาะเจ้าของ Deal, หัวหน้าแผนก หรือ Admin เท่านั้นที่สามารถดำเนินการฝั่งฝ่ายขายได้"
      );
    }
  } else if (
    input.action === "FACTORY_POSTPONE_DECISION" ||
    input.action === "ADD_FACTORY_DELAY_ROUND" ||
    input.action === "UPDATE_FACTORY_DELAY_ROUND" ||
    input.action === "CONFIRM_FACTORY_DELAY_DATE"
  ) {
    const isOpsActor =
      actorMatchesDepartment(flowActor, factoryDeptId, factoryDeptName) ||
      actorMatchesDepartment(flowActor, warehouseDeptId, warehouseDeptName);
    if (!isOpsActor) {
      throw new Error(
        "Only Factory or Warehouse department can perform this action"
      );
    }
  } else if (input.action === "WAREHOUSE_STOCK_IN") {
    if (
      !actorMatchesDepartment(flowActor, warehouseDeptId, warehouseDeptName)
    ) {
      throw new Error(
        "Only the assigned Warehouse department can record the stock-in date"
      );
    }
  } else if (input.action === "RECORD_MEETING_SUMMARY") {
    const canSale = await hasAnyMenuPermission(actor.id, actor.role, [
      "pipeline.information",
    ]);
    const hasSaleAuthority =
      canActorManageDealSaleFlow(flowActor, dealOwner) &&
      (canSale || canActorEditStepOwner(flowActor, currentEngineStep));
    const allowed =
      actor.role === "ADMIN" ||
      hasSaleAuthority ||
      (!isSaleFlowStep(currentEngineStep) &&
        canActorEditStepOwner(flowActor, currentEngineStep)) ||
      actorMatchesDepartment(flowActor, factoryDeptId, factoryDeptName) ||
      actorMatchesDepartment(flowActor, warehouseDeptId, warehouseDeptName);
    if (!allowed) {
      throw new Error(
        "You do not have permission to record a meeting summary for this step"
      );
    }
  }

  const now = new Date();
  const companyHolidays = await getCompanyHolidaysAction();
  const holidaySet = new Set(companyHolidays);

  let nextStatus: ProgressStepStatus = targetRecord.status;
  let nextCompletedById: string | null = targetRecord.completedById;
  let nextCompletedAt: Date | null = targetRecord.completedAt;
  let relockStepIds: string[] = [];
  const oppPatch: Prisma.OpportunityUpdateInput = {};

  type PendingNotificationJob = {
    type: "PROGRESS_HANDOFF" | "PROGRESS_DATE_CONFIRMED";
    title: string;
    message: string;
    recipientUserIds?: string[];
    targetDepartmentIds?: string[];
    targetDepartmentNames?: string[];
  };
  const notificationJobs: PendingNotificationJob[] = [];
  const logEntries: Array<{ actionType: string; content: string }> = [];

  if (input.note !== undefined) {
    currentData.note = input.note.trim();
  }
  if (input.customValues !== undefined) {
    currentData.customValues = input.customValues;
  }

  switch (input.action) {
    case "SAVE_DRAFT": {
      if (stepConfig.kind === "RESERVE_BOOKING") {
        if (input.reserveId !== undefined) {
          const cleanReserve = input.reserveId?.trim() || null;
          currentData.reserveId = cleanReserve;
          oppPatch.reserveId = cleanReserve;
        }
        if (input.invoiceId !== undefined) {
          const cleanInvoice = input.invoiceId?.trim() || null;
          currentData.invoiceId = cleanInvoice;
          oppPatch.invoiceId = cleanInvoice;
        }
        if (input.desiredLoadingMonth !== undefined) {
          const cleanTarget = input.desiredLoadingMonth?.trim() || null;
          if (
            cleanTarget &&
            !/^\d{4}-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01]))?$/.test(
              cleanTarget
            )
          ) {
            throw new Error(
              "Invalid desired loading date/month format (YYYY-MM or YYYY-MM-DD)"
            );
          }
          currentData.desiredLoadingMonth = cleanTarget;
          if (cleanTarget && /^\d{4}-\d{2}-\d{2}$/.test(cleanTarget)) {
            oppPatch.goodsLoadingDate = parseBangkokDateOnly(cleanTarget);
          }
        }
      }
      if (targetRecord.code === "WAREHOUSE_PLAN" && input.codeName !== undefined) {
        currentData.codeName = input.codeName?.trim() || null;
      }
      if (targetRecord.code === "SALE_CONFIRM_LOADING" && input.confirmedLoadingDate !== undefined) {
        const cleanConfirmed = input.confirmedLoadingDate?.trim() || null;
        if (cleanConfirmed) {
          oppPatch.goodsLoadingDate = parseBangkokDateOnly(cleanConfirmed);
        }
        currentData.confirmedLoadingDate = cleanConfirmed;
      }
      if (nextStatus === "LOCKED") nextStatus = "ACTIVE";
      break;
    }

    case "COMPLETE": {
      if (targetRecord.code === "WAREHOUSE_PLAN" && input.codeName !== undefined) {
        currentData.codeName = input.codeName?.trim() || null;
      }
      if (targetRecord.code === "SALE_CONFIRM_LOADING" && input.confirmedLoadingDate !== undefined) {
        const cleanConfirmed = input.confirmedLoadingDate?.trim() || null;
        if (cleanConfirmed) {
          oppPatch.goodsLoadingDate = parseBangkokDateOnly(cleanConfirmed);
        }
        currentData.confirmedLoadingDate = cleanConfirmed;
      }
      if (stepConfig.kind === "RESERVE_BOOKING") {
        const cleanReserve = (
          input.reserveId ??
          currentData.reserveId ??
          opp.reserveId ??
          ""
        ).trim();
        if (!cleanReserve) {
          throw new Error(
            "กรุณากรอก Reserve ID ก่อนยืนยันเปิดใบจอง"
          );
        }
        currentData.reserveId = cleanReserve;
        oppPatch.reserveId = cleanReserve;

        if (input.invoiceId !== undefined) {
          const cleanInvoice = input.invoiceId?.trim() || null;
          currentData.invoiceId = cleanInvoice;
          oppPatch.invoiceId = cleanInvoice;
        } else if (opp.invoiceId !== undefined) {
          currentData.invoiceId = opp.invoiceId;
        }

        const cleanTarget = (
          input.desiredLoadingMonth ??
          currentData.desiredLoadingMonth ??
          ""
        ).trim();
        if (!cleanTarget) {
          throw new Error(
            "กรุณาระบุวันที่หรือเดือนที่ลูกค้าต้องการโหลดสินค้า"
          );
        }
        if (
          !/^\d{4}-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01]))?$/.test(cleanTarget)
        ) {
          throw new Error(
            "Invalid desired loading date/month format (YYYY-MM or YYYY-MM-DD)"
          );
        }
        currentData.desiredLoadingMonth = cleanTarget;
        if (/^\d{4}-\d{2}-\d{2}$/.test(cleanTarget)) {
          oppPatch.goodsLoadingDate = parseBangkokDateOnly(cleanTarget);
        }
      }
      nextStatus = "COMPLETED";
      nextCompletedById = actor.id;
      nextCompletedAt = now;

      const detailParts: string[] = [];
      if (stepConfig.kind === "RESERVE_BOOKING" && currentData.reserveId) {
        detailParts.push(`Reserve ID: ${currentData.reserveId}`);
      }
      if (stepConfig.kind === "RESERVE_BOOKING" && currentData.invoiceId) {
        detailParts.push(`Invoice No: ${currentData.invoiceId}`);
      }
      if (targetRecord.code === "WAREHOUSE_PLAN" && currentData.codeName) {
        detailParts.push(`Code Name: ${currentData.codeName}`);
      }
      if (
        stepConfig.kind === "RESERVE_BOOKING" &&
        currentData.desiredLoadingMonth
      ) {
        detailParts.push(`Target Load: ${currentData.desiredLoadingMonth}`);
      }
      if (
        targetRecord.code === "SALE_CONFIRM_LOADING" &&
        currentData.confirmedLoadingDate
      ) {
        detailParts.push(
          `Confirmed Load: ${formatLogDate(currentData.confirmedLoadingDate)}`
        );
      }
      if (currentData.note) {
        detailParts.push(`Note: ${currentData.note}`);
      }
      logEntries.push({
        actionType: "STEP_COMPLETED",
        content: `Completed Step ${currentEngineStep.order}: ${currentEngineStep.title}${
          detailParts.length > 0 ? `. ${detailParts.join(" · ")}` : "."
        }`,
      });
      break;
    }

    case "SET_CONFIRMED_LOADING_DATE": {
      if (targetRecord.code !== "SALE_CONFIRM_LOADING") {
        throw new Error(
          "Confirmed loading date can only be set on Stage 4 (SALE_CONFIRM_LOADING)"
        );
      }
      const cleanConfirmed = (input.confirmedLoadingDate || "").trim();
      if (!cleanConfirmed || !/^\d{4}-\d{2}-\d{2}$/.test(cleanConfirmed)) {
        throw new Error("กรุณาเลือกวันที่ลูกค้ายืนยันโหลดสินค้า");
      }
      const parsedLoadingDate = parseBangkokDateOnly(cleanConfirmed);
      currentData.confirmedLoadingDate = cleanConfirmed;
      oppPatch.goodsLoadingDate = parsedLoadingDate;
      // Preserve existing COMPLETED status & original SLA timestamp without reopening
      logEntries.push({
        actionType: "LOADING_DATE_CONFIRMED",
        content: `Customer confirmed loading date: ${formatLogDate(cleanConfirmed)}.`,
      });
      break;
    }

    case "REOPEN": {
      if (isDownstreamMandatoryCompleted(allEngineSteps, currentEngineStep.order)) {
        throw new Error(
          stepConfig.kind === "FACTORY_CONFIRM_SLA"
            ? "Initial loading date is already confirmed. Please report any factory delay in the change stage below."
            : "Cannot reopen this step because a subsequent step has already been completed."
        );
      }
      nextStatus = "ACTIVE";
      nextCompletedById = null;
      nextCompletedAt = null;
      // Re-lock any downstream ACTIVE step (e.g. Step 2 Warehouse) so two stages are never Active simultaneously
      relockStepIds = computeStepRelockTransitions(
        allEngineSteps,
        currentEngineStep.order
      );
      logEntries.push({
        actionType: "STEP_REOPENED",
        content: `Reopened Step ${currentEngineStep.order}: ${currentEngineStep.title}.`,
      });
      break;
    }

    case "FACTORY_PENDING": {
      if (!input.estimatedReadyDate?.trim()) {
        throw new Error("Please select an Estimate Ready Date");
      }
      parseBangkokDateOnly(input.estimatedReadyDate);

      const sanitizedItems = sanitizePendingItems(input.pendingItems);
      const cleanReason = (input.pendingReason ?? input.note ?? "").trim();

      if (sanitizedItems.length === 0 && !cleanReason) {
        throw new Error(
          "Please enter a reason or add at least one waiting list item"
        );
      }

      currentData.factoryDecision = "PENDING";
      currentData.estimatedReadyDate = input.estimatedReadyDate.trim();
      currentData.pendingReason = cleanReason || null;
      currentData.pendingItems = sanitizedItems;
      currentData.note = cleanReason || undefined;
      nextStatus = "PENDING";
      nextCompletedById = null;
      nextCompletedAt = null;

      const itemsSummary =
        sanitizedItems.length > 0
          ? `รอวัตถุดิบ/อุปกรณ์ ${sanitizedItems.length} รายการ: ${sanitizedItems
              .map((i) => i.itemName)
              .slice(0, 3)
              .join(", ")}`
          : cleanReason.slice(0, 90);

      notificationJobs.push({
        type: "PROGRESS_HANDOFF",
        title: `โรงงานแจ้งวันคาดการณ์พร้อมส่ง: ${opp.topic}`,
        message: `คาดว่าสินค้าพร้อมเข้าคลังวันที่ ${formatLogDate(
          input.estimatedReadyDate
        )} — ${itemsSummary}`,
        recipientUserIds: [opp.ownerId],
      });

      logEntries.push({
        actionType: "FACTORY_ESTIMATE",
        content: `Submitted Estimate Ready Date: ${formatLogDate(
          input.estimatedReadyDate
        )}.${
          sanitizedItems.length > 0
            ? ` Waiting on: ${sanitizedItems
                .map(
                  (i) =>
                    `${i.itemName}${
                      i.etaDate ? ` (ETA ${formatLogDate(i.etaDate)})` : ""
                    }`
                )
                .join(", ")}.`
            : ""
        }${cleanReason ? ` Reason: ${cleanReason}` : ""}`,
      });
      break;
    }

    case "FACTORY_CONFIRM": {
      if (!input.confirmedReadyDate) {
        throw new Error("Please select the Goods Ready for Warehouse date");
      }
      const parsedReadyDate = parseBangkokDateOnly(input.confirmedReadyDate);
      currentData.factoryDecision = "CONFIRMED";
      currentData.confirmedReadyDate = input.confirmedReadyDate.trim();
      if (!currentData.firstConfirmedAt) {
        currentData.firstConfirmedAt = now.toISOString();
      }
      if (input.pendingItems) {
        currentData.pendingItems = sanitizePendingItems(input.pendingItems);
      }
      nextStatus = "COMPLETED";
      nextCompletedById = actor.id;
      nextCompletedAt = now;

      // Write ONLY factoryConfirmedReadyDate; NEVER overwrite goodsReadyDate directly
      oppPatch.factoryConfirmedReadyDate = parsedReadyDate;
      oppPatch.factoryReadyDateAcknowledgedAt = null;

      notificationJobs.push({
        type: "PROGRESS_DATE_CONFIRMED",
        title: `โรงงานยืนยันวันสินค้าพร้อมเข้าคลังแล้ว: ${opp.topic}`,
        message: `สินค้าพร้อมเข้าคลังวันที่ ${formatLogDate(
          input.confirmedReadyDate
        )} — กรุณาเปิดแท็บ Sale Deal เพื่อยืนยันวันรับทราบและแจ้งลูกค้า`,
        recipientUserIds: [opp.ownerId],
      });

      const isPostRevisionConfirm = (currentData.revisions?.length ?? 0) > 0;
      logEntries.push({
        actionType: "FACTORY_CONFIRMED",
        content: `${
          isPostRevisionConfirm
            ? `Confirmed Revised Ready Date (Rev.${currentData.revisions!.length})`
            : "Confirmed Ready Date"
        }: ${formatLogDate(input.confirmedReadyDate)}.${
          currentData.note ? ` Note: ${currentData.note}` : ""
        }`,
      });
      break;
    }

    case "FACTORY_REVISE_PRE_STEP4": {
      if (stepConfig.kind !== "FACTORY_CONFIRM_SLA") {
        throw new Error("Pre-Step-4 revision is only supported on Factory Acceptance step");
      }
      if (
        isDownstreamMandatoryCompleted(allEngineSteps, currentEngineStep.order)
      ) {
        throw new Error(
          "Initial loading date is already confirmed by Export. Please open a Factory Postponement round below Step 4 instead."
        );
      }

      const cleanReason = (input.reason ?? input.pendingReason ?? "").trim();
      if (!cleanReason) {
        throw new Error("Please enter a reason for revising the ready date");
      }

      const revisionMode =
        input.revisionMode === "ESTIMATE" ? "ESTIMATE" : "CONFIRMED";
      const prevDate =
        currentData.confirmedReadyDate ||
        currentData.estimatedReadyDate ||
        null;

      // Preserve initial 7-workday SLA completion timestamp forever
      if (!currentData.firstConfirmedAt && targetRecord.completedAt) {
        currentData.firstConfirmedAt = targetRecord.completedAt.toISOString();
      }

      const existingRevisions = currentData.revisions || [];
      const nextRevNo = existingRevisions.length + 1;

      if (revisionMode === "ESTIMATE") {
        if (!input.estimatedReadyDate?.trim()) {
          throw new Error("Please select a new Estimate Ready Date");
        }
        parseBangkokDateOnly(input.estimatedReadyDate);
        const sanitizedItems = sanitizePendingItems(input.pendingItems);
        const newEstDate = input.estimatedReadyDate.trim();

        const revRecord: FactoryRevisionRecord = {
          id: `rev-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          revisionNumber: nextRevNo,
          previousDate: prevDate,
          newDate: newEstDate,
          mode: "ESTIMATE",
          reason: cleanReason,
          pendingItems: sanitizedItems,
          createdAt: now.toISOString(),
          createdById: actor.id,
          createdByName: actor.name || "Factory",
        };

        currentData.revisions = [...existingRevisions, revRecord];
        currentData.factoryDecision = "PENDING";
        currentData.estimatedReadyDate = newEstDate;
        currentData.confirmedReadyDate = null;
        currentData.pendingReason = cleanReason;
        currentData.pendingItems = sanitizedItems;
        currentData.note = cleanReason;

        nextStatus = "PENDING";
        nextCompletedById = null;
        nextCompletedAt = null;

        // Lock Step 4 so Export cannot confirm loading until Factory confirms a new Ready Date
        relockStepIds = computeStepRelockTransitions(
          allEngineSteps,
          currentEngineStep.order
        );

        oppPatch.factoryConfirmedReadyDate = null;
        oppPatch.factoryReadyDateAcknowledgedAt = null;

        notificationJobs.push({
          type: "PROGRESS_HANDOFF",
          title: `โรงงานแจ้งปรับวันพร้อมเข้าคลัง (ครั้งที่ ${nextRevNo}): ${opp.topic}`,
          message: `ปรับเป็นวันคาดการณ์ใหม่ ${formatLogDate(
            newEstDate
          )}${prevDate ? ` (จากเดิม ${formatLogDate(prevDate)})` : ""} — ล็อกขั้นตอนที่ 4 ชั่วคราวจนกว่าโรงงานจะยืนยันวันใหม่ เหตุผล: ${cleanReason}`,
          recipientUserIds: [opp.ownerId],
        });
        if (warehouseDeptId || warehouseDeptName) {
          notificationJobs.push({
            type: "PROGRESS_HANDOFF",
            title: `โรงงานปรับแผนผลิต (ครั้งที่ ${nextRevNo}): ${opp.topic}`,
            message: `โรงงานปรับวันพร้อมเข้าคลังเป็นวันคาดการณ์ ${formatLogDate(
              newEstDate
            )} เหตุผล: ${cleanReason}`,
            ...(warehouseDeptId
              ? { targetDepartmentIds: [warehouseDeptId] }
              : { targetDepartmentNames: [warehouseDeptName] }),
          });
        }

        logEntries.push({
          actionType: "FACTORY_REVISED_TO_ESTIMATE",
          content: `Revised Ready Date (Rev.${nextRevNo}) — reverted to Estimate: ${formatLogDate(
            newEstDate
          )}${prevDate ? ` (was ${formatLogDate(prevDate)})` : ""}.${
            sanitizedItems.length > 0
              ? ` Waiting on: ${sanitizedItems
                  .map((i) => i.itemName)
                  .join(", ")}.`
              : ""
          } Reason: ${cleanReason}`,
        });
      } else {
        if (!input.confirmedReadyDate?.trim()) {
          throw new Error("Please select the new Confirmed Ready Date");
        }
        const parsedNewConfirmed = parseBangkokDateOnly(
          input.confirmedReadyDate
        );
        const newConfirmedStr = input.confirmedReadyDate.trim();

        const revRecord: FactoryRevisionRecord = {
          id: `rev-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          revisionNumber: nextRevNo,
          previousDate: prevDate,
          newDate: newConfirmedStr,
          mode: "CONFIRMED",
          reason: cleanReason,
          createdAt: now.toISOString(),
          createdById: actor.id,
          createdByName: actor.name || "Factory",
        };

        currentData.revisions = [...existingRevisions, revRecord];
        currentData.factoryDecision = "CONFIRMED";
        currentData.confirmedReadyDate = newConfirmedStr;
        currentData.note = cleanReason;

        nextStatus = "COMPLETED";
        nextCompletedById = actor.id;
        nextCompletedAt = now;

        // Update factoryConfirmedReadyDate and reset acknowledgment so Sale Deal shows the alert banner again
        oppPatch.factoryConfirmedReadyDate = parsedNewConfirmed;
        oppPatch.factoryReadyDateAcknowledgedAt = null;

        notificationJobs.push({
          type: "PROGRESS_DATE_CONFIRMED",
          title: `โรงงานยืนยันวันพร้อมเข้าคลังใหม่ (ครั้งที่ ${nextRevNo}): ${opp.topic}`,
          message: `เปลี่ยนวันพร้อมเข้าคลัง${
            prevDate ? `จาก ${formatLogDate(prevDate)} ` : " "
          }เป็น ${formatLogDate(newConfirmedStr)} — กรุณาตรวจสอบและกดรับทราบในแท็บ Sale Deal เหตุผล: ${cleanReason}`,
          recipientUserIds: [opp.ownerId],
        });
        if (warehouseDeptId || warehouseDeptName) {
          notificationJobs.push({
            type: "PROGRESS_HANDOFF",
            title: `โรงงานอัปเดตวันพร้อมเข้าคลัง (ครั้งที่ ${nextRevNo}): ${opp.topic}`,
            message: `วันพร้อมเข้าคลังใหม่ที่ยืนยัน: ${formatLogDate(
              newConfirmedStr
            )} เหตุผล: ${cleanReason}`,
            ...(warehouseDeptId
              ? { targetDepartmentIds: [warehouseDeptId] }
              : { targetDepartmentNames: [warehouseDeptName] }),
          });
        }

        logEntries.push({
          actionType: "FACTORY_REVISED_CONFIRMED",
          content: `Revised Confirmed Ready Date (Rev.${nextRevNo}): ${
            prevDate ? `${formatLogDate(prevDate)} → ` : ""
          }${formatLogDate(newConfirmedStr)}. Reason: ${cleanReason}`,
        });
      }
      break;
    }

    case "ADD_POSTPONE_ROUND": {
      const reason = (input.reason || "").trim();
      if (!reason) throw new Error("กรุณาระบุเหตุผลการเลื่อนหรือยกเลิก");
      const postponeType: "SCHEDULED" | "INDEFINITE" | "CANCEL" =
        input.postponeType === "CANCEL"
          ? "CANCEL"
          : input.postponeType === "INDEFINITE" ||
            input.postponeType === "INDEFINITE_OR_CANCEL"
          ? "INDEFINITE"
          : "SCHEDULED";
      if (postponeType === "SCHEDULED" && !input.newLoadingDate?.trim()) {
        throw new Error("กรุณาระบุวันโหลดสินค้าใหม่");
      }
      if (postponeType === "SCHEDULED" && input.newLoadingDate) {
        parseBangkokDateOnly(input.newLoadingDate);
      }

      const existingRounds = currentData.postponeRounds || [];
      if (existingRounds.some((r) => !r.isResolved)) {
        throw new Error(
          "รอบการแก้ไขปัจจุบันยังไม่เสร็จสิ้น กรุณาดำเนินการรอบเดิมให้ครบก่อนเปิดรอบใหม่"
        );
      }
      const nextRoundNo = existingRounds.length + 1;
      const newRound: PostponeRoundItem = {
        id: `chg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        branch: "CUSTOMER",
        roundNumber: nextRoundNo,
        createdAt: now.toISOString(),
        createdById: actor.id,
        createdByName: actor.name || "Sale",
        postponeType,
        newLoadingDate:
          postponeType === "SCHEDULED"
            ? input.newLoadingDate?.trim() || null
            : null,
        reason,
        factoryChoice: null,
        warehouseStockInDate: null,
        meetingDateTime: null,
        meetingSummary: null,
        isResolved: false,
      };

      currentData.postponeRounds = [...existingRounds, newRound];
      nextStatus = "ACTIVE";
      nextCompletedById = null;
      nextCompletedAt = null;
      if (postponeType === "SCHEDULED" && newRound.newLoadingDate) {
        oppPatch.goodsLoadingDate = parseBangkokDateOnly(newRound.newLoadingDate);
      }

      const opsDeptIds = [factoryDeptId, warehouseDeptId].filter(
        (id): id is string => Boolean(id)
      );
      const typeLabel =
        postponeType === "SCHEDULED"
          ? `เลื่อนวันโหลดใหม่ (${formatLogDate(newRound.newLoadingDate)})`
          : postponeType === "CANCEL"
          ? "ยกเลิกออเดอร์/แผนโหลด"
          : "เลื่อนแบบไม่มีกำหนด";

      notificationJobs.push({
        type: "PROGRESS_HANDOFF",
        title: `Sale แจ้งแก้ไขครั้งที่ ${nextRoundNo}: ${opp.topic}`,
        message: `${typeLabel} — เหตุผล: ${reason}`,
        ...(opsDeptIds.length > 0
          ? { targetDepartmentIds: opsDeptIds }
          : { targetDepartmentNames: [factoryDeptName, warehouseDeptName] }),
      });

      logEntries.push({
        actionType: "CUSTOMER_POSTPONE_OPENED",
        content: `Sale เปิดรายการแก้ไขครั้งที่ ${nextRoundNo} — ${typeLabel}. เหตุผล: ${reason}`,
      });
      break;
    }

    case "FACTORY_POSTPONE_DECISION": {
      if (!input.roundId) throw new Error("Postponement round not found");
      const rounds = [...(currentData.postponeRounds || [])];
      const idx = rounds.findIndex((r) => r.id === input.roundId);
      if (idx === -1) throw new Error("Postponement round not found");
      if (
        getRoundBranch(rounds[idx]) !== "CUSTOMER" ||
        rounds[idx].postponeType !== "SCHEDULED"
      ) {
        throw new Error(
          "This round is not a scheduled sale postponement"
        );
      }

      const effectiveChoice: "CAN_POSTPONE" | "CANNOT_POSTPONE" =
        input.factoryChoice === "CANNOT_POSTPONE"
          ? "CANNOT_POSTPONE"
          : "CAN_POSTPONE";

      const newWarehouseDateStr = input.warehouseStockInDate?.trim() || null;
      if (!newWarehouseDateStr) {
        throw new Error("กรุณาระบุวันที่สินค้าพร้อมเข้าคลังใหม่");
      }
      const parsedWarehouseDate = parseBangkokDateOnly(newWarehouseDateStr);

      const canPostpone = effectiveChoice === "CAN_POSTPONE";
      rounds[idx] = {
        ...rounds[idx],
        factoryChoice: effectiveChoice,
        factoryDecidedById: actor.id,
        factoryDecidedByName: actor.name || "Factory / Warehouse",
        factoryDecidedAt: now.toISOString(),
        factoryNote: input.factoryNote?.trim() || null,
        warehouseStockInDate: newWarehouseDateStr,
        warehouseRecordedById: actor.id,
        warehouseRecordedByName: actor.name || "Factory / Warehouse",
        warehouseRecordedAt: now.toISOString(),
        warehouseNote: input.warehouseNote?.trim() || input.factoryNote?.trim() || null,
        isResolved: true,
      };
      currentData.postponeRounds = rounds;
      const allResolved = rounds.every((r) => r.isResolved);
      nextStatus = allResolved ? "COMPLETED" : "ACTIVE";
      nextCompletedById = allResolved ? actor.id : null;
      nextCompletedAt = allResolved ? now : null;

      oppPatch.factoryConfirmedReadyDate = parsedWarehouseDate;
      oppPatch.factoryReadyDateAcknowledgedAt = null;

      notificationJobs.push({
        type: "PROGRESS_DATE_CONFIRMED",
        title: `โรงงาน/คลัง รับทราบแก้ไขครั้งที่ ${rounds[idx].roundNumber}: ${opp.topic}`,
        message: `วันที่สินค้าเข้าคลังใหม่: ${formatLogDate(newWarehouseDateStr)} (${
          canPostpone ? "เลื่อนแผนผลิตได้" : "ต้องนำสินค้าเข้าคลัง"
        })`,
        recipientUserIds: [opp.ownerId],
      });

      logEntries.push({
        actionType: "CUSTOMER_POSTPONE_FACTORY_DECISION",
        content: `โรงงาน/คลัง รับทราบแก้ไขครั้งที่ ${
          rounds[idx].roundNumber
        } — วันสินค้าเข้าคลังใหม่: ${formatLogDate(newWarehouseDateStr)} (${
          canPostpone ? "เลื่อนแผนผลิตได้" : "เลื่อนแผนไม่ได้ ต้องนำเข้าคลัง"
        }).${
          rounds[idx].factoryNote ? ` หมายเหตุ: ${rounds[idx].factoryNote}` : ""
        }`,
      });
      break;
    }

    case "WAREHOUSE_STOCK_IN": {
      if (!input.roundId) throw new Error("Postponement round not found");
      if (!input.warehouseStockInDate?.trim()) {
        throw new Error("Please enter the warehouse stock-in date");
      }
      parseBangkokDateOnly(input.warehouseStockInDate);

      const rounds = [...(currentData.postponeRounds || [])];
      const idx = rounds.findIndex((r) => r.id === input.roundId);
      if (idx === -1) throw new Error("Postponement round not found");
      if (rounds[idx].factoryChoice !== "CANNOT_POSTPONE") {
        throw new Error(
          "Factory has not marked this round as unable to postpone"
        );
      }

      rounds[idx] = {
        ...rounds[idx],
        warehouseStockInDate: input.warehouseStockInDate.trim(),
        warehouseRecordedById: actor.id,
        warehouseRecordedByName: actor.name || "Warehouse",
        warehouseRecordedAt: now.toISOString(),
        warehouseNote: input.warehouseNote?.trim() || null,
        isResolved: true,
      };
      currentData.postponeRounds = rounds;
      const allResolved = rounds.every((r) => r.isResolved);
      nextStatus = allResolved ? "COMPLETED" : "ACTIVE";
      nextCompletedById = allResolved ? actor.id : null;
      nextCompletedAt = allResolved ? now : null;

      notificationJobs.push({
        type: "PROGRESS_HANDOFF",
        title: `คลังบันทึกวันรับสินค้าเข้าคลังแล้ว: ${opp.topic}`,
        message: `รอบที่ ${rounds[idx].roundNumber} — วันสินค้าเข้าคลัง: ${formatLogDate(
          input.warehouseStockInDate
        )}`,
        recipientUserIds: [opp.ownerId],
      });

      logEntries.push({
        actionType: "WAREHOUSE_STOCK_IN",
        content: `Recorded Warehouse Stock-In Date: ${formatLogDate(
          input.warehouseStockInDate
        )} (Customer Postponement Round #${rounds[idx].roundNumber}).${
          rounds[idx].warehouseNote
            ? ` Note: ${rounds[idx].warehouseNote}`
            : ""
        }`,
      });
      break;
    }

    case "RECORD_MEETING_SUMMARY": {
      if (!input.roundId) throw new Error("Postponement round not found");
      const summaryText = (input.meetingSummary || "").trim();
      if (!summaryText) throw new Error("Please enter a meeting summary");

      const rounds = [...(currentData.postponeRounds || [])];
      const idx = rounds.findIndex((r) => r.id === input.roundId);
      if (idx === -1) throw new Error("Postponement round not found");

      rounds[idx] = {
        ...rounds[idx],
        meetingDateTime: input.meetingDateTime?.trim() || now.toISOString(),
        meetingSummary: summaryText,
        meetingRecordedById: actor.id,
        meetingRecordedByName: actor.name || "Team Member",
        meetingRecordedAt: now.toISOString(),
        isResolved: true,
      };
      currentData.postponeRounds = rounds;
      const allResolved = rounds.every((r) => r.isResolved);
      nextStatus = allResolved ? "COMPLETED" : "ACTIVE";
      nextCompletedById = allResolved ? actor.id : null;
      nextCompletedAt = allResolved ? now : null;

      const meetingDeptIds = [
        factoryDeptId,
        warehouseDeptId,
        currentEngineStep.ownerDepartmentId,
      ].filter((id): id is string => Boolean(id));
      notificationJobs.push({
        type: "PROGRESS_HANDOFF",
        title: `บันทึกสรุปการประชุมเลื่อนแผนแล้ว: ${opp.topic}`,
        message: `รอบที่ ${rounds[idx].roundNumber}: ${summaryText.slice(0, 100)}`,
        ...(meetingDeptIds.length > 0
          ? { targetDepartmentIds: meetingDeptIds }
          : {
              targetDepartmentNames: [
                factoryDeptName,
                warehouseDeptName,
                "Export",
              ],
            }),
      });

      logEntries.push({
        actionType: "MEETING_SUMMARY_RECORDED",
        content: `Recorded Meeting Summary (Customer Postponement Round #${rounds[idx].roundNumber}): ${summaryText}`,
      });
      break;
    }

    // =========================================================================
    // BRANCH 2: FACTORY POSTPONEMENT (POST-STEP-4 MULTI-ROUND LOOP)
    // =========================================================================

    case "ADD_FACTORY_DELAY_ROUND": {
      const reason = (input.reason || input.pendingReason || "").trim();
      const delayMode =
        input.factoryDelayMode === "CONFIRMED" ? "CONFIRMED" : "ESTIMATE";
      const sanitizedItems = sanitizePendingItems(input.pendingItems);

      if (delayMode === "ESTIMATE") {
        if (!input.estimatedReadyDate?.trim()) {
          throw new Error("Please select an Estimate Ready Date");
        }
        parseBangkokDateOnly(input.estimatedReadyDate);
        if (!reason && sanitizedItems.length === 0) {
          throw new Error(
            "Please enter a delay reason or add at least one waiting list item"
          );
        }
      } else {
        if (!input.confirmedReadyDate?.trim()) {
          throw new Error("Please select the new Confirmed Ready Date");
        }
        parseBangkokDateOnly(input.confirmedReadyDate);
        if (!reason) {
          throw new Error("Please enter a reason for the factory postponement");
        }
      }

      const existingRounds = currentData.postponeRounds || [];
      if (existingRounds.some((r) => !r.isResolved)) {
        throw new Error(
          "รอบการแก้ไขปัจจุบันยังไม่เสร็จสิ้น กรุณาดำเนินการรอบเดิมให้ครบก่อนเปิดรอบใหม่"
        );
      }
      const existingFactoryRounds = existingRounds.filter(
        (r) => getRoundBranch(r) === "FACTORY"
      );
      const lastFactoryConfirmed = [...existingFactoryRounds]
        .reverse()
        .find((r) => r.confirmedReadyDate)?.confirmedReadyDate;
      const prevReadyDate =
        lastFactoryConfirmed ||
        factoryStepRef?.data.confirmedReadyDate ||
        (opp.factoryConfirmedReadyDate
          ? opp.factoryConfirmedReadyDate.toISOString().slice(0, 10)
          : null);

      const roundNo = existingRounds.length + 1;

      if (delayMode === "ESTIMATE") {
        const estDate = input.estimatedReadyDate!.trim();
        const newRound: PostponeRoundItem = {
          id: `fac-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          branch: "FACTORY",
          roundNumber: roundNo,
          createdAt: now.toISOString(),
          createdById: actor.id,
          createdByName: actor.name || "Factory",
          reason:
            reason ||
            `Waiting on ${sanitizedItems.map((i) => i.itemName).join(", ")}`,
          factoryDelayStage: "PENDING_MATERIALS",
          previousReadyDate: prevReadyDate,
          estimatedReadyDate: estDate,
          pendingItems: sanitizedItems,
          confirmedReadyDate: null,
          isResolved: false,
        };

        currentData.postponeRounds = [...existingRounds, newRound];
        nextStatus = "ACTIVE";
        nextCompletedById = null;
        nextCompletedAt = null;
        oppPatch.factoryReadyDateAcknowledgedAt = null;

        notificationJobs.push({
          type: "PROGRESS_HANDOFF",
          title: `โรงงานแจ้งเลื่อนแผนผลิต (รอบที่ ${roundNo}): ${opp.topic}`,
          message: `โรงงานแจ้งความล่าช้า — คาดว่าพร้อมวันที่ ${formatLogDate(
            estDate
          )} เหตุผล: ${newRound.reason}`,
          recipientUserIds: [opp.ownerId],
        });
        if (warehouseDeptId || warehouseDeptName) {
          notificationJobs.push({
            type: "PROGRESS_HANDOFF",
            title: `โรงงานแจ้งเลื่อนแผนผลิต (รอบที่ ${roundNo}): ${opp.topic}`,
            message: `โรงงานแจ้งความล่าช้า — คาดว่าพร้อมวันที่ ${formatLogDate(
              estDate
            )} เหตุผล: ${newRound.reason}`,
            ...(warehouseDeptId
              ? { targetDepartmentIds: [warehouseDeptId] }
              : { targetDepartmentNames: [warehouseDeptName] }),
          });
        }

        logEntries.push({
          actionType: "FACTORY_DELAY_OPENED",
          content: `Opened Factory Postponement (Round #${roundNo}) — Estimate Ready Date: ${formatLogDate(
            estDate
          )}${
            prevReadyDate ? ` (was ${formatLogDate(prevReadyDate)})` : ""
          }.${
            sanitizedItems.length > 0
              ? ` Waiting on: ${sanitizedItems
                  .map(
                    (i) =>
                      `${i.itemName}${
                        i.etaDate ? ` (ETA ${formatLogDate(i.etaDate)})` : ""
                      }`
                  )
                  .join(", ")}.`
              : ""
          } Reason: ${newRound.reason}`,
        });
      } else {
        const confirmedStr = input.confirmedReadyDate!.trim();
        const parsedConfirmed = parseBangkokDateOnly(confirmedStr);
        const newRound: PostponeRoundItem = {
          id: `fac-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          branch: "FACTORY",
          roundNumber: roundNo,
          createdAt: now.toISOString(),
          createdById: actor.id,
          createdByName: actor.name || "Factory",
          reason,
          factoryDelayStage: "AWAITING_EXPORT",
          previousReadyDate: prevReadyDate,
          estimatedReadyDate: null,
          pendingItems: [],
          confirmedReadyDate: confirmedStr,
          factoryConfirmedById: actor.id,
          factoryConfirmedByName: actor.name || "Factory",
          factoryConfirmedAt: now.toISOString(),
          factoryNote: input.factoryNote?.trim() || null,
          isResolved: false,
        };

        currentData.postponeRounds = [...existingRounds, newRound];
        nextStatus = "ACTIVE";
        nextCompletedById = null;
        nextCompletedAt = null;
        oppPatch.factoryConfirmedReadyDate = parsedConfirmed;
        oppPatch.factoryReadyDateAcknowledgedAt = null;

        notificationJobs.push({
          type: "PROGRESS_DATE_CONFIRMED",
          title: `โรงงานยืนยันวันพร้อมเข้าคลังใหม่ (รอบที่ ${roundNo}): ${opp.topic}`,
          message: `เลื่อนวันสินค้าพร้อมเป็น ${formatLogDate(
            confirmedStr
          )} — กรุณาแจ้งลูกค้าและยืนยันวันโหลดใหม่ เหตุผล: ${reason}`,
          recipientUserIds: [opp.ownerId],
        });
        if (warehouseDeptId || warehouseDeptName) {
          notificationJobs.push({
            type: "PROGRESS_HANDOFF",
            title: `โรงงานปรับวันพร้อมเข้าคลัง (รอบที่ ${roundNo}): ${opp.topic}`,
            message: `วันพร้อมเข้าคลังใหม่ที่ยืนยัน: ${formatLogDate(
              confirmedStr
            )} เหตุผล: ${reason}`,
            ...(warehouseDeptId
              ? { targetDepartmentIds: [warehouseDeptId] }
              : { targetDepartmentNames: [warehouseDeptName] }),
          });
        }

        logEntries.push({
          actionType: "FACTORY_DELAY_OPENED_CONFIRMED",
          content: `Opened Factory Postponement (Round #${roundNo}) — New Confirmed Ready Date: ${
            prevReadyDate ? `${formatLogDate(prevReadyDate)} → ` : ""
          }${formatLogDate(confirmedStr)}. Reason: ${reason}`,
        });
      }
      break;
    }

    case "UPDATE_FACTORY_DELAY_ROUND": {
      if (!input.roundId) throw new Error("Factory delay round not found");
      const rounds = [...(currentData.postponeRounds || [])];
      const idx = rounds.findIndex((r) => r.id === input.roundId);
      if (idx === -1) throw new Error("Factory delay round not found");
      if (getRoundBranch(rounds[idx]) !== "FACTORY") {
        throw new Error("Target round is not a Factory Postponement round");
      }
      if (rounds[idx].factoryDelayStage !== "PENDING_MATERIALS") {
        throw new Error("Only pending Factory Postponement rounds can be edited");
      }

      const nextEst =
        input.estimatedReadyDate?.trim() || rounds[idx].estimatedReadyDate;
      if (!nextEst) throw new Error("Estimate Ready Date is required");
      parseBangkokDateOnly(nextEst);

      const nextItems =
        input.pendingItems !== undefined
          ? sanitizePendingItems(input.pendingItems)
          : rounds[idx].pendingItems || [];
      const nextReason =
        input.reason !== undefined
          ? input.reason.trim() || rounds[idx].reason
          : rounds[idx].reason;

      const dateChanged = nextEst !== rounds[idx].estimatedReadyDate;

      rounds[idx] = {
        ...rounds[idx],
        estimatedReadyDate: nextEst,
        reason: nextReason,
        pendingItems: nextItems,
      };
      currentData.postponeRounds = rounds;
      nextStatus = "ACTIVE";

      if (dateChanged) {
        notificationJobs.push({
          type: "PROGRESS_HANDOFF",
          title: `Factory Estimate Updated (Round ${rounds[idx].roundNumber}): ${opp.topic}`,
          message: `Updated Estimate Ready Date to ${formatLogDate(
            nextEst
          )}. Reason: ${nextReason}`,
          recipientUserIds: [opp.ownerId],
        });
      }

      const receivedCount = nextItems.filter((i) => i.received).length;
      logEntries.push({
        actionType: "FACTORY_DELAY_UPDATED",
        content: `Updated Factory Postponement (Round #${
          rounds[idx].roundNumber
        }) — Estimate Ready Date: ${formatLogDate(nextEst)}${
          nextItems.length > 0
            ? ` (${receivedCount}/${nextItems.length} waiting item(s) received)`
            : ""
        }.`,
      });
      break;
    }

    case "CONFIRM_FACTORY_DELAY_DATE": {
      if (!input.roundId) throw new Error("Factory delay round not found");
      if (!input.confirmedReadyDate?.trim()) {
        throw new Error("Please select the new Confirmed Ready Date");
      }
      const parsedNewReady = parseBangkokDateOnly(input.confirmedReadyDate);
      const confirmedStr = input.confirmedReadyDate.trim();

      const rounds = [...(currentData.postponeRounds || [])];
      const idx = rounds.findIndex((r) => r.id === input.roundId);
      if (idx === -1) throw new Error("Factory delay round not found");
      if (getRoundBranch(rounds[idx]) !== "FACTORY") {
        throw new Error("Target round is not a Factory Postponement round");
      }

      rounds[idx] = {
        ...rounds[idx],
        confirmedReadyDate: confirmedStr,
        pendingItems:
          input.pendingItems !== undefined
            ? sanitizePendingItems(input.pendingItems)
            : rounds[idx].pendingItems,
        factoryNote: input.factoryNote?.trim() || rounds[idx].factoryNote || null,
        factoryConfirmedById: actor.id,
        factoryConfirmedByName: actor.name || "Factory",
        factoryConfirmedAt: now.toISOString(),
        factoryDelayStage: "AWAITING_EXPORT",
        isResolved: false,
      };
      currentData.postponeRounds = rounds;
      nextStatus = "ACTIVE";
      nextCompletedById = null;
      nextCompletedAt = null;

      oppPatch.factoryConfirmedReadyDate = parsedNewReady;
      oppPatch.factoryReadyDateAcknowledgedAt = null;

      notificationJobs.push({
        type: "PROGRESS_DATE_CONFIRMED",
        title: `โรงงานยืนยันวันพร้อมเข้าคลังใหม่ (รอบที่ ${rounds[idx].roundNumber}): ${opp.topic}`,
        message: `สินค้าพร้อมเข้าคลังวันที่ ${formatLogDate(
          confirmedStr
        )} — กรุณาเปิดแท็บ Sale Deal เพื่อรับทราบและยืนยันวันโหลดใหม่กับลูกค้า`,
        recipientUserIds: [opp.ownerId],
      });
      if (warehouseDeptId || warehouseDeptName) {
        notificationJobs.push({
          type: "PROGRESS_HANDOFF",
          title: `โรงงานยืนยันวันพร้อมเข้าคลังใหม่ (รอบที่ ${rounds[idx].roundNumber}): ${opp.topic}`,
          message: `วันพร้อมเข้าคลังใหม่ที่ยืนยัน: ${formatLogDate(confirmedStr)}`,
          ...(warehouseDeptId
            ? { targetDepartmentIds: [warehouseDeptId] }
            : { targetDepartmentNames: [warehouseDeptName] }),
        });
      }

      logEntries.push({
        actionType: "FACTORY_DELAY_CONFIRMED",
        content: `Confirmed New Ready Date: ${formatLogDate(
          confirmedStr
        )} (Factory Postponement Round #${rounds[idx].roundNumber}).${
          rounds[idx].factoryNote ? ` Note: ${rounds[idx].factoryNote}` : ""
        }`,
      });
      break;
    }

    case "EXPORT_CONFIRM_FACTORY_DELAY": {
      if (!input.roundId) throw new Error("Factory delay round not found");
      const newLoadingStr = input.exportNewLoadingDate?.trim() || null;
      if (newLoadingStr) {
        parseBangkokDateOnly(newLoadingStr);
      }

      const rounds = [...(currentData.postponeRounds || [])];
      const idx = rounds.findIndex((r) => r.id === input.roundId);
      if (idx === -1) throw new Error("Factory delay round not found");
      if (getRoundBranch(rounds[idx]) !== "FACTORY") {
        throw new Error("Target round is not a Factory Postponement round");
      }
      if (rounds[idx].factoryDelayStage !== "AWAITING_EXPORT") {
        throw new Error(
          "รอโรงงาน/คลังยืนยัน Confirmed Ready Date ก่อนจึงจะกดรับทราบได้"
        );
      }

      rounds[idx] = {
        ...rounds[idx],
        exportNewLoadingDate: newLoadingStr,
        exportNote: input.exportNote?.trim() || null,
        exportConfirmedById: actor.id,
        exportConfirmedByName: actor.name || "Export",
        exportConfirmedAt: now.toISOString(),
        factoryDelayStage: "RESOLVED",
        isResolved: true,
      };
      currentData.postponeRounds = rounds;
      const allResolved = rounds.every((r) => r.isResolved);
      nextStatus = allResolved ? "COMPLETED" : "ACTIVE";
      nextCompletedById = allResolved ? actor.id : null;
      nextCompletedAt = allResolved ? now : null;
      if (newLoadingStr) {
        oppPatch.goodsLoadingDate = parseBangkokDateOnly(newLoadingStr);
      }

      const opsDeptIds = [factoryDeptId, warehouseDeptId].filter(
        (id): id is string => Boolean(id)
      );
      notificationJobs.push({
        type: "PROGRESS_HANDOFF",
        title: `Sale รับทราบและแจ้งลูกค้าแล้ว (แก้ไขครั้งที่ ${rounds[idx].roundNumber}): ${opp.topic}`,
        message: newLoadingStr
          ? `ฝ่ายขายรับทราบและแจ้งลูกค้าแล้ว — วันโหลดสินค้าใหม่: ${formatLogDate(
              newLoadingStr
            )}`
          : `ฝ่ายขายรับทราบวันใหม่และแจ้งลูกค้าเรียบร้อยแล้ว`,
        ...(opsDeptIds.length > 0
          ? { targetDepartmentIds: opsDeptIds }
          : { targetDepartmentNames: [factoryDeptName, warehouseDeptName] }),
      });

      logEntries.push({
        actionType: "FACTORY_DELAY_EXPORT_CONFIRMED",
        content: `Sale รับทราบและแจ้งลูกค้าแล้ว (แก้ไขครั้งที่ ${
          rounds[idx].roundNumber
        })${
          newLoadingStr
            ? ` — วันโหลดสินค้าใหม่: ${formatLogDate(newLoadingStr)}`
            : ""
        }.${rounds[idx].exportNote ? ` หมายเหตุ: ${rounds[idx].exportNote}` : ""}`,
      });
      break;
    }
  }

  // Simulate post-update step list to compute sequential unlocks & re-locks
  const relockSet = new Set(relockStepIds);
  const simulatedSteps: EngineStepLike[] = allEngineSteps.map((s) => {
    if (s.id === targetRecord.id) {
      return { ...s, status: nextStatus, data: currentData };
    }
    if (relockSet.has(s.id)) {
      return { ...s, status: "LOCKED" };
    }
    return s;
  });

  const unlockTransitions = computeStepUnlockTransitions(
    simulatedSteps,
    now,
    holidaySet
  );

  const finalSimulatedSteps = simulatedSteps.map((s) => {
    const tr = unlockTransitions.find((u) => u.stepId === s.id);
    if (!tr) return s;
    return {
      ...s,
      status: tr.status,
      slaStartedAt: tr.slaStartedAt,
      slaDueAt: tr.slaDueAt,
    };
  });

  const summary = summarizeFlowProgress(finalSimulatedSteps);

  // Add handoff notifications for every newly unlocked mandatory step (skip optional post-confirmation zone)
  for (const tr of unlockTransitions) {
    const unlockedStep = finalSimulatedSteps.find((s) => s.id === tr.stepId);
    if (unlockedStep?.ownerDepartmentId && !unlockedStep.isOptional) {
      const codeNameSuffix =
        targetRecord.code === "WAREHOUSE_PLAN" && currentData.codeName
          ? ` · Code Name: ${currentData.codeName}`
          : "";
      notificationJobs.push({
        type: "PROGRESS_HANDOFF",
        title: `ถึงคิวงานของคุณ: ${opp.topic}`,
        message: `ขั้นตอนที่ ${unlockedStep.order}: ${unlockedStep.title}${
          unlockedStep.slaWorkingDays
            ? ` (กำหนด ${unlockedStep.slaWorkingDays} วันทำการ)`
            : ""
        }${codeNameSuffix}`,
        targetDepartmentIds: [unlockedStep.ownerDepartmentId],
      });
    }
  }

  const { updatedFlow, updatedOpp } = await prisma.$transaction(async (tx) => {
    await tx.dealProgressStep.update({
      where: { id: targetRecord.id },
      data: {
        status: nextStatus,
        dataJson: currentData as unknown as Prisma.InputJsonValue,
        completedById: nextCompletedById,
        completedAt: nextCompletedAt,
        updatedById: actor.id,
      },
    });

    for (const stepIdToLock of relockStepIds) {
      await tx.dealProgressStep.update({
        where: { id: stepIdToLock },
        data: { status: ProgressStepStatus.LOCKED },
      });
    }

    for (const tr of unlockTransitions) {
      await tx.dealProgressStep.update({
        where: { id: tr.stepId },
        data: {
          status: ProgressStepStatus.ACTIVE,
          slaStartedAt: tr.slaStartedAt,
          slaDueAt: tr.slaDueAt,
        },
      });
    }

    if (logEntries.length > 0) {
      await tx.dealProgressLog.createMany({
        data: logEntries.map((entry) => ({
          flowId: targetRecord.flowId,
          userId: actor.id,
          actorDeptGroup,
          actionType: entry.actionType,
          content: entry.content,
        })),
      });
    }

    const oppRes = await tx.opportunity.update({
      where: { id: opp.id },
      data: {
        ...oppPatch,
        progressBoardBucket: summary.progressBoardBucket,
        progressCurrentStepTitle: summary.progressCurrentStepTitle,
        progressCompletedSteps: summary.progressCompletedSteps,
        progressTotalSteps: summary.progressTotalSteps,
        progressSlaDueAt: summary.progressSlaDueAt,
      },
      select: {
        reserveId: true,
        invoiceId: true,
        goodsReadyDate: true,
        goodsLoadingDate: true,
        factoryConfirmedReadyDate: true,
        factoryReadyDateAcknowledgedAt: true,
      },
    });

    const flowRes = await tx.dealProgressFlow.findUniqueOrThrow({
      where: { id: targetRecord.flowId },
      include: DEAL_PROGRESS_FLOW_INCLUDE,
    });

    return { updatedFlow: flowRes, updatedOpp: oppRes };
  });

  const dto = serializeDealProgressFlow(updatedFlow, updatedOpp);

  // Critical persistence for Sale 15-min SLA top-right popup alert (awaited before returning)
  try {
    if (
      oppPatch.factoryConfirmedReadyDate instanceof Date &&
      updatedOpp.factoryConfirmedReadyDate
    ) {
      await createAndDispatchSaleReadyAckAlert({
        opportunityId: opp.id,
        flowId: targetRecord.flowId,
        stepId: targetRecord.id,
        triggerAction: input.action,
        confirmedReadyDate: updatedOpp.factoryConfirmedReadyDate,
        actorId: actor.id,
        confirmedAt: now,
      });
    } else if (oppPatch.factoryConfirmedReadyDate === null) {
      // Factory reverted confirmed ready date back to Estimate -> supersede stale popup immediately
      await supersedeOpportunitySaleReadyAlerts(opp.id);
    } else if (
      input.action === "COMPLETE" &&
      targetRecord.code === "SALE_CONFIRM_LOADING"
    ) {
      // Sale completed Stage 4 inside DealProgressTab -> mark pending top-right alert as acknowledged
      await markOpportunitySaleReadyAlertsAcknowledged(opp.id);
    }
  } catch (err) {
    console.error("[SALE-READY-ACK-HOOK-ERROR]", err);
  }

  runBackgroundJob(async () => {
    await notifyPrivatePipelineUpdate(opp.id, {
      action: "PROGRESS_UPDATED",
      dealId: opp.id,
      summary: {
        ...summary,
        progressSlaDueAt: summary.progressSlaDueAt?.toISOString() ?? null,
      },
      progressFlow: buildBoardFlowSnapshot(dto),
      reserveId: updatedOpp.reserveId,
      invoiceId: updatedOpp.invoiceId,
      goodsLoadingDate: updatedOpp.goodsLoadingDate?.toISOString() ?? null,
      factoryConfirmedReadyDate:
        updatedOpp.factoryConfirmedReadyDate?.toISOString() ?? null,
      factoryReadyDateAcknowledgedAt:
        updatedOpp.factoryReadyDateAcknowledgedAt?.toISOString() ?? null,
    });

    const sentLineUserIds = new Set<string>();
    for (const job of notificationJobs) {
      await notifyDealMembersForProgress({
        opportunityId: opp.id,
        topic: opp.topic,
        senderId: actor.id,
        sentLineUserIds,
        ...job,
      });
    }
  });

  return { flow: dto, summary };
}
