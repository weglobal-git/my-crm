"use client";

import { useState } from "react";
import { FlaskConical, Loader2, Printer, Sparkles, Trash2, Zap } from "lucide-react";
import { SlideOverPanel } from "@/components/ui/SlideOverPanel";
import { SlideOverSubBar } from "@/components/ui/SlideOverSubBar";
import type { ExportPlanSnapshot } from "@/lib/plan/plan-snapshot";

const BRIEF_STATUSES = ["IDEA", "SENT_TO_RD", "SAMPLING", "APPROVED", "LAUNCHED"] as const;

interface RdBriefDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  countryCode: string | null;
  hsCode: string;
  briefs: ExportPlanSnapshot["rdBriefs"];
  onGenerate: (track: "FAST_TRACK" | "FULL_RD") => Promise<void>;
  onUpdateStatus: (id: string, status: string) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}

export function RdBriefDrawer({
  isOpen,
  onClose,
  countryCode,
  hsCode,
  briefs,
  onGenerate,
  onUpdateStatus,
  onDelete,
}: RdBriefDrawerProps) {
  const [isGenerating, setIsGenerating] = useState(false);

  const triggerGen = async (track: "FAST_TRACK" | "FULL_RD") => {
    setIsGenerating(true);
    try {
      await onGenerate(track);
    } finally {
      setIsGenerating(false);
    }
  };

  return (
    <SlideOverPanel
      isOpen={isOpen}
      onClose={onClose}
      widthClass="w-[650px]"
      title={
        <div className="flex items-center gap-3 px-2">
          <div className="w-9 h-9 rounded-xl bg-[#1C1C1D] border border-[#3A3B3C] flex items-center justify-center shrink-0">
            <FlaskConical className="w-4 h-4 text-[#C7F33C]" />
          </div>
          <div className="min-w-0">
            <h3 className="text-sm font-bold text-slate-100 truncate">
              FM RD-03 · Lab Sample Requests {countryCode ? `(${countryCode})` : ""}
            </h3>
            <p className="text-xs text-slate-400 font-normal">
              ใบขอตัวอย่างสินค้าจาก LAB ({briefs.length})
            </p>
          </div>
        </div>
      }
      headerRight={
        <button
          type="button"
          onClick={() => window.print()}
          aria-label="Print R&D Brief"
          className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-[#3A3B3C] cursor-pointer"
          title="Print R&D Brief"
        >
          <Printer className="w-4 h-4" />
        </button>
      }
      subBar={
        <SlideOverSubBar
          customActionSlot={
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={isGenerating || !countryCode}
                onClick={() => void triggerGen("FAST_TRACK")}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#C7F33C] text-black text-xs font-bold hover:bg-[#b0d635] disabled:opacity-40 cursor-pointer"
              >
                {isGenerating ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Zap className="w-3.5 h-3.5" />}
                <span>Fast-Track 30–60d</span>
              </button>
              <button
                type="button"
                disabled={isGenerating || !countryCode}
                onClick={() => void triggerGen("FULL_RD")}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#252728] border border-[#3A3B3C] text-slate-200 text-xs font-semibold hover:border-[#C7F33C] disabled:opacity-40 cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5 text-[#C7F33C]" />
                <span>New Formula ({hsCode === "ALL" ? "330590" : hsCode})</span>
              </button>
            </div>
          }
        />
      }
    >
      <div className="space-y-4">
        {briefs.length === 0 ? (
          <div className="text-center py-12 text-xs text-slate-400">
            เลือกประเทศฝั่งซ้ายแล้วกด Fast-Track หรือ New Formula เพื่อสร้างใบขอตัวอย่าง FM RD-03
          </div>
        ) : (
          briefs.map((b) => (
            <article
              key={b.id}
              className="rounded-xl border border-[#4E4F50]/60 bg-[#3A3B3C]/50 p-4 space-y-3"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-1.5">
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#252728] text-[#C7F33C]">
                      {b.countryCode} · HS {b.hsCode}
                    </span>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[#252728] text-amber-300">
                      {b.track === "FAST_TRACK" ? "30–60d" : "Full R&D"}
                    </span>
                  </div>
                  <h4 className="mt-1.5 text-sm font-bold text-slate-100">{b.title}</h4>
                </div>

                <button
                  type="button"
                  aria-label="Delete brief"
                  onClick={() => void onDelete(b.id)}
                  className="p-1 text-slate-400 hover:text-red-400 cursor-pointer"
                  title="Delete brief"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="grid grid-cols-3 gap-2 text-center bg-[#252728] rounded-xl p-2.5 border border-[#4E4F50]/50 tabular-nums">
                <div>
                  <div className="text-[10px] text-slate-400">Shelf Corridor</div>
                  <div className="text-xs font-bold text-slate-100">
                    ฿{Math.round(b.shelfPriceMinThb || 0)}–{Math.round(b.shelfPriceMaxThb || 0)}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-400">Max FOB</div>
                  <div className="text-xs font-bold text-emerald-400">
                    {b.maxFobThb ? `฿${b.maxFobThb.toFixed(1)}` : "—"}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-400">Target Cost</div>
                  <div className="text-xs font-bold text-[#C7F33C]">
                    {b.targetFactoryCostThb ? `≤ ฿${b.targetFactoryCostThb.toFixed(1)}` : "—"}
                  </div>
                </div>
              </div>

              <p className="text-xs text-slate-200 leading-relaxed">{b.conceptSummary}</p>

              {b.fmRd03 && (
                <div className="rounded-xl bg-[#252728] border border-[#4E4F50]/60 p-3 space-y-1.5 text-xs">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-[#C7F33C]">
                    FM RD-03 Spec Sheet
                  </div>
                  <div className="grid grid-cols-2 gap-x-4 gap-y-1">
                    <div>
                      <span className="text-slate-400">ประเภท:</span>{" "}
                      <span className="text-slate-200">{b.fmRd03.rinseType}</span>
                    </div>
                    <div>
                      <span className="text-slate-400">บริเวณที่ใช้:</span>{" "}
                      <span className="text-slate-200">{b.fmRd03.usageArea}</span>
                    </div>
                    <div>
                      <span className="text-slate-400">ขนาดบรรจุ:</span>{" "}
                      <span className="text-slate-200">{b.fmRd03.netWeightSpec}</span>
                    </div>
                    <div>
                      <span className="text-slate-400">สี / กลิ่น:</span>{" "}
                      <span className="text-slate-200">
                        {b.fmRd03.colorSpec} · {b.fmRd03.fragranceSpec}
                      </span>
                    </div>
                  </div>
                  <div>
                    <span className="text-slate-400">แผนผลิต / PO:</span>{" "}
                    <span className="text-slate-200">{b.fmRd03.estimatedPoSpec}</span>
                  </div>
                  <div>
                    <span className="text-slate-400">RA / กฎหมาย:</span>{" "}
                    <span className="text-amber-300">{b.fmRd03.raLegalNotes}</span>
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-1 pt-1">
                {BRIEF_STATUSES.map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => void onUpdateStatus(b.id, st)}
                    className={`px-2 py-0.5 rounded-full text-[10px] font-semibold cursor-pointer ${
                      b.status === st
                        ? "bg-[#C7F33C] text-black"
                        : "bg-[#252728] text-slate-400 hover:text-white"
                    }`}
                  >
                    {st.replace("_", " ")}
                  </button>
                ))}
              </div>
            </article>
          ))
        )}
      </div>
    </SlideOverPanel>
  );
}
