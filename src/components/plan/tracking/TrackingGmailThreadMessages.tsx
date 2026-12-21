"use client";

import React from "react";
import { SquarePen } from "lucide-react";
import { AiOverviewEmptyCtaBar } from "@/components/ui/AiOverviewShell";
import { ScrollableOverviewViewport } from "@/components/ui/ScrollableOverviewViewport";

export function TrackingGmailDisconnectedState({
  entityId,
  companyName,
}: {
  entityId: string;
  companyName: string;
}) {
  return (
    <div className="flex flex-col flex-1 min-h-0">
      <ScrollableOverviewViewport
        topOverview={
          <AiOverviewEmptyCtaBar
            scopeBadge="Gmail"
            ctaLabel="Connect @carebeau-enjoy.com"
            ctaHref="/api/plan/gmail/auth?mode=user&returnTo=%2Fradar%3Fview%3Dtracking"
          />
        }
        scrollClassName="flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-4 py-4 hide-scrollbar"
        contentClassName="flex flex-col gap-3 min-w-0"
        initialScrollToBottom={false}
        resetKey={`${entityId}:gmail:disconnected`}
      >
        <div className="rounded-2xl border border-[#3A3B3C] bg-[#1C1C1D] p-5 space-y-3 text-xs text-slate-300">
          <div className="flex items-center gap-2 font-semibold text-slate-100">
            <img
              src="/gmail-icon.svg"
              alt="Gmail"
              className="w-4 h-4 object-contain shrink-0"
            />
            <span>Connect Gmail</span>
          </div>
          <p className="text-slate-400 leading-relaxed">
            Connect your Export Gmail account to read full email threads with{" "}
            {companyName}, reply directly in-thread, and use AI email drafting.
          </p>
          <a
            href="/api/plan/gmail/auth?mode=user&returnTo=%2Fradar%3Fview%3Dtracking"
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#C7F33C] text-black font-bold text-[11px]"
          >
            <img
              src="/gmail-icon.svg"
              alt=""
              className="w-3.5 h-3.5 object-contain shrink-0"
            />
            <span>Connect @carebeau-enjoy.com Gmail</span>
          </a>
        </div>
      </ScrollableOverviewViewport>
    </div>
  );
}

export function TrackingGmailEmptyState({
  companyName,
  checkedEmail,
  matchedDomain,
  onCompose,
}: {
  companyName: string;
  checkedEmail?: string | null;
  matchedDomain?: string | null;
  onCompose: () => void;
}) {
  return (
    <div className="py-10 text-center space-y-3">
      <div className="w-10 h-10 rounded-full bg-[#1C1C1D] border border-[#3A3B3C] mx-auto flex items-center justify-center">
        <img
          src="/gmail-icon.svg"
          alt="Gmail"
          className="w-5 h-5 object-contain opacity-85"
        />
      </div>
      <div className="space-y-1">
        <p className="text-xs font-medium text-slate-200">
          No email history with {companyName} yet
        </p>
        <p className="text-[11px] text-slate-500">
          Checked {checkedEmail}
          {matchedDomain ? ` for @${matchedDomain}` : ""}
        </p>
      </div>
      <div className="flex items-center justify-center gap-2 pt-1">
        <button
          type="button"
          onClick={onCompose}
          className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-[#C7F33C]/12 border border-[#C7F33C]/25 hover:bg-[#C7F33C]/20 text-[#C7F33C] text-xs font-medium cursor-pointer transition-colors"
        >
          <SquarePen className="w-3.5 h-3.5" />
          <span>Compose Email</span>
        </button>
      </div>
    </div>
  );
}
