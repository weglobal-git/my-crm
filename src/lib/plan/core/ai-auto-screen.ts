/**
 * Zero-Human Automated AI Screening Gate + SB Interlab 8-Pillar Long-Term Partner Dossier Schema.
 * Pure TypeScript module (zero `server-only` imports) shared by scripts/export-agent-job.ts
 * and /plan UI components.
 */

export type AutomatedScreenDecision = "APPROVED" | "REJECTED";

export interface AutomatedScreenResult {
  decision: AutomatedScreenDecision;
  autoApprove: boolean;
  reason: string;
}

export type PartnerVerdict = "STRONG_PARTNER" | "EXPLORE" | "CAUTION" | "AVOID";
export type ConflictRiskLevel = "LOW" | "MEDIUM" | "HIGH";
export type PartnerPriceTier = "MASS" | "MASSTIGE" | "PRESTIGE" | "MIXED";

export interface SbPartnerDossier {
  verdict: PartnerVerdict | null;
  verdictReason: string | null;
  foundedYear: string | null;
  registrationId: string | null;
  companyScale: string | null;
  annualRevenueEstimate: string | null;
  warehouseLogistics: string | null;
  distributionChannels: string[];
  keyRetailAccounts: string[];
  geographicCoverage: string | null;
  thaiBrandsCarried: string[];
  conflictRisk: ConflictRiskLevel | null;
  conflictNotes: string | null;
  regulatoryCapability: string | null;
  monthlyContainerVolume: string | null;
  priceTier: PartnerPriceTier | null;
  moqOrderProfile: string | null;
  recommendedHeroSkus: string[];
  pitchAngle: string | null;
  redFlags: string[];
  verifiedDomains: string[];
  effectiveConfidence: number | null;
}

/**
 * Deterministic Zero-Human Automated Screening Gate:
 * Eliminates manual AI Review Queue bottlenecks by deterministically classifying
 * every verified AI finding into APPROVED (auto-published) or REJECTED (auto-dropped).
 *
 * Rules:
 * - REJECT if < 1 live verified citation, any country mismatch, stale (>24m),
 *   low-fit non-target MNC/domestic-only (`factoryFit === "LOW"` & no OBM/OEM fit),
 *   discovery brand not verified on 1st-party site, or uncorroborated single 3rd-party source.
 * - APPROVE if strict 1st-party live site (confidence >= 60) OR corroborated >= 2
 *   independent fresh live citations (confidence >= 50).
 */
export function evaluateAutomatedAiScreening(args: {
  jobType:
    | "brand_importer_discovery"
    | "website_deep_audit"
    | "contact_catalog_verify"
    | "deep_company_research";
  hasFirstPartyCitation: boolean;
  hasFirstPartyBrandMention: boolean;
  requiresBrandMention: boolean;
  staleEvidence: boolean;
  effectiveConfidence: number;
  countryMismatchCount: number;
  verifiedCitationsCount: number;
  isLowFitNonTarget?: boolean;
}): AutomatedScreenResult {
  if (args.verifiedCitationsCount < 1) {
    return { decision: "REJECTED", autoApprove: false, reason: "NO_VERIFIED_CITATIONS" };
  }
  if (args.countryMismatchCount > 0) {
    return { decision: "REJECTED", autoApprove: false, reason: "COUNTRY_MISMATCH_SIGNAL" };
  }
  if (args.staleEvidence) {
    return { decision: "REJECTED", autoApprove: false, reason: "STALE_EVIDENCE_OVER_24M" };
  }
  if (args.isLowFitNonTarget) {
    return { decision: "REJECTED", autoApprove: false, reason: "LOW_FIT_NON_TARGET" };
  }
  if (args.hasFirstPartyCitation) {
    if (
      args.jobType === "brand_importer_discovery" &&
      args.requiresBrandMention &&
      !args.hasFirstPartyBrandMention
    ) {
      return {
        decision: "REJECTED",
        autoApprove: false,
        reason: "BRAND_NOT_ON_FIRST_PARTY_SITE",
      };
    }
    if (args.effectiveConfidence < 60) {
      return { decision: "REJECTED", autoApprove: false, reason: "LOW_CONFIDENCE_BELOW_60" };
    }
    return {
      decision: "APPROVED",
      autoApprove: true,
      reason: "FIRST_PARTY_VERIFIED_LIVE_HTTP",
    };
  }
  if (args.verifiedCitationsCount < 2) {
    return {
      decision: "REJECTED",
      autoApprove: false,
      reason: "UNCORROBORATED_SINGLE_THIRD_PARTY",
    };
  }
  if (args.effectiveConfidence < 50) {
    return { decision: "REJECTED", autoApprove: false, reason: "LOW_CONFIDENCE_BELOW_50" };
  }
  return {
    decision: "APPROVED",
    autoApprove: true,
    reason: "CORROBORATED_MULTI_SOURCE_LIVE_HTTP",
  };
}

function asCleanString(val: unknown): string | null {
  if (typeof val !== "string") return null;
  const t = val.trim();
  return t.length > 0 ? t : null;
}

function asStringArray(val: unknown): string[] {
  if (!Array.isArray(val)) return [];
  return val
    .map((item) => (typeof item === "string" ? item.trim() : ""))
    .filter((s) => s.length > 0)
    .slice(0, 15);
}

/**
 * Safely parses `structuredFindingsJson` from ExportResearchArtifact into a typed
 * 8-pillar SB Interlab Long-Term Partner Dossier.
 */
export function parseSbPartnerDossier(
  raw: unknown
): SbPartnerDossier | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const root = raw as Record<string, unknown>;
  const nested =
    root.partnerDossier &&
    typeof root.partnerDossier === "object" &&
    !Array.isArray(root.partnerDossier)
      ? (root.partnerDossier as Record<string, unknown>)
      : root;

  const rawVerdict = asCleanString(nested.verdict)?.toUpperCase();
  const verdict: PartnerVerdict | null =
    rawVerdict === "STRONG_PARTNER" ||
    rawVerdict === "EXPLORE" ||
    rawVerdict === "CAUTION" ||
    rawVerdict === "AVOID"
      ? rawVerdict
      : null;

  const rawConflict = asCleanString(nested.conflictRisk)?.toUpperCase();
  const conflictRisk: ConflictRiskLevel | null =
    rawConflict === "LOW" || rawConflict === "MEDIUM" || rawConflict === "HIGH"
      ? rawConflict
      : null;

  const rawPriceTier = asCleanString(nested.priceTier)?.toUpperCase();
  const priceTier: PartnerPriceTier | null =
    rawPriceTier === "MASS" ||
    rawPriceTier === "MASSTIGE" ||
    rawPriceTier === "PRESTIGE" ||
    rawPriceTier === "MIXED"
      ? rawPriceTier
      : null;

  const dossier: SbPartnerDossier = {
    verdict,
    verdictReason: asCleanString(nested.verdictReason),
    foundedYear: asCleanString(nested.foundedYear),
    registrationId: asCleanString(nested.registrationId),
    companyScale: asCleanString(nested.companyScale),
    annualRevenueEstimate: asCleanString(nested.annualRevenueEstimate),
    warehouseLogistics: asCleanString(nested.warehouseLogistics),
    distributionChannels: asStringArray(nested.distributionChannels),
    keyRetailAccounts: asStringArray(nested.keyRetailAccounts),
    geographicCoverage: asCleanString(nested.geographicCoverage),
    thaiBrandsCarried: asStringArray(
      nested.thaiBrandsCarried ?? root.carriedBrands
    ),
    conflictRisk,
    conflictNotes: asCleanString(nested.conflictNotes),
    regulatoryCapability: asCleanString(nested.regulatoryCapability),
    monthlyContainerVolume: asCleanString(nested.monthlyContainerVolume),
    priceTier,
    moqOrderProfile: asCleanString(nested.moqOrderProfile),
    recommendedHeroSkus: asStringArray(nested.recommendedHeroSkus),
    pitchAngle: asCleanString(nested.pitchAngle),
    redFlags: asStringArray(nested.redFlags),
    verifiedDomains: asStringArray(root.verifiedDomains),
    effectiveConfidence:
      typeof root.effectiveConfidence === "number" &&
      Number.isFinite(root.effectiveConfidence)
        ? Math.round(root.effectiveConfidence)
        : null,
  };

  const hasAnySignal = Boolean(
    dossier.verdict ||
      dossier.verdictReason ||
      dossier.foundedYear ||
      dossier.registrationId ||
      dossier.companyScale ||
      dossier.annualRevenueEstimate ||
      dossier.warehouseLogistics ||
      dossier.distributionChannels.length > 0 ||
      dossier.keyRetailAccounts.length > 0 ||
      dossier.geographicCoverage ||
      dossier.conflictRisk ||
      dossier.conflictNotes ||
      dossier.regulatoryCapability ||
      dossier.monthlyContainerVolume ||
      dossier.priceTier ||
      dossier.moqOrderProfile ||
      dossier.recommendedHeroSkus.length > 0 ||
      dossier.pitchAngle ||
      dossier.redFlags.length > 0
  );

  return hasAnySignal ? dossier : null;
}

/**
 * 8-Pillar SB Interlab Partner Due-Diligence instructions embedded into Deep Research prompts.
 */
export const SB_PARTNER_DOSSIER_PROMPT_GUIDE = [
  "Evaluate this company from SB Interlab's perspective as a long-term OBM/Exclusive Distributor partner (mass-value Thai cosmetics: Carebeau hair treatment, shampoo, body lotion/massage oil, spa salt, shower cream, soap).",
  "LANGUAGE & FORMAT (MANDATORY): Write summaryTh and ALL descriptive text values inside structuredFindingsJson.partnerDossier in detailed, natural THAI (ภาษาไทยทั้งหมด — keep proper nouns like brand/retailer/SEC names and enum codes in English).",
  "Format summaryTh as 3-4 short scannable Thai bullet lines separated by \\n (e.g. '- ภาพรวมบริษัท: ...\\n- ช่องทางและแบรนด์ไทย: ...\\n- ข้อควรระวัง/คู่แข่งชนไลน์: ...\\n- โอกาสสำหรับ SB Interlab: ...').",
  "Write rich, thorough Thai analysis in each pillar (2-4 sentences where evidence exists so Sales can expand Read More for deep detail).",
  "Populate structuredFindingsJson.partnerDossier with all verifiable fields:",
  "1) Credibility & Scale: foundedYear, registrationId, companyScale (Thai detail), annualRevenueEstimate (Thai + only verified filings/disclosures, else null), warehouseLogistics (Thai detail)",
  "2) Distribution & Retail Reach: distributionChannels (array), keyRetailAccounts (array), geographicCoverage (Thai detail)",
  "3) Portfolio & Rival Conflict: thaiBrandsCarried (array), conflictRisk (LOW/MEDIUM/HIGH), conflictNotes (detailed Thai analysis of direct rival overlap vs Carebeau)",
  "4) Regulatory & Import Readiness: regulatoryCapability (detailed Thai note on in-house FDA/BPOM/DAV capacity), monthlyContainerVolume (Thai note on verified B/L volume/shipments if available, else null)",
  "5) Mass Price Fit: priceTier (MASS/MASSTIGE/PRESTIGE/MIXED), moqOrderProfile (Thai detail on mass retail price level & order capacity)",
  "6) Entry Hook: recommendedHeroSkus (array), pitchAngle (detailed Thai strategy on how SB Interlab should approach & what products/OEM angles to lead with)",
  "7) Red Flags: redFlags[] (array of detailed Thai risk points: rival overlap, MNC constraints, private financials, missing direct emails, etc.)",
  "8) Verdict: verdict (STRONG_PARTNER/EXPLORE/CAUTION/AVOID), verdictReason (clear Thai executive recommendation).",
].join(" ");
