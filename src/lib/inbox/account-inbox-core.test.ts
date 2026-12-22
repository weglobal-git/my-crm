import assert from "node:assert/strict";
import test from "node:test";
import {
  accountChatInboxKey,
  appendOptimisticChatMessage,
  buildWhatsAppDeepLink,
  computeWhatsAppReplyWindow,
  hasUnansweredCustomerMessage,
  isCourtesyOnlyMessage,
  mapChakraHistoryMessage,
  normalizeWhatsAppInputE164,
  reconcileSentChatMessage,
  type AccountChatInboxResponse,
  type AccountChatMessageDTO,
} from "./account-inbox-core";

test("accountChatInboxKey enforces strict on-demand boundary across channels", () => {
  assert.equal(accountChatInboxKey("comp-1", "deal-1", "gmail", true), null);
  assert.equal(accountChatInboxKey("comp-1", "deal-1", "whatsapp", false), null);
  assert.equal(accountChatInboxKey(null, null, "whatsapp", true), null);

  assert.deepEqual(accountChatInboxKey("comp-1", "deal-1", "whatsapp", true), [
    "account-chat-inbox",
    "whatsapp",
    "comp-1",
    "deal-1",
  ]);
  assert.deepEqual(accountChatInboxKey(null, "deal-1", "line", true), [
    "account-chat-inbox",
    "line",
    "",
    "deal-1",
  ]);
});

test("computeWhatsAppReplyWindow accurately computes Meta 24-hour customer service window", () => {
  const now = Date.parse("2026-12-16T12:00:00.000Z");

  assert.equal(computeWhatsAppReplyWindow(null, now).status, "NO_INBOUND_YET");

  // 6 hours ago -> 18h remaining
  const open = computeWhatsAppReplyWindow("2026-12-16T06:00:00.000Z", now);
  assert.equal(open.status, "OPEN");
  assert.equal(open.hoursRemaining, 18);
  assert.equal(open.minutesRemaining, 0);

  // 25 hours ago -> EXPIRED
  const expired = computeWhatsAppReplyWindow("2026-12-15T11:00:00.000Z", now);
  assert.equal(expired.status, "EXPIRED");
  assert.equal(expired.hoursRemaining, 0);
});

test("normalizeWhatsAppInputE164 and buildWhatsAppDeepLink handle Thai & international numbers", () => {
  assert.equal(normalizeWhatsAppInputE164("081-234-5678"), "+66812345678");
  assert.equal(normalizeWhatsAppInputE164("+45 22 10 96 00"), "+4522109600");
  assert.equal(normalizeWhatsAppInputE164("123"), "");

  assert.equal(
    buildWhatsAppDeepLink("+66812345678", "Hello from SB Interlab"),
    "https://wa.me/66812345678?text=Hello%20from%20SB%20Interlab"
  );
  assert.equal(buildWhatsAppDeepLink("+66812345678"), "https://wa.me/66812345678");
});

test("hasUnansweredCustomerMessage detects pending customer replies accurately", () => {
  assert.equal(
    hasUnansweredCustomerMessage({
      lastCustomerMessageAt: "2026-12-16T10:00:00.000Z",
      lastStaffMessageAt: "2026-12-16T09:00:00.000Z",
    }),
    true
  );
  assert.equal(
    hasUnansweredCustomerMessage({
      lastCustomerMessageAt: "2026-12-16T10:00:00.000Z",
      lastStaffMessageAt: "2026-12-16T10:05:00.000Z",
    }),
    false
  );
  assert.equal(
    hasUnansweredCustomerMessage({
      lastCustomerMessageAt: null,
      lastStaffMessageAt: "2026-12-16T10:05:00.000Z",
    }),
    false
  );
});

test("optimistic send & echo deduplication keep chat thread clean with zero duplicate bubbles", () => {
  const initial: AccountChatInboxResponse = {
    channel: "whatsapp",
    transportConfigured: true,
    transportProviderLabel: "WhatsApp Business (Chakra Coexistence)",
    suggestedPhones: [],
    availableLineGroups: [],
    threads: [
      {
        id: "th-1",
        platform: "WHATSAPP_COEX",
        externalThreadId: "+4522109600",
        displayName: "Client DK",
        phoneE164: "+4522109600",
        companyId: "comp-1",
        pinnedOpportunityId: "deal-1",
        pinnedOpportunityTopic: "Order #1",
        lastMessageAt: "2026-12-16T08:00:00.000Z",
        lastCustomerMessageAt: "2026-12-16T08:00:00.000Z",
        lastStaffMessageAt: null,
        messages: [],
      },
    ],
  };

  const opt: AccountChatMessageDTO = {
    id: "opt-1",
    threadId: "th-1",
    externalMessageId: "opt-1",
    direction: "OUTBOUND_CRM",
    senderType: "STAFF",
    senderDisplayName: "You",
    messageType: "TEXT",
    textContent: "We will ship tomorrow",
    transcriptOrOcr: null,
    mediaMimeType: null,
    occurredAt: "2026-12-16T09:00:00.000Z",
    isOptimistic: true,
  };

  const afterOpt = appendOptimisticChatMessage(initial, "th-1", opt);
  assert.equal(afterOpt?.threads[0].messages.length, 1);
  assert.equal(afterOpt?.threads[0].messages[0].isOptimistic, true);

  // Suppose webhook echo already landed with same wamid before reconcile runs
  const withEcho: AccountChatInboxResponse = {
    ...afterOpt!,
    threads: [
      {
        ...afterOpt!.threads[0],
        messages: [
          ...afterOpt!.threads[0].messages,
          {
            ...opt,
            id: "db-echo-1",
            externalMessageId: "wamid.HBgM123",
            direction: "OUTBOUND_ECHO",
            isOptimistic: false,
          },
        ],
      },
    ],
  };

  const persisted: AccountChatMessageDTO = {
    ...opt,
    id: "db-1",
    externalMessageId: "wamid.HBgM123",
    senderDisplayName: "Light",
    isOptimistic: false,
  };

  const reconciled = reconcileSentChatMessage(withEcho, "th-1", "opt-1", persisted);
  assert.equal(reconciled?.threads[0].messages.length, 1);
  assert.equal(reconciled?.threads[0].messages[0].id, "db-1");
  assert.equal(reconciled?.threads[0].messages[0].externalMessageId, "wamid.HBgM123");
});

test("mapChakraHistoryMessage maps INBOUND, OUTBOUND, media, and skips noise cleanly", () => {
  const inbound = mapChakraHistoryMessage(
    {
      id: "uuid-1",
      externalId: "wamid.HBgLMTI4OTYzODY2NjYVAgA=",
      direction: "INBOUND",
      dataType: "text",
      text: "Good morning",
      body: { body: "Good morning\nAny update on the order?" },
      timestamp: 1797309037000,
    },
    "Ahmed Maasher"
  );
  assert.ok(inbound);
  assert.equal(inbound.externalMessageId, "wamid.HBgLMTI4OTYzODY2NjYVAgA=");
  assert.equal(inbound.direction, "INBOUND");
  assert.equal(inbound.senderType, "CUSTOMER");
  assert.equal(inbound.senderDisplayName, "Ahmed Maasher");
  assert.equal(inbound.textContent, "Good morning\nAny update on the order?");
  assert.equal(inbound.occurredAt.getTime(), 1797309037000);

  const outbound = mapChakraHistoryMessage(
    {
      id: "uuid-2",
      externalId: "wamid.OUT123",
      direction: "OUTBOUND",
      dataType: "document",
      body: { id: "1129987973411038", filename: "PI-2026.pdf", caption: "Updated invoice" },
      inReplyTo: "uuid-1",
      timestamp: 1719823456, // seconds format
    },
    "Ahmed Maasher",
    new Map([["uuid-1", "wamid.HBgLMTI4OTYzODY2NjYVAgA="]])
  );
  assert.ok(outbound);
  assert.equal(outbound.direction, "OUTBOUND_ECHO");
  assert.equal(outbound.senderType, "STAFF");
  assert.equal(outbound.messageType, "FILE");
  assert.equal(outbound.textContent, "[File: PI-2026.pdf] Updated invoice");
  assert.equal(outbound.mediaUrl, "wa-media:1129987973411038");
  assert.equal(outbound.replyToExternalMessageId, "wamid.HBgLMTI4OTYzODY2NjYVAgA=");
  assert.equal(outbound.occurredAt.getTime(), 1719823456000);

  const skippedErr = mapChakraHistoryMessage(
    { id: "uuid-3", dataType: "error", text: "This message is unavailable." },
    "Ahmed Maasher"
  );
  assert.equal(skippedErr, null);
});

test("isCourtesyOnlyMessage filters pure thank-you/closings at 0 tokens while keeping actionable requests", () => {
  // Pure courtesy / acknowledgments -> true (suppress alert)
  assert.equal(isCourtesyOnlyMessage("ขอบคุณครับ"), true);
  assert.equal(isCourtesyOnlyMessage("ขอบคุณมากเลยนะครับสำหรับข้อมูลและการดูแลอย่างดีครับ"), true);
  assert.equal(isCourtesyOnlyMessage("รับทราบครับ ขอบคุณมาก"), true);
  assert.equal(isCourtesyOnlyMessage("Thank you!"), true);
  assert.equal(isCourtesyOnlyMessage("Thank you so much for your quick response, really appreciate it!"), true);
  assert.equal(isCourtesyOnlyMessage("Noted with thanks"), true);
  assert.equal(isCourtesyOnlyMessage("Received with thanks, have a nice weekend"), true);
  assert.equal(isCourtesyOnlyMessage("👍🙏"), true);
  assert.equal(isCourtesyOnlyMessage("谢谢，收到了"), true);
  assert.equal(isCourtesyOnlyMessage(null, "STICKER"), true);

  // Actionable requests, questions, numbers, greetings, confirmations, attachments -> false (MUST alert)
  assert.equal(isCourtesyOnlyMessage("Thank you, when will the container ship?"), false);
  assert.equal(isCourtesyOnlyMessage("ขอบคุณครับ ขอราคา 500 ชิ้นด้วยนะครับ"), false);
  assert.equal(isCourtesyOnlyMessage("Ok, please send the PI"), false);
  assert.equal(isCourtesyOnlyMessage("Thanks! I just transferred the deposit"), false);
  assert.equal(isCourtesyOnlyMessage("สวัสดีครับ"), false);
  assert.equal(isCourtesyOnlyMessage("Hello"), false);
  assert.equal(isCourtesyOnlyMessage("Yes"), false);
  assert.equal(isCourtesyOnlyMessage("ตกลงครับ"), false);
  assert.equal(isCourtesyOnlyMessage("Thanks", "IMAGE"), false);
  assert.equal(isCourtesyOnlyMessage("Thank you", "FILE"), false);
  assert.equal(isCourtesyOnlyMessage("A".repeat(170)), false);

  // hasUnansweredCustomerMessage respects courtesy-only messages when supplied
  assert.equal(
    hasUnansweredCustomerMessage({
      lastCustomerMessageAt: "2026-12-16T10:00:00.000Z",
      lastStaffMessageAt: "2026-12-16T09:00:00.000Z",
      messages: [
        {
          senderType: "CUSTOMER",
          occurredAt: "2026-12-16T10:00:00.000Z",
          textContent: "ขอบคุณมากครับ 🙏",
          messageType: "TEXT",
        },
      ],
    }),
    false
  );
  assert.equal(
    hasUnansweredCustomerMessage({
      lastCustomerMessageAt: "2026-12-16T10:05:00.000Z",
      lastStaffMessageAt: "2026-12-16T09:00:00.000Z",
      messages: [
        {
          senderType: "CUSTOMER",
          occurredAt: "2026-12-16T10:00:00.000Z",
          textContent: "Please send PI for 2 containers",
          messageType: "TEXT",
        },
        {
          senderType: "CUSTOMER",
          occurredAt: "2026-12-16T10:05:00.000Z",
          textContent: "Thank you!",
          messageType: "TEXT",
        },
      ],
    }),
    true
  );
});
