import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  AUTO_EXECUTE_MIN_DECISIONS,
  buildAiVerifiedActivityContent,
  computeRuleApprovalRate,
  computeStepFeedbackScore,
  dealAiActionPlanKey,
  dealChannelsKey,
  isAiActionPlanKey,
  isDealChannelsKey,
  isExternalCustomerStep,
  isNonRevenueGeneralTask,
  isRuleEligibleForAutoExecute,
  normalizeLearningPattern,
} from './types';
import {
  cleanActivityTextForAi,
  computeSilenceMetrics,
  extractPhoneHintsFromTexts,
} from './context';
import { scoreDealMatchForMessage } from './line-ingestion';
import { extractWhatsAppCoexistenceEvents } from './whatsapp-ingestion';
import {
  formatDynamicFewShotPromptBlock,
  rankAndSelectFewShotExamples,
  selectActivePlaybookRulesForPrompt,
  validateConsolidationDecision,
} from './learning-policy';
import { evaluateWatchdogEligibility } from './watchdog-policy';
import {
  resolveQuotationAliasWriteStrategy,
  selectRelevantQuotationAliases,
  type AiAliasMemoryEntry,
} from '@/lib/quotation/quotation-ai-parser';
import {
  buildAiActionPlanFlexMessage,
  parseAiPlanLinePostback,
} from '@/lib/line/line-flex';
import {
  normalizeWhatsAppPhoneE164,
  verifyWhatsAppWebhookSignature,
} from '@/lib/whatsapp/whatsapp-client';
import {
  buildOpportunityAccessWhere,
  evaluateOpportunityAccess,
  type OpportunityAccessCheckSubject,
} from '@/lib/access/pipeline-policy';
import { can, requireCapability } from '@/lib/access/pipeline-capabilities';
import {
  evaluateCardTimingState,
  sortDeals,
  type KanbanCardDTO,
} from '@/lib/pipeline-card-dto';
import type { PipelineActor } from '@/lib/pipeline-security';

function makeCard(overrides: Partial<KanbanCardDTO> = {}): KanbanCardDTO {
  const baseDate = new Date('2026-11-23T09:00:00+07:00');
  return {
    id: 'deal-test',
    topic: 'Test Deal',
    type: 'SALES_DEAL',
    status: 'OPEN',
    value: 100000,
    currency: 'THB',
    dueDate: null,
    goodsReadyDate: null,
    goodsLoadingDate: null,
    pipelineStageId: 'stage-1',
    ownerId: 'sales-1',
    closedAt: null,
    oemProgress: null,
    lossReason: null,
    reserveId: null,
    invoiceId: null,
    isPinned: false,
    hotNote: null,
    createdAt: baseDate,
    updatedAt: baseDate,
    company: { id: 'comp-1', name: 'Test Co', displayName: 'Test Co' },
    owner: { id: 'sales-1', name: 'Sales', email: 'sales@example.com', image: null, departments: [] },
    teamMembers: [],
    activityLogs: [],
    ...overrides,
  };
}

test('ai-agent scoring: computeStepFeedbackScore follows implicit zero-friction rubric (+2 / +1 / -2)', () => {
  assert.equal(computeStepFeedbackScore(true, false), 2, 'Exact approve scores +2');
  assert.equal(computeStepFeedbackScore(true, true), 1, 'Edited approve scores +1');
  assert.equal(computeStepFeedbackScore(false, false), -2, 'Skipped/cancelled step scores -2');
  assert.equal(computeStepFeedbackScore(false, true), -2, 'Rejected even if touched scores -2');
});

test('ai-agent safety guard: external customer replies can NEVER auto-execute', () => {
  assert.equal(isExternalCustomerStep('SEND_EXTERNAL_REPLY'), true);
  assert.equal(isExternalCustomerStep('LOG_ACTIVITY'), false);
  assert.equal(isExternalCustomerStep('SET_DUE_DATE'), false);
  assert.equal(isExternalCustomerStep('CREATE_TODO'), false);

  // Even with 100% approval across 100 decisions, REPLY_STYLE is hard-locked false
  assert.equal(
    isRuleEligibleForAutoExecute('REPLY_STYLE', 100, 0, 0),
    false,
    'External customer reply rule must never be eligible for Auto-Execute'
  );

  // Internal CRM rule with < 20 decisions is not eligible
  assert.equal(
    isRuleEligibleForAutoExecute('ACTIVITY_SUMMARY', AUTO_EXECUTE_MIN_DECISIONS - 1, 0, 0),
    false
  );

  // Internal CRM rule with >= 20 decisions and >= 90% approval IS eligible
  assert.equal(computeRuleApprovalRate(17, 1, 2), 90);
  assert.equal(isRuleEligibleForAutoExecute('ACTIVITY_SUMMARY', 17, 1, 2), true);

  // Internal CRM rule below 90% approval is NOT eligible
  assert.equal(computeRuleApprovalRate(16, 1, 3), 85);
  assert.equal(isRuleEligibleForAutoExecute('ACTIVITY_SUMMARY', 16, 1, 3), false);
});

test('ai-agent memory normalization produces deterministic lowercase keys', () => {
  assert.equal(
    normalizeLearningPattern('  ส่งใบเสนอราคา SPF50+ (MOQ 1,000)! '),
    'ส่งใบเสนอราคา spf50 moq 1 000'
  );
});

test('ai-agent scoring integration: approved AI LOG_ACTIVITY resets Red Card timer cleanly', () => {
  const aiVerifiedContent = buildAiVerifiedActivityContent({
    summaryText: 'ลูกค้ายืนยันสั่งผลิต OEM กันแดด SPF50 จำนวน 3,000 ชิ้น รอใบเสนอราคาพรุ่งนี้',
    grade: 'PROGRESS_27H',
    sourceTag: 'WHATSAPP',
  });
  assert.ok(aiVerifiedContent.startsWith('[TIER:27H:PROGRESS] [AI:WHATSAPP] '));

  const mondayMorning = new Date('2026-11-23T09:00:00+07:00');
  const wednesdayMorning = new Date('2026-11-25T10:00:00+07:00');
  const oldCreated = new Date('2026-11-01T09:00:00+07:00');

  const cardBeforeAiApprove = makeCard({
    id: 'deal-ai-timer',
    topic: 'Sunscreen OEM',
    createdAt: oldCreated,
    updatedAt: oldCreated,
    dueDate: null,
    activityLogs: [],
  });
  assert.equal(
    evaluateCardTimingState(cardBeforeAiApprove, new Set(), undefined, wednesdayMorning).isRed,
    true,
    'Stale card without recent log is Red'
  );

  const cardAfterAiApprove = makeCard({
    ...cardBeforeAiApprove,
    activityLogs: [
      {
        id: 'log-ai-1',
        type: 'COMMENT',
        content: aiVerifiedContent,
        createdAt: mondayMorning,
        user: { name: 'Sales Rep', image: null },
      },
    ],
  });
  const timingAfter = evaluateCardTimingState(
    cardAfterAiApprove,
    new Set(),
    undefined,
    wednesdayMorning
  );
  assert.equal(timingAfter.isRed, false, 'Approved AI Progress log resets Red Card immediately');
});

test('ai-agent access policy: Export salesperson can view & claim unclaimed AI Agent card, other dept cannot', () => {
  const exportSale: PipelineActor = {
    id: 'sale-export-1',
    role: 'GENERAL',
    departments: ['Export'],
    departmentIds: ['dept-export'],
  };
  const domesticSale: PipelineActor = {
    id: 'sale-domestic-1',
    role: 'GENERAL',
    departments: ['Domestic'],
    departmentIds: ['dept-domestic'],
  };
  const exportMgr: PipelineActor = {
    id: 'mgr-export-1',
    role: 'MANAGEMENT',
    departments: ['Export'],
    departmentIds: ['dept-export'],
  };

  const unclaimedAiExportDeal: OpportunityAccessCheckSubject & { status: string } = {
    id: 'deal-ai-inbox-1',
    ownerId: 'ai-system-user-id',
    aiInboxDepartmentId: 'dept-export',
    owner: {
      id: 'ai-system-user-id',
      isAiSystemUser: true,
      departments: [],
    },
    teamMembers: [],
    status: 'OPEN',
  };

  // Access checks
  assert.equal(
    evaluateOpportunityAccess(exportSale, unclaimedAiExportDeal),
    true,
    'Export salesperson sees unclaimed AI Agent lead routed to Export'
  );
  assert.equal(
    evaluateOpportunityAccess(domesticSale, unclaimedAiExportDeal),
    false,
    'Domestic salesperson must NOT see Export AI Agent lead'
  );
  assert.equal(
    evaluateOpportunityAccess(exportMgr, unclaimedAiExportDeal),
    true,
    'Export manager sees unclaimed Export AI Agent lead'
  );

  // Capability checks: decide_ai_plan & toggle_ai
  assert.equal(
    can(exportSale, 'deal:decide_ai_plan', unclaimedAiExportDeal),
    true,
    'Export salesperson can Approve/Claim pending AI plan on Export inbox card'
  );
  assert.equal(
    can(domesticSale, 'deal:decide_ai_plan', unclaimedAiExportDeal),
    false,
    'Domestic salesperson cannot decide AI plan on Export inbox card'
  );
  assert.throws(
    () => requireCapability(domesticSale, 'deal:toggle_ai', unclaimedAiExportDeal),
    /Forbidden/
  );

  // Team member on normal claimed deal can decide AI plan, but CANNOT toggle AI on/off
  const claimedDeal = {
    id: 'deal-claimed-1',
    ownerId: 'sale-export-1',
    owner: {
      id: 'sale-export-1',
      isAiSystemUser: false,
      departments: [{ id: 'dept-export', name: 'Export' }],
    },
    teamMembers: [{ id: 'sale-helper-1', departments: [{ id: 'dept-export', name: 'Export' }] }],
    status: 'OPEN',
  };
  const helperMember: PipelineActor = {
    id: 'sale-helper-1',
    role: 'GENERAL',
    departments: ['Export'],
    departmentIds: ['dept-export'],
  };
  assert.equal(can(exportSale, 'deal:toggle_ai', claimedDeal), true, 'Owner can toggle AI');
  assert.equal(can(exportMgr, 'deal:toggle_ai', claimedDeal), true, 'Department manager can toggle AI');
  assert.equal(can(helperMember, 'deal:toggle_ai', claimedDeal), false, 'Team member cannot toggle AI');
  assert.equal(can(helperMember, 'deal:decide_ai_plan', claimedDeal), true, 'Team member can approve AI plan');

  // Prisma WHERE builder includes AI inbox department condition
  const whereClause = buildOpportunityAccessWhere(exportSale);
  assert.equal(whereClause.OR?.length, 3);
});

test('ai-agent board sort: hasPendingAiPlan floats above Red Card and Normal Card', () => {
  const now = new Date('2026-11-25T10:00:00+07:00');
  const stale = new Date('2026-11-01T09:00:00+07:00');

  const normalCard = makeCard({
    id: 'normal',
    topic: 'Normal',
    ownerId: 'u1',
    createdAt: now,
    updatedAt: now,
    hasPendingAiPlan: false,
    activityLogs: [
      {
        id: 'l1',
        type: 'COMMENT',
        content: '[TIER:27H:PROGRESS] Fresh update',
        createdAt: now,
        user: { name: 'Sales', image: null },
      },
    ],
  });
  const redCard = makeCard({
    id: 'red',
    topic: 'Red',
    ownerId: 'u1',
    createdAt: stale,
    updatedAt: stale,
    hasPendingAiPlan: false,
    activityLogs: [],
  });
  const aiPendingCard = makeCard({
    id: 'ai-pending',
    topic: 'AI Pending',
    ownerId: 'u1',
    createdAt: now,
    updatedAt: now,
    hasPendingAiPlan: true,
    activityLogs: [
      {
        id: 'l2',
        type: 'COMMENT',
        content: '[TIER:27H:PROGRESS] Fresh update',
        createdAt: now,
        user: { name: 'Sales', image: null },
      },
    ],
  });

  const sorted = sortDeals([normalCard, redCard, aiPendingCard]);
  assert.deepEqual(
    sorted.map((d) => d.id),
    ['ai-pending', 'red', 'normal'],
    'AI pending cards sort ahead of Red and Normal cards'
  );
});

test('ai-agent SWR key factory enforces strict on-demand boundary', () => {
  assert.equal(dealAiActionPlanKey('deal-1', 'activity', false, true), null, 'Closed drawer returns null');
  assert.equal(dealAiActionPlanKey('deal-1', 'notes', true, true), null, 'Inactive tab returns null');
  assert.equal(dealAiActionPlanKey('deal-1', 'activity', true, false), null, 'No pending plan returns null');
  assert.deepEqual(dealAiActionPlanKey('deal-1', 'activity', true, true), ['deal-ai-action-plan', 'deal-1']);
  assert.equal(isAiActionPlanKey(['deal-ai-action-plan', 'deal-1']), true);
  assert.equal(isAiActionPlanKey(['pipeline-deals', 'u1']), false);

  assert.equal(dealChannelsKey('deal-1', 'activity', true), null, 'Channels only load on Bot summary tab');
  assert.equal(dealChannelsKey('deal-1', 'summary', false), null, 'Closed drawer returns null');
  assert.deepEqual(dealChannelsKey('deal-1', 'summary', true), ['deal-ai-channels', 'deal-1']);
  assert.equal(isDealChannelsKey(['deal-ai-channels', 'deal-1']), true);
});

test('ai-agent context cleaner strips internal tags & extracts phone hints accurately', () => {
  const cleaned = cleanActivityTextForAi(
    '[TIER:27H:OUTREACH] [AI:LINE] โทรคุยที่เบอร์ 02-507-7858 แล้วครับ [ATTACHMENT:https://res.cloudinary.com/demo/spec.pdf|spec.pdf|application/pdf]'
  );
  assert.equal(cleaned, 'โทรคุยที่เบอร์ 02-507-7858 แล้วครับ [แนบไฟล์: spec.pdf]');

  const phones = extractPhoneHintsFromTexts([
    'โทรคุยกับเจ้าหน้าที่ให้ประสานที่เบอร์ 02-507-7858 ลงทะเบียนเมื่อ 22/09/2569',
    'WhatsApp export +66800517505',
  ]);
  assert.ok(phones.includes('02-507-7858'), 'Extracts Thai landline phone');
  assert.ok(phones.includes('+66800517505'), 'Extracts E.164 WhatsApp number');
  assert.equal(phones.length, 2, 'Does not misclassify dates as phones');
});

test('ai-agent time awareness: detects exact silence duration for stale coordination card (TOP THAI by DITP)', () => {
  const lastOctCall = new Date('2026-10-06T09:50:00+07:00');
  const novEvalDate = new Date('2026-11-28T15:00:00+07:00');
  const metrics = computeSilenceMetrics({
    now: novEvalDate,
    status: 'OPEN',
    dueDate: null,
    createdAt: new Date('2026-09-22T14:00:00+07:00'),
    latestActivityAt: lastOctCall,
    latestExternalMessageAt: null,
  });

  assert.equal(metrics.todayBangkokIso, '2026-11-28');
  assert.equal(metrics.timingStatus, 'RED_OVERDUE');
  assert.ok(metrics.silenceBusinessDays >= 40, `Expected >= 40 business days silence, got ${metrics.silenceBusinessDays}`);
  assert.ok(metrics.silenceCalendarDays >= 50);
});

test('ai-agent LINE 1:1 copilot deal matcher ranks target card by topic, company, and phone number', () => {
  const ditpCard = {
    id: 'deal-ditp',
    topic: 'TOP THAI by DITP',
    companyName: 'DITP (กรมส่งเสริมการค้าระหว่างประเทศ กระทรวงพาณิชย์)',
    companyDisplayName: 'DITP',
    latestActivityText: 'โทรคุยกับเจ้าหน้าที่ให้ประสานที่เบอร์ 02-507-7858',
  };
  const oemCard = {
    id: 'deal-oem',
    topic: 'Sunscreen SPF50 OEM Export',
    companyName: 'Nordic Beauty AB',
    companyDisplayName: 'Nordic Beauty',
    latestActivityText: 'Waiting for MOQ 5,000 pcs quote',
  };

  const voiceTranscript = 'โทรตาม DITP TOPTHAI เบอร์ 02-507-7858 แล้ว เจ้าหน้าที่บอกจะติดต่อกลับวันศุกร์นี้';
  const scoreDitp = scoreDealMatchForMessage(voiceTranscript, ditpCard);
  const scoreOem = scoreDealMatchForMessage(voiceTranscript, oemCard);

  assert.ok(scoreDitp >= 90, `Expected high score for DITP card, got ${scoreDitp}`);
  assert.equal(scoreOem, 0, 'Unrelated card should score 0');
});

test('ai-agent SB Interlab board rule: non-revenue / General Tasks cards never move to sales stages', () => {
  assert.equal(isNonRevenueGeneralTask('INTERNAL_TASK', 'General Tasks'), true);
  assert.equal(isNonRevenueGeneralTask('INTERNAL_TASK', 'To Do'), true);
  assert.equal(isNonRevenueGeneralTask('SALES_DEAL', 'General Tasks'), true);
  assert.equal(isNonRevenueGeneralTask('SALES_DEAL', 'Follow Up'), false);
  assert.equal(isNonRevenueGeneralTask('SALES_DEAL', 'Quotation Sent'), false);
});

test('ai-agent mobile 1-click LINE Flex & postback parser validates actions cleanly', () => {
  assert.deepEqual(
    parseAiPlanLinePostback('ai_plan_action=approve&planId=plan_12345'),
    { action: 'approve', planId: 'plan_12345' }
  );
  assert.deepEqual(
    parseAiPlanLinePostback('ai_plan_action=cancel&planId=plan_12345'),
    { action: 'cancel', planId: 'plan_12345' }
  );
  assert.equal(parseAiPlanLinePostback('ai_plan_action=delete&planId=plan_12345'), null);
  assert.equal(parseAiPlanLinePostback('unrelated=1'), null);

  const flex = buildAiActionPlanFlexMessage({
    planId: 'plan_abc',
    opportunityId: 'deal_xyz',
    dealTopic: 'SPF50 OEM Export',
    companyName: 'Nordic Beauty',
    channelLabel: 'WhatsApp',
    headline: 'ลูกค้าถาม MOQ กันแดด SPF50',
    customerPreview: 'Hi, what is your MOQ for SPF50 sunscreen?',
    stepPreviews: [
      { label: 'WhatsApp', text: 'ตอบลูกค้าว่า "Hi! Our standard MOQ is 1,000 pcs..."' },
      { label: 'Activity', text: 'ลูกค้าสอบถาม MOQ กันแดด SPF50' },
    ],
    appBaseUrl: 'https://my-crm.example.com',
  });
  assert.ok(flex.altText.includes('SPF50 OEM Export'));
  assert.equal(flex.contents.type, 'bubble');
});

test('whatsapp coexistence: verifies HMAC-SHA256 signature and parses both inbound messages and smb_message_echoes', () => {
  const secret = 'test_meta_app_secret_123';
  const body = JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [
      {
        id: 'waba-1',
        changes: [
          {
            field: 'messages',
            value: {
              contacts: [{ wa_id: '447700900123', profile: { name: 'Sarah UK' } }],
              messages: [
                {
                  id: 'wamid.in.1',
                  from: '447700900123',
                  timestamp: '1764300000',
                  type: 'text',
                  text: { body: 'Hi, what is the MOQ for Vitamin C serum?' },
                },
              ],
            },
          },
          {
            field: 'smb_message_echoes',
            value: {
              message_echoes: [
                {
                  id: 'wamid.echo.2',
                  from: '66800517505',
                  to: '447700900123',
                  timestamp: '1764300060',
                  type: 'text',
                  text: { body: 'Hi Sarah, our standard MOQ starts at 1,000 pcs.' },
                },
              ],
            },
          },
        ],
      },
    ],
  });

  const validSig = 'sha256=' + crypto.createHmac('sha256', secret).update(body, 'utf8').digest('hex');
  assert.equal(verifyWhatsAppWebhookSignature(body, validSig, secret), true);
  assert.equal(verifyWhatsAppWebhookSignature(body, 'sha256=' + '0'.repeat(64), secret), false);
  assert.equal(verifyWhatsAppWebhookSignature(body, 'invalid', secret), false);
  assert.equal(normalizeWhatsAppPhoneE164('66800517505'), '+66800517505');

  const events = extractWhatsAppCoexistenceEvents(JSON.parse(body));
  assert.equal(events.length, 2);

  assert.equal(events[0].direction, 'INBOUND');
  assert.equal(events[0].senderType, 'CUSTOMER');
  assert.equal(events[0].customerPhoneE164, '+447700900123');
  assert.equal(events[0].customerDisplayName, 'Sarah UK');

  assert.equal(events[1].direction, 'OUTBOUND_ECHO');
  assert.equal(events[1].senderType, 'STAFF');
  assert.equal(events[1].customerPhoneE164, '+447700900123');
});

test('4-layer AI learning: Playbook selector excludes PROPOSED/SUPERSEDED/baseline and prioritizes COMPANY > GLOBAL', () => {
  const now = new Date('2026-11-29T09:00:00+07:00');
  const { positiveRules, negativeRules } = selectActivePlaybookRulesForPrompt([
    {
      id: 'r-baseline',
      scopeKey: 'GLOBAL',
      category: 'ACTIVITY_SUMMARY',
      status: 'ACTIVE',
      normalizedPattern: 'baseline log activity',
      instructionText: 'Internal baseline telemetry counter',
      approveCount: 40,
      editCount: 0,
      rejectCount: 0,
      isPinned: false,
      lastUsedAt: now,
    },
    {
      id: 'r-proposed',
      scopeKey: 'GLOBAL',
      category: 'REPLY_STYLE',
      status: 'PROPOSED',
      normalizedPattern: 'unapproved rule',
      instructionText: 'Pending approval rule must not enter prompt',
      approveCount: 0,
      editCount: 0,
      rejectCount: 0,
      isPinned: true,
      lastUsedAt: now,
    },
    {
      id: 'r-superseded',
      scopeKey: 'GLOBAL',
      category: 'REPLY_STYLE',
      status: 'SUPERSEDED',
      normalizedPattern: 'old reply style',
      instructionText: 'Old conflicting long reply style',
      approveCount: 15,
      editCount: 0,
      rejectCount: 0,
      isPinned: false,
      lastUsedAt: now,
    },
    {
      id: 'r-global',
      scopeKey: 'GLOBAL',
      category: 'REPLY_STYLE',
      status: 'ACTIVE',
      normalizedPattern: 'reply concise',
      instructionText: 'ตอบแชทลูกค้าสั้นกระชับไม่เกิน 3 บรรทัด',
      approveCount: 5,
      editCount: 0,
      rejectCount: 0,
      isPinned: false,
      lastUsedAt: now,
    },
    {
      id: 'r-company',
      scopeKey: 'COMPANY:comp-1',
      category: 'REPLY_STYLE',
      status: 'ACTIVE',
      normalizedPattern: 'english fob',
      instructionText: 'ลูกค้าเจ้านี้ใช้ภาษาอังกฤษและเสนอราคา USD FOB Bangkok เสมอ',
      approveCount: 3,
      editCount: 0,
      rejectCount: 0,
      isPinned: false,
      lastUsedAt: now,
    },
    {
      id: 'r-avoid',
      scopeKey: 'GLOBAL',
      category: 'STAGE_RULE',
      status: 'ACTIVE',
      normalizedPattern: 'avoid move stage general',
      instructionText: 'ห้ามย้ายการ์ด General Tasks ไป Follow Up',
      approveCount: 0,
      editCount: 0,
      rejectCount: 4,
      isPinned: false,
      lastUsedAt: now,
    },
  ]);

  assert.deepEqual(
    positiveRules.map((r) => r.id),
    ['r-company', 'r-global'],
    'Only clean ACTIVE positive rules enter prompt, with COMPANY prioritized over GLOBAL'
  );
  assert.deepEqual(
    negativeRules.map((r) => r.id),
    ['r-avoid'],
    'Negative avoid rules are separated cleanly'
  );
});

test('4-layer AI learning: Dynamic Few-Shot prioritizes same-company EDITED_APPROVED examples and respects channel context', () => {
  const now = new Date('2026-11-29T09:00:00+07:00');
  const candidates = [
    {
      id: 'step-generic',
      actionType: 'SEND_EXTERNAL_REPLY' as const,
      status: 'APPROVED' as const,
      proposedPayload: { replyText: 'Dear customer, thank you for your inquiry.' },
      finalPayload: { replyText: 'Dear customer, thank you for your inquiry.' },
      companyId: 'comp-other',
      companyName: 'Other Co',
      dealType: 'SALES_DEAL',
      updatedAt: new Date('2026-11-25T09:00:00+07:00'),
    },
    {
      id: 'step-same-company-edited',
      actionType: 'SEND_EXTERNAL_REPLY' as const,
      status: 'EDITED_APPROVED' as const,
      proposedPayload: { replyText: 'Hello! Our MOQ is 1,000 pieces and lead time is 45 days.' },
      finalPayload: { replyText: 'Hi Sarah, MOQ is 1,000 pcs (FOB Bangkok). Sending quote shortly!' },
      companyId: 'comp-nordic',
      companyName: 'Nordic Beauty',
      dealType: 'SALES_DEAL',
      updatedAt: new Date('2026-11-28T09:00:00+07:00'),
    },
    {
      id: 'step-todo',
      actionType: 'CREATE_TODO' as const,
      status: 'EDITED_APPROVED' as const,
      proposedPayload: { content: 'Call customer' },
      finalPayload: { content: 'โทรติดตามสถานะ อย. เบอร์ 02-507-7858' },
      companyId: 'comp-ditp',
      companyName: 'DITP',
      dealType: 'INTERNAL_TASK',
      updatedAt: new Date('2026-11-28T10:00:00+07:00'),
    },
  ];

  const chatSelected = rankAndSelectFewShotExamples(candidates, {
    companyId: 'comp-nordic',
    dealType: 'SALES_DEAL',
    hasInteractiveChat: true,
    hasNewEventInput: true,
    now,
  });
  assert.equal(chatSelected[0]?.stepId, 'step-same-company-edited');
  const formatted = formatDynamicFewShotPromptBlock(chatSelected);
  assert.ok(formatted.includes('ทีมปรับแก้จาก'));
  assert.ok(formatted.includes('Nordic Beauty'));

  // On non-chat card, SEND_EXTERNAL_REPLY examples must be excluded
  const offlineSelected = rankAndSelectFewShotExamples(candidates, {
    companyId: 'comp-ditp',
    dealType: 'INTERNAL_TASK',
    hasInteractiveChat: false,
    hasNewEventInput: false,
    now,
  });
  assert.deepEqual(
    offlineSelected.map((s) => s.stepId),
    ['step-todo'],
    'Offline non-chat deal only receives relevant non-chat examples'
  );
});

test('4-layer AI learning: Conflict Arbitrator validator blocks hallucinated rule IDs and validates SUPERSEDE', () => {
  const validRuleIds = new Set(['rule-old-1']);
  const allowedScopes = new Set(['GLOBAL', 'COMPANY:comp-1']);

  // Rejects SUPERSEDE with non-existent targetRuleId
  assert.equal(
    validateConsolidationDecision(
      {
        action: 'SUPERSEDE',
        targetRuleId: 'hallucinated-id',
        scopeKey: 'GLOBAL',
        category: 'REPLY_STYLE',
        instructionText: 'ตอบสั้นกระชับไม่เกิน 2 ประโยค',
        reason: 'ขัดแย้งกับกฎเดิม',
      },
      validRuleIds,
      allowedScopes
    ),
    null
  );

  // Accepts valid SUPERSEDE and clamps unknown scopeKey safely to GLOBAL
  const validSupersede = validateConsolidationDecision(
    {
      action: 'SUPERSEDE',
      targetRuleId: 'rule-old-1',
      scopeKey: 'COMPANY:unknown-hallucinated',
      category: 'REPLY_STYLE',
      instructionText: 'ตอบแชทลูกค้าสั้นกระชับไม่เกิน 2 ประโยค',
      reason: 'ทีมย่อข้อความซ้ำ 3 ครั้ง ขัดกับกฎเดิมที่ให้ตอบยาว',
    },
    validRuleIds,
    allowedScopes
  );
  assert.ok(validSupersede);
  assert.equal(validSupersede.action, 'SUPERSEDE');
  assert.equal(validSupersede.targetRuleId, 'rule-old-1');
  assert.equal(validSupersede.scopeKey, 'GLOBAL');
});

test('sales auto-watchdog: prioritizes unanswered customer chats (>=2h) and enforces 72h stale cooldown', () => {
  const now = new Date('2026-11-29T14:00:00+07:00');
  const threeHoursAgo = new Date('2026-11-29T11:00:00+07:00');
  const oneHourAgo = new Date('2026-11-29T13:00:00+07:00');
  const twentyHoursAgo = new Date('2026-11-28T18:00:00+07:00');
  const fourDaysAgo = new Date('2026-11-25T10:00:00+07:00');
  const twentyDaysAgo = new Date('2026-11-09T10:00:00+07:00');

  // 1. Unanswered customer chat >= 2h triggers immediately even if an older plan ran yesterday
  const unanswered = evaluateWatchdogEligibility({
    dealId: 'deal-chat',
    aiEnabled: true,
    status: 'OPEN',
    hasPendingAiPlan: false,
    dueDate: null,
    createdAt: twentyDaysAgo,
    latestActivityAt: twentyHoursAgo,
    latestPlanAt: twentyHoursAgo,
    latestCustomerMessageAt: threeHoursAgo,
    latestStaffMessageAt: twentyHoursAgo,
    hasInteractiveChat: true,
    now,
  });
  assert.equal(unanswered.eligible, true);
  assert.equal(unanswered.reason, 'WATCHDOG_UNANSWERED');

  // 2. Customer chat already answered by staff does NOT trigger WATCHDOG_UNANSWERED
  const answered = evaluateWatchdogEligibility({
    dealId: 'deal-answered',
    aiEnabled: true,
    status: 'OPEN',
    hasPendingAiPlan: false,
    dueDate: null,
    createdAt: twentyDaysAgo,
    latestActivityAt: oneHourAgo,
    latestPlanAt: twentyHoursAgo,
    latestCustomerMessageAt: threeHoursAgo,
    latestStaffMessageAt: oneHourAgo,
    hasInteractiveChat: true,
    now,
  });
  assert.equal(answered.eligible, false);

  // 3. Stale RED card within 72h cooldown does NOT spam Sales
  const staleWithinCooldown = evaluateWatchdogEligibility({
    dealId: 'deal-stale-cool',
    aiEnabled: true,
    status: 'OPEN',
    hasPendingAiPlan: false,
    dueDate: null,
    createdAt: twentyDaysAgo,
    latestActivityAt: twentyDaysAgo,
    latestPlanAt: twentyHoursAgo,
    latestCustomerMessageAt: null,
    latestStaffMessageAt: null,
    hasInteractiveChat: false,
    now,
  });
  assert.equal(staleWithinCooldown.eligible, false);

  // 4. Stale RED card past 72h cooldown IS eligible for WATCHDOG_STALE
  const stalePastCooldown = evaluateWatchdogEligibility({
    dealId: 'deal-stale-due',
    aiEnabled: true,
    status: 'OPEN',
    hasPendingAiPlan: false,
    dueDate: null,
    createdAt: twentyDaysAgo,
    latestActivityAt: twentyDaysAgo,
    latestPlanAt: fourDaysAgo,
    latestCustomerMessageAt: null,
    latestStaffMessageAt: null,
    hasInteractiveChat: false,
    now,
  });
  assert.equal(stalePastCooldown.eligible, true);
  assert.equal(stalePastCooldown.reason, 'WATCHDOG_STALE');
  assert.ok(unanswered.priority > stalePastCooldown.priority);
});

test('AI Quick Quote fixes: protects high-trust GLOBAL alias with CUSTOMER override and ranks relevant hints first', () => {
  // 1. High-trust GLOBAL alias (usageCount >= 3) redirected to CUSTOMER override when companyId is known
  const protectedWrite = resolveQuotationAliasWriteStrategy({
    requestedScope: 'GLOBAL',
    companyId: 'comp-vip',
    nextProductId: 'prod-B',
    nextVariantId: null,
    existingGlobalAlias: { productId: 'prod-A', variantId: null, usageCount: 15 },
  });
  assert.equal(protectedWrite.targetScopeKey, 'comp-vip');
  assert.equal(protectedWrite.redirectedToCustomerOverride, true);
  assert.equal(protectedWrite.resetUsageCountOnOverwrite, true);

  // 2. Low-trust GLOBAL alias (usageCount < 3) can be corrected in GLOBAL with score reset
  const lowTrustWrite = resolveQuotationAliasWriteStrategy({
    requestedScope: 'GLOBAL',
    companyId: 'comp-vip',
    nextProductId: 'prod-B',
    nextVariantId: null,
    existingGlobalAlias: { productId: 'prod-A', variantId: null, usageCount: 1 },
  });
  assert.equal(lowTrustWrite.targetScopeKey, 'GLOBAL');
  assert.equal(lowTrustWrite.redirectedToCustomerOverride, false);

  // 3. Relevant-first hint selection pulls rare matching alias ahead of top-used unrelated aliases
  const makeAlias = (
    id: string,
    phrase: string,
    usageCount: number,
    scopeKey = 'GLOBAL'
  ): AiAliasMemoryEntry => ({
    id,
    scopeKey,
    companyId: scopeKey === 'GLOBAL' ? null : scopeKey,
    normalizedPhrase: phrase,
    rawExamples: [phrase],
    productId: 'prod-1',
    variantId: null,
    defaultUnitType: 'CARTON',
    usageCount,
    rejectCount: 0,
    lastUsedAt: '2026-11-28T00:00:00.000Z',
  });

  const manyUnrelated = Array.from({ length: 70 }, (_, idx) =>
    makeAlias(`u-${idx}`, `สินค้าทั่วไป ${idx}`, 100 - idx)
  );
  const rareMatching = makeAlias('rare-match', 'น้ำมันนวด 450', 1);
  const selected = selectRelevantQuotationAliases({
    aliases: [...manyUnrelated, rareMatching],
    rawText: 'ขอราคา น้ำมันนวด 450 ทุกสูตร อย่างละ 2 ลัง',
    companyId: 'comp-vip',
    validProductIds: new Set(['prod-1']),
    limit: 60,
  });

  assert.equal(selected.length, 60);
  assert.equal(
    selected[0].id,
    'rare-match',
    'Relevant alias from pasted order text must rank #1 even when >60 aliases exist'
  );
});
