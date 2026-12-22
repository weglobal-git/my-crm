"use client";

import React, { useCallback, useState } from "react";
import { ChevronDown, Copy, Languages, Loader2, Reply, X } from "lucide-react";
import type { AccountChatMessageDTO } from "@/lib/inbox/account-inbox-core";
import { shouldShowReaderTranslateToggle } from "@/components/ui/gmail/GmailMessageTranslateToggle";

// Session-level memory cache so toggling or re-opening a deal reuses Thai translations at 0 tokens.
const chatBubbleTranslationCache = new Map<string, string>();

export function shouldShowChatTranslateOption(text: string | null | undefined): boolean {
  return shouldShowReaderTranslateToggle(text);
}

export function useChatBubbleTranslations() {
  const [translatedById, setTranslatedById] = useState<Record<string, string>>({});
  const [visibleById, setVisibleById] = useState<Record<string, boolean>>({});
  const [loadingById, setLoadingById] = useState<Record<string, boolean>>({});
  const [errorById, setErrorById] = useState<Record<string, string | null>>({});

  const toggleTranslate = useCallback(
    async (params: { msgId: string; externalMessageId?: string | null; text: string }) => {
      const { msgId, externalMessageId, text } = params;
      const clean = text.trim();
      if (!clean) return;

      const cacheKey = (externalMessageId || msgId).trim();
      const existing = translatedById[msgId] ?? chatBubbleTranslationCache.get(cacheKey);
      if (existing) {
        if (!translatedById[msgId]) {
          setTranslatedById((prev) => ({ ...prev, [msgId]: existing }));
        }
        setVisibleById((prev) => ({ ...prev, [msgId]: !prev[msgId] }));
        setErrorById((prev) => ({ ...prev, [msgId]: null }));
        return;
      }

      setLoadingById((prev) => ({ ...prev, [msgId]: true }));
      setErrorById((prev) => ({ ...prev, [msgId]: null }));
      try {
        const res = await fetch("/api/gmail/translate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ messageId: cacheKey, text: clean }),
        });
        const data = (await res.json()) as {
          success?: boolean;
          translatedText?: string;
          error?: string;
        };
        if (!res.ok || !data.success || !data.translatedText) {
          throw new Error(data.error || "Translation failed");
        }
        chatBubbleTranslationCache.set(cacheKey, data.translatedText);
        setTranslatedById((prev) => ({ ...prev, [msgId]: data.translatedText! }));
        setVisibleById((prev) => ({ ...prev, [msgId]: true }));
      } catch (err) {
        setErrorById((prev) => ({
          ...prev,
          [msgId]: err instanceof Error ? err.message : "Could not translate message",
        }));
      } finally {
        setLoadingById((prev) => ({ ...prev, [msgId]: false }));
      }
    },
    [translatedById]
  );

  const hideTranslation = useCallback((msgId: string) => {
    setVisibleById((prev) => ({ ...prev, [msgId]: false }));
  }, []);

  return {
    translatedById,
    visibleById,
    loadingById,
    errorById,
    toggleTranslate,
    hideTranslation,
  };
}

export interface ChatBubbleActionMenuProps {
  isStaff: boolean;
  openUpward?: boolean;
  canReply: boolean;
  canCopy: boolean;
  canTranslate: boolean;
  isTranslatedVisible: boolean;
  isTranslating: boolean;
  onReply: () => void;
  onCopy: () => void;
  onToggleTranslate: () => void;
}

/**
 * WhatsApp-style hover chevron dropdown on chat bubbles (Reply, Copy, Translate).
 * Flat dark surface, zero shadows, zero useEffect, zero raw backdrop div.
 */
export const ChatBubbleActionMenu = React.memo(function ChatBubbleActionMenu({
  isStaff,
  openUpward = false,
  canReply,
  canCopy,
  canTranslate,
  isTranslatedVisible,
  isTranslating,
  onReply,
  onCopy,
  onToggleTranslate,
}: ChatBubbleActionMenuProps) {
  const [isOpen, setIsOpen] = useState(false);

  if (!canReply && !canCopy && !canTranslate) return null;

  return (
    <div
      className={`absolute top-1.5 right-1.5 z-20 transition-opacity ${
        isOpen || isTranslating
          ? "opacity-100"
          : "opacity-0 group-hover/bubble:opacity-100 focus-within:opacity-100"
      }`}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape") setIsOpen(false);
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setIsOpen(false);
        }
      }}
    >
      <button
        type="button"
        onClick={() => setIsOpen((v) => !v)}
        aria-expanded={isOpen}
        aria-label="Message actions"
        title="Message actions"
        className={`w-6 h-6 rounded-full flex items-center justify-center border border-white/10 transition-colors cursor-pointer ${
          isStaff
            ? "bg-[#2A331C] hover:bg-[#384426] text-slate-200"
            : "bg-[#1F2023] hover:bg-[#303235] text-slate-200"
        }`}
      >
        {isTranslating ? (
          <Loader2 className="w-3.5 h-3.5 animate-spin text-[#C7F33C]" />
        ) : (
          <ChevronDown
            className={`w-3.5 h-3.5 transition-transform ${isOpen ? "rotate-180" : ""}`}
          />
        )}
      </button>

      {isOpen && (
        <div
          role="menu"
          tabIndex={-1}
          aria-label="Message actions"
          className={`absolute right-0 ${
            openUpward ? "bottom-full mb-1" : "top-full mt-1"
          } z-30 w-36 rounded-xl bg-[#1C1C1D] border border-[#4E4F50] py-1 outline-none`}
        >
          {canReply && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setIsOpen(false);
                onReply();
              }}
              className="w-full px-3 py-1.5 text-left text-[12.5px] text-slate-200 hover:bg-[#303235] flex items-center gap-2.5 transition-colors cursor-pointer"
            >
              <Reply className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <span>Reply</span>
            </button>
          )}

          {canCopy && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setIsOpen(false);
                onCopy();
              }}
              className="w-full px-3 py-1.5 text-left text-[12.5px] text-slate-200 hover:bg-[#303235] flex items-center gap-2.5 transition-colors cursor-pointer"
            >
              <Copy className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <span>Copy</span>
            </button>
          )}

          {canTranslate && (
            <button
              type="button"
              role="menuitem"
              disabled={isTranslating}
              onClick={() => {
                setIsOpen(false);
                onToggleTranslate();
              }}
              className="w-full px-3 py-1.5 text-left text-[12.5px] text-slate-200 hover:bg-[#303235] flex items-center gap-2.5 transition-colors cursor-pointer disabled:opacity-50"
            >
              <Languages className="w-3.5 h-3.5 text-[#C7F33C] shrink-0" />
              <span>{isTranslatedVisible ? "Hide Thai" : "Translate"}</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
});

export const ChatBubbleTranslationBlock = React.memo(function ChatBubbleTranslationBlock({
  translatedText,
  error,
  onHide,
}: {
  translatedText?: string;
  error?: string | null;
  onHide: () => void;
}) {
  if (error) {
    return (
      <p className="mt-1.5 pt-1.5 border-t border-white/10 text-[11px] text-rose-300">
        {error}
      </p>
    );
  }
  if (!translatedText) return null;
  return (
    <div className="mt-1.5 pt-1.5 border-t border-white/10 space-y-1">
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1 text-[10px] font-medium text-[#C7F33C]">
          <Languages className="w-3 h-3" />
          <span>Thai</span>
        </span>
        <button
          type="button"
          onClick={onHide}
          className="text-[10px] text-slate-400 hover:text-slate-200 transition-colors cursor-pointer"
        >
          Hide
        </button>
      </div>
      <p className="text-[12.5px] leading-[1.6] whitespace-pre-wrap break-words text-slate-200">
        {translatedText}
      </p>
    </div>
  );
});

export const ChatBubbleQuotedReplyBanner = React.memo(function ChatBubbleQuotedReplyBanner({
  message,
  onCancel,
}: {
  message: AccountChatMessageDTO;
  onCancel: () => void;
}) {
  const preview =
    message.textContent?.trim() ||
    message.transcriptOrOcr?.trim() ||
    `[${message.messageType.toLowerCase()}]`;

  return (
    <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[#1C1C1D] border-l-2 border-[#C7F33C]">
      <div className="min-w-0 flex-1">
        <p className="text-[11px] font-medium text-[#C7F33C] truncate">
          Replying to {message.senderDisplayName}
        </p>
        <p className="text-[11.5px] text-slate-300 truncate">{preview}</p>
      </div>
      <button
        type="button"
        onClick={onCancel}
        aria-label="Cancel reply"
        title="Cancel reply"
        className="p-1 rounded-full text-slate-400 hover:text-slate-100 hover:bg-[#303235] transition-colors cursor-pointer shrink-0"
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );
});
