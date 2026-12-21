"use client";

import React, { useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Play,
  RefreshCw,
} from "lucide-react";
import { SettingsContent, SettingsGroup, SettingsRow } from "@/components/layout/SettingsLayout";
import { useDialog } from "@/providers/DialogProvider";
import type { AiAutomationAdminOverview } from "@/lib/ai-agent/automation/automation-config-server";
import type { AiAutomationMode } from "@/lib/ai-agent/automation/automation-policy";
import type { EvaluatedCronJobHealth } from "@/lib/cron/cron-health-core";

interface Props {
  initialOverview: AiAutomationAdminOverview;
}

const MODE_OPTIONS: Array<{
  mode: AiAutomationMode;
  title: string;
  subtitle: string;
  recommended?: boolean;
}> = [
  { mode: "PAUSED", title: "Off", subtitle: "Manual only" },
  { mode: "SHADOW", title: "Trial", subtitle: "Drafts for review", recommended: true },
  { mode: "TIER1_SAFE_AUTO", title: "Auto-Log", subtitle: "Internal notes only" },
];

function formatBangkokTime(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleString("en-GB", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Bangkok",
  });
}

function formatCompactJobStatus(job: EvaluatedCronJobHealth | undefined): string {
  if (!job || !job.lastRunAt) return "Never run";
  const when = formatBangkokTime(job.lastRunAt) || "";
  const summary = job.summary || "";
  if (job.error) return `${when} · Error`;
  if (summary.includes("outside_working_hours") || (job.id === "ai-agent-watchdog" && job.lastStatus === "skipped")) {
    return `${when} · Outside hours`;
  }
  if (summary.includes("AUTOMATION_PAUSED_KILL_SWITCH")) return `${when} · Paused`;
  if (summary.includes("GMAIL_NOT_CONNECTED")) return `${when} · Gmail off`;
  const plans = summary.match(/plans=(\d+)/)?.[1];
  return plans !== undefined ? `${when} · ${plans} plans` : when;
}

function getStatusDotClass(job: EvaluatedCronJobHealth): string {
  if (job.health === "HEALTHY" && job.lastStatus !== "skipped") return "bg-emerald-400";
  if (job.health === "ERROR") return "bg-rose-400";
  if (job.health === "STALE" || job.lastStatus === "skipped") return "bg-amber-400";
  return "bg-slate-600";
}

function ToggleSwitch({
  checked,
  disabled,
  onClick,
}: {
  checked: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={onClick}
      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors cursor-pointer disabled:opacity-40 ${
        checked
          ? "bg-[#C7F33C] border-[#C7F33C]"
          : "bg-[#252728] border-[#4E4F50]"
      }`}
    >
      <span
        className={`inline-block h-4 w-4 rounded-full transition-transform ${
          checked ? "translate-x-5 bg-[#1C1C1D]" : "translate-x-1 bg-slate-400"
        }`}
      />
    </button>
  );
}

/**
 * Minimal, scannable AI Automation settings panel (flat dark UI, zero shadows, zero useEffect).
 */
export default function AiAutomationHealthPanel({ initialOverview }: Props) {
  const { toast } = useDialog();
  const [overview, setOverview] = useState<AiAutomationAdminOverview>(initialOverview);
  const [isSaving, setIsSaving] = useState(false);
  const [runningJob, setRunningJob] = useState<"run_batch" | "run_watchdog" | "refresh" | null>(null);
  const [showAdvanced, setShowAdvanced] = useState(false);

  const handleRefresh = async () => {
    setRunningJob("refresh");
    try {
      const res = await fetch("/api/system/ai-automation", { cache: "no-store" });
      const data = await res.json();
      if (res.ok && data.success) {
        setOverview({ policy: data.policy, cronHealth: data.cronHealth, telemetry: data.telemetry });
      }
    } catch {
      toast({ title: "Refresh failed", type: "error" });
    } finally {
      setRunningJob(null);
    }
  };

  const handlePatchPolicy = async (patch: {
    mode?: AiAutomationMode;
    enabledCronBatch?: boolean;
    enabledCronWatchdog?: boolean;
  }) => {
    setIsSaving(true);
    try {
      const res = await fetch("/api/system/ai-automation", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setOverview({ policy: data.policy, cronHealth: data.cronHealth, telemetry: data.telemetry });
        toast({ title: "Saved", type: "success" });
      } else {
        toast({ title: "Save failed", description: data.error, type: "error" });
      }
    } catch {
      toast({ title: "Save failed", type: "error" });
    } finally {
      setIsSaving(false);
    }
  };

  const handleRunNow = async (action: "run_batch" | "run_watchdog") => {
    setRunningJob(action);
    try {
      const res = await fetch("/api/system/ai-automation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        if (data.overview) setOverview(data.overview);
        toast({
          title: action === "run_batch" ? "Messages checked" : "Deals checked",
          description: data.message,
          type: data.skipped ? "warning" : "success",
        });
      } else {
        toast({ title: "Check failed", description: data.error, type: "error" });
      }
    } catch {
      toast({ title: "Check failed", type: "error" });
    } finally {
      setRunningJob(null);
    }
  };

  const copyCronUrl = (path: string) => {
    const fullUrl = typeof window !== "undefined" ? `${window.location.origin}${path}` : path;
    navigator.clipboard?.writeText(fullUrl).then(() => {
      toast({ title: "URL copied", type: "info" });
    }).catch(() => {});
  };

  const { policy, cronHealth, telemetry } = overview;
  const batchJob = cronHealth.jobs.find((j) => j.id === "ai-agent-batch");
  const watchdogJob = cronHealth.jobs.find((j) => j.id === "ai-agent-watchdog");
  const isPaused = policy.mode === "PAUSED";

  return (
    <SettingsContent
      title="AI Automation"
      action={
        <button
          type="button"
          onClick={() => void handleRefresh()}
          disabled={runningJob !== null}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#3A3B3C] border border-[#4E4F50] hover:bg-[#4E4F50] text-xs font-medium text-slate-200 transition-colors cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${runningJob === "refresh" ? "animate-spin" : ""}`} />
          <span>Refresh</span>
        </button>
      }
    >
      {/* 1. Compact 3-Mode Selector */}
      <SettingsGroup label="Mode">
        <div className="p-3 grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          {MODE_OPTIONS.map((opt) => {
            const isSelected = policy.mode === opt.mode;
            const activeBorder =
              opt.mode === "PAUSED" ? "border-rose-400/70" : "border-[#C7F33C]";
            return (
              <button
                key={opt.mode}
                type="button"
                disabled={isSaving}
                onClick={() => void handlePatchPolicy({ mode: opt.mode })}
                className={`text-left px-3.5 py-3 rounded-xl border transition-colors flex items-center justify-between gap-2 cursor-pointer disabled:opacity-60 ${
                  isSelected
                    ? `${activeBorder} bg-[#252728]`
                    : "border-[#4E4F50] bg-[#252728]/50 hover:border-slate-400"
                }`}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="text-sm font-semibold text-slate-100">{opt.title}</span>
                    {opt.recommended && (
                      <span className="text-[10px] font-medium text-[#C7F33C]">· Recommended</span>
                    )}
                  </div>
                  <p className="text-xs text-slate-400 mt-0.5 truncate">{opt.subtitle}</p>
                </div>
                <span
                  className={`w-4 h-4 rounded-full flex items-center justify-center shrink-0 border ${
                    isSelected
                      ? opt.mode === "PAUSED"
                        ? "bg-rose-400 border-rose-400 text-black"
                        : "bg-[#C7F33C] border-[#C7F33C] text-black"
                      : "border-[#4E4F50]"
                  }`}
                >
                  {isSelected && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                </span>
              </button>
            );
          })}
        </div>
      </SettingsGroup>

      {/* 2. Two Crisp Automatic Checks */}
      <SettingsGroup label="Checks">
        <SettingsRow className="gap-4">
          <div className="min-w-0">
            <p className="text-[15px] font-semibold text-slate-100">New Messages</p>
            <p className="text-xs text-slate-400">
              WhatsApp &amp; LINE · {formatCompactJobStatus(batchJob)}
            </p>
          </div>
          <div className="flex items-center gap-2.5 shrink-0">
            <ToggleSwitch
              checked={policy.enabledCronBatch && !isPaused}
              disabled={isSaving || isPaused}
              onClick={() => void handlePatchPolicy({ enabledCronBatch: !policy.enabledCronBatch })}
            />
            <button
              type="button"
              disabled={runningJob !== null || isPaused}
              onClick={() => void handleRunNow("run_batch")}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-[#252728] border border-[#4E4F50] hover:border-[#C7F33C] text-xs font-medium text-slate-200 transition-colors cursor-pointer disabled:opacity-40"
            >
              <Play className="w-3 h-3" />
              <span>{runningJob === "run_batch" ? "..." : "Run"}</span>
            </button>
          </div>
        </SettingsRow>

        <SettingsRow className="gap-4">
          <div className="min-w-0">
            <p className="text-[15px] font-semibold text-slate-100">Overdue &amp; Unreplied</p>
            <p className="text-xs text-slate-400">
              08:00–17:00 BKK · {formatCompactJobStatus(watchdogJob)}
            </p>
          </div>
          <div className="flex items-center gap-2.5 shrink-0">
            <ToggleSwitch
              checked={policy.enabledCronWatchdog && !isPaused}
              disabled={isSaving || isPaused}
              onClick={() => void handlePatchPolicy({ enabledCronWatchdog: !policy.enabledCronWatchdog })}
            />
            <button
              type="button"
              disabled={runningJob !== null || isPaused}
              onClick={() => void handleRunNow("run_watchdog")}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-[#252728] border border-[#4E4F50] hover:border-[#C7F33C] text-xs font-medium text-slate-200 transition-colors cursor-pointer disabled:opacity-40"
            >
              <Play className="w-3 h-3" />
              <span>{runningJob === "run_watchdog" ? "..." : "Run"}</span>
            </button>
          </div>
        </SettingsRow>
      </SettingsGroup>

      {/* 3. Single-Row Compact Metrics */}
      <SettingsGroup label="Overview">
        <div className="grid grid-cols-2 md:grid-cols-4 divide-y md:divide-y-0 md:divide-x divide-[#4E4F50]">
          <div className="px-4 py-3">
            <div className="text-xs text-slate-400">AI Deals</div>
            <div className="text-lg font-bold text-slate-100 mt-0.5 tabular-nums">
              {telemetry.aiEnabledOpenDeals}
              <span className="text-xs font-normal text-slate-400"> / {telemetry.openDealsTotal}</span>
            </div>
          </div>
          <div className="px-4 py-3">
            <div className="text-xs text-slate-400">Pending Plans</div>
            <div className="text-lg font-bold text-slate-100 mt-0.5 tabular-nums">
              {telemetry.pendingPlans}
            </div>
          </div>
          <div className="px-4 py-3">
            <div className="text-xs text-slate-400">Queued Msgs</div>
            <div className="text-lg font-bold text-slate-100 mt-0.5 tabular-nums">
              {telemetry.pendingTrackedMessages}
            </div>
          </div>
          <div className="px-4 py-3">
            <div className="text-xs text-slate-400">Export Gmail</div>
            <div className="mt-1 flex items-center gap-1.5 text-xs font-medium">
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  telemetry.gmailConnected ? "bg-emerald-400" : "bg-amber-400"
                }`}
              />
              <span className="text-slate-200 truncate">
                {telemetry.gmailConnected ? telemetry.gmailEmail || "Connected" : "Disconnected"}
              </span>
            </div>
          </div>
        </div>
      </SettingsGroup>

      {/* 4. Collapsible Cron Endpoints */}
      <SettingsGroup label="Schedules">
        <button
          type="button"
          onClick={() => setShowAdvanced((v) => !v)}
          className="w-full flex items-center justify-between px-4 py-3.5 text-left hover:bg-[#4E4F50]/35 transition-colors cursor-pointer"
        >
          <span className="text-sm font-medium text-slate-200 flex items-center gap-1.5">
            {showAdvanced ? (
              <ChevronDown className="w-4 h-4 text-slate-400" />
            ) : (
              <ChevronRight className="w-4 h-4 text-slate-400" />
            )}
            <span>Cron Endpoints</span>
            <span className="text-xs text-slate-400 font-normal">· {cronHealth.jobs.length}</span>
          </span>
          <span className="text-xs text-slate-400">{showAdvanced ? "Hide" : "Show"}</span>
        </button>

        {showAdvanced &&
          cronHealth.jobs.map((job) => (
            <SettingsRow key={job.id} className="gap-4 bg-[#252728]/40 py-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className={`w-2 h-2 rounded-full shrink-0 ${getStatusDotClass(job)}`} />
                  <span className="text-sm font-medium text-slate-200 truncate">{job.label}</span>
                  <span className="text-xs text-slate-500 shrink-0">
                    · {formatCompactJobStatus(job)}
                  </span>
                </div>
                <span className="font-mono text-[11px] text-slate-500 pl-4 block truncate mt-0.5">
                  {job.path}
                </span>
              </div>
              <button
                type="button"
                onClick={() => copyCronUrl(job.path)}
                className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#3A3B3C] border border-[#4E4F50] hover:bg-[#4E4F50] text-xs text-slate-200 transition-colors cursor-pointer"
              >
                <Copy className="w-3 h-3" />
                <span>Copy</span>
              </button>
            </SettingsRow>
          ))}
      </SettingsGroup>
    </SettingsContent>
  );
}
