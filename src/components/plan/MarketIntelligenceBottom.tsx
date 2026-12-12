"use client";

import React from "react";
import type { MarketPlatform } from "@/lib/plan/constants";
import type { ExportPlanSnapshot } from "@/lib/plan/plan-snapshot";
import { MarketCompanyTable } from "./MarketCompanyTable";
import { MarketThaiProductsTable } from "./MarketThaiProductsTable";

type ImporterRow = ExportPlanSnapshot["importers"][number];

interface MarketIntelligenceBottomProps {
  importers: ImporterRow[];
  listings: ExportPlanSnapshot["listings"];
  selectedCountryCode: string | null;
  selectedCountryName: string | null;
  activeImporterId: string | null;
  hoveredImporterId: string | null;
  trackedEntityIds?: ReadonlySet<string>;
  copiedFindPrompt: boolean;
  isLoading: boolean;
  isScanning: boolean;
  searchApiConfigured: boolean;
  onSelectImporter: (importer: ImporterRow) => void;
  onOpenImporterById: (importerId: string) => void;
  onHoverImporter: (importerId: string | null) => void;
  onTrackEntity?: (entityId: string) => Promise<void>;
  onOpenCountryInsights: (countryCode: string) => void;
  onFindImportersAi: () => void;
  onScanPlatform: (
    platform: Exclude<MarketPlatform, "ALL">,
    options?: { countryCode?: string; mode?: "category" | "thai_footprint" }
  ) => Promise<void>;
  onOpenAddCompany: () => void;
}

/**
 * Unified Market Intelligence bottom pane:
 * Pure borderless 2-column split (Companies | Thai Products & All Products).
 * Country-scoped Find Importers & Scan Online Products live cleanly inside
 * each table header; global tools (B/L CSV, API Keys, Gmail) live in Manage.
 */
export const MarketIntelligenceBottom = React.memo(
  function MarketIntelligenceBottom({
    importers,
    listings,
    selectedCountryCode,
    selectedCountryName,
    activeImporterId,
    hoveredImporterId,
    trackedEntityIds,
    copiedFindPrompt,
    isLoading,
    isScanning,
    searchApiConfigured,
    onSelectImporter,
    onOpenImporterById,
    onHoverImporter,
    onTrackEntity,
    onOpenCountryInsights,
    onFindImportersAi,
    onScanPlatform,
    onOpenAddCompany,
  }: MarketIntelligenceBottomProps) {
    return (
      <section
        aria-label="Market intelligence split view"
        className="flex-1 min-h-0 flex flex-col overflow-hidden select-none pt-1"
      >
        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-2 gap-6 overflow-hidden">
          <MarketCompanyTable
            importers={importers}
            selectedCountryCode={selectedCountryCode}
            selectedCountryName={selectedCountryName}
            activeImporterId={activeImporterId}
            hoveredImporterId={hoveredImporterId}
            trackedEntityIds={trackedEntityIds}
            isLoading={isLoading}
            onSelectImporter={onSelectImporter}
            onHoverImporter={onHoverImporter}
            onTrackEntity={onTrackEntity}
            onFindImportersAi={onFindImportersAi}
            copiedFindPrompt={copiedFindPrompt}
            onOpenAddCompany={onOpenAddCompany}
          />

          <MarketThaiProductsTable
            listings={listings}
            selectedCountryCode={selectedCountryCode}
            selectedCountryName={selectedCountryName}
            isLoading={isLoading}
            isScanning={isScanning}
            searchApiConfigured={searchApiConfigured}
            onScanPlatform={onScanPlatform}
            onOpenLinkedImporter={onOpenImporterById}
            onOpenCountryInsights={onOpenCountryInsights}
          />
        </div>
      </section>
    );
  }
);
