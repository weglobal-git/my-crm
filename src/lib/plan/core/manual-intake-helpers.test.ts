import assert from "node:assert/strict";
import test from "node:test";
import { deriveManualIntakeHints } from "./manual-intake-helpers";

test("deriveManualIntakeHints: derives company name & website from corporate email alone", () => {
  const res = deriveManualIntakeHints({
    companyName: "",
    email: "info@nirvasian.com",
    website: "",
  });
  assert.equal(res.errorReason, null);
  assert.equal(res.companyName, "Nirvasian");
  assert.equal(res.website, "https://nirvasian.com");
  assert.equal(res.derivedFromEmailOrWebsite, true);
});

test("deriveManualIntakeHints: preserves explicit company name and fills website from corporate email", () => {
  const res = deriveManualIntakeHints({
    companyName: "Nirvasian Philippines Inc.",
    email: "info@nirvasian.com",
  });
  assert.equal(res.companyName, "Nirvasian Philippines Inc.");
  assert.equal(res.website, "https://nirvasian.com");
  assert.equal(res.derivedFromEmailOrWebsite, false);
});

test("deriveManualIntakeHints: rejects free gmail address when company name is missing", () => {
  const res = deriveManualIntakeHints({
    companyName: "",
    email: "buyer123@gmail.com",
  });
  assert.equal(res.companyName, null);
  assert.ok(res.errorReason?.includes("Company Name"));
});
