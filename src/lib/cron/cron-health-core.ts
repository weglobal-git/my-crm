export type CronSchedulerKind = "vercel" | "external" | "vercel+external";

export interface CronJobDefinition {
  id: CronJobId;
  label: string;
  path: string;
  scheduler: CronSchedulerKind;
  /** Maximum expected interval between runs before the job is flagged STALE. */
  expectedMaxAgeMinutes: number;
}

export const CRON_JOBS_REGISTRY = [
  {
    id: "archive",
    label: "Cold Storage Archive & Chat Retention",
    path: "/api/cron/archive",
    scheduler: "vercel",
    expectedMaxAgeMinutes: 26 * 60, // Daily (0 0 * * *) + 2h grace
  },
  {
    id: "export-moc-sync",
    label: "Export MOC Trade Stats Sync",
    path: "/api/cron/export-moc-sync",
    scheduler: "vercel",
    expectedMaxAgeMinutes: 33 * 24 * 60, // Monthly (22nd) + 2d grace
  },
  {
    id: "export-market-radar",
    label: "Export Market Radar Scan",
    path: "/api/cron/export-market-radar",
    scheduler: "vercel",
    expectedMaxAgeMinutes: 8 * 24 * 60, // Weekly (Mon) + 1d grace
  },
  {
    id: "export-gmail-watchdog",
    label: "Export Gmail Watchdog & Inbound Triage",
    path: "/api/cron/export-gmail-watchdog",
    scheduler: "vercel+external",
    expectedMaxAgeMinutes: 26 * 60, // Daily Vercel floor (or 15m external)
  },
  {
    id: "ai-agent-batch",
    label: "AI Agent Channel Batch Processor",
    path: "/api/cron/ai-agent-batch",
    scheduler: "external",
    expectedMaxAgeMinutes: 60,
  },
  {
    id: "ai-agent-watchdog",
    label: "Sales AI Watchdog & Memory Consolidator",
    path: "/api/cron/ai-agent-watchdog",
    scheduler: "external",
    expectedMaxAgeMinutes: 60,
  },
  {
    id: "calendar-reminders",
    label: "Calendar Reminder Worker",
    path: "/api/cron/calendar-reminders",
    scheduler: "external",
    expectedMaxAgeMinutes: 30,
  },
  {
    id: "sale-ready-sla",
    label: "Sale Ready 15m SLA Auto-Ack",
    path: "/api/cron/sale-ready-sla",
    scheduler: "external",
    expectedMaxAgeMinutes: 15,
  },
] as const;

export type CronJobId = (typeof CRON_JOBS_REGISTRY)[number]["id"];

export type CronHeartbeatStatus = "ok" | "skipped" | "error";

export interface StoredCronHeartbeat {
  lastRunAt: string;
  lastSuccessAt: string | null;
  status: CronHeartbeatStatus;
  durationMs: number;
  summary: string | null;
  error: string | null;
}

export type StoredCronHealthMap = Partial<Record<CronJobId, StoredCronHeartbeat>>;

export type EvaluatedCronHealthState = "HEALTHY" | "STALE" | "ERROR" | "NEVER_RUN";

export interface EvaluatedCronJobHealth {
  id: CronJobId;
  label: string;
  path: string;
  scheduler: CronSchedulerKind;
  expectedMaxAgeMinutes: number;
  health: EvaluatedCronHealthState;
  lastRunAt: string | null;
  lastSuccessAt: string | null;
  lastStatus: CronHeartbeatStatus | null;
  durationMs: number | null;
  ageMinutes: number | null;
  overdueByMinutes: number | null;
  summary: string | null;
  error: string | null;
}

export interface CronHealthSnapshot {
  checkedAt: string;
  healthyCount: number;
  staleCount: number;
  errorCount: number;
  neverRunCount: number;
  jobs: EvaluatedCronJobHealth[];
}

const VALID_JOB_IDS = new Set<string>(CRON_JOBS_REGISTRY.map((j) => j.id));

export function parseCronHealthRegistry(raw?: string | null): StoredCronHealthMap {
  if (!raw || typeof raw !== "string") return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const result: StoredCronHealthMap = {};
    for (const [key, val] of Object.entries(parsed as Record<string, unknown>)) {
      if (!VALID_JOB_IDS.has(key) || !val || typeof val !== "object" || Array.isArray(val)) {
        continue;
      }
      const rec = val as Record<string, unknown>;
      const status =
        rec.status === "ok" || rec.status === "skipped" || rec.status === "error"
          ? rec.status
          : null;
      const lastRunAt = typeof rec.lastRunAt === "string" ? rec.lastRunAt : null;
      if (!status || !lastRunAt) continue;

      result[key as CronJobId] = {
        lastRunAt,
        lastSuccessAt: typeof rec.lastSuccessAt === "string" ? rec.lastSuccessAt : null,
        status,
        durationMs: typeof rec.durationMs === "number" && Number.isFinite(rec.durationMs)
          ? Math.max(0, Math.round(rec.durationMs))
          : 0,
        summary: typeof rec.summary === "string" ? rec.summary.slice(0, 240) : null,
        error: typeof rec.error === "string" ? rec.error.slice(0, 300) : null,
      };
    }
    return result;
  } catch {
    return {};
  }
}

export function upsertCronHeartbeatEntry(
  current: StoredCronHealthMap,
  jobId: CronJobId,
  input: {
    status: CronHeartbeatStatus;
    durationMs: number;
    summary?: string | null;
    error?: string | null;
    now?: Date;
  }
): StoredCronHealthMap {
  const nowIso = (input.now ?? new Date()).toISOString();
  const prev = current[jobId];
  const nextEntry: StoredCronHeartbeat = {
    lastRunAt: nowIso,
    lastSuccessAt:
      input.status === "error" ? (prev?.lastSuccessAt ?? null) : nowIso,
    status: input.status,
    durationMs: Math.max(0, Math.round(input.durationMs)),
    summary: input.summary ? input.summary.trim().slice(0, 240) : null,
    error: input.error ? input.error.trim().slice(0, 300) : null,
  };
  return {
    ...current,
    [jobId]: nextEntry,
  };
}

export function evaluateCronHealthSnapshot(
  registry: StoredCronHealthMap,
  now: Date = new Date()
): CronHealthSnapshot {
  const nowMs = now.getTime();
  let healthyCount = 0;
  let staleCount = 0;
  let errorCount = 0;
  let neverRunCount = 0;

  const jobs: EvaluatedCronJobHealth[] = CRON_JOBS_REGISTRY.map((def) => {
    const entry = registry[def.id];
    if (!entry) {
      neverRunCount += 1;
      return {
        ...def,
        health: "NEVER_RUN",
        lastRunAt: null,
        lastSuccessAt: null,
        lastStatus: null,
        durationMs: null,
        ageMinutes: null,
        overdueByMinutes: null,
        summary: null,
        error: null,
      };
    }

    const lastRunMs = new Date(entry.lastRunAt).getTime();
    const ageMinutes = Number.isFinite(lastRunMs)
      ? Math.max(0, Math.round((nowMs - lastRunMs) / 60_000))
      : null;

    let health: EvaluatedCronHealthState;
    let overdueByMinutes: number | null = null;

    if (entry.status === "error") {
      health = "ERROR";
      errorCount += 1;
    } else if (ageMinutes !== null && ageMinutes > def.expectedMaxAgeMinutes) {
      health = "STALE";
      overdueByMinutes = ageMinutes - def.expectedMaxAgeMinutes;
      staleCount += 1;
    } else {
      health = "HEALTHY";
      healthyCount += 1;
    }

    return {
      ...def,
      health,
      lastRunAt: entry.lastRunAt,
      lastSuccessAt: entry.lastSuccessAt,
      lastStatus: entry.status,
      durationMs: entry.durationMs,
      ageMinutes,
      overdueByMinutes,
      summary: entry.summary,
      error: entry.error,
    };
  });

  return {
    checkedAt: now.toISOString(),
    healthyCount,
    staleCount,
    errorCount,
    neverRunCount,
    jobs,
  };
}
