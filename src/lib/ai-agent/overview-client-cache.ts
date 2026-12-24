import type { AiOverviewScope, DealAiOverviewDTO } from "./types";

const STORAGE_KEY = "sb_crm_ai_overview_cache_v3";
const MAX_ENTRIES = 60;

interface StoredOverviewEntry {
  overview: DealAiOverviewDTO;
  savedAt: number;
}

const memoryCache = new Map<string, StoredOverviewEntry>();
let hydratedFromStorage = false;

function makeKey(dealId: string, scope: AiOverviewScope): string {
  return `${dealId}:${scope}`;
}

function hydrateMemoryIfNeeded(): void {
  if (hydratedFromStorage || typeof window === "undefined") return;
  hydratedFromStorage = true;
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Record<string, StoredOverviewEntry>;
    if (!parsed || typeof parsed !== "object") return;
    for (const [k, entry] of Object.entries(parsed)) {
      if (entry && entry.overview && typeof entry.savedAt === "number") {
        memoryCache.set(k, entry);
      }
    }
  } catch {
    // Ignore storage parse or access errors
  }
}

function flushToSessionStorage(): void {
  if (typeof window === "undefined") return;
  try {
    // Keep only the newest MAX_ENTRIES entries
    if (memoryCache.size > MAX_ENTRIES) {
      const sorted = Array.from(memoryCache.entries()).sort(
        (a, b) => b[1].savedAt - a[1].savedAt
      );
      memoryCache.clear();
      for (const [k, v] of sorted.slice(0, MAX_ENTRIES)) {
        memoryCache.set(k, v);
      }
    }
    const obj: Record<string, StoredOverviewEntry> = {};
    for (const [k, v] of memoryCache.entries()) {
      obj[k] = v;
    }
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(obj));
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

/**
 * Synchronous 0ms lookup for a previously loaded scoped AI Overview.
 * Used as SWR `fallbackData` so opening a deal drawer paints instantly without a skeleton flash.
 */
export function readCachedDealOverview(
  dealId: string | null | undefined,
  scope: AiOverviewScope
): DealAiOverviewDTO | null {
  if (!dealId) return null;
  hydrateMemoryIfNeeded();
  const entry = memoryCache.get(makeKey(dealId, scope));
  return entry?.overview ?? null;
}

/**
 * Persists a freshly fetched AI Overview into memory + sessionStorage for instant reopens.
 */
export function writeCachedDealOverview(
  dealId: string,
  scope: AiOverviewScope,
  overview: DealAiOverviewDTO | null | undefined
): void {
  if (!dealId || !overview) return;
  hydrateMemoryIfNeeded();
  memoryCache.set(makeKey(dealId, scope), {
    overview: { ...overview, scope },
    savedAt: Date.now(),
  });
  flushToSessionStorage();
}
