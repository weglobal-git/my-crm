"use client";

import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowDown } from "lucide-react";
import { useSlideOverCompanion } from "./SlideOverPanel";
import {
  AiHighlightAnnotationLayer,
  type AiHighlightLayerHandle,
} from "./AiHighlightAnnotationLayer";
import type { AiHighlightAnnotation } from "@/lib/ai-agent/types";

const EMPTY_WORKSPACE_ANNOTATIONS: AiHighlightAnnotation[] = [];
const NOOP_CHANGE_ANNOTATIONS = () => {};

export interface ScrollableOverviewViewportProps {
  /**
   * Dedicated top AI Overview card rendered in normal flex flow (shrink-0) above the chat area.
   * Never floats over or clips messages; maintains identical horizontal inset & height across every tab.
   */
  topOverview?: React.ReactNode;
  /** Classes applied to the inner scrollable viewport div. */
  scrollClassName?: string;
  /** Classes applied to the flex column wrapping scrollable children. */
  contentClassName?: string;
  /** Snap immediately to bottom on tab open & when items finish loading (chat-first UX). */
  initialScrollToBottom?: boolean;
  /** Current item count so initial bottom-snap runs right when async data loads. */
  contentLength?: number;
  /** Increment to smoothly scroll to bottom (e.g. right after user sends a new message/update). */
  scrollToBottomTrigger?: number;
  /** Preserve exact viewport position when older items prepend at the top (e.g. Activity infinite scroll). */
  preserveScrollOnPrepend?: boolean;
  /** Accessible label & tooltip for the floating warp-to-bottom button. */
  warpBottomLabel?: string;
  /** Key that resets initial scroll state when switching cards/tabs/threads. */
  resetKey?: string;
  children: React.ReactNode;
}

/**
 * Shared Chat-First Split Viewport for Activity, Gmail, WhatsApp, and LINE drawer tabs:
 * 1. Renders `AI Overview` in a dedicated top flex slot (`shrink-0`) — NEVER overlaps or slices chat bubbles!
 * 2. Keeps the scrollable chat/activity area 100% unobstructed below, opening straight at the latest message at bottom.
 * 3. Stays pinned to bottom cleanly when the user toggles AI Overview between Compact / Expand / Hide while at bottom.
 * 4. Preserves scroll position when older history prepends at top, and shows a flat `Warp to bottom` (`↓`) button when scrolled up.
 */
export function ScrollableOverviewViewport({
  topOverview,
  scrollClassName = "flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-4 py-3.5 custom-scrollbar",
  contentClassName = "flex flex-col gap-3 min-w-0",
  initialScrollToBottom = true,
  contentLength = 0,
  scrollToBottomTrigger = 0,
  preserveScrollOnPrepend = false,
  warpBottomLabel = "Jump to latest",
  resetKey = "",
  children,
}: ScrollableOverviewViewportProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const contentInnerRef = useRef<HTMLDivElement | null>(null);

  const hasInitialSnappedRef = useRef(false);
  const wasNearBottomRef = useRef(true);
  const prevScrollHeightRef = useRef(0);
  const prevContentLenRef = useRef(contentLength);

  const [showWarpBottom, setShowWarpBottom] = useState(false);
  const workspaceHighlightRef = useRef<AiHighlightLayerHandle | null>(null);
  const { hasLeftCompanion, leftCompanionOpen, onWorkspaceHighlightAsk } =
    useSlideOverCompanion();
  const isOverviewDockedLeft = hasLeftCompanion && leftCompanionOpen;
  const [hasReturnedFromLeft, setHasReturnedFromLeft] = useState(false);
  const [prevDockedLeft, setPrevDockedLeft] = useState(isOverviewDockedLeft);
  if (isOverviewDockedLeft !== prevDockedLeft) {
    setPrevDockedLeft(isOverviewDockedLeft);
    if (!isOverviewDockedLeft) {
      setHasReturnedFromLeft(true);
    }
  }

  const [prevResetKey, setPrevResetKey] = useState(resetKey);
  if (resetKey !== prevResetKey) {
    setPrevResetKey(resetKey);
    setShowWarpBottom(false);
  }

  const recomputeScrollFlags = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    wasNearBottomRef.current = distanceFromBottom <= 72;
    const hasOverflow = el.scrollHeight > el.clientHeight + 120;
    const shouldShow = hasOverflow && distanceFromBottom > 120;
    setShowWarpBottom((prev) => (prev === shouldShow ? prev : shouldShow));
  }, []);

  // Reset initial-snap tracking whenever resetKey changes
  useEffect(() => {
    hasInitialSnappedRef.current = false;
    wasNearBottomRef.current = true;
    prevScrollHeightRef.current = 0;
    prevContentLenRef.current = 0;
  }, [resetKey]);

  // Snap immediately to bottom on first render with content (or preserve scroll when older items prepend at top)
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;

    if (initialScrollToBottom && !hasInitialSnappedRef.current) {
      if (contentLength > 0) {
        el.scrollTop = el.scrollHeight;
        hasInitialSnappedRef.current = true;
        wasNearBottomRef.current = true;
      }
    } else if (
      preserveScrollOnPrepend &&
      hasInitialSnappedRef.current &&
      contentLength > prevContentLenRef.current &&
      prevScrollHeightRef.current > 0 &&
      el.scrollTop < 140
    ) {
      const delta = el.scrollHeight - prevScrollHeightRef.current;
      if (delta > 0) {
        el.scrollTop += delta;
      }
    }

    prevScrollHeightRef.current = el.scrollHeight;
    prevContentLenRef.current = contentLength;
    const rafId = requestAnimationFrame(recomputeScrollFlags);
    return () => cancelAnimationFrame(rafId);
  }, [
    contentLength,
    initialScrollToBottom,
    preserveScrollOnPrepend,
    resetKey,
    recomputeScrollFlags,
  ]);

  // Smooth scroll to bottom when user sends a new message / activity update
  useEffect(() => {
    if (scrollToBottomTrigger <= 0) return;
    const el = scrollRef.current;
    if (!el) return;
    const rafId = requestAnimationFrame(() => {
      el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
      wasNearBottomRef.current = true;
    });
    return () => cancelAnimationFrame(rafId);
  }, [scrollToBottomTrigger]);

  // Keep chat pinned cleanly to bottom when AI Overview expands/hides or images finish loading
  useEffect(() => {
    const scrollEl = scrollRef.current;
    const innerEl = contentInnerRef.current;
    if (!scrollEl || typeof ResizeObserver === "undefined") return;

    const observer = new ResizeObserver(() => {
      if (initialScrollToBottom && hasInitialSnappedRef.current && wasNearBottomRef.current) {
        scrollEl.scrollTop = scrollEl.scrollHeight;
      }
      prevScrollHeightRef.current = scrollEl.scrollHeight;
      recomputeScrollFlags();
    });

    observer.observe(scrollEl);
    if (innerEl) observer.observe(innerEl);
    return () => observer.disconnect();
  }, [initialScrollToBottom, recomputeScrollFlags, resetKey]);

  const handleWarpToBottom = () => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
    wasNearBottomRef.current = true;
  };

  return (
    <div className="relative flex-1 min-h-0 flex flex-col overflow-hidden">
      {/* Dedicated Top Flex Slot for AI Overview — smoothly tucks into divider when Left AI Mode opens */}
      {topOverview && (
        <div
          data-ai-overview-right-slot="true"
          aria-hidden={isOverviewDockedLeft || undefined}
          className={`shrink-0 w-full bg-[#252728] grid lg:transition-[grid-template-rows,opacity,transform,padding] lg:duration-[300ms] lg:ease-[cubic-bezier(0.22,1,0.36,1)] ${
            isOverviewDockedLeft
              ? "p-1 lg:grid-rows-[0fr] lg:opacity-0 lg:-translate-x-5 lg:p-0 lg:pointer-events-none"
              : "p-1 lg:grid-rows-[1fr] lg:opacity-100 lg:translate-x-0"
          }`}
        >
          <div
            className={`min-h-0 overflow-hidden ${
              !isOverviewDockedLeft && hasReturnedFromLeft ? "crm-ai-launcher-return" : ""
            }`}
          >
            {topOverview}
          </div>
        </div>
      )}

      {/* 100% Unobstructed Scrollable Chat / Activity Area (with Highlight-to-Ask support) */}
      <div
        ref={scrollRef}
        onScroll={() => {
          recomputeScrollFlags();
          workspaceHighlightRef.current?.dismissFloating();
        }}
        className={scrollClassName}
      >
        <div ref={contentInnerRef} className={onWorkspaceHighlightAsk ? "min-w-0" : contentClassName}>
          {onWorkspaceHighlightAsk ? (
            <AiHighlightAnnotationLayer
              ref={workspaceHighlightRef}
              surface="workspace"
              highlightKey="crm-ai-workspace-pin"
              annotations={EMPTY_WORKSPACE_ANNOTATIONS}
              onChangeAnnotations={NOOP_CHANGE_ANNOTATIONS}
              onQuickAsk={onWorkspaceHighlightAsk}
              className={contentClassName}
            >
              {children}
            </AiHighlightAnnotationLayer>
          ) : (
            children
          )}
        </div>
      </div>

      {/* Floating Flat "Warp to Bottom" Button (shown whenever scrolled up away from latest) */}
      {showWarpBottom && (
        <button
          type="button"
          onClick={handleWarpToBottom}
          title={warpBottomLabel}
          aria-label={warpBottomLabel}
          className="absolute right-3.5 bottom-3 z-20 h-9 w-9 rounded-full bg-[#2C2E30] hover:bg-[#3A3B3C] border border-[#4E4F50] hover:border-[#C7F33C] text-slate-200 hover:text-[#C7F33C] flex items-center justify-center transition-colors cursor-pointer"
        >
          <ArrowDown className="w-4 h-4" />
        </button>
      )}
    </div>
  );
}
