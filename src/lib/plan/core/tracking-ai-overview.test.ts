import assert from "node:assert/strict";
import test from "node:test";
import {
  buildCompactTrackingOverviewPrompt,
  buildZeroTokenEmptyOverview,
  computeBangkokCalendarDaysDiff,
  computeTrackingOverviewFingerprint,
  formatBangkokDateAnchor,
  type TrackingOverviewContextInput,
} from "./tracking-ai-overview";

function makeInput(
  overrides?: Partial<TrackingOverviewContextInput>
): TrackingOverviewContextInput {
  return {
    entityId: "ent_1",
    companyName: "Lifestrong Marketing Inc.",
    countryCode: "PH",
    countryName: "Philippines",
    trackingStage: "PITCH_SENT",
    trackingGoal: "OBM_DISTRIBUTOR",
    hasUnreadReply: false,
    daysSinceLastContact: 2,
    nextFollowUpIso: "2026-12-16T00:00:00.000Z",
    trackingNotes: "Waiting for reply on Carebeau OBM catalog",
    baseFitScore: 62,
    summarySnippet: "Strong distributor across Watsons and SM.",
    verdict: "STRONG_PARTNER",
    financialOneLiner: null,
    contacts: [
      { fullName: "Margaret Lee", jobTitle: "CEO", email: "admin@lifestrong.com.ph" },
    ],
    recentActivities: [
      {
        id: "act_1",
        activityType: "EMAIL_SENT",
        createdAtIso: "2026-12-11T10:13:00.000Z",
        emailSubject: "Carebeau from Thailand for Lifestrong Marketing",
        emailFrom: "export@carebeau-enjoy.com",
        content: "Sent factory-direct OBM intro email.",
      },
    ],
    totalHumanActivitiesCount: 1,
    latestResearchId: "res_1",
    financialUpdatedIso: null,
    ...overrides,
  };
}

test("tracking-ai-overview: fingerprint stays stable on unchanged card and changes on new activity", () => {
  const base = makeInput();
  const fp1 = computeTrackingOverviewFingerprint(base);
  const fp2 = computeTrackingOverviewFingerprint(makeInput());
  assert.equal(fp1, fp2);

  const fpChanged = computeTrackingOverviewFingerprint(
    makeInput({ hasUnreadReply: true, trackingStage: "REPLIED" })
  );
  assert.notEqual(fp1, fpChanged);
});

test("tracking-ai-overview: compact prompt strictly respects <= 1800 char low-token budget", () => {
  const noisyActivities = Array.from({ length: 12 }, (_, idx) => ({
    id: `act_${idx}`,
    activityType: "COMMENT",
    createdAtIso: "2026-12-11T10:00:00.000Z",
    emailSubject: "Long subject ".repeat(10),
    emailFrom: "buyer@example.com",
    content: "Very verbose thread content ".repeat(40),
  }));
  const prompt = buildCompactTrackingOverviewPrompt(
    makeInput({ recentActivities: noisyActivities })
  );
  assert.ok(prompt.length <= 1800, `Expected <= 1800 chars, got ${prompt.length}`);
  assert.ok(prompt.includes("Lifestrong Marketing Inc."));
  assert.ok(prompt.includes("[STRONG_PARTNER]"));
});

test("tracking-ai-overview: empty card returns deterministic 0-token Thai overview", () => {
  const empty = buildZeroTokenEmptyOverview(
    makeInput({ recentActivities: [], totalHumanActivitiesCount: 0, summarySnippet: null })
  );
  assert.equal(empty.tokensUsed, 0);
  assert.equal(empty.modelUsed, "zero-token-local");
  assert.equal(empty.bullets.length, 3);
});

test("tracking-ai-overview: Bangkok date anchor, exact elapsed days (Dec 7 -> Dec 21 = 14d), and cache busting", () => {
  const dec21Bkk = new Date("2026-12-21T03:35:00.000Z"); // 10:35 Asia/Bangkok
  const anchor = formatBangkokDateAnchor(dec21Bkk);
  assert.equal(anchor.todayIso, "2026-12-21");
  assert.match(anchor.todayThaiDisplay, /21.*2569.*2026-12-21/);

  // Regression: Nirvasian email sent 7 Dec 2026 -> on 21 Dec 2026 MUST be 14 days (never 3-4 days)
  assert.equal(computeBangkokCalendarDaysDiff("2026-12-07T08:00:00.000Z", dec21Bkk), 14);
  assert.equal(computeBangkokCalendarDaysDiff("2026-12-20T18:00:00.000Z", dec21Bkk), 0); // 01:00 BKK on 21 Dec

  // Cache fingerprint MUST change when daysSinceLastContact progresses from 4 to 14
  const fpDay4 = computeTrackingOverviewFingerprint(makeInput({ daysSinceLastContact: 4 }));
  const fpDay14 = computeTrackingOverviewFingerprint(makeInput({ daysSinceLastContact: 14 }));
  assert.notEqual(fpDay4, fpDay14);

  const prompt = buildCompactTrackingOverviewPrompt(
    makeInput({ daysSinceLastContact: 14 }),
    dec21Bkk
  );
  assert.ok(prompt.includes("TODAY (Asia/Bangkok):"));
  assert.ok(prompt.includes("2026-12-21"));
  assert.ok(prompt.includes("14 calendar days ago"));
});
