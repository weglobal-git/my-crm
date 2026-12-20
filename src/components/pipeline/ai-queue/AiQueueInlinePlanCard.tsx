"use client";

import React, { useState } from "react";
import {
  Check,
  CheckSquare,
  Edit3,
  Languages,
  Loader2,
  Mail,
  MessageSquare,
  Square,
  ThumbsUp,
  X,
} from "lucide-react";
import { BilingualDraftEditor } from "@/components/pipeline/BilingualDraftEditor";
import {
  normalizeMultilineDraftText,
  shouldShowBilingualHelper,
} from "@/lib/ai-agent/bilingual-draft-core";
import { useDialog } from "@/providers/DialogProvider";
import {
  approveDealAiActionPlan,
  cancelDealAiActionPlan,
  markAiAdviceHelpful,
  saveAiAdviceAsTodo,
} from "@/lib/actions/ai-agent";
import type {
  AgentActionPlanDTO,
  AgentActionStepDTO,
  AgentStepDecisionInput,
  AiCancelReasonTag,
} from "@/lib/ai-agent/types";

interface AiQueueInlinePlanCardProps {
  plan: AgentActionPlanDTO;
  onResolved: (dealId: string) => void;
}

const DISMISS_REASONS: Array<{ tag: AiCancelReasonTag; label: string }> = [
  { tag: "UNNECESSARY_STEP", label: "Not needed" },
  { tag: "NOT_YET", label: "Not yet" },
  { tag: "WRONG_CARD", label: "Wrong card" },
  { tag: "WRONG_TONE", label: "Wrong tone" },
  { tag: "INACCURATE_FACT", label: "Inaccurate" },
];

function getStepMeta(step: AgentActionStepDTO): {
  badge: string;
  helper: string | null;
  fieldKey: string | null;
  initialText: string;
  isDate: boolean;
} {
  const payload = step.proposedPayload || {};
  switch (step.actionType) {
    case "LOG_ACTIVITY":
      return {
        badge: "Log Activity",
        helper: null,
        fieldKey: "summaryText",
        initialText: String(payload.summaryText || ""),
        isDate: false,
      };
    case "SET_DUE_DATE":
      return {
        badge: "Set Due Date",
        helper: payload.reason ? String(payload.reason) : null,
        fieldKey: "dueDateIso",
        initialText: String(payload.dueDateIso || ""),
        isDate: true,
      };
    case "CREATE_TODO":
      return {
        badge: "Add To-Do",
        helper: null,
        fieldKey: "content",
        initialText: String(payload.content || ""),
        isDate: false,
      };
    case "MOVE_STAGE":
      return {
        badge: "Move Stage",
        helper: payload.reason ? String(payload.reason) : null,
        fieldKey: null,
        initialText: String(payload.targetStageName || step.title),
        isDate: false,
      };
    case "DRAFT_QUOTATION":
      return {
        badge: "Quote Draft",
        helper: null,
        fieldKey: "rawOrderText",
        initialText: String(payload.rawOrderText || ""),
        isDate: false,
      };
    case "SEND_EXTERNAL_REPLY": {
      const channel = String(payload.channel || "LINE_GROUP");
      if (channel === "EMAIL_DRAFT" || channel === "EMAIL") {
        const to = String(payload.to || "");
        const subj = String(payload.subject || "");
        return {
          badge: "Gmail Draft",
          helper: to
            ? `Saves to Gmail Drafts (${to}${subj ? ` · ${subj}` : ""}) — does not send`
            : "Saves to Gmail Drafts — does not send",
          fieldKey: "replyText",
          initialText: String(payload.replyText || ""),
          isDate: false,
        };
      }
      if (channel === "WHATSAPP_COEX") {
        return {
          badge: "WhatsApp Reply",
          helper: "Sends to customer on WhatsApp when approved",
          fieldKey: "replyText",
          initialText: String(payload.replyText || ""),
          isDate: false,
        };
      }
      return {
        badge: "LINE Draft",
        helper: "Copies text to clipboard on approval (read-only LINE)",
        fieldKey: "replyText",
        initialText: String(payload.replyText || ""),
        isDate: false,
      };
    }
    default:
      return {
        badge: step.title,
        helper: null,
        fieldKey: null,
        initialText: step.title,
        isDate: false,
      };
  }
}

export function AiQueueInlinePlanCard({
  plan,
  onResolved,
}: AiQueueInlinePlanCardProps) {
  const { toast } = useDialog();
  const pendingSteps = plan.steps.filter((s) => s.status === "PENDING");
  const autoCompletedSteps = plan.steps.filter((s) => s.status === "APPROVED");

  const [deselectedIds, setDeselectedIds] = useState<Record<string, boolean>>({});
  const [editingStepId, setEditingStepId] = useState<string | null>(null);
  const [editedValues, setEditedValues] = useState<Record<string, string>>({});
  const [editedThaiValues, setEditedThaiValues] = useState<Record<string, string | null>>({});
  const [dirtyThaiStepIds, setDirtyThaiStepIds] = useState<Record<string, boolean>>({});
  const [showDismissReasons, setShowDismissReasons] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const selectedCount = pendingSteps.filter((s) => !deselectedIds[s.id]).length;
  const hasUnsyncedThai = pendingSteps.some(
    (s) => !deselectedIds[s.id] && Boolean(dirtyThaiStepIds[s.id])
  );
  const confidencePct =
    typeof plan.confidence === "number" ? Math.round(plan.confidence * 100) : null;

  const toggleStep = (stepId: string) => {
    setDeselectedIds((prev) => ({ ...prev, [stepId]: !prev[stepId] }));
  };

  const handleApproveSelected = async () => {
    if (isSubmitting || pendingSteps.length === 0) return;
    setIsSubmitting(true);
    try {
      let lineCopyText: string | null = null;
      const decisions: AgentStepDecisionInput[] = pendingSteps.map((step) => {
        const approved = !deselectedIds[step.id];
        const meta = getStepMeta(step);
        const editedRaw = editedValues[step.id];
        const hasEdit =
          approved &&
          meta.fieldKey &&
          editedRaw !== undefined &&
          editedRaw.trim() !== meta.initialText.trim();
        const finalText = (editedRaw ?? meta.initialText).trim();

        if (
          approved &&
          step.actionType === "SEND_EXTERNAL_REPLY" &&
          String(step.proposedPayload?.channel || "") === "LINE_GROUP" &&
          finalText
        ) {
          lineCopyText = finalText;
        }

        return {
          stepId: step.id,
          approved,
          ...(hasEdit && meta.fieldKey
            ? { editedPayload: { ...step.proposedPayload, [meta.fieldKey]: finalText } }
            : {}),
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
        description: lineCopyText ? "LINE reply copied to clipboard." : undefined,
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

  const handleSaveAdviceTodo = async () => {
    if (isSubmitting) return;
    setIsSubmitting(true);
    try {
      const res = await saveAiAdviceAsTodo(plan.id);
      if (!res.success) {
        toast({ title: "Could not save To-Do", description: res.error, type: "error" });
        return;
      }
      toast({ title: "Saved advice to To-Do", type: "success" });
      onResolved(plan.opportunityId);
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
      toast({ title: "Marked advice as helpful", type: "success" });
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

      {/* Pending Actionable Steps (hairline list directly inside unified plan card) */}
      {pendingSteps.length > 0 && (
        <div className="border-t border-[#3A3B3C]/60 divide-y divide-[#3A3B3C]/50">
          {pendingSteps.map((step) => {
            const meta = getStepMeta(step);
            const checked = !deselectedIds[step.id];
            const isEditing = editingStepId === step.id;
            const currentVal = editedValues[step.id] ?? meta.initialText;
            const isEmailStep =
              step.actionType === "SEND_EXTERNAL_REPLY" &&
              (String(step.proposedPayload?.channel || "") === "EMAIL_DRAFT" ||
                String(step.proposedPayload?.channel || "") === "EMAIL");

            return (
              <div
                key={step.id}
                className={`px-3.5 py-2.5 transition-opacity ${
                  checked ? "" : "opacity-55"
                }`}
              >
                <div className="flex items-start gap-2">
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={() => toggleStep(step.id)}
                    aria-label={checked ? "Uncheck step" : "Check step"}
                    className="mt-0.5 text-slate-300 hover:text-[#C7F33C] cursor-pointer shrink-0"
                  >
                    {checked ? (
                      <CheckSquare className="w-3.5 h-3.5 text-[#C7F33C]" />
                    ) : (
                      <Square className="w-3.5 h-3.5 text-slate-500" />
                    )}
                  </button>

                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-slate-200">
                        {isEmailStep ? (
                          <Mail className="w-3 h-3 text-[#C7F33C]" />
                        ) : step.actionType === "SEND_EXTERNAL_REPLY" ? (
                          <MessageSquare className="w-3 h-3 text-emerald-400" />
                        ) : null}
                        <span>{meta.badge}</span>
                      </span>
                      {meta.fieldKey && (
                        <button
                          type="button"
                          disabled={isSubmitting}
                          onClick={() =>
                            setEditingStepId(isEditing ? null : step.id)
                          }
                          className="text-[10px] text-slate-400 hover:text-slate-100 inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Edit3 className="w-2.5 h-2.5" />
                          <span>{isEditing ? "Done" : "Edit"}</span>
                        </button>
                      )}
                    </div>

                    {meta.helper && (
                      <p className="text-[10px] text-slate-400 leading-snug">
                        {meta.helper}
                      </p>
                    )}

                    {isEditing && meta.fieldKey ? (
                      meta.isDate ? (
                        <input
                          type="date"
                          value={currentVal}
                          onChange={(e) =>
                            setEditedValues((prev) => ({
                              ...prev,
                              [step.id]: e.target.value,
                            }))
                          }
                          className="w-full rounded-md bg-[#1C1D1F] border border-[#4E4F50] focus:border-[#C7F33C] px-2 py-1 text-xs text-slate-100 focus:outline-none"
                        />
                      ) : step.actionType === "SEND_EXTERNAL_REPLY" ? (
                        <BilingualDraftEditor
                          dealId={plan.opportunityId}
                          channel={
                            isEmailStep
                              ? "EMAIL"
                              : String(step.proposedPayload?.channel || "") === "WHATSAPP_COEX"
                                ? "WHATSAPP_COEX"
                                : "LINE_GROUP"
                          }
                          draftText={currentVal}
                          onChangeDraftText={(val) =>
                            setEditedValues((prev) => ({ ...prev, [step.id]: val }))
                          }
                          draftTextTh={
                            step.id in editedThaiValues
                              ? editedThaiValues[step.id]
                              : typeof step.proposedPayload?.replyTextTh === "string"
                                ? step.proposedPayload.replyTextTh
                                : null
                          }
                          onChangeDraftTextTh={(val) =>
                            setEditedThaiValues((prev) => ({ ...prev, [step.id]: val }))
                          }
                          emailSubject={
                            isEmailStep && typeof step.proposedPayload?.subject === "string"
                              ? step.proposedPayload.subject
                              : null
                          }
                          rows={4}
                          disabled={isSubmitting}
                          onSyncDirtyChange={(dirty) =>
                            setDirtyThaiStepIds((prev) => ({ ...prev, [step.id]: dirty }))
                          }
                        />
                      ) : (
                        <textarea
                          rows={3}
                          value={currentVal}
                          onChange={(e) =>
                            setEditedValues((prev) => ({
                              ...prev,
                              [step.id]: e.target.value,
                            }))
                          }
                          className="w-full rounded-md bg-[#1C1D1F] border border-[#4E4F50] focus:border-[#C7F33C] px-2 py-1.5 text-xs text-slate-100 leading-relaxed focus:outline-none resize-y"
                        />
                      )
                    ) : (
                      <div className="space-y-1.5">
                        <p className="text-xs text-slate-200 whitespace-pre-wrap line-clamp-3 leading-relaxed">
                          {currentVal}
                        </p>
                        {step.actionType === "SEND_EXTERNAL_REPLY" &&
                          shouldShowBilingualHelper(
                            currentVal,
                            step.id in editedThaiValues
                              ? editedThaiValues[step.id]
                              : typeof step.proposedPayload?.replyTextTh === "string"
                                ? step.proposedPayload.replyTextTh
                                : null
                          ) && (
                            <div className="pt-1.5 mt-1.5 border-t border-[#3A3B3C]/50 flex items-start gap-1.5">
                              <Languages className="w-3 h-3 text-[#A78BFA] shrink-0 mt-0.5" />
                              <span className="text-[11px] text-slate-300 leading-relaxed whitespace-pre-wrap">
                                {normalizeMultilineDraftText(
                                  step.id in editedThaiValues
                                    ? editedThaiValues[step.id]
                                    : typeof step.proposedPayload?.replyTextTh === "string"
                                      ? step.proposedPayload.replyTextTh
                                      : null,
                                  { isEmail: isEmailStep }
                                ) || "Click Edit to translate or rewrite in Thai."}
                              </span>
                            </div>
                          )}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Optional Human Advice */}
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
            <div className="flex items-center gap-1.5 pt-1">
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => void handleSaveAdviceTodo()}
                className="px-2.5 py-1 rounded-full bg-[#C7F33C] hover:bg-[#b5df32] text-black text-[11px] font-semibold cursor-pointer disabled:opacity-50"
              >
                Save as To-Do
              </button>
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => void handleAdviceHelpful()}
                className="px-2.5 py-1 rounded-full border border-[#4E4F50] hover:bg-[#3A3B3C] text-slate-200 text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
              >
                <ThumbsUp className="w-3 h-3" />
                <span>Helpful</span>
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
