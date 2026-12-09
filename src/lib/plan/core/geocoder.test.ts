import test from "node:test";
import assert from "node:assert/strict";
import {
  COUNTRY_BBOX,
  _resetNominatimThrottleForTests,
  extractCoordsFromSnapshot,
  extractSingaporePostalCode,
  geocodeExportEntity,
  geocodeSgOneMap,
  geocodeWithGoogle,
  geocodeWithNominatim,
  isCoordinateWithinCountry,
  isCountryNameOnlyQuery,
  type FetchLike,
} from "./geocoder";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

// ============================================================================
// 1. Country Bounding Box & Real-Coordinate Sanity Validation
// ============================================================================

test("isCoordinateWithinCountry accepts genuine coordinates across core markets", () => {
  assert.equal(isCoordinateWithinCountry("SG", 1.2839, 103.8172), true); // Bukit Merah, SG
  assert.equal(isCoordinateWithinCountry("PH", 14.6005, 120.9733), true); // Binondo, Manila
  assert.equal(isCoordinateWithinCountry("VN", 10.7769, 106.7009), true); // HCMC
  assert.equal(isCoordinateWithinCountry("MY", 3.139, 101.6869), true); // Kuala Lumpur
  assert.equal(isCoordinateWithinCountry("MY", 4.3995, 113.9914), true); // Miri, Sarawak
  assert.equal(isCoordinateWithinCountry("AE", 25.2712, 55.3075), true); // Deira, Dubai
  assert.equal(isCoordinateWithinCountry("SA", 24.7136, 46.6753), true); // Riyadh
  assert.equal(isCoordinateWithinCountry("ID", -6.2088, 106.8456), true); // Jakarta
  assert.equal(isCoordinateWithinCountry("FR", 48.8698, 2.3079), true); // Paris
  assert.equal(isCoordinateWithinCountry("FR", 41.9192, 8.7386), true); // Ajaccio, Corsica
  assert.equal(isCoordinateWithinCountry("NO", 59.9139, 10.7522), true); // Oslo
  assert.equal(isCoordinateWithinCountry("FI", 60.1699, 24.9384), true); // Helsinki
  assert.equal(isCoordinateWithinCountry("GB", 51.5074, -0.1278), true); // London
  assert.equal(isCoordinateWithinCountry("AU", -33.8688, 151.2093), true); // Sydney
  assert.equal(isCoordinateWithinCountry("JP", 35.6762, 139.6503), true); // Tokyo
  assert.equal(isCoordinateWithinCountry("TW", 25.033, 121.5654), true); // Taipei
  assert.equal(isCoordinateWithinCountry("US", 34.0522, -118.2437), true); // Los Angeles
  assert.equal(isCoordinateWithinCountry("NG", 6.5244, 3.3792), true); // Lagos
  assert.equal(isCoordinateWithinCountry("TH", 13.7563, 100.5018), true); // Bangkok
  assert.equal(isCoordinateWithinCountry("KR", 37.5665, 126.978), true); // Seoul
  assert.equal(isCoordinateWithinCountry("CN", 31.2304, 121.4737), true); // Shanghai
  assert.equal(isCoordinateWithinCountry("HK", 22.3193, 114.1694), true); // Hong Kong
  assert.equal(isCoordinateWithinCountry("IN", 19.076, 72.8777), true); // Mumbai
  assert.ok(COUNTRY_BBOX.SG && COUNTRY_BBOX.FR && COUNTRY_BBOX.PH);
});

test("isCoordinateWithinCountry strictly rejects wrong-country, Null Island, and invalid coordinates", () => {
  // Italy coordinates on FR MUST be rejected (both Rome & Milan!)
  assert.equal(isCoordinateWithinCountry("FR", 41.9028, 12.4964), false); // Rome
  assert.equal(isCoordinateWithinCountry("FR", 45.4642, 9.19), false); // Milan
  assert.equal(isCoordinateWithinCountry("FR", 16.265, -61.585), false); // Guadeloupe (outside mainland FR)

  // Cross-border rejections
  assert.equal(isCoordinateWithinCountry("SG", 1.4927, 103.7414), false); // Johor Bahru (MY) on SG
  assert.equal(isCoordinateWithinCountry("SG", 13.7563, 100.5018), false); // Bangkok on SG
  assert.equal(isCoordinateWithinCountry("PH", 13.7563, 100.5018), false); // Bangkok on PH
  assert.equal(isCoordinateWithinCountry("AE", 24.7136, 46.6753), false); // Riyadh (SA) on AE
  assert.equal(isCoordinateWithinCountry("NO", 60.1699, 24.9384), false); // Helsinki (FI) on NO
  assert.equal(isCoordinateWithinCountry("NO", 59.3293, 18.0686), false); // Stockholm (SE) on NO
  assert.equal(isCoordinateWithinCountry("NO", 69.6492, 18.9553), true); // Tromsø (NO) valid!
  assert.equal(isCoordinateWithinCountry("FR", 60.1699, 24.9384), false);

  // Null Island, NaN, Infinity, unknown country
  assert.equal(isCoordinateWithinCountry("SG", 0, 0), false);
  assert.equal(isCoordinateWithinCountry("PH", Number.NaN, 121.0), false);
  assert.equal(isCoordinateWithinCountry("PH", 14.5, Number.POSITIVE_INFINITY), false);
  assert.equal(isCoordinateWithinCountry("PH", 95, 121.0), false);
  assert.equal(isCoordinateWithinCountry("ZZ", 14.5, 121.0), false);
  assert.equal(isCoordinateWithinCountry("", 14.5, 121.0), false);
});

test("isCountryNameOnlyQuery prevents geocoding generic country names", () => {
  assert.equal(isCountryNameOnlyQuery("Singapore", "SG"), true);
  assert.equal(isCountryNameOnlyQuery("Philippines", "PH"), true);
  assert.equal(isCountryNameOnlyQuery("France", "FR"), true);
  assert.equal(isCountryNameOnlyQuery("Norge", "NO"), true);
  assert.equal(isCountryNameOnlyQuery("  ", "AE"), true);
  assert.equal(isCountryNameOnlyQuery("163 Bukit Merah Central, Singapore 150163", "SG"), false);
  assert.equal(isCountryNameOnlyQuery("Manila", "PH"), false);
  assert.equal(isCountryNameOnlyQuery("Jakarta", "ID"), false);
});

// ============================================================================
// 2. Stage 1: Existing Source Snapshot Extraction
// ============================================================================

test("extractCoordsFromSnapshot extracts verified coords from multiple snapshot shapes", () => {
  const fromPlacesV1 = extractCoordsFromSnapshot(
    "PH",
    {
      location: { latitude: 14.6005022, longitude: 120.9733155 },
      formattedAddress: "455 Juan Luna St, Binondo, Manila, Philippines",
    },
    "GOOGLE_PLACES"
  );
  assert.deepEqual(fromPlacesV1, {
    latitude: 14.600502,
    longitude: 120.973316,
    geocodeSource: "GOOGLE_PLACES",
    matchedAddress: "455 Juan Luna St, Binondo, Manila, Philippines",
  });

  const fromLegacyGeom = extractCoordsFromSnapshot(
    "AE",
    {
      geometry: { location: { lat: 25.2712, lng: 55.3075 } },
      formatted_address: "Naif Rd, Deira, Dubai, UAE",
    },
    "GOOGLE_GEOCODE"
  );
  assert.deepEqual(fromLegacyGeom, {
    latitude: 25.2712,
    longitude: 55.3075,
    geocodeSource: "GOOGLE_GEOCODE",
    matchedAddress: "Naif Rd, Deira, Dubai, UAE",
  });

  const fromTopLevelStrings = extractCoordsFromSnapshot(
    "VN",
    { lat: "10.776889", lng: "106.700806" },
    "GOOGLE_PLACES"
  );
  assert.deepEqual(fromTopLevelStrings, {
    latitude: 10.776889,
    longitude: 106.700806,
    geocodeSource: "GOOGLE_PLACES",
    matchedAddress: null,
  });
});

test("extractCoordsFromSnapshot rejects wrong-country and Null Island coordinates", () => {
  // Italy (Rome) coords on FR entity -> MUST return null
  assert.equal(
    extractCoordsFromSnapshot("FR", {
      location: { latitude: 41.9028, longitude: 12.4964 },
    }),
    null
  );
  // Italy (Milan) coords on FR entity -> MUST return null
  assert.equal(
    extractCoordsFromSnapshot("FR", {
      geometry: { location: { lat: 45.4642, lng: 9.19 } },
    }),
    null
  );
  // Null Island
  assert.equal(extractCoordsFromSnapshot("SG", { lat: 0, lng: 0 }), null);
  // Snapshot without coords
  assert.equal(
    extractCoordsFromSnapshot("PH", { hsCode: "330730", brandsSample: ["Test"] }),
    null
  );
});

// ============================================================================
// 3. Stage 2: Singapore Official OneMap Parsing
// ============================================================================

test("extractSingaporePostalCode extracts 6-digit Singapore postal codes accurately", () => {
  assert.equal(
    extractSingaporePostalCode("163 Bukit Merah Central, #03-3593, Singapore 150163"),
    "150163"
  );
  assert.equal(extractSingaporePostalCode("RAFFLES QUAY, Singapore 048583"), "048583");
  assert.equal(extractSingaporePostalCode("118 Pioneer Road, Tuas"), null);
});

test("geocodeSgOneMap queries 6-digit postal first and parses SG_ONEMAP response", async () => {
  const calledUrls: string[] = [];
  const mockFetch: FetchLike = async (input) => {
    const url = String(input);
    calledUrls.push(url);
    return jsonResponse({
      found: 1,
      results: [
        {
          SEARCHVAL: "163 BUKIT MERAH CENTRAL",
          ADDRESS: "163 BUKIT MERAH CENTRAL SINGAPORE 150163",
          LATITUDE: "1.28391234",
          LONGITUDE: "103.81724567",
        },
      ],
    });
  };

  const res = await geocodeSgOneMap(
    {
      countryCode: "SG",
      address: "163 Bukit Merah Central, #03-3593, Singapore 150163",
    },
    { fetchFn: mockFetch }
  );

  assert.equal(calledUrls.length, 1);
  assert.match(calledUrls[0], /searchVal=150163/);
  assert.deepEqual(res, {
    latitude: 1.283912,
    longitude: 103.817246,
    geocodeSource: "SG_ONEMAP",
    matchedAddress: "163 BUKIT MERAH CENTRAL SINGAPORE 150163",
  });
});

test("geocodeSgOneMap falls back to cleaned street name when postal yields 0 hits and handles 401 cleanly", async () => {
  const calledUrls: string[] = [];
  const mockFetch: FetchLike = async (input) => {
    const url = String(input);
    calledUrls.push(url);
    if (url.includes("searchVal=999999")) {
      return jsonResponse({ found: 0, results: [] });
    }
    return jsonResponse({
      found: 1,
      results: [
        {
          ADDRESS: "118 PIONEER ROAD SINGAPORE 639598",
          LATITUDE: "1.321011",
          LONGITUDE: "103.655122",
        },
      ],
    });
  };

  const res = await geocodeSgOneMap(
    {
      countryCode: "SG",
      address: "118 Pioneer Road, #02-01, Singapore 999999",
    },
    { fetchFn: mockFetch }
  );

  assert.equal(calledUrls.length, 2);
  assert.match(calledUrls[0], /searchVal=999999/);
  assert.match(calledUrls[1], /searchVal=118%20Pioneer%20Road/);
  assert.equal(res?.geocodeSource, "SG_ONEMAP");
  assert.equal(res?.latitude, 1.321011);

  // 401 Unauthorized handling (zero fabricated fallback!)
  let sawUnauth = false;
  const unauthRes = await geocodeSgOneMap(
    { countryCode: "SG", address: "61 Kaki Bukit Ave 1, Singapore 417943" },
    {
      fetchFn: async () => jsonResponse({ message: "Unauthorized" }, 401),
      onOneMapUnauthorized: () => {
        sawUnauth = true;
      },
    }
  );
  assert.equal(sawUnauth, true);
  assert.equal(unauthRes, null);
});

// ============================================================================
// 4. Stage 3: Google Geocoding API & Google Places API (New) Parsing + Guards
// ============================================================================

test("geocodeWithGoogle parses valid Google Geocode response and rejects country-only or wrong-country results", async () => {
  // 4a. Valid Paris address
  const okRes = await geocodeWithGoogle(
    {
      countryCode: "FR",
      address: "16 PLACE VENDOME 75001 PARIS",
    },
    {
      googleApiKey: "test-key",
      fetchFn: async (input) => {
        const url = String(input);
        assert.match(url, /components=country:FR/);
        return jsonResponse({
          status: "OK",
          results: [
            {
              formatted_address: "16 Pl. Vendôme, 75001 Paris, France",
              types: ["street_address"],
              address_components: [
                { short_name: "FR", long_name: "France", types: ["country", "political"] },
              ],
              geometry: { location: { lat: 48.867432, lng: 2.329412 } },
            },
          ],
        });
      },
    }
  );
  assert.deepEqual(okRes, {
    latitude: 48.867432,
    longitude: 2.329412,
    geocodeSource: "GOOGLE_GEOCODE",
    matchedAddress: "16 Pl. Vendôme, 75001 Paris, France",
  });

  // 4b. Country-only centroid result MUST be rejected!
  const centroidRes = await geocodeWithGoogle(
    {
      countryCode: "FR",
      address: "123 Unknown Building, Somewhere",
    },
    {
      googleApiKey: "test-key",
      fetchFn: async (input) => {
        const url = String(input);
        if (url.includes("geocode/json")) {
          return jsonResponse({
            status: "OK",
            results: [
              {
                formatted_address: "France",
                types: ["country", "political"],
                address_components: [
                  { short_name: "FR", long_name: "France", types: ["country", "political"] },
                ],
                geometry: { location: { lat: 46.227638, lng: 2.213749 } },
              },
            ],
          });
        }
        // Places API also returns country-only -> rejected!
        return jsonResponse({
          places: [
            {
              formattedAddress: "France",
              types: ["country", "political"],
              addressComponents: [{ shortText: "FR", types: ["country", "political"] }],
              location: { latitude: 46.227638, longitude: 2.213749 },
            },
          ],
        });
      },
    }
  );
  assert.equal(centroidRes, null);

  // 4b-ii. Coarse department/state-only partial match (e.g. "Lot, France" for Guadeloupe 97122) MUST be rejected!
  const deptOnlyRes = await geocodeWithGoogle(
    {
      countryCode: "FR",
      address: "IMM DBA RDC - LA PALMERAIE LOT MOUDONG NORD 97122 BAIE MAHAULT",
    },
    {
      googleApiKey: "test-key",
      fetchFn: async (input) => {
        const url = String(input);
        if (url.includes("geocode/json")) {
          return jsonResponse({
            status: "OK",
            results: [
              {
                formatted_address: "Lot, France",
                types: ["administrative_area_level_2", "political"],
                partial_match: true,
                address_components: [
                  { short_name: "FR", long_name: "France", types: ["country", "political"] },
                ],
                geometry: { location: { lat: 44.537936, lng: 1.676069 } },
              },
            ],
          });
        }
        return jsonResponse({ places: [] });
      },
    }
  );
  assert.equal(deptOnlyRes, null);

  // 4c. Wrong country (Italy returned for FR) MUST be rejected!
  const wrongCountryRes = await geocodeWithGoogle(
    {
      countryCode: "FR",
      address: "Via Roma 10, Italy",
    },
    {
      googleApiKey: "test-key",
      fetchFn: async (input) => {
        const url = String(input);
        if (url.includes("geocode/json")) {
          return jsonResponse({
            status: "OK",
            results: [
              {
                formatted_address: "Via Roma 10, Roma RM, Italy",
                types: ["street_address"],
                address_components: [
                  { short_name: "IT", long_name: "Italy", types: ["country", "political"] },
                ],
                geometry: { location: { lat: 41.9028, lng: 12.4964 } },
              },
            ],
          });
        }
        return jsonResponse({ places: [] });
      },
    }
  );
  assert.equal(wrongCountryRes, null);
});

test("geocodeWithGoogle falls back to Places API (New) when Geocode returns ZERO_RESULTS", async () => {
  const res = await geocodeWithGoogle(
    {
      countryCode: "PH",
      companyName: "Binondo Beauty Supply",
      address: "2nd Floor, 455 Juan Luna St, Binondo, Manila",
    },
    {
      googleApiKey: "test-key",
      fetchFn: async (input) => {
        const url = String(input);
        if (url.includes("geocode/json")) {
          return jsonResponse({ status: "ZERO_RESULTS", results: [] });
        }
        assert.match(url, /places\.googleapis\.com\/v1\/places:searchText/);
        return jsonResponse({
          places: [
            {
              formattedAddress: "455 Juan Luna St, Binondo, Manila, 1006 Metro Manila, Philippines",
              types: ["beauty_supply_store", "store"],
              addressComponents: [{ shortText: "PH", types: ["country", "political"] }],
              location: { latitude: 14.6005022, longitude: 120.9733155 },
            },
          ],
        });
      },
    }
  );
  assert.deepEqual(res, {
    latitude: 14.600502,
    longitude: 120.973316,
    geocodeSource: "GOOGLE_PLACES",
    matchedAddress: "455 Juan Luna St, Binondo, Manila, 1006 Metro Manila, Philippines",
  });
});

// ============================================================================
// 5. Stage 4: OpenStreetMap Nominatim Parsing, Centroid Rejection & Throttling
// ============================================================================

test("geocodeWithNominatim parses valid OSM result with proper User-Agent and rejects centroids/wrong countries", async () => {
  _resetNominatimThrottleForTests();
  let capturedUserAgent = "";

  // 5a. Valid Norway address
  const okRes = await geocodeWithNominatim(
    {
      countryCode: "NO",
      address: "Drammensveien 123, 0277, OSLO, Norge",
    },
    {
      nominatimDelayMs: 0,
      fetchFn: async (_input, init) => {
        const headers = init?.headers as Record<string, string> | undefined;
        capturedUserAgent = headers?.["User-Agent"] ?? "";
        return jsonResponse([
          {
            lat: "59.921456",
            lon: "10.684321",
            class: "building",
            type: "yes",
            addresstype: "building",
            place_rank: 30,
            display_name: "123, Drammensveien, Skøyen, Oslo, 0277, Norway",
            address: { country_code: "no", city: "Oslo" },
          },
        ]);
      },
    }
  );
  assert.equal(capturedUserAgent, "SBInterlabCRM/1.0");
  assert.deepEqual(okRes, {
    latitude: 59.921456,
    longitude: 10.684321,
    geocodeSource: "OSM_NOMINATIM",
    matchedAddress: "123, Drammensveien, Skøyen, Oslo, 0277, Norway",
  });

  // 5b. Reject country centroid (addresstype=country OR boundary/administrative place_rank<=4)
  const centroidRes = await geocodeWithNominatim(
    {
      countryCode: "FR",
      address: "Nonexistent Industrial Park 99999",
    },
    {
      nominatimDelayMs: 0,
      fetchFn: async () =>
        jsonResponse([
          {
            lat: "46.603354",
            lon: "1.888334",
            class: "boundary",
            type: "administrative",
            addresstype: "country",
            place_rank: 4,
            display_name: "France",
            address: { country_code: "fr" },
          },
        ]),
    }
  );
  assert.equal(centroidRes, null);

  // 5c. Reject wrong country_code (IT on FR)
  const wrongCountryRes = await geocodeWithNominatim(
    {
      countryCode: "FR",
      address: "10 Via Veneto",
    },
    {
      nominatimDelayMs: 0,
      fetchFn: async () =>
        jsonResponse([
          {
            lat: "41.9065",
            lon: "12.4889",
            class: "highway",
            type: "residential",
            addresstype: "road",
            place_rank: 26,
            display_name: "Via Veneto, Roma, Italia",
            address: { country_code: "it" },
          },
        ]),
    }
  );
  assert.equal(wrongCountryRes, null);
});

test("geocodeWithNominatim enforces polite sleep throttle between sequential calls", async () => {
  _resetNominatimThrottleForTests();
  const sleeps: number[] = [];
  const mockFetch: FetchLike = async () => jsonResponse([]);

  await geocodeWithNominatim(
    { countryCode: "FI", address: "KAVALLINTIE, 02700, GRANKULLA, Finland" },
    {
      nominatimDelayMs: 1100,
      fetchFn: mockFetch,
      sleepFn: async (ms) => {
        sleeps.push(ms);
      },
    }
  );

  // Second call happens immediately -> must request a positive throttle sleep
  await geocodeWithNominatim(
    { countryCode: "FI", address: "Piispansilta, 02230, ESBO, Finland" },
    {
      nominatimDelayMs: 1100,
      fetchFn: mockFetch,
      sleepFn: async (ms) => {
        sleeps.push(ms);
      },
    }
  );

  assert.ok(sleeps.length >= 1, "Expected throttle sleep between back-to-back Nominatim calls");
  assert.ok(sleeps[0] > 0 && sleeps[0] <= 1100);
});

// ============================================================================
// 6. Full Waterfall Orchestration (`geocodeExportEntity`)
// ============================================================================

test("geocodeExportEntity short-circuits on valid snapshot coords with zero HTTP calls", async () => {
  let fetchCalls = 0;
  const res = await geocodeExportEntity(
    {
      countryCode: "SG",
      address: "163 Bukit Merah Central, Singapore 150163",
      sourceSnapshots: [
        {
          sourceType: "GOOGLE_PLACES",
          sourceSnapshotJson: {
            location: { latitude: 1.2839, longitude: 103.8172 },
          },
        },
      ],
    },
    {
      fetchFn: async () => {
        fetchCalls += 1;
        return jsonResponse({});
      },
    }
  );

  assert.equal(fetchCalls, 0);
  assert.equal(res?.geocodeSource, "GOOGLE_PLACES");
  assert.equal(res?.latitude, 1.2839);
});

test("geocodeExportEntity cascades OneMap(401) -> Google(null) -> Nominatim(hit) and returns null when all fail", async () => {
  _resetNominatimThrottleForTests();
  const visited: string[] = [];

  const hit = await geocodeExportEntity(
    {
      countryCode: "SG",
      address: "61 Kaki Bukit Ave 1, Singapore 417943",
    },
    {
      googleApiKey: null, // skip Google cleanly
      nominatimDelayMs: 0,
      fetchFn: async (input) => {
        const url = String(input);
        visited.push(url);
        if (url.includes("onemap.gov.sg")) {
          return jsonResponse({ message: "Unauthorized" }, 401);
        }
        if (url.includes("nominatim.openstreetmap.org")) {
          return jsonResponse([
            {
              lat: "1.334812",
              lon: "103.902345",
              addresstype: "building",
              place_rank: 30,
              display_name: "61 Kaki Bukit Ave 1, Singapore 417943",
              address: { country_code: "sg" },
            },
          ]);
        }
        return jsonResponse({}, 404);
      },
    }
  );

  assert.equal(visited.some((u) => u.includes("onemap.gov.sg")), true);
  assert.equal(visited.some((u) => u.includes("nominatim.openstreetmap.org")), true);
  assert.equal(hit?.geocodeSource, "OSM_NOMINATIM");
  assert.equal(hit?.latitude, 1.334812);

  // When NO provider returns a verified coordinate, return null (ZERO fabrication!)
  const miss = await geocodeExportEntity(
    {
      countryCode: "MY",
      address: "999 Phantom Road, Kuala Lumpur, Malaysia",
    },
    {
      googleApiKey: "test-key",
      nominatimDelayMs: 0,
      fetchFn: async () => jsonResponse({ status: "ZERO_RESULTS", results: [] }),
    }
  );
  assert.equal(miss, null);

  // When entity has no usable address or city, return null without hitting network
  let networkHit = false;
  const emptyAddr = await geocodeExportEntity(
    {
      countryCode: "SG",
      address: "Singapore",
      city: "Singapore",
    },
    {
      fetchFn: async () => {
        networkHit = true;
        return jsonResponse({});
      },
    }
  );
  assert.equal(networkHit, false);
  assert.equal(emptyAddr, null);
});
