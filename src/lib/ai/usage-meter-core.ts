export const USD_TO_THB_RATE = 35.5;

export type AiUsageFeatureKey =
  | "deal_ai_overview"
  | "deal_ai_mode"
  | "deal_ai_plan"
  | "gmail_ai_draft"
  | "bilingual_sync"
  | "ai_rewrite"
  | "ai_accelerator"
  | "quotation_ai"
  | "account_profile_ai"
  | "memory_consolidator"
  | "radar_ai_overview"
  | "radar_ai_mode"
  | "radar_gmail_reply"
  | "radar_inbound_triage"
  | "radar_importer_ai"
  | "other";

export const AI_USAGE_FEATURE_LABELS: Record<AiUsageFeatureKey, string> = {
  deal_ai_overview: "Deal AI Overview",
  deal_ai_mode: "Deal AI Mode",
  deal_ai_plan: "AI Manager & Plans",
  gmail_ai_draft: "Gmail AI Draft",
  bilingual_sync: "Bilingual EN↔TH",
  ai_rewrite: "Activity Rewrite",
  ai_accelerator: "Accelerator Badges",
  quotation_ai: "Quotation AI",
  account_profile_ai: "Account AI Profile",
  memory_consolidator: "AI Learning Memory",
  radar_ai_overview: "Radar AI Overview",
  radar_ai_mode: "Radar AI Mode",
  radar_gmail_reply: "Radar Gmail Reply",
  radar_inbound_triage: "Inbound Lead Triage",
  radar_importer_ai: "Radar Importer Intel",
  other: "Other AI",
};

interface ModelPricePer1M {
  input: number;
  audioInput: number;
  output: number;
  cachedInput: number;
}

/** Official Google Gemini API pricing (USD per 1M tokens). Thinking tokens are billed as output. */
export const GEMINI_MODEL_PRICING_USD_PER_1M: Record<string, ModelPricePer1M> = {
  "gemini-2.5-flash": { input: 0.30, audioInput: 1.00, output: 2.50, cachedInput: 0.03 },
  "gemini-2.5-flash-lite": { input: 0.10, audioInput: 0.30, output: 0.40, cachedInput: 0.01 },
  "gemini-2.5-pro": { input: 1.25, audioInput: 1.25, output: 10.00, cachedInput: 0.125 },
  "gemini-3.1-flash-lite": { input: 0.25, audioInput: 0.50, output: 1.50, cachedInput: 0.025 },
  "gemini-2.0-flash": { input: 0.10, audioInput: 0.70, output: 0.40, cachedInput: 0.025 },
  "gemini-1.5-flash": { input: 0.075, audioInput: 0.075, output: 0.30, cachedInput: 0.01875 },
  "gemini-1.5-pro": { input: 1.25, audioInput: 1.25, output: 5.00, cachedInput: 0.3125 },
};

export interface GeminiUsageMetadataLike {
  promptTokenCount?: number | null;
  candidatesTokenCount?: number | null;
  thoughtsTokenCount?: number | null;
  cachedContentTokenCount?: number | null;
  totalTokenCount?: number | null;
  promptTokensDetails?: Array<{ modality?: string | null; tokenCount?: number | null }> | null;
  inputTokens?: number | null;
  outputTokens?: number | null;
  totalTokens?: number | null;
}

export interface NormalizedGeminiTokenUsage {
  inputTokens: number;
  audioInputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  thoughtsTokens: number;
  totalTokens: number;
}

export interface AiUsageFeatureBucket {
  calls: number;
  inputTokens: number;
  outputTokens: number;
  thoughtsTokens: number;
  totalTokens: number;
  costUsd: number;
}

export interface AiUsageModelBucket {
  calls: number;
  totalTokens: number;
  costUsd: number;
}

export interface StoredMonthlyAiUsage {
  yearMonth: string;
  totalCalls: number;
  inputTokens: number;
  outputTokens: number;
  thoughtsTokens: number;
  totalTokens: number;
  costUsd: number;
  costThb: number;
  budgetLimitUsd: number;
  byFeature: Partial<Record<AiUsageFeatureKey, AiUsageFeatureBucket>>;
  byModel: Record<string, AiUsageModelBucket>;
  updatedAt: string;
}

export interface MonthlyAiUsageFeatureSummary {
  feature: AiUsageFeatureKey;
  label: string;
  calls: number;
  totalTokens: number;
  thoughtsTokens: number;
  costUsd: number;
}

export interface MonthlyAiUsageSummaryDTO {
  yearMonth: string;
  monthlyCost: number;
  monthlyCostThb: number;
  inputTokens: number;
  outputTokens: number;
  thoughtsTokens: number;
  totalTokens: number;
  totalCalls: number;
  budgetLimit: number;
  topFeatures: MonthlyAiUsageFeatureSummary[];
  byModel: Array<{ model: string; calls: number; totalTokens: number; costUsd: number }>;
}

export function normalizeGeminiModelPricingKey(model: string | null | undefined): string {
  const clean = (model || "gemini-2.5-flash").trim().toLowerCase();
  if (clean in GEMINI_MODEL_PRICING_USD_PER_1M) return clean;
  if (clean.includes("3.1-flash-lite")) return "gemini-3.1-flash-lite";
  if (clean.includes("2.5-flash-lite")) return "gemini-2.5-flash-lite";
  if (clean.includes("2.5-pro")) return "gemini-2.5-pro";
  if (clean.includes("2.5-flash")) return "gemini-2.5-flash";
  if (clean.includes("2.0-flash")) return "gemini-2.0-flash";
  if (clean.includes("1.5-pro")) return "gemini-1.5-pro";
  if (clean.includes("1.5-flash")) return "gemini-1.5-flash";
  return "gemini-2.5-flash";
}

function safeNonNegInt(val: number | null | undefined): number {
  return typeof val === "number" && Number.isFinite(val) && val > 0
    ? Math.round(val)
    : 0;
}

export function extractGeminiTokenUsage(
  meta: GeminiUsageMetadataLike | null | undefined,
  options?: { hasAudioInput?: boolean }
): NormalizedGeminiTokenUsage {
  if (!meta) {
    return {
      inputTokens: 0,
      audioInputTokens: 0,
      cachedInputTokens: 0,
      outputTokens: 0,
      thoughtsTokens: 0,
      totalTokens: 0,
    };
  }
  const cachedInputTokens = safeNonNegInt(meta.cachedContentTokenCount);
  const rawInput = safeNonNegInt(meta.promptTokenCount ?? meta.inputTokens);
  const details = Array.isArray(meta.promptTokensDetails) ? meta.promptTokensDetails : [];
  const modalityAudioTokens = details.reduce((sum, d) => {
    if (typeof d?.modality === "string" && d.modality.toUpperCase() === "AUDIO") {
      return sum + safeNonNegInt(d.tokenCount);
    }
    return sum;
  }, 0);
  const audioInputTokens = Math.min(
    rawInput,
    modalityAudioTokens > 0
      ? modalityAudioTokens
      : options?.hasAudioInput && details.length === 0
      ? rawInput
      : 0
  );
  const thoughtsTokens = safeNonNegInt(meta.thoughtsTokenCount);
  const candidatesTokens = safeNonNegInt(meta.candidatesTokenCount);
  // Google bills thinking tokens at the output token rate.
  const outputTokens =
    candidatesTokens > 0 || thoughtsTokens > 0
      ? candidatesTokens + thoughtsTokens
      : safeNonNegInt(meta.outputTokens);
  const totalTokens =
    safeNonNegInt(meta.totalTokenCount ?? meta.totalTokens) ||
    rawInput + outputTokens;

  return {
    inputTokens: rawInput,
    audioInputTokens,
    cachedInputTokens: Math.min(cachedInputTokens, rawInput),
    outputTokens,
    thoughtsTokens,
    totalTokens,
  };
}

export function calculateGeminiTokenCost(params: {
  model: string;
  inputTokens: number;
  audioInputTokens?: number;
  cachedInputTokens?: number;
  outputTokens: number;
}): { costUsd: number; costThb: number } {
  const key = normalizeGeminiModelPricingKey(params.model);
  const price = GEMINI_MODEL_PRICING_USD_PER_1M[key];
  const totalInput = safeNonNegInt(params.inputTokens);
  const cached = Math.min(safeNonNegInt(params.cachedInputTokens), totalInput);
  const uncachedInput = Math.max(0, totalInput - cached);
  const audioUncached = Math.min(safeNonNegInt(params.audioInputTokens), uncachedInput);
  const textUncached = Math.max(0, uncachedInput - audioUncached);
  const output = safeNonNegInt(params.outputTokens);

  const costUsd =
    (textUncached / 1_000_000) * price.input +
    (audioUncached / 1_000_000) * price.audioInput +
    (cached / 1_000_000) * price.cachedInput +
    (output / 1_000_000) * price.output;
  return { costUsd, costThb: costUsd * USD_TO_THB_RATE };
}

export function parseStoredMonthlyAiUsage(
  raw: string | null | undefined,
  yearMonth: string,
  budgetLimitUsd = 1.0
): StoredMonthlyAiUsage {
  const base: StoredMonthlyAiUsage = {
    yearMonth,
    totalCalls: 0,
    inputTokens: 0,
    outputTokens: 0,
    thoughtsTokens: 0,
    totalTokens: 0,
    costUsd: 0,
    costThb: 0,
    budgetLimitUsd,
    byFeature: {},
    byModel: {},
    updatedAt: new Date().toISOString(),
  };
  if (!raw) return base;
  try {
    const parsed = JSON.parse(raw) as Partial<StoredMonthlyAiUsage>;
    return {
      ...base,
      ...parsed,
      thoughtsTokens: safeNonNegInt(parsed.thoughtsTokens),
      byFeature:
        parsed.byFeature && typeof parsed.byFeature === "object"
          ? parsed.byFeature
          : {},
      byModel:
        parsed.byModel && typeof parsed.byModel === "object"
          ? parsed.byModel
          : {},
    };
  } catch {
    return base;
  }
}

export function mergeMonthlyAiUsageRecord(
  existing: StoredMonthlyAiUsage,
  delta: {
    feature: AiUsageFeatureKey;
    model: string;
    usage: NormalizedGeminiTokenUsage;
    nowIso?: string;
  }
): StoredMonthlyAiUsage {
  const modelKey = normalizeGeminiModelPricingKey(delta.model);
  const { costUsd, costThb } = calculateGeminiTokenCost({
    model: modelKey,
    inputTokens: delta.usage.inputTokens,
    audioInputTokens: delta.usage.audioInputTokens,
    cachedInputTokens: delta.usage.cachedInputTokens,
    outputTokens: delta.usage.outputTokens,
  });

  const prevFeat = existing.byFeature[delta.feature] ?? {
    calls: 0,
    inputTokens: 0,
    outputTokens: 0,
    thoughtsTokens: 0,
    totalTokens: 0,
    costUsd: 0,
  };
  const nextFeat: AiUsageFeatureBucket = {
    calls: prevFeat.calls + 1,
    inputTokens: prevFeat.inputTokens + delta.usage.inputTokens,
    outputTokens: prevFeat.outputTokens + delta.usage.outputTokens,
    thoughtsTokens: prevFeat.thoughtsTokens + delta.usage.thoughtsTokens,
    totalTokens: prevFeat.totalTokens + delta.usage.totalTokens,
    costUsd: prevFeat.costUsd + costUsd,
  };

  const prevModel = existing.byModel[modelKey] ?? {
    calls: 0,
    totalTokens: 0,
    costUsd: 0,
  };
  const nextModel: AiUsageModelBucket = {
    calls: prevModel.calls + 1,
    totalTokens: prevModel.totalTokens + delta.usage.totalTokens,
    costUsd: prevModel.costUsd + costUsd,
  };

  return {
    ...existing,
    totalCalls: existing.totalCalls + 1,
    inputTokens: existing.inputTokens + delta.usage.inputTokens,
    outputTokens: existing.outputTokens + delta.usage.outputTokens,
    thoughtsTokens: existing.thoughtsTokens + delta.usage.thoughtsTokens,
    totalTokens: existing.totalTokens + delta.usage.totalTokens,
    costUsd: existing.costUsd + costUsd,
    costThb: existing.costThb + costThb,
    byFeature: { ...existing.byFeature, [delta.feature]: nextFeat },
    byModel: { ...existing.byModel, [modelKey]: nextModel },
    updatedAt: delta.nowIso || new Date().toISOString(),
  };
}

export function summarizeMonthlyAiUsage(
  record: StoredMonthlyAiUsage,
  budgetLimitUsd: number
): MonthlyAiUsageSummaryDTO {
  const topFeatures: MonthlyAiUsageFeatureSummary[] = Object.entries(record.byFeature)
    .map(([key, bucket]) => {
      const feature = key as AiUsageFeatureKey;
      return {
        feature,
        label: AI_USAGE_FEATURE_LABELS[feature] || key,
        calls: bucket?.calls ?? 0,
        totalTokens: bucket?.totalTokens ?? 0,
        thoughtsTokens: bucket?.thoughtsTokens ?? 0,
        costUsd: bucket?.costUsd ?? 0,
      };
    })
    .filter((f) => f.calls > 0 || f.totalTokens > 0)
    .sort((a, b) => b.costUsd - a.costUsd || b.totalTokens - a.totalTokens);

  const byModel = Object.entries(record.byModel)
    .map(([model, bucket]) => ({
      model,
      calls: bucket.calls,
      totalTokens: bucket.totalTokens,
      costUsd: bucket.costUsd,
    }))
    .filter((m) => m.calls > 0)
    .sort((a, b) => b.costUsd - a.costUsd);

  return {
    yearMonth: record.yearMonth,
    monthlyCost: record.costUsd,
    monthlyCostThb: record.costThb,
    inputTokens: record.inputTokens,
    outputTokens: record.outputTokens,
    thoughtsTokens: record.thoughtsTokens,
    totalTokens: record.totalTokens,
    totalCalls: record.totalCalls,
    budgetLimit: budgetLimitUsd || record.budgetLimitUsd || 1.0,
    topFeatures,
    byModel,
  };
}
