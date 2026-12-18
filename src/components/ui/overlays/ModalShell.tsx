"use client";

import React, { useRef } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import {
  MODAL_SIZE_CLASSES,
  OVERLAY_Z_INDEX,
  type ModalSize,
} from "./overlay-tokens";
import { useOverlayTransition } from "./useOverlayTransition";

export interface ModalShellProps {
  isOpen: boolean;
  onClose: () => void;
  size?: ModalSize;
  layer?: "modal" | "nestedModal" | "confirm";
  title?: React.ReactNode;
  subtitle?: React.ReactNode;
  headerLeft?: React.ReactNode;
  headerRight?: React.ReactNode;
  hideHeader?: boolean;
  footer?: React.ReactNode;
  noBodyPadding?: boolean;
  closeOnBackdropClick?: boolean;
  closeOnEscape?: boolean;
  trapFocus?: boolean;
  /** Backdrop style: "dim" (default blur(8px) scrim) or "none" (non-blocking floating dialog e.g. drag-out calendar day list). */
  backdrop?: "dim" | "none";
  /** Enables @media print friendly expansion (hides backdrop & removes fixed clipping during window.print). */
  printable?: boolean;
  /** Optional DOM id on the top-level portaled modal wrapper (used by @media print selectors). */
  overlayId?: string;
  ariaLabel?: string;
  /** Optional non-width surface overrides (e.g. bg-[#1C1D1E] or h-[84vh]). Width classes are forbidden by Tier-2 guard. */
  surfaceClassName?: string;
  children: React.ReactNode;
}

/**
 * Canonical Center & Workspace Modal primitive:
 * - Strictly 2 standard widths: compact (480px) & default (960px), plus allowlisted workspace (1400px)
 * - Airbnb asymmetric fade + slide up/down motion (enter 380ms / exit 160ms, zero scale)
 * - GPU-composited blur(8px) backdrop with opacity fade in/out
 * - Flat zero-shadow Dark CRM surface (#252728 + #3A3B3C border + rounded-2xl)
 * - Portal to document.body, LIFO Escape stack, ref-counted body scroll lock
 */
export function ModalShell({
  isOpen,
  onClose,
  size = "default",
  layer = "modal",
  title,
  subtitle,
  headerLeft,
  headerRight,
  hideHeader = false,
  footer,
  noBodyPadding = false,
  closeOnBackdropClick = true,
  closeOnEscape = true,
  trapFocus = true,
  backdrop = "dim",
  printable = false,
  overlayId,
  ariaLabel,
  surfaceClassName = "",
  children,
}: ModalShellProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const { shouldRender, isVisible, isClient } = useOverlayTransition({
    isOpen,
    onClose,
    containerRef: dialogRef,
    closeOnEscape,
    lockBodyScroll: backdrop === "dim",
    trapFocus: backdrop === "dim" ? trapFocus : false,
  });

  if (!shouldRender || !isClient) return null;

  const z = OVERLAY_Z_INDEX[layer];
  const sizeClass = MODAL_SIZE_CLASSES[size];

  const printBackdrop = printable ? "print:hidden" : "";
  const printWrapper = printable
    ? "print:static print:inset-auto print:block print:p-0 print:pointer-events-auto print:bg-white"
    : "";
  const printSurface = printable
    ? "print:max-w-none print:w-full print:h-auto print:max-h-none print:rounded-none print:border-0 print:bg-white print:overflow-visible print:animate-none"
    : "";
  const printBody = printable
    ? "print:overflow-visible print:block print:p-0"
    : "";

  return createPortal(
    <>
      {backdrop === "dim" && (
        <div
          className={`fixed inset-0 ${z.backdrop} bg-black/70 crm-overlay-backdrop ${
            isVisible ? "crm-overlay-backdrop-enter" : "crm-overlay-backdrop-exit"
          } ${printBackdrop}`}
          onClick={closeOnBackdropClick ? onClose : undefined}
          aria-hidden="true"
        />
      )}

      <div
        id={overlayId}
        className={`fixed inset-0 ${z.panel} flex items-center justify-center p-3 sm:p-4 pointer-events-none ${printWrapper}`}
      >
        <div
          ref={dialogRef}
          role="dialog"
          aria-modal="true"
          aria-label={ariaLabel}
          tabIndex={-1}
          className={`pointer-events-auto relative w-full ${sizeClass} bg-[#252728] border border-[#3A3B3C] rounded-2xl overflow-hidden flex flex-col outline-none ${
            isVisible ? "crm-modal-enter" : "crm-modal-exit"
          } ${surfaceClassName} ${printSurface}`}
          onClick={(e) => e.stopPropagation()}
        >
          {!hideHeader && (
            <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-[#1C1C1D] shrink-0 print:hidden">
              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                {headerLeft}
                <div className="flex flex-col min-w-0">
                  {title && (
                    <div className="text-sm font-bold text-slate-100 truncate">
                      {title}
                    </div>
                  )}
                  {subtitle && (
                    <div className="text-xs text-slate-400 truncate mt-0.5">
                      {subtitle}
                    </div>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {headerRight}
                <button
                  type="button"
                  onClick={onClose}
                  className="p-1.5 text-slate-400 hover:text-slate-100 hover:bg-[#3A3B3C] rounded-lg transition-colors cursor-pointer"
                  aria-label="Close modal"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>
          )}

          <div
            className={
              noBodyPadding
                ? `flex-1 min-h-0 flex flex-col overflow-hidden ${printBody}`
                : `flex-1 min-h-0 overflow-y-auto custom-scrollbar p-5 ${printBody}`
            }
          >
            {children}
          </div>

          {footer && (
            <div className="px-5 py-3.5 border-t border-[#1C1C1D] shrink-0 print:hidden">
              {footer}
            </div>
          )}
        </div>
      </div>
    </>,
    document.body
  );
}
