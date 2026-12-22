"use client";

import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, Check, Copy, Loader2, PanelLeftClose, RotateCcw } from "lucide-react";
import { GeminiIcon } from "@/components/ui/GeminiIcon";
export { AiModeFormattedText } from "@/components/ui/AiModeFormattedText";

export interface AiModeDraftEmailConfig {
  to: string;
  onChangeTo: (val: string) => void;
  cc?: string;
  onChangeCc?: (val: string) => void;
  subject: string;
  onChangeSubject: (val: string) => void;
  fromLabel?: string | null;
  mailboxSlot?: "primary" | "secondary";
  onChangeMailboxSlot?: (slot: "primary" | "secondary") => void;
}

export interface AiModeDraftActionCardProps {
  badgeLabel: string;
  draftText: string;
  onChangeDraftText: (val: string) => void;
  draftTextTh?: string | null;
  customEditor?: React.ReactNode;
  approveDisabled?: boolean;
  emailConfig?: AiModeDraftEmailConfig;
  rows?: number;
  canApprove: boolean;
  isExecuting: boolean;
  isDone: boolean;
  doneNote?: string | null;
  approveLabel: string;
  onApprove: () => void;
  onDismiss: () => void;
  secondaryAction?: {
    label: string;
    onClick: () => void;
  };
}

/**
 * Shared editable draft card inside AI Mode (Gmail reply, WhatsApp/LINE reply, Activity log, etc.).
 * Identical look & interaction across /pipeline and /radar.
 */
export function AiModeDraftActionCard({
  badgeLabel,
  draftText,
  onChangeDraftText,
  draftTextTh,
  customEditor,
  approveDisabled = false,
  emailConfig,
  rows = 5,
  canApprove,
  isExecuting,
  isDone,
  doneNote,
  approveLabel,
  onApprove,
  onDismiss,
  secondaryAction,
}: AiModeDraftActionCardProps) {
  const [copied, setCopied] = useState(false);
  const [previewLang, setPreviewLang] = useState<"EN" | "TH">("EN");
  const [showCcField, setShowCcField] = useState(Boolean(emailConfig?.cc?.trim()));
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const hasThaiPreview = Boolean(draftTextTh && draftTextTh.trim());
  const showingThaiPreview = hasThaiPreview && previewLang === "TH";
  const hasCcValue = Boolean(emailConfig?.cc?.trim());
  const ccVisible = Boolean(emailConfig?.onChangeCc && (showCcField || hasCcValue));

  // Auto-grow draft textarea to comfortably display full email + signature without cramping
  useEffect(() => {
    const el = textareaRef.current;
    if (!el || showingThaiPreview) return;
    el.style.height = "auto";
    const minPx = emailConfig ? 190 : Math.max(108, rows * 24);
    const maxPx = emailConfig ? 440 : 320;
    const nextHeight = Math.min(Math.max(el.scrollHeight + 4, minPx), maxPx);
    el.style.height = `${nextHeight}px`;
  }, [draftText, showingThaiPreview, emailConfig, rows]);

  return (
    <div className="rounded-2xl bg-[#252728] p-3.5 flex flex-col gap-2.5">
      <div className="flex items-center justify-between gap-2 px-0.5">
        <span className="text-[11px] font-semibold text-[#BDC1C6]">{badgeLabel}</span>
        <div className="flex items-center gap-2">
          {hasThaiPreview && !customEditor && (
            <div
              role="tablist"
              aria-label="Draft language preview"
              className="inline-flex items-center rounded-full bg-[#1C1C1D] p-0.5 text-[10px]"
            >
              {(["EN", "TH"] as const).map((lang) => (
                <button
                  key={lang}
                  type="button"
                  role="tab"
                  aria-selected={previewLang === lang}
                  onClick={() => setPreviewLang(lang)}
                  className={`px-2 py-0.5 rounded-full font-semibold transition-colors cursor-pointer ${
                    previewLang === lang
                      ? "bg-[#3A3B3C] text-[#C7F33C]"
                      : "text-slate-500 hover:text-slate-300"
                  }`}
                >
                  {lang}
                </button>
              ))}
            </div>
          )}
          {isDone && (
            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#C7F33C]">
              <Check className="w-3 h-3" />
              <span>{doneNote || "Approved"}</span>
            </span>
          )}
        </div>
      </div>

      {emailConfig && (
        <div className="space-y-1.5 text-xs">
          {emailConfig.onChangeMailboxSlot ? (
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-[11px] text-slate-400">From:</span>
              {(["primary", "secondary"] as const).map((slot) => {
                const active = (emailConfig.mailboxSlot ?? "primary") === slot;
                return (
                  <button
                    key={slot}
                    type="button"
                    disabled={isDone}
                    onClick={() => emailConfig.onChangeMailboxSlot?.(slot)}
                    className={`px-2 py-0.5 rounded-full text-[10.5px] font-medium transition-colors cursor-pointer ${
                      active
                        ? "bg-[#C7F33C]/12 border border-[#C7F33C]/25 text-[#C7F33C]"
                        : "border border-[#4E4F50] text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    {slot === "primary" ? "export@" : "salesexport@"}
                  </button>
                );
              })}
            </div>
          ) : emailConfig.fromLabel ? (
            <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
              <span>From:</span>
              <span className="text-slate-200 font-medium truncate">
                {emailConfig.fromLabel}
              </span>
            </div>
          ) : null}

          <div className="flex items-center gap-1.5">
            <input
              type="text"
              disabled={isDone || !canApprove}
              value={emailConfig.to}
              onChange={(e) => emailConfig.onChangeTo(e.target.value)}
              placeholder="Recipient email (To)"
              className="flex-1 min-w-0 rounded-lg bg-[#1F2023] border border-[#323438] focus:border-[#C7F33C] px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none disabled:opacity-65"
            />
            {emailConfig.onChangeCc && !ccVisible && !isDone && canApprove && (
              <button
                type="button"
                onClick={() => setShowCcField(true)}
                className="px-2 py-1.5 rounded-lg text-[11px] font-medium text-slate-400 hover:text-slate-100 hover:bg-[#303134] transition-colors shrink-0 cursor-pointer"
                title="Add CC recipients"
              >
                + Cc
              </button>
            )}
          </div>
          {ccVisible && emailConfig.onChangeCc && (
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] text-slate-500 w-6 shrink-0 pl-0.5">Cc</span>
              <input
                type="text"
                disabled={isDone || !canApprove}
                value={emailConfig.cc ?? ""}
                onChange={(e) => emailConfig.onChangeCc?.(e.target.value)}
                placeholder="Cc recipients (comma separated)"
                className="flex-1 min-w-0 rounded-lg bg-[#1F2023] border border-[#323438] focus:border-[#C7F33C] px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none disabled:opacity-65"
              />
            </div>
          )}
          <input
            type="text"
            disabled={isDone || !canApprove}
            value={emailConfig.subject}
            onChange={(e) => emailConfig.onChangeSubject(e.target.value)}
            placeholder="Email subject"
            className="w-full rounded-lg bg-[#1F2023] border border-[#323438] focus:border-[#C7F33C] px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none disabled:opacity-65"
          />
        </div>
      )}

      {customEditor ? (
        customEditor
      ) : showingThaiPreview ? (
        <div className="w-full rounded-xl bg-[#1F2023] border border-[#323438] px-3.5 py-2.5 text-[13px] text-[#D8DBE0] leading-relaxed whitespace-pre-wrap">
          {draftTextTh}
        </div>
      ) : (
        <textarea
          ref={textareaRef}
          rows={emailConfig ? Math.max(rows, 8) : rows}
          disabled={isDone || !canApprove}
          value={draftText}
          onChange={(e) => onChangeDraftText(e.target.value)}
          className="w-full rounded-xl bg-[#1F2023] border border-[#323438] focus:border-[#8AB4F8]/60 px-3.5 py-2.5 text-[13px] text-[#E8EAED] leading-relaxed focus:outline-none resize-y overflow-y-auto custom-scrollbar disabled:opacity-65"
        />
      )}

      {!isDone && canApprove && (
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={async () => {
                try {
                  const textToCopy = showingThaiPreview && draftTextTh ? draftTextTh : draftText;
                  await navigator.clipboard.writeText(textToCopy);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1500);
                } catch {
                  // ignore clipboard error
                }
              }}
              className="px-2.5 py-1.5 rounded-full text-[11px] text-[#BDC1C6] hover:text-white hover:bg-[#303134] inline-flex items-center gap-1 cursor-pointer"
            >
              {copied ? (
                <Check className="w-3 h-3 text-[#C7F33C]" />
              ) : (
                <Copy className="w-3 h-3" />
              )}
              <span>{copied ? "Copied" : "Copy"}</span>
            </button>
            {secondaryAction && (
              <button
                type="button"
                disabled={isExecuting || approveDisabled}
                onClick={secondaryAction.onClick}
                className="px-2.5 py-1.5 rounded-full text-[11px] text-[#BDC1C6] hover:text-white hover:bg-[#303134] transition-colors cursor-pointer disabled:opacity-40"
              >
                {secondaryAction.label}
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={isExecuting}
              onClick={onDismiss}
              className="px-3 py-1.5 rounded-full text-[11px] text-[#9AA0A6] hover:text-[#E8EAED] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={isExecuting || approveDisabled}
              onClick={onApprove}
              className="px-4 py-1.5 rounded-full text-[11px] font-semibold bg-[#C7F33C] hover:bg-[#b0d635] text-black inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {isExecuting ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <Check className="w-3 h-3" />
              )}
              <span>{approveLabel}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export interface AiModeSlideContainerProps {
  isOpen: boolean;
  onClose: () => void;
  portalHostId: string;
  /** When true, renders side-by-side inside the expanded left companion pane on desktop (lg+) and slides over on mobile. */
  splitLayout?: boolean;
  title: string;
  /** Optional channel badge displayed right next to AI Mode (e.g. Activity, Gmail, WhatsApp, LINE). */
  scopeBadge?: string | null;
  backAriaLabel?: string;
  canReset: boolean;
  onReset: () => void;
  headerActions?: React.ReactNode;
  isEmpty: boolean;
  isThinking: boolean;
  scrollTrigger: number;
  onStreamScroll?: () => void;
  /** Optional AI Overview docked as an opening bubble at the top of Left AI Mode on desktop (lg+). */
  dockedOverview?: React.ReactNode;
  /** Optional wrapper around the conversation stream (e.g. Highlight-to-Ask annotation layer). */
  wrapStream?: (stream: React.ReactNode) => React.ReactNode;
  emptyState: React.ReactNode;
  children: React.ReactNode;
  bottomDock: React.ReactNode;
}

/**
 * Shared Slide-In AI Mode Canvas portaled inside the active Drawer host
 * (#deal-panel-slide-host on /pipeline or #tracking-panel-slide-host on /radar).
 */
export function AiModeSlideContainer({
  isOpen,
  onClose,
  portalHostId,
  splitLayout = false,
  title,
  scopeBadge = null,
  backAriaLabel = "Back",
  canReset,
  onReset,
  headerActions,
  isEmpty,
  isThinking,
  scrollTrigger,
  onStreamScroll,
  dockedOverview,
  wrapStream,
  emptyState,
  children,
  bottomDock,
}: AiModeSlideContainerProps) {
  const [internalIsOpen, setInternalIsOpen] = useState(false);
  const streamRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (isOpen) {
      let innerRaf = 0;
      const outerRaf = requestAnimationFrame(() => {
        innerRaf = requestAnimationFrame(() => setInternalIsOpen(true));
      });
      return () => {
        cancelAnimationFrame(outerRaf);
        cancelAnimationFrame(innerRaf);
      };
    }
    const timer = setTimeout(() => setInternalIsOpen(false), 0);
    return () => clearTimeout(timer);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    if (scrollTrigger === 0 && !isThinking) return;
    const el = streamRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }, [isOpen, scrollTrigger, isThinking]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener("keydown", handleKeyDown, true);
    return () => document.removeEventListener("keydown", handleKeyDown, true);
  }, [isOpen, onClose]);

  const slideHost =
    typeof document !== "undefined" ? document.getElementById(portalHostId) : null;

  const containerPositionClass = splitLayout
    ? `h-full w-full lg:w-full bg-[#1F2023] flex flex-col overflow-hidden text-[#E8EAED] max-lg:absolute max-lg:inset-0 max-lg:z-30 max-lg:transition-[transform,opacity] max-lg:duration-[300ms] max-lg:ease-[cubic-bezier(0.22,1,0.36,1)] lg:opacity-100 lg:translate-x-0 ${
        internalIsOpen
          ? "max-lg:translate-x-0 max-lg:opacity-100"
          : "max-lg:translate-x-full max-lg:opacity-0 max-lg:pointer-events-none"
      }`
    : `absolute inset-0 z-30 bg-[#1F2023] flex flex-col overflow-hidden text-[#E8EAED] transition-transform duration-300 ease-[cubic-bezier(0.23,1,0.32,1)] ${
        internalIsOpen ? "translate-x-0" : "translate-x-full pointer-events-none"
      }`;

  const slideCanvas = (
    <div
      data-deal-slide-open={isOpen ? "true" : undefined}
      aria-hidden={!isOpen}
      className={containerPositionClass}
    >
      {/* Minimal Floating Top Bar inside the existing Drawer */}
      <div className="flex items-center justify-between gap-2 px-4 pt-3.5 pb-2 border-b border-[#1C1C1D]/70 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={onClose}
            aria-label={backAriaLabel}
            title="Close AI Mode (Esc)"
            className={`p-1.5 -ml-1 rounded-full text-[#9AA0A6] hover:text-[#E8EAED] hover:bg-[#28292C] transition-colors cursor-pointer shrink-0 ${
              splitLayout ? "lg:hidden" : ""
            }`}
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div className="flex items-center gap-2 min-w-0">
            <GeminiIcon thinking={isThinking} className="w-4 h-4 text-[#8AB4F8] shrink-0" />
            <span className="text-[14px] font-medium text-[#E8EAED] shrink-0">AI Mode</span>
            {scopeBadge && (
              <span className="px-2 py-0.5 rounded-full bg-[#303134] text-[10.5px] font-medium text-[#C7F33C] shrink-0">
                {scopeBadge}
              </span>
            )}
            <span className="text-[12px] text-[#9AA0A6] truncate">· {title}</span>
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {headerActions}
          {canReset && (
            <button
              type="button"
              onClick={onReset}
              title="New conversation"
              className="px-2.5 py-1.5 rounded-full text-[11px] font-medium text-[#9AA0A6] hover:text-[#E8EAED] hover:bg-[#28292C] inline-flex items-center gap-1 transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              <span>New</span>
            </button>
          )}
          {splitLayout && (
            <button
              type="button"
              onClick={onClose}
              title="Collapse AI Mode (Esc)"
              aria-label="Collapse AI Mode"
              className="hidden lg:inline-flex p-1.5 rounded-full text-[#9AA0A6] hover:text-[#E8EAED] hover:bg-[#28292C] transition-colors cursor-pointer"
            >
              <PanelLeftClose className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Open Borderless Conversation Stream */}
      <div
        ref={streamRef}
        onScroll={onStreamScroll}
        className="flex-1 min-h-0 overflow-y-auto custom-scrollbar px-5 py-4 flex flex-col gap-5"
      >
        {(() => {
          const streamBody = (
            <div className="flex flex-col gap-5 flex-1">
              {dockedOverview && (
                <div
                  data-ai-overview-left-slot="true"
                  className="hidden lg:block shrink-0"
                >
                  {dockedOverview}
                </div>
              )}
              {isEmpty && !isThinking ? (
                emptyState
              ) : (
                <>
                  {children}
                  {isThinking && (
                    <div className="flex flex-col gap-2.5 py-1">
                      <div className="flex items-center gap-2 text-xs text-[#9AA0A6]">
                        <GeminiIcon thinking className="w-5 h-5 text-[#8AB4F8] shrink-0" />
                        <span>Thinking...</span>
                      </div>
                      <div className="flex flex-col gap-2 animate-pulse pl-6">
                        <div className="h-3 w-4/5 rounded-full bg-[#28292C]" />
                        <div className="h-3 w-3/5 rounded-full bg-[#28292C]" />
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          );
          return wrapStream ? wrapStream(streamBody) : streamBody;
        })()}
      </div>

      {bottomDock}
    </div>
  );

  return slideHost ? createPortal(slideCanvas, slideHost) : slideCanvas;
}
