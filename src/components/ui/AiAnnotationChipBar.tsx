'use client';

import React from 'react';
import { MessageSquareQuote, X } from 'lucide-react';
import type { AiHighlightAnnotation } from '@/lib/ai-agent/types';
import { truncateAnnotationLabel } from '@/lib/ai-agent/highlight-annotations';

export interface AiAnnotationChipBarProps {
  annotations: AiHighlightAnnotation[];
  onRemove: (id: string) => void;
  onClearAll?: () => void;
  compact?: boolean;
}

/**
 * Queued multi-highlight batch chips rendered directly above the AI composer
 * (AiOverviewShell input & DrawerChatDock.topBanner). Flat hairline surface, zero shadows.
 */
export function AiAnnotationChipBar({
  annotations,
  onRemove,
  onClearAll,
  compact = false,
}: AiAnnotationChipBarProps) {
  if (annotations.length === 0) return null;

  return (
    <div
      data-annotation-ignore="true"
      className={`flex flex-wrap items-center gap-1.5 ${compact ? 'mb-1.5' : 'px-0.5 pb-0.5'}`}
    >
      {annotations.map((ann) => (
        <div
          key={ann.id}
          className="group inline-flex items-start gap-2 max-w-[260px] rounded-xl bg-[#28292C] border border-[#4E4F50] px-2.5 py-1.5 text-left"
        >
          <span className="mt-0.5 w-4 h-4 rounded-full bg-[#2563EB] text-white text-[10px] font-semibold flex items-center justify-center shrink-0 tabular-nums">
            {ann.index}
          </span>
          <div className="min-w-0 flex-1 flex flex-col leading-snug">
            <span className="text-[11.5px] font-medium text-[#E8EAED] truncate">
              {ann.comment ? truncateAnnotationLabel(ann.comment, 34) : 'Explain this highlight'}
            </span>
            <span className="text-[10.5px] text-[#9AA0A6] truncate">
              &ldquo;{truncateAnnotationLabel(ann.exact, 36)}&rdquo;
            </span>
          </div>
          <button
            type="button"
            onClick={() => onRemove(ann.id)}
            title="Remove highlight pin"
            aria-label={`Remove pin ${ann.index}`}
            className="mt-0.5 p-0.5 rounded-full text-[#9AA0A6] hover:text-white hover:bg-[#3A3B3C] transition-colors cursor-pointer shrink-0"
          >
            <X className="w-3 h-3" />
          </button>
        </div>
      ))}

      {annotations.length > 1 && onClearAll && (
        <button
          type="button"
          onClick={onClearAll}
          className="px-2 py-1 rounded-full text-[10.5px] font-medium text-[#9AA0A6] hover:text-[#E8EAED] hover:bg-[#303134] transition-colors cursor-pointer shrink-0"
        >
          Clear all
        </button>
      )}
    </div>
  );
}

/**
 * Compact read-only pin summary rendered inside a user's sent turn bubble in AI Mode.
 */
export function AiTurnAnnotationBadges({
  annotations,
}: {
  annotations?: AiHighlightAnnotation[];
}) {
  if (!annotations || annotations.length === 0) return null;

  return (
    <div className="flex flex-col gap-1.5 mb-2">
      {annotations.map((ann) => (
        <div
          key={ann.id}
          className="flex items-start gap-2 rounded-xl bg-[#1F2023]/90 border border-[#3C4043] px-2.5 py-1.5"
        >
          <span className="mt-0.5 w-4 h-4 rounded-full bg-[#2563EB] text-white text-[10px] font-semibold flex items-center justify-center shrink-0 tabular-nums">
            {ann.index}
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1 text-[11px] text-[#9AA0A6]">
              <MessageSquareQuote className="w-3 h-3 shrink-0 text-[#8AB4F8]" />
              <span className="truncate">&ldquo;{truncateAnnotationLabel(ann.exact, 54)}&rdquo;</span>
            </div>
            {ann.comment && (
              <div className="text-[12.5px] text-[#E8EAED] mt-0.5 leading-snug">
                {ann.comment}
              </div>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}
