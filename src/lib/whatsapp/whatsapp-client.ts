import 'server-only';

import crypto from 'crypto';

const DEFAULT_GRAPH_API_VERSION = 'v21.0';
const CHAKRA_API_BASE = 'https://api.chakrahq.com/v1/ext/plugin/whatsapp';

export function getWhatsAppConfig() {
  const chakraApiKey = (process.env.CHAKRA_API_KEY || '').trim();
  const chakraPluginId = (process.env.CHAKRA_PLUGIN_ID || '').trim();
  const chakraWebhookSecret = (process.env.CHAKRA_WEBHOOK_SECRET || '').trim();
  const rawBoundOnly = (process.env.WHATSAPP_BOUND_ONLY_MODE || 'true').trim().toLowerCase();

  return {
    accessToken: (process.env.WHATSAPP_ACCESS_TOKEN || '').trim(),
    phoneNumberId: (process.env.WHATSAPP_PHONE_NUMBER_ID || '').trim(),
    appSecret: (process.env.WHATSAPP_APP_SECRET || '').trim(),
    verifyToken: (process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN || '').trim(),
    businessPhoneE164: (process.env.WHATSAPP_BUSINESS_PHONE_E164 || '').trim(),
    apiVersion: (process.env.WHATSAPP_API_VERSION || DEFAULT_GRAPH_API_VERSION).trim(),
    chakraApiKey,
    chakraPluginId,
    chakraWebhookSecret,
    useChakraPassThrough: Boolean(chakraApiKey && chakraPluginId),
    /**
     * Privacy-first default (`true`): ONLY sync messages for customer phone numbers explicitly
     * bound to a CRM deal card (`CHANNELS -> WhatsApp`). Personal/family/unmapped chats are
     * silently ignored with zero database writes.
     */
    boundOnlyMode: rawBoundOnly !== 'false' && rawBoundOnly !== '0',
  };
}

export function isWhatsAppCloudConfigured(): boolean {
  const cfg = getWhatsAppConfig();
  return Boolean(
    cfg.phoneNumberId && (cfg.useChakraPassThrough || cfg.accessToken)
  );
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
 * Verifies ChakraHQ Pass-Through `X-Chakra-Signature-256` header (lowercase hex HMAC-SHA256,
 * without `sha256=` prefix) using timing-safe comparison.
 */
export function verifyChakraWebhookSignature(
  rawBody: string,
  signatureHeader: string | null | undefined,
  secret: string
): boolean {
  if (!signatureHeader || !secret) return false;
  const receivedHex = signatureHeader.trim().replace(/^sha256=/i, '');
  if (!/^[0-9a-fA-F]{64}$/.test(receivedHex)) return false;

  try {
    const expectedHex = crypto
      .createHmac('sha256', secret)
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

function getWhatsAppApiEndpointAndAuth(pathSuffix: string): {
  url: string;
  bearerToken: string;
} | null {
  const cfg = getWhatsAppConfig();
  if (cfg.useChakraPassThrough) {
    return {
      url: `${CHAKRA_API_BASE}/${encodeURIComponent(cfg.chakraPluginId)}/api/${encodeURIComponent(
        cfg.apiVersion
      )}/${pathSuffix}`,
      bearerToken: cfg.chakraApiKey,
    };
  }
  if (cfg.accessToken) {
    return {
      url: `https://graph.facebook.com/${encodeURIComponent(cfg.apiVersion)}/${pathSuffix}`,
      bearerToken: cfg.accessToken,
    };
  }
  return null;
}

/**
 * Sends a text reply via ChakraHQ Pass-Through API (when configured) or Official Meta Cloud API.
 * MUST ONLY be called after explicit human Approve confirmation in CRM or LINE 1-Click Postback.
 */
export async function sendWhatsAppTextMessage(
  toPhoneE164: string,
  text: string,
  options?: { replyToMessageId?: string | null }
): Promise<{ ok: boolean; messageId?: string; error?: string }> {
  const cfg = getWhatsAppConfig();
  const target = cfg.phoneNumberId
    ? getWhatsAppApiEndpointAndAuth(`${encodeURIComponent(cfg.phoneNumberId)}/messages`)
    : null;
  if (!target) {
    return {
      ok: false,
      error:
        'WhatsApp API credentials (CHAKRA_API_KEY + CHAKRA_PLUGIN_ID or WHATSAPP_ACCESS_TOKEN + WHATSAPP_PHONE_NUMBER_ID) not configured yet',
    };
  }

  const recipientDigits = toPhoneE164.replace(/\D/g, '');
  const cleanText = text.trim().slice(0, 4096);
  if (!recipientDigits || !cleanText) {
    return { ok: false, error: 'Missing recipient phone or reply text' };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);

  const replyToWamid = (options?.replyToMessageId || '').trim();
  const hasValidReplyContext =
    Boolean(replyToWamid) &&
    !replyToWamid.startsWith('crm-') &&
    !replyToWamid.startsWith('optimistic-');

  try {
    const res = await fetch(target.url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${target.bearerToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: recipientDigits,
        ...(hasValidReplyContext ? { context: { message_id: replyToWamid } } : {}),
        type: 'text',
        text: {
          preview_url: false,
          body: cleanText,
        },
      }),
      signal: controller.signal,
    });

    const rawText = await res.text();
    let parsed: {
      messages?: Array<{ id?: string }>;
      _data?: { messages?: Array<{ id?: string }> } | Array<{ id?: string }>;
      _errors?: Array<string | { message?: string }>;
      error?: { message?: string; code?: number; error_data?: { details?: string } };
    } = {};
    try {
      parsed = rawText ? JSON.parse(rawText) : {};
    } catch {}

    if (!res.ok) {
      const firstChakraErr = Array.isArray(parsed._errors) ? parsed._errors[0] : undefined;
      const chakraErrMsg =
        typeof firstChakraErr === 'string'
          ? firstChakraErr
          : firstChakraErr?.message;
      const metaCode = parsed.error?.code;
      const rawMsg =
        chakraErrMsg ||
        parsed.error?.error_data?.details ||
        parsed.error?.message ||
        rawText.slice(0, 260) ||
        `HTTP ${res.status}`;

      if (metaCode === 131047 || /24\s*hour|re-engagement/i.test(rawMsg)) {
        return {
          ok: false,
          error:
            'Meta 24h window closed (>24h since customer last replied). Click "Open WA" to send from your WhatsApp app and reopen the window.',
        };
      }

      console.error('[WHATSAPP-SEND-ERROR]', res.status, rawMsg);
      return { ok: false, error: `WhatsApp API ${res.status}: ${rawMsg}` };
    }

    const nestedMessages =
      parsed._data && !Array.isArray(parsed._data) ? parsed._data.messages : undefined;
    const messageId = parsed.messages?.[0]?.id || nestedMessages?.[0]?.id;

    return {
      ok: true,
      messageId,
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
 * Downloads WhatsApp media (image / audio / document) in 2 steps:
 * 1) Resolve media metadata URL via ChakraHQ (`GET /v1/whatsapp/v22.0/media/{mediaId}`)
 *    or Meta Graph API (`GET /{apiVersion}/{mediaId}`).
 * 2) Download binary stream with Bearer auth (capped at maxBytes, default 8MB).
 */
export async function downloadWhatsAppMedia(
  mediaId: string,
  maxBytes: number = 8 * 1024 * 1024
): Promise<{ ok: boolean; buffer?: Buffer; mimeType?: string; error?: string }> {
  const cfg = getWhatsAppConfig();
  const cleanMediaId = (mediaId || '').trim();
  const target = !cleanMediaId
    ? null
    : cfg.useChakraPassThrough
      ? {
          url: `https://api.chakrahq.com/v1/whatsapp/v22.0/media/${encodeURIComponent(cleanMediaId)}`,
          bearerToken: cfg.chakraApiKey,
        }
      : cfg.accessToken
        ? {
            url: `https://graph.facebook.com/${encodeURIComponent(cfg.apiVersion)}/${encodeURIComponent(cleanMediaId)}`,
            bearerToken: cfg.accessToken,
          }
        : null;
  if (!target) {
    return { ok: false, error: 'WhatsApp token or mediaId missing' };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 14_000);

  try {
    const metaRes = await fetch(target.url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${target.bearerToken}` },
      signal: controller.signal,
    });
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
      headers: { Authorization: `Bearer ${target.bearerToken}` },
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

export interface ChakraHistoryApiResponse {
  ok: boolean;
  messages: Array<Record<string, unknown>>;
  error?: string;
}

/**
 * Fetches historical WhatsApp Coexistence messages for a specific customer phone number
 * from ChakraHQ (`POST /v1/ext/plugin/whatsapp/list-chat-messages-for-phone-number`).
 * Returns newest-first messages stored in ChakraHQ (up to 180-day coexistence history).
 */
export async function fetchChakraWhatsAppMessagesForPhone(
  phoneE164: string,
  limit: number = 500
): Promise<ChakraHistoryApiResponse> {
  const cfg = getWhatsAppConfig();
  if (!cfg.chakraApiKey) {
    return { ok: false, messages: [], error: 'CHAKRA_API_KEY is not configured' };
  }

  const digits = phoneE164.replace(/\D/g, '');
  if (digits.length < 8) {
    return { ok: false, messages: [], error: 'Invalid customer phone number' };
  }

  const safeLimit = Math.max(10, Math.min(limit, 1000));
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 9_000);

  try {
    const res = await fetch(`${CHAKRA_API_BASE}/list-chat-messages-for-phone-number`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.chakraApiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        customerPhoneNumber: digits,
        limit: safeLimit,
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      return {
        ok: false,
        messages: [],
        error: `Chakra history API ${res.status}: ${errText.slice(0, 180)}`,
      };
    }

    const parsed = (await res.json()) as { _data?: unknown; data?: unknown };
    const rawList = Array.isArray(parsed._data)
      ? parsed._data
      : Array.isArray(parsed.data)
        ? parsed.data
        : [];

    return {
      ok: true,
      messages: rawList as Array<Record<string, unknown>>,
    };
  } catch (err) {
    return {
      ok: false,
      messages: [],
      error: err instanceof Error ? err.message : 'Chakra history fetch failed',
    };
  } finally {
    clearTimeout(timeout);
  }
}
