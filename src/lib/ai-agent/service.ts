import 'server-only';

import { after } from 'next/server';
import { Prisma } from '@prisma/client';
import prisma from '@/lib/prisma';
import { aiGateway } from '@/lib/ai/gateway';
import { GoogleGeminiAdapter } from '@/lib/ai/adapters/gemini';
import {
  invalidateOpportunityReadAccess,
  invalidatePipelineRecipientCache,
  notifyPrivatePipelineUpdate,
  type PipelineActor,
} from '@/lib/pipeline-security';
import { dispatchDashboardInvalidation } from '@/lib/dashboard/dashboard-realtime-server';
import {
  leanOpportunityAiStateSelect,
  pipelineCardSelect,
} from '@/lib/pipeline-card-dto';
import {
  formatBangkokDueDateDisplay,
  isDueDateFulfilled,
  parseDueDateString,
} from '@/lib/business-days';
import {
  AI_AGENT_DISPLAY_NAME,
  AI_AGENT_SYSTEM_EMAIL,
  buildAiVerifiedActivityContent,
  computeRuleApprovalRate,
  computeStepFeedbackScore,
  isExternalCustomerStep,
  isNonRevenueGeneralTask,
  isRuleEligibleForAutoExecute,
  normalizeLearningPattern,
  stepTypeToLearningCategory,
  type AgentActionPlanDTO,
  type AgentActionStepDTO,
  type AgentLearningRuleDTO,
  type AgentStepDecisionInput,
  type AiActionPlanStatus,
  type AiActionStepStatus,
  type AiActionStepType,
  type AiCancelReasonTag,
  type AiChannelPlatform,
  type AiHumanAdvice,
  type AiLearningRuleCategory,
  type AiLearningRuleStatus,
  type AiSourcePreviewItem,
  type AiStepPayload,
  type DealChannelBindingsResponse,
  type DealChannelThreadDTO,
} from './types';
import {
  extractPrimaryStepPayloadText,
  isDuplicateAdviceTodo,
  isInternalTelemetryPattern,
  selectActivePlaybookRulesForPrompt,
} from './learning-policy';
import { fetchDynamicFewShotPromptBlock } from './memory-consolidator';
import {
  buildDealIntelligenceContext,
  formatDealContextForPrompt,
} from './context';
import {
  getLineConfig,
  isLineMessagingConfigured,
  multicastLineFlex,
  pushLineText,
} from '@/lib/line/line-messaging';
import { buildAiActionPlanFlexMessage } from '@/lib/line/line-flex';
import { sendWhatsAppTextMessage } from '@/lib/whatsapp/whatsapp-client';

aiGateway.registerAdapter('GOOGLE_GEMINI', new GoogleGeminiAdapter());

function runBackgroundJob(task: () => Promise<void> | void) {
  try {
    after(task);
  } catch {
    void Promise.resolve()
      .then(task)
      .catch((err) => {
        console.error('[AI-AGENT-BG-JOB-ERROR]', err);
      });
  }
}

function parseJsonObject(val: unknown): Record<string, unknown> {
  if (val && typeof val === 'object' && !Array.isArray(val)) {
    return val as Record<string, unknown>;
  }
  return {};
}

function parseSourcePreviews(val: unknown): AiSourcePreviewItem[] {
  if (!Array.isArray(val)) return [];
  return val
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item): AiSourcePreviewItem => ({
      id: typeof item.id === 'string' ? item.id : undefined,
      senderType:
        item.senderType === 'CUSTOMER' || item.senderType === 'STAFF' || item.senderType === 'SYSTEM'
          ? item.senderType
          : 'CUSTOMER',
      senderName: typeof item.senderName === 'string' ? item.senderName : 'Customer',
      text: typeof item.text === 'string' ? item.text : '',
      occurredAt: typeof item.occurredAt === 'string' ? item.occurredAt : undefined,
      platform:
        item.platform === 'LINE_GROUP' ||
        item.platform === 'LINE_1TO1_STAFF' ||
        item.platform === 'WHATSAPP_COEX' ||
        item.platform === 'EMAIL' ||
        item.platform === 'PHONE_OFFLINE' ||
        item.platform === 'MANUAL'
          ? item.platform
          : undefined,
    }))
    .filter((item) => item.text.trim().length > 0);
}

function parseRawExamples(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    .map((v) => v.trim())
    .slice(0, 5);
}

function parseHumanAdvice(val: unknown): AiHumanAdvice | null {
  if (!val || typeof val !== 'object' || Array.isArray(val)) return null;
  const obj = val as Record<string, unknown>;
  const recommendedAction =
    typeof obj.recommendedAction === 'string' ? obj.recommendedAction.trim() : '';
  const talkingPoints = Array.isArray(obj.talkingPoints)
    ? obj.talkingPoints
        .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
        .map((s) => s.trim())
        .slice(0, 5)
    : [];
  if (!recommendedAction && talkingPoints.length === 0) return null;
  return {
    recommendedAction: recommendedAction || 'คำแนะนำสำหรับผู้รับผิดชอบงาน',
    contactRef: typeof obj.contactRef === 'string' && obj.contactRef.trim() ? obj.contactRef.trim() : null,
    talkingPoints,
    suggestedTodoText:
      typeof obj.suggestedTodoText === 'string' && obj.suggestedTodoText.trim()
        ? obj.suggestedTodoText.trim()
        : null,
  };
}

function serializePlan(plan: {
  id: string;
  opportunityId: string;
  threadId: string | null;
  triggerSource: string;
  sourceMessageIds: string[];
  sourcePreviewJson: unknown;
  humanAdviceJson?: unknown;
  summaryHeadline: string;
  status: string;
  confidence: number | null;
  decidedById: string | null;
  decidedBy?: { name: string | null } | null;
  decidedAt: Date | null;
  cancelReasonTag: string | null;
  createdAt: Date;
  steps: Array<{
    id: string;
    planId: string;
    stepOrder: number;
    actionType: string;
    requiresHumanConfirm: boolean;
    title: string;
    proposedPayloadJson: unknown;
    finalPayloadJson: unknown;
    status: string;
    feedbackScore: number | null;
    appliedRuleIds: string[];
    executedResultJson: unknown;
    errorMessage: string | null;
  }>;
}): AgentActionPlanDTO {
  return {
    id: plan.id,
    opportunityId: plan.opportunityId,
    threadId: plan.threadId,
    triggerSource: plan.triggerSource,
    sourceMessageIds: plan.sourceMessageIds || [],
    sourcePreviews: parseSourcePreviews(plan.sourcePreviewJson),
    humanAdvice: parseHumanAdvice(plan.humanAdviceJson),
    summaryHeadline: plan.summaryHeadline,
    status: plan.status as AiActionPlanStatus,
    confidence: plan.confidence,
    decidedById: plan.decidedById,
    decidedByName: plan.decidedBy?.name ?? null,
    decidedAt: plan.decidedAt ? plan.decidedAt.toISOString() : null,
    cancelReasonTag: plan.cancelReasonTag,
    createdAt: plan.createdAt.toISOString(),
    steps: plan.steps
      .slice()
      .sort((a, b) => a.stepOrder - b.stepOrder)
      .map(
        (s): AgentActionStepDTO => ({
          id: s.id,
          planId: s.planId,
          stepOrder: s.stepOrder,
          actionType: s.actionType as AiActionStepType,
          requiresHumanConfirm: isExternalCustomerStep(s.actionType as AiActionStepType)
            ? true
            : s.requiresHumanConfirm,
          title: s.title,
          proposedPayload: parseJsonObject(s.proposedPayloadJson),
          finalPayload: s.finalPayloadJson ? parseJsonObject(s.finalPayloadJson) : null,
          status: s.status as AiActionStepStatus,
          feedbackScore: s.feedbackScore,
          appliedRuleIds: s.appliedRuleIds || [],
          executedResult: s.executedResultJson ? parseJsonObject(s.executedResultJson) : null,
          errorMessage: s.errorMessage,
        })
      ),
  };
}

/**
 * Ensures the singleton virtual AI Agent user exists in the database.
 */
export async function ensureAiAgentSystemUser() {
  const existing = await prisma.user.findFirst({
    where: { OR: [{ isAiSystemUser: true }, { email: AI_AGENT_SYSTEM_EMAIL }] },
    select: { id: true, name: true, email: true, isAiSystemUser: true },
  });
  if (existing) {
    if (!existing.isAiSystemUser) {
      return prisma.user.update({
        where: { id: existing.id },
        data: { isAiSystemUser: true, name: existing.name || AI_AGENT_DISPLAY_NAME },
        select: { id: true, name: true, email: true, isAiSystemUser: true },
      });
    }
    return existing;
  }

  return prisma.user.create({
    data: {
      name: AI_AGENT_DISPLAY_NAME,
      email: AI_AGENT_SYSTEM_EMAIL,
      role: 'GENERAL',
      isAiSystemUser: true,
      lineNotifyEnabled: false,
    },
    select: { id: true, name: true, email: true, isAiSystemUser: true },
  });
}

/**
 * Toggles Opportunity.aiEnabled per card (Owner, Management of dept, or Admin).
 */
export async function toggleOpportunityAiEnabledForActor(
  actor: PipelineActor,
  dealId: string,
  enabled: boolean
) {
  const updated = await prisma.opportunity.update({
    where: { id: dealId },
    data: { aiEnabled: enabled },
    select: leanOpportunityAiStateSelect,
  });

  const revision = updated.updatedAt ? new Date(updated.updatedAt).getTime() : Date.now();

  runBackgroundJob(async () => {
    try {
      await notifyPrivatePipelineUpdate(dealId, {
        action: 'OPPORTUNITY_UPDATED',
        deal: updated,
        dealId,
        revision,
      });
    } catch (err) {
      console.error('[AI-AGENT-TOGGLE-PUSHER-ERROR]', err);
    }
  });

  return updated;
}

/**
 * Normalizes a phone input into a clean E.164-like string (defaults Thai leading 0 to +66 for WhatsApp).
 */
function normalizePhoneInput(raw: string, forWhatsApp: boolean): string {
  const cleaned = raw.trim().replace(/[\s()-]+/g, '');
  if (!cleaned) return '';
  if (cleaned.startsWith('+')) return cleaned;
  if (forWhatsApp && cleaned.startsWith('0') && cleaned.length >= 9) {
    return `+66${cleaned.slice(1)}`;
  }
  return cleaned;
}

function serializeChannelThread(
  t: {
    id: string;
    platform: string;
    externalThreadId: string;
    displayName: string | null;
    phoneE164: string | null;
    status: string;
    pinnedOpportunityId: string | null;
    pinnedOpportunity?: { topic: string } | null;
    companyId: string | null;
    lastMessageAt: Date | null;
    lastCustomerMessageAt: Date | null;
    _count?: { messages: number };
  }
): DealChannelThreadDTO {
  return {
    id: t.id,
    platform: t.platform as AiChannelPlatform,
    externalThreadId: t.externalThreadId,
    displayName: t.displayName,
    phoneE164: t.phoneE164,
    status: t.status as DealChannelThreadDTO['status'],
    pinnedOpportunityId: t.pinnedOpportunityId,
    pinnedOpportunityTopic: t.pinnedOpportunity?.topic ?? null,
    companyId: t.companyId,
    lastMessageAt: t.lastMessageAt ? t.lastMessageAt.toISOString() : null,
    lastCustomerMessageAt: t.lastCustomerMessageAt ? t.lastCustomerMessageAt.toISOString() : null,
    pendingMessageCount: t._count?.messages ?? 0,
  };
}

/**
 * Loads bound channels for a deal card, discovered LINE groups available to bind,
 * and auto-detected phone/email suggestions from card history & company contacts.
 */
export async function getDealChannelBindingsForDeal(
  dealId: string
): Promise<DealChannelBindingsResponse> {
  const [ctx, boundRows, lineGroupRows] = await Promise.all([
    buildDealIntelligenceContext(dealId),
    prisma.channelThread.findMany({
      where: { pinnedOpportunityId: dealId, status: 'ACTIVE' },
      orderBy: [{ lastMessageAt: 'desc' }, { createdAt: 'asc' }],
      include: {
        pinnedOpportunity: { select: { topic: true } },
        _count: { select: { messages: { where: { batchStatus: 'PENDING' } } } },
      },
    }),
    prisma.channelThread.findMany({
      where: { platform: 'LINE_GROUP', status: 'ACTIVE' },
      orderBy: [{ lastMessageAt: 'desc' }, { createdAt: 'desc' }],
      take: 50,
      include: {
        pinnedOpportunity: { select: { topic: true } },
        _count: { select: { messages: { where: { batchStatus: 'PENDING' } } } },
      },
    }),
  ]);

  const emailSet = new Set<string>();
  if (ctx?.deal.company) {
    if (ctx.deal.company.email) emailSet.add(ctx.deal.company.email.trim());
    for (const e of ctx.deal.company.emails ?? []) {
      if (e.trim()) emailSet.add(e.trim());
    }
    for (const c of ctx.deal.company.contacts ?? []) {
      if (c.email?.trim()) emailSet.add(c.email.trim());
    }
  }

  const boundThreads = boundRows.map(serializeChannelThread);
  const availableLineGroups = lineGroupRows.map(serializeChannelThread);
  const hasInteractiveChatChannel = boundThreads.some(
    (t) => t.platform === 'LINE_GROUP' || t.platform === 'WHATSAPP_COEX'
  );

  return {
    boundThreads,
    availableLineGroups,
    suggestedPhones: ctx?.detectedPhones ?? [],
    suggestedEmails: Array.from(emailSet).slice(0, 6),
    hasInteractiveChatChannel,
  };
}

/**
 * Binds a communication channel (LINE Group, WhatsApp, Email, or Phone/Offline) to a deal
 * so AI automatically knows where to listen (or knows there is no chat stream).
 */
export async function bindChannelToDealForActor(
  actor: PipelineActor,
  input: {
    dealId: string;
    platform: 'LINE_GROUP' | 'WHATSAPP_COEX' | 'EMAIL' | 'PHONE_OFFLINE';
    threadId?: string;
    identifier?: string;
    displayName?: string;
  }
): Promise<{ success: boolean; thread?: DealChannelThreadDTO; error?: string }> {
  const deal = await prisma.opportunity.findUnique({
    where: { id: input.dealId },
    select: { id: true, companyId: true, topic: true },
  });
  if (!deal) {
    return { success: false, error: 'ไม่พบการ์ดดีลนี้' };
  }

  let savedThread;

  if (input.platform === 'LINE_GROUP') {
    if (!input.threadId) {
      return { success: false, error: 'กรุณาเลือกกลุ่ม LINE ที่ต้องการเชื่อมต่อ' };
    }
    const existing = await prisma.channelThread.findUnique({
      where: { id: input.threadId },
    });
    if (!existing || existing.platform !== 'LINE_GROUP') {
      return { success: false, error: 'ไม่พบกลุ่ม LINE นี้ในระบบ' };
    }

    savedThread = await prisma.$transaction(async (tx) => {
      const updated = await tx.channelThread.update({
        where: { id: existing.id },
        data: {
          pinnedOpportunityId: deal.id,
          companyId: existing.companyId ?? deal.companyId,
          status: 'ACTIVE',
        },
        include: {
          pinnedOpportunity: { select: { topic: true } },
          _count: { select: { messages: { where: { batchStatus: 'PENDING' } } } },
        },
      });
      // Attach any unlinked recent messages in this group to the deal
      await tx.externalMessage.updateMany({
        where: { threadId: existing.id, opportunityId: null },
        data: { opportunityId: deal.id },
      });
      await tx.opportunity.update({
        where: { id: deal.id },
        data: { aiEnabled: true },
      });
      return updated;
    });
  } else if (input.platform === 'WHATSAPP_COEX') {
    const phone = normalizePhoneInput(input.identifier || '', true);
    if (!phone || phone.replace(/\D/g, '').length < 8) {
      return { success: false, error: 'กรุณาระบุเบอร์ WhatsApp ลูกค้าให้ถูกต้อง (เช่น +66... หรือ +1...)' };
    }
    const label = (input.displayName || '').trim() || phone;
    savedThread = await prisma.$transaction(async (tx) => {
      const upserted = await tx.channelThread.upsert({
        where: {
          platform_externalThreadId: {
            platform: 'WHATSAPP_COEX',
            externalThreadId: phone,
          },
        },
        update: {
          pinnedOpportunityId: deal.id,
          companyId: deal.companyId,
          phoneE164: phone,
          displayName: label,
          status: 'ACTIVE',
        },
        create: {
          platform: 'WHATSAPP_COEX',
          externalThreadId: phone,
          phoneE164: phone,
          displayName: label,
          pinnedOpportunityId: deal.id,
          companyId: deal.companyId,
          status: 'ACTIVE',
        },
        include: {
          pinnedOpportunity: { select: { topic: true } },
          _count: { select: { messages: { where: { batchStatus: 'PENDING' } } } },
        },
      });
      await tx.opportunity.update({
        where: { id: deal.id },
        data: { aiEnabled: true },
      });
      return upserted;
    });
  } else if (input.platform === 'EMAIL') {
    const email = (input.identifier || '').trim().toLowerCase();
    if (!email || !email.includes('@')) {
      return { success: false, error: 'กรุณาระบุอีเมลให้ถูกต้อง' };
    }
    const extId = `deal:${deal.id}:${email}`;
    const label = (input.displayName || '').trim() || email;
    savedThread = await prisma.channelThread.upsert({
      where: {
        platform_externalThreadId: {
          platform: 'EMAIL',
          externalThreadId: extId,
        },
      },
      update: {
        pinnedOpportunityId: deal.id,
        companyId: deal.companyId,
        displayName: label,
        status: 'ACTIVE',
      },
      create: {
        platform: 'EMAIL',
        externalThreadId: extId,
        displayName: label,
        pinnedOpportunityId: deal.id,
        companyId: deal.companyId,
        status: 'ACTIVE',
      },
      include: {
        pinnedOpportunity: { select: { topic: true } },
        _count: { select: { messages: { where: { batchStatus: 'PENDING' } } } },
      },
    });
  } else {
    // PHONE_OFFLINE (โทรคุย / งานประสานงานไม่มีแชท)
    const rawRef = (input.identifier || input.displayName || 'โทรตามงานเอง').trim();
    const phoneNorm = normalizePhoneInput(input.identifier || '', false);
    const slug = rawRef.toLowerCase().replace(/[^a-z0-9+]+/g, '-').slice(0, 60) || 'phone';
    const extId = `deal:${deal.id}:${slug}`;
    const label = (input.displayName || '').trim()
      ? `${input.displayName!.trim()}${input.identifier?.trim() ? ` (${input.identifier.trim()})` : ''}`
      : rawRef;

    savedThread = await prisma.channelThread.upsert({
      where: {
        platform_externalThreadId: {
          platform: 'PHONE_OFFLINE',
          externalThreadId: extId,
        },
      },
      update: {
        pinnedOpportunityId: deal.id,
        companyId: deal.companyId,
        phoneE164: phoneNorm || null,
        displayName: label,
        status: 'ACTIVE',
      },
      create: {
        platform: 'PHONE_OFFLINE',
        externalThreadId: extId,
        phoneE164: phoneNorm || null,
        displayName: label,
        pinnedOpportunityId: deal.id,
        companyId: deal.companyId,
        status: 'ACTIVE',
      },
      include: {
        pinnedOpportunity: { select: { topic: true } },
        _count: { select: { messages: { where: { batchStatus: 'PENDING' } } } },
      },
    });
  }

  const updatedState = await prisma.opportunity.findUnique({
    where: { id: deal.id },
    select: leanOpportunityAiStateSelect,
  });

  if (updatedState) {
    const revision = updatedState.updatedAt ? new Date(updatedState.updatedAt).getTime() : Date.now();
    runBackgroundJob(async () => {
      try {
        await notifyPrivatePipelineUpdate(deal.id, {
          action: 'OPPORTUNITY_UPDATED',
          deal: updatedState,
          dealId: deal.id,
          revision,
        });
      } catch (err) {
        console.error('[AI-CHANNEL-BIND-PUSHER-ERROR]', err);
      }
    });
  }

  return { success: true, thread: serializeChannelThread(savedThread) };
}

/**
 * Unbinds a channel from a deal (keeps historical ExternalMessage rows intact).
 */
export async function unbindChannelFromDealForActor(
  _actor: PipelineActor,
  dealId: string,
  threadId: string
): Promise<{ success: boolean; error?: string }> {
  const existing = await prisma.channelThread.findUnique({
    where: { id: threadId },
    select: { id: true, platform: true, pinnedOpportunityId: true },
  });
  if (!existing || existing.pinnedOpportunityId !== dealId) {
    return { success: false, error: 'ไม่พบการเชื่อมต่อช่องทางนี้ในการ์ด' };
  }

  await prisma.channelThread.update({
    where: { id: threadId },
    data: {
      pinnedOpportunityId: null,
      ...(existing.platform === 'EMAIL' || existing.platform === 'PHONE_OFFLINE'
        ? { status: 'ARCHIVED' }
        : {}),
    },
  });

  return { success: true };
}

/**
 * Loads the latest PENDING AI Action Plan for a deal with On-Demand Lazy Synthesis:
 * - If no new unprocessed ExternalMessages exist -> 0 Gemini calls (instant DB hit).
 * - If new PENDING chat messages accumulated on this deal -> synthesizes & Rolling-Merges
 *   them into 1 unified plan on card open (saving 80-90% API quota).
 * - If new messages are pure noise -> skips cleanly while preserving any existing valid plan.
 */
export async function getPendingAiActionPlanForDeal(
  dealId: string,
  actor?: PipelineActor
): Promise<AgentActionPlanDTO | null> {
  const [existingPlan, boundThreads] = await Promise.all([
    prisma.agentActionPlan.findFirst({
      where: { opportunityId: dealId, status: 'PENDING' },
      orderBy: { createdAt: 'desc' },
      include: {
        decidedBy: { select: { name: true } },
        steps: { orderBy: { stepOrder: 'asc' } },
      },
    }),
    prisma.channelThread.findMany({
      where: { pinnedOpportunityId: dealId, status: 'ACTIVE' },
      select: { id: true },
    }),
  ]);

  const boundThreadIds = boundThreads.map((t) => t.id);
  const pendingExtCount = await prisma.externalMessage.count({
    where: {
      batchStatus: 'PENDING',
      ...(boundThreadIds.length > 0
        ? { OR: [{ opportunityId: dealId }, { threadId: { in: boundThreadIds } }] }
        : { opportunityId: dealId }),
    },
  });

  if (pendingExtCount > 0 && actor) {
    const synthesized = await generateDealAiActionPlanForActor(actor, dealId, {
      triggerSource: 'ON_DEMAND_CARD_OPEN',
    });
    if (synthesized.success && synthesized.plan) {
      return synthesized.plan;
    }
    // If new messages were pure noise or produced no new plan, preserve existing plan if present
    if (existingPlan) {
      return serializePlan(existingPlan);
    }
    await prisma.opportunity.updateMany({
      where: { id: dealId, hasPendingAiPlan: true },
      data: { hasPendingAiPlan: false },
    });
    runBackgroundJob(async () => {
      await notifyPrivatePipelineUpdate(dealId, {
        action: 'AI_ACTION_PLAN_UPDATED',
        dealId,
        hasPendingAiPlan: false,
        plan: null,
        actorId: actor.id,
      }).catch(() => {});
    });
    return null;
  }

  if (existingPlan) {
    return serializePlan(existingPlan);
  }

  // Self-heal stale red border if no pending plan and no unread messages exist
  await prisma.opportunity.updateMany({
    where: { id: dealId, hasPendingAiPlan: true },
    data: { hasPendingAiPlan: false },
  });
  return null;
}

const AI_ACTION_PLAN_SCHEMA = {
  type: 'object',
  properties: {
    shouldSkipPlan: {
      type: 'boolean',
      description:
        'ส่ง true เฉพาะเมื่อแชทที่เพิ่งเข้ามาเป็นเพียงการคุยเล่น สติกเกอร์ คำทักทาย/ขอบคุณสั้นๆ หรือข้อความที่ไม่มีความคืบหน้า/คำถามเชิงธุรกิจสำหรับดีลนี้ (เพื่อให้ระบบเงียบและไม่สร้างแผนงานขยะ)',
    },
    skipReason: {
      type: 'string',
      nullable: true,
      description: 'เหตุผลสั้นๆ เมื่อ shouldSkipPlan = true (มิฉะนั้นส่ง null)',
    },
    summaryHeadline: {
      type: 'string',
      description: 'สรุปสั้นๆ 1 บรรทัดภาษาไทยว่าเกิดอะไรขึ้นและ AI เสนอให้ทำอะไร',
    },
    confidence: {
      type: 'number',
      description: 'ความมั่นใจ 0.0 ถึง 1.0',
    },
    riskLevel: {
      type: 'string',
      enum: ['NONE', 'WARNING', 'CRITICAL'],
      description:
        'CRITICAL = ลูกค้าบ่น/ขู่ยกเลิก/ค้างตอบนาน/กระทบวันส่งมอบ, WARNING = ต่อราคาแรง/เงียบหลังเสนอราคา/ต้องตามด่วน, NONE = ปกติ',
    },
    activitySummary: {
      type: 'string',
      nullable: true,
      description:
        'ข้อความสรุปความคืบหน้าใหม่สำหรับบันทึกลง Activity Log — ต้องส่ง null หากไม่มีเหตุการณ์/แชท/สายโทรใหม่เกิดขึ้นจริง (ห้ามบันทึกข้อความเตือนซ้ำๆ ว่าการ์ดค้างลง Activity)',
    },
    activityGrade: {
      type: 'string',
      enum: ['PROGRESS_27H', 'OUTREACH_27H'],
      nullable: true,
    },
    dueDateIso: {
      type: 'string',
      nullable: true,
      description:
        'วันนัดติดตามในอนาคต (YYYY-MM-DD, ต้องมากกว่าวันนี้เท่านั้น) — เฉพาะเมื่อมีวันนัด/กำหนดส่งจริงระบุในบริบท ห้ามตั้งเป็นวันนี้เพียงเพราะการ์ดค้าง',
    },
    dueDateReason: {
      type: 'string',
      nullable: true,
    },
    todoContent: {
      type: 'string',
      nullable: true,
      description: 'งานที่ผู้รับผิดชอบต้องทำต่อ 1 ข้อที่ชัดเจนพร้อมเบอร์โทร/ผู้ติดต่อ/ประเด็น (ถ้าไม่มีให้เป็น null)',
    },
    moveToStageId: {
      type: 'string',
      nullable: true,
      description:
        'ID ของ Stage ถัดไป (เฉพาะงานขาย SALES_DEAL ที่เปลี่ยนขั้นชัดเจนเท่านั้น — ห้ามย้ายงาน INTERNAL_TASK หรือ General Tasks ให้ส่ง null เสมอ)',
    },
    moveToStageReason: {
      type: 'string',
      nullable: true,
    },
    draftQuotationOrderText: {
      type: 'string',
      nullable: true,
      description: 'รายการสั่งซื้อ/ขอราคาที่ดึงจากแชท (เฉพาะเมื่อลูกค้าขอใบเสนอราคาหรือสั่งสินค้า มิฉะนั้นเป็น null)',
    },
    suggestedCustomerReply: {
      type: 'string',
      nullable: true,
      description: 'ร่างข้อความตอบกลับลูกค้า (ภาษาเดียวกับลูกค้า สุภาพ มืออาชีพ ไม่แต่งราคาเอง — จะรอคนกด Confirm เสมอ)',
    },
    suggestedReplyLanguage: {
      type: 'string',
      enum: ['TH', 'EN', 'MIXED'],
      nullable: true,
    },
    humanAdvice: {
      type: 'object',
      nullable: true,
      description:
        'คำแนะนำสำหรับคนลงมือทำเอง (ใช้เมื่อ AI ไม่สามารถลงมือทำแทนได้ เช่น ต้องโทรตามเบอร์ 02-507-7858 หรือส่งเอกสารภายนอก — ถ้าไม่มีคำแนะนำสำหรับคนทำเองให้ส่ง null)',
      properties: {
        recommendedAction: {
          type: 'string',
          description: 'สรุป 1 บรรทัดว่าแนะนำให้ทีมทำอะไร (เช่น โทรติดตามความคืบหน้าโครงการ TOP THAI กับเจ้าหน้าที่ DITP)',
        },
        contactRef: {
          type: 'string',
          nullable: true,
          description: 'เบอร์โทร/ชื่อผู้ติดต่อ/อีเมลที่ใช้ติดต่อได้ทันที (เช่น 02-507-7858)',
        },
        talkingPoints: {
          type: 'array',
          items: { type: 'string' },
          description: 'รายการคำถามหรือประเด็นที่ควรถาม/แจ้ง 2-3 ข้อที่เฉพาะเจาะจงจากบริบทการ์ด',
        },
        suggestedTodoText: {
          type: 'string',
          nullable: true,
          description: 'ข้อความสั้น 1 บรรทัด เผื่อผู้ใช้กดปุ่มบันทึกคำแนะนำนี้เป็น To-Do',
        },
      },
      required: ['recommendedAction', 'talkingPoints'],
    },
  },
  required: ['summaryHeadline', 'confidence', 'riskLevel'],
};

interface GeneratedPlanLlmResponse {
  shouldSkipPlan?: boolean;
  skipReason?: string | null;
  summaryHeadline: string;
  confidence: number;
  riskLevel: 'NONE' | 'WARNING' | 'CRITICAL';
  activitySummary?: string | null;
  activityGrade?: 'PROGRESS_27H' | 'OUTREACH_27H' | null;
  dueDateIso?: string | null;
  dueDateReason?: string | null;
  todoContent?: string | null;
  moveToStageId?: string | null;
  moveToStageReason?: string | null;
  draftQuotationOrderText?: string | null;
  suggestedCustomerReply?: string | null;
  suggestedReplyLanguage?: 'TH' | 'EN' | 'MIXED' | null;
  humanAdvice?: {
    recommendedAction: string;
    contactRef?: string | null;
    talkingPoints: string[];
    suggestedTodoText?: string | null;
  } | null;
}

/**
 * Generates a concrete Step 1, 2, 3... AgentActionPlan grounded in SB Interlab deal data,
 * Production Flow status, and learned AgentLearningRules (GLOBAL / DEPT / COMPANY).
 */
export async function generateDealAiActionPlanForActor(
  actor: PipelineActor,
  dealId: string,
  options?: {
    pastedChatText?: string;
    triggerSource?: string;
    threadId?: string | null;
    sourceMessageIds?: string[];
    sourcePreviews?: AiSourcePreviewItem[];
    channelHint?: AiChannelPlatform;
  }
): Promise<{ success: boolean; plan?: AgentActionPlanDTO; skippedAsNoise?: boolean; error?: string }> {
  const apiKey =
    process.env.GOOGLE_GEMINI_API_KEY ||
    process.env.GEMINI_API_KEY ||
    process.env.GOOGLE_API_KEY ||
    '';
  if (!apiKey.trim()) {
    return { success: false, error: 'ยังไม่ได้ตั้งค่า GOOGLE_GEMINI_API_KEY ในระบบ' };
  }

  const [ctx, stages] = await Promise.all([
    buildDealIntelligenceContext(dealId),
    prisma.pipelineStage.findMany({
      orderBy: { order: 'asc' },
      select: { id: true, name: true, order: true },
    }),
  ]);

  if (!ctx) {
    return { success: false, error: 'ไม่พบการ์ดดีลนี้' };
  }

  const { deal } = ctx;

  // Auto-harvest any unprocessed ExternalMessages on this deal if none were explicitly passed
  const pendingExtMessages = ctx.externalMessages
    .filter((m) => m.batchStatus === 'PENDING')
    .slice()
    .reverse();

  const newChatInput = (options?.pastedChatText || '').trim();
  const hasNewEventInput = Boolean(newChatInput || pendingExtMessages.length > 0);
  const activeInteractiveChannel =
    options?.channelHint === 'LINE_GROUP' || options?.channelHint === 'WHATSAPP_COEX'
      ? options.channelHint
      : ctx.boundChannels.find(
          (ch) => ch.platform === 'LINE_GROUP' || ch.platform === 'WHATSAPP_COEX'
        )?.platform ?? null;
  const allowExternalReplyStep = Boolean(activeInteractiveChannel);

  // Layer 3 (Clean Active Playbook) + Layer 4 (Dynamic Few-Shot Examples) loaded in parallel
  const scopeKeys: string[] = ['GLOBAL'];
  if (deal.companyId) scopeKeys.push(`COMPANY:${deal.companyId}`);
  const ownerDeptIds = deal.owner?.departments?.map((d) => d.id) ?? [];
  for (const deptId of ownerDeptIds) {
    scopeKeys.push(`DEPT:${deptId}`);
  }

  const [learnedRules, dynamicFewShotBlock] = await Promise.all([
    prisma.agentLearningRule.findMany({
      where: {
        scopeKey: { in: scopeKeys },
        status: 'ACTIVE',
      },
      orderBy: [{ isPinned: 'desc' }, { lastUsedAt: 'desc' }],
      take: 40,
    }),
    fetchDynamicFewShotPromptBlock({
      companyId: deal.companyId,
      dealType: deal.type,
      hasInteractiveChat: allowExternalReplyStep,
      hasNewEventInput,
    }).catch(() => ''),
  ]);

  const { positiveRules, negativeRules } = selectActivePlaybookRulesForPrompt(
    learnedRules.map((r) => ({
      ...r,
      category: r.category as AiLearningRuleCategory,
      status: r.status as AiLearningRuleStatus,
    })),
    { maxPositive: 12, maxNegative: 6 }
  );

  const activeRules = [...positiveRules, ...negativeRules];

  const stageListText = stages
    .map((s) => `- id="${s.id}" name="${s.name}" (order=${s.order})`)
    .join('\n');

  const positiveRulesText =
    positiveRules.length === 0
      ? 'ยังไม่มีกฎเพิ่มเติม'
      : positiveRules
          .map(
            (r) =>
              `- [${r.scopeKey}/${r.category}${r.isPinned ? ' PINNED' : ''}] ${r.instructionText}`
          )
          .join('\n');

  const negativeRulesText =
    negativeRules.length === 0
      ? 'ยังไม่มีรายการที่ทีมปฏิเสธ'
      : negativeRules
          .map(
            (r) =>
              `- [ห้ามทำซ้ำ · ${r.category} · ถูกปฏิเสธ ${r.rejectCount} ครั้ง] ${r.instructionText}`
          )
          .join('\n');

  const rulesText = [
    `กฎ Playbook ที่ผ่านการคัดกรองและยืนยันแล้ว (ต้องทำตาม):\n${positiveRulesText}`,
    `สิ่งที่ทีมเคยปฏิเสธ/ห้ามทำซ้ำ:\n${negativeRulesText}`,
    dynamicFewShotBlock,
  ]
    .filter(Boolean)
    .join('\n\n');

  // Rolling Merge: if an unapproved PENDING plan already exists on this deal,
  // carry forward its sourceMessageIds so earlier unapproved topics are NEVER lost
  // when the customer changes topic or follows up over multiple days before approval.
  const existingPendingPlan = await prisma.agentActionPlan.findFirst({
    where: { opportunityId: dealId, status: 'PENDING' },
    orderBy: { createdAt: 'desc' },
    select: {
      id: true,
      sourceMessageIds: true,
      summaryHeadline: true,
      createdAt: true,
    },
  });

  const priorUnapprovedIds = (existingPendingPlan?.sourceMessageIds || []).filter(Boolean);
  const priorUnapprovedRows =
    priorUnapprovedIds.length > 0
      ? await prisma.externalMessage.findMany({
          where: { id: { in: priorUnapprovedIds } },
          orderBy: { occurredAt: 'asc' },
          take: 25,
          select: {
            id: true,
            threadId: true,
            senderType: true,
            senderDisplayName: true,
            textContent: true,
            transcriptOrOcr: true,
            occurredAt: true,
            thread: { select: { platform: true } },
          },
        })
      : [];

  const mergedById = new Map<
    string,
    {
      id: string;
      threadId: string;
      platform: AiChannelPlatform;
      senderType: string;
      senderDisplayName: string | null;
      textContent: string | null;
      transcriptOrOcr: string | null;
      occurredAt: Date;
    }
  >();

  for (const row of priorUnapprovedRows) {
    mergedById.set(row.id, {
      id: row.id,
      threadId: row.threadId,
      platform: row.thread.platform as AiChannelPlatform,
      senderType: row.senderType,
      senderDisplayName: row.senderDisplayName,
      textContent: row.textContent,
      transcriptOrOcr: row.transcriptOrOcr,
      occurredAt: row.occurredAt,
    });
  }
  for (const m of pendingExtMessages) {
    mergedById.set(m.id, {
      id: m.id,
      threadId: m.threadId,
      platform: m.platform,
      senderType: m.senderType,
      senderDisplayName: m.senderDisplayName,
      textContent: m.textContent,
      transcriptOrOcr: m.transcriptOrOcr,
      occurredAt: m.occurredAt,
    });
  }

  const rollingWindowMessages = Array.from(mergedById.values())
    .sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime())
    .slice(-35);

  const newPendingMessageIds = pendingExtMessages.map((m) => m.id);
  const explicitSourceIds = options?.sourceMessageIds ?? [];
  const effectiveSourceMessageIds = Array.from(
    new Set([
      ...rollingWindowMessages.map((m) => m.id),
      ...explicitSourceIds,
    ])
  );
  const isRollingMergeUpdate = Boolean(
    existingPendingPlan && (newPendingMessageIds.length > 0 || newChatInput)
  );

  const sourcePreviews: AiSourcePreviewItem[] =
    options?.sourcePreviews && options.sourcePreviews.length > 0 && !isRollingMergeUpdate
      ? options.sourcePreviews
      : newChatInput && rollingWindowMessages.length === 0
      ? [
          {
            senderType: 'CUSTOMER',
            senderName: deal.company?.displayName || deal.company?.name || 'Customer',
            text: newChatInput.slice(0, 1200),
            occurredAt: new Date().toISOString(),
            platform: options?.channelHint ?? 'MANUAL',
          },
        ]
      : rollingWindowMessages.slice(-12).map((m) => ({
          id: m.id,
          senderType:
            m.senderType === 'STAFF' || m.senderType === 'SYSTEM' ? m.senderType : 'CUSTOMER',
          senderName: m.senderDisplayName || 'Customer',
          text: [m.textContent, m.transcriptOrOcr ? `(OCR/PDF: ${m.transcriptOrOcr})` : '']
            .filter(Boolean)
            .join(' ')
            .slice(0, 600),
          occurredAt: m.occurredAt.toISOString(),
          platform: m.platform,
        }));

  const resolvedThreadId =
    options?.threadId ??
    rollingWindowMessages[rollingWindowMessages.length - 1]?.threadId ??
    ctx.boundChannels[0]?.id ??
    null;

  const canSuggestStageMove = !isNonRevenueGeneralTask(deal.type, deal.stage?.name);

  const formattedContext = formatDealContextForPrompt(ctx);

  const systemInstruction = `คุณคือ "SB Interlab AI Sales & Coordination Agent" ผู้ช่วยทำงานแทนทีมงานและทีมขายของโรงงาน OEM/ODM เครื่องสำอางและสกินแคร์ (SB Interlab)
หน้าที่ของคุณคืออ่านบริบทจริงทั้งหมดของการ์ด แล้วเสนอเฉพาะขั้นตอนที่จำเป็นจริงและไม่ซ้ำซ้อนกัน (1 ขั้นตอนที่ตรงจุด ดีกว่า 4 ขั้นตอนที่ซ้ำกัน) ให้คนตรวจสอบและกด Approve ใน 1 คลิก

กฎเหล็ก (ห้ามละเมิดเด็ดขาด):
1. ยึดข้อเท็จจริงจากข้อมูลที่ให้เท่านั้น ห้ามแต่งราคา ตัวเลข เบอร์โทร จำนวนลัง หรือวันส่งมอบเอง
2. กฎกรองข้อความขยะ & การแยกโปรเจกต์ของลูกค้ารายเดียวกัน (Noise & Project-Scope Gate):
   - หากข้อความใหม่ที่เข้ามาเป็นเพียงการคุยเล่น ทักทาย ตอบรับสั้นๆ ("ครับ", "ขอบคุณครับ", "โอเค", "555") หรือไม่เกี่ยวข้องกับความคืบหน้าของดีลนี้เลย ให้ส่ง shouldSkipPlan = true พร้อม skipReason และส่ง null ในฟิลด์ action ทุกตัว (ห้ามปั้น Activity แห้งๆ ลงการ์ดเด็ดขาด!)
   - ตรวจสอบหัวข้องานและ "AI Summary ล่าสุดของการ์ดนี้" รวมถึงรายชื่อโปรเจกต์อื่นของลูกค้ารายเดียวกัน: หากลูกค้ารายนี้มีหลายโปรเจกต์เปิดอยู่ ให้คัดกรองเฉพาะข้อความที่เกี่ยวกับโปรเจกต์ของการ์ดนี้เท่านั้น (ห้ามนำแชทของโปรเจกต์อื่นมาปนลงการ์ดนี้ ถ้าแชทใหม่พูดถึงโปรเจกต์อื่นทั้งหมดให้ส่ง shouldSkipPlan = true)
   - ห้ามสร้าง Step ซ้ำซ้อนกัน (โดยเฉพาะห้ามเขียนข้อความเดียวกันซ้ำทั้งใน humanAdvice และ todoContent!)
3. กฎ Activity Log (activitySummary):
   ${
     hasNewEventInput
       ? `- มีแชท/ไฟล์/ข้อความใหม่ที่มีสาระเชิงธุรกิจเข้ามา: ให้สรุปความคืบหน้าจริงลง activitySummary (PROGRESS_27H เมื่อมีความคืบหน้าจริง หรือ OUTREACH_27H เมื่อเป็นการติดตาม) โดยระบุสาระสำคัญ (สินค้า/ราคา/เงื่อนไข/คำขอ) ไม่ใช่เขียนแค่ว่า "มีการส่งไฟล์เข้ามา"`
       : `- ไม่มีแชทหรือเหตุการณ์ใหม่เข้ามา (เป็นการตรวจการ์ดเดิม): ต้องส่ง activitySummary = null และ activityGrade = null เสมอ! ห้ามเขียนว่า "การ์ดค้าง X วัน ควรโทรตาม" ลง Activity Log เพราะจะทำให้เหมือนมีการทำงานแล้วทั้งที่ยังไม่ได้ทำ`
   }
4. กฎ Due Date (dueDateIso — วันนี้คือ ${ctx.timing.todayBangkokIso}):
   - ส่ง dueDateIso เฉพาะเมื่อมี "วันนัดหมายหรือกำหนดส่งในอนาคตที่ชัดเจน" ระบุในแชท/บันทึกจริงเท่านั้น (ต้องมากกว่า ${ctx.timing.todayBangkokIso})
   - ห้ามตั้ง Due Date เป็นวันนี้ (${ctx.timing.todayBangkokIso}) เพียงเพราะการ์ดค้างนาน ถ้าไม่มีวันนัดจริงให้ส่ง null เสมอ
5. กฎการย้าย Stage (moveToStageId):
   ${
     canSuggestStageMove
       ? `- การ์ดนี้เป็นงานขาย: เลือก moveToStageId เฉพาะเมื่อสถานการณ์เปลี่ยนขั้นชัดเจนและต้องใช้ id จากรายการ Stages เท่านั้น (ถ้าอยู่ Stage เดิมให้ส่ง null)`
       : `- การ์ดนี้เป็นงานภายใน / General Tasks ที่ไม่เกี่ยวกับยอดเงิน — งานกลุ่มนี้จะจบแค่ใน General Tasks เท่านั้น ห้ามย้ายไป Stage อื่นเด็ดขาด! ต้องส่ง moveToStageId = null เสมอ`
   }
6. ถ้าลูกค้าขอใบเสนอราคาหรือสั่งซื้อสินค้า ให้คัดลอกรายการสินค้าใส่ draftQuotationOrderText (มิฉะนั้นส่ง null)
7. กฎช่องทางสื่อสาร & การแยก AI Action ออกจากคำแนะนำให้ทีม (CRITICAL):
   ${
     allowExternalReplyStep
       ? `- การ์ดนี้ผูกช่องทางแชท "${activeInteractiveChannel}" ไว้: หากมีคำถามจากลูกค้าหรือควรตอบแชทลูกค้า ให้ร่าง suggestedCustomerReply ด้วยภาษาเดียวกับลูกค้า (ไทยหรืออังกฤษ) อย่างสุภาพและมืออาชีพ ห้ามรับปากราคา/วันส่งมอบที่ยังไม่ได้ยืนยัน
   - สำหรับคำแนะนำที่ต้องให้คนทำเองนอกแชท (เช่น โทรสายด่วน/คุยกับโรงงาน) ให้ใส่ใน humanAdvice แยกออกมา (ถ้าไม่มีให้ส่ง humanAdvice = null)`
       : `- การ์ดนี้ไม่ได้ผูกช่องทางแชทลูกค้า (เป็นงานโทรคุย/ประสานงาน/อีเมล) -> AI ทำแทนเองไม่ได้!
     1) ต้องส่ง suggestedCustomerReply = null เสมอ
     2) ให้ใส่คำแนะนำสำหรับคนทำใน humanAdvice (ระบุ recommendedAction, contactRef เช่นเบอร์โทรจริงที่พบในการ์ด, talkingPoints 2-3 ประเด็นที่ควรถาม และ suggestedTodoText 1 บรรทัด)
     3) เมื่อใส่ humanAdvice แล้ว ให้ส่ง todoContent = null เพื่อไม่ให้ซ้ำซ้อนกัน (ผู้ใช้สามารถกดปุ่ม "บันทึกเป็น To-Do" จากกล่องคำแนะนำได้เองใน 1 คลิก)`
   }
8. ปฏิบัติตามทั้ง "กฎที่ทีมสอนและยืนยันแล้ว" และ "สิ่งที่ทีมเคยตัดออก/ปฏิเสธ (ห้ามทำซ้ำ!)" อย่างเคร่งครัด`;

  const rollingTranscript =
    rollingWindowMessages.length > 0
      ? rollingWindowMessages
          .map((m) => {
            const body = [m.textContent, m.transcriptOrOcr ? `(OCR/PDF: ${m.transcriptOrOcr})` : '']
              .filter(Boolean)
              .join(' ')
              .slice(0, 450);
            return `[${m.senderType === 'STAFF' ? 'ทีมงาน' : 'ลูกค้า'}: ${m.senderDisplayName || 'Unknown'}] ${body}`;
          })
          .join('\n')
      : '';

  const incomingBlock = isRollingMergeUpdate
    ? `โหมดผสานแผนต่อเนื่อง (Rolling Merge — มีแผนที่ยังรอ Approve อยู่เดิม: "${existingPendingPlan?.summaryHeadline || ''}"):
ข้อความทั้งหมดตั้งแต่รอบ Approve ล่าสุด (${rollingWindowMessages.length} ข้อความ รวมของเดิมที่ยังไม่ Approve + ข้อความใหม่):
"""
${rollingTranscript || newChatInput.slice(0, 4000)}
"""
กรุณาผสานทุกประเด็นที่เกี่ยวกับการ์ดนี้เข้าด้วยกันใน 1 แผนเดียว (แยกหัวข้อให้ชัดเจน ไม่ให้ประเด็นก่อนหน้าที่ยังรอ Approve ตกหล่น และถ้าลูกค้าทักซ้ำหลายวันโดยไม่มีคนตอบให้สรุปรวมเป็นครั้งเดียวพร้อมยกระดับ riskLevel ตามจริง)`
    : newChatInput
    ? `ข้อความ/บริบทใหม่ที่เพิ่งเข้ามา:\n"""\n${newChatInput.slice(0, 4000)}\n"""`
    : rollingWindowMessages.length > 0
    ? `ข้อความใหม่ที่ยังไม่ได้ประมวลผลจากช่องทางที่เชื่อมต่อ (${rollingWindowMessages.length} ข้อความ):\n"""\n${rollingTranscript}\n"""\nกรุณาวิเคราะห์และสร้างแผนงานจากข้อความใหม่เหล่านี้`
    : 'ยังไม่มีแชทใหม่เข้ามา — กรุณาวิเคราะห์จากบริบทจริงทั้งหมดของการ์ดและระยะเวลาที่ผ่านไป เพื่อเสนอแผนงานถัดไปที่ลงมือทำได้ทันที';

  const prompt = `${formattedContext}

รายการ Pipeline Stages ทั้งหมด:
${stageListText}

ความจำที่ AI เรียนรู้จากทีม (Agent Learning Memory):
${rulesText}

${incomingBlock}

กรุณาส่งแผนงานเป็น JSON ตาม Schema`;

  const adapter = aiGateway.getAdapter('GOOGLE_GEMINI');
  let aiResult;
  try {
    aiResult = await adapter.generateStructured<GeneratedPlanLlmResponse>({
      providerKey: 'GOOGLE_GEMINI',
      modelId: 'gemini-2.5-flash',
      secretKey: apiKey,
      systemInstruction,
      prompt,
      schema: AI_ACTION_PLAN_SCHEMA,
      temperature: 0.2,
      timeoutMs: 25000,
    });
  } catch (err) {
    console.warn('[AI-AGENT] gemini-2.5-flash failed, trying gemini-2.5-flash-lite:', err);
    try {
      aiResult = await adapter.generateStructured<GeneratedPlanLlmResponse>({
        providerKey: 'GOOGLE_GEMINI',
        modelId: 'gemini-2.5-flash-lite',
        secretKey: apiKey,
        systemInstruction,
        prompt,
        schema: AI_ACTION_PLAN_SCHEMA,
        temperature: 0.2,
        timeoutMs: 25000,
      });
    } catch (fallbackErr) {
      const msg = fallbackErr instanceof Error ? fallbackErr.message : 'AI generation failed';
      return { success: false, error: msg };
    }
  }

  const parsed = aiResult.data;
  const appliedRuleIds = activeRules.map((r) => r.id);
  const validStageMap = new Map(stages.map((s) => [s.id, s.name]));

  // Noise & Relevance Gate: silence low-signal chatter/greetings without creating a noisy red plan
  // (When an existing PENDING plan already exists, mark only the newly arrived noisy messages SKIPPED
  //  so the earlier valid pending plan is NEVER wiped out by a casual "thank you" later.)
  if (hasNewEventInput && parsed.shouldSkipPlan) {
    const idsToSkip =
      existingPendingPlan && newPendingMessageIds.length > 0
        ? newPendingMessageIds
        : effectiveSourceMessageIds;
    if (idsToSkip.length > 0) {
      await prisma.externalMessage.updateMany({
        where: { id: { in: idsToSkip } },
        data: { batchStatus: 'SKIPPED', opportunityId: dealId },
      });
    }
    if (!existingPendingPlan) {
      await prisma.opportunity.updateMany({
        where: { id: dealId, hasPendingAiPlan: true },
        data: { hasPendingAiPlan: false },
      });
    }
    return {
      success: false,
      skippedAsNoise: true,
      error:
        (parsed.skipReason || '').trim() ||
        'ข้อความใหม่เป็นเพียงการทักทาย/คุยทั่วไป ไม่มีประเด็นงานที่ต้องสร้างแผน',
    };
  }

  // Build ordered Step 1, 2, 3...
  const stepsToCreate: Array<{
    stepOrder: number;
    actionType: AiActionStepType;
    requiresHumanConfirm: boolean;
    title: string;
    proposedPayloadJson: Prisma.InputJsonValue;
    appliedRuleIds: string[];
  }> = [];

  let order = 1;
  const sourceChannel = options?.channelHint ?? (options?.triggerSource || 'AI_COPILOT');

  // Hard code guard 1: LOG_ACTIVITY is ONLY emitted when a real new chat/call event arrived
  if (hasNewEventInput && parsed.activitySummary && parsed.activitySummary.trim()) {
    stepsToCreate.push({
      stepOrder: order++,
      actionType: 'LOG_ACTIVITY',
      requiresHumanConfirm: true,
      title: 'บันทึกลง Activity Log',
      proposedPayloadJson: {
        summaryText: parsed.activitySummary.trim(),
        grade: parsed.activityGrade === 'OUTREACH_27H' ? 'OUTREACH_27H' : 'PROGRESS_27H',
        sourceChannel,
      },
      appliedRuleIds,
    });
  }

  // Hard code guard 2: SET_DUE_DATE must be a strictly future date (never "today" just because card is stale)
  if (
    parsed.dueDateIso &&
    /^\d{4}-\d{2}-\d{2}$/.test(parsed.dueDateIso.trim()) &&
    parsed.dueDateIso.trim() > ctx.timing.todayBangkokIso
  ) {
    const cleanDate = parsed.dueDateIso.trim();
    stepsToCreate.push({
      stepOrder: order++,
      actionType: 'SET_DUE_DATE',
      requiresHumanConfirm: true,
      title: `ตั้ง Due Date → ${cleanDate}`,
      proposedPayloadJson: {
        dueDateIso: cleanDate,
        reason: (parsed.dueDateReason || parsed.summaryHeadline || 'ติดตามตามนัดหมาย').trim(),
      },
      appliedRuleIds,
    });
  }

  const humanAdvice = parseHumanAdvice(parsed.humanAdvice);

  // Avoid duplicating a To-Do action step when humanAdvice already carries the exact same follow-up task
  if (
    parsed.todoContent &&
    parsed.todoContent.trim() &&
    !isDuplicateAdviceTodo(humanAdvice, parsed.todoContent) &&
    (!humanAdvice || hasNewEventInput)
  ) {
    stepsToCreate.push({
      stepOrder: order++,
      actionType: 'CREATE_TODO',
      requiresHumanConfirm: true,
      title: 'สร้างรายการ To-Do',
      proposedPayloadJson: {
        content: parsed.todoContent.trim(),
        isPinned: false,
      },
      appliedRuleIds,
    });
  }

  // Hard code guard 3: Non-revenue tasks (INTERNAL_TASK / General Tasks) NEVER move stages
  if (
    canSuggestStageMove &&
    parsed.moveToStageId &&
    validStageMap.has(parsed.moveToStageId) &&
    parsed.moveToStageId !== deal.pipelineStageId
  ) {
    const stageName = validStageMap.get(parsed.moveToStageId)!;
    stepsToCreate.push({
      stepOrder: order++,
      actionType: 'MOVE_STAGE',
      requiresHumanConfirm: true,
      title: `ย้ายการ์ด → ${stageName}`,
      proposedPayloadJson: {
        targetStageId: parsed.moveToStageId,
        targetStageName: stageName,
        reason: (parsed.moveToStageReason || '').trim(),
      },
      appliedRuleIds,
    });
  }

  if (parsed.draftQuotationOrderText && parsed.draftQuotationOrderText.trim()) {
    stepsToCreate.push({
      stepOrder: order++,
      actionType: 'DRAFT_QUOTATION',
      requiresHumanConfirm: true,
      title: 'เตรียมข้อมูล Draft Quotation',
      proposedPayloadJson: {
        rawOrderText: parsed.draftQuotationOrderText.trim(),
        summaryNote: 'ดึงรายการสินค้าจากแชทเพื่อสร้างใบเสนอราคา',
      },
      appliedRuleIds,
    });
  }

  if (
    allowExternalReplyStep &&
    parsed.suggestedCustomerReply &&
    parsed.suggestedCustomerReply.trim()
  ) {
    stepsToCreate.push({
      stepOrder: order++,
      actionType: 'SEND_EXTERNAL_REPLY',
      requiresHumanConfirm: true, // HARD-LOCKED: External customer messages always require human confirm
      title: 'ร่างข้อความตอบกลับลูกค้า (ส่งเมื่อกด Approve)',
      proposedPayloadJson: {
        channel: activeInteractiveChannel ?? 'LINE_GROUP',
        replyText: parsed.suggestedCustomerReply.trim(),
        language: parsed.suggestedReplyLanguage || 'TH',
      },
      appliedRuleIds,
    });
  }

  if (stepsToCreate.length === 0 && !humanAdvice) {
    return { success: false, error: 'AI ไม่พบขั้นตอนงานหรือคำแนะนำใหม่ที่ต้องดำเนินการในการ์ดนี้' };
  }

  const nextRiskLevel = parsed.riskLevel === 'NONE' ? null : parsed.riskLevel;

  const createdPlan = await prisma.$transaction(async (tx) => {
    // Supersede older PENDING plans on the same deal so only 1 active card shows at top of Activity
    await tx.agentActionPlan.updateMany({
      where: { opportunityId: dealId, status: 'PENDING' },
      data: { status: 'SUPERSEDED' },
    });

    const plan = await tx.agentActionPlan.create({
      data: {
        opportunityId: dealId,
        threadId: resolvedThreadId,
        triggerSource: options?.triggerSource ?? 'AUTO_CONTEXT_ANALYZE',
        sourceMessageIds: effectiveSourceMessageIds,
        sourcePreviewJson: sourcePreviews as unknown as Prisma.InputJsonValue,
        humanAdviceJson: humanAdvice
          ? (humanAdvice as unknown as Prisma.InputJsonValue)
          : Prisma.JsonNull,
        summaryHeadline: (parsed.summaryHeadline || 'AI เสนอแผนอัปเดตการ์ด').trim().slice(0, 220),
        status: 'PENDING',
        confidence:
          typeof parsed.confidence === 'number'
            ? Math.max(0, Math.min(1, parsed.confidence))
            : 0.85,
        steps: {
          create: stepsToCreate,
        },
      },
      include: {
        decidedBy: { select: { name: true } },
        steps: { orderBy: { stepOrder: 'asc' } },
      },
    });

    if (effectiveSourceMessageIds.length > 0) {
      await tx.externalMessage.updateMany({
        where: { id: { in: effectiveSourceMessageIds } },
        data: { batchStatus: 'PROCESSED', opportunityId: dealId },
      });
    }

    await tx.opportunity.update({
      where: { id: dealId },
      data: {
        aiEnabled: true,
        hasPendingAiPlan: true,
        ...(nextRiskLevel ? { aiRiskLevel: nextRiskLevel } : {}),
      },
    });

    await tx.dealIntelligenceState.upsert({
      where: { opportunityId: dealId },
      update: {
        summaryText: parsed.activitySummary?.trim() || parsed.summaryHeadline,
        riskFlagsJson: (nextRiskLevel ? [nextRiskLevel] : []) as unknown as Prisma.InputJsonValue,
        version: { increment: 1 },
      },
      create: {
        opportunityId: dealId,
        summaryText: parsed.activitySummary?.trim() || parsed.summaryHeadline,
        riskFlagsJson: (nextRiskLevel ? [nextRiskLevel] : []) as unknown as Prisma.InputJsonValue,
      },
    });

    return plan;
  });

  const planDto = serializePlan(createdPlan);
  const triggerSrc = options?.triggerSource ?? 'AUTO_CONTEXT_ANALYZE';
  const recentlyNotifiedExistingPlan = Boolean(
    existingPendingPlan &&
      Date.now() - existingPendingPlan.createdAt.getTime() < 2 * 60 * 60 * 1000
  );
  // LINE Push Quota Protection:
  // Only push Mobile 1-Click Approve LINE Flex on unanswered customer alerts (already gated by
  // working hours, holidays & owner leaves in Watchdog) and never spam-push within 2 hours.
  const shouldNotifyMobileLine =
    triggerSrc === 'WATCHDOG_UNANSWERED' &&
    !recentlyNotifiedExistingPlan &&
    planDto.steps.length > 0;

  runBackgroundJob(async () => {
    try {
      await notifyPrivatePipelineUpdate(dealId, {
        action: 'AI_ACTION_PLAN_UPDATED',
        dealId,
        hasPendingAiPlan: true,
        aiEnabled: true,
        aiRiskLevel: nextRiskLevel,
        plan: planDto,
        actorId: actor.id,
      });

      // Mobile 1-Click Approve via LINE Flex Card when triggered by live WhatsApp / LINE Group message
      if (shouldNotifyMobileLine && isLineMessagingConfigured()) {
        await dispatchMobileLineOneClickApproval({
          dealId,
          dealTopic: deal.topic,
          companyName: deal.company?.displayName || deal.company?.name || null,
          ownerId: deal.ownerId,
          isUnclaimedAiLead: Boolean(deal.owner.isAiSystemUser),
          plan: planDto,
          channelLabel: triggerSrc.startsWith('WHATSAPP') ? 'WhatsApp' : 'LINE กลุ่ม',
        });
      }
    } catch (err) {
      console.error('[AI-AGENT-PLAN-PUSHER-ERROR]', err);
    }
  });

  return { success: true, plan: planDto };
}

/**
 * Sends a Mobile 1-Click Approve Flex Card via LINE OA (@694nilze) to the deal's linked owner
 * (or linked members of aiInboxDepartmentId when the card is an unclaimed AI Agent lead).
 */
async function dispatchMobileLineOneClickApproval(params: {
  dealId: string;
  dealTopic: string;
  companyName: string | null;
  ownerId: string;
  isUnclaimedAiLead: boolean;
  plan: AgentActionPlanDTO;
  channelLabel: string;
}) {
  try {
    let lineUserIds: string[] = [];

    if (params.isUnclaimedAiLead) {
      const opp = await prisma.opportunity.findUnique({
        where: { id: params.dealId },
        select: { aiInboxDepartmentId: true },
      });
      if (opp?.aiInboxDepartmentId) {
        const deptUsers = await prisma.user.findMany({
          where: {
            lineUserId: { not: null },
            lineNotifyEnabled: true,
            isAiSystemUser: false,
            departments: { some: { id: opp.aiInboxDepartmentId } },
          },
          select: { lineUserId: true },
          take: 15,
        });
        lineUserIds = deptUsers
          .map((u) => u.lineUserId)
          .filter((id): id is string => Boolean(id));
      }
    } else {
      const owner = await prisma.user.findUnique({
        where: { id: params.ownerId },
        select: { lineUserId: true, lineNotifyEnabled: true },
      });
      if (owner?.lineUserId && owner.lineNotifyEnabled) {
        lineUserIds = [owner.lineUserId];
      }
    }

    if (lineUserIds.length === 0) return;

    const { appPublicUrl } = getLineConfig();
    const stepPreviews = params.plan.steps.map((s) => {
      const p = s.proposedPayload;
      if (s.actionType === 'SEND_EXTERNAL_REPLY') {
        const ch = p.channel === 'WHATSAPP_COEX' ? 'WhatsApp' : 'LINE กลุ่ม';
        return { label: ch, text: `ตอบลูกค้าว่า "${String(p.replyText || '')}"` };
      }
      if (s.actionType === 'LOG_ACTIVITY') {
        return { label: 'Activity', text: String(p.summaryText || '') };
      }
      if (s.actionType === 'SET_DUE_DATE') {
        return { label: 'Due Date', text: `${String(p.dueDateIso || '')} (${String(p.reason || '')})` };
      }
      if (s.actionType === 'DRAFT_QUOTATION') {
        return { label: 'Quotation', text: String(p.rawOrderText || '') };
      }
      if (s.actionType === 'MOVE_STAGE') {
        return { label: 'Stage', text: `ย้ายไป ${String(p.targetStageName || '')}` };
      }
      return { label: 'To-Do', text: String(p.content || s.title) };
    });

    const latestPreview =
      params.plan.sourcePreviews.length > 0
        ? params.plan.sourcePreviews[params.plan.sourcePreviews.length - 1].text
        : null;

    const flex = buildAiActionPlanFlexMessage({
      planId: params.plan.id,
      opportunityId: params.dealId,
      dealTopic: params.dealTopic,
      companyName: params.companyName,
      channelLabel: params.channelLabel,
      headline: params.plan.summaryHeadline,
      customerPreview: latestPreview,
      stepPreviews,
      isUnclaimedAiLead: params.isUnclaimedAiLead,
      appBaseUrl: appPublicUrl,
    });

    await multicastLineFlex(lineUserIds, flex.altText, flex.contents);
  } catch (err) {
    console.error('[AI-AGENT-LINE-FLEX-ERROR]', err);
  }
}

/**
 * Layer 1 (Clean Telemetry Capture — Zero Prompt Pollution):
 * - Immediately updates trust counters on applied ACTIVE rules (+approve / +edit / +reject).
 * - Tracks internal baseline approval metrics for Auto-Execute eligibility (never injected as prompt prose).
 * - Leaves raw edit diffs & skip/reject signals on AgentActionStep (consolidatedAt = null)
 *   so Layer 4 Dynamic Few-Shot learns immediately and Layer 2 LLM Consolidator distills
 *   reusable, conflict-free Playbook rules without bloating prompts with one-off edits.
 */
async function recordStepLearningFeedback(params: {
  companyId: string | null;
  departmentId: string | null;
  actorId: string;
  actionType: AiActionStepType;
  proposedPayload: AiStepPayload;
  finalPayload: AiStepPayload | null;
  approved: boolean;
  wasEdited: boolean;
  appliedRuleIds: string[];
  cancelReasonTag?: string | null;
}) {
  const category = stepTypeToLearningCategory(params.actionType);
  const now = new Date();

  // 1. Update live accuracy counters on ACTIVE rules that participated in this generation
  if (params.appliedRuleIds.length > 0) {
    const validIds = params.appliedRuleIds.slice(0, 12);
    if (params.approved && !params.wasEdited) {
      await prisma.agentLearningRule.updateMany({
        where: { id: { in: validIds }, category, status: 'ACTIVE' },
        data: { approveCount: { increment: 1 }, lastUsedAt: now },
      });
    } else if (params.approved && params.wasEdited) {
      await prisma.agentLearningRule.updateMany({
        where: { id: { in: validIds }, category, status: 'ACTIVE' },
        data: { editCount: { increment: 1 }, lastUsedAt: now },
      });
    } else {
      await prisma.agentLearningRule.updateMany({
        where: { id: { in: validIds }, category, status: 'ACTIVE' },
        data: { rejectCount: { increment: 1 }, lastUsedAt: now },
      });
    }
  }

  // 2. Maintain internal baseline approval trust metric for Auto-Execute readiness (filtered out from prompt prose)
  if (params.approved && !params.wasEdited) {
    const scopeKey = params.companyId
      ? `COMPANY:${params.companyId}`
      : params.departmentId
      ? `DEPT:${params.departmentId}`
      : 'GLOBAL';
    const baselinePattern = normalizeLearningPattern(`baseline ${params.actionType}`);
    const existing = await prisma.agentLearningRule.findUnique({
      where: {
        scopeKey_category_normalizedPattern: {
          scopeKey,
          category,
          normalizedPattern: baselinePattern,
        },
      },
    });
    const exampleText = extractPrimaryStepPayloadText(params.proposedPayload).slice(0, 180);
    if (existing) {
      const prevExamples = parseRawExamples(existing.rawExamples);
      const nextExamples =
        exampleText && !prevExamples.includes(exampleText)
          ? [exampleText, ...prevExamples].slice(0, 5)
          : prevExamples;
      await prisma.agentLearningRule.update({
        where: { id: existing.id },
        data: {
          approveCount: { increment: 1 },
          rawExamples: nextExamples as unknown as Prisma.InputJsonValue,
          lastUsedAt: now,
        },
      });
    } else {
      await prisma.agentLearningRule.create({
        data: {
          scopeKey,
          companyId: params.companyId,
          departmentId: params.companyId ? null : params.departmentId,
          category,
          status: 'ACTIVE',
          normalizedPattern: baselinePattern,
          instructionText: `สถิติความแม่นยำพื้นฐานของ ${params.actionType} (Internal Telemetry)`,
          rawExamples: (exampleText ? [exampleText] : []) as unknown as Prisma.InputJsonValue,
          approveCount: 1,
          editCount: 0,
          rejectCount: 0,
          createdById: params.actorId,
          lastUsedAt: now,
        },
      });
    }
  }
}

/**
 * Approves selected steps of a PENDING AgentActionPlan atomically:
 * - Optimistic status lock (PENDING -> EXECUTING) prevents double execution
 * - Auto-Claims deal from AI Agent virtual owner if currently unclaimed
 * - Executes each approved internal step & records verified external reply confirmation
 * - Records implicit self-learning scores (+2 / +1 diff / -2)
 */
export async function approveAiActionPlanForActor(
  actor: PipelineActor,
  input: {
    planId: string;
    decisions: AgentStepDecisionInput[];
  }
): Promise<{
  success: boolean;
  claimedFromAi?: boolean;
  approvedCount?: number;
  skippedCount?: number;
  createdActivityLog?: unknown;
  updatedDeal?: unknown;
  error?: string;
}> {
  const existingPlan = await prisma.agentActionPlan.findUnique({
    where: { id: input.planId },
    include: {
      steps: { orderBy: { stepOrder: 'asc' } },
      opportunity: {
        select: {
          id: true,
          topic: true,
          ownerId: true,
          companyId: true,
          dueDate: true,
          pipelineStageId: true,
          aiInboxDepartmentId: true,
          owner: { select: { id: true, name: true, isAiSystemUser: true } },
        },
      },
    },
  });

  if (!existingPlan) {
    return { success: false, error: 'ไม่พบแผนงาน AI นี้' };
  }

  // Atomic idempotency claim lock: PENDING -> EXECUTING
  const lockRes = await prisma.agentActionPlan.updateMany({
    where: { id: input.planId, status: 'PENDING' },
    data: { status: 'EXECUTING' },
  });
  if (lockRes.count === 0) {
    return { success: false, error: 'แผนงานนี้ถูกดำเนินการไปแล้วโดยผู้ใช้งานอื่น' };
  }

  const deal = existingPlan.opportunity;
  const dealId = deal.id;
  const decisionByStepId = new Map(input.decisions.map((d) => [d.stepId, d]));
  const primaryDeptId = actor.departmentIds?.[0] ?? deal.aiInboxDepartmentId ?? null;

  let claimedFromAi = false;
  let approvedCount = 0;
  let skippedCount = 0;
  let createdActivityLog: unknown = null;
  let createdNote: unknown = null;
  let boardDealChanged = false;

  try {
    // 1. Auto-claim if card is currently held by virtual AI Agent owner
    if (deal.owner?.isAiSystemUser) {
      const claimRes = await prisma.opportunity.updateMany({
        where: { id: dealId, ownerId: deal.ownerId },
        data: { ownerId: actor.id, aiInboxDepartmentId: null },
      });
      if (claimRes.count > 0) {
        claimedFromAi = true;
        boardDealChanged = true;
        await prisma.activityLog.create({
          data: {
            opportunityId: dealId,
            userId: actor.id,
            type: 'SYSTEM_UPDATE',
            content: `Ownership claimed from AI Agent by ${actor.name || 'User'}`,
          },
        });
        invalidateOpportunityReadAccess(dealId);
        invalidatePipelineRecipientCache(dealId);
      }
    }

    // 2. Execute each step in stepOrder
    for (const step of existingPlan.steps) {
      const decision = decisionByStepId.get(step.id);
      const isApproved = decision ? decision.approved : false;
      const proposed = parseJsonObject(step.proposedPayloadJson);
      const edited = decision?.editedPayload ? parseJsonObject(decision.editedPayload) : null;
      const wasEdited = Boolean(
        isApproved && edited && JSON.stringify(edited) !== JSON.stringify(proposed)
      );
      const finalPayload = isApproved ? (edited ?? proposed) : null;
      const score = computeStepFeedbackScore(isApproved, wasEdited);

      if (!isApproved) {
        skippedCount += 1;
        await prisma.agentActionStep.update({
          where: { id: step.id },
          data: {
            status: 'SKIPPED',
            feedbackScore: score,
          },
        });
        await recordStepLearningFeedback({
          companyId: deal.companyId,
          departmentId: primaryDeptId,
          actorId: actor.id,
          actionType: step.actionType as AiActionStepType,
          proposedPayload: proposed,
          finalPayload: null,
          approved: false,
          wasEdited: false,
          appliedRuleIds: step.appliedRuleIds || [],
        });
        continue;
      }

      let executedResult: Record<string, unknown> = { ok: true };
      let stepError: string | null = null;

      try {
        switch (step.actionType) {
          case 'LOG_ACTIVITY': {
            const summaryText = String(finalPayload?.summaryText || '').trim();
            const grade =
              finalPayload?.grade === 'OUTREACH_27H' ? 'OUTREACH_27H' : 'PROGRESS_27H';
            const sourceTag =
              typeof finalPayload?.sourceChannel === 'string'
                ? finalPayload.sourceChannel
                : existingPlan.triggerSource;
            if (summaryText) {
              const content = buildAiVerifiedActivityContent({
                summaryText,
                grade,
                sourceTag,
              });
              const log = await prisma.activityLog.create({
                data: {
                  opportunityId: dealId,
                  userId: actor.id,
                  type: 'COMMENT',
                  content,
                },
                include: { user: true },
              });
              createdActivityLog = { ...log, replies: [] };
              // Clear fulfilled Due Date if applicable (matching addActivityLogForActor)
              if (deal.dueDate && isDueDateFulfilled(deal.dueDate, log.createdAt)) {
                await prisma.opportunity.updateMany({
                  where: { id: dealId, dueDate: deal.dueDate },
                  data: { dueDate: null },
                });
                boardDealChanged = true;
              }
              executedResult = { activityLogId: log.id, grade };
            }
            break;
          }

          case 'SET_DUE_DATE': {
            const rawDate = String(finalPayload?.dueDateIso || '').trim();
            const reason = String(finalPayload?.reason || 'AI Approved Due Date').trim();
            const parsedDate = parseDueDateString(rawDate);
            if (parsedDate) {
              await prisma.opportunity.update({
                where: { id: dealId },
                data: { dueDate: parsedDate },
              });
              const formattedDisplay = formatBangkokDueDateDisplay(parsedDate);
              const dueLog = await prisma.activityLog.create({
                data: {
                  opportunityId: dealId,
                  userId: actor.id,
                  type: 'COMMENT',
                  content: `[DUE DATE: ${formattedDisplay}]\nReason: [PROGRESS_VERIFIED] ${reason}`,
                },
                include: { user: true },
              });
              if (!createdActivityLog) {
                createdActivityLog = { ...dueLog, replies: [] };
              }
              boardDealChanged = true;
              executedResult = { dueDate: parsedDate.toISOString(), dueLogId: dueLog.id };
            }
            break;
          }

          case 'CREATE_TODO': {
            const todoText = String(finalPayload?.content || '').trim();
            if (todoText) {
              const note = await prisma.note.create({
                data: {
                  opportunityId: dealId,
                  authorId: actor.id,
                  content: todoText,
                  isPinned: Boolean(finalPayload?.isPinned),
                  isCompleted: false,
                },
              });
              createdNote = note;
              executedResult = { noteId: note.id };
            }
            break;
          }

          case 'MOVE_STAGE': {
            const targetStageId = String(finalPayload?.targetStageId || '').trim();
            if (targetStageId) {
              const stageExists = await prisma.pipelineStage.findUnique({
                where: { id: targetStageId },
                select: { id: true, name: true },
              });
              if (stageExists) {
                await prisma.opportunity.update({
                  where: { id: dealId },
                  data: { pipelineStageId: stageExists.id },
                });
                await prisma.activityLog.create({
                  data: {
                    opportunityId: dealId,
                    userId: actor.id,
                    type: 'SYSTEM_UPDATE',
                    content: `Stage moved to "${stageExists.name}" (AI Plan approved by ${actor.name || 'User'})`,
                  },
                });
                boardDealChanged = true;
                executedResult = { stageId: stageExists.id, stageName: stageExists.name };
              }
            }
            break;
          }

          case 'DRAFT_QUOTATION': {
            const rawOrderText = String(finalPayload?.rawOrderText || '').trim();
            if (rawOrderText) {
              const note = await prisma.note.create({
                data: {
                  opportunityId: dealId,
                  authorId: actor.id,
                  content: `[AI Quote Order Draft]\n${rawOrderText}`,
                  isPinned: true,
                  isCompleted: false,
                },
              });
              if (!createdNote) createdNote = note;
              executedResult = { draftNoteId: note.id };
            }
            break;
          }

          case 'SEND_EXTERNAL_REPLY': {
            const replyText = String(finalPayload?.replyText || '').trim();
            const channel = String(finalPayload?.channel || 'LINE_GROUP');
            let deliveryStatus = 'CONFIRMED_COPY_READY';
            let deliveryError: string | undefined;

            if (replyText) {
              const targetThread = existingPlan.threadId
                ? await prisma.channelThread.findUnique({
                    where: { id: existingPlan.threadId },
                    select: { id: true, platform: true, externalThreadId: true, phoneE164: true, status: true },
                  })
                : await prisma.channelThread.findFirst({
                    where: {
                      pinnedOpportunityId: dealId,
                      platform: channel === 'WHATSAPP_COEX' ? 'WHATSAPP_COEX' : 'LINE_GROUP',
                      status: 'ACTIVE',
                    },
                    select: { id: true, platform: true, externalThreadId: true, phoneE164: true, status: true },
                  });

              if (
                targetThread &&
                targetThread.status === 'ACTIVE' &&
                targetThread.platform === 'LINE_GROUP'
              ) {
                const pushRes = await pushLineText(targetThread.externalThreadId, replyText);
                if (pushRes.ok) {
                  deliveryStatus = 'SENT_VIA_LINE_GROUP';
                  const nowTs = new Date();
                  await prisma.externalMessage.create({
                    data: {
                      threadId: targetThread.id,
                      externalMessageId: `crm_push_${step.id}_${Date.now()}`,
                      direction: 'OUTBOUND_CRM',
                      senderType: 'STAFF',
                      senderUserId: actor.id,
                      senderDisplayName: actor.name || 'Sales',
                      messageType: 'TEXT',
                      textContent: replyText,
                      opportunityId: dealId,
                      batchStatus: 'PROCESSED',
                      occurredAt: nowTs,
                    },
                  });
                  await prisma.channelThread.update({
                    where: { id: targetThread.id },
                    data: { lastMessageAt: nowTs, lastStaffMessageAt: nowTs },
                  });
                } else {
                  deliveryStatus = 'DELIVERY_FAILED';
                  deliveryError = pushRes.error;
                }
              } else if (targetThread && targetThread.platform === 'WHATSAPP_COEX') {
                const targetPhone = targetThread.phoneE164 || targetThread.externalThreadId;
                const waRes = await sendWhatsAppTextMessage(targetPhone, replyText);
                if (waRes.ok) {
                  deliveryStatus = 'SENT_VIA_WHATSAPP';
                  const nowTs = new Date();
                  await prisma.externalMessage.create({
                    data: {
                      threadId: targetThread.id,
                      externalMessageId: waRes.messageId || `crm_wa_${step.id}_${Date.now()}`,
                      direction: 'OUTBOUND_CRM',
                      senderType: 'STAFF',
                      senderUserId: actor.id,
                      senderDisplayName: actor.name || 'Sales',
                      messageType: 'TEXT',
                      textContent: replyText,
                      opportunityId: dealId,
                      batchStatus: 'PROCESSED',
                      occurredAt: nowTs,
                    },
                  });
                  await prisma.channelThread.update({
                    where: { id: targetThread.id },
                    data: { lastMessageAt: nowTs, lastStaffMessageAt: nowTs },
                  });
                } else {
                  deliveryStatus = 'CONFIRMED_COPY_READY';
                  deliveryError = waRes.error;
                }
              }
            }

            executedResult = {
              deliveryStatus,
              ...(deliveryError ? { deliveryError } : {}),
              channel,
              replyText,
              confirmedById: actor.id,
              confirmedAt: new Date().toISOString(),
            };
            break;
          }

          default:
            break;
        }
      } catch (stepErr) {
        stepError = stepErr instanceof Error ? stepErr.message : 'Step execution failed';
      }

      approvedCount += 1;
      await prisma.agentActionStep.update({
        where: { id: step.id },
        data: {
          status: stepError ? 'FAILED' : wasEdited ? 'EDITED_APPROVED' : 'APPROVED',
          finalPayloadJson: finalPayload as unknown as Prisma.InputJsonValue,
          feedbackScore: score,
          executedResultJson: executedResult as unknown as Prisma.InputJsonValue,
          errorMessage: stepError,
        },
      });

      await recordStepLearningFeedback({
        companyId: deal.companyId,
        departmentId: primaryDeptId,
        actorId: actor.id,
        actionType: step.actionType as AiActionStepType,
        proposedPayload: proposed,
        finalPayload,
        approved: true,
        wasEdited,
        appliedRuleIds: step.appliedRuleIds || [],
      });
    }

    const finalPlanStatus: AiActionPlanStatus =
      approvedCount === 0
        ? 'CANCELLED'
        : skippedCount > 0
        ? 'PARTIALLY_APPROVED'
        : 'APPROVED';

    await prisma.agentActionPlan.update({
      where: { id: input.planId },
      data: {
        status: finalPlanStatus,
        decidedById: actor.id,
        decidedAt: new Date(),
      },
    });

    const remainingPending = await prisma.agentActionPlan.count({
      where: { opportunityId: dealId, status: 'PENDING' },
    });

    const updatedDeal = await prisma.opportunity.update({
      where: { id: dealId },
      data: {
        hasPendingAiPlan: remainingPending > 0,
      },
      select: pipelineCardSelect,
    });

    runBackgroundJob(async () => {
      try {
        await notifyPrivatePipelineUpdate(dealId, {
          action: 'AI_ACTION_PLAN_UPDATED',
          dealId,
          hasPendingAiPlan: remainingPending > 0,
          plan: null,
          actorId: actor.id,
        });
        if (createdActivityLog) {
          await notifyPrivatePipelineUpdate(dealId, {
            action: 'ACTIVITY_ADDED',
            dealId,
            activityLog: createdActivityLog,
          });
        }
        if (createdNote) {
          await notifyPrivatePipelineUpdate(dealId, {
            action: 'NOTE_ADDED',
            dealId,
            note: createdNote,
          });
        }
        if (boardDealChanged || remainingPending === 0) {
          await notifyPrivatePipelineUpdate(dealId, {
            action: 'OPPORTUNITY_UPDATED',
            deal: updatedDeal,
            dealId,
            revision: updatedDeal.updatedAt ? new Date(updatedDeal.updatedAt).getTime() : Date.now(),
          });
        }
        void dispatchDashboardInvalidation({ resources: ['leaderboard'] }).catch(() => {});
      } catch (err) {
        console.error('[AI-AGENT-APPROVE-PUSHER-ERROR]', err);
      }
    });

    return {
      success: true,
      claimedFromAi,
      approvedCount,
      skippedCount,
      createdActivityLog,
      updatedDeal,
    };
  } catch (err) {
    // Revert lock to PENDING if unexpected crash occurred before completion
    await prisma.agentActionPlan
      .updateMany({
        where: { id: input.planId, status: 'EXECUTING' },
        data: { status: 'PENDING' },
      })
      .catch(() => {});
    const msg = err instanceof Error ? err.message : 'Failed to execute AI Action Plan';
    return { success: false, error: msg };
  }
}

/**
 * Cancels a PENDING AgentActionPlan and records -2 rejection feedback into AgentLearningRule.
 */
export async function cancelAiActionPlanForActor(
  actor: PipelineActor,
  input: {
    planId: string;
    cancelReasonTag?: AiCancelReasonTag;
    feedbackNote?: string;
  }
): Promise<{ success: boolean; error?: string }> {
  const existingPlan = await prisma.agentActionPlan.findUnique({
    where: { id: input.planId },
    include: {
      steps: true,
      opportunity: { select: { id: true, companyId: true, aiInboxDepartmentId: true } },
    },
  });

  if (!existingPlan) {
    return { success: false, error: 'ไม่พบแผนงาน AI นี้' };
  }

  const updateRes = await prisma.agentActionPlan.updateMany({
    where: { id: input.planId, status: 'PENDING' },
    data: {
      status: 'CANCELLED',
      decidedById: actor.id,
      decidedAt: new Date(),
      cancelReasonTag: input.cancelReasonTag ?? null,
    },
  });

  if (updateRes.count === 0) {
    return { success: false, error: 'แผนงานนี้ถูกจัดการไปแล้ว' };
  }

  await prisma.agentActionStep.updateMany({
    where: { planId: input.planId },
    data: { status: 'REJECTED', feedbackScore: -2 },
  });

  const dealId = existingPlan.opportunity.id;
  const primaryDeptId = actor.departmentIds?.[0] ?? existingPlan.opportunity.aiInboxDepartmentId ?? null;

  for (const step of existingPlan.steps) {
    await recordStepLearningFeedback({
      companyId: existingPlan.opportunity.companyId,
      departmentId: primaryDeptId,
      actorId: actor.id,
      actionType: step.actionType as AiActionStepType,
      proposedPayload: parseJsonObject(step.proposedPayloadJson),
      finalPayload: null,
      approved: false,
      wasEdited: false,
      appliedRuleIds: step.appliedRuleIds || [],
      cancelReasonTag: input.cancelReasonTag ?? 'OTHER',
    });
  }

  // If this was an Advice-only card (0 action steps) and user explicitly rejected/disliked it, record -2 negative learning
  if (
    existingPlan.steps.length === 0 &&
    existingPlan.humanAdviceJson &&
    (input.cancelReasonTag && input.cancelReasonTag !== 'OTHER' || (input.feedbackNote || '').trim().length > 0)
  ) {
    const advice = parseHumanAdvice(existingPlan.humanAdviceJson);
    if (advice) {
      await recordStepLearningFeedback({
        companyId: existingPlan.opportunity.companyId,
        departmentId: primaryDeptId,
        actorId: actor.id,
        actionType: 'CREATE_TODO',
        proposedPayload: { content: advice.recommendedAction },
        finalPayload: null,
        approved: false,
        wasEdited: false,
        appliedRuleIds: [],
        cancelReasonTag: input.cancelReasonTag ?? 'UNNECESSARY_STEP',
      });
    }
  }

  // Explicit 1-line teaching note on cancel:
  // Admin/Management -> ACTIVE immediately; Sales (GENERAL) -> PROPOSED queue to prevent accidental rule conflicts
  const cleanFeedbackNote = (input.feedbackNote || '').trim();
  if (cleanFeedbackNote.length >= 4) {
    const notePattern = normalizeLearningPattern(`feedback ${cleanFeedbackNote.slice(0, 70)}`);
    const scopeKey = existingPlan.opportunity.companyId
      ? `COMPANY:${existingPlan.opportunity.companyId}`
      : 'GLOBAL';
    const noteCategory: AiLearningRuleCategory =
      cleanFeedbackNote.toLowerCase().includes('stage') || cleanFeedbackNote.includes('ย้าย')
        ? 'STAGE_RULE'
        : cleanFeedbackNote.toLowerCase().includes('due') || cleanFeedbackNote.includes('วัน')
        ? 'DUE_DATE_RULE'
        : cleanFeedbackNote.includes('ตอบ') || cleanFeedbackNote.toLowerCase().includes('reply')
        ? 'REPLY_STYLE'
        : 'ACTIVITY_SUMMARY';
    const isManagerOrAdmin = actor.role === 'ADMIN' || actor.role === 'MANAGEMENT';
    const nowTs = new Date();

    await prisma.agentLearningRule.upsert({
      where: {
        scopeKey_category_normalizedPattern: {
          scopeKey,
          category: noteCategory,
          normalizedPattern: notePattern || 'feedback_custom',
        },
      },
      update: {
        instructionText: cleanFeedbackNote,
        status: isManagerOrAdmin ? 'ACTIVE' : 'PROPOSED',
        isPinned: isManagerOrAdmin,
        sourceSummary: isManagerOrAdmin
          ? 'คำสั่งสอนตรงจากผู้ดูแลขณะปิดแผนงาน AI'
          : `คำแนะนำจากทีมขาย (${actor.name || 'Sales'}) — รออนุมัติเข้า Playbook`,
        reviewedById: isManagerOrAdmin ? actor.id : null,
        reviewedAt: isManagerOrAdmin ? nowTs : null,
        lastUsedAt: nowTs,
      },
      create: {
        scopeKey,
        companyId: existingPlan.opportunity.companyId,
        category: noteCategory,
        status: isManagerOrAdmin ? 'ACTIVE' : 'PROPOSED',
        normalizedPattern: notePattern || 'feedback_custom',
        instructionText: cleanFeedbackNote,
        sourceSummary: isManagerOrAdmin
          ? 'คำสั่งสอนตรงจากผู้ดูแลขณะปิดแผนงาน AI'
          : `คำแนะนำจากทีมขาย (${actor.name || 'Sales'}) — รออนุมัติเข้า Playbook`,
        rawExamples: [cleanFeedbackNote] as unknown as Prisma.InputJsonValue,
        isPinned: isManagerOrAdmin,
        approveCount: isManagerOrAdmin ? 1 : 0,
        createdById: actor.id,
        reviewedById: isManagerOrAdmin ? actor.id : null,
        reviewedAt: isManagerOrAdmin ? nowTs : null,
      },
    });
  }

  const remainingPending = await prisma.agentActionPlan.count({
    where: { opportunityId: dealId, status: 'PENDING' },
  });

  const updatedState = await prisma.opportunity.update({
    where: { id: dealId },
    data: { hasPendingAiPlan: remainingPending > 0 },
    select: leanOpportunityAiStateSelect,
  });

  runBackgroundJob(async () => {
    try {
      await notifyPrivatePipelineUpdate(dealId, {
        action: 'AI_ACTION_PLAN_UPDATED',
        dealId,
        hasPendingAiPlan: remainingPending > 0,
        plan: null,
        actorId: actor.id,
      });
      await notifyPrivatePipelineUpdate(dealId, {
        action: 'OPPORTUNITY_UPDATED',
        deal: updatedState,
        dealId,
        revision: updatedState.updatedAt ? new Date(updatedState.updatedAt).getTime() : Date.now(),
      });
    } catch (err) {
      console.error('[AI-AGENT-CANCEL-PUSHER-ERROR]', err);
    }
  });

  return { success: true };
}

/**
 * Converts a PENDING plan's humanAdvice into a real To-Do Note in 1 click,
 * marks the plan APPROVED, and clears the red pending border on the card.
 */
export async function saveAiAdviceAsTodoForActor(
  actor: PipelineActor,
  planId: string
): Promise<{ success: boolean; createdNote?: unknown; error?: string }> {
  const plan = await prisma.agentActionPlan.findUnique({
    where: { id: planId },
    select: {
      id: true,
      opportunityId: true,
      status: true,
      humanAdviceJson: true,
      summaryHeadline: true,
      opportunity: { select: { companyId: true, aiInboxDepartmentId: true } },
    },
  });

  if (!plan || plan.status !== 'PENDING') {
    return { success: false, error: 'คำแนะนำนี้ถูกจัดการไปแล้ว' };
  }

  const advice = parseHumanAdvice(plan.humanAdviceJson);
  if (!advice) {
    return { success: false, error: 'ไม่พบคำแนะนำสำหรับบันทึกเป็น To-Do' };
  }

  const noteLines = [
    advice.suggestedTodoText ||
      `${advice.recommendedAction}${advice.contactRef ? ` (${advice.contactRef})` : ''}`,
    ...advice.talkingPoints.map((pt, i) => `${i + 1}. ${pt}`),
  ];

  const createdNote = await prisma.note.create({
    data: {
      opportunityId: plan.opportunityId,
      authorId: actor.id,
      content: noteLines.join('\n').trim(),
      isPinned: false,
      isCompleted: false,
    },
  });

  // Record +2 positive learning feedback for accepted AI Advice
  const primaryDeptId = actor.departmentIds?.[0] ?? plan.opportunity.aiInboxDepartmentId ?? null;
  await recordStepLearningFeedback({
    companyId: plan.opportunity.companyId,
    departmentId: primaryDeptId,
    actorId: actor.id,
    actionType: 'CREATE_TODO',
    proposedPayload: { content: advice.recommendedAction },
    finalPayload: { content: advice.recommendedAction },
    approved: true,
    wasEdited: false,
    appliedRuleIds: [],
  });

  await prisma.agentActionPlan.update({
    where: { id: plan.id },
    data: {
      status: 'APPROVED',
      decidedById: actor.id,
      decidedAt: new Date(),
    },
  });

  const remainingPending = await prisma.agentActionPlan.count({
    where: { opportunityId: plan.opportunityId, status: 'PENDING' },
  });

  const updatedState = await prisma.opportunity.update({
    where: { id: plan.opportunityId },
    data: { hasPendingAiPlan: remainingPending > 0 },
    select: leanOpportunityAiStateSelect,
  });

  runBackgroundJob(async () => {
    try {
      await notifyPrivatePipelineUpdate(plan.opportunityId, {
        action: 'NOTE_ADDED',
        dealId: plan.opportunityId,
        note: createdNote,
      });
      await notifyPrivatePipelineUpdate(plan.opportunityId, {
        action: 'AI_ACTION_PLAN_UPDATED',
        dealId: plan.opportunityId,
        hasPendingAiPlan: remainingPending > 0,
        plan: null,
        actorId: actor.id,
      });
      await notifyPrivatePipelineUpdate(plan.opportunityId, {
        action: 'OPPORTUNITY_UPDATED',
        deal: updatedState,
        dealId: plan.opportunityId,
        revision: updatedState.updatedAt ? new Date(updatedState.updatedAt).getTime() : Date.now(),
      });
    } catch (err) {
      console.error('[AI-ADVICE-TODO-PUSHER-ERROR]', err);
    }
  });

  return { success: true, createdNote };
}

/**
 * Records an explicit 👍 (+2) rating on an AI Advice card without forcing To-Do creation.
 */
export async function markAiAdviceHelpfulForActor(
  actor: PipelineActor,
  planId: string
): Promise<{ success: boolean; error?: string }> {
  const plan = await prisma.agentActionPlan.findUnique({
    where: { id: planId },
    select: {
      id: true,
      opportunityId: true,
      status: true,
      humanAdviceJson: true,
      opportunity: { select: { companyId: true, aiInboxDepartmentId: true } },
    },
  });
  if (!plan) return { success: false, error: 'ไม่พบคำแนะนำ AI นี้' };

  const advice = parseHumanAdvice(plan.humanAdviceJson);
  const primaryDeptId = actor.departmentIds?.[0] ?? plan.opportunity.aiInboxDepartmentId ?? null;
  await recordStepLearningFeedback({
    companyId: plan.opportunity.companyId,
    departmentId: primaryDeptId,
    actorId: actor.id,
    actionType: 'CREATE_TODO',
    proposedPayload: { content: advice?.recommendedAction || 'AI Advice' },
    finalPayload: { content: advice?.recommendedAction || 'AI Advice' },
    approved: true,
    wasEdited: false,
    appliedRuleIds: [],
  });
  return { success: true };
}

/**
 * Lists ACTIVE and PROPOSED rules for the AI Agent Memory drawer (Commercial 4-Layer Playbook).
 */
export async function listAgentLearningRulesForActor(params?: {
  companyId?: string | null;
  search?: string;
  includeRetired?: boolean;
}): Promise<AgentLearningRuleDTO[]> {
  const where: Prisma.AgentLearningRuleWhereInput = {
    status: params?.includeRetired
      ? { in: ['ACTIVE', 'PROPOSED', 'SUPERSEDED', 'ARCHIVED'] }
      : { in: ['ACTIVE', 'PROPOSED'] },
  };
  if (params?.companyId) {
    where.scopeKey = { in: [`COMPANY:${params.companyId}`, 'GLOBAL'] };
  }
  if (params?.search && params.search.trim()) {
    const q = params.search.trim();
    where.OR = [
      { instructionText: { contains: q, mode: 'insensitive' } },
      { normalizedPattern: { contains: q, mode: 'insensitive' } },
      { sourceSummary: { contains: q, mode: 'insensitive' } },
    ];
  }

  const rows = await prisma.agentLearningRule.findMany({
    where,
    orderBy: [{ status: 'desc' }, { isPinned: 'desc' }, { approveCount: 'desc' }, { lastUsedAt: 'desc' }],
    take: 160,
    include: {
      company: { select: { id: true, name: true, displayName: true } },
      department: { select: { id: true, name: true } },
    },
  });

  // Hide low-volume internal baseline telemetry counters so the Playbook stays clean
  const visibleRows = rows.filter(
    (r) =>
      !isInternalTelemetryPattern(r.normalizedPattern) ||
      r.autoExecuteEnabled ||
      r.approveCount + r.editCount >= 10
  );

  // Resolve superseded rule text for any PROPOSED conflict/merge candidates
  const supersededIds = Array.from(
    new Set(
      visibleRows
        .map((r) => r.supersedesRuleId)
        .filter((id): id is string => Boolean(id))
    )
  );
  const supersededMap = new Map<string, string>();
  if (supersededIds.length > 0) {
    const oldRules = await prisma.agentLearningRule.findMany({
      where: { id: { in: supersededIds } },
      select: { id: true, instructionText: true },
    });
    for (const old of oldRules) {
      supersededMap.set(old.id, old.instructionText);
    }
  }

  return visibleRows.map((r) => {
    const category = r.category as AiLearningRuleCategory;
    return {
      id: r.id,
      scopeKey: r.scopeKey,
      companyId: r.companyId,
      companyName: r.company ? r.company.displayName || r.company.name : null,
      departmentId: r.departmentId,
      departmentName: r.department?.name ?? null,
      category,
      status: r.status as AiLearningRuleStatus,
      normalizedPattern: r.normalizedPattern,
      instructionText: r.instructionText,
      sourceSummary: r.sourceSummary ?? null,
      supersedesRuleId: r.supersedesRuleId ?? null,
      supersedesRuleText: r.supersedesRuleId ? supersededMap.get(r.supersedesRuleId) ?? null : null,
      preferredPayload: r.preferredPayloadJson ? parseJsonObject(r.preferredPayloadJson) : null,
      rawExamples: parseRawExamples(r.rawExamples),
      approveCount: r.approveCount,
      editCount: r.editCount,
      rejectCount: r.rejectCount,
      approvalRatePct: computeRuleApprovalRate(r.approveCount, r.editCount, r.rejectCount),
      isPinned: r.isPinned,
      autoExecuteEnabled: category === 'REPLY_STYLE' ? false : r.autoExecuteEnabled,
      eligibleForAutoExecute: isRuleEligibleForAutoExecute(
        category,
        r.approveCount,
        r.editCount,
        r.rejectCount
      ),
      reviewedAt: r.reviewedAt ? r.reviewedAt.toISOString() : null,
      lastUsedAt: r.lastUsedAt.toISOString(),
    };
  });
}

export async function createManualAgentLearningRuleForActor(
  actor: PipelineActor,
  input: {
    scope: 'GLOBAL' | 'COMPANY';
    companyId?: string | null;
    category: AiLearningRuleCategory;
    instructionText: string;
    isPinned?: boolean;
  }
): Promise<AgentLearningRuleDTO> {
  const cleanInstruction = input.instructionText.trim();
  if (!cleanInstruction) throw new Error('กรุณาระบุกฎหรือคำแนะนำที่ต้องการให้ AI จดจำ');

  const scopeKey =
    input.scope === 'COMPANY' && input.companyId ? `COMPANY:${input.companyId}` : 'GLOBAL';
  const normalizedPattern = normalizeLearningPattern(cleanInstruction.slice(0, 80));
  const nowTs = new Date();

  const created = await prisma.agentLearningRule.upsert({
    where: {
      scopeKey_category_normalizedPattern: {
        scopeKey,
        category: input.category,
        normalizedPattern,
      },
    },
    update: {
      instructionText: cleanInstruction,
      status: 'ACTIVE',
      isPinned: input.isPinned ?? true,
      sourceSummary: 'กฎ Playbook ที่ตั้งโดยผู้ดูแลระบบ',
      reviewedById: actor.id,
      reviewedAt: nowTs,
      lastUsedAt: nowTs,
    },
    create: {
      scopeKey,
      companyId: scopeKey.startsWith('COMPANY:') ? input.companyId : null,
      category: input.category,
      status: 'ACTIVE',
      normalizedPattern,
      instructionText: cleanInstruction,
      sourceSummary: 'กฎ Playbook ที่ตั้งโดยผู้ดูแลระบบ',
      rawExamples: [],
      isPinned: input.isPinned ?? true,
      createdById: actor.id,
      reviewedById: actor.id,
      reviewedAt: nowTs,
    },
    include: {
      company: { select: { id: true, name: true, displayName: true } },
      department: { select: { id: true, name: true } },
    },
  });

  const category = created.category as AiLearningRuleCategory;
  return {
    id: created.id,
    scopeKey: created.scopeKey,
    companyId: created.companyId,
    companyName: created.company ? created.company.displayName || created.company.name : null,
    departmentId: created.departmentId,
    departmentName: created.department?.name ?? null,
    category,
    status: created.status as AiLearningRuleStatus,
    normalizedPattern: created.normalizedPattern,
    instructionText: created.instructionText,
    sourceSummary: created.sourceSummary ?? null,
    supersedesRuleId: created.supersedesRuleId ?? null,
    supersedesRuleText: null,
    preferredPayload: null,
    rawExamples: parseRawExamples(created.rawExamples),
    approveCount: created.approveCount,
    editCount: created.editCount,
    rejectCount: created.rejectCount,
    approvalRatePct: computeRuleApprovalRate(
      created.approveCount,
      created.editCount,
      created.rejectCount
    ),
    isPinned: created.isPinned,
    autoExecuteEnabled: false,
    eligibleForAutoExecute: false,
    reviewedAt: created.reviewedAt ? created.reviewedAt.toISOString() : null,
    lastUsedAt: created.lastUsedAt.toISOString(),
  };
}

export async function updateAgentLearningRuleFlagsForActor(
  actor: PipelineActor,
  ruleId: string,
  updates: { isPinned?: boolean; autoExecuteEnabled?: boolean }
) {
  if (actor.role !== 'ADMIN' && actor.role !== 'MANAGEMENT') {
    throw new Error('Forbidden: Only Admin or Management can modify Agent Memory rules.');
  }

  const rule = await prisma.agentLearningRule.findUnique({ where: { id: ruleId } });
  if (!rule) throw new Error('Rule not found');

  let nextAutoExecute = rule.autoExecuteEnabled;
  if (updates.autoExecuteEnabled !== undefined) {
    if (updates.autoExecuteEnabled) {
      if (actor.role !== 'ADMIN') {
        throw new Error('Forbidden: Only Admin can enable Auto-Execute.');
      }
      if (
        !isRuleEligibleForAutoExecute(
          rule.category as AiLearningRuleCategory,
          rule.approveCount,
          rule.editCount,
          rule.rejectCount
        )
      ) {
        throw new Error(
          'กฎนี้ยังไม่ผ่านเกณฑ์เปิด Auto-Execute (ต้องไม่ใช่ข้อความส่งลูกค้า และมี Approval ≥ 90% อย่างน้อย 20 ครั้ง)'
        );
      }
      nextAutoExecute = true;
    } else {
      nextAutoExecute = false;
    }
  }

  return prisma.agentLearningRule.update({
    where: { id: ruleId },
    data: {
      ...(updates.isPinned !== undefined ? { isPinned: updates.isPinned } : {}),
      autoExecuteEnabled: nextAutoExecute,
    },
    select: { id: true, isPinned: true, autoExecuteEnabled: true },
  });
}

export async function deleteAgentLearningRuleForActor(actor: PipelineActor, ruleId: string) {
  if (actor.role !== 'ADMIN' && actor.role !== 'MANAGEMENT') {
    throw new Error('Forbidden: Only Admin or Management can delete Agent Memory rules.');
  }
  await prisma.agentLearningRule.delete({ where: { id: ruleId } });
  return { success: true, deletedId: ruleId };
}
