'use server';

import prisma from '@/lib/prisma';
import { resolveAccessContext } from '@/lib/access/access-context';
import { requireAnyMenuPermission } from '@/lib/access/menu-guard';
import { requireOpportunityAccess, requirePipelineActor } from '@/lib/pipeline-security';
import {
  approveAiActionPlanForActor,
  bindChannelToDealForActor,
  cancelAiActionPlanForActor,
  createManualAgentLearningRuleForActor,
  deleteAgentLearningRuleForActor,
  generateDealAiActionPlanForActor,
  getDealChannelBindingsForDeal,
  getPendingAiActionPlanForDeal,
  listAgentLearningRulesForActor,
  markAiAdviceHelpfulForActor,
  saveAiAdviceAsTodoForActor,
  toggleOpportunityAiEnabledForActor,
  unbindChannelFromDealForActor,
  undoAutoExecutedActivityForActor,
  updateAgentLearningRuleFlagsForActor,
} from '@/lib/ai-agent/service';
import {
  consolidateAgentLearningMemory,
  reviewProposedAgentLearningRuleForActor,
} from '@/lib/ai-agent/memory-consolidator';
import {
  askDealAiAdvisorForActor,
  executeDealAiAdvisorActionForActor,
  getOrGenerateDealAiOverviewForActor,
  listCatalogOptionsForProductBrain,
  markDealAiHandledForActor,
  resolveDealUnknownProductForActor,
} from '@/lib/ai-agent/overview';
import {
  syncBilingualExternalDraftWithGemini,
  type SyncBilingualDraftInput,
} from '@/lib/ai-agent/bilingual-draft-service';
import type { BilingualSyncResult } from '@/lib/ai-agent/bilingual-draft-core';
import type { GmailOutgoingAttachment } from '@/lib/gmail/gmail-mime-core';
import type {
  AgentActionPlanDTO,
  AgentLearningRuleDTO,
  AgentStepDecisionInput,
  AiAdvisorActionType,
  AiAdvisorAskResponse,
  AiAdvisorChatMessage,
  AiCancelReasonTag,
  AiChannelPlatform,
  AiHighlightAnnotation,
  AiLearningRuleCategory,
  AiMemoryConsolidationResult,
  AiOverviewScope, CatalogProductPickerOption,
  DealAiOverviewDTO,
  DealChannelBindingsResponse,
} from '@/lib/ai-agent/types';

export async function toggleOpportunityAiEnabled(dealId: string, enabled: boolean) {
  const context = await resolveAccessContext();
  const { actor } = await requireOpportunityAccess(dealId, {
    context,
    capability: 'deal:toggle_ai',
  });
  await requireAnyMenuPermission(actor.id, actor.role, ['pipeline.activity']);
  return toggleOpportunityAiEnabledForActor(actor, dealId, Boolean(enabled));
}

export async function getDealPendingAiActionPlan(
  dealId: string
): Promise<{ success: boolean; data?: AgentActionPlanDTO | null; error?: string }> {
  try {
    const context = await resolveAccessContext();
    const { actor } = await requireOpportunityAccess(dealId, {
      context,
      capability: 'deal:view',
    });
    await requireAnyMenuPermission(actor.id, actor.role, ['pipeline.activity']);
    const plan = await getPendingAiActionPlanForDeal(dealId, actor);
    return { success: true, data: plan };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Failed to load AI Action Plan';
    return { success: false, error: msg };
  }
}

export async function generateDealAiActionPlan(
  dealId: string,
  options?: { pastedChatText?: string; channelHint?: AiChannelPlatform }
): Promise<{ success: boolean; data?: AgentActionPlanDTO; error?: string }> {
  try {
    const context = await resolveAccessContext();
    const { actor } = await requireOpportunityAccess(dealId, {
      context,
      capability: 'deal:decide_ai_plan',
    });
    await requireAnyMenuPermission(actor.id, actor.role, ['pipeline.activity']);
    const res = await generateDealAiActionPlanForActor(actor, dealId, {
      pastedChatText: options?.pastedChatText,
      channelHint: options?.channelHint,
      triggerSource: options?.pastedChatText?.trim() ? 'MANUAL_CHAT_PASTE' : 'AUTO_CONTEXT_ANALYZE',
    });
    return { success: res.success, data: res.plan, error: res.error };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Failed to generate AI Action Plan';
    return { success: false, error: msg };
  }
}

export async function getDealChannelBindings(
  dealId: string
): Promise<{ success: boolean; data?: DealChannelBindingsResponse; error?: string }> {
  try {
    const context = await resolveAccessContext();
    const { actor } = await requireOpportunityAccess(dealId, {
      context,
      capability: 'deal:view',
    });
    await requireAnyMenuPermission(actor.id, actor.role, ['pipeline.summary', 'pipeline.activity']);
    const data = await getDealChannelBindingsForDeal(dealId);
    return { success: true, data };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Failed to load channel bindings';
    return { success: false, error: msg };
  }
}

export async function bindChannelToDeal(input: {
  dealId: string;
  platform: 'LINE_GROUP' | 'WHATSAPP_COEX' | 'EMAIL' | 'PHONE_OFFLINE';
  threadId?: string;
  identifier?: string;
  displayName?: string;
}) {
  try {
    const context = await resolveAccessContext();
    const { actor } = await requireOpportunityAccess(input.dealId, {
      context,
      capability: 'deal:toggle_ai',
    });
    await requireAnyMenuPermission(actor.id, actor.role, ['pipeline.summary', 'pipeline.activity']);
    return bindChannelToDealForActor(actor, input);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Failed to bind channel';
    return { success: false, error: msg };
  }
}

export async function unbindChannelFromDeal(dealId: string, threadId: string) {
  try {
    const context = await resolveAccessContext();
    const { actor } = await requireOpportunityAccess(dealId, {
      context,
      capability: 'deal:toggle_ai',
    });
    await requireAnyMenuPermission(actor.id, actor.role, ['pipeline.summary', 'pipeline.activity']);
    return unbindChannelFromDealForActor(actor, dealId, threadId);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Failed to unbind channel';
    return { success: false, error: msg };
  }
}

export async function approveDealAiActionPlan(input: {
  planId: string;
  decisions: AgentStepDecisionInput[];
}) {
  const planMeta = await prisma.agentActionPlan.findUnique({
    where: { id: input.planId },
    select: { opportunityId: true },
  });
  if (!planMeta) {
    return { success: false, error: 'ไม่พบแผนงาน AI นี้' };
  }

  const context = await resolveAccessContext();
  const { actor } = await requireOpportunityAccess(planMeta.opportunityId, {
    context,
    capability: 'deal:decide_ai_plan',
  });
  await requireAnyMenuPermission(actor.id, actor.role, ['pipeline.activity']);

  return approveAiActionPlanForActor(actor, input);
}

export async function cancelDealAiActionPlan(input: {
  planId: string;
  cancelReasonTag?: AiCancelReasonTag;
  feedbackNote?: string;
}) {
  const planMeta = await prisma.agentActionPlan.findUnique({
    where: { id: input.planId },
    select: { opportunityId: true },
  });
  if (!planMeta) {
    return { success: false, error: 'ไม่พบแผนงาน AI นี้' };
  }

  const context = await resolveAccessContext();
  const { actor } = await requireOpportunityAccess(planMeta.opportunityId, {
    context,
    capability: 'deal:decide_ai_plan',
  });
  await requireAnyMenuPermission(actor.id, actor.role, ['pipeline.activity']);

  return cancelAiActionPlanForActor(actor, input);
}

export async function saveAiAdviceAsTodo(planId: string) {
  const planMeta = await prisma.agentActionPlan.findUnique({
    where: { id: planId },
    select: { opportunityId: true },
  });
  if (!planMeta) {
    return { success: false, error: 'ไม่พบคำแนะนำ AI นี้' };
  }

  const context = await resolveAccessContext();
  const { actor } = await requireOpportunityAccess(planMeta.opportunityId, {
    context,
    capability: 'deal:decide_ai_plan',
  });
  await requireAnyMenuPermission(actor.id, actor.role, ['pipeline.activity']);

  return saveAiAdviceAsTodoForActor(actor, planId);
}

export async function markAiAdviceHelpful(planId: string) {
  const planMeta = await prisma.agentActionPlan.findUnique({
    where: { id: planId },
    select: { opportunityId: true },
  });
  if (!planMeta) {
    return { success: false, error: 'ไม่พบคำแนะนำ AI นี้' };
  }

  const context = await resolveAccessContext();
  const { actor } = await requireOpportunityAccess(planMeta.opportunityId, {
    context,
    capability: 'deal:decide_ai_plan',
  });
  await requireAnyMenuPermission(actor.id, actor.role, ['pipeline.activity']);

  return markAiAdviceHelpfulForActor(actor, planId);
}

export async function getAgentLearningRules(params?: {
  companyId?: string | null;
  search?: string;
}): Promise<AgentLearningRuleDTO[]> {
  const actor = await requirePipelineActor();
  await requireAnyMenuPermission(actor.id, actor.role, ['pipeline.activity']);
  return listAgentLearningRulesForActor(params);
}

export async function createAgentLearningRule(input: {
  scope: 'GLOBAL' | 'COMPANY';
  companyId?: string | null;
  category: AiLearningRuleCategory;
  instructionText: string;
  isPinned?: boolean;
}) {
  const actor = await requirePipelineActor();
  await requireAnyMenuPermission(actor.id, actor.role, ['pipeline.activity']);
  if (actor.role !== 'ADMIN' && actor.role !== 'MANAGEMENT') {
    throw new Error('Forbidden: Only Admin or Management can add Agent Memory rules.');
  }
  return createManualAgentLearningRuleForActor(actor, input);
}

export async function updateAgentLearningRuleFlags(
  ruleId: string,
  updates: { isPinned?: boolean; autoExecuteEnabled?: boolean }
) {
  const actor = await requirePipelineActor();
  await requireAnyMenuPermission(actor.id, actor.role, ['pipeline.activity']);
  return updateAgentLearningRuleFlagsForActor(actor, ruleId, updates);
}

export async function deleteAgentLearningRule(ruleId: string) {
  const actor = await requirePipelineActor();
  await requireAnyMenuPermission(actor.id, actor.role, ['pipeline.activity']);
  return deleteAgentLearningRuleForActor(actor, ruleId);
}

export async function runAgentMemoryConsolidation(options?: {
  companyId?: string | null;
  force?: boolean;
}): Promise<{ success: boolean; data?: AiMemoryConsolidationResult; error?: string }> {
  try {
    const actor = await requirePipelineActor();
    await requireAnyMenuPermission(actor.id, actor.role, ['pipeline.activity']);
    if (actor.role !== 'ADMIN' && actor.role !== 'MANAGEMENT') {
      return {
        success: false,
        error: 'เฉพาะ Admin หรือ Management เท่านั้นที่สั่งวิเคราะห์และจัดระเบียบความจำ AI ได้',
      };
    }
    const result = await consolidateAgentLearningMemory({
      actorId: actor.id,
      companyId: options?.companyId ?? null,
      force: options?.force ?? true,
      minUnconsolidatedSignals: 1,
    });
    return { success: true, data: result };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'ไม่สามารถจัดระเบียบความจำ AI ได้',
    };
  }
}

export async function reviewProposedAgentLearningRule(input: {
  ruleId: string;
  decision: 'APPROVE' | 'DISMISS';
  editedInstructionText?: string;
}) {
  try {
    const actor = await requirePipelineActor();
    await requireAnyMenuPermission(actor.id, actor.role, ['pipeline.activity']);
    return await reviewProposedAgentLearningRuleForActor(actor, input);
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'ไม่สามารถบันทึกผลการอนุมัติได้',
    };
  }
}

// =============================================================================
// Google-Style AI Overview + Ask Anything Sales Advisor + Shared Product Brain
// =============================================================================

export async function getDealAiOverview(
  dealId: string,
  options?: { forceRefresh?: boolean }
): Promise<{ success: boolean; data?: DealAiOverviewDTO | null; error?: string }> {
  try {
    const context = await resolveAccessContext();
    const { actor, opportunity } = await requireOpportunityAccess(dealId, {
      context,
      capability: 'deal:view',
    });
    await requireAnyMenuPermission(actor.id, actor.role, ['pipeline.activity']);
    return await getOrGenerateDealAiOverviewForActor(actor, dealId, {
      ...options,
      companyId: opportunity.companyId,
    });
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Failed to load AI Overview',
    };
  }
}

export async function askDealAiAdvisor(input: {
  dealId: string; scope?: AiOverviewScope;
  question: string;
  history?: AiAdvisorChatMessage[];
  requestedActionType?: AiAdvisorActionType;
  annotations?: AiHighlightAnnotation[];
}): Promise<{ success: boolean; data?: AiAdvisorAskResponse; error?: string }> {
  try {
    const context = await resolveAccessContext();
    const { actor } = await requireOpportunityAccess(input.dealId, {
      context,
      capability: 'deal:view',
    });
    await requireAnyMenuPermission(actor.id, actor.role, ['pipeline.activity']);
    return await askDealAiAdvisorForActor(actor, input);
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Failed to get AI Advisor response',
    };
  }
}

export async function executeDealAiAdvisorAction(input: {
  dealId: string;
  actionType: AiAdvisorActionType;
  draftText: string;
  originalDraftText?: string;
  channel?: 'LINE_GROUP' | 'WHATSAPP_COEX' | 'EMAIL' | null;
  emailTo?: string | null; emailCc?: string | null; emailBcc?: string | null;
  emailSubject?: string | null; emailMailboxSlot?: 'primary' | 'secondary' | null; emailSenderMode?: 'team' | 'personal' | null;
  emailThreadId?: string | null; emailInReplyTo?: string | null; emailReferences?: string | null;
  signatureHtml?: string | null; signatureText?: string | null; attachments?: GmailOutgoingAttachment[] | null;
  saveAsGmailDraft?: boolean;
  grade?: 'PROGRESS_27H' | 'OUTREACH_27H';
  dueDateIso?: string | null;
  dueDateReason?: string | null;
}) {
  try {
    const context = await resolveAccessContext();
    const { actor } = await requireOpportunityAccess(input.dealId, {
      context,
      capability: 'deal:decide_ai_plan',
    });
    await requireAnyMenuPermission(actor.id, actor.role, ['pipeline.activity']);
    return await executeDealAiAdvisorActionForActor(actor, input);
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Failed to execute action',
    };
  }
}

export async function getCatalogOptionsForAiProductMapping(): Promise<{
  success: boolean;
  data?: CatalogProductPickerOption[];
  error?: string;
}> {
  try {
    const actor = await requirePipelineActor();
    await requireAnyMenuPermission(actor.id, actor.role, ['pipeline.activity']);
    const data = await listCatalogOptionsForProductBrain();
    return { success: true, data };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Failed to load product catalog',
    };
  }
}

export async function resolveDealUnknownProductTerm(input: {
  dealId: string;
  rawPhrase: string;
  decision: 'MAP_TO_PRODUCT' | 'NOT_OUR_PRODUCT';
  productId?: string | null;
  variantId?: string | null;
  scope?: 'GLOBAL' | 'CUSTOMER';
}) {
  try {
    const context = await resolveAccessContext();
    const { actor } = await requireOpportunityAccess(input.dealId, {
      context,
      capability: 'deal:decide_ai_plan',
    });
    await requireAnyMenuPermission(actor.id, actor.role, ['pipeline.activity']);
    return await resolveDealUnknownProductForActor(actor, input);
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Failed to save product mapping',
    };
  }
}

export async function markDealAiHandled(
  dealId: string
): Promise<{ success: boolean; error?: string }> {
  try {
    const context = await resolveAccessContext();
    const { actor } = await requireOpportunityAccess(dealId, {
      context,
      capability: 'deal:decide_ai_plan',
    });
    await requireAnyMenuPermission(actor.id, actor.role, ['pipeline.activity']);
    return await markDealAiHandledForActor(actor, dealId);
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Failed to mark deal as handled',
    };
  }
}

export async function undoAiAutoActivityLog(
  dealId: string,
  activityLogId: string
): Promise<{
  success: boolean;
  dealId?: string;
  activityLogId?: string;
  learningFeedbackRecorded?: boolean;
  error?: string;
}> {
  try {
    const context = await resolveAccessContext();
    const { actor } = await requireOpportunityAccess(dealId, {
      context,
      capability: 'deal:decide_ai_plan',
    });
    await requireAnyMenuPermission(actor.id, actor.role, ['pipeline.activity']);
    return await undoAutoExecutedActivityForActor(actor, { dealId, activityLogId });
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Failed to undo AI auto-logged activity',
    };
  }
}

export interface BatchAiPlanItemResult {
  dealId: string;
  success: boolean;
  plan?: AgentActionPlanDTO;
  error?: string;
}

/**
 * Prepares isolated, full-context AI Action Plans for multiple deals from the AI Manager drawer.
 * Runs 1 card = 1 full context (never mixes cards in one prompt) with bounded concurrency (2)
 * and always returns PENDING plans for human review before any execution.
 */
export async function prepareBatchDealAiPlans(
  requests: Array<{ dealId: string; instruction: string }>
): Promise<{
  success: boolean;
  results: BatchAiPlanItemResult[];
  error?: string;
}> {
  const cleanRequests = requests
    .map((r) => ({ dealId: (r.dealId || '').trim(), instruction: (r.instruction || '').trim() }))
    .filter((r) => r.dealId && r.instruction)
    .slice(0, 6);

  if (cleanRequests.length === 0) {
    return { success: false, results: [], error: 'Add at least one instruction first.' };
  }

  try {
    const context = await resolveAccessContext();
    const results: BatchAiPlanItemResult[] = new Array(cleanRequests.length);
    let cursor = 0;

    const runWorker = async () => {
      while (cursor < cleanRequests.length) {
        const idx = cursor++;
        const item = cleanRequests[idx];
        try {
          const { actor } = await requireOpportunityAccess(item.dealId, {
            context,
            capability: 'deal:decide_ai_plan',
          });
          await requireAnyMenuPermission(actor.id, actor.role, ['pipeline.activity']);
          const res = await generateDealAiActionPlanForActor(actor, item.dealId, {
            userInstruction: item.instruction,
            triggerSource: 'AI_MANAGER_BATCH',
          });
          results[idx] = {
            dealId: item.dealId,
            success: res.success,
            plan: res.plan,
            error: res.error,
          };
        } catch (err) {
          results[idx] = {
            dealId: item.dealId,
            success: false,
            error: err instanceof Error ? err.message : 'Failed to prepare plan',
          };
        }
      }
    };

    const workerCount = Math.min(2, cleanRequests.length);
    await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
    return {
      success: results.some((r) => r.success),
      results,
    };
  } catch (err) {
    return {
      success: false,
      results: [],
      error: err instanceof Error ? err.message : 'Failed to prepare batch plans',
    };
  }
}

export async function syncBilingualExternalDraft(
  input: SyncBilingualDraftInput & { dealId: string }
): Promise<{ success: boolean; data?: BilingualSyncResult; error?: string }> {
  try {
    const context = await resolveAccessContext();
    const { actor, opportunity } = await requireOpportunityAccess(input.dealId, {
      context,
      capability: 'deal:view',
    });
    await requireAnyMenuPermission(actor.id, actor.role, ['pipeline.activity']);
    return await syncBilingualExternalDraftWithGemini({
      ...input,
      dealTopic: input.dealTopic ?? opportunity.topic,
    });
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Failed to translate draft',
    };
  }
}
