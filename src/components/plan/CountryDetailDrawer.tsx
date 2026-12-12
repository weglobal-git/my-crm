"use client";

import { useMemo, useState } from "react";
import dynamic from "next/dynamic";
import {
  Anchor,
  Building2,
  Calculator,
  Check,
  Copy,
  ExternalLink,
  FileBarChart2,
  Flag,
  Globe,
  Link2,
  Loader2,
  Map as MapIcon,
  Plus,
  ShieldCheck,
  Ship,
  ShoppingBag,
  Sparkles,
  Trash2,
  TrendingUp,
} from "lucide-react";
import { SlideOverPanel, type SlideOverTab } from "@/components/ui/SlideOverPanel";
import { SlideOverSubBar, type SubBarActionItem } from "@/components/ui/SlideOverSubBar";
import { getCountryConfig, type MarketPlatform } from "@/lib/plan/constants";
import { extractThaiBrandsFromText } from "@/lib/plan/core/brand-normalizer";
import {
  findNearestCountryPort,
  formatPortDistanceKm,
  getCountrySeaPorts,
  type NearestSeaPortResult,
} from "@/lib/plan/core/country-ports";
import {
  buildSingleCountryAntigravityPrompt,
  type CountryPipelineReport,
} from "@/lib/plan/core/country-report-types";
import type {
  ExportCatalogProductDto,
  ExportCountryRadarRow,
  ExportPlanSnapshot,
  LinkedBrandImporter,
} from "@/lib/plan/plan-snapshot";
import {
  calculateReverseExWork,
  computeRobustMedian,
  EXPORT_CHANNEL_PRESETS,
  extractPackSizeGramsOrMl,
  getDefaultChannelPresetForCountry,
} from "@/lib/plan/pricing-waterfall";
import { CountryExecutionReportCard } from "./CountryExecutionReportCard";
import { TrackCompanyButton } from "./tracking/TrackCompanyButton";
import { ReverseExWorkCalculator } from "./ReverseExWorkCalculator";
import type { ExportMapPin } from "./ExportLocationMap";

const ExportLocationMap = dynamic(
  () => import("./ExportLocationMap").then((m) => m.ExportLocationMap),
  { ssr: false }
);

type ImporterItem = ExportPlanSnapshot["importers"][number] & {
  latitude?: number | null;
  longitude?: number | null;
  geocodeSource?: string | null;
  city?: string | null;
  contacts?: Array<{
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
  }>;
  deepResearchStatus?: "IDLE" | "QUEUED" | "IN_FLIGHT" | "DONE";
};

interface CountryDetailDrawerProps {
  country: ExportCountryRadarRow | null;
  hsCode: string;
  importers: ImporterItem[];
  listings: ExportPlanSnapshot["listings"];
  referenceProduct: ExportCatalogProductDto | null;
  selectedImporterId?: string | null;
  isFetchingImporters: boolean;
  isScanning: boolean;
  isAiTarget?: boolean;
  isTogglingAiTarget?: boolean;
  searchApiConfigured: boolean;
  ukConfigured: boolean;
  onClose: () => void;
  onSelectImporter: (importer: ImporterItem) => void;
  onOpenAddImporter?: (countryCode: string) => void;
  onToggleAiTarget?: (countryCode: string) => Promise<void>;
  onDismissImporter?: (importerId: string, companyName: string) => Promise<void>;
  onPushToCrm?: (importerId: string) => Promise<void>;
  trackedEntityIds?: ReadonlySet<string>; onTrackEntity?: (entityId: string) => Promise<void>;
  onFetchSource?: (action: string, countryCode: string) => Promise<void>;
  onAutoEnrichCountry: (countryCode: string, govAction?: string | null) => Promise<void>;
  onScanNow: (
    platform: Exclude<MarketPlatform, "ALL">,
    options?: { mode?: "category" | "thai_footprint"; countryCode?: string }
  ) => Promise<void>;
  onOpenBriefModal: (countryCode: string) => void;
  onCopyLocalAiPrompt?: (countryCode: string, countryName: string) => void;
  onPromptCopied?: (label: string, etaLabel: string) => void;
  executionReport?: CountryPipelineReport | null;
  onDismissReport?: () => void;
}

const COUNTRY_TABS: SlideOverTab[] = [
  { key: "importers", label: "Importers", icon: Building2 },
  { key: "market", label: "Market & Ex-Work", icon: ShoppingBag },
  { key: "overview", label: "Overview & Brief", icon: Globe },
];

const SOURCE_META: Record<string, { label: string; cls: string }> = {
  BL_API: { label: "B/L", cls: "text-[#C7F33C]" },
  BL_CSV: { label: "B/L", cls: "text-[#C7F33C]" },
  VOLZA_API: { label: "B/L Volza", cls: "text-[#C7F33C]" },
  SEAIR_CSV: { label: "B/L Seair", cls: "text-[#C7F33C]" },
  EXIMNEXT_CSV: { label: "B/L Exim", cls: "text-[#C7F33C]" },
  BILLOFLADING_CSV: { label: "B/L", cls: "text-[#C7F33C]" },
  IMPORTYETI: { label: "US B/L", cls: "text-[#C7F33C]" },
  SG_HSA: { label: "SG HSA", cls: "text-emerald-400" },
  SG_ACRA: { label: "SG ACRA", cls: "text-emerald-400" },
  MY_NPRA: { label: "MY NPRA", cls: "text-emerald-400" },
  ID_BPOM: { label: "ID BPOM", cls: "text-emerald-400" },
  PH_FDA: { label: "PH FDA", cls: "text-emerald-400" },
  NG_NAFDAC: { label: "NG NAFDAC", cls: "text-emerald-400" },
  FR_INSEE: { label: "FR INSEE", cls: "text-emerald-400" },
  NO_BRREG: { label: "NO BRREG", cls: "text-emerald-400" },
  FI_PRH: { label: "FI PRH", cls: "text-emerald-400" },
  UK_CH: { label: "UK Gov", cls: "text-emerald-400" },
  AU_ABR: { label: "AU ABR", cls: "text-emerald-400" },
  JP_NTA: { label: "JP NTA", cls: "text-emerald-400" },
  GOV_REGISTRY: { label: "Gov FDA", cls: "text-emerald-400" },
  TH_MOC: { label: "TH MOC", cls: "text-slate-400" },
  GOOGLE_PLACES: { label: "Google Maps", cls: "text-amber-300" },
  MANUAL_INTAKE: { label: "Manual", cls: "text-violet-300" },
  SERP_DISTRIBUTOR: { label: "Web B2B", cls: "text-sky-400" },
  AI_RESEARCH: { label: "AI Research", cls: "text-sky-400" },
  ANTIGRAVITY_LOCAL_AGENT: { label: "Local AI", cls: "text-sky-400" },
};

const GOV_SYNC_BY_COUNTRY: Record<string, { action: string; label: string }> = {
  MY: { action: "MY_NPRA", label: "Sync Gov Registry (MY NPRA)" },
  SG: { action: "SG_HSA", label: "Sync Gov Registry (SG HSA)" },
  FR: { action: "FR_INSEE", label: "Sync Gov Registry (FR INSEE)" },
  NO: { action: "NO_BRREG", label: "Sync Gov Registry (NO BRREG)" },
  FI: { action: "FI_PRH", label: "Sync Gov Registry (FI PRH)" },
};

const THAI_ORIGIN_SIGNAL_REGEX =
  /\b(made\s+in\s+thailand|thai\s+herbal|from\s+thailand|thailand\s+(?:yoko|a\s*bonne|abonne|spa|salt|soap|cream|shampoo|hair))\b/i;

function isThaiImportedListing(
  title: string,
  brand: string | null,
  normalizedBrand?: string | null,
  linkedImporters?: LinkedBrandImporter[]
): boolean {
  if (linkedImporters && linkedImporters.length > 0 && normalizedBrand) return true;
  const hay = `${title} ${brand || ""}`;
  return extractThaiBrandsFromText(hay).length > 0 || THAI_ORIGIN_SIGNAL_REGEX.test(hay);
}

function getEvidenceBadgeMeta(evidenceType: string): {
  tag: string;
  chipCls: string;
  badgeCls: string;
  desc: string;
} {
  if (evidenceType.startsWith("FDA_")) {
    return {
      tag: "FDA",
      chipCls:
        "bg-emerald-950/60 border-emerald-500/35 text-emerald-300 hover:border-[#C7F33C] hover:text-[#C7F33C]",
      badgeCls: "bg-emerald-500/20 text-emerald-200",
      desc: "Verified from destination cosmetic FDA registry",
    };
  }
  if (evidenceType.startsWith("BL_")) {
    return {
      tag: "B/L",
      chipCls:
        "bg-[#242D16] border-[#688523]/70 text-[#C7F33C] hover:border-[#C7F33C] hover:text-white",
      badgeCls: "bg-[#C7F33C]/20 text-[#C7F33C]",
      desc: "Verified from customs Bill of Lading (B/L)",
    };
  }
  if (evidenceType === "AI_RESEARCH_CITED") {
    return {
      tag: "AI ✓",
      chipCls:
        "bg-sky-950/60 border-sky-500/35 text-sky-300 hover:border-[#C7F33C] hover:text-[#C7F33C]",
      badgeCls: "bg-sky-500/20 text-sky-200",
      desc: "Verified via approved AI Research with citations",
    };
  }
  return {
    tag: "Match",
    chipCls:
      "bg-amber-950/50 border-amber-500/35 text-amber-300 hover:border-[#C7F33C] hover:text-[#C7F33C]",
    badgeCls: "bg-amber-500/20 text-amber-200",
    desc: "Matched from market brand sources",
  };
}

function fmtCompact(thb: number): string {
  if (thb <= 0) return "—";
  if (thb >= 1_000_000_000) return `฿${(thb / 1_000_000_000).toFixed(2)}B`;
  if (thb >= 1_000_000) return `฿${(thb / 1_000_000).toFixed(1)}M`;
  return `฿${(thb / 1_000).toFixed(0)}K`;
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

function extractHost(urlStr: string | null): string | null {
  const safe = toSafeHttpUrl(urlStr);
  if (!safe) return null;
  try {
    return new URL(safe).hostname.replace(/^www\./, "");
  } catch {
    return null;
  }
}

function formatLocalPrice(priceLocal: number | null, currency: string | null): string | null {
  if (!priceLocal || !currency) return null;
  const cur = currency.toUpperCase();
  if (cur === "VND" || cur === "IDR") return `${Math.round(priceLocal).toLocaleString()} ${cur}`;
  if (cur === "PHP") return `₱${priceLocal.toLocaleString()}`;
  if (cur === "MYR") return `RM ${priceLocal.toFixed(2)}`;
  return `${priceLocal.toLocaleString()} ${cur}`;
}

function hasValidImporterCoords(imp: ImporterItem): boolean {
  return (
    typeof imp.latitude === "number" &&
    typeof imp.longitude === "number" &&
    Number.isFinite(imp.latitude) &&
    Number.isFinite(imp.longitude) &&
    imp.latitude >= -90 &&
    imp.latitude <= 90 &&
    imp.longitude >= -180 &&
    imp.longitude <= 180 &&
    !(Math.abs(imp.latitude) < 0.0001 && Math.abs(imp.longitude) < 0.0001)
  );
}

function isVerifiedThaiProductImporter(
  imp: ImporterItem,
  thaiLinkedImporterIds: ReadonlySet<string>
): boolean {
  if (
    imp.source === "MY_NPRA" ||
    imp.source === "SG_HSA" ||
    (imp.totalFdaSkus ?? 0) > 0
  ) {
    return true;
  }
  if (
    imp.importExperience === "PROVEN_FDA" ||
    imp.importExperience === "PROVEN_BL" ||
    (imp.totalBlShipments24m ?? 0) > 0
  ) {
    return true;
  }
  if (thaiLinkedImporterIds.has(imp.id)) {
    return true;
  }
  const carriedOrigins = imp.qualification?.carriedOriginCountries;
  if (
    Array.isArray(carriedOrigins) &&
    carriedOrigins.some((origin) => {
      const norm = origin.trim().toLowerCase();
      return norm === "thailand" || norm === "th" || norm.includes("thailand");
    })
  ) {
    return true;
  }
  const textSignals = [
    ...(Array.isArray(imp.brandsOrProducts) ? imp.brandsOrProducts : []),
    ...(Array.isArray(imp.topSuppliers) ? imp.topSuppliers : []),
  ].join(" ");
  if (textSignals.trim() && extractThaiBrandsFromText(textSignals).length > 0) {
    return true;
  }
  return false;
}

function getThaiProofBadge(imp: ImporterItem): {
  label: "FDA" | "B/L" | "Thai Brand";
  cls: string;
  title: string;
} {
  if (
    imp.source === "MY_NPRA" ||
    imp.source === "SG_HSA" ||
    imp.importExperience === "PROVEN_FDA" ||
    (imp.totalFdaSkus ?? 0) > 0
  ) {
    return {
      label: "FDA",
      cls: "bg-emerald-950/70 text-emerald-300 border border-emerald-500/35",
      title: "Verified via destination cosmetic FDA registry",
    };
  }
  if (
    imp.importExperience === "PROVEN_BL" ||
    (imp.totalBlShipments24m ?? 0) > 0
  ) {
    return {
      label: "B/L",
      cls: "bg-[#242D16] text-[#C7F33C] border border-[#688523]/70",
      title: "Verified via customs Bill of Lading (B/L)",
    };
  }
  return {
    label: "Thai Brand",
    cls: "bg-[#C7F33C]/15 text-[#C7F33C] border border-[#C7F33C]/35",
    title: "Verified Thai product / brand importer",
  };
}

function extractShortCity(city?: string | null, address?: string | null): string | null {
  if (city && city.trim()) return city.trim();
  if (!address) return null;
  const parts = address
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (parts.length < 2) return null;
  const candidate = parts[parts.length - 2].replace(/\b\d{4,6}\b/g, "").trim();
  if (!candidate || candidate.length > 32) return null;
  return candidate;
}

export function CountryDetailDrawer({
  country,
  hsCode,
  importers,
  listings,
  referenceProduct,
  selectedImporterId,
  isFetchingImporters,
  isScanning,
  isAiTarget = false,
  isTogglingAiTarget = false,
  searchApiConfigured,
  ukConfigured,
  onClose,
  onSelectImporter,
  onOpenAddImporter,
  onToggleAiTarget,
  onDismissImporter,
  trackedEntityIds,
  onTrackEntity,
  onAutoEnrichCountry,
  onScanNow,
  onOpenBriefModal,
  onCopyLocalAiPrompt,
  onPromptCopied,
  executionReport,
  onDismissReport,
}: CountryDetailDrawerProps) {
  const [activeTab, setActiveTab] = useState<string>("importers");
  const [importerQuery, setImporterQuery] = useState("");
  const [isImporterSearchActive, setIsImporterSearchActive] = useState(false);
  const [showMap, setShowMap] = useState(true);
  const [hoveredImporterId, setHoveredImporterId] = useState<string | null>(null);
  const [marketFilter, setMarketFilter] = useState<"ALL" | "THAI" | "OTHER">("ALL");
  const [showCalcDrawer, setShowCalcDrawer] = useState(false);
  const [expandedLinkedListingIds, setExpandedLinkedListingIds] = useState<Record<string, boolean>>({});

  const countryCfg = country ? getCountryConfig(country.countryCode) : null;
  const countryPorts = useMemo(
    () => getCountrySeaPorts(country?.countryCode),
    [country?.countryCode]
  );
  const defaultScanPlatform: Exclude<MarketPlatform, "ALL"> = countryCfg?.amazonDomain
    ? "amazon"
    : "local_retail";

  const importerById = useMemo(
    () => new Map(importers.map((imp) => [imp.id, imp])),
    [importers]
  );

  const channelPreset = useMemo(() => {
    const id = getDefaultChannelPresetForCountry(country?.countryCode);
    return EXPORT_CHANNEL_PRESETS.find((p) => p.id === id) || EXPORT_CHANNEL_PRESETS[0];
  }, [country?.countryCode]);

  // Enrich every retail listing with Thai vs Benchmark flag, verified brand links, and inline Reverse Ex-Work
  const enrichedListings = useMemo(() => {
    return listings.map((item) => {
      const linkedImporters = Array.isArray(item.linkedImporters) ? item.linkedImporters : [];
      const isThai = isThaiImportedListing(
        item.title,
        item.brand,
        item.normalizedBrand,
        linkedImporters
      );
      const exWork =
        item.priceThb && item.priceThb > 0 && countryCfg
          ? calculateReverseExWork({
              shelfPriceThb: item.priceThb,
              vatPct: countryCfg.vatPct,
              platformGpPct: channelPreset.platformGpPct,
              distributorMarginPct: channelPreset.distributorMarginPct,
              localMarketingPct: channelPreset.localMarketingPct,
              importDutyPct: countryCfg.ftaDutyPct,
              importClearancePct: channelPreset.importClearancePct,
              freightContainerThb: countryCfg.freight20ftThb,
              cbmPerCarton: referenceProduct?.cbm,
              unitsPerCarton: referenceProduct?.cartonQuantity,
              currentExWorkPriceThb: referenceProduct?.price,
              currentFactoryCostThb: referenceProduct?.productCost,
            })
          : null;
      return { item, isThai, linkedImporters, exWork };
    });
  }, [listings, countryCfg, channelPreset, referenceProduct]);

  const thaiListings = useMemo(
    () => enrichedListings.filter((e) => e.isThai),
    [enrichedListings]
  );
  const otherListings = useMemo(
    () => enrichedListings.filter((e) => !e.isThai),
    [enrichedListings]
  );

  const thaiLinkedImporterIds = useMemo(() => {
    const ids = new Set<string>();
    for (const entry of thaiListings) {
      for (const linked of entry.linkedImporters) {
        if (linked.id) {
          ids.add(linked.id);
        }
      }
    }
    return ids;
  }, [thaiListings]);

  const filteredImporters = useMemo(() => {
    const q = importerQuery.trim().toLowerCase();
    if (!q) return importers;
    return importers.filter((i) =>
      `${i.companyName} ${i.phone || ""} ${i.email || ""} ${i.website || ""} ${i.source}`
        .toLowerCase()
        .includes(q)
    );
  }, [importers, importerQuery]);

  const { verifiedThaiImporters, generalImporters } = useMemo(() => {
    const verified: ImporterItem[] = [];
    const general: ImporterItem[] = [];
    for (const imp of filteredImporters) {
      if (isVerifiedThaiProductImporter(imp, thaiLinkedImporterIds)) {
        verified.push(imp);
      } else {
        general.push(imp);
      }
    }
    return { verifiedThaiImporters: verified, generalImporters: general };
  }, [filteredImporters, thaiLinkedImporterIds]);

  const nearestPortByImporterId = useMemo(() => {
    const map = new Map<string, NearestSeaPortResult>();
    if (!country) return map;
    for (const imp of filteredImporters) {
      if (!hasValidImporterCoords(imp)) continue;
      const nearest = findNearestCountryPort(
        country.countryCode,
        imp.latitude as number,
        imp.longitude as number
      );
      if (nearest) {
        map.set(imp.id, nearest);
      }
    }
    return map;
  }, [country, filteredImporters]);

  const mappedPins = useMemo<ExportMapPin[]>(() => {
    const pins: ExportMapPin[] = [];
    for (const imp of filteredImporters) {
      if (!hasValidImporterCoords(imp)) continue;
      const personCount = imp.contacts
        ? imp.contacts.filter((c) => c.contactType === "PERSON").length
        : imp.decisionMakers.length;
      const isThai = isVerifiedThaiProductImporter(imp, thaiLinkedImporterIds);
      const nearest = nearestPortByImporterId.get(imp.id);
      pins.push({
        id: imp.id,
        name: imp.companyName,
        city: extractShortCity(imp.city, imp.address),
        address: imp.address,
        lat: imp.latitude as number,
        lng: imp.longitude as number,
        tier: isThai ? "thai_verified" : "general",
        buyersCount: personCount > 0 ? personCount : undefined,
        nearestPortLabel: nearest
          ? `${formatPortDistanceKm(nearest.distanceKm)} to ${nearest.port.shortName}`
          : null,
      });
    }
    return pins;
  }, [filteredImporters, nearestPortByImporterId, thaiLinkedImporterIds]);

  const priceStats = useMemo(() => {
    const prices = listings
      .map((l) => l.priceThb)
      .filter((v): v is number => typeof v === "number" && Number.isFinite(v) && v > 0)
      .sort((a, b) => a - b);
    if (prices.length === 0) return { min: null, median: null, max: null, medianExWork: null };
    const median = computeRobustMedian(prices);
    const medianExWork =
      median !== null && countryCfg
        ? calculateReverseExWork({
            shelfPriceThb: median,
            vatPct: countryCfg.vatPct,
            platformGpPct: channelPreset.platformGpPct,
            distributorMarginPct: channelPreset.distributorMarginPct,
            localMarketingPct: channelPreset.localMarketingPct,
            importDutyPct: countryCfg.ftaDutyPct,
            importClearancePct: channelPreset.importClearancePct,
            freightContainerThb: countryCfg.freight20ftThb,
            cbmPerCarton: referenceProduct?.cbm,
            unitsPerCarton: referenceProduct?.cartonQuantity,
            currentExWorkPriceThb: referenceProduct?.price,
            currentFactoryCostThb: referenceProduct?.productCost,
          })
        : null;
    return {
      min: prices[0],
      median,
      max: prices[prices.length - 1],
      medianExWork,
    };
  }, [listings, countryCfg, channelPreset, referenceProduct]);

  const medianCompetitorPackG = useMemo(() => {
    const sizes = listings
      .filter((l) => l.priceThb && l.priceThb > 0)
      .map((l) => extractPackSizeGramsOrMl(l.title))
      .filter((v): v is number => v !== null && v >= 50 && v <= 2000)
      .sort((a, b) => a - b);
    if (sizes.length === 0) return null;
    return sizes[Math.floor(sizes.length / 2)];
  }, [listings]);

  const handleTabChange = (nextTab: string) => {
    setIsImporterSearchActive(false);
    setActiveTab(nextTab);
  };

  const govSync = country
    ? GOV_SYNC_BY_COUNTRY[country.countryCode] ||
      (country.countryCode === "GB" && ukConfigured
        ? { action: "UK_CH", label: "Sync Gov Registry (UK Gov)" }
        : null)
    : null;

  // Build contextual /pipeline SlideOverSubBar strictly per active tab (max 2 right-side controls)
  const renderContextualSubBar = () => {
    if (!country) return undefined;

    if (activeTab === "importers") {
      const importerActions: SubBarActionItem[] = [
        ...(onOpenAddImporter
          ? [
              {
                id: "add-manual-importer",
                label: "Add Company (Exhibition / Online)",
                icon: Plus,
                onClick: () => onOpenAddImporter(country.countryCode),
                disabled: false,
              },
            ]
          : []),
        {
          id: "auto-enrich-country",
          label: govSync
            ? `Auto-Enrich All-in-One (${govSync.label} · ~0.5–1 min)`
            : "Auto-Enrich All-in-One (Maps + Geocode · ~0.5–1 min)",
          icon: Sparkles,
          onClick: () => void onAutoEnrichCountry(country.countryCode, govSync?.action ?? null),
          disabled: isFetchingImporters,
          loading: isFetchingImporters,
          variant: "success",
        },
        {
          id: "copy-local-ai-prompt",
          label: "Copy Manual $0 AI Prompt (~3–5 min)",
          icon: Copy,
          onClick: () => {
            if (onCopyLocalAiPrompt) {
              onCopyLocalAiPrompt(country.countryCode, country.countryName);
            } else {
              void navigator.clipboard.writeText(
                buildSingleCountryAntigravityPrompt(country.countryCode, country.countryName)
              );
            }
          },
          disabled: false,
        },
      ];

      return (
        <SlideOverSubBar
          leftContent={
            <div className="flex items-center gap-2 min-w-0">
              <span className="text-xs font-semibold text-slate-200 px-1 tabular-nums whitespace-nowrap">
                Importers ({filteredImporters.length})
              </span>
              {mappedPins.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowMap((v) => !v)}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer shrink-0 ${
                    showMap
                      ? "bg-[#3A3B3C] border-[#4E4F50] text-slate-200 hover:text-white hover:border-slate-400"
                      : "bg-[#252728] border-[#4E4F50] text-slate-300 hover:text-[#C7F33C] hover:border-[#C7F33C]/60"
                  }`}
                >
                  <MapIcon className="w-3 h-3 shrink-0" />
                  <span>{showMap ? "Hide Map" : "Show Map"}</span>
                </button>
              )}
            </div>
          }
          search={{
            isActive: isImporterSearchActive,
            query: importerQuery,
            placeholder: "Filter company...",
            onToggle: () => setIsImporterSearchActive((v) => !v),
            onChange: setImporterQuery,
            onClear: () => setImporterQuery(""),
          }}
          actions={importerActions}
        />
      );
    }

    if (activeTab === "market") {
      const marketActions: SubBarActionItem[] = [
        {
          id: "scan-market-prices",
          label: "Scan Market Prices (SerpApi)",
          icon: ShoppingBag,
          onClick: () =>
            void onScanNow(defaultScanPlatform, {
              mode: "category",
              countryCode: country.countryCode,
            }),
          disabled: isScanning || !searchApiConfigured,
          loading: isScanning,
        },
        {
          id: "scan-thai-brands",
          label: "Scan Thai Brands (SerpApi)",
          icon: Flag,
          onClick: () =>
            void onScanNow(defaultScanPlatform, {
              mode: "thai_footprint",
              countryCode: country.countryCode,
            }),
          disabled: isScanning || !searchApiConfigured,
          loading: isScanning,
        },
      ];

      return (
        <SlideOverSubBar
          tabs={[
            { id: "ALL", label: `All (${enrichedListings.length})` },
            { id: "THAI", label: `Thai (${thaiListings.length})` },
            { id: "OTHER", label: `Benchmarks (${otherListings.length})` },
          ]}
          activeTab={marketFilter}
          onTabChange={(id) => setMarketFilter(id as "ALL" | "THAI" | "OTHER")}
          customActionSlot={
            <button
              type="button"
              onClick={() => setShowCalcDrawer((v) => !v)}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold transition-colors border cursor-pointer ${
                showCalcDrawer
                  ? "bg-[#C7F33C]/15 border-[#C7F33C]/60 text-[#C7F33C]"
                  : "bg-[#3A3B3C] text-slate-200 hover:text-white border-[#4E4F50] hover:border-slate-400"
              }`}
              title="Toggle Reverse Ex-Work Formula"
            >
              <Calculator className="w-3.5 h-3.5" />
              <span>Formula</span>
            </button>
          }
          actions={marketActions}
        />
      );
    }

    return (
      <SlideOverSubBar
        leftContent={
          <span className="text-xs font-semibold text-slate-200 px-1">
            Market Entry Overview
          </span>
        }
        actions={[
          {
            id: "exec-brief",
            label: "Executive Brief PDF",
            icon: FileBarChart2,
            onClick: () => onOpenBriefModal(country.countryCode),
            variant: "default",
          },
        ]}
      />
    );
  };

  const renderImporterRow = (imp: ImporterItem, isThaiVerified: boolean) => {
    const src = SOURCE_META[imp.source] || { label: imp.source, cls: "text-slate-400" };
    const host = extractHost(imp.website);
    const primaryContact = imp.phone || host || imp.email || "—";
    const personCount = imp.contacts
      ? imp.contacts.filter((c) => c.contactType === "PERSON").length
      : imp.decisionMakers.length;
    const contactsBadgeCount = personCount > 0 ? personCount : imp.contacts?.length ?? 0;
    const proofBadge = isThaiVerified ? getThaiProofBadge(imp) : null;
    const nearestPort = nearestPortByImporterId.get(imp.id) ?? null;
    const hasAnyContact = Boolean(imp.website || imp.phone || imp.email);
    const isLowFitRetail =
      !isThaiVerified &&
      (imp.qualification?.factoryFit === "LOW" ||
        imp.qualification?.businessRole === "UNCLEAR" ||
        imp.qualification?.businessRole === "SALON_EQUIPMENT");
    const hasCorporateSite = !isThaiVerified && Boolean(host);

    const volumeSuffix = isThaiVerified
      ? (imp.totalFdaSkus ?? 0) > 0
        ? ` · ${imp.totalFdaSkus} ${imp.totalFdaSkus === 1 ? "SKU" : "SKUs"}`
        : (imp.totalBlShipments24m ?? 0) > 0
          ? ` · ${imp.totalBlShipments24m} ${imp.totalBlShipments24m === 1 ? "shipment" : "shipments"}`
          : imp.shipmentCount && imp.shipmentCount > 0
            ? ` · ${imp.shipmentCount}`
            : ""
      : "";

    const isRowHovered = hoveredImporterId === imp.id;

    return (
      <div
        key={imp.id}
        role="button"
        tabIndex={0}
        onMouseEnter={() => setHoveredImporterId(imp.id)}
        onMouseLeave={() =>
          setHoveredImporterId((cur) => (cur === imp.id ? null : cur))
        }
        onClick={() => onSelectImporter(imp)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onSelectImporter(imp);
          }
        }}
        className={`group/imp py-2.5 px-2 flex items-center justify-between gap-2.5 transition-colors cursor-pointer ${
          isRowHovered ? "bg-[#3A3B3C]/60" : "hover:bg-[#3A3B3C]/50"
        }`}
      >
        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="flex items-center gap-1.5 min-w-0">
            <span
              className="text-[13px] font-medium text-slate-100 group-hover/imp:text-white truncate"
              title={imp.companyName}
            >
              {imp.companyName}
            </span>
            {proofBadge && (
              <span
                className={`text-[10px] font-semibold px-1.5 py-0.5 rounded leading-none shrink-0 ${proofBadge.cls}`}
                title={proofBadge.title}
              >
                {proofBadge.label}
              </span>
            )}
            {contactsBadgeCount > 0 && (
              <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded leading-none shrink-0 tabular-nums bg-[#3A3B3C] text-sky-400">
                {personCount > 0
                  ? `${personCount} ${personCount === 1 ? "Buyer" : "Buyers"}`
                  : `${contactsBadgeCount} ${contactsBadgeCount === 1 ? "Contact" : "Contacts"}`}
              </span>
            )}
            {imp.deepResearchStatus === "QUEUED" && (
              <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded leading-none shrink-0 bg-[#C7F33C]/15 text-[#C7F33C] border border-[#C7F33C]/30">
                Queued
              </span>
            )}
            {imp.deepResearchStatus === "IN_FLIGHT" && (
              <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded leading-none shrink-0 bg-sky-500/15 text-sky-300 border border-sky-500/30">
                Researching
              </span>
            )}
            {!hasAnyContact && (
              <span
                className="text-[10px] font-semibold px-1.5 py-0.5 rounded leading-none shrink-0 bg-rose-950/60 text-rose-300 border border-rose-500/35"
                title="No website, phone, or email found"
              >
                No Contact
              </span>
            )}
            {isLowFitRetail && (
              <span
                className="text-[10px] font-semibold px-1.5 py-0.5 rounded leading-none shrink-0 bg-amber-950/60 text-amber-300 border border-amber-500/35"
                title="Low B2B factory fit or unclear retail shop — review or disqualify"
              >
                {imp.qualification?.businessRole === "SALON_EQUIPMENT"
                  ? "Salon Equip."
                  : "Low Fit · Retail?"}
              </span>
            )}
            {!isLowFitRetail && hasAnyContact && hasCorporateSite && (
              <span
                className="text-[10px] font-semibold px-1.5 py-0.5 rounded leading-none shrink-0 bg-sky-950/50 text-sky-300 border border-sky-500/30"
                title={host || "Corporate website verified"}
              >
                Website
              </span>
            )}
          </div>
          <div className="flex items-center gap-2 text-[11px] text-slate-400 truncate tabular-nums">
            <span className={src.cls}>
              {src.label}
              {volumeSuffix}
            </span>
            <span className="text-slate-600">·</span>
            <span className="truncate">{primaryContact}</span>
          </div>
        </div>

        {(nearestPort || imp.crmCompanyId || onDismissImporter || onTrackEntity) && (
          <div className="shrink-0 flex items-center gap-1.5">
            {onTrackEntity && <TrackCompanyButton entityId={imp.id} isTracked={Boolean(trackedEntityIds?.has(imp.id))} onTrack={onTrackEntity} />}
            {onDismissImporter && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  void onDismissImporter(imp.id, imp.companyName);
                }}
                title="Remove / Disqualify company"
                aria-label={`Remove ${imp.companyName}`}
                className="opacity-0 group-hover/imp:opacity-100 focus:opacity-100 p-1 rounded-md text-slate-400 hover:text-rose-300 hover:bg-rose-950/60 border border-transparent hover:border-rose-500/35 transition-all cursor-pointer shrink-0"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
            {nearestPort && (
              <span
                title={`${formatPortDistanceKm(nearestPort.distanceKm)} from ${nearestPort.port.name} (${nearestPort.port.code})`}
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#252728] border border-[#4E4F50] text-[10px] font-mono text-slate-300 tabular-nums whitespace-nowrap"
              >
                <Anchor className="w-2.5 h-2.5 text-indigo-400 shrink-0" />
                <span>{formatPortDistanceKm(nearestPort.distanceKm)}</span>
              </span>
            )}
            {imp.crmCompanyId && (
              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-emerald-950/60 border border-emerald-500/35 text-[10px] font-semibold text-emerald-300 whitespace-nowrap">
                <span>CRM</span>
                <Check className="w-2.5 h-2.5 shrink-0" />
              </span>
            )}
          </div>
        )}
      </div>
    );
  };

  const renderListingRow = (entry: (typeof enrichedListings)[number]) => {
    const { item, linkedImporters, exWork } = entry;
    const isExpanded = Boolean(expandedLinkedListingIds[item.id]);
    const visibleLinked = isExpanded ? linkedImporters : linkedImporters.slice(0, 2);
    const hiddenLinkedCount = Math.max(0, linkedImporters.length - visibleLinked.length);
    const packMatch = /\s*\((÷\d+)\s*pack\)\s*$/i.exec(item.title);
    const cleanTitle = packMatch ? item.title.slice(0, packMatch.index).trim() : item.title;
    const localText = formatLocalPrice(item.priceLocal, item.currency);
    const safeProductHref = toSafeHttpUrl(item.productUrl);
    const realHost = extractHost(safeProductHref);
    const storeLabel = realHost || item.seller || item.platform.replace("_", " ");

    const verdictColor =
      exWork?.verdict === "GO"
        ? "text-[#C7F33C]"
        : exWork?.verdict === "NEW_RD"
          ? "text-rose-400"
          : "text-amber-300";

    return (
      <div
        key={item.id}
        className="py-2.5 px-2 grid grid-cols-[minmax(0,1fr)_90px_92px] gap-2.5 items-center transition-colors cursor-default hover:bg-[#3A3B3C]/40"
      >
        {/* Col 1: Product Title + Destination Store Domain + Linked Importer Chips */}
        <div className="min-w-0 space-y-1">
          <div className="flex items-center gap-1.5 min-w-0">
            <span title={cleanTitle} className="text-[13px] font-medium truncate text-slate-100">
              {cleanTitle}
            </span>
            {packMatch && (
              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[#3A3B3C] text-slate-300 shrink-0">
                {packMatch[1]}
              </span>
            )}
            {safeProductHref && (
              <a
                href={safeProductHref}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={`Open ${cleanTitle}`}
                className="text-slate-400 hover:text-[#C7F33C] shrink-0 transition-colors"
              >
                <ExternalLink className="w-3 h-3" />
              </a>
            )}
          </div>

          <div className="flex items-center gap-1.5 flex-wrap text-[11px] text-slate-400">
            <span className="truncate max-w-[165px]" title={`Destination store: ${storeLabel}`}>
              {storeLabel}
            </span>
            {visibleLinked.map((linked) => {
              const badge = getEvidenceBadgeMeta(linked.evidenceType);
              const targetImporter = importerById.get(linked.id);
              const handleChipClick = (e: React.MouseEvent) => {
                e.stopPropagation();
                if (targetImporter) {
                  onSelectImporter(targetImporter);
                }
              };
              return (
                <button
                  key={linked.id}
                  type="button"
                  disabled={!targetImporter}
                  onClick={handleChipClick}
                  title={`${linked.companyName} — ${badge.desc} (${linked.confidenceScore}%${linked.skuCount > 0 ? ` · ${linked.skuCount} items` : ""})${targetImporter ? " — Click to view importer details" : ""}`}
                  className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-semibold max-w-[205px] transition-colors ${badge.chipCls} ${targetImporter ? "cursor-pointer" : "opacity-80 cursor-default"}`}
                >
                  <Link2 className="w-2.5 h-2.5 shrink-0" />
                  <span className={`px-1 py-px rounded text-[9px] font-bold leading-none shrink-0 ${badge.badgeCls}`}>
                    {badge.tag}
                  </span>
                  <span className="truncate">{linked.companyName}</span>
                </button>
              );
            })}
            {hiddenLinkedCount > 0 && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setExpandedLinkedListingIds((prev) => ({ ...prev, [item.id]: true }));
                }}
                title={`Show ${hiddenLinkedCount} more importers carrying this brand`}
                className="inline-flex items-center px-1.5 py-0.5 rounded bg-[#252728] border border-[#4E4F50] text-[10px] font-semibold text-slate-300 hover:border-[#C7F33C] hover:text-[#C7F33C] cursor-pointer tabular-nums"
              >
                +{hiddenLinkedCount} more
              </button>
            )}
          </div>
        </div>

        {/* Col 2: Local Retail Shelf Price */}
        <div className="text-right tabular-nums whitespace-nowrap">
          {item.priceThb ? (
            <div className="flex flex-col items-end">
              <span className="text-xs font-semibold text-slate-100">
                ฿{Math.round(item.priceThb).toLocaleString()}
              </span>
              {localText && <span className="text-[10px] text-slate-500">{localText}</span>}
            </div>
          ) : (
            <span className="text-xs text-slate-500">—</span>
          )}
        </div>

        {/* Col 3: Inline Recommended Reverse Ex-Work Price */}
        <div className="text-right tabular-nums whitespace-nowrap">
          {exWork ? (
            <div className="flex flex-col items-end">
              <span className={`text-xs font-bold ${verdictColor}`}>
                ฿{exWork.targetExWorkThb.toFixed(1)}
              </span>
              <span className="text-[10px] text-slate-500">
                Cost ≤฿{exWork.targetFactoryCostThb.toFixed(0)}
              </span>
            </div>
          ) : (
            <span className="text-xs text-slate-600">—</span>
          )}
        </div>
      </div>
    );
  };

  return (
    <SlideOverPanel
      isOpen={Boolean(country)}
      onClose={onClose}
      widthClass="w-[650px]"
      tabs={COUNTRY_TABS}
      activeTab={activeTab}
      onTabChange={handleTabChange}
      title={
        country ? (
          <div className="flex items-center gap-3 min-w-0 px-2">
            <div className="w-10 h-10 rounded-xl bg-[#3A3B3C] border border-[#4E4F50] flex items-center justify-center shrink-0">
              <span className="text-xs font-black font-mono text-[#C7F33C]">{country.countryCode}</span>
            </div>
            <div className="min-w-0 flex-1">
              <h3 className="text-sm font-bold text-slate-100 truncate" title={country.countryName}>
                {country.countryName}
              </h3>
              <p className="text-xs text-slate-400 truncate mt-0.5 font-normal tabular-nums">
                TH Export {fmtCompact(country.thExportYtdThb)}
                {country.yoyGrowthPct !== null
                  ? ` (${country.yoyGrowthPct >= 0 ? "+" : ""}${country.yoyGrowthPct.toFixed(1)}%)`
                  : ""}
                {" · "}
                {importers.length} Importers · {listings.length} Market
              </p>
            </div>
          </div>
        ) : null
      }
      headerRight={
        country && onToggleAiTarget ? (
          <button
            type="button"
            disabled={isTogglingAiTarget}
            aria-pressed={isAiTarget}
            onClick={() => void onToggleAiTarget(country.countryCode)}
            title={
              isAiTarget
                ? `Manual AI Scope is ON for ${country.countryName} — Click to turn OFF`
                : `Manual AI Scope is OFF for ${country.countryName} — Click to turn ON`
            }
            className={`inline-flex items-center gap-1.5 h-7 px-2.5 rounded-full border text-[11px] font-bold transition-colors cursor-pointer disabled:opacity-50 ${
              isAiTarget
                ? "bg-[#242D16] border-[#688523] text-[#C7F33C] hover:border-[#C7F33C]"
                : "bg-[#252728] border-[#4E4F50] text-slate-400 hover:text-slate-100 hover:border-slate-400"
            }`}
          >
            {isTogglingAiTarget ? (
              <Loader2 className="w-3 h-3 animate-spin shrink-0" />
            ) : (
              <span
                className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                  isAiTarget ? "bg-[#C7F33C]" : "bg-slate-500"
                }`}
              />
            )}
            <span>{isAiTarget ? "AI Target: ON" : "AI Target: OFF"}</span>
          </button>
        ) : undefined
      }
      subBar={renderContextualSubBar()}
    >
      {/* ==================== TAB 1: IMPORTERS ==================== */}
      {country && activeTab === "importers" && (
        <div className="space-y-4">
          {isFetchingImporters && (
            <div className="rounded-xl bg-[#252728] border border-[#C7F33C]/40 px-3.5 py-2.5 flex items-center justify-between gap-2.5 text-xs text-slate-200">
              <div className="flex items-center gap-2.5 min-w-0">
                <Loader2 className="w-4 h-4 animate-spin text-[#C7F33C] shrink-0" />
                <span className="truncate">
                  Auto-Enriching {country.countryName}... (Est. ~0.5–1 min · keep laptop open)
                </span>
              </div>
              <span className="text-[10px] font-semibold text-amber-300 shrink-0">
                Live progress ↘
              </span>
            </div>
          )}

          {executionReport && onDismissReport && (
            <CountryExecutionReportCard
              report={executionReport}
              onDismiss={onDismissReport}
              onPromptCopied={onPromptCopied}
            />
          )}

          {mappedPins.length > 0 && showMap && (
            <ExportLocationMap
              mode="multi"
              pins={mappedPins}
              ports={countryPorts}
              hoveredId={hoveredImporterId}
              selectedId={selectedImporterId ?? null}
              totalImportersCount={filteredImporters.length}
              countryName={country.countryName}
              onHoverPin={setHoveredImporterId}
              onSelectPin={(pinId) => {
                const target = importerById.get(pinId);
                if (target) {
                  onSelectImporter(target);
                }
              }}
            />
          )}

          {filteredImporters.length === 0 ? (
            <div className="py-12 text-center space-y-2.5 rounded-2xl bg-[#3A3B3C]/50 border border-[#4E4F50] p-6">
              <Building2 className="w-8 h-8 text-slate-500 mx-auto" />
              {importerQuery.trim() ? (
                <>
                  <p className="text-xs font-semibold text-slate-200">
                    No importers matching &ldquo;{importerQuery}&rdquo;
                  </p>
                  <button
                    type="button"
                    onClick={() => setImporterQuery("")}
                    className="text-xs font-semibold text-[#C7F33C] hover:underline cursor-pointer"
                  >
                    Clear search filter
                  </button>
                </>
              ) : (
                <>
                  <p className="text-xs font-semibold text-slate-200">
                    No importers found in {country.countryName}
                  </p>
                  <p className="text-[11px] text-slate-400">
                    Open Actions above to run Auto-Enrich Country (Free), sync a registry, or upload a Customs B/L CSV.
                  </p>
                </>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              {/* Section 1: Verified Thai Product Importers */}
              <div className="space-y-1">
                <div className="flex items-center justify-between px-2.5 py-1.5 bg-[#3A3B3C]/60 border border-[#4E4F50]/60 rounded-lg">
                  <div className="flex items-center gap-2">
                    <span className="w-1.5 h-3 bg-[#C7F33C] rounded-full shrink-0" />
                    <span className="text-[11px] font-bold uppercase tracking-wider text-[#C7F33C]">
                      Verified Thai Product Importers ({verifiedThaiImporters.length})
                    </span>
                  </div>
                  <span className="text-[10px] text-slate-400">Thai Brands · Gov FDA · B/L</span>
                </div>

                {verifiedThaiImporters.length === 0 ? (
                  <div className="px-2 py-3 text-xs text-slate-400">
                    No verified Thai product importers in this view yet.
                  </div>
                ) : (
                  <div className="divide-y divide-[#3A3B3C]/50">
                    {verifiedThaiImporters.map((imp) => renderImporterRow(imp, true))}
                  </div>
                )}
              </div>

              {/* Section 2: General Importers & Distributors */}
              {generalImporters.length > 0 && (
                <div className="space-y-1">
                  <div className="flex items-center justify-between px-2.5 py-1.5 bg-[#3A3B3C]/60 border border-[#4E4F50]/60 rounded-lg">
                    <div className="flex items-center gap-2">
                      <span className="w-1.5 h-3 bg-amber-400 rounded-full shrink-0" />
                      <span className="text-[11px] font-bold uppercase tracking-wider text-slate-200">
                        General Importers &amp; Distributors ({generalImporters.length})
                      </span>
                    </div>
                    <span className="text-[10px] text-slate-400">Thai Origin Unconfirmed</span>
                  </div>

                  <div className="divide-y divide-[#3A3B3C]/50">
                    {generalImporters.map((imp) => renderImporterRow(imp, false))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ==================== TAB 2: MARKET RETAIL PRICES & REVERSE EX-WORK ==================== */}
      {country && activeTab === "market" && (
        <div className="space-y-4">
          {/* 1-Line Median & Recommended Ex-Work Summary Banner */}
          {priceStats.median !== null && priceStats.medianExWork && (
            <div className="rounded-xl bg-[#3A3B3C] border border-[#4E4F50] px-3.5 py-2.5 flex items-center justify-between gap-2 flex-wrap text-xs tabular-nums">
              <span className="text-slate-300">
                Median Shelf <strong className="text-slate-100">฿{Math.round(priceStats.median)}</strong>
                {priceStats.min !== null && priceStats.max !== null
                  ? ` (฿${Math.round(priceStats.min)}–฿${Math.round(priceStats.max)})`
                  : ""}
                {" · "}
                <span className="text-slate-400">{channelPreset.label}</span>
              </span>
              <span className="font-bold text-[#C7F33C]">
                Rec. Ex-Work ฿{priceStats.medianExWork.targetExWorkThb.toFixed(1)}
                <span className="text-slate-400 font-normal ml-1.5">
                  (Cost ≤฿{priceStats.medianExWork.targetFactoryCostThb.toFixed(0)})
                </span>
              </span>
            </div>
          )}

          {/* Collapsible Reverse Ex-Work Formula Calculator (ONLY toggled via SubBar Formula button) */}
          {showCalcDrawer && (
            <ReverseExWorkCalculator
              countryConfig={countryCfg}
              selectedProduct={referenceProduct}
              defaultShelfPriceThb={priceStats.median}
              medianCompetitorPackG={medianCompetitorPackG}
            />
          )}

          {enrichedListings.length === 0 ? (
            <div className="py-12 text-center space-y-2.5 rounded-2xl bg-[#3A3B3C]/50 border border-[#4E4F50] p-6">
              <ShoppingBag className="w-8 h-8 text-slate-500 mx-auto" />
              <p className="text-xs font-semibold text-slate-200">
                No retail market listings in {country.countryName} ({hsCode})
              </p>
              <p className="text-[11px] text-slate-400">
                Use Actions &rarr; Scan Market Prices (SerpApi) above to fetch live competitor prices in {country.countryName}.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {/* Shared Column Header */}
              <div className="grid grid-cols-[minmax(0,1fr)_90px_92px] gap-2.5 px-2 pb-1.5 border-b border-[#4E4F50] text-[10px] font-bold uppercase tracking-wider text-slate-400">
                <div>Product · Store · Importer</div>
                <div className="text-right">Retail</div>
                <div className="text-right text-[#C7F33C]">Rec. Ex-Work</div>
              </div>

              {/* Group 1: Thai Brands Imported into Destination Country */}
              {(marketFilter === "ALL" || marketFilter === "THAI") && (
                <div className="space-y-1">
                  <div className="flex items-center justify-between px-2.5 py-1.5 bg-[#3A3B3C]/60 border border-[#4E4F50]/60 rounded-lg">
                    <div className="flex items-center gap-2">
                      <span className="w-1.5 h-3 bg-[#C7F33C] rounded-full shrink-0" />
                      <span className="text-[11px] font-bold uppercase tracking-wider text-[#C7F33C]">
                        Thai Imported Brands ({thaiListings.length})
                      </span>
                    </div>
                    <span className="text-[10px] text-slate-400">Made in Thailand</span>
                  </div>

                  {thaiListings.length === 0 ? (
                    <div className="px-2 py-3 text-xs text-slate-400 flex items-center justify-between">
                      <span>No Thai brands scanned yet in {country.countryName}</span>
                      {searchApiConfigured && (
                        <button
                          type="button"
                          disabled={isScanning}
                          onClick={() =>
                            void onScanNow(defaultScanPlatform, {
                              mode: "thai_footprint",
                              countryCode: country.countryCode,
                            })
                          }
                          className="text-[#C7F33C] hover:underline font-semibold cursor-pointer disabled:opacity-40"
                        >
                          + Scan Thai Brands
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="divide-y divide-[#3A3B3C]/50">
                      {thaiListings.map(renderListingRow)}
                    </div>
                  )}
                </div>
              )}

              {/* Group 2: Local & Global Benchmarks */}
              {(marketFilter === "ALL" || marketFilter === "OTHER") && otherListings.length > 0 && (
                <div className="space-y-1">
                  <div className="flex items-center justify-between px-2.5 py-1.5 bg-[#3A3B3C]/60 border border-[#4E4F50]/60 rounded-lg">
                    <div className="flex items-center gap-2">
                      <span className="w-1.5 h-3 bg-sky-400 rounded-full shrink-0" />
                      <span className="text-[11px] font-bold uppercase tracking-wider text-slate-200">
                        Local &amp; Global Benchmarks ({otherListings.length})
                      </span>
                    </div>
                    <span className="text-[10px] text-slate-400">Market Comparables</span>
                  </div>

                  <div className="divide-y divide-[#3A3B3C]/50">
                    {otherListings.map(renderListingRow)}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ==================== TAB 3: OVERVIEW & BRIEF ==================== */}
      {country && countryCfg && activeTab === "overview" && (
        <div className="flex flex-col gap-5 pb-6 text-xs">
          {/* Card 1: Export Performance */}
          <div className="bg-[#3A3B3C] border border-[#4E4F50] rounded-2xl p-5 flex flex-col gap-4">
            <h4 className="text-xs font-bold text-slate-100 uppercase tracking-wider flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-[#C7F33C]" />
              <span>Export Performance</span>
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 tabular-nums">
              <div className="flex flex-col gap-1 bg-[#252728] p-3.5 rounded-xl border border-[#4E4F50]/60">
                <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider">
                  TH Export YTD
                </span>
                <span className="text-base font-black text-slate-100">
                  {fmtCompact(country.thExportYtdThb)}
                </span>
                {country.yoyGrowthPct !== null && (
                  <span
                    className={`text-[11px] font-semibold ${
                      country.yoyGrowthPct >= 0 ? "text-emerald-400" : "text-rose-400"
                    }`}
                  >
                    YoY {country.yoyGrowthPct >= 0 ? "+" : ""}
                    {country.yoyGrowthPct.toFixed(1)}%
                  </span>
                )}
              </div>
              <div className="flex flex-col gap-1 bg-[#252728] p-3.5 rounded-xl border border-[#4E4F50]/60">
                <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider">
                  Avg Export Tier &amp; CRM
                </span>
                <span className="text-base font-black text-[#C7F33C]">
                  {country.avgThbPerKg ? `฿${country.avgThbPerKg.toLocaleString()}/kg` : "—"}
                </span>
                <span className="text-[11px] text-slate-400">
                  CRM Won: {fmtCompact(country.crmWonYtdThb)} ({country.crmCompaniesCount} cos.)
                </span>
              </div>
            </div>
          </div>

          {/* Card 2: Regulatory & Market Entry */}
          <div className="bg-[#3A3B3C] border border-[#4E4F50] rounded-2xl p-5 flex flex-col gap-3.5">
            <h4 className="text-xs font-bold text-slate-100 uppercase tracking-wider flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-[#C7F33C]" />
              <span>Regulatory &amp; Market Entry</span>
            </h4>
            <div className="bg-[#252728] p-3.5 rounded-xl border border-[#4E4F50]/60">
              <p className="text-xs text-slate-200 leading-relaxed">{countryCfg.regSummary}</p>
            </div>
            {countryCfg.riskTags.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {countryCfg.riskTags.map((tag) => (
                  <span
                    key={tag}
                    className="px-2.5 py-1 rounded-lg bg-[#252728] border border-[#4E4F50] text-[11px] font-medium text-slate-300"
                  >
                    {tag}
                  </span>
                ))}
              </div>
            )}
          </div>

          {/* Card 3: Tariff, VAT & Sea Freight */}
          <div className="bg-[#3A3B3C] border border-[#4E4F50] rounded-2xl p-5 flex flex-col gap-3.5">
            <h4 className="text-xs font-bold text-slate-100 uppercase tracking-wider flex items-center gap-2">
              <Ship className="w-4 h-4 text-sky-400" />
              <span>Tariff, VAT &amp; Sea Freight</span>
            </h4>
            <div className="grid grid-cols-2 gap-3 tabular-nums">
              <div className="flex flex-col gap-1 bg-[#252728] p-3.5 rounded-xl border border-[#4E4F50]/60">
                <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider">
                  FTA Duty
                </span>
                <span className="text-xs font-bold text-slate-100">
                  {countryCfg.ftaDutyPct}%{" "}
                  <span className="text-slate-400 font-normal">(MFN {countryCfg.mfnDutyPct}%)</span>
                </span>
              </div>
              <div className="flex flex-col gap-1 bg-[#252728] p-3.5 rounded-xl border border-[#4E4F50]/60">
                <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider">
                  VAT / GST
                </span>
                <span className="text-xs font-bold text-slate-100">{countryCfg.vatPct}%</span>
              </div>
              <div className="flex flex-col gap-1 bg-[#252728] p-3.5 rounded-xl border border-[#4E4F50]/60">
                <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider">
                  20ft Sea Freight
                </span>
                <span className="text-xs font-bold text-slate-100">
                  {fmtCompact(countryCfg.freight20ftThb)}
                </span>
              </div>
              <div className="flex flex-col gap-1 bg-[#252728] p-3.5 rounded-xl border border-[#4E4F50]/60">
                <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider">
                  Risk Level
                </span>
                <span className="text-xs font-bold text-slate-100">{countryCfg.riskLevel}</span>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => onOpenBriefModal(country.countryCode)}
            className="w-full py-2.5 rounded-xl bg-[#C7F33C] text-black hover:bg-[#b0d635] font-bold text-xs flex items-center justify-center gap-2 cursor-pointer transition-colors"
          >
            <FileBarChart2 className="w-4 h-4" />
            <span>Open Executive Brief (UN Comtrade + A4 PDF)</span>
          </button>
        </div>
      )}
    </SlideOverPanel>
  );
}
