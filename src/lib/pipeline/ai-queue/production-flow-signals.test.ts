import test from "node:test";
import assert from "node:assert/strict";
import {
  extractProductionFlowSignal,
  formatProductionFlowForAiPrompt,
  hasConfirmedProductionStartSignal,
  hasCustomerPostponeSignal,
} from "./production-flow-signals";

test("production-flow-signals: Stage 4 SALE_CONFIRM_LOADING triggers Sale closed-loop customer notification with real Factory ready date", () => {
  const signal = extractProductionFlowSignal({
    progressBoardBucket: "READY_CONFIRMED",
    progressCurrentStepTitle: "รับทราบและแจ้งลูกค้า",
    factoryConfirmedReadyDate: "2027-01-18T00:00:00.000Z",
    factoryReadyDateAcknowledgedAt: null,
    flowStatus: "ACTIVE",
    steps: [
      { order: 1, code: "RESERVE_BOOKING", title: "เปิดใบจอง", status: "COMPLETED", ownerDepartmentName: "Export" },
      { order: 2, code: "WAREHOUSE_PLAN", title: "ลงแผนผลิตสินค้า", status: "COMPLETED", ownerDepartmentName: "Warehouse" },
      {
        order: 3,
        code: "FACTORY_CONFIRM",
        title: "ยืนยันแผนเข้าคลัง",
        status: "COMPLETED",
        ownerDepartmentName: "Factory",
        dataJson: { factoryDecision: "CONFIRMED", confirmedReadyDate: "2027-01-18" },
      },
      { order: 4, code: "SALE_CONFIRM_LOADING", title: "รับทราบและแจ้งลูกค้า", status: "ACTIVE", ownerDepartmentName: "Export" },
    ],
    now: new Date("2026-12-20T10:00:00+07:00"),
  });

  assert.ok(signal);
  assert.equal(signal.waitingOn, "SALE");
  assert.equal(signal.blockedByInternalOps, false);
  assert.equal(signal.actionTrigger, "NOTIFY_CUSTOMER_READY_DATE");
  assert.equal(signal.confirmedReadyDateIso, "2027-01-18");
  assert.match(signal.statusLabel, /Your turn/i);
  assert.match(signal.detailHint || "", /18 Jan 2027/);
});

test("production-flow-signals: Stage 3 PENDING_MATERIAL marks blockedByInternalOps=true and exposes ETA + pending items", () => {
  const signal = extractProductionFlowSignal({
    progressBoardBucket: "PENDING_MATERIAL",
    progressCurrentStepTitle: "ยืนยันแผนเข้าคลัง",
    progressSlaDueAt: "2026-12-18T10:00:00+07:00",
    flowStatus: "ACTIVE",
    steps: [
      { order: 1, code: "RESERVE_BOOKING", title: "เปิดใบจอง", status: "COMPLETED", ownerDepartmentName: "Export" },
      { order: 2, code: "WAREHOUSE_PLAN", title: "ลงแผนผลิตสินค้า", status: "COMPLETED", ownerDepartmentName: "Warehouse" },
      {
        order: 3,
        code: "FACTORY_CONFIRM",
        title: "ยืนยันแผนเข้าคลัง",
        status: "PENDING",
        ownerDepartmentName: "Factory",
        dataJson: {
          factoryDecision: "PENDING",
          estimatedReadyDate: "2027-01-28",
          pendingReason: "รอขวดและฝาปั๊มจากซัพพลายเออร์",
          pendingItems: [
            { id: "m1", category: "EQUIPMENT", itemName: "Orange Jar 50g", received: false },
            { id: "m2", category: "EQUIPMENT", itemName: "Already Arrived Box", received: true },
          ],
        },
      },
      { order: 4, code: "SALE_CONFIRM_LOADING", title: "รับทราบและแจ้งลูกค้า", status: "LOCKED", ownerDepartmentName: "Export" },
    ],
    now: new Date("2026-12-20T10:00:00+07:00"),
  });

  assert.ok(signal);
  assert.equal(signal.waitingOn, "FACTORY");
  assert.equal(signal.blockedByInternalOps, true);
  assert.equal(signal.slaOverdue, true);
  assert.equal(signal.actionTrigger, "NOTIFY_CUSTOMER_FACTORY_DELAY");
  assert.deepEqual(signal.pendingMaterialNames, ["Orange Jar 50g"]);
  assert.match(signal.detailHint || "", /Orange Jar 50g/);
  assert.match(signal.detailHint || "", /28 Jan 2027/);
});

test("production-flow-signals: Warehouse stage marks waitingOn=WAREHOUSE and blockedByInternalOps=true", () => {
  const signal = extractProductionFlowSignal({
    progressBoardBucket: "WAITING_PLAN",
    progressCurrentStepTitle: "ลงแผนผลิตสินค้า",
    flowStatus: "ACTIVE",
    steps: [
      { order: 1, code: "RESERVE_BOOKING", title: "เปิดใบจอง", status: "COMPLETED", ownerDepartmentName: "Export" },
      { order: 2, code: "WAREHOUSE_PLAN", title: "ลงแผนผลิตสินค้า", status: "ACTIVE", ownerDepartmentName: "Warehouse" },
    ],
    now: new Date("2026-12-20T10:00:00+07:00"),
  });

  assert.ok(signal);
  assert.equal(signal.waitingOn, "WAREHOUSE");
  assert.equal(signal.blockedByInternalOps, true);
  assert.equal(signal.actionTrigger, "WAITING_WAREHOUSE");
  assert.match(signal.statusLabel, /Waiting on Warehouse/i);
});

test("production-flow-signals: Post-confirmation Factory Delay AWAITING_EXPORT hands back to Sale to notify customer", () => {
  const signal = extractProductionFlowSignal({
    progressBoardBucket: "POSTPONED",
    flowStatus: "ACTIVE",
    steps: [
      { order: 1, code: "RESERVE_BOOKING", title: "เปิดใบจอง", status: "COMPLETED", ownerDepartmentName: "Export" },
      { order: 2, code: "WAREHOUSE_PLAN", title: "ลงแผนผลิตสินค้า", status: "COMPLETED", ownerDepartmentName: "Warehouse" },
      { order: 3, code: "FACTORY_CONFIRM", title: "ยืนยันแผนเข้าคลัง", status: "COMPLETED", ownerDepartmentName: "Factory" },
      { order: 4, code: "SALE_CONFIRM_LOADING", title: "รับทราบและแจ้งลูกค้า", status: "COMPLETED", ownerDepartmentName: "Export" },
      {
        order: 5,
        code: "CUSTOMER_POSTPONE",
        title: "เปลี่ยนแปลงแผน",
        status: "ACTIVE",
        dataJson: {
          postponeRounds: [
            {
              id: "r1",
              branch: "FACTORY",
              roundNumber: 1,
              createdAt: "2026-12-19T08:00:00Z",
              reason: "Packaging arrived late",
              factoryDelayStage: "AWAITING_EXPORT",
              confirmedReadyDate: "2027-01-25",
              isResolved: false,
            },
          ],
        },
      },
    ],
    now: new Date("2026-12-20T10:00:00+07:00"),
  });

  assert.ok(signal);
  assert.equal(signal.waitingOn, "SALE");
  assert.equal(signal.blockedByInternalOps, false);
  assert.equal(signal.actionTrigger, "NOTIFY_CUSTOMER_READY_DATE");
  assert.equal(signal.confirmedReadyDateIso, "2027-01-25");
});

test("production-flow-signals: distinguishes confirmed deposit from unpaid deposit chasing without false positives", () => {
  assert.equal(
    hasConfirmedProductionStartSignal("ดีลนี้ลูกค้า Humphrey อยู่ระหว่าง รอการชำระเงินมัดจำ 30% สำหรับ 2 ตู้"),
    false
  );
  assert.equal(
    hasConfirmedProductionStartSignal("ติดตามสถานะการชำระเงินมัดจำ 30% จากลูกค้า"),
    false
  );
  assert.equal(
    hasConfirmedProductionStartSignal("ลูกค้าโอนมัดจำแล้ว 30% พร้อมเริ่มผลิตได้เลยครับ"),
    true
  );
  assert.equal(
    hasCustomerPostponeSignal("ลูกค้าแจ้งขอเลื่อนวันโหลดตู้จาก 13 ม.ค. เป็น 20 ม.ค."),
    true
  );

  // Format AI prompt includes real Factory/Warehouse details
  const promptText = formatProductionFlowForAiPrompt({
    flowStatus: "ACTIVE",
    steps: [
      { order: 2, code: "WAREHOUSE_PLAN", title: "ลงแผนผลิตสินค้า", status: "COMPLETED", ownerDepartmentName: "Warehouse", dataJson: { codeName: "WH-HUMP-08" } },
      { order: 3, code: "FACTORY_CONFIRM", title: "ยืนยันแผนเข้าคลัง", status: "COMPLETED", ownerDepartmentName: "Factory", dataJson: { confirmedReadyDate: "2027-01-18" } },
    ],
  });
  assert.match(promptText, /WH-HUMP-08/);
  assert.match(promptText, /18 Jan 2027/);
});
