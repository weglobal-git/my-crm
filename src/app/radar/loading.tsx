import React from "react";

const SKELETON_STAGE_LABELS = [
  "Sent Email",
  "Replied",
  "Negotiate",
  "Visit",
];

/**
 * Unified /radar loading skeleton matching live geometry:
 * - Single-row compact top bar (34px)
 * - Fixed 48vh World Map + right borderless country list
 * - 4-column minimal Kanban board
 */
export default function ExportRadarLoading() {
  return (
    <div className="flex flex-col w-full h-full bg-[#252728] overflow-hidden select-none">
      <div className="flex flex-col h-full px-3 pt-2 pb-1 gap-1.5 overflow-hidden">
        {/* 1. Single-Row Compact Top Bar Skeleton */}
        <div className="flex items-center justify-between gap-2 border-b border-[#3A3B3C]/70 min-h-[34px] shrink-0">
          <div className="flex items-center gap-3">
            <div className="relative py-1.5 flex items-center gap-1.5">
              <span className="text-xs font-bold text-slate-200">
                Progress Tracking
              </span>
              <span className="h-3 w-4 rounded bg-[#3A3B3C] animate-pulse" />
              <span className="absolute bottom-0 left-0 right-0 h-[2px] bg-[#C7F33C] rounded-full" />
            </div>
            <div className="py-1.5 flex items-center gap-1.5">
              <span className="text-xs font-bold text-slate-500">
                Market Intelligence
              </span>
              <span className="h-3 w-6 rounded bg-[#3A3B3C]/70 animate-pulse" />
            </div>
            <span className="h-3.5 w-px bg-[#3A3B3C]" />
            <span className="h-5 w-14 rounded-md bg-[#1C1C1D] animate-pulse" />
            <span className="h-4 w-32 rounded bg-[#3A3B3C]/60 animate-pulse" />
          </div>
          <div className="flex items-center gap-2">
            <span className="h-4 w-20 rounded-full bg-[#3A3B3C]/60 animate-pulse" />
            <span className="h-5 w-14 rounded-full bg-[#3A3B3C] animate-pulse" />
            <span className="h-6 w-6 rounded-full bg-[#C7F33C]/40 animate-pulse" />
          </div>
        </div>

        {/* 2. Fixed 48vh Map + Borderless Right Country List */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch shrink-0">
          <div className="lg:col-span-9 h-[48vh] min-h-[380px] max-h-[520px] rounded-xl bg-[#2D2F31]/45 flex items-center justify-center animate-pulse">
            <div className="w-3/4 h-4/5 rounded-2xl bg-[#3A3B3C]/35" />
          </div>

          <div className="lg:col-span-3 h-[48vh] min-h-[380px] max-h-[520px] flex flex-col overflow-hidden">
            <div className="flex items-center justify-between pb-1.5 mb-1 border-b border-[#3A3B3C]/60 shrink-0">
              <div className="flex items-center gap-2">
                <span className="h-3 w-8 rounded bg-[#3A3B3C]" />
                <span className="h-3 w-4 rounded bg-[#3A3B3C]/60" />
                <span className="h-3 w-4 rounded bg-[#3A3B3C]/60" />
                <span className="h-3 w-4 rounded bg-[#3A3B3C]/60" />
                <span className="h-3 w-4 rounded bg-[#3A3B3C]/60" />
              </div>
              <span className="h-3 w-5 rounded bg-[#3A3B3C]/50" />
            </div>
            <div className="flex-1 min-h-0 overflow-hidden space-y-2 pt-1">
              {Array.from({ length: 12 }).map((_, idx) => (
                <div
                  key={idx}
                  className="flex items-center justify-between gap-2 px-1 animate-pulse"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="w-2 h-2 rounded-[2px] bg-[#3A3B3C]" />
                    <span className="h-3 w-4 rounded bg-[#3A3B3C]/60" />
                    <span className="h-3 w-24 rounded bg-[#3A3B3C]" />
                  </div>
                  <span className="h-3 w-12 rounded bg-[#3A3B3C]/70" />
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* 3. 4-Column Kanban Board Skeleton */}
        <div className="flex-1 min-h-0 pt-1 overflow-hidden">
          <div className="flex gap-4 overflow-hidden">
            {SKELETON_STAGE_LABELS.map((label, colIdx) => (
              <div
                key={label}
                className="flex flex-col flex-1 min-w-[215px] space-y-2"
              >
                <div className="flex items-center justify-between pb-1.5 border-b border-[#3A3B3C]/70">
                  <div className="flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-[#3A3B3C]" />
                    <span className="text-xs font-semibold text-slate-400">
                      {label}
                    </span>
                  </div>
                  <span className="h-4 w-5 rounded-full bg-[#3A3B3C]/70 animate-pulse" />
                </div>
                {colIdx < 2 && (
                  <div className="space-y-2 pt-1">
                    <div className="h-9 rounded bg-[#2D2F31]/60 animate-pulse" />
                    <div className="h-9 rounded bg-[#2D2F31]/40 animate-pulse" />
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
