import {
  normalizeLearningPattern,
  type AiActionStepStatus,
  type AiActionStepType,
  type AiLearningRuleCategory,
  type AiLearningRuleStatus,
} from './types';

export interface PlaybookRuleCandidate {
  id: string;
  scopeKey: string;
  category: AiLearningRuleCategory;
  status: AiLearningRuleStatus;
  normalizedPattern: string;
  instructionText: string;
  approveCount: number;
  editCount: number;
  rejectCount: number;
  isPinned: boolean;
  lastUsedAt: Date;
}

export interface FewShotStepCandidate {
  id: string;
  actionType: AiActionStepType;
  status: Extract<AiActionStepStatus, 'APPROVED' | 'EDITED_APPROVED'>;
  proposedPayload: Record<string, unknown>;
  finalPayload: Record<string, unknown> | null;
  companyId: string | null;
  companyName: string | null;
  dealType: string | null;
  updatedAt: Date;
}

export interface SelectedFewShotExample {
  stepId: string;
  actionType: AiActionStepType;
  wasEdited: boolean;
  companyName: string | null;
  beforeText: string;
  afterText: string;
  score: number;
}

export type ConsolidationJudgeAction =
  | 'IGNORE'
  | 'REINFORCE'
  | 'MERGE'
  | 'PROPOSE_NEW'
  | 'SUPERSEDE';

export interface RawConsolidationDecision {
  action?: string;
  targetRuleId?: string | null;
  scopeKey?: string | null;
  category?: string | null;
  instructionText?: string | null;
  reason?: string | null;
  exampleSnippet?: string | null;
}

export interface ValidatedConsolidationDecision {
  action: ConsolidationJudgeAction;
  targetRuleId: string | null;
  scopeKey: string;
  category: AiLearningRuleCategory;
  instructionText: string;
  reason: string;
  exampleSnippet: string | null;
}

const VALID_CATEGORIES = new Set<AiLearningRuleCategory>([
  'ACTIVITY_SUMMARY',
  'DUE_DATE_RULE',
  'TODO_RULE',
  'STAGE_RULE',
  'QUOTATION_RULE',
  'REPLY_STYLE',
  'ROUTING_RULE',
  'RISK_RULE',
]);

export function isInternalTelemetryPattern(normalizedPattern: string): boolean {
  return (normalizedPattern || '').trim().toLowerCase().startsWith('baseline ');
}

export function extractPrimaryStepPayloadText(
  payload: Record<string, unknown> | null | undefined
): string {
  if (!payload) return '';
  for (const key of [
    'replyText',
    'summaryText',
    'content',
    'targetStageName',
    'dueDateIso',
    'rawOrderText',
  ]) {
    if (typeof payload[key] === 'string' && payload[key].trim()) {
      return payload[key].trim();
    }
  }
  return '';
}

function scopeSpecificityScore(scopeKey: string): number {
  if (scopeKey.startsWith('COMPANY:')) return 30;
  if (scopeKey.startsWith('DEPT:')) return 20;
  return 10;
}

/**
 * Layer 3 (Clean Active Playbook Selection):
 * Injects ONLY ACTIVE, non-baseline rules, capped cleanly to avoid prompt bloat,
 * with explicit COMPANY > DEPT > GLOBAL hierarchy and pinned priority.
 */
export function selectActivePlaybookRulesForPrompt<T extends PlaybookRuleCandidate>(
  rules: T[],
  limits: { maxPositive?: number; maxNegative?: number } = {}
): { positiveRules: T[]; negativeRules: T[] } {
  const maxPositive = limits.maxPositive ?? 12;
  const maxNegative = limits.maxNegative ?? 6;

  const cleanActive = rules.filter(
    (r) => r.status === 'ACTIVE' && !isInternalTelemetryPattern(r.normalizedPattern)
  );

  const positiveCandidates = cleanActive
    .filter(
      (r) =>
        !r.normalizedPattern.startsWith('avoid ') &&
        (r.isPinned || r.approveCount + r.editCount >= r.rejectCount)
    )
    .sort((a, b) => {
      const scoreA =
        scopeSpecificityScore(a.scopeKey) +
        (a.isPinned ? 40 : 0) +
        Math.min(25, a.approveCount * 2 + a.editCount - a.rejectCount);
      const scoreB =
        scopeSpecificityScore(b.scopeKey) +
        (b.isPinned ? 40 : 0) +
        Math.min(25, b.approveCount * 2 + b.editCount - b.rejectCount);
      if (scoreB !== scoreA) return scoreB - scoreA;
      return b.lastUsedAt.getTime() - a.lastUsedAt.getTime();
    });

  const negativeCandidates = cleanActive
    .filter(
      (r) =>
        r.normalizedPattern.startsWith('avoid ') ||
        (!r.isPinned && r.rejectCount > r.approveCount + r.editCount)
    )
    .sort((a, b) => {
      const scoreA = scopeSpecificityScore(a.scopeKey) + Math.min(30, a.rejectCount * 3);
      const scoreB = scopeSpecificityScore(b.scopeKey) + Math.min(30, b.rejectCount * 3);
      if (scoreB !== scoreA) return scoreB - scoreA;
      return b.lastUsedAt.getTime() - a.lastUsedAt.getTime();
    });

  // Deduplicate exact normalized instruction across scopes (higher-priority scope wins)
  const seenInstructions = new Set<string>();
  const dedupe = (items: T[], max: number): T[] => {
    const out: T[] = [];
    for (const item of items) {
      const key = `${item.category}:${normalizeLearningPattern(item.instructionText).slice(0, 80)}`;
      if (seenInstructions.has(key)) continue;
      seenInstructions.add(key);
      out.push(item);
      if (out.length >= max) break;
    }
    return out;
  };

  return {
    positiveRules: dedupe(positiveCandidates, maxPositive),
    negativeRules: dedupe(negativeCandidates, maxNegative),
  };
}

/**
 * Layer 4 (Dynamic Few-Shot Retrieval):
 * Ranks real previously approved & edited steps matching the target deal's customer,
 * deal type, and channel context so AI mirrors real team tone & phrasing immediately.
 */
export function rankAndSelectFewShotExamples(
  candidates: FewShotStepCandidate[],
  target: {
    companyId: string | null;
    dealType: string | null;
    hasInteractiveChat: boolean;
    hasNewEventInput: boolean;
    now?: Date;
  },
  maxExamples = 3
): SelectedFewShotExample[] {
  const nowMs = (target.now ?? new Date()).getTime();
  const scored: SelectedFewShotExample[] = [];

  for (const c of candidates) {
    const beforeText = extractPrimaryStepPayloadText(c.proposedPayload).slice(0, 140);
    const afterText = extractPrimaryStepPayloadText(c.finalPayload ?? c.proposedPayload).slice(0, 200);
    if (!afterText || afterText.length < 6) continue;

    // Skip trivial no-op edits where text didn't change
    const wasEdited = c.status === 'EDITED_APPROVED' && Boolean(beforeText && beforeText !== afterText);

    // Do not show external reply examples for non-chat deals
    if (!target.hasInteractiveChat && c.actionType === 'SEND_EXTERNAL_REPLY') continue;
    // Do not show LOG_ACTIVITY examples when there is no new chat/event
    if (!target.hasNewEventInput && c.actionType === 'LOG_ACTIVITY') continue;

    let score = 0;
    if (target.companyId && c.companyId === target.companyId) {
      score += 50;
    }
    if (wasEdited) {
      score += 25;
    }
    if (target.dealType && c.dealType === target.dealType) {
      score += 20;
    }
    if (target.hasInteractiveChat && c.actionType === 'SEND_EXTERNAL_REPLY') {
      score += 18;
    } else if (target.hasNewEventInput && c.actionType === 'LOG_ACTIVITY') {
      score += 12;
    } else if (c.actionType === 'CREATE_TODO') {
      score += 6;
    }

    const ageDays = Math.max(0, (nowMs - c.updatedAt.getTime()) / (24 * 60 * 60 * 1000));
    const recencyBonus = Math.max(0, Math.round(10 - (ageDays / 90) * 10));
    score += recencyBonus;

    scored.push({
      stepId: c.id,
      actionType: c.actionType,
      wasEdited,
      companyName: c.companyName,
      beforeText,
      afterText,
      score,
    });
  }

  scored.sort((a, b) => b.score - a.score);

  const selected: SelectedFewShotExample[] = [];
  const seenAfter = new Set<string>();
  const countByType = new Map<AiActionStepType, number>();

  for (const item of scored) {
    const norm = normalizeLearningPattern(item.afterText).slice(0, 80);
    if (!norm || seenAfter.has(norm)) continue;
    const typeCount = countByType.get(item.actionType) ?? 0;
    if (typeCount >= 2) continue;

    seenAfter.add(norm);
    countByType.set(item.actionType, typeCount + 1);
    selected.push(item);
    if (selected.length >= maxExamples) break;
  }

  return selected;
}

export function formatDynamicFewShotPromptBlock(examples: SelectedFewShotExample[]): string {
  if (examples.length === 0) return '';

  const lines = examples.map((ex, idx) => {
    const scopeHint = ex.companyName ? ` · ${ex.companyName}` : '';
    if (ex.wasEdited && ex.beforeText) {
      return `${idx + 1}. [${ex.actionType}${scopeHint}] ทีมปรับแก้จาก "${ex.beforeText}" → เป็น "${ex.afterText}"`;
    }
    return `${idx + 1}. [${ex.actionType}${scopeHint}] ตัวอย่างที่ทีมอนุมัติแล้ว: "${ex.afterText}"`;
  });

  return `ตัวอย่างจริงที่ทีมอนุมัติ/ปรับแก้แล้ว (Dynamic Few-Shot — ยึดสไตล์และระดับความกระชับนี้):\n${lines.join('\n')}`.slice(
    0,
    1200
  );
}

/**
 * Layer 2 (Conflict Arbitrator Validator):
 * Guards LLM Judge decisions against hallucinated rule IDs, invalid scopes, or empty prose.
 */
export function validateConsolidationDecision(
  raw: RawConsolidationDecision,
  validRuleIds: Set<string>,
  allowedScopeKeys: Set<string>
): ValidatedConsolidationDecision | null {
  const actionRaw = (raw.action || '').trim().toUpperCase();
  const allowedActions: ConsolidationJudgeAction[] = [
    'IGNORE',
    'REINFORCE',
    'MERGE',
    'PROPOSE_NEW',
    'SUPERSEDE',
  ];
  if (!allowedActions.includes(actionRaw as ConsolidationJudgeAction)) {
    return null;
  }
  const action = actionRaw as ConsolidationJudgeAction;

  const targetRuleId =
    typeof raw.targetRuleId === 'string' && validRuleIds.has(raw.targetRuleId.trim())
      ? raw.targetRuleId.trim()
      : null;

  if ((action === 'REINFORCE' || action === 'MERGE' || action === 'SUPERSEDE') && !targetRuleId) {
    return null;
  }

  const rawCategory = (raw.category || '').trim().toUpperCase() as AiLearningRuleCategory;
  const category: AiLearningRuleCategory = VALID_CATEGORIES.has(rawCategory)
    ? rawCategory
    : 'ACTIVITY_SUMMARY';

  const rawScope = (raw.scopeKey || 'GLOBAL').trim();
  const scopeKey = allowedScopeKeys.has(rawScope) ? rawScope : 'GLOBAL';

  const instructionText = (raw.instructionText || '').trim().slice(0, 320);
  if (
    (action === 'PROPOSE_NEW' || action === 'MERGE' || action === 'SUPERSEDE') &&
    instructionText.length < 8
  ) {
    return null;
  }

  const reason = (raw.reason || '').trim().slice(0, 240) || 'สรุปจากรูปแบบการแก้ไข/คัดกรองของทีม';
  const exampleSnippet =
    typeof raw.exampleSnippet === 'string' && raw.exampleSnippet.trim().length > 0
      ? raw.exampleSnippet.trim().slice(0, 220)
      : null;

  return {
    action,
    targetRuleId,
    scopeKey,
    category,
    instructionText,
    reason,
    exampleSnippet,
  };
}

/**
 * Prevents emitting a redundant CREATE_TODO step when humanAdvice already states
 * the exact same follow-up task (avoids showing the same sentence twice in the banner).
 */
export function isDuplicateAdviceTodo(
  humanAdvice: { recommendedAction?: string | null; suggestedTodoText?: string | null } | null | undefined,
  todoContent: string | null | undefined
): boolean {
  if (!humanAdvice || !todoContent) return false;
  const normTodo = normalizeLearningPattern(todoContent);
  if (!normTodo) return false;

  const candidates = [humanAdvice.recommendedAction, humanAdvice.suggestedTodoText]
    .map((s) => normalizeLearningPattern(s || ''))
    .filter((s) => s.length >= 6);

  for (const cand of candidates) {
    if (normTodo === cand || normTodo.includes(cand) || cand.includes(normTodo)) {
      return true;
    }
    const todoTokens = new Set(normTodo.split(/\s+/).filter((t) => t.length >= 2));
    const candTokens = cand.split(/\s+/).filter((t) => t.length >= 2);
    if (todoTokens.size > 0 && candTokens.length > 0) {
      let overlap = 0;
      for (const tok of candTokens) {
        if (todoTokens.has(tok)) overlap += 1;
      }
      if (overlap / Math.min(todoTokens.size, candTokens.length) >= 0.65) {
        return true;
      }
    }
  }
  return false;
}
