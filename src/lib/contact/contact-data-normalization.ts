import { findCountry } from "@/lib/data/countries";

/**
 * Pure, deterministic contact data normalization & WhatsApp/Gmail hygiene helpers.
 * Zero `server-only` or Prisma imports so server actions, AI channel bindings,
 * cleanup scripts, and unit tests share one authoritative contract.
 */

const ZERO_WIDTH_REGEX = /[\u200B-\u200D\uFEFF\u00AD]/g;

const SPREADSHEET_ERROR_REGEX = /^#(?:ERROR!|REF!|NAME\?|VALUE!|N\/A|DIV\/0!|NUM!)$/i;

const EMAIL_TOKEN_REGEX = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi;

const STRICT_EMAIL_REGEX = /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i;

/**
 * Common Cyrillic lookalike characters that occasionally leak into copy-pasted
 * email addresses (e.g. Russian Cyrillic `с` U+0441 in `сirrus3@yandex.ru`).
 */
const CYRILLIC_TO_LATIN_EMAIL_MAP: Record<string, string> = {
  "\u0430": "a", // а
  "\u0435": "e", // е
  "\u043E": "o", // о
  "\u0440": "p", // р
  "\u0441": "c", // с
  "\u0445": "x", // х
  "\u0443": "y", // у
  "\u0410": "A", // А
  "\u0415": "E", // Е
  "\u041E": "O", // О
  "\u0420": "P", // Р
  "\u0421": "C", // С
  "\u0425": "X", // Х
};

/**
 * Valid total E.164 digit-length bounds `[min, max]` (including country dial code)
 * used ONLY to safely prepend `+` when a foreign number already begins with its
 * exact country dial code. Strict bounds prevent misclassifying local numbers
 * (e.g. a 10-digit Indian mobile starting with `91` is NOT `+91` + 8 digits).
 */
const E164_LENGTH_BY_DIAL_DIGITS: Record<string, readonly [number, number]> = {
  "1": [11, 11],
  "7": [11, 11],
  "27": [11, 11],
  "31": [11, 11],
  "32": [10, 11],
  "33": [11, 11],
  "34": [11, 11],
  "39": [11, 12],
  "41": [11, 11],
  "43": [11, 13],
  "44": [12, 12],
  "45": [10, 10],
  "46": [11, 11],
  "47": [10, 10],
  "48": [11, 11],
  "49": [11, 13],
  "60": [11, 12],
  "61": [11, 11],
  "62": [11, 13],
  "63": [12, 12],
  "64": [10, 11],
  "65": [10, 10],
  "66": [10, 11],
  "81": [12, 12],
  "82": [11, 12],
  "84": [11, 11],
  "86": [12, 13],
  "91": [12, 12],
  "92": [12, 12],
  "94": [11, 11],
  "95": [10, 12],
  "98": [12, 12],
  "225": [13, 13],
  "233": [12, 12],
  "234": [13, 13],
  "243": [12, 12],
  "254": [12, 12],
  "380": [12, 12],
  "421": [12, 12],
  "852": [11, 11],
  "855": [11, 12],
  "856": [12, 13],
  "880": [13, 13],
  "886": [11, 12],
  "960": [10, 10],
  "964": [13, 13],
  "966": [12, 12],
  "971": [12, 12],
  "972": [12, 12],
  "973": [11, 11],
  "974": [11, 11],
  "975": [11, 11],
};

export function stripZeroWidthAndTrim(raw: string | null | undefined): string {
  if (!raw) return "";
  return raw.replace(ZERO_WIDTH_REGEX, "").trim();
}

export function isSpreadsheetErrorValue(raw: string | null | undefined): boolean {
  const cleaned = stripZeroWidthAndTrim(raw);
  if (!cleaned) return false;
  return SPREADSHEET_ERROR_REGEX.test(cleaned);
}

export function normalizeEmailHomoglyphs(raw: string): string {
  if (!raw.includes("@")) return raw;
  return raw.replace(/[\u0410-\u044F]/g, (ch) => CYRILLIC_TO_LATIN_EMAIL_MAP[ch] ?? ch);
}

export function isValidEmailAddress(raw: string | null | undefined): boolean {
  const cleaned = stripZeroWidthAndTrim(raw);
  return Boolean(cleaned && STRICT_EMAIL_REGEX.test(cleaned));
}

/**
 * Extracts, cleans, lowercases, and deduplicates valid email addresses from one or more
 * raw field values (handles newline/comma/semicolon-separated emails and label prefixes
 * such as `อีเมล์: info@example.com` or `: a@b.com`).
 */
export function extractCleanEmails(
  rawValues: ReadonlyArray<string | null | undefined>,
  options?: { fixHomoglyphs?: boolean }
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const fixHomoglyphs = options?.fixHomoglyphs ?? false;

  for (const value of rawValues) {
    let text = stripZeroWidthAndTrim(value);
    if (!text || isSpreadsheetErrorValue(text)) continue;
    if (fixHomoglyphs) {
      text = normalizeEmailHomoglyphs(text);
    }
    const matches = text.match(EMAIL_TOKEN_REGEX);
    if (!matches) continue;
    for (const match of matches) {
      const lower = match.trim().toLowerCase();
      if (lower && STRICT_EMAIL_REGEX.test(lower) && !seen.has(lower)) {
        seen.add(lower);
        out.push(lower);
      }
    }
  }
  return out;
}

/**
 * Resolves the numeric country dial code (digits only, e.g. `"966"` for Saudi Arabia).
 */
export function getCountryDialDigits(country: string | null | undefined): string | null {
  if (!country) return null;
  const matched = findCountry(country);
  if (!matched?.dialCode) return null;
  const digits = matched.dialCode.replace(/\D/g, "");
  return digits || null;
}

function isThailandCountry(country: string | null | undefined): boolean {
  if (!country || !country.trim()) return false;
  return getCountryDialDigits(country) === "66";
}

/**
 * Normalizes a single phone token safely for CRM storage without guessing ambiguous local numbers:
 * - Converts `(+86)180...` or `+(669)2517...` to `+86 180...` / `+6692517...`
 * - Converts `00<cc>...` international dialing prefix to `+<cc>...`
 * - Strips leading label noise (`Tel:`, `โทร.`, `Mobile:`, `Office:`, etc.) and trailing slashes/commas
 * - Fixes Thai 9-digit mobile numbers missing leading `0` (e.g. `656598355` -> `0656598355`) when country is Thailand
 * - Prepends `+` ONLY when digits already begin with the Account's exact country dial code and satisfy
 *   that country's E.164 length bounds (e.g. Saudi Arabia `966568315000` -> `+966568315000`).
 */
export function normalizeSinglePhoneForStorage(
  raw: string,
  country?: string | null
): string {
  let s = stripZeroWidthAndTrim(raw);
  if (!s || isSpreadsheetErrorValue(s)) return "";

  // Preserve internal office extensions intact (e.g. "02-548-1699 ต่อ 752", "Ext 118")
  if (/^ext\.?\s*\d+$/i.test(s)) return s;
  if (/^\d[\d\s-]+\s*(?:ต่อ|ext\.?)\s*\d+$/i.test(s)) return s.replace(/\s+/g, " ");

  // Strip common leading/trailing phone labels and trailing separators
  s = s
    .replace(/^(?:tel\.?|telephone|mobile|mob\.?|office|phone|fax|line|whatsapp|whatapp|โทร\.?|เบอร์โทร\.?)\s*[:.]?\s*/gi, "")
    .replace(/^[TF]\s+(?=\+|\d)/, "")
    .replace(/\s*\((?:office|mobile|tel\/line|line\/viber|whatapp|whatsapp)\)\s*$/gi, "")
    .replace(/[.,;:/\\|\s]+$/, "")
    .trim();

  if (!s) return "";

  // Normalize parenthesized international plus: "(+86)180..." -> "+86 180...", "+(669)2517..." -> "+6692517..."
  s = s.replace(/^\(\s*\+(\d{1,3})\s*\)\s*/, "+$1 ");
  s = s.replace(/^\+\((\d{2,4})\)/, "+$1");
  // Normalize Thai "(66) 2-..." or "(662) 682-..." -> "+66 2-..." / "+662 682-..."
  s = s.replace(/^\(66(\d?)\)\s*/, (_, sub: string) => (sub ? `+66${sub} ` : "+66 "));
  // Normalize "+ 91-" -> "+91-"
  s = s.replace(/^\+\s+(\d)/, "+$1");

  // Fix doubled leading '00' on Thai 10-digit mobiles (e.g. "00646535946" -> "0646535946")
  if (isThailandCountry(country) && /^00[689]\d{8}$/.test(s)) {
    return `0${s.slice(2)}`;
  }

  // Convert 00<cc>... international prefix (e.g. 00393516220032 -> +393516220032, 0086-574-... -> +86-574-...)
  if (/^00[1-9]/.test(s)) {
    const digitsAfter00 = s.slice(2).replace(/\D/g, "");
    if (digitsAfter00.length >= 10 && digitsAfter00.length <= 15) {
      s = `+${s.slice(2).trim()}`;
    }
  }

  // Collapse excess internal whitespace
  s = s.replace(/\s+/g, " ").trim();

  // If already starts with '+', keep clean formatting (fix "+66(0)88..." -> "+6688...")
  if (s.startsWith("+")) {
    return s.replace(/^(\+\d{1,3})\s*\(0\)\s*/, "$1");
  }

  const digits = s.replace(/\D/g, "");

  // Thai 9-digit mobile stripped of leading 0 by Excel (e.g. 656598355 -> 0656598355)
  if (isThailandCountry(country) && /^[689]\d{8}$/.test(digits) && digits === s) {
    return `0${digits}`;
  }

  // Foreign/Thai number already carrying exact country dial code without '+'
  const countryDial = getCountryDialDigits(country);
  if (countryDial && digits.startsWith(countryDial)) {
    const bounds = E164_LENGTH_BY_DIAL_DIGITS[countryDial];
    if (bounds && digits.length >= bounds[0] && digits.length <= bounds[1]) {
      return `+${s}`;
    }
  }

  // Also catch explicit `66...` Thai international numbers missing `+` on Thailand accounts
  if (isThailandCountry(country) && /^66[2689]\d{7,8}$/.test(digits) && digits === s) {
    return `+${digits}`;
  }

  return s;
}

/**
 * Splits a multi-phone or note-stuffed phone string into clean individual phone entries,
 * returning `preservedNote` whenever human context (contact names, labels like Fax/Line/คุณมุก)
 * was stripped so zero operational knowledge is ever lost.
 */
export function extractPhonesFromRawField(
  raw: string | null | undefined,
  country?: string | null
): {
  phones: string[];
  preservedNote: string | null;
  changed: boolean;
} {
  const cleanedRaw = stripZeroWidthAndTrim(raw);
  if (!cleanedRaw) {
    return { phones: [], preservedNote: null, changed: false };
  }

  // Never destroy spreadsheet error placeholders or pure non-phone identifiers like WeChat
  if (isSpreadsheetErrorValue(cleanedRaw) || /^wechat\s*:/i.test(cleanedRaw)) {
    return { phones: [cleanedRaw], preservedNote: null, changed: false };
  }

  // Keep pure single office extensions (Friday "02-548-1699 ต่อ 752", SB "Ext 118") untouched
  if (
    /^ext\.?\s*\d+$/i.test(cleanedRaw) ||
    /^\d[\d\s-]+\s*(?:ต่อ|ext\.?)\s*\d+$/i.test(cleanedRaw)
  ) {
    const normalized = normalizeSinglePhoneForStorage(cleanedRaw, country);
    return { phones: [normalized], preservedNote: null, changed: normalized !== cleanedRaw };
  }

  // Keep compact comma-extension shorthand like "(095)681806,681867, 681883,682945-6" untouched
  // (short 6-digit suffixes share an area code and shouldn't be split into broken fragments)
  const hasMultipleDelimiters = /[\n,\/|]/.test(cleanedRaw);
  const hasEmbeddedSecondPlus = /\d\s+\+\s*\d/.test(cleanedRaw);
  const hasFaxOrMobileInline = /\b(?:fax|mobile)\s*:/i.test(cleanedRaw) && /\b(?:tel|telephone)\s*:/i.test(cleanedRaw);
  const hasDoubleParenLocal = /\(\d{3,4}\)[\d-]+\s+\(\d{3,4}\)[\d-]+/.test(cleanedRaw);

  let segments: string[];
  if (hasMultipleDelimiters) {
    segments = cleanedRaw.split(/[\n,\/|]+/);
  } else if (hasEmbeddedSecondPlus) {
    segments = cleanedRaw.split(/(?<=\d)\s+(?=\+\s*\d)/);
  } else if (hasFaxOrMobileInline) {
    segments = cleanedRaw.split(/(?=\b(?:fax|mobile)\s*:)/i);
  } else if (hasDoubleParenLocal) {
    segments = cleanedRaw.split(/(?<=\d)\s+(?=\(\d{3,4}\))/);
  } else {
    segments = [cleanedRaw];
  }

  // Further split any segment that contains inline "Tel: ... Fax: ..."
  const expandedSegments: string[] = [];
  for (const seg of segments) {
    if (/\b(?:fax|mobile)\s*:/i.test(seg) && /\b(?:tel|telephone)\s*:/i.test(seg)) {
      expandedSegments.push(...seg.split(/(?=\b(?:fax|mobile)\s*:)/i));
    } else {
      expandedSegments.push(seg);
    }
  }

  const extracted: string[] = [];
  const seenDigits = new Set<string>();
  let hadMeaningfulHumanText = false;

  for (const rawSeg of expandedSegments) {
    const seg = rawSeg.trim();
    if (!seg) continue;

    // Detect meaningful human annotations (Thai names/labels other than plain "โทร.", parenthesized names, Fax/Line/Viber)
    const segWithoutGenericPrefix = seg
      .replace(/^(?:tel\.?|telephone|mobile|mob\.?|office|phone|โทร\.?)\s*[:.]?\s*/gi, "")
      .trim();
    if (
      /[ก-๙]/.test(segWithoutGenericPrefix) ||
      /\b(?:fax|line|viber|whatapp|whatsapp|ext\.?)\b/i.test(segWithoutGenericPrefix) ||
      /\([a-zA-Zก-๙][^)]*\)/.test(segWithoutGenericPrefix)
    ) {
      hadMeaningfulHumanText = true;
    }

    // If segment has a person's name/label before or after the number, extract the phone token(s)
    const tokenMatches =
      /[ก-๙a-zA-Z]/.test(segWithoutGenericPrefix)
        ? seg.match(/(?:\(\s*\+\d{1,3}\s*\)|\+\(\d{2,4}\)|\+\s*\d{1,3}|\(\d{2,4}\)|\d)[\d\s().-]{6,22}\d/g)
        : [seg];

    if (!tokenMatches || tokenMatches.length === 0) continue;

    for (const candidate of tokenMatches) {
      // Preserve single clean range like "02-3188275-80" by keeping first full number if too short suffix
      const normalized = normalizeSinglePhoneForStorage(candidate, country);
      const digits = normalized.replace(/\D/g, "");
      if (digits.length < 7 || digits.length > 15) continue;
      if (seenDigits.has(digits)) continue;
      seenDigits.add(digits);
      extracted.push(normalized);
    }
  }

  // Safety fallback: if splitting lost real phone digits (e.g. Memi shorthand "(095)681806,681867,..."),
  // never silently drop digits — keep raw intact.
  if (extracted.length === 0) {
    return { phones: [cleanedRaw], preservedNote: null, changed: false };
  }
  const droppedShortNumericSegments = expandedSegments.filter((seg) => {
    const t = seg.trim();
    const d = t.replace(/\D/g, "");
    return d.length >= 4 && d.length <= 6 && !/^(?:ext\.?|ต่อ)\s*\d+$/i.test(t);
  });
  if (droppedShortNumericSegments.length > 0) {
    return { phones: [cleanedRaw], preservedNote: null, changed: false };
  }

  const changed =
    extracted.length !== 1 || extracted[0] !== cleanedRaw;
  const preservedNote =
    changed && hadMeaningfulHumanText
      ? `[Phone Details]: ${cleanedRaw.replace(/\s*\r?\n\s*/g, " / ")}`
      : null;

  return { phones: extracted, preservedNote, changed };
}

/**
 * Normalizes a phone string into E.164 format (`+<country><subscriber>`) for WhatsApp Coexistence
 * bindings and webhook matching. Country-aware so foreign `0...` numbers (e.g. UK `07592789864`,
 * UAE `0504474077`) are NEVER silently converted to Thailand `+66`.
 */
export function normalizeWhatsAppPhoneForCountry(
  raw: string,
  country?: string | null
): string {
  const storageClean = normalizeSinglePhoneForStorage(raw, country);
  if (!storageClean) return "";

  // Strip formatting characters except leading '+'
  const compact = storageClean.replace(/[\s().-]+/g, "");
  if (!compact) return "";

  if (compact.startsWith("+")) {
    const digits = compact.slice(1).replace(/\D/g, "");
    return digits.length >= 8 && digits.length <= 15 ? `+${digits}` : "";
  }

  const digits = compact.replace(/\D/g, "");
  if (digits.length < 8) return "";

  // 00<cc>... international dialing prefix
  if (digits.startsWith("00") && digits.length >= 10 && digits.length <= 17) {
    return `+${digits.slice(2)}`;
  }

  const countryDial = getCountryDialDigits(country);

  // Already starts with account's exact country dial code (e.g. Saudi Arabia 966568315000)
  if (countryDial && digits.startsWith(countryDial)) {
    const bounds = E164_LENGTH_BY_DIAL_DIGITS[countryDial];
    if (bounds && digits.length >= bounds[0] && digits.length <= bounds[1]) {
      return `+${digits}`;
    }
  }

  // Leading '0' local subscriber number -> use Account's country dial code (defaults to +66 ONLY if Thailand or unknown)
  if (digits.startsWith("0") && digits.length >= 9) {
    const dial = countryDial || "66";
    // Italy keeps leading 0 on landlines, mobiles start with 3; most countries strip trunk 0
    return `+${dial}${digits.slice(1)}`;
  }

  // Thai 9-digit mobile without leading 0
  if ((!countryDial || countryDial === "66") && /^[689]\d{8}$/.test(digits)) {
    return `+66${digits}`;
  }

  // Fallback for US/Canada 10-digit local numbers when country is US/CA
  if (countryDial === "1" && digits.length === 10) {
    return `+1${digits}`;
  }

  // Return clean digits only if unresolvable (caller checks startsWith('+'))
  return digits;
}

/**
 * Keeps legacy scalar (`email`/`phone`) and modern array (`emails[]`/`phones[]`)
 * strictly synchronized without dropping existing clean values.
 */
export function syncScalarAndArray(
  scalar: string | null | undefined,
  array: ReadonlyArray<string | null | undefined> | null | undefined
): { primary: string | null; list: string[] } {
  const seen = new Set<string>();
  const list: string[] = [];

  const pushUnique = (val: string | null | undefined) => {
    const cleaned = stripZeroWidthAndTrim(val);
    if (!cleaned) return;
    const key = cleaned.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      list.push(cleaned);
    }
  };

  if (Array.isArray(array) && array.length > 0) {
    for (const item of array) pushUnique(item);
    pushUnique(scalar);
  } else {
    pushUnique(scalar);
  }

  return {
    primary: list[0] ?? null,
    list,
  };
}
