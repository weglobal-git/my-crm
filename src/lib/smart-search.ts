/**
 * Shared Smart Search Engine for my-crm (Client + Server / Prisma).
 *
 * Strategy: Multi-Token AND Search + Punctuation/Unit Normalization +
 * Lightweight Typo Tolerance + Relevance Ranking (zero external dependencies).
 *
 * Examples:
 * - "carebeau 700"       -> matches "Carebeau Spa Lightening Salt (700g)"
 * - "700 carebeau"       -> matches "Carebeau Spa Lightening Salt (700g)" (order-independent)
 * - "carebeau coconut"   -> matches Product "Carebeau Body Salt Scrub" with formula "Coconut" (cross-field)
 * - "carebeau 700g"      -> matches "Carebeau Salt (700 g)" (unit-space tolerant)
 * - "34011150"           -> matches HS-Code "3401.11.50" (compact alphanumeric tolerant)
 * - "carebeu 700"        -> matches "Carebeau ... (700g)" (1-typo tolerance for >=5-letter alpha words)
 */

const SEPARATOR_REGEX = /[()[\]{},;|"'`~!?—–_]+/g;
const WHITESPACE_REGEX = /\s+/g;
// Keep ASCII alphanumeric and Thai characters (U+0E00–U+0E7F) for compact matching
const NON_COMPACT_REGEX = /[^a-z0-9\u0e00-\u0e7f]+/g;
const ALPHA_TYPO_TOKEN_REGEX = /^[a-z]{5,}$/;
const MAX_SEARCH_TOKENS = 8;

export interface PreparedSearchToken {
  raw: string;
  compact: string;
  allowTypo: boolean;
  maxEditDistance: number;
}

export interface PreparedSmartSearchQuery {
  raw: string;
  normalized: string;
  compact: string;
  tokens: PreparedSearchToken[];
}

export function normalizeSearchText(value?: string | null): string {
  if (!value) return "";
  return value
    .normalize("NFC")
    .toLowerCase()
    .replace(SEPARATOR_REGEX, " ")
    .replace(WHITESPACE_REGEX, " ")
    .trim();
}

export function toCompactSearchText(value?: string | null): string {
  if (!value) return "";
  return value
    .normalize("NFC")
    .toLowerCase()
    .replace(NON_COMPACT_REGEX, "");
}

/**
 * Splits a raw user query into normalized search tokens (max 8 tokens).
 */
export function tokenizeSearchQuery(query?: string | null): string[] {
  const normalized = normalizeSearchText(query);
  if (!normalized) return [];
  const rawTokens = normalized.split(" ").filter(Boolean);
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const token of rawTokens) {
    if (!seen.has(token)) {
      seen.add(token);
      unique.push(token);
      if (unique.length >= MAX_SEARCH_TOKENS) break;
    }
  }
  return unique;
}

/**
 * Pre-compiles a search query once per keystroke so scanning 500+ items stays sub-millisecond.
 */
export function prepareSmartSearchQuery(
  query?: string | null
): PreparedSmartSearchQuery {
  const raw = (query || "").trim();
  const normalized = normalizeSearchText(raw);
  const compact = toCompactSearchText(raw);
  const tokens: PreparedSearchToken[] = tokenizeSearchQuery(raw).map((token) => {
    const allowTypo = ALPHA_TYPO_TOKEN_REGEX.test(token);
    return {
      raw: token,
      compact: toCompactSearchText(token),
      allowTypo,
      maxEditDistance: token.length >= 8 ? 2 : 1,
    };
  });

  return { raw, normalized, compact, tokens };
}

function resolvePreparedQuery(
  query: string | PreparedSmartSearchQuery | null | undefined
): PreparedSmartSearchQuery {
  if (!query) {
    return { raw: "", normalized: "", compact: "", tokens: [] };
  }
  if (typeof query === "string") {
    return prepareSmartSearchQuery(query);
  }
  return query;
}

/**
 * Bounded Damerau-Levenshtein distance (supports transposition like "carebaeu" -> "carebeau").
 * Early-exits as soon as every cell in a row exceeds `maxDist`.
 */
function isWithinEditDistance(
  a: string,
  b: string,
  maxDist: number
): boolean {
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > maxDist) return false;
  if (a === b) return true;
  if (maxDist === 0) return false;

  // Fast 1-edit check without 2D matrix allocation (handles 95% of typo fallbacks)
  if (maxDist === 1) {
    if (la === lb) {
      let diffs = 0;
      let firstDiff = -1;
      for (let i = 0; i < la; i++) {
        if (a[i] !== b[i]) {
          diffs++;
          if (diffs === 1) {
            firstDiff = i;
          } else if (diffs === 2) {
            // Check adjacent transposition
            if (
              i === firstDiff + 1 &&
              a[firstDiff] === b[i] &&
              a[i] === b[firstDiff]
            ) {
              continue;
            }
            return false;
          } else {
            return false;
          }
        }
      }
      return diffs <= 2;
    }

    // Insertion / deletion of 1 character
    const shorter = la < lb ? a : b;
    const longer = la < lb ? b : a;
    let i = 0;
    let j = 0;
    let skipped = false;
    while (i < shorter.length && j < longer.length) {
      if (shorter[i] === longer[j]) {
        i++;
        j++;
      } else if (!skipped) {
        skipped = true;
        j++;
      } else {
        return false;
      }
    }
    return true;
  }

  // General bounded Damerau-Levenshtein for maxDist === 2
  const cols = lb + 1;
  let prevPrev = new Uint8Array(cols);
  let prev = new Uint8Array(cols);
  let curr = new Uint8Array(cols);
  for (let j = 0; j < cols; j++) prev[j] = j;

  for (let i = 1; i <= la; i++) {
    curr[0] = i;
    let rowMin = i;
    const ai = a.charCodeAt(i - 1);
    for (let j = 1; j <= lb; j++) {
      const bj = b.charCodeAt(j - 1);
      const cost = ai === bj ? 0 : 1;
      let val = Math.min(
        prev[j] + 1,
        curr[j - 1] + 1,
        prev[j - 1] + cost
      );
      if (
        i > 1 &&
        j > 1 &&
        ai === b.charCodeAt(j - 2) &&
        a.charCodeAt(i - 2) === bj
      ) {
        val = Math.min(val, prevPrev[j - 2] + 1);
      }
      curr[j] = val;
      if (val < rowMin) rowMin = val;
    }
    if (rowMin > maxDist) return false;
    const tmp = prevPrev;
    prevPrev = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[lb] <= maxDist;
}

function hasTypoWordMatch(
  normalizedHaystack: string,
  token: PreparedSearchToken
): boolean {
  if (!token.allowTypo || !normalizedHaystack) return false;
  const words = normalizedHaystack.split(/[\s/\-.]+/);
  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    if (word.length < 4) continue;
    // Also support prefix typo match (e.g. user typed "carebe" or "conditoner" against longer word)
    if (isWithinEditDistance(token.raw, word, token.maxEditDistance)) {
      return true;
    }
    if (
      word.length > token.raw.length + token.maxEditDistance &&
      isWithinEditDistance(
        token.raw,
        word.slice(0, token.raw.length),
        1
      )
    ) {
      return true;
    }
  }
  return false;
}

function isWordPrefixMatch(haystack: string, token: string): boolean {
  if (haystack.startsWith(token)) return true;
  return (
    haystack.includes(` ${token}`) ||
    haystack.includes(`-${token}`) ||
    haystack.includes(`/${token}`)
  );
}

/**
 * Returns true if EVERY token in `query` matches somewhere across `fields`
 * (cross-field, order-independent, punctuation/unit-space normalized, with safe typo fallback).
 */
export function matchesSmartSearch(
  fields: ReadonlyArray<string | null | undefined>,
  query: string | PreparedSmartSearchQuery | null | undefined
): boolean {
  const prepared = resolvePreparedQuery(query);
  if (prepared.tokens.length === 0) return true;

  let joinedRaw = "";
  for (let i = 0; i < fields.length; i++) {
    const f = fields[i];
    if (f) {
      joinedRaw = joinedRaw ? `${joinedRaw} ${f}` : f;
    }
  }
  if (!joinedRaw) return false;

  const normalizedHaystack = normalizeSearchText(joinedRaw);
  let compactHaystack: string | null = null;

  for (let i = 0; i < prepared.tokens.length; i++) {
    const token = prepared.tokens[i];
    if (normalizedHaystack.includes(token.raw)) {
      continue;
    }
    if (token.compact) {
      if (compactHaystack === null) {
        compactHaystack = toCompactSearchText(joinedRaw);
      }
      if (compactHaystack.includes(token.compact)) {
        continue;
      }
    }
    if (hasTypoWordMatch(normalizedHaystack, token)) {
      continue;
    }
    return false;
  }

  return true;
}

/**
 * Scores how well an item matches `query`. Returns `0` if any token does not match.
 * Higher scores indicate stronger matches (exact phrase / primary prefix > secondary > typo).
 */
export function scoreSmartSearch(
  primaryFields: ReadonlyArray<string | null | undefined>,
  secondaryFields: ReadonlyArray<string | null | undefined>,
  query: string | PreparedSmartSearchQuery | null | undefined
): number {
  const prepared = resolvePreparedQuery(query);
  if (prepared.tokens.length === 0) return 1;

  let primaryRaw = "";
  for (let i = 0; i < primaryFields.length; i++) {
    const f = primaryFields[i];
    if (f) primaryRaw = primaryRaw ? `${primaryRaw} ${f}` : f;
  }

  let secondaryRaw = "";
  for (let i = 0; i < secondaryFields.length; i++) {
    const f = secondaryFields[i];
    if (f) secondaryRaw = secondaryRaw ? `${secondaryRaw} ${f}` : f;
  }

  if (!primaryRaw && !secondaryRaw) return 0;

  const primaryNorm = normalizeSearchText(primaryRaw);
  const secondaryNorm = secondaryRaw ? normalizeSearchText(secondaryRaw) : "";
  let primaryCompact: string | null = null;
  let secondaryCompact: string | null = null;

  let score = 0;

  // Phrase-level bonus in primary fields
  if (primaryNorm) {
    if (primaryNorm === prepared.normalized) {
      score += 150;
    } else if (primaryNorm.startsWith(prepared.normalized)) {
      score += 80;
    } else if (primaryNorm.includes(prepared.normalized)) {
      score += 45;
    }
  }

  for (let i = 0; i < prepared.tokens.length; i++) {
    const token = prepared.tokens[i];

    // 1. Primary normalized exact / prefix match
    if (primaryNorm && primaryNorm.includes(token.raw)) {
      score += isWordPrefixMatch(primaryNorm, token.raw) ? 30 : 20;
      continue;
    }

    // 2. Primary compact match (e.g. "700g" vs "700 g", "34011150" vs "3401.11.50")
    if (primaryRaw && token.compact) {
      if (primaryCompact === null) primaryCompact = toCompactSearchText(primaryRaw);
      if (primaryCompact.includes(token.compact)) {
        score += 18;
        continue;
      }
    }

    // 3. Secondary normalized match (e.g. brand, category, formula, HS-code, country, owner)
    if (secondaryNorm && secondaryNorm.includes(token.raw)) {
      score += isWordPrefixMatch(secondaryNorm, token.raw) ? 14 : 10;
      continue;
    }

    // 4. Secondary compact match
    if (secondaryRaw && token.compact) {
      if (secondaryCompact === null) {
        secondaryCompact = toCompactSearchText(secondaryRaw);
      }
      if (secondaryCompact.includes(token.compact)) {
        score += 9;
        continue;
      }
    }

    // 5. Typo fallback (primary then secondary)
    if (primaryNorm && hasTypoWordMatch(primaryNorm, token)) {
      score += 5;
      continue;
    }
    if (secondaryNorm && hasTypoWordMatch(secondaryNorm, token)) {
      score += 3;
      continue;
    }

    return 0;
  }

  return Math.max(score, 1);
}

/**
 * Filters an array using Smart Search and optionally ranks results by relevance
 * while preserving original order for ties (or when `preserveOrder: true`).
 */
export function filterAndRankBySmartSearch<T>(
  items: readonly T[],
  query: string | null | undefined,
  getFields: (item: T) => {
    primary: ReadonlyArray<string | null | undefined>;
    secondary?: ReadonlyArray<string | null | undefined>;
  },
  options?: { limit?: number; preserveOrder?: boolean }
): T[] {
  const prepared = prepareSmartSearchQuery(query);
  if (prepared.tokens.length === 0) {
    return options?.limit ? items.slice(0, options.limit) : [...items];
  }

  const scored: Array<{ item: T; score: number; index: number }> = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const { primary, secondary = [] } = getFields(item);
    const s = scoreSmartSearch(primary, secondary, prepared);
    if (s > 0) {
      scored.push({ item, score: s, index: i });
    }
  }

  if (!options?.preserveOrder) {
    scored.sort((a, b) => b.score - a.score || a.index - b.index);
  }

  const result = scored.map((entry) => entry.item);
  return options?.limit ? result.slice(0, options.limit) : result;
}

/**
 * Server-side Prisma helper for Multi-Token AND search.
 * - Empty query   -> null
 * - 1 token       -> { OR: buildSingleTokenOr(token) } (preserves flat SQL & existing unit tests)
 * - 2+ tokens     -> { AND: tokens.map(token => ({ OR: buildSingleTokenOr(token) })) }
 */
export function buildPrismaTokenSearchWhere<TWhere>(
  rawQuery: string | null | undefined,
  buildSingleTokenOr: (token: string) => TWhere[]
): { OR: TWhere[] } | { AND: Array<{ OR: TWhere[] }> } | null {
  const trimmed = (rawQuery || "").trim();
  if (!trimmed) return null;

  const rawTokens = trimmed
    .replace(/[()[\]{},;]+/g, " ")
    .split(/\s+/)
    .filter(Boolean);

  const seen = new Set<string>();
  const tokens: string[] = [];
  for (const t of rawTokens) {
    const lower = t.toLowerCase();
    if (!seen.has(lower)) {
      seen.add(lower);
      tokens.push(t);
      if (tokens.length >= MAX_SEARCH_TOKENS) break;
    }
  }

  if (tokens.length === 0) return null;
  if (tokens.length === 1) {
    return { OR: buildSingleTokenOr(tokens[0]) };
  }
  return {
    AND: tokens.map((token) => ({ OR: buildSingleTokenOr(token) })),
  };
}
