import 'server-only';

import prisma from '@/lib/prisma';
import { aiGateway } from '@/lib/ai/gateway';
import { GoogleGeminiAdapter } from '@/lib/ai/adapters/gemini';
import { notifyPrivatePipelineUpdate } from '@/lib/pipeline-security';
import {
  downloadLineMessageContent,
  getLineGroupMemberProfile,
  getLineGroupSummary,
} from '@/lib/line/line-messaging';

aiGateway.registerAdapter('GOOGLE_GEMINI', new GoogleGeminiAdapter());

export interface IncomingLineWebhookEvent {
  type: string;
  timestamp?: number;
  replyToken?: string;
  source?: {
    type?: string;
    userId?: string;
    groupId?: string;
    roomId?: string;
  };
  message?: {
    id?: string;
    type?: string;
    text?: string;
    fileName?: string;
  };
  postback?: {
    data?: string;
  };
}

export interface DealMatchCandidate {
  id: string;
  topic: string;
  companyName: string | null;
  companyDisplayName: string | null;
  latestActivityText?: string | null;
}

/**
 * Deterministic fast lexical scorer for matching a staff 1:1 text/voice note
 * against accessible open CRM deals (unit-testable pure helper).
 */
export function scoreDealMatchForMessage(
  messageText: string,
  candidate: DealMatchCandidate
): number {
  const haystack = [
    candidate.topic,
    candidate.companyDisplayName || '',
    candidate.companyName || '',
    candidate.latestActivityText || '',
  ]
    .join(' ')
    .toLowerCase();

  const normalizedMsg = (messageText || '').toLowerCase().trim();
  if (!normalizedMsg || !haystack.trim()) return 0;

  let score = 0;

  // Exact topic or company substring hit is a strong signal
  const topicLower = candidate.topic.toLowerCase().trim();
  if (topicLower.length >= 3 && normalizedMsg.includes(topicLower)) {
    score += 50;
  }

  const companyNames = [candidate.companyDisplayName, candidate.companyName]
    .filter((v): v is string => Boolean(v && v.trim().length >= 2))
    .map((v) => v.toLowerCase().trim());

  for (const cname of companyNames) {
    if (normalizedMsg.includes(cname)) {
      score += 40;
    }
  }

  // Phone number hit (e.g. 02-507-7858) in message & card activity
  const msgPhones = normalizedMsg.match(/(?:\+\d{1,3}|0)\d[\d-]{7,13}/g) || [];
  for (const phone of msgPhones) {
    const digits = phone.replace(/\D/g, '');
    if (digits.length >= 8 && haystack.replace(/\D/g, '').includes(digits)) {
      score += 45;
    }
  }

  // Token overlap across Latin + Thai segments (>= 2 chars)
  const tokens = normalizedMsg
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2);
  const uniqueTokens = Array.from(new Set(tokens));

  for (const token of uniqueTokens) {
    if (topicLower.includes(token)) {
      score += 12;
    } else if (companyNames.some((c) => c.includes(token))) {
      score += 10;
    } else if ((candidate.latestActivityText || '').toLowerCase().includes(token)) {
      score += 4;
    }
  }

  return score;
}

function mapLineMessageType(
  rawType?: string
): 'TEXT' | 'IMAGE' | 'FILE' | 'AUDIO' | 'OTHER' {
  switch ((rawType || '').toLowerCase()) {
    case 'text':
      return 'TEXT';
    case 'image':
      return 'IMAGE';
    case 'audio':
      return 'AUDIO';
    case 'file':
      return 'FILE';
    default:
      return 'OTHER';
  }
}

const MAX_LINE_PDF_BYTES = 8 * 1024 * 1024; // 8 MB safety ceiling for inline Gemini PDF reading
const MAX_OCR_SUMMARY_CHARS = 1500; // Strict storage cap so OCR/PDF summaries never bloat DB rows

async function transcribeOrOcrLineMedia(
  messageId: string,
  msgType: 'IMAGE' | 'AUDIO' | 'PDF',
  fileName?: string | null
): Promise<{ text: string | null; mimeType: string | null }> {
  const apiKey =
    process.env.GOOGLE_GEMINI_API_KEY ||
    process.env.GEMINI_API_KEY ||
    process.env.GOOGLE_API_KEY ||
    '';
  if (!apiKey.trim()) return { text: null, mimeType: null };

  const downloaded = await downloadLineMessageContent(messageId);
  if (!downloaded.ok || !downloaded.buffer) {
    console.warn('[LINE-MEDIA-DOWNLOAD-SKIP]', messageId, downloaded.error);
    return { text: null, mimeType: null };
  }

  if (msgType === 'PDF' && downloaded.buffer.length > MAX_LINE_PDF_BYTES) {
    console.warn('[LINE-MEDIA-PDF-TOO-LARGE]', messageId, downloaded.buffer.length);
    return { text: null, mimeType: 'application/pdf' };
  }

  const mimeType =
    msgType === 'PDF'
      ? 'application/pdf'
      : downloaded.mimeType || (msgType === 'AUDIO' ? 'audio/m4a' : 'image/jpeg');
  const dataBase64 = downloaded.buffer.toString('base64');

  const prompt =
    msgType === 'AUDIO'
      ? 'ถอดความข้อความเสียงนี้เป็นภาษาไทย (หรืออังกฤษตามที่ผู้พูดพูดจริง) อย่างถูกต้องครบถ้วน โดยเฉพาะชื่อบริษัท ชื่อสินค้า เบอร์โทร วันที่นัดหมาย จำนวน และข้อตกลง ตอบเฉพาะข้อความที่ถอดได้เท่านั้น ไม่ต้องอธิบายเพิ่ม'
      : msgType === 'PDF'
      ? `อ่านไฟล์เอกสาร PDF นี้${fileName ? ` (${fileName})` : ''} (อาจเป็น Price List, ใบสั่งซื้อ PO, ใบเสนอราคา หรือสเปกสินค้า) แล้วสรุปข้อเท็จจริงสำคัญ: ชื่อลูกค้า/แบรนด์ รายการสินค้าหลัก จำนวน ราคา สกุลเงิน และเงื่อนไขสำคัญ ให้กระชับชัดเจน ห้ามแต่งเติม`
      : 'อ่านข้อความและรายละเอียดสำคัญทั้งหมดจากรูปภาพนี้ (อาจเป็นภาพแคปแชทลูกค้า ใบสั่งซื้อ ฉลากสินค้า หรือสลิป) สรุปข้อเท็จจริง ชื่อลูกค้า ชื่อสินค้า จำนวน ราคา และวันที่เป็นข้อความภาษาไทยที่ชัดเจน กระชับ ห้ามแต่งเติม';

  try {
    const adapter = aiGateway.getAdapter('GOOGLE_GEMINI');
    const result = await adapter.generateStructured<{ extractedText: string }>({
      providerKey: 'GOOGLE_GEMINI', usageFeature: 'deal_ai_plan',
      modelId: 'gemini-2.5-flash',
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
      temperature: 0.1, maxOutputTokens: 600,
      timeoutMs: 25_000,
    });
    const trimmed = (result.data.extractedText || '').trim();
    return { text: trimmed ? trimmed.slice(0, MAX_OCR_SUMMARY_CHARS) : null, mimeType };
  } catch (err) {
    console.error('[LINE-MEDIA-GEMINI-ERROR]', messageId, err);
    return { text: null, mimeType };
  }
}

/**
 * On-demand Gemini Vision/Audio OCR invoked ONLY when a staff member clicks
 * "Extract Text (OCR)" on a specific LINE image/PDF/audio message.
 */
export async function extractLineMessageOcr(params: {
  externalMessageId: string;
  messageType: string;
  fileName?: string | null;
}): Promise<{ ok: boolean; text: string | null; mimeType: string | null; error?: string }> {
  const kind =
    params.messageType === 'AUDIO'
      ? 'AUDIO'
      : params.messageType === 'FILE'
      ? 'PDF'
      : 'IMAGE';

  if (kind === 'PDF' && params.fileName && !params.fileName.toLowerCase().endsWith('.pdf')) {
    return {
      ok: false,
      text: null,
      mimeType: null,
      error: 'On-demand AI extraction currently supports images, PDF files, and voice notes.',
    };
  }

  const downloaded = await downloadLineMessageContent(params.externalMessageId);
  if (!downloaded.ok || !downloaded.buffer) {
    return {
      ok: false,
      text: null,
      mimeType: null,
      error:
        downloaded.error ||
        'Media could not be downloaded from LINE (LINE media links expire after a few days).',
    };
  }

  const extracted = await transcribeOrOcrLineMedia(
    params.externalMessageId,
    kind,
    params.fileName
  );
  if (!extracted.text) {
    return {
      ok: false,
      text: null,
      mimeType: extracted.mimeType,
      error: 'No readable text could be extracted from this media.',
    };
  }
  return { ok: true, text: extracted.text, mimeType: extracted.mimeType };
}

/**
 * Silent handler when @694nilze is invited to a LINE Group or Room.
 * NEVER sends any reply into the customer group.
 */
export async function processLineGroupJoin(groupId: string): Promise<void> {
  if (!groupId) return;
  const summary = await getLineGroupSummary(groupId);
  await prisma.channelThread.upsert({
    where: {
      platform_externalThreadId: {
        platform: 'LINE_GROUP',
        externalThreadId: groupId,
      },
    },
    update: {
      status: 'ACTIVE',
      ...(summary.groupName ? { displayName: summary.groupName } : {}),
    },
    create: {
      platform: 'LINE_GROUP',
      externalThreadId: groupId,
      displayName: summary.groupName || `LINE Group (${groupId.slice(-6)})`,
      status: 'ACTIVE',
    },
  });
}

/**
 * Silent handler when @694nilze leaves or is removed from a LINE Group.
 */
export async function processLineGroupLeave(groupId: string): Promise<void> {
  if (!groupId) return;
  await prisma.channelThread.updateMany({
    where: { platform: 'LINE_GROUP', externalThreadId: groupId },
    data: { status: 'ARCHIVED' },
  });
}

/**
 * Mode 1: LINE Group Silent Observer.
 * Persists every message idempotently (zero Gemini tokens on webhook burst).
 * NEVER replies into the group automatically.
 */
export async function processLineGroupMessage(
  event: IncomingLineWebhookEvent
): Promise<void> {
  const groupId = event.source?.groupId || event.source?.roomId;
  const lineUserId = event.source?.userId || null;
  const externalMessageId =
    event.message?.id || `line_grp_${event.timestamp || Date.now()}`;
  if (!groupId) return;

  const occurredAt = event.timestamp ? new Date(event.timestamp) : new Date();
  const msgType = mapLineMessageType(event.message?.type);

  // 1. Ensure ChannelThread exists and has human-readable groupName
  let thread = await prisma.channelThread.findUnique({
    where: {
      platform_externalThreadId: {
        platform: 'LINE_GROUP',
        externalThreadId: groupId,
      },
    },
    select: {
      id: true,
      displayName: true,
      pinnedOpportunityId: true,
      status: true,
    },
  });

  if (!thread) {
    const summary = await getLineGroupSummary(groupId);
    thread = await prisma.channelThread.create({
      data: {
        platform: 'LINE_GROUP',
        externalThreadId: groupId,
        displayName: summary.groupName || `LINE Group (${groupId.slice(-6)})`,
        status: 'ACTIVE',
      },
      select: {
        id: true,
        displayName: true,
        pinnedOpportunityId: true,
        status: true,
      },
    });
  } else if (!thread.displayName || thread.displayName.startsWith('LINE Group (')) {
    const summary = await getLineGroupSummary(groupId);
    if (summary.groupName) {
      await prisma.channelThread.update({
        where: { id: thread.id },
        data: { displayName: summary.groupName },
      });
    }
  }

  // 2. Idempotency guard: skip if this LINE messageId was already recorded
  const duplicate = await prisma.externalMessage.findUnique({
    where: {
      threadId_externalMessageId: {
        threadId: thread.id,
        externalMessageId,
      },
    },
    select: { id: true },
  });
  if (duplicate) return;

  // 3. Identify sender: CRM Staff vs External Customer
  let senderType: 'STAFF' | 'CUSTOMER' = 'CUSTOMER';
  let senderUserId: string | null = null;
  let senderDisplayName: string | null = null;

  if (lineUserId) {
    const staff = await prisma.user.findUnique({
      where: { lineUserId },
      select: { id: true, name: true, lineDisplayName: true },
    });
    if (staff) {
      senderType = 'STAFF';
      senderUserId = staff.id;
      senderDisplayName = staff.name || staff.lineDisplayName || 'Staff';
    } else if (event.source?.groupId) {
      const member = await getLineGroupMemberProfile(event.source.groupId, lineUserId);
      senderDisplayName = member.displayName || 'Customer';
    }
  }

  let textContent: string | null = null;
  if (msgType === 'TEXT') {
    textContent = (event.message?.text || '').trim() || null;
  } else if (msgType === 'FILE') {
    textContent = event.message?.fileName ? `[ไฟล์: ${event.message.fileName}]` : '[ส่งไฟล์แนบ]';
  }

  const transcriptOrOcr: string | null = null;
  const mediaMimeType: string | null =
    msgType === 'FILE' && (event.message?.fileName || '').toLowerCase().endsWith('.pdf')
      ? 'application/pdf'
      : null;

  const hasUsefulContent = Boolean(
    textContent || msgType === 'IMAGE' || msgType === 'FILE' || msgType === 'AUDIO'
  );

  await prisma.externalMessage.create({
    data: {
      threadId: thread.id,
      externalMessageId,
      direction: 'INBOUND',
      senderType,
      senderExternalId: lineUserId,
      senderDisplayName: senderDisplayName || (senderType === 'STAFF' ? 'Staff' : 'Customer'),
      senderUserId,
      messageType: msgType,
      textContent,
      mediaMimeType,
      transcriptOrOcr,
      opportunityId: thread.pinnedOpportunityId,
      batchStatus: hasUsefulContent ? 'PROCESSED' : 'SKIPPED',
      occurredAt,
    },
  });

  await prisma.channelThread.update({
    where: { id: thread.id },
    data: {
      lastMessageAt: occurredAt,
      ...(senderType === 'CUSTOMER'
        ? { lastCustomerMessageAt: occurredAt }
        : { lastStaffMessageAt: occurredAt }),
    },
  });

  if (thread.pinnedOpportunityId) {
    await notifyPrivatePipelineUpdate(thread.pinnedOpportunityId, {
      action: 'EXTERNAL_CHAT_UPDATED',
      dealId: thread.pinnedOpportunityId,
      threadId: thread.id,
      platform: 'LINE_GROUP',
    }).catch(() => {});
  }
}
