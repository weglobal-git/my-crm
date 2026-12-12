"use client";

import React, { useMemo, useState } from "react";
import {
  Building2,
  Check,
  Loader2,
  Plus,
  Search,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";
import type { ExportPlanSnapshot } from "@/lib/plan/plan-snapshot";
import { formatCompactCurrency } from "@/lib/plan/core/financial-profile";
import { getCountryDisplayName } from "@/lib/plan/constants";

type ImporterRow = ExportPlanSnapshot["importers"][number];
type CompanyFilterChip = "ALL" | "VERIFIED" | "UNTRACKED";

interface MarketCompanyTableProps {
  importers: ImporterRow[];
  selectedCountryCode: string | null;
  selectedCountryName: string | null;
  activeImporterId: string | null;
  hoveredImporterId: string | null;
  trackedEntityIds?: ReadonlySet<string>;
  isLoading: boolean;
  onSelectImporter: (importer: ImporterRow) => void;
  onHoverImporter: (importerId: string | null) => void;
  onTrackEntity?: (entityId: string) => Promise<void>;
  onFindImportersAi?: () => void;
  copiedFindPrompt?: boolean;
  onOpenAddCompany: () => void;
}

function getVerificationTag(status?: string): string | null {
  switch (status) {
    case "VERIFIED_GOV":
      return "Gov";
    case "VERIFIED_BL":
      return "B/L";
    case "HUMAN_VERIFIED":
      return "Verified";
    default:
      return null;
  }
}

/**
 * Minimal, borderless, compact left-hand Companies table.
 * - Zero horizontal dividers (no border-b / divide-y)
 * - Strictly uniform h-9 (36px) single-line rows
 * - Essentials only: Company + Signal (Fit / FDA / B/L) + hover-only "+" to track
 */
export const MarketCompanyTable = React.memo(function MarketCompanyTable({
  importers,
  selectedCountryCode,
  selectedCountryName,
  activeImporterId,
  hoveredImporterId,
  trackedEntityIds,
  isLoading,
  onSelectImporter,
  onHoverImporter,
  onTrackEntity,
  onFindImportersAi,
  copiedFindPrompt = false,
  onOpenAddCompany,
}: MarketCompanyTableProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [chip, setChip] = useState<CompanyFilterChip>("ALL");
  const [pendingTrackIds, setPendingTrackIds] = useState<Record<string, boolean>>(
    {}
  );

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return importers
      .filter((imp) => {
        if (
          selectedCountryCode &&
          imp.countryCode.toUpperCase() !== selectedCountryCode.toUpperCase()
        ) {
          return false;
        }
        if (chip === "VERIFIED") {
          if (
            imp.verificationStatus !== "VERIFIED_GOV" &&
            imp.verificationStatus !== "VERIFIED_BL" &&
            imp.verificationStatus !== "HUMAN_VERIFIED"
          ) {
            return false;
          }
        } else if (chip === "UNTRACKED") {
          if (trackedEntityIds?.has(imp.id)) return false;
        }

        if (q) {
          const hay = [
            imp.companyName,
            imp.countryCode,
            imp.address,
            ...(imp.brandsOrProducts || []),
          ]
            .filter(Boolean)
            .join(" ")
            .toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const aVer =
          a.verificationStatus === "VERIFIED_GOV" ||
          a.verificationStatus === "VERIFIED_BL"
            ? 1
            : 0;
        const bVer =
          b.verificationStatus === "VERIFIED_GOV" ||
          b.verificationStatus === "VERIFIED_BL"
            ? 1
            : 0;
        if (aVer !== bVer) return bVer - aVer;
        return (b.fitScore || 0) - (a.fitScore || 0);
      });
  }, [importers, selectedCountryCode, chip, trackedEntityIds, searchQuery]);

  const handleQuickTrack = async (
    e: React.MouseEvent,
    entityId: string
  ) => {
    e.stopPropagation();
    if (!onTrackEntity || pendingTrackIds[entityId]) return;
    setPendingTrackIds((prev) => ({ ...prev, [entityId]: true }));
    try {
      await onTrackEntity(entityId);
    } finally {
      setPendingTrackIds((prev) => {
        const next = { ...prev };
        delete next[entityId];
        return next;
      });
    }
  };

  return (
    <div className="flex flex-col min-w-0 min-h-0 flex-1 overflow-hidden">
      {/* Compact Header (No bottom border) */}
      <div className="flex items-center justify-between gap-2 pb-1.5 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-300">
            Companies
          </span>
          <span className="text-[11px] text-slate-500 tabular-nums">
            {filtered.length}
          </span>

          <div className="flex items-center gap-2 text-[11px] ml-1">
            {(
              [
                { id: "ALL", label: "All" },
                { id: "VERIFIED", label: "Verified" },
                { id: "UNTRACKED", label: "New" },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setChip(item.id)}
                className={`transition-colors cursor-pointer ${
                  chip === item.id
                    ? "font-semibold text-slate-100"
                    : "text-slate-500 hover:text-slate-300"
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        {/* Quiet Inline Search + Country-Scoped Find Importers Button (Red Circle) */}
        <div className="flex items-center gap-2 shrink-0">
          <div className="flex items-center gap-1 px-1 py-0.5 w-32 sm:w-36 shrink-0">
            <Search className="w-3 h-3 text-slate-500 shrink-0" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter..."
              className="w-full bg-transparent text-[11px] text-slate-200 placeholder-slate-500 outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                className="text-slate-500 hover:text-slate-200 cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>

          {selectedCountryCode && onFindImportersAi && (
            <button
              type="button"
              onClick={onFindImportersAi}
              className={`inline-flex items-center gap-1 h-6 px-2.5 rounded-full text-[11px] font-semibold transition-colors cursor-pointer shrink-0 ${
                copiedFindPrompt
                  ? "bg-[#C7F33C] text-black"
                  : "bg-[#C7F33C]/12 text-[#C7F33C] hover:bg-[#C7F33C] hover:text-black"
              }`}
              title={`Copy AI importer discovery prompt for ${
                selectedCountryName || getCountryDisplayName(selectedCountryCode)
              }`}
            >
              {copiedFindPrompt ? (
                <Check className="w-3 h-3 shrink-0" />
              ) : (
                <Sparkles className="w-3 h-3 shrink-0" />
              )}
              <span>
                {copiedFindPrompt
                  ? "Copied"
                  : `Find ${selectedCountryCode} Importers`}
              </span>
            </button>
          )}
        </div>
      </div>

      {/* Scrollable Borderless Uniform Rows (h-9 = 36px each, zero dividers) */}
      <div className="flex-1 min-h-0 overflow-y-auto hide-scrollbar space-y-0.5">
        {isLoading ? (
          Array.from({ length: 7 }).map((_, idx) => (
            <div
              key={idx}
              className="flex items-center justify-between gap-3 h-9 px-2 animate-pulse"
            >
              <div className="h-3 w-48 rounded bg-[#3A3B3C]" />
              <div className="h-3 w-16 rounded bg-[#3A3B3C]/70" />
            </div>
          ))
        ) : filtered.length === 0 ? (
          <div className="py-10 text-center space-y-2">
            <Building2 className="w-5 h-5 text-slate-600 mx-auto" />
            <p className="text-xs text-slate-500">
              {selectedCountryCode
                ? `No companies in ${
                    selectedCountryName || getCountryDisplayName(selectedCountryCode)
                  } yet.`
                : "No companies match."}
            </p>
            <div className="flex items-center justify-center gap-3 pt-1">
              {selectedCountryCode && onFindImportersAi && (
                <button
                  type="button"
                  onClick={onFindImportersAi}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#C7F33C]/12 hover:bg-[#C7F33C] text-[#C7F33C] hover:text-black text-[11px] font-semibold transition-colors cursor-pointer"
                >
                  {copiedFindPrompt ? (
                    <Check className="w-3 h-3" />
                  ) : (
                    <Sparkles className="w-3 h-3" />
                  )}
                  <span>
                    {copiedFindPrompt
                      ? "Prompt Copied"
                      : `Find ${selectedCountryCode} Importers (AI)`}
                  </span>
                </button>
              )}
              <button
                type="button"
                onClick={onOpenAddCompany}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-300 hover:text-[#C7F33C] cursor-pointer"
              >
                <Plus className="w-3 h-3" />
                <span>Add Company</span>
              </button>
            </div>
          </div>
        ) : (
          filtered.map((imp) => {
            const isSelected = activeImporterId === imp.id;
            const isHovered = hoveredImporterId === imp.id;
            const isTracked = Boolean(trackedEntityIds?.has(imp.id));
            const isPending = Boolean(pendingTrackIds[imp.id]);
            const verTag = getVerificationTag(imp.verificationStatus);
            const fdaCount = imp.totalFdaSkus || 0;
            const blCount = imp.totalBlShipments24m || 0;
            const revUsd = imp.financialProfile?.auditedRevenueUsd ?? null;
            const capLocal = imp.financialProfile?.paidUpCapitalLocal ?? null;
            const capCurrency =
              imp.financialProfile?.paidUpCapitalCurrency || "USD";

            return (
              <div
                key={imp.id}
                onClick={() => onSelectImporter(imp)}
                onMouseEnter={() => onHoverImporter(imp.id)}
                onMouseLeave={() => onHoverImporter(null)}
                className={`group flex items-center justify-between gap-3 h-9 px-2 rounded-lg transition-colors cursor-pointer [content-visibility:auto] [contain-intrinsic-size:auto_36px] ${
                  isSelected
                    ? "bg-[#C7F33C]/[0.10]"
                    : isHovered
                      ? "bg-[#3A3B3C]/45"
                      : "hover:bg-[#3A3B3C]/35"
                }`}
              >
                {/* Left: Calm Monochrome Country Code + Company Name + Subtle Verification */}
                <div className="flex items-center gap-2 min-w-0 flex-1">
                  {!selectedCountryCode && (
                    <span className="text-[10px] font-medium text-slate-500 shrink-0 tabular-nums w-5">
                      {imp.countryCode}
                    </span>
                  )}
                  <span
                    className="text-[13px] text-slate-200 truncate"
                    title={imp.companyName}
                  >
                    {imp.companyName}
                  </span>
                  {verTag && (
                    <span className="text-[10px] text-slate-500 shrink-0">
                      {verTag}
                    </span>
                  )}
                </div>

                {/* Right: Quiet Neutral Signal + Hover-Only "+" Track Button */}
                <div className="flex items-center gap-2.5 shrink-0 tabular-nums text-[11px]">
                  {revUsd !== null && revUsd > 0 ? (
                    <span
                      className="font-semibold text-[#C7F33C]"
                      title={`Audited Annual Revenue (${imp.financialProfile?.revenueFiscalYear ? `FY${imp.financialProfile.revenueFiscalYear} · ` : ""}${imp.financialProfile?.financialSource || "Official"})`}
                    >
                      {formatCompactCurrency(revUsd, "USD")}
                    </span>
                  ) : capLocal !== null && capLocal > 0 ? (
                    <span
                      className="text-slate-400"
                      title="Verified Paid-Up Capital"
                    >
                      Cap {formatCompactCurrency(capLocal, capCurrency)}
                    </span>
                  ) : null}
                  {fdaCount > 0 && (
                    <span
                      className="inline-flex items-center gap-0.5 text-slate-400"
                      title={`${fdaCount} Active FDA SKUs`}
                    >
                      <ShieldCheck className="w-3 h-3 text-slate-500" />
                      {fdaCount}
                    </span>
                  )}
                  {blCount > 0 && (
                    <span
                      className="text-slate-400"
                      title={`${blCount} B/L shipments (24m)`}
                    >
                      {blCount} B/L
                    </span>
                  )}
                  <span className="font-medium text-slate-400 w-10 text-right">
                    Fit {imp.fitScore}
                  </span>

                  {/* Fixed-width Track Action Slot: subtle check if tracked, hover "+" if untracked */}
                  <div className="w-6 flex items-center justify-center shrink-0">
                    {isTracked ? (
                      <span
                        title="Tracked on Progress Tracking board"
                        className="text-[#C7F33C]"
                      >
                        <Check className="w-3.5 h-3.5" />
                      </span>
                    ) : onTrackEntity ? (
                      <button
                        type="button"
                        disabled={isPending}
                        onClick={(e) => void handleQuickTrack(e, imp.id)}
                        title="Add to Progress Tracking"
                        aria-label={`Track ${imp.companyName}`}
                        className={`w-6 h-6 rounded-full bg-[#3A3B3C] hover:bg-[#C7F33C] text-slate-300 hover:text-black flex items-center justify-center transition-all cursor-pointer ${
                          isPending
                            ? "opacity-100"
                            : "opacity-0 group-hover:opacity-100 focus:opacity-100"
                        }`}
                      >
                        {isPending ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <Plus className="w-3.5 h-3.5" />
                        )}
                      </button>
                    ) : null}
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
});
