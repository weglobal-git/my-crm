"use client";

import React, { useState } from 'react';
import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  PauseCircle,
  Play,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { SettingsContent, SettingsGroup, SettingsRow } from '@/components/layout/SettingsLayout';
import { useDialog } from '@/providers/DialogProvider';
import type { AiAutomationAdminOverview } from '@/lib/ai-agent/automation/automation-config-server';
import type { AiAutomationMode } from '@/lib/ai-agent/automation/automation-policy';
import type { EvaluatedCronJobHealth } from '@/lib/cron/cron-health-core';

interface Props {
  initialOverview: AiAutomationAdminOverview;
}

const MODE_OPTIONS: Array<{
  mode: AiAutomationMode;
  title: string;
  tag?: string;
  description: string;
}> = [
  {
    mode: 'PAUSED',
    title: 'Off (Manual Only)',
    description: 'AI never runs on its own. It only assists when a team member clicks inside a deal card.',
  },
  {
    mode: 'SHADOW',
    title: 'Trial Mode',
    tag: 'Recommended',
    description: 'AI drafts suggested plans quietly for your team to review. It never edits cards or sends alerts automatically.',
  },
  {
    mode: 'TIER1_SAFE_AUTO',
    title: 'Auto-Log Internal',
    description: 'AI automatically logs verified internal summaries (with Undo). Sending customer replies still requires approval.',
  },
];

function formatBangkokTime(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Bangkok',
  });
}

function formatHumanJobStatus(job: EvaluatedCronJobHealth | undefined): string {
  if (!job || !job.lastRunAt) return 'Has not run yet';
  const when = formatBangkokTime(job.lastRunAt) || '';
  const summary = job.summary || '';

  if (job.error) return `Last check ${when} · Error: ${job.error}`;
  if (summary.includes('outside_working_hours') || (job.id === 'ai-agent-watchdog' && job.lastStatus === 'skipped')) {
    return `Last check ${when} · Paused outside working hours (08:00–17:00 BKK)`;
  }
  if (summary.includes('AUTOMATION_PAUSED_KILL_SWITCH')) {
    return `Last check ${when} · Stopped because AI Automation is Off`;
  }
  if (summary.includes('GMAIL_NOT_CONNECTED')) {
    return `Last check ${when} · Skipped (Gmail not connected on production server)`;
  }

  const threads = summary.match(/threads=(\d+)/)?.[1];
  const messages = summary.match(/messages=(\d+)/)?.[1];
  const scanned = summary.match(/scanned=(\d+)/)?.[1];
  const plans = summary.match(/plans=(\d+)/)?.[1];

  if (threads !== undefined && plans !== undefined) {
    return `Last check ${when} · Checked ${threads} active chat(s), processed ${messages ?? 0} message(s), drafted ${plans} plan(s)`;
  }
  if (scanned !== undefined && plans !== undefined) {
    return `Last check ${when} · Checked ${scanned} AI deal(s), drafted ${plans} plan(s)`;
  }
  return `Last check ${when}`;
}

function getAdvancedBadge(job: EvaluatedCronJobHealth): { label: string; className: string } {
  if (job.lastStatus === 'skipped') {
    return { label: 'Skipped', className: 'bg-amber-500/15 text-amber-300 border-amber-500/30' };
  }
  if (job.health === 'HEALTHY') {
    return { label: 'Active', className: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' };
  }
  if (job.health === 'ERROR') {
    return { label: 'Error', className: 'bg-rose-500/15 text-rose-300 border-rose-500/30' };
  }
  if (job.health === 'STALE') {
    return { label: 'Delayed', className: 'bg-amber-500/15 text-amber-300 border-amber-500/30' };
  }
  return { label: 'Not Scheduled', className: 'bg-[#252728] text-slate-400 border-[#4E4F50]' };
}

export default function AiAutomationHealthPanel({ initialOverview }: Props) {
  const { toast } = useDialog();
  const [overview, setOverview] = useState<AiAutomationAdminOverview>(initialOverview);
  const [isSaving, setIsSaving] = useState(false);
  const [runningJob, setRunningJob] = useState<'run_batch' | 'run_watchdog' | 'refresh' | null>(null);
  const [showAdvanced, setShowAdvanced] = useState(false);

  const handleRefresh = async () => {
    setRunningJob('refresh');
    try {
      const res = await fetch('/api/system/ai-automation', { cache: 'no-store' });
      const data = await res.json();
      if (res.ok && data.success) {
        setOverview({ policy: data.policy, cronHealth: data.cronHealth, telemetry: data.telemetry });
      }
    } catch {
      toast({ title: 'Refresh Failed', description: 'Unable to reload AI automation status.', type: 'error' });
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
      const res = await fetch('/api/system/ai-automation', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setOverview({ policy: data.policy, cronHealth: data.cronHealth, telemetry: data.telemetry });
        const modeLabel =
          data.policy.mode === 'PAUSED'
            ? 'Off (Manual Only)'
            : data.policy.mode === 'SHADOW'
            ? 'Trial Mode'
            : 'Auto-Log Internal';
        toast({ title: 'Settings Saved', description: `AI Automation is now set to ${modeLabel}.`, type: 'success' });
      } else {
        toast({ title: 'Save Failed', description: data.error || 'Could not save settings.', type: 'error' });
      }
    } catch {
      toast({ title: 'Save Failed', description: 'Network error while saving settings.', type: 'error' });
    } finally {
      setIsSaving(false);
    }
  };

  const handleRunNow = async (action: 'run_batch' | 'run_watchdog') => {
    setRunningJob(action);
    try {
      const res = await fetch('/api/system/ai-automation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        if (data.overview) setOverview(data.overview);
        toast({
          title: action === 'run_batch' ? 'Message Check Complete' : 'Deal Watchdog Complete',
          description: data.message,
          type: data.skipped ? 'warning' : 'success',
        });
      } else {
        toast({ title: 'Check Failed', description: data.error || 'Could not run check.', type: 'error' });
      }
    } catch {
      toast({ title: 'Check Failed', description: 'Network error while running check.', type: 'error' });
    } finally {
      setRunningJob(null);
    }
  };

  const copyCronUrl = (path: string) => {
    const fullUrl = typeof window !== 'undefined' ? `${window.location.origin}${path}` : path;
    navigator.clipboard?.writeText(fullUrl).then(() => {
      toast({ title: 'URL Copied', description: fullUrl, type: 'info' });
    }).catch(() => {});
  };

  const { policy, cronHealth, telemetry } = overview;
  const batchJob = cronHealth.jobs.find((j) => j.id === 'ai-agent-batch');
  const watchdogJob = cronHealth.jobs.find((j) => j.id === 'ai-agent-watchdog');
  const isPaused = policy.mode === 'PAUSED';

  return (
    <SettingsContent
      title="AI Automation"
      action={
        <button
          type="button"
          onClick={handleRefresh}
          disabled={runningJob !== null}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#3A3B3C] border border-[#4E4F50] hover:bg-[#4E4F50] text-xs font-medium text-slate-200 transition-colors disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${runningJob === 'refresh' ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      }
    >
      {/* 1. Simple 3-Mode Selector */}
      <SettingsGroup label="How AI Works for Your Team">
        <div className="p-4 grid grid-cols-1 md:grid-cols-3 gap-3">
          {MODE_OPTIONS.map((opt) => {
            const isSelected = policy.mode === opt.mode;
            const borderClass = isSelected
              ? opt.mode === 'PAUSED'
                ? 'border-rose-400/70 bg-[#252728]'
                : 'border-[#C7F33C] bg-[#252728]'
              : 'border-[#4E4F50] bg-[#252728]/60 hover:border-slate-400';

            return (
              <button
                key={opt.mode}
                type="button"
                disabled={isSaving}
                onClick={() => handlePatchPolicy({ mode: opt.mode })}
                className={`text-left p-4 rounded-2xl border transition-colors flex flex-col justify-between gap-2.5 ${borderClass} disabled:opacity-60`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <span className="text-sm font-semibold text-slate-100 flex items-center gap-1.5 whitespace-nowrap">
                      {opt.mode === 'PAUSED' ? (
                        <PauseCircle className="w-4 h-4 text-rose-400 shrink-0" />
                      ) : opt.mode === 'SHADOW' ? (
                        <ShieldCheck className="w-4 h-4 text-[#C7F33C] shrink-0" />
                      ) : (
                        <Sparkles className="w-4 h-4 text-sky-400 shrink-0" />
                      )}
                      {opt.title}
                    </span>
                    <span
                      className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 border ${
                        isSelected
                          ? opt.mode === 'PAUSED'
                            ? 'bg-rose-400 border-rose-400 text-black'
                            : 'bg-[#C7F33C] border-[#C7F33C] text-black'
                          : 'border-[#4E4F50] bg-transparent'
                      }`}
                    >
                      {isSelected && <Check className="w-3 h-3 stroke-[3]" />}
                    </span>
                  </div>
                  {opt.tag && (
                    <span className="inline-block mb-1.5 text-[10px] font-semibold uppercase tracking-wide px-2 py-0.5 rounded-full bg-[#C7F33C]/15 text-[#C7F33C]">
                      {opt.tag}
                    </span>
                  )}
                  <p className="text-xs text-slate-300 leading-relaxed">{opt.description}</p>
                </div>
              </button>
            );
          })}
        </div>
      </SettingsGroup>

      {/* 2. Only the 2 AI Automatic Checks */}
      <SettingsGroup label="Automatic AI Checks">
        <SettingsRow className="gap-4">
          <div className="flex flex-col min-w-0">
            <span className="text-sm font-semibold text-slate-100">Check New Customer Messages</span>
            <span className="text-xs text-slate-300 mt-0.5">
              Reads new WhatsApp &amp; LINE messages on AI-tracked deals and drafts follow-up steps.
            </span>
            <span className="text-[11px] text-slate-400 mt-1">{formatHumanJobStatus(batchJob)}</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={isSaving || isPaused}
              onClick={() => handlePatchPolicy({ enabledCronBatch: !policy.enabledCronBatch })}
              className={`px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors disabled:opacity-40 ${
                policy.enabledCronBatch && !isPaused
                  ? 'bg-[#C7F33C]/15 text-[#C7F33C] border-[#C7F33C]/35'
                  : 'bg-[#252728] text-slate-400 border-[#4E4F50]'
              }`}
            >
              {policy.enabledCronBatch && !isPaused ? 'On' : 'Off'}
            </button>
            <button
              type="button"
              disabled={runningJob !== null || isPaused}
              onClick={() => handleRunNow('run_batch')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#252728] border border-[#4E4F50] hover:border-[#C7F33C] text-xs font-medium text-slate-200 transition-colors disabled:opacity-40"
            >
              <Play className="w-3 h-3" />
              {runningJob === 'run_batch' ? 'Checking...' : 'Run Now'}
            </button>
          </div>
        </SettingsRow>

        <SettingsRow className="gap-4">
          <div className="flex flex-col min-w-0">
            <span className="text-sm font-semibold text-slate-100">Check Unreplied &amp; Overdue Deals</span>
            <span className="text-xs text-slate-300 mt-0.5">
              Flags unanswered customer chats/emails (&gt; 2 working hours) and overdue red cards during 08:00–17:00 BKK.
            </span>
            <span className="text-[11px] text-slate-400 mt-1">{formatHumanJobStatus(watchdogJob)}</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={isSaving || isPaused}
              onClick={() => handlePatchPolicy({ enabledCronWatchdog: !policy.enabledCronWatchdog })}
              className={`px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors disabled:opacity-40 ${
                policy.enabledCronWatchdog && !isPaused
                  ? 'bg-[#C7F33C]/15 text-[#C7F33C] border-[#C7F33C]/35'
                  : 'bg-[#252728] text-slate-400 border-[#4E4F50]'
              }`}
            >
              {policy.enabledCronWatchdog && !isPaused ? 'On' : 'Off'}
            </button>
            <button
              type="button"
              disabled={runningJob !== null || isPaused}
              onClick={() => handleRunNow('run_watchdog')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#252728] border border-[#4E4F50] hover:border-[#C7F33C] text-xs font-medium text-slate-200 transition-colors disabled:opacity-40"
            >
              <Play className="w-3 h-3" />
              {runningJob === 'run_watchdog' ? 'Checking...' : 'Run Now'}
            </button>
          </div>
        </SettingsRow>
      </SettingsGroup>

      {/* 3. Plain-English Status Summary */}
      <SettingsGroup label="Current Status">
        <div className="p-4 grid grid-cols-2 md:grid-cols-4 gap-3">
          <div className="p-3.5 rounded-xl bg-[#252728] border border-[#4E4F50]">
            <div className="text-xs text-slate-400">AI-Tracked Deals</div>
            <div className="text-xl font-bold text-slate-100 mt-1">
              {telemetry.aiEnabledOpenDeals}
              <span className="text-xs font-normal text-slate-400"> / {telemetry.openDealsTotal} open</span>
            </div>
          </div>
          <div className="p-3.5 rounded-xl bg-[#252728] border border-[#4E4F50]">
            <div className="text-xs text-slate-400">Waiting on Tracked Deals</div>
            <div className="text-xl font-bold text-slate-100 mt-1">
              {telemetry.pendingTrackedMessages}
              <span className="text-xs font-normal text-slate-400"> msgs</span>
            </div>
            {telemetry.pendingUnpinnedMessages > 0 && (
              <div className="text-[11px] text-slate-500 mt-0.5">
                +{telemetry.pendingUnpinnedMessages} in unlinked groups
              </div>
            )}
          </div>
          <div className="p-3.5 rounded-xl bg-[#252728] border border-[#4E4F50]">
            <div className="text-xs text-slate-400">Suggested Plans</div>
            <div className="text-xl font-bold text-slate-100 mt-1">
              {telemetry.pendingPlans}
              <span className="text-xs font-normal text-slate-400"> to review · {telemetry.approvedPlans} approved</span>
            </div>
          </div>
          <div className="p-3.5 rounded-xl bg-[#252728] border border-[#4E4F50]">
            <div className="text-xs text-slate-400">Export Gmail</div>
            <div className="mt-1.5 flex items-center gap-1.5 text-xs font-semibold">
              {telemetry.gmailConnected ? (
                <>
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span className="text-emerald-300 truncate" title={telemetry.gmailEmail || 'Connected'}>
                    {telemetry.gmailEmail || 'Connected'}
                  </span>
                </>
              ) : (
                <>
                  <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0" />
                  <span className="text-amber-300">Needs Reconnect</span>
                </>
              )}
            </div>
          </div>
        </div>
      </SettingsGroup>

      {/* 4. Collapsible Developer Schedules (hidden by default to prevent visual clutter) */}
      <SettingsGroup label="Advanced">
        <button
          type="button"
          onClick={() => setShowAdvanced((v) => !v)}
          className="w-full flex items-center justify-between p-4 text-left hover:bg-[#4E4F50]/40 transition-colors"
        >
          <div className="flex flex-col">
            <span className="text-sm font-medium text-slate-200 flex items-center gap-1.5">
              {showAdvanced ? <ChevronDown className="w-4 h-4 text-slate-400" /> : <ChevronRight className="w-4 h-4 text-slate-400" />}
              Background Schedules (Developer Setup)
            </span>
            <span className="text-xs text-slate-400 mt-0.5 pl-5">
              View all {cronHealth.jobs.length} server schedules and copy endpoint URLs for external schedulers (e.g. cron-job.org).
            </span>
          </div>
          <span className="text-xs text-slate-400 shrink-0">
            {showAdvanced ? 'Hide' : 'Show'}
          </span>
        </button>

        {showAdvanced &&
          cronHealth.jobs.map((job) => {
            const badge = getAdvancedBadge(job);
            return (
              <SettingsRow key={job.id} className="gap-4 bg-[#252728]/40">
                <div className="flex flex-col min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-medium text-slate-200">{job.label}</span>
                    <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${badge.className}`}>
                      {badge.label}
                    </span>
                  </div>
                  <span className="text-xs text-slate-400 mt-0.5">{formatHumanJobStatus(job)}</span>
                  <span className="font-mono text-[11px] text-slate-500 mt-0.5">{job.path}</span>
                </div>
                <button
                  type="button"
                  onClick={() => copyCronUrl(job.path)}
                  className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#3A3B3C] border border-[#4E4F50] hover:bg-[#4E4F50] text-xs text-slate-200 transition-colors"
                >
                  <Copy className="w-3 h-3" />
                  Copy URL
                </button>
              </SettingsRow>
            );
          })}
      </SettingsGroup>
    </SettingsContent>
  );
}
