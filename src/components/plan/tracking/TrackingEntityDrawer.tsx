"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import useSWR, { preload } from "swr";
import {
  Building2,
  ExternalLink,
  Loader2,
  Mail,
  Menu,
  MessageSquare,
  Rocket,
  Search,
  X,
} from "lucide-react";
import { useSwipeToClose } from "@/hooks/useSwipeToClose";
import {
  doesCardNeedEmailReply,
  fetchGmailHistoryClient,
  fetchTrackingActivities,
  gmailHistoryKey,
  TRACKING_STAGES,
  trackingActivitiesKey,
  type GmailConnectionStatusDto,
  type HomeworkChecklistState,
  type TrackingActivityDto,
  type TrackingActivityType,
  type TrackingCardDto,
  type TrackingGoal,
  type TrackingOwnerDto,
  type TrackingStage,
  type TrackingTagDto,
} from "@/lib/plan/core/tracking-types";
import type { ExportImporterItem } from "@/lib/plan/plan-snapshot";
import { getCountryDisplayName } from "@/lib/plan/constants";
import {
  TrackingActivityTab,
  type ActivitySubTab,
} from "./TrackingActivityTab";
import { TrackingGmailHistoryTab } from "./TrackingGmailHistoryTab";
import { TrackingIntelTab } from "./TrackingIntelTab";
import { TrackingCardActionsDrawer } from "./TrackingCardActionsDrawer";
import {
  PromoteToPipelineDrawer,
  type PromoteToPipelinePayload,
} from "./PromoteToPipelineDrawer";

interface TrackingEntityDrawerProps {
  card: TrackingCardDto | null;
  initialTab?: DrawerTabId | null;
  importerDetail: ExportImporterItem | null;
  availableTags: TrackingTagDto[];
  owners: TrackingOwnerDto[];
  gmailStatus: GmailConnectionStatusDto;
  onClose: () => void;
  onUpdateCard: (
    entityId: string,
    patch: {
      trackingStage?: TrackingStage;
      trackingGoal?: TrackingGoal;
      trackingOwnerId?: string | null;
      nextFollowUpAt?: string | null;
      homeworkChecklist?: HomeworkChecklistState;
      trackingNotes?: string | null;
      tagIds?: string[];
      markReplyRead?: boolean;
    }
  ) => Promise<void>;
  onRemoveFromTracking: (entityId: string) => Promise<void>;
  onCreateTag: (name: string, color: string) => Promise<TrackingTagDto | null>;
  onDeleteTag: (tagId: string) => Promise<void>;
  onPromoteToPipeline: (
    entityId: string,
    payload: PromoteToPipelinePayload
  ) => Promise<void>;
  onOpenFullImporterProfile: (entityId: string) => void;
  onActivityCreated: () => Promise<void>;
}

type DrawerTabId = "activity" | "gmail" | "intel";

const RAIL_TABS: Array<{
  id: DrawerTabId;
  label: string;
  icon: React.ElementType;
}> = [
  { id: "activity", label: "Activity", icon: MessageSquare },
  { id: "gmail", label: "Gmail History", icon: Mail },
  { id: "intel", label: "Company Info", icon: Building2 },
];

/**
 * Progress Tracking Drawer following /pipeline EditDealPanel.tsx:
 * - md:w-[600px] floating right panel (md:inset-y-4 md:right-4 rounded-2xl)
 * - Left 64px vertical icon rail: Activity | Gmail History | Company Info
 * - Instant SWR hydration + hover preload for zero skeleton flash
 */
export const TrackingEntityDrawer = React.memo(function TrackingEntityDrawer({
  card,
  initialTab = null,
  importerDetail,
  availableTags,
  owners,
  gmailStatus,
  onClose,
  onUpdateCard,
  onRemoveFromTracking,
  onCreateTag,
  onDeleteTag,
  onPromoteToPipeline,
  onOpenFullImporterProfile,
  onActivityCreated,
}: TrackingEntityDrawerProps) {
  const isOpen = Boolean(card);
  const [mounted, setMounted] = useState(false);
  const [internalIsOpen, setInternalIsOpen] = useState(false);

  const [activeTab, setActiveTab] = useState<DrawerTabId>(initialTab || "activity");
  const [activitySubTab, setActivitySubTab] = useState<ActivitySubTab>("activity");

  useEffect(() => {
    if (isOpen && initialTab) {
      setActiveTab(initialTab);
    }
  }, [isOpen, initialTab, card?.id]);
  const [isSearchingActivity, setIsSearchingActivity] = useState(false);
  const [activitySearchQuery, setActivitySearchQuery] = useState("");
  const [isActionsOpen, setIsActionsOpen] = useState(false);
  const [isPromoteDrawerOpen, setIsPromoteDrawerOpen] = useState(false);
  const [isPromoting, setIsPromoting] = useState(false);

  const { dragOffset, isDragging, isDismissed, swipeHandlers } =
    useSwipeToClose({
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
      const timer = setTimeout(() => {
        setMounted(false);
        setIsActionsOpen(false);
        setIsPromoteDrawerOpen(false);
      }, 300);
      return () => clearTimeout(timer);
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !isActionsOpen && !isPromoteDrawerOpen) {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, isActionsOpen, isPromoteDrawerOpen, onClose]);

  const entityId = card?.id ?? null;

  const {
    data: swrActivities,
    isLoading: isSwrLoading,
    mutate: mutateActivities,
  } = useSWR<TrackingActivityDto[]>(
    trackingActivitiesKey(entityId),
    fetchTrackingActivities,
    {
      fallbackData: card?.recentActivities,
      revalidateOnFocus: false,
      dedupingInterval: 10_000,
    }
  );

  const activities = swrActivities ?? card?.recentActivities ?? [];
  const isLoadingActivities = Boolean(
    entityId && isSwrLoading && !card?.recentActivities && activities.length === 0
  );

  useEffect(() => {
    if (!entityId) return;
    if (card?.hasUnreadReply) {
      void onUpdateCard(entityId, { markReplyRead: true });
    }
  }, [entityId]); // eslint-disable-line react-hooks/exhaustive-deps

  const preloadTab = (tabId: DrawerTabId) => {
    if (tabId === "gmail" && entityId && gmailStatus.connected) {
      const key = gmailHistoryKey(entityId);
      if (key) void preload(key, fetchGmailHistoryClient);
    }
  };

  const handleLogActivity = async (payload: {
    activityType: TrackingActivityType;
    content: string;
    autoAdvanceStage?: boolean;
  }) => {
    if (!entityId) return;
    const res = await fetch(
      `/api/plan/tracking/${encodeURIComponent(entityId)}/activities`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      }
    );
    if (res.ok) {
      const data = (await res.json().catch(() => ({}))) as {
        activity?: TrackingActivityDto;
      };
      if (data.activity) {
        const createdAct = data.activity;
        void mutateActivities(
          (prev) => [
            createdAct,
            ...(prev ?? []).filter((a) => a.id !== createdAct.id),
          ],
          { revalidate: false }
        );
      } else {
        void mutateActivities();
      }
      void onActivityCreated();
    }
  };

  const handleSendGmailPitch = async (payload: {
    to: string;
    cc?: string | null;
    subject: string;
    body: string;
    followUpDays: number;
    threadId?: string | null;
    inReplyTo?: string | null;
    references?: string | null;
    quotedText?: string | null;
  }) => {
    if (!entityId) return;
    const res = await fetch("/api/plan/gmail/send", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ entityId, ...payload }),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || "Unable to send Gmail");
    }
    void mutateActivities();
    void onActivityCreated();
  };

  const handleConfirmPromote = async (payload: PromoteToPipelinePayload) => {
    if (!entityId || isPromoting) return;
    setIsPromoting(true);
    try {
      await onPromoteToPipeline(entityId, payload);
      await mutateActivities();
    } finally {
      setIsPromoting(false);
    }
  };

  if (!isOpen && !mounted) return null;

  const stageLabel =
    TRACKING_STAGES.find((s) => s.id === card?.trackingStage)?.label ||
    (card?.trackingStage === "DROPPED" ? "Hold" : "Leads");
  const cardNeedsEmailReply = card ? doesCardNeedEmailReply(card) : false;

  return (
    <>
      <div
        className={`fixed inset-0 bg-black/40 backdrop-blur-sm z-[100] transition-opacity duration-300 ${
          internalIsOpen && !isDismissed
            ? "opacity-100"
            : "opacity-0 pointer-events-none"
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

      <div
        {...swipeHandlers}
        style={
          isDismissed
            ? {
                transform: "translateX(100%)",
                opacity: 0,
                transition:
                  "transform 0.25s cubic-bezier(0.16, 1, 0.3, 1), opacity 0.2s ease-out",
                pointerEvents: "none",
              }
            : dragOffset > 0
              ? {
                  transform: `translateX(${dragOffset}px)`,
                  transition: isDragging ? "none" : "transform 0.2s ease-out",
                }
              : undefined
        }
        className={`fixed inset-0 md:inset-y-4 md:right-4 md:left-auto md:mx-0 w-full md:w-[600px] md:max-w-[calc(100vw-32px)] z-[101] flex transition-all duration-300 ease-[cubic-bezier(0.23,1,0.32,1)] md:origin-right ${
          internalIsOpen && !isDismissed
            ? "opacity-100 translate-y-0 md:translate-x-0 scale-100"
            : "opacity-0 translate-y-4 md:translate-y-0 md:translate-x-8 scale-[0.97] pointer-events-none"
        }`}
      >
        <div className="flex flex-col w-full h-full rounded-none md:rounded-2xl overflow-hidden border-0 md:border border-[#3A3B3C] bg-[#252728]">
          <div className="flex flex-col md:flex-row w-full flex-1 min-h-0 overflow-hidden">
            {/* Desktop Left Tab Rail */}
            <div className="hidden md:flex w-16 bg-[#252728] border-r border-[#1C1C1D] flex-col items-center py-3 gap-3 z-10 shrink-0">
              {RAIL_TABS.map((tab) => {
                const Icon = tab.icon;
                const isActive = activeTab === tab.id;
                const isGmailTab = tab.id === "gmail";
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id)}
                    onMouseEnter={() => preloadTab(tab.id)}
                    onFocus={() => preloadTab(tab.id)}
                    title={tab.label}
                    className={`relative flex h-10 w-10 items-center justify-center rounded-full transition-all duration-200 cursor-pointer ${
                      isGmailTab
                        ? isActive
                          ? "bg-[#1C1C1D] border-2 border-[#C7F33C]"
                          : "bg-transparent hover:bg-[#3A3B3C]"
                        : isActive
                          ? "bg-[#C7F33C] text-black"
                          : "text-slate-400 hover:bg-[#C7F33C] hover:text-[#111111]"
                    }`}
                  >
                    {isGmailTab ? (
                      <>
                        <img
                          src="/gmail-icon.svg"
                          alt="Gmail History"
                          className={`w-5 h-5 object-contain ${
                            cardNeedsEmailReply && !isActive
                              ? "animate-gmail-bounce"
                              : ""
                          }`}
                        />
                        {cardNeedsEmailReply && !isActive && (
                          <span
                            className="absolute top-1 right-1 w-2 h-2 rounded-full bg-[#C7F33C]"
                            aria-hidden="true"
                          />
                        )}
                      </>
                    ) : (
                      <Icon className="h-5 w-5" strokeWidth={isActive ? 2.5 : 2} />
                    )}
                  </button>
                );
              })}
            </div>

            {/* Right Main Panel Column */}
            <div className="w-full flex-1 bg-[#252728] flex flex-col min-w-0 h-full">
              {card && (
                <>
                  {/* Main Bar */}
                  <div className="flex items-center justify-between px-4 py-3 border-b border-[#1C1C1D] shrink-0 min-h-[56px] bg-[#252728]">
                    <div className="flex flex-col flex-1 pr-3 min-w-0">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-[11px] font-bold text-[#C7F33C] shrink-0">
                          {card.countryCode}
                        </span>
                        <h2 className="text-xs font-semibold text-slate-100 line-clamp-1 flex-1 min-w-0">
                          {card.companyName}
                        </h2>
                        {card.fitScore > 0 && (
                          <span className="text-[11px] font-semibold text-[#C7F33C] tabular-nums shrink-0">
                            Fit {card.fitScore}
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => setIsActionsOpen(true)}
                        className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-400 hover:text-slate-200 font-medium text-left truncate cursor-pointer"
                        title="Edit stage, owner, follow-up, or tags"
                      >
                        <Building2 className="w-3 h-3 text-slate-500 shrink-0" />
                        <span className="truncate">
                          {getCountryDisplayName(card.countryCode)} · {stageLabel}
                        </span>
                        {card.tags.length > 0 && (
                          <span className="inline-flex items-center gap-1 ml-1 shrink-0">
                            {card.tags.slice(0, 3).map((tag) => (
                              <span
                                key={tag.id}
                                className="w-2 h-2 rounded-full"
                                style={{ backgroundColor: tag.color }}
                                title={tag.name}
                              />
                            ))}
                          </span>
                        )}
                      </button>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {card.linkedOpportunityId ? (
                        <Link
                          href="/pipeline"
                          className="relative w-8 h-8 rounded-lg border border-[#C7F33C] bg-[#C7F33C]/15 text-[#C7F33C] hover:bg-[#C7F33C]/25 flex items-center justify-center transition-colors"
                          title="Already in CRM Pipeline — Open Pipeline"
                          aria-label="Open in CRM Pipeline"
                        >
                          <Rocket className="w-4 h-4" />
                          <span className="absolute -top-1 -right-1 w-2 h-2 rounded-full bg-[#C7F33C] border border-[#252728]" />
                        </Link>
                      ) : (
                        <button
                          type="button"
                          disabled={isPromoting}
                          onClick={() => setIsPromoteDrawerOpen(true)}
                          className="w-8 h-8 rounded-lg border border-[#4E4F50] bg-[#3A3B3C] text-slate-300 hover:border-[#C7F33C] hover:text-[#C7F33C] flex items-center justify-center transition-colors cursor-pointer disabled:opacity-50"
                          title="Promote to CRM Pipeline"
                          aria-label="Promote to CRM Pipeline"
                        >
                          {isPromoting ? (
                            <Loader2 className="w-4 h-4 animate-spin" />
                          ) : (
                            <Rocket className="w-4 h-4" />
                          )}
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => setIsActionsOpen(true)}
                        className="p-2 rounded-full transition-colors cursor-pointer text-slate-400 hover:text-slate-200 hover:bg-[#3A3B3C]"
                        title="Card actions (Stage, Owner, Follow-up, Tags)"
                        aria-label="Card actions menu"
                      >
                        <Menu className="w-4 h-4" />
                      </button>

                      <button
                        type="button"
                        onClick={onClose}
                        className="p-2 hover:bg-[#3A3B3C] rounded-full transition-colors text-slate-400 hover:text-slate-200 cursor-pointer"
                        aria-label="Close panel"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {/* Sub Bar per Active Tab */}
                  {activeTab === "activity" &&
                    (isSearchingActivity ? (
                      <div className="flex items-center gap-2 px-4 py-2 border-b border-[#1C1C1D] bg-[#252728] shrink-0 min-h-[44px]">
                        <div className="relative flex-1 flex items-center">
                          <Search className="absolute left-3 w-4 h-4 text-[#C7F33C]" />
                          <input
                            autoFocus
                            type="text"
                            placeholder="Search updates..."
                            value={activitySearchQuery}
                            onChange={(e) =>
                              setActivitySearchQuery(e.target.value)
                            }
                            onKeyDown={(e) => {
                              if (e.key === "Escape") {
                                setIsSearchingActivity(false);
                                setActivitySearchQuery("");
                              }
                            }}
                            className="w-full bg-[#1C1C1D] border border-[#C7F33C]/60 rounded-full pl-9 pr-8 py-1 text-xs text-slate-100 focus:outline-none focus:border-[#C7F33C] placeholder:text-slate-500"
                          />
                          {activitySearchQuery && (
                            <button
                              type="button"
                              onClick={() => setActivitySearchQuery("")}
                              className="absolute right-2.5 p-0.5 text-slate-400 hover:text-white rounded-full cursor-pointer"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setIsSearchingActivity(false);
                            setActivitySearchQuery("");
                          }}
                          className="px-2.5 py-1 text-xs font-medium text-slate-300 hover:text-white rounded-md hover:bg-[#3A3B3C] cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <div className="flex items-center justify-between px-4 py-2 border-b border-[#1C1C1D] bg-[#252728] shrink-0 min-h-[44px]">
                        <div
                          className="flex items-center gap-1 bg-[#1C1C1D] p-0.5 rounded-lg"
                          role="tablist"
                        >
                          {(
                            [
                              { id: "activity", label: "Activity" },
                              { id: "system", label: "System" },
                            ] as const
                          ).map((st) => (
                            <button
                              key={st.id}
                              type="button"
                              role="tab"
                              aria-selected={activitySubTab === st.id}
                              onClick={() => setActivitySubTab(st.id)}
                              className={`px-3 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                                activitySubTab === st.id
                                  ? "bg-[#3A3B3C] text-[#C7F33C]"
                                  : "text-slate-400 hover:text-slate-200"
                              }`}
                            >
                              {st.label}
                            </button>
                          ))}
                        </div>
                        <button
                          type="button"
                          onClick={() => setIsSearchingActivity(true)}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-[#3A3B3C] transition-colors cursor-pointer"
                          title="Search updates"
                          aria-label="Search updates"
                        >
                          <Search className="w-4 h-4" />
                        </button>
                      </div>
                    ))}

                  {activeTab === "intel" && (
                    <div className="flex items-center justify-between px-4 py-2 border-b border-[#1C1C1D] bg-[#252728] shrink-0 min-h-[44px]">
                      <span className="text-xs font-semibold text-slate-200 px-1">
                        Company Profile &amp; Due-Diligence
                      </span>
                      <button
                        type="button"
                        onClick={() => onOpenFullImporterProfile(card.id)}
                        className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-lg bg-[#1C1C1D] hover:bg-[#3A3B3C] text-[11px] font-semibold text-slate-200 hover:text-[#C7F33C] transition-colors cursor-pointer"
                      >
                        <span>Email Composer</span>
                        <ExternalLink className="w-3 h-3" />
                      </button>
                    </div>
                  )}

                  {/* Active Tab Body (Inactive tabs unmount cleanly) */}
                  {activeTab === "activity" && (
                    <TrackingActivityTab
                      entityId={card.id}
                      trackingStage={card.trackingStage}
                      trackingGoal={card.trackingGoal}
                      hasUnreadReply={cardNeedsEmailReply}
                      subTab={activitySubTab}
                      searchQuery={activitySearchQuery}
                      activities={activities}
                      isLoadingActivities={isLoadingActivities}
                      onChangeGoal={(nextGoal) =>
                        onUpdateCard(card.id, { trackingGoal: nextGoal })
                      }
                      onLogActivity={handleLogActivity}
                    />
                  )}

                  {activeTab === "gmail" && (
                    <TrackingGmailHistoryTab
                      card={card}
                      importerDetail={importerDetail}
                      gmailStatus={gmailStatus}
                      onSendGmailPitch={handleSendGmailPitch}
                    />
                  )}

                  {activeTab === "intel" && (
                    <TrackingIntelTab
                      card={card}
                      importerDetail={importerDetail}
                    />
                  )}
                </>
              )}
            </div>
          </div>

          <div
            id="tracking-panel-activity-dock"
            className="w-full shrink-0 z-10 empty:hidden"
          />

          {/* Mobile Bottom Tab Bar */}
          <div className="flex md:hidden w-full h-12 border-t border-[#1C1C1D] bg-[#252728] items-center justify-around px-3 shrink-0 z-10">
            {RAIL_TABS.map((tab) => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.id;
              const isGmailTab = tab.id === "gmail";
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  title={tab.label}
                  className={`relative flex items-center justify-center h-9 w-9 rounded-full transition-all duration-200 cursor-pointer ${
                    isGmailTab
                      ? isActive
                        ? "bg-[#1C1C1D] border-2 border-[#C7F33C]"
                        : "hover:bg-[#3A3B3C]/50"
                      : isActive
                        ? "bg-[#C7F33C] text-black"
                        : "text-slate-400 hover:bg-[#3A3B3C]/50 hover:text-slate-200"
                  }`}
                >
                  {isGmailTab ? (
                    <img
                      src="/gmail-icon.svg"
                      alt="Gmail History"
                      className={`w-5 h-5 object-contain ${
                        cardNeedsEmailReply && !isActive
                          ? "animate-gmail-bounce"
                          : ""
                      }`}
                    />
                  ) : (
                    <Icon className="h-5 w-5" strokeWidth={isActive ? 2.5 : 2} />
                  )}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {card && (
        <TrackingCardActionsDrawer
          isOpen={isActionsOpen}
          onClose={() => setIsActionsOpen(false)}
          card={card}
          availableTags={availableTags}
          owners={owners}
          isPromoting={isPromoting}
          onUpdateCard={onUpdateCard}
          onCreateTag={onCreateTag}
          onDeleteTag={onDeleteTag}
          onPromoteToPipeline={async () => {
            setIsActionsOpen(false);
            setIsPromoteDrawerOpen(true);
          }}
          onRemoveFromTracking={() => onRemoveFromTracking(card.id)}
        />
      )}

      <PromoteToPipelineDrawer
        isOpen={isPromoteDrawerOpen}
        card={card}
        owners={owners}
        onClose={() => setIsPromoteDrawerOpen(false)}
        onConfirm={handleConfirmPromote}
      />
    </>
  );
});
