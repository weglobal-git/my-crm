"use client";

import React from "react";
import Image from "next/image";
import { Check, Loader2, X } from "lucide-react";
import { FlatSelect } from "@/components/ui/FormControls";
import type {
  AccountPhoneCandidateDTO,
  ChatInboxChannel,
} from "@/lib/inbox/account-inbox-core";

export interface AccountChatConnectCardProps {
  channel: ChatInboxChannel;
  iconSrc: string;
  channelLabel: string;
  inlineDismiss: boolean;
  onDismiss: () => void;
  unconnectedPhones: AccountPhoneCandidateDTO[];
  lineGroupOptions: Array<{ value: string; label: string }>;
  selectedLineGroupId: string;
  onChangeSelectedLineGroupId: (val: string) => void;
  botBasicId?: string;
  isConnecting: boolean;
  onConnectWhatsAppCandidate: (phone: string, label: string) => void;
  onConnectLineGroup: (e: React.FormEvent) => void;
}

/**
 * Shared inline connect form for AccountChatInboxView (WhatsApp phone candidates & LINE groups).
 */
export const AccountChatConnectCard = React.memo(function AccountChatConnectCard({
  channel,
  iconSrc,
  channelLabel,
  inlineDismiss,
  onDismiss,
  unconnectedPhones,
  lineGroupOptions,
  selectedLineGroupId,
  onChangeSelectedLineGroupId,
  botBasicId,
  isConnecting,
  onConnectWhatsAppCandidate,
  onConnectLineGroup,
}: AccountChatConnectCardProps) {
  return (
    <form
      onSubmit={channel === "line" ? onConnectLineGroup : (e) => e.preventDefault()}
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
              : `Invite ${botBasicId || "@694nilze"} to a customer group for read-only AI listening (0 Push credit).`}
          </p>
        </div>
        {inlineDismiss && (
          <button
            type="button"
            onClick={onDismiss}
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
                    onClick={() => onConnectWhatsAppCandidate(item.phoneE164, item.label)}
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
                {botBasicId || "@694nilze"}
              </span>{" "}
              to the customer&apos;s LINE group, then refresh.
            </p>
          ) : (
            <>
              <FlatSelect
                value={selectedLineGroupId}
                onChange={onChangeSelectedLineGroupId}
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
});
