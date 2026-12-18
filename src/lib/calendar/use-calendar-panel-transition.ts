"use client";

import { useEffect, useState } from 'react';

export const CALENDAR_PANEL_TRANSITION_MS = 300;

/** Keeps a calendar drawer mounted long enough to play the same enter/exit
 * transition used by EditDealPanel. */
export function useCalendarPanelTransition(isOpen: boolean) {
  const [shouldRender, setShouldRender] = useState(isOpen);
  const [isVisible, setIsVisible] = useState(false);

  if (isOpen && !shouldRender) {
    setShouldRender(true);
  }

  useEffect(() => {
    let firstFrame = 0;
    let secondFrame = 0;
    let unmountTimer: ReturnType<typeof setTimeout> | undefined;

    if (isOpen) {
      firstFrame = requestAnimationFrame(() => {
        secondFrame = requestAnimationFrame(() => setIsVisible(true));
      });
    } else {
      firstFrame = requestAnimationFrame(() => {
        setIsVisible(false);
      });
      unmountTimer = setTimeout(() => setShouldRender(false), CALENDAR_PANEL_TRANSITION_MS);
    }

    return () => {
      cancelAnimationFrame(firstFrame);
      cancelAnimationFrame(secondFrame);
      if (unmountTimer) clearTimeout(unmountTimer);
    };
  }, [isOpen]);

  return { shouldRender, isVisible };
}

export function calendarPanelBackdropClass(isVisible: boolean) {
  return `calendar-dialog-backdrop bg-black/50 crm-overlay-backdrop ${
    isVisible ? 'crm-overlay-backdrop-enter' : 'crm-overlay-backdrop-exit'
  }`;
}

export function calendarPanelMotionClass(isVisible: boolean) {
  return `calendar-dialog ${
    isVisible ? 'crm-drawer-right-enter' : 'crm-drawer-right-exit'
  }`;
}
