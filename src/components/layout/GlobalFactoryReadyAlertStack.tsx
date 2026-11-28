"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  ExternalLink,
  Loader2,
  Package,
  X,
  Zap,
} from "lucide-react";
import {
  acknowledgeSaleReadyAlert,
  dismissSaleReadyAlert,
  getMyPendingSaleReadyAlerts,
  markSaleReadyAlertCopied,
} from "@/lib/actions/sale-ready-ack";
import {
  buildCustomerLoadingChatMessage,
  formatBangkokTimeHM,
  formatFriendlyEnglishDate,
  type SaleReadyAckAlertDTO,
} from "@/lib/progress/sale-ready-ack";
import {
  NOTIFICATIONS_CHANGED_EVENT,
  SALE_READY_ALERT_BRIDGE_EVENT,
  broadcastEventAcrossTabs,
} from "@/lib/pusher-connection-manager";

interface GlobalFactoryReadyAlertStackProps {
  userId: string;
}

interface BridgeDetail {
  eventName:
    | "sale-ready-alert"
    | "sale-ready-alert-updated"
    | "sale-ready-alert-dismissed";
  payload: unknown;
}

function playSubtleAlertChime() {
  if (typeof window === "undefined") return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(1174.66, ctx.currentTime + 0.12);
    gain.gain.setValueAtTime(0.06, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.36);
    setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 450);
  } catch {
    // Ignore autoplay restrictions silently
  }
}

function copyTextSynchronously(text: string) {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      void navigator.clipboard.writeText(text).catch(() => {
        fallbackCopy(text);
      });
      return;
    }
  } catch {
    // Fallback below
  }
  fallbackCopy(text);
}

function fallbackCopy(text: string) {
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    document.execCommand("copy");
    document.body.removeChild(ta);
  } catch {
    // Ignore clipboard fallback error
  }
}

function formatCountdown(remainingMs: number): string {
  const safeSec = Math.max(0, Math.floor(remainingMs / 1000));
  const mins = Math.floor(safeSec / 60);
  const secs = safeSec % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function GlobalFactoryReadyAlertStack({
  userId,
}: GlobalFactoryReadyAlertStackProps) {
  const [alerts, setAlerts] = useState<SaleReadyAckAlertDTO[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [busyActionById, setBusyActionById] = useState<Record<string, string>>(
    {}
  );
  const [justDoneId, setJustDoneId] = useState<string | null>(null);
  const [copiedJustNowId, setCopiedJustNowId] = useState<string | null>(null);
  const [errorById, setErrorById] = useState<Record<string, string>>({});
  const syncInFlightRef = useRef(false);

  const syncAlerts = useCallback(async () => {
    if (!userId || syncInFlightRef.current) return;
    syncInFlightRef.current = true;
    try {
      const list = await getMyPendingSaleReadyAlerts();
      setAlerts(list);
    } catch (err) {
      console.warn("[SaleReadyAlertStack] Failed to sync alerts:", err);
    } finally {
      syncInFlightRef.current = false;
    }
  }, [userId]);

  // Initial load + recover on tab focus, online, or Pusher subscription sync
  useEffect(() => {
    if (!userId) {
      setAlerts([]);
      return;
    }
    void syncAlerts();

    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        void syncAlerts();
      }
    };
    const handleOnline = () => {
      if (document.visibilityState === "visible") {
        void syncAlerts();
      }
    };
    const handleNotifsChanged = () => {
      void syncAlerts();
    };
    const handleBridgeEvent = (evt: Event) => {
      const detail = (evt as CustomEvent<BridgeDetail>).detail;
      if (!detail) return;
      if (
        detail.eventName === "sale-ready-alert" ||
        detail.eventName === "sale-ready-alert-updated"
      ) {
        const incoming = detail.payload as SaleReadyAckAlertDTO | null;
        if (!incoming?.id) return;
        setAlerts((prev) => {
          const exists = prev.some((a) => a.id === incoming.id);
          if (incoming.dismissedAt || incoming.status === "SUPERSEDED") {
            return prev.filter((a) => a.id !== incoming.id);
          }
          if (exists) {
            return prev.map((a) => (a.id === incoming.id ? incoming : a));
          }
          return [incoming, ...prev];
        });
        if (detail.eventName === "sale-ready-alert") {
          setActiveIndex(0);
          playSubtleAlertChime();
          if (
            typeof window !== "undefined" &&
            "Notification" in window &&
            Notification.permission === "granted" &&
            document.visibilityState === "hidden"
          ) {
            try {
              new Notification("Order Ready Date Confirmed", {
                body: `${incoming.dealTopic} · Ready ${formatFriendlyEnglishDate(
                  incoming.confirmedReadyDate
                )}`,
                tag: `sale-ready-${incoming.id}`,
              });
            } catch {
              // Ignore desktop notification failures
            }
          }
        }
      } else if (detail.eventName === "sale-ready-alert-dismissed") {
        const payload = detail.payload as { id?: string } | null;
        if (!payload?.id) return;
        setAlerts((prev) => prev.filter((a) => a.id !== payload.id));
      }
    };

    window.addEventListener(NOTIFICATIONS_CHANGED_EVENT, handleNotifsChanged);
    window.addEventListener(SALE_READY_ALERT_BRIDGE_EVENT, handleBridgeEvent);
    document.addEventListener("visibilitychange", handleVisibility);
    window.addEventListener("online", handleOnline);

    return () => {
      window.removeEventListener(
        NOTIFICATIONS_CHANGED_EVENT,
        handleNotifsChanged
      );
      window.removeEventListener(
        SALE_READY_ALERT_BRIDGE_EVENT,
        handleBridgeEvent
      );
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("online", handleOnline);
    };
  }, [userId, syncAlerts]);

  // Clamp activeIndex cleanly whenever stack size changes
  const safeActiveIndex =
    alerts.length === 0 ? 0 : Math.min(activeIndex, alerts.length - 1);

  const pendingAlerts = useMemo(
    () => alerts.filter((a) => a.status === "PENDING"),
    [alerts]
  );

  // Live 1s countdown ONLY while a PENDING alert exists
  useEffect(() => {
    if (pendingAlerts.length === 0) return;
    setNowMs(Date.now());
    const id = setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => clearInterval(id);
  }, [pendingAlerts.length]);

  // Single non-polling safety-net timer aligned to earliest scheduledAutoAckAt
  const earliestScheduledAtMs = useMemo(() => {
    if (pendingAlerts.length === 0) return null;
    let earliest = Infinity;
    for (const a of pendingAlerts) {
      const t = new Date(a.scheduledAutoAckAt).getTime();
      if (!Number.isNaN(t) && t < earliest) earliest = t;
    }
    return Number.isFinite(earliest) ? earliest : null;
  }, [pendingAlerts]);

  useEffect(() => {
    if (earliestScheduledAtMs === null) return;
    const delayMs = Math.max(1500, earliestScheduledAtMs - Date.now() + 1500);
    const cappedDelayMs = Math.min(delayMs, 24 * 60 * 60 * 1000);
    const timer = setTimeout(() => {
      if (document.visibilityState === "visible") {
        void syncAlerts();
      }
    }, cappedDelayMs);
    return () => clearTimeout(timer);
  }, [earliestScheduledAtMs, syncAlerts]);

  const setBusy = (alertId: string, action: string | null) => {
    setBusyActionById((prev) => {
      if (!action) {
        const next = { ...prev };
        delete next[alertId];
        return next;
      }
      return { ...prev, [alertId]: action };
    });
  };

  /**
   * Single-click "Acknowledged" button:
   * 1) Immediately copies customer English message to clipboard (within user gesture)
   * 2) Updates Production Flow (Stage 4 + factoryReadyDateAcknowledgedAt + goodsReadyDate)
   * 3) Logs full customer message to Deal Activity
   * 4) Briefly flashes "Copied & Acknowledged ✓" then slides card off the stack
   */
  const handleOneClickAcknowledged = async (alert: SaleReadyAckAlertDTO) => {
    const customerMessage = buildCustomerLoadingChatMessage({
      companyName: alert.companyName,
      confirmedReadyDate: alert.confirmedReadyDate,
    });
    copyTextSynchronously(customerMessage);

    setBusy(alert.id, "ack");
    setErrorById((prev) => ({ ...prev, [alert.id]: "" }));
    try {
      await acknowledgeSaleReadyAlert(alert.id);
      setJustDoneId(alert.id);
      broadcastEventAcrossTabs(
        `private-user-${userId}`,
        "sale-ready-alert-dismissed",
        { id: alert.id, opportunityId: alert.opportunityId }
      );
      setTimeout(() => {
        setAlerts((prev) => prev.filter((a) => a.id !== alert.id));
        setJustDoneId((cur) => (cur === alert.id ? null : cur));
      }, 900);
    } catch (err) {
      setErrorById((prev) => ({
        ...prev,
        [alert.id]:
          err instanceof Error ? err.message : "Failed to acknowledge alert",
      }));
    } finally {
      setBusy(alert.id, null);
    }
  };

  const handleCopyOnly = async (alert: SaleReadyAckAlertDTO) => {
    const customerMessage = buildCustomerLoadingChatMessage({
      companyName: alert.companyName,
      confirmedReadyDate: alert.confirmedReadyDate,
    });
    copyTextSynchronously(customerMessage);

    setCopiedJustNowId(alert.id);
    setTimeout(() => {
      setCopiedJustNowId((cur) => (cur === alert.id ? null : cur));
    }, 2200);

    try {
      const res = await markSaleReadyAlertCopied(alert.id);
      setAlerts((prev) =>
        prev.map((a) => (a.id === res.alert.id ? res.alert : a))
      );
      broadcastEventAcrossTabs(
        `private-user-${userId}`,
        "sale-ready-alert-updated",
        res.alert
      );
    } catch {
      // Clipboard copy already succeeded
    }
  };

  const handleDismiss = async (alert: SaleReadyAckAlertDTO) => {
    if (alert.status === "PENDING") return;
    setBusy(alert.id, "dismiss");
    setErrorById((prev) => ({ ...prev, [alert.id]: "" }));
    try {
      await dismissSaleReadyAlert(alert.id);
      setAlerts((prev) => prev.filter((a) => a.id !== alert.id));
      broadcastEventAcrossTabs(
        `private-user-${userId}`,
        "sale-ready-alert-dismissed",
        { id: alert.id, opportunityId: alert.opportunityId }
      );
    } catch (err) {
      setErrorById((prev) => ({
        ...prev,
        [alert.id]:
          err instanceof Error ? err.message : "Failed to dismiss alert",
      }));
    } finally {
      setBusy(alert.id, null);
    }
  };

  if (alerts.length === 0) return null;

  // Order deck starting from activeIndex so user can cycle stacked cards smoothly
  const orderedDeck = [
    ...alerts.slice(safeActiveIndex),
    ...alerts.slice(0, safeActiveIndex),
  ];
  const frontAlert = orderedDeck[0];
  const backCards = orderedDeck.slice(1, 3); // up to 2 layered depth cards behind front card

  const isPending = frontAlert.status === "PENDING";
  const isAutoAck = frontAlert.status === "AUTO_ACK";
  const isJustDone = justDoneId === frontAlert.id;
  const busyAction = busyActionById[frontAlert.id];
  const errMsg = errorById[frontAlert.id];

  const slaStartMs = new Date(frontAlert.slaStartedAt).getTime();
  const slaDeadlineMs = new Date(frontAlert.slaDeadlineAt).getTime();
  const isWaitingWorkHours = isPending && nowMs < slaStartMs;
  const remainingMs = Math.max(0, slaDeadlineMs - nowMs);
  const readyDateLabel = formatFriendlyEnglishDate(frontAlert.confirmedReadyDate);
  const customerLabel = frontAlert.companyName?.trim() || "Customer";

  const stackBottomPad = backCards.length === 2 ? "pb-7" : backCards.length === 1 ? "pb-4" : "";

  return (
    <div
      className="fixed top-[70px] right-4 z-[60] w-[356px] max-w-[calc(100vw-2rem)] pointer-events-none select-none"
      role="region"
      aria-label="Order Ready Alerts"
    >
      {/* True Stacked Card Deck Container */}
      <div className={`relative ${stackBottomPad}`}>
        {/* Back Depth Cards (peeking beneath front card) */}
        {backCards
          .slice()
          .reverse()
          .map((bgAlert, revIdx) => {
            const depth = backCards.length - revIdx; // 1 = directly behind, 2 = further behind
            const offsetStyle =
              depth === 1
                ? "translate-y-3 scale-[0.95] opacity-85 z-20 bg-[#323436] border-[#EF4444]/65"
                : "translate-y-6 scale-[0.90] opacity-55 z-10 bg-[#2B2D2F] border-[#EF4444]/35";

            return (
              <div
                key={bgAlert.id}
                onClick={() => {
                  const idx = alerts.findIndex((a) => a.id === bgAlert.id);
                  if (idx >= 0) setActiveIndex(idx);
                }}
                title={`Switch to: ${bgAlert.dealTopic}`}
                className={`pointer-events-auto absolute inset-0 rounded-[24px] border-2 transition-all duration-200 cursor-pointer hover:opacity-100 ${offsetStyle}`}
              />
            );
          })}

        {/* Front Active Card — matching Clear Today KanbanCard DNA with Red Border */}
        <div
          key={frontAlert.id}
          className={`pointer-events-auto relative z-30 rounded-[24px] bg-[#3A3B3C] border-2 transition-all duration-200 pt-5 pb-3.5 px-4 ${
            isJustDone
              ? "border-emerald-400"
              : "border-[#EF4444]"
          }`}
          style={{
            boxShadow: "0 16px 36px rgba(0, 0, 0, 0.48)",
          }}
        >
          {/* Floating Top Capsule Pill (mirrors KanbanCard Quick Note capsule) */}
          <div className="absolute -top-3.5 left-1/2 -translate-x-1/2 z-40">
            <div
              className={`h-7 px-3.5 rounded-full border border-[#3A3B3C] shadow-md inline-flex items-center gap-1.5 text-xs font-bold whitespace-nowrap ${
                isJustDone
                  ? "bg-emerald-300 text-slate-900"
                  : isAutoAck
                  ? "bg-amber-200 text-slate-900"
                  : "bg-slate-200 text-slate-900"
              }`}
            >
              {isJustDone ? (
                <>
                  <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                  <span>Copied &amp; Acknowledged</span>
                </>
              ) : isAutoAck ? (
                <>
                  <Zap className="w-3.5 h-3.5 text-amber-700" />
                  <span>
                    Auto-Acknowledged
                    {frontAlert.acknowledgedAt
                      ? ` · ${formatBangkokTimeHM(frontAlert.acknowledgedAt)}`
                      : ""}
                  </span>
                </>
              ) : (
                <>
                  <Clock className="w-3.5 h-3.5 text-red-600" />
                  <span>
                    {isWaitingWorkHours
                      ? "Order Ready · 08:00"
                      : `Order Ready · ${formatCountdown(remainingMs)}`}
                  </span>
                </>
              )}
            </div>
          </div>

          {/* Card Header: Deal Title + Code Name + Open Deal Shortcut */}
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0 flex-1">
              <div className="text-[15px] font-bold text-white leading-snug truncate">
                {frontAlert.dealTopic}
                {frontAlert.codeName ? (
                  <span className="ml-1.5 text-xs font-mono font-normal text-slate-300">
                    ({frontAlert.codeName})
                  </span>
                ) : null}
              </div>
              {frontAlert.actorName && (
                <div className="text-[11px] text-slate-400 truncate mt-0.5">
                  Confirmed by {frontAlert.actorName}
                </div>
              )}
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <Link
                href={`/pipeline?dealId=${encodeURIComponent(
                  frontAlert.opportunityId
                )}&tab=progress`}
                className="w-7 h-7 rounded-full flex items-center justify-center text-slate-400 hover:text-white hover:bg-[#4E4F50] transition-colors"
                title="Open card in Production Flow"
              >
                <ExternalLink className="w-3.5 h-3.5" />
              </Link>
              {!isPending && !isJustDone && (
                <button
                  type="button"
                  disabled={busyAction === "dismiss"}
                  onClick={() => void handleDismiss(frontAlert)}
                  className="w-7 h-7 rounded-full flex items-center justify-center text-slate-400 hover:text-white hover:bg-[#4E4F50] transition-colors cursor-pointer disabled:opacity-40"
                  title="Dismiss"
                  aria-label="Dismiss alert"
                >
                  {busyAction === "dismiss" ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <X className="w-3.5 h-3.5" />
                  )}
                </button>
              )}
            </div>
          </div>

          {/* Clean Body: Order Ready Date + Concise English Copy */}
          <div className="mt-3 space-y-1.5">
            <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-white">
              <Package className="w-3.5 h-3.5 text-[#EF4444] shrink-0" />
              <span className="text-slate-300 font-medium">Ready Date:</span>
              <span className="text-white font-bold tabular-nums">
                {readyDateLabel}
              </span>
            </div>

            <p className="text-xs text-slate-300 leading-relaxed">
              {isJustDone
                ? "Production Flow & Activity updated. Message copied — ready to paste to customer."
                : isAutoAck
                ? "Flow & Activity already updated automatically. Copy the message to notify the customer, then dismiss."
                : "Factory confirmed readiness. Click Acknowledged to update Flow, log Activity & copy customer message."}
            </p>
          </div>

          {errMsg && (
            <div className="mt-2 text-[11px] text-red-300 font-medium">
              {errMsg}
            </div>
          )}

          {/* Bottom Pill Row (mirrors Clear Today KanbanCard bottom bar) */}
          <div className="mt-4 flex items-center justify-between gap-2">
            {/* Customer Name Pill */}
            <span
              className="h-7 px-3 rounded-full bg-[#252728] text-slate-200 text-xs font-medium inline-flex items-center truncate max-w-[140px]"
              title={customerLabel}
            >
              {customerLabel}
            </span>

            {/* Right Action Pill(s) */}
            {isPending ? (
              <button
                type="button"
                disabled={busyAction === "ack" || isJustDone}
                onClick={() => void handleOneClickAcknowledged(frontAlert)}
                className="h-8 px-4 rounded-full bg-[#EF4444] hover:bg-[#DC2626] text-white text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60 shrink-0"
              >
                {busyAction === "ack" ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                )}
                <span>Acknowledged</span>
              </button>
            ) : (
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => void handleCopyOnly(frontAlert)}
                  className={`h-7 px-3 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                    copiedJustNowId === frontAlert.id
                      ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/50"
                      : "bg-[#EF4444] hover:bg-[#DC2626] text-white"
                  }`}
                >
                  {copiedJustNowId === frontAlert.id ? (
                    <>
                      <Check className="w-3 h-3" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3 h-3" />
                      <span>Copy</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  disabled={busyAction === "dismiss"}
                  onClick={() => void handleDismiss(frontAlert)}
                  className="h-7 px-3 rounded-full bg-[#252728] hover:bg-[#4E4F50] text-slate-200 border border-[#4E4F50] text-xs font-medium inline-flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-40"
                >
                  <span>Dismiss</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Compact Stack Navigator Pill (only when 2+ cards are stacked) */}
      {alerts.length > 1 && (
        <div className="mt-1.5 flex items-center justify-end">
          <div className="pointer-events-auto inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#252728]/95 border border-[#4E4F50] text-[11px] font-semibold text-slate-200 shadow-md">
            <button
              type="button"
              onClick={() =>
                setActiveIndex(
                  (prev) => (prev - 1 + alerts.length) % alerts.length
                )
              }
              className="w-5 h-5 rounded-full flex items-center justify-center text-slate-400 hover:text-white hover:bg-[#3A3B3C] cursor-pointer"
              aria-label="Previous alert"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <span className="px-1 tabular-nums text-[11px]">
              {safeActiveIndex + 1} / {alerts.length}
            </span>
            <button
              type="button"
              onClick={() =>
                setActiveIndex((prev) => (prev + 1) % alerts.length)
              }
              className="w-5 h-5 rounded-full flex items-center justify-center text-slate-400 hover:text-white hover:bg-[#3A3B3C] cursor-pointer"
              aria-label="Next alert"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
