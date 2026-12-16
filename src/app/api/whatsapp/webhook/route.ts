import { after, NextRequest, NextResponse } from 'next/server';
import {
  getWhatsAppConfig,
  verifyChakraWebhookSignature,
  verifyWhatsAppWebhookSignature,
} from '@/lib/whatsapp/whatsapp-client';
import {
  processWhatsAppWebhookEvents,
  type RawMetaWebhookPayload,
} from '@/lib/ai-agent/whatsapp-ingestion';

/**
 * Meta WhatsApp Cloud API / ChakraHQ Webhook Verification (GET).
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
 * Meta WhatsApp Cloud API & ChakraHQ Pass-Through Coexistence Webhook Receiver (POST).
 * Supports both:
 * - ChakraHQ Pass-Through (`X-Chakra-Signature-256` with `CHAKRA_WEBHOOK_SECRET`)
 * - Direct Meta Cloud API (`x-hub-signature-256` with `WHATSAPP_APP_SECRET`)
 */
export async function POST(request: NextRequest) {
  const rawBody = await request.text();
  const chakraSig = request.headers.get('x-chakra-signature-256');
  const metaSig = request.headers.get('x-hub-signature-256');
  const { appSecret, chakraWebhookSecret } = getWhatsAppConfig();

  if (!appSecret && !chakraWebhookSecret) {
    console.error('[WHATSAPP-WEBHOOK] Neither CHAKRA_WEBHOOK_SECRET nor WHATSAPP_APP_SECRET is configured');
    return NextResponse.json({ error: 'WhatsApp webhook is not configured' }, { status: 500 });
  }

  const verifiedByChakra =
    Boolean(chakraWebhookSecret && chakraSig) &&
    verifyChakraWebhookSignature(rawBody, chakraSig, chakraWebhookSecret);
  const verifiedByMeta =
    Boolean(appSecret && metaSig) &&
    verifyWhatsAppWebhookSignature(rawBody, metaSig, appSecret);

  if (!verifiedByChakra && !verifiedByMeta) {
    console.warn('[WHATSAPP-WEBHOOK] 401 Invalid webhook signature');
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
