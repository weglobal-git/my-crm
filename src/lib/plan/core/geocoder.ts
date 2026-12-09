/**
 * Real-Coordinate-Only Geocoder for Export Intelligence (`ExportEntity`).
 *
 * INVARIANTS:
 * - ZERO `import "server-only"` (safe for both Next.js server routes & standalone Node/tsx CLI scripts).
 * - ZERO fabricated, random, or country-centroid fallback coordinates!
 * - Every returned coordinate MUST be verified against:
 *   1. Provider country-code match (`countryCode`),
 *   2. Non-country-centroid granularity rejection, AND
 *   3. `isCoordinateWithinCountry(countryCode, lat, lng)` bounding-box sanity check.
 * - If no source yields a genuine verifiable coordinate inside `countryCode`, returns `null`.
 */

export type GeocodeSource =
  | "GOOGLE_PLACES"
  | "SG_ONEMAP"
  | "GOOGLE_GEOCODE"
  | "OSM_NOMINATIM";

export interface CountryBoundingBox {
  minLat: number;
  maxLat: number;
  minLng: number;
  maxLng: number;
}

export interface GeocodeResult {
  latitude: number;
  longitude: number;
  geocodeSource: GeocodeSource;
  matchedAddress?: string | null;
}

export interface SnapshotSourceInput {
  sourceType?: string | null;
  sourceSnapshotJson?: unknown;
}

export interface GeocodeEntityInput {
  countryCode: string;
  companyName?: string | null;
  address?: string | null;
  city?: string | null;
  sourceSnapshots?: SnapshotSourceInput[];
}

export type FetchLike = (
  input: string | URL | Request,
  init?: RequestInit
) => Promise<Response>;

export interface GeocodeOptions {
  googleApiKey?: string | null;
  oneMapToken?: string | null;
  fetchFn?: FetchLike;
  sleepFn?: (ms: number) => Promise<void>;
  nominatimDelayMs?: number;
  timeoutMs?: number;
  skipOneMap?: boolean;
  skipGoogle?: boolean;
  skipNominatim?: boolean;
  onOneMapUnauthorized?: () => void;
  onGoogleDenied?: (reason: string) => void;
}

/**
 * Accurate country bounding boxes for real-coordinate sanity validation.
 * Coordinates outside a country's box are strictly rejected.
 */
export const COUNTRY_BBOX: Readonly<Record<string, CountryBoundingBox>> = {
  // Tier 1 & Tier 2 Priority Export Markets
  PH: { minLat: 4.5, maxLat: 21.2, minLng: 116.8, maxLng: 126.7 },
  VN: { minLat: 8.3, maxLat: 23.4, minLng: 102.1, maxLng: 109.5 },
  MY: { minLat: 0.85, maxLat: 7.4, minLng: 99.6, maxLng: 119.3 },
  SG: { minLat: 1.15, maxLat: 1.48, minLng: 103.6, maxLng: 104.09 },
  AE: { minLat: 22.6, maxLat: 26.1, minLng: 51.5, maxLng: 56.4 },
  SA: { minLat: 16.3, maxLat: 32.2, minLng: 34.5, maxLng: 55.7 },
  ID: { minLat: -11.1, maxLat: 6.1, minLng: 95.0, maxLng: 141.1 },

  // Europe / Nordics
  FR: { minLat: 41.3, maxLat: 51.15, minLng: -5.2, maxLng: 9.6 },
  NO: { minLat: 57.9, maxLat: 71.2, minLng: 4.5, maxLng: 31.2 },
  FI: { minLat: 59.7, maxLat: 70.1, minLng: 19.5, maxLng: 31.6 },
  GB: { minLat: 49.8, maxLat: 60.9, minLng: -8.7, maxLng: 1.8 },
  DE: { minLat: 47.2, maxLat: 55.1, minLng: 5.8, maxLng: 15.1 },
  DK: { minLat: 54.5, maxLat: 57.8, minLng: 8.0, maxLng: 15.2 },
  NL: { minLat: 50.7, maxLat: 53.6, minLng: 3.3, maxLng: 7.3 },
  SE: { minLat: 55.3, maxLat: 69.1, minLng: 10.9, maxLng: 24.2 },
  IT: { minLat: 35.4, maxLat: 47.1, minLng: 6.6, maxLng: 18.6 },
  ES: { minLat: 27.6, maxLat: 43.8, minLng: -18.2, maxLng: 4.4 },
  CH: { minLat: 45.8, maxLat: 47.9, minLng: 5.9, maxLng: 10.5 },
  BE: { minLat: 49.4, maxLat: 51.6, minLng: 2.5, maxLng: 6.5 },
  AT: { minLat: 46.3, maxLat: 49.1, minLng: 9.5, maxLng: 17.2 },
  PL: { minLat: 49.0, maxLat: 54.9, minLng: 14.1, maxLng: 24.2 },

  // APAC, Americas, Middle East & Africa
  AU: { minLat: -43.7, maxLat: -10.0, minLng: 112.9, maxLng: 153.7 },
  NZ: { minLat: -47.3, maxLat: -34.0, minLng: 166.4, maxLng: 178.6 },
  JP: { minLat: 24.0, maxLat: 45.6, minLng: 122.9, maxLng: 145.9 },
  TW: { minLat: 21.8, maxLat: 25.4, minLng: 119.3, maxLng: 122.1 },
  US: { minLat: 18.9, maxLat: 71.5, minLng: -179.2, maxLng: -66.9 },
  CA: { minLat: 41.6, maxLat: 83.2, minLng: -141.0, maxLng: -52.6 },
  NG: { minLat: 4.2, maxLat: 13.9, minLng: 2.6, maxLng: 14.7 },
  TH: { minLat: 5.6, maxLat: 20.5, minLng: 97.3, maxLng: 105.7 },
  KR: { minLat: 33.1, maxLat: 38.7, minLng: 124.6, maxLng: 131.9 },
  CN: { minLat: 18.1, maxLat: 53.6, minLng: 73.5, maxLng: 135.1 },
  HK: { minLat: 22.15, maxLat: 22.57, minLng: 113.83, maxLng: 114.45 },
  IN: { minLat: 6.7, maxLat: 35.7, minLng: 68.1, maxLng: 97.4 },
  KH: { minLat: 10.3, maxLat: 14.7, minLng: 102.3, maxLng: 107.7 },
  LA: { minLat: 13.9, maxLat: 22.6, minLng: 100.0, maxLng: 107.7 },
  MM: { minLat: 9.7, maxLat: 28.6, minLng: 92.1, maxLng: 101.2 },
  IQ: { minLat: 29.0, maxLat: 37.4, minLng: 38.7, maxLng: 48.6 },
  BH: { minLat: 25.75, maxLat: 26.35, minLng: 50.35, maxLng: 50.85 },
  QA: { minLat: 24.45, maxLat: 26.2, minLng: 50.7, maxLng: 51.7 },
  KW: { minLat: 28.5, maxLat: 30.15, minLng: 46.5, maxLng: 48.5 },
  OM: { minLat: 16.6, maxLat: 26.4, minLng: 52.0, maxLng: 59.9 },
  BD: { minLat: 20.7, maxLat: 26.7, minLng: 88.0, maxLng: 92.7 },
  PK: { minLat: 23.6, maxLat: 37.1, minLng: 60.8, maxLng: 77.8 },
  RU: { minLat: 41.1, maxLat: 81.9, minLng: 19.6, maxLng: 180.0 },
  ZA: { minLat: -34.9, maxLat: -22.1, minLng: 16.4, maxLng: 32.9 },
  BR: { minLat: -33.8, maxLat: 5.3, minLng: -74.0, maxLng: -34.7 },
  MX: { minLat: 14.5, maxLat: 32.8, minLng: -118.4, maxLng: -86.7 },
};

/**
 * Refined multi-box shapes for non-rectangular countries where neighbors intrude
 * into the single outer rectangle (e.g., Northern Italy / Milan intrudes into FR's outer box).
 */
const COUNTRY_SUB_BOXES: Readonly<Record<string, readonly CountryBoundingBox[]>> = {
  FR: [
    // Metropolitan France mainland (rejects Northern Italy e.g. Milan 45.46, 9.19 & Rome 41.90, 12.50)
    { minLat: 42.3, maxLat: 51.15, minLng: -5.2, maxLng: 8.28 },
    // Corsica
    { minLat: 41.3, maxLat: 43.05, minLng: 8.5, maxLng: 9.6 },
  ],
  MY: [
    // Peninsular Malaysia
    { minLat: 1.22, maxLat: 6.75, minLng: 99.6, maxLng: 104.45 },
    // East Malaysia (Sabah & Sarawak)
    { minLat: 0.85, maxLat: 7.4, minLng: 109.5, maxLng: 119.3 },
  ],
  NO: [
    // Southern & Central Norway (Oslo, Bergen, Stavanger, Trondheim — rejects Stockholm & Helsinki)
    { minLat: 57.9, maxLat: 65.5, minLng: 4.5, maxLng: 14.6 },
    // Northern Norway (Nordland, Troms, Finnmark)
    { minLat: 65.0, maxLat: 71.2, minLng: 11.5, maxLng: 31.2 },
  ],
};

const COUNTRY_NAME_BY_CODE: Readonly<Record<string, string>> = {
  PH: "Philippines",
  VN: "Vietnam",
  MY: "Malaysia",
  SG: "Singapore",
  AE: "United Arab Emirates",
  SA: "Saudi Arabia",
  ID: "Indonesia",
  FR: "France",
  NO: "Norway",
  FI: "Finland",
  GB: "United Kingdom",
  AU: "Australia",
  JP: "Japan",
  TW: "Taiwan",
  US: "United States",
  NG: "Nigeria",
  TH: "Thailand",
  KR: "South Korea",
  CN: "China",
  HK: "Hong Kong",
  IN: "India",
  DE: "Germany",
  DK: "Denmark",
  NL: "Netherlands",
  CA: "Canada",
  NZ: "New Zealand",
  KH: "Cambodia",
  LA: "Laos",
  MM: "Myanmar",
  IQ: "Iraq",
  BH: "Bahrain",
  QA: "Qatar",
  KW: "Kuwait",
  OM: "Oman",
  BD: "Bangladesh",
  PK: "Pakistan",
  RU: "Russia",
  ZA: "South Africa",
  IT: "Italy",
  ES: "Spain",
  SE: "Sweden",
  CH: "Switzerland",
  BE: "Belgium",
  AT: "Austria",
  PL: "Poland",
  BR: "Brazil",
  MX: "Mexico",
};

const COUNTRY_ONLY_STOP_NAMES = new Set([
  "philippines",
  "vietnam",
  "viet nam",
  "malaysia",
  "singapore",
  "united arab emirates",
  "uae",
  "saudi arabia",
  "ksa",
  "indonesia",
  "france",
  "norway",
  "norge",
  "finland",
  "suomi",
  "united kingdom",
  "uk",
  "australia",
  "japan",
  "taiwan",
  "united states",
  "usa",
  "nigeria",
  "thailand",
  "south korea",
  "korea",
  "china",
  "hong kong",
  "india",
  "germany",
  "denmark",
  "netherlands",
]);

const DEFAULT_NOMINATIM_DELAY_MS = 1100;
const DEFAULT_TIMEOUT_MS = 10_000;
const NOMINATIM_USER_AGENT = "SBInterlabCRM/1.0";

let lastNominatimCallAtMs = 0;

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function roundCoord(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

function parseFiniteNumber(raw: unknown): number | null {
  if (typeof raw === "number") {
    return Number.isFinite(raw) ? raw : null;
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function isWithinBox(box: CountryBoundingBox, lat: number, lng: number): boolean {
  return lat >= box.minLat && lat <= box.maxLat && lng >= box.minLng && lng <= box.maxLng;
}

/**
 * Validates that `(lat, lng)` is a genuine finite geographic coordinate strictly inside
 * `countryCode`'s bounding box (rejecting NaN, Null Island (0, 0), and wrong-country coordinates).
 */
export function isCoordinateWithinCountry(
  countryCode: string | null | undefined,
  lat: number,
  lng: number
): boolean {
  if (!countryCode) return false;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return false;
  if (Math.abs(lat) < 0.0001 && Math.abs(lng) < 0.0001) return false;

  const code = countryCode.trim().toUpperCase();
  const subBoxes = COUNTRY_SUB_BOXES[code];
  if (subBoxes) {
    return subBoxes.some((box) => isWithinBox(box, lat, lng));
  }

  const bbox = COUNTRY_BBOX[code];
  if (!bbox) return false;
  return isWithinBox(bbox, lat, lng);
}

/**
 * Returns `true` if a candidate query string contains ONLY a country name or ISO code
 * (which would resolve to a generic country centroid rather than an actual entity location).
 */
export function isCountryNameOnlyQuery(
  rawQuery: string | null | undefined,
  countryCode: string
): boolean {
  const cleaned = (rawQuery ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9\u00c0-\u024f\u0600-\u06ff\u1e00-\u1eff\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned || cleaned.length < 2) return true;

  const codeLower = countryCode.trim().toLowerCase();
  if (cleaned === codeLower) return true;
  if (COUNTRY_ONLY_STOP_NAMES.has(cleaned)) return true;

  const countryName = COUNTRY_NAME_BY_CODE[countryCode.trim().toUpperCase()]?.toLowerCase();
  if (countryName && cleaned === countryName) return true;
  return false;
}

/**
 * Extracts a 6-digit Singapore postal code from an address string (preferring codes
 * explicitly adjacent to "Singapore" or at the end of the address).
 */
export function extractSingaporePostalCode(address: string | null | undefined): string | null {
  if (!address) return null;
  const trimmed = address.trim();
  if (!trimmed) return null;

  const sgPrefixed = /\b(?:singapore|sg)\s*,?\s*(\d{6})\b/i.exec(trimmed);
  if (sgPrefixed?.[1]) return sgPrefixed[1];

  const trailing = /\b(\d{6})\s*$/.exec(trimmed);
  if (trailing?.[1]) return trailing[1];

  const anySix = /\b(\d{6})\b/.exec(trimmed);
  return anySix?.[1] ?? null;
}

function cleanSingaporeStreetForOneMap(address: string): string | null {
  const cleaned = address
    .replace(/#\s*\d+[a-z0-9-]*/gi, " ")
    .replace(/\b(?:unit|suite|level|floor|flr)\s*#?\s*\d+[a-z0-9-]*/gi, " ")
    .replace(/\bentrance\s+from\b/gi, " ")
    .replace(/\b(?:singapore|sg)\s*,?\s*\d{6}\b/gi, " ")
    .replace(/\b(?:singapore|sg)\b/gi, " ")
    .replace(/\b\d{6}\b/g, " ")
    .replace(/[,;]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (cleaned.length < 3 || isCountryNameOnlyQuery(cleaned, "SG")) {
    return null;
  }
  return cleaned;
}

function normalizeAddressForQuery(address: string, countryCode: string): string {
  const code = countryCode.trim().toUpperCase();
  const countryName = COUNTRY_NAME_BY_CODE[code] ?? code;
  let cleaned = address
    .replace(/\s+-\s+/g, ", ")
    .replace(/\s*,\s*,+/g, ", ")
    .replace(/\s+/g, " ")
    .trim();

  if (!cleaned) return "";

  // Fix occasional duplicate country typos like "Malaysia00 Miri"
  cleaned = cleaned.replace(/Malaysia\d+\s+/gi, "");

  // Ensure country name is appended when missing (e.g. French INSEE addresses omit "France")
  const lower = cleaned.toLowerCase();
  const hasCountryMention =
    lower.includes(countryName.toLowerCase()) ||
    (code === "NO" && lower.includes("norge")) ||
    (code === "FI" && lower.includes("suomi")) ||
    (code === "AE" && /\buae\b/i.test(lower)) ||
    (code === "SA" && /\bksa\b/i.test(lower));

  if (!hasCountryMention) {
    cleaned = `${cleaned}, ${countryName}`;
  }
  return cleaned;
}

function simplifyMessyAddressForFallback(address: string, countryCode: string): string | null {
  const code = countryCode.trim().toUpperCase();
  const countryName = COUNTRY_NAME_BY_CODE[code] ?? code;

  // Strip building/floor/unit/shop noise & Google Plus Codes for fallback lookup
  let simplified = address
    .replace(/\b[A-Z0-9]{4}\+[A-Z0-9]{2,3}\b/g, " ")
    .replace(/\s+-\s+/g, ", ")
    .replace(
      /\b(?:and\s+\d+\s+)?(?:ground\s+floor|(?:\d+(?:st|nd|rd|th)?\s+)?(?:floor|flr)|shops?\s+no\.?\s*[\d,\s&-]+|unit\s*(?:no\.?)?\s*#?[\w-]+|lot\s*(?:no\.?)?\s*[\w.&-]+|blk\.?\s*[\w-]+|block\s*[\w-]+|tower\s*\d+|suite\s*[\w-]+|office\s*[\w-]+|warehouse\s*[\w-]+|shed-st\s*\d+|opposite\s+[^,]+)\b/gi,
      " "
    )
    .replace(/#\s*[\d-]+/g, " ")
    .replace(/Malaysia\d+\s+/gi, "")
    .replace(/\s*,\s*,+/g, ", ")
    .replace(/^[\s,;-]+|[\s,;-]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();

  if (!simplified || simplified.length < 4 || isCountryNameOnlyQuery(simplified, code)) {
    return null;
  }

  // Keep the most specific trailing segments (street + district + city + country) if overly long
  const segments = simplified
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (segments.length > 4) {
    simplified = segments.slice(-4).join(", ");
  }

  const normalized = normalizeAddressForQuery(simplified, code);
  if (!normalized || isCountryNameOnlyQuery(normalized, code)) {
    return null;
  }

  // Ensure the simplified string still contains a non-country location token
  const withoutCountry = normalized
    .replace(new RegExp(`\\b${countryName}\\b`, "gi"), "")
    .replace(/[^a-z0-9\u00c0-\u024f\u0600-\u06ff\u1e00-\u1eff]+/gi, "")
    .trim();
  if (withoutCountry.length < 3) return null;

  return normalized;
}

function asRecord(val: unknown): Record<string, unknown> | null {
  if (!val || typeof val !== "object" || Array.isArray(val)) return null;
  return val as Record<string, unknown>;
}

function mapSnapshotSourceType(sourceType?: string | null): GeocodeSource {
  const upper = (sourceType ?? "").trim().toUpperCase();
  if (upper === "SG_ONEMAP") return "SG_ONEMAP";
  if (upper === "GOOGLE_GEOCODE") return "GOOGLE_GEOCODE";
  if (upper === "OSM_NOMINATIM") return "OSM_NOMINATIM";
  return "GOOGLE_PLACES";
}

/**
 * Stage 1: Extracts existing real coordinates from `ExportEntitySource.sourceSnapshotJson`
 * (e.g. `location.latitude/longitude`, `geometry.location.lat/lng`, `gps_coordinates`, or top-level `lat/lng`).
 * Strictly verifies `isCoordinateWithinCountry(countryCode, lat, lng)`.
 */
export function extractCoordsFromSnapshot(
  countryCode: string,
  snapshot: unknown,
  sourceType?: string | null
): GeocodeResult | null {
  const root = asRecord(snapshot);
  if (!root) return null;

  const location = asRecord(root.location);
  const geometry = asRecord(root.geometry);
  const geomLocation = asRecord(geometry?.location);
  const gpsCoords = asRecord(root.gps_coordinates);
  const coordinates = asRecord(root.coordinates);

  const candidates: Array<{ lat: unknown; lng: unknown }> = [
    { lat: location?.latitude, lng: location?.longitude },
    { lat: location?.lat, lng: location?.lng },
    { lat: geomLocation?.lat, lng: geomLocation?.lng },
    { lat: geomLocation?.latitude, lng: geomLocation?.longitude },
    { lat: gpsCoords?.latitude, lng: gpsCoords?.longitude },
    { lat: gpsCoords?.lat, lng: gpsCoords?.lng },
    { lat: coordinates?.latitude, lng: coordinates?.longitude },
    { lat: coordinates?.lat, lng: coordinates?.lng },
    { lat: root.latitude, lng: root.longitude },
    { lat: root.lat, lng: root.lng },
  ];

  const matchedAddress =
    (typeof root.formattedAddress === "string" && root.formattedAddress.trim()) ||
    (typeof root.formatted_address === "string" && root.formatted_address.trim()) ||
    (typeof root.address === "string" && root.address.trim()) ||
    null;

  for (const cand of candidates) {
    const lat = parseFiniteNumber(cand.lat);
    const lng = parseFiniteNumber(cand.lng);
    if (lat === null || lng === null) continue;
    if (!isCoordinateWithinCountry(countryCode, lat, lng)) continue;

    return {
      latitude: roundCoord(lat),
      longitude: roundCoord(lng),
      geocodeSource: mapSnapshotSourceType(sourceType),
      matchedAddress,
    };
  }

  return null;
}

/**
 * Stage 2: Singapore Official OneMap Elastic Search API (exact 6-digit postal / street lookup).
 * Strictly runs for `countryCode === "SG"` and verifies result coordinates inside SG bbox.
 */
export async function geocodeSgOneMap(
  input: Pick<GeocodeEntityInput, "countryCode" | "address" | "city">,
  opts?: GeocodeOptions
): Promise<GeocodeResult | null> {
  const code = input.countryCode.trim().toUpperCase();
  if (code !== "SG") return null;

  const rawAddress = (input.address ?? "").trim();
  if (!rawAddress || isCountryNameOnlyQuery(rawAddress, "SG")) return null;

  const queries: string[] = [];
  const postal = extractSingaporePostalCode(rawAddress);
  if (postal) queries.push(postal);

  const cleanedStreet = cleanSingaporeStreetForOneMap(rawAddress);
  if (cleanedStreet && !queries.includes(cleanedStreet)) {
    queries.push(cleanedStreet);
  }
  if (queries.length === 0) return null;

  const fetchFn: FetchLike = opts?.fetchFn ?? fetch;
  const timeoutMs = opts?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const oneMapToken = opts?.oneMapToken ?? process.env.SG_ONEMAP_API_KEY?.trim() ?? null;

  for (const searchVal of queries) {
    const url =
      `https://www.onemap.gov.sg/api/common/elastic/search` +
      `?searchVal=${encodeURIComponent(searchVal)}&returnGeom=Y&getAddrDetails=Y&pageNum=1`;

    let res: Response;
    try {
      const headers: Record<string, string> = {
        Accept: "application/json",
        "User-Agent": NOMINATIM_USER_AGENT,
      };
      if (oneMapToken) {
        headers.Authorization = oneMapToken;
      }
      res = await fetchFn(url, {
        method: "GET",
        headers,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      continue;
    }

    if (res.status === 401 || res.status === 403) {
      opts?.onOneMapUnauthorized?.();
      return null;
    }
    if (!res.ok) continue;

    let payload: unknown;
    try {
      payload = await res.json();
    } catch {
      continue;
    }

    const root = asRecord(payload);
    const results = Array.isArray(root?.results) ? root.results : [];
    for (const item of results) {
      const rec = asRecord(item);
      if (!rec) continue;
      const lat = parseFiniteNumber(rec.LATITUDE);
      const lng = parseFiniteNumber(rec.LONGITUDE);
      if (lat === null || lng === null) continue;
      if (!isCoordinateWithinCountry("SG", lat, lng)) continue;

      const matchedAddress =
        (typeof rec.ADDRESS === "string" && rec.ADDRESS.trim()) ||
        (typeof rec.SEARCHVAL === "string" && rec.SEARCHVAL.trim()) ||
        null;

      return {
        latitude: roundCoord(lat),
        longitude: roundCoord(lng),
        geocodeSource: "SG_ONEMAP",
        matchedAddress,
      };
    }
  }

  return null;
}

const COARSE_GOOGLE_ADMIN_ONLY_TYPES = new Set([
  "country",
  "continent",
  "political",
  "geocode",
  "administrative_area_level_1",
  "administrative_area_level_2",
]);

function isGoogleCountryOnlyTypes(types: unknown): boolean {
  if (!Array.isArray(types) || types.length === 0) return true;
  const normalized = types
    .filter((t): t is string => typeof t === "string")
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean);
  if (normalized.length === 0) return true;
  if (normalized.includes("country") || normalized.includes("continent")) return true;
  return normalized.every((t) => COARSE_GOOGLE_ADMIN_ONLY_TYPES.has(t));
}

function extractGoogleCountryShortCode(components: unknown): string | null {
  if (!Array.isArray(components)) return null;
  for (const comp of components) {
    const rec = asRecord(comp);
    if (!rec || !Array.isArray(rec.types)) continue;
    const isCountry = rec.types.some(
      (t) => typeof t === "string" && t.toLowerCase() === "country"
    );
    if (!isCountry) continue;
    const code =
      (typeof rec.short_name === "string" && rec.short_name.trim()) ||
      (typeof rec.shortText === "string" && rec.shortText.trim()) ||
      null;
    if (code) return code.toUpperCase();
  }
  return null;
}

/**
 * Stage 3: Google Geocoding API + Google Places API (New) Text Search fallback.
 * Strictly requires:
 * - Matching country component (`short_name`/`shortText === countryCode`)
 * - Rejection of generic country-only centroid results (`types` containing `"country"` or only `["country","political"]`)
 * - `isCoordinateWithinCountry(countryCode, lat, lng)` pass.
 */
export async function geocodeWithGoogle(
  input: Pick<GeocodeEntityInput, "countryCode" | "companyName" | "address" | "city">,
  opts?: GeocodeOptions
): Promise<GeocodeResult | null> {
  const code = input.countryCode.trim().toUpperCase();
  if (!COUNTRY_BBOX[code]) return null;

  const apiKey =
    opts?.googleApiKey !== undefined
      ? opts.googleApiKey?.trim() || null
      : process.env.GOOGLE_PLACES_API_KEY?.trim() ||
        process.env.GOOGLE_MAPS_API_KEY?.trim() ||
        null;
  if (!apiKey) return null;

  const rawAddress = (input.address ?? "").trim();
  const rawCity = (input.city ?? "").trim();
  const rawCompany = (input.companyName ?? "").trim();
  const countryName = COUNTRY_NAME_BY_CODE[code] ?? code;

  const hasUsableAddress = Boolean(rawAddress && !isCountryNameOnlyQuery(rawAddress, code));
  const hasUsableCity = Boolean(rawCity && !isCountryNameOnlyQuery(rawCity, code));
  if (!hasUsableAddress && !hasUsableCity) return null;

  const fetchFn: FetchLike = opts?.fetchFn ?? fetch;
  const timeoutMs = opts?.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  // Build Geocoding API queries (primary + cleaned fallback if address is complex)
  const geocodeQueries: string[] = [];
  if (hasUsableAddress) {
    const primary = normalizeAddressForQuery(rawAddress, code);
    if (primary && !isCountryNameOnlyQuery(primary, code)) {
      geocodeQueries.push(primary);
    }
    const simplified = simplifyMessyAddressForFallback(rawAddress, code);
    if (simplified && simplified !== primary) {
      geocodeQueries.push(simplified);
    }
  } else if (hasUsableCity) {
    geocodeQueries.push(`${rawCity}, ${countryName}`);
  }

  // 3a. Try Google Geocoding API first
  for (const query of geocodeQueries) {
    const url =
      `https://maps.googleapis.com/maps/api/geocode/json` +
      `?address=${encodeURIComponent(query)}` +
      `&components=country:${encodeURIComponent(code)}` +
      `&key=${encodeURIComponent(apiKey)}`;

    let res: Response;
    try {
      res = await fetchFn(url, {
        method: "GET",
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      continue;
    }

    if (!res.ok) continue;

    let payload: unknown;
    try {
      payload = await res.json();
    } catch {
      continue;
    }

    const root = asRecord(payload);
    const status = typeof root?.status === "string" ? root.status : "";
    if (status === "REQUEST_DENIED" || status === "OVER_DAILY_LIMIT") {
      opts?.onGoogleDenied?.(status);
      break;
    }
    if (status !== "OK") continue;

    const results = Array.isArray(root?.results) ? root.results : [];
    for (const item of results) {
      const rec = asRecord(item);
      if (!rec) continue;
      if (isGoogleCountryOnlyTypes(rec.types)) continue;

      const matchedCountry = extractGoogleCountryShortCode(rec.address_components);
      if (matchedCountry !== code) continue;

      const geom = asRecord(rec.geometry);
      const loc = asRecord(geom?.location);
      const lat = parseFiniteNumber(loc?.lat);
      const lng = parseFiniteNumber(loc?.lng);
      if (lat === null || lng === null) continue;
      if (!isCoordinateWithinCountry(code, lat, lng)) continue;

      const matchedAddress =
        typeof rec.formatted_address === "string" && rec.formatted_address.trim()
          ? rec.formatted_address.trim()
          : null;

      return {
        latitude: roundCoord(lat),
        longitude: roundCoord(lng),
        geocodeSource: "GOOGLE_GEOCODE",
        matchedAddress,
      };
    }
  }

  // 3b. Fallback to Google Places API (New) Text Search (handles buildings/malls/company names cleanly)
  const placesQuery = hasUsableAddress
    ? rawCompany
      ? `${rawCompany}, ${normalizeAddressForQuery(rawAddress, code)}`
      : normalizeAddressForQuery(rawAddress, code)
    : rawCompany && hasUsableCity
      ? `${rawCompany}, ${rawCity}, ${countryName}`
      : null;

  if (!placesQuery || isCountryNameOnlyQuery(placesQuery, code)) {
    return null;
  }

  try {
    const res = await fetchFn("https://places.googleapis.com/v1/places:searchText", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        "X-Goog-Api-Key": apiKey,
        "X-Goog-FieldMask":
          "places.location,places.formattedAddress,places.addressComponents,places.types",
      },
      body: JSON.stringify({
        textQuery: placesQuery,
        regionCode: code,
        pageSize: 3,
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!res.ok) return null;
    const payload = await res.json();
    const root = asRecord(payload);
    const places = Array.isArray(root?.places) ? root.places : [];

    for (const item of places) {
      const place = asRecord(item);
      if (!place) continue;
      if (isGoogleCountryOnlyTypes(place.types)) continue;

      const matchedCountry = extractGoogleCountryShortCode(place.addressComponents);
      if (matchedCountry !== code) continue;

      const loc = asRecord(place.location);
      const lat = parseFiniteNumber(loc?.latitude);
      const lng = parseFiniteNumber(loc?.longitude);
      if (lat === null || lng === null) continue;
      if (!isCoordinateWithinCountry(code, lat, lng)) continue;

      const matchedAddress =
        typeof place.formattedAddress === "string" && place.formattedAddress.trim()
          ? place.formattedAddress.trim()
          : null;

      return {
        latitude: roundCoord(lat),
        longitude: roundCoord(lng),
        geocodeSource: "GOOGLE_PLACES",
        matchedAddress,
      };
    }
  } catch {
    return null;
  }

  return null;
}

function isNominatimCountryCentroid(rec: Record<string, unknown>): boolean {
  const addressType =
    typeof rec.addresstype === "string" ? rec.addresstype.trim().toLowerCase() : "";
  const itemType = typeof rec.type === "string" ? rec.type.trim().toLowerCase() : "";
  const itemClass = typeof rec.class === "string" ? rec.class.trim().toLowerCase() : "";
  const placeRank = parseFiniteNumber(rec.place_rank);

  if (addressType === "country" || itemType === "country") return true;
  if (placeRank !== null && placeRank <= 4) return true;
  if (itemClass === "boundary" && itemType === "administrative" && (placeRank === null || placeRank <= 4)) {
    return true;
  }
  return false;
}

/**
 * Stage 4: OpenStreetMap Nominatim free geocoder fallback (polite 1.1s throttle + User-Agent).
 * Strictly verifies `address.country_code === countryCode`, rejects country-level centroid rows,
 * and validates `isCoordinateWithinCountry`.
 */
export async function geocodeWithNominatim(
  input: Pick<GeocodeEntityInput, "countryCode" | "address" | "city">,
  opts?: GeocodeOptions
): Promise<GeocodeResult | null> {
  const code = input.countryCode.trim().toUpperCase();
  if (!COUNTRY_BBOX[code]) return null;

  const rawAddress = (input.address ?? "").trim();
  const rawCity = (input.city ?? "").trim();
  const countryName = COUNTRY_NAME_BY_CODE[code] ?? code;

  const hasUsableAddress = Boolean(rawAddress && !isCountryNameOnlyQuery(rawAddress, code));
  const hasUsableCity = Boolean(rawCity && !isCountryNameOnlyQuery(rawCity, code));
  if (!hasUsableAddress && !hasUsableCity) return null;

  const queries: string[] = [];
  if (hasUsableAddress) {
    const primary = normalizeAddressForQuery(rawAddress, code);
    if (primary && !isCountryNameOnlyQuery(primary, code)) {
      queries.push(primary);
    }
    const simplified = simplifyMessyAddressForFallback(rawAddress, code);
    if (simplified && simplified !== primary) {
      queries.push(simplified);
    }
  } else if (hasUsableCity) {
    queries.push(`${rawCity}, ${countryName}`);
  }

  if (queries.length === 0) return null;

  const fetchFn: FetchLike = opts?.fetchFn ?? fetch;
  const sleepFn = opts?.sleepFn ?? defaultSleep;
  const delayMs = opts?.nominatimDelayMs ?? DEFAULT_NOMINATIM_DELAY_MS;
  const timeoutMs = opts?.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  for (const query of queries) {
    if (delayMs > 0) {
      const elapsed = Date.now() - lastNominatimCallAtMs;
      if (lastNominatimCallAtMs > 0 && elapsed < delayMs) {
        await sleepFn(delayMs - elapsed);
      }
      lastNominatimCallAtMs = Date.now();
    }

    const url =
      `https://nominatim.openstreetmap.org/search` +
      `?format=json&addressdetails=1&limit=3` +
      `&countrycodes=${encodeURIComponent(code.toLowerCase())}` +
      `&q=${encodeURIComponent(query)}`;

    let res: Response;
    try {
      res = await fetchFn(url, {
        method: "GET",
        headers: {
          "User-Agent": NOMINATIM_USER_AGENT,
          Accept: "application/json",
          "Accept-Language": "en",
        },
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      continue;
    }

    if (!res.ok) continue;

    let payload: unknown;
    try {
      payload = await res.json();
    } catch {
      continue;
    }

    const items = Array.isArray(payload) ? payload : [];
    for (const item of items) {
      const rec = asRecord(item);
      if (!rec) continue;
      if (isNominatimCountryCentroid(rec)) continue;

      const addrObj = asRecord(rec.address);
      const matchedCode =
        typeof addrObj?.country_code === "string"
          ? addrObj.country_code.trim().toUpperCase()
          : null;
      if (matchedCode !== code) continue;

      const lat = parseFiniteNumber(rec.lat);
      const lng = parseFiniteNumber(rec.lon);
      if (lat === null || lng === null) continue;
      if (!isCoordinateWithinCountry(code, lat, lng)) continue;

      const matchedAddress =
        typeof rec.display_name === "string" && rec.display_name.trim()
          ? rec.display_name.trim()
          : null;

      return {
        latitude: roundCoord(lat),
        longitude: roundCoord(lng),
        geocodeSource: "OSM_NOMINATIM",
        matchedAddress,
      };
    }
  }

  return null;
}

/**
 * Multi-source real-only geocoding waterfall:
 * 1. Existing `ExportEntitySource.sourceSnapshotJson`
 * 2. Singapore Official OneMap API (when `countryCode === "SG"`)
 * 3. Google Geocoding / Places API (when API key is available)
 * 4. OpenStreetMap Nominatim (polite 1.1s throttle)
 *
 * Returns `null` if no verifiable coordinate inside `countryCode` is found.
 * NEVER fabricates coordinates or falls back to a country centroid!
 */
export async function geocodeExportEntity(
  input: GeocodeEntityInput,
  opts?: GeocodeOptions
): Promise<GeocodeResult | null> {
  const code = (input.countryCode ?? "").trim().toUpperCase();
  if (!COUNTRY_BBOX[code]) return null;

  // Stage 1: Existing source snapshot coordinates
  if (Array.isArray(input.sourceSnapshots)) {
    for (const snap of input.sourceSnapshots) {
      const fromSnap = extractCoordsFromSnapshot(code, snap.sourceSnapshotJson, snap.sourceType);
      if (fromSnap) return fromSnap;
    }
  }

  const rawAddress = (input.address ?? "").trim();
  const rawCity = (input.city ?? "").trim();
  const hasUsableAddress = Boolean(rawAddress && !isCountryNameOnlyQuery(rawAddress, code));
  const hasUsableCity = Boolean(rawCity && !isCountryNameOnlyQuery(rawCity, code));
  if (!hasUsableAddress && !hasUsableCity) {
    return null;
  }

  // Stage 2: Singapore Official OneMap API
  if (code === "SG" && !opts?.skipOneMap) {
    const oneMapHit = await geocodeSgOneMap(
      { countryCode: code, address: rawAddress, city: rawCity },
      opts
    );
    if (oneMapHit) return oneMapHit;
  }

  // Stage 3: Google Geocoding / Places API
  if (!opts?.skipGoogle) {
    const googleHit = await geocodeWithGoogle(
      {
        countryCode: code,
        companyName: input.companyName,
        address: rawAddress,
        city: rawCity,
      },
      opts
    );
    if (googleHit) return googleHit;
  }

  // Stage 4: OpenStreetMap Nominatim free fallback
  if (!opts?.skipNominatim) {
    const nominatimHit = await geocodeWithNominatim(
      { countryCode: code, address: rawAddress, city: rawCity },
      opts
    );
    if (nominatimHit) return nominatimHit;
  }

  return null;
}

/** Test-only helper to reset the Nominatim rate-limit clock between unit tests. */
export function _resetNominatimThrottleForTests(): void {
  lastNominatimCallAtMs = 0;
}
