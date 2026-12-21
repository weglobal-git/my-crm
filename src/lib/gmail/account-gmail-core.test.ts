import assert from "node:assert/strict";
import test from "node:test";
import {
  appendQueryParamsToPath,
  buildAccountGmailSearchQuery,
  collectAccountEmailTargets,
  decodeGmailOAuthState,
  deduplicateEntityGmailMessages,
  encodeGmailOAuthState,
  groupAccountGmailThreads,
  mergeAndDeduplicateMailboxMessages,
  resolveAccountReplyDraftContext,
  resolveCrossMailboxUnansweredTargets,
  sanitizeGmailReturnTo,
  type AccountGmailMessageDTO,
} from "./account-gmail-core";

test("OAuth state encodes/decodes primary & secondary slots and blocks open redirects", () => {
  const encoded = encodeGmailOAuthState({
    slot: "secondary",
    returnTo: "/pipeline?tab=workspace",
  });
  const decoded = decodeGmailOAuthState(encoded);
  assert.deepEqual(decoded, {
    mode: "shared",
    slot: "secondary",
    returnTo: "/pipeline?tab=workspace",
  });

  // Open-redirect attempts must sanitize back to safe default
  assert.equal(sanitizeGmailReturnTo("https://evil.com/phish"), "/radar?view=tracking");
  assert.equal(sanitizeGmailReturnTo("//evil.com"), "/radar?view=tracking");
  assert.equal(sanitizeGmailReturnTo("/\\evil.com"), "/radar?view=tracking");
  assert.equal(
    decodeGmailOAuthState("not-valid-base64!!!").returnTo,
    "/radar?view=tracking"
  );

  // Appending query params preserves existing params
  assert.equal(
    appendQueryParamsToPath("/radar?view=tracking", { gmail: "connected", slot: "primary" }),
    "/radar?view=tracking&gmail=connected&slot=primary"
  );
  assert.equal(
    appendQueryParamsToPath("/pipeline", { gmail: "connected", slot: "secondary" }),
    "/pipeline?gmail=connected&slot=secondary"
  );
});

test("collectAccountEmailTargets excludes internal @carebeau-enjoy.com & generic domains from corporateDomains", () => {
  const targets = collectAccountEmailTargets({
    companyEmail: "buyer@jnvtrading.com",
    companyEmails: ["salesexport@carebeau-enjoy.com", "personal.buyer@gmail.com"],
    contactEmails: ["Export@carebeau-enjoy.com", "ops@jnvtrading.com"],
    boundChannelEmails: ["director@jnvtrading.com"],
    exportEntityDomains: ["carebeau-enjoy.com", "gmail.com", "jnvgroup.co.th"],
    exportEntityWebsites: ["https://www.jnvtrading.com/about"],
    internalEmails: ["export@carebeau-enjoy.com", "salesexport@carebeau-enjoy.com"],
  });

  assert.deepEqual(targets.internalDomains, ["carebeau-enjoy.com"]);
  assert.deepEqual(targets.corporateDomains.sort(), ["jnvgroup.co.th", "jnvtrading.com"]);
  assert.ok(targets.externalEmails.includes("buyer@jnvtrading.com"));
  assert.ok(targets.externalEmails.includes("personal.buyer@gmail.com"));
  assert.ok(!targets.externalEmails.includes("salesexport@carebeau-enjoy.com"));
  assert.ok(!targets.externalEmails.includes("export@carebeau-enjoy.com"));

  const q = buildAccountGmailSearchQuery({
    externalEmails: targets.externalEmails,
    corporateDomains: targets.corporateDomains,
    keyword: "packing list",
  });
  assert.ok(q);
  // Corporate domain covered -> individual @jnvtrading.com emails omitted from redundant terms,
  // while generic @gmail.com buyer IS kept explicitly!
  assert.ok(q.includes("from:@jnvtrading.com"));
  assert.ok(q.includes("from:personal.buyer@gmail.com"));
  assert.ok(!q.includes("from:buyer@jnvtrading.com"));
  assert.ok(q.endsWith(" packing list"));
});

function makeMsg(overrides: Partial<AccountGmailMessageDTO>): AccountGmailMessageDTO {
  return {
    id: "m1",
    threadId: "t1",
    mailboxSlot: "primary",
    mailboxEmail: "export@carebeau-enjoy.com",
    direction: "RECEIVED",
    from: "Fon <fon@jnvtrading.com>",
    to: "export@carebeau-enjoy.com, salesexport@carebeau-enjoy.com",
    cc: "purchasing@jnvtrading.com",
    replyTo: null,
    subject: "Keratin Quotation Request",
    date: "2026-12-10T08:00:00.000Z",
    snippet: "Please send PI",
    bodyText: "Please send PI for Keratin Shampoo 400g.",
    messageIdHeader: "<msg-1@jnvtrading.com>",
    referencesHeader: null,
    isAutomatedNoise: false,
    attachmentNames: ["PO-001.pdf"],
    ...overrides,
  };
}

test("mergeAndDeduplicateMailboxMessages collapses duplicate Cc messages across export@ & salesexport@", () => {
  const mPrimary = makeMsg({
    id: "gmail-p-1",
    threadId: "thread-p-1",
    mailboxSlot: "primary",
    mailboxEmail: "export@carebeau-enjoy.com",
  });
  const mSecondary = makeMsg({
    id: "gmail-s-9",
    threadId: "thread-s-9",
    mailboxSlot: "secondary",
    mailboxEmail: "salesexport@carebeau-enjoy.com",
  });
  const mReplyFromSecondary = makeMsg({
    id: "gmail-s-10",
    threadId: "thread-s-9",
    mailboxSlot: "secondary",
    mailboxEmail: "salesexport@carebeau-enjoy.com",
    direction: "SENT",
    from: "salesexport@carebeau-enjoy.com",
    to: "fon@jnvtrading.com",
    subject: "Re: Keratin Quotation Request",
    date: "2026-12-10T09:30:00.000Z",
    messageIdHeader: "<msg-2@carebeau-enjoy.com>",
    referencesHeader: "<msg-1@jnvtrading.com>",
  });

  const merged = mergeAndDeduplicateMailboxMessages([
    mSecondary,
    mPrimary,
    mReplyFromSecondary,
  ]);
  assert.equal(merged.length, 2);
  assert.equal(merged[0].mailboxSlot, "primary");
  assert.deepEqual(merged[0].alsoSeenInMailboxes?.sort(), [
    "export@carebeau-enjoy.com",
    "salesexport@carebeau-enjoy.com",
  ]);

  const threads = groupAccountGmailThreads(merged);
  assert.equal(threads.length, 1);
  assert.equal(threads[0].messages.length, 2);
  assert.equal(threads[0].subject, "Keratin Quotation Request");
  assert.equal(threads[0].primaryMailboxSlot, "secondary");
});

test("resolveAccountReplyDraftContext drops mailbox-specific threadId when switching sender mailbox", () => {
  const inbound = makeMsg({
    id: "gmail-p-1",
    threadId: "thread-p-1",
    mailboxSlot: "primary",
    mailboxEmail: "export@carebeau-enjoy.com",
    from: "Fon <fon@jnvtrading.com>",
    to: "export@carebeau-enjoy.com, salesexport@carebeau-enjoy.com",
    cc: "director@jnvtrading.com",
  });

  const mailboxes = [
    { slot: "primary" as const, emailAddress: "export@carebeau-enjoy.com" },
    { slot: "secondary" as const, emailAddress: "salesexport@carebeau-enjoy.com" },
  ];

  // Same mailbox -> keeps threadId and excludes internal mailboxes from Reply All
  const sameMb = resolveAccountReplyDraftContext({
    targetMsg: inbound,
    selectedMailboxSlot: "primary",
    connectedMailboxes: mailboxes,
    fallbackEmail: "",
    fallbackSubject: "Fallback",
    replyAll: true,
  });
  assert.equal(sameMb.mailboxSlot, "primary");
  assert.equal(sameMb.threadId, "thread-p-1");
  assert.equal(sameMb.to, "fon@jnvtrading.com");
  assert.equal(sameMb.cc, "director@jnvtrading.com");
  assert.equal(sameMb.inReplyTo, "<msg-1@jnvtrading.com>");

  // Switched to secondary mailbox -> omits Gmail threadId (avoids 404), keeps RFC headers
  const crossMb = resolveAccountReplyDraftContext({
    targetMsg: inbound,
    selectedMailboxSlot: "secondary",
    connectedMailboxes: mailboxes,
    fallbackEmail: "",
    fallbackSubject: "Fallback",
    replyAll: false,
  });
  assert.equal(crossMb.mailboxSlot, "secondary");
  assert.equal(crossMb.threadId, null);
  assert.equal(crossMb.inReplyTo, "<msg-1@jnvtrading.com>");
  assert.equal(crossMb.references, "<msg-1@jnvtrading.com>");
  assert.equal(crossMb.subject, "Re: Keratin Quotation Request");
});

test("Gmail auto-forward (export@ -> salesexport@) never duplicates even if Message-ID is rewritten, and preserves true sender", () => {
  // 1) Auto-forwarded inbound copy whose Message-ID was rewritten by a mail relay (+12s delay)
  const originalInExport = makeMsg({
    id: "exp-1",
    mailboxSlot: "primary",
    mailboxEmail: "export@carebeau-enjoy.com",
    direction: "RECEIVED",
    from: "Buyer <buyer@acme.com>",
    to: "export@carebeau-enjoy.com",
    date: "2026-12-21T10:00:00.000Z",
    messageIdHeader: "<orig-1@acme.com>",
    bodyText: "Please send updated quotation for 2 containers.",
  });
  const forwardedInSales = makeMsg({
    id: "sales-1",
    mailboxSlot: "secondary",
    mailboxEmail: "salesexport@carebeau-enjoy.com",
    direction: "RECEIVED",
    from: "Buyer <buyer@acme.com>",
    to: "export@carebeau-enjoy.com",
    date: "2026-12-21T10:00:12.000Z",
    messageIdHeader: "<rewritten-relay-99@google.com>",
    bodyText: "Please send updated quotation for 2 containers.",
  });

  const mergedForward = mergeAndDeduplicateMailboxMessages([
    forwardedInSales,
    originalInExport,
  ]);
  assert.equal(mergedForward.length, 1);
  assert.equal(mergedForward[0].mailboxEmail, "export@carebeau-enjoy.com");
  assert.deepEqual(mergedForward[0].alsoSeenInMailboxes?.sort(), [
    "export@carebeau-enjoy.com",
    "salesexport@carebeau-enjoy.com",
  ]);

  // Same guarantee for Radar deduplicator
  const mergedRadar = deduplicateEntityGmailMessages([
    forwardedInSales,
    originalInExport,
  ]);
  assert.equal(mergedRadar.length, 1);

  // 2) YUI sends from salesexport@ and CCs export@ -> winner stays salesexport@ (true sender!)
  const sentByYui = makeMsg({
    id: "yui-sent-1",
    mailboxSlot: "secondary",
    mailboxEmail: "salesexport@carebeau-enjoy.com",
    direction: "SENT",
    from: "YUI <salesexport@carebeau-enjoy.com>",
    to: "buyer@acme.com",
    cc: "export@carebeau-enjoy.com",
    date: "2026-12-21T10:15:00.000Z",
    messageIdHeader: "<yui-reply-1@carebeau-enjoy.com>",
    bodyText: "Attached is your updated quotation.",
  });
  const ccCopyInExport = makeMsg({
    id: "exp-cc-1",
    mailboxSlot: "primary",
    mailboxEmail: "export@carebeau-enjoy.com",
    direction: "SENT",
    from: "YUI <salesexport@carebeau-enjoy.com>",
    to: "buyer@acme.com",
    cc: "export@carebeau-enjoy.com",
    date: "2026-12-21T10:15:02.000Z",
    messageIdHeader: "<yui-reply-1@carebeau-enjoy.com>",
    bodyText: "Attached is your updated quotation.",
  });
  const mergedSent = mergeAndDeduplicateMailboxMessages([sentByYui, ccCopyInExport]);
  assert.equal(mergedSent.length, 1);
  assert.equal(mergedSent[0].mailboxEmail, "salesexport@carebeau-enjoy.com");
});

test("resolveCrossMailboxUnansweredTargets clears export@ alert once salesexport@ replies", () => {
  const t1000 = Date.parse("2026-12-21T10:00:00.000Z");
  const t1015 = Date.parse("2026-12-21T10:15:00.000Z");
  const t1100 = Date.parse("2026-12-21T11:00:00.000Z");

  // export@ received at 10:00, salesexport@ replied at 10:15 -> NOT unanswered!
  const answered = resolveCrossMailboxUnansweredTargets({
    latestInboundByEmail: new Map([["buyer@acme.com", t1000]]),
    latestInboundByDomain: new Map([["acme.com", t1000]]),
    latestOutboundByEmail: new Map([["buyer@acme.com", t1015]]),
    latestOutboundByDomain: new Map([["acme.com", t1015]]),
  });
  assert.equal(answered.emails.has("buyer@acme.com"), false);
  assert.equal(answered.domains.has("acme.com"), false);

  // Customer replies again at 11:00 -> unanswered alert turns back ON!
  const newReply = resolveCrossMailboxUnansweredTargets({
    latestInboundByEmail: new Map([["buyer@acme.com", t1100]]),
    latestInboundByDomain: new Map([["acme.com", t1100]]),
    latestOutboundByEmail: new Map([["buyer@acme.com", t1015]]),
    latestOutboundByDomain: new Map([["acme.com", t1015]]),
  });
  assert.equal(newReply.emails.has("buyer@acme.com"), true);
  assert.equal(newReply.domains.has("acme.com"), true);
});
