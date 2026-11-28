import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCustomerLoadingChatMessage,
  buildSaleReadyActivityNote,
  computeFreeStorageUntilDate,
  computeSaleReadySlaSchedule,
  pickNaturalAutoAckOffsetSeconds,
  SALE_READY_AUTO_ACK_MAX_SECONDS,
  SALE_READY_AUTO_ACK_MIN_SECONDS,
  SALE_READY_SLA_MINUTES,
  snapToWorkingWindowStart,
} from './sale-ready-ack';
import { createBangkokDate, toBangkokDateParts } from '@/lib/business-days';

test('snapToWorkingWindowStart keeps working-hour timestamps and snaps off-hours/weekends/holidays/leaves to 08:00 next workday', () => {
  // Monday 2026-11-30 10:15 Bangkok (working hours) -> unchanged
  const duringWork = createBangkokDate(2026, 10, 30, 10, 15, 22);
  assert.equal(snapToWorkingWindowStart(duringWork).getTime(), duringWork.getTime());

  // Monday 2026-11-30 17:05 Bangkok (after 17:00) -> Tuesday 2026-12-01 08:00 Bangkok
  const afterWork = createBangkokDate(2026, 10, 30, 17, 5, 0);
  const snappedAfter = toBangkokDateParts(snapToWorkingWindowStart(afterWork));
  assert.equal(snappedAfter.year, 2026);
  assert.equal(snappedAfter.month, 11); // Dec
  assert.equal(snappedAfter.date, 1);
  assert.equal(snappedAfter.hours, 8);
  assert.equal(snappedAfter.minutes, 0);

  // Saturday 2026-11-28 17:10 -> skips Sunday 2026-11-29 -> Monday 2026-11-30 08:00
  const satEvening = createBangkokDate(2026, 10, 28, 17, 10, 0);
  const snappedMon = toBangkokDateParts(snapToWorkingWindowStart(satEvening));
  assert.equal(snappedMon.date, 30);
  assert.equal(snappedMon.hours, 8);

  // Skip company holiday + owner personal leave
  const holidays = new Set(['2026-11-30']);
  const ownerLeaves = new Set(['2026-12-01']);
  const snappedWed = toBangkokDateParts(
    snapToWorkingWindowStart(satEvening, holidays, ownerLeaves)
  );
  assert.equal(snappedWed.month, 11); // Dec
  assert.equal(snappedWed.date, 2);
  assert.equal(snappedWed.hours, 8);
});

test('pickNaturalAutoAckOffsetSeconds stays within 8m30s–12m45s and avoids exact :00 round minutes', () => {
  for (let i = 0; i <= 20; i++) {
    for (let j = 0; j <= 20; j++) {
      const sec = pickNaturalAutoAckOffsetSeconds(i / 20, j / 20);
      assert.ok(
        sec >= SALE_READY_AUTO_ACK_MIN_SECONDS && sec <= SALE_READY_AUTO_ACK_MAX_SECONDS,
        `Expected ${sec} within [${SALE_READY_AUTO_ACK_MIN_SECONDS}, ${SALE_READY_AUTO_ACK_MAX_SECONDS}]`
      );
      assert.notEqual(sec % 60, 0, `Expected non-round second, got ${sec}`);
    }
  }
});

test('computeSaleReadySlaSchedule strictly honors 15 working minutes and wraps cleanly across 17:00 boundary', () => {
  // Normal workday 14:00 -> deadline 14:15, auto-ack between 14:08:30 and 14:12:45
  const start = createBangkokDate(2026, 10, 30, 14, 0, 0);
  const sched = computeSaleReadySlaSchedule(start, new Set(), new Set(), [0.5, 0.5]);
  assert.equal(sched.slaStartedAt.getTime(), start.getTime());
  assert.equal(
    sched.slaDeadlineAt.getTime() - sched.slaStartedAt.getTime(),
    SALE_READY_SLA_MINUTES * 60 * 1000
  );
  assert.ok(sched.scheduledAutoAckAt.getTime() > sched.slaStartedAt.getTime());
  assert.ok(sched.scheduledAutoAckAt.getTime() < sched.slaDeadlineAt.getTime());

  // Near end of day 16:55 -> 5 working mins left today + 10 working mins tomorrow morning = 08:10 next day
  const nearEnd = createBangkokDate(2026, 10, 30, 16, 55, 0);
  const wrapSched = computeSaleReadySlaSchedule(nearEnd, new Set(), new Set(), [0.5, 0.5]);
  const deadlineParts = toBangkokDateParts(wrapSched.slaDeadlineAt);
  const autoParts = toBangkokDateParts(wrapSched.scheduledAutoAckAt);
  assert.equal(deadlineParts.month, 11); // Dec 1
  assert.equal(deadlineParts.date, 1);
  assert.equal(deadlineParts.hours, 8);
  assert.equal(deadlineParts.minutes, 10);
  assert.equal(autoParts.month, 11);
  assert.equal(autoParts.date, 1);
  assert.equal(autoParts.hours, 8);
  assert.ok(autoParts.minutes >= 3 && autoParts.minutes <= 8);
});

test('buildCustomerLoadingChatMessage produces warm chat English without internal IDs and soft 15-day storage wording', () => {
  const readyDate = createBangkokDate(2026, 10, 30, 0, 0, 0);
  const freeUntil = computeFreeStorageUntilDate(readyDate);
  const msg = buildCustomerLoadingChatMessage({
    companyName: 'Auday',
    confirmedReadyDate: readyDate,
    freeStorageUntilDate: freeUntil,
  });

  assert.match(msg, /Hi Auday/);
  assert.match(msg, /30 Nov 2026/);
  assert.match(msg, /15 Dec 2026/);
  assert.match(msg, /15 days/i);
  assert.match(msg, /warehouse is currently quite tight on space/i);
  assert.match(msg, /reply to confirm your preferred loading date/i);
  assert.doesNotMatch(msg, /Reserve ID/i);
  assert.doesNotMatch(msg, /Card Title/i);

  const note = buildSaleReadyActivityNote({
    confirmedReadyDate: readyDate,
    freeStorageUntilDate: freeUntil,
    companyName: 'Auday',
    codeName: 'ABC1234',
  });
  assert.match(note, /30 Nov 2026/);
  assert.match(note, /15 Dec 2026/);
  assert.match(note, /ABC1234/);
  assert.match(note, /Auday/);
});

test('Global Sale Ready SLA Popup, Cron route, and Production Board badge are wired cleanly', async () => {
  const { readFileSync } = await import('node:fs');
  const headerSrc = readFileSync(new URL('../../components/layout/Header.tsx', import.meta.url), 'utf8');
  const progressActionSrc = readFileSync(new URL('../actions/progress-flow.ts', import.meta.url), 'utf8');
  const pipelineViewSrc = readFileSync(new URL('../../components/pipeline/PipelineView.tsx', import.meta.url), 'utf8');
  const cronSrc = readFileSync(new URL('../../app/api/cron/sale-ready-sla/route.ts', import.meta.url), 'utf8');

  assert.match(headerSrc, /GlobalFactoryReadyAlertStack/);
  assert.match(headerSrc, /sale-ready-alert/);
  assert.match(progressActionSrc, /createAndDispatchSaleReadyAckAlert/);
  assert.match(pipelineViewSrc, /opsPendingCount/);
  assert.match(cronSrc, /reconcileDueSaleReadyAckAlerts/);
});
