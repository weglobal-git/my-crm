"use client";

import {
  useEffect,
  useEffectEvent,
  useState,
  useSyncExternalStore,
  type RefObject,
} from "react";
import { OVERLAY_EXIT_DURATION_MS } from "./overlay-tokens";

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

const overlayStack: symbol[] = [];
let activeScrollLocks = 0;
let savedBodyOverflow: string | null = null;

function acquireBodyScrollLock() {
  if (typeof document === "undefined") return;
  if (activeScrollLocks === 0) {
    savedBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
  }
  activeScrollLocks += 1;
}

function releaseBodyScrollLock() {
  if (typeof document === "undefined") return;
  activeScrollLocks = Math.max(0, activeScrollLocks - 1);
  if (activeScrollLocks === 0) {
    document.body.style.overflow = savedBodyOverflow ?? "";
    savedBodyOverflow = null;
  }
}

const emptySubscribe = () => () => {};

export interface UseOverlayTransitionOptions {
  isOpen: boolean;
  onClose: () => void;
  containerRef?: RefObject<HTMLElement | null>;
  exitDurationMs?: number;
  closeOnEscape?: boolean;
  lockBodyScroll?: boolean;
  trapFocus?: boolean;
  onKeyDown?: (event: KeyboardEvent) => void;
}

export interface UseOverlayTransitionResult {
  /** True while open OR playing the exit animation. Unmount when false. */
  shouldRender: boolean;
  /** True when entering/open, false when playing the exit animation. */
  isVisible: boolean;
  /** Hydration-safe flag for createPortal(..., document.body). */
  isClient: boolean;
}

/**
 * Single canonical overlay lifecycle hook:
 * - Keeps portal mounted during Airbnb exit animation before unmounting
 * - Manages LIFO Escape key stack across nested drawers/modals
 * - Ref-counted body scroll lock (safe with stacked overlays)
 * - Focus restoration and optional keyboard focus trap
 */
export function useOverlayTransition({
  isOpen,
  onClose,
  containerRef,
  exitDurationMs = OVERLAY_EXIT_DURATION_MS,
  closeOnEscape = true,
  lockBodyScroll = true,
  trapFocus = false,
  onKeyDown,
}: UseOverlayTransitionOptions): UseOverlayTransitionResult {
  const isClient = useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );
  const [shouldRender, setShouldRender] = useState(isOpen);

  if (isOpen && !shouldRender) {
    setShouldRender(true);
  }

  const handleCloseEvent = useEffectEvent(onClose);
  const handleCustomKeyDown = useEffectEvent((event: KeyboardEvent) => {
    onKeyDown?.(event);
  });

  // 1. Stay mounted until exit animation finishes, then cleanly unmount
  useEffect(() => {
    if (isOpen || !shouldRender) return;
    const timer = window.setTimeout(() => {
      setShouldRender(false);
    }, exitDurationMs);
    return () => window.clearTimeout(timer);
  }, [isOpen, shouldRender, exitDurationMs]);

  // 2. LIFO Escape stack, ref-counted scroll lock, focus trap & restoration
  useEffect(() => {
    if (!isOpen) return;

    const id = Symbol("crm-overlay");
    const previouslyFocused =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;

    overlayStack.push(id);
    if (lockBodyScroll) {
      acquireBodyScrollLock();
    }

    let focusFrame = 0;
    if (trapFocus && containerRef?.current) {
      focusFrame = requestAnimationFrame(() => {
        const container = containerRef.current;
        if (!container) return;
        const target =
          container.querySelector<HTMLElement>(FOCUSABLE_SELECTOR) || container;
        target.focus();
      });
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (overlayStack.at(-1) !== id) return;

      if (event.key === "Escape" && closeOnEscape) {
        event.preventDefault();
        event.stopPropagation();
        handleCloseEvent();
        return;
      }

      if (trapFocus && event.key === "Tab" && containerRef?.current) {
        const focusable = Array.from(
          containerRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
        ).filter(
          (el) =>
            !el.hasAttribute("disabled") &&
            el.getAttribute("aria-hidden") !== "true"
        );
        if (focusable.length === 0) {
          event.preventDefault();
          containerRef.current.focus();
          return;
        }
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
          return;
        }
        if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
          return;
        }
      }

      handleCustomKeyDown(event);
    };

    document.addEventListener("keydown", handleKeyDown, true);

    return () => {
      if (focusFrame) cancelAnimationFrame(focusFrame);
      document.removeEventListener("keydown", handleKeyDown, true);
      const idx = overlayStack.lastIndexOf(id);
      if (idx >= 0) overlayStack.splice(idx, 1);
      if (lockBodyScroll) {
        releaseBodyScrollLock();
      }
      if (previouslyFocused && previouslyFocused.isConnected) {
        previouslyFocused.focus();
      }
    };
  }, [isOpen, closeOnEscape, lockBodyScroll, trapFocus, containerRef]);

  return {
    shouldRender,
    isVisible: isOpen,
    isClient,
  };
}
