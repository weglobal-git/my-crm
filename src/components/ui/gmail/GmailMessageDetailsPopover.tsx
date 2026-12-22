"use client";

import React, { useState } from "react";
import { ChevronDown } from "lucide-react";

interface Props {
  from: string;
  to: string;
  cc?: string | null;
  date: string;
  subject: string;
  mailboxEmail?: string | null;
  displayTo: string;
}

function formatFullGmailDate(raw: string): string {
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw;
  return d.toLocaleString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Bangkok",
  });
}

function extractSenderDomain(fromRaw: string): string | null {
  const m = fromRaw.match(/@([A-Za-z0-9.-]+\.[A-Za-z]{2,})/);
  return m ? m[1].toLowerCase() : null;
}

/**
 * Gmail-style "to ... ▾" expandable header details popover (from / to / cc / date / subject / mailed-by).
 * Flat dark surface, zero shadows, zero useEffect.
 */
export const GmailMessageDetailsPopover = React.memo(function GmailMessageDetailsPopover({
  from,
  to,
  cc,
  date,
  subject,
  mailboxEmail,
  displayTo,
}: Props) {
  const [isOpen, setIsOpen] = useState(false);
  const mailedBy = extractSenderDomain(from) || mailboxEmail || null;

  return (
    <div
      className="relative inline-flex items-center max-w-full"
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
        title="Show email details"
        className="inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-slate-200 transition-colors cursor-pointer max-w-full"
      >
        <span className="truncate">
          to {displayTo}
          {cc ? ` · cc ${cc}` : ""}
        </span>
        <ChevronDown
          className={`w-3 h-3 shrink-0 text-slate-500 transition-transform ${
            isOpen ? "rotate-180 text-slate-300" : ""
          }`}
        />
      </button>

      {isOpen && (
        <div
          role="region"
          tabIndex={-1}
          aria-label="Email message details"
          className="absolute left-0 top-full mt-1.5 z-30 w-[min(360px,82vw)] rounded-xl bg-[#1C1C1D] border border-[#4E4F50] px-3.5 py-2.5 text-[11.5px] leading-relaxed outline-none"
        >
          <dl className="grid grid-cols-[64px_1fr] gap-x-2.5 gap-y-1.5">
            <dt className="text-right text-slate-500 shrink-0">from:</dt>
            <dd className="text-slate-100 font-medium break-all">{from || "—"}</dd>

            <dt className="text-right text-slate-500 shrink-0">to:</dt>
            <dd className="text-slate-200 break-all">{to || "—"}</dd>

            {cc && (
              <>
                <dt className="text-right text-slate-500 shrink-0">cc:</dt>
                <dd className="text-slate-200 break-all">{cc}</dd>
              </>
            )}

            <dt className="text-right text-slate-500 shrink-0">date:</dt>
            <dd className="text-slate-200 tabular-nums">{formatFullGmailDate(date)}</dd>

            <dt className="text-right text-slate-500 shrink-0">subject:</dt>
            <dd className="text-slate-200 break-words">{subject || "(No subject)"}</dd>

            {mailedBy && (
              <>
                <dt className="text-right text-slate-500 shrink-0">mailed-by:</dt>
                <dd className="text-slate-300 break-all">{mailedBy}</dd>
              </>
            )}

            {mailboxEmail && (
              <>
                <dt className="text-right text-slate-500 shrink-0">mailbox:</dt>
                <dd className="text-slate-400 break-all">{mailboxEmail}</dd>
              </>
            )}
          </dl>
        </div>
      )}
    </div>
  );
});
