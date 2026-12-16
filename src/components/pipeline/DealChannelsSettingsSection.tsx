"use client";

import React, { useState } from "react";
import Image from "next/image";
import useSWR, { useSWRConfig } from "swr";
import { Check, Loader2, Plus, Unlink } from "lucide-react";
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
  type AccountChatInboxResponse,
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

const INPUT_CLASS =
  "w-full bg-[#2C2E30] border border-[#3A3B3C]/80 rounded-lg px-2.5 py-1.5 text-[13px] text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-[#C7F33C] transition-colors";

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

  const [showAddWa, setShowAddWa] = useState(false);
  const [waPhone, setWaPhone] = useState("");
  const [waLabel, setWaLabel] = useState("");
  const [isAddingWa, setIsAddingWa] = useState(false);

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

  const handleConnectWa = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!waPhone.trim() || isAddingWa) return;
    setIsAddingWa(true);
    try {
      const res = await connectAccountWhatsAppAction({
        companyId,
        dealId,
        phone: waPhone.trim(),
        displayName: waLabel.trim() || accountName,
      });
      if (!res.success) {
        toast({ title: "Cannot connect WhatsApp", description: res.error || "Failed", type: "error" });
        return;
      }
      setWaPhone("");
      setWaLabel("");
      setShowAddWa(false);
      await mutateWa();
      syncAllChannelCaches();
      toast({ title: "WhatsApp connected", description: "WhatsApp tab is now active.", type: "success" });
    } finally {
      setIsAddingWa(false);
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
        toast({ title: "Cannot connect LINE group", description: res.error || "Failed", type: "error" });
        return;
      }
      setSelectedLineId("");
      setShowAddLine(false);
      await mutateLine();
      syncAllChannelCaches();
      toast({ title: "LINE group connected", description: "Read-only LINE tab is now active.", type: "success" });
    } finally {
      setIsAddingLine(false);
    }
  };

  const handleDisconnectThread = async (threadId: string, label: string, kind: "wa" | "line") => {
    if (disconnectingId) return;
    setDisconnectingId(threadId);
    try {
      const res = await disconnectAccountChatThreadAction({ threadId, companyId, dealId });
      if (!res.success) {
        toast({ title: "Disconnect failed", description: res.error || "Failed", type: "error" });
        return;
      }
      if (kind === "wa") await mutateWa();
      else await mutateLine();
      syncAllChannelCaches();
      toast({ title: "Channel disconnected", description: `${label} disconnected.`, type: "info" });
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
        toast({ title: "Failed to disconnect", description: res.error || "Error", type: "error" });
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
  const suggestedPhones = waRes?.data?.suggestedPhones ?? [];
  const lineThreads = lineRes?.data?.threads ?? [];
  const lineOptions = (lineRes?.data?.availableLineGroups ?? []).map((g) => ({
    value: g.id,
    label: `${g.displayName}${g.pinnedOpportunityTopic ? ` (${g.pinnedOpportunityTopic})` : ""}`,
  }));
  const mailboxes = gmailRes?.data?.mailboxes ?? [];
  const matchedEmails = gmailRes?.data?.matchedAddresses ?? [];

  return (
    <div className="space-y-4">
      {/* 1. Gmail Section */}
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
              Edit customer emails
            </button>
          )}
        </div>

        {!companyId ? (
          <p className="text-xs text-slate-400">
            Link an Account to this card to match Gmail threads automatically.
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
                        {slot === "primary" ? "Shared with Radar & CRM" : "Additional CRM mailbox"}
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
            <p className="pt-2 text-[11px] text-slate-400">
              {matchedEmails.length > 0
                ? `Matching: ${matchedEmails.slice(0, 3).join(", ")}${matchedEmails.length > 3 ? ` +${matchedEmails.length - 3}` : ""}`
                : "No customer email on Account yet — add one to enable the Gmail tab."}
            </p>
          </div>
        )}
      </section>

      {/* 2. WhatsApp Section */}
      <section className="pt-3.5 border-t border-[#3A3B3C]/60 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
            <Image src="/whatsapp-icon.svg" alt="" width={13} height={13} unoptimized />
            <span>WhatsApp</span>
            {waThreads.length > 0 && (
              <span className="text-slate-500 font-normal tabular-nums">{waThreads.length}</span>
            )}
          </h3>
          <button
            type="button"
            onClick={() => setShowAddWa((v) => !v)}
            className="inline-flex items-center gap-1 text-[11px] font-medium text-[#C7F33C] hover:underline cursor-pointer"
          >
            <Plus className="w-3 h-3" />
            <span>{showAddWa ? "Cancel" : "Connect"}</span>
          </button>
        </div>

        {showAddWa && (
          <form onSubmit={handleConnectWa} className="space-y-2 pb-2 border-b border-[#3A3B3C]/60">
            <input
              type="text"
              value={waPhone}
              onChange={(e) => setWaPhone(e.target.value)}
              placeholder="Customer WhatsApp (e.g. +66812345678)"
              className={INPUT_CLASS}
            />
            <input
              type="text"
              value={waLabel}
              onChange={(e) => setWaLabel(e.target.value)}
              placeholder={`Contact name (default: ${accountName})`}
              className={INPUT_CLASS}
            />
            {suggestedPhones.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] text-slate-400">Suggested:</span>
                {suggestedPhones.map((ph) => (
                  <button
                    key={ph}
                    type="button"
                    onClick={() => setWaPhone(ph)}
                    className="px-2 py-0.5 rounded-full border border-[#4E4F50] hover:bg-[#3A3B3C] text-[11px] font-mono text-slate-200 cursor-pointer"
                  >
                    {ph}
                  </button>
                ))}
              </div>
            )}
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={isAddingWa || !waPhone.trim()}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#C7F33C] hover:bg-[#b5dc35] text-black text-xs font-semibold cursor-pointer disabled:opacity-40"
              >
                {isAddingWa ? <Loader2 className="w-3 h-3 animate-spin" /> : <Check className="w-3 h-3" />}
                <span>Connect WhatsApp</span>
              </button>
            </div>
          </form>
        )}

        {loadingWa && !waRes ? (
          <div className="h-7 rounded-lg bg-[#2C2E30] animate-pulse" />
        ) : waThreads.length === 0 ? (
          <p className="text-xs text-slate-500">No WhatsApp number connected to this Account.</p>
        ) : (
          <div className="divide-y divide-[#3A3B3C]/60">
            {waThreads.map((t) => (
              <div key={t.id} className="py-2 first:pt-0 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-xs font-medium text-slate-100 truncate">{t.displayName}</p>
                  {t.phoneE164 && (
                    <p className="text-[11px] font-mono text-slate-400">{t.phoneE164}</p>
                  )}
                </div>
                <button
                  type="button"
                  disabled={disconnectingId === t.id}
                  onClick={() => void handleDisconnectThread(t.id, t.displayName, "wa")}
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
                Invite <span className="font-mono text-slate-200">{lineRes?.data?.botBasicId || "@694nilze"}</span>{" "}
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
                    {isAddingLine ? <Loader2 className="w-3 h-3 animate-spin" /> : <Check className="w-3 h-3" />}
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
