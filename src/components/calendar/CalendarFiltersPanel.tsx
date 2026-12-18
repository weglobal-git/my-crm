"use client";

import type { CalendarItemType } from "@/lib/calendar/calendar-dto";
import { EMPTY_CALENDAR_FILTERS, type CalendarFilters } from "@/lib/calendar/calendar-filters";
import { SlideOverPanel } from "@/components/ui/overlays";

interface Option {
  id: string;
  label: string;
  color?: string;
}

interface Props {
  isOpen: boolean;
  filters: CalendarFilters;
  owners: Option[];
  departments: Option[];
  tags: Option[];
  onChange: (filters: CalendarFilters) => void;
  onClose: () => void;
}

const sources: Array<{ id: CalendarItemType; label: string }> = [
  { id: "EVENT", label: "Events" },
  { id: "DEAL_GOODS_READY", label: "Goods Ready" },
  { id: "DEAL_GOODS_LOADING", label: "Goods Loading" },
];

export function CalendarFiltersPanel({
  isOpen,
  filters,
  owners,
  departments,
  tags,
  onChange,
  onClose,
}: Props) {
  const toggle = (key: keyof CalendarFilters, value: string) => {
    const current = filters[key] as string[];
    onChange({
      ...filters,
      [key]: current.includes(value)
        ? current.filter((item) => item !== value)
        : [...current, value],
    });
  };

  const section = (
    title: string,
    key: keyof CalendarFilters,
    options: Option[]
  ) =>
    options.length > 0 && (
      <fieldset className="border-b border-[#3A3B3C] p-4">
        <legend className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-400">
          {title}
        </legend>
        <div className="flex flex-wrap gap-2">
          {options.map((option) => {
            const active = (filters[key] as string[]).includes(option.id);
            return (
              <button
                key={option.id}
                type="button"
                onClick={() => toggle(key, option.id)}
                className={`rounded-full border px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                  active
                    ? "border-[#C7F33C] bg-[#C7F33C] text-black"
                    : "border-[#4E4F50] bg-[#3A3B3C] text-slate-300 hover:border-slate-400"
                }`}
              >
                {option.color && (
                  <span
                    className="mr-1.5 inline-block h-2 w-2 rounded-full"
                    style={{ backgroundColor: option.color }}
                  />
                )}
                {option.label}
              </button>
            );
          })}
        </div>
      </fieldset>
    );

  return (
    <SlideOverPanel
      isOpen={isOpen}
      onClose={onClose}
      size="compact"
      noBodyPadding
      ariaLabel="Calendar Filters"
      title="Filters"
      subtitle="Results update instantly"
    >
      <div className="flex-1 overflow-y-auto custom-scrollbar">
        {section("Source", "sources", sources)}
        {section("Tags", "tagIds", tags)}
        {section("Owner", "ownerIds", owners)}
        {section("Department", "departmentIds", departments)}
      </div>
      <footer className="flex justify-between border-t border-[#3A3B3C] p-4 shrink-0">
        <button
          type="button"
          onClick={() => onChange(EMPTY_CALENDAR_FILTERS)}
          className="rounded-xl px-4 py-2 text-sm font-medium text-slate-300 hover:bg-[#3A3B3C] cursor-pointer"
        >
          Clear all
        </button>
        <button
          type="button"
          onClick={onClose}
          className="rounded-xl bg-[#C7F33C] px-5 py-2 text-sm font-semibold text-black hover:bg-[#b0d635] cursor-pointer"
        >
          Done
        </button>
      </footer>
    </SlideOverPanel>
  );
}
