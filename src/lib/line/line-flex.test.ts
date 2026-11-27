import test from "node:test";
import assert from "node:assert/strict";
import crypto from "crypto";
import {
  buildProductionFlowDeepLink,
  buildProductionFlowFlexMessage,
  buildTestLineFlexMessage,
  extractSixDigitLinkCode,
  inferProductionFlowTone,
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

  assert.equal(extractSixDigitLinkCode("0812345678"), null);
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

test("buildProductionFlowFlexMessage produces valid bubble with deep-link CTA and capped altText", () => {
  const flex = buildProductionFlowFlexMessage({
    opportunityId: "opp_99",
    dealTopic: "Order Lot #12/2026",
    companyName: "ABC Intertrade",
    reserveId: "RSV-9988",
    actorName: "Factory Test",
    title: "โรงงานยืนยันวันพร้อมเข้าคลังแล้ว",
    message: "สินค้าพร้อมเข้าคลังวันที่ 30 Nov 2026 — กดรับทราบและแจ้งลูกค้าได้เลย",
    tone: inferProductionFlowTone("PROGRESS_DATE_CONFIRMED", "Confirmed", "Ready"),
    appBaseUrl: "https://my-crm-tau-seven.vercel.app/",
  });

  assert.ok(flex.altText.length > 0 && flex.altText.length <= 400);
  assert.equal(flex.contents.type, "bubble");
  const footer = flex.contents.footer as {
    contents: Array<{ action: { uri: string; label: string } }>;
  };
  assert.equal(
    footer.contents[0].action.uri,
    "https://my-crm-tau-seven.vercel.app/pipeline?dealId=opp_99&tab=progress"
  );

  const testFlex = buildTestLineFlexMessage("BOY", "https://my-crm-tau-seven.vercel.app/");
  assert.equal(testFlex.contents.type, "bubble");
});
