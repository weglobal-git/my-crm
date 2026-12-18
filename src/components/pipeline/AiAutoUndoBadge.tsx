'use client';

import React, { useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { GeminiIcon } from '@/components/ui/GeminiIcon';
import { undoAiAutoActivityLog } from '@/lib/actions/ai-agent';

interface AiAutoUndoBadgeProps {
  dealId: string;
  activityLogId: string;
  onOptimisticRemove: () => void;
  onRollback: () => void;
  onSuccess?: () => void;
}

/**
 * Flat badge + 1-click Undo button displayed on Tier 1 AI Auto-Logged Activity comments.
 * Undoing removes the log, reconciles card due date, and feeds negative reinforcement to AI memory.
 */
export function AiAutoUndoBadge({
  dealId,
  activityLogId,
  onOptimisticRemove,
  onRollback,
  onSuccess,
}: AiAutoUndoBadgeProps) {
  const [isUndoing, setIsUndoing] = useState(false);

  const handleUndo = async () => {
    if (isUndoing) return;
    setIsUndoing(true);
    onOptimisticRemove();
    try {
      const res = await undoAiAutoActivityLog(dealId, activityLogId);
      if (!res.success) {
        throw new Error(res.error || 'Undo failed');
      }
      onSuccess?.();
    } catch {
      onRollback();
      setIsUndoing(false);
    }
  };

  return (
    <>
      <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full border bg-[#A78BFA]/15 text-[#A78BFA] border-[#A78BFA]/35">
        <GeminiIcon className="w-2.5 h-2.5" />
        AI Auto
      </span>
      <button
        type="button"
        disabled={isUndoing}
        onClick={() => void handleUndo()}
        title="Remove this auto-logged entry and teach AI not to repeat it"
        className="inline-flex items-center gap-1 text-[10px] font-medium px-2 py-0.5 rounded-full border border-[#4E4F50] text-slate-300 hover:text-white hover:border-rose-400/60 hover:bg-rose-500/10 transition-colors cursor-pointer disabled:opacity-40"
      >
        <RotateCcw className="w-2.5 h-2.5" />
        {isUndoing ? 'Undoing...' : 'Undo'}
      </button>
    </>
  );
}
