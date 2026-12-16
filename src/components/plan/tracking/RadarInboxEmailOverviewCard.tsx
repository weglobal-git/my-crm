"use client";

import React, { useState } from "react";
import useSWR from "swr";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Ban,
  Check,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Loader2,
  Mail,
  Send,
  Sparkles,
} from "lucide-react";

export interface InboxEmailItem {
  id: string;
  gmailThreadId?: string | null;
  sourceType: string;
  fromEmail: string;
  senderName: string | null;
  companyName: string | null;
  countryCode: string | null;
  phone: string | null;
  topic: string | null;
  subject: string;
  snippet: string;
  aiCategory: string;
  aiScore: number;
  aiReasonTh: string;
  replyStatus: string;
  repliedAt: string | null;
  repliedByEmail: string | null;
  aiDraftText: string | null;
  finalSentText: string | null;
  sentAt: string | null;
  linkedEntityId: string | null;
  crmCompanyId: string | null;
  isBackfill: boolean;
  emailDate: string;
}

interface FullEmailResponse {
  id: string;
  fullBody: string;
  to: string | null;
  cc: string | null;
}

interface RadarInboxEmailOverviewCardProps {
  item: InboxEmailItem;
  connectedEmail?: string | null;
  onBack: () => void;
  onNotice: (msg: string) => void;
  onChanged: () => Promise<void>;
}

const fetchFullEmail = async (url: string): Promise<FullEmailResponse> => {
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) throw new Error("Failed to load full email");
  return (await res.json()) as FullEmailResponse;
};

function GeminiFourPointStar({ className = "w-3.5 h-3.5" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
      <path
        d="M12 2C12.7 7.1 16.9 11.3 22 12C16.9 12.7 12.7 16.9 12 22C11.3 16.9 7.1 12.7 2 12C7.1 11.3 11.3 7.1 12 2Z"
        fill="#8AB4F8"
      />
    </svg>
  );
}

export function formatInboxDate(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);
}

export function formatInboxCategoryLabel(cat: string): string {
  if (cat === "B2B_BUYER_LEAD") return "B2B Lead";
  if (cat === "RETAIL_SMALL_ORDER") return "Retail";
  if (cat === "PARTNER_SERVICE") return "Partner";
  if (cat === "OPERATIONAL_EXISTING") return "Operational";
  return "Inbound";
}

function defaultReplySubject(item: InboxEmailItem): string {
  if (item.sourceType === "WEBFLOW_FORM") {
    return `Re: Your Carebeau Inquiry (${item.topic || "SB Interlab"})`;
  }
  return /^re:/i.test(item.subject) ? item.subject : `Re: ${item.subject}`;
}

/**
 * Full-height slide-in detail page for an inbound email:
 * - Top back navigation bar
 * - Scrollable Summary + collapsible FULL Gmail message body (loaded on-demand)
 * - Sticky bottom pill composer (/draft, /done, /leads, TH, Send)
 */
export function RadarInboxEmailOverviewCard({
  item,
  connectedEmail,
  onBack,
  onNotice,
  onChanged,
}: RadarInboxEmailOverviewCardProps) {
  const [prevItemId, setPrevItemId] = useState(item.id);
  const [showEmailContent, setShowEmailContent] = useState(false);
  const [composerMode, setComposerMode] = useState<"prompt" | "reply">(
    item.aiDraftText ? "reply" : "prompt"
  );
  const [guidance, setGuidance] = useState("");
  const [draftSubject, setDraftSubject] = useState(defaultReplySubject(item));
  const [draftBody, setDraftBody] = useState(item.aiDraftText || "");
  const [draftBodyTh, setDraftBodyTh] = useState("");
  const [draftStrategyTh, setDraftStrategyTh] = useState("");
  const [showThaiPreview, setShowThaiPreview] = useState(false);
  const [isDrafting, setIsDrafting] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [isActing, setIsActing] = useState(false);

  if (item.id !== prevItemId) {
    setPrevItemId(item.id);
    setShowEmailContent(false);
    setComposerMode(item.aiDraftText ? "reply" : "prompt");
    setDraftSubject(defaultReplySubject(item));
    setDraftBody(item.aiDraftText || "");
    setDraftBodyTh("");
    setDraftStrategyTh("");
    setGuidance("");
    setShowThaiPreview(false);
  }

  // On-demand full untruncated Gmail body fetch ONLY when user clicks "Show email"
  const { data: fullEmailData, isLoading: isLoadingFullEmail } =
    useSWR<FullEmailResponse>(
      showEmailContent
        ? `/api/plan/inbound-inbox?fullLogId=${encodeURIComponent(item.id)}`
        : null,
      fetchFullEmail,
      { revalidateOnFocus: false, dedupingInterval: 60_000 }
    );

  const handleDraftReply = async (instruction?: string) => {
    setIsDrafting(true);
    try {
      const res = await fetch("/api/plan/inbound-inbox", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "DRAFT_REPLY",
          logId: item.id,
          guidance: (instruction ?? guidance).trim() || null,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        onNotice(json.error || "Unable to draft reply");
        return;
      }
      setDraftSubject(json.draft.subject);
      setDraftBody(json.draft.bodyEn);
      setDraftBodyTh(json.draft.bodyTh || "");
      setDraftStrategyTh(json.draft.strategyTh || "");
      setComposerMode("reply");
      setGuidance("");
    } finally {
      setIsDrafting(false);
    }
  };

  const handleSendReply = async () => {
    if (!draftBody.trim() || isSending) return;
    setIsSending(true);
    try {
      const res = await fetch("/api/plan/inbound-inbox", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "SEND_REPLY",
          logId: item.id,
          to: item.fromEmail,
          subject: (draftSubject || defaultReplySubject(item)).trim(),
          body: draftBody.trim(),
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        onNotice(json.error || "Unable to send Gmail reply");
        if (json.blockedAlreadyReplied) {
          await onChanged();
        }
        return;
      }
      onNotice(
        json.learnedFromEdit
          ? `Sent to ${item.fromEmail} · Learned new reply rule`
          : `Sent to ${item.fromEmail}`
      );
      setComposerMode("prompt");
      setDraftBody("");
      setDraftBodyTh("");
      setDraftStrategyTh("");
      await onChanged();
    } finally {
      setIsSending(false);
    }
  };

  const handleQuickAction = async (
    action: "MARK_DONE" | "REOPEN" | "PROMOTE_TO_LEADS" | "MUTE_DOMAIN"
  ) => {
    setIsActing(true);
    try {
      const res = await fetch("/api/plan/inbound-inbox", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, logId: item.id }),
      });
      const json = await res.json();
      if (res.ok) {
        onNotice(
          action === "PROMOTE_TO_LEADS"
            ? `Promoted ${json.companyName} to B2B Leads`
            : action === "MUTE_DOMAIN"
              ? `Muted ${json.mutedTarget} (0 tokens next time · ${json.cleanedLogsCount ?? 0} hidden)`
              : action === "MARK_DONE"
                ? "Marked as handled"
                : "Reopened to Needs Reply"
        );
        await onChanged();
        if (action === "MARK_DONE" || action === "MUTE_DOMAIN") onBack();
      }
    } finally {
      setIsActing(false);
    }
  };

  const displayName = item.companyName || item.senderName || item.fromEmail;
  const authQuery = connectedEmail
    ? `?authuser=${encodeURIComponent(connectedEmail)}`
    : "";
  const gmailDirectUrl = item.gmailThreadId
    ? `https://mail.google.com/mail/${authQuery}#all/${encodeURIComponent(item.gmailThreadId)}`
    : `https://mail.google.com/mail/${authQuery}#search/${encodeURIComponent(item.fromEmail)}`;

  return (
    <div className="flex flex-col flex-1 min-h-0 h-full">
      {/* Detail Sub-Header with Back Button & Direct Gmail Thread Link */}
      <div className="flex items-center justify-between gap-2 px-4 py-2 border-b border-[#1C1C1D] bg-[#252728] shrink-0 min-h-[44px]">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-300 hover:text-white transition-colors cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Back</span>
        </button>

        <div className="flex items-center gap-2.5 min-w-0">
          <span className="text-[11px] text-[#9AA0A6] tabular-nums truncate">
            {formatInboxDate(item.emailDate)}
          </span>
          <a
            href={gmailDirectUrl}
            target="_blank"
            rel="noopener noreferrer"
            title="Open original email thread in Gmail"
            className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md text-[11px] font-medium text-[#BDC1C6] hover:text-white hover:bg-[#3A3B3C] transition-colors shrink-0"
          >
            <img
              src="/gmail-icon.svg"
              alt=""
              className="w-3.5 h-3.5 object-contain shrink-0"
            />
            <span>Open in Gmail</span>
            <ExternalLink className="w-3 h-3 text-[#9AA0A6]" />
          </a>
        </div>
      </div>

      {/* Scrollable Content Area */}
      <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-5 py-4 space-y-4 hide-scrollbar">
        {/* Title & Subject */}
        <div className="space-y-1">
          <div className="flex items-center gap-2 min-w-0">
            <h3 className="text-[15px] font-semibold text-[#E8EAED] leading-snug">
              {displayName}
            </h3>
            {item.countryCode && (
              <span className="text-xs text-[#9AA0A6] shrink-0">
                {item.countryCode}
              </span>
            )}
          </div>
          <div className="text-[13px] text-[#D2D5DA] leading-snug">
            {item.subject}
          </div>
        </div>

        {/* Summary Section (Exact /pipeline Google AI typography, zero block bg) */}
        <div className="pt-3 border-t border-[#323438]/70 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <GeminiFourPointStar className="w-3.5 h-3.5 shrink-0" />
              <span className="text-[13px] font-semibold text-[#E8EAED]">
                Summary
              </span>
            </div>

            <button
              type="button"
              onClick={() => setShowEmailContent((v) => !v)}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium text-[#9AA0A6] hover:text-[#E8EAED] hover:bg-white/[0.05] transition-colors cursor-pointer"
            >
              <span>{showEmailContent ? "Hide email" : "Show full email"}</span>
              {showEmailContent ? (
                <ChevronUp className="w-3.5 h-3.5" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" />
              )}
            </button>
          </div>

          <p className="text-[13px] leading-[1.7] text-[#E8EAED]">
            <mark className="bg-[#23437D] text-[#E8F0FE] rounded-[4px] px-1.5 py-0.5 font-normal">
              {formatInboxCategoryLabel(item.aiCategory)}
              {item.aiScore > 0 ? ` · Score ${item.aiScore}` : ""}
              {item.replyStatus === "REPLIED_BY_SALES"
                ? " · Replied"
                : item.replyStatus === "MARKED_DONE"
                  ? " · Done"
                  : " · Unreplied"}
            </mark>
            <span className="inline-flex items-center gap-1 ml-1.5 px-2 py-0.5 rounded-full bg-[#303134] text-[11px] font-medium text-[#BDC1C6] align-middle leading-none">
              {item.sourceType === "INBOUND_GMAIL" ? (
                <img
                  src="/gmail-icon.svg"
                  alt=""
                  className="w-3 h-3 object-contain shrink-0"
                />
              ) : (
                <Mail className="w-3 h-3 text-[#9AA0A6] shrink-0" />
              )}
              <span>{item.sourceType === "WEBFLOW_FORM" ? "Form" : "Gmail"}</span>
            </span>
          </p>

          <ul className="flex flex-col gap-2 pl-1">
            <li className="text-[13px] leading-[1.65] text-[#D2D5DA] flex items-start gap-2">
              <span className="text-[#9AA0A6] mt-0.5 select-none shrink-0">•</span>
              <div className="min-w-0">
                <span className="font-semibold text-[#E8EAED]">Summary: </span>
                <span>{item.aiReasonTh}</span>
              </div>
            </li>
            <li className="text-[13px] leading-[1.65] text-[#D2D5DA] flex items-start gap-2">
              <span className="text-[#9AA0A6] mt-0.5 select-none shrink-0">•</span>
              <div className="min-w-0">
                <span className="font-semibold text-[#E8EAED]">Sender: </span>
                <span>
                  {item.senderName ? `${item.senderName} · ` : ""}
                  {item.fromEmail}
                  {item.phone ? ` · ${item.phone}` : ""}
                </span>
              </div>
            </li>
            {item.replyStatus === "REPLIED_BY_SALES" && item.repliedAt && (
              <li className="text-[13px] leading-[1.65] text-[#D2D5DA] flex items-start gap-2">
                <span className="text-[#9AA0A6] mt-0.5 select-none shrink-0">•</span>
                <div className="min-w-0">
                  <span className="font-semibold text-[#E8EAED]">Replied: </span>
                  <span>
                    {item.repliedByEmail || "Sales"} ·{" "}
                    {formatInboxDate(item.repliedAt)}
                  </span>
                </div>
              </li>
            )}
            {draftStrategyTh && (
              <li className="text-[13px] leading-[1.65] text-[#D2D5DA] flex items-start gap-2">
                <span className="text-[#9AA0A6] mt-0.5 select-none shrink-0">•</span>
                <div className="min-w-0">
                  <span className="font-semibold text-[#E8EAED]">
                    Recommendation:{" "}
                  </span>
                  <span>{draftStrategyTh}</span>
                </div>
              </li>
            )}
          </ul>
        </div>

        {/* Collapsible FULL Email Message (collapsed by default, full untruncated body when expanded) */}
        {showEmailContent && (
          <div className="pt-3 border-t border-[#323438]/70 space-y-2">
            <div className="flex items-center justify-between gap-2 text-[11px] text-[#9AA0A6]">
              <span className="truncate">
                From: <span className="text-[#E8EAED]">{item.fromEmail}</span>
              </span>
              {fullEmailData?.to && (
                <span className="truncate">To: {fullEmailData.to}</span>
              )}
            </div>
            {isLoadingFullEmail ? (
              <div className="flex items-center gap-2 py-3 text-xs text-[#9AA0A6]">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#8AB4F8]" />
                <span>Loading full email message from Gmail...</span>
              </div>
            ) : (
              <div className="pl-3 border-l border-[#3C4043] text-[12.5px] leading-[1.7] text-[#D2D5DA] whitespace-pre-wrap break-words">
                {fullEmailData?.fullBody || item.snippet}
              </div>
            )}
          </div>
        )}

        {/* Thai Translation Preview (when AI drafted a reply & user toggles TH) */}
        {composerMode === "reply" && showThaiPreview && draftBodyTh && (
          <div className="pt-3 border-t border-[#323438]/70 space-y-1.5">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-[#9AA0A6]">
              Thai Preview
            </div>
            <div className="pl-3 border-l border-[#3C4043] text-[12.5px] leading-[1.7] text-[#BDC1C6] whitespace-pre-wrap">
              {draftBodyTh}
            </div>
          </div>
        )}
      </div>

      {/* Sticky Bottom Chat / Reply Pill Composer */}
      <div className="shrink-0 border-t border-[#1C1C1D] bg-[#252728] px-4 py-3">
        <div className="rounded-[22px] border border-[#3C4043] focus-within:border-[#8AB4F8]/60 px-3.5 pt-2 pb-1.5 flex flex-col gap-1.5 transition-colors">
          {composerMode === "reply" ? (
            <>
              <input
                type="text"
                value={draftSubject}
                onChange={(e) => setDraftSubject(e.target.value)}
                placeholder="Subject..."
                className="w-full bg-transparent border-b border-[#3C4043]/70 pb-1.5 text-xs font-medium text-[#E8EAED] placeholder:text-[#9AA0A6] focus:outline-none"
              />
              <textarea
                rows={4}
                value={draftBody}
                onChange={(e) => setDraftBody(e.target.value)}
                placeholder="Edit reply before sending (AI learns from your edits)..."
                className="w-full bg-transparent text-[13px] text-[#E8EAED] placeholder:text-[#9AA0A6] focus:outline-none resize-none max-h-44 overflow-y-auto hide-scrollbar leading-relaxed"
              />
            </>
          ) : (
            <textarea
              rows={1}
              value={guidance}
              onChange={(e) => setGuidance(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void handleDraftReply(guidance);
                }
              }}
              placeholder="Tell AI how to reply, or click /draft below..."
              className="w-full bg-transparent text-[13px] text-[#E8EAED] placeholder:text-[#9AA0A6] focus:outline-none resize-none leading-relaxed"
            />
          )}

          <div className="flex items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5 min-w-0">
              <button
                type="button"
                disabled={isDrafting}
                onClick={() => void handleDraftReply()}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium border transition-colors cursor-pointer disabled:opacity-40 ${
                  composerMode === "reply"
                    ? "bg-[#23437D]/60 border-[#8AB4F8]/45 text-[#8AB4F8]"
                    : "bg-[#303134] border-transparent text-[#BDC1C6] hover:bg-[#3A3C40] hover:text-[#F1F3F4]"
                }`}
              >
                {isDrafting ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <Sparkles className="w-3 h-3" />
                )}
                <span>/draft</span>
              </button>

              {composerMode === "reply" && draftBodyTh && (
                <button
                  type="button"
                  onClick={() => setShowThaiPreview((v) => !v)}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium border cursor-pointer ${
                    showThaiPreview
                      ? "bg-[#23437D]/60 border-[#8AB4F8]/45 text-[#8AB4F8]"
                      : "bg-[#303134] border-transparent text-[#BDC1C6] hover:bg-[#3A3C40] hover:text-[#F1F3F4]"
                  }`}
                >
                  <span>{showThaiPreview ? "Hide TH" : "TH"}</span>
                </button>
              )}

              <button
                type="button"
                disabled={isActing}
                onClick={() =>
                  void handleQuickAction(
                    item.replyStatus === "UNREPLIED" ? "MARK_DONE" : "REOPEN"
                  )
                }
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium bg-[#303134] text-[#BDC1C6] hover:bg-[#3A3C40] hover:text-[#F1F3F4] cursor-pointer disabled:opacity-40"
              >
                <Check className="w-3 h-3" />
                <span>{item.replyStatus === "UNREPLIED" ? "/done" : "/reopen"}</span>
              </button>

              {!item.linkedEntityId && (
                <button
                  type="button"
                  disabled={isActing}
                  onClick={() => void handleQuickAction("PROMOTE_TO_LEADS")}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium bg-[#303134] text-[#BDC1C6] hover:bg-[#3A3C40] hover:text-[#F1F3F4] cursor-pointer disabled:opacity-40"
                >
                  <ArrowRight className="w-3 h-3" />
                  <span>/leads</span>
                </button>
              )}

              {item.sourceType === "INBOUND_GMAIL" && (
                <button
                  type="button"
                  disabled={isActing}
                  onClick={() => void handleQuickAction("MUTE_DOMAIN")}
                  title="Not a buyer — mute this sender/domain permanently (0 tokens)"
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium bg-[#303134] text-[#9AA0A6] hover:bg-[#3A3C40] hover:text-[#F1F3F4] cursor-pointer disabled:opacity-40"
                >
                  <Ban className="w-3 h-3" />
                  <span>/mute</span>
                </button>
              )}
            </div>

            {composerMode === "reply" ? (
              <button
                type="button"
                disabled={isSending || !draftBody.trim()}
                onClick={() => void handleSendReply()}
                title={`Send Gmail reply to ${item.fromEmail}`}
                className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-full text-xs font-semibold shrink-0 transition-colors cursor-pointer disabled:opacity-35 ${
                  draftBody.trim()
                    ? "bg-[#E8EAED] text-[#1F2023] hover:bg-white"
                    : "bg-[#35373A] text-[#9AA0A6]"
                }`}
              >
                {isSending ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Send className="w-3.5 h-3.5" />
                )}
                <span>Send</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={isDrafting}
                onClick={() => void handleDraftReply(guidance)}
                title="Draft reply with AI"
                className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 transition-colors cursor-pointer disabled:opacity-35 ${
                  guidance.trim()
                    ? "bg-[#E8EAED] text-[#1F2023] hover:bg-white"
                    : "bg-[#35373A] text-[#9AA0A6] hover:bg-[#424549] hover:text-[#E8EAED]"
                }`}
              >
                {isDrafting ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <ArrowUp className="w-4 h-4" />
                )}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
