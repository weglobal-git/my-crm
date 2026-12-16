'use client';

import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, Check, Copy, Loader2, RotateCcw, Send } from 'lucide-react';
import { rewriteRawComment } from '@/lib/actions/ai-rewrite';
import { addActivityLog } from '@/lib/actions/opportunity';
import { GeminiIcon } from '@/components/ui/GeminiIcon';
import type { ActivityLogWithRelations } from '@/lib/pipeline-activity-cache';

export interface ActivityRewritePanelProps {
  isOpen: boolean;
  dealId: string;
  dealTopic?: string;
  companyName?: string | null;
  initialRawText?: string;
  onClose: () => void;
  onPostSuccess: (persistedLog?: ActivityLogWithRelations) => void;
  toast: (options: {
    title: string;
    description?: string;
    type?: 'success' | 'error' | 'warning' | 'info';
  }) => void;
}

/**
 * Full-height slide-in Rewrite drawer (same seamless transition & canvas as AI Mode).
 * Gives Sales generous reading/editing space for Paste -> Rewrite -> Post to Activity.
 */
export function ActivityRewritePanel({
  isOpen,
  dealId,
  dealTopic,
  companyName,
  initialRawText = '',
  onClose,
  onPostSuccess,
  toast,
}: ActivityRewritePanelProps) {
  const [internalIsOpen, setInternalIsOpen] = useState(false);
  const [rawText, setRawText] = useState(initialRawText);
  const [rewrittenText, setRewrittenText] = useState('');
  const [isRewriting, setIsRewriting] = useState(false);
  const [isPosting, setIsPosting] = useState(false);
  const [copied, setCopied] = useState(false);

  const drawerRef = useRef<HTMLDivElement>(null);
  const rawInputRef = useRef<HTMLTextAreaElement>(null);
  const outputRef = useRef<HTMLTextAreaElement>(null);

  // Render-time reset when switching deals or opening with fresh composer text
  const [prevSyncKey, setPrevSyncKey] = useState(`${dealId}:${isOpen}`);
  const nextSyncKey = `${dealId}:${isOpen}`;
  if (nextSyncKey !== prevSyncKey) {
    const prevDealId = prevSyncKey.split(':')[0];
    setPrevSyncKey(nextSyncKey);
    if (prevDealId !== dealId) {
      setRawText(initialRawText);
      setRewrittenText('');
    } else if (isOpen && initialRawText.trim() && !rawText.trim()) {
      setRawText(initialRawText);
    }
  }

  // Smooth double-rAF slide-in / slide-out transition (matches DealAiAdvisorDrawer)
  useEffect(() => {
    if (!isOpen) {
      const raf = requestAnimationFrame(() => setInternalIsOpen(false));
      return () => cancelAnimationFrame(raf);
    }
    let innerRaf = 0;
    const outerRaf = requestAnimationFrame(() => {
      innerRaf = requestAnimationFrame(() => {
        setInternalIsOpen(true);
      });
    });
    const focusTimer = setTimeout(() => {
      rawInputRef.current?.focus();
    }, 180);
    return () => {
      cancelAnimationFrame(outerRaf);
      cancelAnimationFrame(innerRaf);
      clearTimeout(focusTimer);
    };
  }, [isOpen]);

  // Escape slides Rewrite back to Activity without closing the parent Deal Drawer
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isRewriting && !isPosting) {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener('keydown', handleKeyDown, true);
    return () => {
      document.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [isOpen, isRewriting, isPosting, onClose]);

  const handleRewrite = async () => {
    const text = rawText.trim();
    if (!text || isRewriting) return;

    setIsRewriting(true);
    try {
      const res = await rewriteRawComment(dealId, text);
      if (res.success && res.rewrittenText) {
        setRewrittenText(res.rewrittenText);
        requestAnimationFrame(() => outputRef.current?.focus());
      } else {
        toast({
          title: 'Rewrite failed',
          description: res.message || res.error || 'Could not rewrite text.',
          type: 'error',
        });
      }
    } catch (err) {
      toast({
        title: 'Rewrite failed',
        description: err instanceof Error ? err.message : 'Unexpected error',
        type: 'error',
      });
    } finally {
      setIsRewriting(false);
    }
  };

  const handlePost = async () => {
    const finalContent = rewrittenText.trim();
    if (!finalContent || isPosting) return;

    setIsPosting(true);
    try {
      const created = await addActivityLog(dealId, finalContent);
      toast({
        title: 'Posted to Activity',
        description: 'Polished update saved to deal timeline.',
        type: 'success',
      });
      setRawText('');
      setRewrittenText('');
      onPostSuccess(created as unknown as ActivityLogWithRelations);
      onClose();
    } catch (err) {
      toast({
        title: 'Failed to post',
        description: err instanceof Error ? err.message : 'Unexpected error',
        type: 'error',
      });
    } finally {
      setIsPosting(false);
    }
  };

  const handleClear = () => {
    if (isRewriting || isPosting) return;
    setRawText('');
    setRewrittenText('');
    rawInputRef.current?.focus();
  };

  const hasContent = Boolean(rawText.trim() || rewrittenText.trim());

  const slideHost =
    typeof document !== 'undefined'
      ? document.getElementById('deal-panel-slide-host')
      : null;

  const slideCanvas = (
    <div
      ref={drawerRef}
      data-deal-slide-open={isOpen ? 'true' : undefined}
      aria-hidden={!isOpen}
      className={`absolute inset-0 z-30 bg-[#1F2023] flex flex-col overflow-hidden text-[#E8EAED] transition-transform duration-300 ease-[cubic-bezier(0.23,1,0.32,1)] ${
        internalIsOpen ? 'translate-x-0' : 'translate-x-full pointer-events-none'
      }`}
    >
      {/* Header inside the existing Deal Drawer */}
      <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-[#2E3034] shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={onClose}
            disabled={isRewriting || isPosting}
            aria-label="Back to Activity"
            className="p-1.5 rounded-full text-[#9AA0A6] hover:text-[#E8EAED] hover:bg-[#2B2C30] transition-colors cursor-pointer shrink-0 disabled:opacity-40"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <GeminiIcon className="w-4 h-4 text-[#8AB4F8] shrink-0" />
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="text-[14px] font-medium text-[#E8EAED] shrink-0">
              Rewrite to Activity
            </span>
            {(dealTopic || companyName) && (
              <span className="text-xs text-[#9AA0A6] truncate">
                · {dealTopic || companyName}
              </span>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {hasContent && (
            <button
              type="button"
              onClick={handleClear}
              disabled={isRewriting || isPosting}
              title="Clear text"
              className="px-2.5 py-1 rounded-full text-xs text-[#9AA0A6] hover:text-[#E8EAED] hover:bg-[#2B2C30] inline-flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-40"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Clear</span>
            </button>
          )}
        </div>
      </div>

          {/* Spacious Scrollable Body */}
          <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar px-5 py-5 flex flex-col gap-5">
            {/* Step 1: Raw Input */}
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <label className="text-xs font-medium text-[#BDC1C6]">
                  Raw chat or rough notes
                </label>
                <span className="text-[11px] text-[#9AA0A6] tabular-nums">
                  {rawText.trim().length > 0 ? `${rawText.trim().length.toLocaleString()} chars` : 'LINE / WhatsApp / Email / Call notes'}
                </span>
              </div>
              <textarea
                ref={rawInputRef}
                rows={rewrittenText ? 6 : 8}
                value={rawText}
                onChange={(e) => setRawText(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                    e.preventDefault();
                    void handleRewrite();
                  }
                }}
                placeholder="Paste copied customer chat, email thread, or rough call notes here..."
                className="w-full min-h-[160px] rounded-2xl bg-[#28292C] px-4 py-3.5 text-[14px] text-[#E8EAED] placeholder:text-[#9AA0A6] focus:outline-none focus:ring-1 focus:ring-[#8AB4F8]/50 resize-y leading-[1.65]"
              />
              <div className="flex items-center justify-between gap-2 pt-0.5">
                <span className="text-[11px] text-[#9AA0A6]">
                  Cmd/Ctrl + Enter to rewrite
                </span>
                <button
                  type="button"
                  disabled={isRewriting || !rawText.trim()}
                  onClick={() => void handleRewrite()}
                  className={`px-4 py-2 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                    rewrittenText
                      ? 'bg-[#2B2C30] hover:bg-[#383A40] text-[#E8EAED]'
                      : 'bg-[#5E97F6] hover:bg-[#74A7F8] text-[#1F2023]'
                  }`}
                >
                  {isRewriting ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <GeminiIcon className="w-3.5 h-3.5" />
                  )}
                  <span>{isRewriting ? 'Rewriting...' : rewrittenText ? 'Re-run Rewrite' : 'Rewrite'}</span>
                </button>
              </div>
            </div>

            {/* Step 2: Polished Result */}
            {isRewriting && !rewrittenText ? (
              <div className="rounded-2xl bg-[#28292C] px-4 py-5 flex items-center gap-3 text-[13px] text-[#9AA0A6]">
                <Loader2 className="w-4 h-4 animate-spin text-[#8AB4F8] shrink-0" />
                <span>Polishing into a clear CRM Activity update...</span>
              </div>
            ) : rewrittenText ? (
              <div className="flex flex-col gap-2 pt-4 border-t border-[#2E3034] flex-1 min-h-0">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-medium text-[#BDC1C6]">
                    Polished Activity update (editable)
                  </label>
                  <span className="text-[11px] text-[#9AA0A6]">
                    Review & edit before posting
                  </span>
                </div>
                <textarea
                  ref={outputRef}
                  rows={10}
                  value={rewrittenText}
                  onChange={(e) => setRewrittenText(e.target.value)}
                  className="w-full min-h-[220px] flex-1 rounded-2xl bg-[#28292C] px-4 py-3.5 text-[14px] text-[#E8EAED] focus:outline-none focus:ring-1 focus:ring-[#C7F33C]/60 resize-y leading-[1.75]"
                />
              </div>
            ) : null}
          </div>

          {/* Sticky Bottom Action Footer */}
          <div className="px-5 py-3.5 border-t border-[#2E3034] bg-[#1F2023] shrink-0 flex items-center justify-between gap-2">
            <button
              type="button"
              disabled={!rewrittenText.trim()}
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(rewrittenText);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1500);
                } catch {
                  // ignore clipboard permission error
                }
              }}
              className="px-3 py-2 rounded-full text-xs text-[#BDC1C6] hover:text-white hover:bg-[#28292C] inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-[#C7F33C]" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copied ? 'Copied' : 'Copy'}</span>
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                disabled={isRewriting || isPosting}
                className="px-3.5 py-2 rounded-full text-xs font-medium text-[#BDC1C6] hover:text-white hover:bg-[#28292C] transition-colors cursor-pointer disabled:opacity-40"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isPosting || isRewriting || !rewrittenText.trim()}
                onClick={() => void handlePost()}
                className="px-5 py-2 rounded-full text-xs font-semibold bg-[#C7F33C] hover:bg-[#b0d635] text-black inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              >
                {isPosting ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Send className="w-3.5 h-3.5" />
                )}
                <span>{isPosting ? 'Posting...' : 'Post to Activity'}</span>
              </button>
            </div>
          </div>
    </div>
  );

  return slideHost ? createPortal(slideCanvas, slideHost) : slideCanvas;
}
