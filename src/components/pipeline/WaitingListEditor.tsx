"use client";

import React from "react";
import { Plus, Trash2, Package, FlaskConical } from "lucide-react";
import type { PendingMaterialItem } from "@/lib/progress/flow-types";
import { CalendarDatePicker } from "@/components/ui/CalendarDatePicker";
import {
  FLAT_TEXTAREA_CLASS,
  FlatSelect,
  RoundCheckbox,
} from "@/components/ui/FormControls";

export interface WaitingListEditorProps {
  rows: PendingMaterialItem[];
  onChange: (next: PendingMaterialItem[]) => void;
  equipmentOptions: string[];
  ingredientOptions: string[];
  title?: string;
}

export function WaitingListEditor({
  rows,
  onChange,
  equipmentOptions,
  ingredientOptions,
  title = "Waiting List Items",
}: WaitingListEditorProps) {
  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-slate-300">{title}</span>
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() =>
              onChange([
                ...rows,
                {
                  id: `eq-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
                  category: "EQUIPMENT",
                  itemName: equipmentOptions[0] || "Bottle",
                  detail: "",
                  etaDate: "",
                  received: false,
                },
              ])
            }
            className="text-xs font-medium text-slate-200 hover:text-white hover:underline inline-flex items-center gap-1 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Packaging
          </button>
          <button
            type="button"
            onClick={() =>
              onChange([
                ...rows,
                {
                  id: `ing-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
                  category: "INGREDIENT",
                  itemName: ingredientOptions[0] || "Chemical",
                  detail: "",
                  etaDate: "",
                  received: false,
                },
              ])
            }
            className="text-xs font-medium text-slate-200 hover:text-white hover:underline inline-flex items-center gap-1 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Ingredient
          </button>
        </div>
      </div>

      {rows.length > 0 && (
        <div className="divide-y divide-[#3A3B3C] border-y border-[#3A3B3C]">
          {rows.map((row, rIdx) => {
            const opts =
              row.category === "INGREDIENT"
                ? ingredientOptions
                : equipmentOptions;
            return (
              <div key={row.id} className="py-3 space-y-2.5">
                {/* Row 1: Round Checkbox + Minimal Category Icon + Item + ETA DatePicker + Trash */}
                <div className="flex items-center gap-2">
                  <RoundCheckbox
                    checked={Boolean(row.received)}
                    onChange={(checked) =>
                      onChange(
                        rows.map((r, i) =>
                          i === rIdx ? { ...r, received: checked } : r
                        )
                      )
                    }
                    title="Mark as received"
                  />

                  <button
                    type="button"
                    onClick={() => {
                      const nextCat =
                        row.category === "INGREDIENT"
                          ? "EQUIPMENT"
                          : "INGREDIENT";
                      const nextOpts =
                        nextCat === "INGREDIENT"
                          ? ingredientOptions
                          : equipmentOptions;
                      onChange(
                        rows.map((r, i) =>
                          i === rIdx
                            ? {
                                ...r,
                                category: nextCat,
                                itemName: nextOpts[0] || "",
                              }
                            : r
                        )
                      );
                    }}
                    title={
                      row.category === "INGREDIENT"
                        ? "Ingredient (click to switch to Packaging)"
                        : "Packaging (click to switch to Ingredient)"
                    }
                    aria-label={
                      row.category === "INGREDIENT"
                        ? "Ingredient, switch to Packaging"
                        : "Packaging, switch to Ingredient"
                    }
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#4E4F50] bg-[#252728] transition-colors hover:bg-[#303233] cursor-pointer"
                  >
                    {row.category === "INGREDIENT" ? (
                      <FlaskConical className="w-4 h-4 text-white" />
                    ) : (
                      <Package className="w-4 h-4 text-white" />
                    )}
                  </button>

                  <div className="grid grid-cols-2 gap-2 flex-1 min-w-0">
                    <FlatSelect
                      ariaLabel="Material Item"
                      value={
                        opts.includes(row.itemName)
                          ? row.itemName
                          : opts[0] || ""
                      }
                      options={opts.map((opt) => ({
                        value: opt,
                        label: opt,
                      }))}
                      onChange={(val) =>
                        onChange(
                          rows.map((r, i) =>
                            i === rIdx ? { ...r, itemName: val } : r
                          )
                        )
                      }
                    />

                    <CalendarDatePicker
                      ariaLabel="Item ETA Date"
                      placeholder="เลือกวันที่"
                      value={row.etaDate || ""}
                      onChange={(val) =>
                        onChange(
                          rows.map((r, i) =>
                            i === rIdx ? { ...r, etaDate: val } : r
                          )
                        )
                      }
                    />
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      onChange(rows.filter((_, i) => i !== rIdx))
                    }
                    className="p-1.5 rounded-full text-slate-500 hover:text-red-400 hover:bg-[#3A3B3C] transition-colors shrink-0 cursor-pointer"
                    title="ลบรายการ"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>

                {/* Row 2: Full-width multi-line Detail textarea */}
                <div className="pl-7">
                  <textarea
                    rows={2}
                    value={row.detail || ""}
                    onChange={(e) =>
                      onChange(
                        rows.map((r, i) =>
                          i === rIdx ? { ...r, detail: e.target.value } : r
                        )
                      )
                    }
                    placeholder="ระบุรายละเอียดเพิ่มเติม (ซัพพลายเออร์ จำนวน สเปก หรือหมายเหตุติดตาม)..."
                    className={FLAT_TEXTAREA_CLASS}
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function WaitingListReadOnly({
  items,
  formatShortDate,
}: {
  items: PendingMaterialItem[];
  formatShortDate: (iso?: string | null) => string;
}) {
  if (!items || items.length === 0) return null;
  return (
    <div className="space-y-1.5 pt-1">
      <div className="text-[11px] font-medium text-slate-300">
        Waiting List ({items.length})
      </div>
      <div className="divide-y divide-[#3A3B3C] border-y border-[#3A3B3C]">
        {items.map((item) => (
          <div key={item.id} className="py-2 space-y-1 text-xs">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className={`w-2 h-2 rounded-full shrink-0 ${
                    item.received ? "bg-white" : "border border-slate-400"
                  }`}
                />
                {item.category === "INGREDIENT" ? (
                  <FlaskConical
                    className="w-3.5 h-3.5 text-slate-200 shrink-0"
                    aria-label="Ingredient"
                  />
                ) : (
                  <Package
                    className="w-3.5 h-3.5 text-slate-200 shrink-0"
                    aria-label="Packaging"
                  />
                )}
                <span className="text-slate-100 font-medium truncate">
                  {item.itemName}
                </span>
                {item.received && (
                  <span className="text-[11px] text-slate-300 shrink-0">
                    (Received)
                  </span>
                )}
              </div>
              <span className="text-[11px] text-slate-300 tabular-nums shrink-0">
                ETA: {item.etaDate ? formatShortDate(item.etaDate) : "—"}
              </span>
            </div>
            {item.detail && (
              <p className="text-xs text-slate-400 pl-4 whitespace-pre-wrap leading-relaxed">
                {item.detail}
              </p>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
