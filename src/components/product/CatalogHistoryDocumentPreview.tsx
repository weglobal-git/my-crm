"use client";

import React, { useMemo, useState } from "react";
import { ExternalLink, Flame, Package } from "lucide-react";
import { SBHeader } from "@/components/common/SBHeader";
import { getOptimizedCloudinaryUrl } from "@/lib/utils";
import { formatCatalogPriceNumber } from "@/lib/product/catalog-pricing";
import {
  ProductCatalogHistoryDetailDTO,
  ProductCatalogItemSnapshot,
  formatCatalogHistoryDateTime,
} from "@/lib/product/catalog-history-dto";

const HistoryBulletIcon = () => (
  <span className="inline-flex items-center justify-center w-2.5 h-2.5 shrink-0 text-[#008C7F] mr-1 mt-[2px]">
    <svg className="w-2 h-2" viewBox="0 0 16 16" fill="currentColor">
      <circle cx="8" cy="8" r="6.2" fill="none" stroke="currentColor" strokeWidth="1.6" />
      <circle cx="8" cy="8" r="2.8" fill="currentColor" />
    </svg>
  </span>
);

function formatDim(dim?: string | null): string {
  if (!dim || !dim.trim()) return "—";
  const trimmed = dim.trim();
  return trimmed.toLowerCase().endsWith("cm") ? trimmed : `${trimmed} cm`;
}

function SnapshotImage({
  src,
  size = 400,
  className,
  iconSize = "w-10 h-10",
}: {
  src?: string | null;
  size?: number;
  className?: string;
  iconSize?: string;
}) {
  const [hasError, setHasError] = useState(false);
  const optimizedSrc = getOptimizedCloudinaryUrl(src, size, "fit");

  if (!optimizedSrc || hasError) {
    return (
      <div className="w-full h-full flex items-center justify-center bg-[#F8F9FA] text-slate-300 aspect-square">
        <Package className={`${iconSize} text-slate-300 stroke-[1.25]`} />
      </div>
    );
  }

  return (
    <img
      src={optimizedSrc}
      alt=""
      className={className}
      loading="lazy"
      onError={() => setHasError(true)}
    />
  );
}

interface CatalogHistoryDocumentPreviewProps {
  catalog: ProductCatalogHistoryDetailDTO;
  availableCategories?: { category: string; order?: number }[];
}

export function CatalogHistoryDocumentPreview({
  catalog,
  availableCategories = [],
}: CatalogHistoryDocumentPreviewProps) {
  const opts = catalog.optionsSnapshot;
  const currency = opts.currency;
  const savedDateTime = formatCatalogHistoryDateTime(
    catalog.savedAt || catalog.createdAt
  );

  const sortedItems = useMemo(() => {
    const list = [...catalog.itemsSnapshot];
    if (opts.sortBy === "type") {
      return list.sort((a, b) => {
        const catA = a.category || "General";
        const catB = b.category || "General";
        const cmp = catA.localeCompare(catB);
        if (cmp !== 0) return cmp;
        return a.name.localeCompare(b.name);
      });
    }
    if (opts.sortBy === "brand") {
      return list.sort((a, b) => {
        const bA = a.brand || "General";
        const bB = b.brand || "General";
        const cmp = bA.localeCompare(bB);
        if (cmp !== 0) return cmp;
        return a.name.localeCompare(b.name);
      });
    }
    return list;
  }, [catalog.itemsSnapshot, opts.sortBy]);

  const groupedCategories = useMemo(() => {
    const map = new Map<string, ProductCatalogItemSnapshot[]>();
    for (const item of sortedItems) {
      const cat = item.category?.trim() || "General";
      if (!map.has(cat)) map.set(cat, []);
      map.get(cat)!.push(item);
    }

    const orderMap = new Map<string, number>();
    availableCategories.forEach((cat, idx) => {
      orderMap.set(
        cat.category.toLowerCase().trim(),
        typeof cat.order === "number" ? cat.order : idx
      );
    });

    return Array.from(map.entries())
      .sort(([catA], [catB]) => {
        const oA = orderMap.get(catA.toLowerCase().trim());
        const oB = orderMap.get(catB.toLowerCase().trim());
        if (oA !== undefined && oB !== undefined) return oA - oB;
        if (oA !== undefined) return -1;
        if (oB !== undefined) return 1;
        return catA.localeCompare(catB);
      })
      .map(([category, items]) => ({ category, items }));
  }, [sortedItems, availableCategories]);

  const listSections = useMemo(
    () =>
      opts.groupByCategory
        ? groupedCategories
        : [{ category: "", items: sortedItems }],
    [opts.groupByCategory, groupedCategories, sortedItems]
  );

  const gridPages = useMemo(() => {
    const pageSize = 4;
    const pages: Array<{
      category?: string;
      categoryTotalCount?: number;
      categoryPageIdx?: number;
      categoryTotalPages?: number;
      items: ProductCatalogItemSnapshot[];
    }> = [];

    if (!opts.groupByCategory) {
      for (let i = 0; i < sortedItems.length; i += pageSize) {
        pages.push({ items: sortedItems.slice(i, i + pageSize) });
      }
      return pages;
    }

    for (const { category, items } of groupedCategories) {
      const totalPages = Math.ceil(items.length / pageSize);
      for (let i = 0; i < items.length; i += pageSize) {
        pages.push({
          category,
          categoryTotalCount: items.length,
          categoryPageIdx: Math.floor(i / pageSize),
          categoryTotalPages: totalPages,
          items: items.slice(i, i + pageSize),
        });
      }
    }
    return pages;
  }, [opts.groupByCategory, groupedCategories, sortedItems]);

  if (opts.layoutMode === "grid") {
    return (
      <div className="catalog-grid-pages w-full flex flex-col items-center gap-8 print:block print:gap-0">
        {gridPages.map((page, pageIdx) => (
          <div
            key={pageIdx}
            className="catalog-page w-full max-w-[820px] bg-white text-black rounded-xl px-6 py-4 sm:px-7 sm:py-5 flex flex-col justify-between min-h-[600px] font-sans"
          >
            {opts.showDocHeader && <SBHeader />}

            {pageIdx === 0 && (
              <div className="text-center mt-2 mb-1 shrink-0">
                <h1 className="text-[20px] font-normal tracking-[0.14em] uppercase text-black leading-tight">
                  PRODUCT CATALOG
                </h1>
              </div>
            )}

            {opts.groupByCategory && page.category && (
              <div className="flex items-center justify-between border-b-[1.5px] border-[#00756B] pb-1 mb-2 mt-1.5 shrink-0 print-category-header">
                <div className="flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-[#00756B] shrink-0" />
                  <h3 className="text-[10px] font-bold uppercase tracking-wide text-[#00756B]">
                    {page.category}
                  </h3>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-[8.5px] font-bold px-2 py-0.5 rounded-md bg-[#E6F9F7] text-[#005E56] uppercase tracking-wider">
                    {page.categoryTotalCount}{" "}
                    {page.categoryTotalCount === 1 ? "Product" : "Products"}
                  </span>
                  {(page.categoryTotalPages || 0) > 1 && (
                    <span className="text-[8.5px] font-medium text-slate-500">
                      (Part {(page.categoryPageIdx || 0) + 1} of {page.categoryTotalPages})
                    </span>
                  )}
                </div>
              </div>
            )}

            <div className="print-grid-layout grid grid-cols-1 sm:grid-cols-2 gap-x-5 gap-y-5 flex-1 my-2">
              {page.items.map((item) => {
                const numericCbm = item.cbm && item.cbm > 0 ? item.cbm : 0;
                const cartons20ft = numericCbm > 0 ? Math.floor(28 / numericCbm) : 0;
                const cartons40ft = numericCbm > 0 ? Math.floor(58 / numericCbm) : 0;
                const displayedTiers =
                  opts.maxSteps === "all"
                    ? item.stepTiers
                    : item.stepTiers.slice(
                        0,
                        typeof opts.maxSteps === "number" ? opts.maxSteps : 1
                      );
                const isBestSelling = item.starRating > 0;
                const hasClickableLink = Boolean(
                  opts.showClickImageLink && item.websiteUrl
                );

                const gridImageCard = (
                  <div
                    className="relative w-full aspect-square bg-[#F5F7F7] rounded-xl overflow-hidden border border-slate-200/80 shrink-0 self-start"
                    style={{ width: "100%", aspectRatio: "1 / 1", height: "auto" }}
                  >
                    <SnapshotImage
                      src={item.primaryImageUrl}
                      size={500}
                      className="w-full h-full object-contain aspect-square"
                      iconSize="w-12 h-12"
                    />
                    {opts.showType && item.category && (
                      <span className="absolute top-2 left-2 px-2 py-0.5 rounded-full bg-white/95 text-[8px] font-bold text-[#1F2937] uppercase tracking-wider border border-slate-200">
                        {item.category}
                      </span>
                    )}
                    {opts.showTopSell && isBestSelling && (
                      <span className="absolute top-2 right-2 px-2 py-0.5 rounded-full bg-[#C7F33C] text-[8px] font-bold border border-black text-black uppercase tracking-wider flex items-center gap-1">
                        <Flame className="w-2.5 h-2.5 fill-black text-black" />
                        Top Sell
                      </span>
                    )}
                    {hasClickableLink && (
                      <span className="absolute bottom-2 left-1/2 -translate-x-1/2 inline-block px-2 py-0.5 rounded bg-[#E6F9F7]/95 text-[#006B63] text-[8px] font-semibold leading-tight tracking-tight whitespace-nowrap border border-[#008C7F]/20">
                        Click Image
                      </span>
                    )}
                  </div>
                );

                return (
                  <div key={item.productId} className="flex flex-col self-start w-full">
                    {opts.showImage &&
                      (hasClickableLink && item.websiteUrl ? (
                        <a
                          href={item.websiteUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          title={item.websiteUrl}
                          className="block no-underline hover:opacity-90 transition-opacity"
                        >
                          {gridImageCard}
                        </a>
                      ) : (
                        gridImageCard
                      ))}

                    <div className="flex items-center gap-1.5 flex-wrap mt-2">
                      <h4
                        className="text-[10.5px] font-bold text-black line-clamp-2 leading-snug"
                        title={item.name}
                      >
                        {item.name}
                      </h4>
                      {!opts.showImage && hasClickableLink && item.websiteUrl && (
                        <a
                          href={item.websiteUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-0.5 px-1.5 py-[1px] rounded bg-[#E6F9F7] text-[#006B63] text-[7.5px] font-semibold leading-tight whitespace-nowrap no-underline"
                        >
                          <span>Product Page</span>
                          <ExternalLink className="w-2 h-2" />
                        </a>
                      )}
                    </div>

                    <div className="border-b border-slate-300/80 w-full my-1.5" />

                    <div className="flex items-start justify-between gap-2.5">
                      <div className="flex-1 min-w-0 space-y-0.5 text-[8.5px] leading-[1.32] text-[#1F2937] print:text-black">
                        {opts.showFormulas && item.formulaNames && (
                          <div className="line-clamp-2 break-words" title={item.formulaNames}>
                            <span className="font-semibold text-black">
                              {item.formulaCount}{" "}
                              {item.formulaCount === 1 ? "Formula:" : "Formulas:"}
                            </span>{" "}
                            <span>{item.formulaNames}</span>
                          </div>
                        )}
                        {(opts.showCartonQuantity || opts.showCartonGrossWeight) && (
                          <div className="flex items-center flex-wrap gap-x-1.5 gap-y-0.5">
                            {opts.showCartonQuantity && (
                              <span className="inline-flex items-center gap-1">
                                <Package className="w-2.5 h-2.5 text-[#008C7F] shrink-0" />
                                <span className="font-medium text-black">
                                  {item.cartonQuantity
                                    ? `${item.cartonQuantity} pcs/ctn`
                                    : "—"}
                                </span>
                              </span>
                            )}
                            {opts.showCartonQuantity && opts.showCartonGrossWeight && (
                              <span className="text-slate-300 select-none">·</span>
                            )}
                            {opts.showCartonGrossWeight && (
                              <span className="inline-flex items-center gap-1">
                                <span className="font-medium text-black">GW:</span>
                                <span>
                                  {item.cartonGrossWeight
                                    ? `${Number(item.cartonGrossWeight.toFixed(2))} kg`
                                    : "—"}
                                </span>
                              </span>
                            )}
                          </div>
                        )}
                        {(opts.showCartonDimension || opts.showHsCode) && (
                          <div className="flex items-center flex-wrap gap-x-1.5 gap-y-0.5">
                            {opts.showCartonDimension && (
                              <span className="inline-flex items-center gap-1">
                                <span className="font-medium text-black">Dim:</span>
                                <span>{formatDim(item.cartonDimension)}</span>
                              </span>
                            )}
                            {opts.showCartonDimension && opts.showHsCode && (
                              <span className="text-slate-300 select-none">·</span>
                            )}
                            {opts.showHsCode && (
                              <span className="inline-flex items-center gap-1 tabular-nums">
                                <span className="font-medium text-black">HS:</span>
                                <span>{item.hsCode || "—"}</span>
                              </span>
                            )}
                          </div>
                        )}
                        {opts.showCbmContainer && numericCbm > 0 && (
                          <div className="flex items-center flex-wrap gap-x-1.5 gap-y-0.5 tabular-nums">
                            <span className="inline-flex items-center gap-1">
                              <span className="font-medium text-black">20ft:</span>
                              <span>{cartons20ft.toLocaleString()} ctn</span>
                            </span>
                            <span className="text-slate-300 select-none">·</span>
                            <span className="inline-flex items-center gap-1">
                              <span className="font-medium text-black">40ft:</span>
                              <span>{cartons40ft.toLocaleString()} ctn</span>
                            </span>
                          </div>
                        )}
                        {opts.showExclusiveDistributor && (
                          <div className="pt-0.5 flex items-center">
                            <span className="inline-flex items-center gap-1 text-[#00756B] text-[8.5px] font-bold tracking-tight">
                              <span className="w-1.5 h-1.5 rounded-full bg-[#00756B] shrink-0" />
                              5% Distribution Support
                            </span>
                          </div>
                        )}
                      </div>

                      {(opts.showExportPrice ||
                        (opts.showStepPrice && opts.showOnlyStep !== null)) && (
                        <div className="shrink-0 text-right flex flex-col items-end">
                          <div className="flex items-baseline tabular-nums">
                            {currency === "USD" && (
                              <span className="text-[14px] sm:text-[15px] font-black text-black tracking-tight leading-none">
                                $
                              </span>
                            )}
                            <span className="text-[14px] sm:text-[15px] font-black text-black tracking-tight leading-none">
                              {formatCatalogPriceNumber(item.finalExportPrice, currency)}
                            </span>
                            {currency === "THB" && (
                              <span className="text-[14px] sm:text-[15px] font-black text-black tracking-tight leading-none ml-0.5">
                                ฿
                              </span>
                            )}
                          </div>
                          <div className="text-[7.5px] text-slate-500 print:text-black font-medium text-right mt-0.5 uppercase tracking-wide">
                            Ex-Factory · {currency}
                          </div>

                          {opts.showStepPrice && opts.showOnlyStep === null && (
                            <div className="mt-1 flex flex-col items-end gap-0.5">
                              {displayedTiers.length > 0 ? (
                                displayedTiers.map((t, idx) => (
                                  <span
                                    key={idx}
                                    className="inline-flex items-center gap-1 px-1.5 py-[1px] rounded bg-[#E6F9F7] text-[#005E56] text-[8px] font-medium border border-[#008C7F]/25 whitespace-nowrap tabular-nums"
                                  >
                                    <span className="text-[#00756B] font-normal">
                                      {t.maxQuantity
                                        ? `${t.minQuantity}-${t.maxQuantity} ctns:`
                                        : `${t.minQuantity}+ ctns:`}
                                    </span>
                                    <strong className="text-[#005E56] font-bold">
                                      {currency === "USD" ? "$" : ""}
                                      {formatCatalogPriceNumber(t.price, currency)}
                                      {currency === "THB" ? "฿" : ""}
                                    </strong>
                                  </span>
                                ))
                              ) : (
                                <span className="text-[8px] text-slate-400 italic">
                                  Single Tier
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {opts.showDocFooter && (
              <div className="pt-1.5 mt-auto border-t border-slate-400 flex items-center justify-between text-[8.5px] text-[#1F2937] print:text-black gap-2">
                <span>
                  * Preliminary catalog &amp; specifications for commercial discussion. Subject to final agreement.
                </span>
                <span className="shrink-0 text-right font-medium tabular-nums">
                  Saved: {savedDateTime} · Valid: 30 days · Page {pageIdx + 1} of{" "}
                  {gridPages.length}
                </span>
              </div>
            )}
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className="catalog-list-sheet w-full max-w-[820px] bg-white text-black rounded-xl px-6 py-4 sm:px-7 sm:py-5 space-y-3 font-sans">
      {opts.showDocHeader && <SBHeader />}

      <div className="text-center">
        <h1 className="text-[20px] font-normal tracking-[0.14em] uppercase text-black leading-tight">
          PRODUCT CATALOG
        </h1>
      </div>

      <div className="space-y-4">
        {listSections.map((section, sIdx) => (
          <div key={section.category || sIdx} className="print-category-group space-y-1.5">
            {opts.groupByCategory && section.category && (
              <div className="flex items-center justify-between pb-1 pt-2 first:pt-0 border-b-[1.5px] border-[#00756B] print-category-header">
                <div className="flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-[#00756B] shrink-0" />
                  <h3 className="text-[10px] font-bold uppercase tracking-wide text-[#00756B]">
                    {section.category}
                  </h3>
                </div>
                <span className="text-[8.5px] font-bold px-2 py-0.5 rounded-md bg-[#E6F9F7] text-[#005E56] uppercase tracking-wider">
                  {section.items.length}{" "}
                  {section.items.length === 1 ? "Product" : "Products"}
                </span>
              </div>
            )}

            <div className="print-list-layout flex flex-col">
              {section.items.map((item) => {
                const numericCbm = item.cbm && item.cbm > 0 ? item.cbm : 0;
                const cartons20ft = numericCbm > 0 ? Math.floor(28 / numericCbm) : 0;
                const cartons40ft = numericCbm > 0 ? Math.floor(58 / numericCbm) : 0;
                const displayedTiers =
                  opts.maxSteps === "all"
                    ? item.stepTiers
                    : item.stepTiers.slice(
                        0,
                        typeof opts.maxSteps === "number" ? opts.maxSteps : 1
                      );
                const isBestSelling = item.starRating > 0;
                const hasClickableLink = Boolean(
                  opts.showClickImageLink && item.websiteUrl
                );

                const listImageBox = (
                  <div className="w-20 sm:w-24 self-stretch shrink-0 bg-[#F5F7F7] flex flex-col items-center justify-center border-r border-slate-200/80 overflow-hidden relative p-1.5 gap-1">
                    <div className="w-full flex-1 min-h-[60px] flex items-center justify-center overflow-hidden">
                      <SnapshotImage
                        src={item.primaryImageUrl}
                        size={300}
                        className="w-full h-full object-contain max-h-[82px]"
                        iconSize="w-7 h-7"
                      />
                    </div>
                    {hasClickableLink && (
                      <span className="inline-block px-1.5 py-[1px] rounded bg-[#E6F9F7] text-[#006B63] text-[7.5px] font-semibold leading-tight tracking-tight whitespace-nowrap shrink-0">
                        Click Image
                      </span>
                    )}
                    {opts.showTopSell && isBestSelling && (
                      <span className="absolute top-1.5 px-1.5 py-0.5 rounded-full bg-[#C7F33C] text-[7.5px] font-bold text-black uppercase tracking-wider flex items-center gap-0.5 z-10">
                        <Flame className="w-2 h-2 fill-black text-black" />
                        Top Sell
                      </span>
                    )}
                  </div>
                );

                return (
                  <div
                    key={item.productId}
                    className="print-list-card print-product-card bg-white text-black border-b border-slate-300/90 overflow-hidden flex items-stretch"
                  >
                    {opts.showImage &&
                      (hasClickableLink && item.websiteUrl ? (
                        <a
                          href={item.websiteUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          title={item.websiteUrl}
                          className="self-stretch shrink-0 flex no-underline hover:opacity-85 transition-opacity"
                        >
                          {listImageBox}
                        </a>
                      ) : (
                        listImageBox
                      ))}

                    <div className="flex-1 min-w-0 px-2.5 py-2 sm:px-3 sm:py-2.5 flex flex-col justify-center">
                      <div className="flex items-center gap-1.5 flex-wrap mb-1">
                        <h4
                          className="text-[10.5px] font-bold text-black leading-snug"
                          title={item.name}
                        >
                          {item.name}
                        </h4>
                        {!opts.showImage && hasClickableLink && item.websiteUrl && (
                          <a
                            href={item.websiteUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-0.5 px-1.5 py-[1px] rounded bg-[#E6F9F7] text-[#006B63] text-[7.5px] font-semibold leading-tight whitespace-nowrap no-underline"
                          >
                            <span>Product Page</span>
                            <ExternalLink className="w-2 h-2" />
                          </a>
                        )}
                        {!opts.showImage && opts.showTopSell && isBestSelling && (
                          <span className="inline-flex items-center gap-0.5 px-1.5 py-[1px] rounded-full bg-[#C7F33C] border border-black text-[7.5px] font-bold text-black uppercase tracking-wider">
                            <Flame className="w-2 h-2 fill-black text-black" />
                            Top Sell
                          </span>
                        )}
                      </div>

                      <div className="text-[8.5px] leading-[1.32] text-[#1F2937] print:text-black space-y-[1px]">
                        {opts.showType && (
                          <div className="flex items-start">
                            <HistoryBulletIcon />
                            <span>
                              <span className="font-medium text-black">Type: </span>
                              <span>{item.category || "—"}</span>
                            </span>
                          </div>
                        )}
                        {opts.showFormulas && item.formulaNames && (
                          <div className="flex items-start">
                            <HistoryBulletIcon />
                            <span>
                              <strong className="font-semibold text-black">
                                {item.formulaCount}{" "}
                                {item.formulaCount === 1 ? "Formula:" : "Formulas:"}
                              </strong>{" "}
                              <span>{item.formulaNames}</span>
                            </span>
                          </div>
                        )}
                        {opts.showHsCode && (
                          <div className="flex items-start">
                            <HistoryBulletIcon />
                            <span className="tabular-nums">
                              <span className="font-medium text-black">HS-Code: </span>
                              <span>{item.hsCode || "—"}</span>
                            </span>
                          </div>
                        )}
                        {opts.showCartonGrossWeight && (
                          <div className="flex items-start">
                            <HistoryBulletIcon />
                            <span className="tabular-nums">
                              <span className="font-medium text-black">
                                Carton Gross Weight:{" "}
                              </span>
                              <span>
                                {item.cartonGrossWeight
                                  ? `${Number(item.cartonGrossWeight.toFixed(2))} kg`
                                  : "—"}
                              </span>
                            </span>
                          </div>
                        )}
                        {opts.showCartonDimension && (
                          <div className="flex items-start">
                            <HistoryBulletIcon />
                            <span className="tabular-nums">
                              <span className="font-medium text-black">
                                Carton Dimension:{" "}
                              </span>
                              <span>{formatDim(item.cartonDimension)}</span>
                            </span>
                          </div>
                        )}
                        {opts.showCartonQuantity && (
                          <div className="flex items-start">
                            <HistoryBulletIcon />
                            <span className="tabular-nums">
                              <span className="font-medium text-black">
                                Carton Quantity:{" "}
                              </span>
                              <span>
                                {item.cartonQuantity ? `${item.cartonQuantity} pcs` : "—"}
                              </span>
                            </span>
                          </div>
                        )}
                        {opts.showCbmContainer && numericCbm > 0 && (
                          <div className="flex items-start">
                            <HistoryBulletIcon />
                            <span className="tabular-nums">
                              <span className="font-medium text-black">
                                Container Capacity:{" "}
                              </span>
                              <span>
                                20ft: {cartons20ft.toLocaleString()} ctn · 40ft:{" "}
                                {cartons40ft.toLocaleString()} ctn
                              </span>
                            </span>
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="print-price-panel w-40 sm:w-44 shrink-0 bg-[#F7FAFA] border-l border-slate-200/80 px-2.5 py-2 sm:px-3 sm:py-2.5 flex flex-col justify-start">
                      {(opts.showExportPrice ||
                        (opts.showStepPrice && opts.showOnlyStep !== null)) && (
                        <div className="flex flex-col items-end text-right">
                          <span className="text-[8px] uppercase font-bold text-[#00756B] tracking-wider">
                            Quotation Price
                          </span>
                          <div className="flex items-baseline gap-0.5 mt-0.5 tabular-nums">
                            <span className="inline-flex items-baseline">
                              {currency === "USD" && (
                                <span className="text-[13px] sm:text-[14px] font-black text-black tracking-tight leading-tight">
                                  $
                                </span>
                              )}
                              <span className="text-[13px] sm:text-[14px] font-black text-black tracking-tight leading-tight">
                                {formatCatalogPriceNumber(item.finalExportPrice, currency)}
                              </span>
                              {currency === "THB" && (
                                <span className="text-[13px] sm:text-[14px] font-black text-black tracking-tight leading-tight ml-0.5">
                                  ฿
                                </span>
                              )}
                            </span>
                            <span className="text-[8.5px] text-[#1F2937] print:text-black font-medium">
                              /pc
                            </span>
                          </div>
                          <div className="text-[7.5px] text-slate-500 print:text-black font-medium uppercase tracking-wide">
                            Ex-Factory · {currency}
                          </div>
                        </div>
                      )}

                      {opts.showStepPrice &&
                        opts.showOnlyStep === null &&
                        displayedTiers.length > 0 && (
                          <div className="mt-1.5 pt-1.5 border-t border-slate-200/90 w-full space-y-0.5">
                            <div className="flex items-center justify-between text-[8px] uppercase font-bold text-[#00756B] tracking-wider">
                              <span>Step Tier</span>
                              <span>Rate / pc</span>
                            </div>
                            <div>
                              {displayedTiers.map((tier, idx) => (
                                <div
                                  key={idx}
                                  className="text-[8.5px] leading-[1.35] flex items-center justify-between w-full rounded px-1 -mx-1 tabular-nums"
                                >
                                  <span className="text-[#1F2937] print:text-black font-medium">
                                    {tier.maxQuantity
                                      ? `${tier.minQuantity} - ${tier.maxQuantity}`
                                      : `${tier.minQuantity}+`}{" "}
                                    ctns
                                  </span>
                                  <span className="font-bold text-[#00756B]">
                                    {currency === "USD" ? "$" : ""}
                                    {formatCatalogPriceNumber(tier.price, currency)}
                                    {currency === "THB" ? "฿" : ""}
                                  </span>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}

                      {opts.showExclusiveDistributor && (
                        <div className="mt-1.5 pt-1.5 border-t border-slate-200/90 w-full flex items-end justify-end">
                          <span className="inline-flex items-center gap-1 py-0.5 rounded text-[#00756B] text-[8.5px] font-bold tracking-tight">
                            <span className="w-1.5 h-1.5 rounded-full bg-[#00756B] shrink-0" />
                            5% Distribution Support
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      {opts.showDocFooter && (
        <div className="pt-1.5 mt-3 border-t border-slate-400 flex flex-col sm:flex-row items-center justify-between text-[8.5px] text-[#1F2937] print:text-black gap-1.5">
          <div>
            * Preliminary price quotation &amp; commercial specifications for business discussion. Subject to final agreement.
          </div>
          <div className="font-medium shrink-0 tabular-nums">
            Saved: {savedDateTime} · Valid: 30 days · {sortedItems.length} Items · SB Interlab Co., Ltd.
          </div>
        </div>
      )}
    </div>
  );
}
