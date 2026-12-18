import { NextResponse } from 'next/server';
import { runCalendarReminderWorker } from '@/lib/calendar/calendar-reminders';
import { isCalendarReminderCronAuthorized } from '@/lib/calendar/calendar-reminder-policy';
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
    const result = await runCalendarReminderWorker();
    console.info('[CALENDAR-REMINDERS] Worker completed', result);
    await recordCronHeartbeat('calendar-reminders', {
      status: 'ok',
      durationMs: Date.now() - startedAt,
      summary: `delivered=${result.delivered} failed=${result.failed} retried=${result.retried}`,
    });
    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    console.error('[CALENDAR-REMINDERS] Worker failed:', error);
    await recordCronHeartbeat('calendar-reminders', {
      status: 'error',
      durationMs: Date.now() - startedAt,
      error: error instanceof Error ? error.message : 'Internal Server Error',
    });
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
}
