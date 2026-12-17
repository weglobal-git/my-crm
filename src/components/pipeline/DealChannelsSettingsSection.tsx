"use client";

import React, { useState } from "react";
import Image from "next/image";
import useSWR, { useSWRConfig } from "swr";
import { ArrowRight, Check, Loader2, Plus, Unlink } from "lucide-react";
import {
  connectAccountLineGroupAction,
  connectAccountWhatsAppAction,
  disconnectAccountChatThreadAction,
} from "@/lib/actions/account-inbox";
import { disconnectAccountGmailMailboxAction } from "@/lib/actions/account-gmail";
import {
  fetchAccountChatInboxGet,
  fetchAccountGmailHistoryGet,
} from "@/lib/pipeline-drawer-fetchers";
import {
  accountChatInboxKey,
  dealChannelSummaryKey,
  normalizeWhatsAppInputE164,
  type AccountChatInboxResponse,
  type AccountPhoneCandidateDTO,
} from "@/lib/inbox/account-inbox-core";
import type {
  AccountGmailHistoryResponse,
  GmailMailboxSlot,
} from "@/lib/gmail/account-gmail-core";
import { FlatSelect } from "@/components/ui/FormControls";
import { useDialog } from "@/providers/DialogProvider";

export interface DealChannelsSettingsSectionProps {
  dealId: string;
  companyId: string | null;
  accountName: string;
  canManageMailboxes: boolean;
  onNavigateToAccount?: () => void;
}

function buildAuthHref(slot: GmailMailboxSlot): string {
  return `/api/plan/gmail/auth?slot=${slot}&returnTo=${encodeURIComponent("/pipeline")}`;
}

export const DealChannelsSettingsSection = React.memo(function DealChannelsSettingsSection({
  dealId,
  companyId,
  accountName,
  canManageMailboxes,
  onNavigateToAccount,
}: DealChannelsSettingsSectionProps) {
  const { mutate: globalMutate } = useSWRConfig();
  const { toast } = useDialog();

  const [connectingPhone, setConnectingPhone] = useState<string | null>(null);

  const [showAddLine, setShowAddLine] = useState(false);
  const [selectedLineId, setSelectedLineId] = useState("");
  const [isAddingLine, setIsAddingLine] = useState(false);

  const [disconnectingId, setDisconnectingId] = useState<string | null>(null);
  const [disconnectingSlot, setDisconnectingSlot] = useState<GmailMailboxSlot | null>(null);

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

  const { data: gmailRes, mutate: mutateGmail, isLoading: loadingGmail } = useSWR<{
    success: boolean;
    data?: AccountGmailHistoryResponse;
  }>(
    companyId ? ["account-gmail-inbox", companyId, ""] : null,
    () => fetchAccountGmailHistoryGet({ companyId: companyId!, dealId }),
    { revalidateOnFocus: false, dedupingInterval: 30_000 }
  );

  const syncAllChannelCaches = () => {
    const sumKey = dealChannelSummaryKey(dealId, companyId, true);
    if (sumKey) void globalMutate(sumKey);
    void globalMutate(
      (key) =>
        Array.isArray(key) &&
        (key[0] === "account-chat-inbox" ||
          key[0] === "account-gmail-inbox" ||
          key[0] === "deal-channel-summary" ||
          key[0] === "deal-ai-overview")
    );
  };

  const handleConnectAccountPhone = async (candidate: AccountPhoneCandidateDTO) => {
    if (!companyId || connectingPhone) return;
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
        description: "Read-only LINE tab is now active.",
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
      const res = await disconnectAccountChatThreadAction({ threadId, companyId, dealId });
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

  const handleDisconnectMailbox = async (slot: GmailMailboxSlot) => {
    if (disconnectingSlot) return;
    setDisconnectingSlot(slot);
    try {
      const res = await disconnectAccountGmailMailboxAction(slot);
      if (!res.success) {
        toast({
          title: "Failed to disconnect",
          description: res.error || "Error",
          type: "error",
        });
        return;
      }
      await mutateGmail();
      syncAllChannelCaches();
      toast({ title: "Gmail disconnected", type: "info" });
    } finally {
      setDisconnectingSlot(null);
    }
  };

  const waThreads = waRes?.data?.threads ?? [];
  const accountPhones = waRes?.data?.accountPhones ?? [];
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
  const mailboxes = gmailRes?.data?.mailboxes ?? [];
  const matchedEmails = gmailRes?.data?.matchedAddresses ?? [];

  return (
    <div className="space-y-4">
      {/* 1. Gmail Section (Account-only customer emails) */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
            <Image src="/gmail-icon.svg" alt="" width={13} height={13} unoptimized />
            <span>Gmail</span>
          </h3>
          {onNavigateToAccount && (
            <button
              type="button"
              onClick={onNavigateToAccount}
              className="text-[11px] font-medium text-[#C7F33C] hover:underline cursor-pointer"
            >
              Manage in Account
            </button>
          )}
        </div>

        {!companyId ? (
          <p className="text-xs text-slate-400">
            Link an Account to this card to match Gmail threads from Account emails.
          </p>
        ) : loadingGmail && !gmailRes ? (
          <div className="h-8 rounded-lg bg-[#2C2E30] animate-pulse" />
        ) : (
          <div className="divide-y divide-[#3A3B3C]/60">
            {(["primary", "secondary"] as const).map((slot) => {
              const mb = mailboxes.find((m) => m.slot === slot);
              const isConnected = Boolean(mb?.connected && mb.emailAddress);
              return (
                <div key={slot} className="py-2 first:pt-0 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                        isConnected ? "bg-emerald-400" : "bg-slate-600"
                      }`}
                    />
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-slate-100 truncate">
                        {isConnected
                          ? mb?.emailAddress
                          : slot === "primary"
                            ? "Primary Mailbox (export@)"
                            : "Secondary Mailbox (salesexport@)"}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {slot === "primary"
                          ? "Shared with Radar & CRM"
                          : "Additional CRM mailbox"}
                      </p>
                    </div>
                  </div>
                  {canManageMailboxes &&
                    (isConnected ? (
                      <button
                        type="button"
                        disabled={disconnectingSlot === slot}
                        onClick={() => void handleDisconnectMailbox(slot)}
                        className="px-2.5 py-1 rounded-full border border-[#4E4F50] hover:border-rose-500/40 hover:text-rose-300 text-[11px] text-slate-300 transition-colors cursor-pointer shrink-0"
                      >
                        {disconnectingSlot === slot ? "..." : "Disconnect"}
                      </button>
                    ) : (
                      <a
                        href={buildAuthHref(slot)}
                        className="px-2.5 py-1 rounded-full bg-[#C7F33C]/12 border border-[#C7F33C]/25 hover:bg-[#C7F33C]/20 text-[11px] font-medium text-[#C7F33C] transition-colors shrink-0"
                      >
                        Connect
                      </a>
                    ))}
                </div>
              );
            })}

            <div className="pt-2 flex items-center justify-between gap-2">
              <p className="text-[11px] text-slate-400 min-w-0 truncate">
                {matchedEmails.length > 0
                  ? `From Account: ${matchedEmails.slice(0, 3).join(", ")}${matchedEmails.length > 3 ? ` +${matchedEmails.length - 3}` : ""}`
                  : "No email saved on Account tab yet."}
              </p>
              {matchedEmails.length === 0 && onNavigateToAccount && (
                <button
                  type="button"
                  onClick={onNavigateToAccount}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-[#C7F33C] hover:underline shrink-0 cursor-pointer"
                >
                  <span>Add email</span>
                  <ArrowRight className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>
        )}
      </section>

      {/* 2. WhatsApp Section (Strictly synced from Account tab phones — 1-click Connect/Disconnect) */}
      <section className="pt-3.5 border-t border-[#3A3B3C]/60 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
            <Image src="/whatsapp-icon.svg" alt="" width={13} height={13} unoptimized />
            <span>WhatsApp</span>
            {waThreads.length > 0 && (
              <span className="text-slate-500 font-normal tabular-nums">{waThreads.length}</span>
            )}
          </h3>
          {onNavigateToAccount && (
            <button
              type="button"
              onClick={onNavigateToAccount}
              className="text-[11px] font-medium text-[#C7F33C] hover:underline cursor-pointer"
            >
              Manage in Account
            </button>
          )}
        </div>

        {!companyId ? (
          <p className="text-xs text-slate-400">
            Link an Account to this card to connect WhatsApp from Account phone numbers.
          </p>
        ) : loadingWa && !waRes ? (
          <div className="h-8 rounded-lg bg-[#2C2E30] animate-pulse" />
        ) : accountPhones.length === 0 && legacyWaThreads.length === 0 ? (
          <div className="flex items-center justify-between gap-2 py-1">
            <p className="text-xs text-slate-400">
              No phone saved on Account tab yet.
            </p>
            {onNavigateToAccount && (
              <button
                type="button"
                onClick={onNavigateToAccount}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#C7F33C]/12 border border-[#C7F33C]/25 hover:bg-[#C7F33C]/20 text-[11px] font-medium text-[#C7F33C] transition-colors shrink-0 cursor-pointer"
              >
                <span>Add in Account</span>
                <ArrowRight className="w-3 h-3" />
              </button>
            )}
          </div>
        ) : (
          <div className="divide-y divide-[#3A3B3C]/60">
            {accountPhones.map((item) => {
              const isBusyConnecting = connectingPhone === item.phoneE164;
              const isBusyDisconnecting = Boolean(
                item.threadId && disconnectingId === item.threadId
              );
              return (
                <div
                  key={item.phoneE164}
                  className="py-2 first:pt-0 flex items-center justify-between gap-2"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                        item.connected ? "bg-emerald-400" : "bg-slate-600"
                      }`}
                    />
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-slate-100 truncate">
                        {item.label}
                        <span className="ml-1.5 text-[10px] font-normal text-slate-500">
                          {item.source === "CONTACT" ? "People" : "Account"}
                        </span>
                      </p>
                      <p className="text-[11px] font-mono text-slate-400">{item.phoneE164}</p>
                    </div>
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
                className="py-2 flex items-center justify-between gap-2"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className="w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0" />
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-slate-100 truncate">
                      {t.displayName}
                      <span className="ml-1.5 text-[10px] font-normal text-amber-400">
                        Not in Account
                      </span>
                    </p>
                    {t.phoneE164 && (
                      <p className="text-[11px] font-mono text-slate-400">{t.phoneE164}</p>
                    )}
                  </div>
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
          </div>
        )}
      </section>

      {/* 3. LINE Group Section (Read-Only AI Listening) */}
      <section className="pt-3.5 border-t border-[#3A3B3C]/60 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
            <Image src="/line-icon.svg" alt="" width={13} height={13} unoptimized />
            <span>LINE Group (Read-only)</span>
            {lineThreads.length > 0 && (
              <span className="text-slate-500 font-normal tabular-nums">{lineThreads.length}</span>
            )}
          </h3>
          <button
            type="button"
            onClick={() => setShowAddLine((v) => !v)}
            className="inline-flex items-center gap-1 text-[11px] font-medium text-[#C7F33C] hover:underline cursor-pointer"
          >
            <Plus className="w-3 h-3" />
            <span>{showAddLine ? "Cancel" : "Connect"}</span>
          </button>
        </div>

        {showAddLine && (
          <form onSubmit={handleConnectLine} className="space-y-2 pb-2 border-b border-[#3A3B3C]/60">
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
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#C7F33C] hover:bg-[#b5dc35] text-black text-xs font-semibold cursor-pointer disabled:opacity-40"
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

        {loadingLine && !lineRes ? (
          <div className="h-7 rounded-lg bg-[#2C2E30] animate-pulse" />
        ) : lineThreads.length === 0 ? (
          <p className="text-xs text-slate-500">No LINE group linked to this card.</p>
        ) : (
          <div className="divide-y divide-[#3A3B3C]/60">
            {lineThreads.map((t) => (
              <div key={t.id} className="py-2 first:pt-0 flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-100 truncate">{t.displayName}</span>
                <button
                  type="button"
                  disabled={disconnectingId === t.id}
                  onClick={() => void handleDisconnectThread(t.id, t.displayName, "line")}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full border border-[#4E4F50] hover:border-rose-500/40 hover:text-rose-300 text-[11px] text-slate-300 cursor-pointer shrink-0"
                >
                  <Unlink className="w-3 h-3" />
                  <span>Disconnect</span>
                </button>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
});
