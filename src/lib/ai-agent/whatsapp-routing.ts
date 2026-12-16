export interface WhatsAppThreadRoutingCandidate {
  status: string;
  companyId: string | null;
  pinnedOpportunityId: string | null;
  pinnedOpportunityStatus: string | null;
}

export interface WhatsAppRoutingDecision {
  action: 'IGNORE' | 'USE_PINNED' | 'REPIN_TO_ACCOUNT_OPEN_DEAL' | 'AUTO_INTAKE';
  targetOpportunityId: string | null;
}

/**
 * Pure routing policy for incoming WhatsApp Coexistence webhooks:
 * 1. Under `boundOnlyMode` (default ON for personal/freelance WhatsApp privacy):
 *    - Unknown or archived/ignored phone numbers are strictly ignored (0 DB writes / 0 LLM calls).
 *    - If explicitly pinned to an OPEN deal card -> route to that pinned card (respects multi-project pinning).
 *    - If the pinned card closed (WON/LOST) or was cleared, auto-route to the Account's latest OPEN deal card
 *      so repeat buyers do not need to be re-bound on every new order.
 *    - If the Account has no OPEN deal card -> ignore cleanly (never auto-spawn unsolicited cards).
 * 2. Under open intake mode (`boundOnlyMode = false`):
 *    - Prefers pinned OPEN card, then Account's latest OPEN card, then falls back to auto-intake.
 */
export function resolveWhatsAppBoundRouting(input: {
  boundOnlyMode: boolean;
  thread: WhatsAppThreadRoutingCandidate | null;
  latestAccountOpenDealId: string | null;
}): WhatsAppRoutingDecision {
  const { boundOnlyMode, thread, latestAccountOpenDealId } = input;
  const isActiveThread = Boolean(thread && thread.status === 'ACTIVE');

  if (isActiveThread && thread?.pinnedOpportunityId && thread.pinnedOpportunityStatus === 'OPEN') {
    return {
      action: 'USE_PINNED',
      targetOpportunityId: thread.pinnedOpportunityId,
    };
  }

  if (isActiveThread && thread?.companyId && latestAccountOpenDealId) {
    return {
      action: 'REPIN_TO_ACCOUNT_OPEN_DEAL',
      targetOpportunityId: latestAccountOpenDealId,
    };
  }

  if (boundOnlyMode) {
    return {
      action: 'IGNORE',
      targetOpportunityId: null,
    };
  }

  return {
    action: 'AUTO_INTAKE',
    targetOpportunityId: null,
  };
}
