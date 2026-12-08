import "server-only";

import { parse } from "csv-parse/sync";
import prisma from "@/lib/prisma";
import { CORE_MOC_HS_CODES, normalizeCountryCode } from "./constants";

export interface RawMocCountryRow {
  year: string;
  month: string;
  country_code: string;
  country_name_en: string;
  country_name_th: string;
  quantity: string | number;
  acc_quantity: string | number;
  value_usd: string | number;
  acc_value_usd: string | number;
  value_baht: string | number;
  acc_value_baht: string | number;
}

export interface ParsedMocRecord {
  year: number;
  month: number;
  hsCode: string;
  countryCode: string;
  countryNameEn: string;
  countryNameTh: string;
  monthQty: number;
  accQty: number;
  monthValueUsd: number;
  accValueUsd: number;
  monthValueThb: number;
  accValueThb: number;
}

const MOC_API_BASE = "https://tradereport.moc.go.th/api/exportharmonizecountries";

export function cleanTradeOrbitHsCode(raw: string): string {
  return String(raw || "")
    .trim()
    .replace(/^[="']+/, "")
    .replace(/["']+$/, "")
    .replace(/\./g, "")
    .trim();
}

export async function fetchMocExportCountries(params: {
  year: number;
  month: number;
  hsCode: string;
  limit?: number;
}): Promise<ParsedMocRecord[]> {
  const url = `${MOC_API_BASE}?year=${params.year}&month=${params.month}&hs_code=${encodeURIComponent(
    params.hsCode
  )}&limit=${params.limit ?? 220}`;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15_000);

  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: "application/json" },
      cache: "no-store",
    });
    if (!res.ok) {
      throw new Error(`MOC API HTTP ${res.status} for HS ${params.hsCode} (${params.year}-${params.month})`);
    }
    const json = (await res.json()) as unknown;
    if (!Array.isArray(json)) return [];

    const out: ParsedMocRecord[] = [];
    for (const item of json as RawMocCountryRow[]) {
      const code = normalizeCountryCode(item.country_code || item.country_name_en);
      if (!code || code === "TH") continue;
      const accValueThb = Number(item.acc_value_baht) || 0;
      const monthValueThb = Number(item.value_baht) || 0;
      if (accValueThb <= 0 && monthValueThb <= 0) continue;

      out.push({
        year: Number(item.year) || params.year,
        month: Number(item.month) || params.month,
        hsCode: params.hsCode,
        countryCode: code,
        countryNameEn: String(item.country_name_en || code).trim(),
        countryNameTh: String(item.country_name_th || item.country_name_en || code).trim(),
        monthQty: Number(item.quantity) || 0,
        accQty: Number(item.acc_quantity) || 0,
        monthValueUsd: Number(item.value_usd) || 0,
        accValueUsd: Number(item.acc_value_usd) || 0,
        monthValueThb,
        accValueThb,
      });
    }
    return out;
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Finds the latest published month in MOC API (probing backwards from current/requested month).
 */
export async function detectLatestMocPeriod(preferredYear?: number, preferredMonth?: number): Promise<{
  year: number;
  month: number;
}> {
  const now = new Date();
  let y = preferredYear || now.getFullYear();
  let m = preferredMonth || now.getMonth() + 1;

  for (let i = 0; i < 6; i++) {
    try {
      const probe = await fetchMocExportCountries({ year: y, month: m, hsCode: "330590", limit: 15 });
      const withMonthData = probe.filter((r) => r.monthValueThb > 0);
      if (withMonthData.length >= 5) {
        return { year: y, month: m };
      }
    } catch {
      // Try prior month
    }
    m -= 1;
    if (m < 1) {
      m = 12;
      y -= 1;
    }
  }
  return { year: preferredYear || 2026, month: preferredMonth || 10 };
}

async function upsertMocRows(rows: ParsedMocRecord[]): Promise<number> {
  const chunkSize = 40;
  for (let i = 0; i < rows.length; i += chunkSize) {
    const chunk = rows.slice(i, i + chunkSize);
    await prisma.$transaction(
      chunk.map((r) =>
        prisma.exportMocStat.upsert({
          where: {
            year_month_hsCode_countryCode: {
              year: r.year,
              month: r.month,
              hsCode: r.hsCode,
              countryCode: r.countryCode,
            },
          },
          create: r,
          update: {
            countryNameEn: r.countryNameEn,
            countryNameTh: r.countryNameTh,
            monthQty: r.monthQty,
            accQty: r.accQty,
            monthValueUsd: r.monthValueUsd,
            accValueUsd: r.accValueUsd,
            monthValueThb: r.monthValueThb,
            accValueThb: r.accValueThb,
            syncedAt: new Date(),
          },
        })
      )
    );
  }
  return rows.length;
}

export async function syncMocExportStats(params?: {
  year?: number;
  month?: number;
  hsCodes?: string[];
  includePrevYear?: boolean;
}): Promise<{
  year: number;
  month: number;
  hsCodesSynced: string[];
  rowsUpserted: number;
  errors: string[];
}> {
  const period =
    params?.year && params?.month
      ? { year: params.year, month: params.month }
      : await detectLatestMocPeriod(params?.year, params?.month);

  const hsList = params?.hsCodes?.length ? params.hsCodes : [...CORE_MOC_HS_CODES];
  const includePrevYear = params?.includePrevYear ?? true;
  const yearsToSync = includePrevYear ? [period.year, period.year - 1] : [period.year];

  let rowsUpserted = 0;
  const errors: string[] = [];
  const hsSyncedSet = new Set<string>();

  // Build (year, hsCode) task list and run with modest concurrency (3) for speed without throttling MOC
  const tasks: Array<{ year: number; hsCode: string }> = [];
  for (const yr of yearsToSync) {
    for (const hsCode of hsList) {
      tasks.push({ year: yr, hsCode });
    }
  }

  const batchSize = 3;
  for (let i = 0; i < tasks.length; i += batchSize) {
    const slice = tasks.slice(i, i + batchSize);
    await Promise.all(
      slice.map(async ({ year, hsCode }) => {
        try {
          const rows = await fetchMocExportCountries({
            year,
            month: period.month,
            hsCode,
            limit: 220,
          });
          if (rows.length === 0) return;
          const n = await upsertMocRows(rows);
          rowsUpserted += n;
          if (year === period.year) hsSyncedSet.add(hsCode);
        } catch (err) {
          errors.push(`${year}-${hsCode}: ${err instanceof Error ? err.message : "Sync failed"}`);
        }
      })
    );
  }

  return {
    year: period.year,
    month: period.month,
    hsCodesSynced: Array.from(hsSyncedSet),
    rowsUpserted,
    errors,
  };
}

/**
 * Fallback parser for official FTI TradeOrbit Pivot CSV exports
 * Columns: ปี_เดือน,ปี_พศ,เดือน,ทิศทางการค้า,กลุ่มสินค้า,HS,ระดับ_HS,ชื่อสินค้า,ประเทศ,มูลค่า_ล้านบาท,ปริมาณ,หน่วยปริมาณ
 */
export function parseTradeOrbitCsvToMocRecords(csvText: string): ParsedMocRecord[] {
  const rawRows = parse(csvText, {
    columns: true,
    skip_empty_lines: true,
    bom: true,
    relax_column_count: true,
  }) as Record<string, string>[];

  // Aggregate YTD up to latest month per (year, hsCode, countryCode)
  const byKey = new Map<
    string,
    {
      year: number;
      maxMonth: number;
      hsCode: string;
      countryCode: string;
      countryNameTh: string;
      accQty: number;
      accValueThb: number;
      latestMonthQty: number;
      latestMonthValueThb: number;
    }
  >();

  for (const row of rawRows) {
    const dir = (row["ทิศทางการค้า"] || "").trim();
    if (dir !== "ส่งออก") continue;

    const ym = (row["ปี_เดือน"] || "").trim();
    const match = /^(\d{4})-(\d{2})$/.exec(ym);
    if (!match) continue;
    const year = parseInt(match[1], 10);
    const month = parseInt(match[2], 10);

    const hsCode = cleanTradeOrbitHsCode(row["HS"] || "");
    if (!hsCode) continue;

    const countryTh = (row["ประเทศ"] || "").trim();
    const countryCode = normalizeCountryCode(countryTh);
    if (!countryCode || countryCode === "TH") continue;

    const valThb = (parseFloat(row["มูลค่า_ล้านบาท"]) || 0) * 1_000_000;
    const unit = (row["หน่วยปริมาณ"] || "").trim().toUpperCase();
    const qty = unit === "KG" ? parseFloat(row["ปริมาณ"]) || 0 : 0;

    const key = `${year}:${hsCode}:${countryCode}`;
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, {
        year,
        maxMonth: month,
        hsCode,
        countryCode,
        countryNameTh: countryTh,
        accQty: qty,
        accValueThb: valThb,
        latestMonthQty: qty,
        latestMonthValueThb: valThb,
      });
    } else {
      existing.accQty += qty;
      existing.accValueThb += valThb;
      if (month > existing.maxMonth) {
        existing.maxMonth = month;
        existing.latestMonthQty = qty;
        existing.latestMonthValueThb = valThb;
      } else if (month === existing.maxMonth) {
        existing.latestMonthQty += qty;
        existing.latestMonthValueThb += valThb;
      }
    }
  }

  return Array.from(byKey.values())
    .filter((v) => v.accValueThb > 0)
    .map((v) => ({
      year: v.year,
      month: v.maxMonth,
      hsCode: v.hsCode,
      countryCode: v.countryCode,
      countryNameEn: v.countryCode,
      countryNameTh: v.countryNameTh,
      monthQty: v.latestMonthQty,
      accQty: v.accQty,
      monthValueUsd: Math.round((v.latestMonthValueThb / 34.5) * 100) / 100,
      accValueUsd: Math.round((v.accValueThb / 34.5) * 100) / 100,
      monthValueThb: v.latestMonthValueThb,
      accValueThb: v.accValueThb,
    }));
}
