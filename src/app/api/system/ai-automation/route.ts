import { NextResponse } from 'next/server';
import { getCachedServerSession } from '@/lib/auth';
import {
  getAiAutomationAdminOverview,
  updateAiAutomationPolicy,
} from '@/lib/ai-agent/automation/automation-config-server';
import {
  evaluateCronGate,
  type AiAutomationMode,
} from '@/lib/ai-agent/automation/automation-policy';
import { processPendingChannelBatches } from '@/lib/ai-agent/line-ingestion';
import { runSalesAiWatchdog } from '@/lib/ai-agent/watchdog';
import { recordCronHeartbeat } from '@/lib/cron/cron-health';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

async function requireAdminSession() {
  const session = await getCachedServerSession();
  if (!session?.user) {
    return { error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) };
  }
  if (session.user.role !== 'ADMIN') {
    return { error: NextResponse.json({ error: 'Forbidden: Admins only' }, { status: 403 }) };
  }
  return { user: session.user };
}

export async function GET() {
  const auth = await requireAdminSession();
  if (auth.error) return auth.error;

  try {
    const overview = await getAiAutomationAdminOverview();
    return NextResponse.json({ success: true, ...overview });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Failed to load AI automation overview';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  const auth = await requireAdminSession();
  if (auth.error) return auth.error;

  try {
    const body = (await request.json()) as Record<string, unknown>;
    const mode: AiAutomationMode | undefined =
      body.mode === 'PAUSED' || body.mode === 'SHADOW' || body.mode === 'TIER1_SAFE_AUTO'
        ? body.mode
        : undefined;

    await updateAiAutomationPolicy({
      actorName: auth.user.name || auth.user.email || 'Admin',
      mode,
      enabledCronBatch:
        typeof body.enabledCronBatch === 'boolean' ? body.enabledCronBatch : undefined,
      enabledCronWatchdog:
        typeof body.enabledCronWatchdog === 'boolean' ? body.enabledCronWatchdog : undefined,
      maxPlansPerRun:
        typeof body.maxPlansPerRun === 'number' ? body.maxPlansPerRun : undefined,
    });

    const overview = await getAiAutomationAdminOverview();
    return NextResponse.json({ success: true, ...overview });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Failed to update AI automation policy';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const auth = await requireAdminSession();
  if (auth.error) return auth.error;

  const startedAt = Date.now();
  try {
    const body = (await request.json()) as { action?: string };
    const action = body.action;
    if (action !== 'run_batch' && action !== 'run_watchdog') {
      return NextResponse.json({ error: 'Invalid action' }, { status: 400 });
    }

    const overviewBefore = await getAiAutomationAdminOverview();
    const policy = overviewBefore.policy;
    const gate = evaluateCronGate(policy, action === 'run_batch' ? 'batch' : 'watchdog');

    if (!gate.allowed) {
      await recordCronHeartbeat(action === 'run_batch' ? 'ai-agent-batch' : 'ai-agent-watchdog', {
        status: 'skipped',
        durationMs: Date.now() - startedAt,
        summary: `manual_test skipped=${gate.skipReason} mode=${policy.mode}`,
      });
      const overview = await getAiAutomationAdminOverview();
      return NextResponse.json({
        success: true,
        skipped: gate.skipReason,
        message: `Blocked by policy (${gate.skipReason}). Switch out of PAUSED mode first.`,
        overview,
      });
    }

    if (action === 'run_batch') {
      const result = await processPendingChannelBatches();
      await recordCronHeartbeat('ai-agent-batch', {
        status: 'ok',
        durationMs: Date.now() - startedAt,
        summary: `mode=${policy.mode} threads=${result.threadsScanned} plans=${result.plansCreated} messages=${result.messagesProcessed}`,
      });
      const overview = await getAiAutomationAdminOverview();
      return NextResponse.json({
        success: true,
        result,
        message: `Batch scanned ${result.threadsScanned} thread(s), created ${result.plansCreated} plan(s), processed ${result.messagesProcessed} msg(s).`,
        overview,
      });
    }

    const result = await runSalesAiWatchdog({ maxPlansPerRun: policy.maxPlansPerRun });
    await recordCronHeartbeat('ai-agent-watchdog', {
      status: result.outsideCompanyWorkingHours ? 'skipped' : 'ok',
      durationMs: Date.now() - startedAt,
      summary: result.outsideCompanyWorkingHours
        ? 'outside_working_hours'
        : `scanned=${result.scannedDeals} eligible=${result.eligibleDeals} plans=${result.generatedPlans}`,
    });
    const overview = await getAiAutomationAdminOverview();
    return NextResponse.json({
      success: true,
      result,
      message: result.outsideCompanyWorkingHours
        ? 'Skipped: outside company working hours (08:00–17:00 BKK / holiday).'
        : `Watchdog scanned ${result.scannedDeals} AI deal(s), ${result.eligibleDeals} eligible, generated ${result.generatedPlans} plan(s).`,
      overview,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Manual cron test failed';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
