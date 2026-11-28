"use client";

import { MessageSquare, RefreshCw, Copy, Check, Bot, UserPlus, Save, Image as ImageIcon, Link2, FileText, ArrowRightLeft, ListTodo, Brain } from "lucide-react";
import { OpportunityWithRelations } from "./KanbanCard";

import { deleteActivityLog, getOpportunityActivityLogs, updateOpportunity, getOpportunitySharedMedia } from "@/lib/actions/opportunity";
import { getNotes } from "@/lib/actions/notes";
import { getAccountOverview } from "@/lib/actions/contact";
import { getAccountOverviewKey } from "@/lib/contact/account-cache-keys";
import type { TeamMemberItem } from "./DealTeamMembersSection";
import { useDealMembersMutation } from "@/hooks/useDealMembersMutation";
import { getLatestDealSummary, generateDealSummary } from "@/lib/actions/deal-summary";
import {
  getDealPendingAiActionPlan,
  generateDealAiActionPlan,
  approveDealAiActionPlan,
  cancelDealAiActionPlan,
  saveAiAdviceAsTodo,
  markAiAdviceHelpful,
} from "@/lib/actions/ai-agent";
import {
  dealAiActionPlanKey,
  type AgentActionPlanDTO,
  type AgentStepDecisionInput,
  type AiCancelReasonTag,
} from "@/lib/ai-agent/types";
import dynamic from "next/dynamic";
import { requestDealTransfer } from "@/lib/actions/notification";
import { useEffect, useState, useRef, useCallback, useMemo, Fragment } from "react";
import useSWR, { useSWRConfig, preload } from "swr";
import useSWRInfinite from "swr/infinite";
import { useSession } from "next-auth/react";
import { getAllUsers } from "@/lib/actions/users";
import { OpportunityType, Role } from "@prisma/client";
import { usePermissions } from "@/providers/PermissionProvider";
import { IconMap } from "@/lib/menu-registry";
import { useDialog } from "@/providers/DialogProvider";
import type { CustomerTabRef } from "./CustomerTab";
import { EditDealMainBar } from "./EditDealMainBar";
import { EditDealSubBar, SubBarTab, SubBarActionItem } from "./EditDealSubBar";
import { ActivityFeedTab } from "./ActivityFeedTab";

import { CustomerTab } from "./CustomerTab";
import { applyTeamChatEvent } from "@/lib/deal-team-chat-sync";
import { getDealTeamChatMessages, type DealTeamChatMessageDTO } from "@/lib/actions/team-chat";
import { getDealProgressFlow, startDealProgressFlow } from "@/lib/actions/progress-flow";
import type { StartFlowUserItem } from "./StartProductionFlowDrawer";

const loadDealCardInfoTab = () => import("./DealCardInfoTab").then((m) => m.DealCardInfoTab);
const DealCardInfoTab = dynamic(loadDealCardInfoTab, { ssr: false });
const loadDealProgressTab = () => import("./DealProgressTab").then((m) => m.DealProgressTab);
const DealProgressTab = dynamic(loadDealProgressTab, { ssr: false });
const loadDealProgressSystemTab = () => import("./DealProgressSystemTab").then((m) => m.DealProgressSystemTab);
const DealProgressSystemTab = dynamic(loadDealProgressSystemTab, { ssr: false });
const loadDealTeamChatTab = () => import("./DealTeamChatTab").then((m) => m.DealTeamChatTab);
const DealTeamChatTab = dynamic(loadDealTeamChatTab, { ssr: false });
const loadNotesTab = () => import("./NotesTab").then((m) => m.NotesTab);
const NotesTab = dynamic(loadNotesTab, { ssr: false });
const loadSharedMediaTab = () => import("./SharedMediaTab").then((m) => m.SharedMediaTab);
const SharedMediaTab = dynamic(loadSharedMediaTab, { ssr: false });
const loadDealSummaryTab = () => import("./DealSummaryTab").then((m) => m.DealSummaryTab);
const DealSummaryTab = dynamic(loadDealSummaryTab, { ssr: false });
const loadDealSystemLogsTab = () => import("./DealSystemLogsTab").then((m) => m.DealSystemLogsTab);
const DealSystemLogsTab = dynamic(loadDealSystemLogsTab, { ssr: false });
const loadDealCollaborateTab = () => import("./DealCollaborateTab").then((m) => m.DealCollaborateTab);
const DealCollaborateTab = dynamic(loadDealCollaborateTab, { ssr: false });

const MemberSelectDrawer = dynamic(() => import("./MemberSelectDrawer").then((m) => m.MemberSelectDrawer), {
  ssr: false,
});
const StartProductionFlowDrawer = dynamic(() => import("./StartProductionFlowDrawer").then((m) => m.StartProductionFlowDrawer), {
  ssr: false,
});
const DealActionsDrawer = dynamic(() => import("./DealActionsDrawer").then((m) => m.DealActionsDrawer), {
  ssr: false,
});
const RewriteCommentModal = dynamic(() => import("./RewriteCommentModal").then((m) => m.RewriteCommentModal), {
  ssr: false,
});
const DealImageLightbox = dynamic(() => import("./DealImageLightbox").then((m) => m.DealImageLightbox), {
  ssr: false,
});
const loadDealQuotationTab = () => import("./DealQuotationTab").then((m) => m.DealQuotationTab);
const DealQuotationTab = dynamic(loadDealQuotationTab, {
  ssr: false,
});
import { clearAllDraftsForDeal } from "@/lib/deal-draft-store";
import { applyOptimisticTopicPatch, rollbackTopicPatch, shouldAcceptRevision, normalizeRevision } from "@/lib/deal-topic-sync";
import { rollbackDeletedPageItem } from "@/lib/pipeline-delete-rollback";
import { dealSummaryKey } from "@/lib/pipeline-activity-cache";
import { isDueDateFulfilled } from "@/lib/business-days";
import { renderCommentText } from "@/components/ui/HighlightText";
export { renderCommentText };
import { acquireChannelWhenConnected } from "@/lib/pusher-subscription-manager";
import { PIPELINE_REALTIME_BRIDGE_EVENT } from "@/lib/pusher-connection-manager";
import { useSwipeToClose } from "@/hooks/useSwipeToClose";
import {
  applyActivityEvent,
  activityFeedKey,
  type ActivityLogWithRelations,
  type ActivityUpdateEvent,
} from "@/lib/pipeline-activity-cache";

const formatDateTime = (date: Date | string) => {
  return new Intl.DateTimeFormat('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(date));
};

export type TabType = 'activity' | 'system' | 'collaborate' | 'information' | 'cardInfo' | 'progress' | 'teamChat' | 'notes' | 'sharedMedia' | 'summary' | 'quotation';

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
  const [teamChatSearchQuery, setTeamChatSearchQuery] = useState("");
  const [isSearchingTeamChat, setIsSearchingTeamChat] = useState(false);
  const { visibleRightMenus, canSee, isAdmin: isPermAdmin } = usePermissions();
  const canUseSalesDeal = canSee("pipeline.information");
  const canSeeActivity = isPermAdmin || canSee("pipeline.activity");
  const rawRightMenus = visibleRightMenus("pipeline");
  const rightMenus = rawRightMenus.filter(m => {
    if (m.key === 'pipeline.information' || m.key === 'pipeline.cardInfo' || m.key === 'pipeline.progress') {
      return deal.type === 'SALES_DEAL';
    }
    return true;
  });

  // Try to find the initial tab matching a visible right menu, fallback cleanly (never 'activity' if hidden)
  const allowedInitialTab: TabType =
    rightMenus.find(m => m.key.endsWith(`.${initialTab}`))
      ? initialTab
      : (rightMenus.find(m => m.key === 'pipeline.progress')
          ? 'progress'
          : (rightMenus[0]?.key.split('.').pop() as TabType || (canSeeActivity ? 'activity' : 'cardInfo')));
  const [activeTab, setActiveTab] = useState<TabType>(allowedInitialTab === ('duedate' as TabType) ? (canSeeActivity ? 'activity' : 'cardInfo') : allowedInitialTab);

  useEffect(() => {
    onActiveTabChange?.(activeTab);
  }, [activeTab, onActiveTabChange]);

  const { toast } = useDialog();
  const [showRewriteModal, setShowRewriteModal] = useState(false);
  // Removed legacy copy-paste AI modal; Channels, Brief & Memory live inside the Bot tab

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
  const hasCardActions = Boolean(canCloseDeal || canConvert || canConvertToInternal || canDelete);
  const canEditDueDate = (isOwner || isAdmin || userRole === "MANAGEMENT") && (isAdmin || canSeeActivity);
  const canEditTopic = isOwner || isAdmin || (isTeamMember && canSeeActivity);
  const isAiVirtualOwner = Boolean(deal.owner?.isAiSystemUser);
  const canDecideAiPlan = Boolean(
    canSeeActivity &&
      (isAdmin || isOwner || isTeamMember || isManagerOfOwner || isAiVirtualOwner)
  );
  const canManageAiMemory = Boolean(isAdmin || userRole === "MANAGEMENT");


  // Card Actions Drawer State (Standard Component)
  const [isActionsDrawerOpen, setIsActionsDrawerOpen] = useState(false);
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
  const [notesSubTab, setNotesSubTab] = useState<'todo' | 'completed'>('todo');
  const [noteSearchQuery, setNoteSearchQuery] = useState("");
  const [quotationSubTab, setQuotationSubTab] = useState<'builder' | 'history'>('builder');
  const [showQuotationMemory, setShowQuotationMemory] = useState(false);
  const [quotationMemoryCount, setQuotationMemoryCount] = useState(0);
  const [quotationOpenBlankTick, setQuotationOpenBlankTick] = useState(0);
  const [isSearchingNotes, setIsSearchingNotes] = useState(false);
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


  // Intent-based Tab Data Preloading:
  // Preload a tab's server data only when the user hovers/focuses/touches that tab icon,
  // avoiding a 5-query Server Action storm every time a card is opened for a quick comment.
  const preloadDealTab = useCallback((tabId: TabType) => {
    if (!deal?.id) return;
    if (tabId === 'notes') {
      void loadNotesTab();
      void preload(['deal-notes', deal.id], () => getNotes(deal.id)).catch(() => {});
    } else if (tabId === 'information' || tabId === 'cardInfo') {
      if (tabId === 'cardInfo') void loadDealCardInfoTab();
      if (deal.company?.id) {
        const companyId = deal.company.id;
        void preload(getAccountOverviewKey(companyId), () =>
          getAccountOverview(companyId, { includeAddresses: true, includeLogs: false })
        ).catch(() => {});
      }
    } else if (tabId === 'sharedMedia') {
      void loadSharedMediaTab();
      void preload(['opportunity-shared-media', deal.id], () => getOpportunitySharedMedia(deal.id)).catch(() => {});
    } else if (tabId === 'summary') {
      void loadDealSummaryTab();
      void preload(['deal-summary-on-demand', deal.id], () => getLatestDealSummary(deal.id)).catch(() => {});
    } else if (tabId === 'collaborate') {
      void loadDealCollaborateTab();
      void preload('all-users', () => getAllUsers()).catch(() => {});
    } else if (tabId === 'teamChat') {
      void loadDealTeamChatTab();
      void preload(['deal-team-chat', deal.id], () => getDealTeamChatMessages(deal.id, 50)).catch(() => {});
    } else if (tabId === 'progress') {
      void loadDealProgressTab();
      void loadDealProgressSystemTab();
      void preload(['deal-progress-flow', deal.id], () => getDealProgressFlow(deal.id)).catch(() => {});
    } else if (tabId === 'quotation') {
      void loadDealQuotationTab();
    } else if (tabId === 'system') {
      void loadDealSystemLogsTab();
    }
  }, [deal?.id, deal?.company?.id]);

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
  const initialActivityFallback = useMemo(() => {
    if (!deal.activityLogs) return undefined;
    const items: ActivityLogWithRelations[] = deal.activityLogs.map((l) => ({
      id: l.id,
      content: l.content,
      type: l.type,
      createdAt: l.createdAt,
      user: {
        id: '',
        name: l.user?.name ?? null,
        email: null,
        emailVerified: null,
        image: l.user?.image ?? null,
        role: 'GENERAL' as Role,
        isAiSystemUser: false,
        lineUserId: null,
        lineDisplayName: null,
        lineNotifyEnabled: false,
        lineLinkCode: null,
        lineLinkCodeExpiresAt: null,
        createdAt: l.createdAt,
        updatedAt: l.createdAt,
        lastActive: l.createdAt,
      },
      replies: [],
      isEdited: false,
      parentId: null,
      opportunityId: deal.id,
      userId: '',
      updatedAt: l.createdAt,
    }));
    return [{ data: items, nextCursor: undefined }];
  }, [deal.id, deal.activityLogs]);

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
        const res = await getOpportunityActivityLogs(
          id,
          10,
          cursor || undefined,
          typeFilter as 'COMMENT' | 'SYSTEM_UPDATE',
        );
        return res as { data: ActivityLogWithRelations[], nextCursor?: string };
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
  const {
    data: dealSummaryResponse,
    mutate: mutateDealSummary,
    isLoading: isLoadingDealSummary,
  } = useSWR(
    dealSummaryKey(deal.id, activeTab, isOpen),
    ([, id]) => getLatestDealSummary(id),
    { revalidateOnFocus: false, dedupingInterval: 30000 }
  );

  const [isGeneratingSummary, setIsGeneratingSummary] = useState(false);
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [isCopiedSummary, setIsCopiedSummary] = useState(false);

  // AI Agent Action Plan State (on-demand ONLY when Activity tab is active AND deal has a pending AI plan)
  const [localHasPendingAiPlan, setLocalHasPendingAiPlan] = useState(Boolean(deal.hasPendingAiPlan));
  const [prevDealPendingSync, setPrevDealPendingSync] = useState(
    `${deal.id}:${Boolean(deal.hasPendingAiPlan)}`
  );
  const nextDealPendingSync = `${deal.id}:${Boolean(deal.hasPendingAiPlan)}`;
  if (nextDealPendingSync !== prevDealPendingSync) {
    setPrevDealPendingSync(nextDealPendingSync);
    setLocalHasPendingAiPlan(Boolean(deal.hasPendingAiPlan));
  }

  const {
    data: aiPlanResponse,
    mutate: mutateAiPlan,
  } = useSWR(
    dealAiActionPlanKey(deal.id, activeTab, isOpen, localHasPendingAiPlan),
    ([, id]) => getDealPendingAiActionPlan(id),
    { revalidateOnFocus: false, dedupingInterval: 5000 }
  );
  const pendingAiPlan: AgentActionPlanDTO | null = localHasPendingAiPlan
    ? (aiPlanResponse?.data ?? null)
    : null;
  const [isGeneratingAiPlan, setIsGeneratingAiPlan] = useState(false);
  const [isSubmittingAiPlan, setIsSubmittingAiPlan] = useState(false);

  const handlePrepareAiPlanFromContext = async () => {
    if (isGeneratingAiPlan) return;
    setIsGeneratingAiPlan(true);
    try {
      const res = await generateDealAiActionPlan(deal.id);
      if (res.success && res.data) {
        setLocalHasPendingAiPlan(true);
        void mutate(['deal-ai-action-plan', deal.id], { success: true, data: res.data }, false);
        void mutateAiPlan({ success: true, data: res.data }, false);
        void mutate(
          (key) => Array.isArray(key) && key[0] === 'pipeline-deals',
          (current: OpportunityWithRelations[] | undefined) =>
            current?.map((d) =>
              d.id === deal.id ? { ...d, aiEnabled: true, hasPendingAiPlan: true } : d
            ),
          { revalidate: false }
        );
        setActiveTab('activity');
        toast({
          title: 'AI เตรียมแผนงานเรียบร้อย',
          description: `วิเคราะห์บริบททั้งหมดและเสนอ ${res.data.steps.length} ขั้นตอนไว้ด้านบนแชทแล้ว`,
          type: 'success',
        });
      } else {
        toast({
          title: 'สร้างแผน AI ไม่สำเร็จ',
          description: res.error || 'ไม่สามารถวิเคราะห์แผนงานได้',
          type: 'error',
        });
      }
    } catch (err) {
      toast({
        title: 'สร้างแผน AI ไม่สำเร็จ',
        description: err instanceof Error ? err.message : 'เกิดข้อผิดพลาด',
        type: 'error',
      });
    } finally {
      setIsGeneratingAiPlan(false);
    }
  };

  const handleApproveAiPlan = async (decisions: AgentStepDecisionInput[]) => {
    if (!pendingAiPlan || isSubmittingAiPlan) return;
    setIsSubmittingAiPlan(true);
    try {
      const res = await approveDealAiActionPlan({
        planId: pendingAiPlan.id,
        decisions,
      });
      if (res.success) {
        setLocalHasPendingAiPlan(false);
        void mutate(['deal-ai-action-plan', deal.id], { success: true, data: null }, false);
        void mutateAiPlan({ success: true, data: null }, false);
        if (res.createdActivityLog && loadActivityLogs) {
          const newLogItem = res.createdActivityLog as ActivityLogWithRelations;
          void loadActivityLogs(
            (pages) => {
              if (!pages || pages.length === 0) return [{ data: [newLogItem] }];
              return [{ ...pages[0], data: [newLogItem, ...pages[0].data] }, ...pages.slice(1)];
            },
            { revalidate: false }
          );
        }
        if (res.updatedDeal) {
          const updated = res.updatedDeal as OpportunityWithRelations;
          void mutate(
            (key) => Array.isArray(key) && key[0] === 'pipeline-deals',
            (current: OpportunityWithRelations[] | undefined) =>
              current?.map((d) => (d.id === deal.id ? { ...d, ...updated, hasPendingAiPlan: false } : d)),
            { revalidate: false }
          );
        }
        void mutate((key) => Array.isArray(key) && key[0] === 'dashboard:leaderboard');
        toast({
          title: res.claimedFromAi
            ? 'อนุมัติแผนและรับดูแลการ์ดนี้แล้ว'
            : 'อนุมัติแผน AI เรียบร้อย',
          description: `ดำเนินการ ${res.approvedCount ?? 0} ขั้นตอน • AI บันทึกการเรียนรู้แล้ว`,
          type: 'success',
        });
      } else {
        toast({
          title: 'อนุมัติไม่สำเร็จ',
          description: res.error || 'เกิดข้อผิดพลาดในการดำเนินการตามแผน',
          type: 'error',
        });
      }
    } catch (err) {
      toast({
        title: 'อนุมัติไม่สำเร็จ',
        description: err instanceof Error ? err.message : 'เกิดข้อผิดพลาด',
        type: 'error',
      });
    } finally {
      setIsSubmittingAiPlan(false);
    }
  };

  const handleSaveAdviceAsTodo = async () => {
    if (!pendingAiPlan || isSubmittingAiPlan) return;
    setIsSubmittingAiPlan(true);
    try {
      const res = await saveAiAdviceAsTodo(pendingAiPlan.id);
      if (res.success) {
        setLocalHasPendingAiPlan(false);
        void mutate(['deal-ai-action-plan', deal.id], { success: true, data: null }, false);
        void mutateAiPlan({ success: true, data: null }, false);
        void mutate(['deal-notes', deal.id]);
        void mutate(
          (key) => Array.isArray(key) && key[0] === 'pipeline-deals',
          (current: OpportunityWithRelations[] | undefined) =>
            current?.map((d) => (d.id === deal.id ? { ...d, hasPendingAiPlan: false } : d)),
          { revalidate: false }
        );
        toast({
          title: 'บันทึกเป็น To-Do แล้ว',
          description: 'เพิ่มโพยคำแนะนำลงแท็บ Notes / To-Do เรียบร้อยแล้ว',
          type: 'success',
        });
      } else {
        toast({
          title: 'บันทึกไม่สำเร็จ',
          description: res.error || 'เกิดข้อผิดพลาด',
          type: 'error',
        });
      }
    } finally {
      setIsSubmittingAiPlan(false);
    }
  };

  const handleMarkAdviceHelpful = async () => {
    if (!pendingAiPlan) return;
    const res = await markAiAdviceHelpful(pendingAiPlan.id);
    if (res.success) {
      toast({
        title: 'บันทึกคะแนนให้ AI แล้ว (+2)',
        type: 'success',
      });
    }
  };

  const handleCancelAiPlan = async (reasonTag?: AiCancelReasonTag, feedbackNote?: string) => {
    if (!pendingAiPlan || isSubmittingAiPlan) return;
    setIsSubmittingAiPlan(true);
    try {
      const res = await cancelDealAiActionPlan({
        planId: pendingAiPlan.id,
        cancelReasonTag: reasonTag,
        feedbackNote,
      });
      if (res.success) {
        setLocalHasPendingAiPlan(false);
        void mutate(['deal-ai-action-plan', deal.id], { success: true, data: null }, false);
        void mutateAiPlan({ success: true, data: null }, false);
        void mutate(
          (key) => Array.isArray(key) && key[0] === 'pipeline-deals',
          (current: OpportunityWithRelations[] | undefined) =>
            current?.map((d) => (d.id === deal.id ? { ...d, hasPendingAiPlan: false } : d)),
          { revalidate: false }
        );
        toast({
          title: 'ยกเลิกแผนงาน AI แล้ว',
          description: 'AI บันทึก feedback เพื่อปรับปรุงรอบถัดไปแล้ว',
          type: 'info',
        });
      } else {
        toast({
          title: 'ยกเลิกไม่สำเร็จ',
          description: res.error || 'เกิดข้อผิดพลาด',
          type: 'error',
        });
      }
    } catch (err) {
      toast({
        title: 'ยกเลิกไม่สำเร็จ',
        description: err instanceof Error ? err.message : 'เกิดข้อผิดพลาด',
        type: 'error',
      });
    } finally {
      setIsSubmittingAiPlan(false);
    }
  };

  // Deal Summary View Mode State ('summary' | 'prompt')
  const [summaryViewMode, setSummaryViewMode] = useState<'summary' | 'memory' | 'prompt'>('summary');

  const handleGenerateSummary = async () => {
    setIsGeneratingSummary(true);
    setSummaryError(null);
    try {
      const res = await generateDealSummary(deal.id);
      if (res.success && res.data) {
        await mutateDealSummary(res, false);
        void mutate('deals-with-summary', (prev: Record<string, boolean> | undefined) => ({ ...(prev || {}), [deal.id]: true }), false);
        toast({ title: 'AI Summary Ready', description: 'Deal summary generated successfully.', type: 'success' });
      } else {
        const errorMsg = res.message || 'Unable to generate summary.';
        setSummaryError(errorMsg);
        toast({ title: 'Error', description: errorMsg, type: 'error' });
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Connection error occurred.';
      setSummaryError(msg);
      toast({ title: 'Error', description: msg, type: 'error' });
    } finally {
      setIsGeneratingSummary(false);
    }
  };

  const handleCopySummary = () => {
    if (!dealSummaryResponse?.data) return;
    const { overview, keyHighlights, blockers, nextSteps } = dealSummaryResponse.data;

    // Additional custom fields from JSON schema
    const extraSections = Object.entries(dealSummaryResponse.data)
      .filter(([k, v]) => !['overview', 'keyHighlights', 'blockers', 'nextSteps'].includes(k) && v)
      .map(([k, v]) => {
        const title = k.replace(/([A-Z])/g, ' $1').replace(/[_-]/g, ' ').toUpperCase().trim();
        if (Array.isArray(v)) {
          return `[${title}]\n${v.map(item => `• ${item}`).join('\n')}\n`;
        }
        return `[${title}]\n${typeof v === 'object' ? JSON.stringify(v, null, 2) : v}\n`;
      });

    const text = [
      `📌 Deal Summary: ${deal.topic}`,
      dealSummaryResponse.generatedAt ? `(As of: ${formatDateTime(dealSummaryResponse.generatedAt)})` : '',
      '',
      overview ? `[CURRENT STATUS]\n${overview}\n` : '',
      keyHighlights?.length ? `[KEY HIGHLIGHTS]\n${keyHighlights.map(k => `• ${k}`).join('\n')}\n` : '',
      blockers?.length ? `[BLOCKERS & RISKS]\n${blockers.map(b => `• ${b}`).join('\n')}\n` : '',
      nextSteps?.length ? `[RECOMMENDED NEXT STEPS]\n${nextSteps.map((s, i) => `${i + 1}. ${s}`).join('\n')}\n` : '',
      ...extraSections,
    ].filter(Boolean).join('\n');

    navigator.clipboard.writeText(text);
    setIsCopiedSummary(true);
    toast({ title: 'Copied', description: 'Summary copied to clipboard.', type: 'success' });
    setTimeout(() => setIsCopiedSummary(false), 2000);
  };

  useEffect(() => {
    if (!isOpen) return;
    if (!session?.user?.id) return;
    const channelName = `private-pipeline-${session.user.id}`;
    console.log(`[PANEL-PUSHER] Acquiring channel: "${channelName}" for deal (id=${deal.id})`);
    return acquireChannelWhenConnected(channelName, (channel) => {

    const onSubSucceeded = () => {
      console.log(`[PANEL-PUSHER] Subscribed successfully to: "${channelName}"`);
    };
    const onSubError = (status: unknown) => {
      console.warn(`[PANEL-PUSHER] Subscription issue for channel "${channelName}":`, status);
    };
    channel.bind('pusher:subscription_succeeded', onSubSucceeded);
    channel.bind('pusher:subscription_error', onSubError);

    const handleUpdate = (data?: ActivityUpdateEvent & {
      dealId?: string;
      action?: string;
      hasPendingAiPlan?: boolean;
      plan?: AgentActionPlanDTO | null;
      message?: DealTeamChatMessageDTO;
      messageId?: string;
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
      clientMessageId?: string;
      mentionedUserIds?: string[];
      likes?: { userId: string; userName: string | null }[];
      requiresRefetch?: boolean;
      reserveId?: string | null;
      invoiceId?: string | null;
      goodsLoadingDate?: string | null;
      factoryConfirmedReadyDate?: string | null;
      factoryReadyDateAcknowledgedAt?: string | null;
      deal?: Partial<OpportunityWithRelations>;
    }) => {
      console.log(`[PANEL-PUSHER] Received event: action="${data?.action}" dealId="${data?.dealId}" (current deal.id="${deal.id}")`);
      if (data?.dealId === deal.id) {
        if (data?.action?.startsWith('ACTIVITY_')) {
          loadActivityLogs(pages => applyActivityEvent(pages, data as ActivityUpdateEvent), { revalidate: false });
          void mutate(['opportunity-shared-media', deal.id]);
        } else if (data?.action?.startsWith('TEAM_CHAT_')) {
          if (data.requiresRefetch) {
            void mutate(['deal-team-chat', deal.id]);
          } else {
            void mutate(
              ['deal-team-chat', deal.id],
              (current: { data: DealTeamChatMessageDTO[]; nextCursor?: string } | undefined) =>
                applyTeamChatEvent(current, {
                  action: data.action,
                  message: data.message,
                  messageId: data.messageId,
                  clientMessageId: data.clientMessageId,
                  likes: data.likes,
                }),
              { revalidate: false }
            );
          }
          if (data.message?.content?.includes('[ATTACHMENT:') || data.message?.content?.includes('http')) {
            void mutate(['opportunity-shared-media', deal.id]);
          }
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
          if (data.summary) {
            void mutate(
              (key) => Array.isArray(key) && key[0] === 'pipeline-deals',
              (deals: OpportunityWithRelations[] | undefined) =>
                deals?.map((d) =>
                  d.id === deal.id
                    ? {
                        ...d,
                        progressBoardBucket: data.summary?.progressBoardBucket ?? d.progressBoardBucket,
                        progressCurrentStepTitle: data.summary?.progressCurrentStepTitle ?? d.progressCurrentStepTitle,
                        progressCompletedSteps: data.summary?.progressCompletedSteps ?? d.progressCompletedSteps,
                        progressTotalSteps: data.summary?.progressTotalSteps ?? d.progressTotalSteps,
                        progressSlaDueAt: data.summary?.progressSlaDueAt
                          ? new Date(data.summary.progressSlaDueAt)
                          : null,
                        ...(data.progressFlow
                          ? {
                              progressFlow: {
                                id: data.progressFlow.id,
                                status: data.progressFlow.status || 'ACTIVE',
                                steps: data.progressFlow.steps.map((s) => ({
                                  ...s,
                                  status: s.status as "LOCKED" | "ACTIVE" | "PENDING" | "COMPLETED" | "SKIPPED",
                                  slaDueAt: s.slaDueAt ? new Date(s.slaDueAt) : null,
                                  completedAt: s.completedAt ? new Date(s.completedAt) : null,
                                  dataJson: (s.dataJson ?? null) as never,
                                })),
                              },
                            }
                          : {}),
                        ...(data.reserveId !== undefined ? { reserveId: data.reserveId } : {}),
                        ...(data.invoiceId !== undefined ? { invoiceId: data.invoiceId } : {}),
                        ...(data.goodsLoadingDate !== undefined
                          ? {
                              goodsLoadingDate: data.goodsLoadingDate
                                ? new Date(data.goodsLoadingDate)
                                : null,
                            }
                          : {}),
                        ...(data.factoryConfirmedReadyDate !== undefined
                          ? {
                              factoryConfirmedReadyDate: data.factoryConfirmedReadyDate
                                ? new Date(data.factoryConfirmedReadyDate)
                                : null,
                            }
                          : {}),
                        ...(data.factoryReadyDateAcknowledgedAt !== undefined
                          ? {
                              factoryReadyDateAcknowledgedAt: data.factoryReadyDateAcknowledgedAt
                                ? new Date(data.factoryReadyDateAcknowledgedAt)
                                : null,
                            }
                          : {}),
                      }
                    : d
                ),
              { revalidate: false }
            );
          }
        } else if (data?.action === 'DEAL_SUMMARY_UPDATED') {
          void mutate(['deal-summary-on-demand', deal.id]);
        } else if (data?.action === 'AI_ACTION_PLAN_UPDATED') {
          if (typeof data?.hasPendingAiPlan === 'boolean') {
            setLocalHasPendingAiPlan(data.hasPendingAiPlan);
          }
          if (data?.plan !== undefined) {
            void mutate(['deal-ai-action-plan', deal.id], { success: true, data: data.plan }, false);
            void mutateAiPlan({ success: true, data: data.plan }, false);
          } else {
            void mutateAiPlan();
          }
        } else if (data?.action === 'MEMBERS_ADDED' || data?.action === 'MEMBER_ADDED' || data?.action === 'MEMBER_REMOVED') {
          applyPusherMemberEvent(data);
        } else if (data?.action === 'OPPORTUNITY_UPDATED') {
          void mutate(
            ['deal-summary-on-demand', deal.id],
            (current: { success?: boolean; data?: unknown; isOutdated?: boolean } | undefined) => {
              if (!current?.data) return current;
              return { ...current, isOutdated: true };
            },
            { revalidate: false }
          );
          if (data.deal) {
            const incomingDeal = data.deal;
            void mutate(
              ['deal-progress-flow', deal.id],
              (current: Awaited<ReturnType<typeof getDealProgressFlow>> | undefined) => {
                if (!current) return current;
                const nextReserveId =
                  incomingDeal.reserveId !== undefined
                    ? (incomingDeal.reserveId ?? null)
                    : current.opportunityReserveId;
                const nextInvoiceId =
                  incomingDeal.invoiceId !== undefined
                    ? (incomingDeal.invoiceId ?? null)
                    : current.opportunityInvoiceId;
                const nextLoadingIso =
                  incomingDeal.goodsLoadingDate !== undefined
                    ? incomingDeal.goodsLoadingDate
                      ? new Date(incomingDeal.goodsLoadingDate).toISOString()
                      : null
                    : current.flow?.goodsLoadingDate ?? null;
                const nextReadyIso =
                  incomingDeal.goodsReadyDate !== undefined
                    ? incomingDeal.goodsReadyDate
                      ? new Date(incomingDeal.goodsReadyDate).toISOString()
                      : null
                    : current.flow?.goodsReadyDate ?? null;
                return {
                  ...current,
                  opportunityReserveId: nextReserveId,
                  opportunityInvoiceId: nextInvoiceId,
                  flow: current.flow
                    ? {
                        ...current.flow,
                        opportunityReserveId: nextReserveId,
                        opportunityInvoiceId: nextInvoiceId,
                        goodsReadyDate: nextReadyIso,
                        goodsLoadingDate: nextLoadingIso,
                        steps:
                          current.flow.status === 'ACTIVE'
                            ? current.flow.steps.map((step) =>
                                step.config.kind === 'RESERVE_BOOKING'
                                  ? {
                                      ...step,
                                      data: {
                                        ...step.data,
                                        reserveId: nextReserveId,
                                        invoiceId: nextInvoiceId,
                                      },
                                    }
                                  : step
                              )
                            : current.flow.steps,
                      }
                    : null,
                };
              },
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
      channel.unbind('pusher:subscription_succeeded', onSubSucceeded);
      channel.unbind('pusher:subscription_error', onSubError);
      channel.unbind('pipeline-updated', handleUpdate);
      window.removeEventListener(PIPELINE_REALTIME_BRIDGE_EVENT, handleBridgeEvent);
    };
    });
  }, [deal.id, isOpen, loadActivityLogs, mutate, mutateAiPlan, session?.user?.id, applyPusherMemberEvent]);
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
  const [showInviteDrawer, setShowInviteDrawer] = useState(false);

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
        e.preventDefault();
        if (previewLightbox) {
          setPreviewLightbox(null);
          return;
        }
        if (isActionsDrawerOpen) {
          setIsActionsDrawerOpen(false);
          return;
        }
        if (showInviteDrawer) {
          setShowInviteDrawer(false);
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

        // Sub-tabs for Activity/System
        const isActivityGroup = activeTab === 'activity' || activeTab === 'system';
        if (isActivityGroup) {
          e.preventDefault();
          if (isInputFocused) target?.blur();
          const activitySubTabs: TabType[] = ['activity', 'system'];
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

        // Sub-tabs for AI Agent / Summary
        if (activeTab === 'summary') {
          e.preventDefault();
          if (isInputFocused) target?.blur();
          const summaryTabs: ('summary' | 'memory' | 'prompt')[] = isAdmin
            ? ['summary', 'memory', 'prompt']
            : ['summary', 'memory'];
          const currentIdx = summaryTabs.indexOf(summaryViewMode);
          const nextIdx = (currentIdx + 1) % summaryTabs.length;
          setSummaryViewMode(summaryTabs[nextIdx]);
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

        // Current tab in sidebar (if system, mapped to activity in sidebar)
        const currentSidebarTab = activeTab === 'system' ? 'activity' : activeTab;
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
    summaryViewMode,
    isAdmin,
    previewLightbox,
    isActionsDrawerOpen,
    showInviteDrawer,
    showTransferDrawer,
    onClose,
    preloadDealTab,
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
        <div className="flex flex-col w-full h-full rounded-none md:rounded-2xl overflow-hidden border-0 md:border border-[#3A3B3C]">
          {/* Top Row: Tab Sidebar + Main Panel Content */}
          <div className="flex flex-col md:flex-row w-full flex-1 min-h-0 overflow-hidden">
            {/* Tab Sidebar (desktop only) */}
            <div className="hidden md:flex w-16 bg-[#252728] border-r border-[#1C1C1D] flex-col items-center py-3 gap-3 z-10 shrink-0 overflow-y-auto hide-scrollbar">
          {rightMenus.map(menu => {
            const tabId = menu.key.split('.').pop() as TabType;
            const isNotes = tabId === 'notes' || menu.key === 'pipeline.notes';
            const Icon = tabId === 'summary' || menu.key === 'pipeline.summary' 
              ? Bot 
              : isNotes
              ? ListTodo
              : (menu.iconName ? IconMap[menu.iconName] || MessageSquare : MessageSquare);
            const label = isNotes ? 'To-Do' : menu.label;
            return (
              <button
                key={menu.key}
                onMouseEnter={() => preloadDealTab(tabId)}
                onFocus={() => preloadDealTab(tabId)}
                onClick={() => setActiveTab(tabId)}
                title={label}
                className={`
                  flex h-10 w-10 items-center justify-center rounded-full transition-all duration-200
                  ${activeTab === tabId || (activeTab === 'system' && tabId === 'activity')
                    ? "bg-[#C7F33C] text-black "
                    : "text-slate-400 hover:bg-[#C7F33C] hover:text-[#111111]"}
                `}
              >
                <Icon className="h-5 w-5" strokeWidth={activeTab === tabId || (activeTab === 'system' && tabId === 'activity') ? 2.5 : 2} />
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
            showProductionFlowButton={canManageProductionFlow || (dealType === 'SALES_DEAL' && isProductionFlowActive)}
            isProductionFlowActive={isProductionFlowActive}
            onProductionFlowClick={() => {
              if (isProductionFlowActive) {
                setProgressSubTab('progress');
                setActiveTab('progress');
              } else {
                void preload('all-users', getAllUsers);
                setIsStartFlowDrawerOpen(true);
              }
            }}
            onOpenActions={() => {
              preloadDealTab('notes');
              setIsActionsDrawerOpen(true);
            }}
            onClose={onClose}
          />

          {/* Sub Bar (Tab-specific navigation & actions) */}
          {(() => {
            if (activeTab === 'activity' || activeTab === 'system') {
              const subTabs: SubBarTab[] = [
                {
                  id: 'activity',
                  label: 'Activity',
                  badge: pendingAiPlan ? (
                    <span className="ml-1.5 w-2 h-2 rounded-full bg-rose-500 animate-pulse inline-block" />
                  ) : undefined,
                },
                { id: 'system', label: 'System' },
              ];

              const actions: SubBarActionItem[] = [];
              if (canDecideAiPlan) {
                actions.push({
                  id: 'ai-agent-plan',
                  label: isGeneratingAiPlan ? 'AI Planning...' : 'AI เตรียมแผน Action',
                  icon: Bot,
                  loading: isGeneratingAiPlan,
                  disabled: isGeneratingAiPlan,
                  onClick: () => void handlePrepareAiPlanFromContext(),
                });
              }
              actions.push({
                id: 'ai-agent-channels',
                label: 'ช่องทาง AI & Brief',
                icon: Link2,
                onClick: () => {
                  setSummaryViewMode('summary');
                  setActiveTab('summary');
                },
              });

              return (
                <EditDealSubBar
                  tabs={subTabs}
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

            if (activeTab === 'collaborate') {
              const collaborateActions: SubBarActionItem[] = [];
              if (canInvite) {
                collaborateActions.push({
                  id: 'add',
                  label: 'Add',
                  icon: UserPlus,
                  onClick: () => {
                    setShowInviteDrawer(true);
                    setShowTransferDrawer(false);
                  },
                });
              }
              if (isOwner || isAdmin) {
                collaborateActions.push({
                  id: 'transfer',
                  label: 'Transfer',
                  icon: ArrowRightLeft,
                  onClick: () => {
                    setShowTransferDrawer(true);
                    setShowInviteDrawer(false);
                  },
                });
              }

              return (
                <EditDealSubBar
                  leftContent={<div />}
                  actions={collaborateActions.length > 0 ? collaborateActions : undefined}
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

            if (activeTab === 'cardInfo') {
              return (
                <EditDealSubBar
                  leftContent={
                    <span className="text-xs font-semibold text-slate-200 px-1">
                      Card Info (Read-Only)
                    </span>
                  }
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

            if (activeTab === 'teamChat') {
              return (
                <EditDealSubBar
                  leftContent={
                    <span className="text-xs font-semibold text-slate-200 px-1">
                      Team Chat
                    </span>
                  }
                  search={{
                    isActive: isSearchingTeamChat,
                    query: teamChatSearchQuery,
                    placeholder: 'Search team chat...',
                    onToggle: () => setIsSearchingTeamChat((prev) => !prev),
                    onChange: setTeamChatSearchQuery,
                    onClear: () => setTeamChatSearchQuery(''),
                  }}
                />
              );
            }

            if (activeTab === 'notes') {
              return (
                <EditDealSubBar
                  tabs={[
                    { id: 'todo', label: 'To-Do' },
                    { id: 'completed', label: 'Completed' },
                  ]}
                  activeTab={notesSubTab}
                  onTabChange={(tabId) => setNotesSubTab(tabId as 'todo' | 'completed')}
                  search={{
                    isActive: isSearchingNotes,
                    query: noteSearchQuery,
                    placeholder: notesSubTab === 'todo' ? 'Search to-do...' : 'Search completed...',
                    onToggle: () => setIsSearchingNotes((prev) => !prev),
                    onChange: setNoteSearchQuery,
                    onClear: () => setNoteSearchQuery(''),
                  }}
                />
              );
            }

            if (activeTab === 'sharedMedia') {
              return (
                <EditDealSubBar
                  tabs={[
                    { id: 'images', label: 'Photos', icon: ImageIcon },
                    { id: 'links', label: 'Links', icon: Link2 },
                    { id: 'files', label: 'Files', icon: FileText },
                  ]}
                  activeTab={sharedMediaSubTab}
                  onTabChange={(tabId) => setSharedMediaSubTab(tabId as "images" | "links" | "files")}
                />
              );
            }

            if (activeTab === 'quotation') {
              return (
                <EditDealSubBar
                  tabs={[
                    { id: 'builder', label: 'Builder' },
                    { id: 'history', label: 'History' },
                  ]}
                  activeTab={showQuotationMemory ? '' : quotationSubTab}
                  onTabChange={(tabId) => {
                    setShowQuotationMemory(false);
                    setQuotationSubTab(tabId as 'builder' | 'history');
                  }}
                  customActionSlot={
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setShowQuotationMemory((prev) => !prev)}
                        className={`h-7 px-2 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer ${
                          showQuotationMemory
                            ? 'bg-[#C7F33C] text-black'
                            : 'bg-[#1C1C1D] text-slate-300 hover:text-white hover:bg-[#3A3B3C]'
                        }`}
                        title="Manage AI Product Memory & Nicknames"
                      >
                        <Brain className="w-3.5 h-3.5" />
                        {quotationMemoryCount > 0 && (
                          <span className="text-[10px] tabular-nums">{quotationMemoryCount}</span>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => setQuotationOpenBlankTick((n) => n + 1)}
                        className="h-7 px-2.5 rounded-lg bg-[#1C1C1D] hover:bg-[#3A3B3C] text-[11px] font-semibold text-slate-200 hover:text-[#C7F33C] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                        title="Open blank Quotation Builder"
                      >
                        <FileText className="w-3 h-3" />
                        <span>Open Builder</span>
                      </button>
                    </div>
                  }
                />
              );
            }

            if (activeTab === 'summary') {
              const summaryActions: SubBarActionItem[] = [
                {
                  id: 'copy',
                  label: isCopiedSummary ? 'Copied' : 'Copy',
                  icon: isCopiedSummary ? Check : Copy,
                  onClick: handleCopySummary,
                },
                {
                  id: 'resummarize',
                  label: isGeneratingSummary ? 'Re-summarizing...' : 'Re-Summarize',
                  icon: RefreshCw,
                  loading: isGeneratingSummary,
                  disabled: isGeneratingSummary,
                  onClick: handleGenerateSummary,
                },
              ];

              const summaryTabs: SubBarTab[] = [
                { id: 'summary', label: 'Brief' },
                { id: 'memory', label: 'Memory' },
              ];
              if (isAdmin) {
                summaryTabs.push({ id: 'prompt', label: 'Prompt' });
              }

              return (
                <EditDealSubBar
                  tabs={summaryTabs}
                  activeTab={summaryViewMode}
                  onTabChange={(tabId) => setSummaryViewMode(tabId as 'summary' | 'memory' | 'prompt')}
                  actions={summaryViewMode === 'summary' ? summaryActions : undefined}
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
              mutateDealSummary={mutateDealSummary}
              pendingAiPlan={pendingAiPlan}
              isAiVirtualOwner={isAiVirtualOwner}
              canDecideAiPlan={canDecideAiPlan}
              isSubmittingAiPlan={isSubmittingAiPlan}
              onApproveAiPlan={handleApproveAiPlan}
              onCancelAiPlan={handleCancelAiPlan}
              onSaveAdviceAsTodo={handleSaveAdviceAsTodo}
              onMarkAdviceHelpful={handleMarkAdviceHelpful}
              setActiveTab={setActiveTab}
              session={session}
              activitySearchQuery={activitySearchQuery}
              canEditDueDate={canEditDueDate}
              onOpenPreview={handleOpenPreview}
              onShowRewriteModal={() => setShowRewriteModal(true)}
              toast={toast}
            />
          ) : activeTab === 'quotation' ? (
            <DealQuotationTab
              deal={deal}
              subTab={quotationSubTab}
              showMemory={showQuotationMemory}
              openBlankBuilderTick={quotationOpenBlankTick}
              isOpen={isOpen}
              onMemoryCountChange={setQuotationMemoryCount}
            />
          ) : activeTab === 'teamChat' ? (
            <DealTeamChatTab
              deal={deal}
              session={session}
              searchQuery={teamChatSearchQuery}
              onOpenPreview={handleOpenPreview}
              toast={toast}
            />
          ) : activeTab === 'progress' && progressSubTab === 'progress' ? (
            <DealProgressTab
              deal={deal}
              onNavigateToSaleDeal={
                canUseSalesDeal || isAdmin ? () => setActiveTab('information') : undefined
              }
              onOpenStartFlowDrawer={() => {
                void preload('all-users', getAllUsers);
                setIsStartFlowDrawerOpen(true);
              }}
              onFlowStatusChange={(status) => setLocalFlowStatus(status)}
              toast={toast}
            />
          ) : (
            <div className="flex-1 overflow-y-auto overflow-x-hidden p-2 flex flex-col gap-8 custom-scrollbar">

              {activeTab === 'cardInfo' && (
                <DealCardInfoTab deal={deal} />
              )}

              {activeTab === 'progress' && progressSubTab === 'system' && (
                <DealProgressSystemTab
                  dealId={deal.id}
                  searchQuery={progressSystemSearchQuery}
                  isAdmin={isAdmin}
                  toast={toast}
                />
              )}

              {activeTab === 'summary' && (
                <DealSummaryTab
                  dealId={deal.id}
                  companyId={deal.company?.id ?? null}
                  companyName={deal.company?.displayName || deal.company?.name || null}
                  summaryViewMode={summaryViewMode}
                  dealSummaryResponse={dealSummaryResponse}
                  isLoadingDealSummary={isLoadingDealSummary}
                  isGeneratingSummary={isGeneratingSummary}
                  isGeneratingAiPlan={isGeneratingAiPlan}
                  summaryError={summaryError}
                  isAdmin={isAdmin}
                  canManageChannels={Boolean(
                    isAdmin ||
                      userRole === 'MANAGEMENT' ||
                      deal.ownerId === session?.user?.id ||
                      isAiVirtualOwner
                  )}
                  canManageAiMemory={canManageAiMemory}
                  canDecideAiPlan={canDecideAiPlan}
                  onGenerateSummary={handleGenerateSummary}
                  onPrepareActionPlan={handlePrepareAiPlanFromContext}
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

            {activeTab === 'collaborate' && (
              <DealCollaborateTab
                deal={deal}
                teamMembers={localTeamMembers}
                isOwner={isOwner}
                isAdmin={isAdmin}
                hasActiveProgressFlow={isProductionFlowActive}
                currentUserId={session?.user?.id}
                currentUserEmail={session?.user?.email}
                isRemovingId={isRemovingId}
                onRemoveMember={handleRemoveMember}
              />
            )}

            {activeTab === 'information' && (
              <CustomerTab
                ref={customerTabRef}
                deal={deal}
                onClose={onClose}
                canEditDealDates={isOwner || isAdmin || userRole === "MANAGEMENT"}
              />
            )}

            {activeTab === 'notes' && (
              <NotesTab deal={deal} searchQuery={noteSearchQuery} subTab={notesSubTab} />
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

          {/* Team Chat Tab Bottom Dock (Full width across bottom of panel) */}
          <div id="deal-panel-teamchat-dock" className="w-full shrink-0 z-10 empty:hidden" />

          {/* Notes Tab Bottom Dock (Full width across bottom of panel) */}
          <div id="deal-panel-notes-dock" className="w-full shrink-0 z-10 empty:hidden" />

          {/* Mobile Bottom Tab Bar (Icons only - no text) */}
          {rightMenus.length > 0 && (
            <div className="flex md:hidden w-full h-12 border-t border-[#1C1C1D] bg-[#252728] items-center justify-around p-3 shrink-0 z-10">
              {rightMenus.map(menu => {
                const tabId = menu.key.split('.').pop() as TabType;
                const Icon = tabId === 'summary' || menu.key === 'pipeline.summary' 
                  ? Bot 
                  : (menu.iconName ? IconMap[menu.iconName] || MessageSquare : MessageSquare);
                const isActive = activeTab === tabId || (activeTab === 'system' && tabId === 'activity');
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



      {/* Lightbox Overlay */}
      <DealImageLightbox
        lightbox={previewLightbox}
        onClose={() => setPreviewLightbox(null)}
        onNavigate={(idx) => setPreviewLightbox(prev => prev ? { ...prev, currentIndex: idx } : null)}
      />

      {/* Standard Deal Actions Drawer (Won, Lost, Convert, Delete) */}
      <DealActionsDrawer
        isOpen={isActionsDrawerOpen && hasCardActions}
        onClose={() => setIsActionsDrawerOpen(false)}
        deal={deal}
        canCloseDeal={canCloseDeal}
        canConvert={canConvert}
        canConvertToInternal={canConvertToInternal}
        canDelete={canDelete}
        onNavigateToInformation={() => setActiveTab('information')}
        onNavigateToNotes={() => setActiveTab('notes')}
        onDealClosed={(dealId, status) => {
          setIsActionsDrawerOpen(false);
          onDealClosed?.(dealId, status);
          onClose();
        }}
        onDealConverted={(newType) => {
          const targetType = (newType as OpportunityType) || (dealType === 'INTERNAL_TASK' ? OpportunityType.SALES_DEAL : OpportunityType.INTERNAL_TASK);
          setDealType(targetType);
          setIsActionsDrawerOpen(false);
          if (targetType === OpportunityType.SALES_DEAL) {
            setActiveTab('information');
          } else {
            setActiveTab('activity');
          }
        }}
        onDealDeleted={(dealId) => {
          setIsActionsDrawerOpen(false);
          onDealClosed?.(dealId, "LOST");
          onClose();
        }}
      />

      {/* Start Production Flow Drawer (requires >= 1 Factory & >= 1 Warehouse member) */}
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
              (prev: Awaited<ReturnType<typeof getDealProgressFlow>> | undefined) =>
                prev ? { ...prev, flow: res.flow } : prev,
              { revalidate: true }
            );
            // Update local team members immediately with newly assigned Factory/Warehouse members
            const userById = new Map(drawerUsers.map((u) => [u.id, u]));
            const addedUsersList: TeamMemberItem[] = selectedNewUserIds
              .map((uid) => userById.get(uid))
              .filter((u): u is StartFlowUserItem => Boolean(u))
              .map((u) => ({
                id: u.id,
                name: u.name,
                email: u.email,
                image: u.image,
                role: u.role || 'GENERAL',
                departments: (u.departments || []).map((d, idx) => ({
                  id: d.id || `dept-${idx}`,
                  name: d.name,
                })),
              }));
            if (addedUsersList.length > 0) {
              applyPusherMemberEvent({
                action: 'MEMBERS_ADDED',
                dealId: deal.id,
                users: addedUsersList,
              });
            }
            void mutate(
              (key) => Array.isArray(key) && key[0] === 'pipeline-deals',
              (deals: OpportunityWithRelations[] | undefined) =>
                deals?.map((d) =>
                  d.id === deal.id
                    ? {
                        ...d,
                        teamMembers: res.teamMembers,
                        progressBoardBucket: res.summary.progressBoardBucket,
                        progressCurrentStepTitle: res.summary.progressCurrentStepTitle,
                        progressCompletedSteps: res.summary.progressCompletedSteps,
                        progressTotalSteps: res.summary.progressTotalSteps,
                        progressSlaDueAt: res.summary.progressSlaDueAt
                          ? new Date(res.summary.progressSlaDueAt)
                          : null,
                        progressFlow: {
                          id: res.flow.id,
                          status: 'ACTIVE',
                          steps: res.flow.steps.map((s) => ({
                            order: s.order,
                            code: s.code,
                            title: s.title,
                            status: s.status as "LOCKED" | "ACTIVE" | "PENDING" | "COMPLETED" | "SKIPPED",
                            isOptional: s.isOptional,
                            slaDueAt: s.slaDueAt ? new Date(s.slaDueAt) : null,
                            completedAt: s.completedAt ? new Date(s.completedAt) : null,
                            dataJson:
                              s.code === "WAREHOUSE_PLAN"
                                ? { codeName: s.data?.codeName ?? null }
                                : null,
                            ownerDepartment: s.ownerDepartmentId
                              ? { id: s.ownerDepartmentId, name: s.ownerDepartmentName || '' }
                              : null,
                          })),
                        },
                      }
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

      {/* Invite Members Drawer (Multi-select) */}
      <MemberSelectDrawer
        isOpen={showInviteDrawer}
        onClose={() => setShowInviteDrawer(false)}
        title="Invite Team Members"
        subtitle="Select department or individual members to add to this card."
        mode="multiple"
        dealId={deal.id}
        currentOwnerId={deal.ownerId}
        excludeUserIds={[deal.ownerId, ...(localTeamMembers?.map(tm => tm.id) || [])]}
        onConfirmMultiple={async (selectedIds, drawerUsers) => {
          await handleAddMembers(selectedIds, (drawerUsers || []) as unknown as TeamMemberItem[]);
          setShowInviteDrawer(false);
        }}
        isSubmitting={isAddingMembers}
      />

      {/* Transfer Ownership Drawer (Single-select) */}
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

      {/* AI Rewriter Modal */}
      <RewriteCommentModal
        isOpen={showRewriteModal}
        onClose={() => setShowRewriteModal(false)}
        dealId={deal.id}
        dealTopic={deal.topic}
        isAdmin={isAdmin}
        onPostSuccess={(persistedLog) => {
          setActiveTab('activity');
          void loadActivityLogs();
          if (persistedLog) {
            void mutate(
              (key) => Array.isArray(key) && key[0] === 'pipeline-deals',
              (currentData: OpportunityWithRelations[] | undefined) => {
                if (!currentData) return currentData;
                return currentData.map((opp) => {
                  if (opp.id !== deal.id) return opp;
                  const nextDueDate =
                    opp.dueDate && isDueDateFulfilled(opp.dueDate, persistedLog.createdAt)
                      ? null
                      : opp.dueDate;
                  return {
                    ...opp,
                    dueDate: nextDueDate,
                    activityLogs: [persistedLog, ...(opp.activityLogs || [])],
                  };
                });
              },
              { revalidate: false }
            );
          }
          void mutate((key) => Array.isArray(key) && key[0] === 'dashboard:leaderboard');
        }}
      />
    </>
  );
}
