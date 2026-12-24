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
  parseDealWorkingMemory,
  sanitizeAccountLivingProfile,
} from './memory-profile';
import type { DealIntelligenceContext, SilenceMetrics } from './context-formatter';
import type { AiChannelPlatform, AiOverviewScope } from './types';
import { fetchAccountGmailHistory } from '@/lib/gmail/account-gmail';
import {
  extractPhonesFromRawField,
  isSpreadsheetErrorValue,
  normalizeSinglePhoneForStorage,
} from '@/lib/contact/contact-data-normalization';

export {
  formatActivityIndexLine,
  formatDealContextForPrompt,
  formatDealContextSections,
  formatExternalMessageIndexLine,
  formatQuotationIndexLine,
  formatTeamChatIndexLine,
  formatThaiTimestamp,
  platformThaiLabel,
  type DealContextActivityItem,
  type DealContextActivityReply,
  type DealContextExternalMessage,
  type DealContextQuotation,
  type DealContextQuotationItem,
  type DealContextTeamChatItem,
  type DealContextTeamChatReply,
  type DealIntelligenceContext,
  type SilenceMetrics,
} from './context-formatter';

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
 * from structured company/contact fields and free-text activity logs to auto-suggest WhatsApp bindings.
 */
export function extractPhoneHintsFromTexts(
  texts: Array<string | null | undefined>,
  options?: { country?: string | null; structuredCount?: number }
): string[] {
  const found = new Set<string>();
  const seenDigits = new Set<string>();
  const phoneRegex = /(?:\+\d{1,3}[\s-]?)?(?:0\d{1,2}[\s-]?\d{3,4}[\s-]?\d{3,4}|\d{2,4}[\s-]?\d{3,4}[\s-]?\d{3,4})/g;
  const structuredCount = options?.structuredCount ?? 0;

  const pushCandidate = (rawPhone: string, allowNoLeadingPlusOrZero: boolean) => {
    const cleaned = normalizeSinglePhoneForStorage(rawPhone, options?.country).replace(/\s+/g, ' ').trim();
    if (!cleaned || isSpreadsheetErrorValue(cleaned)) return;
    const digitsOnly = cleaned.replace(/\D/g, '');
    if (digitsOnly.length < 8 || digitsOnly.length > 15) return;
    if (!allowNoLeadingPlusOrZero && !cleaned.startsWith('+') && !cleaned.startsWith('0')) return;
    if (seenDigits.has(digitsOnly)) return;
    seenDigits.add(digitsOnly);
    found.add(cleaned);
  };

  for (let i = 0; i < texts.length; i++) {
    const raw = texts[i];
    if (!raw) continue;
    if (i < structuredCount) {
      const extracted = extractPhonesFromRawField(raw, options?.country);
      for (const p of extracted.phones) {
        pushCandidate(p, true);
        if (found.size >= 6) return Array.from(found);
      }
      continue;
    }
    const matches = raw.match(phoneRegex);
    if (!matches) continue;
    for (const m of matches) {
      pushCandidate(m, false);
      if (found.size >= 6) return Array.from(found);
    }
  }
  return Array.from(found);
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

/**
 * Loads the authoritative context for a deal card in one parallel batch.
 * When `options.scope` is provided (per-tab AI Overview), skips every table and external
 * API call not used by that scope (e.g. skips the 1.8s Gmail API call on Activity/WhatsApp/LINE).
 */
export async function buildDealIntelligenceContext(
  dealId: string,
  options?: {
    scope?: AiOverviewScope;
    includeSiblingDeals?: boolean;
    includeBoundChannels?: boolean;
    gmailTimeoutMs?: number;
    gmailBodyLimit?: number;
  }
): Promise<DealIntelligenceContext | null> {
  const scope = options?.scope === 'all' ? undefined : options?.scope;
  const loadActivities = !scope || scope === 'activity';
  const loadNotes = !scope;
  const loadTeamChat = !scope;
  const loadQuotations = !scope || scope === 'activity';
  const loadExternalMessages = !scope || scope === 'whatsapp' || scope === 'line';
  const loadBoundChannels = options?.includeBoundChannels ?? loadExternalMessages;
  const loadGmail = !scope || scope === 'gmail';
  const loadSiblingDeals =
    options?.includeSiblingDeals ?? (!scope || scope !== 'activity');
  const loadAccountHistory = !scope;

  const channelPlatformFilter: AiChannelPlatform[] | null =
    scope === 'whatsapp'
      ? ['WHATSAPP_COEX']
      : scope === 'line'
      ? ['LINE_GROUP']
      : null;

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
              select: { id: true, name: true, role: true, phone: true, email: true, phones: true, emails: true },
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
              select: {
                order: true,
                code: true,
                title: true,
                status: true,
                slaDueAt: true,
                dataJson: true,
                ownerDepartment: { select: { name: true } },
              },
            },
          },
        },
      },
    }),
    loadActivities
      ? prisma.activityLog.findMany({
          where: {
            opportunityId: dealId,
            parentId: null,
            ...(scope === 'activity' ? { type: 'COMMENT' as const } : {}),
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
            replies: {
              orderBy: { createdAt: 'asc' },
              take: 8,
              select: {
                id: true,
                content: true,
                createdAt: true,
                user: { select: { name: true } },
              },
            },
          },
        })
      : Promise.resolve([]),
    loadNotes
      ? prisma.note.findMany({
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
        })
      : Promise.resolve([]),
    loadTeamChat
      ? prisma.dealTeamChatMessage.findMany({
          where: { opportunityId: dealId, parentId: null },
          orderBy: { createdAt: 'desc' },
          take: 15,
          select: {
            id: true,
            content: true,
            createdAt: true,
            user: { select: { name: true } },
            replies: {
              orderBy: { createdAt: 'asc' },
              take: 6,
              select: {
                id: true,
                content: true,
                createdAt: true,
                user: { select: { name: true } },
              },
            },
          },
        })
      : Promise.resolve([]),
    loadQuotations
      ? prisma.quotation.findMany({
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
            items: {
              orderBy: { sortOrder: 'asc' },
              take: 30,
              select: {
                productNameSnapshot: true,
                formulaNameSnapshot: true,
                quantity: true,
                units: true,
                cartonQtySnapshot: true,
                unitPrice: true,
                totalPrice: true,
              },
            },
          },
        })
      : Promise.resolve([]),
    loadBoundChannels
      ? prisma.channelThread.findMany({
          where: {
            status: 'ACTIVE',
            ...(channelPlatformFilter ? { platform: { in: channelPlatformFilter } } : {}),
            OR: [
              { pinnedOpportunityId: dealId },
              {
                platform: { in: channelPlatformFilter ?? ['WHATSAPP_COEX', 'LINE_GROUP'] },
                company: { opportunities: { some: { id: dealId } } },
              },
            ],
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
        })
      : Promise.resolve([]),
  ]);

  if (!deal) return null;

  const boundThreadIds = boundThreads.map((t) => t.id);
  const gmailMetadataPromise =
    loadGmail && deal.companyId
      ? Promise.race([
          fetchAccountGmailHistory({ companyId: deal.companyId, maxPerMailbox: 5 })
            .then((res) =>
              res.hasAnyConnected
                ? res.threads.slice(0, 5).map((t) => ({
                    subject: t.subject,
                    from: t.lastMessage.from,
                    direction: t.lastMessage.direction,
                    dateIso: t.lastMessage.date,
                    snippet: (t.lastMessage.bodyText || t.lastMessage.snippet || '')
                      .replace(/\s+/g, ' ')
                      .trim()
                      .slice(0, options?.gmailBodyLimit ?? 600),
                    mailboxEmail: t.lastMessage.mailboxEmail,
                  }))
                : []
            )
            .catch(() => []),
          new Promise<
            Array<{
              subject: string;
              from: string;
              direction: 'RECEIVED' | 'SENT';
              dateIso: string;
              snippet: string;
              mailboxEmail: string;
            }>
          >((resolve) => setTimeout(() => resolve([]), options?.gmailTimeoutMs ?? 2800)),
        ])
      : Promise.resolve([]);

  const [
    rawExternalMessages,
    rawSiblingDeals,
    rawAccountClosedDeals,
    rawAccountCustomPrices,
    recentGmailThreads,
  ] = await Promise.all([
    loadExternalMessages
      ? prisma.externalMessage.findMany({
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
        })
      : Promise.resolve([]),
    loadSiblingDeals && deal.companyId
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
    loadAccountHistory && deal.companyId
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
    loadAccountHistory && deal.companyId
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
    gmailMetadataPromise,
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
      replies: l.replies
        .map((r) => ({
          id: r.id,
          authorName: r.user?.name || 'User',
          content: cleanActivityTextForAi(r.content),
          createdAt: r.createdAt,
        }))
        .filter((r) => r.content.length > 0),
    }))
    .filter((l) => l.content.length > 0 || l.replies.length > 0);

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
      replies: m.replies
        .map((r) => ({
          id: r.id,
          authorName: r.user?.name || 'Team',
          content: cleanActivityTextForAi(r.content),
          createdAt: r.createdAt,
        }))
        .filter((r) => r.content.length > 0),
    }))
    .filter((m) => m.content.length > 0 || m.replies.length > 0);

  const quotations = rawQuotations.map((q) => ({
    id: q.id,
    quoteNumber: q.quoteNumber,
    status: q.status,
    totalAmount: q.totalAmount,
    currency: q.currency,
    incoterm: q.incoterm,
    totalCartons: q.totalCartons,
    totalPieces: q.totalPieces,
    createdAt: q.createdAt,
    items: q.items.map((it) => ({
      productName: it.productNameSnapshot || 'Unnamed item',
      formula: it.formulaNameSnapshot,
      quantity: it.quantity,
      units: it.units,
      cartonQty: it.cartonQtySnapshot,
      unitPrice: it.unitPrice,
      totalPrice: it.totalPrice,
    })),
  }));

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

  const structuredPhoneTexts = [
    deal.company?.phone,
    ...(deal.company?.phones ?? []),
    ...(deal.company?.contacts?.flatMap((c) => [c.phone, ...(c.phones ?? [])]) ?? []),
    ...boundChannels.map((c) => c.phoneE164),
  ];
  const detectedPhones = extractPhoneHintsFromTexts(
    [
      ...structuredPhoneTexts,
      ...activities.map((a) => a.content),
      ...notes.map((n) => n.content),
    ],
    { country: deal.company?.country, structuredCount: structuredPhoneTexts.length }
  );

  return {
    deal,
    timing,
    activities,
    notes,
    teamChat,
    quotations,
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
    recentGmailThreads,
  };
}
