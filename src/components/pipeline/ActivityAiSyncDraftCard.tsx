'use client';

import React, { useId, useState } from 'react';
import useSWR, { useSWRConfig } from 'swr';
import {
  AlertTriangle,
  Loader2,
  RefreshCw,
  Send,
  X,
} from 'lucide-react';
import { RoundCheckbox } from '@/components/ui/FormControls';
import {
  clearDealActivitySyncAfterPost,
  dismissDealActivitySyncDraft,
  generateDealActivitySyncDraft,
  getDealActivitySyncStatus,
  restoreDealActivitySyncDraft,
} from '@/lib/actions/ai-agent';
import type { ToastOptions } from '@/providers/DialogProvider';
import { addActivityLog } from '@/lib/actions/opportunity';
import type {
  ActivitySyncDraftCache,
  ActivitySyncStatusDTO,
} from '@/lib/ai-agent/activity-sync-core';
import type { ActivityLogWithRelations } from '@/lib/pipeline-activity-cache';
import type { OpportunityWithRelations } from '@/components/pipeline/KanbanCard';
import { isDueDateFulfilled } from '@/lib/business-days';
import { parseTierPrefix } from '@/lib/pipeline-update-quality';
import { clearPipelineCardActivitySync } from '@/lib/pipeline-board-alerts';

interface ActivityAiSyncDraftCardProps {
  dealId: string;
  companyId?: string | null;
  latestActivityId: string | null;
  authorName: string | null;
  onPosted: (persistedLog: ActivityLogWithRelations | null) => void;
  toast: (options: ToastOptions) => void;
}

const fetchSyncStatus = async (
  [, dealId]: readonly [string, string, string | null]
): Promise<ActivitySyncStatusDTO | null> => {
  const res = await getDealActivitySyncStatus(dealId);
  return res.success && res.data ? res.data : null;
};

function formatShortThaiDate(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString('th-TH', {
    day: 'numeric',
    month: 'short',
    timeZone: 'Asia/Bangkok',
  });
}

function ShimmerGeminiStar({ className = 'w-4 h-4' }: { className?: string }) {
  const gradId = useId();
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={`${className} shrink-0 crm-ai-shimmer-star`}
    >
      <defs>
        <linearGradient id={gradId} x1="3" y1="3" x2="21" y2="21" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#8AB4F8" />
          <stop offset="50%" stopColor="#B896F8" />
          <stop offset="100%" stopColor="#E2848E" />
        </linearGradient>
      </defs>
      <path
        d="M12 2C12.7 7.1 16.9 11.3 22 12C16.9 12.7 12.7 16.9 12 22C11.3 16.9 7.1 12.7 2 12C7.1 11.3 11.3 7.1 12 2Z"
        fill={`url(#${gradId})`}
      />
    </svg>
  );
}

/**
 * Purple Shimmer Human-in-the-Loop Activity Sync Card (`1B` On-Demand):
 * - 0 LLM tokens on card open: shows a compact purple shimmer strip when LINE/WhatsApp/Gmail
 *   has meaningful updates newer than the latest Activity log.
 * - On user click, drafts a concise 3-5 line Thai executive update grounded in Deal Core Memory
 *   with Edit / Dismiss / Post controls (authored by the salesperson who verifies & clicks Post).
 */
export const ActivityAiSyncDraftCard = React.memo(function ActivityAiSyncDraftCard({
  dealId,
  companyId = null,
  latestActivityId,
  authorName,
  onPosted,
  toast,
}: ActivityAiSyncDraftCardProps) {
  const { mutate: globalMutate } = useSWRConfig();
  const swrKey = ['deal-activity-sync-status', dealId, latestActivityId] as const;
  const { data: status, mutate: mutateStatus } = useSWR(swrKey, fetchSyncStatus, {
    revalidateOnFocus: false,
    revalidateOnReconnect: false,
    dedupingInterval: 30_000,
  });

  const [localDraft, setLocalDraft] = useState<ActivitySyncDraftCache | null>(null);
  const [editedText, setEditedText] = useState<string | null>(null);
  const [alsoClearSiblings, setAlsoClearSiblings] = useState(true);
  const [isDrafting, setIsDrafting] = useState(false);
  const [isPosting, setIsPosting] = useState(false);
  const [isDismissing, setIsDismissing] = useState(false);
  const [hiddenKey, setHiddenKey] = useState<string | null>(null);

  const resetKey = `${dealId}:${latestActivityId ?? 'none'}`;
  const [prevResetKey, setPrevResetKey] = useState(resetKey);
  if (resetKey !== prevResetKey) {
    setPrevResetKey(resetKey);
    setLocalDraft(null);
    setEditedText(null);
    setAlsoClearSiblings(true);
    setHiddenKey(null);
  }

  const serverDraftGenIso = status?.cachedDraft?.generatedAtIso ?? null;
  const [prevServerDraftGenIso, setPrevServerDraftGenIso] = useState<string | null>(
    serverDraftGenIso
  );
  if (serverDraftGenIso !== prevServerDraftGenIso) {
    setPrevServerDraftGenIso(serverDraftGenIso);
    if (serverDraftGenIso && localDraft?.generatedAtIso !== serverDraftGenIso) {
      setLocalDraft(null);
      setEditedText(null);
      setHiddenKey(null);
    }
  }

  const visibleToken = `${resetKey}:${serverDraftGenIso ?? 'none'}`;
  if (hiddenKey === visibleToken || !status) return null;

  const activeDraft = localDraft ?? status.cachedDraft;
  if (!status.hasNewerUpdates && !activeDraft) return null;

  const currentText = editedText ?? activeDraft?.draftText ?? '';
  const channelSummaryText = status.newerChannels
    .map((c) => `${c.label} (${c.newerCount})`)
    .join(' · ');
  const sinceLabel = formatShortThaiDate(status.latestActivityAtIso);

  const handleGenerate = async () => {
    if (isDrafting) return;
    setIsDrafting(true);
    try {
      const res = await generateDealActivitySyncDraft(dealId);
      if (res.success && res.data) {
        setLocalDraft(res.data);
        setEditedText(res.data.draftText);
        if (!res.data.isRelevantToDeal) {
          clearPipelineCardActivitySync(globalMutate, dealId);
        }
        void mutateStatus(
          (prev) =>
            prev
              ? { ...prev, cachedDraft: res.data ?? null, additionalNewerAfterDraftCount: 0 }
              : prev,
          false
        );
      } else {
        toast({
          title: 'ร่างอัปเดตไม่สำเร็จ',
          description: res.error || 'ไม่สามารถติดต่อ AI ได้ในขณะนี้',
          type: 'error',
        });
      }
    } finally {
      setIsDrafting(false);
    }
  };

  const handleDismiss = async () => {
    if (isDismissing) return;
    setIsDismissing(true);
    const snapshotStatus = status;
    const snapshotLocalDraft = localDraft;
    const snapshotEditedText = editedText;
    setLocalDraft(null);
    setEditedText(null);
    setHiddenKey(`${resetKey}:none`);
    clearPipelineCardActivitySync(globalMutate, dealId);
    try {
      const res = await dismissDealActivitySyncDraft(dealId, status.latestExternalAtIso);
      if (!res.success) {
        throw new Error(res.error || 'Dismiss failed');
      }
      void mutateStatus(
        (prev) => (prev ? { ...prev, hasNewerUpdates: false, cachedDraft: null } : prev),
        false
      );
      if (res.previousState) {
        const previousState = res.previousState;
        toast({
          title: 'ซ่อนแจ้งเตือน AI Sync แล้ว',
          description: 'สามารถกด Undo หรือเรียกคืนได้จากเมนู Actions ด้านบน',
          type: 'info',
          duration: 8000,
          action: {
            label: 'Undo',
            onClick: () => {
              setHiddenKey(null);
              setLocalDraft(snapshotLocalDraft);
              setEditedText(snapshotEditedText);
              void mutateStatus(snapshotStatus, false);
              void restoreDealActivitySyncDraft(dealId, previousState).then((restoreRes) => {
                if (restoreRes.success) {
                  void globalMutate(
                    (key) => Array.isArray(key) && key[0] === 'deal-activity-sync-status' && key[1] === dealId
                  );
                  void globalMutate(
                    (key) =>
                      Array.isArray(key) &&
                      (key[0] === 'pipeline-deals' || key[0] === 'board-gmail-alerts')
                  );
                } else {
                  toast({
                    title: 'กู้คืนไม่สำเร็จ',
                    description: restoreRes.error || 'ลองเรียกใหม่จากเมนู Actions ด้านบน',
                    type: 'error',
                  });
                }
              });
            },
          },
        });
      }
    } catch {
      setHiddenKey(null);
      setLocalDraft(snapshotLocalDraft);
      setEditedText(snapshotEditedText);
      toast({
        title: 'Dismiss ไม่สำเร็จ',
        description: 'ลองใหม่อีกครั้ง',
        type: 'error',
      });
    } finally {
      setIsDismissing(false);
    }
  };

  const handlePost = async () => {
    const finalText = currentText.trim();
    if (!finalText || isPosting) return;
    setIsPosting(true);
    try {
      const persisted = (await addActivityLog(dealId, finalText)) as ActivityLogWithRelations | null;
      const shouldClearSiblings = Boolean(
        activeDraft && activeDraft.siblingCount > 0 && alsoClearSiblings
      );
      await clearDealActivitySyncAfterPost(dealId, {
        syncedChannels: activeDraft?.sources,
        syncedThroughIso: activeDraft?.draftedThroughIso,
        alsoClearSiblingDeals: shouldClearSiblings,
      });
      clearPipelineCardActivitySync(
        globalMutate,
        dealId,
        shouldClearSiblings ? companyId : null
      );
      setHiddenKey(`${resetKey}:none`);
      setLocalDraft(null);
      setEditedText(null);
      void mutateStatus(
        (prev) => (prev ? { ...prev, hasNewerUpdates: false, cachedDraft: null } : prev),
        false
      );

      if (persisted) {
        const persistedTier = parseTierPrefix(persisted.content).tier;
        if (persistedTier !== '0H') {
          void globalMutate(
            (key) => Array.isArray(key) && key[0] === 'pipeline-deals',
            (currentData: OpportunityWithRelations[] | undefined) =>
              currentData?.map((opp) => {
                if (opp.id !== dealId) return opp;
                const resolvedDue =
                  opp.dueDate && isDueDateFulfilled(opp.dueDate, persisted.createdAt)
                    ? null
                    : opp.dueDate;
                return {
                  ...opp,
                  dueDate: resolvedDue as Date | null,
                  activityLogs: [
                    persisted as unknown as NonNullable<typeof opp.activityLogs>[number],
                    ...(opp.activityLogs || []),
                  ],
                };
              }),
            { revalidate: false }
          );
        }
      }
      void globalMutate((key) => Array.isArray(key) && key[0] === 'dashboard:leaderboard');
      void globalMutate((key) => Array.isArray(key) && key[0] === 'deal-ai-overview' && key[1] === dealId);
      onPosted(persisted);
      toast({
        title: 'โพสต์อัปเดตลง Activity แล้ว',
        description: authorName ? `บันทึกในชื่อ ${authorName}` : 'อัปเดตความคืบหน้าเรียบร้อย',
        type: 'success',
      });
    } catch (err) {
      toast({
        title: 'โพสต์ไม่สำเร็จ',
        description: err instanceof Error ? err.message : 'เกิดข้อผิดพลาดในการบันทึก Activity',
        type: 'error',
      });
    } finally {
      setIsPosting(false);
    }
  };

  // Stage 1 (0-token): Compact purple shimmer strip prompting the user to draft
  if (!activeDraft) {
    return (
      <div
        id="activity-ai-sync-card"
        className="crm-ai-shimmer-card rounded-2xl p-3.5 mt-4 flex flex-col gap-2.5"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0">
            <ShimmerGeminiStar className="w-4 h-4 mt-0.5" />
            <div className="min-w-0">
              <p className="text-[12.5px] font-semibold text-[#E8F0FE] leading-snug">
                พบความเคลื่อนไหวใหม่ใน {channelSummaryText || 'ช่องทางอื่น'}
                {sinceLabel ? ` (ใหม่กว่า Activity ${sinceLabel})` : ''}
              </p>
              <p className="text-[11.5px] text-slate-300/85 mt-0.5 leading-snug">
                ให้ AI สรุปร่างภาษาไทยสำหรับตรวจแก้ก่อนโพสต์ลง Activity
                {status.unscannedMediaCount > 0
                  ? ` · มี ${status.unscannedMediaCount} ไฟล์/รูปที่ยังไม่ OCR`
                  : ''}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void handleDismiss()}
            disabled={isDismissing || isDrafting}
            title="Dismiss"
            aria-label="Dismiss AI Activity sync suggestion"
            className="p-1 rounded-full text-slate-400 hover:text-slate-100 hover:bg-white/10 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={() => void handleDismiss()}
            disabled={isDismissing || isDrafting}
            className="h-7 px-3 rounded-lg text-[11.5px] font-medium text-slate-300 hover:text-white hover:bg-white/10 transition-colors cursor-pointer disabled:opacity-50"
          >
            Dismiss
          </button>
          <button
            type="button"
            onClick={() => void handleGenerate()}
            disabled={isDrafting}
            className="crm-ai-shimmer-btn h-7 px-3 rounded-lg text-[11.5px] font-semibold text-[#E8F0FE] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
          >
            {isDrafting ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>กำลังร่างสรุป...</span>
              </>
            ) : (
              <>
                <ShimmerGeminiStar className="w-3.5 h-3.5" />
                <span>ร่างสรุปลง Activity</span>
              </>
            )}
          </button>
        </div>
      </div>
    );
  }

  // Stage 2A: AI checked and determined newer external messages belong to another deal / noise
  if (!activeDraft.isRelevantToDeal) {
    return (
      <div
        id="activity-ai-sync-card"
        className="crm-ai-shimmer-card rounded-2xl p-3.5 mt-4 flex flex-col gap-2.5"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-start gap-2 min-w-0">
            <ShimmerGeminiStar className="w-4 h-4 mt-0.5" />
            <div className="min-w-0">
              <p className="text-[12.5px] font-semibold text-[#E8F0FE]">
                ข้อความล่าสุดอาจไม่เกี่ยวกับการ์ดนี้
              </p>
              <p className="text-[11.5px] text-slate-300/90 mt-0.5 leading-relaxed">
                {activeDraft.irrelevanceReason ||
                  'AI ตรวจสอบแล้วไม่พบความคืบหน้าใหม่ที่ตรงกับเป้าหมายของการ์ดนี้'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void handleDismiss()}
            className="p-1 rounded-full text-slate-400 hover:text-white hover:bg-white/10 cursor-pointer shrink-0"
            aria-label="Dismiss"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={() => void handleGenerate()}
            disabled={isDrafting}
            className="h-7 px-2.5 rounded-lg text-[11.5px] text-slate-300 hover:text-white hover:bg-white/10 inline-flex items-center gap-1 cursor-pointer"
          >
            <RefreshCw className={`w-3 h-3 ${isDrafting ? 'animate-spin' : ''}`} />
            <span>ลองร่างใหม่</span>
          </button>
          <button
            type="button"
            onClick={() => void handleDismiss()}
            className="h-7 px-3 rounded-lg bg-white/10 hover:bg-white/15 text-[11.5px] font-semibold text-slate-100 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      </div>
    );
  }

  // Stage 2B: Editable Thai Executive Summary Draft Card (Review -> Edit -> Post / Dismiss)
  return (
    <div
      id="activity-ai-sync-card"
      className="crm-ai-shimmer-card rounded-2xl p-4 mt-4 flex flex-col gap-3"
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2 min-w-0">
          <ShimmerGeminiStar className="w-4 h-4" />
          <span className="text-xs font-semibold text-[#E8F0FE]">
            AI Activity Sync Draft
          </span>
          <div className="flex items-center gap-1">
            {activeDraft.sources.map((src) => (
              <span
                key={src}
                className="px-1.5 py-0.5 rounded bg-[#1C1C1D]/80 border border-[#8AB4F8]/30 text-[10px] font-semibold text-[#C8DAFF]"
              >
                {src === 'WHATSAPP' ? 'WhatsApp' : src === 'GMAIL' ? 'Gmail' : 'LINE'}
              </span>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          {status.additionalNewerAfterDraftCount > 0 && (
            <button
              type="button"
              onClick={() => void handleGenerate()}
              disabled={isDrafting}
              className="h-6 px-2 rounded-full bg-[#8AB4F8]/15 border border-[#8AB4F8]/40 hover:bg-[#8AB4F8]/25 text-[10.5px] font-semibold text-[#E8F0FE] inline-flex items-center gap-1 cursor-pointer"
            >
              <RefreshCw className={`w-3 h-3 ${isDrafting ? 'animate-spin' : ''}`} />
              <span>อัปเดตร่าง (+{status.additionalNewerAfterDraftCount} ใหม่)</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void handleGenerate()}
            disabled={isDrafting}
            title="Regenerate draft"
            aria-label="Regenerate draft"
            className="p-1 rounded-full text-slate-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isDrafting ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Sibling Deal Caution Banner */}
      {activeDraft.hasSiblingWarning && (
        <div className="flex items-center gap-2 rounded-xl bg-amber-500/10 border border-amber-500/30 px-2.5 py-1.5 text-[11px] text-amber-200">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-amber-300" />
          <span>
            บริษัทนี้มีอีก {activeDraft.siblingCount} ดีลเปิดอยู่ — โปรดตรวจสอบว่าข้อความนี้ตรงกับการ์ดนี้ก่อนกด Post
          </span>
        </div>
      )}

      {/* Off-System WhatsApp Group / Phone Call Blind-Spot Warning */}
      {activeDraft.hasOffSystemWarning && (
        <div className="flex items-center gap-2 rounded-xl bg-amber-500/10 border border-amber-500/30 px-2.5 py-1.5 text-[11px] text-amber-200">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-amber-300" />
          <span>
            แชทมีการอ้างถึงกลุ่ม WhatsApp หรือการโทรคุยที่ระบบไม่ได้บันทึกเนื้อหา — โปรดตรวจสอบและเติมรายละเอียดเพิ่มเอง
          </span>
        </div>
      )}

      {/* Honest High-Volume Truncation Notice (Zero Silent Truncation) */}
      {activeDraft.truncationNotice && (
        <div className="flex items-center gap-2 rounded-xl bg-amber-500/10 border border-amber-500/30 px-2.5 py-1.5 text-[11px] text-amber-200">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-amber-300" />
          <span>{activeDraft.truncationNotice}</span>
        </div>
      )}

      {/* Body: Always-Editable Draft Box (Click directly to edit) */}
      <textarea
        value={currentText}
        onChange={(e) => setEditedText(e.target.value)}
        disabled={isPosting || isDrafting}
        rows={Math.min(10, Math.max(4, currentText.split('\n').length + 1))}
        aria-label="AI Activity Sync Draft content"
        className="w-full rounded-xl bg-[#1C1C1D]/70 border border-white/10 hover:border-white/20 focus:border-[#C7F33C] focus:bg-[#1C1C1D]/90 focus:outline-none px-3 py-2.5 text-[13px] text-slate-100 leading-relaxed resize-y transition-colors disabled:opacity-60"
      />

      {activeDraft.unscannedMediaLabels.length > 0 && (
        <p className="text-[11px] text-slate-300/80 leading-snug">
          หมายเหตุ: ยังไม่ได้อ่านเนื้อหาใน {activeDraft.unscannedMediaLabels.slice(0, 3).join(', ')}
        </p>
      )}

      {activeDraft.siblingCount > 0 && (
        <div className="pt-0.5">
          <RoundCheckbox
            size="sm"
            checked={alsoClearSiblings}
            onChange={setAlsoClearSiblings}
            disabled={isPosting}
            label={`ซ่อนแจ้งเตือนชุดนี้จากการ์ดพี่น้องอีก ${activeDraft.siblingCount} ใบด้วย`}
          />
        </div>
      )}

      {/* Footer Actions */}
      <div className="flex items-center justify-between gap-2 pt-0.5 flex-wrap">
        <button
          type="button"
          onClick={() => void handleDismiss()}
          disabled={isPosting || isDismissing}
          className="h-7 px-2.5 rounded-lg text-[11.5px] font-medium text-slate-300 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
        >
          Dismiss
        </button>

        <button
          type="button"
          onClick={() => void handlePost()}
          disabled={isPosting || !currentText.trim()}
          className="h-7 px-3.5 rounded-lg bg-[#C7F33C] hover:bg-[#b8e233] text-[#18191A] text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
        >
          {isPosting ? (
            <>
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              <span>Posting...</span>
            </>
          ) : (
            <>
              <Send className="w-3 h-3" />
              <span>{authorName ? `Post (${authorName})` : 'Post'}</span>
            </>
          )}
        </button>
      </div>
    </div>
  );
});
