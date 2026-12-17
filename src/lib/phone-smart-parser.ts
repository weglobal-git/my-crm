import {
  AsYouType,
  parsePhoneNumberFromString,
  type CountryCode,
  type PhoneNumber,
} from "libphonenumber-js/max";
import {
  COUNTRIES,
  DEFAULT_COUNTRY,
  findCountry,
  findCountryByDialCode,
  type CountryData,
} from "@/lib/data/countries";

export interface SmartPhoneResolution {
  country: CountryData;
  nationalNumber: string;
  formattedValue: string;
  e164: string | null;
  isValid: boolean;
  autoDetectedCountry: boolean;
}

const SORTED_COUNTRIES_BY_DIAL_LEN: CountryData[] = [...COUNTRIES].sort(
  (a, b) => b.dialCode.length - a.dialCode.length
);

const COUNTRY_BY_CODE = new Map<string, CountryData>(
  COUNTRIES.map((c) => [c.code.toUpperCase(), c])
);

const MULTI_PHONE_DELIMITER_RE = /[,;\n\r|]|\s*\/\s*|\s+(?:and|or|และ|หรือ)\s+/i;

// Closed-numbering-plan countries where leading '0' is part of the international subscriber number
const KEEP_LEADING_ZERO_ISO = new Set(["IT", "SM", "VA", "CI", "GA", "GN", "CG"]);

/**
 * Strips invisible Unicode bidi/zero-width marks (WhatsApp/iOS copy-paste),
 * URI prefixes (`tel:`), label prefixes (`Mob:`, `WA:`), redundant `(0)` trunk markers,
 * and converts ITU-T `00` international exit codes to `+`.
 */
export function sanitizePhoneRawInput(raw: string): {
  cleaned: string;
  hasExplicitIntlPrefix: boolean;
  hasSingleLeadingZero: boolean;
  digitsOnly: string;
} {
  let text = (raw || "")
    // Strip invisible Unicode formatting & bidi control chars from WhatsApp / iOS / PDFs
    .replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, "")
    .trim();

  // Strip common URI / contact label prefixes
  text = text.replace(/^(?:tel|phone|mobile|mob|whatsapp|wa|call|fax)\s*:\s*/i, "").trim();

  // Remove redundant "(0)" trunk prefix after country code, e.g. "+44 (0) 7911..." or "95 (0)9..."
  text = text.replace(/\(\s*0\s*\)/g, " ");

  // Convert fullwidth plus/digits if pasted from Asian keyboards
  text = text
    .replace(/\uFF0B/g, "+")
    .replace(/[\uFF10-\uFF19]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0));

  const rawTrimmed = text.trim();
  const digitsOnly = rawTrimmed.replace(/\D/g, "");

  // ITU-T E.164 international exit prefix "00" (e.g. "0095 9 96161 1313", "0066 81 234 5678")
  if (!rawTrimmed.startsWith("+") && /^00[1-9]\d{7,14}$/.test(digitsOnly)) {
    const intlDigits = digitsOnly.slice(2);
    return {
      cleaned: `+${intlDigits}`,
      hasExplicitIntlPrefix: true,
      hasSingleLeadingZero: false,
      digitsOnly: intlDigits,
    };
  }

  const hasExplicitIntlPrefix = rawTrimmed.startsWith("+");
  const hasSingleLeadingZero = !hasExplicitIntlPrefix && /^0[1-9]/.test(digitsOnly);

  return {
    cleaned: rawTrimmed,
    hasExplicitIntlPrefix,
    hasSingleLeadingZero,
    digitsOnly,
  };
}

/**
 * Splits a multi-number paste string (e.g. "959 96161 1313,959 9795 00399"
 * or "+66 81 234 5678 / +66 89 111 2222") into individual phone segments.
 */
export function splitPastedPhoneSegments(raw: string): string[] {
  const cleaned = (raw || "")
    .replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, "")
    .trim();
  if (!cleaned) return [];

  if (!MULTI_PHONE_DELIMITER_RE.test(cleaned)) {
    return [cleaned];
  }

  const parts = cleaned
    .split(MULTI_PHONE_DELIMITER_RE)
    .map((p) => p.trim())
    .filter((p) => p.replace(/\D/g, "").length >= 5);

  return parts.length > 0 ? parts : [cleaned];
}

function lookupCountryByIso(code?: string | null): CountryData | undefined {
  if (!code) return undefined;
  return COUNTRY_BY_CODE.get(code.toUpperCase());
}

/**
 * Resolves the exact CountryData from a parsed libphonenumber object.
 * Correctly distinguishes shared calling codes (e.g. +1 US vs Canada via area code,
 * +44 UK vs Guernsey/Jersey, +7 Russia vs Kazakhstan).
 */
export function resolveCountryFromParsed(
  parsed: PhoneNumber,
  preferredCountry?: CountryData | null
): CountryData {
  if (parsed.country) {
    const exact = lookupCountryByIso(parsed.country);
    if (exact) return exact;
  }
  const dialCode = `+${parsed.countryCallingCode}`;
  if (preferredCountry && preferredCountry.dialCode === dialCode) {
    return preferredCountry;
  }
  return findCountryByDialCode(dialCode) ?? preferredCountry ?? DEFAULT_COUNTRY;
}

/**
 * Formats the national part of a parsed international PhoneNumber using libphonenumber's
 * international spacing (automatically stripping domestic trunk prefixes like Thai/Myanmar/UK "0").
 */
export function formatParsedNationalForDialBox(parsed: PhoneNumber): string {
  const intl = parsed.formatInternational();
  const prefix = `+${parsed.countryCallingCode}`;
  if (intl.startsWith(prefix)) {
    return intl.slice(prefix.length).trim();
  }
  return parsed.nationalNumber;
}

/**
 * Formats an incomplete national number As-You-Type for the selected country without adding trunk "0".
 */
function formatAsYouTypeNational(rawDigits: string, country: CountryData): string {
  const digits = rawDigits.replace(/\D/g, "").slice(0, 15);
  if (digits.length < 2) return digits;
  try {
    const ayt = new AsYouType(country.code as CountryCode);
    const intl = ayt.input(`${country.dialCode}${digits}`);
    if (intl.startsWith(country.dialCode)) {
      const stripped = intl.slice(country.dialCode.length).trim();
      if (stripped) return stripped;
    }
  } catch {
    // Fallback to raw digits
  }
  return digits;
}

function buildValidResolution(
  parsed: PhoneNumber,
  currentCountry: CountryData,
  preferredCountry?: CountryData | null
): SmartPhoneResolution {
  const country = resolveCountryFromParsed(parsed, preferredCountry ?? currentCountry);
  const nationalNumber = formatParsedNationalForDialBox(parsed);
  return {
    country,
    nationalNumber,
    formattedValue: nationalNumber ? `${country.dialCode} ${nationalNumber}` : "",
    e164: parsed.number,
    isValid: true,
    autoDetectedCountry: country.code !== currentCountry.code,
  };
}

/**
 * International E.164 Smart Phone Resolver powered by Google's `libphonenumber-js/max`.
 *
 * Disambiguation priority (industry standard used by HubSpot / Stripe / WhatsApp):
 * 1. Explicit international prefix (`+` or ITU-T `00`): resolve directly via libphonenumber metadata.
 * 2. Explicit single leading `0` (domestic trunk format): validate in `currentCountry` first,
 *    then fallback to `accountCountry` if different (e.g. Myanmar `09...` on a Myanmar account).
 * 3. No leading `+` / `0` (e.g. pasted `"959 96161 1313"`, `"966 50 123 4567"`, `"66812345678"`):
 *    a. If `accountCountry` matches `+{digits}` validly, prefer `accountCountry`.
 *    b. If valid locally in `currentCountry` (e.g. Thai `812345678` while `+66` is selected), keep `currentCountry`.
 *    c. Otherwise test `+{digits}` globally against Google `libphonenumber-js/max`: if `.isValid()`,
 *       auto-detect the exact country (including shared calling codes like `+1` CA vs US!) and format cleanly.
 *    d. Fallback to `accountCountry` domestic check if valid there.
 *    e. Otherwise format As-You-Type under `currentCountry` while the user is still typing.
 */
export function resolveSmartPhoneInput(params: {
  rawInput: string;
  currentCountry: CountryData;
  accountCountry?: CountryData | null;
  isPaste?: boolean;
  allowUnprefixedCountrySwitch?: boolean;
}): SmartPhoneResolution {
  const {
    currentCountry,
    accountCountry = null,
    isPaste = false,
    allowUnprefixedCountrySwitch = true,
  } = params;
  const { cleaned, hasExplicitIntlPrefix, hasSingleLeadingZero, digitsOnly } =
    sanitizePhoneRawInput(params.rawInput);

  if (!digitsOnly) {
    return {
      country: currentCountry,
      nationalNumber: "",
      formattedValue: "",
      e164: null,
      isValid: false,
      autoDetectedCountry: false,
    };
  }

  // 1. Explicit '+' or ITU-T '00' international prefix
  if (hasExplicitIntlPrefix) {
    const cappedIntl = `+${digitsOnly.slice(0, 15)}`;
    const parsed = parsePhoneNumberFromString(cappedIntl);
    if (parsed && parsed.isValid()) {
      return buildValidResolution(parsed, currentCountry, accountCountry);
    }

    // Incomplete international number: still switch country dropdown by longest matching dial code
    for (const c of SORTED_COUNTRIES_BY_DIAL_LEN) {
      if (cappedIntl.startsWith(c.dialCode)) {
        const restDigits = cappedIntl.slice(c.dialCode.length).replace(/^0+/, "");
        const country =
          parsed?.country ? lookupCountryByIso(parsed.country) ?? c : c;
        const formattedNational = formatAsYouTypeNational(restDigits, country);
        return {
          country,
          nationalNumber: formattedNational,
          formattedValue: formattedNational
            ? `${country.dialCode} ${formattedNational}`
            : "",
          e164: null,
          isValid: false,
          autoDetectedCountry: country.code !== currentCountry.code,
        };
      }
    }

    return {
      country: currentCountry,
      nationalNumber: cleaned.replace(/^\+/, ""),
      formattedValue: cappedIntl,
      e164: null,
      isValid: false,
      autoDetectedCountry: false,
    };
  }

  // 2. Explicit single leading '0' (domestic trunk format, e.g. "081 234 5678" or "09 96161 1313")
  if (hasSingleLeadingZero) {
    const parsedLocal = parsePhoneNumberFromString(
      digitsOnly,
      currentCountry.code as CountryCode
    );
    if (parsedLocal && parsedLocal.isValid()) {
      return buildValidResolution(parsedLocal, currentCountry, currentCountry);
    }

    if (
      allowUnprefixedCountrySwitch &&
      accountCountry &&
      accountCountry.code !== currentCountry.code
    ) {
      const parsedAccountLocal = parsePhoneNumberFromString(
        digitsOnly,
        accountCountry.code as CountryCode
      );
      if (parsedAccountLocal && parsedAccountLocal.isValid()) {
        return buildValidResolution(parsedAccountLocal, currentCountry, accountCountry);
      }
    }

    const stripped = KEEP_LEADING_ZERO_ISO.has(currentCountry.code)
      ? digitsOnly.slice(0, 15)
      : digitsOnly.replace(/^0+/, "").slice(0, 15);
    const formattedNational = formatAsYouTypeNational(stripped, currentCountry);
    return {
      country: currentCountry,
      nationalNumber: formattedNational,
      formattedValue: formattedNational
        ? `${currentCountry.dialCode} ${formattedNational}`
        : "",
      e164: null,
      isValid: false,
      autoDetectedCountry: false,
    };
  }

  // 3. No leading '+' and no leading '0' — smart disambiguation between local vs pasted country code
  const cappedDigits = digitsOnly.slice(0, 15);
  const accountDialDigits = accountCountry ? accountCountry.dialCode.replace(/\D/g, "") : "";
  const currentDialDigits = currentCountry.dialCode.replace(/\D/g, "");

  // 3a. If Account country is known and pasted/typed digits start with Account's dial code & validate internationally
  if (
    allowUnprefixedCountrySwitch &&
    accountCountry &&
    accountDialDigits &&
    cappedDigits.length >= 8 &&
    cappedDigits.startsWith(accountDialDigits)
  ) {
    const parsedAcctIntl = parsePhoneNumberFromString(`+${cappedDigits}`);
    if (
      parsedAcctIntl &&
      parsedAcctIntl.isValid() &&
      (parsedAcctIntl.country === accountCountry.code ||
        `+${parsedAcctIntl.countryCallingCode}` === accountCountry.dialCode)
    ) {
      return buildValidResolution(parsedAcctIntl, currentCountry, accountCountry);
    }
  }

  // 3b. Check if valid locally in currently selected country (protects normal domestic typing like TH "812345678")
  const parsedCurrentLocal = parsePhoneNumberFromString(
    `${currentCountry.dialCode}${cappedDigits}`,
    currentCountry.code as CountryCode
  );
  const isValidInCurrentCountry = Boolean(parsedCurrentLocal?.isValid());

  // Special case: if input is invalid in currentCountry (or pasted with duplicate dial code like "66812345678"),
  // test globally against Google libphonenumber/max (skipped during Backspace deletion to avoid flag jumping).
  const shouldTryGlobalIntl =
    allowUnprefixedCountrySwitch &&
    cappedDigits.length >= 8 &&
    (!isValidInCurrentCountry ||
      (isPaste && cappedDigits.startsWith(currentDialDigits) && cappedDigits.length >= 10));

  if (shouldTryGlobalIntl) {
    const parsedGlobal = parsePhoneNumberFromString(`+${cappedDigits}`);
    if (parsedGlobal && parsedGlobal.isValid()) {
      return buildValidResolution(parsedGlobal, currentCountry, accountCountry);
    }
  }

  if (isValidInCurrentCountry && parsedCurrentLocal) {
    return buildValidResolution(parsedCurrentLocal, currentCountry, currentCountry);
  }

  // 3c. Domestic fallback against Account country (e.g. Account is Myanmar, user pasted "9961611313" without "95" or "0")
  if (
    allowUnprefixedCountrySwitch &&
    accountCountry &&
    accountCountry.code !== currentCountry.code
  ) {
    const parsedAccountDomestic = parsePhoneNumberFromString(
      `${accountCountry.dialCode}${cappedDigits}`,
      accountCountry.code as CountryCode
    );
    if (parsedAccountDomestic && parsedAccountDomestic.isValid()) {
      return buildValidResolution(parsedAccountDomestic, currentCountry, accountCountry);
    }
  }

  // 3d. Still typing / incomplete number under currentCountry
  const formattedNational = formatAsYouTypeNational(cappedDigits, currentCountry);
  return {
    country: currentCountry,
    nationalNumber: formattedNational,
    formattedValue: formattedNational
      ? `${currentCountry.dialCode} ${formattedNational}`
      : "",
    e164: null,
    isValid: false,
    autoDetectedCountry: false,
  };
}

/**
 * Resolves a multi-number paste (e.g. "959 96161 1313,959 9795 00399") into an array of
 * deduplicated SmartPhoneResolution entries.
 */
export function resolveSmartPhonePaste(params: {
  rawPaste: string;
  currentCountry: CountryData;
  accountCountry?: CountryData | null;
}): SmartPhoneResolution[] {
  const segments = splitPastedPhoneSegments(params.rawPaste);
  const results: SmartPhoneResolution[] = [];
  const seenKeys = new Set<string>();

  for (const seg of segments) {
    const resolved = resolveSmartPhoneInput({
      rawInput: seg,
      currentCountry: params.currentCountry,
      accountCountry: params.accountCountry,
      isPaste: true,
    });
    if (!resolved.formattedValue) continue;
    const dedupeKey = resolved.e164 || resolved.formattedValue.replace(/\D/g, "");
    if (seenKeys.has(dedupeKey)) continue;
    seenKeys.add(dedupeKey);
    results.push(resolved);
  }

  return results;
}

/**
 * Parses an existing stored phone string (e.g. "+1 289 638 6666", "+95 9 961 611 313",
 * or legacy unprefixed "959961611313") into its exact CountryData + display national number.
 */
export function parseStoredPhoneValue(
  phoneStr: string | null | undefined,
  fallbackCountry?: CountryData | null
): { country: CountryData; nationalNumber: string } {
  const defaultCtry = fallbackCountry ?? DEFAULT_COUNTRY;
  if (!phoneStr || !phoneStr.trim()) {
    return { country: defaultCtry, nationalNumber: "" };
  }

  const trimmed = phoneStr.trim();

  if (trimmed.startsWith("+")) {
    const parsed = parsePhoneNumberFromString(trimmed);
    if (parsed && parsed.countryCallingCode) {
      const country = resolveCountryFromParsed(parsed, defaultCtry);
      if (parsed.isValid()) {
        return {
          country,
          nationalNumber: formatParsedNationalForDialBox(parsed),
        };
      }
      const rest = trimmed.slice(country.dialCode.length).trim();
      return { country, nationalNumber: rest };
    }

    for (const c of SORTED_COUNTRIES_BY_DIAL_LEN) {
      if (trimmed.startsWith(c.dialCode)) {
        return { country: c, nationalNumber: trimmed.slice(c.dialCode.length).trim() };
      }
    }
  }

  const resolved = resolveSmartPhoneInput({
    rawInput: trimmed,
    currentCountry: defaultCtry,
    accountCountry: fallbackCountry,
    isPaste: false,
  });
  return {
    country: resolved.country,
    nationalNumber: resolved.nationalNumber,
  };
}

/**
 * Helper to map an Account country string (e.g. "Myanmar", "Saudi Arabia", "SA") to CountryData.
 */
export function resolveAccountCountryHint(countryQuery?: string | null): CountryData | null {
  if (!countryQuery || !countryQuery.trim()) return null;
  return findCountry(countryQuery) ?? null;
}

/**
 * Suggests a 1-click international fix for legacy mis-saved phone strings
 * (e.g. "+66 959961611313" -> "+95 9 961 611 313", or "+66 66812345678" -> "+66 81 234 5678").
 */
export function detectInternationalRecovery(params: {
  nationalNumber: string;
  currentCountry: CountryData;
  accountCountry?: CountryData | null;
}): SmartPhoneResolution | null {
  const digits = (params.nationalNumber || "").replace(/\D/g, "");
  if (digits.length < 8) return null;

  const candidate = resolveSmartPhoneInput({
    rawInput: digits,
    currentCountry: params.currentCountry,
    accountCountry: params.accountCountry,
    isPaste: true,
    allowUnprefixedCountrySwitch: true,
  });

  if (!candidate.isValid || !candidate.e164) return null;

  // Ensure the recovery actually improves on the broken national value
  const currentCombinedDigits = `${params.currentCountry.dialCode}${digits}`.replace(/\D/g, "");
  const recoveredDigits = candidate.e164.replace(/\D/g, "");
  if (
    candidate.country.code === params.currentCountry.code &&
    recoveredDigits === currentCombinedDigits
  ) {
    return null;
  }

  return candidate;
}

/**
 * Merges multi-pasted phone numbers cleanly into an existing phones array at `activeIndex`,
 * deduplicating by E.164/digits and collapsing redundant blank slots.
 */
export function mergePhonesAtIndex(
  existingPhones: string[],
  activeIndex: number,
  pastedPhones: string[]
): string[] {
  const cleanedPasted = pastedPhones.map((p) => p.trim()).filter(Boolean);
  if (cleanedPasted.length === 0) return existingPhones;

  const normalizeKey = (raw: string) => raw.replace(/\D/g, "");
  const before: string[] = [];
  const after: string[] = [];
  const seen = new Set<string>();

  existingPhones.forEach((ph, idx) => {
    if (idx === activeIndex) return;
    const trimmed = ph.trim();
    if (!trimmed) return;
    const key = normalizeKey(trimmed);
    if (key) seen.add(key);
    if (idx < activeIndex) {
      before.push(trimmed);
    } else {
      after.push(trimmed);
    }
  });

  const inserted: string[] = [];
  for (const ph of cleanedPasted) {
    const key = normalizeKey(ph);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    inserted.push(ph);
  }

  // If every pasted number was already present elsewhere, keep the first at activeIndex only if array would become empty
  if (inserted.length === 0) {
    const combined = [...before, ...after];
    return combined.length > 0 ? combined : [cleanedPasted[0]];
  }

  return [...before, ...inserted, ...after];
}
