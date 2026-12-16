import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildCompactInboundLeadPrompt,
  computeEditDiffSignificance,
  computeInboundQueuePriority,
  detectTeamRepliedInThread,
  estimateGeminiFlashLiteCostUsd,
  estimateTargetedRecheckCost,
  extractAttachmentFilenames,
  isActionableReplyCategory,
  isWebflowContactFormEmail,
  parseWebflowContactFormBody,
  resolveCountryNameToIso2,
  shouldSkipInboundZeroToken,
} from "./inbound-lead-triage";

const SAMPLE_OLGA_WEBFLOW_BODY = `You just received a new form submission on your website carebeau-enjoy.
First Name: Olga
Last Name: Pavlova
Email: pavlovaolga0503@gmail.com
Phone: +79117434570
Company Name:
form-id: 09122026-160831356-281245
Country: Vietnam
Topic: Distributor/Reseller
Message: Hello! I absolutely love your colored hair cream! Could you please let me know the shipping cost for: 10 units of Hair Care: Carebeau Galaxy Hair Color Cream G05 Pink: 8851427014741 to be sent to Vietnam, to the city of Da Nang?

----------------------------------------

If you believe this is a spam submission, please forward to form-spam-reports@support.webflow.com`;

test("isWebflowContactFormEmail detects Webflow sender and SB contact form subject", () => {
  assert.equal(
    isWebflowContactFormEmail(
      "Webflow forms <no-reply-forms@webflow.com>",
      "Contact Form Site SB Intetlab"
    ),
    true
  );
  assert.equal(
    isWebflowContactFormEmail(
      "buyer@abccosmetics.ph",
      "Wholesale inquiry for Carebeau"
    ),
    false
  );
});

test("parseWebflowContactFormBody extracts every field from Olga Pavlova real submission", () => {
  const parsed = parseWebflowContactFormBody(SAMPLE_OLGA_WEBFLOW_BODY);
  assert.equal(parsed.firstName, "Olga");
  assert.equal(parsed.lastName, "Pavlova");
  assert.equal(parsed.fullName, "Olga Pavlova");
  assert.equal(parsed.email, "pavlovaolga0503@gmail.com");
  assert.equal(parsed.phone, "+79117434570");
  assert.equal(parsed.companyName, null);
  assert.equal(parsed.formId, "09122026-160831356-281245");
  assert.equal(parsed.countryRaw, "Vietnam");
  assert.equal(parsed.countryCode, "VN");
  assert.equal(parsed.topic, "Distributor/Reseller");
  assert.ok(parsed.message?.includes("10 units of Hair Care"));
  assert.ok(!parsed.message?.includes("spam submission"));

  // Also handles HTML-stripped leading whitespace on field labels
  const padded = parseWebflowContactFormBody(
    "  First Name:  Olga \n  Last Name:  Pavlova \n  Email: pavlovaolga0503@gmail.com \n"
  );
  assert.equal(padded.fullName, "Olga Pavlova");
});

test("shouldSkipInboundZeroToken NEVER skips Webflow contact form despite noreply & List-Unsubscribe", () => {
  const decision = shouldSkipInboundZeroToken({
    fromRaw: "Webflow forms <no-reply-forms@webflow.com>",
    subject: "Contact Form Site SB Intetlab",
    bodyText: SAMPLE_OLGA_WEBFLOW_BODY,
    myEmail: "export@carebeau-enjoy.com",
    listUnsubscribe: "<https://webflow.com/unsub>",
    trackedEmails: new Set(["info@nirvasian.com"]),
    trackedDomains: new Set(["nirvasian.com"]),
    existingCrmEmails: new Set(),
    existingCrmDomains: new Set(),
  });

  assert.equal(decision.skip, false);
  assert.equal(decision.isWebflow, true);
  assert.equal(decision.sourceType, "WEBFLOW_FORM");
  assert.equal(decision.effectiveEmail, "pavlovaolga0503@gmail.com");
});

test("shouldSkipInboundZeroToken skips internal SB, existing CRM, tracked companies, newsletters, and logistics ops", () => {
  const base = {
    myEmail: "export@carebeau-enjoy.com",
    bodyText: "Hello",
    trackedEmails: new Set(["info@nirvasian.com"]),
    trackedDomains: new Set(["nirvasian.com"]),
    existingCrmEmails: new Set(["buyer@existing-client.com"]),
    existingCrmDomains: new Set(["existing-client.com"]),
  };

  assert.equal(
    shouldSkipInboundZeroToken({
      ...base,
      fromRaw: "RD SB <rd@carebeau-enjoy.com>",
      subject: "Sample update",
    }).reason,
    "INTERNAL_SB_TEAM"
  );

  assert.equal(
    shouldSkipInboundZeroToken({
      ...base,
      fromRaw: "Cindy <cindy@nirvasian.com>",
      subject: "Re: E-commerce services",
    }).reason,
    "ALREADY_TRACKED_ENTITY"
  );

  assert.equal(
    shouldSkipInboundZeroToken({
      ...base,
      fromRaw: "Staff <ops@existing-client.com>",
      subject: "PO #1234",
    }).reason,
    "EXISTING_CRM_ACCOUNT"
  );

  assert.equal(
    shouldSkipInboundZeroToken({
      ...base,
      fromRaw: "Marketing <news@saas.io>",
      subject: "Weekly newsletter",
      listUnsubscribe: "<mailto:unsub@saas.io>",
    }).reason,
    "AUTOMATED_OR_NEWSLETTER"
  );

  assert.equal(
    shouldSkipInboundZeroToken({
      ...base,
      fromRaw: "Bongkot <bongkot@forwarder-th.co.th>",
      subject: "DELAYS NOTICE RE: REVISED RE: SJO / B26120537",
    }).reason,
    "OPERATIONAL_LOGISTICS_OR_INTERNAL"
  );

  const genuineLead = shouldSkipInboundZeroToken({
    ...base,
    fromRaw: "Samer <samer@ghanabeauty.com>",
    subject: "Carebeau Distribution Opportunity - Ghana",
  });
  assert.equal(genuineLead.skip, false);
  assert.equal(genuineLead.sourceType, "INBOUND_GMAIL");
  assert.equal(genuineLead.effectiveDomain, "ghanabeauty.com");
});

test("resolveCountryNameToIso2 handles aliases and standard names", () => {
  assert.equal(resolveCountryNameToIso2("Vietnam"), "VN");
  assert.equal(resolveCountryNameToIso2("Philippines"), "PH");
  assert.equal(resolveCountryNameToIso2("Ghana"), "GH");
  assert.equal(resolveCountryNameToIso2("United Arab Emirates"), "AE");
  assert.equal(resolveCountryNameToIso2("UK"), "GB");
  assert.equal(resolveCountryNameToIso2("US"), "US");
});

test("estimateGeminiFlashLiteCostUsd calculates expected micro-dollar cost and compact prompt stays short", () => {
  const cost = estimateGeminiFlashLiteCostUsd(350, 90);
  assert.equal(cost, 0.000071);

  const wf = parseWebflowContactFormBody(SAMPLE_OLGA_WEBFLOW_BODY);
  const prompt = buildCompactInboundLeadPrompt({
    sourceType: "WEBFLOW_FORM",
    fromRaw: "no-reply-forms@webflow.com",
    subject: "Contact Form Site SB Intetlab",
    bodyText: SAMPLE_OLGA_WEBFLOW_BODY,
    parsedWebflow: wf,
  });
  assert.ok(prompt.length < 1000);
  assert.ok(prompt.includes("Vietnam"));
});

test("detectTeamRepliedInThread accurately detects Sales reply after inbound arrival (0-token)", () => {
  const inboundMs = Date.parse("2026-12-09T09:08:00Z");
  const replied = detectTeamRepliedInThread(
    [
      { fromRaw: "Olga <pavlovaolga0503@gmail.com>", dateMs: inboundMs },
      {
        fromRaw: "Sales Export <salesexport@carebeau-enjoy.com>",
        dateMs: Date.parse("2026-12-11T04:00:00Z"),
      },
    ],
    inboundMs,
    "export@carebeau-enjoy.com"
  );
  assert.equal(replied.replied, true);
  assert.equal(replied.repliedByEmail, "salesexport@carebeau-enjoy.com");

  const unreplied = detectTeamRepliedInThread(
    [{ fromRaw: "Buyer <buyer@phdist.com>", dateMs: inboundMs }],
    inboundMs,
    "export@carebeau-enjoy.com"
  );
  assert.equal(unreplied.replied, false);
});

test("estimateTargetedRecheckCost enforces hard cap & computes USD/THB accurately", () => {
  const est = estimateTargetedRecheckCost(400, 25);
  assert.equal(est.cappedCount, 25);
  assert.equal(est.estimatedTotalTokens, 25 * 725);
  assert.ok(est.estimatedUsd > 0 && est.estimatedUsd < 0.05);
  assert.ok(est.estimatedThb >= 0);
  assert.equal(isActionableReplyCategory("B2B_BUYER_LEAD", "INBOUND_GMAIL"), true);
  assert.equal(isActionableReplyCategory("RETAIL_SMALL_ORDER", "INBOUND_GMAIL"), true);
  assert.equal(isActionableReplyCategory("PARTNER_SERVICE", "INBOUND_GMAIL"), false);
  assert.equal(isActionableReplyCategory("PARTNER_SERVICE", "WEBFLOW_FORM"), true);
  assert.equal(isActionableReplyCategory("OPERATIONAL_EXISTING", "INBOUND_GMAIL"), false);
  assert.equal(isActionableReplyCategory("SPAM_VENDOR", "INBOUND_GMAIL"), false);
});

test("v3 pre-filter skips Thai logistics, consignment ops, HR internships, calendar invites, and muted domains at 0 tokens", () => {
  const base = {
    myEmail: "export@carebeau-enjoy.com",
    bodyText: "Details attached",
    trackedEmails: new Set<string>(),
    trackedDomains: new Set<string>(),
    existingCrmEmails: new Set<string>(),
    existingCrmDomains: new Set<string>(),
    mutedEmails: new Set(["spammer@gmail.com"]),
    mutedDomains: new Set(["pilotservices.co.th"]),
  };

  assert.equal(
    shouldSkipInboundZeroToken({
      ...base,
      fromRaw: "Chutimon <chutimon@pilotservices.co.th>",
      subject: "Re: รบกวนจองหัวลาก+ทำชิปปิ้ง EXPT2569-039, HAIPHONG",
    }).reason,
    "MUTED_OPERATIONAL_OR_VENDOR"
  );

  assert.equal(
    shouldSkipInboundZeroToken({
      ...base,
      fromRaw: "Logistics <ops@newbroker.co.th>",
      subject: "หนังสือมอบอำนาจ // DRAFT BL // DRAFT EXPORT ENTRY // 20GP",
    }).reason,
    "OPERATIONAL_LOGISTICS_OR_INTERNAL"
  );

  assert.equal(
    shouldSkipInboundZeroToken({
      ...base,
      fromRaw: "Supplier <supplier@friday.co.th>",
      subject: "ใบแจ้งการนำส่งสินค้า รอบจำหน่ายที่ : 01/2027 หมายเลข PO226005244",
    }).reason,
    "OPERATIONAL_LOGISTICS_OR_INTERNAL"
  );

  assert.equal(
    shouldSkipInboundZeroToken({
      ...base,
      fromRaw: "Sabrina <yanes.sabrina5@gmail.com>",
      subject: "Fwd: Internship application - Sabrina Yanes",
    }).reason,
    "OPERATIONAL_LOGISTICS_OR_INTERNAL"
  );

  assert.equal(
    shouldSkipInboundZeroToken({
      ...base,
      fromRaw: "Jirayut <jirayut@ydmthailand.com>",
      subject: "Invitation: (online) YDM X SB Interlab @ Wed Nov 25",
    }).reason,
    "OPERATIONAL_LOGISTICS_OR_INTERNAL"
  );

  // Genuine buyer on personal Gmail MUST NOT be skipped!
  const turkeyLead = shouldSkipInboundZeroToken({
    ...base,
    fromRaw: "Batuhan <batuhansayar0909@gmail.com>",
    subject: "Import Inquiry from Turkey – Distribution Partnership for Carebeau",
  });
  assert.equal(turkeyLead.skip, false);
});

test("computeInboundQueuePriority ensures Webflow forms & buyer inquiries never starve behind noise", () => {
  const wf = computeInboundQueuePriority({
    isWebflow: true,
    subject: "Contact Form Site SB Intetlab",
  });
  const turkey = computeInboundQueuePriority({
    isWebflow: false,
    subject: "Import Inquiry from Turkey – Distribution Partnership for Carebeau",
  });
  const randomCorp = computeInboundQueuePriority({
    isWebflow: false,
    subject: "Hello from Acme",
    effectiveDomain: "acme.co.th",
  });
  assert.ok(wf > turkey && turkey > randomCorp);

  const files = extractAttachmentFilenames({
    parts: [
      { filename: "Company_Profile.pdf" },
      { parts: [{ filename: "Order_List.xlsx" }] },
    ],
  });
  assert.deepEqual(files, ["Company_Profile.pdf", "Order_List.xlsx"]);
});

test("computeEditDiffSignificance ignores whitespace tweaks and catches real policy edits", () => {
  const minor = computeEditDiffSignificance(
    "Hello Olga, thanks for reaching out!",
    "Hello Olga,  thanks for reaching out."
  );
  assert.equal(minor.changed, false);

  const major = computeEditDiffSignificance(
    "We can ship 10 units via DHL from Thailand for $45.",
    "For small orders under 10 units in Vietnam, please check Shopee Vietnam or our local partner Thuong Tin."
  );
  assert.equal(major.changed, true);
  assert.ok(major.changeRatio > 0.5);
});
