"use client";

import React from "react";
import { Download, ExternalLink, Paperclip } from "lucide-react";
import type { GmailInboundAttachment } from "@/lib/gmail/gmail-mime-core";
import { formatAttachmentBytes } from "@/lib/gmail/gmail-mime-core";
import type { GmailDriveFileLink } from "@/lib/gmail/gmail-rich-body-core";
import type { UnifiedGmailMessageItem } from "@/lib/gmail/unified-gmail-core";

function GoogleDriveMiniIcon() {
  return (
    <svg viewBox="0 0 24 24" className="w-4 h-4 shrink-0" aria-hidden="true">
      <path fill="#0066DA" d="M8.25 3.5h7.5l6 10.4-3.75 6.6H6l-3.75-6.6 6-10.4z" opacity="0" />
      <path fill="#EA4335" d="M18.3 14.3h-6.1l3.05 5.3h6.1z" />
      <path fill="#FBBC04" d="M15.25 3.7H9.15l6.1 10.6h6.1z" />
      <path fill="#4285F4" d="M8.85 14.3L5.8 19.6h9.45l-3.05-5.3z" />
      <path fill="#34A853" d="M9.15 3.7L2.75 14.8l3.05 4.8 6.4-11.1z" />
    </svg>
  );
}

interface Props {
  msg: UnifiedGmailMessageItem;
  driveFiles: GmailDriveFileLink[];
  buildAttachmentUrl: (
    msg: UnifiedGmailMessageItem,
    att: { attachmentId: string; fileName: string; mimeType: string },
    inline: boolean
  ) => string;
  onOpenLightbox: (items: Array<{ url: string; name?: string }>, index: number) => void;
}

/**
 * Renders Gmail-native inline image previews, Google Drive file cards, and downloadable
 * document chips cleanly inside UnifiedGmailThreadView (flat dark UI, zero shadows).
 */
export const GmailMessageMediaBlocks = React.memo(function GmailMessageMediaBlocks({
  msg,
  driveFiles,
  buildAttachmentUrl,
  onOpenLightbox,
}: Props) {
  const richAttachments: GmailInboundAttachment[] = msg.attachments ?? [];
  const imageAttachments = richAttachments.filter((a) =>
    a.mimeType.toLowerCase().startsWith("image/")
  );
  const nonImageAttachments = richAttachments.filter(
    (a) => !a.mimeType.toLowerCase().startsWith("image/")
  );

  if (
    imageAttachments.length === 0 &&
    nonImageAttachments.length === 0 &&
    driveFiles.length === 0 &&
    (!msg.attachmentNames || msg.attachmentNames.length === 0)
  ) {
    return null;
  }

  return (
    <div className="space-y-2 pt-1" data-annotation-ignore="true">
      {/* 1. Inline Image Previews (like real Gmail — click to zoom in Lightbox) */}
      {imageAttachments.length > 0 && (
        <div
          className={
            imageAttachments.length === 1
              ? "flex flex-col gap-2"
              : "grid grid-cols-2 gap-2"
          }
        >
          {imageAttachments.map((att, imgIdx) => {
            const previewUrl = buildAttachmentUrl(msg, att, true);
            const downloadUrl = buildAttachmentUrl(msg, att, false);
            const sizeText = formatAttachmentBytes(att.sizeBytes);
            return (
              <div
                key={att.attachmentId}
                className="rounded-xl border border-[#3A3B3C] bg-[#1C1C1D] overflow-hidden"
              >
                <button
                  type="button"
                  onClick={() =>
                    onOpenLightbox(
                      imageAttachments.map((i) => ({
                        url: buildAttachmentUrl(msg, i, true),
                        name: i.fileName,
                      })),
                      imgIdx
                    )
                  }
                  title={`Zoom ${att.fileName}`}
                  className="block w-full text-left cursor-zoom-in bg-[#18191A]"
                >
                  <img
                    src={previewUrl}
                    alt={att.fileName}
                    loading="lazy"
                    className={
                      imageAttachments.length === 1
                        ? "w-full max-h-[380px] object-contain mx-auto"
                        : "w-full h-40 object-cover"
                    }
                  />
                </button>
                <div className="px-2.5 py-1.5 border-t border-[#3A3B3C]/70 flex items-center justify-between gap-2 text-[11px]">
                  <span className="text-slate-300 truncate" title={att.fileName}>
                    {att.fileName}
                    {sizeText ? (
                      <span className="text-slate-500 ml-1.5">{sizeText}</span>
                    ) : null}
                  </span>
                  <a
                    href={downloadUrl}
                    download={att.fileName}
                    title={`Download ${att.fileName}`}
                    className="p-1 rounded-full text-slate-400 hover:text-[#C7F33C] hover:bg-[#3A3B3C] transition-colors shrink-0"
                  >
                    <Download className="w-3.5 h-3.5" />
                  </a>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* 2. Google Drive File Cards (parsed from Gmail plain-text Drive links) */}
      {driveFiles.length > 0 && (
        <div className="flex flex-col gap-1.5">
          {driveFiles.map((file) => (
            <a
              key={file.id}
              href={file.url}
              target="_blank"
              rel="noopener noreferrer"
              title={`Open ${file.fileName} in Google Drive`}
              className="group flex items-center justify-between gap-3 px-3 py-2 rounded-xl bg-[#252728] hover:bg-[#3A3B3C] border border-[#4E4F50] hover:border-[#C7F33C]/60 transition-colors max-w-full"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <GoogleDriveMiniIcon />
                <span className="text-[12px] font-medium text-sky-300 group-hover:text-sky-200 truncate">
                  {file.fileName}
                </span>
              </div>
              <ExternalLink className="w-3.5 h-3.5 text-slate-500 group-hover:text-slate-200 shrink-0" />
            </a>
          ))}
        </div>
      )}

      {/* 3. Non-Image File Attachments (PDF, Excel, Word, ZIP) */}
      {nonImageAttachments.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {nonImageAttachments.map((att) => {
            const isPdf = att.mimeType.toLowerCase() === "application/pdf";
            const sizeText = formatAttachmentBytes(att.sizeBytes);
            return (
              <a
                key={att.attachmentId}
                href={buildAttachmentUrl(msg, att, isPdf)}
                target={isPdf ? "_blank" : undefined}
                rel={isPdf ? "noopener noreferrer" : undefined}
                download={isPdf ? undefined : att.fileName}
                title={isPdf ? `Open ${att.fileName}` : `Download ${att.fileName}`}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#252728] hover:bg-[#3A3B3C] border border-[#4E4F50] text-[11px] text-slate-200 hover:text-[#C7F33C] transition-colors cursor-pointer max-w-full"
              >
                <Download className="w-3 h-3 text-slate-400 shrink-0" />
                <span className="truncate max-w-[200px]">{att.fileName}</span>
                {sizeText && (
                  <span className="text-[10px] text-slate-500 shrink-0">{sizeText}</span>
                )}
              </a>
            );
          })}
        </div>
      ) : richAttachments.length === 0 && msg.attachmentNames && msg.attachmentNames.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {msg.attachmentNames.map((fileName) => (
            <span
              key={fileName}
              className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border border-[#4E4F50] text-[11px] text-slate-300 max-w-full"
            >
              <Paperclip className="w-3 h-3 text-slate-400 shrink-0" />
              <span className="truncate">{fileName}</span>
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
});
