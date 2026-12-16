"use client";

import React, { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import useSWR from "swr";
import {
  Activity,
  Archive,
  ArrowRight,
  Check,
  Clock,
  Cpu,
  Loader2,
  RefreshCw,
  ShieldCheck,
  ThumbsDown,
  ThumbsUp,
  X,
} from "lucide-react";

import { InboundBackfillPanel, type SyncStateDto } from "./InboundBackfillPanel";

interface InboundReportSummary {
  totalRuns: number;
  totalEmailsScanned: number;
  totalSkippedZeroToken: number;
  preFilterSavePct: number;
  totalAiAnalyzed: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalTokens: number;
  avgTokensPerAiEmail: number;
  estimatedCostUsd: number;
  leadsCreated: number;
  retailFiltered: number;
  partnersFound: number;
  spamIgnored: number;
  reviewedCount: number;
  accurateCount: number;
  inaccurateCount: number;
  accuracyPct: number | null;
}

interface InboundRunDto {
  id: string;
  trigger: string;
  emailsScanned: number;
  skippedZeroToken: number;
  aiAnalyzedCount: number;
  leadsCreated: number;
  retailFiltered: number;
  partnersFound: number;
  spamIgnored: number;
  totalTokens: number;
  estimatedCostUsd: number;
  latencyMs: number;
  notes: string | null;
  createdAt: string;
}

interface InboundEmailLogDto {
  id: string;
  sourceType: string;
  fromEmail: string;
  senderName: string | null;
  companyName: string | null;
  countryCode: string | null;
  phone: string | null;
  topic: string | null;
  subject: string;
  snippet: string;
  aiCategory: string;
  aiScore: number;
  aiReasonTh: string;
  tokensUsed: number;
  modelUsed: string | null;
  linkedEntityId: string | null;
  crmCompanyId: string | null;
  replyStatus?: string;
  isHumanLocked?: boolean;
  isBackfill?: boolean;
  humanFeedback: string | null;
  emailDate: string;
}

interface InboundReportResponse {
  syncState?: SyncStateDto | null;
  summary: InboundReportSummary;
  runs: InboundRunDto[];
  logs: InboundEmailLogDto[];
}

interface InboundLeadReportModalProps {
  isOpen: boolean;
  onClose: () => void;
  onBoardChanged?: () => Promise<void>;
}

type CategoryFilter =
  | "ALL"
  | "B2B_BUYER_LEAD"
  | "RETAIL_SMALL_ORDER"
  | "PARTNER_SERVICE"
  | "OPERATIONAL_EXISTING"
  | "SPAM_VENDOR"
  | "SKIPPED_PREFILTER"
  | "UNREVIEWED";

const CATEGORY_BADGES: Record<string, { label: string; cls: string }> = {
  B2B_BUYER_LEAD: {
    label: "B2B Lead",
    cls: "bg-[#242D16] text-[#C7F33C] border-[#688523]",
  },
  RETAIL_SMALL_ORDER: {
    label: "Retail / Small",
    cls: "bg-amber-500/15 text-amber-300 border-amber-500/30",
  },
  PARTNER_SERVICE: {
    label: "Partner / 3PL",
    cls: "bg-violet-500/15 text-violet-300 border-violet-500/30",
  },
  OPERATIONAL_EXISTING: {
    label: "Operational",
    cls: "bg-slate-500/15 text-slate-300 border-slate-500/30",
  },
  SPAM_VENDOR: {
    label: "Spam / Vendor",
    cls: "bg-rose-500/15 text-rose-300 border-rose-500/30",
  },
  SKIPPED_PREFILTER: {
    label: "0-Token Skip",
    cls: "bg-[#252728] text-slate-400 border-[#3A3B3C]",
  },
};

function formatDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);
}

async function fetchInboundReport(url: string): Promise<InboundReportResponse> {
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) throw new Error("Failed to load inbound screening report");
  return (await res.json()) as InboundReportResponse;
}

/**
 * Full-screen flat dark Audit Report for the Inbound Gmail & Webflow AI Lead Monitor:
 * tracks 0-token pre-filter savings, token consumption, cost, run history,
 * human accuracy feedback (Accurate / Wrong), and 1-click lead recovery actions.
 */
export function InboundLeadReportModal({
  isOpen,
  onClose,
  onBoardChanged,
}: InboundLeadReportModalProps) {
  const {
    data,
    isLoading,
    mutate: mutateReport,
  } = useSWR<InboundReportResponse>(
    isOpen ? "/api/plan/inbound-report" : null,
    fetchInboundReport,
    { revalidateOnFocus: false, dedupingInterval: 3_000 }
  );
  const [isScanning, setIsScanning] = useState(false);
  const [busyLogId, setBusyLogId] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<"emails" | "backfill" | "runs">("emails");
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>("ALL");

  const loadReport = async () => {
    await mutateReport();
  };

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [isOpen, onClose]);

  const handleRunScanNow = async () => {
    setIsScanning(true);
    setStatusMessage(null);
    try {
      const res = await fetch("/api/plan/inbound-report", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "SCAN_NOW",
          lookbackDays: 14,
          maxAiPerRun: 8,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setStatusMessage(json.error || "Inbound scan failed");
        return;
      }
      const r = json.scanResult;
      setStatusMessage(
        `Scanned ${r.emailsScanned} new email(s) · 0-Token Skip: ${r.skippedZeroToken} · AI Analyzed: ${r.aiAnalyzedCount} (${r.totalTokens} tok) · Leads: +${r.leadsCreated}`
      );
      await loadReport();
      if (r.leadsCreated > 0 && onBoardChanged) {
        await onBoardChanged();
      }
    } finally {
      setIsScanning(false);
    }
  };

  const handleFeedback = async (
    logId: string,
    feedback: "ACCURATE" | "WRONG_CATEGORY"
  ) => {
    setBusyLogId(logId);
    try {
      await fetch("/api/plan/inbound-report", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "FEEDBACK", logId, feedback }),
      });
      await loadReport();
    } finally {
      setBusyLogId(null);
    }
  };

  const handlePromoteLog = async (logId: string) => {
    setBusyLogId(logId);
    try {
      const res = await fetch("/api/plan/inbound-report", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "PROMOTE_TO_LEADS", logId }),
      });
      const json = await res.json();
      if (res.ok) {
        setStatusMessage(`Promoted "${json.companyName}" to Leads column`);
        await loadReport();
        if (onBoardChanged) await onBoardChanged();
      }
    } finally {
      setBusyLogId(null);
    }
  };

  const handleSavePool = async (logId: string) => {
    setBusyLogId(logId);
    try {
      const res = await fetch("/api/plan/inbound-report", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "SAVE_FUTURE_POOL", logId }),
      });
      if (res.ok) {
        setStatusMessage("Saved sender to CRM Future Pool (OFF)");
        await loadReport();
      }
    } finally {
      setBusyLogId(null);
    }
  };

  const filteredLogs = useMemo(() => {
    const logs = data?.logs ?? [];
    if (categoryFilter === "ALL") return logs;
    if (categoryFilter === "UNREVIEWED") {
      return logs.filter(
        (l) => !l.humanFeedback && l.aiCategory !== "SKIPPED_PREFILTER"
      );
    }
    return logs.filter((l) => l.aiCategory === categoryFilter);
  }, [data?.logs, categoryFilter]);

  if (!isOpen || typeof document === "undefined") return null;

  const s = data?.summary;

  return createPortal(
    <>
      <div
        className="fixed inset-0 bg-black/65 backdrop-blur-sm z-[130]"
        onClick={onClose}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Inbound AI Lead Screening Report"
        className="fixed inset-3 md:inset-6 z-[131] rounded-2xl bg-[#1C1C1D] border border-[#3A3B3C] flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-[#3A3B3C] bg-[#252728] flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Activity className="w-4 h-4 text-[#C7F33C] shrink-0" />
              <h2 className="text-sm font-bold text-slate-100 truncate">
                Inbound AI Lead Screening Report
              </h2>
              <span className="hidden sm:inline-flex px-2 py-0.5 rounded-full bg-[#1C1C1D] border border-[#3A3B3C] text-[10px] font-medium text-slate-400">
                Webflow Form &amp; Gmail Watchdog
              </span>
            </div>
            <p className="text-[11px] text-slate-400 mt-0.5 truncate">
              Token efficiency, 0-token pre-filter savings, run telemetry &amp; human accuracy review
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={isScanning}
              onClick={() => void handleRunScanNow()}
              className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-full bg-[#C7F33C] hover:bg-[#b5dc35] text-black text-xs font-bold transition-colors cursor-pointer disabled:opacity-50"
            >
              {isScanning ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )}
              <span>{isScanning ? "Scanning Inbox..." : "Run Inbound Scan"}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-full text-slate-400 hover:text-white hover:bg-[#3A3B3C] cursor-pointer"
              aria-label="Close screening report"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* KPI Strip */}
        <div className="px-5 py-3 border-b border-[#3A3B3C]/80 bg-[#1C1C1D] grid grid-cols-2 lg:grid-cols-4 gap-3 shrink-0 tabular-nums">
          <div className="rounded-xl bg-[#252728] border border-[#3A3B3C] px-3.5 py-2.5">
            <div className="flex items-center justify-between text-[10.5px] text-slate-400">
              <span>0-Token Pre-Filter Saved</span>
              <ShieldCheck className="w-3.5 h-3.5 text-[#C7F33C]" />
            </div>
            <div className="text-lg font-bold text-slate-100 mt-0.5">
              {s ? `${s.preFilterSavePct}%` : "—"}
            </div>
            <div className="text-[10.5px] text-slate-400">
              {s
                ? `${s.totalSkippedZeroToken}/${s.totalEmailsScanned} skipped at 0 tok`
                : "Loading..."}
            </div>
          </div>

          <div className="rounded-xl bg-[#252728] border border-[#3A3B3C] px-3.5 py-2.5">
            <div className="flex items-center justify-between text-[10.5px] text-slate-400">
              <span>AI Token &amp; Cost Usage</span>
              <Cpu className="w-3.5 h-3.5 text-sky-400" />
            </div>
            <div className="text-lg font-bold text-slate-100 mt-0.5">
              {s ? `${s.totalTokens.toLocaleString()} tok` : "—"}
            </div>
            <div className="text-[10.5px] text-slate-400">
              {s
                ? `avg ${s.avgTokensPerAiEmail} tok/mail · $${s.estimatedCostUsd.toFixed(4)}`
                : "Loading..."}
            </div>
          </div>

          <div className="rounded-xl bg-[#252728] border border-[#3A3B3C] px-3.5 py-2.5">
            <div className="flex items-center justify-between text-[10.5px] text-slate-400">
              <span>Human-Verified Accuracy</span>
              <ThumbsUp className="w-3.5 h-3.5 text-emerald-400" />
            </div>
            <div className="text-lg font-bold text-[#C7F33C] mt-0.5">
              {s && s.accuracyPct !== null ? `${s.accuracyPct}%` : "Not rated"}
            </div>
            <div className="text-[10.5px] text-slate-400">
              {s
                ? `${s.accurateCount} accurate / ${s.reviewedCount} reviewed`
                : "Rate rows below"}
            </div>
          </div>

          <div className="rounded-xl bg-[#252728] border border-[#3A3B3C] px-3.5 py-2.5">
            <div className="flex items-center justify-between text-[10.5px] text-slate-400">
              <span>Screened Outcomes ({s?.totalRuns ?? 0} runs)</span>
              <Clock className="w-3.5 h-3.5 text-amber-300" />
            </div>
            <div className="text-lg font-bold text-slate-100 mt-0.5">
              {s ? `${s.leadsCreated} B2B Leads` : "—"}
            </div>
            <div className="text-[10.5px] text-slate-400 truncate">
              {s
                ? `${s.retailFiltered} Retail · ${s.partnersFound} Partner · ${s.spamIgnored} Spam`
                : "Loading..."}
            </div>
          </div>
        </div>

        {/* Status Banner */}
        {statusMessage && (
          <div className="px-5 py-2 bg-[#242D16] border-b border-[#688523] text-xs text-[#C7F33C] flex items-center justify-between gap-2 shrink-0">
            <span className="truncate">{statusMessage}</span>
            <button
              type="button"
              onClick={() => setStatusMessage(null)}
              className="text-slate-400 hover:text-white cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Sub-Toolbar: Tabs + Category Filter */}
        <div className="px-5 py-2.5 border-b border-[#3A3B3C]/80 flex flex-wrap items-center justify-between gap-2 shrink-0 bg-[#1C1C1D]">
          <div className="inline-flex items-center gap-1 bg-[#252728] p-0.5 rounded-lg border border-[#3A3B3C]">
            {(
              [
                { id: "emails", label: `Screened Emails (${data?.logs.length ?? 0})` },
                {
                  id: "backfill",
                  label: `Backfill & Recheck${data?.syncState?.backfillStatus === "RUNNING" ? ` (${data.syncState.progressPct}%)` : ""}`,
                },
                { id: "runs", label: `Scan History (${data?.runs.length ?? 0})` },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id)}
                className={`px-3 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                  activeTab === t.id
                    ? "bg-[#3A3B3C] text-[#C7F33C]"
                    : "text-slate-400 hover:text-slate-100"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {activeTab === "emails" && (
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: "ALL", label: "All" },
                  { id: "B2B_BUYER_LEAD", label: "B2B Leads" },
                  { id: "RETAIL_SMALL_ORDER", label: "Retail / Small" },
                  { id: "PARTNER_SERVICE", label: "Partner" },
                  { id: "OPERATIONAL_EXISTING", label: "Ops" },
                  { id: "SPAM_VENDOR", label: "Spam" },
                  { id: "SKIPPED_PREFILTER", label: "0-Token Skip" },
                  { id: "UNREVIEWED", label: "Needs Review" },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setCategoryFilter(f.id)}
                  className={`px-2.5 py-1 rounded-full text-[11px] font-medium border transition-colors cursor-pointer ${
                    categoryFilter === f.id
                      ? "bg-[#C7F33C] text-black border-[#C7F33C] font-semibold"
                      : "bg-[#252728] text-slate-300 border-[#3A3B3C] hover:border-[#4E4F50]"
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 min-h-0 overflow-y-auto hide-scrollbar px-5 py-3">
          {isLoading && !data ? (
            <div className="py-16 flex items-center justify-center gap-2 text-xs text-slate-400">
              <Loader2 className="w-4 h-4 animate-spin text-[#C7F33C]" />
              <span>Loading screening telemetry...</span>
            </div>
          ) : activeTab === "backfill" ? (
            <InboundBackfillPanel
              syncState={data?.syncState ?? null}
              onStatusMessage={(m) => setStatusMessage(m)}
              onRefreshReport={async () => {
                await loadReport();
                if (onBoardChanged) await onBoardChanged();
              }}
            />
          ) : activeTab === "emails" ? (
            filteredLogs.length === 0 ? (
              <div className="py-14 text-center space-y-2">
                <p className="text-xs text-slate-300 font-medium">
                  No screened emails in this view yet.
                </p>
                <p className="text-[11px] text-slate-500">
                  Click &quot;Run Inbound Scan&quot; above to screen recent Gmail &amp; Webflow Contact Form submissions.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-[#3A3B3C]/60">
                {filteredLogs.map((log) => {
                  const cat =
                    CATEGORY_BADGES[log.aiCategory] ??
                    CATEGORY_BADGES.SKIPPED_PREFILTER;
                  const isBusy = busyLogId === log.id;
                  return (
                    <div
                      key={log.id}
                      className="py-3 flex flex-col lg:flex-row lg:items-center gap-3 text-xs"
                    >
                      {/* Left: Source + Sender + Subject */}
                      <div className="flex-1 min-w-0 space-y-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span
                            className={`px-1.5 py-0.2 rounded border text-[9.5px] font-semibold ${
                              log.sourceType === "WEBFLOW_FORM"
                                ? "bg-sky-500/15 text-sky-300 border-sky-500/30"
                                : "bg-[#252728] text-slate-300 border-[#3A3B3C]"
                            }`}
                          >
                            {log.sourceType === "WEBFLOW_FORM" ? "Form" : "Gmail"}
                          </span>
                          <span
                            className={`px-2 py-0.2 rounded-full border text-[10px] font-semibold ${cat.cls}`}
                          >
                            {cat.label}
                            {log.aiScore > 0 ? ` · ${log.aiScore}` : ""}
                          </span>
                          {log.countryCode && (
                            <span className="text-[10.5px] font-bold text-[#C7F33C]">
                              {log.countryCode}
                            </span>
                          )}
                          {log.replyStatus === "REPLIED_BY_SALES" && (
                            <span className="text-[10px] font-semibold text-emerald-300">
                              Replied ✓
                            </span>
                          )}
                          {log.replyStatus === "UNREPLIED" && (
                            <span className="text-[10px] font-semibold text-amber-300">
                              Unreplied
                            </span>
                          )}
                          <span className="text-[11px] font-semibold text-slate-100 truncate">
                            {log.companyName || log.senderName || log.fromEmail}
                          </span>
                          <span className="text-[10.5px] text-slate-500 truncate">
                            {log.fromEmail}
                          </span>
                          <span className="text-[10px] text-slate-500 ml-auto tabular-nums shrink-0">
                            {formatDateTime(log.emailDate)} ·{" "}
                            {log.tokensUsed > 0 ? `${log.tokensUsed} tok` : "0 tok"}
                          </span>
                        </div>

                        <div className="text-[11.5px] text-slate-300 truncate">
                          <span className="font-medium text-slate-200">
                            {log.subject}
                          </span>
                          {log.topic ? (
                            <span className="text-slate-500"> · {log.topic}</span>
                          ) : null}
                        </div>

                        <p className="text-[11.5px] text-slate-400 leading-snug">
                          {log.aiReasonTh}
                        </p>
                      </div>

                      {/* Right: Accuracy Feedback + Recovery Actions */}
                      <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleFeedback(log.id, "ACCURATE")}
                          title="Mark AI classification accurate"
                          className={`inline-flex items-center gap-1 h-7 px-2 rounded-lg border text-[10.5px] font-semibold transition-colors cursor-pointer ${
                            log.humanFeedback === "ACCURATE"
                              ? "bg-emerald-500/20 border-emerald-500/60 text-emerald-300"
                              : "bg-[#252728] border-[#3A3B3C] text-slate-400 hover:text-emerald-300 hover:border-emerald-500/40"
                          }`}
                        >
                          <ThumbsUp className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() =>
                            void handleFeedback(log.id, "WRONG_CATEGORY")
                          }
                          title="Flag AI classification as wrong"
                          className={`inline-flex items-center gap-1 h-7 px-2 rounded-lg border text-[10.5px] font-semibold transition-colors cursor-pointer ${
                            log.humanFeedback && log.humanFeedback !== "ACCURATE"
                              ? "bg-rose-500/20 border-rose-500/60 text-rose-300"
                              : "bg-[#252728] border-[#3A3B3C] text-slate-400 hover:text-rose-300 hover:border-rose-500/40"
                          }`}
                        >
                          <ThumbsDown className="w-3 h-3" />
                        </button>

                        {log.linkedEntityId ? (
                          <span className="inline-flex items-center gap-1 h-7 px-2 rounded-lg bg-[#242D16] border border-[#688523] text-[10.5px] font-semibold text-[#C7F33C]">
                            <Check className="w-3 h-3" />
                            <span>In Leads</span>
                          </span>
                        ) : (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handlePromoteLog(log.id)}
                            className="inline-flex items-center gap-1 h-7 px-2.5 rounded-lg bg-[#252728] border border-[#3A3B3C] hover:border-[#C7F33C] text-[10.5px] font-semibold text-slate-200 hover:text-[#C7F33C] transition-colors cursor-pointer disabled:opacity-40"
                          >
                            <ArrowRight className="w-3 h-3" />
                            <span>Leads</span>
                          </button>
                        )}

                        {log.crmCompanyId ? (
                          <a
                            href="/contact"
                            className="inline-flex items-center gap-1 h-7 px-2 rounded-lg bg-[#252728] border border-[#4E4F50] text-[10.5px] font-medium text-slate-300 hover:text-[#C7F33C]"
                          >
                            <Archive className="w-3 h-3" />
                            <span>In Pool</span>
                          </a>
                        ) : (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleSavePool(log.id)}
                            className="inline-flex items-center gap-1 h-7 px-2 rounded-lg bg-[#1C1C1D] border border-[#3A3B3C] hover:border-slate-400 text-[10.5px] font-medium text-slate-400 hover:text-slate-100 transition-colors cursor-pointer disabled:opacity-40"
                            title="Save sender into CRM Future Pool (OFF)"
                          >
                            <Archive className="w-3 h-3" />
                            <span>Pool OFF</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )
          ) : (data?.runs.length ?? 0) === 0 ? (
            <div className="py-14 text-center text-xs text-slate-400">
              No screening runs recorded yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs tabular-nums">
                <thead>
                  <tr className="border-b border-[#3A3B3C] text-[10.5px] uppercase tracking-wider text-slate-400">
                    <th className="py-2 pr-3 font-semibold">Run Time</th>
                    <th className="py-2 px-2 font-semibold">Trigger</th>
                    <th className="py-2 px-2 font-semibold text-right">Scanned</th>
                    <th className="py-2 px-2 font-semibold text-right">0-Tok Skip</th>
                    <th className="py-2 px-2 font-semibold text-right">AI Calls</th>
                    <th className="py-2 px-2 font-semibold text-right">Leads</th>
                    <th className="py-2 px-2 font-semibold text-right">Retail</th>
                    <th className="py-2 px-2 font-semibold text-right">Partner</th>
                    <th className="py-2 px-2 font-semibold text-right">Spam</th>
                    <th className="py-2 px-2 font-semibold text-right">Tokens</th>
                    <th className="py-2 px-2 font-semibold text-right">Est. USD</th>
                    <th className="py-2 pl-2 font-semibold text-right">Latency</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#3A3B3C]/50">
                  {(data?.runs ?? []).map((r) => (
                    <tr key={r.id} className="hover:bg-[#252728]/60">
                      <td className="py-2.5 pr-3 text-slate-200 whitespace-nowrap">
                        {formatDateTime(r.createdAt)}
                        {r.notes && (
                          <div className="text-[10px] text-slate-500 max-w-[220px] truncate">
                            {r.notes}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-2">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                            r.trigger === "CRON"
                              ? "bg-sky-500/15 text-sky-300"
                              : "bg-[#242D16] text-[#C7F33C]"
                          }`}
                        >
                          {r.trigger}
                        </span>
                      </td>
                      <td className="py-2.5 px-2 text-right text-slate-200">
                        {r.emailsScanned}
                      </td>
                      <td className="py-2.5 px-2 text-right text-emerald-300 font-medium">
                        {r.skippedZeroToken}
                      </td>
                      <td className="py-2.5 px-2 text-right text-slate-200">
                        {r.aiAnalyzedCount}
                      </td>
                      <td className="py-2.5 px-2 text-right text-[#C7F33C] font-bold">
                        {r.leadsCreated}
                      </td>
                      <td className="py-2.5 px-2 text-right text-amber-300">
                        {r.retailFiltered}
                      </td>
                      <td className="py-2.5 px-2 text-right text-violet-300">
                        {r.partnersFound}
                      </td>
                      <td className="py-2.5 px-2 text-right text-slate-400">
                        {r.spamIgnored}
                      </td>
                      <td className="py-2.5 px-2 text-right text-slate-200">
                        {r.totalTokens.toLocaleString()}
                      </td>
                      <td className="py-2.5 px-2 text-right text-slate-400">
                        ${r.estimatedCostUsd.toFixed(5)}
                      </td>
                      <td className="py-2.5 pl-2 text-right text-slate-400">
                        {(r.latencyMs / 1000).toFixed(1)}s
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </>,
    document.body
  );
}
