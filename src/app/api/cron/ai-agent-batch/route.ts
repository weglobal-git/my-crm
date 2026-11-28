import { NextResponse } from 'next/server';
import { isCalendarReminderCronAuthorized } from '@/lib/calendar/calendar-reminder-policy';
import { processPendingChannelBatches } from '@/lib/ai-agent/line-ingestion';

export async function GET(request: Request) {
  const configuredSecret = process.env.CRON_SECRET;
  if (!isCalendarReminderCronAuthorized(request.headers.get('authorization'), configuredSecret)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const result = await processPendingChannelBatches();
    console.info('[AI-AGENT-BATCH-CRON] Completed', result);
    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    console.error('[AI-AGENT-BATCH-CRON] Failed:', error);
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
}
