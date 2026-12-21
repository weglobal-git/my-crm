import assert from "node:assert/strict";
import test from "node:test";
import {
  MAX_STORED_SKIPPED_GMAIL_NOISE_IDS,
  mergeSkippedGmailNoiseIds,
  parseSkippedGmailNoiseIds,
} from "./gmail-noise-skip";

test("gmail-noise-skip: deduplicates skipped OOO IDs and caps rolling history", () => {
  const parsed = parseSkippedGmailNoiseIds(
    JSON.stringify({ ids: ["msg_1", "msg_2", "", null, 42] })
  );
  assert.deepEqual(parsed, ["msg_1", "msg_2"]);

  const merged = mergeSkippedGmailNoiseIds(["msg_1", "msg_2"], ["msg_2", "msg_3"]);
  assert.deepEqual(merged, ["msg_1", "msg_2", "msg_3"]);

  const many = Array.from({ length: 620 }, (_, i) => `msg_${i}`);
  const capped = mergeSkippedGmailNoiseIds([], many);
  assert.equal(capped.length, MAX_STORED_SKIPPED_GMAIL_NOISE_IDS);
  assert.equal(capped[0], "msg_120");
  assert.equal(capped[capped.length - 1], "msg_619");
});
