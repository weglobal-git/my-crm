/**
 * Importer-First Hybrid Export Pitch Builder (`src/lib/plan/core/pitch-builder.ts`).
 *
 * Pure, server-only-free helper shared by `/api/plan/importers/[id]/analyze` and tests.
 * Enforces:
 * - Real executive greeting (`Hi Beatriz,`) when a named PERSON contact exists
 * - 40+ country export social proof + Carebeau 6-category portfolio link
 * - Anti-cannibalization category matching (avoids pitching directly competing SKUs)
 * - USD-only pricing (NEVER Thai Baht `฿` in foreign outreach) + FTA duty + nearest sea port
 * - Plain-text B2B deliverability discipline (95–135 words, 5-second Micro-Yes CTA)
 * - Companion Day-2 WhatsApp Opener (35–55 words)
 */

export const CAREBEAU_PORTFOLIO_URL = "https://www.carebeau-enjoy.com/menu-categories/all-product";
export const DEFAULT_THB_PER_USD = 34.5;

export interface CarebeauCategoryDef {
  id: "HAIR_CARE" | "BODY_CARE" | "HEALTH_SPA" | "HAIR_STYLE" | "FACIAL_CARE" | "ORAL_CARE";
  label: string;
  highlights: string;
  overlapBrandPatterns: RegExp[];
  overlapKeywords: RegExp[];
}

export const CAREBEAU_PORTFOLIO_CATEGORIES: CarebeauCategoryDef[] = [
  {
    id: "HAIR_CARE",
    label: "Hair Care",
    highlights: "Keratin Hair Treatment, Hair Mask, Shampoo & Silky Hair Serum",
    overlapBrandPatterns: [/\blolane\b/i, /\bkhaokho\b/i, /\bsunsilk\b/i, /\blolane\s+natura\b/i],
    overlapKeywords: [/\bhair\s*(treatment|mask|shampoo|serum|keratin)\b/i],
  },
  {
    id: "BODY_CARE",
    label: "Body Care",
    highlights: "Vitamin E Body Cream, Whitening Lotion & Goat Milk Shower Cream",
    overlapBrandPatterns: [/\bcitra\b/i, /\bvaseline\b/i, /\bglutamax\b/i],
    overlapKeywords: [/\bbody\s*(lotion|cream|wash)\b/i, /\bshower\s*cream\b/i],
  },
  {
    id: "HEALTH_SPA",
    label: "Health & Spa",
    highlights: "Spa Salt Scrub (Value/Salon Tubs), Massage Oil & Aromatherapy",
    overlapBrandPatterns: [/\ba\s*bonne\b/i, /\babonne\b/i, /\byoko\b/i],
    overlapKeywords: [/\b(salt\s*scrub|body\s*scrub|spa\s*salt|milk\s*salt)\b/i],
  },
  {
    id: "HAIR_STYLE",
    label: "Hair Style",
    highlights: "Hair Color Shampoo, Styling Gel & Salon Hair Care",
    overlapBrandPatterns: [/\bberina\b/i, /\bcruset\b/i, /\bdcash\b/i],
    overlapKeywords: [/\bhair\s*(color|dye|bleach|styling)\b/i],
  },
  {
    id: "FACIAL_CARE",
    label: "Facial Care",
    highlights: "Herbal Beauty Soap, Facial Foam, Cleanser & Brightening Gel",
    overlapBrandPatterns: [
      /\bsnail\s*white\b/i,
      /\bscentio\b/i,
      /\bcathy\s*doll\b/i,
      /\bmistine\b/i,
      /\bbennett\b/i,
      /\bmadame\s*heng\b/i,
      /\bsrichand\b/i,
    ],
    overlapKeywords: [/\bfacial\s*(foam|cleanser|serum|cream)\b/i, /\bwhitening\s*soap\b/i],
  },
  {
    id: "ORAL_CARE",
    label: "Oral Care",
    highlights: "Thai Herbal Whitening Toothpaste",
    overlapBrandPatterns: [/\btwin\s*lotus\b/i, /\btepthai\b/i, /\bsparkle\b/i],
    overlapKeywords: [/\btoothpaste\b/i, /\boral\s*care\b/i],
  },
];

export interface PitchContactCandidate {
  contactType?: string | null;
  fullName?: string | null;
  jobTitle?: string | null;
  department?: string | null;
  email?: string | null;
  whatsappDigits?: string | null;
}

export interface SelectedPitchContact {
  fullName: string;
  firstName: string;
  jobTitle: string | null;
  email: string | null;
  whatsappDigits: string | null;
}

const HONORIFIC_PREFIX_RE = /^(?:mr|mrs|ms|miss|dr|prof|khun|คุณ|dato|datuk|sir|madam)\.?\s+/i;

export function extractCleanFirstName(fullName: string | null | undefined): string | null {
  if (!fullName) return null;
  const cleaned = fullName
    .trim()
    .replace(/\s*\([^)]*\)\s*/g, " ")
    .replace(HONORIFIC_PREFIX_RE, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return null;
  const firstToken = cleaned.split(/\s+/)[0]?.replace(/[^a-zA-Z\u00C0-\u024F'-]/g, "") || "";
  if (firstToken.length < 2) return null;
  return firstToken;
}

function scorePitchContactPriority(c: PitchContactCandidate): number {
  let score = 0;
  const title = (c.jobTitle || "").toLowerCase();
  const dept = (c.department || "").toUpperCase();

  if (/\b(founder|co-founder|owner|ceo|chief executive|managing director|president)\b/.test(title)) {
    score += 45;
  } else if (/\b(import|purchasing|procurement|buying|buyer|category|merchandising)\b/.test(title)) {
    score += 40;
  } else if (/\b(director|head|vp|general manager|commercial|brand manager)\b/.test(title)) {
    score += 30;
  } else if (title.length > 0) {
    score += 12;
  }

  if (dept === "PROCUREMENT" || dept === "EXECUTIVE") score += 15;
  else if (dept === "COMMERCIAL" || dept === "BRAND") score += 10;

  if (c.email) score += 10;
  if (c.whatsappDigits) score += 6;
  return score;
}

/**
 * Picks the single best named PERSON contact for cold outreach greeting.
 * Ignores ROLE_INBOX entries and placeholder names.
 */
export function pickBestPitchContact(
  contacts: PitchContactCandidate[] | null | undefined
): SelectedPitchContact | null {
  if (!Array.isArray(contacts) || contacts.length === 0) return null;

  const validPersons = contacts
    .filter((c) => {
      if ((c.contactType || "").toUpperCase() !== "PERSON") return false;
      const first = extractCleanFirstName(c.fullName);
      if (!first) return false;
      const lower = (c.fullName || "").trim().toLowerCase();
      if (
        /^(info|sales|support|admin|contact|customer\s*care|import|purchasing|team|desk)\b/.test(
          lower
        )
      ) {
        return false;
      }
      return true;
    })
    .sort((a, b) => scorePitchContactPriority(b) - scorePitchContactPriority(a));

  const best = validPersons[0];
  if (!best || !best.fullName) return null;
  const firstName = extractCleanFirstName(best.fullName);
  if (!firstName) return null;

  return {
    fullName: best.fullName.trim(),
    firstName,
    jobTitle: best.jobTitle?.trim() || null,
    email: best.email?.trim() || null,
    whatsappDigits: best.whatsappDigits?.trim() || null,
  };
}

export interface PortfolioPositioning {
  overlappingCategories: string[];
  recommendedCategories: Array<{ label: string; highlights: string }>;
  avoidCannibalizingNote: string;
}

/**
 * Detects which Carebeau categories directly overlap with brands the importer already distributes,
 * then prioritizes 2–3 adjacent non-competing categories so we never trigger an instant
 * "why would I cannibalize my flagship brand?" rejection.
 */
export function detectPortfolioPositioning(args: {
  carriedBrands: string[];
  researchSummary?: string | null;
}): PortfolioPositioning {
  const brandCorpus = args.carriedBrands.join(" , ");
  const summaryCorpus = args.researchSummary || "";

  const overlapping: CarebeauCategoryDef[] = [];
  const nonOverlapping: CarebeauCategoryDef[] = [];

  for (const cat of CAREBEAU_PORTFOLIO_CATEGORIES) {
    const matchedBrand =
      cat.overlapBrandPatterns.some((rx) => rx.test(brandCorpus) || rx.test(summaryCorpus)) ||
      cat.overlapKeywords.some((rx) => rx.test(brandCorpus));
    if (matchedBrand) {
      overlapping.push(cat);
    } else {
      nonOverlapping.push(cat);
    }
  }

  // Prefer high-velocity export anchor categories (Hair Care -> Body Care -> Health & Spa -> Facial Care)
  const prioritized = (nonOverlapping.length >= 2 ? nonOverlapping : CAREBEAU_PORTFOLIO_CATEGORIES)
    .slice(0, 3)
    .map((c) => ({ label: c.label, highlights: c.highlights }));

  const overlappingLabels = overlapping.map((c) => c.label);
  const avoidCannibalizingNote =
    overlappingLabels.length > 0 && args.carriedBrands.length > 0
      ? `Importer already distributes [${args.carriedBrands.slice(0, 5).join(", ")}], which overlaps with [${overlappingLabels.join(", ")}]. Do NOT push a directly competing SKU in those overlapping categories as the primary hook; instead lead with non-competing Carebeau categories (${prioritized
          .slice(0, 2)
          .map((c) => c.label)
          .join(" & ")}) OR position OEM Private Label / distinct Value-Salon formats.`
      : `Highlight SB Interlab's 40+ country export portfolio across non-competing anchor categories (${prioritized
          .slice(0, 2)
          .map((c) => c.label)
          .join(" & ")}) plus Private Label OEM flexibility.`;

  return {
    overlappingCategories: overlappingLabels,
    recommendedCategories: prioritized,
    avoidCannibalizingNote,
  };
}

export function formatThbToUsdRange(
  pricesThb: Array<number | null | undefined>,
  thbPerUsd = DEFAULT_THB_PER_USD
): string | null {
  const valid = pricesThb
    .filter((v): v is number => typeof v === "number" && Number.isFinite(v) && v > 0)
    .map((thb) => Math.round((thb / thbPerUsd) * 100) / 100)
    .sort((a, b) => a - b);

  if (valid.length === 0) return null;
  const low = valid[0];
  const high = valid[valid.length - 1];
  if (Math.abs(high - low) < 0.08) {
    return `~$${low.toFixed(2)}/unit FOB Thailand`;
  }
  return `~$${low.toFixed(2)}–$${high.toFixed(2)}/unit FOB Thailand`;
}

export interface ExportPitchContext {
  companyName: string;
  countryCode: string;
  countryName: string;
  currency: string;
  ftaDutyPct: number;
  regSummary: string;
  primarySource: string;
  verificationStatus: string;
  entityRole: string;
  obmFit: boolean | null;
  oemFit: boolean | null;
  shipmentCount: number | null;
  avgValuedUsd: number | null;
  totalBlValueUsd: number | null;
  carriedBrands: string[];
  topSuppliers: string[];
  website: string | null;
  researchSummary: string | null;
  bestContact: SelectedPitchContact | null;
  nearestPortName: string | null;
  nearestPortDistanceKm: number | null;
  fobUsdRangeLabel: string | null;
  medianShelfLocalLabel: string | null;
  positioning: PortfolioPositioning;
  preferredSkuName: string | null;
  sampleSkuLinesUsd: string[];
}

export function buildExportPitchPrompt(ctx: ExportPitchContext): string {
  const greetingRule = ctx.bestContact
    ? `Address the email directly to "${ctx.bestContact.firstName}" (e.g., "Hi ${ctx.bestContact.firstName},") — their verified role is ${ctx.bestContact.fullName}${ctx.bestContact.jobTitle ? ` (${ctx.bestContact.jobTitle})` : ""}.`
    : `No named individual executive is verified yet, so greet concisely as "Hi ${ctx.companyName} Team,".`;

  const ftaNote =
    ctx.ftaDutyPct === 0
      ? "0% import duty via ASEAN ATIGA Form D"
      : `${ctx.ftaDutyPct}% standard import duty`;

  const portNote = ctx.nearestPortName
    ? `${ctx.nearestPortName}${ctx.nearestPortDistanceKm !== null ? ` (~${Math.round(ctx.nearestPortDistanceKm)} km from importer)` : ""}`
    : `${ctx.countryName} main sea port`;

  const partnershipModel =
    ctx.oemFit === true && ctx.obmFit === false
      ? "Lead with OEM / Private Label manufacturing made in Thailand (plus optional OBM Carebeau lines)"
      : ctx.oemFit === true
        ? "Highlight BOTH Carebeau OBM distribution AND Private Label OEM house-brand manufacturing"
        : "Lead with Carebeau OBM distribution across non-competing categories (briefly noting OEM Private Label capability)";

  return [
    `You are an elite B2B Cosmetic Export Commercial Director for SB Interlab Co., Ltd. (Thailand).`,
    `Company credentials: 40-year direct manufacturer in Thailand, exporting to 40+ countries worldwide (brands: Carebeau, Carebeau Fantasy, Homm, Beauty Nature, Deya, Skin Love). Certified ISO 22716 GMP & CICOT Halal. Full portfolio overview: ${CAREBEAU_PORTFOLIO_URL} (6 categories: Hair Care, Body Care, Health & Spa, Hair Style, Facial Care, Oral Care).`,
    ``,
    `TARGET IMPORTER PROFILE:`,
    `- Company: ${ctx.companyName} (${ctx.countryName} / ${ctx.countryCode})`,
    `- Role: ${ctx.entityRole} | Source: ${ctx.primarySource} | Verification: ${ctx.verificationStatus}`,
    `- Decision Maker: ${ctx.bestContact ? `${ctx.bestContact.fullName} (${ctx.bestContact.jobTitle || "Leadership"})` : "Not yet identified"}`,
    `- Known Carried Brands: ${ctx.carriedBrands.length > 0 ? ctx.carriedBrands.join(", ") : "None listed"}`,
    `- Known Thai Suppliers: ${ctx.topSuppliers.length > 0 ? ctx.topSuppliers.join(", ") : "None listed"}`,
    `- Trade Signals: Shipments/FDA SKUs=${ctx.shipmentCount ?? "N/A"}, Avg Shipment USD=${ctx.avgValuedUsd ?? "N/A"}, Total B/L USD=${ctx.totalBlValueUsd && ctx.totalBlValueUsd > 0 ? ctx.totalBlValueUsd : "N/A"}`,
    `- Verified Research Context: ${ctx.researchSummary || "N/A"}`,
    `- Nearest Sea Port: ${portNote}`,
    `- Import Duty & Regulation: ${ftaNote} | ${ctx.regSummary}`,
    `- Market Shelf Benchmark: ${ctx.medianShelfLocalLabel || "N/A"}`,
    `- Reference FOB Range (USD): ${ctx.fobUsdRangeLabel || "~$1.10–$2.40/unit FOB Thailand"}`,
    `- Reference SB Interlab Catalog SKUs (USD): ${ctx.sampleSkuLinesUsd.slice(0, 8).join(" ; ") || "Carebeau Keratin Hair Treatment, Vitamin E Body Cream, Goat Milk Shower Cream"}`,
    ...(ctx.preferredSkuName ? [`- Optional Selected SKU Context: ${ctx.preferredSkuName}`] : []),
    ``,
    `STRATEGIC POSITIONING RULES (MANDATORY):`,
    `1. ${greetingRule}`,
    `2. ANTI-CANNIBALIZATION: ${ctx.positioning.avoidCannibalizingNote}`,
    `3. PARTNERSHIP ANGLE: ${partnershipModel}.`,
    `4. SOCIAL PROOF & PORTFOLIO: Explicitly state that SB Interlab exports to 40+ countries worldwide and is actively selecting distribution/OEM partners in ${ctx.countryName}. Present 1–2 non-competing Carebeau portfolio categories rather than hard-pushing a single SKU, and include ONE clean link to ${CAREBEAU_PORTFOLIO_URL} so they can browse our full 6-category range.`,
    `5. CURRENCY RULE (CRITICAL): NEVER mention Thai Baht ("฿" or "THB") anywhere in pitchEmailSubject, pitchMessage, or whatsappOpener. Quote prices ONLY in USD (or local ${ctx.currency} shelf context).`,
    `6. PLAIN-TEXT DELIVERABILITY FORMAT: Write pitchMessage as a sharp, natural, 1-to-1 executive plain-text email (95–135 words max). Avoid cheesy factory clichés ("manufacturing excellence", "exceptional margins", "perfect fit to complement"). Include 3 concise dash bullets covering: (a) USD FOB range + ${ftaNote} + shipping to ${portNote}, (b) Ready regulatory/export dossier (${ctx.regSummary}, ISO 22716 GMP, CICOT Halal), (c) Mixed-SKU low-risk trial across categories (OBM & OEM).`,
    `7. MICRO-YES CTA: End pitchMessage with an effortless 5-second reply CTA (e.g., 'Reply "CATALOG" and I will send our 1-page ${ctx.countryName} Export Partner Kit & USD FOB price list — no call needed.').`,
    `8. WHATSAPP OPENER: Write whatsappOpener as a friendly 2–3 line Day-2 WhatsApp follow-up (35–55 words max) addressed to ${ctx.bestContact ? ctx.bestContact.firstName : ctx.companyName} referencing the email, our 40+ country export portfolio, and offering to drop the 1-page USD Export Partner Kit directly on WhatsApp.`,
    `9. LANGUAGE: Return ALL fields (profileSummary, positioningAngle, recommendedCategories, recommendedCarebeauSkus, pitchEmailSubject, pitchMessage, whatsappOpener, nextSteps) in crisp, executive ENGLISH.`,
  ].join("\n");
}

export interface GeneratedExportPitch {
  fitScore: number;
  profileSummary: string;
  positioningAngle: string;
  recommendedCategories: string[];
  recommendedCarebeauSkus: string[];
  pitchEmailSubject: string;
  pitchMessage: string;
  whatsappOpener: string;
  nextSteps: string[];
}

export function buildFallbackExportPitch(
  ctx: ExportPitchContext,
  baseFitScore = 78
): GeneratedExportPitch {
  const topCats = ctx.positioning.recommendedCategories.slice(0, 2);
  const catNames = topCats.map((c) => c.label);
  const catPhrase =
    topCats.length >= 2
      ? `${topCats[0].label} (${topCats[0].highlights.split(",")[0].trim()}) and ${topCats[1].label}`
      : `${topCats[0]?.label || "Hair Care & Body Care"}`;
  const greeting = ctx.bestContact
    ? `Hi ${ctx.bestContact.firstName},`
    : `Hi ${ctx.companyName} Team,`;
  const firstRef =
    ctx.carriedBrands.length > 0
      ? `Noticed your strong distribution footprint in ${ctx.countryName} with brands like ${ctx.carriedBrands.slice(0, 2).join(" & ")}.`
      : `Noticed ${ctx.companyName}'s strong beauty and personal care presence in ${ctx.countryName}.`;
  const ftaBullet =
    ctx.ftaDutyPct === 0
      ? `0% import duty via ATIGA Form D into ${ctx.nearestPortName || ctx.countryName}`
      : `Direct container & LCL consolidation into ${ctx.nearestPortName || ctx.countryName}`;
  const fobText = ctx.fobUsdRangeLabel || "~$1.15–$2.30/unit FOB Thailand";

  const pitchEmailSubject = `Expanding our 40-country Thai personal care range in ${ctx.countryName} (${catNames.join(" / ") || "OBM & OEM"})`;
  const pitchMessage = [
    greeting,
    ``,
    `${firstRef} We are SB Interlab (Thailand) — a 40-year direct cosmetic manufacturer exporting Carebeau to 40+ countries worldwide, now selecting expansion partners in ${ctx.countryName}.`,
    ``,
    `To avoid overlapping with your existing flagship lines, we'd love to share our non-competing ${catPhrase} portfolio (plus Private Label OEM options). Full 6-category range: ${CAREBEAU_PORTFOLIO_URL}`,
    ``,
    `- Pricing & logistics: ${fobText} with ${ftaBullet}`,
    `- Compliance ready: ISO 22716 GMP, CICOT Halal & export registration dossier aligned with ${ctx.regSummary}`,
    `- Low-risk launch: Mixed-SKU trial orders across Hair, Body, Facial & Spa lines`,
    ``,
    `Reply "CATALOG" and I'll send our 1-page ${ctx.countryName} Export Partner Kit & USD FOB overview — no call needed.`,
    ``,
    `Best regards,`,
    `Export Team | SB Interlab Co., Ltd. (Thailand)`,
  ].join("\n");

  const whatsappOpener = [
    `${greeting} I just sent a brief email regarding SB Interlab (Thailand) — we export Carebeau personal care to 40+ countries and are expanding in ${ctx.countryName} across ${catNames.join(" & ") || "Hair & Body Care"} (OBM/OEM, non-competing with your current lines).`,
    `Happy to share our 1-page USD FOB Export Partner Kit right here on WhatsApp if that's easier?`,
  ].join("\n");

  return {
    fitScore: Math.max(40, Math.min(98, baseFitScore)),
    profileSummary: `${ctx.companyName} (${ctx.countryName}) — ${ctx.entityRole.replace(/_/g, " ").toLowerCase()} active via ${ctx.primarySource}${ctx.carriedBrands.length > 0 ? `, carrying ${ctx.carriedBrands.slice(0, 3).join(", ")}` : ""}.`,
    positioningAngle: ctx.positioning.avoidCannibalizingNote,
    recommendedCategories: topCats.map((c) => `${c.label} — ${c.highlights}`),
    recommendedCarebeauSkus: ctx.sampleSkuLinesUsd.slice(0, 3),
    pitchEmailSubject,
    pitchMessage,
    whatsappOpener,
    nextSteps: [
      ctx.bestContact?.email
        ? `Send plain-text email to ${ctx.bestContact.fullName} (${ctx.bestContact.email})`
        : "Enrich decision-maker email via Hunter / Apollo before sending Day-0 email",
      `Send Day-2 WhatsApp follow-up and prepare 1-page ${ctx.countryName} USD Export Partner Kit`,
      `Save to CRM Pipeline to track 14-day outreach cadence`,
    ],
  };
}
