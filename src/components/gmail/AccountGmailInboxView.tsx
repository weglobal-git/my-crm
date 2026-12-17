"use client";

import React, { useMemo, useRef, useState } from "react";
import Image from "next/image";
import useSWR, { useSWRConfig } from "swr";
import {
  ArrowLeft,
  Loader2,
  Plus,
  RefreshCw,
  Reply,
  ReplyAll,
  Settings2,
  SquarePen,
  Unlink,
  X,
} from "lucide-react";
import {
  disconnectAccountGmailMailboxAction,
  sendAccountGmailAction,
} from "@/lib/actions/account-gmail";
import { fetchAccountGmailHistoryGet } from "@/lib/pipeline-drawer-fetchers";
import {
  resolveAccountReplyDraftContext,
  type AccountGmailHistoryResponse,
  type AccountGmailMailboxStatus,
  type AccountGmailMessageDTO,
  type GmailMailboxSlot,
} from "@/lib/gmail/account-gmail-core";
import { parseEmailAddressList } from "@/lib/plan/core/gmail-helpers";
import { dealInboxKey } from "@/lib/pipeline-activity-cache";
import {
  EditDealSubBar,
  type SubBarActionItem,
  type SubBarTab,
} from "@/components/pipeline/EditDealSubBar";
import { GeminiIcon } from "@/components/ui/GeminiIcon";
import {
  DrawerChatDock,
  DRAWER_CHAT_ICON_BUTTON_CLASS,
  DRAWER_CHAT_PILL_BUTTON_CLASS,
} from "@/components/ui/DrawerChatDock";
import { ScrollableOverviewViewport } from "@/components/ui/ScrollableOverviewViewport";
import { AccountGmailComposerCard } from "./AccountGmailComposerCard";
import {
  AccountGmailThreadMessages,
  formatGmailCompactDate,
  parseGmailSenderDisplay,
  shortMailboxTag,
} from "./AccountGmailThreadMessages";

export interface GmailHelpMeReplyContext {
  subject: string;
  toEmail: string;
  senderName: string;
  snippet: string;
  bodyText: string;
  mailboxSlot: GmailMailboxSlot;
  threadId?: string | null;
  inReplyTo?: string | null;
  references?: string | null;
}

export interface AccountGmailInboxViewProps {
  companyId: string | null | undefined;
  dealId?: string | null;
  accountName: string;
  fallbackEmails?: string[];
  defaultRecipientEmail?: string | null;
  isActive?: boolean;
  canManageMailboxes?: boolean;
  returnTo?: string;
  subBarTabs?: SubBarTab[];
  activeSubBarTab?: string;
  onSubBarTabChange?: (tabId: string) => void;
  onHelpMeReply?: (context: GmailHelpMeReplyContext) => void;
  topOverview?: React.ReactNode;
  dockPortalId?: string;
  toast: (options: {
    title: string;
    description?: string;
    type?: "success" | "error" | "warning" | "info";
  }) => void;
}

function buildAuthHref(slot: GmailMailboxSlot, returnTo: string): string {
  return `/api/plan/gmail/auth?slot=${slot}&returnTo=${encodeURIComponent(returnTo)}`;
}

export const AccountGmailInboxView = React.memo(function AccountGmailInboxView({
  companyId,
  dealId = null,
  accountName,
  fallbackEmails = [],
  defaultRecipientEmail = null,
  isActive = true,
  canManageMailboxes = false,
  returnTo = "/pipeline",
  subBarTabs,
  activeSubBarTab,
  onSubBarTabChange,
  onHelpMeReply,
  topOverview,
  dockPortalId,
  toast,
}: AccountGmailInboxViewProps) {
  const { mutate: globalMutate } = useSWRConfig();
  const [searchQuery, setSearchQuery] = useState("");
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [showMailboxSettings, setShowMailboxSettings] = useState(false);
  const [disconnectingSlot, setDisconnectingSlot] = useState<GmailMailboxSlot | null>(null);
  const [quickReplyText, setQuickReplyText] = useState("");
  const [quickSendError, setQuickSendError] = useState<string | null>(null);

  const swrKey = dealInboxKey(companyId, "inbox", isActive, searchQuery);
  const {
    data: response,
    isLoading,
    isValidating,
    mutate: refreshHistory,
  } = useSWR<{
    success: boolean;
    data?: AccountGmailHistoryResponse;
    error?: string;
  }>(
    swrKey,
    () =>
      fetchAccountGmailHistoryGet({
        companyId: companyId!,
        dealId,
        keyword: searchQuery.trim() || null,
      }),
    {
      revalidateOnFocus: false,
      revalidateOnReconnect: false,
      dedupingInterval: 60_000,
    }
  );

  const handleManualRefresh = () => {
    if (!companyId) return;
    void refreshHistory(
      () =>
        fetchAccountGmailHistoryGet({
          companyId,
          dealId,
          keyword: searchQuery.trim() || null,
          forceRefresh: true,
        }),
      { revalidate: false }
    ).then(() => {
      void globalMutate((key) => Array.isArray(key) && key[0] === "deal-channel-summary");
    });
  };

  const history = response?.data;
  const mailboxes: AccountGmailMailboxStatus[] = useMemo(
    () => history?.mailboxes ?? [],
    [history?.mailboxes]
  );
  const connectedMailboxes = useMemo(
    () =>
      mailboxes
        .filter((m): m is AccountGmailMailboxStatus & { emailAddress: string } =>
          Boolean(m.connected && m.emailAddress)
        )
        .map((m) => ({ slot: m.slot, emailAddress: m.emailAddress })),
    [mailboxes]
  );
  const primaryMailbox = mailboxes.find((m) => m.slot === "primary");
  const secondaryMailbox = mailboxes.find((m) => m.slot === "secondary");

  const threads = useMemo(() => history?.threads ?? [], [history?.threads]);
  const [selectedThreadKey, setSelectedThreadKey] = useState<string | null>(null);
  const [viewingThread, setViewingThread] = useState(false);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const bottomAnchorRef = useRef<HTMLDivElement>(null);

  const activeThread = useMemo(() => {
    if (threads.length === 0) return null;
    if (selectedThreadKey) {
      const found = threads.find((t) => t.threadKey === selectedThreadKey);
      if (found) return found;
    }
    return threads[0];
  }, [threads, selectedThreadKey]);

  const activeMessages = useMemo(
    () => activeThread?.messages ?? [],
    [activeThread]
  );

  const knownEmails = useMemo(() => {
    const internalSet = new Set(connectedMailboxes.map((m) => m.emailAddress.toLowerCase()));
    const set = new Set<string>();
    const add = (raw?: string | null) => {
      for (const addr of parseEmailAddressList(raw)) {
        if (addr && !internalSet.has(addr)) set.add(addr);
      }
    };
    add(defaultRecipientEmail);
    for (const raw of fallbackEmails) add(raw);
    for (const addr of history?.matchedAddresses ?? []) add(addr);
    return Array.from(set);
  }, [connectedMailboxes, defaultRecipientEmail, fallbackEmails, history?.matchedAddresses]);

  const [isComposerOpen, setIsComposerOpen] = useState(false);
  const [composerMailboxSlot, setComposerMailboxSlot] = useState<GmailMailboxSlot>("primary");
  const [composerTargetMsg, setComposerTargetMsg] = useState<AccountGmailMessageDTO | null>(null);
  const [replyTo, setReplyTo] = useState("");
  const [replyCc, setReplyCc] = useState("");
  const [showCc, setShowCc] = useState(false);
  const [replySubject, setReplySubject] = useState("");
  const [replyBody, setReplyBody] = useState("");
  const [replyInReplyTo, setReplyInReplyTo] = useState<string | null>(null);
  const [replyReferences, setReplyReferences] = useState<string | null>(null);
  const [replyQuotedText, setReplyQuotedText] = useState("");
  const [includeQuoted, setIncludeQuoted] = useState(true);
  const [composerIsFollowUp, setComposerIsFollowUp] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);

  const primaryReplyTarget =
    activeThread?.lastHumanMessage ?? activeThread?.lastMessage ?? null;

  const defaultReplyCtx = useMemo(
    () =>
      resolveAccountReplyDraftContext({
        targetMsg: primaryReplyTarget,
        connectedMailboxes,
        fallbackEmail: knownEmails[0] || "",
        fallbackSubject: `Update for ${accountName}`,
        replyAll: false,
      }),
    [primaryReplyTarget, connectedMailboxes, knownEmails, accountName]
  );

  const isAwaitingCustomerReply = Boolean(
    primaryReplyTarget && primaryReplyTarget.direction === "SENT"
  );

  const scrollToBottom = () => {
    requestAnimationFrame(() => {
      bottomAnchorRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
    });
  };

  const openComposer = (opts?: {
    mode?: "reply" | "replyAll" | "new";
    targetMsg?: AccountGmailMessageDTO | null;
    initialBody?: string;
  }) => {
    const isNew = opts?.mode === "new" || !primaryReplyTarget;
    const refMsg = isNew ? null : opts?.targetMsg ?? primaryReplyTarget;
    const resolved = resolveAccountReplyDraftContext({
      targetMsg: refMsg,
      connectedMailboxes,
      fallbackEmail: knownEmails[0] || "",
      fallbackSubject: `Update for ${accountName}`,
      replyAll: opts?.mode === "replyAll",
    });

    setComposerTargetMsg(refMsg);
    setComposerMailboxSlot(resolved.mailboxSlot);
    setReplyTo(resolved.to);
    setReplyCc(resolved.cc);
    setShowCc(Boolean(resolved.cc));
    setReplySubject(resolved.subject);
    setReplyInReplyTo(resolved.inReplyTo);
    setReplyReferences(resolved.references);
    setReplyQuotedText(resolved.quotedText);
    setIncludeQuoted(Boolean(resolved.quotedText));
    setComposerIsFollowUp(resolved.isFollowUp);
    if (typeof opts?.initialBody === "string" && opts.initialBody.trim()) {
      setReplyBody(opts.initialBody);
      setQuickReplyText("");
    }
    setSendError(null);
    setQuickSendError(null);
    setIsComposerOpen(true);
    setViewingThread(true);
    scrollToBottom();
  };

  const handleQuickReplySend = async () => {
    const body = quickReplyText.trim();
    if (!companyId || !body || isSending || !defaultReplyCtx.to) return;

    const effectiveThreadId =
      primaryReplyTarget && primaryReplyTarget.mailboxSlot === defaultReplyCtx.mailboxSlot
        ? primaryReplyTarget.threadId
        : null;

    setIsSending(true);
    setQuickSendError(null);
    try {
      const res = await sendAccountGmailAction({
        companyId,
        dealId,
        mailboxSlot: defaultReplyCtx.mailboxSlot,
        to: defaultReplyCtx.to,
        cc: defaultReplyCtx.cc || null,
        subject: defaultReplyCtx.subject,
        body,
        threadId: effectiveThreadId,
        inReplyTo: defaultReplyCtx.inReplyTo,
        references: defaultReplyCtx.references,
        quotedText: defaultReplyCtx.quotedText || null,
      });

      if (!res.success) {
        setQuickSendError(res.error || "Failed to send email");
        return;
      }

      setQuickReplyText("");
      toast({
        title: "Email sent",
        description: `Sent from ${res.data?.fromEmail || "Gmail"} to ${res.data?.sentTo.join(", ") || defaultReplyCtx.to}`,
        type: "success",
      });
      await refreshHistory();
      void globalMutate(
        (key) =>
          Array.isArray(key) &&
          (key[0] === "deal-channel-summary" ||
            (key[0] === "deal-ai-overview" && key[2] === "gmail"))
      );
    } catch (err) {
      setQuickSendError(err instanceof Error ? err.message : "Failed to send email");
    } finally {
      setIsSending(false);
    }
  };

  const handleDisconnectMailbox = async (slot: GmailMailboxSlot) => {
    if (disconnectingSlot) return;
    setDisconnectingSlot(slot);
    try {
      const res = await disconnectAccountGmailMailboxAction(slot);
      if (!res.success) {
        toast({ title: "Cannot disconnect mailbox", description: res.error, type: "error" });
        return;
      }
      toast({
        title: "Mailbox disconnected",
        description:
          slot === "primary"
            ? "Primary Gmail mailbox was disconnected."
            : "Secondary Gmail mailbox was disconnected.",
        type: "info",
      });
      await refreshHistory();
      void globalMutate((key) => Array.isArray(key) && key[0] === "deal-channel-summary");
    } finally {
      setDisconnectingSlot(null);
    }
  };

  const handleSendSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!companyId || isSending) return;
    if (!replyTo.trim() || !replySubject.trim() || !replyBody.trim()) {
      setSendError("Recipient, subject, and message are required.");
      return;
    }

    const effectiveThreadId =
      composerTargetMsg && composerTargetMsg.mailboxSlot === composerMailboxSlot
        ? composerTargetMsg.threadId
        : null;

    setIsSending(true);
    setSendError(null);
    try {
      const res = await sendAccountGmailAction({
        companyId,
        dealId,
        mailboxSlot: composerMailboxSlot,
        to: replyTo.trim(),
        cc: replyCc.trim() || null,
        subject: replySubject.trim(),
        body: replyBody.trim(),
        threadId: effectiveThreadId,
        inReplyTo: replyInReplyTo,
        references: replyReferences,
        quotedText: includeQuoted ? replyQuotedText || null : null,
      });

      if (!res.success) {
        setSendError(res.error || "Failed to send email");
        return;
      }

      setReplyBody("");
      setIsComposerOpen(false);
      toast({
        title: "Email sent",
        description: `Sent from ${res.data?.fromEmail || "Gmail"} to ${res.data?.sentTo.join(", ") || replyTo}`,
        type: "success",
      });
      await refreshHistory();
      void globalMutate(
        (key) =>
          Array.isArray(key) &&
          (key[0] === "deal-channel-summary" ||
            (key[0] === "deal-ai-overview" && key[2] === "gmail"))
      );
    } catch (err) {
      setSendError(err instanceof Error ? err.message : "Failed to send email");
    } finally {
      setIsSending(false);
    }
  };

  const subBarActions: SubBarActionItem[] = [];
  if (history?.hasAnyConnected && companyId) {
    subBarActions.push({
      id: "compose",
      label: "Compose Email",
      icon: SquarePen,
      onClick: () => openComposer({ mode: "new" }),
    });
    subBarActions.push({
      id: "refresh",
      label: isValidating ? "Refreshing..." : "Refresh Gmail",
      icon: RefreshCw,
      loading: isValidating,
      onClick: handleManualRefresh,
    });
  }
  if (canManageMailboxes) {
    subBarActions.push({
      id: "mailboxes",
      label: showMailboxSettings ? "Hide Mailboxes" : "Manage Mailboxes",
      icon: Settings2,
      onClick: () => setShowMailboxSettings((v) => !v),
    });
  }

  const showThreadList = threads.length > 1 && !viewingThread && !isComposerOpen;

  return (
    <div className="flex flex-col flex-1 min-h-0">
      {/* Single Standardized EditDealSubBar (Identical to Activity / Progress / SharedMedia) */}
      <EditDealSubBar
        tabs={subBarTabs}
        activeTab={activeSubBarTab}
        onTabChange={onSubBarTabChange}
        search={
          history?.hasAnyConnected && companyId
            ? {
                isActive: isSearchOpen,
                query: searchQuery,
                placeholder: "Search Gmail (PI, invoice, product)...",
                onToggle: () => setIsSearchOpen((v) => !v),
                onChange: (val) => {
                  setSearchQuery(val);
                  setViewingThread(false);
                },
                onClear: () => setSearchQuery(""),
              }
            : undefined
        }
        actions={subBarActions.length > 0 ? subBarActions : undefined}
      />

      {/* Flat Minimal Split Canvas (docked fixed-height AI Overview on top, unobstructed Gmail below) */}
      <ScrollableOverviewViewport
        topOverview={topOverview}
        scrollClassName="flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-4 py-3.5 custom-scrollbar"
        contentClassName="flex flex-col gap-3 min-w-0"
        initialScrollToBottom={!showThreadList && activeMessages.length > 0}
        contentLength={showThreadList ? threads.length : activeMessages.length}
        warpBottomLabel="Jump to latest email"
        resetKey={`${companyId || dealId || ""}:gmail:${activeThread?.threadKey || ""}:${showThreadList ? "list" : "thread"}`}
      >
        {/* Compact Inline Context Row (Back to threads / connected mailboxes / + 2nd Gmail) */}
        {companyId && (viewingThread && threads.length > 1 || connectedMailboxes.length > 0) && (
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-[#3A3B3C]/60 min-h-[28px]">
            <div className="flex items-center gap-2 min-w-0 flex-wrap text-[11px] text-slate-400">
              {viewingThread && threads.length > 1 ? (
                <button
                  type="button"
                  onClick={() => {
                    setViewingThread(false);
                    setIsComposerOpen(false);
                  }}
                  className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-slate-300 hover:text-slate-100 transition-colors cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5 text-slate-400" />
                  <span>All threads ({threads.length})</span>
                </button>
              ) : (
                connectedMailboxes.map((mb, idx) => (
                  <React.Fragment key={mb.slot}>
                    {idx > 0 && <span className="text-slate-600">·</span>}
                    <span
                      title={mb.emailAddress}
                      className="inline-flex items-center gap-1.5 text-slate-300"
                    >
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />
                      <span className="truncate max-w-[160px]">{shortMailboxTag(mb.emailAddress)}</span>
                    </span>
                  </React.Fragment>
                ))
              )}
            </div>

            {canManageMailboxes && primaryMailbox?.connected && !secondaryMailbox?.connected && (
              <a
                href={buildAuthHref("secondary", returnTo)}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-300 hover:text-[#C7F33C] transition-colors shrink-0"
              >
                <Plus className="w-3 h-3 text-[#C7F33C]" />
                <span>Add 2nd Gmail</span>
              </a>
            )}
          </div>
        )}

        {/* Expandable Shared Mailboxes Manager (Flat Hairline Section) */}
        {showMailboxSettings && canManageMailboxes && (
          <div className="pb-3.5 border-b border-[#3A3B3C]/60 space-y-2.5 text-slate-100">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Image src="/gmail-icon.svg" alt="Gmail" width={14} height={14} unoptimized />
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Shared Gmail Mailboxes
                </span>
              </div>
              <button
                type="button"
                onClick={() => setShowMailboxSettings(false)}
                className="p-1 rounded-full text-slate-400 hover:text-slate-100 hover:bg-[#3A3B3C] cursor-pointer"
                aria-label="Close mailbox settings"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="divide-y divide-[#3A3B3C]/60">
              {(["primary", "secondary"] as const).map((slot) => {
                const mb = mailboxes.find((m) => m.slot === slot);
                const isConnected = Boolean(mb?.connected && mb.emailAddress);
                return (
                  <div
                    key={slot}
                    className="flex items-center justify-between gap-2 py-2.5 first:pt-1 last:pb-0"
                  >
                    <div className="min-w-0 flex items-center gap-2.5">
                      <span
                        className={`w-2 h-2 rounded-full shrink-0 ${
                          isConnected ? "bg-emerald-400" : "bg-slate-600"
                        }`}
                      />
                      <div className="min-w-0">
                        <p className="text-[12.5px] font-medium text-slate-100 truncate">
                          {isConnected
                            ? mb?.emailAddress
                            : slot === "primary"
                              ? "Primary Mailbox (e.g. export@)"
                              : "Secondary Mailbox (e.g. salesexport@)"}
                        </p>
                        <p className="text-[11px] text-slate-400">
                          {slot === "primary"
                            ? "Shared with Radar & CRM"
                            : "Additional CRM shared mailbox"}
                        </p>
                      </div>
                    </div>

                    {isConnected ? (
                      <button
                        type="button"
                        disabled={disconnectingSlot === slot}
                        onClick={() => void handleDisconnectMailbox(slot)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full border border-[#4E4F50] hover:border-rose-500/40 hover:bg-rose-500/10 text-[11px] text-slate-300 hover:text-rose-300 transition-colors cursor-pointer disabled:opacity-40 shrink-0"
                      >
                        {disconnectingSlot === slot ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <Unlink className="w-3 h-3" />
                        )}
                        <span>Disconnect</span>
                      </button>
                    ) : (
                      <a
                        href={buildAuthHref(slot, returnTo)}
                        className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-[#C7F33C]/12 border border-[#C7F33C]/25 hover:bg-[#C7F33C]/20 text-[#C7F33C] text-[11px] font-medium transition-colors shrink-0"
                      >
                        <span>Connect</span>
                      </a>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {!companyId ? (
          <div className="py-10 text-center space-y-2 text-slate-200">
            <div className="w-8 h-8 rounded-full bg-[#3A3B3C]/60 mx-auto flex items-center justify-center">
              <Image src="/gmail-icon.svg" alt="Gmail" width={15} height={15} unoptimized />
            </div>
            <p className="text-[13px] font-medium text-slate-100">No Account linked yet</p>
            <p className="text-[12px] text-slate-400 max-w-xs mx-auto leading-relaxed">
              Link a Company/Account on the Deal Info tab to sync Gmail threads for this customer.
            </p>
          </div>
        ) : isLoading && !history ? (
          <div className="divide-y divide-[#3A3B3C]/60">
            {[1, 2, 3].map((idx) => (
              <div
                key={idx}
                className="py-3.5 animate-pulse space-y-2"
              >
                <div className="h-3 w-48 rounded bg-[#3A3B3C]" />
                <div className="h-2.5 w-full rounded bg-[#2C2E30]" />
              </div>
            ))}
          </div>
        ) : response && !response.success ? (
          <div className="py-3 border-y border-rose-500/30 text-xs text-rose-200 space-y-1">
            <p className="font-semibold">Unable to load Gmail history</p>
            <p className="text-rose-300/80">{response.error || "Please try again."}</p>
          </div>
        ) : !history?.hasAnyConnected ? (
          <div className="py-6 space-y-3 text-slate-200">
            <div className="flex items-center gap-2">
              <Image src="/gmail-icon.svg" alt="Gmail" width={15} height={15} unoptimized />
              <span className="text-[13px] font-medium text-slate-100">Connect Shared Gmail</span>
            </div>
            <p className="text-[12.5px] text-slate-400 leading-relaxed">
              Connect your company Gmail mailboxes (<span className="text-slate-200">export@</span>{" "}
              &amp; <span className="text-slate-200">salesexport@</span>) to read customer threads
              and reply directly inside CRM.
            </p>
            {canManageMailboxes ? (
              <div className="flex flex-wrap items-center gap-2">
                <a
                  href={buildAuthHref("primary", returnTo)}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-[#C7F33C] hover:bg-[#b5dc35] text-black text-xs font-semibold transition-colors"
                >
                  <span>Connect Primary Gmail</span>
                </a>
                <a
                  href={buildAuthHref("secondary", returnTo)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full border border-[#4E4F50] hover:bg-[#3A3B3C] text-slate-200 text-xs font-medium transition-colors"
                >
                  <span>Connect Secondary</span>
                </a>
              </div>
            ) : (
              <p className="text-[11.5px] text-slate-400">
                Ask an Admin or Manager to connect the shared Gmail mailbox.
              </p>
            )}
          </div>
        ) : showThreadList ? (
          <div className="divide-y divide-[#3A3B3C]/60">
            {threads.map((thread) => {
              const last = thread.lastMessage;
              const sender = parseGmailSenderDisplay(last.from);
              const isInboundLatest = last.direction === "RECEIVED" && !last.isAutomatedNoise;
              return (
                <button
                  key={thread.threadKey}
                  type="button"
                  onClick={() => {
                    setSelectedThreadKey(thread.threadKey);
                    setViewingThread(true);
                    setIsComposerOpen(false);
                  }}
                  className="w-full text-left py-3 first:pt-1 px-1 -mx-1 rounded-lg hover:bg-white/[0.03] transition-colors cursor-pointer space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                          isInboundLatest ? "bg-[#C7F33C]" : "bg-slate-600"
                        }`}
                      />
                      <span className="text-[12.5px] font-semibold text-slate-100 truncate">
                        {thread.subject}
                      </span>
                      {thread.messages.length > 1 && (
                        <span className="px-1.5 py-0.5 rounded bg-[#3A3B3C]/80 text-[10px] text-slate-300 tabular-nums shrink-0">
                          {thread.messages.length}
                        </span>
                      )}
                    </div>
                    <span className="text-[11px] text-slate-400 tabular-nums shrink-0">
                      {formatGmailCompactDate(last.date)}
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-2 pl-3.5">
                    <p className="text-[11.5px] text-slate-400 truncate">
                      <span className="text-slate-300">
                        {last.direction === "SENT" ? "Me" : sender.name}:
                      </span>{" "}
                      {last.snippet || last.bodyText.slice(0, 120)}
                    </p>
                    <div className="flex items-center gap-1 shrink-0">
                      {thread.involvedMailboxes.map((mb) => (
                        <span
                          key={mb}
                          className="text-[10px] text-slate-500"
                        >
                          {shortMailboxTag(mb)}
                        </span>
                      ))}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        ) : activeMessages.length === 0 || !activeThread ? (
          <div className="py-10 text-center space-y-3 text-slate-200">
            <div className="w-8 h-8 rounded-full bg-[#3A3B3C]/60 mx-auto flex items-center justify-center">
              <Image src="/gmail-icon.svg" alt="Gmail" width={15} height={15} unoptimized />
            </div>
            <div className="space-y-1">
              <p className="text-[13px] font-medium text-slate-100">
                {searchQuery.trim()
                  ? `No emails matching "${searchQuery.trim()}"`
                  : `No email history with ${accountName} yet`}
              </p>
              <p className="text-[12px] text-slate-400 max-w-sm mx-auto leading-relaxed">
                {history.matchedAddresses.length > 0 || history.matchedDomains.length > 0
                  ? `Checked ${connectedMailboxes.map((m) => shortMailboxTag(m.emailAddress)).join(" & ")} for ${
                      history.matchedDomains.length > 0
                        ? history.matchedDomains.map((d) => `@${d}`).join(", ")
                        : history.matchedAddresses.slice(0, 3).join(", ")
                    }`
                  : "Add a customer email on the Account tab to match Gmail threads automatically."}
              </p>
            </div>
            <div className="flex items-center justify-center gap-2 pt-0.5">
              {searchQuery.trim() && (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  className="px-3.5 py-1.5 rounded-full border border-[#4E4F50] hover:bg-[#3A3B3C] text-xs font-medium text-slate-200 transition-colors cursor-pointer"
                >
                  Clear filter
                </button>
              )}
              <button
                type="button"
                onClick={() => openComposer({ mode: "new" })}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-[#C7F33C]/12 border border-[#C7F33C]/25 hover:bg-[#C7F33C]/20 text-[#C7F33C] text-xs font-medium transition-colors cursor-pointer"
              >
                <SquarePen className="w-3.5 h-3.5" />
                <span>Compose Email</span>
              </button>
            </div>
          </div>
        ) : (
          <AccountGmailThreadMessages
            thread={activeThread}
            expandedIds={expandedIds}
            onToggleExpand={(msgId, nextVal) =>
              setExpandedIds((prev) => ({ ...prev, [msgId]: nextVal }))
            }
            onReplyMessage={(msg) => openComposer({ mode: "reply", targetMsg: msg })}
          />
        )}

        {/* /radar-Matched Bottom-of-Thread Action Pills (Reply + Reply all + Help me reply) */}
        {!showThreadList && activeMessages.length > 0 && !isComposerOpen && history?.hasAnyConnected && (
          <div className="sm:pl-[42px] pt-1 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => openComposer({ mode: "reply" })}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full border border-[#4E4F50] hover:bg-[#3A3B3C] text-xs font-medium text-slate-200 transition-colors cursor-pointer"
            >
              <Reply className="w-3.5 h-3.5" />
              <span>{isAwaitingCustomerReply ? "Follow up" : "Reply"}</span>
            </button>

            {defaultReplyCtx.canReplyAll && (
              <button
                type="button"
                onClick={() => openComposer({ mode: "replyAll" })}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full border border-[#4E4F50] hover:bg-[#3A3B3C] text-xs font-medium text-slate-200 transition-colors cursor-pointer"
              >
                <ReplyAll className="w-3.5 h-3.5" />
                <span>Reply all</span>
              </button>
            )}

            {onHelpMeReply && primaryReplyTarget && (
              <button
                type="button"
                onClick={() => {
                  const sender = parseGmailSenderDisplay(primaryReplyTarget.from);
                  onHelpMeReply({
                    subject: defaultReplyCtx.subject,
                    toEmail: defaultReplyCtx.to,
                    senderName: sender.name,
                    snippet: primaryReplyTarget.snippet,
                    bodyText: primaryReplyTarget.bodyText.slice(0, 2200),
                    mailboxSlot: defaultReplyCtx.mailboxSlot,
                    threadId: primaryReplyTarget.threadId,
                    inReplyTo: defaultReplyCtx.inReplyTo,
                    references: defaultReplyCtx.references,
                  });
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#C7F33C]/12 border border-[#C7F33C]/25 hover:bg-[#C7F33C]/20 text-xs font-medium text-[#C7F33C] transition-colors cursor-pointer"
              >
                <GeminiIcon className="w-3.5 h-3.5" />
                <span>Help me reply</span>
              </button>
            )}
          </div>
        )}

        {isComposerOpen && history?.hasAnyConnected && (
          <AccountGmailComposerCard
            title={
              !composerTargetMsg
                ? "New Email"
                : composerIsFollowUp
                  ? "Follow up in thread"
                  : "Reply in thread"
            }
            connectedMailboxes={connectedMailboxes}
            selectedSlot={composerMailboxSlot}
            onChangeSlot={setComposerMailboxSlot}
            replyTo={replyTo}
            onChangeReplyTo={setReplyTo}
            replyCc={replyCc}
            onChangeReplyCc={setReplyCc}
            showCc={showCc}
            onEnableCc={() => setShowCc(true)}
            replySubject={replySubject}
            onChangeReplySubject={setReplySubject}
            replyBody={replyBody}
            onChangeReplyBody={setReplyBody}
            knownEmails={knownEmails}
            hasQuotedText={Boolean(replyQuotedText)}
            includeQuoted={includeQuoted}
            onToggleIncludeQuoted={setIncludeQuoted}
            isSending={isSending}
            sendError={sendError}
            onDiscard={() => {
              setIsComposerOpen(false);
              setSendError(null);
            }}
            onSubmit={handleSendSubmit}
          />
        )}

        <div ref={bottomAnchorRef} />
      </ScrollableOverviewViewport>

      {/* Activity-Matched Bottom Quick-Reply Dock when viewing an active email thread */}
      {history?.hasAnyConnected &&
        companyId &&
        !showThreadList &&
        activeThread &&
        defaultReplyCtx.to &&
        !isComposerOpen && (
          <DrawerChatDock
            dockPortalId={dockPortalId}
            value={quickReplyText}
            onChange={(val) => {
              setQuickReplyText(val);
              if (quickSendError) setQuickSendError(null);
            }}
            onSubmit={() => void handleQuickReplySend()}
            submitOnEnter={false}
            isSending={isSending}
            placeholder={`Reply to ${defaultReplyCtx.to}...`}
            sendTitle="Send email reply (⌘Enter)"
            sendAriaLabel="Send email reply"
            topBanner={
              quickSendError ? (
                <div className="flex items-center justify-between gap-2 px-1 text-[11.5px] text-rose-300">
                  <span className="truncate">{quickSendError}</span>
                  <button
                    type="button"
                    onClick={() => setQuickSendError(null)}
                    className="p-0.5 text-slate-400 hover:text-white cursor-pointer shrink-0"
                    aria-label="Dismiss error"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              ) : quickReplyText.trim() ? (
                <div className="flex items-center justify-between gap-2 px-1 text-[11px] text-slate-400">
                  <span className="truncate">
                    Replying to <span className="text-slate-200">{defaultReplyCtx.to}</span> · ⌘↵ to send
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      openComposer({ mode: "reply", initialBody: quickReplyText })
                    }
                    className="text-[#C7F33C] hover:underline font-medium shrink-0 cursor-pointer"
                  >
                    Full editor
                  </button>
                </div>
              ) : undefined
            }
            leftActions={
              <>
                <button
                  type="button"
                  onClick={() =>
                    openComposer({ mode: "reply", initialBody: quickReplyText })
                  }
                  className={DRAWER_CHAT_ICON_BUTTON_CLASS}
                  title="Open full email editor (To, Cc, Subject)"
                  aria-label="Open full email editor"
                >
                  <SquarePen className="w-3.5 h-3.5" />
                </button>
                {onHelpMeReply && primaryReplyTarget && (
                  <button
                    type="button"
                    onClick={() => {
                      const sender = parseGmailSenderDisplay(primaryReplyTarget.from);
                      onHelpMeReply({
                        subject: defaultReplyCtx.subject,
                        toEmail: defaultReplyCtx.to,
                        senderName: sender.name,
                        snippet: primaryReplyTarget.snippet,
                        bodyText: primaryReplyTarget.bodyText.slice(0, 2200),
                        mailboxSlot: defaultReplyCtx.mailboxSlot,
                        threadId: primaryReplyTarget.threadId,
                        inReplyTo: defaultReplyCtx.inReplyTo,
                        references: defaultReplyCtx.references,
                      });
                    }}
                    className={DRAWER_CHAT_PILL_BUTTON_CLASS}
                    title="Draft email reply with AI"
                  >
                    <GeminiIcon className="w-3 h-3 text-[#8AB4F8] shrink-0" />
                    <span>AI Reply</span>
                  </button>
                )}
              </>
            }
          />
        )}
    </div>
  );
});
