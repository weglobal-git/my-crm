"use client";

import { useMemo, useRef, useState } from "react";
import {
  Check,
  Globe,
  Hash,
  KeyRound,
  Loader2,
  RefreshCw,
  Search,
  Ship,
  SlidersHorizontal,
  Upload,
} from "lucide-react";
import { SlideOverPanel } from "@/components/ui/SlideOverPanel";
import { EXPORT_HS_OPTIONS, type MarketPlatform } from "@/lib/plan/constants";
import type { ExportCountryRadarRow } from "@/lib/plan/plan-snapshot";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export type BlCsvProviderId =
  | "SEAIR_CSV"
  | "BILLOFLADING_CSV"
  | "EXIMNEXT_CSV"
  | "VOLZA_API"
  | "TRADEORBIT_CSV"
  | "IMPORTYETI";

export const BL_CSV_PROVIDER_OPTIONS: ReadonlyArray<{ id: BlCsvProviderId; label: string }> = [
  { id: "SEAIR_CSV", label: "Seair" },
  { id: "BILLOFLADING_CSV", label: "BillOfLadingData" },
  { id: "EXIMNEXT_CSV", label: "EximNext" },
  { id: "VOLZA_API", label: "Volza" },
  { id: "TRADEORBIT_CSV", label: "TradeOrbit" },
  { id: "IMPORTYETI", label: "ImportYeti" },
];

export interface BlCsvImportStatsDto {
  importBatchId: string;
  provider: string;
  totalRows: number;
  parsedRows: number;
  insertedShipments: number;
  skippedWithinProviderDuplicates: number;
  crossProviderReconciled: number;
  skippedInvalidDate: number;
  skippedMissingCountry: number;
  promotedNotifyParties: number;
  skippedForwardersOrBanks: number;
  skippedMaskedConsignees: number;
  skippedMncOrNoise: number;
  resolvedEntitiesCount: number;
  newEntitiesCount: number;
  updatedEntitiesCount: number;
  brandLinksUpserted: number;
  supersededAiArtifacts: number;
  recomputedEntitiesCount: number;
}

interface PlanFiltersDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  year: number;
  month: number;
  availablePeriods: Array<{ year: number; month: number }>;
  hsCodes: string[];
  selectedCountries: string[];
  platform: MarketPlatform;
  countries: ExportCountryRadarRow[];
  isSyncingMoc: boolean;
  isUploadingBlCsv?: boolean;
  lastBlImportStats?: BlCsvImportStatsDto | null;
  onSyncMoc: () => Promise<void>;
  onUploadTradeOrbitCsv: (csvText: string) => Promise<void>;
  onUploadBlCsv?: (
    csvText: string,
    options?: { provider?: BlCsvProviderId; countryCode?: string }
  ) => Promise<BlCsvImportStatsDto | null>;
  onOpenApiConfigModal?: () => void;
  onApply: (next: {
    year: number;
    month: number;
    hsCodes: string[];
    countries: string[];
    platform: MarketPlatform;
  }) => void;
}

export function PlanFiltersDrawer({
  isOpen,
  onClose,
  year,
  month,
  availablePeriods,
  hsCodes,
  selectedCountries,
  platform,
  countries,
  isSyncingMoc,
  isUploadingBlCsv = false,
  lastBlImportStats = null,
  onSyncMoc,
  onUploadTradeOrbitCsv,
  onUploadBlCsv,
  onOpenApiConfigModal,
  onApply,
}: PlanFiltersDrawerProps) {
  const [draftYear, setDraftYear] = useState(year);
  const [draftMonth, setDraftMonth] = useState(month);
  const [draftHsCodes, setDraftHsCodes] = useState<string[]>(hsCodes);
  const [draftCountries, setDraftCountries] = useState<string[]>(selectedCountries);
  const [countrySearch, setCountrySearch] = useState("");
  const [blProvider, setBlProvider] = useState<BlCsvProviderId>("SEAIR_CSV");
  const defaultBlCountry =
    selectedCountries.find((c) => c !== "__NONE__") || "AUTO";
  const [blCountryOverride, setBlCountryOverride] = useState<string>(defaultBlCountry);
  const [selectedBlFilename, setSelectedBlFilename] = useState<string | null>(null);
  const csvFileRef = useRef<HTMLInputElement>(null);
  const blCsvFileRef = useRef<HTMLInputElement>(null);

  const isAllHs = draftHsCodes.length === 0;
  const isNoneHs = draftHsCodes.length === 1 && draftHsCodes[0] === "__NONE__";
  const isNoneCountries = draftCountries.length === 1 && draftCountries[0] === "__NONE__";
  const activeCountryCodes = useMemo(
    () => (isNoneCountries ? [] : draftCountries),
    [isNoneCountries, draftCountries]
  );

  const toggleDraftHs = (code: string) => {
    if (code === "ALL") {
      setDraftHsCodes([]);
      return;
    }
    if (isAllHs || isNoneHs) {
      setDraftHsCodes([code]);
      return;
    }
    if (draftHsCodes.includes(code)) {
      const next = draftHsCodes.filter((c) => c !== code);
      setDraftHsCodes(next.length === 0 ? [] : next);
    } else {
      setDraftHsCodes([...draftHsCodes, code]);
    }
  };

  const toggleDraftCountry = (code: string) => {
    if (isNoneCountries || draftCountries.length === 0) {
      setDraftCountries([code]);
      return;
    }
    if (draftCountries.includes(code)) {
      const next = draftCountries.filter((c) => c !== code);
      setDraftCountries(next);
    } else {
      setDraftCountries([...draftCountries, code]);
    }
  };

  const filteredCountries = useMemo(() => {
    const q = countrySearch.trim().toLowerCase();
    const list = countries.slice(0, 80);
    if (!q) {
      const pinned = activeCountryCodes
        .map((code) => countries.find((c) => c.countryCode === code))
        .filter((c): c is ExportCountryRadarRow => Boolean(c));
      const rest = list.filter((c) => !activeCountryCodes.includes(c.countryCode));
      return [...pinned, ...rest].slice(0, 20);
    }
    return countries
      .filter(
        (c) =>
          c.countryName.toLowerCase().includes(q) ||
          c.countryNameTh.toLowerCase().includes(q) ||
          c.countryCode.toLowerCase().includes(q)
      )
      .slice(0, 20);
  }, [countries, countrySearch, activeCountryCodes]);

  const periodChoices = availablePeriods.length > 0 ? availablePeriods : [{ year, month }];

  const handleCsvFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    e.target.value = "";
    await onUploadTradeOrbitCsv(text);
  };

  const handleBlCsvFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !onUploadBlCsv) return;
    setSelectedBlFilename(file.name);
    const text = await file.text();
    e.target.value = "";
    await onUploadBlCsv(text, {
      provider: blProvider,
      countryCode: blCountryOverride,
    });
  };

  return (
    <SlideOverPanel
      isOpen={isOpen}
      onClose={onClose}
      widthClass="w-[600px]"
      title={
        <div className="flex items-center gap-3 px-2">
          <div className="w-9 h-9 rounded-xl bg-[#1C1C1D] border border-[#3A3B3C] flex items-center justify-center shrink-0">
            <SlidersHorizontal className="w-4 h-4 text-[#C7F33C]" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-slate-100">Filters &amp; MOC Data</h3>
            <p className="text-xs text-slate-400 font-normal">
              Configure reporting period, sync export data, and manage filters
            </p>
          </div>
        </div>
      }
    >
      <div className="space-y-6">
        {/* MOC Sync & TradeOrbit CSV */}
        <div className="space-y-2 pb-4 border-b border-[#3A3B3C]">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
            MOC Thailand / TradeOrbit Data
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={isSyncingMoc}
              onClick={() => void onSyncMoc()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#3A3B3C] border border-[#4E4F50] text-xs font-semibold text-slate-200 hover:text-[#C7F33C] disabled:opacity-40 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isSyncingMoc ? "animate-spin" : ""}`} />
              <span>Sync MOC API</span>
            </button>

            <input
              id="plan-tradeorbit-csv"
              name="tradeorbitCsv"
              ref={csvFileRef}
              type="file"
              accept=".csv"
              className="hidden"
              onChange={handleCsvFileChange}
            />
            <button
              type="button"
              disabled={isSyncingMoc}
              onClick={() => csvFileRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#3A3B3C] border border-[#4E4F50] text-xs font-semibold text-slate-200 hover:text-white disabled:opacity-40 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Upload TradeOrbit CSV</span>
            </button>

            {onOpenApiConfigModal && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenApiConfigModal();
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#3A3B3C] border border-[#4E4F50] text-xs font-semibold text-slate-200 hover:text-[#C7F33C] cursor-pointer"
              >
                <KeyRound className="w-3.5 h-3.5 text-[#C7F33C]" />
                <span>API Keys &amp; Usage</span>
              </button>
            )}
          </div>
        </div>

        {/* Customs Bill of Lading (B/L) CSV Bulk Import */}
        {onUploadBlCsv && (
          <div className="space-y-3 pb-4 border-b border-[#3A3B3C]">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                <Ship className="w-3.5 h-3.5 text-[#C7F33C]" />
                <span>Customs B/L CSV Bulk Import (Schema v2.1)</span>
              </span>
              {isUploadingBlCsv && <Loader2 className="w-3.5 h-3.5 text-[#C7F33C] animate-spin" />}
            </div>

            <div className="space-y-1.5">
              <div className="text-[11px] text-slate-400">Select B/L CSV Data Provider</div>
              <div className="flex flex-wrap gap-1.5">
                {BL_CSV_PROVIDER_OPTIONS.map((opt) => {
                  const active = blProvider === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      disabled={isUploadingBlCsv}
                      onClick={() => setBlProvider(opt.id)}
                      className={`px-3 py-1 rounded-full text-xs font-semibold border cursor-pointer transition-colors disabled:opacity-40 ${
                        active
                          ? "bg-[#C7F33C] text-black border-[#C7F33C]"
                          : "bg-[#3A3B3C] text-slate-300 border-[#4E4F50] hover:text-white"
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                id="plan-bl-country-fallback"
                name="blCountryFallback"
                value={blCountryOverride}
                onChange={(e) => setBlCountryOverride(e.target.value)}
                disabled={isUploadingBlCsv}
                aria-label="Fallback destination country for B/L CSV"
                className="rounded-full bg-[#3A3B3C] border border-[#4E4F50] px-3 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-[#C7F33C] cursor-pointer"
              >
                <option value="AUTO">Country: Auto from CSV</option>
                {countries.slice(0, 40).map((c) => (
                  <option key={c.countryCode} value={c.countryCode}>
                    Fallback: {c.countryCode} — {c.countryName}
                  </option>
                ))}
              </select>

              <input
                id="plan-drawer-bl-csv"
                name="drawerBlCsv"
                ref={blCsvFileRef}
                type="file"
                accept=".csv"
                className="hidden"
                onChange={handleBlCsvFileChange}
              />
              <button
                type="button"
                disabled={isUploadingBlCsv}
                onClick={() => blCsvFileRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-[#C7F33C] text-black text-xs font-bold hover:bg-[#b0d635] disabled:opacity-40 cursor-pointer"
              >
                {isUploadingBlCsv ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Upload className="w-3.5 h-3.5" />
                )}
                <span>
                  {isUploadingBlCsv
                    ? "Importing B/L CSV..."
                    : `Upload ${
                        BL_CSV_PROVIDER_OPTIONS.find((p) => p.id === blProvider)?.label ?? "B/L"
                      } CSV`}
                </span>
              </button>
              {selectedBlFilename && (
                <span className="text-[11px] text-slate-400 truncate max-w-[180px]">
                  {selectedBlFilename}
                </span>
              )}
            </div>

            {lastBlImportStats && (
              <div className="rounded-xl bg-[#3A3B3C] border border-[#4E4F50] p-3.5 space-y-2.5 text-xs">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="font-bold text-slate-100">
                    Latest Import Summary ({lastBlImportStats.provider})
                  </span>
                  <span className="text-[10px] font-mono text-slate-400">
                    {lastBlImportStats.parsedRows}/{lastBlImportStats.totalRows} rows parsed
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 tabular-nums">
                  <div className="rounded-lg bg-[#252728] border border-[#4E4F50] p-2">
                    <div className="text-[10px] text-slate-400">New Shipments</div>
                    <div className="text-sm font-bold text-[#C7F33C]">
                      {lastBlImportStats.insertedShipments}
                    </div>
                  </div>
                  <div className="rounded-lg bg-[#252728] border border-[#4E4F50] p-2">
                    <div className="text-[10px] text-slate-400">Importers Linked</div>
                    <div className="text-sm font-bold text-slate-100">
                      {lastBlImportStats.resolvedEntitiesCount}
                    </div>
                    <div className="text-[10px] text-slate-400">
                      +{lastBlImportStats.newEntitiesCount} new / {lastBlImportStats.updatedEntitiesCount} upd
                    </div>
                  </div>
                  <div className="rounded-lg bg-[#252728] border border-[#4E4F50] p-2">
                    <div className="text-[10px] text-slate-400">Skipped Forwarders</div>
                    <div className="text-sm font-bold text-amber-300">
                      {lastBlImportStats.skippedForwardersOrBanks}
                    </div>
                    <div className="text-[10px] text-slate-400">
                      +{lastBlImportStats.skippedMaskedConsignees} masked · {lastBlImportStats.promotedNotifyParties} notify
                    </div>
                  </div>
                  <div className="rounded-lg bg-[#252728] border border-[#4E4F50] p-2">
                    <div className="text-[10px] text-slate-400">Cross-Provider Dedupe</div>
                    <div className="text-sm font-bold text-sky-300">
                      {lastBlImportStats.crossProviderReconciled}
                    </div>
                    <div className="text-[10px] text-slate-400">
                      {lastBlImportStats.skippedWithinProviderDuplicates} same-file dup
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-300 tabular-nums">
                  <span>Brand Links: {lastBlImportStats.brandLinksUpserted}</span>
                  <span>AI Superseded: {lastBlImportStats.supersededAiArtifacts}</span>
                  <span>MNC/Noise Skipped: {lastBlImportStats.skippedMncOrNoise}</span>
                  {lastBlImportStats.skippedInvalidDate > 0 && (
                    <span className="text-amber-300">
                      Invalid Date: {lastBlImportStats.skippedInvalidDate}
                    </span>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Period */}
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
              MOC Period (YTD Jan–Latest Month)
            </span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {periodChoices.map((p) => {
              const active = p.year === draftYear && p.month === draftMonth;
              return (
                <button
                  key={`${p.year}-${p.month}`}
                  type="button"
                  onClick={() => {
                    setDraftYear(p.year);
                    setDraftMonth(p.month);
                  }}
                  className={`px-3 py-1.5 rounded-full text-xs font-semibold border cursor-pointer tabular-nums ${
                    active
                      ? "bg-[#C7F33C] text-black border-[#C7F33C]"
                      : "bg-[#3A3B3C] text-slate-300 border-[#4E4F50] hover:text-white"
                  }`}
                >
                  YTD {MONTHS[Math.max(0, Math.min(11, p.month - 1))]} {p.year}
                </button>
              );
            })}
          </div>
        </div>

        {/* Category (HS Code) */}
        <div className="space-y-2">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
            <Hash className="w-3.5 h-3.5 text-[#C7F33C]" />
            <span>Category</span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {EXPORT_HS_OPTIONS.map((opt) => {
              const active =
                opt.code === "ALL" ? isAllHs : !isNoneHs && draftHsCodes.includes(opt.code);
              return (
                <button
                  key={opt.code}
                  type="button"
                  onClick={() => toggleDraftHs(opt.code)}
                  className={`px-3 py-1.5 rounded-full text-xs font-semibold border cursor-pointer ${
                    active
                      ? "bg-[#C7F33C] text-black border-[#C7F33C]"
                      : "bg-[#3A3B3C] text-slate-300 border-[#4E4F50] hover:text-white"
                  }`}
                >
                  {opt.shortLabel}
                </button>
              );
            })}
          </div>
        </div>

        {/* Country */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
              <Globe className="w-3.5 h-3.5 text-[#C7F33C]" />
              <span>Country {activeCountryCodes.length > 0 ? `(${activeCountryCodes.length})` : ""}</span>
            </span>
            {draftCountries.length > 0 && (
              <button
                type="button"
                onClick={() => setDraftCountries([])}
                className="text-xs text-amber-300 hover:underline cursor-pointer"
              >
                Show All
              </button>
            )}
          </div>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              id="plan-drawer-country-search"
              name="drawerCountrySearch"
              type="text"
              value={countrySearch}
              onChange={(e) => setCountrySearch(e.target.value)}
              placeholder="Search country..."
              className="w-full pl-8 pr-3 py-2 rounded-xl bg-[#3A3B3C] border border-[#4E4F50] text-xs text-slate-100 placeholder-slate-400 focus:outline-none focus:border-[#C7F33C]"
            />
          </div>
          <div className="grid grid-cols-2 gap-1.5 max-h-52 overflow-y-auto hide-scrollbar pt-1">
            {filteredCountries.map((c) => {
              const active = activeCountryCodes.includes(c.countryCode);
              return (
                <button
                  key={c.countryCode}
                  type="button"
                  onClick={() => toggleDraftCountry(c.countryCode)}
                  className={`flex items-center justify-between px-3 py-2 rounded-xl text-xs border text-left cursor-pointer ${
                    active
                      ? "bg-[#C7F33C]/15 border-[#C7F33C] text-[#C7F33C] font-semibold"
                      : "bg-[#3A3B3C] border-[#4E4F50] text-slate-300 hover:text-white"
                  }`}
                >
                  <span className="truncate">{c.countryName}</span>
                  {active && <Check className="w-3.5 h-3.5 shrink-0" />}
                </button>
              );
            })}
          </div>
        </div>

        {/* Footer Actions */}
        <div className="pt-4 border-t border-[#3A3B3C] flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => {
              onApply({ year, month, hsCodes: [], countries: [], platform: "ALL" });
              onClose();
            }}
            className="px-4 py-2 rounded-full bg-[#3A3B3C] border border-[#4E4F50] text-xs font-semibold text-slate-300 hover:text-white cursor-pointer"
          >
            Reset All
          </button>
          <button
            type="button"
            onClick={() => {
              onApply({
                year: draftYear,
                month: draftMonth,
                hsCodes: draftHsCodes,
                countries: draftCountries,
                platform,
              });
              onClose();
            }}
            className="px-5 py-2 rounded-full bg-[#C7F33C] text-black text-xs font-bold hover:bg-[#b0d635] cursor-pointer"
          >
            Apply Filters
          </button>
        </div>
      </div>
    </SlideOverPanel>
  );
}
