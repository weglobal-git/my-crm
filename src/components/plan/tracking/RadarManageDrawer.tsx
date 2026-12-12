"use client";

import React, { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { createPortal } from "react-dom";
import {
  Activity,
  Check,
  Database,
  Globe,
  KeyRound,
  Loader2,
  RefreshCw,
  SlidersHorizontal,
  Table2,
  Unplug,
  Upload,
  X,
} from "lucide-react";
import { useDialog } from "@/providers/DialogProvider";
import type { ExportPlanSnapshot } from "@/lib/plan/plan-snapshot";
import type { GmailConnectionStatusDto } from "@/lib/plan/core/tracking-types";
import { RadarBlCsvSection } from "./RadarBlCsvSection";

const CountryDataMatrixModal = dynamic(
  () =>
    import("../CountryDataMatrixModal").then((m) => m.CountryDataMatrixModal),
  { ssr: false }
);

const InboundLeadReportModal = dynamic(
  () =>
    import("../InboundLeadReportModal").then((m) => m.InboundLeadReportModal),
  { ssr: false }
);

interface RadarManageDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  isAdmin: boolean;
  gmailStatus: GmailConnectionStatusDto;
  isSyncingGmail: boolean;
  syncFeedback: string | null;
  onSyncGmailReplies: () => Promise<void>;
  onDisconnectGmail: () => Promise<void>;
  selectedCountryCode: string | null;
  selectedHsCode: string;
  countries: ExportPlanSnapshot["countries"];
  period: ExportPlanSnapshot["period"];
  apiStatus: ExportPlanSnapshot["apiStatus"];
  onOpenApiKeys: () => void;
  onDataUpdated: () => Promise<void>;
}

function formatLastSynced(iso: string | null): string {
  if (!iso) return "Not synced yet";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "Synced recently";
  const diffMin = Math.max(0, Math.round((Date.now() - ms) / 60000));
  if (diffMin < 1) return "Synced just now";
  if (diffMin < 60) return `Synced ${diffMin}m ago`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 24) return `Synced ${diffHr}h ago`;
  return new Date(ms).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
  });
}

/**
 * Floating right-side Manage & Settings drawer matching /pipeline's
 * PipelineFiltersDrawer aesthetic (flat dark surface, zero shadows,
 * rounded-2xl inset-4 card). Consolidates one-time / administrative controls:
 * Gmail Sync & OAuth, Customs B/L CSV Import, MOC Sync, and API Keys.
 */
export function RadarManageDrawer({
  isOpen,
  onClose,
  isAdmin,
  gmailStatus,
  isSyncingGmail,
  syncFeedback,
  onSyncGmailReplies,
  onDisconnectGmail,
  selectedCountryCode,
  selectedHsCode,
  countries,
  period,
  apiStatus,
  onOpenApiKeys,
  onDataUpdated,
}: RadarManageDrawerProps) {
  const { toast } = useDialog();
  const [isSyncingMoc, setIsSyncingMoc] = useState(false);
  const [syncingGovTarget, setSyncingGovTarget] = useState<string | null>(null);
  const [showRedirectHint, setShowRedirectHint] = useState(false);
  const [hasOpenedMatrix, setHasOpenedMatrix] = useState(false);
  const [isMatrixOpen, setIsMatrixOpen] = useState(false);
  const [hasOpenedInboundReport, setHasOpenedInboundReport] = useState(false);
  const [isInboundReportOpen, setIsInboundReportOpen] = useState(false);

  const mocFileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !isMatrixOpen && !isInboundReportOpen) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, isMatrixOpen, isInboundReportOpen, onClose]);

  if (!isOpen || typeof document === "undefined") return null;

  const handleSyncTop30Gov = async (
    target:
      | "HK_CR"
      | "TW_MOEA_GCIS"
      | "FR_FINANCES"
      | "JP_GBIZINFO"
      | "KR_MFDS"
      | "UK_CH"
      | "MY_NPRA"
      | "SG_HSA_ACRA"
      | "TOP30_FREE_ALL"
  ) => {
    setSyncingGovTarget(target);
    try {
      const res = await fetch("/api/plan/gov-sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ target }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast({
          title: "Gov Registry Sync Failed",
          description: data.error || "Unable to sync government open data.",
          type: "error",
        });
        return;
      }
      const skipped = (data.results || [])
        .filter((r: { skippedReason?: string }) => Boolean(r.skippedReason))
        .map((r: { source: string; skippedReason?: string }) => `${r.source}: ${r.skippedReason}`);
      toast({
        title: "Top 30 Gov Data Synced",
        description:
          skipped.length > 0 && data.totalImported === 0
            ? skipped[0]
            : `Synced ${data.totalImported ?? 0} companies · ${data.totalFinancials ?? 0} financial profiles updated.`,
        type: data.totalImported > 0 || data.totalFinancials > 0 ? "success" : "info",
      });
      await onDataUpdated();
    } finally {
      setSyncingGovTarget(null);
    }
  };

  const handleSyncMoc = async () => {
    setIsSyncingMoc(true);
    try {
      const res = await fetch("/api/plan/moc/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (!res.ok) {
        toast({
          title: "MOC Sync Failed",
          description: data.error || "Unable to fetch MOC export data",
          type: "error",
        });
        return;
      }
      toast({
        title: "MOC Data Synced",
        description: `Updated ${data.insertedCount ?? data.rowsUpserted ?? 0} trade records.`,
        type: "success",
      });
      await onDataUpdated();
    } finally {
      setIsSyncingMoc(false);
    }
  };

  const handleTradeOrbitCsv = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setIsSyncingMoc(true);
    try {
      const csvText = await file.text();
      const res = await fetch("/api/plan/moc/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "csv", csvText }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast({
          title: "TradeOrbit CSV Failed",
          description: data.error || "Invalid TradeOrbit CSV",
          type: "error",
        });
        return;
      }
      toast({
        title: "TradeOrbit CSV Imported",
        description: `Imported ${data.insertedCount ?? data.rowsUpserted ?? 0} records.`,
        type: "success",
      });
      await onDataUpdated();
    } finally {
      setIsSyncingMoc(false);
    }
  };

  return createPortal(
    <>
      <div
        className="fixed inset-0 bg-black/50 backdrop-blur-[2px] z-[80] transition-opacity"
        onClick={onClose}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Radar Manage and Settings"
        className="fixed inset-y-0 right-0 md:inset-y-4 md:right-4 z-[90] w-full md:w-[450px] bg-[#252728] md:rounded-2xl border border-[#3A3B3C] flex flex-col overflow-hidden"
      >
        {/* Header matching PipelineFiltersDrawer */}
        <div className="px-6 py-4 border-b border-[#3A3B3C] flex items-center justify-between shrink-0 bg-[#1C1C1D]">
          <div className="flex items-center gap-2.5">
            <SlidersHorizontal className="w-4 h-4 text-[#C7F33C]" />
            <h2 className="text-base font-semibold text-white">
              Manage &amp; Integrations
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-white hover:bg-[#3A3B3C] rounded-lg transition-colors cursor-pointer"
            aria-label="Close manage drawer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto hide-scrollbar p-6 space-y-6">
          {/* Section 1: Gmail Integration (Moved from top toolbar) */}
          <div className="space-y-3 pb-5 border-b border-[#3A3B3C]">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                <img
                  src="/gmail-icon.svg"
                  alt=""
                  className="w-4 h-4 object-contain shrink-0"
                />
                <span>Gmail Watchdog &amp; Reply Sync</span>
              </span>
              <span
                className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                  gmailStatus.connected
                    ? "bg-[#242D16] border border-[#688523] text-[#C7F33C]"
                    : "bg-[#1C1C1D] border border-[#3A3B3C] text-slate-400"
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    gmailStatus.connected ? "bg-[#C7F33C]" : "bg-slate-500"
                  }`}
                />
                {gmailStatus.connected ? "Connected" : "Disconnected"}
              </span>
            </div>

            {gmailStatus.connected ? (
              <div className="rounded-xl bg-[#1C1C1D] border border-[#3A3B3C] p-3.5 space-y-3">
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-slate-100 truncate">
                    {gmailStatus.emailAddress || "Connected Gmail Account"}
                  </div>
                  <div className="text-[11px] text-slate-400 mt-0.5">
                    {formatLastSynced(gmailStatus.lastSyncedAt)} · Auto-syncs on
                    visit (5m) &amp; Watchdog cron (15m)
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void onSyncGmailReplies()}
                    disabled={isSyncingGmail}
                    className={`flex-1 inline-flex items-center justify-center gap-1.5 h-8 px-3 rounded-full text-xs font-semibold border transition-colors cursor-pointer disabled:opacity-50 ${
                      syncFeedback
                        ? "bg-[#242D16] border-[#C7F33C] text-[#C7F33C]"
                        : "bg-[#3A3B3C] border-[#4E4F50] text-slate-100 hover:border-[#C7F33C] hover:text-[#C7F33C]"
                    }`}
                  >
                    {isSyncingGmail ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : syncFeedback ? (
                      <Check className="w-3.5 h-3.5" />
                    ) : (
                      <RefreshCw className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {isSyncingGmail
                        ? "Syncing Replies..."
                        : syncFeedback || "Sync Now"}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => void onDisconnectGmail()}
                    className="inline-flex items-center gap-1.5 h-8 px-3 rounded-full bg-[#252728] border border-[#3A3B3C] hover:border-rose-500/60 text-xs font-medium text-slate-400 hover:text-rose-400 transition-colors cursor-pointer"
                  >
                    <Unplug className="w-3.5 h-3.5" />
                    <span>Disconnect</span>
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setHasOpenedInboundReport(true);
                    setIsInboundReportOpen(true);
                  }}
                  className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[#252728] border border-[#3A3B3C] hover:border-[#C7F33C] text-left transition-colors cursor-pointer group"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <Activity className="w-3.5 h-3.5 text-[#C7F33C] shrink-0" />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-100 group-hover:text-[#C7F33C] transition-colors">
                        Inbound AI Lead Screening Report
                      </div>
                      <div className="text-[10px] text-slate-400 truncate">
                        Webflow Form &amp; Gmail token efficiency &amp; accuracy log
                      </div>
                    </div>
                  </div>
                  <span className="px-2 py-0.5 rounded-full bg-[#1C1C1D] border border-[#3A3B3C] text-[10px] font-semibold text-slate-300 group-hover:border-[#C7F33C] group-hover:text-[#C7F33C] shrink-0">
                    Report
                  </span>
                </button>
              </div>
            ) : (
              <div className="rounded-xl bg-[#1C1C1D] border border-[#3A3B3C] p-3.5 space-y-3">
                <p className="text-[11.5px] text-slate-400 leading-relaxed">
                  Connect once to send pitch emails directly from Radar and
                  automatically track replies on your Kanban board.
                </p>
                <div className="flex items-center gap-2">
                  <a
                    href="/api/plan/gmail/auth"
                    className="inline-flex items-center gap-1.5 h-8 px-4 rounded-full bg-[#C7F33C] hover:bg-[#b5dc35] text-black text-xs font-bold transition-colors"
                  >
                    <img
                      src="/gmail-icon.svg"
                      alt=""
                      className="w-3.5 h-3.5 object-contain shrink-0"
                    />
                    <span>Connect Gmail</span>
                  </a>
                  <button
                    type="button"
                    onClick={() => setShowRedirectHint((v) => !v)}
                    className="h-8 px-3 rounded-full bg-[#252728] border border-[#3A3B3C] text-[11px] font-medium text-slate-400 hover:text-slate-100 cursor-pointer"
                  >
                    {showRedirectHint ? "Hide URI" : "Redirect URI"}
                  </button>
                </div>
                {showRedirectHint && (
                  <div className="pt-2 border-t border-[#3A3B3C] space-y-1">
                    <code className="block break-all rounded bg-[#252728] px-2 py-1 text-[10px] text-[#C7F33C] select-all">
                      {gmailStatus.redirectUriHint}
                    </code>
                    <p className="text-[10px] text-slate-500">
                      Add this callback URI in Google Cloud Console with Gmail
                      API enabled.
                    </p>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Section 2: Customs B/L CSV Bulk Import */}
          <RadarBlCsvSection
            selectedCountryCode={selectedCountryCode}
            selectedHsCode={selectedHsCode}
            countries={countries}
            onDataUpdated={onDataUpdated}
          />

          {/* Section 3: Top 30 Free Government Open Data Sync */}
          <div className="space-y-3 pb-5 border-b border-[#3A3B3C]">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                <Globe className="w-3.5 h-3.5 text-[#C7F33C]" />
                <span>Top 30 Free Gov Registries ($0)</span>
              </span>
              {syncingGovTarget && (
                <Loader2 className="w-3.5 h-3.5 text-[#C7F33C] animate-spin" />
              )}
            </div>
            <button
              type="button"
              onClick={() => {
                setHasOpenedMatrix(true);
                setIsMatrixOpen(true);
              }}
              className="w-full flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-[#1C1C1D] border border-[#3A3B3C] hover:border-[#C7F33C] text-left transition-colors cursor-pointer group"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <Table2 className="w-4 h-4 text-[#C7F33C] shrink-0" />
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-slate-100 group-hover:text-[#C7F33C] transition-colors">
                    Country Data Master Matrix
                  </div>
                  <div className="text-[10.5px] text-slate-400 truncate">
                    Importer &amp; Financial sources across Top 30 &amp; All markets
                  </div>
                </div>
              </div>
              <span className="px-2 py-0.5 rounded-full bg-[#252728] border border-[#3A3B3C] text-[10px] font-semibold text-slate-300 group-hover:border-[#C7F33C] group-hover:text-[#C7F33C] shrink-0 transition-colors">
                View
              </span>
            </button>
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: "HK_CR", label: "Hong Kong CR" },
                  { id: "TW_MOEA_GCIS", label: "Taiwan GCIS (Cap)" },
                  { id: "FR_FINANCES", label: "France INPI (Rev)" },
                  { id: "JP_GBIZINFO", label: "Japan gBizINFO" },
                  { id: "KR_MFDS", label: "Korea MFDS" },
                  { id: "UK_CH", label: "UK Comp. House" },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  disabled={Boolean(syncingGovTarget)}
                  onClick={() => void handleSyncTop30Gov(item.id)}
                  className="inline-flex items-center gap-1 h-7 px-2.5 rounded-full bg-[#1C1C1D] border border-[#3A3B3C] hover:border-[#C7F33C] text-[11px] font-medium text-slate-200 hover:text-[#C7F33C] disabled:opacity-40 cursor-pointer transition-colors"
                >
                  {syncingGovTarget === item.id && (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  )}
                  <span>{item.label}</span>
                </button>
              ))}
              <button
                type="button"
                disabled={Boolean(syncingGovTarget)}
                onClick={() => void handleSyncTop30Gov("TOP30_FREE_ALL")}
                className="inline-flex items-center gap-1 h-7 px-3 rounded-full bg-[#3A3B3C] hover:bg-[#C7F33C] text-[11px] font-semibold text-slate-100 hover:text-black disabled:opacity-40 cursor-pointer transition-colors"
              >
                <RefreshCw
                  className={`w-3 h-3 ${
                    syncingGovTarget === "TOP30_FREE_ALL" ? "animate-spin" : ""
                  }`}
                />
                <span>Sync All Free</span>
              </button>
            </div>
          </div>

          {/* Section 4: MOC Trade Data */}
          <div className="space-y-3 pb-5 border-b border-[#3A3B3C]">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
              <Database className="w-3.5 h-3.5 text-[#C7F33C]" />
              <span>Thailand MOC Export Data</span>
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={isSyncingMoc}
                onClick={() => void handleSyncMoc()}
                className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-full bg-[#1C1C1D] border border-[#3A3B3C] hover:border-[#C7F33C] text-xs font-semibold text-slate-200 hover:text-[#C7F33C] disabled:opacity-40 cursor-pointer transition-colors"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${isSyncingMoc ? "animate-spin" : ""}`}
                />
                <span>{isSyncingMoc ? "Syncing..." : "Sync MOC Stats"}</span>
              </button>

              <input
                ref={mocFileRef}
                type="file"
                accept=".csv"
                className="hidden"
                onChange={handleTradeOrbitCsv}
              />
              <button
                type="button"
                disabled={isSyncingMoc}
                onClick={() => mocFileRef.current?.click()}
                className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-full bg-[#1C1C1D] border border-[#3A3B3C] hover:border-[#4E4F50] text-xs font-medium text-slate-300 hover:text-white disabled:opacity-40 cursor-pointer transition-colors"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>TradeOrbit CSV</span>
              </button>
            </div>
          </div>

          {/* Section 4: API Keys & Usage (Admin Only) */}
          {isAdmin && (
            <div className="space-y-3">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                <KeyRound className="w-3.5 h-3.5 text-[#C7F33C]" />
                <span>API Keys &amp; Usage</span>
              </span>

              <div className="rounded-xl bg-[#1C1C1D] border border-[#3A3B3C] p-3.5 space-y-3">
                <div className="flex flex-wrap gap-1.5 text-[10.5px]">
                  <span
                    className={`px-2 py-0.5 rounded-full border ${
                      apiStatus.searchApi.configured
                        ? "bg-[#242D16] border-[#688523] text-[#C7F33C]"
                        : "bg-[#252728] border-[#3A3B3C] text-slate-500"
                    }`}
                  >
                    {apiStatus.searchApi.provider === "searchapi"
                      ? "SearchAPI"
                      : "SerpApi"}{" "}
                    {apiStatus.searchApi.configured ? "Active" : "Off"}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-full border ${
                      apiStatus.hasHunterKey
                        ? "bg-[#242D16] border-[#688523] text-[#C7F33C]"
                        : "bg-[#252728] border-[#3A3B3C] text-slate-500"
                    }`}
                  >
                    Hunter.io {apiStatus.hasHunterKey ? "Active" : "Off"}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-full border ${
                      apiStatus.hasApolloKey
                        ? "bg-[#242D16] border-[#688523] text-[#C7F33C]"
                        : "bg-[#252728] border-[#3A3B3C] text-slate-500"
                    }`}
                  >
                    Apollo.io {apiStatus.hasApolloKey ? "Active" : "Off"}
                  </span>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenApiKeys();
                  }}
                  className="w-full inline-flex items-center justify-center gap-1.5 h-8 px-4 rounded-full bg-[#3A3B3C] hover:bg-[#4E4F50] text-xs font-semibold text-slate-100 hover:text-[#C7F33C] transition-colors cursor-pointer"
                >
                  <KeyRound className="w-3.5 h-3.5 text-[#C7F33C]" />
                  <span>Configure API Keys &amp; Monthly Quota</span>
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Footer matching PipelineFiltersDrawer */}
        <div className="px-6 py-3.5 border-t border-[#3A3B3C] bg-[#1C1C1D] flex items-center justify-end shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="h-8 px-5 rounded-full bg-[#C7F33C] hover:bg-[#b5dc35] text-black text-xs font-bold transition-colors cursor-pointer"
          >
            Done
          </button>
        </div>
      </div>
      {hasOpenedMatrix && (
        <CountryDataMatrixModal
          isOpen={isMatrixOpen}
          onClose={() => setIsMatrixOpen(false)}
          countries={countries}
          period={period}
          syncingGovTarget={syncingGovTarget}
          onSyncGovTarget={handleSyncTop30Gov}
        />
      )}
      {hasOpenedInboundReport && (
        <InboundLeadReportModal
          isOpen={isInboundReportOpen}
          onClose={() => setIsInboundReportOpen(false)}
          onBoardChanged={onDataUpdated}
        />
      )}
    </>,
    document.body
  );
}
