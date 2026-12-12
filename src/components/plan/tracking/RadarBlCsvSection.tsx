"use client";

import React, { useRef, useState } from "react";
import { Loader2, Ship, Upload } from "lucide-react";
import { useDialog } from "@/providers/DialogProvider";
import type { ExportPlanSnapshot } from "@/lib/plan/plan-snapshot";
import {
  BL_CSV_PROVIDER_OPTIONS,
  type BlCsvImportStatsDto,
  type BlCsvProviderId,
} from "../PlanFiltersDrawer";

interface RadarBlCsvSectionProps {
  selectedCountryCode: string | null;
  selectedHsCode: string;
  countries: ExportPlanSnapshot["countries"];
  onDataUpdated: () => Promise<void>;
}

/**
 * Self-contained Customs B/L CSV Bulk Import section inside RadarManageDrawer.
 */
export function RadarBlCsvSection({
  selectedCountryCode,
  selectedHsCode,
  countries,
  onDataUpdated,
}: RadarBlCsvSectionProps) {
  const { toast } = useDialog();
  const [blProvider, setBlProvider] = useState<BlCsvProviderId>("SEAIR_CSV");
  const [blCountryOverride, setBlCountryOverride] = useState<string>(
    selectedCountryCode || "AUTO"
  );
  const [isUploadingBl, setIsUploadingBl] = useState(false);
  const [blFilename, setBlFilename] = useState<string | null>(null);
  const [lastBlStats, setLastBlStats] = useState<BlCsvImportStatsDto | null>(null);
  const blFileRef = useRef<HTMLInputElement>(null);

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

  const providerLabel =
    BL_CSV_PROVIDER_OPTIONS.find((p) => p.id === blProvider)?.label ?? "B/L";

  return (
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
              <span>{lastBlStats.crossProviderReconciled} reconciled</span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
