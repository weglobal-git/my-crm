"use client";

import React, { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import {
  ExternalLink,
  Loader2,
  RefreshCw,
  Search,
  Table2,
  X,
} from "lucide-react";
import type { ExportPlanSnapshot } from "@/lib/plan/plan-snapshot";
import {
  buildCountryMasterMatrixRows,
  DECISION_META,
  FINANCIAL_TIER_META,
  formatMocPeriodLabel,
  MATRIX_UI_COPY,
  type CountryActionDecision,
  type FreeGovSyncTargetId,
} from "@/lib/plan/core/country-data-matrix";

interface CountryDataMatrixModalProps {
  isOpen: boolean;
  onClose: () => void;
  countries: ExportPlanSnapshot["countries"];
  period: ExportPlanSnapshot["period"];
  syncingGovTarget: string | null;
  onSyncGovTarget: (target: FreeGovSyncTargetId) => Promise<void>;
}

type ScopeMode = "TOP30" | "ALL";
type DecisionFilter = "ALL" | CountryActionDecision | "HAS_FINANCIALS";

function formatCompactThbMillions(val: number): string {
  if (!Number.isFinite(val) || val <= 0) return "-";
  const millions = val / 1e6;
  if (millions >= 10) {
    return `฿${Math.round(millions).toLocaleString("en-US")}M`;
  }
  return `฿${millions.toFixed(1)}M`;
}

/**
 * Clean, plain-Thai decision matrix modal showing for every export market:
 * 1) Should we build/connect more, or is it done / not needed?
 * 2) How to discover importers
 * 3) How to check official company financials (Free Gov API vs Pay-Per-PDF vs Closed)
 */
export function CountryDataMatrixModal({
  isOpen,
  onClose,
  countries,
  period,
  syncingGovTarget,
  onSyncGovTarget,
}: CountryDataMatrixModalProps) {
  const [scope, setScope] = useState<ScopeMode>("TOP30");
  const [decisionFilter, setDecisionFilter] = useState<DecisionFilter>("ALL");
  const [search, setSearch] = useState("");

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [isOpen, onClose]);

  const allRows = useMemo(
    () => buildCountryMasterMatrixRows(countries, period.month),
    [countries, period.month]
  );

  const scopedRows = useMemo(
    () => (scope === "TOP30" ? allRows.filter((r) => r.isTop30) : allRows),
    [allRows, scope]
  );

  const counts = useMemo(() => {
    let buildFree = 0;
    let done = 0;
    let useBlAi = 0;
    let skip = 0;
    let hasFinancials = 0;
    let coveredInDb = 0;
    for (const r of scopedRows) {
      if (r.profile.decision === "BUILD_FREE_API") buildFree++;
      else if (r.profile.decision === "DONE_CONNECTED") done++;
      else if (r.profile.decision === "USE_BL_AND_AI") useBlAi++;
      else skip++;

      if (r.profile.financialAccessTier !== "RESTRICTED_PRIVATE") {
        hasFinancials++;
      }
      if (r.importerLeadsCount > 0) coveredInDb++;
    }
    return { buildFree, done, useBlAi, skip, hasFinancials, coveredInDb };
  }, [scopedRows]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return scopedRows.filter((r) => {
      if (
        decisionFilter === "HAS_FINANCIALS" &&
        r.profile.financialAccessTier === "RESTRICTED_PRIVATE"
      ) {
        return false;
      }
      if (
        decisionFilter !== "ALL" &&
        decisionFilter !== "HAS_FINANCIALS" &&
        r.profile.decision !== decisionFilter
      ) {
        return false;
      }
      if (!q) return true;
      const haystack = [
        `#${r.rank}`,
        r.countryCode,
        r.countryName,
        r.countryNameTh,
        r.profile.decisionNoteTh,
        r.profile.importerHowToTh,
        r.profile.financialHowToTh,
        r.profile.portalLabelTh || "",
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [scopedRows, decisionFilter, search]);

  if (!isOpen || typeof document === "undefined") return null;

  const periodLabel = formatMocPeriodLabel(period.year, period.month);

  return createPortal(
    <div
      className="fixed inset-0 z-[110] flex items-center justify-center bg-black/75 backdrop-blur-[2px] p-3 md:p-5"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Country Data Master Matrix"
        onClick={(e) => e.stopPropagation()}
        className="w-[96vw] max-w-[1440px] h-[90vh] bg-[#1C1C1D] border border-[#3A3B3C] rounded-2xl flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-[#3A3B3C] bg-[#212223] flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex flex-wrap items-center gap-2.5 min-w-0">
            <Table2 className="w-4 h-4 text-[#C7F33C] shrink-0" />
            <h2 className="text-sm font-semibold text-white">
              {MATRIX_UI_COPY.title}
            </h2>
            <span className="px-2.5 py-0.5 rounded-full bg-[#252728] border border-[#3A3B3C] text-[11px] font-medium text-slate-300">
              {periodLabel} · {MATRIX_UI_COPY.periodNineHs}
            </span>
            <span className="text-xs text-slate-400">
              {MATRIX_UI_COPY.inDbSummaryPrefix} {counts.coveredInDb}/
              {scopedRows.length} {MATRIX_UI_COPY.inDbSummarySuffix}
            </span>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1 h-7 px-3 rounded-lg text-slate-400 hover:text-white hover:bg-[#3A3B3C] text-xs transition-colors cursor-pointer"
            aria-label="Close matrix modal"
          >
            <X className="w-3.5 h-3.5" />
            <span>{MATRIX_UI_COPY.closeLabel}</span>
          </button>
        </div>

        {/* Decision Filter Bar */}
        <div className="px-5 py-2.5 border-b border-[#2E2F31] bg-[#1C1C1D] flex flex-wrap items-center justify-between gap-2.5 shrink-0">
          <div className="flex flex-wrap items-center gap-1.5">
            {/* Scope Toggle */}
            <div className="inline-flex items-center p-0.5 rounded-full bg-[#252728] border border-[#3A3B3C]">
              <button
                type="button"
                onClick={() => setScope("TOP30")}
                className={`h-6 px-3 rounded-full text-[11.5px] font-semibold transition-colors cursor-pointer ${
                  scope === "TOP30"
                    ? "bg-[#C7F33C] text-black"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                {MATRIX_UI_COPY.top30Tab}
              </button>
              <button
                type="button"
                onClick={() => setScope("ALL")}
                className={`h-6 px-3 rounded-full text-[11.5px] font-semibold transition-colors cursor-pointer ${
                  scope === "ALL"
                    ? "bg-[#C7F33C] text-black"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                {MATRIX_UI_COPY.allTabPrefix} ({allRows.length})
              </button>
            </div>

            {/* Action Decision Pills */}
            {(
              [
                {
                  id: "ALL",
                  label: `${MATRIX_UI_COPY.filterAll} (${scopedRows.length})`,
                },
                {
                  id: "BUILD_FREE_API",
                  label: `${MATRIX_UI_COPY.filterBuildFree} (${counts.buildFree})`,
                },
                {
                  id: "DONE_CONNECTED",
                  label: `${MATRIX_UI_COPY.filterDone} (${counts.done})`,
                },
                {
                  id: "USE_BL_AND_AI",
                  label: `${MATRIX_UI_COPY.filterUseBlAi} (${counts.useBlAi})`,
                },
                {
                  id: "SKIP_FOR_NOW",
                  label: `${MATRIX_UI_COPY.filterSkip} (${counts.skip})`,
                },
                {
                  id: "HAS_FINANCIALS",
                  label: `${MATRIX_UI_COPY.filterHasFinancials} (${counts.hasFinancials})`,
                },
              ] as const
            ).map((pill) => {
              const active = decisionFilter === pill.id;
              return (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => setDecisionFilter(pill.id)}
                  className={`h-7 px-2.5 rounded-full text-[11.5px] font-medium border transition-colors cursor-pointer ${
                    active
                      ? "bg-[#2A2C2E] border-[#C7F33C] text-[#C7F33C]"
                      : "bg-[#212223] border-[#333436] text-slate-400 hover:text-slate-200 hover:border-[#4E4F50]"
                  }`}
                >
                  {pill.label}
                </button>
              );
            })}
          </div>

          {/* Search */}
          <div className="relative w-full sm:w-64">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={MATRIX_UI_COPY.searchPlaceholder}
              className="w-full h-7 pl-8 pr-3 rounded-full bg-[#252728] border border-[#3A3B3C] focus:border-[#C7F33C] focus:outline-none text-xs text-slate-200 placeholder:text-slate-500"
            />
          </div>
        </div>

        {/* Clean 5-Column Plain-Thai Table */}
        <div className="flex-1 min-h-0 overflow-auto hide-scrollbar">
          <table className="w-full border-collapse text-left">
            <thead className="sticky top-0 z-10 bg-[#212223] border-b border-[#3A3B3C]">
              <tr className="text-[11.5px] font-semibold text-slate-300">
                <th className="py-2.5 pl-5 pr-2 w-10 text-right">
                  {MATRIX_UI_COPY.colRank}
                </th>
                <th className="py-2.5 px-3 w-56">
                  {MATRIX_UI_COPY.colCountry}
                </th>
                <th className="py-2.5 px-3 min-w-[260px]">
                  {MATRIX_UI_COPY.colDecision}
                </th>
                <th className="py-2.5 px-3 min-w-[260px]">
                  {MATRIX_UI_COPY.colImporter}
                </th>
                <th className="py-2.5 pl-3 pr-5 min-w-[300px]">
                  {MATRIX_UI_COPY.colFinancial}
                </th>
              </tr>
            </thead>
            <tbody>
              {filteredRows.length === 0 ? (
                <tr>
                  <td
                    colSpan={5}
                    className="py-12 text-center text-xs text-slate-500"
                  >
                    {MATRIX_UI_COPY.emptyState}
                  </td>
                </tr>
              ) : (
                filteredRows.map((row) => {
                  const decisionMeta = DECISION_META[row.profile.decision];
                  const finMeta =
                    FINANCIAL_TIER_META[row.profile.financialAccessTier];
                  const isSyncingThis =
                    syncingGovTarget === row.profile.syncTarget;

                  return (
                    <tr
                      key={row.countryCode}
                      className="border-b border-[#27282A] hover:bg-[#232426] transition-colors align-top"
                    >
                      {/* Rank */}
                      <td className="py-3 pl-5 pr-2 text-right font-mono text-xs text-slate-500 tabular-nums">
                        {row.rank}
                      </td>

                      {/* Country + Export Value + In DB */}
                      <td className="py-3 px-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[13px] font-semibold text-white">
                            {row.countryNameTh}
                          </span>
                          <span className="px-1.5 py-0.2 rounded bg-[#2A2C2E] text-[10px] font-mono text-slate-300">
                            {row.countryCode}
                          </span>
                          {row.crmWonYtdThb > 0 && (
                            <span className="px-1.5 py-0.2 rounded bg-[#242D16] border border-[#688523] text-[9.5px] font-semibold text-[#C7F33C]">
                              {MATRIX_UI_COPY.activeSalesBadge}
                            </span>
                          )}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] tabular-nums">
                          <span className="font-semibold text-slate-200">
                            {formatCompactThbMillions(row.thExportYtdThb)}
                          </span>
                          {row.avgMonthlyThb > 0 && (
                            <span className="text-slate-500">
                              (~{formatCompactThbMillions(row.avgMonthlyThb)}
                              {MATRIX_UI_COPY.perMonthSuffix})
                            </span>
                          )}
                          <span className="text-slate-600">·</span>
                          <span
                            className={`font-semibold ${
                              row.importerLeadsCount > 0
                                ? "text-[#C7F33C]"
                                : "text-slate-500"
                            }`}
                          >
                            {MATRIX_UI_COPY.colInDb} {row.importerLeadsCount}{" "}
                            {MATRIX_UI_COPY.companiesUnit}
                          </span>
                        </div>
                      </td>

                      {/* Hero Column: Should we build / do more? */}
                      <td className="py-3 px-3">
                        <div className="flex flex-wrap items-center gap-1.5 mb-1">
                          <span
                            className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border text-[11px] font-semibold ${decisionMeta.pillClass}`}
                          >
                            <span
                              className={`w-1.5 h-1.5 rounded-full ${decisionMeta.dotClass}`}
                            />
                            {decisionMeta.labelTh}
                          </span>
                        </div>
                        <p className="text-xs leading-relaxed text-slate-300">
                          {row.profile.decisionNoteTh}
                        </p>
                      </td>

                      {/* Importer Discovery */}
                      <td className="py-3 px-3">
                        <p className="text-xs leading-relaxed text-slate-200">
                          {row.profile.importerHowToTh}
                        </p>
                        {row.profile.syncTarget && (
                          <div className="mt-1.5">
                            <button
                              type="button"
                              disabled={Boolean(syncingGovTarget)}
                              onClick={() =>
                                row.profile.syncTarget &&
                                void onSyncGovTarget(row.profile.syncTarget)
                              }
                              className="inline-flex items-center gap-1.5 h-6 px-2.5 rounded-full bg-[#252728] border border-[#3A3B3C] hover:border-[#C7F33C] text-[11px] font-semibold text-slate-200 hover:text-[#C7F33C] disabled:opacity-40 cursor-pointer transition-colors"
                            >
                              {isSyncingThis ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : (
                                <RefreshCw className="w-3 h-3" />
                              )}
                              <span>{MATRIX_UI_COPY.syncButton}</span>
                            </button>
                          </div>
                        )}
                      </td>

                      {/* Financial Check */}
                      <td className="py-3 pl-3 pr-5">
                        <div className="flex flex-wrap items-center gap-1.5 mb-1">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-full border text-[10.5px] font-semibold ${finMeta.pillClass}`}
                          >
                            {finMeta.labelTh}
                          </span>
                          <span className="px-2 py-0.5 rounded-full bg-[#252728] border border-[#333436] text-[10.5px] font-medium text-slate-300">
                            {row.profile.financialCostLabelTh}
                          </span>
                          {row.profile.portalUrl && (
                            <a
                              href={row.profile.portalUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#252728] border border-[#3A3B3C] hover:border-[#C7F33C] text-[10.5px] font-medium text-slate-200 hover:text-[#C7F33C] transition-colors"
                            >
                              <span>
                                {row.profile.portalLabelTh ||
                                  MATRIX_UI_COPY.openPortalButton}
                              </span>
                              <ExternalLink className="w-2.5 h-2.5" />
                            </a>
                          )}
                        </div>
                        <p className="text-xs leading-relaxed text-slate-300">
                          {row.profile.financialHowToTh}
                        </p>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Plain-Thai Footer Tip */}
        <div className="px-5 py-2.5 border-t border-[#3A3B3C] bg-[#212223] flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400 shrink-0">
          <span>{MATRIX_UI_COPY.footerTip}</span>
          <span className="text-slate-500 shrink-0">
            {MATRIX_UI_COPY.footerShowingPrefix} {filteredRows.length}{" "}
            {MATRIX_UI_COPY.footerShowingOf} {scopedRows.length}{" "}
            {MATRIX_UI_COPY.footerCountriesUnit}
          </span>
        </div>
      </div>
    </div>,
    document.body
  );
}
