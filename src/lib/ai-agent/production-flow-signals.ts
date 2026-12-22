import {
  formatBangkokDueDateDisplay,
  parseDueDateString,
} from "@/lib/business-days";
import {
  isFactoryDepartmentName,
  isWarehouseDepartmentName,
  type PostponeRoundItem,
  type ProgressBoardBucket,
  type ProgressStepData,
} from "@/lib/progress/flow-types";

export type ProductionWaitingParty = "SALE" | "WAREHOUSE" | "FACTORY" | "NONE";

export type ProductionActionTrigger =
  | "NOTIFY_CUSTOMER_READY_DATE"
  | "NOTIFY_CUSTOMER_FACTORY_DELAY"
  | "NOTIFY_CUSTOMER_RESCHEDULED"
  | "WAITING_WAREHOUSE"
  | "WAITING_FACTORY"
  | "SALE_OPEN_RESERVE_BOOKING"
  | "CUSTOMER_POSTPONE_SIGNAL";

export interface ProductionFlowSignalDTO {
  hasActiveFlow: boolean;
  boardBucket: ProgressBoardBucket | null;
  currentStepCode: string | null;
  currentStepTitle: string | null;
  waitingOn: ProductionWaitingParty;
  /** Compact plain-English status for AI Manager metadata row */
  statusLabel: string;
  /** Real Factory/Warehouse date, material, or schedule detail from DealProgressStep.dataJson */
  detailHint: string | null;
  slaOverdue: boolean;
  slaDueDateIso: string | null;
  confirmedReadyDateIso: string | null;
  estimatedReadyDateIso: string | null;
  pendingReason: string | null;
  pendingMaterialNames: string[];
  actionTrigger: ProductionActionTrigger | null;
  /** True when Warehouse/Factory holds the current step so AI avoids pushing Sale to nag customer */
  blockedByInternalOps: boolean;
}

export interface RawProgressStepInput {
  order: number;
  code: string;
  title: string;
  status: string;
  boardBucket?: string | null;
  slaDueAt?: Date | string | null;
  ownerDepartmentName?: string | null;
  dataJson?: unknown;
}

export interface ExtractProductionFlowSignalInput {
  progressBoardBucket?: string | null;
  progressCurrentStepTitle?: string | null;
  progressSlaDueAt?: Date | string | null;
  factoryConfirmedReadyDate?: Date | string | null;
  factoryReadyDateAcknowledgedAt?: Date | string | null;
  goodsLoadingDate?: Date | string | null;
  flowStatus?: string | null;
  steps?: RawProgressStepInput[] | null;
  /** Used ONLY to detect customer-to-Ops signals (confirmed deposit/order or postpone request) */
  recentContextText?: string | null;
  now?: Date;
}

function asStepData(raw: unknown): ProgressStepData {
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    return raw as ProgressStepData;
  }
  return {};
}

function toIsoDateOnly(val: Date | string | null | undefined): string | null {
  if (!val) return null;
  if (typeof val === "string") {
    const clean = val.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) return clean;
    const parsed = new Date(clean);
    if (Number.isNaN(parsed.getTime())) return null;
    return parsed.toISOString().slice(0, 10);
  }
  if (Number.isNaN(val.getTime())) return null;
  return val.toISOString().slice(0, 10);
}

function formatShortDateLabel(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const parsed = parseDueDateString(iso);
  if (!parsed) return iso;
  return formatBangkokDueDateDisplay(parsed);
}

function parsePendingMaterials(data: ProgressStepData): string[] {
  if (!Array.isArray(data.pendingItems)) return [];
  return data.pendingItems
    .filter((item) => item && !item.received && typeof item.itemName === "string")
    .map((item) => item.itemName.trim())
    .filter(Boolean)
    .slice(0, 3);
}

function findLatestUnresolvedRound(
  steps: RawProgressStepInput[]
): PostponeRoundItem | null {
  const postponeStep = steps.find(
    (s) => s.code === "CUSTOMER_POSTPONE" || s.code.includes("POSTPONE")
  );
  if (!postponeStep) return null;
  const data = asStepData(postponeStep.dataJson);
  const rounds = Array.isArray(data.postponeRounds) ? data.postponeRounds : [];
  for (let i = rounds.length - 1; i >= 0; i -= 1) {
    const r = rounds[i];
    if (r && !r.isResolved) return r;
  }
  return null;
}

/**
 * Conservative detector for confirmed order/deposit ready to start Production Flow.
 * Explicitly excludes waiting/chasing language ("รอโอนมัดจำ", "ติดตามมัดจำ", "waiting for deposit")
 * so we never fire false positives on unpaid deals.
 */
export function hasConfirmedProductionStartSignal(text: string | null | undefined): boolean {
  const clean = (text || "").trim();
  if (!clean) return false;
  if (
    /(?:รอโอน|รอชำระ|รอการชำระ|ติดตาม(?:การ)?(?:ชำระ|มัดจำ|โอน)|ยังไม่ได้โอน|waiting\s+for\s+(?:the\s+)?(?:deposit|payment)|pending\s+(?:deposit|payment)|follow(?:ing)?\s+up\s+(?:on\s+)?(?:the\s+)?(?:deposit|payment))/i.test(
      clean
    )
  ) {
    return false;
  }
  return /(?:โอนมัดจำแล้ว|ชำระมัดจำ(?:เรียบร้อย)?แล้ว|ลูกค้าโอน(?:เงิน)?(?:มัดจำ)?แล้ว|ได้รับ(?:เงิน)?มัดจำแล้ว|คอนเฟิร์มผลิตแล้ว|เริ่มผลิตได้เลย|deposit\s+(?:paid|received|transferred)|payment\s+(?:received|confirmed)|ready\s+to\s+start\s+production)/i.test(
    clean
  );
}

/**
 * Conservative detector for customer requests to postpone/reschedule loading on an active flow.
 */
export function hasCustomerPostponeSignal(text: string | null | undefined): boolean {
  const clean = (text || "").trim();
  if (!clean) return false;
  return /(?:ขอเลื่อน(?:วัน)?โหลด|เลื่อน(?:วัน)?โหลดตู้|เลื่อนกำหนดส่ง|เปลี่ยนวันโหลด|postpone\s+(?:the\s+)?(?:loading|shipment|delivery)|reschedule\s+(?:the\s+)?(?:loading|shipment)|delay\s+(?:the\s+)?(?:loading|shipment))/i.test(
    clean
  );
}

/**
 * Pure deterministic extractor turning real Sale / Warehouse / Factory Production Flow state
 * into structured AI Manager status, bottleneck visibility, and closed-loop triggers.
 */
export function extractProductionFlowSignal(
  input: ExtractProductionFlowSignalInput
): ProductionFlowSignalDTO | null {
  const nowMs = (input.now ?? new Date()).getTime();
  const steps = (input.steps ?? []).slice().sort((a, b) => a.order - b.order);
  const hasActiveFlow = input.flowStatus === "ACTIVE" && steps.length > 0;
  const rawBucket = (input.progressBoardBucket || null) as ProgressBoardBucket | null;

  if (!hasActiveFlow) {
    // No active Production Flow yet: check if customer confirmed deposit/production so Sale should open Reserve Booking
    if (hasConfirmedProductionStartSignal(input.recentContextText)) {
      return {
        hasActiveFlow: false,
        boardBucket: null,
        currentStepCode: null,
        currentStepTitle: null,
        waitingOn: "SALE",
        statusLabel: "Ready for Production Flow",
        detailHint: "Deposit / order confirmed — open Reserve Booking for Warehouse & Factory",
        slaOverdue: false,
        slaDueDateIso: null,
        confirmedReadyDateIso: null,
        estimatedReadyDateIso: null,
        pendingReason: null,
        pendingMaterialNames: [],
        actionTrigger: "SALE_OPEN_RESERVE_BOOKING",
        blockedByInternalOps: false,
      };
    }
    return null;
  }

  if (rawBucket === "COMPLETED") {
    return null;
  }

  const slaDueDateIso = toIsoDateOnly(input.progressSlaDueAt);
  const slaOverdue = Boolean(
    input.progressSlaDueAt && new Date(input.progressSlaDueAt).getTime() < nowMs
  );

  const factoryStep = steps.find(
    (s) => s.code === "FACTORY_CONFIRM" || isFactoryDepartmentName(s.ownerDepartmentName)
  );
  const factoryData = factoryStep ? asStepData(factoryStep.dataJson) : {};
  const confirmedReadyDateIso =
    toIsoDateOnly(factoryData.confirmedReadyDate) ||
    toIsoDateOnly(input.factoryConfirmedReadyDate);
  const estimatedReadyDateIso = toIsoDateOnly(factoryData.estimatedReadyDate);
  const pendingReason = factoryData.pendingReason?.trim() || null;
  const pendingMaterialNames = parsePendingMaterials(factoryData);

  const activeStep =
    steps.find((s) => s.status === "ACTIVE" || s.status === "PENDING") ?? null;
  const currentStepCode = activeStep?.code ?? null;
  const currentStepTitle =
    activeStep?.title || input.progressCurrentStepTitle || null;

  // 1. Check active post-confirmation Postpone / Factory Delay loop FIRST (highest operational priority)
  const unresolvedRound = findLatestUnresolvedRound(steps);
  if (unresolvedRound) {
    const branch = unresolvedRound.branch ?? "CUSTOMER";
    if (branch === "FACTORY") {
      if (unresolvedRound.factoryDelayStage === "AWAITING_EXPORT") {
        const revisedReadyIso =
          toIsoDateOnly(unresolvedRound.confirmedReadyDate) || confirmedReadyDateIso;
        const revisedLabel = formatShortDateLabel(revisedReadyIso);
        return {
          hasActiveFlow: true,
          boardBucket: rawBucket ?? "POSTPONED",
          currentStepCode: "CUSTOMER_POSTPONE",
          currentStepTitle: currentStepTitle || "เปลี่ยนแปลงแผน",
          waitingOn: "SALE",
          statusLabel: "Your turn · Re-confirm delayed date",
          detailHint: revisedLabel
            ? `Factory revised ready date: ${revisedLabel}`
            : unresolvedRound.reason || "Factory confirmed revised ready date",
          slaOverdue,
          slaDueDateIso,
          confirmedReadyDateIso: revisedReadyIso,
          estimatedReadyDateIso: toIsoDateOnly(unresolvedRound.estimatedReadyDate),
          pendingReason: unresolvedRound.reason || null,
          pendingMaterialNames: parsePendingMaterials({
            pendingItems: unresolvedRound.pendingItems,
          }),
          actionTrigger: "NOTIFY_CUSTOMER_READY_DATE",
          blockedByInternalOps: false,
        };
      }

      const roundMats = parsePendingMaterials({
        pendingItems: unresolvedRound.pendingItems,
      });
      const estIso = toIsoDateOnly(unresolvedRound.estimatedReadyDate);
      const estLabel = formatShortDateLabel(estIso);
      const detailParts = [
        estLabel ? `Est. ${estLabel}` : null,
        roundMats.length > 0
          ? `Waiting: ${roundMats.join(", ")}`
          : unresolvedRound.reason || null,
      ].filter(Boolean);

      return {
        hasActiveFlow: true,
        boardBucket: rawBucket ?? "POSTPONED",
        currentStepCode: "CUSTOMER_POSTPONE",
        currentStepTitle: currentStepTitle || "เปลี่ยนแปลงแผน",
        waitingOn: "FACTORY",
        statusLabel: slaOverdue
          ? "Waiting on Factory · Delay (SLA overdue)"
          : "Waiting on Factory · Production delay",
        detailHint: detailParts.join(" · ") || null,
        slaOverdue,
        slaDueDateIso,
        confirmedReadyDateIso,
        estimatedReadyDateIso: estIso,
        pendingReason: unresolvedRound.reason || null,
        pendingMaterialNames: roundMats,
        actionTrigger: "NOTIFY_CUSTOMER_FACTORY_DELAY",
        blockedByInternalOps: true,
      };
    }

    // Customer Postponement branch: did Factory/Warehouse already respond so Sale can confirm back?
    const stockInIso = toIsoDateOnly(unresolvedRound.warehouseStockInDate);
    if (stockInIso || unresolvedRound.factoryChoice) {
      const stockLabel = formatShortDateLabel(stockInIso);
      const detail =
        unresolvedRound.factoryChoice === "CANNOT_POSTPONE"
          ? `Factory cannot postpone${unresolvedRound.factoryNote ? ` · ${unresolvedRound.factoryNote}` : ""}`
          : stockLabel
            ? `Warehouse stock-in: ${stockLabel}`
            : "Factory accepted new schedule";
      return {
        hasActiveFlow: true,
        boardBucket: rawBucket ?? "POSTPONED",
        currentStepCode: "CUSTOMER_POSTPONE",
        currentStepTitle: currentStepTitle || "เปลี่ยนแปลงแผน",
        waitingOn: "SALE",
        statusLabel: "Your turn · Confirm new schedule",
        detailHint: detail,
        slaOverdue,
        slaDueDateIso,
        confirmedReadyDateIso: stockInIso || confirmedReadyDateIso,
        estimatedReadyDateIso,
        pendingReason: unresolvedRound.factoryNote || unresolvedRound.warehouseNote || null,
        pendingMaterialNames: [],
        actionTrigger: "NOTIFY_CUSTOMER_RESCHEDULED",
        blockedByInternalOps: false,
      };
    }

    // Customer postponement submitted, waiting on Factory / Warehouse response
    return {
      hasActiveFlow: true,
      boardBucket: rawBucket ?? "POSTPONED",
      currentStepCode: "CUSTOMER_POSTPONE",
      currentStepTitle: currentStepTitle || "เปลี่ยนแปลงแผน",
      waitingOn: "FACTORY",
      statusLabel: "Waiting on Factory/Warehouse · Reschedule",
      detailHint: unresolvedRound.newLoadingDate
        ? `Requested loading: ${formatShortDateLabel(unresolvedRound.newLoadingDate)}`
        : unresolvedRound.reason || null,
      slaOverdue,
      slaDueDateIso,
      confirmedReadyDateIso,
      estimatedReadyDateIso,
      pendingReason: unresolvedRound.reason || null,
      pendingMaterialNames: [],
      actionTrigger: "WAITING_FACTORY",
      blockedByInternalOps: true,
    };
  }

  // 2. Sale's turn to acknowledge & notify customer after Factory confirmed ready date (Stage 4)
  const saleConfirmPending =
    currentStepCode === "SALE_CONFIRM_LOADING" ||
    Boolean(confirmedReadyDateIso && !input.factoryReadyDateAcknowledgedAt && rawBucket === "READY_CONFIRMED");

  if (saleConfirmPending) {
    const readyLabel = formatShortDateLabel(confirmedReadyDateIso);
    return {
      hasActiveFlow: true,
      boardBucket: rawBucket ?? "READY_CONFIRMED",
      currentStepCode: currentStepCode || "SALE_CONFIRM_LOADING",
      currentStepTitle: currentStepTitle || "รับทราบและแจ้งลูกค้า",
      waitingOn: "SALE",
      statusLabel: "Your turn · Notify customer (Ready)",
      detailHint: readyLabel
        ? `Factory ready: ${readyLabel}`
        : "Factory confirmed ready date — notify customer",
      slaOverdue,
      slaDueDateIso,
      confirmedReadyDateIso,
      estimatedReadyDateIso,
      pendingReason: null,
      pendingMaterialNames: [],
      actionTrigger: "NOTIFY_CUSTOMER_READY_DATE",
      blockedByInternalOps: false,
    };
  }

  // 3. Pending Materials at Stage 3 (Factory)
  if (rawBucket === "PENDING_MATERIAL" || factoryData.factoryDecision === "PENDING") {
    const estLabel = formatShortDateLabel(estimatedReadyDateIso);
    const detailParts = [
      estLabel ? `Est. ${estLabel}` : null,
      pendingMaterialNames.length > 0
        ? `Waiting: ${pendingMaterialNames.join(", ")}`
        : pendingReason,
    ].filter(Boolean);

    return {
      hasActiveFlow: true,
      boardBucket: "PENDING_MATERIAL",
      currentStepCode: currentStepCode || "FACTORY_CONFIRM",
      currentStepTitle: currentStepTitle || "ยืนยันแผนเข้าคลัง",
      waitingOn: "FACTORY",
      statusLabel: slaOverdue
        ? "Waiting on Factory · Pending Materials (SLA overdue)"
        : "Waiting on Factory · Pending Materials",
      detailHint: detailParts.join(" · ") || null,
      slaOverdue,
      slaDueDateIso,
      confirmedReadyDateIso,
      estimatedReadyDateIso,
      pendingReason,
      pendingMaterialNames,
      actionTrigger: "NOTIFY_CUSTOMER_FACTORY_DELAY",
      blockedByInternalOps: true,
    };
  }

  // 4. Waiting on Warehouse (Stage 2)
  if (
    currentStepCode === "WAREHOUSE_PLAN" ||
    rawBucket === "WAITING_PLAN" ||
    isWarehouseDepartmentName(activeStep?.ownerDepartmentName)
  ) {
    return {
      hasActiveFlow: true,
      boardBucket: rawBucket ?? "WAITING_PLAN",
      currentStepCode: currentStepCode || "WAREHOUSE_PLAN",
      currentStepTitle: currentStepTitle || "ลงแผนผลิตสินค้า",
      waitingOn: "WAREHOUSE",
      statusLabel: slaOverdue
        ? "Waiting on Warehouse (SLA overdue)"
        : "Waiting on Warehouse · Production plan",
      detailHint: slaDueDateIso ? `SLA due ${formatShortDateLabel(slaDueDateIso)}` : null,
      slaOverdue,
      slaDueDateIso,
      confirmedReadyDateIso,
      estimatedReadyDateIso,
      pendingReason: null,
      pendingMaterialNames: [],
      actionTrigger: "WAITING_WAREHOUSE",
      blockedByInternalOps: true,
    };
  }

  // 5. Waiting on Factory (Stage 3)
  if (
    currentStepCode === "FACTORY_CONFIRM" ||
    rawBucket === "WAITING_FACTORY" ||
    isFactoryDepartmentName(activeStep?.ownerDepartmentName)
  ) {
    return {
      hasActiveFlow: true,
      boardBucket: rawBucket ?? "WAITING_FACTORY",
      currentStepCode: currentStepCode || "FACTORY_CONFIRM",
      currentStepTitle: currentStepTitle || "ยืนยันแผนเข้าคลัง",
      waitingOn: "FACTORY",
      statusLabel: slaOverdue
        ? "Waiting on Factory (SLA overdue)"
        : "Waiting on Factory · Ready date",
      detailHint: slaDueDateIso ? `SLA due ${formatShortDateLabel(slaDueDateIso)}` : null,
      slaOverdue,
      slaDueDateIso,
      confirmedReadyDateIso,
      estimatedReadyDateIso,
      pendingReason: null,
      pendingMaterialNames: [],
      actionTrigger: "WAITING_FACTORY",
      blockedByInternalOps: true,
    };
  }

  // 6. Stage 1 Sale Reserve Booking
  if (currentStepCode === "RESERVE_BOOKING") {
    return {
      hasActiveFlow: true,
      boardBucket: rawBucket ?? "NOT_STARTED",
      currentStepCode: "RESERVE_BOOKING",
      currentStepTitle: currentStepTitle || "เปิดใบจอง",
      waitingOn: "SALE",
      statusLabel: "Your turn · Open Reserve Booking",
      detailHint: "Complete Reserve Booking to hand off to Warehouse",
      slaOverdue,
      slaDueDateIso,
      confirmedReadyDateIso,
      estimatedReadyDateIso,
      pendingReason: null,
      pendingMaterialNames: [],
      actionTrigger: "SALE_OPEN_RESERVE_BOOKING",
      blockedByInternalOps: false,
    };
  }

  // 7. Customer postpone request detected while flow is active (e.g. after confirmation)
  if (hasCustomerPostponeSignal(input.recentContextText)) {
    return {
      hasActiveFlow: true,
      boardBucket: rawBucket,
      currentStepCode,
      currentStepTitle,
      waitingOn: "SALE",
      statusLabel: "Customer requested schedule change",
      detailHint: "Update Production Flow so Warehouse & Factory adjust schedule",
      slaOverdue,
      slaDueDateIso,
      confirmedReadyDateIso,
      estimatedReadyDateIso,
      pendingReason: null,
      pendingMaterialNames: [],
      actionTrigger: "CUSTOMER_POSTPONE_SIGNAL",
      blockedByInternalOps: false,
    };
  }

  // Fallback for active confirmed flow with loading date
  const loadingIso = toIsoDateOnly(input.goodsLoadingDate);
  const readyLabel = formatShortDateLabel(loadingIso || confirmedReadyDateIso);
  return {
    hasActiveFlow: true,
    boardBucket: rawBucket,
    currentStepCode,
    currentStepTitle,
    waitingOn: "NONE",
    statusLabel: readyLabel ? `Production confirmed · ${readyLabel}` : "Production Flow active",
    detailHint: null,
    slaOverdue,
    slaDueDateIso,
    confirmedReadyDateIso,
    estimatedReadyDateIso,
    pendingReason: null,
    pendingMaterialNames: [],
    actionTrigger: null,
    blockedByInternalOps: false,
  };
}

/**
 * Formats rich Sale / Warehouse / Factory Production Flow details for Gemini prompts
 * so AI drafts cite real Factory ready dates, pending material items/ETAs, and postpone rounds.
 */
export function formatProductionFlowForAiPrompt(params: {
  flowStatus?: string | null;
  steps?: RawProgressStepInput[] | null;
  factoryConfirmedReadyDate?: Date | string | null;
  goodsLoadingDate?: Date | string | null;
}): string {
  const steps = (params.steps ?? []).slice().sort((a, b) => a.order - b.order);
  if (!params.flowStatus || steps.length === 0) {
    return "ยังไม่เริ่ม Production Flow";
  }

  const header = `สถานะ ${params.flowStatus}: ` +
    steps
      .map(
        (s) =>
          `${s.order}.${s.title}${s.ownerDepartmentName ? `(${s.ownerDepartmentName})` : ""}[${s.status}]`
      )
      .join(" -> ");

  const details: string[] = [header];

  for (const step of steps) {
    const data = asStepData(step.dataJson);
    if (step.code === "WAREHOUSE_PLAN" && data.codeName) {
      details.push(`- Warehouse Code Name: ${data.codeName}`);
    }
    if (step.code === "FACTORY_CONFIRM") {
      if (data.confirmedReadyDate) {
        details.push(
          `- Factory ยืนยันวันสินค้าเข้าคลัง (Confirmed Ready): ${formatShortDateLabel(data.confirmedReadyDate)}`
        );
      } else if (data.factoryDecision === "PENDING") {
        const mats = parsePendingMaterials(data);
        details.push(
          `- Factory รอวัตถุดิบ/บรรจุภัณฑ์ (Pending Materials): คาดว่าเสร็จ ${formatShortDateLabel(data.estimatedReadyDate) || "ยังไม่ระบุ"}${mats.length > 0 ? ` | รายการที่รอ: ${mats.join(", ")}` : ""}${data.pendingReason ? ` | เหตุผล: ${data.pendingReason}` : ""}`
        );
      }
    }
    if (step.code === "SALE_CONFIRM_LOADING" && data.confirmedLoadingDate) {
      details.push(
        `- วันโหลดตู้ที่ยืนยันกับลูกค้า: ${formatShortDateLabel(data.confirmedLoadingDate)}`
      );
    }
    if (Array.isArray(data.postponeRounds) && data.postponeRounds.length > 0) {
      const latest = data.postponeRounds[data.postponeRounds.length - 1];
      if (latest) {
        const branchLabel = latest.branch === "FACTORY" ? "Factory Delay" : "Customer Postpone";
        const extra = [
          latest.newLoadingDate ? `ขอเลื่อนโหลด: ${formatShortDateLabel(latest.newLoadingDate)}` : null,
          latest.estimatedReadyDate ? `คาดว่าเสร็จ: ${formatShortDateLabel(latest.estimatedReadyDate)}` : null,
          latest.confirmedReadyDate ? `Factory ยืนยันวันใหม่: ${formatShortDateLabel(latest.confirmedReadyDate)}` : null,
          latest.warehouseStockInDate ? `Warehouse เข้าคลังใหม่: ${formatShortDateLabel(latest.warehouseStockInDate)}` : null,
          latest.factoryChoice ? `ผลจาก Factory: ${latest.factoryChoice}` : null,
          latest.reason ? `เหตุผล: ${latest.reason}` : null,
        ].filter(Boolean);
        details.push(
          `- เปลี่ยนแปลงแผนรอบล่าสุด (${branchLabel}${latest.isResolved ? " · จบแล้ว" : " · กำลังดำเนินการ"}): ${extra.join(" | ")}`
        );
      }
    }
  }

  return details.join("\n");
}
