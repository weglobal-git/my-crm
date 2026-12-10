"use client";

import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import {
  Anchor,
  Building2,
  Check,
  Copy,
  ExternalLink,
  FileText,
  Globe,
  Loader2,
  Mail,
  MapPin,
  MessageCircle,
  Package,
  Phone,
  Plus,
  ShieldCheck,
  Sparkles,
  Trash2,
  User,
  Users,
  UserSearch,
  X,
} from "lucide-react";
import { SlideOverSubBar, type SubBarActionItem } from "@/components/ui/SlideOverSubBar";
import {
  findNearestCountryPort,
  formatPortDistanceKm,
} from "@/lib/plan/core/country-ports";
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
  onAnalyze: (importerId: string) => Promise<void>;
  onPushToCrm: (importerId: string) => Promise<void>;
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
  SG_HSA: "SG HSA Registry",
  SG_ACRA: "SG ACRA Registry",
  MY_NPRA: "MY NPRA Registry",
  ID_BPOM: "ID BPOM Registry",
  PH_FDA: "PH FDA Registry",
  NG_NAFDAC: "NG NAFDAC Registry",
  FR_INSEE: "FR INSEE Registry",
  NO_BRREG: "NO BRREG Registry",
  FI_PRH: "FI PRH Registry",
  UK_CH: "UK Companies House",
  AU_ABR: "AU ABR Registry",
  JP_NTA: "JP NTA Registry",
  GOV_REGISTRY: "Gov Registry",
  TH_MOC: "TH MOC",
  GOOGLE_PLACES: "Google Maps B2B",
  MANUAL_INTAKE: "Manual Intake",
  SERP_DISTRIBUTOR: "Web B2B",
  AI_RESEARCH: "AI Research",
  ANTIGRAVITY_LOCAL_AGENT: "Local AI ($0)",
};

function formatVerificationBadge(status?: string): { label: string; cls: string } {
  switch (status) {
    case "VERIFIED_GOV":
      return {
        label: "Gov Verified",
        cls: "bg-emerald-500/15 text-emerald-300 border-emerald-500/35",
      };
    case "VERIFIED_BL":
      return {
        label: "B/L Verified",
        cls: "bg-[#C7F33C]/15 text-[#C7F33C] border-[#C7F33C]/35",
      };
    case "HUMAN_VERIFIED":
      return {
        label: "Human Verified",
        cls: "bg-[#C7F33C]/15 text-[#C7F33C] border-[#C7F33C]/35",
      };
    case "AI_ENRICHED":
      return {
        label: "AI Enriched",
        cls: "bg-sky-500/15 text-sky-300 border-sky-500/35",
      };
    case "QUARANTINED_PENDING_REVIEW":
      return {
        label: "Pending Review",
        cls: "bg-amber-500/15 text-amber-300 border-amber-500/35",
      };
    default:
      return {
        label: "Unverified",
        cls: "bg-[#252728] text-slate-400 border-[#4E4F50]",
      };
  }
}

function formatResearchChannel(channel: string): string {
  if (channel === "LOCAL_ANTIGRAVITY_CRON") return "Local AI ($0)";
  if (channel === "WEB_GEMINI_API" || channel === "WEB_AI" || channel === "GEMINI_SEARCH") {
    return "Web AI";
  }
  return channel.replace(/_/g, " ");
}

function formatReviewStatus(status: string): { label: string; cls: string } {
  if (status === "APPROVED") {
    return { label: "Approved", cls: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30" };
  }
  if (status === "PENDING_REVIEW") {
    return { label: "Pending Review", cls: "bg-amber-500/15 text-amber-300 border-amber-500/30" };
  }
  return {
    label: status.replace(/_/g, " "),
    cls: "bg-[#3A3B3C] text-slate-300 border-[#4E4F50]",
  };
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
  if (hasScheme && !/^https?:\/\//i.test(trimmed)) {
    return null;
  }
  if (!hasScheme && (/^[/\\]/.test(trimmed) || /\s/.test(trimmed))) {
    return null;
  }
  const candidate = hasScheme ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(candidate);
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

function buildFallbackAntigravityPrompt(companyName: string, countryCode: string): string {
  return `Run priority deep research for queued SB Interlab export importer "${companyName}" (${countryCode}) using: npm --prefix /Users/light/my-crm run export-job:claim -- --job deep_company_research --country ${countryCode} --limit 1, research via search_web and export-job:fetch-page, and ingest via export-job:ingest.`;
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
  onQueueDeepResearch,
  onPromptCopied,
  onDismiss,
}: ImporterDetailDrawerProps) {
  const [mounted, setMounted] = useState(false);
  const [internalIsOpen, setInternalIsOpen] = useState(false);
  const [displayImporter, setDisplayImporter] = useState<ImporterDrawerRow | null>(importer);

  const [isEnriching, setIsEnriching] = useState(false);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isPushing, setIsPushing] = useState(false);
  const [isQueuingResearch, setIsQueuingResearch] = useState(false);
  const [isDismissing, setIsDismissing] = useState(false);
  const [copiedPitch, setCopiedPitch] = useState(false);
  const [copiedWhatsapp, setCopiedWhatsapp] = useState(false);
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [localPromptOverride, setLocalPromptOverride] = useState<{
    id: string;
    prompt: string;
  } | null>(null);

  // Render-time sync so closing animation retains the last non-null importer data
  if (importer && importer !== displayImporter) {
    setDisplayImporter(importer);
  }

  useEffect(() => {
    if (isOpen) {
      queueMicrotask(() => setMounted(true));
      const timer = setTimeout(() => setInternalIsOpen(true), 10);
      return () => clearTimeout(timer);
    } else {
      queueMicrotask(() => setInternalIsOpen(false));
      const timer = setTimeout(() => setMounted(false), 300);
      return () => clearTimeout(timer);
    }
  }, [isOpen]);

  // Capture-phase Escape handler so Esc closes ONLY ImporterDetailDrawer, never CountryDetailDrawer underneath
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

  const verificationMeta = formatVerificationBadge(active.verificationStatus);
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

  const hasTradeMetrics = Boolean(
    (active.shipmentCount && active.shipmentCount > 0) ||
      (active.avgShipmentUsd && active.avgShipmentUsd > 0) ||
      (active.totalValueUsd && active.totalValueUsd > 0)
  );

  const brandEvidenceTags = Array.from(
    new Set([...active.topSuppliers, ...active.brandsOrProducts].map((s) => s.trim()).filter(Boolean))
  ).slice(0, 14);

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
  const googleMapsCoordsHref = hasCoordinates
    ? `https://www.google.com/maps/search/?api=1&query=${active.latitude},${active.longitude}`
    : null;
  const googleMapsSearchHref =
    !hasCoordinates && active.address
      ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
          `${active.companyName}, ${active.address}`
        )}`
      : null;
  const hasAnyContactField = Boolean(
    active.phone ||
      companyWhatsappDigits ||
      active.email ||
      websiteHref ||
      active.address ||
      hasCoordinates
  );

  const handleEnrich = async () => {
    setIsEnriching(true);
    try {
      await onEnrich(active.id);
    } finally {
      setIsEnriching(false);
    }
  };

  const handleAnalyze = async () => {
    setIsAnalyzing(true);
    try {
      await onAnalyze(active.id);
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

  const handleQueueResearch = async () => {
    setIsQueuingResearch(true);
    try {
      const prompt = await onQueueDeepResearch(active.id);
      if (prompt) {
        setLocalPromptOverride({ id: active.id, prompt });
      }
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

  const handleCopyPitch = async () => {
    if (!ai?.pitchMessage) return;
    await navigator.clipboard.writeText(
      `${ai.pitchEmailSubject ? `Subject: ${ai.pitchEmailSubject}\n\n` : ""}${ai.pitchMessage}`
    );
    setCopiedPitch(true);
    setTimeout(() => setCopiedPitch(false), 1800);
  };

  const handleCopyWhatsapp = async () => {
    if (!ai?.whatsappOpener) return;
    await navigator.clipboard.writeText(ai.whatsappOpener);
    setCopiedWhatsapp(true);
    setTimeout(() => setCopiedWhatsapp(false), 1800);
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
      label: "Generate AI Pitch",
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

  const latestResearch = active.latestResearch ?? null;
  const validCitations = latestResearch
    ? latestResearch.citations
        .map((c) => {
          const safeHref = toSafeHttpUrl(c.url);
          return safeHref ? { title: c.title ?? null, href: safeHref } : null;
        })
        .filter((c): c is { title: string | null; href: string } => c !== null)
    : [];

  return (
    <>
      {/* Backdrop — clicking outside closes ONLY ImporterDetailDrawer (keeps CountryDetailDrawer open underneath) */}
      <div
        className={`fixed inset-0 bg-black/50 backdrop-blur-sm z-[120] transition-opacity duration-300 ${
          internalIsOpen ? "opacity-100" : "opacity-0 pointer-events-none"
        }`}
        onClick={onClose}
      />

      {/* Nested Floating Secondary Slide-Over (540px vs 650px CountryDetailDrawer) */}
      <div
        className={`fixed inset-0 md:inset-y-4 md:right-4 md:left-auto md:mx-0 w-full md:w-[540px] md:max-w-[calc(100vw-32px)] z-[121] flex transition-all duration-300 ease-[cubic-bezier(0.23,1,0.32,1)] md:origin-right ${
          internalIsOpen
            ? "opacity-100 translate-y-0 md:translate-x-0 scale-100"
            : "opacity-0 translate-y-4 md:translate-y-0 md:translate-x-8 scale-[0.97] pointer-events-none"
        }`}
      >
        <div className="w-full bg-[#252728] border-0 md:border border-[#3A3B3C] flex flex-col h-full rounded-none md:rounded-2xl overflow-hidden">
          {/* Header */}
          <div className="flex items-center justify-between px-5 py-3.5 border-b border-[#1C1C1D] shrink-0 bg-[#252728]">
            <div className="flex items-center gap-3 min-w-0 pr-3">
              <div className="w-9 h-9 rounded-xl bg-[#3A3B3C] border border-[#4E4F50] flex items-center justify-center shrink-0">
                <Building2 className="w-4 h-4 text-[#C7F33C]" />
              </div>
              <div className="flex flex-col min-w-0">
                <h2 className="text-sm font-bold text-slate-100 truncate" title={active.companyName}>
                  {active.companyName}
                </h2>
                <div className="flex items-center gap-1.5 text-xs text-slate-400 truncate mt-0.5">
                  <span className="truncate">
                    {countryName || active.countryCode} · {sourceLabel}
                  </span>
                  <span className="text-slate-600">·</span>
                  <span
                    className={`inline-flex items-center px-1.5 py-px rounded border text-[10px] font-semibold shrink-0 ${verificationMeta.cls}`}
                  >
                    {verificationMeta.label}
                  </span>
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-2 hover:bg-[#3A3B3C] rounded-full transition-colors text-slate-400 hover:text-slate-200 shrink-0 cursor-pointer"
              aria-label="Close importer details"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* SubBar: Left = Deep Research ($0 Free AI) + Save to CRM | Right = Actions dropdown */}
          <SlideOverSubBar
            leftContent={
              <div className="flex items-center gap-1.5 flex-wrap">
                {researchStatus === "QUEUED" ? (
                  <div className="inline-flex items-center gap-1">
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#C7F33C]/15 border border-[#C7F33C]/40 text-[#C7F33C] text-xs font-semibold">
                      <Sparkles className="w-3.5 h-3.5 shrink-0" />
                      <span>Queued (Free AI)</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleCopyPrompt()}
                      title="Copy Antigravity prompt to run immediately"
                      aria-label="Copy Antigravity deep research prompt"
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[#3A3B3C] border border-[#4E4F50] text-slate-200 hover:text-[#C7F33C] hover:border-[#C7F33C]/50 text-xs font-semibold transition-colors cursor-pointer"
                    >
                      {copiedPrompt ? (
                        <Check className="w-3.5 h-3.5 text-[#C7F33C]" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      <span className="hidden sm:inline">{copiedPrompt ? "Copied" : "Copy Prompt"}</span>
                    </button>
                  </div>
                ) : researchStatus === "IN_FLIGHT" ? (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-sky-500/15 border border-sky-500/35 text-sky-300 text-xs font-semibold">
                    <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                    <span>Researching...</span>
                  </span>
                ) : (
                  <button
                    type="button"
                    disabled={isQueuingResearch}
                    onClick={() => void handleQueueResearch()}
                    title="Queue priority research via Antigravity Free AI ($0)"
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#3A3B3C] border border-[#4E4F50] text-slate-100 hover:text-[#C7F33C] hover:border-[#C7F33C]/60 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-40"
                  >
                    {isQueuingResearch ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-[#C7F33C]" />
                    ) : (
                      <Sparkles className="w-3.5 h-3.5 text-[#C7F33C]" />
                    )}
                    <span>Deep Research</span>
                  </button>
                )}

                {active.crmCompanyId ? (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/35 text-emerald-300 text-xs font-semibold">
                    <Check className="w-3.5 h-3.5 shrink-0" />
                    <span>Saved in CRM</span>
                  </span>
                ) : (
                  <button
                    type="button"
                    disabled={isPushing}
                    onClick={() => void handlePush()}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#C7F33C] hover:bg-[#b0d635] text-black text-xs font-bold transition-colors cursor-pointer disabled:opacity-40"
                  >
                    {isPushing ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Plus className="w-3.5 h-3.5" />
                    )}
                    <span>{isPushing ? "Saving..." : "Save to CRM"}</span>
                  </button>
                )}
              </div>
            }
            actions={subBarActions}
          />

          {/* Single-Page Vertically Scrollable Body (DealCardInfoTab card pattern) */}
          <div className="flex-1 overflow-y-auto custom-scrollbar p-5 space-y-5">
            {/* Section 1: Qualification & Trade Overview */}
            <div className="bg-[#3A3B3C] border border-[#4E4F50] rounded-2xl p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-bold text-slate-100 uppercase tracking-wider flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-[#C7F33C]" />
                  <span>Qualification &amp; Trade Overview</span>
                </h3>
                {active.fitScore > 0 && (
                  <span className="text-[10px] font-bold px-2.5 py-0.5 rounded-full bg-[#252728] text-[#C7F33C] border border-[#C7F33C]/35 tabular-nums">
                    Fit {active.fitScore}/100
                  </span>
                )}
              </div>

              {/* Role / Experience / OBM / OEM / Verification Pills */}
              <div className="flex flex-wrap items-center gap-1.5">
                {active.qualification && (
                  <>
                    <span className="text-[10px] font-semibold px-2.5 py-0.5 rounded-full bg-[#252728] text-slate-200 border border-[#4E4F50]">
                      {active.qualification.businessRole.replace(/_/g, " ")}
                    </span>
                    <span
                      className={`text-[10px] font-semibold px-2.5 py-0.5 rounded-full border ${
                        active.qualification.importExperience === "PROVEN"
                          ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/35"
                          : active.qualification.importExperience === "LIKELY"
                            ? "bg-amber-500/15 text-amber-300 border-amber-500/35"
                            : "bg-[#252728] text-slate-400 border-[#4E4F50]"
                      }`}
                    >
                      Import: {active.qualification.importExperience}
                    </span>
                    {active.qualification.obmFit && (
                      <span className="text-[10px] font-semibold px-2.5 py-0.5 rounded-full bg-[#C7F33C]/10 text-[#C7F33C] border border-[#C7F33C]/30">
                        OBM Fit
                      </span>
                    )}
                    {active.qualification.oemFit && (
                      <span className="text-[10px] font-semibold px-2.5 py-0.5 rounded-full bg-sky-500/10 text-sky-300 border border-sky-500/30">
                        OEM Fit
                      </span>
                    )}
                  </>
                )}
                <span
                  className={`text-[10px] font-semibold px-2.5 py-0.5 rounded-full border ${verificationMeta.cls}`}
                >
                  {verificationMeta.label}
                </span>
              </div>

              {/* Qualification Summary (DB text rendered as stored) */}
              {active.qualification?.summaryTh ? (
                <div className="bg-[#252728] p-3.5 rounded-xl border border-[#4E4F50]/60 space-y-2">
                  <p className="text-xs text-slate-200 leading-relaxed">
                    {active.qualification.summaryTh}
                  </p>
                  {active.qualification.carriedOriginCountries.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-[#3A3B3C]">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mr-1">
                        Carried Origins:
                      </span>
                      {active.qualification.carriedOriginCountries.map((origin) => (
                        <span
                          key={origin}
                          className="text-[10px] font-medium px-2 py-0.5 rounded-md bg-[#3A3B3C] text-slate-200"
                        >
                          {origin}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <div className="bg-[#252728] p-3.5 rounded-xl border border-[#4E4F50]/60 text-xs text-slate-400">
                  No qualification summary yet — run Deep Research above to analyze this company.
                </div>
              )}

              {/* Trade Metrics — ONLY rendered when at least one metric is > 0 */}
              {hasTradeMetrics && (
                <div className="grid grid-cols-3 gap-2.5 tabular-nums">
                  <div className="flex flex-col gap-1 bg-[#252728] p-3 rounded-xl border border-[#4E4F50]/60">
                    <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider">
                      Shipments / SKUs
                    </span>
                    <span className="text-sm font-bold text-slate-100">
                      {active.shipmentCount && active.shipmentCount > 0
                        ? active.shipmentCount.toLocaleString()
                        : "—"}
                    </span>
                  </div>
                  <div className="flex flex-col gap-1 bg-[#252728] p-3 rounded-xl border border-[#4E4F50]/60">
                    <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider">
                      Avg / Shipment
                    </span>
                    <span className="text-sm font-bold text-slate-100">
                      {active.avgShipmentUsd && active.avgShipmentUsd > 0
                        ? `$${active.avgShipmentUsd.toLocaleString()}`
                        : "—"}
                    </span>
                  </div>
                  <div className="flex flex-col gap-1 bg-[#252728] p-3 rounded-xl border border-[#4E4F50]/60">
                    <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider">
                      Total Value USD
                    </span>
                    <span className="text-sm font-bold text-[#C7F33C]">
                      {active.totalValueUsd && active.totalValueUsd > 0
                        ? `$${active.totalValueUsd.toLocaleString()}`
                        : "—"}
                    </span>
                  </div>
                </div>
              )}
            </div>

            {/* Section 2: Contact Information */}
            <div className="bg-[#3A3B3C] border border-[#4E4F50] rounded-2xl p-5 space-y-3">
              <h3 className="text-xs font-bold text-slate-100 uppercase tracking-wider flex items-center gap-2">
                <Building2 className="w-4 h-4 text-slate-400" />
                <span>Contact Information</span>
              </h3>

              {!hasAnyContactField ? (
                <div className="text-xs text-slate-400 bg-[#252728] p-3.5 rounded-xl border border-[#4E4F50]/50 text-center">
                  No contact details recorded yet — run Deep Research or Enrich Emails (Hunter / Apollo) from Actions.
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {/* Phone + Verified Mobile WhatsApp */}
                    <div className="flex flex-col gap-1.5 bg-[#252728] p-3.5 rounded-xl border border-[#4E4F50]/60">
                      <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider flex items-center gap-1.5">
                        <Phone className="w-3 h-3 text-slate-400" />
                        <span>Phone</span>
                      </span>
                      <div className="flex items-center justify-between gap-2 min-w-0">
                        {active.phone ? (
                          <a
                            href={`tel:${active.phone}`}
                            className="text-xs text-slate-200 hover:text-[#C7F33C] transition-colors font-medium tabular-nums truncate"
                          >
                            {active.phone}
                          </a>
                        ) : companyWhatsappDigits ? (
                          <span className="text-xs text-slate-200 font-medium tabular-nums truncate">
                            +{companyWhatsappDigits}
                          </span>
                        ) : (
                          <span className="text-xs text-slate-500 italic">Not available</span>
                        )}

                        {companyWhatsappDigits && (
                          <a
                            href={`https://wa.me/${companyWhatsappDigits}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-950/70 border border-emerald-500/40 text-[10px] font-semibold text-emerald-300 hover:bg-emerald-900/60 shrink-0 transition-colors"
                          >
                            <MessageCircle className="w-3 h-3" />
                            <span>WhatsApp</span>
                          </a>
                        )}
                      </div>
                    </div>

                    {/* Email */}
                    <div className="flex flex-col gap-1.5 bg-[#252728] p-3.5 rounded-xl border border-[#4E4F50]/60">
                      <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider flex items-center gap-1.5">
                        <Mail className="w-3 h-3 text-slate-400" />
                        <span>Email</span>
                      </span>
                      {active.email ? (
                        <a
                          href={`mailto:${active.email}`}
                          className="text-xs text-slate-200 hover:text-[#C7F33C] transition-colors font-medium truncate"
                          title={active.email}
                        >
                          {active.email}
                        </a>
                      ) : (
                        <span className="text-xs text-slate-500 italic">Not available</span>
                      )}
                    </div>
                  </div>

                  {websiteHref && (
                    <div className="flex flex-col gap-1.5 bg-[#252728] p-3.5 rounded-xl border border-[#4E4F50]/60">
                      <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider flex items-center gap-1.5">
                        <Globe className="w-3 h-3 text-slate-400" />
                        <span>Website</span>
                      </span>
                      <a
                        href={websiteHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-xs text-[#C7F33C] hover:underline font-medium inline-flex items-center gap-1.5 break-all"
                      >
                        <span>{active.website}</span>
                        <ExternalLink className="w-3 h-3 shrink-0" />
                      </a>
                    </div>
                  )}

                  {(active.address || hasCoordinates) && (
                    <div className="flex flex-col gap-2.5 bg-[#252728] p-3.5 rounded-xl border border-[#4E4F50]/60">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider flex items-center gap-1.5">
                          <MapPin className="w-3 h-3 text-slate-400" />
                          <span>Location</span>
                        </span>
                        {googleMapsCoordsHref ? (
                          <a
                            href={googleMapsCoordsHref}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#C7F33C] hover:underline shrink-0"
                          >
                            <span>Open in Google Maps</span>
                            <ExternalLink className="w-3 h-3 shrink-0" />
                          </a>
                        ) : googleMapsSearchHref ? (
                          <a
                            href={googleMapsSearchHref}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#C7F33C] hover:underline shrink-0"
                          >
                            <span>Search in Google Maps</span>
                            <ExternalLink className="w-3 h-3 shrink-0" />
                          </a>
                        ) : null}
                      </div>

                      {active.address && (
                        <p className="text-xs text-slate-200 leading-relaxed">{active.address}</p>
                      )}

                      {nearestPort && (
                        <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-[#3A3B3C] border border-[#4E4F50] text-[11px] text-slate-200 tabular-nums">
                          <Anchor className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
                          <span className="truncate">
                            <span className="text-slate-400">Nearest Sea Port: </span>
                            <span className="font-semibold text-slate-100">
                              {nearestPort.port.name} ({nearestPort.port.code})
                            </span>
                            <span className="text-slate-500"> · </span>
                            <span className="font-mono font-semibold text-[#C7F33C]">
                              {formatPortDistanceKm(nearestPort.distanceKm)}
                            </span>
                          </span>
                        </div>
                      )}

                      {hasCoordinates && (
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
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Section 3: Decision Makers & Contacts */}
            <div className="bg-[#3A3B3C] border border-[#4E4F50] rounded-2xl p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold text-slate-100 uppercase tracking-wider flex items-center gap-2">
                  <Users className="w-4 h-4 text-slate-400" />
                  <span>Decision Makers &amp; Contacts</span>
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-[#252728] text-slate-300 border border-[#4E4F50] tabular-nums">
                    {totalContactsCount}
                  </span>
                </h3>
              </div>

              {contactsList.length > 0 ? (
                <div className="space-y-3">
                  {/* Named PERSON Executives */}
                  {personContacts.length > 0 && (
                    <div className="space-y-2.5">
                      {personContacts.map((contact) => {
                        const linkedinHref = toSafeHttpUrl(contact.linkedinUrl);
                        const contactWaDigits = sanitizeWhatsappDigits(contact.whatsappDigits);
                        return (
                          <div
                            key={contact.id}
                            className="bg-[#252728] border border-[#4E4F50]/60 rounded-xl p-3.5 flex flex-col gap-2.5"
                          >
                            <div className="flex items-start gap-2.5">
                              <div className="w-8 h-8 rounded-full shrink-0 border border-[#4E4F50] bg-[#3A3B3C] flex items-center justify-center">
                                <User className="w-4 h-4 text-slate-400" />
                              </div>
                              <div className="flex flex-col min-w-0 flex-1">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-xs font-bold text-slate-100 truncate">
                                    {contact.fullName || contact.jobTitle || "Executive Contact"}
                                  </span>
                                  {linkedinHref && (
                                    <a
                                      href={linkedinHref}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="inline-flex items-center gap-1 text-[10px] font-semibold text-sky-400 hover:text-sky-300 shrink-0"
                                      title="Open LinkedIn profile"
                                    >
                                      <span>LinkedIn</span>
                                      <ExternalLink className="w-3 h-3" />
                                    </a>
                                  )}
                                </div>
                                <div className="flex items-center gap-1.5 flex-wrap mt-1">
                                  {contact.jobTitle && (
                                    <span className="text-[10px] px-2 py-0.5 rounded-md bg-[#3A3B3C] text-slate-300 font-medium">
                                      {contact.jobTitle}
                                    </span>
                                  )}
                                  {contact.department && (
                                    <span className="text-[10px] px-2 py-0.5 rounded-md bg-sky-500/10 text-sky-300 border border-sky-500/20 font-medium">
                                      {contact.department}
                                    </span>
                                  )}
                                </div>
                              </div>
                            </div>

                            {(contact.email || contact.phone || contactWaDigits) && (
                              <div className="flex flex-col gap-1.5 pt-2 border-t border-[#3A3B3C]/70 text-[11px]">
                                {contact.email && (
                                  <div className="flex items-center justify-between gap-2 min-w-0">
                                    <a
                                      href={`mailto:${contact.email}`}
                                      className="inline-flex items-center gap-1.5 text-slate-200 hover:text-[#C7F33C] truncate transition-colors"
                                    >
                                      <Mail className="w-3 h-3 text-slate-400 shrink-0" />
                                      <span className="truncate">{contact.email}</span>
                                    </a>
                                    {contact.emailStatus === "VERIFIED" && (
                                      <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 shrink-0">
                                        Verified
                                      </span>
                                    )}
                                  </div>
                                )}
                                {(contact.phone || contactWaDigits) && (
                                  <div className="flex items-center justify-between gap-2 min-w-0">
                                    <div className="inline-flex items-center gap-1.5 text-slate-300 tabular-nums truncate">
                                      <Phone className="w-3 h-3 text-slate-400 shrink-0" />
                                      {contact.phone ? (
                                        <a
                                          href={`tel:${contact.phone}`}
                                          className="hover:text-[#C7F33C] transition-colors truncate"
                                        >
                                          {contact.phone}
                                        </a>
                                      ) : (
                                        <span>+{contactWaDigits}</span>
                                      )}
                                    </div>
                                    {contactWaDigits && (
                                      <a
                                        href={`https://wa.me/${contactWaDigits}`}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-950/70 border border-emerald-500/40 text-[10px] font-semibold text-emerald-300 hover:bg-emerald-900/60 shrink-0 transition-colors"
                                      >
                                        <MessageCircle className="w-2.5 h-2.5" />
                                        <span>WhatsApp</span>
                                      </a>
                                    )}
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Corporate ROLE_INBOX Contacts */}
                  {roleInboxContacts.length > 0 && (
                    <div className="space-y-2">
                      {personContacts.length > 0 && (
                        <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 pt-1">
                          Corporate &amp; Department Inboxes
                        </div>
                      )}
                      {roleInboxContacts.map((contact) => {
                        const inboxWaDigits = sanitizeWhatsappDigits(contact.whatsappDigits);
                        return (
                          <div
                            key={contact.id}
                            className="bg-[#252728] border border-[#4E4F50]/60 rounded-xl p-3 flex flex-col gap-1.5 text-xs"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold text-slate-200 truncate">
                                {contact.fullName ||
                                  contact.jobTitle ||
                                  contact.department ||
                                  "Corporate Desk"}
                              </span>
                              {contact.department && (
                                <span className="text-[10px] px-2 py-0.5 rounded-md bg-[#3A3B3C] text-slate-300 shrink-0">
                                  {contact.department}
                                </span>
                              )}
                            </div>
                            {contact.email && (
                              <div className="flex items-center justify-between gap-2 min-w-0 text-[11px]">
                                <a
                                  href={`mailto:${contact.email}`}
                                  className="inline-flex items-center gap-1.5 text-slate-300 hover:text-[#C7F33C] truncate transition-colors"
                                >
                                  <Mail className="w-3 h-3 text-slate-400 shrink-0" />
                                  <span className="truncate">{contact.email}</span>
                                </a>
                                {contact.emailStatus === "VERIFIED" && (
                                  <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 shrink-0">
                                    Verified
                                  </span>
                                )}
                              </div>
                            )}
                            {(contact.phone || inboxWaDigits) && (
                              <div className="flex items-center justify-between gap-2 min-w-0 text-[11px]">
                                <span className="inline-flex items-center gap-1.5 text-slate-300 tabular-nums truncate">
                                  <Phone className="w-3 h-3 text-slate-400 shrink-0" />
                                  {contact.phone || `+${inboxWaDigits}`}
                                </span>
                                {inboxWaDigits && (
                                  <a
                                    href={`https://wa.me/${inboxWaDigits}`}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-950/70 border border-emerald-500/40 text-[10px] font-semibold text-emerald-300 hover:bg-emerald-900/60 shrink-0 transition-colors"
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
                  )}
                </div>
              ) : active.decisionMakers.length > 0 ? (
                <div className="space-y-2.5">
                  {active.decisionMakers.map((dm, idx) => {
                    const dmHref = toSafeHttpUrl(dm.linkedinUrl);
                    return (
                      <div
                        key={idx}
                        className="bg-[#252728] border border-[#4E4F50]/60 rounded-xl p-3.5 space-y-1.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-slate-100">{dm.name}</span>
                          {dmHref && (
                            <a
                              href={dmHref}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-[10px] font-semibold text-sky-400 hover:text-sky-300 shrink-0"
                            >
                              <span>LinkedIn</span>
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          )}
                        </div>
                        {dm.title && <div className="text-[11px] text-slate-300">{dm.title}</div>}
                        {dm.snippet && (
                          <p className="text-[11px] text-slate-400 line-clamp-2">{dm.snippet}</p>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="text-xs text-slate-400 bg-[#252728] p-4 rounded-xl border border-[#4E4F50]/50 text-center space-y-1">
                  <p className="font-medium text-slate-300">No decision makers discovered yet</p>
                  <p className="text-[11px] text-slate-500">
                    Click Deep Research (Free AI) above or select Enrich Emails (Hunter / Apollo) from Actions.
                  </p>
                </div>
              )}
            </div>

            {/* Section 4: Brands & Evidence (only shown when non-empty) */}
            {brandEvidenceTags.length > 0 && (
              <div className="bg-[#3A3B3C] border border-[#4E4F50] rounded-2xl p-5 space-y-3">
                <h3 className="text-xs font-bold text-slate-100 uppercase tracking-wider flex items-center gap-2">
                  <Package className="w-4 h-4 text-slate-400" />
                  <span>Brands &amp; Evidence</span>
                </h3>
                <div className="flex flex-wrap gap-1.5">
                  {brandEvidenceTags.map((tag) => (
                    <span
                      key={tag}
                      className="px-2.5 py-1 rounded-lg bg-[#252728] border border-[#4E4F50]/60 text-xs text-slate-200"
                    >
                      {tag}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {/* Section 5: AI Sales Pitch & Deep Research */}
            <div className="bg-[#3A3B3C] border border-[#4E4F50] rounded-2xl p-5 space-y-4">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <h3 className="text-xs font-bold text-slate-100 uppercase tracking-wider flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-[#C7F33C]" />
                  <span>AI Sales Pitch &amp; Deep Research</span>
                </h3>
                <div className="flex items-center gap-2">
                  {ai && (
                    <button
                      type="button"
                      disabled={isAnalyzing}
                      onClick={() => void handleAnalyze()}
                      className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#252728] hover:bg-[#4E4F50] border border-[#4E4F50] text-[10px] font-semibold text-slate-200 cursor-pointer transition-colors disabled:opacity-40"
                      title="Regenerate pitch using latest contacts, port distance & non-competing categories"
                    >
                      {isAnalyzing ? (
                        <Loader2 className="w-3 h-3 animate-spin text-[#C7F33C]" />
                      ) : (
                        <Sparkles className="w-3 h-3 text-[#C7F33C]" />
                      )}
                      <span>{isAnalyzing ? "Refreshing..." : "Regenerate"}</span>
                    </button>
                  )}
                  {typeof ai?.fitScore === "number" && (
                    <span className="px-2.5 py-0.5 rounded-full bg-[#C7F33C] text-black font-bold text-[10px] tabular-nums">
                      Pitch Fit {ai.fitScore}/100
                    </span>
                  )}
                </div>
              </div>

              {/* AI Sales Pitch */}
              {ai ? (
                <div className="space-y-3 text-xs">
                  {ai.profileSummary && (
                    <p className="text-xs text-slate-200 leading-relaxed">{ai.profileSummary}</p>
                  )}

                  {ai.positioningAngle && (
                    <div className="rounded-xl bg-[#252728] border border-[#4E4F50]/60 px-3 py-2 text-[11px] text-slate-300 leading-relaxed">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-sky-300 mr-1.5">
                        Positioning:
                      </span>
                      {ai.positioningAngle}
                    </div>
                  )}

                  {ai.recommendedCategories && ai.recommendedCategories.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                          Recommended Non-Competing Categories
                        </div>
                        {ai.portfolioUrl && toSafeHttpUrl(ai.portfolioUrl) && (
                          <a
                            href={toSafeHttpUrl(ai.portfolioUrl)!}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[10px] font-semibold text-[#C7F33C] hover:underline"
                          >
                            <span>Full Carebeau Portfolio</span>
                            <ExternalLink className="w-2.5 h-2.5" />
                          </a>
                        )}
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {ai.recommendedCategories.map((cat, idx) => (
                          <span
                            key={idx}
                            className="px-2.5 py-1 rounded-lg bg-[#252728] text-sky-300 border border-sky-500/30 text-[11px]"
                          >
                            {cat}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  {ai.recommendedCarebeauSkus && ai.recommendedCarebeauSkus.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                        Reference SB SKUs
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {ai.recommendedCarebeauSkus.map((sku, idx) => (
                          <span
                            key={idx}
                            className="px-2.5 py-1 rounded-lg bg-[#252728] text-[#C7F33C] border border-[#C7F33C]/30 text-[11px]"
                          >
                            {sku}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  {ai.pitchMessage && (
                    <div className="rounded-xl bg-[#252728] border border-[#4E4F50]/60 p-4 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                            Day-0 Plain-Text Email
                            {ai.targetContactName ? ` · To ${ai.targetContactName}` : ""}
                          </div>
                          <div className="text-xs font-bold text-slate-100 truncate mt-0.5">
                            {ai.pitchEmailSubject || "Outreach Pitch"}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleCopyPitch()}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#3A3B3C] border border-[#4E4F50] text-[11px] font-semibold text-slate-200 hover:text-white shrink-0 cursor-pointer transition-colors"
                        >
                          {copiedPitch ? (
                            <Check className="w-3 h-3 text-[#C7F33C]" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                          <span>{copiedPitch ? "Copied" : "Copy Email"}</span>
                        </button>
                      </div>
                      <p className="text-xs text-slate-300 whitespace-pre-line leading-relaxed">
                        {ai.pitchMessage}
                      </p>
                    </div>
                  )}

                  {ai.whatsappOpener && (
                    <div className="rounded-xl bg-[#252728] border border-emerald-500/30 p-3.5 space-y-2">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-emerald-300">
                          <MessageCircle className="w-3 h-3" />
                          <span>Day-2 WhatsApp Follow-Up</span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void handleCopyWhatsapp()}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-[#3A3B3C] border border-[#4E4F50] text-[10px] font-semibold text-slate-200 hover:text-white cursor-pointer transition-colors"
                          >
                            {copiedWhatsapp ? (
                              <Check className="w-3 h-3 text-[#C7F33C]" />
                            ) : (
                              <Copy className="w-3 h-3" />
                            )}
                            <span>{copiedWhatsapp ? "Copied" : "Copy"}</span>
                          </button>
                          {companyWhatsappDigits && (
                            <a
                              href={`https://wa.me/${companyWhatsappDigits}?text=${encodeURIComponent(
                                ai.whatsappOpener
                              )}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg bg-emerald-950/70 border border-emerald-500/40 text-[10px] font-semibold text-emerald-300 hover:bg-emerald-900/60 transition-colors"
                            >
                              <MessageCircle className="w-3 h-3" />
                              <span>Open WhatsApp</span>
                            </a>
                          )}
                        </div>
                      </div>
                      <p className="text-xs text-slate-300 whitespace-pre-line leading-relaxed">
                        {ai.whatsappOpener}
                      </p>
                    </div>
                  )}
                </div>
              ) : (
                <div className="rounded-xl bg-[#252728] border border-[#4E4F50]/60 p-4 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-200">No AI outreach pitch yet</p>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      Draft a tailored B2B sales pitch and SKU recommendation for this buyer.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={isAnalyzing}
                    onClick={() => void handleAnalyze()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#3A3B3C] hover:bg-[#4E4F50] border border-[#4E4F50] text-xs font-semibold text-slate-100 shrink-0 cursor-pointer transition-colors disabled:opacity-40"
                  >
                    {isAnalyzing ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-[#C7F33C]" />
                    ) : (
                      <Sparkles className="w-3.5 h-3.5 text-[#C7F33C]" />
                    )}
                    <span>{isAnalyzing ? "Generating..." : "Generate AI Pitch"}</span>
                  </button>
                </div>
              )}

              {/* Latest Research Citations sub-block */}
              {latestResearch && (
                <div className="rounded-xl bg-[#252728] border border-[#4E4F50]/60 p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <FileText className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                      <span className="text-[11px] font-bold uppercase tracking-wider text-slate-200">
                        Latest Research Citations
                      </span>
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[#3A3B3C] text-sky-300 border border-[#4E4F50]">
                        {formatResearchChannel(latestResearch.sourceChannel)}
                      </span>
                      <span
                        className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${
                          formatReviewStatus(latestResearch.reviewStatus).cls
                        }`}
                      >
                        {formatReviewStatus(latestResearch.reviewStatus).label}
                      </span>
                    </div>
                    {formatShortDate(latestResearch.createdAt) && (
                      <span className="text-[10px] text-slate-400 tabular-nums">
                        {formatShortDate(latestResearch.createdAt)}
                      </span>
                    )}
                  </div>

                  {latestResearch.summary && (
                    <p className="text-xs text-slate-300 leading-relaxed">
                      {latestResearch.summary}
                    </p>
                  )}

                  {validCitations.length > 0 && (
                    <div className="flex flex-col gap-1 pt-1 border-t border-[#3A3B3C]">
                      {validCitations.map((cite, idx) => (
                        <a
                          key={idx}
                          href={cite.href}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 text-[11px] text-[#C7F33C] hover:underline truncate"
                          title={cite.href}
                        >
                          <ExternalLink className="w-3 h-3 shrink-0" />
                          <span className="truncate">{cite.title || extractHost(cite.href)}</span>
                        </a>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
