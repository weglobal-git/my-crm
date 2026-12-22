"use client";

import React, { useCallback, useRef, useState } from "react";
import { Check } from "lucide-react";
import type { OpportunityWithRelations } from "./KanbanCard";
import type { SubBarActionItem, SubBarTab } from "./EditDealSubBar";
import type { AiAdvisorLaunchRequest } from "./DealAiAdvisorDrawer";
import { AiOverviewTriggerButton } from "@/components/ui/AiOverviewTriggerButton";
import {
  AccountGmailInboxView,
  type ActiveGmailReplyContext,
} from "@/components/gmail/AccountGmailInboxView";
import { AccountChatInboxView } from "@/components/inbox/AccountChatInboxView";
import type {
  DealChannelSummaryDTO,
  InboxChannelTab,
} from "@/lib/inbox/account-inbox-core";
import type { AiOverviewSourceKind, DealAiOverviewDTO } from "@/lib/ai-agent/types";

function renderNumericBadge(count: number) {
  if (!count || count <= 0) return undefined;
  return (
    <span className="inline-flex items-center justify-center min-w-[16px] h-[16px] px-1 rounded-full bg-[#C7F33C] text-black text-[10px] font-bold leading-none tabular-nums">
      {count > 99 ? "99+" : count}
    </span>
  );
}

/**
 * Dynamic connected-only sub-tabs for the Activity workspace:
 * - Always renders Activity and System.
 * - Shows Gmail / WhatsApp / LINE ONLY when that channel is actually connected
 *   (or while actively selected), with numeric badges for unanswered inbound items.
 */
export function buildActivityWorkspaceSubTabs(params: {
  canShowInboxSubTabs: boolean;
  hasPendingAiPlan: boolean;
  channelSummary?: DealChannelSummaryDTO | null;
  activeTab?: string;
}): SubBarTab[] {
  const sum = params.channelSummary;
  const showGmail = Boolean(
    params.canShowInboxSubTabs && (sum?.gmail.connected || params.activeTab === "gmail")
  );
  const showWhatsApp = Boolean(
    params.canShowInboxSubTabs && (sum?.whatsapp.connected || params.activeTab === "whatsapp")
  );
  const showLine = Boolean(
    params.canShowInboxSubTabs && (sum?.line.connected || params.activeTab === "line")
  );

  return [
    {
      id: "activity",
      label: "Activity",
      badge: params.hasPendingAiPlan ? (
        <span className="w-1.5 h-1.5 rounded-full bg-rose-500 animate-pulse inline-block" />
      ) : undefined,
    },
    ...(showGmail
      ? [
          {
            id: "gmail",
            label: "Gmail",
            badge: renderNumericBadge(sum?.gmail.unreadCount ?? 0),
          },
        ]
      : []),
    ...(showWhatsApp
      ? [
          {
            id: "whatsapp",
            label: "WhatsApp",
            badge: renderNumericBadge(sum?.whatsapp.unreadCount ?? 0),
          },
        ]
      : []),
    ...(showLine
      ? [
          {
            id: "line",
            label: "LINE",
            badge: renderNumericBadge(sum?.line.unreadCount ?? 0),
          },
        ]
      : []),
  ];
}

export interface DealInboxTabProps {
  deal: OpportunityWithRelations;
  channel: InboxChannelTab;
  isOpen: boolean;
  canManageMailboxes: boolean;
  subBarTabs: SubBarTab[];
  activeSubBarTab: string;
  onSubBarTabChange: (tabId: string) => void;
  aiOverview?: DealAiOverviewDTO | null;
  isLoadingAiOverview?: boolean;
  channelSummary?: DealChannelSummaryDTO | null;
  onOpenChannelSettings?: () => void;
  canDecideAiPlan?: boolean;
  isAdvisorOpen?: boolean;
  advisorTurnCount?: number;
  onOpenAdvisor?: (req: Omit<AiAdvisorLaunchRequest, "id">) => void;
  onCloseAdvisor?: () => void;
  onRefreshAiOverview?: () => Promise<void>;
  onMarkAiHandled?: () => Promise<void>;
  onOverviewUpdated?: (next: DealAiOverviewDTO) => void;
  onSelectSource?: (source: AiOverviewSourceKind) => void;
  toast: (options: {
    title: string;
    description?: string;
    type?: "success" | "error" | "warning" | "info";
  }) => void;
}

export const DealInboxTab = React.memo(function DealInboxTab({
  deal,
  channel,
  isOpen,
  canManageMailboxes,
  subBarTabs,
  activeSubBarTab,
  onSubBarTabChange,
  aiOverview = null,
  isLoadingAiOverview = false,
  channelSummary = null,
  onOpenChannelSettings,
  canDecideAiPlan = false,
  isAdvisorOpen = false,
  advisorTurnCount = 0,
  onOpenAdvisor,
  onCloseAdvisor,
  onRefreshAiOverview,
  onMarkAiHandled,
  onOverviewUpdated,
  onSelectSource,
  toast,
}: DealInboxTabProps) {
  const companyId = deal.company?.id ?? null;
  const accountName =
    deal.company?.displayName || deal.company?.name || deal.topic;
  const activeGmailCtxRef = useRef<ActiveGmailReplyContext | null>(null);
  const [isMarkingHandled, setIsMarkingHandled] = useState(false);
  const handleActiveGmailContextChange = useCallback(
    (ctx: ActiveGmailReplyContext | null) => {
      activeGmailCtxRef.current = ctx;
    },
    []
  );
  const handleCollapseGmailOverview = useCallback(() => {
    // AI Overview now opens via sub-bar trigger button; no Row-2 banner to collapse
  }, []);

  void channelSummary;
  void onOpenChannelSettings;
  void onRefreshAiOverview;
  void onOverviewUpdated;
  void onSelectSource;

  const activeScopedOverview =
    aiOverview && (!aiOverview.scope || aiOverview.scope === channel) ? aiOverview : null;

  const subBarAiTrigger = onOpenAdvisor ? (
    <AiOverviewTriggerButton
      isLoading={isLoadingAiOverview}
      isActive={isAdvisorOpen}
      turnCount={advisorTurnCount}
      hasPendingAlert={Boolean(deal.hasPendingAiPlan)}
      summaryTooltip={activeScopedOverview?.highlightedPhrase ?? null}
      onClick={() => {
        if (isAdvisorOpen && onCloseAdvisor) {
          onCloseAdvisor();
          return;
        }
        onOpenAdvisor({
          mode: "resume",
          ...(channel === "gmail" && activeGmailCtxRef.current
            ? { emailContext: activeGmailCtxRef.current }
            : {}),
        });
      }}
    />
  ) : undefined;

  const extraSubBarActions: SubBarActionItem[] =
    deal.hasPendingAiPlan && canDecideAiPlan && onMarkAiHandled
      ? [
          {
            id: "mark-handled",
            label: isMarkingHandled ? "Marking handled..." : "Mark handled",
            icon: Check,
            variant: "success",
            loading: isMarkingHandled,
            onClick: () => {
              if (isMarkingHandled) return;
              setIsMarkingHandled(true);
              void onMarkAiHandled().finally(() => setIsMarkingHandled(false));
            },
          },
        ]
      : [];

  if (channel === "gmail") {
    return (
      <AccountGmailInboxView
        companyId={companyId}
        dealId={deal.id}
        accountName={accountName}
        isActive={isOpen}
        canManageMailboxes={canManageMailboxes}
        returnTo="/pipeline"
        subBarTabs={subBarTabs}
        activeSubBarTab={activeSubBarTab}
        onSubBarTabChange={onSubBarTabChange}
        subBarCustomActionSlot={subBarAiTrigger}
        extraSubBarActions={extraSubBarActions}
        onActiveEmailContextChange={handleActiveGmailContextChange}
        onRequestCollapseOverview={handleCollapseGmailOverview}
        dockPortalId="deal-panel-activity-dock"
        toast={toast}
      />
    );
  }

  return (
    <AccountChatInboxView
      key={channel}
      channel={channel}
      companyId={companyId}
      dealId={deal.id}
      accountName={accountName}
      isActive={isOpen}
      subBarTabs={subBarTabs}
      activeSubBarTab={activeSubBarTab}
      onSubBarTabChange={onSubBarTabChange}
      subBarCustomActionSlot={subBarAiTrigger}
      extraSubBarActions={extraSubBarActions}
      hideConnectAction={true}
      dockPortalId="deal-panel-activity-dock"
      toast={toast}
    />
  );
});
