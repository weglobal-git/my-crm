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
import { pushLineText } from '@/lib/line/line-messaging';
import { sendWhatsAppTextMessage } from '@/lib/whatsapp/whatsapp-client';
import {
  normalizeAliasPhrase,
  resolveQuotationAliasWriteStrategy,
  type AiAliasMemoryEntry,
} from '@/lib/quotation/quotation-ai-parser';
import {
  buildDealIntelligenceContext,
  formatDealContextForPrompt,
  type DealIntelligenceContext,
} from './context';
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

function sanitizeSources(raw: unknown): AiOverviewSourceKind[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<AiOverviewSourceKind>();
  const out: AiOverviewSourceKind[] = [];
  for (const s of raw) {
    const up = typeof s === 'string' ? (s.trim().toUpperCase() as AiOverviewSourceKind) : null;
    if (up && VALID_SOURCES.has(up) && !seen.has(up)) {
      seen.add(up);
      out.push(up);
    }
  }
  return out.slice(0, 3);
}

function parseCachedSnapshot(raw: unknown): {
  aiOverview: DealAiOverviewDTO | null;
  dismissedUnknownPhrases: string[];
} {
  const obj = parseJsonObject(raw);
  const dismissedUnknownPhrases = Array.isArray(obj.dismissedUnknownPhrases)
    ? obj.dismissedUnknownPhrases.filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
    : [];

  const ov = obj.aiOverview;
  if (!ov || typeof ov !== 'object' || Array.isArray(ov)) {
    return { aiOverview: null, dismissedUnknownPhrases };
  }
  const rec = ov as Record<string, unknown>;
  if (typeof rec.highlightedPhrase !== 'string' && typeof rec.leadBeforeHighlight !== 'string') {
    return { aiOverview: null, dismissedUnknownPhrases };
  }

  return {
    aiOverview: rec as unknown as DealAiOverviewDTO,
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
  options?: { forceRefresh?: boolean }
): Promise<{ success: boolean; data?: DealAiOverviewDTO | null; error?: string }> {
  const [intelligenceRow, boundThreads] = await Promise.all([
    prisma.dealIntelligenceState.findUnique({
      where: { opportunityId: dealId },
      select: { commercialSnapshotJson: true, updatedAt: true },
    }),
    prisma.channelThread.findMany({
      where: { pinnedOpportunityId: dealId, status: 'ACTIVE' },
      select: { id: true, platform: true },
    }),
  ]);

  const boundThreadIds = boundThreads.map((t) => t.id);
  const [pendingExtCount, latestActivity] = await Promise.all([
    prisma.externalMessage.count({
      where: {
        batchStatus: 'PENDING',
        ...(boundThreadIds.length > 0
          ? { OR: [{ opportunityId: dealId }, { threadId: { in: boundThreadIds } }] }
          : { opportunityId: dealId }),
      },
    }),
    prisma.activityLog.findFirst({
      where: { opportunityId: dealId, parentId: null, type: 'COMMENT' },
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true },
    }),
  ]);

  const cached = parseCachedSnapshot(intelligenceRow?.commercialSnapshotJson);
  const cachedTimeMs = cached.aiOverview?.generatedAt
    ? new Date(cached.aiOverview.generatedAt).getTime()
    : 0;
  const hasNewerActivity = Boolean(
    latestActivity && cachedTimeMs > 0 && latestActivity.createdAt.getTime() > cachedTimeMs
  );

  // Instant 0-token cache hit when nothing changed since last overview
  if (
    !options?.forceRefresh &&
    cached.aiOverview &&
    pendingExtCount === 0 &&
    !hasNewerActivity
  ) {
    return { success: true, data: cached.aiOverview };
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

  const ctx = await buildDealIntelligenceContext(dealId);
  if (!ctx) {
    return { success: false, error: 'Deal not found.' };
  }

  const pendingExtMessages = ctx.externalMessages
    .filter((m) => m.batchStatus === 'PENDING')
    .slice()
    .reverse();

  const searchBlob = [
    ctx.deal.topic,
    ctx.aiSummaryText || '',
    ...ctx.externalMessages.slice(0, 15).map((m) => `${m.textContent || ''} ${m.transcriptOrOcr || ''}`),
    ...ctx.activities.slice(0, 8).map((a) => a.content),
  ].join('\n');

  const [productBrain, playbookText] = await Promise.all([
    loadSharedProductBrain({
      companyId: ctx.deal.companyId,
      searchText: searchBlob,
    }),
    loadPlaybookAndFewShot(ctx, pendingExtMessages.length > 0),
  ]);

  const formattedContext = formatDealContextForPrompt(ctx);
  const activeInteractiveChannel =
    ctx.boundChannels.find(
      (ch) => ch.platform === 'LINE_GROUP' || ch.platform === 'WHATSAPP_COEX'
    )?.platform ?? null;

  const systemInstruction = `คุณคือ "SB Interlab AI Overview & Sales Advisor" ผู้ช่วยที่ปรึกษาการขายระดับมืออาชีพของโรงงานเครื่องสำอาง OEM/ODM (SB Interlab)
สไตล์การตอบของคุณต้องเหมือน "Google AI Overview" เป๊ะ:
1. สงบ กระชับ สแกนอ่านจบใน 5 วินาที — ห้ามยัดเยียดเป็น Step 1, 2, 3, 4 หรือสั่งให้กดติ๊กถูก
2. สรุปสถานการณ์จริงล่าสุดของการ์ดจากประวัติ Activity + แชททุกภาษา (ไทย / อังกฤษ / จีนตัวย่อ-ตัวเต็ม จาก LINE / WhatsApp / Email) + ใบเสนอราคา + แค็ตตาล็อกสินค้าจริง (Shared Product Brain) โดยแปลและสรุปให้ทีมขายอ่านเข้าใจง่ายเป็นภาษาไทย
3. ยึดข้อเท็จจริง 100% ห้ามแต่งราคา จำนวนขวดต่อลัง สต็อก หรือวันส่งมอบเอง
4. แยกโปรเจกต์ของลูกค้ารายเดียวกันอย่างเคร่งครัด: หากแชทมีข้อความคุยเล่นหรือพูดถึงโปรเจกต์อื่นของลูกค้าคนเดียวกัน ให้โฟกัสเฉพาะเรื่องที่เกี่ยวกับการ์ดนี้เท่านั้น
5. การเชื่อมโยงแค็ตตาล็อกสินค้า (Shared Product Brain):
   - ถ้าลูกค้าถามเรื่องสินค้า (เช่น จำนวนขวดต่อลัง, สูตร, ราคา) และพบสินค้าตรงในแค็ตตาล็อกหรือพจนานุกรม AI Quick Quote ที่ให้มา ให้ระบุตัวเลขจริง (เช่น กี่ชิ้น/ลัง, สูตร) ลงใน Bullet พร้อมแท็กแหล่งข้อมูล CATALOG ทันที
   - ถ้าลูกค้าเอ่ยถึงชื่อ/คำเรียกสินค้าที่ **ไม่พบ** ในแค็ตตาล็อกและพจนานุกรมที่ให้มา ให้ใส่เฉพาะคำเรียกสั้นๆ ตามภาษาต้นฉบับที่ลูกค้าพิมพ์ (เช่น "Aloe Vera oil" หรือคำที่ลูกค้าใช้จริง) ลงใน unknownProducts เพื่อให้ทีมช่วยระบุ (สูงสุด 2 คำ) — ห้ามใส่คำทั่วไปที่ไม่ใช่สินค้า
6. ใส่ bullets ไม่เกิน 3-4 ข้อ ข้อละ 1-2 ประโยคที่ช่วยทีมขายตัดสินใจได้จริง (เช่น ความต้องการลูกค้า, ข้อมูลสินค้าจาก Catalog, ข้อแนะนำจาก Sales Advisor)
7. ระบุแหล่งที่มาของแต่ละข้อด้วย tags: LINE, WHATSAPP, EMAIL, ACTIVITY, QUOTATION, CATALOG เฉพาะที่มีข้อมูลจริงเท่านั้น`;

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

  const bullets: AiOverviewBullet[] = (Array.isArray(parsed.bullets) ? parsed.bullets : [])
    .filter((b) => b && typeof b.text === 'string' && b.text.trim().length > 0)
    .slice(0, 4)
    .map((b) => ({
      label: (b.label || '').trim() || 'ประเด็นสำคัญ',
      text: b.text.trim(),
      sources: sanitizeSources(b.sources),
    }));

  const sourcePreviews: AiSourcePreviewItem[] = ctx.externalMessages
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
    leadBeforeHighlight: (parsed.leadBeforeHighlight || '').trim(),
    highlightedPhrase: (parsed.highlightedPhrase || ctx.deal.topic).trim(),
    leadAfterHighlight: (parsed.leadAfterHighlight || '').trim(),
    leadSources: sanitizeSources(parsed.leadSources),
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
    hasInteractiveChat: ctx.hasInteractiveChatChannel,
    activeInteractiveChannel:
      activeInteractiveChannel === 'LINE_GROUP' || activeInteractiveChannel === 'WHATSAPP_COEX'
        ? activeInteractiveChannel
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

  // Viewing ≠ Handling:
  // Persist overview snapshot + working memory and mark consumed external messages PROCESSED (0-token reopen),
  // WITHOUT clearing `hasPendingAiPlan`! Red border clears ONLY on real human handling or explicit Mark Handled.
  await prisma.$transaction(async (tx) => {
    await tx.dealIntelligenceState.upsert({
      where: { opportunityId: dealId },
      update: {
        summaryText: compactSummaryText,
        commercialSnapshotJson: {
          aiOverview: overview,
          dismissedUnknownPhrases: cached.dismissedUnknownPhrases,
        } as unknown as Prisma.InputJsonValue,
        openCommitmentsJson: nextWorkingMemory as unknown as Prisma.InputJsonValue,
        riskFlagsJson: (nextRiskLevel ? [nextRiskLevel] : []) as unknown as Prisma.InputJsonValue,
        version: { increment: 1 },
      },
      create: {
        opportunityId: dealId,
        summaryText: compactSummaryText,
        commercialSnapshotJson: {
          aiOverview: overview,
          dismissedUnknownPhrases: cached.dismissedUnknownPhrases,
        } as unknown as Prisma.InputJsonValue,
        openCommitmentsJson: nextWorkingMemory as unknown as Prisma.InputJsonValue,
        riskFlagsJson: (nextRiskLevel ? [nextRiskLevel] : []) as unknown as Prisma.InputJsonValue,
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

const AI_ADVISOR_ASK_SCHEMA = {
  type: 'object',
  properties: {
    replyText: {
      type: 'string',
      description:
        'คำตอบของ Senior Sales Advisor ภาษาเดียวกับที่ผู้ใช้ถาม (กระชับ ชัดเจน เป็นมืออาชีพ ยึดข้อมูลจริงจากบริบทและแค็ตตาล็อก — หากอ้างถึงสินค้าต้องระบุสเปกสำคัญที่มีในแค็ตตาล็อกเช่น ขนาด/จำนวนชิ้นต่อลัง/สูตร/ราคาให้ครบในทีเดียว ไม่ต้องใส่คำถามถามต่อซ้ำในช่องนี้ถ้าใส่ใน clarifyingQuestions แล้ว)',
    },
    sources: {
      type: 'array',
      items: {
        type: 'string',
        enum: ['LINE', 'WHATSAPP', 'EMAIL', 'ACTIVITY', 'QUOTATION', 'CATALOG'],
      },
    },
    clarifyingQuestions: {
      type: 'array',
      description:
        'คำถามสั้นๆ 0-2 ข้อ เฉพาะเรื่องที่ "จำเป็นต้องรู้จริงๆ" เพื่อปิดช่องว่างก่อนตอบลูกค้าหรือเดินดีลต่อ (เช่น ขนาด/สินค้าทดแทนที่จะเสนอ, สต็อกร้านตัวแทนหรือรับที่โรงงาน, ราคา/เงื่อนไขจัดส่งที่ยังไม่ชัด) — ห้ามถามเรื่องที่มีคำตอบอยู่แล้วในแชท/แค็ตตาล็อก/ประวัติสนทนา และส่ง [] ทันทีหากข้อมูลครบแล้วหรือเป็นคำถามเช็กข้อมูลธรรมดาที่ไม่ต้องตัดสินใจต่อ',
      items: { type: 'string' },
    },
    suggestedNextCommand: {
      type: 'string',
      nullable: true,
      enum: ['reply', 'activity', 'todo', 'due'],
      description:
        'คำสั่งถัดไปที่เหมาะที่สุดหลังจบรอบนี้ (เช่น "reply" ถ้ารอตอบลูกค้า, "todo" ถ้าต้องเช็กสต็อก/โทรหาตัวแทนก่อน) — ส่ง null หากสร้าง draftAction ไปแล้วหรือไม่มีความจำเป็น',
    },
    draftAction: {
      type: 'object',
      nullable: true,
      description:
        'ส่งเฉพาะเมื่อผู้ใช้เรียกใช้คำสั่ง /reply, /activity, /todo, /due หรือสั่งชัดเจนให้ช่วยร่าง/ลง Activity, สร้าง To-Do, ตั้ง Due Date หรือร่างข้อความตอบลูกค้าเท่านั้น (ห้ามส่งเองหากผู้ใช้แค่แจ้งข้อมูลหรือถามคำถามทั่วไป!)',
      properties: {
        actionType: {
          type: 'string',
          enum: ['LOG_ACTIVITY', 'CREATE_TODO', 'SEND_EXTERNAL_REPLY', 'SET_DUE_DATE'],
        },
        title: {
          type: 'string',
          description: 'หัวข้อสั้นๆ ของร่างนี้ (เช่น "Activity Update Draft", "To-Do Task Draft", "Customer Reply Draft")',
        },
        draftText: {
          type: 'string',
          description:
            'ข้อความที่ร่างขึ้นมาโดยเฉพาะให้เหมาะกับประเภทงานนั้น (เช่น Activity Log แบบสั้นกระชับ, To-Do ที่ลงมือทำได้ทันที, หรือข้อความตอบกลับลูกค้าภาษาเดียวกับลูกค้า)',
        },
        grade: {
          type: 'string',
          enum: ['PROGRESS_27H', 'OUTREACH_27H'],
          nullable: true,
        },
        dueDateIso: {
          type: 'string',
          nullable: true,
          description: 'YYYY-MM-DD ในอนาคต เฉพาะเมื่อ actionType = SET_DUE_DATE',
        },
        dueDateReason: {
          type: 'string',
          nullable: true,
        },
      },
      required: ['actionType', 'title', 'draftText'],
    },
    unknownProducts: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          rawPhrase: { type: 'string' },
          contextNote: { type: 'string', nullable: true },
        },
        required: ['rawPhrase'],
      },
    },
    memoryUpdates: {
      type: 'object',
      nullable: true,
      description:
        'อัปเดตความจำระยะสั้นของการ์ด (และข้อมูลระยะยาวของ Account เฉพาะที่มีหลักฐานชัด) เมื่อทีมขายให้ข้อเท็จจริงใหม่หรือตอบคำถามค้าง — ส่ง null หากไม่มีข้อเท็จจริงใหม่',
      properties: {
        resolvedQuestions: {
          type: 'array',
          description: 'รายการคำถามจาก [ ] Open Customer Questions ที่ทีมขายตอบครบแล้วในรอบนี้',
          items: { type: 'string' },
        },
        newDealFacts: {
          type: 'array',
          description: 'ข้อเท็จจริง/เงื่อนไขใหม่ของการ์ดนี้ที่ทีมขายเพิ่งยืนยัน (สั้นๆ สูงสุด 2 ข้อ)',
          items: { type: 'string' },
        },
        accountProfilePatch: {
          type: 'object',
          nullable: true,
          description:
            'ข้อมูลระยะยาวระดับ Account เท่านั้น (ประเทศ, ภาษา, ประเภทลูกค้า, สินค้าที่ชอบ, เงื่อนไขพิเศษเช่น Halal/อย.) — ห้ามใส่ข้อมูลชั่วคราวของดีลเดียว และห้ามเดาเพศ/อายุเอง',
          properties: {
            preferredLanguage: {
              type: 'string',
              nullable: true,
              enum: ['th', 'en', 'zh-Hans', 'zh-Hant', 'mixed'],
            },
            marketRegion: { type: 'string', nullable: true },
            buyerType: { type: 'string', nullable: true },
            communicationStyle: { type: 'string', nullable: true },
            preferredProducts: { type: 'array', items: { type: 'string' } },
            typicalOrderSize: { type: 'string', nullable: true },
            deliveryPreference: { type: 'string', nullable: true },
            specialRequirements: { type: 'array', items: { type: 'string' } },
          },
        },
      },
    },
  },
  required: ['replyText', 'sources', 'clarifyingQuestions'],
};

interface AdvisorAskLlmResponse {
  replyText: string;
  sources?: string[];
  clarifyingQuestions?: string[];
  suggestedNextCommand?: 'reply' | 'activity' | 'todo' | 'due' | null;
  draftAction?: {
    actionType: AiAdvisorActionType;
    title: string;
    draftText: string;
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

/**
 * Conversational "Ask anything" Sales Advisor & Pull-Based Action Drafter:
 * - Answers follow-up questions using Deal 360 Context + Shared Product Brain + Playbook.
 * - When the user picks a `+` quick action OR asks AI to draft/log/reply, generates a
 *   tailor-made editable draft (NEVER blindly pastes the overview and NEVER executes without Approve!).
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
    ...ctx.activities.slice(0, 6).map((a) => a.content),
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
  const formattedContext = formatDealContextForPrompt(ctx);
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
    .map((m) => `${m.role === 'user' ? 'Sales' : 'AI Advisor'}: ${m.text.slice(0, 500)}`)
    .join('\n');

  const scopedDirective = buildScopedAdvisorDirective({
    actionType: effectiveActionType,
    slashName: parsedSlash.command?.name ?? null,
    todayBangkokIso: ctx.timing.todayBangkokIso,
  });

  const systemInstruction = `คุณคือ "SB Interlab AI Senior Sales Advisor" คู่คิดเชิงกลยุทธ์ประจำการ์ดดีลนี้
หลักการแกนกลาง (Core Rules):
1. อิงข้อเท็จจริง 100% จากข้อมูลการ์ด, Account Living Profile, Deal Working State, แชททุกภาษา (ไทย/อังกฤษ/จีน), และ Shared Product Brain (Catalog) — ห้ามแต่งราคา สต็อก หรือจำนวนชิ้นต่อลังเอง
2. เมื่อพูดถึงสินค้าหรือสินค้าทดแทน ให้ดึงสเปกจริงจาก Catalog (ขนาด, ชิ้น/ลัง, สูตร, ราคา) มาให้ครบในคำตอบเดียวทันที
3. ห้ามเขียนคำถามซ้ำลงใน replyText หากใส่ไว้ใน clarifyingQuestions แล้ว และใส่ unknownProducts เฉพาะชื่อสินค้าที่ไม่อยู่ใน Catalog ตามคำต้นฉบับ

${scopedDirective}`;

  const prompt = `${formattedContext}

=== แค็ตตาล็อกสินค้าจริงและพจนานุกรม AI Quick Quote (Shared Product Brain) ===
${productBrain.promptBlock}

${playbookText ? `=== ความจำ Playbook ของทีม ===\n${playbookText}\n` : ''}
${recentHistoryText ? `=== บทสนทนาก่อนหน้าในห้องนี้ ===\n${recentHistoryText}\n` : ''}
${parsedSlash.command ? `คำสั่งที่ทีมขายเลือก: ${parsedSlash.command.slash} (${effectiveActionType})\nแนวทาง/คำอธิบายจากทีมขาย:` : 'คำถาม/คำสั่งล่าสุดจากทีมขาย:'}
"""
${effectiveUserInstruction.slice(0, 2000)}
"""

กรุณาตอบกลับเป็น JSON ตาม Schema`;

  const adapter = aiGateway.getAdapter('GOOGLE_GEMINI');
  let aiRes;
  try {
    aiRes = await adapter.generateStructured<AdvisorAskLlmResponse>({
      providerKey: 'GOOGLE_GEMINI',
      modelId: 'gemini-2.5-flash',
      secretKey: apiKey,
      systemInstruction,
      prompt,
      schema: AI_ADVISOR_ASK_SCHEMA,
      temperature: 0.25,
      timeoutMs: 25000,
    });
  } catch (err) {
    console.warn('[AI-ADVISOR-ASK] gemini-2.5-flash failed, trying flash-lite:', err);
    aiRes = await adapter.generateStructured<AdvisorAskLlmResponse>({
      providerKey: 'GOOGLE_GEMINI',
      modelId: 'gemini-2.5-flash-lite',
      secretKey: apiKey,
      systemInstruction,
      prompt,
      schema: AI_ADVISOR_ASK_SCHEMA,
      temperature: 0.25,
      timeoutMs: 25000,
    });
  }

  const parsed = aiRes.data;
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
      draftAction = {
        actionType: type,
        title: parsed.draftAction.title?.trim() || type,
        draftText: parsed.draftAction.draftText.trim(),
        channel:
          type === 'SEND_EXTERNAL_REPLY'
            ? activeInteractiveChannel === 'LINE_GROUP' ||
              activeInteractiveChannel === 'WHATSAPP_COEX'
              ? activeInteractiveChannel
              : null
            : null,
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
    channel?: 'LINE_GROUP' | 'WHATSAPP_COEX' | null;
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
    const targetThread = input.channel
      ? await prisma.channelThread.findFirst({
          where: {
            pinnedOpportunityId: deal.id,
            platform: input.channel,
            status: 'ACTIVE',
          },
          select: { id: true, platform: true, externalThreadId: true, phoneE164: true },
        })
      : await prisma.channelThread.findFirst({
          where: {
            pinnedOpportunityId: deal.id,
            platform: { in: ['WHATSAPP_COEX', 'LINE_GROUP'] },
            status: 'ACTIVE',
          },
          select: { id: true, platform: true, externalThreadId: true, phoneE164: true },
        });

    if (targetThread?.platform === 'LINE_GROUP') {
      const pushRes = await pushLineText(targetThread.externalThreadId, cleanText);
      if (!pushRes.ok) {
        return { success: false, error: pushRes.error || 'Failed to send LINE message.' };
      }
      const nowTs = new Date();
      await prisma.externalMessage.create({
        data: {
          threadId: targetThread.id,
          externalMessageId: `crm_adv_line_${Date.now()}`,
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
      deliveryNote = 'Sent to LINE Group';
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
