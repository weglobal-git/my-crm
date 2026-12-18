import { NextResponse } from 'next/server';
import { isCalendarReminderCronAuthorized } from '@/lib/calendar/calendar-reminder-policy';
import { runSalesAiWatchdog } from '@/lib/ai-agent/watchdog';
import { recordCronHeartbeat } from '@/lib/cron/cron-health';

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
    const url = new URL(request.url);
    const limitParam = Number(url.searchParams.get('limit'));
    const maxPlansPerRun =
      Number.isFinite(limitParam) && limitParam > 0 ? Math.min(15, Math.floor(limitParam)) : 6;

    const result = await runSalesAiWatchdog({ maxPlansPerRun });
    console.info('[AI-AGENT-WATCHDOG-CRON] Completed', result);
    await recordCronHeartbeat('ai-agent-watchdog', {
      status: result.outsideCompanyWorkingHours ? 'skipped' : 'ok',
      durationMs: Date.now() - startedAt,
      summary: `scanned=${result.scannedDeals} eligible=${result.eligibleDeals} plans=${result.generatedPlans}`,
    });
    return NextResponse.json({ success: true, ...result });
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
