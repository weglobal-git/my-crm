import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildLinkedInTouchNote,
  buildOpenTrackingPixelHtml,
  buildRoleInboxReferralDraft,
  buildTrackedCatalogUrl,
  buildWhatsAppFollowUpDraft,
  computeOutreachSequenceState,
  extractBouncedEmailAddress,
  isDeliveryBounceEmail,
  isLikelyTrackingBot,
  isRoleInboxOnlyForContacts,
  parseCatalogSheetPayload,
} from "./outreach-playbook";

describe("outreach-playbook core engine", () => {
  it("detects delivery bounces cleanly while ignoring normal replies and informational receipts", () => {
    assert.equal(
      isDeliveryBounceEmail({
        from: "Mail Delivery Subsystem <mailer-daemon@googlemail.com>",
        subject: "Delivery Status Notification (Failure)",
        snippet: "Address not found. Your message wasn't delivered to buyer@bad-domain.ph",
      }),
      true
    );
    assert.equal(
      isDeliveryBounceEmail({
        from: "postmaster@outlook.com",
        subject: "Undeliverable: Carebeau x Lifestrong",
        snippet: "550 5.1.1 User unknown",
      }),
      true
    );
    assert.equal(
      isDeliveryBounceEmail({
        from: "buyer@lifestrong.com.ph",
        subject: "Re: Carebeau x Lifestrong",
        snippet: "Thanks, please send your catalog and MOQ.",
      }),
      false
    );
    assert.equal(
      isDeliveryBounceEmail({
        from: "postmaster@corp.com",
        subject: "Delivered: Carebeau x Lifestrong",
        snippet: "Message successfully delivered.",
      }),
      false
    );
  });

  it("extracts failed prospect email from bounce snippet while ignoring sender/daemon addresses", () => {
    assert.equal(
      extractBouncedEmailAddress({
        subject: "Delivery Status Notification (Failure)",
        snippet:
          "From mailer-daemon@googlemail.com: Your message from export@carebeau-enjoy.com wasn't delivered to old.buyer@lifestrong.com.ph because the address couldn't be found.",
        myEmail: "export@carebeau-enjoy.com",
      }),
      "old.buyer@lifestrong.com.ph"
    );
  });

  it("computes multi-touch sequence step, due state, and resets streak after customer reply", () => {
    const nowMs = Date.parse("2026-12-23T04:00:00.000Z");

    const after1 = computeOutreachSequenceState({
      messages: [
        { direction: "SENT", date: "2026-12-11T10:13:00.000Z", isAutomatedNoise: false },
      ],
      trackingStage: "PITCH_SENT",
      nowMs,
    });
    assert.equal(after1.outboundTouchCount, 1);
    assert.equal(after1.isAwaitingReply, true);
    assert.equal(after1.daysSinceLastSent, 11);
    assert.equal(after1.recommendedStep.stepNumber, 2);
    assert.equal(after1.recommendedStep.code, "SAMPLE_PROOF");
    assert.equal(after1.isFollowUpDue, true);

    const after4 = computeOutreachSequenceState({
      messages: [
        { direction: "SENT", date: "2026-12-01T02:00:00.000Z", isAutomatedNoise: false },
        { direction: "SENT", date: "2026-12-05T02:00:00.000Z", isAutomatedNoise: false },
        { direction: "SENT", date: "2026-12-10T02:00:00.000Z", isAutomatedNoise: false },
        { direction: "SENT", date: "2026-12-15T02:00:00.000Z", isAutomatedNoise: false },
      ],
      trackingStage: "PITCH_SENT",
      nowMs,
    });
    assert.equal(after4.outboundTouchCount, 4);
    assert.equal(after4.recommendedStep.stepNumber, 5);
    assert.equal(after4.recommendedStep.code, "BREAKUP");
    assert.equal(after4.isFollowUpDue, true);

    const replied = computeOutreachSequenceState({
      messages: [
        { direction: "SENT", date: "2026-12-10T02:00:00.000Z", isAutomatedNoise: false },
        { direction: "RECEIVED", date: "2026-12-12T02:00:00.000Z", isAutomatedNoise: false },
      ],
      trackingStage: "REPLIED",
      nowMs,
    });
    assert.equal(replied.isAwaitingReply, false);
    assert.equal(replied.outboundTouchCount, 0);
    assert.equal(replied.isFollowUpDue, false);
  });

  it("builds humanized 3-line role-inbox referral draft without em dashes or AI clichés", () => {
    const draft = buildRoleInboxReferralDraft({
      companyName: "Lifestrong Marketing Inc.",
      countryName: "Philippines",
      retailers: ["Watsons", "SM Department Store"],
      senderName: "Jakkaphan",
    });
    assert.equal(draft.subject.includes("—"), false);
    assert.equal(draft.bodyEn.includes("—"), false);
    assert.ok(draft.bodyEn.includes("Lifestrong"));
    assert.ok(draft.bodyEn.includes("Watsons and SM Department Store"));
    assert.equal(/decision maker/i.test(draft.bodyEn), false);
    assert.ok(draft.bodyEn.split(/\s+/).length <= 75);
  });

  it("caps LinkedIn connect notes at <= 280 chars and builds WhatsApp follow-up with optional catalog URL", () => {
    const note = buildLinkedInTouchNote({
      firstName: "Margaret",
      companyName: "Lifestrong Marketing Inc. International Trading Corporation",
      senderName: "Jakkaphan",
      mode: "connect",
    });
    assert.ok(note.length <= 280);
    assert.equal(note.includes("—"), false);

    const wa = buildWhatsAppFollowUpDraft({
      firstName: "Margaret",
      companyName: "Lifestrong Marketing Inc.",
      catalogUrl: "https://crm.example.com/c/abc123",
    });
    assert.ok(wa.includes("https://crm.example.com/c/abc123"));
    assert.equal(wa.includes("—"), false);
  });

  it("filters corporate gateway scanners & immediate post-send hits for tracking", () => {
    const sentIso = "2026-12-23T04:00:00.000Z";
    assert.equal(
      isLikelyTrackingBot({
        userAgent: "Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/120.0",
        sentAtIso: sentIso,
        nowMs: Date.parse("2026-12-23T04:00:02.000Z"),
      }),
      true,
      "Instant hit within 2s of sending must be treated as scanner"
    );
    assert.equal(
      isLikelyTrackingBot({
        userAgent: "Mozilla/5.0 (compatible; GoogleImageProxy)",
        sentAtIso: sentIso,
        nowMs: Date.parse("2026-12-23T05:00:00.000Z"),
      }),
      true
    );
    assert.equal(
      isLikelyTrackingBot({
        userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15",
        sentAtIso: sentIso,
        nowMs: Date.parse("2026-12-23T05:00:00.000Z"),
      }),
      false
    );
    assert.equal(
      buildTrackedCatalogUrl("https://app.example.com/", "act_123"),
      "https://app.example.com/c/act_123"
    );
    assert.ok(
      buildOpenTrackingPixelHtml("https://app.example.com/", "act_123").includes(
        "/api/track/open/act_123"
      )
    );
    assert.equal(parseCatalogSheetPayload({ kind: "OTHER" }), null);
  });

  it("identifies role-inbox-only entities accurately", () => {
    assert.equal(
      isRoleInboxOnlyForContacts({
        generalEmail: "admin@lifestrong.com.ph",
        contacts: [{ contactType: "ROLE_INBOX", email: "info@lifestrong.com.ph" }],
      }),
      true
    );
    assert.equal(
      isRoleInboxOnlyForContacts({
        generalEmail: "admin@lifestrong.com.ph",
        contacts: [{ contactType: "PERSON", email: "margaret@lifestrong.com.ph" }],
      }),
      false
    );
    assert.equal(
      isRoleInboxOnlyForContacts({
        generalEmail: "admin@lifestrong.com.ph",
        contacts: [
          { contactType: "PERSON", email: "margaret@lifestrong.com.ph", emailStatus: "BOUNCED" },
        ],
      }),
      true
    );
  });
});
