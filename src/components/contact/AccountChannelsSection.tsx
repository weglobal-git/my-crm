"use client";

import React, { useState } from "react";
import Image from "next/image";
import useSWR, { useSWRConfig } from "swr";
import { Check, Link2, Loader2, Plus, Unlink } from "lucide-react";
import {
  connectAccountLineGroupAction,
  connectAccountWhatsAppAction,
  disconnectAccountChatThreadAction,
} from "@/lib/actions/account-inbox";
import {
  fetchAccountChatInboxGet,
  fetchAccountGmailStatusGet,
} from "@/lib/pipeline-drawer-fetchers";
import {
  accountChatInboxKey,
  dealChannelSummaryKey,
  normalizeWhatsAppInputE164,
  type AccountChatInboxResponse,
  type AccountPhoneCandidateDTO,
} from "@/lib/inbox/account-inbox-core";
import type {
  AccountGmailStatusResponse,
  GmailMailboxSlot,
} from "@/lib/gmail/account-gmail-core";
import { FlatSelect } from "@/components/ui/FormControls";
import { useDialog } from "@/providers/DialogProvider";

export interface AccountMatchedEmailItem {
  email: string;
  source: "COMPANY" | "PEOPLE";
  label: string;
}

export interface AccountSavedPhoneItem {
  phoneE164: string;
  rawPhone: string;
  label: string;
  source: "ACCOUNT" | "CONTACT";
}

export interface AccountChannelsSectionProps {
  companyId: string;
  dealId?: string | null;
  accountName: string;
  matchedEmails: AccountMatchedEmailItem[];
  matchedDomains: string[];
  savedPhones: AccountSavedPhoneItem[];
  canManageMailboxes: boolean;
  returnTo?: string;
}

function buildAuthHref(slot: GmailMailboxSlot, returnTo: string): string {
  return `/api/plan/gmail/auth?slot=${slot}&returnTo=${encodeURIComponent(returnTo)}`;
}

function ChannelIconBadge({
  src,
  alt,
  status,
}: {
  src: string;
  alt: string;
  status: "active" | "inactive" | "warning";
}) {
  const dotColor =
    status === "active"
      ? "bg-emerald-400"
      : status === "warning"
        ? "bg-amber-400"
        : "bg-slate-600";

  return (
    <div className="relative w-8 h-8 rounded-full bg-[#303134] border border-[#3A3B3C]/80 shrink-0 flex items-center justify-center">
      <Image src={src} alt={alt} width={15} height={15} unoptimized />
      <span
        className={`absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full border-2 border-[#252728] ${dotColor}`}
      />
    </div>
  );
}

/**
 * Account-level Connections section (Gmail, WhatsApp, LINE Group Read-Only)
 * embedded cleanly inside `Account > Profile` with symmetrical 32px left icon badges
 * aligned 1:1 with `AccountPeopleSection`.
 */
export const AccountChannelsSection = React.memo(function AccountChannelsSection({
  companyId,
  dealId = null,
  accountName,
  matchedEmails,
  matchedDomains,
  savedPhones,
  canManageMailboxes,
  returnTo = "/pipeline",
}: AccountChannelsSectionProps) {
  const { mutate: globalMutate } = useSWRConfig();
  const { toast } = useDialog();

  const [connectingPhone, setConnectingPhone] = useState<string | null>(null);
  const [showAddLine, setShowAddLine] = useState(false);
  const [selectedLineId, setSelectedLineId] = useState("");
  const [isAddingLine, setIsAddingLine] = useState(false);
  const [disconnectingId, setDisconnectingId] = useState<string | null>(null);

  const waKey = accountChatInboxKey(companyId, dealId, "whatsapp", true);
  const lineKey = accountChatInboxKey(companyId, dealId, "line", true);

  const { data: waRes, mutate: mutateWa, isLoading: loadingWa } = useSWR<{
    success: boolean;
    data?: AccountChatInboxResponse;
  }>(
    waKey,
    () => fetchAccountChatInboxGet({ companyId, dealId, channel: "whatsapp" }),
    { revalidateOnFocus: false, dedupingInterval: 10_000 }
  );

  const { data: lineRes, mutate: mutateLine, isLoading: loadingLine } = useSWR<{
    success: boolean;
    data?: AccountChatInboxResponse;
  }>(
    lineKey,
    () => fetchAccountChatInboxGet({ companyId, dealId, channel: "line" }),
    { revalidateOnFocus: false, dedupingInterval: 10_000 }
  );

  const { data: gmailStatusRes, isLoading: loadingGmail } = useSWR<{
    success: boolean;
    data?: AccountGmailStatusResponse;
  }>(
    ["account-gmail-status"],
    () => fetchAccountGmailStatusGet(),
    { revalidateOnFocus: false, dedupingInterval: 60_000 }
  );

  const syncAllChannelCaches = () => {
    if (dealId) {
      const sumKey = dealChannelSummaryKey(dealId, companyId, true);
      if (sumKey) void globalMutate(sumKey);
    }
    void globalMutate(
      (key) =>
        Array.isArray(key) &&
        (key[0] === "account-chat-inbox" ||
          key[0] === "account-gmail-status" ||
          key[0] === "account-gmail-inbox" ||
          key[0] === "deal-channel-summary" ||
          key[0] === "deal-ai-overview")
    );
  };

  const handleConnectAccountPhone = async (candidate: AccountPhoneCandidateDTO) => {
    if (connectingPhone) return;
    setConnectingPhone(candidate.phoneE164);
    try {
      const res = await connectAccountWhatsAppAction({
        companyId,
        dealId,
        phone: candidate.phoneE164,
        displayName: candidate.label || accountName,
      });
      if (!res.success) {
        toast({
          title: "Cannot connect WhatsApp",
          description: res.error || "Failed",
          type: "error",
        });
        return;
      }
      await mutateWa();
      syncAllChannelCaches();
      toast({
        title: "WhatsApp connected",
        description: `${candidate.label} (${candidate.phoneE164}) is now active.`,
        type: "success",
      });
    } finally {
      setConnectingPhone(null);
    }
  };

  const handleConnectLine = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedLineId || isAddingLine) return;
    setIsAddingLine(true);
    try {
      const res = await connectAccountLineGroupAction({
        threadId: selectedLineId,
        companyId,
        dealId,
      });
      if (!res.success) {
        toast({
          title: "Cannot connect LINE group",
          description: res.error || "Failed",
          type: "error",
        });
        return;
      }
      setSelectedLineId("");
      setShowAddLine(false);
      await mutateLine();
      syncAllChannelCaches();
      toast({
        title: "LINE group connected",
        description: "Read-only LINE channel is now active for this account.",
        type: "success",
      });
    } finally {
      setIsAddingLine(false);
    }
  };

  const handleDisconnectThread = async (
    threadId: string,
    label: string,
    kind: "wa" | "line"
  ) => {
    if (disconnectingId) return;
    setDisconnectingId(threadId);
    try {
      const res = await disconnectAccountChatThreadAction({
        threadId,
        companyId,
        dealId,
      });
      if (!res.success) {
        toast({
          title: "Disconnect failed",
          description: res.error || "Failed",
          type: "error",
        });
        return;
      }
      if (kind === "wa") await mutateWa();
      else await mutateLine();
      syncAllChannelCaches();
      toast({
        title: "Channel disconnected",
        description: `${label} disconnected.`,
        type: "info",
      });
    } finally {
      setDisconnectingId(null);
    }
  };

  const waThreads = waRes?.data?.threads ?? [];
  const boundThreadIdByPhone = new Map<string, string>();
  for (const t of waThreads) {
    const norm = normalizeWhatsAppInputE164(t.phoneE164 || t.externalThreadId);
    if (norm && !boundThreadIdByPhone.has(norm)) {
      boundThreadIdByPhone.set(norm, t.id);
    }
  }

  // Always derive WhatsApp candidates directly from the freshly saved Account overview
  // (Company + People phones) merged with live bound thread status for 0ms post-save sync.
  const accountPhones: AccountPhoneCandidateDTO[] = savedPhones.map((item) => {
    const threadId = boundThreadIdByPhone.get(item.phoneE164) ?? null;
    return {
      phoneE164: item.phoneE164,
      rawPhone: item.rawPhone,
      label: item.label,
      source: item.source,
      connected: Boolean(threadId),
      threadId,
    };
  });
  const accountPhoneSet = new Set(accountPhones.map((p) => p.phoneE164));
  const legacyWaThreads = waThreads.filter((t) => {
    const norm = normalizeWhatsAppInputE164(t.phoneE164 || t.externalThreadId);
    return !norm || !accountPhoneSet.has(norm);
  });

  const lineThreads = lineRes?.data?.threads ?? [];
  const lineOptions = (lineRes?.data?.availableLineGroups ?? []).map((g) => ({
    value: g.id,
    label: `${g.displayName}${g.pinnedOpportunityTopic ? ` (${g.pinnedOpportunityTopic})` : ""}`,
  }));

  const connectedMailboxes = (gmailStatusRes?.data?.mailboxes ?? []).filter(
    (m) => m.connected && m.emailAddress
  );
  const mailboxLabel = connectedMailboxes.map((m) => m.emailAddress).join(", ");
  const isGmailSyncing = connectedMailboxes.length > 0 && matchedEmails.length > 0;

  const connectedCount =
    (isGmailSyncing ? 1 : 0) +
    (waThreads.length > 0 ? 1 : 0) +
    (lineThreads.length > 0 ? 1 : 0);

  return (
    <section
      id="account-channels-section"
      className="pt-4 border-t border-[#3A3B3C]/60 space-y-2 scroll-mt-3"
    >
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
          <Link2 className="w-3 h-3 text-slate-500" />
          <span>Channels</span>
          {connectedCount > 0 && (
            <span className="text-slate-500 tabular-nums font-normal">
              {connectedCount} active
            </span>
          )}
        </h3>
        {lineThreads.length > 0 && (
          <button
            type="button"
            onClick={() => setShowAddLine((v) => !v)}
            className="inline-flex items-center gap-1 text-[11px] font-medium text-[#C7F33C] hover:text-[#d7ff5b] transition-colors cursor-pointer"
          >
            <Plus className="w-3 h-3" />
            <span>{showAddLine ? "Cancel" : "Add LINE Group"}</span>
          </button>
        )}
      </div>

      {/* Unified Symmetrical Channel Rows (32px left icon badge matching People rows) */}
      <div className="divide-y divide-[#3A3B3C]/45">
        {/* 1. Gmail Rows */}
        {loadingGmail && !gmailStatusRes ? (
          <div className="flex items-center gap-3 py-2.5">
            <ChannelIconBadge src="/gmail-icon.svg" alt="Gmail" status="inactive" />
            <div className="h-4 w-44 rounded bg-[#2C2E30] animate-pulse" />
          </div>
        ) : connectedMailboxes.length === 0 ? (
          <div className="flex items-center gap-3 py-2.5 px-1 -mx-1">
            <ChannelIconBadge src="/gmail-icon.svg" alt="Gmail" status="inactive" />
            <div className="min-w-0 flex-1">
              <p className="text-[13px] font-medium text-slate-200 truncate">Gmail</p>
              <p className="text-[11.5px] text-slate-400 truncate">
                No company mailbox connected yet
              </p>
            </div>
            {canManageMailboxes && (
              <a
                href={buildAuthHref("primary", returnTo)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#C7F33C]/12 border border-[#C7F33C]/25 hover:bg-[#C7F33C]/20 text-[11px] font-medium text-[#C7F33C] transition-colors shrink-0"
              >
                <Plus className="w-3 h-3" />
                <span>Connect</span>
              </a>
            )}
          </div>
        ) : matchedEmails.length === 0 ? (
          <div className="flex items-center gap-3 py-2.5 px-1 -mx-1">
            <ChannelIconBadge src="/gmail-icon.svg" alt="Gmail" status="inactive" />
            <div className="min-w-0 flex-1">
              <p className="text-[13px] font-medium text-slate-200 truncate">Gmail</p>
              <p className="text-[11.5px] text-slate-400 truncate">
                Add an email above to sync via {mailboxLabel}
              </p>
            </div>
            <span className="text-[11px] font-medium text-slate-500 px-2.5 py-0.5 rounded-full border border-[#3A3B3C]/80 shrink-0">
              Waiting
            </span>
          </div>
        ) : (
          matchedEmails.map((item, idx) => (
            <div
              key={item.email}
              className="flex items-center gap-3 py-2.5 px-1 -mx-1"
            >
              <ChannelIconBadge src="/gmail-icon.svg" alt="Gmail" status="active" />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="text-[13px] font-medium text-slate-100 truncate">
                    {item.email}
                  </span>
                  <span className="text-[11px] text-slate-500 truncate shrink-0">
                    · {item.source === "COMPANY" ? "Company" : item.label}
                  </span>
                </div>
                <p className="text-[11.5px] text-slate-400 mt-0.5 truncate">
                  via {mailboxLabel}
                  {idx === 0 && matchedDomains.length > 0
                    ? ` · ${matchedDomains.map((d) => `@${d}`).join(", ")}`
                    : ""}
                </p>
              </div>
              <span className="text-[11px] font-medium text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-2.5 py-0.5 rounded-full shrink-0">
                Auto-sync
              </span>
            </div>
          ))
        )}

        {/* 2. WhatsApp Rows */}
        {loadingWa && !waRes ? (
          <div className="flex items-center gap-3 py-2.5">
            <ChannelIconBadge src="/whatsapp-icon.svg" alt="WhatsApp" status="inactive" />
            <div className="h-4 w-44 rounded bg-[#2C2E30] animate-pulse" />
          </div>
        ) : accountPhones.length === 0 && legacyWaThreads.length === 0 ? (
          <div className="flex items-center gap-3 py-2.5 px-1 -mx-1">
            <ChannelIconBadge src="/whatsapp-icon.svg" alt="WhatsApp" status="inactive" />
            <div className="min-w-0 flex-1">
              <p className="text-[13px] font-medium text-slate-200 truncate">WhatsApp</p>
              <p className="text-[11.5px] text-slate-400 truncate">
                Save a phone in Company Profile or People to connect
              </p>
            </div>
            <span className="text-[11px] font-medium text-slate-500 px-2.5 py-0.5 rounded-full border border-[#3A3B3C]/80 shrink-0">
              No phone
            </span>
          </div>
        ) : (
          <>
            {accountPhones.map((item) => {
              const isBusyConnecting = connectingPhone === item.phoneE164;
              const isBusyDisconnecting = Boolean(
                item.threadId && disconnectingId === item.threadId
              );
              return (
                <div
                  key={item.phoneE164}
                  className="flex items-center gap-3 py-2.5 px-1 -mx-1"
                >
                  <ChannelIconBadge
                    src="/whatsapp-icon.svg"
                    alt="WhatsApp"
                    status={item.connected ? "active" : "inactive"}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="text-[13px] font-medium text-slate-100 truncate">
                        {item.label}
                      </span>
                      <span className="text-[11px] text-slate-500 shrink-0">
                        · {item.source === "CONTACT" ? "People" : "Company"}
                      </span>
                    </div>
                    <p className="text-[11.5px] font-mono text-slate-400 mt-0.5 truncate">
                      {item.phoneE164}
                    </p>
                  </div>
                  {item.connected && item.threadId ? (
                    <button
                      type="button"
                      disabled={isBusyDisconnecting}
                      onClick={() =>
                        void handleDisconnectThread(item.threadId!, item.label, "wa")
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full border border-[#4E4F50] hover:border-rose-500/40 hover:text-rose-300 text-[11px] text-slate-300 transition-colors cursor-pointer shrink-0 disabled:opacity-40"
                    >
                      {isBusyDisconnecting ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <Unlink className="w-3 h-3" />
                      )}
                      <span>Disconnect</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={Boolean(connectingPhone)}
                      onClick={() => void handleConnectAccountPhone(item)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#C7F33C]/12 border border-[#C7F33C]/25 hover:bg-[#C7F33C]/20 text-[11px] font-medium text-[#C7F33C] transition-colors cursor-pointer shrink-0 disabled:opacity-40"
                    >
                      {isBusyConnecting ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <Check className="w-3 h-3" />
                      )}
                      <span>{isBusyConnecting ? "Connecting..." : "Connect"}</span>
                    </button>
                  )}
                </div>
              );
            })}

            {legacyWaThreads.map((t) => (
              <div
                key={t.id}
                className="flex items-center gap-3 py-2.5 px-1 -mx-1"
              >
                <ChannelIconBadge
                  src="/whatsapp-icon.svg"
                  alt="WhatsApp"
                  status="warning"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="text-[13px] font-medium text-slate-100 truncate">
                      {t.displayName}
                    </span>
                    <span className="text-[10.5px] font-medium text-amber-400 shrink-0">
                      · Not in Account
                    </span>
                  </div>
                  {t.phoneE164 && (
                    <p className="text-[11.5px] font-mono text-slate-400 mt-0.5 truncate">
                      {t.phoneE164}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  disabled={disconnectingId === t.id}
                  onClick={() => void handleDisconnectThread(t.id, t.displayName, "wa")}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full border border-[#4E4F50] hover:border-rose-500/40 hover:text-rose-300 text-[11px] text-slate-300 transition-colors cursor-pointer shrink-0 disabled:opacity-40"
                >
                  <Unlink className="w-3 h-3" />
                  <span>Disconnect</span>
                </button>
              </div>
            ))}
          </>
        )}

        {/* 3. LINE Group Rows (Read-only) */}
        {loadingLine && !lineRes ? (
          <div className="flex items-center gap-3 py-2.5">
            <ChannelIconBadge src="/line-icon.svg" alt="LINE" status="inactive" />
            <div className="h-4 w-44 rounded bg-[#2C2E30] animate-pulse" />
          </div>
        ) : lineThreads.length === 0 ? (
          <div className="py-2.5 px-1 -mx-1 space-y-2.5">
            <div className="flex items-center gap-3">
              <ChannelIconBadge src="/line-icon.svg" alt="LINE" status="inactive" />
              <div className="min-w-0 flex-1">
                <p className="text-[13px] font-medium text-slate-200 truncate">
                  LINE Group
                </p>
                <p className="text-[11.5px] text-slate-400 truncate">
                  Read-only · No group linked yet
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowAddLine((v) => !v)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#C7F33C]/12 border border-[#C7F33C]/25 hover:bg-[#C7F33C]/20 text-[11px] font-medium text-[#C7F33C] transition-colors cursor-pointer shrink-0"
              >
                <Plus className="w-3 h-3" />
                <span>{showAddLine ? "Cancel" : "Connect"}</span>
              </button>
            </div>

            {showAddLine && (
              <form onSubmit={handleConnectLine} className="pl-11 space-y-2">
                {lineOptions.length === 0 ? (
                  <p className="text-xs text-slate-400 leading-relaxed">
                    Invite{" "}
                    <span className="font-mono text-slate-200">
                      {lineRes?.data?.botBasicId || "@694nilze"}
                    </span>{" "}
                    to the customer LINE group first, then reopen to link it here.
                  </p>
                ) : (
                  <>
                    <FlatSelect
                      value={selectedLineId}
                      onChange={setSelectedLineId}
                      options={lineOptions}
                      placeholder="Select a LINE group..."
                      ariaLabel="Select a LINE group"
                    />
                    <div className="flex justify-end">
                      <button
                        type="submit"
                        disabled={isAddingLine || !selectedLineId}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full bg-[#C7F33C] hover:bg-[#b5dc35] text-black text-xs font-semibold cursor-pointer disabled:opacity-40"
                      >
                        {isAddingLine ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <Check className="w-3 h-3" />
                        )}
                        <span>Connect Group</span>
                      </button>
                    </div>
                  </>
                )}
              </form>
            )}
          </div>
        ) : (
          <>
            {lineThreads.map((t) => (
              <div
                key={t.id}
                className="flex items-center gap-3 py-2.5 px-1 -mx-1"
              >
                <ChannelIconBadge src="/line-icon.svg" alt="LINE" status="active" />
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] font-medium text-slate-100 truncate">
                    {t.displayName}
                  </p>
                  <p className="text-[11.5px] text-slate-400 mt-0.5 truncate">
                    LINE Group · Read-only
                  </p>
                </div>
                <button
                  type="button"
                  disabled={disconnectingId === t.id}
                  onClick={() => void handleDisconnectThread(t.id, t.displayName, "line")}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full border border-[#4E4F50] hover:border-rose-500/40 hover:text-rose-300 text-[11px] text-slate-300 transition-colors cursor-pointer shrink-0"
                >
                  <Unlink className="w-3 h-3" />
                  <span>Disconnect</span>
                </button>
              </div>
            ))}

            {showAddLine && (
              <form onSubmit={handleConnectLine} className="pl-11 py-2.5 space-y-2">
                {lineOptions.length === 0 ? (
                  <p className="text-xs text-slate-400 leading-relaxed">
                    Invite{" "}
                    <span className="font-mono text-slate-200">
                      {lineRes?.data?.botBasicId || "@694nilze"}
                    </span>{" "}
                    to the customer LINE group first, then reopen to link it here.
                  </p>
                ) : (
                  <>
                    <FlatSelect
                      value={selectedLineId}
                      onChange={setSelectedLineId}
                      options={lineOptions}
                      placeholder="Select a LINE group..."
                      ariaLabel="Select a LINE group"
                    />
                    <div className="flex justify-end">
                      <button
                        type="submit"
                        disabled={isAddingLine || !selectedLineId}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full bg-[#C7F33C] hover:bg-[#b5dc35] text-black text-xs font-semibold cursor-pointer disabled:opacity-40"
                      >
                        {isAddingLine ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <Check className="w-3 h-3" />
                        )}
                        <span>Connect Group</span>
                      </button>
                    </div>
                  </>
                )}
              </form>
            )}
          </>
        )}
      </div>
    </section>
  );
});
