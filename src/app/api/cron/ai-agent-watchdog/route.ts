import { NextResponse } from 'next/server';
import { isCalendarReminderCronAuthorized } from '@/lib/calendar/calendar-reminder-policy';
import { runSalesAiWatchdog } from '@/lib/ai-agent/watchdog';
import { recordCronHeartbeat } from '@/lib/cron/cron-health';
import { evaluateCronGate } from '@/lib/ai-agent/automation/automation-policy';
import { getAiAutomationPolicy } from '@/lib/ai-agent/automation/automation-config-server';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * Automated Sales AI Watchdog & Memory Consolidation Worker.
 * Designed to be triggered every 15–30 minutes via Vercel Pro Cron, n8n, or cron-job.org
 * using header: `Authorization: Bearer <CRON_SECRET>`.
 */
export async function GET(request: Request) {
  const startedAt = Date.now();
  const configuredSecret = process.env.CRON_SECRET;
  if (!isCalendarReminderCronAuthorized(request.headers.get('authorization'), configuredSecret)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const policy = await getAiAutomationPolicy();
    const gate = evaluateCronGate(policy, 'watchdog');
    if (!gate.allowed) {
      await recordCronHeartbeat('ai-agent-watchdog', {
        status: 'skipped',
        durationMs: Date.now() - startedAt,
        summary: `skipped=${gate.skipReason} mode=${policy.mode}`,
      });
      return NextResponse.json({
        success: true,
        skipped: gate.skipReason,
        mode: policy.mode,
      });
    }

    const url = new URL(request.url);
    const limitParam = Number(url.searchParams.get('limit'));
    const maxPlansPerRun =
      Number.isFinite(limitParam) && limitParam > 0
        ? Math.min(policy.maxPlansPerRun, Math.floor(limitParam))
        : policy.maxPlansPerRun;

    const result = await runSalesAiWatchdog({ maxPlansPerRun });
    console.info('[AI-AGENT-WATCHDOG-CRON] Completed', result);
    await recordCronHeartbeat('ai-agent-watchdog', {
      status: result.outsideCompanyWorkingHours ? 'skipped' : 'ok',
      durationMs: Date.now() - startedAt,
      summary: result.outsideCompanyWorkingHours
        ? 'outside_working_hours'
        : `scanned=${result.scannedDeals} eligible=${result.eligibleDeals} plans=${result.generatedPlans}`,
    });
    return NextResponse.json({ success: true, mode: policy.mode, ...result });
  } catch (error) {
    console.error('[AI-AGENT-WATCHDOG-CRON] Failed:', error);
    await recordCronHeartbeat('ai-agent-watchdog', {
      status: 'error',
      durationMs: Date.now() - startedAt,
      error: error instanceof Error ? error.message : 'Internal Server Error',
    });
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
}
