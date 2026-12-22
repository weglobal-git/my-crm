import assert from "node:assert/strict";
import test from "node:test";
import {
  buildSafeContentDisposition,
  extractGoogleDriveLinksFromEmailBody,
} from "./gmail-rich-body-core";

test("gmail-rich-body-core: builds strictly ASCII-safe RFC 5987 Content-Disposition for Arabic & Thai filenames", () => {
  const arabic = buildSafeContentDisposition("inline", "كريم جلو وايت 88.png");
  assert.ok(arabic.startsWith('inline; filename="88.png"; filename*=UTF-8\'\''));
  assert.ok(arabic.includes(encodeURIComponent("كريم جلو وايت 88.png")));
  for (let i = 0; i < arabic.length; i++) {
    assert.ok(arabic.charCodeAt(i) <= 127, `Non-ASCII char found at index ${i}`);
  }

  const thai = buildSafeContentDisposition("attachment", "ฉลากสินค้า Carebeau.pdf");
  assert.ok(thai.startsWith('attachment; filename="Carebeau.pdf"; filename*=UTF-8\'\''));
  for (let i = 0; i < thai.length; i++) {
    assert.ok(thai.charCodeAt(i) <= 127, `Non-ASCII char found at index ${i}`);
  }
});

test("gmail-rich-body-core: extracts Gmail Drive file blocks (Arabic PostScript files) cleanly", () => {
  const rawBody = [
    "[image: ملف PostScript]",
    "<https://drive.google.com/file/d/1OBzt_RDFQN0T78m9vcacUYYYYOh5CYri>",
    "العلبة الداخلي 125 جرام copy.ps",
    "<https://drive.google.com/file/d/1OBzt_RDFQN0T78m9vcacUYYYYOh5CYri>",
    "",
    "[image: ملف PostScript]",
    "<https://drive.google.com/file/d/15DtrhtvBlJtk4GJ_wWIAuKMXS1xZIhIM>",
    "كرتون جلو وايت المدور copy.ps",
    "<https://drive.google.com/file/d/15DtrhtvBlJtk4GJ_wWIAuKMXS1xZIhIM>",
  ].join("\n");

  const { cleanedText, driveFiles } = extractGoogleDriveLinksFromEmailBody(rawBody);
  assert.equal(cleanedText, "");
  assert.equal(driveFiles.length, 2);
  assert.equal(driveFiles[0].fileName, "العلبة الداخلي 125 جرام copy.ps");
  assert.equal(
    driveFiles[0].url,
    "https://drive.google.com/file/d/1OBzt_RDFQN0T78m9vcacUYYYYOh5CYri"
  );
  assert.equal(driveFiles[1].fileName, "كرتون جلو وايت المدور copy.ps");
});

test("gmail-rich-body-core: preserves normal prose alongside Drive links", () => {
  const rawBody = [
    "Hi Team,",
    "",
    "Please check the updated artwork below:",
    "",
    "[image: PDF]",
    "<https://drive.google.com/file/d/abc12345/view?usp=drive_web>",
    "Artwork_88_v2.pdf",
    "<https://drive.google.com/file/d/abc12345/view?usp=drive_web>",
    "",
    "Best regards,",
  ].join("\n");

  const { cleanedText, driveFiles } = extractGoogleDriveLinksFromEmailBody(rawBody);
  assert.equal(driveFiles.length, 1);
  assert.equal(driveFiles[0].fileName, "Artwork_88_v2.pdf");
  assert.ok(cleanedText.includes("Please check the updated artwork below:"));
  assert.ok(cleanedText.includes("Best regards,"));
  assert.ok(!cleanedText.includes("drive.google.com"));
});
