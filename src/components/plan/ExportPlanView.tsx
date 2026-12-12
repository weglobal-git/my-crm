"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { KeyRound, Plus, Ship } from "lucide-react";
import { WorkspaceLayout } from "@/components/layout/WorkspaceLayout";
import { useDialog } from "@/providers/DialogProvider";
import { usePermissions } from "@/providers/PermissionProvider";
import { getCountryConfig, type MarketPlatform } from "@/lib/plan/constants";
import {
  buildMultiCountryAntigravityPrompt,
  buildSingleCountryAntigravityPrompt,
  estimateManualAiMinutes,
  type CountryPipelineReport,
} from "@/lib/plan/core/country-report-types";
import type { ExportPlanSnapshot } from "@/lib/plan/plan-snapshot";
import type { BlCsvImportStatsDto, BlCsvProviderId } from "./PlanFiltersDrawer";
import {
  AiManualProgressBar,
  type ArmedPromptNotice,
  type LocalEnrichProgressState,
} from "./AiManualProgressBar";
import { PlanFilterSidebar } from "./PlanFilterSidebar";
import { PlanTableList } from "./PlanTableList";
import { MarketIntelligenceBottom } from "./MarketIntelligenceBottom";

const PlanFiltersDrawer = dynamic(() => import("./PlanFiltersDrawer").then((m) => m.PlanFiltersDrawer), { ssr: false });
const CountryDetailDrawer = dynamic(() => import("./CountryDetailDrawer").then((m) => m.CountryDetailDrawer), { ssr: false });
const ImporterDetailDrawer = dynamic(() => import("./ImporterDetailDrawer").then((m) => m.ImporterDetailDrawer), { ssr: false });
const ExecutiveBriefModal = dynamic(() => import("./ExecutiveBriefModal").then((m) => m.ExecutiveBriefModal), { ssr: false });
const ApiConfigModal = dynamic(() => import("./ApiConfigModal").then((m) => m.ApiConfigModal), { ssr: false });
const AddImporterModal = dynamic(() => import("./AddImporterModal").then((m) => m.AddImporterModal), { ssr: false });

interface ExportPlanViewProps {
  initialSnapshot: ExportPlanSnapshot;
  embedded?: boolean;
  externalHsCode?: string;
  externalCountryCode?: string | null;
  externalHoveredImporterId?: string | null;
  externalSelectedImporterId?: string | null;
  onExternalHoverImporter?: (id: string | null) => void;
  onExternalSelectImporter?: (id: string | null) => void;
  externalCountryInsightsRequest?: { code: string; seq: number } | null;
  onSnapshotChanged?: (next: ExportPlanSnapshot) => void;
  initialCountryDrawerCode?: string | null;
  initialImporterId?: string | null;
  trackedEntityIds?: ReadonlySet<string>;
  onTrackEntity?: (entityId: string) => Promise<void>;
}

interface FilterState {
  year: number;
  month: number;
  hsCodes: string[];
  countries: string[];
  platform: MarketPlatform;
}

function serializeMultiParam(codes: string[]): string | null {
  if (codes.length === 0) return null;
  if (codes.length === 1 && codes[0] === "__NONE__") return "__NONE__";
  const clean = codes.filter((c) => c !== "__NONE__");
  return clean.length > 0 ? clean.join(",") : null;
}

function parseUrlMultiParam(raw: string | null): string[] {
  if (!raw) return [];
  const t = raw.trim().toUpperCase();
  if (!t || t === "ALL") return [];
  if (t === "__NONE__" || t === "NONE") return ["__NONE__"];
  return t.split(",").map((s) => s.trim()).filter(Boolean);
}

export function ExportPlanView({
  initialSnapshot,
  embedded = false,
  externalHsCode,
  externalCountryCode,
  externalHoveredImporterId = null,
  externalSelectedImporterId = null,
  onExternalHoverImporter,
  onExternalSelectImporter,
  externalCountryInsightsRequest = null,
  onSnapshotChanged,
  initialCountryDrawerCode = null,
  initialImporterId = null,
  trackedEntityIds,
  onTrackEntity,
}: ExportPlanViewProps) {
  const { toast, confirm } = useDialog();
  const { isAdmin } = usePermissions();
  const [snapshot, setSnapshot] = useState<ExportPlanSnapshot>(initialSnapshot);
  const [filters, setFilters] = useState<FilterState>({
    year: initialSnapshot.period.year,
    month: initialSnapshot.period.month,
    hsCodes: initialSnapshot.filters.hsCodes || [],
    countries: initialSnapshot.filters.countries || [],
    platform: initialSnapshot.filters.platform,
  });

  const [isLoading, setIsLoading] = useState(false);
  const [isSyncingMoc, setIsSyncingMoc] = useState(false);
  const [isScanning, setIsScanning] = useState(false);
  const [isFetchingImporters, setIsFetchingImporters] = useState(false);

  const [isFilterDrawerOpen, setIsFilterDrawerOpen] = useState(false);
  const [hasOpenedFilterDrawer, setHasOpenedFilterDrawer] = useState(false);
  const [filterDrawerSession, setFilterDrawerSession] = useState(0);
  const [isBriefOpen, setIsBriefOpen] = useState(false);
  const [hasOpenedBrief, setHasOpenedBrief] = useState(false);
  const [copiedFindPrompt, setCopiedFindPrompt] = useState(false);
  const [isApiConfigOpen, setIsApiConfigOpen] = useState(false);
  const [hasOpenedApiConfig, setHasOpenedApiConfig] = useState(false);
  const [isAddImporterOpen, setIsAddImporterOpen] = useState(false);
  const [hasOpenedAddImporter, setHasOpenedAddImporter] = useState(false);
  const [addImporterCountryCode, setAddImporterCountryCode] = useState<string | null>(null);
  const [pendingAiTargetCodes, setPendingAiTargetCodes] = useState<Record<string, boolean>>({});
  const [localEnrichJob, setLocalEnrichJob] = useState<LocalEnrichProgressState | null>(null);
  const [armedPrompt, setArmedPrompt] = useState<ArmedPromptNotice | null>(null);

  const armManualPromptProgress = useCallback((label: string, etaLabel: string) => {
    setArmedPrompt({
      id: Date.now(),
      label,
      etaLabel,
      armedAtMs: Date.now(),
    });
  }, []);
  const [lastBlImportStats, setLastBlImportStats] = useState<BlCsvImportStatsDto | null>(null);
  const [briefCountryOverride, setBriefCountryOverride] = useState<string | null>(null);
  const [selectedCountryDrawerCode, setSelectedCountryDrawerCode] = useState<string | null>(initialCountryDrawerCode);
  const [selectedImporterId, setSelectedImporterId] = useState<string | null>(initialImporterId);
  const [hasOpenedImporter, setHasOpenedImporter] = useState(Boolean(initialImporterId));
  const [queuedPromptsByImporterId, setQueuedPromptsByImporterId] = useState<
    Record<string, string>
  >({});
  const [countryRunReports, setCountryRunReports] = useState<
    Record<string, CountryPipelineReport>
  >({});

  // Category counts computed across all SB Interlab catalog products (grouped by primaryMarketHs6)
  const categorySkuCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const p of snapshot.allProducts) {
      const code = p.primaryMarketHs6;
      if (code) counts[code] = (counts[code] || 0) + 1;
    }
    return counts;
  }, [snapshot.allProducts]);

  // Representative category SKU used internally for Reverse Ex-Work math
  const referenceProduct = snapshot.catalogProducts[0] || snapshot.allProducts[0] || null;

  const primaryCountry =
    filters.countries.find((c) => c !== "__NONE__") || null;
  const primaryHsCode =
    filters.hsCodes.find((h) => h !== "__NONE__") || "ALL";

  const activeFilterCount =
    (filters.hsCodes.length > 0 ? 1 : 0) + (filters.countries.length > 0 ? 1 : 0);

  const fetchSnapshot = useCallback(async (f: FilterState) => {
    setIsLoading(true);
    try {
      const qs = new URLSearchParams();
      qs.set("year", String(f.year));
      qs.set("month", String(f.month));
      const hsParam = serializeMultiParam(f.hsCodes);
      const countryParam = serializeMultiParam(f.countries);
      if (hsParam) qs.set("hs", hsParam);
      if (countryParam) qs.set("country", countryParam);
      if (f.platform !== "ALL") qs.set("platform", f.platform);

      const res = await fetch(`/api/plan/snapshot?${qs.toString()}`, { cache: "no-store" });
      if (res.ok) {
        const next = (await res.json()) as ExportPlanSnapshot;
        setSnapshot(next);
        onSnapshotChanged?.(next);
      }
    } finally {
      setIsLoading(false);
    }
  }, [onSnapshotChanged]);

  const applyFilters = useCallback(
    (next: FilterState) => {
      setFilters(next);
      const qs = new URLSearchParams();
      qs.set("year", String(next.year));
      qs.set("month", String(next.month));
      const hsParam = serializeMultiParam(next.hsCodes);
      const countryParam = serializeMultiParam(next.countries);
      if (hsParam) qs.set("hs", hsParam);
      if (countryParam) qs.set("country", countryParam);
      if (next.platform !== "ALL") qs.set("platform", next.platform);
      const nextUrl = `/radar?view=markets&${qs.toString()}`;
      if (typeof window !== "undefined" && window.location.search !== `?view=markets&${qs.toString()}`) {
        window.history.pushState(null, "", nextUrl);
      }
      void fetchSnapshot(next);
    },
    [fetchSnapshot]
  );

  const [prevExtSync, setPrevExtSync] = useState({ hs: externalHsCode, cc: externalCountryCode, imp: externalSelectedImporterId, insightsSeq: externalCountryInsightsRequest?.seq ?? 0, snap: initialSnapshot });
  if (embedded && (externalHsCode !== prevExtSync.hs || externalCountryCode !== prevExtSync.cc || externalSelectedImporterId !== prevExtSync.imp || (externalCountryInsightsRequest?.seq ?? 0) !== prevExtSync.insightsSeq || initialSnapshot !== prevExtSync.snap)) {
    const insightsChanged = (externalCountryInsightsRequest?.seq ?? 0) !== prevExtSync.insightsSeq;
    const snapChanged = initialSnapshot !== prevExtSync.snap;
    setPrevExtSync({ hs: externalHsCode, cc: externalCountryCode, imp: externalSelectedImporterId, insightsSeq: externalCountryInsightsRequest?.seq ?? 0, snap: initialSnapshot });
    if (snapChanged) setSnapshot(initialSnapshot);
    setFilters((prev) => ({
      ...prev,
      ...(externalHsCode !== undefined ? { hsCodes: externalHsCode === "ALL" ? [] : [externalHsCode] } : {}),
      ...(externalCountryCode !== undefined ? { countries: externalCountryCode ? [externalCountryCode] : [] } : {}),
    }));
    if (externalSelectedImporterId && externalSelectedImporterId !== selectedImporterId) {
      setHasOpenedImporter(true);
      setSelectedImporterId(externalSelectedImporterId);
    }
    if (insightsChanged && externalCountryInsightsRequest?.code) {
      setSelectedImporterId(null);
      setSelectedCountryDrawerCode(externalCountryInsightsRequest.code);
    }
  }

  const embeddedHsKey = embedded && externalHsCode !== undefined ? externalHsCode : null;
  const lastFetchedHsRef = useRef<string>(initialSnapshot.filters.hsCodes?.[0] || "ALL");
  useEffect(() => {
    if (!embeddedHsKey || embeddedHsKey === lastFetchedHsRef.current) return;
    lastFetchedHsRef.current = embeddedHsKey;
    let cancelled = false;
    const qs = new URLSearchParams({ year: String(filters.year), month: String(filters.month) });
    if (embeddedHsKey !== "ALL") qs.set("hs", embeddedHsKey);
    if (filters.platform !== "ALL") qs.set("platform", filters.platform);
    fetch(`/api/plan/snapshot?${qs.toString()}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((next: ExportPlanSnapshot | null) => { if (!cancelled && next) setSnapshot(next); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [embeddedHsKey]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const onPop = () => {
      const p = new URLSearchParams(window.location.search);
      const next: FilterState = {
        year: parseInt(p.get("year") || String(initialSnapshot.period.year), 10),
        month: parseInt(p.get("month") || String(initialSnapshot.period.month), 10),
        hsCodes: parseUrlMultiParam(p.get("hs")),
        countries: parseUrlMultiParam(p.get("country")),
        platform: (p.get("platform") || "ALL") as MarketPlatform,
      };
      setFilters(next);
      void fetchSnapshot(next);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [fetchSnapshot, initialSnapshot.period.month, initialSnapshot.period.year]);

  const handleSyncMoc = async () => {
    setIsSyncingMoc(true);
    try {
      const res = await fetch("/api/plan/moc/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "api" }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast({ title: "MOC Sync Failed", description: data.error || "Unable to sync", type: "error" });
        return;
      }
      toast({
        title: "MOC Synced",
        description: `${data.rowsUpserted} rows updated (${data.month}/${data.year} + YoY)`,
        type: "success",
      });
      const nextFilters: FilterState = {
        ...filters,
        year: data.year || filters.year,
        month: data.month || filters.month,
      };
      setFilters(nextFilters);
      await fetchSnapshot(nextFilters);
    } finally {
      setIsSyncingMoc(false);
    }
  };

  const handleUploadTradeOrbitCsv = async (csvText: string) => {
    setIsSyncingMoc(true);
    try {
      const res = await fetch("/api/plan/moc/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "csv", csvText }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast({ title: "CSV Import Failed", description: data.error || "Invalid CSV", type: "error" });
        return;
      }
      toast({ title: "TradeOrbit Imported", description: `${data.rowsUpserted} rows saved`, type: "success" });
      await fetchSnapshot(filters);
    } finally {
      setIsSyncingMoc(false);
    }
  };

  const handleScanPlatform = async (
    targetPlatform: Exclude<MarketPlatform, "ALL">,
    options?: { mode?: "category" | "thai_footprint"; countryCode?: string }
  ) => {
    const targetCountry = options?.countryCode || selectedCountryDrawerCode || primaryCountry;
    if (!targetCountry) {
      toast({
        title: "Select a Country First",
        description: "Choose a country from the left panel before scanning prices.",
        type: "warning",
      });
      return;
    }
    setIsScanning(true);
    try {
      const res = await fetch("/api/plan/radar/scan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          countryCode: targetCountry,
          hsCode: primaryHsCode === "ALL" ? "330590" : primaryHsCode,
          platform: targetPlatform,
          mode: options?.mode || "category",
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast({ title: "Scan Failed", description: data.error || "Check SERPAPI_API_KEY in .env", type: "error" });
        return;
      }
      toast({
        title: options?.mode === "thai_footprint" ? "Thai Brands Scanned" : "Market Prices Scanned",
        description: `${data.insertedCount} local items saved`,
        type: "success",
      });
      await fetchSnapshot(filters);
    } finally {
      setIsScanning(false);
    }
  };

  const handleFetchImporterSource = async (action: string, overrideCountryCode?: string) => {
    const targetCode = (overrideCountryCode || primaryCountry || "PH").toUpperCase();
    const startedAt = new Date().toISOString();
    const startedMs = Date.now();
    setIsFetchingImporters(true);
    try {
      const res = await fetch("/api/plan/importers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          countryCode: targetCode,
          hsCode: primaryHsCode === "ALL" ? "330590" : primaryHsCode,
        }),
      });
      const data = await res.json();
      if (data.report) {
        setCountryRunReports((prev) => ({
          ...prev,
          [targetCode]: data.report as CountryPipelineReport,
        }));
      } else if (!res.ok) {
        const cfg = getCountryConfig(targetCode);
        setCountryRunReports((prev) => ({
          ...prev,
          [targetCode]: {
            runId: `err_${targetCode}_${Date.now()}`,
            countryCode: targetCode,
            countryName: cfg.name,
            mode: action,
            startedAt,
            finishedAt: new Date().toISOString(),
            totalDurationMs: Date.now() - startedMs,
            overallStatus: "ERROR",
            beforeImportersCount: 0,
            afterImportersCount: 0,
            netNewImporters: 0,
            steps: [
              {
                stepId: action.toLowerCase(),
                label: `Run ${action}`,
                status: "ERROR",
                durationMs: Date.now() - startedMs,
                summary: data.error || `HTTP ${res.status}`,
                metrics: { httpStatus: res.status },
                errorCode: `HTTP_${res.status}`,
                errorMessage: data.error || "Request failed",
              },
            ],
            localCronCommand: buildSingleCountryAntigravityPrompt(targetCode, cfg.name),
          },
        }));
      }

      if (!res.ok) {
        toast({ title: "Fetch Failed", description: data.error || "Unable to fetch importers", type: "error" });
        return;
      }
      const report = data.report as CountryPipelineReport | undefined;
      toast({
        title: action === "QUALIFY_TOP" ? "Companies Verified" : "Importers Updated",
        description: report
          ? `${report.beforeImportersCount} → ${report.afterImportersCount} importers (${report.overallStatus})`
          : action === "QUALIFY_TOP"
            ? `AI-verified ${data.qualifiedCount ?? data.imported ?? 0} companies`
            : `Imported ${data.imported ?? 0} companies`,
        type: report?.overallStatus === "ERROR" ? "error" : "success",
      });
      await fetchSnapshot(filters);
    } finally {
      setIsFetchingImporters(false);
      setLocalEnrichJob(null);
    }
  };

  const handleAutoEnrichCountry = async (countryCode: string, govAction?: string | null) => {
    const targetCode = countryCode.toUpperCase();
    const targetCfg = getCountryConfig(targetCode);
    const hsCodeParam = primaryHsCode === "ALL" ? "330590" : primaryHsCode;
    const startedAt = new Date().toISOString();
    const startedMs = Date.now();
    setIsFetchingImporters(true);
    setLocalEnrichJob({
      countryCode: targetCode,
      countryName: targetCfg.name,
      startedAtMs: startedMs,
      hasGovSync: Boolean(govAction),
    });

    try {
      const res = await fetch("/api/plan/importers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "AUTO_ENRICH",
          countryCode: targetCode,
          govAction: govAction ?? null,
          hsCode: hsCodeParam,
        }),
      });
      const data = await res.json();
      if (data.report) {
        const report = data.report as CountryPipelineReport;
        setCountryRunReports((prev) => ({ ...prev, [targetCode]: report }));
        toast({
          title:
            report.overallStatus === "ERROR"
              ? "Auto-Enrich Failed"
              : report.overallStatus === "PARTIAL"
                ? "Auto-Enrich Completed (Partial)"
                : "Country Auto-Enriched",
          description: `${report.beforeImportersCount} → ${report.afterImportersCount} importers · ${data.qualifiedCount ?? 0} classified (see report in drawer)`,
          type: report.overallStatus === "ERROR" ? "error" : "success",
        });
      } else if (!res.ok) {
        const cfg = getCountryConfig(targetCode);
        setCountryRunReports((prev) => ({
          ...prev,
          [targetCode]: {
            runId: `err_${targetCode}_${Date.now()}`,
            countryCode: targetCode,
            countryName: cfg.name,
            mode: "AUTO_ENRICH",
            startedAt,
            finishedAt: new Date().toISOString(),
            totalDurationMs: Date.now() - startedMs,
            overallStatus: "ERROR",
            beforeImportersCount: 0,
            afterImportersCount: 0,
            netNewImporters: 0,
            steps: [
              {
                stepId: "auto_enrich",
                label: "Auto-Enrich Country Pipeline",
                status: "ERROR",
                durationMs: Date.now() - startedMs,
                summary: data.error || `HTTP ${res.status}`,
                metrics: { httpStatus: res.status },
                errorCode: `HTTP_${res.status}`,
                errorMessage: data.error || "Pipeline request failed",
              },
            ],
            localCronCommand: buildSingleCountryAntigravityPrompt(targetCode, cfg.name),
          },
        }));
        toast({
          title: "Auto-Enrich Failed",
          description: data.error || "Unable to enrich country",
          type: "error",
        });
      }

      await fetchSnapshot(filters);
    } finally {
      setIsFetchingImporters(false);
      setLocalEnrichJob(null);
    }
  };

  const handleUploadBlCsv = async (
    csvText: string,
    options?: { provider?: BlCsvProviderId; countryCode?: string }
  ): Promise<BlCsvImportStatsDto | null> => {
    setIsFetchingImporters(true);
    try {
      const resolvedCountryCode =
        options?.countryCode === "AUTO"
          ? "AUTO"
          : options?.countryCode || primaryCountry || undefined;
      const res = await fetch("/api/plan/importers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "BL_CSV",
          provider: options?.provider ?? "SEAIR_CSV",
          countryCode: resolvedCountryCode,
          hsCode: primaryHsCode === "ALL" ? undefined : primaryHsCode,
          csvText,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast({ title: "CSV Import Failed", description: data.error || "Invalid CSV", type: "error" });
        return null;
      }
      const stats: BlCsvImportStatsDto = {
        importBatchId: String(data.importBatchId || ""),
        provider: String(data.provider || options?.provider || "SEAIR_CSV"),
        totalRows: Number(data.totalRows ?? data.rawRows ?? 0),
        parsedRows: Number(data.parsedRows ?? 0),
        insertedShipments: Number(data.insertedShipments ?? 0),
        skippedWithinProviderDuplicates: Number(data.skippedWithinProviderDuplicates ?? 0),
        crossProviderReconciled: Number(data.crossProviderReconciled ?? 0),
        skippedInvalidDate: Number(data.skippedInvalidDate ?? 0),
        skippedMissingCountry: Number(data.skippedMissingCountry ?? 0),
        promotedNotifyParties: Number(data.promotedNotifyParties ?? 0),
        skippedForwardersOrBanks: Number(data.skippedForwardersOrBanks ?? 0),
        skippedMaskedConsignees: Number(data.skippedMaskedConsignees ?? 0),
        skippedMncOrNoise: Number(data.skippedMncOrNoise ?? 0),
        resolvedEntitiesCount: Number(data.resolvedEntitiesCount ?? data.imported ?? 0),
        newEntitiesCount: Number(data.newEntitiesCount ?? 0),
        updatedEntitiesCount: Number(data.updatedEntitiesCount ?? 0),
        brandLinksUpserted: Number(data.brandLinksUpserted ?? 0),
        supersededAiArtifacts: Number(data.supersededAiArtifacts ?? 0),
        recomputedEntitiesCount: Number(data.recomputedEntitiesCount ?? 0),
      };
      setLastBlImportStats(stats);
      toast({
        title: `B/L CSV Imported (${stats.provider})`,
        description: `+${stats.insertedShipments} shipments · ${stats.resolvedEntitiesCount} importers · skipped ${stats.skippedForwardersOrBanks} forwarders · deduped ${stats.crossProviderReconciled} cross-provider`,
        type: "success",
      });
      await fetchSnapshot(filters);
      return stats;
    } finally {
      setIsFetchingImporters(false);
    }
  };

  const handleUploadBlCsvFromMenu = async (csvText: string) => {
    await handleUploadBlCsv(csvText);
  };

  const handleEnrichImporter = async (importerId: string) => {
    const res = await fetch(`/api/plan/importers/${importerId}/enrich`, { method: "POST" });
    const data = await res.json();
    if (!res.ok) {
      toast({ title: "Contact Enrichment Failed", description: data.error || "Unable to enrich contacts", type: "error" });
      return;
    }
    toast({
      title: "Contacts Updated",
      description: `Found ${data.decisionMakersCount || 0} buyers${data.website ? " · Website updated" : ""}`,
      type: "success",
    });
    await fetchSnapshot(filters);
  };

  const handleAnalyzeImporter = async (
    importerId: string,
    activeBlockIds?: string[]
  ) => {
    const res = await fetch(`/api/plan/importers/${importerId}/analyze`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        productId: referenceProduct?.id ?? null,
        ...(activeBlockIds && activeBlockIds.length > 0 ? { activeBlockIds } : {}),
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      toast({ title: "AI Pitch Failed", description: data.error || "Unable to generate pitch", type: "error" });
      return;
    }
    if (data.aiAnalysis) {
      setSnapshot((prev) => ({
        ...prev,
        importers: prev.importers.map((imp) =>
          imp.id === importerId
            ? { ...imp, aiAnalysis: data.aiAnalysis as Record<string, unknown> }
            : imp
        ),
      }));
    }
    toast({
      title: "AI Pitch Generated",
      description: "Your tailored outreach draft is ready to copy.",
      type: "success",
    });
  };

  const handleToggleAiTargetCountry = async (countryCode: string) => {
    const code = countryCode.trim().toUpperCase();
    const prevTargets = snapshot.aiTargetCountries ?? [];
    const currentlyEnabled = prevTargets.includes(code);
    const nextEnabled = !currentlyEnabled;
    const optimisticTargets = nextEnabled
      ? [...prevTargets, code]
      : prevTargets.filter((c) => c !== code);

    setPendingAiTargetCodes((prev) => ({ ...prev, [code]: true }));
    setSnapshot((prev) => ({ ...prev, aiTargetCountries: optimisticTargets }));

    try {
      const res = await fetch("/api/plan/ai-targets", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ countryCode: code, enabled: nextEnabled }),
      });
      const data = (await res.json()) as { countries?: string[]; error?: string };
      if (!res.ok || !Array.isArray(data.countries)) {
        setSnapshot((prev) => ({ ...prev, aiTargetCountries: prevTargets }));
        toast({
          title: "Failed to Update AI Target",
          description: data.error || "Unable to update target country scope",
          type: "error",
        });
        return;
      }
      setSnapshot((prev) => ({ ...prev, aiTargetCountries: data.countries as string[] }));
    } catch {
      setSnapshot((prev) => ({ ...prev, aiTargetCountries: prevTargets }));
      toast({
        title: "Network Error",
        description: "Unable to save AI target country setting",
        type: "error",
      });
    } finally {
      setPendingAiTargetCodes((prev) => {
        const next = { ...prev };
        delete next[code];
        return next;
      });
    }
  };

  const handleClearAiTargetCountries = async () => {
    const prevTargets = snapshot.aiTargetCountries ?? [];
    if (prevTargets.length === 0) return;

    setSnapshot((prev) => ({ ...prev, aiTargetCountries: [] }));
    try {
      const res = await fetch("/api/plan/ai-targets", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ countries: [] }),
      });
      const data = (await res.json()) as { countries?: string[]; error?: string };
      if (!res.ok || !Array.isArray(data.countries)) {
        setSnapshot((prev) => ({ ...prev, aiTargetCountries: prevTargets }));
        toast({
          title: "Failed to Clear AI Targets",
          description: data.error || "Unable to clear AI target countries",
          type: "error",
        });
        return;
      }
      setSnapshot((prev) => ({ ...prev, aiTargetCountries: data.countries as string[] }));
    } catch {
      setSnapshot((prev) => ({ ...prev, aiTargetCountries: prevTargets }));
      toast({
        title: "Network Error",
        description: "Unable to clear AI target countries",
        type: "error",
      });
    }
  };

  const handleDismissImporter = async (importerId: string, companyName: string) => {
    const ok = await confirm({
      title: `Remove "${companyName}"?`,
      description:
        "This company will be removed from /plan and permanently blocked from re-importing on future Auto-Enrich or AI discovery runs.",
      confirmText: "Remove & Block",
      cancelText: "Cancel",
      variant: "danger",
    });
    if (!ok) return;

    const res = await fetch(`/api/plan/importers/${encodeURIComponent(importerId)}/dismiss`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason: "Disqualified by user in Export Plan" }),
    });
    const data = await res.json();
    if (!res.ok) {
      toast({
        title: "Failed to Remove Company",
        description: data.error || "Unable to remove company",
        type: "error",
      });
      return;
    }

    if (selectedImporterId === importerId) {
      setSelectedImporterId(null);
    }
    await fetchSnapshot(filters);
  };

  const handlePushToCrm = async (importerId: string) => {
    const res = await fetch(`/api/plan/importers/${importerId}/push-crm`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ createOpportunity: true }),
    });
    const data = await res.json();
    if (!res.ok) {
      toast({ title: "CRM Save Failed", description: data.error || "Unable to save to CRM", type: "error" });
      return;
    }
    toast({
      title: "Saved to CRM",
      description: "Company account and Pipeline deal have been created.",
      type: "success",
    });
    await fetchSnapshot(filters);
  };

  const handleQueueDeepResearch = async (importerId: string): Promise<string | null> => {
    const res = await fetch(`/api/plan/importers/${importerId}/queue-research`, {
      method: "POST",
    });
    const data = await res.json();
    if (!res.ok) {
      toast({
        title: "Deep Research Queue Failed",
        description: data.error || "Unable to queue priority deep research",
        type: "error",
      });
      return null;
    }

    const returnedStatus =
      data.status === "IN_FLIGHT" ? ("IN_FLIGHT" as const) : ("QUEUED" as const);
    const promptText =
      typeof data.antigravityPrompt === "string" ? data.antigravityPrompt : null;

    if (promptText) {
      setQueuedPromptsByImporterId((prev) => ({ ...prev, [importerId]: promptText }));
    }

    // Optimistic status update before snapshot refresh completes
    setSnapshot((prev) => ({
      ...prev,
      importers: prev.importers.map((imp) =>
        imp.id === importerId ? { ...imp, deepResearchStatus: returnedStatus } : imp
      ),
    }));

    if (returnedStatus === "IN_FLIGHT") {
      toast({
        title: "Deep Research In Progress",
        description: `${data.companyName || "This importer"} is already being researched by Antigravity Free AI.`,
        type: "info",
      });
    } else {
      toast({
        title: "Queued for Manual $0 AI Research",
        description: `${data.companyName || "Company"} queued (~1–2 min). Copy the prompt to run in Antigravity Chat.`,
        type: "success",
      });
    }

    await fetchSnapshot(filters);
    return promptText;
  };

  const activeCountryDrawer = selectedCountryDrawerCode
    ? snapshot.countries.find((c) => c.countryCode === selectedCountryDrawerCode) || null
    : null;

  const activeCountryImporters = useMemo(
    () =>
      selectedCountryDrawerCode
        ? snapshot.importers.filter((i) => i.countryCode === selectedCountryDrawerCode)
        : [],
    [snapshot.importers, selectedCountryDrawerCode]
  );

  const activeCountryListings = useMemo(
    () =>
      selectedCountryDrawerCode
        ? snapshot.listings.filter((l) => l.countryCode === selectedCountryDrawerCode)
        : [],
    [snapshot.listings, selectedCountryDrawerCode]
  );

  const activeImporter = selectedImporterId
    ? snapshot.importers.find((i) => i.id === selectedImporterId) || null
    : null;

  const activeImporterCountryName = activeImporter
    ? activeCountryDrawer?.countryCode === activeImporter.countryCode
      ? activeCountryDrawer.countryName
      : getCountryConfig(activeImporter.countryCode)?.name || activeImporter.countryCode
    : null;

  const handleFindImportersAi = useCallback(() => {
    if (primaryCountry) {
      const name =
        snapshot.countries.find((c) => c.countryCode === primaryCountry)?.countryName ||
        getCountryConfig(primaryCountry)?.name ||
        primaryCountry;
      const prompt = buildSingleCountryAntigravityPrompt(primaryCountry, name);
      void navigator.clipboard.writeText(prompt).then(() => {
        setCopiedFindPrompt(true);
        setTimeout(() => setCopiedFindPrompt(false), 2000);
        armManualPromptProgress(`${name} (${primaryCountry})`, "~3–5 min");
        toast({
          title: `AI Importer Finder Ready (${primaryCountry})`,
          description: `Prompt copied for ${name}. Paste in Antigravity chat to discover & auto-screen importers.`,
          type: "success",
        });
      });
      return;
    }
    const targets = snapshot.aiTargetCountries ?? [];
    if (targets.length > 0) {
      void navigator.clipboard.writeText(buildMultiCountryAntigravityPrompt(targets)).then(() => {
        setCopiedFindPrompt(true);
        setTimeout(() => setCopiedFindPrompt(false), 2000);
        armManualPromptProgress(
          `${targets.length} ${targets.length === 1 ? "Country" : "Countries"} (${targets.join(", ")})`,
          estimateManualAiMinutes(targets.length).label
        );
        toast({
          title: "AI Importer Finder Ready",
          description: `Prompt copied for ${targets.join(", ")}. Paste in Antigravity chat to run.`,
          type: "success",
        });
      });
      return;
    }
    toast({
      title: "Select a Country First",
      description: "Click any country on the map or list above, then click Find Importers (AI).",
      type: "info",
    });
  }, [armManualPromptProgress, primaryCountry, snapshot.aiTargetCountries, snapshot.countries, toast]);

  const bodyContent = (
    <>
      {embedded ? (
        <MarketIntelligenceBottom
          importers={snapshot.importers}
          listings={snapshot.listings}
          selectedCountryCode={primaryCountry}
          selectedCountryName={primaryCountry ? snapshot.countries.find((c) => c.countryCode === primaryCountry)?.countryName || null : null}
          activeImporterId={selectedImporterId}
          hoveredImporterId={externalHoveredImporterId}
          trackedEntityIds={trackedEntityIds}
          copiedFindPrompt={copiedFindPrompt}
          isLoading={isLoading}
          isScanning={isScanning}
          searchApiConfigured={snapshot.apiStatus.searchApi.configured}
          onSelectImporter={(imp) => { setHasOpenedImporter(true); setSelectedImporterId(imp.id); onExternalSelectImporter?.(imp.id); }}
          onOpenImporterById={(id) => { setHasOpenedImporter(true); setSelectedImporterId(id); onExternalSelectImporter?.(id); }}
          onHoverImporter={(id) => onExternalHoverImporter?.(id)}
          onTrackEntity={onTrackEntity}
          onOpenCountryInsights={(code) => { setSelectedImporterId(null); setSelectedCountryDrawerCode(code); }}
          onFindImportersAi={handleFindImportersAi}
          onScanPlatform={handleScanPlatform}
          onOpenAddCompany={() => { setAddImporterCountryCode(selectedCountryDrawerCode || primaryCountry || null); setHasOpenedAddImporter(true); setIsAddImporterOpen(true); }}
        />
      ) : (
        <div className="flex flex-col h-full bg-[#252728] overflow-hidden select-none p-2">
          <div className="flex items-center justify-end gap-1.5 px-2 pb-1.5 shrink-0">
            <button type="button" onClick={() => { setAddImporterCountryCode(selectedCountryDrawerCode || primaryCountry || null); setHasOpenedAddImporter(true); setIsAddImporterOpen(true); }} className="inline-flex items-center gap-1.5 h-7 px-3 rounded-full border bg-[#242D16] border-[#688523] text-[#C7F33C] hover:bg-[#2E3A1B] hover:border-[#C7F33C] text-xs font-semibold transition-colors cursor-pointer"><Plus className="w-3.5 h-3.5 shrink-0" /><span>Add Company</span></button>
            <button type="button" onClick={() => { setHasOpenedFilterDrawer(true); setFilterDrawerSession((n) => n + 1); setIsFilterDrawerOpen(true); }} className="inline-flex items-center gap-1.5 h-7 px-3 rounded-full border bg-[#252728] border-[#3A3B3C] text-slate-300 hover:text-[#C7F33C] hover:border-[#C7F33C] hover:bg-[#3A3B3C] text-xs font-semibold transition-colors cursor-pointer"><Ship className="w-3.5 h-3.5 shrink-0 text-[#C7F33C]" /><span>B/L CSV</span></button>
            {isAdmin && (
              <button type="button" onClick={() => { setHasOpenedApiConfig(true); setIsApiConfigOpen(true); }} className={`inline-flex items-center gap-1.5 h-7 px-3 rounded-full border text-xs font-semibold transition-colors cursor-pointer ${snapshot.apiStatus.hasHunterKey || snapshot.apiStatus.hasApolloKey ? "bg-[#242D16] border-[#688523] text-[#C7F33C] hover:bg-[#2E3A1B]" : "bg-[#252728] border-[#3A3B3C] text-slate-300 hover:text-white hover:bg-[#3A3B3C]"}`}><KeyRound className="w-3.5 h-3.5 shrink-0" /><span>API Keys</span></button>
            )}
          </div>
          <div className="w-full flex-1 min-h-0 flex flex-col md:flex-row gap-6 items-stretch overflow-hidden">
            <PlanFilterSidebar selectedHsCodes={filters.hsCodes} onSelectHsCodes={(hsCodes) => applyFilters({ ...filters, hsCodes })} categorySkuCounts={categorySkuCounts} selectedCountries={filters.countries} onSelectCountries={(countries) => applyFilters({ ...filters, countries })} countries={snapshot.countries} />
            <PlanTableList
              country={primaryCountry} selectedCountries={filters.countries} activeCountryDrawerCode={selectedCountryDrawerCode}
              countryConfig={snapshot.selectedCountryConfig} hsCode={primaryHsCode} selectedHsCodes={filters.hsCodes}
              countries={snapshot.countries} importers={snapshot.importers} listings={snapshot.listings}
              aiTargetCountries={snapshot.aiTargetCountries ?? []} pendingAiTargetCodes={pendingAiTargetCodes}
              activeFilterCount={activeFilterCount} isLoading={isLoading} isScanning={isScanning} isFetchingImporters={isFetchingImporters}
              blApiConfigured={snapshot.apiStatus.blApi.configured} ukConfigured={snapshot.apiStatus.ukCompaniesHouse.configured}
              apifyConfigured={snapshot.apiStatus.apify.configured} searchApiConfigured={snapshot.apiStatus.searchApi.configured}
              onOpenCountryDetail={(code) => { setSelectedImporterId(null); setSelectedCountryDrawerCode(code); }}
              onOpenAddImporter={(overrideCode?: string) => { setAddImporterCountryCode(overrideCode || selectedCountryDrawerCode || primaryCountry || null); setHasOpenedAddImporter(true); setIsAddImporterOpen(true); }}
              onToggleAiTargetCountry={handleToggleAiTargetCountry} onClearAiTargetCountries={handleClearAiTargetCountries}
              onCopyMultiTargetAiPrompt={() => {
                const targets = snapshot.aiTargetCountries ?? [];
                if (targets.length === 0) return;
                void navigator.clipboard.writeText(buildMultiCountryAntigravityPrompt(targets)).then(() => {
                  armManualPromptProgress(`${targets.length} ${targets.length === 1 ? "Country" : "Countries"} (${targets.join(", ")})`, estimateManualAiMinutes(targets.length).label);
                });
              }}
              onFetchSource={handleFetchImporterSource} onUploadBlCsv={handleUploadBlCsvFromMenu} onScanNow={handleScanPlatform}
              onOpenSettingsDrawer={() => { setHasOpenedFilterDrawer(true); setFilterDrawerSession((n) => n + 1); setIsFilterDrawerOpen(true); }}
              onOpenBriefModal={(overrideCode?: string) => { setBriefCountryOverride(overrideCode || selectedCountryDrawerCode || null); setHasOpenedBrief(true); setIsBriefOpen(true); }}
            />
          </div>
        </div>
      )}

      {/* Filters & Data Import Drawer */}
      {hasOpenedFilterDrawer && (
        <PlanFiltersDrawer
          key={filterDrawerSession}
          isOpen={isFilterDrawerOpen}
          onClose={() => setIsFilterDrawerOpen(false)}
          year={filters.year}
          month={filters.month}
          availablePeriods={snapshot.period.availablePeriods}
          hsCodes={filters.hsCodes}
          selectedCountries={filters.countries}
          platform={filters.platform}
          countries={snapshot.countries}
          isSyncingMoc={isSyncingMoc}
          isUploadingBlCsv={isFetchingImporters}
          lastBlImportStats={lastBlImportStats}
          onSyncMoc={handleSyncMoc}
          onUploadTradeOrbitCsv={handleUploadTradeOrbitCsv}
          onUploadBlCsv={handleUploadBlCsv}
          onOpenApiConfigModal={
            isAdmin
              ? () => {
                  setHasOpenedApiConfig(true);
                  setIsApiConfigOpen(true);
                }
              : undefined
          }
          onApply={applyFilters}
        />
      )}

      {/* Primary Country Drawer (650px, z-[100]/[101]) — Stays open underneath Nested Importer Drawer */}
      {activeCountryDrawer && (
        <CountryDetailDrawer
          key={activeCountryDrawer.countryCode}
          country={activeCountryDrawer}
          hsCode={primaryHsCode}
          importers={activeCountryImporters}
          listings={activeCountryListings}
          referenceProduct={referenceProduct}
          selectedImporterId={selectedImporterId}
          isFetchingImporters={isFetchingImporters}
          isScanning={isScanning}
          isAiTarget={(snapshot.aiTargetCountries ?? []).includes(
            activeCountryDrawer.countryCode
          )}
          isTogglingAiTarget={Boolean(
            pendingAiTargetCodes[activeCountryDrawer.countryCode]
          )}
          searchApiConfigured={snapshot.apiStatus.searchApi.configured}
          ukConfigured={snapshot.apiStatus.ukCompaniesHouse.configured}
          onClose={() => {
            if (!selectedImporterId && !isAddImporterOpen) {
              setSelectedCountryDrawerCode(null);
            }
          }}
          onSelectImporter={(imp) => {
            setHasOpenedImporter(true);
            setSelectedImporterId(imp.id);
          }}
          onOpenAddImporter={(code) => {
            setAddImporterCountryCode(code);
            setHasOpenedAddImporter(true);
            setIsAddImporterOpen(true);
          }}
          onToggleAiTarget={handleToggleAiTargetCountry}
          onDismissImporter={handleDismissImporter}
          onPushToCrm={handlePushToCrm}
          trackedEntityIds={trackedEntityIds}
          onTrackEntity={onTrackEntity}
          onFetchSource={handleFetchImporterSource}
          onAutoEnrichCountry={handleAutoEnrichCountry}
          onScanNow={handleScanPlatform}
          onOpenBriefModal={(code) => {
            setBriefCountryOverride(code);
            setHasOpenedBrief(true);
            setIsBriefOpen(true);
          }}
          onCopyLocalAiPrompt={(code, name) => {
            const prompt = buildSingleCountryAntigravityPrompt(code, name);
            void navigator.clipboard.writeText(prompt).then(() => {
              armManualPromptProgress(`${name} (${code})`, "~3–5 min");
            });
          }}
          onPromptCopied={armManualPromptProgress}
          executionReport={
            countryRunReports[activeCountryDrawer.countryCode] ?? null
          }
          onDismissReport={() => {
            const code = activeCountryDrawer.countryCode;
            setCountryRunReports((prev) => {
              const next = { ...prev };
              delete next[code];
              return next;
            });
          }}
        />
      )}

      {/* Nested Secondary Importer Drawer (540px, z-[120]/[121]) — Closes independently without closing Country Drawer */}
      {hasOpenedImporter && (
        <ImporterDetailDrawer
          isOpen={Boolean(activeImporter)}
          importer={activeImporter}
          countryName={activeImporterCountryName}
          searchApiConfigured={
            snapshot.apiStatus.searchApi.configured ||
            snapshot.apiStatus.hasHunterKey ||
            snapshot.apiStatus.hasApolloKey ||
            snapshot.apiStatus.googlePlaces.configured
          }
          queuedPrompt={
            activeImporter ? queuedPromptsByImporterId[activeImporter.id] ?? null : null
          }
          onClose={() => {
            setSelectedImporterId(null);
            onExternalSelectImporter?.(null);
          }}
          onEnrich={handleEnrichImporter}
          onAnalyze={handleAnalyzeImporter}
          onPushToCrm={handlePushToCrm}
          isTracked={Boolean(activeImporter && trackedEntityIds?.has(activeImporter.id))}
          onTrackEntity={onTrackEntity}
          onQueueDeepResearch={handleQueueDeepResearch}
          onPromptCopied={armManualPromptProgress}
          onDismiss={handleDismissImporter}
        />
      )}

      {hasOpenedBrief && (
        <ExecutiveBriefModal
          isOpen={isBriefOpen}
          onClose={() => {
            setIsBriefOpen(false);
            setBriefCountryOverride(null);
          }}
          selectedCountry={briefCountryOverride || primaryCountry}
          selectedHsCode={primaryHsCode}
          countries={snapshot.countries}
          importers={snapshot.importers}
          listings={snapshot.listings}
          referenceProduct={referenceProduct}
          onSelectCountry={(countryCode) => {
            setBriefCountryOverride(countryCode);
            applyFilters({ ...filters, countries: [countryCode] });
          }}
        />
      )}

      {isAdmin && hasOpenedApiConfig && (
        <ApiConfigModal
          isOpen={isApiConfigOpen}
          onClose={() => setIsApiConfigOpen(false)}
          initialApiStatus={snapshot.apiStatus}
          onConfigUpdated={async () => {
            await fetchSnapshot(filters);
          }}
        />
      )}

      {hasOpenedAddImporter && (
        <AddImporterModal
          isOpen={isAddImporterOpen}
          defaultCountryCode={addImporterCountryCode}
          countries={snapshot.countries}
          aiTargetCountries={snapshot.aiTargetCountries ?? []}
          onEnableAiTargetCountry={async (code) => {
            if (!(snapshot.aiTargetCountries ?? []).includes(code)) {
              await handleToggleAiTargetCountry(code);
            }
          }}
          onPromptCopied={armManualPromptProgress}
          onClose={() => setIsAddImporterOpen(false)}
          onSuccess={async (res) => {
            if (res.entityId && res.antigravityPrompt) {
              setQueuedPromptsByImporterId((prev) => ({
                ...prev,
                [res.entityId as string]: res.antigravityPrompt as string,
              }));
            }
            await fetchSnapshot(filters);
          }}
          onOpenCompany={(entityId, code) => {
            if (filters.countries.length > 0 && !filters.countries.includes(code)) {
              applyFilters({ ...filters, countries: [] });
            }
            setSelectedCountryDrawerCode(code);
            setHasOpenedImporter(true);
            setSelectedImporterId(entityId);
          }}
        />
      )}
      <AiManualProgressBar
        localEnrichJob={localEnrichJob}
        armedPrompt={armedPrompt}
        onDismissArmedPrompt={() => setArmedPrompt(null)}
        onAiRunFinished={async () => {
          await fetchSnapshot(filters);
        }}
      />
    </>
  );

  return embedded ? bodyContent : <WorkspaceLayout scrollMode="hidden">{bodyContent}</WorkspaceLayout>;
}
