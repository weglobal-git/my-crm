"use client";

import React, { useState } from "react";
import { Bold, Check, Italic, Link2, List, ListOrdered, X } from "lucide-react";

export type UnifiedGmailFormatAction =
  | "bold"
  | "italic"
  | "bullet"
  | "numbered"
  | "link";

export interface UnifiedGmailFormattingStripProps {
  onApplyFormat: (action: UnifiedGmailFormatAction, linkPayload?: { label: string; url: string }) => void;
}

/**
 * Compact 1-row Gmail-style formatting bar (hidden until `Aa` is clicked — 0px height at rest).
 * Applies clean Markdown syntax that our Rich MIME builder compiles into standard HTML emails.
 */
export function UnifiedGmailFormattingStrip({
  onApplyFormat,
}: UnifiedGmailFormattingStripProps) {
  const [isLinking, setIsLinking] = useState(false);
  const [linkLabel, setLinkLabel] = useState("");
  const [linkUrl, setLinkUrl] = useState("");

  const handleInsertLink = () => {
    const cleanUrl = linkUrl.trim();
    if (!cleanUrl) return;
    const normalizedUrl =
      /^https?:\/\//i.test(cleanUrl) || /^mailto:/i.test(cleanUrl)
        ? cleanUrl
        : `https://${cleanUrl}`;
    onApplyFormat("link", {
      label: linkLabel.trim() || cleanUrl.replace(/^https?:\/\//i, ""),
      url: normalizedUrl,
    });
    setLinkLabel("");
    setLinkUrl("");
    setIsLinking(false);
  };

  if (isLinking) {
    return (
      <div className="px-3 py-1.5 border-t border-[#3A3B3C]/45 bg-[#252728]/40 flex items-center gap-1.5 text-xs">
        <Link2 className="w-3.5 h-3.5 text-[#8AB4F8] shrink-0" />
        <input
          type="text"
          value={linkLabel}
          onChange={(e) => setLinkLabel(e.target.value)}
          placeholder="Text (optional)"
          className="w-28 bg-[#1C1C1D] border border-[#3A3B3C] focus:border-[#8AB4F8] rounded-md px-2 py-1 text-[11.5px] text-slate-100 placeholder-slate-500 outline-none"
        />
        <input
          type="text"
          autoFocus
          value={linkUrl}
          onChange={(e) => setLinkUrl(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              handleInsertLink();
            } else if (e.key === "Escape") {
              setIsLinking(false);
            }
          }}
          placeholder="https://www.carebeau-enjoy.com"
          className="flex-1 min-w-0 bg-[#1C1C1D] border border-[#3A3B3C] focus:border-[#8AB4F8] rounded-md px-2 py-1 text-[11.5px] text-slate-100 placeholder-slate-500 outline-none"
        />
        <button
          type="button"
          disabled={!linkUrl.trim()}
          onClick={handleInsertLink}
          title="Insert link"
          className="p-1 rounded-md bg-[#C7F33C] text-black disabled:opacity-40 cursor-pointer"
        >
          <Check className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => setIsLinking(false)}
          aria-label="Cancel link"
          className="p-1 rounded-md text-slate-400 hover:text-white cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    );
  }

  return (
    <div className="px-3 py-1 border-t border-[#3A3B3C]/45 bg-[#252728]/35 flex items-center gap-1">
      <button
        type="button"
        onClick={() => onApplyFormat("bold")}
        title="Bold (**text**)"
        aria-label="Bold"
        className="p-1.5 rounded-md text-slate-300 hover:text-white hover:bg-[#3A3B3C] transition-colors cursor-pointer"
      >
        <Bold className="w-3.5 h-3.5" />
      </button>
      <button
        type="button"
        onClick={() => onApplyFormat("italic")}
        title="Italic (*text*)"
        aria-label="Italic"
        className="p-1.5 rounded-md text-slate-300 hover:text-white hover:bg-[#3A3B3C] transition-colors cursor-pointer"
      >
        <Italic className="w-3.5 h-3.5" />
      </button>
      <span className="w-px h-3.5 bg-[#3A3B3C] mx-0.5" aria-hidden="true" />
      <button
        type="button"
        onClick={() => onApplyFormat("bullet")}
        title="Bullet list"
        aria-label="Bullet list"
        className="p-1.5 rounded-md text-slate-300 hover:text-white hover:bg-[#3A3B3C] transition-colors cursor-pointer"
      >
        <List className="w-3.5 h-3.5" />
      </button>
      <button
        type="button"
        onClick={() => onApplyFormat("numbered")}
        title="Numbered list"
        aria-label="Numbered list"
        className="p-1.5 rounded-md text-slate-300 hover:text-white hover:bg-[#3A3B3C] transition-colors cursor-pointer"
      >
        <ListOrdered className="w-3.5 h-3.5" />
      </button>
      <span className="w-px h-3.5 bg-[#3A3B3C] mx-0.5" aria-hidden="true" />
      <button
        type="button"
        onClick={() => setIsLinking(true)}
        title="Insert link"
        aria-label="Insert link"
        className="p-1.5 rounded-md text-slate-300 hover:text-white hover:bg-[#3A3B3C] transition-colors cursor-pointer"
      >
        <Link2 className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}
