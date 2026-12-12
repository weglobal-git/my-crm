import assert from "node:assert/strict";
import test from "node:test";
import {
  buildCountryMasterMatrixRows,
  COUNTRY_REGISTRY_MATRIX,
  formatMocPeriodLabel,
  getCountryRegistryProfile,
} from "./country-data-matrix";
import type { ExportCountryRadarRow } from "../plan-snapshot";

test("country-data-matrix: covers all Top 30 Thailand cosmetic export markets with clear decisions", () => {
  const top30Codes = [
    "PH", "JP", "AU", "MM", "CN", "VN", "MY", "LA", "KR", "HK",
    "IN", "SG", "GB", "TW", "US", "AE", "ID", "RU", "BT", "NZ",
    "NG", "IL", "SA", "BD", "FR", "MX", "TZ", "DE", "KH", "PK",
  ];
  for (const cc of top30Codes) {
    const profile = COUNTRY_REGISTRY_MATRIX[cc];
    assert.ok(profile, `Missing Top 30 registry profile for ${cc}`);
    assert.ok(profile.countryNameTh.length > 0);
    assert.ok(profile.decisionNoteTh.length > 5);
    assert.ok(profile.importerHowToTh.length > 5);
    assert.ok(profile.financialHowToTh.length > 5);
  }
  assert.equal(COUNTRY_REGISTRY_MATRIX.KR.decision, "BUILD_FREE_API");
  assert.equal(COUNTRY_REGISTRY_MATRIX.JP.decision, "BUILD_FREE_API");
  assert.equal(COUNTRY_REGISTRY_MATRIX.GB.decision, "BUILD_FREE_API");
  assert.equal(COUNTRY_REGISTRY_MATRIX.FR.decision, "DONE_CONNECTED");
  assert.equal(COUNTRY_REGISTRY_MATRIX.MY.decision, "DONE_CONNECTED");
  assert.equal(COUNTRY_REGISTRY_MATRIX.PH.decision, "USE_BL_AND_AI");
  assert.equal(COUNTRY_REGISTRY_MATRIX.PH.financialAccessTier, "PAY_PER_FILE");
});

test("country-data-matrix: falls back gracefully for non-catalog countries and formats Thai MOC period", () => {
  const fallback = getCountryRegistryProfile("br", "บราซิล");
  assert.equal(fallback.countryCode, "BR");
  assert.equal(fallback.countryNameTh, "บราซิล");
  assert.equal(fallback.decision, "SKIP_FOR_NOW");
  assert.equal(formatMocPeriodLabel(2026, 10), "MOC สะสม ม.ค.-ต.ค. 2026 (10 เดือน)");
  assert.equal(formatMocPeriodLabel(2026, 12), "MOC ทั้งปี 2026 (12 เดือน)");
});

test("country-data-matrix: merges live MOC rows sorted by export YTD with avg monthly", () => {
  const mockCountries: ExportCountryRadarRow[] = [
    {
      countryCode: "MY",
      countryName: "Malaysia",
      countryNameTh: "มาเลเซีย",
      thExportYtdThb: 3_638_000_000,
      thExportPrevYtdThb: 3_400_000_000,
      yoyGrowthPct: 7,
      thExportMonthThb: 350_000_000,
      thExportYtdUsd: 100_000_000,
      thExportTons: 1000,
      avgThbPerKg: 100,
      crmWonYtdThb: 0,
      crmOpenThb: 0,
      crmCompaniesCount: 0,
      importerLeadsCount: 41,
      marketListingsCount: 20,
      whiteSpaceScore: 80,
      riskLevel: "LOW",
      riskTags: [],
      regSummary: "",
    },
    {
      countryCode: "PH",
      countryName: "Philippines",
      countryNameTh: "ฟิลิปปินส์",
      thExportYtdThb: 7_076_000_000,
      thExportPrevYtdThb: 6_611_000_000,
      yoyGrowthPct: 7,
      thExportMonthThb: 718_000_000,
      thExportYtdUsd: 200_000_000,
      thExportTons: 2000,
      avgThbPerKg: 110,
      crmWonYtdThb: 500_000,
      crmOpenThb: 0,
      crmCompaniesCount: 1,
      importerLeadsCount: 15,
      marketListingsCount: 11,
      whiteSpaceScore: 95,
      riskLevel: "LOW",
      riskTags: [],
      regSummary: "",
    },
  ];
  const rows = buildCountryMasterMatrixRows(mockCountries, 10);
  assert.equal(rows[0].countryCode, "PH");
  assert.equal(rows[0].countryNameTh, "ฟิลิปปินส์");
  assert.equal(rows[0].rank, 1);
  assert.equal(Math.round(rows[0].avgMonthlyThb / 1e6), 708);
  assert.equal(rows[1].countryCode, "MY");
  assert.equal(rows[1].rank, 2);
});
