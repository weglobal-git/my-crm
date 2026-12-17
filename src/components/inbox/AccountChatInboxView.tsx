"use client";

import React, { useMemo, useState } from "react";
import Image from "next/image";
import useSWR, { useSWRConfig } from "swr";
import {
  AlertCircle,
  Check,
  ExternalLink,
  FileText,
  Image as ImageIcon,
  Loader2,
  Mic,
  Plus,
  RefreshCw,
  Unlink,
  X,
} from "lucide-react";
import {
  connectAccountLineGroupAction,
  connectAccountWhatsAppAction,
  disconnectAccountChatThreadAction,
  extractAccountLineMessageOcrAction,
  sendAccountChatReplyAction,
} from "@/lib/actions/account-inbox";
import { GeminiIcon } from "@/components/ui/GeminiIcon";
import {
  DrawerChatDock,
  DRAWER_CHAT_PILL_BUTTON_CLASS,
} from "@/components/ui/DrawerChatDock";
import { ScrollableOverviewViewport } from "@/components/ui/ScrollableOverviewViewport";
import { fetchAccountChatInboxGet } from "@/lib/pipeline-drawer-fetchers";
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
import { FlatSelect } from "@/components/ui/FormControls";
import {
  EditDealSubBar,
  type SubBarActionItem,
  type SubBarTab,
} from "@/components/pipeline/EditDealSubBar";

export interface ChatHelpMeReplyContext {
  channel: ChatInboxChannel;
  threadId: string;
  threadName: string;
  phoneE164?: string | null;
  recentMessagesSummary: string;
  isWithin24hWindow?: boolean;
}

export interface AccountChatInboxViewProps {
  channel: ChatInboxChannel;
  companyId: string | null | undefined;
  dealId?: string | null;
  accountName: string;
  isActive?: boolean;
  subBarTabs?: SubBarTab[];
  activeSubBarTab?: string;
  onSubBarTabChange?: (tabId: string) => void;
  onHelpMeReply?: (context: ChatHelpMeReplyContext) => void;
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
  onHelpMeReply,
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
  const [isSending, setIsSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [extractingOcrId, setExtractingOcrId] = useState<string | null>(null);

  const activeThread = useMemo(() => {
    if (threads.length === 0) return null;
    if (selectedThreadId) {
      const hit = threads.find((t) => t.id === selectedThreadId);
      if (hit) return hit;
    }
    return threads[0];
  }, [threads, selectedThreadId]);

  const activeMessages = useMemo(() => activeThread?.messages ?? [], [activeThread]);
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
      occurredAt: new Date().toISOString(),
      isOptimistic: true,
    };

    const prevSnapshot = response;
    setDraftText("");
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
      });

      if (!res.success || !res.data) {
        void mutate(prevSnapshot, false);
        setDraftText(text);
        const errMsg = res.error || "Please try again.";
        setSendError(errMsg);
        toast({
          title: channel === "whatsapp" ? "WhatsApp send failed" : "LINE send failed",
          description: errMsg,
          type: "error",
        });
        return;
      }

      const persisted = res.data;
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
    } catch (err) {
      void mutate(prevSnapshot, false);
      setDraftText(text);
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

  const subBarActions: SubBarActionItem[] = [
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

  const triggerHelpMeReply = () => {
    if (!onHelpMeReply || !activeThread) return;
    const recentSummary = activeMessages
      .slice(-8)
      .map((m) => {
        const who = m.senderType === "STAFF" ? "Staff" : m.senderDisplayName || "Customer";
        const content = [m.textContent, m.transcriptOrOcr ? `(OCR: ${m.transcriptOrOcr})` : ""]
          .filter(Boolean)
          .join(" ")
          .slice(0, 220);
        return `${who}: ${content || `[${m.messageType}]`}`;
      })
      .join("\n");

    onHelpMeReply({
      channel,
      threadId: activeThread.id,
      threadName: activeThread.displayName,
      phoneE164: activeThread.phoneE164,
      recentMessagesSummary: recentSummary,
      isWithin24hWindow: waWindow ? waWindow.status === "OPEN" : undefined,
    });
  };

  const renderConnectCard = (inlineDismiss: boolean) => {
    const unconnectedPhones = (inbox?.accountPhones ?? []).filter((p) => !p.connected);
    return (
      <form
        onSubmit={channel === "line" ? handleConnectLineGroup : (e) => e.preventDefault()}
        className={`${
          inlineDismiss ? "pb-3.5 border-b border-[#3A3B3C]/60" : "py-4"
        } space-y-3.5 text-slate-100`}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-2">
              <Image src={iconSrc} alt={channelLabel} width={15} height={15} unoptimized />
              <span className="text-[13px] font-semibold text-slate-100">
                {channel === "whatsapp" ? "Connect WhatsApp" : "Connect LINE Group"}
              </span>
            </div>
            <p className="text-[12px] text-slate-400 leading-relaxed">
              {channel === "whatsapp"
                ? "Select a phone number saved on the Account tab (Profile or People) to sync WhatsApp chats."
                : `Invite ${inbox?.botBasicId || "@694nilze"} to a customer group for read-only AI listening (0 Push credit).`}
            </p>
          </div>
          {inlineDismiss && (
            <button
              type="button"
              onClick={() => setShowConnectForm(false)}
              className="p-1 rounded-full text-slate-400 hover:text-slate-100 hover:bg-[#3A3B3C] cursor-pointer shrink-0"
              aria-label="Close connect form"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {channel === "whatsapp" ? (
          <div className="space-y-2">
            {unconnectedPhones.length === 0 ? (
              <p className="text-[12px] text-slate-400 leading-relaxed py-2 border-y border-[#3A3B3C]/60">
                No unconnected phone numbers found on the Account tab. Add or edit customer numbers in{" "}
                <span className="text-slate-200 font-medium">Account &gt; Profile</span> or{" "}
                <span className="text-slate-200 font-medium">People</span> first.
              </p>
            ) : (
              <div className="divide-y divide-[#3A3B3C]/60 border-y border-[#3A3B3C]/60">
                {unconnectedPhones.map((item) => (
                  <div
                    key={item.phoneE164}
                    className="py-2.5 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-slate-100 truncate">
                        {item.label}
                        <span className="ml-1.5 text-[10px] font-normal text-slate-500">
                          {item.source === "CONTACT" ? "People" : "Account"}
                        </span>
                      </p>
                      <p className="text-[11px] font-mono text-slate-400">{item.phoneE164}</p>
                    </div>
                    <button
                      type="button"
                      disabled={isConnecting}
                      onClick={() =>
                        void handleConnectWhatsAppCandidate(item.phoneE164, item.label)
                      }
                      className="px-3.5 py-1.5 rounded-full bg-[#C7F33C] hover:bg-[#b5dc35] text-black text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-40 shrink-0"
                    >
                      {isConnecting ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <Check className="w-3 h-3" />
                      )}
                      <span>Connect</span>
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-3">
            {lineGroupOptions.length === 0 ? (
              <p className="text-[12px] text-slate-400 leading-relaxed py-2 border-y border-[#3A3B3C]/60">
                No LINE groups detected yet. Add{" "}
                <span className="font-mono font-medium text-slate-100">
                  {inbox?.botBasicId || "@694nilze"}
                </span>{" "}
                to the customer&apos;s LINE group, then refresh.
              </p>
            ) : (
              <>
                <FlatSelect
                  value={selectedLineGroupId}
                  onChange={setSelectedLineGroupId}
                  options={lineGroupOptions}
                  placeholder="Select a LINE group..."
                  ariaLabel="Select a LINE group"
                />
                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={isConnecting || !selectedLineGroupId}
                    className="px-4 py-1.5 rounded-full bg-[#C7F33C] hover:bg-[#b5dc35] text-black text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-40"
                  >
                    {isConnecting ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Check className="w-3.5 h-3.5" />
                    )}
                    <span>{isConnecting ? "Connecting..." : "Connect Group"}</span>
                  </button>
                </div>
              </>
            )}
          </div>
        )}
      </form>
    );
  };

  return (
    <div className="flex flex-col flex-1 min-h-0">
      {/* Single Standardized EditDealSubBar (Matches Activity 100%) */}
      <EditDealSubBar
        tabs={subBarTabs}
        activeTab={activeSubBarTab}
        onTabChange={onSubBarTabChange}
        actions={subBarActions}
      />

      {/* Chat-First Split Canvas (docked fixed-height AI Overview on top, unobstructed chat below) */}
      <ScrollableOverviewViewport
        topOverview={topOverview}
        scrollClassName="flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-4 py-3.5 custom-scrollbar"
        contentClassName="flex flex-col gap-3 min-w-0"
        initialScrollToBottom={true}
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
                    onClick={() => setSelectedThreadId(t.id)}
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
            {activeMessages.map((msg, idx) => {
              const isLatest = idx === activeMessages.length - 1;
              const prev = idx > 0 ? activeMessages[idx - 1] : null;
              const showDateDivider =
                !prev || getDayKey(prev.occurredAt) !== getDayKey(msg.occurredAt);
              const isStaff = msg.senderType === "STAFF";
              const typeBadge = renderMessageTypeBadge(msg);
              const body = msg.textContent?.trim() || "";
              const ocr = msg.transcriptOrOcr?.trim() || "";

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
                      className={`max-w-[84%] rounded-2xl px-4 py-2.5 space-y-1 ${
                        isStaff
                          ? "bg-[#2A331C] text-[#E8EAED] rounded-br-md"
                          : "bg-[#1F2023] text-[#E8EAED] rounded-bl-md"
                      } ${isLatest ? "border border-[#C7F33C]/80" : ""} ${
                        msg.isOptimistic ? "opacity-65" : ""
                      }`}
                    >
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

                      {typeBadge && <div>{typeBadge}</div>}

                      {body && (
                        <p className="text-[13px] leading-[1.6] whitespace-pre-wrap break-words text-[#E8EAED]">
                          {body}
                        </p>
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
            })}
          </div>
        )}
      </ScrollableOverviewViewport>

      {/* Activity-Matched Bottom Chat Dock: Read-Only Strip on LINE, Interactive Composer on WhatsApp */}
      {activeThread && channel === "line" && (
        <DrawerChatDock
          dockPortalId={dockPortalId}
          readOnly
          readOnlyText="Read-only (AI Listening) · Reply in LINE app to save Push quota"
          leftActions={
            onHelpMeReply && activeMessages.length > 0 ? (
              <button
                type="button"
                onClick={triggerHelpMeReply}
                className={DRAWER_CHAT_PILL_BUTTON_CLASS}
                title="Draft LINE reply with AI (copy-only)"
              >
                <GeminiIcon className="w-3 h-3 text-[#8AB4F8] shrink-0" />
                <span>AI Reply</span>
              </button>
            ) : undefined
          }
        />
      )}

      {activeThread && channel === "whatsapp" && (
        <DrawerChatDock
          dockPortalId={dockPortalId}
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
            sendError ? (
              <div className="flex items-center justify-between gap-2 px-1 text-[11.5px] text-rose-300">
                <div className="flex items-center gap-1.5 min-w-0">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate" title={sendError}>
                    {sendError}
                  </span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {waDeepLink && (
                    <a
                      href={waDeepLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[#C7F33C] font-medium hover:underline"
                    >
                      <span>Open WA</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() => setSendError(null)}
                    className="p-0.5 text-slate-400 hover:text-white cursor-pointer"
                    aria-label="Dismiss error"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              </div>
            ) : !inbox?.transportConfigured ? (
              <div className="flex items-center gap-2 px-1 text-[11.5px] text-amber-300">
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                <span>WhatsApp outbound credentials are not configured on this server.</span>
              </div>
            ) : waWindow && waWindow.status !== "OPEN" ? (
              <div className="flex items-center justify-between gap-2 px-1 text-[11.5px] text-slate-400">
                <span className="truncate">
                  Meta 24h window closed — click Open WA to send via WhatsApp app &amp; reopen.
                </span>
                {waDeepLink && (
                  <a
                    href={waDeepLink}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-[#C7F33C] font-medium shrink-0 hover:underline"
                  >
                    <span>Open WA</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>
            ) : undefined
          }
          leftActions={
            onHelpMeReply && activeMessages.length > 0 ? (
              <button
                type="button"
                onClick={triggerHelpMeReply}
                className={DRAWER_CHAT_PILL_BUTTON_CLASS}
                title="Draft WhatsApp reply with AI"
              >
                <GeminiIcon className="w-3 h-3 text-[#8AB4F8] shrink-0" />
                <span>AI Reply</span>
              </button>
            ) : undefined
          }
        />
      )}
    </div>
  );
});
