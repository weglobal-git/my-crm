"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { arrayMove } from "@dnd-kit/sortable";
import { QuoteStatus } from "@prisma/client";
import {
  DEFAULT_USD_THB_RATE,
  ProductListItemDTO,
  ProductOverviewDTO,
  detectAccountCurrency,
  detectCustomerPriceCurrency,
  parsePriceConditions,
  resolveCatalogPrintProductVariants,
  resolveUnifiedPrice,
} from "@/lib/product/product-dto";
import { getLiveUsdThbRate, getProductsWithFilters } from "@/lib/actions/product";
import {
  checkDocumentNumberAvailable,
  createQuotation,
  getCustomerLastQuotedPrices,
  getNextDocumentNumber,
  getQuotationCustomers,
  getQuotationSalesReps,
  syncQuotationPricesToCompanyPrice,
  updateQuotation,
} from "@/lib/actions/quotation";
import {
  CustomerLastQuotedPriceDTO,
  DEFAULT_BANK_ACCOUNT,
  DEFAULT_IMPORTANT_NOTES,
  DEFAULT_QUOTATION_LAYOUT_OPTIONS,
  FREE_KEY_CHARGE_PRESETS,
  FreeKeyCategory,
  QUOTATION_DOCUMENT_TYPE_META,
  QuotationBankAccount,
  QuotationCurrency,
  QuotationCustomerOptionDTO,
  QuotationCustomerSnapshot,
  QuotationDetailDTO,
  QuotationDiscountType,
  QuotationDocumentType,
  QuotationItemInput,
  QuotationLayoutOptions,
  QuotationSalesRepOptionDTO,
  RequoteSeed,
  RequoteWarningDTO,
  buildStepTierSnapshots,
  calculateFormalDocumentFinancials,
  calculateQuotationLineTotals,
  compareCustomerVsExportPrice,
  convertThbToQuoteCurrency,
  normalizeFreeKeyCategory,
  sanitizeDocumentNumber,
} from "@/lib/quotation/quotation-dto";
import {
  FormalDocumentData,
  FormalDocumentEditHandlers,
  FormalDocumentRowView,
} from "./QuotationFormalDocument";
import {
  AiCatalogProductSummary,
  AiQuickQuoteAppliedItem,
} from "@/lib/quotation/quotation-ai-parser";

type ComposerRowPriceMode = "AUTO" | "EXPORT_STEP" | "COMPANY_PRICE" | "MANUAL";

interface ComposerRowState {
  rowKey: string;
  itemType: "PRODUCT" | "FREE_KEY";
  freeKeyCategory: FreeKeyCategory;
  productId: string | null;
  selectedVariantId: string | null;
  customProductName: string | null;
  customThaiDescription: string | null;
  customHsCode: string | null;
  customCartonDim: string | null;
  cartons: number; // #CTN
  directUnits: number; // Units when cartons === 0
  manualNetWeightOverride: number | null;
  manualWeightOverride: number | null;
  manualCbmOverride: number | null;
  priceMode: ComposerRowPriceMode;
  manualUnitPrice: number | null; // In active currency
  // Snapshot fallbacks for requote rows whose live product was deleted or free-key
  freeKeyName: string;
  freeKeySubNote: string;
}

interface UseFormalQuotationComposerParams {
  isActive: boolean;
  selectedProducts: ProductListItemDTO[];
  allProducts?: ProductListItemDTO[];
  detailsCache: Record<string, ProductOverviewDTO>;
  onEnsureProductOverview?: (productId: string) => void;
  preparedByDefault: string;
  preparedByUserId?: string | null;
  defaultCompanyId?: string | null;
  defaultOpportunityId?: string | null;
  initialAiAppliedItems?: {
    items: AiQuickQuoteAppliedItem[];
    catalogProducts: AiCatalogProductSummary[];
  } | null;
  initialQuotationSeed?: RequoteSeed | null;
  onQuotationSaved?: (quotation: QuotationDetailDTO) => void;
}

let rowCounter = 1;
function makeRowKey(prefix: string): string {
  rowCounter += 1;
  return `${prefix}_${Date.now()}_${rowCounter}`;
}

function cleanWebsiteUrl(url?: string | null): string | null {
  if (!url) return null;
  const cleaned = url.replace(/(?:^|#|\?)gw=\d+(?:\.\d+)?/gi, "").trim();
  return /^https?:\/\//i.test(cleaned) ? cleaned : null;
}

export function useFormalQuotationComposer({
  isActive,
  selectedProducts,
  allProducts = [],
  detailsCache,
  onEnsureProductOverview,
  preparedByDefault,
  preparedByUserId = null,
  defaultCompanyId = null,
  defaultOpportunityId = null,
  initialAiAppliedItems = null,
  initialQuotationSeed = null,
  onQuotationSaved,
}: UseFormalQuotationComposerParams) {
  // Edit-in-place state vs Revision lineage (supports both initial seed and live History -> Builder handoffs)
  const [editingQuotation, setEditingQuotation] = useState<{
    id: string;
    quoteNumber: string;
  } | null>(
    initialQuotationSeed?.editQuotationId
      ? {
          id: initialQuotationSeed.editQuotationId,
          quoteNumber: initialQuotationSeed.sourceQuoteNumber || "",
        }
      : null
  );
  const [activeRevision, setActiveRevision] = useState<{
    id: string;
    quoteNumber: string;
  } | null>(
    initialQuotationSeed?.revisionOfId
      ? {
          id: initialQuotationSeed.revisionOfId,
          quoteNumber: initialQuotationSeed.revisionOfQuoteNumber || "",
        }
      : null
  );

  // Document identity
  const [documentType, setDocumentType] = useState<QuotationDocumentType>(
    initialQuotationSeed?.documentType || "QUOTATION"
  );
  const [documentNumber, setDocumentNumber] = useState<string>(
    initialQuotationSeed?.editQuotationId
      ? initialQuotationSeed.sourceQuoteNumber || ""
      : ""
  );
  const [isCustomDocumentNumber, setIsCustomDocumentNumber] = useState<boolean>(
    Boolean(initialQuotationSeed?.editQuotationId && initialQuotationSeed?.sourceQuoteNumber)
  );
  const [documentNumberConflict, setDocumentNumberConflict] = useState<string | null>(null);
  const [documentDate, setDocumentDate] = useState<string>(() =>
    initialQuotationSeed?.editQuotationId && initialQuotationSeed?.sourceDocumentDate
      ? initialQuotationSeed.sourceDocumentDate.slice(0, 10)
      : new Date().toISOString().slice(0, 10)
  );
  const [termOfDelivery, setTermOfDelivery] = useState<string>(
    initialQuotationSeed?.incoterm || "FACTORY EX-WORK"
  );
  const [shippedFrom, setShippedFrom] = useState<string>(
    initialQuotationSeed?.shippedFrom || "Bangkok, Thailand"
  );
  const [shippedTo, setShippedTo] = useState<string>(
    initialQuotationSeed?.shippedTo || ""
  );
  const [preparedBy, setPreparedBy] = useState<string>(
    initialQuotationSeed?.preparedBy || preparedByDefault
  );
  const [salesReps, setSalesReps] = useState<QuotationSalesRepOptionDTO[]>([]);
  const salesRepsLoadedRef = useRef(false);
  const [selectedSalesOwnerId, setSelectedSalesOwnerId] = useState<string | null>(
    initialQuotationSeed?.salesOwnerId || preparedByUserId || null
  );

  // Customer & CRM Account
  const [customers, setCustomers] = useState<QuotationCustomerOptionDTO[]>([]);
  const [isLoadingCustomers, setIsLoadingCustomers] = useState(false);
  const customersLoadedRef = useRef(false);
  const [customerPickerFocusTick, setCustomerPickerFocusTick] = useState(0);
  const [selectedCustomerId, setSelectedCustomerId] = useState<string | null>(
    initialQuotationSeed?.companyId || defaultCompanyId || null
  );
  const [selectedContactId, setSelectedContactId] = useState<string | null>(
    initialQuotationSeed?.contactId || null
  );
  const [selectedOpportunityId, setSelectedOpportunityId] = useState<string | null>(
    initialQuotationSeed?.opportunityId || defaultOpportunityId || null
  );
  const didHydrateDefaultCustomerRef = useRef(false);
  const didApplyInitialAiItemsRef = useRef(false);
  const [customerLastQuotedPrices, setCustomerLastQuotedPrices] = useState<
    CustomerLastQuotedPriceDTO[]
  >([]);
  const [requoteWarnings, setRequoteWarnings] = useState<RequoteWarningDTO[]>(
    initialQuotationSeed?.warnings || []
  );
  const [customerFields, setCustomerFields] = useState<
    Omit<QuotationCustomerSnapshot, "companyId">
  >(() =>
    initialQuotationSeed?.customerSnapshot
      ? {
          companyName: initialQuotationSeed.customerSnapshot.companyName,
          contactName: initialQuotationSeed.customerSnapshot.contactName,
          email: initialQuotationSeed.customerSnapshot.email,
          phone: initialQuotationSeed.customerSnapshot.phone,
          address: initialQuotationSeed.customerSnapshot.address,
          country: initialQuotationSeed.customerSnapshot.country,
          taxId: initialQuotationSeed.customerSnapshot.taxId || null,
        }
      : {
          companyName: "",
          contactName: "",
          email: "",
          phone: "",
          address: "",
          country: "",
          taxId: "",
        }
  );

  // Currency, discount, VAT
  const [currency, setCurrency] = useState<QuotationCurrency>(
    initialQuotationSeed?.currency || "THB"
  );
  const [exchangeRate, setExchangeRate] = useState<number>(
    initialQuotationSeed?.exchangeRate || DEFAULT_USD_THB_RATE
  );
  const [useCustomerPrices, setUseCustomerPrices] = useState<boolean>(false);
  const [discountType, setDiscountType] = useState<QuotationDiscountType>(
    initialQuotationSeed?.discountType || "NONE"
  );
  const [discountValue, setDiscountValue] = useState<number>(
    initialQuotationSeed?.discountValue || 0
  );
  const [discountLabel, setDiscountLabel] = useState<string>(
    initialQuotationSeed?.discountLabel || ""
  );
  const [vatRate, setVatRate] = useState<number>(initialQuotationSeed?.vatRate || 0);

  // Shipment, Payment, Bank, Remarks, Important Notes
  const [countryOfOrigin, setCountryOfOrigin] = useState<string>(
    initialQuotationSeed?.countryOfOrigin || "Thailand"
  );
  const [shippingMark, setShippingMark] = useState<string>(
    initialQuotationSeed?.shippingMark || ""
  );
  const [paymentTerm, setPaymentTerm] = useState<string>(
    initialQuotationSeed?.paymentTerm || "100% Before Loading"
  );
  const [bankAccount, setBankAccount] = useState<QuotationBankAccount | null>(
    initialQuotationSeed?.bankAccount || DEFAULT_BANK_ACCOUNT
  );
  const [remarks, setRemarks] = useState<string>(initialQuotationSeed?.note || "");
  const [importantNotes, setImportantNotes] = useState<string[]>(
    initialQuotationSeed?.importantNotes && initialQuotationSeed.importantNotes.length > 0
      ? initialQuotationSeed.importantNotes
      : [...DEFAULT_IMPORTANT_NOTES]
  );

  // Layout options
  const [layoutOptions, setLayoutOptions] = useState<QuotationLayoutOptions>(() => {
    const base = initialQuotationSeed?.layoutOptions
      ? { ...DEFAULT_QUOTATION_LAYOUT_OPTIONS, ...initialQuotationSeed.layoutOptions }
      : { ...DEFAULT_QUOTATION_LAYOUT_OPTIONS };
    const docMeta =
      QUOTATION_DOCUMENT_TYPE_META[initialQuotationSeed?.documentType || "QUOTATION"];
    if (docMeta.hidePricingByDefault && !initialQuotationSeed?.layoutOptions) {
      return {
        ...base,
        showPricingColumns: false,
        showPaymentTerms: false,
        showBankAccount: false,
      };
    }
    return base;
  });

  // Rows (1 row per Product by default, plus any split formulas or free-key items)
  const [rows, setRows] = useState<ComposerRowState[]>(() => {
    if (initialQuotationSeed && initialQuotationSeed.items.length > 0) {
      return initialQuotationSeed.items.map((item, idx) => {
        if (item.itemType === "FREE_KEY" || !item.productId) {
          return {
            rowKey: makeRowKey(`fk_${idx}`),
            itemType: "FREE_KEY" as const,
            freeKeyCategory: normalizeFreeKeyCategory(item.freeKeyCategory),
            productId: null,
            selectedVariantId: null,
            customProductName: null,
            customThaiDescription: null,
            customHsCode: null,
            customCartonDim: null,
            cartons: item.quantity || 0,
            directUnits: item.quantity > 0 ? 0 : item.units || 1,
            manualNetWeightOverride: item.totalNetWeight ?? null,
            manualWeightOverride: item.totalWeight ?? null,
            manualCbmOverride: item.totalCBM ?? null,
            priceMode: "MANUAL" as const,
            manualUnitPrice: item.unitPrice,
            freeKeyName: item.productNameSnapshot || "",
            freeKeySubNote: item.thaiDescriptionSnapshot || "",
          };
        }
        return {
          rowKey: makeRowKey(`prod_${item.productId}_${idx}`),
          itemType: "PRODUCT" as const,
          freeKeyCategory: "CUSTOM" as const,
          productId: item.productId,
          selectedVariantId: item.variantId || null,
          customProductName: null,
          customThaiDescription: null,
          customHsCode: null,
          customCartonDim: null,
          cartons: item.quantity || 0,
          directUnits: item.quantity > 0 ? 0 : item.units || 0,
          manualNetWeightOverride: null,
          manualWeightOverride: null,
          manualCbmOverride: null,
          priceMode: item.isManualPrice ? ("MANUAL" as const) : ("AUTO" as const),
          manualUnitPrice: item.isManualPrice ? item.unitPrice : null,
          freeKeyName: "",
          freeKeySubNote: "",
        };
      });
    }

    return selectedProducts.map((sp, idx) => ({
      rowKey: makeRowKey(`prod_${sp.id}_${idx}`),
      itemType: "PRODUCT" as const,
      freeKeyCategory: "CUSTOM" as const,
      productId: sp.id,
      selectedVariantId: null,
      customProductName: null,
      customThaiDescription: null,
      customHsCode: null,
      customCartonDim: null,
      cartons: 0,
      directUnits: 1,
      manualNetWeightOverride: null,
      manualWeightOverride: null,
      manualCbmOverride: null,
      priceMode: "AUTO" as const,
      manualUnitPrice: null,
      freeKeyName: "",
      freeKeySubNote: "",
    }));
  });

  // Save & print status
  const [savedQuotation, setSavedQuotation] = useState<QuotationDetailDTO | null>(null);
  const [hasEditedDraft, setHasEditedDraft] = useState(false);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [isSyncingPrices, setIsSyncingPrices] = useState(false);
  const [syncPricesResult, setSyncPricesResult] = useState<{
    syncedCount: number;
    productCount: number;
  } | null>(null);
  const [syncPricesError, setSyncPricesError] = useState<string | null>(null);
  const pendingPrintRef = useRef(false);

  // Sync newly added selectedProducts if none seeded yet (keyed by ID list so unstable
  // array references with identical product IDs never trigger redundant setRows loops)
  const selectedProductsRef = useRef(selectedProducts);
  selectedProductsRef.current = selectedProducts;
  const selectedProductIdsKey = useMemo(
    () => selectedProducts.map((sp) => sp.id).join(","),
    [selectedProducts]
  );

  useEffect(() => {
    if (initialQuotationSeed || !selectedProductIdsKey) return;
    const currentSelected = selectedProductsRef.current;
    setRows((prev) => {
      const existingProductIds = new Set(
        prev.filter((r) => r.itemType === "PRODUCT" && r.productId).map((r) => r.productId)
      );
      const missing = currentSelected.filter((sp) => !existingProductIds.has(sp.id));
      if (missing.length === 0) return prev;
      return [
        ...prev,
        ...missing.map((sp, idx) => ({
          rowKey: makeRowKey(`prod_${sp.id}_${idx}`),
          itemType: "PRODUCT" as const,
          freeKeyCategory: "CUSTOM" as const,
          productId: sp.id,
          selectedVariantId: null,
          customProductName: null,
          customThaiDescription: null,
          customHsCode: null,
          customCartonDim: null,
          cartons: 0,
          directUnits: 1,
          manualNetWeightOverride: null,
          manualWeightOverride: null,
          manualCbmOverride: null,
          priceMode: "AUTO" as const,
          manualUnitPrice: null,
          freeKeyName: "",
          freeKeySubNote: "",
        })),
      ];
    });
  }, [selectedProductIdsKey, initialQuotationSeed]);

  // Lazy-load CRM customers & Export Sales Reps when Quotation mode becomes active
  useEffect(() => {
    if (!isActive) return;
    let mounted = true;
    if (!customersLoadedRef.current) {
      setIsLoadingCustomers(true);
      getQuotationCustomers()
        .then((list) => {
          if (mounted) {
            setCustomers(list);
            customersLoadedRef.current = true;
            setIsLoadingCustomers(false);
          }
        })
        .catch((err) => {
          console.error("Failed to fetch quotation customers:", err);
          if (mounted) setIsLoadingCustomers(false);
        });
    }
    if (!salesRepsLoadedRef.current) {
      getQuotationSalesReps()
        .then((reps) => {
          if (!mounted) return;
          setSalesReps(reps);
          salesRepsLoadedRef.current = true;
          if (reps.length > 0) {
            const preferred =
              (selectedSalesOwnerId
                ? reps.find((r) => r.id === selectedSalesOwnerId)
                : null) ||
              (preparedByUserId ? reps.find((r) => r.id === preparedByUserId) : null) ||
              reps[0];
            if (preferred) {
              setSelectedSalesOwnerId(preferred.id);
              setPreparedBy(preferred.name);
            }
          }
        })
        .catch((err) => {
          console.error("Failed to fetch export sales reps:", err);
        });
    }
    return () => {
      mounted = false;
    };
  }, [isActive, preparedByUserId, selectedSalesOwnerId]);

  // Hydrate CRM Account details when launched with defaultCompanyId (e.g. from /pipeline Deal Drawer)
  useEffect(() => {
    if (
      !defaultCompanyId ||
      initialQuotationSeed ||
      didHydrateDefaultCustomerRef.current ||
      customers.length === 0
    ) {
      return;
    }
    const cust = customers.find((c) => c.id === defaultCompanyId);
    if (!cust) return;
    didHydrateDefaultCustomerRef.current = true;
    const firstContact = cust.contacts[0] || null;
    const displayName = cust.displayName || cust.name;
    setSelectedCustomerId(cust.id);
    setSelectedContactId(firstContact?.id || null);
    if (defaultOpportunityId) {
      setSelectedOpportunityId(defaultOpportunityId);
    }
    setCustomerFields({
      companyName: displayName,
      contactName: firstContact?.name || displayName,
      email: firstContact?.email || cust.email || "",
      phone: firstContact?.phone || cust.phone || "",
      address: cust.address || "",
      country: cust.country || "",
      taxId: cust.taxId || "",
    });
    if (cust.country) {
      setShippedTo((prev) => prev || cust.country || "");
    }
  }, [customers, defaultCompanyId, defaultOpportunityId, initialQuotationSeed]);

  // Hydrate selectedContactId from loaded CRM contacts when re-quoting an existing document
  useEffect(() => {
    if (!selectedCustomerId || selectedContactId || customers.length === 0) return;
    const cust = customers.find((c) => c.id === selectedCustomerId);
    if (!cust || cust.contacts.length === 0) return;
    const matched = cust.contacts.find(
      (ct) =>
        customerFields.contactName &&
        ct.name.trim().toLowerCase() === customerFields.contactName.trim().toLowerCase()
    );
    if (matched) {
      setSelectedContactId(matched.id);
    }
  }, [customers, selectedCustomerId, selectedContactId, customerFields.contactName]);

  // Lazy-load customer's Last Quoted Prices whenever CRM customer changes
  useEffect(() => {
    if (!isActive || !selectedCustomerId) {
      setCustomerLastQuotedPrices([]);
      return;
    }
    let mounted = true;
    getCustomerLastQuotedPrices(selectedCustomerId)
      .then((rows) => {
        if (mounted) setCustomerLastQuotedPrices(rows);
      })
      .catch((err) => {
        console.error("Failed to fetch last quoted prices:", err);
        if (mounted) setCustomerLastQuotedPrices([]);
      });
    return () => {
      mounted = false;
    };
  }, [isActive, selectedCustomerId]);

  // Auto-generate sequential Document No. when active, or when documentType / documentDate changes (unless custom)
  const fetchAutoNumber = useCallback(
    async (docType: QuotationDocumentType, dateStr: string) => {
      try {
        const res = await getNextDocumentNumber(docType, dateStr);
        setDocumentNumber(res.documentNumber);
        setDocumentNumberConflict(null);
      } catch (err) {
        console.error("Failed to fetch next document number:", err);
      }
    },
    []
  );

  useEffect(() => {
    if (!isActive || isCustomDocumentNumber) return;
    void fetchAutoNumber(documentType, documentDate);
  }, [isActive, documentType, documentDate, isCustomDocumentNumber, fetchAutoNumber]);

  // Debounced live duplicate check whenever user edits custom Document No.
  useEffect(() => {
    if (!isActive || !isCustomDocumentNumber) {
      setDocumentNumberConflict(null);
      return;
    }
    const clean = sanitizeDocumentNumber(documentNumber);
    if (!clean) {
      setDocumentNumberConflict("Please enter a document number or click Auto.");
      return;
    }
    if (
      (savedQuotation && savedQuotation.quoteNumber === clean && !hasUnsavedChanges) ||
      (editingQuotation &&
        editingQuotation.quoteNumber.toLowerCase() === clean.toLowerCase())
    ) {
      setDocumentNumberConflict(null);
      return;
    }

    let cancelled = false;
    const timer = setTimeout(() => {
      checkDocumentNumberAvailable(
        clean,
        documentType,
        documentDate,
        editingQuotation?.id || null
      )
        .then((res) => {
          if (cancelled) return;
          if (!res.available) {
            setDocumentNumberConflict(
              `Document number "${res.normalized}" already exists (suggested: ${res.suggested})`
            );
          } else {
            setDocumentNumberConflict(null);
          }
        })
        .catch(() => {
          // Server will still enforce uniqueness on save
        });
    }, 300);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [
    isActive,
    isCustomDocumentNumber,
    documentNumber,
    documentType,
    documentDate,
    savedQuotation,
    hasUnsavedChanges,
  ]);

  // Fetch live USD rate on demand
  const fxFetchedRef = useRef(false);
  useEffect(() => {
    if (!isActive || currency !== "USD" || fxFetchedRef.current) return;
    fxFetchedRef.current = true;
    getLiveUsdThbRate()
      .then((rate) => {
        if (rate && rate > 0) setExchangeRate(rate);
      })
      .catch(() => {});
  }, [isActive, currency]);

  // Trigger print immediately after React commits persisted documentNumber to DOM
  useEffect(() => {
    if (!pendingPrintRef.current || !savedQuotation) return;
    pendingPrintRef.current = false;
    const raf = requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        window.print();
      });
    });
    return () => cancelAnimationFrame(raf);
  }, [savedQuotation]);

  const markDirty = useCallback(() => {
    setSaveError(null);
    setHasEditedDraft(true);
    setHasUnsavedChanges((prev) => (savedQuotation ? true : prev));
  }, [savedQuotation]);

  // 2-Column FG Product & Formula Picker state (supports Add, Insert-After, and Replace modes)
  const [fgPickerState, setFgPickerState] = useState<{
    open: boolean;
    mode: "add" | "replace";
    afterRowKey?: string;
    targetRowKey?: string;
    initialProductId?: string | null;
    initialVariantId?: string | null;
  }>({ open: false, mode: "add" });
  const [extraProductsById, setExtraProductsById] = useState<
    Record<string, ProductListItemDTO>
  >({});
  const [fetchedCatalogProducts, setFetchedCatalogProducts] = useState<
    ProductListItemDTO[]
  >([]);
  const [isLoadingFgCatalog, setIsLoadingFgCatalog] = useState(false);
  const catalogFetchedRef = useRef(false);

  // Always lazy-load the full unfiltered Master FG catalog (ON + OFF) when picker opens,
  // regardless of whether the parent /product page passed a filtered/tab-scoped subset.
  useEffect(() => {
    if (!fgPickerState.open || catalogFetchedRef.current) {
      return;
    }
    let mounted = true;
    catalogFetchedRef.current = true;
    setIsLoadingFgCatalog(true);
    getProductsWithFilters({ status: "ALL", pageSize: 1000 })
      .then((res) => {
        if (mounted && res?.products) {
          setFetchedCatalogProducts(res.products);
        }
      })
      .catch((err) => {
        console.error("Failed to load FG products for quotation picker:", err);
        catalogFetchedRef.current = false;
      })
      .finally(() => {
        if (mounted) setIsLoadingFgCatalog(false);
      });
    return () => {
      mounted = false;
    };
  }, [fgPickerState.open]);

  const availableFgProducts = useMemo(() => {
    const map = new Map<string, ProductListItemDTO>();
    allProducts.forEach((p) => map.set(p.id, p));
    fetchedCatalogProducts.forEach((p) => {
      if (!map.has(p.id)) map.set(p.id, p);
    });
    selectedProducts.forEach((p) => {
      if (!map.has(p.id)) map.set(p.id, p);
    });
    Object.values(extraProductsById).forEach((p) => {
      if (!map.has(p.id)) map.set(p.id, p);
    });
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [allProducts, fetchedCatalogProducts, selectedProducts, extraProductsById]);

  const existingFgProductIds = useMemo(
    () =>
      new Set(
        rows
          .filter((r) => r.itemType === "PRODUCT" && Boolean(r.productId))
          .map((r) => r.productId as string)
      ),
    [rows]
  );

  const productById = useMemo(() => {
    const map = new Map<string, ProductListItemDTO>();
    availableFgProducts.forEach((p) => map.set(p.id, p));
    selectedProducts.forEach((p) => map.set(p.id, p));
    Object.values(extraProductsById).forEach((p) => map.set(p.id, p));
    return map;
  }, [availableFgProducts, selectedProducts, extraProductsById]);

  // Detect saved CompanyPrice entries (variant-specific + product-level fallback) for the selected customer
  const customerSavedPriceInfo = useMemo(() => {
    const byVariantId = new Map<string, { price: number; rawCurrency: QuotationCurrency }>();
    const byProductId = new Map<string, { price: number; rawCurrency: QuotationCurrency }>();
    if (!selectedCustomerId) {
      return {
        byVariantId,
        byProductId,
        detectedCurrency: "THB" as QuotationCurrency,
        count: 0,
      };
    }

    const samples: Array<{ price: number; baseCostThb: number; exportPriceThb: number }> = [];
    const productEntries: Array<{
      productId: string;
      price: number;
      baseCostThb: number;
      exportPriceThb: number;
    }> = [];
    const variantEntries: Array<{
      variantId: string;
      price: number;
      baseCostThb: number;
      exportPriceThb: number;
    }> = [];

    const activeProductIds = Array.from(existingFgProductIds);
    for (const pid of activeProductIds) {
      const sp = productById.get(pid);
      if (!sp) continue;
      const dp = detailsCache[sp.id];
      const variants = dp?.variants || [];
      const matching: number[] = [];
      let sampleCost = 0;
      let sampleExport = sp.minPrice || 0;
      for (const v of variants) {
        if (v.productCost && v.productCost > 0 && sampleCost === 0) sampleCost = v.productCost;
        if (v.price > 0 && sampleExport === 0) sampleExport = v.price;
        for (const cp of v.customPrices || []) {
          if (cp.companyId === selectedCustomerId && cp.price > 0) {
            matching.push(cp.price);
            variantEntries.push({
              variantId: v.id,
              price: cp.price,
              baseCostThb: v.productCost || sampleCost,
              exportPriceThb: v.price || sampleExport,
            });
          }
        }
      }
      if (matching.length > 0) {
        const unified = resolveUnifiedPrice(matching);
        if (unified > 0) {
          samples.push({ price: unified, baseCostThb: sampleCost, exportPriceThb: sampleExport });
          productEntries.push({
            productId: sp.id,
            price: unified,
            baseCostThb: sampleCost,
            exportPriceThb: sampleExport,
          });
        }
      }
    }

    const detectedCurrency: QuotationCurrency =
      samples.length > 0 ? detectAccountCurrency(samples) : "THB";

    for (const entry of productEntries) {
      const itemCur = detectCustomerPriceCurrency(
        entry.price,
        entry.baseCostThb,
        entry.exportPriceThb
      );
      byProductId.set(entry.productId, {
        price: entry.price,
        rawCurrency: itemCur || detectedCurrency,
      });
    }

    for (const entry of variantEntries) {
      const itemCur = detectCustomerPriceCurrency(
        entry.price,
        entry.baseCostThb,
        entry.exportPriceThb
      );
      byVariantId.set(entry.variantId, {
        price: entry.price,
        rawCurrency: itemCur || detectedCurrency,
      });
    }

    return {
      byVariantId,
      byProductId,
      detectedCurrency,
      count: byProductId.size,
    };
  }, [selectedCustomerId, existingFgProductIds, productById, detailsCache]);

  const lastQuotedLookup = useMemo(() => {
    const byVariantId = new Map<string, CustomerLastQuotedPriceDTO>();
    const byProductId = new Map<string, CustomerLastQuotedPriceDTO>();
    for (const item of customerLastQuotedPrices) {
      if (item.variantId && !byVariantId.has(item.variantId)) {
        byVariantId.set(item.variantId, item);
      }
      if (item.productId && !byProductId.has(item.productId)) {
        byProductId.set(item.productId, item);
      }
    }
    return { byVariantId, byProductId };
  }, [customerLastQuotedPrices]);

  const selectedCustomer = useMemo(
    () => customers.find((c) => c.id === selectedCustomerId) || null,
    [customers, selectedCustomerId]
  );

  const crmCustomerBaseline = useMemo(() => {
    if (!selectedCustomer) return null;
    const matchedContact = selectedContactId
      ? selectedCustomer.contacts.find((ct) => ct.id === selectedContactId) || null
      : null;
    return {
      address: (selectedCustomer.address || "").trim(),
      email: (matchedContact?.email || selectedCustomer.email || "").trim(),
      phone: (matchedContact?.phone || selectedCustomer.phone || "").trim(),
      taxId: (selectedCustomer.taxId || "").trim(),
    };
  }, [selectedCustomer, selectedContactId]);

  const isCustomerInfoModifiedFromCrm = useMemo(() => {
    if (!crmCustomerBaseline) return false;
    return (
      (customerFields.address || "").trim() !== crmCustomerBaseline.address ||
      (customerFields.email || "").trim() !== crmCustomerBaseline.email ||
      (customerFields.phone || "").trim() !== crmCustomerBaseline.phone ||
      (customerFields.taxId || "").trim() !== crmCustomerBaseline.taxId
    );
  }, [crmCustomerBaseline, customerFields]);

  // Build computed rows + QuotationItemInputs + totals + dual-layer price comparison summary
  const {
    computedRows,
    itemInputs,
    totals,
    savedHigherThanExportCount,
    savedHigherUsingSavedCount,
  } = useMemo(() => {
    const viewRows: FormalDocumentRowView[] = [];
    const inputs: QuotationItemInput[] = [];
    let higherThanExportCount = 0;
    let higherUsingSavedCount = 0;

    rows.forEach((row, idx) => {
      if (row.itemType === "FREE_KEY") {
        const unitPrice = row.manualUnitPrice ?? 0;
        const calc = calculateQuotationLineTotals({
          baseUnitPrice: unitPrice,
          tiers: [],
          quantityCartons: row.cartons,
          directUnits: row.directUnits,
          cartonQuantity: 1,
          productNetWeight: null,
          cartonGrossWeight: null,
          cbm: null,
          applyStepTiers: false,
          manualNetWeightOverride: row.manualNetWeightOverride,
          manualWeightOverride: row.manualWeightOverride,
          manualCbmOverride: row.manualCbmOverride,
        });

        viewRows.push({
          rowKey: row.rowKey,
          itemType: "FREE_KEY",
          freeKeyCategory: row.freeKeyCategory,
          productId: null,
          variantId: null,
          selectedFormulaName: null,
          productName: row.freeKeyName,
          thaiDescription: row.freeKeySubNote,
          brand: null,
          category: null,
          imageUrl: null,
          websiteUrl: null,
          formulas: [],
          hsCode: "",
          cartonQty: null,
          netWeight: null,
          cartonGw: null,
          cartonDim: "",
          cbm: null,
          cartons: calc.quantityCartons,
          units: calc.totalPieces,
          ctnNwTotal: calc.lineNetWeightKg,
          ctnGwTotal: calc.lineWeightKg,
          cbmTotal: calc.lineCbm,
          unitPrice: calc.appliedUnitPrice,
          lineTotal: calc.lineTotal,
          isManualPrice: true,
          activePriceSource: "MANUAL",
        });

        inputs.push({
          sortOrder: idx,
          itemType: "FREE_KEY",
          freeKeyCategory: row.freeKeyCategory,
          productId: null,
          variantId: null,
          productNameSnapshot: row.freeKeyName.trim() || "Custom Item",
          formulaNameSnapshot: null,
          thaiDescriptionSnapshot: row.freeKeySubNote.trim() || null,
          brandSnapshot: null,
          categorySnapshot: null,
          imageUrlSnapshot: null,
          websiteUrlSnapshot: null,
          formulasSnapshot: [],
          hsCodeSnapshot: null,
          cartonQtySnapshot: null,
          netWeightSnapshot: null,
          cartonGwSnapshot: null,
          cartonDimSnapshot: null,
          cbmSnapshot: null,
          stepTiersSnapshot: [],
          quantity: calc.quantityCartons,
          units: calc.totalPieces,
          unitPrice: calc.appliedUnitPrice,
          discount: 0,
          totalPrice: calc.lineTotal,
          totalNetWeight: calc.lineNetWeightKg > 0 ? calc.lineNetWeightKg : null,
          totalWeight: calc.lineWeightKg > 0 ? calc.lineWeightKg : null,
          totalCBM: calc.lineCbm > 0 ? calc.lineCbm : null,
          isManualPrice: true,
        });
        return;
      }

      // PRODUCT row (unassigned placeholder FG row awaiting selection)
      if (!row.productId) {
        viewRows.push({
          rowKey: row.rowKey,
          itemType: "PRODUCT",
          productId: null,
          variantId: null,
          selectedFormulaName: null,
          productName: "",
          thaiDescription: "",
          brand: null,
          category: null,
          imageUrl: null,
          websiteUrl: null,
          formulas: [],
          availableVariants: [],
          hsCode: "",
          cartonQty: null,
          netWeight: null,
          cartonGw: null,
          cartonDim: "",
          cbm: null,
          cartons: 0,
          units: 0,
          ctnNwTotal: 0,
          ctnGwTotal: 0,
          cbmTotal: 0,
          unitPrice: 0,
          lineTotal: 0,
          isManualPrice: false,
          appliedTierLabel: null,
        });
        return;
      }

      // PRODUCT row (strictly bound to a specific in-stock formulation / variant)
      const sp = productById.get(row.productId);
      const dp = detailsCache[row.productId] || null;
      const fallbackSp = sp || {
        id: row.productId,
        name: row.customProductName || "Product",
        brand: null,
        category: null,
        description: row.customThaiDescription,
        websiteUrl: null,
        status: "AVAILABLE" as const,
        hsCode: row.customHsCode,
        cbm: null,
        cartonDimension: row.customCartonDim,
        cartonQuantity: null,
        cartonGrossWeight: null,
        minGrossWeight: null,
        variantCount: 0,
        starRating: 0,
        minPrice: 0,
        maxPrice: 0,
        primaryImageUrl: null,
        formulas: [],
        availableFormulas: [],
        createdAt: "",
        updatedAt: "",
        revision: "",
      };

      const { allVariants, selectableVariants, primaryVariant, formulaList } =
        resolveCatalogPrintProductVariants(fallbackSp, dp);

      const chosenVariant =
        row.selectedVariantId
          ? allVariants.find((v) => v.id === row.selectedVariantId) || primaryVariant
          : primaryVariant;

      const resolvedFormulaName = chosenVariant?.formula?.trim() || null;
      const showFormulaSuffix = Boolean(
        resolvedFormulaName &&
          resolvedFormulaName.toLowerCase() !== "standard" &&
          !fallbackSp.name.toLowerCase().includes(resolvedFormulaName.toLowerCase())
      );

      const defaultTitle = showFormulaSuffix
        ? `${fallbackSp.name} - ${resolvedFormulaName}`
        : fallbackSp.name;
      const productName = row.customProductName ?? defaultTitle;
      const selectedFormulaName = resolvedFormulaName;

      const thaiDescription =
        row.customThaiDescription ??
        chosenVariant?.thaiName ??
        dp?.description ??
        fallbackSp.description ??
        "";

      const hsCode = row.customHsCode ?? dp?.hsCode ?? fallbackSp.hsCode ?? "";
      const cartonQty = dp?.cartonQuantity ?? fallbackSp.cartonQuantity ?? null;
      const netWeight = chosenVariant?.netWeight ?? null;
      const cartonGw =
        chosenVariant?.cartonGrossWeight ??
        dp?.cartonGrossWeight ??
        fallbackSp.cartonGrossWeight ??
        fallbackSp.minGrossWeight ??
        null;
      const cartonDim =
        row.customCartonDim ?? dp?.cartonDimension ?? fallbackSp.cartonDimension ?? "";
      const cbm =
        typeof (dp?.cbm ?? fallbackSp.cbm) === "number"
          ? Number(dp?.cbm ?? fallbackSp.cbm)
          : parseFloat(String(dp?.cbm ?? fallbackSp.cbm ?? "")) || null;
      const imageUrl = chosenVariant?.imageUrl || fallbackSp.primaryImageUrl || null;
      const websiteUrl = cleanWebsiteUrl(dp?.websiteUrl || fallbackSp.websiteUrl);

      // 1. Live Export + Step Price in active currency
      const exportBaseThb = chosenVariant?.price || fallbackSp.minPrice || 0;
      const exportBasePrice =
        currency === "USD"
          ? convertThbToQuoteCurrency(exportBaseThb, "USD", exchangeRate)
          : exportBaseThb;
      const rawTiers = chosenVariant ? parsePriceConditions(chosenVariant.priceCondition) : [];
      const exportTierSnapshots = buildStepTierSnapshots(exportBasePrice, rawTiers);
      const exportPreviewCalc = calculateQuotationLineTotals({
        baseUnitPrice: exportBasePrice,
        tiers: exportTierSnapshots,
        quantityCartons: row.cartons,
        directUnits: row.directUnits,
        cartonQuantity: cartonQty,
        productNetWeight: netWeight,
        cartonGrossWeight: cartonGw,
        cbm,
        applyStepTiers: true,
        manualNetWeightOverride: row.manualNetWeightOverride,
        manualWeightOverride: row.manualWeightOverride,
        manualCbmOverride: row.manualCbmOverride,
      });
      const exportStepPrice = exportPreviewCalc.appliedUnitPrice;

      // 2. Saved Customer Contract Price (CompanyPrice) converted to active currency
      const savedEntry =
        (chosenVariant?.id
          ? customerSavedPriceInfo.byVariantId.get(chosenVariant.id)
          : undefined) || customerSavedPriceInfo.byProductId.get(row.productId);
      let savedCompanyPrice: number | null = null;
      if (savedEntry && savedEntry.price > 0) {
        if (savedEntry.rawCurrency === currency) {
          savedCompanyPrice = Math.round(savedEntry.price * 100) / 100;
        } else if (savedEntry.rawCurrency === "USD" && currency === "THB") {
          savedCompanyPrice = Math.round(savedEntry.price * exchangeRate * 100) / 100;
        } else {
          savedCompanyPrice = convertThbToQuoteCurrency(
            savedEntry.price,
            currency,
            exchangeRate
          );
        }
      }

      // 3. Compare CompanyPrice vs Export + Step Price
      const priceComparison = compareCustomerVsExportPrice(
        savedCompanyPrice,
        exportStepPrice
      );

      // 4. Resolve active price source (Manual > per-row/global CompanyPrice > Export + Step Price)
      let activePriceSource: "EXPORT_STEP" | "COMPANY_PRICE" | "MANUAL" = "EXPORT_STEP";
      let baseUnitPrice = exportBasePrice;
      let isManualPrice = false;
      const wantsCompanyPrice =
        (row.priceMode === "COMPANY_PRICE" ||
          (row.priceMode === "AUTO" && useCustomerPrices)) &&
        savedCompanyPrice !== null &&
        savedCompanyPrice > 0;

      if (row.manualUnitPrice !== null || row.priceMode === "MANUAL") {
        activePriceSource = "MANUAL";
        baseUnitPrice = row.manualUnitPrice ?? exportBasePrice;
        isManualPrice = true;
      } else if (wantsCompanyPrice && savedCompanyPrice !== null) {
        activePriceSource = "COMPANY_PRICE";
        baseUnitPrice = savedCompanyPrice;
        isManualPrice = false;
      } else {
        activePriceSource = "EXPORT_STEP";
        baseUnitPrice = exportBasePrice;
        isManualPrice = false;
      }

      if (priceComparison?.isSavedHigherThanExport) {
        higherThanExportCount += 1;
        if (activePriceSource === "COMPANY_PRICE") {
          higherUsingSavedCount += 1;
        }
      }

      const activeTiers = activePriceSource === "EXPORT_STEP" ? exportTierSnapshots : [];
      const calc = calculateQuotationLineTotals({
        baseUnitPrice,
        tiers: activeTiers,
        quantityCartons: row.cartons,
        directUnits: row.directUnits,
        cartonQuantity: cartonQty,
        productNetWeight: netWeight,
        cartonGrossWeight: cartonGw,
        cbm,
        applyStepTiers: activePriceSource === "EXPORT_STEP",
        manualNetWeightOverride: row.manualNetWeightOverride,
        manualWeightOverride: row.manualWeightOverride,
        manualCbmOverride: row.manualCbmOverride,
      });

      const appliedTierLabel =
        activePriceSource === "EXPORT_STEP" &&
        calc.appliedTierIndex >= 0 &&
        activeTiers[calc.appliedTierIndex]
          ? `Tier -${activeTiers[calc.appliedTierIndex].discountPercent}%`
          : null;

      const lastQuoted =
        (chosenVariant?.id
          ? lastQuotedLookup.byVariantId.get(chosenVariant.id)
          : undefined) ||
        lastQuotedLookup.byProductId.get(row.productId) ||
        null;

      viewRows.push({
        rowKey: row.rowKey,
        itemType: "PRODUCT",
        productId: row.productId,
        variantId: chosenVariant?.id || null,
        selectedFormulaName,
        productName,
        thaiDescription,
        brand: fallbackSp.brand || null,
        category: fallbackSp.category || null,
        imageUrl,
        websiteUrl,
        formulas: selectedFormulaName ? [selectedFormulaName] : formulaList,
        availableVariants: allVariants.length > 0 ? allVariants : selectableVariants,
        hsCode,
        cartonQty,
        netWeight,
        cartonGw,
        cartonDim,
        cbm,
        cartons: calc.quantityCartons,
        units: calc.totalPieces,
        ctnNwTotal: calc.lineNetWeightKg,
        ctnGwTotal: calc.lineWeightKg,
        cbmTotal: calc.lineCbm,
        unitPrice: calc.appliedUnitPrice,
        lineTotal: calc.lineTotal,
        isManualPrice,
        appliedTierLabel,
        activePriceSource,
        exportStepPrice,
        savedCompanyPrice,
        priceComparison,
        lastQuoted,
      });

      inputs.push({
        sortOrder: idx,
        itemType: "PRODUCT",
        productId: row.productId,
        variantId: chosenVariant?.id || null,
        productNameSnapshot: productName,
        formulaNameSnapshot: selectedFormulaName,
        thaiDescriptionSnapshot: thaiDescription || null,
        brandSnapshot: fallbackSp.brand || null,
        categorySnapshot: fallbackSp.category || null,
        imageUrlSnapshot: imageUrl,
        websiteUrlSnapshot: websiteUrl,
        formulasSnapshot: selectedFormulaName ? [selectedFormulaName] : formulaList,
        hsCodeSnapshot: hsCode || null,
        cartonQtySnapshot: cartonQty,
        netWeightSnapshot: netWeight,
        cartonGwSnapshot: cartonGw,
        cartonDimSnapshot: cartonDim || null,
        cbmSnapshot: cbm,
        stepTiersSnapshot: exportTierSnapshots,
        quantity: calc.quantityCartons,
        units: calc.totalPieces,
        unitPrice: calc.appliedUnitPrice,
        discount: calc.appliedDiscountPercent,
        totalPrice: calc.lineTotal,
        totalNetWeight: calc.lineNetWeightKg > 0 ? calc.lineNetWeightKg : null,
        totalWeight: calc.lineWeightKg > 0 ? calc.lineWeightKg : null,
        totalCBM: calc.lineCbm > 0 ? calc.lineCbm : null,
        isManualPrice,
      });
    });

    const totalCartons = viewRows.reduce((s, r) => s + r.cartons, 0);
    const totalNetWeight =
      Math.round(viewRows.reduce((s, r) => s + r.ctnNwTotal, 0) * 1000) / 1000;
    const totalWeight =
      Math.round(viewRows.reduce((s, r) => s + r.ctnGwTotal, 0) * 1000) / 1000;
    const totalCBM =
      Math.round(viewRows.reduce((s, r) => s + r.cbmTotal, 0) * 10000) / 10000;
    const totalUnits = viewRows.reduce((s, r) => s + r.units, 0);
    const linesSum =
      Math.round(viewRows.reduce((s, r) => s + r.lineTotal, 0) * 100) / 100;

    const financials = calculateFormalDocumentFinancials({
      linesSum,
      discountType,
      discountValue,
      vatRate,
    });

    return {
      computedRows: viewRows,
      itemInputs: inputs,
      totals: {
        totalCartons,
        totalNetWeight,
        totalWeight,
        totalCBM,
        totalUnits,
        ...financials,
      },
      savedHigherThanExportCount: higherThanExportCount,
      savedHigherUsingSavedCount: higherUsingSavedCount,
    };
  }, [
    rows,
    productById,
    detailsCache,
    useCustomerPrices,
    customerSavedPriceInfo,
    lastQuotedLookup,
    currency,
    exchangeRate,
    discountType,
    discountValue,
    vatRate,
  ]);

  const activeCustomerSnapshot = useMemo<QuotationCustomerSnapshot | null>(() => {
    if (!selectedCustomerId) return null;
    return {
      companyId: selectedCustomerId,
      companyName: customerFields.companyName,
      contactName: customerFields.contactName || null,
      email: customerFields.email || null,
      phone: customerFields.phone || null,
      address: customerFields.address || null,
      country: customerFields.country || null,
      taxId: customerFields.taxId || null,
    };
  }, [selectedCustomerId, customerFields]);

  // Document type switch also smartly toggles Packing List pricing visibility
  const handleChangeDocumentType = useCallback(
    (nextType: QuotationDocumentType) => {
      setDocumentType(nextType);
      const isPackingList = QUOTATION_DOCUMENT_TYPE_META[nextType].hidePricingByDefault;
      setLayoutOptions((prev) => ({
        ...prev,
        showPricingColumns: !isPackingList,
        showPaymentTerms: !isPackingList,
        showBankAccount: !isPackingList,
      }));
      // Reset to auto sequential prefix for the new document type unless custom was explicitly edited
      setIsCustomDocumentNumber(false);
      setSavedQuotation(null);
      setHasUnsavedChanges(false);
      setSaveError(null);
    },
    []
  );

  const handleSelectCustomer = useCallback(
    (customer: QuotationCustomerOptionDTO | null) => {
      if (!customer) {
        setSelectedCustomerId(null);
        setSelectedContactId(null);
        setSelectedOpportunityId(null);
        setCustomerFields({
          companyName: "",
          contactName: "",
          email: "",
          phone: "",
          address: "",
          country: "",
          taxId: "",
        });
        setUseCustomerPrices(false);
        setRows((prev) =>
          prev.map((r) =>
            r.itemType === "PRODUCT" ? { ...r, priceMode: "AUTO" } : r
          )
        );
        setSavedQuotation(null);
        setSyncPricesResult(null);
        setSyncPricesError(null);
        setHasUnsavedChanges(false);
        setSaveError(null);
        return;
      }

      const firstContact = customer.contacts[0] || null;
      const displayName = customer.displayName || customer.name;
      setSelectedCustomerId(customer.id);
      setSelectedContactId(firstContact?.id || null);
      setSelectedOpportunityId(null);
      setCustomerFields({
        companyName: displayName,
        contactName: firstContact?.name || displayName,
        email: firstContact?.email || customer.email || "",
        phone: firstContact?.phone || customer.phone || "",
        address: customer.address || "",
        country: customer.country || "",
        taxId: customer.taxId || "",
      });
      if (customer.country && !shippedTo) {
        setShippedTo(customer.country);
      }
      setUseCustomerPrices(false);
      setRows((prev) =>
        prev.map((r) =>
          r.itemType === "PRODUCT" ? { ...r, priceMode: "AUTO" } : r
        )
      );
      setSavedQuotation(null);
      setSyncPricesResult(null);
      setSyncPricesError(null);
      setHasUnsavedChanges(false);
      setSaveError(null);
    },
    [shippedTo]
  );

  const handleSelectContactId = useCallback(
    (contactId: string | null) => {
      setSelectedContactId(contactId);
      const cust = customers.find((c) => c.id === selectedCustomerId);
      if (!cust) return;
      const displayName = cust.displayName || cust.name;
      const matched = contactId
        ? cust.contacts.find((ct) => ct.id === contactId) || null
        : null;
      setCustomerFields((prev) => ({
        ...prev,
        contactName: matched?.name || displayName,
        email: matched?.email || cust.email || prev.email,
        phone: matched?.phone || cust.phone || prev.phone,
      }));
      markDirty();
    },
    [customers, selectedCustomerId, markDirty]
  );

  const handleResetCustomerFieldsToCrm = useCallback(() => {
    if (!crmCustomerBaseline) return;
    setCustomerFields((prev) => ({
      ...prev,
      address: crmCustomerBaseline.address,
      email: crmCustomerBaseline.email,
      phone: crmCustomerBaseline.phone,
      taxId: crmCustomerBaseline.taxId,
    }));
    markDirty();
  }, [crmCustomerBaseline, markDirty]);

  const handleSelectSalesOwnerId = useCallback(
    (userId: string) => {
      setSelectedSalesOwnerId(userId);
      const matched = salesReps.find((r) => r.id === userId);
      if (matched) {
        setPreparedBy(matched.name);
      }
      markDirty();
    },
    [salesReps, markDirty]
  );

  const requestSelectCustomer = useCallback(() => {
    setCustomerPickerFocusTick((t) => t + 1);
  }, []);

  const handleSetPricingMode = useCallback(
    (mode: "EXPORT_STEP" | "COMPANY_PRICE") => {
      const nextUseCustomer = mode === "COMPANY_PRICE";
      setUseCustomerPrices(nextUseCustomer);
      if (nextUseCustomer && customerSavedPriceInfo.detectedCurrency === "USD") {
        setCurrency("USD");
      }
      setRows((prev) =>
        prev.map((r) =>
          r.itemType === "PRODUCT"
            ? { ...r, priceMode: "AUTO", manualUnitPrice: null }
            : r
        )
      );
      markDirty();
    },
    [customerSavedPriceInfo.detectedCurrency, markDirty]
  );

  const handleUseExportForHigherRows = useCallback(() => {
    const higherKeys = new Set(
      computedRows
        .filter(
          (r) =>
            r.itemType === "PRODUCT" && r.priceComparison?.isSavedHigherThanExport
        )
        .map((r) => r.rowKey)
    );
    if (higherKeys.size === 0) return;
    setRows((prev) =>
      prev.map((r) =>
        higherKeys.has(r.rowKey)
          ? { ...r, priceMode: "EXPORT_STEP", manualUnitPrice: null }
          : r
      )
    );
    markDirty();
  }, [computedRows, markDirty]);

  const handleSyncPricesToCompanyPrice = useCallback(async () => {
    if (!savedQuotation || isSyncingPrices) return;
    setIsSyncingPrices(true);
    setSyncPricesError(null);
    try {
      const res = await syncQuotationPricesToCompanyPrice(savedQuotation.id);
      setSyncPricesResult({
        syncedCount: res.syncedCount,
        productCount: res.productCount,
      });
    } catch (err) {
      console.error("Failed to sync quotation prices to CompanyPrice:", err);
      setSyncPricesError(
        err instanceof Error
          ? err.message
          : "Failed to sync prices to Customer Price List."
      );
    } finally {
      setIsSyncingPrices(false);
    }
  }, [savedQuotation, isSyncingPrices]);

  const makeBlankFreeKeyRow = useCallback(
    (): ComposerRowState => ({
      rowKey: makeRowKey("freekey"),
      itemType: "FREE_KEY",
      freeKeyCategory: "CUSTOM",
      productId: null,
      selectedVariantId: null,
      customProductName: null,
      customThaiDescription: null,
      customHsCode: null,
      customCartonDim: null,
      cartons: 0,
      directUnits: 1,
      manualNetWeightOverride: null,
      manualWeightOverride: null,
      manualCbmOverride: null,
      priceMode: "MANUAL",
      manualUnitPrice: 0,
      freeKeyName: "",
      freeKeySubNote: "",
    }),
    []
  );

  const openFgPicker = useCallback((afterRowKey?: string) => {
    setFgPickerState({ open: true, mode: "add", afterRowKey });
  }, []);

  const openFgPickerForRow = useCallback(
    (rowKey: string, productId: string | null, variantId: string | null) => {
      setFgPickerState({
        open: true,
        mode: "replace",
        targetRowKey: rowKey,
        initialProductId: productId,
        initialVariantId: variantId,
      });
    },
    []
  );

  const closeFgPicker = useCallback(() => {
    setFgPickerState((prev) => ({ ...prev, open: false }));
  }, []);

  const handleSelectFgProductFormula = useCallback(
    (product: ProductListItemDTO, variantId: string) => {
      setExtraProductsById((prev) =>
        prev[product.id] ? prev : { ...prev, [product.id]: product }
      );
      onEnsureProductOverview?.(product.id);

      if (fgPickerState.mode === "replace" && fgPickerState.targetRowKey) {
        const replaceKey = fgPickerState.targetRowKey;
        setRows((prev) =>
          prev.map((r) =>
            r.rowKey === replaceKey
              ? {
                  ...r,
                  itemType: "PRODUCT",
                  productId: product.id,
                  selectedVariantId: variantId,
                  customProductName: null,
                  customThaiDescription: null,
                  customHsCode: null,
                  customCartonDim: null,
                  manualNetWeightOverride: null,
                  manualWeightOverride: null,
                  manualCbmOverride: null,
                  priceMode: "AUTO" as const,
                  manualUnitPrice: null,
                }
              : r
          )
        );
      } else {
        const newRow: ComposerRowState = {
          rowKey: makeRowKey(`prod_${product.id}`),
          itemType: "PRODUCT",
          freeKeyCategory: "CUSTOM",
          productId: product.id,
          selectedVariantId: variantId,
          customProductName: null,
          customThaiDescription: null,
          customHsCode: null,
          customCartonDim: null,
          cartons: 0,
          directUnits: 1,
          manualNetWeightOverride: null,
          manualWeightOverride: null,
          manualCbmOverride: null,
          priceMode: "AUTO",
          manualUnitPrice: null,
          freeKeyName: "",
          freeKeySubNote: "",
        };
        const afterKey = fgPickerState.afterRowKey;
        setRows((prev) => {
          if (!afterKey) return [...prev, newRow];
          const idx = prev.findIndex((r) => r.rowKey === afterKey);
          if (idx < 0) return [...prev, newRow];
          const next = [...prev];
          next.splice(idx + 1, 0, newRow);
          return next;
        });
      }

      setFgPickerState((prev) => ({ ...prev, open: false }));
      markDirty();
    },
    [
      fgPickerState.mode,
      fgPickerState.targetRowKey,
      fgPickerState.afterRowKey,
      onEnsureProductOverview,
      markDirty,
    ]
  );

  const handleSelectMultipleFgProductFormulas = useCallback(
    (selections: Array<{ product: ProductListItemDTO; variantId: string }>) => {
      if (selections.length === 0) {
        setFgPickerState((prev) => ({ ...prev, open: false }));
        return;
      }

      setExtraProductsById((prev) => {
        let changed = false;
        const next = { ...prev };
        for (const { product } of selections) {
          if (!next[product.id]) {
            next[product.id] = product;
            changed = true;
          }
        }
        return changed ? next : prev;
      });

      const seenIds = new Set<string>();
      for (const { product } of selections) {
        if (!seenIds.has(product.id)) {
          seenIds.add(product.id);
          onEnsureProductOverview?.(product.id);
        }
      }

      const newRows: ComposerRowState[] = selections.map(
        ({ product, variantId }) => ({
          rowKey: makeRowKey(`prod_${product.id}`),
          itemType: "PRODUCT",
          freeKeyCategory: "CUSTOM",
          productId: product.id,
          selectedVariantId: variantId,
          customProductName: null,
          customThaiDescription: null,
          customHsCode: null,
          customCartonDim: null,
          cartons: 0,
          directUnits: 1,
          manualNetWeightOverride: null,
          manualWeightOverride: null,
          manualCbmOverride: null,
          priceMode: "AUTO",
          manualUnitPrice: null,
          freeKeyName: "",
          freeKeySubNote: "",
        })
      );

      const afterKey = fgPickerState.afterRowKey;
      setRows((prev) => {
        if (!afterKey) return [...prev, ...newRows];
        const idx = prev.findIndex((r) => r.rowKey === afterKey);
        if (idx < 0) return [...prev, ...newRows];
        const next = [...prev];
        next.splice(idx + 1, 0, ...newRows);
        return next;
      });

      setFgPickerState((prev) => ({ ...prev, open: false }));
      markDirty();
    },
    [fgPickerState.afterRowKey, onEnsureProductOverview, markDirty]
  );

  const handleInsertFreeKeyRowAfter = useCallback(
    (rowKey: string) => {
      setRows((prev) => {
        const idx = prev.findIndex((r) => r.rowKey === rowKey);
        const newRow = makeBlankFreeKeyRow();
        if (idx < 0) return [...prev, newRow];
        const next = [...prev];
        next.splice(idx + 1, 0, newRow);
        return next;
      });
      markDirty();
    },
    [makeBlankFreeKeyRow, markDirty]
  );

  const handleAddFreeKeyRow = useCallback(() => {
    setRows((prev) => [...prev, makeBlankFreeKeyRow()]);
    markDirty();
  }, [makeBlankFreeKeyRow, markDirty]);

  const handleApplyAiQuickQuoteItems = useCallback(
    (
      appliedItems: AiQuickQuoteAppliedItem[],
      catalogProducts: AiCatalogProductSummary[]
    ) => {
      if (!appliedItems || appliedItems.length === 0) return;

      const catalogMap = new Map(catalogProducts.map((p) => [p.id, p]));
      const touchedIds = new Set<string>();

      setExtraProductsById((prev) => {
        let changed = false;
        const next = { ...prev };
        for (const item of appliedItems) {
          if (item.itemType === "PRODUCT" && item.productId && !next[item.productId]) {
            const cat = catalogMap.get(item.productId);
            if (cat) {
              const prices = cat.variants.map((v) => v.price).filter((p) => p > 0);
              next[item.productId] = {
                id: cat.id,
                name: cat.name,
                brand: cat.brand,
                category: cat.category,
                description: cat.description,
                websiteUrl: null,
                status: "AVAILABLE",
                starRating: 0,
                hsCode: null,
                cbm: null,
                cartonDimension: null,
                cartonQuantity: cat.cartonQuantity,
                cartonGrossWeight: null,
                minGrossWeight: null,
                variantCount: cat.variants.length,
                minPrice: prices.length > 0 ? Math.min(...prices) : 0,
                maxPrice: prices.length > 0 ? Math.max(...prices) : 0,
                primaryImageUrl: cat.primaryImageUrl,
                formulas: cat.variants.map((v) => v.formula),
                availableFormulas: cat.variants.map((v) => v.formula),
                createdAt: "",
                updatedAt: "",
                revision: "",
              };
              changed = true;
            }
          }
        }
        return changed ? next : prev;
      });

      const newRows: ComposerRowState[] = [];
      for (const item of appliedItems) {
        if (item.itemType === "FREE_KEY") {
          newRows.push({
            rowKey: makeRowKey("ai_fk"),
            itemType: "FREE_KEY",
            freeKeyCategory: item.freeKeyCategory || "CUSTOM",
            productId: null,
            selectedVariantId: null,
            customProductName: null,
            customThaiDescription: null,
            customHsCode: null,
            customCartonDim: null,
            cartons: 0,
            directUnits: Math.max(1, item.directUnits || 1),
            manualNetWeightOverride: null,
            manualWeightOverride: null,
            manualCbmOverride: null,
            priceMode: "MANUAL",
            manualUnitPrice: item.manualUnitPrice ?? 0,
            freeKeyName: item.freeKeyName || "Custom Item",
            freeKeySubNote: item.freeKeyDescription || "",
          });
        } else if (item.productId) {
          if (!touchedIds.has(item.productId)) {
            touchedIds.add(item.productId);
            onEnsureProductOverview?.(item.productId);
          }
          newRows.push({
            rowKey: makeRowKey(`ai_prod_${item.productId}`),
            itemType: "PRODUCT",
            freeKeyCategory: "CUSTOM",
            productId: item.productId,
            selectedVariantId: item.variantId || null,
            customProductName: null,
            customThaiDescription: null,
            customHsCode: null,
            customCartonDim: null,
            cartons: Math.max(0, item.cartons || 0),
            directUnits: item.cartons > 0 ? 0 : Math.max(0, item.directUnits || 0),
            manualNetWeightOverride: null,
            manualWeightOverride: null,
            manualCbmOverride: null,
            priceMode: item.manualUnitPrice !== null ? "MANUAL" : "AUTO",
            manualUnitPrice: item.manualUnitPrice,
            freeKeyName: "",
            freeKeySubNote: "",
          });
        }
      }

      if (newRows.length > 0) {
        setRows((prev) => [...prev, ...newRows]);
        markDirty();
      }
    },
    [onEnsureProductOverview, markDirty]
  );

  // Hydrate initial AI Quick Quote items passed from Pipeline or Product drawers once on mount
  useEffect(() => {
    if (
      !isActive ||
      didApplyInitialAiItemsRef.current ||
      !initialAiAppliedItems ||
      initialAiAppliedItems.items.length === 0
    ) {
      return;
    }
    didApplyInitialAiItemsRef.current = true;
    handleApplyAiQuickQuoteItems(
      initialAiAppliedItems.items,
      initialAiAppliedItems.catalogProducts
    );
  }, [isActive, initialAiAppliedItems, handleApplyAiQuickQuoteItems]);

  const handleToggleOption = useCallback(
    <K extends keyof QuotationLayoutOptions>(key: K, val: QuotationLayoutOptions[K]) => {
      setLayoutOptions((prev) => ({ ...prev, [key]: val }));
      markDirty();
    },
    [markDirty]
  );

  // Build inline document edit handlers
  const editHandlers: FormalDocumentEditHandlers = useMemo(
    () => ({
      onChangeDocumentType: handleChangeDocumentType,
      onChangeDocumentNumber: (val) => {
        setDocumentNumber(val);
        setIsCustomDocumentNumber(true);
        markDirty();
      },
      onResetAutoDocumentNumber: () => {
        setIsCustomDocumentNumber(false);
        setDocumentNumberConflict(null);
        void fetchAutoNumber(documentType, documentDate);
      },
      onChangeDocumentDate: (val) => {
        setDocumentDate(val);
        markDirty();
      },
      onChangeTermOfDelivery: (val) => {
        setTermOfDelivery(val);
        markDirty();
      },
      onChangeShippedFrom: (val) => {
        setShippedFrom(val);
        markDirty();
      },
      onChangeShippedTo: (val) => {
        setShippedTo(val);
        markDirty();
      },
      onSelectSalesOwnerId: handleSelectSalesOwnerId,
      onSelectCustomer: handleSelectCustomer,
      onRequestChangeCompany: requestSelectCustomer,
      onSelectContactId: handleSelectContactId,
      onResetCustomerFieldsToCrm: handleResetCustomerFieldsToCrm,
      onChangeCustomerField: (field, val) => {
        // Strictly allow only delivery/contact detail overrides (companyName & contactName are locked to CRM IDs)
        setCustomerFields((prev) => ({ ...prev, [field]: val }));
        markDirty();
      },
      onChangeCountryOfOrigin: (val) => {
        setCountryOfOrigin(val);
        markDirty();
      },
      onChangeShippingMark: (val) => {
        setShippingMark(val);
        markDirty();
      },
      onChangePaymentTerm: (val) => {
        setPaymentTerm(val);
        markDirty();
      },
      onSelectBankAccount: (bank) => {
        setBankAccount(bank);
        markDirty();
      },
      onChangeRemarks: (val) => {
        setRemarks(val);
        markDirty();
      },
      onChangeDiscount: (patch) => {
        if (patch.discountType !== undefined) setDiscountType(patch.discountType);
        if (patch.discountValue !== undefined) setDiscountValue(patch.discountValue);
        if (patch.discountLabel !== undefined) setDiscountLabel(patch.discountLabel);
        markDirty();
      },
      onChangeImportantNote: (idx, val) => {
        setImportantNotes((prev) => prev.map((n, i) => (i === idx ? val : n)));
        markDirty();
      },
      onAddImportantNote: () => {
        setImportantNotes((prev) => [...prev, ""]);
        markDirty();
      },
      onRemoveImportantNote: (idx) => {
        setImportantNotes((prev) => prev.filter((_, i) => i !== idx));
        markDirty();
      },
      onEditRowFgProduct: openFgPickerForRow,
      onChangeRowText: (rowKey, field, val) => {
        setRows((prev) =>
          prev.map((r) => {
            if (r.rowKey !== rowKey) return r;
            // Strictly lock FG product rows to Master Database names/formulas; only Free-Key rows are free-editable
            if (r.itemType !== "FREE_KEY") return r;
            if (field === "productName") return { ...r, freeKeyName: val };
            if (field === "thaiDescription") return { ...r, freeKeySubNote: val };
            return r;
          })
        );
        markDirty();
      },
      onChangeFreeKeyCategory: (rowKey, category) => {
        setRows((prev) =>
          prev.map((r) =>
            r.rowKey === rowKey && r.itemType === "FREE_KEY"
              ? { ...r, freeKeyCategory: category }
              : r
          )
        );
        markDirty();
      },
      onApplyFreeKeyPreset: (rowKey, presetId) => {
        const preset = FREE_KEY_CHARGE_PRESETS.find((p) => p.id === presetId);
        if (!preset) return;
        setRows((prev) =>
          prev.map((r) =>
            r.rowKey === rowKey && r.itemType === "FREE_KEY"
              ? {
                  ...r,
                  freeKeyCategory: preset.category,
                  freeKeyName: preset.title,
                  freeKeySubNote: preset.description,
                }
              : r
          )
        );
        markDirty();
      },
      onChangeRowCartons: (rowKey, cartons) => {
        setRows((prev) =>
          prev.map((r) =>
            r.rowKey === rowKey
              ? {
                  ...r,
                  cartons,
                  directUnits: cartons > 0 ? 0 : r.directUnits,
                  manualNetWeightOverride: null,
                  manualWeightOverride: null,
                  manualCbmOverride: null,
                }
              : r
          )
        );
        markDirty();
      },
      onChangeRowUnits: (rowKey, units) => {
        setRows((prev) =>
          prev.map((r) =>
            r.rowKey === rowKey
              ? {
                  ...r,
                  cartons: 0,
                  directUnits: units,
                  manualNetWeightOverride: null,
                  manualWeightOverride: null,
                }
              : r
          )
        );
        markDirty();
      },
      onChangeRowNetWeight: (rowKey, nw) => {
        setRows((prev) =>
          prev.map((r) =>
            r.rowKey === rowKey ? { ...r, manualNetWeightOverride: nw } : r
          )
        );
        markDirty();
      },
      onChangeRowWeight: (rowKey, gw) => {
        setRows((prev) =>
          prev.map((r) =>
            r.rowKey === rowKey ? { ...r, manualWeightOverride: gw } : r
          )
        );
        markDirty();
      },
      onChangeRowCbm: (rowKey, cbm) => {
        setRows((prev) =>
          prev.map((r) =>
            r.rowKey === rowKey ? { ...r, manualCbmOverride: cbm } : r
          )
        );
        markDirty();
      },
      onChangeRowUnitPrice: (rowKey, price) => {
        setRows((prev) =>
          prev.map((r) =>
            r.rowKey === rowKey
              ? { ...r, priceMode: "MANUAL", manualUnitPrice: price }
              : r
          )
        );
        markDirty();
      },
      onUseExportStepPrice: (rowKey) => {
        setRows((prev) =>
          prev.map((r) =>
            r.rowKey === rowKey && r.itemType === "PRODUCT"
              ? { ...r, priceMode: "EXPORT_STEP", manualUnitPrice: null }
              : r
          )
        );
        markDirty();
      },
      onUseSavedCompanyPrice: (rowKey) => {
        setRows((prev) =>
          prev.map((r) =>
            r.rowKey === rowKey && r.itemType === "PRODUCT"
              ? { ...r, priceMode: "COMPANY_PRICE", manualUnitPrice: null }
              : r
          )
        );
        markDirty();
      },
      onApplyLastQuotedPrice: (rowKey) => {
        const target = computedRows.find((r) => r.rowKey === rowKey);
        const lq = target?.lastQuoted;
        if (!lq || lq.unitPrice <= 0) return;
        let nextPrice = lq.unitPrice;
        if (lq.currency !== currency) {
          nextPrice =
            lq.currency === "USD" && currency === "THB"
              ? Math.round(lq.unitPrice * exchangeRate * 100) / 100
              : convertThbToQuoteCurrency(lq.unitPrice, "USD", exchangeRate);
        }
        setRows((prev) =>
          prev.map((r) =>
            r.rowKey === rowKey
              ? { ...r, priceMode: "MANUAL", manualUnitPrice: nextPrice }
              : r
          )
        );
        markDirty();
      },
      onSplitProductRow: (rowKey) => {
        setRows((prev) => {
          const idx = prev.findIndex((r) => r.rowKey === rowKey);
          if (idx < 0) return prev;
          const source = prev[idx];
          if (source.itemType !== "PRODUCT" || !source.productId) return prev;
          const dp = detailsCache[source.productId];
          const usedVariantIds = new Set(
            prev
              .filter((r) => r.productId === source.productId && r.selectedVariantId)
              .map((r) => r.selectedVariantId)
          );
          const { inStockVariants } = resolveCatalogPrintProductVariants(
            { formulas: [], status: "AVAILABLE" },
            dp
          );
          const nextVariant =
            inStockVariants.find((v) => !usedVariantIds.has(v.id)) || inStockVariants[0] || null;
          const clone: ComposerRowState = {
            ...source,
            rowKey: makeRowKey(`split_${source.productId}`),
            selectedVariantId: nextVariant?.id || null,
            customProductName: null,
            priceMode: "AUTO",
            manualUnitPrice: null,
          };
          const next = [...prev];
          next.splice(idx + 1, 0, clone);
          return next;
        });
        markDirty();
      },
      onOpenFgPicker: openFgPicker,
      onInsertFreeKeyRowAfter: handleInsertFreeKeyRowAfter,
      onReorderRows: (activeRowKey, overRowKey) => {
        setRows((prev) => {
          const oldIndex = prev.findIndex((r) => r.rowKey === activeRowKey);
          const newIndex = prev.findIndex((r) => r.rowKey === overRowKey);
          if (oldIndex < 0 || newIndex < 0 || oldIndex === newIndex) return prev;
          return arrayMove(prev, oldIndex, newIndex);
        });
        markDirty();
      },
      onRemoveRow: (rowKey) => {
        setRows((prev) => prev.filter((r) => r.rowKey !== rowKey));
        markDirty();
      },
      onAddFreeKeyRow: handleAddFreeKeyRow,
    }),
    [
      handleChangeDocumentType,
      handleSelectSalesOwnerId,
      handleSelectCustomer,
      requestSelectCustomer,
      handleSelectContactId,
      handleResetCustomerFieldsToCrm,
      markDirty,
      fetchAutoNumber,
      documentType,
      documentDate,
      detailsCache,
      computedRows,
      currency,
      exchangeRate,
      openFgPicker,
      openFgPickerForRow,
      handleInsertFreeKeyRowAfter,
      handleAddFreeKeyRow,
    ]
  );

  // Save document (100% duplicate-safe) & optionally Print PDF
  const saveDocument = useCallback(
    async (targetStatus: QuoteStatus, shouldPrint: boolean): Promise<boolean> => {
      const hasUnassignedFgRow = rows.some(
        (r) => r.itemType === "PRODUCT" && !r.productId
      );
      if (hasUnassignedFgRow) {
        setSaveError(
          "Please select an FG product & formulation for empty rows (or switch them to Free-Key)."
        );
        return false;
      }
      if (itemInputs.length === 0) {
        setSaveError("At least 1 line item is required.");
        return false;
      }
      if (!selectedCustomerId || !activeCustomerSnapshot) {
        setSaveError("Please select a Company account on the document before saving.");
        return false;
      }
      if (documentNumberConflict) {
        setSaveError(documentNumberConflict);
        return false;
      }

      if (shouldPrint && savedQuotation && !hasUnsavedChanges) {
        window.print();
        return true;
      }

      setIsSaving(true);
      setSaveError(null);
      try {
        const payload = {
          documentType,
          documentDate,
          customQuoteNumber:
            editingQuotation || isCustomDocumentNumber
              ? sanitizeDocumentNumber(documentNumber)
              : null,
          companyId: selectedCustomerId,
          contactId: selectedContactId,
          opportunityId: selectedOpportunityId,
          salesOwnerId: selectedSalesOwnerId,
          revisionOfId: activeRevision?.id || null,
          status: targetStatus,
          currency,
          exchangeRate: currency === "USD" ? exchangeRate : null,
          incoterm: termOfDelivery,
          shippedFrom,
          shippedTo: shippedTo || null,
          preparedBy: preparedBy || preparedByDefault,
          countryOfOrigin,
          shippingMark: shippingMark || null,
          paymentTerm: paymentTerm || null,
          note: remarks || null,
          discountType,
          discountValue,
          discountLabel: discountLabel || null,
          vatRate,
          bankAccountSnapshot: bankAccount,
          importantNotes,
          validDays: 30,
          includeOrderQty: true,
          customerSnapshot: activeCustomerSnapshot,
          layoutOptions,
          items: itemInputs,
        };

        const res = editingQuotation
          ? await updateQuotation(editingQuotation.id, payload)
          : await createQuotation(payload);

        setDocumentNumber(res.quotation.quoteNumber);
        if (editingQuotation) {
          setEditingQuotation({
            id: res.quotation.id,
            quoteNumber: res.quotation.quoteNumber,
          });
          setIsCustomDocumentNumber(true);
        } else {
          setIsCustomDocumentNumber(false);
        }
        setDocumentNumberConflict(null);
        setSyncPricesResult(null);
        setSyncPricesError(null);
        if (shouldPrint) {
          pendingPrintRef.current = true;
        }
        setSavedQuotation(res.quotation);
        setHasEditedDraft(false);
        setHasUnsavedChanges(false);
        onQuotationSaved?.(res.quotation);
        return true;
      } catch (err) {
        console.error("Failed to save document:", err);
        setSaveError(
          err instanceof Error
            ? err.message
            : "Failed to save document. Please try again."
        );
        return false;
      } finally {
        setIsSaving(false);
      }
    },
    [
      rows,
      itemInputs,
      selectedCustomerId,
      activeCustomerSnapshot,
      documentNumberConflict,
      savedQuotation,
      hasUnsavedChanges,
      editingQuotation,
      activeRevision,
      documentType,
      documentDate,
      isCustomDocumentNumber,
      documentNumber,
      selectedOpportunityId,
      selectedContactId,
      selectedSalesOwnerId,
      currency,
      exchangeRate,
      termOfDelivery,
      shippedFrom,
      shippedTo,
      preparedBy,
      preparedByDefault,
      countryOfOrigin,
      shippingMark,
      paymentTerm,
      remarks,
      discountType,
      discountValue,
      discountLabel,
      vatRate,
      bankAccount,
      importantNotes,
      layoutOptions,
      onQuotationSaved,
    ]
  );

  // Export current formal document rows to CSV
  const exportDocumentCsv = useCallback(() => {
    const headers = [
      "Document No",
      "Document Type",
      "Customer",
      "No.",
      "Product Descriptions",
      "Thai-Description",
      "HS.Code",
      "#CTN",
      "CTN-NW (KG)",
      "CTN-GW (KG)",
      "CBM",
      "Units",
      `Unit Price (${currency})`,
      `Total (${currency})`,
    ];
    const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const csvRows = [headers.map(esc).join(",")];
    computedRows.forEach((r, idx) => {
      csvRows.push(
        [
          documentNumber,
          documentType,
          customerFields.companyName,
          idx + 1,
          r.productName,
          r.thaiDescription,
          r.hsCode,
          r.cartons || "",
          r.ctnNwTotal || "",
          r.ctnGwTotal || "",
          r.cbmTotal || "",
          r.units || "",
          r.unitPrice.toFixed(2),
          r.lineTotal.toFixed(2),
        ]
          .map(esc)
          .join(",")
      );
    });
    const blob = new Blob(["\uFEFF" + csvRows.join("\r\n")], {
      type: "text/csv;charset=utf-8;",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.setAttribute(
      "download",
      `${sanitizeDocumentNumber(documentNumber || "SB_QUOTATION")}.csv`
    );
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, [computedRows, currency, documentNumber, documentType, customerFields.companyName]);

  const documentData: FormalDocumentData = useMemo(
    () => ({
      documentType,
      documentNumber,
      isCustomDocumentNumber,
      documentNumberConflict,
      documentDate,
      termOfDelivery,
      shippedFrom,
      shippedTo,
      preparedBy,
      selectedSalesOwnerId,
      salesRepOptions: salesReps,
      customer: activeCustomerSnapshot,
      customerOptions: customers,
      isLoadingCustomers,
      selectedContactId,
      contactOptions: selectedCustomer?.contacts || [],
      isCustomerInfoModifiedFromCrm,
      currency,
      countryOfOrigin,
      shippingMark,
      paymentTerm,
      bankAccount,
      remarks,
      discountType,
      discountValue,
      discountLabel,
      discountAmount: totals.discountAmount,
      vatRate,
      vatAmount: totals.vatAmount,
      linesSum: totals.linesSum,
      subtotalAfterDiscount: totals.subtotalAfterDiscount,
      grandTotal: totals.grandTotal,
      totalCartons: totals.totalCartons,
      totalNetWeight: totals.totalNetWeight,
      totalWeight: totals.totalWeight,
      totalCBM: totals.totalCBM,
      totalUnits: totals.totalUnits,
      importantNotes,
      layoutOptions,
      rows: computedRows,
      productOverviewsById: detailsCache,
    }),
    [
      documentType,
      documentNumber,
      isCustomDocumentNumber,
      documentNumberConflict,
      documentDate,
      termOfDelivery,
      shippedFrom,
      shippedTo,
      preparedBy,
      selectedSalesOwnerId,
      salesReps,
      activeCustomerSnapshot,
      customers,
      isLoadingCustomers,
      selectedContactId,
      selectedCustomer,
      isCustomerInfoModifiedFromCrm,
      currency,
      countryOfOrigin,
      shippingMark,
      paymentTerm,
      bankAccount,
      remarks,
      discountType,
      discountValue,
      discountLabel,
      totals,
      vatRate,
      importantNotes,
      layoutOptions,
      computedRows,
      detailsCache,
    ]
  );

  // Load a saved document seed directly into Builder (Edit in-place OR Duplicate / To Invoice from History)
  const applyRequoteSeed = useCallback(
    (seed: RequoteSeed, extraProducts: ProductListItemDTO[] = []) => {
      if (extraProducts.length > 0) {
        setExtraProductsById((prev) => {
          const next = { ...prev };
          for (const p of extraProducts) {
            next[p.id] = p;
          }
          return next;
        });
      }

      const isEdit = Boolean(seed.editQuotationId);
      const todayStr = new Date().toISOString().slice(0, 10);
      const nextDateStr =
        isEdit && seed.sourceDocumentDate
          ? seed.sourceDocumentDate.slice(0, 10)
          : todayStr;

      setEditingQuotation(
        isEdit && seed.editQuotationId
          ? {
              id: seed.editQuotationId,
              quoteNumber: seed.sourceQuoteNumber || "",
            }
          : null
      );
      setActiveRevision(
        seed.revisionOfId
          ? { id: seed.revisionOfId, quoteNumber: seed.revisionOfQuoteNumber || "" }
          : null
      );
      setDocumentType(seed.documentType);
      setDocumentDate(nextDateStr);
      if (isEdit && seed.sourceQuoteNumber) {
        setDocumentNumber(seed.sourceQuoteNumber);
        setIsCustomDocumentNumber(true);
      } else {
        setIsCustomDocumentNumber(false);
      }
      setDocumentNumberConflict(null);
      setTermOfDelivery(seed.incoterm || "FACTORY EX-WORK");
      setShippedFrom(seed.shippedFrom || "Bangkok, Thailand");
      setShippedTo(seed.shippedTo || "");
      setPreparedBy(seed.preparedBy || preparedByDefault);
      setSelectedSalesOwnerId(seed.salesOwnerId || preparedByUserId || null);
      setSelectedCustomerId(seed.companyId || null);
      setSelectedContactId(seed.contactId || null);
      setSelectedOpportunityId(seed.opportunityId || null);
      setRequoteWarnings(seed.warnings || []);
      setCustomerFields({
        companyName: seed.customerSnapshot.companyName,
        contactName: seed.customerSnapshot.contactName,
        email: seed.customerSnapshot.email,
        phone: seed.customerSnapshot.phone,
        address: seed.customerSnapshot.address,
        country: seed.customerSnapshot.country,
        taxId: seed.customerSnapshot.taxId || null,
      });
      setCurrency(seed.currency || "THB");
      setExchangeRate(seed.exchangeRate || DEFAULT_USD_THB_RATE);
      setUseCustomerPrices(false);
      setDiscountType(seed.discountType || "NONE");
      setDiscountValue(seed.discountValue || 0);
      setDiscountLabel(seed.discountLabel || "");
      setVatRate(seed.vatRate || 0);
      setCountryOfOrigin(seed.countryOfOrigin || "Thailand");
      setShippingMark(seed.shippingMark || "");
      setPaymentTerm(seed.paymentTerm || "100% Before Loading");
      setBankAccount(seed.bankAccount || DEFAULT_BANK_ACCOUNT);
      setRemarks(seed.note || "");
      setImportantNotes(
        seed.importantNotes && seed.importantNotes.length > 0
          ? [...seed.importantNotes]
          : [...DEFAULT_IMPORTANT_NOTES]
      );
      setLayoutOptions(() => {
        const base = seed.layoutOptions
          ? { ...DEFAULT_QUOTATION_LAYOUT_OPTIONS, ...seed.layoutOptions }
          : { ...DEFAULT_QUOTATION_LAYOUT_OPTIONS };
        const docMeta = QUOTATION_DOCUMENT_TYPE_META[seed.documentType || "QUOTATION"];
        if (docMeta.hidePricingByDefault && !seed.layoutOptions) {
          return {
            ...base,
            showPricingColumns: false,
            showPaymentTerms: false,
            showBankAccount: false,
          };
        }
        return base;
      });
      setRows(
        seed.items.map((item, idx) => {
          if (item.itemType === "FREE_KEY" || !item.productId) {
            return {
              rowKey: makeRowKey(`fk_${idx}`),
              itemType: "FREE_KEY" as const,
              freeKeyCategory: normalizeFreeKeyCategory(item.freeKeyCategory),
              productId: null,
              selectedVariantId: null,
              customProductName: null,
              customThaiDescription: null,
              customHsCode: null,
              customCartonDim: null,
              cartons: item.quantity || 0,
              directUnits: item.quantity > 0 ? 0 : item.units || 1,
              manualNetWeightOverride: item.totalNetWeight ?? null,
              manualWeightOverride: item.totalWeight ?? null,
              manualCbmOverride: item.totalCBM ?? null,
              priceMode: "MANUAL" as const,
              manualUnitPrice: item.unitPrice,
              freeKeyName: item.productNameSnapshot || "",
              freeKeySubNote: item.thaiDescriptionSnapshot || "",
            };
          }
          return {
            rowKey: makeRowKey(`prod_${item.productId}_${idx}`),
            itemType: "PRODUCT" as const,
            freeKeyCategory: "CUSTOM" as const,
            productId: item.productId,
            selectedVariantId: item.variantId || null,
            customProductName: null,
            customThaiDescription: null,
            customHsCode: null,
            customCartonDim: null,
            cartons: item.quantity || 0,
            directUnits: item.quantity > 0 ? 0 : item.units || 0,
            manualNetWeightOverride: null,
            manualWeightOverride: null,
            manualCbmOverride: null,
            priceMode: item.isManualPrice ? ("MANUAL" as const) : ("AUTO" as const),
            manualUnitPrice: item.isManualPrice ? item.unitPrice : null,
            freeKeyName: "",
            freeKeySubNote: "",
          };
        })
      );
      setSavedQuotation(null);
      setSaveError(null);
      setSyncPricesResult(null);
      setSyncPricesError(null);
      setHasEditedDraft(!isEdit);
      setHasUnsavedChanges(false);
      if (!isEdit) {
        void fetchAutoNumber(seed.documentType, nextDateStr);
      }
    },
    [preparedByDefault, preparedByUserId, fetchAutoNumber]
  );

  const handleCancelEditMode = useCallback(() => {
    setEditingQuotation(null);
    setIsCustomDocumentNumber(false);
    setDocumentNumberConflict(null);
    const todayStr = new Date().toISOString().slice(0, 10);
    setDocumentDate(todayStr);
    void fetchAutoNumber(documentType, todayStr);
  }, [documentType, fetchAutoNumber]);

  return {
    documentData,
    editHandlers,
    // Sidebar props
    editingQuotationId: editingQuotation?.id || null,
    editingQuoteNumber: editingQuotation?.quoteNumber || null,
    handleCancelEditMode,
    revisionOfQuoteNumber: activeRevision?.quoteNumber || null,
    applyRequoteSeed,
    documentType,
    documentNumber,
    isCustomDocumentNumber,
    documentNumberConflict,
    customers,
    isLoadingCustomers,
    customerPickerFocusTick,
    selectedCustomerId,
    selectedContactId,
    selectedOpportunityId,
    salesReps,
    selectedSalesOwnerId,
    matchedCustomPriceCount: customerSavedPriceInfo.count,
    customPricesApplied: useCustomerPrices,
    savedHigherThanExportCount,
    savedHigherUsingSavedCount,
    currency,
    exchangeRate,
    discountType,
    discountValue,
    vatRate,
    termOfDelivery,
    paymentTerm,
    bankAccount,
    layoutOptions,
    rowCount: computedRows.length,
    requoteWarnings,
    dismissRequoteWarnings: () => setRequoteWarnings([]),
    // Callbacks
    handleChangeDocumentType,
    handleSelectCustomer,
    handleSelectContactId,
    handleSelectSalesOwnerId,
    setSelectedOpportunityId: (oppId: string | null) => {
      setSelectedOpportunityId(oppId);
      markDirty();
    },
    handleSetPricingMode,
    handleUseExportForHigherRows,
    handleAddFreeKeyRow,
    handleApplyAiQuickQuoteItems,
    // 2-Column FG Product & Formula Picker
    fgPickerState,
    availableFgProducts,
    existingFgProductIds,
    isLoadingFgCatalog,
    openFgPicker,
    closeFgPicker,
    handleSelectFgProductFormula,
    handleSelectMultipleFgProductFormulas,
    setCurrency: (c: QuotationCurrency) => {
      setCurrency(c);
      markDirty();
    },
    setExchangeRate: (r: number) => {
      setExchangeRate(r);
      markDirty();
    },
    setVatRate: (r: number) => {
      setVatRate(r);
      markDirty();
    },
    handleToggleOption,
    // Save / Sync / Print / Export
    savedQuotation,
    hasUnsavedChanges,
    hasUnsavedWork: hasEditedDraft || hasUnsavedChanges,
    isSaving,
    saveError,
    saveDocument,
    isSyncingPrices,
    syncPricesResult,
    syncPricesError,
    handleSyncPricesToCompanyPrice,
    exportDocumentCsv,
  };
}
