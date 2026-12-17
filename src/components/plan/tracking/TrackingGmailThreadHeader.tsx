"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  Check,
  ChevronDown,
  Inbox,
  ListFilter,
  RefreshCw,
  SquarePen,
} from "lucide-react";
import { GeminiIcon } from "@/components/ui/GeminiIcon";
import type { GmailThreadGroup } from "@/lib/plan/core/gmail-helpers";

export type GmailThreadViewMode = "inbox" | "dropdown";

interface TrackingGmailThreadHeaderProps {
  threadGroups: GmailThreadGroup[];
  activeThread: GmailThreadGroup | null;
  viewMode: GmailThreadViewMode;
  isShowingInboxList: boolean;
  onChangeViewMode: (next: GmailThreadViewMode) => void;
  onBackToInbox: () => void;
  onSelectThread: (threadKey: string) => void;
  isValidating: boolean;
  connectedEmail: string | null;
  isAiPanelOpen: boolean;
  onRefresh: () => void;
  onComposeNew: () => void;
  onToggleAiCoach: () => void;
}

function formatCompactThreadDate(ms: number): string {
  if (!ms) return "";
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return "";
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (sameDay) {
    return new Intl.DateTimeFormat("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
    }).format(d);
  }
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
  }).format(d);
}

function formatThreadParticipant(group: GmailThreadGroup): string {
  const target = group.lastHumanMessage ?? group.lastMessage;
  if (!target) return "Gmail";
  if (target.direction === "SENT") {
    return group.hasInbound ? "Customer, Me" : "Me";
  }
  const raw = target.from || "";
  const angleIdx = raw.indexOf("<");
  const label =
    angleIdx > 0
      ? raw.slice(0, angleIdx).replace(/^["'\s]+|["'\s]+$/g, "").trim()
      : raw.split("@")[0]?.trim();
  const senderName = label || "Customer";
  const hasOutbound = group.messages.some((m) => m.direction === "SENT");
  return hasOutbound ? `${senderName}, Me` : senderName;
}

/**
 * Single 44px Gmail Thread Header supporting both:
 * - "dropdown" mode: Subject becomes a clean thread-picker dropdown with dates & previews
 * - "inbox" mode: Shows "Inbox" count when browsing threads, and a Back (←) arrow inside a thread
 * Plus a compact mode toggle pill whenever 2+ threads exist.
 */
export const TrackingGmailThreadHeader = React.memo(
  function TrackingGmailThreadHeader({
    threadGroups,
    activeThread,
    viewMode,
    isShowingInboxList,
    onChangeViewMode,
    onBackToInbox,
    onSelectThread,
    isValidating,
    connectedEmail,
    isAiPanelOpen,
    onRefresh,
    onComposeNew,
    onToggleAiCoach,
  }: TrackingGmailThreadHeaderProps) {
    const [isDropdownOpen, setIsDropdownOpen] = useState(false);
    const dropdownRef = useRef<HTMLDivElement>(null);

    const hasMultiThreads = threadGroups.length > 1;
    const threadSubject = activeThread?.subject || "Gmail";
    const activeCount = activeThread?.messages.length ?? 0;

    useEffect(() => {
      if (!isDropdownOpen) return;
      const onDocClick = (e: MouseEvent) => {
        if (
          dropdownRef.current &&
          !dropdownRef.current.contains(e.target as Node)
        ) {
          setIsDropdownOpen(false);
        }
      };
      const onKey = (e: KeyboardEvent) => {
        if (e.key === "Escape") setIsDropdownOpen(false);
      };
      document.addEventListener("mousedown", onDocClick);
      document.addEventListener("keydown", onKey);
      return () => {
        document.removeEventListener("mousedown", onDocClick);
        document.removeEventListener("keydown", onKey);
      };
    }, [isDropdownOpen]);

    return (
      <div className="flex items-center justify-between gap-2 px-4 py-2 border-b border-[#1C1C1D] bg-[#252728] shrink-0 min-h-[44px]">
        {/* Left: Back arrow (inbox detail), Inbox title, or Subject Dropdown */}
        <div className="flex items-center gap-1.5 min-w-0 flex-1">
          {viewMode === "inbox" && hasMultiThreads && isShowingInboxList ? (
            <div className="flex items-center gap-2 min-w-0">
              <span className="text-[13px] font-semibold text-slate-100">
                Conversations
              </span>
              <span className="px-1.5 py-0.5 rounded bg-[#3A3B3C] text-[10px] font-medium text-slate-300 tabular-nums shrink-0">
                {threadGroups.length}
              </span>
            </div>
          ) : viewMode === "dropdown" && hasMultiThreads ? (
            <div ref={dropdownRef} className="relative min-w-0 max-w-full">
              <button
                type="button"
                onClick={() => setIsDropdownOpen((v) => !v)}
                className="flex items-center gap-1.5 max-w-full px-2 py-1 -ml-2 rounded-lg hover:bg-[#3A3B3C]/70 transition-colors cursor-pointer text-left"
                title={`Switch thread (${threadGroups.length} conversations)`}
                aria-expanded={isDropdownOpen}
              >
                <span className="text-[13px] font-medium text-slate-100 truncate">
                  {threadSubject}
                </span>
                <span className="px-1.5 py-0.5 rounded bg-[#3A3B3C] text-[10px] font-medium text-slate-300 tabular-nums shrink-0">
                  {activeCount}
                </span>
                <span className="inline-flex items-center gap-0.5 text-[10px] text-slate-400 shrink-0">
                  <ChevronDown
                    className={`w-3.5 h-3.5 transition-transform ${
                      isDropdownOpen ? "rotate-180 text-[#C7F33C]" : ""
                    }`}
                  />
                </span>
              </button>

              {isDropdownOpen && (
                <div className="absolute left-0 top-9 z-40 w-[340px] max-w-[calc(100vw-48px)] rounded-xl border border-[#4E4F50] bg-[#1C1C1D] p-1.5 space-y-0.5">
                  <div className="px-2 py-1 flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-slate-500">
                    <span>Email Threads ({threadGroups.length})</span>
                    <span>Latest</span>
                  </div>
                  <div className="max-h-72 overflow-y-auto hide-scrollbar space-y-0.5">
                    {threadGroups.map((group) => {
                      const isActive =
                        group.threadKey === activeThread?.threadKey;
                      const lastHuman =
                        group.lastHumanMessage ?? group.lastMessage;
                      const isFromCustomer =
                        lastHuman?.direction === "RECEIVED" &&
                        !lastHuman.isAutomatedNoise;
                      return (
                        <button
                          key={group.threadKey}
                          type="button"
                          onClick={() => {
                            onSelectThread(group.threadKey);
                            setIsDropdownOpen(false);
                          }}
                          className={`w-full flex items-start gap-2 px-2.5 py-2 rounded-lg text-left transition-colors cursor-pointer ${
                            isActive
                              ? "bg-[#3A3B3C] text-white"
                              : "text-slate-300 hover:bg-[#2A2C2D]"
                          }`}
                        >
                          <span
                            className={`w-1.5 h-1.5 rounded-full mt-1.5 shrink-0 ${
                              isFromCustomer ? "bg-[#C7F33C]" : "bg-slate-500"
                            }`}
                          />
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center justify-between gap-2">
                              <span
                                className={`text-xs truncate ${
                                  isActive
                                    ? "font-semibold text-[#C7F33C]"
                                    : "font-medium text-slate-100"
                                }`}
                              >
                                {group.subject}
                              </span>
                              <span className="text-[10px] text-slate-400 tabular-nums shrink-0">
                                {formatCompactThreadDate(group.latestDateMs)}
                              </span>
                            </div>
                            <div className="flex items-center justify-between gap-2 mt-0.5">
                              <span className="text-[11px] text-slate-400 truncate">
                                {lastHuman?.snippet ||
                                  formatThreadParticipant(group)}
                              </span>
                              <span className="text-[10px] text-slate-500 tabular-nums shrink-0">
                                {group.messages.length}{" "}
                                {group.messages.length === 1 ? "msg" : "msgs"}
                              </span>
                            </div>
                          </div>
                          {isActive && (
                            <Check className="w-3.5 h-3.5 text-[#C7F33C] shrink-0 mt-0.5" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="flex items-center gap-1.5 min-w-0">
              {viewMode === "inbox" && hasMultiThreads && (
                <button
                  type="button"
                  onClick={onBackToInbox}
                  className="p-1 -ml-1 rounded-full text-slate-400 hover:text-slate-100 hover:bg-[#3A3B3C] transition-colors cursor-pointer shrink-0"
                  title={`Back to all ${threadGroups.length} threads`}
                  aria-label="Back to thread list"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                </button>
              )}
              <h3
                className="text-[13px] font-medium text-slate-100 truncate"
                title={threadSubject}
              >
                {threadSubject}
              </h3>
              {activeCount > 0 && (
                <span className="px-1.5 py-0.5 rounded bg-[#3A3B3C] text-[10px] font-medium text-slate-300 tabular-nums shrink-0">
                  {activeCount}
                </span>
              )}
            </div>
          )}
        </div>

        {/* Right: Mode Toggle (Inbox | Dropdown) + Refresh + Compose + AI Coach */}
        <div className="flex items-center gap-1 shrink-0">
          {hasMultiThreads && (
            <div
              className="flex items-center gap-0.5 p-0.5 rounded-full bg-[#1C1C1D] border border-[#3A3B3C] mr-1"
              role="tablist"
              aria-label="Thread view mode"
            >
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === "inbox"}
                onClick={() => onChangeViewMode("inbox")}
                className={`p-1 rounded-full transition-colors cursor-pointer ${
                  viewMode === "inbox"
                    ? "bg-[#3A3B3C] text-[#C7F33C]"
                    : "text-slate-500 hover:text-slate-200"
                }`}
                title="Inbox list view"
                aria-label="Inbox list view"
              >
                <Inbox className="w-3 h-3" />
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === "dropdown"}
                onClick={() => onChangeViewMode("dropdown")}
                className={`p-1 rounded-full transition-colors cursor-pointer ${
                  viewMode === "dropdown"
                    ? "bg-[#3A3B3C] text-[#C7F33C]"
                    : "text-slate-500 hover:text-slate-200"
                }`}
                title="Compact dropdown view"
                aria-label="Compact dropdown view"
              >
                <ListFilter className="w-3 h-3" />
              </button>
            </div>
          )}

          <button
            type="button"
            disabled={isValidating}
            onClick={onRefresh}
            className="p-1.5 rounded-full text-slate-400 hover:text-slate-100 hover:bg-[#3A3B3C] transition-colors cursor-pointer disabled:opacity-40"
            title={
              connectedEmail
                ? `Refresh live from ${connectedEmail} (auto-cached 3m)`
                : "Refresh live from Gmail (auto-cached 3m)"
            }
            aria-label="Refresh Gmail history"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${isValidating ? "animate-spin" : ""}`}
            />
          </button>

          <button
            type="button"
            onClick={onComposeNew}
            className="p-1.5 rounded-full text-slate-400 hover:text-slate-100 hover:bg-[#3A3B3C] transition-colors cursor-pointer"
            title="Compose new email"
            aria-label="Compose new email"
          >
            <SquarePen className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={onToggleAiCoach}
            className={`p-1.5 rounded-full transition-colors cursor-pointer ${
              isAiPanelOpen
                ? "bg-[#8AB4F8]/20 text-[#8AB4F8]"
                : "text-slate-400 hover:text-[#8AB4F8] hover:bg-[#3A3B3C]"
            }`}
            title="AI Mode & Reply Assistant"
            aria-label="AI Mode and Reply Assistant"
          >
            <GeminiIcon className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    );
  }
);

interface TrackingGmailInboxListProps {
  threadGroups: GmailThreadGroup[];
  onOpenThread: (threadKey: string) => void;
}

/**
 * Gmail-style vertical thread list shown when viewMode === "inbox"
 * and the company has 2+ distinct email threads.
 */
export const TrackingGmailInboxList = React.memo(
  function TrackingGmailInboxList({
    threadGroups,
    onOpenThread,
  }: TrackingGmailInboxListProps) {
    return (
      <div className="divide-y divide-[#3A3B3C]/50">
        {threadGroups.map((group) => {
          const lastHuman = group.lastHumanMessage ?? group.lastMessage;
          const isFromCustomer =
            lastHuman?.direction === "RECEIVED" && !lastHuman.isAutomatedNoise;
          const participant = formatThreadParticipant(group);

          return (
            <button
              key={group.threadKey}
              type="button"
              onClick={() => onOpenThread(group.threadKey)}
              className="w-full py-2.5 px-1.5 flex items-start gap-2.5 text-left hover:bg-[#3A3B3C]/35 rounded-lg transition-colors cursor-pointer group"
            >
              <span
                className={`w-2 h-2 rounded-full mt-1.5 shrink-0 ${
                  isFromCustomer ? "bg-[#C7F33C]" : "bg-slate-600"
                }`}
                title={
                  isFromCustomer
                    ? "Latest message from customer"
                    : "Latest message sent by us"
                }
              />

              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span
                      className={`text-xs truncate ${
                        isFromCustomer
                          ? "font-semibold text-white"
                          : "font-medium text-slate-300"
                      }`}
                    >
                      {participant}
                    </span>
                    {group.messages.length > 1 && (
                      <span className="text-[10px] text-slate-500 tabular-nums shrink-0">
                        {group.messages.length}
                      </span>
                    )}
                  </div>
                  <span className="text-[11px] text-slate-400 tabular-nums shrink-0">
                    {formatCompactThreadDate(group.latestDateMs)}
                  </span>
                </div>

                <div
                  className={`text-[12.5px] truncate mt-0.5 ${
                    isFromCustomer
                      ? "font-semibold text-slate-100"
                      : "font-medium text-slate-200"
                  }`}
                >
                  {group.subject}
                </div>

                {lastHuman?.snippet && (
                  <p className="text-[11.5px] text-slate-400 truncate mt-0.5">
                    {lastHuman.snippet}
                  </p>
                )}
              </div>
            </button>
          );
        })}
      </div>
    );
  }
);
