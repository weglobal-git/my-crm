import React from "react";
import {
  WORLD_MAP_FEATURES,
  WORLD_MAP_VIEWBOX,
} from "@/lib/data/world-map-paths";

const SKELETON_STAGES = [
  { label: "Sent Email", accentHex: "#38BDF8", rows: 2 },
  { label: "Replied", accentHex: "#C7F33C", rows: 1 },
  { label: "Negotiate", accentHex: "#A78BFA", rows: 0 },
  { label: "Visit", accentHex: "#F59E0B", rows: 0 },
] as const;

const TOP_FILTER_LABELS = ["Top 5", "10", "20", "30", "All"] as const;

const COUNTRY_NAME_WIDTHS = [
  "w-20",
  "w-14",
  "w-16",
  "w-18",
  "w-12",
  "w-16",
  "w-20",
  "w-12",
  "w-22",
  "w-28",
  "w-12",
  "w-20",
  "w-24",
  "w-16",
  "w-24",
] as const;

/**
 * 1:1 pixel-aligned /radar loading skeleton matching live WorkspaceLayout,
 * Pipeline-style floating pill toolbar, exact WORLD_MAP_FEATURES SVG silhouette,
 * right borderless country list, and 4-column compact Kanban board.
 */
export default function ExportRadarLoading() {
  return (
    <div className="flex flex-col w-full h-full bg-[#252728] select-none">
      <main className="flex-1 overflow-hidden hide-scrollbar p-2 flex flex-col">
        <div className="max-w-[1400px] mx-auto w-full flex flex-col h-full min-h-0 min-w-0">
          <div className="flex flex-col h-full bg-[#252728] overflow-hidden">
            <div className="flex-1 min-h-0 flex flex-col overflow-hidden gap-1.5">
              {/* 1. Toolbar + Fixed 48vh Map & Country List Section */}
              <section className="w-full shrink-0 space-y-1.5">
                {/* Pipeline-Style Floating Pill Top Bar */}
                <div className="flex items-center justify-between gap-3 flex-wrap pt-0.5 pb-1.5 text-xs">
                  <div className="flex items-center gap-1.5 bg-[#252728] p-1 rounded-full shrink-0">
                    <span className="px-4 py-1.5 text-xs font-semibold uppercase tracking-wide rounded-full bg-[#3A3B3C] text-slate-100">
                      Progress Tracking
                    </span>
                    <span className="px-4 py-1.5 text-xs font-semibold uppercase tracking-wide rounded-full text-slate-400">
                      Market Intelligence
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5 ml-auto flex-wrap shrink-0">
                    <span className="h-8 w-[168px] rounded-full bg-[#252728] border border-[#3A3B3C] animate-pulse" />
                    <span className="h-8 w-[124px] rounded-full bg-[#252728] border border-[#3A3B3C] animate-pulse" />
                    <span className="h-8 w-12 rounded-full bg-[#252728] border border-[#3A3B3C] animate-pulse" />
                    <span className="h-8 w-16 rounded-full bg-[#252728] border border-[#3A3B3C] animate-pulse" />
                    <span className="w-8 h-8 rounded-full bg-[#252728] border border-[#3A3B3C] animate-pulse" />
                    <span className="w-8 h-8 rounded-full bg-[#252728] border border-[#3A3B3C] animate-pulse" />
                    <span className="w-8 h-8 rounded-full bg-[#C7F33C]/40 animate-pulse" />
                  </div>
                </div>

                {/* Fixed 48vh World Map SVG Silhouette + Borderless Country List */}
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch px-2">
                  <div className="lg:col-span-9 h-[48vh] min-h-[380px] max-h-[520px] relative overflow-hidden">
                    <svg
                      viewBox={WORLD_MAP_VIEWBOX}
                      className="w-full h-full animate-pulse"
                      preserveAspectRatio="xMidYMid meet"
                      xmlns="http://www.w3.org/2000/svg"
                      aria-hidden="true"
                    >
                      <g>
                        {WORLD_MAP_FEATURES.map((feature) => (
                          <g key={feature.id}>
                            {feature.paths.map((d, idx) => (
                              <path
                                key={idx}
                                d={d}
                                fill="#333538"
                                stroke="#1C1D1E"
                                strokeWidth="0.35"
                              />
                            ))}
                          </g>
                        ))}
                      </g>
                    </svg>
                  </div>

                  {/* Right: Exact Borderless Country List Skeleton */}
                  <div className="lg:col-span-3 min-w-0">
                    <div className="flex flex-col min-w-0 h-[48vh] min-h-[380px] max-h-[520px]">
                      <div className="flex items-center justify-between gap-2 pb-1.5 mb-1 border-b border-[#3A3B3C]/60 shrink-0">
                        <div className="flex items-center gap-2 text-[11px]">
                          {TOP_FILTER_LABELS.map((label) => (
                            <span
                              key={label}
                              className={
                                label === "30"
                                  ? "font-bold text-[#C7F33C]"
                                  : "font-medium text-slate-500"
                              }
                            >
                              {label}
                            </span>
                          ))}
                        </div>
                        <span className="h-3 w-5 rounded bg-[#3A3B3C]/60 animate-pulse" />
                      </div>

                      <div className="flex-1 min-h-0 overflow-hidden mb-3.5 pr-0.5 space-y-0.5">
                        {COUNTRY_NAME_WIDTHS.map((widthClass, idx) => (
                          <div
                            key={idx}
                            className="w-full flex items-center justify-between gap-2 py-1 px-1.5 animate-pulse"
                          >
                            <div className="flex items-center gap-1.5 min-w-0 flex-1">
                              <span className="w-2 h-2 rounded-[2px] bg-[#3A3B3C] shrink-0" />
                              <span className="w-5 h-2.5 rounded bg-[#3A3B3C]/60 shrink-0" />
                              <span
                                className={`h-3 ${widthClass} rounded bg-[#3A3B3C]/80`}
                              />
                            </div>
                            <span className="h-2.5 w-11 rounded bg-[#3A3B3C]/70 shrink-0" />
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              </section>

              {/* 2. 4-Column Compact Kanban Board Skeleton */}
              <section className="flex-1 min-h-0 flex flex-col overflow-hidden pt-1">
                <div className="flex-1 min-h-0 overflow-hidden pb-4">
                  <div className="flex gap-4 overflow-hidden pb-2">
                    {SKELETON_STAGES.map((stage) => (
                      <div
                        key={stage.label}
                        className="flex flex-col min-w-[210px] flex-1 min-h-[260px]"
                      >
                        {/* Column Header matching TrackingKanbanColumn */}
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
                          <span className="h-6 px-2 min-w-[1.75rem] flex items-center justify-center rounded-full bg-[#3A3B3C] animate-pulse" />
                        </div>

                        {/* Column Cards matching TrackingKanbanCard */}
                        <div className="flex flex-col border-t border-[#3A3B3C]/60 flex-1">
                          {stage.rows > 0 ? (
                            Array.from({ length: stage.rows }).map((_, idx) => (
                              <div
                                key={idx}
                                className="flex items-center gap-2 pl-1.5 pr-2 py-2 border-b border-[#3A3B3C]/80 animate-pulse"
                              >
                                <span className="w-[3px] min-h-[20px] rounded-full bg-[#3A3B3C] shrink-0" />
                                <div className="flex items-center justify-between gap-2 flex-1 min-w-0">
                                  <div className="flex items-center gap-1.5 min-w-0 flex-1">
                                    <span className="h-2.5 w-4 rounded bg-[#C7F33C]/35 shrink-0" />
                                    <span className="h-3.5 w-36 rounded bg-[#3A3B3C]" />
                                  </div>
                                  <div className="flex items-center gap-2 shrink-0">
                                    <span className="h-3 w-6 rounded bg-[#3A3B3C]/70" />
                                    <span className="h-3 w-7 rounded bg-[#3A3B3C]/60" />
                                  </div>
                                </div>
                              </div>
                            ))
                          ) : (
                            <div className="py-8 text-center text-[11px] text-slate-600">
                              Empty
                            </div>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </section>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
