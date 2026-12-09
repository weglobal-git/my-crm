"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Check,
  ChevronRight,
  Layers,
  ListChecks,
  Loader2,
  Minus,
  Package,
  Plus,
  Search,
  X,
} from "lucide-react";
import {
  ProductListItemDTO,
  ProductOverviewDTO,
  isVariantInStock,
  resolveCatalogPrintProductVariants,
} from "@/lib/product/product-dto";
import { getOptimizedCloudinaryUrl } from "@/lib/utils";
import { filterAndRankBySmartSearch } from "@/lib/smart-search";

interface QuotationFgProductPickerProps {
  isOpen: boolean;
  mode: "add" | "replace";
  /** "variant" (default, Quotation Builder) selects exact formulation; "product" (Product Catalog) adds/removes master FG products */
  selectionScope?: "variant" | "product";
  initialProductId?: string | null;
  initialVariantId?: string | null;
  products: ProductListItemDTO[];
  detailsCache: Record<string, ProductOverviewDTO>;
  onEnsureProductOverview: (
    productId: string
  ) => void | Promise<ProductOverviewDTO | null>;
  isLoading?: boolean;
  existingProductIds: Set<string>;
  onSelectProductFormula?: (
    product: ProductListItemDTO,
    variantId: string
  ) => void;
  onSelectMultipleProductFormulas?: (
    selections: Array<{ product: ProductListItemDTO; variantId: string }>
  ) => void;
  /** Product-level toggle/bulk callbacks used when selectionScope === "product" (Catalog mode) */
  onToggleCatalogProduct?: (product: ProductListItemDTO) => void;
  onAddCatalogProducts?: (products: ProductListItemDTO[]) => void;
  onClearCatalogProducts?: () => void;
  onClose: () => void;
}

function PickerThumb({ src }: { src: string | null | undefined }) {
  const [failed, setFailed] = useState(false);
  const optimized = getOptimizedCloudinaryUrl(src, 100, "fit");

  useEffect(() => {
    setFailed(false);
  }, [src]);

  return (
    <div className="w-7 h-7 rounded-md bg-white overflow-hidden flex items-center justify-center shrink-0 p-0.5">
      {!optimized || failed ? (
        <Package className="w-3.5 h-3.5 text-slate-400" />
      ) : (
        <img
          src={optimized}
          alt=""
          className="w-full h-full object-contain"
          onError={() => setFailed(true)}
        />
      )}
    </div>
  );
}

/**
 * 2-Column Master-Detail FG Product & Formulation Picker (Minimal hairline border-b list).
 * Left column: Full unfiltered Master FG products (both ON and OFF with quick status filter tabs).
 * Right column: Formulations for the focused product (in-stock first, plus OFF formulations clearly tagged).
 */
export function QuotationFgProductPicker({
  isOpen,
  mode,
  selectionScope = "variant",
  initialProductId = null,
  initialVariantId = null,
  products,
  detailsCache,
  onEnsureProductOverview,
  isLoading = false,
  existingProductIds,
  onSelectProductFormula,
  onSelectMultipleProductFormulas,
  onToggleCatalogProduct,
  onAddCatalogProducts,
  onClearCatalogProducts,
  onClose,
}: QuotationFgProductPickerProps) {
  const isProductScope = selectionScope === "product";
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"ALL" | "ON" | "OFF">("ALL");
  const [focusedProductId, setFocusedProductId] = useState<string | null>(null);
  const [isMultiSelectMode, setIsMultiSelectMode] = useState(false);
  const [selectedMap, setSelectedMap] = useState<
    Record<string, { product: ProductListItemDTO; variantId: string }>
  >({});
  const [selectingAllProductId, setSelectingAllProductId] = useState<string | null>(
    null
  );
  const inputRef = useRef<HTMLInputElement>(null);
  const focusedItemRef = useRef<HTMLDivElement>(null);
  const pointerDownOnBackdropRef = useRef(false);

  const statusCounts = useMemo(() => {
    let on = 0;
    let off = 0;
    for (const p of products) {
      if (p.status === "UNAVAILABLE") off += 1;
      else on += 1;
    }
    return { all: products.length, on, off };
  }, [products]);

  const statusScopedProducts = useMemo(() => {
    if (statusFilter === "ON") {
      return products.filter((p) => p.status !== "UNAVAILABLE");
    }
    if (statusFilter === "OFF") {
      return products.filter((p) => p.status === "UNAVAILABLE");
    }
    return products;
  }, [products, statusFilter]);

  // Sync focus when opening modal (focus current FG product when replacing, else first item)
  useEffect(() => {
    if (!isOpen) {
      setSearch("");
      setStatusFilter("ALL");
      setIsMultiSelectMode(false);
      setSelectedMap({});
      setSelectingAllProductId(null);
      return;
    }
    const preferred =
      initialProductId && products.some((p) => p.id === initialProductId)
        ? initialProductId
        : products[0]?.id || null;
    setFocusedProductId(preferred);

    const focusTimer = setTimeout(() => {
      if (mode === "replace" && focusedItemRef.current) {
        focusedItemRef.current.scrollIntoView({ block: "nearest" });
      } else {
        inputRef.current?.focus();
      }
    }, 30);

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      clearTimeout(focusTimer);
      document.removeEventListener("keydown", onKey);
    };
  }, [isOpen, mode, initialProductId, products, onClose]);

  const filtered = useMemo(() => {
    return filterAndRankBySmartSearch(
      statusScopedProducts,
      search,
      (p) => ({
        primary: [p.name],
        secondary: [
          p.brand,
          p.category,
          p.hsCode,
          p.description,
          p.status === "UNAVAILABLE" ? "OFF" : "ON",
          ...(p.formulas || []),
          ...(p.availableFormulas || []),
        ],
      }),
      { limit: 500 }
    );
  }, [statusScopedProducts, search]);

  // Keep focused product valid while searching
  useEffect(() => {
    if (!isOpen) return;
    if (focusedProductId && filtered.some((p) => p.id === focusedProductId)) {
      return;
    }
    setFocusedProductId(filtered[0]?.id || null);
  }, [isOpen, filtered, focusedProductId]);

  const focusedProduct = useMemo(
    () =>
      statusScopedProducts.find((p) => p.id === focusedProductId) ||
      filtered[0] ||
      null,
    [statusScopedProducts, filtered, focusedProductId]
  );

  // Lazily fetch ProductOverviewDTO (variants + formulations) when focused product changes
  useEffect(() => {
    if (!isOpen || !focusedProduct) return;
    if (!detailsCache[focusedProduct.id]) {
      onEnsureProductOverview(focusedProduct.id);
    }
  }, [isOpen, focusedProduct, detailsCache, onEnsureProductOverview]);

  const focusedOverview = focusedProduct
    ? detailsCache[focusedProduct.id] || null
    : null;

  const pickerVariants = useMemo(() => {
    if (!focusedProduct || !focusedOverview) {
      return [];
    }
    const { allVariants } = resolveCatalogPrintProductVariants(
      focusedProduct,
      focusedOverview
    );
    return [...allVariants].sort((a, b) => {
      const aIn = isVariantInStock(a) ? 0 : 1;
      const bIn = isVariantInStock(b) ? 0 : 1;
      return aIn - bIn;
    });
  }, [focusedProduct, focusedOverview]);

  const isLoadingFocusedVariants = Boolean(focusedProduct && !focusedOverview);
  const isEditingCurrentProduct = Boolean(
    mode === "replace" &&
      focusedProduct &&
      initialProductId &&
      focusedProduct.id === initialProductId
  );

  const selectedList = useMemo(() => Object.values(selectedMap), [selectedMap]);

  const selectedCountByProductId = useMemo(() => {
    const counts = new Map<string, number>();
    for (const entry of selectedList) {
      counts.set(entry.product.id, (counts.get(entry.product.id) || 0) + 1);
    }
    return counts;
  }, [selectedList]);

  const handleToggleVariantSelection = (
    product: ProductListItemDTO,
    variantId: string
  ) => {
    setSelectedMap((prev) => {
      const next = { ...prev };
      if (next[variantId]) {
        delete next[variantId];
      } else {
        next[variantId] = { product, variantId };
      }
      return next;
    });
  };

  const handleSelectAllForProduct = async (product: ProductListItemDTO) => {
    if (mode !== "add" || selectingAllProductId) return;
    setFocusedProductId(product.id);
    setSelectingAllProductId(product.id);
    try {
      let overview: ProductOverviewDTO | null = detailsCache[product.id] || null;
      if (!overview) {
        const fetched = await onEnsureProductOverview(product.id);
        if (fetched) {
          overview = fetched;
        }
      }
      const { selectableVariants: variants } = resolveCatalogPrintProductVariants(
        product,
        overview
      );
      if (variants.length === 0) return;

      const selections = variants.map((v) => ({
        product,
        variantId: v.id,
      }));
      if (onSelectMultipleProductFormulas) {
        onSelectMultipleProductFormulas(selections);
      } else {
        selections.forEach((s) => onSelectProductFormula?.(s.product, s.variantId));
      }
      onClose();
    } finally {
      setSelectingAllProductId(null);
    }
  };

  const handleConfirmMultiSelect = () => {
    if (selectedList.length === 0) return;
    if (onSelectMultipleProductFormulas) {
      onSelectMultipleProductFormulas(selectedList);
    } else {
      selectedList.forEach((s) => onSelectProductFormula?.(s.product, s.variantId));
    }
    onClose();
  };

  if (!isOpen || typeof document === "undefined") return null;

  return createPortal(
    <div
      className="print-hidden fixed inset-0 z-[440] bg-black/75 flex items-center justify-center p-4"
      onMouseDown={(e) => {
        pointerDownOnBackdropRef.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (pointerDownOnBackdropRef.current && e.target === e.currentTarget) {
          onClose();
        }
        pointerDownOnBackdropRef.current = false;
      }}
    >
      <div
        className="w-full max-w-4xl h-[76vh] max-h-[660px] bg-[#202123] border border-[#3E4042] rounded-2xl overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Minimal Modal Header */}
        <div className="px-4 py-2.5 bg-[#1B1C1E] border-b border-[#343537] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-7 h-7 rounded-lg bg-[#2A2B2D] border border-[#3E4042] flex items-center justify-center text-[#C7F33C] shrink-0">
              <Package className="w-3.5 h-3.5" />
            </span>
            <div className="min-w-0">
              <h3 className="text-xs font-bold text-slate-100 leading-tight">
                {isProductScope
                  ? "Add / Manage Catalog FG Products"
                  : mode === "replace"
                  ? "Select FG Product & Formulation"
                  : "Add FG Product & Formulation"}
              </h3>
              <p className="text-[10.5px] text-slate-400 leading-tight mt-0.5">
                {isProductScope
                  ? "Add or remove master products for your catalog. Preview formulations on the right."
                  : "Pick a master product on the left, then select a formulation on the right."}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="w-7 h-7 rounded-full bg-[#2A2B2D] hover:bg-[#3A3B3C] border border-[#3E4042] text-slate-300 hover:text-white flex items-center justify-center transition-colors cursor-pointer shrink-0"
            aria-label="Close product picker"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* 2-Column Minimal Hairline Layout */}
        <div className="flex-1 min-h-0 grid grid-cols-12 overflow-hidden">
          {/* LEFT COLUMN: Master FG Products */}
          <div className="col-span-7 min-w-0 border-r border-[#343537] flex flex-col min-h-0 bg-[#202123]">
            {/* Compact Search + ON/OFF Status Filter Bar */}
            <div className="px-3 py-2 border-b border-[#343537] shrink-0 bg-[#1D1E20] space-y-2">
              <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-[#161718] border border-[#343537] focus-within:border-[#C7F33C] transition-colors">
                <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <input
                  ref={inputRef}
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search FG product, brand, formula, or HS-Code..."
                  className="w-full bg-transparent border-0 outline-none text-xs text-slate-100 placeholder-slate-500"
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => setSearch("")}
                    className="text-slate-400 hover:text-white cursor-pointer"
                    aria-label="Clear search"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <div className="flex items-center justify-between gap-2">
                <div
                  role="group"
                  aria-label="Product status filter"
                  className="inline-flex items-center gap-1 p-0.5 rounded-lg bg-[#161718] border border-[#343537]"
                >
                  {(
                    [
                      { key: "ALL", label: "All", count: statusCounts.all },
                      { key: "ON", label: "ON", count: statusCounts.on },
                      { key: "OFF", label: "OFF", count: statusCounts.off },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.key}
                      type="button"
                      aria-pressed={statusFilter === tab.key}
                      onClick={() => setStatusFilter(tab.key)}
                      className={`px-2 py-0.5 rounded-md text-[10px] font-bold transition-colors cursor-pointer tabular-nums ${
                        statusFilter === tab.key
                          ? "bg-[#C7F33C] text-black"
                          : "text-slate-400 hover:text-white"
                      }`}
                    >
                      {tab.label} ({tab.count})
                    </button>
                  ))}
                </div>

                {isLoading && (
                  <span className="inline-flex items-center gap-1 text-[10px] text-slate-400 shrink-0">
                    <Loader2 className="w-3 h-3 animate-spin text-[#C7F33C]" />
                    <span>Loading all...</span>
                  </span>
                )}
              </div>
            </div>

            {/* Border-b Minimal Product Rows */}
            <div className="flex-1 overflow-y-auto custom-scrollbar">
              {isLoading && statusScopedProducts.length === 0 ? (
                <div className="py-16 flex flex-col items-center justify-center gap-2 text-xs text-slate-400">
                  <Loader2 className="w-4 h-4 animate-spin text-[#C7F33C]" />
                  <span>Loading catalog products...</span>
                </div>
              ) : filtered.length === 0 ? (
                <div className="py-16 text-center text-xs text-slate-400">
                  No matching FG products found for &ldquo;{search}&rdquo;.
                </div>
              ) : (
                filtered.map((product) => {
                  const isFocused = focusedProduct?.id === product.id;
                  const alreadyAdded = existingProductIds.has(product.id);
                  const checkedCount = selectedCountByProductId.get(product.id) || 0;
                  const isAddingAll = selectingAllProductId === product.id;

                  return (
                    <div
                      key={product.id}
                      ref={isFocused ? focusedItemRef : undefined}
                      role="button"
                      tabIndex={0}
                      onClick={() => setFocusedProductId(product.id)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          setFocusedProductId(product.id);
                        }
                      }}
                      className={`w-full flex items-center gap-2.5 px-3 py-2 border-b border-[#2E3032] border-l-2 transition-colors text-left cursor-pointer ${
                        isFocused
                          ? "bg-[#2C2E30] border-l-[#C7F33C]"
                          : "bg-transparent border-l-transparent hover:bg-[#27292B]"
                      }`}
                    >
                      <PickerThumb src={product.primaryImageUrl} />

                      <div className="flex-1 min-w-0 flex items-center gap-1.5">
                        <span
                          className={`text-xs truncate ${
                            isFocused
                              ? "font-semibold text-[#C7F33C]"
                              : "font-medium text-slate-100"
                          }`}
                        >
                          {product.name}
                        </span>
                        {product.status === "UNAVAILABLE" && (
                          <span className="shrink-0 inline-flex items-center px-1.5 py-[1px] rounded-full bg-amber-950/50 border border-amber-700/50 text-amber-300 text-[9px] font-bold uppercase tracking-wider">
                            OFF
                          </span>
                        )}
                        {checkedCount > 0 && (
                          <span className="shrink-0 inline-flex items-center px-1.5 py-[1px] rounded-full bg-[#242D16] border border-[#688523] text-[#C7F33C] text-[9.5px] font-bold tabular-nums">
                            {checkedCount}
                          </span>
                        )}
                        {alreadyAdded && (
                          <span className="shrink-0 inline-flex items-center gap-0.5 px-1.5 py-[1px] rounded-full bg-[#C7F33C]/12 text-[#C7F33C] text-[9px] font-semibold">
                            <Check className="w-2.5 h-2.5" />
                            {isProductScope ? "In catalog" : "In doc"}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {isProductScope ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setFocusedProductId(product.id);
                              onToggleCatalogProduct?.(product);
                            }}
                            title={
                              alreadyAdded
                                ? "Remove this product from the catalog"
                                : "Add this product to the catalog"
                            }
                            className={`px-2 py-1 rounded-md border text-[10.5px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer ${
                              alreadyAdded
                                ? "bg-red-950/40 border-red-800/60 text-red-300 hover:bg-red-600 hover:border-red-600 hover:text-white"
                                : isFocused
                                ? "bg-[#343638] border-[#4E4F50] text-slate-100 hover:bg-[#C7F33C] hover:border-[#C7F33C] hover:text-black"
                                : "bg-[#26282A] border-[#3A3B3C] text-slate-300 hover:bg-[#C7F33C] hover:border-[#C7F33C] hover:text-black"
                            }`}
                          >
                            {alreadyAdded ? (
                              <>
                                <Minus className="w-2.5 h-2.5 stroke-[2.5]" />
                                <span>Remove</span>
                              </>
                            ) : (
                              <>
                                <Plus className="w-2.5 h-2.5 stroke-[2.5]" />
                                <span>Add</span>
                              </>
                            )}
                          </button>
                        ) : mode === "add" ? (
                          <button
                            type="button"
                            disabled={Boolean(selectingAllProductId)}
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleSelectAllForProduct(product);
                            }}
                            title="Add all in-stock formulations of this product in one click"
                            className={`px-2 py-1 rounded-md border text-[10.5px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-50 ${
                              isFocused
                                ? "bg-[#343638] border-[#4E4F50] text-slate-100 hover:bg-[#C7F33C] hover:border-[#C7F33C] hover:text-black"
                                : "bg-[#26282A] border-[#3A3B3C] text-slate-300 hover:bg-[#C7F33C] hover:border-[#C7F33C] hover:text-black"
                            }`}
                          >
                            {isAddingAll && (
                              <Loader2 className="w-2.5 h-2.5 animate-spin" />
                            )}
                            <span>{isAddingAll ? "Adding..." : "Select All"}</span>
                          </button>
                        ) : (
                          <ChevronRight
                            className={`w-3.5 h-3.5 shrink-0 transition-colors ${
                              isFocused ? "text-[#C7F33C]" : "text-slate-600"
                            }`}
                          />
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* RIGHT COLUMN: Formulations for Focused Product (1-Click Select, Formulation-Only) */}
          <div className="col-span-5 min-w-0 flex flex-col min-h-0 bg-[#191A1C]">
            {!focusedProduct ? (
              <div className="flex-1 flex flex-col items-center justify-center p-6 text-center text-xs text-slate-500 gap-2">
                <Layers className="w-5 h-5 text-slate-600" />
                <span>Select a product on the left.</span>
              </div>
            ) : (
              <>
                {/* Focused Product Compact Header + Select Item Multi-Select Toggle */}
                <div className="px-3.5 py-2.5 border-b border-[#343537] bg-[#1F2022] shrink-0 flex items-center justify-between gap-2.5">
                  <div className="flex items-center gap-2.5 min-w-0 flex-1">
                    <PickerThumb src={focusedProduct.primaryImageUrl} />
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-semibold text-slate-100 leading-snug truncate">
                        {focusedProduct.name}
                      </div>
                      <div className="text-[10px] text-slate-400 truncate">
                        Formulations ({pickerVariants.length}) ·{" "}
                        {isProductScope
                          ? existingProductIds.has(focusedProduct.id)
                            ? "Included in catalog"
                            : "Preview before adding"
                          : isMultiSelectMode
                          ? "Check items to add together"
                          : "Click to select"}
                      </div>
                    </div>
                  </div>

                  {isProductScope ? (
                    <button
                      type="button"
                      onClick={() => onToggleCatalogProduct?.(focusedProduct)}
                      className={`shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer ${
                        existingProductIds.has(focusedProduct.id)
                          ? "bg-red-950/40 border-red-800/60 text-red-300 hover:bg-red-600 hover:border-red-600 hover:text-white"
                          : "bg-[#C7F33C] border-[#C7F33C] text-black hover:bg-[#b0d635]"
                      }`}
                    >
                      {existingProductIds.has(focusedProduct.id) ? (
                        <>
                          <Minus className="w-3 h-3 stroke-[2.5]" />
                          <span>Remove</span>
                        </>
                      ) : (
                        <>
                          <Plus className="w-3 h-3 stroke-[2.5]" />
                          <span>Add Product</span>
                        </>
                      )}
                    </button>
                  ) : mode === "add" && (
                    <button
                      type="button"
                      onClick={() => {
                        setIsMultiSelectMode((prev) => {
                          const next = !prev;
                          if (!next) setSelectedMap({});
                          return next;
                        });
                      }}
                      className={`shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer ${
                        isMultiSelectMode
                          ? "bg-[#242D16] border-[#688523] text-[#C7F33C]"
                          : "bg-[#2A2B2D] border-[#4E4F50] text-slate-200 hover:bg-[#3A3B3C] hover:text-white"
                      }`}
                      title="Toggle multi-select checkboxes to add multiple formulations at once"
                    >
                      <ListChecks className="w-3.5 h-3.5 shrink-0" />
                      <span>Select Item</span>
                    </button>
                  )}
                </div>

                {/* Border-b Minimal Formulation Rows */}
                <div className="flex-1 overflow-y-auto custom-scrollbar">
                  {isLoadingFocusedVariants ? (
                    <div className="py-12 flex flex-col items-center justify-center gap-2 text-xs text-slate-400">
                      <Loader2 className="w-4 h-4 animate-spin text-[#C7F33C]" />
                      <span>Loading formulations...</span>
                    </div>
                  ) : pickerVariants.length === 0 ? (
                    <div className="py-12 px-4 text-center text-xs text-slate-500">
                      No formulations available for this product.
                    </div>
                  ) : (
                    pickerVariants.map((variant) => {
                      const variantLabel =
                        variant.formula?.trim() || variant.fullName || "Standard";
                      const isVariantOff = !isVariantInStock(variant);
                      const isCurrentVariant = Boolean(
                        isEditingCurrentProduct && initialVariantId === variant.id
                      );
                      const isChecked = Boolean(selectedMap[variant.id]);

                      return (
                        <button
                          key={variant.id}
                          type="button"
                          onClick={() => {
                            if (isProductScope) {
                              if (!existingProductIds.has(focusedProduct.id)) {
                                onToggleCatalogProduct?.(focusedProduct);
                              }
                            } else if (isMultiSelectMode && mode === "add") {
                              handleToggleVariantSelection(focusedProduct, variant.id);
                            } else {
                              onSelectProductFormula?.(focusedProduct, variant.id);
                              onClose();
                            }
                          }}
                          className={`w-full flex items-center gap-2.5 px-3.5 py-2 border-b border-[#2B2C2E] border-l-2 text-left transition-colors cursor-pointer ${
                            isChecked || isCurrentVariant
                              ? "bg-[#C7F33C]/10 border-l-[#C7F33C]"
                              : "bg-transparent border-l-transparent hover:bg-[#262729]"
                          }`}
                        >
                          {isMultiSelectMode && mode === "add" && (
                            <span
                              role="checkbox"
                              aria-checked={isChecked}
                              className={`w-4 h-4 rounded transition-colors shrink-0 flex items-center justify-center border ${
                                isChecked
                                  ? "bg-[#242D16] border-[#688523] text-[#C7F33C]"
                                  : "border-[#4E5052] bg-[#2D2E30]"
                              }`}
                            >
                              {isChecked && <Check className="w-3 h-3 stroke-[2.5]" />}
                            </span>
                          )}

                          <PickerThumb
                            src={variant.imageUrl || focusedProduct.primaryImageUrl}
                          />

                          <div className="flex-1 min-w-0 flex items-center gap-1.5">
                            <div
                              className={`text-xs truncate ${
                                isChecked || isCurrentVariant
                                  ? "font-semibold text-[#C7F33C]"
                                  : "font-medium text-slate-100"
                              }`}
                            >
                              {variantLabel}
                            </div>
                            {isVariantOff && (
                              <span className="shrink-0 inline-flex items-center px-1.5 py-[1px] rounded-full bg-amber-950/50 border border-amber-700/50 text-amber-300 text-[8.5px] font-bold uppercase tracking-wider">
                                OFF
                              </span>
                            )}
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            <span className="text-[11px] font-semibold text-slate-300 tabular-nums">
                              {variant.price > 0 ? `฿${variant.price}` : "—"}
                            </span>
                            {isCurrentVariant && !isMultiSelectMode && (
                              <Check className="w-3.5 h-3.5 text-[#C7F33C] shrink-0" />
                            )}
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>

                {/* Sticky Action Footer (Product Scope for Catalog OR Multi-Select for Quotation) */}
                {isProductScope ? (
                  <div className="px-3.5 py-2.5 border-t border-[#343537] bg-[#1F2022] shrink-0 flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-2 text-[11px] text-slate-300">
                      <span className="font-semibold tabular-nums text-[#C7F33C]">
                        {existingProductIds.size} in catalog
                      </span>
                      {onAddCatalogProducts && filtered.length > 0 && (
                        <button
                          type="button"
                          onClick={() => onAddCatalogProducts(filtered)}
                          className="text-slate-300 hover:text-white underline cursor-pointer"
                          title={`Add all ${filtered.length} shown products to catalog`}
                        >
                          Add All ({filtered.length})
                        </button>
                      )}
                      {onClearCatalogProducts && existingProductIds.size > 0 && (
                        <button
                          type="button"
                          onClick={onClearCatalogProducts}
                          className="text-red-400 hover:text-red-300 underline cursor-pointer"
                        >
                          Clear All
                        </button>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={onClose}
                      className="px-3.5 py-1.5 rounded-lg bg-[#C7F33C] hover:bg-[#b0d635] text-black text-xs font-bold transition-colors cursor-pointer"
                    >
                      Done
                    </button>
                  </div>
                ) : isMultiSelectMode && mode === "add" && (
                  <div className="px-3.5 py-2.5 border-t border-[#343537] bg-[#1F2022] shrink-0 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-[11px] text-slate-300">
                      <span className="font-semibold tabular-nums">
                        {selectedList.length} selected
                      </span>
                      {selectedList.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setSelectedMap({})}
                          className="text-slate-400 hover:text-white underline cursor-pointer"
                        >
                          Clear
                        </button>
                      )}
                    </div>
                    <button
                      type="button"
                      disabled={selectedList.length === 0}
                      onClick={handleConfirmMultiSelect}
                      className="px-3 py-1.5 rounded-lg bg-[#C7F33C] hover:bg-[#b0d635] disabled:opacity-40 disabled:cursor-not-allowed text-black text-xs font-bold transition-colors cursor-pointer"
                    >
                      Add Selected ({selectedList.length})
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
