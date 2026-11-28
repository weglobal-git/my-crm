import 'server-only';

import crypto from 'crypto';

const DEFAULT_GRAPH_API_VERSION = 'v21.0';

export function getWhatsAppConfig() {
  return {
    accessToken: (process.env.WHATSAPP_ACCESS_TOKEN || '').trim(),
    phoneNumberId: (process.env.WHATSAPP_PHONE_NUMBER_ID || '').trim(),
    appSecret: (process.env.WHATSAPP_APP_SECRET || '').trim(),
    verifyToken: (process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN || '').trim(),
    businessPhoneE164: (process.env.WHATSAPP_BUSINESS_PHONE_E164 || '').trim(),
    apiVersion: (process.env.WHATSAPP_API_VERSION || DEFAULT_GRAPH_API_VERSION).trim(),
  };
}

export function isWhatsAppCloudConfigured(): boolean {
  const cfg = getWhatsAppConfig();
  return Boolean(cfg.accessToken && cfg.phoneNumberId);
}

/**
 * Normalizes a WhatsApp wa_id / phone number into canonical E.164 format (+<digits>).
 */
export function normalizeWhatsAppPhoneE164(raw: string | null | undefined): string {
  const digits = (raw || '').replace(/\D/g, '');
  if (!digits) return '';
  return `+${digits}`;
}

/**
 * Verifies Meta WhatsApp Cloud API `x-hub-signature-256` header using HMAC-SHA256 + timing-safe comparison.
 */
export function verifyWhatsAppWebhookSignature(
  rawBody: string,
  signatureHeader: string | null | undefined,
  appSecret: string
): boolean {
  if (!signatureHeader || !appSecret) return false;
  const trimmed = signatureHeader.trim();
  if (!trimmed.startsWith('sha256=')) return false;
  const receivedHex = trimmed.slice(7);
  if (!/^[0-9a-fA-F]{64}$/.test(receivedHex)) return false;

  try {
    const expectedHex = crypto
      .createHmac('sha256', appSecret)
      .update(rawBody, 'utf8')
      .digest('hex');
    const a = Buffer.from(receivedHex.toLowerCase(), 'utf8');
    const b = Buffer.from(expectedHex.toLowerCase(), 'utf8');
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

/**
 * Sends a text reply via Official Meta WhatsApp Cloud API.
 * MUST ONLY be called after explicit human Approve confirmation in CRM or LINE 1-Click Postback.
 */
export async function sendWhatsAppTextMessage(
  toPhoneE164: string,
  text: string
): Promise<{ ok: boolean; messageId?: string; error?: string }> {
  const cfg = getWhatsAppConfig();
  if (!cfg.accessToken || !cfg.phoneNumberId) {
    return {
      ok: false,
      error: 'WhatsApp Cloud API credentials (WHATSAPP_ACCESS_TOKEN / WHATSAPP_PHONE_NUMBER_ID) not configured yet',
    };
  }

  const recipientDigits = toPhoneE164.replace(/\D/g, '');
  const cleanText = text.trim().slice(0, 4096);
  if (!recipientDigits || !cleanText) {
    return { ok: false, error: 'Missing recipient phone or reply text' };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);

  try {
    const res = await fetch(
      `https://graph.facebook.com/${cfg.apiVersion}/${encodeURIComponent(cfg.phoneNumberId)}/messages`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${cfg.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to: recipientDigits,
          type: 'text',
          text: {
            preview_url: false,
            body: cleanText,
          },
        }),
        signal: controller.signal,
      }
    );

    const rawText = await res.text();
    let parsed: { messages?: Array<{ id?: string }>; error?: { message?: string } } = {};
    try {
      parsed = rawText ? JSON.parse(rawText) : {};
    } catch {}

    if (!res.ok) {
      const msg = parsed.error?.message || rawText.slice(0, 260) || `HTTP ${res.status}`;
      console.error('[WHATSAPP-SEND-ERROR]', res.status, msg);
      return { ok: false, error: `WhatsApp API ${res.status}: ${msg}` };
    }

    return {
      ok: true,
      messageId: parsed.messages?.[0]?.id,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'WhatsApp network error',
    };
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Downloads inbound WhatsApp media (image / audio / document) via Graph API in 2 steps:
 * 1) GET /{mediaId} to resolve temporary download URL + mime_type
 * 2) GET download URL with Bearer token (capped at maxBytes, default 8MB)
 */
export async function downloadWhatsAppMedia(
  mediaId: string,
  maxBytes: number = 8 * 1024 * 1024
): Promise<{ ok: boolean; buffer?: Buffer; mimeType?: string; error?: string }> {
  const cfg = getWhatsAppConfig();
  if (!cfg.accessToken || !mediaId) {
    return { ok: false, error: 'WhatsApp token or mediaId missing' };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 14_000);

  try {
    const metaRes = await fetch(
      `https://graph.facebook.com/${cfg.apiVersion}/${encodeURIComponent(mediaId)}`,
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${cfg.accessToken}` },
        signal: controller.signal,
      }
    );
    if (!metaRes.ok) {
      return { ok: false, error: `WhatsApp media lookup failed (${metaRes.status})` };
    }
    const meta = (await metaRes.json()) as {
      url?: string;
      mime_type?: string;
      file_size?: number;
    };
    if (!meta.url) {
      return { ok: false, error: 'WhatsApp media metadata missing url' };
    }
    if (typeof meta.file_size === 'number' && meta.file_size > maxBytes) {
      return { ok: false, error: 'WhatsApp media exceeds size cap' };
    }

    const binRes = await fetch(meta.url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${cfg.accessToken}` },
      signal: controller.signal,
    });
    if (!binRes.ok) {
      return { ok: false, error: `WhatsApp media download failed (${binRes.status})` };
    }
    const buf = await binRes.arrayBuffer();
    if (buf.byteLength > maxBytes) {
      return { ok: false, error: 'WhatsApp media exceeds size cap' };
    }

    return {
      ok: true,
      buffer: Buffer.from(buf),
      mimeType: (meta.mime_type || binRes.headers.get('content-type') || 'application/octet-stream')
        .split(';')[0]
        .trim(),
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'WhatsApp media download error',
    };
  } finally {
    clearTimeout(timeout);
  }
}
