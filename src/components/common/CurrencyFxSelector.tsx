"use client";

import React, { useState } from "react";
import { QuotationCurrency } from "@/lib/quotation/quotation-dto";

interface CurrencyFxSelectorProps {
  currency: QuotationCurrency;
  exchangeRate: number;
  onChangeCurrency: (currency: QuotationCurrency) => void;
  onChangeExchangeRate: (rate: number) => void;
}

export function CurrencyFxSelector({
  currency,
  exchangeRate,
  onChangeCurrency,
  onChangeExchangeRate,
}: CurrencyFxSelectorProps) {
  const [editingDraft, setEditingDraft] = useState<string | null>(null);
  const displayedRate =
    editingDraft !== null
      ? editingDraft
      : exchangeRate > 0
      ? String(exchangeRate)
      : "";

  return (
    <div className="space-y-2">
      <div
        role="group"
        aria-label="Display currency"
        className="grid grid-cols-2 gap-1 p-0.5 bg-[#18191A] rounded-lg border border-[#353638]"
      >
        {(["THB", "USD"] as const).map((cur) => (
          <button
            key={cur}
            type="button"
            aria-pressed={currency === cur}
            onClick={() => onChangeCurrency(cur)}
            className={`py-1 rounded text-[10.5px] font-bold cursor-pointer transition-colors ${
              currency === cur
                ? "bg-[#C7F33C] text-black"
                : "text-slate-400 hover:text-white"
            }`}
          >
            {cur === "THB" ? "THB (฿)" : "USD ($)"}
          </button>
        ))}
      </div>

      {currency === "USD" && (
        <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[#18191A] border border-[#353638] text-[10.5px]">
          <span className="text-slate-400">FX Rate (THB/USD)</span>
          <input
            type="number"
            min="0.01"
            step="0.05"
            aria-label="FX Rate (THB/USD)"
            value={displayedRate}
            onFocus={() =>
              setEditingDraft(exchangeRate > 0 ? String(exchangeRate) : "")
            }
            onBlur={() => setEditingDraft(null)}
            onChange={(e) => {
              const raw = e.target.value;
              setEditingDraft(raw);
              const parsed = parseFloat(raw);
              if (Number.isFinite(parsed) && parsed > 0) {
                onChangeExchangeRate(parsed);
              }
            }}
            className="w-16 text-right bg-[#252728] border border-[#3E4042] rounded px-1.5 py-0.5 text-xs font-semibold text-slate-100 outline-none focus:border-[#C7F33C] tabular-nums"
          />
        </div>
      )}
    </div>
  );
}
