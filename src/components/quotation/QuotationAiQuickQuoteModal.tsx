"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  AlertCircle,
  Brain,
  Check,
  Layers,
  Loader2,
  Package,
  Plus,
  Search,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import {
  deleteQuotationProductAlias,
  getQuotationAiMemoryData,
  parseQuotationOrderText,
  saveQuotationProductAliases,
} from "@/lib/actions/quotation-ai";
import { FlatSelect } from "@/components/ui/FormControls";
import {
  AiCatalogCandidate,
  AiCatalogProductSummary,
  AiLearningFeedbackInput,
  AiOrderUnitType,
  AiParsedOrderItemDTO,
  AiQuickQuoteAppliedItem,
  QuotationProductAliasDTO,
} from "@/lib/quotation/quotation-ai-parser";
import {
  FREE_KEY_CATEGORY_META,
  FreeKeyCategory,
} from "@/lib/quotation/quotation-dto";
import { getOptimizedCloudinaryUrl } from "@/lib/utils";

interface QuotationAiQuickQuoteModalProps {
  isOpen: boolean;
  companyId: string | null;
  companyName: string | null;
  onApplyItems: (
    items: AiQuickQuoteAppliedItem[],
    catalogProducts: AiCatalogProductSummary[]
  ) => void;
  onClose: () => void;
}

interface ReviewLineState {
  lineId: string;
  rawLine: string;
  normalizedPhrase: string;
  productPhrase: string;
  formulaHint: string | null;
  selectAllFormulas: boolean;
  itemIntent: "FG_PRODUCT" | "FREE_KEY";
  quantity: number;
  unitType: AiOrderUnitType;
  unitPriceOverride: number | null;
  freeKeyCategory: FreeKeyCategory;
  freeKeyTitle: string;
  freeKeyDescription: string;
  selectedProductId: string | null;
  selectedVariantIds: string[]; // supports 1 formula OR "Select All Formulas"
  candidates: AiCatalogCandidate[];
  matchedAliasId: string | null;
  matchedAliasScope: "CUSTOMER" | "GLOBAL" | null;
  matchedAliasUsageCount: number;
  rememberAlias: boolean;
  rememberScope: "GLOBAL" | "CUSTOMER";
  rememberFormulaToo: boolean;
  wasUserChanged: boolean;
  showCatalogSearch: boolean;
}

function MiniThumb({ src }: { src: string | null | undefined }) {
  const [failed, setFailed] = useState(false);
  const optimized = getOptimizedCloudinaryUrl(src, 80, "fit");
  useEffect(() => setFailed(false), [src]);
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

function toReviewLineState(item: AiParsedOrderItemDTO): ReviewLineState {
  const initialVariantIds =
    item.selectedVariantIds && item.selectedVariantIds.length > 0
      ? item.selectedVariantIds
      : item.selectedVariantId
      ? [item.selectedVariantId]
      : [];
  const shouldRememberFormula = Boolean(
    !item.selectAllFormulas && item.formulaHint && initialVariantIds.length === 1
  );

  return {
    lineId: item.lineId,
    rawLine: item.rawLine,
    normalizedPhrase: item.normalizedPhrase,
    productPhrase: item.productPhrase,
    formulaHint: item.formulaHint,
    selectAllFormulas: Boolean(item.selectAllFormulas),
    itemIntent: item.itemIntent,
    quantity: item.unitType === "NONE" ? 0 : Math.max(1, item.quantity || 1),
    unitType: item.unitType || "NONE",
    unitPriceOverride: item.unitPriceOverride,
    freeKeyCategory: item.freeKeyCategory || "CUSTOM",
    freeKeyTitle: item.productPhrase || item.rawLine,
    freeKeyDescription: item.freeKeyDescription || "",
    selectedProductId: item.selectedProductId,
    selectedVariantIds: initialVariantIds,
    candidates: item.candidates,
    matchedAliasId: item.matchedAliasId,
    matchedAliasScope: item.matchedAliasScope,
    matchedAliasUsageCount: item.matchedAliasUsageCount,
    // Auto-check "Remember" for items not yet backed by a learned alias so every confirmation teaches AI
    rememberAlias: item.itemIntent === "FG_PRODUCT" && !item.matchedAliasId,
    rememberScope: "GLOBAL",
    rememberFormulaToo: shouldRememberFormula,
    wasUserChanged: false,
    showCatalogSearch: item.status === "UNMATCHED",
  };
}

export function QuotationAiQuickQuoteModal({
  isOpen,
  companyId,
  companyName,
  onApplyItems,
  onClose,
}: QuotationAiQuickQuoteModalProps) {
  const [activeTab, setActiveTab] = useState<"parse" | "memory">("parse");
  const pointerDownOnBackdropRef = useRef(false);
  const [rawText, setRawText] = useState("");
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isApplying, setIsApplying] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);
  const [parseMeta, setParseMeta] = useState<{
    usedLlm: boolean;
    fallbackNotice: string | null;
    learnedAliasCount: number;
  } | null>(null);

  const [reviewLines, setReviewLines] = useState<ReviewLineState[]>([]);
  const [catalogProducts, setCatalogProducts] = useState<AiCatalogProductSummary[]>([]);
  const [inlineSearchByLine, setInlineSearchByLine] = useState<Record<string, string>>({});

  // AI Memory tab state (supports Learned Terms + By Product nickname tagging + Quick Add)
  const [aliases, setAliases] = useState<QuotationProductAliasDTO[]>([]);
  const [memoryCatalogProducts, setMemoryCatalogProducts] = useState<
    AiCatalogProductSummary[]
  >([]);
  const [memoryViewMode, setMemoryViewMode] = useState<"terms" | "products">("terms");
  const [memorySearch, setMemorySearch] = useState("");
  const [isLoadingMemory, setIsLoadingMemory] = useState(false);
  const [deletingAliasId, setDeletingAliasId] = useState<string | null>(null);
  const [productNicknameDrafts, setProductNicknameDrafts] = useState<
    Record<string, string>
  >({});
  const [savingProductAliasId, setSavingProductAliasId] = useState<string | null>(null);
  const [showQuickAddForm, setShowQuickAddForm] = useState(false);
  const [quickAddProductId, setQuickAddProductId] = useState<string>("");
  const [quickAddVariantId, setQuickAddVariantId] = useState<string>("");
  const [quickAddPhrase, setQuickAddPhrase] = useState<string>("");
  const [quickAddScope, setQuickAddScope] = useState<"GLOBAL" | "CUSTOMER">("GLOBAL");
  const [isSavingQuickAdd, setIsSavingQuickAdd] = useState(false);

  const catalogById = useMemo(
    () => new Map(catalogProducts.map((p) => [p.id, p])),
    [catalogProducts]
  );

  const loadMemory = useCallback(async () => {
    setIsLoadingMemory(true);
    try {
      const data = await getQuotationAiMemoryData();
      setAliases(data.aliases);
      setMemoryCatalogProducts(data.catalogProducts);
      if (data.catalogProducts.length > 0 && !quickAddProductId) {
        setQuickAddProductId(data.catalogProducts[0].id);
      }
    } catch (err) {
      console.error("Failed to load AI memory data:", err);
    } finally {
      setIsLoadingMemory(false);
    }
  }, [quickAddProductId]);

  useEffect(() => {
    if (!isOpen) return;
    if (activeTab === "memory") {
      void loadMemory();
    }
  }, [isOpen, activeTab, loadMemory]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [isOpen, onClose]);

  const handleAnalyze = async () => {
    if (!rawText.trim() || isAnalyzing) return;
    setIsAnalyzing(true);
    setParseError(null);
    try {
      const res = await parseQuotationOrderText({
        rawText,
        companyId,
      });
      setCatalogProducts(res.catalogProducts);
      setReviewLines(res.items.map(toReviewLineState));
      setInlineSearchByLine({});
      setParseMeta({
        usedLlm: res.usedLlm,
        fallbackNotice: res.fallbackNotice,
        learnedAliasCount: res.learnedAliasCount,
      });
      if (res.items.length === 0) {
        setParseError(
          "No order lines were detected in this text. Try listing one product per line with quantity."
        );
      }
    } catch (err) {
      console.error("Failed to analyze order text:", err);
      setParseError(
        err instanceof Error ? err.message : "Failed to analyze order text."
      );
    } finally {
      setIsAnalyzing(false);
    }
  };

  const updateLine = (
    lineId: string,
    updater: (line: ReviewLineState) => ReviewLineState
  ) => {
    setReviewLines((prev) => prev.map((l) => (l.lineId === lineId ? updater(l) : l)));
  };

  const handleSelectProduct = (
    lineId: string,
    productId: string,
    preferredVariantId?: string | null
  ) => {
    const prod = catalogById.get(productId);
    if (!prod) return;

    updateLine(lineId, (line) => {
      // If the user requested all formulas on this line, selecting a master product auto-selects every in-stock formula
      const nextVariantIds = line.selectAllFormulas
        ? prod.variants.map((v) => v.id)
        : preferredVariantId && prod.variants.some((v) => v.id === preferredVariantId)
        ? [preferredVariantId]
        : prod.variants.length === 1
        ? [prod.variants[0].id]
        : [];

      return {
        ...line,
        itemIntent: "FG_PRODUCT",
        selectedProductId: productId,
        selectedVariantIds: nextVariantIds,
        rememberAlias: true,
        rememberFormulaToo: line.selectAllFormulas ? false : line.rememberFormulaToo,
        wasUserChanged: true,
        showCatalogSearch: false,
      };
    });
  };

  const handleToggleVariant = (lineId: string, variantId: string) => {
    updateLine(lineId, (line) => {
      const exists = line.selectedVariantIds.includes(variantId);
      const nextIds = exists
        ? line.selectedVariantIds.filter((id) => id !== variantId)
        : [variantId];
      return {
        ...line,
        selectedVariantIds: nextIds,
        rememberAlias: true,
        wasUserChanged: true,
      };
    });
  };

  const handleSelectAllVariantsForLine = (lineId: string, productId: string) => {
    const prod = catalogById.get(productId);
    if (!prod || prod.variants.length === 0) return;
    updateLine(lineId, (line) => ({
      ...line,
      selectedProductId: productId,
      selectedVariantIds: prod.variants.map((v) => v.id),
      rememberAlias: true,
      rememberFormulaToo: false,
      wasUserChanged: true,
      showCatalogSearch: false,
    }));
  };

  const summaryCounts = useMemo(() => {
    let readyCount = 0;
    let pendingCount = 0;
    let totalOutputRows = 0;
    let learningCount = 0;

    for (const line of reviewLines) {
      if (line.itemIntent === "FREE_KEY") {
        if (line.freeKeyTitle.trim()) {
          readyCount += 1;
          totalOutputRows += 1;
        } else {
          pendingCount += 1;
        }
      } else if (line.selectedProductId && line.selectedVariantIds.length > 0) {
        readyCount += 1;
        totalOutputRows += line.selectedVariantIds.length;
        if (line.rememberAlias && line.normalizedPhrase.length >= 2) {
          learningCount += 1;
        }
      } else {
        pendingCount += 1;
      }
    }

    return { readyCount, pendingCount, totalOutputRows, learningCount };
  }, [reviewLines]);

  const handleApplyToQuotation = async () => {
    if (isApplying || summaryCounts.totalOutputRows === 0) return;
    setIsApplying(true);
    setParseError(null);

    try {
      const learningEntries: AiLearningFeedbackInput[] = [];
      const appliedItems: AiQuickQuoteAppliedItem[] = [];

      for (const line of reviewLines) {
        if (line.itemIntent === "FREE_KEY") {
          if (!line.freeKeyTitle.trim()) continue;
          appliedItems.push({
            itemType: "FREE_KEY",
            freeKeyCategory: line.freeKeyCategory,
            freeKeyName: line.freeKeyTitle.trim(),
            freeKeyDescription: line.freeKeyDescription.trim(),
            cartons: 0,
            directUnits: Math.max(1, line.quantity),
            manualUnitPrice: line.unitPriceOverride ?? 0,
          });
          continue;
        }

        if (!line.selectedProductId || line.selectedVariantIds.length === 0) {
          continue;
        }

        for (const vid of line.selectedVariantIds) {
          appliedItems.push({
            itemType: "PRODUCT",
            productId: line.selectedProductId,
            variantId: vid,
            cartons:
              line.unitType === "CARTON" && line.quantity > 0
                ? Math.floor(line.quantity)
                : 0,
            directUnits:
              line.unitType === "UNIT" && line.quantity > 0
                ? Math.floor(line.quantity)
                : 0,
            manualUnitPrice: line.unitPriceOverride,
          });
        }

        const shouldLearn =
          (line.rememberAlias || Boolean(line.matchedAliasId)) &&
          line.normalizedPhrase.length >= 2;
        if (shouldLearn) {
          const singleVariantId =
            line.selectedVariantIds.length === 1 ? line.selectedVariantIds[0] : null;
          const prod = catalogById.get(line.selectedProductId);
          const teachVariantId =
            prod && prod.variants.length === 1
              ? singleVariantId
              : line.rememberFormulaToo
              ? singleVariantId
              : null;

          learningEntries.push({
            rawPhrase: line.productPhrase || line.rawLine,
            normalizedPhrase: line.normalizedPhrase,
            productId: line.selectedProductId,
            variantId: teachVariantId,
            scope: line.rememberScope === "CUSTOMER" && companyId ? "CUSTOMER" : "GLOBAL",
            companyId: line.rememberScope === "CUSTOMER" ? companyId : null,
            defaultUnitType:
              line.unitType === "CARTON" || line.unitType === "UNIT"
                ? line.unitType
                : null,
            previousAliasId: line.wasUserChanged ? line.matchedAliasId : null,
          });
        }
      }

      if (learningEntries.length > 0) {
        await saveQuotationProductAliases(learningEntries);
      }

      onApplyItems(appliedItems, catalogProducts);
      setRawText("");
      setReviewLines([]);
      setParseMeta(null);
      onClose();
    } catch (err) {
      console.error("Failed to apply AI quick quote items:", err);
      setParseError(
        err instanceof Error ? err.message : "Failed to apply parsed items."
      );
    } finally {
      setIsApplying(false);
    }
  };

  const handleDeleteAlias = async (id: string) => {
    setDeletingAliasId(id);
    try {
      await deleteQuotationProductAlias(id);
      setAliases((prev) => prev.filter((a) => a.id !== id));
    } catch (err) {
      console.error("Failed to delete alias:", err);
    } finally {
      setDeletingAliasId(null);
    }
  };

  const handleSaveNicknamesForProduct = async (
    productId: string,
    rawPhrases: string,
    variantId: string | null = null,
    scope: "GLOBAL" | "CUSTOMER" = "GLOBAL"
  ) => {
    const terms = rawPhrases
      .split(/[,;\n]+/)
      .map((t) => t.trim())
      .filter((t) => t.length >= 2);
    if (terms.length === 0 || !productId) return;

    setSavingProductAliasId(productId);
    try {
      await saveQuotationProductAliases(
        terms.map((phrase) => ({
          rawPhrase: phrase,
          normalizedPhrase: phrase,
          productId,
          variantId,
          scope: scope === "CUSTOMER" && companyId ? "CUSTOMER" : "GLOBAL",
          companyId: scope === "CUSTOMER" ? companyId : null,
        }))
      );
      setProductNicknameDrafts((prev) => ({ ...prev, [productId]: "" }));
      await loadMemory();
    } catch (err) {
      console.error("Failed to save product alias:", err);
    } finally {
      setSavingProductAliasId(null);
    }
  };

  const handleSubmitQuickAdd = async () => {
    if (!quickAddProductId || !quickAddPhrase.trim() || isSavingQuickAdd) return;
    setIsSavingQuickAdd(true);
    try {
      await handleSaveNicknamesForProduct(
        quickAddProductId,
        quickAddPhrase,
        quickAddVariantId || null,
        quickAddScope
      );
      setQuickAddPhrase("");
      setShowQuickAddForm(false);
    } finally {
      setIsSavingQuickAdd(false);
    }
  };

  const aliasesByProductId = useMemo(() => {
    const map = new Map<string, QuotationProductAliasDTO[]>();
    for (const a of aliases) {
      const list = map.get(a.productId) || [];
      list.push(a);
      map.set(a.productId, list);
    }
    return map;
  }, [aliases]);

  const filteredMemoryProducts = useMemo(() => {
    const q = memorySearch.trim().toLowerCase();
    const list = memoryCatalogProducts.filter((p) => {
      if (!q) return true;
      const prodAliases = aliasesByProductId.get(p.id) || [];
      return (
        p.name.toLowerCase().includes(q) ||
        (p.brand || "").toLowerCase().includes(q) ||
        (p.category || "").toLowerCase().includes(q) ||
        (p.description || "").toLowerCase().includes(q) ||
        prodAliases.some((a) => a.normalizedPhrase.toLowerCase().includes(q))
      );
    });
    // Float products that already have nicknames first, then best-sellers / alphabetical
    return [...list].sort((a, b) => {
      const aHas = (aliasesByProductId.get(a.id)?.length || 0) > 0 ? 1 : 0;
      const bHas = (aliasesByProductId.get(b.id)?.length || 0) > 0 ? 1 : 0;
      return bHas - aHas;
    });
  }, [memoryCatalogProducts, memorySearch, aliasesByProductId]);

  const quickAddSelectedProduct = useMemo(
    () => memoryCatalogProducts.find((p) => p.id === quickAddProductId) || null,
    [memoryCatalogProducts, quickAddProductId]
  );

  const filteredAliases = useMemo(() => {
    const q = memorySearch.trim().toLowerCase();
    if (!q) return aliases;
    return aliases.filter(
      (a) =>
        a.normalizedPhrase.toLowerCase().includes(q) ||
        a.productName.toLowerCase().includes(q) ||
        (a.variantFormula || "").toLowerCase().includes(q) ||
        (a.companyName || "").toLowerCase().includes(q)
    );
  }, [aliases, memorySearch]);

  if (!isOpen || typeof document === "undefined") return null;

  return createPortal(
    <div
      className="print-hidden fixed inset-0 z-[450] bg-black/75 flex items-center justify-center p-4"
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
        className="w-full max-w-4xl h-[84vh] max-h-[760px] bg-[#202123] border border-[#3E4042] rounded-2xl overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Modal Header */}
        <div className="px-4 py-3 bg-[#1B1C1E] border-b border-[#343537] flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-8 h-8 rounded-xl bg-[#242D16] border border-[#688523] flex items-center justify-center text-[#C7F33C] shrink-0">
              <Sparkles className="w-4 h-4" />
            </span>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-slate-100 leading-tight">
                AI Quick Quote
              </h3>
              <p className="text-[11px] text-slate-400 leading-tight mt-0.5 truncate">
                Paste shorthand order text — AI learns every confirmation into team memory.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {/* Mode Switch: Parse Order vs AI Memory */}
            <div className="flex items-center gap-1 p-0.5 rounded-xl bg-[#161718] border border-[#343537]">
              <button
                type="button"
                onClick={() => setActiveTab("parse")}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer ${
                  activeTab === "parse"
                    ? "bg-[#C7F33C] text-black font-bold"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                Parse Order
              </button>
              <button
                type="button"
                onClick={() => setActiveTab("memory")}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer ${
                  activeTab === "memory"
                    ? "bg-[#C7F33C] text-black font-bold"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                <Brain className="w-3 h-3" />
                <span>AI Memory</span>
                {aliases.length > 0 && (
                  <span className="text-[10px] opacity-80 tabular-nums">
                    ({aliases.length})
                  </span>
                )}
              </button>
            </div>

            <button
              type="button"
              onClick={onClose}
              className="w-7 h-7 rounded-full bg-[#2A2B2D] hover:bg-[#3A3B3C] border border-[#3E4042] text-slate-300 hover:text-white flex items-center justify-center transition-colors cursor-pointer shrink-0"
              aria-label="Close AI Quick Quote"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Body */}
        {activeTab === "parse" ? (
          <>
            <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4 custom-scrollbar">
              {/* Input Paste Box */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10.5px] font-bold uppercase tracking-wider text-slate-400">
                    Customer Order Text (LINE / WhatsApp / Email)
                  </span>
                  {companyName && (
                    <span className="text-[10.5px] font-medium text-slate-400">
                      Account:{" "}
                      <strong className="text-[#C7F33C]">{companyName}</strong>
                    </span>
                  )}
                </div>

                <textarea
                  rows={4}
                  value={rawText}
                  onChange={(e) => setRawText(e.target.value)}
                  placeholder="Paste order lines here (1 item per line or casual chat)..."
                  className="w-full rounded-xl bg-[#161718] border border-[#3E4042] focus:border-[#C7F33C] outline-none px-3.5 py-2.5 text-xs text-slate-100 placeholder:text-slate-500 leading-relaxed resize-y"
                />

                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <p className="text-[10.5px] text-slate-500">
                    Supports shorthand Thai &amp; English, cartons or loose units, and delivery fees.
                  </p>
                  <div className="flex items-center gap-2">
                    {rawText.trim() && (
                      <button
                        type="button"
                        onClick={() => {
                          setRawText("");
                          setReviewLines([]);
                          setParseMeta(null);
                          setParseError(null);
                        }}
                        className="px-2.5 py-1.5 rounded-lg bg-[#2A2B2D] hover:bg-[#3A3B3C] border border-[#4E4F50] text-[11px] font-semibold text-slate-300 cursor-pointer"
                      >
                        Clear
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={!rawText.trim() || isAnalyzing}
                      onClick={() => void handleAnalyze()}
                      className="px-4 py-1.5 rounded-xl bg-[#C7F33C] hover:bg-[#b0d635] disabled:opacity-45 disabled:cursor-not-allowed text-black text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                    >
                      {isAnalyzing ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Sparkles className="w-3.5 h-3.5" />
                      )}
                      <span>{isAnalyzing ? "Analyzing..." : "Analyze Order"}</span>
                    </button>
                  </div>
                </div>

                {parseError && (
                  <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-red-900/30 border border-red-900/60 text-xs text-red-300">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>{parseError}</span>
                  </div>
                )}

                {parseMeta?.fallbackNotice && (
                  <div className="px-3 py-1.5 rounded-lg bg-[#252728] border border-[#3E4042] text-[11px] text-slate-300">
                    {parseMeta.fallbackNotice}
                  </div>
                )}
              </div>

              {/* Parsed Review Cards */}
              {reviewLines.length > 0 && (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[10.5px] font-bold uppercase tracking-wider text-slate-400">
                      Review &amp; Confirm ({reviewLines.length}{" "}
                      {reviewLines.length === 1 ? "line" : "lines"})
                    </span>
                    <span className="text-[11px] text-slate-400 tabular-nums">
                      {summaryCounts.readyCount} ready
                      {summaryCounts.pendingCount > 0
                        ? ` · ${summaryCounts.pendingCount} need selection`
                        : ""}
                    </span>
                  </div>

                  {reviewLines.map((line) => {
                    const selectedProduct = line.selectedProductId
                      ? catalogById.get(line.selectedProductId) || null
                      : null;
                    const isResolvedFg =
                      line.itemIntent === "FG_PRODUCT" &&
                      Boolean(selectedProduct) &&
                      line.selectedVariantIds.length > 0;
                    const needsFormulaOnly =
                      line.itemIntent === "FG_PRODUCT" &&
                      Boolean(selectedProduct) &&
                      line.selectedVariantIds.length === 0;
                    const inlineQuery = (inlineSearchByLine[line.lineId] || "")
                      .trim()
                      .toLowerCase();
                    const inlineSearchResults = line.showCatalogSearch
                      ? catalogProducts
                          .filter((p) => {
                            if (!inlineQuery) return true;
                            return (
                              p.name.toLowerCase().includes(inlineQuery) ||
                              (p.brand || "").toLowerCase().includes(inlineQuery) ||
                              (p.category || "").toLowerCase().includes(inlineQuery) ||
                              (p.description || "").toLowerCase().includes(inlineQuery) ||
                              p.variants.some((v) =>
                                v.formula.toLowerCase().includes(inlineQuery)
                              )
                            );
                          })
                          .slice(0, 12)
                      : [];

                    return (
                      <div
                        key={line.lineId}
                        className={`rounded-xl border p-3 space-y-2.5 ${
                          line.itemIntent === "FREE_KEY"
                            ? "bg-[#24231F] border-amber-800/60"
                            : isResolvedFg
                            ? "bg-[#1F241D] border-[#688523]/70"
                            : "bg-[#252728] border-[#4E4F50]"
                        }`}
                      >
                        {/* Row Top Bar: Raw Text + Status Badge + Qty/Unit + Remove */}
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0 flex-1">
                            <span
                              className={`shrink-0 text-[10px] font-bold uppercase px-2 py-0.5 rounded-full border ${
                                line.itemIntent === "FREE_KEY"
                                  ? "bg-amber-950/60 text-amber-300 border-amber-700/70"
                                  : isResolvedFg
                                  ? "bg-[#242D16] text-[#C7F33C] border-[#688523]"
                                  : needsFormulaOnly
                                  ? "bg-amber-950/60 text-amber-300 border-amber-700/70"
                                  : "bg-[#2A2B2D] text-slate-300 border-[#4E4F50]"
                              }`}
                            >
                              {line.itemIntent === "FREE_KEY"
                                ? "Free-Key"
                                : isResolvedFg
                                ? line.matchedAliasId && !line.wasUserChanged
                                  ? `Learned (${line.matchedAliasUsageCount}x)`
                                  : "Ready"
                                : needsFormulaOnly
                                ? "Pick Formula"
                                : line.candidates.length > 0
                                ? "Confirm"
                                : "Select FG"}
                            </span>
                            <span
                              className="text-xs font-semibold text-slate-100 truncate"
                              title={line.rawLine}
                            >
                              &ldquo;{line.rawLine}&rdquo;
                            </span>
                            {line.selectAllFormulas && (
                              <span className="shrink-0 text-[9.5px] font-bold px-1.5 py-[1px] rounded bg-[#242D16] border border-[#688523] text-[#C7F33C]">
                                All formulas
                              </span>
                            )}
                          </div>

                          {/* Quantity & Unit Controls */}
                          <div className="flex items-center gap-1.5 shrink-0">
                            <input
                              type="number"
                              min={0}
                              value={line.quantity > 0 ? line.quantity : ""}
                              placeholder="—"
                              onChange={(e) => {
                                const parsed = parseInt(e.target.value, 10);
                                const nextQty = Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
                                updateLine(line.lineId, (l) => ({
                                  ...l,
                                  quantity: nextQty,
                                  unitType:
                                    nextQty === 0
                                      ? "NONE"
                                      : l.unitType === "NONE"
                                      ? "CARTON"
                                      : l.unitType,
                                }));
                              }}
                              className="w-14 px-2 py-1 rounded-lg bg-[#161718] border border-[#3E4042] focus:border-[#C7F33C] text-xs font-bold text-slate-100 placeholder:text-slate-500 text-center tabular-nums outline-none"
                              title="Quantity (leave blank for rate-only quote without #CTN)"
                            />

                            {line.itemIntent === "FG_PRODUCT" ? (
                              <div className="flex items-center p-0.5 rounded-lg bg-[#161718] border border-[#3E4042]">
                                {(
                                  [
                                    { key: "NONE", label: "Rate" },
                                    { key: "CARTON", label: "CTN" },
                                    { key: "UNIT", label: "Units" },
                                  ] as const
                                ).map((u) => (
                                  <button
                                    key={u.key}
                                    type="button"
                                    onClick={() =>
                                      updateLine(line.lineId, (l) => ({
                                        ...l,
                                        unitType: u.key,
                                        quantity:
                                          u.key === "NONE"
                                            ? 0
                                            : l.quantity > 0
                                            ? l.quantity
                                            : 1,
                                      }))
                                    }
                                    className={`px-2 py-0.5 rounded text-[10px] font-bold cursor-pointer transition-colors ${
                                      line.unitType === u.key
                                        ? "bg-[#C7F33C] text-black"
                                        : "text-slate-400 hover:text-white"
                                    }`}
                                    title={
                                      u.key === "NONE"
                                        ? "No quantity (Rate Quotation)"
                                        : u.key === "CARTON"
                                        ? "Cartons (#CTN)"
                                        : "Loose units"
                                    }
                                  >
                                    {u.label}
                                  </button>
                                ))}
                              </div>
                            ) : (
                              <input
                                type="number"
                                min={0}
                                step="0.01"
                                value={line.unitPriceOverride ?? ""}
                                placeholder="Price"
                                onChange={(e) => {
                                  const v = parseFloat(e.target.value);
                                  updateLine(line.lineId, (l) => ({
                                    ...l,
                                    unitPriceOverride:
                                      Number.isFinite(v) && v >= 0 ? v : null,
                                  }));
                                }}
                                className="w-20 px-2 py-1 rounded-lg bg-[#161718] border border-[#3E4042] focus:border-[#C7F33C] text-xs text-right text-slate-100 tabular-nums outline-none"
                                title="Unit price"
                              />
                            )}

                            <button
                              type="button"
                              onClick={() =>
                                setReviewLines((prev) =>
                                  prev.filter((l) => l.lineId !== line.lineId)
                                )
                              }
                              className="p-1 rounded-lg hover:bg-red-900/40 text-slate-400 hover:text-red-300 cursor-pointer"
                              title="Remove line"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        {/* Body by Intent */}
                        {line.itemIntent === "FREE_KEY" ? (
                          <div className="flex flex-wrap items-center gap-2">
                            <input
                              type="text"
                              value={line.freeKeyTitle}
                              onChange={(e) =>
                                updateLine(line.lineId, (l) => ({
                                  ...l,
                                  freeKeyTitle: e.target.value,
                                }))
                              }
                              placeholder="Free-Key title..."
                              className="flex-1 min-w-[200px] px-2.5 py-1.5 rounded-lg bg-[#161718] border border-[#3E4042] focus:border-[#C7F33C] text-xs text-slate-100 outline-none"
                            />
                            <div className="flex items-center gap-1">
                              {(
                                ["SHIPPING", "SAMPLE", "FEE", "CUSTOM"] as FreeKeyCategory[]
                              ).map((cat) => (
                                <button
                                  key={cat}
                                  type="button"
                                  onClick={() =>
                                    updateLine(line.lineId, (l) => ({
                                      ...l,
                                      freeKeyCategory: cat,
                                    }))
                                  }
                                  className={`px-2 py-1 rounded-md text-[10px] font-semibold border cursor-pointer transition-colors ${
                                    line.freeKeyCategory === cat
                                      ? "bg-amber-950/70 border-amber-600 text-amber-200"
                                      : "bg-[#1B1C1E] border-[#3A3B3C] text-slate-400 hover:text-white"
                                  }`}
                                >
                                  {FREE_KEY_CATEGORY_META[cat].shortLabel}
                                </button>
                              ))}
                            </div>
                            <button
                              type="button"
                              onClick={() =>
                                updateLine(line.lineId, (l) => ({
                                  ...l,
                                  itemIntent: "FG_PRODUCT",
                                  showCatalogSearch: true,
                                }))
                              }
                              className="text-[10.5px] text-slate-400 hover:text-[#C7F33C] underline cursor-pointer"
                            >
                              Switch to FG
                            </button>
                          </div>
                        ) : (
                          <div className="space-y-2">
                            {/* Selected Product Banner */}
                            {selectedProduct ? (
                              <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[#18191A] border border-[#343537]">
                                <div className="flex items-center gap-2 min-w-0">
                                  <MiniThumb src={selectedProduct.primaryImageUrl} />
                                  <div className="min-w-0">
                                    <p className="text-xs font-semibold text-slate-100 truncate">
                                      {selectedProduct.name}
                                    </p>
                                    <p className="text-[10.5px] text-slate-400 truncate">
                                      {line.selectedVariantIds.length === 0
                                        ? `Choose formula below (${selectedProduct.variants.length} available)`
                                        : line.selectedVariantIds.length === 1
                                        ? `Formula: ${
                                            selectedProduct.variants.find(
                                              (v) => v.id === line.selectedVariantIds[0]
                                            )?.formula || "Standard"
                                          }`
                                        : `${line.selectedVariantIds.length} formulas selected`}
                                    </p>
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateLine(line.lineId, (l) => ({
                                      ...l,
                                      showCatalogSearch: !l.showCatalogSearch,
                                    }))
                                  }
                                  className="px-2 py-1 rounded-md bg-[#2A2B2D] hover:bg-[#3A3B3C] border border-[#4E4F50] text-[10.5px] font-semibold text-slate-300 hover:text-white cursor-pointer shrink-0"
                                >
                                  Change
                                </button>
                              </div>
                            ) : null}

                            {/* 1-Click AI Candidate Options (when product not confirmed yet or user wants alternatives) */}
                            {(!selectedProduct || line.candidates.length > 1) &&
                              !isResolvedFg &&
                              line.candidates.length > 0 && (
                                <div className="space-y-1.5">
                                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                                    Suggested Options (Click to Confirm)
                                  </span>
                                  <div className="flex flex-wrap gap-1.5">
                                    {line.candidates.map((cand) => {
                                      const isActive =
                                        line.selectedProductId === cand.productId;
                                      return (
                                        <button
                                          key={cand.productId}
                                          type="button"
                                          onClick={() =>
                                            handleSelectProduct(
                                              line.lineId,
                                              cand.productId,
                                              cand.variantId
                                            )
                                          }
                                          className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg border text-left transition-colors cursor-pointer ${
                                            isActive
                                              ? "bg-[#242D16] border-[#688523] text-[#C7F33C]"
                                              : "bg-[#1B1C1E] border-[#3E4042] hover:border-[#C7F33C]/60 text-slate-200"
                                          }`}
                                        >
                                          <MiniThumb
                                            src={cand.variantImageUrl || cand.primaryImageUrl}
                                          />
                                          <div className="min-w-0">
                                            <div className="text-[11px] font-semibold leading-tight max-w-[240px] truncate">
                                              {cand.productName}
                                            </div>
                                            <div className="text-[9.5px] text-slate-400">
                                              {cand.variantFormula
                                                ? `Formula: ${cand.variantFormula}`
                                                : `${cand.availableVariants.length} formulas`}
                                            </div>
                                          </div>
                                        </button>
                                      );
                                    })}
                                  </div>
                                </div>
                              )}

                            {/* 1-Click Formula Chips when a multi-formula product is selected */}
                            {selectedProduct && selectedProduct.variants.length > 1 && (
                              <div className="space-y-1">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                                    Formulation
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleSelectAllVariantsForLine(
                                        line.lineId,
                                        selectedProduct.id
                                      )
                                    }
                                    className="text-[10px] font-semibold text-[#C7F33C] hover:underline cursor-pointer"
                                  >
                                    Select All ({selectedProduct.variants.length})
                                  </button>
                                </div>
                                <div className="flex flex-wrap gap-1.5">
                                  {selectedProduct.variants.map((v) => {
                                    const active = line.selectedVariantIds.includes(v.id);
                                    return (
                                      <button
                                        key={v.id}
                                        type="button"
                                        onClick={() =>
                                          handleToggleVariant(line.lineId, v.id)
                                        }
                                        className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer ${
                                          active
                                            ? "bg-[#242D16] border-[#688523] text-[#C7F33C]"
                                            : "bg-[#1B1C1E] border-[#3E4042] hover:border-slate-400 text-slate-300"
                                        }`}
                                      >
                                        {active && <Check className="w-3 h-3 stroke-[2.5]" />}
                                        <span>{v.formula}</span>
                                      </button>
                                    );
                                  })}
                                </div>
                              </div>
                            )}

                            {/* Inline Catalog Search & Free-Key Fallback Controls */}
                            {!selectedProduct && (
                              <div className="flex items-center gap-2 flex-wrap">
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateLine(line.lineId, (l) => ({
                                      ...l,
                                      showCatalogSearch: !l.showCatalogSearch,
                                    }))
                                  }
                                  className="px-2.5 py-1 rounded-lg bg-[#2A2B2D] hover:bg-[#3A3B3C] border border-[#4E4F50] text-[11px] font-semibold text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
                                >
                                  <Search className="w-3 h-3 text-[#C7F33C]" />
                                  <span>Search FG Catalog</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateLine(line.lineId, (l) => ({
                                      ...l,
                                      itemIntent: "FREE_KEY",
                                      showCatalogSearch: false,
                                    }))
                                  }
                                  className="px-2.5 py-1 rounded-lg bg-amber-950/40 hover:bg-amber-950/65 border border-amber-700/60 text-[11px] font-semibold text-amber-200 cursor-pointer"
                                >
                                  Use as Free-Key
                                </button>
                              </div>
                            )}

                            {line.showCatalogSearch && (
                              <div className="rounded-lg bg-[#161718] border border-[#3E4042] p-2 space-y-1.5">
                                <div className="flex items-center gap-1.5 px-2 py-1 rounded-md bg-[#202123] border border-[#343537] focus-within:border-[#C7F33C]">
                                  <Search className="w-3 h-3 text-slate-400 shrink-0" />
                                  <input
                                    type="text"
                                    value={inlineSearchByLine[line.lineId] || ""}
                                    onChange={(e) =>
                                      setInlineSearchByLine((prev) => ({
                                        ...prev,
                                        [line.lineId]: e.target.value,
                                      }))
                                    }
                                    placeholder="Search master FG product..."
                                    className="w-full bg-transparent border-0 outline-none text-[11px] text-slate-100 placeholder:text-slate-500"
                                  />
                                </div>
                                <div className="max-h-40 overflow-y-auto divide-y divide-[#2A2B2D] custom-scrollbar">
                                  {inlineSearchResults.map((p) => (
                                    <button
                                      key={p.id}
                                      type="button"
                                      onClick={() => handleSelectProduct(line.lineId, p.id)}
                                      className="w-full flex items-center justify-between gap-2 px-2 py-1.5 text-left hover:bg-[#2A2B2D] transition-colors cursor-pointer"
                                    >
                                      <div className="flex items-center gap-2 min-w-0">
                                        <MiniThumb src={p.primaryImageUrl} />
                                        <span className="text-[11px] font-medium text-slate-200 truncate">
                                          {p.name}
                                        </span>
                                      </div>
                                      <span className="text-[10px] text-slate-500 shrink-0">
                                        {p.variants.length}{" "}
                                        {p.variants.length === 1 ? "formula" : "formulas"}
                                      </span>
                                    </button>
                                  ))}
                                </div>
                              </div>
                            )}

                            {/* Self-Learning Memory Toggle Strip */}
                            {selectedProduct &&
                              line.selectedVariantIds.length > 0 &&
                              line.normalizedPhrase.length >= 2 && (
                                <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-[#343537]/80">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      updateLine(line.lineId, (l) => ({
                                        ...l,
                                        rememberAlias: !l.rememberAlias,
                                      }))
                                    }
                                    className="inline-flex items-center gap-2 text-[11px] text-slate-300 hover:text-white cursor-pointer"
                                  >
                                    <span
                                      role="checkbox"
                                      aria-checked={line.rememberAlias}
                                      className={`w-4 h-4 rounded flex items-center justify-center border transition-colors shrink-0 ${
                                        line.rememberAlias
                                          ? "bg-[#242D16] border-[#688523] text-[#C7F33C]"
                                          : "border-[#4E5052] bg-[#2D2E30]"
                                      }`}
                                    >
                                      {line.rememberAlias && (
                                        <Check className="w-3 h-3 stroke-[2.5]" />
                                      )}
                                    </span>
                                    <span className="truncate">
                                      Remember{" "}
                                      <strong className="text-[#C7F33C]">
                                        &ldquo;{line.normalizedPhrase}&rdquo;
                                      </strong>{" "}
                                      &rarr; {selectedProduct.name}
                                    </span>
                                  </button>

                                  {line.rememberAlias && (
                                    <div className="flex items-center gap-1.5 shrink-0">
                                      {selectedProduct.variants.length > 1 &&
                                        line.selectedVariantIds.length === 1 && (
                                          <button
                                            type="button"
                                            onClick={() =>
                                              updateLine(line.lineId, (l) => ({
                                                ...l,
                                                rememberFormulaToo: !l.rememberFormulaToo,
                                              }))
                                            }
                                            className={`px-2 py-0.5 rounded-md border text-[10px] font-semibold cursor-pointer transition-colors ${
                                              line.rememberFormulaToo
                                                ? "bg-[#242D16] border-[#688523] text-[#C7F33C]"
                                                : "bg-[#1B1C1E] border-[#3E4042] text-slate-400 hover:text-white"
                                            }`}
                                          >
                                            {line.rememberFormulaToo
                                              ? "Exact formula"
                                              : "Product only"}
                                          </button>
                                        )}

                                      {companyId && (
                                        <div className="flex items-center p-0.5 rounded-md bg-[#161718] border border-[#343537]">
                                          <button
                                            type="button"
                                            onClick={() =>
                                              updateLine(line.lineId, (l) => ({
                                                ...l,
                                                rememberScope: "GLOBAL",
                                              }))
                                            }
                                            className={`px-1.5 py-0.5 rounded text-[9.5px] font-semibold cursor-pointer ${
                                              line.rememberScope === "GLOBAL"
                                                ? "bg-[#3A3B3C] text-[#C7F33C]"
                                                : "text-slate-500 hover:text-slate-200"
                                            }`}
                                          >
                                            All
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() =>
                                              updateLine(line.lineId, (l) => ({
                                                ...l,
                                                rememberScope: "CUSTOMER",
                                              }))
                                            }
                                            className={`px-1.5 py-0.5 rounded text-[9.5px] font-semibold cursor-pointer ${
                                              line.rememberScope === "CUSTOMER"
                                                ? "bg-[#3A3B3C] text-[#C7F33C]"
                                                : "text-slate-500 hover:text-slate-200"
                                            }`}
                                          >
                                            This Account
                                          </button>
                                        </div>
                                      )}
                                    </div>
                                  )}
                                </div>
                              )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Sticky Bottom Action Bar */}
            <div className="px-4 py-3 bg-[#1B1C1E] border-t border-[#343537] flex flex-wrap items-center justify-between gap-2 shrink-0">
              <div className="text-[11px] text-slate-400">
                {reviewLines.length === 0 ? (
                  <span>Paste text above and click Analyze Order.</span>
                ) : (
                  <span>
                    <strong className="text-slate-100 tabular-nums">
                      {summaryCounts.totalOutputRows}
                    </strong>{" "}
                    {summaryCounts.totalOutputRows === 1 ? "row" : "rows"} ready
                    {summaryCounts.learningCount > 0 ? (
                      <>
                        {" "}
                        ·{" "}
                        <span className="text-[#C7F33C] font-semibold">
                          Teaching {summaryCounts.learningCount} new{" "}
                          {summaryCounts.learningCount === 1 ? "term" : "terms"}
                        </span>
                      </>
                    ) : null}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-3 py-1.5 rounded-xl bg-[#2A2B2D] hover:bg-[#3A3B3C] border border-[#4E4F50] text-xs font-semibold text-slate-200 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={summaryCounts.totalOutputRows === 0 || isApplying}
                  onClick={() => void handleApplyToQuotation()}
                  className="px-4 py-1.5 rounded-xl bg-[#C7F33C] hover:bg-[#b0d635] disabled:opacity-45 disabled:cursor-not-allowed text-black text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  {isApplying ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                  )}
                  <span>
                    {isApplying
                      ? "Saving & Adding..."
                      : `Apply to Quotation (${summaryCounts.totalOutputRows})`}
                  </span>
                </button>
              </div>
            </div>
          </>
        ) : (
          /* AI MEMORY MANAGER TAB (Learned Terms + By Product Nickname Tagging) */
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
            <div className="px-4 py-2.5 border-b border-[#343537] bg-[#1D1E20] flex flex-wrap items-center justify-between gap-2.5 shrink-0">
              <div className="flex-1 min-w-[200px] flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-[#161718] border border-[#343537] focus-within:border-[#C7F33C]">
                <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <input
                  type="text"
                  value={memorySearch}
                  onChange={(e) => setMemorySearch(e.target.value)}
                  placeholder={
                    memoryViewMode === "terms"
                      ? "Search learned shorthand phrase or product..."
                      : "Search product name, brand, or existing nickname..."
                  }
                  className="w-full bg-transparent border-0 outline-none text-xs text-slate-100 placeholder:text-slate-500"
                />
                {memorySearch && (
                  <button
                    type="button"
                    onClick={() => setMemorySearch("")}
                    className="text-slate-400 hover:text-white cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {/* Sub-view Switch: Learned Terms vs By Product */}
                <div className="flex items-center gap-0.5 p-0.5 rounded-lg bg-[#161718] border border-[#343537]">
                  <button
                    type="button"
                    onClick={() => setMemoryViewMode("terms")}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer ${
                      memoryViewMode === "terms"
                        ? "bg-[#3A3B3C] text-[#C7F33C]"
                        : "text-slate-400 hover:text-white"
                    }`}
                  >
                    Learned ({aliases.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setMemoryViewMode("products")}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer ${
                      memoryViewMode === "products"
                        ? "bg-[#3A3B3C] text-[#C7F33C]"
                        : "text-slate-400 hover:text-white"
                    }`}
                  >
                    By Product ({memoryCatalogProducts.length})
                  </button>
                </div>

                {memoryViewMode === "terms" && (
                  <button
                    type="button"
                    onClick={() => setShowQuickAddForm((prev) => !prev)}
                    className="px-2.5 py-1.5 rounded-lg bg-[#242D16] hover:bg-[#2E3A1C] border border-[#688523] text-[#C7F33C] text-[11px] font-bold inline-flex items-center gap-1 transition-colors cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
                    <span>Add Alias</span>
                  </button>
                )}
              </div>
            </div>

            {/* Quick Add Alias Form (when toggled in Learned Terms mode) */}
            {memoryViewMode === "terms" && showQuickAddForm && (
              <div className="px-4 py-3 bg-[#1B1C1E] border-b border-[#343537] space-y-2.5 shrink-0">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                      Master FG Product
                    </span>
                    <FlatSelect
                      compact
                      ariaLabel="Select Master FG Product"
                      value={quickAddProductId}
                      options={memoryCatalogProducts.map((p) => ({
                        value: p.id,
                        label: p.name,
                      }))}
                      onChange={(val) => {
                        setQuickAddProductId(val);
                        setQuickAddVariantId("");
                      }}
                      className="!bg-[#161718] !border-[#3E4042] !rounded-lg !py-1.5 !px-2.5 !text-[11px]"
                    />
                  </div>
                  <div className="space-y-1">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                      Formula Scope
                    </span>
                    <FlatSelect
                      compact
                      ariaLabel="Select Formula Scope"
                      value={quickAddVariantId}
                      options={[
                        { value: "", label: "Product only (All formulas)" },
                        ...(quickAddSelectedProduct?.variants || []).map((v) => ({
                          value: v.id,
                          label: `Specific: ${v.formula}`,
                        })),
                      ]}
                      onChange={(val) => setQuickAddVariantId(val)}
                      className="!bg-[#161718] !border-[#3E4042] !rounded-lg !py-1.5 !px-2.5 !text-[11px]"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={quickAddPhrase}
                    onChange={(e) => setQuickAddPhrase(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        void handleSubmitQuickAdd();
                      }
                    }}
                    placeholder="Type internal nicknames (comma-separated for multiple)..."
                    className="flex-1 min-w-[220px] px-3 py-1.5 rounded-lg bg-[#161718] border border-[#3E4042] focus:border-[#C7F33C] text-xs text-slate-100 placeholder:text-slate-500 outline-none"
                  />

                  {companyId && (
                    <div className="flex items-center p-0.5 rounded-lg bg-[#161718] border border-[#343537]">
                      <button
                        type="button"
                        onClick={() => setQuickAddScope("GLOBAL")}
                        className={`px-2 py-1 rounded text-[10px] font-semibold cursor-pointer ${
                          quickAddScope === "GLOBAL"
                            ? "bg-[#3A3B3C] text-[#C7F33C]"
                            : "text-slate-400 hover:text-white"
                        }`}
                      >
                        All
                      </button>
                      <button
                        type="button"
                        onClick={() => setQuickAddScope("CUSTOMER")}
                        className={`px-2 py-1 rounded text-[10px] font-semibold cursor-pointer ${
                          quickAddScope === "CUSTOMER"
                            ? "bg-[#3A3B3C] text-[#C7F33C]"
                            : "text-slate-400 hover:text-white"
                        }`}
                      >
                        This Account
                      </button>
                    </div>
                  )}

                  <button
                    type="button"
                    disabled={!quickAddProductId || !quickAddPhrase.trim() || isSavingQuickAdd}
                    onClick={() => void handleSubmitQuickAdd()}
                    className="px-3.5 py-1.5 rounded-lg bg-[#C7F33C] hover:bg-[#b0d635] disabled:opacity-40 text-black text-xs font-bold inline-flex items-center gap-1 cursor-pointer transition-colors"
                  >
                    {isSavingQuickAdd ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                    )}
                    <span>Save Alias</span>
                  </button>
                </div>
              </div>
            )}

            <div className="flex-1 overflow-y-auto custom-scrollbar divide-y divide-[#2E3032]">
              {isLoadingMemory ? (
                <div className="py-16 flex flex-col items-center justify-center gap-2 text-xs text-slate-400">
                  <Loader2 className="w-4 h-4 animate-spin text-[#C7F33C]" />
                  <span>Loading AI Memory...</span>
                </div>
              ) : memoryViewMode === "terms" ? (
                filteredAliases.length === 0 ? (
                  <div className="py-16 px-6 text-center space-y-2.5">
                    <Layers className="w-7 h-7 text-slate-600 mx-auto" />
                    <p className="text-xs font-semibold text-slate-300">
                      No learned product aliases yet
                    </p>
                    <p className="text-[11px] text-slate-500 max-w-md mx-auto">
                      Confirm shorthand terms in Parse Order to teach AI automatically, or switch to By Product to tag internal nicknames right now.
                    </p>
                    <button
                      type="button"
                      onClick={() => setMemoryViewMode("products")}
                      className="px-3 py-1.5 rounded-lg bg-[#242D16] hover:bg-[#2E3A1C] border border-[#688523] text-[#C7F33C] text-xs font-semibold cursor-pointer"
                    >
                      Browse By Product
                    </button>
                  </div>
                ) : (
                  filteredAliases.map((alias) => (
                    <div
                      key={alias.id}
                      className="px-4 py-2.5 flex items-center justify-between gap-3 hover:bg-[#252728] transition-colors"
                    >
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-xs font-bold text-[#C7F33C]">
                            &ldquo;{alias.normalizedPhrase}&rdquo;
                          </span>
                          <span className="text-slate-500 text-xs">&rarr;</span>
                          <span className="text-xs font-semibold text-slate-100 truncate">
                            {alias.productName}
                            {alias.variantFormula ? ` - ${alias.variantFormula}` : ""}
                          </span>
                        </div>
                        <div className="flex items-center gap-2 text-[10.5px] text-slate-400">
                          <span className="px-1.5 py-[1px] rounded bg-[#18191A] border border-[#343537] text-slate-300">
                            {alias.companyName ? alias.companyName : "All Customers"}
                          </span>
                          <span className="tabular-nums">
                            Used {alias.usageCount}x
                          </span>
                        </div>
                      </div>

                      <button
                        type="button"
                        disabled={deletingAliasId === alias.id}
                        onClick={() => void handleDeleteAlias(alias.id)}
                        className="p-1.5 rounded-lg bg-[#2A2B2D] hover:bg-red-900/40 border border-[#3E4042] hover:border-red-800/60 text-slate-400 hover:text-red-300 transition-colors cursor-pointer shrink-0"
                        title="Delete learned alias"
                      >
                        {deletingAliasId === alias.id ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Trash2 className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  ))
                )
              ) : (
                /* BY PRODUCT VIEW: Quick internal nickname tagging per product */
                filteredMemoryProducts.map((prod) => {
                  const prodAliases = aliasesByProductId.get(prod.id) || [];
                  const draftVal = productNicknameDrafts[prod.id] || "";
                  const isSavingThis = savingProductAliasId === prod.id;

                  return (
                    <div
                      key={prod.id}
                      className="px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 hover:bg-[#252728]/70 transition-colors"
                    >
                      <div className="flex items-start gap-2.5 min-w-0 flex-1">
                        <MiniThumb src={prod.primaryImageUrl} />
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-xs font-semibold text-slate-100 truncate">
                              {prod.name}
                            </span>
                            <span className="text-[10px] text-slate-500">
                              {prod.variants.length}{" "}
                              {prod.variants.length === 1 ? "formula" : "formulas"}
                            </span>
                          </div>

                          {/* Existing Nickname Tag Chips */}
                          {prodAliases.length > 0 && (
                            <div className="flex items-center gap-1.5 flex-wrap">
                              {prodAliases.map((a) => (
                                <span
                                  key={a.id}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#242D16] border border-[#688523] text-[#C7F33C] text-[10.5px] font-semibold"
                                >
                                  <span>{a.normalizedPhrase}</span>
                                  {a.variantFormula && (
                                    <span className="text-[9.5px] text-slate-300 font-normal">
                                      ({a.variantFormula})
                                    </span>
                                  )}
                                  <button
                                    type="button"
                                    disabled={deletingAliasId === a.id}
                                    onClick={() => void handleDeleteAlias(a.id)}
                                    className="ml-0.5 text-slate-300 hover:text-red-300 cursor-pointer"
                                    title="Remove nickname"
                                  >
                                    <X className="w-2.5 h-2.5" />
                                  </button>
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Quick Inline Add Nickname Input */}
                      <div className="flex items-center gap-1.5 shrink-0 sm:w-64">
                        <input
                          type="text"
                          value={draftVal}
                          onChange={(e) =>
                            setProductNicknameDrafts((prev) => ({
                              ...prev,
                              [prod.id]: e.target.value,
                            }))
                          }
                          onKeyDown={(e) => {
                            if (e.key === "Enter" && draftVal.trim()) {
                              e.preventDefault();
                              void handleSaveNicknamesForProduct(prod.id, draftVal);
                            }
                          }}
                          placeholder="Add nickname (comma for multi)..."
                          className="flex-1 min-w-0 px-2.5 py-1 rounded-lg bg-[#161718] border border-[#343537] focus:border-[#C7F33C] text-[11px] text-slate-100 placeholder:text-slate-500 outline-none"
                        />
                        <button
                          type="button"
                          disabled={!draftVal.trim() || isSavingThis}
                          onClick={() =>
                            void handleSaveNicknamesForProduct(prod.id, draftVal)
                          }
                          className="w-7 h-7 rounded-lg bg-[#2A2B2D] hover:bg-[#C7F33C] hover:text-black disabled:opacity-35 border border-[#4E4F50] text-slate-200 flex items-center justify-center transition-colors cursor-pointer shrink-0"
                          title="Save nickname(s)"
                        >
                          {isSavingThis ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
                          )}
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}
