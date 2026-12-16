"use client";

import React, { useState, useMemo } from "react";
import useSWR, { useSWRConfig } from "swr";
import {
  GitBranch,
  Play,
  Check,
  Loader2,
  RotateCcw,
  ArrowRight,
  AlertTriangle,
  History,
  ChevronDown,
  ChevronUp,
  ChevronRight,
  ChevronsUpDown,
  ChevronsDownUp,
  ArrowDownRight,
  XCircle,
  Hash,
  FileText,
  Tag,
  CalendarDays,
  CalendarCheck2,
  CalendarClock,
  Clock,
  ListChecks,
  User,
  StickyNote,
  Truck,
  PackageCheck,
  Package,
  Ship,
  Warehouse,
  Factory,
} from "lucide-react";
import type { OpportunityWithRelations } from "@/components/pipeline/KanbanCard";
import {
  closeDealProgressFlow,
  saveDealProgressStep,
  type DealProgressResponse,
  type SaveProgressStepInput,
} from "@/lib/actions/progress-flow";
import { fetchDealProgressFlowGet } from "@/lib/pipeline-drawer-fetchers";
import { dealProgressKey } from "@/lib/pipeline-activity-cache";
import {
  evaluateBusinessDaySla,
  formatDateToDateKey,
  isSameBangkokCalendarDay,
} from "@/lib/business-days";
import {
  canActorEditProgressStep,
  canActorEditStepOwner,
  canActorManageDealSaleFlow,
  actorMatchesDepartment,
  arePriorMandatoryStepsComplete,
  isDownstreamMandatoryCompleted,
  isSaleFlowStep,
  type DealOwnershipContext,
  type EngineStepLike,
  type FlowActor,
} from "@/lib/progress/flow-engine";
import {
  DEFAULT_EQUIPMENT_OPTIONS,
  DEFAULT_INGREDIENT_OPTIONS,
  THAI_STEP_TITLES_BY_CODE,
} from "@/lib/progress/default-template";
import {
  type PendingMaterialItem,
  type ProgressStepDTO,
} from "@/lib/progress/flow-types";
import { CalendarDatePicker } from "@/components/ui/CalendarDatePicker";
import {
  DateOrMonthPicker,
  formatDateOrMonth,
} from "@/components/ui/MonthPicker";
import {
  FLAT_INPUT_CLASS,
  FLAT_TEXTAREA_CLASS,
} from "@/components/ui/FormControls";
import {
  WaitingListEditor,
  WaitingListReadOnly,
} from "@/components/pipeline/WaitingListEditor";
import {
  DealProgressLinearPostpone,
  type LeftRailLabels,
} from "@/components/pipeline/DealProgressLinearPostpone";
import {
  DepartmentIconBadge,
  resolveProgressDeptKind,
} from "@/components/pipeline/ProgressDepartmentIcon";

export interface DealProgressTabProps {
  deal: OpportunityWithRelations;
  onNavigateToSaleDeal?: () => void;
  onOpenStartFlowDrawer?: () => void;
  onFlowStatusChange?: (status: "ACTIVE" | "CLOSED") => void;
  toast: (options: {
    title: string;
    description: string;
    type: "success" | "error" | "warning" | "info";
  }) => void;
}

function formatTimeOnly(iso?: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Bangkok",
  }).format(d);
}

function formatShortDate(iso?: string | null): string {
  if (!iso) return "—";
  const trimmed = iso.trim();
  const d = /^\d{4}-\d{2}-\d{2}$/.test(trimmed)
    ? new Date(`${trimmed}T00:00:00+07:00`)
    : new Date(trimmed);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Bangkok",
  }).format(d);
}

function formatCompactDate(iso?: string | null): string {
  if (!iso) return "";
  const trimmed = iso.trim();
  const d = /^\d{4}-\d{2}-\d{2}$/.test(trimmed)
    ? new Date(`${trimmed}T00:00:00+07:00`)
    : new Date(trimmed);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    timeZone: "Asia/Bangkok",
  }).format(d);
}

function formatLeftRailDate(iso?: string | null): LeftRailLabels {
  if (!iso) return { primary: "", secondary: null };
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return { primary: "", secondary: null };
  if (isSameBangkokCalendarDay(d, new Date())) {
    return {
      primary: "Today",
      secondary: formatCompactDate(iso),
    };
  }
  return {
    primary: formatCompactDate(iso),
    secondary: formatTimeOnly(iso),
  };
}

function formatDateTime(iso?: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Bangkok",
  }).format(d);
}

export function DealProgressTab({
  deal,
  onNavigateToSaleDeal,
  onOpenStartFlowDrawer,
  onFlowStatusChange,
  toast,
}: DealProgressTabProps) {
  const { mutate: globalMutate } = useSWRConfig();
  const swrKey = dealProgressKey(deal.id, "progress", true);

  const { data, mutate, isLoading } = useSWR(
    swrKey,
    ([, id]) => fetchDealProgressFlowGet(id, { includeLogs: false }),
    { revalidateOnFocus: false, dedupingInterval: 5000 }
  );

  const [busyStepId, setBusyStepId] = useState<string | null>(null);

  // Global Expand All / Collapse All toggle (default = false: focus on active stage only)
  const [expandAll, setExpandAll] = useState(false);
  // Manual per-step overrides for completed steps
  const [expandedStepOverrides, setExpandedStepOverrides] = useState<
    Record<string, boolean>
  >({});

  const handleToggleExpandAll = () => {
    setExpandAll((prev) => !prev);
    setExpandedStepOverrides({});
  };

  // Close Production Flow state
  const [showCloseFlowForm, setShowCloseFlowForm] = useState(false);
  const [closeFlowReason, setCloseFlowReason] = useState("");
  const [isClosingFlow, setIsClosingFlow] = useState(false);
  const [showClosedSnapshot, setShowClosedSnapshot] = useState(false);
  const [showClosedHistory, setShowClosedHistory] = useState(false);

  // Per-step local draft states
  const [noteByStep, setNoteByStep] = useState<Record<string, string>>({});
  const [reserveByStep, setReserveByStep] = useState<Record<string, string>>(
    {}
  );
  const [invoiceByStep, setInvoiceByStep] = useState<Record<string, string>>(
    {}
  );
  const [codeNameByStep, setCodeNameByStep] = useState<Record<string, string>>(
    {}
  );
  const [desiredLoadByStep, setDesiredLoadByStep] = useState<
    Record<string, string>
  >({});

  // Group 3 (Factory Estimate Ready Date vs Confirmed Ready Date) local states
  const [factoryModeByStep, setFactoryModeByStep] = useState<
    Record<string, "ESTIMATE" | "CONFIRMED">
  >({});
  const [estimateDateByStep, setEstimateDateByStep] = useState<
    Record<string, string>
  >({});
  const [pendingReasonByStep, setPendingReasonByStep] = useState<
    Record<string, string>
  >({});
  const [pendingRowsByStep, setPendingRowsByStep] = useState<
    Record<string, PendingMaterialItem[]>
  >({});
  const [confirmDateByStep, setConfirmDateByStep] = useState<
    Record<string, string>
  >({});
  const [stage4LoadDateByStep, setStage4LoadDateByStep] = useState<
    Record<string, string>
  >({});
  const [editingStage4LoadStepId, setEditingStage4LoadStepId] = useState<
    string | null
  >(null);

  // Group 3 Pre-Step-4 Inline Revision states
  const [revisingStepId, setRevisingStepId] = useState<string | null>(null);
  const [reviseMode, setReviseMode] = useState<"ESTIMATE" | "CONFIRMED">(
    "ESTIMATE"
  );
  const [reviseDate, setReviseDate] = useState("");
  const [reviseReason, setReviseReason] = useState("");
  const [reviseItems, setReviseItems] = useState<PendingMaterialItem[]>([]);
  const [showRevisionHistoryByStep, setShowRevisionHistoryByStep] = useState<
    Record<string, boolean>
  >({});

  // Signal to jump to Post-Step-4 Linear Stage
  const [linearPostponeSignal, setLinearPostponeSignal] = useState<{
    claimant: "SALE" | "OPS";
    nonce: number;
  } | null>(null);

  const holidaySet = useMemo(
    () => new Set(data?.companyHolidays || []),
    [data?.companyHolidays]
  );

  const flowActor: FlowActor = useMemo(
    () => ({
      id: data?.actorId || "current",
      role: data?.actorRole || (data?.isAdmin ? "ADMIN" : "GENERAL"),
      departmentIds: data?.actorDepartmentIds || [],
      departments: data?.actorDepartments || [],
    }),
    [
      data?.actorId,
      data?.actorRole,
      data?.isAdmin,
      data?.actorDepartmentIds,
      data?.actorDepartments,
    ]
  );

  const dealOwnerContext: DealOwnershipContext = useMemo(
    () => ({
      ownerId: data?.dealOwnerId ?? deal.ownerId ?? deal.owner?.id ?? null,
      ownerDepartmentIds: data?.dealOwnerDepartmentIds || [],
      ownerDepartmentNames: data?.dealOwnerDepartmentNames || [],
    }),
    [
      data?.dealOwnerId,
      data?.dealOwnerDepartmentIds,
      data?.dealOwnerDepartmentNames,
      deal.ownerId,
      deal.owner?.id,
    ]
  );

  const canManageSaleFlow = useMemo(
    () =>
      data?.canManageSaleFlow ??
      canActorManageDealSaleFlow(flowActor, dealOwnerContext),
    [data?.canManageSaleFlow, flowActor, dealOwnerContext]
  );

  const flowSteps = data?.flow?.steps;
  const engineSteps: EngineStepLike[] = useMemo(() => {
    if (!flowSteps) return [];
    return flowSteps.map((s) => ({
      id: s.id,
      order: s.order,
      code: s.code,
      title: THAI_STEP_TITLES_BY_CODE[s.code] || s.title,
      ownerDepartmentId: s.ownerDepartmentId,
      ownerDepartmentName: s.ownerDepartmentName,
      boardBucket: s.boardBucket,
      isOptional: s.isOptional,
      allowRepeat: s.allowRepeat,
      slaWorkingDays: s.slaWorkingDays,
      slaStartedAt: s.slaStartedAt ? new Date(s.slaStartedAt) : null,
      slaDueAt: s.slaDueAt ? new Date(s.slaDueAt) : null,
      status: s.status,
      config: s.config,
      data: s.data,
    }));
  }, [flowSteps]);

  const syncBoardCache = (
    summary: {
      progressBoardBucket: string;
      progressCurrentStepTitle: string | null;
      progressCompletedSteps: number;
      progressTotalSteps: number;
      progressSlaDueAt: Date | string | null;
    },
    flowSteps?: ProgressStepDTO[],
    flowId?: string,
    extraDealPatch?: Partial<OpportunityWithRelations>
  ) => {
    void globalMutate(
      (key) => Array.isArray(key) && key[0] === "pipeline-deals",
      (deals: OpportunityWithRelations[] | undefined) => {
        if (!deals) return deals;
        return deals.map((d) =>
          d.id === deal.id
            ? {
                ...d,
                progressBoardBucket: summary.progressBoardBucket,
                progressCurrentStepTitle: summary.progressCurrentStepTitle,
                progressCompletedSteps: summary.progressCompletedSteps,
                progressTotalSteps: summary.progressTotalSteps,
                progressSlaDueAt: summary.progressSlaDueAt
                  ? new Date(summary.progressSlaDueAt)
                  : null,
                ...(flowSteps && flowId
                  ? {
                      progressFlow: {
                        id: flowId,
                        status: "ACTIVE",
                        steps: flowSteps.map((s) => ({
                          order: s.order,
                          code: s.code,
                          title: THAI_STEP_TITLES_BY_CODE[s.code] || s.title,
                          status: s.status as
                            | "LOCKED"
                            | "ACTIVE"
                            | "PENDING"
                            | "COMPLETED"
                            | "SKIPPED",
                          isOptional: s.isOptional,
                          slaDueAt: s.slaDueAt ? new Date(s.slaDueAt) : null,
                          completedAt: s.completedAt
                            ? new Date(s.completedAt)
                            : null,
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
                    }
                  : {}),
                ...(extraDealPatch || {}),
              }
            : d
        );
      },
      { revalidate: false }
    );
  };

  const handleCloseFlow = async () => {
    const cleanReason = closeFlowReason.trim();
    if (!cleanReason) return;
    setIsClosingFlow(true);
    try {
      const res = await closeDealProgressFlow(deal.id, cleanReason);
      void mutate((prev) => (prev ? { ...prev, flow: res.flow } : prev), { revalidate: false });
      void globalMutate(["deal-progress-flow-logs", deal.id], (prev: DealProgressResponse | undefined) => (prev ? { ...prev, flow: res.flow } : prev), { revalidate: false });
      onFlowStatusChange?.("CLOSED");
      void globalMutate(
        (key) => Array.isArray(key) && key[0] === "pipeline-deals",
        (deals: OpportunityWithRelations[] | undefined) =>
          deals?.map((d) =>
            d.id === deal.id
              ? {
                  ...d,
                  progressBoardBucket: null,
                  progressCurrentStepTitle: null,
                  progressCompletedSteps: 0,
                  progressTotalSteps: 0,
                  progressSlaDueAt: null,
                  progressFlow: d.progressFlow
                    ? { ...d.progressFlow, status: "CLOSED" }
                    : undefined,
                }
              : d
          ),
        { revalidate: false }
      );
      setShowCloseFlowForm(false);
      setCloseFlowReason("");
      toast({
        title: "Production Flow Closed",
        description:
          "Production Flow closed and archived. Card has been removed from the Production Board.",
        type: "info",
      });
    } catch (err) {
      toast({
        title: "Failed to close flow",
        description: err instanceof Error ? err.message : "Please try again.",
        type: "error",
      });
    } finally {
      setIsClosingFlow(false);
    }
  };

  const runStepMutation = async (
    payload: SaveProgressStepInput,
    successMsg: string
  ) => {
    setBusyStepId(payload.stepId);
    try {
      const res = await saveDealProgressStep(payload);
      void mutate((prev) => (prev ? { ...prev, flow: res.flow, opportunityReserveId: res.flow.opportunityReserveId, opportunityInvoiceId: res.flow.opportunityInvoiceId } : prev), { revalidate: false });
      void globalMutate(["deal-progress-flow-logs", deal.id], (prev: DealProgressResponse | undefined) => (prev ? { ...prev, flow: res.flow } : prev), { revalidate: false });
      // Clear local step draft overrides so subsequent Sale Deal edits reflect immediately
      setReserveByStep((prev) => {
        if (!(payload.stepId in prev)) return prev;
        const next = { ...prev };
        delete next[payload.stepId];
        return next;
      });
      setInvoiceByStep((prev) => {
        if (!(payload.stepId in prev)) return prev;
        const next = { ...prev };
        delete next[payload.stepId];
        return next;
      });
      setCodeNameByStep((prev) => {
        if (!(payload.stepId in prev)) return prev;
        const next = { ...prev };
        delete next[payload.stepId];
        return next;
      });
      setDesiredLoadByStep((prev) => {
        if (!(payload.stepId in prev)) return prev;
        const next = { ...prev };
        delete next[payload.stepId];
        return next;
      });
      setNoteByStep((prev) => {
        if (!(payload.stepId in prev)) return prev;
        const next = { ...prev };
        delete next[payload.stepId];
        return next;
      });
      syncBoardCache(res.summary, res.flow.steps, res.flow.id, {
        reserveId: res.flow.opportunityReserveId,
        invoiceId: res.flow.opportunityInvoiceId,
        goodsLoadingDate: res.flow.goodsLoadingDate
          ? new Date(res.flow.goodsLoadingDate)
          : null,
        factoryConfirmedReadyDate: res.flow.factoryConfirmedReadyDate
          ? new Date(res.flow.factoryConfirmedReadyDate)
          : null,
        factoryReadyDateAcknowledgedAt: res.flow.factoryReadyDateAcknowledgedAt
          ? new Date(res.flow.factoryReadyDateAcknowledgedAt)
          : null,
      });
      toast({ title: "Saved", description: successMsg, type: "success" });
      return true;
    } catch (err) {
      toast({
        title: "Update failed",
        description: err instanceof Error ? err.message : "กรุณาลองใหม่อีกครั้ง",
        type: "error",
      });
      return false;
    } finally {
      setBusyStepId(null);
    }
  };

  if (isLoading) {
    return (
      <div className="flex-1 flex items-center justify-center gap-2 text-xs text-slate-400">
        <Loader2 className="w-4 h-4 animate-spin text-white" />
        <span>Loading...</span>
      </div>
    );
  }

  // Empty state: Flow not started yet
  if (!data?.flow) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center px-4 py-10 text-center space-y-4">
        <div className="w-10 h-10 rounded-xl bg-[#3A3B3C] border border-[#4E4F50] flex items-center justify-center text-white">
          <GitBranch className="w-5 h-5" />
        </div>
        <div className="space-y-1">
          <h3 className="text-sm font-semibold text-white">
            Production Flow Not Started
          </h3>
          <p className="text-xs text-slate-400 max-w-xs mx-auto leading-relaxed">
            {data?.canStartFlow
              ? "Assign at least 1 Factory and 1 Warehouse member to start the workflow."
              : "Waiting for the deal owner or department manager to start Production Flow."}
          </p>
        </div>

        {data?.canStartFlow && onOpenStartFlowDrawer && (
          <button
            type="button"
            onClick={onOpenStartFlowDrawer}
            className="h-9 px-5 rounded-full bg-white text-[#1C1C1D] text-xs font-semibold hover:bg-slate-200 inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <Play className="w-3.5 h-3.5 fill-current" />
            Start Production Flow
          </button>
        )}
      </div>
    );
  }

  const flow = data.flow;
  const isFlowClosed = flow.status === "CLOSED";
  const isFlowEnded = flow.status === "WON" || flow.status === "LOST";

  // Closed Flow State (manual early close)
  if (isFlowClosed) {
    const mandatoryClosed = flow.steps.filter((s) => !s.isOptional);
    const doneClosed = mandatoryClosed.filter(
      (s) => s.status === "COMPLETED"
    ).length;

    return (
      <div className="flex-1 min-h-0 overflow-y-auto px-3 py-3 space-y-4 hide-scrollbar">
        <div className="rounded-xl border border-red-900/50 bg-red-950/20 p-4 space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <XCircle className="w-4 h-4 text-red-400 shrink-0" />
              <h3 className="text-sm font-semibold text-red-300 truncate">
                Production Flow Closed
              </h3>
            </div>
            <span className="text-[11px] text-slate-400 tabular-nums shrink-0">
              {doneClosed}/{mandatoryClosed.length}
            </span>
          </div>

          <div className="space-y-1 text-xs">
            <div className="text-slate-200 whitespace-pre-wrap">
              {flow.closeReason || "—"}
            </div>
            <div className="text-[11px] text-slate-400 flex items-center gap-1.5">
              <User className="w-3 h-3 shrink-0" />
              <span>
                {flow.closedByName || "Export"}
                {flow.closedAt ? ` · ${formatDateTime(flow.closedAt)}` : ""}
              </span>
            </div>
          </div>

          {data.canStartFlow && onOpenStartFlowDrawer && (
            <button
              type="button"
              onClick={onOpenStartFlowDrawer}
              className="h-8 px-4 rounded-full bg-white text-[#1C1C1D] text-xs font-semibold hover:bg-slate-200 inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <Play className="w-3 h-3 fill-current" />
              Start New Cycle
            </button>
          )}
        </div>

        <div className="border-t border-[#3A3B3C] pt-3 space-y-2">
          <button
            type="button"
            onClick={() => setShowClosedSnapshot((prev) => !prev)}
            className="flex items-center gap-1.5 text-xs font-medium text-slate-300 hover:text-white cursor-pointer"
          >
            <History className="w-3.5 h-3.5 text-slate-400" />
            <span>Step History ({flow.steps.length})</span>
            {showClosedSnapshot ? (
              <ChevronUp className="w-3.5 h-3.5 text-slate-500" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5 text-slate-500" />
            )}
          </button>

          {showClosedSnapshot && (
            <div className="divide-y divide-[#3A3B3C] border-y border-[#3A3B3C] text-xs">
              {flow.steps.map((s) => (
                <div
                  key={s.id}
                  className="py-2 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0 truncate">
                    <span className="text-slate-500 mr-1.5">{s.order}.</span>
                    <span className="text-slate-200 font-medium">
                      {THAI_STEP_TITLES_BY_CODE[s.code] || s.title}
                    </span>
                  </div>
                  <span
                    className={`text-[11px] shrink-0 ${
                      s.status === "COMPLETED"
                        ? "text-white"
                        : "text-slate-500"
                    }`}
                  >
                    {s.status === "COMPLETED" && s.completedAt
                      ? formatCompactDate(s.completedAt)
                      : s.status}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        {flow.closedHistory.length > 0 && (
          <div className="border-t border-[#3A3B3C] pt-3 space-y-2">
            <button
              type="button"
              onClick={() => setShowClosedHistory((prev) => !prev)}
              className="flex items-center gap-1.5 text-xs font-medium text-slate-400 hover:text-slate-200 cursor-pointer"
            >
              <History className="w-3.5 h-3.5" />
              <span>Previous Cycles ({flow.closedHistory.length})</span>
              {showClosedHistory ? (
                <ChevronUp className="w-3.5 h-3.5" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" />
              )}
            </button>
            {showClosedHistory && (
              <div className="space-y-2 pl-3 border-l border-[#3A3B3C] text-xs">
                {[...flow.closedHistory].reverse().map((cycle) => (
                  <div key={cycle.cycleNumber} className="space-y-0.5">
                    <div className="text-slate-200 font-medium">
                      Cycle #{cycle.cycleNumber} · {cycle.completedSteps}/
                      {cycle.totalSteps}
                    </div>
                    <div className="text-slate-400 whitespace-pre-wrap">
                      {cycle.closeReason}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {cycle.closedByName || "Export"} ·{" "}
                      {formatDateTime(cycle.closedAt)}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  const linearSteps = flow.steps.filter(
    (s) => s.config.kind !== "POSTPONE_MULTI_ROUND"
  );
  const postponeStep = flow.steps.find(
    (s) => s.config.kind === "POSTPONE_MULTI_ROUND"
  );
  const reserveStep = flow.steps.find(
    (s) => s.config.kind === "RESERVE_BOOKING"
  );
  const warehouseStep = flow.steps.find((s) => s.code === "WAREHOUSE_PLAN");
  const factoryStep = flow.steps.find(
    (s) => s.config.kind === "FACTORY_CONFIRM_SLA"
  );
  const saleConfirmStep = flow.steps.find(
    (s) => s.code === "SALE_CONFIRM_LOADING"
  );

  // Strict own-department matcher (ignores ADMIN wildcard so only stages owned by YOUR department turn green)
  const deptOnlyActor: FlowActor = {
    ...flowActor,
    role: "GENERAL",
  };
  const ownsExportDept = actorMatchesDepartment(
    deptOnlyActor,
    reserveStep?.ownerDepartmentId ?? postponeStep?.ownerDepartmentId,
    reserveStep?.ownerDepartmentName || "Export"
  );
  const ownsWarehouseDept = actorMatchesDepartment(
    deptOnlyActor,
    warehouseStep?.ownerDepartmentId ?? postponeStep?.config.warehouseDepartmentId,
    warehouseStep?.ownerDepartmentName || "Warehouse"
  );
  const ownsFactoryDept = actorMatchesDepartment(
    deptOnlyActor,
    factoryStep?.ownerDepartmentId ?? postponeStep?.config.factoryDepartmentId,
    factoryStep?.ownerDepartmentName || "Factory"
  );

  const mandatorySteps = flow.steps.filter((s) => !s.isOptional);
  const completedMandatory = mandatorySteps.filter(
    (s) => s.status === "COMPLETED"
  ).length;
  const progressPct =
    mandatorySteps.length > 0
      ? Math.round((completedMandatory / mandatorySteps.length) * 100)
      : 0;
  const hasUnackedFactoryDate = Boolean(
    flow.factoryConfirmedReadyDate && !flow.factoryReadyDateAcknowledgedAt
  );

  const factoryRevisions = factoryStep?.data.revisions || [];
  const latestFactoryRevision =
    factoryRevisions.length > 0
      ? factoryRevisions[factoryRevisions.length - 1]
      : null;

  // Visible Zone 1 steps: default hides future locked stages; Expand All reveals all 4
  const visibleLinearEntries = linearSteps
    .map((step, index) => {
      const isUnlocked = arePriorMandatoryStepsComplete(
        engineSteps,
        step.order
      );
      const isLocked = step.status === "LOCKED" || !isUnlocked;
      return { step, index, isLocked };
    })
    .filter(({ isLocked }) => !isLocked || expandAll);

  // Sticky Bottom Summary Computation (3 distinct milestones)
  const postponeRounds = postponeStep?.data.postponeRounds || [];
  const stage1DesiredLoad = reserveStep?.data.desiredLoadingMonth || null;

  // 1) ลูกค้าต้องการโหลด (Stage 1 initial customer desired loading date/month)
  const desiredLoadDisplay = stage1DesiredLoad
    ? {
        value: formatDateOrMonth(stage1DesiredLoad),
        isEmpty: false,
      }
    : { value: "ยังไม่ระบุ", isEmpty: true };

  // 2) โรงงานแจ้งสินค้าเข้า (ล่าสุด) (Latest factory/warehouse ready or stock-in date)
  const latestPostponeConfirmDate = [...postponeRounds]
    .reverse()
    .map((r) => r.warehouseStockInDate || r.confirmedReadyDate)
    .find(Boolean);
  const latestConfirmedDate =
    latestPostponeConfirmDate ||
    flow.factoryConfirmedReadyDate ||
    factoryStep?.data.confirmedReadyDate ||
    null;
  const latestEstimateDate =
    [...postponeRounds]
      .reverse()
      .map((r) => (!r.isResolved ? r.estimatedReadyDate : null))
      .find(Boolean) ||
    factoryStep?.data.estimatedReadyDate ||
    null;

  const factoryConfirmDisplay = latestConfirmedDate
    ? {
        value: formatShortDate(latestConfirmedDate),
        isEstimate: false,
        isEmpty: false,
      }
    : latestEstimateDate
    ? {
        value: `Est. ${formatShortDate(latestEstimateDate)}`,
        isEstimate: true,
        isEmpty: false,
      }
    : {
        value: "รอแจ้ง",
        isEstimate: false,
        isEmpty: true,
      };

  // 3) ลูกค้า confirm โหลด (ล่าสุด) (Latest customer-confirmed loading date or status)
  const latestRound =
    postponeRounds.length > 0
      ? postponeRounds[postponeRounds.length - 1]
      : null;
  const latestConfirmedLoadFromRounds = [...postponeRounds]
    .reverse()
    .map((r) =>
      r.exportNewLoadingDate ||
      (r.postponeType === "SCHEDULED" ? r.newLoadingDate : null)
    )
    .find(Boolean);
  const stage4ConfirmedLoad = saleConfirmStep?.data.confirmedLoadingDate || null;
  const fallbackGoodsLoadDate =
    saleConfirmStep?.status === "COMPLETED" && flow.goodsLoadingDate
      ? flow.goodsLoadingDate
      : null;

  const customerConfirmLoadDisplay: {
    value: string;
    tone: "normal" | "empty" | "danger" | "muted";
  } =
    latestRound?.branch === "CUSTOMER" && latestRound.postponeType === "CANCEL"
      ? { value: "ยกเลิก", tone: "danger" }
      : latestRound?.branch === "CUSTOMER" &&
        (latestRound.postponeType === "INDEFINITE" ||
          latestRound.postponeType === "INDEFINITE_OR_CANCEL")
      ? { value: "ไม่มีกำหนด", tone: "muted" }
      : latestConfirmedLoadFromRounds
      ? {
          value: formatShortDate(latestConfirmedLoadFromRounds),
          tone: "normal",
        }
      : stage4ConfirmedLoad
      ? { value: formatShortDate(stage4ConfirmedLoad), tone: "normal" }
      : fallbackGoodsLoadDate
      ? { value: formatShortDate(fallbackGoodsLoadDate), tone: "normal" }
      : { value: "รอยืนยัน", tone: "empty" };

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      {/* ===== SCROLLABLE MAIN CONTENT (Scrollbar hidden to eliminate expand/collapse horizontal shift) ===== */}
      <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-3 pt-2 pb-4 space-y-3 hide-scrollbar">
        {/* Compact Monochrome Header + Top-Right Expand All / Collapse All */}
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0 flex-wrap">
              <span className="text-xs font-semibold text-white tabular-nums">
                {completedMandatory}/{mandatorySteps.length}
              </span>
              {flow.factoryRevisionCount > 0 && (
                <span className="text-[11px] font-medium text-slate-400 tabular-nums">
                  · Rev {flow.factoryRevisionCount}x
                </span>
              )}
              {isFlowEnded && (
                <span
                  className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${
                    flow.status === "WON"
                      ? "bg-[#C7F33C]/15 text-[#C7F33C]"
                      : "bg-red-500/15 text-red-400"
                  }`}
                >
                  {flow.status}
                </span>
              )}
              <span className="text-[11px] text-slate-500 tabular-nums">
                · {formatCompactDate(flow.startedAt)}
              </span>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={handleToggleExpandAll}
                className="h-7 px-2.5 rounded-full border border-[#3A3B3C] bg-[#252728] hover:border-[#4E4F50] hover:bg-[#3A3B3C] text-[11px] font-medium text-slate-200 hover:text-white inline-flex items-center gap-1 transition-colors cursor-pointer"
                title={
                  expandAll
                    ? "ย่อเหลือเฉพาะขั้นตอนปัจจุบัน"
                    : "ขยายดูทุกขั้นตอนทั้งหมด"
                }
              >
                {expandAll ? (
                  <>
                    <ChevronsDownUp className="w-3.5 h-3.5 text-white" />
                    <span>Collapse all</span>
                  </>
                ) : (
                  <>
                    <ChevronsUpDown className="w-3.5 h-3.5 text-slate-400" />
                    <span>Expand all</span>
                  </>
                )}
              </button>

              {data.canStartFlow && !isFlowEnded && (
                <button
                  type="button"
                  onClick={() => setShowCloseFlowForm((prev) => !prev)}
                  className={`w-7 h-7 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
                    showCloseFlowForm
                      ? "bg-red-950/40 text-red-400 border border-red-900/60"
                      : "text-slate-500 hover:text-red-400 hover:bg-[#3A3B3C]"
                  }`}
                  title="ปิด Production Flow"
                  aria-label="Close Production Flow"
                >
                  <XCircle className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          <div className="w-full h-1 rounded-full bg-[#3A3B3C] overflow-hidden">
            <div
              className="h-full bg-white transition-all duration-300"
              style={{ width: `${progressPct}%` }}
            />
          </div>

          {/* Inline Close Flow Form */}
          {showCloseFlowForm && data.canStartFlow && !isFlowEnded && (
            <div className="rounded-xl border border-red-900/50 bg-red-950/15 p-3 space-y-2">
              <div className="text-xs font-semibold text-red-400">
                ปิด Production Flow
              </div>
              <textarea
                rows={2}
                value={closeFlowReason}
                onChange={(e) => setCloseFlowReason(e.target.value)}
                placeholder="ระบุเหตุผลที่ปิด Flow *"
                className={FLAT_TEXTAREA_CLASS}
              />
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={isClosingFlow || !closeFlowReason.trim()}
                  onClick={() => void handleCloseFlow()}
                  className="h-7 px-3.5 rounded-full text-xs font-semibold bg-red-900/40 text-red-300 border border-red-900/60 hover:bg-red-900/60 disabled:opacity-40 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {isClosingFlow && (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  )}
                  ยืนยันปิด
                </button>
                <button
                  type="button"
                  disabled={isClosingFlow}
                  onClick={() => {
                    setShowCloseFlowForm(false);
                    setCloseFlowReason("");
                  }}
                  className="h-7 px-2.5 text-xs text-slate-400 hover:text-white cursor-pointer"
                >
                  ยกเลิก
                </button>
              </div>
            </div>
          )}
        </div>

        {/* ===== ZONE 1: COMMON STAGES (ขั้นตอนปกติ 1–4) ===== */}
        <div className="rounded-xl border border-[#3A3B3C] bg-[#252728] overflow-hidden">
          <div className="px-3 py-2 border-b border-[#3A3B3C] flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              <ListChecks className="w-3.5 h-3.5 text-white shrink-0" />
              <span className="text-xs font-semibold text-white truncate">
                ขั้นตอนปกติ
              </span>
              <span className="text-[10px] text-slate-500">Standard</span>
            </div>

            {/* Icon Legend (Highlights viewer's own department in Lime Green #C7F33C) */}
            <div className="flex items-center gap-2.5 shrink-0 text-[10px]">
              <span
                className={`inline-flex items-center gap-1 ${
                  ownsExportDept ? "text-[#C7F33C] font-semibold" : "text-slate-400"
                }`}
                title="Export / ฝ่ายขาย"
              >
                <Ship
                  className={`w-3 h-3 ${
                    ownsExportDept ? "text-[#C7F33C]" : "text-slate-200"
                  }`}
                />
                <span>Export</span>
              </span>
              <span
                className={`inline-flex items-center gap-1 ${
                  ownsWarehouseDept
                    ? "text-[#C7F33C] font-semibold"
                    : "text-slate-400"
                }`}
                title="Warehouse / คลัง"
              >
                <Warehouse
                  className={`w-3 h-3 ${
                    ownsWarehouseDept ? "text-[#C7F33C]" : "text-slate-200"
                  }`}
                />
                <span>คลัง</span>
              </span>
              <span
                className={`inline-flex items-center gap-1 ${
                  ownsFactoryDept
                    ? "text-[#C7F33C] font-semibold"
                    : "text-slate-400"
                }`}
                title="Factory / โรงงาน"
              >
                <Factory
                  className={`w-3 h-3 ${
                    ownsFactoryDept ? "text-[#C7F33C]" : "text-slate-200"
                  }`}
                />
                <span>โรงงาน</span>
              </span>
            </div>
          </div>

          <div className="px-2 py-2">
            {visibleLinearEntries.map(({ step, index, isLocked }, visIdx) => {
              const isFirstVisible = visIdx === 0;
              const isLastVisible = visIdx === visibleLinearEntries.length - 1;
              const isBusy = busyStepId === step.id;
              const isCompleted = step.status === "COMPLETED";
              const isPending = step.status === "PENDING";
              const canEditOwner = canActorEditProgressStep(
                flowActor,
                {
                  code: step.code,
                  ownerDepartmentId: step.ownerDepartmentId,
                  ownerDepartmentName: step.ownerDepartmentName,
                  config: step.config,
                },
                dealOwnerContext
              );
              const isRawMyDeptStep = actorMatchesDepartment(
                deptOnlyActor,
                step.ownerDepartmentId,
                step.ownerDepartmentName
              );
              const isSaleStep = isSaleFlowStep(step);
              const isMyDeptStep =
                isRawMyDeptStep && (!isSaleStep || canManageSaleFlow);
              const displayTitle =
                THAI_STEP_TITLES_BY_CODE[step.code] || step.title;
              const deptKind = resolveProgressDeptKind({
                code: step.code,
                departmentName: step.ownerDepartmentName,
              });

              const stepActivatedAt =
                index === 0
                  ? flow.startedAt
                  : step.slaStartedAt ||
                    linearSteps[index - 1]?.completedAt ||
                    flow.startedAt;

              const downstreamDone = isDownstreamMandatoryCompleted(
                engineSteps,
                step.order
              );

              // Default focus: Completed collapsed, Active/Pending expanded, Locked collapsed (shown only on Expand All)
              const isExpanded = isCompleted
                ? expandedStepOverrides[step.id] ?? expandAll
                : isLocked
                ? false
                : true;

              const canToggleRow = isCompleted;
              const toggleStepExpand = () => {
                if (!canToggleRow) return;
                setExpandedStepOverrides((prev) => ({
                  ...prev,
                  [step.id]: !isExpanded,
                }));
              };

              const badgeState: "completed" | "active" | "pending" | "locked" =
                isCompleted
                  ? "completed"
                  : isPending
                  ? "pending"
                  : isLocked
                  ? "locked"
                  : "active";

              const noteVal =
                noteByStep[step.id] !== undefined
                  ? noteByStep[step.id]
                  : step.data.note || "";

              const slaInfo =
                step.slaDueAt &&
                !isCompleted &&
                !step.data.firstConfirmedAt &&
                !isFlowEnded
                  ? evaluateBusinessDaySla(
                      new Date(step.slaDueAt),
                      new Date(),
                      holidaySet
                    )
                  : null;

              const leftLabel = (() => {
                if (isCompleted && step.completedAt) {
                  const rail = formatLeftRailDate(step.completedAt);
                  return {
                    primary: rail.primary,
                    secondary: rail.secondary,
                    cls: "text-slate-300",
                    secondaryCls: "text-slate-500",
                  };
                }
                if (slaInfo) {
                  return {
                    primary: slaInfo.isOverdue
                      ? `-${Math.abs(slaInfo.remainingWorkingDays)}d`
                      : slaInfo.isDueToday
                      ? "Due"
                      : `${slaInfo.remainingWorkingDays}d left`,
                    secondary: formatCompactDate(step.slaDueAt),
                    cls: slaInfo.isOverdue
                      ? "text-red-400 font-semibold"
                      : isMyDeptStep
                      ? "text-[#C7F33C] font-medium"
                      : "text-white font-medium",
                    secondaryCls: "text-slate-500",
                  };
                }
                if (isPending) {
                  return {
                    primary: "Est.",
                    secondary: formatCompactDate(
                      step.data.estimatedReadyDate || stepActivatedAt
                    ),
                    cls: isMyDeptStep
                      ? "text-[#C7F33C] font-medium"
                      : "text-slate-200 font-medium",
                    secondaryCls: "text-slate-500",
                  };
                }
                if (!isLocked) {
                  return {
                    primary: "Active",
                    secondary: formatCompactDate(stepActivatedAt),
                    cls: isMyDeptStep
                      ? "text-[#C7F33C] font-medium"
                      : "text-white font-medium",
                    secondaryCls: "text-slate-500",
                  };
                }
                return {
                  primary: "",
                  secondary: null,
                  cls: "text-slate-600",
                  secondaryCls: "text-slate-600",
                };
              })();

              const prevEntry = visIdx > 0 ? visibleLinearEntries[visIdx - 1] : null;
              const prevCompleted = prevEntry?.step.status === "COMPLETED";
              const prevIsMyDept = prevEntry
                ? actorMatchesDepartment(
                    deptOnlyActor,
                    prevEntry.step.ownerDepartmentId,
                    prevEntry.step.ownerDepartmentName
                  ) &&
                  (!isSaleFlowStep(prevEntry.step) || canManageSaleFlow)
                : false;
              const topSpineCls = prevCompleted
                ? prevIsMyDept
                  ? "bg-[#C7F33C]/45"
                  : "bg-slate-200/40"
                : "bg-[#3A3B3C]";
              const bottomSpineCls = isCompleted
                ? isMyDeptStep
                  ? "bg-[#C7F33C]/45"
                  : "bg-slate-200/40"
                : "bg-[#3A3B3C]";

              const stepActionBtnCls = isMyDeptStep
                ? "bg-[#C7F33C] text-[#1C1C1D] hover:bg-[#b8e234]"
                : "bg-white text-[#1C1C1D] hover:bg-slate-200";

              const isStep4AfterFactory =
                factoryStep &&
                step.order > factoryStep.order &&
                !step.isOptional;
              const step4LockedByFactoryRevert = Boolean(
                isStep4AfterFactory &&
                  isLocked &&
                  factoryStep?.status === "PENDING" &&
                  factoryRevisions.length > 0
              );
              const step4AlertFactoryRevised = Boolean(
                isStep4AfterFactory &&
                  !isLocked &&
                  !isCompleted &&
                  latestFactoryRevision &&
                  latestFactoryRevision.mode === "CONFIRMED"
              );

              return (
                <div key={step.id} id={`progress-step-${step.id}`}>
                  {/* ===== FIXED-POSITION ROW HEADER (Left Dept Icon -> Middle Title -> Right Date/Time) ===== */}
                  <div
                    role={canToggleRow ? "button" : undefined}
                    tabIndex={canToggleRow ? 0 : undefined}
                    aria-expanded={canToggleRow ? isExpanded : undefined}
                    onClick={canToggleRow ? toggleStepExpand : undefined}
                    onKeyDown={
                      canToggleRow
                        ? (e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              toggleStepExpand();
                            }
                          }
                        : undefined
                    }
                    className={`flex items-stretch min-h-[46px] rounded-lg transition-colors select-none ${
                      canToggleRow
                        ? "cursor-pointer hover:bg-[#3A3B3C]/45"
                        : ""
                    }`}
                  >
                    {/* Col 1: Fixed Prominent Department Icon Badge + Seamless Spine Anchors */}
                    <div className="relative w-10 shrink-0 flex items-center justify-center">
                      {!isFirstVisible && (
                        <span
                          aria-hidden="true"
                          className={`absolute top-0 bottom-1/2 left-1/2 -translate-x-1/2 w-[2px] ${topSpineCls}`}
                        />
                      )}
                      {(!isLastVisible || isExpanded) && (
                        <span
                          aria-hidden="true"
                          className={`absolute top-1/2 bottom-0 left-1/2 -translate-x-1/2 w-[2px] ${bottomSpineCls}`}
                        />
                      )}
                      <div className="relative z-10">
                        <DepartmentIconBadge
                          kind={deptKind}
                          state={badgeState}
                          isOwnDept={isMyDeptStep}
                          size="md"
                        />
                      </div>
                    </div>

                    {/* Col 2: Fixed Title + Inline Summary Chips */}
                    <div className="flex-1 min-w-0 pl-2 pr-2 py-2 flex items-center gap-2 flex-wrap">
                      <h4
                        className={`text-[13px] font-semibold leading-snug truncate ${
                          isLocked
                            ? isMyDeptStep
                              ? "text-[#C7F33C]/50"
                              : "text-slate-500"
                            : isMyDeptStep
                            ? "text-[#C7F33C]"
                            : "text-white"
                        }`}
                      >
                        {displayTitle}
                      </h4>

                      {isCompleted &&
                        step.config.kind === "RESERVE_BOOKING" &&
                        (flow.opportunityReserveId || step.data.reserveId) && (
                          <span className="inline-flex items-center gap-0.5 text-[11px] font-mono text-slate-300">
                            <Hash className="w-3 h-3 text-slate-500" />
                            {flow.opportunityReserveId || step.data.reserveId}
                          </span>
                        )}

                      {isCompleted &&
                        step.config.kind === "RESERVE_BOOKING" &&
                        (flow.opportunityInvoiceId || step.data.invoiceId) && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-mono text-slate-300">
                            <FileText className="w-3 h-3 text-slate-500" />
                            {flow.opportunityInvoiceId || step.data.invoiceId}
                          </span>
                        )}

                      {isCompleted &&
                        step.config.kind === "RESERVE_BOOKING" &&
                        step.data.desiredLoadingMonth && (
                          <span className="inline-flex items-center gap-1 text-[11px] text-slate-300 tabular-nums">
                            <CalendarDays className="w-3 h-3 text-slate-400" />
                            {formatDateOrMonth(step.data.desiredLoadingMonth)}
                          </span>
                        )}

                      {isCompleted &&
                        step.code === "WAREHOUSE_PLAN" &&
                        step.data.codeName && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-mono text-slate-300">
                            <Tag className="w-3 h-3 text-slate-400" />
                            {step.data.codeName}
                          </span>
                        )}

                      {isCompleted &&
                        step.config.kind === "FACTORY_CONFIRM_SLA" &&
                        step.data.confirmedReadyDate && (
                          <span className="inline-flex items-center gap-1 text-[11px] text-slate-200 tabular-nums">
                            <CalendarCheck2 className="w-3 h-3 text-slate-300" />
                            {formatCompactDate(step.data.confirmedReadyDate)}
                          </span>
                        )}

                      {isCompleted &&
                        step.code === "SALE_CONFIRM_LOADING" &&
                        step.data.confirmedLoadingDate &&
                        (!isFlowEnded && canEditOwner ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setExpandedStepOverrides((prev) => ({
                                ...prev,
                                [step.id]: true,
                              }));
                              setStage4LoadDateByStep((prev) => ({
                                ...prev,
                                [step.id]:
                                  prev[step.id] ??
                                  step.data.confirmedLoadingDate ??
                                  "",
                              }));
                              setEditingStage4LoadStepId(step.id);
                            }}
                            title="คลิกเพื่อแก้ไขวันลูกค้า Confirm โหลด"
                            className="inline-flex items-center gap-1 text-[11px] text-[#C7F33C] hover:bg-[#C7F33C]/10 px-1.5 py-0.5 rounded-full tabular-nums transition-colors cursor-pointer"
                          >
                            <CalendarCheck2 className="w-3 h-3" />
                            {formatCompactDate(step.data.confirmedLoadingDate)}
                          </button>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[11px] text-slate-200 tabular-nums">
                            <CalendarCheck2 className="w-3 h-3 text-slate-300" />
                            {formatCompactDate(step.data.confirmedLoadingDate)}
                          </span>
                        ))}

                      {isCompleted &&
                        step.code === "SALE_CONFIRM_LOADING" &&
                        !step.data.confirmedLoadingDate &&
                        !isFlowEnded &&
                        canEditOwner && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setExpandedStepOverrides((prev) => ({
                                ...prev,
                                [step.id]: true,
                              }));
                              setStage4LoadDateByStep((prev) => ({
                                ...prev,
                                [step.id]: prev[step.id] ?? "",
                              }));
                              setEditingStage4LoadStepId(step.id);
                            }}
                            className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#C7F33C] bg-[#C7F33C]/10 hover:bg-[#C7F33C]/20 border border-[#C7F33C]/35 px-2 py-0.5 rounded-full transition-colors cursor-pointer"
                          >
                            <CalendarCheck2 className="w-3 h-3" />
                            + ระบุวันโหลด
                          </button>
                        )}

                      {isCompleted &&
                        step.config.kind === "FACTORY_CONFIRM_SLA" &&
                        (step.data.revisions?.length ?? 0) > 0 && (
                          <span className="text-[10px] font-medium text-slate-300 bg-[#3A3B3C] px-1.5 py-0.5 rounded tabular-nums">
                            Rev.{step.data.revisions!.length}
                          </span>
                        )}

                      {step4LockedByFactoryRevert &&
                        latestFactoryRevision && (
                          <span className="text-[10px] text-slate-400">
                            · ล็อกชั่วคราว (Rev.
                            {latestFactoryRevision.revisionNumber})
                          </span>
                        )}
                    </div>

                    {/* Col 3: Right Actions + Right-Aligned Date/Time + Rotating Chevron */}
                    <div className="flex items-center gap-2 pr-2 py-1.5 shrink-0">
                      {!isFlowEnded &&
                        isCompleted &&
                        isExpanded &&
                        canEditOwner && (
                          <>
                            {step.config.kind === "FACTORY_CONFIRM_SLA" ? (
                              !downstreamDone ? (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    if (revisingStepId === step.id) {
                                      setRevisingStepId(null);
                                    } else {
                                      setRevisingStepId(step.id);
                                      setReviseMode("ESTIMATE");
                                      setReviseDate(
                                        step.data.confirmedReadyDate ||
                                          step.data.estimatedReadyDate ||
                                          ""
                                      );
                                      setReviseReason("");
                                      setReviseItems(
                                        step.data.pendingItems || []
                                      );
                                    }
                                  }}
                                  className="text-[11px] font-medium text-slate-200 hover:text-white inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-[#4E4F50] hover:bg-[#3A3B3C] cursor-pointer"
                                  title="ปรับวันพร้อมเข้าคลังก่อนฝ่ายขายยืนยัน"
                                >
                                  <AlertTriangle className="w-3 h-3" />
                                  {revisingStepId === step.id
                                    ? "ปิด"
                                    : "แก้ไขวัน"}
                                </button>
                              ) : (
                                postponeStep && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setLinearPostponeSignal({
                                        claimant: "OPS",
                                        nonce: Date.now(),
                                      });
                                      document
                                        .getElementById(
                                          `progress-linear-postpone-${postponeStep.id}`
                                        )
                                        ?.scrollIntoView({
                                          behavior: "smooth",
                                        });
                                    }}
                                    className="text-[11px] font-medium text-slate-200 hover:text-white inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full border border-[#4E4F50] hover:bg-[#3A3B3C] cursor-pointer"
                                    title="แจ้งเลื่อนในส่วนเปลี่ยนแปลงแผนด้านล่าง"
                                  >
                                    แจ้งเลื่อน
                                    <ArrowDownRight className="w-3 h-3" />
                                  </button>
                                )
                              )
                            ) : (
                              !downstreamDone && (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void runStepMutation(
                                      { stepId: step.id, action: "REOPEN" },
                                      `เปิดแก้ไข "${displayTitle}" แล้ว`
                                    );
                                  }}
                                  className="p-1 text-slate-400 hover:text-white rounded-full hover:bg-[#3A3B3C] cursor-pointer"
                                  title="เปิดแก้ไขขั้นตอนนี้ใหม่"
                                >
                                  <RotateCcw className="w-3 h-3" />
                                </button>
                              )
                            )}
                          </>
                        )}

                      {(leftLabel.primary || leftLabel.secondary) && (
                        <div className="text-right leading-tight">
                          {leftLabel.primary && (
                            <div
                              className={`text-[11px] tabular-nums whitespace-nowrap ${leftLabel.cls}`}
                            >
                              {leftLabel.primary}
                            </div>
                          )}
                          {leftLabel.secondary && (
                            <div
                              className={`text-[10px] mt-0.5 tabular-nums whitespace-nowrap ${leftLabel.secondaryCls}`}
                            >
                              {leftLabel.secondary}
                            </div>
                          )}
                        </div>
                      )}

                      {canToggleRow && (
                        <ChevronRight
                          className={`w-3.5 h-3.5 transition-transform duration-200 ease-out ${
                            isExpanded
                              ? "rotate-90 text-white"
                              : "text-slate-500"
                          }`}
                        />
                      )}
                    </div>
                  </div>

                  {/* ===== SMOOTH SLIDE-IN / SLIDE-OUT ACCORDION BODY ===== */}
                  {!isLocked && (
                    <div
                      className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out ${
                        isExpanded
                          ? "grid-rows-[1fr] opacity-100"
                          : "grid-rows-[0fr] opacity-0 pointer-events-none"
                      }`}
                    >
                      <div className="overflow-hidden">
                        <div className="flex items-stretch">
                          {/* Center Spine Extension (Directly under left badge) */}
                          <div className="w-10 shrink-0 flex justify-center">
                            {!isLastVisible && (
                              <span
                                aria-hidden="true"
                                className={`w-[2px] h-full ${bottomSpineCls}`}
                              />
                            )}
                          </div>

                          {/* Body Details / Form */}
                          <div className="flex-1 min-w-0 pl-2 pr-2 pt-0.5 pb-4">
                            {/* Step 4 Pre-Step-4 Revision Banner */}
                            {step4AlertFactoryRevised &&
                              latestFactoryRevision && (
                                <div className="mb-2.5 pl-2.5 border-l-2 border-slate-300 text-xs space-y-0.5">
                                  <div className="text-white font-medium">
                                    Rev.{latestFactoryRevision.revisionNumber}:{" "}
                                    {latestFactoryRevision.previousDate
                                      ? `${formatCompactDate(
                                          latestFactoryRevision.previousDate
                                        )} → `
                                      : ""}
                                    {formatShortDate(
                                      latestFactoryRevision.newDate
                                    )}
                                  </div>
                                  <div className="text-slate-400">
                                    {latestFactoryRevision.reason}
                                  </div>
                                </div>
                              )}

                            {/* COMPLETED DETAILS */}
                            {isCompleted && (
                              <div className="text-xs text-slate-300 space-y-1.5">
                                {step.config.kind === "FACTORY_CONFIRM_SLA" && (
                                  <div className="space-y-1">
                                    <div className="flex items-center gap-3 flex-wrap">
                                      {step.data.estimatedReadyDate && (
                                        <span className="inline-flex items-center gap-1 text-[11px] text-slate-400 tabular-nums">
                                          <CalendarClock className="w-3 h-3 text-slate-500" />
                                          Est.{" "}
                                          {formatCompactDate(
                                            step.data.estimatedReadyDate
                                          )}
                                        </span>
                                      )}
                                      {step.data.firstConfirmedAt &&
                                        step.slaDueAt && (
                                          <span
                                            className={`inline-flex items-center gap-1 text-[11px] ${
                                              new Date(
                                                step.data.firstConfirmedAt
                                              ) <= new Date(step.slaDueAt)
                                                ? "text-slate-200"
                                                : "text-red-400"
                                            }`}
                                          >
                                            <Clock className="w-3 h-3" />
                                            {new Date(
                                              step.data.firstConfirmedAt
                                            ) <= new Date(step.slaDueAt)
                                              ? "SLA ✓"
                                              : "เกิน SLA"}
                                          </span>
                                        )}
                                    </div>

                                    {step.data.pendingItems &&
                                      step.data.pendingItems.length > 0 && (
                                        <div className="pt-1">
                                          <WaitingListReadOnly
                                            items={step.data.pendingItems}
                                            formatShortDate={formatShortDate}
                                          />
                                        </div>
                                      )}
                                  </div>
                                )}

                                {step.code === "SALE_CONFIRM_LOADING" &&
                                  editingStage4LoadStepId === step.id &&
                                  !isFlowEnded &&
                                  canEditOwner &&
                                  (() => {
                                    const inlineLoadVal =
                                      stage4LoadDateByStep[step.id] !==
                                      undefined
                                        ? stage4LoadDateByStep[step.id]
                                        : step.data.confirmedLoadingDate || "";
                                    return (
                                      <div className="mt-1.5 rounded-xl border border-[#4E4F50] bg-[#1C1C1D] p-2.5 space-y-2">
                                        <label className="flex items-center gap-1 text-[11px] font-medium text-slate-200">
                                          <CalendarCheck2 className="w-3 h-3 text-[#C7F33C]" />
                                          วันลูกค้า Confirm โหลดสินค้า
                                        </label>
                                        <CalendarDatePicker
                                          ariaLabel="Customer Confirmed Loading Date"
                                          placeholder="เลือกวันที่ลูกค้ายืนยันโหลดสินค้า..."
                                          value={inlineLoadVal}
                                          onChange={(val) =>
                                            setStage4LoadDateByStep((prev) => ({
                                              ...prev,
                                              [step.id]: val,
                                            }))
                                          }
                                        />
                                        <div className="flex items-center gap-2">
                                          <button
                                            type="button"
                                            disabled={isBusy || !inlineLoadVal}
                                            onClick={async () => {
                                              await runStepMutation(
                                                {
                                                  stepId: step.id,
                                                  action:
                                                    "SET_CONFIRMED_LOADING_DATE",
                                                  confirmedLoadingDate:
                                                    inlineLoadVal,
                                                },
                                                "บันทึกวันลูกค้า Confirm โหลดแล้ว"
                                              );
                                              setEditingStage4LoadStepId(null);
                                            }}
                                            className="h-7 px-3 rounded-full bg-[#C7F33C] hover:bg-[#b8e234] text-[#1C1C1D] text-[11px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-40"
                                          >
                                            {isBusy ? (
                                              <Loader2 className="w-3 h-3 animate-spin" />
                                            ) : (
                                              <Check className="w-3 h-3" />
                                            )}
                                            บันทึกวันโหลด
                                          </button>
                                          <button
                                            type="button"
                                            disabled={isBusy}
                                            onClick={() =>
                                              setEditingStage4LoadStepId(null)
                                            }
                                            className="h-7 px-2 text-[11px] text-slate-400 hover:text-white cursor-pointer"
                                          >
                                            ยกเลิก
                                          </button>
                                        </div>
                                      </div>
                                    );
                                  })()}

                                {step.data.note && (
                                  <div className="flex items-start gap-1.5 text-slate-300 whitespace-pre-wrap">
                                    <StickyNote className="w-3 h-3 text-slate-500 shrink-0 mt-0.5" />
                                    <span>{step.data.note}</span>
                                  </div>
                                )}

                                {step.completedByName && (
                                  <div className="flex items-center gap-1 text-[11px] text-slate-500">
                                    <User className="w-3 h-3 shrink-0" />
                                    <span>
                                      {step.completedByName}
                                      {step.completedAt
                                        ? ` · ${formatDateTime(
                                            step.completedAt
                                          )}`
                                        : ""}
                                    </span>
                                  </div>
                                )}
                              </div>
                            )}

                            {/* Step 3 Revision History Log */}
                            {step.config.kind === "FACTORY_CONFIRM_SLA" &&
                              step.data.revisions &&
                              step.data.revisions.length > 0 && (
                                <div className="mt-2">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setShowRevisionHistoryByStep((prev) => ({
                                        ...prev,
                                        [step.id]: !prev[step.id],
                                      }))
                                    }
                                    className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-300 hover:text-white cursor-pointer"
                                  >
                                    <History className="w-3 h-3" />
                                    <span>
                                      ประวัติแก้ไข ({step.data.revisions.length})
                                    </span>
                                    {showRevisionHistoryByStep[step.id] ? (
                                      <ChevronUp className="w-3 h-3" />
                                    ) : (
                                      <ChevronDown className="w-3 h-3" />
                                    )}
                                  </button>

                                  {showRevisionHistoryByStep[step.id] && (
                                    <div className="mt-1.5 pl-2.5 border-l border-[#4E4F50] space-y-1.5 text-[11px]">
                                      {step.data.revisions.map((rev) => (
                                        <div key={rev.id} className="space-y-0.5">
                                          <div className="text-slate-200 font-medium">
                                            Rev.{rev.revisionNumber} ·{" "}
                                            {rev.mode === "ESTIMATE"
                                              ? `Est. ${formatShortDate(
                                                  rev.newDate
                                                )}`
                                              : `${
                                                  rev.previousDate
                                                    ? `${formatCompactDate(
                                                        rev.previousDate
                                                      )} → `
                                                    : ""
                                                }${formatShortDate(
                                                  rev.newDate
                                                )}`}
                                          </div>
                                          <div className="text-slate-400 whitespace-pre-wrap">
                                            {rev.reason}
                                          </div>
                                        </div>
                                      ))}
                                    </div>
                                  )}
                                </div>
                              )}

                            {/* Step 3 Pre-Step-4 Inline Revise Panel */}
                            {!isFlowEnded &&
                              step.config.kind === "FACTORY_CONFIRM_SLA" &&
                              isCompleted &&
                              canEditOwner &&
                              !downstreamDone &&
                              revisingStepId === step.id &&
                              (() => {
                                const equipmentOpts =
                                  step.config.equipmentOptions ||
                                  DEFAULT_EQUIPMENT_OPTIONS;
                                const ingredientOpts =
                                  step.config.ingredientOptions ||
                                  DEFAULT_INGREDIENT_OPTIONS;
                                return (
                                  <div className="mt-2.5 pt-2.5 border-t border-[#3A3B3C] space-y-2.5">
                                    <div className="flex items-center gap-4 border-b border-[#3A3B3C]">
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setReviseMode("ESTIMATE")
                                        }
                                        className={`pb-1.5 text-xs font-semibold border-b-2 -mb-px cursor-pointer ${
                                          reviseMode === "ESTIMATE"
                                            ? "border-white text-white"
                                            : "border-transparent text-slate-400 hover:text-slate-200"
                                        }`}
                                      >
                                        กลับเป็น Estimate
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setReviseMode("CONFIRMED")
                                        }
                                        className={`pb-1.5 text-xs font-semibold border-b-2 -mb-px cursor-pointer ${
                                          reviseMode === "CONFIRMED"
                                            ? "border-white text-white"
                                            : "border-transparent text-slate-400 hover:text-slate-200"
                                        }`}
                                      >
                                        ยืนยันวันใหม่
                                      </button>
                                    </div>

                                    <CalendarDatePicker
                                      ariaLabel="Revised Ready Date"
                                      placeholder="เลือกวันที่ *"
                                      value={reviseDate}
                                      onChange={setReviseDate}
                                    />

                                    <textarea
                                      rows={2}
                                      value={reviseReason}
                                      onChange={(e) =>
                                        setReviseReason(e.target.value)
                                      }
                                      placeholder="ระบุเหตุผลที่เปลี่ยนวัน *"
                                      className={FLAT_TEXTAREA_CLASS}
                                    />

                                    {reviseMode === "ESTIMATE" && (
                                      <WaitingListEditor
                                        rows={reviseItems}
                                        onChange={setReviseItems}
                                        equipmentOptions={equipmentOpts}
                                        ingredientOptions={ingredientOpts}
                                      />
                                    )}

                                    <div className="flex items-center gap-2">
                                      <button
                                        type="button"
                                        disabled={
                                          isBusy ||
                                          !reviseDate ||
                                          !reviseReason.trim()
                                        }
                                        onClick={async () => {
                                          const ok = await runStepMutation(
                                            {
                                              stepId: step.id,
                                              action: "FACTORY_REVISE_PRE_STEP4",
                                              revisionMode: reviseMode,
                                              estimatedReadyDate:
                                                reviseMode === "ESTIMATE"
                                                  ? reviseDate
                                                  : null,
                                              confirmedReadyDate:
                                                reviseMode === "CONFIRMED"
                                                  ? reviseDate
                                                  : null,
                                              reason: reviseReason,
                                              pendingItems:
                                                reviseMode === "ESTIMATE"
                                                  ? reviseItems
                                                  : undefined,
                                            },
                                            reviseMode === "ESTIMATE"
                                              ? "ปรับเป็น Estimate และล็อกขั้นถัดไปชั่วคราวแล้ว"
                                              : "อัปเดตวันยืนยันใหม่แล้ว"
                                          );
                                          if (ok) {
                                            setRevisingStepId(null);
                                            setReviseReason("");
                                          }
                                        }}
                                        className="h-8 px-4 rounded-full text-xs font-semibold bg-white text-[#1C1C1D] hover:bg-slate-200 disabled:opacity-40 inline-flex items-center gap-1.5 cursor-pointer"
                                      >
                                        {isBusy && (
                                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                        )}
                                        บันทึก
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setRevisingStepId(null)}
                                        className="h-8 px-2.5 text-xs text-slate-400 hover:text-white cursor-pointer"
                                      >
                                        ยกเลิก
                                      </button>
                                    </div>
                                  </div>
                                );
                              })()}

                            {/* ACTIVE / PENDING CONTROLS */}
                            {!isCompleted && (
                              <>
                                {!isFlowEnded && !canEditOwner && (
                                  <div className="inline-flex items-center gap-1.5 text-xs text-slate-400">
                                    <Clock className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                                    {isRawMyDeptStep && isSaleStep ? (
                                      <span>
                                        โหมดดูอย่างเดียว — เฉพาะเจ้าของ Deal{" "}
                                        {deal.owner?.name ? (
                                          <strong className="text-white">
                                            ({deal.owner.name})
                                          </strong>
                                        ) : null}{" "}
                                        หรือหัวหน้าแผนกเท่านั้นที่แก้ไขขั้นตอนนี้ได้
                                      </span>
                                    ) : (
                                      <span>
                                        รอแผนก{" "}
                                        <strong className="text-white">
                                          {step.ownerDepartmentName ||
                                            "ที่รับผิดชอบ"}
                                        </strong>
                                      </span>
                                    )}
                                  </div>
                                )}

                                {/* 1) RESERVE_BOOKING (Stage 1: เปิดใบจอง — Bidirectional Sync with Sale Deal) */}
                                {!isFlowEnded &&
                                  step.config.kind === "RESERVE_BOOKING" &&
                                  canEditOwner &&
                                  (() => {
                                    const canonicalReserve =
                                      flow.opportunityReserveId ??
                                      step.data.reserveId ??
                                      deal.reserveId ??
                                      "";
                                    const canonicalInvoice =
                                      flow.opportunityInvoiceId ??
                                      step.data.invoiceId ??
                                      deal.invoiceId ??
                                      "";
                                    const fallbackLoadDate = flow.goodsLoadingDate
                                      ? formatDateToDateKey(
                                          new Date(flow.goodsLoadingDate)
                                        )
                                      : "";
                                    const reserveVal =
                                      reserveByStep[step.id] !== undefined
                                        ? reserveByStep[step.id]
                                        : canonicalReserve;
                                    const invoiceVal =
                                      invoiceByStep[step.id] !== undefined
                                        ? invoiceByStep[step.id]
                                        : canonicalInvoice;
                                    const desiredLoadVal =
                                      desiredLoadByStep[step.id] !== undefined
                                        ? desiredLoadByStep[step.id]
                                        : step.data.desiredLoadingMonth ||
                                          fallbackLoadDate;

                                    return (
                                      <div className="mt-1 space-y-2.5">
                                        <div className="grid grid-cols-2 gap-2">
                                          <div className="space-y-1">
                                            <label className="flex items-center gap-1 text-[11px] font-medium text-slate-300">
                                              <Hash className="w-3 h-3 text-slate-400" />
                                              Reserve ID{" "}
                                              <span className="text-rose-500">
                                                *
                                              </span>
                                            </label>
                                            <input
                                              type="text"
                                              value={reserveVal}
                                              onChange={(e) =>
                                                setReserveByStep((prev) => ({
                                                  ...prev,
                                                  [step.id]: e.target.value,
                                                }))
                                              }
                                              placeholder="เลขที่ใบจอง"
                                              className={FLAT_INPUT_CLASS}
                                            />
                                          </div>
                                          <div className="space-y-1">
                                            <label className="flex items-center gap-1 text-[11px] font-medium text-slate-300">
                                              <FileText className="w-3 h-3 text-slate-400" />
                                              Invoice Number
                                            </label>
                                            <input
                                              type="text"
                                              value={invoiceVal}
                                              onChange={(e) =>
                                                setInvoiceByStep((prev) => ({
                                                  ...prev,
                                                  [step.id]: e.target.value,
                                                }))
                                              }
                                              placeholder="e.g. INV-2026-001"
                                              className={FLAT_INPUT_CLASS}
                                            />
                                          </div>
                                        </div>

                                        <div className="space-y-1">
                                          <label className="flex items-center gap-1 text-[11px] font-medium text-slate-300">
                                            <CalendarDays className="w-3 h-3 text-slate-400" />
                                            วัน/เดือนที่ลูกค้าต้องการโหลด{" "}
                                            <span className="text-rose-500">
                                              *
                                            </span>
                                          </label>
                                          <DateOrMonthPicker
                                            ariaLabel="Customer Desired Loading Date or Month"
                                            placeholder="เลือกวัน / เดือน"
                                            value={desiredLoadVal}
                                            onChange={(val) =>
                                              setDesiredLoadByStep((prev) => ({
                                                ...prev,
                                                [step.id]: val,
                                              }))
                                            }
                                          />
                                        </div>

                                        <textarea
                                          rows={2}
                                          value={noteVal}
                                          onChange={(e) =>
                                            setNoteByStep((prev) => ({
                                              ...prev,
                                              [step.id]: e.target.value,
                                            }))
                                          }
                                          placeholder="หมายเหตุ (ถ้ามี)..."
                                          className={FLAT_TEXTAREA_CLASS}
                                        />

                                        <div className="flex items-center gap-2">
                                          <button
                                            type="button"
                                            disabled={
                                              isBusy ||
                                              !reserveVal.trim() ||
                                              !desiredLoadVal
                                            }
                                            onClick={() =>
                                              void runStepMutation(
                                                {
                                                  stepId: step.id,
                                                  action: "COMPLETE",
                                                  reserveId: reserveVal,
                                                  invoiceId: invoiceVal,
                                                  desiredLoadingMonth:
                                                    desiredLoadVal,
                                                  note: noteVal,
                                                },
                                                "บันทึกเปิดใบจองและส่งต่อแผนกคลังแล้ว"
                                              )
                                            }
                                            className={`h-8 px-4 rounded-full text-xs font-semibold disabled:opacity-40 inline-flex items-center gap-1.5 cursor-pointer ${stepActionBtnCls}`}
                                          >
                                            {isBusy ? (
                                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                            ) : (
                                              <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                                            )}
                                            ยืนยันเปิดใบจอง
                                          </button>
                                          <button
                                            type="button"
                                            disabled={isBusy}
                                            onClick={() =>
                                              void runStepMutation(
                                                {
                                                  stepId: step.id,
                                                  action: "SAVE_DRAFT",
                                                  reserveId: reserveVal,
                                                  invoiceId: invoiceVal,
                                                  desiredLoadingMonth:
                                                    desiredLoadVal || null,
                                                  note: noteVal,
                                                },
                                                "บันทึกร่างแล้ว"
                                              )
                                            }
                                            className="h-8 px-3 rounded-full text-xs text-slate-300 hover:text-white border border-[#4E4F50] hover:bg-[#3A3B3C] transition-colors cursor-pointer"
                                          >
                                            ร่าง
                                          </button>
                                        </div>
                                      </div>
                                    );
                                  })()}

                                {/* 2) SIMPLE_CHECK (Stage 2: ลงแผนผลิตสินค้า / Stage 4: รับทราบและแจ้งลูกค้า) */}
                                {!isFlowEnded &&
                                  step.config.kind === "SIMPLE_CHECK" &&
                                  canEditOwner &&
                                  (() => {
                                    const isStage2Warehouse =
                                      step.code === "WAREHOUSE_PLAN";
                                    const isStage4Confirm =
                                      step.code === "SALE_CONFIRM_LOADING";
                                    const codeNameVal =
                                      codeNameByStep[step.id] !== undefined
                                        ? codeNameByStep[step.id]
                                        : step.data.codeName || "";
                                    const stage4LoadVal =
                                      stage4LoadDateByStep[step.id] !==
                                      undefined
                                        ? stage4LoadDateByStep[step.id]
                                        : step.data.confirmedLoadingDate || "";

                                    return (
                                      <div className="mt-1 space-y-2.5">
                                        {isStage2Warehouse && (
                                          <div className="space-y-1">
                                            <label className="flex items-center gap-1 text-[11px] font-medium text-slate-300">
                                              <Tag className="w-3 h-3 text-slate-400" />
                                              Code Name
                                            </label>
                                            <input
                                              type="text"
                                              value={codeNameVal}
                                              onChange={(e) =>
                                                setCodeNameByStep((prev) => ({
                                                  ...prev,
                                                  [step.id]: e.target.value,
                                                }))
                                              }
                                              placeholder="รหัส / ชื่ออ้างอิงสำหรับโรงงาน..."
                                              className={FLAT_INPUT_CLASS}
                                            />
                                          </div>
                                        )}
                                        {isStage4Confirm && (
                                          <div className="space-y-1">
                                            <label className="flex items-center gap-1 text-[11px] font-medium text-slate-300">
                                              <CalendarCheck2 className="w-3 h-3 text-slate-400" />
                                              วันลูกค้า Confirm โหลด (ถ้ามี)
                                            </label>
                                            <CalendarDatePicker
                                              ariaLabel="Customer Confirmed Loading Date"
                                              placeholder="เลือกวันที่ลูกค้ายืนยันโหลดสินค้า..."
                                              value={stage4LoadVal}
                                              onChange={(val) =>
                                                setStage4LoadDateByStep(
                                                  (prev) => ({
                                                    ...prev,
                                                    [step.id]: val,
                                                  })
                                                )
                                              }
                                            />
                                          </div>
                                        )}
                                        <textarea
                                          rows={2}
                                          value={noteVal}
                                          onChange={(e) =>
                                            setNoteByStep((prev) => ({
                                              ...prev,
                                              [step.id]: e.target.value,
                                            }))
                                          }
                                          placeholder="หมายเหตุ (ถ้ามี)..."
                                          className={FLAT_TEXTAREA_CLASS}
                                        />
                                        <div className="flex items-center gap-2">
                                          <button
                                            type="button"
                                            disabled={isBusy}
                                            onClick={() =>
                                              void runStepMutation(
                                                {
                                                  stepId: step.id,
                                                  action: "COMPLETE",
                                                  note: noteVal,
                                                  ...(isStage2Warehouse
                                                    ? {
                                                        codeName: codeNameVal,
                                                      }
                                                    : {}),
                                                  ...(isStage4Confirm
                                                    ? {
                                                        confirmedLoadingDate:
                                                          stage4LoadVal || null,
                                                      }
                                                    : {}),
                                                },
                                                `บันทึก "${displayTitle}" เรียบร้อยแล้ว`
                                              )
                                            }
                                            className={`h-8 px-4 rounded-full text-xs font-semibold disabled:opacity-40 inline-flex items-center gap-1.5 cursor-pointer ${stepActionBtnCls}`}
                                          >
                                            {isBusy ? (
                                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                            ) : (
                                              <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                                            )}
                                            {step.code === "WAREHOUSE_PLAN"
                                              ? "ยืนยันลงแผนผลิต"
                                              : "รับทราบและแจ้งลูกค้าแล้ว"}
                                          </button>
                                          <button
                                            type="button"
                                            disabled={isBusy}
                                            onClick={() =>
                                              void runStepMutation(
                                                {
                                                  stepId: step.id,
                                                  action: "SAVE_DRAFT",
                                                  note: noteVal,
                                                  ...(isStage2Warehouse
                                                    ? {
                                                        codeName: codeNameVal,
                                                      }
                                                    : {}),
                                                  ...(isStage4Confirm
                                                    ? {
                                                        confirmedLoadingDate:
                                                          stage4LoadVal || null,
                                                      }
                                                    : {}),
                                                },
                                                "บันทึกร่างแล้ว"
                                              )
                                            }
                                            className="h-8 px-3 rounded-full text-xs text-slate-300 hover:text-white border border-[#4E4F50] hover:bg-[#3A3B3C] transition-colors cursor-pointer"
                                          >
                                            ร่าง
                                          </button>
                                        </div>
                                      </div>
                                    );
                                  })()}

                                {/* 3) FACTORY_CONFIRM_SLA (Stage 3: ยืนยันแผนเข้าคลัง Leadtime 7 วัน) */}
                                {step.config.kind === "FACTORY_CONFIRM_SLA" &&
                                  (() => {
                                    const mode =
                                      factoryModeByStep[step.id] ??
                                      (step.data.factoryDecision === "CONFIRMED"
                                        ? "CONFIRMED"
                                        : "ESTIMATE");
                                    const equipmentOpts =
                                      step.config.equipmentOptions ||
                                      DEFAULT_EQUIPMENT_OPTIONS;
                                    const ingredientOpts =
                                      step.config.ingredientOptions ||
                                      DEFAULT_INGREDIENT_OPTIONS;

                                    const estimateDateVal =
                                      estimateDateByStep[step.id] !== undefined
                                        ? estimateDateByStep[step.id]
                                        : step.data.estimatedReadyDate || "";

                                    const pendingReasonVal =
                                      pendingReasonByStep[step.id] !== undefined
                                        ? pendingReasonByStep[step.id]
                                        : step.data.pendingReason ??
                                          step.data.note ??
                                          "";

                                    const rows: PendingMaterialItem[] =
                                      pendingRowsByStep[step.id] !== undefined
                                        ? pendingRowsByStep[step.id]
                                        : step.data.pendingItems || [];

                                    const confirmDateVal =
                                      confirmDateByStep[step.id] !== undefined
                                        ? confirmDateByStep[step.id]
                                        : step.data.confirmedReadyDate ||
                                          step.data.estimatedReadyDate ||
                                          "";

                                    const setRows = (
                                      next: PendingMaterialItem[]
                                    ) =>
                                      setPendingRowsByStep((prev) => ({
                                        ...prev,
                                        [step.id]: next,
                                      }));

                                    const canSubmitEstimate =
                                      Boolean(estimateDateVal) &&
                                      (pendingReasonVal.trim().length > 0 ||
                                        rows.length > 0);

                                    return (
                                      <div className="mt-1 space-y-2.5">
                                        {(!canEditOwner || isFlowEnded) &&
                                          (step.data.estimatedReadyDate ||
                                            step.data.pendingReason ||
                                            (step.data.pendingItems &&
                                              step.data.pendingItems.length >
                                                0)) && (
                                            <div className="border-t border-[#3A3B3C] pt-2 space-y-1.5">
                                              {step.data.estimatedReadyDate && (
                                                <div className="inline-flex items-center gap-1.5 text-xs text-white font-medium">
                                                  <CalendarClock className="w-3.5 h-3.5 text-slate-300" />
                                                  <span>
                                                    Est.{" "}
                                                    {formatShortDate(
                                                      step.data
                                                        .estimatedReadyDate
                                                    )}
                                                  </span>
                                                </div>
                                              )}
                                              {step.data.pendingReason && (
                                                <div className="flex items-start gap-1.5 text-xs text-slate-300 whitespace-pre-wrap">
                                                  <StickyNote className="w-3 h-3 text-slate-500 shrink-0 mt-0.5" />
                                                  <span>
                                                    {step.data.pendingReason}
                                                  </span>
                                                </div>
                                              )}
                                              <WaitingListReadOnly
                                                items={
                                                  step.data.pendingItems || []
                                                }
                                                formatShortDate={
                                                  formatShortDate
                                                }
                                              />
                                            </div>
                                          )}

                                        {!isFlowEnded && canEditOwner && (
                                          <div className="space-y-3">
                                            <div className="flex items-center gap-4 border-b border-[#3A3B3C]">
                                              <button
                                                type="button"
                                                onClick={() =>
                                                  setFactoryModeByStep(
                                                    (prev) => ({
                                                      ...prev,
                                                      [step.id]: "ESTIMATE",
                                                    })
                                                  )
                                                }
                                                className={`pb-1.5 text-xs font-semibold border-b-2 -mb-px transition-colors cursor-pointer ${
                                                  mode === "ESTIMATE"
                                                    ? "border-white text-white"
                                                    : "border-transparent text-slate-400 hover:text-slate-200"
                                                }`}
                                              >
                                                Estimate
                                              </button>
                                              <button
                                                type="button"
                                                onClick={() =>
                                                  setFactoryModeByStep(
                                                    (prev) => ({
                                                      ...prev,
                                                      [step.id]: "CONFIRMED",
                                                    })
                                                  )
                                                }
                                                className={`pb-1.5 text-xs font-semibold border-b-2 -mb-px transition-colors cursor-pointer ${
                                                  mode === "CONFIRMED"
                                                    ? "border-white text-white"
                                                    : "border-transparent text-slate-400 hover:text-slate-200"
                                                }`}
                                              >
                                                Confirmed
                                              </button>
                                            </div>

                                            {mode === "ESTIMATE" ? (
                                              <div className="space-y-2.5">
                                                <div className="space-y-1">
                                                  <label className="flex items-center gap-1 text-[11px] font-medium text-slate-300">
                                                    <CalendarClock className="w-3 h-3 text-slate-400" />
                                                    วันคาดการณ์พร้อมเข้าคลัง{" "}
                                                    <span className="text-rose-500">
                                                      *
                                                    </span>
                                                  </label>
                                                  <CalendarDatePicker
                                                    ariaLabel="Estimate Ready Date"
                                                    placeholder="เลือกวันที่"
                                                    value={estimateDateVal}
                                                    onChange={(val) =>
                                                      setEstimateDateByStep(
                                                        (prev) => ({
                                                          ...prev,
                                                          [step.id]: val,
                                                        })
                                                      )
                                                    }
                                                  />
                                                </div>

                                                <textarea
                                                  rows={2}
                                                  value={pendingReasonVal}
                                                  onChange={(e) =>
                                                    setPendingReasonByStep(
                                                      (prev) => ({
                                                        ...prev,
                                                        [step.id]:
                                                          e.target.value,
                                                      })
                                                    )
                                                  }
                                                  placeholder="เหตุผลที่ยังไม่ยืนยันวัน (เช่น รอบรรจุภัณฑ์ / วัตถุดิบ)..."
                                                  className={
                                                    FLAT_TEXTAREA_CLASS
                                                  }
                                                />

                                                <WaitingListEditor
                                                  rows={rows}
                                                  onChange={setRows}
                                                  equipmentOptions={
                                                    equipmentOpts
                                                  }
                                                  ingredientOptions={
                                                    ingredientOpts
                                                  }
                                                />

                                                <button
                                                  type="button"
                                                  disabled={
                                                    isBusy || !canSubmitEstimate
                                                  }
                                                  onClick={() =>
                                                    void runStepMutation(
                                                      {
                                                        stepId: step.id,
                                                        action:
                                                          "FACTORY_PENDING",
                                                        estimatedReadyDate:
                                                          estimateDateVal,
                                                        pendingReason:
                                                          pendingReasonVal,
                                                        pendingItems: rows,
                                                        note: pendingReasonVal,
                                                      },
                                                      "บันทึกวันคาดการณ์เรียบร้อยแล้ว"
                                                    )
                                                  }
                                                  className={`h-8 px-4 rounded-full text-xs font-semibold disabled:opacity-40 inline-flex items-center gap-1.5 cursor-pointer ${stepActionBtnCls}`}
                                                >
                                                  {isBusy && (
                                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                                  )}
                                                  บันทึก Estimate
                                                </button>
                                              </div>
                                            ) : (
                                              <div className="space-y-2.5">
                                                <div className="space-y-1">
                                                  <label className="flex items-center gap-1 text-[11px] font-medium text-slate-300">
                                                    <Package className="w-3 h-3 text-slate-400" />
                                                    วันยืนยันพร้อมเข้าคลัง{" "}
                                                    <span className="text-rose-500">
                                                      *
                                                    </span>
                                                  </label>
                                                  <CalendarDatePicker
                                                    ariaLabel="Confirmed Ready Date"
                                                    placeholder="เลือกวันที่"
                                                    value={confirmDateVal}
                                                    onChange={(val) =>
                                                      setConfirmDateByStep(
                                                        (prev) => ({
                                                          ...prev,
                                                          [step.id]: val,
                                                        })
                                                      )
                                                    }
                                                  />
                                                </div>

                                                <textarea
                                                  rows={2}
                                                  value={noteVal}
                                                  onChange={(e) =>
                                                    setNoteByStep((prev) => ({
                                                      ...prev,
                                                      [step.id]: e.target.value,
                                                    }))
                                                  }
                                                  placeholder="หมายเหตุโรงงาน (ถ้ามี)..."
                                                  className={
                                                    FLAT_TEXTAREA_CLASS
                                                  }
                                                />

                                                <button
                                                  type="button"
                                                  disabled={
                                                    isBusy || !confirmDateVal
                                                  }
                                                  onClick={() =>
                                                    void runStepMutation(
                                                      {
                                                        stepId: step.id,
                                                        action:
                                                          "FACTORY_CONFIRM",
                                                        confirmedReadyDate:
                                                          confirmDateVal,
                                                        pendingItems:
                                                          step.data
                                                            .pendingItems,
                                                        note: noteVal,
                                                      },
                                                      "ยืนยันวันพร้อมเข้าคลังและแจ้งเตือนฝ่ายขายแล้ว"
                                                    )
                                                  }
                                                  className={`h-8 px-4 rounded-full text-xs font-semibold disabled:opacity-40 inline-flex items-center gap-1.5 cursor-pointer ${stepActionBtnCls}`}
                                                >
                                                  {isBusy ? (
                                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                                  ) : (
                                                    <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                                                  )}
                                                  ยืนยันวันเข้าคลัง
                                                </button>
                                              </div>
                                            )}
                                          </div>
                                        )}
                                      </div>
                                    );
                                  })()}
                              </>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* ===== ZONE 2: ROUND-BY-ROUND CHANGES + TERMINAL WON/LOST ===== */}
        {postponeStep &&
          (() => {
            const isPostponeUnlocked = arePriorMandatoryStepsComplete(
              engineSteps,
              postponeStep.order
            );
            const isPostponeLocked =
              postponeStep.status === "LOCKED" || !isPostponeUnlocked;

            const canSaleAct = Boolean(
              canManageSaleFlow &&
                (data.canStartFlow ||
                  canActorEditStepOwner(flowActor, {
                    ownerDepartmentId: postponeStep.ownerDepartmentId,
                    ownerDepartmentName: postponeStep.ownerDepartmentName,
                  }))
            );
            const isFactoryActor = actorMatchesDepartment(
              flowActor,
              postponeStep.config.factoryDepartmentId ??
                factoryStep?.ownerDepartmentId,
              postponeStep.config.factoryDeptName ||
                factoryStep?.ownerDepartmentName ||
                "Factory"
            );
            const warehouseStepRef = flow.steps.find(
              (s) => s.code === "WAREHOUSE_PLAN"
            );
            const isWarehouseActor = actorMatchesDepartment(
              flowActor,
              postponeStep.config.warehouseDepartmentId ??
                warehouseStepRef?.ownerDepartmentId,
              postponeStep.config.warehouseDeptName ||
                warehouseStepRef?.ownerDepartmentName ||
                "Warehouse"
            );
            const step4Ref = linearSteps[linearSteps.length - 1];
            const ownsSaleDept = ownsExportDept && canSaleAct;
            const ownsOpsDept = ownsFactoryDept || ownsWarehouseDept;

            const isOpsActor = isFactoryActor || isWarehouseActor;
            const ownDepartmentSide: "SALE" | "OPS" | "BOTH" =
              ownsSaleDept && !ownsOpsDept
                ? "SALE"
                : ownsOpsDept && !ownsSaleDept
                ? "OPS"
                : canSaleAct && !isOpsActor
                ? "SALE"
                : isOpsActor && !canSaleAct
                ? "OPS"
                : "BOTH";

            return (
              <DealProgressLinearPostpone
                step={postponeStep}
                isLocked={isPostponeLocked}
                isFlowEnded={isFlowEnded}
                expandAll={expandAll}
                flowStatus={flow.status}
                flowClosedAt={flow.closedAt}
                flowClosedByName={flow.closedByName}
                flowCloseReason={flow.closeReason}
                step4CompletedAt={step4Ref?.completedAt ?? null}
                isBusy={busyStepId === postponeStep.id}
                canSaleAct={canSaleAct}
                isOpsActor={isOpsActor}
                ownDepartmentSide={ownDepartmentSide}
                ownsSaleDept={ownsSaleDept}
                ownsOpsDept={ownsOpsDept}
                equipmentOptions={
                  factoryStep?.config.equipmentOptions ||
                  DEFAULT_EQUIPMENT_OPTIONS
                }
                ingredientOptions={
                  factoryStep?.config.ingredientOptions ||
                  DEFAULT_INGREDIENT_OPTIONS
                }
                hasUnackedFactoryDate={hasUnackedFactoryDate}
                externalSignal={linearPostponeSignal}
                onNavigateToSaleDeal={onNavigateToSaleDeal}
                runStepMutation={runStepMutation}
                formatShortDate={formatShortDate}
                formatCompactDate={formatCompactDate}
                formatDateTime={formatDateTime}
                formatLeftRailDate={formatLeftRailDate}
              />
            );
          })()}

        {/* Earlier Archived Closed Cycles */}
        {flow.closedHistory.length > 0 && (
          <div className="pt-1">
            <button
              type="button"
              onClick={() => setShowClosedHistory((prev) => !prev)}
              className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500 hover:text-slate-200 cursor-pointer"
            >
              <History className="w-3 h-3" />
              <span>รอบที่ปิดก่อนหน้า ({flow.closedHistory.length})</span>
              {showClosedHistory ? (
                <ChevronUp className="w-3 h-3" />
              ) : (
                <ChevronDown className="w-3 h-3" />
              )}
            </button>
            {showClosedHistory && (
              <div className="mt-2 space-y-2 pl-3 border-l border-[#3A3B3C] text-xs">
                {[...flow.closedHistory].reverse().map((cycle) => (
                  <div key={cycle.cycleNumber} className="space-y-0.5">
                    <div className="text-slate-300 font-medium">
                      รอบ #{cycle.cycleNumber} · {cycle.completedSteps}/
                      {cycle.totalSteps}
                    </div>
                    <div className="text-slate-400 whitespace-pre-wrap">
                      {cycle.closeReason}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {cycle.closedByName || "Export"} ·{" "}
                      {formatDateTime(cycle.closedAt)}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* ===== STICKY BOTTOM BAR: KEY MILESTONE DATES ===== */}
      <div className="shrink-0 border-t border-[#3A3B3C] bg-[#252728] px-3 py-2.5">
        <div className="flex items-center gap-2">
          <div className="flex-1 min-w-0 grid grid-cols-3 divide-x divide-[#3A3B3C]">
            {/* 1) ลูกค้าต้องการโหลด */}
            <div className="pr-2.5 min-w-0 flex items-center gap-2">
              <span className="w-6 h-6 rounded-lg bg-[#3A3B3C] border border-[#4E4F50] text-white flex items-center justify-center shrink-0">
                <Truck className="w-3.5 h-3.5" />
              </span>
              <div className="min-w-0 flex-1">
                <div
                  className="text-[10px] font-medium text-slate-400 truncate"
                  title="ลูกค้าต้องการโหลด"
                >
                  ลูกค้าต้องการโหลด
                </div>
                <span
                  className={`text-xs font-semibold tabular-nums truncate block ${
                    desiredLoadDisplay.isEmpty
                      ? "text-slate-500 font-normal"
                      : "text-white"
                  }`}
                >
                  {desiredLoadDisplay.value}
                </span>
              </div>
            </div>

            {/* 2) โรงงานแจ้งสินค้าเข้า (ล่าสุด) */}
            <div className="px-2.5 min-w-0 flex items-center gap-2">
              <span className="w-6 h-6 rounded-lg bg-[#3A3B3C] border border-[#4E4F50] text-white flex items-center justify-center shrink-0">
                <PackageCheck className="w-3.5 h-3.5" />
              </span>
              <div className="min-w-0 flex-1">
                <div
                  className="text-[10px] font-medium text-slate-400 truncate"
                  title="โรงงานแจ้งสินค้าเข้า (ล่าสุด)"
                >
                  โรงงานแจ้งสินค้าเข้า (ล่าสุด)
                </div>
                <span
                  className={`text-xs font-semibold tabular-nums truncate block ${
                    factoryConfirmDisplay.isEmpty
                      ? "text-slate-500 font-normal"
                      : factoryConfirmDisplay.isEstimate
                      ? "text-slate-300"
                      : "text-white"
                  }`}
                >
                  {factoryConfirmDisplay.value}
                </span>
              </div>
            </div>

            {/* 3) ลูกค้า confirm โหลด (ล่าสุด) */}
            <div className="pl-2.5 min-w-0 flex items-center gap-2">
              <span className="w-6 h-6 rounded-lg bg-[#3A3B3C] border border-[#4E4F50] text-white flex items-center justify-center shrink-0">
                <CalendarCheck2 className="w-3.5 h-3.5" />
              </span>
              <div className="min-w-0 flex-1">
                <div
                  className="text-[10px] font-medium text-slate-400 truncate"
                  title="ลูกค้า confirm โหลด (ล่าสุด)"
                >
                  ลูกค้า confirm โหลด (ล่าสุด)
                </div>
                {customerConfirmLoadDisplay.tone === "empty" &&
                saleConfirmStep &&
                saleConfirmStep.status === "COMPLETED" &&
                !isFlowEnded &&
                canActorEditProgressStep(
                  flowActor,
                  {
                    code: saleConfirmStep.code,
                    ownerDepartmentId: saleConfirmStep.ownerDepartmentId,
                    ownerDepartmentName: saleConfirmStep.ownerDepartmentName,
                    config: saleConfirmStep.config,
                  },
                  dealOwnerContext
                ) ? (
                  <button
                    type="button"
                    onClick={() => {
                      setExpandedStepOverrides((prev) => ({
                        ...prev,
                        [saleConfirmStep.id]: true,
                      }));
                      setStage4LoadDateByStep((prev) => ({
                        ...prev,
                        [saleConfirmStep.id]:
                          prev[saleConfirmStep.id] ??
                          saleConfirmStep.data.confirmedLoadingDate ??
                          "",
                      }));
                      setEditingStage4LoadStepId(saleConfirmStep.id);
                      document
                        .getElementById(`progress-step-${saleConfirmStep.id}`)
                        ?.scrollIntoView({ behavior: "smooth", block: "center" });
                    }}
                    className="text-xs font-semibold text-[#C7F33C] hover:underline truncate block text-left cursor-pointer"
                  >
                    + ระบุวันโหลด
                  </button>
                ) : (
                  <span
                    className={`text-xs font-semibold tabular-nums truncate block ${
                      customerConfirmLoadDisplay.tone === "empty"
                        ? "text-slate-500 font-normal"
                        : customerConfirmLoadDisplay.tone === "danger"
                        ? "text-red-400"
                        : customerConfirmLoadDisplay.tone === "muted"
                        ? "text-slate-300"
                        : "text-[#C7F33C]"
                    }`}
                  >
                    {customerConfirmLoadDisplay.value}
                  </span>
                )}
              </div>
            </div>
          </div>

          {hasUnackedFactoryDate &&
            data.canStartFlow &&
            !isFlowEnded &&
            onNavigateToSaleDeal && (
              <button
                type="button"
                onClick={onNavigateToSaleDeal}
                className="w-6 h-6 rounded-full bg-[#C7F33C] text-[#1C1C1D] hover:bg-[#b8e234] flex items-center justify-center shrink-0 cursor-pointer"
                title="กดรับทราบวันใน Sale Deal"
                aria-label="Acknowledge ready date in Sale Deal"
              >
                <ArrowRight className="w-3 h-3" />
              </button>
            )}
        </div>
      </div>
    </div>
  );
}
