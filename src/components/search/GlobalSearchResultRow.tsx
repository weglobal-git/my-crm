"use client";

import React from "react";
import {
  Briefcase,
  Building2,
  ChevronRight,
  Flame,
  LayoutDashboard,
  Lock,
  Package,
  Star,
  User,
} from "lucide-react";
import { IconMap } from "@/lib/menu-registry";
import { getOptimizedCloudinaryUrl } from "@/lib/utils";
import type { QuotationCurrency } from "@/lib/quotation/quotation-dto";
import { resolveDisplayProductPricing } from "@/lib/search/global-search-dto";
import type { GlobalSearchResultEntry } from "./GlobalSearchPreviewPane";

interface GlobalSearchResultRowProps {
  entry: GlobalSearchResultEntry;
  isSelected: boolean;
  currency: QuotationCurrency;
  buttonRef: (el: HTMLButtonElement | null) => void;
  onClick: () => void;
  onDoubleClick: () => void;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
}

function formatCompactDealAmount(
  value: number | null,
  currency: string | null
): string | null {
  if (value === null || !Number.isFinite(value) || value <= 0) return null;
  const sym = (currency || "THB").toUpperCase() === "USD" ? "$" : "฿";
  if (value >= 1_000_000) return `${sym}${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${sym}${Math.round(value / 1_000)}K`;
  return `${sym}${Math.round(value)}`;
}

export function GlobalSearchResultRow({
  entry,
  isSelected,
  currency,
  buttonRef,
  onClick,
  onDoubleClick,
  onMouseEnter,
  onMouseLeave,
}: GlobalSearchResultRowProps) {
  return (
    <button
      ref={buttonRef}
      type="button"
      onClick={onClick}
      onDoubleClick={onDoubleClick}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-left transition-colors cursor-pointer ${
        isSelected
          ? "bg-[#3A3B3C] text-slate-100"
          : "text-slate-300 hover:bg-[#3A3B3C]/45"
      }`}
    >
      {entry.kind === "product" && (() => {
        const p = entry.data;
        const priced = resolveDisplayProductPricing(p, currency);
        const imgUrl = p.primaryImageUrl
          ? getOptimizedCloudinaryUrl(p.primaryImageUrl, 96, "fit")
          : "";
        return (
          <>
            {imgUrl ? (
              <div className="w-8 h-8 rounded-lg bg-white border border-[#3A3B3C] p-0.5 shrink-0 flex items-center justify-center overflow-hidden">
                <img
                  src={imgUrl}
                  alt=""
                  loading="lazy"
                  decoding="async"
                  className="w-full h-full object-contain"
                />
              </div>
            ) : (
              <div className="w-8 h-8 rounded-lg bg-[#1F2023] border border-[#3A3B3C] shrink-0 flex items-center justify-center">
                <Package
                  className={`w-3.5 h-3.5 ${
                    isSelected ? "text-[#C7F33C]" : "text-slate-400"
                  }`}
                />
              </div>
            )}

            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1 min-w-0">
                <span className="text-xs font-medium text-slate-100 truncate">
                  {p.name}
                </span>
                {p.isTopSell && (
                  <Flame className="w-3 h-3 text-[#C7F33C] fill-[#C7F33C] shrink-0" />
                )}
              </div>
              <div className="text-[11px] truncate mt-0.5 flex items-center gap-1.5">
                {p.matchedHint ? (
                  <span className="text-[#C7F33C]/90 truncate">
                    {p.matchedHint}
                  </span>
                ) : (
                  <span className="text-slate-400 truncate">
                    {[p.brand, p.category].filter(Boolean).join(" · ") ||
                      `${p.formulaCount} formulas`}
                  </span>
                )}
              </div>
            </div>

            <div className="text-right shrink-0 tabular-nums">
              <div className="text-xs font-semibold text-slate-100">
                {priced.quotationPriceFormatted}
              </div>
              {p.stepTiers.length > 0 && (
                <div className="text-[10px] text-[#C7F33C]/85">
                  {p.stepTiers.length} step
                </div>
              )}
            </div>
          </>
        );
      })()}

      {entry.kind === "account" && (() => {
        const a = entry.data;
        return (
          <>
            <div className="w-8 h-8 rounded-lg bg-[#1F2023] border border-[#3A3B3C] shrink-0 flex items-center justify-center">
              <Building2
                className={`w-3.5 h-3.5 ${
                  isSelected ? "text-[#C7F33C]" : "text-slate-400"
                }`}
              />
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-xs font-medium text-slate-100 truncate">
                {a.displayName || a.name}
              </div>
              <div className="text-[11px] text-slate-400 truncate mt-0.5">
                {[a.country, a.type.toLowerCase()].filter(Boolean).join(" · ")}
              </div>
            </div>
            {a.starRating > 0 ? (
              <span className="inline-flex items-center gap-0.5 text-[11px] text-[#C7F33C] tabular-nums shrink-0">
                <Star className="w-3 h-3 fill-[#C7F33C]" />
                {a.starRating}
              </span>
            ) : (
              <span className="text-[10px] text-slate-500 tabular-nums shrink-0">
                {a.contactsCount}p
              </span>
            )}
          </>
        );
      })()}

      {entry.kind === "contact" && (() => {
        const c = entry.data;
        return (
          <>
            <div className="w-8 h-8 rounded-lg bg-[#1F2023] border border-[#3A3B3C] shrink-0 flex items-center justify-center">
              <User
                className={`w-3.5 h-3.5 ${
                  isSelected ? "text-[#C7F33C]" : "text-slate-400"
                }`}
              />
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-xs font-medium text-slate-100 truncate">
                {c.name}
              </div>
              <div className="text-[11px] text-slate-400 truncate mt-0.5">
                {[c.role, c.companyDisplayName || c.companyName]
                  .filter(Boolean)
                  .join(" · ")}
              </div>
            </div>
            {c.isMasked && <Lock className="w-3 h-3 text-slate-500 shrink-0" />}
          </>
        );
      })()}

      {entry.kind === "deal" && (() => {
        const d = entry.data;
        const amt = formatCompactDealAmount(d.value, d.currency);
        return (
          <>
            <div className="w-8 h-8 rounded-lg bg-[#1F2023] border border-[#3A3B3C] shrink-0 flex items-center justify-center">
              <Briefcase
                className={`w-3.5 h-3.5 ${
                  isSelected ? "text-[#C7F33C]" : "text-slate-400"
                }`}
              />
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-xs font-medium text-slate-100 truncate">
                {d.topic}
              </div>
              <div className="text-[11px] text-slate-400 truncate mt-0.5">
                {[d.companyName, d.stageName].filter(Boolean).join(" · ")}
              </div>
            </div>
            {amt && (
              <span className="text-[11px] font-semibold text-[#C7F33C] tabular-nums shrink-0">
                {amt}
              </span>
            )}
          </>
        );
      })()}

      {entry.kind === "page" && (() => {
        const pg = entry.data;
        const PageIcon = pg.iconName
          ? IconMap[pg.iconName] || LayoutDashboard
          : LayoutDashboard;
        return (
          <>
            <PageIcon
              className={`w-4 h-4 shrink-0 ${
                isSelected ? "text-[#C7F33C]" : "text-slate-400"
              }`}
            />
            <div className="min-w-0 flex-1">
              <div className="text-xs font-medium text-slate-100 truncate">
                {pg.label}
              </div>
              {pg.parentLabel && (
                <div className="text-[11px] text-slate-400 truncate">
                  {pg.parentLabel}
                </div>
              )}
            </div>
            <ChevronRight className="w-3.5 h-3.5 text-slate-500 shrink-0" />
          </>
        );
      })()}
    </button>
  );
}
