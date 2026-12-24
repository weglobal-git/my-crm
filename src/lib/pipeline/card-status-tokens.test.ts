import test from "node:test";
import assert from "node:assert/strict";
import {
  getCompactCardClasses,
  getStandardCardSurfaceClass,
  PIPELINE_CARD_COLORS,
  resolvePipelineCardVisualState,
} from "./card-status-tokens";

test("card-status-tokens: preserves SLA precedence (Red > Yellow > AI Plan > Normal)", () => {
  assert.equal(
    resolvePipelineCardVisualState({ isRed: true, isYellow: true, hasPendingAiPlan: true }),
    "red"
  );
  assert.equal(
    resolvePipelineCardVisualState({ isRed: false, isYellow: true, hasPendingAiPlan: true }),
    "yellow"
  );
  assert.equal(
    resolvePipelineCardVisualState({ isRed: false, isYellow: false, hasPendingAiPlan: true }),
    "ai_plan"
  );
  assert.equal(
    resolvePipelineCardVisualState({ isRed: false, isYellow: false, hasPendingAiPlan: false }),
    "normal"
  );
});

test("card-status-tokens: Option A separates Red (#E05A5A), Yellow (#E5B84B), and AI Violet (#A78BFA) cleanly from brand lime (#C7F33C)", () => {
  assert.equal(PIPELINE_CARD_COLORS.red.surfaceHex, "#3A2326");
  assert.equal(PIPELINE_CARD_COLORS.red.hex, "#E05A5A");
  assert.equal(PIPELINE_CARD_COLORS.red.standardSurface.includes("#C7F33C"), false);
  assert.equal(PIPELINE_CARD_COLORS.red.compactBar.includes("#C7F33C"), false);
  assert.equal(PIPELINE_CARD_COLORS.yellow.hex, "#E5B84B");
  assert.equal(PIPELINE_CARD_COLORS.ai.hex, "#A78BFA");
  assert.notEqual(PIPELINE_CARD_COLORS.red.hex, PIPELINE_CARD_COLORS.ai.hex);
});

test("card-status-tokens: AI Plan never paints purple card borders/surfaces so Red & Yellow SLA signals stay unmistakable", () => {
  assert.equal(
    getStandardCardSurfaceClass("ai_plan"),
    PIPELINE_CARD_COLORS.normal.standardSurface
  );
  assert.equal(
    getCompactCardClasses("ai_plan").statusBarClass,
    PIPELINE_CARD_COLORS.normal.compactBar
  );
  assert.equal(
    getCompactCardClasses("ai_plan").rowBgClass,
    PIPELINE_CARD_COLORS.normal.compactRow
  );
  assert.equal(PIPELINE_CARD_COLORS.ai.compactRing, "");
});
