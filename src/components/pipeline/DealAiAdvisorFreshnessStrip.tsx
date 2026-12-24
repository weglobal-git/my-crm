'use client';

import React from 'react';
import { RefreshCw } from 'lucide-react';
import type {
  AiAdvisorActionType,
  AiAdvisorDraftAction,
  DealAiOverviewDTO,
} from '@/lib/ai-agent/types';
import type { AdvisorSlashCommandName } from '@/lib/ai-agent/slash-commands';
import { GeminiIcon } from '@/components/ui/GeminiIcon';

export function actionBadgeLabel(draft: AiAdvisorDraftAction): string {
  switch (draft.actionType) {
    case 'LOG_ACTIVITY':
      return 'Activity Update Draft';
    case 'CREATE_TODO':
      return 'To-Do Draft';
    case 'SET_DUE_DATE':
      return draft.dueDateIso ? `Due Date · ${draft.dueDateIso}` : 'Due Date Draft';
    case 'SEND_EXTERNAL_REPLY':
      return draft.channel === 'EMAIL'
        ? 'Gmail Reply Draft'
        : draft.channel === 'WHATSAPP_COEX'
          ? 'WhatsApp Reply Draft'
          : draft.channel === 'LINE_GROUP'
            ? 'LINE Reply Draft (Read-only)'
            : 'Customer Reply Draft';
  }
}

export function approveButtonLabel(draft: AiAdvisorDraftAction): string {
  switch (draft.actionType) {
    case 'LOG_ACTIVITY':
      return 'Approve & Post';
    case 'CREATE_TODO':
      return 'Approve & Save To-Do';
    case 'SET_DUE_DATE':
      return 'Approve Due Date';
    case 'SEND_EXTERNAL_REPLY':
      return draft.channel === 'EMAIL'
        ? 'Send via Gmail'
        : draft.channel === 'WHATSAPP_COEX'
          ? 'Send to WhatsApp'
          : draft.channel === 'LINE_GROUP'
            ? 'Copy for LINE'
            : 'Confirm Reply';
  }
}

export function buildOverviewSeedHistoryText(overview: DealAiOverviewDTO): string {
  const lead = [
    overview.leadBeforeHighlight,
    overview.highlightedPhrase,
    overview.leadAfterHighlight,
  ]
    .filter(Boolean)
    .join(' ');
  const bullets = overview.bullets.map((b) => `- ${b.label}: ${b.text}`).join('\n');
  return [lead, bullets, overview.closingNote || ''].filter(Boolean).join('\n');
}

interface DealAiSuggestedActionBarProps {
  suggestedNextCommand: AdvisorSlashCommandName | null | undefined;
  isAsking: boolean;
  onTriggerAction: (
    actionType: AiAdvisorActionType,
    prompt: string,
    displayLabel: string
  ) => void;
}

const COMMAND_CONFIG: Record<
  AdvisorSlashCommandName,
  { actionType: AiAdvisorActionType; label: string; prompt: string }
> = {
  reply: {
    actionType: 'SEND_EXTERNAL_REPLY',
    label: 'Draft Recommended Reply',
    prompt: 'Draft the recommended customer reply based on your analysis above.',
  },
  activity: {
    actionType: 'LOG_ACTIVITY',
    label: 'Sync Summary to Activity',
    prompt:
      'Draft a concise 2-sentence Activity update summarizing the latest verified progress from our analysis above so the team stays synced.',
  },
  todo: {
    actionType: 'CREATE_TODO',
    label: 'Create Recommended To-Do',
    prompt: 'Create a clear actionable To-Do item based on the recommended next step above.',
  },
  due: {
    actionType: 'SET_DUE_DATE',
    label: 'Set Follow-up Due Date',
    prompt: 'Propose the most appropriate follow-up Due Date based on the timeline above.',
  },
};

export const DealAiSuggestedActionBar = React.memo(
  function DealAiSuggestedActionBar({
    suggestedNextCommand,
    isAsking,
    onTriggerAction,
  }: DealAiSuggestedActionBarProps) {
    const primary = suggestedNextCommand ? COMMAND_CONFIG[suggestedNextCommand] : null;
    const showSyncToActivity = suggestedNextCommand !== 'activity';

    if (!primary && !showSyncToActivity) return null;

    return (
      <div
        data-annotation-ignore="true"
        className="flex flex-wrap items-center gap-2 pt-0.5"
      >
        {primary && (
          <button
            type="button"
            disabled={isAsking}
            onClick={() =>
              onTriggerAction(primary.actionType, primary.prompt, primary.label)
            }
            className="h-8 px-3.5 rounded-full bg-[#C7F33C]/12 border border-[#C7F33C]/30 hover:bg-[#C7F33C]/20 text-xs font-semibold text-[#C7F33C] inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
          >
            <GeminiIcon className="w-3.5 h-3.5 shrink-0" />
            <span>{primary.label}</span>
          </button>
        )}

        {showSyncToActivity && (
          <button
            type="button"
            disabled={isAsking}
            onClick={() =>
              onTriggerAction(
                'LOG_ACTIVITY',
                COMMAND_CONFIG.activity.prompt,
                'Sync to Activity'
              )
            }
            className="h-8 px-3 rounded-full border border-[#4E4F50] hover:bg-[#3A3B3C] text-xs font-medium text-slate-200 inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className="w-3 h-3 shrink-0 text-slate-400" />
            <span>Sync to Activity</span>
          </button>
        )}
      </div>
    );
  }
);
