"use client";

import React, { useState, useEffect, useCallback } from "react";
import useSWR from "swr";
import {
  AlertTriangle,
  Check,
  Copy,
  ExternalLink,
  Loader2,
  QrCode,
  RefreshCw,
  Send,
} from "lucide-react";
import {
  SettingsGroup,
  SettingsRow,
} from "@/components/layout/SettingsLayout";
import {
  disconnectMyLineAccount,
  generateMyLineLinkCode,
  getMyLineIntegrationStatus,
  sendMyTestLineNotification,
  toggleMyLineNotifications,
  type MyLineIntegrationStatus,
} from "@/lib/actions/line-profile";
import { useDialog } from "@/providers/DialogProvider";

export function LineNotificationSettings() {
  const { toast } = useDialog();
  const {
    data: status,
    mutate,
    isLoading,
  } = useSWR<MyLineIntegrationStatus>(
    "my-line-integration-status",
    () => getMyLineIntegrationStatus(),
    { revalidateOnFocus: true }
  );

  const [isGenerating, setIsGenerating] = useState(false);
  const [isToggling, setIsToggling] = useState(false);
  const [isDisconnecting, setIsDisconnecting] = useState(false);
  const [isSendingTest, setIsSendingTest] = useState(false);
  const [isQrExpanded, setIsQrExpanded] = useState(false);
  const [copied, setCopied] = useState(false);
  const [remainingSec, setRemainingSec] = useState<number>(0);

  const activeCode = status?.activeLinkCode ?? null;
  const activeExpiresAt = status?.activeLinkCodeExpiresAt ?? null;
  const isLinked = Boolean(status?.isLinked);

  useEffect(() => {
    if (!activeExpiresAt || isLinked) {
      setRemainingSec(0);
      return;
    }
    const updateCountdown = () => {
      const diff = Math.max(
        0,
        Math.floor((new Date(activeExpiresAt).getTime() - Date.now()) / 1000)
      );
      setRemainingSec(diff);
    };
    updateCountdown();
    const timer = setInterval(updateCountdown, 1000);
    return () => clearInterval(timer);
  }, [activeExpiresAt, isLinked]);

  // Fast DB-only 2.5s check ONLY while waiting for the user to send their 6-digit code in LINE
  useEffect(() => {
    if (!activeCode || isLinked || remainingSec <= 0) return;
    const poll = setInterval(() => {
      if (document.visibilityState === "visible") {
        void mutate(
          () => getMyLineIntegrationStatus({ skipExternalCheck: true }),
          { revalidate: false }
        );
      }
    }, 2500);
    return () => clearInterval(poll);
  }, [activeCode, isLinked, remainingSec, mutate]);

  const handleGenerateCode = useCallback(async () => {
    setIsGenerating(true);
    try {
      const res = await generateMyLineLinkCode();
      await mutate(
        (prev) =>
          prev
            ? {
                ...prev,
                activeLinkCode: res.code,
                activeLinkCodeExpiresAt: res.expiresAt,
              }
            : prev,
        { revalidate: false }
      );
      toast({
        title: "Pairing code generated",
        description: `Send ${res.code} to ${status?.botBasicId || "@694nilze"} on LINE within 10 minutes.`,
        type: "success",
      });
    } catch (err) {
      toast({
        title: "Failed to generate code",
        description:
          err instanceof Error ? err.message : "Please try again.",
        type: "error",
      });
    } finally {
      setIsGenerating(false);
    }
  }, [mutate, status?.botBasicId, toast]);

  const handleCopyCode = async () => {
    if (!activeCode) return;
    try {
      await navigator.clipboard.writeText(activeCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {}
  };

  const handleToggleNotify = async () => {
    if (!status) return;
    const nextEnabled = !status.lineNotifyEnabled;
    setIsToggling(true);
    try {
      await toggleMyLineNotifications(nextEnabled);
      await mutate(
        (prev) => (prev ? { ...prev, lineNotifyEnabled: nextEnabled } : prev),
        { revalidate: false }
      );
      toast({
        title: nextEnabled ? "LINE alerts enabled" : "LINE alerts paused",
        description: nextEnabled
          ? "You will receive Production Flow updates on LINE."
          : "LINE alerts are paused until you turn them back on.",
        type: "success",
      });
    } catch {
      toast({
        title: "Update failed",
        description: "Could not update LINE notification preference.",
        type: "error",
      });
    } finally {
      setIsToggling(false);
    }
  };

  const handleSendTest = async () => {
    setIsSendingTest(true);
    try {
      const res = await sendMyTestLineNotification();
      if (res.ok) {
        toast({
          title: "Test message sent",
          description: "Check your SB CRM chat in the LINE app.",
          type: "success",
        });
      } else {
        toast({
          title: "Failed to send test",
          description:
            res.error || "Please make sure you have not blocked the LINE OA.",
          type: "error",
        });
      }
    } finally {
      setIsSendingTest(false);
    }
  };

  const handleDisconnect = async () => {
    setIsDisconnecting(true);
    try {
      await disconnectMyLineAccount();
      await mutate(
        (prev) =>
          prev
            ? {
                ...prev,
                isLinked: false,
                lineDisplayName: null,
                activeLinkCode: null,
                activeLinkCodeExpiresAt: null,
              }
            : prev,
        { revalidate: false }
      );
      toast({
        title: "LINE account disconnected",
        description: "You can reconnect anytime using a new pairing code.",
        type: "info",
      });
    } catch {
      toast({
        title: "Disconnect failed",
        description: "Please try again.",
        type: "error",
      });
    } finally {
      setIsDisconnecting(false);
    }
  };

  const botId = status?.botBasicId || "@694nilze";
  const cleanBotId = botId.replace(/^@/, "");
  const addFriendUrl = `https://line.me/R/ti/p/${encodeURIComponent(botId)}`;
  const qrImageUrl = `https://qr-official.line.me/gs/M_${encodeURIComponent(cleanBotId)}_GW.png`;
  const mins = Math.floor(remainingSec / 60);
  const secs = remainingSec % 60;

  return (
    <>
      <SettingsGroup label="LINE Messaging">
        {isLoading ? (
          <SettingsRow>
            <div className="flex items-center gap-2 py-2 text-xs text-slate-400">
              <Loader2 className="w-4 h-4 animate-spin text-[#C7F33C]" />
              <span>Checking LINE connection status...</span>
            </div>
          </SettingsRow>
        ) : (
          <>
            {/* Row 1: Official Account QR Code + Status (mirrors Profile Picture row) */}
            <SettingsRow>
              <div className="flex items-center justify-between gap-4 w-full py-1">
                <div className="flex items-center gap-4 min-w-0">
                  <button
                    type="button"
                    onClick={() => setIsQrExpanded((prev) => !prev)}
                    className="w-16 h-16 rounded-xl bg-white p-1.5 border border-[#4E4F50] hover:border-[#C7F33C] transition-colors shrink-0 overflow-hidden flex items-center justify-center cursor-pointer"
                    title={isQrExpanded ? "Collapse QR code" : "Click to enlarge QR code"}
                  >
                    <img
                      src={qrImageUrl}
                      alt={`LINE Official Account QR code (${botId})`}
                      className="w-full h-full object-contain"
                    />
                  </button>
                  <div className="flex flex-col min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-semibold text-slate-100">
                        SB CRM Official Account
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold border ${
                          isLinked
                            ? "bg-[#C7F33C]/15 text-[#C7F33C] border-[#C7F33C]/40"
                            : "bg-[#252728] text-slate-400 border-[#4E4F50]"
                        }`}
                      >
                        {isLinked && <Check className="w-3 h-3" />}
                        {isLinked ? "Connected" : "Not Connected"}
                      </span>
                    </div>
                    <span className="text-xs text-slate-400 mt-0.5">
                      Scan QR code or add{" "}
                      <span className="font-mono text-slate-300">{botId}</span>{" "}
                      on LINE. Click QR to enlarge.
                    </span>
                  </div>
                </div>

                <a
                  href={addFriendUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="shrink-0 inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#252728] border border-[#4E4F50] hover:border-[#C7F33C] text-xs font-medium text-slate-200 hover:text-white transition-colors"
                >
                  <span>Add Friend</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            </SettingsRow>

            {/* Expanded Large QR Panel (mirrors Choose Avatar expandable drawer) */}
            {isQrExpanded && (
              <div className="px-6 py-5 bg-[#252728] border-b border-[#4E4F50] flex flex-col sm:flex-row items-center gap-5">
                <div className="w-44 h-44 rounded-2xl bg-white p-2.5 border border-[#4E4F50] shrink-0">
                  <img
                    src={qrImageUrl}
                    alt={`Large LINE QR code for ${botId}`}
                    className="w-full h-full object-contain"
                  />
                </div>
                <div className="flex-1 space-y-2 text-center sm:text-left">
                  <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#C7F33C]">
                    <QrCode className="w-3.5 h-3.5" />
                    <span>Scan with LINE App</span>
                  </div>
                  <p className="text-xs text-slate-300 leading-relaxed">
                    1. Open LINE on your phone and scan this QR code to add{" "}
                    <strong className="text-white">SB CRM ({botId})</strong> as a friend.
                    <br />
                    2. Click <strong className="text-white">Generate Code</strong> below and send the 6-digit code in the chat to link your account.
                  </p>
                  <button
                    type="button"
                    onClick={() => setIsQrExpanded(false)}
                    className="text-xs text-slate-400 hover:text-slate-200 cursor-pointer"
                  >
                    Close QR Preview
                  </button>
                </div>
              </div>
            )}

            {status?.tokenError && (
              <div className="px-6 py-3.5 bg-red-950/40 border-b border-red-800/50 flex items-start gap-3">
                <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                <div className="text-xs text-red-100/90 leading-relaxed space-y-1">
                  <p className="font-semibold text-red-200">
                    Invalid LINE_CHANNEL_ACCESS_TOKEN on this server
                  </p>
                  <p className="text-[11px] text-red-200/85">
                    {status.tokenError}
                  </p>
                </div>
              </div>
            )}

            {/* When NOT Linked: Pairing Code Generation + Active Code Row */}
            {!isLinked ? (
              <>
                {status?.isConfigured && status?.webhookActive === false && (
                  <div className="px-6 py-3.5 bg-amber-950/35 border-b border-amber-700/40 flex items-start gap-3">
                    <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                    <div className="text-xs text-amber-100/90 leading-relaxed space-y-1">
                      <p className="font-semibold text-amber-200">
                        LINE Webhook is currently OFF (Use webhook: Disabled)
                      </p>
                      <p className="text-[11px] text-amber-200/80">
                        Pairing codes sent to <span className="font-mono">{botId}</span> will not reach SB CRM until an admin enables{" "}
                        <strong className="text-amber-100">Use webhook</strong> in{" "}
                        <strong className="text-amber-100">LINE Developers Console → Messaging API → Webhook settings</strong>{" "}
                        and enables <strong className="text-amber-100">Webhooks</strong> in{" "}
                        <strong className="text-amber-100">LINE Official Account Manager → Response settings</strong>.
                      </p>
                    </div>
                  </div>
                )}
                <SettingsRow>
                  <div className="flex items-center justify-between gap-4 w-full py-1">
                    <div className="flex flex-col">
                      <span className="font-semibold text-slate-100">
                        Account Pairing
                      </span>
                      <span className="text-xs text-slate-400">
                        {status?.isConfigured
                          ? "Generate a 6-digit code and send it in chat with SB CRM to link your LINE account"
                          : "LINE Messaging API credentials are not configured on this server"}
                      </span>
                    </div>
                    <button
                      type="button"
                      disabled={isGenerating || !status?.isConfigured}
                      onClick={() => void handleGenerateCode()}
                      className="shrink-0 inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#C7F33C] text-black hover:bg-[#b0d635] text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
                    >
                      {isGenerating && (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      )}
                      {activeCode && remainingSec > 0
                        ? "Regenerate Code"
                        : "Generate Code"}
                    </button>
                  </div>
                </SettingsRow>

                {activeCode && remainingSec > 0 && (
                  <SettingsRow>
                    <div className="flex items-center justify-between gap-4 w-full py-1">
                      <div className="flex flex-col">
                        <span className="font-semibold text-slate-100">
                          Active Pairing Code
                        </span>
                        <span className="text-xs text-slate-400">
                          Send this code to{" "}
                          <span className="font-mono text-slate-300">
                            {botId}
                          </span>{" "}
                          · Expires in{" "}
                          <span className="tabular-nums text-[#C7F33C] font-medium">
                            {mins}:{String(secs).padStart(2, "0")}
                          </span>
                        </span>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <span className="text-lg font-bold font-mono tracking-[0.22em] text-[#C7F33C] bg-[#252728] border border-[#4E4F50] px-3 py-1 rounded-lg select-all">
                          {activeCode}
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleCopyCode()}
                          className="p-2 rounded-lg bg-[#252728] border border-[#4E4F50] text-slate-300 hover:text-white hover:border-[#C7F33C] transition-colors cursor-pointer"
                          title="Copy pairing code"
                        >
                          {copied ? (
                            <Check className="w-3.5 h-3.5 text-[#C7F33C]" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => void mutate()}
                          className="p-2 rounded-lg bg-[#252728] border border-[#4E4F50] text-slate-300 hover:text-white hover:border-[#C7F33C] transition-colors cursor-pointer"
                          title="Check connection status"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </SettingsRow>
                )}
              </>
            ) : (
              /* When Linked: Connected Account, Toggle, Test, Disconnect */
              <>
                <SettingsRow>
                  <div className="flex items-center justify-between w-full py-1">
                    <div className="flex flex-col">
                      <span className="font-semibold text-slate-100">
                        Connected LINE Account
                      </span>
                      <span className="text-xs text-slate-400">
                        Linked 1-to-1 with your CRM profile
                      </span>
                    </div>
                    <span className="text-[15px] text-slate-100 font-medium">
                      {status?.lineDisplayName || "LINE User"}
                    </span>
                  </div>
                </SettingsRow>

                <SettingsRow>
                  <div className="flex items-center justify-between w-full py-1">
                    <div className="flex flex-col">
                      <span className="font-semibold text-slate-100">
                        Production Flow Alerts
                      </span>
                      <span className="text-xs text-slate-400">
                        Receive LINE cards for stage handoffs, ready dates, and schedule changes
                      </span>
                    </div>
                    <button
                      type="button"
                      disabled={isToggling}
                      onClick={() => void handleToggleNotify()}
                      role="switch"
                      aria-checked={status?.lineNotifyEnabled}
                      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors cursor-pointer disabled:opacity-50 ${
                        status?.lineNotifyEnabled
                          ? "bg-[#C7F33C] border-[#C7F33C]"
                          : "bg-[#252728] border-[#4E4F50]"
                      }`}
                    >
                      <span
                        className={`inline-block h-4 w-4 rounded-full transition-transform ${
                          status?.lineNotifyEnabled
                            ? "translate-x-5 bg-[#1C1C1D]"
                            : "translate-x-1 bg-slate-400"
                        }`}
                      />
                    </button>
                  </div>
                </SettingsRow>

                <SettingsRow>
                  <div className="flex items-center justify-between w-full py-1">
                    <div className="flex flex-col">
                      <span className="font-semibold text-slate-100">
                        Test Notification
                      </span>
                      <span className="text-xs text-slate-400">
                        Send a sample Flex Message card to verify delivery
                      </span>
                    </div>
                    <button
                      type="button"
                      disabled={isSendingTest}
                      onClick={() => void handleSendTest()}
                      className="shrink-0 inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#C7F33C] text-black hover:bg-[#b0d635] text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
                    >
                      {isSendingTest ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Send className="w-3.5 h-3.5" />
                      )}
                      Send Test
                    </button>
                  </div>
                </SettingsRow>

                <SettingsRow>
                  <div className="flex items-center justify-between w-full py-1">
                    <div className="flex flex-col">
                      <span className="font-semibold text-slate-100">
                        Disconnect LINE
                      </span>
                      <span className="text-xs text-slate-400">
                        Unlink this LINE account from SB CRM alerts
                      </span>
                    </div>
                    <button
                      type="button"
                      disabled={isDisconnecting}
                      onClick={() => void handleDisconnect()}
                      className="shrink-0 inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-red-900/30 text-red-400 border border-red-900/50 hover:bg-red-900/50 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
                    >
                      {isDisconnecting && (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      )}
                      Disconnect
                    </button>
                  </div>
                </SettingsRow>
              </>
            )}
          </>
        )}
      </SettingsGroup>

      <SettingsGroup label="Alert Scope">
        <SettingsRow>
          <div className="flex items-center justify-between w-full py-1">
            <div className="flex flex-col">
              <span className="font-semibold text-slate-100">
                Production Flow
              </span>
              <span className="text-xs text-slate-400">
                Booking, production plan, factory ready dates, and schedule changes
              </span>
            </div>
            <span className="text-sm font-medium text-[#C7F33C] shrink-0">
              LINE &amp; In-App
            </span>
          </div>
        </SettingsRow>
        <SettingsRow>
          <div className="flex items-center justify-between w-full py-1">
            <div className="flex flex-col">
              <span className="font-semibold text-slate-100">Team Chat</span>
              <span className="text-xs text-slate-400">
                Internal deal messages, replies, and @mentions
              </span>
            </div>
            <span className="text-sm text-slate-400 shrink-0">In-App Only</span>
          </div>
        </SettingsRow>
      </SettingsGroup>
    </>
  );
}
