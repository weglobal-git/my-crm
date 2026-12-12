import type { Prisma, PrismaClient } from "@prisma/client";
import { isNonTargetMncOrNoise } from "./entity-normalizer";
import { resolveOrCreateEntity } from "./entity-resolver";
import {
  convertToUsd,
  serializeEntityFinancialProfile,
  type FinancialHistoryPayload,
  type FinancialYearEntry,
  type ImporterFinancialProfileDto,
} from "./financial-profile";
import type { Top30GovSyncResult } from "./top30-gov-sync";

async function fetchJsonSafe<T>(
  url: string,
  timeoutMs = 15_000
): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: "application/json",
        "User-Agent": "SBInterlabCRM/2.0",
      },
      cache: "no-store",
    });
    if (!res.ok) return null;
    const text = await res.text();
    if (!text.trim().startsWith("{") && !text.trim().startsWith("[")) {
      return null;
    }
    return JSON.parse(text) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * South Korea (#9 Thai Export — ฿2.94B): Official MFDS Cosmetics Business Open API (`data.go.kr`).
 * Requires free `KR_DATA_GO_KR_API_KEY` (10,000 req/day free tier from data.go.kr).
 */
export async function syncSouthKoreaMfdsV2(
  prisma: PrismaClient,
  apiKey: string | null | undefined,
  maxCompanies = 45
): Promise<Top30GovSyncResult> {
  if (!apiKey?.trim()) {
    return {
      source: "KR_MFDS",
      countryCode: "KR",
      fetched: 0,
      imported: 0,
      financialsUpdated: 0,
      skippedReason:
        "KR_DATA_GO_KR_API_KEY not configured (request free 10K/day key at data.go.kr)",
    };
  }

  const encodedKey = apiKey.includes("%")
    ? apiKey.trim()
    : encodeURIComponent(apiKey.trim());
  const url = `https://apis.data.go.kr/1471000/CsmtcsBsshInfoService02/getCsmtcsBsshInfo02?serviceKey=${encodedKey}&pageNo=1&numOfRows=${Math.min(maxCompanies, 50)}&type=json`;

  const json = await fetchJsonSafe<{
    body?: { items?: Array<Record<string, unknown>> };
  }>(url);

  const items = Array.isArray(json?.body?.items) ? json.body.items : [];
  let imported = 0;

  for (const item of items) {
    const name = String(item.ENTP_NAME || item.BSSH_NM || "").trim();
    const regNo = String(item.ENTP_SEQ || item.BSNM_NO || item.INDUTY_CD || "").trim();
    const addr = String(item.ENTP_ADDR || item.ADDR || "").trim() || null;
    if (!name || isNonTargetMncOrNoise(name)) continue;

    const recordKey = regNo || name.toLowerCase().replace(/\s+/g, "_").slice(0, 64);
    const resolved = await resolveOrCreateEntity(prisma, {
      countryCode: "KR",
      canonicalName: name,
      address: addr,
      entityRole: "IMPORTER_DISTRIBUTOR",
      verificationStatus: "VERIFIED_GOV",
      importExperience: "PROVEN_FDA",
      factoryFit: "MEDIUM",
      obmFit: true,
      oemFit: true,
      sourceTier: "T2_GOV_FDA",
      aliases: regNo
        ? [
            {
              keyType: "KR_MFDS_SEQ",
              value: regNo,
              isAuthoritative: true,
              sourceType: "KR_MFDS",
            },
          ]
        : [],
      source: {
        sourceType: "KR_MFDS",
        sourceRecordKey: `KR_MFDS:${recordKey}`,
        externalId: regNo || null,
        rawEntityName: name,
        sourceUrl: "https://www.data.go.kr",
        sourceSnapshotJson: {
          entpSeq: regNo || null,
          bizType: item.INDUTY_NM || null,
          address: addr,
        },
      },
    });
    if (resolved.entityId) imported++;
  }

  return {
    source: "KR_MFDS",
    countryCode: "KR",
    fetched: items.length,
    imported,
    financialsUpdated: 0,
  };
}

function parseKrwAmount(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  const cleaned = String(raw).replace(/[,\s]/g, "");
  if (!cleaned || cleaned === "-") return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

/**
 * Single-company live Audited IFRS Financial Fetcher for South Korea via FSS OpenDART (`opendart.fss.or.kr`).
 * Requires free `KR_OPENDART_API_KEY` + known `corp_code` (8-digit DART code) saved in entity alias `KR_DART_CODE`.
 */
export async function fetchSouthKoreaOpenDartFinancials(
  prisma: PrismaClient,
  entity: { id: string; canonicalName: string },
  openDartKey: string | null | undefined
): Promise<{
  updated: boolean;
  message: string;
  financialProfile: ImporterFinancialProfileDto | null;
}> {
  if (!openDartKey?.trim()) {
    return {
      updated: false,
      message:
        "Set KR_OPENDART_API_KEY (free 10K/day at opendart.fss.or.kr) to pull official Korean IFRS revenue & balance sheets automatically.",
      financialProfile: null,
    };
  }

  const dartAlias = await prisma.exportEntityAlias.findFirst({
    where: { entityId: entity.id, keyType: "KR_DART_CODE" },
    select: { normalizedValue: true },
  });
  if (!dartAlias?.normalizedValue) {
    return {
      updated: false,
      message:
        "No 8-digit OpenDART corp_code linked to this Korean company yet. Upload its OpenDART financial PDF directly or enter verified KRW figures.",
      financialProfile: null,
    };
  }

  const currentYear = new Date().getFullYear();
  const candidateYears = [currentYear - 1, currentYear - 2];
  const entries: FinancialYearEntry[] = [];

  for (const fy of candidateYears) {
    const url = `https://opendart.fss.or.kr/api/fnlttSinglAcnt.json?crtfc_key=${encodeURIComponent(openDartKey.trim())}&corp_code=${encodeURIComponent(dartAlias.normalizedValue)}&bsns_year=${fy}&reprt_code=11011`;
    const json = await fetchJsonSafe<{
      status?: string;
      list?: Array<Record<string, unknown>>;
    }>(url);
    if (json?.status !== "000" || !Array.isArray(json.list)) continue;

    let rev: number | null = null;
    let net: number | null = null;
    let assets: number | null = null;
    let liabilities: number | null = null;
    let equity: number | null = null;

    for (const row of json.list) {
      const acct = String(row.account_nm || "").trim();
      const val = parseKrwAmount(row.thstrm_amount);
      if (val === null) continue;
      if (rev === null && (acct.includes("매출액") || acct.includes("영업수익"))) {
        rev = val;
      } else if (net === null && acct.includes("당기순이익")) {
        net = val;
      } else if (assets === null && acct === "자산총계") {
        assets = val;
      } else if (liabilities === null && acct === "부채총계") {
        liabilities = val;
      } else if (equity === null && acct === "자본총계") {
        equity = val;
      }
    }

    if (rev !== null || assets !== null) {
      entries.push({
        fiscalYear: fy,
        revenueLocal: rev,
        revenueUsd: convertToUsd(rev, "KRW"),
        netProfitLocal: net,
        totalAssetsLocal: assets,
        totalLiabilitiesLocal: liabilities,
        equityLocal: equity,
        currency: "KRW",
      });
    }
  }

  if (entries.length === 0) {
    return {
      updated: false,
      message:
        "No annual IFRS statements returned by OpenDART for recent fiscal years.",
      financialProfile: null,
    };
  }

  entries.sort((a, b) => b.fiscalYear - a.fiscalYear);
  const latest = entries[0];
  const now = new Date();
  const historyPayload: FinancialHistoryPayload = {
    years: entries,
    companyRegistrationNo: dartAlias.normalizedValue,
    extractedAt: now.toISOString(),
    notes: "Official IFRS annual statements fetched live from Korea FSS OpenDART.",
  };

  const updated = await prisma.exportEntity.update({
    where: { id: entity.id },
    data: {
      ...(latest.revenueLocal !== null
        ? {
            auditedRevenueLocal: latest.revenueLocal,
            auditedRevenueUsd: latest.revenueUsd,
            revenueCurrency: "KRW",
            revenueFiscalYear: latest.fiscalYear,
          }
        : {}),
      ...(latest.netProfitLocal !== null
        ? { auditedNetProfitLocal: latest.netProfitLocal }
        : {}),
      ...(latest.totalAssetsLocal !== null
        ? { auditedTotalAssetsLocal: latest.totalAssetsLocal }
        : {}),
      ...(latest.equityLocal !== null
        ? { auditedEquityLocal: latest.equityLocal }
        : {}),
      financialConfidence: "AUDITED_GOV_FILING",
      financialSource: "KR_OPENDART",
      financialHistoryJson: historyPayload as unknown as Prisma.InputJsonValue,
      financialUpdatedAt: now,
    },
  });

  return {
    updated: true,
    message: `Fetched FY${latest.fiscalYear} official Korean OpenDART IFRS financials.`,
    financialProfile: serializeEntityFinancialProfile(updated),
  };
}
