"use client";

import React, { useState } from "react";
import {
  AlertCircle,
  Download,
  ExternalLink,
  FileText,
  Image as ImageIcon,
  Mic,
  X,
} from "lucide-react";
import { LightboxShell } from "@/components/ui/overlays";
import type {
  AccountChatMessageDTO,
  AccountChatQuotedReplyDTO,
  WhatsAppReplyWindowInfo,
} from "@/lib/inbox/account-inbox-core";
import { ChatBubbleQuotedReplyBanner } from "./ChatBubbleActionMenu";

/**
 * Strips the synthetic `[File: foo.pdf]` / `[ไฟล์: foo.pdf]` prefix when the rich
 * file card already displays the filename, leaving only any real caption underneath.
 */
export function stripLeadingFileTag(text: string | null | undefined): string {
  return (text || "").replace(/^\[(?:File|ไฟล์):[^\]]+\]\s*/i, "").trim();
}

/**
 * WhatsApp-style embedded quoted reply preview rendered inside a chat bubble
 * when the message references an earlier message (`inReplyTo` / `context.id`).
 */
export const ChatBubbleQuotedReplyCard = React.memo(function ChatBubbleQuotedReplyCard({
  replyTo,
  isStaff,
}: {
  replyTo: AccountChatQuotedReplyDTO;
  isStaff: boolean;
}) {
  const preview =
    replyTo.textContent?.trim() ||
    (replyTo.messageType === "IMAGE"
      ? "Photo"
      : replyTo.messageType === "FILE"
        ? "Document"
        : replyTo.messageType === "AUDIO"
          ? "Voice note"
          : "Message");

  return (
    <div
      className={`mb-1 rounded-lg px-2.5 py-1.5 border-l-2 border-[#C7F33C] ${
        isStaff ? "bg-[#1F2715]" : "bg-[#17181A]"
      }`}
    >
      <p className="text-[11px] font-semibold text-[#C7F33C] truncate">
        {replyTo.senderDisplayName}
      </p>
      <p className="text-[11.5px] text-slate-300 line-clamp-2 flex items-center gap-1">
        {replyTo.messageType === "IMAGE" && (
          <ImageIcon className="w-3 h-3 text-slate-400 shrink-0" />
        )}
        {replyTo.messageType === "FILE" && (
          <FileText className="w-3 h-3 text-slate-400 shrink-0" />
        )}
        {replyTo.messageType === "AUDIO" && (
          <Mic className="w-3 h-3 text-slate-400 shrink-0" />
        )}
        <span className="truncate">{preview}</span>
      </p>
    </div>
  );
});

/**
 * Renders live WhatsApp media attachments (PNG/JPG inline image + canonical LightboxShell,
 * PDF / Document file card with open & download, and audio player) through our
 * authenticated `/api/whatsapp/media` proxy. Zero shadows, zero useEffect.
 */
export const ChatBubbleMediaBlock = React.memo(function ChatBubbleMediaBlock({
  msg,
}: {
  msg: AccountChatMessageDTO;
}) {
  const [imgFailed, setImgFailed] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);

  if (!msg.hasMedia || msg.isOptimistic) return null;

  const mediaSrc = `/api/whatsapp/media?messageId=${encodeURIComponent(msg.id)}`;
  const downloadSrc = `${mediaSrc}&download=1`;
  const mime = (msg.mediaMimeType || "").toLowerCase();
  const isImage = msg.messageType === "IMAGE" || mime.startsWith("image/");
  const isAudio = msg.messageType === "AUDIO" || mime.startsWith("audio/");
  const isPdf =
    mime.includes("pdf") || (msg.mediaFilename || "").toLowerCase().endsWith(".pdf");
  const filename = msg.mediaFilename || (isPdf ? "document.pdf" : "attachment");

  if (isImage) {
    if (imgFailed) {
      return (
        <div className="mt-1 px-3 py-2 rounded-xl bg-[#18191B] border border-[#3A3B3C] text-[11.5px] text-slate-400 flex items-center gap-2">
          <ImageIcon className="w-3.5 h-3.5 shrink-0" />
          <span>Image unavailable on WhatsApp server</span>
        </div>
      );
    }

    return (
      <>
        <div className="mt-1 overflow-hidden rounded-xl border border-white/10 bg-[#18191B] max-w-[260px]">
          <button
            type="button"
            onClick={() => setPreviewOpen(true)}
            className="block w-full cursor-pointer text-left"
            title="Click to zoom image"
          >
            <img
              src={mediaSrc}
              alt={filename}
              loading="lazy"
              onError={() => setImgFailed(true)}
              className="w-full max-h-[240px] object-cover block"
            />
          </button>
          <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 border-t border-white/10 bg-[#18191B]">
            <span className="text-[11px] text-slate-400 truncate">{filename}</span>
            <a
              href={downloadSrc}
              download={filename}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-[#C7F33C] hover:underline shrink-0"
              title="Download image"
            >
              <Download className="w-3 h-3" />
              <span>Save</span>
            </a>
          </div>
        </div>

        <LightboxShell
          isOpen={previewOpen}
          items={[{ url: mediaSrc, name: filename }]}
          currentIndex={0}
          onClose={() => setPreviewOpen(false)}
        />
      </>
    );
  }

  if (isAudio) {
    return (
      <div className="mt-1">
        <audio controls preload="none" src={mediaSrc} className="w-full max-w-[260px] h-9" />
      </div>
    );
  }

  return (
    <div className="mt-1 rounded-xl bg-[#18191B] border border-[#3A3B3C] p-2.5 flex items-center justify-between gap-2.5 max-w-[300px]">
      <div className="flex items-center gap-2.5 min-w-0">
        <div
          className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 text-[10px] font-bold tracking-wide ${
            isPdf
              ? "bg-rose-500/20 text-rose-300 border border-rose-500/30"
              : "bg-[#2A2C2F] text-slate-300 border border-[#3A3B3C]"
          }`}
        >
          {isPdf ? "PDF" : <FileText className="w-4 h-4" />}
        </div>
        <div className="min-w-0">
          <p className="text-[12.5px] font-medium text-slate-100 truncate" title={filename}>
            {filename}
          </p>
          <p className="text-[10.5px] text-slate-400 uppercase">
            {isPdf ? "PDF Document" : msg.mediaMimeType || "Document"}
          </p>
        </div>
      </div>

      <div className="flex items-center gap-1 shrink-0">
        {isPdf && (
          <a
            href={mediaSrc}
            target="_blank"
            rel="noopener noreferrer"
            className="p-1.5 rounded-lg bg-[#252728] hover:bg-[#3A3B3C] text-slate-300 hover:text-white transition-colors"
            title="Open PDF in new tab"
            aria-label={`Open ${filename}`}
          >
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        )}
        <a
          href={downloadSrc}
          download={filename}
          className="p-1.5 rounded-lg bg-[#252728] hover:bg-[#3A3B3C] text-[#C7F33C] transition-colors"
          title="Download file"
          aria-label={`Download ${filename}`}
        >
          <Download className="w-3.5 h-3.5" />
        </a>
      </div>
    </div>
  );
});

export const WhatsAppComposerBanner = React.memo(function WhatsAppComposerBanner({
  replyingTo,
  onCancelReply,
  sendError,
  onDismissError,
  transportConfigured,
  waWindow,
  waDeepLink,
}: {
  replyingTo: AccountChatMessageDTO | null;
  onCancelReply: () => void;
  sendError: string | null;
  onDismissError: () => void;
  transportConfigured: boolean;
  waWindow: WhatsAppReplyWindowInfo | null;
  waDeepLink: string | null;
}) {
  const showWindowClosed = Boolean(waWindow && waWindow.status !== "OPEN");
  if (!replyingTo && !sendError && transportConfigured && !showWindowClosed) {
    return null;
  }

  return (
    <div className="flex flex-col gap-1.5">
      {replyingTo && (
        <ChatBubbleQuotedReplyBanner message={replyingTo} onCancel={onCancelReply} />
      )}
      {sendError ? (
        <div className="flex items-center justify-between gap-2 px-1 text-[11.5px] text-rose-300">
          <div className="flex items-center gap-1.5 min-w-0">
            <AlertCircle className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate" title={sendError}>
              {sendError}
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {waDeepLink && (
              <a
                href={waDeepLink}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-[#C7F33C] font-medium hover:underline"
              >
                <span>Open WA</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            )}
            <button
              type="button"
              onClick={onDismissError}
              className="p-0.5 text-slate-400 hover:text-white cursor-pointer"
              aria-label="Dismiss error"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        </div>
      ) : !transportConfigured ? (
        <div className="flex items-center gap-2 px-1 text-[11.5px] text-amber-300">
          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
          <span>WhatsApp outbound credentials are not configured on this server.</span>
        </div>
      ) : showWindowClosed ? (
        <div className="flex items-center justify-between gap-2 px-1 text-[11.5px] text-slate-400">
          <span className="truncate">
            Meta 24h window closed — click Open WA to send via WhatsApp app &amp; reopen.
          </span>
          {waDeepLink && (
            <a
              href={waDeepLink}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-[#C7F33C] font-medium shrink-0 hover:underline"
            >
              <span>Open WA</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          )}
        </div>
      ) : null}
    </div>
  );
});
