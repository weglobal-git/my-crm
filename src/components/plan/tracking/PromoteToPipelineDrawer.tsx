"use client";

import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  AlignLeft,
  Building2,
  Check,
  ChevronDown,
  Info,
  Loader2,
  Plus,
  Rocket,
  UserPlus,
  X,
} from "lucide-react";
import type {
  TrackingCardDto,
  TrackingOwnerDto,
} from "@/lib/plan/core/tracking-types";

export interface PromoteToPipelinePayload {
  topic: string;
  ownerId: string | null;
  opportunityType: "SALES_DEAL" | "INTERNAL_TASK";
  accountType: "CUSTOMER" | "PARTNER";
  teamMemberIds: string[];
}

interface PromoteToPipelineDrawerProps {
  isOpen: boolean;
  card: TrackingCardDto | null;
  owners: TrackingOwnerDto[];
  onClose: () => void;
  onConfirm: (payload: PromoteToPipelinePayload) => Promise<void>;
}

/**
 * Floating right-side Promotion Drawer matching /pipeline CreateDealButton UX/UI 1:1:
 * flat #252728 card inset-4 rounded-2xl border-[#3A3B3C] (zero shadows),
 * lets Sales set Opportunity Type, Topic/Title, Card Owner, Team Members,
 * Account Type (Customer vs Partner), and confirms full conversation handoff to /pipeline.
 */
export function PromoteToPipelineDrawer({
  isOpen,
  card,
  owners,
  onClose,
  onConfirm,
}: PromoteToPipelineDrawerProps) {
  const [opportunityType, setOpportunityType] = useState<
    "SALES_DEAL" | "INTERNAL_TASK"
  >("SALES_DEAL");
  const [topic, setTopic] = useState("");
  const [ownerId, setOwnerId] = useState<string>("");
  const [accountType, setAccountType] = useState<"CUSTOMER" | "PARTNER">(
    "CUSTOMER"
  );
  const [teamMemberIds, setTeamMemberIds] = useState<string[]>([]);
  const [ownerMenuOpen, setOwnerMenuOpen] = useState(false);
  const [memberMenuOpen, setMemberMenuOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [prevResetKey, setPrevResetKey] = useState<string>("");
  const drawerRef = useRef<HTMLDivElement>(null);

  const resetKey = isOpen && card ? `${card.id}:${card.trackingGoal}` : "";
  if (resetKey && resetKey !== prevResetKey) {
    setPrevResetKey(resetKey);
    const goalPrefix =
      card!.trackingGoal === "OEM_ODM"
        ? "OEM"
        : card!.trackingGoal === "SERVICE_PARTNER"
          ? "3PL Partner"
          : "Carebeau OBM";
    setTopic(`${goalPrefix} — ${card!.companyName} (${card!.countryCode})`);
    setOpportunityType("SALES_DEAL");
    setOwnerId(card!.trackingOwnerId || owners[0]?.id || "");
    setAccountType(
      card!.trackingGoal === "SERVICE_PARTNER" ? "PARTNER" : "CUSTOMER"
    );
    setTeamMemberIds([]);
    setOwnerMenuOpen(false);
    setMemberMenuOpen(false);
  } else if (!resetKey && prevResetKey) {
    setPrevResetKey("");
  }

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !isSubmitting) {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [isOpen, isSubmitting, onClose]);

  if (!isOpen || !card || typeof document === "undefined") return null;

  const selectedOwner = owners.find((o) => o.id === ownerId) ?? null;

  const toggleTeamMember = (uid: string) => {
    setTeamMemberIds((prev) =>
      prev.includes(uid) ? prev.filter((id) => id !== uid) : [...prev, uid]
    );
  };

  const handleSubmit = async () => {
    if (!topic.trim() || isSubmitting) return;
    setIsSubmitting(true);
    try {
      await onConfirm({
        topic: topic.trim(),
        ownerId: ownerId || null,
        opportunityType,
        accountType,
        teamMemberIds,
      });
      onClose();
    } finally {
      setIsSubmitting(false);
    }
  };

  return createPortal(
    <>
      <div
        className="fixed inset-0 bg-black/45 backdrop-blur-sm z-[120] transition-opacity"
        onClick={() => (isSubmitting ? null : onClose())}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Promote to Pipeline"
        className="fixed inset-0 md:inset-y-4 md:right-4 md:left-auto w-full md:w-[450px] md:max-w-[calc(100vw-32px)] z-[121] flex"
      >
        <div
          ref={drawerRef}
          className="w-full bg-[#252728] border-0 md:border border-[#3A3B3C] flex flex-col h-full rounded-none md:rounded-2xl overflow-hidden"
        >
          {/* Header matching /pipeline CreateDealButton */}
          <div className="flex items-center justify-between p-6 border-b border-[#1C1C1D] shrink-0">
            <h2 className="text-xl font-bold text-slate-100 flex items-center gap-2">
              <Rocket className="w-5 h-5 text-[#C7F33C]" />
              <span>Promote to Pipeline</span>
            </h2>
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="p-2 hover:bg-[#3A3B3C] rounded-full transition-colors text-slate-400 hover:text-slate-200 cursor-pointer"
              aria-label="Close promote drawer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Body matching /pipeline CreateDealButton spacing & controls */}
          <div className="flex-1 overflow-y-auto hide-scrollbar p-6 space-y-5">
            {/* Opportunity Type */}
            <div>
              <label className="block text-xs font-semibold text-slate-400 mb-2 uppercase tracking-wider pl-1">
                Opportunity Type
              </label>
              <div className="grid grid-cols-2 gap-2">
                {(
                  [
                    { id: "SALES_DEAL", label: "Sales Deal" },
                    { id: "INTERNAL_TASK", label: "Internal Task" },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setOpportunityType(opt.id)}
                    className={`flex items-center justify-center gap-2 p-3 rounded-xl border text-xs transition-colors font-semibold cursor-pointer ${
                      opportunityType === opt.id
                        ? "border-[#C7F33C] bg-[#C7F33C]/10 text-[#C7F33C]"
                        : "border-[#3A3B3C] bg-[#1E1F20] text-slate-300 hover:border-[#4E4F50]"
                    }`}
                  >
                    <span>{opt.label}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* Topic / Title */}
            <div>
              <label className="block text-xs font-semibold text-slate-400 mb-2 uppercase tracking-wider pl-1">
                Topic / Title <span className="text-rose-500">*</span>
              </label>
              <div className="relative">
                <AlignLeft className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                <input
                  type="text"
                  value={topic}
                  onChange={(e) => setTopic(e.target.value)}
                  placeholder="e.g. Carebeau OBM — Company Name"
                  className="w-full bg-[#1E1F20] border border-[#3A3B3C] rounded-lg py-2.5 pl-10 pr-4 text-slate-100 focus:outline-none focus:border-[#C7F33C] transition-colors text-xs"
                />
              </div>
            </div>

            {/* Linked Account Preview + Type */}
            <div>
              <label className="block text-xs font-semibold text-slate-400 mb-2 uppercase tracking-wider pl-1">
                CRM Account &amp; Contacts
              </label>
              <div className="rounded-xl bg-[#1E1F20] border border-[#3A3B3C] p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <Building2 className="w-4 h-4 text-[#C7F33C] shrink-0" />
                    <span className="text-xs font-semibold text-slate-100 truncate">
                      {card.companyName} ({card.countryCode})
                    </span>
                  </div>
                  <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[#242D16] text-[#C7F33C] shrink-0">
                    {card.crmCompanyId ? "Linked" : "Auto-Create"}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  {(
                    [
                      { id: "CUSTOMER", label: "Customer Account" },
                      { id: "PARTNER", label: "Service / 3PL Partner" },
                    ] as const
                  ).map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setAccountType(t.id)}
                      className={`px-2.5 py-1 rounded-lg border text-[11px] font-medium transition-colors cursor-pointer ${
                        accountType === t.id
                          ? "border-[#C7F33C] bg-[#C7F33C]/10 text-[#C7F33C]"
                          : "border-[#3A3B3C] bg-[#252728] text-slate-400 hover:text-slate-200"
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Card Owner Picker (Custom Flat Dropdown) */}
            <div className="relative">
              <label className="block text-xs font-semibold text-slate-400 mb-2 uppercase tracking-wider pl-1">
                Card Owner
              </label>
              <button
                type="button"
                onClick={() => setOwnerMenuOpen((v) => !v)}
                className="w-full flex items-center justify-between gap-2 bg-[#1E1F20] border border-[#3A3B3C] hover:border-[#4E4F50] rounded-lg px-3 py-2.5 text-xs text-slate-100 cursor-pointer transition-colors"
              >
                <span className="truncate">
                  {selectedOwner ? selectedOwner.name : "Assign owner..."}
                </span>
                <ChevronDown
                  className={`w-4 h-4 text-slate-400 transition-transform ${
                    ownerMenuOpen ? "rotate-180 text-[#C7F33C]" : ""
                  }`}
                />
              </button>
              {ownerMenuOpen && (
                <div className="absolute left-0 right-0 mt-1.5 rounded-xl bg-[#1C1C1D] border border-[#4E4F50] p-1.5 z-30 max-h-48 overflow-y-auto hide-scrollbar">
                  {owners.map((o) => {
                    const active = o.id === ownerId;
                    return (
                      <button
                        key={o.id}
                        type="button"
                        onClick={() => {
                          setOwnerId(o.id);
                          setOwnerMenuOpen(false);
                        }}
                        className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-xs transition-colors cursor-pointer ${
                          active
                            ? "bg-[#C7F33C]/12 text-[#C7F33C] font-semibold"
                            : "text-slate-200 hover:bg-[#2A2C2E]"
                        }`}
                      >
                        <span className="truncate">{o.name}</span>
                        {active && <Check className="w-3.5 h-3.5 shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Team Members */}
            <div className="relative">
              <label className="block text-xs font-semibold text-slate-400 mb-2 uppercase tracking-wider pl-1">
                Team Members
              </label>
              <div className="bg-[#1E1F20] border border-[#3A3B3C] rounded-xl p-3 min-h-[48px] flex flex-wrap items-center gap-2">
                {teamMemberIds.map((uid) => {
                  const u = owners.find((o) => o.id === uid);
                  if (!u) return null;
                  return (
                    <span
                      key={uid}
                      className="inline-flex items-center gap-1.5 bg-[#252728] border border-[#4E4F50] pl-2.5 pr-1.5 py-1 rounded-full text-xs text-slate-200"
                    >
                      <span className="max-w-[120px] truncate">{u.name}</span>
                      <button
                        type="button"
                        onClick={() => toggleTeamMember(uid)}
                        className="text-slate-400 hover:text-rose-400 p-0.5 cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  );
                })}
                <button
                  type="button"
                  onClick={() => setMemberMenuOpen((v) => !v)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-dashed border-[#4E4F50] text-slate-400 hover:text-[#C7F33C] hover:border-[#C7F33C] text-xs font-semibold transition-colors cursor-pointer"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  <span>Add members</span>
                </button>
              </div>
              {memberMenuOpen && (
                <div className="mt-1.5 rounded-xl bg-[#1C1C1D] border border-[#4E4F50] p-1.5 max-h-40 overflow-y-auto hide-scrollbar">
                  {owners
                    .filter((o) => o.id !== ownerId)
                    .map((o) => {
                      const selected = teamMemberIds.includes(o.id);
                      return (
                        <button
                          key={o.id}
                          type="button"
                          onClick={() => toggleTeamMember(o.id)}
                          className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs cursor-pointer ${
                            selected
                              ? "bg-[#C7F33C]/12 text-[#C7F33C] font-semibold"
                              : "text-slate-200 hover:bg-[#2A2C2E]"
                          }`}
                        >
                          <span className="truncate">{o.name}</span>
                          {selected && <Check className="w-3.5 h-3.5 shrink-0" />}
                        </button>
                      );
                    })}
                </div>
              )}
            </div>

            {/* Conversation Handoff Info Box */}
            <div className="flex items-start gap-2 text-xs text-slate-400 bg-[#1E1F20] border border-[#3A3B3C] rounded-xl px-3.5 py-2.5 leading-relaxed">
              <Info className="w-3.5 h-3.5 text-[#C7F33C] shrink-0 mt-0.5" />
              <span>
                Carries over{" "}
                <strong className="text-slate-200">
                  AI Overview + {card.interactionCount} interaction(s)
                </strong>{" "}
                and syncs all company contacts into the active CRM Account.
              </span>
            </div>
          </div>

          {/* Footer matching /pipeline CreateDealButton */}
          <div className="p-6 border-t border-[#1C1C1D] shrink-0 bg-[#252728] flex justify-end gap-3">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="px-5 py-2.5 text-xs font-semibold text-slate-300 hover:text-white transition-colors hover:bg-[#3A3B3C] rounded-lg cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void handleSubmit()}
              disabled={isSubmitting || !topic.trim()}
              className="px-5 py-2.5 text-xs font-bold bg-[#C7F33C] text-black rounded-lg hover:bg-[#b0d932] transition-colors disabled:opacity-50 flex items-center gap-2 cursor-pointer"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Creating...</span>
                </>
              ) : (
                <>
                  <Plus className="w-4 h-4" />
                  <span>Create Card</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </>,
    document.body
  );
}
