import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  AUTO_EXECUTE_MIN_DECISIONS,
  buildAiVerifiedActivityContent,
  computeRuleApprovalRate,
  computeStepFeedbackScore,
  dealAiActionPlanKey,
  dealAiOverviewKey,
  dealChannelsKey,
  isAiActionPlanKey,
  isDealAiOverviewKey,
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
import {
  formatActivityIndexLine,
  formatDealContextSections,
  formatExternalMessageIndexLine,
  formatQuotationIndexLine,
  summarizeAccountPurchaseHistory,
  type DealIntelligenceContext,
} from './context-formatter';
import { scoreDealMatchForMessage } from './line-ingestion';
import { extractWhatsAppCoexistenceEvents } from './whatsapp-ingestion';
import { resolveWhatsAppBoundRouting } from './whatsapp-routing';
import {
  buildRewriteActivityPrompt,
  buildSmartOverviewChips,
} from './overview-chips';
import {
  formatDynamicFewShotPromptBlock,
  isDuplicateAdviceTodo,
  rankAndSelectFewShotExamples,
  selectActivePlaybookRulesForPrompt,
  validateConsolidationDecision,
} from './learning-policy';
import {
  evaluateWatchdogEligibility,
  isWithinStaffWorkingHours,
} from './watchdog-policy';
import {
  expandThaiCosmeticSearchText,
  filterUnknownProductTerms,
  matchSharedProductBrain,
} from './product-brain-policy';
import {
  applyAdvisorSlashCommand,
  getAdvisorSlashMenuState,
  parseAdvisorSlashCommand,
} from './slash-commands';
import {
  buildScopedAdvisorDirective,
  formatAccountLivingProfileForPrompt,
  formatDealWorkingMemoryForPrompt,
  mergeAccountLivingProfile,
  mergeDealWorkingMemory,
  parseDealWorkingMemory,
  sanitizeAccountLivingProfile,
} from './memory-profile';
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
  verifyChakraWebhookSignature,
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

test('sales auto-watchdog: prioritizes unanswered customer chats (>=2 working hours) and enforces 72h stale cooldown', () => {
  // Monday 2026-11-30 14:00 Bangkok (active working hours)
  const now = new Date('2026-11-30T14:00:00+07:00');
  const threeHoursAgo = new Date('2026-11-30T11:00:00+07:00');
  const oneHourAgo = new Date('2026-11-30T13:00:00+07:00');
  const twentyHoursAgo = new Date('2026-11-29T18:00:00+07:00');
  const fourDaysAgo = new Date('2026-11-26T10:00:00+07:00');
  const twentyDaysAgo = new Date('2026-11-10T10:00:00+07:00');

  // 1. Unanswered customer chat >= 2 working hours triggers immediately even if card already has unread flag
  const unanswered = evaluateWatchdogEligibility({
    dealId: 'deal-chat',
    aiEnabled: true,
    status: 'OPEN',
    hasPendingAiPlan: true,
    hasSynthesizedPendingPlan: false,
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

test('sales auto-watchdog: respects Bangkok working hours (08:00-17:00), Sundays, holidays, personal leaves & overnight 2h SLA', () => {
  const mondayNight = new Date('2026-11-30T22:00:00+07:00');
  const midnightCheck = new Date('2026-11-30T23:55:00+07:00');
  const tuesday9am = new Date('2026-12-01T09:00:00+07:00'); // Only 1 working hour elapsed
  const tuesday1005am = new Date('2026-12-01T10:05:00+07:00'); // 2h 5m working time elapsed
  const sundayAfternoon = new Date('2026-11-29T14:00:00+07:00');

  assert.equal(isWithinStaffWorkingHours(midnightCheck), false, 'Night is off-duty');
  assert.equal(isWithinStaffWorkingHours(sundayAfternoon), false, 'Sunday is off-duty');
  assert.equal(isWithinStaffWorkingHours(tuesday1005am), true, 'Tuesday 10:05 is active working hours');
  assert.equal(
    isWithinStaffWorkingHours(tuesday1005am, new Set(['2026-12-01'])),
    false,
    'Company holiday pauses Watchdog'
  );
  assert.equal(
    isWithinStaffWorkingHours(tuesday1005am, new Set(), new Set(['2026-12-01'])),
    false,
    'Owner personal leave pauses Watchdog'
  );

  // Overnight customer message at 22:00 MUST NOT wake staff at midnight
  const atMidnight = evaluateWatchdogEligibility({
    dealId: 'deal-night',
    aiEnabled: true,
    status: 'OPEN',
    hasPendingAiPlan: true,
    hasSynthesizedPendingPlan: false,
    dueDate: null,
    createdAt: new Date('2026-11-20T09:00:00+07:00'),
    latestActivityAt: new Date('2026-11-30T15:00:00+07:00'),
    latestPlanAt: null,
    latestCustomerMessageAt: mondayNight,
    latestStaffMessageAt: new Date('2026-11-30T15:00:00+07:00'),
    hasInteractiveChat: true,
    now: midnightCheck,
  });
  assert.equal(atMidnight.eligible, false);
  assert.equal(atMidnight.skippedOutsideWorkHours, true);

  // At 09:00 next morning, only 1 working hour elapsed -> still wait until 10:00
  const at9am = evaluateWatchdogEligibility({
    dealId: 'deal-night',
    aiEnabled: true,
    status: 'OPEN',
    hasPendingAiPlan: true,
    hasSynthesizedPendingPlan: false,
    dueDate: null,
    createdAt: new Date('2026-11-20T09:00:00+07:00'),
    latestActivityAt: new Date('2026-11-30T15:00:00+07:00'),
    latestPlanAt: null,
    latestCustomerMessageAt: mondayNight,
    latestStaffMessageAt: new Date('2026-11-30T15:00:00+07:00'),
    hasInteractiveChat: true,
    now: tuesday9am,
  });
  assert.equal(at9am.eligible, false);

  // At 10:05 next morning (2h 5m working time), Watchdog alerts Sales cleanly
  const at1005am = evaluateWatchdogEligibility({
    dealId: 'deal-night',
    aiEnabled: true,
    status: 'OPEN',
    hasPendingAiPlan: true,
    hasSynthesizedPendingPlan: false,
    dueDate: null,
    createdAt: new Date('2026-11-20T09:00:00+07:00'),
    latestActivityAt: new Date('2026-11-30T15:00:00+07:00'),
    latestPlanAt: null,
    latestCustomerMessageAt: mondayNight,
    latestStaffMessageAt: new Date('2026-11-30T15:00:00+07:00'),
    hasInteractiveChat: true,
    now: tuesday1005am,
  });
  assert.equal(at1005am.eligible, true);
  assert.equal(at1005am.reason, 'WATCHDOG_UNANSWERED');

  // If owner is on personal leave on Tuesday 2026-12-01, do NOT buzz them
  const onLeave = evaluateWatchdogEligibility({
    dealId: 'deal-night',
    aiEnabled: true,
    status: 'OPEN',
    hasPendingAiPlan: true,
    hasSynthesizedPendingPlan: false,
    dueDate: null,
    createdAt: new Date('2026-11-20T09:00:00+07:00'),
    latestActivityAt: new Date('2026-11-30T15:00:00+07:00'),
    latestPlanAt: null,
    latestCustomerMessageAt: mondayNight,
    latestStaffMessageAt: new Date('2026-11-30T15:00:00+07:00'),
    hasInteractiveChat: true,
    ownerPersonalLeaves: new Set(['2026-12-01']),
    now: tuesday1005am,
  });
  assert.equal(onLeave.eligible, false);
  assert.equal(onLeave.skippedOutsideWorkHours, true);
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

test('ai-agent banner dedupe: detects duplicate CREATE_TODO overlapping humanAdvice without blocking distinct tasks', () => {
  assert.equal(
    isDuplicateAdviceTodo(
      { recommendedAction: 'ตรวจสอบไฟล์ Price List (Khalet).pdf และอีเมลโรงงานที่ YUI ส่งมา' },
      'ตรวจสอบไฟล์ Price List (Khalet).pdf และอีเมลโรงงานที่ YUI ส่งมา (planning@carebeau-enjoy.com)'
    ),
    true,
    'Exact/overlapping To-Do must be suppressed when humanAdvice already shows it'
  );

  assert.equal(
    isDuplicateAdviceTodo(
      { recommendedAction: 'โทรติดตามสถานะ อย. กับเจ้าหน้าที่ DITP' },
      'ส่งใบเสนอราคา SPF50 ฉบับปรับราคาให้ลูกค้าทางอีเมล'
    ),
    false,
    'Distinct actionable To-Do must remain allowed'
  );
});

test('AI Overview SWR boundary & Shared Product Brain matcher unify catalog + AI Quick Quote aliases', () => {
  // 1. Strict On-Demand SWR key boundary
  assert.equal(dealAiOverviewKey('deal-1', 'activity', false, true), null);
  assert.equal(dealAiOverviewKey('deal-1', 'notes', true, true), null);
  assert.equal(dealAiOverviewKey('deal-1', 'activity', true, false), null);
  assert.deepEqual(dealAiOverviewKey('deal-1', 'activity', true, true), ['deal-ai-overview', 'deal-1']);
  assert.equal(isDealAiOverviewKey(['deal-ai-overview', 'deal-1']), true);
  assert.equal(isDealAiOverviewKey(['pipeline-deals', 'u1']), false);

  // 2. Shared Product Brain matches learned AI Quick Quote aliases & live catalog cartonQuantity
  const brain = matchSharedProductBrain({
    searchText: 'Hello, we want to order น้ำมันนวด 450 and Aloe Vera oil 2 boxes. How many bottles per box?',
    companyId: 'comp-1',
    catalog: [
      {
        id: 'prod-oil',
        name: 'Carebeau Massage Oil 450ml',
        brand: 'Carebeau',
        category: 'Body Oil',
        description: 'น้ำมันนวดตัว 450ml',
        cartonQuantity: 12,
        variants: [
          { id: 'v-aloe', formula: 'Aloe Vera', fullName: 'Carebeau Massage Oil Aloe Vera', thaiName: 'ว่านหางจระเข้', price: 95 },
        ],
      },
      {
        id: 'prod-unrelated',
        name: 'Deya Whitening Scrub 500g',
        brand: 'Deya',
        category: 'Scrub',
        description: null,
        cartonQuantity: 24,
        variants: [{ id: 'v-scrub', formula: 'Milk', fullName: null, thaiName: null, price: 80 }],
      },
    ],
    aliases: [
      {
        id: 'alias-1',
        scopeKey: 'GLOBAL',
        companyId: null,
        normalizedPhrase: 'น้ำมันนวด 450',
        rawExamples: ['น้ำมันนวด 450'],
        productId: 'prod-oil',
        variantId: 'v-aloe',
        defaultUnitType: 'CARTON',
        usageCount: 12,
        rejectCount: 0,
        lastUsedAt: '2026-11-30T00:00:00.000Z',
      },
    ],
  });

  assert.equal(brain.matchedAliases.length, 1);
  assert.equal(brain.matchedProducts[0]?.id, 'prod-oil');
  assert.ok(brain.promptBlock.includes('12 ชิ้น/ลัง'), 'Injects real cartonQuantity from Product catalog');
  assert.ok(brain.promptBlock.includes('น้ำมันนวด 450'), 'Injects shared AI Quick Quote alias');

  // 3. Unknown product term filter removes dismissed non-catalog items & already-learned aliases
  const filteredUnknowns = filterUnknownProductTerms({
    rawTerms: [
      { rawPhrase: 'น้ำมันนวด 450', contextNote: 'Already learned' },
      { rawPhrase: 'Custom Brand Serum XYZ', contextNote: 'Marked not our product' },
      { rawPhrase: 'Aloe Vera oil', contextNote: '2 boxes' },
    ],
    dismissedNormalizedPhrases: new Set(['custom brand serum xyz']),
    knownAliasNormalizedPhrases: new Set(['น้ำมันนวด 450']),
  });
  assert.deepEqual(
    filteredUnknowns.map((u) => u.rawPhrase),
    ['Aloe Vera oil']
  );
});

test('advisor slash commands: parse, dropup filtering, and non-destructive pill insertion', () => {
  // 1. Parsing /reply with user explanation
  const replyParsed = parseAdvisorSlashCommand(
    '/reply ฉันจะตอบประมาณว่า โรงงานไม่มีน้ำมัน มีแต่ Aloe Vera Gel แนะนำแทน'
  );
  assert.equal(replyParsed.command?.name, 'reply');
  assert.equal(replyParsed.actionType, 'SEND_EXTERNAL_REPLY');
  assert.equal(
    replyParsed.instruction,
    'ฉันจะตอบประมาณว่า โรงงานไม่มีน้ำมัน มีแต่ Aloe Vera Gel แนะนำแทน'
  );

  // 2. Parsing bare /todo (no extra text) still resolves action type cleanly
  const bareTodo = parseAdvisorSlashCommand('/todo');
  assert.equal(bareTodo.actionType, 'CREATE_TODO');
  assert.equal(bareTodo.instruction, '');

  // 3. Unknown slash command or normal text stays plain question
  const unknownCmd = parseAdvisorSlashCommand('/unknown hello');
  assert.equal(unknownCmd.command, null);
  assert.equal(unknownCmd.actionType, null);

  const plainQuestion = parseAdvisorSlashCommand('Aloe Vera Gel มีกี่ขวดต่อลัง?');
  assert.equal(plainQuestion.command, null);
  assert.equal(plainQuestion.actionType, null);

  // 4. Slash dropup opens on "/" and filters on "/re", closes after Space
  const openAll = getAdvisorSlashMenuState('/');
  assert.equal(openAll.isOpen, true);
  assert.equal(openAll.matches.length, 4);

  const filtered = getAdvisorSlashMenuState('/re');
  assert.equal(filtered.isOpen, true);
  assert.deepEqual(
    filtered.matches.map((m) => m.name),
    ['reply']
  );

  const closedAfterSpace = getAdvisorSlashMenuState('/reply ฉันจะตอบว่า');
  assert.equal(closedAfterSpace.isOpen, false);

  // 5. Clicking a pill inserts `/cmd ` or swaps existing command while preserving guidance
  assert.equal(applyAdvisorSlashCommand('', 'reply'), '/reply ');
  assert.equal(applyAdvisorSlashCommand('/ac', 'activity'), '/activity ');
  assert.equal(
    applyAdvisorSlashCommand('/reply แจ้งลูกค้าว่ามี Aloe Vera Gel', 'activity'),
    '/activity แจ้งลูกค้าว่ามี Aloe Vera Gel'
  );
  assert.equal(
    applyAdvisorSlashCommand('แจ้งลูกค้าว่ามี Aloe Vera Gel', 'reply'),
    '/reply แจ้งลูกค้าว่ามี Aloe Vera Gel'
  );
});

test('product brain: Thai cosmetic synonyms match English catalog products and carton specs', () => {
  const expanded = expandThaiCosmeticSearchText('น้ำมันว่านหางจระเข้ไม่มีครับ มีแต่เจลว่านหางจระเข้');
  assert.ok(expanded.includes('aloe'), 'Expands ว่านหางจระเข้ -> aloe');
  assert.ok(expanded.includes('gel'), 'Expands เจล -> gel');

  const brain = matchSharedProductBrain({
    searchText: 'น้ำมันว่านหางจระเข้ไม่มีครับ มีแต่เจลว่านหางจระเข้ครับ',
    companyId: null,
    catalog: [
      {
        id: 'prod-aloe-gel-450',
        name: 'Carebeau Aloe Vera Soothing Massage Gel 450ml',
        brand: 'Carebeau',
        category: 'Massage Gel',
        description: null,
        cartonQuantity: 12,
        variants: [{ id: 'v1', formula: 'Aloe Vera', fullName: null, thaiName: null, price: 110 }],
      },
      {
        id: 'prod-shampoo',
        name: 'Carebeau Hair Shampoo 1000ml',
        brand: 'Carebeau',
        category: 'Hair Care',
        description: null,
        cartonQuantity: 6,
        variants: [{ id: 'v2', formula: 'Keratin', fullName: null, thaiName: null, price: 150 }],
      },
    ],
    aliases: [],
  });

  assert.equal(brain.matchedProducts[0]?.id, 'prod-aloe-gel-450');
  assert.ok(brain.promptBlock.includes('12 ชิ้น/ลัง'));
});

test('long-term memory: Account Living Profile enforces bounded ~300-token overwrite & never bloats', () => {
  const initial = mergeAccountLivingProfile(
    {},
    {
      preferredLanguage: 'english',
      marketRegion: 'Belgium (EU)',
      buyerType: 'Spa Distributor',
      keyContacts: [
        { name: 'Paul', role: 'Buyer', salutation: null },
        { name: 'Sivilai', role: 'Coordinator', salutation: null },
      ],
      preferredProducts: ['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8'],
      specialRequirements: ['R1', 'R2', 'R3', 'R4', 'R5', 'R6'],
      relationshipSummary: 'A'.repeat(400),
    },
    '2026-12-01T00:00:00.000Z'
  );

  assert.equal(initial.preferredLanguage, 'en');
  assert.equal(initial.preferredProducts.length, 6, 'Preferred products capped at 6');
  assert.equal(initial.commercialPreferences.specialRequirements.length, 5, 'Special requirements capped at 5');
  assert.equal(initial.relationshipSummary?.length, 220, 'Summary capped at 220 chars');

  // Overwrite merge updates changed scalar fields without duplicating existing products
  const updated = mergeAccountLivingProfile(
    initial,
    {
      deliveryPreference: 'Factory pickup or Pattaya dealer',
      preferredProducts: ['Aloe Vera Gel 450ml', 'P1'],
    },
    '2026-12-02T00:00:00.000Z'
  );
  assert.equal(updated.marketRegion, 'Belgium (EU)', 'Preserves unchanged durable fields');
  assert.equal(updated.commercialPreferences.deliveryPreference, 'Factory pickup or Pattaya dealer');
  assert.equal(updated.preferredProducts[0], 'Aloe Vera Gel 450ml', 'Prioritizes newest product');
  assert.equal(updated.preferredProducts.length, 6, 'Stays strictly bounded after merge');

  const promptBlock = formatAccountLivingProfileForPrompt(sanitizeAccountLivingProfile(updated));
  assert.ok(promptBlock && promptBlock.length < 1200, 'Rendered Account Core Block stays well under ~300-token budget');
});

test('deal working memory & scoped prompts: ticks off resolved questions and isolates command rules', () => {
  const legacyParsed = parseDealWorkingMemory(['จำนวนขวดต่อลัง', 'ร้านตัวแทนพัทยาหรือรับที่โรงงาน']);
  assert.equal(legacyParsed.openCustomerQuestions.length, 2);

  const afterSalesAnswer = mergeDealWorkingMemory(legacyParsed, {
    resolvedQuestions: ['ร้านตัวแทนพัทยา'],
    newDealFacts: [
      'ไม่มีน้ำมันว่านหางจระเข้ มีแต่ Carebeau Aloe Vera Gel 450ml (12 ชิ้น/ลัง)',
      'ให้ลูกค้ามารับสินค้าที่โรงงานได้เลย',
    ],
  });

  assert.deepEqual(
    afterSalesAnswer.openCustomerQuestions,
    ['จำนวนขวดต่อลัง'],
    'Resolved question is ticked off cleanly'
  );
  assert.equal(afterSalesAnswer.knownDealFacts.length, 2);

  const memBlock = formatDealWorkingMemoryForPrompt(afterSalesAnswer);
  assert.ok(memBlock?.includes('[ ] จำนวนขวดต่อลัง'));
  assert.ok(memBlock?.includes('[✓] ให้ลูกค้ามารับสินค้าที่โรงงานได้เลย'));

  // Scoped directives keep prompts short and isolated per command
  const replyPrompt = buildScopedAdvisorDirective({
    actionType: 'SEND_EXTERNAL_REPLY',
    slashName: 'reply',
    todayBangkokIso: '2026-12-01',
  });
  assert.ok(replyPrompt.includes('SEND_EXTERNAL_REPLY'));
  assert.ok(!replyPrompt.includes('SET_DUE_DATE'), 'Reply mode does not include unused Due Date rules');

  const duePrompt = buildScopedAdvisorDirective({
    actionType: 'SET_DUE_DATE',
    slashName: 'due',
    todayBangkokIso: '2026-12-01',
  });
  assert.ok(duePrompt.includes('2026-12-01'));
  assert.ok(!duePrompt.includes('SEND_EXTERNAL_REPLY'), 'Due mode does not include unused Reply rules');

  const generalPrompt = buildScopedAdvisorDirective({
    todayBangkokIso: '2026-12-01',
  });
  assert.ok(generalPrompt.includes('Open Customer Questions'));
  assert.ok(generalPrompt.includes('memoryUpdates'));
});

test('chakra pass-through: verifies X-Chakra-Signature-256 raw hex HMAC and rejects tampered body', () => {
  const secret = 'chakra_secret_test_key';
  const rawBody = JSON.stringify({ object: 'whatsapp_business_account', entry: [] });
  const validHex = crypto.createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex');

  assert.equal(verifyChakraWebhookSignature(rawBody, validHex, secret), true);
  assert.equal(verifyChakraWebhookSignature(rawBody, `sha256=${validHex}`, secret), true);
  assert.equal(verifyChakraWebhookSignature(`${rawBody} `, validHex, secret), false);
  assert.equal(verifyChakraWebhookSignature(rawBody, 'deadbeef', secret), false);
  assert.equal(verifyChakraWebhookSignature(rawBody, validHex, ''), false);
});

test('card actions channels key & account-level WhatsApp whitelist auto-routing', () => {
  // 1. On-demand SWR key loads ONLY when Card Actions drawer is open
  assert.equal(dealChannelsKey('deal-1', 'actions', false), null);
  assert.deepEqual(dealChannelsKey('deal-1', 'actions', true), ['deal-ai-channels', 'deal-1']);
  assert.equal(dealChannelsKey('deal-1', 'activity', true), null);

  // 2. Bound-only privacy mode: drops unknown or archived personal numbers completely
  assert.deepEqual(
    resolveWhatsAppBoundRouting({
      boundOnlyMode: true,
      thread: null,
      latestAccountOpenDealId: 'deal-open-2',
    }),
    { action: 'IGNORE', targetOpportunityId: null }
  );
  assert.deepEqual(
    resolveWhatsAppBoundRouting({
      boundOnlyMode: true,
      thread: {
        status: 'ARCHIVED',
        companyId: 'comp-1',
        pinnedOpportunityId: 'deal-open-1',
        pinnedOpportunityStatus: 'OPEN',
      },
      latestAccountOpenDealId: 'deal-open-2',
    }),
    { action: 'IGNORE', targetOpportunityId: null }
  );

  // 3. Multi-project account: pinned OPEN card always wins
  assert.deepEqual(
    resolveWhatsAppBoundRouting({
      boundOnlyMode: true,
      thread: {
        status: 'ACTIVE',
        companyId: 'comp-1',
        pinnedOpportunityId: 'deal-pinned',
        pinnedOpportunityStatus: 'OPEN',
      },
      latestAccountOpenDealId: 'deal-newer',
    }),
    { action: 'USE_PINNED', targetOpportunityId: 'deal-pinned' }
  );

  // 4. Repeat customer: old pinned card closed WON -> auto-routes to Account's new OPEN card
  assert.deepEqual(
    resolveWhatsAppBoundRouting({
      boundOnlyMode: true,
      thread: {
        status: 'ACTIVE',
        companyId: 'comp-1',
        pinnedOpportunityId: 'deal-old-won',
        pinnedOpportunityStatus: 'WON',
      },
      latestAccountOpenDealId: 'deal-new-order',
    }),
    { action: 'REPIN_TO_ACCOUNT_OPEN_DEAL', targetOpportunityId: 'deal-new-order' }
  );

  // 5. Account has no OPEN cards right now under bound-only mode -> ignore (do not auto-create)
  assert.deepEqual(
    resolveWhatsAppBoundRouting({
      boundOnlyMode: true,
      thread: {
        status: 'ACTIVE',
        companyId: 'comp-1',
        pinnedOpportunityId: 'deal-old-won',
        pinnedOpportunityStatus: 'WON',
      },
      latestAccountOpenDealId: null,
    }),
    { action: 'IGNORE', targetOpportunityId: null }
  );
});

test('smart AI Overview chips: adapts contextually to empty card, incoming WhatsApp chat, and silent deals', () => {
  // 1. Brand-new empty card -> single lightweight intro chip
  const emptyChips = buildSmartOverviewChips({
    hasPendingAiPlan: false,
    hasCustomerChat: false,
    hasInteractiveChat: false,
    activeInteractiveChannel: null,
    riskLevel: 'NONE',
    isEmptyNewCard: true,
  });
  assert.deepEqual(
    emptyChips.map((c) => c.label),
    ['Draft intro message']
  );

  // 2. Incoming WhatsApp chat -> Draft WhatsApp reply + Summarize to Activity
  const waChips = buildSmartOverviewChips({
    hasPendingAiPlan: true,
    hasCustomerChat: true,
    hasInteractiveChat: true,
    activeInteractiveChannel: 'WHATSAPP_COEX',
    riskLevel: 'NONE',
    isEmptyNewCard: false,
  });
  assert.deepEqual(
    waChips.map((c) => c.label),
    ['Draft WhatsApp reply', 'Summarize to Activity']
  );

  // 3. Stale/silent deal (WARNING/CRITICAL) without active customer chat -> Draft follow-up + Set follow-up date
  const staleChips = buildSmartOverviewChips({
    hasPendingAiPlan: false,
    hasCustomerChat: false,
    hasInteractiveChat: false,
    activeInteractiveChannel: null,
    riskLevel: 'WARNING',
    isEmptyNewCard: false,
  });
  assert.deepEqual(
    staleChips.map((c) => c.label),
    ['Draft follow-up', 'Set follow-up date']
  );

  // 4. Merged AI Rewriter prompt preserves raw chat / rough notes cleanly
  const rewritePrompt = buildRewriteActivityPrompt('โทรคุยแล้ว ลูกค้าขอตัวอย่าง 3 สูตร ราคา 45 บาท');
  assert.ok(rewritePrompt.includes('โทรคุยแล้ว ลูกค้าขอตัวอย่าง 3 สูตร'));
  assert.ok(rewritePrompt.includes('Activity'));
});

test('JIT context formatter: JNV Trading 16-item regression — never truncates silently, exposes replies & quotation items, and keeps Gemini static prefix cache-invariant', () => {
  // Exact 16-product Activity Log from JNV Trading (previously chopped silently at char 400 after item #9!)
  const jnv16ProductsPost = [
    'นำเสนอสินค้าไปวันที่ 20/5/69',
    'รายการที่นำเสนอ',
    '1 แคร์บิว เคราติน แชมพู 400 กรัม',
    '2 แคร์บิว แฮร์ ทรีทเม้นท์ เคราติน 500 มล.',
    '3 แคร์บิว แฮร์ ทรีทเม้นท์ เคราติน 50 มล.',
    '4 แคร์บิว ลีฟ ออน แฮร์ เคราติน 220 มล.',
    '5 แคร์บิว แฮร์ เซรั่ม เคราติน 280 มล.',
    '6 แคร์บิว เคราติน แชมพู 50 กรัม',
    '7 แคร์บิว ลีฟ ออน แฮร์ เคราติน 50 มล.',
    '8 แคร์บิว ซิลกี้ แฮร์ ออยล์ เคราติน 58 มล.',
    '9 แคร์บิว ซิลกี้ แฮร์ ออยล์ เคราติน 12 มล.',
    '10 ชุดคู่ แคร์บิว ทรีทเม้นท์ มะพร้าว 500 มล.',
    '11 แคร์บิว เกลือสปา มะขาม 700 กรัม',
    '12 แคร์บิว โกทมิลค์ ชาวเวอร์ครีม สีชมพู 1000 กรัม',
    '13 New แคร์บิว แฮร์ คัลเลอร์ แชมพู สีดำธรรมชาติ 30 มล.',
    '14 New แคร์บิว แฮร์ คัลเลอร์ แชมพู สีน้ำตาลอ่อน 30 มล.',
    '15 น้ำมัน ดอกโมก 450 ml (รีฟิว) แคร์บิว',
    '16 ครีมทาผิว วิตามินอี สีชมพู 500 กรัม แคร์บิว',
  ].join('\n');

  assert.ok(
    jnv16ProductsPost.length > 500,
    'Fixture must exceed default 500-char inline limit to reproduce JNV Trading truncation'
  );

  // 1. Default 500-char advisor index MUST emit explicit TRUNCATED directive with exact ID and remaining chars
  const advisorLine = formatActivityIndexLine({
    id: 'act_jnv_16',
    authorName: 'YUI',
    type: 'COMMENT',
    content: jnv16ProductsPost,
    createdAt: new Date('2026-05-27T00:00:00+07:00'),
    replies: [
      {
        id: 'rep_1',
        authorName: 'BOY',
        content: 'คุณฝนสนใจตัวมะพร้าวกับวิตามินอีเป็นพิเศษ',
        createdAt: new Date('2026-05-28T09:00:00+07:00'),
      },
    ],
  });
  assert.ok(advisorLine.includes('[id=act_jnv_16 |'));
  assert.ok(
    advisorLine.includes('TRUNCATED +') &&
      advisorLine.includes('get_activity_details(["act_jnv_16"])'),
    'Must explicitly warn AI and instruct calling get_activity_details(["act_jnv_16"])'
  );
  assert.ok(
    advisorLine.includes('↳ [') && advisorLine.includes('คุณฝนสนใจตัวมะพร้าวกับวิตามินอีเป็นพิเศษ'),
    'Must surface threaded replies inline'
  );

  // 2. Single-shot Overview (900-char inline limit) keeps all 16 items verbatim with zero truncation
  const overviewLine = formatActivityIndexLine(
    {
      id: 'act_jnv_16',
      authorName: 'YUI',
      type: 'COMMENT',
      content: jnv16ProductsPost,
      createdAt: new Date('2026-05-27T00:00:00+07:00'),
      replies: [],
    },
    { inlineLimit: 900 }
  );
  assert.ok(!overviewLine.includes('TRUNCATED'));
  assert.ok(overviewLine.includes('16 ครีมทาผิว วิตามินอี สีชมพู 500 กรัม แคร์บิว'));

  // 3. Quotation index surfaces line-item summary + get_quotation_details directive
  const quoteLine = formatQuotationIndexLine({
    id: 'qt-1',
    quoteNumber: 'QT-2026-088',
    status: 'SENT',
    totalAmount: 185000,
    currency: 'THB',
    incoterm: 'FOB Bangkok',
    totalCartons: 50,
    totalPieces: 1200,
    createdAt: new Date('2026-06-01T10:00:00+07:00'),
    items: [
      {
        productName: 'Carebeau Keratin Shampoo 400g',
        formula: 'Keratin',
        quantity: 20,
        units: 480,
        cartonQty: 24,
        unitPrice: 85,
        totalPrice: 40800,
      },
      {
        productName: 'Carebeau Coconut Hair Treatment 500ml',
        formula: 'Coconut',
        quantity: 30,
        units: 720,
        cartonQty: 24,
        unitPrice: 95,
        totalPrice: 68400,
      },
    ],
  });
  assert.ok(quoteLine.includes('2 รายการ:'));
  assert.ok(quoteLine.includes('Carebeau Keratin Shampoo 400g'));
  assert.ok(quoteLine.includes('get_quotation_details("QT-2026-088")'));

  // 4. External message formatter warns explicitly on long OCR/chat (>900 chars)
  const longOcr = 'A'.repeat(1100);
  const extLine = formatExternalMessageIndexLine({
    id: 'ext-1',
    threadId: 'thr-1',
    platform: 'WHATSAPP_COEX',
    senderType: 'CUSTOMER',
    senderDisplayName: 'Ms. Fon',
    messageType: 'DOCUMENT',
    textContent: 'Please quote this list',
    transcriptOrOcr: longOcr,
    batchStatus: 'PROCESSED',
    occurredAt: new Date('2026-09-18T11:00:00+07:00'),
  });
  assert.ok(extLine.includes('TRUNCATED +') && extLine.includes('search_deal_messages()'));

  // 5. Gemini 2.5 Implicit Context Caching: Static Prefix MUST remain byte-identical across different days/clocks!
  const makeCtx = (todayThaiDisplay: string, silenceDays: number): DealIntelligenceContext => ({
    deal: {
      id: 'deal-jnv',
      topic: 'ทักทายหลัง Visit (JNV)',
      type: 'SALES',
      status: 'OPEN',
      value: null,
      currency: 'THB',
      dueDate: null,
      goodsReadyDate: null,
      goodsLoadingDate: null,
      factoryConfirmedReadyDate: null,
      reserveId: null,
      invoiceId: null,
      pipelineStageId: 'stg-1',
      companyId: 'comp-jnv',
      ownerId: 'user-yui',
      aiEnabled: true,
      createdAt: new Date('2026-05-20T00:00:00+07:00'),
      updatedAt: new Date('2026-11-23T09:15:00+07:00'),
      stage: { id: 'stg-1', name: 'Follow-up', order: 2 },
      company: {
        id: 'comp-jnv',
        name: 'JNV Trading',
        displayName: 'JNV',
        type: 'EXPORTER',
        country: 'Thailand',
        phone: '065-9855733',
        email: null,
        phones: [],
        emails: [],
        contacts: [],
      },
      owner: { id: 'user-yui', name: 'YUI', isAiSystemUser: false, departments: [] },
      teamMembers: [{ id: 'user-boy', name: 'BOY' }],
      progressFlow: null,
    },
    timing: {
      todayBangkokIso: silenceDays === 10 ? '2026-12-03' : '2026-12-16',
      todayThaiDisplay,
      lastActivityAt: new Date('2026-11-23T09:15:00+07:00'),
      silenceCalendarDays: silenceDays,
      silenceBusinessDays: silenceDays - 2,
      timingStatus: 'RED_OVERDUE',
      dueDateStatusText: 'ยังไม่ได้ตั้ง Due Date',
    },
    activities: [
      {
        id: 'act_jnv_16',
        authorName: 'YUI',
        type: 'COMMENT',
        content: jnv16ProductsPost,
        createdAt: new Date('2026-05-27T00:00:00+07:00'),
        replies: [],
      },
    ],
    notes: [],
    teamChat: [],
    quotations: [],
    boundChannels: [],
    externalMessages: [],
    hasInteractiveChatChannel: false,
    isPhoneOrOfflineOnly: true,
    detectedPhones: ['065-9855733'],
    aiSummaryText: 'JNV Trading summary',
    dealWorkingMemory: { openCustomerQuestions: ['Feedback รอบ 18 ก.ย.'], knownDealFacts: [], updatedAt: null },
    accountProfile: sanitizeAccountLivingProfile(null),
    accountProfileLastRefreshedAt: null,
    accountHistoricalDeals: [],
    accountCustomPrices: [],
    siblingOpenDeals: [],
  });

  const day1 = formatDealContextSections(makeCtx('3 ธ.ค. 2569 (2026-12-03)', 10));
  const day2 = formatDealContextSections(makeCtx('16 ธ.ค. 2569 (2026-12-16)', 23));

  assert.equal(
    day1.staticPrefix,
    day2.staticPrefix,
    'Static prefix MUST stay byte-identical across days for Gemini 2.5 Implicit Context Caching hits'
  );
  assert.ok(!day1.staticPrefix.includes('3 ธ.ค. 2569'));
  assert.ok(day1.dynamicTail.includes('3 ธ.ค. 2569'));
  assert.ok(day2.dynamicTail.includes('16 ธ.ค. 2569'));
  assert.ok(day1.staticPrefix.includes('get_account_purchase_history()'));
});

test('on-demand account purchase history aggregator: merges repeat SKUs across WON/INVOICED deals, computes reorder recency, and honors confirmedOnly', () => {
  const now = new Date('2026-12-16T10:00:00+07:00');
  const quotations = [
    {
      quoteNumber: 'QT-2026-010',
      documentType: 'QUOTATION',
      status: 'INVOICED',
      currency: 'THB',
      totalAmount: 120000,
      totalCartons: 30,
      totalPieces: 720,
      createdAt: new Date('2026-09-16T10:00:00+07:00'), // 91 days ago
      opportunityTopic: 'Container Q3 (JNV)',
      opportunityStatus: 'WON',
      items: [
        {
          productName: 'Carebeau Keratin Shampoo 400g',
          formula: 'Keratin',
          brand: 'Carebeau',
          variantId: 'var-keratin-400',
          cartons: 20,
          units: 480,
          unitPrice: 82,
          totalPrice: 39360,
        },
        {
          productName: 'Carebeau Vitamin E Cream 500g',
          formula: 'Pink',
          brand: 'Carebeau',
          variantId: 'var-vite-500',
          cartons: 10,
          units: 240,
          unitPrice: 95,
          totalPrice: 22800,
        },
      ],
    },
    {
      quoteNumber: 'QT-2026-004',
      documentType: 'QUOTATION',
      status: 'APPROVED',
      currency: 'THB',
      totalAmount: 80000,
      totalCartons: 15,
      totalPieces: 360,
      createdAt: new Date('2026-06-16T10:00:00+07:00'),
      opportunityTopic: 'Initial Trial (JNV)',
      opportunityStatus: 'WON',
      items: [
        {
          productName: 'Carebeau Keratin Shampoo 400g',
          formula: 'Keratin',
          brand: 'Carebeau',
          variantId: 'var-keratin-400',
          cartons: 15,
          units: 360,
          unitPrice: 85,
          totalPrice: 30600,
        },
      ],
    },
    {
      quoteNumber: 'QT-2026-019',
      documentType: 'QUOTATION',
      status: 'SENT',
      currency: 'THB',
      totalAmount: 45000,
      totalCartons: 10,
      totalPieces: 240,
      createdAt: new Date('2026-11-20T10:00:00+07:00'),
      opportunityTopic: 'New Hair Oil Pitch',
      opportunityStatus: 'OPEN',
      items: [
        {
          productName: 'Carebeau Silky Hair Oil 58ml',
          formula: 'Keratin',
          brand: 'Carebeau',
          variantId: 'var-oil-58',
          cartons: 10,
          units: 240,
          unitPrice: 60,
          totalPrice: 14400,
        },
      ],
    },
  ];

  const customPrices = new Map([['var-keratin-400', { price: 80, currency: 'THB' }]]);

  // 1. All non-rejected quotes (confirmed + SENT)
  const all = summarizeAccountPurchaseHistory({
    quotations,
    customPricesByVariantId: customPrices,
    now,
  });
  assert.equal(all.totalQuotationsScanned, 3);
  assert.equal(all.confirmedQuotationsCount, 2);
  assert.equal(all.products.length, 3);
  // Top product is repeat confirmed SKU with summed cartons (20 + 15 = 35) and latest price (82)
  assert.equal(all.products[0].productName, 'Carebeau Keratin Shampoo 400g');
  assert.equal(all.products[0].confirmedOrderCount, 2);
  assert.equal(all.products[0].totalCartons, 35);
  assert.equal(all.products[0].lastUnitPrice, 82);
  assert.equal(all.products[0].customAccountPrice, '80 THB');
  assert.equal(all.products[0].daysSinceLastActivity, 91);

  // 2. Confirmed-only filter excludes unconfirmed SENT pitch
  const confirmedOnly = summarizeAccountPurchaseHistory({
    quotations,
    customPricesByVariantId: customPrices,
    confirmedOnly: true,
    now,
  });
  assert.equal(confirmedOnly.totalQuotationsScanned, 2);
  assert.equal(confirmedOnly.products.length, 2);
  assert.ok(!confirmedOnly.products.some((p) => p.productName.includes('Hair Oil')));
});
