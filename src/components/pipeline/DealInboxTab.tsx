"use client";

import React from "react";
import type { OpportunityWithRelations } from "./KanbanCard";
import type { SubBarTab } from "./EditDealSubBar";
import type { AiAdvisorLaunchRequest } from "./DealAiAdvisorDrawer";
import { DealAiOverviewCard } from "./DealAiOverviewCard";
import { AiOverviewEmptyCtaBar } from "@/components/ui/AiOverviewShell";
import {
  AccountGmailInboxView,
  type GmailHelpMeReplyContext,
} from "@/components/gmail/AccountGmailInboxView";
import {
  AccountChatInboxView,
  type ChatHelpMeReplyContext,
} from "@/components/inbox/AccountChatInboxView";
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
    { id: "system", label: "System" },
  ];
}

export function buildGmailHelpMeReplyLaunch(
  ctx: GmailHelpMeReplyContext,
  dealTopic: string
): Omit<AiAdvisorLaunchRequest, "id"> {
  const cleanSubject = ctx.subject.trim() || `Re: ${dealTopic}`;
  const bodySnippet = ctx.bodyText.trim().slice(0, 1400);
  return {
    mode: "ask",
    requestedActionType: "SEND_EXTERNAL_REPLY",
    displayLabel: `Help me reply to email: "${cleanSubject}"`,
    prompt: [
      `/reply Draft an email reply for THIS deal ("${dealTopic}") in response to this customer email.`,
      `Reply channel: EMAIL (Gmail)`,
      `Recipient (To): ${ctx.toEmail}`,
      `Subject: ${cleanSubject}`,
      `Mailbox slot: ${ctx.mailboxSlot}`,
      `Sender: ${ctx.senderName}`,
      `Latest email content:\n"""\n${bodySnippet}\n"""`,
      `Write a concise, professional B2B export reply matching our brand voice and pricing/product facts for THIS deal only (do not mix other deals). Return a SEND_EXTERNAL_REPLY draft action with channel="EMAIL".`,
    ].join("\n"),
    emailContext: {
      to: ctx.toEmail,
      subject: cleanSubject,
      mailboxSlot: ctx.mailboxSlot,
      threadId: ctx.threadId ?? null,
      inReplyTo: ctx.inReplyTo ?? null,
      references: ctx.references ?? null,
    },
  };
}

export function buildChatHelpMeReplyLaunch(
  ctx: ChatHelpMeReplyContext,
  dealTopic: string
): Omit<AiAdvisorLaunchRequest, "id"> {
  const isWa = ctx.channel === "whatsapp";
  const channelLabel = isWa ? "WhatsApp" : "LINE (copy-only)";
  const channelCode = isWa ? "WHATSAPP_COEX" : "LINE_GROUP";
  return {
    mode: "ask",
    requestedActionType: "SEND_EXTERNAL_REPLY",
    displayLabel: `Help me reply on ${channelLabel} (${ctx.threadName})`,
    prompt: [
      `/reply Draft a concise ${channelLabel} reply strictly for THIS deal ("${dealTopic}") based on the recent conversation below.`,
      `Reply channel: ${channelCode}${isWa && ctx.isWithin24hWindow === false ? " (Note: outside Meta 24h window — user will copy & send in WhatsApp app)" : ""}`,
      `Thread: ${ctx.threadName}${ctx.phoneE164 ? ` (${ctx.phoneE164})` : ""}`,
      `Recent messages:\n"""\n${ctx.recentMessagesSummary}\n"""`,
      `Focus strictly on THIS deal's topic ("${dealTopic}") and do not mix unrelated topics from other open cards. Return a SEND_EXTERNAL_REPLY draft action with channel="${channelCode}".`,
    ].join("\n"),
  };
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
  advisorTurnCount?: number;
  onOpenAdvisor?: (req: Omit<AiAdvisorLaunchRequest, "id">) => void;
  onRefreshAiOverview?: () => Promise<void>;
  onMarkAiHandled?: () => Promise<void>;
  onOverviewUpdated?: (next: DealAiOverviewDTO) => void;
  onSelectSource?: (source: AiOverviewSourceKind) => void;
  onHelpMeReplyGmail?: (ctx: GmailHelpMeReplyContext) => void;
  onHelpMeReplyChat?: (ctx: ChatHelpMeReplyContext) => void;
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
  advisorTurnCount = 0,
  onOpenAdvisor,
  onRefreshAiOverview,
  onMarkAiHandled,
  onOverviewUpdated,
  onSelectSource,
  onHelpMeReplyGmail,
  onHelpMeReplyChat,
  toast,
}: DealInboxTabProps) {
  const companyId = deal.company?.id ?? null;
  const accountName =
    deal.company?.displayName || deal.company?.name || deal.topic;

  const channelState =
    channel === "gmail"
      ? channelSummary?.gmail
      : channel === "whatsapp"
      ? channelSummary?.whatsapp
      : channelSummary?.line;
  const isChannelReadyForAi = Boolean(channelState?.connected && channelState?.hasMessages);
  const channelTitle =
    channel === "gmail" ? "Gmail" : channel === "whatsapp" ? "WhatsApp" : "LINE";

  const channelSetupCta = (() => {
    if (!channelState) return null;
    const notConnected = !channelState.connected;
    const btnLabel = notConnected ? `Connect ${channelTitle}` : "Manage Channels";
    return (
      <AiOverviewEmptyCtaBar
        scopeBadge={channelTitle}
        ctaLabel={onOpenChannelSettings ? btnLabel : undefined}
        onCtaClick={onOpenChannelSettings}
      />
    );
  })();

  const scopedOverviewNode =
    !isChannelReadyForAi && channelSummary
      ? channelSetupCta
      : (aiOverview || isLoadingAiOverview) && onRefreshAiOverview && onOverviewUpdated ? (
          <DealAiOverviewCard
            dealId={deal.id}
            companyId={companyId}
            companyName={accountName}
            scope={channel}
            overview={aiOverview}
            isLoading={isLoadingAiOverview}
            canDecide={canDecideAiPlan}
            hasPendingAiPlan={Boolean(deal.hasPendingAiPlan)}
            advisorTurnCount={advisorTurnCount}
            onOpenAdvisor={(req) => onOpenAdvisor?.(req)}
            onMarkHandled={onMarkAiHandled}
            onRefreshOverview={onRefreshAiOverview}
            onOverviewUpdated={onOverviewUpdated}
            onSelectSource={onSelectSource}
            toast={toast}
          />
        ) : null;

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
        onHelpMeReply={onHelpMeReplyGmail}
        topOverview={scopedOverviewNode}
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
      onHelpMeReply={onHelpMeReplyChat}
      topOverview={scopedOverviewNode}
      hideConnectAction={true}
      dockPortalId="deal-panel-activity-dock"
      toast={toast}
    />
  );
});
