export const AI_AGENT_SYSTEM_EMAIL = 'ai-agent@sbinterlab.system';
export const AI_AGENT_DISPLAY_NAME = 'AI Agent';

export type AiActionPlanStatus =
  | 'PENDING'
  | 'EXECUTING'
  | 'APPROVED'
  | 'PARTIALLY_APPROVED'
  | 'CANCELLED'
  | 'SUPERSEDED';

export type AiActionStepType =
  | 'LOG_ACTIVITY'
  | 'SET_DUE_DATE'
  | 'CREATE_TODO'
  | 'MOVE_STAGE'
  | 'DRAFT_QUOTATION'
  | 'CREATE_DEAL'
  | 'SEND_EXTERNAL_REPLY';

export type AiActionStepStatus =
  | 'PENDING'
  | 'APPROVED'
  | 'EDITED_APPROVED'
  | 'SKIPPED'
  | 'REJECTED'
  | 'FAILED';

export type AiLearningRuleCategory =
  | 'ACTIVITY_SUMMARY'
  | 'DUE_DATE_RULE'
  | 'TODO_RULE'
  | 'STAGE_RULE'
  | 'QUOTATION_RULE'
  | 'REPLY_STYLE'
  | 'ROUTING_RULE'
  | 'RISK_RULE';

export type AiLearningRuleStatus = 'ACTIVE' | 'PROPOSED' | 'SUPERSEDED' | 'ARCHIVED';

export interface AiMemoryConsolidationResult {
  inspectedStepCount: number;
  inspectedPlanCount: number;
  ignoredCount: number;
  reinforcedCount: number;
  proposedCount: number;
  supersededProposalCount: number;
  skippedReason?: string;
}

export type AiCancelReasonTag =
  | 'UNNECESSARY_STEP'
  | 'WRONG_CARD'
  | 'NOT_YET'
  | 'WRONG_TONE'
  | 'INACCURATE_FACT'
  | 'OTHER';

export const AI_CANCEL_REASON_OPTIONS: Array<{ tag: AiCancelReasonTag; label: string }> = [
  { tag: 'UNNECESSARY_STEP', label: 'Step ซ้ำซ้อน/ไม่จำเป็น' },
  { tag: 'NOT_YET', label: 'ยังไม่ถึงขั้นตอน' },
  { tag: 'WRONG_TONE', label: 'โทนภาษาไม่ตรง' },
  { tag: 'INACCURATE_FACT', label: 'ข้อมูลผิด/ไม่ครบ' },
  { tag: 'WRONG_CARD', label: 'ผิดการ์ด' },
];

/**
 * SB Interlab Board Business Rule:
 * Non-revenue tasks (INTERNAL_TASK or cards in "General Tasks") stay in their lane until finished
 * and MUST NEVER be moved into sales funnel stages (Follow Up / Quotation / Negotiation).
 */
export function isNonRevenueGeneralTask(
  dealType?: string | null,
  stageName?: string | null
): boolean {
  if (dealType === 'INTERNAL_TASK') return true;
  const normalizedStage = (stageName || '').trim().toLowerCase();
  return normalizedStage.includes('general task');
}

export type AiChannelPlatform =
  | 'LINE_GROUP'
  | 'LINE_1TO1_STAFF'
  | 'WHATSAPP_COEX'
  | 'EMAIL'
  | 'PHONE_OFFLINE';

export interface DealChannelThreadDTO {
  id: string;
  platform: AiChannelPlatform;
  externalThreadId: string;
  displayName: string | null;
  phoneE164: string | null;
  status: 'ACTIVE' | 'IGNORED' | 'ARCHIVED';
  pinnedOpportunityId: string | null;
  pinnedOpportunityTopic?: string | null;
  companyId: string | null;
  lastMessageAt: string | null;
  lastCustomerMessageAt: string | null;
  pendingMessageCount: number;
}

export interface DealChannelBindingsResponse {
  boundThreads: DealChannelThreadDTO[];
  availableLineGroups: DealChannelThreadDTO[];
  suggestedPhones: string[];
  suggestedEmails: string[];
  hasInteractiveChatChannel: boolean;
}

export interface AiSourcePreviewItem {
  id?: string;
  senderType: 'CUSTOMER' | 'STAFF' | 'SYSTEM';
  senderName: string;
  text: string;
  occurredAt?: string;
  platform?: AiChannelPlatform | 'MANUAL';
}

export interface LogActivityStepPayload {
  summaryText: string;
  grade?: 'PROGRESS_27H' | 'OUTREACH_27H';
  sourceChannel?: string;
}

export interface SetDueDateStepPayload {
  dueDateIso: string; // YYYY-MM-DD
  reason: string;
}

export interface CreateTodoStepPayload {
  content: string;
  isPinned?: boolean;
}

export interface MoveStageStepPayload {
  targetStageId: string;
  targetStageName: string;
  reason?: string;
}

export interface DraftQuotationStepPayload {
  rawOrderText: string;
  summaryNote?: string;
}

export interface SendExternalReplyStepPayload {
  channel: 'WHATSAPP_COEX' | 'LINE_GROUP' | 'LINE_1TO1_STAFF';
  replyText: string;
  replyTextTh?: string | null;
  subjectTh?: string | null;
  language?: 'TH' | 'EN' | 'MIXED';
}

export type AiStepPayload = Record<string, unknown>;

export interface AgentActionStepDTO {
  id: string;
  planId: string;
  stepOrder: number;
  actionType: AiActionStepType;
  requiresHumanConfirm: boolean;
  title: string;
  proposedPayload: AiStepPayload;
  finalPayload: AiStepPayload | null;
  status: AiActionStepStatus;
  feedbackScore: number | null;
  appliedRuleIds: string[];
  executedResult: Record<string, unknown> | null;
  errorMessage: string | null;
}

export interface AiHumanAdvice {
  recommendedAction: string;
  contactRef?: string | null;
  talkingPoints: string[];
  suggestedTodoText?: string | null;
}

export interface AgentActionPlanDTO {
  id: string;
  opportunityId: string;
  threadId: string | null;
  triggerSource: string;
  sourceMessageIds: string[];
  sourcePreviews: AiSourcePreviewItem[];
  humanAdvice: AiHumanAdvice | null;
  summaryHeadline: string;
  status: AiActionPlanStatus;
  confidence: number | null;
  decidedById: string | null;
  decidedByName: string | null;
  decidedAt: string | null;
  cancelReasonTag: string | null;
  createdAt: string;
  steps: AgentActionStepDTO[];
}

export interface AgentLearningRuleDTO {
  id: string;
  scopeKey: string;
  companyId: string | null;
  companyName: string | null;
  departmentId: string | null;
  departmentName: string | null;
  category: AiLearningRuleCategory;
  status: AiLearningRuleStatus;
  normalizedPattern: string;
  instructionText: string;
  sourceSummary: string | null;
  supersedesRuleId: string | null;
  supersedesRuleText: string | null;
  preferredPayload: Record<string, unknown> | null;
  rawExamples: string[];
  approveCount: number;
  editCount: number;
  rejectCount: number;
  approvalRatePct: number;
  isPinned: boolean;
  autoExecuteEnabled: boolean;
  eligibleForAutoExecute: boolean;
  reviewedAt: string | null;
  lastUsedAt: string;
}

export interface AgentStepDecisionInput {
  stepId: string;
  approved: boolean;
  editedPayload?: AiStepPayload;
}

export type AiAgentFeedbackScore = 2 | 1 | -2;

/**
 * External customer-facing steps are hard-locked to require human confirmation.
 */
export function isExternalCustomerStep(actionType: AiActionStepType): boolean {
  return actionType === 'SEND_EXTERNAL_REPLY';
}

/**
 * Maps an ActionStepType to its corresponding AgentLearningRuleCategory.
 */
export function stepTypeToLearningCategory(actionType: AiActionStepType): AiLearningRuleCategory {
  switch (actionType) {
    case 'LOG_ACTIVITY':
      return 'ACTIVITY_SUMMARY';
    case 'SET_DUE_DATE':
      return 'DUE_DATE_RULE';
    case 'CREATE_TODO':
      return 'TODO_RULE';
    case 'MOVE_STAGE':
      return 'STAGE_RULE';
    case 'DRAFT_QUOTATION':
      return 'QUOTATION_RULE';
    case 'SEND_EXTERNAL_REPLY':
      return 'REPLY_STYLE';
    case 'CREATE_DEAL':
    default:
      return 'ROUTING_RULE';
  }
}

/**
 * Implicit Zero-Friction Feedback Scoring:
 * - Approved without edits => +2 (Exact Hit)
 * - Approved with edits    => +1 (Corrected Hit; diff is stored into AgentLearningRule)
 * - Skipped / Cancelled    => -2 (Rejected)
 */
export function computeStepFeedbackScore(approved: boolean, wasEdited: boolean): AiAgentFeedbackScore {
  if (!approved) return -2;
  return wasEdited ? 1 : 2;
}

export function computeRuleApprovalRate(
  approveCount: number,
  editCount: number,
  rejectCount: number
): number {
  const total = Math.max(0, approveCount) + Math.max(0, editCount) + Math.max(0, rejectCount);
  if (total === 0) return 0;
  return Math.round(((Math.max(0, approveCount) + Math.max(0, editCount)) / total) * 100);
}

export const AUTO_EXECUTE_MIN_DECISIONS = 20;
export const AUTO_EXECUTE_MIN_APPROVAL_PCT = 90;

/**
 * Determines whether a learned rule is eligible for optional Admin-enabled Auto-Execute.
 * REPLY_STYLE (external customer messages) is permanently forbidden from auto-execution.
 */
export function isRuleEligibleForAutoExecute(
  category: AiLearningRuleCategory,
  approveCount: number,
  editCount: number,
  rejectCount: number
): boolean {
  if (category === 'REPLY_STYLE') return false;
  const total = Math.max(0, approveCount) + Math.max(0, editCount) + Math.max(0, rejectCount);
  if (total < AUTO_EXECUTE_MIN_DECISIONS) return false;
  const approvalPct = computeRuleApprovalRate(approveCount, editCount, rejectCount);
  return approvalPct >= AUTO_EXECUTE_MIN_APPROVAL_PCT;
}

export function normalizeLearningPattern(raw: string): string {
  return (raw || '')
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, ' ')
    .trim()
    .slice(0, 120);
}

/**
 * Builds canonical ActivityLog content for an AI-proposed & human-approved update.
 * Uses explicit [TIER:27H:...] prefix so Red Card timer resets immediately and
 * Leaderboard credits verified progress/outreach without running redundant secondary AI grading.
 */
export function buildAiVerifiedActivityContent(params: {
  summaryText: string;
  grade?: 'PROGRESS_27H' | 'OUTREACH_27H';
  sourceTag?: string;
}): string {
  const cleanText = (params.summaryText || '').trim();
  const tierTag =
    params.grade === 'OUTREACH_27H' ? '[TIER:27H:OUTREACH]' : '[TIER:27H:PROGRESS]';
  const sourceBadge = params.sourceTag ? `[AI:${params.sourceTag.toUpperCase()}] ` : '[AI] ';
  return `${tierTag} ${sourceBadge}${cleanText}`;
}

/**
 * On-demand SWR key factory for a deal's pending AI Action Plan.
 * Fetches ONLY when the panel is open on the Activity tab AND the deal has a pending plan
 * (zero wasted queries on normal cards without pending AI plans).
 */
export function dealAiActionPlanKey(
  dealId?: string,
  activeTab?: string,
  isOpen?: boolean,
  hasPendingAiPlan?: boolean
): ['deal-ai-action-plan', string] | null {
  if (!isOpen || activeTab !== 'activity' || !dealId || !hasPendingAiPlan) {
    return null;
  }
  return ['deal-ai-action-plan', dealId];
}

export function isAiActionPlanKey(key: unknown): boolean {
  return Array.isArray(key) && key[0] === 'deal-ai-action-plan';
}

/**
 * On-demand SWR key factory for a deal's bound channels (LINE/WhatsApp/Email/Phone).
 * Fetches ONLY when the Card Actions drawer ('actions') or legacy summary surface is open.
 */
export function dealChannelsKey(
  dealId?: string,
  activeTab?: string,
  isOpen?: boolean
): ['deal-ai-channels', string] | null {
  if (!isOpen || (activeTab !== 'actions' && activeTab !== 'summary') || !dealId) {
    return null;
  }
  return ['deal-ai-channels', dealId];
}

export function isDealChannelsKey(key: unknown): boolean {
  return Array.isArray(key) && key[0] === 'deal-ai-channels';
}

// =============================================================================
// Google AI Overview + Ask Anything Sales Advisor + Shared Product Brain Types
// =============================================================================

export type AiOverviewSourceKind =
  | 'LINE'
  | 'WHATSAPP'
  | 'EMAIL'
  | 'ACTIVITY'
  | 'QUOTATION'
  | 'CATALOG';

export interface AiOverviewBullet {
  label: string;
  text: string;
  sources?: AiOverviewSourceKind[];
}

export interface AiOverviewUnknownProduct {
  rawPhrase: string;
  contextNote?: string | null;
}

export type AiOverviewScope = 'activity' | 'gmail' | 'whatsapp' | 'line' | 'all';

export interface DealAiOverviewDTO {
  scope?: AiOverviewScope;
  leadBeforeHighlight: string;
  highlightedPhrase: string;
  leadAfterHighlight: string;
  leadSources: AiOverviewSourceKind[];
  sectionHeading: string;
  bullets: AiOverviewBullet[];
  closingNote: string | null;
  unknownProducts: AiOverviewUnknownProduct[];
  sourcePreviews: AiSourcePreviewItem[];
  riskLevel: 'NONE' | 'WARNING' | 'CRITICAL';
  generatedAt: string;
  hasInteractiveChat: boolean;
  activeInteractiveChannel: 'LINE_GROUP' | 'WHATSAPP_COEX' | null;
}

export type AiAdvisorActionType =
  | 'LOG_ACTIVITY'
  | 'CREATE_TODO'
  | 'SEND_EXTERNAL_REPLY'
  | 'SET_DUE_DATE';

export interface AiAdvisorDraftAction {
  actionType: AiAdvisorActionType;
  title: string;
  draftText: string;
  draftTextTh?: string | null;
  channel?: 'LINE_GROUP' | 'WHATSAPP_COEX' | 'EMAIL' | null;
  emailTo?: string | null;
  emailCc?: string | null;
  emailSubject?: string | null;
  emailSubjectTh?: string | null;
  emailMailboxSlot?: 'primary' | 'secondary' | null;
  emailThreadId?: string | null;
  emailInReplyTo?: string | null;
  emailReferences?: string | null;
  grade?: 'PROGRESS_27H' | 'OUTREACH_27H';
  dueDateIso?: string | null;
  dueDateReason?: string | null;
}

export interface AiAdvisorChatMessage {
  role: 'user' | 'assistant';
  text: string;
}

export interface AiHighlightAnnotation {
  id: string;
  index: number;
  surface: 'overview' | 'advisor' | 'workspace';
  sourceTurnId?: string | null;
  /** W3C Web Annotation TextQuoteSelector exact selected string */
  exact: string;
  /** W3C TextQuoteSelector preceding context snippet */
  prefix: string;
  /** W3C TextQuoteSelector trailing context snippet */
  suffix: string;
  /** Full paragraph / table row / bullet containing the quote for LLM grounding */
  surroundingText: string;
  /** Optional specific user question for this pin (empty = deep-dive explain) */
  comment: string;
}

export interface AiAdvisorMediaAttachment {
  id: string;
  url: string;
  fileName: string;
  dateThai: string;
  author: string;
  caption?: string | null;
  source: 'ACTIVITY' | 'LINE' | 'WHATSAPP';
}

export interface AiAdvisorAskResponse {
  replyText: string;
  sources: AiOverviewSourceKind[];
  clarifyingQuestions?: string[];
  followUpSuggestions?: string[];
  attachments?: AiAdvisorMediaAttachment[];
  suggestedNextCommand?: 'reply' | 'activity' | 'todo' | 'due' | null;
  draftAction: AiAdvisorDraftAction | null;
  unknownProducts: AiOverviewUnknownProduct[];
}

export interface CatalogProductPickerOption {
  productId: string;
  productName: string;
  brand: string | null;
  cartonQuantity: number | null;
  variants: Array<{
    id: string;
    formula: string;
    price: number;
  }>;
}

/**
 * On-demand SWR key factory for a deal's Google-style AI Overview.
 * Fetches ONLY when the drawer is open on the Activity tab AND AI is enabled or pending.
 */
export function dealAiOverviewKey(
  dealId?: string,
  activeTab?: string,
  isOpen?: boolean,
  shouldLoadOverview?: boolean
): ['deal-ai-overview', string] | null {
  if (!isOpen || activeTab !== 'activity' || !dealId || !shouldLoadOverview) {
    return null;
  }
  return ['deal-ai-overview', dealId];
}

const VALID_OVERVIEW_SCOPES = new Set<AiOverviewScope>([
  'activity',
  'gmail',
  'whatsapp',
  'line',
]);

/**
 * Per-tab on-demand SWR key factory for channel-scoped AI Overviews.
 * Loads strictly for the currently active tab ('activity' | 'gmail' | 'whatsapp' | 'line').
 */
export function dealScopedAiOverviewKey(
  dealId?: string,
  activeTab?: string,
  isOpen?: boolean,
  shouldLoadOverview?: boolean
): ['deal-ai-overview', string, AiOverviewScope] | null {
  if (!isOpen || !dealId || !shouldLoadOverview || !activeTab) {
    return null;
  }
  if (!VALID_OVERVIEW_SCOPES.has(activeTab as AiOverviewScope)) {
    return null;
  }
  return ['deal-ai-overview', dealId, activeTab as AiOverviewScope];
}

export function isDealAiOverviewKey(key: unknown): boolean {
  return Array.isArray(key) && key[0] === 'deal-ai-overview';
}
