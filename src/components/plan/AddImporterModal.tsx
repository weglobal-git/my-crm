"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Building2,
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  ExternalLink,
  Globe,
  Loader2,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  User,
} from "lucide-react";
import { SlideOverPanel } from "@/components/ui/SlideOverPanel";
import { COUNTRIES } from "@/lib/data/countries";
import type {
  DuplicateEntityHit,
  DuplicateMatchReason,
  ManualIntakeChannel,
  ManualImporterIntakeResult,
} from "@/lib/plan/core/manual-importer-intake";
import { deriveManualIntakeHints } from "@/lib/plan/core/manual-intake-helpers";
import type { ExportCountryRadarRow } from "@/lib/plan/plan-snapshot";

interface AddImporterModalProps {
  isOpen: boolean;
  defaultCountryCode?: string | null;
  countries: ExportCountryRadarRow[];
  aiTargetCountries?: string[];
  onEnableAiTargetCountry?: (countryCode: string) => Promise<void>;
  onPromptCopied?: (label: string, etaLabel: string) => void;
  onClose: () => void;
  onSuccess: (result: ManualImporterIntakeResult) => Promise<void> | void;
  onOpenCompany: (entityId: string, countryCode: string) => void;
}

const CHANNEL_OPTIONS: Array<{ id: ManualIntakeChannel; label: string }> = [
  { id: "EXHIBITION", label: "Exhibition" },
  { id: "ONLINE_DISCOVERY", label: "Online / Social" },
  { id: "BUSINESS_CARD", label: "Business Card" },
  { id: "REFERRAL", label: "Referral" },
];

function formatMatchReason(reason: DuplicateMatchReason): string {
  switch (reason) {
    case "EXACT_NAME":
      return "Exact company name match";
    case "ALIAS_NAME":
      return "Matched existing alias / merged name";
    case "DOMAIN":
      return "Same corporate website domain";
    case "PHONE":
      return "Same phone number";
    case "SIMILAR_NAME":
      return "Similar company name (normalized stem)";
  }
}

export function AddImporterModal({
  isOpen,
  defaultCountryCode,
  countries,
  aiTargetCountries = [],
  onEnableAiTargetCountry,
  onPromptCopied,
  onClose,
  onSuccess,
  onOpenCompany,
}: AddImporterModalProps) {
  const [countryOverride, setCountryOverride] = useState<string | null>(null);
  const countryCode =
    countryOverride ??
    (defaultCountryCode && defaultCountryCode !== "TH" ? defaultCountryCode : "PH");
  const [countryPickerOpen, setCountryPickerOpen] = useState(false);
  const [countrySearch, setCountrySearch] = useState("");
  const [companyName, setCompanyName] = useState("");
  const [intakeChannel, setIntakeChannel] = useState<ManualIntakeChannel>("EXHIBITION");
  const [eventOrReference, setEventOrReference] = useState("");
  const [website, setWebsite] = useState("");
  const [contactName, setContactName] = useState("");
  const [contactJobTitle, setContactJobTitle] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [notes, setNotes] = useState("");
  const [autoQueueAi, setAutoQueueAi] = useState(true);
  const [addToTracking, setAddToTracking] = useState(false);

  const [isCheckingDup, setIsCheckingDup] = useState(false);
  const [liveDuplicate, setLiveDuplicate] = useState<DuplicateEntityHit | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [completedResult, setCompletedResult] = useState<ManualImporterIntakeResult | null>(null);
  const [copiedPrompt, setCopiedPrompt] = useState(false);

  const countryPickerRef = useRef<HTMLDivElement>(null);

  // Close country dropdown on outside click
  useEffect(() => {
    if (!countryPickerOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (countryPickerRef.current && !countryPickerRef.current.contains(e.target as Node)) {
        setCountryPickerOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [countryPickerOpen]);

  // Build ordered country list: active export radar markets first, then all remaining non-TH countries
  const countryOptions = useMemo(() => {
    const seen = new Set<string>();
    const list: Array<{ code: string; name: string; importersCount?: number }> = [];
    const sortedActive = [...countries]
      .filter((c) => c.countryCode && c.countryCode !== "TH")
      .sort((a, b) => b.thExportYtdThb - a.thExportYtdThb);

    for (const c of sortedActive) {
      const code = c.countryCode.toUpperCase();
      if (seen.has(code)) continue;
      seen.add(code);
      list.push({
        code,
        name: c.countryName,
        importersCount: c.importerLeadsCount,
      });
    }
    for (const c of COUNTRIES) {
      const code = c.code.toUpperCase();
      if (code === "TH" || seen.has(code)) continue;
      seen.add(code);
      list.push({ code, name: c.name });
    }
    return list;
  }, [countries]);

  const selectedCountry = useMemo(
    () =>
      countryOptions.find((c) => c.code === countryCode) ?? {
        code: countryCode,
        name: countryCode,
      },
    [countryOptions, countryCode]
  );

  const filteredCountryOptions = useMemo(() => {
    const q = countrySearch.trim().toLowerCase();
    if (!q) return countryOptions.slice(0, 60);
    return countryOptions
      .filter(
        (c) =>
          c.name.toLowerCase().includes(q) || c.code.toLowerCase().includes(q)
      )
      .slice(0, 60);
  }, [countryOptions, countrySearch]);

  const trimmedLookupName = companyName.trim();
  const trimmedLookupWeb = website.trim();
  const trimmedLookupEmail = email.trim();
  const trimmedLookupPhone = phone.trim();
  const hasLookupInput =
    trimmedLookupName.length >= 2 ||
    Boolean(trimmedLookupWeb || trimmedLookupEmail || trimmedLookupPhone);

  // Real-time debounced duplicate check while Sales types name, website, email, or phone
  useEffect(() => {
    if (!isOpen || completedResult || !hasLookupInput) return;

    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setIsCheckingDup(true);
      try {
        const params = new URLSearchParams({ countryCode });
        if (trimmedLookupName.length >= 2) params.set("companyName", trimmedLookupName);
        if (trimmedLookupWeb) params.set("website", trimmedLookupWeb);
        if (trimmedLookupEmail) params.set("email", trimmedLookupEmail);
        if (trimmedLookupPhone) params.set("phone", trimmedLookupPhone);

        const res = await fetch(`/api/plan/importers/manual?${params.toString()}`, {
          signal: controller.signal,
          cache: "no-store",
        });
        if (!res.ok) return;
        const data = (await res.json()) as { duplicate?: DuplicateEntityHit | null };
        setLiveDuplicate(data.duplicate ?? null);
      } catch {
        // Ignore abort / transient pre-check errors
      } finally {
        setIsCheckingDup(false);
      }
    }, 350);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [
    isOpen,
    completedResult,
    hasLookupInput,
    countryCode,
    trimmedLookupName,
    trimmedLookupWeb,
    trimmedLookupEmail,
    trimmedLookupPhone,
  ]);

  const effectiveLiveDuplicate = hasLookupInput ? liveDuplicate : null;
  const effectiveIsCheckingDup = hasLookupInput && isCheckingDup;

  const resetFormFields = (keepCountry: boolean) => {
    if (!keepCountry) {
      setCountryOverride(null);
    }
    setCompanyName("");
    setEventOrReference("");
    setWebsite("");
    setContactName("");
    setContactJobTitle("");
    setEmail("");
    setPhone("");
    setNotes("");
    setLiveDuplicate(null);
    setErrorMessage(null);
    setCompletedResult(null);
    setCopiedPrompt(false);
  };

  const handleCloseModal = () => {
    resetFormFields(false);
    setCountryPickerOpen(false);
    setCountrySearch("");
    onClose();
  };

  const derivedHints = useMemo(
    () =>
      deriveManualIntakeHints({
        companyName,
        email,
        website,
      }),
    [companyName, email, website]
  );

  const submitIntake = async (options?: {
    mergeIntoExistingId?: string;
    allowRestoreDismissed?: boolean;
  }) => {
    if (!derivedHints.companyName) {
      setErrorMessage(
        derivedHints.errorReason ||
          "Please enter a Company Name, corporate Email, or Website."
      );
      return;
    }

    setIsSubmitting(true);
    setErrorMessage(null);
    try {
      const res = await fetch("/api/plan/importers/manual", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          countryCode,
          companyName: companyName.trim(),
          intakeChannel,
          eventOrReference: eventOrReference.trim() || null,
          website: website.trim() || null,
          contactName: contactName.trim() || null,
          contactJobTitle: contactJobTitle.trim() || null,
          email: email.trim() || null,
          phone: phone.trim() || null,
          notes: notes.trim() || null,
          autoQueueAi,
          addToTracking,
          mergeIntoExistingId: options?.mergeIntoExistingId ?? null,
          allowRestoreDismissed: options?.allowRestoreDismissed ?? false,
        }),
      });

      const data = (await res.json()) as ManualImporterIntakeResult & { error?: string };

      if (res.status === 409 && data.duplicate) {
        setLiveDuplicate(data.duplicate);
        return;
      }

      if (!res.ok) {
        setErrorMessage(data.error || "Unable to add company.");
        return;
      }

      setLiveDuplicate(null);
      setCompletedResult(data);
      await onSuccess(data);
    } catch {
      setErrorMessage("Network error while saving company.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCopyPrompt = async () => {
    if (!completedResult?.antigravityPrompt) return;
    await navigator.clipboard.writeText(completedResult.antigravityPrompt);
    setCopiedPrompt(true);
    onPromptCopied?.(
      `${completedResult.companyName || "Company"} (${completedResult.countryCode})`,
      "~1–2 min"
    );
    setTimeout(() => setCopiedPrompt(false), 1800);
  };

  return (
    <SlideOverPanel
      isOpen={isOpen}
      onClose={handleCloseModal}
      widthClass="w-[600px]"
      zIndexLevel="modal-overlay"
      title={
        <div className="flex items-center gap-3 px-1">
          <div className="w-9 h-9 rounded-xl bg-[#1C1C1D] border border-[#3A3B3C] flex items-center justify-center shrink-0">
            <Building2 className="w-4 h-4 text-[#C7F33C]" />
          </div>
          <div className="min-w-0">
            <h3 className="text-sm font-bold text-slate-100 truncate">
              Add Company for AI Research
            </h3>
            <p className="text-xs text-slate-400 font-normal truncate">
              Intake leads from exhibitions or online with automatic duplicate check
            </p>
          </div>
        </div>
      }
    >
      {completedResult ? (
        <div className="space-y-5">
          <div className="rounded-xl border border-[#688523] bg-[#242D16]/70 p-4 space-y-3">
            <div className="flex items-start gap-3">
              <CheckCircle2 className="w-5 h-5 text-[#C7F33C] shrink-0 mt-0.5" />
              <div className="min-w-0 flex-1 space-y-1">
                <div className="text-sm font-bold text-white">
                  {completedResult.outcome === "MERGED_EXISTING"
                    ? "Updated Existing Company"
                    : completedResult.outcome === "RESTORED"
                      ? "Restored & Queued Company"
                      : "Company Added & Queued for AI"}
                </div>
                <p className="text-xs text-slate-200 leading-relaxed">
                  <span className="font-semibold text-[#C7F33C]">
                    {completedResult.companyName}
                  </span>{" "}
                  ({completedResult.countryCode})
                  {completedResult.queueStatus === "QUEUED" ||
                  completedResult.queueStatus === "IN_FLIGHT"
                    ? " is queued for Manual $0 AI Deep Research (no background cron — copy the prompt below when you are ready to run · est. ~1–2 min)."
                    : " has been saved to Export Plan."}
                </p>
              </div>
            </div>

            {completedResult.queueStatus === "QUEUED" &&
              !aiTargetCountries.includes(completedResult.countryCode) &&
              onEnableAiTargetCountry && (
                <div className="rounded-lg border border-amber-500/40 bg-amber-950/35 px-3 py-2.5 flex items-center justify-between gap-2.5">
                  <span className="text-[11px] text-amber-200 leading-snug">
                    AI Target is currently <span className="font-bold">OFF</span> for{" "}
                    {completedResult.countryCode}. Turn it ON to include in multi-country manual AI prompts.
                  </span>
                  <button
                    type="button"
                    onClick={() => void onEnableAiTargetCountry(completedResult.countryCode)}
                    className="px-2.5 py-1 rounded-lg bg-amber-400 hover:bg-amber-300 text-black text-[11px] font-bold whitespace-nowrap cursor-pointer shrink-0"
                  >
                    Turn ON ({completedResult.countryCode})
                  </button>
                </div>
              )}

            {completedResult.antigravityPrompt && (
              <div className="rounded-lg border border-[#3A3B3C] bg-[#1C1C1D] p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Run Manual AI Research (~1–2 min)
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleCopyPrompt()}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#C7F33C] text-black hover:bg-[#b5dc35] text-xs font-bold transition-colors cursor-pointer"
                  >
                    {copiedPrompt ? (
                      <>
                        <Check className="w-3.5 h-3.5" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>Copy AI Prompt</span>
                      </>
                    )}
                  </button>
                </div>
                <p className="text-[11px] text-slate-400 leading-relaxed">
                  Paste into Antigravity Chat to verify official website, Thai brands, buyers, and coordinates at $0 (keep laptop open ~1–2 min while running).
                </p>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => resetFormFields(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#4E4F50] bg-[#3A3B3C] hover:bg-[#4E4F50] text-xs font-semibold text-slate-100 transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Another ({selectedCountry.code})</span>
            </button>
            {completedResult.entityId && (
              <button
                type="button"
                onClick={() => {
                  const eid = completedResult.entityId as string;
                  const cc = completedResult.countryCode;
                  handleCloseModal();
                  onOpenCompany(eid, cc);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#C7F33C] hover:bg-[#b5dc35] text-black text-xs font-bold transition-colors cursor-pointer"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Open Company</span>
              </button>
            )}
          </div>
        </div>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submitIntake();
          }}
          className="space-y-5"
        >
          {/* Country + Source Channel */}
          <div className="space-y-3">
            <div ref={countryPickerRef} className="relative space-y-1.5">
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-400">
                Destination Country <span className="text-rose-400">*</span>
              </label>
              <button
                type="button"
                onClick={() => setCountryPickerOpen((v) => !v)}
                className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-[#4E4F50] bg-[#1C1C1D] hover:border-slate-400 text-sm text-slate-100 transition-colors cursor-pointer"
              >
                <span className="flex items-center gap-2 min-w-0">
                  <span className="text-[11px] font-mono font-bold px-1.5 py-0.5 rounded bg-[#252728] border border-[#3A3B3C] text-[#C7F33C]">
                    {selectedCountry.code}
                  </span>
                  <span className="truncate font-medium">{selectedCountry.name}</span>
                </span>
                <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
              </button>

              {countryPickerOpen && (
                <div className="absolute left-0 right-0 mt-1.5 rounded-xl border border-[#4E4F50] bg-[#1C1C1D] p-2 z-40 space-y-1.5">
                  <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-[#252728] border border-[#3A3B3C]">
                    <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <input
                      type="text"
                      value={countrySearch}
                      onChange={(e) => setCountrySearch(e.target.value)}
                      placeholder="Search country name or ISO code..."
                      className="flex-1 bg-transparent border-none outline-none text-xs text-slate-100 placeholder:text-slate-500"
                      autoFocus
                    />
                  </div>
                  <div className="max-h-52 overflow-y-auto hide-scrollbar divide-y divide-[#2C2D2E]">
                    {filteredCountryOptions.map((opt) => (
                      <button
                        key={opt.code}
                        type="button"
                        onClick={() => {
                          setCountryOverride(opt.code);
                          setCountryPickerOpen(false);
                          setCountrySearch("");
                        }}
                        className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 text-xs transition-colors cursor-pointer ${
                          opt.code === countryCode
                            ? "bg-[#C7F33C]/15 text-[#C7F33C] font-semibold"
                            : "text-slate-200 hover:bg-[#252728]"
                        }`}
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <span className="font-mono text-[10px] w-6 text-slate-400">
                            {opt.code}
                          </span>
                          <span className="truncate">{opt.name}</span>
                        </span>
                        {typeof opt.importersCount === "number" && opt.importersCount > 0 && (
                          <span className="text-[10px] text-slate-400 tabular-nums shrink-0">
                            {opt.importersCount} saved
                          </span>
                        )}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Company Name (optional when corporate email or website is entered) */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="manual-company-name"
                  className="block text-[11px] font-bold uppercase tracking-wider text-slate-400"
                >
                  Company Name{" "}
                  <span className="font-normal normal-case text-slate-500">
                    (or enter corporate Email / Website below)
                  </span>
                </label>
                {effectiveIsCheckingDup && (
                  <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
                    <Loader2 className="w-3 h-3 animate-spin text-[#C7F33C]" />
                    <span>Checking duplicates...</span>
                  </span>
                )}
              </div>
              <input
                id="manual-company-name"
                type="text"
                value={companyName}
                onChange={(e) => {
                  setCompanyName(e.target.value);
                  setErrorMessage(null);
                }}
                placeholder="e.g. Beauty Horizon Trading Co., Ltd. (optional with corporate email)"
                className="w-full px-3 py-2 rounded-lg border border-[#4E4F50] bg-[#1C1C1D] focus:border-[#C7F33C] outline-none text-sm text-slate-100 placeholder:text-slate-500"
              />
              {derivedHints.derivedFromEmailOrWebsite && derivedHints.companyName && (
                <div className="text-[11px] text-[#C7F33C]">
                  Auto-detected from domain:{" "}
                  <span className="font-semibold">{derivedHints.companyName}</span>
                  {derivedHints.website ? ` (${derivedHints.website})` : ""} — AI will discover full legal name
                </div>
              )}
            </div>

            {/* Live Duplicate Warning / Action Card */}
            {effectiveLiveDuplicate && (
              <div className="rounded-xl border border-amber-500/45 bg-amber-950/35 p-3.5 space-y-2.5">
                <div className="flex items-start gap-2.5">
                  <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="text-xs font-bold text-amber-200">
                      {effectiveLiveDuplicate.status === "DISMISSED"
                        ? "Previously Disqualified Company Found"
                        : "Duplicate Blocked — Already Exists in Export Plan"}
                    </div>
                    <div className="text-xs text-slate-200 font-semibold truncate">
                      {effectiveLiveDuplicate.canonicalName}
                    </div>
                    <div className="text-[11px] text-amber-300/90">
                      {formatMatchReason(effectiveLiveDuplicate.matchReason)}
                      {effectiveLiveDuplicate.website ? ` · ${effectiveLiveDuplicate.website}` : ""}
                      {effectiveLiveDuplicate.phone ? ` · ${effectiveLiveDuplicate.phone}` : ""}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-0.5">
                  {effectiveLiveDuplicate.status === "ACTIVE" ? (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          const eid = effectiveLiveDuplicate.entityId;
                          const cc = effectiveLiveDuplicate.countryCode;
                          handleCloseModal();
                          onOpenCompany(eid, cc);
                        }}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[#4E4F50] bg-[#252728] hover:bg-[#3A3B3C] text-xs font-semibold text-slate-100 transition-colors cursor-pointer"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        <span>Open Existing</span>
                      </button>
                      <button
                        type="button"
                        disabled={isSubmitting}
                        onClick={() =>
                          void submitIntake({
                            mergeIntoExistingId: effectiveLiveDuplicate.entityId,
                          })
                        }
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#C7F33C] hover:bg-[#b5dc35] text-black text-xs font-bold transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        <span>Save Notes &amp; Queue AI Research</span>
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      disabled={isSubmitting}
                      onClick={() => void submitIntake({ allowRestoreDismissed: true })}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-black text-xs font-bold transition-colors cursor-pointer disabled:opacity-50"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Restore &amp; Queue AI Research</span>
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Intake Channel Chips */}
            <div className="space-y-1.5">
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-400">
                Lead Source
              </label>
              <div className="flex flex-wrap gap-1.5">
                {CHANNEL_OPTIONS.map((ch) => {
                  const active = intakeChannel === ch.id;
                  return (
                    <button
                      key={ch.id}
                      type="button"
                      onClick={() => setIntakeChannel(ch.id)}
                      className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                        active
                          ? "bg-[#C7F33C]/15 border-[#C7F33C] text-[#C7F33C]"
                          : "bg-[#1C1C1D] border-[#3A3B3C] text-slate-300 hover:border-slate-500 hover:text-white"
                      }`}
                    >
                      {ch.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Event / Reference */}
            <div className="space-y-1.5">
              <label
                htmlFor="manual-event-ref"
                className="block text-[11px] font-bold uppercase tracking-wider text-slate-400"
              >
                Exhibition / Online Reference (Optional)
              </label>
              <input
                id="manual-event-ref"
                type="text"
                value={eventOrReference}
                onChange={(e) => setEventOrReference(e.target.value)}
                placeholder="e.g. Cosmoprof Asia 2026 Booth 3E-12, LinkedIn, Shopee Mall"
                className="w-full px-3 py-2 rounded-lg border border-[#3A3B3C] bg-[#1C1C1D] focus:border-[#C7F33C] outline-none text-xs text-slate-100 placeholder:text-slate-500"
              />
            </div>
          </div>

          {/* Optional Hints for AI */}
          <div className="border-t border-[#3A3B3C] pt-4 space-y-3">
            <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-400">
              <Globe className="w-3.5 h-3.5 text-[#C7F33C]" />
              <span>Optional Hints (Helps AI Verify Faster)</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label
                  htmlFor="manual-website"
                  className="block text-[11px] font-medium text-slate-400"
                >
                  Website
                </label>
                <input
                  id="manual-website"
                  type="text"
                  value={website}
                  onChange={(e) => setWebsite(e.target.value)}
                  placeholder="https://company.com"
                  className="w-full px-3 py-1.5 rounded-lg border border-[#3A3B3C] bg-[#1C1C1D] focus:border-[#C7F33C] outline-none text-xs text-slate-100 placeholder:text-slate-500"
                />
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="manual-phone"
                  className="block text-[11px] font-medium text-slate-400"
                >
                  Phone / WhatsApp
                </label>
                <input
                  id="manual-phone"
                  type="text"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+63 917 ..."
                  className="w-full px-3 py-1.5 rounded-lg border border-[#3A3B3C] bg-[#1C1C1D] focus:border-[#C7F33C] outline-none text-xs text-slate-100 placeholder:text-slate-500"
                />
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="manual-contact-name"
                  className="flex items-center gap-1 text-[11px] font-medium text-slate-400"
                >
                  <User className="w-3 h-3" />
                  <span>Contact Person</span>
                </label>
                <input
                  id="manual-contact-name"
                  type="text"
                  value={contactName}
                  onChange={(e) => setContactName(e.target.value)}
                  placeholder="e.g. Maria Santos"
                  className="w-full px-3 py-1.5 rounded-lg border border-[#3A3B3C] bg-[#1C1C1D] focus:border-[#C7F33C] outline-none text-xs text-slate-100 placeholder:text-slate-500"
                />
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="manual-contact-title"
                  className="block text-[11px] font-medium text-slate-400"
                >
                  Job Title
                </label>
                <input
                  id="manual-contact-title"
                  type="text"
                  value={contactJobTitle}
                  onChange={(e) => setContactJobTitle(e.target.value)}
                  placeholder="e.g. Purchasing Manager"
                  className="w-full px-3 py-1.5 rounded-lg border border-[#3A3B3C] bg-[#1C1C1D] focus:border-[#C7F33C] outline-none text-xs text-slate-100 placeholder:text-slate-500"
                />
              </div>

              <div className="sm:col-span-2 space-y-1">
                <label
                  htmlFor="manual-email"
                  className="block text-[11px] font-medium text-slate-400"
                >
                  Email
                </label>
                <input
                  id="manual-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="buyer@company.com"
                  className="w-full px-3 py-1.5 rounded-lg border border-[#3A3B3C] bg-[#1C1C1D] focus:border-[#C7F33C] outline-none text-xs text-slate-100 placeholder:text-slate-500"
                />
              </div>

              <div className="sm:col-span-2 space-y-1">
                <label
                  htmlFor="manual-notes"
                  className="block text-[11px] font-medium text-slate-400"
                >
                  Notes / Interested Categories
                </label>
                <textarea
                  id="manual-notes"
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="e.g. Met at Cosmoprof booth, interested in Carebeau Hair Treatment & Body Scrub for 40 pharmacy doors"
                  className="w-full px-3 py-1.5 rounded-lg border border-[#3A3B3C] bg-[#1C1C1D] focus:border-[#C7F33C] outline-none text-xs text-slate-100 placeholder:text-slate-500 resize-none"
                />
              </div>
            </div>
          </div>

          {/* Optional: Also pin to Progress Tracking board */}
          <label className="flex items-start gap-2.5 p-3 rounded-xl border border-[#3A3B3C] bg-[#1C1C1D] cursor-pointer">
            <input
              type="checkbox"
              checked={addToTracking}
              onChange={(e) => setAddToTracking(e.target.checked)}
              className="mt-0.5 accent-[#C7F33C] cursor-pointer"
            />
            <div className="space-y-0.5">
              <div className="text-xs font-semibold text-slate-100">
                Also add to Progress Tracking board (Sent Email)
              </div>
              <p className="text-[11px] text-slate-400 leading-relaxed">
                Leave unchecked to save in Market Intelligence first until you send an outreach email.
              </p>
            </div>
          </label>

          {/* Auto-queue AI Research toggle */}
          <label className="flex items-start gap-2.5 p-3 rounded-xl border border-[#3A3B3C] bg-[#1C1C1D] cursor-pointer">
            <input
              type="checkbox"
              checked={autoQueueAi}
              onChange={(e) => setAutoQueueAi(e.target.checked)}
              className="mt-0.5 accent-[#C7F33C] cursor-pointer"
            />
            <div className="space-y-0.5">
              <div className="text-xs font-semibold text-slate-100 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-[#C7F33C]" />
                <span>Queue for Manual $0 AI Deep Research (~1–2 min)</span>
              </div>
              <p className="text-[11px] text-slate-400 leading-relaxed">
                Marks this company as priority so you can paste the manual prompt into Antigravity Chat to verify website, Thai brands, buyers, and coordinates.
              </p>
            </div>
          </label>

          {errorMessage && (
            <div className="rounded-lg border border-rose-500/40 bg-rose-950/40 px-3 py-2 text-xs text-rose-200">
              {errorMessage}
            </div>
          )}

          {/* Footer Buttons */}
          <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#3A3B3C]">
            <button
              type="button"
              onClick={handleCloseModal}
              className="px-3.5 py-2 rounded-lg border border-[#4E4F50] bg-[#252728] hover:bg-[#3A3B3C] text-xs font-semibold text-slate-300 transition-colors cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={
                isSubmitting || !derivedHints.companyName || Boolean(effectiveLiveDuplicate)
              }
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#C7F33C] hover:bg-[#b5dc35] text-black text-xs font-bold transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Saving...</span>
                </>
              ) : (
                <>
                  <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
                  <span>Add &amp; Queue AI Research</span>
                </>
              )}
            </button>
          </div>
        </form>
      )}
    </SlideOverPanel>
  );
}
