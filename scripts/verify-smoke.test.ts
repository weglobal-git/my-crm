import test from "node:test";
import assert from "node:assert/strict";
import {
  evaluateSmokeResponse,
  SMOKE_API_AUTH_CHECKS,
  SMOKE_PAGE_CHECKS,
} from "./verify-smoke.mjs";

test("verify-smoke: flags 5xx server errors and Next.js crash markers", () => {
  const pageCheck = SMOKE_PAGE_CHECKS[0];
  assert.equal(evaluateSmokeResponse(pageCheck, { status: 200, body: "<html>OK</html>" }).ok, true);
  assert.equal(evaluateSmokeResponse(pageCheck, { status: 500, body: "Internal Server Error" }).ok, false);
  assert.equal(
    evaluateSmokeResponse(pageCheck, {
      status: 200,
      body: "<html><div id='__next_error__'></div></html>",
    }).ok,
    false
  );
});

test("verify-smoke: enforces unauth API boundary status codes strictly", () => {
  const cronHealthCheck = SMOKE_API_AUTH_CHECKS.find((c) => c.path === "/api/system/cron-health");
  assert.ok(cronHealthCheck);
  assert.equal(evaluateSmokeResponse(cronHealthCheck, { status: 403, body: "{}" }).ok, true);
  assert.equal(evaluateSmokeResponse(cronHealthCheck, { status: 200, body: "{}" }).ok, false);

  const storageCheck = SMOKE_API_AUTH_CHECKS.find((c) => c.path === "/api/system/storage");
  assert.ok(storageCheck);
  assert.equal(evaluateSmokeResponse(storageCheck, { status: 401, body: "{}" }).ok, true);
  assert.equal(evaluateSmokeResponse(storageCheck, { status: 200, body: "{}" }).ok, false);
});

test("verify-smoke: validates JSON payloads for authenticated health endpoints", () => {
  const authCheck = {
    name: "cron-health",
    path: "/api/system/cron-health",
    allowedStatuses: [200],
    validateJson: (json: { jobs?: unknown[] }) =>
      json?.jobs?.length === 8 ? null : "wrong count",
  };
  assert.equal(
    evaluateSmokeResponse(authCheck, {
      status: 200,
      body: JSON.stringify({ success: true, jobs: new Array(8).fill({}) }),
    }).ok,
    true
  );
  assert.equal(
    evaluateSmokeResponse(authCheck, { status: 200, body: JSON.stringify({ success: true, jobs: [] }) }).ok,
    false
  );
  assert.equal(evaluateSmokeResponse(authCheck, { status: 200, body: "not-json" }).ok, false);
});
