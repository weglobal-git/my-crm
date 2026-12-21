/**
 * Client-side Temporary AI Mode Session Store (Zero DB Writes / Zero DB Bloat).
 *
 * Preserves per-entity, per-channel AI Mode conversations across drawer close,
 * switching between deal/radar cards, and in-tab navigation using:
 *   1. Fast in-memory Map (survives all SPA route & drawer switches)
 *   2. Bounded `window.sessionStorage` mirror (survives tab reload, auto-clears on tab close)
 *
 * Strict bounds prevent storage bloat:
 *   - Max 20 most recently accessed entities (LRU eviction)
 *   - Max 24 turns per channel scope
 *   - 12-hour TTL expiry
 */

const SESSION_STORAGE_KEY = 'sb_crm_ai_mode_sessions_v1';
const MAX_STORED_ENTITIES = 20;
const MAX_TURNS_PER_SCOPE = 24;
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;

export type AiModeSessionNamespace = 'deal' | 'radar';

interface StoredSessionEntry {
  key: string;
  updatedAt: number;
  turnsByScope: Record<string, unknown[]>;
}

const memoryStore = new Map<string, StoredSessionEntry>();
let hydratedFromStorage = false;

function buildKey(namespace: AiModeSessionNamespace, entityId: string): string {
  return `${namespace}:${entityId}`;
}

function pruneAndCapEntries(
  entries: StoredSessionEntry[],
  nowMs: number = Date.now()
): StoredSessionEntry[] {
  return entries
    .filter(
      (entry) =>
        entry &&
        typeof entry.key === 'string' &&
        typeof entry.updatedAt === 'number' &&
        nowMs - entry.updatedAt <= SESSION_TTL_MS &&
        entry.turnsByScope &&
        Object.values(entry.turnsByScope).some(
          (list) => Array.isArray(list) && list.length > 0
        )
    )
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, MAX_STORED_ENTITIES)
    .map((entry) => {
      const trimmed: Record<string, unknown[]> = {};
      for (const [scope, turns] of Object.entries(entry.turnsByScope)) {
        if (Array.isArray(turns) && turns.length > 0) {
          trimmed[scope] = turns.slice(-MAX_TURNS_PER_SCOPE);
        }
      }
      return {
        key: entry.key,
        updatedAt: entry.updatedAt,
        turnsByScope: trimmed,
      };
    });
}

function hydrateOnce(nowMs: number = Date.now()): void {
  if (hydratedFromStorage || typeof window === 'undefined') return;
  hydratedFromStorage = true;
  try {
    const raw = window.sessionStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return;
    const clean = pruneAndCapEntries(parsed as StoredSessionEntry[], nowMs);
    for (const entry of clean) {
      memoryStore.set(entry.key, entry);
    }
  } catch {
    // Ignore storage parse / privacy mode errors
  }
}

function persistToSessionStorage(nowMs: number = Date.now()): void {
  const clean = pruneAndCapEntries(Array.from(memoryStore.values()), nowMs);
  memoryStore.clear();
  for (const entry of clean) {
    memoryStore.set(entry.key, entry);
  }
  if (typeof window === 'undefined') return;
  try {
    if (clean.length === 0) {
      window.sessionStorage.removeItem(SESSION_STORAGE_KEY);
      return;
    }
    window.sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(clean));
  } catch {
    // Quota exceeded: drop oldest half and retry once, otherwise stay memory-only
    try {
      const smaller = clean.slice(0, Math.max(1, Math.floor(clean.length / 2)));
      window.sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(smaller));
    } catch {
      // Stay in memoryStore cleanly
    }
  }
}

export function readAiModeSessionTurns<T>(
  namespace: AiModeSessionNamespace,
  entityId: string | null | undefined,
  nowMs: number = Date.now()
): Partial<Record<string, T[]>> {
  if (!entityId) return {};
  hydrateOnce(nowMs);
  const key = buildKey(namespace, entityId);
  const entry = memoryStore.get(key);
  if (!entry) return {};
  if (nowMs - entry.updatedAt > SESSION_TTL_MS) {
    memoryStore.delete(key);
    persistToSessionStorage(nowMs);
    return {};
  }
  const result: Partial<Record<string, T[]>> = {};
  for (const [scope, list] of Object.entries(entry.turnsByScope)) {
    if (Array.isArray(list) && list.length > 0) {
      result[scope] = list as T[];
    }
  }
  return result;
}

export function writeAiModeSessionTurns<T>(
  namespace: AiModeSessionNamespace,
  entityId: string | null | undefined,
  turnsByScope: Partial<Record<string, T[]>>,
  nowMs: number = Date.now()
): void {
  if (!entityId) return;
  hydrateOnce(nowMs);
  const key = buildKey(namespace, entityId);

  const nonEmpty: Record<string, unknown[]> = {};
  for (const [scope, list] of Object.entries(turnsByScope)) {
    if (Array.isArray(list) && list.length > 0) {
      nonEmpty[scope] = list.slice(-MAX_TURNS_PER_SCOPE);
    }
  }

  if (Object.keys(nonEmpty).length === 0) {
    memoryStore.delete(key);
  } else {
    memoryStore.set(key, {
      key,
      updatedAt: nowMs,
      turnsByScope: nonEmpty,
    });
  }

  persistToSessionStorage(nowMs);
}

/** Test-only helper to reset module state cleanly between unit tests */
export function resetAiModeSessionStoreForTest(): void {
  memoryStore.clear();
  hydratedFromStorage = false;
}
