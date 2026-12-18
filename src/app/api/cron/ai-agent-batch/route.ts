import { NextResponse } from 'next/server';
import { isCalendarReminderCronAuthorized } from '@/lib/calendar/calendar-reminder-policy';
import { processPendingChannelBatches } from '@/lib/ai-agent/line-ingestion';
import { recordCronHeartbeat } from '@/lib/cron/cron-health';
import { evaluateCronGate } from '@/lib/ai-agent/automation/automation-policy';
import { getAiAutomationPolicy } from '@/lib/ai-agent/automation/automation-config-server';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(request: Request) {
  const startedAt = Date.now();
  const configuredSecret = process.env.CRON_SECRET;
  if (!isCalendarReminderCronAuthorized(request.headers.get('authorization'), configuredSecret)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const policy = await getAiAutomationPolicy();
    const gate = evaluateCronGate(policy, 'batch');
    if (!gate.allowed) {
      await recordCronHeartbeat('ai-agent-batch', {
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

    const result = await processPendingChannelBatches();
    console.info('[AI-AGENT-BATCH-CRON] Completed', result);
    await recordCronHeartbeat('ai-agent-batch', {
      status: 'ok',
      durationMs: Date.now() - startedAt,
      summary: `mode=${policy.mode} threads=${result.threadsScanned} plans=${result.plansCreated} messages=${result.messagesProcessed}`,
    });
    return NextResponse.json({ success: true, mode: policy.mode, ...result });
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
