"use client";

import React, { useMemo } from "react";
import useSWR from "swr";
import { Loader2 } from "lucide-react";
import type { OverviewCompanyLog } from "@/lib/actions/contact";
import { getCompanySystemLogsKey } from "@/lib/contact/account-cache-keys";
import { fetchCompanySystemLogsGet } from "@/lib/pipeline-drawer-fetchers";
import { matchesSmartSearch, prepareSmartSearchQuery } from "@/lib/smart-search";

export interface AccountLogsSectionProps {
  companyId: string;
  searchQuery?: string;
}

function formatLogDateTime(date: Date | string) {
  return new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(date));
}

export const AccountLogsSection = React.memo(function AccountLogsSection({
  companyId,
  searchQuery = "",
}: AccountLogsSectionProps) {
  const { data: logs, isLoading } = useSWR<OverviewCompanyLog[]>(
    getCompanySystemLogsKey(companyId),
    () => fetchCompanySystemLogsGet(companyId),
    { revalidateOnFocus: false, dedupingInterval: 10_000 }
  );

  const filtered = useMemo(() => {
    const list = logs ?? [];
    const prepared = prepareSmartSearchQuery(searchQuery);
    if (prepared.tokens.length === 0) return list;
    return list.filter((l) =>
      matchesSmartSearch([l.summary, l.user?.name], prepared)
    );
  }, [logs, searchQuery]);

  if (isLoading && !logs) {
    return (
      <div className="px-4 py-10 flex items-center justify-center gap-2 text-xs text-[#9AA0A6]">
        <Loader2 className="w-4 h-4 animate-spin text-[#C7F33C]" />
        <span>Loading activity log...</span>
      </div>
    );
  }

  if (filtered.length === 0) {
    return (
      <div className="px-4 py-10 text-center text-xs text-slate-400">
        {searchQuery.trim() ? "No matching logs found." : "No account changes recorded yet."}
      </div>
    );
  }

  return (
    <div className="px-4 py-2 pb-8 divide-y divide-[#3A3B3C]/60">
      {filtered.map((log) => (
        <div key={log.id} className="py-3 first:pt-1.5 flex items-start gap-2.5">
          <div className="w-6 h-6 rounded-full bg-[#3A3B3C] shrink-0 overflow-hidden mt-0.5 flex items-center justify-center">
            {log.user?.image ? (
              <img
                src={log.user.image}
                alt={log.user.name || "User"}
                className="w-full h-full object-cover"
              />
            ) : (
              <span className="text-[10px] font-semibold text-[#C7F33C]">
                {(log.user?.name || "S").slice(0, 2).toUpperCase()}
              </span>
            )}
          </div>
          <div className="min-w-0 flex-1 space-y-0.5">
            <div className="text-[11px] text-slate-400">
              <span className="font-medium text-slate-100">
                {log.user?.name || "System"}
              </span>{" "}
              · <span className="tabular-nums">{formatLogDateTime(log.createdAt)}</span>
            </div>
            <p className="text-[12.5px] text-slate-300 whitespace-pre-wrap leading-relaxed">
              {log.summary}
            </p>
          </div>
        </div>
      ))}
    </div>
  );
});
