"use client";

import React, { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronLeft, ChevronRight, Download, X } from "lucide-react";
import { OVERLAY_Z_INDEX } from "./overlay-tokens";
import { useOverlayTransition } from "./useOverlayTransition";

export interface LightboxItem {
  url: string;
  name?: string;
}

export interface LightboxShellProps {
  isOpen: boolean;
  items: LightboxItem[];
  currentIndex: number;
  onIndexChange?: (index: number) => void;
  onClose: () => void;
}

/**
 * Canonical Image / Media Lightbox primitive:
 * - Airbnb fade+slide enter/exit + blur(8px) dark backdrop
 * - Caches last active image set so closing plays the full exit animation without blanking
 * - Keyboard navigation (ArrowLeft / ArrowRight / Escape) via useOverlayTransition
 * - Zero shadows, flat dark controls
 */
export function LightboxShell({
  isOpen,
  items,
  currentIndex,
  onIndexChange,
  onClose,
}: LightboxShellProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [cachedItems, setCachedItems] = useState<LightboxItem[]>(items);
  const [cachedIndex, setCachedIndex] = useState<number>(currentIndex);

  if (isOpen && items.length > 0 && cachedItems !== items) {
    setCachedItems(items);
  }
  if (isOpen && items.length > 0 && cachedIndex !== currentIndex) {
    setCachedIndex(currentIndex);
  }

  const displayItems = isOpen && items.length > 0 ? items : cachedItems;
  const displayIndex = isOpen && items.length > 0 ? currentIndex : cachedIndex;
  const safeIndex =
    displayItems.length > 0
      ? Math.min(Math.max(displayIndex, 0), displayItems.length - 1)
      : 0;
  const activeItem = displayItems[safeIndex] ?? null;
  const hasMultiple = displayItems.length > 1 && Boolean(onIndexChange);

  const { shouldRender, isVisible, isClient } = useOverlayTransition({
    isOpen: isOpen && items.length > 0,
    onClose,
    containerRef,
    closeOnEscape: true,
    lockBodyScroll: true,
    trapFocus: false,
    onKeyDown: (event) => {
      if (!hasMultiple || !onIndexChange) return;
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        onIndexChange(safeIndex > 0 ? safeIndex - 1 : displayItems.length - 1);
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        onIndexChange(safeIndex < displayItems.length - 1 ? safeIndex + 1 : 0);
      }
    },
  });

  if (!shouldRender || !isClient || !activeItem) return null;

  const z = OVERLAY_Z_INDEX.lightbox;

  return createPortal(
    <>
      <div
        className={`fixed inset-0 ${z.backdrop} bg-black/85 crm-overlay-backdrop ${
          isVisible ? "crm-overlay-backdrop-enter" : "crm-overlay-backdrop-exit"
        }`}
        onClick={onClose}
        aria-hidden="true"
      />

      <div
        ref={containerRef}
        role="dialog"
        aria-modal="true"
        aria-label={activeItem.name || "Image preview"}
        className={`fixed inset-0 ${z.panel} flex flex-col items-center justify-center p-4 pointer-events-none select-none`}
      >
        <div
          className={`pointer-events-auto relative flex flex-col items-center max-w-[92vw] max-h-[90vh] ${
            isVisible ? "crm-modal-enter" : "crm-modal-exit"
          }`}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-center justify-between gap-3 w-full mb-3">
            <div className="text-xs font-medium text-slate-200 truncate px-3 py-1.5 rounded-full bg-[#1C1C1D]/85 border border-[#3A3B3C]">
              {activeItem.name || "Preview"}
              {hasMultiple ? ` (${safeIndex + 1}/${displayItems.length})` : ""}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <a
                href={activeItem.url}
                download={activeItem.name || "image"}
                target="_blank"
                rel="noopener noreferrer"
                className="p-2 rounded-full bg-[#1C1C1D]/85 border border-[#3A3B3C] text-slate-200 hover:text-[#C7F33C] hover:border-[#4E4F50] transition-colors"
                aria-label="Download image"
              >
                <Download className="w-4 h-4" />
              </a>
              <button
                type="button"
                onClick={onClose}
                className="p-2 rounded-full bg-[#1C1C1D]/85 border border-[#3A3B3C] text-slate-200 hover:text-white hover:bg-[#3A3B3C] transition-colors cursor-pointer"
                aria-label="Close preview"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="relative flex items-center justify-center">
            {hasMultiple && onIndexChange && (
              <button
                type="button"
                onClick={() =>
                  onIndexChange(
                    safeIndex > 0 ? safeIndex - 1 : displayItems.length - 1
                  )
                }
                className="absolute left-3 z-10 p-2 rounded-full bg-[#1C1C1D]/85 border border-[#3A3B3C] text-slate-200 hover:text-white hover:bg-[#3A3B3C] transition-colors cursor-pointer"
                aria-label="Previous image"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>
            )}

            <img
              key={activeItem.url}
              src={activeItem.url}
              alt={activeItem.name || "Preview"}
              className="max-w-[90vw] max-h-[75vh] object-contain rounded-2xl border border-[#3A3B3C] bg-[#1C1C1D]"
            />

            {hasMultiple && onIndexChange && (
              <button
                type="button"
                onClick={() =>
                  onIndexChange(
                    safeIndex < displayItems.length - 1 ? safeIndex + 1 : 0
                  )
                }
                className="absolute right-3 z-10 p-2 rounded-full bg-[#1C1C1D]/85 border border-[#3A3B3C] text-slate-200 hover:text-white hover:bg-[#3A3B3C] transition-colors cursor-pointer"
                aria-label="Next image"
              >
                <ChevronRight className="w-5 h-5" />
              </button>
            )}
          </div>

          {hasMultiple && onIndexChange && (
            <div className="mt-3 bg-[#1C1C1D]/85 border border-[#3A3B3C] p-1.5 rounded-2xl flex items-center gap-2 overflow-x-auto max-w-[90vw]">
              {displayItems.map((item, idx) => (
                <button
                  key={`${item.url}-${idx}`}
                  type="button"
                  onClick={() => onIndexChange(idx)}
                  className={`w-10 h-10 rounded-lg overflow-hidden border-2 transition-colors cursor-pointer shrink-0 ${
                    idx === safeIndex
                      ? "border-[#C7F33C]"
                      : "border-transparent opacity-55 hover:opacity-100 hover:border-slate-500"
                  }`}
                >
                  <img
                    src={item.url}
                    alt={item.name || ""}
                    className="w-full h-full object-cover"
                  />
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </>,
    document.body
  );
}
