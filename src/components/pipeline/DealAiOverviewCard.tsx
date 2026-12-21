'use client';

import React, { useState } from 'react';
import { ArrowRight, Check, Loader2 } from 'lucide-react';
import { AiOverviewShell } from '@/components/ui/AiOverviewShell';
import type {
  AiAdvisorActionType,
  AiHighlightAnnotation,
  AiOverviewScope,
  AiOverviewSourceKind,
  DealAiOverviewDTO,
} from '@/lib/ai-agent/types';

export interface DealAiOverviewCardProps {
  dealId: string;
  companyId?: string | null;
  companyName?: string | null;
  scope?: AiOverviewScope;
  overview: DealAiOverviewDTO | null;
  isLoading: boolean;
  canDecide: boolean;
  hasPendingAiPlan?: boolean;
  activityCount?: number;
  advisorTurnCount?: number;
  collapseSignal?: number;
  onOpenAdvisor: (request: {
    mode: 'ask' | 'resume';
    prompt?: string;
    requestedActionType?: AiAdvisorActionType;
    displayLabel?: string;
    annotations?: AiHighlightAnnotation[];
  }) => void;
  onMarkHandled?: () => Promise<void>;
  onRefreshOverview: () => Promise<void>;
  onOverviewUpdated: (next: DealAiOverviewDTO) => void;
  onSelectSource?: (source: AiOverviewSourceKind) => void;
  toast: (options: {
    title: string;
    description?: string;
    type?: 'success' | 'error' | 'warning' | 'info';
  }) => void;
}

/**
 * Compact 1-row AI Overview launcher bar for /pipeline tabs (Activity, Gmail, WhatsApp, LINE).
 * Clicking anywhere on the bar or its expand button opens Left AI Mode where the full
 * interactive AI Overview bubble, Highlight-to-Ask, and isolated channel chat live.
 */
export function DealAiOverviewCard({
  dealId,
  scope = 'activity',
  overview,
  isLoading,
  canDecide,
  hasPendingAiPlan = false,
  advisorTurnCount = 0,
  onOpenAdvisor,
  onMarkHandled,
}: DealAiOverviewCardProps) {
  const [isMarkingHandled, setIsMarkingHandled] = useState(false);

  // Strict scope guard: never preview an overview belonging to another tab during fast switching
  const activeOverview =
    overview && (!overview.scope || overview.scope === scope) ? overview : null;

  const scopeTitleSuffix =
    scope === 'all'
      ? 'All Channels'
      : scope === 'gmail'
        ? 'Gmail'
        : scope === 'whatsapp'
          ? 'WhatsApp'
          : scope === 'line'
            ? 'LINE'
            : null;

  return (
    <AiOverviewShell
      variant="launcher"
      onLaunchAiMode={() => onOpenAdvisor({ mode: 'resume' })}
      scopeBadge={scopeTitleSuffix}
      content={activeOverview}
      isLoading={isLoading}
      resetKey={`${dealId}:${scope}`}
      headerActions={
        <>
          {advisorTurnCount > 0 && (
            <button
              type="button"
              onClick={() => onOpenAdvisor({ mode: 'resume' })}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#23437D]/60 hover:bg-[#23437D] text-[11px] font-medium text-[#E8F0FE] transition-colors cursor-pointer"
            >
              <span>AI Chat ({Math.ceil(advisorTurnCount / 2)})</span>
              <ArrowRight className="w-3 h-3" />
            </button>
          )}
          {hasPendingAiPlan && canDecide && onMarkHandled && (
            <button
              type="button"
              disabled={isMarkingHandled}
              onClick={async () => {
                if (isMarkingHandled) return;
                setIsMarkingHandled(true);
                try {
                  await onMarkHandled();
                } finally {
                  setIsMarkingHandled(false);
                }
              }}
              title="Mark unread alert as handled without posting an action"
              className="inline-flex items-center gap-1 px-2 py-1 rounded-full bg-[#303134] hover:bg-[#3A3C40] border border-[#4A4D52] text-[11px] font-medium text-[#E8EAED] transition-colors cursor-pointer disabled:opacity-40"
            >
              {isMarkingHandled ? (
                <Loader2 className="w-3 h-3 animate-spin text-[#C7F33C]" />
              ) : (
                <Check className="w-3 h-3 text-[#C7F33C]" />
              )}
              <span>Mark handled</span>
            </button>
          )}
        </>
      }
    />
  );
}
