import test from "node:test";
import assert from "node:assert/strict";
import {
  buildPipelineAiQueueResponse,
  type PipelineAiQueueCandidate,
} from "./ai-queue-core";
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
