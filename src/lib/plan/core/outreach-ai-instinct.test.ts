import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildCompactOverviewSignalLine,
  buildLiveOutreachSignalsBlock,
  evaluateOutreachContext,
  resolveExplicitlyRequestedDraftAction,
  shouldAutoProvisionCatalogLink,
} from "./outreach-ai-instinct";

describe("outreach-ai-instinct (AI Mode & AI Overview B2B Skill Engine)", () => {
  it("classifies Nirvasian Fulfillment (3PL SERVICE_PARTNER with active 2-way reply) away from cold product pitch", () => {
    const nowMs = Date.parse("2026-12-23T04:00:00.000Z");
    const ctx = evaluateOutreachContext({
      trackingGoal: "SERVICE_PARTNER",
      trackingStage: "REPLIED",
      messages: [
        { direction: "SENT", date: "2026-12-03T04:00:00.000Z", isAutomatedNoise: false, to: "inquiry@nirvasian.com" },
        { direction: "RECEIVED", date: "2026-12-04T03:24:00.000Z", isAutomatedNoise: false, from: "mouad@nirvasian.com" },
        { direction: "SENT", date: "2026-12-07T02:55:00.000Z", isAutomatedNoise: false, to: "mouad@nirvasian.com" },
      ],
      contacts: [
        { fullName: "Cindy Carino Hormina", jobTitle: "Operations", contactType: "PERSON", email: "cindy@nirvasian.com" },
      ],
      nowMs,
    });

    assert.equal(ctx.mode, "SERVICE_PARTNER");
    assert.equal(ctx.sequence.hasCustomerReply, true);
    const block = buildLiveOutreachSignalsBlock({
      trackingGoal: "SERVICE_PARTNER",
      trackingStage: "REPLIED",
      messages: [
        { direction: "RECEIVED", date: "2026-12-04T03:24:00.000Z", isAutomatedNoise: false, from: "mouad@nirvasian.com" },
        { direction: "SENT", date: "2026-12-07T02:55:00.000Z", isAutomatedNoise: false, to: "mouad@nirvasian.com" },
      ],
      contacts: [],
      nowMs,
    });
    assert.ok(block.includes("Relationship Mode: SERVICE_PARTNER"));
    assert.equal(block.includes("Recommended Cold Sequence Step"), false);
    assert.equal(block.includes("ROLE INBOX WARNING"), false);
    assert.equal(shouldAutoProvisionCatalogLink("ส่งลิงก์แคตตาล็อกให้หน่อย", "SERVICE_PARTNER"), false);
  });

  it("diagnoses Lifestrong cold role-inbox silence (12d after Touch #1) with 3-line referral & Step 2 guidance", () => {
    const nowMs = Date.parse("2026-12-23T04:00:00.000Z");
    const block = buildLiveOutreachSignalsBlock({
      trackingGoal: "OBM_DISTRIBUTOR",
      trackingStage: "PITCH_SENT",
      generalEmail: "admin@lifestrong.com.ph",
      messages: [
        { direction: "SENT", date: "2026-12-11T10:13:00.000Z", isAutomatedNoise: false, to: "admin@lifestrong.com.ph" },
      ],
      contacts: [
        { fullName: null, jobTitle: null, contactType: "ROLE_INBOX", email: "admin@lifestrong.com.ph" },
      ],
      nowMs,
    });

    assert.ok(block.includes("Relationship Mode: COLD_PRODUCT_OUTREACH"));
    assert.ok(block.includes("ROLE INBOX WARNING"));
    assert.ok(block.includes("3-Line Referral Email"));
    assert.ok(block.includes("Step 2: Free Samples"));
    assert.equal(shouldAutoProvisionCatalogLink("ช่วยร่างเมลพร้อมลิงก์แคตตาล็อกแบบเช็คคนเปิดดู", "OBM_DISTRIBUTOR"), true);
  });

  it("surfaces CRITICAL bounce and HOT catalog view buying signals cleanly", () => {
    const nowMs = Date.parse("2026-12-23T04:00:00.000Z");
    const input = {
      trackingGoal: "OBM_DISTRIBUTOR",
      trackingStage: "PITCH_SENT",
      messages: [
        { direction: "SENT" as const, date: "2026-12-18T04:00:00.000Z", isAutomatedNoise: false, to: "old@buyer.ph" },
      ],
      contacts: [
        { fullName: "Old Buyer", jobTitle: "Buyer", contactType: "PERSON", email: "old@buyer.ph", emailStatus: "BOUNCED" },
        { fullName: "Maria Santos", jobTitle: "Brand Manager", contactType: "PERSON", email: "maria@buyer.ph", whatsappDigits: "639171234567" },
      ],
      bouncedEmails: ["old@buyer.ph"],
      catalog: {
        url: "https://crm.example.com/c/cat_1",
        uniqueSessions: 2,
        totalDurationSec: 185,
        lastViewedAt: "2026-12-23T02:00:00.000Z",
        clickedItems: ["Carebeau Spa Salt Scrub"],
      },
      nowMs,
    };

    const block = buildLiveOutreachSignalsBlock(input);
    assert.ok(block.includes("CRITICAL DELIVERY BOUNCE: old@buyer.ph"));
    assert.ok(block.includes("HOT BUYING INTENT (TRACKED CATALOG VIEWED)"));
    assert.ok(block.includes("Carebeau Spa Salt Scrub"));
    assert.ok(block.includes("WhatsApp (+639171234567)"));

    const compact = buildCompactOverviewSignalLine(input);
    assert.ok(compact?.includes("BOUNCED(old@buyer.ph)"));
    assert.ok(compact?.includes("CATALOG_VIEWED(2x/185s)"));
  });

  it("blocks unrequested Activity Update / Email drafts on strategy questions like 'ควรทำยังไงต่อดี'", () => {
    assert.equal(
      resolveExplicitlyRequestedDraftAction({ question: "ควรทำยังไงต่อดี" }),
      null
    );
    assert.equal(
      resolveExplicitlyRequestedDraftAction({
        question: "วิเคราะห์สถานการณ์ให้หน่อยว่าลูกค้าเงียบเพราะอะไร",
      }),
      null
    );
    assert.equal(
      resolveExplicitlyRequestedDraftAction({
        question: "ช่วยร่างอีเมลติดตาม Mouad ให้หน่อย",
      }),
      "SEND_EMAIL_REPLY"
    );
    assert.equal(
      resolveExplicitlyRequestedDraftAction({
        question: "สรุปลง activity ไว้หน่อยว่าส่งเอกสารแล้ว",
      }),
      "LOG_ACTIVITY"
    );
    assert.equal(
      resolveExplicitlyRequestedDraftAction({
        question: "ควรทำยังไงต่อดี",
        requestedActionType: "SEND_EMAIL_REPLY",
      }),
      "SEND_EMAIL_REPLY"
    );
  });
});
