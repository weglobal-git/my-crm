"use client";

import React, { useMemo, useState } from "react";
import useSWR from "swr";
import { Trash2, Factory, Ship } from "lucide-react";
import { deleteDealProgressLog } from "@/lib/actions/progress-flow";
import { fetchDealProgressFlowGet } from "@/lib/pipeline-drawer-fetchers";
import { renderCommentText } from "@/components/ui/HighlightText";
import type { ProgressLogDTO } from "@/lib/progress/flow-types";
import { matchesSmartSearch, prepareSmartSearchQuery } from "@/lib/smart-search";

export interface DealProgressSystemTabProps {
  dealId: string;
  searchQuery?: string;
  isAdmin?: boolean;
  toast: (options: {
    title: string;
    description: string;
    type: "success" | "error" | "warning" | "info";
  }) => void;
}

function formatDateTime(date: Date | string) {
  const d = new Date(date);
  return new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Bangkok",
  }).format(d);
}

export function DealProgressSystemTab({
  dealId,
  searchQuery = "",
  isAdmin = false,
  toast,
}: DealProgressSystemTabProps) {
  const swrKey = dealId ? (["deal-progress-flow-logs", dealId] as const) : null;
  const { data, mutate, isLoading } = useSWR(
    swrKey,
    ([, id]) => fetchDealProgressFlowGet(id, { includeLogs: true }),
    { revalidateOnFocus: false, dedupingInterval: 5000 }
  );
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const logs: ProgressLogDTO[] = useMemo(() => {
    const flow = data?.flow;
    if (!flow) return [];

    // Use persisted DealProgressLog rows; if an older flow predates DealProgressLog,
    // synthesize baseline entries from startedAt + completed steps so history is never blank.
    let items: ProgressLogDTO[] = flow.logs || [];
    if (items.length === 0) {
      const synthetic: ProgressLogDTO[] = [];
      for (const step of flow.steps) {
        if (step.completedAt) {
          synthetic.push({
            id: `legacy-step-${step.id}`,
            flowId: flow.id,
            userId: step.completedById,
            userName: step.completedByName || "Team Member",
            userImage: null,
            userEmail: null,
            actorDeptGroup:
              step.code === "WAREHOUSE_PLAN" || step.code === "FACTORY_CONFIRM"
                ? "OPS"
                : "SALE",
            actionType: "STEP_COMPLETED",
            content: `Completed Step ${step.order}: ${step.title}.`,
            createdAt: step.completedAt,
          });
        }
      }
      synthetic.push({
        id: `legacy-start-${flow.id}`,
        flowId: flow.id,
        userId: flow.startedById,
        userName: flow.startedByName || "System",
        userImage: null,
        userEmail: null,
        actorDeptGroup: "SALE",
        actionType: "FLOW_STARTED",
        content: `Started production flow "${flow.templateName}".`,
        createdAt: flow.startedAt,
      });
      items = synthetic.sort(
        (a, b) =>
          new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      );
    }

    const prepared = prepareSmartSearchQuery(searchQuery);
    if (prepared.tokens.length === 0) return items;
    return items.filter((log) =>
      matchesSmartSearch([log.content, log.userName], prepared)
    );
  }, [data?.flow, searchQuery]);

  const handleDelete = async (logId: string) => {
    if (logId.startsWith("legacy-")) return;
    setDeletingId(logId);
    try {
      await deleteDealProgressLog(logId);
      void mutate(
        (prev) =>
          prev && prev.flow
            ? {
                ...prev,
                flow: {
                  ...prev.flow,
                  logs: prev.flow.logs.filter((l) => l.id !== logId),
                },
              }
            : prev,
        { revalidate: false }
      );
      toast({
        title: "Deleted",
        description: "Progress system log removed.",
        type: "success",
      });
    } catch (err) {
      toast({
        title: "Delete failed",
        description: err instanceof Error ? err.message : "Please try again.",
        type: "error",
      });
    } finally {
      setDeletingId(null);
    }
  };

  if (isLoading && !data) {
    return (
      <div className="flex flex-col gap-4 mt-4 w-full px-2">
        {[1, 2, 3].map((i) => (
          <div key={i} className="flex gap-3 animate-pulse">
            <div className="w-8 h-8 rounded-full bg-[#3A3B3C] shrink-0 mt-0.5" />
            <div className="flex flex-col gap-1.5 flex-1 mt-1">
              <div className="w-32 h-3 bg-[#3A3B3C] rounded-full" />
              <div className="w-full max-w-sm h-3 bg-[#3A3B3C] rounded-full" />
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (!data?.flow || logs.length === 0) {
    return (
      <div className="text-center py-10 mx-2 bg-[#3A3B3C] rounded-2xl border border-[#4E4F50]">
        <p className="text-xs text-slate-300 font-medium">
          {searchQuery.trim()
            ? "No progress system logs found."
            : "No progress system logs yet."}
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4 mt-2 px-2 pb-6">
      {logs.map((log) => {
        const isOps = log.actorDeptGroup === "OPS";
        const avatarSeed = log.userName || log.userEmail || log.userId || "System";
        const isLegacy = log.id.startsWith("legacy-");

        return (
          <div key={log.id} className="flex gap-3 group/sys">
            <div className="relative w-8 h-8 shrink-0 mt-0.5">
              <div className="w-8 h-8 rounded-full bg-[#3A3B3C] overflow-hidden flex items-center justify-center">
                {log.userId || log.userName ? (
                  <img
                    src={
                      log.userImage ||
                      `https://api.dicebear.com/7.x/notionists/svg?seed=${encodeURIComponent(
                        avatarSeed
                      )}`
                    }
                    alt={log.userName || "User"}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <span className="w-1.5 h-1.5 rounded-full bg-slate-500" />
                )}
              </div>
              <span
                className="absolute -bottom-1 -right-1 w-4 h-4 rounded-md bg-[#252728] border border-[#4E4F50] text-white flex items-center justify-center"
                title={isOps ? "Factory / Warehouse" : "Export / Sale"}
              >
                {isOps ? (
                  <Factory className="w-2.5 h-2.5" />
                ) : (
                  <Ship className="w-2.5 h-2.5" />
                )}
              </span>
            </div>

            <div className="flex flex-col flex-1 justify-center min-w-0">
              <span className="text-xs text-slate-500 mb-0.5 font-medium">
                <strong className="text-slate-100">
                  {log.userName || "System"}
                </strong>{" "}
                • {formatDateTime(log.createdAt)}
              </span>
              <p className="text-[13px] text-slate-300 font-medium italic whitespace-pre-wrap leading-relaxed break-words">
                {renderCommentText(log.content.trim(), searchQuery)}
              </p>
            </div>

            {isAdmin && !isLegacy && (
              <button
                type="button"
                disabled={deletingId === log.id}
                onClick={() => void handleDelete(log.id)}
                className="opacity-0 group-hover/sys:opacity-100 p-1.5 text-slate-400 hover:text-red-500 transition-colors shrink-0 self-start cursor-pointer"
                title="Delete Progress Log"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}
