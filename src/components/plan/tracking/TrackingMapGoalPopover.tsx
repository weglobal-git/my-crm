"use client";

import React, { useState } from "react";
import { Check, X } from "lucide-react";
import type { TrackingCountrySummaryDto } from "@/lib/plan/core/tracking-types";

interface TrackingMapGoalPopoverProps {
  initialCountryCode: string;
  countrySummaries: Record<string, TrackingCountrySummaryDto>;
  targetYear: number;
  onChangeTargetYear: (year: number) => void;
  allSelectableCountries: Array<{ code: string; name: string }>;
  onSave: (payload: {
    countryCode: string;
    year: number;
    outreachQuota: number;
    distributorTarget: number;
    revenueTargetThb: number;
  }) => Promise<void>;
  onClose: () => void;
}

export const TrackingMapGoalPopover = React.memo(function TrackingMapGoalPopover({
  initialCountryCode,
  countrySummaries,
  targetYear,
  onChangeTargetYear,
  allSelectableCountries,
  onSave,
  onClose,
}: TrackingMapGoalPopoverProps) {
  const getInitialValues = (code: string) => {
    const t = countrySummaries[code.toUpperCase()]?.target;
    return {
      quota: String(t?.outreachQuota ?? 10),
      dist: String(t?.distributorTarget ?? 1),
      revM: t?.revenueTargetThb
        ? String(Number((t.revenueTargetThb / 1_000_000).toFixed(2)))
        : "0",
    };
  };

  const initial = getInitialValues(initialCountryCode);
  const [countryCode, setCountryCode] = useState(initialCountryCode);
  const [quota, setQuota] = useState(initial.quota);
  const [dist, setDist] = useState(initial.dist);
  const [revM, setRevM] = useState(initial.revM);
  const [isSaving, setIsSaving] = useState(false);

  const handleCountryChange = (nextCode: string) => {
    setCountryCode(nextCode);
    const vals = getInitialValues(nextCode);
    setQuota(vals.quota);
    setDist(vals.dist);
    setRevM(vals.revM);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    try {
      await onSave({
        countryCode,
        year: targetYear,
        outreachQuota: Math.max(0, parseInt(quota, 10) || 0),
        distributorTarget: Math.max(0, parseInt(dist, 10) || 0),
        revenueTargetThb: Math.max(0, (parseFloat(revM) || 0) * 1_000_000),
      });
      onClose();
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="rounded-xl bg-[#3A3B3C] border border-[#4E4F50] px-3 py-2.5 flex flex-wrap items-end gap-2.5 text-slate-100"
    >
      <label className="flex flex-col text-[10px] font-semibold text-slate-400 w-20">
        <span>Year</span>
        <select
          value={targetYear}
          onChange={(e) => onChangeTargetYear(Number(e.target.value))}
          className="mt-0.5 h-7 rounded-lg bg-[#252728] border border-[#4E4F50] px-2 text-xs font-semibold text-slate-100 outline-none focus:border-[#C7F33C]"
        >
          {[2026, 2027, 2028].map((yr) => (
            <option key={yr} value={yr}>
              {yr}
            </option>
          ))}
        </select>
      </label>

      <label className="flex flex-col text-[10px] font-semibold text-slate-400">
        <span>Country</span>
        <select
          value={countryCode}
          onChange={(e) => handleCountryChange(e.target.value)}
          className="mt-0.5 h-7 rounded-lg bg-[#252728] border border-[#4E4F50] px-2 text-xs font-semibold text-slate-100 outline-none focus:border-[#C7F33C]"
        >
          {allSelectableCountries.map((c) => (
            <option key={c.code} value={c.code}>
              {c.code} · {c.name}
            </option>
          ))}
        </select>
      </label>

      <label className="flex flex-col text-[10px] font-semibold text-slate-400 w-20">
        <span>Outreach</span>
        <input
          type="number"
          min={0}
          value={quota}
          onChange={(e) => setQuota(e.target.value)}
          className="mt-0.5 h-7 rounded-lg bg-[#252728] border border-[#4E4F50] px-2 text-xs font-semibold text-slate-100 outline-none focus:border-[#C7F33C]"
        />
      </label>

      <label className="flex flex-col text-[10px] font-semibold text-slate-400 w-16">
        <span>Dist.</span>
        <input
          type="number"
          min={0}
          value={dist}
          onChange={(e) => setDist(e.target.value)}
          className="mt-0.5 h-7 rounded-lg bg-[#252728] border border-[#4E4F50] px-2 text-xs font-semibold text-slate-100 outline-none focus:border-[#C7F33C]"
        />
      </label>

      <label className="flex flex-col text-[10px] font-semibold text-slate-400 w-24">
        <span>{targetYear} (฿M)</span>
        <input
          type="number"
          step="0.5"
          min={0}
          value={revM}
          onChange={(e) => setRevM(e.target.value)}
          className="mt-0.5 h-7 rounded-lg bg-[#252728] border border-[#4E4F50] px-2 text-xs font-semibold text-slate-100 outline-none focus:border-[#C7F33C]"
        />
      </label>

      <button
        type="submit"
        disabled={isSaving}
        className="inline-flex items-center gap-1 h-7 px-3 rounded-lg bg-[#C7F33C] hover:bg-[#b0d635] text-black text-xs font-bold cursor-pointer disabled:opacity-50"
      >
        <Check className="w-3 h-3" />
        <span>{isSaving ? "..." : "Save"}</span>
      </button>

      <button
        type="button"
        onClick={onClose}
        className="h-7 px-2 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-[#4E4F50] cursor-pointer"
        aria-label="Close goal editor"
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </form>
  );
});
