"use client";

import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Loader2, Send } from "lucide-react";

/**
 * Canonical pill action button inside the Activity-style bottom chat box
 * (matches ActivityFeedTab's "✦ Rewrite" pill).
 */
export const DRAWER_CHAT_PILL_BUTTON_CLASS =
  "h-7 px-2 rounded-full flex items-center gap-1 transition-colors cursor-pointer text-[11px] font-medium bg-[#28292C] hover:bg-[#4E4F50] text-slate-200 shrink-0 disabled:opacity-40 disabled:cursor-not-allowed";

/**
 * Canonical icon action button inside the Activity-style bottom chat box
 * (matches ActivityFeedTab's Attach / Due Date buttons).
 */
export const DRAWER_CHAT_ICON_BUTTON_CLASS =
  "w-7 h-7 rounded-full flex items-center justify-center transition-colors cursor-pointer hover:bg-[#4E4F50] text-slate-300 shrink-0 disabled:opacity-40 disabled:cursor-not-allowed";

export interface DrawerChatDockProps {
  /** Optional portal element ID (e.g. "deal-panel-activity-dock") for full-width drawer docking. */
  dockPortalId?: string;
  /** Optional compact status/warning/chip bar rendered right above the chat box inside the dock. */
  topBanner?: React.ReactNode;
  /** Compact action buttons rendered on the left side inside the chat box (e.g. AI Reply, Compose). */
  leftActions?: React.ReactNode;
  /** Read-only bar mode (used for LINE AI Listening where sending is disabled). */
  readOnly?: boolean;
  /** Status copy rendered inside the bar when readOnly is true. */
  readOnlyText?: string;
  /** Controlled textarea value (interactive mode). */
  value?: string;
  onChange?: (val: string) => void;
  onSubmit?: () => void;
  placeholder?: string;
  disabled?: boolean;
  isSending?: boolean;
  /**
   * When true (default, chat tabs like WhatsApp / AI Mode): Enter submits, Shift+Enter inserts newline.
   * When false (email quick-reply): Enter inserts newline, Cmd/Ctrl+Enter submits.
   */
  submitOnEnter?: boolean;
  /** Optional flag enabling Send even with empty text (e.g. queued highlight annotations). */
  allowEmptySubmit?: boolean;
  sendTitle?: string;
  sendAriaLabel?: string;
  inputRef?: React.RefObject<HTMLTextAreaElement | null>;
}

function adjustHeight(el: HTMLTextAreaElement | null) {
  if (!el) return;
  el.style.height = "auto";
  el.style.height = `${Math.min(el.scrollHeight, 120)}px`;
}

/**
 * Unified Activity-Style Bottom Chat Dock shared across Pipeline & Contact drawer tabs
 * (WhatsApp, LINE, Gmail quick-reply, AI Mode) to guarantee identical geometry, surface,
 * focus ring, auto-expanding textarea, and lime Send icon everywhere.
 */
export function DrawerChatDock({
  dockPortalId,
  topBanner,
  leftActions,
  readOnly = false,
  readOnlyText,
  value = "",
  onChange,
  onSubmit,
  placeholder = "Write a message...",
  disabled = false,
  isSending = false,
  submitOnEnter = true,
  allowEmptySubmit = false,
  sendTitle = "Send (Enter)",
  sendAriaLabel = "Send message",
  inputRef,
}: DrawerChatDockProps) {
  const internalRef = useRef<HTMLTextAreaElement | null>(null);
  const textareaRef = inputRef ?? internalRef;
  const [dockEl, setDockEl] = useState<HTMLElement | null>(null);

  useEffect(() => {
    if (!dockPortalId) {
      queueMicrotask(() => setDockEl(null));
      return;
    }
    queueMicrotask(() => {
      setDockEl(document.getElementById(dockPortalId));
    });
  }, [dockPortalId]);

  useEffect(() => {
    if (!readOnly && textareaRef.current) {
      if (!value) {
        textareaRef.current.style.height = "auto";
      } else {
        adjustHeight(textareaRef.current);
      }
    }
  }, [value, readOnly, textareaRef]);

  const hasContent = Boolean(value.trim()) || allowEmptySubmit;

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== "Enter") return;

    if (submitOnEnter) {
      if (e.shiftKey) {
        setTimeout(() => adjustHeight(textareaRef.current), 0);
        return;
      }
      const isMobileDevice =
        typeof window !== "undefined" &&
        ("ontouchstart" in window || navigator.maxTouchPoints > 0) &&
        window.innerWidth < 768;

      if (!isMobileDevice) {
        e.preventDefault();
        if (!disabled && !isSending && hasContent) {
          onSubmit?.();
        }
      } else {
        setTimeout(() => adjustHeight(textareaRef.current), 0);
      }
      return;
    }

    // Email mode: Cmd/Ctrl + Enter submits; plain Enter adds newline
    if (e.metaKey || e.ctrlKey) {
      e.preventDefault();
      if (!disabled && !isSending && hasContent) {
        onSubmit?.();
      }
    } else {
      setTimeout(() => adjustHeight(textareaRef.current), 0);
    }
  };

  const dockContent = (
    <div className="bg-[#252728] border-t border-[#1C1C1D] shrink-0 z-10 flex flex-col gap-1.5 relative w-full p-2.5 pt-2">
      {topBanner}

      {readOnly ? (
        <div className="flex items-center gap-1.5 bg-[#3A3B3C]/55 px-2 py-1.5 border border-[#4E4F50]/60 rounded-xl min-h-[42px]">
          {leftActions && (
            <div className="flex items-center shrink-0 h-7 gap-0.5">{leftActions}</div>
          )}
          <span className="flex-1 pl-1 text-[13px] text-slate-400 truncate">
            {readOnlyText || "Read-only"}
          </span>
        </div>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!disabled && !isSending && hasContent) {
              onSubmit?.();
            }
          }}
          className="flex items-end gap-1 bg-[#3A3B3C] px-2 py-1.5 border border-[#4E4F50] focus-within:border-[#C7F33C] rounded-xl transition-all"
        >
          {leftActions && (
            <div className="flex items-center shrink-0 h-7 self-end gap-0.5">
              {leftActions}
            </div>
          )}

          <textarea
            ref={textareaRef}
            rows={1}
            value={value}
            onChange={(e) => {
              onChange?.(e.target.value);
              adjustHeight(e.target);
            }}
            onKeyDown={handleKeyDown}
            disabled={disabled || isSending}
            placeholder={placeholder}
            style={{ height: "auto", minHeight: "28px", maxHeight: "120px" }}
            className="flex-1 bg-transparent border-none pl-1 text-white text-[16px] focus:outline-none placeholder:text-slate-400 min-w-0 resize-none overflow-y-auto leading-5 hide-scrollbar py-1 disabled:opacity-50"
          />

          {isSending ? (
            <div className="w-7 h-7 flex items-center justify-center shrink-0 self-end">
              <Loader2 className="w-4 h-4 animate-spin text-[#C7F33C]" />
            </div>
          ) : hasContent ? (
            <button
              type="submit"
              disabled={disabled || isSending}
              className="w-7 h-7 flex items-center justify-center shrink-0 rounded-full transition-colors cursor-pointer self-end text-[#C7F33C] hover:bg-black/20 disabled:opacity-40 disabled:cursor-not-allowed"
              title={sendTitle}
              aria-label={sendAriaLabel}
            >
              <Send className="w-4 h-4" />
            </button>
          ) : null}
        </form>
      )}
    </div>
  );

  return dockEl ? createPortal(dockContent, dockEl) : dockContent;
}
