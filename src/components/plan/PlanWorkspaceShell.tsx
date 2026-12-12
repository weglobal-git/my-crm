"use client";

import React, { useCallback, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { Loader2 } from "lucide-react";
import { WorkspaceLayout } from "@/components/layout/WorkspaceLayout";
import { useDialog } from "@/providers/DialogProvider";
import type { ExportPlanSnapshot } from "@/lib/plan/plan-snapshot";
import type { ExportTrackingSnapshot } from "@/lib/plan/core/tracking-types";

const PlanProgressTrackingView = dynamic(
  () =>
    import("./tracking/PlanProgressTrackingView").then(
      (m) => m.PlanProgressTrackingView
    ),
  {
    ssr: false,
    loading: () => (
      <div className="flex-1 flex items-center justify-center gap-2 text-xs text-slate-400">
        <Loader2 className="w-4 h-4 animate-spin text-[#C7F33C]" />
        <span>Loading Progress Tracking...</span>
      </div>
    ),
  }
);

const ExportPlanView = dynamic(
  () => import("./ExportPlanView").then((m) => m.ExportPlanView),
  {
    ssr: false,
    loading: () => (
      <div className="flex-1 flex items-center justify-center gap-2 text-xs text-slate-400">
        <Loader2 className="w-4 h-4 animate-spin text-[#C7F33C]" />
        <span>Loading Market Intelligence...</span>
      </div>
    ),
  }
);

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
  const [mode, setMode] = useState<PlanWorkspaceMode>(initialMode);
  const [planSnapshot, setPlanSnapshot] = useState<ExportPlanSnapshot>(initialSnapshot);
  const [trackingSnapshot, setTrackingSnapshot] =
    useState<ExportTrackingSnapshot>(initialTracking);

  const [marketsInitialCountry, setMarketsInitialCountry] = useState<string | null>(null);
  const [marketsInitialImporterId, setMarketsInitialImporterId] = useState<string | null>(null);
  const [hoveredMarketImporterId, setHoveredMarketImporterId] = useState<string | null>(null);
  const [selectedMarketImporterId, setSelectedMarketImporterId] = useState<string | null>(null);
  const [selectedHsCode, setSelectedHsCode] = useState<string>(
    initialSnapshot.filters.hsCodes?.[0] || "ALL"
  );
  const [selectedCountryCode, setSelectedCountryCode] = useState<string | null>(
    initialSnapshot.filters.countries?.[0] || null
  );

  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [hasOpenedAddModal, setHasOpenedAddModal] = useState(false);
  const [addModalCountryCode, setAddModalCountryCode] = useState<string | null>(null);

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
          description: data.error || "Unable to add company to Progress Tracking",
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

  const activeTrackedCount = trackingSnapshot.annualTotals.totalTracked;
  const unreadReplies = trackingSnapshot.annualTotals.totalUnreadReplies;

  return (
    <WorkspaceLayout scrollMode="hidden">
      <div className="flex flex-col h-full bg-[#252728] overflow-hidden">
        {/* Unified Workspace: Single-Row Top Tabs/Controls + Shared Map + Bottom Workspace */}
        <PlanProgressTrackingView
          mode={mode}
          activeTrackedCount={activeTrackedCount}
          marketCount={planSnapshot.importers.length}
          unreadRepliesCount={unreadReplies}
          onSwitchMode={(nextMode) => {
            if (nextMode === "markets") {
              setMarketsInitialCountry(null);
              setMarketsInitialImporterId(null);
            }
            switchMode(nextMode);
          }}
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
          onSwitchToMarkets={(countryCode) => {
            setMarketsInitialImporterId(null);
            setMarketsInitialCountry(null);
            if (countryCode) setSelectedCountryCode(countryCode);
            switchMode("markets");
          }}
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
            <ExportPlanView
              initialSnapshot={planSnapshot}
              embedded
              externalHsCode={selectedHsCode}
              externalCountryCode={selectedCountryCode}
              externalHoveredImporterId={hoveredMarketImporterId}
              externalSelectedImporterId={selectedMarketImporterId}
              onExternalHoverImporter={setHoveredMarketImporterId}
              onExternalSelectImporter={setSelectedMarketImporterId}
              onClearExternalCountryFilter={() => setSelectedCountryCode(null)}
              onSnapshotChanged={setPlanSnapshot}
              initialCountryDrawerCode={marketsInitialCountry}
              initialImporterId={marketsInitialImporterId}
              trackedEntityIds={trackedEntityIds}
              onTrackEntity={handleTrackEntity}
            />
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
            if (res.entityId) {
              await handleTrackEntity(res.entityId);
            }
            await refreshPlanSnapshot();
          }}
          onOpenCompany={(entityId) => {
            setIsAddModalOpen(false);
            void handleTrackEntity(entityId);
          }}
        />
      )}
    </WorkspaceLayout>
  );
}
