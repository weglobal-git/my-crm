"use client";

import { useState } from "react";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  MinusCircle,
  Terminal,
  X,
  XCircle,
} from "lucide-react";
import type {
  CountryPipelineReport,
  CountryStepStatus,
} from "@/lib/plan/core/country-report-types";

interface CountryExecutionReportCardProps {
  report: CountryPipelineReport;
  onDismiss: () => void;
  onPromptCopied?: (label: string, etaLabel: string) => void;
}

function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function StepStatusIcon({ status }: { status: CountryStepStatus }) {
  if (status === "OK") {
    return <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />;
  }
  if (status === "WARN") {
    return <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />;
  }
  if (status === "ERROR") {
    return <XCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />;
  }
  return <MinusCircle className="w-3.5 h-3.5 text-slate-500 shrink-0" />;
}

export function CountryExecutionReportCard({
  report,
  onDismiss,
  onPromptCopied,
}: CountryExecutionReportCardProps) {
  const [expandedStepIds, setExpandedStepIds] = useState<Record<string, boolean>>({});
  const [copiedJson, setCopiedJson] = useState(false);
  const [copiedPrompt, setCopiedPrompt] = useState(false);

  const toggleStep = (stepId: string) => {
    setExpandedStepIds((prev) => ({ ...prev, [stepId]: !prev[stepId] }));
  };

  const handleCopyJson = async () => {
    await navigator.clipboard.writeText(JSON.stringify(report, null, 2));
    setCopiedJson(true);
    setTimeout(() => setCopiedJson(false), 1800);
  };

  const handleCopyPrompt = async () => {
    await navigator.clipboard.writeText(report.localCronCommand);
    setCopiedPrompt(true);
    onPromptCopied?.(`${report.countryName} (${report.countryCode})`, "~3–5 min");
    setTimeout(() => setCopiedPrompt(false), 1800);
  };

  const statusBadgeCls =
    report.overallStatus === "OK"
      ? "bg-emerald-950/70 text-emerald-300 border-emerald-500/40"
      : report.overallStatus === "PARTIAL"
        ? "bg-amber-950/70 text-amber-300 border-amber-500/40"
        : "bg-rose-950/70 text-rose-300 border-rose-500/40";

  return (
    <div className="rounded-2xl bg-[#252728] border border-[#4E4F50] p-4 space-y-3">
      {/* Header */}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 space-y-1">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-xs font-bold text-slate-100 uppercase tracking-wider">
              Execution Report
            </span>
            <span
              className={`px-2 py-0.5 rounded-full border text-[10px] font-bold ${statusBadgeCls}`}
            >
              {report.overallStatus}
            </span>
            <span className="px-2 py-0.5 rounded bg-[#3A3B3C] border border-[#4E4F50] text-[10px] font-mono text-slate-300">
              {report.mode}
            </span>
          </div>
          <p className="text-[11px] text-slate-400 tabular-nums">
            {report.countryName} ({report.countryCode}) · Importers{" "}
            <span className="text-slate-200 font-semibold">
              {report.beforeImportersCount} → {report.afterImportersCount}
            </span>
            {report.netNewImporters > 0 && (
              <span className="text-[#C7F33C] font-semibold">
                {" "}
                (+{report.netNewImporters} new)
              </span>
            )}
            {" · "}
            {formatDuration(report.totalDurationMs)}
          </p>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => void handleCopyJson()}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[#3A3B3C] border border-[#4E4F50] text-[10px] font-semibold text-slate-200 hover:text-white cursor-pointer transition-colors"
            title="Copy full traceable JSON report for debugging"
          >
            {copiedJson ? (
              <Check className="w-3 h-3 text-[#C7F33C]" />
            ) : (
              <Copy className="w-3 h-3" />
            )}
            <span>{copiedJson ? "Copied JSON" : "Copy JSON"}</span>
          </button>
          <button
            type="button"
            onClick={onDismiss}
            className="p-1 rounded-lg bg-[#3A3B3C] border border-[#4E4F50] text-slate-400 hover:text-white cursor-pointer transition-colors"
            aria-label="Dismiss execution report"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Step-by-Step Trace */}
      <div className="space-y-2">
        {report.steps.map((step, idx) => {
          const metricEntries = Object.entries(step.metrics).filter(
            ([, v]) => v !== null && v !== undefined
          );
          const hasDetails = Boolean(step.details && step.details.length > 0);
          const isExpanded =
            expandedStepIds[step.stepId] ?? (step.status === "ERROR" || step.status === "WARN");

          return (
            <div
              key={`${step.stepId}-${idx}`}
              className="rounded-xl bg-[#3A3B3C]/60 border border-[#4E4F50]/80 p-3 space-y-2"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-start gap-2 min-w-0">
                  <div className="mt-0.5">
                    <StepStatusIcon status={step.status} />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-100">
                      {idx + 1}. {step.label}
                    </div>
                    <p className="text-[11px] text-slate-300 leading-relaxed mt-0.5">
                      {step.summary}
                    </p>
                  </div>
                </div>
                <span className="text-[10px] font-mono text-slate-400 tabular-nums shrink-0">
                  {formatDuration(step.durationMs)}
                </span>
              </div>

              {metricEntries.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pl-5">
                  {metricEntries.map(([k, v]) => (
                    <span
                      key={k}
                      className="px-2 py-0.5 rounded bg-[#252728] border border-[#4E4F50]/80 text-[10px] font-mono text-slate-300 tabular-nums"
                    >
                      {k}: <span className="text-slate-100 font-semibold">{String(v)}</span>
                    </span>
                  ))}
                </div>
              )}

              {(step.errorCode || step.errorMessage || step.remediation) && (
                <div className="ml-5 rounded-lg bg-rose-950/40 border border-rose-500/35 px-2.5 py-2 space-y-1 text-[11px]">
                  {(step.errorCode || step.errorMessage) && (
                    <div className="text-rose-200 font-mono break-words">
                      <span className="font-bold text-rose-300">
                        {step.errorCode || "ERROR"}:
                      </span>{" "}
                      {step.errorMessage}
                    </div>
                  )}
                  {step.remediation && (
                    <div className="text-amber-200">
                      <span className="font-semibold">Fix:</span> {step.remediation}
                    </div>
                  )}
                </div>
              )}

              {hasDetails && (
                <div className="pl-5">
                  <button
                    type="button"
                    onClick={() => toggleStep(step.stepId)}
                    className="inline-flex items-center gap-1 text-[10px] font-semibold text-slate-400 hover:text-[#C7F33C] cursor-pointer transition-colors"
                  >
                    {isExpanded ? (
                      <ChevronUp className="w-3 h-3" />
                    ) : (
                      <ChevronDown className="w-3 h-3" />
                    )}
                    <span>
                      {isExpanded ? "Hide" : "Show"} step trace ({step.details!.length})
                    </span>
                  </button>
                  {isExpanded && (
                    <div className="mt-1.5 rounded-lg bg-[#252728] border border-[#4E4F50]/70 p-2 space-y-1">
                      {step.details!.map((line, i) => (
                        <div
                          key={i}
                          className="text-[11px] font-mono text-slate-300 leading-snug break-words"
                        >
                          {line}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Manual Single-Country $0 Antigravity AI Discovery Trigger */}
      <div className="rounded-xl bg-[#1E1F21] border border-[#4E4F50]/80 px-3 py-2.5 flex items-center justify-between gap-2.5">
        <div className="flex items-center gap-2 min-w-0">
          <Terminal className="w-3.5 h-3.5 text-[#C7F33C] shrink-0" />
          <div className="min-w-0">
            <div className="text-[11px] font-semibold text-slate-200 truncate">
              Manual $0 Local AI Discovery ({report.countryCode}) · Est. ~3–5 min
            </div>
            <div className="text-[10px] text-slate-400 truncate">
              Paste into Antigravity Chat to run Brand → Importer + Audit + Buyer Hunter (keep laptop open while running)
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void handleCopyPrompt()}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#C7F33C] text-black hover:bg-[#b5dc35] text-[11px] font-bold shrink-0 cursor-pointer transition-colors"
        >
          {copiedPrompt ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
          <span>{copiedPrompt ? "Copied" : "Copy AI Prompt"}</span>
        </button>
      </div>
    </div>
  );
}
