"use client";

import React, { useRef, useState } from "react";
import {
  ChevronDown,
  ChevronUp,
  ExternalLink,
  FileUp,
  HelpCircle,
  Landmark,
  Loader2,
  Pencil,
  RefreshCw,
} from "lucide-react";
import { useDialog } from "@/providers/DialogProvider";
import {
  formatCompactCurrency,
  getOfficialFinancialPortal,
  type ImporterFinancialProfileDto,
} from "@/lib/plan/core/financial-profile";

interface ImporterFinancialCardProps {
  entityId: string;
  companyName: string;
  countryCode: string;
  initialProfile?: ImporterFinancialProfileDto | null;
  onProfileUpdated?: (next: ImporterFinancialProfileDto | null) => void;
}

function formatSourceBadge(source: string | null | undefined): string {
  if (!source) return "Verified";
  const labels: Record<string, string> = {
    PH_SEC_AFS: "PH SEC AFS",
    MY_SSM_EINFO: "MY SSM",
    SG_ACRA_BIZFILE: "SG ACRA",
    FR_INSEE_FINANCES: "FR INPI",
    KR_OPENDART: "KR OpenDART",
    JP_GBIZINFO: "JP gBizINFO",
    TW_MOEA_GCIS: "TW MOEA GCIS",
    IN_MCA_TOFLER: "IN MCA",
    UK_CH_ACCOUNTS: "UK Companies House",
    DE_UNTERNEHMENSREGISTER: "DE Registry",
    RU_FNS_BFO: "RU FNS BFO",
    CREDIT_REPORT_PDF: "Credit Report",
    OFFICIAL_FILING_PDF: "Official Filing",
    MANUAL_VERIFIED: "Manual",
  };
  return labels[source] || source.replace(/_/g, " ");
}

function defaultCurrencyForCountry(countryCode: string): string {
  const map: Record<string, string> = {
    PH: "PHP",
    MY: "MYR",
    SG: "SGD",
    KR: "KRW",
    JP: "JPY",
    TW: "TWD",
    HK: "HKD",
    IN: "INR",
    ID: "IDR",
    VN: "VND",
    CN: "CNY",
    AU: "AUD",
    NZ: "NZD",
    GB: "GBP",
    FR: "EUR",
    DE: "EUR",
    RU: "RUB",
    AE: "AED",
    SA: "SAR",
  };
  return map[countryCode.toUpperCase()] || "USD";
}

/**
 * Minimal, compact Verified Financial Profile section for /radar company drawers.
 * Supports:
 * 1) Upload Official AFS / SSM / ACRA / Credit Report PDF -> Gemini 2.5 Flash extraction
 * 2) 1-Click Free Gov Financial Fetch (FR INPI, TW GCIS, JP gBizINFO, GB CH)
 * 3) Manual verified entry & country-specific "Where to buy AFS?" reference
 */
export const ImporterFinancialCard = React.memo(function ImporterFinancialCard({
  entityId,
  companyName,
  countryCode,
  initialProfile = null,
  onProfileUpdated,
}: ImporterFinancialCardProps) {
  const { toast } = useDialog();
  const [profile, setProfile] = useState<ImporterFinancialProfileDto | null>(
    initialProfile
  );
  const [prevInitial, setPrevInitial] = useState(initialProfile);
  if (initialProfile !== prevInitial) {
    setPrevInitial(initialProfile);
    setProfile(initialProfile);
  }

  const [isUploading, setIsUploading] = useState(false);
  const [isFetchingGov, setIsFetchingGov] = useState(false);
  const [isSavingManual, setIsSavingManual] = useState(false);
  const [showManualForm, setShowManualForm] = useState(false);
  const [showPortalGuide, setShowPortalGuide] = useState(false);
  const [showMultiYear, setShowMultiYear] = useState(false);

  const defaultCurrency = defaultCurrencyForCountry(countryCode);
  const [manualYear, setManualYear] = useState<string>(
    String(profile?.revenueFiscalYear || new Date().getFullYear() - 1)
  );
  const [manualCurrency, setManualCurrency] = useState<string>(
    profile?.revenueCurrency || defaultCurrency
  );
  const [manualRevenue, setManualRevenue] = useState<string>(
    profile?.auditedRevenueLocal ? String(profile.auditedRevenueLocal) : ""
  );
  const [manualProfit, setManualProfit] = useState<string>(
    profile?.auditedNetProfitLocal ? String(profile.auditedNetProfitLocal) : ""
  );
  const [manualCapital, setManualCapital] = useState<string>(
    profile?.paidUpCapitalLocal ? String(profile.paidUpCapitalLocal) : ""
  );
  const [manualStaff, setManualStaff] = useState<string>(
    profile?.employeeCount ? String(profile.employeeCount) : ""
  );

  const fileRef = useRef<HTMLInputElement>(null);
  const portal = getOfficialFinancialPortal(countryCode);

  const handleUploadPdf = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setIsUploading(true);
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch(
        `/api/plan/importers/${encodeURIComponent(entityId)}/financials`,
        { method: "POST", body: form }
      );
      const data = await res.json();
      if (!res.ok) {
        toast({
          title: "Financial PDF Extraction Failed",
          description: data.error || "Unable to parse financial statement PDF.",
          type: "error",
        });
        return;
      }
      const next = (data.financialProfile ??
        null) as ImporterFinancialProfileDto | null;
      setProfile(next);
      onProfileUpdated?.(next);
      toast({
        title: "Audited Financials Extracted",
        description: `Extracted ${data.yearsExtracted ?? 0} fiscal ${
          data.yearsExtracted === 1 ? "year" : "years"
        } from ${file.name}.`,
        type: "success",
      });
    } finally {
      setIsUploading(false);
    }
  };

  const handleFetchGov = async () => {
    setIsFetchingGov(true);
    try {
      const res = await fetch(
        `/api/plan/importers/${encodeURIComponent(entityId)}/financials`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ mode: "FETCH_GOV" }),
        }
      );
      const data = await res.json();
      if (!res.ok) {
        toast({
          title: "Government Fetch Failed",
          description: data.error || "Unable to fetch registry financials.",
          type: "error",
        });
        return;
      }
      if (data.updated && data.financialProfile) {
        const next = data.financialProfile as ImporterFinancialProfileDto;
        setProfile(next);
        onProfileUpdated?.(next);
      }
      toast({
        title: data.updated ? "Official Registry Updated" : "Registry Check",
        description: data.message || "Completed check.",
        type: data.updated ? "success" : "info",
      });
    } finally {
      setIsFetchingGov(false);
    }
  };

  const handleSaveManual = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSavingManual(true);
    try {
      const parseNum = (s: string) => {
        const cleaned = s.replace(/,/g, "").trim();
        if (!cleaned) return null;
        const n = Number(cleaned);
        return Number.isFinite(n) ? n : null;
      };
      const res = await fetch(
        `/api/plan/importers/${encodeURIComponent(entityId)}/financials`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            mode: "MANUAL",
            fiscalYear: parseNum(manualYear),
            currency: manualCurrency || defaultCurrency,
            revenueLocal: parseNum(manualRevenue),
            netProfitLocal: parseNum(manualProfit),
            paidUpCapitalLocal: parseNum(manualCapital),
            employeeCount: parseNum(manualStaff),
            source: "MANUAL_VERIFIED",
          }),
        }
      );
      const data = await res.json();
      if (!res.ok) {
        toast({
          title: "Save Failed",
          description: data.error || "Invalid financial values.",
          type: "error",
        });
        return;
      }
      const next = (data.financialProfile ??
        null) as ImporterFinancialProfileDto | null;
      setProfile(next);
      onProfileUpdated?.(next);
      setShowManualForm(false);
      toast({
        title: "Financial Profile Saved",
        description: `Updated verified figures for ${companyName}.`,
        type: "success",
      });
    } finally {
      setIsSavingManual(false);
    }
  };

  const years = profile?.history?.years ?? [];
  const badgeTone =
    profile?.financialConfidence === "AUDITED_GOV_FILING"
      ? "bg-[#242D16] border-[#688523] text-[#C7F33C]"
      : profile?.financialConfidence === "CREDIT_BUREAU_REPORT"
        ? "bg-sky-950/60 border-sky-500/40 text-sky-300"
        : "bg-[#1C1C1D] border-[#3A3B3C] text-slate-300";

  return (
    <section className="pt-3.5 border-t border-[#3A3B3C]/60 space-y-2.5">
      {/* Header + Action Buttons */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2 min-w-0">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 inline-flex items-center gap-1.5">
            <Landmark className="w-3.5 h-3.5 text-[#C7F33C]" />
            <span>Financial Profile</span>
          </h3>
          {profile?.financialSource && (
            <span
              className={`px-2 py-0.5 rounded-full border text-[10px] font-semibold ${badgeTone}`}
            >
              {profile.revenueFiscalYear
                ? `FY${profile.revenueFiscalYear} · `
                : ""}
              {formatSourceBadge(profile.financialSource)}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 text-[11px] shrink-0">
          <input
            ref={fileRef}
            type="file"
            accept=".pdf,.png,.jpg,.jpeg,.webp"
            className="hidden"
            onChange={handleUploadPdf}
          />
          <button
            type="button"
            disabled={isUploading}
            onClick={() => fileRef.current?.click()}
            className="inline-flex items-center gap-1 h-6 px-2.5 rounded-full bg-[#C7F33C]/12 hover:bg-[#C7F33C] text-[#C7F33C] hover:text-black font-semibold transition-colors cursor-pointer disabled:opacity-50"
            title="Upload SEC AFS, SSM, ACRA, or Credit Report PDF — AI extracts Revenue, Profit & Assets automatically"
          >
            {isUploading ? (
              <Loader2 className="w-3 h-3 animate-spin" />
            ) : (
              <FileUp className="w-3 h-3" />
            )}
            <span>{isUploading ? "Parsing PDF..." : "Upload AFS PDF"}</span>
          </button>

          {portal?.supportsAutoGovFetch && (
            <button
              type="button"
              disabled={isFetchingGov}
              onClick={() => void handleFetchGov()}
              className="inline-flex items-center gap-1 h-6 px-2 rounded-full bg-[#1C1C1D] border border-[#3A3B3C] hover:border-[#C7F33C] text-slate-300 hover:text-[#C7F33C] font-medium transition-colors cursor-pointer disabled:opacity-50"
              title={`Fetch free official data from ${portal.portalName}`}
            >
              <RefreshCw
                className={`w-3 h-3 ${isFetchingGov ? "animate-spin" : ""}`}
              />
              <span>Gov API</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setShowManualForm((v) => !v)}
            className={`p-1 rounded-full border transition-colors cursor-pointer ${
              showManualForm
                ? "bg-[#3A3B3C] border-[#C7F33C] text-[#C7F33C]"
                : "bg-transparent border-transparent text-slate-400 hover:text-slate-100"
            }`}
            title="Enter verified financial numbers manually"
            aria-label="Enter financial data manually"
          >
            <Pencil className="w-3 h-3" />
          </button>

          {portal && (
            <button
              type="button"
              onClick={() => setShowPortalGuide((v) => !v)}
              className={`p-1 rounded-full transition-colors cursor-pointer ${
                showPortalGuide
                  ? "text-[#C7F33C]"
                  : "text-slate-500 hover:text-slate-200"
              }`}
              title={`Where to get official financials in ${countryCode}`}
              aria-label="Official filing portal guide"
            >
              <HelpCircle className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Country Official Filing Portal Mini-Guide */}
      {showPortalGuide && portal && (
        <div className="rounded-xl bg-[#1C1C1D] border border-[#3A3B3C] p-3 text-[11px] space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-slate-100">
              {portal.portalName} ({portal.estimatedCostLabel})
            </span>
            <a
              href={portal.portalUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-[#C7F33C] hover:underline shrink-0"
            >
              <span>Open Portal</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          </div>
          <p className="text-slate-400 leading-relaxed">{portal.howToGuide}</p>
        </div>
      )}

      {/* Compact Manual Entry Form */}
      {showManualForm && (
        <form
          onSubmit={handleSaveManual}
          className="rounded-xl bg-[#1C1C1D] border border-[#3A3B3C] p-3 space-y-2.5 text-[11px]"
        >
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            <label className="space-y-1">
              <span className="text-slate-400 block">Fiscal Year</span>
              <input
                type="number"
                value={manualYear}
                onChange={(e) => setManualYear(e.target.value)}
                placeholder="2025"
                className="w-full rounded-lg bg-[#252728] border border-[#3A3B3C] px-2 py-1 text-slate-100 outline-none focus:border-[#C7F33C]"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-400 block">Currency</span>
              <input
                type="text"
                value={manualCurrency}
                onChange={(e) => setManualCurrency(e.target.value.toUpperCase())}
                placeholder={defaultCurrency}
                maxLength={3}
                className="w-full rounded-lg bg-[#252728] border border-[#3A3B3C] px-2 py-1 text-slate-100 outline-none focus:border-[#C7F33C]"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-400 block">Annual Revenue</span>
              <input
                type="text"
                value={manualRevenue}
                onChange={(e) => setManualRevenue(e.target.value)}
                placeholder="e.g. 125000000"
                className="w-full rounded-lg bg-[#252728] border border-[#3A3B3C] px-2 py-1 text-slate-100 outline-none focus:border-[#C7F33C]"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-400 block">Net Profit</span>
              <input
                type="text"
                value={manualProfit}
                onChange={(e) => setManualProfit(e.target.value)}
                placeholder="Optional"
                className="w-full rounded-lg bg-[#252728] border border-[#3A3B3C] px-2 py-1 text-slate-100 outline-none focus:border-[#C7F33C]"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-400 block">Paid-Up Capital</span>
              <input
                type="text"
                value={manualCapital}
                onChange={(e) => setManualCapital(e.target.value)}
                placeholder="Optional"
                className="w-full rounded-lg bg-[#252728] border border-[#3A3B3C] px-2 py-1 text-slate-100 outline-none focus:border-[#C7F33C]"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-400 block">Employees</span>
              <input
                type="number"
                value={manualStaff}
                onChange={(e) => setManualStaff(e.target.value)}
                placeholder="Optional"
                className="w-full rounded-lg bg-[#252728] border border-[#3A3B3C] px-2 py-1 text-slate-100 outline-none focus:border-[#C7F33C]"
              />
            </label>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowManualForm(false)}
              className="h-6 px-3 rounded-full bg-[#252728] border border-[#3A3B3C] text-slate-400 hover:text-white cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSavingManual}
              className="inline-flex items-center gap-1 h-6 px-3 rounded-full bg-[#C7F33C] text-black font-bold cursor-pointer disabled:opacity-50"
            >
              {isSavingManual && <Loader2 className="w-3 h-3 animate-spin" />}
              <span>Save</span>
            </button>
          </div>
        </form>
      )}

      {/* Verified Metrics Display (Zero Fake/Guessed Estimates) */}
      {profile ? (
        <div className="space-y-2">
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-2 tabular-nums">
            {profile.auditedRevenueLocal !== null && (
              <div>
                <div className="text-[10px] uppercase tracking-wider text-slate-500">
                  Annual Revenue
                  {profile.revenueFiscalYear
                    ? ` (FY${profile.revenueFiscalYear})`
                    : ""}
                </div>
                <div className="flex items-baseline gap-1.5 mt-0.5">
                  <span className="text-sm font-bold text-[#C7F33C]">
                    {formatCompactCurrency(
                      profile.auditedRevenueUsd ?? profile.auditedRevenueLocal,
                      profile.auditedRevenueUsd !== null
                        ? "USD"
                        : profile.revenueCurrency || "USD"
                    )}
                  </span>
                  {profile.yoyRevenueGrowthPct !== null && (
                    <span
                      className={`text-[10.5px] font-semibold ${
                        profile.yoyRevenueGrowthPct >= 0
                          ? "text-emerald-400"
                          : "text-rose-400"
                      }`}
                    >
                      {profile.yoyRevenueGrowthPct >= 0 ? "+" : ""}
                      {profile.yoyRevenueGrowthPct}%
                    </span>
                  )}
                </div>
                {profile.revenueCurrency &&
                  profile.revenueCurrency !== "USD" && (
                    <div className="text-[10.5px] text-slate-400">
                      {formatCompactCurrency(
                        profile.auditedRevenueLocal,
                        profile.revenueCurrency
                      )}
                    </div>
                  )}
              </div>
            )}

            {profile.auditedNetProfitLocal !== null && (
              <div>
                <div className="text-[10px] uppercase tracking-wider text-slate-500">
                  Net Profit
                </div>
                <div
                  className={`text-sm font-semibold mt-0.5 ${
                    profile.auditedNetProfitLocal >= 0
                      ? "text-emerald-300"
                      : "text-rose-400"
                  }`}
                >
                  {formatCompactCurrency(
                    profile.auditedNetProfitLocal,
                    profile.revenueCurrency || "USD"
                  )}
                </div>
              </div>
            )}

            {profile.auditedTotalAssetsLocal !== null && (
              <div>
                <div className="text-[10px] uppercase tracking-wider text-slate-500">
                  Total Assets
                </div>
                <div className="text-sm font-semibold text-slate-100 mt-0.5">
                  {formatCompactCurrency(
                    profile.auditedTotalAssetsLocal,
                    profile.revenueCurrency || "USD"
                  )}
                </div>
              </div>
            )}

            {profile.paidUpCapitalLocal !== null && (
              <div>
                <div className="text-[10px] uppercase tracking-wider text-slate-500">
                  Paid-Up Capital
                </div>
                <div className="text-sm font-semibold text-slate-100 mt-0.5">
                  {formatCompactCurrency(
                    profile.paidUpCapitalLocal,
                    profile.paidUpCapitalCurrency || defaultCurrency
                  )}
                </div>
              </div>
            )}

            {profile.employeeCount !== null && (
              <div>
                <div className="text-[10px] uppercase tracking-wider text-slate-500">
                  Employees
                </div>
                <div className="text-sm font-semibold text-slate-100 mt-0.5">
                  {profile.employeeCount.toLocaleString()} staff
                </div>
              </div>
            )}
          </div>

          {profile.history?.notes && (
            <p className="text-[11px] text-slate-400 leading-relaxed">
              {profile.history.notes}
            </p>
          )}

          {years.length > 1 && (
            <div>
              <button
                type="button"
                onClick={() => setShowMultiYear((v) => !v)}
                className="inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-slate-100 cursor-pointer"
              >
                {showMultiYear ? (
                  <ChevronUp className="w-3 h-3" />
                ) : (
                  <ChevronDown className="w-3 h-3" />
                )}
                <span>
                  {showMultiYear
                    ? "Hide multi-year table"
                    : `Show ${years.length}-year financial history`}
                </span>
              </button>

              {showMultiYear && (
                <div className="mt-2 rounded-lg border border-[#3A3B3C] overflow-hidden text-[11px] tabular-nums">
                  <div className="grid grid-cols-4 gap-2 px-2.5 py-1.5 bg-[#1C1C1D] text-[10px] font-semibold uppercase text-slate-400">
                    <span>FY</span>
                    <span className="text-right">Revenue</span>
                    <span className="text-right">Net Profit</span>
                    <span className="text-right">Assets</span>
                  </div>
                  <div className="divide-y divide-[#3A3B3C]/50">
                    {years.map((y) => (
                      <div
                        key={y.fiscalYear}
                        className="grid grid-cols-4 gap-2 px-2.5 py-1.5 text-slate-200"
                      >
                        <span className="font-semibold">FY{y.fiscalYear}</span>
                        <span className="text-right">
                          {formatCompactCurrency(y.revenueLocal, y.currency)}
                        </span>
                        <span
                          className={`text-right ${
                            y.netProfitLocal !== null && y.netProfitLocal < 0
                              ? "text-rose-400"
                              : "text-slate-300"
                          }`}
                        >
                          {formatCompactCurrency(y.netProfitLocal, y.currency)}
                        </span>
                        <span className="text-right text-slate-400">
                          {formatCompactCurrency(
                            y.totalAssetsLocal,
                            y.currency
                          )}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      ) : (
        <p className="text-[11.5px] text-slate-500">
          No verified financials yet.{" "}
          {portal
            ? `${portal.portalName} (${portal.estimatedCostLabel}) — upload official PDF to extract Revenue & Profit automatically.`
            : "Upload an official audited financial statement PDF or credit report."}
        </p>
      )}
    </section>
  );
});
