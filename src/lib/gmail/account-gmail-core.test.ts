import assert from "node:assert/strict";
import test from "node:test";
import {
  appendQueryParamsToPath,
  buildAccountGmailSearchQuery,
  buildAdditionalGmailThreadsIndex,
  collectAccountEmailTargets,
  decodeGmailOAuthState,
  deduplicateEntityGmailMessages,
  encodeGmailOAuthState,
  extractKeywordCenteredExcerpt,
  groupAccountGmailThreads,
  mergeAndDeduplicateMailboxMessages,
  resolveAccountReplyDraftContext,
  resolveCrossMailboxUnansweredTargets,
  sanitizeGmailReturnTo,
  selectRelevantThreadMessagesForQuery,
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

test("buildAccountGmailSearchQuery wraps OR synonym queries and selectRelevantThreadMessagesForQuery retains matching older messages in 19-msg threads", () => {
  const q = buildAccountGmailSearchQuery({
    externalEmails: ["genaorient@gmail.com"],
    corporateDomains: [],
    keyword: "electricity OR power OR blackout OR war OR missile",
  });
  assert.equal(
    q,
    "(from:genaorient@gmail.com OR to:genaorient@gmail.com) (electricity OR power OR blackout OR war OR missile)"
  );

  // Simulate a 19-message Gmail thread where message #11 (Dec 1) mentions Odesa missile & no electricity
  const messages: AccountGmailMessageDTO[] = Array.from({ length: 19 }, (_, idx) =>
    makeMsg({
      id: `m-${idx + 1}`,
      date: new Date(Date.UTC(2026, 10, 21 + idx, 10, 0, 0)).toISOString(),
      subject: "Orders 15 and 16",
      bodyText:
        idx === 10
          ? "The fact is that my city, Odesa, is currently being subjected to frequent missile and drone attacks by Russia. We often have no electricity."
          : `Routine shipment update #${idx + 1}`,
      snippet: idx === 10 ? "Odesa missile and drone attacks, no electricity" : `Update #${idx + 1}`,
    })
  );

  const selected = selectRelevantThreadMessagesForQuery(
    messages,
    "electricity OR power OR blackout OR war OR missile",
    5
  );
  const selectedIds = selected.map((m) => m.id);
  assert.ok(selectedIds.includes("m-11"), "Expected older matching Dec 1 message to be retained");
  assert.ok(selectedIds.includes("m-18"), "Expected second-to-last message for latest context");
  assert.ok(selectedIds.includes("m-19"), "Expected latest message for latest context");
  assert.equal(selectedIds.length, 3);
});

test("extractKeywordCenteredExcerpt centers on deep matches inside 3,500-char emails & handles plural/stem forms", () => {
  const longHeader = "SKU Line Item Details: ".repeat(110); // ~2,530 chars
  const buriedFact =
    "By the way, Odesa faced another missile attack overnight so we have a blackout and no electricity in the office today.";
  const tail = " Please confirm loading schedule for next month.".repeat(20);
  const fullBody = `${longHeader}\n\n${buriedFact}\n\n${tail}`;

  // Plural query "blackouts OR attacks" should match singular "blackout" / "attack" at char ~2,550!
  const centered = extractKeywordCenteredExcerpt(fullBody, "blackouts OR attacks", 1200);
  assert.ok(centered.includes("missile attack"), "Expected buried match to survive truncation");
  assert.ok(centered.includes("no electricity"), "Expected surrounding context to survive");
  assert.ok(centered.startsWith("..."), "Expected leading ellipsis for centered window");
  assert.ok(centered.length <= 1206, `Expected bounded window, got ${centered.length}`);

  // Fallback without query preserves opening 1,200 chars cleanly
  const fallback = extractKeywordCenteredExcerpt(fullBody, null, 1200);
  assert.equal(fallback, fullBody.slice(0, 1200));

  // Multi-window mode: distant matches at BOTH start (~250) AND end (~3,100) of 4,000-char email
  const multiBody = `${"Intro ".repeat(35)}Early blackout in Odesa affected factory schedule. ${"Filler line item specification details. ".repeat(65)}Second blackout power outage reported again this week.${" Closing note.".repeat(15)}`;
  const multiSlice = extractKeywordCenteredExcerpt(multiBody, "blackout OR outage", 1200);
  assert.ok(multiSlice.includes("Early blackout"), "Expected first distant match to be retained");
  assert.ok(multiSlice.includes("Second blackout"), "Expected second distant match to be retained");
  assert.ok(multiSlice.includes("[...]"), "Expected multi-window separator");
  assert.ok(multiSlice.length <= 1225, `Expected bounded multi-window length, got ${multiSlice.length}`);
});

test("buildAdditionalGmailThreadsIndex returns 0 items for <=6 threads and indexes #7..#15 cleanly", () => {
  const mkThreads = (count: number) =>
    groupAccountGmailThreads(
      Array.from({ length: count }, (_, idx) =>
        makeMsg({
          id: `t-msg-${idx + 1}`,
          threadId: `thread-${idx + 1}`,
          subject: `Order #${idx + 1}`,
          date: new Date(Date.UTC(2026, 11, 20 - idx, 10, 0, 0)).toISOString(),
          messageIdHeader: `<msg-thread-${idx + 1}@acme.com>`,
          snippet: `Summary snippet for Order #${idx + 1}`,
        })
      )
    );

  // <= 6 threads -> empty overflow index (0 duplicate tokens)
  const small = buildAdditionalGmailThreadsIndex(mkThreads(6), (d) => d.toISOString(), 6, 15);
  assert.equal(small.length, 0);

  // 12 threads -> threads #7..#12 indexed cleanly
  const overflow = buildAdditionalGmailThreadsIndex(mkThreads(12), (d) => d.toISOString(), 6, 15);
  assert.equal(overflow.length, 6);
  assert.equal(overflow[0].subject, "Order #7");
  assert.equal(overflow[5].subject, "Order #12");
  assert.ok(overflow[0].latestSnippet.includes("Order #7"));
});
