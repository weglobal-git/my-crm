"use client";

import {
  CalendarDays,
  CalendarRange,
  ChevronLeft,
  ChevronRight,
  X,
} from "lucide-react";
import { createPortal } from "react-dom";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { MobileSheetShell } from "@/components/ui/overlays";

const MONTHS_SHORT = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

function parseMonth(value: string): { year: number; month: number } | null {
  const match = /^(\d{4})-(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (!year || month < 1 || month > 12) return null;
  return { year, month };
}

function parseFullDate(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!year || month < 1 || month > 12 || day < 1 || day > 31) return null;
  return new Date(year, month - 1, day);
}

function serializeMonth(year: number, month: number): string {
  return `${year}-${String(month).padStart(2, "0")}`;
}

function serializeFullDate(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(
    2,
    "0"
  )}-${String(date.getDate()).padStart(2, "0")}`;
}

export function formatMonthYear(value?: string | null): string {
  if (!value) return "—";
  const parsed = parseMonth(value);
  if (!parsed) return value;
  return `${MONTHS_SHORT[parsed.month - 1]} ${parsed.year}`;
}

/**
 * Formats either an exact date (`YYYY-MM-DD` -> `15 Dec 2026`)
 * or a month-only target (`YYYY-MM` -> `Dec 2026`).
 */
export function formatDateOrMonth(value?: string | null): string {
  if (!value) return "—";
  const full = parseFullDate(value);
  if (full) {
    return `${String(full.getDate()).padStart(2, "0")} ${
      MONTHS_SHORT[full.getMonth()]
    } ${full.getFullYear()}`;
  }
  const month = parseMonth(value);
  if (month) {
    return `${MONTHS_SHORT[month.month - 1]} ${month.year}`;
  }
  return value;
}

export interface MonthPickerProps {
  value: string; // YYYY-MM or ""
  onChange: (value: string) => void;
  disabled?: boolean;
  ariaLabel: string;
  allowClear?: boolean;
  placeholder?: string;
}

export function MonthPicker({
  value,
  onChange,
  disabled = false,
  ariaLabel,
  allowClear = true,
  placeholder = "เลือกเดือนที่ต้องการโหลด",
}: MonthPickerProps) {
  return (
    <DateOrMonthPicker
      value={value}
      onChange={onChange}
      disabled={disabled}
      ariaLabel={ariaLabel}
      allowClear={allowClear}
      placeholder={placeholder}
      defaultMode="MONTH"
      monthOnly
    />
  );
}

export interface DateOrMonthPickerProps {
  value: string; // YYYY-MM-DD | YYYY-MM | ""
  onChange: (value: string) => void;
  disabled?: boolean;
  ariaLabel: string;
  allowClear?: boolean;
  placeholder?: string;
  defaultMode?: "DATE" | "MONTH";
  monthOnly?: boolean;
}

/**
 * Unified flat-dark Date OR Month Picker (ZERO shadows).
 * Lets Export specify either an exact loading date (YYYY-MM-DD) or a target month (YYYY-MM).
 */
export function DateOrMonthPicker({
  value,
  onChange,
  disabled = false,
  ariaLabel,
  allowClear = true,
  placeholder = "เลือกวัน หรือ เดือน",
  defaultMode = "DATE",
  monthOnly = false,
}: DateOrMonthPickerProps) {
  const parsedDate = parseFullDate(value);
  const parsedMonth = parseMonth(value);

  const now = new Date();
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth() + 1;
  const todayKey = serializeFullDate(now);

  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<"DATE" | "MONTH">(() => {
    if (monthOnly) return "MONTH";
    if (parsedMonth) return "MONTH";
    if (parsedDate) return "DATE";
    return defaultMode;
  });
  const [view, setView] = useState<Date>(
    () =>
      parsedDate ??
      (parsedMonth ? new Date(parsedMonth.year, parsedMonth.month - 1, 1) : now)
  );
  const [mobile, setMobile] = useState(false);
  const [position, setPosition] = useState({ left: 12, top: 12, width: 312 });
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  const [prevValue, setPrevValue] = useState(value);
  if (value !== prevValue) {
    setPrevValue(value);
    const nextDate = parseFullDate(value);
    const nextMonth = parseMonth(value);
    if (nextDate) {
      setView(nextDate);
      if (!monthOnly) setMode("DATE");
    } else if (nextMonth) {
      setView(new Date(nextMonth.year, nextMonth.month - 1, 1));
      setMode("MONTH");
    }
  }

  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const rect = buttonRef.current?.getBoundingClientRect();
      if (!rect) return;
      const isMobile = window.innerWidth < 768;
      setMobile(isMobile);
      if (isMobile) return;
      const width = 312;
      const height = mode === "DATE" ? 410 : 295;
      const top =
        window.innerHeight - rect.bottom >= height + 8
          ? rect.bottom + 6
          : Math.max(12, rect.top - height - 6);
      setPosition({
        left: Math.min(Math.max(12, rect.left), window.innerWidth - width - 12),
        top,
        width,
      });
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open, mode]);

  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      const node = event.target as Node;
      if (
        !buttonRef.current?.contains(node) &&
        !panelRef.current?.contains(node)
      ) {
        setOpen(false);
      }
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);

  const days = useMemo(() => {
    const offset = new Date(view.getFullYear(), view.getMonth(), 1).getDay();
    const count = new Date(
      view.getFullYear(),
      view.getMonth() + 1,
      0
    ).getDate();
    return [
      ...Array(offset).fill(null),
      ...Array.from({ length: count }, (_, idx) => idx + 1),
    ];
  }, [view]);

  const hasValue = Boolean(parsedDate || parsedMonth);
  const display = hasValue ? formatDateOrMonth(value) : placeholder;

  const pickerContent = (
    <>
      {/* Mode Switcher: ระบุวันที่ vs ระบุเดือน */}
              {!monthOnly && (
                <div className="mb-3 grid grid-cols-2 gap-1 rounded-xl bg-[#252728] p-1 border border-[#4E4F50]">
                  <button
                    type="button"
                    onClick={() => setMode("DATE")}
                    className={`h-7 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                      mode === "DATE"
                        ? "bg-white text-[#1C1C1D]"
                        : "text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    <CalendarDays className="w-3.5 h-3.5" />
                    <span>ระบุวันที่</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setMode("MONTH")}
                    className={`h-7 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                      mode === "MONTH"
                        ? "bg-white text-[#1C1C1D]"
                        : "text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    <CalendarRange className="w-3.5 h-3.5" />
                    <span>ระบุเดือน</span>
                  </button>
                </div>
              )}

              {mode === "DATE" ? (
                <>
                  <div className="mb-3 flex items-center justify-between">
                    <button
                      type="button"
                      onClick={() =>
                        setView(
                          new Date(view.getFullYear(), view.getMonth() - 1, 1)
                        )
                      }
                      className="flex h-8 w-8 items-center justify-center rounded-full text-slate-300 hover:bg-[#4E4F50] cursor-pointer"
                      aria-label="Previous month"
                    >
                      <ChevronLeft className="h-4 w-4" />
                    </button>
                    <span className="text-sm font-semibold text-slate-100">
                      {MONTHS_SHORT[view.getMonth()]} {view.getFullYear()}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setView(
                          new Date(view.getFullYear(), view.getMonth() + 1, 1)
                        )
                      }
                      className="flex h-8 w-8 items-center justify-center rounded-full text-slate-300 hover:bg-[#4E4F50] cursor-pointer"
                      aria-label="Next month"
                    >
                      <ChevronRight className="h-4 w-4" />
                    </button>
                  </div>

                  <div className="grid grid-cols-7 gap-1">
                    {["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"].map((day) => (
                      <span
                        key={day}
                        className="py-1 text-center text-[10px] font-semibold text-slate-500"
                      >
                        {day}
                      </span>
                    ))}
                    {days.map((day, idx) =>
                      day == null ? (
                        <span key={`empty-${idx}`} />
                      ) : (
                        (() => {
                          const candidate = new Date(
                            view.getFullYear(),
                            view.getMonth(),
                            day
                          );
                          const key = serializeFullDate(candidate);
                          const isActive =
                            parsedDate &&
                            serializeFullDate(parsedDate) === key;
                          return (
                            <button
                              key={key}
                              type="button"
                              onClick={() => {
                                onChange(key);
                                setOpen(false);
                              }}
                              className={`mx-auto flex h-8 w-8 items-center justify-center rounded-full text-xs font-medium cursor-pointer transition-colors ${
                                isActive
                                  ? "bg-white text-[#1C1C1D] font-semibold"
                                  : key === todayKey
                                  ? "border border-slate-300 text-slate-100 hover:bg-[#4E4F50]"
                                  : "text-slate-300 hover:bg-[#4E4F50]"
                              }`}
                            >
                              {day}
                            </button>
                          );
                        })()
                      )
                    )}
                  </div>
                </>
              ) : (
                <>
                  <div className="mb-3 flex items-center justify-between">
                    <button
                      type="button"
                      onClick={() =>
                        setView(new Date(view.getFullYear() - 1, 0, 1))
                      }
                      className="flex h-8 w-8 items-center justify-center rounded-full text-slate-300 hover:bg-[#4E4F50] cursor-pointer"
                      aria-label="Previous year"
                    >
                      <ChevronLeft className="h-4 w-4" />
                    </button>
                    <span className="text-sm font-semibold text-slate-100 tabular-nums">
                      {view.getFullYear()}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setView(new Date(view.getFullYear() + 1, 0, 1))
                      }
                      className="flex h-8 w-8 items-center justify-center rounded-full text-slate-300 hover:bg-[#4E4F50] cursor-pointer"
                      aria-label="Next year"
                    >
                      <ChevronRight className="h-4 w-4" />
                    </button>
                  </div>

                  <div className="grid grid-cols-3 gap-1.5">
                    {MONTHS_SHORT.map((label, idx) => {
                      const monthNum = idx + 1;
                      const key = serializeMonth(view.getFullYear(), monthNum);
                      const isActive =
                        parsedMonth?.year === view.getFullYear() &&
                        parsedMonth?.month === monthNum;
                      const isThisMonth =
                        view.getFullYear() === currentYear &&
                        monthNum === currentMonth;

                      return (
                        <button
                          key={key}
                          type="button"
                          onClick={() => {
                            onChange(key);
                            setOpen(false);
                          }}
                          className={`h-9 rounded-xl text-xs font-medium transition-colors cursor-pointer ${
                            isActive
                              ? "bg-white text-[#1C1C1D] font-semibold"
                              : isThisMonth
                              ? "border border-slate-300 text-slate-100 hover:bg-[#4E4F50]"
                              : "text-slate-300 hover:bg-[#4E4F50]"
                          }`}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                </>
              )}

              <div className="mt-3 flex items-center justify-between border-t border-[#4E4F50] pt-2.5">
                {allowClear ? (
                  <button
                    type="button"
                    onClick={() => {
                      onChange("");
                      setOpen(false);
                    }}
                    className="text-xs font-medium text-slate-300 hover:text-white cursor-pointer"
                  >
                    Clear
                  </button>
                ) : (
                  <span />
                )}
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      if (mode === "DATE") {
                        onChange(todayKey);
                      } else {
                        onChange(serializeMonth(currentYear, currentMonth));
                      }
                      setOpen(false);
                    }}
                    className="rounded-lg px-2.5 py-1.5 text-xs font-medium text-white hover:bg-[#4E4F50] cursor-pointer"
                  >
                    {mode === "DATE" ? "Today" : "This Month"}
                  </button>
                  {mobile && (
                    <button
                      type="button"
                      onClick={() => setOpen(false)}
                      className="flex h-7 w-7 items-center justify-center rounded-full text-slate-400 hover:bg-[#4E4F50] cursor-pointer"
                      aria-label="Close"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  )}
                </div>
              </div>
    </>
  );

  const panel = mobile ? (
    <MobileSheetShell
      isOpen={open}
      onClose={() => setOpen(false)}
      placement="bottom"
      layer="modalOverlay"
      ariaLabel={ariaLabel}
    >
      <div
        ref={panelRef}
        data-calendar-portal="true"
        className="mx-3 mb-6 rounded-2xl border border-[#4E4F50] bg-[#3A3B3C] p-3.5"
      >
        {pickerContent}
      </div>
    </MobileSheetShell>
  ) : open && typeof document !== "undefined" ? (
    createPortal(
      <div
        ref={panelRef}
        data-calendar-portal="true"
        aria-label={ariaLabel}
        style={position}
        className="fixed z-[420] rounded-2xl border border-[#4E4F50] bg-[#3A3B3C] p-3.5"
      >
        {pickerContent}
      </div>,
      document.body
    )
  ) : null;

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        disabled={disabled}
        onClick={() => setOpen((prev) => !prev)}
        aria-label={ariaLabel}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-2 rounded-xl border border-[#4E4F50] bg-[#252728] px-3 py-2.5 text-sm text-slate-100 transition-colors hover:bg-[#303233] focus-visible:border-white focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer"
      >
        <span
          className={`whitespace-nowrap truncate ${
            hasValue ? "" : "text-slate-500"
          }`}
        >
          {display}
        </span>
        {parsedMonth ? (
          <CalendarRange className="h-4 w-4 shrink-0 text-slate-400" />
        ) : (
          <CalendarDays className="h-4 w-4 shrink-0 text-slate-400" />
        )}
      </button>
      {panel}
    </>
  );
}
