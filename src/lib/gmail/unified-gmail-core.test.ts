import test from "node:test";
import assert from "node:assert/strict";
import {
  buildForwardSubject,
  decodeHtmlEntities,
  formatForwardedMessageBlock,
  parseGmailSenderDisplay,
  shortMailboxTag,
} from "./unified-gmail-core";

test("decodeHtmlEntities fixes Gmail snippet apostrophes and symbols", () => {
  assert.equal(
    decodeHtmlEntities("Hi Phanumart, great to hear about SB INTERLAB&#39;s plan &amp; &quot;Carebeau&quot;."),
    'Hi Phanumart, great to hear about SB INTERLAB\'s plan & "Carebeau".'
  );
  assert.equal(decodeHtmlEntities("A &#x27;test&#x27; &ndash; ok"), "A 'test' – ok");
});

test("buildForwardSubject prefixes Fwd: cleanly without stacking Re:/Fwd:", () => {
  assert.equal(buildForwardSubject("Re: Quotation 88 Cream"), "Fwd: Quotation 88 Cream");
  assert.equal(buildForwardSubject("Fwd: Re: PI EXPT2569/052"), "Fwd: PI EXPT2569/052");
  assert.equal(buildForwardSubject("Sample Request"), "Fwd: Sample Request");
});

test("formatForwardedMessageBlock builds standard Gmail forward header and body", () => {
  const block = formatForwardedMessageBlock({
    from: "Maamoun Alsaket <almaamoun1977@gmail.com>",
    to: "export@carebeau-enjoy.com",
    cc: "team@sbinterlab.com",
    date: "2026-12-09T10:12:00.000Z",
    subject: "Quotation 88 Cream",
    bodyText: "Could you please share the updated price?",
  });
  assert.match(block, /---------- Forwarded message ---------/);
  assert.match(block, /From: Maamoun Alsaket <almaamoun1977@gmail\.com>/);
  assert.match(block, /Cc: team@sbinterlab\.com/);
  assert.match(block, /Could you please share the updated price\?/);
});

test("parseGmailSenderDisplay & shortMailboxTag normalize sender names", () => {
  assert.deepEqual(parseGmailSenderDisplay('"Nirvasian Team" <hello@nirvasian.com>'), {
    name: "Nirvasian Team",
    email: "hello@nirvasian.com",
  });
  assert.equal(shortMailboxTag("export@carebeau-enjoy.com"), "export@");
});
