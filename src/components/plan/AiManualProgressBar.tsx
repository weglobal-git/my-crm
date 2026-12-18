"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle2, Clock, Laptop, Sparkles, X } from "lucide-react";
import { GeminiIcon } from "@/components/ui/GeminiIcon";
import type { AiManualProgressDto } from "@/lib/plan/core/country-report-types";

export interface LocalEnrichProgressState {
  countryCode: string;
  countryName: string;
  startedAtMs: number;
  hasGovSync: boolean;
}

export interface ArmedPromptNotice {
  id: number;
  label: string;
  etaLabel: string;
  armedAtMs: number;
}

interface AiManualProgressBarProps {
  localEnrichJob: LocalEnrichProgressState | null;
  armedPrompt: ArmedPromptNotice | null;
  onDismissArmedPrompt: () => void;
  onAiRunFinished: () => Promise<void> | void;
}

function formatClock(totalSec: number): string {
  const safe = Math.max(0, Math.floor(totalSec));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function formatRemainingEta(remSec: number): string {
  if (remSec <= 45) return "< 1 min left";
  const mins = Math.ceil(remSec / 60);
  return `~${mins} min left`;
}

function getLocalEnrichPhase(elapsedSec: number, hasGovSync: boolean): {
  stepLabel: string;
  pct: number;
} {
  if (elapsedSec < 5) {
    return {
      stepLabel: hasGovSync ? "1/4 Syncing Gov Registry & Legacy Leads..." : "1/4 Syncing Legacy Leads...",
      pct: 18,
    };
  }
  if (elapsedSec < 18) {
    return { stepLabel: "2/4 Discovering Google Maps B2B & Coordinates...", pct: 52 };
  }
  if (elapsedSec < 25) {
    return { stepLabel: "3/4 Auditing Websites & Classifying B2B Fit...", pct: 78 };
  }
  return { stepLabel: "4/4 Computing Sea Port Distances & Report...", pct: 92 };
}

export function AiManualProgressBar({
  localEnrichJob,
  armedPrompt,
  onDismissArmedPrompt,
  onAiRunFinished,
}: AiManualProgressBarProps) {
  const [serverProgress, setServerProgress] = useState<AiManualProgressDto | null>(null);
  const [completedBanner, setCompletedBanner] = useState<{
    jobLabel: string;
    completedCount: number;
  } | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const wasRunningRef = useRef(false);
  const lastActiveLabelRef = useRef<string>("Manual AI Research");
  const lastCompletedSeenRef = useRef<number>(0);
  const armedPromptRef = useRef<ArmedPromptNotice | null>(armedPrompt);
  const onDismissArmedPromptRef = useRef(onDismissArmedPrompt);
  const onAiRunFinishedRef = useRef(onAiRunFinished);
  useEffect(() => {
    armedPromptRef.current = armedPrompt;
  }, [armedPrompt]);
  useEffect(() => {
    onDismissArmedPromptRef.current = onDismissArmedPrompt;
  }, [onDismissArmedPrompt]);
  useEffect(() => {
    onAiRunFinishedRef.current = onAiRunFinished;
  }, [onAiRunFinished]);

  const pollProgress = useCallback(async () => {
    try {
      const res = await fetch("/api/plan/ai-progress", { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as AiManualProgressDto;
      setServerProgress(data);

      const latestCompletedMs = data.latestCompletedAt
        ? Date.parse(data.latestCompletedAt)
        : 0;
      const currentArmed = armedPromptRef.current;

      if (data.isRunning) {
        wasRunningRef.current = true;
        if (data.activeJobLabel) {
          lastActiveLabelRef.current = data.activeJobLabel;
        }
        setCompletedBanner(null);
      } else {
        const finishedAfterArmed = Boolean(
          currentArmed &&
            Number.isFinite(latestCompletedMs) &&
            latestCompletedMs > currentArmed.armedAtMs &&
            latestCompletedMs > lastCompletedSeenRef.current
        );
        if (wasRunningRef.current || finishedAfterArmed) {
          wasRunningRef.current = false;
          if (Number.isFinite(latestCompletedMs) && latestCompletedMs > 0) {
            lastCompletedSeenRef.current = latestCompletedMs;
          }
          onDismissArmedPromptRef.current();
          setCompletedBanner({
            jobLabel:
              currentArmed?.label ||
              data.latestCompletedJobLabel ||
              lastActiveLabelRef.current,
            completedCount: Math.max(1, data.completedRecentCount),
          });
          void onAiRunFinishedRef.current();
        }
      }
    } catch {
      // Ignore transient network errors
    }
  }, []);

  // Single mount check so refreshing /plan mid-run still shows active progress (zero idle polling after)
  useEffect(() => {
    const timer = setTimeout(() => {
      void pollProgress();
    }, 300);
    return () => clearTimeout(timer);
  }, [pollProgress]);

  const isServerRunning = Boolean(serverProgress?.isRunning);
  const isArmedActive = Boolean(armedPrompt && nowMs - armedPrompt.armedAtMs < 10 * 60 * 1000);
  const shouldPollServer = isServerRunning || isArmedActive;

  // Poll every 5s ONLY when user armed a prompt or an AI run is actively IN_FLIGHT,
  // and check immediately when returning focus to the browser tab.
  useEffect(() => {
    if (!shouldPollServer) return;
    const id = setInterval(() => {
      void pollProgress();
    }, 5000);
    const onWake = () => {
      if (document.visibilityState === "visible") {
        void pollProgress();
      }
    };
    window.addEventListener("focus", onWake);
    document.addEventListener("visibilitychange", onWake);
    return () => {
      clearInterval(id);
      window.removeEventListener("focus", onWake);
      document.removeEventListener("visibilitychange", onWake);
    };
  }, [shouldPollServer, pollProgress]);

  // 1-second local clock tick ONLY while a bar is visibly active
  const needsClockTick = Boolean(localEnrichJob || isServerRunning || isArmedActive);
  useEffect(() => {
    if (!needsClockTick) return;
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, [needsClockTick]);

  // Auto-hide completed banner after 12 seconds
  useEffect(() => {
    if (!completedBanner) return;
    const t = setTimeout(() => setCompletedBanner(null), 12000);
    return () => clearTimeout(t);
  }, [completedBanner]);

  // Priority 1: In-browser Auto-Enrich All-in-One live progress
  if (localEnrichJob) {
    const elapsedSec = Math.max(0, Math.floor((nowMs - localEnrichJob.startedAtMs) / 1000));
    const phase = getLocalEnrichPhase(elapsedSec, localEnrichJob.hasGovSync);

    return (
      <div className="fixed bottom-4 right-4 z-[130] w-[356px] max-w-[calc(100vw-32px)] rounded-2xl border border-[#688523] bg-[#1C1C1D] p-3.5 space-y-2.5">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <GeminiIcon thinking className="w-4 h-4 text-[#C7F33C] shrink-0" />
            <div className="min-w-0">
              <div className="text-xs font-bold text-slate-100 truncate">
                Auto-Enrich: {localEnrichJob.countryName} ({localEnrichJob.countryCode})
              </div>
              <div className="text-[11px] text-slate-400 truncate">{phase.stepLabel}</div>
            </div>
          </div>
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#242D16] border border-[#688523] text-[10px] font-mono font-bold text-[#C7F33C] tabular-nums shrink-0">
            <Clock className="w-2.5 h-2.5" />
            {formatClock(elapsedSec)}
          </span>
        </div>

        <div className="h-1.5 w-full rounded-full bg-[#3A3B3C] overflow-hidden">
          <div
            className="h-full rounded-full bg-[#C7F33C] transition-all duration-500"
            style={{ width: `${phase.pct}%` }}
          />
        </div>

        <div className="flex items-center justify-between gap-2 text-[10px]">
          <span className="text-slate-400 tabular-nums">Est. ~0.5–1 min total</span>
          <span className="inline-flex items-center gap-1 text-amber-300 font-semibold">
            <Laptop className="w-3 h-3 shrink-0" />
            <span>Keep laptop open</span>
          </span>
        </div>
      </div>
    );
  }

  // Priority 2: Active Manual Antigravity AI Research running in chat
  if (isServerRunning && serverProgress) {
    const countryTag =
      serverProgress.activeCountries.length > 0
        ? ` · ${serverProgress.activeCountries.join(", ")}`
        : "";
    return (
      <div className="fixed bottom-4 right-4 z-[130] w-[364px] max-w-[calc(100vw-32px)] rounded-2xl border border-[#C7F33C]/70 bg-[#1C1C1D] p-3.5 space-y-2.5">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <GeminiIcon thinking className="w-4 h-4 text-[#C7F33C] shrink-0" />
            <div className="min-w-0">
              <div className="text-xs font-bold text-slate-100 truncate">
                {serverProgress.activeJobLabel || "Manual AI Research"}
                {countryTag}
              </div>
              <div className="text-[11px] text-slate-400 tabular-nums">
                {serverProgress.inFlightCount} active
                {serverProgress.completedRecentCount > 0
                  ? ` · ${serverProgress.completedRecentCount} completed`
                  : ""}
                {" · "}
                {formatRemainingEta(serverProgress.estimatedRemainingSec)}
              </div>
            </div>
          </div>
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#242D16] border border-[#688523] text-[10px] font-mono font-bold text-[#C7F33C] tabular-nums shrink-0">
            <Clock className="w-2.5 h-2.5" />
            {formatClock(serverProgress.elapsedSec)}
          </span>
        </div>

        <div className="h-1.5 w-full rounded-full bg-[#3A3B3C] overflow-hidden">
          <div
            className="h-full rounded-full bg-[#C7F33C] transition-all duration-700"
            style={{ width: `${serverProgress.progressPct}%` }}
          />
        </div>

        <div className="flex items-center justify-between gap-2 text-[10px]">
          <span className="text-slate-400 tabular-nums">
            Est. ~{serverProgress.estimatedTotalMin} min batch ({serverProgress.progressPct}%)
          </span>
          <span className="inline-flex items-center gap-1 text-amber-300 font-semibold">
            <Laptop className="w-3 h-3 shrink-0" />
            <span>Do not close laptop</span>
          </span>
        </div>
      </div>
    );
  }

  // Priority 3: Completed banner (safe to close laptop)
  if (completedBanner) {
    return (
      <div className="fixed bottom-4 right-4 z-[130] w-[356px] max-w-[calc(100vw-32px)] rounded-2xl border border-emerald-500/50 bg-[#1C1C1D] p-3.5 space-y-1.5">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            <div className="min-w-0">
              <div className="text-xs font-bold text-emerald-300 truncate">
                AI Research Complete · Data Refreshed
              </div>
              <div className="text-[11px] text-slate-300 truncate">
                {completedBanner.jobLabel}
                {completedBanner.completedCount > 0
                  ? ` (${completedBanner.completedCount} items processed)`
                  : ""}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setCompletedBanner(null)}
            className="p-1 rounded-md text-slate-400 hover:text-white hover:bg-[#3A3B3C] cursor-pointer"
            aria-label="Dismiss completion banner"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    );
  }

  // Priority 4: Armed state right after clicking "Copy AI Prompt"
  if (isArmedActive && armedPrompt) {
    return (
      <div className="fixed bottom-4 right-4 z-[130] w-[364px] max-w-[calc(100vw-32px)] rounded-2xl border border-[#4E4F50] bg-[#1C1C1D] p-3.5 space-y-2">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Sparkles className="w-4 h-4 text-[#C7F33C] shrink-0" />
            <div className="min-w-0">
              <div className="text-xs font-bold text-slate-100 truncate">
                AI Prompt Copied · {armedPrompt.label}
              </div>
              <div className="text-[11px] text-slate-400 leading-snug mt-0.5">
                Paste into Antigravity Chat to run ({armedPrompt.etaLabel}). Live progress will appear here automatically.
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onDismissArmedPrompt}
            className="p-1 rounded-md text-slate-400 hover:text-white hover:bg-[#3A3B3C] cursor-pointer shrink-0"
            aria-label="Dismiss prompt notice"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
        <div className="flex items-center justify-between gap-2 text-[10px]">
          <span className="text-[#C7F33C] font-semibold">Est. {armedPrompt.etaLabel}</span>
          <span className="inline-flex items-center gap-1 text-amber-300 font-medium">
            <Laptop className="w-3 h-3 shrink-0" />
            <span>Keep laptop open while running</span>
          </span>
        </div>
      </div>
    );
  }

  return null;
}
