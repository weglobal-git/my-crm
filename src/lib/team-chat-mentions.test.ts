import test from "node:test";
import assert from "node:assert/strict";
import {
  buildTeamChatRealtimePayload,
  extractMentionedDepartmentIds,
  extractMentionedUserIds,
  formatDepartmentMentionToken,
  formatMentionToken,
  MAX_TEAM_CHAT_PUSHER_BYTES,
  parseMentionSegments,
  splitMessageAttachments,
  stripMentionMarkupForPreview,
} from "./team-chat-mentions";

test("formatMentionToken sanitizes brackets and produces canonical syntax", () => {
  assert.equal(
    formatMentionToken("Factory Test", "user_123"),
    "@[Factory Test](user_123)"
  );
  assert.equal(formatMentionToken("A[B]C", "u-9"), "@[ABC](u-9)");
  assert.equal(
    formatDepartmentMentionToken("Factory", "dept_fac1"),
    "@[Factory](dept:dept_fac1)"
  );
});

test("extractMentionedUserIds & extractMentionedDepartmentIds separate and deduplicate cleanly", () => {
  const msg =
    "Hi @[Factory](dept:dept_fac1) @[Factory Test](u_fac1) and @[Warehouse](dept:dept_wh1), cc @[Factory](dept:dept_fac1) @[Warehouse Test](u_wh1)";
  assert.deepEqual(extractMentionedUserIds(msg), ["u_fac1", "u_wh1"]);
  assert.deepEqual(extractMentionedDepartmentIds(msg), [
    "dept_fac1",
    "dept_wh1",
  ]);
  assert.deepEqual(extractMentionedUserIds("Plain message without mentions"), []);
  assert.deepEqual(extractMentionedDepartmentIds("Plain message"), []);
});

test("parseMentionSegments preserves text order and distinguishes member vs department pills", () => {
  const segments = parseMentionSegments(
    "Check @[Factory](dept:d_fac) ETA please @[BOY](u_sale1)!"
  );
  assert.deepEqual(segments, [
    { type: "text", value: "Check " },
    { type: "dept_mention", name: "Factory", departmentId: "d_fac" },
    { type: "text", value: " ETA please " },
    { type: "mention", name: "BOY", userId: "u_sale1" },
    { type: "text", value: "!" },
  ]);
});

test("stripMentionMarkupForPreview converts both member and department tokens into readable @Name", () => {
  assert.equal(
    stripMentionMarkupForPreview(
      "Please check @[Warehouse](dept:d_wh) and @[Warehouse Test](u_wh1) today"
    ),
    "Please check @Warehouse and @Warehouse Test today"
  );
});

test("splitMessageAttachments separates editable text from preserved attachment blocks", () => {
  const raw =
    "เช็คไฟล์แนบด้วยครับ @[Factory](dept:d_fac)\n[ATTACHMENT:https://cdn.example.com/a.webp|a.webp|image/webp]\n[ATTACHMENT:https://cdn.example.com/b.pdf|b.pdf|application/pdf]";
  const split = splitMessageAttachments(raw);
  assert.equal(split.textBody, "เช็คไฟล์แนบด้วยครับ @[Factory](dept:d_fac)");
  assert.equal(
    split.attachmentSuffix,
    "\n[ATTACHMENT:https://cdn.example.com/a.webp|a.webp|image/webp]\n[ATTACHMENT:https://cdn.example.com/b.pdf|b.pdf|application/pdf]"
  );
  assert.equal(
    `${split.textBody}${split.attachmentSuffix}`.trim(),
    raw
  );
});

test("buildTeamChatRealtimePayload keeps compact messages inline and falls back to requiresRefetch on oversized Thai UTF-8 payloads", () => {
  const smallPayload = buildTeamChatRealtimePayload({
    action: "TEAM_CHAT_ADDED",
    dealId: "deal-1",
    message: { id: "msg-1", content: "สวัสดีทีมครับ" },
    clientMessageId: "temp-1",
    mentionedUserIds: ["u-1"],
  });
  assert.equal(smallPayload.requiresRefetch, undefined);
  assert.deepEqual(smallPayload.message, { id: "msg-1", content: "สวัสดีทีมครับ" });

  // 3,500 Thai chars = ~10,500 UTF-8 bytes (> MAX_TEAM_CHAT_PUSHER_BYTES)
  const hugeThaiText = "ทดสอบข้อความภาษาไทย".repeat(220);
  const hugePayload = buildTeamChatRealtimePayload({
    action: "TEAM_CHAT_ADDED",
    dealId: "deal-1",
    message: { id: "msg-2", content: hugeThaiText },
    clientMessageId: "temp-2",
    mentionedUserIds: ["u-1", "u-2"],
  });
  assert.equal(hugePayload.requiresRefetch, true);
  assert.equal(hugePayload.message, undefined);
  assert.equal(hugePayload.messageId, "msg-2");
  assert.deepEqual(hugePayload.mentionedUserIds, ["u-1", "u-2"]);
  const bytes = new TextEncoder().encode(JSON.stringify(hugePayload)).length;
  assert.ok(bytes < MAX_TEAM_CHAT_PUSHER_BYTES);
});
