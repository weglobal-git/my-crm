export const MAX_STORED_SKIPPED_GMAIL_NOISE_IDS = 500;

export function parseSkippedGmailNoiseIds(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as { ids?: unknown };
    if (!Array.isArray(parsed?.ids)) return [];
    return parsed.ids.filter(
      (id): id is string => typeof id === "string" && id.trim().length > 0
    );
  } catch {
    return [];
  }
}

export function mergeSkippedGmailNoiseIds(existing: string[], incoming: string[]): string[] {
  const seen = new Set<string>();
  const ordered: string[] = [];
  for (const id of [...existing, ...incoming]) {
    const clean = id.trim();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    ordered.push(clean);
  }
  return ordered.length > MAX_STORED_SKIPPED_GMAIL_NOISE_IDS
    ? ordered.slice(ordered.length - MAX_STORED_SKIPPED_GMAIL_NOISE_IDS)
    : ordered;
}
