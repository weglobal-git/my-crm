'use client';

import React, {
  forwardRef,
  useCallback,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { ArrowUp, Trash2, X } from 'lucide-react';
import { GeminiIcon } from '@/components/ui/GeminiIcon';
import type { AiHighlightAnnotation } from '@/lib/ai-agent/types';
import {
  HIGHLIGHT_MAX_BATCH_COUNT,
  reindexAnnotations,
  truncateAnnotationLabel,
} from '@/lib/ai-agent/highlight-annotations';
import {
  captureSelectionInContainer,
  clearCssCustomHighlight,
  resolveAndMeasureAnnotations,
  syncCssCustomHighlight,
  type CapturedHighlightSelection,
  type MeasuredPinBadge,
} from '@/lib/ai-agent/css-highlight-dom';

const DRAFT_SELECTION_HIGHLIGHT_KEY = 'crm-ai-draft-selection';

export interface AiHighlightLayerHandle {
  /** Re-syncs CSS Custom Highlights & pin coordinates immediately after external mutations */
  syncVisuals: (nextAnnotations: AiHighlightAnnotation[]) => void;
  /** Dismisses any active floating Ask AI trigger or comment popover */
  dismissFloating: () => void;
}

export interface AiHighlightAnnotationLayerProps {
  surface: 'overview' | 'advisor' | 'workspace';
  highlightKey: 'crm-ai-overview-pin' | 'crm-ai-mode-pin' | 'crm-ai-workspace-pin';
  annotations: AiHighlightAnnotation[];
  onChangeAnnotations: (next: AiHighlightAnnotation[]) => void;
  /** Optional 1-step Quick Ask mode (used in right workspace feeds): immediately sends highlight to AI Mode */
  onQuickAsk?: (annotation: AiHighlightAnnotation) => void;
  disabled?: boolean;
  className?: string;
  children: React.ReactNode;
}

/**
 * Zero-DOM-mutation Highlight-to-Ask annotation layer built on:
 * - W3C Web Annotation `TextQuoteSelector` (`exact`, `prefix`, `suffix`)
 * - W3C CSS Custom Highlight API (`CSS.highlights` / `::highlight(...)`)
 * - Multi-pin batching (`1`, `2`, `3`...) with flat zero-shadow popovers
 * - Selection-Fatigue safe: never blocks native Cmd+C copy; closes on copy/Esc/outside click.
 */
export const AiHighlightAnnotationLayer = forwardRef<
  AiHighlightLayerHandle,
  AiHighlightAnnotationLayerProps
>(function AiHighlightAnnotationLayer(
  {
    surface,
    highlightKey,
    annotations,
    onChangeAnnotations,
    onQuickAsk,
    disabled = false,
    className = '',
    children,
  },
  ref
) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const mouseUpRafRef = useRef<number | null>(null);
  const annotationsRef = useRef<AiHighlightAnnotation[]>(annotations);
  annotationsRef.current = annotations;

  const [pins, setPins] = useState<MeasuredPinBadge[]>([]);
  const [triggerSel, setTriggerSel] = useState<CapturedHighlightSelection | null>(null);
  const [commentSel, setCommentSel] = useState<CapturedHighlightSelection | null>(null);
  const [commentInput, setCommentInput] = useState('');
  const [inspectedPinId, setInspectedPinId] = useState<string | null>(null);

  const syncVisuals = useCallback(
    (list: AiHighlightAnnotation[]) => {
      const containerEl = containerRef.current;
      if (!containerEl || list.length === 0) {
        clearCssCustomHighlight(highlightKey);
        setPins([]);
        return;
      }
      const { ranges, pins: measured } = resolveAndMeasureAnnotations(containerEl, list);
      syncCssCustomHighlight(highlightKey, ranges);
      setPins(measured);
    },
    [highlightKey]
  );

  const dismissFloating = useCallback(() => {
    setTriggerSel(null);
    setCommentSel(null);
    setCommentInput('');
    setInspectedPinId(null);
    clearCssCustomHighlight(DRAFT_SELECTION_HIGHLIGHT_KEY);
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      syncVisuals,
      dismissFloating,
    }),
    [syncVisuals, dismissFloating]
  );

  const syncVisualsRef = useRef(syncVisuals);
  syncVisualsRef.current = syncVisuals;
  const dismissFloatingRef = useRef(dismissFloating);
  dismissFloatingRef.current = dismissFloating;

  // React 19 ref cleanup callback: manages global listeners & CSS.highlights cleanup with 0 useEffect
  const bindContainerRef = useCallback(
    (el: HTMLDivElement | null) => {
      containerRef.current = el;
      if (!el) return;

      const onResize = () => syncVisualsRef.current(annotationsRef.current);
      const onKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          dismissFloatingRef.current();
        }
      };
      const onPointerDown = (e: PointerEvent) => {
        const target = e.target as Node | null;
        if (!target) return;
        if (popoverRef.current?.contains(target)) return;
        if (mouseUpRafRef.current !== null) {
          cancelAnimationFrame(mouseUpRafRef.current);
          mouseUpRafRef.current = null;
        }
        // Immediately dismiss any open "Ask AI" trigger/popover on the very first click
        // anywhere outside the popover (whether inside or outside the text container).
        dismissFloatingRef.current();
      };

      window.addEventListener('resize', onResize, { passive: true });
      document.addEventListener('keydown', onKeyDown);
      document.addEventListener('pointerdown', onPointerDown);

      if (annotationsRef.current.length > 0) {
        queueMicrotask(() => syncVisualsRef.current(annotationsRef.current));
      }

      return () => {
        if (mouseUpRafRef.current !== null) {
          cancelAnimationFrame(mouseUpRafRef.current);
          mouseUpRafRef.current = null;
        }
        window.removeEventListener('resize', onResize);
        document.removeEventListener('keydown', onKeyDown);
        document.removeEventListener('pointerdown', onPointerDown);
        clearCssCustomHighlight(highlightKey);
        clearCssCustomHighlight(DRAFT_SELECTION_HIGHLIGHT_KEY);
      };
    },
    [highlightKey]
  );

  const handleMouseUp = () => {
    if (disabled || !containerRef.current) return;
    if (!onQuickAsk && annotations.length >= HIGHLIGHT_MAX_BATCH_COUNT) return;
    if (mouseUpRafRef.current !== null) {
      cancelAnimationFrame(mouseUpRafRef.current);
    }
    // Wait 1 frame so Chrome/Safari finishes collapsing single-click selections before inspecting
    mouseUpRafRef.current = requestAnimationFrame(() => {
      mouseUpRafRef.current = null;
      if (!containerRef.current) return;
      const captured = captureSelectionInContainer(containerRef.current);
      if (!captured) {
        setTriggerSel(null);
        return;
      }
      setInspectedPinId(null);
      setCommentSel(null);
      clearCssCustomHighlight(DRAFT_SELECTION_HIGHLIGHT_KEY);
      setTriggerSel(captured);
    });
  };

  const handleOpenCommentBox = () => {
    if (!triggerSel) return;
    const active = triggerSel;
    setTriggerSel(null);
    setCommentSel(active);
    setCommentInput('');
    // Keep visual highlight painted via W3C CSS Custom Highlight API while input takes focus
    syncCssCustomHighlight(DRAFT_SELECTION_HIGHLIGHT_KEY, [active.clonedRange]);
    window.getSelection()?.removeAllRanges();
  };

  const handleCommitComment = () => {
    if (!commentSel) return;
    const newItem: AiHighlightAnnotation = {
      id: `pin_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      index: onQuickAsk ? 1 : annotations.length + 1,
      surface,
      sourceTurnId: commentSel.sourceTurnId,
      exact: commentSel.exact,
      prefix: commentSel.prefix,
      suffix: commentSel.suffix,
      surroundingText: commentSel.surroundingText,
      comment: commentInput.trim(),
    };
    setCommentSel(null);
    setCommentInput('');
    clearCssCustomHighlight(DRAFT_SELECTION_HIGHLIGHT_KEY);
    if (onQuickAsk) {
      onQuickAsk(newItem);
      return;
    }
    const next = reindexAnnotations([...annotations, newItem]);
    onChangeAnnotations(next);
    syncVisuals(next);
  };

  const handleRemovePin = (id: string) => {
    const next = reindexAnnotations(annotations.filter((a) => a.id !== id));
    setInspectedPinId(null);
    onChangeAnnotations(next);
    syncVisuals(next);
  };

  const inspectedAnnotation = inspectedPinId
    ? annotations.find((a) => a.id === inspectedPinId) ?? null
    : null;
  const inspectedPinPos = inspectedPinId
    ? pins.find((p) => p.id === inspectedPinId) ?? null
    : null;

  const canPortal = typeof document !== 'undefined';

  return (
    <div
      ref={bindContainerRef}
      onMouseUp={handleMouseUp}
      onCopy={() => {
        // Selection-fatigue guard: never interrupt Cmd+C copy workflows
        setTriggerSel(null);
      }}
      className={`relative ${className}`}
    >
      {children}

      {/* Numbered Pin Badges (1, 2, 3...) — positioned inside relative wrapper so they scroll at 60fps */}
      {pins.map((pin) => (
        <button
          key={pin.id}
          type="button"
          data-annotation-ignore="true"
          onClick={(e) => {
            e.stopPropagation();
            setTriggerSel(null);
            setCommentSel(null);
            clearCssCustomHighlight(DRAFT_SELECTION_HIGHLIGHT_KEY);
            setInspectedPinId((prev) => (prev === pin.id ? null : pin.id));
          }}
          style={{ top: `${pin.top}px`, left: `${pin.left}px` }}
          title="View or remove highlight pin"
          aria-label={`Highlight pin ${pin.index}`}
          className="absolute z-20 w-5 h-5 rounded-full bg-[#2563EB] hover:bg-[#3B82F6] border border-[#93C5FD]/60 text-white text-[10.5px] font-semibold flex items-center justify-center cursor-pointer transition-colors select-none tabular-nums"
        >
          {pin.index}
        </button>
      ))}

      {/* Preview Pin Badge while composing a new highlight comment */}
      {commentSel && (
        <span
          data-annotation-ignore="true"
          style={{ top: `${commentSel.pinTop}px`, left: `${commentSel.pinLeft}px` }}
          className="absolute z-20 w-5 h-5 rounded-full bg-[#2563EB] border border-[#93C5FD]/70 text-white text-[10.5px] font-semibold flex items-center justify-center pointer-events-none select-none tabular-nums"
        >
          {annotations.length + 1}
        </span>
      )}

      {/* Inline Pin Inspector Popover when clicking an existing numbered pin */}
      {inspectedAnnotation && inspectedPinPos && (
        <div
          ref={popoverRef}
          data-annotation-ignore="true"
          style={{
            top: `${Math.max(4, inspectedPinPos.top + 24)}px`,
            left: `${Math.max(4, Math.min(inspectedPinPos.left - 110, 220))}px`,
          }}
          className="absolute z-30 w-64 rounded-xl bg-[#252728] border border-[#4E4F50] p-2.5 flex flex-col gap-1.5 text-left"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-[#8AB4F8]">
              Pin #{inspectedAnnotation.index}
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => handleRemovePin(inspectedAnnotation.id)}
                title="Remove pin"
                aria-label="Remove pin"
                className="p-1 rounded-md text-[#9AA0A6] hover:text-red-400 hover:bg-[#3A3B3C] cursor-pointer"
              >
                <Trash2 className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={() => setInspectedPinId(null)}
                aria-label="Close"
                className="p-1 rounded-md text-[#9AA0A6] hover:text-white hover:bg-[#3A3B3C] cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          </div>
          <p className="text-[11px] text-[#9AA0A6] leading-snug">
            &ldquo;{truncateAnnotationLabel(inspectedAnnotation.exact, 90)}&rdquo;
          </p>
          <p className="text-[12px] text-[#E8EAED] leading-snug">
            {inspectedAnnotation.comment || 'Explain this highlight in detail'}
          </p>
        </div>
      )}

      {/* Floating "Ask AI" Trigger Popover (Fixed Portal — never clipped by overflow) */}
      {canPortal &&
        triggerSel &&
        createPortal(
          <div
            ref={popoverRef}
            data-annotation-ignore="true"
            style={{
              top: `${triggerSel.popoverTop}px`,
              left: `${triggerSel.popoverLeft}px`,
              transform: 'translate(-50%, -100%)',
            }}
            className="fixed z-[120] inline-flex items-center rounded-full bg-[#28292C] border border-[#4E4F50] p-0.5"
          >
            <button
              type="button"
              onMouseDown={(e) => {
                // Prevent native selection clear before click fires
                e.preventDefault();
              }}
              onClick={handleOpenCommentBox}
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[12px] font-medium text-[#E8EAED] hover:bg-[#3A3B3C] transition-colors cursor-pointer"
            >
              <GeminiIcon className="w-3.5 h-3.5 text-[#8AB4F8] shrink-0" />
              <span>Ask AI</span>
            </button>
          </div>,
          document.body
        )}

      {/* Floating Comment Input Popover (Fixed Portal — exact pill UX matching Screenshots #5–6) */}
      {canPortal &&
        commentSel &&
        createPortal(
          <div
            ref={popoverRef}
            data-annotation-ignore="true"
            style={{
              top: `${Math.max(54, commentSel.popoverTop)}px`,
              left: `${Math.max(168, Math.min(window.innerWidth - 168, commentSel.popoverLeft))}px`,
              transform: 'translate(-50%, -100%)',
            }}
            className="fixed z-[120] w-[310px] max-w-[calc(100vw-24px)] rounded-full bg-[#28292C] border border-[#4E4F50] focus-within:border-[#8AB4F8] pl-3.5 pr-1.5 py-1.5 flex items-center gap-1.5"
          >
            <input
              type="text"
              autoFocus
              value={commentInput}
              onChange={(e) => setCommentInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleCommitComment();
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  dismissFloating();
                }
              }}
              placeholder={
                onQuickAsk ? 'Ask AI about this highlight...' : 'Add an optional comment...'
              }
              className="flex-1 min-w-0 bg-transparent text-[13px] text-[#E8EAED] placeholder:text-[#9AA0A6] focus:outline-none"
            />
            <button
              type="button"
              onClick={handleCommitComment}
              title={onQuickAsk ? 'Ask AI (Enter)' : 'Pin question (Enter)'}
              aria-label={onQuickAsk ? 'Ask AI about highlight' : 'Pin highlight question'}
              className="w-7 h-7 rounded-full bg-[#E8EAED] hover:bg-white text-[#111317] flex items-center justify-center shrink-0 cursor-pointer transition-colors"
            >
              <ArrowUp className="w-3.5 h-3.5" />
            </button>
          </div>,
          document.body
        )}
    </div>
  );
});
