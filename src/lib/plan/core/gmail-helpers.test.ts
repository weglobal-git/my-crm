import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildChunkedGmailSearchQueries,
  buildReferencesChain,
  doesGmailMessageBelongToEntity,
  ensureFullCompanySignature,
  extractSameCompanyEmailParticipants,
  formatEmailDraftParagraphs,
  formatQuotedReplyBlock,
  groupMessagesByThread,
  isAutomatedNoiseEmail,
  isInternalTeamEmail,
  isSelfEmailAddress,
  mapWithConcurrency,
  parseEmailAddressList,
  parseNamedEmailParticipants,
  resolveReplyDraftContext,
  resolveStageAfterInboundReply,
  resolveStageAfterOutboundEmail,
} from "./gmail-helpers";
import type { GmailHistoryMessageDto } from "./tracking-types";

function makeMsg(
  overrides: Partial<GmailHistoryMessageDto>
): GmailHistoryMessageDto {
  return {
    id: "m1",
    threadId: "t1",
    direction: "SENT",
    from: "Jakkaphan <export@carebeau-enjoy.com>",
    to: "admin@lifestrong.com.ph",
    cc: null,
    replyTo: null,
    subject: "Carebeau from Thailand for Lifestrong Marketing",
    date: "2026-12-11T10:13:00.000Z",
    snippet: "Hi Lifestrong team",
    bodyText: "Hi Lifestrong team,\n\nWe are SB Interlab.",
    messageIdHeader: "<msg-1@mail.gmail.com>",
    referencesHeader: null,
    isAutomatedNoise: false,
    ...overrides,
  };
}

describe("gmail-helpers", () => {
  it("parses multiple RFC 5322 recipients without dropping secondary emails", () => {
    const parsed = parseEmailAddressList(
      '"Margaret Lee" <margaret@lifestrong.com.ph>, admin@lifestrong.com.ph, <MARGARET@lifestrong.com.ph>'
    );
    assert.deepEqual(parsed, [
      "margaret@lifestrong.com.ph",
      "admin@lifestrong.com.ph",
    ]);
  });

  it("detects automated OOO, mailer-daemon, and newsletter noise deterministically", () => {
    assert.equal(
      isAutomatedNoiseEmail({
        from: "Mail Delivery Subsystem <mailer-daemon@googlemail.com>",
        subject: "Delivery Status Notification (Failure)",
      }),
      true
    );
    assert.equal(
      isAutomatedNoiseEmail({
        from: "buyer@lifestrong.com.ph",
        subject: "Automatic reply: Carebeau from Thailand",
        autoSubmitted: "auto-replied",
      }),
      true
    );
    assert.equal(
      isAutomatedNoiseEmail({
        from: "buyer@lifestrong.com.ph",
        subject: "Re: Carebeau from Thailand for Lifestrong Marketing",
        autoSubmitted: "no",
      }),
      false
    );
  });

  it("resolves follow-up on our own SENT email to the customer (never self)", () => {
    const sent = makeMsg({
      direction: "SENT",
      from: "export@carebeau-enjoy.com",
      to: "admin@lifestrong.com.ph, buyer@lifestrong.com.ph",
      cc: "md@lifestrong.com.ph",
    });

    const ctx = resolveReplyDraftContext({
      targetMsg: sent,
      myEmail: "export@carebeau-enjoy.com",
      fallbackEmail: "admin@lifestrong.com.ph",
      fallbackSubject: "Fallback",
      replyAll: true,
    });

    assert.equal(ctx.isFollowUp, true);
    assert.equal(ctx.to, "admin@lifestrong.com.ph, buyer@lifestrong.com.ph");
    assert.equal(ctx.cc, "md@lifestrong.com.ph");
    assert.equal(ctx.canReplyAll, true);
    assert.equal(ctx.subject, "Re: Carebeau from Thailand for Lifestrong Marketing");
    assert.equal(ctx.threadId, "t1");
    assert.equal(ctx.inReplyTo, "<msg-1@mail.gmail.com>");
    assert.equal(ctx.references, "<msg-1@mail.gmail.com>");
    assert.equal(isSelfEmailAddress(ctx.to, "export@carebeau-enjoy.com"), false);
  });

  it("honors Reply-To over From on inbound emails and collects Reply-All CC excluding self", () => {
    const inbound = makeMsg({
      id: "m2",
      direction: "RECEIVED",
      from: "Purchasing Portal <no-reply-portal@lifestrong.com.ph>",
      replyTo: "Margaret Lee <margaret@lifestrong.com.ph>",
      to: "export@carebeau-enjoy.com, sourcing@lifestrong.com.ph",
      cc: "md@lifestrong.com.ph, export@carebeau-enjoy.com",
      subject: "Re: Carebeau from Thailand for Lifestrong Marketing",
      messageIdHeader: "<msg-2@lifestrong.com.ph>",
      referencesHeader: "<msg-1@mail.gmail.com>",
    });

    const replyOne = resolveReplyDraftContext({
      targetMsg: inbound,
      myEmail: "export@carebeau-enjoy.com",
      fallbackEmail: "admin@lifestrong.com.ph",
      fallbackSubject: "Fallback",
      replyAll: false,
    });
    assert.equal(replyOne.isFollowUp, false);
    assert.equal(replyOne.to, "margaret@lifestrong.com.ph");
    assert.equal(replyOne.cc, "");
    assert.equal(replyOne.canReplyAll, true);
    assert.equal(
      replyOne.references,
      "<msg-1@mail.gmail.com> <msg-2@lifestrong.com.ph>"
    );

    const replyAll = resolveReplyDraftContext({
      targetMsg: inbound,
      myEmail: "export@carebeau-enjoy.com",
      fallbackEmail: "admin@lifestrong.com.ph",
      fallbackSubject: "Fallback",
      replyAll: true,
    });
    assert.equal(replyAll.to, "margaret@lifestrong.com.ph");
    assert.equal(replyAll.cc, "sourcing@lifestrong.com.ph, md@lifestrong.com.ph");
  });

  it("preserves full References chain without duplicates", () => {
    const chain = buildReferencesChain(
      "<id-1@a> <id-2@a> <id-3@a>",
      "<id-4@b>"
    );
    assert.equal(chain, "<id-1@a> <id-2@a> <id-3@a> <id-4@b>");

    const deduped = buildReferencesChain("<id-1@a> <id-2@a>", "<id-2@a>");
    assert.equal(deduped, "<id-1@a> <id-2@a>");
  });

  it("groups multi-thread company conversations separately and ignores noise for lastHumanMessage", () => {
    const m1 = makeMsg({
      id: "m1",
      threadId: "t-obm",
      date: "2026-12-10T08:00:00Z",
      subject: "Carebeau OBM",
    });
    const m2 = makeMsg({
      id: "m2",
      threadId: "t-oem",
      date: "2026-12-11T09:00:00Z",
      subject: "OEM Body Lotion",
    });
    const m3 = makeMsg({
      id: "m3",
      threadId: "t-obm",
      direction: "RECEIVED",
      from: "mailer-daemon@googlemail.com",
      date: "2026-12-11T10:00:00Z",
      subject: "Delivery Status Notification",
      isAutomatedNoise: true,
    });

    const groups = groupMessagesByThread([m1, m2, m3]);
    assert.equal(groups.length, 2);
    assert.equal(groups[0].threadId, "t-obm");
    assert.equal(groups[0].lastHumanMessage?.id, "m1");
    assert.equal(groups[0].hasInbound, false);
    assert.equal(groups[1].threadId, "t-oem");
  });

  it("replaces bare AI sign-off stub with full SB Interlab signature", () => {
    const fullSig =
      "Best regards,\nJakkaphan (Boy) Jindarug\nOverseas Sales Manager\nSB Interlab Co., Ltd. | Thailand\nWhatsApp: +66 80-051-7505\nwww.carebeau-enjoy.com";
    const aiBody =
      "Hi Lifestrong team,\n\nLet me know if you'd like to test some samples.\n\nBest regards,\nJakkaphan";

    const fixed = ensureFullCompanySignature(aiBody, fullSig, "EN");
    assert.ok(fixed.includes("SB Interlab Co., Ltd."));
    assert.ok(fixed.includes("www.carebeau-enjoy.com"));
    assert.equal(fixed.match(/Best regards/gi)?.length, 1);
  });

  it("formats Gmail-style quoted reply block", () => {
    const quoted = formatQuotedReplyBlock({
      from: "admin@lifestrong.com.ph",
      date: "2026-12-11T10:13:00.000Z",
      bodyText: "Line 1\n\nLine 2",
    });
    assert.ok(quoted.includes("admin@lifestrong.com.ph wrote:"));
    assert.ok(quoted.includes("> Line 1\n>\n> Line 2"));
  });

  it("builds chunked Gmail search queries deduplicating emails covered by corporate domains", () => {
    const queries = buildChunkedGmailSearchQueries({
      prefix: "in:inbox newer_than:14d -from:me",
      operator: "from",
      domains: ["lifestrong.com.ph", "commalax.ph"],
      emails: [
        "admin@lifestrong.com.ph",
        "buyer@gmail.com",
        "sales@commalax.ph",
      ],
      maxTermsPerChunk: 2,
    });

    assert.equal(queries.length, 2);
    assert.equal(
      queries[0],
      "in:inbox newer_than:14d -from:me (from:@lifestrong.com.ph OR from:@commalax.ph)"
    );
    assert.equal(
      queries[1],
      "in:inbox newer_than:14d -from:me (from:buyer@gmail.com)"
    );
  });

  it("executes mapWithConcurrency preserving order", async () => {
    const out = await mapWithConcurrency([1, 2, 3, 4, 5], 2, async (n) => n * 10);
    assert.deepEqual(out, [10, 20, 30, 40, 50]);
  });

  it("strips duplicate Thai sign-off including ด้วยความเคารพ before appending full Thai signature", () => {
    const fullSigTh =
      "ขอแสดงความนับถือ\nจักรพันธ์ (บอย) จินดารักษ์\nSB Interlab Co., Ltd. | Thailand\nwww.carebeau-enjoy.com";
    const aiBodyTh =
      "สวัสดีครับทีมงาน Lifestrong\n\nยินดีส่งตัวอย่างสินค้าให้ทดลองครับ\n\nด้วยความเคารพ,\nจักรกพันธ์";
    const fixed = ensureFullCompanySignature(aiBodyTh, fullSigTh, "TH");
    assert.ok(!fixed.includes("ด้วยความเคารพ"));
    assert.ok(fixed.includes("SB Interlab Co., Ltd."));
    assert.equal(fixed.match(/ขอแสดงความนับถือ/g)?.length, 1);
  });

  it("auto ping-pongs Sent Email <-> Replied without pulling Negotiate or Visit backward", () => {
    assert.equal(resolveStageAfterInboundReply("PITCH_SENT"), "REPLIED");
    assert.equal(resolveStageAfterInboundReply("HOMEWORK"), "REPLIED");
    assert.equal(resolveStageAfterInboundReply("NEGOTIATE"), "NEGOTIATE");
    assert.equal(resolveStageAfterInboundReply("VISIT"), "VISIT");

    assert.equal(resolveStageAfterOutboundEmail("REPLIED"), "PITCH_SENT");
    assert.equal(resolveStageAfterOutboundEmail("PITCH_SENT"), "PITCH_SENT");
    assert.equal(resolveStageAfterOutboundEmail("NEGOTIATE"), "NEGOTIATE");
    assert.equal(resolveStageAfterOutboundEmail("VISIT"), "VISIT");
    assert.equal(resolveStageAfterOutboundEmail("DROPPED"), "DROPPED");
  });

  it("blocks internal team domain addresses and prevents cross-company Gmail history leakage", () => {
    assert.equal(
      isInternalTeamEmail("salesexport@carebeau-enjoy.com", "export@carebeau-enjoy.com"),
      true
    );
    assert.equal(
      isInternalTeamEmail("cindy@nirvasian.com", "export@carebeau-enjoy.com"),
      false
    );

    const allowed = new Set(["info@nirvasian.com"]);
    assert.equal(
      doesGmailMessageBelongToEntity({
        from: "Bongkot A <bongkot@leogloballogistics.com>",
        to: "Sales Export <salesexport@carebeau-enjoy.com>",
        cc: "export@carebeau-enjoy.com, kasama@carebeau-enjoy.com",
        myEmail: "export@carebeau-enjoy.com",
        companyDomain: "nirvasian.com",
        allowedExternalEmails: allowed,
      }),
      false
    );

    assert.equal(
      doesGmailMessageBelongToEntity({
        from: "sb interlab <export@carebeau-enjoy.com>",
        to: "Nirvasian <info@nirvasian.com>",
        cc: "Sales Export <salesexport@carebeau-enjoy.com>, Cindy Carino Hormina <cindy@nirvasian.com>",
        myEmail: "export@carebeau-enjoy.com",
        companyDomain: "nirvasian.com",
        allowedExternalEmails: allowed,
      }),
      true
    );
  });

  it("extracts same-company CC/reply colleagues while ignoring internal SB emails and forwarders", () => {
    const parsed = parseNamedEmailParticipants(
      '"Cindy Carino Hormina" <cindy@nirvasian.com>, mouad@nirvasian.com, info@nirvasian.com'
    );
    assert.equal(parsed.length, 3);
    assert.deepEqual(parsed[0], {
      email: "cindy@nirvasian.com",
      fullName: "Cindy Carino Hormina",
      contactType: "PERSON",
    });
    assert.deepEqual(parsed[1], {
      email: "mouad@nirvasian.com",
      fullName: "Mouad",
      contactType: "PERSON",
    });
    assert.deepEqual(parsed[2], {
      email: "info@nirvasian.com",
      fullName: null,
      contactType: "ROLE_INBOX",
    });

    const captured = extractSameCompanyEmailParticipants({
      from: "sb interlab <export@carebeau-enjoy.com>",
      to: "Nirvasian <info@nirvasian.com>",
      cc: "Sales Export <salesexport@carebeau-enjoy.com>, Cindy Carino Hormina <cindy@nirvasian.com>, mouad@nirvasian.com, agent@leogloballogistics.com",
      myEmail: "export@carebeau-enjoy.com",
      companyDomain: "nirvasian.com",
    });
    assert.deepEqual(
      captured.map((c) => c.email),
      ["info@nirvasian.com", "cindy@nirvasian.com", "mouad@nirvasian.com"]
    );
  });

  it("normalizes email draft paragraph breaks while keeping signature lines single-spaced", () => {
    const inlineGreeting =
      "Hi Evgeniy, Thanks for your interest in Carebeau.\nBest regards,\nJakkaphan (Boy) Jindarug\nOverseas Sales Manager";
    assert.equal(
      formatEmailDraftParagraphs(inlineGreeting),
      "Hi Evgeniy,\n\nThanks for your interest in Carebeau.\n\nBest regards,\nJakkaphan (Boy) Jindarug\nOverseas Sales Manager"
    );

    const singleNewlineGreeting =
      "Dear Team,\nWe have an active distributor in Vietnam.\n\n\n\nKind regards,\nSB Interlab";
    assert.equal(
      formatEmailDraftParagraphs(singleNewlineGreeting),
      "Dear Team,\n\nWe have an active distributor in Vietnam.\n\nKind regards,\nSB Interlab"
    );

    const alreadyClean =
      "Hi Evgeniy,\n\nThanks for your interest.\n\nBest regards,\nJakkaphan (Boy) Jindarug\nSB Interlab Co., Ltd. | Thailand";
    assert.equal(formatEmailDraftParagraphs(alreadyClean), alreadyClean);
  });
});
