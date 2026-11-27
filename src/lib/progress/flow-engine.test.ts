import test from 'node:test';
import assert from 'node:assert/strict';
import {
  actorMatchesDepartment,
  arePriorMandatoryStepsComplete,
  canActorEditStepOwner,
  computeStepRelockTransitions,
  computeStepUnlockTransitions,
  countFactoryRevisions,
  isDealWaitingForDepartments,
  isDownstreamMandatoryCompleted,
  summarizeFlowProgress,
  type EngineStepLike,
  type FlowActor,
} from './flow-engine';
import { getStepColorTheme } from './flow-types';

function makeSteps(): EngineStepLike[] {
  return [
    {
      id: 's1',
      order: 1,
      code: 'RESERVE_BOOKING',
      title: 'เปิดใบจอง',
      ownerDepartmentId: 'dept-export',
      ownerDepartmentName: 'Export',
      boardBucket: 'WAITING_PLAN',
      isOptional: false,
      allowRepeat: false,
      slaWorkingDays: null,
      slaStartedAt: null,
      slaDueAt: null,
      status: 'ACTIVE',
      config: { kind: 'RESERVE_BOOKING', syncField: 'reserveId' },
      data: {},
    },
    {
      id: 's2',
      order: 2,
      code: 'WAREHOUSE_PLAN',
      title: 'Schedule Production Plan',
      ownerDepartmentId: 'dept-warehouse',
      ownerDepartmentName: 'Warehouse',
      boardBucket: 'WAITING_PLAN',
      isOptional: false,
      allowRepeat: false,
      slaWorkingDays: null,
      slaStartedAt: null,
      slaDueAt: null,
      status: 'LOCKED',
      config: { kind: 'SIMPLE_CHECK' },
      data: {},
    },
    {
      id: 's3',
      order: 3,
      code: 'FACTORY_CONFIRM',
      title: 'Factory Plan Acceptance (7 Workdays)',
      ownerDepartmentId: 'dept-factory',
      ownerDepartmentName: 'Factory',
      boardBucket: 'WAITING_FACTORY',
      isOptional: false,
      allowRepeat: false,
      slaWorkingDays: 7,
      slaStartedAt: null,
      slaDueAt: null,
      status: 'LOCKED',
      config: { kind: 'FACTORY_CONFIRM_SLA', syncField: 'factoryConfirmedReadyDate' },
      data: {},
    },
    {
      id: 's4',
      order: 4,
      code: 'SALE_CONFIRM_LOADING',
      title: 'Confirm Initial Loading Date',
      ownerDepartmentId: 'dept-export',
      ownerDepartmentName: 'Export',
      boardBucket: 'READY_CONFIRMED',
      isOptional: false,
      allowRepeat: false,
      slaWorkingDays: null,
      slaStartedAt: null,
      slaDueAt: null,
      status: 'LOCKED',
      config: { kind: 'SIMPLE_CHECK' },
      data: {},
    },
    {
      id: 's5',
      order: 5,
      code: 'CUSTOMER_POSTPONE',
      title: 'Loading Postponement (Optional)',
      ownerDepartmentId: 'dept-export',
      ownerDepartmentName: 'Export',
      boardBucket: 'POSTPONED',
      isOptional: true,
      allowRepeat: true,
      slaWorkingDays: null,
      slaStartedAt: null,
      slaDueAt: null,
      status: 'LOCKED',
      config: { kind: 'POSTPONE_MULTI_ROUND', factoryDeptName: 'Factory', warehouseDeptName: 'Warehouse' },
      data: {},
    },
  ];
}

test('Department ownership strictly gates step editing while allowing ADMIN', () => {
  const steps = makeSteps();
  const sale: FlowActor = { id: 'u1', role: 'GENERAL', departmentIds: ['dept-export'], departments: ['Export'] };
  const warehouse: FlowActor = { id: 'u2', role: 'GENERAL', departmentIds: ['dept-warehouse'], departments: ['Warehouse'] };
  const factory: FlowActor = { id: 'u3', role: 'GENERAL', departmentIds: ['dept-factory'], departments: ['Factory'] };
  const admin: FlowActor = { id: 'u4', role: 'ADMIN', departmentIds: [], departments: [] };

  assert.equal(canActorEditStepOwner(sale, steps[0]), true);
  assert.equal(canActorEditStepOwner(warehouse, steps[0]), false);
  assert.equal(canActorEditStepOwner(warehouse, steps[1]), true);
  assert.equal(canActorEditStepOwner(factory, steps[2]), true);
  assert.equal(canActorEditStepOwner(sale, steps[2]), false);
  assert.equal(canActorEditStepOwner(admin, steps[2]), true);
});

test('Sequential lock prevents unlocking Step 3 before Step 2 and starts 7-working-day SLA when Step 2 completes', () => {
  const steps = makeSteps();
  assert.equal(arePriorMandatoryStepsComplete(steps, 2), false);

  // Complete Step 1 -> unlocks Step 2 only
  steps[0].status = 'COMPLETED';
  const afterS1 = computeStepUnlockTransitions(steps, new Date('2026-10-05T09:00:00+07:00'));
  assert.equal(afterS1.length, 1);
  assert.equal(afterS1[0].stepId, 's2');
  assert.equal(afterS1[0].slaDueAt, null);

  // Complete Step 2 -> unlocks Step 3 and computes 7-working-day SLA skipping Sundays & holidays
  steps[1].status = 'COMPLETED';
  const holidays = new Set(['2026-10-10']);
  const afterS2 = computeStepUnlockTransitions(steps, new Date('2026-10-05T10:00:00+07:00'), holidays);
  assert.equal(afterS2.length, 1);
  assert.equal(afterS2[0].stepId, 's3');
  assert.ok(afterS2[0].slaStartedAt instanceof Date);
  assert.ok(afterS2[0].slaDueAt instanceof Date);
  // Mon Oct 5 + 7 working days (skipping Sat Oct 10 holiday and Sun Oct 11) -> Wed Oct 14 17:00+07:00
  assert.equal(afterS2[0].slaDueAt?.toISOString(), new Date('2026-10-14T17:00:00+07:00').toISOString());
});

test('Pending material at Step 3 keeps Step 4 locked and sets Operations Board bucket to PENDING_MATERIAL', () => {
  const steps = makeSteps();
  steps[0].status = 'COMPLETED';
  steps[1].status = 'COMPLETED';
  steps[2].status = 'PENDING';
  steps[2].slaDueAt = new Date('2026-10-14T17:00:00+07:00');
  steps[2].data = {
    factoryDecision: 'PENDING',
    pendingItems: [{ id: 'p1', category: 'EQUIPMENT', itemName: 'Bottle', etaDate: '2026-10-20' }],
  };

  assert.equal(arePriorMandatoryStepsComplete(steps, 4), false);
  const summary = summarizeFlowProgress(steps);
  assert.equal(summary.progressBoardBucket, 'PENDING_MATERIAL');
  assert.equal(summary.progressCompletedSteps, 2);
  assert.equal(summary.progressTotalSteps, 4);
  assert.equal(summary.progressSlaDueAt?.toISOString(), '2026-10-14T10:00:00.000Z');
});

test('Multi-round postponement moves Operations Board bucket to POSTPONED until resolved', () => {
  const steps = makeSteps();
  steps[0].status = 'COMPLETED';
  steps[1].status = 'COMPLETED';
  steps[2].status = 'COMPLETED';
  steps[3].status = 'COMPLETED';
  steps[4].status = 'ACTIVE';
  steps[4].data = {
    postponeRounds: [
      {
        id: 'r1',
        roundNumber: 1,
        createdAt: '2026-10-16T09:00:00.000Z',
        postponeType: 'SCHEDULED',
        newLoadingDate: '2026-11-01',
        reason: 'Customer requested container reschedule',
        factoryChoice: 'CANNOT_POSTPONE',
        isResolved: false,
      },
    ],
  };

  const unresolved = summarizeFlowProgress(steps);
  assert.equal(unresolved.progressBoardBucket, 'POSTPONED');
  assert.equal(unresolved.progressCompletedSteps, 4);

  steps[4].data.postponeRounds![0].warehouseStockInDate = '2026-10-20';
  steps[4].data.postponeRounds![0].isResolved = true;
  const resolved = summarizeFlowProgress(steps);
  assert.equal(resolved.progressBoardBucket, 'READY_CONFIRMED');
});

test('actorMatchesDepartment is resilient to department renames when departmentId is configured', () => {
  const renamedFactoryActor: FlowActor = {
    id: 'u-fac',
    role: 'GENERAL',
    departmentIds: ['dept-factory'],
    departments: ['Manufacturing Plant A'],
  };
  const impostorActor: FlowActor = {
    id: 'u-other',
    role: 'GENERAL',
    departmentIds: ['dept-other'],
    departments: ['Factory'],
  };

  assert.equal(actorMatchesDepartment(renamedFactoryActor, 'dept-factory', 'Factory'), true);
  assert.equal(actorMatchesDepartment(impostorActor, 'dept-factory', 'Factory'), false);
  // Legacy snapshot without ID falls back to name
  assert.equal(actorMatchesDepartment(impostorActor, null, 'Factory'), true);
});

test('Hybrid pre-Step-4 revision locks Step 4 on Estimate revert and preserves original SLA', () => {
  const steps = makeSteps();
  steps[0].status = 'COMPLETED';
  steps[1].status = 'COMPLETED';
  steps[2].status = 'COMPLETED';
  steps[2].slaDueAt = new Date('2026-10-14T17:00:00+07:00');
  steps[2].data = {
    factoryDecision: 'CONFIRMED',
    confirmedReadyDate: '2026-10-25',
    firstConfirmedAt: '2026-10-10T09:00:00.000Z',
  };
  steps[3].status = 'ACTIVE';

  // Step 4 is NOT yet completed -> pre-Step-4 revision allowed
  assert.equal(isDownstreamMandatoryCompleted(steps, 3), false);

  // When Step 3 reverts to Estimate, Step 4 must be re-locked
  const relockIds = computeStepRelockTransitions(steps, 3);
  assert.deepEqual(relockIds, ['s4']);

  // Apply revert simulation
  steps[2].status = 'PENDING';
  steps[2].data.revisions = [
    {
      id: 'rev-1',
      revisionNumber: 1,
      previousDate: '2026-10-25',
      newDate: '2026-11-02',
      mode: 'ESTIMATE',
      reason: 'Supplier delayed bottles',
      createdAt: '2026-10-15T10:00:00.000Z',
    },
  ];
  steps[3].status = 'LOCKED';

  const summary = summarizeFlowProgress(steps);
  assert.equal(summary.progressBoardBucket, 'PENDING_MATERIAL');
  assert.match(summary.progressCurrentStepTitle || '', /Rev\.1 Pending/);
  // Preserves original SLA -> does NOT re-expose live SLA countdown after initial confirmation
  assert.equal(summary.progressSlaDueAt, null);
  assert.equal(countFactoryRevisions(steps), 1);
});

test('Post-Step-4 dual-branch fork tracks Factory Delay loop & counts revisions without resetting SLA', () => {
  const steps = makeSteps();
  steps[0].status = 'COMPLETED';
  steps[1].status = 'COMPLETED';
  steps[2].status = 'COMPLETED';
  steps[2].data = {
    factoryDecision: 'CONFIRMED',
    confirmedReadyDate: '2026-10-25',
    firstConfirmedAt: '2026-10-10T09:00:00.000Z',
    revisions: [
      {
        id: 'rev-1',
        revisionNumber: 1,
        previousDate: '2026-10-20',
        newDate: '2026-10-25',
        mode: 'CONFIRMED',
        reason: 'Adjusted packaging timeline',
        createdAt: '2026-10-11T09:00:00.000Z',
      },
    ],
  };
  steps[3].status = 'COMPLETED';
  steps[4].status = 'ACTIVE';

  // Step 4 IS completed -> Factory must use Step 5 Factory Postponement branch
  assert.equal(isDownstreamMandatoryCompleted(steps, 3), true);

  steps[4].data = {
    postponeRounds: [
      {
        id: 'fac-1',
        branch: 'FACTORY',
        roundNumber: 1,
        createdAt: '2026-10-22T09:00:00.000Z',
        reason: 'Fragrance supplier late 5 days',
        factoryDelayStage: 'PENDING_MATERIALS',
        estimatedReadyDate: '2026-10-30',
        isResolved: false,
      },
    ],
  };

  assert.equal(countFactoryRevisions(steps), 2);
  const pendingSummary = summarizeFlowProgress(steps);
  assert.equal(pendingSummary.progressBoardBucket, 'POSTPONED');
  assert.match(pendingSummary.progressCurrentStepTitle || '', /Factory Delay · Pending/);

  // Factory confirms new ready date -> moves to Awaiting Export
  steps[4].data.postponeRounds![0].factoryDelayStage = 'AWAITING_EXPORT';
  steps[4].data.postponeRounds![0].confirmedReadyDate = '2026-10-30';
  const awaitingExportSummary = summarizeFlowProgress(steps);
  assert.equal(awaitingExportSummary.progressBoardBucket, 'POSTPONED');
  assert.match(awaitingExportSummary.progressCurrentStepTitle || '', /Awaiting Export/);

  // Export confirms customer notified -> Resolved
  steps[4].data.postponeRounds![0].factoryDelayStage = 'RESOLVED';
  steps[4].data.postponeRounds![0].exportNewLoadingDate = '2026-11-03';
  steps[4].data.postponeRounds![0].isResolved = true;
  const resolvedSummary = summarizeFlowProgress(steps);
  assert.equal(resolvedSummary.progressBoardBucket, 'READY_CONFIRMED');
  assert.match(resolvedSummary.progressCurrentStepTitle || '', /1 factory/);
});

test('Department color theme assigns OPS (Orange) to Factory/Warehouse and SALE (Green) to Export/Sale', () => {
  const steps = makeSteps();
  assert.equal(getStepColorTheme(steps[0]), 'SALE'); // Reserve Booking (Export)
  assert.equal(getStepColorTheme(steps[1]), 'OPS');  // Schedule Production Plan (Warehouse)
  assert.equal(getStepColorTheme(steps[2]), 'OPS');  // Factory Plan Acceptance (Factory)
  assert.equal(getStepColorTheme(steps[3]), 'SALE'); // Confirm Initial Loading Date (Export)
  assert.equal(getStepColorTheme({ ownerDepartmentName: 'Manufacturing Plant' }), 'OPS');
  assert.equal(getStepColorTheme({ ownerDepartmentName: 'Domestic Sale' }), 'SALE');
});

test('Sequential linear post-confirmation rounds handle alternating Sale (CANCEL/INDEFINITE/SCHEDULED) and Ops claims', () => {
  const steps = makeSteps();
  steps[0].status = 'COMPLETED';
  steps[1].status = 'COMPLETED';
  steps[2].status = 'COMPLETED';
  steps[3].status = 'COMPLETED';
  steps[4].status = 'ACTIVE';
  steps[4].data = {
    postponeRounds: [
      {
        id: 'round-1',
        branch: 'CUSTOMER',
        roundNumber: 1,
        createdAt: '2026-10-20T09:00:00.000Z',
        postponeType: 'SCHEDULED',
        newLoadingDate: '2026-11-05',
        reason: 'Customer postponed container',
        factoryChoice: 'CAN_POSTPONE',
        warehouseStockInDate: '2026-11-03',
        isResolved: true,
      },
      {
        id: 'round-2',
        branch: 'FACTORY',
        roundNumber: 2,
        createdAt: '2026-10-25T10:00:00.000Z',
        reason: 'Bottle supplier delayed',
        factoryDelayStage: 'AWAITING_EXPORT',
        confirmedReadyDate: '2026-11-10',
        isResolved: false,
      },
    ],
  };

  const openSummary = summarizeFlowProgress(steps);
  assert.equal(openSummary.progressBoardBucket, 'POSTPONED');
  assert.match(openSummary.progressCurrentStepTitle || '', /Awaiting Export/);

  steps[4].data.postponeRounds![1].factoryDelayStage = 'RESOLVED';
  steps[4].data.postponeRounds![1].isResolved = true;
  steps[4].data.postponeRounds!.push({
    id: 'round-3',
    branch: 'CUSTOMER',
    roundNumber: 3,
    createdAt: '2026-10-28T11:00:00.000Z',
    postponeType: 'CANCEL',
    reason: 'Customer cancelled shipment',
    isResolved: false,
  });

  const cancelOpenSummary = summarizeFlowProgress(steps);
  assert.equal(cancelOpenSummary.progressBoardBucket, 'POSTPONED');

  steps[4].data.postponeRounds![2].meetingSummary = 'Agreed to cancel and close deal';
  steps[4].data.postponeRounds![2].isResolved = true;
  const finalResolved = summarizeFlowProgress(steps);
  assert.equal(finalResolved.progressBoardBucket, 'READY_CONFIRMED');
});

test('isDealWaitingForDepartments highlights ONLY rows waiting on the viewer department', () => {
  const baseSteps = [
    { order: 1, code: 'RESERVE_BOOKING', status: 'COMPLETED', isOptional: false, ownerDepartment: { id: 'dept-export', name: 'Export' } },
    { order: 2, code: 'WAREHOUSE_PLAN', status: 'ACTIVE', isOptional: false, ownerDepartment: { id: 'dept-warehouse', name: 'Warehouse' } },
    { order: 3, code: 'FACTORY_CONFIRM', status: 'LOCKED', isOptional: false, ownerDepartment: { id: 'dept-factory', name: 'Factory' } },
    { order: 4, code: 'SALE_CONFIRM_LOADING', status: 'LOCKED', isOptional: false, ownerDepartment: { id: 'dept-export', name: 'Export' } },
    { order: 5, code: 'CUSTOMER_POSTPONE', status: 'LOCKED', isOptional: true, ownerDepartment: { id: 'dept-export', name: 'Export' } },
  ];

  // Step 2 active -> Warehouse highlighted, Factory & Export NOT highlighted
  const dealAtStep2 = {
    progressBoardBucket: 'WAITING_PLAN',
    progressCurrentStepTitle: 'ลงแผนผลิตสินค้า',
    progressFlow: { status: 'ACTIVE', steps: baseSteps },
  };
  assert.equal(isDealWaitingForDepartments(dealAtStep2, ['dept-warehouse'], ['Warehouse']), true);
  assert.equal(isDealWaitingForDepartments(dealAtStep2, ['dept-factory'], ['Factory']), false);
  assert.equal(isDealWaitingForDepartments(dealAtStep2, ['dept-export'], ['Export']), false);

  // All 4 done, no active postpone -> nobody highlighted
  const dealAllDone = {
    progressBoardBucket: 'READY_CONFIRMED',
    progressCurrentStepTitle: 'All mandatory steps completed',
    progressFlow: {
      status: 'ACTIVE',
      steps: baseSteps.map((s) => (s.isOptional ? { ...s, status: 'ACTIVE' } : { ...s, status: 'COMPLETED' })),
    },
  };
  assert.equal(isDealWaitingForDepartments(dealAllDone, ['dept-warehouse'], ['Warehouse']), false);
  assert.equal(isDealWaitingForDepartments(dealAllDone, ['dept-export'], ['Export']), false);

  // Postpone round waiting on Export -> Export highlighted, Factory/Warehouse NOT highlighted
  const dealAwaitingExport = {
    progressBoardBucket: 'POSTPONED',
    progressCurrentStepTitle: 'Factory Delay · Awaiting Export (Round 1)',
    progressFlow: dealAllDone.progressFlow,
  };
  assert.equal(isDealWaitingForDepartments(dealAwaitingExport, ['dept-export'], ['Export']), true);
  assert.equal(isDealWaitingForDepartments(dealAwaitingExport, ['dept-factory'], ['Factory']), false);

  // Customer Postpone waiting on Factory/Warehouse -> BOTH Factory and Warehouse highlighted, Export NOT highlighted
  const dealAwaitingOps = {
    progressBoardBucket: 'POSTPONED',
    progressCurrentStepTitle: 'Customer Postpone (Round 1)',
    progressFlow: dealAllDone.progressFlow,
  };
  assert.equal(isDealWaitingForDepartments(dealAwaitingOps, ['dept-factory'], ['Factory']), true);
  assert.equal(isDealWaitingForDepartments(dealAwaitingOps, ['dept-warehouse'], ['Warehouse']), true);
  assert.equal(isDealWaitingForDepartments(dealAwaitingOps, ['dept-export'], ['Export']), false);

  // Ended flow (WON) -> never highlighted
  const dealWon = {
    ...dealAtStep2,
    progressFlow: { status: 'WON', steps: baseSteps },
  };
  assert.equal(isDealWaitingForDepartments(dealWon, ['dept-warehouse'], ['Warehouse']), false);
});
