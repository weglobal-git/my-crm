'use client';

import type React from 'react';
import { useCallback, useRef, useState } from 'react';
import type {
  AiAdvisorLaunchRequest,
  AiAdvisorTurn,
} from '@/components/pipeline/DealAiAdvisorDrawer';
import type {
  AiHighlightAnnotation,
  AiOverviewScope,
} from '@/lib/ai-agent/types';
import { buildHighlightTurnDisplayText } from '@/lib/ai-agent/highlight-annotations';
import {
  readAiModeSessionTurns,
  writeAiModeSessionTurns,
} from '@/lib/ai-agent/ai-mode-session-store';

/**
 * Manages per-deal, per-channel AI Mode state backed by the client-side temporary
 * session store (0 DB writes / 0 DB bloat). Survives closing the drawer and switching cards.
 */
export function useDealAdvisorSession(dealId: string, activeOverviewScope: AiOverviewScope) {
  const [hasOpenedAdvisor, setHasOpenedAdvisor] = useState(false);
  const [isAdvisorOpen, setIsAdvisorOpen] = useState(false);
  const [advisorTurnsByScope, setAdvisorTurnsByScope] = useState<
    Partial<Record<AiOverviewScope, AiAdvisorTurn[]>>
  >(() => readAiModeSessionTurns<AiAdvisorTurn>('deal', dealId));
  const [advisorLaunch, setAdvisorLaunch] = useState<AiAdvisorLaunchRequest | null>(null);
  const advisorLaunchSeqRef = useRef(0);

  const [prevAdvisorDealId, setPrevAdvisorDealId] = useState(dealId);
  if (dealId !== prevAdvisorDealId) {
    setPrevAdvisorDealId(dealId);
    setHasOpenedAdvisor(false);
    setIsAdvisorOpen(false);
    setAdvisorTurnsByScope(readAiModeSessionTurns<AiAdvisorTurn>('deal', dealId));
    setAdvisorLaunch(null);
  }

  const activeAdvisorTurns = advisorTurnsByScope[activeOverviewScope] ?? [];

  const setAdvisorTurnsForScope = useCallback(
    (targetScope: AiOverviewScope, updater: React.SetStateAction<AiAdvisorTurn[]>) => {
      setAdvisorTurnsByScope((prev) => {
        const nextTurns =
          typeof updater === 'function' ? updater(prev[targetScope] ?? []) : updater;
        const nextMap = { ...prev, [targetScope]: nextTurns };
        writeAiModeSessionTurns('deal', dealId, nextMap);
        return nextMap;
      });
    },
    [dealId]
  );

  const openAiAdvisor = useCallback((req: Omit<AiAdvisorLaunchRequest, 'id'>) => {
    advisorLaunchSeqRef.current += 1;
    setHasOpenedAdvisor(true);
    setAdvisorLaunch({ ...req, id: advisorLaunchSeqRef.current });
    setIsAdvisorOpen(true);
  }, []);

  const handleWorkspaceHighlightAsk = useCallback(
    (annotation: AiHighlightAnnotation) => {
      openAiAdvisor({
        mode: 'ask',
        prompt: annotation.comment || '',
        displayLabel: buildHighlightTurnDisplayText([annotation], annotation.comment),
        annotations: [annotation],
      });
    },
    [openAiAdvisor]
  );

  return {
    hasOpenedAdvisor,
    isAdvisorOpen,
    setIsAdvisorOpen,
    activeAdvisorTurns,
    setAdvisorTurnsForScope,
    advisorLaunch,
    setAdvisorLaunch,
    openAiAdvisor,
    handleWorkspaceHighlightAsk,
  };
}
