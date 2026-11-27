"use client";

import React from "react";
import { Ship, Warehouse, Factory, Check, Clock, Lock } from "lucide-react";

export type ProgressDeptKind = "EXPORT" | "WAREHOUSE" | "FACTORY";

export function resolveProgressDeptKind(input: {
  code?: string | null;
  departmentName?: string | null;
  fallback?: ProgressDeptKind;
}): ProgressDeptKind {
  const code = (input.code || "").toUpperCase();
  if (code === "WAREHOUSE_PLAN") return "WAREHOUSE";
  if (code === "FACTORY_CONFIRM") return "FACTORY";
  if (code === "RESERVE_BOOKING" || code === "SALE_CONFIRM_LOADING") {
    return "EXPORT";
  }

  const name = (input.departmentName || "").toLowerCase();
  if (/warehouse|คลัง/.test(name)) return "WAREHOUSE";
  if (/factory|production|plant|โรงงาน/.test(name)) return "FACTORY";
  if (/export|sale|ขาย/.test(name)) return "EXPORT";

  return input.fallback ?? "EXPORT";
}

export function DepartmentGlyph({
  kind,
  className = "w-3.5 h-3.5",
}: {
  kind: ProgressDeptKind;
  className?: string;
}) {
  if (kind === "WAREHOUSE") return <Warehouse className={className} />;
  if (kind === "FACTORY") return <Factory className={className} />;
  return <Ship className={className} />;
}

export function getDepartmentShortLabel(kind: ProgressDeptKind): string {
  if (kind === "WAREHOUSE") return "Warehouse";
  if (kind === "FACTORY") return "Factory";
  return "Export";
}

export interface DepartmentIconBadgeProps {
  kind: ProgressDeptKind;
  state: "completed" | "active" | "pending" | "locked";
  isOwnDept?: boolean;
  size?: "sm" | "md";
  title?: string;
}

/**
 * Prominent department badge (ZERO shadows, flat dark design system).
 * - Other departments: calm high-contrast monochrome white/slate.
 * - Viewer's own department (`isOwnDept={true}`): highlighted in brand Lime Green `#C7F33C`.
 */
export function DepartmentIconBadge({
  kind,
  state,
  isOwnDept = false,
  size = "md",
  title,
}: DepartmentIconBadgeProps) {
  const boxSize = size === "sm" ? "w-6 h-6 rounded-lg" : "w-7 h-7 rounded-lg";
  const glyphSize = size === "sm" ? "w-3.5 h-3.5" : "w-4 h-4";

  const containerCls = isOwnDept
    ? state === "active"
      ? "bg-[#C7F33C] text-[#1C1C1D] border border-[#C7F33C]"
      : state === "pending"
      ? "bg-[#C7F33C]/15 text-[#C7F33C] border border-dashed border-[#C7F33C]"
      : state === "completed"
      ? "bg-[#C7F33C]/15 text-[#C7F33C] border border-[#C7F33C]/55"
      : "bg-[#252728] text-[#C7F33C]/50 border border-[#C7F33C]/25"
    : state === "active"
    ? "bg-white text-[#1C1C1D] border border-white"
    : state === "pending"
    ? "bg-[#3A3B3C] text-white border border-dashed border-slate-200"
    : state === "completed"
    ? "bg-[#3A3B3C] text-white border border-[#5A5B5C]"
    : "bg-[#252728] text-slate-500 border border-[#3A3B3C]";

  const checkBadgeCls = isOwnDept
    ? "bg-[#C7F33C] text-[#1C1C1D]"
    : "bg-white text-[#1C1C1D]";

  const pendingBadgeCls = isOwnDept
    ? "bg-[#252728] text-[#C7F33C] border border-[#C7F33C]"
    : "bg-[#252728] text-white border border-slate-300";

  return (
    <span
      title={title ?? getDepartmentShortLabel(kind)}
      className={`relative inline-flex items-center justify-center shrink-0 transition-colors ${boxSize} ${containerCls}`}
    >
      <DepartmentGlyph kind={kind} className={glyphSize} />

      {state === "completed" && (
        <span
          className={`absolute -bottom-1 -right-1 w-3.5 h-3.5 rounded-full border-2 border-[#252728] flex items-center justify-center ${checkBadgeCls}`}
        >
          <Check className="w-2 h-2 stroke-[3.5]" />
        </span>
      )}

      {state === "pending" && (
        <span
          className={`absolute -bottom-1 -right-1 w-3.5 h-3.5 rounded-full flex items-center justify-center ${pendingBadgeCls}`}
        >
          <Clock className="w-2 h-2 stroke-[2.5]" />
        </span>
      )}

      {state === "locked" && (
        <span className="absolute -bottom-1 -right-1 w-3.5 h-3.5 rounded-full bg-[#252728] text-slate-500 border border-[#3A3B3C] flex items-center justify-center">
          <Lock className="w-2 h-2" />
        </span>
      )}
    </span>
  );
}
