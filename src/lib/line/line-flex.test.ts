import test from "node:test";
import assert from "node:assert/strict";
import crypto from "crypto";
import {
  buildProductionFlowDeepLink,
  buildProductionFlowFlexMessage,
  buildTestLineFlexMessage,
  extractSixDigitLinkCode,
  getLineTokenValidationError,
  inferProductionFlowTone,
  SB_INTERLAB_DARK_GREEN,
  SB_INTERLAB_LOGO_GREEN,
  verifyLineWebhookSignature,
} from "./line-flex";

test("verifyLineWebhookSignature validates HMAC-SHA256 signatures strictly", () => {
  const secret = "test-channel-secret-123";
  const body = JSON.stringify({ events: [] });
  const validSig = crypto
    .createHmac("sha256", secret)
    .update(body, "utf8")
    .digest("base64");

  assert.equal(verifyLineWebhookSignature(body, validSig, secret), true);
  assert.equal(verifyLineWebhookSignature(body + " ", validSig, secret), false);
  assert.equal(verifyLineWebhookSignature(body, "invalid-sig", secret), false);
  assert.equal(verifyLineWebhookSignature(body, null, secret), false);
  assert.equal(verifyLineWebhookSignature(body, validSig, ""), false);
});

test("extractSixDigitLinkCode extracts valid 6-digit codes and rejects phone numbers / other text", () => {
  assert.equal(extractSixDigitLinkCode("482913"), "482913");
  assert.equal(extractSixDigitLinkCode("  482913  "), "482913");
  assert.equal(extractSixDigitLinkCode("LINK 123456"), "123456");
  assert.equal(extractSixDigitLinkCode("เชื่อมต่อ: 654321"), "654321");
  assert.equal(extractSixDigitLinkCode("#990011"), "990011");
  assert.equal(extractSixDigitLinkCode("215 539"), "215539");
  assert.equal(extractSixDigitLinkCode("2 1 5 5 3 9"), "215539");
  assert.equal(extractSixDigitLinkCode("215-539"), "215539");

  assert.equal(extractSixDigitLinkCode("0812345678"), null);
  assert.equal(extractSixDigitLinkCode("081-234-5678"), null);
  assert.equal(extractSixDigitLinkCode("12345"), null);
  assert.equal(extractSixDigitLinkCode("1234567"), null);
  assert.equal(extractSixDigitLinkCode("สวัสดีครับ 123456 วันนี้"), null);
});

test("buildProductionFlowDeepLink normalizes trailing slash and encodes dealId", () => {
  assert.equal(
    buildProductionFlowDeepLink("https://my-crm-tau-seven.vercel.app/", "deal_abc123"),
    "https://my-crm-tau-seven.vercel.app/pipeline?dealId=deal_abc123&tab=progress"
  );
});

test("buildProductionFlowFlexMessage produces minimal stylish SB Interlab Thai bubble and Send Test uses the exact same design", () => {
  const tone = inferProductionFlowTone(
    "PROGRESS_DATE_CONFIRMED",
    "โรงงานยืนยันวันสินค้าพร้อมเข้าคลังแล้ว: Order Lot #12/2026",
    "สินค้าพร้อมเข้าคลังวันที่ 30 Nov 2026 — กรุณาเปิดแท็บ Sale Deal เพื่อยืนยันวันรับทราบและแจ้งลูกค้า"
  );
  assert.equal(tone, "success");

  const flex = buildProductionFlowFlexMessage({
    opportunityId: "opp_99",
    dealTopic: "Order Lot #12/2026",
    companyName: "ABC Intertrade",
    codeName: "WH-ABC-01",
    reserveId: "RSV-9988",
    invoiceId: "INV-2026-009",
    actorName: "Factory Test",
    title: "โรงงานยืนยันวันสินค้าพร้อมเข้าคลังแล้ว: Order Lot #12/2026",
    message: "สินค้าพร้อมเข้าคลังวันที่ 30 Nov 2026 — กดรับทราบและแจ้งลูกค้าได้เลย",
    tone,
    appBaseUrl: "https://my-crm-tau-seven.vercel.app/",
  });

  assert.ok(flex.altText.length > 0 && flex.altText.length <= 400);
  assert.match(flex.altText, /WH-ABC-01/);
  assert.equal(flex.contents.type, "bubble");
  const header = flex.contents.header as { backgroundColor: string; height: string };
  assert.equal(header.backgroundColor, SB_INTERLAB_LOGO_GREEN);
  assert.equal(header.height, "5px");

  const body = flex.contents.body as {
    contents: Array<{ text?: string; color?: string; contents?: unknown[] }>;
  };
  // Brand + status pill row at index 0, dark crisp headline at index 1, summary at index 2, info card at index 3
  assert.equal(body.contents[1].text, "โรงงานยืนยันวันสินค้าพร้อมเข้าคลังแล้ว");
  assert.equal(body.contents[1].color, "#0F172A");
  const serializedBody = JSON.stringify(body);
  assert.match(serializedBody, /SB INTERLAB/);
  assert.match(serializedBody, /WH-ABC-01/);
  assert.match(serializedBody, /INV-2026-009/);
  assert.match(serializedBody, /เลขที่ใบจอง/);

  const footer = flex.contents.footer as {
    contents: Array<{ backgroundColor: string; action: { uri: string; label: string } }>;
  };
  assert.equal(footer.contents[0].backgroundColor, SB_INTERLAB_DARK_GREEN);
  assert.equal(
    footer.contents[0].action.uri,
    "https://my-crm-tau-seven.vercel.app/pipeline?dealId=opp_99&tab=progress"
  );

  // Send Test uses the exact same Production Flow card layout (with Code Name, Reserve ID, Invoice)
  const testFlex = buildTestLineFlexMessage("Light", "https://my-crm-tau-seven.vercel.app/");
  assert.equal(testFlex.contents.type, "bubble");
  assert.equal((testFlex.contents.header as { backgroundColor: string }).backgroundColor, SB_INTERLAB_LOGO_GREEN);
  assert.equal((testFlex.contents.header as { height: string }).height, "5px");
  const serializedTestBody = JSON.stringify(testFlex.contents.body);
  assert.match(serializedTestBody, /SB INTERLAB/);
  assert.match(serializedTestBody, /Code Name/);
  assert.match(serializedTestBody, /เลขที่ Invoice/);
  const testFooter = testFlex.contents.footer as {
    contents: Array<{ action: { uri: string; label: string } }>;
  };
  assert.equal(testFooter.contents[0].action.uri, "https://my-crm-tau-seven.vercel.app/pipeline");
});

test("getLineTokenValidationError rejects stray non-ASCII characters (like Thai letter ท / 3607) before fetch", () => {
  assert.equal(getLineTokenValidationError("abcXYZ123+/=_-"), null);
  assert.equal(getLineTokenValidationError("  abcXYZ123+/=  "), null);
  assert.match(getLineTokenValidationError("") || "", /not set/i);
  const thaiErr = getLineTokenValidationError("123456789012345678ทrest");
  assert.ok(thaiErr);
  assert.match(thaiErr, /Unicode 3607/);
  assert.match(thaiErr, /position 19/);
});
