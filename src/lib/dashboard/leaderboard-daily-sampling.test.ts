import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateDailySamplingForMonth,
  parseDueDateString,
  resolveEffectiveDueDateAt,
} from './leaderboard-daily-sampling';
import type { KanbanCardDTO } from '@/lib/pipeline-card-dto';
import { createBangkokDate } from '@/lib/business-days';

test('leaderboard-daily-sampling: correctly samples daily health and aggregates monthly stats', () => {
  const users = [
    { id: 'user-clean', name: 'Clean Rep' },
    { id: 'user-delayed', name: 'Delayed Rep' },
    { id: 'user-empty', name: 'No Cards Rep' },
  ];

  // Month: October 2026 (starts on Thursday, Oct 1)
  // asOfDate: Oct 5, 2026 14:00 (Monday)
  // Oct 1 = Thu, Oct 2 = Fri, Oct 3 = Sat (assume working unless dayoff), Oct 4 = Sun (off), Oct 5 = Mon
  const asOfDate = createBangkokDate(2026, 9, 5, 14, 0, 0); // Month 9 in JS is Oct
  const companyHolidays = new Set<string>(['2026-10-03']); // Saturday day-off
  const leavesByUser = new Map<string, Set<string>>([
    ['user-delayed', new Set(['2026-10-02'])], // delayed rep took leave on Friday
  ]);

  const deals: KanbanCardDTO[] = [
    // Clean rep: 1 deal, always updated
    {
      id: 'deal-1',
      topic: 'Clean Deal',
      type: 'SALES_DEAL',
      status: 'OPEN',
      value: 100000,
      currency: 'THB',
      dueDate: null,
      goodsReadyDate: null,
      goodsLoadingDate: null,
      pipelineStageId: 'stage-1',
      ownerId: 'user-clean',
      closedAt: null,
      oemProgress: null,
      lossReason: null,
      reserveId: null,
      invoiceId: null,
      isPinned: false,
      hotNote: null,
      createdAt: createBangkokDate(2026, 8, 30, 10, 0, 0),
      updatedAt: createBangkokDate(2026, 9, 5),
      company: { id: 'comp-1', name: 'Clean Co', displayName: 'Clean Co' },
      owner: { id: 'user-clean', name: 'Clean Rep', email: null, image: null, departments: [] },
      teamMembers: [],
      activityLogs: [
        {
          id: 'log-1',
          content: 'Just updated client today',
          type: 'COMMENT',
          createdAt: createBangkokDate(2026, 9, 5, 10, 0, 0),
          user: { name: 'Clean Rep', image: null },
        },
        {
          id: 'log-0',
          content: 'Follow up call with client',
          type: 'COMMENT',
          createdAt: createBangkokDate(2026, 9, 1, 9, 0, 0),
          user: { name: 'Clean Rep', image: null },
        },
      ],
    },
    // Delayed rep: 1 deal with expired due date
    {
      id: 'deal-2',
      topic: 'Delayed Deal',
      type: 'SALES_DEAL',
      status: 'OPEN',
      value: 50000,
      currency: 'THB',
      dueDate: createBangkokDate(2026, 8, 30), // Due Sept 30 (expired before Oct 1)
      goodsReadyDate: null,
      goodsLoadingDate: null,
      pipelineStageId: 'stage-1',
      ownerId: 'user-delayed',
      closedAt: null,
      oemProgress: null,
      lossReason: null,
      reserveId: null,
      invoiceId: null,
      isPinned: false,
      hotNote: null,
      createdAt: createBangkokDate(2026, 8, 15),
      updatedAt: createBangkokDate(2026, 8, 15),
      company: { id: 'comp-2', name: 'Delayed Co', displayName: 'Delayed Co' },
      owner: { id: 'user-delayed', name: 'Delayed Rep', email: null, image: null, departments: [] },
      teamMembers: [],
      activityLogs: [],
    },
  ];

  const sampling = calculateDailySamplingForMonth({
    departmentUsers: users,
    deals,
    month: 10,
    year: 2026,
    companyHolidays,
    leavesByUser,
    asOfDate,
  });

  // Verify clean rep
  const cleanSummary = sampling.get('user-clean')!;
  assert.ok(cleanSummary);
  assert.equal(cleanSummary.totalRedHours, 0);
  assert.equal(cleanSummary.avgMonthlyRedRate, 0);
  assert.equal(cleanSummary.avgMonthlyHealthRate, 100);
  assert.equal(cleanSummary.totalCardHealthXp, 30); // 0% red rate = 30 XP (v2.2 continuous curve)
  assert.equal(cleanSummary.cleanDaysCount, cleanSummary.totalWorkingDays);
  assert.equal(cleanSummary.redDaysCount, 0);

  // Verify empty rep (0 active cards)
  const emptySummary = sampling.get('user-empty')!;
  assert.ok(emptySummary);
  assert.equal(emptySummary.avgMonthlyHealthRate, 0);
  assert.equal(emptySummary.totalCardHealthXp, 0);
  assert.equal(emptySummary.currentActiveCards, 0);

  // Verify delayed rep: took leave on Oct 2, Oct 3 dayoff, Oct 4 Sunday
  const delayedSummary = sampling.get('user-delayed')!;
  assert.ok(delayedSummary);
  assert.ok(delayedSummary.totalRedHours > 0);
  assert.ok(delayedSummary.redDaysCount > 0);
  assert.equal(delayedSummary.totalCardHealthXp, 0); // 100% red rate >= 10% cutoff = 0 XP

  // Check Oct 2 (Friday): was on leave, so should be isOffDay
  const oct2Record = delayedSummary.dailyRecords.find((r) => r.dateKey === '2026-10-02');
  assert.ok(oct2Record);
  assert.equal(oct2Record.isOffDay, true);
  assert.equal(oct2Record.offDayReason, 'Leave');

  // Check Oct 3 (Saturday): company holiday / dayoff
  const oct3Record = delayedSummary.dailyRecords.find((r) => r.dateKey === '2026-10-03');
  assert.ok(oct3Record);
  assert.equal(oct3Record.isOffDay, true);
  assert.equal(oct3Record.offDayReason, 'Dayoff');

  // Check Oct 4 (Sunday)
  const oct4Record = delayedSummary.dailyRecords.find((r) => r.dateKey === '2026-10-04');
  assert.ok(oct4Record);
  assert.equal(oct4Record.isOffDay, true);
  assert.equal(oct4Record.offDayReason, 'Sunday');
});

test('leaderboard-daily-sampling: historical sampling retains earlier log when new log is added in next day', () => {
  const users = [{ id: 'user-mild', name: 'Mild' }];
  // Mild updated deal on Oct 5 at 17:16 Bangkok time.
  // Later, another user updated deal on Oct 6 at 08:28 Bangkok time.
  const deals: KanbanCardDTO[] = [
    {
      id: 'deal-mild',
      topic: 'Dis น้ำมันนวด -ลาว',
      type: 'SALES_DEAL',
      status: 'OPEN',
      value: 100000,
      currency: 'THB',
      dueDate: null,
      goodsReadyDate: null,
      goodsLoadingDate: null,
      pipelineStageId: 'stage-1',
      ownerId: 'user-mild',
      closedAt: null,
      oemProgress: null,
      lossReason: null,
      reserveId: null,
      invoiceId: null,
      isPinned: false,
      hotNote: null,
      createdAt: createBangkokDate(2026, 9, 2, 10, 0),
      updatedAt: createBangkokDate(2026, 9, 6, 8, 28),
      company: { id: 'comp-mild', name: 'Maple Jidapa', displayName: 'Maple Jidapa' },
      owner: { id: 'user-mild', name: 'Mild', email: null, image: null, departments: [] },
      teamMembers: [],
      activityLogs: [
        {
          id: 'log-oct6',
          content: 'user updated on Oct 6 morning',
          type: 'COMMENT',
          createdAt: createBangkokDate(2026, 9, 6, 8, 28),
          user: { name: 'User', image: null },
        },
        {
          id: 'log-oct5',
          content: 'Mild updated on Oct 5 evening',
          type: 'COMMENT',
          createdAt: createBangkokDate(2026, 9, 5, 17, 16),
          user: { name: 'Mild', image: null },
        },
      ],
    },
  ];

  const sampling = calculateDailySamplingForMonth({
    departmentUsers: users,
    deals,
    month: 10,
    year: 2026,
    companyHolidays: new Set(),
    leavesByUser: new Map(),
    asOfDate: createBangkokDate(2026, 9, 6, 8, 48),
  });

  const mildSummary = sampling.get('user-mild')!;
  assert.ok(mildSummary);

  // Oct 5 should be CLEAN (0 red cards) because Mild had updated at 17:16
  const oct5Record = mildSummary.dailyRecords.find((r) => r.dateKey === '2026-10-05');
  assert.ok(oct5Record);
  assert.equal(oct5Record.redCardsCount, 0);
  assert.equal(oct5Record.cleanCardsCount, 1);
  assert.equal(oct5Record.redHours, 0);

  // Oct 6 should also be CLEAN (0 red cards)
  const oct6Record = mildSummary.dailyRecords.find((r) => r.dateKey === '2026-10-06');
  assert.ok(oct6Record);
  assert.equal(oct6Record.redCardsCount, 0);
  assert.equal(oct6Record.cleanCardsCount, 1);
});

test('leaderboard-daily-sampling: OPEN deal with expired due date is counted as red card even if legacy closedAt exists', () => {
  const users = [{ id: 'user-boy', name: 'BOY' }];
  const deals: KanbanCardDTO[] = [
    {
      id: 'deal-m2j',
      topic: 'Follow Up M2J',
      type: 'SALES_DEAL',
      status: 'OPEN',
      value: 100000,
      currency: 'THB',
      dueDate: createBangkokDate(2026, 8, 23), // Due 23 Sept 2026 (expired)
      goodsReadyDate: null,
      goodsLoadingDate: null,
      pipelineStageId: 'stage-1',
      ownerId: 'user-boy',
      closedAt: createBangkokDate(2026, 0, 14), // Legacy closedAt date from past import
      oemProgress: null,
      lossReason: null,
      reserveId: null,
      invoiceId: null,
      isPinned: false,
      hotNote: null,
      createdAt: createBangkokDate(2026, 7, 29),
      updatedAt: createBangkokDate(2026, 8, 17),
      company: { id: 'comp-m2j', name: 'M2J', displayName: 'M2J' },
      owner: { id: 'user-boy', name: 'BOY', email: null, image: null, departments: [] },
      teamMembers: [],
      activityLogs: [
        {
          id: 'log-yui',
          content: 'สรุปเงื่อนที่ M2J (ปรับใหม่)',
          type: 'COMMENT',
          createdAt: createBangkokDate(2026, 8, 10, 16, 51),
          user: { name: 'YUI', image: null },
        },
      ],
    },
  ];

  const sampling = calculateDailySamplingForMonth({
    departmentUsers: users,
    deals,
    month: 10,
    year: 2026,
    companyHolidays: new Set(),
    leavesByUser: new Map(),
    asOfDate: createBangkokDate(2026, 9, 6, 11, 12),
  });

  const boySummary = sampling.get('user-boy')!;
  assert.ok(boySummary);

  const oct6Record = boySummary.dailyRecords.find((r) => r.dateKey === '2026-10-06');
  assert.ok(oct6Record);
  assert.equal(oct6Record.activeCardsCount, 1, 'Should count open deal as active even with legacy closedAt');
  assert.equal(oct6Record.redCardsCount, 1, 'Should count deal as red card because due date is expired');
  assert.equal(oct6Record.redCardDetails.length, 1);
  assert.equal(oct6Record.redCardDetails[0].topic, 'Follow Up M2J');
  assert.equal(oct6Record.redCardDetails[0].redHoursToday, 3.2);
  assert.ok(oct6Record.redCardDetails[0].overdueWorkingHours > 0);
});

test('leaderboard-daily-sampling: deal hitting 27h threshold at workEnd (17:00) is clean during active workday and at 0h overdue', () => {
  const users = [{ id: 'user-mild', name: 'Mild' }];
  // Deal updated Saturday Oct 3 at 17:07 Bangkok time.
  // Working hours: Mon 08:00-17:00 (9h), Tue 08:00-17:00 (9h), Wed 08:00-17:00 (9h = 27h reached at 17:00:00).
  const deals: KanbanCardDTO[] = [
    {
      id: 'deal-mild',
      topic: '#OEM Body Lotio&Cream',
      type: 'SALES_DEAL',
      status: 'OPEN',
      value: 100000,
      currency: 'THB',
      dueDate: null,
      goodsReadyDate: null,
      goodsLoadingDate: null,
      pipelineStageId: 'stage-1',
      ownerId: 'user-mild',
      closedAt: null,
      oemProgress: null,
      lossReason: null,
      reserveId: null,
      invoiceId: null,
      isPinned: false,
      hotNote: null,
      createdAt: createBangkokDate(2026, 8, 15),
      updatedAt: createBangkokDate(2026, 9, 3, 17, 7),
      company: { id: 'comp-mild', name: 'Ahmed Maasher', displayName: 'Ahmed Maasher' },
      owner: { id: 'user-mild', name: 'Mild', email: null, image: null, departments: [] },
      teamMembers: [],
      activityLogs: [
        {
          id: 'log-1',
          content: 'อัพเดทหลังจากการประชุม...',
          type: 'COMMENT',
          createdAt: createBangkokDate(2026, 9, 3, 17, 7),
          user: { name: 'Mild', image: null },
        },
      ],
    },
  ];

  // 1. When sampled on Wednesday midday (Oct 7, 13:51 Bangkok time)
  const middaySampling = calculateDailySamplingForMonth({
    departmentUsers: users,
    deals,
    month: 10,
    year: 2026,
    companyHolidays: new Set(),
    leavesByUser: new Map(),
    asOfDate: createBangkokDate(2026, 9, 7, 13, 51),
  });

  const mildMidday = middaySampling.get('user-mild')!;
  assert.ok(mildMidday);
  const wedMiddayRecord = mildMidday.dailyRecords.find((r) => r.dateKey === '2026-10-07');
  assert.ok(wedMiddayRecord);
  assert.equal(wedMiddayRecord.redCardsCount, 0, 'Should not be marked red on Wednesday midday');
  assert.equal(wedMiddayRecord.cleanCardsCount, 1);
  assert.equal(wedMiddayRecord.redCardDetails.length, 0);
  assert.equal(mildMidday.currentRedCards, 0);

  // 2. When sampled on Wednesday night (Oct 7, 23:00 Bangkok time)
  // Deal hit exactly 27h at 17:00 (workEnd). Overdue hours today = 0h, total overdue = 0h.
  const nightSampling = calculateDailySamplingForMonth({
    departmentUsers: users,
    deals,
    month: 10,
    year: 2026,
    companyHolidays: new Set(),
    leavesByUser: new Map(),
    asOfDate: createBangkokDate(2026, 9, 7, 23, 0),
  });

  const mildNight = nightSampling.get('user-mild')!;
  assert.ok(mildNight);
  const wedNightRecord = mildNight.dailyRecords.find((r) => r.dateKey === '2026-10-07');
  assert.ok(wedNightRecord);
  assert.equal(wedNightRecord.redCardsCount, 0, 'Should not be marked red on Wednesday night with 0h overdue');
  assert.equal(wedNightRecord.cleanCardsCount, 1);
  assert.equal(wedNightRecord.redCardDetails.length, 0);
  assert.equal(mildNight.currentRedCards, 0);

  // 3. When sampled on Thursday (Oct 8, 23:00 Bangkok time) if still un-updated
  // It properly becomes red on Thursday and accumulates 9 red hours.
  const thuSampling = calculateDailySamplingForMonth({
    departmentUsers: users,
    deals,
    month: 10,
    year: 2026,
    companyHolidays: new Set(),
    leavesByUser: new Map(),
    asOfDate: createBangkokDate(2026, 9, 8, 23, 0),
  });

  const mildThu = thuSampling.get('user-mild')!;
  assert.ok(mildThu);
  const thuRecord = mildThu.dailyRecords.find((r) => r.dateKey === '2026-10-08');
  assert.ok(thuRecord);
  assert.equal(thuRecord.redCardsCount, 1, 'Should become overdue on Thursday');
  assert.equal(thuRecord.redCardDetails.length, 1);
  assert.equal(thuRecord.redCardDetails[0].redHoursToday, 9);
  assert.equal(thuRecord.redCardDetails[0].overdueWorkingHours, 9);
  assert.equal(mildThu.currentRedCards, 1);
});

test('leaderboard-daily-sampling: parseDueDateString parses diverse date strings correctly', () => {
  const d1 = parseDueDateString('07 Oct 2026');
  assert.ok(d1);
  assert.equal(d1.getFullYear(), 2026);
  assert.equal(d1.getMonth(), 9); // Oct is 9
  assert.equal(d1.getDate(), 7);

  const d2 = parseDueDateString('07/10/2026');
  assert.ok(d2);
  assert.equal(d2.getFullYear(), 2026);
  assert.equal(d2.getMonth(), 9);
  assert.equal(d2.getDate(), 7);

  const d3 = parseDueDateString('2026-10-07');
  assert.ok(d3);
  assert.equal(d3.getFullYear(), 2026);
  assert.equal(d3.getMonth(), 9);
  assert.equal(d3.getDate(), 7);

  assert.equal(parseDueDateString('Removed'), null);
  assert.equal(parseDueDateString('none'), null);
});

test('leaderboard-daily-sampling: historical due date is reconstructed from logs when deal dueDate was auto-cleared upon update', () => {
  const users = [{ id: 'user-yui', name: 'YUI' }];

  // Deal had Due Date set to 07 Oct 2026 on 26 Sept.
  // On 08 Oct at 10:21, YUI updated with a regular comment.
  // The system auto-cleared deal.dueDate to null in the database.
  const dealAnnaTrading: KanbanCardDTO = {
    id: 'deal-anna',
    topic: 'ตาม PO คุณขาว',
    type: 'SALES_DEAL',
    status: 'OPEN',
    value: 50000,
    currency: 'THB',
    dueDate: null, // Currently null in DB!
    goodsReadyDate: null,
    goodsLoadingDate: null,
    pipelineStageId: 'stage-1',
    ownerId: 'user-yui',
    closedAt: null,
    oemProgress: null,
    lossReason: null,
    reserveId: null,
    invoiceId: null,
    isPinned: false,
    hotNote: null,
    createdAt: createBangkokDate(2026, 7, 19),
    updatedAt: createBangkokDate(2026, 9, 8, 10, 21),
    company: { id: 'comp-anna', name: 'Anna Trading', displayName: 'Anna Trading' },
    owner: { id: 'user-yui', name: 'YUI', email: null, image: null, departments: [] },
    teamMembers: [],
    activityLogs: [
      {
        id: 'log-oct8',
        content: '***แนะนำสินค้าใหม่คุณขาว ดีย่า โกทมิลค์...',
        type: 'COMMENT',
        createdAt: createBangkokDate(2026, 9, 8, 10, 21),
        user: { name: 'YUI', image: null },
      },
      {
        id: 'log-sep26-duedate',
        content: '[DUE DATE: 07 Oct 2026]\nReason: เดือนนี้คุณขาวยังไม่มี Order เนื่องจากสต็อกยังเยอะอยู่ /ติดตามอีกครั้ง',
        type: 'COMMENT',
        createdAt: createBangkokDate(2026, 8, 26, 12, 24),
        user: { name: 'YUI', image: null },
      },
    ],
  };

  const sampling = calculateDailySamplingForMonth({
    departmentUsers: users,
    deals: [dealAnnaTrading],
    month: 10,
    year: 2026,
    companyHolidays: new Set(),
    leavesByUser: new Map(),
    asOfDate: createBangkokDate(2026, 9, 8, 16, 57),
  });

  const yuiSummary = sampling.get('user-yui')!;
  assert.ok(yuiSummary);

  // Day 5 (Oct 5): Clean! (Due date 07 Oct protected it from being red, 0 red cards)
  const oct5Record = yuiSummary.dailyRecords.find((r) => r.dateKey === '2026-10-05');
  assert.ok(oct5Record);
  assert.equal(oct5Record.redCardsCount, 0, 'Oct 5 should be clean because due date was 07 Oct');
  assert.equal(oct5Record.cleanCardsCount, 1);
  assert.equal(oct5Record.redHours, 0);

  // Day 6 (Oct 6): Clean!
  const oct6Record = yuiSummary.dailyRecords.find((r) => r.dateKey === '2026-10-06');
  assert.ok(oct6Record);
  assert.equal(oct6Record.redCardsCount, 0, 'Oct 6 should be clean because due date was 07 Oct');
  assert.equal(oct6Record.cleanCardsCount, 1);
  assert.equal(oct6Record.redHours, 0);

  // Day 7 (Oct 7): Yellow all day on Due Date (0 Red under 3-stage workday timing)
  const oct7Record = yuiSummary.dailyRecords.find((r) => r.dateKey === '2026-10-07');
  assert.ok(oct7Record);
  assert.equal(oct7Record.redCardsCount, 0, 'Oct 7 is Due Date (Yellow all day, 0 Red)');
  assert.equal(oct7Record.redHours, 0);

  // Day 8 (Oct 8): Red from 08:00 until updated at 10:21 (2.4h rounded from 2h21m, NOT 134h!)
  const oct8Record = yuiSummary.dailyRecords.find((r) => r.dateKey === '2026-10-08');
  assert.ok(oct8Record);
  assert.equal(oct8Record.redCardsCount, 1, 'Oct 8 turns Red at 08:00 until cleared at 10:21');
  assert.equal(oct8Record.redHours, 2.4);
  assert.equal(oct8Record.redCardDetails[0].overdueWorkingHours, 2.4, 'Overdue hours should be 2.4h from Oct 8 08:00, NOT 134h');
});

test('leaderboard-daily-sampling Regression: closing all open cards after clean working days retains 50 XP Card Health', () => {
  const users = [{ id: 'user-closer', name: 'Top Closer' }];
  // Rep held 1 active deal cleanly on Oct 1 and Oct 2 (past 23:00 cutoff), then closed (WON) it on Oct 3 morning.
  // On Oct 5 (Monday), activeCardsCount is 0, while totalCardHours across Oct 1-2 is 18h with 0% Red Rate!
  const closedWonDeal: KanbanCardDTO = {
    id: 'deal-won',
    topic: 'Closed Won Deal',
    type: 'SALES_DEAL',
    status: 'WON',
    value: 500000,
    currency: 'THB',
    dueDate: null,
    goodsReadyDate: null,
    goodsLoadingDate: null,
    pipelineStageId: 'stage-won',
    ownerId: 'user-closer',
    closedAt: createBangkokDate(2026, 9, 3, 10, 0, 0),
    oemProgress: null,
    lossReason: null,
    reserveId: null,
    invoiceId: null,
    isPinned: false,
    hotNote: null,
    createdAt: createBangkokDate(2026, 8, 28, 10, 0, 0),
    updatedAt: createBangkokDate(2026, 9, 2, 18, 0, 0),
    company: { id: 'comp-won', name: 'Winner Co', displayName: 'Winner Co' },
    owner: { id: 'user-closer', name: 'Top Closer', email: null, image: null, departments: [] },
    teamMembers: [],
    activityLogs: [
      {
        id: 'log-won-update',
        content: 'Confirmed PO and signed contract',
        type: 'COMMENT',
        createdAt: createBangkokDate(2026, 9, 1, 10, 0, 0),
        user: { name: 'Top Closer', image: null },
      },
    ],
  };

  const sampling = calculateDailySamplingForMonth({
    departmentUsers: users,
    deals: [closedWonDeal],
    month: 10,
    year: 2026,
    companyHolidays: new Set(['2026-10-03']),
    leavesByUser: new Map(),
    asOfDate: createBangkokDate(2026, 9, 5, 15, 0, 0),
  });

  const summary = sampling.get('user-closer')!;
  assert.ok(summary);
  assert.equal(summary.currentActiveCards, 0, 'Currently has 0 open cards on Oct 5');
  assert.equal(summary.totalCardHours, 18, 'Worked 2 clean days (18 card-hours) earlier in the month');
  assert.equal(summary.avgMonthlyRedRate, 0);
  assert.equal(summary.totalCardHealthXp, 30, 'Must retain 30 XP instead of dropping to 0 XP when closing last deal');
  assert.equal(summary.kpiStatus, 'Perfect');
});

test('leaderboard-daily-sampling v2: [TIER:0H] notes do not reset timer and 3-Stage Due Date stays clean on Due Date & turns Red next workday 08:00', () => {
  const users = [{ id: 'user-rep', name: 'Rep' }];

  const dealDueToday: KanbanCardDTO = {
    id: 'deal-due-today',
    topic: '2-Stage Due Date Deal',
    type: 'SALES_DEAL',
    status: 'OPEN',
    value: 80000,
    currency: 'THB',
    dueDate: createBangkokDate(2026, 9, 5), // Due Oct 5, 2026
    goodsReadyDate: null,
    goodsLoadingDate: null,
    pipelineStageId: 'stage-1',
    ownerId: 'user-rep',
    closedAt: null,
    oemProgress: null,
    lossReason: null,
    reserveId: null,
    invoiceId: null,
    isPinned: false,
    hotNote: null,
    createdAt: createBangkokDate(2026, 8, 25),
    updatedAt: createBangkokDate(2026, 9, 5, 11, 0),
    company: { id: 'comp-due', name: 'Due Co', displayName: 'Due Co' },
    owner: { id: 'user-rep', name: 'Rep', email: null, image: null, departments: [] },
    teamMembers: [],
    activityLogs: [
      // Shallow [TIER:0H] note posted on Oct 5 at 11:00 must NOT clear Due Date!
      {
        id: 'log-0h',
        content: '[TIER:0H] ok',
        type: 'COMMENT',
        createdAt: createBangkokDate(2026, 9, 5, 11, 0),
        user: { name: 'Rep', image: null },
      },
      {
        id: 'log-due',
        content: '[DUE DATE: 05 Oct 2026]\nReason: Customer promised PO on Monday',
        type: 'COMMENT',
        createdAt: createBangkokDate(2026, 9, 1, 10, 0),
        user: { name: 'Rep', image: null },
      },
    ],
  };

  // 1. Sampled at 14:00 on Oct 5 (Due Today Amber window before 17:00) -> Clean (0 Red Cards)!
  const afternoonSampling = calculateDailySamplingForMonth({
    departmentUsers: users,
    deals: [dealDueToday],
    month: 10,
    year: 2026,
    companyHolidays: new Set(['2026-10-03']),
    leavesByUser: new Map(),
    asOfDate: createBangkokDate(2026, 9, 5, 14, 0, 0),
  });
  const afternoonRec = afternoonSampling
    .get('user-rep')!
    .dailyRecords.find((r) => r.dateKey === '2026-10-05')!;
  assert.equal(afternoonRec.redCardsCount, 0, 'Must be Amber Due Today (0 Red) before 17:00');

  // 2. Sampled at 23:00 on Oct 5 (still Due Date under 3-stage timing -> Yellow / 0 Red)
  const nightSampling = calculateDailySamplingForMonth({
    departmentUsers: users,
    deals: [dealDueToday],
    month: 10,
    year: 2026,
    companyHolidays: new Set(['2026-10-03']),
    leavesByUser: new Map(),
    asOfDate: createBangkokDate(2026, 9, 5, 23, 0, 0),
  });
  const nightRec = nightSampling
    .get('user-rep')!
    .dailyRecords.find((r) => r.dateKey === '2026-10-05')!;
  assert.equal(nightRec.redCardsCount, 0, 'Due Date stays Yellow all day (0 Red on Oct 5)');

  // 3. Sampled on Oct 6 at 17:00 (next working day without real >= +9h/+27h update) -> Red (9h missed workday)!
  const nextDaySampling = calculateDailySamplingForMonth({
    departmentUsers: users,
    deals: [dealDueToday],
    month: 10,
    year: 2026,
    companyHolidays: new Set(['2026-10-03']),
    leavesByUser: new Map(),
    asOfDate: createBangkokDate(2026, 9, 6, 17, 0, 0),
  });
  const nextDayRec = nextDaySampling
    .get('user-rep')!
    .dailyRecords.find((r) => r.dateKey === '2026-10-06')!;
  assert.equal(nextDayRec.redCardsCount, 1, '[TIER:0H] note must NOT clear Due Date; turns Red next working day at 08:00');
  assert.equal(nextDayRec.redHours, 9);
});

test('leaderboard-daily-sampling v2.2: Heavy-Load Shield records graceDaysCount when holding >= 15 active cards with only 1 red card', () => {
  const users = [{ id: 'user-heavy', name: 'YUI' }];
  const deals: KanbanCardDTO[] = Array.from({ length: 16 }, (_, idx) => ({
    id: `deal-heavy-${idx + 1}`,
    topic: `Export Deal #${idx + 1}`,
    type: 'SALES_DEAL',
    status: 'OPEN',
    value: 100_000,
    currency: 'THB',
    // Card #1 expired yesterday -> 1 Red Card; Cards #2-#16 have future due dates -> 15 Clean Cards
    dueDate: idx === 0 ? createBangkokDate(2026, 8, 30) : createBangkokDate(2026, 9, 20),
    goodsReadyDate: null,
    goodsLoadingDate: null,
    pipelineStageId: 'stage-1',
    ownerId: 'user-heavy',
    closedAt: null,
    oemProgress: null,
    lossReason: null,
    reserveId: null,
    invoiceId: null,
    isPinned: false,
    hotNote: null,
    createdAt: createBangkokDate(2026, 8, 20),
    updatedAt: createBangkokDate(2026, 8, 30),
    company: { id: `comp-${idx}`, name: `Co ${idx}`, displayName: `Co ${idx}` },
    owner: { id: 'user-heavy', name: 'YUI', email: null, image: null, departments: [] },
    teamMembers: [],
    activityLogs: [],
  }));

  const sampling = calculateDailySamplingForMonth({
    departmentUsers: users,
    deals,
    month: 10,
    year: 2026,
    companyHolidays: new Set(),
    leavesByUser: new Map(),
    asOfDate: createBangkokDate(2026, 9, 1, 23, 0, 0),
  });

  const heavySummary = sampling.get('user-heavy')!;
  assert.equal(heavySummary.currentActiveCards, 16);
  assert.equal(heavySummary.currentRedCards, 1);
  assert.equal(heavySummary.cleanDaysCount, 0);
  assert.equal(heavySummary.graceDaysCount, 1);
  assert.equal(heavySummary.dailyRecords[0].isGraceShieldDay, true);
});





