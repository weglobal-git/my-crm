"use client";

import React, { useState } from "react";
import { ArrowUpRight, Check, Loader2, X } from "lucide-react";
import {
  AiQueueChannelDraftBox,
  type ActiveChannelDraftState,
} from "@/components/pipeline/ai-queue/AiQueueChannelDraftBox";
import type { UnifiedGmailComposeExtras } from "@/components/ui/gmail/UnifiedGmailComposer";
import { AiQueueDueDateForm } from "@/components/pipeline/ai-queue/AiQueueDueDateForm";
import { AiQueueInlinePlanCard } from "@/components/pipeline/ai-queue/AiQueueInlinePlanCard";
import { useDialog } from "@/providers/DialogProvider";
import { addActivityLog, updateDueDateWithLog } from "@/lib/actions/opportunity";
import { askDealAiAdvisor, executeDealAiAdvisorAction } from "@/lib/actions/ai-agent";
import { parseDueDateString } from "@/lib/business-days";
import type { AgentActionPlanDTO } from "@/lib/ai-agent/types";
import type { AiDecisionOptionDTO } from "@/lib/pipeline/ai-queue/decision-options";

export interface AiQueueDecisionPanelProps {
  dealId: string;
  dealTopic: string;
  options: AiDecisionOptionDTO[];
  pendingPlan?: AgentActionPlanDTO | null;
  companyHolidays: ReadonlyArray<string>;
  ownerLeaveDates: ReadonlyArray<string>;
  otherInstruction: string;
  batchError: string | null | undefined;
  isPreparingBatch: boolean;
  onChangeOtherInstruction: (dealId: string, val: string) => void;
  onClearOtherInstruction: (dealId: string) => void;
  onSubmitOtherShortcut: () => void;
  onPlanResolved?: (dealId: string) => void;
  onOpenDealProgress?: () => void;
  onActionCompleted: (dealId: string) => void;
}

/**
 * Antigravity / Claude Code-style Structured Decision Panel:
 * - Uniform flat choices on every card (`1 Review AI Plan` when ready, followed by ranked closing/action choices + `Other...`)
 * - Inline Progressive Disclosure: clicking a choice expands ONLY its single flat composer directly below
 */
export function AiQueueDecisionPanel({
  dealId,
  dealTopic,
  options,
  pendingPlan,
  companyHolidays,
  ownerLeaveDates,
  otherInstruction,
  batchError,
  isPreparingBatch,
  onChangeOtherInstruction,
  onClearOtherInstruction,
  onSubmitOtherShortcut,
  onPlanResolved,
  onOpenDealProgress,
  onActionCompleted,
}: AiQueueDecisionPanelProps) {
  const { toast } = useDialog();
  const [selectedId, setSelectedId] = useState<string | null>(
    otherInstruction.trim() ? "other" : null
  );

  // SET_DUE_DATE local state
  const dueOption = options.find((o) => o.kind === "SET_DUE_DATE");
  const [dueDateIso, setDueDateIso] = useState<string>(
    dueOption?.dueDatePresets?.[0]?.dateIso ?? ""
  );
  const [dueReason, setDueReason] = useState<string>(dueOption?.defaultReason ?? "");

  // LOG_UPDATE local state
  const [logText, setLogText] = useState("");

  // REPLY_WHATSAPP / REPLY_GMAIL on-demand AI draft state
  const [draftState, setDraftState] = useState<ActiveChannelDraftState | null>(null);
  const [isDraftThaiDirty, setIsDraftThaiDirty] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const selectedOption = options.find((o) => o.id === selectedId) ?? null;

  const loadChannelDraft = async (opt: AiDecisionOptionDTO) => {
    const isGmail = opt.kind === "REPLY_GMAIL";
    setIsDraftThaiDirty(false);
    setDraftState({
      loading: true,
      error: null,
      advisorNote: null,
      draftText: "",
      draftTextTh: null,
      originalDraftText: "",
      emailTo: opt.gmailContext?.to ?? "",
      emailSubject: opt.gmailContext?.subject
        ? /^re:/i.test(opt.gmailContext.subject)
          ? opt.gmailContext.subject
          : `Re: ${opt.gmailContext.subject}`
        : `Re: ${dealTopic}`,
      emailSubjectTh: null,
      emailThreadId: opt.gmailContext?.threadId ?? null,
      emailMailboxSlot: opt.gmailContext?.mailboxSlot ?? "primary",
    });

    const question =
      opt.draftPromptHint?.trim() ||
      (isGmail
        ? "Read the full deal context and recent Gmail conversation for THIS deal specifically. If the latest email belongs to a different deal/product, warn me clearly in your reply instead of inventing a wrong reply. Otherwise draft a natural, human B2B email reply (no robotic AI phrasing, no em dashes, never sign as 'Export Team') ready to send or save to Gmail Drafts, and include literal Thai translation in draftTextTh and emailSubjectTh if written in English."
        : "Read the full deal context and recent WhatsApp conversation for THIS deal specifically. If the latest WhatsApp chat belongs to a different deal/product, warn me clearly in your reply instead of inventing a wrong reply. Otherwise draft a SHORT, natural WhatsApp chat message (2-3 casual polite sentences max, mirroring how our team actually texts — NEVER email format: NO 'Dear Mr.', NO 'Good day!', NO 'Best regards', NO 'Export Team'), and include literal Thai translation in draftTextTh if written in English.");

    try {
      const res = await askDealAiAdvisor({
        dealId,
        question,
        requestedActionType: "SEND_EXTERNAL_REPLY",
      });
      if (!res.success || !res.data) {
        setDraftState((p) => (p ? { ...p, loading: false, error: res.error || "Unable to draft reply." } : null));
        return;
      }
      const draft = res.data.draftAction;
      const body = (draft?.draftText || "").trim();
      setDraftState((prev) =>
        prev
          ? {
              ...prev,
              loading: false,
              error: null,
              advisorNote: (res.data?.replyText || "").trim() || null,
              draftText: body,
              draftTextTh: draft?.draftTextTh?.trim() || null,
              originalDraftText: body,
              emailTo: (draft?.emailTo || prev.emailTo || "").trim(),
              emailSubject: (draft?.emailSubject || prev.emailSubject || `Re: ${dealTopic}`).trim(),
              emailSubjectTh: draft?.emailSubjectTh?.trim() || null,
              emailThreadId: draft?.emailThreadId || prev.emailThreadId,
            }
          : null
      );
    } catch (err) {
      setDraftState((p) =>
        p ? { ...p, loading: false, error: err instanceof Error ? err.message : "Failed to draft reply." } : null
      );
    }
  };

  const handleSelectChoice = (choiceId: string) => {
    setIsDraftThaiDirty(false);
    const opt = options.find((o) => o.id === choiceId);
    if (opt?.kind === "OPEN_PROGRESS") {
      onOpenDealProgress?.();
      return;
    }
    if (selectedId === choiceId) {
      setSelectedId(null);
      return;
    }
    setSelectedId(choiceId);
    if (opt?.kind === "LOG_UPDATE" && !logText.trim() && opt.defaultReason) {
      setLogText(opt.defaultReason);
    }
    if (opt && (opt.kind === "REPLY_WHATSAPP" || opt.kind === "REPLY_GMAIL")) {
      void loadChannelDraft(opt);
    }
  };

  const handleConfirmDueDate = async () => {
    if (isSubmitting) return;
    const parsed = parseDueDateString(dueDateIso);
    const cleanReason = dueReason.trim();
    if (!parsed) {
      toast({ title: "Pick a valid future workday", type: "error" });
      return;
    }
    if (cleanReason.length < 10) {
      toast({
        title: "Add a short reason (at least 10 characters)",
        type: "error",
      });
      return;
    }
    setIsSubmitting(true);
    try {
      await updateDueDateWithLog(dealId, parsed, cleanReason);
      toast({ title: `Due Date set to ${dueDateIso}`, type: "success" });
      setSelectedId(null);
      onActionCompleted(dealId);
    } catch (err) {
      toast({
        title: "Could not set Due Date",
        description: err instanceof Error ? err.message : "Unexpected error",
        type: "error",
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleConfirmLogUpdate = async () => {
    if (isSubmitting) return;
    const clean = logText.trim();
    if (clean.length < 6) {
      toast({ title: "Write a brief update first", type: "error" });
      return;
    }
    setIsSubmitting(true);
    try {
      await addActivityLog(dealId, clean);
      toast({ title: "Update posted to Activity", type: "success" });
      setLogText("");
      setSelectedId(null);
      onActionCompleted(dealId);
    } catch (err) {
      toast({
        title: "Could not post update",
        description: err instanceof Error ? err.message : "Unexpected error",
        type: "error",
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleExecuteChannelReply = async (
    saveAsGmailDraft: boolean,
    extras?: UnifiedGmailComposeExtras
  ) => {
    if (isSubmitting || !selectedOption || !draftState) return;
    const cleanBody = draftState.draftText.trim();
    if (!cleanBody) {
      toast({ title: "Message cannot be empty", type: "error" });
      return;
    }
    const isGmail = selectedOption.kind === "REPLY_GMAIL";
    setIsSubmitting(true);
    try {
      const res = await executeDealAiAdvisorAction({
        dealId,
        actionType: "SEND_EXTERNAL_REPLY",
        draftText: cleanBody,
        originalDraftText: draftState.originalDraftText || cleanBody,
        channel: isGmail ? "EMAIL" : "WHATSAPP_COEX",
        emailTo: isGmail ? draftState.emailTo.trim() : null,
        emailBcc: isGmail ? extras?.bcc || null : null,
        emailSubject: isGmail ? draftState.emailSubject.trim() : null,
        emailThreadId: isGmail ? draftState.emailThreadId : null,
        emailMailboxSlot: isGmail ? draftState.emailMailboxSlot : null,
        emailSenderMode: isGmail ? extras?.senderMode ?? null : null,
        signatureHtml: isGmail ? extras?.signatureHtml ?? null : null,
        signatureText: isGmail ? extras?.signatureText ?? null : null,
        attachments: isGmail ? extras?.attachments ?? null : null,
        saveAsGmailDraft: isGmail ? saveAsGmailDraft : false,
      });
      if (!res.success) {
        toast({ title: "Action failed", description: res.error, type: "error" });
        return;
      }
      toast({ title: res.deliveryNote || "Done", type: "success" });
      setSelectedId(null);
      setDraftState(null);
      onActionCompleted(dealId);
    } catch (err) {
      toast({
        title: "Action failed",
        description: err instanceof Error ? err.message : "Unexpected error",
        type: "error",
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const hasPendingPlan = Boolean(pendingPlan);
  const planOffset = hasPendingPlan ? 1 : 0;
  const planStepCount = pendingPlan?.steps.filter((s) => s.status === "PENDING").length ?? 0;

  return (
    <div className="space-y-2.5">
      {/* Flat Hairline Choice Rows directly on #252728 canvas (Zero Outer Box) */}
      <div className="border-t border-[#3A3B3C]/50 divide-y divide-[#3A3B3C]/45">
        {pendingPlan && (
          <button
            type="button"
            disabled={isSubmitting}
            onClick={() => handleSelectChoice("pending-plan")}
            className={`w-full py-2 px-1.5 text-left flex items-start gap-2.5 transition-colors cursor-pointer ${
              selectedId === "pending-plan" ? "bg-[#303235]/55" : "hover:bg-[#303235]/30"
            }`}
          >
            <span
              className={`w-4 h-4 mt-0.5 rounded text-[10px] font-bold flex items-center justify-center shrink-0 tabular-nums ${
                selectedId === "pending-plan" ? "bg-[#C7F33C] text-black" : "bg-[#A78BFA]/20 text-[#DDD6FE]"
              }`}
            >
              1
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className={`text-xs font-medium ${selectedId === "pending-plan" ? "text-[#C7F33C]" : "text-slate-100"}`}>
                  Review AI Plan
                </span>
                <span className="px-1.5 py-0.5 rounded-full bg-[#A78BFA]/15 text-[#DDD6FE] text-[10px] font-semibold leading-none">
                  {planStepCount > 0 ? `${planStepCount} ready` : "Ready"}
                </span>
              </div>
              {pendingPlan.summaryHeadline && (
                <div className="text-[11px] text-slate-400 mt-0.5 truncate">{pendingPlan.summaryHeadline}</div>
              )}
            </div>
          </button>
        )}

        {options.map((opt, idx) => {
          const active = selectedId === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              disabled={isSubmitting}
              onClick={() => handleSelectChoice(opt.id)}
              className={`w-full py-2 px-1.5 text-left flex items-start gap-2.5 transition-colors cursor-pointer ${
                active ? "bg-[#303235]/55" : "hover:bg-[#303235]/30"
              }`}
            >
              <span
                className={`w-4 h-4 mt-0.5 rounded text-[10px] font-bold flex items-center justify-center shrink-0 tabular-nums ${
                  active ? "bg-[#C7F33C] text-black" : "bg-[#303235] text-slate-300"
                }`}
              >
                {idx + 1 + planOffset}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className={`text-xs font-medium inline-flex items-center gap-1 ${active ? "text-[#C7F33C]" : "text-slate-100"}`}>
                    <span>{opt.label}</span>
                    {opt.kind === "OPEN_PROGRESS" && (
                      <ArrowUpRight className="w-3 h-3 text-slate-400 shrink-0" />
                    )}
                  </span>
                  {opt.recommended && !hasPendingPlan && (
                    <span className="px-1.5 py-0.5 rounded-full bg-[#C7F33C]/12 text-[#C7F33C] text-[10px] font-semibold leading-none">
                      Recommended
                    </span>
                  )}
                </div>
                {(opt.evidenceHint || opt.sharedWarning) && (
                  <div className="text-[11px] text-slate-400 mt-0.5 truncate">
                    {opt.evidenceHint}
                    {opt.sharedWarning && (
                      <span className="text-[#F3D06B]">
                        {opt.evidenceHint ? " · " : ""}
                        {opt.sharedWarning}
                      </span>
                    )}
                  </div>
                )}
              </div>
            </button>
          );
        })}

        {/* Last Choice: Progressive Disclosure "Other..." */}
        <button
          type="button"
          disabled={isSubmitting}
          onClick={() => handleSelectChoice("other")}
          className={`w-full py-2 px-1.5 text-left flex items-center gap-2.5 transition-colors cursor-pointer ${
            selectedId === "other" ? "bg-[#303235]/55" : "hover:bg-[#303235]/30"
          }`}
        >
          <span
            className={`w-4 h-4 rounded text-[10px] font-bold flex items-center justify-center shrink-0 tabular-nums ${
              selectedId === "other" || otherInstruction.trim()
                ? "bg-[#C7F33C] text-black"
                : "bg-[#303235] text-slate-400"
            }`}
          >
            {options.length + 1 + planOffset}
          </span>
          <span
            className={`text-xs ${
              selectedId === "other" || otherInstruction.trim()
                ? "text-[#C7F33C] font-medium"
                : "text-slate-400"
            }`}
          >
            {otherInstruction.trim() ? `Other: ${otherInstruction.trim()}` : "Other..."}
          </span>
        </button>
      </div>

      {/* Inline Expanded Micro-Form for the Active Choice */}
      {selectedId === "pending-plan" && pendingPlan && (
        <AiQueueInlinePlanCard
          key={pendingPlan.id}
          plan={pendingPlan}
          dealTopic={dealTopic}
          companyHolidays={companyHolidays}
          ownerLeaveDates={ownerLeaveDates}
          onResolved={(resolvedDealId) => {
            setSelectedId(null);
            onPlanResolved?.(resolvedDealId);
          }}
        />
      )}
      {selectedOption?.kind === "SET_DUE_DATE" && (
        <AiQueueDueDateForm
          dueDateIso={dueDateIso}
          onChangeDueDateIso={setDueDateIso}
          dueReason={dueReason}
          onChangeDueReason={setDueReason}
          presets={selectedOption.dueDatePresets ?? []}
          blockedDates={[...companyHolidays, ...ownerLeaveDates]}
          isSubmitting={isSubmitting}
          onCancel={() => setSelectedId(null)}
          onConfirm={() => void handleConfirmDueDate()}
        />
      )}

      {selectedOption?.kind === "LOG_UPDATE" && (
        <div className="rounded-2xl bg-[#1C1C1D] border border-[#3A3B3C] overflow-hidden">
          <textarea
            rows={3}
            value={logText}
            onChange={(e) => setLogText(e.target.value)}
            placeholder="Write what happened (LINE chat, call, or latest progress)..."
            className="w-full block bg-transparent px-3.5 py-3 text-xs text-slate-100 placeholder:text-slate-500 leading-relaxed outline-none resize-y"
          />
          <div className="border-t border-[#3A3B3C]/60 px-3.5 py-2 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setSelectedId(null)}
              className="px-2.5 py-1 rounded-full text-[11px] text-slate-400 hover:text-slate-100 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={isSubmitting || logText.trim().length < 6}
              onClick={() => void handleConfirmLogUpdate()}
              className="h-7 px-3.5 rounded-full bg-[#C7F33C] hover:bg-[#b5df32] text-black text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-45"
            >
              {isSubmitting ? <Loader2 className="w-3 h-3 animate-spin" /> : <Check className="w-3 h-3" />}
              <span>Post Update</span>
            </button>
          </div>
        </div>
      )}

      {(selectedOption?.kind === "REPLY_WHATSAPP" ||
        selectedOption?.kind === "REPLY_GMAIL") &&
        draftState && (
          <AiQueueChannelDraftBox
            dealId={dealId}
            dealTopic={dealTopic}
            isGmail={selectedOption.kind === "REPLY_GMAIL"}
            draftState={draftState}
            isDraftThaiDirty={isDraftThaiDirty}
            isSubmitting={isSubmitting}
            onPatchDraft={(patch) =>
              setDraftState((p) => (p ? { ...p, ...patch } : p))
            }
            onSyncDirtyChange={setIsDraftThaiDirty}
            onCancel={() => {
              setIsDraftThaiDirty(false);
              setSelectedId(null);
            }}
            onExecute={(saveAsGmailDraft) =>
              void handleExecuteChannelReply(saveAsGmailDraft)
            }
          />
        )}

      {selectedId === "other" && (
        <div className="space-y-1">
          <div className="relative">
            <input
              type="text"
              disabled={isPreparingBatch}
              value={otherInstruction}
              onChange={(e) => onChangeOtherInstruction(dealId, e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                  e.preventDefault();
                  onSubmitOtherShortcut();
                }
              }}
              placeholder="Tell AI what to do on this card..."
              className="w-full h-9 rounded-lg bg-[#2C2E30] border border-[#3A3B3C]/80 focus:border-[#C7F33C] px-3 pr-7 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none disabled:opacity-50"
            />
            {otherInstruction && (
              <button
                type="button"
                aria-label="Clear instruction"
                onClick={() => onClearOtherInstruction(dealId)}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-200 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          {batchError && <p className="text-[11px] text-rose-400">{batchError}</p>}
        </div>
      )}
    </div>
  );
}
