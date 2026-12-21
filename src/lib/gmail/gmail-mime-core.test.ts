import test from "node:test";
import assert from "node:assert/strict";
import {
  buildRichRawMimeMessage,
  buildRichSignatureHtml,
  buildRichSignaturePlainText,
  extractGmailInboundAttachments,
  formatEmailBodyToHtml,
  getDefaultGmailSignature,
  splitQuotedEmailBody,
} from "./gmail-mime-core";

function decodeBase64Url(raw: string): string {
  const padded = raw.replace(/-/g, "+").replace(/_/g, "/") + "==".slice((raw.length + 3) % 4);
  return Buffer.from(padded, "base64").toString("utf8");
}

test("gmail-mime-core: builds multipart/alternative with Rich HTML, Signature, and Bcc", () => {
  const sig = getDefaultGmailSignature("export@carebeau-enjoy.com");
  const raw = buildRichRawMimeMessage({
    from: "export@carebeau-enjoy.com",
    to: "buyer@example.com",
    cc: "colleague@example.com",
    bcc: "boss@carebeau-enjoy.com",
    replyTo: "export@carebeau-enjoy.com",
    subject: "Quotation ใบเสนอราคา Carebeau",
    body: "Hi Mouad,\n\nHere is our **updated pricing** for [Carebeau Catalog](https://www.carebeau-enjoy.com):\n\n- Keratin 500ml\n- Hair Serum 100ml",
    signatureHtml: buildRichSignatureHtml(sig),
    signatureText: buildRichSignaturePlainText(sig),
  });

  const decoded = decodeBase64Url(raw);
  assert.match(decoded, /Bcc: boss@carebeau-enjoy\.com/);
  assert.match(decoded, /Reply-To: export@carebeau-enjoy\.com/);
  assert.match(decoded, /Content-Type: multipart\/alternative/);
  assert.match(decoded, /Content-Type: text\/plain; charset="UTF-8"/);
  assert.match(decoded, /Content-Type: text\/html; charset="UTF-8"/);

  const html = formatEmailBodyToHtml("Hello **world** and *italic* https://www.carebeau-enjoy.com", {
    signatureHtml: buildRichSignatureHtml(sig),
  });
  assert.match(html, /<strong>world<\/strong>/);
  assert.match(html, /<em>italic<\/em>/);
  assert.match(html, /Oversea Sale Manager/);
  assert.match(html, /https:\/\/www\.carebeau-enjoy\.com/);
});

test("gmail-mime-core: wraps multipart/mixed cleanly with file attachments and rejects >3MB payloads", () => {
  const raw = buildRichRawMimeMessage({
    from: "export@carebeau-enjoy.com",
    to: "buyer@example.com",
    subject: "Attached PI",
    body: "Please find the PI attached.",
    attachments: [
      {
        fileName: "PI-2026.pdf",
        mimeType: "application/pdf",
        base64Data: Buffer.from("%PDF-1.4 sample").toString("base64"),
        sizeBytes: 15,
      },
    ],
  });

  const decoded = decodeBase64Url(raw);
  assert.match(decoded, /Content-Type: multipart\/mixed/);
  assert.match(decoded, /Content-Disposition: attachment; filename="PI-2026\.pdf"/);

  assert.throws(() => {
    buildRichRawMimeMessage({
      from: "export@carebeau-enjoy.com",
      to: "buyer@example.com",
      subject: "Too big",
      body: "Oversized file",
      attachments: [
        {
          fileName: "huge.pdf",
          mimeType: "application/pdf",
          base64Data: "A".repeat(4_500_000),
          sizeBytes: 3_375_000,
        },
      ],
    });
  }, /3 MB/);
});

test("gmail-mime-core: splits quoted >> email chains cleanly for Gmail-style collapse", () => {
  const sample = [
    "Hello Mouad,",
    "",
    "Just following up on our initial plan.",
    "",
    "On Thu, Dec 4, 2026 at 10:24 AM Nirvasian <info@nirvasian.com> wrote:",
    ">> We are currently exploring opportunities...",
    ">> 1. Product Importation",
  ].join("\n");

  const split = splitQuotedEmailBody(sample);
  assert.equal(split.mainText, "Hello Mouad,\n\nJust following up on our initial plan.");
  assert.ok(split.quotedText?.includes("On Thu, Dec 4, 2026"));

  const onlyQuoted = splitQuotedEmailBody(">> Quoted only line\n>> Second line");
  assert.equal(onlyQuoted.quotedText, null);
});

test("gmail-mime-core: recursively extracts inbound downloadable attachments", () => {
  const attachments = extractGmailInboundAttachments({
    mimeType: "multipart/mixed",
    parts: [
      { mimeType: "text/plain", filename: "" },
      {
        mimeType: "application/pdf",
        filename: "PO-730-boxes.pdf",
        body: { attachmentId: "ANGjdJ9abc", size: 245000 },
      },
      {
        mimeType: "image/jpeg",
        filename: "jar-sample.jpg",
        body: { attachmentId: "ANGjdJ9xyz", size: 88200 },
      },
    ],
  });
  assert.equal(attachments.length, 2);
  assert.equal(attachments[0].fileName, "PO-730-boxes.pdf");
  assert.equal(attachments[0].attachmentId, "ANGjdJ9abc");
  assert.equal(attachments[1].mimeType, "image/jpeg");
});
