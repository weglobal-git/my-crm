/**
 * Importer-First Hybrid Export Pitch Builder (`src/lib/plan/core/pitch-builder.ts`).
 *
 * Pure, server-only-free helper shared by `/api/plan/importers/[id]/analyze` and tests.
 * Enforces:
 * - Real executive greeting (`Hi Beatriz,`) when a named PERSON contact exists
 * - One-stop Thai skincare & hair care factory positioning (40 years, 40+ countries)
 * - Market-fit customization & Carebeau 6-category portfolio link
 * - Anti-cannibalization category matching (avoids pitching directly competing SKUs)
 * - ZERO price numbers or price lists in Day-0 email / Day-2 WhatsApp
 * - Humanized plain-text cadence (no em dashes, no AI clichés, sample-offer CTA)
 */

import {
  B2B_HUMANIZER_PROMPT_RULES,
  humanizeGeneratedPitch,
  humanizeOutreachText,
} from "./pitch-humanizer";
import {
  assembleEmailFromBlocks,
  DEFAULT_PITCH_BLOCKS,
  getDefaultActiveBlockIds,
  resolvePitchBlockTokens,
  type PitchParagraphBlock,
} from "./pitch-blocks";
import type { SbPartnerDossier } from "./ai-auto-screen";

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
    overlapBrandPatterns: [/\blolane\b/i, /\bkhaokho\b/i, /\bsunsilk\b/i, /\blolane\s+natura\b/i, /\bhairfix\b/i, /\bsilk\s*secrets\b/i],
    overlapKeywords: [/\bhair\s*(treatment|mask|shampoo|serum|keratin|spa)\b/i],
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
    overlapBrandPatterns: [/\bberina\b/i, /\bcruset\b/i, /\bdcash\b/i, /\bhairfix\b/i],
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
  conflictNotes?: string | null;
}): PortfolioPositioning {
  const brandCorpus = args.carriedBrands.join(" , ");
  const summaryCorpus = [args.researchSummary || "", args.conflictNotes || ""].join(" ");

  const overlapping: CarebeauCategoryDef[] = [];
  const nonOverlapping: CarebeauCategoryDef[] = [];

  for (const cat of CAREBEAU_PORTFOLIO_CATEGORIES) {
    const matchedBrand =
      cat.overlapBrandPatterns.some((rx) => rx.test(brandCorpus) || rx.test(summaryCorpus)) ||
      cat.overlapKeywords.some((rx) => rx.test(brandCorpus) || rx.test(args.conflictNotes || ""));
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

export interface PitchVariationAngle {
  id: string;
  label: string;
  directive: string;
}

export const PITCH_VARIATION_ANGLES: readonly PitchVariationAngle[] = [
  {
    id: "MARGIN_DIRECT",
    label: "Direct Factory Cost & Margin",
    directive:
      "Sound practical and straightforward. Emphasize buying straight from the factory (no middlemen) so they get better pricing and healthier retail margins.",
  },
  {
    id: "PORTFOLIO_GROWTH",
    label: "Friendly Category Fit",
    directive:
      "Sound warm and conversational. Focus on how Carebeau's Thai body and spa lines sit naturally alongside the brands they already sell in local retail.",
  },
  {
    id: "LOW_RISK_TRIAL",
    label: "Easy Trial & Samples First",
    directive:
      "Sound relaxed and low-pressure. Emphasize easy starting MOQs, ready-to-sell lines, and trying samples first before committing to big orders.",
  },
  {
    id: "EXECUTIVE_CONCISE",
    label: "Short & Direct Manager Note",
    directive:
      "Write like a busy sales manager typing a quick, crisp Gmail note. Keep every paragraph to 1-2 short, plain sentences with zero filler words.",
  },
];

export function shortenCompanyNameForProse(companyName: string): string {
  const cleaned = companyName
    .trim()
    .replace(
      /,?\s+(?:co\.?,?\s*ltd\.?|inc\.?|incorporated|corp\.?|corporation|llc|l\.l\.c\.|ltd\.?|limited|pte\.?\s*ltd\.?|sdn\.?\s*bhd\.?|gmbh|jsc|plc)\.?$/i,
      ""
    )
    .replace(/,\s*$/, "")
    .trim();
  return cleaned.length >= 2 ? cleaned : companyName.trim();
}

export function pickNextPitchVariationAngle(
  previousAngleId?: string | null,
  randomValue = Math.random()
): PitchVariationAngle {
  const candidates = PITCH_VARIATION_ANGLES.filter((a) => a.id !== previousAngleId);
  const pool = candidates.length > 0 ? candidates : PITCH_VARIATION_ANGLES;
  const idx = Math.floor(Math.max(0, Math.min(0.999999, randomValue)) * pool.length);
  return pool[idx] ?? PITCH_VARIATION_ANGLES[0];
}

export function extractSenderDisplayName(
  blocks?: readonly PitchParagraphBlock[] | null
): string {
  const list = blocks && blocks.length > 0 ? blocks : DEFAULT_PITCH_BLOCKS;
  const introBlock =
    list.find((b) => b.id === "sb_credibility") ??
    list.find((b) => /\b(?:i am|i'm|my name is|this is)\s+[A-Z]/i.test(b.body));
  if (introBlock) {
    const match = introBlock.body.match(
      /\b(?:I am|I'm|My name is|This is)\s+([A-Z][a-zA-Z.'-]*(?:\s+\([A-Za-z]+\))?(?:\s+[A-Z][a-zA-Z.'-]*)?)/
    );
    const candidate = match?.[1]?.trim();
    if (candidate && candidate.length >= 2 && candidate.length <= 40) {
      return candidate;
    }
  }
  return "Jakkaphan";
}

export interface PreviousPitchSummary {
  subject?: string | null;
  aiOpener?: string | null;
  blockParagraphs?: Record<string, string> | null;
  variationAngleId?: string | null;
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
  partnerDossier?: SbPartnerDossier | null;
  hasDirectBuyerEmail?: boolean;
  selectedBlocks?: readonly PitchParagraphBlock[];
  variationAngle?: PitchVariationAngle | null;
  variationNonce?: string | null;
  previousPitch?: PreviousPitchSummary | null;
}

export function buildCuratedProductCategoriesPhrase(
  positioning: PortfolioPositioning,
  partnerDossier?: SbPartnerDossier | null
): string {
  const recLabels = new Set(positioning.recommendedCategories.map((c) => c.label));
  const picks: string[] = [];
  if (recLabels.has("Health & Spa")) {
    picks.push("body scrubs", "massage oils", "spa care products");
  }
  if (recLabels.has("Body Care")) {
    picks.push("shower creams", "body lotions");
  }
  if (recLabels.has("Hair Care")) {
    picks.push("keratin hair treatments", "shampoos");
  }
  if (recLabels.has("Hair Style")) {
    picks.push("hair styling & color lines");
  }
  if (recLabels.has("Facial Care")) {
    picks.push("herbal beauty soaps", "facial cleansers");
  }
  if (recLabels.has("Oral Care")) {
    picks.push("herbal toothpastes");
  }
  if (picks.length < 3 && partnerDossier?.recommendedHeroSkus?.length) {
    for (const sku of partnerDossier.recommendedHeroSkus) {
      if (!/oem|custom/i.test(sku)) picks.push(sku.toLowerCase());
    }
  }
  const unique = Array.from(new Set(picks)).slice(0, 5);
  if (unique.length === 0) {
    return "body scrubs, massage oils, shower creams, body lotions, and spa care products";
  }
  if (unique.length === 1) return unique[0];
  return `${unique.slice(0, -1).join(", ")}, and ${unique[unique.length - 1]}`;
}

export function buildDutyAdvantagePhrase(ftaDutyPct: number, regSummary: string): string {
  if (ftaDutyPct === 0) {
    return "Form D under ASEAN ATIGA to help keep import duty low";
  }
  return `full export paperwork for ${regSummary} (ISO 22716 GMP and CICOT Halal)`;
}

export function buildExportPitchPrompt(ctx: ExportPitchContext): string {
  const shortCompany = shortenCompanyNameForProse(ctx.companyName);
  const greetingRule = ctx.bestContact
    ? ctx.hasDirectBuyerEmail === false
      ? `Greeting is "Hi ${ctx.bestContact.firstName} and the ${shortCompany} team," (sending via general inbox or leadership; politely ask to be pointed to the person handling new brands / sourcing).`
      : `Greeting is "Hi ${ctx.bestContact.firstName}," (direct buyer email).`
    : `Greeting is "Hi ${shortCompany} team,".`;

  const dutyPhrase = buildDutyAdvantagePhrase(ctx.ftaDutyPct, ctx.regSummary);
  const productCategories = buildCuratedProductCategoriesPhrase(
    ctx.positioning,
    ctx.partnerDossier
  );

  const portNote = ctx.nearestPortName
    ? `${ctx.nearestPortName}${ctx.nearestPortDistanceKm !== null ? ` (~${Math.round(ctx.nearestPortDistanceKm)} km from importer)` : ""}`
    : `${ctx.countryName} main sea port`;

  const dossier = ctx.partnerDossier ?? null;
  const dossierLines = dossier
    ? [
        `- Deep Research Retail Accounts: ${dossier.keyRetailAccounts.length > 0 ? dossier.keyRetailAccounts.join(", ") : "N/A"}`,
        `- Deep Research Rival Conflict (${dossier.conflictRisk || "N/A"}): ${dossier.conflictNotes || "None noted"}`,
        `- Deep Research Recommended Focus SKUs: ${dossier.recommendedHeroSkus.length > 0 ? dossier.recommendedHeroSkus.join(", ") : "N/A"}`,
        `- Deep Research Entry Angle: ${dossier.pitchAngle || "N/A"}`,
      ]
    : [];

  const blocksForPrompt = (
    ctx.selectedBlocks && ctx.selectedBlocks.length > 0
      ? ctx.selectedBlocks
      : DEFAULT_PITCH_BLOCKS.filter((b) =>
          getDefaultActiveBlockIds(DEFAULT_PITCH_BLOCKS, ctx.hasDirectBuyerEmail !== false).includes(b.id)
        )
  ).filter((b) => b.category !== "SIGNATURE");

  const includeOemMode = blocksForPrompt.some(
    (b) => b.id === "sb_oem_option" || /\b(oem|private\s+label)\b/i.test(`${b.title} ${b.body}`)
  );

  const tokenCtx = {
    companyName: shortCompany,
    contactName: ctx.bestContact?.firstName || `${shortCompany} team`,
    country: ctx.countryName,
    dutyAdvantage: dutyPhrase,
    retailers: dossier?.keyRetailAccounts.slice(0, 2).join(" and ") || "",
    productCategories,
  };

  const senderName = extractSenderDisplayName(ctx.selectedBlocks);
  const variationAngle =
    ctx.variationAngle ?? pickNextPitchVariationAngle(ctx.previousPitch?.variationAngleId);
  const variationNonce = ctx.variationNonce || `${variationAngle.id}_${Date.now().toString(36)}`;

  const blockBlueprints = blocksForPrompt.map(
    (b) =>
      `  - blockId="${b.id}" (${b.category} · ${b.title}) KEY POINTS: ${resolvePitchBlockTokens(b.body, tokenCtx)}`
  );

  const prevLines: string[] = [];
  if (ctx.previousPitch) {
    if (ctx.previousPitch.subject) {
      prevLines.push(`  - Previous subject (DO NOT reuse): ${ctx.previousPitch.subject}`);
    }
    if (ctx.previousPitch.aiOpener) {
      prevLines.push(`  - Previous opener (DO NOT reuse): ${ctx.previousPitch.aiOpener}`);
    }
    const prevBlocks = ctx.previousPitch.blockParagraphs ?? {};
    for (const b of blocksForPrompt) {
      const prevText = prevBlocks[b.id]?.trim();
      if (prevText) {
        const leadWords = prevText.split(/\s+/).slice(0, 14).join(" ");
        prevLines.push(`  - Previous ${b.id} opening (use a DIFFERENT opening & structure): "${leadWords}..."`);
      }
    }
  }

  const modeRule = includeOemMode
    ? `OEM BLOCK IS ENABLED: You may mention OEM / Private Label inside the OEM block while keeping Carebeau distribution clear and separate.`
    : `STRICT OBM-ONLY MODE (CRITICAL): Our goal is selling our ready-to-sell brand Carebeau directly from our factory (no trading middlemen). Do NOT mention OEM, Private Label, or contract manufacturing anywhere in pitchEmailSubject, aiOpener, blockParagraphs, or whatsappOpener.`;

  const subjectExamples = includeOemMode
    ? `"Thai body & spa brand + private label for ${shortCompany}" or "Direct from Thailand: Carebeau & OEM for ${shortCompany}"`
    : `"Carebeau from Thailand for ${shortCompany}", "Direct Thai body & spa brand for ${shortCompany}", or "Quick intro: Carebeau (Thailand) x ${shortCompany}"`;

  return [
    `You are ${senderName}, Overseas Sales Manager at SB Interlab in Thailand, typing a real, plain-English Gmail message to a buyer or distributor.`,
    `Goal: Make it feel 100% written by a real human sales manager (NOT a marketing bot). Keep it warm, direct, and easy to skim in 20 seconds (40% practical buyer value: factory pricing, no middlemen, flexible starting MOQ, Form D ATIGA | 20% why we're reaching out to ${shortCompany} | 20% 40+ years, 300+ products, 40+ countries | 20% easy reply / samples / WhatsApp).`,
    `ACTIVE STYLE (${variationAngle.label} · seed=${variationNonce}): ${variationAngle.directive}`,
    ``,
    `TARGET COMPANY PROFILE:`,
    `- Company: ${ctx.companyName} (use "${shortCompany}" naturally in prose) | Market: ${ctx.countryName} (${ctx.countryCode})`,
    `- Role: ${ctx.entityRole} | Source: ${ctx.primarySource} | Verification: ${ctx.verificationStatus}`,
    `- Contact: ${ctx.bestContact ? `${ctx.bestContact.fullName} (${ctx.bestContact.jobTitle || "Leadership"})` : "Not yet identified"}`,
    `- Known Carried Brands: ${ctx.carriedBrands.length > 0 ? ctx.carriedBrands.join(", ") : "None listed"}`,
    `- Known Thai Suppliers: ${ctx.topSuppliers.length > 0 ? ctx.topSuppliers.join(", ") : "None listed"}`,
    `- Trade Signals: Shipments/FDA SKUs=${ctx.shipmentCount ?? "N/A"}, Avg Shipment USD=${ctx.avgValuedUsd ?? "N/A"}, Total B/L USD=${ctx.totalBlValueUsd && ctx.totalBlValueUsd > 0 ? ctx.totalBlValueUsd : "N/A"}`,
    `- Verified Research Context: ${ctx.researchSummary || "N/A"}`,
    ...dossierLines,
    `- Nearest Sea Port: ${portNote}`,
    `- Duty & Reg Advantage: ${dutyPhrase} | ${ctx.regSummary}`,
    `- Focus Product Lines (4-5 items): ${productCategories}`,
    `- Reference SB Interlab Catalog SKUs (pick ONLY non-competing Carebeau OBM SKUs for recommendedCarebeauSkus; DO NOT quote prices): ${ctx.sampleSkuLinesUsd.slice(0, 8).join(" ; ") || "Carebeau Body Massage Oil, Carebeau Spa Salt Scrub, Carebeau Goat Milk Shower Cream"}`,
    ...(ctx.preferredSkuName ? [`- Optional Selected SKU Context: ${ctx.preferredSkuName}`] : []),
    ``,
    `WRITING RULES (MANDATORY):`,
    `1. ${greetingRule}`,
    `2. ${modeRule}`,
    `3. STRICT SENDER NAME & FACT LOCK: Always introduce yourself as "${senderName}" (NEVER swap in another name or nickname). Keep every fact and number from the user's blocks intact.`,
    `4. HUMAN SUBJECT LINE: Short, natural subject naming ${shortCompany} (e.g., ${subjectExamples}). No hype or corporate fluff.`,
    `5. NO FALSE OVERLAP CLAIMS: ${ctx.positioning.avoidCannibalizingNote} Focus on ${productCategories} as a good addition alongside their current lineup. NEVER claim "without any product overlap".`,
    `6. AI OPENER (aiOpener): 1-2 short, natural sentences (18-32 words) starting with "I saw..." / "I noticed..." / "Since ${shortCompany}..." about their real retail presence in ${ctx.countryName} and why Carebeau could fit nicely. Do NOT start with a gerund ("Expanding...") and do NOT introduce ${senderName}/SB Interlab here.`,
    `7. NATURAL HUMAN PARAGRAPHS (blockParagraphs): Rewrite each block below in plain, conversational human English (1-2 short sentences per block, using contractions like I'm/we're/that's, starting with I/We/Because/If/Happy to — NEVER gerund openers or stiff corporate jargon). Keep 100% of the facts and exact sender name "${senderName}". ZERO unit price numbers and ZERO URLs inside body blocks (www.carebeau-enjoy.com stays in signature only):`,
    ...blockBlueprints,
    ...(prevLines.length > 0
      ? [
          `8. ANTI-REPEAT GUARD (MANDATORY): Write fresh sentences with different openings from the previous draft below:`,
          ...prevLines,
        ]
      : []),
    `9. WHATSAPP OPENER: Friendly, casual 2-line Day-2 WhatsApp message (25-45 words) from ${senderName} at SB Interlab Thailand to ${ctx.bestContact ? ctx.bestContact.firstName : shortCompany}, checking in on the email and offering a short list of Carebeau items, rough pricing, MOQs, or samples. Respect Rule 2 and ZERO numeric prices.`,
    `10. BILINGUAL OUTPUT (MANDATORY - EN + TH): Return ALL English fields (recommendedCategories, recommendedCarebeauSkus, pitchEmailSubject, aiOpener, blockParagraphs, whatsappOpener) in plain, human Gmail ENGLISH, AND ALSO return natural conversational THAI (like a real Thai Export Manager talking to a colleague) in pitchEmailSubjectTh, aiOpenerTh, blockParagraphsTh (same blockIds), and whatsappOpenerTh.`,
    ``,
    B2B_HUMANIZER_PROMPT_RULES,
  ].join("\n");
}

export interface GeneratedExportPitch {
  fitScore: number;
  profileSummary: string;
  positioningAngle: string;
  recommendedCategories: string[];
  recommendedCarebeauSkus: string[];
  pitchEmailSubject: string;
  pitchEmailSubjectTh: string;
  aiOpener: string;
  aiOpenerTh: string;
  blockParagraphs?: Record<string, string>;
  blockParagraphsTh?: Record<string, string>;
  pitchMessage: string;
  pitchMessageTh: string;
  whatsappOpener: string;
  whatsappOpenerTh: string;
  nextSteps: string[];
}

export function formatPitchGreeting(
  firstName: string | null,
  companyName: string,
  hasDirectBuyerEmail: boolean,
  language: "EN" | "TH" = "EN"
): string {
  if (language === "TH") {
    if (firstName) {
      return !hasDirectBuyerEmail
        ? `สวัสดีคุณ ${firstName} และทีมงาน ${companyName} ครับ`
        : `สวัสดีคุณ ${firstName} ครับ`;
    }
    return `สวัสดีทีมงาน ${companyName} ครับ`;
  }
  if (firstName) {
    return !hasDirectBuyerEmail
      ? `Hi ${firstName} and the ${companyName} team,`
      : `Hi ${firstName},`;
  }
  return `Hi ${companyName} team,`;
}

export function buildPitchGreeting(
  ctx: ExportPitchContext,
  language: "EN" | "TH" = "EN"
): string {
  return formatPitchGreeting(
    ctx.bestContact?.firstName ?? null,
    ctx.companyName,
    ctx.hasDirectBuyerEmail !== false,
    language
  );
}

export function buildDefaultPitchSubject(
  companyName: string,
  language: "EN" | "TH" = "EN"
): string {
  if (language === "TH") {
    return `โอกาสจัดจำหน่ายแบรนด์ความงามจากโรงงานไทยโดยตรงสำหรับ ${companyName}`;
  }
  return `Factory-Direct Thai Beauty Brand Opportunity for ${companyName}`;
}

export function buildDutyAdvantagePhraseTh(ftaDutyPct: number, regSummary: string): string {
  if (ftaDutyPct === 0) {
    return "สิทธิ Form D ภายใต้ ASEAN ATIGA ช่วยลดต้นทุนภาษีนำเข้าได้";
  }
  return `เอกสารส่งออกครบตามข้อกำหนด ${regSummary} (ISO 22716 GMP และ CICOT Halal)`;
}

export function buildFallbackExportPitch(
  ctx: ExportPitchContext,
  baseFitScore = 78,
  customBlocks?: readonly PitchParagraphBlock[]
): GeneratedExportPitch {
  const topCats = ctx.positioning.recommendedCategories.slice(0, 2);
  const shortCompany = shortenCompanyNameForProse(ctx.companyName);
  const greeting = buildPitchGreeting(ctx, "EN");
  const greetingTh = buildPitchGreeting(ctx, "TH");
  const retailers = ctx.partnerDossier?.keyRetailAccounts.slice(0, 2).join(" and ") || "";
  const productCategories = buildCuratedProductCategoriesPhrase(
    ctx.positioning,
    ctx.partnerDossier
  );
  const dutyAdvantage = buildDutyAdvantagePhrase(ctx.ftaDutyPct, ctx.regSummary);
  const dutyAdvantageTh = buildDutyAdvantagePhraseTh(ctx.ftaDutyPct, ctx.regSummary);

  const aiOpener = humanizeOutreachText(
    retailers
      ? `I saw ${shortCompany} works with ${retailers} in ${ctx.countryName}, so I wanted to reach out about adding our Thai body and spa care line alongside your current brands.`
      : `I saw ${shortCompany} distributes personal care brands in ${ctx.countryName}, so I wanted to reach out about adding our Thai body and spa care line to your range.`
  );
  const aiOpenerTh = retailers
    ? `เห็นว่าทาง ${shortCompany} ทำตลาดใน ${retailers} ที่ ${ctx.countryName} อยู่แล้ว เลยอยากทักมาแนะนำแบรนด์ดูแลผิวกายและสปาจากโรงงานไทย เผื่อเป็นอีกตัวเลือกเสริมพอร์ตครับ`
    : `เห็นว่าทาง ${shortCompany} จัดจำหน่ายสินค้าความงามใน ${ctx.countryName} อยู่แล้ว เลยอยากทักมาแนะนำแบรนด์ดูแลผิวกายและสปาจากโรงงานไทย เผื่อเป็นอีกตัวเลือกเสริมพอร์ตครับ`;

  const blocks = customBlocks && customBlocks.length > 0 ? customBlocks : DEFAULT_PITCH_BLOCKS;
  const hasDirectEmail = ctx.hasDirectBuyerEmail !== false;
  const activeBlockIds = getDefaultActiveBlockIds(blocks, hasDirectEmail);

  const pitchEmailSubject = buildDefaultPitchSubject(shortCompany, "EN");
  const pitchEmailSubjectTh = buildDefaultPitchSubject(shortCompany, "TH");
  const pitchMessage = assembleEmailFromBlocks({
    greeting,
    aiOpener,
    includeAiOpener: true,
    blocks,
    activeBlockIds,
    language: "EN",
    tokenContext: {
      companyName: shortCompany,
      contactName: ctx.bestContact?.firstName || `${shortCompany} team`,
      country: ctx.countryName,
      dutyAdvantage,
      retailers,
      productCategories,
    },
  });
  const pitchMessageTh = assembleEmailFromBlocks({
    greeting: greetingTh,
    aiOpener: aiOpenerTh,
    includeAiOpener: true,
    blocks,
    activeBlockIds,
    language: "TH",
    tokenContext: {
      companyName: shortCompany,
      contactName: ctx.bestContact?.firstName || `ทีมงาน ${shortCompany}`,
      country: ctx.countryName,
      dutyAdvantage: dutyAdvantageTh,
      retailers,
      productCategories,
    },
  });

  const senderName = extractSenderDisplayName(blocks);
  const whatsappOpener = [
    `${greeting} I'm ${senderName} from SB Interlab in Thailand, just checking in on my email about distributing Carebeau with ${shortCompany}.`,
    `Happy to send over a short Carebeau product list, rough factory prices, MOQ details, or samples whenever you have a minute.`,
  ].join("\n");
  const whatsappOpenerTh = [
    `${greetingTh} ผม${senderName === "Jakkaphan" ? "จักรพันธ์" : senderName} จาก SB Interlab ที่ไทยครับ ทักมาตามอีเมลที่ส่งไปเรื่องแบรนด์ Carebeau สำหรับ ${shortCompany}`,
    `ถ้าสะดวกผมส่งรายการสินค้า ราคาโรงงานเบื้องต้น MOQ หรือตัวอย่างสินค้าให้ลองดูได้เลยนะครับ`,
  ].join("\n");

  const preferredHeroSkus =
    ctx.partnerDossier && ctx.partnerDossier.recommendedHeroSkus.length > 0
      ? ctx.partnerDossier.recommendedHeroSkus
          .filter((s) => !/\b(oem|odm|custom)\b/i.test(s))
          .slice(0, 3)
      : ctx.sampleSkuLinesUsd
          .slice(0, 3)
          .map((s) => s.replace(/\s*\([^)]*\$\d[^)]*\)/g, "").trim());

  return humanizeGeneratedPitch({
    fitScore: Math.max(40, Math.min(98, baseFitScore)),
    profileSummary: `${ctx.companyName} (${ctx.countryName}) - ${ctx.entityRole.replace(/_/g, " ").toLowerCase()} active via ${ctx.primarySource}${ctx.carriedBrands.length > 0 ? `, carrying ${ctx.carriedBrands.slice(0, 3).join(", ")}` : ""}.`,
    positioningAngle: ctx.positioning.avoidCannibalizingNote,
    recommendedCategories: topCats.map((c) => `${c.label}: ${c.highlights}`),
    recommendedCarebeauSkus: preferredHeroSkus,
    pitchEmailSubject,
    pitchEmailSubjectTh,
    aiOpener,
    aiOpenerTh,
    pitchMessage,
    pitchMessageTh,
    whatsappOpener,
    whatsappOpenerTh,
    nextSteps: [
      ctx.bestContact?.email
        ? `Send commercial email to ${ctx.bestContact.fullName} (${ctx.bestContact.email}) with tailored 4-6 SKU selection`
        : "Route via general inbox to Business Development / Brand Sourcing Manager",
      `Prepare 1-2 page Product Opportunity Sheet (photos, sizes, MOQ, EXW) for ${ctx.companyName}`,
      `Follow up via WhatsApp / Viber after 2 business days and track replies on /plan`,
    ],
  });
}
