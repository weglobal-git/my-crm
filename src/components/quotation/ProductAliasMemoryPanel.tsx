"use client";

import React, { useMemo, useState } from "react";
import useSWR from "swr";
import {
  Brain,
  Check,
  Layers,
  Loader2,
  Plus,
  Search,
  Trash2,
  X,
} from "lucide-react";
import {
  deleteQuotationProductAlias,
  getQuotationAiMemoryData,
  saveQuotationProductAliases,
} from "@/lib/actions/quotation-ai";
import type {
  AiCatalogProductSummary,
  QuotationProductAliasDTO,
} from "@/lib/quotation/quotation-ai-parser";
import { FlatSelect } from "@/components/ui/FormControls";
import { SlideOverPanel } from "@/components/ui/overlays";
import { matchesSmartSearch, prepareSmartSearchQuery } from "@/lib/smart-search";

export interface ProductAliasMemoryPanelProps {
  companyId?: string | null;
  companyName?: string | null;
  embedded?: boolean;
}

/**
 * Shared Product Brain Alias Manager (Global shared nicknames + Account-specific nicknames).
 * Embedded inside Card Actions > AI Playbook and opened as a drawer from Product Catalog.
 * Zero shadows, zero useEffect, 100% English UI.
 */
export function ProductAliasMemoryPanel({
  companyId = null,
  companyName = null,
  embedded = false,
}: ProductAliasMemoryPanelProps) {
  const [viewMode, setViewMode] = useState<"terms" | "products">("terms");
  const [scopeFilter, setScopeFilter] = useState<"ALL" | "GLOBAL" | "CUSTOMER">("ALL");
  const [searchQuery, setSearchQuery] = useState("");
  const [showAddForm, setShowAddForm] = useState(false);

  const [selectedProductId, setSelectedProductId] = useState("");
  const [selectedVariantId, setSelectedVariantId] = useState("");
  const [phraseInput, setPhraseInput] = useState("");
  const [addScope, setAddScope] = useState<"GLOBAL" | "CUSTOMER">(
    companyId ? "CUSTOMER" : "GLOBAL"
  );
  const [isSaving, setIsSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [draftByProductId, setDraftByProductId] = useState<Record<string, string>>({});
  const [savingProductId, setSavingProductId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const { data, isLoading, mutate } = useSWR(
    ["product-alias-memory", companyId || "GLOBAL"],
    () => getQuotationAiMemoryData({ companyId: companyId || undefined }),
    { revalidateOnFocus: false, dedupingInterval: 20_000 }
  );

  const aliases = useMemo<QuotationProductAliasDTO[]>(() => data?.aliases ?? [], [data?.aliases]);
  const products = useMemo<AiCatalogProductSummary[]>(
    () => data?.catalogProducts ?? [],
    [data?.catalogProducts]
  );

  const preparedSearch = useMemo(() => prepareSmartSearchQuery(searchQuery), [searchQuery]);

  const filteredAliases = useMemo(() => {
    return aliases.filter((a) => {
      if (scopeFilter === "GLOBAL" && a.companyId) return false;
      if (scopeFilter === "CUSTOMER" && (!companyId || a.companyId !== companyId)) return false;
      if (preparedSearch.tokens.length === 0) return true;
      return matchesSmartSearch(
        [a.normalizedPhrase, a.productName, a.variantFormula, a.companyName],
        preparedSearch
      );
    });
  }, [aliases, scopeFilter, companyId, preparedSearch]);

  const filteredProducts = useMemo(() => {
    if (preparedSearch.tokens.length === 0) return products;
    return products.filter((p) =>
      matchesSmartSearch(
        [p.name, p.brand, p.category, ...p.variants.map((v) => v.formula)],
        preparedSearch
      )
    );
  }, [products, preparedSearch]);

  const aliasesByProductId = useMemo(() => {
    const map = new Map<string, QuotationProductAliasDTO[]>();
    for (const a of aliases) {
      const list = map.get(a.productId) ?? [];
      list.push(a);
      map.set(a.productId, list);
    }
    return map;
  }, [aliases]);

  const selectedProduct = useMemo(
    () => products.find((p) => p.id === selectedProductId) ?? null,
    [products, selectedProductId]
  );

  const handleSaveQuickAdd = async () => {
    const targetProd = selectedProduct;
    if (!targetProd || !phraseInput.trim() || isSaving) return;
    const phrases = phraseInput
      .split(",")
      .map((s) => s.trim())
      .filter((s) => s.length >= 2);
    if (phrases.length === 0) return;

    setIsSaving(true);
    setFeedback(null);
    try {
      await saveQuotationProductAliases(
        phrases.map((rawPhrase) => ({
          rawPhrase,
          productId: targetProd.id,
          variantId: selectedVariantId || null,
          companyId: addScope === "CUSTOMER" && companyId ? companyId : null,
          scope: addScope === "CUSTOMER" && companyId ? "CUSTOMER" : "GLOBAL",
        }))
      );
      setPhraseInput("");
      setShowAddForm(false);
      await mutate();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : "Failed to save alias");
    } finally {
      setIsSaving(false);
    }
  };

  const handleSaveInlineProductAlias = async (productId: string, rawInput: string) => {
    const phrases = rawInput
      .split(",")
      .map((s) => s.trim())
      .filter((s) => s.length >= 2);
    if (phrases.length === 0 || savingProductId) return;
    setSavingProductId(productId);
    setFeedback(null);
    try {
      await saveQuotationProductAliases(
        phrases.map((rawPhrase) => ({
          rawPhrase,
          productId,
          variantId: null,
          companyId: addScope === "CUSTOMER" && companyId ? companyId : null,
          scope: addScope === "CUSTOMER" && companyId ? "CUSTOMER" : "GLOBAL",
        }))
      );
      setDraftByProductId((prev) => ({ ...prev, [productId]: "" }));
      await mutate();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : "Failed to save nickname");
    } finally {
      setSavingProductId(null);
    }
  };

  const handleDeleteAlias = async (id: string) => {
    if (deletingId) return;
    setDeletingId(id);
    setFeedback(null);
    try {
      await deleteQuotationProductAlias(id);
      await mutate();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : "Failed to delete alias");
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className={embedded ? "space-y-3" : "flex flex-col flex-1 min-h-0"}>
      {/* Controls Bar */}
      <div className={embedded ? "space-y-2.5" : "px-4 py-3 border-b border-[#343537] space-y-2.5 shrink-0"}>
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-1 bg-[#1C1C1D] p-0.5 rounded-lg border border-[#343537]">
            <button
              type="button"
              onClick={() => setViewMode("terms")}
              className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer ${
                viewMode === "terms"
                  ? "bg-[#3A3B3C] text-[#C7F33C]"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              Learned Terms ({aliases.length})
            </button>
            <button
              type="button"
              onClick={() => setViewMode("products")}
              className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer ${
                viewMode === "products"
                  ? "bg-[#3A3B3C] text-[#C7F33C]"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              By Product
            </button>
          </div>

          {viewMode === "terms" && (
            <button
              type="button"
              onClick={() => setShowAddForm((v) => !v)}
              className="h-7 px-2.5 rounded-lg bg-[#242D16] hover:bg-[#2E3A1C] border border-[#688523] text-[#C7F33C] text-[11px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer"
            >
              {showAddForm ? <X className="w-3 h-3" /> : <Plus className="w-3 h-3" />}
              <span>{showAddForm ? "Close" : "Add Alias"}</span>
            </button>
          )}
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <div className="relative flex-1 min-w-[160px]">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={
                viewMode === "terms"
                  ? "Search customer nicknames or products..."
                  : "Search catalog products..."
              }
              className="w-full h-8 pl-8 pr-7 rounded-xl bg-[#18191B] border border-[#343537] focus:border-[#C7F33C]/70 text-xs text-slate-100 placeholder:text-slate-500 outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
                aria-label="Clear search"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>

          {companyId && (
            <div className="flex items-center gap-0.5 bg-[#18191B] p-0.5 rounded-lg border border-[#343537] shrink-0">
              {(
                [
                  { id: "ALL", label: "All" },
                  { id: "GLOBAL", label: "Global" },
                  { id: "CUSTOMER", label: "Account" },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setScopeFilter(opt.id)}
                  className={`px-2 py-1 rounded text-[10.5px] font-semibold transition-colors cursor-pointer ${
                    scopeFilter === opt.id
                      ? "bg-[#3A3B3C] text-[#C7F33C]"
                      : "text-slate-400 hover:text-slate-200"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {feedback && <p className="text-[11px] text-rose-400">{feedback}</p>}
      </div>

      {/* Add Alias Form */}
      {viewMode === "terms" && showAddForm && (
        <div className="p-3 rounded-xl bg-[#1B1C1E] border border-[#343537] space-y-2.5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <FlatSelect
              compact
              ariaLabel="Select Master Product"
              placeholder="Select product..."
              value={selectedProductId}
              options={products.map((p) => ({ value: p.id, label: p.name }))}
              onChange={(val) => {
                setSelectedProductId(val);
                setSelectedVariantId("");
              }}
            />
            <FlatSelect
              compact
              ariaLabel="Select Formula"
              value={selectedVariantId}
              options={[
                { value: "", label: "All formulas" },
                ...(selectedProduct?.variants ?? []).map((v) => ({
                  value: v.id,
                  label: v.formula,
                })),
              ]}
              onChange={setSelectedVariantId}
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={phraseInput}
              onChange={(e) => setPhraseInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void handleSaveQuickAdd();
                }
              }}
              placeholder="Nicknames (comma-separated, e.g. tomato salt, red keratin)..."
              className="flex-1 min-w-[180px] h-8 px-2.5 rounded-lg bg-[#161718] border border-[#3E4042] focus:border-[#C7F33C] text-xs text-slate-100 placeholder:text-slate-500 outline-none"
            />
            {companyId && (
              <div className="flex items-center p-0.5 rounded-lg bg-[#161718] border border-[#343537]">
                <button
                  type="button"
                  onClick={() => setAddScope("GLOBAL")}
                  className={`px-2 py-1 rounded text-[10px] font-semibold cursor-pointer ${
                    addScope === "GLOBAL"
                      ? "bg-[#3A3B3C] text-[#C7F33C]"
                      : "text-slate-400 hover:text-white"
                  }`}
                >
                  Global
                </button>
                <button
                  type="button"
                  onClick={() => setAddScope("CUSTOMER")}
                  className={`px-2 py-1 rounded text-[10px] font-semibold cursor-pointer ${
                    addScope === "CUSTOMER"
                      ? "bg-[#3A3B3C] text-[#C7F33C]"
                      : "text-slate-400 hover:text-white"
                  }`}
                >
                  {companyName ? "This Account" : "Account"}
                </button>
              </div>
            )}
            <button
              type="button"
              disabled={!selectedProductId || !phraseInput.trim() || isSaving}
              onClick={() => void handleSaveQuickAdd()}
              className="h-8 px-3 rounded-lg bg-[#C7F33C] hover:bg-[#b5dc35] disabled:opacity-40 text-black text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
            >
              {isSaving ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Check className="w-3.5 h-3.5 stroke-[2.5]" />
              )}
              <span>Save</span>
            </button>
          </div>
        </div>
      )}

      {/* List Body */}
      <div
        className={
          embedded
            ? "rounded-xl border border-[#343537] bg-[#1C1C1D] divide-y divide-[#2E3032] max-h-[420px] overflow-y-auto custom-scrollbar"
            : "flex-1 min-h-0 overflow-y-auto custom-scrollbar divide-y divide-[#2E3032]"
        }
      >
        {isLoading && !data ? (
          <div className="py-12 flex items-center justify-center gap-2 text-xs text-slate-400">
            <Loader2 className="w-4 h-4 animate-spin text-[#C7F33C]" />
            <span>Loading product aliases...</span>
          </div>
        ) : viewMode === "terms" ? (
          filteredAliases.length === 0 ? (
            <div className="py-10 px-4 text-center space-y-2">
              <Layers className="w-6 h-6 text-slate-600 mx-auto" />
              <p className="text-xs font-medium text-slate-300">No product aliases yet</p>
              <p className="text-[11px] text-slate-500">
                Add shared Global names or customer-specific nicknames so AI understands every chat &amp; email.
              </p>
            </div>
          ) : (
            filteredAliases.map((alias) => (
              <div
                key={alias.id}
                className="px-3.5 py-2.5 flex items-center justify-between gap-2.5 hover:bg-[#252728] transition-colors"
              >
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-xs font-bold text-[#C7F33C]">
                      &ldquo;{alias.normalizedPhrase}&rdquo;
                    </span>
                    <span className="text-slate-500 text-xs">&rarr;</span>
                    <span className="text-xs font-medium text-slate-100 truncate">
                      {alias.productName}
                      {alias.variantFormula ? ` · ${alias.variantFormula}` : ""}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 text-[10.5px] text-slate-400">
                    <span className="px-1.5 py-[1px] rounded bg-[#18191A] border border-[#343537] text-slate-300">
                      {alias.companyName ? alias.companyName : "Global (All Customers)"}
                    </span>
                    <span className="tabular-nums">Used {alias.usageCount}x</span>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={deletingId === alias.id}
                  onClick={() => void handleDeleteAlias(alias.id)}
                  className="p-1.5 rounded-lg bg-[#2A2B2D] hover:bg-rose-950/60 border border-[#3E4042] text-slate-400 hover:text-rose-300 transition-colors cursor-pointer shrink-0"
                  title="Delete alias"
                  aria-label={`Delete ${alias.normalizedPhrase}`}
                >
                  {deletingId === alias.id ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Trash2 className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>
            ))
          )
        ) : (
          filteredProducts.map((prod) => {
            const prodAliases = aliasesByProductId.get(prod.id) ?? [];
            const draft = draftByProductId[prod.id] ?? "";
            const isSavingThis = savingProductId === prod.id;
            return (
              <div
                key={prod.id}
                className="px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 hover:bg-[#252728]/70 transition-colors"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="text-xs font-semibold text-slate-100 truncate">{prod.name}</p>
                  {prodAliases.length > 0 && (
                    <div className="flex items-center gap-1 flex-wrap">
                      {prodAliases.map((a) => (
                        <span
                          key={a.id}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#242D16] border border-[#688523] text-[#C7F33C] text-[10.5px] font-semibold"
                        >
                          <span>{a.normalizedPhrase}</span>
                          <button
                            type="button"
                            disabled={deletingId === a.id}
                            onClick={() => void handleDeleteAlias(a.id)}
                            className="text-slate-300 hover:text-rose-300 cursor-pointer"
                            title="Remove nickname"
                          >
                            <X className="w-2.5 h-2.5" />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
                <div className="flex items-center gap-1.5 shrink-0 sm:w-52">
                  <input
                    type="text"
                    value={draft}
                    onChange={(e) =>
                      setDraftByProductId((prev) => ({ ...prev, [prod.id]: e.target.value }))
                    }
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && draft.trim()) {
                        e.preventDefault();
                        void handleSaveInlineProductAlias(prod.id, draft);
                      }
                    }}
                    placeholder="Add nickname (comma)..."
                    className="flex-1 min-w-0 h-7 px-2 rounded-lg bg-[#161718] border border-[#343537] focus:border-[#C7F33C] text-[11px] text-slate-100 placeholder:text-slate-500 outline-none"
                  />
                  <button
                    type="button"
                    disabled={!draft.trim() || isSavingThis}
                    onClick={() => void handleSaveInlineProductAlias(prod.id, draft)}
                    className="w-7 h-7 rounded-lg bg-[#2A2B2D] hover:bg-[#C7F33C] hover:text-black disabled:opacity-35 border border-[#4E4F50] text-slate-200 flex items-center justify-center transition-colors cursor-pointer shrink-0"
                    title="Save nickname"
                  >
                    {isSavingThis ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Plus className="w-3.5 h-3.5" />
                    )}
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

export function ProductAliasMemoryDrawer({
  isOpen,
  onClose,
}: {
  isOpen: boolean;
  onClose: () => void;
}) {
  return (
    <SlideOverPanel
      isOpen={isOpen}
      onClose={onClose}
      size="default"
      noBodyPadding
      ariaLabel="AI Product Aliases"
      title={
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="w-7 h-7 rounded-lg bg-[#242D16] border border-[#688523] flex items-center justify-center text-[#C7F33C] shrink-0">
            <Brain className="w-3.5 h-3.5" />
          </span>
          <div className="min-w-0">
            <span className="block text-sm font-bold text-slate-100 truncate">
              AI Product Aliases
            </span>
            <span className="block text-[11px] text-slate-400 font-normal truncate">
              Shared Global &amp; Customer product nicknames for AI understanding
            </span>
          </div>
        </div>
      }
    >
      {isOpen && <ProductAliasMemoryPanel />}
    </SlideOverPanel>
  );
}
