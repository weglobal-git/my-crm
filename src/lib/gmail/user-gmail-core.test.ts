import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  ALLOWED_COMPANY_GMAIL_DOMAIN,
  TEAM_EXPORT_GMAIL_EMAIL,
  buildDefaultSignatureForUser,
  buildMyGmailAuthHref,
  canUserUseCompanyGmail,
  isAllowedCompanyGmailEmail,
  normalizeGmailSenderMode,
  parseStoredUserSignature,
  resolveHybridReplySafetyHeaders,
  resolveSafeGmailThreadId,
} from "./user-gmail-core";
import {
  decodeGmailOAuthState,
  encodeGmailOAuthState,
} from "./account-gmail-core";

describe("Model C: user-gmail-core strict policy", () => {
  it("allows ONLY @carebeau-enjoy.com addresses and rejects all external/spoofed emails", () => {
    assert.equal(ALLOWED_COMPANY_GMAIL_DOMAIN, "carebeau-enjoy.com");
    assert.equal(isAllowedCompanyGmailEmail("export@carebeau-enjoy.com"), true);
    assert.equal(isAllowedCompanyGmailEmail("SALESEXPORT@CAREBEAU-ENJOY.COM"), true);
    assert.equal(isAllowedCompanyGmailEmail("  kasama@carebeau-enjoy.com  "), true);

    assert.equal(isAllowedCompanyGmailEmail("jakkaphan.jindarug@gmail.com"), false);
    assert.equal(isAllowedCompanyGmailEmail("weglobal.server@gmail.com"), false);
    assert.equal(isAllowedCompanyGmailEmail("user@carebeau-enjoy.com.evil.com"), false);
    assert.equal(isAllowedCompanyGmailEmail("user@sub.carebeau-enjoy.com"), false);
    assert.equal(isAllowedCompanyGmailEmail("user@notcarebeau-enjoy.com"), false);
    assert.equal(isAllowedCompanyGmailEmail("@carebeau-enjoy.com"), false);
    assert.equal(isAllowedCompanyGmailEmail("bad space@carebeau-enjoy.com"), false);
    assert.equal(isAllowedCompanyGmailEmail(""), false);
    assert.equal(isAllowedCompanyGmailEmail(null), false);
  });

  it("encodes and decodes mode=user vs mode=shared OAuth state safely", () => {
    const userState = encodeGmailOAuthState({
      mode: "user",
      returnTo: "/profile?tab=gmail",
    });
    const decodedUser = decodeGmailOAuthState(userState);
    assert.equal(decodedUser.mode, "user");
    assert.equal(decodedUser.returnTo, "/profile?tab=gmail");

    const legacyState = encodeGmailOAuthState({
      slot: "secondary",
      returnTo: "/pipeline",
    });
    const decodedLegacy = decodeGmailOAuthState(legacyState);
    assert.equal(decodedLegacy.mode, "shared");
    assert.equal(decodedLegacy.slot, "secondary");
    assert.equal(decodedLegacy.returnTo, "/pipeline");

    // Reject open-redirect returnTo in buildMyGmailAuthHref
    assert.equal(
      buildMyGmailAuthHref("https://evil.example/steal"),
      "/api/plan/gmail/auth?mode=user&returnTo=%2Fradar%3Fview%3Dtracking"
    );
  });

  it("preserves Gmail threadId ONLY when replying from the same mailbox (prevents cross-mailbox 404)", () => {
    assert.equal(
      resolveSafeGmailThreadId({
        threadId: "thread_123",
        threadOwnerEmail: "salesexport@carebeau-enjoy.com",
        senderEmail: "SALESEXPORT@carebeau-enjoy.com",
      }),
      "thread_123"
    );
    assert.equal(
      resolveSafeGmailThreadId({
        threadId: "thread_123",
        threadOwnerEmail: "export@carebeau-enjoy.com",
        senderEmail: "salesexport@carebeau-enjoy.com",
      }),
      null
    );
    assert.equal(
      resolveSafeGmailThreadId({
        threadId: "thread_123",
        threadOwnerEmail: null,
        senderEmail: "salesexport@carebeau-enjoy.com",
      }),
      null
    );
  });

  it("generates distinct personal signature defaults per @carebeau-enjoy.com staff member", () => {
    const exportSig = buildDefaultSignatureForUser({
      fullName: "BOY",
      emailAddress: "export@carebeau-enjoy.com",
    });
    assert.equal(exportSig.fullName, "Mr. Jakkaphan Jindarug");
    assert.equal(exportSig.email, "export@carebeau-enjoy.com");

    const yuiSig = buildDefaultSignatureForUser({
      fullName: "YUI",
      emailAddress: "salesexport@carebeau-enjoy.com",
    });
    assert.equal(yuiSig.fullName, "YUI");
    assert.equal(yuiSig.email, TEAM_EXPORT_GMAIL_EMAIL);
    assert.equal(yuiSig.jobTitle, "Export Sales");
    assert.equal(yuiSig.mobile, "");
    assert.equal(yuiSig.companyName, "SB INTERLAB CO.,LTD");

    const parsed = parseStoredUserSignature(
      { enabled: false, fullName: "Ms. Yui", mobile: "(+66) 99-999-9999" },
      { fullName: "YUI", emailAddress: "salesexport@carebeau-enjoy.com" }
    );
    assert.equal(parsed.enabled, false);
    assert.equal(parsed.fullName, "Ms. Yui");
    assert.equal(parsed.mobile, "(+66) 99-999-9999");
    assert.equal(parsed.email, TEAM_EXPORT_GMAIL_EMAIL);
  });

  it("enforces Hybrid Team Inbox access and Reply-To/Cc safety net", () => {
    assert.equal(normalizeGmailSenderMode(undefined), "team");
    assert.equal(normalizeGmailSenderMode("team"), "team");
    assert.equal(normalizeGmailSenderMode("personal"), "personal");

    // @carebeau-enjoy.com login unlocks Team Inbox; personal @gmail.com stays blocked
    assert.equal(
      canUserUseCompanyGmail({ userLoginEmail: "salesexport@carebeau-enjoy.com" }),
      true
    );
    assert.equal(
      canUserUseCompanyGmail({ userLoginEmail: "jakkaphan.jindarug@gmail.com" }),
      false
    );
    assert.equal(
      canUserUseCompanyGmail({
        userLoginEmail: "jakkaphan.jindarug@gmail.com",
        connectedPersonalEmail: "export@carebeau-enjoy.com",
      }),
      true
    );

    // Sending via Team Inbox (export@) does NOT self-CC or set redundant Reply-To
    const teamHeaders = resolveHybridReplySafetyHeaders({
      senderMode: "team",
      senderEmail: "export@carebeau-enjoy.com",
      teamInboxEmail: "export@carebeau-enjoy.com",
      existingTo: ["buyer@acme.com"],
      existingCc: ["partner@acme.com"],
    });
    assert.equal(teamHeaders.replyTo, null);
    assert.deepEqual(teamHeaders.cc, ["partner@acme.com"]);

    // Sending via Personal (salesexport@) auto-sets Reply-To & Cc to export@carebeau-enjoy.com
    const personalHeaders = resolveHybridReplySafetyHeaders({
      senderMode: "personal",
      senderEmail: "salesexport@carebeau-enjoy.com",
      teamInboxEmail: "export@carebeau-enjoy.com",
      existingTo: ["buyer@acme.com"],
      existingCc: ["partner@acme.com"],
    });
    assert.equal(personalHeaders.replyTo, "export@carebeau-enjoy.com");
    assert.deepEqual(personalHeaders.cc, [
      "partner@acme.com",
      "export@carebeau-enjoy.com",
    ]);
    assert.deepEqual(personalHeaders.bcc, []);

    // Cold outreach mode keeps 1-to-1 clean (no visible team Cc) while routing via silent Bcc
    const coldHeaders = resolveHybridReplySafetyHeaders({
      senderMode: "personal",
      senderEmail: "salesexport@carebeau-enjoy.com",
      teamInboxEmail: "export@carebeau-enjoy.com",
      existingTo: ["buyer@acme.com"],
      existingCc: [],
      existingBcc: [],
      suppressTeamCc: true,
    });
    assert.equal(coldHeaders.replyTo, "export@carebeau-enjoy.com");
    assert.deepEqual(coldHeaders.cc, []);
    assert.deepEqual(coldHeaders.bcc, ["export@carebeau-enjoy.com"]);
  });
});
