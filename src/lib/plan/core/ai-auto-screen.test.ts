import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  evaluateAutomatedAiScreening,
  parseSbPartnerDossier,
} from "./ai-auto-screen";

describe("evaluateAutomatedAiScreening (Zero-Human Screening)", () => {
  it("auto-approves strict 1st-party verified live site with confidence >= 60", () => {
    const res = evaluateAutomatedAiScreening({
      jobType: "deep_company_research",
      hasFirstPartyCitation: true,
      hasFirstPartyBrandMention: false,
      requiresBrandMention: false,
      staleEvidence: false,
      effectiveConfidence: 72,
      countryMismatchCount: 0,
      verifiedCitationsCount: 1,
    });
    assert.equal(res.decision, "APPROVED");
    assert.equal(res.autoApprove, true);
  });

  it("auto-approves corroborated >=2 fresh 3rd-party live citations with confidence >= 50", () => {
    const res = evaluateAutomatedAiScreening({
      jobType: "website_deep_audit",
      hasFirstPartyCitation: false,
      hasFirstPartyBrandMention: false,
      requiresBrandMention: false,
      staleEvidence: false,
      effectiveConfidence: 55,
      countryMismatchCount: 0,
      verifiedCitationsCount: 2,
    });
    assert.equal(res.decision, "APPROVED");
    assert.equal(res.autoApprove, true);
    assert.equal(res.reason, "CORROBORATED_MULTI_SOURCE_LIVE_HTTP");
  });

  it("auto-rejects single uncorroborated 3rd-party citation", () => {
    const res = evaluateAutomatedAiScreening({
      jobType: "website_deep_audit",
      hasFirstPartyCitation: false,
      hasFirstPartyBrandMention: false,
      requiresBrandMention: false,
      staleEvidence: false,
      effectiveConfidence: 65,
      countryMismatchCount: 0,
      verifiedCitationsCount: 1,
    });
    assert.equal(res.decision, "REJECTED");
    assert.equal(res.reason, "UNCORROBORATED_SINGLE_THIRD_PARTY");
  });

  it("auto-rejects stale evidence (>24m) and low-fit non-target MNCs", () => {
    const stale = evaluateAutomatedAiScreening({
      jobType: "website_deep_audit",
      hasFirstPartyCitation: true,
      hasFirstPartyBrandMention: false,
      requiresBrandMention: false,
      staleEvidence: true,
      effectiveConfidence: 80,
      countryMismatchCount: 0,
      verifiedCitationsCount: 2,
    });
    assert.equal(stale.decision, "REJECTED");
    assert.equal(stale.reason, "STALE_EVIDENCE_OVER_24M");

    const lowFit = evaluateAutomatedAiScreening({
      jobType: "website_deep_audit",
      hasFirstPartyCitation: true,
      hasFirstPartyBrandMention: false,
      requiresBrandMention: false,
      staleEvidence: false,
      effectiveConfidence: 85,
      countryMismatchCount: 0,
      verifiedCitationsCount: 2,
      isLowFitNonTarget: true,
    });
    assert.equal(lowFit.decision, "REJECTED");
    assert.equal(lowFit.reason, "LOW_FIT_NON_TARGET");
  });
});

describe("parseSbPartnerDossier", () => {
  it("extracts nested 8-pillar partnerDossier fields cleanly", () => {
    const parsed = parseSbPartnerDossier({
      effectiveConfidence: 84,
      verifiedDomains: ["lifestrong.com.ph"],
      partnerDossier: {
        verdict: "STRONG_PARTNER",
        verdictReason: "Strong nationwide GT + Watsons reach in PH",
        foundedYear: "2008",
        companyScale: "150+ staff, nationwide distributor",
        distributionChannels: ["Modern Trade", "General Trade", "E-Commerce"],
        keyRetailAccounts: ["Watsons", "SM Beauty"],
        thaiBrandsCarried: ["Cathy Doll", "SnailWhite"],
        conflictRisk: "MEDIUM",
        conflictNotes: "Carries Cathy Doll facial skincare; open in hair treatment",
        regulatoryCapability: "In-house PH FDA notification team",
        priceTier: "MASS",
        recommendedHeroSkus: ["Carebeau Hair Treatment 500ml", "Carebeau Body Massage Oil"],
        pitchAngle: "Offer non-competing hair treatment & spa body line",
        redFlags: ["Requires 60-day credit terms after 3rd shipment"],
      },
    });
    assert.ok(parsed);
    assert.equal(parsed.verdict, "STRONG_PARTNER");
    assert.equal(parsed.conflictRisk, "MEDIUM");
    assert.equal(parsed.priceTier, "MASS");
    assert.equal(parsed.effectiveConfidence, 84);
    assert.deepEqual(parsed.keyRetailAccounts, ["Watsons", "SM Beauty"]);
    assert.equal(parsed.redFlags.length, 1);
  });

  it("returns null when structuredFindingsJson has no partner dossier signals", () => {
    assert.equal(parseSbPartnerDossier({ effectiveConfidence: 70 }), null);
    assert.equal(parseSbPartnerDossier(null), null);
  });
});
