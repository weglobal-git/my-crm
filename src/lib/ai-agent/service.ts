import 'server-only';

import prisma from '@/lib/prisma';
import { AI_AGENT_DISPLAY_NAME, AI_AGENT_SYSTEM_EMAIL } from './types';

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

export {
  getDealChannelBindingsForDeal,
  bindChannelToDealForActor,
  unbindChannelFromDealForActor,
} from './channel-bindings';

export {
  listAgentLearningRulesForActor,
  createManualAgentLearningRuleForActor,
  updateAgentLearningRuleFlagsForActor,
  deleteAgentLearningRuleForActor,
} from './learning-rules';
