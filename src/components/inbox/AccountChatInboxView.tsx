"use client";

import React, { useMemo, useRef, useState } from "react";
import Image from "next/image";
import useSWR, { useSWRConfig } from "swr";
import {
  ExternalLink,
  FileText,
  Image as ImageIcon,
  Loader2,
  Mic,
  Plus,
  RefreshCw,
  Unlink,
} from "lucide-react";
import {
  connectAccountLineGroupAction,
  connectAccountWhatsAppAction,
  disconnectAccountChatThreadAction,
  extractAccountLineMessageOcrAction,
  sendAccountChatReplyAction,
} from "@/lib/actions/account-inbox";
import { GeminiIcon } from "@/components/ui/GeminiIcon";
import { DrawerChatDock } from "@/components/ui/DrawerChatDock";
import { ScrollableOverviewViewport } from "@/components/ui/ScrollableOverviewViewport";
import { fetchAccountChatInboxGet } from "@/lib/pipeline-drawer-fetchers";
import { clearPipelineCardChannelAlert } from "@/lib/pipeline-board-alerts";
import {
  accountChatInboxKey,
  appendOptimisticChatMessage,
  buildWhatsAppDeepLink,
  computeWhatsAppReplyWindow,
  hasUnansweredCustomerMessage,
  reconcileSentChatMessage,
  type AccountChatInboxResponse,
  type AccountChatMessageDTO,
  type ChatInboxChannel,
} from "@/lib/inbox/account-inbox-core";
import {
  EditDealSubBar,
  type SubBarActionItem,
  type SubBarTab,
} from "@/components/pipeline/EditDealSubBar";
import { AccountChatConnectCard } from "@/components/inbox/AccountChatConnectCard";
import {
  ChatBubbleActionMenu,
  ChatBubbleTranslationBlock,
  shouldShowChatTranslateOption,
  useChatBubbleTranslations,
} from "@/components/inbox/ChatBubbleActionMenu";
import {
  ChatBubbleMediaBlock,
  ChatBubbleQuotedReplyCard,
  stripLeadingFileTag,
  WhatsAppComposerBanner,
} from "@/components/inbox/ChatBubbleMediaBlock";
import { renderCommentText } from "@/components/ui/HighlightText";
import { matchesSmartSearch, prepareSmartSearchQuery } from "@/lib/smart-search";

export interface AccountChatInboxViewProps {
  channel: ChatInboxChannel;
  companyId: string | null | undefined;
  dealId?: string | null;
  accountName: string;
  isActive?: boolean;
  subBarTabs?: SubBarTab[];
  activeSubBarTab?: string;
  onSubBarTabChange?: (tabId: string) => void;
  subBarCustomActionSlot?: React.ReactNode;
  extraSubBarActions?: SubBarActionItem[];
  topOverview?: React.ReactNode;
  hideConnectAction?: boolean;
  dockPortalId?: string;
  toast: (options: {
    title: string;
    description?: string;
    type?: "success" | "error" | "warning" | "info";
  }) => void;
}

function formatMessageTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);
}

function formatDayHeading(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const now = new Date();
  const sameDay = (a: Date, b: Date) =>
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate();
  if (sameDay(d, now)) return "Today";
  const yesterday = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  if (sameDay(d, yesterday)) return "Yesterday";
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(d);
}

function getDayKey(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

function renderMessageTypeBadge(msg: AccountChatMessageDTO) {
  if (msg.messageType === "IMAGE") {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] text-[#9AA0A6]">
        <ImageIcon className="w-3 h-3" />
        <span>Image</span>
      </span>
    );
  }
  if (msg.messageType === "AUDIO") {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] text-[#9AA0A6]">
        <Mic className="w-3 h-3" />
        <span>Voice note</span>
      </span>
    );
  }
  if (msg.messageType === "FILE") {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] text-[#9AA0A6]">
        <FileText className="w-3 h-3" />
        <span>Document</span>
      </span>
    );
  }
  return null;
}

export const AccountChatInboxView = React.memo(function AccountChatInboxView({
  channel,
  companyId,
  dealId = null,
  accountName,
  isActive = true,
  subBarTabs,
  activeSubBarTab,
  onSubBarTabChange,
  subBarCustomActionSlot,
  extraSubBarActions,
  topOverview,
  hideConnectAction = false,
  dockPortalId,
  toast,
}: AccountChatInboxViewProps) {
  const { mutate: globalMutate } = useSWRConfig();
  const swrKey = accountChatInboxKey(companyId, dealId, channel, isActive);
  const {
    data: response,
    isLoading,
    isValidating,
    mutate,
  } = useSWR<{
    success: boolean;
    data?: AccountChatInboxResponse;
    error?: string;
  }>(
    swrKey,
    () =>
      fetchAccountChatInboxGet({
        companyId: companyId || null,
        dealId: dealId || null,
        channel,
      }),
    {
      revalidateOnFocus: false,
      revalidateOnReconnect: false,
      dedupingInterval: 10_000,
    }
  );

  const inbox = response?.data;
  const threads = useMemo(() => inbox?.threads ?? [], [inbox?.threads]);
  const [selectedThreadId, setSelectedThreadId] = useState<string | null>(null);
  const [showConnectForm, setShowConnectForm] = useState(false);

  const [selectedLineGroupId, setSelectedLineGroupId] = useState("");
  const [isConnecting, setIsConnecting] = useState(false);
  const [isDisconnecting, setIsDisconnecting] = useState(false);

  const [draftText, setDraftText] = useState("");
  const [replyingTo, setReplyingTo] = useState<AccountChatMessageDTO | null>(null);
  const [isSending, setIsSending] = useState(false);
  const [isLoadingOlder, setIsLoadingOlder] = useState(false);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [sendError, setSendError] = useState<string | null>(null);
  const [extractingOcrId, setExtractingOcrId] = useState<string | null>(null);
  const composerInputRef = useRef<HTMLTextAreaElement | null>(null);
  const chatTranslations = useChatBubbleTranslations();

  const activeThread = useMemo(() => {
    if (threads.length === 0) return null;
    if (selectedThreadId) {
      const hit = threads.find((t) => t.id === selectedThreadId);
      if (hit) return hit;
    }
    return threads[0];
  }, [threads, selectedThreadId]);

  const activeMessages = useMemo(() => activeThread?.messages ?? [], [activeThread]);
  const preparedSearch = useMemo(() => prepareSmartSearchQuery(searchQuery), [searchQuery]);
  const visibleMessages = useMemo(() => {
    if (preparedSearch.tokens.length === 0) return activeMessages;
    return activeMessages.filter((m) =>
      matchesSmartSearch(
        [m.textContent, m.transcriptOrOcr, m.senderDisplayName, m.mediaFilename],
        preparedSearch
      )
    );
  }, [activeMessages, preparedSearch]);
  const [didUserSendMsg, setDidUserSendMsg] = useState(0);

  const waWindow = useMemo(
    () =>
      channel === "whatsapp"
        ? computeWhatsAppReplyWindow(activeThread?.lastCustomerMessageAt)
        : null,
    [channel, activeThread?.lastCustomerMessageAt]
  );

  const waDeepLink = useMemo(
    () =>
      channel === "whatsapp" && activeThread
        ? buildWhatsAppDeepLink(
            activeThread.phoneE164 || activeThread.externalThreadId,
            draftText
          )
        : null,
    [channel, activeThread, draftText]
  );

  const handleConnectWhatsAppCandidate = async (
    phone: string,
    label: string
  ) => {
    if (!phone.trim() || isConnecting) return;
    setIsConnecting(true);
    try {
      const res = await connectAccountWhatsAppAction({
        companyId: companyId || null,
        dealId: dealId || null,
        phone: phone.trim(),
        displayName: label.trim() || accountName,
      });
      if (!res.success) {
        toast({ title: "Cannot connect WhatsApp", description: res.error, type: "error" });
        return;
      }
      setShowConnectForm(false);
      if (res.data?.threadId) setSelectedThreadId(res.data.threadId);
      await mutate();
      void globalMutate((key) => Array.isArray(key) && key[0] === "deal-channel-summary");
      toast({
        title: "WhatsApp connected",
        description: "Synced at Account level. Incoming & outbound chats will stream here.",
        type: "success",
      });
    } finally {
      setIsConnecting(false);
    }
  };

  const handleConnectLineGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedLineGroupId || isConnecting) return;
    setIsConnecting(true);
    try {
      const res = await connectAccountLineGroupAction({
        threadId: selectedLineGroupId,
        companyId: companyId || null,
        dealId: dealId || null,
      });
      if (!res.success) {
        toast({ title: "Cannot connect LINE group", description: res.error, type: "error" });
        return;
      }
      setSelectedLineGroupId("");
      setShowConnectForm(false);
      if (res.data?.threadId) setSelectedThreadId(res.data.threadId);
      await mutate();
      toast({
        title: "LINE group connected",
        description: "Group messages and CRM replies will stay synced here.",
        type: "success",
      });
    } finally {
      setIsConnecting(false);
    }
  };

  const handleDisconnectActive = async () => {
    if (!activeThread || isDisconnecting) return;
    setIsDisconnecting(true);
    try {
      const res = await disconnectAccountChatThreadAction({
        threadId: activeThread.id,
        companyId: companyId || null,
        dealId: dealId || null,
      });
      if (!res.success) {
        toast({ title: "Failed to disconnect", description: res.error, type: "error" });
        return;
      }
      setSelectedThreadId(null);
      await mutate();
      toast({
        title: `${channel === "whatsapp" ? "WhatsApp" : "LINE"} disconnected`,
        type: "info",
      });
    } finally {
      setIsDisconnecting(false);
    }
  };

  const handleSend = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const text = draftText.trim();
    if (!text || !activeThread || isSending) return;

    const tempId = `optimistic-${Date.now()}`;
    const optimisticMsg: AccountChatMessageDTO = {
      id: tempId,
      threadId: activeThread.id,
      externalMessageId: tempId,
      direction: "OUTBOUND_CRM",
      senderType: "STAFF",
      senderDisplayName: "You",
      messageType: "TEXT",
      textContent: text,
      transcriptOrOcr: null,
      mediaMimeType: null,
      replyTo: replyingTo
        ? {
            externalMessageId: replyingTo.externalMessageId,
            senderDisplayName: replyingTo.senderDisplayName,
            messageType: replyingTo.messageType,
            textContent: replyingTo.textContent,
          }
        : null,
      occurredAt: new Date().toISOString(),
      isOptimistic: true,
    };

    const prevSnapshot = response;
    const activeReplyTarget = replyingTo;
    setDraftText("");
    setReplyingTo(null);
    setSendError(null);
    setIsSending(true);
    setDidUserSendMsg((c) => c + 1);

    void mutate(
      (curr) =>
        curr?.data
          ? {
              ...curr,
              data: appendOptimisticChatMessage(curr.data, activeThread.id, optimisticMsg),
            }
          : curr,
      false
    );

    try {
      const res = await sendAccountChatReplyAction({
        threadId: activeThread.id,
        companyId: companyId || null,
        dealId: dealId || null,
        text,
        replyToExternalMessageId: activeReplyTarget?.externalMessageId ?? null,
      });

      if (!res.success || !res.data) {
        void mutate(prevSnapshot, false);
        setDraftText(text);
        if (activeReplyTarget) setReplyingTo(activeReplyTarget);
        const errMsg = res.error || "Please try again.";
        setSendError(errMsg);
        toast({
          title: channel === "whatsapp" ? "WhatsApp send failed" : "LINE send failed",
          description: errMsg,
          type: "error",
        });
        return;
      }

      const persisted: AccountChatMessageDTO = activeReplyTarget && !res.data.replyTo
        ? {
            ...res.data,
            replyTo: {
              externalMessageId: activeReplyTarget.externalMessageId,
              senderDisplayName: activeReplyTarget.senderDisplayName,
              messageType: activeReplyTarget.messageType,
              textContent: activeReplyTarget.textContent,
            },
          }
        : res.data;
      void mutate(
        (curr) =>
          curr?.data
            ? {
                ...curr,
                data: reconcileSentChatMessage(curr.data, activeThread.id, tempId, persisted),
              }
            : curr,
        false
      );
      void globalMutate((key) => Array.isArray(key) && key[0] === "deal-channel-summary");
      clearPipelineCardChannelAlert(globalMutate, channel, companyId, dealId);
    } catch (err) {
      void mutate(prevSnapshot, false);
      setDraftText(text);
      if (activeReplyTarget) setReplyingTo(activeReplyTarget);
      const errMsg = err instanceof Error ? err.message : "Network error";
      setSendError(errMsg);
      toast({
        title: "Failed to send message",
        description: errMsg,
        type: "error",
      });
    } finally {
      setIsSending(false);
    }
  };

  const iconSrc = channel === "whatsapp" ? "/whatsapp-icon.svg" : "/line-icon.svg";
  const channelLabel = channel === "whatsapp" ? "WhatsApp" : "LINE";

  const lineGroupOptions = (inbox?.availableLineGroups ?? []).map((g) => ({
    value: g.id,
    label: `${g.displayName}${g.pinnedOpportunityTopic ? ` (${g.pinnedOpportunityTopic})` : ""}`,
  }));

  const handleManualRefresh = () => {
    void mutate(
      () =>
        fetchAccountChatInboxGet({
          companyId: companyId || null,
          dealId: dealId || null,
          channel,
          forceSync: channel === "whatsapp",
        }),
      { revalidate: false }
    ).then(() => {
      void globalMutate((key) => Array.isArray(key) && key[0] === "deal-channel-summary");
    });
  };

  const handleLoadOlderMessages = async () => {
    if (!activeThread || isLoadingOlder || activeMessages.length === 0) return;
    const oldestIso = activeMessages[0]?.occurredAt;
    if (!oldestIso) return;
    setIsLoadingOlder(true);
    try {
      const olderRes = await fetchAccountChatInboxGet({
        companyId: companyId || null,
        dealId: dealId || null,
        channel,
        threadId: activeThread.id,
        beforeOccurredAt: oldestIso,
        limit: 80,
      });
      const olderThread = olderRes.data?.threads.find((t) => t.id === activeThread.id);
      if (!olderRes.success || !olderThread) return;
      void mutate(
        (curr) => {
          if (!curr?.data) return curr;
          return {
            ...curr,
            data: {
              ...curr.data,
              threads: curr.data.threads.map((t) => {
                if (t.id !== activeThread.id) return t;
                const seen = new Set(t.messages.map((m) => m.id));
                const freshOlder = olderThread.messages.filter((m) => !seen.has(m.id));
                return {
                  ...t,
                  hasMoreOlder: Boolean(olderThread.hasMoreOlder),
                  totalMessagesCount: olderThread.totalMessagesCount ?? t.totalMessagesCount,
                  messages: [...freshOlder, ...t.messages],
                };
              }),
            },
          };
        },
        false
      );
    } finally {
      setIsLoadingOlder(false);
    }
  };

  const subBarActions: SubBarActionItem[] = [
    ...(extraSubBarActions ?? []),
    {
      id: "refresh",
      label: isValidating ? "Refreshing..." : `Refresh ${channelLabel}`,
      icon: RefreshCw,
      loading: isValidating,
      onClick: handleManualRefresh,
    },
    ...(!hideConnectAction
      ? [
          {
            id: "connect",
            label: channel === "whatsapp" ? "Add WhatsApp Number" : "Connect LINE Group",
            icon: Plus,
            onClick: () => setShowConnectForm((v) => !v),
          },
        ]
      : []),
  ];
  if (activeThread && !hideConnectAction) {
    subBarActions.push({
      id: "disconnect",
      label: isDisconnecting ? "Disconnecting..." : `Disconnect ${activeThread.displayName}`,
      icon: Unlink,
      variant: "danger",
      loading: isDisconnecting,
      onClick: () => void handleDisconnectActive(),
    });
  }

  const handleExtractLineOcr = async (msg: AccountChatMessageDTO) => {
    if (extractingOcrId || !activeThread) return;
    setExtractingOcrId(msg.id);
    try {
      const res = await extractAccountLineMessageOcrAction({
        messageId: msg.id,
        companyId: companyId || null,
        dealId: dealId || null,
      });
      if (!res.success || !res.data?.transcriptOrOcr) {
        toast({
          title: "Could not extract text",
          description: res.error || "Unable to read this media.",
          type: "warning",
        });
        return;
      }
      const extractedText = res.data.transcriptOrOcr;
      void mutate(
        (curr) => {
          if (!curr?.data) return curr;
          return {
            ...curr,
            data: {
              ...curr.data,
              threads: curr.data.threads.map((t) =>
                t.id === activeThread.id
                  ? {
                      ...t,
                      messages: t.messages.map((m) =>
                        m.id === msg.id ? { ...m, transcriptOrOcr: extractedText } : m
                      ),
                    }
                  : t
              ),
            },
          };
        },
        false
      );
      toast({ title: "Text extracted", description: "Saved for AI & team reading.", type: "success" });
    } finally {
      setExtractingOcrId(null);
    }
  };

  const renderConnectCard = (inlineDismiss: boolean) => (
    <AccountChatConnectCard
      channel={channel}
      iconSrc={iconSrc}
      channelLabel={channelLabel}
      inlineDismiss={inlineDismiss}
      onDismiss={() => setShowConnectForm(false)}
      unconnectedPhones={(inbox?.accountPhones ?? []).filter((p) => !p.connected)}
      lineGroupOptions={lineGroupOptions}
      selectedLineGroupId={selectedLineGroupId}
      onChangeSelectedLineGroupId={setSelectedLineGroupId}
      botBasicId={inbox?.botBasicId}
      isConnecting={isConnecting}
      onConnectWhatsAppCandidate={(phone, label) =>
        void handleConnectWhatsAppCandidate(phone, label)
      }
      onConnectLineGroup={handleConnectLineGroup}
    />
  );

  return (
    <div className="flex flex-col flex-1 min-h-0">
      {/* Single Standardized EditDealSubBar (Matches Activity 100%) */}
      <EditDealSubBar
        tabs={subBarTabs}
        activeTab={activeSubBarTab}
        onTabChange={onSubBarTabChange}
        search={
          activeThread
            ? {
                isActive: isSearchOpen,
                query: searchQuery,
                placeholder:
                  channel === "whatsapp" ? "Search WhatsApp..." : "Search LINE...",
                onToggle: () => setIsSearchOpen((v) => !v),
                onChange: setSearchQuery,
                onClear: () => setSearchQuery(""),
              }
            : undefined
        }
        customActionSlot={subBarCustomActionSlot}
        actions={subBarActions}
      />

      {/* Chat-First Split Canvas (docked fixed-height AI Overview on top, unobstructed chat below) */}
      <ScrollableOverviewViewport
        topOverview={topOverview}
        scrollClassName="flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-4 py-3.5 custom-scrollbar"
        contentClassName="flex flex-col gap-3 min-w-0"
        initialScrollToBottom={true}
        preserveScrollOnPrepend={true}
        contentLength={activeMessages.length}
        scrollToBottomTrigger={didUserSendMsg}
        warpBottomLabel="Jump to latest message"
        resetKey={`${companyId || dealId || ""}:${channel}:${activeThread?.id || ""}`}
      >
        {/* Compact Thread Switcher & Status Pills (/radar Hairline Strip) */}
        {threads.length > 0 && (
          <div className="flex items-center justify-between gap-2 flex-wrap pb-2.5 border-b border-[#3A3B3C]/60">
            <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
              {threads.map((t) => {
                const active = activeThread?.id === t.id;
                const unread = hasUnansweredCustomerMessage(t);
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => {
                      setSelectedThreadId(t.id);
                      setReplyingTo(null);
                    }}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11.5px] font-medium transition-colors cursor-pointer ${
                      active
                        ? "bg-[#303235] text-slate-100"
                        : "bg-transparent text-slate-400 hover:text-slate-100 hover:bg-white/[0.04]"
                    }`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                        unread ? "bg-[#C7F33C]" : "bg-emerald-400/75"
                      }`}
                    />
                    <span className="truncate max-w-[180px]">{t.displayName}</span>
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {channel === "whatsapp" && waWindow && activeThread && (
                <>
                  <span
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-medium ${
                      waWindow.status === "OPEN"
                        ? "bg-emerald-500/12 text-emerald-300"
                        : "bg-amber-500/12 text-amber-300"
                    }`}
                  >
                    {waWindow.status === "OPEN"
                      ? `24h open · ${waWindow.hoursRemaining}h${waWindow.minutesRemaining > 0 && waWindow.hoursRemaining < 2 ? ` ${waWindow.minutesRemaining}m` : ""}`
                      : "Outside 24h"}
                  </span>
                  {waDeepLink && (
                    <a
                      href={waDeepLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full border border-[#4E4F50] hover:bg-[#3A3B3C] text-[10.5px] font-medium text-slate-200 transition-colors"
                      title="Open chat in WhatsApp"
                    >
                      <span>Open WA</span>
                      <ExternalLink className="w-2.5 h-2.5" />
                    </a>
                  )}
                </>
              )}
            </div>
          </div>
        )}

        {showConnectForm && threads.length > 0 && renderConnectCard(true)}

        {isLoading && !inbox ? (
          <div className="space-y-3 pt-2">
            {[1, 2, 3].map((i) => (
              <div
                key={i}
                className={`flex ${i % 2 === 0 ? "justify-end" : "justify-start"}`}
              >
                <div className="h-12 w-56 rounded-2xl bg-[#1F2023] animate-pulse" />
              </div>
            ))}
          </div>
        ) : response && !response.success ? (
          <div className="rounded-2xl bg-rose-950/25 p-4 text-xs text-rose-200">
            {response.error || `Unable to load ${channelLabel} inbox.`}
          </div>
        ) : threads.length === 0 ? (
          renderConnectCard(false)
        ) : activeMessages.length === 0 ? (
          <div className="py-10 text-center space-y-3 text-slate-200">
            <div className="w-8 h-8 rounded-full bg-[#3A3B3C]/60 mx-auto flex items-center justify-center">
              <Image src={iconSrc} alt={channelLabel} width={15} height={15} unoptimized />
            </div>
            <div className="space-y-1">
              <p className="text-[13px] font-medium text-slate-100">Connected to {activeThread?.displayName}</p>
              <p className="text-[12px] text-slate-400 max-w-xs mx-auto leading-relaxed">
                {channel === "whatsapp"
                  ? "No synced messages yet. New chats from the customer or your WhatsApp Business app will stream here automatically."
                  : "No messages captured from this LINE group yet. New messages will stream here automatically (read-only)."}
              </p>
            </div>
            {waDeepLink && (
              <div className="pt-0.5">
                <a
                  href={waDeepLink}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-[#C7F33C]/12 border border-[#C7F33C]/25 hover:bg-[#C7F33C]/20 text-[#C7F33C] text-xs font-medium transition-colors"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Start Chat in WhatsApp</span>
                </a>
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-2.5">
            {activeThread?.hasMoreOlder && (
              <div className="flex justify-center pb-1">
                <button
                  type="button"
                  disabled={isLoadingOlder}
                  onClick={() => void handleLoadOlderMessages()}
                  className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#1F2023] border border-[#3A3B3C] hover:border-[#4E4F50] hover:bg-[#2A2C2F] text-[11.5px] font-medium text-slate-300 transition-colors cursor-pointer disabled:opacity-50"
                >
                  {isLoadingOlder && <Loader2 className="w-3 h-3 animate-spin text-[#C7F33C]" />}
                  <span>
                    {isLoadingOlder
                      ? "Loading older messages..."
                      : `Load older messages${
                          activeThread.totalMessagesCount
                            ? ` (${Math.max(0, activeThread.totalMessagesCount - activeMessages.length)} more)`
                            : ""
                        }`}
                  </span>
                </button>
              </div>
            )}
            {visibleMessages.length === 0 && searchQuery.trim() ? (
              <div className="py-10 text-center space-y-2 text-xs text-slate-400">
                <p>No messages matching &quot;{searchQuery.trim()}&quot; in loaded history.</p>
                {activeThread?.hasMoreOlder && (
                  <button
                    type="button"
                    disabled={isLoadingOlder}
                    onClick={() => void handleLoadOlderMessages()}
                    className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#1F2023] border border-[#3A3B3C] hover:border-[#4E4F50] text-[11.5px] font-medium text-[#C7F33C] cursor-pointer disabled:opacity-50"
                  >
                    {isLoadingOlder && <Loader2 className="w-3 h-3 animate-spin" />}
                    <span>Load older messages to search further back</span>
                  </button>
                )}
              </div>
            ) : (
              visibleMessages.map((msg, idx) => {
              const isLatest = idx === visibleMessages.length - 1;
              const prev = idx > 0 ? visibleMessages[idx - 1] : null;
              const showDateDivider =
                !prev || getDayKey(prev.occurredAt) !== getDayKey(msg.occurredAt);
              const isStaff = msg.senderType === "STAFF";
              const typeBadge = renderMessageTypeBadge(msg);
              const body = msg.textContent?.trim() || "";
              const ocr = msg.transcriptOrOcr?.trim() || "";
              const copyText = body || ocr;
              const isTranslatedVisible = Boolean(chatTranslations.visibleById[msg.id]);
              const isTranslating = Boolean(chatTranslations.loadingById[msg.id]);

              return (
                <React.Fragment key={msg.id}>
                  {showDateDivider && (
                    <div className="flex items-center justify-center py-1">
                      <span className="px-2.5 py-0.5 rounded-full bg-[#1F2023] text-[10.5px] font-medium text-[#9AA0A6]">
                        {formatDayHeading(msg.occurredAt)}
                      </span>
                    </div>
                  )}

                  <div className={`flex flex-col ${isStaff ? "items-end" : "items-start"}`}>
                    <div
                      className={`group/bubble relative min-w-[156px] max-w-[84%] rounded-2xl px-4 py-2.5 space-y-1 ${
                        isStaff
                          ? "bg-[#2A331C] text-[#E8EAED] rounded-br-md"
                          : "bg-[#1F2023] text-[#E8EAED] rounded-bl-md"
                      } ${isLatest ? "border border-[#C7F33C]/80" : ""} ${
                        msg.isOptimistic ? "opacity-65" : ""
                      }`}
                    >
                      <ChatBubbleActionMenu
                        isStaff={isStaff}
                        openUpward={idx >= visibleMessages.length - 2 && visibleMessages.length > 2}
                        canReply={channel === "whatsapp" && !msg.isOptimistic}
                        canCopy={copyText.length > 0}
                        canTranslate={shouldShowChatTranslateOption(body)}
                        isTranslatedVisible={isTranslatedVisible}
                        isTranslating={isTranslating}
                        onReply={() => {
                          setReplyingTo(msg);
                          composerInputRef.current?.focus();
                        }}
                        onCopy={() => {
                          if (!copyText) return;
                          void navigator.clipboard.writeText(copyText).then(() => {
                            toast({ title: "Copied to clipboard", type: "success" });
                          });
                        }}
                        onToggleTranslate={() =>
                          void chatTranslations.toggleTranslate({
                            msgId: msg.id,
                            externalMessageId: msg.externalMessageId,
                            text: body,
                          })
                        }
                      />

                      <div className="flex items-center justify-between gap-3">
                        <span
                          className={`text-[11px] font-medium truncate ${
                            isStaff ? "text-[#C7F33C]" : "text-[#BDC1C6]"
                          }`}
                        >
                          {msg.senderDisplayName}
                        </span>
                        <span className="text-[10.5px] text-[#9AA0A6] tabular-nums shrink-0">
                          {msg.isOptimistic
                            ? "Sending..."
                            : formatMessageTime(msg.occurredAt)}
                        </span>
                      </div>

                      {msg.replyTo && (
                        <ChatBubbleQuotedReplyCard replyTo={msg.replyTo} isStaff={isStaff} />
                      )}

                      {!msg.hasMedia && typeBadge && <div>{typeBadge}</div>}

                      {msg.hasMedia && <ChatBubbleMediaBlock msg={msg} />}

                      {(() => {
                        const displayBody = msg.hasMedia ? stripLeadingFileTag(body) : body;
                        return displayBody ? (
                          <p className="text-[13px] leading-[1.6] whitespace-pre-wrap break-words text-[#E8EAED]">
                            {searchQuery.trim()
                              ? renderCommentText(displayBody, searchQuery)
                              : displayBody}
                          </p>
                        ) : null;
                      })()}

                      {(isTranslatedVisible || chatTranslations.errorById[msg.id]) && (
                        <ChatBubbleTranslationBlock
                          translatedText={
                            isTranslatedVisible ? chatTranslations.translatedById[msg.id] : undefined
                          }
                          error={chatTranslations.errorById[msg.id]}
                          onHide={() => chatTranslations.hideTranslation(msg.id)}
                        />
                      )}

                      {ocr ? (
                        <div className="mt-1.5 px-3 py-2 rounded-xl bg-[#18191B] text-[11.5px] text-slate-300 whitespace-pre-wrap break-words">
                          <span className="text-[10px] uppercase tracking-wider text-slate-400 block mb-0.5">
                            AI Transcript / OCR
                          </span>
                          {ocr}
                        </div>
                      ) : (
                        channel === "line" &&
                        !msg.isOptimistic &&
                        (msg.messageType === "IMAGE" ||
                          msg.messageType === "AUDIO" ||
                          (msg.messageType === "FILE" &&
                            (msg.textContent || "").toLowerCase().includes(".pdf"))) && (
                          <div className="pt-1">
                            <button
                              type="button"
                              disabled={extractingOcrId === msg.id}
                              onClick={() => void handleExtractLineOcr(msg)}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#C7F33C]/12 border border-[#C7F33C]/25 hover:bg-[#C7F33C]/20 text-[11px] font-medium text-[#C7F33C] transition-colors cursor-pointer disabled:opacity-50"
                            >
                              {extractingOcrId === msg.id ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : (
                                <GeminiIcon className="w-3 h-3" />
                              )}
                              <span>
                                {extractingOcrId === msg.id
                                  ? "Extracting..."
                                  : "Extract text (AI OCR)"}
                              </span>
                            </button>
                          </div>
                        )
                      )}

                      {isStaff && !msg.isOptimistic && (
                        <div className="flex justify-end">
                          <span className="text-[10px] text-[#9AA0A6]">
                            {msg.direction === "OUTBOUND_CRM"
                              ? "Sent from CRM"
                              : channel === "whatsapp"
                                ? "WhatsApp Phone"
                                : "LINE"}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                </React.Fragment>
              );
            })
            )}
          </div>
        )}
      </ScrollableOverviewViewport>

      {/* Activity-Matched Bottom Chat Dock: Read-Only Strip on LINE, Interactive Composer on WhatsApp */}
      {activeThread && channel === "line" && (
        <DrawerChatDock
          dockPortalId={dockPortalId}
          readOnly
          readOnlyText="Read-only (AI Listening) · Reply in LINE app to save Push quota"
        />
      )}

      {activeThread && channel === "whatsapp" && (
        <DrawerChatDock
          dockPortalId={dockPortalId}
          inputRef={composerInputRef}
          value={draftText}
          onChange={(val) => {
            setDraftText(val);
            if (sendError) setSendError(null);
          }}
          onSubmit={() => void handleSend()}
          disabled={!inbox?.transportConfigured}
          isSending={isSending}
          placeholder={`Message ${activeThread.displayName} on WhatsApp...`}
          sendTitle="Send via WhatsApp (Enter)"
          sendAriaLabel="Send via WhatsApp"
          topBanner={
            <WhatsAppComposerBanner
              replyingTo={replyingTo}
              onCancelReply={() => setReplyingTo(null)}
              sendError={sendError}
              onDismissError={() => setSendError(null)}
              transportConfigured={Boolean(inbox?.transportConfigured)}
              waWindow={waWindow}
              waDeepLink={waDeepLink}
            />
          }
        />
      )}
    </div>
  );
});
