"use client";

import React from "react";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { AlertTriangle, Clock, Eye, MessageSquare } from "lucide-react";
import {
  computeDaysSinceContact,
  doesCardNeedEmailReply,
  evaluateFollowUpUrgency,
  formatDaysSinceContact,
  LEAD_ORIGIN_META,
  normalizeLeadOrigin,
  type TrackingCardDto,
} from "@/lib/plan/core/tracking-types";

interface TrackingKanbanCardProps {
  card: TrackingCardDto;
  isOverlay?: boolean;
  onOpenCard?: (card: TrackingCardDto) => void;
  onCardIntent?: (cardId: string) => void;
}

function formatShortDate(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "Asia/Bangkok",
  });
}

/**
 * Ultra-compact single-row card matching /pipeline KanbanCard flat aesthetic:
 * Country + Company Name on left; Interaction Count & Days Since Last Contact on right.
 */
export const TrackingKanbanCard = React.memo(function TrackingKanbanCard({
  card,
  isOverlay = false,
  onOpenCard,
  onCardIntent,
}: TrackingKanbanCardProps) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: card.id,
    data: { type: "TrackingCard", card },
    disabled: isOverlay,
  });

  const style: React.CSSProperties | undefined = isOverlay
    ? undefined
    : {
        transform: CSS.Translate.toString(transform),
        transition,
        opacity: isDragging ? 0.3 : 1,
      };

  const urgency = evaluateFollowUpUrgency(card.nextFollowUpAt);
  const daysSinceContact = computeDaysSinceContact(card.lastContactedAt);
  const daysLabel = formatDaysSinceContact(daysSinceContact);
  const needsEmailReply = doesCardNeedEmailReply(card);
  const originMeta = LEAD_ORIGIN_META[normalizeLeadOrigin(card.leadOrigin)];
  const isStaleFollowUp =
    !needsEmailReply && daysSinceContact !== null && daysSinceContact >= 7;
  const isWarmFollowUp =
    !needsEmailReply &&
    daysSinceContact !== null &&
    daysSinceContact >= 4 &&
    daysSinceContact < 7;

  const statusBarClass = needsEmailReply
    ? "bg-[#C7F33C]"
    : card.hasBouncedEmail || urgency === "OVERDUE" || isStaleFollowUp
      ? "bg-rose-500"
      : urgency === "TODAY" || isWarmFollowUp
        ? "bg-[#FACC15]"
        : "bg-transparent";

  const rowBgClass = isOverlay
    ? "bg-[#3A3B3C] rounded-lg"
    : needsEmailReply
      ? "bg-[#C7F33C]/[0.06] hover:bg-[#C7F33C]/[0.12]"
      : card.hasBouncedEmail || urgency === "OVERDUE" || isStaleFollowUp
        ? "bg-rose-500/[0.05] hover:bg-rose-500/[0.10]"
        : "bg-transparent hover:bg-[#3A3B3C]/45";

  const interactionColorClass = needsEmailReply
    ? "text-[#C7F33C] font-semibold"
    : card.interactionCount > 0
      ? "text-slate-300"
      : "text-slate-600";

  const daysColorClass = needsEmailReply
    ? "text-[#C7F33C] font-semibold"
    : isStaleFollowUp
      ? "text-rose-400 font-semibold"
      : isWarmFollowUp
        ? "text-amber-300 font-medium"
        : daysSinceContact !== null
          ? "text-slate-400"
          : "text-slate-600";

  const contactTooltip =
    daysSinceContact === null
      ? "No contact recorded yet"
      : daysSinceContact === 0
        ? `Last contacted today (${formatShortDate(card.lastContactedAt)})`
        : `Last contacted ${daysSinceContact}d ago (${formatShortDate(card.lastContactedAt)})`;

  return (
    <div
      ref={isOverlay ? undefined : setNodeRef}
      style={style}
      {...(isOverlay ? {} : attributes)}
      {...(isOverlay ? {} : listeners)}
      onMouseEnter={
        !isOverlay && onCardIntent ? () => onCardIntent(card.id) : undefined
      }
      onFocus={
        !isOverlay && onCardIntent ? () => onCardIntent(card.id) : undefined
      }
      onClick={() => {
        if (!isDragging && onOpenCard) onOpenCard(card);
      }}
      className={`flex items-center gap-2 pl-1.5 pr-2 py-2 border-b border-[#3A3B3C]/80 transition-colors cursor-pointer select-none ${rowBgClass}`}
    >
      {/* Minimal 3px Left Status Bar */}
      <span
        aria-hidden="true"
        className={`w-[3px] self-stretch min-h-[20px] rounded-full shrink-0 ${statusBarClass}`}
      />

      <div className="flex flex-col flex-1 min-w-0 gap-1">
        {/* Main Compact Row: Country + Company Name + Interaction Count + Days Since Last Contact */}
        <div className="flex items-center justify-between gap-2 min-w-0">
          <div className="flex items-center gap-1.5 min-w-0 flex-1">
            <span className="text-[10px] font-bold text-[#C7F33C] shrink-0 tabular-nums">
              {card.countryCode}
            </span>
            <span
              className={`text-[13px] leading-snug truncate ${
                needsEmailReply
                  ? "text-white font-semibold"
                  : "text-slate-200 font-normal"
              }`}
              title={card.companyName}
            >
              {card.companyName}
            </span>
            <span
              className={`px-1.5 py-0.2 rounded border text-[9px] font-semibold shrink-0 leading-4 ${originMeta.badgeClass}`}
              title={`Source: ${originMeta.label}`}
            >
              {originMeta.shortLabel}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0 text-[11px] tabular-nums">
            {card.hasBouncedEmail && (
              <span
                className="inline-flex items-center gap-0.5 px-1.5 rounded bg-rose-500/15 border border-rose-500/35 text-rose-300 text-[9.5px] font-semibold leading-4 shrink-0"
                title="Last email bounced — open card to update recipient"
              >
                <AlertTriangle className="w-2.5 h-2.5 shrink-0" />
                <span>Bounce</span>
              </span>
            )}

            {(card.catalogViewCount ?? 0) > 0 && (
              <span
                className="inline-flex items-center gap-0.5 text-[#C7F33C] font-semibold shrink-0"
                title={`Prospect viewed 1-Page Carebeau Catalog (${card.catalogViewCount}x)`}
              >
                <Eye className="w-3 h-3 shrink-0" />
                <span>{card.catalogViewCount}</span>
              </span>
            )}

            {needsEmailReply && (
              <span
                className="inline-flex items-center justify-center shrink-0"
                title="Customer replied — waiting for your email reply"
              >
                <img
                  src="/gmail-icon.svg"
                  alt="Reply needed"
                  className="w-4 h-4 object-contain animate-gmail-bounce"
                />
              </span>
            )}

            <span
              className={`inline-flex items-center gap-0.5 ${interactionColorClass}`}
              title={`${card.interactionCount} ${
                card.interactionCount === 1 ? "interaction" : "interactions"
              } (emails & updates)`}
            >
              <MessageSquare className="w-3 h-3 shrink-0" />
              <span>{card.interactionCount}</span>
            </span>

            <span
              className={`inline-flex items-center gap-0.5 min-w-[26px] justify-end ${daysColorClass}`}
              title={contactTooltip}
            >
              <Clock className="w-2.5 h-2.5 shrink-0 opacity-75" />
              <span>{daysLabel}</span>
            </span>
          </div>
        </div>

        {/* Optional Custom Tags Strip (shown only when user explicitly added tags) */}
        {card.tags.length > 0 && (
          <div className="flex items-center gap-2 min-w-0 overflow-hidden">
            {card.tags.slice(0, 3).map((tag) => (
              <span
                key={tag.id}
                className="inline-flex items-center gap-1 text-[10px] font-medium shrink-0"
                style={{ color: tag.color }}
              >
                <span
                  className="w-1.5 h-1.5 rounded-full"
                  style={{ backgroundColor: tag.color }}
                />
                <span className="max-w-[75px] truncate">{tag.name}</span>
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  );
});
