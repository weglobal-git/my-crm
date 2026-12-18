import "server-only";

import prisma from "@/lib/prisma";
import {
  evaluateCronHealthSnapshot,
  parseCronHealthRegistry,
  upsertCronHeartbeatEntry,
  type CronHealthSnapshot,
  type CronHeartbeatStatus,
  type CronJobId,
} from "./cron-health-core";

export const CRON_HEALTH_CONFIG_ID = "cron_health_registry";

/**
 * Best-effort cron heartbeat recorder persisted in SystemConfig (zero schema migrations).
 * Never throws so telemetry failure cannot break a scheduled worker.
 */
export async function recordCronHeartbeat(
  jobId: CronJobId,
  input: {
    status: CronHeartbeatStatus;
    durationMs: number;
    summary?: string | null;
    error?: string | null;
  }
): Promise<void> {
  try {
    const row = await prisma.systemConfig.findUnique({
      where: { id: CRON_HEALTH_CONFIG_ID },
      select: { googleRefreshToken: true },
    });
    const current = parseCronHealthRegistry(row?.googleRefreshToken);
    const next = upsertCronHeartbeatEntry(current, jobId, input);
    const serialized = JSON.stringify(next);
    await prisma.systemConfig.upsert({
      where: { id: CRON_HEALTH_CONFIG_ID },
      create: { id: CRON_HEALTH_CONFIG_ID, googleRefreshToken: serialized },
      update: { googleRefreshToken: serialized },
    });
  } catch (err) {
    console.warn(
      `[CRON-HEALTH] Failed to record heartbeat for ${jobId}:`,
      err instanceof Error ? err.message : err
    );
  }
}

export async function getCronHealthSnapshot(): Promise<CronHealthSnapshot> {
  const row = await prisma.systemConfig.findUnique({
    where: { id: CRON_HEALTH_CONFIG_ID },
    select: { googleRefreshToken: true },
  });
  const registry = parseCronHealthRegistry(row?.googleRefreshToken);
  return evaluateCronHealthSnapshot(registry);
}
