"use client";

import React, { useMemo, useState } from "react";
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  closestCorners,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { Plus } from "lucide-react";
import {
  doesCardNeedEmailReply,
  doesCardNeedFollowUp,
  TRACKING_STAGE_IDS,
  TRACKING_STAGES,
  type ActiveTrackingStage,
  type TrackingCardDto,
} from "@/lib/plan/core/tracking-types";
import { TrackingKanbanColumn } from "./TrackingKanbanColumn";
import { TrackingKanbanCard } from "./TrackingKanbanCard";

interface TrackingKanbanBoardProps {
  cards: TrackingCardDto[];
  selectedCountryCode: string | null;
  onlyUnreadReplies: boolean;
  onlyFollowUpDue?: boolean;
  onMoveCardStage: (cardId: string, nextStage: ActiveTrackingStage) => Promise<void>;
  onOpenCard: (card: TrackingCardDto) => void;
  onCardIntent?: (cardId: string) => void;
  onSwitchToMarkets: () => void;
}

export const TrackingKanbanBoard = React.memo(function TrackingKanbanBoard({
  cards,
  selectedCountryCode,
  onlyUnreadReplies,
  onlyFollowUpDue = false,
  onMoveCardStage,
  onOpenCard,
  onCardIntent,
  onSwitchToMarkets,
}: TrackingKanbanBoardProps) {
  const [activeDragCard, setActiveDragCard] = useState<TrackingCardDto | null>(null);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } })
  );

  const activeBoardCards = useMemo(() => {
    return cards.filter((c) => {
      if (c.trackingStage === "DROPPED") return false;
      if (selectedCountryCode && c.countryCode !== selectedCountryCode) return false;
      if (onlyUnreadReplies && !doesCardNeedEmailReply(c)) return false;
      if (onlyFollowUpDue && !doesCardNeedFollowUp(c)) return false;
      return true;
    });
  }, [cards, selectedCountryCode, onlyUnreadReplies, onlyFollowUpDue]);

  const cardsByStage = useMemo(() => {
    const map: Record<ActiveTrackingStage, TrackingCardDto[]> = {
      PITCH_SENT: [],
      REPLIED: [],
      NEGOTIATE: [],
      VISIT: [],
    };
    for (const c of activeBoardCards) {
      if (c.trackingStage in map) {
        map[c.trackingStage as ActiveTrackingStage].push(c);
      }
    }
    return map;
  }, [activeBoardCards]);

  const handleDragStart = (event: DragStartEvent) => {
    const found = activeBoardCards.find((c) => c.id === event.active.id) || null;
    setActiveDragCard(found);
  };

  const handleDragEnd = (event: DragEndEvent) => {
    setActiveDragCard(null);
    const { active, over } = event;
    if (!over) return;

    const cardId = String(active.id);
    const draggedCard = activeBoardCards.find((c) => c.id === cardId);
    if (!draggedCard) return;

    const overId = String(over.id);
    let targetStage: ActiveTrackingStage | null = null;
    if ((TRACKING_STAGE_IDS as readonly string[]).includes(overId)) {
      targetStage = overId as ActiveTrackingStage;
    } else {
      const overCard = activeBoardCards.find((c) => c.id === overId);
      if (overCard && overCard.trackingStage !== "DROPPED") {
        targetStage = overCard.trackingStage as ActiveTrackingStage;
      }
    }

    if (targetStage && targetStage !== draggedCard.trackingStage) {
      void onMoveCardStage(cardId, targetStage);
    }
  };

  return (
    <section className="flex-1 min-h-0 flex flex-col overflow-hidden pt-1">
      {/* Independently Scrollable Kanban Area (Map stays fixed above, scrollbar hidden) */}
      <div className="flex-1 min-h-0 overflow-y-auto overflow-x-auto hide-scrollbar pb-4">
        {cards.length === 0 ? (
          <div className="py-10 text-center space-y-2.5 border-t border-[#3A3B3C]/60">
            <p className="text-xs text-slate-400">
              No companies tracked yet. Pick targets from Market Intelligence or click{" "}
              <strong className="text-slate-200">+</strong> in the top bar to start.
            </p>
            <button
              type="button"
              onClick={onSwitchToMarkets}
              className="inline-flex items-center gap-1.5 h-7 px-3.5 rounded-full bg-[#3A3B3C] hover:bg-[#4E4F50] text-[#C7F33C] text-xs font-bold cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Browse Market Intelligence</span>
            </button>
          </div>
        ) : (
          <DndContext
            id="radar-tracking-kanban"
            sensors={sensors}
            collisionDetection={closestCorners}
            onDragStart={handleDragStart}
            onDragEnd={handleDragEnd}
          >
            <div className="flex gap-4 overflow-x-auto hide-scrollbar pb-2 px-2">
              {TRACKING_STAGES.map((stage) => (
                <TrackingKanbanColumn
                  key={stage.id}
                  stage={stage}
                  cards={cardsByStage[stage.id]}
                  onOpenCard={onOpenCard}
                  onCardIntent={onCardIntent}
                />
              ))}
            </div>

            <DragOverlay>
              {activeDragCard ? (
                <div className="w-[230px]">
                  <TrackingKanbanCard card={activeDragCard} isOverlay />
                </div>
              ) : null}
            </DragOverlay>
          </DndContext>
        )}
      </div>
    </section>
  );
});
