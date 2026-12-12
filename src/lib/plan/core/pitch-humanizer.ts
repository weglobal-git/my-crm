/**
 * Deterministic B2B Export Outreach Humanizer (`src/lib/plan/core/pitch-humanizer.ts`).
 * Pure TypeScript module (zero `server-only` imports) implementing the workspace
 * `.agents/skills/b2b-humanizer/SKILL.md` rules (Wikipedia Signs of AI Writing +
 * SB Interlab no-price / one-stop skincare & hair care / sample-offer standards).
 */

export const B2B_HUMANIZER_PROMPT_RULES = [
  "HUMAN VOICE & ANTI-AI WRITING RULES (STRICT - SOUND LIKE A REAL PERSON TYPING ON GMAIL, NOT AN AI BOT):",
  "- Write short, plain, conversational B2B sentences using normal contractions (I'm, we're, we've, I'd, that's) and everyday verbs (make, sell, send, work with, keep, help).",
  "- BAN AI GERUND OPENERS & -ING TAILS: NEVER start a paragraph with 'Expanding your...', 'Sourcing directly...', 'Connecting via...', 'Partnering with...', or 'Working directly...'. NEVER attach participial tails like ', opening new sales channels', ', focusing initially on', ', creating a strong foundation', ', helping improve', or ', backed by'. Use plain 'I / We / Because / If' subjects and split long clauses into 2 simple sentences.",
  "- BAN ROBOTIC CORPORATE PHRASES (HARD BAN): NEVER use 'operate as', 'we seek', 'streamlines communication', 'optimize', 'curated', 'secures competitive', 'indicative commercial terms', 'volume requirements', 'physical product samples', 'operational experience', 'portfolio exceeding', 'active distribution', 'backed by', 'Please direct me to the colleague', 'I can gladly share', 'continued portfolio expansion', 'landed-cost competitiveness', 'established presence', 'solid foundation', 'facilitate', 'utilize', 'seamless', 'robust', 'leverage', 'high-margin', 'game-changer', 'synergy', 'elevate', 'unlock', 'testament', 'manufacturing excellence', 'exceptional margins', 'May I drop', 'without any product overlap', 'I noticed your strong market footprint', or 'I hope this email finds you well'.",
  "- BAN PASSIVE VOICE: Write 'We also handle the paperwork for local registration' instead of 'Complete documentation is provided'. Write 'Feel free to message me on WhatsApp if that's easier' instead of 'Connecting via WhatsApp is also an option if that streamlines communication'.",
  "- USE SHORT COMPANY NAME IN PROSE: In body paragraphs, write the natural short brand/company name (e.g., 'Lifestrong') instead of repeating full legal suffixes ('Lifestrong Marketing Inc.') in every sentence.",
  "- ZERO EM DASHES (—) OR EN DASHES (–). Use plain commas and periods.",
  "- ZERO UNIT PRICE NUMBERS (CRITICAL): NEVER quote numeric prices ($0.93, $2.75, ฿, THB) on Day-0. Talk simply about factory pricing, flexible starting MOQs, and offering prices, MOQ details, and samples if they want to take a look.",
  "- ATIGA ACCURACY: Mention Form D under ASEAN ATIGA to help keep import duty low (never guarantee 0% on every HS code).",
  "- ZERO GIMMICKY CTAs: NEVER write 'Reply \"CATALOG\"', 'no call needed', or '1-page Export Partner Kit'.",
  "- NATURAL THAI VOICE (FOR *Th FIELDS): Translate into natural business Thai the way a real Thai Export Manager talks (e.g., 'ราคาโรงงานโดยตรง', 'MOQ เริ่มต้นยืดหยุ่น', 'ส่งตัวอย่างให้ลองเทสต์', 'คุยผ่าน WhatsApp หรือ Viber ถ้าสะดวกกว่า'). NEVER use stiff literal translations like 'ราคาสกุลโรงงาน', 'ปริมาณการสั่งซื้อขั้นต่ำ', 'การซื้อกิจการแบรนด์', 'เชื่อมต่อผ่านช่องทาง', or 'ปรับปรุงความสามารถในการแข่งขันด้านต้นทุนการนำเข้า'.",
  "- CONTRAST EXAMPLE:",
  "  BAD (AI): 'Sourcing directly from our factory secures competitive pricing and preferential import duty opportunities under ASEAN ATIGA Form D to optimize your landed costs. Complete documentation is provided for local product registration.'",
  "  GOOD (Human): 'Buying straight from our factory means factory pricing, flexible starting MOQs, and Form D under ASEAN ATIGA to help keep import duty low. We also prepare the documents you need for local FDA registration.'",
  "  BAD (AI): 'Connecting via WhatsApp is also an option if that streamlines communication.'",
  "  GOOD (Human): 'Feel free to message me on WhatsApp too if that's easier for you.'",
].join("\n");

const AI_PHRASE_REPLACEMENTS: ReadonlyArray<[RegExp, string]> = [
  [/\bI noticed ([A-Z][^.,\n]{1,60})['’]s strong market footprint\b/gi, "I saw $1's strong retail presence"],
  [/\bNoticed your strong distribution footprint\b/gi, "I saw your strong retail presence"],
  [/\bTo complement your current lineup without overlap,?\s*/gi, "To add a complementary Thai line to your range, "],
  [/\bwithout\s+(?:any\s+)?(?:product\s+)?overlap(?:ping)?\b/gi, "alongside your current brands"],
  [/\bWho is the decision maker\??/gi, "If someone else on your team handles new brands or sourcing, could you point me their way?"],
  [/\bPlease direct me to the colleague managing\b/gi, "If someone else on your team handles"],
  [/\bwe are here to support your growth\.?/gi, ""],
  [/\bif that streamlines communication\b/gi, "if that's easier for you"],
  [/\bstreamlin(?:e|es|ing)\s+communication\b/gi, "make things easier"],
  [/\bConnecting via (WhatsApp) is also an option\b/gi, "Feel free to message me on $1 too"],
  [/\bWe operate as a direct\b/gi, "We're a direct"],
  [/\boperate as a\b/gi, "work as a"],
  [/\bWe seek a qualified distributor\b/gi, "We're looking for a distributor"],
  [/\bWe seek\b/gi, "We're looking for"],
  [/\bI can gladly share\b/gi, "Happy to send over"],
  [/\bphysical product samples\b/gi, "samples"],
  [/\bphysical samples\b/gi, "samples"],
  [/\bindicative commercial terms\b/gi, "rough pricing"],
  [/\bvolume requirements\b/gi, "MOQ details"],
  [/\boperational experience\b/gi, "experience"],
  [/\bcurated\s+/gi, ""],
  [/\bto optimize your landed costs\b/gi, "to help keep your import costs low"],
  [/\boptimize\b/gi, "improve"],
  [/\bComplete documentation is provided\b/gi, "We also prepare the full documents"],
  [/\bbacked by over\b/gi, "with over"],
  [/\bhigh-margin\s+/gi, ""],
  [/\bmanufacturing excellence\b/gi, "direct factory production"],
  [/\bexceptional margins\b/gi, "healthy retail margins"],
  [/\bseamless(?:ly)?\b/gi, "smooth"],
  [/\brobust\b/gi, "reliable"],
  [/\bleveraging\b/gi, "using"],
  [/\bleverage\b/gi, "use"],
  [/\bfacilitate\b/gi, "help with"],
  [/\butilize\b/gi, "use"],
  [/\bgame[- ]?changer\b/gi, "good addition"],
  [/\bMay I drop our 1-page[^?\n]*\?/gi, "Happy to send over a short list of items, rough prices, MOQs, and samples if you'd like to take a look."],
  [/\bReply\s+"?CATALOG"?[^\n.]*[.!]?/gi, "Happy to send over a short list of Carebeau items, rough prices, MOQs, and samples if your team wants to try them."],
  [/\s*[—–-]+\s*no call needed\.?/gi, "."],
  [/\b(?:USD\s+)?FOB\s+price\s+list\b/gi, "rough pricing and MOQ details"],
  [/\b1-page\s+(?:USD\s+)?(?:FOB\s+)?Export\s+Partner\s+Kit\b/gi, "short Carebeau product list"],
  [/\bExport\s+Partner\s+Kit\b/gi, "short Carebeau product list"],
];

/**
 * Strips any accidentally leaked unit prices, FOB dollar ranges, or Baht symbols
 * from cold outreach text so SB Interlab never exposes pricing on Day-0 contact.
 */
export function stripPriceMentionsFromOutreach(text: string): string {
  if (!text) return "";
  return text
    .replace(
      /(?:competitive\s+)?(?:usd\s+)?fob\s+(?:pricing|prices?|range)\s+(?:ranging\s+from\s+|from\s+)?~?\$\d[\d.,]*(?:\s*(?:-|–|—|to)\s*~?\$\d[\d.,]*)?(?:\s*\/\s*unit)?/gi,
      "factory-direct export supply"
    )
    .replace(
      /~?\$\d[\d.,]*(?:\s*(?:-|–|—|to)\s*~?\$\d[\d.,]*)?(?:\s*\/\s*unit)?(?:\s*(?:USD|FOB(?:\s+Thailand)?))?/gi,
      ""
    )
    .replace(/฿\s*[\d,.]+(?:\s*(?:-|–|—|to)\s*฿?\s*[\d,.]+)?/g, "")
    .replace(/\bTHB\s*[\d,.]+/gi, "")
    .replace(/\bUSD\s+FOB\b/gi, "export")
    .replace(/&\s*product\s+catalog/gi, "and our product catalog");
}

/**
 * Deterministically cleans AI writing tells (em dashes, buzzwords, leaked prices,
 * awkward spacing) while keeping natural paragraph breaks intact.
 */
export function humanizeOutreachText(text: string): string {
  if (!text) return "";
  let out = stripPriceMentionsFromOutreach(text);

  for (const [pattern, replacement] of AI_PHRASE_REPLACEMENTS) {
    out = out.replace(pattern, replacement);
  }

  // Replace em dashes and en dashes with natural punctuation (preserve URLs cleanly)
  out = out
    .replace(/\s*[—–]\s*/g, ", ")
    .replace(/,\s*,+/g, ",")
    .replace(/\.\s*,/g, ".")
    .replace(/\(\s*,\s*/g, "(")
    .replace(/\s+([.,!?])/g, "$1");

  // Clean horizontal whitespace per line while preserving paragraph structure
  return out
    .split("\n")
    .map((line) => line.replace(/[ \t]{2,}/g, " ").trimEnd())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function humanizeGeneratedPitch<
  T extends {
    pitchEmailSubject: string;
    pitchMessage: string;
    whatsappOpener: string;
  },
>(pitch: T): T {
  return {
    ...pitch,
    pitchEmailSubject: humanizeOutreachText(pitch.pitchEmailSubject)
      .replace(/\s+/g, " ")
      .trim(),
    pitchMessage: humanizeOutreachText(pitch.pitchMessage),
    whatsappOpener: humanizeOutreachText(pitch.whatsappOpener),
  };
}

/**
 * Pure audit helper that flags remaining AI tells or leaked price disclosures.
 */
export function detectAiWritingTells(text: string): string[] {
  const tells: string[] = [];
  if (/[—–]/.test(text)) tells.push("EM_OR_EN_DASH");
  if (/\$\d|฿|\bTHB\b|\bFOB\s+price/i.test(text)) tells.push("PRICE_DISCLOSURE");
  if (/reply\s+"?catalog"?/i.test(text)) tells.push("ROBOTIC_REPLY_CATALOG_CTA");
  if (
    /\b(strong market footprint|high-margin|seamless|robust|game-changer|manufacturing excellence|exceptional margins|streamlines communication|operate as|we seek|indicative commercial terms|operational experience|I can gladly share)\b/i.test(
      text
    )
  ) {
    tells.push("AI_BUZZWORD");
  }
  return tells;
}
