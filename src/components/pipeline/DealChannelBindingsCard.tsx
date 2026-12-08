'use client';

import React, { useState } from 'react';
import Image from 'next/image';
import useSWR from 'swr';
import {
  Check,
  Loader2,
  Phone,
  Plus,
  Unlink,
  X,
} from 'lucide-react';
import {
  bindChannelToDeal,
  getDealChannelBindings,
  unbindChannelFromDeal,
} from '@/lib/actions/ai-agent';
import {
  dealChannelsKey,
  type AiChannelPlatform,
  type DealChannelBindingsResponse,
  type DealChannelThreadDTO,
} from '@/lib/ai-agent/types';

export interface DealChannelBindingsCardProps {
  dealId: string;
  canManageChannels: boolean;
  toast: (options: {
    title: string;
    description?: string;
    type?: 'success' | 'error' | 'warning' | 'info';
  }) => void;
}

type BindablePlatform = 'LINE_GROUP' | 'WHATSAPP_COEX' | 'EMAIL' | 'PHONE_OFFLINE';

function ChannelBrandIcon({
  platform,
  size = 16,
}: {
  platform: AiChannelPlatform;
  size?: number;
}) {
  if (platform === 'LINE_GROUP' || platform === 'LINE_1TO1_STAFF') {
    return (
      <Image
        src="/line-icon.svg"
        alt="LINE"
        width={size}
        height={size}
        unoptimized
        className="shrink-0 object-contain"
      />
    );
  }
  if (platform === 'WHATSAPP_COEX') {
    return (
      <Image
        src="/whatsapp-icon.svg"
        alt="WhatsApp"
        width={size}
        height={size}
        unoptimized
        className="shrink-0 object-contain"
      />
    );
  }
  if (platform === 'EMAIL') {
    return (
      <Image
        src="/gmail-icon.svg"
        alt="Email"
        width={size}
        height={size}
        unoptimized
        className="shrink-0 object-contain"
      />
    );
  }
  return <Phone className="shrink-0 text-slate-300" style={{ width: size - 2, height: size - 2 }} />;
}

const PLATFORM_LABEL: Record<AiChannelPlatform, string> = {
  LINE_GROUP: 'LINE Group',
  LINE_1TO1_STAFF: 'LINE Direct',
  WHATSAPP_COEX: 'WhatsApp',
  EMAIL: 'Email',
  PHONE_OFFLINE: 'Phone',
};

function formatShortSyncTime(iso: string | null): string {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleDateString('en-GB', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'Asia/Bangkok',
    });
  } catch {
    return '';
  }
}

export function DealChannelBindingsCard({
  dealId,
  canManageChannels,
  toast,
}: DealChannelBindingsCardProps) {
  const swrKey = dealChannelsKey(dealId, 'summary', true);
  const { data: response, isLoading, mutate } = useSWR<{
    success: boolean;
    data?: DealChannelBindingsResponse;
    error?: string;
  }>(swrKey, () => getDealChannelBindings(dealId), {
    revalidateOnFocus: false,
    dedupingInterval: 10_000,
  });

  const [isPickerOpen, setIsPickerOpen] = useState(false);
  const [selectedPlatform, setSelectedPlatform] = useState<BindablePlatform>('LINE_GROUP');
  const [selectedLineGroupId, setSelectedLineGroupId] = useState('');
  const [identifierInput, setIdentifierInput] = useState('');
  const [labelInput, setLabelInput] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [removingId, setRemovingId] = useState<string | null>(null);

  const bindings = response?.data;
  const boundThreads = bindings?.boundThreads ?? [];
  const availableLineGroups = bindings?.availableLineGroups ?? [];
  const suggestedPhones = bindings?.suggestedPhones ?? [];
  const suggestedEmails = bindings?.suggestedEmails ?? [];

  const handleBind = async () => {
    if (isSaving) return;
    setIsSaving(true);
    try {
      const res = await bindChannelToDeal({
        dealId,
        platform: selectedPlatform,
        threadId: selectedPlatform === 'LINE_GROUP' ? selectedLineGroupId : undefined,
        identifier: selectedPlatform !== 'LINE_GROUP' ? identifierInput.trim() : undefined,
        displayName: labelInput.trim() || undefined,
      });
      if (!res.success) {
        toast({
          title: 'Failed to connect channel',
          description: res.error || 'Please check the details and try again.',
          type: 'error',
        });
        return;
      }
      setSelectedLineGroupId('');
      setIdentifierInput('');
      setLabelInput('');
      setIsPickerOpen(false);
      await mutate();
      toast({
        title: 'Channel connected',
        description:
          selectedPlatform === 'LINE_GROUP'
            ? 'New customer messages will be captured silently and summarized on demand.'
            : selectedPlatform === 'PHONE_OFFLINE'
            ? 'AI will prepare call guidance instead of drafting chat replies.'
            : 'Channel saved for this deal.',
        type: 'success',
      });
    } catch (err) {
      toast({
        title: 'Failed to connect channel',
        description: err instanceof Error ? err.message : 'Unexpected error',
        type: 'error',
      });
    } finally {
      setIsSaving(false);
    }
  };

  const handleUnbind = async (thread: DealChannelThreadDTO) => {
    if (removingId) return;
    setRemovingId(thread.id);
    try {
      const res = await unbindChannelFromDeal(dealId, thread.id);
      if (!res.success) {
        toast({
          title: 'Failed to disconnect channel',
          description: res.error,
          type: 'error',
        });
        return;
      }
      await mutate();
      toast({ title: 'Channel disconnected', type: 'info' });
    } finally {
      setRemovingId(null);
    }
  };

  const botBasicId = process.env.NEXT_PUBLIC_LINE_BOT_BASIC_ID || '@694nilze';

  const canSubmit =
    !isSaving &&
    (selectedPlatform === 'LINE_GROUP'
      ? Boolean(selectedLineGroupId)
      : selectedPlatform === 'PHONE_OFFLINE'
      ? Boolean(identifierInput.trim() || labelInput.trim())
      : Boolean(identifierInput.trim()));

  return (
    <div className="p-3.5 bg-[#252728] rounded-2xl border border-[#3A3B3C] flex flex-col gap-3">
      {/* Header Row */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-[11px] font-semibold text-slate-200 uppercase tracking-wider truncate">
            Channels
          </span>
          {boundThreads.length > 0 && (
            <span className="px-1.5 py-0.5 rounded-full bg-[#1C1C1D] border border-[#3A3B3C] text-[10px] font-semibold text-slate-300 tabular-nums">
              {boundThreads.length}
            </span>
          )}
        </div>
        {canManageChannels && (
          <button
            type="button"
            onClick={() => setIsPickerOpen((prev) => !prev)}
            className={`px-2.5 py-1 rounded-lg text-[11px] font-medium inline-flex items-center gap-1 border transition-colors cursor-pointer ${
              isPickerOpen
                ? 'bg-[#1C1C1D] border-[#3A3B3C] text-slate-300 hover:text-white'
                : 'bg-[#1C1C1D] border-[#4E4F50] text-slate-100 hover:bg-[#3A3B3C]'
            }`}
          >
            {isPickerOpen ? <X className="w-3 h-3" /> : <Plus className="w-3 h-3" />}
            <span>{isPickerOpen ? 'Close' : 'Connect'}</span>
          </button>
        )}
      </div>

      {/* Connected Channels List */}
      {isLoading ? (
        <div className="h-9 rounded-xl bg-[#1C1C1D] animate-pulse" />
      ) : boundThreads.length === 0 ? (
        <div className="flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl bg-[#1C1C1D] border border-[#3A3B3C]">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex items-center gap-1.5 shrink-0 opacity-80">
              <ChannelBrandIcon platform="LINE_GROUP" size={15} />
              <ChannelBrandIcon platform="WHATSAPP_COEX" size={15} />
              <ChannelBrandIcon platform="EMAIL" size={15} />
            </div>
            <span className="text-[11px] text-slate-400 truncate">
              No channel connected yet
            </span>
          </div>
          {canManageChannels && !isPickerOpen && (
            <button
              type="button"
              onClick={() => setIsPickerOpen(true)}
              className="text-[11px] font-medium text-slate-200 hover:text-[#C7F33C] transition-colors cursor-pointer shrink-0"
            >
              Add
            </button>
          )}
        </div>
      ) : (
        <div className="flex flex-col gap-1.5">
          {boundThreads.map((thread) => {
            const syncedLabel = formatShortSyncTime(thread.lastMessageAt);
            const platformLabel = PLATFORM_LABEL[thread.platform] || 'Channel';
            return (
              <div
                key={thread.id}
                className="flex items-center justify-between gap-2.5 px-3 py-2 rounded-xl bg-[#1C1C1D] border border-[#3A3B3C]"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <div
                    title={platformLabel}
                    className="w-7 h-7 rounded-lg bg-[#252728] border border-[#3A3B3C] flex items-center justify-center shrink-0"
                  >
                    <ChannelBrandIcon platform={thread.platform} size={16} />
                  </div>
                  <div className="min-w-0 flex flex-col">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="text-xs text-slate-100 font-medium truncate">
                        {thread.displayName || thread.phoneE164 || thread.externalThreadId}
                      </span>
                      {thread.pendingMessageCount > 0 && (
                        <span className="px-1.5 py-0.5 rounded-full bg-[#3A3B3C] text-[#C7F33C] text-[10px] font-semibold shrink-0 tabular-nums">
                          {thread.pendingMessageCount} new
                        </span>
                      )}
                    </div>
                    <span className="text-[10px] text-slate-400 truncate">
                      {platformLabel}
                      {syncedLabel ? ` · ${syncedLabel}` : ''}
                    </span>
                  </div>
                </div>

                {canManageChannels && (
                  <button
                    type="button"
                    onClick={() => void handleUnbind(thread)}
                    disabled={removingId === thread.id}
                    title="Disconnect channel"
                    aria-label={`Disconnect ${platformLabel}`}
                    className="p-1.5 rounded-lg text-slate-500 hover:text-slate-100 hover:bg-[#3A3B3C] transition-colors cursor-pointer disabled:opacity-40 shrink-0"
                  >
                    {removingId === thread.id ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Unlink className="w-3.5 h-3.5" />
                    )}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Minimal Inline Connect Picker */}
      {isPickerOpen && canManageChannels && (
        <div className="p-3 rounded-xl bg-[#1C1C1D] border border-[#3A3B3C] flex flex-col gap-3">
          {/* 4-column Icon Selector */}
          <div className="grid grid-cols-4 gap-1.5">
            {(
              [
                { id: 'LINE_GROUP', label: 'LINE' },
                { id: 'WHATSAPP_COEX', label: 'WhatsApp' },
                { id: 'EMAIL', label: 'Email' },
                { id: 'PHONE_OFFLINE', label: 'Phone' },
              ] as const
            ).map((opt) => {
              const active = selectedPlatform === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    setSelectedPlatform(opt.id);
                    setIdentifierInput('');
                    setLabelInput('');
                  }}
                  className={`py-2 px-2 rounded-xl border flex flex-col items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#252728] border-[#C7F33C]/80 text-white'
                      : 'bg-[#252728]/50 border-[#3A3B3C] text-slate-400 hover:text-slate-200 hover:border-[#4E4F50]'
                  }`}
                >
                  <ChannelBrandIcon platform={opt.id} size={18} />
                  <span className="text-[11px] font-medium leading-none">{opt.label}</span>
                </button>
              );
            })}
          </div>

          {selectedPlatform === 'LINE_GROUP' ? (
            <div className="flex flex-col gap-2">
              {availableLineGroups.length === 0 ? (
                <p className="text-[11px] text-slate-400 leading-relaxed">
                  No LINE groups found yet. Invite{' '}
                  <span className="text-slate-200 font-mono font-semibold">{botBasicId}</span> to a
                  customer group to connect it here.
                </p>
              ) : (
                <>
                  <select
                    value={selectedLineGroupId}
                    onChange={(e) => setSelectedLineGroupId(e.target.value)}
                    className="w-full bg-[#252728] border border-[#4E4F50] rounded-lg px-2.5 py-2 text-xs text-slate-100 focus:outline-none focus:border-slate-300"
                  >
                    <option value="">Select a LINE group...</option>
                    {availableLineGroups.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.displayName || g.externalThreadId}
                        {g.pinnedOpportunityId === dealId
                          ? ' (Connected)'
                          : g.pinnedOpportunityTopic
                          ? ` (Linked to: ${g.pinnedOpportunityTopic})`
                          : ''}
                      </option>
                    ))}
                  </select>
                  <p className="text-[11px] text-slate-400">
                    Silent observer mode — AI captures messages and drafts actions when you open this card.
                  </p>
                </>
              )}
            </div>
          ) : selectedPlatform === 'WHATSAPP_COEX' ? (
            <div className="flex flex-col gap-2">
              <input
                type="text"
                value={identifierInput}
                onChange={(e) => setIdentifierInput(e.target.value)}
                placeholder="Customer WhatsApp number (e.g. +66812345678)"
                className="w-full bg-[#252728] border border-[#4E4F50] rounded-lg px-2.5 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-slate-300"
              />
              {suggestedPhones.length > 0 && (
                <div className="flex flex-wrap items-center gap-1">
                  <span className="text-[10px] text-slate-500 mr-1">Detected:</span>
                  {suggestedPhones.map((ph) => (
                    <button
                      key={ph}
                      type="button"
                      onClick={() => setIdentifierInput(ph)}
                      className="px-2 py-0.5 rounded-md bg-[#252728] border border-[#3A3B3C] hover:border-[#4E4F50] text-[10px] text-slate-200 font-mono cursor-pointer"
                    >
                      {ph}
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : selectedPlatform === 'EMAIL' ? (
            <div className="flex flex-col gap-2">
              <input
                type="email"
                value={identifierInput}
                onChange={(e) => setIdentifierInput(e.target.value)}
                placeholder="Customer email (e.g. buyer@company.com)"
                className="w-full bg-[#252728] border border-[#4E4F50] rounded-lg px-2.5 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-slate-300"
              />
              {suggestedEmails.length > 0 && (
                <div className="flex flex-wrap items-center gap-1">
                  <span className="text-[10px] text-slate-500 mr-1">Suggested:</span>
                  {suggestedEmails.map((em) => (
                    <button
                      key={em}
                      type="button"
                      onClick={() => setIdentifierInput(em)}
                      className="px-2 py-0.5 rounded-md bg-[#252728] border border-[#3A3B3C] hover:border-[#4E4F50] text-[10px] text-slate-200 cursor-pointer"
                    >
                      {em}
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  type="text"
                  value={identifierInput}
                  onChange={(e) => setIdentifierInput(e.target.value)}
                  placeholder="Phone number (e.g. 02-507-7858)"
                  className="w-full bg-[#252728] border border-[#4E4F50] rounded-lg px-2.5 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-slate-300"
                />
                <input
                  type="text"
                  value={labelInput}
                  onChange={(e) => setLabelInput(e.target.value)}
                  placeholder="Contact name (optional)"
                  className="w-full bg-[#252728] border border-[#4E4F50] rounded-lg px-2.5 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-slate-300"
                />
              </div>
              {suggestedPhones.length > 0 && (
                <div className="flex flex-wrap items-center gap-1">
                  <span className="text-[10px] text-slate-500 mr-1">Detected:</span>
                  {suggestedPhones.map((ph) => (
                    <button
                      key={ph}
                      type="button"
                      onClick={() => setIdentifierInput(ph)}
                      className="px-2 py-0.5 rounded-md bg-[#252728] border border-[#3A3B3C] hover:border-[#4E4F50] text-[10px] text-slate-200 font-mono cursor-pointer"
                    >
                      {ph}
                    </button>
                  ))}
                </div>
              )}
              <p className="text-[11px] text-slate-400">
                Offline phone deal — AI will prepare call talking points without drafting chat messages.
              </p>
            </div>
          )}

          {/* Action Row */}
          {(selectedPlatform !== 'LINE_GROUP' || availableLineGroups.length > 0) && (
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setIsPickerOpen(false)}
                className="px-3 py-1.5 rounded-lg text-[11px] font-medium text-slate-400 hover:text-white cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!canSubmit}
                onClick={() => void handleBind()}
                className="px-3 py-1.5 rounded-lg text-[11px] font-semibold bg-[#C7F33C] hover:bg-[#d2f85a] text-slate-950 inline-flex items-center gap-1 cursor-pointer disabled:opacity-40"
              >
                {isSaving ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <Check className="w-3 h-3" />
                )}
                <span>Connect</span>
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
