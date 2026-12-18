import 'server-only';

import prisma from '@/lib/prisma';
import { notifyPrivatePipelineUpdate, type PipelineActor } from '@/lib/pipeline-security';
import { leanOpportunityAiStateSelect } from '@/lib/pipeline-card-dto';
import { AI_AGENT_DISPLAY_NAME, AI_AGENT_SYSTEM_EMAIL } from './types';
import { runBackgroundJob } from './plan-serialization';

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
  _actor: PipelineActor,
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

export {
  getDealChannelBindingsForDeal,
  bindChannelToDealForActor,
  unbindChannelFromDealForActor,
} from './channel-bindings';

export { generateDealAiActionPlanForActor } from './plan-generator';
export { approveAiActionPlanForActor } from './plan-executor';
export {
  getPendingAiActionPlanForDeal,
  saveAiAdviceAsTodoForActor,
  markAiAdviceHelpfulForActor,
  cancelAiActionPlanForActor,
} from './plan-advice-actions';
export {
  listAgentLearningRulesForActor,
  createManualAgentLearningRuleForActor,
  updateAgentLearningRuleFlagsForActor,
  deleteAgentLearningRuleForActor,
} from './learning-rules';
export { undoAutoExecutedActivityForActor } from './automation/tier1-auto-executor';
