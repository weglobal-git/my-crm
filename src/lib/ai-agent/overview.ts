import 'server-only';

import { after } from 'next/server';
import { Prisma, ProductStatus } from '@prisma/client';
import prisma from '@/lib/prisma';
import { aiGateway } from '@/lib/ai/gateway';
import { GoogleGeminiAdapter } from '@/lib/ai/adapters/gemini';
import {
  invalidateOpportunityReadAccess,
  invalidatePipelineRecipientCache,
  notifyPrivatePipelineUpdate,
  type PipelineActor,
} from '@/lib/pipeline-security';
import { dispatchDashboardInvalidation } from '@/lib/dashboard/dashboard-realtime-server';
import {
  formatBangkokDueDateDisplay,
  isDueDateFulfilled,
  parseDueDateString,
} from '@/lib/business-days';
import { pipelineCardSelect } from '@/lib/pipeline-card-dto';
import { sendWhatsAppTextMessage } from '@/lib/whatsapp/whatsapp-client';
import {
  fetchAccountGmailHistory,
  sendAccountGmailMessage,
} from '@/lib/gmail/account-gmail';
import { formatEmailDraftParagraphs } from '@/lib/plan/core/gmail-helpers';
import {
  normalizeAliasPhrase,
  resolveQuotationAliasWriteStrategy,
  type AiAliasMemoryEntry,
} from '@/lib/quotation/quotation-ai-parser';
import {
  buildDealIntelligenceContext,
  formatDealContextForPrompt,
  formatDealContextSections,
  type DealIntelligenceContext,
} from './context';
import {
  ADVISOR_TERMINAL_TOOL_NAME,
  ADVISOR_TOOL_DECLARATIONS,
  executeAdvisorReadTool,
} from './advisor-tools';
import { runGeminiAdvisorAgentLoop } from './gemini-agent-loop';
import { selectActivePlaybookRulesForPrompt } from './learning-policy';
import { fetchDynamicFewShotPromptBlock } from './memory-consolidator';
import {
  filterUnknownProductTerms,
  matchSharedProductBrain,
  type ProductBrainCatalogItem,
} from './product-brain-policy';
import {
  buildScopedAdvisorDirective,
  mergeDealWorkingMemory,
  type AccountLivingProfile,
  type AccountLivingProfilePatch,
} from './memory-profile';
import {
  applyAccountProfilePatch,
  refreshCompanyAiProfile,
  shouldBackgroundRefreshCompanyProfile,
} from './account-profile';
import { parseAdvisorSlashCommand } from './slash-commands';
import {
  buildAiVerifiedActivityContent,
  computeStepFeedbackScore,
  type AiAdvisorActionType,
  type AiAdvisorAskResponse,
  type AiAdvisorChatMessage,
  type AiAdvisorDraftAction,
  type AiLearningRuleCategory,
  type AiLearningRuleStatus,
  type AiOverviewBullet,
  type AiOverviewScope,
  type AiOverviewSourceKind,
  type AiSourcePreviewItem,
  type CatalogProductPickerOption,
  type DealAiOverviewDTO,
} from './types';

aiGateway.registerAdapter('GOOGLE_GEMINI', new GoogleGeminiAdapter());

const VALID_SOURCES = new Set<AiOverviewSourceKind>([
  'LINE',
  'WHATSAPP',
  'EMAIL',
  'ACTIVITY',
  'QUOTATION',
  'CATALOG',
]);

function runBackgroundJob(task: () => Promise<void> | void) {
  try {
    after(task);
  } catch {
    void Promise.resolve()
      .then(task)
      .catch((err) => {
        console.error('[AI-OVERVIEW-BG-ERROR]', err);
      });
  }
}

function parseJsonObject(val: unknown): Record<string, unknown> {
  if (val && typeof val === 'object' && !Array.isArray(val)) {
    return val as Record<string, unknown>;
  }
  return {};
}

function sanitizeSources(
  raw: unknown,
  allowedScopeSources?: ReadonlySet<AiOverviewSourceKind>
): AiOverviewSourceKind[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<AiOverviewSourceKind>();
  const out: AiOverviewSourceKind[] = [];
  for (const s of raw) {
    const up = typeof s === 'string' ? (s.trim().toUpperCase() as AiOverviewSourceKind) : null;
    if (
      up &&
      VALID_SOURCES.has(up) &&
      (!allowedScopeSources || allowedScopeSources.has(up)) &&
      !seen.has(up)
    ) {
      seen.add(up);
      out.push(up);
    }
  }
  return out.slice(0, 3);
}

const ALLOWED_SOURCES_BY_SCOPE: Record<AiOverviewScope, ReadonlySet<AiOverviewSourceKind>> = {
  activity: new Set<AiOverviewSourceKind>(['ACTIVITY', 'QUOTATION', 'CATALOG']),
  gmail: new Set<AiOverviewSourceKind>(['EMAIL', 'CATALOG']),
  whatsapp: new Set<AiOverviewSourceKind>(['WHATSAPP', 'CATALOG']),
  line: new Set<AiOverviewSourceKind>(['LINE', 'CATALOG']),
};

const SCOPED_OVERVIEW_CACHE_VERSION = 3;

function parseCachedSnapshot(raw: unknown): {
  aiOverview: DealAiOverviewDTO | null;
  scopedOverviews: Partial<Record<AiOverviewScope, DealAiOverviewDTO>>;
  scopedOverviewVersions: Partial<Record<AiOverviewScope, number>>;
  scopedFingerprints: Partial<Record<AiOverviewScope, string>>;
  dismissedUnknownPhrases: string[];
} {
  const obj = parseJsonObject(raw);
  const dismissedUnknownPhrases = Array.isArray(obj.dismissedUnknownPhrases)
    ? obj.dismissedUnknownPhrases.filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
    : [];

  const isValidOverview = (val: unknown): val is DealAiOverviewDTO => {
    if (!val || typeof val !== 'object' || Array.isArray(val)) return false;
    const rec = val as Record<string, unknown>;
    return typeof rec.highlightedPhrase === 'string' || typeof rec.leadBeforeHighlight === 'string';
  };

  const legacyOverview = isValidOverview(obj.aiOverview) ? obj.aiOverview : null;
  const scopedOverviews: Partial<Record<AiOverviewScope, DealAiOverviewDTO>> = {};
  const scopedOverviewVersions: Partial<Record<AiOverviewScope, number>> = {};
  const scopedFingerprints: Partial<Record<AiOverviewScope, string>> = {};
  const rawScoped = parseJsonObject(obj.scopedOverviews);
  const rawVersions = parseJsonObject(obj.scopedOverviewVersions);
  const rawFingerprints = parseJsonObject(obj.scopedFingerprints);
  for (const key of ['activity', 'gmail', 'whatsapp', 'line'] as const) {
    if (isValidOverview(rawScoped[key])) {
      scopedOverviews[key] = rawScoped[key];
    }
    const ver = rawVersions[key];
    if (typeof ver === 'number' && Number.isFinite(ver)) {
      scopedOverviewVersions[key] = ver;
    }
    const fp = rawFingerprints[key];
    if (typeof fp === 'string' && fp.trim()) {
      scopedFingerprints[key] = fp;
    }
  }
  if (!scopedOverviews.activity && legacyOverview) {
    scopedOverviews.activity = legacyOverview;
  }

  return {
    aiOverview: scopedOverviews.activity ?? legacyOverview,
    scopedOverviews,
    scopedOverviewVersions,
    scopedFingerprints,
    dismissedUnknownPhrases,
  };
}

function parseRawExamples(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((v): v is string => typeof v === 'string' && v.trim().length > 0).slice(0, 6);
}

/**
 * Loads live Product Catalog + AI Quick Quote learned aliases (QuotationProductAlias)
 * so AI Overview and Ask Anything share the exact same product brain.
 */
async function loadSharedProductBrain(params: {
  companyId: string | null;
  searchText: string;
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

async function loadPlaybookAndFewShot(
  ctx: DealIntelligenceContext,
  hasNewEventInput: boolean
): Promise<string> {
  const { deal } = ctx;
  const scopeKeys: string[] = ['GLOBAL'];
  if (deal.companyId) scopeKeys.push(`COMPANY:${deal.companyId}`);
  for (const d of deal.owner?.departments ?? []) {
    scopeKeys.push(`DEPT:${d.id}`);
  }

  const [learnedRules, dynamicFewShotBlock] = await Promise.all([
    prisma.agentLearningRule.findMany({
      where: { scopeKey: { in: scopeKeys }, status: 'ACTIVE' },
      orderBy: [{ isPinned: 'desc' }, { lastUsedAt: 'desc' }],
      take: 35,
    }),
    fetchDynamicFewShotPromptBlock({
      companyId: deal.companyId,
      dealType: deal.type,
      hasInteractiveChat: ctx.hasInteractiveChatChannel,
      hasNewEventInput,
    }).catch(() => ''),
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

const AI_OVERVIEW_SCHEMA = {
  type: 'object',
  properties: {
    leadBeforeHighlight: {
      type: 'string',
      description: 'ข้อความเปิดสั้นๆ ก่อนส่วนไฮไลต์ (เช่น "ลูกค้า Sivilai & Paul สอบถามเกี่ยวกับ ")',
    },
    highlightedPhrase: {
      type: 'string',
      description:
        'ประโยคหัวใจสำคัญที่สุด 1 ประโยคที่จะแสดงแถบไฮไลต์สีน้ำเงินแบบ Google AI Overview (กระชับ ชัดเจน)',
    },
    leadAfterHighlight: {
      type: 'string',
      description: 'ข้อความต่อท้ายหลังส่วนไฮไลต์ (ถ้าไม่มีให้ส่งค่าว่าง "")',
    },
    leadSources: {
      type: 'array',
      items: {
        type: 'string',
        enum: ['LINE', 'WHATSAPP', 'EMAIL', 'ACTIVITY', 'QUOTATION', 'CATALOG'],
      },
    },
    sectionHeading: {
      type: 'string',
      description: 'หัวข้อรองภาษาไทยสั้นๆ 1 บรรทัด (เช่น "ประเด็นสำคัญและคำแนะนำสำหรับทีมขาย")',
    },
    bullets: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          label: {
            type: 'string',
            description: 'คำขึ้นต้นตัวหนา 2-4 คำ (เช่น "ความต้องการลูกค้า", "ข้อมูลสินค้า", "ข้อควรเช็กต่อ")',
          },
          text: {
            type: 'string',
            description: 'รายละเอียดกระชับ 1-2 ประโยคที่อ่านจบใน 3 วินาที',
          },
          sources: {
            type: 'array',
            items: {
              type: 'string',
              enum: ['LINE', 'WHATSAPP', 'EMAIL', 'ACTIVITY', 'QUOTATION', 'CATALOG'],
            },
          },
        },
        required: ['label', 'text'],
      },
    },
    closingNote: {
      type: 'string',
      nullable: true,
      description: 'ประโยคสรุปปิดท้ายสั้นๆ 1 บรรทัด เช่น แนวทางถัดไปที่ Sales Advisor แนะนำ (ถ้าไม่จำเป็นส่ง null)',
    },
    unknownProducts: {
      type: 'array',
      description:
        'รายชื่อคำเรียกสินค้าที่ลูกค้าเอ่ยถึงในแชท/บริบท แต่ยังไม่พบในพจนานุกรม AI Quick Quote หรือแค็ตตาล็อกสินค้าที่ให้มา (สูงสุด 2 รายการ — ถ้าพบสินค้าในแค็ตตาล็อกแล้วหรือไม่มีสินค้าที่สงสัยให้ส่ง [])',
      items: {
        type: 'object',
        properties: {
          rawPhrase: { type: 'string' },
          contextNote: { type: 'string', nullable: true },
        },
        required: ['rawPhrase'],
      },
    },
    openCustomerQuestions: {
      type: 'array',
      description:
        'รายการสั้นๆ 0-4 ข้อ ของสิ่งที่ลูกค้ากำลังรอคำตอบหรือข้อมูลสำคัญที่ยังขาดอยู่ในการ์ดนี้ (เช่น "จำนวนขวดต่อลังของสินค้าทดแทน", "สต็อกร้านตัวแทนพัทยาหรือรับที่โรงงาน") — ส่ง [] หากไม่มีคำถามค้าง',
      items: { type: 'string' },
    },
    riskLevel: {
      type: 'string',
      enum: ['NONE', 'WARNING', 'CRITICAL'],
    },
  },
  required: [
    'leadBeforeHighlight',
    'highlightedPhrase',
    'leadAfterHighlight',
    'leadSources',
    'sectionHeading',
    'bullets',
    'unknownProducts',
    'openCustomerQuestions',
    'riskLevel',
  ],
};

interface OverviewLlmResponse {
  leadBeforeHighlight: string;
  highlightedPhrase: string;
  leadAfterHighlight: string;
  leadSources: string[];
  sectionHeading: string;
  bullets: Array<{ label: string; text: string; sources?: string[] }>;
  closingNote?: string | null;
  unknownProducts?: Array<{ rawPhrase: string; contextNote?: string | null }>;
  openCustomerQuestions?: string[];
  riskLevel: 'NONE' | 'WARNING' | 'CRITICAL';
}

/**
 * On-Demand Google-Style AI Overview:
 * - Zero Gemini call if cached overview is fresh and no new PENDING chats arrived.
 * - Synthesizes Activity + Connected Chats (LINE/WhatsApp/Email) + Quotations + Shared Product Brain
 *   into a calm, scannable Sales Advisor overview (NO pushy Step 1/2/3/4 checklists!).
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

  // Ultra-fast 1-query read-only cache probe for card hover prefetch (0 Gemini tokens!)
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

  const [intelligenceRow, latestScopedExtMsg, latestActivity, dealBasic] =
    await Promise.all([
      prisma.dealIntelligenceState.findUnique({
        where: { opportunityId: dealId },
        select: { commercialSnapshotJson: true, updatedAt: true },
      }),
      platformFilter
        ? prisma.externalMessage.findFirst({
            where: {
              thread: { status: 'ACTIVE', platform: platformFilter, OR: threadScopeOr },
            },
            orderBy: { occurredAt: 'desc' },
            select: { id: true, occurredAt: true, batchStatus: true },
          })
        : Promise.resolve(null),
      scope === 'activity'
        ? prisma.activityLog.findFirst({
            where: { opportunityId: dealId, parentId: null, type: 'COMMENT' },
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

  const buildZeroTokenEmptyOverview = (targetScope: AiOverviewScope): DealAiOverviewDTO => {
    const emptyLabel =
      targetScope === 'activity'
        ? 'ยังไม่มีบันทึก Activity ในการ์ดนี้'
        : targetScope === 'gmail'
        ? 'ยังไม่มีประวัติอีเมล Gmail กับลูกค้ารายนี้'
        : targetScope === 'whatsapp'
        ? 'ยังไม่มีข้อความแชทใน WhatsApp'
        : 'ยังไม่มีข้อความในกลุ่ม LINE';
    return {
      scope: targetScope,
      leadBeforeHighlight: `${dealTopicLabel}:`,
      highlightedPhrase: emptyLabel,
      leadAfterHighlight: '',
      leadSources: [
        targetScope === 'activity'
          ? 'ACTIVITY'
          : targetScope === 'gmail'
          ? 'EMAIL'
          : targetScope === 'whatsapp'
          ? 'WHATSAPP'
          : 'LINE',
      ],
      sectionHeading: targetScope === 'activity' ? 'สถานะแท็บ Activity' : 'สถานะช่องทางนี้',
      bullets: [],
      closingNote:
        targetScope === 'activity'
          ? 'ยังไม่มีการอัปเดตความคืบหน้าหรือใบเสนอราคาในแท็บนี้ เมื่อทีมขายบันทึก Activity แล้ว AI Overview จะสรุปให้เฉพาะข้อมูลจริงในการ์ดนี้'
          : targetScope === 'gmail'
          ? 'เมื่อมีอีเมลโต้ตอบเข้ามากับลูกค้า AI Overview จะสรุปประเด็นและคำถามค้างให้อัตโนมัติ'
          : 'เมื่อมีข้อความใหม่เข้ามาในช่องทางนี้ AI Overview จะสรุปให้เฉพาะช่องทางนี้โดยไม่ปนกับแท็บอื่น',
      unknownProducts: [],
      sourcePreviews: [],
      riskLevel: 'NONE',
      generatedAt: new Date().toISOString(),
      hasInteractiveChat: false,
      activeInteractiveChannel: null,
    };
  };

  // Strict 0-token honest empty guard BEFORE checking stale caches:
  // Only run quotation.count if latestActivity is null (saves 1 DB query on active cards!)
  if (scope === 'activity' && !latestActivity) {
    const activityQuotationCount = await prisma.quotation.count({
      where: { opportunityId: dealId },
    });
    if (activityQuotationCount === 0) {
      return { success: true, data: buildZeroTokenEmptyOverview('activity'), cacheHit: true };
    }
  }
  if ((scope === 'whatsapp' || scope === 'line') && !latestScopedExtMsg) {
    return { success: true, data: buildZeroTokenEmptyOverview(scope), cacheHit: true };
  }

  const cached = parseCachedSnapshot(intelligenceRow?.commercialSnapshotJson);
  const cachedScoped = cached.scopedOverviews[scope] ?? null;
  const cachedVersion = cached.scopedOverviewVersions[scope] ?? 0;
  const cachedTimeMs = cachedScoped?.generatedAt
    ? new Date(cachedScoped.generatedAt).getTime()
    : 0;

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
      // Fast 10-minute window (0 Gmail calls); beyond 10m compare real latest email fingerprint (0 Gemini tokens if unchanged!)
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
    return {
      success: false,
      error: 'GOOGLE_GEMINI_API_KEY is not configured.',
    };
  }

  const ctx = await buildDealIntelligenceContext(dealId, { scope });
  if (!ctx) {
    return { success: false, error: 'Deal not found.' };
  }

  const humanActivities = ctx.activities.filter((a) => a.type === 'COMMENT');
  const scopedMessages =
    scope === 'whatsapp'
      ? ctx.externalMessages.filter((m) => m.platform === 'WHATSAPP_COEX')
      : scope === 'line'
      ? ctx.externalMessages.filter((m) => m.platform === 'LINE_GROUP')
      : [];

  // 0-token fast path when a tab/channel has zero real content
  if (
    (scope === 'activity' && humanActivities.length === 0 && ctx.quotations.length === 0) ||
    (scope === 'gmail' && (!ctx.recentGmailThreads || ctx.recentGmailThreads.length === 0)) ||
    (scope === 'whatsapp' && scopedMessages.length === 0) ||
    (scope === 'line' && scopedMessages.length === 0)
  ) {
    return { success: true, data: buildZeroTokenEmptyOverview(scope) };
  }

  const pendingExtMessages = scopedMessages
    .filter((m) => m.batchStatus === 'PENDING')
    .slice()
    .reverse();

  // Strict zero-leak context isolation per tab:
  // Strip cross-channel aiSummaryText, dealWorkingMemory, accountProfile, system logs, and other channels
  // so Activity NEVER leaks LINE/WhatsApp facts and each channel tab summarizes ONLY its own evidence.
  const emptyScopedMemory = {
    openCustomerQuestions: [] as string[],
    knownDealFacts: [] as string[],
    updatedAt: null,
  };
  const emptyAccountProfile: AccountLivingProfile = {
    preferredLanguage: null,
    marketRegion: null,
    buyerType: null,
    communicationStyle: null,
    keyContacts: [],
    preferredProducts: [],
    commercialPreferences: {
      typicalOrderSize: null,
      deliveryPreference: null,
      specialRequirements: [],
    },
    relationshipSummary: null,
    updatedAt: null,
  };
  const latestHumanActivityDate = humanActivities[0]?.createdAt ?? null;
  const scopedActivityTiming =
    scope === 'activity'
      ? {
          ...ctx.timing,
          lastActivityAt: latestHumanActivityDate,
        }
      : ctx.timing;
  const scopedCtx: DealIntelligenceContext =
    scope === 'activity'
      ? {
          ...ctx,
          timing: scopedActivityTiming,
          activities: humanActivities,
          notes: [],
          teamChat: [],
          boundChannels: [],
          externalMessages: [],
          recentGmailThreads: [],
          detectedPhones: [],
          siblingOpenDeals: [],
          aiSummaryText: null,
          dealWorkingMemory: emptyScopedMemory,
          accountProfile: emptyAccountProfile,
        }
      : scope === 'gmail'
      ? {
          ...ctx,
          activities: [],
          notes: [],
          teamChat: [],
          quotations: [],
          boundChannels: [],
          externalMessages: [],
          detectedPhones: [],
          aiSummaryText: null,
          dealWorkingMemory: emptyScopedMemory,
          accountProfile: emptyAccountProfile,
        }
      : scope === 'whatsapp'
      ? {
          ...ctx,
          activities: [],
          notes: [],
          teamChat: [],
          quotations: [],
          boundChannels: ctx.boundChannels.filter((c) => c.platform === 'WHATSAPP_COEX'),
          externalMessages: scopedMessages,
          recentGmailThreads: [],
          aiSummaryText: null,
          dealWorkingMemory: emptyScopedMemory,
          accountProfile: emptyAccountProfile,
        }
      : {
          ...ctx,
          activities: [],
          notes: [],
          teamChat: [],
          quotations: [],
          boundChannels: ctx.boundChannels.filter((c) => c.platform === 'LINE_GROUP'),
          externalMessages: scopedMessages,
          recentGmailThreads: [],
          detectedPhones: [],
          aiSummaryText: null,
          dealWorkingMemory: emptyScopedMemory,
          accountProfile: emptyAccountProfile,
        };

  const searchBlob = [
    ctx.deal.topic,
    ...scopedCtx.externalMessages.slice(0, 15).map((m) => `${m.textContent || ''} ${m.transcriptOrOcr || ''}`),
    ...(scopedCtx.recentGmailThreads ?? []).map((t) => `${t.subject} ${t.snippet}`),
    ...scopedCtx.activities.slice(0, 20).map((a) => a.content),
  ].join('\n');

  const [productBrain, playbookText] = await Promise.all([
    loadSharedProductBrain({
      companyId: ctx.deal.companyId,
      searchText: searchBlob,
    }),
    loadPlaybookAndFewShot(
      { ...scopedCtx, hasInteractiveChatChannel: scope === 'whatsapp' || scope === 'line' },
      pendingExtMessages.length > 0
    ),
  ]);

  const formattedContext = formatDealContextForPrompt(scopedCtx, {
    activityInlineLimit: 900,
    externalInlineLimit: 900,
  });

  const scopeDirective =
    scope === 'activity'
      ? 'โฟกัสเฉพาะแท็บ "Activity" ของการ์ดนี้: สรุปความคืบหน้าจาก Activity Logs, ใบเสนอราคา, Due Date และสถานะดีลเท่านั้น (ไม่ต้องพูดถึงแชทภายนอก เพราะแต่ละช่องทางมี AI Overview แยกของตัวเองแล้ว)'
      : scope === 'gmail'
      ? `โฟกัสเฉพาะแท็บ "Gmail": สรุปสาระสำคัญและคำถามค้างจากอีเมล Gmail ที่เกี่ยวกับดีล "${ctx.deal.topic}" เท่านั้น (คัดแยกอีเมลของโปรเจกต์/การ์ดอื่นออกตาม siblingOpenDeals) พร้อมแนวทางการตอบอีเมล`
      : scope === 'whatsapp'
      ? `โฟกัสเฉพาะแท็บ "WhatsApp": สรุปการสนทนาและความต้องการของลูกค้าในแชท WhatsApp ที่เกี่ยวกับดีล "${ctx.deal.topic}" เท่านั้น (แยกโปรเจกต์อื่นออกตาม siblingOpenDeals) พร้อมคำแนะนำในการตอบ WhatsApp`
      : `โฟกัสเฉพาะแท็บ "LINE (Read-only)": สรุปความเคลื่อนไหวและประเด็นสำคัญจากกลุ่ม LINE ที่เกี่ยวกับดีล "${ctx.deal.topic}" เท่านั้น (แยกเรื่องคุยเล่นหรือโปรเจกต์อื่นออก) พร้อมคำแนะนำที่ทีมขายควรนำไปตอบในแอป LINE`;

  const systemInstruction = `คุณคือ "SB Interlab AI Overview & Sales Advisor" ผู้ช่วยที่ปรึกษาการขายระดับมืออาชีพของโรงงานเครื่องสำอาง OEM/ODM (SB Interlab)
ขอบเขตแท็บปัจจุบัน: ${scopeDirective}

สไตล์การตอบของคุณต้องเหมือน "Google AI Overview" เป๊ะ:
1. สงบ กระชับ สแกนอ่านจบใน 5 วินาที — ห้ามยัดเยียดเป็น Step 1, 2, 3, 4 หรือสั่งให้กดติ๊กถูก
2. สรุปเฉพาะข้อมูลในขอบเขตแท็บปัจจุบัน + แค็ตตาล็อกสินค้าจริง (Shared Product Brain) โดยแปลและสรุปให้ทีมขายอ่านเข้าใจง่ายเป็นภาษาไทย
3. ยึดข้อเท็จจริง 100% ห้ามแต่งราคา จำนวนขวดต่อลัง สต็อก วันส่งมอบ หรือเดาบริบทเองจากชื่อการ์ด/วันที่สร้างการ์ด และห้ามนำเหตุการณ์/รายการสินค้าจากคนละวันหรือคนละแท็บมารวมกัน
4. แยกโปรเจกต์ของลูกค้ารายเดียวกันอย่างเคร่งครัด: หากแชท/เมลมีข้อความคุยเล่นหรือพูดถึงโปรเจกต์อื่นของลูกค้าคนเดียวกัน ให้โฟกัสเฉพาะเรื่องที่เกี่ยวกับการ์ด "${ctx.deal.topic}" เท่านั้น
5. การเชื่อมโยงแค็ตตาล็อกสินค้า (Shared Product Brain):
   - ถ้าลูกค้าถามเรื่องสินค้า (เช่น จำนวนขวดต่อลัง, สูตร, ราคา) และพบสินค้าตรงในแค็ตตาล็อกหรือพจนานุกรม AI Quick Quote ที่ให้มา ให้ระบุตัวเลขจริง (เช่น กี่ชิ้น/ลัง, สูตร) ลงใน Bullet พร้อมแท็กแหล่งข้อมูล CATALOG ทันที
   - ถ้าลูกค้าเอ่ยถึงชื่อ/คำเรียกสินค้าที่ **ไม่พบ** ในแค็ตตาล็อกและพจนานุกรมที่ให้มา ให้ใส่เฉพาะคำเรียกสั้นๆ ตามภาษาต้นฉบับที่ลูกค้าพิมพ์ลงใน unknownProducts (สูงสุด 2 คำ) — ห้ามใส่คำทั่วไปที่ไม่ใช่สินค้า
6. ใส่ bullets ไม่เกิน 3-4 ข้อ ข้อละ 1-2 ประโยคที่ช่วยทีมขายตัดสินใจได้จริง
7. ระบุแหล่งที่มาของแต่ละข้อด้วย tags: LINE, WHATSAPP, EMAIL, ACTIVITY, QUOTATION, CATALOG เฉพาะที่มีข้อมูลจริงในแท็บนี้เท่านั้น`;

  const prompt = `${formattedContext}

=== แค็ตตาล็อกสินค้าจริงและพจนานุกรม AI Quick Quote (Shared Product Brain) ===
${productBrain.promptBlock}

${playbookText ? `=== ความจำ Playbook ของทีม ===\n${playbookText}\n` : ''}
กรุณาสรุปเป็น Google-style AI Overview ตาม JSON Schema`;

  const adapter = aiGateway.getAdapter('GOOGLE_GEMINI');
  let aiRes;
  try {
    aiRes = await adapter.generateStructured<OverviewLlmResponse>({
      providerKey: 'GOOGLE_GEMINI',
      modelId: 'gemini-2.5-flash',
      secretKey: apiKey,
      systemInstruction,
      prompt,
      schema: AI_OVERVIEW_SCHEMA,
      temperature: 0.2,
      timeoutMs: 25000,
    });
  } catch (err) {
    console.warn('[AI-OVERVIEW] gemini-2.5-flash failed, trying flash-lite:', err);
    aiRes = await adapter.generateStructured<OverviewLlmResponse>({
      providerKey: 'GOOGLE_GEMINI',
      modelId: 'gemini-2.5-flash-lite',
      secretKey: apiKey,
      systemInstruction,
      prompt,
      schema: AI_OVERVIEW_SCHEMA,
      temperature: 0.2,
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

  const allowedSources = ALLOWED_SOURCES_BY_SCOPE[scope];

  const bullets: AiOverviewBullet[] = (Array.isArray(parsed.bullets) ? parsed.bullets : [])
    .filter((b) => b && typeof b.text === 'string' && b.text.trim().length > 0)
    .slice(0, 4)
    .map((b) => ({
      label: (b.label || '').trim() || 'ประเด็นสำคัญ',
      text: b.text.trim(),
      sources: sanitizeSources(b.sources, allowedSources),
    }));

  const sourcePreviews: AiSourcePreviewItem[] = scopedCtx.externalMessages
    .slice(0, 10)
    .reverse()
    .map((m): AiSourcePreviewItem => ({
      id: m.id,
      senderType:
        m.senderType === 'STAFF' || m.senderType === 'SYSTEM' ? m.senderType : 'CUSTOMER',
      senderName: m.senderDisplayName || 'Customer',
      text: [m.textContent, m.transcriptOrOcr ? `(OCR/PDF: ${m.transcriptOrOcr})` : '']
        .filter(Boolean)
        .join(' ')
        .slice(0, 500),
      occurredAt: m.occurredAt.toISOString(),
      platform: m.platform,
    }))
    .filter((item) => item.text.length > 0);

  const overview: DealAiOverviewDTO = {
    scope,
    leadBeforeHighlight: (parsed.leadBeforeHighlight || '').trim(),
    highlightedPhrase: (parsed.highlightedPhrase || ctx.deal.topic).trim(),
    leadAfterHighlight: (parsed.leadAfterHighlight || '').trim(),
    leadSources: sanitizeSources(parsed.leadSources, allowedSources),
    sectionHeading: (parsed.sectionHeading || 'สรุปและคำแนะนำจาก Sales Advisor').trim(),
    bullets,
    closingNote: parsed.closingNote?.trim() || null,
    unknownProducts: filteredUnknowns,
    sourcePreviews,
    riskLevel:
      parsed.riskLevel === 'CRITICAL' || parsed.riskLevel === 'WARNING'
        ? parsed.riskLevel
        : 'NONE',
    generatedAt: new Date().toISOString(),
    hasInteractiveChat: scope === 'whatsapp' || scope === 'line',
    activeInteractiveChannel:
      scope === 'whatsapp'
        ? 'WHATSAPP_COEX'
        : scope === 'line'
        ? 'LINE_GROUP'
        : null,
  };

  const compactSummaryText = `${overview.leadBeforeHighlight} ${overview.highlightedPhrase} ${overview.leadAfterHighlight}`
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 500);
  const nextRiskLevel = overview.riskLevel === 'NONE' ? null : overview.riskLevel;

  // Merge fresh openCustomerQuestions into DealWorkingMemory while preserving confirmed deal facts from Sales
  const nextWorkingMemory = mergeDealWorkingMemory(ctx.dealWorkingMemory, {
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
      ? {
          gmail: `${ctx.recentGmailThreads[0].subject}:${ctx.recentGmailThreads[0].dateIso}`,
        }
      : {}),
  };
  const nextActivityOverview = nextScopedOverviews.activity ?? cached.aiOverview ?? overview;

  // Viewing ≠ Handling:
  // Persist per-scope overview snapshot + version + fingerprint and mark consumed external messages PROCESSED (0-token reopen),
  // WITHOUT clearing `hasPendingAiPlan`! Only `activity` scope updates DealIntelligenceState.summaryText & workingMemory
  // so WhatsApp/LINE/Gmail never contaminate the Activity tab.
  await prisma.$transaction(async (tx) => {
    await tx.dealIntelligenceState.upsert({
      where: { opportunityId: dealId },
      update: {
        ...(scope === 'activity' ? { summaryText: compactSummaryText } : {}),
        commercialSnapshotJson: {
          aiOverview: nextActivityOverview,
          scopedOverviews: nextScopedOverviews,
          scopedOverviewVersions: nextScopedOverviewVersions,
          scopedFingerprints: nextScopedFingerprints,
          dismissedUnknownPhrases: cached.dismissedUnknownPhrases,
        } as unknown as Prisma.InputJsonValue,
        ...(scope === 'activity'
          ? { openCommitmentsJson: nextWorkingMemory as unknown as Prisma.InputJsonValue }
          : {}),
        ...(scope === 'activity'
          ? { riskFlagsJson: (nextRiskLevel ? [nextRiskLevel] : []) as unknown as Prisma.InputJsonValue }
          : {}),
        version: { increment: 1 },
      },
      create: {
        opportunityId: dealId,
        summaryText: scope === 'activity' ? compactSummaryText : '',
        commercialSnapshotJson: {
          aiOverview: nextActivityOverview,
          scopedOverviews: nextScopedOverviews,
          scopedOverviewVersions: nextScopedOverviewVersions,
          scopedFingerprints: nextScopedFingerprints,
          dismissedUnknownPhrases: cached.dismissedUnknownPhrases,
        } as unknown as Prisma.InputJsonValue,
        openCommitmentsJson: (scope === 'activity'
          ? nextWorkingMemory
          : emptyScopedMemory) as unknown as Prisma.InputJsonValue,
        riskFlagsJson: (scope === 'activity' && nextRiskLevel
          ? [nextRiskLevel]
          : []) as unknown as Prisma.InputJsonValue,
      },
    });

    if (pendingExtMessages.length > 0) {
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

  // Out-of-band Account Living Profile "Dreaming" when this Company has no profile yet or is stale (> 7 days)
  const companyIdForDream = ctx.deal.companyId;
  if (companyIdForDream && shouldBackgroundRefreshCompanyProfile(ctx.accountProfileLastRefreshedAt)) {
    runBackgroundJob(async () => {
      await refreshCompanyAiProfile(companyIdForDream).catch(() => {});
    });
  }

  return { success: true, data: overview };
}

interface AdvisorAskLlmResponse {
  replyText: string;
  sources?: string[];
  clarifyingQuestions?: string[];
  suggestedNextCommand?: 'reply' | 'activity' | 'todo' | 'due' | null;
  draftAction?: {
    actionType: AiAdvisorActionType;
    title: string;
    draftText: string;
    channel?: 'LINE_GROUP' | 'WHATSAPP_COEX' | 'EMAIL' | null;
    emailTo?: string | null;
    emailCc?: string | null;
    emailSubject?: string | null;
    grade?: 'PROGRESS_27H' | 'OUTREACH_27H' | null;
    dueDateIso?: string | null;
    dueDateReason?: string | null;
  } | null;
  unknownProducts?: Array<{ rawPhrase: string; contextNote?: string | null }>;
  memoryUpdates?: {
    resolvedQuestions?: string[];
    newDealFacts?: string[];
    accountProfilePatch?: AccountLivingProfilePatch | null;
  } | null;
}

const ADVISOR_STATIC_SYSTEM_INSTRUCTION = `คุณคือ "SB Interlab AI Senior Sales Advisor" คู่คิดเชิงกลยุทธ์ประจำการ์ดดีลนี้

กฎเหล็กด้านความแม่นยำและการใช้เครื่องมือ (MANDATORY GROUNDING & JIT TOOL RULES):
1. ห้ามตอบจากข้อความที่ถูกตัดทอนเด็ดขาด (Zero Silent Truncation):
   - หากรายการใน Activity Logs Index, Quotations Index, Team Chat Index หรือ External Messages Index มีป้าย [TRUNCATED +... chars — MUST call ...] หรือ [call get_quotation_details(...)] และคำถามของผู้ใช้เกี่ยวข้องกับรายการนั้น (เช่น ถามรายชื่อสินค้าที่เคยเสนอ, รายละเอียดการเข้าพบ, ราคาในใบเสนอราคา, หรือข้อความแชท/OCR) -> **คุณต้องเรียก tool อ่านข้อมูลฉบับเต็มก่อน (get_activity_details, get_quotation_details, search_deal_messages) แล้วจึงสรุปคำตอบเสมอ!**
   - ห้ามแกล้งทำเป็นว่าพรีวิวที่เห็นคือข้อมูลทั้งหมดเด็ดขาด
2. ห้ามผสมเหตุการณ์จากคนละวันเข้าด้วยกัน (Strict Chronological Attribution):
   - ระบุวันที่และผู้โพสต์กำกับข้อเท็จจริงสำคัญเสมอ
   - หากมีหลายเหตุการณ์คนละวัน (เช่น เข้าพบวันที่ 20/05/2026 มีรายการสินค้า 16 รายการ แต่วันที่ 18/09/2026 บันทึกแค่ว่า "เอาสินค้าไปเสนอใหม่ ยังไม่มี Feedback" โดยไม่ได้ระบุชื่อสินค้า) -> **ต้องแยกสรุปตามวันที่ชัดเจน และแจ้งตรงๆ ว่ารอบวันที่ 18/09/2026 ไม่ได้บันทึกรายชื่อสินค้าไว้ในระบบ** ห้ามนำรายการของวันเก่าไปแปะว่าเป็นของวันใหม่!
3. การตรวจสอบแค็ตตาล็อกสินค้า (Shared Product Brain + Live Catalog Search):
   - อิงข้อเท็จจริง 100% จากข้อมูลการ์ด, Account Living Profile, Deal Working State, แชททุกภาษา (ไทย/อังกฤษ/จีน), และ Catalog — ห้ามแต่งราคา, สต็อก, MOQ หรือจำนวนชิ้นต่อลังเอง
   - หากผู้ใช้ถามถึงสเปก/ราคา/จำนวนชิ้นต่อลังของสินค้าที่ยังไม่ปรากฏใน Shared Product Brain เบื้องต้น ให้เรียก \`search_product_catalog\` เพื่อตรวจจากฐานข้อมูลจริงทันที
   - เมื่อพูดถึงสินค้าหรือสินค้าทดแทน ให้ดึงสเปกจริงจาก Catalog (ขนาด, ชิ้น/ลัง, สูตร, ราคา) มาให้ครบในคำตอบเดียว
4. กฎการแยกขอบเขตเมื่อลูกค้ารายเดียวกันมีหลายการ์ด (Strict Topic-Scoped Isolation):
   - Gmail, WhatsApp และ LINE เป็นช่องทางรวมระดับบริษัท (Account-Shared) ซึ่งอาจมีการคุยหลายโปรเจกต์ในแชทหรือเมลเดียวกัน
   - ยึดหัวข้อการ์ดนี้ + Activity Logs ของการ์ดนี้เป็นแกนหลักเสมอ และใช้รายชื่อ \`siblingOpenDeals\` แยกเรื่องของการ์ดอื่นออก ห้ามนำความคืบหน้าของโปรเจกต์อื่นมาปนกับการ์ดนี้!
5. รูปแบบคำตอบและการส่งผลลัพธ์:
   - ห้ามเขียนคำถามถามต่อซ้ำลงใน \`replyText\` หากใส่ไว้ใน \`clarifyingQuestions\` แล้ว
   - ใส่ \`unknownProducts\` เฉพาะชื่อสินค้าที่ลูกค้าเอ่ยถึงแต่ไม่พบใน Catalog ตามคำต้นฉบับ (สูงสุด 2 รายการ)
   - เมื่อร่างข้อความตอบกลับ (\`actionType = SEND_EXTERNAL_REPLY\`): เลือก \`channel\` ให้ตรงช่องทางจริง (\`EMAIL\` พร้อม \`emailTo\` + \`emailSubject\` สำหรับตอบเมล, \`WHATSAPP_COEX\` สำหรับ WhatsApp, หรือ \`LINE_GROUP\` สำหรับร่างคัดลอกไปวางใน LINE) และสำหรับอีเมล (\`EMAIL\`) ต้องจัดย่อหน้าเว้นบรรทัดว่างให้สวยงามเสมอ (คำทักทาย -> บรรทัดว่าง -> เนื้อหาย่อหน้าสั้นๆ -> บรรทัดว่าง -> คำลงท้าย)
   - เมื่อตรวจสอบข้อมูลครบถ้วนแล้ว ให้เรียกเครื่องมือ \`submit_advisor_response\` เป็นขั้นตอนสุดท้ายเสมอ`;

/**
 * Conversational "Ask anything" Hybrid JIT Tool-Calling Sales Advisor & Pull-Based Action Drafter:
 * - Static Prefix / Dynamic Tail separation maximizes Gemini 2.5 Implicit Context Caching (up to 90% discount).
 * - Thinking Mode + read-only JIT Prisma tools (`get_activity_details`, `get_quotation_details`,
 *   `search_product_catalog`, `search_deal_messages`) eliminate silent truncation and date conflation.
 * - Generates tailor-made editable drafts ONLY when asked, and NEVER executes without explicit human Approve.
 */
export async function askDealAiAdvisorForActor(
  _actor: PipelineActor,
  input: {
    dealId: string;
    question: string;
    history?: AiAdvisorChatMessage[];
    requestedActionType?: AiAdvisorActionType;
  }
): Promise<{ success: boolean; data?: AiAdvisorAskResponse; error?: string }> {
  const apiKey =
    process.env.GOOGLE_GEMINI_API_KEY ||
    process.env.GEMINI_API_KEY ||
    process.env.GOOGLE_API_KEY ||
    '';
  if (!apiKey.trim()) {
    return { success: false, error: 'GOOGLE_GEMINI_API_KEY is not configured.' };
  }

  const ctx = await buildDealIntelligenceContext(input.dealId);
  if (!ctx) {
    return { success: false, error: 'Deal not found.' };
  }

  const searchBlob = [
    input.question,
    ...(input.history ?? []).slice(-4).map((h) => h.text),
    ctx.deal.topic,
    ctx.aiSummaryText || '',
    ...ctx.externalMessages.slice(0, 12).map((m) => `${m.textContent || ''} ${m.transcriptOrOcr || ''}`),
    ...ctx.activities.slice(0, 20).map((a) => a.content),
  ].join('\n');

  const [productBrain, playbookText, intelligenceRow] = await Promise.all([
    loadSharedProductBrain({
      companyId: ctx.deal.companyId,
      searchText: searchBlob,
    }),
    loadPlaybookAndFewShot(ctx, true),
    prisma.dealIntelligenceState.findUnique({
      where: { opportunityId: input.dealId },
      select: { commercialSnapshotJson: true },
    }),
  ]);

  const cached = parseCachedSnapshot(intelligenceRow?.commercialSnapshotJson);
  const { staticPrefix, dynamicTail } = formatDealContextSections(ctx, {
    activityInlineLimit: 500,
    externalInlineLimit: 900,
  });
  const activeInteractiveChannel =
    ctx.boundChannels.find(
      (ch) => ch.platform === 'LINE_GROUP' || ch.platform === 'WHATSAPP_COEX'
    )?.platform ?? null;

  const parsedSlash = parseAdvisorSlashCommand(input.question);
  const effectiveActionType = input.requestedActionType ?? parsedSlash.actionType ?? undefined;
  const effectiveUserInstruction = parsedSlash.command
    ? parsedSlash.instruction || parsedSlash.command.defaultPrompt
    : input.question.trim();

  const recentHistoryText = (input.history ?? [])
    .slice(-8)
    .map((m) => `${m.role === 'user' ? 'Sales' : 'AI Advisor'}: ${m.text.slice(0, 800)}`)
    .join('\n');

  const scopedDirective = buildScopedAdvisorDirective({
    actionType: effectiveActionType,
    slashName: parsedSlash.command?.name ?? null,
    todayBangkokIso: ctx.timing.todayBangkokIso,
  });

  // Stable cacheable prefix (byte-identical across follow-up turns & multi-round tool calls on this card)
  const staticContextPrefix = [
    staticPrefix,
    ...(playbookText ? ['', '=== ความจำ Playbook ของทีม ===', playbookText] : []),
  ].join('\n');

  // Per-turn dynamic tail (clock/working state + question-matched catalog + turn directive + chat history + question)
  const dynamicUserTurn = [
    dynamicTail,
    '',
    '=== แค็ตตาล็อกสินค้าจริงและพจนานุกรม AI Quick Quote (Shared Product Brain เบื้องต้น) ===',
    productBrain.promptBlock,
    '',
    '=== โหมดการทำงานในรอบนี้ ===',
    scopedDirective,
    ...(recentHistoryText ? ['', '=== บทสนทนาก่อนหน้าในห้องนี้ ===', recentHistoryText] : []),
    '',
    parsedSlash.command
      ? `คำสั่งที่ทีมขายเลือก: ${parsedSlash.command.slash} (${effectiveActionType})\nแนวทาง/คำอธิบายจากทีมขาย:`
      : 'คำถาม/คำสั่งล่าสุดจากทีมขาย:',
    '"""',
    effectiveUserInstruction.slice(0, 2000),
    '"""',
    '',
    'ตรวจสอบก่อนตอบ: หากข้อมูลที่เกี่ยวข้องถูกตัดทอน ([TRUNCATED ...]) หรือต้องตรวจรายการสินค้า/ใบเสนอราคา/แค็ตตาล็อกเพิ่มเติม ให้เรียกเครื่องมืออ่านข้อมูลจริงก่อน แล้วปิดท้ายด้วยการเรียก submit_advisor_response',
  ].join('\n');

  const toolScope = {
    dealId: ctx.deal.id,
    companyId: ctx.deal.companyId,
  };

  const loopRes = await runGeminiAdvisorAgentLoop<AdvisorAskLlmResponse>({
    apiKey,
    modelId: 'gemini-2.5-flash',
    fallbackModelId: 'gemini-2.5-flash-lite',
    systemInstruction: ADVISOR_STATIC_SYSTEM_INSTRUCTION,
    staticContextPrefix,
    dynamicUserTurn,
    toolDeclarations: ADVISOR_TOOL_DECLARATIONS,
    terminalToolName: ADVISOR_TERMINAL_TOOL_NAME,
    executeTool: (name, args) => executeAdvisorReadTool(toolScope, name, args),
    maxToolRounds: 3,
    thinkingBudget: 512,
    temperature: 0.2,
    timeoutMs: 35000,
  });

  const parsed = loopRes.data;
  let draftAction: AiAdvisorDraftAction | null = null;
  if (parsed.draftAction && parsed.draftAction.draftText?.trim()) {
    const type = parsed.draftAction.actionType;
    const isValidDueDate =
      type !== 'SET_DUE_DATE' ||
      Boolean(
        parsed.draftAction.dueDateIso &&
          /^\d{4}-\d{2}-\d{2}$/.test(parsed.draftAction.dueDateIso.trim()) &&
          parsed.draftAction.dueDateIso.trim() > ctx.timing.todayBangkokIso
      );

    if (isValidDueDate) {
      const requestedChannel = parsed.draftAction.channel ?? null;
      const inferredChannel =
        type === 'SEND_EXTERNAL_REPLY'
          ? requestedChannel === 'EMAIL' ||
            requestedChannel === 'WHATSAPP_COEX' ||
            requestedChannel === 'LINE_GROUP'
            ? requestedChannel
            : activeInteractiveChannel === 'LINE_GROUP' ||
                activeInteractiveChannel === 'WHATSAPP_COEX'
              ? activeInteractiveChannel
              : null
          : null;
      const fallbackEmail =
        ctx.deal.company?.emails?.[0] ||
        ctx.deal.company?.email ||
        ctx.deal.company?.contacts?.find((c) => c.email)?.email ||
        null;

      const normalizedDraftText =
        inferredChannel === 'EMAIL'
          ? formatEmailDraftParagraphs(parsed.draftAction.draftText)
          : parsed.draftAction.draftText.trim();

      draftAction = {
        actionType: type,
        title: parsed.draftAction.title?.trim() || type,
        draftText: normalizedDraftText,
        channel: inferredChannel,
        emailTo:
          inferredChannel === 'EMAIL'
            ? parsed.draftAction.emailTo?.trim() || fallbackEmail
            : null,
        emailSubject:
          inferredChannel === 'EMAIL'
            ? parsed.draftAction.emailSubject?.trim() || `Re: ${ctx.deal.topic}`
            : null,
        emailMailboxSlot: inferredChannel === 'EMAIL' ? 'primary' : null,
        grade:
          parsed.draftAction.grade === 'OUTREACH_27H' ? 'OUTREACH_27H' : 'PROGRESS_27H',
        dueDateIso: parsed.draftAction.dueDateIso?.trim() || null,
        dueDateReason: parsed.draftAction.dueDateReason?.trim() || null,
      };
    }
  }

  const dismissedSet = new Set(
    cached.dismissedUnknownPhrases.map((p) => normalizeAliasPhrase(p)).filter(Boolean)
  );
  const unknownProducts = filterUnknownProductTerms({
    rawTerms: (parsed.unknownProducts ?? []).map((u) => ({
      rawPhrase: u.rawPhrase,
      contextNote: u.contextNote ?? null,
    })),
    dismissedNormalizedPhrases: dismissedSet,
    knownAliasNormalizedPhrases: productBrain.knownAliasNormalizedPhrases,
  });

  const clarifyingQuestions = Array.isArray(parsed.clarifyingQuestions)
    ? Array.from(
        new Set(
          parsed.clarifyingQuestions
            .filter((q): q is string => typeof q === 'string')
            .map((q) => q.trim())
            .filter((q) => q.length >= 6)
            .map((q) => q.slice(0, 220))
        )
      ).slice(0, 2)
    : [];

  const validCommands = new Set(['reply', 'activity', 'todo', 'due']);
  const suggestedNextCommand =
    !draftAction &&
    typeof parsed.suggestedNextCommand === 'string' &&
    validCommands.has(parsed.suggestedNextCommand)
      ? (parsed.suggestedNextCommand as 'reply' | 'activity' | 'todo' | 'due')
      : null;

  // Active Learning Loop: persist confirmed deal facts, tick off resolved open questions,
  // and merge durable account-level facts in background (0ms latency added to user response!)
  const memUpdates = parsed.memoryUpdates;
  const hasDealMemUpdate = Boolean(
    memUpdates &&
      ((Array.isArray(memUpdates.resolvedQuestions) && memUpdates.resolvedQuestions.length > 0) ||
        (Array.isArray(memUpdates.newDealFacts) && memUpdates.newDealFacts.length > 0))
  );
  const accountPatch = memUpdates?.accountProfilePatch ?? null;

  if (hasDealMemUpdate || (accountPatch && ctx.deal.companyId)) {
    const dealIdForMem = ctx.deal.id;
    const companyIdForMem = ctx.deal.companyId;
    const currentWorkingMem = ctx.dealWorkingMemory;
    runBackgroundJob(async () => {
      try {
        if (hasDealMemUpdate && memUpdates) {
          const nextWorkingMem = mergeDealWorkingMemory(currentWorkingMem, {
            resolvedQuestions: memUpdates.resolvedQuestions,
            newDealFacts: memUpdates.newDealFacts,
          });
          await prisma.dealIntelligenceState.upsert({
            where: { opportunityId: dealIdForMem },
            update: {
              openCommitmentsJson: nextWorkingMem as unknown as Prisma.InputJsonValue,
            },
            create: {
              opportunityId: dealIdForMem,
              openCommitmentsJson: nextWorkingMem as unknown as Prisma.InputJsonValue,
            },
          });
        }
        if (accountPatch && companyIdForMem) {
          await applyAccountProfilePatch(companyIdForMem, accountPatch);
        }
      } catch (err) {
        console.warn('[AI-ADVISOR-MEMORY-UPDATE-WARN]', dealIdForMem, err);
      }
    });
  }

  return {
    success: true,
    data: {
      replyText: (parsed.replyText || '').trim(),
      sources: sanitizeSources(parsed.sources),
      clarifyingQuestions,
      suggestedNextCommand,
      draftAction,
      unknownProducts,
    },
  };
}

/**
 * Executes a single Advisor-drafted action ONLY after explicit human Approve.
 * Also persists a clean APPROVED / EDITED_APPROVED AgentActionStep trace so
 * Layer 4 Dynamic Few-Shot & Layer 2 Memory Consolidator learn from every human edit.
 */
export async function executeDealAiAdvisorActionForActor(
  actor: PipelineActor,
  input: {
    dealId: string;
    actionType: AiAdvisorActionType;
    draftText: string;
    originalDraftText?: string;
    channel?: 'LINE_GROUP' | 'WHATSAPP_COEX' | 'EMAIL' | null;
    emailTo?: string | null;
    emailCc?: string | null;
    emailSubject?: string | null;
    emailMailboxSlot?: 'primary' | 'secondary' | null;
    emailThreadId?: string | null;
    emailInReplyTo?: string | null;
    emailReferences?: string | null;
    grade?: 'PROGRESS_27H' | 'OUTREACH_27H';
    dueDateIso?: string | null;
    dueDateReason?: string | null;
  }
): Promise<{
  success: boolean;
  deliveryNote?: string;
  createdActivityLog?: unknown;
  createdNote?: unknown;
  updatedDeal?: unknown;
  error?: string;
}> {
  const cleanText = (input.draftText || '').trim();
  if (!cleanText) {
    return { success: false, error: 'Draft text cannot be empty.' };
  }

  const deal = await prisma.opportunity.findUnique({
    where: { id: input.dealId },
    select: {
      id: true,
      topic: true,
      ownerId: true,
      companyId: true,
      dueDate: true,
      owner: { select: { id: true, isAiSystemUser: true } },
    },
  });
  if (!deal) return { success: false, error: 'Deal not found.' };

  let createdActivityLog: unknown = null;
  let createdNote: unknown = null;
  let boardDealChanged = false;
  let deliveryNote = 'Completed';

  // Auto-claim if currently held by virtual AI Agent owner
  if (deal.owner?.isAiSystemUser) {
    const claimRes = await prisma.opportunity.updateMany({
      where: { id: deal.id, ownerId: deal.ownerId },
      data: { ownerId: actor.id, aiInboxDepartmentId: null },
    });
    if (claimRes.count > 0) {
      boardDealChanged = true;
      await prisma.activityLog.create({
        data: {
          opportunityId: deal.id,
          userId: actor.id,
          type: 'SYSTEM_UPDATE',
          content: `Ownership claimed from AI Agent by ${actor.name || 'User'}`,
        },
      });
      invalidateOpportunityReadAccess(deal.id);
      invalidatePipelineRecipientCache(deal.id);
    }
  }

  if (input.actionType === 'LOG_ACTIVITY') {
    const content = buildAiVerifiedActivityContent({
      summaryText: cleanText,
      grade: input.grade === 'OUTREACH_27H' ? 'OUTREACH_27H' : 'PROGRESS_27H',
      sourceTag: 'ADVISOR',
    });
    const log = await prisma.activityLog.create({
      data: {
        opportunityId: deal.id,
        userId: actor.id,
        type: 'COMMENT',
        content,
      },
      include: { user: true },
    });
    createdActivityLog = { ...log, replies: [] };
    if (deal.dueDate && isDueDateFulfilled(deal.dueDate, log.createdAt)) {
      await prisma.opportunity.updateMany({
        where: { id: deal.id, dueDate: deal.dueDate },
        data: { dueDate: null },
      });
      boardDealChanged = true;
    }
    deliveryNote = 'Posted to Activity';
  } else if (input.actionType === 'CREATE_TODO') {
    const note = await prisma.note.create({
      data: {
        opportunityId: deal.id,
        authorId: actor.id,
        content: cleanText,
        isPinned: false,
        isCompleted: false,
      },
    });
    createdNote = note;
    deliveryNote = 'Saved to To-Do';
  } else if (input.actionType === 'SET_DUE_DATE') {
    const parsedDate = parseDueDateString((input.dueDateIso || '').trim());
    if (!parsedDate) {
      return { success: false, error: 'Invalid future due date.' };
    }
    await prisma.opportunity.update({
      where: { id: deal.id },
      data: { dueDate: parsedDate },
    });
    const formattedDisplay = formatBangkokDueDateDisplay(parsedDate);
    const dueLog = await prisma.activityLog.create({
      data: {
        opportunityId: deal.id,
        userId: actor.id,
        type: 'COMMENT',
        content: `[DUE DATE: ${formattedDisplay}]\nReason: [PROGRESS_VERIFIED] ${(
          input.dueDateReason || cleanText
        ).trim()}`,
      },
      include: { user: true },
    });
    createdActivityLog = { ...dueLog, replies: [] };
    boardDealChanged = true;
    deliveryNote = `Due date set to ${formattedDisplay}`;
  } else if (input.actionType === 'SEND_EXTERNAL_REPLY') {
    if (input.channel === 'EMAIL') {
      const toAddr = (input.emailTo || '').trim();
      const subjectLine = (input.emailSubject || `Re: ${deal.topic}`).trim();
      if (!toAddr) {
        return { success: false, error: 'Recipient email (To) is required to send via Gmail.' };
      }
      const slot = input.emailMailboxSlot === 'secondary' ? 'secondary' : 'primary';
      const sent = await sendAccountGmailMessage({
        mailboxSlot: slot,
        to: toAddr,
        cc: input.emailCc?.trim() || null,
        subject: subjectLine,
        body: cleanText,
        threadId: input.emailThreadId || null,
        inReplyTo: input.emailInReplyTo || null,
        references: input.emailReferences || null,
      });
      deliveryNote = `Sent via Gmail (${sent.fromEmail})`;
    } else {
      const threadScopeOr = [
        { pinnedOpportunityId: deal.id },
        ...(deal.companyId ? [{ companyId: deal.companyId }] : []),
      ];
      const targetThread = input.channel
        ? await prisma.channelThread.findFirst({
            where: {
              OR: threadScopeOr,
              platform: input.channel,
              status: 'ACTIVE',
            },
            orderBy: [{ lastMessageAt: 'desc' }],
            select: { id: true, platform: true, externalThreadId: true, phoneE164: true },
          })
        : await prisma.channelThread.findFirst({
            where: {
              OR: threadScopeOr,
              platform: { in: ['WHATSAPP_COEX', 'LINE_GROUP'] },
              status: 'ACTIVE',
            },
            orderBy: [{ lastMessageAt: 'desc' }],
            select: { id: true, platform: true, externalThreadId: true, phoneE164: true },
          });

      if (targetThread?.platform === 'LINE_GROUP' || input.channel === 'LINE_GROUP') {
        // LINE Group is strictly read-only to protect LINE OA Push quota (multiplied by member count).
        deliveryNote = 'Copied for LINE (read-only — paste in LINE app to save quota)';
      } else if (targetThread?.platform === 'WHATSAPP_COEX') {
        const targetPhone = targetThread.phoneE164 || targetThread.externalThreadId;
        const waRes = await sendWhatsAppTextMessage(targetPhone, cleanText);
        if (!waRes.ok) {
          return { success: false, error: waRes.error || 'Failed to send WhatsApp message.' };
        }
        const nowTs = new Date();
        await prisma.externalMessage.create({
          data: {
            threadId: targetThread.id,
            externalMessageId: waRes.messageId || `crm_adv_wa_${Date.now()}`,
            direction: 'OUTBOUND_CRM',
            senderType: 'STAFF',
            senderUserId: actor.id,
            senderDisplayName: actor.name || 'Sales',
            messageType: 'TEXT',
            textContent: cleanText,
            opportunityId: deal.id,
            batchStatus: 'PROCESSED',
            occurredAt: nowTs,
          },
        });
        await prisma.channelThread.update({
          where: { id: targetThread.id },
          data: { lastMessageAt: nowTs, lastStaffMessageAt: nowTs },
        });
        deliveryNote = 'Sent to WhatsApp';
      } else {
        deliveryNote = 'Confirmed — ready to copy & send';
      }
    }
  }

  // Persist Layer-1 learning trace so Dynamic Few-Shot & Consolidator learn from human edits!
  const original = (input.originalDraftText || cleanText).trim();
  const wasEdited = Boolean(original && original !== cleanText);
  const payloadKey =
    input.actionType === 'SEND_EXTERNAL_REPLY'
      ? 'replyText'
      : input.actionType === 'LOG_ACTIVITY'
      ? 'summaryText'
      : input.actionType === 'SET_DUE_DATE'
      ? 'dueDateIso'
      : 'content';
  const proposedVal =
    input.actionType === 'SET_DUE_DATE' ? (input.dueDateIso || original) : original;
  const finalVal =
    input.actionType === 'SET_DUE_DATE' ? (input.dueDateIso || cleanText) : cleanText;

  await prisma.agentActionPlan
    .create({
      data: {
        opportunityId: deal.id,
        triggerSource: 'AI_ADVISOR_CHAT',
        summaryHeadline: `Advisor ${input.actionType}`,
        status: 'APPROVED',
        decidedById: actor.id,
        decidedAt: new Date(),
        steps: {
          create: [
            {
              stepOrder: 1,
              actionType: input.actionType,
              requiresHumanConfirm: true,
              title: `Advisor ${input.actionType}`,
              proposedPayloadJson: { [payloadKey]: proposedVal },
              finalPayloadJson: { [payloadKey]: finalVal },
              status: wasEdited ? 'EDITED_APPROVED' : 'APPROVED',
              feedbackScore: computeStepFeedbackScore(true, wasEdited),
            },
          ],
        },
      },
    })
    .catch((err) => console.warn('[AI-ADVISOR-TRACE-WARN]', err));

  // Real human approval of ANY advisor action clears the unread AI red-border indicator
  const aiCleared = await prisma.opportunity
    .updateMany({
      where: { id: deal.id, hasPendingAiPlan: true },
      data: { hasPendingAiPlan: false },
    })
    .then((r) => r.count > 0)
    .catch(() => false);

  const updatedDeal = boardDealChanged
    ? await prisma.opportunity.findUnique({
        where: { id: deal.id },
        select: pipelineCardSelect,
      })
    : undefined;

  runBackgroundJob(async () => {
    try {
      if (aiCleared) {
        await notifyPrivatePipelineUpdate(deal.id, {
          action: 'AI_ACTION_PLAN_UPDATED',
          dealId: deal.id,
          hasPendingAiPlan: false,
          actorId: actor.id,
        }).catch(() => {});
      }
      if (createdActivityLog) {
        await notifyPrivatePipelineUpdate(deal.id, {
          action: 'ACTIVITY_ADDED',
          dealId: deal.id,
          activityLog: createdActivityLog,
        });
      }
      if (createdNote) {
        await notifyPrivatePipelineUpdate(deal.id, {
          action: 'NOTE_ADDED',
          dealId: deal.id,
          note: createdNote,
        });
      }
      if (updatedDeal) {
        await notifyPrivatePipelineUpdate(deal.id, {
          action: 'OPPORTUNITY_UPDATED',
          deal: updatedDeal,
          dealId: deal.id,
          revision: updatedDeal.updatedAt ? new Date(updatedDeal.updatedAt).getTime() : Date.now(),
        });
      }
      if (input.actionType === 'LOG_ACTIVITY') {
        void dispatchDashboardInvalidation({ resources: ['leaderboard'] }).catch(() => {});
      }
    } catch (err) {
      console.error('[AI-ADVISOR-PUSHER-ERROR]', err);
    }
  });

  return {
    success: true,
    deliveryNote,
    createdActivityLog,
    createdNote,
    updatedDeal,
  };
}

/**
 * Intentional 1-click "Mark handled" action for Viewing ≠ Handling:
 * Clears the red-border unread indicator (`hasPendingAiPlan = false`) ONLY when the salesperson
 * explicitly confirms no further action is needed (e.g., customer sent "Thank you" / sticker or handled by phone).
 */
export async function markDealAiHandledForActor(
  actor: PipelineActor,
  dealId: string
): Promise<{ success: boolean; error?: string }> {
  const deal = await prisma.opportunity.findUnique({
    where: { id: dealId },
    select: { id: true },
  });
  if (!deal) return { success: false, error: 'Deal not found.' };

  const boundThreads = await prisma.channelThread.findMany({
    where: { pinnedOpportunityId: dealId, status: 'ACTIVE' },
    select: { id: true },
  });
  const boundThreadIds = boundThreads.map((t) => t.id);

  await prisma.$transaction(async (tx) => {
    await tx.opportunity.updateMany({
      where: { id: dealId, hasPendingAiPlan: true },
      data: { hasPendingAiPlan: false },
    });

    await tx.externalMessage.updateMany({
      where: {
        batchStatus: 'PENDING',
        ...(boundThreadIds.length > 0
          ? { OR: [{ opportunityId: dealId }, { threadId: { in: boundThreadIds } }] }
          : { opportunityId: dealId }),
      },
      data: { batchStatus: 'PROCESSED', opportunityId: dealId },
    });
  });

  runBackgroundJob(async () => {
    await notifyPrivatePipelineUpdate(dealId, {
      action: 'AI_ACTION_PLAN_UPDATED',
      dealId,
      hasPendingAiPlan: false,
      actorId: actor.id,
    }).catch(() => {});
  });

  return { success: true };
}

/**
 * Resolves an unknown product term surfaced by AI Overview / Ask Anything:
 * - MAP_TO_PRODUCT: writes directly into QuotationProductAlias (shared with AI Quick Quote!)
 *   using our Global Overwrite Guard.
 * - NOT_OUR_PRODUCT: marks as non-catalog / OEM inquiry on this deal without polluting
 *   QuotationProductAlias.
 */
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

  // Update cached DealIntelligenceState snapshot so the resolved phrase disappears immediately
  const cached = parseCachedSnapshot(deal.aiIntelligence?.commercialSnapshotJson);
  const nextDismissed =
    input.decision === 'NOT_OUR_PRODUCT'
      ? Array.from(new Set([...cached.dismissedUnknownPhrases, normalizedPhrase])).slice(-30)
      : cached.dismissedUnknownPhrases;

  const nextOverview: DealAiOverviewDTO | null = cached.aiOverview
    ? {
        ...cached.aiOverview,
        unknownProducts: cached.aiOverview.unknownProducts.filter(
          (u) => normalizeAliasPhrase(u.rawPhrase) !== normalizedPhrase
        ),
      }
    : null;

  await prisma.dealIntelligenceState.upsert({
    where: { opportunityId: deal.id },
    update: {
      commercialSnapshotJson: {
        aiOverview: nextOverview,
        dismissedUnknownPhrases: nextDismissed,
      } as unknown as Prisma.InputJsonValue,
    },
    create: {
      opportunityId: deal.id,
      commercialSnapshotJson: {
        aiOverview: nextOverview,
        dismissedUnknownPhrases: nextDismissed,
      } as unknown as Prisma.InputJsonValue,
    },
  });

  return { success: true, savedScope };
}
