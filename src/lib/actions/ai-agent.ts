'use server';

import { resolveAccessContext } from '@/lib/access/access-context';
import { requireAnyMenuPermission } from '@/lib/access/menu-guard';
import { requireOpportunityAccess, requirePipelineActor } from '@/lib/pipeline-security';
import {
  bindChannelToDealForActor,
  createManualAgentLearningRuleForActor,
  deleteAgentLearningRuleForActor,
  getDealChannelBindingsForDeal,
  listAgentLearningRulesForActor,
  unbindChannelFromDealForActor,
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
  resolveDealUnknownProductForActor,
} from '@/lib/ai-agent/overview';
import {
  syncBilingualExternalDraftWithGemini,
  type SyncBilingualDraftInput,
} from '@/lib/ai-agent/bilingual-draft-service';
import {
  clearDealActivitySyncAfterPostForDeal,
  dismissDealActivitySyncDraftForDeal,
  generateDealActivitySyncDraftForDeal,
  getDealActivitySyncStatusForDeal,
  restoreDealActivitySyncDraftForDeal,
  type DismissedActivitySyncSnapshot,
} from '@/lib/ai-agent/activity-sync-server';
import type {
  ActivitySyncDraftCache,
  ActivitySyncSourceChannel,
  ActivitySyncStatusDTO,
} from '@/lib/ai-agent/activity-sync-core';
import type { BilingualSyncResult } from '@/lib/ai-agent/bilingual-draft-core';
import type { GmailOutgoingAttachment } from '@/lib/gmail/gmail-mime-core';
import type {
  AgentLearningRuleDTO,
  AiAdvisorActionType,
  AiAdvisorAskResponse,
  AiAdvisorChatMessage,
  AiHighlightAnnotation,
  AiLearningRuleCategory,
  AiMemoryConsolidationResult,
  AiOverviewScope,
  CatalogProductPickerOption,
  DealAiOverviewDTO,
  DealChannelBindingsResponse,
} from '@/lib/ai-agent/types';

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
        error: 'Only Admin or Management can run AI memory consolidation.',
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
      error: err instanceof Error ? err.message : 'Failed to consolidate AI memory',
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
      error: err instanceof Error ? err.message : 'Failed to save rule review',
    };
  }
}

// =============================================================================
// On-Demand Google-Style AI Overview + Ask Anything AI Mode + Product Brain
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
  dealId: string;
  scope?: AiOverviewScope;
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
      error: err instanceof Error ? err.message : 'Failed to get AI Mode response',
    };
  }
}

export async function executeDealAiAdvisorAction(input: {
  dealId: string;
  actionType: AiAdvisorActionType;
  draftText: string;
  originalDraftText?: string;
  channel?: 'LINE_GROUP' | 'WHATSAPP_COEX' | 'EMAIL' | null;
  emailTo?: string | null;
  emailCc?: string | null;
  emailBcc?: string | null;
  emailSubject?: string | null;
  emailMailboxSlot?: 'primary' | 'secondary' | null;
  emailSenderMode?: 'team' | 'personal' | null;
  emailThreadId?: string | null;
  emailInReplyTo?: string | null;
  emailReferences?: string | null;
  signatureHtml?: string | null;
  signatureText?: string | null;
  attachments?: GmailOutgoingAttachment[] | null;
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

export async function getDealActivitySyncStatus(
  dealId: string
): Promise<{ success: boolean; data?: ActivitySyncStatusDTO; error?: string }> {
  try {
    const context = await resolveAccessContext();
    const { actor } = await requireOpportunityAccess(dealId, {
      context,
      capability: 'deal:view',
    });
    await requireAnyMenuPermission(actor.id, actor.role, ['pipeline.activity']);
    const data = await getDealActivitySyncStatusForDeal(dealId);
    return { success: true, data };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Failed to load Activity sync status',
    };
  }
}

export async function generateDealActivitySyncDraft(
  dealId: string,
  options?: { ignoreDismiss?: boolean }
): Promise<{ success: boolean; data?: ActivitySyncDraftCache; error?: string }> {
  try {
    const context = await resolveAccessContext();
    const { actor } = await requireOpportunityAccess(dealId, {
      context,
      capability: 'deal:view',
    });
    await requireAnyMenuPermission(actor.id, actor.role, ['pipeline.activity']);
    return await generateDealActivitySyncDraftForDeal(dealId, options);
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Failed to draft Activity update',
    };
  }
}

export async function dismissDealActivitySyncDraft(
  dealId: string,
  dismissThroughIso?: string | null
): Promise<{
  success: boolean;
  previousState?: DismissedActivitySyncSnapshot;
  error?: string;
}> {
  try {
    const context = await resolveAccessContext();
    const { actor } = await requireOpportunityAccess(dealId, {
      context,
      capability: 'deal:view',
    });
    await requireAnyMenuPermission(actor.id, actor.role, ['pipeline.activity']);
    const previousState = await dismissDealActivitySyncDraftForDeal(dealId, dismissThroughIso);
    return { success: true, previousState };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Failed to dismiss Activity sync draft',
    };
  }
}

export async function restoreDealActivitySyncDraft(
  dealId: string,
  previousState: DismissedActivitySyncSnapshot
): Promise<{ success: boolean; error?: string }> {
  try {
    const context = await resolveAccessContext();
    const { actor } = await requireOpportunityAccess(dealId, {
      context,
      capability: 'deal:view',
    });
    await requireAnyMenuPermission(actor.id, actor.role, ['pipeline.activity']);
    await restoreDealActivitySyncDraftForDeal(dealId, previousState);
    return { success: true };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Failed to restore Activity sync draft',
    };
  }
}

export async function clearDealActivitySyncAfterPost(
  dealId: string,
  options?: {
    syncedChannels?: ActivitySyncSourceChannel[];
    syncedThroughIso?: string | null;
    alsoClearSiblingDeals?: boolean;
  }
): Promise<{ success: boolean }> {
  try {
    const context = await resolveAccessContext();
    const { actor } = await requireOpportunityAccess(dealId, {
      context,
      capability: 'deal:view',
    });
    await requireAnyMenuPermission(actor.id, actor.role, ['pipeline.activity']);
    await clearDealActivitySyncAfterPostForDeal(dealId, options);
    return { success: true };
  } catch {
    return { success: false };
  }
}
