import React from "react";

const SKELETON_STAGE_LABELS = [
  "Homework",
  "Pitch Sent",
  "Replied",
  "Video Call",
  "Visit / Negotiate",
  "Won → CRM",
];

/**
 * Unified /plan loading skeleton matching exact live geometry:
 * - Top underline mode tabs
 * - Flat annual summary & Gmail strip
 * - Fixed h-[310px] Map canvas + borderless right country list
 * - 6-column minimal borderless Kanban board
 */
export default function ExportPlanLoading() {
  return (
    <div className="flex flex-col w-full h-full bg-[#252728] overflow-hidden select-none">
      <div className="flex flex-col h-full px-3 pt-2 pb-1 gap-2 overflow-hidden">
        {/* 1. Top Mode Tabs Skeleton */}
        <div className="flex items-center gap-5 border-b border-[#3A3B3C]/70 shrink-0">
          <div className="relative pb-2 flex items-center gap-1.5">
            <span className="text-xs font-bold text-slate-200">
              Progress Tracking
            </span>
            <span className="h-3 w-4 rounded bg-[#3A3B3C] animate-pulse" />
            <span className="absolute bottom-0 left-0 right-0 h-[2px] bg-[#C7F33C] rounded-full" />
          </div>
          <div className="pb-2 flex items-center gap-1.5">
            <span className="text-xs font-bold text-slate-500">
              Market Intelligence
            </span>
            <span className="h-3 w-6 rounded bg-[#3A3B3C]/70 animate-pulse" />
          </div>
        </div>

        {/* 2. Flat Annual Summary & Gmail Strip Skeleton */}
        <div className="flex items-center justify-between gap-3 py-1 shrink-0">
          <div className="flex items-center gap-4">
            <div className="flex items-center gap-1.5">
              <span className="h-5 w-10 rounded-full bg-[#3A3B3C]/60 animate-pulse" />
              <span className="h-5 w-10 rounded-full bg-[#3A3B3C] animate-pulse" />
              <span className="h-5 w-10 rounded-full bg-[#3A3B3C]/60 animate-pulse" />
            </div>
            <span className="h-3.5 w-20 rounded bg-[#3A3B3C]/70 animate-pulse" />
            <span className="h-3.5 w-24 rounded bg-[#3A3B3C]/70 animate-pulse" />
            <span className="h-3.5 w-20 rounded bg-[#3A3B3C]/70 animate-pulse" />
          </div>
          <div className="flex items-center gap-2.5">
            <span className="h-5 w-16 rounded-full bg-[#3A3B3C]/60 animate-pulse" />
            <span className="h-6 w-24 rounded-full bg-[#3A3B3C] animate-pulse" />
          </div>
        </div>

        {/* 3. Fixed Map Area Skeleton (exact h-[310px] matching live TrackingWorldMap) */}
        <div className="w-full shrink-0 space-y-1.5">
          {/* Map Toolbar Skeleton */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-3">
              <span className="h-6 w-32 rounded-lg bg-[#1C1C1D] animate-pulse" />
              <span className="h-6 w-44 rounded bg-[#3A3B3C]/60 animate-pulse" />
              <span className="hidden sm:inline-block h-3 w-24 rounded bg-[#3A3B3C]/50 animate-pulse" />
            </div>
            <div className="flex items-center gap-3">
              <span className="h-4 w-24 rounded-full bg-[#3A3B3C]/70 animate-pulse" />
              <span className="h-4 w-24 rounded bg-[#3A3B3C]/50 animate-pulse" />
              <span className="h-4 w-14 rounded bg-[#3A3B3C]/50 animate-pulse" />
            </div>
          </div>

          {/* 9-col Map Silhouette + 3-col Borderless Country List (both locked h-[48vh]) */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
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
                {Array.from({ length: 10 }).map((_, idx) => (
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
        </div>

        {/* 4. Bottom Kanban Workspace Skeleton */}
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden gap-1.5 pt-1">
          <div className="flex items-center justify-between gap-2 py-1 shrink-0">
            <div className="flex items-center gap-3">
              <span className="h-5 w-36 rounded bg-[#3A3B3C]/60 animate-pulse" />
              <span className="h-4 w-20 rounded bg-[#3A3B3C]/50 animate-pulse" />
              <span className="h-4 w-20 rounded bg-[#3A3B3C]/50 animate-pulse" />
            </div>
            <div className="flex items-center gap-2">
              <span className="h-6 w-24 rounded-full bg-[#3A3B3C]/60 animate-pulse" />
              <span className="h-7 w-16 rounded-full bg-[#3A3B3C] animate-pulse" />
            </div>
          </div>

          <div className="flex-1 min-h-0 overflow-hidden">
            <div className="flex gap-4 overflow-hidden">
              {SKELETON_STAGE_LABELS.map((label) => (
                <div
                  key={label}
                  className="flex flex-col min-w-[200px] flex-1"
                >
                  <div className="flex items-center justify-between px-1.5 py-2">
                    <div className="flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-full bg-[#3A3B3C]" />
                      <span className="text-xs font-semibold text-slate-400">
                        {label}
                      </span>
                    </div>
                    <span className="h-5 w-6 rounded-full bg-[#3A3B3C] animate-pulse" />
                  </div>
                  <div className="border-t border-[#3A3B3C]/60 divide-y divide-[#3A3B3C]/40">
                    {[1, 2].map((row) => (
                      <div
                        key={row}
                        className="py-2.5 px-2 space-y-1.5 animate-pulse"
                      >
                        <div className="h-3 w-36 rounded bg-[#3A3B3C]" />
                        <div className="h-2.5 w-24 rounded bg-[#3A3B3C]/60" />
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
