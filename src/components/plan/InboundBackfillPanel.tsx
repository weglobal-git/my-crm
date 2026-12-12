"use client";

import React, { useState } from "react";
import {
  CheckCircle2,
  FastForward,
  History,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  ShieldCheck,
  Sparkles,
} from "lucide-react";

export interface SyncStateDto {
  lastHistoryId: string | null;
  lastForwardSyncAt: string | null;
  backfillStatus: "IDLE" | "RUNNING" | "PAUSED" | "COMPLETED";
  backfillMonths: number;
  backfillOldestDateReached: string | null;
  backfillProcessedThreads: number;
  backfillTotalThreadsEstimate: number;
  progressPct: number;
  backfillSkippedZeroToken: number;
  backfillAiAnalyzed: number;
  backfillLeadsFound: number;
  backfillMissedUnreplied: number;
  backfillTokensUsed: number;
  backfillEstimatedCostUsd: number;
  backfillCompletedAt: string | null;
}

type SliceId =
  | "RETRY_DEFERRED"
  | "SPAM_CORP_ONLY"
  | "OLDER_VERSION"
  | "LAST_30D_NON_LEAD";

interface RecheckPreview {
  slice: SliceId;
  totalMatching: number;
  cappedCount: number;
  estimatedTotalTokens: number;
  estimatedUsd: number;
  estimatedThb: number;
}

interface InboundBackfillPanelProps {
  syncState: SyncStateDto | null;
  onStatusMessage: (msg: string) => void;
  onRefreshReport: () => Promise<void>;
}

const SLICE_OPTIONS: Array<{ id: SliceId; label: string; hint: string }> = [
  {
    id: "RETRY_DEFERRED",
    label: "Retry Deferred Only",
    hint: "Unscreened threads deferred by per-run AI cap",
  },
  {
    id: "SPAM_CORP_ONLY",
    label: "Corporate-Domain Spam",
    hint: "Non-Gmail corporate domains marked SPAM (not human-locked)",
  },
  {
    id: "OLDER_VERSION",
    label: "Older AI Classifier Version",
    hint: "Rows screened before the latest rules/prompt upgrade",
  },
  {
    id: "LAST_30D_NON_LEAD",
    label: "Last 30d Non-Leads",
    hint: "Recent SPAM/DEFERRED rows (skips human-locked items)",
  },
];

function formatShortDate(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(d);
}

/**
 * Self-Retiring 12-Month Historical Backfill Controller + 3-Mode Smart Recheck
 * with mandatory Dry-Run Token & Cost Estimator (zero blind 10,000-email re-scans).
 */
export function InboundBackfillPanel({
  syncState,
  onStatusMessage,
  onRefreshReport,
}: InboundBackfillPanelProps) {
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [selectedSlice, setSelectedSlice] = useState<SliceId>("RETRY_DEFERRED");
  const [preview, setPreview] = useState<RecheckPreview | null>(null);

  const postAction = async (
    actionKey: string,
    payload: Record<string, unknown>,
    onSuccess: (json: Record<string, unknown>) => void
  ) => {
    setBusyAction(actionKey);
    try {
      const res = await fetch("/api/plan/inbound-report", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = (await res.json()) as Record<string, unknown>;
      if (!res.ok) {
        onStatusMessage(String(json.error || "Action failed"));
        return;
      }
      onSuccess(json);
      await onRefreshReport();
    } finally {
      setBusyAction(null);
    }
  };

  const status = syncState?.backfillStatus ?? "IDLE";
  const pct = syncState?.progressPct ?? 0;

  return (
    <div className="space-y-4">
      {/* 1. Self-Retiring Historical Backfill Card */}
      <div className="rounded-xl bg-[#252728] border border-[#3A3B3C] p-4 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2">
              <History className="w-4 h-4 text-[#C7F33C]" />
              <h3 className="text-xs font-bold text-slate-100">
                Historical Missed-Lead Backfill ({syncState?.backfillMonths ?? 12} Months)
              </h3>
              <span
                className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                  status === "RUNNING"
                    ? "bg-[#242D16] text-[#C7F33C] border-[#688523]"
                    : status === "COMPLETED"
                      ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/40"
                      : status === "PAUSED"
                        ? "bg-amber-500/15 text-amber-300 border-amber-500/40"
                        : "bg-[#1C1C1D] text-slate-400 border-[#3A3B3C]"
                }`}
              >
                {status === "RUNNING"
                  ? "Running on 15m Cron (Auto-Retires when 100%)"
                  : status === "COMPLETED"
                    ? "Completed · Cron Auto-Retired (0 Overhead)"
                    : status === "PAUSED"
                      ? "Paused"
                      : "Not Started"}
              </span>
            </div>
            <p className="text-[11px] text-slate-400">
              Metadata-first thread scan skips already-replied &amp; internal threads at 0 tokens. Once 100% finished, the 15m cron automatically retires backfill work with zero ongoing cost.
            </p>
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            {status !== "RUNNING" ? (
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() =>
                  void postAction(
                    "START_12M",
                    {
                      action: "BACKFILL_START",
                      months: status === "COMPLETED" ? 24 : 12,
                      reset: status === "COMPLETED",
                    },
                    () =>
                      onStatusMessage(
                        status === "COMPLETED"
                          ? "Started 24-month historical backfill on 15m cron (auto-retires on completion)"
                          : "Started 12-month historical backfill on 15m cron (auto-retires on completion)"
                      )
                  )
                }
                className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-full bg-[#C7F33C] hover:bg-[#b5dc35] text-black text-xs font-bold cursor-pointer disabled:opacity-40"
              >
                {busyAction === "START_12M" ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Play className="w-3.5 h-3.5" />
                )}
                <span>
                  {status === "PAUSED"
                    ? "Resume Backfill"
                    : status === "COMPLETED"
                      ? "Extend to 24 Months"
                      : "Start 12M Backfill"}
                </span>
              </button>
            ) : (
              <>
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() =>
                    void postAction(
                      "RUN_CHUNK",
                      { action: "BACKFILL_RUN_CHUNK" },
                      (json) => {
                        const c = json.chunk as {
                          threadsInPage?: number;
                          skippedZeroToken?: number;
                          aiAnalyzedCount?: number;
                          missedLeadsFound?: number;
                          completedNow?: boolean;
                        };
                        onStatusMessage(
                          c?.completedNow
                            ? "Backfill reached 100% and auto-retired!"
                            : `Chunk done: ${c?.threadsInPage ?? 0} threads · 0-Tok Skip: ${c?.skippedZeroToken ?? 0} · AI: ${c?.aiAnalyzedCount ?? 0} · Missed Leads: +${c?.missedLeadsFound ?? 0}`
                        );
                      }
                    )
                  }
                  className="inline-flex items-center gap-1.5 h-8 px-3 rounded-full bg-[#3A3B3C] hover:bg-[#C7F33C] text-slate-100 hover:text-black text-xs font-semibold cursor-pointer disabled:opacity-40"
                >
                  {busyAction === "RUN_CHUNK" ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <FastForward className="w-3.5 h-3.5" />
                  )}
                  <span>Run 1 Chunk Now</span>
                </button>
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() =>
                    void postAction("PAUSE", { action: "BACKFILL_PAUSE" }, () =>
                      onStatusMessage("Historical backfill paused — 15m cron will skip backfill")
                    )
                  }
                  className="inline-flex items-center gap-1 h-8 px-3 rounded-full bg-[#1C1C1D] border border-[#3A3B3C] text-xs font-medium text-slate-300 hover:text-white cursor-pointer"
                >
                  <Pause className="w-3 h-3" />
                  <span>Pause</span>
                </button>
              </>
            )}
          </div>
        </div>

        {/* Progress Bar */}
        <div className="space-y-1.5 tabular-nums">
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-slate-300 font-medium">
              Processed {(syncState?.backfillProcessedThreads ?? 0).toLocaleString()} /{" "}
              {(syncState?.backfillTotalThreadsEstimate ?? 0).toLocaleString()} est. threads
            </span>
            <span className="text-[#C7F33C] font-bold">{pct}%</span>
          </div>
          <div className="w-full h-2 rounded-full bg-[#1C1C1D] overflow-hidden border border-[#3A3B3C]">
            <div
              className="h-full bg-[#C7F33C] transition-all duration-300"
              style={{ width: `${pct}%` }}
            />
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[10.5px] text-slate-400">
            <span>0-Tok Skipped: {(syncState?.backfillSkippedZeroToken ?? 0).toLocaleString()}</span>
            <span>AI Analyzed: {(syncState?.backfillAiAnalyzed ?? 0).toLocaleString()}</span>
            <span className="text-[#C7F33C] font-semibold">
              Missed Leads Found: {syncState?.backfillMissedUnreplied ?? 0}
            </span>
            <span>
              Tokens: {(syncState?.backfillTokensUsed ?? 0).toLocaleString()} ($
              {(syncState?.backfillEstimatedCostUsd ?? 0).toFixed(4)})
            </span>
            <span>
              Oldest Reached: {formatShortDate(syncState?.backfillOldestDateReached ?? null)}
            </span>
            {syncState?.lastHistoryId && (
              <span>Live Cursor: #{syncState.lastHistoryId}</span>
            )}
          </div>
        </div>
      </div>

      {/* 2. Smart Targeted Recheck Card (Zero Blind Re-Scanning) */}
      <div className="rounded-xl bg-[#252728] border border-[#3A3B3C] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-[#C7F33C]" />
              <h3 className="text-xs font-bold text-slate-100">
                Smart Targeted Recheck (Never Re-Scans 10,000+ Emails Blindly)
              </h3>
            </div>
            <p className="text-[11px] text-slate-400">
              Human-locked items (Accurate / Replied / Done) are permanently excluded. Always preview exact token cost before running AI re-evaluation (hard-capped at 25 rows/click).
            </p>
          </div>

          <button
            type="button"
            disabled={busyAction !== null}
            onClick={() =>
              void postAction(
                "REFRESH_REPLIES",
                { action: "RECHECK_REFRESH_REPLIES" },
                (json) => {
                  const r = json.result as { checked?: number; markedReplied?: number };
                  onStatusMessage(
                    `0-Token Reply Sync: checked ${r?.checked ?? 0} unreplied rows · ${r?.markedReplied ?? 0} already replied by Sales`
                  );
                }
              )
            }
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-full bg-[#1C1C1D] border border-[#3A3B3C] hover:border-[#C7F33C] text-xs font-semibold text-slate-200 hover:text-[#C7F33C] cursor-pointer disabled:opacity-40"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${
                busyAction === "REFRESH_REPLIES" ? "animate-spin" : ""
              }`}
            />
            <span>Refresh Reply Status (0 tok)</span>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {SLICE_OPTIONS.map((opt) => {
            const active = selectedSlice === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  setSelectedSlice(opt.id);
                  setPreview(null);
                }}
                className={`text-left rounded-xl border px-3 py-2 transition-colors cursor-pointer ${
                  active
                    ? "border-[#C7F33C] bg-[#C7F33C]/10"
                    : "border-[#3A3B3C] bg-[#1C1C1D] hover:border-[#4E4F50]"
                }`}
              >
                <div
                  className={`text-xs font-semibold ${
                    active ? "text-[#C7F33C]" : "text-slate-200"
                  }`}
                >
                  {opt.label}
                </div>
                <div className="text-[10.5px] text-slate-400 mt-0.5">{opt.hint}</div>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button
            type="button"
            disabled={busyAction !== null}
            onClick={() =>
              void postAction(
                "PREVIEW",
                { action: "RECHECK_PREVIEW", slice: selectedSlice },
                (json) => {
                  setPreview(json.preview as RecheckPreview);
                }
              )
            }
            className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-full bg-[#3A3B3C] hover:bg-[#4E4F50] text-xs font-semibold text-slate-100 cursor-pointer disabled:opacity-40"
          >
            {busyAction === "PREVIEW" ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Sparkles className="w-3.5 h-3.5 text-[#C7F33C]" />
            )}
            <span>Dry-Run Cost Preview (0 tok)</span>
          </button>

          {preview && (
            <div className="flex flex-wrap items-center gap-2.5 text-xs bg-[#1C1C1D] border border-[#3A3B3C] rounded-full px-3.5 py-1.5 tabular-nums">
              <span className="text-slate-200">
                Matched <strong>{preview.totalMatching}</strong> (will run{" "}
                <strong className="text-[#C7F33C]">{preview.cappedCount}</strong>)
              </span>
              <span className="text-slate-400">
                ~{preview.estimatedTotalTokens.toLocaleString()} tok (~$
                {preview.estimatedUsd.toFixed(4)} / ฿{preview.estimatedThb.toFixed(2)})
              </span>
              {preview.cappedCount > 0 ? (
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() =>
                    void postAction(
                      "EXECUTE",
                      { action: "RECHECK_EXECUTE", slice: preview.slice },
                      (json) => {
                        const r = json.result as {
                          processed?: number;
                          upgradedToLead?: number;
                          tokensUsed?: number;
                        };
                        setPreview(null);
                        onStatusMessage(
                          `Smart Recheck done: ${r?.processed ?? 0} re-checked · +${r?.upgradedToLead ?? 0} upgraded to B2B Lead · ${r?.tokensUsed ?? 0} tok`
                        );
                      }
                    )
                  }
                  className="inline-flex items-center gap-1 h-6 px-3 rounded-full bg-[#C7F33C] text-black text-[11px] font-bold cursor-pointer disabled:opacity-40"
                >
                  {busyAction === "EXECUTE" ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <CheckCircle2 className="w-3 h-3" />
                  )}
                  <span>Confirm &amp; Run</span>
                </button>
              ) : (
                <span className="text-emerald-300 font-semibold">Nothing to recheck</span>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
