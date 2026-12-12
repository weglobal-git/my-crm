"use client";

import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import {
  Anchor,
  Check,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Globe,
  Loader2,
  Mail,
  MapPin,
  MessageCircle,
  Phone,
  Plus,
  Sparkles,
  Trash2,
  UserSearch,
  X,
} from "lucide-react";
import { SlideOverSubBar, type SubBarActionItem } from "@/components/ui/SlideOverSubBar";
import { TrackCompanyButton } from "./tracking/TrackCompanyButton";
import { ImporterFinancialCard } from "./ImporterFinancialCard";
import { ImporterPartnerDossierSection } from "./ImporterPartnerDossierSection";
import {
  ImporterPitchComposerSection,
  type ImporterAiPitchData,
} from "./ImporterPitchComposerSection";
import {
  findNearestCountryPort,
  formatPortDistanceKm,
} from "@/lib/plan/core/country-ports";
import type { SbPartnerDossier } from "@/lib/plan/core/ai-auto-screen";
import type { ExportPlanSnapshot } from "@/lib/plan/plan-snapshot";

const ExportLocationMap = dynamic(
  () => import("./ExportLocationMap").then((m) => m.ExportLocationMap),
  { ssr: false }
);

export interface ImporterContactItem {
  id: string;
  contactType: string;
  fullName: string | null;
  jobTitle: string | null;
  department: string | null;
  email: string | null;
  emailStatus: string;
  phone: string | null;
  whatsappDigits: string | null;
  linkedinUrl: string | null;
  sourceProvider: string;
}

export interface ImporterLatestResearchItem {
  id: string;
  researchType: string;
  sourceChannel: string;
  summary: string;
  reviewStatus: string;
  citations: Array<{ title?: string | null; url: string }>;
  partnerDossier?: SbPartnerDossier | null;
  createdAt: string;
}

export type ImporterDrawerRow = ExportPlanSnapshot["importers"][number] & {
  latitude?: number | null;
  longitude?: number | null;
  geocodeSource?: string | null;
  whatsappDigits?: string | null;
  contacts?: ImporterContactItem[];
  deepResearchStatus?: "IDLE" | "QUEUED" | "IN_FLIGHT" | "DONE";
  latestResearch?: ImporterLatestResearchItem | null;
};

interface ImporterDetailDrawerProps {
  isOpen: boolean;
  importer: ImporterDrawerRow | null;
  countryName?: string | null;
  searchApiConfigured: boolean;
  queuedPrompt?: string | null;
  onClose: () => void;
  onEnrich: (importerId: string) => Promise<void>;
  onAnalyze: (importerId: string, activeBlockIds?: string[]) => Promise<void>;
  onPushToCrm: (importerId: string) => Promise<void>;
  isTracked?: boolean;
  onTrackEntity?: (entityId: string) => Promise<void>;
  onQueueDeepResearch: (importerId: string) => Promise<string | null>;
  onPromptCopied?: (label: string, etaLabel: string) => void;
  onDismiss?: (importerId: string, companyName: string) => Promise<void>;
}

const SOURCE_LABELS: Record<string, string> = {
  BL_API: "Customs B/L",
  BL_CSV: "Customs B/L",
  VOLZA_API: "Volza B/L",
  SEAIR_CSV: "Seair B/L",
  EXIMNEXT_CSV: "EximNext B/L",
  BILLOFLADING_CSV: "Bill of Lading",
  IMPORTYETI: "US Customs B/L",
  SG_HSA: "SG HSA",
  SG_ACRA: "SG ACRA",
  MY_NPRA: "MY NPRA",
  ID_BPOM: "ID BPOM",
  PH_FDA: "PH FDA",
  NG_NAFDAC: "NG NAFDAC",
  FR_INSEE: "FR INSEE",
  NO_BRREG: "NO BRREG",
  FI_PRH: "FI PRH",
  UK_CH: "UK Companies House",
  AU_ABR: "AU ABR",
  JP_NTA: "JP NTA",
  GOV_REGISTRY: "Gov Registry",
  TH_MOC: "TH MOC",
  GOOGLE_PLACES: "Google Maps",
  MANUAL_INTAKE: "Manual",
  SERP_DISTRIBUTOR: "Web B2B",
  AI_RESEARCH: "AI Research",
  ANTIGRAVITY_LOCAL_AGENT: "Local AI ($0)",
};

function formatVerificationLabel(status?: string): { label: string; cls: string } {
  switch (status) {
    case "VERIFIED_GOV":
      return { label: "Gov Verified", cls: "text-emerald-300" };
    case "VERIFIED_BL":
      return { label: "B/L Verified", cls: "text-[#C7F33C]" };
    case "HUMAN_VERIFIED":
      return { label: "Verified", cls: "text-[#C7F33C]" };
    case "AI_ENRICHED":
      return { label: "AI Verified", cls: "text-slate-300" };
    default:
      return { label: "Unverified", cls: "text-slate-500" };
  }
}

function formatResearchChannel(channel: string): string {
  if (channel === "LOCAL_ANTIGRAVITY_CRON") return "Local AI ($0)";
  if (channel === "WEB_GEMINI_API" || channel === "WEB_AI" || channel === "GEMINI_SEARCH") {
    return "Web AI";
  }
  return channel.replace(/_/g, " ");
}

function formatShortDate(iso: string): string | null {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return null;
  return new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(d);
}

function extractHost(urlStr: string): string {
  try {
    return new URL(urlStr).hostname.replace(/^www\./, "");
  } catch {
    return urlStr;
  }
}

function toSafeHttpUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || /[\u0000-\u001f\u007f]/.test(trimmed)) return null;
  const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(trimmed);
  if (hasScheme && !/^https?:\/\//i.test(trimmed)) return null;
  if (!hasScheme && (/^[/\\]/.test(trimmed) || /\s/.test(trimmed))) return null;
  try {
    const parsed = new URL(hasScheme ? trimmed : `https://${trimmed}`);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    if (
      !parsed.hostname ||
      !parsed.hostname.includes(".") ||
      parsed.hostname.startsWith(".") ||
      parsed.hostname.endsWith(".")
    ) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

function sanitizeWhatsappDigits(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const digits = raw.replace(/[^0-9]/g, "");
  return digits.length >= 7 ? digits : null;
}

function parseSummaryBlocks(raw: string | null): string[] {
  if (!raw) return [];
  const trimmed = raw.trim();
  if (!trimmed) return [];
  const byLines = trimmed
    .split(/\r?\n+/)
    .map((line) => line.replace(/^[\s•*\-–—]+/, "").trim())
    .filter(Boolean);
  if (byLines.length >= 2) return byLines;
  const byMidDot = trimmed
    .split(/\s*[•;]\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  return byMidDot.length >= 2 ? byMidDot : [trimmed];
}

function buildFallbackAntigravityPrompt(companyName: string, countryCode: string): string {
  return `Run priority deep research for queued SB Interlab export importer "${companyName}" (${countryCode}) using: npm --prefix /Users/light/my-crm run export-job:claim -- --job deep_company_research --country ${countryCode} --limit 1, research via search_web and export-job:fetch-page (evaluate all 8 SB Interlab long-term partner pillars into structuredFindingsJson.partnerDossier), and ingest via export-job:ingest.`;
}

export function ImporterDetailDrawer({
  isOpen,
  importer,
  countryName,
  searchApiConfigured,
  queuedPrompt,
  onClose,
  onEnrich,
  onAnalyze,
  onPushToCrm,
  isTracked = false,
  onTrackEntity,
  onQueueDeepResearch,
  onPromptCopied,
  onDismiss,
}: ImporterDetailDrawerProps) {
  const [mounted, setMounted] = useState(false);
  const [internalIsOpen, setInternalIsOpen] = useState(false);
  const [displayImporter, setDisplayImporter] = useState<ImporterDrawerRow | null>(importer);
  const [prevImporterId, setPrevImporterId] = useState<string | null>(importer?.id ?? null);
  const [showMap, setShowMap] = useState(false);

  const [isEnriching, setIsEnriching] = useState(false);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isPushing, setIsPushing] = useState(false);
  const [isSavingAccount, setIsSavingAccount] = useState<
    "ACTIVE" | "FUTURE_POOL" | null
  >(null);
  const [accountSyncMsg, setAccountSyncMsg] = useState<string | null>(null);
  const [linkedAccountId, setLinkedAccountId] = useState<string | null>(null);
  const [isQueuingResearch, setIsQueuingResearch] = useState(false);
  const [isDismissing, setIsDismissing] = useState(false);
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [localPromptOverride, setLocalPromptOverride] = useState<{
    id: string;
    prompt: string;
  } | null>(null);

  if (importer && importer !== displayImporter) {
    setDisplayImporter(importer);
  }
  if ((importer?.id ?? null) !== prevImporterId) {
    setPrevImporterId(importer?.id ?? null);
    setShowMap(false);
    setAccountSyncMsg(null);
    setLinkedAccountId(null);
  }

  useEffect(() => {
    if (isOpen) {
      queueMicrotask(() => setMounted(true));
      const timer = setTimeout(() => setInternalIsOpen(true), 10);
      return () => clearTimeout(timer);
    }
    queueMicrotask(() => setInternalIsOpen(false));
    const timer = setTimeout(() => setMounted(false), 300);
    return () => clearTimeout(timer);
  }, [isOpen]);

  // Capture-phase Escape closes only ImporterDetailDrawer without dismissing CountryDetailDrawer underneath
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", handleKeyDown, { capture: true });
  }, [isOpen, onClose]);

  if (!isOpen && !mounted) return null;
  const active = importer ?? displayImporter;
  if (!active) return null;

  const ai = active.aiAnalysis as
    | {
        fitScore?: number;
        profileSummary?: string;
        positioningAngle?: string;
        recommendedCategories?: string[];
        recommendedCarebeauSkus?: string[];
        pitchEmailSubject?: string;
        pitchMessage?: string;
        whatsappOpener?: string;
        targetContactName?: string | null;
        targetContactTitle?: string | null;
        portfolioUrl?: string;
      }
    | null;

  const verificationMeta = formatVerificationLabel(active.verificationStatus);
  const sourceLabel = SOURCE_LABELS[active.source] || active.source;
  const researchStatus = active.deepResearchStatus ?? "IDLE";
  const effectivePrompt =
    (localPromptOverride?.id === active.id ? localPromptOverride.prompt : null) ||
    queuedPrompt ||
    buildFallbackAntigravityPrompt(active.companyName, active.countryCode);

  const contactsList = Array.isArray(active.contacts) ? active.contacts : [];
  const personContacts = contactsList.filter((c) => c.contactType === "PERSON");
  const roleInboxContacts = contactsList.filter((c) => c.contactType !== "PERSON");
  const totalContactsCount =
    contactsList.length > 0 ? contactsList.length : active.decisionMakers.length;

  const brandEvidenceTags = Array.from(
    new Set([...active.topSuppliers, ...active.brandsOrProducts].map((s) => s.trim()).filter(Boolean))
  ).slice(0, 16);

  const companyWhatsappDigits = sanitizeWhatsappDigits(active.whatsappDigits);
  const websiteHref = toSafeHttpUrl(active.website);
  const hasCoordinates =
    typeof active.latitude === "number" &&
    typeof active.longitude === "number" &&
    Number.isFinite(active.latitude) &&
    Number.isFinite(active.longitude) &&
    active.latitude >= -90 &&
    active.latitude <= 90 &&
    active.longitude >= -180 &&
    active.longitude <= 180 &&
    !(Math.abs(active.latitude) < 0.0001 && Math.abs(active.longitude) < 0.0001);
  const nearestPort = hasCoordinates
    ? findNearestCountryPort(
        active.countryCode,
        active.latitude as number,
        active.longitude as number
      )
    : null;
  const nearestPortLabel = nearestPort
    ? `${nearestPort.port.name} (${nearestPort.port.code}) · ${formatPortDistanceKm(nearestPort.distanceKm)}`
    : null;
  const googleMapsHref = hasCoordinates
    ? `https://www.google.com/maps/search/?api=1&query=${active.latitude},${active.longitude}`
    : active.address
      ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
          `${active.companyName}, ${active.address}`
        )}`
      : null;

  const latestResearch = active.latestResearch ?? null;
  const validCitations = latestResearch
    ? latestResearch.citations
        .map((c) => {
          const safeHref = toSafeHttpUrl(c.url);
          return safeHref ? { title: c.title ?? null, href: safeHref } : null;
        })
        .filter((c): c is { title: string | null; href: string } => c !== null)
    : [];

  const handleEnrich = async () => {
    setIsEnriching(true);
    try {
      await onEnrich(active.id);
    } finally {
      setIsEnriching(false);
    }
  };

  const handleAnalyze = async (activeBlockIds?: string[]) => {
    setIsAnalyzing(true);
    try {
      await onAnalyze(active.id, activeBlockIds);
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handlePush = async () => {
    setIsPushing(true);
    try {
      await onPushToCrm(active.id);
    } finally {
      setIsPushing(false);
    }
  };

  const effectiveCrmAccountId = linkedAccountId ?? active.crmCompanyId ?? null;

  const handleSaveToAccountOnly = async (
    accountMode: "ACTIVE" | "FUTURE_POOL"
  ) => {
    setIsSavingAccount(accountMode);
    setAccountSyncMsg(null);
    try {
      const res = await fetch(`/api/plan/importers/${active.id}/push-crm`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ createOpportunity: false, accountMode }),
      });
      const data = await res.json();
      if (!res.ok) {
        setAccountSyncMsg(data.error || "Failed to save to CRM Account");
        return;
      }
      if (data.companyId) setLinkedAccountId(String(data.companyId));
      const total = Number(data.totalContactsInAccount ?? 0);
      const synced = Number(data.contactsSyncedCount ?? 0);
      const label =
        accountMode === "FUTURE_POOL" ? "Future Pool (OFF)" : "Active Account (ON)";
      setAccountSyncMsg(
        synced > 0
          ? `Saved +${synced} contact(s) to ${label} (${total} total)`
          : `Synced to ${label} (${total} contacts)`
      );
    } catch {
      setAccountSyncMsg("Network error saving to Account");
    } finally {
      setIsSavingAccount(null);
    }
  };

  const handleQueueResearch = async () => {
    setIsQueuingResearch(true);
    try {
      const prompt = await onQueueDeepResearch(active.id);
      if (prompt) setLocalPromptOverride({ id: active.id, prompt });
    } finally {
      setIsQueuingResearch(false);
    }
  };

  const handleCopyPrompt = async () => {
    await navigator.clipboard.writeText(effectivePrompt);
    setCopiedPrompt(true);
    onPromptCopied?.(`${active.companyName} (${active.countryCode})`, "~1–2 min");
    setTimeout(() => setCopiedPrompt(false), 1800);
  };

  const handleDismiss = async () => {
    if (!onDismiss) return;
    setIsDismissing(true);
    try {
      await onDismiss(active.id, active.companyName);
    } finally {
      setIsDismissing(false);
    }
  };

  const subBarActions: SubBarActionItem[] = [
    {
      id: "enrich-emails",
      label: "Enrich Emails (Hunter / Apollo)",
      icon: UserSearch,
      onClick: () => void handleEnrich(),
      disabled: isEnriching || !searchApiConfigured,
      loading: isEnriching,
    },
    {
      id: "generate-pitch",
      label: ai ? "Regenerate AI Pitch" : "Generate AI Pitch",
      icon: Sparkles,
      onClick: () => void handleAnalyze(),
      disabled: isAnalyzing,
      loading: isAnalyzing,
    },
    ...(onDismiss
      ? [
          {
            id: "dismiss-importer",
            label: "Remove / Disqualify",
            icon: Trash2,
            variant: "danger" as const,
            onClick: () => void handleDismiss(),
            disabled: isDismissing,
            loading: isDismissing,
          },
        ]
      : []),
  ];

  const fdaSkus = active.totalFdaSkus || 0;
  const blShipments = active.totalBlShipments24m || 0;
  const summaryText =
    active.qualification?.summaryTh || latestResearch?.summary || null;
  const hasSecondaryResearchSummary = Boolean(
    latestResearch?.summary &&
      latestResearch.summary.trim() !== (active.qualification?.summaryTh || "").trim()
  );

  const inlineMetrics = [
    fdaSkus > 0 ? { label: "FDA SKUs", value: fdaSkus.toLocaleString() } : null,
    blShipments > 0
      ? { label: "B/L 24m", value: blShipments.toLocaleString() }
      : active.shipmentCount && active.shipmentCount > 0
        ? { label: "Shipments", value: active.shipmentCount.toLocaleString() }
        : null,
    active.avgShipmentUsd && active.avgShipmentUsd > 0
      ? { label: "Avg / Ship", value: `$${active.avgShipmentUsd.toLocaleString()}` }
      : null,
    active.totalValueUsd && active.totalValueUsd > 0
      ? { label: "Total USD", value: `$${active.totalValueUsd.toLocaleString()}`, accent: true }
      : null,
  ].filter(Boolean) as Array<{ label: string; value: string; accent?: boolean }>;

  return (
    <>
      <div
        className={`fixed inset-0 bg-black/50 backdrop-blur-sm z-[120] transition-opacity duration-300 ${
          internalIsOpen ? "opacity-100" : "opacity-0 pointer-events-none"
        }`}
        onClick={onClose}
      />

      {/* Minimal Floating 600px Drawer aligned to /pipeline standard */}
      <div
        className={`fixed inset-0 md:inset-y-4 md:right-4 md:left-auto md:mx-0 w-full md:w-[600px] md:max-w-[calc(100vw-32px)] z-[121] flex transition-all duration-300 ease-[cubic-bezier(0.23,1,0.32,1)] md:origin-right ${
          internalIsOpen
            ? "opacity-100 translate-y-0 md:translate-x-0 scale-100"
            : "opacity-0 translate-y-4 md:translate-y-0 md:translate-x-8 scale-[0.97] pointer-events-none"
        }`}
      >
        <div className="w-full bg-[#252728] border-0 md:border border-[#3A3B3C] flex flex-col h-full rounded-none md:rounded-2xl overflow-hidden">
          {/* Compact Header */}
          <div className="flex items-center justify-between px-5 py-3 border-b border-[#1C1C1D] shrink-0">
            <div className="min-w-0 pr-3">
              <div className="flex items-center gap-2 min-w-0">
                <h2
                  className="text-[15px] font-semibold text-slate-100 truncate"
                  title={active.companyName}
                >
                  {active.companyName}
                </h2>
                {active.fitScore > 0 && (
                  <span className="text-[11px] font-semibold text-[#C7F33C] tabular-nums shrink-0">
                    Fit {active.fitScore}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1.5 text-[11px] text-slate-400 truncate mt-0.5">
                <span className="truncate">{countryName || active.countryCode}</span>
                <span className="text-slate-600">·</span>
                <span className="truncate">{sourceLabel}</span>
                <span className="text-slate-600">·</span>
                <span className={`font-medium shrink-0 ${verificationMeta.cls}`}>
                  {verificationMeta.label}
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 hover:bg-[#3A3B3C] rounded-full transition-colors text-slate-400 hover:text-slate-200 shrink-0 cursor-pointer"
              aria-label="Close importer details"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Compact Action Strip */}
          <SlideOverSubBar
            leftContent={
              <div className="flex items-center gap-1.5 flex-wrap">
                {onTrackEntity && (
                  <TrackCompanyButton
                    entityId={active.id}
                    isTracked={isTracked}
                    onTrack={onTrackEntity}
                    size="sm"
                  />
                )}

                {active.crmCompanyId ? (
                  <span className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-emerald-500/12 text-emerald-300 text-[11px] font-semibold">
                    <Check className="w-3 h-3 shrink-0" />
                    <span>In CRM</span>
                  </span>
                ) : (
                  <button
                    type="button"
                    disabled={isPushing}
                    onClick={() => void handlePush()}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#C7F33C] hover:bg-[#b0d635] text-black text-[11px] font-bold transition-colors cursor-pointer disabled:opacity-40"
                  >
                    {isPushing ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Plus className="w-3 h-3" />
                    )}
                    <span>{isPushing ? "Saving..." : "Save to CRM"}</span>
                  </button>
                )}
              </div>
            }
            actions={subBarActions}
          />

          {/* High-Density Flat Borderless Body */}
          <div className="flex-1 overflow-y-auto hide-scrollbar px-5 py-3.5 space-y-4">
            {/* Section 1: Overview & Trade Signals */}
            <section className="space-y-2.5">
              {active.qualification && (
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-400">
                  <span className="font-medium text-slate-200">
                    {active.qualification.businessRole.replace(/_/g, " ")}
                  </span>
                  <span className="text-slate-600">·</span>
                  <span
                    className={
                      active.qualification.importExperience === "PROVEN"
                        ? "text-emerald-300 font-medium"
                        : active.qualification.importExperience === "LIKELY"
                          ? "text-slate-200"
                          : "text-slate-500"
                    }
                  >
                    Import: {active.qualification.importExperience}
                  </span>
                  {active.qualification.obmFit && (
                    <>
                      <span className="text-slate-600">·</span>
                      <span className="text-[#C7F33C] font-medium">OBM Fit</span>
                    </>
                  )}
                  {active.qualification.oemFit && (
                    <>
                      <span className="text-slate-600">·</span>
                      <span className="text-slate-200">OEM Fit</span>
                    </>
                  )}
                  {active.qualification.carriedOriginCountries.length > 0 && (
                    <>
                      <span className="text-slate-600">·</span>
                      <span>
                        Origins: {active.qualification.carriedOriginCountries.join(", ")}
                      </span>
                    </>
                  )}
                </div>
              )}

              {summaryText ? (
                (() => {
                  const blocks = parseSummaryBlocks(summaryText);
                  if (blocks.length >= 2) {
                    return (
                      <ul className="space-y-1.5 text-[12.5px] text-slate-200 leading-relaxed pl-3.5 list-disc marker:text-slate-500">
                        {blocks.map((line, idx) => (
                          <li key={idx}>{line}</li>
                        ))}
                      </ul>
                    );
                  }
                  return (
                    <p className="text-[12.5px] text-slate-200 leading-relaxed">
                      {blocks[0]}
                    </p>
                  );
                })()
              ) : (
                <p className="text-[12px] text-slate-500">
                  No profile summary yet — run Deep Research to evaluate this company for SB Interlab.
                </p>
              )}

              {inlineMetrics.length > 0 && (
                <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 pt-1 tabular-nums">
                  {inlineMetrics.map((m) => (
                    <div key={m.label} className="flex items-baseline gap-1.5">
                      <span className="text-[10px] uppercase tracking-wider text-slate-500">
                        {m.label}
                      </span>
                      <span
                        className={`text-[12.5px] font-semibold ${
                          m.accent ? "text-[#C7F33C]" : "text-slate-100"
                        }`}
                      >
                        {m.value}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Section 1.5: Verified Financial Profile (Official AFS PDF / Free Gov APIs) */}
            <ImporterFinancialCard
              entityId={active.id}
              companyName={active.companyName}
              countryCode={active.countryCode}
              initialProfile={active.financialProfile ?? null}
            />

            {/* Section 2: 8-Pillar SB Interlab Long-Term Partner Due-Diligence */}
            <ImporterPartnerDossierSection
              dossier={latestResearch?.partnerDossier ?? null}
              carriedOrigins={active.qualification?.carriedOriginCountries ?? []}
              carriedBrands={brandEvidenceTags}
              obmFit={active.qualification?.obmFit}
              oemFit={active.qualification?.oemFit}
              fdaSkus={fdaSkus}
              blShipments={blShipments}
              nearestPortLabel={nearestPortLabel}
              researchStatus={researchStatus}
              isQueuingResearch={isQueuingResearch}
              copiedPrompt={copiedPrompt}
              onRunDeepResearch={() => void handleQueueResearch()}
              onCopyPrompt={() => void handleCopyPrompt()}
            />

            {/* Section 3: Contact & Location (Compact 2-Col Key-Value + Collapsible Map) */}
            <section className="pt-3.5 border-t border-[#3A3B3C]/60 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Contact &amp; Location
                </h3>
                <div className="flex items-center gap-3 text-[11px]">
                  {hasCoordinates && (
                    <button
                      type="button"
                      onClick={() => setShowMap((v) => !v)}
                      className="inline-flex items-center gap-1 text-slate-400 hover:text-slate-100 transition-colors cursor-pointer"
                    >
                      <MapPin className="w-3 h-3" />
                      <span>{showMap ? "Hide Map" : "Show Map"}</span>
                      {showMap ? (
                        <ChevronUp className="w-3 h-3" />
                      ) : (
                        <ChevronDown className="w-3 h-3" />
                      )}
                    </button>
                  )}
                  {googleMapsHref && (
                    <a
                      href={googleMapsHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-slate-400 hover:text-[#C7F33C] transition-colors"
                    >
                      <span>Maps</span>
                      <ExternalLink className="w-2.5 h-2.5" />
                    </a>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-5 gap-y-2 text-[12px]">
                <div className="min-w-0">
                  <div className="text-[10px] uppercase tracking-wider text-slate-500">
                    Phone
                  </div>
                  <div className="flex items-center gap-2 mt-0.5 min-w-0">
                    {active.phone ? (
                      <a
                        href={`tel:${active.phone}`}
                        className="text-slate-200 hover:text-[#C7F33C] tabular-nums truncate"
                      >
                        {active.phone}
                      </a>
                    ) : companyWhatsappDigits ? (
                      <span className="text-slate-200 tabular-nums truncate">
                        +{companyWhatsappDigits}
                      </span>
                    ) : (
                      <span className="text-slate-500">—</span>
                    )}
                    {companyWhatsappDigits && (
                      <a
                        href={`https://wa.me/${companyWhatsappDigits}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-0.5 text-[10.5px] font-medium text-emerald-300 hover:underline shrink-0"
                      >
                        <MessageCircle className="w-3 h-3" />
                        <span>WA</span>
                      </a>
                    )}
                  </div>
                </div>

                <div className="min-w-0">
                  <div className="text-[10px] uppercase tracking-wider text-slate-500">
                    Email
                  </div>
                  <div className="mt-0.5 truncate">
                    {active.email ? (
                      <a
                        href={`mailto:${active.email}`}
                        className="text-slate-200 hover:text-[#C7F33C] truncate"
                        title={active.email}
                      >
                        {active.email}
                      </a>
                    ) : (
                      <span className="text-slate-500">—</span>
                    )}
                  </div>
                </div>

                {websiteHref && (
                  <div className="sm:col-span-2 min-w-0">
                    <div className="text-[10px] uppercase tracking-wider text-slate-500">
                      Website
                    </div>
                    <a
                      href={websiteHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[#C7F33C] hover:underline mt-0.5 break-all"
                    >
                      <Globe className="w-3 h-3 shrink-0" />
                      <span>{active.website}</span>
                      <ExternalLink className="w-2.5 h-2.5 shrink-0" />
                    </a>
                  </div>
                )}

                {active.address && (
                  <div className="sm:col-span-2 min-w-0">
                    <div className="text-[10px] uppercase tracking-wider text-slate-500">
                      Address
                    </div>
                    <p className="text-slate-300 leading-snug mt-0.5">
                      {active.address}
                    </p>
                  </div>
                )}
              </div>

              {nearestPortLabel && (
                <div className="flex items-center gap-1.5 text-[11px] text-slate-400 tabular-nums">
                  <Anchor className="w-3 h-3 text-slate-500 shrink-0" />
                  <span>Nearest Sea Port:</span>
                  <span className="text-slate-200 font-medium">{nearestPortLabel}</span>
                </div>
              )}

              {showMap && hasCoordinates && (
                <div className="pt-1">
                  <ExportLocationMap
                    mode="single"
                    pin={{
                      lat: active.latitude as number,
                      lng: active.longitude as number,
                      name: active.companyName,
                      address: active.address,
                    }}
                    nearestPort={nearestPort}
                  />
                </div>
              )}
            </section>

            {/* Section 4: Decision Makers & Contacts */}
            <section className="pt-3.5 border-t border-[#3A3B3C]/60 space-y-2">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Decision Makers &amp; Contacts
                  <span className="ml-1.5 text-slate-500 tabular-nums">
                    {totalContactsCount}
                  </span>
                </h3>
                <div className="flex items-center gap-1.5 flex-wrap">
                  {effectiveCrmAccountId && (
                    <a
                      href="/contact"
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#242D16] border border-[#688523] text-[10px] font-semibold text-[#C7F33C] hover:underline"
                    >
                      <Check className="w-2.5 h-2.5" />
                      <span>In Account</span>
                    </a>
                  )}
                  <button
                    type="button"
                    disabled={isSavingAccount !== null}
                    onClick={() => void handleSaveToAccountOnly("ACTIVE")}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#252728] border border-[#3A3B3C] hover:border-[#C7F33C] text-[10px] font-semibold text-slate-200 hover:text-[#C7F33C] disabled:opacity-40 transition-colors cursor-pointer"
                    title="Save as Active CRM Account (ON) + all contacts"
                  >
                    {isSavingAccount === "ACTIVE" ? (
                      <Loader2 className="w-2.5 h-2.5 animate-spin" />
                    ) : (
                      <Plus className="w-2.5 h-2.5" />
                    )}
                    <span>{effectiveCrmAccountId ? "Sync ON" : "Active (ON)"}</span>
                  </button>
                  <button
                    type="button"
                    disabled={isSavingAccount !== null}
                    onClick={() => void handleSaveToAccountOnly("FUTURE_POOL")}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#1C1C1D] border border-[#3A3B3C] hover:border-slate-400 text-[10px] font-medium text-slate-400 hover:text-slate-100 disabled:opacity-40 transition-colors cursor-pointer"
                    title="Save to Future Pool (OFF / Inactive) in /contact"
                  >
                    {isSavingAccount === "FUTURE_POOL" && (
                      <Loader2 className="w-2.5 h-2.5 animate-spin" />
                    )}
                    <span>Future Pool (OFF)</span>
                  </button>
                </div>
              </div>
              {accountSyncMsg && (
                <p className="text-[11px] text-[#C7F33C]">{accountSyncMsg}</p>
              )}

              {contactsList.length > 0 ? (
                <div className="space-y-2">
                  {[...personContacts, ...roleInboxContacts].map((contact) => {
                    const linkedinHref = toSafeHttpUrl(contact.linkedinUrl);
                    const waDigits = sanitizeWhatsappDigits(contact.whatsappDigits);
                    return (
                      <div
                        key={contact.id}
                        className="py-1.5 border-b border-[#3A3B3C]/35 last:border-b-0 space-y-0.5"
                      >
                        <div className="flex items-center justify-between gap-2 min-w-0">
                          <div className="flex items-center gap-2 min-w-0 text-[12px]">
                            <span className="font-medium text-slate-100 truncate">
                              {contact.fullName ||
                                contact.jobTitle ||
                                contact.department ||
                                "Corporate Desk"}
                            </span>
                            {contact.fullName && contact.jobTitle && (
                              <span className="text-[11px] text-slate-400 truncate">
                                {contact.jobTitle}
                              </span>
                            )}
                            {contact.department && (
                              <span className="text-[10px] text-slate-500 shrink-0">
                                · {contact.department}
                              </span>
                            )}
                            {contact.sourceProvider === "GMAIL_AUTO_CAPTURE" && (
                              <span className="px-1.5 py-0.2 rounded bg-[#252728] border border-[#3A3B3C] text-[9.5px] text-slate-400 shrink-0">
                                Gmail CC
                              </span>
                            )}
                          </div>
                          {linkedinHref && (
                            <a
                              href={linkedinHref}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-0.5 text-[10.5px] text-slate-400 hover:text-[#C7F33C] shrink-0"
                            >
                              <span>LinkedIn</span>
                              <ExternalLink className="w-2.5 h-2.5" />
                            </a>
                          )}
                        </div>
                        {(contact.email || contact.phone || waDigits) && (
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-400">
                            {contact.email && (
                              <a
                                href={`mailto:${contact.email}`}
                                className="inline-flex items-center gap-1 hover:text-[#C7F33C] truncate"
                              >
                                <Mail className="w-3 h-3 text-slate-500 shrink-0" />
                                <span className="truncate">{contact.email}</span>
                                {contact.emailStatus === "VERIFIED" && (
                                  <span className="text-[9.5px] text-emerald-300 font-medium">
                                    ✓
                                  </span>
                                )}
                              </a>
                            )}
                            {(contact.phone || waDigits) && (
                              <span className="inline-flex items-center gap-1 tabular-nums">
                                <Phone className="w-3 h-3 text-slate-500 shrink-0" />
                                {contact.phone ? (
                                  <a
                                    href={`tel:${contact.phone}`}
                                    className="hover:text-[#C7F33C]"
                                  >
                                    {contact.phone}
                                  </a>
                                ) : (
                                  <span>+{waDigits}</span>
                                )}
                              </span>
                            )}
                            {waDigits && (
                              <a
                                href={`https://wa.me/${waDigits}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-0.5 text-emerald-300 hover:underline"
                              >
                                <MessageCircle className="w-2.5 h-2.5" />
                                <span>WhatsApp</span>
                              </a>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : active.decisionMakers.length > 0 ? (
                <div className="space-y-1.5">
                  {active.decisionMakers.map((dm, idx) => {
                    const dmHref = toSafeHttpUrl(dm.linkedinUrl);
                    return (
                      <div
                        key={idx}
                        className="py-1 border-b border-[#3A3B3C]/35 last:border-b-0"
                      >
                        <div className="flex items-center justify-between gap-2 text-[12px]">
                          <span className="font-medium text-slate-100 truncate">
                            {dm.name}
                            {dm.title && (
                              <span className="font-normal text-slate-400">
                                {" "}
                                · {dm.title}
                              </span>
                            )}
                          </span>
                          {dmHref && (
                            <a
                              href={dmHref}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-0.5 text-[10.5px] text-slate-400 hover:text-[#C7F33C] shrink-0"
                            >
                              <span>LinkedIn</span>
                              <ExternalLink className="w-2.5 h-2.5" />
                            </a>
                          )}
                        </div>
                        {dm.snippet && (
                          <p className="text-[11px] text-slate-500 line-clamp-2 mt-0.5">
                            {dm.snippet}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="text-[11.5px] text-slate-500">
                  No contacts yet — run Deep Research or Enrich Emails from Actions.
                </p>
              )}
            </section>

            {/* Section 5: Carried Brands & Suppliers */}
            {brandEvidenceTags.length > 0 && (
              <section className="pt-3.5 border-t border-[#3A3B3C]/60 space-y-2">
                <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Carried Brands &amp; Suppliers
                </h3>
                <div className="flex flex-wrap gap-1.5">
                  {brandEvidenceTags.map((tag) => (
                    <span
                      key={tag}
                      className="px-2 py-0.5 rounded bg-[#3A3B3C]/60 text-[11px] text-slate-300"
                    >
                      {tag}
                    </span>
                  ))}
                </div>
              </section>
            )}

            {/* Section 6: Modular Email Composer (Reusable SB Paragraph Patterns + AI Opener) */}
            <ImporterPitchComposerSection
              entityId={active.id}
              companyName={active.companyName}
              countryCode={active.countryCode}
              countryName={countryName || active.countryCode}
              generalEmail={active.email}
              primaryPersonName={personContacts[0]?.fullName ?? active.decisionMakers[0]?.name ?? null}
              primaryPersonEmail={personContacts[0]?.email ?? null}
              companyWhatsappDigits={companyWhatsappDigits}
              keyRetailAccounts={latestResearch?.partnerDossier?.keyRetailAccounts ?? []}
              ai={ai as ImporterAiPitchData | null}
              isAnalyzing={isAnalyzing}
              onAnalyze={(ids) => void handleAnalyze(ids)}
            />

            {/* Section 7: Verified Evidence & Citations */}
            {latestResearch && (validCitations.length > 0 || hasSecondaryResearchSummary) && (
              <section className="pt-3.5 border-t border-[#3A3B3C]/60 space-y-2">
                <div className="flex items-center justify-between gap-2 text-[10.5px] text-slate-500">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Verified Evidence · {formatResearchChannel(latestResearch.sourceChannel)}
                  </span>
                  {formatShortDate(latestResearch.createdAt) && (
                    <span className="tabular-nums">
                      {formatShortDate(latestResearch.createdAt)}
                    </span>
                  )}
                </div>
                {hasSecondaryResearchSummary && (
                  <p className="text-[11.5px] text-slate-300 leading-relaxed">
                    {latestResearch.summary}
                  </p>
                )}
                {validCitations.length > 0 && (
                  <div className="flex flex-wrap gap-x-3 gap-y-1">
                    {validCitations.map((cite, idx) => (
                      <a
                        key={idx}
                        href={cite.href}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-[#C7F33C] truncate max-w-full"
                        title={cite.href}
                      >
                        <ExternalLink className="w-2.5 h-2.5 shrink-0" />
                        <span className="truncate">
                          {cite.title || extractHost(cite.href)}
                        </span>
                      </a>
                    ))}
                  </div>
                )}
              </section>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
