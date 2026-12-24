import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  AI_OPENER_SEGMENT_KEY,
  assembleEmailFromBlocks,
  assembleEmailSegmentsFromBlocks,
  DEFAULT_PITCH_BLOCKS,
  getDefaultActiveBlockIds,
  GREETING_SEGMENT_KEY,
  isGeneralInboxEmail,
  normalizePitchBlocksList,
} from "./pitch-blocks";
import {
  buildDutyAdvantagePhrase,
  buildDutyAdvantagePhraseTh,
  detectPortfolioPositioning,
  extractSenderDisplayName,
  formatPitchGreeting,
  pickNextPitchVariationAngle,
} from "./pitch-builder";

describe("pitch-blocks (20/40/20/20 Commercial Email Patterns)", () => {
  it("detects general role inboxes vs direct buyer emails accurately", () => {
    assert.equal(isGeneralInboxEmail("admin@lifestrong.com.ph"), true);
    assert.equal(isGeneralInboxEmail("info@example.com"), true);
    assert.equal(isGeneralInboxEmail(null), true);
    assert.equal(isGeneralInboxEmail("margaret.lee@lifestrong.com.ph"), false);
  });

  it("auto-selects lean 1-CTA OBM-only blocks by default (OEM OFF) with routing CTA for general inbox and evaluation CTA for direct buyer", () => {
    const generalIds = getDefaultActiveBlockIds(DEFAULT_PITCH_BLOCKS, false);
    assert.ok(generalIds.includes("sb_obm_distribution"));
    assert.equal(generalIds.includes("sb_oem_option"), false, "OEM block must stay OFF by default");
    assert.ok(generalIds.includes("cta_routing"));
    assert.equal(generalIds.includes("cta_evaluation"), false, "Avoid stacking multiple CTAs on role inbox");
    assert.equal(generalIds.includes("cta_whatsapp_viber"), false, "WhatsApp CTA stays optional");

    const directIds = getDefaultActiveBlockIds(DEFAULT_PITCH_BLOCKS, true);
    assert.ok(directIds.includes("sb_obm_distribution"));
    assert.equal(directIds.includes("sb_oem_option"), false);
    assert.ok(directIds.includes("cta_evaluation"));
    assert.equal(directIds.includes("cta_whatsapp_viber"), false);
    assert.equal(directIds.includes("cta_routing"), false);
  });

  it("assembles pure OBM factory-direct email (no OEM confusion) with curated categories, ATIGA, single CTA, and Boy signature", () => {
    const activeIds = getDefaultActiveBlockIds(DEFAULT_PITCH_BLOCKS, false);
    const email = assembleEmailFromBlocks({
      greeting: "Hi Margaret and the Lifestrong Marketing Inc. team,",
      aiOpener:
        "Given Lifestrong's established presence in the Philippines beauty market, we see an opportunity to support your continued portfolio expansion.",
      includeAiOpener: true,
      blocks: DEFAULT_PITCH_BLOCKS,
      activeBlockIds: activeIds,
      tokenContext: {
        companyName: "Lifestrong Marketing Inc.",
        contactName: "Margaret",
        country: "Philippines",
        dutyAdvantage: buildDutyAdvantagePhrase(0, "FDA Philippines"),
        retailers: "Watsons Philippines",
        productCategories:
          "body scrubs, massage oils, shower creams, body lotions, and spa care products",
      },
    });

    assert.ok(email.startsWith("Hi Margaret and the Lifestrong Marketing Inc. team,"));
    assert.ok(email.includes("no trading middlemen"));
    assert.ok(email.includes("Overseas Sales Manager"));
    assert.ok(email.includes("more than 300 products"));
    assert.ok(email.includes("body scrubs, massage oils, shower creams"));
    assert.ok(email.includes("factory-direct pricing"));
    assert.ok(email.includes("Form D under ASEAN ATIGA"));
    assert.ok(email.includes("new brand sourcing or business development"));
    assert.ok(email.includes("Jakkaphan (Boy) Jindarug"));
    assert.equal(/\b(OEM|Private Label)\b/i.test(email), false, "Default OBM email must not confuse buyer with OEM");
    assert.equal(email.includes("{{"), false);
    assert.equal(/without any product overlap/i.test(email), false);
  });

  it("uses fresh AI paragraph variations per block while keeping SIGNATURE strictly verbatim", () => {
    const email = assembleEmailFromBlocks({
      greeting: "Hi Margaret,",
      aiOpener: "Given Lifestrong's presence across Watsons in Philippines.",
      includeAiOpener: true,
      blocks: DEFAULT_PITCH_BLOCKS,
      activeBlockIds: ["sb_credibility", "sb_signature"],
      blockParagraphs: {
        sb_credibility:
          "My name is Boy, Overseas Sales Manager at SB Interlab in Thailand. For over 40 years, we have developed 300+ beauty products shipped across 40+ markets.",
        sb_signature: "SHOULD_NEVER_OVERRIDE_SIGNATURE",
      },
      tokenContext: {
        companyName: "Lifestrong Marketing Inc.",
        contactName: "Margaret",
        country: "Philippines",
        dutyAdvantage: buildDutyAdvantagePhrase(0, "FDA Philippines"),
        retailers: "Watsons Philippines",
      },
    });

    assert.ok(email.includes("developed 300+ beauty products shipped across 40+ markets"));
    assert.ok(email.includes("Jakkaphan (Boy) Jindarug"));
    assert.ok(email.includes("www.carebeau-enjoy.com"));
    assert.equal(email.includes("SHOULD_NEVER_OVERRIDE_SIGNATURE"), false);
  });

  it("assembles natural Thai (TH) translation version from bodyTh and blockParagraphsTh while keeping SIGNATURE verbatim", () => {
    const activeIds = getDefaultActiveBlockIds(DEFAULT_PITCH_BLOCKS, false);
    const emailTh = assembleEmailFromBlocks({
      greeting: formatPitchGreeting("Margaret", "Lifestrong Marketing Inc.", false, "TH"),
      aiOpener:
        "จากศักยภาพของ Lifestrong ในตลาดฟิลิปปินส์ เรามองเห็นโอกาสขยายพอร์ตสินค้าความงามจากโรงงานไทยโดยตรงครับ",
      includeAiOpener: true,
      blocks: DEFAULT_PITCH_BLOCKS,
      activeBlockIds: activeIds,
      blockParagraphs: {
        sb_credibility:
          "ผมบอย ผู้จัดการฝ่ายขายต่างประเทศของ SB Interlab โรงงานผลิตเครื่องสำอางไทยโดยตรงไม่ผ่านคนกลาง กว่า 40 ปี มีสินค้ามากกว่า 300 รายการ",
        sb_signature: "NEVER_OVERRIDE_TH_SIGNATURE",
      },
      language: "TH",
      tokenContext: {
        companyName: "Lifestrong Marketing Inc.",
        contactName: "Margaret",
        country: "Philippines",
        dutyAdvantage: buildDutyAdvantagePhraseTh(0, "FDA Philippines"),
        retailers: "Watsons Philippines",
        productCategories: "body scrubs, massage oils, shower creams",
      },
    });

    assert.ok(emailTh.startsWith("สวัสดีคุณ Margaret และทีมงาน Lifestrong Marketing Inc. ครับ"));
    assert.ok(emailTh.includes("ไม่ผ่านคนกลาง"));
    assert.ok(emailTh.includes("Carebeau"));
    assert.ok(emailTh.includes("Form D ภายใต้ ASEAN ATIGA"));
    assert.ok(emailTh.includes("จักรพันธ์ (บอย) จินดารักษ์"));
    assert.equal(emailTh.includes("NEVER_OVERRIDE_TH_SIGNATURE"), false);
    assert.equal(emailTh.includes("{{"), false);

    const segments = assembleEmailSegmentsFromBlocks({
      greeting: "Hi Margaret,",
      aiOpener: "Opening line.",
      includeAiOpener: true,
      blocks: DEFAULT_PITCH_BLOCKS,
      activeBlockIds: ["sb_credibility", "sb_signature"],
      tokenContext: {
        companyName: "Lifestrong Marketing Inc.",
        contactName: "Margaret",
        country: "Philippines",
        dutyAdvantage: buildDutyAdvantagePhrase(0, "FDA Philippines"),
        retailers: "Watsons",
      },
    });
    assert.deepEqual(
      segments.map((s) => s.key),
      [GREETING_SEGMENT_KEY, AI_OPENER_SEGMENT_KEY, "sb_credibility", "sb_signature"]
    );
  });

  it("normalizes custom user blocks, drops stale default bodyTh on body edits, and falls back safely on invalid input", () => {
    const custom = normalizePitchBlocksList([
      {
        id: "whatsapp_direct",
        title: "Direct WhatsApp",
        category: "CTA",
        body: "Feel free to message me directly on WhatsApp.",
        enabledByDefault: true,
      },
      {
        id: "sb_credibility",
        title: "Direct Factory Credibility",
        category: "BODY",
        body: "I am Somchai, Export Director at SB Interlab.",
        enabledByDefault: true,
      },
    ]);
    assert.equal(custom.length, 2);
    assert.equal(custom[0].id, "whatsapp_direct");
    assert.equal(custom[1].bodyTh, undefined, "Edited system block must not backfill stale default bodyTh");
    assert.equal(extractSenderDisplayName(custom), "Somchai");

    const nextAngle = pickNextPitchVariationAngle("MARGIN_DIRECT", 0.1);
    assert.notEqual(nextAngle.id, "MARGIN_DIRECT");

    const fallback = normalizePitchBlocksList([]);
    assert.equal(fallback.length, DEFAULT_PITCH_BLOCKS.length);
  });

  it("excludes Hair Care & Hair Style when Deep Research conflictNotes mention Hairfix", () => {
    const pos = detectPortfolioPositioning({
      carriedBrands: ["Cathy Doll"],
      conflictNotes: "Owns flagship house brand Hairfix (Keratin Hair Mask & Hair Color Shampoo)",
    });
    assert.ok(pos.overlappingCategories.includes("Hair Care"));
    assert.ok(pos.overlappingCategories.includes("Hair Style"));
    assert.ok(pos.overlappingCategories.includes("Facial Care"));
    const recLabels = pos.recommendedCategories.map((c) => c.label);
    assert.ok(recLabels.includes("Body Care"));
    assert.ok(recLabels.includes("Health & Spa"));
  });
});
