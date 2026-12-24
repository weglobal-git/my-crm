import 'server-only';

import { Prisma, ProductStatus } from '@prisma/client';
import prisma from '@/lib/prisma';
import type { PipelineActor } from '@/lib/pipeline-security';
import {
  normalizeAliasPhrase,
  resolveQuotationAliasWriteStrategy,
  type AiAliasMemoryEntry,
} from '@/lib/quotation/quotation-ai-parser';
import type { DealIntelligenceContext } from '../context';
import { selectActivePlaybookRulesForPrompt } from '../learning-policy';
import { fetchDynamicFewShotPromptBlock } from '../memory-consolidator';
import {
  matchSharedProductBrain,
  type ProductBrainCatalogItem,
} from '../product-brain-policy';
import type {
  AiLearningRuleCategory,
  AiLearningRuleStatus,
  CatalogProductPickerOption,
  DealAiOverviewDTO,
} from '../types';
import { parseCachedSnapshot, parseRawExamples } from './snapshot-codec';

/**
 * Loads live Product Catalog + AI Quick Quote learned aliases (QuotationProductAlias)
 * so AI Overview and Ask Anything share the exact same product brain.
 */
export async function loadSharedProductBrain(params: {
  companyId: string | null;
  searchText: string;
  maxProducts?: number;
  maxAliases?: number;
}) {
  const scopeKeys = params.companyId ? [params.companyId, 'GLOBAL'] : ['GLOBAL'];

  const [rawProducts, rawAliases] = await Promise.all([
    prisma.product.findMany({
      where: { status: ProductStatus.AVAILABLE },
      orderBy: { name: 'asc' },
      select: {
        id: true,
        name: true,
        brand: true,
        category: true,
        description: true,
        cartonQuantity: true,
        variants: {
          where: { status: ProductStatus.AVAILABLE },
          orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
          select: {
            id: true,
            formula: true,
            fullName: true,
            thaiName: true,
            price: true,
          },
        },
      },
    }),
    prisma.quotationProductAlias.findMany({
      where: { scopeKey: { in: scopeKeys } },
      orderBy: [{ usageCount: 'desc' }, { lastUsedAt: 'desc' }],
      take: 300,
    }),
  ]);

  const catalog: ProductBrainCatalogItem[] = rawProducts
    .filter((p) => p.variants.length > 0)
    .map((p) => ({
      id: p.id,
      name: p.name,
      brand: p.brand,
      category: p.category,
      description: p.description,
      cartonQuantity: p.cartonQuantity,
      variants: p.variants.map((v) => ({
        id: v.id,
        formula: v.formula?.trim() || v.fullName || 'Standard',
        fullName: v.fullName,
        thaiName: v.thaiName,
        price: v.price,
      })),
    }));

  const aliases: AiAliasMemoryEntry[] = rawAliases.map((a) => ({
    id: a.id,
    scopeKey: a.scopeKey,
    companyId: a.companyId,
    normalizedPhrase: a.normalizedPhrase,
    rawExamples: parseRawExamples(a.rawExamples),
    productId: a.productId,
    variantId: a.variantId,
    defaultUnitType:
      a.defaultUnitType === 'UNIT'
        ? 'UNIT'
        : a.defaultUnitType === 'CARTON'
        ? 'CARTON'
        : null,
    usageCount: a.usageCount,
    rejectCount: a.rejectCount,
    lastUsedAt: a.lastUsedAt.toISOString(),
  }));

  const matched = matchSharedProductBrain({
    searchText: params.searchText,
    companyId: params.companyId,
    catalog,
    aliases,
    maxProducts: params.maxProducts,
    maxAliases: params.maxAliases,
  });

  return {
    catalog,
    aliases,
    knownAliasNormalizedPhrases: new Set(aliases.map((a) => a.normalizedPhrase)),
    ...matched,
  };
}

/**
 * Compact catalog list for the inline unknown-product mapper inside AI Overview.
 */
export async function listCatalogOptionsForProductBrain(): Promise<CatalogProductPickerOption[]> {
  const products = await prisma.product.findMany({
    where: { status: ProductStatus.AVAILABLE },
    orderBy: { name: 'asc' },
    select: {
      id: true,
      name: true,
      brand: true,
      cartonQuantity: true,
      variants: {
        where: { status: ProductStatus.AVAILABLE },
        orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
        select: { id: true, formula: true, fullName: true, price: true },
      },
    },
  });

  return products
    .filter((p) => p.variants.length > 0)
    .map((p) => ({
      productId: p.id,
      productName: p.name,
      brand: p.brand,
      cartonQuantity: p.cartonQuantity,
      variants: p.variants.map((v) => ({
        id: v.id,
        formula: v.formula?.trim() || v.fullName || 'Standard',
        price: v.price,
      })),
    }));
}

export async function loadPlaybookAndFewShot(
  ctx: DealIntelligenceContext,
  hasNewEventInput: boolean,
  options?: { includeFewShot?: boolean }
): Promise<string> {
  const { deal } = ctx;
  const scopeKeys: string[] = ['GLOBAL'];
  if (deal.companyId) scopeKeys.push(`COMPANY:${deal.companyId}`);
  for (const d of deal.owner?.departments ?? []) {
    scopeKeys.push(`DEPT:${d.id}`);
  }
  const includeFewShot = options?.includeFewShot ?? true;

  const [learnedRules, dynamicFewShotBlock] = await Promise.all([
    prisma.agentLearningRule.findMany({
      where: { scopeKey: { in: scopeKeys }, status: 'ACTIVE' },
      orderBy: [{ isPinned: 'desc' }, { lastUsedAt: 'desc' }],
      take: 35,
    }),
    includeFewShot
      ? fetchDynamicFewShotPromptBlock({
          companyId: deal.companyId,
          dealType: deal.type,
          hasInteractiveChat: ctx.hasInteractiveChatChannel,
          hasNewEventInput,
        }).catch(() => '')
      : Promise.resolve(''),
  ]);

  const { positiveRules, negativeRules } = selectActivePlaybookRulesForPrompt(
    learnedRules.map((r) => ({
      ...r,
      category: r.category as AiLearningRuleCategory,
      status: r.status as AiLearningRuleStatus,
    })),
    { maxPositive: 10, maxNegative: 5 }
  );

  const parts: string[] = [];
  if (positiveRules.length > 0) {
    parts.push(
      `กฎ Playbook ที่ทีมยืนยันแล้ว:\n${positiveRules
        .map((r) => `- [${r.scopeKey}/${r.category}] ${r.instructionText}`)
        .join('\n')}`
    );
  }
  if (negativeRules.length > 0) {
    parts.push(
      `สิ่งที่ห้ามทำซ้ำ:\n${negativeRules.map((r) => `- ${r.instructionText}`).join('\n')}`
    );
  }
  if (dynamicFewShotBlock) {
    parts.push(dynamicFewShotBlock);
  }
  return parts.join('\n\n');
}

export async function resolveDealUnknownProductForActor(
  actor: PipelineActor,
  input: {
    dealId: string;
    rawPhrase: string;
    decision: 'MAP_TO_PRODUCT' | 'NOT_OUR_PRODUCT';
    productId?: string | null;
    variantId?: string | null;
    scope?: 'GLOBAL' | 'CUSTOMER';
  }
): Promise<{ success: boolean; savedScope?: 'GLOBAL' | 'CUSTOMER'; error?: string }> {
  const cleanPhrase = (input.rawPhrase || '').trim();
  const normalizedPhrase = normalizeAliasPhrase(cleanPhrase);
  if (!normalizedPhrase || normalizedPhrase.length < 2) {
    return { success: false, error: 'Product phrase is too short.' };
  }

  const deal = await prisma.opportunity.findUnique({
    where: { id: input.dealId },
    select: {
      id: true,
      companyId: true,
      aiIntelligence: { select: { commercialSnapshotJson: true } },
    },
  });
  if (!deal) return { success: false, error: 'Deal not found.' };

  let savedScope: 'GLOBAL' | 'CUSTOMER' | undefined;

  if (input.decision === 'MAP_TO_PRODUCT') {
    if (!input.productId) {
      return { success: false, error: 'Please select a product from the catalog.' };
    }
    const product = await prisma.product.findUnique({
      where: { id: input.productId },
      select: { id: true, variants: { select: { id: true } } },
    });
    if (!product) {
      return { success: false, error: 'Selected product not found in catalog.' };
    }

    const validVariantId =
      input.variantId && product.variants.some((v) => v.id === input.variantId)
        ? input.variantId
        : null;

    const requestedScope = input.scope === 'CUSTOMER' && deal.companyId ? 'CUSTOMER' : 'GLOBAL';
    const existingGlobal =
      requestedScope === 'GLOBAL'
        ? await prisma.quotationProductAlias.findUnique({
            where: {
              scopeKey_normalizedPhrase: {
                scopeKey: 'GLOBAL',
                normalizedPhrase,
              },
            },
            select: { productId: true, variantId: true, usageCount: true },
          })
        : null;

    const strategy = resolveQuotationAliasWriteStrategy({
      requestedScope,
      companyId: deal.companyId,
      nextProductId: product.id,
      nextVariantId: validVariantId,
      existingGlobalAlias: existingGlobal,
    });

    const now = new Date();
    const existing = await prisma.quotationProductAlias.findUnique({
      where: {
        scopeKey_normalizedPhrase: {
          scopeKey: strategy.targetScopeKey,
          normalizedPhrase,
        },
      },
    });

    if (existing) {
      const isSame =
        existing.productId === product.id && existing.variantId === validVariantId;
      const prevExamples = parseRawExamples(existing.rawExamples);
      const nextExamples = isSame
        ? prevExamples.includes(cleanPhrase)
          ? prevExamples
          : [cleanPhrase, ...prevExamples].slice(0, 5)
        : [cleanPhrase];
      await prisma.quotationProductAlias.update({
        where: { id: existing.id },
        data: {
          productId: product.id,
          variantId: validVariantId,
          rawExamples: nextExamples as unknown as Prisma.InputJsonValue,
          usageCount: isSame ? existing.usageCount + 1 : 1,
          rejectCount: isSame ? existing.rejectCount : 0,
          lastUsedAt: now,
        },
      });
    } else {
      await prisma.quotationProductAlias.create({
        data: {
          scopeKey: strategy.targetScopeKey,
          companyId: strategy.targetCompanyId,
          normalizedPhrase,
          rawExamples: [cleanPhrase] as unknown as Prisma.InputJsonValue,
          productId: product.id,
          variantId: validVariantId,
          usageCount: 1,
          rejectCount: 0,
          createdById: actor.id,
          lastUsedAt: now,
        },
      });
    }

    savedScope = strategy.targetScopeKey === 'GLOBAL' ? 'GLOBAL' : 'CUSTOMER';
  }

  const cached = parseCachedSnapshot(deal.aiIntelligence?.commercialSnapshotJson);
  const nextDismissed =
    input.decision === 'NOT_OUR_PRODUCT'
      ? Array.from(new Set([...cached.dismissedUnknownPhrases, normalizedPhrase])).slice(-30)
      : cached.dismissedUnknownPhrases;

  const stripPhrase = (ov: DealAiOverviewDTO | null): DealAiOverviewDTO | null =>
    ov
      ? {
          ...ov,
          unknownProducts: ov.unknownProducts.filter(
            (u) => normalizeAliasPhrase(u.rawPhrase) !== normalizedPhrase
          ),
        }
      : null;

  const nextScoped = Object.fromEntries(
    Object.entries(cached.scopedOverviews).map(([k, v]) => [k, v ? stripPhrase(v) : v])
  );

  await prisma.dealIntelligenceState.upsert({
    where: { opportunityId: deal.id },
    update: {
      commercialSnapshotJson: {
        aiOverview: stripPhrase(cached.aiOverview),
        scopedOverviews: nextScoped,
        scopedOverviewVersions: cached.scopedOverviewVersions,
        scopedFingerprints: cached.scopedFingerprints,
        dismissedUnknownPhrases: nextDismissed,
        activitySyncState: cached.activitySyncState,
      } as unknown as Prisma.InputJsonValue,
    },
    create: {
      opportunityId: deal.id,
      commercialSnapshotJson: {
        aiOverview: stripPhrase(cached.aiOverview),
        scopedOverviews: nextScoped,
        scopedOverviewVersions: cached.scopedOverviewVersions,
        scopedFingerprints: cached.scopedFingerprints,
        dismissedUnknownPhrases: nextDismissed,
        activitySyncState: cached.activitySyncState,
      } as unknown as Prisma.InputJsonValue,
    },
  });

  return { success: true, savedScope };
}
