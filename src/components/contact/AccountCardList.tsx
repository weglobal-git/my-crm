"use client";

import React, { useEffect, useRef } from "react";
import { Loader2, Building2 } from "lucide-react";
import type { AccountCardDTO } from "@/lib/contact/account-card-dto";
import type { AccountCardDensity } from "@/lib/contact/account-card-density-shared";
import { AccountCardRow } from "./AccountCardRow";

interface AccountCardListProps {
  accounts: AccountCardDTO[];
  cardDensity?: AccountCardDensity;
  isLoading: boolean;
  isLoadingMore: boolean;
  hasMore: boolean;
  totalAccounts: number;
  selectedAccountId: string | null;
  onSelectAccount: (id: string) => void;
  onRatingChange: (id: string, newRating: number) => void;
  onLoadMore: () => void;
  onRowIntent?: (id: string) => void;
  onOpenAISummary?: (id: string) => void;
  headerAction?: React.ReactNode;
}

function AccountRowSkeleton({ density = "compact" }: { density?: AccountCardDensity }) {
  if (density === "compact") {
    return (
      <div className="w-full px-3 py-1.5 min-h-[36px] flex items-center border-b border-[#3A3B3C]/60 animate-pulse select-none">
        <div className="hidden sm:grid grid-cols-[92px_minmax(0,1fr)_124px_104px_100px] gap-3 items-center w-full">
          <div className="w-[92px] shrink-0 flex items-center gap-1.5">
            <div className="h-3 w-8 rounded bg-[#3A3B3C]" />
            <div className="h-2.5 w-6 rounded bg-[#3A3B3C]/70" />
          </div>
          <div className="min-w-0 pr-2 flex items-center">
            <div className="h-3.5 w-40 rounded bg-[#3A3B3C]" />
          </div>
          <div className="w-[124px] shrink-0 flex items-center gap-1">
            <div className="w-3 h-3 rounded-sm bg-[#3A3B3C]" />
            <div className="h-3 w-3 rounded bg-[#3A3B3C]/70" />
          </div>
          <div className="w-[104px] shrink-0 flex items-center">
            <div className="h-3 w-14 rounded bg-[#3A3B3C]/80" />
          </div>
          <div className="w-[100px] shrink-0 flex items-center justify-end">
            <div className="h-3 w-14 rounded bg-[#3A3B3C]/80" />
          </div>
        </div>

        <div className="flex sm:hidden items-center justify-between w-full">
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <div className="h-3 w-8 rounded bg-[#3A3B3C] shrink-0" />
            <div className="h-3.5 w-32 rounded bg-[#3A3B3C]" />
          </div>
          <div className="h-3 w-12 rounded bg-[#3A3B3C]/70 shrink-0" />
        </div>
      </div>
    );
  }

  return (
    <div className="w-full bg-[#3A3B3C]/60 rounded-xl px-4 py-2 mb-2 min-h-[56px] flex items-center border border-transparent animate-pulse select-none">
      <div className="hidden sm:grid grid-cols-[72px_minmax(0,1fr)_170px_120px_100px] gap-4 items-center w-full">
        {/* Col 1: Win Rate % & Valued Deals Ratio */}
        <div className="w-[72px] shrink-0 flex flex-col justify-center gap-1">
          <div className="h-3.5 w-10 rounded bg-[#4E4F50]/70" />
          <div className="h-2.5 w-6 rounded bg-[#4E4F50]/50" />
        </div>

        {/* Col 2: Name & Legal Subtitle */}
        <div className="min-w-0 pr-2 flex flex-col justify-center gap-1.5">
          <div className="h-3.5 w-36 rounded bg-[#4E4F50]/70" />
          <div className="h-2.5 w-24 rounded bg-[#4E4F50]/50" />
        </div>

        {/* Col 3: 5 Stars */}
        <div className="w-[170px] shrink-0 flex items-center gap-1">
          {[1, 2, 3, 4, 5].map((s) => (
            <div key={s} className="w-3 h-3 rounded-sm bg-[#4E4F50]/60" />
          ))}
        </div>

        {/* Col 4: Type */}
        <div className="w-[120px] shrink-0 flex items-center">
          <div className="h-3 w-16 rounded bg-[#4E4F50]/60" />
        </div>

        {/* Col 5: Country */}
        <div className="w-[100px] shrink-0 flex items-center justify-end">
          <div className="h-3 w-16 rounded bg-[#4E4F50]/60" />
        </div>
      </div>

      {/* Mobile Skeleton */}
      <div className="flex sm:hidden items-center justify-between w-full py-1">
        <div className="flex items-center gap-3 min-w-0 flex-1">
          <div className="shrink-0 flex flex-col items-center justify-center min-w-[50px] gap-1">
            <div className="h-3.5 w-10 rounded bg-[#4E4F50]/70" />
            <div className="h-2.5 w-6 rounded bg-[#4E4F50]/50" />
          </div>
          <div className="flex flex-col gap-1 min-w-0 flex-1">
            <div className="h-3.5 w-32 rounded bg-[#4E4F50]/70" />
            <div className="h-2.5 w-20 rounded bg-[#4E4F50]/50" />
          </div>
        </div>
      </div>
    </div>
  );
}

export function AccountCardList({
  accounts,
  cardDensity = "compact",
  isLoading,
  isLoadingMore,
  hasMore,
  totalAccounts,
  onSelectAccount,
  onRatingChange,
  onLoadMore,
  onRowIntent,
  onOpenAISummary,
  headerAction,
}: AccountCardListProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const loadMoreRef = useRef(onLoadMore);

  useEffect(() => {
    loadMoreRef.current = onLoadMore;
  }, [onLoadMore]);

  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!sentinel) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting && hasMore && !isLoadingMore && !isLoading) {
          loadMoreRef.current();
        }
      },
      {
        root: containerRef.current,
        rootMargin: "300px",
        threshold: 0,
      }
    );

    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasMore, isLoadingMore, isLoading]);

  const skeletonRows = cardDensity === "compact" ? [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] : [1, 2, 3, 4, 5];

  return (
    <div
      ref={containerRef}
      className="flex-1 min-h-0 overflow-y-auto pb-8 hide-scrollbar select-none pr-1"
    >
      {/* Unified Sticky Top Header (100% matched with ProductCardList) */}
      <div className="hidden md:flex h-10 items-center justify-between mb-2 px-3 sticky top-0 bg-[#252728] z-20">
        <span className="font-black text-xs uppercase text-slate-100 tracking-wider">
          ACCOUNT
        </span>
        {headerAction && <div>{headerAction}</div>}
      </div>

      {/* Main Content */}
      {isLoading && accounts.length === 0 ? (
        <div className={cardDensity === "compact" ? "" : "space-y-2"}>
          {skeletonRows.map((idx) => (
            <AccountRowSkeleton key={idx} density={cardDensity} />
          ))}
        </div>
      ) : accounts.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-24 text-center">
          <Building2 className="w-12 h-12 text-slate-600 mb-3" />
          <p className="text-sm font-bold text-slate-300">No accounts found</p>
          <p className="text-xs text-slate-500 mt-1 max-w-sm">
            Try adjusting your search query, or selecting different type or country filters.
          </p>
        </div>
      ) : (
        <div>
          {accounts.map((account) => (
            <AccountCardRow
              key={account.id}
              account={account}
              cardDensity={cardDensity}
              onSelect={onSelectAccount}
              onRatingChange={onRatingChange}
              onIntent={onRowIntent}
              onOpenAISummary={onOpenAISummary}
            />
          ))}

          {/* Infinite Scroll Sentinel */}
          <div ref={sentinelRef} className="py-4 flex items-center justify-center">
            {isLoadingMore && (
              <div className="flex items-center gap-2 text-xs text-slate-400">
                <Loader2 className="w-4 h-4 text-[#C7F33C] animate-spin" />
                <span>Loading more accounts...</span>
              </div>
            )}
            {!hasMore && accounts.length > 0 && (
              <span className="text-xs text-slate-500 font-medium tabular-nums">
                All {totalAccounts} accounts loaded
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
