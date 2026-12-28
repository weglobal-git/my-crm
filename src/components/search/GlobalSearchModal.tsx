"use client";

import React, { useCallback, useMemo, useRef, useState } from "react";
import useSWR from "swr";
import { Loader2, Search, X as XIcon } from "lucide-react";
import { usePermissions } from "@/providers/PermissionProvider";
import { LightboxShell, ModalShell } from "@/components/ui/overlays";
import { matchesSmartSearch, prepareSmartSearchQuery } from "@/lib/smart-search";
import type { QuotationCurrency } from "@/lib/quotation/quotation-dto";
import {
  GLOBAL_SEARCH_MIN_QUERY_LENGTH,
  buildGlobalSearchKey,
  type GlobalSearchCapabilities,
  type GlobalSearchResponse,
  type GlobalSearchScope,
} from "@/lib/search/global-search-dto";
import {
  GlobalSearchPreviewPane,
  type GlobalSearchPageItem,
  type GlobalSearchResultEntry,
} from "./GlobalSearchPreviewPane";
import { GlobalSearchResultRow } from "./GlobalSearchResultRow";

interface GlobalSearchModalProps {
  isOpen: boolean;
  onClose: () => void;
  pages: GlobalSearchPageItem[];
  onNavigate: (href: string) => void;
  onIntentPrefetch?: (href: string) => void;
  onCancelPrefetch?: () => void;
}

const DEBOUNCE_MS = 180;

async function fetchGlobalSearch([, q]: readonly [string, string]): Promise<GlobalSearchResponse> {
  const res = await fetch(`/api/search/global?q=${encodeURIComponent(q)}`, {
    method: "GET",
    cache: "no-store",
  });
  if (!res.ok) {
    throw new Error(`Search failed (${res.status})`);
  }
  return (await res.json()) as GlobalSearchResponse;
}

export function GlobalSearchModal({
  isOpen,
  onClose,
  pages,
  onNavigate,
  onIntentPrefetch,
  onCancelPrefetch,
}: GlobalSearchModalProps) {
  const { canSee, isAdmin } = usePermissions();
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [activeScope, setActiveScope] = useState<GlobalSearchScope>("all");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [currency, setCurrency] = useState<QuotationCurrency>("THB");
  const [mobileDetailOpen, setMobileDetailOpen] = useState(false);
  const [lightboxImage, setLightboxImage] = useState<{
    url: string;
    name: string;
  } | null>(null);

  const inputRef = useRef<HTMLInputElement>(null);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rowRefs = useRef<Map<number, HTMLButtonElement>>(new Map());

  const [prevIsOpen, setPrevIsOpen] = useState(isOpen);
  if (isOpen !== prevIsOpen) {
    setPrevIsOpen(isOpen);
    if (!isOpen) {
      setQuery("");
      setDebouncedQuery("");
      setActiveScope("all");
      setSelectedIndex(0);
      setMobileDetailOpen(false);
      setLightboxImage(null);
    }
  }

  const clientCapabilities = useMemo<GlobalSearchCapabilities>(() => {
    const canProducts = isAdmin || canSee("product") || canSee("quotation") || canSee("pipeline.information");
    const canAccounts = isAdmin || canSee("contact") || canSee("pipeline.information");
    const canDeals = isAdmin || canSee("pipeline");
    return {
      canSearchProducts: canProducts,
      canSearchAccounts: canAccounts,
      canSearchDeals: canDeals,
      canOpenProductPage: canProducts,
      canOpenContactPage: isAdmin || canSee("contact"),
      canOpenContactInbox: isAdmin || canSee("contact.email"),
      canOpenPipelinePage: canDeals,
    };
  }, [isAdmin, canSee]);

  const swrKey = isOpen ? buildGlobalSearchKey(debouncedQuery) : null;
  const { data, isLoading, isValidating, error } = useSWR<GlobalSearchResponse>(
    swrKey,
    fetchGlobalSearch,
    {
      keepPreviousData: true,
      revalidateOnFocus: false,
      revalidateOnReconnect: false,
      dedupingInterval: 15_000,
    }
  );

  const capabilities = data?.capabilities ?? clientCapabilities;
  const trimmedQuery = query.trim();
  const isRemoteQueryReady = trimmedQuery.length >= GLOBAL_SEARCH_MIN_QUERY_LENGTH;
  const isSearchingRemote =
    isRemoteQueryReady &&
    (debouncedQuery.trim().toLowerCase() !== trimmedQuery.toLowerCase() ||
      isLoading ||
      isValidating);

  const matchedPages = useMemo<GlobalSearchPageItem[]>(() => {
    const prepared = prepareSmartSearchQuery(trimmedQuery);
    if (prepared.tokens.length === 0) return pages;
    return pages.filter((item) =>
      matchesSmartSearch([item.label, item.parentLabel, item.href], prepared)
    );
  }, [pages, trimmedQuery]);

  const remoteData = isRemoteQueryReady && data?.query ? data : null;
  const products = useMemo(() => remoteData?.products ?? [], [remoteData]);
  const accounts = useMemo(() => remoteData?.accounts ?? [], [remoteData]);
  const contacts = useMemo(() => remoteData?.contacts ?? [], [remoteData]);
  const deals = useMemo(() => remoteData?.deals ?? [], [remoteData]);

  const sections = useMemo(() => {
    const list: Array<{
      scope: Exclude<GlobalSearchScope, "all">;
      label: string;
      entries: GlobalSearchResultEntry[];
    }> = [];
    const allow = (s: Exclude<GlobalSearchScope, "all">) => activeScope === "all" || activeScope === s;

    if (isRemoteQueryReady && capabilities.canSearchProducts && allow("products") && products.length > 0) {
      list.push({ scope: "products", label: "Products", entries: products.map((p) => ({ kind: "product", id: `p:${p.id}`, data: p })) });
    }
    if (isRemoteQueryReady && capabilities.canSearchAccounts && allow("accounts") && accounts.length > 0) {
      list.push({ scope: "accounts", label: "Accounts", entries: accounts.map((a) => ({ kind: "account", id: `a:${a.id}`, data: a })) });
    }
    if (isRemoteQueryReady && capabilities.canSearchAccounts && allow("contacts") && contacts.length > 0) {
      list.push({ scope: "contacts", label: "Contacts", entries: contacts.map((c) => ({ kind: "contact", id: `c:${c.id}`, data: c })) });
    }
    if (isRemoteQueryReady && capabilities.canSearchDeals && allow("deals") && deals.length > 0) {
      list.push({ scope: "deals", label: "Deals", entries: deals.map((d) => ({ kind: "deal", id: `d:${d.id}`, data: d })) });
    }
    if (allow("pages") && matchedPages.length > 0) {
      list.push({ scope: "pages", label: "Pages", entries: matchedPages.map((pg) => ({ kind: "page", id: `pg:${pg.key}`, data: pg })) });
    }
    return list;
  }, [isRemoteQueryReady, capabilities, activeScope, products, accounts, contacts, deals, matchedPages]);

  const flatEntries = useMemo(() => sections.flatMap((s) => s.entries), [sections]);
  const safeSelectedIndex = flatEntries.length === 0 ? 0 : Math.min(selectedIndex, flatEntries.length - 1);
  const selectedEntry = flatEntries[safeSelectedIndex] ?? null;

  const scopePills = useMemo(() => {
    const items: Array<{ id: GlobalSearchScope; label: string; count?: number }> = [{ id: "all", label: "All" }];
    if (capabilities.canSearchProducts) {
      items.push({ id: "products", label: "Products", count: isRemoteQueryReady ? products.length : undefined });
    }
    if (capabilities.canSearchAccounts) {
      items.push({ id: "accounts", label: "Accounts", count: isRemoteQueryReady ? accounts.length : undefined });
      items.push({ id: "contacts", label: "Contacts", count: isRemoteQueryReady ? contacts.length : undefined });
    }
    if (capabilities.canSearchDeals) {
      items.push({ id: "deals", label: "Deals", count: isRemoteQueryReady ? deals.length : undefined });
    }
    items.push({ id: "pages", label: "Pages", count: trimmedQuery ? matchedPages.length : undefined });
    return items;
  }, [capabilities, isRemoteQueryReady, products.length, accounts.length, contacts.length, deals.length, trimmedQuery, matchedPages.length]);

  const handleQueryChange = useCallback((nextVal: string) => {
    setQuery(nextVal);
    setSelectedIndex(0);
    setMobileDetailOpen(false);
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    const nextTrimmed = nextVal.trim();
    if (nextTrimmed.length < GLOBAL_SEARCH_MIN_QUERY_LENGTH) {
      setDebouncedQuery("");
      return;
    }
    debounceTimerRef.current = setTimeout(() => {
      debounceTimerRef.current = null;
      setDebouncedQuery(nextTrimmed);
    }, DEBOUNCE_MS);
  }, []);

  const handleClear = useCallback(() => {
    handleQueryChange("");
    inputRef.current?.focus();
  }, [handleQueryChange]);

  const resolveEntryHref = useCallback(
    (entry: GlobalSearchResultEntry): string | null => {
      switch (entry.kind) {
        case "product":
          return capabilities.canOpenProductPage
            ? `/product?productId=${encodeURIComponent(entry.data.id)}`
            : null;
        case "account":
          return capabilities.canOpenContactPage
            ? `/contact?accountId=${encodeURIComponent(entry.data.id)}`
            : null;
        case "contact":
          return capabilities.canOpenContactPage
            ? `/contact?accountId=${encodeURIComponent(entry.data.companyId)}&tab=people&contactId=${encodeURIComponent(entry.data.id)}`
            : null;
        case "deal":
          return capabilities.canOpenPipelinePage
            ? `/pipeline?dealId=${encodeURIComponent(entry.data.id)}`
            : null;
        case "page":
          return entry.data.href;
      }
    },
    [capabilities]
  );

  const handleActivateEntry = useCallback(
    (entry: GlobalSearchResultEntry) => {
      const href = resolveEntryHref(entry);
      if (href) onNavigate(href);
    },
    [resolveEntryHref, onNavigate]
  );

  const handleRowClick = useCallback(
    (entry: GlobalSearchResultEntry, flatIdx: number) => {
      setSelectedIndex(flatIdx);
      if (entry.kind === "page") {
        onNavigate(entry.data.href);
        return;
      }
      if (typeof window !== "undefined" && window.innerWidth < 768) {
        setMobileDetailOpen(true);
      }
    },
    [onNavigate]
  );

  const handleRowDoubleClick = useCallback(
    (entry: GlobalSearchResultEntry) => {
      if (entry.kind !== "page") handleActivateEntry(entry);
    },
    [handleActivateEntry]
  );

  const handleContainerKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (
        (e.metaKey || e.ctrlKey) &&
        !e.altKey &&
        !e.shiftKey &&
        (e.key.toLowerCase() === "f" ||
          e.key.toLowerCase() === "k" ||
          e.code === "KeyF" ||
          e.code === "KeyK")
      ) {
        e.preventDefault();
        inputRef.current?.focus();
        inputRef.current?.select();
        return;
      }

      if (e.key === "ArrowDown") {
        e.preventDefault();
        if (flatEntries.length === 0) return;
        const nextIdx = Math.min(safeSelectedIndex + 1, flatEntries.length - 1);
        setSelectedIndex(nextIdx);
        rowRefs.current.get(nextIdx)?.scrollIntoView({ block: "nearest" });
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        if (flatEntries.length === 0) return;
        const nextIdx = Math.max(safeSelectedIndex - 1, 0);
        setSelectedIndex(nextIdx);
        rowRefs.current.get(nextIdx)?.scrollIntoView({ block: "nearest" });
      } else if (e.key === "Enter" && document.activeElement === inputRef.current) {
        e.preventDefault();
        if (selectedEntry) handleActivateEntry(selectedEntry);
      }
    },
    [flatEntries.length, safeSelectedIndex, selectedEntry, handleActivateEntry]
  );

  let runningIndex = 0;
  const showInitialSkeleton =
    isRemoteQueryReady && isSearchingRemote && !remoteData;

  return (
    <>
      <ModalShell
        isOpen={isOpen}
        onClose={onClose}
        size="default"
        layer="modal"
        hideHeader
        noBodyPadding
        ariaLabel="Global Search"
        surfaceClassName="h-[min(600px,82vh)]"
      >
        <div
          className="flex flex-col h-full min-h-0 bg-[#252728]"
          onKeyDown={handleContainerKeyDown}
        >
          {/* Top Search Bar */}
          <div className="flex items-center gap-2.5 px-4 py-2.5 border-b border-[#3A3B3C]/80 shrink-0">
            {isSearchingRemote ? (
              <Loader2 className="w-4 h-4 text-[#C7F33C] animate-spin shrink-0" />
            ) : (
              <Search
                className={`w-4 h-4 shrink-0 transition-colors ${
                  trimmedQuery ? "text-[#C7F33C]" : "text-slate-400"
                }`}
              />
            )}

            <input
              ref={inputRef}
              autoFocus
              type="text"
              value={query}
              onChange={(e) => handleQueryChange(e.target.value)}
              placeholder="Search products, formulas, HS-Code, accounts, contacts, deals..."
              className="flex-1 bg-transparent border-none outline-none text-[13px] text-slate-100 placeholder-slate-500 min-w-0"
            />

            {query && (
              <button
                type="button"
                onClick={handleClear}
                className="px-2 py-0.5 rounded-md text-[11px] font-medium text-slate-400 hover:text-slate-100 hover:bg-[#3A3B3C] transition-colors cursor-pointer shrink-0"
              >
                Clear
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              className="p-1 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-[#3A3B3C] transition-colors cursor-pointer shrink-0"
              title="Close (Esc)"
              aria-label="Close global search"
            >
              <XIcon className="w-4 h-4" />
            </button>
          </div>

          {/* Scope Filter Strip */}
          <div className="flex items-center gap-1 px-3 py-1.5 border-b border-[#3A3B3C]/60 overflow-x-auto hide-scrollbar shrink-0">
            {scopePills.map((pill) => {
              const isActive = activeScope === pill.id;
              return (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => {
                    setActiveScope(pill.id);
                    setSelectedIndex(0);
                    setMobileDetailOpen(false);
                    inputRef.current?.focus();
                  }}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
                    isActive
                      ? "bg-[#3A3B3C] text-[#C7F33C]"
                      : "text-slate-400 hover:text-slate-200 hover:bg-[#3A3B3C]/40"
                  }`}
                >
                  <span>{pill.label}</span>
                  {typeof pill.count === "number" && (
                    <span
                      className={`text-[10px] tabular-nums ${
                        isActive ? "text-[#C7F33C]/90" : "text-slate-500"
                      }`}
                    >
                      {pill.count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* Master-Detail Split Body */}
          <div className="flex-1 min-h-0 flex overflow-hidden">
            <div
              className={`${
                mobileDetailOpen ? "hidden md:flex" : "flex"
              } w-full md:w-[42%] md:border-r md:border-[#3A3B3C]/70 flex-col min-h-0 overflow-y-auto custom-scrollbar py-1.5`}
            >
              {showInitialSkeleton ? (
                <div className="px-3 py-2 space-y-2 animate-pulse">
                  {[1, 2, 3, 4, 5].map((n) => (
                    <div
                      key={n}
                      className="h-11 rounded-xl bg-[#3A3B3C]/45 flex items-center gap-2.5 px-2.5"
                    >
                      <div className="w-7 h-7 rounded-lg bg-[#4E4F50]/50 shrink-0" />
                      <div className="flex-1 space-y-1.5">
                        <div className="h-3 w-3/4 rounded bg-[#4E4F50]/60" />
                        <div className="h-2.5 w-1/2 rounded bg-[#4E4F50]/35" />
                      </div>
                    </div>
                  ))}
                </div>
              ) : error ? (
                <div className="px-4 py-8 text-center text-xs text-red-400">
                  Unable to load search results. Please try again.
                </div>
              ) : flatEntries.length === 0 ? (
                <div className="px-4 py-10 text-center">
                  <p className="text-xs font-medium text-slate-300">
                    No matches for &ldquo;{trimmedQuery}&rdquo;
                  </p>
                  <p className="text-[11px] text-slate-500 mt-1">
                    Try a product name, formula, HS-Code, company, or contact.
                  </p>
                </div>
              ) : (
                <>
                  {trimmedQuery.length === 1 && (
                    <div className="mx-3 mb-1.5 px-2.5 py-1.5 rounded-lg bg-[#1F2023] border border-[#3A3B3C]/70 text-[11px] text-slate-400">
                      Type 1 more character to search products, accounts &amp; contacts.
                    </div>
                  )}

                  {sections.map((section) => (
                    <div key={section.scope} className="mb-1.5 last:mb-0">
                      <div className="px-3.5 pt-1.5 pb-1 flex items-center justify-between">
                        <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                          {section.label}
                        </span>
                        <span className="text-[10px] text-slate-600 tabular-nums">
                          {section.entries.length}
                        </span>
                      </div>

                      <div className="space-y-0.5 px-2">
                        {section.entries.map((entry) => {
                          const flatIdx = runningIndex++;
                          const href = resolveEntryHref(entry);
                          return (
                            <GlobalSearchResultRow
                              key={entry.id}
                              entry={entry}
                              isSelected={flatIdx === safeSelectedIndex}
                              currency={currency}
                              buttonRef={(el) => {
                                if (el) rowRefs.current.set(flatIdx, el);
                                else rowRefs.current.delete(flatIdx);
                              }}
                              onClick={() => handleRowClick(entry, flatIdx)}
                              onDoubleClick={() => handleRowDoubleClick(entry)}
                              onMouseEnter={() => {
                                if (href) onIntentPrefetch?.(href);
                              }}
                              onMouseLeave={() => onCancelPrefetch?.()}
                            />
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </>
              )}
            </div>

            <div
              className={`${
                mobileDetailOpen ? "flex" : "hidden md:flex"
              } flex-1 min-w-0 min-h-0 flex-col bg-[#1F2023]/65`}
            >
              <GlobalSearchPreviewPane
                entry={selectedEntry}
                currency={currency}
                onCurrencyChange={setCurrency}
                capabilities={capabilities}
                onNavigate={onNavigate}
                onOpenLightbox={(url, name) => setLightboxImage({ url, name })}
                onMobileBack={
                  mobileDetailOpen ? () => setMobileDetailOpen(false) : undefined
                }
              />
            </div>
          </div>

          {/* Slim Keyboard Hint Footer */}
          <div className="hidden sm:flex items-center justify-between px-4 py-1.5 border-t border-[#3A3B3C]/70 bg-[#1F2023] text-[10px] text-slate-500 shrink-0">
            <div className="flex items-center gap-3">
              <span>
                <kbd className="font-mono text-slate-400">↑↓</kbd> Navigate
              </span>
              <span>
                <kbd className="font-mono text-slate-400">↵</kbd> Open
              </span>
              <span>
                <kbd className="font-mono text-slate-400">Esc</kbd> Close
              </span>
            </div>
            <span className="font-mono text-slate-500">⌘F / Ctrl+F</span>
          </div>
        </div>
      </ModalShell>

      <LightboxShell
        isOpen={Boolean(lightboxImage)}
        items={lightboxImage ? [lightboxImage] : []}
        currentIndex={0}
        onClose={() => setLightboxImage(null)}
      />
    </>
  );
}
