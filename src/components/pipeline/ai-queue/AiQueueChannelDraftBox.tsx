"use client";

import React from "react";
import { Loader2, MessageSquare } from "lucide-react";
import { GeminiIcon } from "@/components/ui/GeminiIcon";
import { BilingualDraftEditor } from "@/components/pipeline/BilingualDraftEditor";
import {
  UnifiedGmailComposer,
  type UnifiedGmailComposeExtras,
} from "@/components/ui/gmail/UnifiedGmailComposer";
import { draftAccountGmailWithAiAction } from "@/lib/actions/account-gmail";
import { createDealEmailBilingualHandlers } from "@/lib/gmail/unified-gmail-bilingual-client";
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
  onExecute: (saveAsGmailDraft: boolean, extras?: UnifiedGmailComposeExtras) => void;
}

/**
 * Channel reply composer inside AI Manager:
 * - Gmail replies use the ONE canonical `UnifiedGmailComposer` (EN|TH + Edit in Thai + Describe your message + Send/Draft)
 * - WhatsApp replies use `BilingualDraftEditor`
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
  if (draftState.loading) {
    return (
      <div className="rounded-2xl bg-[#1C1C1D] border border-[#3A3B3C] px-3.5 py-4 flex items-center gap-2 text-xs text-slate-300">
        <GeminiIcon thinking className="w-4 h-4 text-[#A78BFA] shrink-0" />
        <span>Reading full card context &amp; drafting reply...</span>
      </div>
    );
  }

  if (draftState.error) {
    return (
      <div className="rounded-2xl bg-[#1C1C1D] border border-[#3A3B3C] px-3.5 py-3 text-xs text-rose-400">
        {draftState.error}
      </div>
    );
  }

  const advisorWarning =
    draftState.advisorNote &&
    (!draftState.draftText.trim() || isCautionAdvisorNote(draftState.advisorNote))
      ? draftState.advisorNote
      : null;

  if (isGmail) {
    const bilingual = createDealEmailBilingualHandlers({
      dealId,
      dealTopic,
      getEnglishBody: () => draftState.draftText,
      getEnglishSubject: () => draftState.emailSubject,
      onSubjectEnSynced: (nextSubject) => onPatchDraft({ emailSubject: nextSubject }),
    });

    return (
      <UnifiedGmailComposer
        mode="reply"
        replyTo={draftState.emailTo}
        onReplyToChange={(val) => onPatchDraft({ emailTo: val })}
        replySubject={draftState.emailSubject}
        onReplySubjectChange={(val) => onPatchDraft({ emailSubject: val })}
        isEditingSubject
        replyBody={draftState.draftText}
        onReplyBodyChange={(val) => onPatchDraft({ draftText: val })}
        draftBodyTh={draftState.draftTextTh}
        onDraftBodyThChange={(val) => onPatchDraft({ draftTextTh: val })}
        emailSubjectTh={draftState.emailSubjectTh}
        onEmailSubjectThChange={(val) => onPatchDraft({ emailSubjectTh: val })}
        rows={6}
        isSending={isSubmitting}
        advisorWarning={advisorWarning}
        primaryActionLabel="Send via Gmail"
        onTranslateToThai={bilingual.onTranslateToThai}
        onSyncThaiToEnglish={bilingual.onSyncThaiToEnglish}
        onSyncDirtyChange={onSyncDirtyChange}
        onAiDraft={async ({ instruction, refineMode }) => {
          const res = await draftAccountGmailWithAiAction({
            dealId,
            mode: "reply",
            instruction,
            currentDraft: draftState.draftText.trim() || null,
            refineMode: refineMode ?? null,
            recipientEmail: draftState.emailTo.trim() || null,
            threadSubject: draftState.emailSubject.trim() || null,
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
        onSaveDraft={async (extras) => {
          onExecute(true, extras);
          return { saved: true, note: "Saving to Gmail Drafts..." };
        }}
        onDiscard={onCancel}
        onSubmit={(e, extras) => {
          e.preventDefault();
          onExecute(false, extras);
        }}
      />
    );
  }

  return (
    <div
      className={`rounded-2xl bg-[#1C1C1D] border overflow-hidden transition-colors ${
        isDraftThaiDirty ? "border-[#F3D06B]/60" : "border-[#3A3B3C]"
      }`}
    >
      {advisorWarning && (
        <div className="px-3.5 py-2.5 border-b border-[#3A3B3C]/60 bg-[#25241F]/60 text-[11px] text-[#F3D06B] leading-relaxed flex items-start gap-2">
          <GeminiIcon className="w-3.5 h-3.5 text-[#F3D06B] shrink-0 mt-0.5" />
          <span className="line-clamp-3">{advisorWarning}</span>
        </div>
      )}

      <BilingualDraftEditor
        key={`${dealId}-wa-${draftState.originalDraftText.length}`}
        variant="embedded"
        dealId={dealId}
        dealTopic={dealTopic}
        channel="WHATSAPP_COEX"
        draftText={draftState.draftText}
        onChangeDraftText={(val) => onPatchDraft({ draftText: val })}
        draftTextTh={draftState.draftTextTh}
        onChangeDraftTextTh={(val) => onPatchDraft({ draftTextTh: val })}
        rows={4}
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
        <button
          type="button"
          disabled={isSubmitting || isDraftThaiDirty || !draftState.draftText.trim()}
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
      </div>
    </div>
  );
}
