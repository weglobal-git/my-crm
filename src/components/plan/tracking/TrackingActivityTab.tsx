"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowRightCircle, Loader2, Send } from "lucide-react";
import type {
  TrackingActivityDto,
  TrackingActivityType,
  TrackingGoal,
} from "@/lib/plan/core/tracking-types";
import type { TrackingAiOverviewDto } from "@/lib/plan/core/tracking-ai-overview";
import type { AiOverviewShellSourceKind } from "@/components/ui/AiOverviewShell";
import { ScrollableOverviewViewport } from "@/components/ui/ScrollableOverviewViewport";
import { TrackingAiOverviewCard } from "./TrackingAiOverviewCard";
import type { TrackingAdvisorLaunchPayload } from "./TrackingAiAdvisorDrawer";

export type ActivitySubTab = "activity" | "system";

interface TrackingActivityTabProps {
  entityId: string;
  trackingStage: string | null;
  trackingGoal: TrackingGoal;
  hasUnreadReply: boolean;
  subTab: ActivitySubTab;
  searchQuery: string;
  activities: TrackingActivityDto[];
  isLoadingActivities: boolean;
  advisorTurnCount?: number;
  onOpenAdvisor?: (req: TrackingAdvisorLaunchPayload) => void;
  onSelectSource?: (source: AiOverviewShellSourceKind) => void;
  onOverviewLoaded?: (overview: TrackingAiOverviewDto | null) => void;
  onChangeGoal?: (nextGoal: TrackingGoal) => Promise<void>;
  onLogActivity: (payload: {
    activityType: TrackingActivityType;
    content: string;
    autoAdvanceStage?: boolean;
  }) => Promise<void>;
}

function formatDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);
}

function getInitials(name: string | null): string {
  if (!name) return "SY";
  const parts = name.trim().split(/\s+/);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return name.slice(0, 2).toUpperCase();
}

function getBadgeStyle(type: TrackingActivityType): {
  label: string;
  bubbleCls: string;
  tagCls: string;
} {
  switch (type) {
    case "EMAIL_REPLY":
      return {
        label: "Customer Replied",
        bubbleCls: "bg-[#3A3B3C]",
        tagCls: "bg-[#C7F33C] text-black",
      };
    case "EMAIL_SENT":
      return {
        label: "Email Sent",
        bubbleCls: "bg-[#3A3B3C]",
        tagCls: "bg-sky-500/20 text-sky-300",
      };
    case "EMAIL_BOUNCED":
      return {
        label: "Bounced",
        bubbleCls: "bg-[#3A2326]",
        tagCls: "bg-rose-500/25 text-rose-300",
      };
    case "CATALOG_VIEWED":
      return {
        label: "Catalog Viewed",
        bubbleCls: "bg-[#2A331C]",
        tagCls: "bg-[#C7F33C] text-black",
      };
    case "CATALOG_LINK":
      return {
        label: "Catalog Link",
        bubbleCls: "bg-[#1C1C1D]",
        tagCls: "bg-[#3A3B3C] text-slate-300",
      };
    case "LINKEDIN_TOUCH":
      return {
        label: "LinkedIn",
        bubbleCls: "bg-[#3A3B3C]",
        tagCls: "bg-sky-500/20 text-sky-300",
      };
    case "VIDEO_CALL":
      return {
        label: "Video Call",
        bubbleCls: "bg-[#3A3B3C]",
        tagCls: "bg-violet-500/20 text-violet-300",
      };
    case "MEETING_VISIT":
      return {
        label: "Visit",
        bubbleCls: "bg-[#3A3B3C]",
        tagCls: "bg-amber-500/20 text-amber-300",
      };
    case "SAMPLE_SENT":
      return {
        label: "Sample",
        bubbleCls: "bg-[#3A3B3C]",
        tagCls: "bg-emerald-500/20 text-emerald-300",
      };
    case "STAGE_CHANGE":
    case "SYSTEM":
      return {
        label: type === "STAGE_CHANGE" ? "Stage" : "System",
        bubbleCls: "bg-[#1C1C1D]",
        tagCls: "bg-[#3A3B3C] text-slate-300",
      };
    default:
      return {
        label: type === "CALL_WHATSAPP" ? "Call / WA" : "Update",
        bubbleCls: "bg-[#3A3B3C]",
        tagCls: "bg-[#4E4F50] text-slate-200",
      };
  }
}

/**
 * Clean Activity feed matching /pipeline ActivityFeedTab.tsx:
 * scrollable timeline + single-input update dock (#tracking-panel-activity-dock).
 */
export const TrackingActivityTab = React.memo(function TrackingActivityTab({
  entityId,
  trackingStage,
  trackingGoal,
  hasUnreadReply,
  subTab,
  searchQuery,
  activities,
  isLoadingActivities,
  advisorTurnCount = 0,
  onOpenAdvisor,
  onSelectSource,
  onOverviewLoaded,
  onChangeGoal,
  onLogActivity,
}: TrackingActivityTabProps) {
  const [dockEl, setDockEl] = useState<HTMLElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [logContent, setLogContent] = useState("");
  const [isSubmittingLog, setIsSubmittingLog] = useState(false);

  useEffect(() => {
    queueMicrotask(() => {
      setDockEl(document.getElementById("tracking-panel-activity-dock"));
    });
  }, [subTab]);

  const filteredActivities = useMemo(() => {
    const byTab = activities.filter((a) => {
      const isSystem =
        a.activityType === "STAGE_CHANGE" ||
        a.activityType === "SYSTEM" ||
        a.activityType === "CATALOG_LINK";
      return subTab === "system" ? isSystem : !isSystem;
    });
    const q = searchQuery.trim().toLowerCase();
    if (!q) return byTab;
    return byTab.filter((a) =>
      `${a.content} ${a.emailSubject || ""} ${a.author?.name || ""} ${a.activityType}`
        .toLowerCase()
        .includes(q)
    );
  }, [activities, subTab, searchQuery]);

  const adjustHeight = (el: HTMLTextAreaElement | null) => {
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(Math.max(el.scrollHeight, 28), 110)}px`;
  };

  const handleSubmitLog = async () => {
    if (!logContent.trim() || isSubmittingLog) return;
    setIsSubmittingLog(true);
    try {
      await onLogActivity({
        activityType: "COMMENT",
        content: logContent.trim(),
        autoAdvanceStage: false,
      });
      setLogContent("");
      if (textareaRef.current) textareaRef.current.style.height = "auto";
    } finally {
      setIsSubmittingLog(false);
    }
  };

  const bottomComposerBar = (
    <div className="bg-[#252728] border-t border-[#1C1C1D] shrink-0 z-10 flex flex-col relative w-full p-2.5">
      <div className="flex items-end gap-1.5 bg-[#3A3B3C] px-2.5 py-1.5 border border-[#4E4F50] focus-within:border-[#C7F33C] rounded-xl transition-all w-full">
        <textarea
          ref={textareaRef}
          rows={1}
          value={logContent}
          onChange={(e) => {
            setLogContent(e.target.value);
            adjustHeight(e.target);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void handleSubmitLog();
            }
          }}
          placeholder="Write an update..."
          style={{ minHeight: "28px", maxHeight: "110px" }}
          className="flex-1 bg-transparent border-none text-white text-xs focus:outline-none placeholder:text-slate-400 min-w-0 resize-none overflow-y-auto leading-5 hide-scrollbar py-1"
        />

        {isSubmittingLog ? (
          <div className="w-7 h-7 flex items-center justify-center shrink-0 self-end">
            <Loader2 className="w-4 h-4 animate-spin text-[#C7F33C]" />
          </div>
        ) : (
          <button
            type="button"
            onClick={() => void handleSubmitLog()}
            disabled={!logContent.trim() || isSubmittingLog}
            className={`w-7 h-7 flex items-center justify-center shrink-0 rounded-full transition-colors cursor-pointer self-end ${
              !logContent.trim()
                ? "text-slate-500 opacity-40 cursor-not-allowed"
                : "text-[#C7F33C] hover:bg-black/20"
            }`}
            title="Post update (Enter)"
          >
            <Send className="w-4 h-4" />
          </button>
        )}
      </div>
    </div>
  );

  const latestHumanActivity = useMemo(
    () =>
      activities.find(
        (a) =>
          a.activityType !== "STAGE_CHANGE" && a.activityType !== "SYSTEM"
      ) ?? null,
    [activities]
  );

  return (
    <div className="flex flex-col flex-1 min-h-0">
      {subTab === "activity" && (
        <TrackingAiOverviewCard
          headless
          entityId={entityId}
          scope="activity"
          trackingStage={trackingStage}
          trackingGoal={trackingGoal}
          hasUnreadReply={hasUnreadReply}
          latestActivityId={latestHumanActivity?.id ?? null}
          activitiesCount={activities.length}
          advisorTurnCount={advisorTurnCount}
          onOpenAdvisor={onOpenAdvisor}
          onSelectSource={onSelectSource}
          onOverviewLoaded={onOverviewLoaded}
          onChangeGoal={onChangeGoal}
        />
      )}
      <ScrollableOverviewViewport
        scrollClassName="flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-4 py-4 hide-scrollbar"
        contentClassName="flex flex-col gap-4 min-w-0"
        initialScrollToBottom={false}
        contentLength={filteredActivities.length}
        warpBottomLabel="Jump to bottom"
        resetKey={`${entityId}:activity:${subTab}`}
      >
        {isLoadingActivities ? (
          <div className="flex flex-col gap-4 w-full">
            {[1, 2, 3].map((i) => (
              <div key={i} className="flex gap-3 animate-pulse">
                <div className="w-8 h-8 rounded-full bg-[#3A3B3C] shrink-0" />
                <div className="flex flex-col gap-2 flex-1">
                  <div className="w-3/4 h-14 bg-[#3A3B3C] rounded-2xl rounded-tl-sm" />
                  <div className="w-20 h-2.5 bg-[#3A3B3C] rounded-full ml-1" />
                </div>
              </div>
            ))}
          </div>
        ) : filteredActivities.length === 0 ? (
          <div className="text-center py-10 bg-[#3A3B3C]/60 rounded-2xl border border-[#4E4F50]/60">
            <p className="text-xs text-slate-300 font-medium">
              {searchQuery.trim()
                ? "No matching records."
                : subTab === "system"
                  ? "No system history yet."
                  : "No updates yet."}
            </p>
            <p className="text-xs text-slate-400 mt-1">
              {searchQuery.trim()
                ? "Try a different search keyword."
                : subTab === "system"
                  ? "Stage movements and system events will appear here."
                  : "Write an update below to log progress."}
            </p>
          </div>
        ) : (
          filteredActivities.map((act) => {
            const meta = getBadgeStyle(act.activityType);
            const isSystem =
              act.activityType === "STAGE_CHANGE" ||
              act.activityType === "SYSTEM";

            if (isSystem) {
              return (
                <div
                  key={act.id}
                  className="flex items-center gap-2 text-[11px] text-slate-400 px-1"
                >
                  <ArrowRightCircle className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                  <span className="truncate">{act.content}</span>
                  <span className="text-[10px] text-slate-500 ml-auto shrink-0 tabular-nums">
                    {formatDateTime(act.createdAt)}
                  </span>
                </div>
              );
            }

            const isLatestHuman =
              subTab === "activity" && act.id === latestHumanActivity?.id;

            return (
              <div key={act.id} className="flex gap-2.5 items-start">
                <span className="w-8 h-8 rounded-full bg-[#3A3B3C] text-[10px] font-bold text-slate-200 flex items-center justify-center shrink-0">
                  {getInitials(act.author?.name ?? null)}
                </span>
                <div className="flex-1 min-w-0">
                  <div
                    className={`rounded-2xl rounded-tl-sm px-3.5 py-2.5 space-y-1 ${meta.bubbleCls} ${
                      isLatestHuman ? "border border-[#C7F33C]" : ""
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="text-xs font-semibold text-slate-100 truncate">
                          {act.author?.name || "System"}
                        </span>
                        <span
                          className={`px-1.5 py-0.5 rounded-full text-[9px] font-bold shrink-0 ${meta.tagCls}`}
                        >
                          {meta.label}
                        </span>
                      </div>
                      {act.gmailThreadId && (
                        <span className="text-[9px] text-slate-400 shrink-0">
                          Gmail
                        </span>
                      )}
                    </div>

                    {act.emailSubject && (
                      <div className="text-[11px] font-semibold text-slate-200">
                        {act.emailSubject}
                      </div>
                    )}

                    <p className="text-xs text-slate-200 whitespace-pre-wrap leading-relaxed break-words">
                      {act.content}
                    </p>
                  </div>

                  <div className="mt-1 pl-2 text-[10px] text-slate-500 tabular-nums">
                    {formatDateTime(act.createdAt)}
                  </div>
                </div>
              </div>
            );
          })
        )}
      </ScrollableOverviewViewport>

      {subTab === "activity" &&
        (dockEl ? createPortal(bottomComposerBar, dockEl) : bottomComposerBar)}
    </div>
  );
});
