"use client";

import React from "react";
import {
  Check,
  ExternalLink,
  KeyRound,
  Plus,
  Ship,
  Sparkles,
  X,
} from "lucide-react";
import type { ExportPlanSnapshot } from "@/lib/plan/plan-snapshot";
import { getCountryDisplayName } from "@/lib/plan/constants";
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
  isAdmin: boolean;
  aiTargetCount: number;
  copiedFindPrompt: boolean;
  hasApiKeys: boolean;
  isLoading: boolean;
  onSelectImporter: (importer: ImporterRow) => void;
  onOpenImporterById: (importerId: string) => void;
  onHoverImporter: (importerId: string | null) => void;
  onTrackEntity?: (entityId: string) => Promise<void>;
  onClearCountryFilter: () => void;
  onOpenCountryInsights: (countryCode: string) => void;
  onFindImportersAi: () => void;
  onOpenAddCompany: () => void;
  onOpenBlCsv: () => void;
  onOpenApiKeys: () => void;
}

/**
 * Unified Market Intelligence bottom pane:
 * Quiet single action strip + borderless 2-column split (Companies | Thai Products).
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
    isAdmin,
    aiTargetCount,
    copiedFindPrompt,
    hasApiKeys,
    isLoading,
    onSelectImporter,
    onOpenImporterById,
    onHoverImporter,
    onTrackEntity,
    onClearCountryFilter,
    onOpenCountryInsights,
    onFindImportersAi,
    onOpenAddCompany,
    onOpenBlCsv,
    onOpenApiKeys,
  }: MarketIntelligenceBottomProps) {
    const findLabel = copiedFindPrompt
      ? "Prompt Copied"
      : selectedCountryCode
        ? `Find ${selectedCountryCode} Importers (AI)`
        : aiTargetCount > 0
          ? `Find Importers (AI · ${aiTargetCount})`
          : "Find Importers (AI)";

    return (
      <section
        aria-label="Market intelligence split view"
        className="flex-1 min-h-0 flex flex-col overflow-hidden select-none gap-1.5 pt-1"
      >
        {/* Quiet Compact Action Row (Zero bottom border) */}
        <div className="flex flex-wrap items-center justify-between gap-2 shrink-0 text-[11px]">
          <div className="flex items-center gap-2.5 min-w-0">
            {selectedCountryCode && (
              <>
                <button
                  type="button"
                  onClick={onClearCountryFilter}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 font-semibold cursor-pointer"
                  title="Clear country filter"
                >
                  <span>
                    {selectedCountryName ||
                      getCountryDisplayName(selectedCountryCode)}
                  </span>
                  <X className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={() => onOpenCountryInsights(selectedCountryCode)}
                  className="inline-flex items-center gap-1 font-semibold text-slate-400 hover:text-[#C7F33C] transition-colors cursor-pointer"
                  title="Open Country Insights & Executive Brief"
                >
                  <ExternalLink className="w-3 h-3" />
                  <span>Country Insights</span>
                </button>
              </>
            )}
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={onFindImportersAi}
              className={`inline-flex items-center gap-1 h-6 px-2.5 rounded-full font-semibold transition-colors cursor-pointer ${
                copiedFindPrompt
                  ? "bg-[#C7F33C]/15 text-[#C7F33C]"
                  : selectedCountryCode
                    ? "bg-[#C7F33C]/12 text-[#C7F33C] hover:bg-[#C7F33C] hover:text-black"
                    : "text-slate-300 hover:text-[#C7F33C]"
              }`}
              title={
                selectedCountryCode
                  ? `Copy AI importer discovery prompt for ${selectedCountryName || getCountryDisplayName(selectedCountryCode)} (auto-screened, zero manual review)`
                  : "Select a country on the map or list to discover new importers via AI"
              }
            >
              {copiedFindPrompt ? (
                <Check className="w-3 h-3" />
              ) : (
                <Sparkles className="w-3 h-3" />
              )}
              <span>{findLabel}</span>
            </button>

            <button
              type="button"
              onClick={onOpenBlCsv}
              className="inline-flex items-center gap-1 text-slate-400 hover:text-slate-100 font-medium cursor-pointer"
              title="Import Customs B/L CSV"
            >
              <Ship className="w-3.5 h-3.5" />
              <span>B/L CSV</span>
            </button>

            {isAdmin && (
              <button
                type="button"
                onClick={onOpenApiKeys}
                className="inline-flex items-center gap-1 text-slate-400 hover:text-slate-100 font-medium cursor-pointer"
                title={hasApiKeys ? "API keys configured" : "Configure API keys"}
              >
                <KeyRound className="w-3.5 h-3.5" />
                <span>API Keys</span>
              </button>
            )}

            <button
              type="button"
              onClick={onOpenAddCompany}
              className="inline-flex items-center gap-1 h-6 px-2.5 rounded-full bg-[#3A3B3C] hover:bg-[#C7F33C] text-slate-200 hover:text-black text-[11px] font-semibold transition-colors cursor-pointer"
            >
              <Plus className="w-3 h-3" />
              <span>Add Company</span>
            </button>
          </div>
        </div>

        {/* Side-by-Side Minimal Tables: Left = Companies, Right = Thai Products */}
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
            onOpenLinkedImporter={onOpenImporterById}
            onOpenCountryInsights={onOpenCountryInsights}
          />
        </div>
      </section>
    );
  }
);
