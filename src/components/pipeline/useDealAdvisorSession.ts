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
import type { AccountDocumentBuilderAction } from '@/components/contact/AccountDocumentsSection';

/**
 * Manages per-deal, per-channel AI Mode state backed by the client-side temporary
 * session store (0 DB writes / 0 DB bloat), coordinated cleanly with the shared
 * left-companion Document Preview slot so they never collide.
 */
export function useDealAdvisorSession(
  dealId: string,
  activeOverviewScope: AiOverviewScope,
  isOpen = true
) {
  const [hasOpenedAdvisor, setHasOpenedAdvisor] = useState(false);
  const [isAdvisorOpen, setIsAdvisorOpen] = useState(false);
  const [activeDocumentId, setActiveDocumentId] = useState<string | null>(null);
  const [docBuilderAction, setDocBuilderAction] = useState<
    (AccountDocumentBuilderAction & { seq: number }) | null
  >(null);
  const [advisorTurnsByScope, setAdvisorTurnsByScope] = useState<
    Partial<Record<AiOverviewScope, AiAdvisorTurn[]>>
  >(() => readAiModeSessionTurns<AiAdvisorTurn>('deal', dealId));
  const [advisorLaunch, setAdvisorLaunch] = useState<AiAdvisorLaunchRequest | null>(null);
  const advisorLaunchSeqRef = useRef(0);

  const [prevAdvisorDealId, setPrevAdvisorDealId] = useState(dealId);
  const [prevIsOpen, setPrevIsOpen] = useState(isOpen);
  if (dealId !== prevAdvisorDealId) {
    setPrevAdvisorDealId(dealId);
    setHasOpenedAdvisor(false);
    setIsAdvisorOpen(false);
    setActiveDocumentId(null);
    setDocBuilderAction(null);
    setAdvisorTurnsByScope(readAiModeSessionTurns<AiAdvisorTurn>('deal', dealId));
    setAdvisorLaunch(null);
  }
  if (isOpen !== prevIsOpen) {
    setPrevIsOpen(isOpen);
    if (!isOpen) {
      setActiveDocumentId(null);
      setDocBuilderAction(null);
    }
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
    setActiveDocumentId(null);
    advisorLaunchSeqRef.current += 1;
    setHasOpenedAdvisor(true);
    setAdvisorLaunch({ ...req, id: advisorLaunchSeqRef.current });
    setIsAdvisorOpen(true);
  }, []);

  const selectDocument = useCallback((docId: string | null) => {
    setActiveDocumentId(docId);
    if (docId) setIsAdvisorOpen(false);
  }, []);

  const openDocumentBuilder = useCallback((req: AccountDocumentBuilderAction) => {
    setDocBuilderAction({ ...req, seq: Date.now() });
  }, []);

  const clearDocBuilderAction = useCallback(() => setDocBuilderAction(null), []);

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
    activeDocumentId,
    setActiveDocumentId,
    selectDocument,
    docBuilderAction,
    openDocumentBuilder,
    clearDocBuilderAction,
    activeAdvisorTurns,
    setAdvisorTurnsForScope,
    advisorLaunch,
    setAdvisorLaunch,
    openAiAdvisor,
    handleWorkspaceHighlightAsk,
  };
}
