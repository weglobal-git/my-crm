import 'server-only';

import type { Role } from '@prisma/client';
import prisma from '@/lib/prisma';
import { aiGateway } from '@/lib/ai/gateway';
import { GoogleGeminiAdapter } from '@/lib/ai/adapters/gemini';
import { buildOpportunityAccessWhere, evaluateOpportunityAccess } from '@/lib/access/pipeline-policy';
import { can } from '@/lib/access/pipeline-capabilities';
import {
  notifyPrivatePipelineUpdate,
  type PipelineActor,
} from '@/lib/pipeline-security';
import {
  downloadLineMessageContent,
  getLineConfig,
  getLineGroupMemberProfile,
  getLineGroupSummary,
  pushLineText,
  replyLineText,
} from '@/lib/line/line-messaging';
import { parseAiPlanLinePostback } from '@/lib/line/line-flex';
import { isCourtesyOnlyMessage } from '@/lib/inbox/account-inbox-core';
import {
  approveAiActionPlanForActor,
  cancelAiActionPlanForActor,
  ensureAiAgentSystemUser,
  generateDealAiActionPlanForActor,
} from './service';
import type { AiSourcePreviewItem } from './types';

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
 * Claims all PENDING ExternalMessages on a bound thread and generates 1 consolidated Action Plan.
 */
export async function processThreadPendingBatch(threadId: string): Promise<{
  processed: boolean;
  messageCount: number;
  planId?: string;
}> {
  const thread = await prisma.channelThread.findUnique({
    where: { id: threadId },
    select: {
      id: true,
      platform: true,
      displayName: true,
      pinnedOpportunityId: true,
      status: true,
      pinnedOpportunity: {
        select: {
          id: true,
          status: true,
          aiEnabled: true,
          ownerId: true,
        },
      },
    },
  });

  if (
    !thread ||
    thread.status !== 'ACTIVE' ||
    !thread.pinnedOpportunityId ||
    !thread.pinnedOpportunity ||
    thread.pinnedOpportunity.status !== 'OPEN' ||
    !thread.pinnedOpportunity.aiEnabled
  ) {
    return { processed: false, messageCount: 0 };
  }

  const pendingMessages = await prisma.externalMessage.findMany({
    where: { threadId: thread.id, batchStatus: 'PENDING' },
    orderBy: { occurredAt: 'asc' },
    take: 25,
  });

  if (pendingMessages.length === 0) {
    return { processed: false, messageCount: 0 };
  }

  const messageIds = pendingMessages.map((m) => m.id);

  // Atomically claim PENDING -> BATCHED to prevent duplicate plans under concurrent bursts
  const claimed = await prisma.externalMessage.updateMany({
    where: { id: { in: messageIds }, batchStatus: 'PENDING' },
    data: { batchStatus: 'BATCHED', opportunityId: thread.pinnedOpportunityId },
  });

  if (claimed.count === 0) {
    return { processed: false, messageCount: 0 };
  }

  const sourcePreviews: AiSourcePreviewItem[] = pendingMessages
    .map((m): AiSourcePreviewItem => ({
      id: m.id,
      senderType:
        m.senderType === 'STAFF' || m.senderType === 'SYSTEM'
          ? m.senderType
          : 'CUSTOMER',
      senderName: m.senderDisplayName || (m.senderType === 'STAFF' ? 'Staff' : 'Customer'),
      text: [m.textContent, m.transcriptOrOcr ? `(ถอดเสียง/OCR: ${m.transcriptOrOcr})` : '']
        .filter(Boolean)
        .join(' ')
        .slice(0, 600),
      occurredAt: m.occurredAt.toISOString(),
      platform: thread.platform as AiSourcePreviewItem['platform'],
    }))
    .filter((item) => item.text.trim().length > 0);

  if (sourcePreviews.length === 0) {
    await prisma.externalMessage.updateMany({
      where: { id: { in: messageIds } },
      data: { batchStatus: 'SKIPPED' },
    });
    return { processed: false, messageCount: 0 };
  }

  const combinedText = sourcePreviews
    .map((p) => `[${p.senderType === 'STAFF' ? 'ทีมงาน' : 'ลูกค้า'}: ${p.senderName}] ${p.text}`)
    .join('\n');

  const aiSystemUser = await ensureAiAgentSystemUser();
  const systemActor: PipelineActor = {
    id: aiSystemUser.id,
    name: aiSystemUser.name,
    role: 'ADMIN',
    departments: [],
    departmentIds: [],
  };

  const result = await generateDealAiActionPlanForActor(
    systemActor,
    thread.pinnedOpportunityId,
    {
      pastedChatText: combinedText,
      triggerSource: `${thread.platform}_AUTO_BATCH`,
      threadId: thread.id,
      sourceMessageIds: messageIds,
      sourcePreviews,
      channelHint: thread.platform as 'LINE_GROUP' | 'WHATSAPP_COEX',
    }
  );

  if (result.success) {
    await prisma.externalMessage.updateMany({
      where: { id: { in: messageIds } },
      data: { batchStatus: 'PROCESSED', opportunityId: thread.pinnedOpportunityId },
    });
    return {
      processed: true,
      messageCount: messageIds.length,
      planId: result.plan?.id,
    };
  }

  if (result.skippedAsNoise) {
    await prisma.externalMessage.updateMany({
      where: { id: { in: messageIds } },
      data: { batchStatus: 'SKIPPED', opportunityId: thread.pinnedOpportunityId },
    });
    return { processed: true, messageCount: messageIds.length };
  }

  // Revert back to PENDING so cron retry can recover transient Gemini errors
  await prisma.externalMessage.updateMany({
    where: { id: { in: messageIds }, batchStatus: 'BATCHED' },
    data: { batchStatus: 'PENDING' },
  });
  return { processed: false, messageCount: 0 };
}

/**
 * Mode 1: LINE Group Silent Observer.
 * Persists every message idempotently, extracts media OCR/transcripts, and runs a 10s quiet-window debounce
 * when the group is bound to an AI-enabled deal. NEVER replies into the group automatically.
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
      pinnedOpportunity: { select: { id: true, status: true, aiEnabled: true } },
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
        pinnedOpportunity: { select: { id: true, status: true, aiEnabled: true } },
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

  // Zero-token passive ingestion: NEVER auto-run Gemini OCR on incoming LINE images/PDFs.
  // Staff can trigger on-demand OCR per message from the LINE tab when needed.
  const transcriptOrOcr: string | null = null;
  const mediaMimeType: string | null =
    msgType === 'FILE' && (event.message?.fileName || '').toLowerCase().endsWith('.pdf')
      ? 'application/pdf'
      : null;

  // Keep text + media placeholders (images/PDFs/audio) so staff can view & optionally OCR them;
  // ignore pure stickers / empty non-content events.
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
      batchStatus: hasUsefulContent ? 'PENDING' : 'SKIPPED',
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

  if (
    !hasUsefulContent ||
    !thread.pinnedOpportunityId ||
    !thread.pinnedOpportunity?.aiEnabled ||
    thread.pinnedOpportunity.status !== 'OPEN'
  ) {
    return;
  }

  // 4. Zero-Bloat On-Demand Capture + Viewing ≠ Handling:
  // - Inbound CUSTOMER messages flag `hasPendingAiPlan = true` (0 Gemini tokens on webhook burst).
  // - Outbound/in-group STAFF replies prove a human responded -> clear `hasPendingAiPlan = false`.
  const dealId = thread.pinnedOpportunityId;
  if (senderType === 'STAFF') {
    const cleared = await prisma.opportunity.updateMany({
      where: { id: dealId, hasPendingAiPlan: true },
      data: { hasPendingAiPlan: false },
    });
    if (cleared.count > 0) {
      await notifyPrivatePipelineUpdate(dealId, {
        action: 'AI_ACTION_PLAN_UPDATED',
        dealId,
        hasPendingAiPlan: false,
      }).catch((err) => {
        console.warn('[LINE-GROUP-CLEAR-PUSHER-WARN]', dealId, err);
      });
    }
    return;
  }

  // Skip flagging pending AI alert when the inbound message is a pure courtesy closing (0 tokens)
  if (isCourtesyOnlyMessage(textContent, msgType)) {
    return;
  }

  await prisma.opportunity.updateMany({
    where: { id: dealId, hasPendingAiPlan: false },
    data: { hasPendingAiPlan: true },
  });

  await notifyPrivatePipelineUpdate(dealId, {
    action: 'AI_ACTION_PLAN_UPDATED',
    dealId,
    hasPendingAiPlan: true,
    aiEnabled: true,
  }).catch((err) => {
    console.warn('[LINE-GROUP-PUSHER-WARN]', dealId, err);
  });
}

/**
 * Mode 2: LINE 1:1 Staff Copilot.
 * Linked staff can forward customer texts, send screenshots, or send a 10-second voice note
 * after hanging up a phone call -> AI transcribes, matches the deal card, creates the red-bordered
 * Action Plan in Activity, and replies FREE via replyToken with a direct link to Approve.
 */
export async function processLineStaffCopilotMessage(
  event: IncomingLineWebhookEvent,
  linkedUser: {
    id: string;
    name: string | null;
    role: Role;
    lineUserId: string;
    departments: Array<{ id: string; name: string }>;
  }
): Promise<void> {
  const { appPublicUrl } = getLineConfig();
  const replyToken = event.replyToken;
  const externalMessageId =
    event.message?.id || `line_1to1_${event.timestamp || Date.now()}`;
  const occurredAt = event.timestamp ? new Date(event.timestamp) : new Date();
  const msgType = mapLineMessageType(event.message?.type);

  const sendFeedback = async (message: string) => {
    if (replyToken) {
      const replied = await replyLineText(replyToken, message);
      if (replied) return;
    }
    await pushLineText(linkedUser.lineUserId, message);
  };

  // Upsert staff 1:1 thread
  const thread = await prisma.channelThread.upsert({
    where: {
      platform_externalThreadId: {
        platform: 'LINE_1TO1_STAFF',
        externalThreadId: linkedUser.lineUserId,
      },
    },
    update: {
      displayName: linkedUser.name || 'Staff Copilot',
      lastMessageAt: occurredAt,
      lastStaffMessageAt: occurredAt,
    },
    create: {
      platform: 'LINE_1TO1_STAFF',
      externalThreadId: linkedUser.lineUserId,
      displayName: linkedUser.name || 'Staff Copilot',
      status: 'ACTIVE',
      lastMessageAt: occurredAt,
      lastStaffMessageAt: occurredAt,
    },
    select: { id: true },
  });

  // Idempotency guard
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

  const textContent = msgType === 'TEXT' ? (event.message?.text || '').trim() : '';
  let transcriptOrOcr: string | null = null;
  let mediaMimeType: string | null = null;

  if ((msgType === 'AUDIO' || msgType === 'IMAGE') && event.message?.id) {
    const extracted = await transcribeOrOcrLineMedia(event.message.id, msgType);
    transcriptOrOcr = extracted.text;
    mediaMimeType = extracted.mimeType;
  }

  const effectiveText = [textContent, transcriptOrOcr].filter(Boolean).join('\n').trim();

  const savedMsg = await prisma.externalMessage.create({
    data: {
      threadId: thread.id,
      externalMessageId,
      direction: 'INBOUND',
      senderType: 'STAFF',
      senderExternalId: linkedUser.lineUserId,
      senderDisplayName: linkedUser.name || 'Staff',
      senderUserId: linkedUser.id,
      messageType: msgType,
      textContent: textContent || null,
      mediaMimeType,
      transcriptOrOcr,
      batchStatus: effectiveText ? 'BATCHED' : 'SKIPPED',
      occurredAt,
    },
    select: { id: true },
  });

  if (!effectiveText) {
    await sendFeedback(
      'ส่งข้อความ ภาพแคปแชท หรืออัดเสียงสรุปหลังวางสายมาได้เลยครับ เช่น "โทรตาม DITP TOPTHAI แล้ว เขาจะติดต่อกลับวันศุกร์" แล้วผมจะจับคู่การ์ดและเตรียมแผนให้กด Approve ใน CRM ครับ'
    );
    return;
  }

  // Build authorized actor scope so staff can ONLY match deals they have access to
  const actor: PipelineActor = {
    id: linkedUser.id,
    name: linkedUser.name,
    role: linkedUser.role,
    departments: linkedUser.departments.map((d) => d.name),
    departmentIds: linkedUser.departments.map((d) => d.id),
  };

  const openDeals = await prisma.opportunity.findMany({
    where: {
      AND: [{ status: 'OPEN' }, buildOpportunityAccessWhere(actor)],
    },
    orderBy: { updatedAt: 'desc' },
    take: 80,
    select: {
      id: true,
      topic: true,
      company: { select: { name: true, displayName: true } },
      activityLogs: {
        where: { type: 'COMMENT', parentId: null },
        orderBy: { createdAt: 'desc' },
        take: 2,
        select: { content: true },
      },
    },
  });

  if (openDeals.length === 0) {
    await sendFeedback(
      `ยังไม่พบการ์ดงานที่เปิดอยู่ภายใต้สิทธิ์ของคุณ (${linkedUser.name || 'User'}) ครับ\nเปิดหน้า Pipeline ได้ที่:\n${appPublicUrl}/pipeline`
    );
    return;
  }

  const ranked = openDeals
    .map((d) => {
      const candidate: DealMatchCandidate = {
        id: d.id,
        topic: d.topic,
        companyName: d.company?.name ?? null,
        companyDisplayName: d.company?.displayName ?? null,
        latestActivityText: d.activityLogs.map((a) => a.content).join(' '),
      };
      return {
        deal: d,
        score: scoreDealMatchForMessage(effectiveText, candidate),
      };
    })
    .sort((a, b) => b.score - a.score);

  let matchedDeal = ranked[0].score >= 18 ? ranked[0].deal : null;

  // If lexical score is close/ambiguous, ask Gemini to disambiguate among top 12 candidates
  if (!matchedDeal || (ranked[1] && ranked[0].score - ranked[1].score < 12)) {
    const apiKey =
      process.env.GOOGLE_GEMINI_API_KEY ||
      process.env.GEMINI_API_KEY ||
      process.env.GOOGLE_API_KEY ||
      '';
    if (apiKey.trim()) {
      try {
        const candidatesList = ranked
          .slice(0, 12)
          .map(
            (r) =>
              `- id="${r.deal.id}" | หัวข้อ: "${r.deal.topic}" | บริษัท: "${r.deal.company?.displayName || r.deal.company?.name || '-'}"`
          )
          .join('\n');
        const adapter = aiGateway.getAdapter('GOOGLE_GEMINI');
        const pick = await adapter.generateStructured<{
          matchedDealId: string | null;
          confidence: number;
        }>({
          providerKey: 'GOOGLE_GEMINI', usageFeature: 'deal_ai_plan',
          modelId: 'gemini-3.1-flash-lite',
          secretKey: apiKey,
          prompt: `ข้อความจากพนักงาน (${linkedUser.name || 'Staff'}):\n"""\n${effectiveText.slice(0, 1000)}\n"""\n\nรายการการ์ดที่เปิดอยู่:\n${candidatesList}\n\nเลือก matchedDealId ที่ตรงกับข้อความนี้มากที่สุด (ถ้าไม่ตรงกับการ์ดใดเลยให้ตอบ null)`,
          schema: {
            type: 'object',
            properties: {
              matchedDealId: { type: 'string', nullable: true },
              confidence: { type: 'number' },
            },
            required: ['matchedDealId', 'confidence'],
          },
          temperature: 0, maxOutputTokens: 100,
          timeoutMs: 10_000,
        });
        if (pick.data.matchedDealId && pick.data.confidence >= 0.6) {
          const found = openDeals.find((d) => d.id === pick.data.matchedDealId);
          if (found) matchedDeal = found;
        }
      } catch (err) {
        console.warn('[LINE-STAFF-DISAMBIGUATE-ERROR]', err);
      }
    }
  }

  if (!matchedDeal) {
    const topSuggestions = ranked
      .slice(0, 3)
      .map((r, i) => `${i + 1}. ${r.deal.topic}${r.deal.company?.displayName ? ` (${r.deal.company.displayName})` : ''}`)
      .join('\n');
    await prisma.externalMessage.update({
      where: { id: savedMsg.id },
      data: { batchStatus: 'SKIPPED' },
    });
    await sendFeedback(
      `รับข้อความแล้วครับ แต่ยังไม่แน่ใจว่าตรงกับการ์ดไหน:\n"${effectiveText.slice(0, 120)}"\n\nช่วยระบุชื่อการ์ดหรือบริษัทสั้นๆ เช่น:\n${topSuggestions}`
    );
    return;
  }

  const sourcePreview: AiSourcePreviewItem = {
    id: savedMsg.id,
    senderType: 'STAFF',
    senderName: linkedUser.name || 'Staff',
    text: effectiveText.slice(0, 800),
    occurredAt: occurredAt.toISOString(),
    platform: 'LINE_1TO1_STAFF',
  };

  const planRes = await generateDealAiActionPlanForActor(actor, matchedDeal.id, {
    pastedChatText: `[บันทึกจาก ${linkedUser.name || 'Staff'} ผ่าน LINE 1:1 (${msgType === 'AUDIO' ? 'เสียงพูด' : msgType === 'IMAGE' ? 'รูปภาพ' : 'ข้อความ'})]\n${effectiveText}`,
    triggerSource: `LINE_1TO1_${msgType}`,
    threadId: thread.id,
    sourceMessageIds: [savedMsg.id],
    sourcePreviews: [sourcePreview],
    channelHint: 'LINE_1TO1_STAFF',
  });

  if (!planRes.success || !planRes.plan) {
    await sendFeedback(
      `จับคู่การ์ด "${matchedDeal.topic}" ได้แล้ว แต่ไม่สามารถสร้างแผนงานได้: ${planRes.error || 'เกิดข้อผิดพลาด'}`
    );
    return;
  }

  await prisma.externalMessage.update({
    where: { id: savedMsg.id },
    data: { opportunityId: matchedDeal.id, batchStatus: 'PROCESSED' },
  });

  const stepSummary = planRes.plan.steps
    .map((s) => `Step ${s.stepOrder}: ${s.title}`)
    .join('\n');

  await sendFeedback(
    `เตรียมแผนงานให้การ์ด "${matchedDeal.topic}" แล้วครับ\n\n${stepSummary}\n\nเปิดตรวจและกด Approve ได้ที่:\n${appPublicUrl}/pipeline?dealId=${matchedDeal.id}&tab=activity`
  );
}

/**
 * Mobile 1-Click Approval handler for LINE Flex Postback events (`ai_plan_action=approve|cancel&planId=...`).
 * Enforces full Pipeline RBAC for the linked staff member before executing or cancelling the plan.
 */
export async function processLinePlanPostback(
  event: IncomingLineWebhookEvent,
  linkedUser: {
    id: string;
    name: string | null;
    role: Role;
    lineUserId: string;
    departments: Array<{ id: string; name: string }>;
  }
): Promise<void> {
  const parsed = parseAiPlanLinePostback(event.postback?.data);
  if (!parsed) return;

  const { appPublicUrl } = getLineConfig();
  const replyToken = event.replyToken;

  const sendFeedback = async (msg: string) => {
    if (replyToken) {
      const ok = await replyLineText(replyToken, msg);
      if (ok) return;
    }
    await pushLineText(linkedUser.lineUserId, msg);
  };

  const plan = await prisma.agentActionPlan.findUnique({
    where: { id: parsed.planId },
    include: {
      steps: { orderBy: { stepOrder: 'asc' } },
      opportunity: {
        select: {
          id: true,
          topic: true,
          status: true,
          ownerId: true,
          aiInboxDepartmentId: true,
          owner: {
            select: {
              id: true,
              isAiSystemUser: true,
              departments: { select: { id: true, name: true } },
            },
          },
          teamMembers: {
            select: {
              id: true,
              departments: { select: { id: true, name: true } },
            },
          },
        },
      },
    },
  });

  if (!plan) {
    await sendFeedback('ไม่พบแผนงาน AI นี้แล้วครับ');
    return;
  }

  if (plan.status !== 'PENDING') {
    await sendFeedback(`แผนงานของการ์ด "${plan.opportunity.topic}" ถูกดำเนินการไปแล้ว (${plan.status}) ครับ`);
    return;
  }

  const actor: PipelineActor = {
    id: linkedUser.id,
    name: linkedUser.name,
    role: linkedUser.role,
    departments: linkedUser.departments.map((d) => d.name),
    departmentIds: linkedUser.departments.map((d) => d.id),
  };

  const hasAccess = evaluateOpportunityAccess(actor, plan.opportunity);
  const canDecide = hasAccess && can(actor, 'deal:decide_ai_plan', plan.opportunity);
  if (!canDecide) {
    await sendFeedback('คุณไม่มีสิทธิ์อนุมัติแผนงานของการ์ดนี้ครับ');
    return;
  }

  if (parsed.action === 'cancel') {
    const res = await cancelAiActionPlanForActor(actor, {
      planId: plan.id,
      cancelReasonTag: 'OTHER',
    });
    if (res.success) {
      await sendFeedback(`ยกเลิกแผนงาน AI ของการ์ด "${plan.opportunity.topic}" แล้วครับ`);
    } else {
      await sendFeedback(`ไม่สามารถยกเลิกได้: ${res.error || 'เกิดข้อผิดพลาด'}`);
    }
    return;
  }

  // Approve all proposed steps in 1 tap
  const decisions = plan.steps.map((s) => ({
    stepId: s.id,
    approved: true,
  }));

  const res = await approveAiActionPlanForActor(actor, {
    planId: plan.id,
    decisions,
  });

  if (!res.success) {
    await sendFeedback(`ไม่สามารถอนุมัติแผนงานได้: ${res.error || 'เกิดข้อผิดพลาด'}`);
    return;
  }

  const claimNote = res.claimedFromAi ? '\n(ระบบโอนสิทธิ์เจ้าของการ์ดให้คุณเรียบร้อยแล้ว)' : '';
  await sendFeedback(
    `อนุมัติและดำเนินการ ${res.approvedCount || 0} รายการให้การ์ด "${plan.opportunity.topic}" แล้วครับ!${claimNote}\n\nดูรายละเอียดใน CRM:\n${appPublicUrl}/pipeline?dealId=${plan.opportunity.id}&tab=activity`
  );
}

/**
 * Durable batch processor invoked by /api/cron/ai-agent-batch.
 * Sweeps any PENDING ExternalMessages older than 45s across active pinned AI-enabled threads.
 */
export async function processPendingChannelBatches(): Promise<{
  threadsScanned: number;
  plansCreated: number;
  messagesProcessed: number;
}> {
  const cutoff = new Date(Date.now() - 45_000);

  const threadsWithPending = await prisma.channelThread.findMany({
    where: {
      status: 'ACTIVE',
      pinnedOpportunityId: { not: null },
      pinnedOpportunity: { status: 'OPEN', aiEnabled: true },
      messages: {
        some: {
          batchStatus: 'PENDING',
          occurredAt: { lte: cutoff },
        },
      },
    },
    select: { id: true },
    take: 25,
  });

  let plansCreated = 0;
  let messagesProcessed = 0;

  for (const t of threadsWithPending) {
    try {
      const res = await processThreadPendingBatch(t.id);
      if (res.processed) {
        plansCreated += 1;
        messagesProcessed += res.messageCount;
      }
    } catch (err) {
      console.error('[AI-BATCH-CRON-THREAD-ERROR]', t.id, err);
    }
  }

  return {
    threadsScanned: threadsWithPending.length,
    plansCreated,
    messagesProcessed,
  };
}
