"use client";

import React, { useState } from "react";
import dynamic from "next/dynamic";
import useSWR, { preload } from "swr";
import { GeminiIcon } from "@/components/ui/GeminiIcon";
import {
  fetchPipelineAiQueueDetailGet,
  fetchPipelineAiQueueGet,
} from "@/lib/pipeline-drawer-fetchers";
import { PIPELINE_CARD_COLORS } from "@/lib/pipeline/card-status-tokens";
import type { PipelineAiQueueResponseDTO } from "@/lib/pipeline/ai-queue/ai-queue-core";

const loadPipelineAiQueueDrawer = () =>
  import("./PipelineAiQueueDrawer").then((m) => m.PipelineAiQueueDrawer);

const PipelineAiQueueDrawer = dynamic(loadPipelineAiQueueDrawer, {
  ssr: false,
});

export interface PipelineAiQueueTriggerProps {
  className?: string;
}

export function PipelineAiQueueTrigger({
  className = "",
}: PipelineAiQueueTriggerProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [hasOpened, setHasOpened] = useState(false);

  const { data } = useSWR<PipelineAiQueueResponseDTO>(
    "pipeline-ai-queue",
    fetchPipelineAiQueueGet,
    {
      revalidateOnFocus: false,
      revalidateOnReconnect: false,
      dedupingInterval: 60_000,
    }
  );

  const actionCount = data?.actionRequiredCount ?? 0;
  const criticalCount = data?.criticalCount ?? 0;

  const handlePrefetch = () => {
    void loadPipelineAiQueueDrawer();
    void preload("pipeline-ai-queue", fetchPipelineAiQueueGet);
    void preload(["pipeline-ai-queue", "detail"], fetchPipelineAiQueueDetailGet);
  };

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setHasOpened(true);
          setIsOpen(true);
        }}
        onMouseEnter={handlePrefetch}
        onFocus={handlePrefetch}
        className={`h-8 px-3 rounded-full text-xs font-semibold flex items-center gap-1.5 border transition-colors cursor-pointer select-none tabular-nums shrink-0 ${
          criticalCount > 0
            ? PIPELINE_CARD_COLORS.ai.queueTriggerCritical
            : actionCount > 0
            ? PIPELINE_CARD_COLORS.ai.queueTriggerAction
            : "bg-[#252728] border-[#3A3B3C] text-slate-300 hover:text-slate-100 hover:bg-[#3A3B3C]"
        } ${className}`}
        title={`AI Action Queue: ${actionCount} action(s) needed across ${data?.totalTracked ?? 0} AI-tracked deals`}
      >
        <GeminiIcon
          className={`w-3.5 h-3.5 shrink-0 ${
            criticalCount > 0
              ? "text-[#FCA5A5]"
              : actionCount > 0
              ? "text-[#A78BFA]"
              : "text-slate-400"
          }`}
        />
        <span>AI Queue</span>
        {actionCount > 0 && (
          <span
            className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold leading-none ${
              criticalCount > 0
                ? PIPELINE_CARD_COLORS.ai.queueBadgeCritical
                : PIPELINE_CARD_COLORS.ai.queueBadgeAction
            }`}
          >
            {actionCount > 99 ? "99+" : actionCount}
          </span>
        )}
      </button>

      {hasOpened && (
        <PipelineAiQueueDrawer isOpen={isOpen} onClose={() => setIsOpen(false)} />
      )}
    </>
  );
}
