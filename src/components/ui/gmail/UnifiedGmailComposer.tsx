"use client";

import React, { useRef, useState } from "react";
import { Loader2, Lock, MoreHorizontal, Paperclip } from "lucide-react";
import {
  applyUnifiedGmailBodyFormat,
  type UnifiedGmailComposeMode,
  type UnifiedGmailRefineMode,
} from "@/lib/gmail/unified-gmail-core";
import {
  buildRichSignatureHtml,
  buildRichSignaturePlainText,
  readSavedGmailSignature,
  writeSavedGmailSignature,
  type GmailOutgoingAttachment,
  type GmailSignatureFields,
} from "@/lib/gmail/gmail-mime-core";
import {
  ALLOWED_COMPANY_GMAIL_DOMAIN,
  TEAM_EXPORT_GMAIL_EMAIL,
  type GmailSenderMode,
} from "@/lib/gmail/user-gmail-core";
import { normalizeMultilineDraftText } from "@/lib/ai-agent/bilingual-draft-core";
import { GeminiIcon } from "@/components/ui/GeminiIcon";
import { UnifiedGmailAiBarAndToolbar } from "./UnifiedGmailAiBar";
import {
  UnifiedGmailBodyEditor,
  type UnifiedGmailThaiSyncResult,
} from "./UnifiedGmailBodyEditor";
import type { UnifiedGmailFormatAction } from "./UnifiedGmailFormattingStrip";
import { UnifiedGmailRecipientHeader } from "./UnifiedGmailRecipientHeader";
import { useGmailAttachmentsDnd } from "./useGmailAttachmentsDnd";
import { useMyGmailAccount } from "./useMyGmailAccount";

export interface UnifiedGmailMailboxOption {
  slot: "primary" | "secondary";
  emailAddress: string;
}

export interface UnifiedGmailAiDraftResult {
  subject?: string | null;
  subjectTh?: string | null;
  bodyEn: string;
  bodyTh?: string | null;
}

export interface UnifiedGmailComposeExtras {
  senderMode: GmailSenderMode;
  bcc: string;
  attachments: GmailOutgoingAttachment[];
  signatureHtml: string | null;
  signatureText: string | null;
}

export interface UnifiedGmailComposerProps {
  mode: UnifiedGmailComposeMode;
  canReplyAll?: boolean;
  onChangeMode?: (nextMode: UnifiedGmailComposeMode) => void;
  connectedMailboxes?: UnifiedGmailMailboxOption[];
  selectedMailboxSlot?: "primary" | "secondary";
  onChangeMailboxSlot?: (slot: "primary" | "secondary") => void;
  replyTo: string;
  onReplyToChange: (val: string) => void;
  replyCc?: string;
  onReplyCcChange?: (val: string) => void;
  showCc?: boolean;
  onEnableCc?: () => void;
  replyBcc?: string;
  onReplyBccChange?: (val: string) => void;
  replySubject: string;
  onReplySubjectChange: (val: string) => void;
  isEditingSubject?: boolean;
  onEnableSubjectEdit?: () => void;
  replyBody: string;
  onReplyBodyChange: (val: string) => void;
  draftBodyTh?: string | null;
  onDraftBodyThChange?: (val: string | null) => void;
  emailSubjectTh?: string | null;
  onEmailSubjectThChange?: (val: string | null) => void;
  knownEmails?: string[];
  hasQuotedContext?: boolean;
  includeQuotedContext?: boolean;
  onToggleQuotedContext?: () => void;
  isFollowUp?: boolean;
  rows?: number;
  isSending?: boolean;
  sendError?: string | null;
  advisorWarning?: string | null;
  primaryActionLabel?: string;
  secondaryAction?: { label: string; onClick: () => void };
  /** Embedded mode hides bottom Send toolbar (used when editing an email inside a multi-step plan) */
  embedded?: boolean;
  isDone?: boolean;
  doneNote?: string | null;
  onAiDraft?: (params: {
    instruction: string;
    refineMode?: UnifiedGmailRefineMode;
  }) => Promise<UnifiedGmailAiDraftResult | null>;
  onTranslateToThai?: () => Promise<{
    bodyTh: string;
    subjectTh?: string | null;
  } | null>;
  onSyncThaiToEnglish?: (params: {
    thaiBody: string;
    thaiSubject?: string | null;
  }) => Promise<UnifiedGmailThaiSyncResult | null>;
  onSyncDirtyChange?: (dirty: boolean) => void;
  onSaveDraft?: (
    extras: UnifiedGmailComposeExtras
  ) => Promise<{ saved: boolean; note?: string }>;
  canInsertPitch?: boolean;
  onInsertPitch?: () => void;
  followUpDays?: number;
  onFollowUpDaysChange?: (days: number) => void;
  onDiscard?: () => void;
  onSubmit?: (e: React.FormEvent<HTMLFormElement>, extras: UnifiedGmailComposeExtras) => void;
}

/**
 * ONE Canonical Email Composer across the ENTIRE CRM (/pipeline Gmail, /contact Gmail,
 * /radar Gmail, AI Manager, Pipeline AI Mode, Radar AI Mode).
 *
 * Designed for maximum reading comfort & zero button clutter:
 * - Auto-growing borderless body (168px..380px) with EN|TH neatly tucked in the top To row
 * - AI writer (`✦`) auto-collapses when a draft already exists (+102px vertical reading space)
 * - Full Phase 1 pro tools: Drag & Drop + Clipboard Paste + Auto-compress photos,
 *   Attachments (`📎`), Photos (`🖼️`), Formatting (`Aa`), Link, Rich HTML Signature (`🖋️`),
 *   Bcc, Save Draft (`🔖`), and Bilingual Edit-in-Thai sync.
 */
export const UnifiedGmailComposer = React.memo(function UnifiedGmailComposer({
  mode,
  canReplyAll = false,
  onChangeMode,
  connectedMailboxes = [],
  selectedMailboxSlot = "primary",
  onChangeMailboxSlot,
  replyTo,
  onReplyToChange,
  replyCc = "",
  onReplyCcChange,
  showCc = false,
  onEnableCc,
  replyBcc: controlledBcc,
  onReplyBccChange,
  replySubject,
  onReplySubjectChange,
  isEditingSubject = false,
  onEnableSubjectEdit,
  replyBody,
  onReplyBodyChange,
  draftBodyTh: controlledBodyTh,
  onDraftBodyThChange,
  emailSubjectTh: controlledSubjectTh,
  onEmailSubjectThChange,
  knownEmails = [],
  hasQuotedContext = false,
  includeQuotedContext = true,
  onToggleQuotedContext,
  isFollowUp = false,
  isSending = false,
  sendError = null,
  advisorWarning = null,
  primaryActionLabel = "Send",
  secondaryAction,
  embedded = false,
  isDone = false,
  doneNote = null,
  onAiDraft,
  onTranslateToThai,
  onSyncThaiToEnglish,
  onSyncDirtyChange,
  onSaveDraft,
  canInsertPitch = false,
  onInsertPitch,
  followUpDays,
  onFollowUpDaysChange,
  onDiscard,
  onSubmit,
}: UnifiedGmailComposerProps) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [localShowCc, setLocalShowCc] = useState(Boolean(replyCc.trim()));
  const [localBcc, setLocalBcc] = useState("");
  const [localShowBcc, setLocalShowBcc] = useState(Boolean(controlledBcc?.trim()));
  const [localEditSubject, setLocalEditSubject] = useState(false);
  // Start AI bar open ONLY when body is empty; collapse when draft already exists for maximum reading space
  const [isAiBarOpen, setIsAiBarOpen] = useState(() =>
    Boolean(onAiDraft && !replyBody.trim())
  );
  const [aiPrompt, setAiPrompt] = useState("");
  const [isAiDrafting, setIsAiDrafting] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [previewLang, setPreviewLang] = useState<"EN" | "TH">("EN");
  const [isTranslating, setIsTranslating] = useState(false);
  const [localBodyTh, setLocalBodyTh] = useState<string | null>(controlledBodyTh ?? null);
  const [localSubjectTh, setLocalSubjectTh] = useState<string | null>(
    controlledSubjectTh ?? null
  );
  const [isThaiDirty, setIsThaiDirty] = useState(false);
  const [isSavingDraft, setIsSavingDraft] = useState(false);
  const [draftSavedNote, setDraftSavedNote] = useState<string | null>(null);
  const [isSignatureOpen, setIsSignatureOpen] = useState(false);

  const canDropFiles = !embedded && !isDone && !isSending;
  const {
    attachments,
    isDragOver,
    isAttachingFiles,
    handlePickFiles,
    removeAttachment,
    dndProps,
  } = useGmailAttachmentsDnd({
    enabled: canDropFiles,
    onError: setAiError,
  });

  const myGmail = useMyGmailAccount();
  const [chosenSenderMode, setChosenSenderMode] = useState<GmailSenderMode | null>(null);
  const selectedSenderMode: GmailSenderMode =
    chosenSenderMode && myGmail.senderOptions.some((o) => o.mode === chosenSenderMode)
      ? chosenSenderMode
      : myGmail.defaultSenderMode;
  const activeSenderOption =
    myGmail.senderOptions.find((o) => o.mode === selectedSenderMode) ??
    myGmail.senderOptions[0] ??
    null;
  const isBlockedByStrictCompanyGmail =
    !myGmail.isLoading && !myGmail.canSend && !isDone;

  const activeMailbox =
    connectedMailboxes.find((m) => m.slot === selectedMailboxSlot) ??
    connectedMailboxes[0] ??
    null;
  const sigStorageKey =
    activeSenderOption?.emailAddress || myGmail.myEmail || selectedMailboxSlot || "primary";
  const [localSignature, setLocalSignature] = useState<GmailSignatureFields>(() =>
    readSavedGmailSignature(sigStorageKey, activeSenderOption?.emailAddress || activeMailbox?.emailAddress)
  );
  const [prevSigKey, setPrevSigKey] = useState(sigStorageKey);
  if (sigStorageKey !== prevSigKey) {
    setPrevSigKey(sigStorageKey);
    setLocalSignature(
      readSavedGmailSignature(sigStorageKey, activeSenderOption?.emailAddress || activeMailbox?.emailAddress)
    );
  }
  const signature = myGmail.signature ?? localSignature;
  const handleSignatureChange = (next: GmailSignatureFields) => {
    setLocalSignature(next);
    if (myGmail.isCompanyMember) myGmail.saveSignatureDebounced(next);
    else writeSavedGmailSignature(sigStorageKey, next);
  };

  const effectiveBcc = controlledBcc !== undefined ? controlledBcc : localBcc;
  const updateBcc = (val: string) => {
    setLocalBcc(val);
    onReplyBccChange?.(val);
  };

  const effectiveBodyTh =
    onDraftBodyThChange && controlledBodyTh !== undefined ? controlledBodyTh : localBodyTh;
  const effectiveSubjectTh =
    onEmailSubjectThChange && controlledSubjectTh !== undefined
      ? controlledSubjectTh
      : localSubjectTh;

  const updateBodyTh = (val: string | null) => {
    setLocalBodyTh(val);
    onDraftBodyThChange?.(val);
  };
  const updateSubjectTh = (val: string | null) => {
    setLocalSubjectTh(val);
    onEmailSubjectThChange?.(val);
  };

  const hasThai = Boolean(effectiveBodyTh && effectiveBodyTh.trim());
  const showLangTabs = hasThai || Boolean(onTranslateToThai && replyBody.trim());
  const effectiveShowCc = showCc || localShowCc;
  const effectiveShowBcc = localShowBcc || Boolean(effectiveBcc.trim());
  const canSwitchMode = Boolean(onChangeMode && mode !== "new" && !isDone);
  const showSubjectRow =
    isEditingSubject || localEditSubject || mode === "forward" || mode === "new";

  const buildExtras = (): UnifiedGmailComposeExtras => ({
    senderMode: selectedSenderMode,
    bcc: effectiveBcc.trim(),
    attachments,
    signatureHtml: !embedded && signature.enabled ? buildRichSignatureHtml(signature) : null,
    signatureText: !embedded && signature.enabled ? buildRichSignaturePlainText(signature) : null,
  });

  const handleSelectLang = async (lang: "EN" | "TH") => {
    setAiError(null);
    if (lang === "EN") {
      setPreviewLang("EN");
      setIsThaiDirty(false);
      onSyncDirtyChange?.(false);
      return;
    }
    setPreviewLang("TH");
    if (!hasThai && onTranslateToThai && replyBody.trim() && !isTranslating) {
      setIsTranslating(true);
      try {
        const res = await onTranslateToThai();
        if (res?.bodyTh) {
          updateBodyTh(normalizeMultilineDraftText(res.bodyTh, { isEmail: true }));
          if (res.subjectTh !== undefined) updateSubjectTh(res.subjectTh);
        }
      } catch (err) {
        setAiError(err instanceof Error ? err.message : "Could not translate to Thai");
        setPreviewLang("EN");
      } finally {
        setIsTranslating(false);
      }
    }
  };

  const handleApplyFormat = (
    action: UnifiedGmailFormatAction,
    linkPayload?: { label: string; url: string }
  ) => {
    if (previewLang === "TH") setPreviewLang("EN");
    const el = textareaRef.current;
    const { nextText, caret } = applyUnifiedGmailBodyFormat({
      text: replyBody,
      start: el?.selectionStart ?? replyBody.length,
      end: el?.selectionEnd ?? replyBody.length,
      action,
      linkPayload,
    });
    onReplyBodyChange(nextText);
    requestAnimationFrame(() => {
      if (!el) return;
      el.focus();
      el.setSelectionRange(caret, caret);
    });
  };

  const handleRunAiDraft = async (refineMode?: UnifiedGmailRefineMode) => {
    if (!onAiDraft || isAiDrafting || isDone) return;
    const instruction = aiPrompt.trim();
    setIsAiDrafting(true);
    setAiError(null);
    setDraftSavedNote(null);
    try {
      const res = await onAiDraft({ instruction, refineMode });
      if (!res) return;
      onReplyBodyChange(res.bodyEn);
      if (res.subject && (mode === "new" || !replySubject.trim() || !refineMode)) {
        onReplySubjectChange(res.subject);
      }
      updateBodyTh(res.bodyTh ?? null);
      if (res.subjectTh !== undefined) updateSubjectTh(res.subjectTh);
      setPreviewLang("EN");
      if (!refineMode) {
        setAiPrompt("");
        setIsAiBarOpen(false);
      }
    } catch (err) {
      setAiError(err instanceof Error ? err.message : "Could not generate email draft");
    } finally {
      setIsAiDrafting(false);
    }
  };

  const handleSaveDraftClick = async () => {
    if (!onSaveDraft || isSavingDraft || isSending || isDone) return;
    setIsSavingDraft(true);
    setAiError(null);
    try {
      const res = await onSaveDraft(buildExtras());
      if (res.saved) setDraftSavedNote(res.note || "Saved to Gmail Drafts");
      else if (res.note) setAiError(res.note);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : "Failed to save draft");
    } finally {
      setIsSavingDraft(false);
    }
  };

  const canSend =
    myGmail.canSend &&
    !isSending &&
    !isAiDrafting &&
    !isThaiDirty &&
    !isDone &&
    Boolean(replyTo.trim() && replySubject.trim() && replyBody.trim());

  const innerContent = (
    <>
      {isBlockedByStrictCompanyGmail && (
        <div className="px-3.5 py-2 rounded-t-2xl border-b border-[#3A3B3C]/70 bg-[#25241F]/80 flex items-center justify-between gap-2 text-[11px]">
          <div className="flex items-center gap-2 min-w-0 text-[#F3D06B]">
            <Lock className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">
              {myGmail.isCompanyMember
                ? `Connect ${TEAM_EXPORT_GMAIL_EMAIL} or your @${ALLOWED_COMPANY_GMAIL_DOMAIN} Gmail`
                : `Only @${ALLOWED_COMPANY_GMAIL_DOMAIN} accounts can send emails`}
            </span>
          </div>
          <a
            href={myGmail.getConnectHref()}
            className="inline-flex items-center px-2.5 py-1 rounded-full bg-[#C7F33C] hover:bg-[#b5dc35] text-black text-[10.5px] font-semibold transition-colors shrink-0"
          >
            {myGmail.keyMismatch ? "Reconnect" : "Connect @carebeau"}
          </a>
        </div>
      )}
      {isDragOver && canDropFiles && (
        <div className="absolute inset-0 z-50 rounded-2xl bg-[#1C1C1D]/95 border-2 border-dashed border-[#C7F33C] flex flex-col items-center justify-center gap-1.5 px-4 text-center pointer-events-none">
          <Paperclip className="w-5 h-5 text-[#C7F33C]" />
          <span className="text-xs font-semibold text-slate-100">
            Drop files or images to attach
          </span>
          <span className="text-[11px] text-slate-400">
            Large photos auto-compressed · Up to 3 MB total
          </span>
        </div>
      )}

      {isAttachingFiles && (
        <div className="px-3.5 py-1.5 border-b border-[#3A3B3C]/50 bg-[#252728]/60 flex items-center gap-1.5 text-[11px] text-[#8AB4F8]">
          <Loader2 className="w-3 h-3 animate-spin" />
          <span>Optimizing &amp; attaching files...</span>
        </div>
      )}

      {advisorWarning && (
        <div className="px-3.5 py-2 rounded-t-2xl border-b border-[#3A3B3C]/60 bg-[#25241F]/60 text-[11px] text-[#F3D06B] leading-relaxed flex items-start gap-2">
          <GeminiIcon className="w-3.5 h-3.5 text-[#F3D06B] shrink-0 mt-0.5" />
          <span className="line-clamp-3">{advisorWarning}</span>
        </div>
      )}

      <UnifiedGmailRecipientHeader
        mode={mode}
        canSwitchMode={canSwitchMode}
        canReplyAll={canReplyAll}
        isFollowUp={isFollowUp}
        isDone={isDone}
        onChangeMode={onChangeMode}
        replyTo={replyTo}
        onReplyToChange={onReplyToChange}
        senderOptions={myGmail.senderOptions}
        selectedSenderMode={selectedSenderMode}
        onChangeSenderMode={setChosenSenderMode}
        connectedMailboxes={connectedMailboxes}
        selectedMailboxSlot={selectedMailboxSlot}
        onChangeMailboxSlot={onChangeMailboxSlot}
        showCc={effectiveShowCc}
        onEnableCc={() => {
          setLocalShowCc(true);
          onEnableCc?.();
        }}
        replyCc={replyCc}
        onReplyCcChange={onReplyCcChange}
        showBcc={effectiveShowBcc}
        onEnableBcc={() => setLocalShowBcc(true)}
        replyBcc={effectiveBcc}
        onReplyBccChange={updateBcc}
        showSubjectRow={showSubjectRow}
        onEnableSubjectEdit={() => {
          setLocalEditSubject(true);
          onEnableSubjectEdit?.();
        }}
        replySubject={replySubject}
        onReplySubjectChange={onReplySubjectChange}
        knownEmails={knownEmails}
        showLangTabs={showLangTabs}
        previewLang={previewLang}
        hasThai={hasThai}
        isTranslating={isTranslating}
        onSelectLang={(lang) => void handleSelectLang(lang)}
      />

      <UnifiedGmailBodyEditor
        textareaRef={textareaRef}
        previewLang={previewLang}
        isTranslating={isTranslating}
        onExitThaiToEnglish={() => setPreviewLang("EN")}
        replyBody={replyBody}
        onReplyBodyChange={(val) => {
          onReplyBodyChange(val);
          if (draftSavedNote) setDraftSavedNote(null);
        }}
        draftBodyTh={effectiveBodyTh}
        onDraftBodyThChange={updateBodyTh}
        emailSubjectTh={effectiveSubjectTh}
        onEmailSubjectThChange={updateSubjectTh}
        attachments={attachments}
        onRemoveAttachment={removeAttachment}
        signature={!embedded ? signature : null}
        onOpenSignaturePopover={() => setIsSignatureOpen((v) => !v)}
        disabled={isSending || isDone}
        onSyncThaiToEnglish={onSyncThaiToEnglish}
        onSyncDirtyChange={(dirty) => {
          setIsThaiDirty(dirty);
          onSyncDirtyChange?.(dirty);
        }}
        placeholder={
          mode === "forward"
            ? "Add a short note before the forwarded message..."
            : isFollowUp
              ? "Write your follow-up or click ✦ below to draft with AI..."
              : "Write your reply or click ✦ below to draft with AI..."
        }
      />

      {hasQuotedContext && onToggleQuotedContext && !isDone && (
        <div className="px-3.5 pb-2 flex items-center gap-2">
          <button
            type="button"
            onClick={onToggleQuotedContext}
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#252728] text-[10.5px] cursor-pointer transition-colors ${
              includeQuotedContext
                ? "text-slate-300 hover:text-white"
                : "text-slate-500 line-through hover:text-slate-300"
            }`}
          >
            <MoreHorizontal className="w-3.5 h-3.5" />
            <span>
              {mode === "forward"
                ? includeQuotedContext
                  ? "Forwarded message included"
                  : "Forwarded message excluded"
                : includeQuotedContext
                  ? "Quoting previous email in thread"
                  : "Quote hidden (click to include)"}
            </span>
          </button>
        </div>
      )}

      <UnifiedGmailAiBarAndToolbar
        hasAiDrafter={Boolean(onAiDraft)}
        isAiBarOpen={isAiBarOpen}
        onToggleAiBar={() => setIsAiBarOpen((v) => !v)}
        aiPrompt={aiPrompt}
        onAiPromptChange={setAiPrompt}
        isAiDrafting={isAiDrafting}
        hasBodyText={Boolean(replyBody.trim())}
        onRunAiDraft={(refineMode) => void handleRunAiDraft(refineMode)}
        onApplyFormat={!isDone ? handleApplyFormat : undefined}
        onPickFiles={!embedded && !isDone ? (files) => void handlePickFiles(files) : undefined}
        signature={!embedded && myGmail.canSend ? signature : null}
        signatureFallbackEmail={
          activeSenderOption?.emailAddress || myGmail.myEmail || activeMailbox?.emailAddress
        }
        onChangeSignature={handleSignatureChange}
        isSignatureOpen={isSignatureOpen}
        onToggleSignatureOpen={() => setIsSignatureOpen((v) => !v)}
        sendError={sendError}
        aiError={aiError}
        draftSavedNote={draftSavedNote}
        canSend={canSend}
        isSending={isSending}
        primaryActionLabel={primaryActionLabel}
        hasSaveDraft={Boolean(onSaveDraft && myGmail.canSend)}
        isSavingDraft={isSavingDraft}
        onSaveDraft={() => void handleSaveDraftClick()}
        canInsertPitch={canInsertPitch}
        onInsertPitch={onInsertPitch}
        secondaryAction={secondaryAction}
        followUpDays={followUpDays}
        onFollowUpDaysChange={onFollowUpDaysChange}
        embedded={embedded}
        isDone={isDone}
        doneNote={doneNote}
        onDiscard={() => onDiscard?.()}
      />
    </>
  );

  const shellClass = `relative rounded-2xl bg-[#1C1C1D] border overflow-visible mt-1 transition-colors ${
    isDragOver
      ? "border-[#C7F33C]"
      : isThaiDirty
        ? "border-[#F3D06B]/60"
        : "border-[#3A3B3C]"
  }`;

  if (embedded || !onSubmit) {
    return (
      <div {...dndProps} className={shellClass}>
        {innerContent}
      </div>
    );
  }

  return (
    <form
      {...dndProps}
      onSubmit={(e) => {
        onSubmit(e, buildExtras());
      }}
      className={shellClass}
    >
      {innerContent}
    </form>
  );
});
