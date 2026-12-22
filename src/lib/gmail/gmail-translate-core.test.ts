import assert from "node:assert/strict";
import test from "node:test";
import {
  buildGmailMessageTranslatePrompt,
  buildGmailTranslateCacheHash,
  formatTranslatedEmailOutput,
  shouldShowGmailTranslateToggle,
} from "./gmail-translate-core";

test("gmail-translate-core: hides toggle on Thai or empty emails and shows on English emails", () => {
  assert.equal(shouldShowGmailTranslateToggle(""), false);
  assert.equal(shouldShowGmailTranslateToggle("Hi"), false);
  assert.equal(
    shouldShowGmailTranslateToggle("สวัสดีครับ ขอส่งรายละเอียดใบเสนอราคา Carebeau ครับ"),
    false
  );
  assert.equal(
    shouldShowGmailTranslateToggle(
      "Hi Phanumart, Thanks for reaching out about SB INTERLAB's plans for the Philippines."
    ),
    true
  );
});

test("gmail-translate-core: produces deterministic team cache hash normalized across line endings", () => {
  const h1 = buildGmailTranslateCacheHash({
    messageId: "gmail_msg_123",
    subject: "Inquiry About E-commerce Services",
    text: "Hi Phanumart,\r\n\r\nThanks for reaching out.",
  });
  const h2 = buildGmailTranslateCacheHash({
    messageId: "gmail_msg_123",
    subject: "Inquiry About E-commerce Services",
    text: "Hi Phanumart,\n\nThanks for reaching out.",
  });
  const hDifferent = buildGmailTranslateCacheHash({
    messageId: "gmail_msg_123",
    subject: "Inquiry About E-commerce Services",
    text: "Hi Phanumart,\n\nUpdated text.",
  });

  assert.equal(h1, h2);
  assert.notEqual(h1, hDifferent);
  assert.equal(h1.length, 64);
});

test("gmail-translate-core: builds compact prompt and preserves paragraph breaks", () => {
  const { systemInstruction, prompt } = buildGmailMessageTranslatePrompt({
    subject: "FDA LTO & 3PL",
    text: "Hi Team,\n\n- FDA LTO registration\n- Shopee & Lazada PH",
  });
  assert.ok(systemInstruction.length < 500);
  assert.ok(prompt.includes("Subject: FDA LTO & 3PL"));

  const formatted = formatTranslatedEmailOutput("สวัสดีคุณภาณุมาศ,\\n\\n- การจดแจ้ง อย. (FDA LTO)\\n- เปิดร้าน Shopee");
  assert.ok(formatted.includes("\n\n- การจดแจ้ง อย. (FDA LTO)"));
});
