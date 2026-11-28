"use client";

import React, { memo, useMemo, useState } from "react";
import { Check, Package, Flame } from "lucide-react";
import { ProductListItemDTO } from "@/lib/product/product-dto";
import type { ProductCardDensity } from "@/lib/product/product-card-density-shared";
import {
  calculateContainerCartonRange,
  formatContainerRangeLabel,
} from "@/lib/product/container-loading";
import { getOptimizedCloudinaryUrl } from "@/lib/utils";

interface ProductCardRowProps {
  product: ProductListItemDTO;
  cardDensity?: ProductCardDensity;
  isSelected?: boolean;
  isChecked?: boolean;
  isDimmed?: boolean;
  onToggleCheck?: (id: string) => void;
  onSelect: (id: string) => void;
  onToggleBestSelling?: (id: string, isBestSelling: boolean) => void;
  onIntent?: (id: string) => void;
}

export const ProductCardRow = memo(function ProductCardRow({
  product,
  cardDensity = "compact",
  isChecked = false,
  isDimmed = false,
  onToggleCheck,
  onSelect,
  onToggleBestSelling,
  onIntent,
}: ProductCardRowProps) {
  const [isRowHovered, setIsRowHovered] = useState(false);
  const isCompact = cardDensity === "compact";
  const isBestSelling = (product.starRating || 0) > 0;
  const brandDisplay = product.brand?.trim() || "—";

  const standardSubtitle = useMemo(() => {
    const parts: string[] = [];
    if (product.brand?.trim()) {
      parts.push(product.brand.trim());
    }
    if (product.cartonQuantity && product.cartonQuantity > 0) {
      parts.push(`${product.cartonQuantity} pcs/ctn`);
    }
    return parts.join(" · ");
  }, [product.brand, product.cartonQuantity]);

  const handleRowClick = () => {
    onSelect(product.id);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      onSelect(product.id);
    }
  };

  // Format Price
  const formatPrice = (price: number) =>
    `฿${price.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  const genPriceText =
    product.minPrice > 0 && product.maxPrice > 0
      ? product.minPrice === product.maxPrice
        ? formatPrice(product.minPrice)
        : `${formatPrice(product.minPrice)} - ${formatPrice(product.maxPrice)}`
      : product.minPrice > 0
      ? formatPrice(product.minPrice)
      : "—";

  // Dynamic CBM & GW (only rendered in Standard mode)
  const numericCbm =
    typeof product.cbm === "number"
      ? product.cbm
      : parseFloat(product.cbm as unknown as string) || 0;

  const cbmFormatted =
    numericCbm > 0
      ? numericCbm < 0.01
        ? `${numericCbm.toFixed(4)} CBM`
        : `${numericCbm.toFixed(3)} CBM`
      : "— CBM";

  const gwFormatted = (() => {
    if (product.minGrossWeight && product.maxGrossWeight) {
      if (product.minGrossWeight === product.maxGrossWeight) {
        return `GW: ${Number(product.minGrossWeight.toFixed(2))} kg`;
      }
      return `GW: ${Number(product.minGrossWeight.toFixed(2))} - ${Number(product.maxGrossWeight.toFixed(2))} kg`;
    }
    if (product.cartonGrossWeight && product.cartonGrossWeight > 0) {
      return `GW: ${Number(product.cartonGrossWeight.toFixed(2))} kg`;
    }
    return "GW: —";
  })();

  // Memoize 20ft & 40ft container range calculations; skip 3D simulations completely in Compact mode
  const { container20ftText, container40ftText } = useMemo(() => {
    if (isCompact) {
      return { container20ftText: "", container40ftText: "" };
    }
    const dims = {
      cartonWidth: product.cartonWidth,
      cartonLength: product.cartonLength,
      cartonHeight: product.cartonHeight,
      cartonDimension: product.cartonDimension,
      cbm: product.cbm,
      cartonGrossWeight: product.cartonGrossWeight,
      minGrossWeight: product.minGrossWeight,
      maxGrossWeight: product.maxGrossWeight,
    };
    const r20 = calculateContainerCartonRange(dims, "20ft");
    const r40 = calculateContainerCartonRange(dims, "40ft");
    return {
      container20ftText: formatContainerRangeLabel("20ft", r20),
      container40ftText: formatContainerRangeLabel("40ft", r40),
    };
  }, [
    isCompact,
    product.cartonWidth,
    product.cartonLength,
    product.cartonHeight,
    product.cartonDimension,
    product.cbm,
    product.cartonGrossWeight,
    product.minGrossWeight,
    product.maxGrossWeight,
  ]);

  if (isCompact) {
    return (
      <div
        role="button"
        tabIndex={0}
        onClick={handleRowClick}
        onKeyDown={handleKeyDown}
        onPointerEnter={() => {
          setIsRowHovered(true);
          onIntent?.(product.id);
        }}
        onPointerLeave={() => setIsRowHovered(false)}
        onFocus={() => {
          setIsRowHovered(true);
          onIntent?.(product.id);
        }}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
            setIsRowHovered(false);
          }
        }}
        className={`group/row w-full text-left transition-colors duration-100 cursor-pointer select-none px-3 py-1.5 flex items-center min-h-[36px] border-b border-[#3A3B3C]/60 [content-visibility:auto] [contain-intrinsic-size:auto_37px] ${
          isChecked
            ? "bg-[#252820]/45 hover:bg-[#2C3122]/60 text-white"
            : isDimmed
            ? "text-slate-500 hover:bg-[#3A3B3C]/35"
            : "text-slate-100 hover:bg-[#3A3B3C]/45"
        }`}
      >
        {/* Desktop Single-Line Flat Layout (Matches AccountCardRow Compact standard) */}
        <div className="hidden sm:grid grid-cols-[20px_minmax(0,1fr)_136px_136px] gap-3 items-center w-full">
          {/* Col 0: Checkbox for Batch Print Selection */}
          <div
            role="checkbox"
            aria-checked={isChecked}
            tabIndex={0}
            onClick={(e) => {
              e.stopPropagation();
              onToggleCheck?.(product.id);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.stopPropagation();
                e.preventDefault();
                onToggleCheck?.(product.id);
              }
            }}
            className="w-5 h-5 flex items-center justify-center shrink-0 cursor-pointer"
            title={isChecked ? "Deselect for print" : "Select for print"}
          >
            <div
              className={`w-4 h-4 rounded transition-colors shrink-0 flex items-center justify-center border ${
                isChecked
                  ? "bg-[#242D16] border-[#688523] text-[#C7F33C]"
                  : "border-[#4E5052] bg-[#2D2E30] group-hover/row:border-slate-400"
              }`}
            >
              {isChecked && <Check className="w-3 h-3 stroke-[2.5]" />}
            </div>
          </div>

          {/* Col 1: Product Name + Variant Count + Best Selling Pin */}
          <div className="min-w-0 pr-2 flex items-center gap-1.5">
            <h4
              className={`font-medium text-[13px] leading-snug truncate transition-colors ${
                isDimmed
                  ? "text-slate-500 group-hover/row:text-slate-300"
                  : isChecked
                  ? "text-white font-semibold"
                  : "text-slate-100 group-hover/row:text-white"
              }`}
              title={product.name}
            >
              {product.name}
            </h4>
            {product.variantCount > 1 && (
              <span
                className={`text-[10px] font-semibold px-1.5 py-0.5 rounded leading-none shrink-0 tabular-nums transition-colors ${
                  isDimmed
                    ? "bg-[#252728] text-slate-500"
                    : "bg-[#3A3B3C] text-slate-300"
                }`}
                title={`${product.variantCount} variants`}
              >
                {product.variantCount}
              </span>
            )}
            {isBestSelling || isRowHovered ? (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleBestSelling?.(product.id, !isBestSelling);
                }}
                className={`w-5 h-5 rounded-full shrink-0 flex items-center justify-center transition-colors cursor-pointer ${
                  isBestSelling
                    ? isDimmed
                      ? "bg-amber-500/10 text-amber-300/50 border border-amber-500/20"
                      : "bg-amber-500/15 text-amber-300 border border-amber-500/40 hover:bg-amber-500/25"
                    : "text-slate-400 hover:text-amber-300 hover:bg-[#3A3B3C]"
                }`}
                title={isBestSelling ? "Remove from Best Selling" : "Pin as Best Selling in this category"}
              >
                <Flame
                  className={`w-3 h-3 ${
                    isBestSelling ? "fill-amber-400 text-amber-400" : "text-slate-400"
                  }`}
                />
              </button>
            ) : (
              <span className="w-5 h-5 shrink-0" aria-hidden="true" />
            )}
          </div>

          {/* Col 2: Brand */}
          <div className="w-[136px] shrink-0 flex items-center">
            <span
              className={`font-normal text-xs leading-tight truncate ${
                isDimmed ? "text-slate-600 group-hover/row:text-slate-400" : "text-slate-400"
              }`}
              title={brandDisplay}
            >
              {brandDisplay}
            </span>
          </div>

          {/* Col 3: General Export Price */}
          <div className="w-[136px] shrink-0 flex items-center justify-end">
            <span
              className={`text-xs font-semibold leading-tight truncate text-right tabular-nums ${
                isDimmed
                  ? "text-slate-500 group-hover/row:text-slate-300"
                  : isChecked
                  ? "text-white"
                  : "text-slate-100"
              }`}
              title={genPriceText}
            >
              {genPriceText}
            </span>
          </div>
        </div>

        {/* Mobile Compact Single-Line Layout */}
        <div className="flex sm:hidden items-center justify-between gap-2.5 w-full">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <div
              role="checkbox"
              aria-checked={isChecked}
              tabIndex={0}
              onClick={(e) => {
                e.stopPropagation();
                onToggleCheck?.(product.id);
              }}
              className="w-5 h-5 flex items-center justify-center shrink-0 cursor-pointer"
            >
              <div
                className={`w-4 h-4 rounded transition-colors shrink-0 flex items-center justify-center border ${
                  isChecked
                    ? "bg-[#242D16] border-[#688523] text-[#C7F33C]"
                    : "border-[#4E5052] bg-[#2D2E30]"
                }`}
              >
                {isChecked && <Check className="w-3 h-3 stroke-[2.5]" />}
              </div>
            </div>
            <h4
              className={`text-[13px] font-medium truncate ${
                isDimmed ? "text-slate-500" : "text-slate-100"
              }`}
              title={product.name}
            >
              {product.name}
            </h4>
            {product.variantCount > 1 && (
              <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded leading-none bg-[#3A3B3C] text-slate-300 shrink-0 tabular-nums">
                {product.variantCount}
              </span>
            )}
            {isBestSelling && (
              <Flame className="w-3 h-3 fill-amber-400 text-amber-400 shrink-0" />
            )}
          </div>

          <span
            className={`text-xs font-semibold tabular-nums shrink-0 ${
              isDimmed ? "text-slate-500" : "text-slate-100"
            }`}
          >
            {genPriceText}
          </span>
        </div>
      </div>
    );
  }

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={handleRowClick}
      onKeyDown={handleKeyDown}
      onPointerEnter={() => {
        setIsRowHovered(true);
        onIntent?.(product.id);
      }}
      onPointerLeave={() => setIsRowHovered(false)}
      onFocus={() => {
        setIsRowHovered(true);
        onIntent?.(product.id);
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setIsRowHovered(false);
        }
      }}
      className={`group w-full text-left rounded-xl transition-colors duration-150 cursor-pointer select-none px-4 py-2 mb-2 flex items-center min-h-[56px] border [content-visibility:auto] [contain-intrinsic-size:auto_64px] ${
        isChecked
          ? "bg-[#303524] border-[#688523]/70 hover:bg-[#363C28] text-white"
          : isDimmed
          ? "bg-[#3A3B3C]/50 border-transparent hover:bg-[#3A3B3C]/80 text-slate-500"
          : "bg-[#3A3B3C] border-transparent hover:bg-[#444648] text-slate-100"
      }`}
    >
      {/* Desktop Standard Card Layout (Matches AccountCardRow Standard card) */}
      <div className="hidden sm:grid grid-cols-[20px_40px_minmax(0,1fr)_116px_148px_132px] gap-3 items-center w-full">
        {/* Col 0: Checkbox for Batch Print Selection */}
        <div
          role="checkbox"
          aria-checked={isChecked}
          tabIndex={0}
          onClick={(e) => {
            e.stopPropagation();
            onToggleCheck?.(product.id);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.stopPropagation();
              e.preventDefault();
              onToggleCheck?.(product.id);
            }
          }}
          className="w-5 h-5 flex items-center justify-center shrink-0 cursor-pointer"
          title={isChecked ? "Deselect for print" : "Select for print"}
        >
          <div
            className={`w-4 h-4 rounded transition-colors shrink-0 flex items-center justify-center border ${
              isChecked
                ? "bg-[#242D16] border-[#688523] text-[#C7F33C]"
                : "border-[#4E5052] bg-[#2D2E30] group-hover:border-slate-400"
            }`}
          >
            {isChecked && <Check className="w-3 h-3 stroke-[2.5]" />}
          </div>
        </div>

        {/* Col 1: Square Product Image */}
        <div
          className={`w-10 h-10 rounded-lg bg-[#252728] border border-[#4E4F50]/60 overflow-hidden flex items-center justify-center shrink-0 relative transition-opacity duration-150 ${
            isDimmed ? "opacity-40 group-hover:opacity-80" : "opacity-100"
          }`}
        >
          {product.primaryImageUrl ? (
            <img
              src={getOptimizedCloudinaryUrl(product.primaryImageUrl, 100)}
              alt={product.name}
              className="w-full h-full object-cover"
              loading="lazy"
              decoding="async"
              onError={(e) => {
                (e.currentTarget as HTMLElement).style.display = "none";
              }}
            />
          ) : (
            <Package className="w-4 h-4 text-slate-400" />
          )}
        </div>

        {/* Col 2: Product Name + Brand/Spec Subtitle */}
        <div className="min-w-0 pr-2 flex flex-col justify-center">
          <div className="flex items-center gap-1.5 min-w-0">
            <h4
              className={`font-semibold text-[13px] leading-tight truncate transition-colors ${
                isDimmed
                  ? "text-slate-400 group-hover:text-slate-200"
                  : "text-slate-100"
              }`}
              title={product.name}
            >
              {product.name}
            </h4>
            {product.variantCount > 1 && (
              <span
                className={`text-[10px] font-bold px-1.5 py-0.5 rounded leading-none shrink-0 tabular-nums transition-colors ${
                  isDimmed
                    ? "bg-[#252728] text-slate-500"
                    : "bg-[#252728] text-slate-300"
                }`}
              >
                {product.variantCount}
              </span>
            )}

            {/* Best Selling Badge / Action */}
            {isBestSelling || isRowHovered ? (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleBestSelling?.(product.id, !isBestSelling);
                }}
                className={`w-5 h-5 rounded-full shrink-0 flex items-center justify-center transition-colors cursor-pointer ${
                  isBestSelling
                    ? isDimmed
                      ? "bg-amber-500/10 text-amber-300/50 border border-amber-500/20"
                      : "bg-amber-500/15 text-amber-300 border border-amber-500/40 hover:bg-amber-500/25"
                    : "bg-[#252728] hover:bg-[#323438] text-slate-400 hover:text-amber-300"
                }`}
                title={isBestSelling ? "Remove from Best Selling" : "Pin as Best Selling in this category"}
              >
                <Flame
                  className={`w-3 h-3 ${
                    isBestSelling ? "fill-amber-400 text-amber-400" : "text-slate-400"
                  }`}
                />
              </button>
            ) : (
              <span className="w-5 h-5 shrink-0" aria-hidden="true" />
            )}
          </div>
          {standardSubtitle && (
            <p
              className={`text-xs font-normal leading-tight truncate mt-0.5 ${
                isDimmed ? "text-slate-500" : "text-slate-400"
              }`}
              title={standardSubtitle}
            >
              {standardSubtitle}
            </p>
          )}
        </div>

        {/* Col 3: GW & CBM */}
        <div className="min-w-0 flex flex-col justify-center tabular-nums">
          <span
            className={`text-xs font-normal leading-tight truncate ${
              isDimmed ? "text-slate-500 group-hover:text-slate-400" : "text-slate-300"
            }`}
            title={gwFormatted}
          >
            {gwFormatted}
          </span>
          <span
            className={`text-[11px] font-normal leading-tight truncate mt-0.5 ${
              isDimmed ? "text-slate-600 group-hover:text-slate-400" : "text-slate-400"
            }`}
            title={cbmFormatted}
          >
            {cbmFormatted}
          </span>
        </div>

        {/* Col 4: Container 20ft & 40ft */}
        <div className="min-w-0 flex flex-col justify-center tabular-nums">
          <span
            className={`text-xs font-normal leading-tight truncate ${
              isDimmed ? "text-slate-500 group-hover:text-slate-400" : "text-slate-300"
            }`}
            title={container20ftText}
          >
            {container20ftText}
          </span>
          <span
            className={`text-[11px] font-normal leading-tight truncate mt-0.5 ${
              isDimmed ? "text-slate-600 group-hover:text-slate-400" : "text-slate-400"
            }`}
            title={container40ftText}
          >
            {container40ftText}
          </span>
        </div>

        {/* Col 5: General Export Price */}
        <div className="min-w-0 flex flex-col justify-center items-end text-right tabular-nums">
          <span
            className={`text-[13px] font-semibold leading-tight truncate ${
              isDimmed
                ? "text-slate-500 group-hover:text-slate-300"
                : "text-slate-100"
            }`}
            title={genPriceText}
          >
            {genPriceText}
          </span>
        </div>
      </div>

      {/* Mobile Standard Layout */}
      <div className="flex sm:hidden flex-col gap-2 w-full py-0.5">
        <div className="flex items-center gap-2.5 min-w-0">
          <div
            role="checkbox"
            aria-checked={isChecked}
            tabIndex={0}
            onClick={(e) => {
              e.stopPropagation();
              onToggleCheck?.(product.id);
            }}
            className="w-5 h-5 flex items-center justify-center shrink-0 cursor-pointer"
          >
            <div
              className={`w-4 h-4 rounded transition-colors shrink-0 flex items-center justify-center border ${
                isChecked
                  ? "bg-[#242D16] border-[#688523] text-[#C7F33C]"
                  : "border-[#4E5052] bg-[#2D2E30]"
              }`}
            >
              {isChecked && <Check className="w-3 h-3 stroke-[2.5]" />}
            </div>
          </div>

          <div
            className={`w-10 h-10 rounded-lg bg-[#252728] border border-[#4E4F50]/60 overflow-hidden flex items-center justify-center shrink-0 relative ${
              isDimmed ? "opacity-40" : "opacity-100"
            }`}
          >
            {product.primaryImageUrl ? (
              <img
                src={getOptimizedCloudinaryUrl(product.primaryImageUrl, 80)}
                alt={product.name}
                className="w-full h-full object-cover"
                loading="lazy"
                decoding="async"
              />
            ) : (
              <Package className="w-4 h-4 text-slate-400" />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 min-w-0">
              <h4
                className={`text-[13px] font-semibold truncate ${
                  isDimmed ? "text-slate-500" : "text-slate-100"
                }`}
              >
                {product.name}
              </h4>
              {product.variantCount > 1 && (
                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded leading-none shrink-0 tabular-nums bg-[#252728] text-slate-300">
                  {product.variantCount}
                </span>
              )}
              {isBestSelling && (
                <Flame className="w-3 h-3 fill-amber-400 text-amber-400 shrink-0" />
              )}
            </div>
            <div className="mt-0.5 flex items-center justify-between gap-2">
              {standardSubtitle ? (
                <span className="text-xs text-slate-400 truncate">{standardSubtitle}</span>
              ) : (
                <span />
              )}
              <span
                className={`text-xs font-semibold tabular-nums shrink-0 ${
                  isDimmed ? "text-slate-500" : "text-slate-100"
                }`}
              >
                {genPriceText}
              </span>
            </div>
          </div>
        </div>
        <div
          className={`flex items-center justify-between text-[11px] pl-7 pt-1 border-t border-white/5 tabular-nums ${
            isDimmed ? "text-slate-600" : "text-slate-400"
          }`}
        >
          <span>{gwFormatted} · {cbmFormatted}</span>
          <span>{container20ftText} | {container40ftText}</span>
        </div>
      </div>
    </div>
  );
});
