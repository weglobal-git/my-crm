"use client";

import { MessageSquare, Save } from "lucide-react";
import { GeminiIcon } from "@/components/ui/GeminiIcon";
import { OpportunityWithRelations } from "./KanbanCard";

import { deleteActivityLog, updateOpportunity } from "@/lib/actions/opportunity";
import { getAccountOverviewKey } from "@/lib/contact/account-cache-keys";
import { useDealMembersMutation, type TeamMemberItem } from "@/hooks/useDealMembersMutation";
import {
  markDealAiHandled,
  toggleOpportunityAiEnabled,
} from "@/lib/actions/ai-agent";
import {
  dealScopedAiOverviewKey,
  type AiAdvisorActionType,
  type AiOverviewScope,
  type DealAiOverviewDTO,
} from "@/lib/ai-agent/types";
import { readCachedDealOverview, writeCachedDealOverview } from "@/lib/ai-agent/overview-client-cache";
import { dealChannelSummaryKey } from "@/lib/inbox/account-inbox-core";
import dynamic from "next/dynamic";
import { requestDealTransfer } from "@/lib/actions/notification";
import { useEffect, useState, useRef, useCallback, useMemo } from "react";
import useSWR, { useSWRConfig, preload } from "swr";
import useSWRInfinite from "swr/infinite";
import { useSession } from "next-auth/react";
import { OpportunityType } from "@prisma/client";
import { usePermissions } from "@/providers/PermissionProvider";
import { IconMap } from "@/lib/menu-registry";
import { useDialog } from "@/providers/DialogProvider";
import type { CustomerTabRef } from "./CustomerTab";
import { EditDealMainBar } from "./EditDealMainBar";
import { EditDealSubBar, SubBarActionItem } from "./EditDealSubBar";
import { ActivityFeedTab } from "./ActivityFeedTab";
import { startDealProgressFlow, type DealProgressResponse } from "@/lib/actions/progress-flow";
import {
  buildStartedFlowOpportunityPatch,
  fetchAccountOverviewGet,
  fetchCrmUsersDirectory,
  fetchDealActivityLogs,
  fetchDealAiOverview,
  fetchDealChannelSummaryGet,
  fetchDealProgressFlowGet,
  fetchDealSharedMediaGet,
  mapSelectedDrawerUsersToTeamMembers,
  patchDealFromProgressUpdateEvent,
  patchProgressFlowFromOpportunityUpdate,
} from "@/lib/pipeline-drawer-fetchers";
import type { StartFlowUserItem } from "./StartProductionFlowDrawer";

const loadCustomerTab = () => import("./CustomerTab").then((m) => m.CustomerTab);
const CustomerTab = dynamic(loadCustomerTab, { ssr: false });
const loadAccountUnifiedTab = () =>
  import("@/components/contact/AccountUnifiedTab").then((m) => m.AccountUnifiedTab);
const AccountUnifiedTab = dynamic(loadAccountUnifiedTab, { ssr: false });
const loadDealProgressTab = () => import("./DealProgressTab").then((m) => m.DealProgressTab);
const DealProgressTab = dynamic(loadDealProgressTab, { ssr: false });
const DealProgressSystemTab = dynamic(
  () => import("./DealProgressSystemTab").then((m) => m.DealProgressSystemTab),
  { ssr: false }
);
const loadSharedMediaTab = () => import("./SharedMediaTab").then((m) => m.SharedMediaTab);
const SharedMediaTab = dynamic(loadSharedMediaTab, { ssr: false });
const loadDealSystemLogsTab = () => import("./DealSystemLogsTab").then((m) => m.DealSystemLogsTab);
const DealSystemLogsTab = dynamic(loadDealSystemLogsTab, { ssr: false });
import {
  buildActivityWorkspaceSubTabs,
  buildChatHelpMeReplyLaunch,
  buildGmailHelpMeReplyLaunch,
} from "./DealInboxTab";
import type { AiAdvisorLaunchRequest, AiAdvisorTurn } from "./DealAiAdvisorDrawer";
const loadDealInboxTab = () => import("./DealInboxTab").then((m) => m.DealInboxTab);
const DealInboxTab = dynamic(loadDealInboxTab, { ssr: false });
const DealAiAdvisorDrawer = dynamic(() => import("./DealAiAdvisorDrawer").then((m) => m.DealAiAdvisorDrawer), { ssr: false });
const loadDealMembersDrawer = () => import("./DealMembersDrawer").then((m) => m.DealMembersDrawer);
const DealMembersDrawer = dynamic(loadDealMembersDrawer, { ssr: false });

const MemberSelectDrawer = dynamic(() => import("./MemberSelectDrawer").then((m) => m.MemberSelectDrawer), {
  ssr: false,
});
const StartProductionFlowDrawer = dynamic(() => import("./StartProductionFlowDrawer").then((m) => m.StartProductionFlowDrawer), {
  ssr: false,
});
const DealActionsDrawer = dynamic(() => import("./DealActionsDrawer").then((m) => m.DealActionsDrawer), {
  ssr: false,
});
const DealImageLightbox = dynamic(() => import("./DealImageLightbox").then((m) => m.DealImageLightbox), {
  ssr: false,
});
import { clearAllDraftsForDeal } from "@/lib/deal-draft-store";
import { applyOptimisticTopicPatch, rollbackTopicPatch, shouldAcceptRevision, normalizeRevision } from "@/lib/deal-topic-sync";
import { rollbackDeletedPageItem } from "@/lib/pipeline-delete-rollback";
import { isDueDateFulfilled } from "@/lib/business-days";
import { renderCommentText } from "@/components/ui/HighlightText";
export { renderCommentText };
import { acquireChannelWhenConnected } from "@/lib/pusher-subscription-manager";
import { PIPELINE_REALTIME_BRIDGE_EVENT } from "@/lib/pusher-connection-manager";
import { useSwipeToClose } from "@/hooks/useSwipeToClose";
import {
  applyActivityEvent,
  activityFeedKey,
  buildInitialActivityFallback,
  type ActivityLogWithRelations,
  type ActivityUpdateEvent,
} from "@/lib/pipeline-activity-cache";

export type TabType = 'activity' | 'gmail' | 'whatsapp' | 'line' | 'system' | 'inbox' | 'information' | 'cardInfo' | 'progress' | 'sharedMedia';

interface EditDealPanelProps {
  deal: OpportunityWithRelations;
  initialTab?: TabType;
  isOpen: boolean;
  onClose: () => void;
  onDealClosed?: (dealId: string, status: "WON" | "LOST") => void;
  onActiveTabChange?: (tab: TabType) => void;
}

export function EditDealPanel({ deal, initialTab = 'activity', isOpen, onClose, onDealClosed, onActiveTabChange }: EditDealPanelProps) {
  const { dragOffset, isDragging, isDismissed, swipeHandlers } = useSwipeToClose({
    onClose,
    isOpen,
  });
  const { mutate } = useSWRConfig();
  const [activitySearchQuery, setActivitySearchQuery] = useState("");
  const { visibleRightMenus, canSee, isAdmin: isPermAdmin } = usePermissions();
  const canUseSalesDeal = canSee("pipeline.information");
  const canUseAccountTab = isPermAdmin || canSee("contact") || canUseSalesDeal;
  const canSeeActivity = isPermAdmin || canSee("pipeline.activity");
  const rawRightMenus = visibleRightMenus("pipeline");
  const canShowInboxSubTabs = (deal.type === 'SALES_DEAL' || Boolean(deal.company?.id)) && canSeeActivity;
  const rightMenus = useMemo(() => {
    return rawRightMenus
      .filter((m) => {
        if (m.key === 'pipeline.summary' || m.key === 'pipeline.notes' || m.key === 'pipeline.quotation' || m.key === 'pipeline.teamChat' || m.key === 'pipeline.collaborate' || m.key === 'pipeline.inbox') return false;
        if (m.key === 'pipeline.information' || m.key === 'pipeline.progress') return deal.type === 'SALES_DEAL';
        // Unified Account tab is strictly restricted from Factory/Warehouse (requires Contact or Sale Deal permission)
        if (m.key === 'pipeline.cardInfo') return canUseAccountTab && (deal.type === 'SALES_DEAL' || Boolean(deal.company?.id));
        // Shared Media is scoped to Activity attachments (retired Team Chat) — hide empty tab from Factory/Warehouse
        if (m.key === 'pipeline.sharedMedia') return canSeeActivity;
        return true;
      })
      .map((m) =>
        m.key === 'pipeline.cardInfo'
          ? { ...m, label: 'Account', iconName: 'Building2' }
          : m
      );
  }, [rawRightMenus, deal.type, deal.company?.id, canSeeActivity, canUseAccountTab]);

  // Normalize legacy 'inbox' initialTab -> 'gmail' sub-tab inside Activity workspace
  const normalizedInitialTab: TabType =
    initialTab === 'inbox' ? (canShowInboxSubTabs ? 'gmail' : 'activity') : initialTab;
  const isActivityWorkspaceInitial =
    canShowInboxSubTabs && (normalizedInitialTab === 'gmail' || normalizedInitialTab === 'whatsapp' || normalizedInitialTab === 'line');
  const allowedInitialTab: TabType =
    isActivityWorkspaceInitial || rightMenus.find(m => m.key.endsWith(`.${normalizedInitialTab}`))
      ? normalizedInitialTab
      : (rightMenus.find(m => m.key === 'pipeline.progress')
          ? 'progress'
          : (rightMenus[0]?.key.split('.').pop() as TabType || (canSeeActivity ? 'activity' : 'cardInfo')));
  const [activeTab, setActiveTab] = useState<TabType>(allowedInitialTab === ('duedate' as TabType) ? (canSeeActivity ? 'activity' : 'cardInfo') : allowedInitialTab);

  useEffect(() => {
    onActiveTabChange?.(activeTab);
  }, [activeTab, onActiveTabChange]);

  const { toast } = useDialog();

  // Lightbox Preview State (Supports multi-image gallery with Next/Prev)
  const [previewLightbox, setPreviewLightbox] = useState<{
    images: string[];
    currentIndex: number;
  } | null>(null);

  const handleOpenPreview = useCallback((url: string, index?: number, allUrls?: string[]) => {
    if (allUrls && allUrls.length > 0) {
      const initialIdx = typeof index === 'number' ? index : allUrls.indexOf(url);
      setPreviewLightbox({
        images: allUrls,
        currentIndex: initialIdx >= 0 ? initialIdx : 0
      });
    } else {
      setPreviewLightbox({
        images: [url],
        currentIndex: 0
      });
    }
  }, [setPreviewLightbox]);


  // Topic state & Concurrency Tracking (Pillar 3)
  const [topic, setTopic] = useState(deal.topic || 'Untitled Deal');
  const lastTopicRevisionRef = useRef<number>(normalizeRevision(deal.updatedAt));
  const pendingTopicMutationRef = useRef<string | null>(null);

  useEffect(() => {
    if (deal.topic && deal.topic !== topic) {
      const incomingRev = normalizeRevision(deal.updatedAt);
      if (shouldAcceptRevision(lastTopicRevisionRef.current, incomingRev) && !pendingTopicMutationRef.current) {
        setTopic(deal.topic);
        lastTopicRevisionRef.current = incomingRev;
      }
    }
  }, [deal.topic, deal.updatedAt, topic]);

  const handleTopicSave = useCallback(
    async (newTopic: string) => {
      const trimmed = newTopic.trim();
      if (!trimmed || trimmed === topic) return;

      const previousTopic = topic;
      const mutationId = `topic-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      pendingTopicMutationRef.current = mutationId;

      // 1. Optimistic Paint on header & SWR cache instantly (< 10ms)
      setTopic(trimmed);
      void mutate(
        (key) => Array.isArray(key) && key[0] === 'pipeline-deals',
        (deals: OpportunityWithRelations[] | undefined) =>
          applyOptimisticTopicPatch(deals, deal.id, trimmed),
        { revalidate: false }
      );

      // 2. Fire server action in background
      try {
        const updated = await updateOpportunity(deal.id, { topic: trimmed }, mutationId);
        const serverRevision = normalizeRevision(updated?.updatedAt) || Date.now();
        if (shouldAcceptRevision(lastTopicRevisionRef.current, serverRevision)) {
          lastTopicRevisionRef.current = serverRevision;
        }

        toast({ title: 'Success', description: 'Topic updated successfully', type: 'success' });
      } catch (error) {
        // 3. Granular Rollback on definite failure
        console.error('[EditDealPanel] Failed to update topic:', error);
        setTopic(previousTopic);
        void mutate(
          (key) => Array.isArray(key) && key[0] === 'pipeline-deals',
          (deals: OpportunityWithRelations[] | undefined) =>
            rollbackTopicPatch(deals, deal.id, previousTopic),
          { revalidate: false }
        );
        const msg = error instanceof Error ? error.message : 'Failed to update topic';
        toast({ title: 'Error', description: msg, type: 'error' });
        throw error;
      } finally {
        pendingTopicMutationRef.current = null;
      }
    },
    [deal.id, topic, mutate, toast]
  );


  const [isSearching, setIsSearching] = useState(false);
  const [showHamburgerMenu, setShowHamburgerMenu] = useState(false);
  const hamburgerMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleHamburgerClickOutside = (e: MouseEvent) => {
      if (hamburgerMenuRef.current && !hamburgerMenuRef.current.contains(e.target as Node)) {
        setShowHamburgerMenu(false);
      }
    };
    if (showHamburgerMenu) {
      document.addEventListener('mousedown', handleHamburgerClickOutside);
    }
    return () => document.removeEventListener('mousedown', handleHamburgerClickOutside);
  }, [showHamburgerMenu]);

  const [isTransferring, setIsTransferring] = useState(false);
  const [prevDealId, setPrevDealId] = useState(deal.id);
  const [dealType, setDealType] = useState(deal.type);

  if (deal.id !== prevDealId) {
    setPrevDealId(deal.id);
    setDealType(deal.type);
  }

  const { data: session } = useSession();
  const isAdmin = Boolean(
    isPermAdmin ||
    (session?.user as Record<string, unknown>)?.role === "ADMIN" ||
    session?.user?.email === "weglobal.server@gmail.com"
  );
  const isOwner = Boolean(
    (session?.user?.id && (session.user.id === deal.ownerId || session.user.id === deal.owner?.id)) ||
    (session?.user?.email && deal.owner?.email && session.user.email.toLowerCase() === deal.owner.email.toLowerCase())
  );
  const isTeamMember = Boolean(
    deal.teamMembers?.some(tm => 
      (session?.user?.id && tm.id === session.user.id) ||
      (session?.user?.email && tm.email && session.user.email.toLowerCase() === tm.email.toLowerCase())
    )
  );
  const userRole = (session?.user as Record<string, unknown>)?.role as string | undefined;
  const userDepartments = ((session?.user as Record<string, unknown>)?.departments as string[]) || [];
  const isManagerOfOwner = Boolean(
    userRole === "MANAGEMENT" &&
    (deal.owner as { departments?: { id: string; name: string }[] })?.departments?.some(d => userDepartments.includes(d.name))
  );
  const canInvite = isOwner || isAdmin || isManagerOfOwner || (isTeamMember && canSeeActivity);
  const canDelete = isAdmin || isOwner;
  const canCloseDeal = (isAdmin || isOwner || isManagerOfOwner) && deal.status === "OPEN" && (isAdmin || canSeeActivity);
  const canConvert = deal.status === "OPEN" && dealType === 'INTERNAL_TASK' && (isOwner || isAdmin || isManagerOfOwner) && (canUseSalesDeal || isAdmin);
  const canConvertToInternal = isAdmin && deal.status === "OPEN" && dealType === 'SALES_DEAL';
  const isAiVirtualOwner = Boolean(deal.owner?.isAiSystemUser);
  const canDecideAiPlan = Boolean(
    canSeeActivity &&
      (isAdmin || isOwner || isTeamMember || isManagerOfOwner || isAiVirtualOwner)
  );
  const canManageChannels = Boolean(
    isAdmin ||
      userRole === "MANAGEMENT" ||
      isOwner ||
      isAiVirtualOwner
  );
  const canManageAiMemory = Boolean(isAdmin || userRole === "MANAGEMENT");
  const hasCardActions = Boolean(
    canCloseDeal ||
      canConvert ||
      canConvertToInternal ||
      canDelete ||
      canManageAiMemory
  );
  const canEditDueDate = (isOwner || isAdmin || userRole === "MANAGEMENT") && (isAdmin || canSeeActivity);
  const canEditTopic = isOwner || isAdmin || (isTeamMember && canSeeActivity);


  // Card Actions Drawer State (Standard Component)
  const [isActionsDrawerOpen, setIsActionsDrawerOpen] = useState(false);
  const [actionsDrawerInitialTab, setActionsDrawerInitialTab] = useState<'deal' | 'ai'>('deal');
  const [isStartFlowDrawerOpen, setIsStartFlowDrawerOpen] = useState(false);
  const [isStartingProductionFlow, setIsStartingProductionFlow] = useState(false);
  const [localFlowStatus, setLocalFlowStatus] = useState<string | null>(
    deal.progressFlow?.status ?? (deal.progressFlow ? "ACTIVE" : null)
  );

  // Keep localFlowStatus synced when deal changes
  const [prevFlowSyncKey, setPrevFlowSyncKey] = useState(
    `${deal.id}:${deal.progressFlow?.id ?? ""}:${deal.progressFlow?.status ?? ""}`
  );
  const nextFlowSyncKey = `${deal.id}:${deal.progressFlow?.id ?? ""}:${deal.progressFlow?.status ?? ""}`;
  if (nextFlowSyncKey !== prevFlowSyncKey) {
    setPrevFlowSyncKey(nextFlowSyncKey);
    setLocalFlowStatus(
      deal.progressFlow?.status ?? (deal.progressFlow ? "ACTIVE" : null)
    );
  }
  const isProductionFlowActive = localFlowStatus === "ACTIVE";
  const canManageProductionFlow = Boolean(
    dealType === "SALES_DEAL" &&
      deal.status === "OPEN" &&
      (isOwner || isAdmin || isManagerOfOwner) &&
      (canUseSalesDeal || isAdmin)
  );

  // Tab Sub-States
  const [sharedMediaSubTab, setSharedMediaSubTab] = useState<"images" | "links" | "files">("images");
  const [progressSubTab, setProgressSubTab] = useState<'progress' | 'system'>('progress');
  const [progressSystemSearchQuery, setProgressSystemSearchQuery] = useState("");
  const [isSearchingProgressSystem, setIsSearchingProgressSystem] = useState(false);
  const customerTabRef = useRef<CustomerTabRef>(null);
  const [isSavingCustomerTab, setIsSavingCustomerTab] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => setActiveTab(allowedInitialTab), 0);
    return () => clearTimeout(t);
  }, [allowedInitialTab, isOpen]);

  useEffect(() => {
    if (!isOpen) {
      clearAllDraftsForDeal(deal.id);
    }
  }, [isOpen, deal.id]);


  // Intent-debounced Tab Data Preloading (120ms hover delay prevents prefetch storms
  // when sweeping cursor across sidebar icons; uses parallel HTTP GET fetchers).
  const hoverPreloadTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const preloadDealTab = useCallback((tabId: TabType) => {
    if (!deal.id) return;
    if (tabId === 'information') {
      void loadCustomerTab();
    } else if (tabId === 'cardInfo') {
      void loadAccountUnifiedTab();
      if (deal.company?.id) {
        const companyId = deal.company.id;
        void preload(getAccountOverviewKey(companyId), () => fetchAccountOverviewGet(companyId)).catch(() => {});
      }
    } else if (tabId === 'sharedMedia') {
      void loadSharedMediaTab();
      void preload(['opportunity-shared-media', deal.id], () => fetchDealSharedMediaGet(deal.id)).catch(() => {});
    } else if (tabId === 'progress') {
      void loadDealProgressTab();
      void preload(['deal-progress-flow', deal.id], () => fetchDealProgressFlowGet(deal.id, { includeLogs: false })).catch(() => {});
    } else if (tabId === 'system') {
      void loadDealSystemLogsTab();
    } else if (tabId === 'gmail' || tabId === 'whatsapp' || tabId === 'line' || tabId === 'inbox') {
      void loadDealInboxTab();
    }
  }, [deal.id, deal.company]);

  const schedulePreloadDealTab = useCallback((tabId: TabType) => {
    if (hoverPreloadTimerRef.current) clearTimeout(hoverPreloadTimerRef.current);
    hoverPreloadTimerRef.current = setTimeout(() => {
      hoverPreloadTimerRef.current = null;
      preloadDealTab(tabId);
    }, 120);
  }, [preloadDealTab]);

  const cancelPreloadDealTab = useCallback(() => {
    if (hoverPreloadTimerRef.current) {
      clearTimeout(hoverPreloadTimerRef.current);
      hoverPreloadTimerRef.current = null;
    }
  }, []);

  useEffect(() => () => cancelPreloadDealTab(), [cancelPreloadDealTab]);

  // Team Members State & Mutation Hook
  const {
    localTeamMembers,
    isAddingMembers,
    isRemovingId,
    handleAddMembers,
    handleRemoveMember,
    applyPusherMemberEvent,
  } = useDealMembersMutation({
    dealId: deal.id,
    initialMembers: (deal.teamMembers || []) as TeamMemberItem[],
    dealUpdatedAt: deal.updatedAt,
    currentUserId: session?.user?.id,
    isOwner,
    isAdmin,
    onSelfLeft: onClose,
    toast,
  });
  const getKey = (pageIndex: number, previousPageData: { data: ActivityLogWithRelations[], nextCursor?: string } | null) => {
    return activityFeedKey(deal.id, activeTab, isOpen, previousPageData);
  };

  // Optimistic initial fallback from card's latest activity logs so the tab renders in 0ms without skeleton delay
  const initialActivityFallback = useMemo(
    () => buildInitialActivityFallback(deal.id, deal.activityLogs),
    [deal.id, deal.activityLogs]
  );

  const {
    data: rawLocalActivityPages,
    mutate: loadActivityLogs,
    size,
    setSize,
    isValidating: isLoadingLogs
  } = useSWRInfinite<{ data: ActivityLogWithRelations[], nextCursor?: string }>(
    getKey,
    async ([, id, typeFilter, cursor]: [string, string, string, string]) => {
      try {
        return await fetchDealActivityLogs(
          id,
          10,
          cursor || undefined,
          typeFilter as 'COMMENT' | 'SYSTEM_UPDATE',
        );
      } catch (err) {
        if (err instanceof Error && err.message === 'Forbidden') {
          return { data: [], nextCursor: undefined };
        }
        throw err;
      }
    },
    {
      fallbackData: initialActivityFallback,
      revalidateOnFocus: false,
      dedupingInterval: 5000,
    }
  );

  const allLogs = rawLocalActivityPages ? rawLocalActivityPages.flatMap(page => page.data) : [];

  // Google-Style AI Overview State (on-demand ONLY when Activity tab is active AND AI is enabled/pending)
  const [forceShowOverviewDealId, setForceShowOverviewDealId] = useState<string | null>(null);
  const [localAiEnabled, setLocalAiEnabled] = useState<boolean>(Boolean(deal.aiEnabled));
  const [isTogglingAi, setIsTogglingAi] = useState(false);

  const [prevAiKey, setPrevAiKey] = useState(`${deal.id}:${Boolean(deal.aiEnabled)}`);
  const nextAiKey = `${deal.id}:${Boolean(deal.aiEnabled)}`;
  if (nextAiKey !== prevAiKey) {
    setPrevAiKey(nextAiKey);
    setLocalAiEnabled(Boolean(deal.aiEnabled));
  }

  const handleToggleAiEnabled = async () => {
    if (isTogglingAi || !canManageChannels) return;
    const nextEnabled = !localAiEnabled;
    const prevEnabled = localAiEnabled;
    setIsTogglingAi(true);
    setLocalAiEnabled(nextEnabled);
    if (!nextEnabled && forceShowOverviewDealId === deal.id) {
      setForceShowOverviewDealId(null);
    }

    void mutate(
      (key) => Array.isArray(key) && key[0] === "pipeline-deals",
      (currentDeals: OpportunityWithRelations[] | undefined) =>
        currentDeals?.map((d) => (d.id === deal.id ? { ...d, aiEnabled: nextEnabled } : d)),
      { revalidate: false }
    );

    try {
      await toggleOpportunityAiEnabled(deal.id, nextEnabled);
      toast({
        title: nextEnabled ? "AI Overview enabled" : "AI Overview paused",
        description: nextEnabled
          ? "AI Overview will assist on this deal card."
          : "AI Overview is paused for this deal card.",
        type: "success",
      });
    } catch (e) {
      setLocalAiEnabled(prevEnabled);
      void mutate(
        (key) => Array.isArray(key) && key[0] === "pipeline-deals",
        (currentDeals: OpportunityWithRelations[] | undefined) =>
          currentDeals?.map((d) => (d.id === deal.id ? { ...d, aiEnabled: prevEnabled } : d)),
        { revalidate: false }
      );
      const msg = e instanceof Error ? e.message : "Failed to update AI setting";
      toast({ title: "Error", description: msg, type: "error" });
    } finally {
      setIsTogglingAi(false);
    }
  };

  const activeOverviewScope: AiOverviewScope =
    activeTab === 'gmail' || activeTab === 'whatsapp' || activeTab === 'line' ? activeTab : 'activity';
  const shouldLoadAiOverview = Boolean(
    localAiEnabled || deal.hasPendingAiPlan || forceShowOverviewDealId === deal.id
  );
  const { data: channelSummary } = useSWR(
    dealChannelSummaryKey(deal.id, deal.company?.id ?? null, isOpen && canShowInboxSubTabs),
    ([, id, cid]) => fetchDealChannelSummaryGet({ dealId: id, companyId: cid || null }),
    { revalidateOnFocus: false, dedupingInterval: 15_000 }
  );
  const isActiveChannelReadyForAi =
    activeTab === 'gmail'
      ? Boolean(channelSummary?.gmail.connected && channelSummary?.gmail.hasMessages)
      : activeTab === 'whatsapp'
      ? Boolean(channelSummary?.whatsapp.connected && channelSummary?.whatsapp.hasMessages)
      : activeTab === 'line'
      ? Boolean(channelSummary?.line.connected && channelSummary?.line.hasMessages)
      : true;
  const cachedLocalOverview =
    isOpen && shouldLoadAiOverview && isActiveChannelReadyForAi
      ? readCachedDealOverview(deal.id, activeOverviewScope)
      : null;
  const { data: aiOverviewResponse, isLoading: isLoadingAiOverview, mutate: mutateAiOverview } = useSWR(
    dealScopedAiOverviewKey(deal.id, activeTab, isOpen, shouldLoadAiOverview && isActiveChannelReadyForAi),
    async ([, id, scope]) => {
      const res = await fetchDealAiOverview(id, { scope });
      if (res.success && res.data) writeCachedDealOverview(id, scope, res.data);
      return res;
    },
    {
      fallbackData: cachedLocalOverview ? { success: true, data: cachedLocalOverview } : undefined,
      revalidateOnFocus: false,
      revalidateOnReconnect: false,
      dedupingInterval: 120_000,
    }
  );
  const aiOverview: DealAiOverviewDTO | null = aiOverviewResponse?.data ?? null;
  const [isGeneratingAiPlan, setIsGeneratingAiPlan] = useState(false);

  const handleRefreshAiOverview = async () => {
    setForceShowOverviewDealId(deal.id);
    const res = await fetchDealAiOverview(deal.id, { forceRefresh: true, scope: activeOverviewScope });
    if (res.success && res.data) {
      writeCachedDealOverview(deal.id, activeOverviewScope, res.data);
      void mutate(['deal-ai-overview', deal.id, activeOverviewScope], res, false);
      void mutateAiOverview(res, false);
      const nextRisk = res.data.riskLevel === 'NONE' ? null : res.data.riskLevel ?? null;
      if (nextRisk && activeOverviewScope === 'activity') {
        void mutate(
          (key) => Array.isArray(key) && key[0] === 'pipeline-deals',
          (current: OpportunityWithRelations[] | undefined) =>
            current?.map((d) => (d.id === deal.id ? { ...d, aiRiskLevel: nextRisk } : d)),
          { revalidate: false }
        );
      }
    } else if (res.error) {
      toast({ title: 'AI Overview error', description: res.error, type: 'error' });
    }
  };

  const handleMarkAiHandled = async () => {
    const prevPending = Boolean(deal.hasPendingAiPlan);
    void mutate(
      (key) => Array.isArray(key) && key[0] === 'pipeline-deals',
      (current: OpportunityWithRelations[] | undefined) =>
        current?.map((d) => (d.id === deal.id ? { ...d, hasPendingAiPlan: false } : d)),
      { revalidate: false }
    );
    const res = await markDealAiHandled(deal.id);
    if (!res.success) {
      void mutate(
        (key) => Array.isArray(key) && key[0] === 'pipeline-deals',
        (current: OpportunityWithRelations[] | undefined) =>
          current?.map((d) => (d.id === deal.id ? { ...d, hasPendingAiPlan: prevPending } : d)),
        { revalidate: false }
      );
      toast({
        title: 'Could not mark handled',
        description: res.error || 'Please try again.',
        type: 'error',
      });
      return;
    }
    toast({
      title: 'Marked as handled',
      description: 'Red alert indicator cleared for this card.',
      type: 'success',
    });
  };

  const handlePrepareAiPlanFromContext = async () => {
    if (isGeneratingAiPlan) return;
    setIsGeneratingAiPlan(true);
    try {
      setForceShowOverviewDealId(deal.id);
      setActiveTab('activity');
      await handleRefreshAiOverview();
    } finally {
      setIsGeneratingAiPlan(false);
    }
  };

  const [hasOpenedAdvisor, setHasOpenedAdvisor] = useState(false);
  const [isAdvisorOpen, setIsAdvisorOpen] = useState(false);
  const [advisorTurns, setAdvisorTurns] = useState<AiAdvisorTurn[]>([]);
  const [advisorLaunch, setAdvisorLaunch] = useState<AiAdvisorLaunchRequest | null>(null);
  const advisorLaunchSeqRef = useRef(0);
  const [prevAdvisorDealId, setPrevAdvisorDealId] = useState(deal.id);
  if (deal.id !== prevAdvisorDealId) {
    setPrevAdvisorDealId(deal.id);
    setHasOpenedAdvisor(false);
    setIsAdvisorOpen(false);
    setAdvisorTurns([]);
    setAdvisorLaunch(null);
  }
  const openAiAdvisor = (req: Omit<AiAdvisorLaunchRequest, 'id'>) => {
    advisorLaunchSeqRef.current += 1;
    setHasOpenedAdvisor(true);
    setAdvisorLaunch({ ...req, id: advisorLaunchSeqRef.current });
    setIsAdvisorOpen(true);
  };

  const handleAdvisorActionExecuted = (result: {
    actionType: AiAdvisorActionType;
    channel?: 'LINE_GROUP' | 'WHATSAPP_COEX' | 'EMAIL' | null;
    createdActivityLog?: unknown;
    createdNote?: unknown;
    updatedDeal?: unknown;
  }) => {
    if (result.createdActivityLog && loadActivityLogs) {
      const newLogItem = result.createdActivityLog as ActivityLogWithRelations;
      void loadActivityLogs(
        (pages) => {
          if (!pages || pages.length === 0) return [{ data: [newLogItem] }];
          return [{ ...pages[0], data: [newLogItem, ...pages[0].data] }, ...pages.slice(1)];
        },
        { revalidate: false }
      );
    }
    // Approving ANY Advisor action (reply, activity, due) clears the unread red border immediately
    const updated = result.updatedDeal as OpportunityWithRelations | undefined;
    const postedLog = result.createdActivityLog as ActivityLogWithRelations | undefined;
    void mutate(
      (key) => Array.isArray(key) && key[0] === 'pipeline-deals',
      (current: OpportunityWithRelations[] | undefined) =>
        current?.map((d) => {
          if (d.id !== deal.id) return d;
          const nextDueDate =
            postedLog && d.dueDate && isDueDateFulfilled(d.dueDate, postedLog.createdAt)
              ? null
              : (updated?.dueDate ?? d.dueDate);
          return {
            ...d,
            ...(updated ?? {}),
            dueDate: nextDueDate,
            ...(postedLog ? { activityLogs: [postedLog, ...(d.activityLogs || [])] } : {}),
            hasPendingAiPlan: false,
          };
        }),
      { revalidate: false }
    );
    if (result.actionType === 'LOG_ACTIVITY') {
      void mutate((key) => Array.isArray(key) && key[0] === 'dashboard:leaderboard');
    }
    if (result.actionType === 'SEND_EXTERNAL_REPLY' && deal.company?.id) {
      const cid = deal.company.id;
      void mutate(dealChannelSummaryKey(deal.id, cid, true));
      if (result.channel === 'EMAIL') {
        void mutate((key) => Array.isArray(key) && key[0] === 'account-gmail-inbox' && key[1] === cid);
      } else if (result.channel === 'WHATSAPP_COEX') {
        void mutate((key) => Array.isArray(key) && key[0] === 'account-chat-inbox' && key[1] === cid);
      }
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    if (!session?.user?.id) return;
    const channelName = `private-pipeline-${session.user.id}`;
    return acquireChannelWhenConnected(channelName, (channel) => {

    const onSubError = (status: unknown) => {
      console.warn(`[PANEL-PUSHER] Subscription issue for channel "${channelName}":`, status);
    };
    channel.bind('pusher:subscription_error', onSubError);

    const handleUpdate = (data?: ActivityUpdateEvent & {
      dealId?: string;
      action?: string;
      hasPendingAiPlan?: boolean;
      summary?: {
        progressBoardBucket?: string;
        progressCurrentStepTitle?: string | null;
        progressCompletedSteps?: number;
        progressTotalSteps?: number;
        progressSlaDueAt?: string | null;
      };
      progressFlow?: {
        id: string;
        status?: string;
        steps: Array<{
          order: number;
          code: string;
          title: string;
          status: string;
          isOptional: boolean;
          slaDueAt: string | null;
          completedAt: string | null;
          dataJson?: unknown;
          ownerDepartment: { id: string; name: string } | null;
        }>;
      };
      addedMembers?: Array<{
        id: string;
        name: string | null;
        email: string | null;
        image: string | null;
      }>;
      reserveId?: string | null;
      invoiceId?: string | null;
      goodsLoadingDate?: string | null;
      factoryConfirmedReadyDate?: string | null;
      factoryReadyDateAcknowledgedAt?: string | null;
      deal?: Partial<OpportunityWithRelations>;
    }) => {
      if (data?.dealId === deal.id) {
        if (data?.action?.startsWith('ACTIVITY_')) {
          loadActivityLogs(pages => applyActivityEvent(pages, data as ActivityUpdateEvent), { revalidate: false });
          void mutate(['opportunity-shared-media', deal.id]);
        } else if (data?.action === 'PROGRESS_UPDATED') {
          if (data.progressFlow?.status) {
            setLocalFlowStatus(data.progressFlow.status);
          }
          if (Array.isArray(data.addedMembers) && data.addedMembers.length > 0) {
            applyPusherMemberEvent({
              action: 'MEMBERS_ADDED',
              dealId: deal.id,
              users: data.addedMembers.map((m) => ({
                id: m.id,
                name: m.name,
                email: m.email,
                image: m.image,
                role: 'GENERAL',
              })),
            });
          }
          void mutate(['deal-progress-flow', deal.id]);
          void mutate(['deal-progress-flow-logs', deal.id]);
          if (data.summary) {
            void mutate(
              (key) => Array.isArray(key) && key[0] === 'pipeline-deals',
              (deals: OpportunityWithRelations[] | undefined) =>
                deals?.map((d) => (d.id === deal.id ? patchDealFromProgressUpdateEvent(d, data) : d)),
              { revalidate: false }
            );
          }
        } else if (data?.action === 'AI_ACTION_PLAN_UPDATED') {
          if (data?.hasPendingAiPlan === true) {
            void mutateAiOverview();
          }
        } else if (data?.action === 'EXTERNAL_CHAT_UPDATED') {
          void mutate((key) => Array.isArray(key) && (key[0] === 'account-chat-inbox' || key[0] === 'deal-channel-summary'));
        } else if (data?.action === 'MEMBERS_ADDED' || data?.action === 'MEMBER_ADDED' || data?.action === 'MEMBER_REMOVED') {
          applyPusherMemberEvent(data);
        } else if (data?.action === 'OPPORTUNITY_UPDATED') {
          if (data.deal) {
            const incomingDeal = data.deal;
            void mutate(
              ['deal-progress-flow', deal.id],
              (current: DealProgressResponse | undefined) =>
                patchProgressFlowFromOpportunityUpdate(current, incomingDeal),
              { revalidate: false }
            );
          }
        }
      }
    };

    const handleBridgeEvent = (e: Event) => {
      const detail = (e as CustomEvent<Parameters<typeof handleUpdate>[0]>).detail;
      if (detail) handleUpdate(detail);
    };

    channel.bind('pipeline-updated', handleUpdate);
    window.addEventListener(PIPELINE_REALTIME_BRIDGE_EVENT, handleBridgeEvent);

    return () => {
      channel.unbind('pusher:subscription_error', onSubError);
      channel.unbind('pipeline-updated', handleUpdate);
      window.removeEventListener(PIPELINE_REALTIME_BRIDGE_EVENT, handleBridgeEvent);
    };
    });
  }, [deal.id, isOpen, loadActivityLogs, mutate, mutateAiOverview, session?.user?.id, applyPusherMemberEvent]);
  const uniqueLogsMap = new Map();
  allLogs.forEach(log => {
    if (!uniqueLogsMap.has(log.id)) {
      uniqueLogsMap.set(log.id, log);
    }
  });
  const localActivityLogs = Array.from(uniqueLogsMap.values()) as ActivityLogWithRelations[];

  const hasMoreLogs = rawLocalActivityPages ? !!rawLocalActivityPages[rawLocalActivityPages.length - 1]?.nextCursor : false;
  const isLoadingMore = isLoadingLogs && size > 0 && rawLocalActivityPages && typeof rawLocalActivityPages[size - 1] === "undefined";

  const observerRef = useRef<IntersectionObserver | null>(null);
  const lastLogElementRef = useCallback((node: HTMLDivElement | null) => {
    if (observerRef.current) observerRef.current.disconnect();
    if (isLoadingMore) return; // Disconnect before returning early

    if (node) {
      observerRef.current = new IntersectionObserver(entries => {
        if (entries[0].isIntersecting && hasMoreLogs) {
          setSize(prev => prev + 1);
        }
      });
      observerRef.current.observe(node);
    }
  }, [isLoadingMore, hasMoreLogs, setSize]);

  const handleDeleteSystemLog = async (logId: string) => {
    if (!session?.user?.id) return;
    const targetLog = rawLocalActivityPages?.flatMap((p) => p.data).find((l) => l.id === logId);

    // 1. Optimistically remove from local activity logs (<10ms)
    if (loadActivityLogs) {
      void loadActivityLogs(
        (currentPages) =>
          currentPages
            ? currentPages.map((page) => ({
                ...page,
                data: page.data.filter((l) => l.id !== logId),
              }))
            : currentPages,
        { revalidate: false }
      );
    }

    // 2. Fire server action
    try {
      await deleteActivityLog(logId);
    } catch (e) {
      if (targetLog && loadActivityLogs) {
        void loadActivityLogs(
          (currentPages) => rollbackDeletedPageItem(currentPages, targetLog),
          { revalidate: false }
        );
      }
      if (e instanceof Error) toast({ title: "Error", description: "Failed to delete log: " + e.message, type: "error" });
    }
  };

  const handleTransfer = async (newOwnerId: string) => {
    if (deal.ownerId === newOwnerId || (!isOwner && !isAdmin)) return;
    // 0ms Optimistic UI: close drawer and show immediate confirmation
    setShowTransferDrawer(false);
    setIsTransferring(true);
    toast({ title: "Success", description: "Transfer request sent successfully", type: "success" });
    try {
      await requestDealTransfer(deal.id, newOwnerId);
    } catch (e) {
      console.error(e);
      setShowTransferDrawer(true);
      toast({ title: "Error", description: "Failed to transfer ownership", type: "error" });
    } finally {
      setIsTransferring(false);
    }
  };



  const [mounted, setMounted] = useState(false);

  const [showTransferDrawer, setShowTransferDrawer] = useState(false);
  const [showMembersDrawer, setShowMembersDrawer] = useState(false);
  const [openedSubDrawers, setOpenedSubDrawers] = useState<{
    actions?: boolean;
    startFlow?: boolean;
    members?: boolean;
    transfer?: boolean;
  }>({});
  const markSubDrawerOpened = useCallback((key: 'actions' | 'startFlow' | 'members' | 'transfer') => {
    setOpenedSubDrawers((prev) => (prev[key] ? prev : { ...prev, [key]: true }));
  }, []);
  const totalMemberCount = useMemo(() => {
    const ids = new Set<string>();
    if (deal.ownerId) ids.add(deal.ownerId);
    for (const tm of localTeamMembers || []) {
      if (tm?.id) ids.add(tm.id);
    }
    return ids.size;
  }, [deal.ownerId, localTeamMembers]);

  useEffect(() => {
    const timeout = setTimeout(() => setMounted(true), 0);
    return () => clearTimeout(timeout);
  }, []);

  const [internalIsOpen, setInternalIsOpen] = useState(false);

  useEffect(() => {
    if (isOpen) {
      const t = requestAnimationFrame(() => {
        requestAnimationFrame(() => setInternalIsOpen(true));
      });
      return () => cancelAnimationFrame(t);
    } else {
      const t = setTimeout(() => setInternalIsOpen(false), 0);
      return () => clearTimeout(t);
    }
  }, [isOpen]);

  // Set body dataset attribute for global query/check
  useEffect(() => {
    if (isOpen) {
      document.body.dataset.dealPanelOpen = "true";
      return () => {
        delete document.body.dataset.dealPanelOpen;
      };
    }
  }, [isOpen]);

  // Desktop Keyboard Shortcuts inside EditDealPanel
  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      // 1. ESCAPE key: close panel or sub-modals
      if (e.key === 'Escape') {
        if (document.querySelector('[data-deal-slide-open="true"]')) return;
        e.preventDefault();
        if (previewLightbox) {
          setPreviewLightbox(null);
          return;
        }
        if (isActionsDrawerOpen) {
          setIsActionsDrawerOpen(false);
          return;
        }
        if (showMembersDrawer) {
          setShowMembersDrawer(false);
          return;
        }
        if (showTransferDrawer) {
          setShowTransferDrawer(false);
          return;
        }
        if (document.activeElement && ['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) {
          (document.activeElement as HTMLElement).blur();
        }
        onClose();
        return;
      }

      // Check if user is currently typing in an input/textarea
      const target = e.target as HTMLElement | null;
      const isInputFocused = Boolean(
        target?.isContentEditable ||
        ["INPUT", "TEXTAREA", "SELECT"].includes(target?.tagName || "")
      );

      // 2. "T" or "ะ" key: Focus textarea to type (Activity or Note or whatever tab is active)
      const isTKey = e.key === 't' || e.key === 'T' || e.key === 'ะ' || e.code === 'KeyT';
      if (!isInputFocused && isTKey && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        const panelEl = document.querySelector('[data-deal-panel-open="true"]');
        const ta = panelEl?.querySelector('textarea:not([disabled])') as HTMLTextAreaElement | null;
        if (ta) {
          ta.focus();
        } else {
          const firstInput = panelEl?.querySelector('input:not([disabled]):not([type="hidden"])') as HTMLInputElement | null;
          firstInput?.focus();
        }
        return;
      }

      // 3. TAB key: Switch sub-tabs in EditDealSubBar
      if (e.key === 'Tab') {
        // Do not intercept if user is in a form input (e.g. Customer info inputs)
        if (target?.tagName === 'INPUT') {
          return;
        }

        // Sub-tabs for Activity workspace (only connected channels + Activity & System)
        const activitySubTabs = buildActivityWorkspaceSubTabs({
          canShowInboxSubTabs,
          hasPendingAiPlan: Boolean(deal.hasPendingAiPlan),
          channelSummary,
          activeTab,
        }).map((t) => t.id as TabType);
        if (activitySubTabs.includes(activeTab)) {
          e.preventDefault();
          if (isInputFocused) target?.blur();
          const currentIdx = activitySubTabs.indexOf(activeTab);
          const nextIdx = e.shiftKey
            ? (currentIdx - 1 + activitySubTabs.length) % activitySubTabs.length
            : (currentIdx + 1) % activitySubTabs.length;
          setActiveTab(activitySubTabs[nextIdx]);
          return;
        }

        // Sub-tabs for SharedMedia
        if (activeTab === 'sharedMedia') {
          e.preventDefault();
          if (isInputFocused) target?.blur();
          const mediaTabs: ("images" | "links" | "files")[] = ['images', 'links', 'files'];
          const currentIdx = mediaTabs.indexOf(sharedMediaSubTab);
          const nextIdx = e.shiftKey
            ? (currentIdx - 1 + mediaTabs.length) % mediaTabs.length
            : (currentIdx + 1) % mediaTabs.length;
          setSharedMediaSubTab(mediaTabs[nextIdx]);
          return;
        }
      }

      // 4. ARROW UP / ARROW DOWN: Switch Tab Sidebar menu
      // MUST NOT INTERCEPT if user is currently typing in an input/textarea!
      if (!isInputFocused && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
        if (e.metaKey || e.ctrlKey || e.altKey) return;
        e.preventDefault();

        // Extract available tab IDs from rightMenus
        const sidebarTabs: TabType[] = rightMenus.map(m => m.key.split('.').pop() as TabType);
        if (sidebarTabs.length === 0) return;

        // Current tab in sidebar (gmail/whatsapp/line/system all belong to the Activity workspace)
        const currentSidebarTab =
          activeTab === 'system' || activeTab === 'gmail' || activeTab === 'whatsapp' || activeTab === 'line'
            ? 'activity'
            : activeTab;
        const currentIdx = sidebarTabs.indexOf(currentSidebarTab);

        const nextIdx = e.key === 'ArrowDown'
          ? (currentIdx + 1) % sidebarTabs.length
          : (currentIdx - 1 + sidebarTabs.length) % sidebarTabs.length;

        const targetTab = sidebarTabs[nextIdx];
        preloadDealTab(targetTab);
        setActiveTab(targetTab);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    isOpen,
    activeTab,
    rightMenus,
    sharedMediaSubTab,
    previewLightbox,
    isActionsDrawerOpen,
    showMembersDrawer,
    showTransferDrawer,
    onClose,
    preloadDealTab,
    canShowInboxSubTabs,
    channelSummary,
    deal.hasPendingAiPlan,
  ]);

  if (!isOpen && !mounted) return null;

  return (
    <>
      <div
        className={`fixed inset-0 bg-black/40 backdrop-blur-sm z-[100] transition-opacity duration-300 ${internalIsOpen && !isDismissed ? "opacity-100" : "opacity-0 pointer-events-none"}`}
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
        data-deal-panel-open={internalIsOpen && !isDismissed ? "true" : undefined}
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
        className={`fixed inset-0 md:inset-y-4 md:right-4 md:left-auto md:mx-0 w-full md:w-[600px] md:max-w-[calc(100vw-32px)] z-[101] flex transition-all duration-300 ease-[cubic-bezier(0.23,1,0.32,1)] md:origin-right ${internalIsOpen && !isDismissed ? "opacity-100 translate-y-0 md:translate-x-0 scale-100" : "opacity-0 translate-y-4 md:translate-y-0 md:translate-x-8 scale-[0.97] pointer-events-none"}`}
      >
        <div id="deal-panel-slide-host" className="relative flex flex-col w-full h-full rounded-none md:rounded-2xl overflow-hidden border-0 md:border border-[#3A3B3C]">
          {/* Top Row: Tab Sidebar + Main Panel Content */}
          <div className="flex flex-col md:flex-row w-full flex-1 min-h-0 overflow-hidden">
            {/* Tab Sidebar (desktop only) */}
            <div className="hidden md:flex w-16 bg-[#252728] border-r border-[#1C1C1D] flex-col items-center py-3 gap-3 z-10 shrink-0 overflow-y-auto hide-scrollbar">
          {rightMenus.map(menu => {
            const tabId = menu.key.split('.').pop() as TabType;
            const iconName = tabId === 'progress' ? 'GitBranch' : menu.iconName;
            const Icon = iconName ? IconMap[iconName] || MessageSquare : MessageSquare;
            const isActivityRailActive =
              tabId === 'activity' &&
              (activeTab === 'activity' || activeTab === 'gmail' || activeTab === 'whatsapp' || activeTab === 'line' || activeTab === 'system');
            const isRailActive = activeTab === tabId || isActivityRailActive;
            return (
              <button
                key={menu.key}
                onMouseEnter={() => schedulePreloadDealTab(tabId)}
                onMouseLeave={cancelPreloadDealTab}
                onFocus={() => preloadDealTab(tabId)}
                onClick={() => setActiveTab(tabId)}
                title={menu.label}
                className={`
                  flex h-10 w-10 items-center justify-center rounded-full transition-all duration-200
                  ${isRailActive
                    ? "bg-[#C7F33C] text-black "
                    : "text-slate-400 hover:bg-[#C7F33C] hover:text-[#111111]"}
                `}
              >
                <Icon className="h-5 w-5" strokeWidth={isRailActive ? 2.5 : 2} />
              </button>
            )
          })}
        </div>

        {/* Main Panel Content */}
        <div className="w-full flex-1 bg-[#252728] flex flex-col min-w-0 h-full">
          {/* Main Bar (Card-level controls & actions) */}
          <EditDealMainBar
            dealType={dealType}
            topic={topic}
            onTopicSave={handleTopicSave}
            canEditTopic={canEditTopic}
            companyName={deal.company?.name}
            companyDisplayName={deal.company?.displayName}
            hasActions={hasCardActions}
            canToggleAi={canManageChannels}
            aiEnabled={localAiEnabled}
            isTogglingAi={isTogglingAi}
            onToggleAi={() => void handleToggleAiEnabled()}
            showProductionFlowButton={canManageProductionFlow || (dealType === 'SALES_DEAL' && isProductionFlowActive)}
            isProductionFlowActive={isProductionFlowActive}
            onProductionFlowClick={() => {
              if (isProductionFlowActive) {
                setProgressSubTab('progress');
                setActiveTab('progress');
              } else {
                void preload('all-users', fetchCrmUsersDirectory);
                markSubDrawerOpened('startFlow');
                setIsStartFlowDrawerOpen(true);
              }
            }}
            memberCount={totalMemberCount}
            onPreloadMembers={() => {
              void loadDealMembersDrawer();
              void preload('all-users', fetchCrmUsersDirectory).catch(() => {});
            }}
            onOpenMembers={() => {
              void preload('all-users', fetchCrmUsersDirectory).catch(() => {});
              markSubDrawerOpened('members');
              setShowMembersDrawer(true);
            }}
            onOpenActions={() => {
              setActionsDrawerInitialTab('deal');
              markSubDrawerOpened('actions');
              setIsActionsDrawerOpen(true);
            }}
            onClose={onClose}
          />

          {/* Sub Bar (Tab-specific navigation & actions) */}
          {(() => {
            if (activeTab === 'activity' || activeTab === 'system') {
              const activityWorkspaceSubTabs = buildActivityWorkspaceSubTabs({
                canShowInboxSubTabs,
                hasPendingAiPlan: Boolean(deal.hasPendingAiPlan),
                channelSummary,
                activeTab,
              });
              const actions: SubBarActionItem[] = [];
              if (canDecideAiPlan) {
                actions.push({
                  id: 'ai-agent-plan',
                  label: isGeneratingAiPlan ? 'Updating AI Overview...' : 'AI Overview',
                  icon: GeminiIcon,
                  loading: isGeneratingAiPlan,
                  disabled: isGeneratingAiPlan,
                  onClick: () => void handlePrepareAiPlanFromContext(),
                });
              }
              if (canManageAiMemory || canManageChannels) {
                actions.push({
                  id: 'ai-agent-memory',
                  label: 'AI & Channels',
                  icon: GeminiIcon,
                  onClick: () => {
                    setActionsDrawerInitialTab('ai');
                    markSubDrawerOpened('actions');
                    setIsActionsDrawerOpen(true);
                  },
                });
              }

              return (
                <EditDealSubBar
                  tabs={activityWorkspaceSubTabs}
                  activeTab={activeTab}
                  onTabChange={(tabId) => setActiveTab(tabId as TabType)}
                  actions={actions.length > 0 ? actions : undefined}
                  search={{
                    isActive: isSearching,
                    query: activitySearchQuery,
                    placeholder: 'Search updates...',
                    onToggle: () => setIsSearching(prev => !prev),
                    onChange: setActivitySearchQuery,
                    onClear: () => setActivitySearchQuery(''),
                  }}
                />
              );
            }

            if (activeTab === 'information') {
              return (
                <EditDealSubBar
                  leftContent={<div />}
                  actions={[
                    {
                      id: 'save',
                      label: isSavingCustomerTab ? 'Saving...' : 'Save',
                      icon: Save,
                      loading: isSavingCustomerTab,
                      onClick: async () => {
                        setIsSavingCustomerTab(true);
                        try {
                          await customerTabRef.current?.save();
                        } finally {
                          setIsSavingCustomerTab(false);
                        }
                      },
                    }
                  ]}
                />
              );
            }

            if (activeTab === 'progress') {
              return (
                <EditDealSubBar
                  tabs={[
                    { id: 'progress', label: 'Progress' },
                    { id: 'system', label: 'System' },
                  ]}
                  activeTab={progressSubTab}
                  onTabChange={(tabId) => {
                    const next = tabId as 'progress' | 'system';
                    setProgressSubTab(next);
                    if (next !== 'system') {
                      setIsSearchingProgressSystem(false);
                    }
                  }}
                  search={
                    progressSubTab === 'system'
                      ? {
                          isActive: isSearchingProgressSystem,
                          query: progressSystemSearchQuery,
                          placeholder: 'Search progress logs...',
                          onToggle: () => setIsSearchingProgressSystem((prev) => !prev),
                          onChange: setProgressSystemSearchQuery,
                          onClear: () => setProgressSystemSearchQuery(''),
                        }
                      : undefined
                  }
                />
              );
            }

            if (activeTab === 'sharedMedia') {
              return (
                <EditDealSubBar
                  tabs={[
                    { id: 'images', label: 'Photos' },
                    { id: 'links', label: 'Links' },
                    { id: 'files', label: 'Files' },
                  ]}
                  activeTab={sharedMediaSubTab}
                  onTabChange={(tabId) => setSharedMediaSubTab(tabId as "images" | "links" | "files")}
                />
              );
            }

            return null;
          })()}

          {activeTab === 'activity' ? (
            <ActivityFeedTab
              deal={deal}
              localActivityLogs={localActivityLogs}
              loadActivityLogs={loadActivityLogs}
              isLoadingLogs={isLoadingLogs}
              hasMoreLogs={hasMoreLogs}
              isLoadingMore={isLoadingMore}
              lastLogElementRef={lastLogElementRef}
              rawLocalActivityPages={rawLocalActivityPages}
              aiOverview={aiOverview}
              isLoadingAiOverview={shouldLoadAiOverview && isLoadingAiOverview}
              canDecideAiPlan={canDecideAiPlan}
              onRefreshAiOverview={handleRefreshAiOverview}
              onMarkAiHandled={handleMarkAiHandled}
              onOverviewUpdated={(next) => {
                void mutateAiOverview({ success: true, data: next }, false);
              }}
              onOpenAdvisor={openAiAdvisor}
              advisorTurnCount={advisorTurns.length}
              onSelectSource={(src) => {
                if (!canShowInboxSubTabs) return;
                if (src === 'EMAIL') setActiveTab('gmail');
                else if (src === 'WHATSAPP') setActiveTab('whatsapp');
                else if (src === 'LINE') setActiveTab('line');
              }}
              onAdvisorActionExecuted={handleAdvisorActionExecuted}
              session={session}
              activitySearchQuery={activitySearchQuery}
              canEditDueDate={canEditDueDate}
              onOpenPreview={handleOpenPreview}
              toast={toast}
            />
          ) : activeTab === 'gmail' || activeTab === 'whatsapp' || activeTab === 'line' ? (
            <DealInboxTab
              deal={deal}
              channel={activeTab}
              isOpen={isOpen}
              canManageMailboxes={isAdmin || userRole === "MANAGEMENT"}
              subBarTabs={buildActivityWorkspaceSubTabs({ canShowInboxSubTabs, hasPendingAiPlan: Boolean(deal.hasPendingAiPlan), channelSummary, activeTab })}
              activeSubBarTab={activeTab}
              onSubBarTabChange={(tabId) => setActiveTab(tabId as TabType)}
              aiOverview={isActiveChannelReadyForAi ? aiOverview : null}
              isLoadingAiOverview={shouldLoadAiOverview && isActiveChannelReadyForAi && isLoadingAiOverview}
              channelSummary={channelSummary}
              onOpenChannelSettings={
                canManageChannels || canManageAiMemory
                  ? () => {
                      setActionsDrawerInitialTab('ai');
                      markSubDrawerOpened('actions');
                      setIsActionsDrawerOpen(true);
                    }
                  : undefined
              }
              canDecideAiPlan={canDecideAiPlan}
              advisorTurnCount={advisorTurns.length}
              onOpenAdvisor={openAiAdvisor}
              onRefreshAiOverview={handleRefreshAiOverview}
              onMarkAiHandled={handleMarkAiHandled}
              onOverviewUpdated={(next) => void mutateAiOverview({ success: true, data: next }, false)}
              onSelectSource={(src) => {
                if (src === 'EMAIL') setActiveTab('gmail');
                else if (src === 'WHATSAPP') setActiveTab('whatsapp');
                else if (src === 'LINE') setActiveTab('line');
              }}
              onHelpMeReplyGmail={canDecideAiPlan ? (ctx) => openAiAdvisor(buildGmailHelpMeReplyLaunch(ctx, topic)) : undefined}
              onHelpMeReplyChat={canDecideAiPlan ? (ctx) => openAiAdvisor(buildChatHelpMeReplyLaunch(ctx, topic)) : undefined}
              toast={toast}
            />
          ) : activeTab === 'cardInfo' && canUseAccountTab ? (
            <AccountUnifiedTab
              companyId={deal.company?.id ?? null}
              currentDealId={deal.id}
            />
          ) : activeTab === 'progress' && progressSubTab === 'progress' ? (
            <DealProgressTab
              deal={deal}
              onNavigateToSaleDeal={
                canUseSalesDeal || isAdmin ? () => setActiveTab('information') : undefined
              }
              onOpenStartFlowDrawer={() => {
                void preload('all-users', fetchCrmUsersDirectory);
                markSubDrawerOpened('startFlow');
                setIsStartFlowDrawerOpen(true);
              }}
              onFlowStatusChange={(status) => setLocalFlowStatus(status)}
              toast={toast}
            />
          ) : (
            <div className="flex-1 overflow-y-auto overflow-x-hidden p-2 flex flex-col gap-8 custom-scrollbar">

              {activeTab === 'progress' && progressSubTab === 'system' && (
                <DealProgressSystemTab
                  dealId={deal.id}
                  searchQuery={progressSystemSearchQuery}
                  isAdmin={isAdmin}
                  toast={toast}
                />
              )}

              {activeTab === 'system' && (
                <DealSystemLogsTab
                  localActivityLogs={localActivityLogs}
                  isLoadingLogs={isLoadingLogs}
                  rawLocalActivityPages={rawLocalActivityPages}
                  activitySearchQuery={activitySearchQuery}
                  session={session}
                  onDeleteSystemLog={handleDeleteSystemLog}
                />
              )}

            {activeTab === 'information' && (
              <CustomerTab
                saveHandleRef={customerTabRef}
                deal={deal}
                onClose={onClose}
                canEditDealDates={isOwner || isAdmin || userRole === "MANAGEMENT"}
              />
            )}

            {['sharedMedia'].includes(activeTab) && (
              <SharedMediaTab
                deal={deal}
                activityLogs={localActivityLogs}
                onImageClick={handleOpenPreview}
                activeSubTab={sharedMediaSubTab}
                onSubTabChange={setSharedMediaSubTab}
                hideHeader={true}
              />
            )}
          </div>
          )}
        </div>
      </div>

          {/* Activity Tab Bottom Dock (Full width across bottom of panel) */}
          <div id="deal-panel-activity-dock" className="w-full shrink-0 z-10 empty:hidden" />

          {/* Mobile Bottom Tab Bar (Icons only - no text) */}
          {rightMenus.length > 0 && (
            <div className="flex md:hidden w-full h-12 border-t border-[#1C1C1D] bg-[#252728] items-center justify-around p-3 shrink-0 z-10">
              {rightMenus.map(menu => {
                const tabId = menu.key.split('.').pop() as TabType;
                const iconName = tabId === 'progress' ? 'GitBranch' : menu.iconName;
                const Icon = iconName ? IconMap[iconName] || MessageSquare : MessageSquare;
                const isActive =
                  activeTab === tabId ||
                  (tabId === 'activity' &&
                    (activeTab === 'system' || activeTab === 'gmail' || activeTab === 'whatsapp' || activeTab === 'line'));
                return (
                  <button
                    key={menu.key}
                    type="button"
                    onTouchStart={() => preloadDealTab(tabId)}
                    onMouseEnter={() => preloadDealTab(tabId)}
                    onClick={() => {
                      setActiveTab(tabId);
                    }}
                    title={menu.label}
                    className={`flex items-center justify-center h-9 w-9 rounded-full transition-all duration-200 cursor-pointer ${
                      isActive
                        ? "bg-[#C7F33C] text-black"
                        : "text-slate-400 hover:bg-[#3A3B3C]/50 hover:text-slate-200"
                    }`}
                  >
                    <Icon className="h-5 w-5" strokeWidth={isActive ? 2.5 : 2} />
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>



      {/* Slide-in Omnichannel AI Advisor (shared across Activity / Gmail / WhatsApp / LINE) */}
      {hasOpenedAdvisor && (
        <DealAiAdvisorDrawer
          isOpen={isAdvisorOpen}
          onClose={() => setIsAdvisorOpen(false)}
          dealId={deal.id}
          dealTopic={topic}
          companyId={deal.company?.id ?? null}
          companyName={deal.company?.displayName || deal.company?.name || null}
          overview={aiOverview}
          canDecide={canDecideAiPlan}
          hasPendingAiPlan={Boolean(deal.hasPendingAiPlan)}
          isEmptyNewCard={localActivityLogs.length === 0 && (aiOverview?.sourcePreviews.length ?? 0) === 0 && !deal.hasPendingAiPlan}
          turns={advisorTurns}
          setTurns={setAdvisorTurns}
          launchRequest={advisorLaunch}
          onLaunchHandled={() => setAdvisorLaunch(null)}
          onRefreshOverview={handleRefreshAiOverview}
          onOverviewUpdated={(next) => void mutateAiOverview({ success: true, data: next }, false)}
          onActionExecuted={handleAdvisorActionExecuted}
          toast={(opts) => toast({ title: opts.title, description: opts.description || '', type: opts.type || 'info' })}
        />
      )}

      {/* Lightbox Overlay (mounted strictly when previewing an image) */}
      {previewLightbox && (
        <DealImageLightbox
          lightbox={previewLightbox}
          onClose={() => setPreviewLightbox(null)}
          onNavigate={(idx) => setPreviewLightbox(prev => prev ? { ...prev, currentIndex: idx } : null)}
        />
      )}

      {/* Standard Deal Actions Drawer (lazily mounted on first open) */}
      {(openedSubDrawers.actions || isActionsDrawerOpen) && hasCardActions && (
        <DealActionsDrawer
          isOpen={isActionsDrawerOpen && hasCardActions}
          initialTab={actionsDrawerInitialTab}
          onClose={() => setIsActionsDrawerOpen(false)}
          deal={deal}
          isAdmin={isAdmin}
          canCloseDeal={canCloseDeal}
          canConvert={canConvert}
          canConvertToInternal={canConvertToInternal}
          canDelete={canDelete}
          canManageAiMemory={canManageAiMemory}
          canManageChannels={canManageChannels}
          canManageMailboxes={isAdmin || userRole === "MANAGEMENT"}
          onNavigateToInformation={() => setActiveTab('information')}
          onNavigateToAccount={canUseAccountTab ? () => setActiveTab('cardInfo') : undefined}
          onDealClosed={(dealId, status) => { setIsActionsDrawerOpen(false); onDealClosed?.(dealId, status); onClose(); }}
          onDealConverted={(newType) => {
            const targetType = (newType as OpportunityType) || (dealType === 'INTERNAL_TASK' ? OpportunityType.SALES_DEAL : OpportunityType.INTERNAL_TASK);
            setDealType(targetType);
            setIsActionsDrawerOpen(false);
            setActiveTab(targetType === OpportunityType.SALES_DEAL ? 'information' : 'activity');
          }}
          onDealDeleted={(dealId) => { setIsActionsDrawerOpen(false); onDealClosed?.(dealId, "LOST"); onClose(); }}
        />
      )}

      {/* Start Production Flow Drawer (lazily mounted on first open) */}
      {(openedSubDrawers.startFlow || isStartFlowDrawerOpen) && (
        <StartProductionFlowDrawer
          isOpen={isStartFlowDrawerOpen}
          onClose={() => setIsStartFlowDrawerOpen(false)}
          dealTopic={topic}
          currentOwnerId={deal.ownerId}
          existingTeamMemberIds={localTeamMembers?.map((tm) => tm.id) || []}
          isRestart={localFlowStatus === "CLOSED"}
          isSubmitting={isStartingProductionFlow}
          onConfirmStart={async (selectedNewUserIds: string[], drawerUsers: StartFlowUserItem[]) => {
            setIsStartingProductionFlow(true);
            try {
              const res = await startDealProgressFlow(deal.id, {
                memberUserIds: selectedNewUserIds,
              });
              setLocalFlowStatus("ACTIVE");
              void mutate(
                ['deal-progress-flow', deal.id],
                (prev: DealProgressResponse | undefined) =>
                  prev ? { ...prev, flow: res.flow } : prev,
                { revalidate: true }
              );
              const addedUsersList: TeamMemberItem[] = mapSelectedDrawerUsersToTeamMembers(selectedNewUserIds, drawerUsers);
              if (addedUsersList.length > 0) {
                applyPusherMemberEvent({ action: 'MEMBERS_ADDED', dealId: deal.id, users: addedUsersList });
              }
              void mutate(
                (key) => Array.isArray(key) && key[0] === 'pipeline-deals',
                (deals: OpportunityWithRelations[] | undefined) =>
                  deals?.map((d) =>
                    d.id === deal.id
                      ? ({ ...d, ...buildStartedFlowOpportunityPatch(res) } as OpportunityWithRelations)
                      : d
                  ),
                { revalidate: false }
              );
              setIsStartFlowDrawerOpen(false);
              setProgressSubTab('progress');
              setActiveTab('progress');
              toast({
                title: 'Production Flow Started',
                description: `Started "${res.flow.templateName}" and assigned team members.`,
                type: 'success',
              });
            } catch (err) {
              toast({
                title: 'Cannot start Production Flow',
                description: err instanceof Error ? err.message : 'Please try again.',
                type: 'error',
              });
            } finally {
              setIsStartingProductionFlow(false);
            }
          }}
        />
      )}

      {/* Department-grouped Team Members Drawer (lazily mounted on first open) */}
      {(openedSubDrawers.members || showMembersDrawer) && (
        <DealMembersDrawer
          isOpen={showMembersDrawer}
          onClose={() => setShowMembersDrawer(false)}
          dealTopic={topic}
          owner={deal.owner}
          ownerId={deal.ownerId}
          teamMembers={localTeamMembers}
          isOwner={isOwner}
          isAdmin={isAdmin}
          canInvite={canInvite}
          hasActiveProgressFlow={isProductionFlowActive}
          currentUserId={session?.user?.id}
          currentUserEmail={session?.user?.email}
          isAddingMembers={isAddingMembers}
          isRemovingId={isRemovingId}
          onAddMembers={async (selectedIds, drawerUsers) => {
            await handleAddMembers(selectedIds, drawerUsers);
          }}
          onRemoveMember={handleRemoveMember}
          onOpenTransfer={
            isOwner || isAdmin
              ? () => {
                  markSubDrawerOpened('transfer');
                  setShowTransferDrawer(true);
                }
              : undefined
          }
        />
      )}

      {/* Transfer Ownership Drawer (lazily mounted on first open) */}
      {(openedSubDrawers.transfer || showTransferDrawer) && (
        <MemberSelectDrawer
          isOpen={showTransferDrawer}
          onClose={() => setShowTransferDrawer(false)}
          title="Transfer Ownership"
          subtitle="Select a new deal owner. You will remain on the deal as a collaborator."
          mode="single"
          dealId={deal.id}
          currentOwnerId={deal.ownerId}
          excludeUserIds={[deal.ownerId]}
          onConfirmSingle={async (selectedId) => {
            void handleTransfer(selectedId);
          }}
          isSubmitting={isTransferring}
        />
      )}
    </>
  );
}
