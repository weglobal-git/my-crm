"use client";

import React from "react";
import { Building2, MessageSquare } from "lucide-react";

export type TrackingDrawerTabId = "activity" | "gmail" | "intel";

const RAIL_TABS: Array<{
  id: "activity" | "intel";
  label: string;
  icon: React.ElementType;
}> = [
  { id: "activity", label: "Activity & Gmail", icon: MessageSquare },
  { id: "intel", label: "Company Info", icon: Building2 },
];

interface TrackingDrawerTabRailProps {
  activeTab: TrackingDrawerTabId;
  cardNeedsEmailReply: boolean;
  onSelectTab: (tabId: TrackingDrawerTabId) => void;
  onPreloadTab?: (tabId: TrackingDrawerTabId) => void;
}

export const TrackingDrawerDesktopRail = React.memo(
  function TrackingDrawerDesktopRail({
    activeTab,
    cardNeedsEmailReply,
    onSelectTab,
    onPreloadTab,
  }: TrackingDrawerTabRailProps) {
    return (
      <div className="hidden md:flex w-16 bg-[#252728] border-r border-[#1C1C1D] flex-col items-center py-3 gap-3 z-10 shrink-0">
        {RAIL_TABS.map((tab) => {
          const Icon = tab.icon;
          const isActivityRail = tab.id === "activity";
          const isActive = isActivityRail
            ? activeTab === "activity" || activeTab === "gmail"
            : activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onSelectTab(tab.id)}
              onMouseEnter={() => {
                onPreloadTab?.(tab.id);
                if (isActivityRail) onPreloadTab?.("gmail");
              }}
              onFocus={() => {
                onPreloadTab?.(tab.id);
                if (isActivityRail) onPreloadTab?.("gmail");
              }}
              title={tab.label}
              className={`relative flex h-10 w-10 items-center justify-center rounded-full transition-all duration-200 cursor-pointer ${
                isActive
                  ? "bg-[#C7F33C] text-black"
                  : "text-slate-400 hover:bg-[#C7F33C] hover:text-[#111111]"
              }`}
            >
              <Icon className="h-5 w-5" strokeWidth={isActive ? 2.5 : 2} />
              {isActivityRail && cardNeedsEmailReply && !isActive && (
                <span
                  className="absolute top-1 right-1 w-2 h-2 rounded-full bg-[#C7F33C]"
                  aria-hidden="true"
                />
              )}
            </button>
          );
        })}
      </div>
    );
  }
);

export const TrackingDrawerMobileTabBar = React.memo(
  function TrackingDrawerMobileTabBar({
    activeTab,
    cardNeedsEmailReply,
    onSelectTab,
  }: TrackingDrawerTabRailProps) {
    return (
      <div className="flex md:hidden w-full h-12 border-t border-[#1C1C1D] bg-[#252728] items-center justify-around px-3 shrink-0 z-10">
        {RAIL_TABS.map((tab) => {
          const Icon = tab.icon;
          const isActivityRail = tab.id === "activity";
          const isActive = isActivityRail
            ? activeTab === "activity" || activeTab === "gmail"
            : activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onSelectTab(tab.id)}
              title={tab.label}
              className={`relative flex items-center justify-center h-9 w-9 rounded-full transition-all duration-200 cursor-pointer ${
                isActive
                  ? "bg-[#C7F33C] text-black"
                  : "text-slate-400 hover:bg-[#3A3B3C]/50 hover:text-slate-200"
              }`}
            >
              <Icon className="h-5 w-5" strokeWidth={isActive ? 2.5 : 2} />
              {isActivityRail && cardNeedsEmailReply && !isActive && (
                <span
                  className="absolute top-1 right-1 w-2 h-2 rounded-full bg-[#C7F33C]"
                  aria-hidden="true"
                />
              )}
            </button>
          );
        })}
      </div>
    );
  }
);
