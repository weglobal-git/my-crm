"use client";

import type React from "react";
import { useRef, useState } from "react";
import type { GmailOutgoingAttachment } from "@/lib/gmail/gmail-mime-core";
import {
  extractClipboardAttachableFiles,
  prepareOutgoingGmailFiles,
} from "@/lib/gmail/gmail-attachment-client";

interface UseGmailAttachmentsDndParams {
  enabled: boolean;
  onError: (message: string | null) => void;
}

/**
 * Manages outgoing Gmail attachments via:
 * - File / Photo picker
 * - Drag & Drop anywhere onto the composer (flicker-free depth tracking)
 * - Clipboard Paste (Cmd+V / Ctrl+V screenshots or Finder files)
 * - Auto-compressing large photos (>450 KB)
 *
 * Zero `useEffect` — purely event-driven state + refs.
 */
export function useGmailAttachmentsDnd({
  enabled,
  onError,
}: UseGmailAttachmentsDndParams) {
  const [attachments, setAttachments] = useState<GmailOutgoingAttachment[]>([]);
  const attachmentsRef = useRef<GmailOutgoingAttachment[]>([]);
  const dragDepthRef = useRef(0);
  const [isDragOver, setIsDragOver] = useState(false);
  const [isAttachingFiles, setIsAttachingFiles] = useState(false);

  const attachIncomingFiles = async (
    files: File[],
    options?: { fromClipboard?: boolean }
  ) => {
    if (!enabled || files.length === 0) return;
    onError(null);
    setIsAttachingFiles(true);
    try {
      const res = await prepareOutgoingGmailFiles(
        files,
        attachmentsRef.current,
        options
      );
      if (res.added.length > 0) {
        const next = [...attachmentsRef.current, ...res.added];
        attachmentsRef.current = next;
        setAttachments(next);
      }
      if (res.error) onError(res.error);
    } finally {
      setIsAttachingFiles(false);
    }
  };

  const handlePickFiles = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    void attachIncomingFiles(Array.from(fileList));
  };

  const removeAttachment = (idx: number) => {
    const next = attachmentsRef.current.filter((_, i) => i !== idx);
    attachmentsRef.current = next;
    setAttachments(next);
  };

  const hasTransferFiles = (e: React.DragEvent) =>
    Array.from(e.dataTransfer?.types ?? []).includes("Files");

  const handleDragEnter = (e: React.DragEvent) => {
    if (!enabled || !hasTransferFiles(e)) return;
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current += 1;
    setIsDragOver(true);
  };

  const handleDragOver = (e: React.DragEvent) => {
    if (!enabled || !hasTransferFiles(e)) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = "copy";
  };

  const handleDragLeave = (e: React.DragEvent) => {
    if (!enabled || !hasTransferFiles(e)) return;
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    const leftContainer =
      !e.relatedTarget ||
      !(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node);
    if (dragDepthRef.current === 0 || leftContainer) {
      dragDepthRef.current = 0;
      setIsDragOver(false);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    if (!enabled || !hasTransferFiles(e)) return;
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = 0;
    setIsDragOver(false);
    const dropped = Array.from(e.dataTransfer?.files ?? []);
    if (dropped.length > 0) void attachIncomingFiles(dropped);
  };

  const handlePaste = (e: React.ClipboardEvent) => {
    if (!enabled) return;
    const pastedFiles = extractClipboardAttachableFiles(e.clipboardData);
    if (pastedFiles.length === 0) return;
    e.preventDefault();
    void attachIncomingFiles(pastedFiles, { fromClipboard: true });
  };

  return {
    attachments,
    isDragOver,
    isAttachingFiles,
    handlePickFiles,
    removeAttachment,
    dndProps: {
      onDragEnter: handleDragEnter,
      onDragOver: handleDragOver,
      onDragLeave: handleDragLeave,
      onDrop: handleDrop,
      onPaste: handlePaste,
    },
  };
}
