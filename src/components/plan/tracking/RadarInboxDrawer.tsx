"use client";

import React, { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import useSWR from "swr";
import {
  ArrowRight,
  BookOpen,
  Check,
  CheckCircle2,
  Inbox,
  Loader2,
  Pin,
  RefreshCw,
  Send,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";

interface InboxEmailItem {
  id: string;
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

interface InboxApiResponse {
  unrepliedCount: number;
  missedBackfillCount: number;
  items: InboxEmailItem[];
}

interface PlaybookRuleItem {
  id: string;
  scopeKey: string;
  category: string;
  instructionText: string;
  sourceSummary: string | null;
  approveCount: number;
  editCount: number;
  isPinned: boolean;
}

interface PlaybookApiResponse {
  rules: PlaybookRuleItem[];
  recentEditPairsCount: number;
  feedbackCount: number;
}

interface RadarInboxDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  onInboxChanged?: () => Promise<void>;
}

const fetcher = async <T,>(url: string): Promise<T> => {
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) throw new Error("Request failed");
  return (await res.json()) as T;
};

function formatDate(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);
}

const CAT_BADGE: Record<string, { label: string; cls: string }> = {
  B2B_BUYER_LEAD: {
    label: "B2B Lead",
    cls: "bg-[#242D16] text-[#C7F33C] border-[#688523]",
  },
  RETAIL_SMALL_ORDER: {
    label: "Retail / Small",
    cls: "bg-amber-500/15 text-amber-300 border-amber-500/30",
  },
  PARTNER_SERVICE: {
    label: "Partner / 3PL",
    cls: "bg-violet-500/15 text-violet-300 border-violet-500/30",
  },
};

/**
 * Floating right-side Radar Inbox & Universal AI Self-Learning Playbook drawer.
 * Ensures every actionable human inquiry (including Retail 10-pc & Partner emails)
 * is visible on /radar with 0-token reply verification, AI drafting, and direct Gmail send.
 */
export function RadarInboxDrawer({
  isOpen,
  onClose,
  onInboxChanged,
}: RadarInboxDrawerProps) {
  const [tab, setTab] = useState<"needs_reply" | "replied" | "missed" | "playbook">(
    "needs_reply"
  );
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [draftSubject, setDraftSubject] = useState("");
  const [draftBody, setDraftBody] = useState("");
  const [draftBodyTh, setDraftBodyTh] = useState("");
  const [draftStrategyTh, setDraftStrategyTh] = useState("");
  const [guidance, setGuidance] = useState("");
  const [isDrafting, setIsDrafting] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);
  const [newRuleText, setNewRuleText] = useState("");
  const [newRuleScope, setNewRuleScope] = useState("DEPT:EXPORT");
  const [isSavingRule, setIsSavingRule] = useState(false);

  const { data: inboxData, isLoading, mutate: mutateInbox } = useSWR<InboxApiResponse>(
    isOpen ? "/api/plan/inbound-inbox" : null,
    fetcher,
    { revalidateOnFocus: false, dedupingInterval: 3_000 }
  );

  const { data: playbookData, mutate: mutatePlaybook } = useSWR<PlaybookApiResponse>(
    isOpen && tab === "playbook" ? "/api/plan/ai-learning" : null,
    fetcher,
    { revalidateOnFocus: false }
  );

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [isOpen, onClose]);

  const filteredItems = useMemo(() => {
    const items = inboxData?.items ?? [];
    if (tab === "needs_reply") {
      return items.filter((i) => i.replyStatus === "UNREPLIED");
    }
    if (tab === "replied") {
      return items.filter(
        (i) => i.replyStatus === "REPLIED_BY_SALES" || i.replyStatus === "MARKED_DONE"
      );
    }
    if (tab === "missed") {
      return items.filter((i) => i.isBackfill && i.replyStatus === "UNREPLIED");
    }
    return [];
  }, [inboxData?.items, tab]);

  if (!isOpen || typeof document === "undefined") return null;

  const openReplyBox = (item: InboxEmailItem) => {
    if (expandedId === item.id) {
      setExpandedId(null);
      return;
    }
    setExpandedId(item.id);
    setDraftSubject(
      item.sourceType === "WEBFLOW_FORM"
        ? `Re: Your Carebeau Inquiry (${item.topic || "SB Interlab"})`
        : /^re:/i.test(item.subject)
          ? item.subject
          : `Re: ${item.subject}`
    );
    setDraftBody(item.aiDraftText || "");
    setDraftBodyTh("");
    setDraftStrategyTh("");
    setGuidance("");
  };

  const handleRefreshReplyStatuses = async () => {
    setIsRefreshing(true);
    setBanner(null);
    try {
      const res = await fetch("/api/plan/inbound-inbox", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "REFRESH_REPLY_STATUS" }),
      });
      const json = await res.json();
      if (res.ok) {
        setBanner(
          `Checked ${json.checked ?? 0} thread(s) at 0 tokens · ${json.markedReplied ?? 0} already replied by Sales`
        );
        await mutateInbox();
        if (onInboxChanged) await onInboxChanged();
      }
    } finally {
      setIsRefreshing(false);
    }
  };

  const handleGenerateDraft = async (item: InboxEmailItem) => {
    setIsDrafting(true);
    setBanner(null);
    try {
      const res = await fetch("/api/plan/inbound-inbox", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "DRAFT_REPLY",
          logId: item.id,
          guidance: guidance.trim() || null,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setBanner(json.error || "Failed to generate AI draft");
        return;
      }
      setDraftSubject(json.draft.subject);
      setDraftBody(json.draft.bodyEn);
      setDraftBodyTh(json.draft.bodyTh || "");
      setDraftStrategyTh(json.draft.strategyTh || "");
    } finally {
      setIsDrafting(false);
    }
  };

  const handleSendReply = async (item: InboxEmailItem) => {
    if (!draftSubject.trim() || !draftBody.trim() || isSending) return;
    setIsSending(true);
    setBanner(null);
    try {
      const res = await fetch("/api/plan/inbound-inbox", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "SEND_REPLY",
          logId: item.id,
          to: item.fromEmail,
          subject: draftSubject.trim(),
          body: draftBody.trim(),
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setBanner(json.error || "Failed to send Gmail reply");
        return;
      }
      setBanner(
        json.learnedFromEdit
          ? `Reply sent to ${item.fromEmail} · AI learned a new Playbook rule from your edit!`
          : `Reply sent to ${item.fromEmail}`
      );
      setExpandedId(null);
      await mutateInbox();
      if (onInboxChanged) await onInboxChanged();
    } finally {
      setIsSending(false);
    }
  };

  const handleQuickAction = async (
    logId: string,
    action: "MARK_DONE" | "REOPEN" | "PROMOTE_TO_LEADS"
  ) => {
    setBusyId(logId);
    setBanner(null);
    try {
      const res = await fetch("/api/plan/inbound-inbox", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, logId }),
      });
      const json = await res.json();
      if (res.ok) {
        if (action === "PROMOTE_TO_LEADS") {
          setBanner(`Promoted "${json.companyName}" to B2B Leads column`);
        }
        await mutateInbox();
        if (onInboxChanged) await onInboxChanged();
      }
    } finally {
      setBusyId(null);
    }
  };

  const handlePinRule = async () => {
    if (newRuleText.trim().length < 6 || isSavingRule) return;
    setIsSavingRule(true);
    try {
      const res = await fetch("/api/plan/ai-learning", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "PIN_RULE",
          instructionText: newRuleText.trim(),
          category: "REPLY_STYLE",
          scopeKey: newRuleScope,
        }),
      });
      if (res.ok) {
        setNewRuleText("");
        setBanner("Pinned new Export AI Playbook rule (shared across /radar & /pipeline)");
        await mutatePlaybook();
      }
    } finally {
      setIsSavingRule(false);
    }
  };

  const handleArchiveRule = async (ruleId: string) => {
    await fetch("/api/plan/ai-learning", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "ARCHIVE_RULE", ruleId }),
    });
    await mutatePlaybook();
  };

  return createPortal(
    <>
      <div
        className="fixed inset-0 bg-black/50 backdrop-blur-[2px] z-[95]"
        onClick={onClose}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Radar Inbound Inbox"
        className="fixed inset-0 md:inset-y-4 md:right-4 md:left-auto z-[96] w-full md:w-[560px] bg-[#252728] md:rounded-2xl border-0 md:border border-[#3A3B3C] flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-[#1C1C1D] bg-[#1C1C1D] flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Inbox className="w-4 h-4 text-[#C7F33C] shrink-0" />
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-slate-100 truncate">
                Radar Inbound Inbox
              </h2>
              <p className="text-[10.5px] text-slate-400 truncate">
                Every human inquiry (Retail, Partner &amp; Leads) · Reply via Gmail + AI Self-Learning
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              disabled={isRefreshing}
              onClick={() => void handleRefreshReplyStatuses()}
              title="Verify in Gmail which emails Sales already replied to (0 AI tokens)"
              className="inline-flex items-center gap-1 h-7 px-2.5 rounded-full bg-[#252728] border border-[#3A3B3C] hover:border-[#C7F33C] text-[11px] font-semibold text-slate-200 hover:text-[#C7F33C] cursor-pointer disabled:opacity-50"
            >
              <RefreshCw
                className={`w-3 h-3 ${isRefreshing ? "animate-spin" : ""}`}
              />
              <span>Check Replies</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-full text-slate-400 hover:text-white hover:bg-[#3A3B3C] cursor-pointer"
              aria-label="Close inbox drawer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Tabs */}
        <div className="px-4 py-2 border-b border-[#1C1C1D] bg-[#252728] flex items-center gap-1.5 overflow-x-auto hide-scrollbar shrink-0">
          {(
            [
              {
                id: "needs_reply",
                label: `Needs Reply (${inboxData?.unrepliedCount ?? 0})`,
              },
              { id: "replied", label: "Replied / Done" },
              {
                id: "missed",
                label: `Missed Backfill (${inboxData?.missedBackfillCount ?? 0})`,
              },
              { id: "playbook", label: "AI Playbook" },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`px-3 py-1 rounded-full text-[11px] font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                tab === t.id
                  ? "bg-[#C7F33C] text-black"
                  : "bg-[#1C1C1D] text-slate-300 hover:text-white border border-[#3A3B3C]"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* Status Banner */}
        {banner && (
          <div className="px-4 py-2 bg-[#242D16] border-b border-[#688523] text-[11.5px] text-[#C7F33C] flex items-center justify-between gap-2 shrink-0">
            <span className="truncate">{banner}</span>
            <button
              type="button"
              onClick={() => setBanner(null)}
              className="text-slate-400 hover:text-white cursor-pointer"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        )}

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-y-auto hide-scrollbar p-4 space-y-3">
          {tab === "playbook" ? (
            <div className="space-y-4">
              <div className="rounded-xl bg-[#1C1C1D] border border-[#3A3B3C] p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-100 flex items-center gap-1.5">
                    <BookOpen className="w-3.5 h-3.5 text-[#C7F33C]" />
                    <span>Universal AI Self-Learning Playbook</span>
                  </span>
                  <span className="text-[10px] text-slate-400 tabular-nums">
                    {playbookData?.recentEditPairsCount ?? 0} reply edits learned
                  </span>
                </div>
                <p className="text-[11px] text-slate-400 leading-relaxed">
                  Shared directly with /pipeline&apos;s AgentLearningRule memory. AI automatically learns whenever you edit a drafted reply before sending, or pin a permanent rule below.
                </p>

                <div className="flex items-center gap-1.5">
                  <select
                    value={newRuleScope}
                    onChange={(e) => setNewRuleScope(e.target.value)}
                    aria-label="Rule scope"
                    className="h-8 rounded-lg bg-[#252728] border border-[#3A3B3C] px-2 text-[11px] text-slate-200 focus:outline-none focus:border-[#C7F33C]"
                  >
                    <option value="DEPT:EXPORT">Export Team</option>
                    <option value="GLOBAL">All CRM</option>
                    <option value="COUNTRY:VN">Vietnam (VN)</option>
                    <option value="COUNTRY:PH">Philippines (PH)</option>
                    <option value="COUNTRY:MM">Myanmar (MM)</option>
                    <option value="COUNTRY:CN">China (CN)</option>
                  </select>
                  <input
                    type="text"
                    value={newRuleText}
                    onChange={(e) => setNewRuleText(e.target.value)}
                    placeholder="e.g. For small Vietnam orders (<30 pcs), recommend Shopee VN..."
                    className="flex-1 h-8 rounded-lg bg-[#252728] border border-[#3A3B3C] px-2.5 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-[#C7F33C]"
                  />
                  <button
                    type="button"
                    disabled={isSavingRule || newRuleText.trim().length < 6}
                    onClick={() => void handlePinRule()}
                    className="inline-flex items-center gap-1 h-8 px-3 rounded-lg bg-[#C7F33C] text-black text-xs font-bold disabled:opacity-40 cursor-pointer shrink-0"
                  >
                    <Pin className="w-3 h-3" />
                    <span>Pin</span>
                  </button>
                </div>
              </div>

              <div className="space-y-2">
                {(playbookData?.rules ?? []).length === 0 ? (
                  <div className="py-10 text-center text-xs text-slate-500">
                    No active export rules yet. Edit any AI reply or pin your first rule above.
                  </div>
                ) : (
                  (playbookData?.rules ?? []).map((r) => (
                    <div
                      key={r.id}
                      className="rounded-xl bg-[#1C1C1D] border border-[#3A3B3C] px-3.5 py-2.5 flex items-start justify-between gap-2.5"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-1.5 flex-wrap text-[10px]">
                          <span className="px-1.5 py-0.2 rounded bg-[#252728] border border-[#3A3B3C] font-semibold text-[#C7F33C]">
                            {r.scopeKey}
                          </span>
                          <span className="text-slate-400">{r.category}</span>
                          {r.isPinned && (
                            <span className="text-amber-300 font-semibold">Pinned</span>
                          )}
                          <span className="text-slate-500 tabular-nums">
                            · {r.approveCount} ok / {r.editCount} edits
                          </span>
                        </div>
                        <p className="text-xs text-slate-200 leading-relaxed">
                          {r.instructionText}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleArchiveRule(r.id)}
                        className="p-1 text-slate-500 hover:text-rose-400 cursor-pointer shrink-0"
                        title="Archive rule"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>
          ) : isLoading && !inboxData ? (
            <div className="py-12 flex items-center justify-center gap-2 text-xs text-slate-400">
              <Loader2 className="w-4 h-4 animate-spin text-[#C7F33C]" />
              <span>Loading Radar Inbox...</span>
            </div>
          ) : filteredItems.length === 0 ? (
            <div className="py-12 text-center space-y-1.5">
              <CheckCircle2 className="w-6 h-6 text-[#C7F33C] mx-auto opacity-80" />
              <p className="text-xs font-semibold text-slate-200">
                {tab === "needs_reply"
                  ? "All caught up! Zero unreplied inquiries."
                  : tab === "missed"
                    ? "No unreplied missed leads from historical backfill."
                    : "No replied items recorded yet."}
              </p>
              <p className="text-[11px] text-slate-500">
                Click &quot;Check Replies&quot; above to sync latest sent emails from Gmail (0 tokens).
              </p>
            </div>
          ) : (
            filteredItems.map((item) => {
              const badge = CAT_BADGE[item.aiCategory] ?? CAT_BADGE.B2B_BUYER_LEAD;
              const isExpanded = expandedId === item.id;
              const isBusy = busyId === item.id;
              return (
                <div
                  key={item.id}
                  className="rounded-xl bg-[#1C1C1D] border border-[#3A3B3C] p-3.5 space-y-2.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span
                          className={`px-1.5 py-0.2 rounded border text-[9.5px] font-semibold ${
                            item.sourceType === "WEBFLOW_FORM"
                              ? "bg-sky-500/15 text-sky-300 border-sky-500/30"
                              : "bg-[#252728] text-slate-300 border-[#3A3B3C]"
                          }`}
                        >
                          {item.sourceType === "WEBFLOW_FORM" ? "Form" : "Gmail"}
                        </span>
                        <span
                          className={`px-2 py-0.2 rounded-full border text-[10px] font-semibold ${badge.cls}`}
                        >
                          {badge.label}
                        </span>
                        {item.countryCode && (
                          <span className="text-[10.5px] font-bold text-[#C7F33C]">
                            {item.countryCode}
                          </span>
                        )}
                        {item.replyStatus === "REPLIED_BY_SALES" ? (
                          <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-emerald-300">
                            <Check className="w-3 h-3" />
                            <span>Replied</span>
                          </span>
                        ) : item.replyStatus === "MARKED_DONE" ? (
                          <span className="text-[10px] font-medium text-slate-400">
                            Done
                          </span>
                        ) : (
                          <span className="text-[10px] font-semibold text-amber-300">
                            Unreplied
                          </span>
                        )}
                      </div>

                      <div className="text-xs font-semibold text-slate-100 truncate">
                        {item.companyName || item.senderName || item.fromEmail}
                        <span className="font-normal text-slate-400 ml-1.5">
                          {item.fromEmail}
                        </span>
                      </div>
                      <div className="text-[11.5px] text-slate-300 truncate">
                        {item.subject}
                      </div>
                    </div>
                    <span className="text-[10px] text-slate-500 tabular-nums shrink-0">
                      {formatDate(item.emailDate)}
                    </span>
                  </div>

                  <p className="text-[11.5px] text-slate-400 leading-relaxed line-clamp-3">
                    {item.snippet}
                  </p>
                  <p className="text-[11px] text-slate-300 bg-[#252728] rounded-lg px-2.5 py-1.5 border border-[#3A3B3C]/60">
                    {item.aiReasonTh}
                  </p>

                  {/* Actions Row */}
                  <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
                    <button
                      type="button"
                      onClick={() => openReplyBox(item)}
                      className="inline-flex items-center gap-1 h-7 px-2.5 rounded-lg bg-[#C7F33C]/15 border border-[#C7F33C]/60 text-[#C7F33C] text-[11px] font-semibold hover:bg-[#C7F33C]/25 cursor-pointer"
                    >
                      <Send className="w-3 h-3" />
                      <span>{isExpanded ? "Close Composer" : "Reply / AI Draft"}</span>
                    </button>

                    {item.replyStatus === "UNREPLIED" ? (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleQuickAction(item.id, "MARK_DONE")}
                        className="inline-flex items-center gap-1 h-7 px-2.5 rounded-lg bg-[#252728] border border-[#3A3B3C] hover:border-emerald-500/60 text-[11px] font-medium text-slate-300 hover:text-emerald-300 cursor-pointer disabled:opacity-40"
                      >
                        <Check className="w-3 h-3" />
                        <span>Mark Done</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleQuickAction(item.id, "REOPEN")}
                        className="inline-flex items-center gap-1 h-7 px-2.5 rounded-lg bg-[#252728] border border-[#3A3B3C] text-[11px] text-slate-400 hover:text-white cursor-pointer"
                      >
                        <span>Reopen</span>
                      </button>
                    )}

                    {!item.linkedEntityId && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          void handleQuickAction(item.id, "PROMOTE_TO_LEADS")
                        }
                        className="inline-flex items-center gap-1 h-7 px-2.5 rounded-lg bg-[#252728] border border-[#3A3B3C] hover:border-[#C7F33C] text-[11px] font-medium text-slate-300 hover:text-[#C7F33C] cursor-pointer ml-auto"
                      >
                        <ArrowRight className="w-3 h-3" />
                        <span>To B2B Leads</span>
                      </button>
                    )}
                  </div>

                  {/* Inline AI Draft + Gmail Reply Composer */}
                  {isExpanded && (
                    <div className="pt-2.5 border-t border-[#3A3B3C] space-y-2.5">
                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          value={guidance}
                          onChange={(e) => setGuidance(e.target.value)}
                          placeholder="Optional instruction (e.g. Suggest Shopee VN or ask for address)"
                          className="flex-1 h-7 rounded-lg bg-[#252728] border border-[#3A3B3C] px-2.5 text-[11px] text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-[#C7F33C]"
                        />
                        <button
                          type="button"
                          disabled={isDrafting}
                          onClick={() => void handleGenerateDraft(item)}
                          className="inline-flex items-center gap-1 h-7 px-2.5 rounded-lg bg-[#242D16] border border-[#688523] text-[#C7F33C] text-[11px] font-bold hover:bg-[#2F3B1D] cursor-pointer disabled:opacity-50 shrink-0"
                        >
                          {isDrafting ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Sparkles className="w-3 h-3" />
                          )}
                          <span>AI Draft</span>
                        </button>
                      </div>

                      {draftStrategyTh && (
                        <div className="text-[11px] text-[#C7F33C] bg-[#242D16]/60 border border-[#688523]/50 rounded-lg px-2.5 py-1.5">
                          {draftStrategyTh}
                        </div>
                      )}

                      <input
                        type="text"
                        value={draftSubject}
                        onChange={(e) => setDraftSubject(e.target.value)}
                        placeholder="Email subject"
                        className="w-full h-8 rounded-lg bg-[#252728] border border-[#3A3B3C] px-2.5 text-xs text-slate-100 focus:outline-none focus:border-[#C7F33C]"
                      />
                      <textarea
                        rows={6}
                        value={draftBody}
                        onChange={(e) => setDraftBody(e.target.value)}
                        placeholder="Write or click AI Draft to compose reply (edits are automatically learned by AI)..."
                        className="w-full rounded-lg bg-[#252728] border border-[#3A3B3C] p-2.5 text-xs text-slate-100 leading-relaxed focus:outline-none focus:border-[#C7F33C] resize-y"
                      />

                      {draftBodyTh && (
                        <div className="rounded-lg bg-[#252728]/70 border border-[#3A3B3C]/60 p-2.5 text-[11px] text-slate-300 whitespace-pre-wrap leading-relaxed">
                          <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                            Thai Preview
                          </div>
                          {draftBodyTh}
                        </div>
                      )}

                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10px] text-slate-500 truncate">
                          To: {item.fromEmail}
                        </span>
                        <button
                          type="button"
                          disabled={isSending || !draftBody.trim()}
                          onClick={() => void handleSendReply(item)}
                          className="inline-flex items-center gap-1.5 h-8 px-4 rounded-full bg-[#C7F33C] hover:bg-[#b5dc35] text-black text-xs font-bold cursor-pointer disabled:opacity-40"
                        >
                          {isSending ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Send className="w-3.5 h-3.5" />
                          )}
                          <span>{isSending ? "Sending..." : "Send via Gmail"}</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </>,
    document.body
  );
}
