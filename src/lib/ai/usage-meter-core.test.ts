import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  calculateGeminiTokenCost,
  extractGeminiTokenUsage,
  mergeMonthlyAiUsageRecord,
  parseStoredMonthlyAiUsage,
  summarizeMonthlyAiUsage,
} from "./usage-meter-core";

describe("AI Usage Meter Core", () => {
  it("counts thinking tokens at output token pricing and cached tokens at 90% discount", () => {
    const usage = extractGeminiTokenUsage({
      promptTokenCount: 10_000,
      cachedContentTokenCount: 4_000,
      candidatesTokenCount: 500,
      thoughtsTokenCount: 1_500,
      totalTokenCount: 12_000,
    });
    assert.equal(usage.inputTokens, 10_000);
    assert.equal(usage.cachedInputTokens, 4_000);
    assert.equal(usage.outputTokens, 2_000);
    assert.equal(usage.thoughtsTokens, 1_500);
    assert.equal(usage.totalTokens, 12_000);

    // gemini-2.5-flash: uncached 6k @ $0.30/1M ($0.0018) + cached 4k @ $0.03/1M ($0.00012) + output 2k @ $2.50/1M ($0.005)
    const { costUsd } = calculateGeminiTokenCost({
      model: "gemini-2.5-flash",
      inputTokens: usage.inputTokens,
      cachedInputTokens: usage.cachedInputTokens,
      outputTokens: usage.outputTokens,
    });
    assert.ok(Math.abs(costUsd - 0.00692) < 1e-6);

    // gemini-2.5-flash-lite is dramatically cheaper for the same tokens
    const lite = calculateGeminiTokenCost({
      model: "gemini-2.5-flash-lite",
      inputTokens: usage.inputTokens,
      cachedInputTokens: usage.cachedInputTokens,
      outputTokens: usage.outputTokens,
    });
    assert.ok(lite.costUsd < costUsd / 4);
  });

  it("merges per-feature and per-model breakdowns and ranks highest spend first", () => {
    const empty = parseStoredMonthlyAiUsage(null, "2026_12", 5.0);
    const after1 = mergeMonthlyAiUsageRecord(empty, {
      feature: "ai_rewrite",
      model: "gemini-2.5-flash-lite",
      usage: extractGeminiTokenUsage({
        promptTokenCount: 500,
        candidatesTokenCount: 150,
      }),
    });
    const after2 = mergeMonthlyAiUsageRecord(after1, {
      feature: "deal_ai_mode",
      model: "gemini-2.5-flash",
      usage: extractGeminiTokenUsage({
        promptTokenCount: 6_000,
        candidatesTokenCount: 800,
        thoughtsTokenCount: 1_200,
      }),
    });

    const summary = summarizeMonthlyAiUsage(after2, 5.0);
    assert.equal(summary.totalCalls, 2);
    assert.equal(summary.thoughtsTokens, 1_200);
    assert.equal(summary.topFeatures.length, 2);
    assert.equal(summary.topFeatures[0].feature, "deal_ai_mode");
    assert.equal(summary.topFeatures[1].feature, "ai_rewrite");
    assert.equal(summary.byModel.length, 2);
  });

  it("bills AUDIO input modality tokens at official audio rates separately from TEXT tokens", () => {
    const usage = extractGeminiTokenUsage({
      promptTokenCount: 1_100,
      candidatesTokenCount: 200,
      promptTokensDetails: [
        { modality: "TEXT", tokenCount: 100 },
        { modality: "AUDIO", tokenCount: 1_000 },
      ],
    });
    assert.equal(usage.inputTokens, 1_100);
    assert.equal(usage.audioInputTokens, 1_000);

    // gemini-2.5-flash: 100 text @ $0.30/1M ($0.00003) + 1000 audio @ $1.00/1M ($0.001) + 200 out @ $2.50/1M ($0.0005) = $0.00153
    const flash = calculateGeminiTokenCost({
      model: "gemini-2.5-flash",
      inputTokens: usage.inputTokens,
      audioInputTokens: usage.audioInputTokens,
      outputTokens: usage.outputTokens,
    });
    assert.ok(Math.abs(flash.costUsd - 0.00153) < 1e-7);

    // gemini-3.1-flash-lite: 100 text @ $0.25/1M ($0.000025) + 1000 audio @ $0.50/1M ($0.0005) + 200 out @ $1.50/1M ($0.0003) = $0.000825
    const lite31 = calculateGeminiTokenCost({
      model: "gemini-3.1-flash-lite",
      inputTokens: usage.inputTokens,
      audioInputTokens: usage.audioInputTokens,
      outputTokens: usage.outputTokens,
    });
    assert.ok(Math.abs(lite31.costUsd - 0.000825) < 1e-7);
  });
});
