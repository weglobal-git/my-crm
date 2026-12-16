"use client";

import React from "react";
import { ShieldAlert } from "lucide-react";
import type { AccountOverviewResult } from "@/lib/actions/contact";

export interface AccountDealsSectionProps {
  deals: AccountOverviewResult["deals"];
  maskedOpportunityCount?: number;
  currentDealId?: string | null;
  metrics?: AccountOverviewResult["metrics"];
}

function formatMoney(val: number | null, currency: string | null = "THB") {
  if (val === null || val === undefined) return "—";
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: currency || "THB",
    maximumFractionDigits: 0,
  }).format(val);
}

function formatDate(date: Date | string | null) {
  if (!date) return null;
  const d = new Date(date);
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(d);
}

function statusPillClass(status: string) {
  if (status === "WON" || status === "COMPLETED") {
    return "bg-emerald-500/12 text-emerald-400";
  }
  if (status === "LOST" || status === "CANCELLED") {
    return "bg-rose-500/12 text-rose-400";
  }
  return "bg-[#C7F33C]/12 text-[#C7F33C]";
}

export const AccountDealsSection = React.memo(function AccountDealsSection({
  deals,
  maskedOpportunityCount = 0,
  currentDealId = null,
  metrics,
}: AccountDealsSectionProps) {
  return (
    <div className="flex flex-col px-4 py-3.5 pb-8 space-y-3.5">
      {/* Flat Inline Summary Metrics (Matching /radar Qualification Strip) */}
      {metrics && deals.length > 0 && (
        <div className="flex items-center flex-wrap gap-x-2 gap-y-1 text-[11.5px] text-slate-400 tabular-nums">
          <span className="font-semibold text-slate-100">
            {metrics.openDealsCount} Open
          </span>
          <span className="text-slate-600">·</span>
          <span className="text-emerald-400 font-medium">
            {metrics.wonDealsCount} Won
          </span>
          {metrics.winRate > 0 && (
            <>
              <span className="text-slate-600">·</span>
              <span>Win {metrics.winRate}%</span>
            </>
          )}
          {metrics.totalWonValue > 0 && (
            <>
              <span className="text-slate-600">·</span>
              <span className="text-[#C7F33C] font-medium">
                {formatMoney(metrics.totalWonValue, "THB")}
              </span>
            </>
          )}
        </div>
      )}

      {maskedOpportunityCount > 0 && (
        <div className="flex items-center gap-2 py-2 border-y border-[#3A3B3C]/60 text-[11.5px] text-amber-300/90">
          <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
          <span>
            {maskedOpportunityCount} additional deal(s) belong to other departments.
          </span>
        </div>
      )}

      {deals.length === 0 ? (
        <div className="py-10 text-center space-y-1">
          <p className="text-[13px] font-medium text-slate-200">No deals yet</p>
          <p className="text-xs text-slate-400">
            Pipeline deals linked to this account will appear here.
          </p>
        </div>
      ) : (
        <div className="border-t border-[#3A3B3C]/60 divide-y divide-[#3A3B3C]/60">
          {deals.map((deal) => {
            const isCurrent = Boolean(currentDealId && deal.id === currentDealId);
            const dueStr = formatDate(deal.dueDate);
            return (
              <div
                key={deal.id}
                className={`py-3 flex items-center justify-between gap-3 transition-colors ${
                  isCurrent ? "bg-[#C7F33C]/[0.05] -mx-4 px-4" : ""
                }`}
              >
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[13px] font-medium text-slate-100 truncate">
                      {deal.topic}
                    </span>
                    {isCurrent && (
                      <span className="text-[10px] font-medium px-1.5 py-0.5 rounded-full bg-[#C7F33C]/12 border border-[#C7F33C]/25 text-[#C7F33C] shrink-0">
                        Current
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 text-[11px] text-slate-400 truncate">
                    {deal.stage?.name && <span>{deal.stage.name}</span>}
                    {deal.owner?.name && <span>· {deal.owner.name}</span>}
                    {dueStr && <span className="tabular-nums">· Due {dueStr}</span>}
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0 tabular-nums">
                  <span className="text-xs font-medium text-slate-200">
                    {formatMoney(deal.value, deal.currency)}
                  </span>
                  <span
                    className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${statusPillClass(
                      deal.status
                    )}`}
                  >
                    {deal.status}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
});
