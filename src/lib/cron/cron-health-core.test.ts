import test from "node:test";
import assert from "node:assert/strict";
import {
  CRON_JOBS_REGISTRY,
  evaluateCronHealthSnapshot,
  parseCronHealthRegistry,
  upsertCronHeartbeatEntry,
} from "./cron-health-core";

test("cron-health-core: classifies HEALTHY, STALE, ERROR, and NEVER_RUN accurately", () => {
  const now = new Date("2026-12-18T10:00:00.000Z");

  let map = parseCronHealthRegistry(null);
  map = upsertCronHeartbeatEntry(map, "export-gmail-watchdog", {
    status: "ok",
    durationMs: 1240,
    summary: "newReplies=2 inbound=5",
    now: new Date("2026-12-18T09:50:00.000Z"),
  });
  map = upsertCronHeartbeatEntry(map, "sale-ready-sla", {
    status: "ok",
    durationMs: 85,
    now: new Date("2026-12-18T09:00:00.000Z"), // 60m ago > 15m expectedMaxAgeMinutes
  });
  map = upsertCronHeartbeatEntry(map, "calendar-reminders", {
    status: "ok",
    durationMs: 420,
    now: new Date("2026-12-18T09:30:00.000Z"),
  });
  map = upsertCronHeartbeatEntry(map, "calendar-reminders", {
    status: "error",
    durationMs: 310,
    error: "Calendar dispatch timeout",
    now: new Date("2026-12-18T09:55:00.000Z"),
  });

  const roundtripped = parseCronHealthRegistry(JSON.stringify(map));
  const snapshot = evaluateCronHealthSnapshot(roundtripped, now);

  assert.equal(snapshot.jobs.length, CRON_JOBS_REGISTRY.length);
  assert.equal(snapshot.healthyCount, 1);
  assert.equal(snapshot.staleCount, 1);
  assert.equal(snapshot.errorCount, 1);
  assert.equal(snapshot.neverRunCount, CRON_JOBS_REGISTRY.length - 3);

  const gmailJob = snapshot.jobs.find((j) => j.id === "export-gmail-watchdog");
  assert.equal(gmailJob?.health, "HEALTHY");
  assert.equal(gmailJob?.ageMinutes, 10);
  assert.equal(gmailJob?.overdueByMinutes, null);

  const slaJob = snapshot.jobs.find((j) => j.id === "sale-ready-sla");
  assert.equal(slaJob?.health, "STALE");
  assert.equal(slaJob?.ageMinutes, 60);
  assert.equal(slaJob?.overdueByMinutes, 45);

  const reminderJob = snapshot.jobs.find((j) => j.id === "calendar-reminders");
  assert.equal(reminderJob?.health, "ERROR");
  assert.equal(reminderJob?.error, "Calendar dispatch timeout");
  assert.equal(reminderJob?.lastSuccessAt, "2026-12-18T09:30:00.000Z");
});

test("cron-health-core: recovers gracefully from malformed JSON and unknown job IDs", () => {
  assert.deepEqual(parseCronHealthRegistry("not-json{"), {});
  const cleaned = parseCronHealthRegistry(
    JSON.stringify({
      unknown_job: { status: "ok", lastRunAt: "2026-12-18T00:00:00.000Z" },
      archive: { status: "skipped", lastRunAt: "2026-12-18T00:00:00.000Z", durationMs: 12 },
    })
  );
  assert.equal("unknown_job" in cleaned, false);
  assert.equal(cleaned.archive?.status, "skipped");
});
