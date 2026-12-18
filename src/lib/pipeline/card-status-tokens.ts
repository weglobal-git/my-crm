/**
 * Single Source of Truth for Pipeline Card & Board Semantic Colors (Option A · Tinted Dark Crimson).
 *
 * 5 strictly non-colliding semantic roles across the entire CRM:
 *  - RED (#E05A5A / #3A2326): Red Card (overdue / >27 working hours silence / critical risk)
 *  - YELLOW (#E5B84B / #352F21): Yellow Card (Due Today / Clear Today / Post-Holiday Check-in)
 *  - VIOLET (#A78BFA): AI Pending Action Plan & AI Agent tracking
 *  - LIME (#C7F33C): Brand CTA / Revenue / Healthy / Positive / Operations "My Turn"
 *  - NEUTRAL (#3A3B3C / #252728): Normal active card
 */

export type PipelineCardVisualState =
  | "red"
  | "yellow"
  | "ai_plan"
  | "normal";

export function resolvePipelineCardVisualState(input: {
  isRed: boolean;
  isYellow: boolean;
  hasPendingAiPlan: boolean;
}): PipelineCardVisualState {
  if (input.isRed) return "red";
  if (input.isYellow) return "yellow";
  if (input.hasPendingAiPlan) return "ai_plan";
  return "normal";
}

export const PIPELINE_CARD_COLORS = {
  red: {
    hex: "#E05A5A",
    surfaceHex: "#3A2326",
    textHex: "#F07171",
    standardSurface: "bg-[#3A2326] border-[1.5px] border-[#E05A5A]/75",
    standardTitle: "text-slate-100",
    standardSubText: "text-rose-200/75",
    standardBodyText: "text-slate-200/90",
    standardEmptyText: "text-rose-200/55",
    standardCompanyChip: "bg-[#533035] text-rose-100 hover:bg-[#643A40]",
    standardAvatarBorder: "border-[#E05A5A]/80",
    standardTeamBadge: "bg-[#E05A5A] text-white border-[#3A2326]",
    standardDuePill:
      "bg-[#E05A5A]/20 text-[#FCA5A5] border border-[#E05A5A]/50 hover:bg-[#E05A5A]/30",
    standardIconButton: "bg-[#252728]/80 hover:bg-[#533035]",
    compactBar: "bg-[#E05A5A]",
    compactRow: "bg-[#E05A5A]/[0.09] hover:bg-[#E05A5A]/[0.15]",
    counterText: "text-[#F07171] font-bold",
    toolbarBorderActive: "bg-[#252728] border border-[#E05A5A]",
    toolbarPillActive: "bg-[#E05A5A]/20 text-[#FCA5A5] font-bold",
    toolbarPillCount: "text-[#F07171] font-bold hover:bg-[#3A3B3C]",
  },
  yellow: {
    hex: "#E5B84B",
    surfaceHex: "#352F21",
    textHex: "#F3D06B",
    standardSurface: "bg-[#352F21] border-[1.5px] border-[#E5B84B]/75",
    standardAvatarBorder: "border-[#E5B84B]/80",
    standardDuePill:
      "bg-[#E5B84B]/20 text-[#F3D06B] border border-[#E5B84B]/55 hover:bg-[#E5B84B]/30 font-semibold",
    compactBar: "bg-[#E5B84B]",
    compactRow: "bg-[#E5B84B]/[0.05] hover:bg-[#E5B84B]/[0.10]",
    toolbarBorderActive: "bg-[#252728] border border-[#E5B84B]",
    toolbarPillActive: "bg-[#E5B84B]/20 text-[#F3D06B] font-bold",
    toolbarPillCount: "text-[#E5B84B] font-bold hover:bg-[#3A3B3C]",
  },
  ai: {
    hex: "#A78BFA",
    standardSurfaceOnly: "bg-[#3A3B3C] border-[1.5px] border-[#A78BFA]/75",
    standardAvatarBorder: "border-[#A78BFA]/80",
    virtualAvatarStandard: "bg-[#A78BFA]/15 text-[#C4B5FD] border-[#A78BFA]/70",
    virtualAvatarCompact: "bg-[#A78BFA]/15 text-[#C4B5FD] ring-1 ring-[#A78BFA]/60",
    planBadgeStandard:
      "px-2 py-1 rounded-full bg-[#A78BFA]/20 border border-[#A78BFA]/60 text-[#DDD6FE] font-semibold text-[11px] tracking-wide flex items-center gap-1 cursor-pointer hover:bg-[#A78BFA]/30 shrink-0 transition-colors duration-150",
    planBadgeCompact:
      "text-[10px] font-semibold text-[#C4B5FD] hover:text-[#DDD6FE] flex items-center gap-1 cursor-pointer",
    planDot: "w-1.5 h-1.5 rounded-full bg-[#A78BFA] animate-pulse shrink-0",
    compactBar: "bg-[#A78BFA]",
    compactRow: "bg-[#A78BFA]/[0.07] hover:bg-[#A78BFA]/[0.13]",
    compactRing: "ring-1 ring-inset ring-[#A78BFA]/45",
    iconBadgeStandard: "bg-[#A78BFA]/20 text-[#C4B5FD] border border-[#A78BFA]/45",
    iconCompactDefault: "text-[#A78BFA]",
    queueTriggerCritical:
      "bg-[#E05A5A]/15 border-[#E05A5A]/50 text-[#FCA5A5] hover:bg-[#E05A5A]/25",
    queueTriggerAction:
      "bg-[#A78BFA]/15 border-[#A78BFA]/45 text-[#DDD6FE] hover:bg-[#A78BFA]/25",
    queueBadgeCritical: "bg-[#E05A5A] text-white",
    queueBadgeAction: "bg-[#A78BFA] text-[#1A1625]",
  },
  normal: {
    surfaceHex: "#3A3B3C",
    standardSurface: "bg-[#3A3B3C] border border-[#4E4F50]/40",
    standardTitle: "text-slate-100",
    standardSubText: "text-slate-400",
    standardBodyText: "text-slate-300",
    standardEmptyText: "text-slate-500",
    standardCompanyChip: "bg-[#4E4F50] text-slate-100 hover:bg-slate-500",
    standardAvatarBorder: "border-[#3A3B3C]",
    standardTeamBadge: "bg-slate-300 text-black border-[#3A3B3C]",
    standardDuePill: "bg-[#252728] text-[#C7F33C] hover:bg-[#4E4F50]",
    standardIconButton: "bg-[#252728] hover:bg-[#4E4F50]",
    compactBar: "bg-transparent",
    compactRow: "bg-transparent hover:bg-[#3A3B3C]/45",
  },
} as const;

export function getCompactCardClasses(state: PipelineCardVisualState): {
  statusBarClass: string;
  rowBgClass: string;
} {
  if (state === "red") {
    return {
      statusBarClass: PIPELINE_CARD_COLORS.red.compactBar,
      rowBgClass: PIPELINE_CARD_COLORS.red.compactRow,
    };
  }
  if (state === "yellow") {
    return {
      statusBarClass: PIPELINE_CARD_COLORS.yellow.compactBar,
      rowBgClass: PIPELINE_CARD_COLORS.yellow.compactRow,
    };
  }
  if (state === "ai_plan") {
    return {
      statusBarClass: PIPELINE_CARD_COLORS.ai.compactBar,
      rowBgClass: PIPELINE_CARD_COLORS.ai.compactRow,
    };
  }
  return {
    statusBarClass: PIPELINE_CARD_COLORS.normal.compactBar,
    rowBgClass: PIPELINE_CARD_COLORS.normal.compactRow,
  };
}

export function getStandardCardSurfaceClass(state: PipelineCardVisualState): string {
  if (state === "red") return PIPELINE_CARD_COLORS.red.standardSurface;
  if (state === "yellow") return PIPELINE_CARD_COLORS.yellow.standardSurface;
  if (state === "ai_plan") return PIPELINE_CARD_COLORS.ai.standardSurfaceOnly;
  return PIPELINE_CARD_COLORS.normal.standardSurface;
}
