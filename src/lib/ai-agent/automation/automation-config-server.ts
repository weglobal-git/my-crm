import 'server-only';

import prisma from '@/lib/prisma';
import { getCronHealthSnapshot } from '@/lib/cron/cron-health';
import { getGmailConnectionStatus } from '@/lib/plan/gmail-client';
import {
  AI_AUTOMATION_POLICY_CONFIG_ID,
  parseAiAutomationPolicyConfig,
  serializeAiAutomationPolicyConfig,
  type AiAutomationMode,
  type AiAutomationPolicyConfig,
} from './automation-policy';
import type { CronHealthSnapshot } from '@/lib/cron/cron-health-core';

interface AiAutomationTelemetry {
  openDealsTotal: number;
  aiEnabledOpenDeals: number;
  pendingTrackedMessages: number;
  pendingUnpinnedMessages: number;
  totalPlans: number;
  pendingPlans: number;
  approvedPlans: number;
  cancelledPlans: number;
  activeLearningRules: number;
  gmailConnected: boolean;
  gmailEmail: string | null;
}

export interface AiAutomationAdminOverview {
  policy: AiAutomationPolicyConfig;
  cronHealth: CronHealthSnapshot;
  telemetry: AiAutomationTelemetry;
}

/**
 * Reads the active AI Automation Policy (Kill-Switch / Shadow Mode / Tier 1 Safe Auto)
 * from `SystemConfig` without requiring any Prisma schema migration.
 */
export async function getAiAutomationPolicy(): Promise<AiAutomationPolicyConfig> {
  try {
    const row = await prisma.systemConfig.findUnique({
      where: { id: AI_AUTOMATION_POLICY_CONFIG_ID },
      select: { googleRefreshToken: true },
    });
    return parseAiAutomationPolicyConfig(row?.googleRefreshToken);
  } catch (err) {
    console.warn(
      '[AI-AUTOMATION-POLICY] Failed to read config, defaulting to SHADOW:',
      err instanceof Error ? err.message : err
    );
    return parseAiAutomationPolicyConfig(null);
  }
}

export async function updateAiAutomationPolicy(params: {
  actorName: string;
  mode?: AiAutomationMode;
  enabledCronBatch?: boolean;
  enabledCronWatchdog?: boolean;
  maxPlansPerRun?: number;
  minConfidenceForPlan?: number;
  minConfidenceForAutoLog?: number;
}): Promise<AiAutomationPolicyConfig> {
  const current = await getAiAutomationPolicy();
  const nowIso = new Date().toISOString();
  const nextMode = params.mode ?? current.mode;

  const next: AiAutomationPolicyConfig = {
    ...current,
    mode: nextMode,
    enabledCronBatch: params.enabledCronBatch ?? current.enabledCronBatch,
    enabledCronWatchdog: params.enabledCronWatchdog ?? current.enabledCronWatchdog,
    maxPlansPerRun:
      params.maxPlansPerRun !== undefined
        ? Math.max(1, Math.min(15, Math.round(params.maxPlansPerRun)))
        : current.maxPlansPerRun,
    minConfidenceForPlan:
      params.minConfidenceForPlan !== undefined
        ? Math.max(0.1, Math.min(0.95, params.minConfidenceForPlan))
        : current.minConfidenceForPlan,
    minConfidenceForAutoLog:
      params.minConfidenceForAutoLog !== undefined
        ? Math.max(0.6, Math.min(0.99, params.minConfidenceForAutoLog))
        : current.minConfidenceForAutoLog,
    shadowStartedAt:
      nextMode === 'SHADOW' && !current.shadowStartedAt ? nowIso : current.shadowStartedAt,
    updatedAt: nowIso,
    updatedByName: params.actorName || 'Admin',
  };

  const serialized = serializeAiAutomationPolicyConfig(next);
  await prisma.systemConfig.upsert({
    where: { id: AI_AUTOMATION_POLICY_CONFIG_ID },
    create: { id: AI_AUTOMATION_POLICY_CONFIG_ID, googleRefreshToken: serialized },
    update: { googleRefreshToken: serialized },
  });

  return next;
}

/**
 * Loads full Admin overview for the AI Automation & Cron Health control panel
 * in a single parallel batch.
 */
export async function getAiAutomationAdminOverview(): Promise<AiAutomationAdminOverview> {
  const [
    policy,
    cronHealth,
    gmailStatus,
    openDealsTotal,
    aiEnabledOpenDeals,
    pendingTrackedMessages,
    pendingTotalMessages,
    planStatusCounts,
    activeLearningRules,
  ] = await Promise.all([
    getAiAutomationPolicy(),
    getCronHealthSnapshot(),
    getGmailConnectionStatus().catch(() => ({ connected: false, emailAddress: null })),
    prisma.opportunity.count({ where: { status: 'OPEN' } }),
    prisma.opportunity.count({ where: { status: 'OPEN', aiEnabled: true } }),
    prisma.externalMessage.count({
      where: {
        batchStatus: 'PENDING',
        thread: {
          status: 'ACTIVE',
          pinnedOpportunity: { status: 'OPEN', aiEnabled: true },
        },
      },
    }),
    prisma.externalMessage.count({ where: { batchStatus: 'PENDING' } }),
    prisma.agentActionPlan.groupBy({
      by: ['status'],
      _count: { id: true },
    }),
    prisma.agentLearningRule.count({ where: { status: 'ACTIVE' } }),
  ]);

  const countByStatus = new Map(planStatusCounts.map((r) => [r.status, r._count.id]));
  const totalPlans = planStatusCounts.reduce((acc, r) => acc + r._count.id, 0);

  return {
    policy,
    cronHealth,
    telemetry: {
      openDealsTotal,
      aiEnabledOpenDeals,
      pendingTrackedMessages,
      pendingUnpinnedMessages: Math.max(0, pendingTotalMessages - pendingTrackedMessages),
      totalPlans,
      pendingPlans: countByStatus.get('PENDING') ?? 0,
      approvedPlans:
        (countByStatus.get('APPROVED') ?? 0) + (countByStatus.get('PARTIALLY_APPROVED') ?? 0),
      cancelledPlans: countByStatus.get('CANCELLED') ?? 0,
      activeLearningRules,
      gmailConnected: Boolean(gmailStatus.connected),
      gmailEmail: gmailStatus.emailAddress ?? null,
    },
  };
}
