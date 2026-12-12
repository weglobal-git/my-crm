import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  detectAiWritingTells,
  humanizeGeneratedPitch,
  humanizeOutreachText,
} from "./pitch-humanizer";

describe("b2b-humanizer (pitch-humanizer)", () => {
  it("strips em dashes, AI clichés, FOB unit prices, and robotic Reply CATALOG CTAs", () => {
    const aiSlop = [
      "Hi Margaret,",
      "",
      "I noticed Lifestrong's strong market footprint across the Philippines. To complement your current lineup without overlap, I wanted to introduce SB Interlab—a 40-year factory specializing in high-margin Hair Care.",
      "",
      "- Competitive USD FOB pricing ranging from $0.93 to $2.75 with 0% ATIGA duty.",
      "",
      'Reply "CATALOG" and I will send our 1-page Export Partner Kit & USD FOB price list — no call needed.',
    ].join("\n");

    const cleaned = humanizeOutreachText(aiSlop);
    assert.deepEqual(detectAiWritingTells(cleaned), []);
    assert.equal(cleaned.includes("—"), false);
    assert.equal(cleaned.includes("$0.93"), false);
    assert.equal(cleaned.includes("$2.75"), false);
    assert.equal(/high-margin/i.test(cleaned), false);
    assert.equal(/Reply\s+"CATALOG"/i.test(cleaned), false);
    assert.ok(/samples/i.test(cleaned));
  });

  it("humanizes subject, email, and WhatsApp opener cleanly without leaving price leaks", () => {
    const out = humanizeGeneratedPitch({
      pitchEmailSubject: "Expanding your lineup — $1.20 FOB Thailand",
      pitchMessage:
        "Hi Ana,\n\nWe offer seamless skincare supply at ~$1.15–$2.30/unit FOB Thailand and ฿45.\n\nBest,",
      whatsappOpener:
        "Hi Ana, May I drop our 1-page USD Export Partner Kit here?",
    });

    assert.deepEqual(detectAiWritingTells(out.pitchEmailSubject), []);
    assert.deepEqual(detectAiWritingTells(out.pitchMessage), []);
    assert.deepEqual(detectAiWritingTells(out.whatsappOpener), []);
    assert.ok(/samples/i.test(out.whatsappOpener));
  });

  it("rewrites stiff robotic phrases (operate as, we seek, streamlines communication, curated, optimize) into plain human Gmail phrasing", () => {
    const robotic = [
      "We operate as a direct Thai beauty manufacturer backed by over 40 years of operational experience.",
      "We seek a qualified distributor for our curated Carebeau range to optimize your landed costs.",
      "Complete documentation is provided for local registration.",
      "I can gladly share indicative commercial terms, volume requirements, and physical product samples.",
      "Connecting via WhatsApp is also an option if that streamlines communication.",
    ].join("\n\n");

    assert.ok(detectAiWritingTells(robotic).includes("AI_BUZZWORD"));
    const cleaned = humanizeOutreachText(robotic);
    assert.deepEqual(detectAiWritingTells(cleaned), []);
    assert.ok(cleaned.includes("We're a direct"));
    assert.ok(cleaned.includes("We're looking for a distributor"));
    assert.ok(cleaned.includes("Feel free to message me on WhatsApp too if that's easier for you."));
    assert.equal(/streamlines communication|operate as|We seek|indicative commercial terms|curated/i.test(cleaned), false);
  });
});
