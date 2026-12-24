import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildTargetPaceTooltip,
  evaluateTargetPace,
  formatCompactTargetMoney,
  formatSignedPaceGap,
  getYearElapsedInfo,
} from "./target-pace";

describe("target-pace", () => {
  it("calculates smooth Day-of-Year elapsed progress in Asia/Bangkok timezone", () => {
    const jan15 = getYearElapsedInfo(2026, new Date("2026-01-15T05:00:00Z"));
    assert.equal(jan15.elapsedDays, 15);
    assert.equal(jan15.daysInYear, 365);
    assert.ok(jan15.elapsedRatio > 0.04 && jan15.elapsedRatio < 0.042);

    const midYear = getYearElapsedInfo(2026, new Date("2026-07-02T05:00:00Z"));
    assert.equal(midYear.elapsedDays, 183);
    assert.ok(midYear.elapsedRatio > 0.5 && midYear.elapsedRatio < 0.502);

    const pastYear = getYearElapsedInfo(2025, new Date("2026-06-15T05:00:00Z"));
    assert.equal(pastYear.elapsedRatio, 1);
    assert.equal(pastYear.isPastYear, true);
    assert.equal(pastYear.remainingMonths, 0);
  });

  it("evaluates on_pace, slightly_behind, behind, and achieved statuses with WON + OPEN segments", () => {
    // 2026-07-02 = day 183/365 (~50.14% of year) -> expected on 10M target ≈ 5,013,699
    const midYearNow = new Date("2026-07-02T05:00:00Z");

    const ahead = evaluateTargetPace(
      { year: 2026, currency: "THB", target: 10_000_000, actual: 5_500_000, openPipeline: 1_200_000 },
      midYearNow
    );
    assert.equal(ahead.status, "on_pace");
    assert.ok(ahead.paceGap > 480_000 && ahead.paceGap < 500_000);
    assert.equal(Math.round(ahead.actualBarPct), 55);
    assert.equal(Math.round(ahead.openBarPct), 12);

    const slightlyBehind = evaluateTargetPace(
      { year: 2026, currency: "THB", target: 10_000_000, actual: 4_200_000, openPipeline: 1_500_000 },
      midYearNow
    );
    assert.equal(slightlyBehind.status, "slightly_behind");
    assert.ok(slightlyBehind.paceGap < 0);
    assert.ok(slightlyBehind.monthlyNeeded !== null && slightlyBehind.monthlyNeeded > 900_000);

    const behind = evaluateTargetPace(
      { year: 2026, currency: "THB", target: 10_000_000, actual: 2_000_000, openPipeline: 500_000 },
      midYearNow
    );
    assert.equal(behind.status, "behind");

    const achieved = evaluateTargetPace(
      { year: 2026, currency: "THB", target: 10_000_000, actual: 11_500_000, openPipeline: 2_000_000 },
      midYearNow
    );
    assert.equal(achieved.status, "achieved");
    assert.equal(achieved.actualBarPct, 100);
    assert.equal(achieved.openBarPct, 0);
    assert.equal(achieved.remainingToTarget, 0);
  });

  it("handles zero targets safely without division-by-zero", () => {
    const zero = evaluateTargetPace(
      { year: 2026, currency: "USD", target: 0, actual: 5000, openPipeline: 1000 },
      new Date("2026-06-15T05:00:00Z")
    );
    assert.equal(zero.status, "zero_target");
    assert.equal(zero.actualBarPct, 0);
    assert.equal(zero.openBarPct, 0);
  });

  it("formats compact currency values, signed gaps, and tooltips cleanly", () => {
    assert.equal(formatCompactTargetMoney(7_200_000, "THB"), "฿7.2M");
    assert.equal(formatCompactTargetMoney(10_000_000, "THB"), "฿10M");
    assert.equal(formatCompactTargetMoney(850_000, "THB"), "฿850K");
    assert.equal(formatCompactTargetMoney(19_800, "USD"), "$19.8K");
    assert.equal(formatSignedPaceGap(-1_800_000, "THB"), "-฿1.8M");
    assert.equal(formatSignedPaceGap(400_000, "THB"), "+฿400K");
    assert.equal(formatSignedPaceGap(0, "THB"), "On pace");

    const pace = evaluateTargetPace(
      { year: 2026, currency: "THB", target: 7_200_000, actual: 4_200_000, openPipeline: 800_000 },
      new Date("2026-07-02T05:00:00Z")
    );
    const tip = buildTargetPaceTooltip(pace);
    assert.match(tip, /2026 Target/);
    assert.match(tip, /Actual \(WON\)/);
    assert.match(tip, /Open Pipeline/);
    assert.match(tip, /Ahead of pace/);
  });
});
