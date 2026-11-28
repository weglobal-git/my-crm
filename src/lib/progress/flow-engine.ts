import { addBusinessDays } from '../business-days';
import {
  getRoundBranch,
  getStepColorTheme,
  type ProgressBoardBucket,
  type ProgressStepConfig,
  type ProgressStepData,
} from './flow-types';

export interface EngineStepLike {
  id: string;
  order: number;
  code: string;
  title: string;
  ownerDepartmentId: string | null;
  ownerDepartmentName?: string | null;
  boardBucket: string;
  isOptional: boolean;
  allowRepeat: boolean;
  slaWorkingDays: number | null;
  slaStartedAt: Date | null;
  slaDueAt: Date | null;
  status: 'LOCKED' | 'ACTIVE' | 'PENDING' | 'COMPLETED' | 'SKIPPED';
  config: ProgressStepConfig;
  data: ProgressStepData;
}

export interface FlowActor {
  id: string;
  role: string;
  departmentIds: string[];
  departments: string[];
}

export interface FlowSummarySnapshot {
  progressBoardBucket: ProgressBoardBucket;
  progressCurrentStepTitle: string | null;
  progressCompletedSteps: number;
  progressTotalSteps: number;
  progressSlaDueAt: Date | null;
}

export interface DealOwnershipContext {
  ownerId: string | null;
  ownerDepartmentIds?: readonly string[];
  ownerDepartmentNames?: readonly string[];
}

/**
 * Returns true if the step belongs to the Sale / Export side of the Production Flow
 * (e.g. Stage 1 Reserve Booking, Stage 4 Sale Confirm Loading), rather than Ops (Warehouse/Factory).
 */
export function isSaleFlowStep(
  step: Pick<EngineStepLike, 'code' | 'ownerDepartmentName'> & {
    config?: { kind?: ProgressStepConfig['kind'] } | null;
  }
): boolean {
  return getStepColorTheme(step) === 'SALE';
}

/**
 * Hybrid Ownership Policy for Sale/Export Production Flow authority:
 * - ADMIN: always allowed
 * - Card Owner (`dealOwner.ownerId === actor.id`): allowed
 * - MANAGEMENT in the same department as the Card Owner: allowed (backup/oversight)
 * - Non-owner GENERAL teammates (even in the same Sale/Export dept): denied (read-only)
 */
export function canActorManageDealSaleFlow(
  actor: FlowActor,
  dealOwner: DealOwnershipContext
): boolean {
  if (actor.role === 'ADMIN') return true;
  if (dealOwner.ownerId && actor.id && dealOwner.ownerId === actor.id) {
    return true;
  }
  if (actor.role === 'MANAGEMENT') {
    const ownerIds = dealOwner.ownerDepartmentIds || [];
    if (
      ownerIds.length > 0 &&
      actor.departmentIds.some((id) => ownerIds.includes(id))
    ) {
      return true;
    }
    const ownerNames = (dealOwner.ownerDepartmentNames || []).map((n) =>
      n.trim().toLowerCase()
    );
    if (
      ownerNames.length > 0 &&
      actor.departments.some((d) => ownerNames.includes(d.trim().toLowerCase()))
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Checks whether an actor belongs to a step's owner department (or is ADMIN).
 */
export function canActorEditStepOwner(
  actor: FlowActor,
  step: Pick<EngineStepLike, 'ownerDepartmentId' | 'ownerDepartmentName'>
): boolean {
  if (actor.role === 'ADMIN') return true;
  if (!step.ownerDepartmentId && !step.ownerDepartmentName) return true;
  if (step.ownerDepartmentId && actor.departmentIds.includes(step.ownerDepartmentId)) {
    return true;
  }
  if (
    step.ownerDepartmentName &&
    actor.departments.some((d) => d.toLowerCase() === step.ownerDepartmentName!.toLowerCase())
  ) {
    return true;
  }
  return false;
}

/**
 * Full step-edit authorization applying the Hybrid Ownership Policy:
 * - Ops steps (Warehouse / Factory): department-scoped so Ops teammates can cover for each other.
 * - Sale / Export steps (Stage 1, Stage 4, etc.): require BOTH step department match AND
 *   Sale Flow authority (Card Owner, same-department MANAGEMENT, or ADMIN).
 */
export function canActorEditProgressStep(
  actor: FlowActor,
  step: Pick<EngineStepLike, 'code' | 'ownerDepartmentId' | 'ownerDepartmentName'> & {
    config?: { kind?: ProgressStepConfig['kind'] } | null;
  },
  dealOwner?: DealOwnershipContext | null
): boolean {
  if (actor.role === 'ADMIN') return true;
  if (!canActorEditStepOwner(actor, step)) return false;
  if (dealOwner && isSaleFlowStep(step)) {
    return canActorManageDealSaleFlow(actor, dealOwner);
  }
  return true;
}

/**
 * Checks whether an actor belongs to a specific named department (case-insensitive) or is ADMIN.
 */
export function actorHasDepartmentName(actor: FlowActor, deptName: string): boolean {
  if (actor.role === 'ADMIN') return true;
  const target = deptName.trim().toLowerCase();
  return actor.departments.some((d) => d.trim().toLowerCase() === target);
}

/**
 * Rename-safe department matcher: prioritizes immutable `departmentId` when configured,
 * falling back to legacy department name only if no ID was stored on the step snapshot.
 */
export function actorMatchesDepartment(
  actor: FlowActor,
  departmentId?: string | null,
  fallbackDeptName?: string | null
): boolean {
  if (actor.role === 'ADMIN') return true;
  if (departmentId) {
    return actor.departmentIds.includes(departmentId);
  }
  if (fallbackDeptName) {
    return actorHasDepartmentName(actor, fallbackDeptName);
  }
  return false;
}

/**
 * Validates that every mandatory step prior to `targetStep` is already COMPLETED (or SKIPPED).
 */
export function arePriorMandatoryStepsComplete(
  steps: readonly EngineStepLike[],
  targetOrder: number
): boolean {
  for (const step of steps) {
    if (step.order < targetOrder && !step.isOptional) {
      if (step.status !== 'COMPLETED' && step.status !== 'SKIPPED') {
        return false;
      }
    }
  }
  return true;
}

/**
 * Checks whether any mandatory step downstream of `afterOrder` (e.g. Step 4 after Step 3)
 * has already been COMPLETED. Drives the Hybrid rule:
 * - false => Factory revises inline on Step 3 (with Revision History + Step 4 lock/alert)
 * - true  => Factory opens a Factory Postponement round in Step 5
 */
export function isDownstreamMandatoryCompleted(
  steps: readonly EngineStepLike[],
  afterOrder: number
): boolean {
  return steps.some(
    (s) => s.order > afterOrder && !s.isOptional && s.status === 'COMPLETED'
  );
}

/**
 * Counts total Factory date revisions across the entire flow without resetting Step 3's 7-workday SLA:
 * - Pre-Step-4 revisions recorded on Step 3 (`data.revisions`)
 * - Post-Step-4 Factory Delay rounds recorded on Step 5 (`branch === 'FACTORY'`)
 */
export function countFactoryRevisions(steps: readonly EngineStepLike[]): number {
  let total = 0;
  for (const step of steps) {
    if (step.config?.kind === 'FACTORY_CONFIRM_SLA') {
      total += step.data?.revisions?.length ?? 0;
    }
    if (step.config?.kind === 'POSTPONE_MULTI_ROUND') {
      const rounds = step.data?.postponeRounds ?? [];
      total += rounds.filter((r) => getRoundBranch(r) === 'FACTORY').length;
    }
  }
  return total;
}

/**
 * Recomputes step unlock statuses (LOCKED -> ACTIVE) and starts SLA clock for newly unlocked steps.
 * Returns updated step metadata changes (only for steps that need updating).
 */
export function computeStepUnlockTransitions(
  steps: readonly EngineStepLike[],
  now: Date,
  companyHolidays: Set<string> = new Set()
): Array<{
  stepId: string;
  status: 'ACTIVE';
  slaStartedAt: Date | null;
  slaDueAt: Date | null;
}> {
  const sorted = [...steps].sort((a, b) => a.order - b.order);
  const transitions: Array<{
    stepId: string;
    status: 'ACTIVE';
    slaStartedAt: Date | null;
    slaDueAt: Date | null;
  }> = [];

  for (const step of sorted) {
    if (step.status !== 'LOCKED') continue;
    if (arePriorMandatoryStepsComplete(sorted, step.order)) {
      const slaStartedAt = step.slaWorkingDays ? (step.slaStartedAt ?? now) : null;
      const slaDueAt =
        step.slaWorkingDays && slaStartedAt
          ? (step.slaDueAt ?? addBusinessDays(slaStartedAt, step.slaWorkingDays, companyHolidays))
          : null;
      transitions.push({
        stepId: step.id,
        status: 'ACTIVE',
        slaStartedAt,
        slaDueAt,
      });
      // For mandatory steps, stop unlocking further steps behind it
      if (!step.isOptional) break;
    } else {
      break;
    }
  }

  return transitions;
}

/**
 * Finds downstream ACTIVE mandatory steps that must be re-locked (ACTIVE -> LOCKED)
 * when a prior mandatory step reverts to PENDING or ACTIVE (e.g. Step 3 reverts to Estimate before Step 4 completes).
 */
export function computeStepRelockTransitions(
  steps: readonly EngineStepLike[],
  revertedOrder: number
): string[] {
  return steps
    .filter((s) => s.order > revertedOrder && s.status === 'ACTIVE')
    .map((s) => s.id);
}

/**
 * Computes the denormalized Opportunity summary fields from the current steps.
 * Kept 100% pure so the Operations Board can group and sort cards with ZERO extra JOINs.
 */
export function summarizeFlowProgress(steps: readonly EngineStepLike[]): FlowSummarySnapshot {
  const sorted = [...steps].sort((a, b) => a.order - b.order);
  const mandatorySteps = sorted.filter((s) => !s.isOptional);
  const progressTotalSteps = mandatorySteps.length;
  const progressCompletedSteps = mandatorySteps.filter((s) => s.status === 'COMPLETED').length;

  // 1. Check if an optional postponement step has any active/unresolved rounds (Customer OR Factory branch)
  const postponeStep = sorted.find((s) => s.config?.kind === 'POSTPONE_MULTI_ROUND');
  const rounds = postponeStep?.data?.postponeRounds ?? [];
  const unresolvedRounds = rounds.filter((r) => !r.isResolved);
  if (unresolvedRounds.length > 0 && postponeStep) {
    const latestOpen = unresolvedRounds[unresolvedRounds.length - 1];
    const branch = getRoundBranch(latestOpen);
    const branchLabel =
      branch === 'FACTORY'
        ? latestOpen.factoryDelayStage === 'PENDING_MATERIALS'
          ? `Factory Delay · Pending (Round ${latestOpen.roundNumber})`
          : `Factory Delay · Awaiting Export (Round ${latestOpen.roundNumber})`
        : `Customer Postpone (Round ${latestOpen.roundNumber})`;

    return {
      progressBoardBucket: 'POSTPONED',
      progressCurrentStepTitle: branchLabel,
      progressCompletedSteps,
      progressTotalSteps,
      progressSlaDueAt: null,
    };
  }

  // 2. Check if any step is explicitly PENDING (e.g. Factory waiting for equipment/ingredient)
  const pendingStep = sorted.find((s) => s.status === 'PENDING');
  if (pendingStep) {
    const revCount = pendingStep.data?.revisions?.length ?? 0;
    return {
      progressBoardBucket: 'PENDING_MATERIAL',
      progressCurrentStepTitle:
        revCount > 0
          ? `${pendingStep.title} (Rev.${revCount} Pending)`
          : `${pendingStep.title} (Pending)`,
      progressCompletedSteps,
      progressTotalSteps,
      // Preserve SLA only if Step 3 hasn't been initially confirmed yet
      progressSlaDueAt: pendingStep.data?.firstConfirmedAt ? null : pendingStep.slaDueAt,
    };
  }

  // 3. Find first incomplete mandatory step
  const activeMandatory = mandatorySteps.find((s) => s.status !== 'COMPLETED' && s.status !== 'SKIPPED');
  if (activeMandatory) {
    const bucket = (activeMandatory.boardBucket as ProgressBoardBucket) || 'WAITING_PLAN';
    return {
      progressBoardBucket: bucket,
      progressCurrentStepTitle: activeMandatory.title,
      progressCompletedSteps,
      progressTotalSteps,
      progressSlaDueAt: activeMandatory.slaDueAt,
    };
  }

  // 4. All mandatory steps completed (check if any postponement rounds existed previously)
  if (rounds.length > 0) {
    const factoryCount = rounds.filter((r) => getRoundBranch(r) === 'FACTORY').length;
    const customerCount = rounds.length - factoryCount;
    const parts: string[] = [];
    if (customerCount > 0) {
      parts.push(`${customerCount} customer`);
    }
    if (factoryCount > 0) {
      parts.push(`${factoryCount} factory`);
    }
    return {
      progressBoardBucket: 'READY_CONFIRMED',
      progressCurrentStepTitle: `Confirmed (${parts.join(', ')} postpone)`,
      progressCompletedSteps,
      progressTotalSteps,
      progressSlaDueAt: null,
    };
  }

  return {
    progressBoardBucket: 'READY_CONFIRMED',
    progressCurrentStepTitle: 'All mandatory steps completed',
    progressCompletedSteps,
    progressTotalSteps,
    progressSlaDueAt: null,
  };
}

export interface BoardTurnCheckDeal {
  ownerId?: string | null;
  owner?: {
    id?: string | null;
    departments?: ReadonlyArray<{ id?: string; name: string }> | null;
  } | null;
  progressBoardBucket?: string | null;
  progressCurrentStepTitle?: string | null;
  progressFlow?: {
    status?: string | null;
    steps: ReadonlyArray<{
      order: number;
      code: string;
      status: string;
      isOptional: boolean;
      ownerDepartment?: { id: string; name: string } | null;
    }>;
  } | null;
}

/**
 * Pure predicate used by OperationsBoard to highlight ONLY rows currently waiting
 * on one of the viewing user's own department(s) (and for Sale steps, only when
 * the viewer actually has Sale Flow authority on the deal when `viewer` is supplied).
 * Intentionally matches strictly by department (never admin-wildcard) so users only
 * see rows that are genuinely their department's turn to act.
 */
export function isDealWaitingForDepartments(
  deal: BoardTurnCheckDeal,
  userDeptIds: readonly string[],
  userDeptNames: readonly string[],
  viewer?: { id?: string | null; role?: string | null }
): boolean {
  const flow = deal.progressFlow;
  if (!flow || !Array.isArray(flow.steps) || flow.steps.length === 0) {
    return false;
  }
  if (flow.status && flow.status !== 'ACTIVE') {
    return false;
  }
  if (userDeptIds.length === 0 && userDeptNames.length === 0) {
    return false;
  }

  const deptOnlyActor: FlowActor = {
    id: viewer?.id || 'board-viewer',
    role: 'GENERAL',
    departmentIds: [...userDeptIds],
    departments: [...userDeptNames],
  };

  const canActOnSaleStep = (): boolean => {
    if (!viewer?.id) return true;
    const ownerId = deal.ownerId ?? deal.owner?.id ?? null;
    if (!ownerId) return true;
    const viewerRole = viewer.role || 'GENERAL';
    if (viewerRole === 'ADMIN') return true;
    if (viewerRole === 'MANAGEMENT') {
      const ownerDepts = deal.owner?.departments;
      if (!ownerDepts || ownerDepts.length === 0) {
        // Fallback when board DTO omits owner.departments: department check on the Sale step already matched.
        return true;
      }
      return canActorManageDealSaleFlow(
        {
          id: viewer.id,
          role: 'MANAGEMENT',
          departmentIds: [...userDeptIds],
          departments: [...userDeptNames],
        },
        {
          ownerId,
          ownerDepartmentIds: ownerDepts
            .map((d) => d.id)
            .filter((id): id is string => Boolean(id)),
          ownerDepartmentNames: ownerDepts.map((d) => d.name),
        }
      );
    }
    return ownerId === viewer.id;
  };

  const sorted = [...flow.steps].sort((a, b) => a.order - b.order);

  // 1. Check active/pending mandatory step (Steps 1-4)
  const activeMandatory = sorted.find(
    (s) => !s.isOptional && (s.status === 'ACTIVE' || s.status === 'PENDING')
  );
  if (activeMandatory) {
    const deptMatches = actorMatchesDepartment(
      deptOnlyActor,
      activeMandatory.ownerDepartment?.id ?? null,
      activeMandatory.ownerDepartment?.name ?? null
    );
    if (!deptMatches) return false;
    if (
      isSaleFlowStep({
        code: activeMandatory.code,
        ownerDepartmentName: activeMandatory.ownerDepartment?.name ?? null,
      })
    ) {
      return canActOnSaleStep();
    }
    return true;
  }

  // 2. All mandatory steps done — check if an unresolved post-confirmation change round is open
  if (deal.progressBoardBucket === 'POSTPONED') {
    const title = deal.progressCurrentStepTitle || '';
    const isAwaitingSale = /awaiting export/i.test(title);
    if (isAwaitingSale) {
      const saleStep =
        sorted.find((s) => s.code === 'SALE_CONFIRM_LOADING') ||
        sorted.find((s) => s.code === 'RESERVE_BOOKING');
      const deptMatches = actorMatchesDepartment(
        deptOnlyActor,
        saleStep?.ownerDepartment?.id ?? null,
        saleStep?.ownerDepartment?.name ?? 'Export'
      );
      return deptMatches && canActOnSaleStep();
    }

    // Customer Postpone (waiting for Factory/Warehouse ack) or Factory Delay Pending (waiting for Factory/Warehouse confirm)
    const factoryStep = sorted.find((s) => s.code === 'FACTORY_CONFIRM');
    const warehouseStep = sorted.find((s) => s.code === 'WAREHOUSE_PLAN');
    return (
      actorMatchesDepartment(
        deptOnlyActor,
        factoryStep?.ownerDepartment?.id ?? null,
        factoryStep?.ownerDepartment?.name ?? 'Factory'
      ) ||
      actorMatchesDepartment(
        deptOnlyActor,
        warehouseStep?.ownerDepartment?.id ?? null,
        warehouseStep?.ownerDepartment?.name ?? 'Warehouse'
      )
    );
  }

  return false;
}
