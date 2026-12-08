"use client";

import { useState } from "react";
import {
  ArrowLeft,
  Building2,
  Calculator,
  Check,
  Copy,
  ExternalLink,
  Loader2,
  Mail,
  MapPin,
  MessageCircle,
  Phone,
  Plus,
  ShieldCheck,
  Sparkles,
  UserSearch,
} from "lucide-react";
import { SlideOverPanel, type SlideOverTab } from "@/components/ui/SlideOverPanel";
import { SlideOverSubBar } from "@/components/ui/SlideOverSubBar";
import type { CountryMarketConfig } from "@/lib/plan/constants";
import type { ExportCatalogProductDto, ExportPlanSnapshot } from "@/lib/plan/plan-snapshot";
import { ReverseExWorkCalculator } from "./ReverseExWorkCalculator";

type ImporterRow = ExportPlanSnapshot["importers"][number];

interface ImporterDetailDrawerProps {
  importer: ImporterRow | null;
  countryConfig: CountryMarketConfig | null;
  referenceProduct: ExportCatalogProductDto | null;
  defaultShelfPriceThb: number | null;
  searchApiConfigured: boolean;
  backCountryName?: string | null;
  onBackToCountry?: () => void;
  onClose: () => void;
  onQualify: (importerId: string) => Promise<void>;
  onEnrich: (importerId: string) => Promise<void>;
  onAnalyze: (importerId: string) => Promise<void>;
  onPushToCrm: (importerId: string) => Promise<void>;
  onCreateRdBriefFromCalc: (payload: {
    track: "FAST_TRACK" | "FULL_RD";
    selectedProductId?: string | null;
    targetShelfPriceThb: number;
    maxFobThb: number;
    targetExWorkThb: number;
    targetFactoryCostThb: number;
  }) => Promise<void>;
}

const DRAWER_TABS: SlideOverTab[] = [
  { key: "overview", label: "Company Info", icon: Building2 },
  { key: "buyers", label: "Decision Makers", icon: UserSearch },
  { key: "pitch", label: "AI Pitch", icon: Sparkles },
  { key: "exwork", label: "Reverse Ex-Work", icon: Calculator },
];

export function ImporterDetailDrawer({
  importer,
  countryConfig,
  referenceProduct,
  defaultShelfPriceThb,
  searchApiConfigured,
  backCountryName,
  onBackToCountry,
  onClose,
  onQualify,
  onEnrich,
  onAnalyze,
  onPushToCrm,
  onCreateRdBriefFromCalc,
}: ImporterDetailDrawerProps) {
  const [activeTab, setActiveTab] = useState<string>("overview");
  const [isQualifying, setIsQualifying] = useState(false);
  const [isEnriching, setIsEnriching] = useState(false);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isPushing, setIsPushing] = useState(false);
  const [copied, setCopied] = useState(false);

  const ai = importer?.aiAnalysis as
    | {
        fitScore?: number;
        profileSummary?: string;
        recommendedCarebeauSkus?: string[];
        pitchEmailSubject?: string;
        pitchMessage?: string;
      }
    | null;

  const handleQualify = async () => {
    if (!importer) return;
    setIsQualifying(true);
    try {
      await onQualify(importer.id);
      setActiveTab("overview");
    } finally {
      setIsQualifying(false);
    }
  };

  const handleEnrich = async () => {
    if (!importer) return;
    setIsEnriching(true);
    try {
      await onEnrich(importer.id);
      setActiveTab("buyers");
    } finally {
      setIsEnriching(false);
    }
  };

  const handleAnalyze = async () => {
    if (!importer) return;
    setIsAnalyzing(true);
    try {
      await onAnalyze(importer.id);
      setActiveTab("pitch");
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handlePush = async () => {
    if (!importer) return;
    setIsPushing(true);
    try {
      await onPushToCrm(importer.id);
    } finally {
      setIsPushing(false);
    }
  };

  const handleCopyPitch = async () => {
    if (!ai?.pitchMessage) return;
    await navigator.clipboard.writeText(
      `${ai.pitchEmailSubject ? `Subject: ${ai.pitchEmailSubject}\n\n` : ""}${ai.pitchMessage}`
    );
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <SlideOverPanel
      isOpen={Boolean(importer)}
      onClose={onClose}
      widthClass="w-[650px]"
      tabs={DRAWER_TABS}
      activeTab={activeTab}
      onTabChange={setActiveTab}
      title={
        importer ? (
          <div className="flex items-center gap-2.5 min-w-0 px-2">
            {onBackToCountry && (
              <button
                type="button"
                onClick={onBackToCountry}
                aria-label={`Back to ${backCountryName || importer.countryCode}`}
                title={`กลับไป ${backCountryName || importer.countryCode}`}
                className="w-8 h-8 rounded-full bg-[#252728] border border-[#3A3B3C] hover:border-[#C7F33C] text-slate-300 hover:text-[#C7F33C] flex items-center justify-center shrink-0 cursor-pointer transition-colors"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
            )}
            <div className="w-10 h-10 rounded-xl bg-[#1C1C1D] border border-[#3A3B3C] flex items-center justify-center shrink-0">
              <Building2 className="w-5 h-5 text-[#C7F33C]" />
            </div>
            <div className="min-w-0 flex-1">
              <h3 className="text-sm font-bold text-slate-100 truncate" title={importer.companyName}>
                {importer.companyName}
              </h3>
              <p className="text-xs text-slate-400 truncate mt-0.5 font-normal">
                {backCountryName || importer.countryCode} · {importer.source}
                {importer.hsCode ? ` · HS ${importer.hsCode}` : ""}
                {importer.decisionMakers.length > 0 ? ` · ${importer.decisionMakers.length} Buyers` : ""}
              </p>
            </div>
          </div>
        ) : null
      }
      subBar={
        importer ? (
          <SlideOverSubBar
            customActionSlot={
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={isQualifying}
                  onClick={() => void handleQualify()}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#252728] border border-[#3A3B3C] text-slate-300 hover:text-emerald-300 hover:border-emerald-400/50 hover:bg-[#2F3031] text-xs font-semibold transition-all cursor-pointer disabled:opacity-40"
                >
                  {isQualifying ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-400" />
                  ) : (
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                  )}
                  <span>{importer.qualification ? "Re-verify" : "Verify Fit"}</span>
                </button>
                <button
                  type="button"
                  disabled={isEnriching || !searchApiConfigured}
                  onClick={() => void handleEnrich()}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#252728] border border-[#3A3B3C] text-slate-300 hover:text-sky-300 hover:border-sky-400/50 hover:bg-[#2F3031] text-xs font-semibold transition-all cursor-pointer disabled:opacity-40"
                >
                  {isEnriching ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-400" />
                  ) : (
                    <UserSearch className="w-3.5 h-3.5 text-sky-400" />
                  )}
                  <span>Find Buyers</span>
                </button>
                <button
                  type="button"
                  disabled={isAnalyzing}
                  onClick={() => void handleAnalyze()}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#252728] border border-[#3A3B3C] text-slate-300 hover:text-[#C7F33C] hover:border-[#C7F33C]/50 hover:bg-[#2F3031] text-xs font-semibold transition-all cursor-pointer disabled:opacity-40"
                >
                  {isAnalyzing ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[#C7F33C]" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5 text-[#C7F33C]" />
                  )}
                  <span>{ai ? "Refresh Pitch" : "AI Pitch"}</span>
                </button>
              </div>
            }
            actions={
              importer.crmCompanyId
                ? [
                    {
                      id: "saved",
                      label: "Saved in CRM",
                      icon: Check,
                      onClick: () => {},
                      disabled: true,
                      variant: "success",
                    },
                  ]
                : [
                    {
                      id: "push-crm",
                      label: isPushing ? "Saving..." : "Save to CRM",
                      icon: isPushing ? Loader2 : Plus,
                      onClick: () => void handlePush(),
                      disabled: isPushing,
                      loading: isPushing,
                      variant: "default",
                    },
                  ]
            }
          />
        ) : undefined
      }
    >
      {importer && activeTab === "overview" && (
        <div className="space-y-5">
          {/* Shipment Metrics */}
          <div className="grid grid-cols-3 gap-3 text-center bg-[#3A3B3C]/60 rounded-xl p-3 border border-[#4E4F50]/60 tabular-nums">
            <div>
              <div className="text-[11px] text-slate-400">Ship / SKU</div>
              <div className="text-sm font-bold text-slate-100 mt-0.5">
                {importer.shipmentCount ?? "—"}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-400">Avg / Ship</div>
              <div className="text-sm font-bold text-slate-100 mt-0.5">
                {importer.avgShipmentUsd ? `$${importer.avgShipmentUsd.toLocaleString()}` : "—"}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-400">Total USD</div>
              <div className="text-sm font-bold text-[#C7F33C] mt-0.5">
                {importer.totalValueUsd ? `$${importer.totalValueUsd.toLocaleString()}` : "—"}
              </div>
            </div>
          </div>

          {/* AI / Registry Qualification Verdict Card */}
          {importer.qualification && (
            <div
              className={`rounded-xl p-3.5 border space-y-2 text-xs ${
                importer.qualification.businessRole === "SALON_EQUIPMENT"
                  ? "bg-rose-950/30 border-rose-500/40"
                  : importer.qualification.factoryFit === "HIGH" ||
                      importer.qualification.importExperience === "PROVEN"
                    ? "bg-emerald-950/25 border-emerald-500/40"
                    : "bg-[#3A3B3C]/50 border-[#4E4F50]/60"
              }`}
            >
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="inline-flex items-center gap-1.5 font-bold text-slate-100">
                  <ShieldCheck className="w-4 h-4 text-[#C7F33C]" />
                  <span>
                    {importer.qualification.businessRole.replace(/_/g, " ")} ·{" "}
                    {importer.qualification.importExperience}
                  </span>
                </span>
                <div className="flex items-center gap-1.5">
                  {importer.qualification.obmFit && (
                    <span className="px-2 py-0.5 rounded bg-[#252728] border border-[#4E4F50] text-[10px] font-semibold text-[#C7F33C]">
                      OBM Fit
                    </span>
                  )}
                  {importer.qualification.oemFit && (
                    <span className="px-2 py-0.5 rounded bg-[#252728] border border-[#4E4F50] text-[10px] font-semibold text-sky-300">
                      OEM Fit
                    </span>
                  )}
                </div>
              </div>
              <p className="text-slate-200 leading-relaxed">{importer.qualification.summaryTh}</p>
              {importer.qualification.carriedOriginCountries.length > 0 && (
                <div className="text-[11px] text-slate-400">
                  Carried Origins: {importer.qualification.carriedOriginCountries.join(", ")}
                </div>
              )}
            </div>
          )}

          {/* Contact Info */}
          <div className="space-y-3 border-b border-[#3A3B3C] pb-5 text-xs">
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
              Contact Information
            </div>
            {importer.phone && (
              <div className="flex items-center justify-between gap-2 text-slate-200">
                <div className="flex items-center gap-2.5 min-w-0">
                  <Phone className="w-4 h-4 text-slate-400 shrink-0" />
                  <span className="tabular-nums truncate">{importer.phone}</span>
                </div>
                {importer.phone.replace(/[^0-9]/g, "").length >= 8 && (
                  <a
                    href={`https://wa.me/${importer.phone.replace(/[^0-9]/g, "")}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-950/60 border border-emerald-500/40 text-[11px] font-semibold text-emerald-300 hover:bg-emerald-900/60 shrink-0"
                  >
                    <MessageCircle className="w-3 h-3" />
                    <span>WhatsApp</span>
                  </a>
                )}
              </div>
            )}
            {importer.email && (
              <div className="flex items-center gap-2.5 text-slate-200">
                <Mail className="w-4 h-4 text-slate-400 shrink-0" />
                <span>{importer.email}</span>
              </div>
            )}
            {importer.website && (
              <div className="flex items-center gap-2.5">
                <ExternalLink className="w-4 h-4 text-slate-400 shrink-0" />
                <a
                  href={importer.website.startsWith("http") ? importer.website : `https://${importer.website}`}
                  target="_blank"
                  rel="noreferrer"
                  className="text-[#C7F33C] hover:underline break-all"
                >
                  {importer.website}
                </a>
              </div>
            )}
            {importer.address && (
              <div className="flex items-start gap-2.5 text-slate-300">
                <MapPin className="w-4 h-4 text-slate-400 mt-0.5 shrink-0" />
                <span>{importer.address}</span>
              </div>
            )}
            {!importer.phone && !importer.email && !importer.website && !importer.address && (
              <p className="text-slate-500">ยังไม่มีข้อมูลติดต่อ — กด Find Buyers ด้านบนเพื่อค้นหาอัตโนมัติ</p>
            )}
          </div>

          {/* Brands / Products */}
          {(importer.brandsOrProducts.length > 0 || importer.topSuppliers.length > 0) && (
            <div className="space-y-2.5">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                Brands / Evidence
              </div>
              <div className="flex flex-wrap gap-1.5">
                {[...importer.topSuppliers, ...importer.brandsOrProducts].slice(0, 10).map((tag, i) => (
                  <span
                    key={i}
                    className="px-2.5 py-1 rounded-lg bg-[#3A3B3C]/70 border border-[#4E4F50]/60 text-xs text-slate-200"
                  >
                    {tag}
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {importer && activeTab === "buyers" && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-300">
              Decision Makers ({importer.decisionMakers.length})
            </span>
          </div>

          {importer.decisionMakers.length > 0 ? (
            <div className="space-y-2">
              {importer.decisionMakers.map((dm, idx) => (
                <a
                  key={idx}
                  href={dm.linkedinUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="block rounded-xl bg-[#3A3B3C]/50 border border-[#4E4F50]/60 hover:border-sky-400 p-3.5 transition-colors"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-slate-100">{dm.name}</span>
                    <ExternalLink className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                  </div>
                  <div className="text-xs text-slate-300 mt-1">{dm.title}</div>
                  {dm.snippet && (
                    <p className="text-[11px] text-slate-400 mt-1.5 line-clamp-2">{dm.snippet}</p>
                  )}
                </a>
              ))}
            </div>
          ) : (
            <div className="py-12 text-center space-y-2">
              <UserSearch className="w-8 h-8 text-slate-600 mx-auto" />
              <p className="text-xs text-slate-400">
                ยังไม่ได้ดึงรายชื่อผู้จัดซื้อ — กดปุ่ม &ldquo;Find Buyers&rdquo; ด้านบนเพื่อค้นหาจาก LinkedIn
              </p>
            </div>
          )}
        </div>
      )}

      {importer && activeTab === "pitch" && (
        <div className="space-y-4">
          {ai ? (
            <div className="space-y-4 text-xs">
              <div className="flex items-center justify-between">
                {typeof ai.fitScore === "number" && (
                  <span className="px-2.5 py-1 rounded-full bg-[#C7F33C] text-black font-bold text-xs tabular-nums">
                    Fit {ai.fitScore}/100
                  </span>
                )}
                {ai.pitchMessage && (
                  <button
                    type="button"
                    onClick={() => void handleCopyPitch()}
                    className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#3A3B3C] border border-[#4E4F50] text-xs font-semibold text-slate-200 hover:text-white cursor-pointer"
                  >
                    {copied ? <Check className="w-3.5 h-3.5 text-[#C7F33C]" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copied ? "Copied" : "Copy Email"}</span>
                  </button>
                )}
              </div>

              {ai.profileSummary && (
                <p className="text-sm text-slate-200 leading-relaxed">{ai.profileSummary}</p>
              )}

              {ai.recommendedCarebeauSkus && ai.recommendedCarebeauSkus.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                    Recommended SB SKUs
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {ai.recommendedCarebeauSkus.map((sku, idx) => (
                      <span
                        key={idx}
                        className="px-2.5 py-1 rounded-lg bg-[#3A3B3C] text-[#C7F33C] border border-[#C7F33C]/30 text-xs"
                      >
                        {sku}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {ai.pitchMessage && (
                <div className="rounded-xl bg-[#1C1C1D]/70 border border-[#3A3B3C] p-4 space-y-2">
                  <div className="text-xs font-bold text-slate-100">
                    {ai.pitchEmailSubject || "Outreach Pitch"}
                  </div>
                  <p className="text-xs text-slate-300 whitespace-pre-line leading-relaxed">
                    {ai.pitchMessage}
                  </p>
                </div>
              )}
            </div>
          ) : (
            <div className="py-12 text-center space-y-2">
              <Sparkles className="w-8 h-8 text-slate-600 mx-auto" />
              <p className="text-xs text-slate-400">
                กดปุ่ม &ldquo;AI Pitch&rdquo; ด้านบนเพื่อให้ AI วิเคราะห์คู่แข่งและร่างอีเมลเสนอขายเฉพาะบริษัทนี้
              </p>
            </div>
          )}
        </div>
      )}

      {importer && activeTab === "exwork" && (
        <div className="space-y-4">
          <div className="text-xs text-slate-400">
            คำนวณราคา Ex-Work ย้อนกลับสำหรับตลาด <strong className="text-slate-100">{countryConfig?.name || importer.countryCode}</strong>
          </div>
          <ReverseExWorkCalculator
            countryConfig={countryConfig}
            selectedProduct={referenceProduct}
            defaultShelfPriceThb={defaultShelfPriceThb}
            onCreateRdBrief={onCreateRdBriefFromCalc}
          />
        </div>
      )}
    </SlideOverPanel>
  );
}
