"use client";

import React, { useCallback, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { Loader2 } from "lucide-react";
import { WorkspaceLayout } from "@/components/layout/WorkspaceLayout";
import { useDialog } from "@/providers/DialogProvider";
import { usePermissions } from "@/providers/PermissionProvider";
import type { ExportPlanSnapshot } from "@/lib/plan/plan-snapshot";
import type { ExportTrackingSnapshot } from "@/lib/plan/core/tracking-types";
import { PlanProgressTrackingView } from "./tracking/PlanProgressTrackingView";

const loadExportPlanView = () =>
  import("./ExportPlanView").then((m) => m.ExportPlanView);

const ExportPlanView = dynamic(loadExportPlanView, {
  ssr: false,
  loading: () => (
    <div className="flex-1 flex items-center justify-center gap-2 text-xs text-slate-400">
      <Loader2 className="w-4 h-4 animate-spin text-[#C7F33C]" />
      <span>Loading Market Intelligence...</span>
    </div>
  ),
});

const AddImporterModal = dynamic(
  () => import("./AddImporterModal").then((m) => m.AddImporterModal),
  { ssr: false }
);

export type PlanWorkspaceMode = "tracking" | "markets";

interface PlanWorkspaceShellProps {
  initialMode: PlanWorkspaceMode;
  initialSnapshot: ExportPlanSnapshot;
  initialTracking: ExportTrackingSnapshot;
}

export function PlanWorkspaceShell({
  initialMode,
  initialSnapshot,
  initialTracking,
}: PlanWorkspaceShellProps) {
  const { toast } = useDialog();
  const { isAdmin } = usePermissions();
  const [mode, setMode] = useState<PlanWorkspaceMode>(initialMode);
  const [planSnapshot, setPlanSnapshot] =
    useState<ExportPlanSnapshot>(initialSnapshot);
  const [trackingSnapshot, setTrackingSnapshot] =
    useState<ExportTrackingSnapshot>(initialTracking);

  const [marketsInitialCountry, setMarketsInitialCountry] = useState<
    string | null
  >(null);
  const [countryInsightsRequest, setCountryInsightsRequest] = useState<{
    code: string;
    seq: number;
  } | null>(null);
  const [marketsInitialImporterId, setMarketsInitialImporterId] = useState<
    string | null
  >(null);
  const [hoveredMarketImporterId, setHoveredMarketImporterId] = useState<
    string | null
  >(null);
  const [selectedMarketImporterId, setSelectedMarketImporterId] = useState<
    string | null
  >(null);
  const [selectedHsCode, setSelectedHsCode] = useState<string>(
    initialSnapshot.filters.hsCodes?.[0] || "ALL"
  );
  const [selectedCountryCode, setSelectedCountryCode] = useState<string | null>(
    initialSnapshot.filters.countries?.[0] || null
  );

  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [hasOpenedAddModal, setHasOpenedAddModal] = useState(false);
  const [addModalCountryCode, setAddModalCountryCode] = useState<string | null>(
    null
  );

  const trackedEntityIds = useMemo(
    () =>
      new Set(
        trackingSnapshot.cards
          .filter((c) => c.trackingStage !== "DROPPED")
          .map((c) => c.id)
      ),
    [trackingSnapshot.cards]
  );

  const switchMode = useCallback((nextMode: PlanWorkspaceMode) => {
    setMode(nextMode);
    if (typeof window !== "undefined") {
      const qs = new URLSearchParams(window.location.search);
      if (nextMode === "tracking") {
        qs.delete("view");
      } else {
        qs.set("view", "markets");
      }
      const qStr = qs.toString();
      window.history.pushState(null, "", `/radar${qStr ? `?${qStr}` : ""}`);
    }
  }, []);

  const preloadMarketsChunk = useCallback(() => {
    void loadExportPlanView();
  }, []);

  const refreshTrackingSnapshot = useCallback(async () => {
    const res = await fetch(
      `/api/plan/tracking?year=${encodeURIComponent(String(trackingSnapshot.targetYear))}`,
      { cache: "no-store" }
    );
    if (res.ok) {
      const next = (await res.json()) as ExportTrackingSnapshot;
      setTrackingSnapshot(next);
    }
  }, [trackingSnapshot.targetYear]);

  const refreshPlanSnapshot = useCallback(async () => {
    const res = await fetch("/api/plan/snapshot", { cache: "no-store" });
    if (res.ok) {
      const next = (await res.json()) as ExportPlanSnapshot;
      setPlanSnapshot(next);
    }
  }, []);

  const handleTrackEntity = useCallback(
    async (entityId: string) => {
      const res = await fetch("/api/plan/tracking", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ entityId }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast({
          title: "Track Failed",
          description:
            data.error || "Unable to add company to Progress Tracking",
          type: "error",
        });
        return;
      }
      toast({
        title: "Added to Progress Tracking",
        description: "Company added to Sent Email stage.",
        type: "success",
      });
      await refreshTrackingSnapshot();
    },
    [toast, refreshTrackingSnapshot]
  );

  const handleOpenCountryInsights = useCallback(
    (countryCode: string) => {
      setSelectedCountryCode(countryCode);
      setMarketsInitialCountry(countryCode);
      setMarketsInitialImporterId(null);
      setCountryInsightsRequest((prev) => ({
        code: countryCode,
        seq: (prev?.seq ?? 0) + 1,
      }));
      if (mode !== "markets") {
        switchMode("markets");
      }
    },
    [mode, switchMode]
  );

  const unreadReplies = trackingSnapshot.annualTotals.totalUnreadReplies;

  return (
    <WorkspaceLayout scrollMode="hidden">
      <div className="flex flex-col h-full bg-[#252728] overflow-hidden">
        {/* Unified Workspace: Pipeline-Style Top Pill Bar + Shared Map + Bottom Workspace */}
        <PlanProgressTrackingView
          mode={mode}
          isAdmin={isAdmin}
          unreadRepliesCount={unreadReplies}
          onSwitchMode={(nextMode) => {
            if (nextMode === "markets") {
              setMarketsInitialCountry(null);
              setMarketsInitialImporterId(null);
            }
            switchMode(nextMode);
          }}
          onHoverMarketsTab={preloadMarketsChunk}
          selectedHsCode={selectedHsCode}
          onChangeHsCode={setSelectedHsCode}
          selectedCountryCode={selectedCountryCode}
          onSelectCountryCode={setSelectedCountryCode}
          initialTracking={trackingSnapshot}
          planSnapshot={planSnapshot}
          hoveredMarketImporterId={hoveredMarketImporterId}
          selectedMarketImporterId={selectedMarketImporterId}
          onSelectMarketPin={(id) => setSelectedMarketImporterId(id)}
          onHoverMarketPin={setHoveredMarketImporterId}
          onTrackingChanged={setTrackingSnapshot}
          onRefreshPlanSnapshot={refreshPlanSnapshot}
          onSwitchToMarkets={(countryCode) => {
            setMarketsInitialImporterId(null);
            setMarketsInitialCountry(null);
            if (countryCode) setSelectedCountryCode(countryCode);
            switchMode("markets");
          }}
          onOpenCountryInsights={handleOpenCountryInsights}
          onOpenAddCompany={(countryCode) => {
            setAddModalCountryCode(countryCode || null);
            setHasOpenedAddModal(true);
            setIsAddModalOpen(true);
          }}
          onOpenFullImporterProfile={(entityId) => {
            setMarketsInitialCountry(null);
            setMarketsInitialImporterId(entityId);
            setSelectedMarketImporterId(entityId);
            switchMode("markets");
          }}
          marketContent={
            mode === "markets" ? (
              <ExportPlanView
                initialSnapshot={planSnapshot}
                embedded
                externalHsCode={selectedHsCode}
                externalCountryCode={selectedCountryCode}
                externalHoveredImporterId={hoveredMarketImporterId}
                externalSelectedImporterId={selectedMarketImporterId}
                onExternalHoverImporter={setHoveredMarketImporterId}
                onExternalSelectImporter={setSelectedMarketImporterId}
                externalCountryInsightsRequest={countryInsightsRequest}
                onSnapshotChanged={setPlanSnapshot}
                initialCountryDrawerCode={marketsInitialCountry}
                initialImporterId={marketsInitialImporterId}
                trackedEntityIds={trackedEntityIds}
                onTrackEntity={handleTrackEntity}
              />
            ) : null
          }
        />
      </div>

      {hasOpenedAddModal && (
        <AddImporterModal
          isOpen={isAddModalOpen}
          defaultCountryCode={addModalCountryCode}
          countries={planSnapshot.countries}
          aiTargetCountries={planSnapshot.aiTargetCountries ?? []}
          onClose={() => setIsAddModalOpen(false)}
          onSuccess={async (res) => {
            if (res.addedToTracking) {
              await refreshTrackingSnapshot();
            }
            await refreshPlanSnapshot();
          }}
          onOpenCompany={(entityId, countryCode) => {
            setIsAddModalOpen(false);
            setSelectedCountryCode(countryCode);
            setMarketsInitialCountry(countryCode);
            setMarketsInitialImporterId(entityId);
            setSelectedMarketImporterId(entityId);
            switchMode("markets");
          }}
        />
      )}
    </WorkspaceLayout>
  );
}
