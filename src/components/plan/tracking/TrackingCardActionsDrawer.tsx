"use client";

import React, { useEffect, useRef } from "react";
import Link from "next/link";
import {
  Archive,
  ExternalLink,
  Loader2,
  Rocket,
  SlidersHorizontal,
  Trash2,
  X,
} from "lucide-react";
import {
  TRACKING_STAGES,
  type TrackingCardDto,
  type TrackingOwnerDto,
  type TrackingStage,
  type TrackingTagDto,
} from "@/lib/plan/core/tracking-types";
import { TrackingTagPicker } from "./TrackingTagPicker";

interface TrackingCardActionsDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  card: TrackingCardDto;
  availableTags: TrackingTagDto[];
  owners: TrackingOwnerDto[];
  isPromoting: boolean;
  onUpdateCard: (
    entityId: string,
    patch: {
      trackingStage?: TrackingStage;
      trackingOwnerId?: string | null;
      nextFollowUpAt?: string | null;
      tagIds?: string[];
    }
  ) => Promise<void>;
  onCreateTag: (name: string, color: string) => Promise<TrackingTagDto | null>;
  onDeleteTag: (tagId: string) => Promise<void>;
  onPromoteToPipeline: () => Promise<void>;
  onRemoveFromTracking: () => Promise<void>;
}

/**
 * Secondary floating Card Actions drawer matching /pipeline DealActionsDrawer.tsx
 * (md:w-[450px], z-[121], flat #252728 surface, zero shadows).
 */
export const TrackingCardActionsDrawer = React.memo(
  function TrackingCardActionsDrawer({
    isOpen,
    onClose,
    card,
    availableTags,
    owners,
    isPromoting,
    onUpdateCard,
    onCreateTag,
    onDeleteTag,
    onPromoteToPipeline,
    onRemoveFromTracking,
  }: TrackingCardActionsDrawerProps) {
    const drawerRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
      if (!isOpen) return;

      const handleClickOutside = (e: MouseEvent) => {
        if (isPromoting) return;
        if (drawerRef.current && !drawerRef.current.contains(e.target as Node)) {
          onClose();
        }
      };

      const handleKeyDown = (e: KeyboardEvent) => {
        if (e.key === "Escape" && !isPromoting) {
          e.stopPropagation();
          onClose();
        }
      };

      document.addEventListener("mousedown", handleClickOutside);
      document.addEventListener("keydown", handleKeyDown);
      return () => {
        document.removeEventListener("mousedown", handleClickOutside);
        document.removeEventListener("keydown", handleKeyDown);
      };
    }, [isOpen, isPromoting, onClose]);

    const dateInputValue = card.nextFollowUpAt
      ? card.nextFollowUpAt.slice(0, 10)
      : "";

    return (
      <>
        {/* Backdrop */}
        <div
          className={`fixed inset-0 bg-black/50 backdrop-blur-sm z-[120] transition-opacity duration-300 ${
            isOpen ? "opacity-100" : "opacity-0 pointer-events-none"
          }`}
          onClick={() => {
            if (!isPromoting) onClose();
          }}
        />

        {/* Floating Card Modal (exact DealActionsDrawer geometry) */}
        <div
          className={`fixed inset-0 md:inset-y-4 md:right-4 md:left-auto md:mx-0 w-full md:w-[450px] md:max-w-[calc(100vw-32px)] z-[121] flex transition-all duration-300 ease-[cubic-bezier(0.23,1,0.32,1)] md:origin-right ${
            isOpen
              ? "opacity-100 translate-y-0 md:translate-x-0 scale-100"
              : "opacity-0 translate-y-4 md:translate-x-8 scale-[0.97] pointer-events-none"
          }`}
        >
          <div
            ref={drawerRef}
            className="w-full bg-[#252728] border-0 md:border border-[#3A3B3C] flex flex-col h-full rounded-none md:rounded-2xl overflow-hidden"
          >
            {/* Header */}
            <div className="flex items-center justify-between px-5 py-4 border-b border-[#1C1C1D] shrink-0 bg-[#252728]">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-full bg-[#3A3B3C] border border-[#4E4F50] flex items-center justify-center shrink-0">
                  <SlidersHorizontal className="w-4 h-4 text-slate-300" />
                </div>
                <div className="flex flex-col min-w-0">
                  <h2 className="text-sm font-bold text-slate-100 truncate">
                    Card Actions
                  </h2>
                  <p className="text-xs text-slate-400 truncate">
                    {card.companyName}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                disabled={isPromoting}
                className="p-2 hover:bg-[#3A3B3C] rounded-full transition-colors text-slate-400 hover:text-slate-200 shrink-0 cursor-pointer"
                aria-label="Close card actions"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto hide-scrollbar p-5 space-y-5">
              {/* 1. Stage */}
              <div className="space-y-2">
                <label className="block text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
                  Outreach Stage
                </label>
                <div className="grid grid-cols-2 gap-1.5">
                  {TRACKING_STAGES.map((stage) => {
                    const isActive = card.trackingStage === stage.id;
                    return (
                      <button
                        key={stage.id}
                        type="button"
                        onClick={() =>
                          void onUpdateCard(card.id, { trackingStage: stage.id })
                        }
                        className={`flex items-center gap-2 px-3 py-2 rounded-xl border text-xs font-semibold transition-colors cursor-pointer ${
                          isActive
                            ? "border-[#C7F33C] bg-[#C7F33C]/15 text-[#C7F33C]"
                            : "border-[#4E4F50] bg-[#3A3B3C] text-slate-200 hover:border-slate-300"
                        }`}
                      >
                        <span
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{ backgroundColor: stage.accentHex }}
                        />
                        <span className="truncate">{stage.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 2. Owner & Follow-up */}
              <div className="grid grid-cols-2 gap-3">
                <label className="space-y-1.5">
                  <span className="block text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
                    Owner
                  </span>
                  <select
                    aria-label="Tracking owner"
                    value={card.trackingOwnerId || ""}
                    onChange={(e) =>
                      void onUpdateCard(card.id, {
                        trackingOwnerId: e.target.value || null,
                      })
                    }
                    className="w-full h-9 rounded-xl bg-[#3A3B3C] border border-[#4E4F50] px-2.5 text-xs font-medium text-slate-100 outline-none focus:border-[#C7F33C] cursor-pointer"
                  >
                    <option value="">Unassigned</option>
                    {owners.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="space-y-1.5">
                  <span className="block text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
                    Next Follow-Up
                  </span>
                  <input
                    type="date"
                    value={dateInputValue}
                    onChange={(e) =>
                      void onUpdateCard(card.id, {
                        nextFollowUpAt: e.target.value
                          ? `${e.target.value}T09:00:00.000Z`
                          : null,
                      })
                    }
                    className="w-full h-9 rounded-xl bg-[#3A3B3C] border border-[#4E4F50] px-2.5 text-xs font-medium text-slate-100 outline-none focus:border-[#C7F33C] cursor-pointer"
                  />
                </label>
              </div>

              {/* 3. Custom Reusable Tags */}
              <div className="space-y-2">
                <span className="block text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
                  Tags
                </span>
                <TrackingTagPicker
                  availableTags={availableTags}
                  selectedTagIds={card.tags.map((t) => t.id)}
                  onChangeSelected={(tagIds) => onUpdateCard(card.id, { tagIds })}
                  onCreateTag={onCreateTag}
                  onDeleteTag={onDeleteTag}
                />
              </div>

              {/* 4. CRM Pipeline Handoff */}
              <div className="pt-3 border-t border-[#1C1C1D] space-y-2">
                <span className="block text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
                  CRM Pipeline
                </span>
                {card.linkedOpportunityId ? (
                  <Link
                    href="/pipeline"
                    className="w-full flex items-center justify-center gap-2 h-9 rounded-xl border border-emerald-500/40 bg-emerald-500/15 text-emerald-300 text-xs font-bold hover:bg-emerald-500/25"
                  >
                    <Rocket className="w-3.5 h-3.5" />
                    <span>Open in CRM Pipeline</span>
                    <ExternalLink className="w-3 h-3" />
                  </Link>
                ) : (
                  <button
                    type="button"
                    disabled={isPromoting}
                    onClick={() => void onPromoteToPipeline()}
                    className="w-full flex items-center justify-center gap-2 h-9 rounded-xl bg-[#C7F33C] hover:bg-[#b0d635] text-black text-xs font-bold cursor-pointer disabled:opacity-50"
                  >
                    {isPromoting ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Rocket className="w-3.5 h-3.5" />
                    )}
                    <span>Promote to Pipeline</span>
                  </button>
                )}
              </div>

              {/* 5. Archive / Remove */}
              <div className="pt-3 border-t border-[#1C1C1D] space-y-2">
                <span className="block text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
                  Archive &amp; Removal
                </span>
                <div className="flex items-center gap-2">
                  {card.trackingStage !== "DROPPED" && (
                    <button
                      type="button"
                      onClick={() => {
                        void onUpdateCard(card.id, { trackingStage: "DROPPED" });
                        onClose();
                      }}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 h-9 rounded-xl border border-[#4E4F50] bg-[#3A3B3C] text-xs font-semibold text-slate-300 hover:text-amber-300 cursor-pointer"
                    >
                      <Archive className="w-3.5 h-3.5" />
                      <span>Hold / Archive</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      void onRemoveFromTracking();
                    }}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 h-9 rounded-xl border border-red-900/50 bg-red-900/30 text-xs font-semibold text-red-400 hover:bg-red-900/50 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Remove Tracking</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </>
    );
  }
);
