"use client";

import React, { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import useSWR from "swr";
import {
  BookOpen,
  ChevronRight,
  History,
  Inbox,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import {
  RadarAiPlaybookView,
  type PlaybookApiResponse,
} from "./RadarAiPlaybookView";
import {
  formatInboxCategoryLabel,
  formatInboxDate,
  RadarInboxEmailOverviewCard,
  type InboxEmailItem,
} from "./RadarInboxEmailOverviewCard";

interface InboxApiResponse {
  connectedEmail?: string | null;
  unrepliedCount: number;
  missedBackfillCount: number;
  items: InboxEmailItem[];
}

interface RadarInboxDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  onInboxChanged?: () => Promise<void>;
}

type RailTab = "inbox" | "missed" | "playbook";
type InboxSubTab = "needs_reply" | "replied";

const fetcher = async <T,>(url: string): Promise<T> => {
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) throw new Error("Request failed");
  return (await res.json()) as T;
};

/**
 * Radar Inbound Inbox & Universal AI Self-Learning Drawer.
 * Master-Detail slide navigation: minimal borderless list slides smoothly into a
 * dedicated full-height Summary & Reply page with collapsible full Gmail body + sticky bottom composer.
 */
export function RadarInboxDrawer({
  isOpen,
  onClose,
  onInboxChanged,
}: RadarInboxDrawerProps) {
  const [railTab, setRailTab] = useState<RailTab>("inbox");
  const [subTab, setSubTab] = useState<InboxSubTab>("needs_reply");
  const [isSearching, setIsSearching] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [activeItemId, setActiveItemId] = useState<string | null>(null);
  const [renderedItem, setRenderedItem] = useState<InboxEmailItem | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const { data: inboxData, isLoading, mutate: mutateInbox } = useSWR<InboxApiResponse>(
    isOpen ? "/api/plan/inbound-inbox" : null,
    fetcher,
    { revalidateOnFocus: false, dedupingInterval: 3_000 }
  );

  const { data: playbookData, mutate: mutatePlaybook } = useSWR<PlaybookApiResponse>(
    isOpen && railTab === "playbook" ? "/api/plan/ai-learning" : null,
    fetcher,
    { revalidateOnFocus: false }
  );

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        if (activeItemId) {
          setActiveItemId(null);
        } else if (isSearching) {
          setIsSearching(false);
          setSearchQuery("");
        } else {
          onClose();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [isOpen, activeItemId, isSearching, onClose]);

  const filteredItems = useMemo(() => {
    const all = inboxData?.items ?? [];
    const byTab =
      railTab === "missed"
        ? all.filter((i) => i.isBackfill && i.replyStatus === "UNREPLIED")
        : subTab === "replied"
          ? all.filter(
              (i) =>
                i.replyStatus === "REPLIED_BY_SALES" || i.replyStatus === "MARKED_DONE"
            )
          : all.filter((i) => i.replyStatus === "UNREPLIED");

    const q = searchQuery.trim().toLowerCase();
    if (!q) return byTab;
    return byTab.filter((i) =>
      `${i.companyName || ""} ${i.senderName || ""} ${i.fromEmail} ${i.subject} ${i.aiReasonTh} ${i.countryCode || ""}`
        .toLowerCase()
        .includes(q)
    );
  }, [inboxData?.items, railTab, subTab, searchQuery]);

  const activeItem = useMemo(
    () =>
      activeItemId
        ? (inboxData?.items ?? []).find((i) => i.id === activeItemId) ?? null
        : null,
    [inboxData?.items, activeItemId]
  );

  if (
    activeItem &&
    (!renderedItem ||
      renderedItem.id !== activeItem.id ||
      renderedItem.replyStatus !== activeItem.replyStatus ||
      renderedItem.linkedEntityId !== activeItem.linkedEntityId ||
      renderedItem.aiDraftText !== activeItem.aiDraftText)
  ) {
    setRenderedItem(activeItem);
  }

  if (!isOpen || typeof document === "undefined") return null;

  const handleRefreshReplies = async () => {
    setIsRefreshing(true);
    setNotice(null);
    try {
      const res = await fetch("/api/plan/inbound-inbox", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "REFRESH_REPLY_STATUS" }),
      });
      const json = await res.json();
      if (res.ok) {
        setNotice(
          `Checked ${json.checked ?? 0} thread(s) · ${json.markedReplied ?? 0} already replied`
        );
        await mutateInbox();
        if (onInboxChanged) await onInboxChanged();
      }
    } finally {
      setIsRefreshing(false);
    }
  };

  const handleItemMutated = async () => {
    await mutateInbox();
    if (onInboxChanged) await onInboxChanged();
  };

  const railItems: Array<{
    id: RailTab;
    label: string;
    icon: React.ElementType;
    count?: number;
  }> = [
    { id: "inbox", label: "Inbound Inbox", icon: Inbox, count: inboxData?.unrepliedCount },
    {
      id: "missed",
      label: "Missed Backfill",
      icon: History,
      count: inboxData?.missedBackfillCount,
    },
    { id: "playbook", label: "AI Playbook", icon: BookOpen },
  ];

  const isDetailOpen = Boolean(railTab !== "playbook" && activeItem);

  return createPortal(
    <>
      <div
        className="fixed inset-0 bg-black/45 backdrop-blur-sm z-[100]"
        onClick={onClose}
      />

      <div
        role="dialog"
        aria-modal="true"
        aria-label="Radar Inbound Inbox"
        className="fixed inset-0 md:inset-y-4 md:right-4 md:left-auto w-full md:w-[600px] md:max-w-[calc(100vw-32px)] z-[101] flex"
      >
        <div className="flex flex-col md:flex-row w-full h-full rounded-none md:rounded-2xl overflow-hidden border-0 md:border border-[#3A3B3C] bg-[#252728]">
          {/* Left 64px Icon Rail */}
          <div className="hidden md:flex w-16 bg-[#252728] border-r border-[#1C1C1D] flex-col items-center py-3 gap-3 shrink-0">
            {railItems.map((tab) => {
              const Icon = tab.icon;
              const isActive = railTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setRailTab(tab.id);
                    setActiveItemId(null);
                  }}
                  title={tab.label}
                  className={`relative flex h-10 w-10 items-center justify-center rounded-full transition-all duration-200 cursor-pointer ${
                    isActive
                      ? "bg-[#C7F33C] text-black"
                      : "text-slate-400 hover:bg-[#C7F33C] hover:text-[#111111]"
                  }`}
                >
                  <Icon className="h-5 w-5" strokeWidth={isActive ? 2.4 : 2} />
                  {!isActive && (tab.count ?? 0) > 0 && (
                    <span className="absolute top-1 right-1 w-2 h-2 rounded-full bg-[#C7F33C]" />
                  )}
                </button>
              );
            })}
          </div>

          {/* Right Main Column */}
          <div className="flex-1 min-w-0 flex flex-col bg-[#252728] h-full overflow-hidden">
            {/* Main Bar */}
            <div className="flex items-center justify-between px-4 py-3 border-b border-[#1C1C1D] shrink-0 min-h-[56px] bg-[#252728]">
              <div className="flex flex-col flex-1 pr-3 min-w-0">
                <div className="flex items-center gap-2 min-w-0">
                  <img
                    src="/gmail-icon.svg"
                    alt=""
                    className="w-4 h-4 object-contain shrink-0"
                  />
                  <h2 className="text-xs font-semibold text-slate-100 truncate">
                    {railTab === "playbook"
                      ? "Export AI Self-Learning Playbook"
                      : railTab === "missed"
                        ? "Missed Leads (12M Backfill)"
                        : "Radar Inbound Inbox"}
                  </h2>
                </div>
                <div className="mt-0.5 text-xs text-slate-400 font-medium pl-0.5 truncate">
                  {railTab === "playbook"
                    ? "Shared with /pipeline AgentLearningRule"
                    : `${inboxData?.unrepliedCount ?? 0} unreplied · ${inboxData?.missedBackfillCount ?? 0} from backfill`}
                </div>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  disabled={isRefreshing}
                  onClick={() => void handleRefreshReplies()}
                  title="Verify reply status in Gmail (0 AI tokens)"
                  className="p-2 rounded-full text-slate-400 hover:text-slate-200 hover:bg-[#3A3B3C] transition-colors cursor-pointer disabled:opacity-40"
                >
                  <RefreshCw
                    className={`w-4 h-4 ${isRefreshing ? "animate-spin text-[#C7F33C]" : ""}`}
                  />
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close inbox panel"
                  className="p-2 hover:bg-[#3A3B3C] rounded-full transition-colors text-slate-400 hover:text-slate-200 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {notice && (
              <div className="px-4 py-1.5 border-b border-[#323438] flex items-center justify-between gap-2 text-xs text-[#BDC1C6] shrink-0">
                <span className="truncate">{notice}</span>
                <button
                  type="button"
                  onClick={() => setNotice(null)}
                  className="text-[#9AA0A6] hover:text-[#E8EAED] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {railTab === "playbook" ? (
              <div className="flex-1 min-h-0 overflow-y-auto px-4 py-3 hide-scrollbar">
                <RadarAiPlaybookView
                  data={playbookData}
                  onNotice={setNotice}
                  onMutate={mutatePlaybook}
                />
              </div>
            ) : (
              /* Smooth Horizontal Master-Detail Slide Viewport */
              <div className="relative flex-1 min-h-0 overflow-hidden">
                {/* Page 1: Minimal Hairline Email List */}
                <div
                  aria-hidden={isDetailOpen}
                  className={`absolute inset-0 flex flex-col transition-transform duration-200 ease-out ${
                    isDetailOpen
                      ? "-translate-x-full pointer-events-none"
                      : "translate-x-0"
                  }`}
                >
                  {/* Sub Bar */}
                  {isSearching ? (
                    <div className="flex items-center gap-2 px-4 py-2 border-b border-[#1C1C1D] bg-[#252728] shrink-0 min-h-[44px]">
                      <div className="relative flex-1 flex items-center">
                        <Search className="absolute left-3 w-4 h-4 text-[#C7F33C]" />
                        <input
                          autoFocus
                          type="text"
                          value={searchQuery}
                          onChange={(e) => setSearchQuery(e.target.value)}
                          placeholder="Search sender, company, country..."
                          className="w-full bg-[#1C1C1D] border border-[#C7F33C]/60 rounded-full pl-9 pr-8 py-1 text-xs text-slate-100 focus:outline-none focus:border-[#C7F33C] placeholder:text-slate-500"
                        />
                        {searchQuery && (
                          <button
                            type="button"
                            onClick={() => setSearchQuery("")}
                            className="absolute right-2.5 p-0.5 text-slate-400 hover:text-white cursor-pointer"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setIsSearching(false);
                          setSearchQuery("");
                        }}
                        className="px-2.5 py-1 text-xs font-medium text-slate-300 hover:text-white rounded-md hover:bg-[#3A3B3C] cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center justify-between px-4 py-2 border-b border-[#1C1C1D] bg-[#252728] shrink-0 min-h-[44px]">
                      {railTab === "inbox" ? (
                        <div
                          className="flex items-center gap-1 bg-[#1C1C1D] p-0.5 rounded-lg"
                          role="tablist"
                        >
                          {(
                            [
                              { id: "needs_reply", label: "Needs Reply" },
                              { id: "replied", label: "Replied" },
                            ] as const
                          ).map((st) => (
                            <button
                              key={st.id}
                              type="button"
                              role="tab"
                              aria-selected={subTab === st.id}
                              onClick={() => setSubTab(st.id)}
                              className={`px-3 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                                subTab === st.id
                                  ? "bg-[#3A3B3C] text-[#C7F33C]"
                                  : "text-slate-400 hover:text-slate-200"
                              }`}
                            >
                              {st.label}
                            </button>
                          ))}
                        </div>
                      ) : (
                        <span className="text-xs font-semibold text-[#E8EAED]">
                          Unreplied Historical Inquiries ({filteredItems.length})
                        </span>
                      )}

                      <button
                        type="button"
                        onClick={() => setIsSearching(true)}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-[#3A3B3C] transition-colors cursor-pointer"
                        title="Search inbox"
                        aria-label="Search inbox"
                      >
                        <Search className="w-4 h-4" />
                      </button>
                    </div>
                  )}

                  {/* Minimal Compact Hairline Rows */}
                  <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-4 py-1 hide-scrollbar">
                    {isLoading && !inboxData ? (
                      <div className="divide-y divide-[#323438]/60">
                        {[1, 2, 3, 4].map((n) => (
                          <div key={n} className="py-3 space-y-2 animate-pulse">
                            <div className="h-3 w-40 bg-[#303134] rounded-full" />
                            <div className="h-2.5 w-3/4 bg-[#303134] rounded-full" />
                          </div>
                        ))}
                      </div>
                    ) : filteredItems.length === 0 ? (
                      <div className="py-12 text-center space-y-1.5">
                        <p className="text-[13px] font-medium text-[#E8EAED]">
                          {subTab === "needs_reply"
                            ? "All caught up — zero unreplied inquiries."
                            : "No items in this view."}
                        </p>
                        <p className="text-xs text-[#9AA0A6]">
                          Use the refresh button above to verify reply statuses from Gmail (0 tokens).
                        </p>
                      </div>
                    ) : (
                      <div className="divide-y divide-[#323438]/65">
                        {filteredItems.map((item) => {
                          const name =
                            item.companyName || item.senderName || item.fromEmail;
                          return (
                            <button
                              key={item.id}
                              type="button"
                              onClick={() => {
                                setActiveItemId(item.id);
                                setNotice(null);
                              }}
                              className="w-full text-left py-2.5 px-1 flex items-start justify-between gap-2.5 hover:bg-white/[0.025] rounded-lg transition-colors cursor-pointer group"
                            >
                              <div className="min-w-0 flex-1 space-y-0.5">
                                <div className="flex items-center gap-2 min-w-0">
                                  <span
                                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                                      item.aiCategory === "B2B_BUYER_LEAD"
                                        ? "bg-[#8AB4F8]"
                                        : "bg-[#9AA0A6]"
                                    }`}
                                  />
                                  <span className="text-[12.5px] font-semibold text-[#E8EAED] truncate">
                                    {name}
                                  </span>
                                  {item.countryCode && (
                                    <span className="text-[11px] text-[#9AA0A6] shrink-0">
                                      {item.countryCode}
                                    </span>
                                  )}
                                  <span className="text-[10.5px] font-medium text-[#9AA0A6] shrink-0">
                                    · {formatInboxCategoryLabel(item.aiCategory)}
                                  </span>
                                </div>

                                <div className="pl-3.5 text-[12px] text-[#D2D5DA] truncate">
                                  {item.subject}
                                </div>
                                <div className="pl-3.5 text-[11.5px] text-[#9AA0A6] truncate">
                                  {item.aiReasonTh}
                                </div>
                              </div>

                              <div className="flex items-center gap-1 shrink-0 pt-0.5">
                                <span className="text-[10.5px] text-[#9AA0A6] tabular-nums">
                                  {formatInboxDate(item.emailDate)}
                                </span>
                                <ChevronRight className="w-3.5 h-3.5 text-[#9AA0A6] opacity-60 group-hover:opacity-100 transition-opacity" />
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>

                {/* Page 2: Slide-In Email Detail View with Sticky Bottom Composer */}
                <div
                  aria-hidden={!isDetailOpen}
                  className={`absolute inset-0 flex flex-col bg-[#252728] transition-transform duration-200 ease-out ${
                    isDetailOpen
                      ? "translate-x-0"
                      : "translate-x-full pointer-events-none"
                  }`}
                >
                  {(activeItem || renderedItem) && (
                    <RadarInboxEmailOverviewCard
                      item={(activeItem || renderedItem)!}
                      connectedEmail={inboxData?.connectedEmail}
                      onBack={() => setActiveItemId(null)}
                      onNotice={setNotice}
                      onChanged={handleItemMutated}
                    />
                  )}
                </div>
              </div>
            )}

            {/* Mobile Bottom Rail */}
            <div className="flex md:hidden w-full h-12 border-t border-[#1C1C1D] bg-[#252728] items-center justify-around px-3 shrink-0">
              {railItems.map((tab) => {
                const Icon = tab.icon;
                const isActive = railTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => {
                      setRailTab(tab.id);
                      setActiveItemId(null);
                    }}
                    className={`flex items-center justify-center h-9 w-9 rounded-full cursor-pointer ${
                      isActive ? "bg-[#C7F33C] text-black" : "text-slate-400"
                    }`}
                  >
                    <Icon className="h-5 w-5" />
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </>,
    document.body
  );
}
