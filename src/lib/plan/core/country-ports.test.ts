import test from "node:test";
import assert from "node:assert/strict";
import {
  EXPORT_SEA_PORTS,
  calculateHaversineKm,
  findNearestCountryPort,
  formatPortDistanceKm,
  getCountrySeaPorts,
} from "./country-ports";
import { isCoordinateWithinCountry } from "./geocoder";

const EXPECTED_COUNTRIES = [
  "PH",
  "VN",
  "MY",
  "SG",
  "AE",
  "SA",
  "ID",
  "FR",
  "NO",
  "FI",
  "GB",
  "AU",
  "JP",
  "TW",
  "US",
  "NG",
  "KR",
  "HK",
  "IN",
  "MM",
  "KH",
] as const;

// ============================================================================
// 1. Dataset Integrity & Bounding-Box Validation
// ============================================================================

test("EVERY port in EXPORT_SEA_PORTS passes isCoordinateWithinCountry", () => {
  assert.equal(EXPORT_SEA_PORTS.length, 43);

  const seenCodes = new Set<string>();
  const primaryCountByCountry = new Map<string, number>();

  for (const port of EXPORT_SEA_PORTS) {
    assert.equal(
      isCoordinateWithinCountry(port.countryCode, port.lat, port.lng),
      true,
      `Port ${port.code} (${port.name}) at (${port.lat}, ${port.lng}) failed isCoordinateWithinCountry("${port.countryCode}")`
    );

    assert.match(
      port.code,
      /^[A-Z]{5}$/,
      `Port code ${port.code} must be a 5-letter UN/LOCODE`
    );
    assert.equal(
      port.code.slice(0, 2),
      port.countryCode,
      `Port code ${port.code} prefix must match countryCode ${port.countryCode}`
    );
    assert.equal(
      seenCodes.has(port.code),
      false,
      `Duplicate UN/LOCODE found: ${port.code}`
    );
    seenCodes.add(port.code);

    assert.ok(port.name.trim().length > 0, `Port ${port.code} needs a name`);
    assert.ok(
      port.shortName.trim().length > 0,
      `Port ${port.code} needs a shortName`
    );

    if (port.isPrimary) {
      primaryCountByCountry.set(
        port.countryCode,
        (primaryCountByCountry.get(port.countryCode) ?? 0) + 1
      );
    }
  }

  // Every required SB Interlab market is covered with exactly 1 primary gateway first
  for (const cc of EXPECTED_COUNTRIES) {
    const ports = getCountrySeaPorts(cc);
    assert.ok(ports.length >= 1, `Expected at least 1 sea port for ${cc}`);
    assert.equal(
      primaryCountByCountry.get(cc),
      1,
      `Expected exactly 1 primary port for ${cc}`
    );
    assert.equal(
      ports[0].isPrimary,
      true,
      `Primary port must appear first for ${cc}`
    );
  }
});

test("getCountrySeaPorts normalizes case/whitespace, returns defensive copies, and handles unknown codes", () => {
  const phLower = getCountrySeaPorts("  ph ");
  assert.equal(phLower.length, 4);
  assert.deepEqual(
    phLower.map((p) => p.code),
    ["PHMNL", "PHSFS", "PHBTG", "PHCEB"]
  );

  // Mutating returned array or objects must not mutate module state
  phLower[0].name = "MUTATED";
  phLower.pop();
  const phFresh = getCountrySeaPorts("PH");
  assert.equal(phFresh.length, 4);
  assert.equal(phFresh[0].name, "Port of Manila");

  assert.deepEqual(getCountrySeaPorts(null), []);
  assert.deepEqual(getCountrySeaPorts(undefined), []);
  assert.deepEqual(getCountrySeaPorts(""), []);
  assert.deepEqual(getCountrySeaPorts("   "), []);
  assert.deepEqual(getCountrySeaPorts("ZZ"), []);
});

// ============================================================================
// 2. Haversine Formula Accuracy
// ============================================================================

test("calculateHaversineKm computes accurate great-circle distances and handles edge cases", () => {
  // Identical point -> 0 km
  assert.equal(calculateHaversineKm(14.5995, 120.9553, 14.5995, 120.9553), 0);

  // 1 degree of latitude along a meridian ≈ 111.195 km (R = 6371)
  const oneDegLat = calculateHaversineKm(0, 100, 1, 100);
  assert.ok(
    Math.abs(oneDegLat - 111.195) < 0.05,
    `Expected ~111.195 km, got ${oneDegLat}`
  );

  // Symmetry: d(A, B) === d(B, A)
  const d1 = calculateHaversineKm(14.5995, 120.9553, 1.2756, 103.781);
  const d2 = calculateHaversineKm(1.2756, 103.781, 14.5995, 120.9553);
  assert.ok(Math.abs(d1 - d2) < 1e-9);

  // Antipodal points should never produce NaN (~π * 6371 ≈ 20,015.09 km)
  const antipodal = calculateHaversineKm(0, 0, 0, 180);
  assert.ok(
    Math.abs(antipodal - Math.PI * 6371) < 0.1,
    `Expected ~20015.09 km, got ${antipodal}`
  );

  // Invalid inputs -> NaN
  assert.equal(Number.isNaN(calculateHaversineKm(Number.NaN, 100, 1, 100)), true);
  assert.equal(Number.isNaN(calculateHaversineKm(1, Number.POSITIVE_INFINITY, 1, 100)), true);
  assert.equal(Number.isNaN(calculateHaversineKm(91, 100, 1, 100)), true);
  assert.equal(Number.isNaN(calculateHaversineKm(1, 181, 1, 100)), true);
});

// ============================================================================
// 3. Real 5 Spot-Check Companies Nearest-Port & Haversine Verification
// ============================================================================

test("findNearestCountryPort matches accurate Haversine distances for all 5 real spot-check companies", () => {
  // 1. Vanity Connections (PH) — Angeles City, Pampanga (15.163476, 120.55806)
  // Closer to Port of Subic Bay (PHSFS, ~48.6 km) than Port of Manila (PHMNL, ~75.8 km)
  const vanity = findNearestCountryPort("PH", 15.163476, 120.55806);
  assert.ok(vanity);
  assert.equal(vanity.port.code, "PHSFS");
  assert.equal(vanity.port.shortName, "Subic Bay Port");
  assert.ok(
    Math.abs(vanity.distanceKm - 48.55) < 0.2,
    `Expected Vanity Connections -> PHSFS ~48.55 km, got ${vanity.distanceKm}`
  );
  const vanityToManila = calculateHaversineKm(15.163476, 120.55806, 14.5995, 120.9553);
  assert.ok(vanity.distanceKm < vanityToManila);

  // 2. CTY TNHH TMDV HOÀ PHÚC (VN) — HCMC (10.7665, 106.628602) -> Cat Lai Port (VNSGN, ~17.85 km)
  const hoaPhuc = findNearestCountryPort("VN", 10.7665, 106.628602);
  assert.ok(hoaPhuc);
  assert.equal(hoaPhuc.port.code, "VNSGN");
  assert.equal(hoaPhuc.port.shortName, "Cat Lai Port");
  assert.ok(
    Math.abs(hoaPhuc.distanceKm - 17.85) < 0.2,
    `Expected Hoà Phúc -> VNSGN ~17.85 km, got ${hoaPhuc.distanceKm}`
  );

  // 3. HARESH ENTERPRISES (S) PTE. LTD. (SG) — Kaki Bukit, SG (1.336294, 103.910923) -> Pasir Panjang (SGSIN, ~15.95 km)
  const haresh = findNearestCountryPort("SG", 1.336294, 103.910923);
  assert.ok(haresh);
  assert.equal(haresh.port.code, "SGSIN");
  assert.equal(haresh.port.shortName, "Pasir Panjang Port");
  assert.ok(
    Math.abs(haresh.distanceKm - 15.95) < 0.2,
    `Expected Haresh SG -> SGSIN ~15.95 km, got ${haresh.distanceKm}`
  );

  // 4. DATTA SHREE SDN. BHD. (MY) — Batu Caves, Selangor (3.249711, 101.650961) -> Port Klang (MYPKG, ~40.14 km)
  const dattaShree = findNearestCountryPort("MY", 3.249711, 101.650961);
  assert.ok(dattaShree);
  assert.equal(dattaShree.port.code, "MYPKG");
  assert.equal(dattaShree.port.shortName, "Port Klang");
  assert.ok(
    Math.abs(dattaShree.distanceKm - 40.14) < 0.2,
    `Expected Datta Shree MY -> MYPKG ~40.14 km, got ${dattaShree.distanceKm}`
  );

  // 5. Jasmine Beauty Company (SA) — Jeddah (21.427754, 39.190334) -> Jeddah Islamic Port (SAJED, ~4.97 km)
  const jasmine = findNearestCountryPort("SA", 21.427754, 39.190334);
  assert.ok(jasmine);
  assert.equal(jasmine.port.code, "SAJED");
  assert.equal(jasmine.port.shortName, "Jeddah Port");
  assert.ok(
    Math.abs(jasmine.distanceKm - 4.97) < 0.2,
    `Expected Jasmine Beauty SA -> SAJED ~4.97 km, got ${jasmine.distanceKm}`
  );
  assert.equal(formatPortDistanceKm(jasmine.distanceKm), "5.0 km");
});

test("findNearestCountryPort selects geographically closest secondary port when appropriate", () => {
  // Hanoi -> Hai Phong Port (VNHPH)
  const hanoi = findNearestCountryPort("vn", 21.0285, 105.8542);
  assert.equal(hanoi?.port.code, "VNHPH");

  // Cebu City -> Port of Cebu (PHCEB)
  const cebu = findNearestCountryPort("PH", 10.3157, 123.8854);
  assert.equal(cebu?.port.code, "PHCEB");

  // Riyadh -> King Abdulaziz Port Dammam (SADMN, ~395 km vs Jeddah ~850 km)
  const riyadh = findNearestCountryPort("SA", 24.7136, 46.6753);
  assert.equal(riyadh?.port.code, "SADMN");

  // Exact port location -> 0 km
  const atJebelAli = findNearestCountryPort("AE", 24.9857, 55.0273);
  assert.equal(atJebelAli?.port.code, "AEJEA");
  assert.equal(atJebelAli?.distanceKm, 0);
});

// ============================================================================
// 4. Null Handling & Distance Formatting
// ============================================================================

test("findNearestCountryPort returns null cleanly for unknown countries and invalid coords", () => {
  // Unknown / empty country codes
  assert.equal(findNearestCountryPort(null, 14.5995, 120.9553), null);
  assert.equal(findNearestCountryPort(undefined, 14.5995, 120.9553), null);
  assert.equal(findNearestCountryPort("", 14.5995, 120.9553), null);
  assert.equal(findNearestCountryPort("   ", 14.5995, 120.9553), null);
  assert.equal(findNearestCountryPort("ZZ", 14.5995, 120.9553), null);

  // Invalid / non-finite / out-of-range / Null Island coordinates
  assert.equal(findNearestCountryPort("PH", Number.NaN, 120.9553), null);
  assert.equal(findNearestCountryPort("PH", 14.5995, Number.NaN), null);
  assert.equal(findNearestCountryPort("PH", Number.POSITIVE_INFINITY, 120.9553), null);
  assert.equal(findNearestCountryPort("PH", 14.5995, Number.NEGATIVE_INFINITY), null);
  assert.equal(findNearestCountryPort("PH", 95, 120.9553), null);
  assert.equal(findNearestCountryPort("PH", -91, 120.9553), null);
  assert.equal(findNearestCountryPort("PH", 14.5995, 181), null);
  assert.equal(findNearestCountryPort("PH", 14.5995, -181), null);
  assert.equal(findNearestCountryPort("SG", 0, 0), null);
  assert.equal(findNearestCountryPort("SG", 0.00001, -0.00001), null);
});

test("formatPortDistanceKm formats short, medium, long, and invalid distances cleanly", () => {
  assert.equal(formatPortDistanceKm(0), "0 km");
  assert.equal(formatPortDistanceKm(0.02), "0 km");
  assert.equal(formatPortDistanceKm(0.42), "0.4 km");
  assert.equal(formatPortDistanceKm(4.8), "4.8 km");
  assert.equal(formatPortDistanceKm(4.84), "4.8 km");
  assert.equal(formatPortDistanceKm(9.94), "9.9 km");
  assert.equal(formatPortDistanceKm(9.96), "10 km");
  assert.equal(formatPortDistanceKm(14.2), "14 km");
  assert.equal(formatPortDistanceKm(124.7), "125 km");
  assert.equal(formatPortDistanceKm(1450.4), "1,450 km");
  assert.equal(formatPortDistanceKm(-1), "—");
  assert.equal(formatPortDistanceKm(Number.NaN), "—");
  assert.equal(formatPortDistanceKm(Number.POSITIVE_INFINITY), "—");
});
