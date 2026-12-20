"use client";

import React from "react";
import { Check, Loader2 } from "lucide-react";
import { CalendarDatePicker } from "@/components/ui/CalendarDatePicker";
import {
  formatBangkokDueDateDisplay,
  parseDueDateString,
} from "@/lib/business-days";
import type { AiDueDatePresetDTO } from "@/lib/pipeline/ai-queue/decision-options";

export interface AiQueueDueDateFormProps {
  dueDateIso: string;
  onChangeDueDateIso: (iso: string) => void;
  dueReason: string;
  onChangeDueReason: (reason: string) => void;
  presets: AiDueDatePresetDTO[];
  blockedDates: ReadonlyArray<string>;
  isSubmitting: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

/**
 * Single flat unified Due Date composer inside AI Manager (zero nested bordered boxes).
 * Uses the canonical CRM CalendarDatePicker + holiday/leave-aware workday quick presets.
 */
export function AiQueueDueDateForm({
  dueDateIso,
  onChangeDueDateIso,
  dueReason,
  onChangeDueReason,
  presets,
  blockedDates,
  isSubmitting,
  onCancel,
  onConfirm,
}: AiQueueDueDateFormProps) {
  const parsedSelected = parseDueDateString(dueDateIso);
  const formattedSelected = parsedSelected
    ? formatBangkokDueDateDisplay(parsedSelected)
    : undefined;
  const minFutureDateIso = presets[0]?.dateIso;

  return (
    <div className="rounded-2xl bg-[#1C1C1D] border border-[#3A3B3C] overflow-hidden">
      <div className="px-3.5 py-2.5 grid grid-cols-1 sm:grid-cols-[175px_1fr] gap-2 items-center">
        <CalendarDatePicker
          value={dueDateIso}
          onChange={onChangeDueDateIso}
          ariaLabel="Select follow-up due date"
          allowClear={false}
          minDate={minFutureDateIso}
          disabledDates={blockedDates}
          disableSundays
          disabledDateNote="Sundays, company holidays & owner leave days are off."
          displayText={formattedSelected}
          placeholder="Select workday"
        />
        <div className="flex flex-wrap items-center gap-1.5">
          {presets.map((preset) => {
            const active = dueDateIso === preset.dateIso;
            return (
              <button
                key={preset.dateIso}
                type="button"
                onClick={() => onChangeDueDateIso(preset.dateIso)}
                className={`px-2.5 py-1 rounded-full text-[11px] font-medium transition-colors cursor-pointer ${
                  active
                    ? "bg-[#303235] text-[#C7F33C]"
                    : "text-slate-400 hover:text-slate-100 hover:bg-[#252728]"
                }`}
              >
                {preset.displayShort}
              </button>
            );
          })}
        </div>
      </div>

      <div className="border-t border-[#3A3B3C]/60 px-3.5 py-2">
        <input
          type="text"
          value={dueReason}
          onChange={(e) => onChangeDueReason(e.target.value)}
          placeholder="Reason / reminder note (min 10 chars)..."
          className="w-full bg-transparent text-xs text-slate-100 placeholder:text-slate-500 outline-none"
        />
      </div>

      <div className="border-t border-[#3A3B3C]/60 px-3.5 py-2 flex items-center justify-end gap-2">
        <button
          type="button"
          onClick={onCancel}
          className="px-2.5 py-1 rounded-full text-[11px] text-slate-400 hover:text-slate-100 cursor-pointer"
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={isSubmitting || !dueDateIso}
          onClick={onConfirm}
          className="h-7 px-3.5 rounded-full bg-[#C7F33C] hover:bg-[#b5df32] text-black text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-45"
        >
          {isSubmitting ? (
            <Loader2 className="w-3 h-3 animate-spin" />
          ) : (
            <Check className="w-3 h-3" />
          )}
          <span>Set Due Date</span>
        </button>
      </div>
    </div>
  );
}
