import 'server-only';

import prisma from '@/lib/prisma';
import { aiGateway } from '@/lib/ai/gateway';
import { GoogleGeminiAdapter } from '@/lib/ai/adapters/gemini';
import {
  downloadWhatsAppMedia,
  getWhatsAppConfig,
  normalizeWhatsAppPhoneE164,
} from '@/lib/whatsapp/whatsapp-client';
import { ensureAiAgentSystemUser } from './service';
import { resolveWhatsAppBoundRouting } from './whatsapp-routing';
import { notifyPrivatePipelineUpdate } from '@/lib/pipeline-security';
import { pipelineCardSelect } from '@/lib/pipeline-card-dto';
import { encodeWhatsAppMediaRef, isCourtesyOnlyMessage } from '@/lib/inbox/account-inbox-core';

aiGateway.registerAdapter('GOOGLE_GEMINI', new GoogleGeminiAdapter());

export interface ParsedWhatsAppEvent {
  externalMessageId: string;
  customerPhoneE164: string;
  customerDisplayName: string | null;
  direction: 'INBOUND' | 'OUTBOUND_ECHO';
  senderType: 'CUSTOMER' | 'STAFF';
  messageType: 'TEXT' | 'IMAGE' | 'AUDIO' | 'FILE' | 'OTHER';
  textContent: string | null;
  mediaId: string | null;
  mediaMimeType: string | null;
  replyToExternalMessageId?: string | null;
  occurredAt: Date;
}

interface RawMetaMessage {
  id?: string;
  from?: string;
  to?: string;
  timestamp?: string;
  type?: string;
  context?: { id?: string; from?: string };
  text?: { body?: string };
  image?: { id?: string; caption?: string; mime_type?: string };
  audio?: { id?: string; mime_type?: string };
  document?: { id?: string; filename?: string; caption?: string; mime_type?: string };
}

interface RawMetaChange {
  field?: string;
  value?: {
    contacts?: Array<{ wa_id?: string; profile?: { name?: string } }>;
    messages?: RawMetaMessage[];
    message_echoes?: RawMetaMessage[];
  };
}

export interface RawChakraNormalizedPayload {
  id?: string;
  externalId?: string;
  from?: string;
  to?: string;
  customerPhoneNumber?: string;
  timestamp?: string | number;
  createdAt?: string | number;
  type?: string;
  dataType?: string;
  direction?: string;
  text?: string | { body?: string };
  body?: { id?: string; body?: string; caption?: string; filename?: string; mime_type?: string };
  context?: { id?: string; message_id?: string };
  inReplyTo?: string | null;
  image?: { id?: string; caption?: string; mime_type?: string };
  audio?: { id?: string; mime_type?: string };
  document?: { id?: string; filename?: string; caption?: string; mime_type?: string };
  contact?: { name?: string; phone?: string };
  chat?: {
    primaryContact?: { name?: string };
    primaryContactHandle?: { value?: string };
  };
}

export interface RawMetaWebhookPayload {
  object?: string;
  entry?: Array<{
    id?: string;
    changes?: RawMetaChange[];
  }>;
  event?: string;
  payload?: RawChakraNormalizedPayload;
}

function parseWebhookTimestamp(raw: string | number | undefined): Date {
  const num = Number(raw || 0);
  if (Number.isFinite(num) && num > 1_000_000_000) {
    return new Date(num > 1_000_000_000_000 ? num : num * 1000);
  }
  return new Date();
}

function mapWhatsAppMessage(
  msg: RawMetaMessage,
  direction: 'INBOUND' | 'OUTBOUND_ECHO',
  contactNameByWaId: Map<string, string>,
  fallbackCustomerWaId?: string
): ParsedWhatsAppEvent | null {
  const externalMessageId = (msg.id || '').trim();
  // For INBOUND messages: customer is `from`. For Coexistence `smb_message_echoes`: customer is `to`
  // (or `contacts[0].wa_id` in Meta echo variants where `to` is omitted).
  const rawCustomerWaId =
    direction === 'INBOUND' ? msg.from : msg.to || fallbackCustomerWaId;
  const customerPhoneE164 = normalizeWhatsAppPhoneE164(rawCustomerWaId);
  if (!externalMessageId || !customerPhoneE164) return null;

  const waDigits = customerPhoneE164.replace(/\D/g, '');
  const customerDisplayName = contactNameByWaId.get(waDigits) || null;
  const occurredAt = parseWebhookTimestamp(msg.timestamp);

  const rawType = (msg.type || 'other').toLowerCase();
  let messageType: ParsedWhatsAppEvent['messageType'] = 'OTHER';
  let textContent: string | null = null;
  let mediaId: string | null = null;
  let mediaMimeType: string | null = null;

  if (rawType === 'text') {
    messageType = 'TEXT';
    textContent = (msg.text?.body || '').trim() || null;
  } else if (rawType === 'image') {
    messageType = 'IMAGE';
    mediaId = msg.image?.id || null;
    mediaMimeType = msg.image?.mime_type || 'image/jpeg';
    textContent = (msg.image?.caption || '').trim() || null;
  } else if (rawType === 'audio') {
    messageType = 'AUDIO';
    mediaId = msg.audio?.id || null;
    mediaMimeType = msg.audio?.mime_type || 'audio/ogg';
  } else if (rawType === 'document') {
    messageType = 'FILE';
    mediaId = msg.document?.id || null;
    mediaMimeType = msg.document?.mime_type || 'application/pdf';
    const fname = msg.document?.filename ? `[ไฟล์: ${msg.document.filename}]` : '[ส่งเอกสาร]';
    const cap = (msg.document?.caption || '').trim();
    textContent = cap ? `${fname} ${cap}` : fname;
  }

  return {
    externalMessageId,
    customerPhoneE164,
    customerDisplayName,
    direction,
    senderType: direction === 'INBOUND' ? 'CUSTOMER' : 'STAFF',
    messageType,
    textContent,
    mediaId,
    mediaMimeType,
    replyToExternalMessageId: (msg.context?.id || '').trim() || null,
    occurredAt,
  };
}

/**
 * Pure parser for Meta WhatsApp Cloud API webhooks, supporting BOTH:
 * 1) `field === "messages"` (inbound customer messages)
 * 2) `field === "smb_message_echoes"` (WhatsApp Business Coexistence echoes when owner/Export team replies from mobile/linked devices)
 */
export function extractWhatsAppCoexistenceEvents(
  payload: RawMetaWebhookPayload
): ParsedWhatsAppEvent[] {
  const results: ParsedWhatsAppEvent[] = [];
  const entries = Array.isArray(payload?.entry) ? payload.entry : [];

  for (const entry of entries) {
    const changes = Array.isArray(entry?.changes) ? entry.changes : [];
    for (const change of changes) {
      const value = change?.value;
      if (!value) continue;

      const contactNameByWaId = new Map<string, string>();
      for (const c of value.contacts ?? []) {
        const digits = (c.wa_id || '').replace(/\D/g, '');
        if (digits && c.profile?.name) {
          contactNameByWaId.set(digits, c.profile.name.trim());
        }
      }

      if (change.field === 'messages' && Array.isArray(value.messages)) {
        for (const msg of value.messages) {
          const parsed = mapWhatsAppMessage(msg, 'INBOUND', contactNameByWaId);
          if (parsed) results.push(parsed);
        }
      }

      if (change.field === 'smb_message_echoes') {
        const echoes = Array.isArray(value.message_echoes)
          ? value.message_echoes
          : Array.isArray(value.messages)
            ? value.messages
            : [];
        const fallbackContactWaId = value.contacts?.[0]?.wa_id;
        for (const echo of echoes) {
          const parsed = mapWhatsAppMessage(
            echo,
            'OUTBOUND_ECHO',
            contactNameByWaId,
            fallbackContactWaId
          );
          if (parsed) results.push(parsed);
        }
      }
    }
  }

  // Also support ChakraHQ Normalized Event Webhooks (`{ event: "message" | "smb_message_echo" | "message_echo", payload: {...} }`)
  if (results.length === 0 && payload?.event && payload?.payload) {
    const evt = payload.event.toLowerCase().trim();
    if (evt === 'message' || evt === 'smb_message_echo' || evt === 'message_echo') {
      const p = payload.payload;
      const isEcho =
        evt === 'smb_message_echo' ||
        evt === 'message_echo' ||
        (p.direction || '').toUpperCase() === 'OUTBOUND';
      const direction: 'INBOUND' | 'OUTBOUND_ECHO' = isEcho ? 'OUTBOUND_ECHO' : 'INBOUND';
      const rawCustomer = isEcho
        ? p.to || p.customerPhoneNumber || p.chat?.primaryContactHandle?.value || p.contact?.phone
        : p.from || p.customerPhoneNumber || p.chat?.primaryContactHandle?.value || p.contact?.phone;
      const customerPhoneE164 = normalizeWhatsAppPhoneE164(rawCustomer);
      const externalMessageId = (p.externalId || p.id || '').trim();

      if (customerPhoneE164 && externalMessageId) {
        const rawType = (p.type || p.dataType || 'text').toLowerCase().trim();
        let messageType: ParsedWhatsAppEvent['messageType'] = 'OTHER';
        let textContent: string | null = null;
        let mediaId: string | null = null;
        let mediaMimeType: string | null = null;

        const textBody =
          typeof p.text === 'string'
            ? p.text.trim()
            : (p.text?.body || p.body?.body || '').trim();

        if (rawType === 'text') {
          messageType = 'TEXT';
          textContent = textBody || null;
        } else if (rawType === 'image') {
          messageType = 'IMAGE';
          mediaId = p.image?.id || p.body?.id || null;
          mediaMimeType = p.image?.mime_type || p.body?.mime_type || 'image/jpeg';
          textContent = (p.image?.caption || p.body?.caption || textBody).trim() || null;
        } else if (rawType === 'audio' || rawType === 'voice') {
          messageType = 'AUDIO';
          mediaId = p.audio?.id || p.body?.id || null;
          mediaMimeType = p.audio?.mime_type || p.body?.mime_type || 'audio/ogg';
        } else if (rawType === 'document' || rawType === 'file') {
          messageType = 'FILE';
          mediaId = p.document?.id || p.body?.id || null;
          mediaMimeType = p.document?.mime_type || p.body?.mime_type || 'application/pdf';
          const fname = p.document?.filename || p.body?.filename;
          const cap = (p.document?.caption || p.body?.caption || '').trim();
          const label = fname ? `[File: ${fname}]` : '[Document]';
          textContent = cap ? `${label} ${cap}` : label;
        } else {
          textContent = textBody || null;
        }

        const displayName =
          p.chat?.primaryContact?.name?.trim() || p.contact?.name?.trim() || null;

        results.push({
          externalMessageId,
          customerPhoneE164,
          customerDisplayName: displayName,
          direction,
          senderType: isEcho ? 'STAFF' : 'CUSTOMER',
          messageType,
          textContent,
          mediaId,
          mediaMimeType,
          replyToExternalMessageId:
            (p.context?.id || p.context?.message_id || '').trim() ||
            (p.inReplyTo?.trim().startsWith('wamid.') ? p.inReplyTo.trim() : null),
          occurredAt: parseWebhookTimestamp(p.timestamp ?? p.createdAt),
        });
      }
    }
  }

  return results;
}

const MAX_WA_OCR_SUMMARY_CHARS = 1500;
const MAX_WA_PDF_BYTES = 8 * 1024 * 1024; // 8 MB safety limit for inline Gemini PDF reading

async function transcribeOrOcrWhatsAppMedia(
  mediaId: string,
  msgType: 'IMAGE' | 'AUDIO' | 'FILE'
): Promise<{ text: string | null; mimeType: string | null }> {
  const apiKey =
    process.env.GOOGLE_GEMINI_API_KEY ||
    process.env.GEMINI_API_KEY ||
    process.env.GOOGLE_API_KEY ||
    '';
  if (!apiKey.trim()) return { text: null, mimeType: null };

  const downloaded = await downloadWhatsAppMedia(mediaId);
  if (!downloaded.ok || !downloaded.buffer) {
    console.warn('[WHATSAPP-MEDIA-DOWNLOAD-SKIP]', mediaId, downloaded.error);
    return { text: null, mimeType: null };
  }

  const mimeType =
    downloaded.mimeType ||
    (msgType === 'AUDIO'
      ? 'audio/ogg'
      : msgType === 'FILE'
      ? 'application/pdf'
      : 'image/jpeg');

  if (msgType === 'FILE') {
    if (!mimeType.toLowerCase().includes('pdf') || downloaded.buffer.byteLength > MAX_WA_PDF_BYTES) {
      return { text: null, mimeType };
    }
  }

  const dataBase64 = downloaded.buffer.toString('base64');

  const prompt =
    msgType === 'AUDIO'
      ? 'Transcribe this customer voice message accurately in its original language (English, Chinese Simplified/Traditional, or Thai), preserving product names, quantities, MOQ, target prices, and dates.'
      : msgType === 'FILE'
      ? 'Read this business PDF document (quotation, price list, PO, packaging spec, or inquiry — which may be in English, Chinese, or Thai) and extract key product names, quantities, MOQ, prices, delivery terms, and dates concisely without inventing details.'
      : 'Extract all relevant business information from this image (chat screenshot, product reference, packaging label, PO, or payment slip — which may be in English, Chinese, or Thai) concisely and accurately without inventing details.';

  try {
    const adapter = aiGateway.getAdapter('GOOGLE_GEMINI');
    const result = await adapter.generateStructured<{ extractedText: string }>({
      providerKey: 'GOOGLE_GEMINI',
      modelId: 'gemini-2.5-flash',
      usageFeature: 'deal_ai_plan',
      secretKey: apiKey,
      prompt,
      inlineParts: [{ mimeType, dataBase64 }],
      schema: {
        type: 'object',
        properties: {
          extractedText: { type: 'string' },
        },
        required: ['extractedText'],
      },
      temperature: 0.1,
      maxOutputTokens: 600,
      timeoutMs: 25_000,
    });
    const trimmed = (result.data.extractedText || '').trim();
    return { text: trimmed ? trimmed.slice(0, MAX_WA_OCR_SUMMARY_CHARS) : null, mimeType };
  } catch (err) {
    console.error('[WHATSAPP-MEDIA-GEMINI-ERROR]', mediaId, err);
    return { text: null, mimeType };
  }
}

/**
 * Resolves or auto-creates an Export AI Agent intake card for a new WhatsApp buyer phone.
 */
async function resolveOrCreateExportDealForWhatsAppThread(params: {
  threadId: string;
  phoneE164: string;
  customerDisplayName: string | null;
  firstMessageText: string | null;
}): Promise<string | null> {
  const digitsSuffix = params.phoneE164.replace(/\D/g, '').slice(-9);

  // 1. Try matching an existing Company by phone or Contact phone
  let company = digitsSuffix
    ? await prisma.company.findFirst({
        where: {
          OR: [
            { phone: { contains: digitsSuffix } },
            { contacts: { some: { phone: { contains: digitsSuffix } } } },
          ],
        },
        select: { id: true, name: true, displayName: true },
      })
    : null;

  // 2. If company exists and already has an OPEN deal, pin to that deal
  if (company) {
    const existingDeal = await prisma.opportunity.findFirst({
      where: { companyId: company.id, status: 'OPEN' },
      orderBy: { updatedAt: 'desc' },
      select: { id: true },
    });
    if (existingDeal) {
      await prisma.channelThread.update({
        where: { id: params.threadId },
        data: { companyId: company.id, pinnedOpportunityId: existingDeal.id },
      });
      return existingDeal.id;
    }
  }

  // 3. Auto-intake brand-new Export buyer lead owned by virtual "AI Agent"
  const [aiUser, exportDept, firstStage] = await Promise.all([
    ensureAiAgentSystemUser(),
    prisma.department.findFirst({
      where: {
        OR: [
          { name: { contains: 'Export', mode: 'insensitive' } },
          { name: { contains: 'ต่างประเทศ', mode: 'insensitive' } },
        ],
      },
      select: { id: true },
    }),
    prisma.pipelineStage.findFirst({
      where: {
        NOT: { name: { contains: 'General Task', mode: 'insensitive' } },
      },
      orderBy: { order: 'asc' },
      select: { id: true },
    }),
  ]);

  if (!company) {
    const displayLabel = params.customerDisplayName || `WhatsApp ${params.phoneE164}`;
    company = await prisma.company.create({
      data: {
        name: displayLabel,
        displayName: displayLabel,
        phone: params.phoneE164,
        phones: [params.phoneE164],
        type: 'CUSTOMER',
        status: 'UNQUALIFIED',
        contacts: {
          create: {
            name: displayLabel,
            phone: params.phoneE164,
            phones: [params.phoneE164],
            type: 'CUSTOMER',
            status: 'UNQUALIFIED',
            isActive: true,
          },
        },
      },
      select: { id: true, name: true, displayName: true },
    });
  }

  const topicSeed = params.customerDisplayName
    ? `WhatsApp Inquiry · ${params.customerDisplayName}`
    : `WhatsApp Inquiry · ${params.phoneE164}`;

  const createdDeal = await prisma.opportunity.create({
    data: {
      topic: topicSeed.slice(0, 120),
      type: 'SALES_DEAL',
      status: 'OPEN',
      currency: 'USD',
      companyId: company.id,
      ownerId: aiUser.id,
      pipelineStageId: firstStage?.id ?? null,
      aiEnabled: true,
      aiInboxDepartmentId: exportDept?.id ?? null,
      hasPendingAiPlan: false,
    },
    select: pipelineCardSelect,
  });

  await prisma.channelThread.update({
    where: { id: params.threadId },
    data: {
      companyId: company.id,
      pinnedOpportunityId: createdDeal.id,
    },
  });

  // Notify Export department & Admin via existing private-pipeline channel
  await notifyPrivatePipelineUpdate(createdDeal.id, {
    action: 'OPPORTUNITY_CREATED',
    deal: createdDeal,
    dealId: createdDeal.id,
  }).catch(() => {});

  return createdDeal.id;
}

/**
 * Processes an incoming Meta WhatsApp Cloud API webhook payload (messages + smb_message_echoes).
 */
export async function processWhatsAppWebhookEvents(
  payload: RawMetaWebhookPayload
): Promise<{ ingestedCount: number; batchedThreads: number }> {
  const events = extractWhatsAppCoexistenceEvents(payload);
  if (events.length === 0) {
    return { ingestedCount: 0, batchedThreads: 0 };
  }

  const { boundOnlyMode } = getWhatsAppConfig();
  const threadsToFlag = new Set<string>();
  const threadsToClear = new Set<string>();
  const chatUpdatedDeals = new Set<string>();
  let ingestedCount = 0;

  for (const ev of events) {
    try {
      // 1. Lookup ChannelThread per unique customer E.164 phone
      let thread = await prisma.channelThread.findUnique({
        where: {
          platform_externalThreadId: {
            platform: 'WHATSAPP_COEX',
            externalThreadId: ev.customerPhoneE164,
          },
        },
        select: {
          id: true,
          displayName: true,
          companyId: true,
          pinnedOpportunityId: true,
          status: true,
          pinnedOpportunity: { select: { id: true, status: true, aiEnabled: true } },
        },
      });

      let latestAccountOpenDeal: { id: string; aiEnabled: boolean } | null = null;
      if (
        thread &&
        thread.status === 'ACTIVE' &&
        thread.companyId &&
        (!thread.pinnedOpportunityId || thread.pinnedOpportunity?.status !== 'OPEN')
      ) {
        latestAccountOpenDeal = await prisma.opportunity.findFirst({
          where: { companyId: thread.companyId, status: 'OPEN' },
          orderBy: { updatedAt: 'desc' },
          select: { id: true, aiEnabled: true },
        });
      }

      const routing = resolveWhatsAppBoundRouting({
        boundOnlyMode,
        thread: thread
          ? {
              status: thread.status,
              companyId: thread.companyId,
              pinnedOpportunityId: thread.pinnedOpportunityId,
              pinnedOpportunityStatus: thread.pinnedOpportunity?.status ?? null,
            }
          : null,
        latestAccountOpenDealId: latestAccountOpenDeal?.id ?? null,
      });

      // Bound-Only Whitelist Privacy Guard (default ON for personal/freelance WhatsApp Coexistence):
      // Strictly ignore any phone number not explicitly whitelisted on an Account/OPEN deal card.
      // Zero DB writes, zero media downloads, zero Gemini calls for personal/family chats.
      if (routing.action === 'IGNORE') {
        continue;
      }

      if (routing.action === 'REPIN_TO_ACCOUNT_OPEN_DEAL' && thread && latestAccountOpenDeal) {
        await prisma.channelThread.update({
          where: { id: thread.id },
          data: { pinnedOpportunityId: latestAccountOpenDeal.id },
        });
        thread = {
          ...thread,
          pinnedOpportunityId: latestAccountOpenDeal.id,
          pinnedOpportunity: {
            id: latestAccountOpenDeal.id,
            status: 'OPEN',
            aiEnabled: latestAccountOpenDeal.aiEnabled,
          },
        };
      }

      if (!thread) {
        thread = await prisma.channelThread.create({
          data: {
            platform: 'WHATSAPP_COEX',
            externalThreadId: ev.customerPhoneE164,
            phoneE164: ev.customerPhoneE164,
            displayName: ev.customerDisplayName || ev.customerPhoneE164,
            status: 'ACTIVE',
          },
          select: {
            id: true,
            displayName: true,
            companyId: true,
            pinnedOpportunityId: true,
            status: true,
            pinnedOpportunity: { select: { id: true, status: true, aiEnabled: true } },
          },
        });
      } else if (ev.customerDisplayName && thread.displayName === ev.customerPhoneE164) {
        await prisma.channelThread.update({
          where: { id: thread.id },
          data: { displayName: ev.customerDisplayName },
        });
      }

      // 2. Idempotency guard
      const duplicate = await prisma.externalMessage.findUnique({
        where: {
          threadId_externalMessageId: {
            threadId: thread.id,
            externalMessageId: ev.externalMessageId,
          },
        },
        select: { id: true },
      });
      if (duplicate) continue;

      // 3. Optional multimodal OCR / PDF reading / audio transcription (INBOUND customer media only — skip staff outbound echoes)
      let transcriptOrOcr: string | null = null;
      let mediaMimeType = ev.mediaMimeType;
      if (
        ev.direction === 'INBOUND' &&
        (ev.messageType === 'IMAGE' ||
          ev.messageType === 'AUDIO' ||
          (ev.messageType === 'FILE' &&
            (ev.mediaMimeType || '').toLowerCase().includes('pdf'))) &&
        ev.mediaId
      ) {
        const extracted = await transcribeOrOcrWhatsAppMedia(ev.mediaId, ev.messageType);
        transcriptOrOcr = extracted.text;
        if (extracted.mimeType) mediaMimeType = extracted.mimeType;
      }

      const hasUsefulContent = Boolean(ev.textContent || transcriptOrOcr);

      // 4. Auto-intake Export lead if inbound customer message & unpinned thread
      let opportunityId = thread.pinnedOpportunityId;
      let aiEnabled = Boolean(
        thread.pinnedOpportunity?.aiEnabled && thread.pinnedOpportunity?.status === 'OPEN'
      );

      if (!boundOnlyMode && !opportunityId && ev.direction === 'INBOUND' && hasUsefulContent) {
        opportunityId = await resolveOrCreateExportDealForWhatsAppThread({
          threadId: thread.id,
          phoneE164: ev.customerPhoneE164,
          customerDisplayName: ev.customerDisplayName,
          firstMessageText: ev.textContent || transcriptOrOcr,
        });
        aiEnabled = Boolean(opportunityId);
      }

      await prisma.externalMessage.create({
        data: {
          threadId: thread.id,
          externalMessageId: ev.externalMessageId,
          direction: ev.direction,
          senderType: ev.senderType,
          senderExternalId: ev.customerPhoneE164,
          senderDisplayName:
            ev.senderType === 'STAFF'
              ? 'Export Team (WhatsApp)'
              : ev.customerDisplayName || ev.customerPhoneE164,
          messageType: ev.messageType,
          textContent: ev.textContent,
          mediaUrl: encodeWhatsAppMediaRef(ev.mediaId),
          mediaMimeType,
          replyToExternalMessageId: ev.replyToExternalMessageId ?? null,
          transcriptOrOcr,
          opportunityId,
          batchStatus: hasUsefulContent ? 'PENDING' : 'SKIPPED',
          occurredAt: ev.occurredAt,
        },
      });

      await prisma.channelThread.update({
        where: { id: thread.id },
        data: {
          lastMessageAt: ev.occurredAt,
          ...(ev.senderType === 'CUSTOMER'
            ? { lastCustomerMessageAt: ev.occurredAt }
            : { lastStaffMessageAt: ev.occurredAt }),
        },
      });

      ingestedCount += 1;
      if (opportunityId) {
        chatUpdatedDeals.add(opportunityId);
      }

      // Flag card on actionable inbound customer message (skip pure courtesy/thank-you closings at 0 tokens);
      // clear pending red border when staff replies from mobile (OUTBOUND_ECHO)
      const needsHumanReply = !isCourtesyOnlyMessage(ev.textContent, ev.messageType);
      if (ev.direction === 'INBOUND' && hasUsefulContent && needsHumanReply && opportunityId && aiEnabled) {
        threadsToFlag.add(opportunityId);
        threadsToClear.delete(opportunityId);
      } else if (ev.direction === 'OUTBOUND_ECHO' && opportunityId) {
        if (!threadsToFlag.has(opportunityId)) {
          threadsToClear.add(opportunityId);
        }
      }
    } catch (err) {
      console.error('[WHATSAPP-INGEST-EVENT-ERROR]', ev.externalMessageId, err);
    }
  }

  let flaggedDeals = 0;
  for (const dealId of threadsToFlag) {
    try {
      await prisma.opportunity.updateMany({
        where: { id: dealId, hasPendingAiPlan: false },
        data: { hasPendingAiPlan: true },
      });
      await notifyPrivatePipelineUpdate(dealId, {
        action: 'AI_ACTION_PLAN_UPDATED',
        dealId,
        hasPendingAiPlan: true,
        aiEnabled: true,
      }).catch(() => {});
      flaggedDeals += 1;
    } catch (err) {
      console.warn('[WHATSAPP-FLAG-DEAL-WARN]', dealId, err);
    }
  }

  for (const dealId of threadsToClear) {
    try {
      const res = await prisma.opportunity.updateMany({
        where: { id: dealId, hasPendingAiPlan: true },
        data: { hasPendingAiPlan: false },
      });
      if (res.count > 0) {
        await notifyPrivatePipelineUpdate(dealId, {
          action: 'AI_ACTION_PLAN_UPDATED',
          dealId,
          hasPendingAiPlan: false,
        }).catch(() => {});
      }
    } catch (err) {
      console.warn('[WHATSAPP-CLEAR-DEAL-WARN]', dealId, err);
    }
  }

  for (const dealId of chatUpdatedDeals) {
    await notifyPrivatePipelineUpdate(dealId, {
      action: 'EXTERNAL_CHAT_UPDATED',
      dealId,
      platform: 'WHATSAPP_COEX',
    }).catch(() => {});
  }

  return { ingestedCount, batchedThreads: flaggedDeals };
}
