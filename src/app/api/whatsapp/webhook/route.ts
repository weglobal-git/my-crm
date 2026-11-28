import { after, NextRequest, NextResponse } from 'next/server';
import {
  getWhatsAppConfig,
  verifyWhatsAppWebhookSignature,
} from '@/lib/whatsapp/whatsapp-client';
import {
  processWhatsAppWebhookEvents,
  type RawMetaWebhookPayload,
} from '@/lib/ai-agent/whatsapp-ingestion';

/**
 * Meta WhatsApp Cloud API Webhook Verification (GET).
 */
export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const mode = searchParams.get('hub.mode');
  const token = searchParams.get('hub.verify_token');
  const challenge = searchParams.get('hub.challenge');
  const { verifyToken } = getWhatsAppConfig();

  if (mode === 'subscribe' && verifyToken && token === verifyToken && challenge) {
    return new NextResponse(challenge, {
      status: 200,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    });
  }

  if (!mode && !token) {
    return NextResponse.json({ ok: true, service: 'SB CRM WhatsApp Coexistence Webhook' });
  }

  return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
}

/**
 * Meta WhatsApp Cloud API & Coexistence Webhook Receiver (POST).
 * Supports both inbound customer `messages` and staff `smb_message_echoes`.
 */
export async function POST(request: NextRequest) {
  const rawBody = await request.text();
  const signature = request.headers.get('x-hub-signature-256');
  const { appSecret } = getWhatsAppConfig();

  if (!appSecret) {
    console.error('[WHATSAPP-WEBHOOK] WHATSAPP_APP_SECRET is not configured');
    return NextResponse.json({ error: 'WhatsApp webhook is not configured' }, { status: 500 });
  }

  if (!verifyWhatsAppWebhookSignature(rawBody, signature, appSecret)) {
    console.warn('[WHATSAPP-WEBHOOK] 401 Invalid x-hub-signature-256');
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
  }

  let payload: RawMetaWebhookPayload;
  try {
    payload = JSON.parse(rawBody || '{}') as RawMetaWebhookPayload;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  // Return HTTP 200 immediately to satisfy Meta's strict webhook latency requirement
  after(async () => {
    try {
      await processWhatsAppWebhookEvents(payload);
    } catch (err) {
      console.error('[WHATSAPP-WEBHOOK-AFTER-ERROR]', err);
    }
  });

  return NextResponse.json({ ok: true });
}
