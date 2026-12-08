"use client";

import { useMemo, useState } from "react";
import {
  Building2,
  Calculator,
  Check,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  FileBarChart2,
  Flag,
  Globe,
  Link2,
  Loader2,
  MapPin,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Ship,
  ShoppingBag,
  X,
} from "lucide-react";
import { SlideOverPanel, type SlideOverTab } from "@/components/ui/SlideOverPanel";
import { SlideOverSubBar } from "@/components/ui/SlideOverSubBar";
import { getCountryConfig, type MarketPlatform } from "@/lib/plan/constants";
import { extractThaiBrandsFromText } from "@/lib/plan/core/brand-normalizer";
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
import { ReverseExWorkCalculator } from "./ReverseExWorkCalculator";

interface CountryDetailDrawerProps {
  country: ExportCountryRadarRow | null;
  hsCode: string;
  importers: ExportPlanSnapshot["importers"];
  listings: ExportPlanSnapshot["listings"];
  referenceProduct: ExportCatalogProductDto | null;
  isFetchingImporters: boolean;
  isScanning: boolean;
  searchApiConfigured: boolean;
  ukConfigured: boolean;
  onClose: () => void;
  onSelectImporter: (importer: ExportPlanSnapshot["importers"][number]) => void;
  onPushToCrm: (importerId: string) => Promise<void>;
  onFetchSource: (action: string, countryCode: string) => Promise<void>;
  onScanNow: (
    platform: Exclude<MarketPlatform, "ALL">,
    options?: { mode?: "category" | "thai_footprint"; countryCode?: string }
  ) => Promise<void>;
  onCreateRdBriefFromCalc: (payload: {
    track: "FAST_TRACK" | "FULL_RD";
    selectedProductId?: string | null;
    targetShelfPriceThb: number;
    maxFobThb: number;
    targetExWorkThb: number;
    targetFactoryCostThb: number;
  }) => Promise<void>;
  onOpenBriefModal: (countryCode: string) => void;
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
  SERP_DISTRIBUTOR: { label: "Web B2B", cls: "text-sky-400" },
  AI_RESEARCH: { label: "AI Research", cls: "text-sky-400" },
  ANTIGRAVITY_LOCAL_AGENT: { label: "AI Cron", cls: "text-sky-400" },
};

const GOV_SYNC_BY_COUNTRY: Record<string, { action: string; label: string }> = {
  MY: { action: "MY_NPRA", label: "Sync MY NPRA" },
  SG: { action: "SG_HSA", label: "Sync SG HSA" },
  FR: { action: "FR_INSEE", label: "Sync FR INSEE" },
  NO: { action: "NO_BRREG", label: "Sync NO BRREG" },
  FI: { action: "FI_PRH", label: "Sync FI PRH" },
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
      tag: "อย.",
      chipCls:
        "bg-emerald-950/60 border-emerald-500/35 text-emerald-300 hover:border-[#C7F33C] hover:text-[#C7F33C]",
      badgeCls: "bg-emerald-500/20 text-emerald-200",
      desc: "ยืนยันจากฐานข้อมูล อย. ประเทศปลายทาง",
    };
  }
  if (evidenceType.startsWith("BL_")) {
    return {
      tag: "B/L",
      chipCls:
        "bg-[#242D16] border-[#688523]/70 text-[#C7F33C] hover:border-[#C7F33C] hover:text-white",
      badgeCls: "bg-[#C7F33C]/20 text-[#C7F33C]",
      desc: "ยืนยันจากใบตราส่งศุลกากร (B/L)",
    };
  }
  if (evidenceType === "AI_RESEARCH_CITED") {
    return {
      tag: "AI ✓",
      chipCls:
        "bg-sky-950/60 border-sky-500/35 text-sky-300 hover:border-[#C7F33C] hover:text-[#C7F33C]",
      badgeCls: "bg-sky-500/20 text-sky-200",
      desc: "ยืนยันจาก AI Research พร้อมอ้างอิงที่อนุมัติแล้ว",
    };
  }
  return {
    tag: "Match",
    chipCls:
      "bg-amber-950/50 border-amber-500/35 text-amber-300 hover:border-[#C7F33C] hover:text-[#C7F33C]",
    badgeCls: "bg-amber-500/20 text-amber-200",
    desc: "จับคู่แบรนด์จากแหล่งข้อมูลตลาด",
  };
}

function fmtCompact(thb: number): string {
  if (thb <= 0) return "—";
  if (thb >= 1_000_000_000) return `฿${(thb / 1_000_000_000).toFixed(2)}B`;
  if (thb >= 1_000_000) return `฿${(thb / 1_000_000).toFixed(1)}M`;
  return `฿${(thb / 1_000).toFixed(0)}K`;
}

function extractHost(urlStr: string | null): string | null {
  if (!urlStr) return null;
  try {
    return new URL(urlStr).hostname.replace(/^www\./, "");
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

export function CountryDetailDrawer({
  country,
  hsCode,
  importers,
  listings,
  referenceProduct,
  isFetchingImporters,
  isScanning,
  searchApiConfigured,
  ukConfigured,
  onClose,
  onSelectImporter,
  onPushToCrm,
  onFetchSource,
  onScanNow,
  onCreateRdBriefFromCalc,
  onOpenBriefModal,
}: CountryDetailDrawerProps) {
  const [activeTab, setActiveTab] = useState<string>("importers");
  const [importerQuery, setImporterQuery] = useState("");
  const [marketFilter, setMarketFilter] = useState<"ALL" | "THAI" | "OTHER">("ALL");
  const [showCalcDrawer, setShowCalcDrawer] = useState(false);
  const [pushingId, setPushingId] = useState<string | null>(null);
  const [pickedShelfThb, setPickedShelfThb] = useState<number | null>(null);
  const [pickedListingId, setPickedListingId] = useState<string | null>(null);
  const [expandedLinkedListingIds, setExpandedLinkedListingIds] = useState<Record<string, boolean>>({});

  const countryCfg = country ? getCountryConfig(country.countryCode) : null;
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

  const filteredImporters = useMemo(() => {
    const q = importerQuery.trim().toLowerCase();
    if (!q) return importers;
    return importers.filter((i) =>
      `${i.companyName} ${i.phone || ""} ${i.email || ""} ${i.website || ""} ${i.source}`
        .toLowerCase()
        .includes(q)
    );
  }, [importers, importerQuery]);

  // Enrich every retail listing with: Thai vs Other flag, verified ExportCountryBrandEntity links, and inline Reverse Ex-Work!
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

  const handlePush = async (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    setPushingId(id);
    try {
      await onPushToCrm(id);
    } finally {
      setPushingId(null);
    }
  };

  const govSync = country
    ? GOV_SYNC_BY_COUNTRY[country.countryCode] ||
      (country.countryCode === "GB" && ukConfigured ? { action: "UK_CH", label: "Sync UK Gov" } : null)
    : null;

  const renderListingRow = (entry: (typeof enrichedListings)[number]) => {
    const { item, linkedImporters, exWork } = entry;
    const isExpanded = Boolean(expandedLinkedListingIds[item.id]);
    const visibleLinked = isExpanded ? linkedImporters : linkedImporters.slice(0, 2);
    const hiddenLinkedCount = Math.max(0, linkedImporters.length - visibleLinked.length);
    const isPicked = pickedListingId === item.id;
    const packMatch = /\s*\((÷\d+)\s*pack\)\s*$/i.exec(item.title);
    const cleanTitle = packMatch ? item.title.slice(0, packMatch.index).trim() : item.title;
    const localText = formatLocalPrice(item.priceLocal, item.currency);
    const realHost = extractHost(item.productUrl);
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
        onClick={() => {
          if (item.priceThb && item.priceThb > 0) {
            setPickedListingId(item.id);
            setPickedShelfThb(Math.round(item.priceThb * 10) / 10);
            setShowCalcDrawer(true);
          }
        }}
        className={`py-2 px-2 grid grid-cols-[minmax(0,1fr)_90px_92px] gap-2.5 items-center transition-colors ${
          item.priceThb ? "cursor-pointer" : ""
        } ${isPicked ? "bg-[#252820]/60" : "hover:bg-[#3A3B3C]/50"}`}
      >
        {/* Col 1: Product Title + Real Country Store Domain + Linked Importer Badge */}
        <div className="min-w-0 space-y-1">
          <div className="flex items-center gap-1.5 min-w-0">
            <span
              title={cleanTitle}
              className={`text-[13px] font-medium truncate ${
                isPicked ? "text-[#C7F33C]" : "text-slate-100"
              }`}
            >
              {cleanTitle}
            </span>
            {packMatch && (
              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[#3A3B3C] text-slate-300 shrink-0">
                {packMatch[1]}
              </span>
            )}
            {item.productUrl && (
              <a
                href={item.productUrl}
                target="_blank"
                rel="noreferrer"
                onClick={(e) => e.stopPropagation()}
                aria-label={`Open ${cleanTitle}`}
                className="text-slate-500 hover:text-white shrink-0"
              >
                <ExternalLink className="w-3 h-3" />
              </a>
            )}
          </div>

          <div className="flex items-center gap-1.5 flex-wrap text-[11px] text-slate-400">
            <span className="truncate max-w-[165px]" title={`ร้านค้าปลายทาง: ${storeLabel}`}>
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
                  title={`${linked.companyName} — ${badge.desc} (${linked.confidenceScore}%${linked.skuCount > 0 ? ` · ${linked.skuCount} รายการ` : ""})${targetImporter ? " — คลิกเพื่อดูรายละเอียดบริษัท" : ""}`}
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
                title={`แสดงผู้นำเข้าอีก ${hiddenLinkedCount} รายที่นำเข้าแบรนด์นี้`}
                className="inline-flex items-center px-1.5 py-0.5 rounded bg-[#252728] border border-[#4E4F50] text-[10px] font-semibold text-slate-300 hover:border-[#C7F33C] hover:text-[#C7F33C] cursor-pointer tabular-nums"
              >
                +{hiddenLinkedCount} อื่นๆ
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

        {/* Col 3: Inline Recommended Reverse Ex-Work Price (No click needed!) */}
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
      onTabChange={setActiveTab}
      title={
        country ? (
          <div className="flex items-center gap-3 min-w-0 px-2">
            <div className="w-10 h-10 rounded-xl bg-[#1C1C1D] border border-[#3A3B3C] flex items-center justify-center shrink-0">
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
      subBar={
        country ? (
          <SlideOverSubBar
            customActionSlot={
              <div className="flex items-center gap-1.5 flex-wrap">
                {govSync ? (
                  <button
                    type="button"
                    disabled={isFetchingImporters}
                    onClick={() => void onFetchSource(govSync.action, country.countryCode)}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#252728] border border-[#3A3B3C] text-slate-300 hover:text-[#C7F33C] hover:border-[#C7F33C]/50 hover:bg-[#2F3031] text-xs font-semibold transition-all cursor-pointer disabled:opacity-40"
                  >
                    {isFetchingImporters ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-[#C7F33C]" />
                    ) : (
                      <RefreshCw className="w-3.5 h-3.5 text-[#C7F33C]" />
                    )}
                    <span>{govSync.label}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={isFetchingImporters}
                    onClick={() => void onFetchSource("GOOGLE_PLACES", country.countryCode)}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#252728] border border-[#3A3B3C] text-slate-300 hover:text-amber-300 hover:border-amber-400/50 hover:bg-[#2F3031] text-xs font-semibold transition-all cursor-pointer disabled:opacity-40"
                  >
                    {isFetchingImporters ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400" />
                    ) : (
                      <MapPin className="w-3.5 h-3.5 text-amber-400" />
                    )}
                    <span>Maps B2B</span>
                  </button>
                )}

                {importers.length > 0 && (
                  <button
                    type="button"
                    disabled={isFetchingImporters}
                    onClick={() => void onFetchSource("QUALIFY_TOP", country.countryCode)}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#252728] border border-[#3A3B3C] text-slate-300 hover:text-emerald-300 hover:border-emerald-400/50 hover:bg-[#2F3031] text-xs font-semibold transition-all cursor-pointer disabled:opacity-40"
                  >
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                    <span>AI Verify</span>
                  </button>
                )}

                {searchApiConfigured && (
                  <button
                    type="button"
                    disabled={isScanning}
                    onClick={() =>
                      void onScanNow(defaultScanPlatform, {
                        mode: "category",
                        countryCode: country.countryCode,
                      })
                    }
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#252728] border border-[#3A3B3C] text-slate-300 hover:text-sky-300 hover:border-sky-400/50 hover:bg-[#2F3031] text-xs font-semibold transition-all cursor-pointer disabled:opacity-40"
                  >
                    {isScanning ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-400" />
                    ) : (
                      <ShoppingBag className="w-3.5 h-3.5 text-sky-400" />
                    )}
                    <span>Scan Prices</span>
                  </button>
                )}
              </div>
            }
            actions={[
              {
                id: "exec-brief",
                label: "Brief PDF",
                icon: FileBarChart2,
                onClick: () => onOpenBriefModal(country.countryCode),
                variant: "default",
              },
            ]}
          />
        ) : undefined
      }
    >
      {/* ==================== TAB 1: IMPORTERS ==================== */}
      {country && activeTab === "importers" && (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-300 tabular-nums">
              Importers ({filteredImporters.length})
            </span>
            {importers.length > 5 && (
              <div className="relative w-48">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={importerQuery}
                  onChange={(e) => setImporterQuery(e.target.value)}
                  placeholder="Filter company..."
                  className="w-full bg-[#3A3B3C] border border-transparent rounded-full pl-8 pr-6 py-1 text-xs text-slate-200 placeholder-slate-500 outline-none focus:border-[#C7F33C]/60"
                />
                {importerQuery && (
                  <button
                    type="button"
                    onClick={() => setImporterQuery("")}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
            )}
          </div>

          {filteredImporters.length === 0 ? (
            <div className="py-12 text-center space-y-2.5 rounded-xl bg-[#1E1F21]/60 border border-[#3A3B3C] p-6">
              <Building2 className="w-8 h-8 text-slate-600 mx-auto" />
              <p className="text-xs font-semibold text-slate-300">
                ยังไม่มีรายชื่อผู้นำเข้าใน {country.countryName}
              </p>
              <p className="text-[11px] text-slate-500">
                กดปุ่ม Maps B2B ด้านบนเพื่อดึง Distributor จาก Google Maps หรืออัปโหลด B/L CSV
              </p>
            </div>
          ) : (
            <div className="divide-y divide-[#3A3B3C]/60 border-t border-b border-[#3A3B3C]/60">
              {filteredImporters.map((imp) => {
                const src = SOURCE_META[imp.source] || { label: imp.source, cls: "text-slate-400" };
                const host = extractHost(imp.website);
                const primaryContact = imp.phone || host || imp.email || "—";

                return (
                  <div
                    key={imp.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => onSelectImporter(imp)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        onSelectImporter(imp);
                      }
                    }}
                    className="group/imp py-2 px-2 flex items-center justify-between gap-2.5 hover:bg-[#3A3B3C]/50 transition-colors cursor-pointer"
                  >
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span
                          className="text-[13px] font-medium text-slate-100 group-hover/imp:text-white truncate"
                          title={imp.companyName}
                        >
                          {imp.companyName}
                        </span>
                        {imp.qualification?.businessRole === "SALON_EQUIPMENT" ? (
                          <span
                            className="text-[10px] font-semibold px-1.5 py-0.5 rounded leading-none shrink-0 bg-rose-950/60 text-rose-300"
                            title={imp.qualification.summaryTh}
                          >
                            Equip
                          </span>
                        ) : imp.qualification &&
                          (imp.qualification.factoryFit === "HIGH" ||
                            imp.qualification.importExperience === "PROVEN") ? (
                          <span
                            className="text-[10px] font-semibold px-1.5 py-0.5 rounded leading-none shrink-0 bg-emerald-950/70 text-emerald-300"
                            title={imp.qualification.summaryTh}
                          >
                            Proven
                          </span>
                        ) : null}
                        {imp.decisionMakers.length > 0 && (
                          <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded leading-none shrink-0 tabular-nums bg-[#3A3B3C] text-sky-400">
                            {imp.decisionMakers.length} Buyers
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2 text-[11px] text-slate-400 truncate tabular-nums">
                        <span className={src.cls}>
                          {src.label}
                          {imp.shipmentCount ? ` · ${imp.shipmentCount}` : ""}
                        </span>
                        <span className="text-slate-600">·</span>
                        <span className="truncate">{primaryContact}</span>
                      </div>
                    </div>

                    <div className="shrink-0">
                      {imp.crmCompanyId ? (
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-400">
                          <Check className="w-3.5 h-3.5" />
                          <span>CRM</span>
                        </span>
                      ) : (
                        <button
                          type="button"
                          disabled={pushingId === imp.id}
                          onClick={(e) => void handlePush(e, imp.id)}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#252728] border border-[#4E4F50] text-[11px] font-semibold text-slate-200 hover:border-[#C7F33C] hover:text-[#C7F33C] disabled:opacity-40 cursor-pointer"
                        >
                          {pushingId === imp.id ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Plus className="w-3 h-3" />
                          )}
                          <span>CRM</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ==================== TAB 2: MARKET RETAIL PRICES & INLINE REVERSE EX-WORK ==================== */}
      {country && activeTab === "market" && (
        <div className="space-y-4">
          {/* Top Summary + Filter Pills (All / Thai Imports / Market Benchmarks) + Optional Calculator Toggle */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-1 bg-[#1E1F21] p-0.5 rounded-full">
                {(
                  [
                    { id: "ALL", label: "ทั้งหมด", count: enrichedListings.length },
                    { id: "THAI", label: "แบรนด์ไทย", count: thaiListings.length },
                    { id: "OTHER", label: "คู่แข่งตลาด", count: otherListings.length },
                  ] as const
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setMarketFilter(f.id)}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-semibold transition-colors cursor-pointer tabular-nums ${
                      marketFilter === f.id
                        ? "bg-[#3A3B3C] text-white"
                        : "text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    {f.label} <span className="opacity-70">{f.count}</span>
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1.5">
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
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#252728] border border-[#4E4F50] text-[11px] font-semibold text-slate-200 hover:border-[#C7F33C] hover:text-[#C7F33C] disabled:opacity-40 cursor-pointer"
                  >
                    <Flag className="w-3 h-3 text-[#C7F33C]" />
                    <span>สแกนแบรนด์ไทย</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowCalcDrawer((v) => !v)}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full border text-[11px] font-semibold cursor-pointer transition-colors ${
                    showCalcDrawer
                      ? "bg-[#242D16] border-[#688523] text-[#C7F33C]"
                      : "bg-[#252728] border-[#4E4F50] text-slate-300 hover:text-white"
                  }`}
                >
                  <Calculator className="w-3 h-3" />
                  <span>ปรับสูตร</span>
                  {showCalcDrawer ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                </button>
              </div>
            </div>

            {/* 1-Line Median & Recommended Ex-Work Banner */}
            {priceStats.median !== null && priceStats.medianExWork && (
              <div className="rounded-xl bg-[#1E1F21] border border-[#3A3B3C] px-3 py-2 flex items-center justify-between gap-2 flex-wrap text-[11px] tabular-nums">
                <span className="text-slate-400">
                  Median Shelf <strong className="text-slate-100">฿{Math.round(priceStats.median)}</strong>
                  {priceStats.min !== null && priceStats.max !== null
                    ? ` (฿${Math.round(priceStats.min)}–฿${Math.round(priceStats.max)})`
                    : ""}
                  {" · "}
                  {channelPreset.label}
                </span>
                <span className="font-bold text-[#C7F33C]">
                  Rec. Ex-Work ฿{priceStats.medianExWork.targetExWorkThb.toFixed(1)}
                  <span className="text-slate-400 font-normal ml-1.5">
                    (Cost ≤฿{priceStats.medianExWork.targetFactoryCostThb.toFixed(0)})
                  </span>
                </span>
              </div>
            )}

            {/* Collapsible Full Reverse Ex-Work Calculator (Only opens when user clicks ปรับสูตร or a row) */}
            {showCalcDrawer && (
              <div className="pt-1">
                <ReverseExWorkCalculator
                  countryConfig={countryCfg}
                  selectedProduct={referenceProduct}
                  defaultShelfPriceThb={pickedShelfThb ?? priceStats.median}
                  medianCompetitorPackG={medianCompetitorPackG}
                  onCreateRdBrief={onCreateRdBriefFromCalc}
                />
              </div>
            )}
          </div>

          {enrichedListings.length === 0 ? (
            <div className="py-12 text-center space-y-2.5 rounded-xl bg-[#1E1F21]/60 border border-[#3A3B3C] p-6">
              <ShoppingBag className="w-8 h-8 text-slate-600 mx-auto" />
              <p className="text-xs font-semibold text-slate-300">
                ยังไม่มีราคาสินค้าขายปลีกใน {country.countryName} ({hsCode})
              </p>
              <p className="text-[11px] text-slate-500">
                กดปุ่ม &ldquo;Scan Prices&rdquo; ด้านบนเพื่อดึงราคาคู่แข่งจริงบนแพลตฟอร์มท้องถิ่นของ {country.countryName}
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {/* Shared Column Header */}
              <div className="grid grid-cols-[minmax(0,1fr)_90px_92px] gap-2.5 px-2 pb-1 border-b border-[#4E5052] text-[10px] font-bold uppercase tracking-wider text-slate-400">
                <div>สินค้า · เว็บประเทศปลายทาง · ผู้นำเข้า</div>
                <div className="text-right">ราคาขายปลีก</div>
                <div className="text-right text-[#C7F33C]">EX-WORK แนะนำ</div>
              </div>

              {/* Group 1: Thai Brands Imported into Destination Country */}
              {(marketFilter === "ALL" || marketFilter === "THAI") && (
                <div className="space-y-1">
                  <div className="flex items-center justify-between px-2 py-1 bg-[#1E1F21]/80 rounded-lg">
                    <div className="flex items-center gap-2">
                      <span className="w-1.5 h-3 bg-[#C7F33C] rounded-full shrink-0" />
                      <span className="text-[11px] font-bold uppercase tracking-wider text-[#C7F33C]">
                        สินค้าแบรนด์ไทยที่นำเข้า ({thaiListings.length})
                      </span>
                    </div>
                    <span className="text-[10px] text-slate-500">Made in Thailand</span>
                  </div>

                  {thaiListings.length === 0 ? (
                    <div className="px-2 py-3 text-[11px] text-slate-500 flex items-center justify-between">
                      <span>ยังไม่ได้สแกนสินค้าแบรนด์ไทยใน {country.countryName}</span>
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
                          className="text-[#C7F33C] hover:underline font-semibold cursor-pointer"
                        >
                          + สแกนแบรนด์ไทย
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

              {/* Group 2: Other Local / Global Benchmark Competitors */}
              {(marketFilter === "ALL" || marketFilter === "OTHER") && otherListings.length > 0 && (
                <div className="space-y-1">
                  <div className="flex items-center justify-between px-2 py-1 bg-[#1E1F21]/80 rounded-lg">
                    <div className="flex items-center gap-2">
                      <span className="w-1.5 h-3 bg-sky-400 rounded-full shrink-0" />
                      <span className="text-[11px] font-bold uppercase tracking-wider text-slate-200">
                        สินค้าอื่นๆ ในตลาด ({otherListings.length})
                      </span>
                    </div>
                    <span className="text-[10px] text-slate-500">Local &amp; Global Benchmarks</span>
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
        <div className="space-y-4 text-xs">
          <div className="grid grid-cols-2 gap-3 tabular-nums">
            <div className="rounded-xl bg-[#1E1F21] border border-[#3A3B3C] p-3.5">
              <div className="text-[11px] text-slate-400">TH Export YTD</div>
              <div className="text-base font-black text-slate-100 mt-1">
                {fmtCompact(country.thExportYtdThb)}
              </div>
              {country.yoyGrowthPct !== null && (
                <div
                  className={`text-[11px] mt-0.5 ${
                    country.yoyGrowthPct >= 0 ? "text-emerald-400" : "text-rose-400"
                  }`}
                >
                  YoY {country.yoyGrowthPct >= 0 ? "+" : ""}
                  {country.yoyGrowthPct.toFixed(1)}%
                </div>
              )}
            </div>
            <div className="rounded-xl bg-[#1E1F21] border border-[#3A3B3C] p-3.5">
              <div className="text-[11px] text-slate-400">Avg Export Tier &amp; CRM</div>
              <div className="text-base font-black text-[#C7F33C] mt-1">
                {country.avgThbPerKg ? `฿${country.avgThbPerKg.toLocaleString()}/kg` : "—"}
              </div>
              <div className="text-[11px] text-slate-400 mt-0.5">
                CRM Won: {fmtCompact(country.crmWonYtdThb)} ({country.crmCompaniesCount} บ.)
              </div>
            </div>
          </div>

          <div className="rounded-xl bg-[#1E1F21] border border-[#3A3B3C] p-4 space-y-2">
            <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-400">
              <ShieldCheck className="w-3.5 h-3.5 text-[#C7F33C]" />
              <span>Regulatory &amp; Market Entry</span>
            </div>
            <p className="text-slate-200 leading-relaxed">{countryCfg.regSummary}</p>
            <div className="flex flex-wrap gap-1.5 pt-1">
              {countryCfg.riskTags.map((tag) => (
                <span
                  key={tag}
                  className="px-2 py-0.5 rounded bg-[#252728] border border-[#4E4F50] text-[11px] text-slate-300"
                >
                  {tag}
                </span>
              ))}
            </div>
          </div>

          <div className="rounded-xl bg-[#1E1F21] border border-[#3A3B3C] p-4 space-y-1.5">
            <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-400">
              <Ship className="w-3.5 h-3.5 text-sky-400" />
              <span>Tariff, VAT &amp; Sea Freight</span>
            </div>
            <div className="grid grid-cols-2 gap-2 pt-1 text-slate-300 tabular-nums">
              <div>
                FTA Duty: <strong className="text-white">{countryCfg.ftaDutyPct}%</strong> (MFN{" "}
                {countryCfg.mfnDutyPct}%)
              </div>
              <div>
                VAT / GST: <strong className="text-white">{countryCfg.vatPct}%</strong>
              </div>
              <div>
                20ft Sea Freight: <strong className="text-white">{fmtCompact(countryCfg.freight20ftThb)}</strong>
              </div>
              <div>
                Risk Level: <strong className="text-white">{countryCfg.riskLevel}</strong>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => onOpenBriefModal(country.countryCode)}
            className="w-full py-2.5 rounded-xl bg-[#C7F33C] text-black hover:bg-[#b5dc35] font-bold text-xs flex items-center justify-center gap-2 cursor-pointer transition-colors"
          >
            <FileBarChart2 className="w-4 h-4" />
            <span>เปิดรายงานสรุปผู้บริหาร Executive Brief (UN Comtrade + A4 PDF)</span>
          </button>
        </div>
      )}
    </SlideOverPanel>
  );
}
