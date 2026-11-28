"use client";

import React, { useState, useEffect, useMemo, useRef, useCallback } from "react";
import { createPortal } from "react-dom";
import { useSession } from "next-auth/react";
import { QuoteStatus } from "@prisma/client";
import {
  X,
  Printer,
  SlidersHorizontal,
  RotateCcw,
  Package,
  Edit3,
  Layers,
  Scale,
  Box,
  Sparkles,
  DollarSign,
  Truck,
  Hash,
  Image as ImageIcon,
  FileText,
  Check,
  LayoutGrid,
  List,
  FileSpreadsheet,
  FolderTree,
  Flame,
  Save,
  AlertCircle,
  AlertTriangle,
  RefreshCw,
  Loader2,
  History,
  CopyPlus,
} from "lucide-react";
import {
  ProductListItemDTO,
  ProductOverviewDTO,
  parsePriceConditions,
  calculateTierPrice,
  PriceStepTier,
  resolveCatalogPrintProductVariants,
} from "@/lib/product/product-dto";
import { getBatchProductOverviews } from "@/lib/actions/product";
import {
  QuotationDetailDTO,
  QuotationDocumentType,
  QuotationListItemDTO,
  RequoteSeed,
  sanitizeDocumentNumber,
} from "@/lib/quotation/quotation-dto";
import {
  AiCatalogProductSummary,
  AiQuickQuoteAppliedItem,
} from "@/lib/quotation/quotation-ai-parser";
import {
  deleteQuotation,
  getQuotationById,
  getQuotations,
  getRequotePayload,
  updateQuotationStatus,
} from "@/lib/actions/quotation";
import {
  buildFormalDocumentDataFromDetail,
  exportHistoryQuotationCsv,
} from "@/lib/quotation/quotation-history-tree";
import { getOptimizedCloudinaryUrl } from "@/lib/utils";
import { SBHeader } from "@/components/common/SBHeader";
import { QuotationFormalDocument } from "@/components/quotation/QuotationFormalDocument";
import { QuotationSidebarControls } from "@/components/quotation/QuotationSidebarControls";
import { QuotationFgProductPicker } from "@/components/quotation/QuotationFgProductPicker";
import { QuotationAiQuickQuoteModal } from "@/components/quotation/QuotationAiQuickQuoteModal";
import { QuotationHistorySidebar } from "@/components/quotation/QuotationHistorySidebar";
import { QuotationHistoryActionBar } from "@/components/quotation/QuotationHistoryActionBar";
import { useFormalQuotationComposer } from "@/components/quotation/useFormalQuotationComposer";

export interface ProductCatalogPrintModalProps {
  isOpen: boolean;
  onClose: () => void;
  selectedProducts: ProductListItemDTO[];
  allProducts?: ProductListItemDTO[];
  availableCategories?: { id?: string; category: string; count: number; order?: number; isDefault?: boolean }[];
  availableBrands?: { id?: string; brand: string; count: number; order?: number; isDefault?: boolean }[];
  isExplicitSelection?: boolean;
  initialMode?: "catalog" | "quotation";
  initialQuotationTab?: "builder" | "history";
  initialOpenAiQuickQuote?: boolean;
  defaultCompanyId?: string | null;
  defaultOpportunityId?: string | null;
  initialAiAppliedItems?: {
    items: AiQuickQuoteAppliedItem[];
    catalogProducts: AiCatalogProductSummary[];
  } | null;
  initialHistoryDocumentId?: string | null;
  initialHistoryCompanyId?: string | null;
  initialHistoryCompanyName?: string | null;
  initialOverviews?: ProductOverviewDTO[];
  initialQuotationSeed?: RequoteSeed | null;
  onQuotationSaved?: (quotation: QuotationDetailDTO) => void;
}

// Concentric circle bullet matching the user screenshot exactly
const BulletIcon = () => (
  <span className="inline-flex items-center justify-center w-3.5 h-3.5 shrink-0 text-slate-500 mr-2 mt-[2px]">
    <svg className="w-3.5 h-3.5" viewBox="0 0 16 16" fill="currentColor">
      <circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <circle cx="8" cy="8" r="2.8" fill="currentColor" />
    </svg>
  </span>
);

const formatDimension = (dim?: string | null): string => {
  if (!dim || !dim.trim()) return "—";
  const trimmed = dim.trim();
  if (trimmed.toLowerCase().endsWith("cm")) return trimmed;
  return `${trimmed} cm`;
};

interface ModernToggleRowProps {
  icon: React.ReactNode;
  label: string;
  description?: string;
  checked: boolean;
  onChange: (val: boolean) => void;
}

const ModernToggleRow = ({
  icon,
  label,
  description,
  checked,
  onChange,
}: ModernToggleRowProps) => {
  return (
    <button
      type="button"
      onClick={() => onChange(!checked)}
      className="w-full flex items-center justify-between pb-0.5 rounded-xl hover:bg-[#353638] transition-colors cursor-pointer group text-left select-none"
    >
      <div className="flex items-center gap-2.5 min-w-0 pr-2">
        <span
          className={`w-6 h-6 rounded-lg flex items-center justify-center shrink-0 transition-colors ${
            checked
              ? "bg-[#C7F33C]/10 text-[#C7F33C]"
              : "bg-[#353638] text-slate-400 group-hover:text-slate-300"
          }`}
        >
          {icon}
        </span>
        <div className="min-w-0">
          <p
            className={`text-xs font-medium truncate transition-colors ${
              checked ? "text-slate-100 font-semibold" : "text-slate-400"
            }`}
          >
            {label}
          </p>
          {description && (
            <p className="text-[10px] text-slate-500 truncate leading-none mt-0.5">
              {description}
            </p>
          )}
        </div>
      </div>

      {/* Modern switch track & thumb */}
      <div
        className={`w-8 h-4.5 rounded-full transition-colors relative flex items-center px-0.5 shrink-0 ${
          checked ? "bg-[#C7F33C]" : "bg-[#353638]"
        }`}
      >
        <span
          className={`w-3.5 h-3.5 rounded-full bg-black shadow-xs transition-transform transform ${
            checked ? "translate-x-3.5 bg-black" : "translate-x-0 bg-slate-400"
          }`}
        />
      </div>
    </button>
  );
};

// Reliable Product Image with fallback
function CatalogProductImage({
  src,
  size = 400,
  className,
  iconSize = "w-10 h-10",
  crop = "fill",
}: {
  src?: string | null;
  size?: number;
  className?: string;
  iconSize?: string;
  crop?: string;
}) {
  const [hasError, setHasError] = useState(false);
  const optimizedSrc = getOptimizedCloudinaryUrl(src, size, crop);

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

// Calculate effective display price for a variant given baseExportPrice and tiers
function getEffectivePrice({
  baseExportPrice,
  tiers,
  showOnlyStep,
  pricingMode,
  vOverride,
}: {
  baseExportPrice: number;
  tiers: PriceStepTier[];
  showOnlyStep: number | null;
  pricingMode: "auto" | "manual";
  vOverride?: {
    exportPrice?: number;
    stepPrices?: Record<number, number>;
  };
}) {
  if (showOnlyStep === null || tiers.length === 0) {
    return { displayPrice: baseExportPrice, targetStepIdx: -1 };
  }
  const targetStepIdx = Math.min(showOnlyStep - 1, tiers.length - 1);
  const autoTierPrice = calculateTierPrice(
    baseExportPrice,
    tiers[targetStepIdx].discountPercent
  );
  const displayPrice =
    pricingMode === "manual" && vOverride?.stepPrices?.[targetStepIdx] !== undefined
      ? vOverride.stepPrices[targetStepIdx]
      : autoTierPrice;
  return { displayPrice, targetStepIdx };
}

export function ProductCatalogPrintModal({
  isOpen,
  onClose,
  selectedProducts,
  allProducts = [],
  availableCategories = [],
  availableBrands = [],
  isExplicitSelection = false,
  initialMode,
  initialQuotationTab = "builder",
  initialOpenAiQuickQuote = false,
  defaultCompanyId = null,
  defaultOpportunityId = null,
  initialAiAppliedItems = null,
  initialHistoryDocumentId = null,
  initialHistoryCompanyId = null,
  initialHistoryCompanyName = null,
  initialOverviews,
  initialQuotationSeed = null,
  onQuotationSaved,
}: ProductCatalogPrintModalProps) {
  const { data: session } = useSession();
  const preparedByName = session?.user?.name || session?.user?.email || "SB Interlab Sales";
  const currentUserId = session?.user?.id || "";
  const currentUserRole = (session?.user as { role?: string } | undefined)?.role || "";

  // Direct selected products passed from the main product list
  const [dynamicCatalogProducts, setDynamicCatalogProducts] = useState<ProductListItemDTO[]>([]);
  const effectiveSelectedProducts = useMemo(
    () => (selectedProducts.length > 0 ? selectedProducts : dynamicCatalogProducts),
    [selectedProducts, dynamicCatalogProducts]
  );

  // Document Mode: Catalog vs Formal Quotation (and Builder vs History inside Quotation)
  const [docMode, setDocMode] = useState<"catalog" | "quotation">(
    initialMode ||
      (initialQuotationSeed ||
      initialOpenAiQuickQuote ||
      initialAiAppliedItems ||
      initialHistoryDocumentId ||
      initialQuotationTab === "history"
        ? "quotation"
        : "catalog")
  );
  const [quotationSubTab, setQuotationSubTab] = useState<"builder" | "history">(
    initialHistoryDocumentId ? "history" : initialQuotationTab
  );
  const [isAiQuickQuoteOpen, setIsAiQuickQuoteOpen] = useState<boolean>(
    Boolean(initialOpenAiQuickQuote)
  );

  // On-demand Quotation History explorer state (only fetched when History tab is opened)
  const [scopedHistoryCompanyId, setScopedHistoryCompanyId] = useState<string | null>(
    initialHistoryCompanyId
  );
  const [historyQuotations, setHistoryQuotations] = useState<QuotationListItemDTO[]>([]);
  const [historyLoaded, setHistoryLoaded] = useState(false);
  const [isLoadingHistory, setIsLoadingHistory] = useState(false);
  const [isRefreshingHistory, setIsRefreshingHistory] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [selectedHistoryId, setSelectedHistoryId] = useState<string | null>(
    initialHistoryDocumentId
  );
  const [selectedHistoryDetail, setSelectedHistoryDetail] =
    useState<QuotationDetailDTO | null>(null);
  const [loadingHistoryDetailId, setLoadingHistoryDetailId] = useState<string | null>(null);
  const [isRequotingFromHistory, setIsRequotingFromHistory] = useState(false);
  const [isDeletingHistory, setIsDeletingHistory] = useState(false);
  const historyDetailCacheRef = useRef<Map<string, QuotationDetailDTO>>(new Map());

  // Details cache fetched from server
  const [detailsCache, setDetailsCache] = useState<Record<string, ProductOverviewDTO>>(() => {
    const initial: Record<string, ProductOverviewDTO> = {};
    (initialOverviews || []).forEach((dp) => {
      initial[dp.id] = dp;
    });
    return initial;
  });
  const [isLoading, setIsLoading] = useState(false);

  // Specification Filters (Toggles)
  const [showImage, setShowImage] = useState(true);
  const [showType, setShowType] = useState(true);
  const [showTopSell, setShowTopSell] = useState(true);
  const [showFormulas, setShowFormulas] = useState(true);
  const [showHsCode, setShowHsCode] = useState(true);
  const [showCartonGrossWeight, setShowCartonGrossWeight] = useState(true);
  const [showCartonDimension, setShowCartonDimension] = useState(true);
  const [showCartonQuantity, setShowCartonQuantity] = useState(true);
  const [showCbmContainer, setShowCbmContainer] = useState(false);

  // Pricing Filters (Toggles)
  const [showExportPrice, setShowExportPrice] = useState(true);
  const [showStepPrice, setShowStepPrice] = useState(true);
  const [maxSteps, setMaxSteps] = useState<number | "all">("all");
  const [showOnlyStep, setShowOnlyStep] = useState<number | null>(null);
  const [showExclusiveDistributor, setShowExclusiveDistributor] = useState(false);

  // Document Options (Quotation Header & Footer)
  const [showDocHeader, setShowDocHeader] = useState(true);
  const [showDocFooter, setShowDocFooter] = useState(true);

  // Layout Style: "grid" vs "list"
  const [layoutMode, setLayoutMode] = useState<"grid" | "list">("list");

  // Sort State: "type" | "brand" | "default"
  const [sortBy, setSortBy] = useState<"type" | "brand" | "default">("type");

  // Group by Category Toggle
  const [groupByCategory, setGroupByCategory] = useState(true);

  // Pricing Mode: Auto vs Manual Overrides (Catalog mode)
  const [pricingMode, setPricingMode] = useState<"auto" | "manual">("auto");
  const [manualOverrides, setManualOverrides] = useState<
    Record<
      string,
      Record<
        string,
        {
          exportPrice?: number;
          stepPrices?: Record<number, number>;
        }
      >
    >
  >({});

  // Ensure full overview (variants/weights/step prices) is loaded for any dynamically added FG product
  const ensureProductOverview = React.useCallback(
    async (productId: string): Promise<ProductOverviewDTO | null> => {
      if (!productId) return null;
      if (detailsCache[productId]) return detailsCache[productId];
      try {
        const res = await getBatchProductOverviews([productId]);
        if (res && res.length > 0) {
          setDetailsCache((prev) => {
            const next = { ...prev };
            res.forEach((dp) => {
              next[dp.id] = dp;
            });
            return next;
          });
          return res.find((dp) => dp.id === productId) || res[0] || null;
        }
      } catch (err) {
        console.error("Failed to fetch overview for added FG product:", err);
      }
      return null;
    },
    [detailsCache]
  );

  const handleQuotationSaved = useCallback(
    (saved: QuotationDetailDTO) => {
      historyDetailCacheRef.current.set(saved.id, saved);
      setHistoryQuotations((prev) => {
        const exists = prev.some((q) => q.id === saved.id);
        return exists
          ? prev.map((q) => (q.id === saved.id ? saved : q))
          : [saved, ...prev];
      });
      onQuotationSaved?.(saved);
    },
    [onQuotationSaved]
  );

  // Formal Quotation / Invoice / Packing List Composer (isolated feature hook)
  const quotationComposer = useFormalQuotationComposer({
    isActive: isOpen && docMode === "quotation",
    selectedProducts: effectiveSelectedProducts,
    allProducts,
    detailsCache,
    onEnsureProductOverview: ensureProductOverview,
    preparedByDefault: preparedByName,
    preparedByUserId: session?.user?.id || null,
    defaultCompanyId,
    defaultOpportunityId,
    initialAiAppliedItems,
    initialQuotationSeed,
    onQuotationSaved: handleQuotationSaved,
  });

  // When opened from /pipeline with no preselected products, sync quotation FG rows into Catalog mode on demand
  useEffect(() => {
    if (selectedProducts.length > 0 || docMode !== "catalog") return;
    const fgIds = Array.from(
      new Set(
        quotationComposer.documentData.rows
          .filter((r) => r.itemType === "PRODUCT" && Boolean(r.productId))
          .map((r) => r.productId as string)
      )
    );
    if (fgIds.length > 0) {
      const byId = new Map(quotationComposer.availableFgProducts.map((p) => [p.id, p]));
      const resolved = fgIds
        .map((id) => byId.get(id))
        .filter((p): p is ProductListItemDTO => Boolean(p));
      if (resolved.length > 0) {
        setDynamicCatalogProducts(resolved);
        return;
      }
    }
    if (quotationComposer.availableFgProducts.length > 0) {
      setDynamicCatalogProducts(quotationComposer.availableFgProducts);
    }
  }, [
    selectedProducts.length,
    docMode,
    quotationComposer.documentData.rows,
    quotationComposer.availableFgProducts,
  ]);

  // Load full detail for a history document (with local session cache)
  const handleSelectHistoryDocument = useCallback(async (id: string) => {
    setSelectedHistoryId(id);
    setHistoryError(null);

    const cached = historyDetailCacheRef.current.get(id);
    if (cached) {
      setSelectedHistoryDetail(cached);
      return;
    }

    setLoadingHistoryDetailId(id);
    try {
      const detail = await getQuotationById(id);
      if (detail) {
        historyDetailCacheRef.current.set(detail.id, detail);
        setSelectedHistoryDetail(detail);
      } else {
        setHistoryError("Selected document could not be found.");
      }
    } catch (err) {
      console.error("Failed to load quotation detail:", err);
      setHistoryError("Failed to load document preview.");
    } finally {
      setLoadingHistoryDetailId((cur) => (cur === id ? null : cur));
    }
  }, []);

  // Load history list on demand (supports optional Account scoping when launched from Pipeline)
  const fetchHistoryList = useCallback(
    async (opts?: { refresh?: boolean; selectId?: string; companyIdOverride?: string | null }) => {
      if (opts?.refresh) {
        setIsRefreshingHistory(true);
      } else {
        setIsLoadingHistory(true);
      }
      setHistoryError(null);
      const effectiveCompanyFilter =
        opts && "companyIdOverride" in opts ? opts.companyIdOverride : scopedHistoryCompanyId;
      try {
        const res = await getQuotations({
          companyId: effectiveCompanyFilter || undefined,
          limit: 200,
        });
        setHistoryQuotations(res.quotations);
        setHistoryLoaded(true);

        const targetId =
          opts?.selectId ||
          (selectedHistoryId && res.quotations.some((q) => q.id === selectedHistoryId)
            ? selectedHistoryId
            : res.quotations[0]?.id || null);

        if (targetId) {
          void handleSelectHistoryDocument(targetId);
        } else {
          setSelectedHistoryId(null);
          setSelectedHistoryDetail(null);
        }
      } catch (err) {
        console.error("Failed to load quotation history:", err);
        setHistoryError("Failed to load quotation history.");
      } finally {
        setIsLoadingHistory(false);
        setIsRefreshingHistory(false);
      }
    },
    [scopedHistoryCompanyId, selectedHistoryId, handleSelectHistoryDocument]
  );

  // Trigger on-demand history load the first time History sub-tab becomes active
  useEffect(() => {
    if (!isOpen || docMode !== "quotation" || quotationSubTab !== "history") return;
    if (!historyLoaded && !isLoadingHistory) {
      void fetchHistoryList();
    }
  }, [isOpen, docMode, quotationSubTab, historyLoaded, isLoadingHistory, fetchHistoryList]);

  const historyFormalData = useMemo(
    () =>
      selectedHistoryDetail
        ? buildFormalDocumentDataFromDetail(selectedHistoryDetail)
        : null,
    [selectedHistoryDetail]
  );

  const handleHistoryStatusChange = useCallback(
    async (id: string, nextStatus: QuoteStatus) => {
      setHistoryError(null);
      const prevList = historyQuotations;
      const prevDetail = selectedHistoryDetail;

      setHistoryQuotations((list) =>
        list.map((item) => (item.id === id ? { ...item, status: nextStatus } : item))
      );
      setSelectedHistoryDetail((cur) =>
        cur && cur.id === id ? { ...cur, status: nextStatus } : cur
      );
      const cached = historyDetailCacheRef.current.get(id);
      if (cached) {
        historyDetailCacheRef.current.set(id, { ...cached, status: nextStatus });
      }

      try {
        const res = await updateQuotationStatus(id, nextStatus);
        setHistoryQuotations((list) =>
          list.map((item) =>
            item.id === id
              ? { ...item, status: res.status, sentAt: res.sentAt, updatedAt: res.updatedAt }
              : item
          )
        );
        setSelectedHistoryDetail((cur) =>
          cur && cur.id === id
            ? { ...cur, status: res.status, sentAt: res.sentAt, updatedAt: res.updatedAt }
            : cur
        );
      } catch (err) {
        console.error("Failed to update quotation status:", err);
        setHistoryQuotations(prevList);
        setSelectedHistoryDetail(prevDetail);
        if (cached) historyDetailCacheRef.current.set(id, cached);
        setHistoryError("Failed to update status.");
      }
    },
    [historyQuotations, selectedHistoryDetail]
  );

  const handleHistoryDelete = useCallback(
    async (id: string) => {
      setIsDeletingHistory(true);
      setHistoryError(null);
      const prevList = historyQuotations;
      const nextList = historyQuotations.filter((q) => q.id !== id);
      setHistoryQuotations(nextList);
      historyDetailCacheRef.current.delete(id);

      try {
        await deleteQuotation(id);
        if (selectedHistoryId === id) {
          const fallbackId = nextList[0]?.id || null;
          if (fallbackId) {
            void handleSelectHistoryDocument(fallbackId);
          } else {
            setSelectedHistoryId(null);
            setSelectedHistoryDetail(null);
          }
        }
      } catch (err) {
        console.error("Failed to delete quotation:", err);
        setHistoryQuotations(prevList);
        setHistoryError(
          err instanceof Error && err.message === "Forbidden"
            ? "Only the creator or admin/management can delete this document."
            : "Failed to delete document."
        );
      } finally {
        setIsDeletingHistory(false);
      }
    },
    [historyQuotations, selectedHistoryId, handleSelectHistoryDocument]
  );

  const handleHistoryRequote = useCallback(
    async (id: string, overrideDocType?: QuotationDocumentType) => {
      setIsRequotingFromHistory(true);
      setHistoryError(null);
      try {
        const payload = await getRequotePayload(id, overrideDocType);
        if (payload.selectedProducts.length === 0 && payload.seed.items.length === 0) {
          setHistoryError("No line items found in this document.");
          return;
        }
        if (payload.initialOverviews.length > 0) {
          setDetailsCache((prev) => {
            const next = { ...prev };
            for (const dp of payload.initialOverviews) {
              next[dp.id] = dp;
            }
            return next;
          });
        }
        quotationComposer.applyRequoteSeed(payload.seed, payload.selectedProducts);
        setQuotationSubTab("builder");
      } catch (err) {
        console.error("Failed to load re-quote payload:", err);
        setHistoryError("Failed to open document in Builder.");
      } finally {
        setIsRequotingFromHistory(false);
      }
    },
    [quotationComposer]
  );

  const handleHistoryPrint = useCallback(() => {
    if (!selectedHistoryDetail) return;
    const prevTitle = document.title;
    const safeName = sanitizeDocumentNumber(selectedHistoryDetail.quoteNumber);
    if (safeName) {
      document.title = safeName;
    }
    window.print();
    setTimeout(() => {
      document.title = prevTitle;
    }, 800);
  }, [selectedHistoryDetail]);

  const handleJumpToSavedHistory = useCallback(
    (savedId: string) => {
      setQuotationSubTab("history");
      if (!historyLoaded) {
        void fetchHistoryList({ selectId: savedId });
      } else {
        void handleSelectHistoryDocument(savedId);
      }
    },
    [historyLoaded, fetchHistoryList, handleSelectHistoryDocument]
  );

  // Unsaved quotation close confirmation guard
  const [showUnsavedCloseConfirm, setShowUnsavedCloseConfirm] = useState(false);

  const requestClose = React.useCallback(() => {
    if (docMode === "quotation" && quotationComposer.hasUnsavedWork) {
      setShowUnsavedCloseConfirm(true);
      return;
    }
    onClose();
  }, [docMode, quotationComposer.hasUnsavedWork, onClose]);

  useEffect(() => {
    if (!isOpen || docMode !== "quotation" || !quotationComposer.hasUnsavedWork) {
      return;
    }
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [isOpen, docMode, quotationComposer.hasUnsavedWork]);

  // Fetch missing product details reactively
  useEffect(() => {
    if (!isOpen || effectiveSelectedProducts.length === 0) return;
    const missingIds = effectiveSelectedProducts
      .map((p) => p.id)
      .filter((id) => !detailsCache[id]);

    if (missingIds.length === 0) return;

    let isMounted = true;
    setIsLoading(true);

    getBatchProductOverviews(missingIds)
      .then((res) => {
        if (isMounted && res) {
          setDetailsCache((prev) => {
            const next = { ...prev };
            res.forEach((dp) => {
              next[dp.id] = dp;
            });
            return next;
          });
          setIsLoading(false);
        }
      })
      .catch((err) => {
        console.error("Error fetching product details for print:", err);
        if (isMounted) setIsLoading(false);
      });

    return () => {
      isMounted = false;
    };
  }, [isOpen, effectiveSelectedProducts, detailsCache]);

  // Combine detailed products with sp
  const combinedProducts = useMemo(() => {
    return effectiveSelectedProducts.map((sp) => {
      const detailed = detailsCache[sp.id] || null;
      return {
        sp,
        dp: detailed,
      };
    });
  }, [effectiveSelectedProducts, detailsCache]);

  // Sorted products based on sortBy selection
  const sortedProducts = useMemo(() => {
    const list = [...combinedProducts];
    if (sortBy === "type") {
      return list.sort((a, b) => {
        const catA = a.sp.category || "General";
        const catB = b.sp.category || "General";
        const catComp = catA.localeCompare(catB);
        if (catComp !== 0) return catComp;
        return a.sp.name.localeCompare(b.sp.name);
      });
    }
    if (sortBy === "brand") {
      return list.sort((a, b) => {
        const brandA = a.sp.brand || "General";
        const brandB = b.sp.brand || "General";
        const brandComp = brandA.localeCompare(brandB);
        if (brandComp !== 0) return brandComp;
        return a.sp.name.localeCompare(b.sp.name);
      });
    }
    return list;
  }, [combinedProducts, sortBy]);

  // Group sortedProducts by Category
  const groupedCategoryList = useMemo(() => {
    const categoryMap = new Map<string, typeof sortedProducts>();
    sortedProducts.forEach((item) => {
      const cat = item.sp.category?.trim() || "General";
      if (!categoryMap.has(cat)) {
        categoryMap.set(cat, []);
      }
      categoryMap.get(cat)!.push(item);
    });

    const categoryOrderMap = new Map<string, number>();
    availableCategories.forEach((cat, idx) => {
      categoryOrderMap.set(
        cat.category.toLowerCase().trim(),
        typeof cat.order === "number" ? cat.order : idx
      );
    });

    return Array.from(categoryMap.entries())
      .sort(([catA], [catB]) => {
        const orderA = categoryOrderMap.get(catA.toLowerCase().trim());
        const orderB = categoryOrderMap.get(catB.toLowerCase().trim());
        if (orderA !== undefined && orderB !== undefined) return orderA - orderB;
        if (orderA !== undefined) return -1;
        if (orderB !== undefined) return 1;
        return catA.localeCompare(catB);
      })
      .map(([category, items]) => ({
        category,
        items,
      }));
  }, [sortedProducts, availableCategories]);

  // List View sections: Flat or Grouped by Category
  const listSections = useMemo(() => {
    if (groupByCategory) {
      return groupedCategoryList;
    }
    return [{ category: "", items: sortedProducts }];
  }, [groupByCategory, groupedCategoryList, sortedProducts]);

  // For Grid Lookbook layout: Chunk into pages of 4 items (2x2 per page)
  // When groupByCategory is enabled, pages are partitioned per category
  const pageSize = 4;
  interface CatalogGridPage {
    category?: string;
    categoryTotalCount?: number;
    categoryPageIdx?: number;
    categoryTotalPages?: number;
    items: typeof sortedProducts;
  }

  const catalogPages = useMemo<CatalogGridPage[]>(() => {
    if (!groupByCategory) {
      const pages: CatalogGridPage[] = [];
      for (let i = 0; i < sortedProducts.length; i += pageSize) {
        pages.push({
          items: sortedProducts.slice(i, i + pageSize),
        });
      }
      return pages;
    }

    const pages: CatalogGridPage[] = [];
    groupedCategoryList.forEach(({ category, items }) => {
      const categoryTotalCount = items.length;
      const categoryTotalPages = Math.ceil(categoryTotalCount / pageSize);
      for (let i = 0; i < categoryTotalCount; i += pageSize) {
        pages.push({
          category,
          categoryTotalCount,
          categoryPageIdx: Math.floor(i / pageSize),
          categoryTotalPages,
          items: items.slice(i, i + pageSize),
        });
      }
    });

    return pages;
  }, [sortedProducts, pageSize, groupByCategory, groupedCategoryList]);

  // Print Action (Catalog mode direct print)
  const handlePrint = () => {
    window.print();
  };

  // Helper to update manual price
  const updateManualPrice = (
    productId: string,
    variantId: string,
    field: "exportPrice",
    val: number
  ) => {
    setManualOverrides((prev) => ({
      ...prev,
      [productId]: {
        ...(prev[productId] || {}),
        [variantId]: {
          ...(prev[productId]?.[variantId] || {}),
          [field]: val,
        },
      },
    }));
  };

  const updateManualStepPrice = (
    productId: string,
    variantId: string,
    stepIdx: number,
    val: number
  ) => {
    setManualOverrides((prev) => {
      const curVar = prev[productId]?.[variantId] || {};
      const curSteps = curVar.stepPrices || {};
      return {
        ...prev,
        [productId]: {
          ...(prev[productId] || {}),
          [variantId]: {
            ...curVar,
            stepPrices: {
              ...curSteps,
              [stepIdx]: val,
            },
          },
        },
      };
    });
  };

  const resetManualOverrides = () => {
    setManualOverrides({});
  };

  const fmt = (num: number | null | undefined, maxDecimals: number = 2) => {
    if (num === null || num === undefined || isNaN(num)) return "—";
    return num.toLocaleString("en-US", {
      minimumFractionDigits: 0,
      maximumFractionDigits: maxDecimals,
    });
  };

  const applyPreset = (preset: "minimal" | "full") => {
    if (preset === "minimal") {
      setShowImage(true);
      setShowType(true);
      setShowTopSell(true);
      setShowFormulas(true);
      setShowHsCode(true);
      setShowCartonGrossWeight(true);
      setShowCartonDimension(true);
      setShowCartonQuantity(true);
      setShowCbmContainer(false);
      setShowExportPrice(true);
      setShowStepPrice(false);
      setShowOnlyStep(null);
      setShowExclusiveDistributor(false);
      setShowDocHeader(true);
      setShowDocFooter(true);
    } else if (preset === "full") {
      setShowImage(true);
      setShowType(true);
      setShowTopSell(true);
      setShowFormulas(true);
      setShowHsCode(true);
      setShowCartonGrossWeight(true);
      setShowCartonDimension(true);
      setShowCartonQuantity(true);
      setShowCbmContainer(true);
      setShowExportPrice(true);
      setShowStepPrice(true);
      setMaxSteps("all");
      setShowOnlyStep(null);
      setShowExclusiveDistributor(true);
      setShowDocHeader(true);
      setShowDocFooter(true);
    }
  };

  // Export to CSV (Each row is a variant, Formula / Variant Name is 2nd column)
  const handleExportCSV = () => {
    const headers = [
      "Product Name",
      "Formula / Variant Name",
      "Brand",
      "Category",
      "SKU",
      "Formula Code",
      "HS-Code",
      "Quotation Price (THB)",
      "Step Tier 1",
      "Step Tier 2",
      "Step Tier 3",
      "Exclusive Support",
      "Carton Gross Weight (kg)",
      "Carton Dimensions (cm)",
      "Carton Quantity (pcs)",
      "CBM",
      "20ft Container (ctns)",
      "40ft Container (ctns)",
      "Status",
    ];

    const escapeCsv = (val: unknown) => {
      if (val === null || val === undefined) return '""';
      const str = String(val).replace(/"/g, '""');
      return `"${str}"`;
    };

    const rows: string[] = [headers.map(escapeCsv).join(",")];

    const exportTargetProducts = groupByCategory
      ? groupedCategoryList.flatMap((g) => g.items)
      : sortedProducts;

    exportTargetProducts.forEach(({ sp, dp }) => {
      const { inStockVariants, primaryVariant, formulaList } =
        resolveCatalogPrintProductVariants(sp, dp);
      const hasLoadedVariants = Boolean(dp && dp.variants.length > 0);

      const grossWeight =
        primaryVariant?.cartonGrossWeight ??
        dp?.cartonGrossWeight ??
        dp?.variants?.[0]?.cartonGrossWeight ??
        sp.cartonGrossWeight ??
        sp.minGrossWeight ??
        null;
      const dimension = formatDimension(dp?.cartonDimension || sp.cartonDimension);
      const cartonQty = dp?.cartonQuantity || sp.cartonQuantity || "";
      const numericCbm =
        typeof (dp?.cbm || sp.cbm) === "number"
          ? Number(dp?.cbm || sp.cbm)
          : parseFloat((dp?.cbm || sp.cbm) as unknown as string) || 0;
      const cartons20ft = numericCbm > 0 ? Math.floor(28 / numericCbm) : "";
      const cartons40ft = numericCbm > 0 ? Math.floor(58 / numericCbm) : "";

      if (hasLoadedVariants) {
        inStockVariants.forEach((v) => {
          const vOverride = manualOverrides[sp.id]?.[v.id];
          const exportPrice =
            pricingMode === "manual" && vOverride?.exportPrice !== undefined
              ? vOverride.exportPrice
              : v.price || sp.minPrice || 0;

          const tiers = parsePriceConditions(v.priceCondition);
          const { displayPrice: finalExportPrice } = getEffectivePrice({
            baseExportPrice: exportPrice,
            tiers,
            showOnlyStep,
            pricingMode,
            vOverride,
          });

          const tier1Str =
            showOnlyStep === null && tiers[0]
              ? `${tiers[0].minQuantity}-${tiers[0].maxQuantity || "+"} ctns: ฿${fmt(
                  calculateTierPrice(exportPrice, tiers[0].discountPercent)
                )}`
              : "";
          const tier2Str =
            showOnlyStep === null && tiers[1]
              ? `${tiers[1].minQuantity}-${tiers[1].maxQuantity || "+"} ctns: ฿${fmt(
                  calculateTierPrice(exportPrice, tiers[1].discountPercent)
                )}`
              : "";
          const tier3Str =
            showOnlyStep === null && tiers[2]
              ? `${tiers[2].minQuantity}-${tiers[2].maxQuantity || "+"} ctns: ฿${fmt(
                  calculateTierPrice(exportPrice, tiers[2].discountPercent)
                )}`
              : "";

          const vGrossWeight = v.cartonGrossWeight ?? grossWeight;

          rows.push(
            [
              sp.name,
              v.formula || v.fullName || "Standard",
              sp.brand || "",
              sp.category || "",
              v.sku || "",
              v.formula || "",
              sp.hsCode || dp?.hsCode || "",
              finalExportPrice ? finalExportPrice.toFixed(2) : "",
              tier1Str,
              tier2Str,
              tier3Str,
              "5% Distribution Support",
              vGrossWeight ? Number(vGrossWeight).toFixed(2) : "",
              dimension === "—" ? "" : dimension,
              cartonQty,
              numericCbm > 0 ? numericCbm.toFixed(4) : "",
              cartons20ft,
              cartons40ft,
              v.status || sp.status || "AVAILABLE",
            ]
              .map(escapeCsv)
              .join(",")
          );
        });
      } else if (formulaList.length > 0) {
        formulaList.forEach((formulaName) => {
          const vOverride = manualOverrides[sp.id]?.["default"];
          const exportPrice =
            pricingMode === "manual" && vOverride?.exportPrice !== undefined
              ? vOverride.exportPrice
              : sp.minPrice || 0;

          rows.push(
            [
              sp.name,
              formulaName,
              sp.brand || "",
              sp.category || "",
              "",
              "",
              sp.hsCode || dp?.hsCode || "",
              exportPrice ? exportPrice.toFixed(2) : "",
              "",
              "",
              "",
              "5% Distribution Support",
              grossWeight ? Number(grossWeight).toFixed(2) : "",
              dimension === "—" ? "" : dimension,
              cartonQty,
              numericCbm > 0 ? numericCbm.toFixed(4) : "",
              cartons20ft,
              cartons40ft,
              sp.status || "AVAILABLE",
            ]
              .map(escapeCsv)
              .join(",")
          );
        });
      } else if (sp.status !== "UNAVAILABLE") {
        const vOverride = manualOverrides[sp.id]?.["default"];
        const exportPrice =
          pricingMode === "manual" && vOverride?.exportPrice !== undefined
            ? vOverride.exportPrice
            : sp.minPrice || 0;

        rows.push(
          [
            sp.name,
            "Standard",
            sp.brand || "",
            sp.category || "",
            "",
            "",
            sp.hsCode || dp?.hsCode || "",
            exportPrice ? exportPrice.toFixed(2) : "",
            "",
            "",
            "",
            "5% Distribution Support",
            grossWeight ? Number(grossWeight).toFixed(2) : "",
            dimension === "—" ? "" : dimension,
            cartonQty,
            numericCbm > 0 ? numericCbm.toFixed(4) : "",
            cartons20ft,
            cartons40ft,
            sp.status || "AVAILABLE",
          ]
            .map(escapeCsv)
            .join(",")
        );
      }
    });

    const csvContent = rows.join("\r\n");
    const blob = new Blob(["\uFEFF" + csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.setAttribute(
      "download",
      `SB_Product_Catalog_${new Date().toISOString().slice(0, 10)}.csv`
    );
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  if (!isOpen || typeof document === "undefined") return null;

  return createPortal(
    <div
      id="catalog-print-overlay"
      className="fixed inset-0 z-[350] flex items-center justify-center bg-black/80 backdrop-blur-sm p-3 sm:p-6 overflow-y-auto"
    >
      {/* High-Fidelity Print Stylesheet */}
      <style
        dangerouslySetInnerHTML={{
          __html: `
        input.print-manual-input::-webkit-outer-spin-button,
        input.print-manual-input::-webkit-inner-spin-button {
          -webkit-appearance: none;
          margin: 0;
        }
        input.print-manual-input {
          -moz-appearance: textfield;
          appearance: textfield;
          field-sizing: content;
        }
        @page {
          size: A4 portrait;
          margin: 10mm 0;
        }
        @media print {
          body {
            background: white !important;
            color: #0f172a !important;
          }
          body * {
            visibility: hidden !important;
          }
          #catalog-print-overlay,
          #catalog-print-overlay * {
            visibility: visible !important;
          }
          #catalog-print-overlay {
            position: absolute !important;
            left: 0 !important;
            top: 0 !important;
            width: 100% !important;
            margin: 0 !important;
            padding: 0 !important;
            background: transparent !important;
            overflow: visible !important;
            display: block !important;
            backdrop-filter: none !important;
            z-index: 99999 !important;
          }
          #catalog-print-card {
            position: static !important;
            width: 100% !important;
            max-width: 100% !important;
            height: auto !important;
            max-height: none !important;
            overflow: visible !important;
            box-shadow: none !important;
            border: none !important;
            background: white !important;
            margin: 0 !important;
            padding: 0 !important;
            display: block !important;
          }
          .print-flex-container {
            display: block !important;
            overflow: visible !important;
          }
          .print-document-area {
            display: block !important;
            overflow: visible !important;
            background: white !important;
          }
          #catalog-print-scroll-body {
            overflow: visible !important;
            max-height: none !important;
            padding: 0 !important;
            margin: 0 !important;
            background: white !important;
          }
          #catalog-print-container {
            position: static !important;
            width: 100% !important;
            box-sizing: border-box !important;
            background: transparent !important;
            color: #0f172a !important;
            padding-top: 0 !important;
            padding-bottom: 0 !important;
            padding-left: 10mm !important;
            padding-right: 10mm !important;
            border: none !important;
            box-shadow: none !important;
          }
          #catalog-print-container * {
            box-shadow: none !important;
          }
          .catalog-page {
            width: 100% !important;
            box-sizing: border-box !important;
            height: 274mm !important;
            max-height: 274mm !important;
            page-break-after: always !important;
            break-after: page !important;
            margin: 0 !important;
            border: none !important;
            border-radius: 0 !important;
            box-shadow: none !important;
            padding: 2mm 0 !important;
            display: flex !important;
            flex-direction: column !important;
            justify-content: space-between !important;
            background: white !important;
            overflow: hidden !important;
          }
          .catalog-page:last-child {
            page-break-after: auto !important;
            break-after: auto !important;
          }
          .print-grid-layout {
            display: grid !important;
            grid-template-columns: repeat(2, minmax(0, 1fr)) !important;
            gap: 16px 20px !important;
          }
          .print-list-layout {
            display: flex !important;
            flex-direction: column !important;
            gap: 8px !important;
          }
          .print-list-card,
          .print-product-card {
            border: 1px solid #e2e8f0 !important;
            border-radius: 8px !important;
            margin-bottom: 8px !important;
            page-break-inside: avoid !important;
            break-inside: avoid !important;
            background-color: #ffffff !important;
          }
          .print-category-header {
            page-break-after: avoid !important;
            break-after: avoid !important;
          }
          .print-category-group {
            page-break-inside: auto !important;
            break-inside: auto !important;
          }
          .print-price-panel {
            background-color: #f8fafc !important;
            -webkit-print-color-adjust: exact !important;
            print-color-adjust: exact !important;
            border-left: 1px solid #e2e8f0 !important;
          }
          .print-manual-input {
            border: none !important;
            background: transparent !important;
            padding: 0 !important;
            outline: none !important;
            box-shadow: none !important;
            font-weight: inherit !important;
            color: inherit !important;
          }
          #catalog-print-overlay header.sb-header {
            display: block !important;
            visibility: visible !important;
          }
          #catalog-print-overlay .formal-quotation-sheet header.sb-header {
            display: flex !important;
            visibility: visible !important;
          }
          .catalog-list-sheet,
          .formal-quotation-sheet {
            width: 100% !important;
            max-width: 100% !important;
            box-sizing: border-box !important;
            border: none !important;
            border-radius: 0 !important;
            padding: 2mm 0 !important;
            margin: 0 !important;
            -webkit-print-color-adjust: exact !important;
            print-color-adjust: exact !important;
          }
          .formal-quotation-sheet thead {
            display: table-header-group !important;
          }
          .formal-quotation-sheet tfoot {
            display: table-row-group !important;
          }
          .formal-doc-row {
            page-break-inside: avoid !important;
            break-inside: avoid !important;
          }
          .formal-quotation-sheet input,
          .formal-quotation-sheet textarea,
          .formal-quotation-sheet select {
            border: none !important;
            background: transparent !important;
            box-shadow: none !important;
            outline: none !important;
            appearance: none !important;
            font-size: inherit !important;
            line-height: inherit !important;
          }
          .print-hidden {
            display: none !important;
          }
        }
      `,
        }}
      />

      {/* Modal Container: Full-height sleek layout without top bar clutter */}
      <div
        id="catalog-print-card"
        className="relative w-full max-w-6xl xl:max-w-7xl h-[94vh] bg-[#1C1D1E] border border-[#3E4042] rounded-2xl flex flex-col overflow-hidden my-auto shadow-2xl"
      >
        {/* Modal Main Body (2-Column Layout: Left Sidebar + Right Printable Document) */}
        <div className="print-flex-container flex-1 min-h-0 flex flex-row overflow-hidden">
          {/* Left Sidebar: Options + Sticky Bottom Export */}
          <aside className="w-72 sm:w-80 shrink-0 bg-[#202123] border-r border-[#353638] flex flex-col h-full print-hidden select-none">
            {/* Sidebar Top: Header Title & Count + Mode Switch */}
            <div className="p-3 border-b border-[#353638] space-y-2.5 shrink-0 bg-[#252627]">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <SlidersHorizontal className="w-4 h-4 text-[#C7F33C]" />
                  <span className="text-xs font-bold uppercase tracking-wider text-slate-200">
                    {docMode === "quotation"
                      ? quotationSubTab === "history"
                        ? "Quotation History"
                        : "Quotation Builder"
                      : "Catalog Options"}
                  </span>
                </div>
                <span className="text-[11px] px-2 py-0.5 rounded-full font-bold bg-[#C7F33C]/15 text-[#C7F33C] border border-[#C7F33C]/30 tabular-nums">
                  {docMode === "quotation"
                    ? quotationSubTab === "history"
                      ? `${historyQuotations.length} docs`
                      : `${quotationComposer.rowCount} rows`
                    : `${effectiveSelectedProducts.length} items`}
                </span>
              </div>

              {/* 1-Click Mode Switch: Catalog vs Formal Quotation */}
              <div className="grid grid-cols-2 gap-1 p-1 bg-[#18191A] rounded-xl border border-[#353638]">
                <button
                  type="button"
                  onClick={() => setDocMode("catalog")}
                  className={`py-1.5 px-2 rounded-lg text-[11px] font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                    docMode === "catalog"
                      ? "bg-[#C7F33C] text-black font-bold"
                      : "text-slate-400 hover:text-white hover:bg-[#353638]"
                  }`}
                >
                  <Package className="w-3.5 h-3.5" />
                  <span>Catalog</span>
                </button>
                <button
                  type="button"
                  onClick={() => setDocMode("quotation")}
                  className={`py-1.5 px-2 rounded-lg text-[11px] font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                    docMode === "quotation"
                      ? "bg-[#C7F33C] text-black font-bold"
                      : "text-slate-400 hover:text-white hover:bg-[#353638]"
                  }`}
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>Quotation</span>
                </button>
              </div>

              {/* Sub-Tab under Quotation: Builder vs History */}
              {docMode === "quotation" && (
                <div className="grid grid-cols-2 gap-1 p-0.5 bg-[#18191A] rounded-lg">
                  <button
                    type="button"
                    onClick={() => setQuotationSubTab("builder")}
                    className={`py-1.5 px-2 rounded-md text-[11px] font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                      quotationSubTab === "builder"
                        ? "bg-[#323437] text-[#C7F33C]"
                        : "text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    <Edit3 className="w-3 h-3" />
                    <span>Builder</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setQuotationSubTab("history")}
                    className={`py-1.5 px-2 rounded-md text-[11px] font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                      quotationSubTab === "history"
                        ? "bg-[#323437] text-[#C7F33C]"
                        : "text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    <History className="w-3 h-3" />
                    <span>History</span>
                  </button>
                </div>
              )}
            </div>

            {/* Sidebar Options Area (Scrollable; History keeps search pinned with internal tree scroll) */}
            <div
              className={`flex-1 min-h-0 ${
                docMode === "quotation" && quotationSubTab === "history"
                  ? "overflow-hidden flex flex-col p-3"
                  : "overflow-y-auto p-3.5 space-y-4 [&::-webkit-scrollbar]:hidden [scrollbar-width:none]"
              }`}
            >
              {docMode === "quotation" && quotationSubTab === "history" ? (
                <div className="flex flex-col h-full min-h-0 gap-2">
                  {scopedHistoryCompanyId && (
                    <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-white/[0.04] text-[10.5px] text-slate-300 shrink-0">
                      <span className="truncate">
                        Account:{" "}
                        <strong className="text-[#C7F33C]">
                          {initialHistoryCompanyName || "Current Account"}
                        </strong>
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setScopedHistoryCompanyId(null);
                          void fetchHistoryList({
                            refresh: true,
                            companyIdOverride: null,
                          });
                        }}
                        className="text-slate-400 hover:text-white underline shrink-0 cursor-pointer"
                      >
                        Show all
                      </button>
                    </div>
                  )}
                  <div className="flex-1 min-h-0">
                    <QuotationHistorySidebar
                      quotations={historyQuotations}
                      isLoading={isLoadingHistory}
                      isRefreshing={isRefreshingHistory}
                      error={historyError}
                      selectedId={selectedHistoryId}
                      loadingDetailId={loadingHistoryDetailId}
                      onSelectDocument={(id) => void handleSelectHistoryDocument(id)}
                      onRefresh={() => void fetchHistoryList({ refresh: true })}
                    />
                  </div>
                </div>
              ) : docMode === "quotation" ? (
                <QuotationSidebarControls
                  revisionOfQuoteNumber={
                    quotationComposer.revisionOfQuoteNumber ||
                    initialQuotationSeed?.revisionOfQuoteNumber ||
                    null
                  }
                  documentType={quotationComposer.documentType}
                  documentNumber={quotationComposer.documentNumber}
                  isCustomDocumentNumber={quotationComposer.isCustomDocumentNumber}
                  documentNumberConflict={quotationComposer.documentNumberConflict}
                  onChangeDocumentType={quotationComposer.handleChangeDocumentType}
                  onChangeDocumentNumber={(val) =>
                    quotationComposer.editHandlers.onChangeDocumentNumber?.(val)
                  }
                  onResetAutoDocumentNumber={() =>
                    quotationComposer.editHandlers.onResetAutoDocumentNumber?.()
                  }
                  customers={quotationComposer.customers}
                  isLoadingCustomers={quotationComposer.isLoadingCustomers}
                  customerPickerFocusTick={quotationComposer.customerPickerFocusTick}
                  selectedCustomerId={quotationComposer.selectedCustomerId}
                  selectedContactId={quotationComposer.selectedContactId}
                  selectedOpportunityId={quotationComposer.selectedOpportunityId}
                  salesReps={quotationComposer.salesReps}
                  selectedSalesOwnerId={quotationComposer.selectedSalesOwnerId}
                  matchedCustomPriceCount={quotationComposer.matchedCustomPriceCount}
                  customPricesApplied={quotationComposer.customPricesApplied}
                  savedHigherThanExportCount={quotationComposer.savedHigherThanExportCount}
                  savedHigherUsingSavedCount={quotationComposer.savedHigherUsingSavedCount}
                  onSelectCustomer={quotationComposer.handleSelectCustomer}
                  onSelectContactId={quotationComposer.handleSelectContactId}
                  onSelectSalesOwnerId={quotationComposer.handleSelectSalesOwnerId}
                  onChangeOpportunityId={quotationComposer.setSelectedOpportunityId}
                  onSetPricingMode={quotationComposer.handleSetPricingMode}
                  onUseExportForHigherRows={quotationComposer.handleUseExportForHigherRows}
                  onAddFgProduct={() => quotationComposer.openFgPicker()}
                  onAddFreeKeyRow={quotationComposer.handleAddFreeKeyRow}
                  onOpenAiQuickQuote={() => setIsAiQuickQuoteOpen(true)}
                  currency={quotationComposer.currency}
                  exchangeRate={quotationComposer.exchangeRate}
                  onChangeCurrency={quotationComposer.setCurrency}
                  onChangeExchangeRate={quotationComposer.setExchangeRate}
                  discountType={quotationComposer.discountType}
                  discountValue={quotationComposer.discountValue}
                  onChangeDiscount={(patch) =>
                    quotationComposer.editHandlers.onChangeDiscount?.(patch)
                  }
                  vatRate={quotationComposer.vatRate}
                  onChangeVatRate={quotationComposer.setVatRate}
                  termOfDelivery={quotationComposer.termOfDelivery}
                  onChangeTermOfDelivery={(val) =>
                    quotationComposer.editHandlers.onChangeTermOfDelivery?.(val)
                  }
                  paymentTerm={quotationComposer.paymentTerm}
                  onChangePaymentTerm={(val) =>
                    quotationComposer.editHandlers.onChangePaymentTerm?.(val)
                  }
                  bankAccount={quotationComposer.bankAccount}
                  onSelectBankAccount={(bank) =>
                    quotationComposer.editHandlers.onSelectBankAccount?.(bank)
                  }
                  layoutOptions={quotationComposer.layoutOptions}
                  onToggleOption={quotationComposer.handleToggleOption}
                />
              ) : (
                <div className="space-y-4">
                  {/* Presets & View Layout */}
                  <div className="space-y-2 pb-3 border-b border-[#353638]">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                        Quick Presets
                      </span>
                      <span className="text-[10px] text-slate-500 font-medium">Live Sync</span>
                    </div>

                    <div className="grid grid-cols-2 gap-1.5 p-1 bg-[#18191A] rounded-xl border border-[#353638]">
                      <button
                        type="button"
                        onClick={() => applyPreset("minimal")}
                        className="py-1 px-2 rounded-lg text-[11px] font-semibold text-slate-300 hover:text-white hover:bg-[#353638] transition-colors text-center cursor-pointer"
                      >
                        Minimal
                      </button>
                      <button
                        type="button"
                        onClick={() => applyPreset("full")}
                        className="py-1 px-2 rounded-lg text-[11px] font-semibold text-slate-300 hover:text-white hover:bg-[#353638] transition-colors text-center cursor-pointer"
                      >
                        Full Details
                      </button>
                    </div>

                    {/* Catalog Layout: Grid vs List */}
                    <div className="pt-1">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 px-0.5 block mb-1">
                        Catalog Layout
                      </span>
                      <div className="grid grid-cols-2 gap-1.5 p-1 bg-[#18191A] rounded-xl border border-[#353638]">
                        <button
                          type="button"
                          onClick={() => setLayoutMode("grid")}
                          className={`py-1.5 px-2 rounded-lg text-[11px] font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                            layoutMode === "grid"
                              ? "bg-[#C7F33C] text-black font-bold"
                              : "text-slate-400 hover:text-white hover:bg-[#353638]"
                          }`}
                        >
                          <LayoutGrid className="w-3.5 h-3.5" />
                          <span>Grid View</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setLayoutMode("list")}
                          className={`py-1.5 px-2 rounded-lg text-[11px] font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                            layoutMode === "list"
                              ? "bg-[#C7F33C] text-black font-bold"
                              : "text-slate-400 hover:text-white hover:bg-[#353638]"
                          }`}
                        >
                          <List className="w-3.5 h-3.5" />
                          <span>List</span>
                        </button>
                      </div>
                    </div>

                    {/* Sort Products */}
                    <div className="pt-2">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 px-0.5 block mb-1">
                        Sort Products By
                      </span>
                      <div className="grid grid-cols-3 gap-1 p-1 bg-[#18191A] rounded-xl border border-[#353638]">
                        <button
                          type="button"
                          onClick={() => setSortBy("type")}
                          className={`py-1.5 px-1 rounded-lg text-[10.5px] font-semibold text-center cursor-pointer transition-colors ${
                            sortBy === "type"
                              ? "bg-[#C7F33C] text-black font-bold shadow-2xs"
                              : "text-slate-400 hover:text-white hover:bg-[#353638]"
                          }`}
                        >
                          Type
                        </button>
                        <button
                          type="button"
                          onClick={() => setSortBy("brand")}
                          className={`py-1.5 px-1 rounded-lg text-[10.5px] font-semibold text-center cursor-pointer transition-colors ${
                            sortBy === "brand"
                              ? "bg-[#C7F33C] text-black font-bold shadow-2xs"
                              : "text-slate-400 hover:text-white hover:bg-[#353638]"
                          }`}
                        >
                          Brand
                        </button>
                        <button
                          type="button"
                          onClick={() => setSortBy("default")}
                          className={`py-1.5 px-1 rounded-lg text-[10.5px] font-semibold text-center cursor-pointer transition-colors ${
                            sortBy === "default"
                              ? "bg-[#C7F33C] text-black font-bold shadow-2xs"
                              : "text-slate-400 hover:text-white hover:bg-[#353638]"
                          }`}
                        >
                          Default
                        </button>
                      </div>
                    </div>

                    {/* Group by Category */}
                    <div className="pt-2 border-t border-[#353638]/60">
                      <ModernToggleRow
                        icon={<FolderTree className="w-3.5 h-3.5" />}
                        label="Group by Category"
                        description="Divide catalog by category sections"
                        checked={groupByCategory}
                        onChange={setGroupByCategory}
                      />
                    </div>
                  </div>

                  {/* Specification Toggles */}
                  <div className="space-y-1">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 px-1 block mb-1">
                      Product Specifications
                    </span>
                    <ModernToggleRow
                      icon={<ImageIcon className="w-3.5 h-3.5" />}
                      label="Product Image"
                      checked={showImage}
                      onChange={setShowImage}
                    />
                    <ModernToggleRow
                      icon={<Layers className="w-3.5 h-3.5" />}
                      label="Product Type"
                      checked={showType}
                      onChange={setShowType}
                    />
                    <ModernToggleRow
                      icon={<Flame className="w-3.5 h-3.5" />}
                      label="Top Sell Badge"
                      checked={showTopSell}
                      onChange={setShowTopSell}
                    />
                    <ModernToggleRow
                      icon={<Box className="w-3.5 h-3.5" />}
                      label="Formulas List"
                      checked={showFormulas}
                      onChange={setShowFormulas}
                    />
                    <ModernToggleRow
                      icon={<Hash className="w-3.5 h-3.5" />}
                      label="HS-Code"
                      checked={showHsCode}
                      onChange={setShowHsCode}
                    />
                    <ModernToggleRow
                      icon={<Scale className="w-3.5 h-3.5" />}
                      label="Carton GW (kg)"
                      checked={showCartonGrossWeight}
                      onChange={setShowCartonGrossWeight}
                    />
                    <ModernToggleRow
                      icon={<Box className="w-3.5 h-3.5" />}
                      label="Carton Dimensions (cm)"
                      checked={showCartonDimension}
                      onChange={setShowCartonDimension}
                    />
                    <ModernToggleRow
                      icon={<Package className="w-3.5 h-3.5" />}
                      label="Carton Quantity"
                      checked={showCartonQuantity}
                      onChange={setShowCartonQuantity}
                    />
                    <ModernToggleRow
                      icon={<Truck className="w-3.5 h-3.5" />}
                      label="Container (20/40ft)"
                      checked={showCbmContainer}
                      onChange={setShowCbmContainer}
                    />
                  </div>

                  {/* Pricing Columns Toggles */}
                  <div className="space-y-1 pt-3 border-t border-[#353638]">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 px-1 block mb-1">
                      Price Display
                    </span>
                    <ModernToggleRow
                      icon={<DollarSign className="w-3.5 h-3.5" />}
                      label="Export Price"
                      description="Standard quotation"
                      checked={showExportPrice}
                      onChange={setShowExportPrice}
                    />
                    <ModernToggleRow
                      icon={<SlidersHorizontal className="w-3.5 h-3.5" />}
                      label="Step Price"
                      description="Tiered volume discount"
                      checked={showStepPrice}
                      onChange={(val) => {
                        setShowStepPrice(val);
                        if (!val) setShowOnlyStep(null);
                      }}
                    />

                    {showStepPrice && (
                      <div className="ml-2 pl-3 py-1.5 border-l border-[#353638] space-y-2">
                        {/* Steps to display */}
                        <div className="space-y-1">
                          <span className="text-[10px] text-slate-400 font-medium">Steps to display:</span>
                          <div className="grid grid-cols-4 gap-1 bg-[#18191A] p-0.5 rounded-lg border border-[#353638]">
                            {(["all", 1, 2, 3] as const).map((stepVal) => (
                              <button
                                key={String(stepVal)}
                                type="button"
                                disabled={showOnlyStep !== null}
                                onClick={() => setMaxSteps(stepVal)}
                                className={`py-1 rounded text-[10px] font-bold cursor-pointer transition-colors text-center ${
                                  showOnlyStep !== null
                                    ? "text-slate-600 cursor-not-allowed opacity-40"
                                    : maxSteps === stepVal
                                    ? "bg-[#C7F33C] text-black"
                                    : "text-slate-400 hover:text-white"
                                }`}
                              >
                                {stepVal === "all" ? "All" : `${stepVal}st`}
                              </button>
                            ))}
                          </div>
                        </div>

                        {/* Show only target step price */}
                        <div className="space-y-1 pt-1.5 border-t border-[#353638]/50">
                          <div className="flex items-center justify-between">
                            <span className="text-[10px] text-slate-400 font-medium">Show only:</span>
                            {showOnlyStep !== null && (
                              <span className="text-[9px] text-[#C7F33C] font-semibold">
                                Step {showOnlyStep} applied
                              </span>
                            )}
                          </div>
                          <div className="grid grid-cols-4 gap-1 bg-[#18191A] p-0.5 rounded-lg border border-[#353638]">
                            {([null, 1, 2, 3] as const).map((stepVal) => (
                              <button
                                key={stepVal === null ? "none" : String(stepVal)}
                                type="button"
                                onClick={() => setShowOnlyStep(stepVal)}
                                className={`py-1 rounded text-[10px] font-bold cursor-pointer transition-colors text-center ${
                                  showOnlyStep === stepVal
                                    ? "bg-[#C7F33C] text-black"
                                    : "text-slate-400 hover:text-white"
                                }`}
                              >
                                {stepVal === null ? "None" : `Step ${stepVal}`}
                              </button>
                            ))}
                          </div>
                        </div>
                      </div>
                    )}

                    <ModernToggleRow
                      icon={<DollarSign className="w-3.5 h-3.5" />}
                      label="Exclusive Distributor"
                      description="5% Support on Step Price"
                      checked={showExclusiveDistributor}
                      onChange={setShowExclusiveDistributor}
                    />
                  </div>

                  {/* Pricing Override Mode */}
                  <div className="space-y-2 pt-3 border-t border-[#353638]">
                    <div className="flex items-center justify-between px-1">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                        Price Override Mode
                      </span>
                      {pricingMode === "manual" && (
                        <button
                          type="button"
                          onClick={resetManualOverrides}
                          className="inline-flex items-center gap-1 text-[10px] text-slate-400 hover:text-rose-400 transition-colors cursor-pointer"
                          title="Reset custom manual overrides"
                        >
                          <RotateCcw className="w-2.5 h-2.5" />
                          <span>Reset</span>
                        </button>
                      )}
                    </div>

                    <div className="grid grid-cols-2 gap-1 bg-[#18191A] p-1 rounded-xl border border-[#353638]">
                      <button
                        type="button"
                        onClick={() => setPricingMode("auto")}
                        className={`py-1.5 px-3 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                          pricingMode === "auto"
                            ? "bg-[#353638] text-white"
                            : "text-slate-400 hover:text-slate-200"
                        }`}
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        <span>Auto</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setPricingMode("manual")}
                        className={`py-1.5 px-3 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                          pricingMode === "manual"
                            ? "bg-[#C7F33C] text-black font-bold"
                            : "text-slate-400 hover:text-slate-200"
                        }`}
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        <span>Manual</span>
                      </button>
                    </div>

                    {pricingMode === "manual" && (
                      <p className="text-[10px] text-slate-400 leading-tight px-1">
                        Tip: Click directly on prices in the preview to edit custom rates before printing or exporting.
                      </p>
                    )}
                  </div>

                  {/* Document Layout Options */}
                  <div className="space-y-1 pt-3 border-t border-[#353638]">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 px-1 block mb-1">
                      Document Layout
                    </span>
                    <ModernToggleRow
                      icon={<FileText className="w-3.5 h-3.5" />}
                      label="Quotation Header"
                      description="SB Interlab info"
                      checked={showDocHeader}
                      onChange={setShowDocHeader}
                    />
                    <ModernToggleRow
                      icon={<Check className="w-3.5 h-3.5" />}
                      label="Document Footer"
                      description="Validity & notes"
                      checked={showDocFooter}
                      onChange={setShowDocFooter}
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Sidebar Sticky Bottom: History Actions, Catalog Export, OR 1-Click Quotation Save & Print */}
            <div className="sticky bottom-0 bg-[#202123] border-t border-[#353638] p-3 shrink-0 space-y-2">
              {docMode === "quotation" && quotationSubTab === "history" ? (
                <>
                  <button
                    type="button"
                    onClick={handleHistoryPrint}
                    disabled={!selectedHistoryDetail || Boolean(loadingHistoryDetailId)}
                    className="w-full py-2.5 px-3 bg-[#C7F33C] hover:bg-[#b0d635] disabled:opacity-45 disabled:cursor-not-allowed text-black font-bold text-xs rounded-xl flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                    title="Print or Save selected document as A4 PDF"
                  >
                    <Printer className="w-4 h-4 text-black" />
                    <span>
                      {selectedHistoryDetail
                        ? `Print ${selectedHistoryDetail.quoteNumber}`
                        : "Print PDF (A4)"}
                    </span>
                  </button>

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        if (selectedHistoryDetail) {
                          void handleHistoryRequote(selectedHistoryDetail.id);
                        }
                      }}
                      disabled={!selectedHistoryDetail || isRequotingFromHistory}
                      className="py-2 px-2 bg-[#2A2B2D] hover:bg-[#353638] disabled:opacity-45 disabled:cursor-not-allowed text-slate-100 font-semibold text-xs rounded-xl flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                      title="Open copy in Builder to edit or re-quote"
                    >
                      {isRequotingFromHistory ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-[#C7F33C]" />
                      ) : (
                        <CopyPlus className="w-3.5 h-3.5 text-[#C7F33C]" />
                      )}
                      <span>Re-quote</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        if (selectedHistoryDetail && historyFormalData) {
                          exportHistoryQuotationCsv(selectedHistoryDetail, historyFormalData);
                        }
                      }}
                      disabled={!selectedHistoryDetail || !historyFormalData}
                      className="py-2 px-2 bg-[#2A2B2D] hover:bg-[#353638] disabled:opacity-45 disabled:cursor-not-allowed text-white font-semibold text-xs rounded-xl flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                      title="Export selected document items to CSV"
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5 text-[#C7F33C]" />
                      <span>
                        CSV ({selectedHistoryDetail ? selectedHistoryDetail.items.length : 0})
                      </span>
                    </button>
                  </div>
                </>
              ) : docMode === "quotation" ? (
                <>
                  {quotationComposer.saveError && (
                    <div className="flex items-start gap-1.5 px-2.5 py-1.5 rounded-lg bg-red-900/30 border border-red-900/50 text-[10.5px] text-red-300 leading-tight">
                      <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      <span>{quotationComposer.saveError}</span>
                    </div>
                  )}

                  {!quotationComposer.selectedCustomerId && !quotationComposer.saveError && (
                    <p className="text-[10px] text-slate-400 text-center leading-tight">
                      Select a CRM customer account above to save this document.
                    </p>
                  )}

                  <button
                    type="button"
                    onClick={() => void quotationComposer.saveDocument(QuoteStatus.SENT, true)}
                    disabled={
                      quotationComposer.rowCount === 0 ||
                      !quotationComposer.selectedCustomerId ||
                      Boolean(quotationComposer.documentNumberConflict) ||
                      quotationComposer.isSaving
                    }
                    className="w-full py-2.5 px-3 bg-[#C7F33C] hover:bg-[#b0d635] disabled:opacity-45 disabled:cursor-not-allowed text-black font-bold text-xs rounded-xl flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                    title="Save formal document snapshot to history and print A4 PDF"
                  >
                    {quotationComposer.isSaving ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Printer className="w-4 h-4 text-black" />
                    )}
                    <span>
                      {quotationComposer.isSaving
                        ? "Saving..."
                        : quotationComposer.savedQuotation && !quotationComposer.hasUnsavedChanges
                        ? `Print ${quotationComposer.savedQuotation.quoteNumber}`
                        : "Save & Print PDF"}
                    </span>
                  </button>

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => void quotationComposer.saveDocument(QuoteStatus.DRAFT, false)}
                      disabled={
                        quotationComposer.rowCount === 0 ||
                        !quotationComposer.selectedCustomerId ||
                        Boolean(quotationComposer.documentNumberConflict) ||
                        quotationComposer.isSaving
                      }
                      className="py-2 px-2 bg-[#2A2B2D] hover:bg-[#353638] disabled:opacity-45 disabled:cursor-not-allowed text-slate-100 border border-[#45474A] font-semibold text-xs rounded-xl flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                      title="Save draft without printing"
                    >
                      <Save className="w-3.5 h-3.5 text-[#C7F33C]" />
                      <span>Save Draft</span>
                    </button>

                    <button
                      type="button"
                      onClick={quotationComposer.exportDocumentCsv}
                      disabled={quotationComposer.rowCount === 0}
                      className="py-2 px-2 bg-[#2A2B2D] hover:bg-[#353638] disabled:opacity-45 disabled:cursor-not-allowed text-white border border-[#45474A] font-semibold text-xs rounded-xl flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                      title="Export document line items to CSV"
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5 text-[#C7F33C]" />
                      <span>CSV ({quotationComposer.rowCount})</span>
                    </button>
                  </div>
                </>
              ) : (
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={handleExportCSV}
                    disabled={effectiveSelectedProducts.length === 0}
                    className="py-2.5 px-2 bg-[#2A2B2D] hover:bg-[#353638] disabled:opacity-50 disabled:cursor-not-allowed text-white border border-[#45474A] font-bold text-xs rounded-xl flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                    title={`Export ${effectiveSelectedProducts.length} items to CSV`}
                  >
                    <FileSpreadsheet className="w-4 h-4 text-[#C7F33C]" />
                    <span>CSV ({effectiveSelectedProducts.length})</span>
                  </button>

                  <button
                    type="button"
                    onClick={handlePrint}
                    disabled={effectiveSelectedProducts.length === 0}
                    className="py-2.5 px-2 bg-[#C7F33C] hover:bg-[#b0d635] disabled:opacity-50 disabled:cursor-not-allowed text-black font-bold text-xs rounded-xl flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                    title="Print or Save as PDF (A4)"
                  >
                    <Printer className="w-4 h-4 text-black" />
                    <span>PDF (A4)</span>
                  </button>
                </div>
              )}
            </div>
          </aside>

          {/* Right Document Area: Viewport container holding pinned Close button */}
          <div className="print-document-area flex-1 min-w-0 min-h-0 relative flex flex-col overflow-hidden bg-[#161718]">
            {/* Pinned Close Button at top-right of preview area - stays fixed, does not scroll with pages */}
            <button
              type="button"
              onClick={requestClose}
              className="absolute top-4 right-4 z-40 p-2 bg-[#252627]/85 hover:bg-[#353638] text-slate-300 hover:text-white rounded-xl border border-[#3E4042] shadow-md backdrop-blur-md transition-all cursor-pointer print-hidden"
              title="Close Catalog"
            >
              <X className="w-4 h-4" />
            </button>

            {/* Unsaved Quotation Changes Confirmation Modal */}
            {showUnsavedCloseConfirm && (
              <div
                className="fixed inset-0 z-[460] bg-black/75 flex items-center justify-center p-4 print-hidden"
                onClick={() => setShowUnsavedCloseConfirm(false)}
              >
                <div
                  className="w-full max-w-md bg-[#252728] border border-[#4E4F50] rounded-2xl p-5 space-y-4"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="flex items-start gap-3">
                    <span className="w-9 h-9 rounded-xl bg-amber-950/50 border border-amber-700/60 text-amber-400 flex items-center justify-center shrink-0">
                      <AlertTriangle className="w-4 h-4" />
                    </span>
                    <div className="space-y-1 min-w-0">
                      <h3 className="text-sm font-bold text-slate-100">
                        Unsaved Quotation Changes
                      </h3>
                      <p className="text-xs text-slate-400 leading-relaxed">
                        You have unsaved edits in this quotation. If you close without saving, your changes will be lost.
                      </p>
                      {!quotationComposer.selectedCustomerId && (
                        <p className="text-[11px] text-amber-300 pt-0.5">
                          Select a CRM customer account first to enable Save Draft.
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center justify-end gap-2 flex-wrap pt-1">
                    <button
                      type="button"
                      onClick={() => setShowUnsavedCloseConfirm(false)}
                      className="px-3 py-2 rounded-xl bg-[#3A3B3C] hover:bg-[#4E4F50] border border-[#4E4F50] text-xs font-semibold text-slate-200 cursor-pointer transition-colors"
                    >
                      Keep Editing
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowUnsavedCloseConfirm(false);
                        onClose();
                      }}
                      className="px-3 py-2 rounded-xl bg-red-900/30 hover:bg-red-900/50 border border-red-900/60 text-xs font-semibold text-red-300 cursor-pointer transition-colors"
                    >
                      Discard &amp; Close
                    </button>
                    <button
                      type="button"
                      disabled={
                        quotationComposer.isSaving ||
                        !quotationComposer.selectedCustomerId ||
                        quotationComposer.rowCount === 0 ||
                        Boolean(quotationComposer.documentNumberConflict)
                      }
                      onClick={async () => {
                        const ok = await quotationComposer.saveDocument(
                          QuoteStatus.DRAFT,
                          false
                        );
                        if (ok) {
                          setShowUnsavedCloseConfirm(false);
                          onClose();
                        }
                      }}
                      className="px-3.5 py-2 rounded-xl bg-[#C7F33C] hover:bg-[#b0d635] disabled:opacity-45 disabled:cursor-not-allowed text-black text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                    >
                      {quotationComposer.isSaving ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Save className="w-3.5 h-3.5" />
                      )}
                      <span>Save Draft &amp; Close</span>
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Scrollable Printable Document Container */}
            <div
              id="catalog-print-scroll-body"
              className="flex-1 min-w-0 min-h-0 overflow-y-auto p-4 sm:p-6 lg:p-8 flex flex-col items-center [&::-webkit-scrollbar]:hidden [scrollbar-width:none]"
            >
              {/* Re-quote Integrity Warnings Banner (Deleted products / Out-of-Stock formulas) */}
              {docMode === "quotation" &&
                quotationSubTab === "builder" &&
                quotationComposer.requoteWarnings.length > 0 && (
                <div className="w-full max-w-[820px] mb-4 px-4 py-3 rounded-xl bg-amber-950/40 border border-amber-700/60 flex items-start justify-between gap-3 print-hidden">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                    <div className="text-xs text-amber-100 space-y-1 min-w-0">
                      <p className="font-bold text-amber-200">
                        Re-quote Catalog Alert ({quotationComposer.requoteWarnings.length}{" "}
                        {quotationComposer.requoteWarnings.length === 1 ? "item" : "items"} changed since original quote)
                      </p>
                      <ul className="space-y-0.5 text-[11px] text-amber-200/90 list-disc pl-4">
                        {quotationComposer.requoteWarnings.map((w, idx) => (
                          <li key={idx}>
                            {w.type === "PRODUCT_DELETED" ? (
                              <>
                                <strong>{w.productName}</strong> is no longer available in Master Catalog and was skipped.
                              </>
                            ) : (
                              <>
                                <strong>{w.productName}</strong>
                                {w.formulaName ? ` (${w.formulaName})` : ""} is out of stock
                                {w.fallbackFormulaName
                                  ? ` — switched to "${w.fallbackFormulaName}". Click product name to choose another formula.`
                                  : " — please click product name to pick an available formula."}
                              </>
                            )}
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={quotationComposer.dismissRequoteWarnings}
                    className="p-1 rounded-lg hover:bg-amber-900/50 text-amber-300 hover:text-white cursor-pointer shrink-0"
                    title="Dismiss alert"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {/* Saved Quotation Confirmation Banner + Controlled 1-Click Sync to CompanyPrice */}
              {docMode === "quotation" &&
                quotationSubTab === "builder" &&
                quotationComposer.savedQuotation && (
                <div className="w-full max-w-[820px] mb-4 px-4 py-2.5 rounded-xl bg-[#252728] border border-[#C7F33C]/40 flex flex-wrap items-center justify-between gap-2 print-hidden">
                  <div className="flex items-center gap-2 text-xs text-slate-100 min-w-0">
                    <span className="w-5 h-5 rounded-full bg-[#C7F33C] text-black flex items-center justify-center shrink-0">
                      <Check className="w-3 h-3 stroke-[3]" />
                    </span>
                    <div className="min-w-0">
                      <span>
                        Saved{" "}
                        <strong className="font-mono text-[#C7F33C]">
                          {quotationComposer.savedQuotation.quoteNumber}
                        </strong>{" "}
                        for {quotationComposer.savedQuotation.companyName}
                        {quotationComposer.hasUnsavedChanges
                          ? " (edited — click Save again for new copy)"
                          : ""}
                      </span>
                      {quotationComposer.syncPricesResult && (
                        <p className="text-[10.5px] text-emerald-400 font-semibold mt-0.5">
                          Synced {quotationComposer.syncPricesResult.syncedCount} variant{" "}
                          {quotationComposer.syncPricesResult.syncedCount === 1 ? "price" : "prices"} to Customer Price List (THB).
                        </p>
                      )}
                      {quotationComposer.syncPricesError && (
                        <p className="text-[10.5px] text-red-400 mt-0.5">
                          {quotationComposer.syncPricesError}
                        </p>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0 flex-wrap">
                    {quotationComposer.savedQuotation.items.some(
                      (it) => it.itemType === "PRODUCT" && Boolean(it.variantId) && it.unitPrice > 0
                    ) && (
                      <button
                        type="button"
                        disabled={quotationComposer.isSyncingPrices}
                        onClick={() => void quotationComposer.handleSyncPricesToCompanyPrice()}
                        title="Update Customer Price List (CompanyPrice in THB) from this saved quotation without deleting other items"
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#3A3B3C] hover:bg-[#4E4F50] border border-[#4E4F50] text-[11px] font-semibold text-slate-100 hover:text-[#C7F33C] transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <RefreshCw
                          className={`w-3 h-3 text-[#C7F33C] ${
                            quotationComposer.isSyncingPrices ? "animate-spin" : ""
                          }`}
                        />
                        <span>
                          {quotationComposer.isSyncingPrices
                            ? "Syncing..."
                            : quotationComposer.syncPricesResult
                            ? "Re-sync Price List"
                            : "Sync to Customer Price List"}
                        </span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        handleJumpToSavedHistory(quotationComposer.savedQuotation!.id)
                      }
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#3A3B3C] hover:bg-[#4E4F50] text-[11px] font-semibold text-[#C7F33C] transition-colors cursor-pointer"
                    >
                      <History className="w-3 h-3" />
                      <span>View in History</span>
                    </button>
                  </div>
                </div>
              )}

            {/* Main Paper Container */}
            <div
              id="catalog-print-container"
              className="w-full flex flex-col items-center gap-8 print:gap-0"
            >
              {docMode === "quotation" && quotationSubTab === "history" ? (
                loadingHistoryDetailId && !selectedHistoryDetail ? (
                  <div className="w-full max-w-[820px] my-auto py-24 flex flex-col items-center justify-center gap-3 text-slate-400">
                    <Loader2 className="w-6 h-6 animate-spin text-[#C7F33C]" />
                    <p className="text-xs">Loading document preview...</p>
                  </div>
                ) : selectedHistoryDetail && historyFormalData ? (
                  <div className="w-full flex flex-col items-center">
                    <QuotationHistoryActionBar
                      quotation={selectedHistoryDetail}
                      canDelete={
                        selectedHistoryDetail.creatorId === currentUserId ||
                        currentUserRole === "ADMIN" ||
                        currentUserRole === "MANAGEMENT"
                      }
                      isRequoting={isRequotingFromHistory}
                      isDeleting={isDeletingHistory}
                      onStatusChange={handleHistoryStatusChange}
                      onRequote={(id, docType) => void handleHistoryRequote(id, docType)}
                      onOpenLinkedDocument={(id) => void handleSelectHistoryDocument(id)}
                      onDelete={handleHistoryDelete}
                    />
                    <QuotationFormalDocument
                      data={historyFormalData}
                      editable={false}
                    />
                  </div>
                ) : (
                  <div className="w-full max-w-md my-auto text-center py-24 text-slate-400 space-y-2.5">
                    <History className="w-10 h-10 mx-auto text-slate-600 stroke-[1.25]" />
                    <p className="text-sm font-medium text-slate-300">
                      {isLoadingHistory
                        ? "Loading quotation history..."
                        : historyQuotations.length > 0
                        ? "Select a document from an account folder"
                        : "No saved documents yet"}
                    </p>
                    <p className="text-xs text-slate-500">
                      {historyQuotations.length > 0
                        ? "Expand any company folder on the left to preview, reprint, or re-quote."
                        : "Switch to Builder to create and save your first quotation."}
                    </p>
                  </div>
                )
              ) : docMode === "quotation" ? (
                <>
                  <QuotationFormalDocument
                    data={quotationComposer.documentData}
                    editable={true}
                    handlers={quotationComposer.editHandlers}
                  />
                  <QuotationFgProductPicker
                    isOpen={quotationComposer.fgPickerState.open}
                    mode={quotationComposer.fgPickerState.mode}
                    initialProductId={quotationComposer.fgPickerState.initialProductId}
                    initialVariantId={quotationComposer.fgPickerState.initialVariantId}
                    products={quotationComposer.availableFgProducts}
                    detailsCache={detailsCache}
                    onEnsureProductOverview={ensureProductOverview}
                    isLoading={quotationComposer.isLoadingFgCatalog}
                    existingProductIds={quotationComposer.existingFgProductIds}
                    onSelectProductFormula={quotationComposer.handleSelectFgProductFormula}
                    onSelectMultipleProductFormulas={
                      quotationComposer.handleSelectMultipleFgProductFormulas
                    }
                    onClose={quotationComposer.closeFgPicker}
                  />
                  <QuotationAiQuickQuoteModal
                    isOpen={isAiQuickQuoteOpen}
                    companyId={quotationComposer.selectedCustomerId}
                    companyName={quotationComposer.documentData.customer?.companyName || null}
                    onApplyItems={quotationComposer.handleApplyAiQuickQuoteItems}
                    onClose={() => setIsAiQuickQuoteOpen(false)}
                  />
                </>
              ) : effectiveSelectedProducts.length === 0 ? (
                <div className="w-full max-w-md my-auto text-center py-20 text-slate-400 space-y-3">
                  <Package className="w-12 h-12 mx-auto text-slate-600 stroke-1" />
                  <p className="text-sm font-semibold text-slate-300">No items selected</p>
                  <p className="text-xs text-slate-500">
                    Please select products from the product list to preview and export your catalog.
                  </p>
                </div>
              ) : layoutMode === "grid" ? (
                /* GRID LOOKBOOK VIEW (2x2 per page) */
                catalogPages.map((page, pageIdx) => (
                  <div
                    key={pageIdx}
                    className="catalog-page w-full max-w-4xl bg-white text-slate-900 rounded-2xl p-6 sm:p-8 flex flex-col justify-between border border-slate-200 min-h-[600px]"
                  >
                    {/* Page Header (Ultra-Compact Standard SB Header) */}
                    {showDocHeader && (
                      <SBHeader documentTitle="Commercial Product Catalog" />
                    )}

                    {/* Category Header Banner if Group by Category is enabled */}
                    {groupByCategory && page.category && (
                      <div className="flex items-center justify-between border-b-2 border-slate-900 pb-1.5 mb-2 mt-1 shrink-0 print-category-header">
                        <div className="flex items-center gap-2">
                          <span className="w-2.5 h-2.5 rounded-full bg-[#C7F33C] ring-2 ring-slate-900 shrink-0" />
                          <h3 className="text-xs sm:text-sm font-black uppercase tracking-wider text-slate-900">
                            {page.category}
                          </h3>
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 border border-slate-200 uppercase tracking-wider">
                            {page.categoryTotalCount} {page.categoryTotalCount === 1 ? "Product" : "Products"}
                          </span>
                          {(page.categoryTotalPages || 0) > 1 && (
                            <span className="text-[9.5px] font-semibold text-slate-400">
                              (Part {(page.categoryPageIdx || 0) + 1} of {page.categoryTotalPages})
                            </span>
                          )}
                        </div>
                      </div>
                    )}

                    {/* 2x2 Grid Items */}
                    <div className="print-grid-layout grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-7 flex-1 my-2">
                      {page.items.map(({ sp, dp }) => {
                        const { primaryVariant, formulaCount, formulaNames } =
                          resolveCatalogPrintProductVariants(sp, dp);

                        const grossWeight =
                          primaryVariant?.cartonGrossWeight ??
                          dp?.cartonGrossWeight ??
                          dp?.variants?.[0]?.cartonGrossWeight ??
                          sp.cartonGrossWeight ??
                          sp.minGrossWeight ??
                          null;
                        const dimension = dp?.cartonDimension || sp.cartonDimension;
                        const cartonQty = dp?.cartonQuantity || sp.cartonQuantity;
                        const numericCbm =
                          typeof (dp?.cbm || sp.cbm) === "number"
                            ? Number(dp?.cbm || sp.cbm)
                            : parseFloat((dp?.cbm || sp.cbm) as unknown as string) || 0;
                        const cartons20ft = numericCbm > 0 ? Math.floor(28 / numericCbm) : 0;
                        const cartons40ft = numericCbm > 0 ? Math.floor(58 / numericCbm) : 0;

                        const primaryVarId = primaryVariant?.id || "default";
                        const vOverride = manualOverrides[sp.id]?.[primaryVarId];

                        const baseExportPrice =
                          pricingMode === "manual" && vOverride?.exportPrice !== undefined
                            ? vOverride.exportPrice
                            : primaryVariant?.price || sp.minPrice;

                        const tiers: PriceStepTier[] = primaryVariant
                          ? parsePriceConditions(primaryVariant.priceCondition)
                          : [];
                        const displayedTiers =
                          maxSteps === "all"
                            ? tiers
                            : tiers.slice(0, typeof maxSteps === "number" ? maxSteps : 1);

                        const { displayPrice: finalExportPrice, targetStepIdx } = getEffectivePrice({
                          baseExportPrice,
                          tiers,
                          showOnlyStep,
                          pricingMode,
                          vOverride,
                        });

                        const isBestSelling = (sp.starRating || dp?.starRating || 0) > 0;

                        return (
                          <div key={sp.id} className="flex flex-col group self-start w-full">
                            <div>
                              {/* Square Image Box strictly 1:1 */}
                              {showImage && (
                                <div
                                  className="relative w-full aspect-square bg-[#F8F9FA] rounded-2xl overflow-hidden border border-slate-200/80 shrink-0 self-start"
                                  style={{ width: "100%", aspectRatio: "1 / 1", height: "auto" }}
                                >
                                  <CatalogProductImage
                                    src={sp.primaryImageUrl}
                                    size={500}
                                    crop="fit"
                                    className="w-full h-full object-contain aspect-square transition-transform duration-300 group-hover:scale-105"
                                    iconSize="w-12 h-12"
                                  />

                                  {/* Badges on Image */}
                                  {showType && sp.category && (
                                    <span className="absolute top-2.5 left-2.5 px-2.5 py-0.5 rounded-full bg-white/95 text-[9px] font-bold text-slate-800 uppercase tracking-wider border border-slate-200 shadow-2xs">
                                      {sp.category}
                                    </span>
                                  )}
                                  {showTopSell && isBestSelling && (
                                    <span className="absolute top-2.5 right-2.5 px-2.5 py-0.5 rounded-full bg-[#C7F33C] text-[9px] font-bold border border-black text-black uppercase tracking-wider shadow-2xs flex items-center gap-1">
                                      <Flame className="w-2.5 h-2.5 fill-black text-black" />
                                      Top Sell
                                    </span>
                                  )}
                                </div>
                              )}

                              {/* Product Title */}
                              <h4
                                className="text-xs font-bold uppercase tracking-wider text-slate-800 mt-2 line-clamp-2 leading-snug"
                                title={sp.name}
                              >
                                {sp.name}
                              </h4>

                              {/* Divider Line */}
                              <div className="border-b border-slate-300/80 w-full my-1.5" />

                              {/* Specifications & Price Row */}
                              <div className="flex items-start justify-between gap-3">
                                {/* Left: Metadata specifications */}
                                <div className="flex-1 min-w-0 space-y-1 text-[10px] leading-snug">
                                  {showFormulas && formulaNames && (
                                    <div
                                      className="line-clamp-2 text-[10px] leading-snug break-words"
                                      title={formulaNames}
                                    >
                                      <span className="font-semibold text-slate-700">
                                        {formulaCount} {formulaCount === 1 ? "Formula:" : "Formulas:"}
                                      </span>{" "}
                                      <span className="text-slate-600 font-normal">
                                        {formulaNames}
                                      </span>
                                    </div>
                                  )}

                                  {(showCartonQuantity || showCartonGrossWeight) && (
                                    <div className="flex items-center flex-wrap gap-x-2 gap-y-0.5 text-[10px] leading-snug">
                                      {showCartonQuantity && (
                                        <span className="inline-flex items-center gap-1">
                                          <Package className="w-3 h-3 text-slate-400 shrink-0" />
                                          <span className="font-semibold text-slate-800">
                                            {cartonQty ? `${cartonQty} pcs/ctn` : "—"}
                                          </span>
                                        </span>
                                      )}
                                      {showCartonQuantity && showCartonGrossWeight && (
                                        <span className="text-slate-300 font-normal select-none">·</span>
                                      )}
                                      {showCartonGrossWeight && (
                                        <span className="inline-flex items-center gap-1">
                                          <span className="text-slate-500 font-medium">GW:</span>
                                          <span className="font-semibold text-slate-800">
                                            {grossWeight ? `${Number(grossWeight.toFixed(2))} kg` : "—"}
                                          </span>
                                        </span>
                                      )}
                                    </div>
                                  )}

                                  {(showCartonDimension || showHsCode) && (
                                    <div className="flex items-center flex-wrap gap-x-2 gap-y-0.5 text-[10px] leading-snug">
                                      {showCartonDimension && (
                                        <span className="inline-flex items-center gap-1">
                                          <span className="text-slate-500 font-medium">Dim:</span>
                                          <span className="font-semibold text-slate-800">{formatDimension(dimension)}</span>
                                        </span>
                                      )}
                                      {showCartonDimension && showHsCode && (
                                        <span className="text-slate-300 font-normal select-none">·</span>
                                      )}
                                      {showHsCode && (
                                        <span className="inline-flex items-center gap-1">
                                          <span className="text-slate-500 font-medium">HS:</span>
                                          <span className="font-semibold text-slate-800">{sp.hsCode || dp?.hsCode || "—"}</span>
                                        </span>
                                      )}
                                    </div>
                                  )}

                                  {/* Container 20ft / 40ft with units */}
                                  {showCbmContainer && numericCbm > 0 && (
                                    <div className="flex items-center flex-wrap gap-x-2 gap-y-0.5 text-[10px] leading-snug">
                                      <span className="inline-flex items-center gap-1">
                                        <span className="text-slate-400">🚢</span>
                                        <span className="text-slate-500 font-medium">20ft:</span>
                                        <span className="font-semibold text-slate-800">{cartons20ft.toLocaleString()} ctn</span>
                                      </span>
                                      <span className="text-slate-300 font-normal select-none">·</span>
                                      <span className="inline-flex items-center gap-1">
                                        <span className="text-slate-500 font-medium">40ft:</span>
                                        <span className="font-semibold text-slate-800">{cartons40ft.toLocaleString()} ctn</span>
                                      </span>
                                    </div>
                                  )}

                                  {/* Exclusive Distributor: Show 5% Support Badge */}
                                  {showExclusiveDistributor && (
                                    <div className="pt-0.5 flex items-center">
                                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-sky-800 text-[9.5px] font-bold tracking-tight">
                                        <span className="w-1.5 h-1.5 rounded-full bg-sky-800 shrink-0" />
                                        5% Distribution Support
                                      </span>
                                    </div>
                                  )}
                                </div>

                                {/* Right: Price Display (Seamless Manual Inline Editing) */}
                                {(showExportPrice || (showStepPrice && showOnlyStep !== null)) && (
                                  <div className="shrink-0 text-right flex flex-col items-end">
                                    <div className="flex flex-col items-end">
                                      <div className="flex items-baseline gap-0.5">
                                        {pricingMode === "manual" ? (
                                          <input
                                            type="number"
                                            step="0.01"
                                            value={finalExportPrice || ""}
                                            onChange={(e) => {
                                              const val = parseFloat(e.target.value) || 0;
                                              if (showOnlyStep !== null && targetStepIdx >= 0) {
                                                updateManualStepPrice(sp.id, primaryVarId, targetStepIdx, val);
                                              } else {
                                                updateManualPrice(sp.id, primaryVarId, "exportPrice", val);
                                              }
                                            }}
                                            style={{
                                              width: `${Math.max(String(finalExportPrice || "").length, 1.8)}ch`,
                                              fieldSizing: "content",
                                            }}
                                            className="print-manual-input text-right text-lg sm:text-xl font-black text-slate-900 tracking-tight leading-none bg-transparent border-0 outline-none p-0 hover:bg-slate-100/80 focus:bg-slate-100/90 rounded transition-colors cursor-text"
                                            title="Click to edit quotation price"
                                          />
                                        ) : (
                                          <span className="text-lg sm:text-xl font-black text-slate-900 tracking-tight leading-none">
                                            {fmt(finalExportPrice)}
                                          </span>
                                        )}
                                        <span className="text-lg sm:text-xl font-black text-slate-900 tracking-tight leading-none">
                                          ฿
                                        </span>
                                      </div>
                                      <div className="text-[8px] text-slate-500 font-medium text-right mt-0.5 uppercase tracking-wide">
                                        Ex-Factory · THB
                                      </div>
                                    </div>

                                    {/* Dedicated Step Price Volume Tiers */}
                                    {showStepPrice && showOnlyStep === null && (
                                      <div className="mt-0.5 flex flex-col items-end gap-1">
                                        {displayedTiers.length > 0 ? (
                                          displayedTiers.map((t, idx) => {
                                            const autoTierPrice = calculateTierPrice(
                                              baseExportPrice,
                                              t.discountPercent
                                            );
                                            const tierPrice =
                                              pricingMode === "manual" &&
                                              vOverride?.stepPrices?.[idx] !== undefined
                                                ? vOverride.stepPrices[idx]
                                                : autoTierPrice;

                                            const rangeText = t.maxQuantity
                                              ? `${t.minQuantity}-${t.maxQuantity} ctns:`
                                              : `${t.minQuantity}+ ctns:`;

                                            return (
                                              <span
                                                key={idx}
                                                className="inline-flex items-center gap-1 px-1.5 rounded bg-sky-50/90 text-sky-900 text-[8.5px] font-medium border border-sky-200/80 whitespace-nowrap"
                                              >
                                                <span className="text-sky-600 font-normal">{rangeText}</span>
                                                {pricingMode === "manual" ? (
                                                  <input
                                                    type="number"
                                                    step="0.01"
                                                    value={tierPrice || ""}
                                                    onChange={(e) =>
                                                      updateManualStepPrice(
                                                        sp.id,
                                                        primaryVarId,
                                                        idx,
                                                        parseFloat(e.target.value) || 0
                                                      )
                                                    }
                                                    style={{
                                                      width: `${Math.max(String(tierPrice || "").length, 1.8)}ch`,
                                                      fieldSizing: "content",
                                                    }}
                                                    className="print-manual-input text-right text-[8.5px] font-bold text-sky-950 bg-transparent border-0 outline-none p-0 hover:bg-sky-100/60 focus:bg-sky-100/80 rounded transition-colors cursor-text"
                                                    title="Click to edit tier price"
                                                  />
                                                ) : (
                                                  <strong className="text-sky-950 font-bold">
                                                    {fmt(tierPrice)}
                                                  </strong>
                                                )}
                                                <span className="text-sky-950 font-bold">฿</span>
                                              </span>
                                            );
                                          })
                                        ) : (
                                          <span className="text-[8.5px] text-slate-400 italic">
                                            Single Tier
                                          </span>
                                        )}
                                      </div>
                                    )}
                                  </div>
                                )}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {/* Page Footer */}
                    {showDocFooter && (
                      <div className="pt-2 mt-auto border-t border-slate-200/80 flex items-center justify-between text-[9px] text-slate-400">
                        <span>* Preliminary quotation &amp; specifications for commercial discussion. Subject to final agreement.</span>
                        <span className="shrink-0 text-right font-medium">
                          Date: {new Date().toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" })} · Valid: 30 days from document date · Page {pageIdx + 1} of {catalogPages.length}
                        </span>
                      </div>
                    )}
                  </div>
                ))
              ) : (
                /* LIST ROWS VIEW */
                <div className="catalog-list-sheet w-full max-w-4xl bg-white text-slate-900 rounded-2xl p-5 sm:p-7 space-y-4 border border-slate-200">
                  {/* Document Header */}
                  {showDocHeader && (
                    <SBHeader documentTitle="Commercial Product Catalog" />
                  )}

                  {/* List Rows */}
                  <div className="space-y-6">
                    {listSections.map((section, sIdx) => (
                      <div key={section.category || sIdx} className="print-category-group space-y-2.5">
                        {/* Category Section Header when groupByCategory is ON */}
                        {groupByCategory && section.category && (
                          <div className="flex items-center justify-between pb-1.5 pt-3 first:pt-0 border-b-2 border-slate-900 print-category-header">
                            <div className="flex items-center gap-2">
                              <span className="w-2.5 h-2.5 rounded-full bg-[#C7F33C] ring-2 ring-slate-900 shrink-0" />
                              <h3 className="text-xs sm:text-sm font-black uppercase tracking-wider text-slate-900">
                                {section.category}
                              </h3>
                            </div>
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 border border-slate-200 uppercase tracking-wider">
                              {section.items.length} {section.items.length === 1 ? "Product" : "Products"}
                            </span>
                          </div>
                        )}

                        <div className="print-list-layout flex flex-col">
                          {section.items.map(({ sp, dp }) => {
                      const { primaryVariant, formulaCount, formulaNames } =
                        resolveCatalogPrintProductVariants(sp, dp);

                      const grossWeight =
                        primaryVariant?.cartonGrossWeight ??
                        dp?.cartonGrossWeight ??
                        dp?.variants?.[0]?.cartonGrossWeight ??
                        sp.cartonGrossWeight ??
                        sp.minGrossWeight ??
                        null;
                      const dimension = dp?.cartonDimension || sp.cartonDimension;
                      const cartonQty = dp?.cartonQuantity || sp.cartonQuantity;
                      const numericCbm =
                        typeof (dp?.cbm || sp.cbm) === "number"
                          ? Number(dp?.cbm || sp.cbm)
                          : parseFloat((dp?.cbm || sp.cbm) as unknown as string) || 0;
                      const cartons20ft = numericCbm > 0 ? Math.floor(28 / numericCbm) : 0;
                      const cartons40ft = numericCbm > 0 ? Math.floor(58 / numericCbm) : 0;

                      const primaryVarId = primaryVariant?.id || "default";
                      const vOverride = manualOverrides[sp.id]?.[primaryVarId];

                      const baseExportPrice =
                        pricingMode === "manual" && vOverride?.exportPrice !== undefined
                          ? vOverride.exportPrice
                          : primaryVariant?.price || sp.minPrice;

                      const tiers: PriceStepTier[] = primaryVariant
                        ? parsePriceConditions(primaryVariant.priceCondition)
                        : [];
                      const displayedTiers =
                        maxSteps === "all"
                          ? tiers
                          : tiers.slice(0, typeof maxSteps === "number" ? maxSteps : 1);

                      const { displayPrice: finalExportPrice, targetStepIdx } = getEffectivePrice({
                        baseExportPrice,
                        tiers,
                        showOnlyStep,
                        pricingMode,
                        vOverride,
                      });

                      const isBestSelling = (sp.starRating || dp?.starRating || 0) > 0;

                      return (
                        <div
                          key={sp.id}
                          className="print-list-card print-product-card bg-white text-slate-900 border-b border-slate-200 overflow-hidden flex items-stretch"
                        >
                          {/* Left: Product Image filling full height */}
                          {showImage && (
                            <div className="w-24 sm:w-28 self-stretch shrink-0 bg-[#F8F9FA] flex items-center justify-center border-r border-slate-100 overflow-hidden relative">
                              <CatalogProductImage
                                src={sp.primaryImageUrl}
                                size={300}
                                crop="fill"
                                className="w-full h-full object-cover"
                                iconSize="w-8 h-8"
                              />
                              {showTopSell && isBestSelling && (
                                <span className="absolute top-1.5 px-1.5 py-0.5 rounded-full bg-[#C7F33C] text-[8px] font-bold text-black uppercase tracking-wider shadow-2xs flex items-center gap-0.5 z-10">
                                  <Flame className="w-2.5 h-2.5 fill-black text-black" />
                                  Top Sell
                                </span>
                              )}
                            </div>
                          )}

                          {/* Center: Information & Bullet List */}
                          <div className="flex-1 min-w-0 p-2.5 sm:p-3 flex flex-col justify-center">
                            {/* Product Name */}
                            <div className="flex items-center gap-1.5 mb-1 flex-wrap">
                              <h4
                                className="text-xs font-bold text-slate-900 leading-snug"
                                title={sp.name}
                              >
                                {sp.name}
                              </h4>
                              {!showImage && showTopSell && isBestSelling && (
                                <span className="inline-flex items-center gap-1 px-1 rounded-full bg-[#C7F33C] border border-black text-[8.5px] font-bold text-black uppercase tracking-wider shadow-2xs">
                                  <Flame className="w-2.5 h-2.5 fill-black text-black" />
                                  Top Sell
                                </span>
                              )}
                            </div>

                            {/* Bullets List */}
                            <div className="text-[11px] leading-tight text-slate-600">
                              {/* 🔘 Type */}
                              {showType && (
                                <div className="flex items-start">
                                  <BulletIcon />
                                  <span>
                                    <span className="text-slate-600">Type: </span>
                                    <span className="text-slate-700">{sp.category || "—"}</span>
                                  </span>
                                </div>
                              )}

                              {/* 🔘 Formula Count & List */}
                              {showFormulas && formulaNames && (
                                <div className="flex items-start">
                                  <BulletIcon />
                                  <span>
                                    <strong className="font-bold text-slate-800">
                                      {formulaCount} {formulaCount === 1 ? "Formula:" : "Formulas:"}
                                    </strong>{" "}
                                    <span className="text-slate-600">{formulaNames}</span>
                                  </span>
                                </div>
                              )}

                              {/* 🔘 HS-Code */}
                              {showHsCode && (
                                <div className="flex items-start">
                                  <BulletIcon />
                                  <span>
                                    <span className="text-slate-600">HS-Code: </span>
                                    <span className="text-slate-700">{sp.hsCode || dp?.hsCode || "—"}</span>
                                  </span>
                                </div>
                              )}

                              {/* 🔘 Carton Gross Weight */}
                              {showCartonGrossWeight && (
                                <div className="flex items-start">
                                  <BulletIcon />
                                  <span>
                                    <span className="text-slate-600">Carton Gross Weight: </span>
                                    <span className="text-slate-700">
                                      {grossWeight ? `${Number(grossWeight.toFixed(2))} kg` : "—"}
                                    </span>
                                  </span>
                                </div>
                              )}

                              {/* 🔘 Carton Dimension with cm */}
                              {showCartonDimension && (
                                <div className="flex items-start">
                                  <BulletIcon />
                                  <span>
                                    <span className="text-slate-600">Carton Dimension: </span>
                                    <span className="text-slate-700">{formatDimension(dimension)}</span>
                                  </span>
                                </div>
                              )}

                              {/* 🔘 Carton Quantity */}
                              {showCartonQuantity && (
                                <div className="flex items-start">
                                  <BulletIcon />
                                  <span>
                                    <span className="text-slate-600">Carton Quantity: </span>
                                    <span className="text-slate-700">
                                      {cartonQty ? `${cartonQty} pcs` : "—"}
                                    </span>
                                  </span>
                                </div>
                              )}

                              {/* 🔘 Container Capacity (both 20ft & 40ft with units) */}
                              {showCbmContainer && numericCbm > 0 && (
                                <div className="flex items-start">
                                  <BulletIcon />
                                  <span>
                                    <span className="text-slate-600">Container Capacity: </span>
                                    <span className="text-slate-700 font-medium">
                                      20ft: {cartons20ft.toLocaleString()} ctn · 40ft: {cartons40ft.toLocaleString()} ctn
                                    </span>
                                  </span>
                                </div>
                              )}
                            </div>
                          </div>

                          {/* Right: Quotation Price Column (Seamless Manual Inline Editing) */}
                          <div className="print-price-panel w-44 sm:w-48 shrink-0 bg-[#F8FAFC] p-2.5 sm:p-3 flex flex-col justify-start">
                            {(showExportPrice || (showStepPrice && showOnlyStep !== null)) && (
                              <div className="flex flex-col items-end text-right">
                                <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider">
                                  Quotation Price
                                </span>

                                <div className="flex flex-col items-end">
                                  <div className="flex items-baseline gap-0.5 mt-0.5">
                                    {pricingMode === "manual" ? (
                                      <input
                                        type="number"
                                        step="0.01"
                                        value={finalExportPrice || ""}
                                        onChange={(e) => {
                                          const val = parseFloat(e.target.value) || 0;
                                          if (showOnlyStep !== null && targetStepIdx >= 0) {
                                            updateManualStepPrice(sp.id, primaryVarId, targetStepIdx, val);
                                          } else {
                                            updateManualPrice(sp.id, primaryVarId, "exportPrice", val);
                                          }
                                        }}
                                        style={{
                                          width: `${Math.max(String(finalExportPrice || "").length, 1.8)}ch`,
                                          fieldSizing: "content",
                                        }}
                                        className="print-manual-input text-right text-base sm:text-lg font-bold text-slate-900 tracking-tight bg-transparent border-0 outline-none p-0 hover:bg-slate-100/80 focus:bg-slate-100/90 rounded transition-colors cursor-text"
                                        title="Click to edit quotation price"
                                      />
                                    ) : (
                                      <span className="text-base sm:text-lg font-bold text-slate-900 tracking-tight">
                                        {fmt(finalExportPrice)}
                                      </span>
                                    )}
                                    <span className="text-base sm:text-lg font-bold text-slate-900 tracking-tight">
                                      ฿
                                    </span>
                                    <span className="text-[10px] text-slate-500 font-medium">/pc</span>
                                  </div>
                                  <div className="text-[8px] text-slate-400 font-medium uppercase tracking-wide">
                                    Ex-Factory · THB
                                  </div>
                                </div>
                              </div>
                            )}

                            {/* Step Price Schedule */}
                            {showStepPrice && showOnlyStep === null && displayedTiers.length > 0 && (
                              <div className="mt-2 pt-2 border-t border-slate-200/90 w-full space-y-1">
                                <div className="flex items-center justify-between text-[9px] uppercase font-bold text-sky-800 tracking-wider">
                                  <span>Step Tier</span>
                                  <span>Rate / pc</span>
                                </div>
                                <div>
                                  {displayedTiers.map((tier, idx) => {
                                    const autoTierPrice = calculateTierPrice(
                                      baseExportPrice,
                                      tier.discountPercent
                                    );
                                    const tierPrice =
                                      pricingMode === "manual" &&
                                      vOverride?.stepPrices?.[idx] !== undefined
                                        ? vOverride.stepPrices[idx]
                                        : autoTierPrice;

                                    return (
                                      <div
                                        key={idx}
                                        className="text-[10.5px] flex items-center justify-between w-full rounded px-1 -mx-1"
                                      >
                                        <span className="text-sky-800 font-medium">
                                          {tier.maxQuantity
                                            ? `${tier.minQuantity} - ${tier.maxQuantity}`
                                            : `${tier.minQuantity}+`}{" "}
                                          ctns
                                        </span>
                                        <div className="flex items-center gap-0.5">
                                          {pricingMode === "manual" ? (
                                            <input
                                              type="number"
                                              step="0.01"
                                              value={tierPrice || ""}
                                              onChange={(e) =>
                                                updateManualStepPrice(
                                                  sp.id,
                                                  primaryVarId,
                                                  idx,
                                                  parseFloat(e.target.value) || 0
                                                )
                                              }
                                              style={{
                                                width: `${Math.max(String(tierPrice || "").length, 1.8)}ch`,
                                                fieldSizing: "content",
                                              }}
                                              className="print-manual-input text-right text-[10.5px] font-semibold text-sky-700 bg-transparent border-0 outline-none p-0 hover:bg-sky-50 focus:bg-sky-50 rounded transition-colors cursor-text"
                                              title="Click to edit step price"
                                            />
                                          ) : (
                                            <span className="font-semibold text-sky-700">
                                              {fmt(tierPrice)}
                                            </span>
                                          )}
                                          <span className="text-[10.5px] font-semibold text-sky-700">฿</span>
                                        </div>
                                      </div>
                                    );
                                  })}
                                </div>
                              </div>
                            )}

                            {/* Exclusive Distributor: Show 5% Support Badge */}
                            {showExclusiveDistributor && (
                              <div className="mt-2 pt-2 border-t border-slate-200/90 w-full flex items-end justify-end">
                                <span className="inline-flex items-center gap-1 py-0.5 rounded text-sky-800 text-[10px] font-bold tracking-tight">
                                  <span className="w-1.5 h-1.5 rounded-full bg-sky-800 shrink-0" />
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

                  {/* Document Footer */}
                  {showDocFooter && (
                    <div className="pt-2.5 mt-4 border-t border-slate-200 flex flex-col sm:flex-row items-center justify-between text-[9.5px] text-slate-500 gap-1.5">
                      <div>
                        * Preliminary price quotation &amp; commercial specifications for business discussion. Subject to final agreement.
                      </div>
                      <div className="text-slate-400 font-medium shrink-0">
                        Date: {new Date().toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" })} · Valid: 30 days from document date · {sortedProducts.length} Items · SB Interlab Co., Ltd.
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>,
  document.body
  );
}
