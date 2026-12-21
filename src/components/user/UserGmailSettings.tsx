"use client";

import React, { useState } from "react";
import Image from "next/image";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Loader2,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Unlink,
  Users,
} from "lucide-react";
import { SettingsGroup, SettingsRow } from "@/components/layout/SettingsLayout";
import { useMyGmailAccount } from "@/components/ui/gmail/useMyGmailAccount";
import {
  ALLOWED_COMPANY_GMAIL_DOMAIN,
  TEAM_EXPORT_GMAIL_EMAIL,
  buildDefaultSignatureForUser,
} from "@/lib/gmail/user-gmail-core";
import type { GmailSignatureFields } from "@/lib/gmail/gmail-mime-core";
import { useDialog } from "@/providers/DialogProvider";

interface UserGmailSettingsProps {
  oauthStatus?: string | null;
  oauthError?: string | null;
}

const SIGNATURE_FIELDS: ReadonlyArray<{
  key: keyof Omit<GmailSignatureFields, "enabled">;
  label: string;
  placeholder: string;
}> = [
  { key: "greeting", label: "Greeting", placeholder: "Warm Regards," },
  { key: "fullName", label: "Full Name", placeholder: "Your full name" },
  { key: "jobTitle", label: "Job Title", placeholder: "Export Sales" },
  { key: "mobile", label: "Mobile", placeholder: "(+66) 8X-XXX-XXXX (WhatsApp, Line)" },
  { key: "email", label: "Email", placeholder: TEAM_EXPORT_GMAIL_EMAIL },
  { key: "companyName", label: "Company", placeholder: "SB INTERLAB CO.,LTD" },
  { key: "addressLine1", label: "Address Line 1", placeholder: "9/1 Moo 6 Buengthonglang Lamlukka" },
  { key: "addressLine2", label: "Address Line 2", placeholder: "Pathumtanee Thailand 12150" },
  { key: "tel", label: "Office Tel", placeholder: "02-1507790" },
  { key: "websiteLabel", label: "Website Label", placeholder: "See Our Products" },
  { key: "websiteUrl", label: "Website URL", placeholder: "www.carebeau-enjoy.com" },
];

/**
 * Hybrid Team Inbox (export@ default + Personal @carebeau-enjoy.com Gmail + DB Signature)
 * settings inside Profile → My Gmail & Signature. Strictly flat dark UI (zero shadows, zero useEffect).
 */
export function UserGmailSettings({
  oauthStatus = null,
  oauthError = null,
}: UserGmailSettingsProps) {
  const { toast } = useDialog();
  const myGmail = useMyGmailAccount();

  const [isDisconnecting, setIsDisconnecting] = useState(false);
  const [isSavingSig, setIsSavingSig] = useState(false);
  const [draftSig, setDraftSig] = useState<GmailSignatureFields | null>(null);

  const activeSig = draftSig ?? myGmail.signature;
  const connectHref = myGmail.getConnectHref("/profile?tab=gmail");

  const patchDraft = (partial: Partial<GmailSignatureFields>) => {
    if (!activeSig) return;
    setDraftSig({ ...activeSig, ...partial });
  };

  const handleSaveSignature = async () => {
    if (!activeSig || isSavingSig) return;
    setIsSavingSig(true);
    try {
      const saved = await myGmail.saveSignatureNow(activeSig);
      setDraftSig(saved);
      toast({
        title: "Signature saved",
        description: "Your Rich HTML signature is synced across all CRM devices.",
        type: "success",
      });
    } catch (err) {
      toast({
        title: "Could not save signature",
        description: err instanceof Error ? err.message : "Please try again.",
        type: "error",
      });
    } finally {
      setIsSavingSig(false);
    }
  };

  const handleResetSignature = () => {
    const fallbackEmail =
      myGmail.myEmail || myGmail.status?.userLoginEmail || TEAM_EXPORT_GMAIL_EMAIL;
    setDraftSig(
      buildDefaultSignatureForUser({
        fullName: myGmail.status?.userDisplayName,
        emailAddress: fallbackEmail,
        contactEmail: TEAM_EXPORT_GMAIL_EMAIL,
      })
    );
  };

  const handleDisconnect = async () => {
    if (isDisconnecting) return;
    setIsDisconnecting(true);
    try {
      await myGmail.disconnect();
      toast({
        title: "Personal Gmail disconnected",
        description: myGmail.isCompanyMember
          ? `You can still send via Team Inbox (${TEAM_EXPORT_GMAIL_EMAIL}) with your personal signature.`
          : "You can still read team email history, and reconnect anytime to send.",
        type: "info",
      });
    } catch (err) {
      toast({
        title: "Could not disconnect Gmail",
        description: err instanceof Error ? err.message : "Please try again.",
        type: "error",
      });
    } finally {
      setIsDisconnecting(false);
    }
  };

  return (
    <div className="space-y-6">
      {oauthStatus === "connected" && (
        <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-200 flex items-center gap-2.5">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>
            Your company Gmail account is connected. Replies default to {TEAM_EXPORT_GMAIL_EMAIL} and personal sends automatically route replies back to {TEAM_EXPORT_GMAIL_EMAIL}.
          </span>
        </div>
      )}

      {oauthError && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-200 flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
          <div className="space-y-0.5">
            <p className="font-semibold text-rose-100">Gmail connection was rejected</p>
            <p className="text-rose-200/85">{oauthError}</p>
          </div>
        </div>
      )}

      <SettingsGroup label="Export Team Inbox (Default Sender)">
        <SettingsRow>
          <div className="flex items-start gap-3 w-full py-1.5">
            <div className="relative w-10 h-10 rounded-full bg-[#252728] border border-[#4E4F50] flex items-center justify-center shrink-0">
              <Users className="w-4 h-4 text-[#C7F33C]" />
              <span
                className={`absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full border-2 border-[#3A3B3C] ${
                  myGmail.teamInboxConnected && myGmail.isCompanyMember
                    ? "bg-emerald-400"
                    : "bg-slate-600"
                }`}
              />
            </div>
            <div className="min-w-0 space-y-1 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-slate-100 text-[15px]">
                  {myGmail.teamInboxEmail || TEAM_EXPORT_GMAIL_EMAIL}
                </span>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#252728] border border-[#4E4F50] text-[10.5px] font-medium text-slate-300">
                  <ShieldCheck className="w-3 h-3 text-[#C7F33C]" />
                  <span>@{ALLOWED_COMPANY_GMAIL_DOMAIN} team</span>
                </span>
              </div>
              <p className="text-xs text-slate-400 leading-relaxed max-w-2xl">
                {myGmail.isLoading
                  ? "Checking Team Inbox availability..."
                  : myGmail.isCompanyMember && myGmail.teamInboxConnected
                    ? `Active — outgoing CRM emails send from ${TEAM_EXPORT_GMAIL_EMAIL} with your personal signature below, so 100% of customer replies return to the department inbox.`
                    : !myGmail.isCompanyMember
                      ? `Read-only access — your login (${myGmail.status?.userLoginEmail || "non-company"}) is outside @${ALLOWED_COMPANY_GMAIL_DOMAIN}. Connect a @${ALLOWED_COMPANY_GMAIL_DOMAIN} Gmail below to unlock sending.`
                      : `${TEAM_EXPORT_GMAIL_EMAIL} is not connected yet. Connect your @${ALLOWED_COMPANY_GMAIL_DOMAIN} Gmail below.`}
              </p>
            </div>
          </div>
        </SettingsRow>
      </SettingsGroup>

      <SettingsGroup label="My Personal Company Gmail (Optional Sync & Switcher)">
        <SettingsRow>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 w-full py-1.5">
            <div className="flex items-start gap-3 min-w-0">
              <div className="relative w-10 h-10 rounded-full bg-[#252728] border border-[#4E4F50] flex items-center justify-center shrink-0">
                <Image src="/gmail-icon.svg" alt="Gmail" width={18} height={18} unoptimized />
                <span
                  className={`absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full border-2 border-[#3A3B3C] ${
                    myGmail.isConnected
                      ? "bg-emerald-400"
                      : myGmail.keyMismatch
                        ? "bg-amber-400"
                        : "bg-slate-600"
                  }`}
                />
              </div>
              <div className="min-w-0 space-y-1">
                <span className="font-semibold text-slate-100 text-[15px] block">
                  {myGmail.isLoading
                    ? "Checking personal Gmail..."
                    : myGmail.isConnected
                      ? myGmail.myEmail
                      : myGmail.keyMismatch && myGmail.status?.emailAddress
                        ? `${myGmail.status.emailAddress} (Reconnect required)`
                        : "Not connected"}
                </span>
                <p className="text-xs text-slate-400 leading-relaxed max-w-xl">
                  {myGmail.isConnected
                    ? `Synced for CRM customer threads only (internal & non-customer emails stay private). When sending from ${myGmail.myEmail}, CRM automatically sets Reply-To & Cc to ${TEAM_EXPORT_GMAIL_EMAIL}.`
                    : `Connect your @${ALLOWED_COMPANY_GMAIL_DOMAIN} mailbox (e.g. salesexport@) so customer emails in your mailbox appear on CRM deals and unlock optional personal sending (with auto Reply-To ${TEAM_EXPORT_GMAIL_EMAIL}).`}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {myGmail.isConnected ? (
                <>
                  <a
                    href={connectHref}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full border border-[#4E4F50] hover:bg-[#4E4F50] text-xs font-medium text-slate-200 transition-colors"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Reconnect</span>
                  </a>
                  <button
                    type="button"
                    disabled={isDisconnecting}
                    onClick={() => void handleDisconnect()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full border border-red-900/50 bg-red-900/30 hover:bg-red-900/50 text-xs font-medium text-red-400 transition-colors cursor-pointer disabled:opacity-50"
                  >
                    {isDisconnecting ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Unlink className="w-3.5 h-3.5" />
                    )}
                    <span>Disconnect</span>
                  </button>
                </>
              ) : (
                <a
                  href={connectHref}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#C7F33C] hover:bg-[#b0d635] text-black text-xs font-semibold transition-colors"
                >
                  <span>
                    {myGmail.keyMismatch
                      ? `Reconnect @${ALLOWED_COMPANY_GMAIL_DOMAIN}`
                      : `Connect @${ALLOWED_COMPANY_GMAIL_DOMAIN}`}
                  </span>
                </a>
              )}
            </div>
          </div>
        </SettingsRow>
      </SettingsGroup>

      {myGmail.isCompanyMember && activeSig && (
        <SettingsGroup label="Personal Rich HTML Signature">
          <SettingsRow>
            <div className="w-full py-2 space-y-4">
              <div className="flex items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => patchDraft({ enabled: !activeSig.enabled })}
                  className="inline-flex items-center gap-2.5 text-sm font-semibold text-slate-100 cursor-pointer"
                >
                  <span
                    className={`w-9 h-5 rounded-full p-0.5 transition-colors flex items-center ${
                      activeSig.enabled
                        ? "bg-[#C7F33C] justify-end"
                        : "bg-[#252728] border border-[#4E4F50] justify-start"
                    }`}
                  >
                    <span className="w-4 h-4 rounded-full bg-[#1C1C1D]" />
                  </span>
                  <span>Append my personal signature automatically to outgoing emails</span>
                </button>

                <button
                  type="button"
                  onClick={handleResetSignature}
                  className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-slate-100 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Reset default</span>
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {SIGNATURE_FIELDS.map((field) => (
                  <label key={field.key} className="space-y-1 block">
                    <span className="text-[11px] font-medium text-slate-400">
                      {field.label}
                    </span>
                    <input
                      type="text"
                      value={activeSig[field.key]}
                      onChange={(e) => patchDraft({ [field.key]: e.target.value })}
                      placeholder={field.placeholder}
                      className="w-full rounded-lg bg-[#252728] border border-[#4E4F50] focus:border-[#C7F33C] px-3 py-1.5 text-xs text-slate-100 placeholder-slate-500 outline-none transition-colors"
                    />
                  </label>
                ))}
              </div>

              <div className="space-y-1.5 pt-2 border-t border-[#4E4F50]/60">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Live Email Signature Preview
                </span>
                <div
                  className={`rounded-xl bg-[#252728] border border-[#4E4F50] px-4 py-3 text-xs leading-[1.55] space-y-0.5 ${
                    activeSig.enabled ? "opacity-100" : "opacity-45"
                  }`}
                >
                  {activeSig.greeting && (
                    <p className="font-bold text-slate-100 pb-1">{activeSig.greeting}</p>
                  )}
                  <p className="text-slate-100">{activeSig.fullName}</p>
                  {activeSig.jobTitle && (
                    <p className="font-bold italic text-[#E87A48]">{activeSig.jobTitle}</p>
                  )}
                  <p className="text-slate-500 text-[10.5px] tracking-tight">
                    -------------------------------------
                  </p>
                  {activeSig.mobile && (
                    <p className="text-slate-300">
                      <strong className="text-slate-100">M:</strong>
                      {activeSig.mobile}
                    </p>
                  )}
                  {activeSig.email && (
                    <p className="text-slate-300">
                      <strong className="text-slate-100">E:</strong>{" "}
                      <span className="text-[#8AB4F8] underline">{activeSig.email}</span>
                    </p>
                  )}
                  {activeSig.companyName && (
                    <p className="font-bold text-slate-100 pt-0.5">{activeSig.companyName}</p>
                  )}
                  {activeSig.addressLine1 && (
                    <p className="text-slate-400">{activeSig.addressLine1}</p>
                  )}
                  {activeSig.addressLine2 && (
                    <p className="text-slate-400">{activeSig.addressLine2}</p>
                  )}
                  {activeSig.tel && (
                    <p className="text-slate-400">TEL : {activeSig.tel}</p>
                  )}
                  {activeSig.websiteUrl && (
                    <div className="pt-1.5">
                      <p className="font-bold text-slate-100">{activeSig.websiteLabel}</p>
                      <p className="font-bold text-[#8AB4F8] underline">
                        {activeSig.websiteUrl}
                      </p>
                    </div>
                  )}
                </div>
              </div>

              <div className="flex justify-end pt-1">
                <button
                  type="button"
                  disabled={isSavingSig}
                  onClick={() => void handleSaveSignature()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#C7F33C] hover:bg-[#b0d635] text-black text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
                >
                  {isSavingSig ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Check className="w-3.5 h-3.5" />
                  )}
                  <span>{isSavingSig ? "Saving..." : "Save Signature"}</span>
                </button>
              </div>
            </div>
          </SettingsRow>
        </SettingsGroup>
      )}
    </div>
  );
}
