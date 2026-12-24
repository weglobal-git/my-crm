"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import useSWR, { preload, useSWRConfig } from "swr";
import {
  Building2,
  ExternalLink,
  Loader2,
  Menu,
  Rocket,
  Search,
  X,
} from "lucide-react";
import { SlideOverPanel } from "@/components/ui/overlays";
import type { AiHighlightAnnotation } from "@/lib/ai-agent/types";
import { buildHighlightTurnDisplayText } from "@/lib/ai-agent/highlight-annotations";
import {
  readAiModeSessionTurns,
  writeAiModeSessionTurns,
} from "@/lib/ai-agent/ai-mode-session-store";
import type { GmailOutgoingAttachment } from "@/lib/gmail/gmail-mime-core";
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
import {
  TrackingDrawerDesktopRail,
  TrackingDrawerMobileTabBar,
  type TrackingDrawerTabId as DrawerTabId,
} from "./TrackingDrawerTabRail";
import { TrackingCardActionsDrawer } from "./TrackingCardActionsDrawer";
import {
  TrackingAiAdvisorDrawer,
  type TrackingAdvisorLaunchPayload,
  type TrackingAdvisorLaunchRequest,
  type TrackingAdvisorTurn,
} from "./TrackingAiAdvisorDrawer";
import type { TrackingAiOverviewDto } from "@/lib/plan/core/tracking-ai-overview";
import type { AiOverviewShellSourceKind } from "@/components/ui/AiOverviewShell";
import { AiOverviewTriggerButton } from "@/components/ui/AiOverviewTriggerButton";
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
  const [cachedCard, setCachedCard] = useState<TrackingCardDto | null>(card);
  const [prevIsOpen, setPrevIsOpen] = useState(isOpen);

  const [activeTab, setActiveTab] = useState<DrawerTabId>(initialTab || "activity");
  const [activitySubTab, setActivitySubTab] = useState<ActivitySubTab>("activity");

  useEffect(() => {
    if (isOpen && initialTab) {
      setActiveTab(initialTab);
    }
  }, [isOpen, initialTab, card?.id]);
  const { mutate: globalMutate } = useSWRConfig();
  const [isSearchingActivity, setIsSearchingActivity] = useState(false);
  const [activitySearchQuery, setActivitySearchQuery] = useState("");
  const [isActionsOpen, setIsActionsOpen] = useState(false);
  const [isPromoteDrawerOpen, setIsPromoteDrawerOpen] = useState(false);
  const [isPromoting, setIsPromoting] = useState(false);

  const entityId = card?.id ?? null;

  // Shared slide-in AI Mode state — isolated per channel & persisted in temporary session store (0 DB bloat)
  const [isAdvisorOpen, setIsAdvisorOpen] = useState(false);
  const [hasOpenedAdvisor, setHasOpenedAdvisor] = useState(false);
  const [advisorTurnsByScope, setAdvisorTurnsByScope] = useState<
    Record<"activity" | "gmail", TrackingAdvisorTurn[]>
  >(() => {
    const saved = readAiModeSessionTurns<TrackingAdvisorTurn>("radar", entityId);
    return { activity: saved.activity ?? [], gmail: saved.gmail ?? [] };
  });
  const [advisorLaunchRequest, setAdvisorLaunchRequest] =
    useState<TrackingAdvisorLaunchRequest | null>(null);
  const [overviewByScope, setOverviewByScope] = useState<
    Record<"activity" | "gmail", TrackingAiOverviewDto | null>
  >({ activity: null, gmail: null });
  const [pendingComposerDraft, setPendingComposerDraft] = useState<{
    id: number;
    to?: string;
    subject: string;
    body: string;
  } | null>(null);
  const advisorLaunchSeqRef = useRef(0);

  const [prevEntityId, setPrevEntityId] = useState<string | null>(entityId);
  if (entityId !== prevEntityId) {
    setPrevEntityId(entityId);
    setIsAdvisorOpen(false);
    const saved = readAiModeSessionTurns<TrackingAdvisorTurn>("radar", entityId);
    setAdvisorTurnsByScope({ activity: saved.activity ?? [], gmail: saved.gmail ?? [] });
    setAdvisorLaunchRequest(null);
    setOverviewByScope({ activity: null, gmail: null });
    setPendingComposerDraft(null);
  }
  const activeAdvisorScope: "activity" | "gmail" =
    activeTab === "gmail" ? "gmail" : "activity";
  const setAdvisorTurnsForScope = useCallback(
    (
      targetScope: "activity" | "gmail",
      updater: React.SetStateAction<TrackingAdvisorTurn[]>
    ) => {
      setAdvisorTurnsByScope((prev) => {
        const current = prev[targetScope] ?? [];
        const next = typeof updater === "function" ? updater(current) : updater;
        const nextMap = { ...prev, [targetScope]: next };
        writeAiModeSessionTurns("radar", entityId, nextMap);
        return nextMap;
      });
    },
    [entityId]
  );
  const handleActivityOverviewLoaded = useCallback(
    (ov: TrackingAiOverviewDto | null) => {
      setOverviewByScope((prev) => (prev.activity === ov ? prev : { ...prev, activity: ov }));
    },
    []
  );
  const handleGmailOverviewLoaded = useCallback(
    (ov: TrackingAiOverviewDto | null) => {
      setOverviewByScope((prev) => (prev.gmail === ov ? prev : { ...prev, gmail: ov }));
    },
    []
  );

  if (card && card !== cachedCard) {
    setCachedCard(card);
  }
  if (isOpen !== prevIsOpen) {
    setPrevIsOpen(isOpen);
    if (!isOpen) {
      setIsActionsOpen(false);
      setIsPromoteDrawerOpen(false);
      setIsAdvisorOpen(false);
    }
  }

  const handleOpenAdvisor = useCallback((req: TrackingAdvisorLaunchPayload) => {
    advisorLaunchSeqRef.current += 1;
    setHasOpenedAdvisor(true);
    setIsAdvisorOpen(true);
    setAdvisorLaunchRequest({ ...req, id: advisorLaunchSeqRef.current });
  }, []);

  const handleWorkspaceHighlightAsk = useCallback(
    (annotation: AiHighlightAnnotation) => {
      handleOpenAdvisor({
        mode: "ask",
        scope: activeAdvisorScope,
        prompt: annotation.comment || "",
        displayLabel: buildHighlightTurnDisplayText([annotation], annotation.comment),
        annotations: [annotation],
      });
    },
    [activeAdvisorScope, handleOpenAdvisor]
  );

  const handleSelectOverviewSource = useCallback((src: AiOverviewShellSourceKind) => {
    if (src === "EMAIL") setActiveTab("gmail");
  }, []);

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
    bcc?: string | null;
    subject: string;
    body: string;
    signatureHtml?: string | null;
    signatureText?: string | null;
    attachments?: GmailOutgoingAttachment[] | null;
    senderMode?: "team" | "personal" | null;
    followUpDays: number;
    threadId?: string | null;
    threadOwnerEmail?: string | null;
    inReplyTo?: string | null;
    references?: string | null;
    quotedText?: string | null;
    enableOpenTracking?: boolean;
    isColdOutreach?: boolean;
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
    const gKey = gmailHistoryKey(entityId);
    if (gKey) void globalMutate(gKey);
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

  const displayCard = card ?? cachedCard;
  const stageLabel =
    TRACKING_STAGES.find((s) => s.id === displayCard?.trackingStage)?.label ||
    (displayCard?.trackingStage === "DROPPED" ? "Hold" : "Leads");
  const cardNeedsEmailReply = displayCard ? doesCardNeedEmailReply(displayCard) : false;

  return (
    <>
      <SlideOverPanel
        isOpen={isOpen}
        onClose={onClose}
        size="default"
        layer="drawer"
        hideHeader
        noBodyPadding
        leftCompanionOpen={isAdvisorOpen}
        leftCompanionHostId="tracking-panel-ai-companion-host"
        onWorkspaceHighlightAsk={handleWorkspaceHighlightAsk}
        closeOnEscape={!isActionsOpen && !isPromoteDrawerOpen && !isAdvisorOpen}
        ariaLabel={displayCard?.companyName || "Tracking Entity"}
      >
        <div
          id="tracking-panel-slide-host"
          className="relative flex flex-col w-full h-full overflow-hidden bg-[#252728]"
        >
          <div className="flex flex-col md:flex-row w-full flex-1 min-h-0 overflow-hidden">
            {/* Desktop Left Tab Rail */}
            <TrackingDrawerDesktopRail
              activeTab={activeTab}
              cardNeedsEmailReply={cardNeedsEmailReply}
              onSelectTab={setActiveTab}
              onPreloadTab={preloadTab}
            />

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

                  {/* Sub Bar per Active Tab — mirrors /pipeline (Activity | Gmail | System) */}
                  {(activeTab === "activity" || activeTab === "gmail") &&
                    (activeTab === "activity" && isSearchingActivity ? (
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
                          className="flex items-center gap-1 bg-[#1C1C1D] p-1 rounded-lg"
                          role="tablist"
                        >
                          {(
                            [
                              { id: "activity", label: "Activity" },
                              { id: "gmail", label: "Gmail" },
                              { id: "system", label: "System" },
                            ] as const
                          ).map((st) => {
                            const isSelected =
                              st.id === "gmail"
                                ? activeTab === "gmail"
                                : activeTab === "activity" && activitySubTab === st.id;
                            return (
                              <button
                                key={st.id}
                                type="button"
                                role="tab"
                                aria-selected={isSelected}
                                onMouseEnter={
                                  st.id === "gmail" ? () => preloadTab("gmail") : undefined
                                }
                                onFocus={
                                  st.id === "gmail" ? () => preloadTab("gmail") : undefined
                                }
                                onClick={() => {
                                  if (st.id === "gmail") {
                                    setIsSearchingActivity(false);
                                    setActiveTab("gmail");
                                  } else {
                                    setActiveTab("activity");
                                    setActivitySubTab(st.id);
                                  }
                                }}
                                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                                  isSelected
                                    ? "bg-[#3A3B3C] text-[#C7F33C]"
                                    : "text-slate-400 hover:text-slate-200"
                                }`}
                              >
                                <span>{st.label}</span>
                                {st.id === "gmail" && cardNeedsEmailReply && (
                                  <span
                                    className="inline-flex items-center justify-center w-2 h-2 rounded-full bg-[#C7F33C]"
                                    aria-label="Unread email reply"
                                  />
                                )}
                              </button>
                            );
                          })}
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          {activeTab === "activity" && (
                            <button
                              type="button"
                              onClick={() => setIsSearchingActivity(true)}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-[#3A3B3C] transition-colors cursor-pointer"
                              title="Search updates"
                              aria-label="Search updates"
                            >
                              <Search className="w-4 h-4" />
                            </button>
                          )}
                          <AiOverviewTriggerButton
                            isActive={isAdvisorOpen}
                            turnCount={advisorTurnsByScope[activeAdvisorScope].length}
                            hasPendingAlert={cardNeedsEmailReply && activeTab === "gmail"}
                            summaryTooltip={
                              overviewByScope[activeAdvisorScope]?.highlightedPhrase ?? null
                            }
                            onClick={() =>
                              isAdvisorOpen
                                ? setIsAdvisorOpen(false)
                                : handleOpenAdvisor({
                                    mode: "resume",
                                    scope: activeAdvisorScope,
                                  })
                            }
                          />
                        </div>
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
                      advisorTurnCount={advisorTurnsByScope.activity.length}
                      onOpenAdvisor={handleOpenAdvisor}
                      onSelectSource={handleSelectOverviewSource}
                      onOverviewLoaded={handleActivityOverviewLoaded}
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
                      advisorTurnCount={advisorTurnsByScope.gmail.length}
                      pendingComposerDraft={pendingComposerDraft}
                      onConsumeComposerDraft={() => setPendingComposerDraft(null)}
                      onOpenAdvisor={handleOpenAdvisor}
                      onOverviewLoaded={handleGmailOverviewLoaded}
                      onChangeGoal={(nextGoal) =>
                        onUpdateCard(card.id, { trackingGoal: nextGoal })
                      }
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
          <TrackingDrawerMobileTabBar
            activeTab={activeTab}
            cardNeedsEmailReply={cardNeedsEmailReply}
            onSelectTab={setActiveTab}
          />
        </div>
      </SlideOverPanel>

      {card && (hasOpenedAdvisor || isAdvisorOpen) && (
        <TrackingAiAdvisorDrawer
          isOpen={isAdvisorOpen}
          onClose={() => setIsAdvisorOpen(false)}
          entityId={card.id}
          companyName={card.companyName}
          scope={activeAdvisorScope}
          connectedEmail={gmailStatus.emailAddress}
          fallbackRecipient={card.email}
          overview={overviewByScope[activeAdvisorScope]}
          turns={advisorTurnsByScope[activeAdvisorScope]}
          setTurnsForScope={setAdvisorTurnsForScope}
          launchRequest={advisorLaunchRequest}
          onLaunchHandled={() => setAdvisorLaunchRequest(null)}
          onSendGmailPitch={handleSendGmailPitch}
          onLogActivity={handleLogActivity}
          onEditInGmailComposer={(draft) => {
            setActiveTab("gmail");
            setPendingComposerDraft({ id: Date.now(), ...draft });
          }}
        />
      )}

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
