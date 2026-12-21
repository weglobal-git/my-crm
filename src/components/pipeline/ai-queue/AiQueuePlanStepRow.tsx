"use client";

import React from "react";
import { Edit3, Languages, Mail, MessageSquare } from "lucide-react";
import { CalendarDatePicker } from "@/components/ui/CalendarDatePicker";
import { RoundCheckbox } from "@/components/ui/FormControls";
import { BilingualDraftEditor } from "@/components/pipeline/BilingualDraftEditor";
import { UnifiedGmailComposer } from "@/components/ui/gmail/UnifiedGmailComposer";
import { draftAccountGmailWithAiAction } from "@/lib/actions/account-gmail";
import { createDealEmailBilingualHandlers } from "@/lib/gmail/unified-gmail-bilingual-client";
import {
  normalizeMultilineDraftText,
  shouldShowBilingualHelper,
} from "@/lib/ai-agent/bilingual-draft-core";
import {
  formatBangkokDueDateDisplay,
  parseDueDateString,
} from "@/lib/business-days";
import { buildWorkingDayDueDatePresets } from "@/lib/pipeline/ai-queue/decision-options";
import type { AgentActionStepDTO } from "@/lib/ai-agent/types";

export interface PlanStepMeta {
  badge: string;
  helper: string | null;
  fieldKey: string | null;
  initialText: string;
  isDate: boolean;
  isEmail: boolean;
  channel: "EMAIL" | "WHATSAPP_COEX" | "LINE_GROUP";
  initialReason: string;
  initialEmailTo: string;
  initialEmailSubject: string;
  initialThaiText: string | null;
}

export function getPlanStepMeta(step: AgentActionStepDTO): PlanStepMeta {
  const payload = step.proposedPayload || {};
  const base = {
    isDate: false,
    isEmail: false,
    channel: "LINE_GROUP" as const,
    initialReason: "",
    initialEmailTo: "",
    initialEmailSubject: "",
    initialThaiText: null as string | null,
  };

  switch (step.actionType) {
    case "LOG_ACTIVITY":
      return {
        ...base,
        badge: "Log Activity",
        helper: null,
        fieldKey: "summaryText",
        initialText: String(payload.summaryText || ""),
      };
    case "SET_DUE_DATE":
      return {
        ...base,
        badge: "Set Due Date",
        helper: payload.reason ? String(payload.reason) : null,
        fieldKey: "dueDateIso",
        initialText: String(payload.dueDateIso || ""),
        initialReason: String(payload.reason || ""),
        isDate: true,
      };
    case "MOVE_STAGE":
      return {
        ...base,
        badge: "Move Stage",
        helper: payload.reason ? String(payload.reason) : null,
        fieldKey: null,
        initialText: String(payload.targetStageName || step.title),
      };
    case "DRAFT_QUOTATION":
      return {
        ...base,
        badge: "Quote Draft",
        helper: null,
        fieldKey: "rawOrderText",
        initialText: String(payload.rawOrderText || ""),
      };
    case "SEND_EXTERNAL_REPLY": {
      const ch = String(payload.channel || "LINE_GROUP");
      const rawThai =
        typeof payload.replyTextTh === "string" && payload.replyTextTh.trim()
          ? payload.replyTextTh.trim()
          : null;
      if (ch === "EMAIL_DRAFT" || ch === "EMAIL") {
        const to = String(payload.to || "");
        const subj = String(payload.subject || "");
        return {
          ...base,
          badge: "Gmail Draft (Does Not Send)",
          helper: to
            ? `Saves to Gmail Drafts (${to}${subj ? ` · ${subj}` : ""}) — never sends email`
            : "Saves to Gmail Drafts — never sends email",
          fieldKey: "replyText",
          initialText: String(payload.replyText || ""),
          isEmail: true,
          channel: "EMAIL",
          initialEmailTo: to,
          initialEmailSubject: subj,
          initialThaiText: rawThai,
        };
      }
      if (ch === "WHATSAPP_COEX") {
        return {
          ...base,
          badge: "WhatsApp Reply",
          helper: "Sends to customer on WhatsApp when approved",
          fieldKey: "replyText",
          initialText: String(payload.replyText || ""),
          channel: "WHATSAPP_COEX",
          initialThaiText: rawThai,
        };
      }
      return {
        ...base,
        badge: "LINE Draft (Copy Only)",
        helper: "Copies text to clipboard on Approve — never sends via LINE bot",
        fieldKey: "replyText",
        initialText: String(payload.replyText || ""),
        channel: "LINE_GROUP",
        initialThaiText: rawThai,
      };
    }
    default:
      return {
        ...base,
        badge: step.title,
        helper: null,
        fieldKey: null,
        initialText: step.title,
      };
  }
}

export interface PlanStepEditState {
  value?: string;
  reason?: string;
  emailTo?: string;
  emailSubject?: string;
  thaiText?: string | null;
  emailSubjectTh?: string | null;
}

export interface AiQueuePlanStepRowProps {
  dealId: string;
  dealTopic?: string;
  step: AgentActionStepDTO;
  meta: PlanStepMeta;
  checked: boolean;
  isEditing: boolean;
  isSubmitting: boolean;
  editState: PlanStepEditState;
  blockedDates: ReadonlyArray<string>;
  onToggleChecked: () => void;
  onToggleEdit: () => void;
  onPatchEdit: (patch: Partial<PlanStepEditState>) => void;
  onSyncDirtyChange: (dirty: boolean) => void;
}

/**
 * Single hairline step row inside Suggested Plan using canonical CRM controls:
 * - RoundCheckbox (no square Lucide checkboxes)
 * - CalendarDatePicker with holiday/leave blocking (no native <input type="date">)
 * - Unified flat BilingualDraftEditor for Email / WhatsApp / LINE (no truncated previews)
 */
export function AiQueuePlanStepRow({
  dealId,
  dealTopic,
  step,
  meta,
  checked,
  isEditing,
  isSubmitting,
  editState,
  blockedDates,
  onToggleChecked,
  onToggleEdit,
  onPatchEdit,
  onSyncDirtyChange,
}: AiQueuePlanStepRowProps) {
  const currentVal = editState.value ?? meta.initialText;
  const currentReason = editState.reason ?? meta.initialReason;
  const currentTo = editState.emailTo ?? meta.initialEmailTo;
  const currentSubject = editState.emailSubject ?? meta.initialEmailSubject;
  const currentThai =
    editState.thaiText !== undefined ? editState.thaiText : meta.initialThaiText;

  const isExternalReply = step.actionType === "SEND_EXTERNAL_REPLY";
  const displayVal = isExternalReply
    ? normalizeMultilineDraftText(currentVal, { isEmail: meta.isEmail })
    : meta.isDate
      ? (() => {
          const parsed = parseDueDateString(currentVal);
          return parsed ? formatBangkokDueDateDisplay(parsed) : currentVal;
        })()
      : currentVal;

  const displayThai = currentThai
    ? normalizeMultilineDraftText(currentThai, { isEmail: meta.isEmail })
    : null;

  const dueDatePresets = meta.isDate
    ? buildWorkingDayDueDatePresets(new Date(), new Set(blockedDates))
    : [];

  return (
    <div className={`px-3.5 py-2.5 transition-opacity ${checked ? "" : "opacity-55"}`}>
      <div className="flex items-start gap-2.5">
        <div className="mt-0.5 shrink-0">
          <RoundCheckbox
            size="sm"
            checked={checked}
            disabled={isSubmitting}
            title={checked ? "Uncheck step" : "Check step"}
            onChange={onToggleChecked}
          />
        </div>

        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-200">
              {meta.isEmail ? (
                <Mail className="w-3 h-3 text-[#C7F33C]" />
              ) : isExternalReply ? (
                <MessageSquare className="w-3 h-3 text-emerald-400" />
              ) : null}
              <span>{meta.badge}</span>
            </span>
            {meta.fieldKey && (
              <button
                type="button"
                disabled={isSubmitting}
                onClick={onToggleEdit}
                className="text-[11px] text-slate-400 hover:text-slate-100 inline-flex items-center gap-1 cursor-pointer"
              >
                <Edit3 className="w-3 h-3" />
                <span>{isEditing ? "Done" : "Edit"}</span>
              </button>
            )}
          </div>

          {meta.helper && !isEditing && (
            <p className="text-[11px] text-slate-400 leading-snug">
              {meta.isDate && currentReason ? currentReason : meta.helper}
            </p>
          )}

          {isEditing && meta.fieldKey ? (
            meta.isDate ? (
              <div className="rounded-xl bg-[#252728] border border-[#3A3B3C] overflow-hidden">
                <div className="px-3 py-2 grid grid-cols-1 sm:grid-cols-[170px_1fr] gap-2 items-center">
                  <CalendarDatePicker
                    value={currentVal}
                    onChange={(iso) => onPatchEdit({ value: iso })}
                    ariaLabel="Select due date"
                    allowClear={false}
                    minDate={dueDatePresets[0]?.dateIso}
                    disabledDates={blockedDates}
                    disableSundays
                    disabledDateNote="Sundays, company holidays & owner leave days are off."
                    displayText={
                      parseDueDateString(currentVal)
                        ? formatBangkokDueDateDisplay(parseDueDateString(currentVal)!)
                        : undefined
                    }
                    placeholder="Select workday"
                  />
                  <div className="flex flex-wrap items-center gap-1">
                    {dueDatePresets.map((preset) => {
                      const active = currentVal === preset.dateIso;
                      return (
                        <button
                          key={preset.dateIso}
                          type="button"
                          onClick={() => onPatchEdit({ value: preset.dateIso })}
                          className={`px-2 py-0.5 rounded-full text-[11px] font-medium transition-colors cursor-pointer ${
                            active
                              ? "bg-[#303235] text-[#C7F33C]"
                              : "text-slate-400 hover:text-slate-100 hover:bg-[#303235]/50"
                          }`}
                        >
                          {preset.displayShort}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <div className="border-t border-[#3A3B3C]/60 px-3 py-2">
                  <input
                    type="text"
                    value={currentReason}
                    onChange={(e) => onPatchEdit({ reason: e.target.value })}
                    placeholder="Reason / reminder note..."
                    className="w-full bg-transparent text-xs text-slate-100 placeholder:text-slate-500 outline-none"
                  />
                </div>
              </div>
            ) : isExternalReply && meta.isEmail ? (
              <UnifiedGmailComposer
                embedded
                mode="reply"
                replyTo={currentTo}
                onReplyToChange={(val) => onPatchEdit({ emailTo: val })}
                replySubject={currentSubject}
                onReplySubjectChange={(val) => onPatchEdit({ emailSubject: val })}
                isEditingSubject
                replyBody={currentVal}
                onReplyBodyChange={(val) => onPatchEdit({ value: val })}
                draftBodyTh={currentThai}
                onDraftBodyThChange={(val) => onPatchEdit({ thaiText: val })}
                emailSubjectTh={editState.emailSubjectTh ?? null}
                onEmailSubjectThChange={(val) => onPatchEdit({ emailSubjectTh: val })}
                rows={6}
                isSending={isSubmitting}
                {...createDealEmailBilingualHandlers({
                  dealId,
                  dealTopic: dealTopic || "",
                  getEnglishBody: () => currentVal,
                  getEnglishSubject: () => currentSubject,
                  onSubjectEnSynced: (nextSubj) => onPatchEdit({ emailSubject: nextSubj }),
                })}
                onSyncDirtyChange={onSyncDirtyChange}
                onAiDraft={async ({ instruction, refineMode }) => {
                  const res = await draftAccountGmailWithAiAction({
                    dealId,
                    mode: "reply",
                    instruction,
                    currentDraft: currentVal.trim() || null,
                    refineMode: refineMode ?? null,
                    recipientEmail: currentTo.trim() || null,
                    threadSubject: currentSubject.trim() || null,
                  });
                  if (!res.success || !res.data) {
                    throw new Error(res.error || "Could not draft email with AI");
                  }
                  return {
                    subject: res.data.subject,
                    subjectTh: res.data.subjectTh,
                    bodyEn: res.data.bodyEn,
                    bodyTh: res.data.bodyTh,
                  };
                }}
              />
            ) : isExternalReply ? (
              <div className="rounded-xl bg-[#252728] border border-[#3A3B3C] overflow-hidden">
                <BilingualDraftEditor
                  variant="embedded"
                  dealId={dealId}
                  dealTopic={dealTopic}
                  channel={meta.channel}
                  draftText={currentVal}
                  onChangeDraftText={(val) => onPatchEdit({ value: val })}
                  draftTextTh={currentThai}
                  onChangeDraftTextTh={(val) => onPatchEdit({ thaiText: val })}
                  rows={4}
                  disabled={isSubmitting}
                  onSyncDirtyChange={onSyncDirtyChange}
                />
              </div>
            ) : (
              <div className="rounded-xl bg-[#252728] border border-[#3A3B3C] overflow-hidden">
                <textarea
                  rows={3}
                  value={currentVal}
                  onChange={(e) => onPatchEdit({ value: e.target.value })}
                  className="w-full block bg-transparent px-3 py-2 text-xs text-slate-100 leading-relaxed outline-none resize-y"
                />
              </div>
            )
          ) : (
            <div className="space-y-1.5">
              <p className="text-xs text-slate-200 whitespace-pre-wrap leading-[1.6]">
                {displayVal}
              </p>
              {isExternalReply && shouldShowBilingualHelper(currentVal, displayThai) && (
                <div className="pt-1.5 mt-1.5 border-t border-[#3A3B3C]/50 flex items-start gap-1.5">
                  <Languages className="w-3 h-3 text-[#A78BFA] shrink-0 mt-0.5" />
                  <span className="text-[11px] text-slate-300 leading-[1.6] whitespace-pre-wrap">
                    {displayThai || "Click Edit to translate or rewrite in Thai."}
                  </span>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
