"use client";

import React, { useRef } from "react";
import { createPortal } from "react-dom";
import { OVERLAY_Z_INDEX } from "./overlay-tokens";
import { useOverlayTransition } from "./useOverlayTransition";

export interface MobileSheetShellProps {
  isOpen: boolean;
  onClose: () => void;
  ariaLabel?: string;
  /** Optional wrapper classes for responsive visibility (e.g. "md:hidden"). */
  visibilityClassName?: string;
  /** Sheet alignment: centered card (date/month pickers) or bottom sheet. */
  placement?: "center" | "bottom";
  layer?: "modal" | "nestedModal" | "modalOverlay";
  children: React.ReactNode;
}

/**
 * Canonical Mobile Picker / Sheet primitive:
 * - Replaces raw fixed inset-0 mobile pickers (CalendarDatePicker, MonthPicker, CalendarSelect, mobile popovers)
 * - Airbnb asymmetric fade+slide enter/exit + blur(8px) backdrop + LIFO ESC + body scroll lock
 * - Flat zero-shadow Dark CRM surface
 */
export function MobileSheetShell({
  isOpen,
  onClose,
  ariaLabel,
  visibilityClassName = "",
  placement = "center",
  layer = "modalOverlay",
  children,
}: MobileSheetShellProps) {
  const sheetRef = useRef<HTMLDivElement>(null);
  const { shouldRender, isVisible, isClient } = useOverlayTransition({
    isOpen,
    onClose,
    containerRef: sheetRef,
    closeOnEscape: true,
    lockBodyScroll: true,
    trapFocus: false,
  });

  if (!shouldRender || !isClient) return null;

  const z = OVERLAY_Z_INDEX[layer];
  const wrapperLayout =
    placement === "bottom"
      ? "items-end justify-center p-0"
      : "items-center justify-center p-3";

  return createPortal(
    <>
      <div
        className={`fixed inset-0 ${z.backdrop} bg-black/60 crm-overlay-backdrop ${
          isVisible ? "crm-overlay-backdrop-enter" : "crm-overlay-backdrop-exit"
        } ${visibilityClassName}`}
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        className={`fixed inset-0 ${z.panel} flex ${wrapperLayout} pointer-events-none ${visibilityClassName}`}
      >
        <div
          ref={sheetRef}
          role="dialog"
          aria-modal="true"
          aria-label={ariaLabel}
          tabIndex={-1}
          className={`pointer-events-auto w-full max-w-[480px] outline-none ${
            isVisible ? "crm-modal-enter" : "crm-modal-exit"
          }`}
          onClick={(e) => e.stopPropagation()}
        >
          {children}
        </div>
      </div>
    </>,
    document.body
  );
}
