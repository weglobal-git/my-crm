import test from "node:test";
import assert from "node:assert/strict";
import {
  buildPipelineAiQueueResponse,
  findSameAccountExternalReplyConflicts,
  type PipelineAiQueueCandidate,
  type PipelineAiQueueItemDTO,
} from "./ai-queue-core";
import {
  buildDealDecisionOptions,
  buildUpcomingBangkokCalendarHint,
  buildWorkingDayDueDatePresets,
} from "./decision-options";
import { extractCachedOverviewHeadline } from "@/lib/ai-agent/overview/snapshot-codec";

function makeCandidate(
  overrides: Partial<PipelineAiQueueCandidate> = {}
): PipelineAiQueueCandidate {
  return {
    id: "deal-1",
    topic: "Carebeau Keratin Export",
    companyId: "comp-1",
    companyName: "Manila Beauty Co",
    stageName: "Quotation",
    ownerId: "u-1",
    ownerName: "Alice",
    value: 150000,
    currency: "THB",
    aiEnabled: true,
    hasPendingAiPlan: false,
    aiRiskLevel: null,
    unansweredGmail: false,
    unansweredWhatsapp: false,
    unansweredLine: false,
    latestCustomerMsgAt: null,
    isRedOverdue: false,
    isYellowDueToday: false,
    dueDate: null,
    progressCurrentStepTitle: null,
    progressSlaOverdue: false,
    cachedHeadline: null,
    cachedClosingNote: null,
    cachedOverviewAt: null,
    cachedOverviewScope: null,
    updatedAt: "2026-12-18T02:00:00.000Z",
    ...overrides,
  };
}

test("ai-queue-core: ranks Pending AI Plan & Unreplied Channels ahead of overdue & watching deals", () => {
  const res = buildPipelineAiQueueResponse([
    makeCandidate({ id: "watching", topic: "Calm Deal" }),
    makeCandidate({ id: "overdue", topic: "Late Deal", isRedOverdue: true }),
    makeCandidate({
      id: "gmail",
      topic: "Gmail Buyer",
      unansweredGmail: true,
    }),
    makeCandidate({
      id: "pending-wa",
      topic: "Urgent WhatsApp",
      hasPendingAiPlan: true,
      unansweredWhatsapp: true,
    }),
  ]);

  assert.equal(res.totalTracked, 4);
  assert.equal(res.actionRequiredCount, 3);
  assert.equal(res.criticalCount, 2);
  assert.equal(res.unrepliedChannelCount, 2);
  assert.equal(res.pendingPlanCount, 1);

  assert.deepEqual(
    res.items.map((i) => i.id),
    ["pending-wa", "gmail", "overdue", "watching"]
  );
  assert.equal(res.items[0].urgency, "CRITICAL");
  assert.equal(res.items[0].primaryTab, "whatsapp");
  assert.equal(res.items[1].primaryTab, "gmail");
  assert.equal(res.items[2].urgency, "ACTION_NEEDED");
  assert.equal(res.items[3].urgency, "WATCHING");
});

test("snapshot-codec: extractCachedOverviewHeadline prefers holistic all scope over activity", () => {
  const raw = {
    scopedOverviews: {
      activity: {
        scope: "activity",
        leadBeforeHighlight: "Activity:",
        highlightedPhrase: "Old activity line",
        leadAfterHighlight: "",
        closingNote: "Activity next",
        generatedAt: "2026-12-18T01:00:00.000Z",
      },
      all: {
        scope: "all",
        leadBeforeHighlight: "All Channels:",
        highlightedPhrase: "Customer confirmed PO via Gmail and asked carton count on WhatsApp",
        leadAfterHighlight: "",
        closingNote: "Reply Gmail with final PI",
        generatedAt: "2026-12-18T02:00:00.000Z",
      },
    },
  };

  const extracted = extractCachedOverviewHeadline(raw, "Fallback text");
  assert.equal(extracted.scope, "all");
  assert.match(extracted.headline || "", /Customer confirmed PO via Gmail/);
  assert.equal(extracted.closingNote, "Reply Gmail with final PI");
});

test("findSameAccountExternalReplyConflicts blocks accidental duplicate replies on same customer while ignoring General/Internal", () => {
  const makeReadyItem = (
    id: string,
    topic: string,
    companyId: string,
    companyName: string,
    hasExternalReply: boolean
  ): PipelineAiQueueItemDTO => ({
    ...buildPipelineAiQueueResponse([
      makeCandidate({ id, topic, companyId, companyName, hasPendingAiPlan: true }),
    ]).items[0],
    pendingPlan: {
      id: `plan-${id}`,
      opportunityId: id,
      threadId: null,
      triggerSource: "AI_MANAGER_BATCH",
      sourceMessageIds: [],
      sourcePreviews: [],
      humanAdvice: null,
      summaryHeadline: "Draft reply",
      status: "PENDING",
      confidence: 0.9,
      decidedById: null,
      decidedByName: null,
      decidedAt: null,
      cancelReasonTag: null,
      createdAt: "2026-12-18T03:00:00.000Z",
      steps: [
        {
          id: `step-${id}`,
          planId: `plan-${id}`,
          stepOrder: 1,
          actionType: hasExternalReply ? "SEND_EXTERNAL_REPLY" : "CREATE_TODO",
          requiresHumanConfirm: true,
          title: "Step 1",
          proposedPayload: hasExternalReply
            ? { channel: "WHATSAPP_COEX", replyText: "Hi Humphrey" }
            : { content: "Call buyer" },
          finalPayload: null,
          status: "PENDING",
          feedbackScore: null,
          appliedRuleIds: [],
          executedResult: null,
          errorMessage: null,
        },
      ],
    },
  });

  const conflicts = findSameAccountExternalReplyConflicts([
    makeReadyItem("d1", "Order 12/26 (ตู้7)", "comp-h", "Humphrey", true),
    makeReadyItem("d2", "Order 12/26 (ตู้8)", "comp-h", "Humphrey", true),
    makeReadyItem("d3", "Task 1", "comp-gen", "General", true),
    makeReadyItem("d4", "Task 2", "comp-gen", "General", true),
    makeReadyItem("d5", "Internal Note", "comp-other", "JNV", false),
    makeReadyItem("d6", "Internal Note 2", "comp-other", "JNV", false),
  ]);

  assert.equal(conflicts.length, 1);
  assert.equal(conflicts[0].companyName, "Humphrey");
  assert.deepEqual(conflicts[0].dealTopics, ["Order 12/26 (ตู้7)", "Order 12/26 (ตู้8)"]);
});

test("decision-options: skips Sundays, company holidays, and owner leave days for Due Date presets", () => {
  // Friday 2026-12-18 (Bangkok); Sat 19 is company holiday, Sun 20 is Sunday, Mon 21 is owner leave -> next workday MUST be Tue 2026-12-22!
  const now = new Date("2026-12-18T04:00:00.000Z");
  const presets = buildWorkingDayDueDatePresets(
    now,
    new Set(["2026-12-19", "2026-12-21"])
  );
  assert.equal(presets[0].dateIso, "2026-12-22");
  assert.equal(presets[1].dateIso, "2026-12-24");
  assert.equal(presets[2].dateIso, "2026-12-26");

  const calHint = buildUpcomingBangkokCalendarHint(now, ["2026-12-19"]);
  assert.match(calHint, /จันทร์\/Mon 2026-12-21/);
  assert.match(calHint, /2026-12-19 \(วันหยุดบริษัท\)/);
});

test("decision-options: Sales-First ranking prioritizes closing actions (WhatsApp/Gmail/Call) ahead of postponing Due Dates", () => {
  const now = new Date("2026-12-18T05:00:00.000Z");

  // Case 1: Offline/Thai-phone card (DITP / JNV) -> Update Activity is #1 Recommended (NOT Call overseas / NOT Set Due Date!)
  const jnvOptions = buildDealDecisionOptions({
    dealTopic: "ทักทายหลัง Visit (JNV)",
    cachedClosingNote: "โทรตามคุณฝน 065-9855733",
    cachedHeadline: null,
    lastActivityAt: "2026-11-20T05:00:00.000Z",
    siblingOpenDealCount: 1,
    whatsapp: null,
    gmail: null,
    companyHolidays: [],
    ownerLeaveDates: [],
    now,
  });
  assert.deepEqual(
    jnvOptions.map((o) => o.kind),
    ["LOG_UPDATE", "SET_DUE_DATE"]
  );
  assert.equal(jnvOptions[0].recommended, true);
  assert.equal(jnvOptions[0].label, "Update Activity");
  assert.match(jnvOptions[0].evidenceHint || "", /065-9855733/);

  // Case 2: Pinned WhatsApp payment deal (Humphrey ตู้7) -> Follow up payment on WhatsApp is #1 Recommended!
  const waOptions = buildDealDecisionOptions({
    dealTopic: "Order 12/26 (ตู้7)",
    cachedClosingNote: "ติดตามผลการชำระเงินมัดจำ 30% จากลูกค้า Humphrey",
    cachedHeadline: null,
    lastActivityAt: "2026-12-17T05:00:00.000Z",
    siblingOpenDealCount: 4,
    whatsapp: {
      lastMessageAt: "2026-12-17T08:00:00.000Z",
      lastCustomerMessageAt: "2026-12-16T08:00:00.000Z",
      isUnanswered: false,
      isPinnedToDeal: true,
    },
    gmail: null,
    companyHolidays: [],
    ownerLeaveDates: [],
    now,
  });
  assert.equal(waOptions[0].kind, "REPLY_WHATSAPP");
  assert.equal(waOptions[0].recommended, true);
  assert.equal(waOptions[0].label, "Follow up payment on WhatsApp");

  // Case 3: Unreplied Gmail matching card topic -> Reply via Gmail is #1 Recommended!
  const vitaminOptions = buildDealDecisionOptions({
    dealTopic: "#OEM Vitamin E Cream",
    cachedClosingNote: null,
    cachedHeadline: "ลูกค้าขอปรับกลิ่นตัวอย่าง Vitamin E Cream",
    lastActivityAt: "2026-12-15T05:00:00.000Z",
    siblingOpenDealCount: 2,
    whatsapp: null,
    gmail: {
      latestDateIso: "2026-12-18T02:00:00.000Z",
      latestSubject: "Re: Vitamin E Cream sample adjustment",
      isUnanswered: true,
      customerEmail: "john@nordiccare.dk",
      threadId: "th-1",
      mailboxSlot: "primary",
    },
    companyHolidays: [],
    ownerLeaveDates: [],
    now,
  });
  assert.equal(vitaminOptions[0].kind, "REPLY_GMAIL");
  assert.equal(vitaminOptions[0].recommended, true);
  assert.match(vitaminOptions[0].evidenceHint || "", /Vitamin E Cream/);
  assert.equal(vitaminOptions[0].sharedWarning, null);

  // Case 4: Multi-deal account where latest Gmail is about a DIFFERENT product (Banana Cream vs Body Lotion) -> Gmail demoted with sharedWarning!
  const mismatchOptions = buildDealDecisionOptions({
    dealTopic: "#OEM Body Lotion&Cream",
    cachedClosingNote: null,
    cachedHeadline: "รอเคลียร์ออร์เดอร์ Body Lotion",
    lastActivityAt: "2026-12-15T05:00:00.000Z",
    siblingOpenDealCount: 4,
    whatsapp: null,
    gmail: {
      latestDateIso: "2026-12-18T02:00:00.000Z",
      latestSubject: "Banana Cream PI confirmation",
      isUnanswered: true,
      customerEmail: "ahmed@client.com",
      threadId: "th-2",
      mailboxSlot: "primary",
    },
    companyHolidays: [],
    ownerLeaveDates: [],
    now,
  });
  assert.notEqual(mismatchOptions[0].kind, "REPLY_GMAIL");
  const gmOpt = mismatchOptions.find((o) => o.kind === "REPLY_GMAIL");
  assert.ok(gmOpt);
  assert.equal(gmOpt.recommended, false);
  assert.ok(gmOpt.sharedWarning);

  // Case 5: Up-to-date (WATCHING) card has NO pushy Recommended badge
  const watchingOptions = buildDealDecisionOptions({
    dealTopic: "Order 11/26",
    cachedClosingNote: "รอโหลด 24 ธ.ค.",
    cachedHeadline: null,
    lastActivityAt: "2026-12-18T01:00:00.000Z",
    siblingOpenDealCount: 1,
    whatsapp: null,
    gmail: null,
    isWatchingOnly: true,
    companyHolidays: [],
    ownerLeaveDates: [],
    now,
  });
  assert.equal(watchingOptions.some((o) => o.recommended), false);
});

test("decision-options Phase 3: Production Flow closed-loop prioritizes Factory ready-date notification and prevents nagging customer while waiting on Factory/Warehouse", () => {
  const now = new Date("2026-12-20T10:00:00+07:00");

  // 1. Factory confirmed ready date -> Sale's turn to notify customer on WhatsApp #1 with production prompt hint!
  const readyOptions = buildDealDecisionOptions({
    dealTopic: "Order 12/26 (ตู้8)",
    cachedClosingNote: "รอวันผลิตเสร็จ",
    cachedHeadline: "Factory ยืนยันแผนผลิตแล้ว",
    lastActivityAt: "2026-12-19T05:00:00.000Z",
    siblingOpenDealCount: 1,
    whatsapp: {
      lastMessageAt: "2026-12-19T08:00:00.000Z",
      lastCustomerMessageAt: "2026-12-18T08:00:00.000Z",
      isUnanswered: false,
      isPinnedToDeal: true,
    },
    gmail: null,
    productionFlow: {
      hasActiveFlow: true,
      boardBucket: "READY_CONFIRMED",
      currentStepCode: "SALE_CONFIRM_LOADING",
      currentStepTitle: "รับทราบและแจ้งลูกค้า",
      waitingOn: "SALE",
      statusLabel: "Your turn · Notify customer (Ready)",
      detailHint: "Factory ready: 18 Jan 2027",
      slaOverdue: false,
      slaDueDateIso: null,
      confirmedReadyDateIso: "2027-01-18",
      estimatedReadyDateIso: null,
      pendingReason: null,
      pendingMaterialNames: [],
      actionTrigger: "NOTIFY_CUSTOMER_READY_DATE",
      blockedByInternalOps: false,
    },
    companyHolidays: [],
    ownerLeaveDates: [],
    now,
  });

  assert.equal(readyOptions[0].kind, "REPLY_WHATSAPP");
  assert.equal(readyOptions[0].recommended, true);
  assert.match(readyOptions[0].label, /Notify ready date/i);
  assert.match(readyOptions[0].draftPromptHint || "", /18 Jan 2027/);
  assert.ok(readyOptions.some((o) => o.kind === "OPEN_PROGRESS"));

  // 2. Waiting on Warehouse (blockedByInternalOps=true, no unanswered chat) -> Anti-nag guard puts Open Production Flow #1 instead of chasing customer!
  const waitingWarehouseOptions = buildDealDecisionOptions({
    dealTopic: "Order 12/26 (ตู้9)",
    cachedClosingNote: "รอคลังลงแผนผลิต",
    cachedHeadline: "เปิดใบจองแล้ว ส่งต่อให้คลังลงแผนผลิต",
    lastActivityAt: "2026-12-19T05:00:00.000Z",
    siblingOpenDealCount: 1,
    whatsapp: {
      lastMessageAt: "2026-12-19T08:00:00.000Z",
      lastCustomerMessageAt: "2026-12-18T08:00:00.000Z",
      isUnanswered: false,
      isPinnedToDeal: true,
    },
    gmail: null,
    productionFlow: {
      hasActiveFlow: true,
      boardBucket: "WAITING_PLAN",
      currentStepCode: "WAREHOUSE_PLAN",
      currentStepTitle: "ลงแผนผลิตสินค้า",
      waitingOn: "WAREHOUSE",
      statusLabel: "Waiting on Warehouse · Production plan",
      detailHint: "SLA due 23 Dec 2026",
      slaOverdue: false,
      slaDueDateIso: "2026-12-23",
      confirmedReadyDateIso: null,
      estimatedReadyDateIso: null,
      pendingReason: null,
      pendingMaterialNames: [],
      actionTrigger: "WAITING_WAREHOUSE",
      blockedByInternalOps: true,
    },
    companyHolidays: [],
    ownerLeaveDates: [],
    now,
  });

  assert.equal(waitingWarehouseOptions[0].kind, "OPEN_PROGRESS");
  assert.match(waitingWarehouseOptions[0].label, /Warehouse/i);

  // 3. Pending Materials at Factory -> surfaces BOTH Check Factory status & Update customer on delay
  const delayOptions = buildDealDecisionOptions({
    dealTopic: "#OEM Cream 88",
    cachedClosingNote: "รอขวดจากโรงงาน",
    cachedHeadline: "โรงงานรอขวดบรรจุภัณฑ์",
    lastActivityAt: "2026-12-19T05:00:00.000Z",
    siblingOpenDealCount: 1,
    whatsapp: null,
    gmail: {
      latestDateIso: "2026-12-19T08:00:00.000Z",
      latestSubject: "Re: #OEM Cream 88",
      isUnanswered: false,
      customerEmail: "buyer@client.com",
      threadId: "th-9",
      mailboxSlot: "primary",
    },
    productionFlow: {
      hasActiveFlow: true,
      boardBucket: "PENDING_MATERIAL",
      currentStepCode: "FACTORY_CONFIRM",
      currentStepTitle: "ยืนยันแผนเข้าคลัง",
      waitingOn: "FACTORY",
      statusLabel: "Waiting on Factory · Pending Materials",
      detailHint: "Est. 28 Jan 2027 · Waiting: Orange Jar 50g",
      slaOverdue: false,
      slaDueDateIso: null,
      confirmedReadyDateIso: null,
      estimatedReadyDateIso: "2027-01-28",
      pendingReason: "Waiting on supplier",
      pendingMaterialNames: ["Orange Jar 50g"],
      actionTrigger: "NOTIFY_CUSTOMER_FACTORY_DELAY",
      blockedByInternalOps: true,
    },
    companyHolidays: [],
    ownerLeaveDates: [],
    now,
  });

  assert.equal(delayOptions[0].kind, "OPEN_PROGRESS");
  const delayGmail = delayOptions.find((o) => o.kind === "REPLY_GMAIL");
  assert.ok(delayGmail);
  assert.match(delayGmail.label, /Update customer on delay/i);
  assert.match(delayGmail.draftPromptHint || "", /Orange Jar 50g/);
});
