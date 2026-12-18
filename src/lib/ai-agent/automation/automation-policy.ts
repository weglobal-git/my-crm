import type { AiActionStepType } from '../types';

/**
 * Plug-in AI Automation Policy, Risk Tier Classifier, Evidence-Grounding Verifier,
 * and 2-Stage Multi-Card Router.
 *
 * Pure TypeScript (zero `server-only` or Prisma imports) so cron routes, plan generators,
 * admin panels, and unit tests share one authoritative, easily removable module.
 */

export type AiAutomationMode = 'PAUSED' | 'SHADOW' | 'TIER1_SAFE_AUTO';

export type StepRiskTier =
  | 'TIER1_INTERNAL_AUTO'
  | 'TIER2_APPROVE_QUEUE'
  | 'TIER3_HUMAN_ONLY';

export interface AiAutomationPolicyConfig {
  mode: AiAutomationMode;
  enabledCronBatch: boolean;
  enabledCronWatchdog: boolean;
  maxPlansPerRun: number;
  minConfidenceForPlan: number;
  minConfidenceForAutoLog: number;
  shadowStartedAt: string | null;
  updatedAt: string | null;
  updatedByName: string | null;
}

export const AI_AUTOMATION_POLICY_CONFIG_ID = 'ai_automation_policy';

export const DEFAULT_AI_AUTOMATION_POLICY: AiAutomationPolicyConfig = {
  mode: 'SHADOW',
  enabledCronBatch: true,
  enabledCronWatchdog: true,
  maxPlansPerRun: 6,
  minConfidenceForPlan: 0.45,
  minConfidenceForAutoLog: 0.85,
  shadowStartedAt: null,
  updatedAt: null,
  updatedByName: null,
};

function clampNumber(val: unknown, fallback: number, min: number, max: number): number {
  const num = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, num));
}

export function parseAiAutomationPolicyConfig(raw?: string | null): AiAutomationPolicyConfig {
  if (!raw || typeof raw !== 'string') {
    return { ...DEFAULT_AI_AUTOMATION_POLICY };
  }
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ...DEFAULT_AI_AUTOMATION_POLICY };
    }
    const mode: AiAutomationMode =
      parsed.mode === 'PAUSED' || parsed.mode === 'SHADOW' || parsed.mode === 'TIER1_SAFE_AUTO'
        ? parsed.mode
        : DEFAULT_AI_AUTOMATION_POLICY.mode;
    return {
      mode,
      enabledCronBatch:
        typeof parsed.enabledCronBatch === 'boolean'
          ? parsed.enabledCronBatch
          : DEFAULT_AI_AUTOMATION_POLICY.enabledCronBatch,
      enabledCronWatchdog:
        typeof parsed.enabledCronWatchdog === 'boolean'
          ? parsed.enabledCronWatchdog
          : DEFAULT_AI_AUTOMATION_POLICY.enabledCronWatchdog,
      maxPlansPerRun: Math.round(
        clampNumber(parsed.maxPlansPerRun, DEFAULT_AI_AUTOMATION_POLICY.maxPlansPerRun, 1, 15)
      ),
      minConfidenceForPlan: clampNumber(
        parsed.minConfidenceForPlan,
        DEFAULT_AI_AUTOMATION_POLICY.minConfidenceForPlan,
        0.1,
        0.95
      ),
      minConfidenceForAutoLog: clampNumber(
        parsed.minConfidenceForAutoLog,
        DEFAULT_AI_AUTOMATION_POLICY.minConfidenceForAutoLog,
        0.6,
        0.99
      ),
      shadowStartedAt:
        typeof parsed.shadowStartedAt === 'string' && parsed.shadowStartedAt.trim()
          ? parsed.shadowStartedAt
          : null,
      updatedAt:
        typeof parsed.updatedAt === 'string' && parsed.updatedAt.trim() ? parsed.updatedAt : null,
      updatedByName:
        typeof parsed.updatedByName === 'string' && parsed.updatedByName.trim()
          ? parsed.updatedByName
          : null,
    };
  } catch {
    return { ...DEFAULT_AI_AUTOMATION_POLICY };
  }
}

export function serializeAiAutomationPolicyConfig(config: AiAutomationPolicyConfig): string {
  return JSON.stringify(config);
}

/**
 * Hard 3-Tier Graduated Autonomy Classifier:
 * - TIER3_HUMAN_ONLY: External customer messages (NEVER auto-execute under any mode).
 * - TIER1_INTERNAL_AUTO: Verified internal activity log from real inbound/outbound events.
 * - TIER2_APPROVE_QUEUE: State mutations (Due Date, Stage, To-Do, Draft Quotation).
 */
export function classifyStepRiskTier(
  actionType: AiActionStepType,
  hasVerifiedExternalEvent: boolean
): StepRiskTier {
  if (actionType === 'SEND_EXTERNAL_REPLY') {
    return 'TIER3_HUMAN_ONLY';
  }
  if (actionType === 'LOG_ACTIVITY' && hasVerifiedExternalEvent) {
    return 'TIER1_INTERNAL_AUTO';
  }
  return 'TIER2_APPROVE_QUEUE';
}

/**
 * Evaluates whether a cron worker is allowed to run under the current Kill-Switch / Policy.
 */
export function evaluateCronGate(
  policy: AiAutomationPolicyConfig,
  job: 'batch' | 'watchdog'
): { allowed: boolean; skipReason: string | null } {
  if (policy.mode === 'PAUSED') {
    return { allowed: false, skipReason: 'AUTOMATION_PAUSED_KILL_SWITCH' };
  }
  if (job === 'batch' && !policy.enabledCronBatch) {
    return { allowed: false, skipReason: 'CRON_BATCH_DISABLED' };
  }
  if (job === 'watchdog' && !policy.enabledCronWatchdog) {
    return { allowed: false, skipReason: 'CRON_WATCHDOG_DISABLED' };
  }
  return { allowed: true, skipReason: null };
}

function normalizeForMatch(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractSignificantTokens(text: string): string[] {
  const normalized = normalizeForMatch(text);
  if (!normalized) return [];
  const rawTokens = normalized.split(' ').filter((t) => t.length >= 2);
  const stopWords = new Set([
    'the',
    'and',
    'for',
    'with',
    'this',
    'that',
    'from',
    'have',
    'will',
    'please',
    'order',
    'ครับ',
    'ค่ะ',
    'คะ',
    'นะ',
    'ที่',
    'และ',
    'ของ',
    'ใน',
    'ให้',
    'ได้',
    'ลูกค้า',
    'การ์ด',
  ]);
  return Array.from(new Set(rawTokens.filter((t) => !stopWords.has(t))));
}

export interface EvidenceVerificationResult {
  grounded: boolean;
  matchedRatio: number;
  adjustedConfidence: number;
  warning: string | null;
}

/**
 * Deterministic Evidence-Grounding Verifier:
 * Checks whether the LLM's cited `evidenceQuote` actually exists in the real deal context
 * (chat transcripts, emails, activity logs, notes). Caps confidence if ungrounded to prevent
 * hallucinated steps from ever entering Tier 1 auto-execution.
 */
export function verifyEvidenceQuoteAgainstCorpus(params: {
  evidenceQuote: string | null | undefined;
  corpusTexts: ReadonlyArray<string | null | undefined>;
  rawConfidence: number;
}): EvidenceVerificationResult {
  const safeConfidence = clampNumber(params.rawConfidence, 0.75, 0, 1);
  const quote = (params.evidenceQuote || '').trim();

  if (quote.length < 6) {
    return {
      grounded: false,
      matchedRatio: 0,
      adjustedConfidence: Math.min(safeConfidence, 0.65),
      warning: 'AI ไม่ได้แนบข้อความอ้างอิงจากบริบทจริง',
    };
  }

  const normalizedQuote = normalizeForMatch(quote);
  const fullCorpusNormalized = normalizeForMatch(
    params.corpusTexts.filter((t): t is string => Boolean(t && t.trim())).join(' \n ')
  );

  if (!normalizedQuote || !fullCorpusNormalized) {
    return {
      grounded: false,
      matchedRatio: 0,
      adjustedConfidence: Math.min(safeConfidence, 0.55),
      warning: 'ไม่พบข้อความต้นทางให้ตรวจสอบหลักฐาน',
    };
  }

  // Fast path: direct normalized substring match
  if (fullCorpusNormalized.includes(normalizedQuote)) {
    return {
      grounded: true,
      matchedRatio: 1,
      adjustedConfidence: safeConfidence,
      warning: null,
    };
  }

  // Fuzzy token-overlap fallback (handles minor spacing/punctuation/Thai segmentation differences)
  const quoteTokens = extractSignificantTokens(quote);
  if (quoteTokens.length === 0) {
    return {
      grounded: false,
      matchedRatio: 0,
      adjustedConfidence: Math.min(safeConfidence, 0.55),
      warning: 'ข้อความหลักฐานสั้นเกินไปจนไม่สามารถยืนยันได้',
    };
  }

  let matched = 0;
  for (const tok of quoteTokens) {
    if (fullCorpusNormalized.includes(tok)) {
      matched += 1;
    }
  }
  const ratio = matched / quoteTokens.length;
  if (ratio >= 0.65) {
    return {
      grounded: true,
      matchedRatio: Number(ratio.toFixed(2)),
      adjustedConfidence: safeConfidence,
      warning: null,
    };
  }

  return {
    grounded: false,
    matchedRatio: Number(ratio.toFixed(2)),
    adjustedConfidence: Math.min(safeConfidence, 0.52),
    warning: 'หลักฐานที่ AI อ้างอิงไม่ตรงกับข้อความจริงในการ์ด — กรุณาตรวจทานก่อนอนุมัติ',
  };
}

export interface DealRoutingCandidate {
  id: string;
  topic: string;
  stageName?: string | null;
  summaryText?: string | null;
  isCurrentDeal?: boolean;
}

export interface MultiCardRoutingDecision {
  targetDealId: string;
  confidence: number;
  needsDisambiguation: boolean;
  matchedCandidateTopic: string | null;
  ambiguousCandidateTopics: string[];
}

/**
 * 2-Stage Multi-Card Router:
 * When a single Account has multiple simultaneous OPEN deals (e.g. Humphrey ตู้7 vs ตู้8,
 * Auday - Haidar Mioskin ตู้2/26 vs ตู้5/26), scores token overlap between the incoming
 * message and each deal's topic/summary. Flags `needsDisambiguation = true` whenever the
 * match is ambiguous instead of silently mutating the wrong card.
 */
export function routeMessageAcrossAccountDeals(params: {
  messageText: string;
  currentDeal: DealRoutingCandidate;
  siblingOpenDeals: ReadonlyArray<DealRoutingCandidate>;
}): MultiCardRoutingDecision {
  const allCandidates: DealRoutingCandidate[] = [
    { ...params.currentDeal, isCurrentDeal: true },
    ...params.siblingOpenDeals.filter((s) => s.id !== params.currentDeal.id),
  ];

  if (allCandidates.length <= 1) {
    return {
      targetDealId: params.currentDeal.id,
      confidence: 1,
      needsDisambiguation: false,
      matchedCandidateTopic: params.currentDeal.topic,
      ambiguousCandidateTopics: [],
    };
  }

  const msgNorm = normalizeForMatch(params.messageText);
  const msgTokens = extractSignificantTokens(params.messageText);

  if (!msgNorm || msgTokens.length === 0) {
    return {
      targetDealId: params.currentDeal.id,
      confidence: 0.45,
      needsDisambiguation: true,
      matchedCandidateTopic: null,
      ambiguousCandidateTopics: allCandidates.slice(0, 4).map((c) => c.topic),
    };
  }

  // Extract explicit identifier tokens (container numbers like "ตู้7", "2/26", invoice/PO codes)
  const msgIdentifiers = new Set(
    (params.messageText.match(/(?:ตู้\s*\d+|#?[a-z]{2,}\d+|\d+\/\d{2,4}|\bpo\s*#?\d+)/gi) || []).map(
      (s) => s.toLowerCase().replace(/\s+/g, '')
    )
  );

  const scored = allCandidates.map((cand) => {
    const topicNorm = normalizeForMatch(cand.topic);
    const summaryNorm = normalizeForMatch(cand.summaryText || '');
    const combinedNorm = `${topicNorm} ${summaryNorm}`.trim();
    const candIdentifiers = new Set(
      (`${cand.topic} ${cand.summaryText || ''}`.match(
        /(?:ตู้\s*\d+|#?[a-z]{2,}\d+|\d+\/\d{2,4}|\bpo\s*#?\d+)/gi
      ) || []).map((s) => s.toLowerCase().replace(/\s+/g, ''))
    );

    let score = 0;
    // Exact container/PO/order identifier match carries high weight (+4)
    for (const idTok of msgIdentifiers) {
      if (candIdentifiers.has(idTok)) score += 4;
    }
    // Topic tokens carry medium weight (+2 each)
    const topicTokens = extractSignificantTokens(cand.topic);
    for (const tok of topicTokens) {
      if (msgNorm.includes(tok)) score += 2;
    }
    // Summary tokens carry light weight (+1 each, capped at +3)
    let summaryHits = 0;
    for (const tok of msgTokens) {
      if (summaryNorm.includes(tok) && !topicNorm.includes(tok)) {
        summaryHits += 1;
        if (summaryHits <= 3) score += 1;
      }
    }
    if (combinedNorm && msgNorm.includes(topicNorm) && topicNorm.length >= 4) {
      score += 4;
    }

    return { cand, score };
  });

  scored.sort((a, b) => b.score - a.score);
  const top = scored[0];
  const runnerUp = scored[1];
  const margin = top.score - (runnerUp?.score ?? 0);

  // Confident unambiguous match
  if (top.score >= 3 && margin >= 2) {
    return {
      targetDealId: top.cand.id,
      confidence: Math.min(0.95, 0.78 + Math.min(0.17, margin * 0.04)),
      needsDisambiguation: false,
      matchedCandidateTopic: top.cand.topic,
      ambiguousCandidateTopics: [],
    };
  }

  return {
    targetDealId: params.currentDeal.id,
    confidence: 0.48,
    needsDisambiguation: true,
    matchedCandidateTopic: top.score > 0 ? top.cand.topic : null,
    ambiguousCandidateTopics: allCandidates.slice(0, 4).map((c) => c.topic),
  };
}

export interface Tier1AutoLogEligibilityResult {
  eligible: boolean;
  reason:
    | 'ELIGIBLE_TIER1_SAFE_AUTO'
    | 'MODE_NOT_TIER1_AUTO'
    | 'NO_NEW_EVENT_INPUT'
    | 'EVIDENCE_NOT_GROUNDED'
    | 'MULTI_CARD_DISAMBIGUATION_REQUIRED'
    | 'CONFIDENCE_BELOW_THRESHOLD'
    | 'SUMMARY_TOO_SHORT';
}

/**
 * Strict 6-gate deterministic guard for Tier 1 Safe Auto-Execution (internal Activity Log only).
 * External replies (Tier 3) and CRM state changes (Tier 2) are NEVER eligible.
 */
export function evaluateTier1AutoLogEligibility(params: {
  policy: AiAutomationPolicyConfig;
  hasNewEventInput: boolean;
  evidenceGrounded: boolean;
  needsDisambiguation: boolean;
  effectiveConfidence: number;
  summaryText: string | null | undefined;
}): Tier1AutoLogEligibilityResult {
  if (params.policy.mode !== 'TIER1_SAFE_AUTO') {
    return { eligible: false, reason: 'MODE_NOT_TIER1_AUTO' };
  }
  if (!params.hasNewEventInput) {
    return { eligible: false, reason: 'NO_NEW_EVENT_INPUT' };
  }
  if (!params.evidenceGrounded) {
    return { eligible: false, reason: 'EVIDENCE_NOT_GROUNDED' };
  }
  if (params.needsDisambiguation) {
    return { eligible: false, reason: 'MULTI_CARD_DISAMBIGUATION_REQUIRED' };
  }
  if (params.effectiveConfidence < params.policy.minConfidenceForAutoLog) {
    return { eligible: false, reason: 'CONFIDENCE_BELOW_THRESHOLD' };
  }
  if ((params.summaryText || '').trim().length < 12) {
    return { eligible: false, reason: 'SUMMARY_TOO_SHORT' };
  }
  return { eligible: true, reason: 'ELIGIBLE_TIER1_SAFE_AUTO' };
}

const TIER_HEADER_STRIP_REGEX =
  /^\[TIER:(?:0H|9H|27H)(?::(?:OUTREACH|PROGRESS|\d+(?:\.\d+)?))?(?::\d+(?:\.\d+)?)?\]\s*/i;
const AI_AUTO_TAG_REGEX = /^\[AI:AUTO(?::([A-Z0-9_-]+))?\]\s*/i;

/**
 * Builds canonical ActivityLog content for Tier 1 Auto-Logged internal updates.
 * Preserves `[TIER:27H:...]` for card health while marking `[AI:AUTO:...]` for 1-click Undo UI.
 */
export function buildAiAutoActivityContent(params: {
  summaryText: string;
  grade?: 'PROGRESS_27H' | 'OUTREACH_27H';
  sourceTag?: string;
}): string {
  const cleanText = (params.summaryText || '').trim();
  const tierTag =
    params.grade === 'OUTREACH_27H' ? '[TIER:27H:OUTREACH]' : '[TIER:27H:PROGRESS]';
  const normalizedSource = (params.sourceTag || 'AGENT')
    .toUpperCase()
    .replace(/[^A-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 24);
  return `${tierTag} [AI:AUTO:${normalizedSource || 'AGENT'}] ${cleanText}`;
}

/**
 * Checks whether an ActivityLog content string was auto-posted by Tier 1 Safe Auto-Execute.
 */
export function isAiAutoActivityContent(rawContent: string | null | undefined): boolean {
  const withoutTier = (rawContent || '').replace(TIER_HEADER_STRIP_REGEX, '').trimStart();
  return AI_AUTO_TAG_REGEX.test(withoutTier);
}

/**
 * Extracts and strips the `[AI:AUTO:...]` prefix from tier-stripped activity text for clean display.
 */
export function parseAiAutoActivityTag(cleanContent: string): {
  isAuto: boolean;
  sourceTag: string | null;
  displayText: string;
} {
  const match = (cleanContent || '').match(AI_AUTO_TAG_REGEX);
  if (!match) {
    return { isAuto: false, sourceTag: null, displayText: cleanContent };
  }
  return {
    isAuto: true,
    sourceTag: match[1] ? match[1].toUpperCase() : 'AGENT',
    displayText: cleanContent.slice(match[0].length),
  };
}

const INTERNAL_STAFF_EMAIL_DOMAINS = new Set([
  'carebeau-enjoy.com',
  'sbinterlab.com',
  'sbinterlab.system',
]);

function isUsableCustomerEmail(raw: string | null | undefined): string | null {
  const cleaned = (raw || '').trim().toLowerCase();
  if (!cleaned || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleaned)) return null;
  const domain = cleaned.split('@')[1] || '';
  if (INTERNAL_STAFF_EMAIL_DOMAINS.has(domain)) return null;
  return cleaned;
}

/**
 * Resolves the primary external customer email on an Account for safe Gmail Draft creation.
 */
export function resolvePrimaryCustomerEmailForDraft(
  company:
    | {
        email?: string | null;
        emails?: string[] | null;
        contacts?: Array<{ email?: string | null; emails?: string[] | null }> | null;
      }
    | null
    | undefined
): string | null {
  if (!company) return null;
  const candidates: Array<string | null | undefined> = [
    company.email,
    ...(company.emails ?? []),
    ...(company.contacts ?? []).flatMap((c) => [c.email, ...(c.emails ?? [])]),
  ];
  for (const candidate of candidates) {
    const valid = isUsableCustomerEmail(candidate);
    if (valid) return valid;
  }
  return null;
}
