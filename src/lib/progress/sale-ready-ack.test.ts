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

test('pickNaturalAutoAckOffsetSeconds stays within 25m–42m and avoids exact :00 round minutes', () => {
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

test('computeSaleReadySlaSchedule strictly honors 60 working minutes and wraps cleanly across 17:00 boundary', () => {
  // Normal workday 14:00 -> deadline 15:00, auto-ack between 14:25 and 14:42
  const start = createBangkokDate(2026, 10, 30, 14, 0, 0);
  const sched = computeSaleReadySlaSchedule(start, new Set(), new Set(), [0.5, 0.5]);
  assert.equal(sched.slaStartedAt.getTime(), start.getTime());
  assert.equal(
    sched.slaDeadlineAt.getTime() - sched.slaStartedAt.getTime(),
    SALE_READY_SLA_MINUTES * 60 * 1000
  );
  assert.ok(sched.scheduledAutoAckAt.getTime() > sched.slaStartedAt.getTime());
  assert.ok(sched.scheduledAutoAckAt.getTime() < sched.slaDeadlineAt.getTime());

  // Near end of day 16:45 -> 15 working mins left today + 45 working mins tomorrow morning = 08:45 next day
  const nearEnd = createBangkokDate(2026, 10, 30, 16, 45, 0);
  const wrapSched = computeSaleReadySlaSchedule(nearEnd, new Set(), new Set(), [0.5, 0.5]);
  const deadlineParts = toBangkokDateParts(wrapSched.slaDeadlineAt);
  const autoParts = toBangkokDateParts(wrapSched.scheduledAutoAckAt);
  assert.equal(deadlineParts.month, 11); // Dec 1
  assert.equal(deadlineParts.date, 1);
  assert.equal(deadlineParts.hours, 8);
  assert.equal(deadlineParts.minutes, 45);
  assert.equal(autoParts.month, 11);
  assert.equal(autoParts.date, 1);
  assert.equal(autoParts.hours, 8);
  assert.ok(autoParts.minutes >= 10 && autoParts.minutes <= 27);
});

test('buildCustomerLoadingChatMessage and buildSaleReadyActivityNote match exact English customer & activity templates', () => {
  const readyDate = createBangkokDate(2026, 10, 25, 0, 0, 0);
  const freeUntil = computeFreeStorageUntilDate(readyDate);
  const msg = buildCustomerLoadingChatMessage({
    companyName: 'Ahmed Hamood',
    confirmedReadyDate: readyDate,
    freeStorageUntilDate: freeUntil,
  });

  assert.match(msg, /^Hi Ahmed Hamood 😊/);
  assert.match(msg, /📦 Order Ready Date: 25 November 2026/);
  assert.match(msg, /Kindly arrange loading within 15 days from the date your goods are ready at our warehouse\./);
  assert.match(msg, /transfer your goods to an external warehouse due to our limited storage capacity\./);
  assert.match(msg, /send us the booking confirmation document as soon as possible/);
  assert.doesNotMatch(msg, /Please reply "Acknowledged"/);
  assert.match(msg, /Thank you for your kind understanding and cooperation\. 🙏$/);
  assert.doesNotMatch(msg, /Reserve ID/i);
  assert.doesNotMatch(msg, /Card Title/i);

  const note = buildSaleReadyActivityNote({
    confirmedReadyDate: readyDate,
    freeStorageUntilDate: freeUntil,
    companyName: 'Ahmed Hamood',
    codeName: 'ABC1234',
  });
  assert.equal(
    note,
    'แจ้งลูกค้าเกี่ยวกับวันที่สินค้าพร้อมโหลดเรียบร้อยแล้ว (📦 Order Ready Date: 25 November 2026) และขอให้ลูกค้าทำการยืนยันวันที่จะโหลดด่วนที่สุด'
  );
});

test('Global Sale Ready SLA Popup, Cron route, Production Board badge, and Stage 4 quick loading date are wired cleanly', async () => {
  const { readFileSync } = await import('node:fs');
  const headerSrc = readFileSync(new URL('../../components/layout/Header.tsx', import.meta.url), 'utf8');
  const progressActionSrc = readFileSync(new URL('../actions/progress-flow.ts', import.meta.url), 'utf8');
  const progressTabSrc = readFileSync(new URL('../../components/pipeline/DealProgressTab.tsx', import.meta.url), 'utf8');
  const pipelineViewSrc = readFileSync(new URL('../../components/pipeline/PipelineView.tsx', import.meta.url), 'utf8');
  const cronSrc = readFileSync(new URL('../../app/api/cron/sale-ready-sla/route.ts', import.meta.url), 'utf8');

  assert.match(headerSrc, /GlobalFactoryReadyAlertStack/);
  assert.match(headerSrc, /sale-ready-alert/);
  assert.match(progressActionSrc, /createAndDispatchSaleReadyAckAlert/);
  assert.match(progressActionSrc, /case "SET_CONFIRMED_LOADING_DATE":/);
  assert.match(progressTabSrc, /SET_CONFIRMED_LOADING_DATE/);
  assert.match(progressTabSrc, /\+ ระบุวันโหลด/);
  assert.match(pipelineViewSrc, /opsPendingCount/);
  assert.match(cronSrc, /reconcileDueSaleReadyAckAlerts/);
});
