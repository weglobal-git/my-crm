import test from "node:test";
import assert from "node:assert/strict";
import {
  extractCleanEmails,
  extractPhonesFromRawField,
  isSpreadsheetErrorValue,
  normalizeSinglePhoneForStorage,
  normalizeWhatsAppPhoneForCountry,
  stripZeroWidthAndTrim,
  syncScalarAndArray,
} from "./contact-data-normalization";
import { normalizeContactabilityForSave } from "./action-result";

test("stripZeroWidthAndTrim removes zero-width spaces from contact names", () => {
  assert.equal(stripZeroWidthAndTrim("\u200BNorbert Durstberger"), "Norbert Durstberger");
});

test("extractCleanEmails splits newline-stuffed emails, strips prefixes, and fixes Cyrillic homoglyphs", () => {
  assert.deepEqual(
    extractCleanEmails(["parascosmetics2@gmail.com\nparasmarketing01@gmail.com"]),
    ["parascosmetics2@gmail.com", "parasmarketing01@gmail.com"]
  );
  assert.deepEqual(
    extractCleanEmails([": biotech_ph@yahoo.com\n: biotechpharma123@gmail.com"]),
    ["biotech_ph@yahoo.com", "biotechpharma123@gmail.com"]
  );
  assert.deepEqual(extractCleanEmails(["อีเมล์: info@somewang.com"]), ["info@somewang.com"]);
  // Cyrillic с (U+0441) in High Cirrus email
  assert.deepEqual(extractCleanEmails(["\u0441irrus3@yandex.ru"], { fixHomoglyphs: true }), [
    "cirrus3@yandex.ru",
  ]);
});

test("isSpreadsheetErrorValue detects Excel/Sheets formula errors", () => {
  assert.equal(isSpreadsheetErrorValue("#ERROR!"), true);
  assert.equal(isSpreadsheetErrorValue(" #REF! "), true);
  assert.equal(isSpreadsheetErrorValue("+66812345678"), false);
});

test("normalizeSinglePhoneForStorage handles country dial codes strictly without mangling local numbers", () => {
  // Saudi Arabia exact dial code + 12 digits
  assert.equal(normalizeSinglePhoneForStorage("966568315000", "Saudi Arabia"), "+966568315000");
  // India 12 digits starts with 91 -> +91
  assert.equal(normalizeSinglePhoneForStorage("919654156474", "India"), "+919654156474");
  // India 10-digit local mobile starting with 91 -> MUST NOT become +91 (only 8 subscriber digits!)
  assert.equal(normalizeSinglePhoneForStorage("9176366251", "India"), "9176366251");
  // Parenthesized international plus & Thai (662)
  assert.equal(normalizeSinglePhoneForStorage("(+86)180 9826 8058", "China"), "+86 180 9826 8058");
  assert.equal(normalizeSinglePhoneForStorage("(662) 682-4564", "Thailand"), "+662 682-4564");
  // 00 international dialing prefix vs Thai doubled leading 00 mobile typo
  assert.equal(normalizeSinglePhoneForStorage("00393516220032", "Italy"), "+393516220032");
  assert.equal(normalizeSinglePhoneForStorage("00646535946", "Thailand"), "0646535946");
  // Thai 9-digit mobile stripped of leading 0 by Excel
  assert.equal(normalizeSinglePhoneForStorage("656598355", "Thailand"), "0656598355");
});

test("extractPhonesFromRawField splits multi-phones while preserving human names and shorthand numbers", () => {
  const mayExports = extractPhonesFromRawField(
    "+(669)25171166\nคุณมุก 0851591966 \nคุณนุ่น 082-198-7887",
    "Bahrain"
  );
  assert.deepEqual(mayExports.phones, ["+66925171166", "0851591966", "082-198-7887"]);
  assert.ok(mayExports.preservedNote?.includes("คุณมุก"));
  assert.ok(mayExports.preservedNote?.includes("คุณนุ่น"));

  // Shorthand comma-separated extensions sharing area code (Memi) must NOT drop digits
  const memi = extractPhonesFromRawField("(095)681806,681867,\n681883,682945-6", "Myanmar");
  assert.equal(memi.changed, false);
  assert.deepEqual(memi.phones, ["(095)681806,681867,\n681883,682945-6"]);

  // Friday office extension stays intact
  const friday = extractPhonesFromRawField("02-548-1699 ต่อ 752", "Thailand");
  assert.equal(friday.changed, false);
  assert.deepEqual(friday.phones, ["02-548-1699 ต่อ 752"]);
});

test("normalizeWhatsAppPhoneForCountry never forces +66 onto foreign 0-prefixed numbers", () => {
  assert.equal(normalizeWhatsAppPhoneForCountry("966568315000", "Saudi Arabia"), "+966568315000");
  assert.equal(normalizeWhatsAppPhoneForCountry("07592789864", "United Kingdom"), "+447592789864");
  assert.equal(normalizeWhatsAppPhoneForCountry("0504474077", "United Arab Emirates"), "+971504474077");
  assert.equal(normalizeWhatsAppPhoneForCountry("081-234-5678", "Thailand"), "+66812345678");
  assert.equal(normalizeWhatsAppPhoneForCountry("081-234-5678", null), "+66812345678");
  assert.equal(normalizeWhatsAppPhoneForCountry("656598355", "Thailand"), "+66656598355");
});

test("normalizeContactabilityForSave rejects #ERROR! and keeps scalar/array strictly in sync", () => {
  const errPhone = normalizeContactabilityForSave({ phone: "#ERROR!", country: "India" });
  assert.equal(errPhone.ok, false);

  const errEmail = normalizeContactabilityForSave({ email: "not-an-email" });
  assert.equal(errEmail.ok, false);

  const valid = normalizeContactabilityForSave({
    email: "a@example.com\nb@example.com",
    phone: "966568315000",
    country: "Saudi Arabia",
  });
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.equal(valid.email, "a@example.com");
    assert.deepEqual(valid.emails, ["a@example.com", "b@example.com"]);
    assert.equal(valid.phone, "+966568315000");
    assert.deepEqual(valid.phones, ["+966568315000"]);
  }

  const synced = syncScalarAndArray("a@b.com", ["A@B.COM", "c@d.com"]);
  assert.equal(synced.primary, "A@B.COM");
  assert.deepEqual(synced.list, ["A@B.COM", "c@d.com"]);
});
