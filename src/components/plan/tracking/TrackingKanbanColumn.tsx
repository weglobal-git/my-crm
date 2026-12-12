"use client";

import React, { useMemo } from "react";
import { useDroppable } from "@dnd-kit/core";
import { SortableContext, verticalListSortingStrategy } from "@dnd-kit/sortable";
import type {
  TrackingCardDto,
  TrackingStageMeta,
} from "@/lib/plan/core/tracking-types";
import { TrackingKanbanCard } from "./TrackingKanbanCard";

interface TrackingKanbanColumnProps {
  stage: TrackingStageMeta;
  cards: TrackingCardDto[];
  onOpenCard: (card: TrackingCardDto) => void;
  onCardIntent?: (cardId: string) => void;
}

/**
 * Minimal borderless column matching /pipeline KanbanColumn style:
 * transparent background, clean header + count pill, thin top hairline.
 */
export const TrackingKanbanColumn = React.memo(function TrackingKanbanColumn({
  stage,
  cards,
  onOpenCard,
  onCardIntent,
}: TrackingKanbanColumnProps) {
  const { setNodeRef, isOver } = useDroppable({
    id: stage.id,
    data: { type: "TrackingColumn", stageId: stage.id },
  });

  const cardIds = useMemo(() => cards.map((c) => c.id), [cards]);
  const unreadCount = useMemo(
    () => cards.filter((c) => c.hasUnreadReply).length,
    [cards]
  );

  return (
    <div
      ref={setNodeRef}
      className={`flex flex-col min-w-[210px] flex-1 min-h-[260px] transition-colors ${
        isOver ? "bg-[#C7F33C]/[0.04] rounded-lg" : ""
      }`}
    >
      {/* Header matching /pipeline KanbanColumn */}
      <div className="flex items-center justify-between gap-2 px-1.5 py-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <span
            className="w-2 h-2 rounded-full shrink-0"
            style={{ backgroundColor: stage.accentHex }}
          />
          <h3 className="font-semibold text-sm text-slate-100 truncate">
            {stage.label}
          </h3>
        </div>

        <span className="h-6 px-2 min-w-[1.75rem] flex items-center justify-center rounded-full bg-[#3A3B3C] text-[11px] font-semibold shrink-0 tabular-nums">
          {unreadCount > 0 ? (
            <>
              <span className="text-[#C7F33C] font-bold">{unreadCount}</span>
              <span className="text-slate-500 mx-0.5">|</span>
              <span className="text-slate-300">{cards.length}</span>
            </>
          ) : (
            <span className="text-slate-300">{cards.length}</span>
          )}
        </span>
      </div>

      {/* Compact Stack (no heavy border boxes) */}
      <div className="flex flex-col border-t border-[#3A3B3C]/60 flex-1">
        <SortableContext items={cardIds} strategy={verticalListSortingStrategy}>
          {cards.length === 0 ? (
            <div className="py-8 text-center text-[11px] text-slate-600">
              Empty
            </div>
          ) : (
            cards.map((card) => (
              <TrackingKanbanCard
                key={card.id}
                card={card}
                onOpenCard={onOpenCard}
                onCardIntent={onCardIntent}
              />
            ))
          )}
        </SortableContext>
      </div>
    </div>
  );
});
