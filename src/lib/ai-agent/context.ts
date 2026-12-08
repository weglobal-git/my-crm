import 'server-only';

import prisma from '@/lib/prisma';
import {
  calculateElapsedWorkingMs,
  formatBangkokDueDateDisplay,
  toBangkokDateParts,
  WORK_MS_PER_DAY,
} from '@/lib/business-days';
import { evaluateCardTimingState, type KanbanCardDTO } from '@/lib/pipeline-card-dto';
import { parseTierPrefix } from '@/lib/pipeline-update-quality';
import {
  formatAccountLivingProfileForPrompt,
  formatDealWorkingMemoryForPrompt,
  parseDealWorkingMemory,
  sanitizeAccountLivingProfile,
  type AccountLivingProfile,
  type DealWorkingMemory,
} from './memory-profile';
import type { AiChannelPlatform } from './types';

/**
 * Strips internal CRM formatting markers ([TIER:...], [ATTACHMENT:...], [AI:...])
 * into clean, token-efficient human text for Gemini prompts.
 */
export function cleanActivityTextForAi(raw: string | null | undefined): string {
  if (!raw) return '';
  let text = parseTierPrefix(raw).cleanContent;
  text = text.replace(/^\[AI(?::[^\]]+)?\]\s*/i, '');
  text = text.replace(/\[ATTACHMENT:[^|\]]+\|([^|\]]+)\|[^\]]*\]/g, '[แนบไฟล์: $1]');
  text = text.replace(/\[ATTACHMENT:[^\]]+\]/g, '[แนบไฟล์]');
  text = text.replace(/@\[([^\]]+)\]\([^)]+\)/g, '@$1');
  return text.replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * Extracts unique phone numbers (Thai landlines, Thai mobiles, or E.164 international numbers)
 * from activity logs and company/contact fields to auto-suggest Phone/WhatsApp bindings.
 */
export function extractPhoneHintsFromTexts(texts: Array<string | null | undefined>): string[] {
  const found = new Set<string>();
  const phoneRegex = /(?:\+\d{1,3}[\s-]?)?(?:0\d{1,2}[\s-]?\d{3,4}[\s-]?\d{3,4}|\d{2,4}[\s-]?\d{3,4}[\s-]?\d{3,4})/g;

  for (const raw of texts) {
    if (!raw) continue;
    const matches = raw.match(phoneRegex);
    if (!matches) continue;
    for (const m of matches) {
      const cleaned = m.trim().replace(/\s+/g, ' ');
      const digitsOnly = cleaned.replace(/\D/g, '');
      // Avoid matching dates/years/invoice numbers (require 9-15 digits and start with + or 0)
      if (digitsOnly.length < 9 || digitsOnly.length > 15) continue;
      if (!cleaned.startsWith('+') && !cleaned.startsWith('0')) continue;
      found.add(cleaned);
      if (found.size >= 6) return Array.from(found);
    }
  }
  return Array.from(found);
}

export interface SilenceMetrics {
  todayBangkokIso: string;
  todayThaiDisplay: string;
  lastActivityAt: Date | null;
  silenceCalendarDays: number;
  silenceBusinessDays: number;
  timingStatus: 'RED_OVERDUE' | 'YELLOW_DUE_TODAY' | 'NORMAL' | 'CLOSED';
  dueDateStatusText: string;
}

/**
 * Computes exact Bangkok calendar & working-day silence metrics and Due Date urgency
 * so AI prompts are 100% time-aware (never blind to how many days a card has been waiting).
 */
export function computeSilenceMetrics(params: {
  now?: Date;
  status: string;
  dueDate: Date | null;
  createdAt: Date;
  latestActivityAt: Date | null;
  latestExternalMessageAt: Date | null;
  cardForTiming?: KanbanCardDTO;
}): SilenceMetrics {
  const now = params.now ?? new Date();
  const bkk = toBangkokDateParts(now);
  const todayBangkokIso = `${bkk.year}-${String(bkk.month + 1).padStart(2, '0')}-${String(bkk.date).padStart(2, '0')}`;
  const thaiYear = bkk.year + 543;
  const thaiMonth = new Intl.DateTimeFormat('th-TH', {
    month: 'short',
    timeZone: 'Asia/Bangkok',
  }).format(now);
  const todayThaiDisplay = `${bkk.date} ${thaiMonth} ${thaiYear} (${todayBangkokIso})`;

  const candidates = [params.latestActivityAt, params.latestExternalMessageAt].filter(
    (d): d is Date => Boolean(d)
  );
  const lastActivityAt =
    candidates.length > 0
      ? new Date(Math.max(...candidates.map((d) => d.getTime())))
      : params.createdAt;

  const diffMs = Math.max(0, now.getTime() - lastActivityAt.getTime());
  const silenceCalendarDays = Math.floor(diffMs / (24 * 60 * 60 * 1000));
  const elapsedWorkMs = calculateElapsedWorkingMs(lastActivityAt, now, new Set());
  const silenceBusinessDays = Math.floor(elapsedWorkMs / WORK_MS_PER_DAY);

  let timingStatus: SilenceMetrics['timingStatus'] = 'NORMAL';
  if (['WON', 'LOST', 'COMPLETED', 'CANCELLED'].includes(params.status)) {
    timingStatus = 'CLOSED';
  } else if (params.cardForTiming) {
    const t = evaluateCardTimingState(params.cardForTiming, new Set(), undefined, now);
    if (t.isRed) timingStatus = 'RED_OVERDUE';
    else if (t.isYellow || t.isDueToday) timingStatus = 'YELLOW_DUE_TODAY';
  } else if (silenceBusinessDays >= 3) {
    timingStatus = 'RED_OVERDUE';
  }

  let dueDateStatusText = 'ยังไม่ได้ตั้ง Due Date';
  if (params.dueDate) {
    const dueLabel = formatBangkokDueDateDisplay(params.dueDate);
    const dueParts = toBangkokDateParts(params.dueDate);
    const dueDayMs = Date.UTC(dueParts.year, dueParts.month, dueParts.date);
    const todayDayMs = Date.UTC(bkk.year, bkk.month, bkk.date);
    const dayDiff = Math.round((dueDayMs - todayDayMs) / (24 * 60 * 60 * 1000));
    if (dayDiff < 0) {
      dueDateStatusText = `${dueLabel} (เลยกำหนดมาแล้ว ${Math.abs(dayDiff)} วัน)`;
    } else if (dayDiff === 0) {
      dueDateStatusText = `${dueLabel} (ครบกำหนดวันนี้!)`;
    } else {
      dueDateStatusText = `${dueLabel} (เหลืออีก ${dayDiff} วัน)`;
    }
  }

  return {
    todayBangkokIso,
    todayThaiDisplay,
    lastActivityAt,
    silenceCalendarDays,
    silenceBusinessDays,
    timingStatus,
    dueDateStatusText,
  };
}

export interface DealIntelligenceContext {
  deal: {
    id: string;
    topic: string;
    type: string;
    status: string;
    value: number | null;
    currency: string | null;
    dueDate: Date | null;
    goodsReadyDate: Date | null;
    goodsLoadingDate: Date | null;
    factoryConfirmedReadyDate: Date | null;
    reserveId: string | null;
    invoiceId: string | null;
    pipelineStageId: string | null;
    companyId: string | null;
    ownerId: string;
    aiEnabled: boolean;
    createdAt: Date;
    updatedAt: Date;
    stage: { id: string; name: string; order: number } | null;
    company: {
      id: string;
      name: string;
      displayName: string | null;
      type: string;
      country: string | null;
      phone: string | null;
      email: string | null;
      phones: string[];
      emails: string[];
      contacts: Array<{
        id: string;
        name: string;
        role: string | null;
        phone: string | null;
        email: string | null;
      }>;
    } | null;
    owner: {
      id: string;
      name: string | null;
      isAiSystemUser: boolean;
      departments: Array<{ id: string; name: string }>;
    };
    teamMembers: Array<{ id: string; name: string | null }>;
    progressFlow: {
      status: string;
      steps: Array<{
        order: number;
        code: string;
        title: string;
        status: string;
        slaDueAt: Date | null;
      }>;
    } | null;
  };
  timing: SilenceMetrics;
  activities: Array<{
    id: string;
    authorName: string;
    type: string;
    content: string;
    createdAt: Date;
  }>;
  notes: Array<{
    id: string;
    content: string;
    isCompleted: boolean;
    isPinned: boolean;
    authorName: string;
    createdAt: Date;
  }>;
  teamChat: Array<{
    id: string;
    authorName: string;
    content: string;
    createdAt: Date;
  }>;
  quotations: Array<{
    id: string;
    quoteNumber: string;
    status: string;
    totalAmount: number;
    currency: string;
    incoterm: string | null;
    totalCartons: number;
    totalPieces: number;
    createdAt: Date;
  }>;
  boundChannels: Array<{
    id: string;
    platform: AiChannelPlatform;
    externalThreadId: string;
    displayName: string | null;
    phoneE164: string | null;
    lastMessageAt: Date | null;
    lastCustomerMessageAt: Date | null;
  }>;
  externalMessages: Array<{
    id: string;
    threadId: string;
    platform: AiChannelPlatform;
    senderType: string;
    senderDisplayName: string | null;
    messageType: string;
    textContent: string | null;
    transcriptOrOcr: string | null;
    batchStatus: string;
    occurredAt: Date;
  }>;
  hasInteractiveChatChannel: boolean;
  isPhoneOrOfflineOnly: boolean;
  detectedPhones: string[];
  aiSummaryText: string | null;
  dealWorkingMemory: DealWorkingMemory;
  accountProfile: AccountLivingProfile;
  accountProfileLastRefreshedAt: Date | null;
  accountHistoricalDeals: Array<{
    topic: string;
    status: string;
    value: number | null;
    currency: string | null;
  }>;
  accountCustomPrices: Array<{
    productName: string;
    formula: string;
    price: number;
    currency: string;
  }>;
  siblingOpenDeals: Array<{
    id: string;
    topic: string;
    type: string;
    stageName: string | null;
    summaryText: string | null;
  }>;
}

/**
 * Loads the complete, authoritative 360-degree context for a deal card in one parallel batch.
 * Shared by both AI Intelligence Brief (Summary tab) and AI Agent Action Plan generation.
 */
export async function buildDealIntelligenceContext(
  dealId: string
): Promise<DealIntelligenceContext | null> {
  const [deal, rawLogs, rawNotes, rawTeamChat, rawQuotations, boundThreads] = await Promise.all([
    prisma.opportunity.findUnique({
      where: { id: dealId },
      select: {
        id: true,
        topic: true,
        type: true,
        status: true,
        value: true,
        currency: true,
        dueDate: true,
        goodsReadyDate: true,
        goodsLoadingDate: true,
        factoryConfirmedReadyDate: true,
        reserveId: true,
        invoiceId: true,
        pipelineStageId: true,
        companyId: true,
        ownerId: true,
        aiEnabled: true,
        createdAt: true,
        updatedAt: true,
        stage: { select: { id: true, name: true, order: true } },
        company: {
          select: {
            id: true,
            name: true,
            displayName: true,
            type: true,
            country: true,
            phone: true,
            email: true,
            phones: true,
            emails: true,
            contacts: {
              where: { isActive: true },
              take: 5,
              select: { id: true, name: true, role: true, phone: true, email: true },
            },
            aiProfile: {
              select: { profileJson: true, lastRefreshedAt: true },
            },
          },
        },
        owner: {
          select: {
            id: true,
            name: true,
            isAiSystemUser: true,
            departments: { select: { id: true, name: true } },
          },
        },
        teamMembers: { select: { id: true, name: true } },
        aiIntelligence: { select: { summaryText: true, openCommitmentsJson: true } },
        progressFlow: {
          select: {
            status: true,
            steps: {
              orderBy: { order: 'asc' },
              select: { order: true, code: true, title: true, status: true, slaDueAt: true },
            },
          },
        },
      },
    }),
    prisma.activityLog.findMany({
      where: {
        opportunityId: dealId,
        parentId: null,
        NOT: [{ content: { startsWith: '[URGENT_' } }],
      },
      orderBy: { createdAt: 'desc' },
      take: 25,
      select: {
        id: true,
        content: true,
        type: true,
        createdAt: true,
        user: { select: { name: true, image: true } },
      },
    }),
    prisma.note.findMany({
      where: { opportunityId: dealId },
      orderBy: [{ isCompleted: 'asc' }, { isPinned: 'desc' }, { updatedAt: 'desc' }],
      take: 15,
      select: {
        id: true,
        content: true,
        isCompleted: true,
        isPinned: true,
        createdAt: true,
        author: { select: { name: true } },
      },
    }),
    prisma.dealTeamChatMessage.findMany({
      where: { opportunityId: dealId, parentId: null },
      orderBy: { createdAt: 'desc' },
      take: 15,
      select: {
        id: true,
        content: true,
        createdAt: true,
        user: { select: { name: true } },
      },
    }),
    prisma.quotation.findMany({
      where: { opportunityId: dealId },
      orderBy: { createdAt: 'desc' },
      take: 5,
      select: {
        id: true,
        quoteNumber: true,
        status: true,
        totalAmount: true,
        currency: true,
        incoterm: true,
        totalCartons: true,
        totalPieces: true,
        createdAt: true,
      },
    }),
    prisma.channelThread.findMany({
      where: {
        pinnedOpportunityId: dealId,
        status: 'ACTIVE',
      },
      orderBy: [{ lastMessageAt: 'desc' }, { createdAt: 'asc' }],
      select: {
        id: true,
        platform: true,
        externalThreadId: true,
        displayName: true,
        phoneE164: true,
        lastMessageAt: true,
        lastCustomerMessageAt: true,
      },
    }),
  ]);

  if (!deal) return null;

  const boundThreadIds = boundThreads.map((t) => t.id);
  const [rawExternalMessages, rawSiblingDeals, rawAccountClosedDeals, rawAccountCustomPrices] =
    await Promise.all([
      prisma.externalMessage.findMany({
        where:
          boundThreadIds.length > 0
            ? { OR: [{ opportunityId: dealId }, { threadId: { in: boundThreadIds } }] }
            : { opportunityId: dealId },
        orderBy: { occurredAt: 'desc' },
        take: 30,
        select: {
          id: true,
          threadId: true,
          senderType: true,
          senderDisplayName: true,
          messageType: true,
          textContent: true,
          transcriptOrOcr: true,
          batchStatus: true,
          occurredAt: true,
          thread: { select: { platform: true } },
        },
      }),
      deal.companyId
        ? prisma.opportunity.findMany({
            where: {
              companyId: deal.companyId,
              status: 'OPEN',
              id: { not: dealId },
            },
            orderBy: { updatedAt: 'desc' },
            take: 8,
            select: {
              id: true,
              topic: true,
              type: true,
              stage: { select: { name: true } },
              aiIntelligence: { select: { summaryText: true } },
            },
          })
        : Promise.resolve([]),
      deal.companyId
        ? prisma.opportunity.findMany({
            where: {
              companyId: deal.companyId,
              status: { in: ['WON', 'LOST'] },
            },
            orderBy: { updatedAt: 'desc' },
            take: 5,
            select: {
              topic: true,
              status: true,
              value: true,
              currency: true,
            },
          })
        : Promise.resolve([]),
      deal.companyId
        ? prisma.companyPrice.findMany({
            where: { companyId: deal.companyId },
            orderBy: { updatedAt: 'desc' },
            take: 8,
            select: {
              price: true,
              currency: true,
              variant: {
                select: {
                  formula: true,
                  product: { select: { name: true } },
                },
              },
            },
          })
        : Promise.resolve([]),
    ]);

  const aiSummaryText = deal.aiIntelligence?.summaryText?.trim() || null;
  const dealWorkingMemory = parseDealWorkingMemory(deal.aiIntelligence?.openCommitmentsJson);
  const accountProfile = sanitizeAccountLivingProfile(deal.company?.aiProfile?.profileJson);
  const accountProfileLastRefreshedAt = deal.company?.aiProfile?.lastRefreshedAt ?? null;
  const accountHistoricalDeals = rawAccountClosedDeals.map((d) => ({
    topic: d.topic,
    status: d.status,
    value: d.value,
    currency: d.currency,
  }));
  const accountCustomPrices = rawAccountCustomPrices.map((cp) => ({
    productName: cp.variant.product.name,
    formula: cp.variant.formula || 'Standard',
    price: cp.price,
    currency: cp.currency,
  }));
  const siblingOpenDeals = rawSiblingDeals.map((s) => ({
    id: s.id,
    topic: s.topic,
    type: s.type,
    stageName: s.stage?.name ?? null,
    summaryText: s.aiIntelligence?.summaryText?.trim() || null,
  }));

  const activities = rawLogs
    .map((l) => ({
      id: l.id,
      authorName: l.user?.name || (l.type === 'SYSTEM_UPDATE' ? 'System' : 'User'),
      type: l.type,
      content: cleanActivityTextForAi(l.content),
      createdAt: l.createdAt,
    }))
    .filter((l) => l.content.length > 0);

  const notes = rawNotes.map((n) => ({
    id: n.id,
    content: n.content.trim(),
    isCompleted: n.isCompleted,
    isPinned: n.isPinned,
    authorName: n.author?.name || 'Staff',
    createdAt: n.createdAt,
  }));

  const teamChat = rawTeamChat
    .map((m) => ({
      id: m.id,
      authorName: m.user?.name || 'Team',
      content: cleanActivityTextForAi(m.content),
      createdAt: m.createdAt,
    }))
    .filter((m) => m.content.length > 0);

  const boundChannels = boundThreads.map((t) => ({
    id: t.id,
    platform: t.platform as AiChannelPlatform,
    externalThreadId: t.externalThreadId,
    displayName: t.displayName,
    phoneE164: t.phoneE164,
    lastMessageAt: t.lastMessageAt,
    lastCustomerMessageAt: t.lastCustomerMessageAt,
  }));

  const externalMessages = rawExternalMessages.map((m) => ({
    id: m.id,
    threadId: m.threadId,
    platform: m.thread.platform as AiChannelPlatform,
    senderType: m.senderType,
    senderDisplayName: m.senderDisplayName,
    messageType: m.messageType,
    textContent: m.textContent,
    transcriptOrOcr: m.transcriptOrOcr,
    batchStatus: m.batchStatus,
    occurredAt: m.occurredAt,
  }));

  // Evaluate card timing using the exact production Red/Yellow timing engine
  const cardForTiming = {
    id: deal.id,
    topic: deal.topic,
    type: deal.type,
    status: deal.status,
    value: deal.value,
    currency: deal.currency,
    dueDate: deal.dueDate,
    goodsReadyDate: deal.goodsReadyDate,
    goodsLoadingDate: deal.goodsLoadingDate,
    pipelineStageId: deal.pipelineStageId,
    ownerId: deal.ownerId,
    closedAt: null,
    oemProgress: null,
    lossReason: null,
    reserveId: deal.reserveId,
    invoiceId: deal.invoiceId,
    isPinned: false,
    hotNote: null,
    createdAt: deal.createdAt,
    updatedAt: deal.updatedAt,
    company: deal.company
      ? { id: deal.company.id, name: deal.company.name, displayName: deal.company.displayName }
      : null,
    owner: {
      id: deal.owner.id,
      name: deal.owner.name,
      email: null,
      image: null,
      isAiSystemUser: deal.owner.isAiSystemUser,
      departments: deal.owner.departments,
    },
    teamMembers: [],
    activityLogs: rawLogs
      .filter((l) => l.type === 'COMMENT' && !l.content.startsWith('[TIER:0H]'))
      .slice(0, 5)
      .map((l) => ({
        id: l.id,
        type: l.type,
        content: l.content,
        createdAt: l.createdAt,
        user: { name: l.user?.name ?? null, image: l.user?.image ?? null },
      })),
  } as KanbanCardDTO;

  const latestCommentLog = rawLogs.find((l) => l.type === 'COMMENT');
  const latestExtMsg = externalMessages[0];

  const timing = computeSilenceMetrics({
    status: deal.status,
    dueDate: deal.dueDate,
    createdAt: deal.createdAt,
    latestActivityAt: latestCommentLog?.createdAt ?? null,
    latestExternalMessageAt: latestExtMsg?.occurredAt ?? null,
    cardForTiming,
  });

  const hasInteractiveChatChannel = boundChannels.some(
    (ch) => ch.platform === 'LINE_GROUP' || ch.platform === 'WHATSAPP_COEX'
  );
  const isPhoneOrOfflineOnly = !hasInteractiveChatChannel;

  const detectedPhones = extractPhoneHintsFromTexts([
    deal.company?.phone,
    ...(deal.company?.phones ?? []),
    ...(deal.company?.contacts?.map((c) => c.phone) ?? []),
    ...boundChannels.map((c) => c.phoneE164),
    ...activities.map((a) => a.content),
    ...notes.map((n) => n.content),
  ]);

  return {
    deal,
    timing,
    activities,
    notes,
    teamChat,
    quotations: rawQuotations,
    boundChannels,
    externalMessages,
    hasInteractiveChatChannel,
    isPhoneOrOfflineOnly,
    detectedPhones,
    aiSummaryText,
    dealWorkingMemory,
    accountProfile,
    accountProfileLastRefreshedAt,
    accountHistoricalDeals,
    accountCustomPrices,
    siblingOpenDeals,
  };
}

function formatThaiTimestamp(date: Date): string {
  return new Date(date).toLocaleDateString('th-TH', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Bangkok',
  });
}

function platformThaiLabel(platform: AiChannelPlatform): string {
  switch (platform) {
    case 'LINE_GROUP':
      return 'LINE กลุ่ม';
    case 'LINE_1TO1_STAFF':
      return 'LINE ส่วนตัว (Copilot)';
    case 'WHATSAPP_COEX':
      return 'WhatsApp';
    case 'EMAIL':
      return 'Email';
    case 'PHONE_OFFLINE':
      return 'โทรคุย / งานประสานงาน (ไม่มีแชท)';
    default:
      return platform;
  }
}

/**
 * Formats the 360-degree deal context into a clean, time-aware prompt block
 * for both AI Summary (Brief) and AI Agent Action Plan generation.
 */
export function formatDealContextForPrompt(ctx: DealIntelligenceContext): string {
  const { deal, timing } = ctx;

  const dealTypeLabel =
    deal.type === 'INTERNAL_TASK'
      ? 'งานภายใน/ประสานงาน (Internal Task)'
      : deal.type === 'PARTNERSHIP'
      ? 'ความร่วมมือ/พาร์ทเนอร์ (Partnership)'
      : 'งานขาย (Sales Deal)';

  const timingLabel =
    timing.timingStatus === 'RED_OVERDUE'
      ? 'การ์ดแดง (RED — เกินกำหนดอัปเดต/เลย Due Date แล้ว ต้องดำเนินการด่วน)'
      : timing.timingStatus === 'YELLOW_DUE_TODAY'
      ? 'การ์ดเหลือง (YELLOW — ใกล้ครบกำหนด/ครบกำหนดวันนี้)'
      : timing.timingStatus === 'CLOSED'
      ? 'ปิดงานแล้ว'
      : 'ปกติ';

  const channelsText =
    ctx.boundChannels.length === 0
      ? 'ยังไม่ได้ผูกช่องทางแชท (ถือเป็นงานโทรคุย/อัปเดตด้วยตนเอง — ห้ามเสนอส่งข้อความแชทลูกค้า)'
      : ctx.boundChannels
          .map((ch) => {
            const label = platformThaiLabel(ch.platform);
            const detail = ch.displayName || ch.phoneE164 || ch.externalThreadId;
            return `- ${label}: ${detail}`;
          })
          .join('\n');

  const contactLines = [
    ...(deal.company?.contacts ?? []).map(
      (c) =>
        `- ${c.name}${c.role ? ` (${c.role})` : ''}${c.phone ? ` โทร: ${c.phone}` : ''}${c.email ? ` อีเมล: ${c.email}` : ''}`
    ),
    ...(ctx.detectedPhones.length > 0
      ? [`- เบอร์โทรที่พบในการ์ด/ประวัติ: ${ctx.detectedPhones.join(', ')}`]
      : []),
  ];

  const activitiesText =
    ctx.activities.length === 0
      ? 'ยังไม่มีบันทึกกิจกรรม'
      : ctx.activities
          .slice()
          .reverse()
          .map((a) => `[${formatThaiTimestamp(a.createdAt)}] ${a.authorName}: ${a.content.slice(0, 400)}`)
          .join('\n');

  const notesText =
    ctx.notes.length === 0
      ? 'ไม่มี To-Do / Note'
      : ctx.notes
          .map(
            (n) =>
              `- [${n.isCompleted ? 'เสร็จแล้ว' : 'ค้างอยู่'}${n.isPinned ? '/ปักหมุด' : ''}] ${n.content.slice(0, 220)}`
          )
          .join('\n');

  const teamChatText =
    ctx.teamChat.length === 0
      ? 'ไม่มีแชทภายในทีม'
      : ctx.teamChat
          .slice()
          .reverse()
          .map((m) => `[${formatThaiTimestamp(m.createdAt)}] ${m.authorName}: ${m.content.slice(0, 250)}`)
          .join('\n');

  const quotationsText =
    ctx.quotations.length === 0
      ? 'ยังไม่มีใบเสนอราคา'
      : ctx.quotations
          .map(
            (q) =>
              `- ${q.quoteNumber} (${q.status}): ${q.totalAmount.toLocaleString()} ${q.currency} · ${q.totalCartons} ลัง / ${q.totalPieces} ชิ้น${q.incoterm ? ` · ${q.incoterm}` : ''}`
          )
          .join('\n');

  const flowText = deal.progressFlow
    ? `สถานะ ${deal.progressFlow.status}: ` +
      deal.progressFlow.steps.map((s) => `${s.order}.${s.title}[${s.status}]`).join(' -> ')
    : 'ยังไม่เริ่ม Production Flow';

  const extMessagesText =
    ctx.externalMessages.length === 0
      ? 'ยังไม่มีข้อความแชทจากช่องทางภายนอกที่ซิงก์เข้ามา'
      : ctx.externalMessages
          .slice()
          .reverse()
          .map((m) => {
            const body = [m.textContent, m.transcriptOrOcr ? `(ถอดเสียง/OCR: ${m.transcriptOrOcr})` : '']
              .filter(Boolean)
              .join(' ');
            return `[${formatThaiTimestamp(m.occurredAt)}] [${platformThaiLabel(m.platform)}] ${m.senderType}/${m.senderDisplayName || 'Unknown'}: ${body.slice(0, 350)}`;
          })
          .join('\n');

  const accountProfileBlock = formatAccountLivingProfileForPrompt(ctx.accountProfile);
  const dealWorkingMemoryBlock = formatDealWorkingMemoryForPrompt(ctx.dealWorkingMemory);

  return [
    `=== เวลาปัจจุบันและสถานะความคืบหน้า (CRITICAL TIME AWARENESS) ===`,
    `- วันนี้คือ: ${timing.todayThaiDisplay}`,
    `- สถานะการ์ด: ${timingLabel}`,
    `- อัปเดตล่าสุดเมื่อ: ${timing.lastActivityAt ? formatThaiTimestamp(timing.lastActivityAt) : 'ไม่ระบุ'} (เงียบ/ไม่มีความเคลื่อนไหวมาแล้ว ${timing.silenceCalendarDays} วันปฏิทิน / ${timing.silenceBusinessDays} วันทำการ)`,
    `- กำหนดนัด (Due Date): ${timing.dueDateStatusText}`,
    ``,
    `=== ข้อมูลการ์ดและคู่ค้า ===`,
    `- หัวข้องาน: ${deal.topic}`,
    `- ประเภท: ${dealTypeLabel} | สถานะ: ${deal.status}`,
    `- Stage ปัจจุบัน: id="${deal.stage?.id || ''}" name="${deal.stage?.name || 'ไม่ระบุ'}"`,
    `- บริษัท/หน่วยงาน: ${deal.company?.displayName || deal.company?.name || 'ไม่ระบุ'} (ประเภท: ${deal.company?.type || 'N/A'}, ประเทศ: ${deal.company?.country || 'N/A'})`,
    `- ผู้รับผิดชอบ: ${deal.owner.name || 'ไม่ระบุ'}${deal.teamMembers.length > 0 ? ` | ทีมร่วม: ${deal.teamMembers.map((m) => m.name).join(', ')}` : ''}`,
    `- มูลค่า: ${deal.value ? `${deal.value.toLocaleString()} ${deal.currency || 'THB'}` : 'ไม่ระบุ'}${deal.reserveId ? ` | ใบจอง: ${deal.reserveId}` : ''}${deal.invoiceId ? ` | Invoice: ${deal.invoiceId}` : ''}`,
    deal.factoryConfirmedReadyDate
      ? `- วันสินค้าพร้อมผลิตเสร็จ (Factory Ready): ${formatBangkokDueDateDisplay(deal.factoryConfirmedReadyDate)}`
      : null,
    deal.goodsLoadingDate
      ? `- วันโหลดตู้/ส่งมอบ (Loading Date): ${formatBangkokDueDateDisplay(deal.goodsLoadingDate)}`
      : null,
    contactLines.length > 0 ? `- ข้อมูลติดต่ออ้างอิง:\n${contactLines.join('\n')}` : null,
    accountProfileBlock
      ? `\n=== Account Living Profile (ความจำระยะยาวของลูกค้า — ใช้ปรับโทน/ภาษาและเข้าใจบริบทลูกค้า) ===\n${accountProfileBlock}`
      : null,
    ctx.accountHistoricalDeals.length > 0
      ? `\n=== ประวัติดีลเก่าของบริษัทนี้ (Account History) ===\n${ctx.accountHistoricalDeals
          .map(
            (d) =>
              `- [${d.status}] ${d.topic}${d.value ? ` (${d.value.toLocaleString()} ${d.currency || 'THB'})` : ''}`
          )
          .join('\n')}`
      : null,
    ctx.accountCustomPrices.length > 0
      ? `\n=== ราคาพิเศษที่เคยตกลงกับลูกค้ารายนี้ (Custom Account Prices) ===\n${ctx.accountCustomPrices
          .map((cp) => `- ${cp.productName} (${cp.formula}): ${cp.price.toLocaleString()} ${cp.currency}`)
          .join('\n')}`
      : null,
    dealWorkingMemoryBlock
      ? `\n=== Deal Working State (สถานะคำถามค้างและข้อมูลที่ทีมยืนยันแล้วในการ์ดนี้) ===\n${dealWorkingMemoryBlock}`
      : null,
    ctx.aiSummaryText
      ? `\n=== AI Summary ล่าสุดของการ์ดนี้ (ขอบเขตโปรเจกต์ปัจจุบัน) ===\n${ctx.aiSummaryText.slice(0, 600)}`
      : null,
    ctx.siblingOpenDeals.length > 0
      ? `\n=== การ์ด/โปรเจกต์อื่นที่เปิดอยู่ของลูกค้ารายเดียวกัน (ห้ามนำแชทของโปรเจกต์อื่นมาปนลงการ์ดนี้!) ===\n${ctx.siblingOpenDeals
          .map(
            (s) =>
              `- "${s.topic}" (${s.type}${s.stageName ? ` · ${s.stageName}` : ''})${
                s.summaryText ? `: ${s.summaryText.slice(0, 140)}` : ''
              }`
          )
          .join('\n')}`
      : null,
    ``,
    `=== ช่องทางสื่อสารที่ผูกไว้กับการ์ดนี้ ===`,
    channelsText,
    ``,
    `=== Production Flow ===`,
    flowText,
    ``,
    `=== ใบเสนอราคา (Quotations) ===`,
    quotationsText,
    ``,
    `=== To-Do / Notes ในการ์ด ===`,
    notesText,
    ``,
    `=== แชทภายในทีม (Team Chat) ===`,
    teamChatText,
    ``,
    `=== ประวัติแชทจากช่องทางภายนอก (LINE / WhatsApp) ===`,
    extMessagesText,
    ``,
    `=== ประวัติกิจกรรมล่าสุด (Activity Logs — เรียงเก่าไปใหม่) ===`,
    activitiesText,
  ]
    .filter((line) => line !== null)
    .join('\n');
}
