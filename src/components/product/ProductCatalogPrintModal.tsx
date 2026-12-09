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
  Plus,
  Minus,
  Link2,
  ExternalLink,
} from "lucide-react";
import {
  DEFAULT_USD_THB_RATE,
  ProductListItemDTO,
  ProductOverviewDTO,
  parsePriceConditions,
  PriceStepTier,
  resolveCatalogPrintProductVariants,
} from "@/lib/product/product-dto";
import {
  CatalogManualOverridesByCurrency,
  createEmptyCatalogManualOverrides,
  formatCatalogCsvTierPrice,
  formatCatalogPriceNumber,
  resolveCatalogVariantPricing,
} from "@/lib/product/catalog-pricing";
import {
  ProductCatalogHistoryDetailDTO,
  ProductCatalogHistoryListItemDTO,
  ProductCatalogOptionsSnapshot,
  buildCatalogHistoryItemsSnapshot,
  buildDefaultCatalogSaveName,
  exportSavedCatalogHistoryCsv,
  formatCatalogHistoryDateTime,
  sanitizeCatalogFileName,
} from "@/lib/product/catalog-history-dto";
import {
  createProductCatalogHistory,
  deleteProductCatalogHistory,
  getCatalogRestorePayload,
  getProductCatalogHistories,
  getProductCatalogHistoryById,
  updateProductCatalogHistory,
} from "@/lib/actions/catalog-history";
import {
  getBatchProductOverviews,
  getLiveUsdThbRate,
  getProductsWithFilters,
} from "@/lib/actions/product";
import {
  QuotationCurrency,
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
} from "@/lib/actions/quotation";
import {
  buildFormalDocumentDataFromDetail,
  exportHistoryQuotationCsv,
} from "@/lib/quotation/quotation-history-tree";
import { getOptimizedCloudinaryUrl } from "@/lib/utils";
import { SBHeader } from "@/components/common/SBHeader";
import { CurrencyFxSelector } from "@/components/common/CurrencyFxSelector";
import { QuotationFormalDocument } from "@/components/quotation/QuotationFormalDocument";
import { QuotationSidebarControls } from "@/components/quotation/QuotationSidebarControls";
import { QuotationFgProductPicker } from "@/components/quotation/QuotationFgProductPicker";
import { QuotationAiQuickQuoteModal } from "@/components/quotation/QuotationAiQuickQuoteModal";
import { QuotationHistorySidebar } from "@/components/quotation/QuotationHistorySidebar";
import { QuotationHistoryActionBar } from "@/components/quotation/QuotationHistoryActionBar";
import { CatalogHistorySidebar } from "./CatalogHistorySidebar";
import { CatalogHistoryActionBar } from "./CatalogHistoryActionBar";
import { CatalogSaveModal } from "./CatalogSaveModal";
import { CatalogHistoryDocumentPreview } from "./CatalogHistoryDocumentPreview";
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

// Concentric SB Interlab teal bullet matching QuotationFormalDocument (SBGreenBullet)
const BulletIcon = () => (
  <span className="inline-flex items-center justify-center w-2.5 h-2.5 shrink-0 text-[#008C7F] mr-1 mt-[2px]">
    <svg className="w-2 h-2" viewBox="0 0 16 16" fill="currentColor">
      <circle cx="8" cy="8" r="6.2" fill="none" stroke="currentColor" strokeWidth="1.6" />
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

const resolveCatalogProductUrl = (websiteUrl?: string | null): string | null => {
  if (!websiteUrl) return null;
  const cleaned = websiteUrl.replace(/(?:^|#|\?)gw=\d+(?:\.\d+)?/gi, "").trim();
  if (!cleaned) return null;
  if (/^https?:\/\//i.test(cleaned)) return cleaned;
  if (/^www\./i.test(cleaned)) return `https://${cleaned}`;
  return null;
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

  // Editable Catalog product list (initialized from caller's selectedProducts; supports +/- add/remove)
  const [catalogProducts, setCatalogProducts] = useState<ProductListItemDTO[]>(
    () => selectedProducts
  );
  const [hasCustomizedCatalog, setHasCustomizedCatalog] = useState(false);
  const [fetchedMasterProducts, setFetchedMasterProducts] = useState<ProductListItemDTO[]>([]);
  const [isLoadingMasterProducts, setIsLoadingMasterProducts] = useState(false);
  const [isCatalogPickerOpen, setIsCatalogPickerOpen] = useState(false);
  const masterFetchPromiseRef = useRef<Promise<ProductListItemDTO[]> | null>(null);
  const hasLoadedFullMasterRef = useRef(false);

  const selectedPropIdsKey = useMemo(
    () => selectedProducts.map((p) => p.id).join(","),
    [selectedProducts]
  );
  const selectedProductsPropRef = useRef(selectedProducts);
  selectedProductsPropRef.current = selectedProducts;

  useEffect(() => {
    if (hasCustomizedCatalog) return;
    const incoming = selectedProductsPropRef.current;
    if (incoming.length === 0) return;
    setCatalogProducts((prev) => {
      if (
        prev.length === incoming.length &&
        prev.every((item, idx) => item.id === incoming[idx]?.id)
      ) {
        return prev;
      }
      return incoming;
    });
  }, [selectedPropIdsKey, hasCustomizedCatalog]);

  const effectiveSelectedProducts = catalogProducts;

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
  const [catalogSubTab, setCatalogSubTab] = useState<"builder" | "history">("builder");
  const [isAiQuickQuoteOpen, setIsAiQuickQuoteOpen] = useState<boolean>(
    Boolean(initialOpenAiQuickQuote)
  );

  // On-demand Catalog History explorer & Save state (only fetched when Catalog History tab opens)
  const [catalogHistoryList, setCatalogHistoryList] = useState<
    ProductCatalogHistoryListItemDTO[]
  >([]);
  const [catalogHistoryLoaded, setCatalogHistoryLoaded] = useState(false);
  const [isLoadingCatalogHistory, setIsLoadingCatalogHistory] = useState(false);
  const [isRefreshingCatalogHistory, setIsRefreshingCatalogHistory] = useState(false);
  const [catalogHistoryError, setCatalogHistoryError] = useState<string | null>(null);
  const [selectedCatalogHistoryId, setSelectedCatalogHistoryId] = useState<string | null>(
    null
  );
  const [selectedCatalogHistoryDetail, setSelectedCatalogHistoryDetail] =
    useState<ProductCatalogHistoryDetailDTO | null>(null);
  const [loadingCatalogHistoryDetailId, setLoadingCatalogHistoryDetailId] = useState<
    string | null
  >(null);
  const [isRestoringCatalogHistory, setIsRestoringCatalogHistory] = useState(false);
  const [isDeletingCatalogHistory, setIsDeletingCatalogHistory] = useState(false);
  const catalogHistoryDetailCacheRef = useRef<Map<string, ProductCatalogHistoryDetailDTO>>(
    new Map()
  );
  const [editingCatalog, setEditingCatalog] = useState<{ id: string; name: string } | null>(
    null
  );
  const [duplicateCatalogNameHint, setDuplicateCatalogNameHint] = useState<string | null>(
    null
  );
  const [lastSavedCatalog, setLastSavedCatalog] =
    useState<ProductCatalogHistoryDetailDTO | null>(null);
  const [catalogRestoreWarning, setCatalogRestoreWarning] = useState<string | null>(null);
  const [isSaveCatalogModalOpen, setIsSaveCatalogModalOpen] = useState(false);
  const [saveCatalogInitialName, setSaveCatalogInitialName] = useState("");
  const [isSavingCatalog, setIsSavingCatalog] = useState(false);
  const [saveCatalogError, setSaveCatalogError] = useState<string | null>(null);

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
  const [showClickImageLink, setShowClickImageLink] = useState(true);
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

  // Currency & FX Rate (Catalog mode — mirrors Quotation THB/USD & live FX Rate behavior)
  const [catalogCurrency, setCatalogCurrency] = useState<QuotationCurrency>("THB");
  const [catalogExchangeRate, setCatalogExchangeRate] = useState<number>(DEFAULT_USD_THB_RATE);
  const catalogFxFetchedRef = useRef(false);
  const catalogFxEditedRef = useRef(false);

  const handleChangeCatalogExchangeRate = useCallback((rate: number) => {
    catalogFxEditedRef.current = true;
    setCatalogExchangeRate(rate);
  }, []);

  // Fetch live USD/THB rate on demand when switching Catalog to USD (same pattern as Quotation)
  useEffect(() => {
    if (
      !isOpen ||
      docMode !== "catalog" ||
      catalogCurrency !== "USD" ||
      catalogFxFetchedRef.current
    ) {
      return;
    }
    catalogFxFetchedRef.current = true;
    let mounted = true;
    getLiveUsdThbRate()
      .then((rate) => {
        if (mounted && rate && rate > 0 && !catalogFxEditedRef.current) {
          setCatalogExchangeRate(rate);
        }
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, [isOpen, docMode, catalogCurrency]);

  // Pricing Mode: Auto vs Manual Overrides (Catalog mode, scoped per currency)
  const [pricingMode, setPricingMode] = useState<"auto" | "manual">("auto");
  const [manualOverridesByCurrency, setManualOverridesByCurrency] =
    useState<CatalogManualOverridesByCurrency>(() => createEmptyCatalogManualOverrides());
  const activeManualOverrides = manualOverridesByCurrency[catalogCurrency];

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
      setSelectedHistoryDetail((cur) => (cur && cur.id === saved.id ? saved : cur));
      onQuotationSaved?.(saved);
    },
    [onQuotationSaved]
  );

  // Formal Quotation / Invoice / Packing List Composer (isolated feature hook)
  // IMPORTANT: Pass the caller's `selectedProducts` prop (NOT `effectiveSelectedProducts` /
  // `dynamicCatalogProducts`), otherwise Catalog fallback items feed back into `availableFgProducts`
  // and trigger a circular setState loop when toggling between Catalog and Quotation.
  const quotationComposer = useFormalQuotationComposer({
    isActive: isOpen && docMode === "quotation",
    selectedProducts,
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

  // StrictMode-safe lazy loader for the FULL unfiltered Master FG catalog (both ON & OFF),
  // independent of whatever status tab or filters were applied on the /product table.
  const ensureMasterCatalogProducts = useCallback(async (): Promise<ProductListItemDTO[]> => {
    if (hasLoadedFullMasterRef.current && fetchedMasterProducts.length > 0) {
      return fetchedMasterProducts;
    }
    if (masterFetchPromiseRef.current) return masterFetchPromiseRef.current;

    setIsLoadingMasterProducts(true);
    const promise = getProductsWithFilters({ status: "ALL", pageSize: 1000 })
      .then((res) => {
        const list = res?.products || [];
        hasLoadedFullMasterRef.current = true;
        setFetchedMasterProducts(list);
        return list;
      })
      .catch((err) => {
        console.error("Failed to load full master catalog on demand:", err);
        return [] as ProductListItemDTO[];
      })
      .finally(() => {
        masterFetchPromiseRef.current = null;
        setIsLoadingMasterProducts(false);
      });

    masterFetchPromiseRef.current = promise;
    return promise;
  }, [fetchedMasterProducts]);

  // Pre-warm full Master FG list when Catalog opens with no preselected products
  useEffect(() => {
    if (!isOpen || docMode !== "catalog") return;
    if (!hasLoadedFullMasterRef.current && catalogProducts.length === 0) {
      void ensureMasterCatalogProducts();
    }
  }, [isOpen, docMode, catalogProducts.length, ensureMasterCatalogProducts]);

  // Master product list available inside the Catalog Product Picker (ON + OFF, unfiltered)
  const catalogPickerProducts = useMemo(() => {
    const map = new Map<string, ProductListItemDTO>();
    fetchedMasterProducts.forEach((p) => map.set(p.id, p));
    allProducts.forEach((p) => {
      if (!map.has(p.id)) map.set(p.id, p);
    });
    quotationComposer.availableFgProducts.forEach((p) => {
      if (!map.has(p.id)) map.set(p.id, p);
    });
    catalogProducts.forEach((p) => {
      if (!map.has(p.id)) map.set(p.id, p);
    });
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [allProducts, fetchedMasterProducts, quotationComposer.availableFgProducts, catalogProducts]);

  const availableCatalogProductCount = useMemo(
    () => catalogPickerProducts.filter((p) => p.status !== "UNAVAILABLE").length,
    [catalogPickerProducts]
  );

  const existingCatalogProductIds = useMemo(
    () => new Set(catalogProducts.map((p) => p.id)),
    [catalogProducts]
  );

  // If user switches from Quotation (with FG items) into an uncustomized empty Catalog, sync those FG items once
  useEffect(() => {
    if (!isOpen || docMode !== "catalog" || hasCustomizedCatalog || catalogProducts.length > 0) {
      return;
    }
    const fgIds = Array.from(
      new Set(
        quotationComposer.documentData.rows
          .filter((r) => r.itemType === "PRODUCT" && Boolean(r.productId))
          .map((r) => r.productId as string)
      )
    );
    if (fgIds.length === 0) return;
    const byId = new Map(catalogPickerProducts.map((p) => [p.id, p]));
    const resolved = fgIds
      .map((id) => byId.get(id))
      .filter((p): p is ProductListItemDTO => Boolean(p));
    if (resolved.length > 0) {
      setCatalogProducts(resolved);
    }
  }, [
    isOpen,
    docMode,
    hasCustomizedCatalog,
    catalogProducts.length,
    quotationComposer.documentData.rows,
    catalogPickerProducts,
  ]);

  const handleOpenCatalogPicker = useCallback(() => {
    setIsCatalogPickerOpen(true);
    void ensureMasterCatalogProducts();
  }, [ensureMasterCatalogProducts]);

  const handleLoadAllCatalogProducts = useCallback(async () => {
    const list = hasLoadedFullMasterRef.current
      ? catalogPickerProducts
      : await ensureMasterCatalogProducts();
    const availableOnly = list.filter((p) => p.status !== "UNAVAILABLE");
    if (availableOnly.length > 0) {
      setHasCustomizedCatalog(true);
      setCatalogProducts(availableOnly);
    }
  }, [catalogPickerProducts, ensureMasterCatalogProducts]);

  const handleToggleCatalogProduct = useCallback((product: ProductListItemDTO) => {
    setHasCustomizedCatalog(true);
    setCatalogProducts((prev) => {
      if (prev.some((p) => p.id === product.id)) {
        return prev.filter((p) => p.id !== product.id);
      }
      return [...prev, product];
    });
  }, []);

  const handleAddCatalogProducts = useCallback((productsToAdd: ProductListItemDTO[]) => {
    if (productsToAdd.length === 0) return;
    setHasCustomizedCatalog(true);
    setCatalogProducts((prev) => {
      const existing = new Set(prev.map((p) => p.id));
      const missing = productsToAdd.filter((p) => !existing.has(p.id));
      if (missing.length === 0) return prev;
      return [...prev, ...missing];
    });
  }, []);

  const handleRemoveCatalogProduct = useCallback((productId: string) => {
    setHasCustomizedCatalog(true);
    setCatalogProducts((prev) => prev.filter((p) => p.id !== productId));
  }, []);

  const handleClearCatalogProducts = useCallback(() => {
    setHasCustomizedCatalog(true);
    setCatalogProducts([]);
  }, []);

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

  const handleHistoryOpenInBuilder = useCallback(
    async (
      id: string,
      mode: "edit" | "duplicate",
      overrideDocType?: QuotationDocumentType
    ) => {
      setIsRequotingFromHistory(true);
      setHistoryError(null);
      try {
        const payload = await getRequotePayload(id, overrideDocType, mode);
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
        console.error("Failed to load document into Builder:", err);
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

  // Catalog History handlers (mirrors Quotation History explorer with on-demand loading & session cache)
  const handleSelectCatalogHistory = useCallback(async (id: string) => {
    setSelectedCatalogHistoryId(id);
    setCatalogHistoryError(null);

    const cached = catalogHistoryDetailCacheRef.current.get(id);
    if (cached) {
      setSelectedCatalogHistoryDetail(cached);
      return;
    }

    setLoadingCatalogHistoryDetailId(id);
    try {
      const detail = await getProductCatalogHistoryById(id);
      if (detail) {
        catalogHistoryDetailCacheRef.current.set(detail.id, detail);
        setSelectedCatalogHistoryDetail(detail);
      } else {
        setCatalogHistoryError("Selected catalog snapshot could not be found.");
      }
    } catch (err) {
      console.error("Failed to load catalog history detail:", err);
      setCatalogHistoryError("Failed to load catalog preview.");
    } finally {
      setLoadingCatalogHistoryDetailId((cur) => (cur === id ? null : cur));
    }
  }, []);

  const fetchCatalogHistoryList = useCallback(
    async (opts?: { refresh?: boolean; selectId?: string }) => {
      if (opts?.refresh) {
        setIsRefreshingCatalogHistory(true);
      } else {
        setIsLoadingCatalogHistory(true);
      }
      setCatalogHistoryError(null);
      try {
        const res = await getProductCatalogHistories({ limit: 200 });
        setCatalogHistoryList(res.catalogs);
        setCatalogHistoryLoaded(true);

        const targetId =
          opts?.selectId ||
          (selectedCatalogHistoryId &&
          res.catalogs.some((c) => c.id === selectedCatalogHistoryId)
            ? selectedCatalogHistoryId
            : res.catalogs[0]?.id || null);

        if (targetId) {
          void handleSelectCatalogHistory(targetId);
        } else {
          setSelectedCatalogHistoryId(null);
          setSelectedCatalogHistoryDetail(null);
        }
      } catch (err) {
        console.error("Failed to load catalog history:", err);
        setCatalogHistoryError("Failed to load catalog history.");
      } finally {
        setIsLoadingCatalogHistory(false);
        setIsRefreshingCatalogHistory(false);
      }
    },
    [selectedCatalogHistoryId, handleSelectCatalogHistory]
  );

  const handleOpenCatalogHistoryTab = useCallback(() => {
    setCatalogSubTab("history");
    if (!catalogHistoryLoaded && !isLoadingCatalogHistory) {
      void fetchCatalogHistoryList();
    }
  }, [catalogHistoryLoaded, isLoadingCatalogHistory, fetchCatalogHistoryList]);

  const handleJumpToSavedCatalogHistory = useCallback(
    (savedId: string) => {
      setCatalogSubTab("history");
      if (!catalogHistoryLoaded) {
        void fetchCatalogHistoryList({ selectId: savedId });
      } else {
        void handleSelectCatalogHistory(savedId);
      }
    },
    [catalogHistoryLoaded, fetchCatalogHistoryList, handleSelectCatalogHistory]
  );

  const handleOpenSaveCatalogModal = useCallback(() => {
    if (effectiveSelectedProducts.length === 0) return;
    setSaveCatalogError(null);
    const defaultName =
      editingCatalog?.name ||
      duplicateCatalogNameHint ||
      buildDefaultCatalogSaveName(catalogCurrency);
    setSaveCatalogInitialName(defaultName);
    setIsSaveCatalogModalOpen(true);
  }, [
    effectiveSelectedProducts.length,
    editingCatalog,
    duplicateCatalogNameHint,
    catalogCurrency,
  ]);

  const handleConfirmSaveCatalog = useCallback(
    async ({
      name,
      saveMode,
      andPrint,
    }: {
      name: string;
      saveMode: "create" | "update";
      andPrint: boolean;
    }) => {
      if (effectiveSelectedProducts.length === 0) return;
      setIsSavingCatalog(true);
      setSaveCatalogError(null);

      try {
        const missingIds = effectiveSelectedProducts
          .map((p) => p.id)
          .filter((id) => !detailsCache[id]);
        let mergedDetails = detailsCache;
        if (missingIds.length > 0) {
          const fetched = await getBatchProductOverviews(missingIds);
          if (fetched && fetched.length > 0) {
            mergedDetails = { ...detailsCache };
            for (const dp of fetched) {
              mergedDetails[dp.id] = dp;
            }
            setDetailsCache(mergedDetails);
          }
        }

        const optionsSnapshot: ProductCatalogOptionsSnapshot = {
          layoutMode,
          sortBy,
          groupByCategory,
          showImage,
          showClickImageLink,
          showType,
          showTopSell,
          showFormulas,
          showHsCode,
          showCartonGrossWeight,
          showCartonDimension,
          showCartonQuantity,
          showCbmContainer,
          showExportPrice,
          showStepPrice,
          maxSteps,
          showOnlyStep,
          showExclusiveDistributor,
          showDocHeader,
          showDocFooter,
          pricingMode,
          currency: catalogCurrency,
          exchangeRate: catalogExchangeRate,
        };

        const itemsSnapshot = buildCatalogHistoryItemsSnapshot({
          products: effectiveSelectedProducts,
          detailsCache: mergedDetails,
          options: optionsSnapshot,
          activeManualOverrides,
        });

        const res =
          saveMode === "update" && editingCatalog
            ? await updateProductCatalogHistory(editingCatalog.id, {
                name,
                options: optionsSnapshot,
                items: itemsSnapshot,
                manualOverrides: manualOverridesByCurrency,
              })
            : await createProductCatalogHistory({
                name,
                options: optionsSnapshot,
                items: itemsSnapshot,
                manualOverrides: manualOverridesByCurrency,
              });

        const saved = res.catalog;
        catalogHistoryDetailCacheRef.current.set(saved.id, saved);
        setCatalogHistoryList((prev) => [
          saved,
          ...prev.filter((item) => item.id !== saved.id),
        ]);
        setSelectedCatalogHistoryDetail((cur) =>
          cur && cur.id === saved.id ? saved : cur
        );
        setEditingCatalog({ id: saved.id, name: saved.name });
        setDuplicateCatalogNameHint(null);
        setLastSavedCatalog(saved);
        setIsSaveCatalogModalOpen(false);

        if (andPrint) {
          const prevTitle = document.title;
          document.title = sanitizeCatalogFileName(saved.name);
          requestAnimationFrame(() => {
            requestAnimationFrame(() => {
              window.print();
              setTimeout(() => {
                document.title = prevTitle;
              }, 800);
            });
          });
        }
      } catch (err) {
        console.error("Failed to save product catalog:", err);
        setSaveCatalogError(
          err instanceof Error ? err.message : "Failed to save catalog."
        );
      } finally {
        setIsSavingCatalog(false);
      }
    },
    [
      effectiveSelectedProducts,
      detailsCache,
      layoutMode,
      sortBy,
      groupByCategory,
      showImage,
      showClickImageLink,
      showType,
      showTopSell,
      showFormulas,
      showHsCode,
      showCartonGrossWeight,
      showCartonDimension,
      showCartonQuantity,
      showCbmContainer,
      showExportPrice,
      showStepPrice,
      maxSteps,
      showOnlyStep,
      showExclusiveDistributor,
      showDocHeader,
      showDocFooter,
      pricingMode,
      catalogCurrency,
      catalogExchangeRate,
      activeManualOverrides,
      manualOverridesByCurrency,
      editingCatalog,
    ]
  );

  const handleCatalogHistoryOpenInBuilder = useCallback(
    async (id: string, mode: "edit" | "duplicate") => {
      setIsRestoringCatalogHistory(true);
      setCatalogHistoryError(null);
      setCatalogRestoreWarning(null);
      try {
        const payload = await getCatalogRestorePayload(id);
        if (payload.selectedProducts.length === 0) {
          setCatalogHistoryError(
            "None of the saved products exist in the Master Catalog anymore."
          );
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

        const opts = payload.catalog.optionsSnapshot;
        setHasCustomizedCatalog(true);
        setCatalogProducts(payload.selectedProducts);
        setLayoutMode(opts.layoutMode);
        setSortBy(opts.sortBy);
        setGroupByCategory(opts.groupByCategory);
        setShowImage(opts.showImage);
        setShowClickImageLink(opts.showClickImageLink);
        setShowType(opts.showType);
        setShowTopSell(opts.showTopSell);
        setShowFormulas(opts.showFormulas);
        setShowHsCode(opts.showHsCode);
        setShowCartonGrossWeight(opts.showCartonGrossWeight);
        setShowCartonDimension(opts.showCartonDimension);
        setShowCartonQuantity(opts.showCartonQuantity);
        setShowCbmContainer(opts.showCbmContainer);
        setShowExportPrice(opts.showExportPrice);
        setShowStepPrice(opts.showStepPrice);
        setMaxSteps(opts.maxSteps);
        setShowOnlyStep(opts.showOnlyStep);
        setShowExclusiveDistributor(opts.showExclusiveDistributor);
        setShowDocHeader(opts.showDocHeader);
        setShowDocFooter(opts.showDocFooter);
        setPricingMode(opts.pricingMode);
        setCatalogCurrency(opts.currency);
        catalogFxEditedRef.current = true;
        setCatalogExchangeRate(opts.exchangeRate);
        setManualOverridesByCurrency(payload.catalog.manualOverridesSnapshot);

        if (mode === "edit") {
          setEditingCatalog({ id: payload.catalog.id, name: payload.catalog.name });
          setDuplicateCatalogNameHint(null);
        } else {
          setEditingCatalog(null);
          setDuplicateCatalogNameHint(`${payload.catalog.name} (Copy)`);
        }

        if (payload.missingProductCount > 0) {
          setCatalogRestoreWarning(
            `${payload.missingProductCount} ${
              payload.missingProductCount === 1 ? "product" : "products"
            } from "${payload.catalog.name}" no longer exist in Master Catalog and were skipped.`
          );
        }
        setLastSavedCatalog(null);
        setCatalogSubTab("builder");
      } catch (err) {
        console.error("Failed to open saved catalog in Builder:", err);
        setCatalogHistoryError("Failed to open catalog in Builder.");
      } finally {
        setIsRestoringCatalogHistory(false);
      }
    },
    []
  );

  const handleCatalogHistoryDelete = useCallback(
    async (id: string) => {
      setIsDeletingCatalogHistory(true);
      setCatalogHistoryError(null);
      const prevList = catalogHistoryList;
      const nextList = catalogHistoryList.filter((c) => c.id !== id);
      setCatalogHistoryList(nextList);
      catalogHistoryDetailCacheRef.current.delete(id);

      try {
        await deleteProductCatalogHistory(id);
        setEditingCatalog((cur) => (cur?.id === id ? null : cur));
        setLastSavedCatalog((cur) => (cur?.id === id ? null : cur));
        if (selectedCatalogHistoryId === id) {
          const fallbackId = nextList[0]?.id || null;
          if (fallbackId) {
            void handleSelectCatalogHistory(fallbackId);
          } else {
            setSelectedCatalogHistoryId(null);
            setSelectedCatalogHistoryDetail(null);
          }
        }
      } catch (err) {
        console.error("Failed to delete catalog history:", err);
        setCatalogHistoryList(prevList);
        setCatalogHistoryError(
          err instanceof Error && err.message === "Forbidden"
            ? "Only the creator or admin/management can delete this catalog."
            : "Failed to delete saved catalog."
        );
      } finally {
        setIsDeletingCatalogHistory(false);
      }
    },
    [
      catalogHistoryList,
      selectedCatalogHistoryId,
      handleSelectCatalogHistory,
    ]
  );

  const handleCatalogHistoryPrint = useCallback(() => {
    if (!selectedCatalogHistoryDetail) return;
    const prevTitle = document.title;
    document.title = sanitizeCatalogFileName(selectedCatalogHistoryDetail.name);
    window.print();
    setTimeout(() => {
      document.title = prevTitle;
    }, 800);
  }, [selectedCatalogHistoryDetail]);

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
    const prevTitle = document.title;
    if (editingCatalog?.name) {
      document.title = sanitizeCatalogFileName(editingCatalog.name);
    }
    window.print();
    if (editingCatalog?.name) {
      setTimeout(() => {
        document.title = prevTitle;
      }, 800);
    }
  };

  // Helper to update manual price (scoped to active catalogCurrency)
  const updateManualPrice = (
    productId: string,
    variantId: string,
    field: "exportPrice",
    val: number
  ) => {
    setManualOverridesByCurrency((prev) => {
      const curMap = prev[catalogCurrency];
      return {
        ...prev,
        [catalogCurrency]: {
          ...curMap,
          [productId]: {
            ...(curMap[productId] || {}),
            [variantId]: {
              ...(curMap[productId]?.[variantId] || {}),
              [field]: val,
            },
          },
        },
      };
    });
  };

  const updateManualStepPrice = (
    productId: string,
    variantId: string,
    stepIdx: number,
    val: number
  ) => {
    setManualOverridesByCurrency((prev) => {
      const curMap = prev[catalogCurrency];
      const curVar = curMap[productId]?.[variantId] || {};
      const curSteps = curVar.stepPrices || {};
      return {
        ...prev,
        [catalogCurrency]: {
          ...curMap,
          [productId]: {
            ...(curMap[productId] || {}),
            [variantId]: {
              ...curVar,
              stepPrices: {
                ...curSteps,
                [stepIdx]: val,
              },
            },
          },
        },
      };
    });
  };

  const resetManualOverrides = () => {
    setManualOverridesByCurrency(createEmptyCatalogManualOverrides());
  };

  const applyPreset = (preset: "minimal" | "full") => {
    if (preset === "minimal") {
      setShowImage(true);
      setShowClickImageLink(true);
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
      setShowClickImageLink(true);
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
      `Quotation Price (${catalogCurrency})`,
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
      "Website URL",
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
      const { selectableVariants, primaryVariant, formulaList } =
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
      const productUrl = resolveCatalogProductUrl(dp?.websiteUrl || sp.websiteUrl) || "";

      if (hasLoadedVariants) {
        selectableVariants.forEach((v) => {
          const vOverride = activeManualOverrides[sp.id]?.[v.id];
          const tiers = parsePriceConditions(v.priceCondition);
          const { finalExportPrice, resolveTierPrice } = resolveCatalogVariantPricing({
            rawBaseThb: v.price || sp.minPrice || 0,
            tiers,
            currency: catalogCurrency,
            exchangeRate: catalogExchangeRate,
            showOnlyStep,
            pricingMode,
            vOverride,
          });

          const tier1Str =
            showOnlyStep === null && tiers[0]
              ? formatCatalogCsvTierPrice(
                  tiers[0],
                  resolveTierPrice(0, tiers[0].discountPercent),
                  catalogCurrency
                )
              : "";
          const tier2Str =
            showOnlyStep === null && tiers[1]
              ? formatCatalogCsvTierPrice(
                  tiers[1],
                  resolveTierPrice(1, tiers[1].discountPercent),
                  catalogCurrency
                )
              : "";
          const tier3Str =
            showOnlyStep === null && tiers[2]
              ? formatCatalogCsvTierPrice(
                  tiers[2],
                  resolveTierPrice(2, tiers[2].discountPercent),
                  catalogCurrency
                )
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
              productUrl,
              v.status || sp.status || "AVAILABLE",
            ]
              .map(escapeCsv)
              .join(",")
          );
        });
      } else if (formulaList.length > 0) {
        formulaList.forEach((formulaName) => {
          const vOverride = activeManualOverrides[sp.id]?.["default"];
          const { finalExportPrice: exportPrice } = resolveCatalogVariantPricing({
            rawBaseThb: sp.minPrice || 0,
            tiers: [],
            currency: catalogCurrency,
            exchangeRate: catalogExchangeRate,
            showOnlyStep: null,
            pricingMode,
            vOverride,
          });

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
              productUrl,
              sp.status || "AVAILABLE",
            ]
              .map(escapeCsv)
              .join(",")
          );
        });
      } else {
        const vOverride = activeManualOverrides[sp.id]?.["default"];
        const { finalExportPrice: exportPrice } = resolveCatalogVariantPricing({
          rawBaseThb: sp.minPrice || 0,
          tiers: [],
          currency: catalogCurrency,
          exchangeRate: catalogExchangeRate,
          showOnlyStep: null,
          pricingMode,
          vOverride,
        });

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
            productUrl,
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
      `SB_Product_Catalog_${catalogCurrency}_${new Date().toISOString().slice(0, 10)}.csv`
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
          html,
          body {
            margin: 0 !important;
            padding: 0 !important;
            height: auto !important;
            min-height: 0 !important;
            overflow: visible !important;
            background: white !important;
            color: #0f172a !important;
          }
          /* Collapse the entire underlying app shell (/product table, /pipeline board, etc.)
             with display: none so it occupies 0px height and NEVER generates trailing blank pages */
          body > *:not(#catalog-print-overlay):not(:has(#catalog-print-overlay)) {
            display: none !important;
          }
          #catalog-print-overlay {
            position: static !important;
            inset: auto !important;
            width: 100% !important;
            height: auto !important;
            min-height: 0 !important;
            max-height: none !important;
            margin: 0 !important;
            padding: 0 !important;
            background: white !important;
            overflow: visible !important;
            display: block !important;
            backdrop-filter: none !important;
          }
          #catalog-print-card {
            position: static !important;
            width: 100% !important;
            max-width: 100% !important;
            height: auto !important;
            min-height: 0 !important;
            max-height: none !important;
            overflow: visible !important;
            box-shadow: none !important;
            border: none !important;
            border-radius: 0 !important;
            background: white !important;
            margin: 0 !important;
            padding: 0 !important;
            display: block !important;
          }
          .print-flex-container {
            display: block !important;
            height: auto !important;
            min-height: 0 !important;
            overflow: visible !important;
          }
          .print-document-area {
            display: block !important;
            height: auto !important;
            min-height: 0 !important;
            overflow: visible !important;
            background: white !important;
          }
          #catalog-print-scroll-body {
            display: block !important;
            height: auto !important;
            min-height: 0 !important;
            overflow: visible !important;
            max-height: none !important;
            padding: 0 !important;
            margin: 0 !important;
            background: white !important;
          }
          #catalog-print-container {
            display: block !important;
            position: static !important;
            width: 100% !important;
            height: auto !important;
            min-height: 0 !important;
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
          .catalog-grid-pages {
            display: block !important;
            width: 100% !important;
            gap: 0 !important;
            margin: 0 !important;
            padding: 0 !important;
          }
          .catalog-page {
            width: 100% !important;
            box-sizing: border-box !important;
            height: auto !important;
            min-height: 0 !important;
            max-height: none !important;
            page-break-after: always !important;
            break-after: page !important;
            margin: 0 !important;
            border: none !important;
            border-radius: 0 !important;
            box-shadow: none !important;
            padding: 2mm 0 !important;
            display: block !important;
            background: white !important;
            overflow: visible !important;
          }
          .catalog-page:last-child,
          .catalog-page:last-of-type {
            page-break-after: auto !important;
            break-after: auto !important;
          }
          .print-grid-layout {
            display: grid !important;
            grid-template-columns: repeat(2, minmax(0, 1fr)) !important;
            gap: 12px 16px !important;
          }
          .print-list-layout {
            display: flex !important;
            flex-direction: column !important;
            gap: 6px !important;
          }
          .print-list-card,
          .print-product-card {
            border: 1px solid #cbd5e1 !important;
            border-radius: 6px !important;
            margin-bottom: 6px !important;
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
            background-color: #f7fafa !important;
            -webkit-print-color-adjust: exact !important;
            print-color-adjust: exact !important;
            border-left: 1px solid #cbd5e1 !important;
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
                      : catalogSubTab === "history"
                      ? "Catalog History"
                      : "Catalog Builder"}
                  </span>
                </div>
                <span className="text-[11px] px-2 py-0.5 rounded-full font-bold bg-[#C7F33C]/15 text-[#C7F33C] border border-[#C7F33C]/30 tabular-nums">
                  {docMode === "quotation"
                    ? quotationSubTab === "history"
                      ? `${historyQuotations.length} docs`
                      : `${quotationComposer.rowCount} rows`
                    : catalogSubTab === "history"
                    ? `${catalogHistoryList.length} saved`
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

              {/* Sub-Tab under Catalog: Builder vs History (mirrors Quotation) */}
              {docMode === "catalog" && (
                <div className="grid grid-cols-2 gap-1 p-0.5 bg-[#18191A] rounded-lg">
                  <button
                    type="button"
                    onClick={() => setCatalogSubTab("builder")}
                    className={`py-1.5 px-2 rounded-md text-[11px] font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                      catalogSubTab === "builder"
                        ? "bg-[#323437] text-[#C7F33C]"
                        : "text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    <Edit3 className="w-3 h-3" />
                    <span>Builder</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleOpenCatalogHistoryTab}
                    className={`py-1.5 px-2 rounded-md text-[11px] font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                      catalogSubTab === "history"
                        ? "bg-[#323437] text-[#C7F33C]"
                        : "text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    <History className="w-3 h-3" />
                    <span>History</span>
                  </button>
                </div>
              )}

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

            {/* Sidebar Options Area (Scrollable; History keeps search pinned with internal scroll) */}
            <div
              className={`flex-1 min-h-0 ${
                (docMode === "quotation" && quotationSubTab === "history") ||
                (docMode === "catalog" && catalogSubTab === "history")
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
                  editingQuoteNumber={quotationComposer.editingQuoteNumber}
                  onCancelEditMode={quotationComposer.handleCancelEditMode}
                  revisionOfQuoteNumber={
                    quotationComposer.revisionOfQuoteNumber ||
                    initialQuotationSeed?.revisionOfQuoteNumber ||
                    null
                  }
                  customers={quotationComposer.customers}
                  selectedCustomerId={quotationComposer.selectedCustomerId}
                  selectedOpportunityId={quotationComposer.selectedOpportunityId}
                  matchedCustomPriceCount={quotationComposer.matchedCustomPriceCount}
                  customPricesApplied={quotationComposer.customPricesApplied}
                  savedHigherThanExportCount={quotationComposer.savedHigherThanExportCount}
                  savedHigherUsingSavedCount={quotationComposer.savedHigherUsingSavedCount}
                  onChangeOpportunityId={quotationComposer.setSelectedOpportunityId}
                  onSetPricingMode={quotationComposer.handleSetPricingMode}
                  onUseExportForHigherRows={quotationComposer.handleUseExportForHigherRows}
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
                  layoutOptions={quotationComposer.layoutOptions}
                  onToggleOption={quotationComposer.handleToggleOption}
                />
              ) : catalogSubTab === "history" ? (
                <CatalogHistorySidebar
                  catalogs={catalogHistoryList}
                  isLoading={isLoadingCatalogHistory}
                  isRefreshing={isRefreshingCatalogHistory}
                  error={catalogHistoryError}
                  selectedId={selectedCatalogHistoryId}
                  loadingDetailId={loadingCatalogHistoryDetailId}
                  onSelectCatalog={(id) => void handleSelectCatalogHistory(id)}
                  onRefresh={() => void fetchCatalogHistoryList({ refresh: true })}
                />
              ) : (
                <div className="space-y-4">
                  {/* Editing Saved Catalog Notice (mirrors Quotation Edit-in-Place banner) */}
                  {editingCatalog && (
                    <div className="px-2.5 py-2 rounded-xl bg-sky-950/40 border border-sky-700/50 flex items-center justify-between gap-2 text-[10.5px] text-sky-200">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <Edit3 className="w-3 h-3 text-sky-300 shrink-0" />
                        <span className="truncate" title={editingCatalog.name}>
                          Editing <strong className="text-white">{editingCatalog.name}</strong>
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setEditingCatalog(null)}
                        className="text-[10px] font-semibold text-sky-300 hover:text-white underline shrink-0 cursor-pointer"
                        title="Switch to saving as a brand new catalog entry"
                      >
                        Save as New
                      </button>
                    </div>
                  )}

                  {/* Add / Manage Catalog FG Products (mirrors Quotation top action button) */}
                  <button
                    type="button"
                    onClick={handleOpenCatalogPicker}
                    className="w-full py-2 px-3 rounded-xl bg-[#242D16] hover:bg-[#2E3A1C] border border-[#688523] text-[#C7F33C] text-[11px] font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                    title="Open FG Product picker to add or remove items in this catalog"
                  >
                    <Plus className="w-3.5 h-3.5 stroke-[2.5] shrink-0" />
                    <span>Add / Manage Products</span>
                  </button>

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
                      icon={<Link2 className="w-3.5 h-3.5" />}
                      label="Click Image Link"
                      checked={showClickImageLink}
                      onChange={setShowClickImageLink}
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
                  <div className="space-y-2 pt-3 border-t border-[#353638]">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 px-1 block">
                      Price Display
                    </span>
                    <CurrencyFxSelector
                      currency={catalogCurrency}
                      exchangeRate={catalogExchangeRate}
                      onChangeCurrency={setCatalogCurrency}
                      onChangeExchangeRate={handleChangeCatalogExchangeRate}
                    />
                    <div className="space-y-1 pt-0.5">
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
                      label="Company Header"
                      description="Official SB Interlab header"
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

                  <div className="grid grid-cols-3 gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        if (selectedHistoryDetail) {
                          void handleHistoryOpenInBuilder(selectedHistoryDetail.id, "edit");
                        }
                      }}
                      disabled={!selectedHistoryDetail || isRequotingFromHistory}
                      className="py-2 px-1.5 bg-[#2A2B2D] hover:bg-[#353638] disabled:opacity-45 disabled:cursor-not-allowed text-slate-100 font-semibold text-[11px] rounded-xl flex items-center justify-center gap-1 transition-colors cursor-pointer"
                      title="Edit this document in place (keeps original number)"
                    >
                      {isRequotingFromHistory ? (
                        <Loader2 className="w-3 h-3 animate-spin text-[#C7F33C]" />
                      ) : (
                        <Edit3 className="w-3 h-3 text-[#C7F33C]" />
                      )}
                      <span>Edit</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        if (selectedHistoryDetail) {
                          void handleHistoryOpenInBuilder(
                            selectedHistoryDetail.id,
                            "duplicate"
                          );
                        }
                      }}
                      disabled={!selectedHistoryDetail || isRequotingFromHistory}
                      className="py-2 px-1.5 bg-[#2A2B2D] hover:bg-[#353638] disabled:opacity-45 disabled:cursor-not-allowed text-slate-100 font-semibold text-[11px] rounded-xl flex items-center justify-center gap-1 transition-colors cursor-pointer"
                      title="Duplicate as a brand new document"
                    >
                      <CopyPlus className="w-3 h-3 text-slate-300" />
                      <span>Duplicate</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        if (selectedHistoryDetail && historyFormalData) {
                          exportHistoryQuotationCsv(selectedHistoryDetail, historyFormalData);
                        }
                      }}
                      disabled={!selectedHistoryDetail || !historyFormalData}
                      className="py-2 px-1.5 bg-[#2A2B2D] hover:bg-[#353638] disabled:opacity-45 disabled:cursor-not-allowed text-white font-semibold text-[11px] rounded-xl flex items-center justify-center gap-1 transition-colors cursor-pointer"
                      title="Export selected document items to CSV"
                    >
                      <FileSpreadsheet className="w-3 h-3 text-[#C7F33C]" />
                      <span>CSV</span>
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
                      Select a Company account on the document to save.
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
                    title={
                      quotationComposer.editingQuotationId
                        ? "Update this saved document in place and print A4 PDF"
                        : "Save formal document snapshot to history and print A4 PDF"
                    }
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
                        : quotationComposer.editingQuotationId
                        ? "Update & Print PDF"
                        : "Save & Print PDF"}
                    </span>
                  </button>

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        void quotationComposer.saveDocument(
                          quotationComposer.editingQuotationId
                            ? QuoteStatus.SENT
                            : QuoteStatus.DRAFT,
                          false
                        )
                      }
                      disabled={
                        quotationComposer.rowCount === 0 ||
                        !quotationComposer.selectedCustomerId ||
                        Boolean(quotationComposer.documentNumberConflict) ||
                        quotationComposer.isSaving
                      }
                      className="py-2 px-2 bg-[#2A2B2D] hover:bg-[#353638] disabled:opacity-45 disabled:cursor-not-allowed text-slate-100 border border-[#45474A] font-semibold text-xs rounded-xl flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                      title={
                        quotationComposer.editingQuotationId
                          ? "Save changes to this document without printing"
                          : "Save draft without printing"
                      }
                    >
                      <Save className="w-3.5 h-3.5 text-[#C7F33C]" />
                      <span>
                        {quotationComposer.editingQuotationId ? "Save Changes" : "Save Draft"}
                      </span>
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
              ) : catalogSubTab === "history" ? (
                <>
                  <button
                    type="button"
                    onClick={handleCatalogHistoryPrint}
                    disabled={
                      !selectedCatalogHistoryDetail ||
                      Boolean(loadingCatalogHistoryDetailId)
                    }
                    className="w-full py-2.5 px-3 bg-[#C7F33C] hover:bg-[#b0d635] disabled:opacity-45 disabled:cursor-not-allowed text-black font-bold text-xs rounded-xl flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                    title="Print or Save selected catalog snapshot as A4 PDF"
                  >
                    <Printer className="w-4 h-4 text-black shrink-0" />
                    <span className="truncate">
                      {selectedCatalogHistoryDetail
                        ? `Print ${selectedCatalogHistoryDetail.name}`
                        : "Print PDF (A4)"}
                    </span>
                  </button>

                  <div className="grid grid-cols-3 gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        if (selectedCatalogHistoryDetail) {
                          void handleCatalogHistoryOpenInBuilder(
                            selectedCatalogHistoryDetail.id,
                            "edit"
                          );
                        }
                      }}
                      disabled={
                        !selectedCatalogHistoryDetail || isRestoringCatalogHistory
                      }
                      className="py-2 px-1.5 bg-[#2A2B2D] hover:bg-[#353638] disabled:opacity-45 disabled:cursor-not-allowed text-slate-100 font-semibold text-[11px] rounded-xl flex items-center justify-center gap-1 transition-colors cursor-pointer"
                      title="Open this saved catalog in Builder to edit"
                    >
                      {isRestoringCatalogHistory ? (
                        <Loader2 className="w-3 h-3 animate-spin text-[#C7F33C]" />
                      ) : (
                        <Edit3 className="w-3 h-3 text-[#C7F33C]" />
                      )}
                      <span>Edit</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        if (selectedCatalogHistoryDetail) {
                          void handleCatalogHistoryOpenInBuilder(
                            selectedCatalogHistoryDetail.id,
                            "duplicate"
                          );
                        }
                      }}
                      disabled={
                        !selectedCatalogHistoryDetail || isRestoringCatalogHistory
                      }
                      className="py-2 px-1.5 bg-[#2A2B2D] hover:bg-[#353638] disabled:opacity-45 disabled:cursor-not-allowed text-slate-100 font-semibold text-[11px] rounded-xl flex items-center justify-center gap-1 transition-colors cursor-pointer"
                      title="Duplicate as a brand new catalog in Builder"
                    >
                      <CopyPlus className="w-3 h-3 text-slate-300" />
                      <span>Duplicate</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        if (selectedCatalogHistoryDetail) {
                          exportSavedCatalogHistoryCsv(selectedCatalogHistoryDetail);
                        }
                      }}
                      disabled={!selectedCatalogHistoryDetail}
                      className="py-2 px-1.5 bg-[#2A2B2D] hover:bg-[#353638] disabled:opacity-45 disabled:cursor-not-allowed text-white font-semibold text-[11px] rounded-xl flex items-center justify-center gap-1 transition-colors cursor-pointer"
                      title="Export saved catalog snapshot to CSV"
                    >
                      <FileSpreadsheet className="w-3 h-3 text-[#C7F33C]" />
                      <span>CSV</span>
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={handlePrint}
                    disabled={effectiveSelectedProducts.length === 0}
                    className="w-full py-2.5 px-3 bg-[#C7F33C] hover:bg-[#b0d635] disabled:opacity-50 disabled:cursor-not-allowed text-black font-bold text-xs rounded-xl flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                    title="Print or Save as PDF (A4)"
                  >
                    <Printer className="w-4 h-4 text-black" />
                    <span>PDF (A4)</span>
                  </button>

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={handleOpenSaveCatalogModal}
                      disabled={effectiveSelectedProducts.length === 0 || isSavingCatalog}
                      className="py-2 px-2 bg-[#2A2B2D] hover:bg-[#353638] disabled:opacity-50 disabled:cursor-not-allowed text-slate-100 border border-[#45474A] font-semibold text-xs rounded-xl flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                      title={
                        editingCatalog
                          ? "Save changes to this catalog in History"
                          : "Save a named catalog snapshot with date & time to History"
                      }
                    >
                      <Save className="w-3.5 h-3.5 text-[#C7F33C]" />
                      <span>{editingCatalog ? "Save Changes" : "Save Catalog"}</span>
                    </button>

                    <button
                      type="button"
                      onClick={handleExportCSV}
                      disabled={effectiveSelectedProducts.length === 0}
                      className="py-2 px-2 bg-[#2A2B2D] hover:bg-[#353638] disabled:opacity-50 disabled:cursor-not-allowed text-white border border-[#45474A] font-semibold text-xs rounded-xl flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                      title={`Export ${effectiveSelectedProducts.length} items to CSV`}
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5 text-[#C7F33C]" />
                      <span>CSV ({effectiveSelectedProducts.length})</span>
                    </button>
                  </div>
                </>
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

              {/* Catalog Restore Missing-Product Warning Banner */}
              {docMode === "catalog" &&
                catalogSubTab === "builder" &&
                catalogRestoreWarning && (
                  <div className="w-full max-w-[820px] mb-4 px-4 py-2.5 rounded-xl bg-amber-950/40 border border-amber-700/60 flex items-center justify-between gap-3 print-hidden">
                    <div className="flex items-center gap-2 text-xs text-amber-100 min-w-0">
                      <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                      <span className="truncate">{catalogRestoreWarning}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setCatalogRestoreWarning(null)}
                      className="p-1 rounded-lg hover:bg-amber-900/50 text-amber-300 hover:text-white cursor-pointer shrink-0"
                      title="Dismiss alert"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}

              {/* Saved Catalog Confirmation Banner */}
              {docMode === "catalog" &&
                catalogSubTab === "builder" &&
                lastSavedCatalog && (
                  <div className="w-full max-w-[820px] mb-4 px-4 py-2.5 rounded-xl bg-[#252728] border border-[#C7F33C]/40 flex flex-wrap items-center justify-between gap-2 print-hidden">
                    <div className="flex items-center gap-2 text-xs text-slate-100 min-w-0">
                      <span className="w-5 h-5 rounded-full bg-[#C7F33C] text-black flex items-center justify-center shrink-0">
                        <Check className="w-3 h-3 stroke-[3]" />
                      </span>
                      <div className="min-w-0">
                        <span>
                          Saved{" "}
                          <strong className="text-[#C7F33C]">
                            {lastSavedCatalog.name}
                          </strong>{" "}
                          <span className="text-slate-400 tabular-nums">
                            ({formatCatalogHistoryDateTime(lastSavedCatalog.savedAt)})
                          </span>
                        </span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        handleJumpToSavedCatalogHistory(lastSavedCatalog.id)
                      }
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#3A3B3C] hover:bg-[#4E4F50] text-[11px] font-semibold text-[#C7F33C] transition-colors cursor-pointer"
                    >
                      <History className="w-3 h-3" />
                      <span>View in History</span>
                    </button>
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
                  <div className="w-full flex flex-col items-center print:block">
                    <QuotationHistoryActionBar
                      quotation={selectedHistoryDetail}
                      canDelete={
                        selectedHistoryDetail.creatorId === currentUserId ||
                        currentUserRole === "ADMIN" ||
                        currentUserRole === "MANAGEMENT"
                      }
                      isLoadingAction={isRequotingFromHistory}
                      isDeleting={isDeletingHistory}
                      onEdit={(id) => void handleHistoryOpenInBuilder(id, "edit")}
                      onDuplicate={(id, docType) =>
                        void handleHistoryOpenInBuilder(id, "duplicate", docType)
                      }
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
              ) : catalogSubTab === "history" ? (
                loadingCatalogHistoryDetailId && !selectedCatalogHistoryDetail ? (
                  <div className="w-full max-w-[820px] my-auto py-24 flex flex-col items-center justify-center gap-3 text-slate-400">
                    <Loader2 className="w-6 h-6 animate-spin text-[#C7F33C]" />
                    <p className="text-xs">Loading catalog snapshot...</p>
                  </div>
                ) : selectedCatalogHistoryDetail ? (
                  <div className="w-full flex flex-col items-center print:block">
                    <CatalogHistoryActionBar
                      catalog={selectedCatalogHistoryDetail}
                      canDelete={
                        selectedCatalogHistoryDetail.creatorId === currentUserId ||
                        currentUserRole === "ADMIN" ||
                        currentUserRole === "MANAGEMENT"
                      }
                      isLoadingAction={isRestoringCatalogHistory}
                      isDeleting={isDeletingCatalogHistory}
                      onEdit={(id) => void handleCatalogHistoryOpenInBuilder(id, "edit")}
                      onDuplicate={(id) =>
                        void handleCatalogHistoryOpenInBuilder(id, "duplicate")
                      }
                      onDelete={handleCatalogHistoryDelete}
                    />
                    <CatalogHistoryDocumentPreview
                      catalog={selectedCatalogHistoryDetail}
                      availableCategories={availableCategories}
                    />
                  </div>
                ) : (
                  <div className="w-full max-w-md my-auto text-center py-24 text-slate-400 space-y-2.5">
                    <History className="w-10 h-10 mx-auto text-slate-600 stroke-[1.25]" />
                    <p className="text-sm font-medium text-slate-300">
                      {isLoadingCatalogHistory
                        ? "Loading catalog history..."
                        : catalogHistoryList.length > 0
                        ? "Select a saved catalog on the left"
                        : "No saved catalogs yet"}
                    </p>
                    <p className="text-xs text-slate-500">
                      {catalogHistoryList.length > 0
                        ? "Choose any saved catalog to preview, print, export CSV, edit, or duplicate."
                        : "Switch to Builder and click Save Catalog to save a named snapshot with date & time."}
                    </p>
                  </div>
                )
              ) : effectiveSelectedProducts.length === 0 ? (
                <div className="catalog-list-sheet w-full max-w-[820px] bg-white text-black rounded-xl px-6 py-4 sm:px-7 sm:py-5 space-y-3 font-sans">
                  {showDocHeader && <SBHeader />}
                  <div className="text-center">
                    <h1 className="text-[20px] font-normal tracking-[0.14em] uppercase text-black leading-tight">
                      PRODUCT CATALOG
                    </h1>
                  </div>
                  <div className="print-hidden border-t-[1.5px] border-[#00756B] border-b border-slate-300 py-10 text-center space-y-3">
                    <p className="text-[11px] font-semibold text-slate-600">
                      No products selected yet — add FG products from the catalog or load all available products.
                    </p>
                    <div className="inline-flex items-center justify-center gap-2 flex-wrap">
                      <button
                        type="button"
                        onClick={handleOpenCatalogPicker}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#00756B] hover:bg-[#006057] text-white text-[10.5px] font-semibold transition-colors cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
                        <span>Add FG Product</span>
                      </button>
                      <button
                        type="button"
                        disabled={isLoadingMasterProducts}
                        onClick={() => void handleLoadAllCatalogProducts()}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#E6F9F7] hover:bg-[#00C4B4]/25 disabled:opacity-50 text-[#005E56] text-[10.5px] font-semibold transition-colors cursor-pointer"
                      >
                        {isLoadingMasterProducts ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Package className="w-3.5 h-3.5" />
                        )}
                        <span>
                          {isLoadingMasterProducts
                            ? "Loading Catalog..."
                            : `Load All Available${
                                availableCatalogProductCount > 0
                                  ? ` (${availableCatalogProductCount})`
                                  : ""
                              }`}
                        </span>
                      </button>
                    </div>
                  </div>
                </div>
              ) : layoutMode === "grid" ? (
                /* GRID LOOKBOOK VIEW (2x2 per page — matched to Quotation A4 standard) */
                <div className="catalog-grid-pages w-full flex flex-col items-center gap-8 print:block print:gap-0">
                {catalogPages.map((page, pageIdx) => (
                  <div
                    key={pageIdx}
                    className="catalog-page w-full max-w-[820px] bg-white text-black rounded-xl px-6 py-4 sm:px-7 sm:py-5 flex flex-col justify-between min-h-[600px] font-sans"
                  >
                    {/* Official Corporate Header (matched to QuotationFormalDocument) */}
                    {showDocHeader && <SBHeader />}

                    {/* Centered Document Title on Page 1 (matched to QuotationFormalDocument) */}
                    {pageIdx === 0 && (
                      <div className="text-center mt-2 mb-1 shrink-0">
                        <h1 className="text-[20px] font-normal tracking-[0.14em] uppercase text-black leading-tight">
                          PRODUCT CATALOG
                        </h1>
                      </div>
                    )}

                    {/* Category Header Banner if Group by Category is enabled */}
                    {groupByCategory && page.category && (
                      <div className="flex items-center justify-between border-b-[1.5px] border-[#00756B] pb-1 mb-2 mt-1.5 shrink-0 print-category-header">
                        <div className="flex items-center gap-1.5">
                          <span className="w-2 h-2 rounded-full bg-[#00756B] shrink-0" />
                          <h3 className="text-[10px] font-bold uppercase tracking-wide text-[#00756B]">
                            {page.category}
                          </h3>
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="text-[8.5px] font-bold px-2 py-0.5 rounded-md bg-[#E6F9F7] text-[#005E56] uppercase tracking-wider">
                            {page.categoryTotalCount} {page.categoryTotalCount === 1 ? "Product" : "Products"}
                          </span>
                          {(page.categoryTotalPages || 0) > 1 && (
                            <span className="text-[8.5px] font-medium text-slate-500">
                              (Part {(page.categoryPageIdx || 0) + 1} of {page.categoryTotalPages})
                            </span>
                          )}
                        </div>
                      </div>
                    )}

                    {/* 2x2 Grid Items */}
                    <div className="print-grid-layout grid grid-cols-1 sm:grid-cols-2 gap-x-5 gap-y-5 flex-1 my-2">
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
                        const vOverride = activeManualOverrides[sp.id]?.[primaryVarId];

                        const tiers: PriceStepTier[] = primaryVariant
                          ? parsePriceConditions(primaryVariant.priceCondition)
                          : [];
                        const displayedTiers =
                          maxSteps === "all"
                            ? tiers
                            : tiers.slice(0, typeof maxSteps === "number" ? maxSteps : 1);

                        const { finalExportPrice, targetStepIdx, resolveTierPrice } =
                          resolveCatalogVariantPricing({
                            rawBaseThb: primaryVariant?.price || sp.minPrice || 0,
                            tiers,
                            currency: catalogCurrency,
                            exchangeRate: catalogExchangeRate,
                            showOnlyStep,
                            pricingMode,
                            vOverride,
                          });

                        const isBestSelling = (sp.starRating || dp?.starRating || 0) > 0;
                        const productUrl = resolveCatalogProductUrl(dp?.websiteUrl || sp.websiteUrl);
                        const hasClickableLink = Boolean(showClickImageLink && productUrl);

                        const gridImageCard = (
                          <div
                            className="relative w-full aspect-square bg-[#F5F7F7] rounded-xl overflow-hidden border border-slate-200/80 shrink-0 self-start"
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
                              <span className="absolute top-2 left-2 px-2 py-0.5 rounded-full bg-white/95 text-[8px] font-bold text-[#1F2937] uppercase tracking-wider border border-slate-200">
                                {sp.category}
                              </span>
                            )}
                            {showTopSell && isBestSelling && (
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
                          <div key={sp.id} className="flex flex-col group group/row self-start w-full">
                            <div>
                              {/* Square Image Box strictly 1:1 (clickable to product webpage when URL exists) */}
                              {showImage &&
                                (hasClickableLink && productUrl ? (
                                  <a
                                    href={productUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    title={productUrl}
                                    className="block no-underline hover:opacity-90 transition-opacity"
                                  >
                                    {gridImageCard}
                                  </a>
                                ) : (
                                  gridImageCard
                                ))}

                              {/* Product Title (10.5px — matched to QuotationFormalDocument) + Hover +/- Actions */}
                              <div className="flex items-start justify-between gap-1.5 mt-2">
                                <div className="flex items-center gap-1.5 flex-wrap flex-1 min-w-0">
                                  <h4
                                    className="text-[10.5px] font-bold text-black line-clamp-2 leading-snug"
                                    title={sp.name}
                                  >
                                    {sp.name}
                                  </h4>
                                  {!showImage && hasClickableLink && productUrl && (
                                    <a
                                      href={productUrl}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      title={productUrl}
                                      className="inline-flex items-center gap-0.5 px-1.5 py-[1px] rounded bg-[#E6F9F7] text-[#006B63] hover:bg-[#00C4B4]/20 text-[7.5px] font-semibold leading-tight tracking-tight whitespace-nowrap no-underline"
                                    >
                                      <span>Product Page</span>
                                      <ExternalLink className="w-2 h-2" />
                                    </a>
                                  )}
                                </div>
                                <div className="print-hidden opacity-0 group-hover/row:opacity-100 group-focus-within/row:opacity-100 flex items-center gap-1 shrink-0 transition-opacity duration-150">
                                  <button
                                    type="button"
                                    onClick={handleOpenCatalogPicker}
                                    className="w-5 h-5 rounded-full bg-[#E6F9F7] text-[#00756B] hover:bg-[#00C4B4] hover:text-white flex items-center justify-center transition-colors cursor-pointer"
                                    title="Add FG product"
                                    aria-label="Add FG product"
                                  >
                                    <Plus className="w-3 h-3 stroke-[2.5]" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleRemoveCatalogProduct(sp.id)}
                                    className="w-5 h-5 rounded-full bg-red-50 text-red-600 hover:bg-red-600 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
                                    title={`Remove ${sp.name} from catalog`}
                                    aria-label={`Remove ${sp.name}`}
                                  >
                                    <Minus className="w-3 h-3 stroke-[2.5]" />
                                  </button>
                                </div>
                              </div>

                              {/* Divider Line */}
                              <div className="border-b border-slate-300/80 w-full my-1.5" />

                              {/* Specifications & Price Row */}
                              <div className="flex items-start justify-between gap-2.5">
                                {/* Left: Metadata specifications (8.5px — matched to QuotationFormalDocument) */}
                                <div className="flex-1 min-w-0 space-y-0.5 text-[8.5px] leading-[1.32] text-[#1F2937] print:text-black">
                                  {showFormulas && formulaNames && (
                                    <div
                                      className="line-clamp-2 break-words"
                                      title={formulaNames}
                                    >
                                      <span className="font-semibold text-black">
                                        {formulaCount} {formulaCount === 1 ? "Formula:" : "Formulas:"}
                                      </span>{" "}
                                      <span>{formulaNames}</span>
                                    </div>
                                  )}

                                  {(showCartonQuantity || showCartonGrossWeight) && (
                                    <div className="flex items-center flex-wrap gap-x-1.5 gap-y-0.5">
                                      {showCartonQuantity && (
                                        <span className="inline-flex items-center gap-1">
                                          <Package className="w-2.5 h-2.5 text-[#008C7F] shrink-0" />
                                          <span className="font-medium text-black">
                                            {cartonQty ? `${cartonQty} pcs/ctn` : "—"}
                                          </span>
                                        </span>
                                      )}
                                      {showCartonQuantity && showCartonGrossWeight && (
                                        <span className="text-slate-300 font-normal select-none">·</span>
                                      )}
                                      {showCartonGrossWeight && (
                                        <span className="inline-flex items-center gap-1">
                                          <span className="font-medium text-black">GW:</span>
                                          <span>
                                            {grossWeight ? `${Number(grossWeight.toFixed(2))} kg` : "—"}
                                          </span>
                                        </span>
                                      )}
                                    </div>
                                  )}

                                  {(showCartonDimension || showHsCode) && (
                                    <div className="flex items-center flex-wrap gap-x-1.5 gap-y-0.5">
                                      {showCartonDimension && (
                                        <span className="inline-flex items-center gap-1">
                                          <span className="font-medium text-black">Dim:</span>
                                          <span>{formatDimension(dimension)}</span>
                                        </span>
                                      )}
                                      {showCartonDimension && showHsCode && (
                                        <span className="text-slate-300 font-normal select-none">·</span>
                                      )}
                                      {showHsCode && (
                                        <span className="inline-flex items-center gap-1 tabular-nums">
                                          <span className="font-medium text-black">HS:</span>
                                          <span>{sp.hsCode || dp?.hsCode || "—"}</span>
                                        </span>
                                      )}
                                    </div>
                                  )}

                                  {/* Container 20ft / 40ft with units */}
                                  {showCbmContainer && numericCbm > 0 && (
                                    <div className="flex items-center flex-wrap gap-x-1.5 gap-y-0.5 tabular-nums">
                                      <span className="inline-flex items-center gap-1">
                                        <span className="font-medium text-black">20ft:</span>
                                        <span>{cartons20ft.toLocaleString()} ctn</span>
                                      </span>
                                      <span className="text-slate-300 font-normal select-none">·</span>
                                      <span className="inline-flex items-center gap-1">
                                        <span className="font-medium text-black">40ft:</span>
                                        <span>{cartons40ft.toLocaleString()} ctn</span>
                                      </span>
                                    </div>
                                  )}

                                  {/* Exclusive Distributor: Show 5% Support Badge */}
                                  {showExclusiveDistributor && (
                                    <div className="pt-0.5 flex items-center">
                                      <span className="inline-flex items-center gap-1 text-[#00756B] text-[8.5px] font-bold tracking-tight">
                                        <span className="w-1.5 h-1.5 rounded-full bg-[#00756B] shrink-0" />
                                        5% Distribution Support
                                      </span>
                                    </div>
                                  )}
                                </div>

                                {/* Right: Price Display (Seamless Manual Inline Editing) */}
                                {(showExportPrice || (showStepPrice && showOnlyStep !== null)) && (
                                  <div className="shrink-0 text-right flex flex-col items-end">
                                    <div className="flex flex-col items-end">
                                      <div className="flex items-baseline tabular-nums">
                                        {catalogCurrency === "USD" && (
                                          <span className="text-[14px] sm:text-[15px] font-black text-black tracking-tight leading-none">
                                            $
                                          </span>
                                        )}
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
                                            className="print-manual-input text-right text-[14px] sm:text-[15px] font-black text-black tracking-tight leading-none bg-transparent border-0 outline-none p-0 hover:bg-[#00C4B4]/10 focus:bg-[#00C4B4]/12 rounded transition-colors cursor-text tabular-nums"
                                            title="Click to edit quotation price"
                                          />
                                        ) : (
                                          <span className="text-[14px] sm:text-[15px] font-black text-black tracking-tight leading-none">
                                            {formatCatalogPriceNumber(finalExportPrice, catalogCurrency)}
                                          </span>
                                        )}
                                        {catalogCurrency === "THB" && (
                                          <span className="text-[14px] sm:text-[15px] font-black text-black tracking-tight leading-none ml-0.5">
                                            ฿
                                          </span>
                                        )}
                                      </div>
                                      <div className="text-[7.5px] text-slate-500 print:text-black font-medium text-right mt-0.5 uppercase tracking-wide">
                                        Ex-Factory · {catalogCurrency}
                                      </div>
                                    </div>

                                    {/* Dedicated Step Price Volume Tiers */}
                                    {showStepPrice && showOnlyStep === null && (
                                      <div className="mt-1 flex flex-col items-end gap-0.5">
                                        {displayedTiers.length > 0 ? (
                                          displayedTiers.map((t, idx) => {
                                            const tierPrice = resolveTierPrice(idx, t.discountPercent);

                                            const rangeText = t.maxQuantity
                                              ? `${t.minQuantity}-${t.maxQuantity} ctns:`
                                              : `${t.minQuantity}+ ctns:`;

                                            return (
                                              <span
                                                key={idx}
                                                className="inline-flex items-center gap-1 px-1.5 py-[1px] rounded bg-[#E6F9F7] text-[#005E56] text-[8px] font-medium border border-[#008C7F]/25 whitespace-nowrap tabular-nums"
                                              >
                                                <span className="text-[#00756B] font-normal">{rangeText}</span>
                                                <span className="inline-flex items-center">
                                                  {catalogCurrency === "USD" && (
                                                    <span className="text-[#005E56] font-bold">$</span>
                                                  )}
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
                                                      className="print-manual-input text-right text-[8px] font-bold text-[#005E56] bg-transparent border-0 outline-none p-0 hover:bg-[#00C4B4]/15 focus:bg-[#00C4B4]/20 rounded transition-colors cursor-text tabular-nums"
                                                      title="Click to edit tier price"
                                                    />
                                                  ) : (
                                                    <strong className="text-[#005E56] font-bold">
                                                      {formatCatalogPriceNumber(tierPrice, catalogCurrency)}
                                                    </strong>
                                                  )}
                                                  {catalogCurrency === "THB" && (
                                                    <span className="text-[#005E56] font-bold">฿</span>
                                                  )}
                                                </span>
                                              </span>
                                            );
                                          })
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
                          </div>
                        );
                      })}
                    </div>

                    {/* Page Footer (8.5px — matched to QuotationFormalDocument) */}
                    {showDocFooter && (
                      <div className="pt-1.5 mt-auto border-t border-slate-400 flex items-center justify-between text-[8.5px] text-[#1F2937] print:text-black gap-2">
                        <span>* Preliminary catalog &amp; specifications for commercial discussion. Subject to final agreement.</span>
                        <span className="shrink-0 text-right font-medium tabular-nums">
                          Date: {new Date().toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" })} · Valid: 30 days · Page {pageIdx + 1} of {catalogPages.length}
                        </span>
                      </div>
                    )}
                  </div>
                ))}
                </div>
              ) : (
                /* LIST ROWS VIEW (matched to QuotationFormalDocument A4 width, header, title & typography) */
                <div className="catalog-list-sheet w-full max-w-[820px] bg-white text-black rounded-xl px-6 py-4 sm:px-7 sm:py-5 space-y-3 font-sans">
                  {/* Section 1: Official Corporate Header (matched to QuotationFormalDocument) */}
                  {showDocHeader && <SBHeader />}

                  {/* Section 2: Centered Document Title (matched to QuotationFormalDocument) */}
                  <div className="text-center">
                    <h1 className="text-[20px] font-normal tracking-[0.14em] uppercase text-black leading-tight">
                      PRODUCT CATALOG
                    </h1>
                  </div>

                  {/* List Rows */}
                  <div className="space-y-4">
                    {listSections.map((section, sIdx) => (
                      <div key={section.category || sIdx} className="print-category-group space-y-1.5">
                        {/* Category Section Header when groupByCategory is ON */}
                        {groupByCategory && section.category && (
                          <div className="flex items-center justify-between pb-1 pt-2 first:pt-0 border-b-[1.5px] border-[#00756B] print-category-header">
                            <div className="flex items-center gap-1.5">
                              <span className="w-2 h-2 rounded-full bg-[#00756B] shrink-0" />
                              <h3 className="text-[10px] font-bold uppercase tracking-wide text-[#00756B]">
                                {section.category}
                              </h3>
                            </div>
                            <span className="text-[8.5px] font-bold px-2 py-0.5 rounded-md bg-[#E6F9F7] text-[#005E56] uppercase tracking-wider">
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
                      const vOverride = activeManualOverrides[sp.id]?.[primaryVarId];

                      const tiers: PriceStepTier[] = primaryVariant
                        ? parsePriceConditions(primaryVariant.priceCondition)
                        : [];
                      const displayedTiers =
                        maxSteps === "all"
                          ? tiers
                          : tiers.slice(0, typeof maxSteps === "number" ? maxSteps : 1);

                      const { finalExportPrice, targetStepIdx, resolveTierPrice } =
                        resolveCatalogVariantPricing({
                          rawBaseThb: primaryVariant?.price || sp.minPrice || 0,
                          tiers,
                          currency: catalogCurrency,
                          exchangeRate: catalogExchangeRate,
                          showOnlyStep,
                          pricingMode,
                          vOverride,
                        });

                      const isBestSelling = (sp.starRating || dp?.starRating || 0) > 0;
                      const productUrl = resolveCatalogProductUrl(dp?.websiteUrl || sp.websiteUrl);
                      const hasClickableLink = Boolean(showClickImageLink && productUrl);

                      const listImageBox = (
                        <div className="w-20 sm:w-24 self-stretch shrink-0 bg-[#F5F7F7] flex flex-col items-center justify-center border-r border-slate-200/80 overflow-hidden relative p-1.5 gap-1">
                          <div className="w-full flex-1 min-h-[60px] flex items-center justify-center overflow-hidden">
                            <CatalogProductImage
                              src={sp.primaryImageUrl}
                              size={300}
                              crop="fit"
                              className="w-full h-full object-contain max-h-[82px]"
                              iconSize="w-7 h-7"
                            />
                          </div>
                          {hasClickableLink && (
                            <span className="inline-block px-1.5 py-[1px] rounded bg-[#E6F9F7] text-[#006B63] text-[7.5px] font-semibold leading-tight tracking-tight whitespace-nowrap shrink-0">
                              Click Image
                            </span>
                          )}
                          {showTopSell && isBestSelling && (
                            <span className="absolute top-1.5 px-1.5 py-0.5 rounded-full bg-[#C7F33C] text-[7.5px] font-bold text-black uppercase tracking-wider flex items-center gap-0.5 z-10">
                              <Flame className="w-2 h-2 fill-black text-black" />
                              Top Sell
                            </span>
                          )}
                        </div>
                      );

                      return (
                        <div
                          key={sp.id}
                          className="group/row print-list-card print-product-card bg-white text-black border-b border-slate-300/90 overflow-hidden flex items-stretch hover:bg-[#F9FEFD] transition-colors"
                        >
                          {/* Left: Product Image + Click Image Link (matched to QuotationFormalDocument) */}
                          {showImage &&
                            (hasClickableLink && productUrl ? (
                              <a
                                href={productUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                title={productUrl}
                                className="self-stretch shrink-0 flex no-underline hover:opacity-85 transition-opacity"
                              >
                                {listImageBox}
                              </a>
                            ) : (
                              listImageBox
                            ))}

                          {/* Center: Information & Bullet List (10.5px title + 8.5px specs — matched to Quotation) */}
                          <div className="flex-1 min-w-0 px-2.5 py-2 sm:px-3 sm:py-2.5 flex flex-col justify-center">
                            {/* Product Name + Hover Circular +/- Actions (matched to QuotationFormalDocument) */}
                            <div className="flex items-start justify-between gap-1.5 mb-1">
                              <div className="flex items-center gap-1.5 flex-wrap min-w-0 flex-1">
                                <h4
                                  className="text-[10.5px] font-bold text-black leading-snug"
                                  title={sp.name}
                                >
                                  {sp.name}
                                </h4>
                                {!showImage && hasClickableLink && productUrl && (
                                  <a
                                    href={productUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    title={productUrl}
                                    className="inline-flex items-center gap-0.5 px-1.5 py-[1px] rounded bg-[#E6F9F7] text-[#006B63] hover:bg-[#00C4B4]/20 text-[7.5px] font-semibold leading-tight tracking-tight whitespace-nowrap no-underline"
                                  >
                                    <span>Product Page</span>
                                    <ExternalLink className="w-2 h-2" />
                                  </a>
                                )}
                                {!showImage && showTopSell && isBestSelling && (
                                  <span className="inline-flex items-center gap-0.5 px-1.5 py-[1px] rounded-full bg-[#C7F33C] border border-black text-[7.5px] font-bold text-black uppercase tracking-wider">
                                    <Flame className="w-2 h-2 fill-black text-black" />
                                    Top Sell
                                  </span>
                                )}
                              </div>
                              <div className="print-hidden opacity-0 group-hover/row:opacity-100 group-focus-within/row:opacity-100 flex items-center gap-1 shrink-0 transition-opacity duration-150">
                                <button
                                  type="button"
                                  onClick={handleOpenCatalogPicker}
                                  className="w-5 h-5 rounded-full bg-[#E6F9F7] text-[#00756B] hover:bg-[#00C4B4] hover:text-white flex items-center justify-center transition-colors cursor-pointer"
                                  title="Add FG product"
                                  aria-label="Add FG product"
                                >
                                  <Plus className="w-3 h-3 stroke-[2.5]" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleRemoveCatalogProduct(sp.id)}
                                  className="w-5 h-5 rounded-full bg-red-50 text-red-600 hover:bg-red-600 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
                                  title={`Remove ${sp.name} from catalog`}
                                  aria-label={`Remove ${sp.name}`}
                                >
                                  <Minus className="w-3 h-3 stroke-[2.5]" />
                                </button>
                              </div>
                            </div>

                            {/* Bullets List */}
                            <div className="text-[8.5px] leading-[1.32] text-[#1F2937] print:text-black space-y-[1px]">
                              {/* Type */}
                              {showType && (
                                <div className="flex items-start">
                                  <BulletIcon />
                                  <span>
                                    <span className="font-medium text-black">Type: </span>
                                    <span>{sp.category || "—"}</span>
                                  </span>
                                </div>
                              )}

                              {/* Formula Count & List */}
                              {showFormulas && formulaNames && (
                                <div className="flex items-start">
                                  <BulletIcon />
                                  <span>
                                    <strong className="font-semibold text-black">
                                      {formulaCount} {formulaCount === 1 ? "Formula:" : "Formulas:"}
                                    </strong>{" "}
                                    <span>{formulaNames}</span>
                                  </span>
                                </div>
                              )}

                              {/* HS-Code */}
                              {showHsCode && (
                                <div className="flex items-start">
                                  <BulletIcon />
                                  <span className="tabular-nums">
                                    <span className="font-medium text-black">HS-Code: </span>
                                    <span>{sp.hsCode || dp?.hsCode || "—"}</span>
                                  </span>
                                </div>
                              )}

                              {/* Carton Gross Weight */}
                              {showCartonGrossWeight && (
                                <div className="flex items-start">
                                  <BulletIcon />
                                  <span className="tabular-nums">
                                    <span className="font-medium text-black">Carton Gross Weight: </span>
                                    <span>
                                      {grossWeight ? `${Number(grossWeight.toFixed(2))} kg` : "—"}
                                    </span>
                                  </span>
                                </div>
                              )}

                              {/* Carton Dimension with cm */}
                              {showCartonDimension && (
                                <div className="flex items-start">
                                  <BulletIcon />
                                  <span className="tabular-nums">
                                    <span className="font-medium text-black">Carton Dimension: </span>
                                    <span>{formatDimension(dimension)}</span>
                                  </span>
                                </div>
                              )}

                              {/* Carton Quantity */}
                              {showCartonQuantity && (
                                <div className="flex items-start">
                                  <BulletIcon />
                                  <span className="tabular-nums">
                                    <span className="font-medium text-black">Carton Quantity: </span>
                                    <span>
                                      {cartonQty ? `${cartonQty} pcs` : "—"}
                                    </span>
                                  </span>
                                </div>
                              )}

                              {/* Container Capacity (both 20ft & 40ft with units) */}
                              {showCbmContainer && numericCbm > 0 && (
                                <div className="flex items-start">
                                  <BulletIcon />
                                  <span className="tabular-nums">
                                    <span className="font-medium text-black">Container Capacity: </span>
                                    <span>
                                      20ft: {cartons20ft.toLocaleString()} ctn · 40ft: {cartons40ft.toLocaleString()} ctn
                                    </span>
                                  </span>
                                </div>
                              )}
                            </div>
                          </div>

                          {/* Right: Quotation Price Column (Seamless Manual Inline Editing) */}
                          <div className="print-price-panel w-40 sm:w-44 shrink-0 bg-[#F7FAFA] border-l border-slate-200/80 px-2.5 py-2 sm:px-3 sm:py-2.5 flex flex-col justify-start">
                            {(showExportPrice || (showStepPrice && showOnlyStep !== null)) && (
                              <div className="flex flex-col items-end text-right">
                                <span className="text-[8px] uppercase font-bold text-[#00756B] tracking-wider">
                                  Quotation Price
                                </span>

                                <div className="flex flex-col items-end">
                                  <div className="flex items-baseline gap-0.5 mt-0.5 tabular-nums">
                                    <span className="inline-flex items-baseline">
                                      {catalogCurrency === "USD" && (
                                        <span className="text-[13px] sm:text-[14px] font-black text-black tracking-tight leading-tight">
                                          $
                                        </span>
                                      )}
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
                                          className="print-manual-input text-right text-[13px] sm:text-[14px] font-black text-black tracking-tight leading-tight bg-transparent border-0 outline-none p-0 hover:bg-[#00C4B4]/10 focus:bg-[#00C4B4]/12 rounded transition-colors cursor-text tabular-nums"
                                          title="Click to edit quotation price"
                                        />
                                      ) : (
                                        <span className="text-[13px] sm:text-[14px] font-black text-black tracking-tight leading-tight">
                                          {formatCatalogPriceNumber(finalExportPrice, catalogCurrency)}
                                        </span>
                                      )}
                                      {catalogCurrency === "THB" && (
                                        <span className="text-[13px] sm:text-[14px] font-black text-black tracking-tight leading-tight ml-0.5">
                                          ฿
                                        </span>
                                      )}
                                    </span>
                                    <span className="text-[8.5px] text-[#1F2937] print:text-black font-medium">/pc</span>
                                  </div>
                                  <div className="text-[7.5px] text-slate-500 print:text-black font-medium uppercase tracking-wide">
                                    Ex-Factory · {catalogCurrency}
                                  </div>
                                </div>
                              </div>
                            )}

                            {/* Step Price Schedule */}
                            {showStepPrice && showOnlyStep === null && displayedTiers.length > 0 && (
                              <div className="mt-1.5 pt-1.5 border-t border-slate-200/90 w-full space-y-0.5">
                                <div className="flex items-center justify-between text-[8px] uppercase font-bold text-[#00756B] tracking-wider">
                                  <span>Step Tier</span>
                                  <span>Rate / pc</span>
                                </div>
                                <div>
                                  {displayedTiers.map((tier, idx) => {
                                    const tierPrice = resolveTierPrice(idx, tier.discountPercent);

                                    return (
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
                                        <div className="flex items-center">
                                          {catalogCurrency === "USD" && (
                                            <span className="text-[8.5px] font-bold text-[#00756B]">$</span>
                                          )}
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
                                              className="print-manual-input text-right text-[8.5px] font-bold text-[#00756B] bg-transparent border-0 outline-none p-0 hover:bg-[#00C4B4]/10 focus:bg-[#00C4B4]/12 rounded transition-colors cursor-text tabular-nums"
                                              title="Click to edit step price"
                                            />
                                          ) : (
                                            <span className="font-bold text-[#00756B]">
                                              {formatCatalogPriceNumber(tierPrice, catalogCurrency)}
                                            </span>
                                          )}
                                          {catalogCurrency === "THB" && (
                                            <span className="text-[8.5px] font-bold text-[#00756B] ml-0.5">฿</span>
                                          )}
                                        </div>
                                      </div>
                                    );
                                  })}
                                </div>
                              </div>
                            )}

                            {/* Exclusive Distributor: Show 5% Support Badge */}
                            {showExclusiveDistributor && (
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

                  {/* Inline Add FG Product button below list (Hidden in Print — matched to Quotation) */}
                  <div className="print-hidden pt-1 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleOpenCatalogPicker}
                      className="inline-flex items-center gap-1.5 text-[9.5px] font-semibold text-[#00756B] hover:text-[#005850] px-2 py-0.5 rounded-full hover:bg-[#E6F9F7] transition-colors cursor-pointer"
                    >
                      <span className="w-4 h-4 rounded-full bg-[#E6F9F7] text-[#00756B] inline-flex items-center justify-center">
                        <Plus className="w-2.5 h-2.5 stroke-[2.5]" />
                      </span>
                      <span>Add FG Product</span>
                    </button>
                  </div>

                  {/* Document Footer (8.5px — matched to QuotationFormalDocument) */}
                  {showDocFooter && (
                    <div className="pt-1.5 mt-3 border-t border-slate-400 flex flex-col sm:flex-row items-center justify-between text-[8.5px] text-[#1F2937] print:text-black gap-1.5">
                      <div>
                        * Preliminary price quotation &amp; commercial specifications for business discussion. Subject to final agreement.
                      </div>
                      <div className="font-medium shrink-0 tabular-nums">
                        Date: {new Date().toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" })} · Valid: 30 days · {sortedProducts.length} Items · SB Interlab Co., Ltd.
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Catalog Mode FG Product Picker Modal (same 2-column picker UX as Quotation) */}
              {docMode === "catalog" && (
                <QuotationFgProductPicker
                  isOpen={isCatalogPickerOpen}
                  mode="add"
                  selectionScope="product"
                  products={catalogPickerProducts}
                  detailsCache={detailsCache}
                  onEnsureProductOverview={ensureProductOverview}
                  isLoading={isLoadingMasterProducts}
                  existingProductIds={existingCatalogProductIds}
                  onToggleCatalogProduct={handleToggleCatalogProduct}
                  onAddCatalogProducts={handleAddCatalogProducts}
                  onClearCatalogProducts={handleClearCatalogProducts}
                  onClose={() => setIsCatalogPickerOpen(false)}
                />
              )}

              {/* Catalog Save / Naming Modal */}
              {docMode === "catalog" && isSaveCatalogModalOpen && (
                <CatalogSaveModal
                  initialName={saveCatalogInitialName}
                  editingCatalog={editingCatalog}
                  itemCount={effectiveSelectedProducts.length}
                  currency={catalogCurrency}
                  exchangeRate={catalogExchangeRate}
                  layoutMode={layoutMode}
                  isSaving={isSavingCatalog}
                  error={saveCatalogError}
                  onConfirm={handleConfirmSaveCatalog}
                  onClose={() => setIsSaveCatalogModalOpen(false)}
                />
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
