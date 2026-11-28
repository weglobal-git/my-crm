"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  FilePlus2,
  Loader2,
  X,
  Zap,
  ChevronDown,
  ChevronUp,
  CalendarCheck2,
} from "lucide-react";
import {
  acknowledgeSaleReadyAlert,
  dismissSaleReadyAlert,
  getMyPendingSaleReadyAlerts,
  logSaleReadyAlertToActivity,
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
    // Ignore autoplay restriction errors silently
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
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [busyActionById, setBusyActionById] = useState<Record<string, string>>(
    {}
  );
  const [copiedJustNowId, setCopiedJustNowId] = useState<string | null>(null);
  const [expandedPreviewIds, setExpandedPreviewIds] = useState<
    Record<string, boolean>
  >({});
  const [showAllStacked, setShowAllStacked] = useState(false);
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

  // Initial load + recover whenever notifications sync (tab visible, online, subscription_succeeded)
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
          playSubtleAlertChime();
          if (
            typeof window !== "undefined" &&
            "Notification" in window &&
            Notification.permission === "granted" &&
            document.visibilityState === "hidden"
          ) {
            try {
              new Notification("โรงงานยืนยันวันสินค้าเข้าคลังแล้ว", {
                body: `${incoming.dealTopic} · พร้อมเข้าคลัง ${formatFriendlyEnglishDate(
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

  // 1-second live SLA countdown ONLY while there is at least one PENDING alert visible
  const pendingAlerts = useMemo(
    () => alerts.filter((a) => a.status === "PENDING"),
    [alerts]
  );

  useEffect(() => {
    if (pendingAlerts.length === 0) return;
    setNowMs(Date.now());
    const id = setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => clearInterval(id);
  }, [pendingAlerts.length]);

  // Single scheduled safety-net trigger at earliest `scheduledAutoAckAt + 1.5s` (zero interval polling)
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
    // Cap timeout safely to 24h for long weekend spans; visibilitychange handles morning wake-up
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

  const handleAcknowledge = async (alert: SaleReadyAckAlertDTO) => {
    setBusy(alert.id, "ack");
    setErrorById((prev) => ({ ...prev, [alert.id]: "" }));
    try {
      const res = await acknowledgeSaleReadyAlert(alert.id);
      setAlerts((prev) =>
        prev.map((a) => (a.id === res.alert.id ? res.alert : a))
      );
      broadcastEventAcrossTabs(
        `private-user-${userId}`,
        "sale-ready-alert-updated",
        res.alert
      );
    } catch (err) {
      setErrorById((prev) => ({
        ...prev,
        [alert.id]:
          err instanceof Error ? err.message : "ไม่สามารถกดรับทราบได้",
      }));
    } finally {
      setBusy(alert.id, null);
    }
  };

  const handleCopyMessage = async (alert: SaleReadyAckAlertDTO) => {
    const message = buildCustomerLoadingChatMessage({
      companyName: alert.companyName,
      confirmedReadyDate: alert.confirmedReadyDate,
      freeStorageUntilDate: alert.freeStorageUntilDate,
    });

    try {
      await navigator.clipboard.writeText(message);
    } catch {
      // Fallback textarea copy
      const ta = document.createElement("textarea");
      ta.value = message;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
    }

    setCopiedJustNowId(alert.id);
    setTimeout(() => {
      setCopiedJustNowId((cur) => (cur === alert.id ? null : cur));
    }, 2500);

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
      // Clipboard copy already succeeded locally
    }
  };

  const handleLogActivity = async (alert: SaleReadyAckAlertDTO) => {
    if (alert.activityLoggedAt) return;
    setBusy(alert.id, "activity");
    setErrorById((prev) => ({ ...prev, [alert.id]: "" }));
    try {
      const res = await logSaleReadyAlertToActivity(alert.id);
      setAlerts((prev) =>
        prev.map((a) => (a.id === res.alert.id ? res.alert : a))
      );
      broadcastEventAcrossTabs(
        `private-user-${userId}`,
        "sale-ready-alert-updated",
        res.alert
      );
    } catch (err) {
      setErrorById((prev) => ({
        ...prev,
        [alert.id]:
          err instanceof Error ? err.message : "ไม่สามารถบันทึกลง Activity ได้",
      }));
    } finally {
      setBusy(alert.id, null);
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
          err instanceof Error ? err.message : "ไม่สามารถปิดแจ้งเตือนได้",
      }));
    } finally {
      setBusy(alert.id, null);
    }
  };

  if (alerts.length === 0) return null;

  const visibleAlerts = showAllStacked ? alerts : alerts.slice(0, 3);
  const hiddenCount = Math.max(0, alerts.length - visibleAlerts.length);

  return (
    <div
      className="fixed top-[62px] right-4 z-[60] w-[392px] max-w-[calc(100vw-2rem)] flex flex-col gap-2.5 pointer-events-none"
      role="region"
      aria-label="แจ้งเตือนโรงงานยืนยันวันสินค้าเข้าคลัง"
    >
      {visibleAlerts.map((alert) => {
        const isPending = alert.status === "PENDING";
        const isAutoAck = alert.status === "AUTO_ACK";
        const isManualAck = alert.status === "MANUAL_ACK";
        const busyAction = busyActionById[alert.id];
        const slaStartMs = new Date(alert.slaStartedAt).getTime();
        const slaDeadlineMs = new Date(alert.slaDeadlineAt).getTime();
        const isWaitingWorkHours = isPending && nowMs < slaStartMs;
        const remainingMs = Math.max(0, slaDeadlineMs - nowMs);
        const isUrgent =
          isPending && !isWaitingWorkHours && remainingMs <= 5 * 60 * 1000;
        const isPreviewOpen = Boolean(expandedPreviewIds[alert.id]);
        const errMsg = errorById[alert.id];
        const chatPreview = isPreviewOpen
          ? buildCustomerLoadingChatMessage({
              companyName: alert.companyName,
              confirmedReadyDate: alert.confirmedReadyDate,
              freeStorageUntilDate: alert.freeStorageUntilDate,
            })
          : "";

        return (
          <div
            key={alert.id}
            className={`pointer-events-auto rounded-2xl bg-[#252728] border overflow-hidden transition-all ${
              isPending
                ? "border-[#C7F33C]/70"
                : isAutoAck
                ? "border-amber-400/60"
                : "border-[#4E4F50]"
            }`}
            style={{
              boxShadow: "0 14px 36px rgba(0,0,0,0.45)",
            }}
          >
            {/* Top Status Stripe */}
            <div
              className={`h-1 w-full ${
                isPending
                  ? "bg-[#C7F33C]"
                  : isAutoAck
                  ? "bg-amber-400"
                  : "bg-emerald-400"
              }`}
            />

            <div className="p-3.5 space-y-2.5">
              {/* Row 1: Badge + Countdown / Ack Timestamp + Open Deal Link */}
              <div className="flex items-center justify-between gap-2">
                {isPending ? (
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#C7F33C]">
                    <CalendarCheck2 className="w-3.5 h-3.5 shrink-0" />
                    โรงงานยืนยันวันสินค้าเข้าคลัง
                  </span>
                ) : isAutoAck ? (
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-amber-300">
                    <Zap className="w-3.5 h-3.5 shrink-0" />
                    ระบบรับทราบให้แล้ว
                    {alert.acknowledgedAt
                      ? ` (${formatBangkokTimeHM(alert.acknowledgedAt)} น.)`
                      : ""}
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-emerald-300">
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    รับทราบและอัปเดตขั้นตอนแล้ว
                    {alert.acknowledgedAt
                      ? ` (${formatBangkokTimeHM(alert.acknowledgedAt)} น.)`
                      : ""}
                  </span>
                )}

                <div className="flex items-center gap-1.5 shrink-0">
                  {isPending && (
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold tabular-nums ${
                        isWaitingWorkHours
                          ? "bg-[#3A3B3C] text-slate-300"
                          : isUrgent
                          ? "bg-amber-500/20 text-amber-300"
                          : "bg-[#C7F33C]/15 text-[#C7F33C]"
                      }`}
                    >
                      <Clock className="w-3 h-3" />
                      {isWaitingWorkHours
                        ? "เริ่มนับ 08:00"
                        : formatCountdown(remainingMs)}
                    </span>
                  )}

                  <Link
                    href={`/pipeline?dealId=${encodeURIComponent(
                      alert.opportunityId
                    )}&tab=progress`}
                    className="w-6 h-6 rounded-full flex items-center justify-center text-slate-400 hover:text-white hover:bg-[#3A3B3C] transition-colors"
                    title="เปิดดูการ์ดใน Production Flow"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                  </Link>

                  {!isPending && (
                    <button
                      type="button"
                      disabled={busyAction === "dismiss"}
                      onClick={() => void handleDismiss(alert)}
                      className="w-6 h-6 rounded-full flex items-center justify-center text-slate-400 hover:text-white hover:bg-[#3A3B3C] transition-colors cursor-pointer disabled:opacity-40"
                      title="ปิดแจ้งเตือน (Dismiss)"
                      aria-label="ปิดแจ้งเตือน"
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

              {/* Row 2: Deal Title + Code Name + Customer */}
              <div className="min-w-0">
                <div className="text-[13px] font-semibold text-white leading-snug truncate">
                  {alert.dealTopic}
                  {alert.codeName ? (
                    <span className="ml-1.5 text-xs font-mono font-normal text-slate-300">
                      ({alert.codeName})
                    </span>
                  ) : null}
                </div>
                <div className="text-[11px] text-slate-400 truncate mt-0.5">
                  {alert.companyName || "—"}
                  {alert.actorName ? ` · ยืนยันโดย ${alert.actorName}` : ""}
                </div>
              </div>

              {/* Row 3: Ready Date & 15-Day Free Storage Strip */}
              <div className="rounded-xl bg-[#1C1C1D] border border-[#3A3B3C] px-3 py-2 grid grid-cols-2 gap-2">
                <div>
                  <div className="text-[10px] text-slate-400">
                    วันสินค้าเข้าคลัง
                  </div>
                  <div className="text-xs font-bold text-[#C7F33C] tabular-nums mt-0.5">
                    {formatFriendlyEnglishDate(alert.confirmedReadyDate)}
                  </div>
                </div>
                <div className="border-l border-[#3A3B3C] pl-2.5">
                  <div className="text-[10px] text-slate-400">
                    ฟรีฝากคลัง 15 วันถึง
                  </div>
                  <div className="text-xs font-semibold text-slate-200 tabular-nums mt-0.5">
                    {formatFriendlyEnglishDate(alert.freeStorageUntilDate)}
                  </div>
                </div>
              </div>

              {/* Auto-Ack Reminder Banner */}
              {isAutoAck && (
                <div className="text-[11px] text-amber-200/90 bg-amber-500/10 border border-amber-400/25 rounded-lg px-2.5 py-1.5 leading-relaxed">
                  ระบบอัปเดตขั้นตอนให้แล้วเพื่อรักษา SLA — กรุณาคัดลอกข้อความแจ้งลูกค้าและบันทึกลง Activity ก่อนกดปิดครับ
                </div>
              )}

              {/* Optional Collapsible English Chat Message Preview */}
              <div>
                <button
                  type="button"
                  onClick={() =>
                    setExpandedPreviewIds((prev) => ({
                      ...prev,
                      [alert.id]: !prev[alert.id],
                    }))
                  }
                  className="inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-slate-200 transition-colors cursor-pointer"
                >
                  {isPreviewOpen ? (
                    <ChevronUp className="w-3 h-3" />
                  ) : (
                    <ChevronDown className="w-3 h-3" />
                  )}
                  <span>
                    {isPreviewOpen
                      ? "ซ่อนตัวอย่างข้อความ (EN)"
                      : "ดูตัวอย่างข้อความแจ้งลูกค้า (EN)"}
                  </span>
                </button>
                {isPreviewOpen && (
                  <pre className="mt-1.5 rounded-lg bg-[#1C1C1D] border border-[#3A3B3C] p-2.5 text-[11px] text-slate-300 whitespace-pre-wrap font-sans leading-relaxed max-h-40 overflow-y-auto">
                    {chatPreview}
                  </pre>
                )}
              </div>

              {errMsg && (
                <div className="text-[11px] text-red-400">{errMsg}</div>
              )}

              {/* Action Buttons */}
              <div className="flex flex-col gap-2 pt-0.5">
                {isPending && (
                  <button
                    type="button"
                    disabled={busyAction === "ack"}
                    onClick={() => void handleAcknowledge(alert)}
                    className="w-full h-9 rounded-xl bg-[#C7F33C] hover:bg-[#b8e234] text-[#1C1C1D] text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
                  >
                    {busyAction === "ack" ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Check className="w-3.5 h-3.5" />
                    )}
                    <span>กดรับทราบ (อัปเดต Production Flow)</span>
                  </button>
                )}

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => void handleCopyMessage(alert)}
                    className={`h-8 px-2.5 rounded-xl text-[11px] font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer border ${
                      !isPending && !alert.copiedMessageAt
                        ? "bg-[#C7F33C] text-[#1C1C1D] border-[#C7F33C] hover:bg-[#b8e234]"
                        : copiedJustNowId === alert.id || alert.copiedMessageAt
                        ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/35 hover:bg-emerald-500/20"
                        : "bg-[#3A3B3C] text-white border-[#4E4F50] hover:bg-[#4E4F50]"
                    }`}
                  >
                    {copiedJustNowId === alert.id ? (
                      <>
                        <Check className="w-3.5 h-3.5 shrink-0" />
                        <span>คัดลอกแล้ว!</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5 shrink-0" />
                        <span>
                          {alert.copiedMessageAt
                            ? "Copy อีกครั้ง"
                            : "Copy ข้อความ (EN)"}
                        </span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    disabled={
                      Boolean(alert.activityLoggedAt) ||
                      busyAction === "activity"
                    }
                    onClick={() => void handleLogActivity(alert)}
                    className={`h-8 px-2.5 rounded-xl text-[11px] font-semibold inline-flex items-center justify-center gap-1.5 transition-colors border ${
                      alert.activityLoggedAt
                        ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/35 cursor-default"
                        : "bg-[#3A3B3C] text-white border-[#4E4F50] hover:bg-[#4E4F50] cursor-pointer disabled:opacity-50"
                    }`}
                  >
                    {busyAction === "activity" ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                    ) : alert.activityLoggedAt ? (
                      <Check className="w-3.5 h-3.5 shrink-0" />
                    ) : (
                      <FilePlus2 className="w-3.5 h-3.5 shrink-0" />
                    )}
                    <span>
                      {alert.activityLoggedAt
                        ? "บันทึก Activity แล้ว"
                        : "บันทึกลง Activity"}
                    </span>
                  </button>
                </div>

                {(isAutoAck || isManualAck) && (
                  <button
                    type="button"
                    disabled={busyAction === "dismiss"}
                    onClick={() => void handleDismiss(alert)}
                    className="w-full h-8 rounded-xl bg-transparent border border-[#4E4F50] hover:bg-[#3A3B3C] text-[11px] font-medium text-slate-300 hover:text-white inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
                  >
                    {busyAction === "dismiss" && (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    )}
                    <span>ปิดแจ้งเตือน (Dismiss)</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        );
      })}

      {hiddenCount > 0 && (
        <button
          type="button"
          onClick={() => setShowAllStacked(true)}
          className="pointer-events-auto self-end px-3 py-1.5 rounded-full bg-[#252728] border border-[#4E4F50] text-[11px] font-semibold text-[#C7F33C] hover:bg-[#3A3B3C] transition-colors cursor-pointer"
        >
          +{hiddenCount} รายการที่รอยืนยัน
        </button>
      )}
      {showAllStacked && alerts.length > 3 && (
        <button
          type="button"
          onClick={() => setShowAllStacked(false)}
          className="pointer-events-auto self-end px-3 py-1.5 rounded-full bg-[#252728] border border-[#4E4F50] text-[11px] font-medium text-slate-300 hover:text-white hover:bg-[#3A3B3C] transition-colors cursor-pointer"
        >
          ย่อเหลือ 3 รายการล่าสุด
        </button>
      )}
    </div>
  );
}
