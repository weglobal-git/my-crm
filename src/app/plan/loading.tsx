import React from "react";
import { Check, FlaskConical, Plus, Search, SlidersHorizontal } from "lucide-react";

export default function ExportPlanLoading() {
  return (
    <div className="flex flex-col w-full h-full bg-[#252728]">
      <main className="flex-1 overflow-hidden hide-scrollbar p-2 flex flex-col">
        <div className="max-w-[1400px] mx-auto w-full flex-1 flex flex-col min-h-0">
          <div className="flex flex-col h-full bg-[#252728] overflow-hidden select-none p-2">
            <div className="w-full h-full flex flex-col md:flex-row gap-6 items-stretch overflow-hidden">
              {/* LEFT: 2-Group Filter Sidebar Skeleton (100% matched with /product) */}
              <div className="hidden md:flex w-full md:w-60 lg:w-64 shrink-0 h-full flex-col select-none gap-2 pb-2">
                {/* TOP: CATEGORY */}
                <div className="flex-1 min-h-0 flex flex-col">
                  <div className="h-10 flex items-center justify-between px-2 shrink-0">
                    <span className="font-black text-xs uppercase text-slate-100 tracking-wider">
                      CATEGORY
                    </span>
                  </div>
                  <div className="relative mb-2 mt-0.5 shrink-0">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400 pointer-events-none" />
                    <div className="w-full bg-[#3A3B3C] rounded-full pl-8 pr-7 py-1 text-xs text-slate-500 flex items-center select-none">
                      Search category...
                    </div>
                  </div>
                  <div className="flex-1 min-h-0 overflow-hidden flex flex-col gap-0.5 pr-1">
                    <div className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border bg-[#2D2E30] border-[#4E5052] text-slate-100">
                      <div className="flex items-center gap-2.5 min-w-0 flex-1">
                        <div className="w-4 h-4 rounded shrink-0 flex items-center justify-center border bg-[#2D2E30] border-[#4E5052] text-slate-200">
                          <Check className="w-3 h-3 stroke-[2.5]" />
                        </div>
                        <span className="text-xs font-bold uppercase tracking-wider truncate">ALL</span>
                      </div>
                      <div className="h-3.5 w-6 rounded bg-[#3A3B3C] animate-pulse" />
                    </div>
                    {[1, 2, 3, 4, 5, 6].map((i) => (
                      <div key={i} className="w-full flex items-center justify-between gap-2 px-2.5 py-1 rounded-md">
                        <div className="flex items-center gap-2.5 min-w-0 flex-1">
                          <div className="w-4 h-4 rounded shrink-0 flex items-center justify-center border bg-[#2D2E30] border-[#4E5052] text-slate-200">
                            <Check className="w-3 h-3 stroke-[2.5]" />
                          </div>
                          <div className="h-3 w-28 rounded bg-[#3A3B3C] animate-pulse" />
                        </div>
                        <div className="h-3 w-5 rounded bg-[#3A3B3C]/70 animate-pulse" />
                      </div>
                    ))}
                  </div>
                </div>

                <div className="border-t border-[#3A3B3C]/60 my-0.5 shrink-0" />

                {/* BOTTOM: COUNTRY */}
                <div className="flex-1 min-h-0 flex flex-col">
                  <div className="h-8 flex items-center justify-between px-2 shrink-0">
                    <span className="font-black text-xs uppercase text-slate-100 tracking-wider">
                      COUNTRY
                    </span>
                  </div>
                  <div className="relative mb-2 mt-0.5 shrink-0">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400 pointer-events-none" />
                    <div className="w-full bg-[#3A3B3C] rounded-full pl-8 pr-7 py-1 text-xs text-slate-500 flex items-center select-none">
                      Search country...
                    </div>
                  </div>
                  <div className="flex-1 min-h-0 overflow-hidden flex flex-col gap-0.5 pr-1">
                    <div className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border bg-[#2D2E30] border-[#4E5052] text-slate-100">
                      <div className="flex items-center gap-2.5 min-w-0 flex-1">
                        <div className="w-4 h-4 rounded shrink-0 flex items-center justify-center border bg-[#2D2E30] border-[#4E5052] text-slate-200">
                          <Check className="w-3 h-3 stroke-[2.5]" />
                        </div>
                        <span className="text-xs font-bold uppercase tracking-wider truncate">ALL</span>
                      </div>
                      <div className="h-3.5 w-6 rounded bg-[#3A3B3C] animate-pulse" />
                    </div>
                    {[1, 2, 3, 4, 5, 6].map((i) => (
                      <div key={i} className="w-full flex items-center justify-between gap-2 px-2.5 py-1 rounded-md">
                        <div className="flex items-center gap-2.5 min-w-0 flex-1">
                          <div className="w-4 h-4 rounded shrink-0 flex items-center justify-center border bg-[#2D2E30] border-[#4E5052] text-slate-200">
                            <Check className="w-3 h-3 stroke-[2.5]" />
                          </div>
                          <div className="h-3 w-24 rounded bg-[#3A3B3C] animate-pulse" />
                        </div>
                        <div className="h-3 w-6 rounded bg-[#3A3B3C]/70 animate-pulse" />
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {/* RIGHT: Main Table Area Skeleton (100% matched with /product) */}
              <div className="flex-1 min-w-0 h-full flex flex-col overflow-hidden w-full">
                <div className="hidden md:flex h-10 items-center justify-between mb-2 px-3 sticky top-0 bg-[#252728] z-20">
                  <span className="font-black text-xs uppercase text-slate-100 tracking-wider">
                    IMPORTERS
                  </span>
                  <div className="flex items-center gap-2">
                    <div className="hidden md:flex gap-1 bg-[#1E1F21] p-1 rounded-full shrink-0">
                      <div className="px-3 py-1 text-xs font-bold rounded-full bg-[#3A3B3C] text-white">
                        IMPORTERS
                      </div>
                      <div className="px-3 py-1 text-xs font-bold rounded-full text-slate-400">
                        MARKET
                      </div>
                      <div className="px-3 py-1 text-xs font-bold rounded-full text-slate-400">
                        EXPORT
                      </div>
                    </div>
                    <div className="w-8 h-8 rounded-full bg-[#3A3B3C] flex items-center justify-center text-slate-400">
                      <Search className="w-3.5 h-3.5" />
                    </div>
                    <div className="w-8 h-8 rounded-full border border-[#3A3B3C] bg-[#252728] flex items-center justify-center text-slate-400">
                      <SlidersHorizontal className="w-3.5 h-3.5" />
                    </div>
                    <div className="w-8 h-8 rounded-full border border-[#3A3B3C] bg-[#252728] flex items-center justify-center text-slate-400">
                      <FlaskConical className="w-3.5 h-3.5" />
                    </div>
                    <div className="w-8 h-8 rounded-full bg-[#C7F33C] flex items-center justify-center text-black">
                      <Plus className="w-4 h-4 stroke-[2.5]" />
                    </div>
                  </div>
                </div>

                <div className="flex-1 min-h-0 overflow-hidden pr-1">
                  <div className="border-b border-[#4E5052] px-3 py-1.5 flex items-center gap-2">
                    <span className="w-1.5 h-3.5 bg-[#C7F33C] rounded-full shrink-0" />
                    <div className="h-3.5 w-28 rounded bg-[#3A3B3C] animate-pulse" />
                  </div>
                  {Array.from({ length: 12 }).map((_, idx) => (
                    <div
                      key={idx}
                      className="w-full px-3 py-1.5 min-h-[36px] flex items-center border-b border-[#3A3B3C]/60 animate-pulse"
                    >
                      <div className="grid grid-cols-[minmax(0,1fr)_140px_190px_80px] gap-3 items-center w-full">
                        <div className="h-3.5 w-52 rounded bg-[#3A3B3C]" />
                        <div className="h-3 w-24 rounded bg-[#3A3B3C]/80" />
                        <div className="h-3 w-32 rounded bg-[#3A3B3C]/70" />
                        <div className="h-3 w-12 rounded bg-[#3A3B3C] ml-auto" />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
