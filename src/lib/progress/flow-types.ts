export type ProgressBoardBucket =
  | 'NOT_STARTED'
  | 'WAITING_PLAN'
  | 'WAITING_FACTORY'
  | 'PENDING_MATERIAL'
  | 'READY_CONFIRMED'
  | 'POSTPONED'
  | 'COMPLETED';

export type ProgressStepKind =
  | 'RESERVE_BOOKING'       // Group 1: Auto-synced Reserve ID + note
  | 'SIMPLE_CHECK'          // Group 2 / Group 4: Checkbox step with detail note
  | 'FACTORY_CONFIRM_SLA'   // Group 3: 7-working-day SLA + Estimate/Waiting List OR Confirmed Ready Date + Pre-Step-4 Revisions
  | 'POSTPONE_MULTI_ROUND'; // Group 5: Dual-branch post-Step-4 loop (Customer Postponement & Factory Postponement)

export type StepColorTheme = 'SALE' | 'OPS';

export type PostponeBranch = 'CUSTOMER' | 'FACTORY';
export type FactoryDelayStage = 'PENDING_MATERIALS' | 'AWAITING_EXPORT' | 'RESOLVED';

export interface CustomStepFieldConfig {
  id: string;
  label: string;
  type: 'text' | 'textarea' | 'date' | 'select';
  required?: boolean;
  placeholder?: string;
  options?: string[];
}

export interface ProgressStepConfig {
  kind: ProgressStepKind;
  syncField?: 'reserveId' | 'factoryConfirmedReadyDate' | null;
  equipmentOptions?: string[];
  ingredientOptions?: string[];
  factoryDepartmentId?: string | null;
  warehouseDepartmentId?: string | null;
  factoryDeptName?: string;
  warehouseDeptName?: string;
  customFields?: CustomStepFieldConfig[];
}

export interface PendingMaterialItem {
  id: string;
  category: 'EQUIPMENT' | 'INGREDIENT';
  itemName: string;
  detail?: string;
  etaDate?: string | null; // YYYY-MM-DD
  received?: boolean;
}

export interface FactoryRevisionRecord {
  id: string;
  revisionNumber: number; // 1, 2, 3...
  previousDate: string | null; // YYYY-MM-DD
  newDate: string; // YYYY-MM-DD
  mode: 'ESTIMATE' | 'CONFIRMED';
  reason: string;
  pendingItems?: PendingMaterialItem[];
  createdAt: string;
  createdById?: string;
  createdByName?: string | null;
}

export interface PostponeRoundItem {
  id: string;
  branch?: PostponeBranch; // Defaults to 'CUSTOMER' for legacy rounds
  roundNumber: number;
  createdAt: string;
  createdById?: string;
  createdByName?: string | null;
  reason: string;

  // === Branch 1: CUSTOMER POSTPONEMENT (Sale-initiated) ===
  postponeType?: 'SCHEDULED' | 'INDEFINITE' | 'CANCEL' | 'INDEFINITE_OR_CANCEL';
  newLoadingDate?: string | null; // YYYY-MM-DD (for SCHEDULED)
  // Stage 6 (SCHEDULED): Factory / Warehouse response & new warehouse ready/stock-in date
  factoryChoice?: 'CAN_POSTPONE' | 'CANNOT_POSTPONE' | null;
  factoryDecidedById?: string | null;
  factoryDecidedByName?: string | null;
  factoryDecidedAt?: string | null;
  factoryNote?: string | null;
  // Warehouse stock-in / new ready date
  warehouseStockInDate?: string | null; // YYYY-MM-DD
  warehouseRecordedById?: string | null;
  warehouseRecordedByName?: string | null;
  warehouseRecordedAt?: string | null;
  warehouseNote?: string | null;
  // Branch 5B (INDEFINITE_OR_CANCEL): Meeting summary box
  meetingDateTime?: string | null; // ISO or YYYY-MM-DDTHH:mm
  meetingSummary?: string | null;
  meetingRecordedById?: string | null;
  meetingRecordedByName?: string | null;
  meetingRecordedAt?: string | null;

  // === Branch 2: FACTORY POSTPONEMENT (Factory/Supplier Delay mini-loop) ===
  factoryDelayStage?: FactoryDelayStage;
  previousReadyDate?: string | null; // YYYY-MM-DD
  estimatedReadyDate?: string | null; // YYYY-MM-DD
  pendingItems?: PendingMaterialItem[];
  confirmedReadyDate?: string | null; // YYYY-MM-DD
  factoryConfirmedById?: string | null;
  factoryConfirmedByName?: string | null;
  factoryConfirmedAt?: string | null;
  // Export re-confirmation after Factory confirms new ready date
  exportNewLoadingDate?: string | null; // YYYY-MM-DD
  exportNote?: string | null;
  exportConfirmedById?: string | null;
  exportConfirmedByName?: string | null;
  exportConfirmedAt?: string | null;

  isResolved?: boolean;
}

export interface ProgressStepData {
  note?: string;
  reserveId?: string | null;
  invoiceId?: string | null;
  codeName?: string | null; // Stage 2 (Warehouse -> Factory reference code name)
  desiredLoadingMonth?: string | null; // YYYY-MM or YYYY-MM-DD (Stage 1 customer target loading window)
  confirmedLoadingDate?: string | null; // YYYY-MM-DD (Stage 4 customer confirmed loading date)
  customValues?: Record<string, string>;
  // Group 3 (FACTORY_CONFIRM_SLA)
  factoryDecision?: 'PENDING' | 'CONFIRMED' | null;
  estimatedReadyDate?: string | null; // YYYY-MM-DD (Required Estimate Ready Date when Pending)
  pendingReason?: string | null;      // Reason why the ready date is still an estimate
  pendingItems?: PendingMaterialItem[];
  confirmedReadyDate?: string | null; // YYYY-MM-DD (Goods Ready for Warehouse Date)
  firstConfirmedAt?: string | null;   // Preserved ISO timestamp of initial 7-workday SLA completion
  revisions?: FactoryRevisionRecord[]; // Pre-Step-4 revision history (Rev.1 -> Rev.2 ...)
  // Group 5 (POSTPONE_MULTI_ROUND)
  postponeRounds?: PostponeRoundItem[];
}

export interface ProgressLogDTO {
  id: string;
  flowId: string;
  userId: string | null;
  userName: string | null;
  userImage: string | null;
  userEmail: string | null;
  actorDeptGroup: 'SALE' | 'OPS' | 'ADMIN' | null;
  actionType: string;
  content: string;
  createdAt: string;
}

export interface ProgressStepDTO {
  id: string;
  flowId: string;
  order: number;
  code: string;
  title: string;
  description: string | null;
  ownerDepartmentId: string | null;
  ownerDepartmentName: string | null;
  boardBucket: ProgressBoardBucket;
  isOptional: boolean;
  allowRepeat: boolean;
  slaWorkingDays: number | null;
  slaStartedAt: string | null;
  slaDueAt: string | null;
  status: 'LOCKED' | 'ACTIVE' | 'PENDING' | 'COMPLETED' | 'SKIPPED';
  config: ProgressStepConfig;
  data: ProgressStepData;
  completedById: string | null;
  completedByName: string | null;
  completedAt: string | null;
  updatedByName: string | null;
  updatedAt: string;
}

export interface ClosedProgressFlowArchive {
  cycleNumber: number;
  templateName: string;
  startedAt: string;
  startedByName: string | null;
  closedAt: string;
  closedById: string | null;
  closedByName: string | null;
  closeReason: string;
  completedSteps: number;
  totalSteps: number;
  stepsSummary: Array<{
    order: number;
    title: string;
    status: string;
    ownerDepartmentName: string | null;
    completedAt: string | null;
    completedByName: string | null;
  }>;
}

export interface DealProgressFlowDTO {
  id: string;
  opportunityId: string;
  templateId: string | null;
  templateName: string;
  templateVersion: number;
  startedById: string | null;
  startedByName: string | null;
  startedAt: string;
  status: string; // 'ACTIVE' | 'CLOSED'
  closedAt: string | null;
  closedById: string | null;
  closedByName: string | null;
  closeReason: string | null;
  closedHistory: ClosedProgressFlowArchive[];
  opportunityReserveId: string | null;
  opportunityInvoiceId: string | null;
  goodsReadyDate: string | null;
  goodsLoadingDate: string | null;
  factoryConfirmedReadyDate: string | null;
  factoryReadyDateAcknowledgedAt: string | null;
  factoryRevisionCount: number;
  steps: ProgressStepDTO[];
  logs: ProgressLogDTO[];
}

export interface ProgressTemplateGroupDTO {
  id?: string;
  order: number;
  code: string;
  title: string;
  description: string | null;
  ownerDepartmentId: string | null;
  ownerDepartmentName?: string | null;
  boardBucket: ProgressBoardBucket;
  isOptional: boolean;
  allowRepeat: boolean;
  slaWorkingDays: number | null;
  config: ProgressStepConfig;
}

export interface ProgressTemplateDTO {
  id: string;
  name: string;
  description: string | null;
  isDefault: boolean;
  isActive: boolean;
  version: number;
  updatedAt: string;
  groups: ProgressTemplateGroupDTO[];
}

export const BOARD_BUCKET_LABELS: Record<ProgressBoardBucket, string> = {
  NOT_STARTED: 'Not Started',
  WAITING_PLAN: 'Awaiting Plan',
  WAITING_FACTORY: 'Awaiting Factory',
  PENDING_MATERIAL: 'Pending Materials',
  READY_CONFIRMED: 'Ready / Confirmed',
  POSTPONED: 'Postponed',
  COMPLETED: 'Completed',
};

const OPS_DEPT_PATTERN = /factory|warehouse|production|plant|คลัง|โรงงาน/i;
const FACTORY_DEPT_PATTERN = /factory|production|plant|โรงงาน/i;
const WAREHOUSE_DEPT_PATTERN = /warehouse|คลัง/i;

export function isFactoryDepartmentName(name?: string | null): boolean {
  return Boolean(name && FACTORY_DEPT_PATTERN.test(name.trim()));
}

export function isWarehouseDepartmentName(name?: string | null): boolean {
  return Boolean(name && WAREHOUSE_DEPT_PATTERN.test(name.trim()));
}

/**
 * Resolves visual department color theme:
 * - 'OPS' (Orange): Factory & Warehouse steps
 * - 'SALE' (Lime Green): Sale / Export steps
 */
export function getStepColorTheme(step: {
  code?: string | null;
  ownerDepartmentName?: string | null;
  config?: { kind?: ProgressStepKind } | null;
}): StepColorTheme {
  if (step.config?.kind === 'FACTORY_CONFIRM_SLA') return 'OPS';
  if (step.code === 'WAREHOUSE_PLAN' || step.code === 'FACTORY_CONFIRM') return 'OPS';
  if (step.ownerDepartmentName && OPS_DEPT_PATTERN.test(step.ownerDepartmentName)) {
    return 'OPS';
  }
  return 'SALE';
}

export function getRoundBranch(round: Pick<PostponeRoundItem, 'branch'>): PostponeBranch {
  return round.branch === 'FACTORY' ? 'FACTORY' : 'CUSTOMER';
}

/**
 * Extracts Warehouse Stage 2 (`WAREHOUSE_PLAN`) Code Name from either a full flow DTO
 * or a lightweight board `progressFlow` snapshot (`steps[].dataJson`).
 */
export function extractWarehouseCodeName(
  progressFlow?: {
    steps?: ReadonlyArray<{
      code?: string | null;
      data?: { codeName?: string | null } | null;
      dataJson?: unknown;
    }> | null;
  } | null
): string | null {
  const steps = progressFlow?.steps;
  if (!Array.isArray(steps) || steps.length === 0) return null;
  const warehouseStep = steps.find((s) => s.code === 'WAREHOUSE_PLAN');
  if (!warehouseStep) return null;
  const fromData =
    typeof warehouseStep.data?.codeName === 'string'
      ? warehouseStep.data.codeName.trim()
      : '';
  if (fromData) return fromData;
  if (
    warehouseStep.dataJson &&
    typeof warehouseStep.dataJson === 'object' &&
    !Array.isArray(warehouseStep.dataJson)
  ) {
    const raw = (warehouseStep.dataJson as { codeName?: unknown }).codeName;
    if (typeof raw === 'string' && raw.trim()) {
      return raw.trim();
    }
  }
  return null;
}
