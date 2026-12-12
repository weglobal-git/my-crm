"use client";

import React, { useState } from "react";
import { AlertTriangle, Check, Copy, Loader2, Sparkles } from "lucide-react";
import type {
  ConflictRiskLevel,
  PartnerVerdict,
  SbPartnerDossier,
} from "@/lib/plan/core/ai-auto-screen";

interface ImporterPartnerDossierSectionProps {
  dossier: SbPartnerDossier | null;
  carriedOrigins: string[];
  carriedBrands: string[];
  obmFit?: boolean;
  oemFit?: boolean;
  fdaSkus?: number;
  blShipments?: number;
  nearestPortLabel?: string | null;
  researchStatus: "IDLE" | "QUEUED" | "IN_FLIGHT" | "DONE";
  isQueuingResearch: boolean;
  copiedPrompt: boolean;
  onRunDeepResearch: () => void;
  onCopyPrompt: () => void;
}

const VERDICT_META: Record<
  PartnerVerdict,
  { label: string; textCls: string; dotCls: string }
> = {
  STRONG_PARTNER: {
    label: "Strong Partner",
    textCls: "text-[#C7F33C]",
    dotCls: "bg-[#C7F33C]",
  },
  EXPLORE: {
    label: "Explore",
    textCls: "text-slate-200",
    dotCls: "bg-slate-300",
  },
  CAUTION: {
    label: "Caution",
    textCls: "text-amber-300",
    dotCls: "bg-amber-400",
  },
  AVOID: {
    label: "Avoid",
    textCls: "text-rose-300",
    dotCls: "bg-rose-400",
  },
};

const CONFLICT_META: Record<ConflictRiskLevel, { label: string; cls: string }> = {
  LOW: { label: "Low Conflict", cls: "text-emerald-300" },
  MEDIUM: { label: "Medium Conflict", cls: "text-amber-300" },
  HIGH: { label: "High Rival Conflict", cls: "text-rose-300" },
};

const DEEP_RESEARCH_PILLARS: ReadonlyArray<{ title: string; detail: string }> = [
  {
    title: "1. Credibility & Scale",
    detail: "Founded year, legal registration, annual revenue (if filed) & warehouse",
  },
  {
    title: "2. Distribution Reach",
    detail: "GT/Wholesale, Modern Trade, Pharmacy, Salon, E-Com & key retailers",
  },
  {
    title: "3. Portfolio & Conflict",
    detail: "Thai brands carried & direct rival conflict check against Carebeau",
  },
  {
    title: "4. Regulatory & Import",
    detail: "FDA / BPOM / DAV capacity, monthly B/L volume & container frequency",
  },
  {
    title: "5. Mass Price & MOQ Fit",
    detail: "Mass / Masstige tier alignment, container MOQ & OBM/OEM fit",
  },
  {
    title: "6. Decision Makers & Hook",
    detail: "Buying executives, verified contacts, hero SKUs & pitch angle",
  },
  {
    title: "7. Red Flags & Risks",
    detail: "MNC limits, dormant site, parallel import or credit risk signals",
  },
  {
    title: "8. SB Partner Verdict",
    detail: "Strong Partner / Explore / Caution / Avoid executive recommendation",
  },
];

function DossierField({
  label,
  value,
  subValue,
  valueCls = "text-slate-200",
}: {
  label: string;
  value: string;
  subValue?: string | null;
  valueCls?: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const subText = subValue?.trim() || null;
  const isExpandable = Boolean(
    (subText && (subText.length > 95 || subText.includes("\n"))) ||
      value.length > 120
  );

  return (
    <div className="min-w-0">
      <div className="text-[10px] uppercase tracking-wider text-slate-500">
        {label}
      </div>
      <div
        className={`text-[12px] leading-snug mt-0.5 whitespace-pre-line ${valueCls} ${
          !expanded && value.length > 120 ? "line-clamp-2" : ""
        }`}
      >
        {value}
      </div>
      {subText && (
        <div
          className={`text-[11.5px] text-slate-400 leading-relaxed mt-1 whitespace-pre-line ${
            !expanded && isExpandable ? "line-clamp-2" : ""
          }`}
        >
          {subText}
        </div>
      )}
      {isExpandable && (
        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          className="mt-1 text-[10.5px] font-medium text-slate-400 hover:text-[#C7F33C] transition-colors cursor-pointer"
        >
          {expanded ? "Show less" : "Read more"}
        </button>
      )}
    </div>
  );
}

/**
 * Compact, borderless 8-Pillar SB Interlab Long-Term Partner Evaluation section.
 * Houses the single unified `Run Now` Deep Research trigger and per-pillar `Read more` toggles.
 */
export const ImporterPartnerDossierSection = React.memo(
  function ImporterPartnerDossierSection({
    dossier,
    carriedOrigins,
    carriedBrands,
    obmFit,
    oemFit,
    fdaSkus = 0,
    blShipments = 0,
    nearestPortLabel,
    researchStatus,
    isQueuingResearch,
    copiedPrompt,
    onRunDeepResearch,
    onCopyPrompt,
  }: ImporterPartnerDossierSectionProps) {
    const verdictMeta = dossier?.verdict ? VERDICT_META[dossier.verdict] : null;
    const conflictMeta = dossier?.conflictRisk
      ? CONFLICT_META[dossier.conflictRisk]
      : null;

    const credibilityParts = [
      dossier?.foundedYear ? `Est. ${dossier.foundedYear}` : null,
      dossier?.registrationId ? `Reg ${dossier.registrationId}` : null,
      dossier?.annualRevenueEstimate ? `Rev ${dossier.annualRevenueEstimate}` : null,
    ].filter(Boolean) as string[];

    const credibilitySub = [
      dossier?.companyScale,
      dossier?.warehouseLogistics,
    ]
      .filter(Boolean)
      .join("\n");

    const regHeadline =
      dossier?.monthlyContainerVolume ||
      (fdaSkus > 0 ? `${fdaSkus} Active FDA SKUs` : null) ||
      (blShipments > 0 ? `${blShipments} B/L Shipments (24m)` : null) ||
      dossier?.regulatoryCapability ||
      null;

    const regDetails = [
      dossier?.monthlyContainerVolume ? dossier.regulatoryCapability : null,
      dossier?.monthlyContainerVolume && fdaSkus > 0
        ? `${fdaSkus} Active FDA SKUs`
        : null,
      dossier?.monthlyContainerVolume && blShipments > 0
        ? `${blShipments} B/L Shipments (24m)`
        : null,
      carriedOrigins.length > 0 ? `Origins: ${carriedOrigins.join(", ")}` : null,
      nearestPortLabel ? `Port: ${nearestPortLabel}` : null,
    ]
      .filter(Boolean)
      .join("\n");

    const priceHeadline = [
      dossier?.priceTier ? `${dossier.priceTier} tier` : null,
      obmFit && oemFit
        ? "OBM + OEM fit"
        : obmFit
          ? "OBM fit"
          : oemFit
            ? "OEM fit"
            : null,
    ]
      .filter(Boolean)
      .join(" · ");

    const thaiBrands =
      dossier && dossier.thaiBrandsCarried.length > 0
        ? dossier.thaiBrandsCarried
        : carriedBrands.slice(0, 6);

    const hasStructuredDossier = Boolean(dossier);

    return (
      <section className="pt-3.5 border-t border-[#3A3B3C]/60 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              SB Partner Due-Diligence
            </h3>
            {verdictMeta && (
              <span
                className={`inline-flex items-center gap-1.5 text-[11px] font-semibold ${verdictMeta.textCls}`}
              >
                <span className={`w-1.5 h-1.5 rounded-full ${verdictMeta.dotCls}`} />
                {verdictMeta.label}
              </span>
            )}
          </div>

          {/* Single unified Run Now / Queued / Researching control */}
          <div className="flex items-center gap-2.5 shrink-0">
            {dossier?.effectiveConfidence != null && (
              <span className="text-[10px] text-slate-500 tabular-nums">
                Confidence {dossier.effectiveConfidence}%
              </span>
            )}
            {researchStatus === "QUEUED" ? (
              <button
                type="button"
                onClick={onCopyPrompt}
                title="Queued — copy Antigravity deep research prompt"
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#C7F33C] hover:underline cursor-pointer"
              >
                {copiedPrompt ? (
                  <Check className="w-3 h-3" />
                ) : (
                  <Copy className="w-3 h-3" />
                )}
                <span>{copiedPrompt ? "Prompt Copied" : "Queued · Copy Prompt"}</span>
              </button>
            ) : researchStatus === "IN_FLIGHT" ? (
              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-sky-300">
                <Loader2 className="w-3 h-3 animate-spin" />
                <span>Researching...</span>
              </span>
            ) : (
              <button
                type="button"
                disabled={isQueuingResearch}
                onClick={onRunDeepResearch}
                title="Run 8-pillar SB Interlab partner deep research ($0 Free AI)"
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#C7F33C] hover:underline cursor-pointer disabled:opacity-40"
              >
                {isQueuingResearch ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <Sparkles className="w-3 h-3" />
                )}
                <span>{isQueuingResearch ? "Queueing..." : "Run Now"}</span>
              </button>
            )}
          </div>
        </div>

        {hasStructuredDossier && dossier ? (
          <div className="space-y-3">
            {dossier.verdictReason && (
              <p className="text-[12px] text-slate-200 leading-relaxed whitespace-pre-line">
                {dossier.verdictReason}
              </p>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-5 gap-y-3">
              {(credibilityParts.length > 0 || credibilitySub) && (
                <DossierField
                  label="1. Credibility & Scale"
                  value={credibilityParts.join(" · ") || "Verified entity"}
                  subValue={credibilitySub || null}
                />
              )}

              {(dossier.distributionChannels.length > 0 ||
                dossier.keyRetailAccounts.length > 0 ||
                dossier.geographicCoverage) && (
                <DossierField
                  label="2. Distribution & Retail"
                  value={
                    dossier.distributionChannels.join(" · ") ||
                    dossier.geographicCoverage ||
                    "Active distributor"
                  }
                  subValue={[
                    dossier.keyRetailAccounts.length > 0
                      ? `Retailers: ${dossier.keyRetailAccounts.join(", ")}`
                      : null,
                    dossier.distributionChannels.length > 0 &&
                    dossier.geographicCoverage
                      ? dossier.geographicCoverage
                      : null,
                  ]
                    .filter(Boolean)
                    .join("\n")}
                />
              )}

              {(conflictMeta || thaiBrands.length > 0 || dossier.conflictNotes) && (
                <DossierField
                  label="3. Portfolio & Rival Conflict"
                  value={
                    conflictMeta
                      ? conflictMeta.label
                      : thaiBrands.length > 0
                        ? thaiBrands.join(", ")
                        : "Not assessed"
                  }
                  valueCls={conflictMeta ? conflictMeta.cls : "text-slate-200"}
                  subValue={[
                    conflictMeta && thaiBrands.length > 0
                      ? `Thai Brands: ${thaiBrands.join(", ")}`
                      : null,
                    dossier.conflictNotes,
                  ]
                    .filter(Boolean)
                    .join("\n")}
                />
              )}

              {regHeadline && (
                <DossierField
                  label="4. Regulatory & Import"
                  value={regHeadline}
                  subValue={regDetails || null}
                />
              )}

              {(priceHeadline || dossier.moqOrderProfile) && (
                <DossierField
                  label="5. Price Tier & Mass Fit"
                  value={priceHeadline || "Mass retail"}
                  subValue={dossier.moqOrderProfile}
                />
              )}

              {(dossier.recommendedHeroSkus.length > 0 || dossier.pitchAngle) && (
                <DossierField
                  label="6. SB Entry & Hero SKUs"
                  value={
                    dossier.recommendedHeroSkus.join(" · ") ||
                    dossier.pitchAngle ||
                    ""
                  }
                  subValue={
                    dossier.recommendedHeroSkus.length > 0
                      ? dossier.pitchAngle
                      : null
                  }
                />
              )}
            </div>

            {dossier.redFlags.length > 0 && (
              <div className="pt-1 space-y-1">
                <div className="flex items-center gap-1 text-[10px] uppercase tracking-wider text-amber-400/90">
                  <AlertTriangle className="w-3 h-3 shrink-0" />
                  <span>Red Flags &amp; Risks</span>
                </div>
                <ul className="space-y-1 text-[11.5px] text-amber-200/90 pl-4 list-disc leading-relaxed">
                  {dossier.redFlags.map((flag, idx) => (
                    <li key={idx}>{flag}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-2">
            <p className="text-[11.5px] text-slate-400">
              Evaluates 8 long-term partner criteria for SB Interlab:
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-5 gap-y-1.5">
              {DEEP_RESEARCH_PILLARS.map((p) => (
                <div key={p.title} className="min-w-0">
                  <div className="text-[11px] font-medium text-slate-300">
                    {p.title}
                  </div>
                  <div className="text-[10.5px] text-slate-500 leading-snug">
                    {p.detail}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>
    );
  }
);
