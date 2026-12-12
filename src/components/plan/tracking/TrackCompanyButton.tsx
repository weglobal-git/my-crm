"use client";

import React, { useState } from "react";
import { Check, Loader2, Plus } from "lucide-react";

interface TrackCompanyButtonProps {
  entityId: string;
  isTracked: boolean;
  onTrack: (entityId: string) => Promise<void>;
  size?: "xs" | "sm";
}

export const TrackCompanyButton = React.memo(function TrackCompanyButton({
  entityId,
  isTracked,
  onTrack,
  size = "xs",
}: TrackCompanyButtonProps) {
  const [isPending, setIsPending] = useState(false);

  const handleClick = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (isTracked || isPending) return;
    setIsPending(true);
    try {
      await onTrack(entityId);
    } finally {
      setIsPending(false);
    }
  };

  if (isTracked) {
    return (
      <span
        onClick={(e) => e.stopPropagation()}
        className={`inline-flex items-center gap-1 rounded-lg border border-[#688523] bg-[#242D16] text-[#C7F33C] font-bold shrink-0 ${
          size === "sm" ? "px-2.5 py-1 text-xs" : "px-1.5 py-0.5 text-[10px]"
        }`}
        title="Tracked on Progress Tracking board"
      >
        <Check className={size === "sm" ? "w-3.5 h-3.5" : "w-2.5 h-2.5"} />
        <span>Tracked</span>
      </span>
    );
  }

  return (
    <button
      type="button"
      disabled={isPending}
      onClick={(e) => void handleClick(e)}
      className={`inline-flex items-center gap-1 rounded-lg border border-[#4E4F50] bg-[#252728] text-slate-200 hover:border-[#C7F33C] hover:text-[#C7F33C] font-bold transition-colors cursor-pointer shrink-0 disabled:opacity-50 ${
        size === "sm" ? "px-2.5 py-1 text-xs" : "px-1.5 py-0.5 text-[10px]"
      }`}
      title="Add company to Progress Tracking board (Homework stage)"
    >
      {isPending ? (
        <Loader2 className={`${size === "sm" ? "w-3.5 h-3.5" : "w-2.5 h-2.5"} animate-spin`} />
      ) : (
        <Plus className={size === "sm" ? "w-3.5 h-3.5" : "w-2.5 h-2.5"} />
      )}
      <span>Track</span>
    </button>
  );
});
