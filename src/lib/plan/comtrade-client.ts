import "server-only";

import { getCountryConfig } from "./constants";

export interface ComtradeCompetitorCountry {
  partnerCode: number;
  countryCode: string;
  countryName: string;
  valueUsd: number;
  sharePct: number;
  netWeightKg: number | null;
  usdPerKg: number | null;
  isThailand: boolean;
}

export interface ComtradeMarketShareSummary {
  countryCode: string;
  countryName: string;
  hsCode: string;
  year: number;
  totalImportUsd: number;
  totalImportThb: number;
  totalWeightKg: number | null;
  avgWorldUsdPerKg: number | null;
  thailandImportUsd: number;
  thailandImportThb: number;
  thailandSharePct: number;
  thailandRank: number | null;
  thailandUsdPerKg: number | null;
  topCompetitors: ComtradeCompetitorCountry[];
  source: "UN_COMTRADE_LIVE" | "UN_COMTRADE_CACHED" | "UNAVAILABLE";
  fetchedAt: string;
  note?: string;
}

const USD_TO_THB = 34.5;

/** Official UN M49 numeric codes for SB Interlab's key destination & competing exporter nations */
const ISO2_TO_M49: Record<string, number> = {
  PH: 608,
  VN: 704,
  MY: 458,
  ID: 360,
  SG: 702,
  MM: 104,
  KH: 116,
  LA: 418,
  BN: 96,
  AE: 784,
  SA: 682,
  KW: 414,
  QA: 634,
  OM: 512,
  BH: 48,
  IQ: 368,
  JO: 400,
  EG: 818,
  JP: 392,
  KR: 410,
  CN: 156,
  HK: 344,
  TW: 490,
  IN: 699,
  AU: 36,
  NZ: 554,
  US: 842,
  CA: 124,
  GB: 826,
  FR: 251,
  DE: 276,
  IT: 380,
  ES: 724,
  NL: 528,
  BE: 56,
  PL: 616,
  CH: 757,
  NO: 579,
  SE: 752,
  FI: 246,
  RU: 643,
  NG: 566,
  KE: 404,
  TZ: 834,
  ZA: 710,
  GH: 288,
  TH: 764,
};

const M49_TO_NAME: Record<number, { code: string; name: string }> = {
  764: { code: "TH", name: "Thailand" },
  156: { code: "CN", name: "China" },
  410: { code: "KR", name: "South Korea" },
  392: { code: "JP", name: "Japan" },
  842: { code: "US", name: "United States" },
  251: { code: "FR", name: "France" },
  276: { code: "DE", name: "Germany" },
  380: { code: "IT", name: "Italy" },
  724: { code: "ES", name: "Spain" },
  826: { code: "GB", name: "United Kingdom" },
  360: { code: "ID", name: "Indonesia" },
  458: { code: "MY", name: "Malaysia" },
  702: { code: "SG", name: "Singapore" },
  704: { code: "VN", name: "Vietnam" },
  608: { code: "PH", name: "Philippines" },
  699: { code: "IN", name: "India" },
  36: { code: "AU", name: "Australia" },
  528: { code: "NL", name: "Netherlands" },
  616: { code: "PL", name: "Poland" },
  56: { code: "BE", name: "Belgium" },
  784: { code: "AE", name: "UAE" },
  682: { code: "SA", name: "Saudi Arabia" },
  792: { code: "TR", name: "Turkey" },
  757: { code: "CH", name: "Switzerland" },
  490: { code: "TW", name: "Taiwan" },
  344: { code: "HK", name: "Hong Kong" },
  124: { code: "CA", name: "Canada" },
  76: { code: "BR", name: "Brazil" },
  484: { code: "MX", name: "Mexico" },
  372: { code: "IE", name: "Ireland" },
  203: { code: "CZ", name: "Czechia" },
};

const CACHE_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
const comtradeCache = new Map<string, { expiresAt: number; data: ComtradeMarketShareSummary }>();

export function getUnM49Code(iso2: string): number | null {
  return ISO2_TO_M49[iso2.trim().toUpperCase()] ?? null;
}

interface RawComtradeRow {
  partnerCode?: number;
  primaryValue?: number;
  netWgt?: number;
  cifvalue?: number;
}

export function computeComtradeMarketShare(args: {
  countryCode: string;
  hsCode: string;
  year: number;
  rows: RawComtradeRow[];
  source: "UN_COMTRADE_LIVE" | "UN_COMTRADE_CACHED";
}): ComtradeMarketShareSummary | null {
  const worldRow = args.rows.find((r) => r.partnerCode === 0);
  const partnerRows = args.rows
    .filter((r) => typeof r.partnerCode === "number" && r.partnerCode > 0 && (r.primaryValue || 0) > 0)
    .sort((a, b) => (b.primaryValue || 0) - (a.primaryValue || 0));

  const sumPartners = partnerRows.reduce((s, r) => s + (r.primaryValue || 0), 0);
  const totalImportUsd = Math.round(worldRow?.primaryValue || sumPartners);
  if (totalImportUsd <= 0) return null;

  const totalWeightKg =
    worldRow?.netWgt && worldRow.netWgt > 0 ? Math.round(worldRow.netWgt) : null;
  const avgWorldUsdPerKg =
    totalWeightKg && totalWeightKg > 0 ? Math.round((totalImportUsd / totalWeightKg) * 100) / 100 : null;

  const thIndex = partnerRows.findIndex((r) => r.partnerCode === 764);
  const thRow = thIndex >= 0 ? partnerRows[thIndex] : null;
  const thailandImportUsd = Math.round(thRow?.primaryValue || 0);
  const thailandSharePct =
    totalImportUsd > 0 ? Math.round((thailandImportUsd / totalImportUsd) * 10000) / 100 : 0;
  const thailandUsdPerKg =
    thRow?.netWgt && thRow.netWgt > 0 && thailandImportUsd > 0
      ? Math.round((thailandImportUsd / thRow.netWgt) * 100) / 100
      : null;

  const toCompetitor = (r: RawComtradeRow): ComtradeCompetitorCountry => {
    const code = r.partnerCode || 0;
    const meta = M49_TO_NAME[code] || { code: String(code), name: `Country #${code}` };
    const val = Math.round(r.primaryValue || 0);
    const wgt = r.netWgt && r.netWgt > 0 ? Math.round(r.netWgt) : null;
    return {
      partnerCode: code,
      countryCode: meta.code,
      countryName: meta.name,
      valueUsd: val,
      sharePct: Math.round((val / totalImportUsd) * 1000) / 10,
      netWeightKg: wgt,
      usdPerKg: wgt && wgt > 0 ? Math.round((val / wgt) * 100) / 100 : null,
      isThailand: code === 764,
    };
  };

  const top6 = partnerRows.slice(0, 6).map(toCompetitor);
  if (thRow && !top6.some((c) => c.isThailand)) {
    top6.push(toCompetitor(thRow));
  }

  const cfg = getCountryConfig(args.countryCode);
  return {
    countryCode: args.countryCode.toUpperCase(),
    countryName: cfg.name,
    hsCode: args.hsCode,
    year: args.year,
    totalImportUsd,
    totalImportThb: Math.round(totalImportUsd * USD_TO_THB),
    totalWeightKg,
    avgWorldUsdPerKg,
    thailandImportUsd,
    thailandImportThb: Math.round(thailandImportUsd * USD_TO_THB),
    thailandSharePct,
    thailandRank: thIndex >= 0 ? thIndex + 1 : null,
    thailandUsdPerKg,
    topCompetitors: top6,
    source: args.source,
    fetchedAt: new Date().toISOString(),
  };
}

/**
 * Fetches live total import market size + Thailand's exact market share % for Country + HS6
 * from the FREE official UN Comtrade v1 API (uses optional COMTRADE_SUBSCRIPTION_KEY if configured,
 * otherwise uses the zero-key /public/v1/preview endpoint!).
 */
export async function fetchUnComtradeMarketShare(args: {
  countryCode: string;
  hsCode: string;
}): Promise<ComtradeMarketShareSummary> {
  const code = args.countryCode.trim().toUpperCase();
  const cleanHs = args.hsCode === "ALL" ? "330590" : args.hsCode.replace(/[^0-9]/g, "").slice(0, 6) || "330590";
  const cacheKey = `${code}:${cleanHs}`;

  const cached = comtradeCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return { ...cached.data, source: "UN_COMTRADE_CACHED" };
  }

  const cfg = getCountryConfig(code);
  const m49 = getUnM49Code(code);
  const currentYear = new Date().getUTCFullYear();
  const yearsToTry = [currentYear - 1, currentYear - 2, currentYear - 3, currentYear - 4];

  const fallbackUnavailable = (note: string): ComtradeMarketShareSummary => ({
    countryCode: code,
    countryName: cfg.name,
    hsCode: cleanHs,
    year: yearsToTry[0],
    totalImportUsd: 0,
    totalImportThb: 0,
    totalWeightKg: null,
    avgWorldUsdPerKg: null,
    thailandImportUsd: 0,
    thailandImportThb: 0,
    thailandSharePct: 0,
    thailandRank: null,
    thailandUsdPerKg: null,
    topCompetitors: [],
    source: "UNAVAILABLE",
    fetchedAt: new Date().toISOString(),
    note,
  });

  if (!m49) {
    return fallbackUnavailable(`UN M49 code not mapped for ${code}`);
  }

  const subKey = process.env.COMTRADE_SUBSCRIPTION_KEY?.trim() || null;

  for (const yr of yearsToTry) {
    const base = subKey
      ? "https://comtradeapi.un.org/data/v1/get/C/A/HS"
      : "https://comtradeapi.un.org/public/v1/preview/C/A/HS";
    const url = new URL(base);
    url.searchParams.set("reporterCode", String(m49));
    url.searchParams.set("period", String(yr));
    url.searchParams.set("cmdCode", cleanHs);
    url.searchParams.set("flowCode", "M");
    url.searchParams.set("partner2Code", "0");
    url.searchParams.set("customsCode", "C00");
    url.searchParams.set("motCode", "0");

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 11_000);
    try {
      const res = await fetch(url.toString(), {
        signal: controller.signal,
        headers: subKey ? { "Ocp-Apim-Subscription-Key": subKey } : undefined,
        cache: "no-store",
      });
      if (!res.ok) continue;
      const json = (await res.json()) as { data?: RawComtradeRow[] };
      const rows = Array.isArray(json.data) ? json.data : [];
      if (rows.length === 0) continue;

      const summary = computeComtradeMarketShare({
        countryCode: code,
        hsCode: cleanHs,
        year: yr,
        rows,
        source: "UN_COMTRADE_LIVE",
      });
      if (summary) {
        comtradeCache.set(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, data: summary });
        return summary;
      }
    } catch {
      // Try prior reporting year
    } finally {
      clearTimeout(timeout);
    }
  }

  return fallbackUnavailable(
    `UN Comtrade has not yet published ${cleanHs} bilateral imports for ${cfg.name} (${yearsToTry[yearsToTry.length - 1]}–${yearsToTry[0]}).`
  );
}
