"use client";

import React, { createContext, useContext, useMemo, useRef } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { IconMap } from "@/lib/menu-registry";
import { useSwipeToClose } from "@/hooks/useSwipeToClose";
import {
  OVERLAY_Z_INDEX,
  resolveDrawerWidthClass,
  type DrawerSize,
} from "./overlays/overlay-tokens";
import { useOverlayTransition } from "./overlays/useOverlayTransition";
import type { AiHighlightAnnotation } from "@/lib/ai-agent/types";

export interface SlideOverCompanionContextValue {
  hasLeftCompanion: boolean;
  leftCompanionOpen: boolean;
  onWorkspaceHighlightAsk?: (annotation: AiHighlightAnnotation) => void;
}

const SlideOverCompanionContext = createContext<SlideOverCompanionContextValue>({
  hasLeftCompanion: false,
  leftCompanionOpen: false,
  onWorkspaceHighlightAsk: undefined,
});

export function useSlideOverCompanion(): SlideOverCompanionContextValue {
  return useContext(SlideOverCompanionContext);
}

export interface SlideOverTab {
  key: string;
  label: string;
  icon?: React.ElementType | string;
}

export interface SlideOverPanelProps {
  isOpen: boolean;
  onClose: () => void;
  title?: React.ReactNode;
  subtitle?: React.ReactNode;
  headerRight?: React.ReactNode;
  subBar?: React.ReactNode;
  footer?: React.ReactNode;
  tabs?: SlideOverTab[];
  activeTab?: string;
  onTabChange?: (tabKey: string) => void;
  onTabHover?: (tabKey: string) => void;
  /** Strictly 2 canonical right-drawer sizes: "compact" (480px) | "default" (640px). */
  size?: DrawerSize;
  /** Canonical z-index layer (preferred over legacy zIndexLevel). */
  layer?: "drawer" | "subDrawer" | "modalOverlay";
  /** Legacy z-index selector kept for backwards compatibility. */
  zIndexLevel?: "default" | "modal-overlay";
  side?: "right" | "left";
  hideHeader?: boolean;
  noBodyPadding?: boolean;
  bottomDockId?: string;
  /** Optional floating top-center pill straddling the desktop top border of the drawer (e.g. Account badge). */
  topBadge?: React.ReactNode;
  /** Optional smooth left-expanding split companion host (e.g. side-by-side AI Mode or Document Preview on desktop). */
  leftCompanionOpen?: boolean;
  leftCompanionHostId?: string;
  /** Companion width preset on desktop lg+: "ai" (480px) or "document" (720px A4 preview). */
  leftCompanionWidth?: "ai" | "document";
  /** Optional Highlight-to-Ask callback for right workspace feeds (Activity / Gmail / WhatsApp / LINE). */
  onWorkspaceHighlightAsk?: (annotation: AiHighlightAnnotation) => void;
  ariaLabel?: string;
  ariaLabelledBy?: string;
  closeOnBackdropClick?: boolean;
  closeOnEscape?: boolean;
  trapFocus?: boolean;
  disableSwipe?: boolean;
  children: React.ReactNode;
}

/**
 * Canonical Slide-Over Drawer primitive (Flat Dark CRM · Airbnb Asymmetric Motion):
 * - Strictly 2 right-side widths: compact (480px) & default (640px); left nav uses fixed 256px
 * - Floating rounded card on desktop (md:inset-y-4 md:right-4 md:rounded-2xl), fullscreen on mobile
 * - Airbnb fade+slide in/out (enter 360ms / exit 160ms, zero scale) + blur(8px) backdrop
 * - Portal to document.body, role="dialog", LIFO Escape stack, ref-counted body scroll lock
 * - Zero shadows
 */
export function SlideOverPanel({
  isOpen,
  onClose,
  title,
  subtitle,
  headerRight,
  subBar,
  footer,
  tabs,
  activeTab,
  onTabChange,
  onTabHover,
  size = "default",
  layer,
  zIndexLevel = "default",
  side = "right",
  hideHeader = false,
  noBodyPadding = false,
  bottomDockId,
  topBadge,
  leftCompanionOpen = false,
  leftCompanionHostId,
  leftCompanionWidth = "ai",
  onWorkspaceHighlightAsk,
  ariaLabel,
  ariaLabelledBy,
  closeOnBackdropClick = true,
  closeOnEscape = true,
  trapFocus = false,
  disableSwipe = false,
  children,
}: SlideOverPanelProps) {
  const panelRef = useRef<HTMLDivElement>(null);

  const { shouldRender, isVisible, isClient } = useOverlayTransition({
    isOpen,
    onClose,
    containerRef: panelRef,
    closeOnEscape,
    lockBodyScroll: true,
    trapFocus,
  });

  const { dragOffset, isDragging, isDismissed, swipeHandlers } = useSwipeToClose({
    onClose,
    isOpen: isOpen && !disableSwipe && side === "right",
  });

  const hasLeftCompanion = Boolean(leftCompanionHostId && side === "right");

  const companionContextValue = useMemo(
    () => ({ hasLeftCompanion, leftCompanionOpen, onWorkspaceHighlightAsk }),
    [hasLeftCompanion, leftCompanionOpen, onWorkspaceHighlightAsk]
  );

  if (!shouldRender || !isClient) return null;

  const resolvedLayer =
    layer ?? (zIndexLevel === "modal-overlay" ? "modalOverlay" : "drawer");
  const z = OVERLAY_Z_INDEX[resolvedLayer];
  const responsiveWidth = resolveDrawerWidthClass(size, side);
  const effectiveWidthClass = hasLeftCompanion
    ? leftCompanionWidth === "document"
      ? "md:w-[640px] lg:w-[min(1360px,calc(100vw-32px))]"
      : "md:w-[640px] lg:w-[min(1120px,calc(100vw-32px))]"
    : responsiveWidth;
  const companionSlotWidthClass =
    leftCompanionWidth === "document"
      ? "lg:w-[min(720px,calc(100vw-672px))]"
      : "lg:w-[min(480px,calc(100vw-672px))]";

  const isSwiping = !disableSwipe && side === "right" && (isDismissed || dragOffset > 0);
  const positionClass =
    side === "left"
      ? `fixed inset-0 md:inset-y-4 md:left-4 md:right-auto w-full ${responsiveWidth} md:max-w-[calc(100vw-32px)]`
      : `fixed inset-0 md:inset-y-4 md:right-4 md:left-auto md:mx-0 w-full ${effectiveWidthClass} md:max-w-[calc(100vw-32px)] ${
          hasLeftCompanion ? "lg:pointer-events-none" : ""
        }`;

  const motionClass = isSwiping
    ? ""
    : side === "left"
    ? isVisible
      ? "crm-drawer-left-enter"
      : "crm-drawer-left-exit"
    : isVisible
    ? "crm-drawer-right-enter"
    : "crm-drawer-right-exit";

  const backdropMotionClass = isSwiping
    ? ""
    : isVisible
    ? "crm-overlay-backdrop-enter"
    : "crm-overlay-backdrop-exit";

  return createPortal(
    <>
      <div
        className={`fixed inset-0 bg-black/50 crm-overlay-backdrop ${z.backdrop} ${backdropMotionClass}`}
        style={
          isDismissed
            ? {
                opacity: 0,
                transition: "opacity 0.2s ease-out",
                pointerEvents: "none",
              }
            : dragOffset > 0
            ? {
                opacity: Math.max(0, 1 - dragOffset / 350),
                transition: isDragging ? "none" : "opacity 0.2s ease-out",
              }
            : undefined
        }
        onClick={closeOnBackdropClick ? onClose : undefined}
        aria-hidden="true"
      />

      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        tabIndex={-1}
        {...(disableSwipe || side !== "right" ? {} : swipeHandlers)}
        style={
          isDismissed
            ? {
                transform: "translateX(100%)",
                opacity: 0,
                transition:
                  "transform 0.22s cubic-bezier(0.4, 0, 1, 1), opacity 0.18s ease-out",
                pointerEvents: "none",
              }
            : dragOffset > 0
            ? {
                transform: `translateX(${dragOffset}px)`,
                transition: isDragging ? "none" : "transform 0.2s ease-out",
              }
            : undefined
        }
        className={`${positionClass} ${z.panel} flex outline-none ${motionClass}`}
      >
        <SlideOverCompanionContext.Provider value={companionContextValue}>
        <div
          className={`relative flex ${
            hasLeftCompanion
              ? "flex-col lg:flex-row lg:justify-end"
              : "flex-col rounded-none md:rounded-2xl overflow-hidden border-0 md:border border-[#3A3B3C] bg-[#252728]"
          } h-full w-full`}
        >
          {hasLeftCompanion && leftCompanionHostId && (
            <div
              className={`max-lg:absolute max-lg:inset-0 max-lg:z-30 lg:relative lg:z-0 lg:h-full ${companionSlotWidthClass} lg:shrink-0 overflow-clip ${
                leftCompanionOpen ? "pointer-events-auto" : "pointer-events-none"
              }`}
            >
              <div
                id={leftCompanionHostId}
                data-companion-open={leftCompanionOpen ? "true" : "false"}
                aria-hidden={!leftCompanionOpen}
                className="crm-left-companion-pane h-full w-full overflow-clip bg-[#1F2023] lg:rounded-l-2xl lg:border-y lg:border-l lg:border-[#3A3B3C]"
              />
            </div>
          )}

          <div
            className={`relative flex flex-col flex-1 min-h-0 min-w-0 ${
              hasLeftCompanion
                ? "pointer-events-auto z-10 w-full md:w-[640px] lg:w-[640px] lg:flex-none lg:shrink-0 h-full"
                : "w-full h-full"
            }`}
          >
            {topBadge && (
              <div className="hidden md:flex absolute -top-3.5 left-1/2 -translate-x-1/2 z-30 pointer-events-auto">
                {topBadge}
              </div>
            )}
            <div
              className={`relative flex flex-col flex-1 min-h-0 min-w-0 overflow-hidden w-full h-full ${
                hasLeftCompanion
                  ? `bg-[#252728] border-0 md:border border-[#3A3B3C] rounded-none md:rounded-2xl transition-[border-radius] duration-200 ${
                      leftCompanionOpen ? "lg:rounded-l-none" : ""
                    }`
                  : ""
              }`}
            >
            <div className="flex flex-col md:flex-row flex-1 min-h-0 w-full overflow-hidden">
            {tabs && tabs.length > 0 && (
              <div className="hidden md:flex w-16 bg-[#252728] border-r border-[#1C1C1D] flex-col items-center py-4 gap-3 shrink-0 z-10">
                {tabs.map((tab) => {
                  let IconComponent: React.ElementType | null = null;
                  if (typeof tab.icon === "string") {
                    IconComponent = IconMap[tab.icon] || null;
                  } else if (tab.icon) {
                    IconComponent = tab.icon;
                  }

                  const isActive = activeTab === tab.key;

                  return (
                    <button
                      key={tab.key}
                      type="button"
                      onClick={() => onTabChange?.(tab.key)}
                      onMouseEnter={() => onTabHover?.(tab.key)}
                      onFocus={() => onTabHover?.(tab.key)}
                      title={tab.label}
                      className={`flex h-10 w-10 items-center justify-center rounded-full transition-colors duration-200 cursor-pointer ${
                        isActive
                          ? "bg-[#3A3B3C] text-white"
                          : "text-slate-400 hover:bg-[#C7F33C] hover:text-[#111111]"
                      }`}
                    >
                      {IconComponent && (
                        <IconComponent
                          className="h-5 w-5"
                          strokeWidth={isActive ? 2.5 : 2}
                        />
                      )}
                    </button>
                  );
                })}
              </div>
            )}

            <div className="w-full flex-1 bg-[#252728] flex flex-col min-h-0 min-w-0">
              {!hideHeader && (
                <div className="flex items-center justify-between px-4 py-3 md:py-4 border-b border-[#1C1C1D] shrink-0">
                  <div className="flex flex-col flex-1 pr-4 min-w-0">
                    {title && (
                      <div className="text-md font-bold text-slate-100 truncate">
                        {title}
                      </div>
                    )}
                    {subtitle && (
                      <div className="text-xs text-slate-400 truncate mt-0.5">
                        {subtitle}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    {headerRight}
                    <button
                      type="button"
                      onClick={onClose}
                      className="p-1.5 text-slate-400 hover:text-slate-100 hover:bg-[#3A3B3C] rounded-lg transition-colors cursor-pointer"
                      aria-label="Close panel"
                    >
                      <X className="w-5 h-5" />
                    </button>
                  </div>
                </div>
              )}

              {subBar}

              <div
                className={
                  noBodyPadding
                    ? "flex-1 min-h-0 flex flex-col overflow-hidden"
                    : "flex-1 overflow-y-auto hide-scrollbar p-4 md:p-6"
                }
              >
                {children}
              </div>

              {footer && (
                <div className="px-4 py-3 border-t border-[#1C1C1D] shrink-0">
                  {footer}
                </div>
              )}
            </div>
          </div>

          {bottomDockId && (
            <div id={bottomDockId} className="w-full shrink-0 z-10 empty:hidden" />
          )}

          {tabs && tabs.length > 0 && (
            <div className="flex md:hidden w-full h-12 border-t border-[#1C1C1D] bg-[#252728] items-center justify-around px-3 shrink-0 z-10">
              {tabs.map((tab) => {
                let IconComponent: React.ElementType | null = null;
                if (typeof tab.icon === "string") {
                  IconComponent = IconMap[tab.icon] || null;
                } else if (tab.icon) {
                  IconComponent = tab.icon;
                }

                const isActive = activeTab === tab.key;

                return (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => onTabChange?.(tab.key)}
                    onMouseEnter={() => onTabHover?.(tab.key)}
                    onFocus={() => onTabHover?.(tab.key)}
                    title={tab.label}
                    className={`flex items-center justify-center h-9 w-9 rounded-full transition-colors duration-200 cursor-pointer ${
                      isActive
                        ? "bg-[#C7F33C] text-black"
                        : "text-slate-400 hover:bg-[#3A3B3C]/50 hover:text-slate-200"
                    }`}
                  >
                    {IconComponent && (
                      <IconComponent
                        className="h-5 w-5"
                        strokeWidth={isActive ? 2.5 : 2}
                      />
                    )}
                  </button>
                );
              })}
            </div>
          )}
          </div>
          </div>
        </div>
        </SlideOverCompanionContext.Provider>
      </div>
    </>,
    document.body
  );
}
