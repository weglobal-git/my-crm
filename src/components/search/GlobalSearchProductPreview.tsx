"use client";

import React from "react";
import {
  ArrowUpRight,
  Check,
  Copy,
  ExternalLink,
  Flame,
  Package,
} from "lucide-react";
import { getOptimizedCloudinaryUrl } from "@/lib/utils";
import type { QuotationCurrency } from "@/lib/quotation/quotation-dto";
import {
  formatCartonQuantityDisplay,
  formatCartonWeightDisplay,
  formatProductSpecForClipboard,
  resolveDisplayProductPricing,
  type GlobalSearchProductItem,
} from "@/lib/search/global-search-dto";

interface GlobalSearchProductPreviewProps {
  product: GlobalSearchProductItem;
  currency: QuotationCurrency;
  onCurrencyChange: (currency: QuotationCurrency) => void;
  canOpenProductPage: boolean;
  copiedKey: string | null;
  onCopy: (key: string, value: string) => void;
  onNavigate: (href: string) => void;
  onOpenLightbox?: (url: string, name: string) => void;
  mobileBackBar: React.ReactNode;
}

export function GlobalSearchProductPreview({
  product,
  currency,
  onCurrencyChange,
  canOpenProductPage,
  copiedKey,
  onCopy,
  onNavigate,
  onOpenLightbox,
  mobileBackBar,
}: GlobalSearchProductPreviewProps) {
  const pricing = resolveDisplayProductPricing(product, currency);
  const thumbSrc = product.primaryImageUrl
    ? getOptimizedCloudinaryUrl(product.primaryImageUrl, 240, "fit")
    : "";
  const formulaLabel =
    product.formulaCount === 1
      ? "1 Formula"
      : `${product.formulaCount} Formulas`;
  const hasPriceRange =
    product.minPriceThb > 0 &&
    product.maxPriceThb > product.minPriceThb &&
    currency === "THB";

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      {mobileBackBar}
      <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar">
        {/* Identity Header */}
        <div className="px-4 pt-3.5 pb-3 border-b border-[#3A3B3C]/60 flex items-start gap-3">
          {thumbSrc ? (
            <button
              type="button"
              onClick={() => onOpenLightbox?.(product.primaryImageUrl!, product.name)}
              className="w-16 h-16 rounded-xl bg-white border border-[#3A3B3C] p-1 shrink-0 flex items-center justify-center overflow-hidden cursor-pointer hover:border-[#C7F33C] transition-colors"
              title="Click to enlarge product image"
            >
              <img
                src={thumbSrc}
                alt={product.name}
                loading="lazy"
                decoding="async"
                className="w-full h-full object-contain"
              />
            </button>
          ) : (
            <div className="w-16 h-16 rounded-xl bg-[#252728] border border-[#3A3B3C] shrink-0 flex items-center justify-center text-slate-500">
              <Package className="w-6 h-6" />
            </div>
          )}

          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 flex-wrap mb-1">
              {product.isTopSell && (
                <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-[#C7F33C] text-black text-[10px] font-bold uppercase tracking-wider">
                  <Flame className="w-2.5 h-2.5 fill-black text-black" />
                  Top Sell
                </span>
              )}
              {product.status !== "AVAILABLE" && (
                <span className="inline-flex items-center px-1.5 py-0.5 rounded-full bg-amber-500/15 border border-amber-500/35 text-amber-300 text-[10px] font-semibold uppercase tracking-wider">
                  {product.status === "UNAVAILABLE" ? "Off" : "Discontinued"}
                </span>
              )}
              {product.brand && (
                <span className="text-[11px] font-medium text-slate-400">
                  {product.brand}
                </span>
              )}
            </div>

            <h3 className="text-[13px] font-semibold text-slate-100 leading-snug">
              {product.name}
            </h3>

            {product.category && (
              <p className="text-[11px] text-slate-400 mt-0.5">
                Type: <span className="text-slate-300">{product.category}</span>
              </p>
            )}
          </div>
        </div>

        {/* Pricing Block: Quotation Price + Step Tier Schedule */}
        <div className="px-4 py-3 border-b border-[#3A3B3C]/60">
          <div className="rounded-xl bg-[#252728] border border-[#3A3B3C] p-3 grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] gap-3 items-start">
            <div className="flex flex-col">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-[#C7F33C]">
                  Quotation Price
                </span>
                <div className="inline-flex items-center rounded-md bg-[#1F2023] border border-[#3A3B3C] p-0.5 text-[10px] font-semibold">
                  {(["THB", "USD"] as const).map((cur) => (
                    <button
                      key={cur}
                      type="button"
                      onClick={() => onCurrencyChange(cur)}
                      className={`px-1.5 py-0.5 rounded transition-colors cursor-pointer ${
                        currency === cur
                          ? "bg-[#3A3B3C] text-[#C7F33C]"
                          : "text-slate-400 hover:text-slate-200"
                      }`}
                    >
                      {cur}
                    </button>
                  ))}
                </div>
              </div>

              <div className="mt-1.5 flex items-baseline gap-1 tabular-nums">
                <span className="text-xl font-bold text-slate-100 tracking-tight leading-none">
                  {pricing.quotationPriceFormatted}
                </span>
                {pricing.quotationPrice > 0 && (
                  <span className="text-xs font-medium text-slate-400">/pc</span>
                )}
              </div>

              <span className="mt-1 text-[10px] font-medium uppercase tracking-wider text-slate-500">
                Ex-Factory · {currency}
                {currency === "USD" ? " · ฿34/$" : ""}
              </span>

              {hasPriceRange && (
                <span className="mt-1 text-[10px] text-slate-400 tabular-nums">
                  Variants: ฿{product.minPriceThb.toLocaleString("en-US")} – ฿
                  {product.maxPriceThb.toLocaleString("en-US")}
                </span>
              )}
            </div>

            <div className="sm:border-l sm:border-[#3A3B3C]/70 sm:pl-3 pt-2.5 sm:pt-0 border-t sm:border-t-0 border-[#3A3B3C]/70">
              <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-slate-400 mb-1.5">
                <span>Step Tier</span>
                <span>Rate / pc</span>
              </div>

              {pricing.tiers.length > 0 ? (
                <div className="space-y-1 tabular-nums">
                  {pricing.tiers.map((tier, idx) => (
                    <div
                      key={`${tier.range}-${idx}`}
                      className="flex items-center justify-between gap-2 text-xs"
                    >
                      <span className="text-slate-300 font-medium">
                        {tier.range}
                      </span>
                      <div className="flex items-center gap-1.5">
                        {tier.discountPercent > 0 && (
                          <span className="text-[10px] text-slate-500">
                            -{tier.discountPercent}%
                          </span>
                        )}
                        <span className="font-semibold text-[#C7F33C]">
                          {tier.priceFormatted}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-[11px] text-slate-500">
                  Standard rate (no step tiers)
                </p>
              )}
            </div>
          </div>
        </div>

        {/* Specifications & Packing */}
        <div className="px-4 py-3">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 mb-2">
            Specifications &amp; Packing
          </div>

          <div className="divide-y divide-[#3A3B3C]/50 text-xs">
            {product.formulaNames && (
              <div className="py-2 first:pt-0 flex items-start justify-between gap-3">
                <span className="text-slate-400 shrink-0 font-medium">
                  {formulaLabel}
                </span>
                <span className="text-slate-200 text-right leading-relaxed">
                  {product.formulaNames}
                </span>
              </div>
            )}

            <div className="py-2 flex items-center justify-between gap-3 tabular-nums">
              <span className="text-slate-400 shrink-0 font-medium">
                HS-Code
              </span>
              <div className="flex items-center gap-1.5">
                <span className="text-slate-100 font-mono text-xs">
                  {product.hsCode || "—"}
                </span>
                {product.hsCode && (
                  <button
                    type="button"
                    onClick={() => onCopy(`hs-${product.id}`, product.hsCode!)}
                    className="p-1 rounded text-slate-500 hover:text-slate-200 hover:bg-[#3A3B3C] transition-colors cursor-pointer"
                    title="Copy HS-Code"
                    aria-label="Copy HS-Code"
                  >
                    {copiedKey === `hs-${product.id}` ? (
                      <Check className="w-3 h-3 text-[#C7F33C]" />
                    ) : (
                      <Copy className="w-3 h-3" />
                    )}
                  </button>
                )}
              </div>
            </div>

            <div className="py-2 flex items-center justify-between gap-3 tabular-nums">
              <span className="text-slate-400 shrink-0 font-medium">
                Carton Gross Weight
              </span>
              <span className="text-slate-200">
                {formatCartonWeightDisplay(product.cartonGrossWeight)}
              </span>
            </div>

            <div className="py-2 flex items-center justify-between gap-3 tabular-nums">
              <span className="text-slate-400 shrink-0 font-medium">
                Carton Dimension
              </span>
              <span className="text-slate-200">
                {product.cartonDimension || "—"}
              </span>
            </div>

            <div className="py-2 flex items-center justify-between gap-3 tabular-nums">
              <span className="text-slate-400 shrink-0 font-medium">
                Carton Quantity
              </span>
              <span className="text-slate-200">
                {formatCartonQuantityDisplay(product.cartonQuantity)}
              </span>
            </div>

            {product.cartons20ft && product.cartons40ft && (
              <div className="py-2 flex items-center justify-between gap-3 tabular-nums">
                <span className="text-slate-400 shrink-0 font-medium">
                  Container Capacity
                </span>
                <span className="text-slate-300 text-[11px]">
                  20ft: {product.cartons20ft.toLocaleString("en-US")} ctn · 40ft:{" "}
                  {product.cartons40ft.toLocaleString("en-US")} ctn
                </span>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Footer Actions */}
      <div className="px-4 py-2.5 border-t border-[#3A3B3C]/70 bg-[#252728] flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() =>
              onCopy(
                `spec-${product.id}`,
                formatProductSpecForClipboard(product, currency)
              )
            }
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
              copiedKey === `spec-${product.id}`
                ? "bg-[#C7F33C]/15 border-[#C7F33C]/40 text-[#C7F33C]"
                : "bg-transparent border-[#4E4F50] text-slate-200 hover:bg-[#3A3B3C]"
            }`}
          >
            {copiedKey === `spec-${product.id}` ? (
              <>
                <Check className="w-3.5 h-3.5" />
                <span>Copied</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" />
                <span>Copy Spec</span>
              </>
            )}
          </button>

          {product.productUrl && (
            <a
              href={product.productUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-[#3A3B3C] text-slate-300 hover:text-white hover:bg-[#3A3B3C] transition-colors"
            >
              <span>Web</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          )}
        </div>

        {canOpenProductPage && (
          <button
            type="button"
            onClick={() =>
              onNavigate(`/product?productId=${encodeURIComponent(product.id)}`)
            }
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-[#C7F33C] hover:bg-[#b0d635] text-black transition-colors cursor-pointer"
          >
            <span>Open Product</span>
            <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
    </div>
  );
}
