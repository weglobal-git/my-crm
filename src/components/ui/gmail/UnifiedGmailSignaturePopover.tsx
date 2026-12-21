"use client";

import React, { useState } from "react";
import { Check, Pencil, RotateCcw, X } from "lucide-react";
import {
  getDefaultGmailSignature,
  type GmailSignatureFields,
} from "@/lib/gmail/gmail-mime-core";

export interface UnifiedGmailSignaturePopoverProps {
  signature: GmailSignatureFields;
  fallbackEmail?: string | null;
  onChange: (next: GmailSignatureFields) => void;
  onClose: () => void;
}

/**
 * Flat dark popover for toggling, previewing, and editing the Rich HTML Signature
 * (mirrors SB Interlab's Gmail signature with bold/orange-italic styling & clickable links).
 */
export function UnifiedGmailSignaturePopover({
  signature,
  fallbackEmail,
  onChange,
  onClose,
}: UnifiedGmailSignaturePopoverProps) {
  const [isEditing, setIsEditing] = useState(false);

  const patch = (partial: Partial<GmailSignatureFields>) => {
    onChange({ ...signature, ...partial });
  };

  return (
    <div className="absolute left-0 bottom-9 z-40 w-[310px] max-w-[calc(100vw-32px)] rounded-xl bg-[#252728] border border-[#4E4F50] p-3 space-y-2.5 text-left">
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => patch({ enabled: !signature.enabled })}
          className="inline-flex items-center gap-2 text-xs font-semibold text-slate-100 cursor-pointer"
        >
          <span
            className={`w-7 h-4 rounded-full p-0.5 transition-colors flex items-center ${
              signature.enabled ? "bg-[#C7F33C] justify-end" : "bg-[#3A3B3C] justify-start"
            }`}
          >
            <span className="w-3 h-3 rounded-full bg-[#1C1C1D]" />
          </span>
          <span>HTML Signature</span>
        </button>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setIsEditing((v) => !v)}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] text-slate-300 hover:text-white hover:bg-[#3A3B3C] cursor-pointer"
          >
            {isEditing ? (
              <>
                <Check className="w-3 h-3 text-[#C7F33C]" />
                <span>Done</span>
              </>
            ) : (
              <>
                <Pencil className="w-3 h-3" />
                <span>Edit</span>
              </>
            )}
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close signature settings"
            className="p-1 rounded-md text-slate-400 hover:text-white hover:bg-[#3A3B3C] cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {isEditing ? (
        <div className="space-y-1.5 text-[11.5px]">
          {(
            [
              { key: "greeting", label: "Greeting" },
              { key: "fullName", label: "Name" },
              { key: "jobTitle", label: "Title" },
              { key: "mobile", label: "Mobile" },
              { key: "email", label: "Email" },
              { key: "companyName", label: "Company" },
              { key: "addressLine1", label: "Address 1" },
              { key: "addressLine2", label: "Address 2" },
              { key: "tel", label: "Tel" },
              { key: "websiteUrl", label: "Website" },
            ] as const
          ).map((field) => (
            <div key={field.key} className="flex items-center gap-2">
              <span className="w-16 text-[10.5px] text-slate-400 shrink-0">
                {field.label}
              </span>
              <input
                type="text"
                value={signature[field.key]}
                onChange={(e) => patch({ [field.key]: e.target.value })}
                className="flex-1 min-w-0 rounded-lg bg-[#1C1C1D] border border-[#3A3B3C] focus:border-[#C7F33C] px-2 py-1 text-[11.5px] text-slate-100 outline-none"
              />
            </div>
          ))}
          <div className="pt-1 flex justify-end">
            <button
              type="button"
              onClick={() => onChange(getDefaultGmailSignature(fallbackEmail))}
              className="inline-flex items-center gap-1 text-[10.5px] text-slate-400 hover:text-slate-100 cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Reset default</span>
            </button>
          </div>
        </div>
      ) : (
        <div
          className={`rounded-lg bg-[#1C1C1D] border border-[#3A3B3C]/70 px-3 py-2.5 text-[11.5px] leading-[1.5] space-y-0.5 ${
            signature.enabled ? "opacity-100" : "opacity-45"
          }`}
        >
          {signature.greeting && (
            <p className="font-bold text-slate-100 pb-1">{signature.greeting}</p>
          )}
          <p className="text-slate-200">{signature.fullName}</p>
          {signature.jobTitle && (
            <p className="font-bold italic text-[#E87A48]">{signature.jobTitle}</p>
          )}
          <p className="text-slate-500 text-[10px] tracking-tight">
            -------------------------------------
          </p>
          {signature.mobile && (
            <p className="text-slate-300">
              <strong className="text-slate-100">M:</strong>
              {signature.mobile}
            </p>
          )}
          {signature.email && (
            <p className="text-slate-300">
              <strong className="text-slate-100">E:</strong>{" "}
              <span className="text-[#8AB4F8] underline">{signature.email}</span>
            </p>
          )}
          {signature.companyName && (
            <p className="font-bold text-slate-100 pt-0.5">{signature.companyName}</p>
          )}
          {signature.addressLine1 && (
            <p className="text-slate-400">{signature.addressLine1}</p>
          )}
          {signature.addressLine2 && (
            <p className="text-slate-400">{signature.addressLine2}</p>
          )}
          {signature.tel && <p className="text-slate-400">TEL : {signature.tel}</p>}
          {signature.websiteUrl && (
            <div className="pt-1.5">
              <p className="font-bold text-slate-100">{signature.websiteLabel}</p>
              <p className="font-bold text-[#8AB4F8] underline">{signature.websiteUrl}</p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
