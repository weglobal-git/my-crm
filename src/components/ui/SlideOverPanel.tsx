"use client";

import React, { useEffect, useState } from "react";
import { X } from "lucide-react";
import { IconMap } from "@/lib/menu-registry";
import { useSwipeToClose } from "@/hooks/useSwipeToClose";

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
  tabs?: SlideOverTab[];
  activeTab?: string;
  onTabChange?: (tabKey: string) => void;
  onTabHover?: (tabKey: string) => void;
  widthClass?: string; // default "w-[750px]"
  zIndexLevel?: "default" | "modal-overlay";
  noBodyPadding?: boolean;
  bottomDockId?: string;
  children: React.ReactNode;
}

export function SlideOverPanel({
  isOpen,
  onClose,
  title,
  subtitle,
  headerRight,
  subBar,
  tabs,
  activeTab,
  onTabChange,
  onTabHover,
  widthClass = "w-[750px]",
  zIndexLevel = "default",
  noBodyPadding = false,
  bottomDockId,
  children,
}: SlideOverPanelProps) {
  const [internalIsOpen, setInternalIsOpen] = useState(false);
  const [mounted, setMounted] = useState(false);

  const { dragOffset, isDragging, isDismissed, swipeHandlers } = useSwipeToClose({
    onClose,
    isOpen,
  });

  useEffect(() => {
    if (isOpen) {
      queueMicrotask(() => setMounted(true));
      const timer = setTimeout(() => setInternalIsOpen(true), 10);
      return () => clearTimeout(timer);
    } else {
      queueMicrotask(() => setInternalIsOpen(false));
      const timer = setTimeout(() => setMounted(false), 300);
      return () => clearTimeout(timer);
    }
  }, [isOpen]);

  // Handle Escape key
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && isOpen) {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose]);

  // Map widthClass to responsive desktop width
  const widthClassesMap: Record<string, string> = {
    "w-[600px]": "md:w-[600px]",
    "w-[650px]": "md:w-[650px]",
    "w-[700px]": "md:w-[700px]",
    "w-[720px]": "md:w-[720px]",
    "w-[740px]": "md:w-[740px]",
    "w-[750px]": "md:w-[750px]",
    "w-[800px]": "md:w-[800px]",
  };
  const responsiveWidth = widthClassesMap[widthClass] || (widthClass.startsWith("md:") ? widthClass : "md:w-[600px]");

  if (!isOpen && !mounted) return null;

  const backdropZClass =
    zIndexLevel === "modal-overlay" ? "z-[250]" : "z-[100]";
  const panelZClass =
    zIndexLevel === "modal-overlay" ? "z-[251]" : "z-[101]";

  return (
    <>
      {/* Backdrop */}
      <div
        className={`fixed inset-0 bg-black/50 backdrop-blur-sm ${backdropZClass} transition-opacity duration-300 ${
          internalIsOpen && !isDismissed ? "opacity-100" : "opacity-0 pointer-events-none"
        }`}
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
        onClick={onClose}
      />

      {/* Slide-over Container */}
      <div
        {...swipeHandlers}
        style={
          isDismissed
            ? {
                transform: "translateX(100%)",
                opacity: 0,
                transition: "transform 0.25s cubic-bezier(0.16, 1, 0.3, 1), opacity 0.2s ease-out",
                pointerEvents: "none",
              }
            : dragOffset > 0
            ? {
                transform: `translateX(${dragOffset}px)`,
                transition: isDragging ? "none" : "transform 0.2s ease-out",
              }
            : undefined
        }
        className={`fixed inset-0 md:inset-y-4 md:right-4 md:left-auto md:mx-0 w-full ${responsiveWidth} md:max-w-[calc(100vw-32px)] ${panelZClass} flex transition-all duration-300 ease-[cubic-bezier(0.23,1,0.32,1)] md:origin-right ${
          internalIsOpen && !isDismissed
            ? "opacity-100 translate-y-0 md:translate-x-0 scale-100"
            : "opacity-0 translate-y-4 md:translate-y-0 md:translate-x-8 scale-[0.97] pointer-events-none"
        }`}
      >
        <div className="flex flex-col h-full w-full rounded-none md:rounded-2xl overflow-hidden border-0 md:border border-[#3A3B3C] bg-[#252728]">
          <div className="flex flex-col md:flex-row flex-1 min-h-0 w-full overflow-hidden">
          {/* Left Tab Rail (if tabs are provided, desktop only) */}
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
                    className={`flex h-10 w-10 items-center justify-center rounded-full transition-all duration-200 cursor-pointer ${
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

          {/* Main Panel Content */}
          <div className="w-full flex-1 bg-[#252728] flex flex-col min-h-0 min-w-0">
            {/* Header */}
            <div className="flex items-center justify-between px-2 py-3 md:py-4 border-b border-[#1C1C1D] shrink-0">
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
                  className="p-1.5 text-slate-400 hover:text-slate-100 hover:bg-[#3A3B3C] rounded-lg transition-colors"
                  aria-label="Close panel"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* SubBar (Contextual Toolbar) */}
            {subBar}

            {/* Body */}
            <div
              className={
                noBodyPadding
                  ? "flex-1 min-h-0 flex flex-col overflow-hidden"
                  : "flex-1 overflow-y-auto hide-scrollbar p-4 md:p-6"
              }
            >
              {children}
            </div>
          </div>
          </div>

          {/* Optional Full-Width Bottom Chat Dock (matches EditDealPanel #deal-panel-activity-dock) */}
          {bottomDockId && (
            <div id={bottomDockId} className="w-full shrink-0 z-10 empty:hidden" />
          )}

          {/* Mobile Bottom Tab Bar (if tabs are provided) */}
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
                    onClick={() => {
                      onTabChange?.(tab.key);
                    }}
                    onMouseEnter={() => onTabHover?.(tab.key)}
                    onFocus={() => onTabHover?.(tab.key)}
                    title={tab.label}
                    className={`flex items-center justify-center h-9 w-9 rounded-full transition-all duration-200 cursor-pointer ${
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
    </>
  );
}
