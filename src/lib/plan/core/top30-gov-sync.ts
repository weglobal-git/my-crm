import type { Prisma, PrismaClient } from "@prisma/client";
import { isNonTargetMncOrNoise } from "./entity-normalizer";
import { resolveOrCreateEntity } from "./entity-resolver";
import {
  convertToUsd,
  mapFrenchInseeHeadcountCode,
  serializeEntityFinancialProfile,
  type FinancialHistoryPayload,
  type FinancialYearEntry,
  type ImporterFinancialProfileDto,
} from "./financial-profile";

export interface Top30GovSyncResult {
  source: string;
  countryCode: string;
  fetched: number;
  imported: number;
  financialsUpdated: number;
  skippedReason?: string;
}

const HK_NOISE_RE =
  /\b(salon|clinic|medical|dental|massage|nail|lash|brow|tattoo|barber|spa\s+centre|studio|academy|school|association|church|foundation|properties|real\s+estate|holdings\s+investment)\b/i;

const TW_NOISE_RE = /(美容院|美髮沙龍|美甲|紋繡|診所|醫學美容|SPA館|理髮)/;

async function fetchJsonSafe<T>(
  url: string,
  headers?: Record<string, string>,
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
        ...headers,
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
 * 1. Hong Kong (#10 Thai Export — ฿2.74B): Keyless FREE Official CR JSON API (`data.cr.gov.hk`)
 */
export async function syncHongKongCrV2(
  prisma: PrismaClient,
  maxCompanies = 45
): Promise<Top30GovSyncResult> {
  const prefixes = ["COSMETIC", "SKINCARE", "BEAUTY", "HAIR", "PERSONAL CARE"];
  const seenBrn = new Set<string>();
  const rows: Array<{
    brn: string;
    name: string;
    chineseName: string | null;
    address: string | null;
  }> = [];

  for (const prefix of prefixes) {
    if (rows.length >= maxCompanies) break;
    const url = `https://data.cr.gov.hk/cr/api/api/v1/api_builder/json/local/search?query[0][key1]=Comp_name&query[0][key2]=begins_with&query[0][key3]=${encodeURIComponent(prefix)}&format=json`;
    const list = await fetchJsonSafe<Array<Record<string, unknown>>>(url, undefined, 14_000);
    if (!Array.isArray(list)) continue;

    for (const item of list) {
      if (rows.length >= maxCompanies) break;
      const brn = String(item.Brn || "").trim();
      const engName = String(item.English_Company_Name || "").trim();
      const zhRaw = String(item.Chinese_Company_Name || "").trim();
      const zhName = zhRaw && zhRaw.toUpperCase() !== "NULL" ? zhRaw : null;
      const name = engName && engName.toUpperCase() !== "NULL" ? engName : zhName || "";
      if (!brn || !name || seenBrn.has(brn)) continue;
      if (isNonTargetMncOrNoise(name) || HK_NOISE_RE.test(name)) continue;
      seenBrn.add(brn);
      const addrRaw = String(item.Address_of_Registered_Office || "").trim();
      rows.push({
        brn,
        name,
        chineseName: zhName,
        address: addrRaw && addrRaw.toUpperCase() !== "NULL" ? addrRaw : null,
      });
    }
  }

  let imported = 0;
  for (const r of rows) {
    const resolved = await resolveOrCreateEntity(prisma, {
      countryCode: "HK",
      canonicalName: r.name,
      address: r.address,
      city: "Hong Kong",
      entityRole: "IMPORTER_DISTRIBUTOR",
      verificationStatus: "VERIFIED_GOV",
      importExperience: "LIKELY",
      factoryFit: "MEDIUM",
      obmFit: true,
      oemFit: true,
      sourceTier: "T4_CORP_REGISTRY",
      aliases: [
        { keyType: "HK_BRN", value: r.brn, isAuthoritative: true, sourceType: "HK_CR" },
      ],
      source: {
        sourceType: "HK_CR",
        sourceRecordKey: `HK_CR:${r.brn}`,
        externalId: r.brn,
        rawEntityName: r.name,
        sourceUrl: "https://data.cr.gov.hk",
        sourceSnapshotJson: { brn: r.brn, chineseName: r.chineseName, address: r.address },
      },
    });
    if (resolved.entityId) imported++;
  }

  return {
    source: "HK_CR",
    countryCode: "HK",
    fetched: rows.length,
    imported,
    financialsUpdated: 0,
  };
}

/**
 * 2. Taiwan (#14 Thai Export — ฿1.25B): Keyless FREE Official MOEA GCIS Open API (`data.gcis.nat.gov.tw`)
 * Pulls active cosmetics/skincare/haircare companies AND verified Paid-Up / Registered Capital (TWD)!
 */
export async function syncTaiwanGcisV2(
  prisma: PrismaClient,
  maxCompanies = 45
): Promise<Top30GovSyncResult> {
  const keywords = ["化妝品", "保養品", "美髮", "國際美容"];
  const seenUbn = new Set<string>();
  const rows: Array<{
    ubn: string;
    name: string;
    capitalTwd: number;
    address: string | null;
    repName: string | null;
  }> = [];

  for (const kw of keywords) {
    if (rows.length >= maxCompanies) break;
    const filter = `Company_Name like ${kw} and Company_Status eq 01`;
    const url = `https://data.gcis.nat.gov.tw/od/data/api/6BBA2268-1367-4B42-9CCA-BC17499EBE8C?$format=json&$filter=${encodeURIComponent(filter)}&$top=35`;
    const list = await fetchJsonSafe<Array<Record<string, unknown>>>(url, undefined, 15_000);
    if (!Array.isArray(list)) continue;

    for (const item of list) {
      if (rows.length >= maxCompanies) break;
      const ubn = String(item.Business_Accounting_NO || "").trim();
      const name = String(item.Company_Name || "").trim();
      if (!ubn || !name || seenUbn.has(ubn)) continue;
      if (isNonTargetMncOrNoise(name) || TW_NOISE_RE.test(name)) continue;

      const capStock = Number(item.Capital_Stock_Amount || 0);
      const paidIn = Number(item.Paid_In_Capital_Amount || 0);
      const effectiveCapital = paidIn > 0 ? paidIn : capStock;
      // Filter micro-sole shops; prioritize serious B2B companies (>= 1M TWD capital)
      if (!Number.isFinite(effectiveCapital) || effectiveCapital < 1_000_000) {
        continue;
      }

      seenUbn.add(ubn);
      rows.push({
        ubn,
        name,
        capitalTwd: effectiveCapital,
        address: String(item.Company_Location || "").trim() || null,
        repName: String(item.Responsible_Name || "").trim() || null,
      });
    }
  }

  let imported = 0;
  let financialsUpdated = 0;
  const now = new Date();

  for (const r of rows) {
    const resolved = await resolveOrCreateEntity(prisma, {
      countryCode: "TW",
      canonicalName: r.name,
      address: r.address,
      entityRole: "IMPORTER_DISTRIBUTOR",
      verificationStatus: "VERIFIED_GOV",
      importExperience: "LIKELY",
      factoryFit: r.capitalTwd >= 10_000_000 ? "HIGH" : "MEDIUM",
      obmFit: true,
      oemFit: true,
      sourceTier: "T4_CORP_REGISTRY",
      aliases: [
        { keyType: "TW_UBN", value: r.ubn, isAuthoritative: true, sourceType: "TW_MOEA_GCIS" },
      ],
      source: {
        sourceType: "TW_MOEA_GCIS",
        sourceRecordKey: `TW_MOEA_GCIS:${r.ubn}`,
        externalId: r.ubn,
        rawEntityName: r.name,
        sourceUrl: "https://data.gcis.nat.gov.tw",
        sourceSnapshotJson: { ubn: r.ubn, capitalTwd: r.capitalTwd, responsibleName: r.repName },
      },
    });
    if (resolved.entityId) {
      imported++;
      await prisma.exportEntity.update({
        where: { id: resolved.entityId },
        data: {
          paidUpCapitalLocal: r.capitalTwd,
          paidUpCapitalCurrency: "TWD",
          financialConfidence: "GOV_REGISTRY_SIGNAL",
          financialSource: "TW_MOEA_GCIS",
          financialUpdatedAt: now,
        },
      });
      financialsUpdated++;
    }
  }

  return {
    source: "TW_MOEA_GCIS",
    countryCode: "TW",
    fetched: rows.length,
    imported,
    financialsUpdated,
  };
}

function parseFranceFinancesToEntries(
  financesRaw: unknown
): FinancialYearEntry[] {
  if (!financesRaw || typeof financesRaw !== "object" || Array.isArray(financesRaw)) {
    return [];
  }
  const entries: FinancialYearEntry[] = [];
  for (const [yearStr, metrics] of Object.entries(
    financesRaw as Record<string, unknown>
  )) {
    const fy = Number.parseInt(yearStr, 10);
    if (!Number.isFinite(fy) || fy < 2000 || fy > 2100) continue;
    if (!metrics || typeof metrics !== "object" || Array.isArray(metrics)) continue;
    const obj = metrics as Record<string, unknown>;
    const ca =
      typeof obj.ca === "number" && Number.isFinite(obj.ca) ? obj.ca : null;
    const net =
      typeof obj.resultat_net === "number" && Number.isFinite(obj.resultat_net)
        ? obj.resultat_net
        : null;
    if (ca === null && net === null) continue;
    entries.push({
      fiscalYear: fy,
      revenueLocal: ca,
      revenueUsd: convertToUsd(ca, "EUR"),
      netProfitLocal: net,
      totalAssetsLocal: null,
      totalLiabilitiesLocal: null,
      equityLocal: null,
      currency: "EUR",
    });
  }
  return entries.sort((a, b) => b.fiscalYear - a.fiscalYear);
}

/**
 * 3. France (#25 Thai Export — ฿365M): Keyless FREE `recherche-entreprises.api.gouv.fr`
 * Discovers NAF 46.45Z cosmetics wholesalers AND populates live Audited Annual Revenue (ca EUR) + Net Profit!
 */
export async function syncFranceFinancesV2(
  prisma: PrismaClient,
  maxCompanies = 40
): Promise<Top30GovSyncResult> {
  const url = `https://recherche-entreprises.api.gouv.fr/search?activite_principale=46.45Z&etat_administratif=A&per_page=${Math.min(maxCompanies, 25)}&page=1`;
  const url2 = `https://recherche-entreprises.api.gouv.fr/search?activite_principale=46.45Z&etat_administratif=A&per_page=${Math.min(maxCompanies, 25)}&page=2`;

  const [p1, p2] = await Promise.all([
    fetchJsonSafe<{ results?: Array<Record<string, unknown>> }>(url),
    fetchJsonSafe<{ results?: Array<Record<string, unknown>> }>(url2),
  ]);
  const combined = [...(p1?.results || []), ...(p2?.results || [])];

  let imported = 0;
  let financialsUpdated = 0;
  const now = new Date();

  for (const item of combined) {
    const siren = String(item.siren || "").trim();
    const name = String(item.nom_raison_sociale || item.nom_complet || "").trim();
    if (!siren || !name || isNonTargetMncOrNoise(name)) continue;

    const siege =
      item.siege && typeof item.siege === "object"
        ? (item.siege as Record<string, unknown>)
        : null;
    const address = siege ? String(siege.adresse || "").trim() || null : null;
    const city = siege ? String(siege.libelle_commune || "").trim() || null : null;
    const lat = siege?.latitude ? Number(siege.latitude) : null;
    const lng = siege?.longitude ? Number(siege.longitude) : null;

    const resolved = await resolveOrCreateEntity(prisma, {
      countryCode: "FR",
      canonicalName: name,
      address,
      city,
      entityRole: "IMPORTER_DISTRIBUTOR",
      verificationStatus: "VERIFIED_GOV",
      importExperience: "LIKELY",
      factoryFit: "MEDIUM",
      obmFit: true,
      oemFit: true,
      sourceTier: "T4_CORP_REGISTRY",
      aliases: [
        { keyType: "FR_SIREN", value: siren, isAuthoritative: true, sourceType: "FR_INSEE" },
      ],
      source: {
        sourceType: "FR_INSEE",
        sourceRecordKey: `FR_INSEE:${siren}`,
        externalId: siren,
        rawEntityName: name,
        sourceUrl: `https://annuaire-entreprises.data.gouv.fr/entreprise/${siren}`,
        sourceSnapshotJson: { siren, naf: "46.45Z" },
      },
    });
    if (!resolved.entityId) continue;
    imported++;

    const years = parseFranceFinancesToEntries(item.finances);
    const empCount = mapFrenchInseeHeadcountCode(
      typeof item.tranche_effectif_salarie === "string"
        ? item.tranche_effectif_salarie
        : null
    );
    const latest = years[0] ?? null;
    const hasCoords = Number.isFinite(lat) && Number.isFinite(lng) && lat !== null && lng !== null;

    if (latest || empCount !== null || hasCoords) {
      const historyPayload: FinancialHistoryPayload | null = latest
        ? {
            years,
            companyRegistrationNo: siren,
            extractedAt: now.toISOString(),
            notes: "Official INPI/INSEE published annual accounts via api.gouv.fr.",
          }
        : null;

      await prisma.exportEntity.update({
        where: { id: resolved.entityId },
        data: {
          ...(hasCoords ? { latitude: lat, longitude: lng } : {}),
          ...(latest?.revenueLocal !== null && latest?.revenueLocal !== undefined
            ? {
                auditedRevenueLocal: latest.revenueLocal,
                auditedRevenueUsd: latest.revenueUsd,
                revenueCurrency: "EUR",
                revenueFiscalYear: latest.fiscalYear,
              }
            : {}),
          ...(latest?.netProfitLocal !== null && latest?.netProfitLocal !== undefined
            ? { auditedNetProfitLocal: latest.netProfitLocal }
            : {}),
          ...(empCount !== null ? { employeeCount: empCount } : {}),
          ...(latest || empCount !== null
            ? {
                financialConfidence: latest ? "AUDITED_GOV_FILING" : "GOV_REGISTRY_SIGNAL",
                financialSource: "FR_INSEE_FINANCES",
                financialUpdatedAt: now,
              }
            : {}),
          ...(historyPayload
            ? { financialHistoryJson: historyPayload as unknown as Prisma.InputJsonValue }
            : {}),
        },
      });
      if (latest || empCount !== null) financialsUpdated++;
    }
  }

  return {
    source: "FR_INSEE_FINANCES",
    countryCode: "FR",
    fetched: combined.length,
    imported,
    financialsUpdated,
  };
}

/**
 * 4. Japan (#2 Thai Export — ฿6.34B): Free METI gBizINFO API (`info.gbiz.go.jp`)
 * Requires free `JP_GBIZINFO_API_TOKEN` in .env (pulls corporate number, capital stock JPY, employee count).
 */
export async function syncJapanGbizInfoV2(
  prisma: PrismaClient,
  apiToken: string | null | undefined,
  maxCompanies = 35
): Promise<Top30GovSyncResult> {
  if (!apiToken?.trim()) {
    return {
      source: "JP_GBIZINFO",
      countryCode: "JP",
      fetched: 0,
      imported: 0,
      financialsUpdated: 0,
      skippedReason:
        "JP_GBIZINFO_API_TOKEN not configured (request free token at info.gbiz.go.jp)",
    };
  }

  const queries = ["化粧品", "コスメ", "ヘアケア"];
  const seen = new Set<string>();
  const rows: Array<{
    corpNo: string;
    name: string;
    location: string | null;
    capitalJpy: number | null;
    employees: number | null;
    website: string | null;
  }> = [];

  for (const q of queries) {
    if (rows.length >= maxCompanies) break;
    const url = `https://info.gbiz.go.jp/hojin/v1/hojin?name=${encodeURIComponent(q)}&limit=20`;
    const json = await fetchJsonSafe<{
      "hojin-infos"?: Array<Record<string, unknown>>;
    }>(url, { "X-hojinInfo-api-token": apiToken.trim() });

    for (const item of json?.["hojin-infos"] || []) {
      if (rows.length >= maxCompanies) break;
      const corpNo = String(item.corporate_number || "").trim();
      const name = String(item.name || "").trim();
      if (!corpNo || !name || seen.has(corpNo) || isNonTargetMncOrNoise(name)) {
        continue;
      }
      seen.add(corpNo);
      const cap = Number(item.capital_stock || 0);
      const emp = Number(item.employee_number || 0);
      rows.push({
        corpNo,
        name,
        location: String(item.location || "").trim() || null,
        capitalJpy: Number.isFinite(cap) && cap > 0 ? cap : null,
        employees: Number.isFinite(emp) && emp > 0 ? Math.trunc(emp) : null,
        website: String(item.company_url || "").trim() || null,
      });
    }
  }

  let imported = 0;
  let financialsUpdated = 0;
  const now = new Date();

  for (const r of rows) {
    const resolved = await resolveOrCreateEntity(prisma, {
      countryCode: "JP",
      canonicalName: r.name,
      address: r.location,
      website: r.website,
      entityRole: "IMPORTER_DISTRIBUTOR",
      verificationStatus: "VERIFIED_GOV",
      importExperience: "LIKELY",
      factoryFit: "MEDIUM",
      obmFit: true,
      oemFit: true,
      sourceTier: "T4_CORP_REGISTRY",
      aliases: [
        { keyType: "JP_NTA", value: r.corpNo, isAuthoritative: true, sourceType: "JP_GBIZINFO" },
      ],
      source: {
        sourceType: "JP_GBIZINFO",
        sourceRecordKey: `JP_GBIZINFO:${r.corpNo}`,
        externalId: r.corpNo,
        rawEntityName: r.name,
        sourceUrl: `https://info.gbiz.go.jp/hojin/ichiran?hojinBango=${r.corpNo}`,
        sourceSnapshotJson: {
          corporate_number: r.corpNo,
          capital_stock: r.capitalJpy,
          employee_number: r.employees,
        },
      },
    });
    if (resolved.entityId) {
      imported++;
      if (r.capitalJpy || r.employees) {
        await prisma.exportEntity.update({
          where: { id: resolved.entityId },
          data: {
            ...(r.capitalJpy ? { paidUpCapitalLocal: r.capitalJpy, paidUpCapitalCurrency: "JPY" } : {}),
            ...(r.employees ? { employeeCount: r.employees } : {}),
            financialConfidence: "GOV_REGISTRY_SIGNAL",
            financialSource: "JP_GBIZINFO",
            financialUpdatedAt: now,
          },
        });
        financialsUpdated++;
      }
    }
  }

  return {
    source: "JP_GBIZINFO",
    countryCode: "JP",
    fetched: rows.length,
    imported,
    financialsUpdated,
  };
}

/**
 * Single-company live free government financial/scale fetcher for `/api/plan/importers/[id]/financials`.
 * Supports FR (keyless live audited revenue!), TW (keyless capital!), HK (keyless BRN!),
 * JP (free METI gBizINFO token), and GB (free Companies House key).
 */
export async function fetchSingleEntityGovFinancials(
  prisma: PrismaClient,
  entity: {
    id: string;
    countryCode: string;
    canonicalName: string;
  },
  envKeys: {
    jpGbizToken?: string | null;
    ukChApiKey?: string | null;
  }
): Promise<{
  updated: boolean;
  message: string;
  financialProfile: ImporterFinancialProfileDto | null;
}> {
  const cc = entity.countryCode.toUpperCase();
  const now = new Date();

  if (cc === "FR") {
    const url = `https://recherche-entreprises.api.gouv.fr/search?q=${encodeURIComponent(entity.canonicalName)}&per_page=3`;
    const json = await fetchJsonSafe<{
      results?: Array<Record<string, unknown>>;
    }>(url);
    const match = json?.results?.[0];
    if (!match) {
      return {
        updated: false,
        message: "No matching company found in France INSEE/INPI registry.",
        financialProfile: null,
      };
    }
    const years = parseFranceFinancesToEntries(match.finances);
    const empCount = mapFrenchInseeHeadcountCode(
      typeof match.tranche_effectif_salarie === "string"
        ? match.tranche_effectif_salarie
        : null
    );
    const latest = years[0] ?? null;
    if (!latest && empCount === null) {
      return {
        updated: false,
        message:
          "Company found in France registry, but annual accounts are confidential or not filed yet.",
        financialProfile: null,
      };
    }
    const historyPayload: FinancialHistoryPayload | null = latest
      ? {
          years,
          companyRegistrationNo: String(match.siren || ""),
          extractedAt: now.toISOString(),
          notes: "Fetched live from France api.gouv.fr (INSEE/INPI).",
        }
      : null;

    const updated = await prisma.exportEntity.update({
      where: { id: entity.id },
      data: {
        ...(latest?.revenueLocal !== null && latest?.revenueLocal !== undefined
          ? {
              auditedRevenueLocal: latest.revenueLocal,
              auditedRevenueUsd: latest.revenueUsd,
              revenueCurrency: "EUR",
              revenueFiscalYear: latest.fiscalYear,
            }
          : {}),
        ...(latest?.netProfitLocal !== null &&
        latest?.netProfitLocal !== undefined
          ? { auditedNetProfitLocal: latest.netProfitLocal }
          : {}),
        ...(empCount !== null ? { employeeCount: empCount } : {}),
        financialConfidence: latest
          ? "AUDITED_GOV_FILING"
          : "GOV_REGISTRY_SIGNAL",
        financialSource: "FR_INSEE_FINANCES",
        ...(historyPayload
          ? {
              financialHistoryJson:
                historyPayload as unknown as Prisma.InputJsonValue,
            }
          : {}),
        financialUpdatedAt: now,
      },
    });
    return {
      updated: true,
      message: latest
        ? `Fetched FY${latest.fiscalYear} official France INPI financials.`
        : "Fetched official headcount bracket from France INSEE.",
      financialProfile: serializeEntityFinancialProfile(updated),
    };
  }

  if (cc === "TW") {
    const filter = `Company_Name like ${entity.canonicalName.slice(0, 12)} and Company_Status eq 01`;
    const url = `https://data.gcis.nat.gov.tw/od/data/api/6BBA2268-1367-4B42-9CCA-BC17499EBE8C?$format=json&$filter=${encodeURIComponent(filter)}&$top=3`;
    const list = await fetchJsonSafe<Array<Record<string, unknown>>>(url);
    const match = list?.[0];
    if (!match) {
      return {
        updated: false,
        message: "No matching active company found in Taiwan MOEA GCIS.",
        financialProfile: null,
      };
    }
    const cap =
      Number(match.Paid_In_Capital_Amount || 0) ||
      Number(match.Capital_Stock_Amount || 0);
    if (!Number.isFinite(cap) || cap <= 0) {
      return {
        updated: false,
        message: "Found in Taiwan MOEA GCIS, but paid-in capital is 0.",
        financialProfile: null,
      };
    }
    const updated = await prisma.exportEntity.update({
      where: { id: entity.id },
      data: {
        paidUpCapitalLocal: cap,
        paidUpCapitalCurrency: "TWD",
        financialConfidence: "GOV_REGISTRY_SIGNAL",
        financialSource: "TW_MOEA_GCIS",
        financialUpdatedAt: now,
      },
    });
    return {
      updated: true,
      message: "Fetched official Paid-Up Capital (TWD) from Taiwan MOEA GCIS.",
      financialProfile: serializeEntityFinancialProfile(updated),
    };
  }

  if (cc === "JP") {
    if (!envKeys.jpGbizToken?.trim()) {
      return {
        updated: false,
        message:
          "Set JP_GBIZINFO_API_TOKEN (free from info.gbiz.go.jp) to fetch Japanese capital & headcount automatically.",
        financialProfile: null,
      };
    }
    const url = `https://info.gbiz.go.jp/hojin/v1/hojin?name=${encodeURIComponent(entity.canonicalName)}&limit=3`;
    const json = await fetchJsonSafe<{
      "hojin-infos"?: Array<Record<string, unknown>>;
    }>(url, { "X-hojinInfo-api-token": envKeys.jpGbizToken.trim() });
    const match = json?.["hojin-infos"]?.[0];
    if (!match) {
      return {
        updated: false,
        message: "No matching company found in Japan METI gBizINFO.",
        financialProfile: null,
      };
    }
    const cap = Number(match.capital_stock || 0);
    const emp = Number(match.employee_number || 0);
    const updated = await prisma.exportEntity.update({
      where: { id: entity.id },
      data: {
        ...(cap > 0
          ? { paidUpCapitalLocal: cap, paidUpCapitalCurrency: "JPY" }
          : {}),
        ...(emp > 0 ? { employeeCount: Math.trunc(emp) } : {}),
        financialConfidence: "GOV_REGISTRY_SIGNAL",
        financialSource: "JP_GBIZINFO",
        financialUpdatedAt: now,
      },
    });
    return {
      updated: true,
      message: "Fetched official Capital & Employee Count from Japan gBizINFO.",
      financialProfile: serializeEntityFinancialProfile(updated),
    };
  }

  if (cc === "GB") {
    if (!envKeys.ukChApiKey?.trim()) {
      return {
        updated: false,
        message:
          "Set UK_COMPANIES_HOUSE_API_KEY (free) or upload the free Annual Accounts PDF from Companies House.",
        financialProfile: null,
      };
    }
    const auth = Buffer.from(`${envKeys.ukChApiKey.trim()}:`).toString("base64");
    const url = `https://api.company-information.service.gov.uk/search/companies?q=${encodeURIComponent(entity.canonicalName)}&items_per_page=1`;
    const json = await fetchJsonSafe<{
      items?: Array<Record<string, unknown>>;
    }>(url, { Authorization: `Basic ${auth}` });
    const match = json?.items?.[0];
    if (!match) {
      return {
        updated: false,
        message: "No matching company found in UK Companies House.",
        financialProfile: null,
      };
    }
    return {
      updated: false,
      message: `Verified UK Company #${String(match.company_number || "")} (${String(match.company_status || "active")}). Download its free Annual Accounts PDF on Companies House and upload here to parse exact GBP turnover.`,
      financialProfile: null,
    };
  }

  return {
    updated: false,
    message: `No free automatic financial API exists for ${cc}. Upload an official AFS / SSM / ACRA / Credit Report PDF or enter verified figures manually.`,
    financialProfile: null,
  };
}
