"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Activity,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { SlideOverPanel } from "@/components/ui/SlideOverPanel";
import { useDialog } from "@/providers/DialogProvider";
import type {
  ExportMonthlyUsageSummaryDto,
  MaskedExportApiConfig,
} from "@/lib/plan/config";

interface ApiConfigResponse {
  success: boolean;
  config: MaskedExportApiConfig;
  hasHunterKey: boolean;
  hasApolloKey: boolean;
  monthlyUsage: ExportMonthlyUsageSummaryDto;
  error?: string;
}

interface ApiConfigModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialApiStatus?: MaskedExportApiConfig;
  onConfigUpdated?: () => Promise<void> | void;
}

function formatUsd(val: number): string {
  if (!Number.isFinite(val) || val <= 0) return "$0.00";
  if (val < 0.01) return `$${val.toFixed(4)}`;
  return `$${val.toFixed(2)}`;
}

function sourceBadgeLabel(source: "db" | "env" | "none"): { text: string; cls: string } {
  if (source === "db") {
    return {
      text: "Active (Saved)",
      cls: "bg-[#242D16] border-[#688523] text-[#C7F33C]",
    };
  }
  if (source === "env") {
    return {
      text: "Active (.env)",
      cls: "bg-sky-950/60 border-sky-500/40 text-sky-300",
    };
  }
  return {
    text: "Not Set",
    cls: "bg-[#252728] border-[#4E4F50] text-slate-400",
  };
}

export function ApiConfigModal({
  isOpen,
  onClose,
  initialApiStatus,
  onConfigUpdated,
}: ApiConfigModalProps) {
  const { toast } = useDialog();
  const [config, setConfig] = useState<MaskedExportApiConfig | null>(initialApiStatus ?? null);
  const [monthlyUsage, setMonthlyUsage] = useState<ExportMonthlyUsageSummaryDto | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  const [hunterInput, setHunterInput] = useState("");
  const [apolloInput, setApolloInput] = useState("");
  const [showHunter, setShowHunter] = useState(false);
  const [showApollo, setShowApollo] = useState(false);

  const handleClose = useCallback(() => {
    setHunterInput("");
    setApolloInput("");
    setShowHunter(false);
    setShowApollo(false);
    onClose();
  }, [onClose]);

  const loadConfig = useCallback(async () => {
    setIsLoading(true);
    try {
      const res = await fetch("/api/plan/config", { cache: "no-store" });
      const data = (await res.json()) as ApiConfigResponse;
      if (!res.ok) {
        toast({
          title: "Unable to Load API Settings",
          description: data.error || "Failed to load API configuration.",
          type: "error",
        });
        return;
      }
      setConfig(data.config);
      setMonthlyUsage(data.monthlyUsage);
    } catch {
      toast({
        title: "Failed to Load Data",
        description: "An error occurred while connecting to /api/plan/config.",
        type: "error",
      });
    } finally {
      setIsLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    fetch("/api/plan/config", { cache: "no-store" })
      .then(async (res) => {
        const data = (await res.json()) as ApiConfigResponse;
        if (cancelled) return;
        if (!res.ok) {
          toast({
            title: "Unable to Load API Settings",
            description: data.error || "Failed to load API configuration.",
            type: "error",
          });
          return;
        }
        setConfig(data.config);
        setMonthlyUsage(data.monthlyUsage);
      })
      .catch(() => {
        if (!cancelled) {
          toast({
            title: "Failed to Load Data",
            description: "An error occurred while connecting to /api/plan/config.",
            type: "error",
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, toast]);

  const handleSaveKeys = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedHunter = hunterInput.trim();
    const trimmedApollo = apolloInput.trim();
    if (!trimmedHunter && !trimmedApollo) {
      toast({
        title: "API Key Required",
        description: "Enter a Hunter.io or Apollo.io API key before saving.",
        type: "warning",
      });
      return;
    }

    setIsSaving(true);
    try {
      const payload: Record<string, unknown> = {};
      if (trimmedHunter) payload.hunterApiKey = trimmedHunter;
      if (trimmedApollo) payload.apolloApiKey = trimmedApollo;

      const res = await fetch("/api/plan/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as ApiConfigResponse;
      if (!res.ok) {
        toast({
          title: "Failed to Save API Key",
          description: data.error || "Invalid API key.",
          type: "error",
        });
        return;
      }
      setConfig(data.config);
      setMonthlyUsage(data.monthlyUsage);
      setHunterInput("");
      setApolloInput("");
      toast({
        title: "API Key Saved",
        description: "Encrypted and stored securely (raw keys are never exposed in the UI).",
        type: "success",
      });
      await onConfigUpdated?.();
    } finally {
      setIsSaving(false);
    }
  };

  const handleClearKey = async (target: "hunter" | "apollo") => {
    setIsSaving(true);
    try {
      const res = await fetch("/api/plan/config", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          target === "hunter" ? { clearHunterKey: true } : { clearApolloKey: true }
        ),
      });
      const data = (await res.json()) as ApiConfigResponse;
      if (!res.ok) {
        toast({
          title: "Failed to Clear API Key",
          description: data.error || "Unable to remove API key.",
          type: "error",
        });
        return;
      }
      setConfig(data.config);
      setMonthlyUsage(data.monthlyUsage);
      toast({
        title: target === "hunter" ? "Hunter.io Key Cleared" : "Apollo.io Key Cleared",
        description: "If configured in .env, the server will automatically fall back to it.",
        type: "success",
      });
      await onConfigUpdated?.();
    } finally {
      setIsSaving(false);
    }
  };

  const hunterMeta = sourceBadgeLabel(config?.hunter.source ?? "none");
  const apolloMeta = sourceBadgeLabel(config?.apollo.source ?? "none");

  const searchUsed = monthlyUsage?.searchApiUsedCount ?? config?.searchApi.usedThisMonth ?? 0;
  const searchBudget = monthlyUsage?.searchApiMonthlyBudget ?? config?.searchApi.monthlyBudget ?? 1000;
  const searchPct = searchBudget > 0 ? Math.min(100, Math.round((searchUsed / searchBudget) * 100)) : 0;

  const hunterCalls = monthlyUsage?.hunterCallsThisMonth ?? 0;
  const hunterQuota = monthlyUsage?.hunterMonthlyFreeQuota ?? 50;
  const hunterPct = hunterQuota > 0 ? Math.min(100, Math.round((hunterCalls / hunterQuota) * 100)) : 0;

  return (
    <SlideOverPanel
      isOpen={isOpen}
      onClose={handleClose}
      widthClass="w-[620px]"
      title={
        <div className="flex items-center gap-3 px-2">
          <div className="w-9 h-9 rounded-xl bg-[#1C1C1D] border border-[#3A3B3C] flex items-center justify-center shrink-0">
            <KeyRound className="w-4 h-4 text-[#C7F33C]" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-slate-100">Export Plan API &amp; Usage</h3>
            <p className="text-xs text-slate-400 font-normal">
              Manage enrichment keys for finding decision makers and monitor monthly API usage
            </p>
          </div>
        </div>
      }
      headerRight={
        <button
          type="button"
          onClick={() => void loadConfig()}
          disabled={isLoading}
          className="p-1.5 text-slate-400 hover:text-[#C7F33C] hover:bg-[#3A3B3C] rounded-lg transition-colors cursor-pointer disabled:opacity-40"
          title="Refresh live usage"
          aria-label="Refresh live usage"
        >
          <RefreshCw className={`w-4 h-4 ${isLoading ? "animate-spin" : ""}`} />
        </button>
      }
    >
      <div className="space-y-6">
        {/* Section 1: Live Monthly Usage Summary */}
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
              <Activity className="w-3.5 h-3.5 text-[#C7F33C]" />
              <span>
                Live Monthly Usage {monthlyUsage?.yearMonth ? `(${monthlyUsage.yearMonth})` : ""}
              </span>
            </span>
            {isLoading && <Loader2 className="w-3.5 h-3.5 text-[#C7F33C] animate-spin" />}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            {/* Search API Budget */}
            <div className="rounded-xl bg-[#3A3B3C] border border-[#4E4F50] p-3 space-y-2">
              <div className="flex items-center justify-between text-[11px] text-slate-400">
                <span>{config?.searchApi.provider === "searchapi" ? "SearchAPI.io" : "SerpApi"}</span>
                <span className="tabular-nums font-semibold text-slate-200">
                  {searchUsed}/{searchBudget}
                </span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-[#252728] overflow-hidden">
                <div
                  className={`h-full rounded-full ${
                    searchPct >= 90 ? "bg-rose-400" : searchPct >= 70 ? "bg-amber-400" : "bg-[#C7F33C]"
                  }`}
                  style={{ width: `${searchPct}%` }}
                />
              </div>
              <div className="text-[10px] text-slate-400 tabular-nums">{searchPct}% of monthly cap</div>
            </div>

            {/* Hunter Free Tier */}
            <div className="rounded-xl bg-[#3A3B3C] border border-[#4E4F50] p-3 space-y-2">
              <div className="flex items-center justify-between text-[11px] text-slate-400">
                <span>Hunter.io Free</span>
                <span className="tabular-nums font-semibold text-slate-200">
                  {hunterCalls}/{hunterQuota}
                </span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-[#252728] overflow-hidden">
                <div
                  className={`h-full rounded-full ${
                    hunterPct >= 90 ? "bg-rose-400" : "bg-[#C7F33C]"
                  }`}
                  style={{ width: `${hunterPct}%` }}
                />
              </div>
              <div className="text-[10px] text-slate-400 tabular-nums">90d cache protected</div>
            </div>

            {/* Total Ledger Spend */}
            <div className="rounded-xl bg-[#3A3B3C] border border-[#4E4F50] p-3 space-y-1.5">
              <div className="text-[11px] text-slate-400">Ledger Spend (MTD)</div>
              <div className="text-base font-bold text-[#C7F33C] tabular-nums">
                {formatUsd(monthlyUsage?.totalEstimatedCostUsd ?? 0)}
              </div>
              <div className="text-[10px] text-slate-400 tabular-nums">
                {monthlyUsage?.totalCalls ?? 0} calls · Apollo {monthlyUsage?.apolloCreditsThisMonth ?? 0} cr
              </div>
            </div>
          </div>

          {monthlyUsage && monthlyUsage.byProvider.length > 0 && (
            <div className="rounded-xl border border-[#4E4F50] bg-[#252728] overflow-hidden">
              <div className="grid grid-cols-[minmax(0,1fr)_64px_76px_80px] gap-2 px-3 py-2 border-b border-[#3A3B3C] text-[10px] font-bold uppercase tracking-wider text-slate-400">
                <span>Provider</span>
                <span className="text-right">Calls</span>
                <span className="text-right">Credits</span>
                <span className="text-right">Est. USD</span>
              </div>
              <div className="divide-y divide-[#3A3B3C]/60">
                {monthlyUsage.byProvider.map((row) => (
                  <div
                    key={row.provider}
                    className="grid grid-cols-[minmax(0,1fr)_64px_76px_80px] gap-2 px-3 py-1.5 text-xs tabular-nums"
                  >
                    <span className="text-slate-200 font-medium truncate">{row.provider}</span>
                    <span className="text-right text-slate-300">{row.totalCalls}</span>
                    <span className="text-right text-slate-300">
                      {Number.isInteger(row.creditsCharged)
                        ? row.creditsCharged
                        : row.creditsCharged.toFixed(2)}
                    </span>
                    <span className="text-right text-slate-300">{formatUsd(row.estimatedCostUsd)}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Section 2: Optional Contact Enrichment API Keys */}
        <form onSubmit={handleSaveKeys} className="space-y-4 pt-4 border-t border-[#3A3B3C]">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-[#C7F33C]" />
              <span>Contact Enrichment Keys (Encrypted, Optional)</span>
            </span>
          </div>

          {/* Hunter.io API Key */}
          <div className="rounded-xl bg-[#3A3B3C] border border-[#4E4F50] p-4 space-y-2.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div>
                <label
                  htmlFor="plan-hunter-api-key"
                  className="text-xs font-bold text-slate-100 block"
                >
                  Hunter.io API Key (Free 50/mo)
                </label>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Find and verify corporate email addresses with 90-day caching (50 free searches/month)
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                <span
                  className={`px-2 py-0.5 rounded-full border text-[10px] font-semibold ${hunterMeta.cls}`}
                >
                  {hunterMeta.text}
                </span>
                {config?.hunter.hasDbOverride && (
                  <button
                    type="button"
                    disabled={isSaving}
                    onClick={() => void handleClearKey("hunter")}
                    className="p-1 rounded-lg bg-red-900/30 text-red-400 border border-red-900/50 hover:bg-red-900/50 cursor-pointer disabled:opacity-40"
                    title="Remove saved key"
                    aria-label="Clear saved Hunter.io API key"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            {config?.hunter.masked && (
              <div className="text-[11px] text-slate-300 font-mono">
                Current: <span className="text-[#C7F33C]">{config.hunter.masked}</span>
              </div>
            )}

            <div className="relative">
              <input
                id="plan-hunter-api-key"
                name="hunterApiKey"
                type={showHunter ? "text" : "password"}
                value={hunterInput}
                onChange={(e) => setHunterInput(e.target.value)}
                autoComplete="off"
                spellCheck={false}
                placeholder={
                  config?.hasHunterKey
                    ? "Enter new Hunter.io API key to replace..."
                    : "Paste optional Hunter.io API key..."
                }
                className="w-full rounded-xl bg-[#252728] border border-[#4E4F50] pl-3 pr-9 py-2 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-[#C7F33C]"
              />
              <button
                type="button"
                onClick={() => setShowHunter((v) => !v)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200 cursor-pointer"
                aria-label={showHunter ? "Hide Hunter API key" : "Show Hunter API key"}
              >
                {showHunter ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>

          {/* Apollo.io API Key */}
          <div className="rounded-xl bg-[#3A3B3C] border border-[#4E4F50] p-4 space-y-2.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div>
                <label
                  htmlFor="plan-apollo-api-key"
                  className="text-xs font-bold text-slate-100 block"
                >
                  Apollo.io API Key (Optional 1-mo Blitz)
                </label>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Find Import, Purchasing, and Category Managers as well as MD/CEO contacts with 180-day caching
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                <span
                  className={`px-2 py-0.5 rounded-full border text-[10px] font-semibold ${apolloMeta.cls}`}
                >
                  {apolloMeta.text}
                </span>
                {config?.apollo.hasDbOverride && (
                  <button
                    type="button"
                    disabled={isSaving}
                    onClick={() => void handleClearKey("apollo")}
                    className="p-1 rounded-lg bg-red-900/30 text-red-400 border border-red-900/50 hover:bg-red-900/50 cursor-pointer disabled:opacity-40"
                    title="Remove saved key"
                    aria-label="Clear saved Apollo.io API key"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            {config?.apollo.masked && (
              <div className="text-[11px] text-slate-300 font-mono">
                Current: <span className="text-[#C7F33C]">{config.apollo.masked}</span>
              </div>
            )}

            <div className="relative">
              <input
                id="plan-apollo-api-key"
                name="apolloApiKey"
                type={showApollo ? "text" : "password"}
                value={apolloInput}
                onChange={(e) => setApolloInput(e.target.value)}
                autoComplete="off"
                spellCheck={false}
                placeholder={
                  config?.hasApolloKey
                    ? "Enter new Apollo.io API key to replace..."
                    : "Paste optional Apollo.io API key..."
                }
                className="w-full rounded-xl bg-[#252728] border border-[#4E4F50] pl-3 pr-9 py-2 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-[#C7F33C]"
              />
              <button
                type="button"
                onClick={() => setShowApollo((v) => !v)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200 cursor-pointer"
                aria-label={showApollo ? "Hide Apollo API key" : "Show Apollo API key"}
              >
                {showApollo ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={handleClose}
              className="px-4 py-2 rounded-full bg-[#3A3B3C] border border-[#4E4F50] text-xs font-semibold text-slate-300 hover:text-white cursor-pointer"
            >
              Close
            </button>
            <button
              type="submit"
              disabled={isSaving || (!hunterInput.trim() && !apolloInput.trim())}
              className="inline-flex items-center gap-1.5 px-5 py-2 rounded-full bg-[#C7F33C] text-black text-xs font-bold hover:bg-[#b0d635] disabled:opacity-40 cursor-pointer"
            >
              {isSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>Save API Keys</span>
            </button>
          </div>
        </form>

        {/* Section 3: Read-only Server Environment Connectors */}
        {config && (
          <div className="space-y-2.5 pt-4 border-t border-[#3A3B3C]">
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
              Server Environment Connectors (.env)
            </div>
            <div className="grid grid-cols-2 gap-2 text-xs">
              {[
                {
                  label: config.searchApi.provider === "searchapi" ? "SearchAPI.io" : "SerpApi",
                  ok: config.searchApi.configured,
                  masked: config.searchApi.masked,
                },
                {
                  label: "Google Places",
                  ok: config.googlePlaces.configured,
                  masked: config.googlePlaces.masked,
                },
                {
                  label: "B/L Customs API",
                  ok: config.blApi.configured,
                  masked: config.blApi.masked,
                },
                {
                  label: "Apify Registry",
                  ok: config.apify.configured,
                  masked: config.apify.masked,
                },
                {
                  label: "UK Companies House",
                  ok: config.ukCompaniesHouse.configured,
                  masked: config.ukCompaniesHouse.masked,
                },
                {
                  label: "Gemini AI (Built-in)",
                  ok: config.builtInFree.geminiAi,
                  masked: config.builtInFree.geminiAi ? "Active" : null,
                },
              ].map((item) => (
                <div
                  key={item.label}
                  className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[#252728] border border-[#3A3B3C]"
                >
                  <div className="min-w-0">
                    <div className="text-slate-200 font-medium truncate">{item.label}</div>
                    {item.masked && (
                      <div className="text-[10px] font-mono text-slate-500 truncate">
                        {item.masked}
                      </div>
                    )}
                  </div>
                  <CheckCircle2
                    className={`w-4 h-4 shrink-0 ${
                      item.ok ? "text-[#C7F33C]" : "text-slate-600"
                    }`}
                  />
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </SlideOverPanel>
  );
}
