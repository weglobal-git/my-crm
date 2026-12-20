"use client";

import React from "react";
import { Loader2, Mail, MessageSquare, Send } from "lucide-react";
import { GeminiIcon } from "@/components/ui/GeminiIcon";
import { BilingualDraftEditor } from "@/components/pipeline/BilingualDraftEditor";
import { isCautionAdvisorNote } from "@/lib/ai-agent/bilingual-draft-core";

export interface ActiveChannelDraftState {
  loading: boolean;
  error: string | null;
  advisorNote: string | null;
  draftText: string;
  draftTextTh: string | null;
  originalDraftText: string;
  emailTo: string;
  emailSubject: string;
  emailSubjectTh: string | null;
  emailThreadId: string | null;
  emailMailboxSlot: "primary" | "secondary";
}

export interface AiQueueChannelDraftBoxProps {
  dealId: string;
  dealTopic: string;
  isGmail: boolean;
  draftState: ActiveChannelDraftState;
  isDraftThaiDirty: boolean;
  isSubmitting: boolean;
  onPatchDraft: (patch: Partial<ActiveChannelDraftState>) => void;
  onSyncDirtyChange: (isDirty: boolean) => void;
  onCancel: () => void;
  onExecute: (saveAsGmailDraft: boolean) => void;
}

/**
 * Single flat unified composer for Gmail & WhatsApp replies inside AI Manager.
 * Zero nested bordered boxes — hairline dividers separate To/Subject, English body,
 * Thai translation/edit strip, and action footer.
 */
export function AiQueueChannelDraftBox({
  dealId,
  dealTopic,
  isGmail,
  draftState,
  isDraftThaiDirty,
  isSubmitting,
  onPatchDraft,
  onSyncDirtyChange,
  onCancel,
  onExecute,
}: AiQueueChannelDraftBoxProps) {
  return (
    <div
      className={`rounded-2xl bg-[#1C1C1D] border overflow-hidden transition-colors ${
        isDraftThaiDirty ? "border-[#F3D06B]/60" : "border-[#3A3B3C]"
      }`}
    >
      {draftState.loading ? (
        <div className="px-3.5 py-4 flex items-center gap-2 text-xs text-slate-300">
          <GeminiIcon thinking className="w-4 h-4 text-[#A78BFA] shrink-0" />
          <span>Reading full card context &amp; drafting reply...</span>
        </div>
      ) : draftState.error ? (
        <p className="px-3.5 py-3 text-xs text-rose-400">{draftState.error}</p>
      ) : (
        <>
          {draftState.advisorNote &&
            (!draftState.draftText.trim() ||
              isCautionAdvisorNote(draftState.advisorNote)) && (
              <div className="px-3.5 py-2.5 border-b border-[#3A3B3C]/60 bg-[#25241F]/60 text-[11px] text-[#F3D06B] leading-relaxed flex items-start gap-2">
                <GeminiIcon className="w-3.5 h-3.5 text-[#F3D06B] shrink-0 mt-0.5" />
                <span className="line-clamp-3">{draftState.advisorNote}</span>
              </div>
            )}

          {isGmail && (
            <div className="px-3.5 py-2 border-b border-[#3A3B3C]/60 space-y-1.5">
              <div className="flex items-center gap-2">
                <span className="text-[11px] text-slate-500 w-11 shrink-0">To</span>
                <input
                  type="text"
                  value={draftState.emailTo}
                  onChange={(e) => onPatchDraft({ emailTo: e.target.value })}
                  placeholder="Recipient email"
                  className="flex-1 min-w-0 bg-transparent text-xs text-slate-100 placeholder:text-slate-500 outline-none"
                />
              </div>
              <div className="flex items-center gap-2 border-t border-[#3A3B3C]/40 pt-1.5">
                <span className="text-[11px] text-slate-500 w-11 shrink-0">Subject</span>
                <input
                  type="text"
                  value={draftState.emailSubject}
                  onChange={(e) => onPatchDraft({ emailSubject: e.target.value })}
                  placeholder="Email subject"
                  className="flex-1 min-w-0 bg-transparent text-xs font-medium text-slate-100 placeholder:text-slate-500 outline-none"
                />
              </div>
            </div>
          )}

          <BilingualDraftEditor
            key={`${dealId}-${isGmail ? "gmail" : "wa"}-${draftState.originalDraftText.length}`}
            variant="embedded"
            dealId={dealId}
            dealTopic={dealTopic}
            channel={isGmail ? "EMAIL" : "WHATSAPP_COEX"}
            draftText={draftState.draftText}
            onChangeDraftText={(val) => onPatchDraft({ draftText: val })}
            draftTextTh={draftState.draftTextTh}
            onChangeDraftTextTh={(val) => onPatchDraft({ draftTextTh: val })}
            emailSubject={isGmail ? draftState.emailSubject : null}
            onChangeEmailSubject={
              isGmail ? (val) => onPatchDraft({ emailSubject: val }) : undefined
            }
            emailSubjectTh={isGmail ? draftState.emailSubjectTh : null}
            onChangeEmailSubjectTh={
              isGmail ? (val) => onPatchDraft({ emailSubjectTh: val }) : undefined
            }
            rows={isGmail ? 7 : 4}
            disabled={isSubmitting}
            onSyncDirtyChange={onSyncDirtyChange}
          />

          <div className="border-t border-[#3A3B3C]/60 px-3.5 py-2 flex items-center justify-between gap-2 flex-wrap">
            <button
              type="button"
              onClick={onCancel}
              className="px-2 py-1 rounded-full text-[11px] text-slate-400 hover:text-slate-100 cursor-pointer"
            >
              Cancel
            </button>
            <div className="flex items-center gap-2">
              {isGmail ? (
                <>
                  <button
                    type="button"
                    disabled={
                      isSubmitting || isDraftThaiDirty || !draftState.draftText.trim()
                    }
                    onClick={() => onExecute(true)}
                    className="h-7 px-3 rounded-full border border-[#4E4F50] hover:bg-[#3A3B3C] text-slate-200 text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-45"
                  >
                    <Mail className="w-3 h-3" />
                    <span>Save to Gmail Drafts</span>
                  </button>
                  <button
                    type="button"
                    disabled={
                      isSubmitting ||
                      isDraftThaiDirty ||
                      !draftState.draftText.trim() ||
                      !draftState.emailTo.trim()
                    }
                    onClick={() => onExecute(false)}
                    className="h-7 px-3.5 rounded-full bg-[#C7F33C] hover:bg-[#b5df32] text-black text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-45"
                  >
                    {isSubmitting ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Send className="w-3 h-3" />
                    )}
                    <span>Send via Gmail</span>
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  disabled={
                    isSubmitting || isDraftThaiDirty || !draftState.draftText.trim()
                  }
                  onClick={() => onExecute(false)}
                  className="h-7 px-3.5 rounded-full bg-[#C7F33C] hover:bg-[#b5df32] text-black text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-45"
                >
                  {isSubmitting ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <MessageSquare className="w-3 h-3" />
                  )}
                  <span>Send WhatsApp</span>
                </button>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
