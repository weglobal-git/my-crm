import test from "node:test";
import assert from "node:assert/strict";
import {
  computeYoYRevenueGrowthPct,
  convertToUsd,
  formatCompactCurrency,
  getOfficialFinancialPortal,
  mapFrenchInseeHeadcountCode,
  normalizeFinancialHistory,
  serializeEntityFinancialProfile,
} from "./financial-profile";

test("financial-profile: converts Top 30 currencies accurately to USD", () => {
  assert.equal(convertToUsd(575_000_000, "PHP"), 10_000_000);
  assert.equal(convertToUsd(44_500_000, "MYR"), 10_000_000);
  assert.equal(convertToUsd(13_400_000, "SGD"), 10_000_000);
  assert.equal(convertToUsd(null, "PHP"), null);
  assert.equal(convertToUsd(1000, "UNKNOWN"), 1000); // falls back to USD
});

test("financial-profile: formats compact currency with negatives and symbols", () => {
  assert.equal(formatCompactCurrency(44_052_000_000, "EUR"), "€44.05B");
  assert.equal(formatCompactCurrency(125_400_000, "PHP"), "₱125.4M");
  assert.equal(formatCompactCurrency(-2_500_000, "MYR"), "-RM2.5M");
  assert.equal(formatCompactCurrency(null, "USD"), "—");
});

test("financial-profile: computes YoY revenue growth from multi-year history", () => {
  const normalized = normalizeFinancialHistory({
    auditorName: "SGV & Co.",
    years: [
      {
        fiscalYear: 2023,
        revenueLocal: 100_000_000,
        netProfitLocal: 8_000_000,
        currency: "PHP",
      },
      {
        fiscalYear: 2024,
        revenueLocal: 125_000_000,
        netProfitLocal: 12_000_000,
        currency: "PHP",
      },
    ],
  });
  assert.ok(normalized);
  assert.equal(normalized.years[0].fiscalYear, 2024);
  assert.equal(computeYoYRevenueGrowthPct(normalized.years), 25);
});

test("financial-profile: serializes empty entity cleanly to null and populated entity with YoY", () => {
  assert.equal(serializeEntityFinancialProfile({}), null);

  const dto = serializeEntityFinancialProfile({
    auditedRevenueUsd: 4_500_000,
    auditedRevenueLocal: 20_025_000,
    auditedNetProfitLocal: 1_800_000,
    revenueCurrency: "MYR",
    revenueFiscalYear: 2024,
    financialConfidence: "AUDITED_GOV_FILING",
    financialSource: "MY_SSM_EINFO",
    paidUpCapitalLocal: 5_000_000,
    paidUpCapitalCurrency: "MYR",
    employeeCount: 85,
    financialHistoryJson: {
      years: [
        { fiscalYear: 2024, revenueLocal: 20_025_000, currency: "MYR" },
        { fiscalYear: 2023, revenueLocal: 16_020_000, currency: "MYR" },
      ],
    },
  });

  assert.ok(dto);
  assert.equal(dto.auditedRevenueUsd, 4_500_000);
  assert.equal(dto.yoyRevenueGrowthPct, 25);
  assert.equal(dto.financialConfidence, "AUDITED_GOV_FILING");
  assert.equal(dto.employeeCount, 85);
});

test("financial-profile: resolves official portals & French INSEE headcount codes", () => {
  assert.equal(getOfficialFinancialPortal("ph")?.disclosureType, "PAY_PER_FILE");
  assert.equal(getOfficialFinancialPortal("kr")?.supportsAutoGovFetch, true);
  assert.equal(getOfficialFinancialPortal("fr")?.supportsAutoGovFetch, true);
  assert.equal(mapFrenchInseeHeadcountCode("22"), 150);
  assert.equal(mapFrenchInseeHeadcountCode(null), null);
});
