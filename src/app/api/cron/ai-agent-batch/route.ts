import { NextResponse } from 'next/server';
import { isCalendarReminderCronAuthorized } from '@/lib/calendar/calendar-reminder-policy';
import { processPendingChannelBatches } from '@/lib/ai-agent/line-ingestion';
import { recordCronHeartbeat } from '@/lib/cron/cron-health';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(request: Request) {
  const startedAt = Date.now();
  const configuredSecret = process.env.CRON_SECRET;
  if (!isCalendarReminderCronAuthorized(request.headers.get('authorization'), configuredSecret)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const result = await processPendingChannelBatches();
    console.info('[AI-AGENT-BATCH-CRON] Completed', result);
    await recordCronHeartbeat('ai-agent-batch', {
      status: 'ok',
      durationMs: Date.now() - startedAt,
      summary: `threads=${result.threadsScanned} plans=${result.plansCreated} messages=${result.messagesProcessed}`,
    });
    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    console.error('[AI-AGENT-BATCH-CRON] Failed:', error);
    await recordCronHeartbeat('ai-agent-batch', {
      status: 'error',
      durationMs: Date.now() - startedAt,
      error: error instanceof Error ? error.message : 'Internal Server Error',
    });
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
}
