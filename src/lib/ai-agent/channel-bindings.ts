import 'server-only';

import { after } from 'next/server';
import prisma from '@/lib/prisma';
import {
  notifyPrivatePipelineUpdate,
  type PipelineActor,
} from '@/lib/pipeline-security';
import { leanOpportunityAiStateSelect } from '@/lib/pipeline-card-dto';
import type {
  AiChannelPlatform,
  DealChannelBindingsResponse,
  DealChannelThreadDTO,
} from './types';
import { buildDealIntelligenceContext } from './context';
import {
  extractCleanEmails,
  normalizeSinglePhoneForStorage,
  normalizeWhatsAppPhoneForCountry,
} from '@/lib/contact/contact-data-normalization';

function runBackgroundJob(task: () => Promise<void> | void) {
  try {
    after(task);
  } catch {
    void Promise.resolve()
      .then(task)
      .catch((err) => {
        console.error('[AI-CHANNEL-BIND-BG-ERROR]', err);
      });
  }
}

/**
 * Normalizes a phone input into E.164 (country-aware for WhatsApp so foreign `0...`
 * numbers are never silently prefixed with Thailand `+66`).
 */
function normalizePhoneInput(raw: string, forWhatsApp: boolean, country?: string | null): string {
  if (forWhatsApp) {
    return normalizeWhatsAppPhoneForCountry(raw, country);
  }
  return normalizeSinglePhoneForStorage(raw, country);
}

function serializeChannelThread(t: {
  id: string;
  platform: string;
  externalThreadId: string;
  displayName: string | null;
  phoneE164: string | null;
  status: string;
  pinnedOpportunityId: string | null;
  pinnedOpportunity?: { topic: string } | null;
  companyId: string | null;
  lastMessageAt: Date | null;
  lastCustomerMessageAt: Date | null;
  _count?: { messages: number };
}): DealChannelThreadDTO {
  return {
    id: t.id,
    platform: t.platform as AiChannelPlatform,
    externalThreadId: t.externalThreadId,
    displayName: t.displayName,
    phoneE164: t.phoneE164,
    status: t.status as DealChannelThreadDTO['status'],
    pinnedOpportunityId: t.pinnedOpportunityId,
    pinnedOpportunityTopic: t.pinnedOpportunity?.topic ?? null,
    companyId: t.companyId,
    lastMessageAt: t.lastMessageAt ? t.lastMessageAt.toISOString() : null,
    lastCustomerMessageAt: t.lastCustomerMessageAt ? t.lastCustomerMessageAt.toISOString() : null,
    pendingMessageCount: t._count?.messages ?? 0,
  };
}

/**
 * Loads bound channels for a deal card (including Account-level WhatsApp threads for its Company),
 * discovered LINE groups available to bind, and auto-detected phone/email suggestions.
 */
export async function getDealChannelBindingsForDeal(
  dealId: string
): Promise<DealChannelBindingsResponse> {
  const ctx = await buildDealIntelligenceContext(dealId);
  const companyId = ctx?.deal.companyId ?? null;

  const [boundRows, lineGroupRows] = await Promise.all([
    prisma.channelThread.findMany({
      where: {
        status: 'ACTIVE',
        OR: [
          { pinnedOpportunityId: dealId },
          ...(companyId ? [{ platform: 'WHATSAPP_COEX' as const, companyId }] : []),
        ],
      },
      orderBy: [{ lastMessageAt: 'desc' }, { createdAt: 'asc' }],
      include: {
        pinnedOpportunity: { select: { topic: true } },
        _count: { select: { messages: { where: { batchStatus: 'PENDING' } } } },
      },
    }),
    prisma.channelThread.findMany({
      where: { platform: 'LINE_GROUP', status: 'ACTIVE' },
      orderBy: [{ lastMessageAt: 'desc' }, { createdAt: 'desc' }],
      take: 50,
      include: {
        pinnedOpportunity: { select: { topic: true } },
        _count: { select: { messages: { where: { batchStatus: 'PENDING' } } } },
      },
    }),
  ]);

  const suggestedEmails = ctx?.deal.company
    ? extractCleanEmails([
        ctx.deal.company.email,
        ...(ctx.deal.company.emails ?? []),
        ...(ctx.deal.company.contacts?.flatMap((c) => [c.email, ...(c.emails ?? [])]) ?? []),
      ]).slice(0, 6)
    : [];

  const boundThreads = boundRows.map(serializeChannelThread);
  const availableLineGroups = lineGroupRows.map(serializeChannelThread);
  const hasInteractiveChatChannel = boundThreads.some(
    (t) => t.platform === 'LINE_GROUP' || t.platform === 'WHATSAPP_COEX'
  );

  return {
    boundThreads,
    availableLineGroups,
    suggestedPhones: ctx?.detectedPhones ?? [],
    suggestedEmails,
    hasInteractiveChatChannel,
  };
}

/**
 * Binds a communication channel (LINE Group, WhatsApp, Email, or Phone/Offline) to a deal
 * so AI automatically knows where to listen (or knows there is no chat stream).
 */
export async function bindChannelToDealForActor(
  _actor: PipelineActor,
  input: {
    dealId: string;
    platform: 'LINE_GROUP' | 'WHATSAPP_COEX' | 'EMAIL' | 'PHONE_OFFLINE';
    threadId?: string;
    identifier?: string;
    displayName?: string;
  }
): Promise<{ success: boolean; thread?: DealChannelThreadDTO; error?: string }> {
  const deal = await prisma.opportunity.findUnique({
    where: { id: input.dealId },
    select: { id: true, companyId: true, topic: true, company: { select: { country: true } } },
  });
  if (!deal) {
    return { success: false, error: 'Deal card not found.' };
  }

  let savedThread;

  if (input.platform === 'LINE_GROUP') {
    if (!input.threadId) {
      return { success: false, error: 'Please select a LINE group to connect.' };
    }
    const existing = await prisma.channelThread.findUnique({
      where: { id: input.threadId },
    });
    if (!existing || existing.platform !== 'LINE_GROUP') {
      return { success: false, error: 'LINE group not found.' };
    }

    savedThread = await prisma.$transaction(async (tx) => {
      const updated = await tx.channelThread.update({
        where: { id: existing.id },
        data: {
          pinnedOpportunityId: deal.id,
          companyId: existing.companyId ?? deal.companyId,
          status: 'ACTIVE',
        },
        include: {
          pinnedOpportunity: { select: { topic: true } },
          _count: { select: { messages: { where: { batchStatus: 'PENDING' } } } },
        },
      });
      await tx.externalMessage.updateMany({
        where: { threadId: existing.id, opportunityId: null },
        data: { opportunityId: deal.id },
      });
      await tx.opportunity.update({
        where: { id: deal.id },
        data: { aiEnabled: true },
      });
      return updated;
    });
  } else if (input.platform === 'WHATSAPP_COEX') {
    const phone = normalizePhoneInput(input.identifier || '', true, deal.company?.country);
    if (!phone || !phone.startsWith('+') || phone.replace(/\D/g, '').length < 8) {
      return {
        success: false,
        error: 'Please enter a valid customer WhatsApp number with country code (e.g. +66..., +966..., or +1...).',
      };
    }
    const label = (input.displayName || '').trim() || phone;
    savedThread = await prisma.$transaction(async (tx) => {
      const upserted = await tx.channelThread.upsert({
        where: {
          platform_externalThreadId: {
            platform: 'WHATSAPP_COEX',
            externalThreadId: phone,
          },
        },
        update: {
          pinnedOpportunityId: deal.id,
          companyId: deal.companyId,
          phoneE164: phone,
          displayName: label,
          status: 'ACTIVE',
        },
        create: {
          platform: 'WHATSAPP_COEX',
          externalThreadId: phone,
          phoneE164: phone,
          displayName: label,
          pinnedOpportunityId: deal.id,
          companyId: deal.companyId,
          status: 'ACTIVE',
        },
        include: {
          pinnedOpportunity: { select: { topic: true } },
          _count: { select: { messages: { where: { batchStatus: 'PENDING' } } } },
        },
      });
      await tx.opportunity.update({
        where: { id: deal.id },
        data: { aiEnabled: true },
      });
      return upserted;
    });
  } else if (input.platform === 'EMAIL') {
    const [email] = extractCleanEmails([input.identifier], { fixHomoglyphs: true });
    if (!email) {
      return { success: false, error: 'Please enter a valid email address.' };
    }
    const extId = `deal:${deal.id}:${email}`;
    const label = (input.displayName || '').trim() || email;
    savedThread = await prisma.channelThread.upsert({
      where: {
        platform_externalThreadId: {
          platform: 'EMAIL',
          externalThreadId: extId,
        },
      },
      update: {
        pinnedOpportunityId: deal.id,
        companyId: deal.companyId,
        displayName: label,
        status: 'ACTIVE',
      },
      create: {
        platform: 'EMAIL',
        externalThreadId: extId,
        displayName: label,
        pinnedOpportunityId: deal.id,
        companyId: deal.companyId,
        status: 'ACTIVE',
      },
      include: {
        pinnedOpportunity: { select: { topic: true } },
        _count: { select: { messages: { where: { batchStatus: 'PENDING' } } } },
      },
    });
  } else {
    const rawRef = (input.identifier || input.displayName || 'Offline call').trim();
    const phoneNorm = normalizePhoneInput(input.identifier || '', false, deal.company?.country);
    const slug = rawRef.toLowerCase().replace(/[^a-z0-9+]+/g, '-').slice(0, 60) || 'phone';
    const extId = `deal:${deal.id}:${slug}`;
    const label = (input.displayName || '').trim()
      ? `${input.displayName!.trim()}${input.identifier?.trim() ? ` (${input.identifier.trim()})` : ''}`
      : rawRef;

    savedThread = await prisma.channelThread.upsert({
      where: {
        platform_externalThreadId: {
          platform: 'PHONE_OFFLINE',
          externalThreadId: extId,
        },
      },
      update: {
        pinnedOpportunityId: deal.id,
        companyId: deal.companyId,
        phoneE164: phoneNorm || null,
        displayName: label,
        status: 'ACTIVE',
      },
      create: {
        platform: 'PHONE_OFFLINE',
        externalThreadId: extId,
        phoneE164: phoneNorm || null,
        displayName: label,
        pinnedOpportunityId: deal.id,
        companyId: deal.companyId,
        status: 'ACTIVE',
      },
      include: {
        pinnedOpportunity: { select: { topic: true } },
        _count: { select: { messages: { where: { batchStatus: 'PENDING' } } } },
      },
    });
  }

  const updatedState = await prisma.opportunity.findUnique({
    where: { id: deal.id },
    select: leanOpportunityAiStateSelect,
  });

  if (updatedState) {
    const revision = updatedState.updatedAt ? new Date(updatedState.updatedAt).getTime() : Date.now();
    runBackgroundJob(async () => {
      try {
        await notifyPrivatePipelineUpdate(deal.id, {
          action: 'OPPORTUNITY_UPDATED',
          deal: updatedState,
          dealId: deal.id,
          revision,
        });
      } catch (err) {
        console.error('[AI-CHANNEL-BIND-PUSHER-ERROR]', err);
      }
    });
  }

  return { success: true, thread: serializeChannelThread(savedThread) };
}

/**
 * Unbinds a channel from a deal (keeps historical ExternalMessage rows intact).
 * Disconnecting WhatsApp archives the thread to immediately remove it from the Whitelist.
 */
export async function unbindChannelFromDealForActor(
  _actor: PipelineActor,
  dealId: string,
  threadId: string
): Promise<{ success: boolean; error?: string }> {
  const [existing, deal] = await Promise.all([
    prisma.channelThread.findUnique({
      where: { id: threadId },
      select: { id: true, platform: true, pinnedOpportunityId: true, companyId: true },
    }),
    prisma.opportunity.findUnique({
      where: { id: dealId },
      select: { id: true, companyId: true },
    }),
  ]);
  const isDirectlyPinned = existing?.pinnedOpportunityId === dealId;
  const isAccountWhatsApp =
    existing?.platform === 'WHATSAPP_COEX' &&
    Boolean(existing.companyId) &&
    existing.companyId === deal?.companyId;

  if (!existing || (!isDirectlyPinned && !isAccountWhatsApp)) {
    return { success: false, error: 'Channel binding not found for this deal.' };
  }

  await prisma.channelThread.update({
    where: { id: threadId },
    data: {
      pinnedOpportunityId: null,
      ...(existing.platform === 'WHATSAPP_COEX' ||
      existing.platform === 'EMAIL' ||
      existing.platform === 'PHONE_OFFLINE'
        ? { status: 'ARCHIVED' }
        : {}),
    },
  });

  return { success: true };
}
