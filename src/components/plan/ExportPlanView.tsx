"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { KeyRound, Ship, Sparkles } from "lucide-react";
import { WorkspaceLayout } from "@/components/layout/WorkspaceLayout";
import { useDialog } from "@/providers/DialogProvider";
import { getCountryConfig, type MarketPlatform } from "@/lib/plan/constants";
import type { ExportPlanSnapshot } from "@/lib/plan/plan-snapshot";
import type { BlCsvImportStatsDto, BlCsvProviderId } from "./PlanFiltersDrawer";
import { PlanFilterSidebar } from "./PlanFilterSidebar";
import { PlanTableList } from "./PlanTableList";

const PlanFiltersDrawer = dynamic(
  () => import("./PlanFiltersDrawer").then((m) => m.PlanFiltersDrawer),
  { ssr: false }
);

const CountryDetailDrawer = dynamic(
  () => import("./CountryDetailDrawer").then((m) => m.CountryDetailDrawer),
  { ssr: false }
);

const ImporterDetailDrawer = dynamic(
  () => import("./ImporterDetailDrawer").then((m) => m.ImporterDetailDrawer),
  { ssr: false }
);

const ExecutiveBriefModal = dynamic(
  () => import("./ExecutiveBriefModal").then((m) => m.ExecutiveBriefModal),
  { ssr: false }
);

const AiReviewQueueDrawer = dynamic(
  () => import("./AiReviewQueueDrawer").then((m) => m.AiReviewQueueDrawer),
  { ssr: false }
);

const ApiConfigModal = dynamic(
  () => import("./ApiConfigModal").then((m) => m.ApiConfigModal),
  { ssr: false }
);

interface ExportPlanViewProps {
  initialSnapshot: ExportPlanSnapshot;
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

export function ExportPlanView({ initialSnapshot }: ExportPlanViewProps) {
  const router = useRouter();
  const { toast } = useDialog();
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
  const [isReviewQueueOpen, setIsReviewQueueOpen] = useState(false);
  const [hasOpenedReviewQueue, setHasOpenedReviewQueue] = useState(false);
  const [isApiConfigOpen, setIsApiConfigOpen] = useState(false);
  const [hasOpenedApiConfig, setHasOpenedApiConfig] = useState(false);
  const [lastBlImportStats, setLastBlImportStats] = useState<BlCsvImportStatsDto | null>(null);
  const [briefCountryOverride, setBriefCountryOverride] = useState<string | null>(null);
  const [selectedCountryDrawerCode, setSelectedCountryDrawerCode] = useState<string | null>(null);
  const [selectedImporterId, setSelectedImporterId] = useState<string | null>(null);
  const [hasOpenedImporter, setHasOpenedImporter] = useState(false);
  const [queuedPromptsByImporterId, setQueuedPromptsByImporterId] = useState<
    Record<string, string>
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
      }
    } finally {
      setIsLoading(false);
    }
  }, []);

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
      const nextUrl = `/plan?${qs.toString()}`;
      if (typeof window !== "undefined" && window.location.search !== `?${qs.toString()}`) {
        window.history.pushState(null, "", nextUrl);
      }
      void fetchSnapshot(next);
    },
    [fetchSnapshot]
  );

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
    setIsFetchingImporters(true);
    try {
      const res = await fetch("/api/plan/importers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          countryCode: overrideCountryCode || primaryCountry || "PH",
          hsCode: primaryHsCode === "ALL" ? "330590" : primaryHsCode,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast({ title: "Fetch Failed", description: data.error || "Unable to fetch importers", type: "error" });
        return;
      }
      toast({
        title: action === "QUALIFY_TOP" ? "Companies Verified" : "Importers Updated",
        description:
          action === "QUALIFY_TOP"
            ? `AI-verified ${data.qualifiedCount ?? data.imported ?? 0} companies`
            : `Imported ${data.imported ?? 0} companies`,
        type: "success",
      });
      await fetchSnapshot(filters);
    } finally {
      setIsFetchingImporters(false);
    }
  };

  const handleAutoEnrichCountry = async (countryCode: string, govAction?: string | null) => {
    setIsFetchingImporters(true);
    const hsCodeParam = primaryHsCode === "ALL" ? "330590" : primaryHsCode;
    const discoveryAction = govAction || "GOOGLE_PLACES";
    let importedCount = 0;
    let verifiedCount = 0;
    let discoveryError: string | null = null;
    let verifyError: string | null = null;

    try {
      // Step 1: Free Gov Registry Sync (if available) or Google Maps B2B Discovery
      const step1Res = await fetch("/api/plan/importers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: discoveryAction,
          countryCode,
          hsCode: hsCodeParam,
        }),
      });
      const step1Data = await step1Res.json();
      if (step1Res.ok) {
        importedCount = Number(step1Data.imported ?? 0);
      } else {
        discoveryError = step1Data.error || "Discovery source failed";
      }

      // Step 2: AI Verify top companies in this country
      const step2Res = await fetch("/api/plan/importers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "QUALIFY_TOP",
          countryCode,
          hsCode: hsCodeParam,
        }),
      });
      const step2Data = await step2Res.json();
      if (step2Res.ok) {
        verifiedCount = Number(step2Data.qualifiedCount ?? step2Data.imported ?? 0);
      } else {
        verifyError = step2Data.error || "AI verification failed";
      }

      if (discoveryError && verifyError) {
        toast({
          title: "Auto-Enrich Failed",
          description: discoveryError,
          type: "error",
        });
      } else {
        toast({
          title: "Country Auto-Enriched",
          description: `${importedCount} discovered · ${verifiedCount} AI-verified${discoveryError ? ` (${discoveryError})` : ""}`,
          type: "success",
        });
      }

      await fetchSnapshot(filters);
    } finally {
      setIsFetchingImporters(false);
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

  const handleAnalyzeImporter = async (importerId: string) => {
    const res = await fetch(`/api/plan/importers/${importerId}/analyze`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ productId: referenceProduct?.id ?? null }),
    });
    const data = await res.json();
    if (!res.ok) {
      toast({ title: "AI Pitch Failed", description: data.error || "Unable to generate pitch", type: "error" });
      return;
    }
    toast({
      title: "AI Pitch Generated",
      description: "Your tailored outreach draft is ready to copy.",
      type: "success",
    });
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
        title: "Queued for Free AI Research",
        description: `${data.companyName || "Company"} added to Antigravity priority queue ($0). Copy the prompt or wait for scheduled cron.`,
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

  return (
    <WorkspaceLayout scrollMode="hidden">
      {/* 2-Column Responsive Workspace (Body width, p-2, gap-6, w-60/lg:w-64 sidebar) */}
      <div className="flex flex-col h-full bg-[#252728] overflow-hidden select-none p-2">
        <div className="flex items-center justify-end gap-1.5 px-2 pb-1.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              setHasOpenedFilterDrawer(true);
              setFilterDrawerSession((n) => n + 1);
              setIsFilterDrawerOpen(true);
            }}
            className="inline-flex items-center gap-1.5 h-7 px-3 rounded-full border bg-[#252728] border-[#3A3B3C] text-slate-300 hover:text-[#C7F33C] hover:border-[#C7F33C] hover:bg-[#3A3B3C] text-xs font-semibold transition-colors cursor-pointer"
            title="Import Customs B/L CSV (Seair / BillOfLadingData / EximNext / Volza / TradeOrbit / ImportYeti)"
          >
            <Ship className="w-3.5 h-3.5 shrink-0 text-[#C7F33C]" />
            <span>B/L CSV</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setHasOpenedApiConfig(true);
              setIsApiConfigOpen(true);
            }}
            className={`inline-flex items-center gap-1.5 h-7 px-3 rounded-full border text-xs font-semibold transition-colors cursor-pointer ${
              snapshot.apiStatus.hasHunterKey || snapshot.apiStatus.hasApolloKey
                ? "bg-[#242D16] border-[#688523] text-[#C7F33C] hover:bg-[#2E3A1B]"
                : "bg-[#252728] border-[#3A3B3C] text-slate-300 hover:text-white hover:bg-[#3A3B3C]"
            }`}
            title="Configure Hunter.io / Apollo.io API keys and view monthly usage"
          >
            <KeyRound className="w-3.5 h-3.5 shrink-0" />
            <span>API Keys</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setHasOpenedReviewQueue(true);
              setIsReviewQueueOpen(true);
            }}
            className={`inline-flex items-center gap-1.5 h-7 px-3 rounded-full border text-xs font-semibold transition-colors cursor-pointer ${
              snapshot.pendingReviewCount > 0
                ? "bg-[#C7F33C]/10 border-[#C7F33C] text-[#C7F33C] hover:bg-[#C7F33C]/20"
                : "bg-[#252728] border-[#3A3B3C] text-slate-300 hover:text-white hover:bg-[#3A3B3C]"
            }`}
            title="AI Review Queue — Review importer records from AI Research & Cron"
          >
            <Sparkles className="w-3.5 h-3.5 shrink-0" />
            <span>AI Review</span>
            {snapshot.pendingReviewCount > 0 && (
              <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-[#C7F33C] text-black text-[10px] font-bold inline-flex items-center justify-center tabular-nums">
                {snapshot.pendingReviewCount}
              </span>
            )}
          </button>
        </div>
        <div className="w-full flex-1 min-h-0 flex flex-col md:flex-row gap-6 items-stretch overflow-hidden">
          {/* LEFT: 2-Group Filter Sidebar (Top = CATEGORY / Bottom = COUNTRY) */}
          <PlanFilterSidebar
            selectedHsCodes={filters.hsCodes}
            onSelectHsCodes={(hsCodes) => applyFilters({ ...filters, hsCodes })}
            categorySkuCounts={categorySkuCounts}
            selectedCountries={filters.countries}
            onSelectCountries={(countries) => applyFilters({ ...filters, countries })}
            countries={snapshot.countries}
          />

          {/* RIGHT: Clean Single Country Table (Click any country -> 650px CountryDetailDrawer) */}
          <PlanTableList
            country={primaryCountry}
            selectedCountries={filters.countries}
            activeCountryDrawerCode={selectedCountryDrawerCode}
            countryConfig={snapshot.selectedCountryConfig}
            hsCode={primaryHsCode}
            selectedHsCodes={filters.hsCodes}
            countries={snapshot.countries}
            importers={snapshot.importers}
            listings={snapshot.listings}
            activeFilterCount={activeFilterCount}
            isLoading={isLoading}
            isScanning={isScanning}
            isFetchingImporters={isFetchingImporters}
            blApiConfigured={snapshot.apiStatus.blApi.configured}
            ukConfigured={snapshot.apiStatus.ukCompaniesHouse.configured}
            apifyConfigured={snapshot.apiStatus.apify.configured}
            searchApiConfigured={snapshot.apiStatus.searchApi.configured}
            onOpenCountryDetail={(code) => {
              setSelectedImporterId(null);
              setSelectedCountryDrawerCode(code);
            }}
            onFetchSource={handleFetchImporterSource}
            onUploadBlCsv={handleUploadBlCsvFromMenu}
            onScanNow={handleScanPlatform}
            onOpenSettingsDrawer={() => {
              setHasOpenedFilterDrawer(true);
              setFilterDrawerSession((n) => n + 1);
              setIsFilterDrawerOpen(true);
            }}
            onOpenBriefModal={(overrideCode?: string) => {
              setBriefCountryOverride(overrideCode || selectedCountryDrawerCode || null);
              setHasOpenedBrief(true);
              setIsBriefOpen(true);
            }}
          />
        </div>
      </div>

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
          onOpenApiConfigModal={() => {
            setHasOpenedApiConfig(true);
            setIsApiConfigOpen(true);
          }}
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
          searchApiConfigured={snapshot.apiStatus.searchApi.configured}
          ukConfigured={snapshot.apiStatus.ukCompaniesHouse.configured}
          onClose={() => {
            if (!selectedImporterId) {
              setSelectedCountryDrawerCode(null);
            }
          }}
          onSelectImporter={(imp) => {
            setHasOpenedImporter(true);
            setSelectedImporterId(imp.id);
          }}
          onPushToCrm={handlePushToCrm}
          onFetchSource={handleFetchImporterSource}
          onAutoEnrichCountry={handleAutoEnrichCountry}
          onScanNow={handleScanPlatform}
          onOpenBriefModal={(code) => {
            setBriefCountryOverride(code);
            setHasOpenedBrief(true);
            setIsBriefOpen(true);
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
          onClose={() => setSelectedImporterId(null)}
          onEnrich={handleEnrichImporter}
          onAnalyze={handleAnalyzeImporter}
          onPushToCrm={handlePushToCrm}
          onQueueDeepResearch={handleQueueDeepResearch}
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

      {hasOpenedReviewQueue && (
        <AiReviewQueueDrawer
          isOpen={isReviewQueueOpen}
          onClose={() => setIsReviewQueueOpen(false)}
          pendingReviewCount={snapshot.pendingReviewCount}
          onSelectEntity={(entityId) => {
            setIsReviewQueueOpen(false);
            const foundInSnapshot = snapshot.importers.some((i) => i.id === entityId);
            if (!foundInSnapshot && filters.countries.length > 0) {
              applyFilters({ ...filters, countries: [] });
            }
            setHasOpenedImporter(true);
            setSelectedImporterId(entityId);
          }}
          onReviewed={async () => {
            router.refresh();
            await fetchSnapshot(filters);
          }}
        />
      )}

      {hasOpenedApiConfig && (
        <ApiConfigModal
          isOpen={isApiConfigOpen}
          onClose={() => setIsApiConfigOpen(false)}
          initialApiStatus={snapshot.apiStatus}
          onConfigUpdated={async () => {
            await fetchSnapshot(filters);
          }}
        />
      )}
    </WorkspaceLayout>
  );
}
