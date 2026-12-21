import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAiAutoActivityContent,
  classifyStepRiskTier,
  DEFAULT_AI_AUTOMATION_POLICY,
  evaluateCronGate,
  evaluateTier1AutoLogEligibility,
  isAiAutoActivityContent,
  parseAiAutoActivityTag,
  parseAiAutomationPolicyConfig,
  resolvePrimaryCustomerEmailForDraft,
  routeMessageAcrossAccountDeals,
  serializeAiAutomationPolicyConfig,
  verifyEvidenceQuoteAgainstCorpus,
} from './automation-policy';
import { buildVerifiedPlanSteps } from '../plan-prompt-builder';

test('parseAiAutomationPolicyConfig falls back safely to SHADOW mode and roundtrips cleanly', () => {
  const def = parseAiAutomationPolicyConfig(null);
  assert.equal(def.mode, 'SHADOW');
  assert.equal(def.enabledCronBatch, true);

  const custom = {
    ...DEFAULT_AI_AUTOMATION_POLICY,
    mode: 'PAUSED' as const,
    maxPlansPerRun: 9,
    updatedByName: 'Admin',
  };
  const roundtrip = parseAiAutomationPolicyConfig(serializeAiAutomationPolicyConfig(custom));
  assert.equal(roundtrip.mode, 'PAUSED');
  assert.equal(roundtrip.maxPlansPerRun, 9);
  assert.equal(roundtrip.updatedByName, 'Admin');
});

test('evaluateCronGate blocks both workers immediately when Kill-Switch mode is PAUSED', () => {
  const paused = { ...DEFAULT_AI_AUTOMATION_POLICY, mode: 'PAUSED' as const };
  assert.equal(evaluateCronGate(paused, 'batch').allowed, false);
  assert.equal(evaluateCronGate(paused, 'watchdog').allowed, false);
  assert.equal(evaluateCronGate(paused, 'batch').skipReason, 'AUTOMATION_PAUSED_KILL_SWITCH');

  const shadow = { ...DEFAULT_AI_AUTOMATION_POLICY, mode: 'SHADOW' as const };
  assert.equal(evaluateCronGate(shadow, 'batch').allowed, true);
  assert.equal(evaluateCronGate(shadow, 'watchdog').allowed, true);
});

test('classifyStepRiskTier locks external customer replies permanently to TIER3_HUMAN_ONLY', () => {
  assert.equal(classifyStepRiskTier('SEND_EXTERNAL_REPLY', true), 'TIER3_HUMAN_ONLY');
  assert.equal(classifyStepRiskTier('SEND_EXTERNAL_REPLY', false), 'TIER3_HUMAN_ONLY');
  assert.equal(classifyStepRiskTier('LOG_ACTIVITY', true), 'TIER1_INTERNAL_AUTO');
  assert.equal(classifyStepRiskTier('LOG_ACTIVITY', false), 'TIER2_APPROVE_QUEUE');
  assert.equal(classifyStepRiskTier('MOVE_STAGE', true), 'TIER2_APPROVE_QUEUE');
  assert.equal(classifyStepRiskTier('SET_DUE_DATE', true), 'TIER2_APPROVE_QUEUE');
});

test('verifyEvidenceQuoteAgainstCorpus passes real quotes and demotes hallucinated quotes', () => {
  const corpus = [
    '[ลูกค้า: Humphrey] Please send us the updated proforma invoice for Container 7 and confirm loading date 24 Dec.',
    '[Activity] แจ้งราคาค่าขนส่งไปไนจีเรียแล้ว รอลูกค้าโอนมัดจำ 30%',
  ];

  const exact = verifyEvidenceQuoteAgainstCorpus({
    evidenceQuote: 'Please send us the updated proforma invoice for Container 7',
    corpusTexts: corpus,
    rawConfidence: 0.92,
  });
  assert.equal(exact.grounded, true);
  assert.equal(exact.adjustedConfidence, 0.92);
  assert.equal(exact.warning, null);

  const hallucinated = verifyEvidenceQuoteAgainstCorpus({
    evidenceQuote: 'Customer confirmed wire transfer of 50000 USD for Hair Serum',
    corpusTexts: corpus,
    rawConfidence: 0.94,
  });
  assert.equal(hallucinated.grounded, false);
  assert.ok(hallucinated.adjustedConfidence <= 0.55);
  assert.ok(hallucinated.warning);
});

test('routeMessageAcrossAccountDeals routes explicit container/product mentions cleanly and flags ambiguity', () => {
  const current = {
    id: 'deal-7',
    topic: 'Order 12/26 (ตู้7)',
    summaryText: 'รอโอนมัดจำสำหรับตู้ 7 น้ำมันมะพร้าว',
  };
  const siblings = [
    {
      id: 'deal-8',
      topic: 'Order 12/26 (ตู้8)',
      summaryText: 'รอคอนเฟิร์มสูตรวิตามินอีสำหรับตู้ 8',
    },
  ];

  // Clear match to ตู้8
  const clearOther = routeMessageAcrossAccountDeals({
    messageText: 'ลูกค้าแจ้งคอนเฟิร์มตู้8 แล้ว ขอเริ่มผลิตวิตามินอีได้เลย',
    currentDeal: current,
    siblingOpenDeals: siblings,
  });
  assert.equal(clearOther.needsDisambiguation, false);
  assert.equal(clearOther.targetDealId, 'deal-8');

  // Ambiguous generic message with no container/product hint
  const ambiguous = routeMessageAcrossAccountDeals({
    messageText: 'Hi, please send the invoice as soon as possible.',
    currentDeal: current,
    siblingOpenDeals: siblings,
  });
  assert.equal(ambiguous.needsDisambiguation, true);
  assert.ok(ambiguous.confidence <= 0.5);
  assert.equal(ambiguous.ambiguousCandidateTopics.length, 2);

  // Single-deal account never requires disambiguation
  const single = routeMessageAcrossAccountDeals({
    messageText: 'Hi, please send the invoice.',
    currentDeal: current,
    siblingOpenDeals: [],
  });
  assert.equal(single.needsDisambiguation, false);
  assert.equal(single.targetDealId, 'deal-7');
});

test('evaluateTier1AutoLogEligibility enforces all 6 safety gates strictly', () => {
  const autoPolicy = { ...DEFAULT_AI_AUTOMATION_POLICY, mode: 'TIER1_SAFE_AUTO' as const };
  const validInput = {
    policy: autoPolicy,
    hasNewEventInput: true,
    evidenceGrounded: true,
    needsDisambiguation: false,
    effectiveConfidence: 0.91,
    summaryText: 'ลูกค้ายืนยันสั่งผลิต 1,000 ชิ้นและขอใบแจ้งหนี้มัดจำ 30%',
  };

  assert.deepEqual(evaluateTier1AutoLogEligibility(validInput), {
    eligible: true,
    reason: 'ELIGIBLE_TIER1_SAFE_AUTO',
  });
  assert.equal(
    evaluateTier1AutoLogEligibility({
      ...validInput,
      policy: { ...autoPolicy, mode: 'SHADOW' },
    }).reason,
    'MODE_NOT_TIER1_AUTO'
  );
  assert.equal(
    evaluateTier1AutoLogEligibility({ ...validInput, hasNewEventInput: false }).reason,
    'NO_NEW_EVENT_INPUT'
  );
  assert.equal(
    evaluateTier1AutoLogEligibility({ ...validInput, evidenceGrounded: false }).reason,
    'EVIDENCE_NOT_GROUNDED'
  );
  assert.equal(
    evaluateTier1AutoLogEligibility({ ...validInput, needsDisambiguation: true }).reason,
    'MULTI_CARD_DISAMBIGUATION_REQUIRED'
  );
  assert.equal(
    evaluateTier1AutoLogEligibility({ ...validInput, effectiveConfidence: 0.72 }).reason,
    'CONFIDENCE_BELOW_THRESHOLD'
  );
  assert.equal(
    evaluateTier1AutoLogEligibility({ ...validInput, summaryText: 'สั้นไป' }).reason,
    'SUMMARY_TOO_SHORT'
  );
});

test('buildAiAutoActivityContent & tag helpers roundtrip cleanly without polluting display text', () => {
  const raw = buildAiAutoActivityContent({
    summaryText: 'ลูกค้าคอนเฟิร์มตัวอย่างสูตรวิตามินอีแล้ว',
    grade: 'PROGRESS_27H',
    sourceTag: 'WHATSAPP_COEX',
  });
  assert.equal(
    raw,
    '[TIER:27H:PROGRESS] [AI:AUTO:WHATSAPP_COEX] ลูกค้าคอนเฟิร์มตัวอย่างสูตรวิตามินอีแล้ว'
  );
  assert.equal(isAiAutoActivityContent(raw), true);
  assert.equal(isAiAutoActivityContent('[TIER:27H:PROGRESS] โทรแจ้งราคาแล้ว'), false);

  const withoutTier = raw.replace(/^\[TIER:[^\]]+\]\s*/i, '');
  const parsed = parseAiAutoActivityTag(withoutTier);
  assert.equal(parsed.isAuto, true);
  assert.equal(parsed.sourceTag, 'WHATSAPP_COEX');
  assert.equal(parsed.displayText, 'ลูกค้าคอนเฟิร์มตัวอย่างสูตรวิตามินอีแล้ว');
});

test('resolvePrimaryCustomerEmailForDraft ignores internal staff domains and picks external customer email', () => {
  assert.equal(
    resolvePrimaryCustomerEmailForDraft({
      email: 'export@carebeau-enjoy.com',
      emails: ['invalid-email', 'buyer@globalbeauty.com'],
    }),
    'buyer@globalbeauty.com'
  );
  assert.equal(
    resolvePrimaryCustomerEmailForDraft({
      email: null,
      contacts: [{ email: 'owner@clientcorp.co' }],
    }),
    'owner@clientcorp.co'
  );
  assert.equal(
    resolvePrimaryCustomerEmailForDraft({
      email: 'sales@sbinterlab.com',
      contacts: [],
    }),
    null
  );
});

test('buildVerifiedPlanSteps emits human-confirmed EMAIL_DRAFT step when deal has customer email and no chat', () => {
  const { stepsToCreate } = buildVerifiedPlanSteps({
    parsed: {
      summaryHeadline: 'Draft follow-up email for quotation',
      confidence: 0.9,
      riskLevel: 'NONE',
      suggestedCustomerReply: 'Dear John, please find our updated quotation details.',
      suggestedReplyLanguage: 'EN',
    },
    dealTopic: '#OEM Vitamin E Cream',
    dealType: 'SALES_DEAL',
    dealStageId: 'stage-1',
    dealStageName: 'Follow Up',
    todayBangkokIso: '2026-12-18',
    hasNewEventInput: false,
    allowExternalReplyStep: false,
    activeInteractiveChannel: null,
    draftEmailRecipient: 'john@nordiccare.dk',
    latestGmailSubject: 'Quotation Vitamin E Cream',
    sourceChannel: 'AUTO_CONTEXT_ANALYZE',
    validStageMap: new Map([['stage-1', 'Follow Up']]),
    appliedRuleIds: [],
    evidenceCheck: { grounded: true, matchedRatio: 1, adjustedConfidence: 0.9, warning: null },
    routingCheck: null,
  });

  const emailStep = stepsToCreate.find((s) => s.actionType === 'SEND_EXTERNAL_REPLY');
  assert.ok(emailStep, 'Expected EMAIL_DRAFT step inside SEND_EXTERNAL_REPLY');
  assert.equal(emailStep.requiresHumanConfirm, true);
  const payload = emailStep.proposedPayloadJson as Record<string, unknown>;
  assert.equal(payload.channel, 'EMAIL_DRAFT');
  assert.equal(payload.to, 'john@nordiccare.dk');
  assert.equal(payload.subject, 'Re: Quotation Vitamin E Cream');
});

test('buildVerifiedPlanSteps hard-blocks MOVE_STAGE, CREATE_TODO, and Watchdog SET_DUE_DATE', () => {
  const { stepsToCreate, humanAdvice } = buildVerifiedPlanSteps({
    parsed: {
      summaryHeadline: 'Stale deal check',
      confidence: 0.95,
      riskLevel: 'WARNING',
      dueDateIso: '2026-12-22',
      dueDateReason: 'Follow up tomorrow',
      moveToStageId: 'stage-follow-up',
      moveToStageReason: 'Waiting on customer',
      todoContent: 'Call customer',
      humanAdvice: {
        recommendedAction: 'Call customer to follow up',
        contactRef: '081-000-0000',
        talkingPoints: ['Check feedback'],
        suggestedTodoText: 'Call customer',
      },
    },
    dealTopic: '#OEM Cream 88',
    dealType: 'SALES_DEAL',
    dealStageId: 'stage-1',
    dealStageName: 'In Progress',
    todayBangkokIso: '2026-12-21',
    hasNewEventInput: false,
    allowDueDateStep: false,
    allowExternalReplyStep: false,
    activeInteractiveChannel: null,
    sourceChannel: 'WATCHDOG_STALE_DEAL',
    validStageMap: new Map([
      ['stage-1', 'In Progress'],
      ['stage-follow-up', 'Follow Up'],
    ]),
    appliedRuleIds: [],
    evidenceCheck: { grounded: true, matchedRatio: 1, adjustedConfidence: 0.95, warning: null },
    routingCheck: null,
  });

  assert.equal(stepsToCreate.some((s) => s.actionType === 'MOVE_STAGE'), false);
  assert.equal(stepsToCreate.some((s) => s.actionType === 'CREATE_TODO'), false);
  assert.equal(stepsToCreate.some((s) => s.actionType === 'SET_DUE_DATE'), false);
  assert.equal(humanAdvice?.suggestedTodoText, null);

  // Explicit user instruction (allowDueDateStep: true) still permits SET_DUE_DATE
  const manual = buildVerifiedPlanSteps({
    parsed: {
      summaryHeadline: 'Set reminder for Monday',
      confidence: 0.95,
      riskLevel: 'NONE',
      dueDateIso: '2026-12-23',
      dueDateReason: 'User requested follow-up reminder',
    },
    dealTopic: '#OEM Cream 88',
    dealType: 'SALES_DEAL',
    dealStageId: 'stage-1',
    dealStageName: 'In Progress',
    todayBangkokIso: '2026-12-21',
    hasNewEventInput: true,
    allowDueDateStep: true,
    allowExternalReplyStep: false,
    activeInteractiveChannel: null,
    sourceChannel: 'AI_MANAGER_BATCH',
    validStageMap: new Map([['stage-1', 'In Progress']]),
    appliedRuleIds: [],
    evidenceCheck: { grounded: true, matchedRatio: 1, adjustedConfidence: 0.95, warning: null },
    routingCheck: null,
  });
  assert.equal(manual.stepsToCreate.some((s) => s.actionType === 'SET_DUE_DATE'), true);
});
