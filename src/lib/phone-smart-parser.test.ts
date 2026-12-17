import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_COUNTRY, findCountry } from "./data/countries";
import {
  detectInternationalRecovery,
  mergePhonesAtIndex,
  parseStoredPhoneValue,
  resolveAccountCountryHint,
  resolveSmartPhoneInput,
  resolveSmartPhonePaste,
} from "./phone-smart-parser";

test("auto-detects Myanmar numbers pasted WITHOUT leading '+' while default is Thailand (+66)", () => {
  const res1 = resolveSmartPhoneInput({
    rawInput: "959 96161 1313",
    currentCountry: DEFAULT_COUNTRY,
    isPaste: true,
  });
  assert.equal(res1.country.code, "MM");
  assert.equal(res1.country.dialCode, "+95");
  assert.equal(res1.isValid, true);
  assert.equal(res1.e164, "+959961611313");
  assert.equal(res1.autoDetectedCountry, true);

  const res2 = resolveSmartPhoneInput({
    rawInput: "959 9795 00399",
    currentCountry: DEFAULT_COUNTRY,
    isPaste: true,
  });
  assert.equal(res2.country.code, "MM");
  assert.equal(res2.country.dialCode, "+95");
  assert.equal(res2.isValid, true);
  assert.equal(res2.e164, "+959979500399");
});

test("multi-number paste splits comma-separated Myanmar numbers and detects BOTH accurately", () => {
  const results = resolveSmartPhonePaste({
    rawPaste: "959 96161 1313,959 9795 00399",
    currentCountry: DEFAULT_COUNTRY,
  });
  assert.equal(results.length, 2);
  assert.equal(results[0].country.code, "MM");
  assert.equal(results[0].e164, "+959961611313");
  assert.equal(results[1].country.code, "MM");
  assert.equal(results[1].e164, "+959979500399");
});

test("handles diverse international B2B export numbers without '+' while default is TH", () => {
  const cases: Array<{ raw: string; expectedIso: string; expectedE164: string }> = [
    { raw: "966 50 123 4567", expectedIso: "SA", expectedE164: "+966501234567" },
    { raw: "971 50 123 4567", expectedIso: "AE", expectedE164: "+971501234567" },
    { raw: "4522109600", expectedIso: "DK", expectedE164: "+4522109600" },
    { raw: "60 12 345 6789", expectedIso: "MY", expectedE164: "+60123456789" },
    { raw: "855 12 345 678", expectedIso: "KH", expectedE164: "+85512345678" },
    { raw: "856 20 5551 2345", expectedIso: "LA", expectedE164: "+8562055512345" },
    { raw: "84 90 123 4567", expectedIso: "VN", expectedE164: "+84901234567" },
    { raw: "63 917 123 4567", expectedIso: "PH", expectedE164: "+639171234567" },
    { raw: "62 812 3456 7890", expectedIso: "ID", expectedE164: "+6281234567890" },
    { raw: "65 9123 4567", expectedIso: "SG", expectedE164: "+6591234567" },
    { raw: "81 90 1234 5678", expectedIso: "JP", expectedE164: "+819012345678" },
    { raw: "1 289 638 6666", expectedIso: "CA", expectedE164: "+12896386666" },
    { raw: "1 212 555 1234", expectedIso: "US", expectedE164: "+12125551234" },
    { raw: "44 7400 123456", expectedIso: "GB", expectedE164: "+447400123456" },
    { raw: "44 7911 123456", expectedIso: "GG", expectedE164: "+447911123456" },
    { raw: "39 02 1234 5678", expectedIso: "IT", expectedE164: "+390212345678" },
  ];

  for (const c of cases) {
    const res = resolveSmartPhoneInput({
      rawInput: c.raw,
      currentCountry: DEFAULT_COUNTRY,
      isPaste: true,
    });
    assert.equal(res.country.code, c.expectedIso, `Expected ${c.expectedIso} for "${c.raw}", got ${res.country.code}`);
    assert.equal(res.e164, c.expectedE164, `Expected ${c.expectedE164} for "${c.raw}", got ${res.e164}`);
    assert.equal(res.isValid, true, `Expected valid for "${c.raw}"`);
  }
});

test("handles ITU-T '00' prefix, '(0)' trunk marker, WhatsApp bidi chars, and duplicate Thai '66'", () => {
  const from00 = resolveSmartPhoneInput({
    rawInput: "0095 (0)9 96161 1313",
    currentCountry: DEFAULT_COUNTRY,
    isPaste: true,
  });
  assert.equal(from00.country.code, "MM");
  assert.equal(from00.e164, "+959961611313");

  const withBidi = resolveSmartPhoneInput({
    rawInput: "WA: \u202A+44 (0) 7400 123456\u202C",
    currentCountry: DEFAULT_COUNTRY,
    isPaste: true,
  });
  assert.equal(withBidi.country.code, "GB");
  assert.equal(withBidi.e164, "+447400123456");

  const dupThai = resolveSmartPhoneInput({
    rawInput: "66812345678",
    currentCountry: DEFAULT_COUNTRY,
    isPaste: true,
  });
  assert.equal(dupThai.country.code, "TH");
  assert.equal(dupThai.e164, "+66812345678");
  assert.equal(dupThai.isValid, true);
});

test("preserves normal Thai domestic typing (081... or 81...) without false country switch", () => {
  const localWithZero = resolveSmartPhoneInput({
    rawInput: "081 234 5678",
    currentCountry: DEFAULT_COUNTRY,
    isPaste: false,
  });
  assert.equal(localWithZero.country.code, "TH");
  assert.equal(localWithZero.e164, "+66812345678");
  assert.equal(localWithZero.autoDetectedCountry, false);

  const localWithoutZero = resolveSmartPhoneInput({
    rawInput: "812345678",
    currentCountry: DEFAULT_COUNTRY,
    isPaste: false,
  });
  assert.equal(localWithoutZero.country.code, "TH");
  assert.equal(localWithoutZero.e164, "+66812345678");
  assert.equal(localWithoutZero.autoDetectedCountry, false);
});

test("uses Account country hint for domestic numbers pasted without country code", () => {
  const myanmar = resolveAccountCountryHint("Myanmar");
  assert.ok(myanmar);
  assert.equal(myanmar.code, "MM");

  const localMm = resolveSmartPhoneInput({
    rawInput: "09 96161 1313",
    currentCountry: DEFAULT_COUNTRY,
    accountCountry: myanmar,
    isPaste: true,
  });
  assert.equal(localMm.country.code, "MM");
  assert.equal(localMm.e164, "+959961611313");
});

test("parseStoredPhoneValue resolves shared +1 NANPA accurately (Canada 289 vs US 212) and legacy unprefixed numbers", () => {
  const ca = parseStoredPhoneValue("+1 (289) 638-6666");
  assert.equal(ca.country.code, "CA");
  assert.equal(ca.country.dialCode, "+1");

  const us = parseStoredPhoneValue("+1 212 555 1234");
  assert.equal(us.country.code, "US");

  const legacyMm = parseStoredPhoneValue("959961611313");
  assert.equal(legacyMm.country.code, "MM");
  assert.equal(legacyMm.country.dialCode, "+95");

  const saudiHint = findCountry("Saudi Arabia");
  const blankWithHint = parseStoredPhoneValue("", saudiHint);
  assert.equal(blankWithHint.country.code, "SA");
});

test("deduplicates repeated numbers in a multi-number paste and merges cleanly at activeIndex", () => {
  const results = resolveSmartPhonePaste({
    rawPaste: "959 96161 1313, +95 9 961 611 313 / 959 9795 00399",
    currentCountry: DEFAULT_COUNTRY,
  });
  assert.equal(results.length, 2);
  assert.equal(results[0].e164, "+959961611313");
  assert.equal(results[0].formattedValue, "+95 9 961 611313");
  assert.equal(results[1].e164, "+959979500399");
  assert.equal(results[1].formattedValue, "+95 9 979 500399");

  const mergedFromEmpty = mergePhonesAtIndex([""], 0, [
    results[0].formattedValue,
    results[1].formattedValue,
  ]);
  assert.deepEqual(mergedFromEmpty, ["+95 9 961 611313", "+95 9 979 500399"]);

  const mergedWithExisting = mergePhonesAtIndex(
    ["+66 81 234 5678", "", ""],
    1,
    ["+66 81 234 5678", "+95 9 961 611313", "+95 9 979 500399"]
  );
  assert.deepEqual(mergedWithExisting, [
    "+66 81 234 5678",
    "+95 9 961 611313",
    "+95 9 979 500399",
  ]);
});

test("detectInternationalRecovery catches legacy mis-saved numbers like '+66 959961611313' and '+66 66812345678'", () => {
  const mmFix = detectInternationalRecovery({
    nationalNumber: "959961611313",
    currentCountry: DEFAULT_COUNTRY,
  });
  assert.ok(mmFix);
  assert.equal(mmFix.country.code, "MM");
  assert.equal(mmFix.e164, "+959961611313");
  assert.equal(mmFix.formattedValue, "+95 9 961 611313");

  const dupThaiFix = detectInternationalRecovery({
    nationalNumber: "66812345678",
    currentCountry: DEFAULT_COUNTRY,
  });
  assert.ok(dupThaiFix);
  assert.equal(dupThaiFix.country.code, "TH");
  assert.equal(dupThaiFix.formattedValue, "+66 81 234 5678");
});

test("does not jump countries when Backspace deletion disables unprefixed country switch", () => {
  const mm = findCountry("Myanmar")!;
  const res = resolveSmartPhoneInput({
    rawInput: "996555123456",
    currentCountry: mm,
    isPaste: false,
    allowUnprefixedCountrySwitch: false,
  });
  assert.equal(res.country.code, "MM");
  assert.equal(res.autoDetectedCountry, false);
});
