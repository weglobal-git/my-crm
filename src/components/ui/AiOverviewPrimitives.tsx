"use client";

import React from "react";
import Image from "next/image";
import {
  ArrowRight,
  Building2,
  FileText,
  Landmark,
  Package,
} from "lucide-react";
import { GeminiIcon } from "@/components/ui/GeminiIcon";

export type AiOverviewShellSourceKind =
  | "EMAIL"
  | "ACTIVITY"
  | "WHATSAPP"
  | "LINE"
  | "QUOTATION"
  | "CATALOG"
  | "INTEL"
  | "FINANCE";

export interface AiOverviewShellBullet {
  label: string;
  text: string;
  sources?: AiOverviewShellSourceKind[];
}

export interface AiOverviewShellContent {
  leadBeforeHighlight: string;
  highlightedPhrase: string;
  leadAfterHighlight: string;
  leadSources: AiOverviewShellSourceKind[];
  sectionHeading: string;
  bullets: AiOverviewShellBullet[];
  closingNote?: string | null;
}

export interface AiOverviewShellChip {
  id: string;
  label: string;
  icon?: React.ReactNode;
  onClick: () => void;
}

export function AiOverviewSourcePill({
  source,
  onSelect,
  variant = "overview",
}: {
  source: AiOverviewShellSourceKind;
  onSelect?: (source: AiOverviewShellSourceKind) => void;
  variant?: "overview" | "mode";
}) {
  const icon =
    source === "LINE" ? (
      <Image src="/line-icon.svg" alt="" width={12} height={12} unoptimized className="shrink-0" />
    ) : source === "WHATSAPP" ? (
      <Image src="/whatsapp-icon.svg" alt="" width={12} height={12} unoptimized className="shrink-0" />
    ) : source === "EMAIL" ? (
      <Image src="/gmail-icon.svg" alt="" width={12} height={12} unoptimized className="shrink-0" />
    ) : source === "CATALOG" ? (
      <Package className="w-3 h-3 text-[#8AB4F8] shrink-0" />
    ) : source === "INTEL" ? (
      <Building2 className="w-3 h-3 text-[#9AA0A6] shrink-0" />
    ) : source === "FINANCE" ? (
      <Landmark className="w-3 h-3 text-[#9AA0A6] shrink-0" />
    ) : (
      <FileText className="w-3 h-3 text-[#9AA0A6] shrink-0" />
    );

  const label =
    source === "LINE"
      ? "LINE"
      : source === "WHATSAPP"
        ? "WhatsApp"
        : source === "EMAIL"
          ? "Email"
          : source === "QUOTATION"
            ? "Quotation"
            : source === "CATALOG"
              ? "Catalog"
              : source === "INTEL"
                ? "Intel"
                : source === "FINANCE"
                  ? "Finance"
                  : "Activity";

  const bgClass = variant === "mode" ? "bg-[#2B2C30]" : "bg-[#303134]";
  const canJump = Boolean(
    onSelect && (source === "EMAIL" || source === "WHATSAPP" || source === "LINE")
  );

  if (canJump) {
    return (
      <button
        type="button"
        data-annotation-ignore="true"
        onClick={() => onSelect?.(source)}
        title={`Open ${label} tab`}
        className={`inline-flex items-center gap-1 ml-1.5 px-2 py-0.5 rounded-full ${bgClass} hover:bg-[#3A3C40] text-[11px] font-medium text-[#BDC1C6] hover:text-white align-middle leading-none transition-colors cursor-pointer`}
      >
        {icon}
        <span>{label}</span>
      </button>
    );
  }

  return (
    <span
      data-annotation-ignore="true"
      className={`inline-flex items-center gap-1 ml-1.5 px-2 py-0.5 rounded-full ${bgClass} text-[11px] font-medium text-[#BDC1C6] align-middle leading-none`}
    >
      {icon}
      <span>{label}</span>
    </span>
  );
}

export interface AiOverviewEmptyCtaBarProps {
  scopeBadge?: string | null;
  ctaLabel?: string;
  ctaHref?: string;
  onCtaClick?: () => void;
  /** Optional always-visible button to open AI Mode even when this channel has no overview yet */
  onOpenAiMode?: () => void;
}

/**
 * Compact 1-row AI Overview bar for unconnected or empty channel tabs (0 AI calls).
 * Shared across /pipeline and /radar so Gmail / WhatsApp / LINE setup cards match 100%.
 */
export function AiOverviewEmptyCtaBar({
  scopeBadge,
  ctaLabel,
  ctaHref,
  onCtaClick,
  onOpenAiMode,
}: AiOverviewEmptyCtaBarProps) {
  const ctaClass =
    "inline-flex items-center gap-1 px-3 py-1 rounded-full bg-[#C7F33C]/12 border border-[#C7F33C]/30 hover:bg-[#C7F33C]/20 text-[11px] font-medium text-[#C7F33C] transition-colors cursor-pointer shrink-0";

  return (
    <div
      role="region"
      aria-label="AI Overview"
      onClick={onOpenAiMode}
      className={`shrink-0 w-full rounded-2xl bg-[#1F2023] border border-[#323438] px-3.5 py-2 flex items-center justify-between gap-2.5 ${
        onOpenAiMode
          ? "hover:border-[#8AB4F8]/55 hover:bg-[#26282C] cursor-pointer transition-colors"
          : ""
      }`}
    >
      <div className="flex items-center gap-2 min-w-0">
        <GeminiIcon className="w-3.5 h-3.5 text-[#8AB4F8] shrink-0" />
        <span className="text-[12.5px] font-medium text-[#E8EAED] shrink-0">
          AI Overview
        </span>
        {scopeBadge && (
          <span className="px-2 py-0.5 rounded-full bg-[#303134] text-[10px] font-medium text-[#BDC1C6] shrink-0">
            {scopeBadge}
          </span>
        )}
      </div>

      {(ctaLabel && (ctaHref || onCtaClick)) && (
        <div className="flex items-center gap-1.5 shrink-0" onClick={(e) => e.stopPropagation()}>
          {ctaLabel && ctaHref ? (
            <a href={ctaHref} className={ctaClass}>
              <span>{ctaLabel}</span>
              <ArrowRight className="w-3 h-3" />
            </a>
          ) : ctaLabel && onCtaClick ? (
            <button type="button" onClick={onCtaClick} className={ctaClass}>
              <span>{ctaLabel}</span>
              <ArrowRight className="w-3 h-3" />
            </button>
          ) : null}
        </div>
      )}
    </div>
  );
}
