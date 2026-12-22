"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import useSWR, { useSWRConfig } from "swr";
import {
  AlertTriangle,
  Loader2,
  Plus,
  RefreshCw,
  Settings2,
  SquarePen,
  Unlink,
  X,
} from "lucide-react";
import {
  disconnectAccountGmailMailboxAction,
  draftAccountGmailWithAiAction,
  saveAccountGmailDraftAction,
  sendAccountGmailAction,
} from "@/lib/actions/account-gmail";
import { fetchAccountGmailHistoryGet } from "@/lib/pipeline-drawer-fetchers";
import { clearPipelineCardChannelAlert } from "@/lib/pipeline-board-alerts";
import {
  resolveAccountReplyDraftContext,
  type AccountGmailHistoryResponse,
  type AccountGmailMailboxStatus,
  type AccountGmailMessageDTO,
  type GmailMailboxSlot,
} from "@/lib/gmail/account-gmail-core";
import { parseEmailAddressList } from "@/lib/plan/core/gmail-helpers";
import {
  buildForwardSubject,
  formatForwardedMessageBlock,
  shortMailboxTag,
  type UnifiedGmailComposeMode,
  type UnifiedGmailMessageItem,
  type UnifiedGmailThreadItem,
} from "@/lib/gmail/unified-gmail-core";
import { dealInboxKey } from "@/lib/pipeline-activity-cache";
import {
  EditDealSubBar,
  type SubBarActionItem,
  type SubBarTab,
} from "@/components/pipeline/EditDealSubBar";
import { ScrollableOverviewViewport } from "@/components/ui/ScrollableOverviewViewport";
import {
  UnifiedGmailThreadDetail,
  UnifiedGmailThreadList,
} from "@/components/ui/gmail/UnifiedGmailThreadView";
import {
  UnifiedGmailComposer,
  type UnifiedGmailComposeExtras,
} from "@/components/ui/gmail/UnifiedGmailComposer";
import { createDealEmailBilingualHandlers } from "@/lib/gmail/unified-gmail-bilingual-client";

export interface ActiveGmailReplyContext {
  to: string;
  cc?: string | null;
  subject: string;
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
  subBarCustomActionSlot?: React.ReactNode;
  extraSubBarActions?: SubBarActionItem[];
  onActiveEmailContextChange?: (context: ActiveGmailReplyContext | null) => void;
  onRequestCollapseOverview?: () => void;
  topOverview?: React.ReactNode;
  /** Kept for caller compatibility; Gmail now uses inline Gmail-native composer instead of bottom chat dock. */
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

function toUnifiedMessage(msg: AccountGmailMessageDTO): UnifiedGmailMessageItem {
  return {
    id: msg.id,
    key: `${msg.mailboxSlot}:${msg.id}`,
    direction: msg.direction,
    from: msg.from,
    to: msg.to,
    cc: msg.cc,
    subject: msg.subject,
    date: msg.date,
    snippet: msg.snippet,
    bodyText: msg.bodyText,
    isAutomatedNoise: msg.isAutomatedNoise,
    attachmentNames: msg.attachmentNames,
    attachments: msg.attachments,
    mailboxSlot: msg.mailboxSlot,
    mailboxEmail: msg.mailboxEmail,
    mailboxTag: shortMailboxTag(msg.mailboxEmail),
  };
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
  subBarCustomActionSlot,
  extraSubBarActions,
  onActiveEmailContextChange,
  onRequestCollapseOverview,
  topOverview,
  dockPortalId,
  toast,
}: AccountGmailInboxViewProps) {
  void dockPortalId;

  const router = useRouter();
  const { mutate: globalMutate } = useSWRConfig();
  const [searchQuery, setSearchQuery] = useState("");
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [showMailboxSettings, setShowMailboxSettings] = useState(false);
  const [disconnectingSlot, setDisconnectingSlot] = useState<GmailMailboxSlot | null>(null);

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
  const keyMismatchMailboxes = useMemo(
    () => mailboxes.filter((m) => m.keyMismatch),
    [mailboxes]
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

  const threads = useMemo(() => history?.threads ?? [], [history?.threads]);
  const unifiedThreads: UnifiedGmailThreadItem[] = useMemo(
    () =>
      threads.map((t) => ({
        threadKey: t.threadKey,
        subject: t.subject,
        messages: t.messages.map(toUnifiedMessage),
        lastMessage: toUnifiedMessage(t.lastMessage),
        involvedMailboxes: t.involvedMailboxes,
      })),
    [threads]
  );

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

  const activeUnifiedThread = useMemo(() => {
    if (!activeThread) return null;
    return unifiedThreads.find((t) => t.threadKey === activeThread.threadKey) ?? null;
  }, [activeThread, unifiedThreads]);

  const activeMessages = useMemo(() => activeThread?.messages ?? [], [activeThread]);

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
  const [composerMode, setComposerMode] = useState<UnifiedGmailComposeMode>("reply");
  const [composerMailboxSlot, setComposerMailboxSlot] = useState<GmailMailboxSlot>("primary");
  const [composerTargetMsg, setComposerTargetMsg] = useState<AccountGmailMessageDTO | null>(null);
  const [replyTo, setReplyTo] = useState("");
  const [replyCc, setReplyCc] = useState("");
  const [showCc, setShowCc] = useState(false);
  const [isEditingSubject, setIsEditingSubject] = useState(false);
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

  const replyAllCc = useMemo(
    () =>
      resolveAccountReplyDraftContext({
        targetMsg: primaryReplyTarget,
        connectedMailboxes,
        fallbackEmail: knownEmails[0] || "",
        fallbackSubject: `Update for ${accountName}`,
        replyAll: true,
      }).cc,
    [primaryReplyTarget, connectedMailboxes, knownEmails, accountName]
  );

  useEffect(() => {
    if (!onActiveEmailContextChange) return;
    if (!defaultReplyCtx.to) {
      onActiveEmailContextChange(null);
      return;
    }
    onActiveEmailContextChange({
      to: defaultReplyCtx.to,
      cc: replyAllCc || null,
      subject: defaultReplyCtx.subject,
      mailboxSlot: defaultReplyCtx.mailboxSlot,
      threadId: primaryReplyTarget?.threadId ?? null,
      inReplyTo: defaultReplyCtx.inReplyTo,
      references: defaultReplyCtx.references,
    });
  }, [
    onActiveEmailContextChange,
    defaultReplyCtx.to,
    replyAllCc,
    defaultReplyCtx.subject,
    defaultReplyCtx.mailboxSlot,
    defaultReplyCtx.inReplyTo,
    defaultReplyCtx.references,
    primaryReplyTarget?.threadId,
  ]);

  const isAwaitingCustomerReply = Boolean(
    primaryReplyTarget && primaryReplyTarget.direction === "SENT"
  );

  const scrollToBottom = () => {
    requestAnimationFrame(() => {
      bottomAnchorRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
    });
  };

  const findAccountMessageById = (
    item?: UnifiedGmailMessageItem
  ): AccountGmailMessageDTO | null => {
    if (!item) return null;
    return activeMessages.find((m) => m.id === item.id) ?? null;
  };

  const openComposer = (opts: {
    mode: UnifiedGmailComposeMode;
    targetMsg?: AccountGmailMessageDTO | null;
    preserveBody?: boolean;
  }) => {
    const isNew = opts.mode === "new" || !primaryReplyTarget;
    const isForward = opts.mode === "forward" && !isNew;
    const refMsg = isNew ? null : opts.targetMsg ?? primaryReplyTarget;
    const resolved = resolveAccountReplyDraftContext({
      targetMsg: isForward ? null : refMsg,
      connectedMailboxes,
      fallbackEmail: isForward ? "" : knownEmails[0] || "",
      fallbackSubject: isForward && refMsg
        ? buildForwardSubject(refMsg.subject)
        : `Update for ${accountName}`,
      replyAll: opts.mode === "replyAll",
    });

    setComposerMode(isNew ? "new" : opts.mode);
    setComposerTargetMsg(isForward ? null : refMsg);
    setComposerMailboxSlot(
      refMsg?.mailboxSlot ?? resolved.mailboxSlot ?? connectedMailboxes[0]?.slot ?? "primary"
    );
    setReplyTo(isForward ? "" : resolved.to);
    setReplyCc(isForward ? "" : resolved.cc);
    setShowCc(!isForward && Boolean(resolved.cc));
    setReplySubject(
      isForward && refMsg ? buildForwardSubject(refMsg.subject) : resolved.subject
    );
    setIsEditingSubject(isNew || isForward);
    if (!opts.preserveBody) setReplyBody("");
    setReplyInReplyTo(isForward ? null : resolved.inReplyTo);
    setReplyReferences(isForward ? null : resolved.references);
    const quoted =
      isForward && refMsg
        ? formatForwardedMessageBlock(refMsg)
        : resolved.quotedText;
    setReplyQuotedText(quoted);
    setIncludeQuoted(Boolean(quoted));
    setComposerIsFollowUp(!isForward && resolved.isFollowUp);
    setSendError(null);
    setIsComposerOpen(true);
    setViewingThread(true);
    onRequestCollapseOverview?.();
    scrollToBottom();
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

  const handleSendSubmit = async (
    e: React.FormEvent,
    extras?: UnifiedGmailComposeExtras
  ) => {
    e.preventDefault();
    if (!companyId || isSending) return;
    if (!replyTo.trim() || !replySubject.trim() || !replyBody.trim()) {
      setSendError("Recipient, subject, and message are required.");
      return;
    }

    const effectiveThreadId =
      composerMode !== "forward" &&
      composerTargetMsg &&
      composerTargetMsg.mailboxSlot === composerMailboxSlot
        ? composerTargetMsg.threadId
        : null;

    setIsSending(true);
    setSendError(null);
    try {
      const res = await sendAccountGmailAction({
        companyId,
        dealId,
        senderMode: extras?.senderMode ?? null,
        mailboxSlot: composerMailboxSlot,
        threadOwnerEmail: composerTargetMsg?.mailboxEmail ?? null,
        to: replyTo.trim(),
        cc: replyCc.trim() || null,
        bcc: extras?.bcc || null,
        subject: replySubject.trim(),
        body: replyBody.trim(),
        signatureHtml: extras?.signatureHtml ?? null,
        signatureText: extras?.signatureText ?? null,
        attachments: extras?.attachments ?? null,
        threadId: effectiveThreadId,
        inReplyTo: composerMode === "forward" ? null : replyInReplyTo,
        references: composerMode === "forward" ? null : replyReferences,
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
      clearPipelineCardChannelAlert(globalMutate, "gmail", companyId, dealId);
    } catch (err) {
      setSendError(err instanceof Error ? err.message : "Failed to send email");
    } finally {
      setIsSending(false);
    }
  };

  const handleSaveDraft = async (
    extras?: UnifiedGmailComposeExtras
  ): Promise<{ saved: boolean; note?: string }> => {
    if (!companyId) return { saved: false, note: "Account is required" };
    const effectiveThreadId =
      composerMode !== "forward" &&
      composerTargetMsg &&
      composerTargetMsg.mailboxSlot === composerMailboxSlot
        ? composerTargetMsg.threadId
        : null;
    const res = await saveAccountGmailDraftAction({
      companyId,
      dealId,
      senderMode: extras?.senderMode ?? null,
      mailboxSlot: composerMailboxSlot,
      threadOwnerEmail: composerTargetMsg?.mailboxEmail ?? null,
      to: replyTo.trim(),
      cc: replyCc.trim() || null,
      bcc: extras?.bcc || null,
      subject: replySubject.trim() || `Update for ${accountName}`,
      body: replyBody.trim(),
      signatureHtml: extras?.signatureHtml ?? null,
      signatureText: extras?.signatureText ?? null,
      attachments: extras?.attachments ?? null,
      threadId: effectiveThreadId,
      inReplyTo: composerMode === "forward" ? null : replyInReplyTo,
      references: composerMode === "forward" ? null : replyReferences,
      quotedText: includeQuoted ? replyQuotedText || null : null,
    });
    if (!res.success || !res.data) {
      return { saved: false, note: res.error || "Could not save draft" };
    }
    if (!res.data.savedToGmail) {
      return { saved: false, note: res.data.warning || "Reconnect Gmail to enable Drafts" };
    }
    toast({
      title: "Saved to Gmail Drafts",
      description: `Draft saved in ${res.data.fromEmail || "Gmail"}`,
      type: "success",
    });
    return { saved: true, note: "Saved to Gmail Drafts" };
  };

  const subBarActions: SubBarActionItem[] = [...(extraSubBarActions ?? [])];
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
  subBarActions.push({
    id: "my-gmail",
    label: "My Gmail & Signature",
    icon: Settings2,
    onClick: () => {
      router.push("/profile?tab=gmail");
    },
  });
  if (canManageMailboxes) {
    subBarActions.push({
      id: "mailboxes",
      label: showMailboxSettings ? "Hide Team Mailboxes" : "Team Mailboxes",
      icon: Plus,
      onClick: () => setShowMailboxSettings((v) => !v),
    });
  }

  const showThreadList = threads.length > 1 && !viewingThread && !isComposerOpen;

  return (
    <div className="flex flex-col flex-1 min-h-0">
      <EditDealSubBar
        tabs={subBarTabs}
        activeTab={activeSubBarTab}
        onTabChange={onSubBarTabChange}
        customActionSlot={subBarCustomActionSlot}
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

      <ScrollableOverviewViewport
        topOverview={topOverview}
        scrollClassName="flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-4 py-2.5 custom-scrollbar"
        contentClassName="flex flex-col gap-2 min-w-0"
        initialScrollToBottom={!showThreadList && activeMessages.length > 0}
        contentLength={showThreadList ? threads.length : activeMessages.length}
        warpBottomLabel="Jump to latest email"
        resetKey={`${companyId || dealId || ""}:gmail:${activeThread?.threadKey || ""}:${showThreadList ? "list" : "thread"}`}
      >
        {/* Expandable Team Mailboxes Overview (on-demand via Actions menu — 0px when hidden!) */}
        {showMailboxSettings && canManageMailboxes && (
          <div className="pb-3 border-b border-[#3A3B3C]/60 space-y-2 text-slate-100">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Image src="/gmail-icon.svg" alt="Gmail" width={14} height={14} unoptimized />
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Team @carebeau-enjoy.com Mailboxes ({connectedMailboxes.length})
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
              {mailboxes.map((mb, idx) => {
                const isConnected = Boolean(mb.connected && mb.emailAddress);
                return (
                  <div
                    key={`${mb.source || "shared"}-${mb.emailAddress || mb.slot}-${idx}`}
                    className="flex items-center justify-between gap-2 py-2 first:pt-1 last:pb-0"
                  >
                    <div className="min-w-0 flex items-center gap-2.5">
                      <span
                        className={`w-2 h-2 rounded-full shrink-0 ${
                          isConnected
                            ? "bg-emerald-400"
                            : mb.keyMismatch
                              ? "bg-amber-400"
                              : "bg-slate-600"
                        }`}
                      />
                      <div className="min-w-0">
                        <p className="text-[12.5px] font-medium text-slate-100 truncate">
                          {mb.emailAddress || mb.label}
                        </p>
                        <p className="text-[11px] text-slate-400">
                          {mb.keyMismatch
                            ? "Encryption key mismatch — reconnect in Profile → My Gmail"
                            : mb.source === "user"
                              ? `Personal mailbox${mb.ownerName ? ` · ${mb.ownerName}` : ""}`
                              : "Legacy shared company inbox"}
                        </p>
                      </div>
                    </div>

                    {mb.source !== "user" && isConnected ? (
                      <button
                        type="button"
                        disabled={disconnectingSlot === mb.slot}
                        onClick={() => void handleDisconnectMailbox(mb.slot)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full border border-[#4E4F50] hover:border-rose-500/40 hover:bg-rose-500/10 text-[11px] text-slate-300 hover:text-rose-300 transition-colors cursor-pointer disabled:opacity-40 shrink-0"
                      >
                        {disconnectingSlot === mb.slot ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <Unlink className="w-3 h-3" />
                        )}
                        <span>Disconnect</span>
                      </button>
                    ) : mb.source !== "user" ? (
                      <a
                        href={buildAuthHref(mb.slot, returnTo)}
                        className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-[#C7F33C]/12 border border-[#C7F33C]/25 hover:bg-[#C7F33C]/20 text-[#C7F33C] text-[11px] font-medium transition-colors shrink-0"
                      >
                        <span>{mb.keyMismatch ? "Reconnect" : "Connect"}</span>
                      </a>
                    ) : (
                      <span className="text-[10.5px] text-slate-500 shrink-0">Per-user</span>
                    )}
                  </div>
                );
              })}
            </div>
            <p className="text-[11px] text-slate-400 pt-1">
              Each sales rep connects their own <span className="text-slate-200">@carebeau-enjoy.com</span> mailbox in{" "}
              <a href="/profile?tab=gmail" className="text-[#C7F33C] hover:underline">
                Profile → My Gmail
              </a>{" "}
              to send emails with their personal signature.
            </p>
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
              <div key={idx} className="py-3 animate-pulse space-y-2">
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
            {keyMismatchMailboxes.length > 0 && (
              <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200 flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                <div className="space-y-0.5">
                  <p className="font-semibold text-amber-100">
                    Gmail token key mismatch ({keyMismatchMailboxes.map((m) => m.emailAddress).filter(Boolean).join(", ")})
                  </p>
                  <p className="text-[11.5px] text-amber-200/85 leading-relaxed">
                    The saved OAuth token was encrypted by another environment. Ensure{" "}
                    <code className="text-amber-100">AI_SECRET_KEY_RING</code> &amp;{" "}
                    <code className="text-amber-100">AI_SECRET_ACTIVE_VERSION</code> match across Local and Vercel, then redeploy.
                  </p>
                </div>
              </div>
            )}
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
          <UnifiedGmailThreadList
            threads={unifiedThreads}
            showMailboxTags={connectedMailboxes.length > 1}
            onSelectThread={(threadKey) => {
              setSelectedThreadKey(threadKey);
              setViewingThread(true);
              setIsComposerOpen(false);
              onRequestCollapseOverview?.();
            }}
          />
        ) : activeMessages.length === 0 || !activeUnifiedThread ? (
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
          <UnifiedGmailThreadDetail
            thread={activeUnifiedThread}
            canGoBack={threads.length > 1}
            totalThreadsCount={threads.length}
            onBackToList={() => {
              setViewingThread(false);
              setIsComposerOpen(false);
            }}
            showMailboxTags={connectedMailboxes.length > 1}
            expandedIds={expandedIds}
            onToggleExpand={(msgId, nextVal) =>
              setExpandedIds((prev) => ({ ...prev, [msgId]: nextVal }))
            }
            isComposerOpen={isComposerOpen}
            isAwaitingCustomerReply={isAwaitingCustomerReply}
            canReplyAll={defaultReplyCtx.canReplyAll}
            onReply={(msg) =>
              openComposer({ mode: "reply", targetMsg: findAccountMessageById(msg) })
            }
            onReplyAll={(msg) =>
              openComposer({ mode: "replyAll", targetMsg: findAccountMessageById(msg) })
            }
            onForward={(msg) =>
              openComposer({ mode: "forward", targetMsg: findAccountMessageById(msg) })
            }
          />
        )}

        {isComposerOpen && history?.hasAnyConnected && companyId && (
          <UnifiedGmailComposer
            mode={composerMode}
            canReplyAll={defaultReplyCtx.canReplyAll}
            onChangeMode={(nextMode) =>
              openComposer({
                mode: nextMode,
                targetMsg: composerTargetMsg ?? primaryReplyTarget,
                preserveBody: true,
              })
            }
            connectedMailboxes={connectedMailboxes}
            selectedMailboxSlot={composerMailboxSlot}
            onChangeMailboxSlot={setComposerMailboxSlot}
            replyTo={replyTo}
            onReplyToChange={setReplyTo}
            replyCc={replyCc}
            onReplyCcChange={setReplyCc}
            showCc={showCc}
            onEnableCc={() => setShowCc(true)}
            replySubject={replySubject}
            onReplySubjectChange={setReplySubject}
            isEditingSubject={isEditingSubject}
            onEnableSubjectEdit={() => setIsEditingSubject(true)}
            replyBody={replyBody}
            onReplyBodyChange={setReplyBody}
            knownEmails={knownEmails}
            hasQuotedContext={Boolean(replyQuotedText)}
            includeQuotedContext={includeQuoted}
            onToggleQuotedContext={() => setIncludeQuoted((v) => !v)}
            isFollowUp={composerIsFollowUp}
            isSending={isSending}
            sendError={sendError}
            onSaveDraft={handleSaveDraft}
            {...(dealId
              ? createDealEmailBilingualHandlers({
                  dealId,
                  dealTopic: accountName,
                  getEnglishBody: () => replyBody,
                  getEnglishSubject: () => replySubject,
                  onSubjectEnSynced: setReplySubject,
                })
              : {})}
            onAiDraft={async ({ instruction, refineMode }) => {
              const res = await draftAccountGmailWithAiAction({
                companyId,
                dealId,
                mode: composerMode,
                instruction,
                currentDraft: replyBody.trim() || null,
                refineMode: refineMode ?? null,
                recipientEmail: replyTo.trim() || null,
                threadSubject: replySubject.trim() || activeThread?.subject || null,
                threadMessages: activeMessages.slice(-6).map((m) => ({
                  direction: m.direction,
                  from: m.from,
                  to: m.to,
                  date: m.date,
                  subject: m.subject,
                  bodyText: m.bodyText,
                })),
              });
              if (!res.success || !res.data) {
                throw new Error(res.error || "Could not draft email with AI");
              }
              return {
                subject: res.data.subject,
                bodyEn: res.data.bodyEn,
                bodyTh: res.data.bodyTh,
              };
            }}
            onDiscard={() => {
              setIsComposerOpen(false);
              setSendError(null);
            }}
            onSubmit={handleSendSubmit}
          />
        )}

        <div ref={bottomAnchorRef} />
      </ScrollableOverviewViewport>
    </div>
  );
});
