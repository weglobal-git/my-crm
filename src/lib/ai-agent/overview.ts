import 'server-only';

import { Prisma } from '@prisma/client';
import prisma from '@/lib/prisma';
import { aiGateway } from '@/lib/ai/gateway';
import { GoogleGeminiAdapter } from '@/lib/ai/adapters/gemini';
import type { PipelineActor } from '@/lib/pipeline-security';
import { fetchAccountGmailHistory } from '@/lib/gmail/account-gmail';
import { normalizeAliasPhrase } from '@/lib/quotation/quotation-ai-parser';
import { buildDealIntelligenceContext } from './context';
import { filterUnknownProductTerms } from './product-brain-policy';
import { mergeDealWorkingMemory } from './memory-profile';
import {
  refreshCompanyAiProfile,
  shouldBackgroundRefreshCompanyProfile,
} from './account-profile';
import type { AiOverviewScope, DealAiOverviewDTO } from './types';
import {
  AI_OVERVIEW_SCHEMA,
  buildZeroTokenEmptyOverview,
  parseCachedSnapshot,
  SCOPED_OVERVIEW_CACHE_VERSION,
  type OverviewLlmResponse,
} from './overview/snapshot-codec';
import {
  buildOverviewPromptInputs,
  buildScopedIntelligenceContext,
  EMPTY_SCOPED_MEMORY,
  mapOverviewResponseToDto,
} from './overview/overview-prompt';
import {
  listCatalogOptionsForProductBrain,
  loadPlaybookAndFewShot,
  loadSharedProductBrain,
  resolveDealUnknownProductForActor,
} from './overview/product-brain-loader';
import {
  askDealAiAdvisorForActor,
  runOverviewBackgroundJob,
} from './overview/advisor-ask';
import { executeDealAiAdvisorActionForActor } from './overview/advisor-executor';
import { loadVerifiedCrossChannelDeltaForDeal } from './cross-channel-server';

aiGateway.registerAdapter('GOOGLE_GEMINI', new GoogleGeminiAdapter());

export {
  listCatalogOptionsForProductBrain,
  resolveDealUnknownProductForActor,
  askDealAiAdvisorForActor,
  executeDealAiAdvisorActionForActor,
};

/**
 * On-Demand Google-Style AI Overview:
 * - Zero Gemini call if cached overview is fresh and no new PENDING chats/activities arrived.
 * - Supports per-tab isolated scopes (`activity` | `gmail` | `whatsapp` | `line`) AND
 *   the holistic cross-channel scope (`all`) for specific card briefings.
 */
export async function getOrGenerateDealAiOverviewForActor(
  _actor: PipelineActor,
  dealId: string,
  options?: {
    forceRefresh?: boolean;
    cacheOnly?: boolean;
    companyId?: string | null;
    dealTopic?: string | null;
    scope?: AiOverviewScope;
  }
): Promise<{ success: boolean; data?: DealAiOverviewDTO | null; cacheHit?: boolean; error?: string }> {
  const scope: AiOverviewScope = options?.scope ?? 'activity';

  // Ultra-fast 1-query read-only cache probe for card hover prefetch (0 Gemini tokens)
  if (options?.cacheOnly) {
    const intelligenceRow = await prisma.dealIntelligenceState.findUnique({
      where: { opportunityId: dealId },
      select: { commercialSnapshotJson: true },
    });
    const cached = parseCachedSnapshot(intelligenceRow?.commercialSnapshotJson);
    const cachedScoped = cached.scopedOverviews[scope] ?? null;
    const cachedVersion = cached.scopedOverviewVersions[scope] ?? 0;
    if (cachedScoped && cachedVersion === SCOPED_OVERVIEW_CACHE_VERSION) {
      return { success: true, data: { ...cachedScoped, scope }, cacheHit: true };
    }
    return { success: true, data: null, cacheHit: false };
  }

  const hasKnownCompanyId = options && 'companyId' in options;
  const threadScopeOr: Prisma.ChannelThreadWhereInput[] = [{ pinnedOpportunityId: dealId }];
  if (hasKnownCompanyId) {
    if (options.companyId) {
      threadScopeOr.push({ platform: 'WHATSAPP_COEX', companyId: options.companyId });
      threadScopeOr.push({ platform: 'LINE_GROUP', companyId: options.companyId });
    }
  } else {
    threadScopeOr.push({
      platform: { in: ['WHATSAPP_COEX', 'LINE_GROUP'] },
      company: { opportunities: { some: { id: dealId } } },
    });
  }

  const platformFilter =
    scope === 'whatsapp' ? 'WHATSAPP_COEX' : scope === 'line' ? 'LINE_GROUP' : null;
  const checkExtMsg = Boolean(platformFilter || scope === 'all');
  const checkActivity = scope === 'activity' || scope === 'all';

  const [intelligenceRow, latestScopedExtMsg, latestActivity, dealBasic] = await Promise.all([
    prisma.dealIntelligenceState.findUnique({
      where: { opportunityId: dealId },
      select: { commercialSnapshotJson: true, updatedAt: true },
    }),
    checkExtMsg
      ? prisma.externalMessage.findFirst({
          where: {
            thread: {
              status: 'ACTIVE',
              ...(platformFilter
                ? { platform: platformFilter }
                : { platform: { in: ['WHATSAPP_COEX', 'LINE_GROUP'] } }),
              OR: threadScopeOr,
            },
          },
          orderBy: { occurredAt: 'desc' },
          select: { id: true, occurredAt: true, batchStatus: true },
        })
      : Promise.resolve(null),
    checkActivity
      ? prisma.activityLog.findFirst({
          where: { opportunityId: dealId, type: 'COMMENT' },
          orderBy: { createdAt: 'desc' },
          select: { createdAt: true },
        })
      : Promise.resolve(null),
    options?.dealTopic
      ? Promise.resolve({ topic: options.dealTopic })
      : prisma.opportunity.findUnique({
          where: { id: dealId },
          select: { topic: true },
        }),
  ]);

  const dealTopicLabel = dealBasic?.topic || 'Deal';

  // Strict 0-token honest empty guard BEFORE checking stale caches
  if (scope === 'activity' && !latestActivity) {
    const activityQuotationCount = await prisma.quotation.count({
      where: { opportunityId: dealId },
    });
    if (activityQuotationCount === 0) {
      return {
        success: true,
        data: buildZeroTokenEmptyOverview(dealTopicLabel, 'activity'),
        cacheHit: true,
      };
    }
  }
  if ((scope === 'whatsapp' || scope === 'line') && !latestScopedExtMsg) {
    return {
      success: true,
      data: buildZeroTokenEmptyOverview(dealTopicLabel, scope),
      cacheHit: true,
    };
  }

  const cached = parseCachedSnapshot(intelligenceRow?.commercialSnapshotJson);
  const cachedScoped = cached.scopedOverviews[scope] ?? null;
  const cachedVersion = cached.scopedOverviewVersions[scope] ?? 0;
  const cachedTimeMs = cachedScoped?.generatedAt ? new Date(cachedScoped.generatedAt).getTime() : 0;

  let cacheIsFresh = false;
  if (
    !options?.forceRefresh &&
    cachedScoped &&
    cachedTimeMs > 0 &&
    cachedVersion === SCOPED_OVERVIEW_CACHE_VERSION
  ) {
    if (scope === 'activity') {
      const hasNewerActivity = Boolean(
        latestActivity && latestActivity.createdAt.getTime() > cachedTimeMs
      );
      cacheIsFresh = !hasNewerActivity;
    } else if (scope === 'whatsapp' || scope === 'line') {
      const hasNewerMsg = Boolean(
        latestScopedExtMsg &&
          (latestScopedExtMsg.occurredAt.getTime() > cachedTimeMs ||
            latestScopedExtMsg.batchStatus === 'PENDING')
      );
      cacheIsFresh = !hasNewerMsg;
    } else if (scope === 'gmail') {
      if (Date.now() - cachedTimeMs < 10 * 60_000) {
        cacheIsFresh = true;
      } else if (options?.companyId && cached.scopedFingerprints.gmail) {
        const liveGmail = await fetchAccountGmailHistory({
          companyId: options.companyId,
          maxPerMailbox: 5,
        }).catch(() => null);
        const latestThread = liveGmail?.threads?.[0];
        const liveKey = latestThread
          ? `${latestThread.subject}:${latestThread.lastMessage.date}`
          : 'EMPTY';
        if (liveKey === cached.scopedFingerprints.gmail) {
          cacheIsFresh = true;
        }
      }
    } else if (scope === 'all') {
      const hasNewerActivity = Boolean(
        latestActivity && latestActivity.createdAt.getTime() > cachedTimeMs
      );
      const hasNewerMsg = Boolean(
        latestScopedExtMsg &&
          (latestScopedExtMsg.occurredAt.getTime() > cachedTimeMs ||
            latestScopedExtMsg.batchStatus === 'PENDING')
      );
      cacheIsFresh = !hasNewerActivity && !hasNewerMsg;
    }
  }

  if (cacheIsFresh && cachedScoped) {
    return { success: true, data: { ...cachedScoped, scope }, cacheHit: true };
  }

  const apiKey =
    process.env.GOOGLE_GEMINI_API_KEY ||
    process.env.GEMINI_API_KEY ||
    process.env.GOOGLE_API_KEY ||
    '';
  if (!apiKey.trim()) {
    return { success: false, error: 'GOOGLE_GEMINI_API_KEY is not configured.' };
  }

  const isUnifiedAll = scope === 'all';
  const ctx = await buildDealIntelligenceContext(
    dealId,
    isUnifiedAll
      ? { scope: 'activity', includeSiblingDeals: true, includeBoundChannels: true }
      : { scope }
  );
  if (!ctx) {
    return { success: false, error: 'Deal not found.' };
  }

  const humanActivities = ctx.activities.filter((a) => a.type === 'COMMENT');
  const activeBoundPlatforms = ctx.boundChannels
    .filter((ch) => ch.lastMessageAt !== null)
    .map((ch) => ch.platform);
  const hasEmailHint = Boolean(
    ctx.deal.company?.emails?.[0] ||
      ctx.deal.company?.email ||
      ctx.deal.company?.contacts?.find((c) => c.email)?.email
  );
  const connectedLabels = Array.from(
    new Set([
      ...(activeBoundPlatforms.includes('LINE_GROUP') ? ['LINE (Read-only · Copy to send)'] : []),
      ...(activeBoundPlatforms.includes('WHATSAPP_COEX') ? ['WhatsApp'] : []),
      ...(hasEmailHint ? ['Gmail / Email'] : []),
    ])
  );

  const verifiedDelta = isUnifiedAll
    ? await loadVerifiedCrossChannelDeltaForDeal({
        dealId: ctx.deal.id,
        companyId: ctx.deal.companyId,
        dealTopic: ctx.deal.topic,
        dealType: ctx.deal.type,
        siblingOpenDeals: ctx.siblingOpenDeals.map(
          (s) => `${s.topic}${s.stageName ? ` (${s.stageName})` : ''}`
        ),
        connectedChannelLabels: connectedLabels,
        latestActivityAtIso: humanActivities[0]?.createdAt?.toISOString() ?? null,
      })
    : null;

  const scopedMessages =
    scope === 'all'
      ? ctx.externalMessages
      : scope === 'whatsapp'
      ? ctx.externalMessages.filter((m) => m.platform === 'WHATSAPP_COEX')
      : scope === 'line'
      ? ctx.externalMessages.filter((m) => m.platform === 'LINE_GROUP')
      : [];

  if (
    (scope === 'all' &&
      humanActivities.length === 0 &&
      ctx.quotations.length === 0 &&
      scopedMessages.length === 0 &&
      (!verifiedDelta || verifiedDelta.includedChannels.length === 0) &&
      (!ctx.recentGmailThreads || ctx.recentGmailThreads.length === 0)) ||
    (scope === 'activity' && humanActivities.length === 0 && ctx.quotations.length === 0) ||
    (scope === 'gmail' && (!ctx.recentGmailThreads || ctx.recentGmailThreads.length === 0)) ||
    (scope === 'whatsapp' && scopedMessages.length === 0) ||
    (scope === 'line' && scopedMessages.length === 0)
  ) {
    return { success: true, data: buildZeroTokenEmptyOverview(dealTopicLabel, scope) };
  }

  const pendingExtMessages = scopedMessages
    .filter((m) => m.batchStatus === 'PENDING')
    .slice()
    .reverse();

  const scopedCtx = buildScopedIntelligenceContext(ctx, scope, humanActivities, scopedMessages);

  const searchBlob = [
    ctx.deal.topic,
    verifiedDelta?.promptBlock.slice(0, 1200) || '',
    ...scopedCtx.externalMessages
      .slice(0, 15)
      .map((m) => `${m.textContent || ''} ${m.transcriptOrOcr || ''}`),
    ...(scopedCtx.recentGmailThreads ?? []).map((t) => `${t.subject} ${t.snippet}`),
    ...scopedCtx.activities.slice(0, 20).map((a) => a.content),
  ].join('\n');

  const [productBrain, playbookText] = await Promise.all([
    loadSharedProductBrain({
      companyId: ctx.deal.companyId,
      searchText: searchBlob,
      maxProducts: 5,
      maxAliases: 5,
    }),
    loadPlaybookAndFewShot(
      {
        ...scopedCtx,
        hasInteractiveChatChannel:
          scope === 'whatsapp' || scope === 'line' || (scope === 'all' && ctx.hasInteractiveChatChannel),
      },
      pendingExtMessages.length > 0,
      { includeFewShot: false }
    ),
  ]);

  const { systemInstruction, prompt } = buildOverviewPromptInputs({
    scope,
    dealTopic: ctx.deal.topic,
    scopedCtx,
    productBrainPromptBlock: productBrain.promptBlock,
    playbookText,
    verifiedDeltaBlock: verifiedDelta?.promptBlock ?? null,
  });

  const adapter = aiGateway.getAdapter('GOOGLE_GEMINI');
  const primaryModel = scope === 'all' ? 'gemini-2.5-flash' : 'gemini-3.1-flash-lite';
  const fallbackModel = scope === 'all' ? 'gemini-3.1-flash-lite' : 'gemini-2.5-flash';
  let aiRes;
  try {
    aiRes = await adapter.generateStructured<OverviewLlmResponse>({
      providerKey: 'GOOGLE_GEMINI',
      modelId: primaryModel,
      usageFeature: 'deal_ai_overview',
      secretKey: apiKey,
      systemInstruction,
      prompt,
      schema: AI_OVERVIEW_SCHEMA,
      temperature: 0.2,
      maxOutputTokens: 700,
      timeoutMs: 25000,
    });
  } catch (err) {
    console.warn(`[AI-OVERVIEW] ${primaryModel} failed, trying ${fallbackModel}:`, err);
    aiRes = await adapter.generateStructured<OverviewLlmResponse>({
      providerKey: 'GOOGLE_GEMINI',
      modelId: fallbackModel,
      usageFeature: 'deal_ai_overview',
      secretKey: apiKey,
      systemInstruction,
      prompt,
      schema: AI_OVERVIEW_SCHEMA,
      temperature: 0.2,
      maxOutputTokens: 700,
      timeoutMs: 25000,
    });
  }

  const parsed = aiRes.data;
  const dismissedSet = new Set(
    cached.dismissedUnknownPhrases.map((p) => normalizeAliasPhrase(p)).filter(Boolean)
  );
  const filteredUnknowns = filterUnknownProductTerms({
    rawTerms: (parsed.unknownProducts ?? []).map((u) => ({
      rawPhrase: u.rawPhrase,
      contextNote: u.contextNote ?? null,
    })),
    dismissedNormalizedPhrases: dismissedSet,
    knownAliasNormalizedPhrases: productBrain.knownAliasNormalizedPhrases,
  });

  const overview = mapOverviewResponseToDto({
    scope,
    dealTopic: ctx.deal.topic,
    hasInteractiveChatChannel: ctx.hasInteractiveChatChannel,
    scopedMessages: scopedCtx.externalMessages,
    parsed,
    filteredUnknowns,
  });

  const compactSummaryText = `${overview.leadBeforeHighlight} ${overview.highlightedPhrase} ${overview.leadAfterHighlight}`
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 500);
  const nextRiskLevel = overview.riskLevel === 'NONE' ? null : overview.riskLevel;

  // Anti-poisoning write authority: allow Core Memory goal updates from authoritative Activity/Quotation
  // evidence, single-deal accounts, or explicit human Refresh; block silent overwrites when a deal
  // has zero Activity logs and shares chats across multiple sibling deals.
  const canUpdateCoreGoal = Boolean(
    options?.forceRefresh ||
      humanActivities.length > 0 ||
      ctx.quotations.length > 0 ||
      ctx.siblingOpenDeals.length === 0
  );
  const goalSourceParts = Array.from(
    new Set([
      ...(humanActivities.length > 0 ? ['Activity'] : []),
      ...(ctx.quotations.length > 0 ? ['Quotation'] : []),
      ...(verifiedDelta?.includedChannels ?? []),
    ])
  );
  const goalSourceTag =
    goalSourceParts.length > 0
      ? `${goalSourceParts.join(' + ')} · ${ctx.timing.todayThaiDisplay.split(' (')[0]}`
      : ctx.timing.todayThaiDisplay.split(' (')[0];

  const nextWorkingMemory = mergeDealWorkingMemory(ctx.dealWorkingMemory, {
    dealGoal: parsed.dealGoal ?? null,
    currentSpecs: parsed.currentSpecs ?? null,
    goalSource: goalSourceTag,
    allowGoalOverwrite: canUpdateCoreGoal,
    replaceOpenQuestions: Array.isArray(parsed.openCustomerQuestions)
      ? parsed.openCustomerQuestions
      : [],
  });

  const nextScopedOverviews: Partial<Record<AiOverviewScope, DealAiOverviewDTO>> = {
    ...cached.scopedOverviews,
    [scope]: overview,
  };
  const nextScopedOverviewVersions: Partial<Record<AiOverviewScope, number>> = {
    ...cached.scopedOverviewVersions,
    [scope]: SCOPED_OVERVIEW_CACHE_VERSION,
  };
  const nextScopedFingerprints: Partial<Record<AiOverviewScope, string>> = {
    ...cached.scopedFingerprints,
    ...(scope === 'gmail' && ctx.recentGmailThreads?.[0]
      ? { gmail: `${ctx.recentGmailThreads[0].subject}:${ctx.recentGmailThreads[0].dateIso}` }
      : {}),
  };
  const nextActivityOverview = nextScopedOverviews.activity ?? cached.aiOverview ?? overview;
  const shouldUpdateSummary = scope === 'activity' || scope === 'all';

  await prisma.$transaction(async (tx) => {
    await tx.dealIntelligenceState.upsert({
      where: { opportunityId: dealId },
      update: {
        ...(shouldUpdateSummary ? { summaryText: compactSummaryText } : {}),
        commercialSnapshotJson: {
          aiOverview: nextActivityOverview,
          scopedOverviews: nextScopedOverviews,
          scopedOverviewVersions: nextScopedOverviewVersions,
          scopedFingerprints: nextScopedFingerprints,
          dismissedUnknownPhrases: cached.dismissedUnknownPhrases,
          activitySyncState: cached.activitySyncState,
        } as unknown as Prisma.InputJsonValue,
        ...(shouldUpdateSummary
          ? { openCommitmentsJson: nextWorkingMemory as unknown as Prisma.InputJsonValue }
          : {}),
        ...(shouldUpdateSummary
          ? { riskFlagsJson: (nextRiskLevel ? [nextRiskLevel] : []) as unknown as Prisma.InputJsonValue }
          : {}),
        version: { increment: 1 },
      },
      create: {
        opportunityId: dealId,
        summaryText: shouldUpdateSummary ? compactSummaryText : '',
        commercialSnapshotJson: {
          aiOverview: nextActivityOverview,
          scopedOverviews: nextScopedOverviews,
          scopedOverviewVersions: nextScopedOverviewVersions,
          scopedFingerprints: nextScopedFingerprints,
          dismissedUnknownPhrases: cached.dismissedUnknownPhrases,
          activitySyncState: cached.activitySyncState,
        } as unknown as Prisma.InputJsonValue,
        openCommitmentsJson: (shouldUpdateSummary
          ? nextWorkingMemory
          : EMPTY_SCOPED_MEMORY) as unknown as Prisma.InputJsonValue,
        riskFlagsJson: (shouldUpdateSummary && nextRiskLevel
          ? [nextRiskLevel]
          : []) as unknown as Prisma.InputJsonValue,
      },
    });

    if (pendingExtMessages.length > 0 && scope !== 'all') {
      await tx.externalMessage.updateMany({
        where: { id: { in: pendingExtMessages.map((m) => m.id) } },
        data: { batchStatus: 'PROCESSED', opportunityId: dealId },
      });
    }

    if (nextRiskLevel) {
      await tx.opportunity.updateMany({
        where: { id: dealId },
        data: { aiRiskLevel: nextRiskLevel },
      });
    }
  });

  const companyIdForDream = ctx.deal.companyId;
  if (companyIdForDream && shouldBackgroundRefreshCompanyProfile(ctx.accountProfileLastRefreshedAt)) {
    runOverviewBackgroundJob(async () => {
      await refreshCompanyAiProfile(companyIdForDream).catch(() => {});
    });
  }

  return { success: true, data: overview };
}
