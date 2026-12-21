"use client";

import React, { useState } from "react";
import Image from "next/image";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Loader2,
  Pencil,
  RefreshCw,
  RotateCcw,
  Unlink,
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
  { key: "fullName", label: "Name", placeholder: "Full name" },
  { key: "jobTitle", label: "Title", placeholder: "Export Sales" },
  { key: "mobile", label: "Mobile", placeholder: "(+66) 8X-XXX-XXXX" },
  { key: "email", label: "Email", placeholder: TEAM_EXPORT_GMAIL_EMAIL },
  { key: "companyName", label: "Company", placeholder: "SB INTERLAB CO.,LTD" },
  { key: "addressLine1", label: "Address 1", placeholder: "9/1 Moo 6 Buengthonglang Lamlukka" },
  { key: "addressLine2", label: "Address 2", placeholder: "Pathumtanee Thailand 12150" },
  { key: "tel", label: "Tel", placeholder: "02-1507790" },
  { key: "websiteLabel", label: "Link Label", placeholder: "See Our Products" },
  { key: "websiteUrl", label: "Website", placeholder: "www.carebeau-enjoy.com" },
];

/**
 * Minimal, scannable Gmail & Signature settings inside Profile → My Gmail & Signature.
 * Strictly flat dark UI (zero shadows, zero useEffect).
 */
export function UserGmailSettings({
  oauthStatus = null,
  oauthError = null,
}: UserGmailSettingsProps) {
  const { toast } = useDialog();
  const myGmail = useMyGmailAccount();

  const [isDisconnecting, setIsDisconnecting] = useState(false);
  const [isEditingSig, setIsEditingSig] = useState(false);
  const [isSavingSig, setIsSavingSig] = useState(false);
  const [draftSig, setDraftSig] = useState<GmailSignatureFields | null>(null);

  const activeSig = draftSig ?? myGmail.signature;
  const connectHref = myGmail.getConnectHref("/profile?tab=gmail");

  const patchDraft = (partial: Partial<GmailSignatureFields>) => {
    if (!activeSig) return;
    setDraftSig({ ...activeSig, ...partial });
  };

  const handleToggleSignatureEnabled = async () => {
    if (!activeSig || isSavingSig) return;
    const next = { ...activeSig, enabled: !activeSig.enabled };
    setDraftSig(next);
    try {
      const saved = await myGmail.saveSignatureNow(next);
      setDraftSig(saved);
    } catch (err) {
      setDraftSig(activeSig);
      toast({
        title: "Could not update signature",
        description: err instanceof Error ? err.message : "Please try again.",
        type: "error",
      });
    }
  };

  const handleSaveSignature = async () => {
    if (!activeSig || isSavingSig) return;
    setIsSavingSig(true);
    try {
      const saved = await myGmail.saveSignatureNow(activeSig);
      setDraftSig(saved);
      setIsEditingSig(false);
      toast({ title: "Signature saved", type: "success" });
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
      toast({ title: "Personal Gmail disconnected", type: "info" });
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

  const teamReady = myGmail.teamInboxConnected && myGmail.isCompanyMember;

  return (
    <div className="space-y-6">
      {oauthStatus === "connected" && (
        <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-200 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>Company Gmail connected.</span>
        </div>
      )}

      {(oauthError || myGmail.error) && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
            <span className="truncate">{oauthError || myGmail.error}</span>
          </div>
          {myGmail.error && (
            <button
              type="button"
              onClick={() => void myGmail.refresh()}
              className="text-[11px] font-medium text-rose-100 hover:underline shrink-0 cursor-pointer"
            >
              Retry
            </button>
          )}
        </div>
      )}

      {/* Card 1: Minimal 2-Row Gmail Settings */}
      <SettingsGroup label="Gmail">
        <SettingsRow>
          <div className="flex items-center justify-between gap-4 w-full py-0.5">
            <div className="min-w-0">
              <p className="font-semibold text-slate-100 text-[15px]">Team Inbox</p>
              <p className="text-xs text-slate-400">
                {myGmail.isLoading
                  ? "Checking status..."
                  : teamReady
                    ? "Default sender · All replies return here"
                    : `Requires @${ALLOWED_COMPANY_GMAIL_DOMAIN}`}
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <span
                className={`w-2 h-2 rounded-full ${
                  teamReady ? "bg-emerald-400" : "bg-slate-600"
                }`}
              />
              <span className="text-sm text-slate-200 font-medium">
                {teamReady
                  ? myGmail.teamInboxEmail || TEAM_EXPORT_GMAIL_EMAIL
                  : myGmail.isLoading
                    ? "—"
                    : "Read-only"}
              </span>
            </div>
          </div>
        </SettingsRow>

        <SettingsRow>
          <div className="flex items-center justify-between gap-4 w-full py-0.5">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-8 h-8 rounded-full bg-[#252728] border border-[#4E4F50] flex items-center justify-center shrink-0">
                <Image src="/gmail-icon.svg" alt="Gmail" width={15} height={15} unoptimized />
              </div>
              <div className="min-w-0">
                <p className="font-semibold text-slate-100 text-[15px] truncate">
                  {myGmail.isConnected ? myGmail.myEmail : "Personal Gmail"}
                </p>
                <p className="text-xs text-slate-400 truncate">
                  {myGmail.isLoading
                    ? "Loading..."
                    : myGmail.isConnected
                      ? `Synced · Replies route to ${TEAM_EXPORT_GMAIL_EMAIL}`
                      : myGmail.keyMismatch
                        ? "Reconnect required"
                        : `@${ALLOWED_COMPANY_GMAIL_DOMAIN} only`}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {myGmail.isConnected ? (
                <>
                  <a
                    href={connectHref}
                    title="Reconnect Gmail"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-[#4E4F50] hover:bg-[#4E4F50] text-xs font-medium text-slate-200 transition-colors"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Reconnect</span>
                  </a>
                  <button
                    type="button"
                    disabled={isDisconnecting}
                    onClick={() => void handleDisconnect()}
                    title="Disconnect personal Gmail"
                    className="p-2 rounded-full border border-red-900/50 bg-red-900/30 hover:bg-red-900/50 text-red-400 transition-colors cursor-pointer disabled:opacity-50"
                  >
                    {isDisconnecting ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Unlink className="w-3.5 h-3.5" />
                    )}
                  </button>
                </>
              ) : (
                <a
                  href={connectHref}
                  className="inline-flex items-center px-4 py-1.5 rounded-full bg-[#C7F33C] hover:bg-[#b0d635] text-black text-xs font-semibold transition-colors"
                >
                  {myGmail.keyMismatch ? "Reconnect" : "Connect"}
                </a>
              )}
            </div>
          </div>
        </SettingsRow>
      </SettingsGroup>

      {/* Card 2: Minimal Signature Settings (Preview by default, Edit on click) */}
      {myGmail.isCompanyMember && activeSig && (
        <SettingsGroup label="Signature">
          <SettingsRow>
            <div className="flex items-center justify-between gap-4 w-full py-0.5">
              <div>
                <p className="font-semibold text-slate-100 text-[15px]">Email Signature</p>
                <p className="text-xs text-slate-400">
                  Attached automatically when you send from CRM
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={activeSig.enabled}
                disabled={isSavingSig}
                onClick={() => void handleToggleSignatureEnabled()}
                className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors cursor-pointer disabled:opacity-50 ${
                  activeSig.enabled
                    ? "bg-[#C7F33C] border-[#C7F33C]"
                    : "bg-[#252728] border-[#4E4F50]"
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 rounded-full transition-transform ${
                    activeSig.enabled
                      ? "translate-x-5 bg-[#1C1C1D]"
                      : "translate-x-1 bg-slate-400"
                  }`}
                />
              </button>
            </div>
          </SettingsRow>

          <SettingsRow>
            <div className="w-full space-y-4 py-0.5">
              {!isEditingSig ? (
                <div className="flex items-start justify-between gap-4">
                  <div
                    className={`text-xs leading-[1.6] space-y-0.5 ${
                      activeSig.enabled ? "opacity-100" : "opacity-45"
                    }`}
                  >
                    {activeSig.greeting && (
                      <p className="font-semibold text-slate-100 pb-0.5">{activeSig.greeting}</p>
                    )}
                    <p className="text-slate-100 font-medium">{activeSig.fullName}</p>
                    {activeSig.jobTitle && (
                      <p className="font-semibold italic text-[#E87A48]">{activeSig.jobTitle}</p>
                    )}
                    <p className="text-slate-500 text-[10.5px]">
                      -------------------------------------
                    </p>
                    {activeSig.mobile && (
                      <p className="text-slate-300">
                        <strong className="text-slate-100">M:</strong> {activeSig.mobile}
                      </p>
                    )}
                    {activeSig.email && (
                      <p className="text-slate-300">
                        <strong className="text-slate-100">E:</strong>{" "}
                        <span className="text-[#8AB4F8]">{activeSig.email}</span>
                      </p>
                    )}
                    {activeSig.companyName && (
                      <p className="font-semibold text-slate-100 pt-0.5">{activeSig.companyName}</p>
                    )}
                    {(activeSig.addressLine1 || activeSig.addressLine2) && (
                      <p className="text-slate-400">
                        {[activeSig.addressLine1, activeSig.addressLine2].filter(Boolean).join(" · ")}
                      </p>
                    )}
                    {activeSig.tel && <p className="text-slate-400">TEL : {activeSig.tel}</p>}
                    {activeSig.websiteUrl && (
                      <p className="text-[#8AB4F8] font-medium pt-0.5">{activeSig.websiteUrl}</p>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => setIsEditingSig(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-[#4E4F50] hover:bg-[#4E4F50] text-xs font-medium text-slate-200 transition-colors cursor-pointer shrink-0"
                  >
                    <Pencil className="w-3 h-3" />
                    <span>Edit</span>
                  </button>
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {SIGNATURE_FIELDS.map((field) => (
                      <label key={field.key} className="space-y-1 block">
                        <span className="text-[11px] text-slate-400">{field.label}</span>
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

                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#4E4F50]/60">
                    <button
                      type="button"
                      onClick={handleResetSignature}
                      className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-slate-100 cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Reset</span>
                    </button>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={isSavingSig}
                        onClick={() => {
                          setDraftSig(null);
                          setIsEditingSig(false);
                        }}
                        className="px-3 py-1.5 rounded-full text-xs text-slate-400 hover:text-slate-100 cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={isSavingSig}
                        onClick={() => void handleSaveSignature()}
                        className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-[#C7F33C] hover:bg-[#b0d635] text-black text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
                      >
                        {isSavingSig ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Check className="w-3.5 h-3.5" />
                        )}
                        <span>{isSavingSig ? "Saving..." : "Save"}</span>
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </SettingsRow>
        </SettingsGroup>
      )}
    </div>
  );
}
