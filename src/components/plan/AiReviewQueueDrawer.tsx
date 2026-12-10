"use client";

import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Building2,
  Check,
  Clock,
  ExternalLink,
  Link2,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";
import { SlideOverPanel } from "@/components/ui/SlideOverPanel";
import { SlideOverSubBar } from "@/components/ui/SlideOverSubBar";
import { useDialog } from "@/providers/DialogProvider";

type ReviewStatusTab = "PENDING_REVIEW" | "APPROVED" | "REJECTED";

interface ReviewEntityBrief {
  id: string;
  canonicalName: string;
  verificationStatus: string;
  importExperience: string;
  website: string | null;
  rootDomain: string | null;
  entityRole: string;
}

interface ReviewArtifactItem {
  id: string;
  entityId: string | null;
  countryCode: string;
  hsCode: string | null;
  brandQuery: string | null;
  researchType: string;
  sourceChannel: string;
  summaryTh: string;
  citations: Array<{ url: string; host: string | null }>;
  structuredFindingsJson: unknown;
  evidencePublishedAt: string | null;
  isStale: boolean;
  isUndatedThirdParty: boolean;
  reviewStatus: string;
  rejectionReason: string | null;
  reviewedAt: string | null;
  modelUsed: string;
  costUsd: number;
  createdAt: string;
  entity: ReviewEntityBrief | null;
}

interface ReviewBrandLinkItem {
  id: string;
  countryCode: string;
  normalizedBrand: string;
  displayBrand: string | null;
  evidenceType: string;
  confidenceScore: number;
  reviewStatus: string;
  activeSkuOrShipmentCount: number;
  latestEvidenceDate: string | null;
  isStale: boolean;
  isActive: boolean;
  evidenceRefId: string | null;
  updatedAt: string;
  entity: ReviewEntityBrief;
}

interface ReviewQueueResponse {
  status: ReviewStatusTab;
  country: string | null;
  artifacts: ReviewArtifactItem[];
  brandLinks: ReviewBrandLinkItem[];
  counts: {
    pendingArtifacts: number;
    pendingBrandLinks: number;
    totalPending: number;
    totalApproved: number;
    totalRejected: number;
  };
}

interface AiReviewQueueDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  pendingReviewCount: number;
  onSelectEntity: (entityId: string) => void;
  onReviewed: () => Promise<void>;
}

const SOURCE_CHANNEL_META: Record<string, { label: string; cls: string }> = {
  LOCAL_ANTIGRAVITY_CRON: {
    label: "Local AI ($0)",
    cls: "bg-[#242D16] border-[#688523]/70 text-[#C7F33C]",
  },
  WEB_GEMINI_API: {
    label: "Web AI",
    cls: "bg-sky-950/60 border-sky-500/40 text-sky-300",
  },
  MANUAL: {
    label: "Manual",
    cls: "bg-[#252728] border-[#4E4F50] text-slate-300",
  },
};

const RESEARCH_TYPE_LABELS: Record<string, string> = {
  BRAND_IMPORTER_LOOKUP: "Brand → Importer",
  WEBSITE_DEEP_AUDIT: "Website Audit",
  CONTACT_CATALOG_VERIFY: "Contact Verify",
  DEEP_COMPANY_RESEARCH: "Deep Research",
  COMPETITOR_MAP: "Competitor Map",
  REGULATORY_CHECK: "Regulatory",
};

function fmtShortDate(iso: string | null): string {
  if (!iso) return "";
  try {
    return new Date(iso).toLocaleDateString("en-US", {
      day: "2-digit",
      month: "short",
      year: "2-digit",
    });
  } catch {
    return iso.slice(0, 10);
  }
}

function toSafeHttpUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(trimmed);
  if (hasScheme && !/^https?:\/\//i.test(trimmed)) {
    return null;
  }
  if (!hasScheme && (/^[/\\]/.test(trimmed) || /[\s\u0000-\u001f]/.test(trimmed))) {
    return null;
  }
  const candidate = hasScheme ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    if (!parsed.hostname || !parsed.hostname.includes(".")) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function AiReviewQueueDrawer({
  isOpen,
  onClose,
  pendingReviewCount,
  onSelectEntity,
  onReviewed,
}: AiReviewQueueDrawerProps) {
  const { toast } = useDialog();
  const [statusFilter, setStatusFilter] = useState<ReviewStatusTab>("PENDING_REVIEW");
  const [promoteEntityOnApprove, setPromoteEntityOnApprove] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);
  const [actingKey, setActingKey] = useState<string | null>(null);
  const [loadedState, setLoadedState] = useState<{
    key: string;
    data: ReviewQueueResponse | null;
    error: string | null;
  } | null>(null);

  const fetchKey = `${statusFilter}:${reloadTick}`;

  // On-demand fetch ONLY when drawer is opened or status tab changes (zero polling/Pusher, cancellation-safe!)
  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;

    fetch(`/api/plan/review-queue?status=${encodeURIComponent(statusFilter)}&limit=50`, {
      cache: "no-store",
    })
      .then(async (res) => {
        const json = (await res.json()) as ReviewQueueResponse & { error?: string };
        if (cancelled) return;
        if (!res.ok) {
          setLoadedState({
            key: fetchKey,
            data: null,
            error: json.error || "Unable to load AI Review Queue.",
          });
          return;
        }
        setLoadedState({ key: fetchKey, data: json, error: null });
      })
      .catch(() => {
        if (!cancelled) {
          setLoadedState({
            key: fetchKey,
            data: null,
            error: "Failed to connect to the server.",
          });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, statusFilter, fetchKey]);

  const data = loadedState?.key.startsWith(`${statusFilter}:`) ? loadedState.data : null;
  const latestCounts = loadedState?.data?.counts;
  const errorMsg = loadedState?.key === fetchKey ? loadedState.error : null;
  const isLoading = isOpen && loadedState?.key !== fetchKey;

  // Group brandLinks attached to an artifact by evidenceRefId so each item appears cleanly once
  const { linkedBrandMap, standaloneBrandLinks } = useMemo(() => {
    const artifactIds = new Set((data?.artifacts || []).map((a) => a.id));
    const map = new Map<string, ReviewBrandLinkItem[]>();
    const standalone: ReviewBrandLinkItem[] = [];

    for (const bl of data?.brandLinks || []) {
      if (bl.evidenceRefId && artifactIds.has(bl.evidenceRefId)) {
        const list = map.get(bl.evidenceRefId) || [];
        list.push(bl);
        map.set(bl.evidenceRefId, list);
      } else {
        standalone.push(bl);
      }
    }
    return { linkedBrandMap: map, standaloneBrandLinks: standalone };
  }, [data]);

  const handleReviewAction = async (
    kind: "artifact" | "brand_link",
    id: string,
    action: "approve" | "reject"
  ) => {
    const key = `${kind}:${id}:${action}`;
    setActingKey(key);
    try {
      const res = await fetch(`/api/plan/review-queue/${encodeURIComponent(id)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind,
          action,
          promoteEntity: action === "approve" ? promoteEntityOnApprove : false,
          ...(action === "reject" ? { rejectionReason: "ADMIN_REJECTED" } : {}),
        }),
      });
      const json = (await res.json()) as {
        success?: boolean;
        error?: string;
        promotedEntity?: boolean;
      };
      if (!res.ok) {
        toast({
          title: action === "approve" ? "Approval Failed" : "Rejection Failed",
          description: json.error || "Please try again.",
          type: "error",
        });
        return;
      }

      toast({
        title: action === "approve" ? "Item Approved" : "Item Rejected",
        description:
          action === "approve"
            ? json.promotedEntity
              ? "Unlocked importer evidence and marked company as Human Verified."
              : "Unlocked importer evidence on /plan."
            : "Saved to 180-day negative cache so AI will not re-suggest this match.",
        type: "success",
      });

      setReloadTick((n) => n + 1);
      await onReviewed();
    } finally {
      setActingKey(null);
    }
  };

  const totalPending = latestCounts?.totalPending ?? pendingReviewCount;
  const totalApproved = latestCounts?.totalApproved ?? 0;
  const totalRejected = latestCounts?.totalRejected ?? 0;
  const totalVisibleCards = (data?.artifacts.length ?? 0) + standaloneBrandLinks.length;

  return (
    <SlideOverPanel
      isOpen={isOpen}
      onClose={onClose}
      widthClass="w-[650px]"
      title={
        <div className="flex items-center gap-3 min-w-0 px-2">
          <div className="w-10 h-10 rounded-xl bg-[#1C1C1D] border border-[#3A3B3C] flex items-center justify-center shrink-0">
            <Sparkles className="w-5 h-5 text-[#C7F33C]" />
          </div>
          <div className="min-w-0 flex-1">
            <h3 className="text-sm font-bold text-slate-100 truncate">
              AI Review Queue
            </h3>
            <p className="text-xs text-slate-400 truncate mt-0.5 font-normal tabular-nums">
              1st-party verified AI evidence auto-publishes; review 3rd-party or edge cases here
            </p>
          </div>
        </div>
      }
      subBar={
        <SlideOverSubBar
          customActionSlot={
            <div className="flex items-center gap-2 flex-wrap">
              <div className="flex items-center gap-1 bg-[#1E1F21] p-0.5 rounded-full">
                {(
                  [
                    { id: "PENDING_REVIEW", label: "Pending", count: totalPending },
                    { id: "APPROVED", label: "Approved", count: totalApproved },
                    { id: "REJECTED", label: "Rejected", count: totalRejected },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setStatusFilter(tab.id)}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-semibold transition-colors cursor-pointer tabular-nums ${
                      statusFilter === tab.id
                        ? "bg-[#3A3B3C] text-white"
                        : "text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    {tab.label}{" "}
                    <span className={tab.id === "PENDING_REVIEW" && tab.count > 0 ? "text-[#C7F33C]" : "opacity-70"}>
                      ({tab.count})
                    </span>
                  </button>
                ))}
              </div>

              {statusFilter === "PENDING_REVIEW" && (
                <button
                  type="button"
                  onClick={() => setPromoteEntityOnApprove((v) => !v)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[11px] font-semibold transition-colors cursor-pointer ${
                    promoteEntityOnApprove
                      ? "bg-emerald-950/60 border-emerald-500/50 text-emerald-300"
                      : "bg-[#252728] border-[#4E4F50] text-slate-400 hover:text-slate-200"
                  }`}
                  title="When approving, also promote UNVERIFIED_AI companies to Human Verified and Proven Web"
                >
                  <ShieldCheck className="w-3 h-3 shrink-0" />
                  <span>Also mark company as Human Verified</span>
                </button>
              )}
            </div>
          }
          actions={[
            {
              id: "refresh-queue",
              label: "Refresh",
              icon: isLoading ? Loader2 : RefreshCw,
              onClick: () => setReloadTick((n) => n + 1),
              disabled: isLoading,
              loading: isLoading,
              variant: "default",
            },
          ]}
        />
      }
    >
      <div className="space-y-3">
        {errorMsg && (
          <div className="rounded-xl bg-rose-950/40 border border-rose-500/40 px-3.5 py-2.5 text-xs text-rose-300">
            {errorMsg}
          </div>
        )}

        {isLoading && !data ? (
          <div className="py-16 flex flex-col items-center justify-center gap-2 text-slate-400">
            <Loader2 className="w-6 h-6 animate-spin text-[#C7F33C]" />
            <span className="text-xs">Loading review queue...</span>
          </div>
        ) : totalVisibleCards === 0 ? (
          <div className="py-14 text-center space-y-2 rounded-xl bg-[#3A3B3C]/50 border border-[#4E4F50] p-6">
            <Sparkles className="w-8 h-8 text-slate-600 mx-auto" />
            <p className="text-xs font-semibold text-slate-300">
              {statusFilter === "PENDING_REVIEW"
                ? "No pending AI review items right now"
                : statusFilter === "APPROVED"
                  ? "No approved items yet"
                  : "No rejected items yet"}
            </p>
            <p className="text-[11px] text-slate-500">
              Verified 1st-party official website evidence auto-publishes to /plan. Only 3rd-party, stale, or lower-confidence AI findings pause here for review.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {/* Artifact Cards */}
            {(data?.artifacts || []).map((artifact) => {
              const chMeta = SOURCE_CHANNEL_META[artifact.sourceChannel] || SOURCE_CHANNEL_META.MANUAL;
              const attachedLinks = linkedBrandMap.get(artifact.id) || [];
              const isApproving = actingKey === `artifact:${artifact.id}:approve`;
              const isRejecting = actingKey === `artifact:${artifact.id}:reject`;
              const isBusy = actingKey !== null;
              const isAutoApproved = Boolean(
                artifact.structuredFindingsJson &&
                  typeof artifact.structuredFindingsJson === "object" &&
                  !Array.isArray(artifact.structuredFindingsJson) &&
                  (artifact.structuredFindingsJson as Record<string, unknown>)
                    .autoApprovedFirstParty === true
              );

              return (
                <div
                  key={`art-${artifact.id}`}
                  className="rounded-xl bg-[#3A3B3C] border border-[#4E4F50] p-3.5 space-y-2.5"
                >
                  {/* Top Badges Row */}
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="px-1.5 py-0.5 rounded bg-[#252728] border border-[#4E4F50] text-[10px] font-black font-mono text-[#C7F33C]">
                        {artifact.countryCode}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded border text-[10px] font-semibold ${chMeta.cls}`}
                      >
                        {chMeta.label}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-[#252728] border border-[#4E4F50] text-[10px] text-slate-300">
                        {RESEARCH_TYPE_LABELS[artifact.researchType] || artifact.researchType}
                      </span>
                      {artifact.brandQuery && (
                        <span className="px-2 py-0.5 rounded bg-emerald-950/50 border border-emerald-500/30 text-[10px] font-semibold text-emerald-300">
                          {artifact.brandQuery}
                        </span>
                      )}
                      {artifact.isStale && (
                        <span className="px-2 py-0.5 rounded bg-amber-950/60 border border-amber-500/40 text-[10px] font-semibold text-amber-300">
                          Stale (&gt;24m)
                        </span>
                      )}
                    </div>
                    <span className="text-[10px] text-slate-400 tabular-nums">
                      {fmtShortDate(artifact.createdAt)}
                    </span>
                  </div>

                  {/* Entity Title (clickable -> ImporterDetailDrawer) */}
                  {artifact.entity && (
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => onSelectEntity(artifact.entity!.id)}
                        className="inline-flex items-center gap-1.5 text-left text-[13px] font-semibold text-slate-100 hover:text-[#C7F33C] transition-colors cursor-pointer min-w-0"
                        title="Click to open company details"
                      >
                        <Building2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <span className="truncate">{artifact.entity.canonicalName}</span>
                      </button>
                      <span className="text-[10px] text-slate-400 shrink-0 font-mono">
                        {artifact.entity.verificationStatus}
                      </span>
                    </div>
                  )}

                  {/* Stale or Undated Third-Party Warning Banner */}
                  {(artifact.isStale || artifact.isUndatedThirdParty) && (
                    <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-amber-950/50 border border-amber-500/40 text-[11px] text-amber-300">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                      <span>
                        {artifact.isStale
                          ? `Stale (>24m) — Evidence dated ${artifact.evidencePublishedAt}; verify whether this distributor is still active.`
                          : "Undated third-party source (confidence capped at ≤50%)."}
                      </span>
                    </div>
                  )}

                  {/* Research Summary */}
                  <p className="text-xs text-slate-200 leading-relaxed">{artifact.summaryTh}</p>

                  {/* Attached Pending Brand Links */}
                  {attachedLinks.length > 0 && (
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {attachedLinks.map((bl) => (
                        <span
                          key={bl.id}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-sky-950/50 border border-sky-500/35 text-[10px] font-semibold text-sky-300 tabular-nums"
                        >
                          <Link2 className="w-2.5 h-2.5" />
                          <span>{bl.displayBrand || bl.normalizedBrand}</span>
                          <span className="opacity-75">· {bl.confidenceScore}%</span>
                        </span>
                      ))}
                    </div>
                  )}

                  {/* Verified Clickable Citations */}
                  {artifact.citations.length > 0 && (
                    <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
                      {artifact.citations.map((cit, idx) => {
                        const safeUrl = toSafeHttpUrl(cit.url);
                        if (!safeUrl) return null;
                        return (
                          <a
                            key={`${artifact.id}-cit-${idx}`}
                            href={safeUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#252728] border border-[#4E4F50] hover:border-[#C7F33C] text-[10px] text-slate-300 hover:text-[#C7F33C] transition-colors max-w-[240px]"
                            title={safeUrl}
                          >
                            <ExternalLink className="w-2.5 h-2.5 shrink-0" />
                            <span className="truncate">{cit.host || safeUrl}</span>
                          </a>
                        );
                      })}
                      {artifact.evidencePublishedAt && !artifact.isStale && (
                        <span className="inline-flex items-center gap-1 text-[10px] text-slate-400 tabular-nums">
                          <Clock className="w-2.5 h-2.5" />
                          <span>{artifact.evidencePublishedAt}</span>
                        </span>
                      )}
                    </div>
                  )}

                  {/* Action Footer */}
                  {artifact.reviewStatus === "PENDING_REVIEW" ? (
                    <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#4E4F50]">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleReviewAction("artifact", artifact.id, "reject")}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-rose-950/50 border border-rose-500/40 text-xs font-semibold text-rose-300 hover:bg-rose-900/50 disabled:opacity-40 cursor-pointer transition-colors"
                      >
                        {isRejecting ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <X className="w-3.5 h-3.5" />
                        )}
                        <span>Reject</span>
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleReviewAction("artifact", artifact.id, "approve")}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#C7F33C] text-black hover:bg-[#b5dc35] text-xs font-bold disabled:opacity-40 cursor-pointer transition-colors"
                      >
                        {isApproving ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                        )}
                        <span>Approve</span>
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-[#4E4F50] text-[10px] text-slate-400">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span
                          className={
                            artifact.reviewStatus === "APPROVED"
                              ? "text-emerald-400 font-semibold"
                              : "text-rose-400 font-semibold"
                          }
                        >
                          {artifact.reviewStatus === "APPROVED"
                            ? isAutoApproved
                              ? "Auto-Published (1st-Party)"
                              : "Approved"
                            : "Rejected"}
                          {artifact.rejectionReason ? ` · ${artifact.rejectionReason}` : ""}
                        </span>
                        {artifact.reviewedAt && (
                          <span className="tabular-nums opacity-80">
                            · {fmtShortDate(artifact.reviewedAt)}
                          </span>
                        )}
                      </div>
                      {artifact.reviewStatus === "APPROVED" && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleReviewAction("artifact", artifact.id, "reject")}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#252728] border border-[#4E4F50] hover:border-rose-500/50 text-[10px] font-semibold text-slate-300 hover:text-rose-300 disabled:opacity-40 cursor-pointer transition-colors"
                          title="Retract this published evidence and mark as rejected"
                        >
                          {isRejecting ? (
                            <Loader2 className="w-2.5 h-2.5 animate-spin" />
                          ) : (
                            <X className="w-2.5 h-2.5" />
                          )}
                          <span>Retract</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}

            {/* Standalone Brand Link Cards (not tied to an artifact in current page) */}
            {standaloneBrandLinks.map((bl) => {
              const isApproving = actingKey === `brand_link:${bl.id}:approve`;
              const isRejecting = actingKey === `brand_link:${bl.id}:reject`;
              const isBusy = actingKey !== null;

              return (
                <div
                  key={`bl-${bl.id}`}
                  className="rounded-xl bg-[#3A3B3C] border border-[#4E4F50] p-3.5 space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="px-1.5 py-0.5 rounded bg-[#252728] border border-[#4E4F50] text-[10px] font-black font-mono text-[#C7F33C]">
                        {bl.countryCode}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-sky-950/60 border border-sky-500/40 text-[10px] font-semibold text-sky-300">
                        {bl.evidenceType}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-emerald-950/50 border border-emerald-500/30 text-[10px] font-semibold text-emerald-300">
                        {bl.displayBrand || bl.normalizedBrand}
                      </span>
                      {bl.isStale && (
                        <span className="px-2 py-0.5 rounded bg-amber-950/60 border border-amber-500/40 text-[10px] font-semibold text-amber-300">
                          Stale (&gt;24m)
                        </span>
                      )}
                      <span className="text-[10px] text-slate-400 tabular-nums">
                        {bl.confidenceScore}%
                      </span>
                    </div>
                    <span className="text-[10px] text-slate-400 tabular-nums">
                      {fmtShortDate(bl.updatedAt)}
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => onSelectEntity(bl.entity.id)}
                      className="inline-flex items-center gap-1.5 text-left text-[13px] font-semibold text-slate-100 hover:text-[#C7F33C] transition-colors cursor-pointer min-w-0"
                      title="Click to open company details"
                    >
                      <Building2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span className="truncate">{bl.entity.canonicalName}</span>
                    </button>
                    <span className="text-[10px] text-slate-400 shrink-0 font-mono">
                      {bl.entity.verificationStatus}
                    </span>
                  </div>

                  {bl.isStale && (
                    <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-amber-950/50 border border-amber-500/40 text-[11px] text-amber-300">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                      <span>
                        Stale (&gt;24m) — Brand evidence dated {bl.latestEvidenceDate}
                      </span>
                    </div>
                  )}

                  {(() => {
                    const safeWebsite = toSafeHttpUrl(bl.entity.website);
                    if (!safeWebsite) return null;
                    return (
                      <a
                        href={safeWebsite}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-[11px] text-[#C7F33C] hover:underline"
                      >
                        <ExternalLink className="w-3 h-3" />
                        <span>{bl.entity.rootDomain || safeWebsite}</span>
                      </a>
                    );
                  })()}

                  {bl.reviewStatus === "PENDING_REVIEW" ? (
                    <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#4E4F50]">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleReviewAction("brand_link", bl.id, "reject")}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-rose-950/50 border border-rose-500/40 text-xs font-semibold text-rose-300 hover:bg-rose-900/50 disabled:opacity-40 cursor-pointer transition-colors"
                      >
                        {isRejecting ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <X className="w-3.5 h-3.5" />
                        )}
                        <span>Reject</span>
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleReviewAction("brand_link", bl.id, "approve")}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#C7F33C] text-black hover:bg-[#b5dc35] text-xs font-bold disabled:opacity-40 cursor-pointer transition-colors"
                      >
                        {isApproving ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                        )}
                        <span>Approve</span>
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center justify-between pt-1.5 border-t border-[#4E4F50] text-[10px] text-slate-400">
                      <span
                        className={
                          bl.reviewStatus === "APPROVED"
                            ? "text-emerald-400 font-semibold"
                            : "text-rose-400 font-semibold"
                        }
                      >
                        {bl.reviewStatus === "APPROVED" ? "Approved" : "Rejected"}
                      </span>
                      <span className="tabular-nums">{fmtShortDate(bl.updatedAt)}</span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </SlideOverPanel>
  );
}
