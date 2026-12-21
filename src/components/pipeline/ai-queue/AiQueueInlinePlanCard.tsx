"use client";

import React, { useState } from "react";
import { Check, Loader2, ThumbsUp, X } from "lucide-react";
import { useDialog } from "@/providers/DialogProvider";
import {
  approveDealAiActionPlan,
  cancelDealAiActionPlan,
  markAiAdviceHelpful,
} from "@/lib/actions/ai-agent";
import type {
  AgentActionPlanDTO,
  AgentStepDecisionInput,
  AiCancelReasonTag,
} from "@/lib/ai-agent/types";
import {
  AiQueuePlanStepRow,
  getPlanStepMeta,
  type PlanStepEditState,
} from "./AiQueuePlanStepRow";

interface AiQueueInlinePlanCardProps {
  plan: AgentActionPlanDTO;
  dealTopic?: string;
  companyHolidays?: ReadonlyArray<string>;
  ownerLeaveDates?: ReadonlyArray<string>;
  onResolved: (dealId: string) => void;
}

const DISMISS_REASONS: Array<{ tag: AiCancelReasonTag; label: string }> = [
  { tag: "UNNECESSARY_STEP", label: "Not needed" },
  { tag: "NOT_YET", label: "Not yet" },
  { tag: "WRONG_CARD", label: "Wrong card" },
  { tag: "WRONG_TONE", label: "Wrong tone" },
  { tag: "INACCURATE_FACT", label: "Inaccurate" },
];

export function AiQueueInlinePlanCard({
  plan,
  dealTopic,
  companyHolidays = [],
  ownerLeaveDates = [],
  onResolved,
}: AiQueueInlinePlanCardProps) {
  const { toast } = useDialog();
  const pendingSteps = plan.steps.filter((s) => s.status === "PENDING");
  const autoCompletedSteps = plan.steps.filter((s) => s.status === "APPROVED");

  const [deselectedIds, setDeselectedIds] = useState<Record<string, boolean>>({});
  const [editingStepId, setEditingStepId] = useState<string | null>(null);
  const [stepEdits, setStepEdits] = useState<Record<string, PlanStepEditState>>({});
  const [dirtyThaiStepIds, setDirtyThaiStepIds] = useState<Record<string, boolean>>({});
  const [showDismissReasons, setShowDismissReasons] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const selectedCount = pendingSteps.filter((s) => !deselectedIds[s.id]).length;
  const hasUnsyncedThai = pendingSteps.some(
    (s) => !deselectedIds[s.id] && Boolean(dirtyThaiStepIds[s.id])
  );
  const confidencePct =
    typeof plan.confidence === "number" ? Math.round(plan.confidence * 100) : null;
  const blockedDates = [...companyHolidays, ...ownerLeaveDates];

  const toggleStep = (stepId: string) => {
    setDeselectedIds((prev) => ({ ...prev, [stepId]: !prev[stepId] }));
  };

  const patchStepEdit = (stepId: string, patch: Partial<PlanStepEditState>) => {
    setStepEdits((prev) => ({
      ...prev,
      [stepId]: { ...(prev[stepId] ?? {}), ...patch },
    }));
  };

  const handleApproveSelected = async () => {
    if (isSubmitting || pendingSteps.length === 0) return;
    setIsSubmitting(true);
    try {
      let lineCopyText: string | null = null;
      const decisions: AgentStepDecisionInput[] = pendingSteps.map((step) => {
        const approved = !deselectedIds[step.id];
        const meta = getPlanStepMeta(step);
        const edit = stepEdits[step.id] ?? {};
        const finalText = (edit.value ?? meta.initialText).trim();
        const finalReason = (edit.reason ?? meta.initialReason).trim();
        const finalTo = (edit.emailTo ?? meta.initialEmailTo).trim();
        const finalSubject = (edit.emailSubject ?? meta.initialEmailSubject).trim();

        const payloadChanged =
          approved &&
          meta.fieldKey &&
          (finalText !== meta.initialText.trim() ||
            (meta.isDate && finalReason !== meta.initialReason.trim()) ||
            (meta.isEmail &&
              (finalTo !== meta.initialEmailTo.trim() ||
                finalSubject !== meta.initialEmailSubject.trim())));

        if (
          approved &&
          step.actionType === "SEND_EXTERNAL_REPLY" &&
          String(step.proposedPayload?.channel || "") === "LINE_GROUP" &&
          finalText
        ) {
          lineCopyText = finalText;
        }

        const nextPayload =
          payloadChanged && meta.fieldKey
            ? {
                ...step.proposedPayload,
                [meta.fieldKey]: finalText,
                ...(meta.isDate ? { reason: finalReason } : {}),
                ...(meta.isEmail ? { to: finalTo, subject: finalSubject } : {}),
              }
            : undefined;

        return {
          stepId: step.id,
          approved,
          ...(nextPayload ? { editedPayload: nextPayload } : {}),
        };
      });

      if (lineCopyText) {
        try {
          await navigator.clipboard.writeText(lineCopyText);
        } catch {
          // ignore clipboard error
        }
      }

      const res = await approveDealAiActionPlan({ planId: plan.id, decisions });
      if (!res.success) {
        toast({ title: "Approval failed", description: res.error, type: "error" });
        return;
      }

      const approvedNum = res.approvedCount ?? selectedCount;
      toast({
        title:
          approvedNum > 0
            ? `Approved ${approvedNum} step${approvedNum === 1 ? "" : "s"}`
            : "Plan cleared",
        description: lineCopyText
          ? "LINE draft copied to clipboard (never sent via LINE bot)."
          : undefined,
        type: "success",
      });
      onResolved(plan.opportunityId);
    } catch (err) {
      toast({
        title: "Approval failed",
        description: err instanceof Error ? err.message : "Unexpected error",
        type: "error",
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDismissPlan = async (reasonTag?: AiCancelReasonTag) => {
    if (isSubmitting) return;
    setIsSubmitting(true);
    try {
      const res = await cancelDealAiActionPlan({
        planId: plan.id,
        cancelReasonTag: reasonTag,
      });
      if (!res.success) {
        toast({ title: "Dismiss failed", description: res.error, type: "error" });
        return;
      }
      toast({ title: "Plan dismissed", type: "info" });
      onResolved(plan.opportunityId);
    } catch (err) {
      toast({
        title: "Dismiss failed",
        description: err instanceof Error ? err.message : "Unexpected error",
        type: "error",
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleAdviceHelpful = async () => {
    if (isSubmitting) return;
    setIsSubmitting(true);
    try {
      const res = await markAiAdviceHelpful(plan.id);
      if (!res.success) {
        toast({ title: "Action failed", description: res.error, type: "error" });
        return;
      }
      toast({ title: "Acknowledged", type: "success" });
      onResolved(plan.opportunityId);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="rounded-2xl bg-[#1C1C1D] border border-[#A78BFA]/35 overflow-hidden">
      {/* Plan Header */}
      <div className="px-3.5 py-2.5">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-[#A78BFA]">
              Suggested Plan
            </span>
            {confidencePct !== null && (
              <span className="text-[10px] text-slate-400 tabular-nums">
                · {confidencePct}% match
              </span>
            )}
          </div>
          <p className="text-xs font-medium text-slate-100 mt-0.5 leading-snug">
            {plan.summaryHeadline}
          </p>
        </div>
      </div>

      {/* Auto-completed Tier 1 steps (hairline rows, zero nested box) */}
      {autoCompletedSteps.length > 0 && (
        <div className="border-t border-[#3A3B3C]/60 divide-y divide-[#3A3B3C]/40">
          {autoCompletedSteps.map((step) => (
            <div
              key={step.id}
              className="flex items-center gap-2 px-3.5 py-2 text-[11px] text-slate-300"
            >
              <Check className="w-3.5 h-3.5 text-[#A78BFA] shrink-0" />
              <span className="font-medium text-[#DDD6FE]">Auto-logged</span>
              <span className="truncate text-slate-400">
                {String(step.proposedPayload?.summaryText || step.title)}
              </span>
            </div>
          ))}
        </div>
      )}

      {/* Pending Actionable Steps */}
      {pendingSteps.length > 0 && (
        <div className="border-t border-[#3A3B3C]/60 divide-y divide-[#3A3B3C]/50">
          {pendingSteps.map((step) => {
            const meta = getPlanStepMeta(step);
            return (
              <AiQueuePlanStepRow
                key={step.id}
                dealId={plan.opportunityId}
                dealTopic={dealTopic}
                step={step}
                meta={meta}
                checked={!deselectedIds[step.id]}
                isEditing={editingStepId === step.id}
                isSubmitting={isSubmitting}
                editState={stepEdits[step.id] ?? {}}
                blockedDates={blockedDates}
                onToggleChecked={() => toggleStep(step.id)}
                onToggleEdit={() =>
                  setEditingStepId(editingStepId === step.id ? null : step.id)
                }
                onPatchEdit={(patch) => patchStepEdit(step.id, patch)}
                onSyncDirtyChange={(dirty) =>
                  setDirtyThaiStepIds((prev) => ({ ...prev, [step.id]: dirty }))
                }
              />
            );
          })}
        </div>
      )}

      {/* Optional Human Advice (NO retired Save as To-Do button) */}
      {plan.humanAdvice && (
        <div className="border-t border-[#3A3B3C]/60 px-3.5 py-2.5 space-y-1.5">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-[#F3D06B]">
            Recommended Action
          </div>
          <p className="text-xs text-slate-200 leading-snug">
            {plan.humanAdvice.recommendedAction}
          </p>
          {plan.humanAdvice.contactRef && (
            <p className="text-[11px] text-slate-400">
              Contact: <span className="text-slate-200">{plan.humanAdvice.contactRef}</span>
            </p>
          )}
          {pendingSteps.length === 0 && (
            <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-[#3A3B3C]/40">
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => void handleDismissPlan("UNNECESSARY_STEP")}
                className="px-2.5 py-1 rounded-full text-[11px] text-slate-400 hover:text-slate-100 inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
              >
                <X className="w-3 h-3" />
                <span>Dismiss</span>
              </button>
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => void handleAdviceHelpful()}
                className="px-3 py-1 rounded-full bg-[#C7F33C] hover:bg-[#b5df32] text-black text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
              >
                <ThumbsUp className="w-3 h-3" />
                <span>Got it</span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* Action Footer */}
      {pendingSteps.length > 0 && (
        <div className="border-t border-[#3A3B3C]/60 px-3.5 py-2 space-y-2">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <button
              type="button"
              disabled={isSubmitting}
              onClick={() => setShowDismissReasons((v) => !v)}
              className="px-2.5 py-1.5 rounded-full text-[11px] font-medium text-slate-400 hover:text-slate-100 hover:bg-[#2C2E30] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
            >
              <X className="w-3 h-3" />
              <span>Dismiss</span>
            </button>

            <button
              type="button"
              disabled={isSubmitting || selectedCount === 0 || hasUnsyncedThai}
              onClick={() => void handleApproveSelected()}
              className="px-3.5 py-1.5 rounded-full bg-[#C7F33C] hover:bg-[#b5df32] text-black text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45"
            >
              {isSubmitting ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <Check className="w-3 h-3" />
              )}
              <span>
                Approve {selectedCount > 0 ? `(${selectedCount})` : ""}
              </span>
            </button>
          </div>

          {showDismissReasons && (
            <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-[#323438]">
              <span className="text-[10px] text-slate-400 mr-1">Reason:</span>
              {DISMISS_REASONS.map((r) => (
                <button
                  key={r.tag}
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => void handleDismissPlan(r.tag)}
                  className="px-2 py-0.5 rounded-full border border-[#4E4F50] hover:border-rose-400/60 hover:bg-rose-500/10 text-[10px] text-slate-300 hover:text-white cursor-pointer disabled:opacity-40"
                >
                  {r.label}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
