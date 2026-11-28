'use client';

import React, { useState } from 'react';
import useSWR from 'swr';
import {
  Link2,
  Loader2,
  Mail,
  MessageCircle,
  Phone,
  Plus,
  Unlink,
  X,
  Check,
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

const PLATFORM_META: Record<
  AiChannelPlatform,
  { label: string; dotClass: string; badgeClass: string }
> = {
  LINE_GROUP: {
    label: 'LINE กลุ่ม',
    dotClass: 'bg-[#C7F33C]',
    badgeClass: 'bg-[#3A3B3C] text-slate-200 border-[#4E4F50]',
  },
  LINE_1TO1_STAFF: {
    label: 'LINE ส่วนตัว',
    dotClass: 'bg-[#C7F33C]',
    badgeClass: 'bg-[#3A3B3C] text-slate-200 border-[#4E4F50]',
  },
  WHATSAPP_COEX: {
    label: 'WhatsApp',
    dotClass: 'bg-[#C7F33C]',
    badgeClass: 'bg-[#3A3B3C] text-slate-200 border-[#4E4F50]',
  },
  EMAIL: {
    label: 'Email',
    dotClass: 'bg-slate-400',
    badgeClass: 'bg-[#3A3B3C] text-slate-200 border-[#4E4F50]',
  },
  PHONE_OFFLINE: {
    label: 'โทรคุย / ไม่มีแชท',
    dotClass: 'bg-slate-400',
    badgeClass: 'bg-[#3A3B3C] text-slate-200 border-[#4E4F50]',
  },
};

function formatShortSyncTime(iso: string | null): string {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleDateString('th-TH', {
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
          title: 'เชื่อมช่องทางไม่สำเร็จ',
          description: res.error || 'กรุณาตรวจสอบข้อมูลแล้วลองใหม่',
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
        title: 'เชื่อมต่อช่องทางแล้ว',
        description:
          selectedPlatform === 'LINE_GROUP'
            ? 'AI จะอ่านแชทจากกลุ่ม LINE นี้และสรุปแผนงานให้โดยอัตโนมัติ'
            : selectedPlatform === 'PHONE_OFFLINE'
            ? 'AI รับทราบแล้วว่างานนี้เป็นงานโทรตามเอง (จะไม่ร่างข้อความแชทลูกค้า)'
            : 'บันทึกช่องทางการสื่อสารของการ์ดนี้เรียบร้อยแล้ว',
        type: 'success',
      });
    } catch (err) {
      toast({
        title: 'เชื่อมช่องทางไม่สำเร็จ',
        description: err instanceof Error ? err.message : 'เกิดข้อผิดพลาด',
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
          title: 'ยกเลิกการเชื่อมต่อไม่สำเร็จ',
          description: res.error,
          type: 'error',
        });
        return;
      }
      await mutate();
      toast({ title: 'ยกเลิกการเชื่อมช่องทางแล้ว', type: 'info' });
    } finally {
      setRemovingId(null);
    }
  };

  const botBasicId = process.env.NEXT_PUBLIC_LINE_BOT_BASIC_ID || '@694nilze';

  return (
    <div className="p-3.5 bg-[#3A3B3C] rounded-2xl border border-[#4E4F50] flex flex-col gap-3">
      {/* Header Row */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Link2 className="w-3.5 h-3.5 text-[#C7F33C] shrink-0" />
          <span className="text-xs font-bold text-slate-100 uppercase tracking-wider truncate">
            Connected Channels
          </span>
          {boundThreads.length > 0 && (
            <span className="px-1.5 py-0.5 rounded-full bg-[#252728] text-[10px] font-bold text-slate-300 tabular-nums">
              {boundThreads.length}
            </span>
          )}
        </div>
        {canManageChannels && (
          <button
            type="button"
            onClick={() => setIsPickerOpen((prev) => !prev)}
            className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer ${
              isPickerOpen
                ? 'bg-[#252728] text-slate-300 hover:text-white'
                : 'bg-[#252728] text-[#C7F33C] hover:bg-[#1C1C1D]'
            }`}
          >
            {isPickerOpen ? <X className="w-3 h-3" /> : <Plus className="w-3 h-3" />}
            <span>{isPickerOpen ? 'ปิด' : 'เชื่อมช่องทาง'}</span>
          </button>
        )}
      </div>

      {/* Bound Channels List */}
      {isLoading ? (
        <div className="h-8 rounded-xl bg-[#252728] animate-pulse" />
      ) : boundThreads.length === 0 ? (
        <div className="px-3 py-2.5 rounded-xl bg-[#252728] border border-[#4E4F50]/60 text-[11px] text-slate-400 leading-relaxed">
          ยังไม่ได้ระบุช่องทางสื่อสารของการ์ดนี้ — ระบุให้ AI รู้ว่าคุยผ่าน{' '}
          <span className="text-slate-200 font-medium">LINE / WhatsApp / Email</span> หรือ{' '}
          <span className="text-slate-200 font-medium">โทรตามเอง</span> เพื่อให้อ่านบริบทและทำงานอัตโนมัติได้ตรงงาน
        </div>
      ) : (
        <div className="flex flex-col gap-1.5">
          {boundThreads.map((thread) => {
            const meta = PLATFORM_META[thread.platform] || PLATFORM_META.PHONE_OFFLINE;
            const syncedLabel = formatShortSyncTime(thread.lastMessageAt);
            return (
              <div
                key={thread.id}
                className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[#252728] border border-[#4E4F50]/70"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className={`w-2 h-2 rounded-full shrink-0 ${meta.dotClass}`} />
                  <span
                    className={`px-1.5 py-0.5 rounded-md border text-[10px] font-bold shrink-0 ${meta.badgeClass}`}
                  >
                    {meta.label}
                  </span>
                  <span className="text-xs text-slate-100 font-medium truncate">
                    {thread.displayName || thread.phoneE164 || thread.externalThreadId}
                  </span>
                  {thread.pendingMessageCount > 0 && (
                    <span className="px-1.5 py-0.5 rounded-full bg-rose-500/20 border border-rose-500/40 text-rose-300 text-[10px] font-bold shrink-0 tabular-nums">
                      {thread.pendingMessageCount} ใหม่
                    </span>
                  )}
                  {syncedLabel && (
                    <span className="text-[10px] text-slate-500 shrink-0 hidden sm:inline">
                      · {syncedLabel}
                    </span>
                  )}
                </div>
                {canManageChannels && (
                  <button
                    type="button"
                    onClick={() => void handleUnbind(thread)}
                    disabled={removingId === thread.id}
                    title="ยกเลิกการเชื่อมช่องทางนี้"
                    className="p-1 rounded-md text-slate-500 hover:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer disabled:opacity-40 shrink-0"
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

      {/* Inline Add Channel Form */}
      {isPickerOpen && canManageChannels && (
        <div className="p-3 rounded-xl bg-[#252728] border border-[#4E4F50] flex flex-col gap-3">
          {/* Platform selector pills */}
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                { id: 'LINE_GROUP', label: 'LINE กลุ่ม', icon: MessageCircle },
                { id: 'WHATSAPP_COEX', label: 'WhatsApp', icon: MessageCircle },
                { id: 'EMAIL', label: 'Email', icon: Mail },
                { id: 'PHONE_OFFLINE', label: 'โทรคุย / ไม่มีแชท', icon: Phone },
              ] as const
            ).map((opt) => {
              const Icon = opt.icon;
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
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1.5 border transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#C7F33C] text-black border-[#C7F33C]'
                      : 'bg-[#3A3B3C] text-slate-300 border-[#4E4F50] hover:text-white'
                  }`}
                >
                  <Icon className="w-3 h-3" />
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>

          {selectedPlatform === 'LINE_GROUP' ? (
            <div className="flex flex-col gap-2">
              {availableLineGroups.length === 0 ? (
                <p className="text-[11px] text-slate-400 leading-relaxed">
                  ยังไม่พบกลุ่ม LINE ที่บอทเข้าร่วม — เชิญ{' '}
                  <span className="text-[#C7F33C] font-mono font-semibold">{botBasicId}</span>{' '}
                  เข้ากลุ่ม LINE ลูกค้า แล้วรายชื่อกลุ่มจะขึ้นมาให้เลือกอัตโนมัติ (บอทจะฟังเงียบๆ ไม่ส่งข้อความเข้ากลุ่มเอง)
                </p>
              ) : (
                <>
                  <select
                    value={selectedLineGroupId}
                    onChange={(e) => setSelectedLineGroupId(e.target.value)}
                    className="w-full bg-[#3A3B3C] border border-[#4E4F50] rounded-lg px-2.5 py-2 text-xs text-slate-100 focus:outline-none focus:border-[#C7F33C]"
                  >
                    <option value="">-- เลือกกลุ่ม LINE --</option>
                    {availableLineGroups.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.displayName || g.externalThreadId}
                        {g.pinnedOpportunityId === dealId
                          ? ' (เชื่อมกับการ์ดนี้อยู่แล้ว)'
                          : g.pinnedOpportunityTopic
                          ? ` (เดิมผูกกับ: ${g.pinnedOpportunityTopic})`
                          : ''}
                      </option>
                    ))}
                  </select>
                  <p className="text-[10px] text-slate-400">
                    เมื่อผูกแล้ว บอทจะอ่านแชทในกลุ่มแบบเงียบๆ และสร้างกล่องยืนยัน Action ในแท็บ Activity ให้อัตโนมัติ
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
                placeholder="เบอร์ WhatsApp ลูกค้า เช่น +66812345678 หรือ +1..."
                className="w-full bg-[#3A3B3C] border border-[#4E4F50] rounded-lg px-2.5 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-[#C7F33C]"
              />
              {suggestedPhones.length > 0 && (
                <div className="flex flex-wrap items-center gap-1">
                  <span className="text-[10px] text-slate-400 mr-1">พบในการ์ด:</span>
                  {suggestedPhones.map((ph) => (
                    <button
                      key={ph}
                      type="button"
                      onClick={() => setIdentifierInput(ph)}
                      className="px-2 py-0.5 rounded-md bg-[#3A3B3C] hover:bg-[#4E4F50] text-[10px] text-slate-200 font-mono cursor-pointer"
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
                placeholder="อีเมลคู่ค้า เช่น buyer@company.com"
                className="w-full bg-[#3A3B3C] border border-[#4E4F50] rounded-lg px-2.5 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-[#C7F33C]"
              />
              {suggestedEmails.length > 0 && (
                <div className="flex flex-wrap items-center gap-1">
                  <span className="text-[10px] text-slate-400 mr-1">พบในบัญชีลูกค้า:</span>
                  {suggestedEmails.map((em) => (
                    <button
                      key={em}
                      type="button"
                      onClick={() => setIdentifierInput(em)}
                      className="px-2 py-0.5 rounded-md bg-[#3A3B3C] hover:bg-[#4E4F50] text-[10px] text-slate-200 cursor-pointer"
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
                  placeholder="เบอร์โทรติดต่อ เช่น 02-507-7858"
                  className="w-full bg-[#3A3B3C] border border-[#4E4F50] rounded-lg px-2.5 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-[#C7F33C]"
                />
                <input
                  type="text"
                  value={labelInput}
                  onChange={(e) => setLabelInput(e.target.value)}
                  placeholder="ชื่อผู้ประสานงาน/หน่วยงาน (ไม่บังคับ)"
                  className="w-full bg-[#3A3B3C] border border-[#4E4F50] rounded-lg px-2.5 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-[#C7F33C]"
                />
              </div>
              {suggestedPhones.length > 0 && (
                <div className="flex flex-wrap items-center gap-1">
                  <span className="text-[10px] text-slate-400 mr-1">พบในการ์ด:</span>
                  {suggestedPhones.map((ph) => (
                    <button
                      key={ph}
                      type="button"
                      onClick={() => setIdentifierInput(ph)}
                      className="px-2 py-0.5 rounded-md bg-[#3A3B3C] hover:bg-[#4E4F50] text-[10px] text-slate-200 font-mono cursor-pointer"
                    >
                      {ph}
                    </button>
                  ))}
                </div>
              )}
              <p className="text-[10px] text-slate-400 leading-relaxed">
                AI จะไม่ร่างข้อความแชทลูกค้า และจะช่วยเตรียมคำแนะนำ/ประเด็นสำคัญให้ทีมโทรตามเองเมื่อการ์ดถึงรอบติดตาม
              </p>
            </div>
          )}

          {/* Save row */}
          {(selectedPlatform !== 'LINE_GROUP' || availableLineGroups.length > 0) && (
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setIsPickerOpen(false)}
                className="px-3 py-1.5 rounded-lg text-[11px] font-medium text-slate-400 hover:text-white cursor-pointer"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                disabled={
                  isSaving ||
                  (selectedPlatform === 'LINE_GROUP'
                    ? !selectedLineGroupId
                    : selectedPlatform === 'PHONE_OFFLINE'
                    ? !identifierInput.trim() && !labelInput.trim()
                    : !identifierInput.trim())
                }
                onClick={() => void handleBind()}
                className="px-3.5 py-1.5 rounded-lg bg-[#C7F33C] hover:bg-[#b5e12e] text-black text-[11px] font-bold inline-flex items-center gap-1.5 disabled:opacity-40 cursor-pointer"
              >
                {isSaving ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <Check className="w-3 h-3" />
                )}
                <span>บันทึกช่องทาง</span>
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
