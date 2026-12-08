/**
 * Pure, zero-DB strict UTC date parsing & evidence staleness utilities.
 * Produces UTC midnight `Date` instances suitable for PostgreSQL `@db.Date` columns.
 * ZERO `import "server-only"`.
 */

export type DateFormatHint =
  | "AUTO"
  | "MDY"
  | "DMY"
  | "VOLZA"
  | "SEAIR"
  | "EXIMNEXT"
  | "NPRA"
  | "BPOM"
  | "HSA";

export interface ParseDateOptions {
  /** Disambiguates `XX/YY/YYYY` or `XX-YY-YYYY` dates. `SEAIR` -> MDY; `EXIMNEXT`/`NPRA`/`BPOM`/`HSA`/`VOLZA` -> DMY. */
  hint?: DateFormatHint;
  /** Optional raw provider name (e.g. `SEAIR_CSV`, `EXIMNEXT_CSV`, `VOLZA_API`, `MY_NPRA`, `ID_BPOM`). */
  provider?: string;
  /** Earliest allowed year (inclusive, Jan 1). Defaults to `1990` (rejects `< 1990-01-01`). */
  minYear?: number;
  /** Maximum days into the future relative to `now`. Defaults to `7` (override e.g. `3650` for FDA expiry dates). */
  maxFutureDays?: number;
  /** Reference clock for deterministic testing. Defaults to `new Date()`. */
  now?: Date;
}

const MONTH_NAME_MAP: Readonly<Record<string, number>> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

function resolveOrderPreference(opts?: ParseDateOptions): "MDY" | "DMY" | "AUTO" {
  const hint = opts?.hint;
  if (hint === "MDY" || hint === "SEAIR") return "MDY";
  if (
    hint === "DMY" ||
    hint === "EXIMNEXT" ||
    hint === "NPRA" ||
    hint === "BPOM" ||
    hint === "HSA" ||
    hint === "VOLZA"
  ) {
    return "DMY";
  }

  const prov = (opts?.provider || "").trim().toUpperCase();
  if (prov) {
    if (prov.includes("SEAIR") || prov.includes("IMPORTYETI")) return "MDY";
    if (
      prov.includes("EXIMNEXT") ||
      prov.includes("NPRA") ||
      prov.includes("BPOM") ||
      prov.includes("HSA") ||
      prov.includes("VOLZA") ||
      prov.includes("BILLOFLADING")
    ) {
      return "DMY";
    }
  }

  return "AUTO";
}

function buildValidatedUtcDate(
  year: number,
  month: number,
  day: number,
  minYear: number,
  maxUtcMs: number
): Date | null {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return null;
  if (year < minYear || year > 9999) return null;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;

  const d = new Date(Date.UTC(year, month - 1, day));
  // Guard against JS silent calendar rollover (e.g. 2025-02-29 -> 2025-03-01)
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) {
    return null;
  }

  const minMs = Date.UTC(minYear, 0, 1);
  if (d.getTime() < minMs || d.getTime() > maxUtcMs) {
    return null;
  }

  return d;
}

/**
 * Strictly parses heterogeneous trade/FDA/web dates into a UTC midnight `Date` suitable for `@db.Date`.
 *
 * Supported formats:
 * - `YYYY-MM-DD`, `YYYY/MM/DD`, `YYYY.MM.DD`
 * - ISO-8601 timestamps (`YYYY-MM-DDTHH:mm:ssZ`, `YYYY-MM-DDTHH:mm:ss+07:00`, `YYYY-MM-DD HH:mm:ss`)
 * - `DD-MMM-YYYY`, `DD MMM YYYY`, `DD/MMM/YYYY` (Volza e.g. `29-Jan-2021`, `05-Dec-2025`)
 * - `MMM DD, YYYY` / `Month DD, YYYY` (e.g. `Dec 05, 2025`)
 * - `MM/DD/YYYY` (Seair with `hint: "MDY" | "SEAIR"` or unambiguous `day > 12`)
 * - `DD/MM/YYYY` and `DD-MM-YYYY` (EximNext / NPRA / BPOM / default international `DMY`)
 *
 * Rejects impossible calendar dates (`2025-02-29`, `2025-04-31`, `2025-13-01`),
 * dates before `minYear-01-01` (default `1990-01-01`), and dates beyond `now + maxFutureDays` (default `7` days).
 */
export function parseIsoDateStrict(
  raw: string | Date | null | undefined,
  opts?: ParseDateOptions
): Date | null {
  if (raw === null || raw === undefined) return null;

  const minYear = opts?.minYear ?? 1990;
  const maxFutureDays = opts?.maxFutureDays ?? 7;
  const refNow = opts?.now ?? new Date();
  const refUtcMidnightMs = Date.UTC(
    refNow.getUTCFullYear(),
    refNow.getUTCMonth(),
    refNow.getUTCDate()
  );
  const maxUtcMs = refUtcMidnightMs + maxFutureDays * 86_400_000;

  if (raw instanceof Date) {
    if (Number.isNaN(raw.getTime())) return null;
    return buildValidatedUtcDate(
      raw.getUTCFullYear(),
      raw.getUTCMonth() + 1,
      raw.getUTCDate(),
      minYear,
      maxUtcMs
    );
  }

  if (typeof raw !== "string") return null;
  const s = raw.trim();
  if (!s || s.length > 64) return null;

  // 1. ISO date or ISO timestamp: YYYY-MM-DD[T| HH:mm[:ss[.sss]][Z|±HH:MM]]
  const isoMatch =
    /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:(?:T|\s+)(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(Z|[+-]\d{2}:?\d{2})?)?$/i.exec(
      s
    );
  if (isoMatch) {
    const year = Number.parseInt(isoMatch[1], 10);
    const month = Number.parseInt(isoMatch[2], 10);
    const day = Number.parseInt(isoMatch[3], 10);

    // Validate calendar date strictly before considering time/offset
    const baseDate = buildValidatedUtcDate(year, month, day, minYear, Number.MAX_SAFE_INTEGER);
    if (!baseDate) return null;

    if (isoMatch[4] !== undefined) {
      const hh = Number.parseInt(isoMatch[4], 10);
      const mm = Number.parseInt(isoMatch[5], 10);
      const ss = isoMatch[6] !== undefined ? Number.parseInt(isoMatch[6], 10) : 0;
      if (hh > 23 || mm > 59 || ss > 59) return null;

      // If an explicit timezone offset is present, respect the UTC calendar date of the instant
      if (isoMatch[8]) {
        const parsedInstant = new Date(s.replace(" ", "T"));
        if (Number.isNaN(parsedInstant.getTime())) return null;
        return buildValidatedUtcDate(
          parsedInstant.getUTCFullYear(),
          parsedInstant.getUTCMonth() + 1,
          parsedInstant.getUTCDate(),
          minYear,
          maxUtcMs
        );
      }
    }

    return buildValidatedUtcDate(year, month, day, minYear, maxUtcMs);
  }

  // 2. Named month: DD-MMM-YYYY | DD MMM YYYY | DD/MMM/YYYY (Volza, HTTP headers, etc.)
  const dmyNamed = /^(\d{1,2})[\s/-]+([a-z]{3,9})[\s/,-]+(\d{4})$/i.exec(s);
  if (dmyNamed) {
    const day = Number.parseInt(dmyNamed[1], 10);
    const month = MONTH_NAME_MAP[dmyNamed[2].toLowerCase()];
    const year = Number.parseInt(dmyNamed[3], 10);
    if (!month) return null;
    return buildValidatedUtcDate(year, month, day, minYear, maxUtcMs);
  }

  // 3. Named month US style: MMM DD, YYYY | Month DD YYYY
  const mdyNamed = /^([a-z]{3,9})\s+(\d{1,2}),?\s+(\d{4})$/i.exec(s);
  if (mdyNamed) {
    const month = MONTH_NAME_MAP[mdyNamed[1].toLowerCase()];
    const day = Number.parseInt(mdyNamed[2], 10);
    const year = Number.parseInt(mdyNamed[3], 10);
    if (!month) return null;
    return buildValidatedUtcDate(year, month, day, minYear, maxUtcMs);
  }

  // 4. HTTP RFC-7231 Last-Modified format: "Tue, 05 Dec 2025 10:20:30 GMT"
  const httpDateMatch = /^[a-z]{3},\s+(\d{1,2})\s+([a-z]{3})\s+(\d{4})\s+\d{2}:\d{2}:\d{2}\s+gmt$/i.exec(
    s
  );
  if (httpDateMatch) {
    const day = Number.parseInt(httpDateMatch[1], 10);
    const month = MONTH_NAME_MAP[httpDateMatch[2].toLowerCase()];
    const year = Number.parseInt(httpDateMatch[3], 10);
    if (!month) return null;
    return buildValidatedUtcDate(year, month, day, minYear, maxUtcMs);
  }

  // 5. Numeric DD/MM/YYYY, MM/DD/YYYY, DD-MM-YYYY, MM-DD-YYYY, DD.MM.YYYY
  const numericFourYear = /^(\d{1,2})([-/.])(\d{1,2})\2(\d{4})$/.exec(s);
  if (numericFourYear) {
    const first = Number.parseInt(numericFourYear[1], 10);
    const second = Number.parseInt(numericFourYear[3], 10);
    const year = Number.parseInt(numericFourYear[4], 10);
    const pref = resolveOrderPreference(opts);

    if (pref === "MDY") {
      return buildValidatedUtcDate(year, first, second, minYear, maxUtcMs);
    }
    if (pref === "DMY") {
      return buildValidatedUtcDate(year, second, first, minYear, maxUtcMs);
    }

    // AUTO mode: disambiguate when one side > 12; default ambiguous international trade dates to DMY
    if (first > 12 && second <= 12) {
      return buildValidatedUtcDate(year, second, first, minYear, maxUtcMs);
    }
    if (second > 12 && first <= 12) {
      return buildValidatedUtcDate(year, first, second, minYear, maxUtcMs);
    }
    // Both <= 12: international ASEAN/trade convention DMY (e.g. "05-12-2025" -> 2025-12-05)
    return buildValidatedUtcDate(year, second, first, minYear, maxUtcMs);
  }

  return null;
}

/**
 * Formats a UTC `Date` as `YYYY-MM-DD`.
 */
export function formatIsoDateUtc(date: Date): string {
  const y = String(date.getUTCFullYear()).padStart(4, "0");
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function subtractUtcMonths(date: Date, months: number): Date {
  const totalMonths = date.getUTCFullYear() * 12 + date.getUTCMonth() - months;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonth = ((totalMonths % 12) + 12) % 12;
  const daysInTargetMonth = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
  const targetDay = Math.min(date.getUTCDate(), daysInTargetMonth);
  return new Date(Date.UTC(targetYear, targetMonth, targetDay));
}

/**
 * Returns `true` if `publishedDate` is strictly older than `maxAgeMonths` (default 24 months) relative to `now`.
 * Returns `false` if `publishedDate` is null/undefined/unparseable (missing date is handled separately by caller policy).
 */
export function isEvidenceStale(
  publishedDate: Date | string | null | undefined,
  now: Date = new Date(),
  maxAgeMonths = 24
): boolean {
  if (publishedDate === null || publishedDate === undefined) return false;

  const parsed =
    publishedDate instanceof Date
      ? parseIsoDateStrict(publishedDate, { now, maxFutureDays: 3650 })
      : parseIsoDateStrict(publishedDate, { now, maxFutureDays: 3650 });

  if (!parsed) return false;

  const refUtcMidnight = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
  );
  const cutoff = subtractUtcMonths(refUtcMidnight, maxAgeMonths);
  return parsed.getTime() < cutoff.getTime();
}
