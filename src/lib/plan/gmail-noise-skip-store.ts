import "server-only";

import prisma from "@/lib/prisma";
import {
  mergeSkippedGmailNoiseIds,
  parseSkippedGmailNoiseIds,
} from "./core/gmail-noise-skip";

const CONFIG_ID = "export_gmail_skipped_noise_ids";

/**
 * Loads Gmail message IDs previously classified as OUT_OF_OFFICE_NOISE by the
 * Export Gmail Watchdog so the 15-min cron never re-triages the same OOO email.
 */
export async function loadSkippedGmailNoiseIds(): Promise<Set<string>> {
  try {
    const row = await prisma.systemConfig.findUnique({
      where: { id: CONFIG_ID },
      select: { googleRefreshToken: true },
    });
    return new Set(parseSkippedGmailNoiseIds(row?.googleRefreshToken));
  } catch {
    return new Set();
  }
}

/**
 * Persists newly skipped OOO/noise Gmail message IDs into a bounded rolling list (500 IDs).
 */
export async function rememberSkippedGmailNoiseIds(newIds: string[]): Promise<void> {
  const cleanIncoming = newIds.map((id) => id.trim()).filter(Boolean);
  if (cleanIncoming.length === 0) return;
  try {
    const row = await prisma.systemConfig.findUnique({
      where: { id: CONFIG_ID },
      select: { googleRefreshToken: true },
    });
    const existing = parseSkippedGmailNoiseIds(row?.googleRefreshToken);
    const merged = mergeSkippedGmailNoiseIds(existing, cleanIncoming);
    const payload = JSON.stringify({ ids: merged, updatedAt: new Date().toISOString() });
    await prisma.systemConfig.upsert({
      where: { id: CONFIG_ID },
      create: { id: CONFIG_ID, googleRefreshToken: payload },
      update: { googleRefreshToken: payload },
    });
  } catch (err) {
    console.warn(
      "[GMAIL-NOISE-SKIP] Failed to persist skipped OOO IDs:",
      err instanceof Error ? err.message : err
    );
  }
}
