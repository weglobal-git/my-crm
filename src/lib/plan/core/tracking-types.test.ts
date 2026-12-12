import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  classifyCountryCoverageGap,
  computeDaysSinceContact,
  computeHomeworkProgress,
  doesCardNeedEmailReply,
  evaluateFollowUpUrgency,
  extractCorporateDomainFromEmail,
  extractEmailAddress,
  formatDaysSinceContact,
  getDefaultTargetYear,
  gmailHistoryKey,
  isContactedStage,
  isHumanInteractionActivity,
  isValidTrackingStage,
  normalizeTrackingStage,
  TRACKING_STAGES,
} from "./tracking-types";

describe("Export Progress Tracking pure core helpers", () => {
  it("validates 4-column stages, normalizes legacy DB values, and classifies contacted stages", () => {
    assert.deepEqual(
      TRACKING_STAGES.map((s) => s.label),
      ["Leads", "Qualified", "Negotiate", "Visit"]
    );
    assert.equal(
      doesCardNeedEmailReply({
        trackingStage: "REPLIED",
        hasUnreadReply: true,
        lastReplyAt: "2026-12-04T10:24:00.000Z",
        lastEmailSentAt: "2026-12-07T09:55:00.000Z",
      }),
      false
    );
    assert.equal(
      doesCardNeedEmailReply({
        trackingStage: "REPLIED",
        hasUnreadReply: false,
        lastReplyAt: "2026-12-08T10:24:00.000Z",
        lastEmailSentAt: "2026-12-07T09:55:00.000Z",
      }),
      true
    );
    assert.equal(isValidTrackingStage("PITCH_SENT"), true);
    assert.equal(isValidTrackingStage("REPLIED"), true);
    assert.equal(isValidTrackingStage("NEGOTIATE"), true);
    assert.equal(isValidTrackingStage("VISIT"), true);
    assert.equal(isValidTrackingStage("DROPPED"), true);
    assert.equal(isValidTrackingStage("HOMEWORK"), false);
    assert.equal(isValidTrackingStage("INVALID"), false);

    assert.equal(normalizeTrackingStage("HOMEWORK"), "PITCH_SENT");
    assert.equal(normalizeTrackingStage("VIDEO_CALL"), "NEGOTIATE");
    assert.equal(normalizeTrackingStage("VISIT_NEGOTIATE"), "NEGOTIATE");
    assert.equal(normalizeTrackingStage("WON_CRM"), "VISIT");
    assert.equal(normalizeTrackingStage("DROPPED"), "DROPPED");

    assert.equal(isContactedStage("HOMEWORK"), false);
    assert.equal(isContactedStage("DROPPED"), false);
    assert.equal(isContactedStage("PITCH_SENT"), true);
    assert.equal(isContactedStage("REPLIED"), true);
    assert.equal(isContactedStage("NEGOTIATE"), true);
    assert.equal(isContactedStage("VISIT"), true);

    assert.deepEqual(gmailHistoryKey("ent_1"), ["tracking-gmail-history", "ent_1"]);
    assert.equal(gmailHistoryKey(null), null);
  });

  it("computes homework checklist progress safely", () => {
    assert.deepEqual(computeHomeworkProgress(null), { completed: 0, total: 5 });
    assert.deepEqual(
      computeHomeworkProgress({
        verify_importer: true,
        find_buyer_contact: true,
        unknown_key: true,
      }),
      { completed: 2, total: 5 }
    );
  });

  it("classifies dual-layer World Map coverage gap accurately", () => {
    // High MOC export + 0 contacted -> UNTAPPED_HOT
    assert.equal(
      classifyCountryCoverageGap({
        mocExportThb: 5_390_000_000,
        maxMocExportThb: 5_730_000_000,
        contactedCount: 0,
        trackedCount: 0,
        outreachQuota: 50,
      }),
      "UNTAPPED_HOT"
    );

    // Quota set + 10/50 contacted -> IN_PROGRESS
    assert.equal(
      classifyCountryCoverageGap({
        mocExportThb: 4_080_000_000,
        maxMocExportThb: 5_730_000_000,
        contactedCount: 10,
        trackedCount: 15,
        outreachQuota: 50,
      }),
      "IN_PROGRESS"
    );

    // Quota set + 35/50 contacted -> COVERED
    assert.equal(
      classifyCountryCoverageGap({
        mocExportThb: 3_080_000_000,
        maxMocExportThb: 5_730_000_000,
        contactedCount: 35,
        trackedCount: 40,
        outreachQuota: 50,
      }),
      "COVERED"
    );

    // Tiny market with no target & no tracking -> LOW_PRIORITY
    assert.equal(
      classifyCountryCoverageGap({
        mocExportThb: 5_000_000,
        maxMocExportThb: 5_730_000_000,
        contactedCount: 0,
        trackedCount: 0,
        outreachQuota: 0,
      }),
      "LOW_PRIORITY"
    );
  });

  it("evaluates follow-up urgency dates", () => {
    const fixedNow = Date.UTC(2026, 11, 11, 10, 0, 0);
    assert.equal(evaluateFollowUpUrgency(null, fixedNow), "NONE");
    assert.equal(evaluateFollowUpUrgency("2026-12-10T09:00:00.000Z", fixedNow), "OVERDUE");
    assert.equal(evaluateFollowUpUrgency("2026-12-11T09:00:00.000Z", fixedNow), "TODAY");
    assert.equal(evaluateFollowUpUrgency("2026-12-15T09:00:00.000Z", fixedNow), "UPCOMING");
  });

  it("extracts email addresses and filters generic domains safely for Gmail reply matching", () => {
    assert.equal(
      extractEmailAddress("Maria Santos <Buyer@Commalax.PH>"),
      "buyer@commalax.ph"
    );
    assert.equal(
      extractCorporateDomainFromEmail("Maria Santos <Buyer@Commalax.PH>"),
      "commalax.ph"
    );
    assert.equal(extractCorporateDomainFromEmail("distributor@gmail.com"), null);
    assert.equal(extractCorporateDomainFromEmail("sales@yahoo.com"), null);
  });

  it("selects upcoming year as default target year in Nov/Dec", () => {
    assert.equal(getDefaultTargetYear(new Date("2026-12-11T00:00:00Z")), 2027);
    assert.equal(getDefaultTargetYear(new Date("2027-03-15T00:00:00Z")), 2027);
  });

  it("computes days since last contact and filters human interaction activity types", () => {
    assert.equal(isHumanInteractionActivity("EMAIL_SENT"), true);
    assert.equal(isHumanInteractionActivity("EMAIL_REPLY"), true);
    assert.equal(isHumanInteractionActivity("COMMENT"), true);
    assert.equal(isHumanInteractionActivity("STAGE_CHANGE"), false);
    assert.equal(isHumanInteractionActivity("SYSTEM"), false);

    const now = new Date("2026-12-12T08:30:00+07:00");
    assert.equal(computeDaysSinceContact(null, now), null);
    assert.equal(computeDaysSinceContact("2026-12-12T01:00:00+07:00", now), 0);
    assert.equal(computeDaysSinceContact("2026-12-11T17:13:00+07:00", now), 1);
    assert.equal(computeDaysSinceContact("2026-12-05T10:00:00+07:00", now), 7);
    assert.equal(formatDaysSinceContact(null), "—");
    assert.equal(formatDaysSinceContact(0), "0d");
    assert.equal(formatDaysSinceContact(5), "5d");
  });
});
