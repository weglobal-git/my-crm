/**
 * Verified UN/LOCODE Commercial Container Sea Ports Dataset & Logistics Distance Helpers.
 *
 * INVARIANTS:
 * - ZERO `import "server-only"` (safe for Client Components, Next.js Server Routes, and CLI scripts).
 * - ZERO external dependencies so client map/drawer bundles stay minimal.
 * - Every port carries a real UN/LOCODE and verified harbor/terminal coordinates inside its country.
 */

export interface ExportSeaPort {
  code: string;
  name: string;
  shortName: string;
  countryCode: string;
  lat: number;
  lng: number;
  isPrimary?: boolean;
}

export interface NearestSeaPortResult {
  port: ExportSeaPort;
  distanceKm: number;
}

const EARTH_RADIUS_KM = 6371;
const DEG_TO_RAD = Math.PI / 180;

/**
 * Major commercial container sea ports covering all SB Interlab export markets.
 * Within each country, the primary gateway port appears first (`isPrimary: true`).
 */
export const EXPORT_SEA_PORTS: readonly ExportSeaPort[] = [
  // Philippines (PH)
  {
    code: "PHMNL",
    name: "Port of Manila",
    shortName: "Port of Manila",
    countryCode: "PH",
    lat: 14.5995,
    lng: 120.9553,
    isPrimary: true,
  },
  {
    code: "PHSFS",
    name: "Port of Subic Bay",
    shortName: "Subic Bay Port",
    countryCode: "PH",
    lat: 14.8167,
    lng: 120.2833,
  },
  {
    code: "PHBTG",
    name: "Port of Batangas",
    shortName: "Batangas Port",
    countryCode: "PH",
    lat: 13.7536,
    lng: 121.0445,
  },
  {
    code: "PHCEB",
    name: "Port of Cebu",
    shortName: "Cebu Port",
    countryCode: "PH",
    lat: 10.2966,
    lng: 123.9082,
  },

  // Vietnam (VN)
  {
    code: "VNSGN",
    name: "Cat Lai Port HCMC",
    shortName: "Cat Lai Port",
    countryCode: "VN",
    lat: 10.7647,
    lng: 106.7919,
    isPrimary: true,
  },
  {
    code: "VNHPH",
    name: "Hai Phong Port",
    shortName: "Hai Phong Port",
    countryCode: "VN",
    lat: 20.8651,
    lng: 106.6881,
  },
  {
    code: "VNDAD",
    name: "Da Nang Port",
    shortName: "Da Nang Port",
    countryCode: "VN",
    lat: 16.1045,
    lng: 108.2194,
  },

  // Malaysia (MY)
  {
    code: "MYPKG",
    name: "Port Klang",
    shortName: "Port Klang",
    countryCode: "MY",
    lat: 3.0005,
    lng: 101.3895,
    isPrimary: true,
  },
  {
    code: "MYTPP",
    name: "Port of Tanjung Pelepas",
    shortName: "Tanjung Pelepas",
    countryCode: "MY",
    lat: 1.3622,
    lng: 103.5488,
  },
  {
    code: "MYPEN",
    name: "Penang Port",
    shortName: "Penang Port",
    countryCode: "MY",
    lat: 5.405,
    lng: 100.37,
  },

  // Singapore (SG)
  {
    code: "SGSIN",
    name: "PSA Pasir Panjang Terminal",
    shortName: "Pasir Panjang Port",
    countryCode: "SG",
    lat: 1.2756,
    lng: 103.781,
    isPrimary: true,
  },
  {
    code: "SGTUA",
    name: "Tuas Mega Port",
    shortName: "Tuas Mega Port",
    countryCode: "SG",
    lat: 1.2645,
    lng: 103.635,
  },

  // United Arab Emirates (AE)
  {
    code: "AEJEA",
    name: "Jebel Ali Port Dubai",
    shortName: "Jebel Ali Port",
    countryCode: "AE",
    lat: 24.9857,
    lng: 55.0273,
    isPrimary: true,
  },
  {
    code: "AEDXB",
    name: "Port Rashid Dubai",
    shortName: "Port Rashid",
    countryCode: "AE",
    lat: 25.2697,
    lng: 55.2764,
  },
  {
    code: "AEKHL",
    name: "Khalifa Port Abu Dhabi",
    shortName: "Khalifa Port",
    countryCode: "AE",
    lat: 24.8053,
    lng: 54.6497,
  },

  // Saudi Arabia (SA)
  {
    code: "SAJED",
    name: "Jeddah Islamic Port",
    shortName: "Jeddah Port",
    countryCode: "SA",
    lat: 21.4667,
    lng: 39.1667,
    isPrimary: true,
  },
  {
    code: "SADMN",
    name: "King Abdulaziz Port Dammam",
    shortName: "Dammam Port",
    countryCode: "SA",
    lat: 26.473,
    lng: 50.197,
  },

  // Indonesia (ID)
  {
    code: "IDJKT",
    name: "Tanjung Priok Port Jakarta",
    shortName: "Tanjung Priok",
    countryCode: "ID",
    lat: -6.103,
    lng: 106.8805,
    isPrimary: true,
  },
  {
    code: "IDSUB",
    name: "Tanjung Perak Port Surabaya",
    shortName: "Tanjung Perak",
    countryCode: "ID",
    lat: -7.2008,
    lng: 112.733,
  },

  // France (FR)
  {
    code: "FRLEH",
    name: "Port of Le Havre",
    shortName: "Le Havre Port",
    countryCode: "FR",
    lat: 49.4761,
    lng: 0.1233,
    isPrimary: true,
  },
  {
    code: "FRMRS",
    name: "Port of Marseille-Fos",
    shortName: "Marseille-Fos",
    countryCode: "FR",
    lat: 43.3389,
    lng: 5.349,
  },

  // Norway (NO)
  {
    code: "NOOSL",
    name: "Port of Oslo",
    shortName: "Port of Oslo",
    countryCode: "NO",
    lat: 59.9038,
    lng: 10.742,
    isPrimary: true,
  },
  {
    code: "NOBGO",
    name: "Port of Bergen",
    shortName: "Port of Bergen",
    countryCode: "NO",
    lat: 60.3913,
    lng: 5.31,
  },

  // Finland (FI)
  {
    code: "FIHEL",
    name: "Port of Helsinki Vuosaari",
    shortName: "Helsinki Port",
    countryCode: "FI",
    lat: 60.213,
    lng: 25.193,
    isPrimary: true,
  },
  {
    code: "FIKTK",
    name: "Port of Kotka",
    shortName: "Port of Kotka",
    countryCode: "FI",
    lat: 60.466,
    lng: 26.945,
  },

  // United Kingdom (GB)
  {
    code: "GBFXT",
    name: "Port of Felixstowe",
    shortName: "Felixstowe Port",
    countryCode: "GB",
    lat: 51.954,
    lng: 1.321,
    isPrimary: true,
  },
  {
    code: "GBLGP",
    name: "London Gateway",
    shortName: "London Gateway",
    countryCode: "GB",
    lat: 51.503,
    lng: 0.453,
  },

  // Australia (AU)
  {
    code: "AUSYD",
    name: "Port Botany Sydney",
    shortName: "Port Botany",
    countryCode: "AU",
    lat: -33.972,
    lng: 151.217,
    isPrimary: true,
  },
  {
    code: "AUMEL",
    name: "Port of Melbourne",
    shortName: "Melbourne Port",
    countryCode: "AU",
    lat: -37.826,
    lng: 144.918,
  },

  // Japan (JP)
  {
    code: "JPTYO",
    name: "Port of Tokyo",
    shortName: "Port of Tokyo",
    countryCode: "JP",
    lat: 35.6167,
    lng: 139.776,
    isPrimary: true,
  },
  {
    code: "JPOSA",
    name: "Port of Osaka",
    shortName: "Port of Osaka",
    countryCode: "JP",
    lat: 34.648,
    lng: 135.429,
  },

  // Taiwan (TW)
  {
    code: "TWKHH",
    name: "Port of Kaohsiung",
    shortName: "Kaohsiung Port",
    countryCode: "TW",
    lat: 22.613,
    lng: 120.278,
    isPrimary: true,
  },
  {
    code: "TWKEL",
    name: "Port of Keelung",
    shortName: "Keelung Port",
    countryCode: "TW",
    lat: 25.134,
    lng: 121.742,
  },

  // United States (US)
  {
    code: "USLAX",
    name: "Port of Los Angeles / Long Beach",
    shortName: "LA / Long Beach",
    countryCode: "US",
    lat: 33.7405,
    lng: -118.272,
    isPrimary: true,
  },
  {
    code: "USNYC",
    name: "Port of NY/NJ",
    shortName: "Port of NY/NJ",
    countryCode: "US",
    lat: 40.6681,
    lng: -74.149,
  },

  // Nigeria (NG)
  {
    code: "NGLOS",
    name: "Apapa Port Lagos",
    shortName: "Apapa Port",
    countryCode: "NG",
    lat: 6.441,
    lng: 3.362,
    isPrimary: true,
  },

  // South Korea (KR)
  {
    code: "KRPUS",
    name: "Port of Busan",
    shortName: "Port of Busan",
    countryCode: "KR",
    lat: 35.1028,
    lng: 129.0403,
    isPrimary: true,
  },
  {
    code: "KRINC",
    name: "Incheon Port",
    shortName: "Incheon Port",
    countryCode: "KR",
    lat: 37.4563,
    lng: 126.605,
  },

  // Hong Kong (HK)
  {
    code: "HKHKG",
    name: "Kwai Tsing Container Terminal",
    shortName: "Kwai Tsing Port",
    countryCode: "HK",
    lat: 22.345,
    lng: 114.122,
    isPrimary: true,
  },

  // India (IN)
  {
    code: "INNSA",
    name: "Nhava Sheva (JNPT) Mumbai",
    shortName: "Nhava Sheva",
    countryCode: "IN",
    lat: 18.95,
    lng: 72.95,
    isPrimary: true,
  },
  {
    code: "INMAA",
    name: "Chennai Port",
    shortName: "Chennai Port",
    countryCode: "IN",
    lat: 13.0844,
    lng: 80.2925,
  },

  // Myanmar (MM)
  {
    code: "MMRGN",
    name: "Thilawa Port Yangon",
    shortName: "Thilawa Port",
    countryCode: "MM",
    lat: 16.6525,
    lng: 96.2569,
    isPrimary: true,
  },

  // Cambodia (KH)
  {
    code: "KHKOS",
    name: "Sihanoukville Autonomous Port",
    shortName: "Sihanoukville Port",
    countryCode: "KH",
    lat: 10.6422,
    lng: 103.5015,
    isPrimary: true,
  },
];

const PORTS_BY_COUNTRY: ReadonlyMap<string, readonly ExportSeaPort[]> = (() => {
  const grouped = new Map<string, ExportSeaPort[]>();
  for (const port of EXPORT_SEA_PORTS) {
    const code = port.countryCode.toUpperCase();
    const list = grouped.get(code);
    if (list) {
      list.push(port);
    } else {
      grouped.set(code, [port]);
    }
  }
  return grouped;
})();

function isValidCoordinate(lat: number, lng: number): boolean {
  if (typeof lat !== "number" || typeof lng !== "number") return false;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return false;
  return true;
}

function isNullIsland(lat: number, lng: number): boolean {
  return Math.abs(lat) < 0.0001 && Math.abs(lng) < 0.0001;
}

/**
 * Great-circle Haversine distance in kilometers between two WGS-84 coordinates.
 * Returns `NaN` if any coordinate is non-finite or out of geographic bounds.
 */
export function calculateHaversineKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  if (!isValidCoordinate(lat1, lng1) || !isValidCoordinate(lat2, lng2)) {
    return Number.NaN;
  }

  const dLat = (lat2 - lat1) * DEG_TO_RAD;
  const dLng = (lng2 - lng1) * DEG_TO_RAD;
  const radLat1 = lat1 * DEG_TO_RAD;
  const radLat2 = lat2 * DEG_TO_RAD;

  const sinHalfLat = Math.sin(dLat / 2);
  const sinHalfLng = Math.sin(dLng / 2);

  const aRaw =
    sinHalfLat * sinHalfLat +
    Math.cos(radLat1) * Math.cos(radLat2) * sinHalfLng * sinHalfLng;
  const a = Math.min(1, Math.max(0, aRaw));
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

  return EARTH_RADIUS_KM * c;
}

/**
 * Returns major commercial container sea ports for an ISO-3166 alpha-2 country code.
 * Primary gateway port is returned first. Returns `[]` for unknown/empty codes.
 */
export function getCountrySeaPorts(
  countryCode: string | null | undefined
): ExportSeaPort[] {
  if (!countryCode) return [];
  const normalized = countryCode.trim().toUpperCase();
  if (!normalized) return [];

  const ports = PORTS_BY_COUNTRY.get(normalized);
  if (!ports) return [];
  return ports.map((port) => ({ ...port }));
}

/**
 * Finds the nearest commercial container sea port within the specified country
 * using great-circle Haversine distance.
 *
 * Returns `null` when `countryCode` has no configured ports or when `(lat, lng)`
 * is non-finite, out of bounds, or Null Island `(0, 0)`.
 */
export function findNearestCountryPort(
  countryCode: string | null | undefined,
  lat: number,
  lng: number
): NearestSeaPortResult | null {
  if (!isValidCoordinate(lat, lng) || isNullIsland(lat, lng)) {
    return null;
  }
  if (!countryCode) return null;
  const normalized = countryCode.trim().toUpperCase();
  if (!normalized) return null;

  const ports = PORTS_BY_COUNTRY.get(normalized);
  if (!ports || ports.length === 0) return null;

  let bestPort: ExportSeaPort | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;

  for (const port of ports) {
    const distanceKm = calculateHaversineKm(lat, lng, port.lat, port.lng);
    if (!Number.isFinite(distanceKm)) continue;

    if (
      distanceKm < bestDistance - 1e-9 ||
      (Math.abs(distanceKm - bestDistance) <= 1e-9 &&
        Boolean(port.isPrimary) &&
        !bestPort?.isPrimary)
    ) {
      bestDistance = distanceKm;
      bestPort = port;
    }
  }

  if (!bestPort || !Number.isFinite(bestDistance)) return null;
  return {
    port: { ...bestPort },
    distanceKm: bestDistance,
  };
}

/**
 * Formats a port distance in kilometers cleanly for compact logistics pills & labels.
 * Examples: `"0 km"`, `"4.8 km"`, `"14 km"`, `"125 km"`, `"1,240 km"`.
 */
export function formatPortDistanceKm(distanceKm: number): string {
  if (typeof distanceKm !== "number" || !Number.isFinite(distanceKm) || distanceKm < 0) {
    return "—";
  }
  if (distanceKm < 0.05) {
    return "0 km";
  }
  if (distanceKm < 9.95) {
    return `${distanceKm.toFixed(1)} km`;
  }
  return `${Math.round(distanceKm).toLocaleString("en-US")} km`;
}
