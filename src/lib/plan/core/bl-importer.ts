/**
 * Universal Chunked Customs Bill of Lading (B/L) Bulk Importer & pg_trgm Search Engine
 * (Milestone DB-3 — Schema v2.1, T3_CUSTOMS_BL).
 *
 * Features:
 * - Pure RFC 4180 CSV parser (quoted commas, multiline quotes, escaped `""`, UTF-8 BOM, `,,` empty fields)
 * - Auto-column mapper for SEAIR_CSV, BILLOFLADING_CSV, EXIMNEXT_CSV, VOLZA_API, TRADEORBIT_CSV, IMPORTYETI
 * - Bank/L/C, Freight Forwarder & NVOCC filter (`classifyConsigneeRole`) + `notify_party` promotion
 * - 2-Layer Deduplication:
 *     Layer 1: Within-provider `@@unique([sourceProvider, providerRowKey])` preserving same-day split containers
 *     Layer 2: Cross-provider fuzzy reconciliation (`reconcileCrossProviderShipments`) setting `canonicalShipmentId`
 * - Chunked 500-row batched inserts, T3 entity resolution, `BL_BRAND_RECENT` APPROVED brand links,
 *   superseding older `AI_RESEARCH_CITED` artifacts for corroborated brands, and transactional rollups.
 * - `searchCustomsShipments` powered by PostgreSQL `pg_trgm` `ILIKE` + `similarity()`, returning `Number()`-safe DTOs.
 *
 * ZERO `import "server-only"`. Safe for both Next.js API routes and standalone Node/tsx CLI scripts.
 */

import { createHash, randomUUID } from "node:crypto";
import { Prisma, type PrismaClient } from "@prisma/client";
import {
  classifyCosmeticHs6,
  extractThaiBrandsFromText,
  normalizeBrandKey,
} from "./brand-normalizer";
import { formatIsoDateUtc, parseIsoDateStrict } from "./date-parser";
import {
  classifyConsigneeRole,
  isLocationStrictlyInCountry,
  isNonTargetMncOrNoise,
  normalizeEntityName,
  type ConsigneeRole,
} from "./entity-normalizer";
import { resolveOrCreateEntity } from "./entity-resolver";
import { recomputeExportEntityRollups } from "./rollup-recomputer";

export const BL_SOURCE_PROVIDERS = [
  "SEAIR_CSV",
  "BILLOFLADING_CSV",
  "EXIMNEXT_CSV",
  "VOLZA_API",
  "TRADEORBIT_CSV",
  "IMPORTYETI",
] as const;

export type BlSourceProvider = (typeof BL_SOURCE_PROVIDERS)[number];

const BL_CHUNK_SIZE = 500;
const ROLLUP_BATCH_SIZE = 50;
const RESOLVE_CONCURRENCY = 6;
const CROSS_PROVIDER_DATE_WINDOW_DAYS = 14;
const CROSS_PROVIDER_WEIGHT_TOLERANCE = 0.05;
const CROSS_PROVIDER_VALUE_TOLERANCE = 0.15;

// ============================================================================
// 1. Provider Normalization & Country Helpers
// ============================================================================

export function normalizeBlSourceProvider(raw?: string | null): BlSourceProvider {
  const s = (raw ?? "").trim().toUpperCase().replace(/[\s-]+/g, "_");
  if (!s) return "SEAIR_CSV";
  if (s === "SEAIR" || s === "SEAIR_CSV") return "SEAIR_CSV";
  if (
    s === "BILLOFLADING" ||
    s === "BILLOFLADINGDATA" ||
    s === "BILLOFLADING_CSV" ||
    s === "BILL_OF_LADING" ||
    s === "BILL_OF_LADING_CSV"
  ) {
    return "BILLOFLADING_CSV";
  }
  if (s === "EXIMNEXT" || s === "EXIMNEXT_CSV") return "EXIMNEXT_CSV";
  if (s === "VOLZA" || s === "VOLZA_API" || s === "VOLZA_CSV") return "VOLZA_API";
  if (s === "TRADEORBIT" || s === "TRADEORBIT_CSV") return "TRADEORBIT_CSV";
  if (s === "IMPORTYETI" || s === "IMPORT_YETI" || s === "IMPORTYETI_CSV") return "IMPORTYETI";
  throw new Error(
    `Unsupported B/L provider "${raw}". Expected one of: ${BL_SOURCE_PROVIDERS.join(", ")}`
  );
}

const COUNTRY_NAME_TO_ISO2: Readonly<Record<string, string>> = {
  THAILAND: "TH",
  THA: "TH",
  PHILIPPINES: "PH",
  PHL: "PH",
  VIETNAM: "VN",
  "VIET NAM": "VN",
  VNM: "VN",
  MALAYSIA: "MY",
  MYS: "MY",
  SINGAPORE: "SG",
  SGP: "SG",
  INDONESIA: "ID",
  IDN: "ID",
  "UNITED ARAB EMIRATES": "AE",
  UAE: "AE",
  ARE: "AE",
  "SAUDI ARABIA": "SA",
  KSA: "SA",
  SAU: "SA",
  JAPAN: "JP",
  JPN: "JP",
  AUSTRALIA: "AU",
  AUS: "AU",
  "UNITED KINGDOM": "GB",
  UK: "GB",
  GBR: "GB",
  TAIWAN: "TW",
  TWN: "TW",
  "UNITED STATES": "US",
  USA: "US",
  "UNITED STATES OF AMERICA": "US",
  "SOUTH KOREA": "KR",
  "KOREA, REPUBLIC OF": "KR",
  KOREA: "KR",
  KOR: "KR",
  CHINA: "CN",
  CHN: "CN",
  "HONG KONG": "HK",
  HKG: "HK",
  INDIA: "IN",
  IND: "IN",
  CAMBODIA: "KH",
  KHM: "KH",
  LAOS: "LA",
  "LAO PDR": "LA",
  LAO: "LA",
  MYANMAR: "MM",
  MMR: "MM",
  NIGERIA: "NG",
  NGA: "NG",
  FRANCE: "FR",
  FRA: "FR",
  GERMANY: "DE",
  DEU: "DE",
  NORWAY: "NO",
  NOR: "NO",
  FINLAND: "FI",
  FIN: "FI",
  NETHERLANDS: "NL",
  NLD: "NL",
  DENMARK: "DK",
  DNK: "DK",
  "NEW ZEALAND": "NZ",
  NZL: "NZ",
  BAHRAIN: "BH",
  QATAR: "QA",
  KUWAIT: "KW",
  OMAN: "OM",
  IRAQ: "IQ",
  BANGLADESH: "BD",
  PAKISTAN: "PK",
  RUSSIA: "RU",
};

export function normalizeCountryToIso2(raw: string | null | undefined, fallback?: string): string | null {
  if (raw && raw.trim()) {
    const cleaned = raw
      .trim()
      .toUpperCase()
      .replace(/[.,()]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (/^[A-Z]{2}$/.test(cleaned)) {
      return cleaned === "UK" ? "GB" : cleaned;
    }
    if (COUNTRY_NAME_TO_ISO2[cleaned]) {
      return COUNTRY_NAME_TO_ISO2[cleaned];
    }
  }
  if (fallback && /^[A-Za-z]{2}$/.test(fallback.trim())) {
    const fb = fallback.trim().toUpperCase();
    return fb === "UK" ? "GB" : fb;
  }
  return null;
}

// ============================================================================
// 2. Pure RFC 4180 CSV Parser
// ============================================================================

/**
 * Pure RFC 4180 CSV parser:
 * - Strips UTF-8 BOM (`\uFEFF`)
 * - Preserves commas and newlines inside quoted fields
 * - Unescapes doubled quotes (`""` -> `"`) inside quoted fields
 * - Preserves consecutive empty fields (`,,`) accurately
 * - Skips trailing completely blank lines
 */
export function parseRfc4180Rows(csvText: string): string[][] {
  if (!csvText) return [];
  const input = csvText.charCodeAt(0) === 0xfeff ? csvText.slice(1) : csvText;

  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];

    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"' && field.length === 0) {
      inQuotes = true;
      continue;
    }

    if (ch === ",") {
      row.push(field);
      field = "";
      continue;
    }

    if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && input[i + 1] === "\n") {
        i += 1;
      }
      row.push(field);
      field = "";
      if (row.some((cell) => cell.trim().length > 0)) {
        rows.push(row);
      }
      row = [];
      continue;
    }

    field += ch;
  }

  // Final cell/row
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    if (row.some((cell) => cell.trim().length > 0)) {
      rows.push(row);
    }
  }

  return rows;
}

export interface ParsedCsvTable {
  headers: string[];
  rows: Array<Record<string, string>>;
}

export function parseRfc4180Csv(csvText: string): ParsedCsvTable {
  const matrix = parseRfc4180Rows(csvText);
  if (matrix.length === 0) {
    return { headers: [], rows: [] };
  }

  const rawHeaders = matrix[0].map((h) => h.trim());
  const headers: string[] = [];
  const seenHeaderCounts = new Map<string, number>();

  for (let i = 0; i < rawHeaders.length; i++) {
    const base = rawHeaders[i] || `col_${i + 1}`;
    const count = (seenHeaderCounts.get(base) ?? 0) + 1;
    seenHeaderCounts.set(base, count);
    headers.push(count === 1 ? base : `${base}_${count}`);
  }

  const rows: Array<Record<string, string>> = [];
  for (let r = 1; r < matrix.length; r++) {
    const line = matrix[r];
    const obj: Record<string, string> = {};
    for (let c = 0; c < headers.length; c++) {
      obj[headers[c]] = (line[c] ?? "").trim();
    }
    rows.push(obj);
  }

  return { headers, rows };
}

// ============================================================================
// 3. Flexible Multi-Provider Auto-Column Mapper
// ============================================================================

export interface BlColumnMapping {
  importer: string | null;
  notifyParty: string | null;
  exporter: string | null;
  shipmentDate: string | null;
  hsCode: string | null;
  productDescription: string | null;
  valueUsd: string | null;
  valuationBasis: "FOB" | "CIF" | "ASSESSED" | null;
  weightKg: string | null;
  weightBasis: "NET" | "GROSS" | null;
  weightUnit: string | null;
  quantity: string | null;
  quantityUnit: string | null;
  billOfLadingNo: string | null;
  declarationNo: string | null;
  lineItemNo: string | null;
  originCountry: string | null;
  destinationCountry: string | null;
  portOfLoading: string | null;
  portOfDischarge: string | null;
  consigneeAddress: string | null;
}

function normalizeHeaderKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/['’"`]/g, "")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

const COLUMN_ALIASES: Record<
  Exclude<keyof BlColumnMapping, "valuationBasis" | "weightBasis">,
  readonly string[]
> = {
  importer: [
    "importer_name",
    "consignee_name",
    "importer",
    "consignee",
    "buyer_name",
    "buyer",
    "foreign_importer",
    "overseas_buyer",
    "consignee_company",
    "importer_company",
    "foreign_buyer",
    "receiver_name",
    "customer_name",
    "import_company",
  ],
  notifyParty: [
    "notify_party",
    "notify_party_name",
    "notify",
    "notify_name",
    "notify_party_1",
    "notify_party_company",
    "consignee_notify",
  ],
  exporter: [
    "exporter_name",
    "shipper_name",
    "exporter",
    "shipper",
    "supplier_name",
    "supplier",
    "thai_exporter",
    "foreign_exporter",
    "seller_name",
    "seller",
    "consignor_name",
    "consignor",
    "manufacturer_name",
  ],
  shipmentDate: [
    "shipment_date",
    "arrival_date",
    "bl_date",
    "b_l_date",
    "bill_of_lading_date",
    "date",
    "shipping_date",
    "declaration_date",
    "export_date",
    "import_date",
    "sb_date",
    "be_date",
    "date_of_shipment",
    "vessel_arrival_date",
    "transaction_date",
  ],
  hsCode: [
    "hs_code",
    "hscode",
    "hs_6",
    "hs6",
    "hs",
    "hs_8",
    "hs_10",
    "tariff_code",
    "commodity_code",
    "product_hs_code",
    "hts_code",
    "itc_hs_code",
    "itchs",
  ],
  productDescription: [
    "product_description",
    "goods_description",
    "description_of_goods",
    "item_description",
    "commodity_description",
    "cargo_description",
    "product_desc",
    "goods_desc",
    "description",
    "product_name",
    "product",
    "goods",
    "commodity",
  ],
  valueUsd: [
    "value_usd",
    "total_value_usd",
    "fob_value_usd",
    "fob_value",
    "fob_usd",
    "cif_value_usd",
    "cif_value",
    "cif_usd",
    "assessed_value_usd",
    "assessed_value",
    "declared_value_usd",
    "declared_value",
    "invoice_value_usd",
    "amount_usd",
    "usd_value",
    "value_in_usd",
    "value",
  ],
  weightKg: [
    "weight_kg",
    "net_weight_kg",
    "net_weight",
    "gross_weight_kg",
    "gross_weight",
    "weight_in_kg",
    "total_weight_kg",
    "net_wt",
    "gross_wt",
    "weight",
    "kg",
    "kgs",
  ],
  weightUnit: ["weight_unit", "wt_unit", "weight_uom"],
  quantity: [
    "quantity",
    "qty",
    "product_qty",
    "item_qty",
    "total_qty",
    "packages",
    "pieces",
    "units",
    "no_of_packages",
  ],
  quantityUnit: [
    "unit",
    "quantity_unit",
    "qty_unit",
    "uqc",
    "uom",
    "unit_of_measure",
    "package_unit",
    "pkg_unit",
  ],
  billOfLadingNo: [
    "bl_no",
    "bill_of_lading",
    "bill_of_lading_no",
    "bill_of_lading_number",
    "bl_number",
    "b_l_no",
    "bol_no",
    "bol_number",
    "master_bl",
    "house_bl",
    "awb_no",
  ],
  declarationNo: [
    "declaration_no",
    "declaration_number",
    "customs_declaration_no",
    "entry_no",
    "sb_no",
    "be_no",
    "shipping_bill_no",
    "manifest_no",
  ],
  lineItemNo: [
    "line_item_no",
    "item_no",
    "line_no",
    "line_number",
    "sr_no",
    "serial_no",
    "item_number",
  ],
  originCountry: [
    "origin_country",
    "country_of_origin",
    "origin",
    "export_country",
    "exporter_country",
    "shipper_country",
    "loading_country",
    "country_of_export",
    "source_country",
  ],
  destinationCountry: [
    "destination_country",
    "country_of_destination",
    "destination",
    "import_country",
    "importer_country",
    "consignee_country",
    "discharge_country",
    "country_of_import",
    "target_country",
  ],
  portOfLoading: [
    "port_loading",
    "port_of_loading",
    "loading_port",
    "pol",
    "origin_port",
    "export_port",
    "port_of_export",
    "port_of_origin",
  ],
  portOfDischarge: [
    "port_discharge",
    "port_of_discharge",
    "discharge_port",
    "pod",
    "destination_port",
    "import_port",
    "arrival_port",
    "port_of_import",
    "unloading_port",
  ],
  consigneeAddress: [
    "consignee_address",
    "importer_address",
    "buyer_address",
    "address",
  ],
};

const COLUMN_FIELD_ORDER: readonly Exclude<
  keyof BlColumnMapping,
  "valuationBasis" | "weightBasis"
>[] = [
  "importer",
  "notifyParty",
  "exporter",
  "shipmentDate",
  "hsCode",
  "productDescription",
  "valueUsd",
  "weightKg",
  "weightUnit",
  "quantity",
  "quantityUnit",
  "billOfLadingNo",
  "declarationNo",
  "lineItemNo",
  "originCountry",
  "destinationCountry",
  "portOfLoading",
  "portOfDischarge",
  "consigneeAddress",
];

const KNOWN_PROVIDER_HEADER_PREFIX_REGEX =
  /^(?:seair|volza|eximnext|tradeorbit|importyeti|billoflading|bol|customs|trade)_/;

export function detectBlColumnMapping(headers: string[]): BlColumnMapping {
  const normalizedToOriginal = new Map<string, string>();
  for (const h of headers) {
    const norm = normalizeHeaderKey(h);
    if (norm && !normalizedToOriginal.has(norm)) {
      normalizedToOriginal.set(norm, h);
    }
  }

  const usedNormalizedHeaders = new Set<string>();
  const matched: Record<
    Exclude<keyof BlColumnMapping, "valuationBasis" | "weightBasis">,
    string | null
  > = {
    importer: null,
    notifyParty: null,
    exporter: null,
    shipmentDate: null,
    hsCode: null,
    productDescription: null,
    valueUsd: null,
    weightKg: null,
    weightUnit: null,
    quantity: null,
    quantityUnit: null,
    billOfLadingNo: null,
    declarationNo: null,
    lineItemNo: null,
    originCountry: null,
    destinationCountry: null,
    portOfLoading: null,
    portOfDischarge: null,
    consigneeAddress: null,
  };

  // Pass 1: Claim all exact alias matches across every field first so no header
  // (e.g. `Destination Port`, `Origin Port`, `Weight Unit`, `Importer Address`, `Shipper Country`, `Product Qty`)
  // can ever be stolen by another field's fuzzy fallback.
  for (const field of COLUMN_FIELD_ORDER) {
    for (const alias of COLUMN_ALIASES[field]) {
      const exact = normalizedToOriginal.get(alias);
      if (exact && !usedNormalizedHeaders.has(alias)) {
        matched[field] = exact;
        usedNormalizedHeaders.add(alias);
        break;
      }
    }
  }

  // Pass 2: Secondary provider-prefixed suffix match (`<provider>_<alias>`) ONLY on unclaimed headers.
  // Never runs ambiguous `startsWith(alias + "_")` matching (which would mis-map `unit_price`, `destination_port`, etc.).
  for (const field of COLUMN_FIELD_ORDER) {
    if (matched[field]) continue;
    for (const alias of COLUMN_ALIASES[field]) {
      const isCompoundAlias = alias.includes("_");
      if (!isCompoundAlias && alias.length < 4) continue;
      for (const [norm, orig] of normalizedToOriginal.entries()) {
        if (usedNormalizedHeaders.has(norm)) continue;
        const matchesCompoundSuffix = isCompoundAlias && norm.endsWith(`_${alias}`);
        const matchesKnownProviderPrefix =
          KNOWN_PROVIDER_HEADER_PREFIX_REGEX.test(norm) &&
          norm.replace(KNOWN_PROVIDER_HEADER_PREFIX_REGEX, "") === alias;
        if (matchesCompoundSuffix || matchesKnownProviderPrefix) {
          matched[field] = orig;
          usedNormalizedHeaders.add(norm);
          break;
        }
      }
      if (matched[field]) break;
    }
  }

  const valueCol = matched.valueUsd;
  const valueNorm = valueCol ? normalizeHeaderKey(valueCol) : "";
  const valuationBasis: "FOB" | "CIF" | "ASSESSED" | null = valueNorm.includes("fob")
    ? "FOB"
    : valueNorm.includes("cif")
      ? "CIF"
      : valueNorm.includes("assessed")
        ? "ASSESSED"
        : null;

  const weightCol = matched.weightKg;
  const weightNorm = weightCol ? normalizeHeaderKey(weightCol) : "";
  const weightBasis: "NET" | "GROSS" | null = weightNorm.includes("net")
    ? "NET"
    : weightNorm.includes("gross")
      ? "GROSS"
      : null;

  return {
    ...matched,
    valuationBasis,
    weightBasis,
  };
}

// ============================================================================
// 4. Value Normalization & Row Parsing
// ============================================================================

function sha256Hex(input: string): string {
  return createHash("sha256").update(input).digest("hex");
}

function generateId(prefix: string): string {
  return `${prefix}_${randomUUID().replace(/-/g, "")}`;
}

function parseSafeDecimalNumber(
  raw: string | null | undefined,
  opts?: { maxAbs?: number; decimals?: number }
): number | null {
  if (!raw) return null;
  const cleaned = raw
    .trim()
    .replace(/^(?:US\$|USD|\$|EUR|THB)\s*/i, "")
    .replace(/\s*(?:USD|KGS?|MT|TONS?|LBS?|PCS?|CTNS?)$/i, "")
    .replace(/,/g, "")
    .trim();
  if (!cleaned) return null;
  if (!/^-?\d+(?:\.\d+)?$/.test(cleaned)) return null;
  const num = Number(cleaned);
  if (!Number.isFinite(num) || num < 0) return null;
  const maxAbs = opts?.maxAbs ?? 999_999_999_999;
  if (num > maxAbs) return null;
  const decimals = opts?.decimals ?? 4;
  return Number(num.toFixed(decimals));
}

function convertWeightToKg(
  weight: number | null,
  headerName: string | null,
  unitVal: string | null
): number | null {
  if (weight === null) return null;
  const unitHint = `${unitVal ?? ""} ${headerName ?? ""}`.toLowerCase();
  if (/\b(?:mt|mts|metric\s*ton|tons?|tonnes?)\b|_mt\b|_ton\b/.test(unitHint)) {
    return Number((weight * 1000).toFixed(4));
  }
  if (/\b(?:lbs?|pounds?)\b|_lb\b/.test(unitHint)) {
    return Number((weight * 0.45359237).toFixed(4));
  }
  if (/\b(?:grams?|gms?)\b|_g\b/.test(unitHint) && !/\b(?:kg|kgs|kilogram)\b/.test(unitHint)) {
    return Number((weight / 1000).toFixed(4));
  }
  return Number(weight.toFixed(4));
}

function parseSafeLineItemNo(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!/^\d{1,6}$/.test(trimmed)) return null;
  const n = Number.parseInt(trimmed, 10);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function normalizeHsCodeDigits(raw: string | null | undefined): {
  hsCode: string;
  declaredHs6: string | null;
} {
  const digits = (raw ?? "").replace(/\D/g, "");
  if (!digits) {
    return { hsCode: "330499", declaredHs6: null };
  }
  return {
    hsCode: digits.slice(0, 10),
    declaredHs6: digits.length >= 6 ? digits.slice(0, 6) : null,
  };
}

export interface ParsedBlShipmentRow {
  rowIndex: number;
  originCountry: string;
  destinationCountry: string;
  shipmentDate: Date;
  shipmentDateIso: string;
  hsCode: string;
  declaredHs6: string | null;
  inferredHs6: string | null;
  consigneeRawName: string | null;
  notifyPartyRawName: string | null;
  rawConsigneeRole: ConsigneeRole;
  effectiveConsigneeRole: ConsigneeRole;
  promotedFromNotifyParty: boolean;
  resolvedImporterRawName: string | null;
  resolvedImporterNormName: string | null;
  skippedAsMncOrNoise: boolean;
  consigneeAddress: string | null;
  exporterName: string | null;
  normalizedExporter: string | null;
  productDescription: string | null;
  detectedBrands: string[];
  billOfLadingNo: string | null;
  declarationNo: string | null;
  lineItemNo: number | null;
  valuationBasis: string | null;
  weightBasis: string | null;
  valueUsd: number | null;
  weightKg: number | null;
  usdPerKg: number | null;
  quantity: number | null;
  quantityUnit: string | null;
  portOfLoading: string | null;
  portOfDischarge: string | null;
  providerRowKey: string;
}

export interface ParseBlCsvResult {
  provider: BlSourceProvider;
  columnMapping: BlColumnMapping;
  totalRows: number;
  parsedRows: ParsedBlShipmentRow[];
  skippedInvalidDate: number;
  skippedMissingCountry: number;
  promotedNotifyParties: number;
  skippedForwardersOrBanks: number;
  skippedMaskedConsignees: number;
  skippedMncOrNoise: number;
}

export function parseCustomsBlCsv(args: {
  csvText: string;
  provider?: string | null;
  defaultCountryCode?: string | null;
  defaultOriginCountry?: string | null;
  defaultHsCode?: string | null;
  now?: Date;
}): ParseBlCsvResult {
  const provider = normalizeBlSourceProvider(args.provider);
  const { headers, rows } = parseRfc4180Csv(args.csvText);
  const mapping = detectBlColumnMapping(headers);
  const defaultOrigin = normalizeCountryToIso2(args.defaultOriginCountry, "TH") ?? "TH";
  const defaultDest = normalizeCountryToIso2(args.defaultCountryCode) ?? null;
  const fallbackHs = normalizeHsCodeDigits(args.defaultHsCode);

  const parsedRows: ParsedBlShipmentRow[] = [];
  const fileOccurrenceMap = new Map<string, number>();

  let skippedInvalidDate = 0;
  let skippedMissingCountry = 0;
  let promotedNotifyParties = 0;
  let skippedForwardersOrBanks = 0;
  let skippedMaskedConsignees = 0;
  let skippedMncOrNoise = 0;

  for (let i = 0; i < rows.length; i++) {
    const rec = rows[i];
    const get = (col: string | null): string | null => {
      if (!col) return null;
      const v = rec[col]?.trim();
      return v && v.length > 0 ? v : null;
    };

    const rawDate = get(mapping.shipmentDate);
    const shipmentDate = parseIsoDateStrict(rawDate, {
      provider,
      now: args.now,
    });
    if (!shipmentDate) {
      skippedInvalidDate += 1;
      continue;
    }
    const shipmentDateIso = formatIsoDateUtc(shipmentDate);

    const originCountry = normalizeCountryToIso2(get(mapping.originCountry), defaultOrigin) ?? "TH";
    const destinationCountry = normalizeCountryToIso2(
      get(mapping.destinationCountry),
      defaultDest ?? undefined
    );
    if (!destinationCountry) {
      skippedMissingCountry += 1;
      continue;
    }

    const consigneeRawName = get(mapping.importer);
    const notifyPartyRawName = get(mapping.notifyParty);
    const rawConsigneeRole = classifyConsigneeRole(consigneeRawName);

    let effectiveConsigneeRole: ConsigneeRole = rawConsigneeRole;
    let promotedFromNotifyParty = false;
    let resolvedImporterRawName: string | null = null;
    let skippedAsMncOrNoise = false;

    if (rawConsigneeRole === "IMPORTER" && consigneeRawName) {
      if (isNonTargetMncOrNoise(consigneeRawName)) {
        skippedAsMncOrNoise = true;
        skippedMncOrNoise += 1;
      } else {
        resolvedImporterRawName = consigneeRawName;
      }
    } else {
      // Bank/L/C, Forwarder, Consolidator, or Masked consignee -> check notify_party promotion!
      const notifyRole = classifyConsigneeRole(notifyPartyRawName);
      if (
        notifyPartyRawName &&
        notifyRole === "IMPORTER" &&
        !isNonTargetMncOrNoise(notifyPartyRawName)
      ) {
        effectiveConsigneeRole = "IMPORTER";
        promotedFromNotifyParty = true;
        resolvedImporterRawName = notifyPartyRawName;
        promotedNotifyParties += 1;
      } else {
        if (rawConsigneeRole === "MASKED") {
          skippedMaskedConsignees += 1;
        } else {
          skippedForwardersOrBanks += 1;
        }
        if (notifyPartyRawName && notifyRole === "IMPORTER" && isNonTargetMncOrNoise(notifyPartyRawName)) {
          skippedAsMncOrNoise = true;
          skippedMncOrNoise += 1;
        }
      }
    }

    const resolvedImporterNormName = resolvedImporterRawName
      ? normalizeEntityName(resolvedImporterRawName) || null
      : null;

    const exporterName = get(mapping.exporter);
    const normalizedExporter = exporterName ? normalizeEntityName(exporterName) || null : null;

    const productDescription = get(mapping.productDescription);
    const detectedBrands = productDescription
      ? extractThaiBrandsFromText(productDescription)
      : [];

    const rawHs = get(mapping.hsCode);
    const parsedHs = rawHs ? normalizeHsCodeDigits(rawHs) : fallbackHs;
    const inferredHs6 = productDescription ? classifyCosmeticHs6(productDescription) : null;
    const finalHsCode = rawHs
      ? parsedHs.hsCode
      : inferredHs6 ?? parsedHs.hsCode;

    const valueUsd = parseSafeDecimalNumber(get(mapping.valueUsd), {
      maxAbs: 999_999_999_999,
      decimals: 2,
    });
    const rawWeight = parseSafeDecimalNumber(get(mapping.weightKg), {
      maxAbs: 9_999_999_999,
      decimals: 4,
    });
    const weightKg = convertWeightToKg(rawWeight, mapping.weightKg, get(mapping.weightUnit));
    const usdPerKg =
      valueUsd !== null && weightKg !== null && valueUsd > 0 && weightKg > 0
        ? parseSafeDecimalNumber(String(valueUsd / weightKg), {
            maxAbs: 9_999_999_999,
            decimals: 4,
          })
        : null;

    const quantity = parseSafeDecimalNumber(get(mapping.quantity), {
      maxAbs: 9_999_999_999,
      decimals: 4,
    });
    const quantityUnit = get(mapping.quantityUnit)?.slice(0, 40) ?? null;
    const billOfLadingNo = get(mapping.billOfLadingNo)?.slice(0, 120) ?? null;
    const declarationNo = get(mapping.declarationNo)?.slice(0, 120) ?? null;
    const lineItemNo = parseSafeLineItemNo(get(mapping.lineItemNo));
    const portOfLoading = get(mapping.portOfLoading)?.slice(0, 120) ?? null;
    const portOfDischarge = get(mapping.portOfDischarge)?.slice(0, 120) ?? null;
    const consigneeAddress = get(mapping.consigneeAddress)?.slice(0, 400) ?? null;

    // Layer 1 Deterministic within-provider row key:
    // - Uses (billOfLadingNo|declarationNo|lineItemNo) when present
    // - Falls back to deterministic fingerprint (date|consignee|exporter|hs|weight|value)
    // - Appends #occurrenceIndexWithinSameFile so identical same-day split containers
    //   inside ONE provider file are BOTH preserved while re-importing the same file is 100% idempotent!
    const normPartyForKey =
      resolvedImporterNormName ||
      normalizeEntityName(consigneeRawName) ||
      (consigneeRawName ?? "").toLowerCase();

    let baseKey: string;
    if (billOfLadingNo || declarationNo) {
      const docSignature = [
        originCountry,
        destinationCountry,
        (billOfLadingNo ?? "").toUpperCase(),
        (declarationNo ?? "").toUpperCase(),
        lineItemNo !== null ? String(lineItemNo) : "",
        shipmentDateIso,
        parsedHs.declaredHs6 ?? "",
      ].join("|");
      baseKey = `doc:${sha256Hex(docSignature).slice(0, 40)}`;
    } else {
      const fpSignature = [
        originCountry,
        destinationCountry,
        shipmentDateIso,
        normPartyForKey,
        normalizedExporter ?? "",
        parsedHs.declaredHs6 ?? "",
        weightKg !== null ? weightKg.toFixed(4) : "",
        valueUsd !== null ? valueUsd.toFixed(2) : "",
      ].join("|");
      baseKey = `fp:${sha256Hex(fpSignature).slice(0, 40)}`;
    }

    const occ = (fileOccurrenceMap.get(baseKey) ?? 0) + 1;
    fileOccurrenceMap.set(baseKey, occ);
    const providerRowKey = `${baseKey}#${occ}`;

    parsedRows.push({
      rowIndex: i + 1,
      originCountry,
      destinationCountry,
      shipmentDate,
      shipmentDateIso,
      hsCode: finalHsCode,
      declaredHs6: parsedHs.declaredHs6,
      inferredHs6,
      consigneeRawName,
      notifyPartyRawName,
      rawConsigneeRole,
      effectiveConsigneeRole,
      promotedFromNotifyParty,
      resolvedImporterRawName,
      resolvedImporterNormName,
      skippedAsMncOrNoise,
      consigneeAddress,
      exporterName,
      normalizedExporter,
      productDescription,
      detectedBrands,
      billOfLadingNo,
      declarationNo,
      lineItemNo,
      valuationBasis: mapping.valuationBasis,
      weightBasis: mapping.weightBasis,
      valueUsd,
      weightKg,
      usdPerKg,
      quantity,
      quantityUnit,
      portOfLoading,
      portOfDischarge,
      providerRowKey,
    });
  }

  return {
    provider,
    columnMapping: mapping,
    totalRows: rows.length,
    parsedRows,
    skippedInvalidDate,
    skippedMissingCountry,
    promotedNotifyParties,
    skippedForwardersOrBanks,
    skippedMaskedConsignees,
    skippedMncOrNoise,
  };
}

// ============================================================================
// 5. Layer 2: Cross-Provider Fuzzy Reconciliation
// ============================================================================

export interface CrossProviderReconcileResult {
  reconciledCount: number;
  reconciledPairs: Array<{ duplicateId: string; canonicalId: string }>;
}

function toNullableNumber(val: unknown): number | null {
  if (val === null || val === undefined) return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

function isWithinRelativeTolerance(
  a: number | null,
  b: number | null,
  tolerance: number
): boolean {
  if (a === null || b === null || a <= 0 || b <= 0) return false;
  const denom = Math.max(a, b);
  return Math.abs(a - b) / denom <= tolerance;
}

/**
 * Layer 2 Cross-Provider Fuzzy Reconciliation:
 * Compares newly inserted canonical rows against existing canonical rows from OTHER `sourceProvider`s
 * matching `(originCountry, destinationCountry, importerEntityId, normalizedExporter, declaredHs6,
 * shipmentDate ±14d, weightKg ±5% OR valueUsd ±15%)` and sets `canonicalShipmentId = existingPrimary.id`.
 *
 * Uses 1-to-1 primary consumption per `(otherProvider, existingPrimary.id)` within the batch so
 * overlapping split containers reconcile cleanly without losing genuine distinct containers.
 */
export async function reconcileCrossProviderShipments(
  prisma: PrismaClient,
  newlyInsertedShipmentIds: string[]
): Promise<CrossProviderReconcileResult> {
  const uniqueIds = Array.from(new Set(newlyInsertedShipmentIds.filter(Boolean)));
  if (uniqueIds.length === 0) {
    return { reconciledCount: 0, reconciledPairs: [] };
  }

  const newRows = await prisma.exportCustomsShipment.findMany({
    where: {
      id: { in: uniqueIds },
      canonicalShipmentId: null,
    },
    select: {
      id: true,
      sourceProvider: true,
      originCountry: true,
      destinationCountry: true,
      importerEntityId: true,
      consigneeRawName: true,
      notifyPartyRawName: true,
      normalizedExporter: true,
      declaredHs6: true,
      inferredHs6: true,
      shipmentDate: true,
      weightKg: true,
      valueUsd: true,
      billOfLadingNo: true,
      importedAt: true,
    },
    orderBy: [{ shipmentDate: "asc" }, { id: "asc" }],
  });

  if (newRows.length === 0) {
    return { reconciledCount: 0, reconciledPairs: [] };
  }

  const newRowIdSet = new Set(newRows.map((r) => r.id));

  // Group by (originCountry, destinationCountry) to minimize DB round-trips
  const groups = new Map<string, typeof newRows>();
  for (const row of newRows) {
    const key = `${row.originCountry}|${row.destinationCountry}`;
    const list = groups.get(key) ?? [];
    list.push(row);
    groups.set(key, list);
  }

  const reconciledPairs: Array<{ duplicateId: string; canonicalId: string }> = [];
  const consumedPrimaryKey = new Set<string>();
  const windowMs = CROSS_PROVIDER_DATE_WINDOW_DAYS * 86_400_000;

  for (const groupRows of groups.values()) {
    const originCountry = groupRows[0].originCountry;
    const destinationCountry = groupRows[0].destinationCountry;
    let minMs = Number.MAX_SAFE_INTEGER;
    let maxMs = Number.MIN_SAFE_INTEGER;
    const newProviders = new Set<string>();

    for (const r of groupRows) {
      const t = r.shipmentDate.getTime();
      if (t < minMs) minMs = t;
      if (t > maxMs) maxMs = t;
      newProviders.add(r.sourceProvider);
    }

    const candidates = await prisma.exportCustomsShipment.findMany({
      where: {
        originCountry,
        destinationCountry,
        canonicalShipmentId: null,
        id: { notIn: Array.from(newRowIdSet) },
        ...(newProviders.size === 1
          ? { sourceProvider: { not: Array.from(newProviders)[0] } }
          : {}),
        shipmentDate: {
          gte: new Date(minMs - windowMs),
          lte: new Date(maxMs + windowMs),
        },
      },
      select: {
        id: true,
        sourceProvider: true,
        importerEntityId: true,
        consigneeRawName: true,
        notifyPartyRawName: true,
        normalizedExporter: true,
        declaredHs6: true,
        inferredHs6: true,
        shipmentDate: true,
        weightKg: true,
        valueUsd: true,
        billOfLadingNo: true,
        importedAt: true,
      },
      orderBy: [{ importedAt: "asc" }, { id: "asc" }],
    });

    if (candidates.length === 0) continue;

    for (const nr of groupRows) {
      const nrHs6 = nr.declaredHs6 ?? nr.inferredHs6;
      const nrWeight = toNullableNumber(nr.weightKg);
      const nrValue = toNullableNumber(nr.valueUsd);
      const nrDateMs = nr.shipmentDate.getTime();
      const nrFallbackParty = !nr.importerEntityId
        ? normalizeEntityName(nr.notifyPartyRawName || nr.consigneeRawName)
        : null;

      let bestCandidateId: string | null = null;
      let bestScore = Number.POSITIVE_INFINITY;
      let bestPrimaryConsumeKey: string | null = null;

      for (const cand of candidates) {
        if (cand.sourceProvider === nr.sourceProvider) continue;

        const consumeKey = `${nr.sourceProvider}|${cand.id}`;
        if (consumedPrimaryKey.has(consumeKey)) continue;

        // 1. Importer match
        if (nr.importerEntityId && cand.importerEntityId) {
          if (nr.importerEntityId !== cand.importerEntityId) continue;
        } else if (!nr.importerEntityId && !cand.importerEntityId) {
          const candParty = normalizeEntityName(cand.notifyPartyRawName || cand.consigneeRawName);
          if (!nrFallbackParty || !candParty || nrFallbackParty !== candParty) continue;
        } else {
          continue;
        }

        // 2. Exporter match
        if (!nr.normalizedExporter || !cand.normalizedExporter) continue;
        if (nr.normalizedExporter !== cand.normalizedExporter) continue;

        // 3. Declared HS6 match (fallback to inferredHs6 only when declaredHs6 absent)
        if (nr.declaredHs6 && cand.declaredHs6) {
          if (nr.declaredHs6 !== cand.declaredHs6) continue;
        } else {
          const candHs6 = cand.declaredHs6 ?? cand.inferredHs6;
          if (!nrHs6 || !candHs6 || nrHs6 !== candHs6) continue;
        }

        // 4. Shipment date ±14 days
        const dateDiffMs = Math.abs(nrDateMs - cand.shipmentDate.getTime());
        if (dateDiffMs > windowMs) continue;

        // 5. Weight ±5% OR Value ±15% (or identical non-null B/L number)
        const candWeight = toNullableNumber(cand.weightKg);
        const candValue = toNullableNumber(cand.valueUsd);
        const weightClose = isWithinRelativeTolerance(
          nrWeight,
          candWeight,
          CROSS_PROVIDER_WEIGHT_TOLERANCE
        );
        const valueClose = isWithinRelativeTolerance(
          nrValue,
          candValue,
          CROSS_PROVIDER_VALUE_TOLERANCE
        );
        const sameBlNo = Boolean(
          nr.billOfLadingNo &&
            cand.billOfLadingNo &&
            nr.billOfLadingNo.trim().toUpperCase() === cand.billOfLadingNo.trim().toUpperCase()
        );

        if (!weightClose && !valueClose && !sameBlNo) continue;

        // Rank closer matches first (same B/L number gets strong bonus, then date & numeric closeness)
        const weightDelta =
          nrWeight && candWeight && Math.max(nrWeight, candWeight) > 0
            ? Math.abs(nrWeight - candWeight) / Math.max(nrWeight, candWeight)
            : 0.25;
        const valueDelta =
          nrValue && candValue && Math.max(nrValue, candValue) > 0
            ? Math.abs(nrValue - candValue) / Math.max(nrValue, candValue)
            : 0.25;
        const score =
          (sameBlNo ? 0 : 10) +
          dateDiffMs / 86_400_000 +
          weightDelta * 10 +
          valueDelta * 5;

        if (score < bestScore) {
          bestScore = score;
          bestCandidateId = cand.id;
          bestPrimaryConsumeKey = consumeKey;
        }
      }

      if (bestCandidateId && bestPrimaryConsumeKey) {
        consumedPrimaryKey.add(bestPrimaryConsumeKey);
        reconciledPairs.push({ duplicateId: nr.id, canonicalId: bestCandidateId });
      }
    }
  }

  // Persist canonicalShipmentId updates in chunks
  for (let i = 0; i < reconciledPairs.length; i += BL_CHUNK_SIZE) {
    const chunk = reconciledPairs.slice(i, i + BL_CHUNK_SIZE);
    const valuesSql = Prisma.join(
      chunk.map((p) => Prisma.sql`(${p.duplicateId}, ${p.canonicalId})`)
    );
    await prisma.$executeRaw(Prisma.sql`
      UPDATE "ExportCustomsShipment" AS s
      SET "canonicalShipmentId" = v."canonicalId"
      FROM (VALUES ${valuesSql}) AS v("duplicateId", "canonicalId")
      WHERE s."id" = v."duplicateId"
        AND s."canonicalShipmentId" IS NULL
    `);
  }

  return {
    reconciledCount: reconciledPairs.length,
    reconciledPairs,
  };
}

// ============================================================================
// 6. Main Chunked Importer (`importCustomsBlCsv`)
// ============================================================================

async function runWithConcurrency<T>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<void>
): Promise<void> {
  if (items.length === 0) return;
  let idx = 0;
  const count = Math.min(Math.max(1, concurrency), items.length);
  await Promise.all(
    Array.from({ length: count }, async () => {
      while (idx < items.length) {
        const current = idx++;
        await worker(items[current]);
      }
    })
  );
}

export interface ImportCustomsBlCsvOptions {
  csvText: string;
  provider?: BlSourceProvider | string | null;
  countryCode?: string | null;
  originCountry?: string | null;
  hsCode?: string | null;
  dryRun?: boolean;
  importBatchId?: string;
  now?: Date;
}

export interface ImportCustomsBlCsvResult {
  importBatchId: string;
  provider: BlSourceProvider;
  dryRun: boolean;
  columnMapping: BlColumnMapping;
  totalRows: number;
  parsedRows: number;
  insertedShipments: number;
  skippedWithinProviderDuplicates: number;
  crossProviderReconciled: number;
  skippedInvalidDate: number;
  skippedMissingCountry: number;
  promotedNotifyParties: number;
  skippedForwardersOrBanks: number;
  skippedMaskedConsignees: number;
  skippedMncOrNoise: number;
  resolvedEntitiesCount: number;
  newEntitiesCount: number;
  updatedEntitiesCount: number;
  brandLinksUpserted: number;
  supersededAiArtifacts: number;
  recomputedEntitiesCount: number;
  samplePreview?: Array<{
    rowIndex: number;
    shipmentDate: string;
    destinationCountry: string;
    consigneeRawName: string | null;
    notifyPartyRawName: string | null;
    effectiveConsigneeRole: ConsigneeRole;
    promotedFromNotifyParty: boolean;
    resolvedImporterRawName: string | null;
    declaredHs6: string | null;
    inferredHs6: string | null;
    detectedBrands: string[];
    valueUsd: number | null;
    weightKg: number | null;
  }>;
}

/**
 * Universal Chunked B/L Bulk Importer (500 rows/chunk):
 * - Parses CSV with pure RFC 4180 parser & flexible multi-provider column mapper
 * - Filters Bank/L/C, Forwarder/Broker, NVOCC, Masked & MNC rows while promoting valid `notify_party` importers
 * - Inserts in chunks of 500 rows with Layer 1 split-container-safe `providerRowKey` idempotency
 * - Runs Layer 2 cross-provider reconciliation (`canonicalShipmentId`) so overlapping providers never double-count
 * - Upserts `ExportCountryBrandEntity(BL_BRAND_RECENT, APPROVED, 90)` & supersedes older AI artifacts
 * - Transactionally recomputes rollups via `recomputeExportEntityRollups`
 */
export async function importCustomsBlCsv(
  prisma: PrismaClient,
  options: ImportCustomsBlCsvOptions
): Promise<ImportCustomsBlCsvResult> {
  const now = options.now ?? new Date();
  const dryRun = Boolean(options.dryRun);
  const importBatchId = options.importBatchId?.trim() || generateId("blbatch");

  const parsed = parseCustomsBlCsv({
    csvText: options.csvText,
    provider: options.provider,
    defaultCountryCode: options.countryCode,
    defaultOriginCountry: options.originCountry,
    defaultHsCode: options.hsCode,
    now,
  });

  if (dryRun || parsed.parsedRows.length === 0) {
    return {
      importBatchId,
      provider: parsed.provider,
      dryRun,
      columnMapping: parsed.columnMapping,
      totalRows: parsed.totalRows,
      parsedRows: parsed.parsedRows.length,
      insertedShipments: 0,
      skippedWithinProviderDuplicates: 0,
      crossProviderReconciled: 0,
      skippedInvalidDate: parsed.skippedInvalidDate,
      skippedMissingCountry: parsed.skippedMissingCountry,
      promotedNotifyParties: parsed.promotedNotifyParties,
      skippedForwardersOrBanks: parsed.skippedForwardersOrBanks,
      skippedMaskedConsignees: parsed.skippedMaskedConsignees,
      skippedMncOrNoise: parsed.skippedMncOrNoise,
      resolvedEntitiesCount: 0,
      newEntitiesCount: 0,
      updatedEntitiesCount: 0,
      brandLinksUpserted: 0,
      supersededAiArtifacts: 0,
      recomputedEntitiesCount: 0,
      ...(dryRun
        ? {
            samplePreview: parsed.parsedRows.slice(0, 10).map((r) => ({
              rowIndex: r.rowIndex,
              shipmentDate: r.shipmentDateIso,
              destinationCountry: r.destinationCountry,
              consigneeRawName: r.consigneeRawName,
              notifyPartyRawName: r.notifyPartyRawName,
              effectiveConsigneeRole: r.effectiveConsigneeRole,
              promotedFromNotifyParty: r.promotedFromNotifyParty,
              resolvedImporterRawName: r.resolvedImporterRawName,
              declaredHs6: r.declaredHs6,
              inferredHs6: r.inferredHs6,
              detectedBrands: r.detectedBrands,
              valueUsd: r.valueUsd,
              weightKg: r.weightKg,
            })),
          }
        : {}),
    };
  }

  // Track resolved entities across chunks so each unique (countryCode, normalizedImporterName) resolves once
  const entityCache = new Map<string, string>();
  const touchedEntityIds = new Set<string>();
  const insertedIds: string[] = [];
  let newEntitiesCount = 0;
  let updatedEntitiesCount = 0;
  let skippedWithinProviderDuplicates = 0;

  for (let offset = 0; offset < parsed.parsedRows.length; offset += BL_CHUNK_SIZE) {
    const chunk = parsed.parsedRows.slice(offset, offset + BL_CHUNK_SIZE);

    // 1. Collect distinct unresolved valid importers in this chunk
    const toResolve = new Map<
      string,
      {
        countryCode: string;
        rawName: string;
        normName: string;
        address: string | null;
        sampleExporter: string | null;
        sampleHs6: string | null;
        sampleBrands: Set<string>;
      }
    >();

    for (const row of chunk) {
      if (
        row.effectiveConsigneeRole !== "IMPORTER" ||
        !row.resolvedImporterRawName ||
        !row.resolvedImporterNormName ||
        row.skippedAsMncOrNoise
      ) {
        continue;
      }
      const key = `${row.destinationCountry}|${row.resolvedImporterNormName}`;
      if (entityCache.has(key)) continue;

      const existing = toResolve.get(key);
      if (!existing) {
        toResolve.set(key, {
          countryCode: row.destinationCountry,
          rawName: row.resolvedImporterRawName,
          normName: row.resolvedImporterNormName,
          address: row.consigneeAddress,
          sampleExporter: row.exporterName,
          sampleHs6: row.inferredHs6 ?? row.declaredHs6,
          sampleBrands: new Set(row.detectedBrands),
        });
      } else {
        if (!existing.address && row.consigneeAddress) existing.address = row.consigneeAddress;
        for (const b of row.detectedBrands) {
          if (existing.sampleBrands.size < 10) existing.sampleBrands.add(b);
        }
      }
    }

    // 2. Resolve entities via T3_CUSTOMS_BL (strict survivorship + alias registration)
    await runWithConcurrency(Array.from(toResolve.entries()), RESOLVE_CONCURRENCY, async ([key, item]) => {
      const safeAddress =
        item.address && isLocationStrictlyInCountry(item.countryCode, { address: item.address })
          ? item.address
          : undefined;

      const resolved = await resolveOrCreateEntity(prisma, {
        countryCode: item.countryCode,
        canonicalName: item.rawName,
        sourceTier: "T3_CUSTOMS_BL",
        sourceLabel: parsed.provider,
        fetchedAt: now,
        address: safeAddress,
        entityRole: "IMPORTER_DISTRIBUTOR",
        importExperience: "PROVEN_BL",
        verificationStatus: "VERIFIED_BL",
        enforceCountryConsistency: true,
        aliases: [
          {
            keyType: "BL_CONSIGNEE",
            value: item.rawName,
            isAuthoritative: false, // Law 4: T3 NEVER writes isAuthoritative=true
            sourceType: parsed.provider,
          },
        ],
        source: {
          sourceType: parsed.provider,
          sourceRecordKey: `bl:${parsed.provider}:${item.countryCode}:${item.normName}`,
          externalId: null,
          rawEntityName: item.rawName,
          confidenceScore: 88,
          sourceSnapshotJson: {
            importBatchId,
            provider: parsed.provider,
            sampleExporter: item.sampleExporter,
            sampleHs6: item.sampleHs6,
            sampleBrands: Array.from(item.sampleBrands),
          },
        },
      });

      entityCache.set(key, resolved.entityId);
      touchedEntityIds.add(resolved.entityId);
      if (resolved.action === "CREATED" || resolved.action === "CREATED_CONFLICT_SEPARATE") {
        newEntitiesCount += 1;
      } else if (resolved.action === "UPDATED") {
        updatedEntitiesCount += 1;
      }
    });

    // 3. Batch-insert ExportCustomsShipment chunk (ON CONFLICT DO NOTHING RETURNING id)
    const valuesSql = Prisma.join(
      chunk.map((r) => {
        const importerKey =
          r.effectiveConsigneeRole === "IMPORTER" &&
          r.resolvedImporterNormName &&
          !r.skippedAsMncOrNoise
            ? `${r.destinationCountry}|${r.resolvedImporterNormName}`
            : null;
        const importerEntityId = importerKey ? (entityCache.get(importerKey) ?? null) : null;
        if (importerEntityId) touchedEntityIds.add(importerEntityId);

        const valueStr = r.valueUsd !== null ? r.valueUsd.toFixed(2) : null;
        const weightStr = r.weightKg !== null ? r.weightKg.toFixed(4) : null;
        const usdPerKgStr = r.usdPerKg !== null ? r.usdPerKg.toFixed(4) : null;
        const qtyStr = r.quantity !== null ? r.quantity.toFixed(4) : null;

        return Prisma.sql`(
          ${generateId("bl")},
          ${importerEntityId},
          ${r.originCountry},
          ${r.destinationCountry},
          ${r.shipmentDate}::date,
          ${r.hsCode},
          ${r.declaredHs6},
          ${r.inferredHs6},
          ${r.consigneeRawName},
          ${r.notifyPartyRawName},
          ${r.effectiveConsigneeRole},
          ${r.exporterName},
          ${r.normalizedExporter},
          ${r.productDescription},
          ${r.detectedBrands}::text[],
          ${r.billOfLadingNo},
          ${r.declarationNo},
          ${r.lineItemNo},
          ${r.valuationBasis},
          ${r.weightBasis},
          ${valueStr}::numeric(14,2),
          ${weightStr}::numeric(14,4),
          ${usdPerKgStr}::numeric(14,4),
          ${qtyStr}::numeric(14,4),
          ${r.quantityUnit},
          ${r.portOfLoading},
          ${r.portOfDischarge},
          ${parsed.provider},
          ${importBatchId},
          ${r.providerRowKey},
          NULL,
          NOW()
        )`;
      })
    );

    const insertedChunk = await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      INSERT INTO "ExportCustomsShipment" (
        "id",
        "importerEntityId",
        "originCountry",
        "destinationCountry",
        "shipmentDate",
        "hsCode",
        "declaredHs6",
        "inferredHs6",
        "consigneeRawName",
        "notifyPartyRawName",
        "consigneeRole",
        "exporterName",
        "normalizedExporter",
        "productDescription",
        "detectedBrands",
        "billOfLadingNo",
        "declarationNo",
        "lineItemNo",
        "valuationBasis",
        "weightBasis",
        "valueUsd",
        "weightKg",
        "usdPerKg",
        "quantity",
        "quantityUnit",
        "portOfLoading",
        "portOfDischarge",
        "sourceProvider",
        "importBatchId",
        "providerRowKey",
        "canonicalShipmentId",
        "importedAt"
      )
      VALUES ${valuesSql}
      ON CONFLICT ("sourceProvider", "providerRowKey") DO NOTHING
      RETURNING "id"
    `);

    for (const row of insertedChunk) {
      insertedIds.push(row.id);
    }
    skippedWithinProviderDuplicates += chunk.length - insertedChunk.length;
  }

  // 4. Layer 2: Cross-Provider Fuzzy Reconciliation
  const reconcileRes = await reconcileCrossProviderShipments(prisma, insertedIds);

  // 5. Upsert ExportCountryBrandEntity(BL_BRAND_RECENT, APPROVED, 90) from canonical shipments
  //    and supersede older AI_RESEARCH_CITED artifacts for corroborated brands!
  const touchedArray = Array.from(touchedEntityIds);
  let brandLinksUpserted = 0;
  let supersededAiArtifacts = 0;

  if (touchedArray.length > 0) {
    const brandAggRows = await prisma.$queryRaw<
      Array<{
        countryCode: string;
        entityId: string;
        brand: string;
        shipmentCount: number;
        latestDate: Date | null;
      }>
    >(Prisma.sql`
      SELECT
        "destinationCountry" AS "countryCode",
        "importerEntityId" AS "entityId",
        b.brand AS "brand",
        COUNT(*)::int AS "shipmentCount",
        MAX("shipmentDate") AS "latestDate"
      FROM "ExportCustomsShipment",
           LATERAL unnest("detectedBrands") AS b(brand)
      WHERE "importerEntityId" = ANY(${touchedArray})
        AND "consigneeRole" = 'IMPORTER'
        AND "canonicalShipmentId" IS NULL
        AND TRIM(b.brand) <> ''
      GROUP BY "destinationCountry", "importerEntityId", b.brand
    `);

    const corroboratedCountryBrands = new Map<string, Set<string>>();

    for (const row of brandAggRows) {
      const normalizedBrand = normalizeBrandKey(row.brand);
      if (!normalizedBrand) continue;

      await prisma.exportCountryBrandEntity.upsert({
        where: {
          countryCode_normalizedBrand_entityId_evidenceType: {
            countryCode: row.countryCode,
            normalizedBrand,
            entityId: row.entityId,
            evidenceType: "BL_BRAND_RECENT",
          },
        },
        create: {
          countryCode: row.countryCode,
          normalizedBrand,
          displayBrand: row.brand,
          entityId: row.entityId,
          evidenceType: "BL_BRAND_RECENT",
          confidenceScore: 90,
          reviewStatus: "APPROVED",
          activeSkuOrShipmentCount: Number(row.shipmentCount),
          latestEvidenceDate: row.latestDate,
          isActive: true,
          evidenceRefId: importBatchId,
        },
        update: {
          displayBrand: row.brand,
          confidenceScore: 90,
          reviewStatus: "APPROVED",
          activeSkuOrShipmentCount: Number(row.shipmentCount),
          latestEvidenceDate: row.latestDate,
          isActive: true,
          evidenceRefId: importBatchId,
        },
      });
      brandLinksUpserted += 1;

      // Deactivate non-rejected AI_RESEARCH_CITED link for the same (country, brand, entity)
      await prisma.exportCountryBrandEntity.updateMany({
        where: {
          countryCode: row.countryCode,
          normalizedBrand,
          entityId: row.entityId,
          evidenceType: "AI_RESEARCH_CITED",
          reviewStatus: { not: "REJECTED" },
          isActive: true,
        },
        data: { isActive: false },
      });

      const brandSet = corroboratedCountryBrands.get(row.countryCode) ?? new Set<string>();
      brandSet.add(normalizedBrand);
      corroboratedCountryBrands.set(row.countryCode, brandSet);
    }

    // Supersede older AI_RESEARCH_CITED artifacts for corroborated (countryCode, normalizedBrand)
    for (const [countryCode, brandSet] of corroboratedCountryBrands.entries()) {
      const candidateArtifacts = await prisma.exportResearchArtifact.findMany({
        where: {
          countryCode,
          brandQuery: { not: null },
          reviewStatus: { in: ["PENDING_REVIEW", "APPROVED"] },
        },
        select: { id: true, brandQuery: true },
      });

      const toSupersedeIds = candidateArtifacts
        .filter((a) => {
          const norm = normalizeBrandKey(a.brandQuery);
          return Boolean(norm && brandSet.has(norm));
        })
        .map((a) => a.id);

      if (toSupersedeIds.length > 0) {
        const res = await prisma.exportResearchArtifact.updateMany({
          where: { id: { in: toSupersedeIds } },
          data: { reviewStatus: "SUPERSEDED" },
        });
        supersededAiArtifacts += res.count;
      }
    }
  }

  // 6. Transactionally recompute entity rollups in batches of 50
  let recomputedEntitiesCount = 0;
  for (let i = 0; i < touchedArray.length; i += ROLLUP_BATCH_SIZE) {
    const batchIds = touchedArray.slice(i, i + ROLLUP_BATCH_SIZE);
    const recomputed = await recomputeExportEntityRollups(prisma, batchIds, { now });
    recomputedEntitiesCount += recomputed.length;
  }

  return {
    importBatchId,
    provider: parsed.provider,
    dryRun: false,
    columnMapping: parsed.columnMapping,
    totalRows: parsed.totalRows,
    parsedRows: parsed.parsedRows.length,
    insertedShipments: insertedIds.length,
    skippedWithinProviderDuplicates,
    crossProviderReconciled: reconcileRes.reconciledCount,
    skippedInvalidDate: parsed.skippedInvalidDate,
    skippedMissingCountry: parsed.skippedMissingCountry,
    promotedNotifyParties: parsed.promotedNotifyParties,
    skippedForwardersOrBanks: parsed.skippedForwardersOrBanks,
    skippedMaskedConsignees: parsed.skippedMaskedConsignees,
    skippedMncOrNoise: parsed.skippedMncOrNoise,
    resolvedEntitiesCount: touchedArray.length,
    newEntitiesCount,
    updatedEntitiesCount,
    brandLinksUpserted,
    supersededAiArtifacts,
    recomputedEntitiesCount,
  };
}

// ============================================================================
// 7. pg_trgm Full-Text / Substring Shipment Search (`searchCustomsShipments`)
// ============================================================================

export interface SearchCustomsShipmentsParams {
  query?: string | null;
  countryCode?: string | null;
  originCountry?: string | null;
  hsCode6?: string | null;
  exporterQuery?: string | null;
  importerEntityId?: string | null;
  includeDuplicates?: boolean;
  limit?: number;
}

export interface CustomsShipmentSearchHitDto {
  id: string;
  importerEntityId: string | null;
  importerName: string | null;
  importerVerificationStatus: string | null;
  importerRootDomain: string | null;
  originCountry: string;
  destinationCountry: string;
  shipmentDate: string;
  hsCode: string;
  declaredHs6: string | null;
  inferredHs6: string | null;
  consigneeRawName: string | null;
  notifyPartyRawName: string | null;
  consigneeRole: string;
  exporterName: string | null;
  normalizedExporter: string | null;
  productDescription: string | null;
  detectedBrands: string[];
  billOfLadingNo: string | null;
  declarationNo: string | null;
  lineItemNo: number | null;
  valuationBasis: string | null;
  weightBasis: string | null;
  valueUsd: number | null;
  weightKg: number | null;
  usdPerKg: number | null;
  quantity: number | null;
  quantityUnit: string | null;
  portOfLoading: string | null;
  portOfDischarge: string | null;
  sourceProvider: string;
  canonicalShipmentId: string | null;
  similarityScore: number | null;
}

interface RawShipmentSearchRow {
  id: string;
  importerEntityId: string | null;
  importerName: string | null;
  importerVerificationStatus: string | null;
  importerRootDomain: string | null;
  originCountry: string;
  destinationCountry: string;
  shipmentDate: Date;
  hsCode: string;
  declaredHs6: string | null;
  inferredHs6: string | null;
  consigneeRawName: string | null;
  notifyPartyRawName: string | null;
  consigneeRole: string;
  exporterName: string | null;
  normalizedExporter: string | null;
  productDescription: string | null;
  detectedBrands: string[];
  billOfLadingNo: string | null;
  declarationNo: string | null;
  lineItemNo: number | null;
  valuationBasis: string | null;
  weightBasis: string | null;
  valueUsd: string | number | null;
  weightKg: string | number | null;
  usdPerKg: string | number | null;
  quantity: string | number | null;
  quantityUnit: string | null;
  portOfLoading: string | null;
  portOfDischarge: string | null;
  sourceProvider: string;
  canonicalShipmentId: string | null;
  similarityScore: number | null;
}

/**
 * Searches `ExportCustomsShipment` using PostgreSQL `pg_trgm` GIN index (`ILIKE` + `similarity()`),
 * returning strictly `Number()`-serialized DTOs (zero raw `Prisma.Decimal` instances).
 */
export async function searchCustomsShipments(
  prisma: PrismaClient,
  params: SearchCustomsShipmentsParams
): Promise<CustomsShipmentSearchHitDto[]> {
  const query = (params.query ?? "").trim();
  const countryCode = params.countryCode
    ? normalizeCountryToIso2(params.countryCode)
    : null;
  const originCountry = params.originCountry
    ? normalizeCountryToIso2(params.originCountry)
    : null;
  const hsDigits = (params.hsCode6 ?? "").replace(/\D/g, "");
  const hsCode6 = hsDigits.length >= 4 ? hsDigits.slice(0, 6) : null;
  const exporterQuery = (params.exporterQuery ?? "").trim();
  const importerEntityId = (params.importerEntityId ?? "").trim() || null;
  const limit = Math.max(1, Math.min(100, Math.floor(params.limit ?? 30)));

  const whereClauses: Prisma.Sql[] = [];

  if (!params.includeDuplicates) {
    whereClauses.push(Prisma.sql`s."canonicalShipmentId" IS NULL`);
  }
  if (countryCode) {
    whereClauses.push(Prisma.sql`s."destinationCountry" = ${countryCode}`);
  }
  if (originCountry) {
    whereClauses.push(Prisma.sql`s."originCountry" = ${originCountry}`);
  }
  if (importerEntityId) {
    whereClauses.push(Prisma.sql`s."importerEntityId" = ${importerEntityId}`);
  }
  if (hsCode6) {
    const hsLike = `${hsCode6}%`;
    whereClauses.push(
      Prisma.sql`(s."declaredHs6" LIKE ${hsLike} OR s."inferredHs6" LIKE ${hsLike} OR s."hsCode" LIKE ${hsLike})`
    );
  }
  if (exporterQuery) {
    const expLike = `%${exporterQuery}%`;
    whereClauses.push(
      Prisma.sql`(s."exporterName" ILIKE ${expLike} OR s."normalizedExporter" ILIKE ${expLike})`
    );
  }
  if (query) {
    const likePattern = `%${query}%`;
    if (query.length >= 3) {
      whereClauses.push(
        Prisma.sql`(s."productDescription" ILIKE ${likePattern} OR similarity(COALESCE(s."productDescription", ''), ${query}) >= 0.25)`
      );
    } else {
      whereClauses.push(Prisma.sql`s."productDescription" ILIKE ${likePattern}`);
    }
  }

  const whereSql =
    whereClauses.length > 0
      ? Prisma.sql`WHERE ${Prisma.join(whereClauses, " AND ")}`
      : Prisma.empty;

  const similarityExpr = query
    ? Prisma.sql`similarity(COALESCE(s."productDescription", ''), ${query})::double precision`
    : Prisma.sql`NULL::double precision`;

  const orderBySql = query
    ? Prisma.sql`ORDER BY (s."productDescription" ILIKE ${`%${query}%`}) DESC, similarity(COALESCE(s."productDescription", ''), ${query}) DESC, s."shipmentDate" DESC, s."id" ASC`
    : Prisma.sql`ORDER BY s."shipmentDate" DESC, s."id" ASC`;

  const rows = await prisma.$queryRaw<RawShipmentSearchRow[]>(Prisma.sql`
    SELECT
      s."id",
      s."importerEntityId",
      e."canonicalName" AS "importerName",
      e."verificationStatus" AS "importerVerificationStatus",
      e."rootDomain" AS "importerRootDomain",
      s."originCountry",
      s."destinationCountry",
      s."shipmentDate",
      s."hsCode",
      s."declaredHs6",
      s."inferredHs6",
      s."consigneeRawName",
      s."notifyPartyRawName",
      s."consigneeRole",
      s."exporterName",
      s."normalizedExporter",
      s."productDescription",
      s."detectedBrands",
      s."billOfLadingNo",
      s."declarationNo",
      s."lineItemNo",
      s."valuationBasis",
      s."weightBasis",
      s."valueUsd",
      s."weightKg",
      s."usdPerKg",
      s."quantity",
      s."quantityUnit",
      s."portOfLoading",
      s."portOfDischarge",
      s."sourceProvider",
      s."canonicalShipmentId",
      ${similarityExpr} AS "similarityScore"
    FROM "ExportCustomsShipment" s
    LEFT JOIN "ExportEntity" e ON e."id" = s."importerEntityId"
    ${whereSql}
    ${orderBySql}
    LIMIT ${limit}
  `);

  return rows.map((r) => ({
    id: r.id,
    importerEntityId: r.importerEntityId,
    importerName: r.importerName,
    importerVerificationStatus: r.importerVerificationStatus,
    importerRootDomain: r.importerRootDomain,
    originCountry: r.originCountry,
    destinationCountry: r.destinationCountry,
    shipmentDate:
      r.shipmentDate instanceof Date
        ? formatIsoDateUtc(r.shipmentDate)
        : String(r.shipmentDate).slice(0, 10),
    hsCode: r.hsCode,
    declaredHs6: r.declaredHs6,
    inferredHs6: r.inferredHs6,
    consigneeRawName: r.consigneeRawName,
    notifyPartyRawName: r.notifyPartyRawName,
    consigneeRole: r.consigneeRole,
    exporterName: r.exporterName,
    normalizedExporter: r.normalizedExporter,
    productDescription: r.productDescription,
    detectedBrands: Array.isArray(r.detectedBrands) ? r.detectedBrands : [],
    billOfLadingNo: r.billOfLadingNo,
    declarationNo: r.declarationNo,
    lineItemNo: r.lineItemNo !== null && r.lineItemNo !== undefined ? Number(r.lineItemNo) : null,
    valuationBasis: r.valuationBasis,
    weightBasis: r.weightBasis,
    valueUsd: toNullableNumber(r.valueUsd),
    weightKg: toNullableNumber(r.weightKg),
    usdPerKg: toNullableNumber(r.usdPerKg),
    quantity: toNullableNumber(r.quantity),
    quantityUnit: r.quantityUnit,
    portOfLoading: r.portOfLoading,
    portOfDischarge: r.portOfDischarge,
    sourceProvider: r.sourceProvider,
    canonicalShipmentId: r.canonicalShipmentId,
    similarityScore:
      r.similarityScore !== null && r.similarityScore !== undefined
        ? Number(Number(r.similarityScore).toFixed(4))
        : null,
  }));
}
