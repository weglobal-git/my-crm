"use client";

import React, { useId } from "react";
import { GeminiIcon } from "@/components/ui/GeminiIcon";

export interface AiOverviewTriggerButtonProps {
  onClick: () => void;
  isLoading?: boolean;
  isActive?: boolean;
  turnCount?: number;
  hasPendingAlert?: boolean;
  summaryTooltip?: string | null;
  label?: string;
}

/**
 * Compact Gemini-inspired shimmering AI Overview launcher button placed right next
 * to the Search button inside drawer sub-bars (/pipeline & /radar).
 * Uses flat CSS light-sweep sheen + 4-point Gemini star gradient (zero elevation, zero useEffect).
 */
export const AiOverviewTriggerButton = React.memo(function AiOverviewTriggerButton({
  onClick,
  isLoading = false,
  isActive = false,
  turnCount = 0,
  hasPendingAlert = false,
  summaryTooltip = null,
  label = "AI",
}: AiOverviewTriggerButtonProps) {
  const starGradId = useId();
  const chatPairs = turnCount > 0 ? Math.ceil(turnCount / 2) : 0;
  const title = summaryTooltip
    ? `${label} · ${summaryTooltip} (Click to open AI Mode)`
    : `Open ${label} & AI Mode`;

  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-label={title}
      aria-pressed={isActive}
      className={`crm-ai-shimmer-btn inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg text-xs font-semibold text-[#E8F0FE] transition-colors cursor-pointer shrink-0 select-none ${
        isActive ? "border-[#8AB4F8]/80" : ""
      }`}
    >
      {isLoading ? (
        <GeminiIcon thinking className="w-3.5 h-3.5 shrink-0" />
      ) : (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true"
          className="w-3.5 h-3.5 shrink-0 crm-ai-shimmer-star"
        >
          <defs>
            <linearGradient
              id={starGradId}
              x1="3"
              y1="3"
              x2="21"
              y2="21"
              gradientUnits="userSpaceOnUse"
            >
              <stop offset="0%" stopColor="#8AB4F8" />
              <stop offset="50%" stopColor="#B896F8" />
              <stop offset="100%" stopColor="#E2848E" />
            </linearGradient>
          </defs>
          <path
            d="M12 2C12.7 7.1 16.9 11.3 22 12C16.9 12.7 12.7 16.9 12 22C11.3 16.9 7.1 12.7 2 12C7.1 11.3 11.3 7.1 12 2Z"
            fill={`url(#${starGradId})`}
          />
        </svg>
      )}
      <span className="whitespace-nowrap">{label}</span>
      {chatPairs > 0 && (
        <span className="inline-flex items-center justify-center min-w-[16px] h-[16px] px-1 rounded-full bg-[#8AB4F8]/25 text-[#E8F0FE] text-[10px] font-bold leading-none tabular-nums">
          {chatPairs}
        </span>
      )}
      {hasPendingAlert && (
        <span
          className="w-1.5 h-1.5 rounded-full bg-[#C7F33C] shrink-0"
          aria-label="Unread AI alert"
        />
      )}
    </button>
  );
});

export interface KanbanAiSyncBadgeButtonProps {
  channelsLabel?: string;
  compact?: boolean;
  onClick: (e: React.MouseEvent<HTMLButtonElement>) => void;
}

/**
 * Compact purple shimmering Gemini star badge shown on /pipeline Kanban cards
 * whenever LINE or WhatsApp has newer activity ready to review & sync to Activity.
 */
export const KanbanAiSyncBadgeButton = React.memo(function KanbanAiSyncBadgeButton({
  channelsLabel,
  compact = false,
  onClick,
}: KanbanAiSyncBadgeButtonProps) {
  const starGradId = useId();
  const title = channelsLabel
    ? `พบอัปเดตใหม่จาก ${channelsLabel} ที่ยังไม่ลง Activity — คลิกเพื่อดูร่างสรุป AI`
    : "พบอัปเดตใหม่จากช่องทางอื่นที่ยังไม่ลง Activity — คลิกเพื่อดูร่างสรุป AI";

  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-label={title}
      className={`crm-ai-shimmer-btn inline-flex items-center justify-center shrink-0 cursor-pointer transition-colors ${
        compact ? "w-5 h-5 rounded-md" : "w-6 h-6 rounded-full"
      }`}
    >
      <svg
        viewBox="0 0 24 24"
        fill="none"
        aria-hidden="true"
        className={`${compact ? "w-3 h-3" : "w-3.5 h-3.5"} shrink-0 crm-ai-shimmer-star`}
      >
        <defs>
          <linearGradient
            id={starGradId}
            x1="3"
            y1="3"
            x2="21"
            y2="21"
            gradientUnits="userSpaceOnUse"
          >
            <stop offset="0%" stopColor="#8AB4F8" />
            <stop offset="50%" stopColor="#B896F8" />
            <stop offset="100%" stopColor="#E2848E" />
          </linearGradient>
        </defs>
        <path
          d="M12 2C12.7 7.1 16.9 11.3 22 12C16.9 12.7 12.7 16.9 12 22C11.3 16.9 7.1 12.7 2 12C7.1 11.3 11.3 7.1 12 2Z"
          fill={`url(#${starGradId})`}
        />
      </svg>
    </button>
  );
});
