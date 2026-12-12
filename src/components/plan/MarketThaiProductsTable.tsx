"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  Flag,
  Globe,
  Loader2,
  Package,
  Search,
  ShoppingBag,
  Sparkles,
  Store,
  X,
} from "lucide-react";
import type { ExportPlanSnapshot } from "@/lib/plan/plan-snapshot";
import {
  getCountryConfig,
  getCountryDisplayName,
  type MarketPlatform,
} from "@/lib/plan/constants";
import { extractThaiBrandsFromText } from "@/lib/plan/core/brand-normalizer";

type MarketListingRow = ExportPlanSnapshot["listings"][number];
type ProductTab = "THAI" | "ALL";
type ScanPlatformOption = Exclude<MarketPlatform, "ALL">;

interface MarketThaiProductsTableProps {
  listings: MarketListingRow[];
  selectedCountryCode: string | null;
  selectedCountryName: string | null;
  isLoading: boolean;
  isScanning?: boolean;
  searchApiConfigured?: boolean;
  onScanPlatform?: (
    platform: ScanPlatformOption,
    options?: { countryCode?: string; mode?: "category" | "thai_footprint" }
  ) => Promise<void>;
  onOpenLinkedImporter?: (entityId: string) => void;
  onOpenCountryInsights?: (countryCode: string) => void;
}

function isThaiProductListing(item: MarketListingRow): boolean {
  const hay = `${item.brand || ""} ${item.normalizedBrand || ""} ${item.title}`;
  return extractThaiBrandsFromText(hay).length > 0;
}

function formatSold(count: number | null): string | null {
  if (!count || count <= 0) return null;
  if (count >= 1000) return `${(count / 1000).toFixed(1)}K sold`;
  return `${count} sold`;
}

function formatCompactCount(count: number): string {
  if (count >= 1000) return `${(count / 1000).toFixed(1)}K`;
  return String(count);
}

function resolveRetailSourceLabel(item: MarketListingRow): string {
  if (item.productUrl) {
    try {
      const host = new URL(item.productUrl).hostname.toLowerCase();
      if (host.includes("watsons")) return "Watsons";
      if (host.includes("shopee")) return "Shopee";
      if (host.includes("lazada")) return "Lazada";
      if (host.includes("guardian")) return "Guardian";
      if (host.includes("hasaki")) return "Hasaki";
      if (host.includes("sociolla")) return "Sociolla";
      if (host.includes("tokopedia")) return "Tokopedia";
      if (host.includes("amazon")) return "Amazon";
    } catch {
      // fall through to platform name
    }
  }
  return item.platform.replace(/_/g, " ");
}

function toSafeUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (trimmed.startsWith("https://") || trimmed.startsWith("http://")) {
    return trimmed;
  }
  return null;
}

/**
 * Minimal, borderless, compact right-hand Product Radar table with 2 tabs:
 * 1) Thai Products — Thai cosmetic brands selling in the selected market
 * 2) All Products  — Category best-sellers ranked by units sold & reviews
 */
export const MarketThaiProductsTable = React.memo(
  function MarketThaiProductsTable({
    listings,
    selectedCountryCode,
    selectedCountryName,
    isLoading,
    isScanning = false,
    searchApiConfigured = false,
    onScanPlatform,
    onOpenLinkedImporter,
    onOpenCountryInsights,
  }: MarketThaiProductsTableProps) {
    const [tab, setTab] = useState<ProductTab>("THAI");
    const [searchQuery, setSearchQuery] = useState("");
    const [isScanMenuOpen, setIsScanMenuOpen] = useState(false);
    const scanMenuRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
      if (!isScanMenuOpen) return;
      const onDocClick = (e: MouseEvent) => {
        if (
          scanMenuRef.current &&
          !scanMenuRef.current.contains(e.target as Node)
        ) {
          setIsScanMenuOpen(false);
        }
      };
      document.addEventListener("mousedown", onDocClick);
      return () => document.removeEventListener("mousedown", onDocClick);
    }, [isScanMenuOpen]);

    const countryCfg = useMemo(
      () => (selectedCountryCode ? getCountryConfig(selectedCountryCode) : null),
      [selectedCountryCode]
    );
    const defaultScanPlatform: ScanPlatformOption = countryCfg?.amazonDomain
      ? "amazon"
      : "local_retail";

    const triggerScan = (
      platform: ScanPlatformOption,
      mode: "category" | "thai_footprint"
    ) => {
      if (!selectedCountryCode || !onScanPlatform || isScanning) return;
      setIsScanMenuOpen(false);
      void onScanPlatform(platform, {
        countryCode: selectedCountryCode,
        mode,
      });
    };

    const countryScoped = useMemo(() => {
      if (!selectedCountryCode) return listings;
      const target = selectedCountryCode.toUpperCase();
      return listings.filter(
        (item) => item.countryCode.toUpperCase() === target
      );
    }, [listings, selectedCountryCode]);

    const thaiCount = useMemo(
      () => countryScoped.filter(isThaiProductListing).length,
      [countryScoped]
    );

    const filtered = useMemo(() => {
      const q = searchQuery.trim().toLowerCase();
      return countryScoped
        .filter((item) => {
          if (tab === "THAI" && !isThaiProductListing(item)) return false;
          if (q) {
            const hay = [
              item.title,
              item.brand,
              item.normalizedBrand,
              item.platform,
              item.countryCode,
              resolveRetailSourceLabel(item),
            ]
              .filter(Boolean)
              .join(" ")
              .toLowerCase();
            if (!hay.includes(q)) return false;
          }
          return true;
        })
        .sort((a, b) => {
          const soldDiff = (b.itemsSold || 0) - (a.itemsSold || 0);
          if (soldDiff !== 0) return soldDiff;
          const revDiff = (b.reviews || 0) - (a.reviews || 0);
          if (revDiff !== 0) return revDiff;
          const ratingDiff = (b.rating || 0) - (a.rating || 0);
          if (ratingDiff !== 0) return ratingDiff;
          return (b.priceThb || 0) - (a.priceThb || 0);
        });
    }, [countryScoped, tab, searchQuery]);

    return (
      <div className="flex flex-col min-w-0 min-h-0 flex-1 overflow-hidden">
        {/* Compact Header with Thai Products | All Products tabs (No bottom border) */}
        <div className="flex items-center justify-between gap-2 pb-1.5 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setTab("THAI")}
              className={`inline-flex items-center gap-1.5 text-[11px] uppercase tracking-wider transition-colors cursor-pointer ${
                tab === "THAI"
                  ? "font-bold text-slate-100"
                  : "font-medium text-slate-500 hover:text-slate-300"
              }`}
            >
              <span>Thai Products</span>
              <span className="text-[11px] font-normal text-slate-500 tabular-nums">
                {thaiCount}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setTab("ALL")}
              className={`inline-flex items-center gap-1.5 text-[11px] uppercase tracking-wider transition-colors cursor-pointer ${
                tab === "ALL"
                  ? "font-bold text-slate-100"
                  : "font-medium text-slate-500 hover:text-slate-300"
              }`}
            >
              <span>All Products</span>
              <span className="text-[11px] font-normal text-slate-500 tabular-nums">
                {countryScoped.length}
              </span>
            </button>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="flex items-center gap-1 px-1 py-0.5 w-32 sm:w-36 shrink-0">
              <Search className="w-3 h-3 text-slate-500 shrink-0" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter brand..."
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

            {/* Country-Scoped Online Platform Product Scanner (Green Circle) */}
            {selectedCountryCode && onScanPlatform && (
              <div ref={scanMenuRef} className="relative shrink-0">
                <button
                  type="button"
                  disabled={isScanning}
                  onClick={() => setIsScanMenuOpen((v) => !v)}
                  className={`inline-flex items-center gap-1 h-6 px-2.5 rounded-full text-[11px] font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                    isScanning
                      ? "bg-[#C7F33C]/20 text-[#C7F33C]"
                      : "bg-[#C7F33C]/12 text-[#C7F33C] hover:bg-[#C7F33C] hover:text-black"
                  }`}
                  title={`Scan online retail platforms in ${
                    selectedCountryName ||
                    getCountryDisplayName(selectedCountryCode)
                  }`}
                >
                  {isScanning ? (
                    <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                  ) : (
                    <Sparkles className="w-3 h-3 shrink-0" />
                  )}
                  <span>
                    {isScanning
                      ? "Scanning..."
                      : `Scan ${selectedCountryCode} Products`}
                  </span>
                  {!isScanning && (
                    <ChevronDown className="w-3 h-3 shrink-0 opacity-80" />
                  )}
                </button>

                {isScanMenuOpen && (
                  <div className="absolute right-0 top-7 z-30 w-64 rounded-xl border border-[#4E4F50] bg-[#1C1C1D] p-1.5 space-y-0.5 text-[11px]">
                    <div className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                      Scan Online Channels ({selectedCountryCode})
                    </div>

                    {!searchApiConfigured ? (
                      <div className="px-2 py-2 text-[11px] text-slate-400 leading-relaxed">
                        SearchAPI / SerpApi key is not configured. Open{" "}
                        <span className="text-slate-200 font-semibold">
                          Manage
                        </span>{" "}
                        in the top bar to configure API keys.
                      </div>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            triggerScan(defaultScanPlatform, "thai_footprint")
                          }
                          className="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-left text-slate-200 hover:bg-[#3A3B3C] hover:text-[#C7F33C] transition-colors cursor-pointer"
                        >
                          <Flag className="w-3.5 h-3.5 text-[#C7F33C] shrink-0" />
                          <div className="min-w-0">
                            <div className="font-semibold leading-tight">
                              Thai Brands Footprint
                            </div>
                            <div className="text-[10px] text-slate-400 truncate">
                              Shopee, Watsons, Lazada &amp; local retail
                            </div>
                          </div>
                        </button>

                        <button
                          type="button"
                          onClick={() =>
                            triggerScan(defaultScanPlatform, "category")
                          }
                          className="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-left text-slate-200 hover:bg-[#3A3B3C] hover:text-[#C7F33C] transition-colors cursor-pointer"
                        >
                          <ShoppingBag className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                          <div className="min-w-0">
                            <div className="font-semibold leading-tight">
                              Category Best-Sellers
                            </div>
                            <div className="text-[10px] text-slate-400 truncate">
                              Local shelf prices &amp; top-selling SKUs
                            </div>
                          </div>
                        </button>

                        {countryCfg?.lazadaDomain && (
                          <button
                            type="button"
                            onClick={() => triggerScan("lazada", "category")}
                            className="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-left text-slate-200 hover:bg-[#3A3B3C] hover:text-[#C7F33C] transition-colors cursor-pointer"
                          >
                            <Store className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                            <div className="min-w-0">
                              <div className="font-semibold leading-tight">
                                Lazada ({countryCfg.lazadaDomain})
                              </div>
                              <div className="text-[10px] text-slate-400 truncate">
                                Direct Lazada marketplace listings
                              </div>
                            </div>
                          </button>
                        )}

                        {countryCfg?.amazonDomain && (
                          <button
                            type="button"
                            onClick={() => triggerScan("amazon", "category")}
                            className="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-left text-slate-200 hover:bg-[#3A3B3C] hover:text-[#C7F33C] transition-colors cursor-pointer"
                          >
                            <Store className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                            <div className="min-w-0">
                              <div className="font-semibold leading-tight">
                                Amazon ({countryCfg.amazonDomain})
                              </div>
                              <div className="text-[10px] text-slate-400 truncate">
                                Direct Amazon category listings
                              </div>
                            </div>
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() =>
                            triggerScan("google_shopping", "category")
                          }
                          className="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-left text-slate-200 hover:bg-[#3A3B3C] hover:text-[#C7F33C] transition-colors cursor-pointer"
                        >
                          <Globe className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          <div className="min-w-0">
                            <div className="font-semibold leading-tight">
                              Google Shopping
                            </div>
                            <div className="text-[10px] text-slate-400 truncate">
                              Broad online retail price benchmark
                            </div>
                          </div>
                        </button>
                      </>
                    )}
                  </div>
                )}
              </div>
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
                <div className="h-3 w-52 rounded bg-[#3A3B3C]" />
                <div className="h-3 w-14 rounded bg-[#3A3B3C]/70" />
              </div>
            ))
          ) : filtered.length === 0 ? (
            <div className="py-10 text-center space-y-2">
              <Package className="w-5 h-5 text-slate-600 mx-auto" />
              <p className="text-xs text-slate-500">
                {selectedCountryCode
                  ? `No ${tab === "THAI" ? "Thai " : ""}products scanned in ${
                      selectedCountryName ||
                      getCountryDisplayName(selectedCountryCode)
                    } yet.`
                  : `No ${tab === "THAI" ? "Thai " : ""}product listings found.`}
              </p>
              {tab === "THAI" && countryScoped.length > 0 ? (
                <button
                  type="button"
                  onClick={() => setTab("ALL")}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-300 hover:text-[#C7F33C] cursor-pointer"
                >
                  <span>View all {countryScoped.length} category products</span>
                </button>
              ) : (
                selectedCountryCode &&
                (onScanPlatform && searchApiConfigured ? (
                  <button
                    type="button"
                    disabled={isScanning}
                    onClick={() =>
                      triggerScan(
                        defaultScanPlatform,
                        tab === "THAI" ? "thai_footprint" : "category"
                      )
                    }
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#C7F33C] hover:underline cursor-pointer disabled:opacity-50"
                  >
                    <Sparkles className="w-3 h-3" />
                    <span>
                      {tab === "THAI"
                        ? "Scan Thai Brands Now"
                        : "Scan Online Products Now"}
                    </span>
                  </button>
                ) : onOpenCountryInsights ? (
                  <button
                    type="button"
                    onClick={() => onOpenCountryInsights(selectedCountryCode)}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#C7F33C] hover:underline cursor-pointer"
                  >
                    <Sparkles className="w-3 h-3" />
                    <span>Scan Market Prices</span>
                  </button>
                ) : null)
              )}
            </div>
          ) : (
            filtered.map((item, idx) => {
              const safeUrl = toSafeUrl(item.productUrl);
              const soldLabel = formatSold(item.itemsSold);
              const primaryImporter = item.linkedImporters?.[0] ?? null;
              const displayBrand = item.brand || item.normalizedBrand || null;
              const sourceLabel = resolveRetailSourceLabel(item);
              const hasDemandRank = Boolean(
                (item.itemsSold && item.itemsSold > 0) ||
                  (item.reviews && item.reviews > 0)
              );

              return (
                <div
                  key={item.id}
                  onClick={() => {
                    if (safeUrl) {
                      window.open(safeUrl, "_blank", "noopener,noreferrer");
                    } else if (primaryImporter && onOpenLinkedImporter) {
                      onOpenLinkedImporter(primaryImporter.id);
                    }
                  }}
                  className="group flex items-center justify-between gap-3 h-9 px-2 rounded-lg hover:bg-[#3A3B3C]/35 transition-colors cursor-pointer [content-visibility:auto] [contain-intrinsic-size:auto_36px]"
                >
                  {/* Left: Rank/Country + Tiny Thumb + Brand + Title */}
                  <div className="flex items-center gap-2 min-w-0 flex-1">
                    {tab === "ALL" && hasDemandRank ? (
                      <span className="text-[10px] font-medium text-slate-500 shrink-0 tabular-nums w-5">
                        #{idx + 1}
                      </span>
                    ) : !selectedCountryCode ? (
                      <span className="text-[10px] font-medium text-slate-500 shrink-0 tabular-nums w-5">
                        {item.countryCode}
                      </span>
                    ) : null}
                    {item.thumbnailUrl ? (
                      <img
                        src={item.thumbnailUrl}
                        alt=""
                        loading="lazy"
                        decoding="async"
                        className="w-5 h-5 rounded object-cover bg-[#3A3B3C] shrink-0"
                      />
                    ) : (
                      <Package className="w-3.5 h-3.5 text-slate-600 shrink-0" />
                    )}
                    {displayBrand && (
                      <span className="text-[12px] font-medium text-slate-200 shrink-0 max-w-[96px] truncate">
                        {displayBrand}
                      </span>
                    )}
                    <span
                      className="text-[12.5px] text-slate-400 truncate"
                      title={`${item.title} (${sourceLabel})`}
                    >
                      {item.title}
                    </span>
                  </div>

                  {/* Right: Quiet Demand / Source + Price THB */}
                  <div className="flex items-center gap-2.5 shrink-0 tabular-nums text-[11px]">
                    {soldLabel ? (
                      <span className="text-slate-400 hidden sm:inline">
                        {soldLabel}
                      </span>
                    ) : item.reviews && item.reviews > 0 ? (
                      <span className="text-slate-500 hidden sm:inline">
                        {item.rating ? `★${item.rating.toFixed(1)} · ` : ""}
                        {formatCompactCount(item.reviews)}
                      </span>
                    ) : (
                      <span className="text-slate-600 text-[10px] hidden sm:inline">
                        {sourceLabel}
                      </span>
                    )}

                    <span className="font-medium text-slate-300 w-12 text-right">
                      {item.priceThb && item.priceThb > 0
                        ? `฿${Math.round(item.priceThb).toLocaleString()}`
                        : "—"}
                    </span>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    );
  }
);
