"use client";

import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Check,
  Database,
  KeyRound,
  Loader2,
  Mail,
  RefreshCw,
  Ship,
  SlidersHorizontal,
  Unplug,
  Upload,
  X,
} from "lucide-react";
import { useDialog } from "@/providers/DialogProvider";
import type { ExportPlanSnapshot } from "@/lib/plan/plan-snapshot";
import type { GmailConnectionStatusDto } from "@/lib/plan/core/tracking-types";
import {
  BL_CSV_PROVIDER_OPTIONS,
  type BlCsvImportStatsDto,
  type BlCsvProviderId,
} from "../PlanFiltersDrawer";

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
  apiStatus,
  onOpenApiKeys,
  onDataUpdated,
}: RadarManageDrawerProps) {
  const { toast } = useDialog();
  const [blProvider, setBlProvider] = useState<BlCsvProviderId>("SEAIR_CSV");
  const [blCountryOverride, setBlCountryOverride] = useState<string>(
    selectedCountryCode || "AUTO"
  );
  const [isUploadingBl, setIsUploadingBl] = useState(false);
  const [blFilename, setBlFilename] = useState<string | null>(null);
  const [lastBlStats, setLastBlStats] = useState<BlCsvImportStatsDto | null>(
    null
  );
  const [isSyncingMoc, setIsSyncingMoc] = useState(false);
  const [showRedirectHint, setShowRedirectHint] = useState(false);

  const blFileRef = useRef<HTMLInputElement>(null);
  const mocFileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen || typeof document === "undefined") return null;

  const handleBlFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setBlFilename(file.name);
    setIsUploadingBl(true);
    try {
      const csvText = await file.text();
      const resolvedCountry =
        blCountryOverride === "AUTO"
          ? "AUTO"
          : blCountryOverride || selectedCountryCode || undefined;
      const res = await fetch("/api/plan/importers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "BL_CSV",
          provider: blProvider,
          countryCode: resolvedCountry,
          hsCode: selectedHsCode === "ALL" ? undefined : selectedHsCode,
          csvText,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast({
          title: "CSV Import Failed",
          description: data.error || "Invalid B/L CSV file",
          type: "error",
        });
        return;
      }
      const stats: BlCsvImportStatsDto = {
        importBatchId: String(data.importBatchId || ""),
        provider: String(data.provider || blProvider),
        totalRows: Number(data.totalRows ?? data.rawRows ?? 0),
        parsedRows: Number(data.parsedRows ?? 0),
        insertedShipments: Number(data.insertedShipments ?? 0),
        skippedWithinProviderDuplicates: Number(
          data.skippedWithinProviderDuplicates ?? 0
        ),
        crossProviderReconciled: Number(data.crossProviderReconciled ?? 0),
        skippedInvalidDate: Number(data.skippedInvalidDate ?? 0),
        skippedMissingCountry: Number(data.skippedMissingCountry ?? 0),
        promotedNotifyParties: Number(data.promotedNotifyParties ?? 0),
        skippedForwardersOrBanks: Number(data.skippedForwardersOrBanks ?? 0),
        skippedMaskedConsignees: Number(data.skippedMaskedConsignees ?? 0),
        skippedMncOrNoise: Number(data.skippedMncOrNoise ?? 0),
        resolvedEntitiesCount: Number(
          data.resolvedEntitiesCount ?? data.imported ?? 0
        ),
        newEntitiesCount: Number(data.newEntitiesCount ?? 0),
        updatedEntitiesCount: Number(data.updatedEntitiesCount ?? 0),
        brandLinksUpserted: Number(data.brandLinksUpserted ?? 0),
        supersededAiArtifacts: Number(data.supersededAiArtifacts ?? 0),
        recomputedEntitiesCount: Number(data.recomputedEntitiesCount ?? 0),
      };
      setLastBlStats(stats);
      toast({
        title: `B/L CSV Imported (${stats.provider})`,
        description: `+${stats.insertedShipments} shipments · ${stats.resolvedEntitiesCount} importers resolved`,
        type: "success",
      });
      await onDataUpdated();
    } finally {
      setIsUploadingBl(false);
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

  const providerLabel =
    BL_CSV_PROVIDER_OPTIONS.find((p) => p.id === blProvider)?.label ?? "B/L";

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
                <Mail className="w-3.5 h-3.5 text-[#C7F33C]" />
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
                    visit (5m) &amp; Watchdog cron (30m)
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
                    <Mail className="w-3.5 h-3.5" />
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
          <div className="space-y-3 pb-5 border-b border-[#3A3B3C]">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                <Ship className="w-3.5 h-3.5 text-[#C7F33C]" />
                <span>Customs B/L CSV Import</span>
              </span>
              {isUploadingBl && (
                <Loader2 className="w-3.5 h-3.5 text-[#C7F33C] animate-spin" />
              )}
            </div>

            <div className="flex flex-wrap gap-1.5">
              {BL_CSV_PROVIDER_OPTIONS.map((opt) => {
                const active = blProvider === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    disabled={isUploadingBl}
                    onClick={() => setBlProvider(opt.id)}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border cursor-pointer transition-colors disabled:opacity-40 ${
                      active
                        ? "bg-[#C7F33C] text-black border-[#C7F33C]"
                        : "bg-[#1C1C1D] text-slate-300 border-[#3A3B3C] hover:border-[#4E4F50] hover:text-white"
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>

            <div className="flex flex-col gap-2">
              <select
                value={blCountryOverride}
                onChange={(e) => setBlCountryOverride(e.target.value)}
                disabled={isUploadingBl}
                aria-label="Fallback destination country for B/L CSV"
                className="w-full rounded-xl bg-[#1C1C1D] border border-[#3A3B3C] px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-[#C7F33C] cursor-pointer"
              >
                <option value="AUTO">Destination Country: Auto from CSV</option>
                {countries.slice(0, 40).map((c) => (
                  <option key={c.countryCode} value={c.countryCode}>
                    Fallback: {c.countryCode} — {c.countryName}
                  </option>
                ))}
              </select>

              <input
                ref={blFileRef}
                type="file"
                accept=".csv"
                className="hidden"
                onChange={handleBlFileChange}
              />
              <button
                type="button"
                disabled={isUploadingBl}
                onClick={() => blFileRef.current?.click()}
                className="inline-flex items-center justify-center gap-1.5 h-9 px-4 rounded-full bg-[#3A3B3C] hover:bg-[#C7F33C] text-slate-100 hover:text-black text-xs font-bold transition-colors disabled:opacity-40 cursor-pointer"
              >
                {isUploadingBl ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Upload className="w-3.5 h-3.5" />
                )}
                <span>
                  {isUploadingBl
                    ? "Importing B/L CSV..."
                    : `Upload ${providerLabel} CSV`}
                </span>
              </button>

              {blFilename && (
                <div className="text-[11px] text-slate-500 truncate">
                  Last file: {blFilename}
                </div>
              )}
            </div>

            {lastBlStats && (
              <div className="rounded-xl bg-[#1C1C1D] border border-[#3A3B3C] p-3 text-[11px] space-y-1.5 tabular-nums">
                <div className="flex items-center justify-between font-semibold text-slate-200">
                  <span>Import Summary ({lastBlStats.provider})</span>
                  <span className="text-slate-400">
                    {lastBlStats.parsedRows}/{lastBlStats.totalRows} rows
                  </span>
                </div>
                <div className="flex flex-wrap gap-x-3 gap-y-1 text-slate-400">
                  <span className="text-[#C7F33C] font-semibold">
                    +{lastBlStats.insertedShipments} shipments
                  </span>
                  <span>{lastBlStats.resolvedEntitiesCount} importers</span>
                  <span>
                    {lastBlStats.skippedForwardersOrBanks} forwarders skipped
                  </span>
                  {lastBlStats.crossProviderReconciled > 0 && (
                    <span>
                      {lastBlStats.crossProviderReconciled} reconciled
                    </span>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Section 3: MOC Trade Data */}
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
    </>,
    document.body
  );
}
