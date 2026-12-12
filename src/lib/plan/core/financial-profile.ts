/**
 * Pure Core Financial Profile & Official AFS Extraction Helpers (ZERO server-only imports).
 *
 * Supports:
 * - Audited multi-year financial statements (PH SEC AFS, MY SSM, SG ACRA, KR OpenDART, FR INPI/INSEE, IN MCA/Tofler, Credit Reports)
 * - Verified scale signals for closed-filing countries (JP gBizINFO, TW MOEA GCIS, paid-up capital & employee count)
 * - Strict anti-hallucination parsing & FX normalization to USD
 */

export type FinancialConfidenceLevel =
  | "AUDITED_GOV_FILING"
  | "GOV_REGISTRY_SIGNAL"
  | "CREDIT_BUREAU_REPORT";

export interface FinancialYearEntry {
  fiscalYear: number;
  revenueLocal: number | null;
  revenueUsd: number | null;
  netProfitLocal: number | null;
  totalAssetsLocal: number | null;
  totalLiabilitiesLocal: number | null;
  equityLocal: number | null;
  currency: string;
}

export interface FinancialHistoryPayload {
  years: FinancialYearEntry[];
  auditorName?: string | null;
  filingFileName?: string | null;
  companyRegistrationNo?: string | null;
  notes?: string | null;
  extractedAt?: string | null;
}

export interface ImporterFinancialProfileDto {
  auditedRevenueUsd: number | null;
  auditedRevenueLocal: number | null;
  auditedNetProfitLocal: number | null;
  auditedTotalAssetsLocal: number | null;
  auditedEquityLocal: number | null;
  revenueCurrency: string | null;
  revenueFiscalYear: number | null;
  financialConfidence: FinancialConfidenceLevel | null;
  financialSource: string | null;
  paidUpCapitalLocal: number | null;
  paidUpCapitalCurrency: string | null;
  employeeCount: number | null;
  financialUpdatedAt: string | null;
  yoyRevenueGrowthPct: number | null;
  history: FinancialHistoryPayload | null;
}

export interface CountryOfficialFinancialPortal {
  countryCode: string;
  portalName: string;
  portalUrl: string;
  disclosureType: "FREE_API" | "PAY_PER_FILE" | "PRIVATE_LAW";
  estimatedCostLabel: string;
  documentName: string;
  howToGuide: string;
  supportsAutoGovFetch: boolean;
}

/** Approximate FX units per 1 USD for standardized cross-country revenue comparison */
const FX_UNITS_PER_USD: Record<string, number> = {
  USD: 1,
  EUR: 0.92,
  GBP: 0.79,
  THB: 34.5,
  PHP: 57.5,
  MYR: 4.45,
  SGD: 1.34,
  KRW: 1380,
  JPY: 153,
  AUD: 1.53,
  NZD: 1.67,
  CNY: 7.25,
  RMB: 7.25,
  HKD: 7.78,
  TWD: 32.3,
  INR: 84.5,
  IDR: 15850,
  VND: 25350,
  RUB: 96,
  AED: 3.67,
  SAR: 3.75,
  BDT: 119.5,
  PKR: 278,
  MMK: 2100,
  LAK: 22000,
  KHR: 4070,
  NGN: 1620,
  ILS: 3.7,
  MXN: 20.1,
  TZS: 2680,
  BTN: 84.5,
};

const CURRENCY_SYMBOLS: Record<string, string> = {
  USD: "$",
  EUR: "€",
  GBP: "£",
  THB: "฿",
  PHP: "₱",
  MYR: "RM",
  SGD: "S$",
  KRW: "₩",
  JPY: "¥",
  CNY: "¥",
  AUD: "A$",
  NZD: "NZ$",
  HKD: "HK$",
  TWD: "NT$",
  INR: "₹",
  IDR: "Rp",
  VND: "₫",
  RUB: "₽",
  AED: "AED ",
  SAR: "SAR ",
};

/** Official DBD-equivalent filing portals for Thailand's Top 30 Export Markets */
export const OFFICIAL_FINANCIAL_PORTALS: Record<
  string,
  CountryOfficialFinancialPortal
> = {
  PH: {
    countryCode: "PH",
    portalName: "SEC Express / CIFSS e-SEARCH",
    portalUrl: "https://www.secexpress.ph",
    disclosureType: "PAY_PER_FILE",
    estimatedCostLabel: "~₱375-500 (~฿230-310)",
    documentName: "Audited Financial Statements (AFS)",
    howToGuide:
      "Search company on secexpress.ph, select Audited Financial Statements (AFS), pay via Visa/Mastercard, then upload the PDF here.",
    supportsAutoGovFetch: false,
  },
  MY: {
    countryCode: "MY",
    portalName: "MyDATA-SSM / SSM e-Info",
    portalUrl: "https://www.mydata-ssm.com.my",
    disclosureType: "PAY_PER_FILE",
    estimatedCostLabel: "~RM15-20 (~฿120-160)",
    documentName: "Financial Historical Comparison / Company Profile",
    howToGuide:
      "Sign up free on mydata-ssm.com.my (foreign Visa/Mastercard accepted), buy Financial Comparison (2-10 yr Revenue & Profit), download PDF instantly, and upload here.",
    supportsAutoGovFetch: false,
  },
  SG: {
    countryCode: "SG",
    portalName: "ACRA BizFile+",
    portalUrl: "https://www.bizfile.gov.sg",
    disclosureType: "PAY_PER_FILE",
    estimatedCostLabel: "~S$11-20 (~฿280-520)",
    documentName: "Corporate Compliance & Financial Profile",
    howToGuide:
      "Search company on bizfile.gov.sg, checkout as Guest with Visa/Mastercard, download the Financial Profile PDF from email, and upload here.",
    supportsAutoGovFetch: false,
  },
  KR: {
    countryCode: "KR",
    portalName: "FSS OpenDART API",
    portalUrl: "https://opendart.fss.or.kr",
    disclosureType: "FREE_API",
    estimatedCostLabel: "Free (Official FSS API)",
    documentName: "IFRS Annual Business Report",
    howToGuide:
      "Click Fetch Gov Data to pull audited IFRS revenue directly (requires free KR_OPENDART_API_KEY in .env) or upload an audited report PDF.",
    supportsAutoGovFetch: true,
  },
  FR: {
    countryCode: "FR",
    portalName: "API Recherche Entreprises (INSEE/INPI)",
    portalUrl: "https://annuaire-entreprises.data.gouv.fr",
    disclosureType: "FREE_API",
    estimatedCostLabel: "Free (No API Key Needed)",
    documentName: "INPI Bilans & Chiffre d'Affaires",
    howToGuide:
      "Click Fetch Gov Data to pull official Chiffre d'affaires (Revenue), Net Income, and headcount range free from France's open government API.",
    supportsAutoGovFetch: true,
  },
  GB: {
    countryCode: "GB",
    portalName: "UK Companies House",
    portalUrl: "https://find-and-update.company-information.service.gov.uk",
    disclosureType: "FREE_API",
    estimatedCostLabel: "Free (Official Gov Portal)",
    documentName: "Annual Accounts (iXBRL / PDF)",
    howToGuide:
      "Download free Annual Accounts PDF from Companies House and upload here, or configure free UK_COMPANIES_HOUSE_API_KEY.",
    supportsAutoGovFetch: true,
  },
  DE: {
    countryCode: "DE",
    portalName: "Unternehmensregister / Bundesanzeiger",
    portalUrl: "https://www.unternehmensregister.de",
    disclosureType: "FREE_API",
    estimatedCostLabel: "Free Public Search",
    documentName: "Jahresabschluss (Annual Accounts)",
    howToGuide:
      "Search company on unternehmensregister.de, download the Jahresabschluss PDF, and upload here for instant extraction.",
    supportsAutoGovFetch: false,
  },
  RU: {
    countryCode: "RU",
    portalName: "FNS GIRO BFO (bo.nalog.ru)",
    portalUrl: "https://bo.nalog.ru",
    disclosureType: "FREE_API",
    estimatedCostLabel: "Free Official Tax Portal",
    documentName: "Annual Accounting Statements",
    howToGuide:
      "Search company INN/name on bo.nalog.ru, download the official PDF balance sheet & income statement, and upload here.",
    supportsAutoGovFetch: false,
  },
  IN: {
    countryCode: "IN",
    portalName: "MCA21 (Form AOC-4) / Tofler",
    portalUrl: "https://www.tofler.in",
    disclosureType: "PAY_PER_FILE",
    estimatedCostLabel: "Low-cost per report",
    documentName: "MCA Form AOC-4 Financial Report",
    howToGuide:
      "Order the official MCA AOC-4 financial report on tofler.in or MCA21 and upload the PDF here.",
    supportsAutoGovFetch: false,
  },
  JP: {
    countryCode: "JP",
    portalName: "METI gBizINFO (Free) / Teikoku Databank",
    portalUrl: "https://info.gbiz.go.jp",
    disclosureType: "PRIVATE_LAW",
    estimatedCostLabel: "Capital/Staff Free; TDB Credit Report Paid",
    documentName: "gBizINFO Profile or TDB/TSR Credit Report",
    howToGuide:
      "Private SME financials are non-public in Japan. Use Fetch Gov Data (JP_GBIZINFO_API_TOKEN) for capital & headcount, or upload a TDB/TSR report PDF.",
    supportsAutoGovFetch: true,
  },
  TW: {
    countryCode: "TW",
    portalName: "MOEA GCIS Open API (Free)",
    portalUrl: "https://findbiz.nat.gov.tw",
    disclosureType: "PRIVATE_LAW",
    estimatedCostLabel: "Free Capital & Status API",
    documentName: "MOEA Registration / MOPS (Listed Only)",
    howToGuide:
      "Private company revenue is non-public in Taiwan. Click Fetch Gov Data to pull official Paid-up Capital (TWD) free from MOEA GCIS.",
    supportsAutoGovFetch: true,
  },
  HK: {
    countryCode: "HK",
    portalName: "Companies Registry (data.cr.gov.hk)",
    portalUrl: "https://www.icris.cr.gov.hk",
    disclosureType: "PRIVATE_LAW",
    estimatedCostLabel: "Registry Free; Financials Exempt by Law",
    documentName: "CR Profile / Credit Report",
    howToGuide:
      "Hong Kong law exempts private companies from filing public financial statements. Use verified scale signals or upload a credit report PDF.",
    supportsAutoGovFetch: true,
  },
  VN: {
    countryCode: "VN",
    portalName: "NBRP / VietnamCredit",
    portalUrl: "https://dangkykinhdoanh.gov.vn",
    disclosureType: "PRIVATE_LAW",
    estimatedCostLabel: "Registry Free; VietnamCredit Report Paid",
    documentName: "VietnamCredit Financial Report",
    howToGuide:
      "Private financials are confidential tax filings in Vietnam. Upload a VietnamCredit / D&B PDF report for shortlisted distributors.",
    supportsAutoGovFetch: false,
  },
  ID: {
    countryCode: "ID",
    portalName: "AHU Online / BPOM",
    portalUrl: "https://ahu.go.id",
    disclosureType: "PRIVATE_LAW",
    estimatedCostLabel: "AHU Profile IDR 100K (No P&L)",
    documentName: "AHU Profile / Credit Report",
    howToGuide:
      "Private PT financial statements are non-public in Indonesia. Track BPOM registrations, capital, and retail chains, or upload a credit report PDF.",
    supportsAutoGovFetch: false,
  },
  CN: {
    countryCode: "CN",
    portalName: "Qichacha / Tianyancha (SAMR)",
    portalUrl: "https://www.qcc.com",
    disclosureType: "PRIVATE_LAW",
    estimatedCostLabel: "Private P&L Closed; Check Capital & Social Security Staff",
    documentName: "Qichacha Enterprise Report",
    howToGuide:
      "Check registered capital and verified social-security employee count via Qichacha, or upload a credit report PDF here.",
    supportsAutoGovFetch: false,
  },
  AU: {
    countryCode: "AU",
    portalName: "AICIS / ABR / ATO Transparency",
    portalUrl: "https://www.industrialchemicals.gov.au",
    disclosureType: "PRIVATE_LAW",
    estimatedCostLabel: "ABN Free; Pty Ltd Financials Non-Public",
    documentName: "ATO Report (>= A$100M) / Credit Report",
    howToGuide:
      "Australian law does not publish private Pty Ltd financials on ASIC. Use AICIS registration, ABN status, or upload a credit report PDF.",
    supportsAutoGovFetch: false,
  },
  NZ: {
    countryCode: "NZ",
    portalName: "NZ Companies Office",
    portalUrl: "https://companies-register.companiesoffice.govt.nz",
    disclosureType: "FREE_API",
    estimatedCostLabel: "Free for Large Companies (> NZ$11M)",
    documentName: "Audited Financial Statements (Large Entities)",
    howToGuide:
      "Large NZ companies (> NZ$11M revenue or overseas-owned) publish audited PDFs free on Companies Office. Download and upload here.",
    supportsAutoGovFetch: false,
  },
  BD: {
    countryCode: "BD",
    portalName: "RJSC Bangladesh",
    portalUrl: "https://app.roc.gov.bd",
    disclosureType: "PAY_PER_FILE",
    estimatedCostLabel: "Statutory RJSC Fee",
    documentName: "Schedule X & Balance Sheet Summary",
    howToGuide:
      "Request certified financial filing copies via RJSC e-services and upload the PDF here.",
    supportsAutoGovFetch: false,
  },
  PK: {
    countryCode: "PK",
    portalName: "SECP e-Services",
    portalUrl: "https://eservices.secp.gov.pk",
    disclosureType: "PAY_PER_FILE",
    estimatedCostLabel: "Statutory SECP Fee",
    documentName: "Audited Financial Statements",
    howToGuide:
      "Order company financial filings via SECP e-Services and upload the PDF here.",
    supportsAutoGovFetch: false,
  },
};

export function getOfficialFinancialPortal(
  countryCode: string | null | undefined
): CountryOfficialFinancialPortal | null {
  if (!countryCode) return null;
  return OFFICIAL_FINANCIAL_PORTALS[countryCode.trim().toUpperCase()] ?? null;
}

export function normalizeCurrencyCode(
  raw: string | null | undefined
): string {
  const clean = (raw || "USD").trim().toUpperCase();
  if (clean === "RMB") return "CNY";
  if (clean.length === 3 && /^[A-Z]{3}$/.test(clean)) return clean;
  return "USD";
}

export function convertToUsd(
  amountLocal: number | null | undefined,
  currency: string | null | undefined
): number | null {
  if (amountLocal === null || amountLocal === undefined) return null;
  if (!Number.isFinite(amountLocal)) return null;
  const code = normalizeCurrencyCode(currency);
  const rate = FX_UNITS_PER_USD[code];
  if (!rate || rate <= 0) return null;
  return Math.round((amountLocal / rate) * 100) / 100;
}

export function formatCompactCurrency(
  amount: number | null | undefined,
  currency = "USD"
): string {
  if (amount === null || amount === undefined || !Number.isFinite(amount)) {
    return "—";
  }
  const code = normalizeCurrencyCode(currency);
  const sym = CURRENCY_SYMBOLS[code] ?? `${code} `;
  const neg = amount < 0 ? "-" : "";
  const abs = Math.abs(amount);
  if (abs >= 1_000_000_000) {
    return `${neg}${sym}${(abs / 1_000_000_000).toFixed(2)}B`;
  }
  if (abs >= 1_000_000) {
    return `${neg}${sym}${(abs / 1_000_000).toFixed(1)}M`;
  }
  if (abs >= 1_000) {
    return `${neg}${sym}${Math.round(abs / 1_000)}K`;
  }
  return `${neg}${sym}${Math.round(abs).toLocaleString()}`;
}

export function computeYoYRevenueGrowthPct(
  years: FinancialYearEntry[]
): number | null {
  const withRev = years
    .filter(
      (y) =>
        Number.isFinite(y.fiscalYear) &&
        typeof y.revenueLocal === "number" &&
        Number.isFinite(y.revenueLocal) &&
        y.revenueLocal > 0
    )
    .sort((a, b) => b.fiscalYear - a.fiscalYear);

  if (withRev.length < 2) return null;
  const latest = withRev[0];
  const prev = withRev[1];
  if (!prev.revenueLocal || prev.revenueLocal <= 0) return null;
  const pct =
    (((latest.revenueLocal ?? 0) - prev.revenueLocal) / prev.revenueLocal) *
    100;
  if (!Number.isFinite(pct)) return null;
  return Math.round(pct * 10) / 10;
}

function toFiniteNumberOrNull(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = typeof v === "number" ? v : Number(String(v).replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
}

export function normalizeFinancialHistory(
  raw: unknown
): FinancialHistoryPayload | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const rawYears = Array.isArray(obj.years) ? obj.years : [];
  const byYear = new Map<number, FinancialYearEntry>();

  for (const item of rawYears) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const row = item as Record<string, unknown>;
    const fy = toFiniteNumberOrNull(row.fiscalYear);
    if (!fy || fy < 1990 || fy > 2100) continue;
    const fiscalYear = Math.trunc(fy);
    const currency = normalizeCurrencyCode(
      typeof row.currency === "string" ? row.currency : "USD"
    );
    const revenueLocal = toFiniteNumberOrNull(row.revenueLocal);
    const revenueUsd =
      toFiniteNumberOrNull(row.revenueUsd) ??
      convertToUsd(revenueLocal, currency);
    byYear.set(fiscalYear, {
      fiscalYear,
      revenueLocal,
      revenueUsd,
      netProfitLocal: toFiniteNumberOrNull(row.netProfitLocal),
      totalAssetsLocal: toFiniteNumberOrNull(row.totalAssetsLocal),
      totalLiabilitiesLocal: toFiniteNumberOrNull(row.totalLiabilitiesLocal),
      equityLocal: toFiniteNumberOrNull(row.equityLocal),
      currency,
    });
  }

  const years = Array.from(byYear.values()).sort(
    (a, b) => b.fiscalYear - a.fiscalYear
  );

  return {
    years,
    auditorName:
      typeof obj.auditorName === "string" && obj.auditorName.trim()
        ? obj.auditorName.trim()
        : null,
    filingFileName:
      typeof obj.filingFileName === "string" && obj.filingFileName.trim()
        ? obj.filingFileName.trim()
        : null,
    companyRegistrationNo:
      typeof obj.companyRegistrationNo === "string" &&
      obj.companyRegistrationNo.trim()
        ? obj.companyRegistrationNo.trim()
        : null,
    notes:
      typeof obj.notes === "string" && obj.notes.trim()
        ? obj.notes.trim().slice(0, 500)
        : null,
    extractedAt:
      typeof obj.extractedAt === "string" && obj.extractedAt.trim()
        ? obj.extractedAt.trim()
        : null,
  };
}

export const FINANCIAL_PROFILE_PRISMA_SELECT = {
  auditedRevenueUsd: true,
  auditedRevenueLocal: true,
  auditedNetProfitLocal: true,
  auditedTotalAssetsLocal: true,
  auditedEquityLocal: true,
  revenueCurrency: true,
  revenueFiscalYear: true,
  financialConfidence: true,
  financialSource: true,
  financialHistoryJson: true,
  paidUpCapitalLocal: true,
  paidUpCapitalCurrency: true,
  employeeCount: true,
  financialUpdatedAt: true,
} as const;

/**
 * Serializes Prisma ExportEntity financial columns into a clean JSON-safe DTO.
 * Safe to invoke inside `plan-snapshot.ts` without growing the monolith.
 */
export function serializeEntityFinancialProfile(entity: {
  auditedRevenueUsd?: unknown;
  auditedRevenueLocal?: unknown;
  auditedNetProfitLocal?: unknown;
  auditedTotalAssetsLocal?: unknown;
  auditedEquityLocal?: unknown;
  revenueCurrency?: string | null;
  revenueFiscalYear?: number | null;
  financialConfidence?: string | null;
  financialSource?: string | null;
  financialHistoryJson?: unknown;
  paidUpCapitalLocal?: unknown;
  paidUpCapitalCurrency?: string | null;
  employeeCount?: number | null;
  financialUpdatedAt?: Date | string | null;
}): ImporterFinancialProfileDto | null {
  const auditedRevenueUsd = toFiniteNumberOrNull(entity.auditedRevenueUsd);
  const auditedRevenueLocal = toFiniteNumberOrNull(entity.auditedRevenueLocal);
  const auditedNetProfitLocal = toFiniteNumberOrNull(
    entity.auditedNetProfitLocal
  );
  const auditedTotalAssetsLocal = toFiniteNumberOrNull(
    entity.auditedTotalAssetsLocal
  );
  const auditedEquityLocal = toFiniteNumberOrNull(entity.auditedEquityLocal);
  const paidUpCapitalLocal = toFiniteNumberOrNull(entity.paidUpCapitalLocal);
  const employeeCount = toFiniteNumberOrNull(entity.employeeCount);
  const history = normalizeFinancialHistory(entity.financialHistoryJson);

  const hasAnySignal =
    auditedRevenueUsd !== null ||
    auditedRevenueLocal !== null ||
    auditedTotalAssetsLocal !== null ||
    paidUpCapitalLocal !== null ||
    employeeCount !== null ||
    Boolean(history && history.years.length > 0);

  if (!hasAnySignal) return null;

  const validConfidence: FinancialConfidenceLevel | null =
    entity.financialConfidence === "AUDITED_GOV_FILING" ||
    entity.financialConfidence === "GOV_REGISTRY_SIGNAL" ||
    entity.financialConfidence === "CREDIT_BUREAU_REPORT"
      ? entity.financialConfidence
      : null;

  const updatedIso =
    entity.financialUpdatedAt instanceof Date
      ? entity.financialUpdatedAt.toISOString()
      : typeof entity.financialUpdatedAt === "string"
        ? entity.financialUpdatedAt
        : null;

  return {
    auditedRevenueUsd,
    auditedRevenueLocal,
    auditedNetProfitLocal,
    auditedTotalAssetsLocal,
    auditedEquityLocal,
    revenueCurrency: entity.revenueCurrency || null,
    revenueFiscalYear: entity.revenueFiscalYear ?? null,
    financialConfidence: validConfidence,
    financialSource: entity.financialSource || null,
    paidUpCapitalLocal,
    paidUpCapitalCurrency: entity.paidUpCapitalCurrency || null,
    employeeCount: employeeCount !== null ? Math.trunc(employeeCount) : null,
    financialUpdatedAt: updatedIso,
    yoyRevenueGrowthPct: history
      ? computeYoYRevenueGrowthPct(history.years)
      : null,
    history,
  };
}

/**
 * Maps France INSEE `tranche_effectif_salarie` codes to approximate midpoint headcount.
 */
export function mapFrenchInseeHeadcountCode(
  code: string | null | undefined
): number | null {
  const map: Record<string, number> = {
    "01": 2,
    "02": 4,
    "03": 8,
    "11": 15,
    "12": 35,
    "21": 75,
    "22": 150,
    "31": 225,
    "32": 375,
    "41": 750,
    "42": 1500,
    "51": 3500,
    "52": 7500,
    "53": 12000,
  };
  return code && code in map ? map[code] : null;
}

/**
 * Builds a strict anti-hallucination prompt for extracting audited figures from
 * SEC PH AFS, SSM MY Financial Comparison, ACRA SG BizFile+, MCA India AOC-4,
 * or Commercial Credit Bureau PDFs via Gemini 2.5 Flash.
 */
export function buildFinancialPdfExtractionPrompt(args: {
  companyName: string;
  countryCode: string;
}): string {
  return [
    `You are a senior forensic financial analyst extracting official corporate financial statements for B2B distributor due diligence.`,
    `Target Company: "${args.companyName}" (${args.countryCode}).`,
    ``,
    `TASK: Read the attached official financial statement or corporate credit report PDF and extract exact historical financial figures.`,
    ``,
    `CRITICAL ACCURACY RULES (ZERO HALLUCINATION):`,
    `1. Check the reporting unit multiplier on the table header carefully (e.g., "in thousands", "'000", "in millions", "PHP", "RM", "SGD", "USD"). ALWAYS convert all output numbers to FULL ABSOLUTE UNITS (e.g., if table says "in thousands" and shows 125,400, output 125400000).`,
    `2. Extract every fiscal year presented in the Income Statement (Revenue / Sales / Turnover, Net Profit/Loss After Tax) and Balance Sheet (Total Assets, Total Liabilities, Total Equity / Net Worth).`,
    `3. NEVER guess or invent a number. If a line item (such as Revenue or Net Profit) is NOT printed in the document (e.g., abbreviated balance sheet only), set it strictly to null.`,
    `4. Identify the exact ISO-4217 currency code (PHP, MYR, SGD, KRW, JPY, GBP, EUR, USD, INR, etc.).`,
    `5. Extract paid-up/share capital, employee headcount, registration number, and auditor firm name ONLY if explicitly printed.`,
    `6. Output concise English notes summarizing key financial health observations (e.g. profitability, leverage, liquidity, or if statements are abbreviated).`,
  ].join("\n");
}
