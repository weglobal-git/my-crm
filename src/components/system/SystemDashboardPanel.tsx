"use client";

import React, { useState } from "react";
import useSWR from "swr";
import {
  Activity,
  Archive,
  BrainCircuit,
  Cloud,
  Database,
  HardDrive,
  Loader2,
  RefreshCw,
} from "lucide-react";
import {
  SettingsContent,
  SettingsGroup,
  SettingsRow,
} from "@/components/layout/SettingsLayout";
import { useDialog } from "@/providers/DialogProvider";
import { updateAiBudgetLimit } from "@/lib/actions/ai-admin";
import type { SystemHealthPayload } from "@/app/api/system/health/route";

interface CloudinaryPayload {
  success: boolean;
  storage?: { usage: number; limit: number; used_percent: number };
  bandwidth?: { usage: number; limit: number; used_percent: number };
}

interface GoogleDriveStatusPayload {
  success: boolean;
  isConnected?: boolean;
  email?: string | null;
  quota?: { usage: number; limit: number; used_percent: number } | null;
}

interface Props {
  isAdmin: boolean;
  isRunningArchive: boolean;
  onRunArchiveNow: () => Promise<void>;
}

const fetcher = async <T,>(url: string): Promise<T> => {
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as T;
};

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const k = 1024;
  const sizes = ["B", "KB", "MB", "GB", "TB"];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(k)), sizes.length - 1);
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
}

function formatCompactCount(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

function formatRelativeAge(iso: string | null): string {
  if (!iso) return "No messages";
  const ms = Date.now() - new Date(iso).getTime();
  if (!Number.isFinite(ms) || ms < 0) return "Just now";
  const mins = Math.floor(ms / 60_000);
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 48) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

function MeterBar({
  percent,
  loading,
  barColor,
}: {
  percent: number;
  loading: boolean;
  barColor: string;
}) {
  return (
    <div className="w-full h-1.5 bg-[#1C1C1D] rounded-full overflow-hidden border border-[#4E4F50]/60">
      {loading ? (
        <div className="h-full w-1/3 bg-[#3A3B3C] animate-pulse rounded-full" />
      ) : (
        <div
          className={`h-full rounded-full transition-all duration-300 ${percent > 80 ? "bg-rose-500" : barColor}`}
          style={{ width: `${Math.min(Math.max(percent, 0), 100)}%` }}
        />
      )}
    </div>
  );
}

/**
 * Minimal, flat System Dashboard powered by SWR (zero useEffect, zero shadows).
 */
export default function SystemDashboardPanel({
  isAdmin,
  isRunningArchive,
  onRunArchiveNow,
}: Props) {
  const { toast } = useDialog();
  const [draftBudget, setDraftBudget] = useState<string | null>(null);
  const [isSavingBudget, setIsSavingBudget] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const swrConfig = { revalidateOnFocus: false, dedupingInterval: 30_000 };
  const {
    data: cloudinary,
    isLoading: isLoadingCloud,
    mutate: mutateCloud,
  } = useSWR<CloudinaryPayload>("/api/system/storage", fetcher, swrConfig);

  const {
    data: gdrive,
    isLoading: isLoadingDrive,
    mutate: mutateDrive,
  } = useSWR<GoogleDriveStatusPayload>("/api/system/google/status", fetcher, swrConfig);

  const {
    data: health,
    isLoading: isLoadingHealth,
    mutate: mutateHealth,
  } = useSWR<SystemHealthPayload>("/api/system/health", fetcher, swrConfig);

  const handleRefreshAll = async () => {
    setIsRefreshing(true);
    try {
      await Promise.all([
        mutateCloud(),
        mutateDrive(),
        mutateHealth(fetcher<SystemHealthPayload>("/api/system/health?refresh=1"), {
          revalidate: false,
        }),
      ]);
    } catch {
      toast({ title: "Refresh failed", type: "error" });
    } finally {
      setIsRefreshing(false);
    }
  };

  const budgetValue =
    draftBudget !== null
      ? draftBudget
      : (health?.ai.budgetLimit ?? 1.0).toFixed(2);

  const handleSaveBudget = async () => {
    if (!isAdmin || draftBudget === null) return;
    const limit = parseFloat(draftBudget);
    if (!Number.isFinite(limit) || limit <= 0) {
      toast({ title: "Invalid budget", description: "Enter a value > $0.", type: "warning" });
      setDraftBudget(null);
      return;
    }
    if (health && Math.abs(limit - health.ai.budgetLimit) < 0.001) {
      setDraftBudget(null);
      return;
    }
    setIsSavingBudget(true);
    try {
      const res = await updateAiBudgetLimit(limit);
      if (res.success) {
        setDraftBudget(null);
        await mutateHealth(fetcher<SystemHealthPayload>("/api/system/health?refresh=1"), {
          revalidate: false,
        });
        toast({ title: "Budget updated", description: `Set to $${limit.toFixed(2)} USD`, type: "success" });
      } else {
        toast({ title: "Error", description: res.error || "Failed to save", type: "error" });
      }
    } finally {
      setIsSavingBudget(false);
    }
  };

  const cloudStoragePct = cloudinary?.storage?.used_percent ?? 0;
  const cloudBandwidthPct = cloudinary?.bandwidth?.used_percent ?? 0;
  const drivePct = gdrive?.quota?.used_percent ?? 0;
  const dbPct = health?.database.usedPercent ?? 0;

  const ai = health?.ai;
  const aiPercent = ai && ai.budgetLimit > 0 ? (ai.monthlyCost / ai.budgetLimit) * 100 : 0;

  const gmailDot = !health
    ? "bg-slate-600"
    : health.gmail.keyMismatchCount > 0 || !health.gmail.teamInboxConnected
    ? "bg-amber-400"
    : "bg-emerald-400";

  const cronDot = !health
    ? "bg-slate-600"
    : health.cron.overallHealth === "HEALTHY"
    ? "bg-emerald-400"
    : health.cron.overallHealth === "ERROR"
    ? "bg-rose-400"
    : "bg-amber-400";

  return (
    <SettingsContent
      title="Dashboard"
      action={
        <button
          type="button"
          onClick={() => void handleRefreshAll()}
          disabled={isRefreshing}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#3A3B3C] border border-[#4E4F50] hover:bg-[#4E4F50] text-xs font-medium text-slate-200 transition-colors cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? "animate-spin" : ""}`} />
          <span>Refresh</span>
        </button>
      }
    >
      {/* 1. Storage & Database */}
      <SettingsGroup label="Storage & Database">
        <SettingsRow>
          <div className="flex flex-col gap-1.5 py-0.5 w-full">
            <div className="flex items-center justify-between gap-4">
              <span className="text-[15px] font-semibold text-slate-100 flex items-center gap-2">
                <Cloud className="w-4 h-4 text-sky-400" />
                Cloudinary Storage
              </span>
              <span className="text-xs text-slate-400 tabular-nums">
                {isLoadingCloud
                  ? "Loading..."
                  : cloudinary?.storage
                  ? `${cloudStoragePct.toFixed(1)}% · ${formatBytes(cloudinary.storage.usage)} / ${formatBytes(cloudinary.storage.limit)}`
                  : "Unavailable"}
              </span>
            </div>
            <MeterBar percent={cloudStoragePct} loading={isLoadingCloud} barColor="bg-sky-500" />
          </div>
        </SettingsRow>

        <SettingsRow>
          <div className="flex flex-col gap-1.5 py-0.5 w-full">
            <div className="flex items-center justify-between gap-4">
              <span className="text-[15px] font-semibold text-slate-100 flex items-center gap-2">
                <Activity className="w-4 h-4 text-emerald-400" />
                Cloudinary Bandwidth
              </span>
              <span className="text-xs text-slate-400 tabular-nums">
                {isLoadingCloud
                  ? "Loading..."
                  : cloudinary?.bandwidth
                  ? `${cloudBandwidthPct.toFixed(1)}% · ${formatBytes(cloudinary.bandwidth.usage)} / ${formatBytes(cloudinary.bandwidth.limit)}`
                  : "Unavailable"}
              </span>
            </div>
            <MeterBar percent={cloudBandwidthPct} loading={isLoadingCloud} barColor="bg-emerald-500" />
          </div>
        </SettingsRow>

        <SettingsRow>
          <div className="flex flex-col gap-1.5 py-0.5 w-full">
            <div className="flex items-center justify-between gap-3">
              <span className="text-[15px] font-semibold text-slate-100 flex items-center gap-2">
                <HardDrive className="w-4 h-4 text-amber-400" />
                Google Drive
              </span>
              <div className="flex items-center gap-2.5">
                <span className="text-xs text-slate-400 tabular-nums">
                  {isLoadingDrive
                    ? "Loading..."
                    : gdrive?.isConnected && gdrive.quota
                    ? `${drivePct.toFixed(1)}% · ${formatBytes(gdrive.quota.usage)} / ${formatBytes(gdrive.quota.limit)}`
                    : "Not connected"}
                </span>
                {isAdmin && gdrive?.isConnected && (
                  <button
                    type="button"
                    onClick={() => void onRunArchiveNow()}
                    disabled={isRunningArchive}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#252728] border border-[#4E4F50] hover:border-[#C7F33C] text-[11px] font-medium text-slate-200 transition-colors cursor-pointer disabled:opacity-50"
                  >
                    {isRunningArchive ? (
                      <Loader2 className="w-3 h-3 animate-spin text-[#C7F33C]" />
                    ) : (
                      <Archive className="w-3 h-3 text-[#C7F33C]" />
                    )}
                    <span>{isRunningArchive ? "..." : "Archive"}</span>
                  </button>
                )}
              </div>
            </div>
            <MeterBar percent={drivePct} loading={isLoadingDrive} barColor="bg-amber-400" />
          </div>
        </SettingsRow>

        <SettingsRow>
          <div className="flex flex-col gap-1.5 py-0.5 w-full">
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-center gap-2 min-w-0">
                <Database className="w-4 h-4 text-violet-400 shrink-0" />
                <span className="text-[15px] font-semibold text-slate-100">Neon Database</span>
                {health && (
                  <span className="hidden sm:inline text-xs text-slate-500 truncate">
                    · {formatCompactCount(health.database.counts.deals)} deals · {formatCompactCount(health.database.counts.activityLogs)} logs · {formatCompactCount(health.database.counts.externalMessages)} msgs
                  </span>
                )}
              </div>
              <span className="text-xs text-slate-400 tabular-nums shrink-0">
                {isLoadingHealth
                  ? "Loading..."
                  : health
                  ? `${dbPct.toFixed(1)}% · ${formatBytes(health.database.sizeBytes)} / ${formatBytes(health.database.limitBytes)}`
                  : "Unavailable"}
              </span>
            </div>
            <MeterBar percent={dbPct} loading={isLoadingHealth} barColor="bg-violet-400" />
          </div>
        </SettingsRow>
      </SettingsGroup>

      {/* 2. System Health */}
      <SettingsGroup label="System Health">
        <SettingsRow>
          <span className="text-[15px] font-semibold text-slate-100">Export Gmail</span>
          <div className="flex items-center gap-2 text-xs text-slate-300">
            <span className={`w-2 h-2 rounded-full shrink-0 ${gmailDot}`} />
            <span>
              {isLoadingHealth
                ? "Checking..."
                : !health
                ? "Unavailable"
                : health.gmail.keyMismatchCount > 0
                ? `${health.gmail.keyMismatchCount} key mismatch · Reconnect`
                : health.gmail.teamInboxConnected
                ? `export@ · ${health.gmail.connectedCount} ${health.gmail.connectedCount === 1 ? "mailbox" : "mailboxes"}`
                : health.gmail.connectedCount > 0
                ? `export@ offline · ${health.gmail.connectedCount} personal`
                : "Disconnected"}
            </span>
          </div>
        </SettingsRow>

        <SettingsRow>
          <span className="text-[15px] font-semibold text-slate-100">WhatsApp</span>
          <div className="flex items-center gap-2 text-xs text-slate-300">
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${
                health && health.channels.whatsappThreads > 0 ? "bg-emerald-400" : "bg-slate-600"
              }`}
            />
            <span>
              {isLoadingHealth
                ? "Checking..."
                : health
                ? `${health.channels.whatsappThreads} threads · ${formatRelativeAge(health.channels.whatsappLastMessageAt)}`
                : "Unavailable"}
            </span>
          </div>
        </SettingsRow>

        <SettingsRow>
          <span className="text-[15px] font-semibold text-slate-100">LINE Bot</span>
          <div className="flex items-center gap-2 text-xs text-slate-300">
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${
                health && health.channels.lineThreads > 0 ? "bg-emerald-400" : "bg-slate-600"
              }`}
            />
            <span>
              {isLoadingHealth
                ? "Checking..."
                : health
                ? `${health.channels.lineThreads} rooms · ${formatRelativeAge(health.channels.lineLastMessageAt)}${
                    health.channels.pendingMessages > 0
                      ? ` · ${health.channels.pendingMessages} queued`
                      : ""
                  }`
                : "Unavailable"}
            </span>
          </div>
        </SettingsRow>

        <SettingsRow>
          <span className="text-[15px] font-semibold text-slate-100">Cron Jobs</span>
          <div className="flex items-center gap-2 text-xs text-slate-300">
            <span className={`w-2 h-2 rounded-full shrink-0 ${cronDot}`} />
            <span>
              {isLoadingHealth
                ? "Checking..."
                : health
                ? `${health.cron.healthyCount}/${health.cron.totalJobs} healthy${
                    health.cron.issueCount > 0 ? ` · ${health.cron.issueCount} attention` : ""
                  }`
                : "Unavailable"}
            </span>
          </div>
        </SettingsRow>
      </SettingsGroup>

      {/* 3. AI Usage & Budget */}
      <SettingsGroup label="AI Usage & Budget">
        <SettingsRow>
          <div className="flex flex-col gap-1.5 py-0.5 w-full">
            <div className="flex items-center justify-between gap-4">
              <span className="text-[15px] font-semibold text-slate-100 flex items-center gap-2">
                <BrainCircuit className="w-4 h-4 text-[#C7F33C]" />
                Monthly Spend
              </span>
              <span className="text-xs font-mono text-slate-200 tabular-nums">
                {isLoadingHealth
                  ? "Loading..."
                  : `$${(ai?.monthlyCost ?? 0).toFixed(4)} / $${(ai?.budgetLimit ?? 1).toFixed(2)}`}
                {ai && ai.monthlyCostThb > 0 && (
                  <span className="text-slate-400 ml-1.5">(฿{ai.monthlyCostThb.toFixed(2)})</span>
                )}
              </span>
            </div>
            <MeterBar percent={aiPercent} loading={isLoadingHealth} barColor="bg-[#C7F33C]" />
            <div className="flex items-center justify-between text-xs text-slate-400 tabular-nums">
              <span>
                {ai && ai.totalCalls > 0
                  ? `${formatCompactCount(ai.totalTokens)} tokens · ${ai.totalCalls} calls${
                      ai.thoughtsTokens > 0
                        ? ` · ${formatCompactCount(ai.thoughtsTokens)} thinking`
                        : ""
                    }`
                  : "Metering active across all Gemini calls"}
              </span>
              <span>{aiPercent.toFixed(1)}%</span>
            </div>
          </div>
        </SettingsRow>

        <SettingsRow>
          <div>
            <p className="text-[15px] font-semibold text-slate-100">Monthly Budget Cap</p>
            <p className="text-xs text-slate-400">Auto-pause AI Rewrite when reached</p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <span className="text-xs font-mono text-slate-400">$</span>
            <input
              type="number"
              min="0.1"
              step="0.5"
              value={budgetValue}
              onChange={(e) => setDraftBudget(e.target.value)}
              onBlur={() => void handleSaveBudget()}
              onKeyDown={(e) => {
                if (e.key === "Enter") (e.target as HTMLInputElement).blur();
              }}
              disabled={!isAdmin || isSavingBudget}
              className="w-16 text-right bg-[#252728] border border-[#4E4F50] focus:border-[#C7F33C] rounded-lg px-2 py-1 text-sm font-mono text-slate-100 outline-none disabled:opacity-50"
            />
            <span className="text-xs font-mono text-slate-400">USD</span>
          </div>
        </SettingsRow>

        {ai && ai.topFeatures.length > 0 && (
          <SettingsRow>
            <div className="flex flex-col gap-2 py-0.5 w-full">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Top Token Consumers
              </span>
              <div className="flex flex-col divide-y divide-[#4E4F50]/50">
                {ai.topFeatures.slice(0, 6).map((item) => (
                  <div
                    key={item.feature}
                    className="flex items-center justify-between gap-4 py-1.5 text-xs"
                  >
                    <span className="text-slate-200 font-medium truncate">{item.label}</span>
                    <span className="text-slate-400 font-mono tabular-nums shrink-0">
                      {item.calls}× · {formatCompactCount(item.totalTokens)} tok · $
                      {item.costUsd.toFixed(4)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </SettingsRow>
        )}
      </SettingsGroup>
    </SettingsContent>
  );
}
