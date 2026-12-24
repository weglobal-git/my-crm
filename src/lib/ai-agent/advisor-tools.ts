import 'server-only';

import { ProductStatus } from '@prisma/client';
import prisma from '@/lib/prisma';
import type { AiAliasMemoryEntry } from '@/lib/quotation/quotation-ai-parser';
import { cleanActivityTextForAi } from './context';
import {
  formatThaiTimestamp,
  platformThaiLabel,
  summarizeAccountPurchaseHistory,
} from './context-formatter';
import {
  expandThaiCosmeticSearchText,
  matchSharedProductBrain,
  type ProductBrainCatalogItem,
} from './product-brain-policy';
import type { AiChannelPlatform } from './types';
import { fetchAccountGmailHistory } from '@/lib/gmail/account-gmail';
import {
  formatAdvisorGmailSearchResult,
  parseGmailSearchTerms,
} from '@/lib/gmail/gmail-search-recall-core';
import { expandExternalMessageMatchesWithNeighbors } from '@/lib/inbox/whatsapp-history-sync';

export const ADVISOR_TERMINAL_TOOL_NAME = 'submit_advisor_response';

export interface GeminiFunctionDeclaration {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

/**
 * Gemini 2.5 Function Declarations for the Hybrid JIT Sales Advisor Agent.
 * Notice: Gemini 2.5 REST API rejects combining `tools` with `responseMimeType: "application/json"`,
 * so `submit_advisor_response` acts as the guaranteed structured output terminal tool.
 */
export const ADVISOR_TOOL_DECLARATIONS: GeminiFunctionDeclaration[] = [
  {
    name: 'get_activity_details',
    description:
      'Read 100% full, un-truncated text and ALL threaded replies of Activity Logs on this deal. MUST be called whenever an activity in the Activity Logs Index shows [TRUNCATED ...] and you need to list items, quote specifics, check dates, or answer questions about it, or when searching older activities beyond the latest 25.',
    parameters: {
      type: 'OBJECT',
      properties: {
        activityIds: {
          type: 'ARRAY',
          description:
            'Exact Activity IDs from `[id=...]` in the Activity Logs Index (up to 10 IDs). Preferred whenever you already see the truncated post in the index.',
          items: { type: 'STRING' },
        },
        query: {
          type: 'STRING',
          description:
            'Optional keyword to search across all Activity Logs and replies on this deal (case-insensitive).',
        },
        offset: {
          type: 'INTEGER',
          description:
            'Optional number of newest top-level activities to skip when paginating older history (e.g. 25).',
        },
        limit: {
          type: 'INTEGER',
          description: 'Max activities to return (default 10, max 20).',
        },
      },
    },
  },
  {
    name: 'get_quotation_details',
    description:
      'Read 100% full Quotation details and ALL line items (product names, formulas, carton qty, units, unit prices, total prices, incoterm, payment term, notes) for this deal.',
    parameters: {
      type: 'OBJECT',
      properties: {
        quoteNumber: {
          type: 'STRING',
          description:
            'Optional specific quote number (e.g. "QT-2026-001"). Omit to retrieve all quotations linked to this deal.',
        },
      },
    },
  },
  {
    name: 'search_product_catalog',
    description:
      'Search SB Interlab live Product Catalog, Product Variants (sizes, formulas, pieces per carton, standard prices), learned AI Quick Quote aliases, and Custom Account Prices. Supports both Thai and English cosmetic terms.',
    parameters: {
      type: 'OBJECT',
      properties: {
        query: {
          type: 'STRING',
          description:
            'Product name, brand, formula, or Thai/English keyword to search (e.g. "Carebeau Keratin", "แชมพู", "Aloe Vera Gel", "วิตามินอี").',
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'search_deal_messages',
    description:
      'Search across the entire 180-day WhatsApp & LINE chat history (including OCR/PDF text), Internal Team Chat, and Notes for this deal. Automatically returns ±2 surrounding chat messages around every match for full conversational context. Supports English/Thai OR synonyms (e.g. "bottle OR MOQ OR glass OR 30ml"). Can also inspect sibling/historical deals when explicitly asked.',
    parameters: {
      type: 'OBJECT',
      properties: {
        query: {
          type: 'STRING',
          description:
            'Optional keyword or OR synonym query (e.g. "keratin OR bottle OR 30ml OR MOQ") across external chats, OCR text, team chat, and notes. Omit to return full recent items.',
        },
        includeOtherAccountDeals: {
          type: 'BOOLEAN',
          description:
            'Set true ONLY when the user explicitly asks about other deals or past projects of the same company/customer.',
        },
      },
    },
  },
  {
    name: 'get_account_purchase_history',
    description:
      'On-demand lookup of company-wide purchase & quotation history across ALL deals of this Account (SKUs bought/quoted, total cartons & pieces, last unit price, custom account price, and days since last order). Call ONLY when the user asks what products this customer previously bought, order frequency/reorder timing, or cross-sell/upsell ideas.',
    parameters: {
      type: 'OBJECT',
      properties: {
        confirmedOnly: {
          type: 'BOOLEAN',
          description:
            'Set true to filter strictly to confirmed orders (APPROVED/INVOICED quotations or WON deals). Omit or set false to include SENT/DRAFT quotes too.',
        },
        productQuery: {
          type: 'STRING',
          description:
            'Optional keyword to filter past purchased/quoted products by name, formula, or brand.',
        },
      },
    },
  },
  {
    name: 'search_account_gmail',
    description:
      'On-demand read-only search across shared company Gmail mailboxes (e.g. export@ & salesexport@) scoped to THIS Account. Call ONLY when the user asks about emails, Gmail threads, PI/invoices, packing lists, or past email correspondence. IMPORTANT: Customer emails are usually in English — translate Thai concepts into broad English OR synonyms (e.g. "electricity OR power OR blackout OR war OR missile OR drone"). If a narrow query returns 0 threads, retry once with broader synonyms before saying nothing was found.',
    parameters: {
      type: 'OBJECT',
      properties: {
        query: {
          type: 'STRING',
          description:
            'Optional Gmail keyword filter using English synonyms joined by OR (e.g. "electricity OR power OR blackout OR war OR attack" or "PI OR invoice"). Omit to fetch the latest email threads with this Account.',
        },
        limit: {
          type: 'INTEGER',
          description: 'Max threads to inspect per mailbox (default 15, max 15). Top 6 return full matched messages; threads #7..#15 return a compact subject/snippet index you can drill into by subject.',
        },
      },
    },
  },
  {
    name: ADVISOR_TERMINAL_TOOL_NAME,
    description:
      'Submit your final, grounded Senior Sales Advisor response to the user after verifying all necessary facts. You MUST call this tool as your final step.',
    parameters: {
      type: 'OBJECT',
      properties: {
        replyText: {
          type: 'STRING',
          description:
            'คำตอบของ Senior Sales Advisor ภาษาเดียวกับที่ผู้ใช้ถาม ยึดข้อมูลจริง 100% ระบุวันที่/ผู้โพสต์แยกเหตุการณ์ชัด สำหรับคำถามวิเคราะห์/อธิบาย/ถามเจาะลึก ให้ตอบครบโครงสร้าง (หัวข้อ ###, บูลเล็ต, และตาราง Markdown | ... | เมื่อมีหลายรายการ/ราคา/เงื่อนไข)',
        },
        sources: {
          type: 'ARRAY',
          description: 'แหล่งข้อมูลจริงที่ใช้ตอบในรอบนี้ (สูงสุด 3 แหล่ง)',
          items: {
            type: 'STRING',
            enum: ['LINE', 'WHATSAPP', 'EMAIL', 'ACTIVITY', 'QUOTATION', 'CATALOG'],
          },
        },
        clarifyingQuestions: {
          type: 'ARRAY',
          description:
            'คำถามสั้นๆ 0-2 ข้อ เฉพาะเรื่องที่จำเป็นต้องรู้จริงเพื่อเดินดีลต่อ — ส่ง [] ทันทีหากเป็นคำถามเช็กข้อมูลธรรมดาหรือข้อมูลครบแล้ว',
          items: { type: 'STRING' },
        },
        followUpSuggestions: {
          type: 'ARRAY',
          description:
            'คำถาม/คำสั่งต่อยอด 2-3 ข้อสั้นๆ ภาษาเดียวกับผู้ใช้ อิงข้อเท็จจริงจริงของการ์ดนี้ เพื่อให้กดถามต่อได้ทันที',
          items: { type: 'STRING' },
        },
        attachedMediaIds: {
          type: 'ARRAY',
          description: 'รายการ mediaId (เช่น ["IMG-1", "IMG-4"]) จาก Verified Deal Images เพื่อแสดงภาพจริงให้ผู้ใช้ดู (ใส่เฉพาะเมื่อผู้ใช้ขอดูภาพ)',
          items: { type: 'STRING' },
        },
        suggestedNextCommand: {
          type: 'STRING',
          enum: ['reply', 'activity', 'due'],
          description:
            'คำสั่งถัดไปที่เหมาะที่สุดหลังจบรอบนี้ — ละเว้นฟิลด์นี้หากสร้าง draftAction ไปแล้วหรือไม่จำเป็น',
        },
        draftAction: {
          type: 'OBJECT',
          description:
            'ส่งเฉพาะเมื่อผู้ใช้เรียกคำสั่ง /reply, /activity, /due หรือสั่งชัดเจนให้ช่วยร่าง/ลง Activity, ตั้ง Due Date หรือร่างข้อความตอบลูกค้าเท่านั้น (ห้ามส่งเองหากผู้ใช้แค่ถามคำถามทั่วไป!)',
          properties: {
            actionType: {
              type: 'STRING',
              enum: ['LOG_ACTIVITY', 'SEND_EXTERNAL_REPLY', 'SET_DUE_DATE'],
            },
            title: {
              type: 'STRING',
              description: 'หัวข้อสั้นๆ ของร่างนี้',
            },
            draftText: {
              type: 'STRING',
              description: 'ข้อความที่ร่างขึ้นมาโดยเฉพาะให้เหมาะกับประเภทงานนั้น',
            },
            draftTextTh: {
              type: 'STRING',
              description:
                'คำแปลภาษาไทยแบบตรงตัวของ draftText สำหรับให้ทีมขายอ่านตรวจก่อนส่ง (ใส่เสมอเมื่อ draftText เป็นภาษาอังกฤษ/ต่างประเทศ ห้ามใส่คำเกริ่นอย่าง "ระบบได้ร่างข้อความ..." ส่ง null หาก draftText เป็นภาษาไทยอยู่แล้ว)',
            },
            channel: {
              type: 'STRING',
              enum: ['EMAIL', 'WHATSAPP_COEX', 'LINE_GROUP'],
              description:
                'ช่องทางตอบกลับเฉพาะเมื่อ actionType = SEND_EXTERNAL_REPLY (เลือก EMAIL สำหรับตอบ Gmail, WHATSAPP_COEX สำหรับ WhatsApp, LINE_GROUP สำหรับร่างข้อความคัดลอกวางใน LINE)',
            },
            emailTo: {
              type: 'STRING',
              description: 'อีเมลผู้รับ เฉพาะเมื่อ channel = EMAIL',
            },
            emailSubject: {
              type: 'STRING',
              description: 'หัวข้ออีเมล (Subject) เฉพาะเมื่อ channel = EMAIL',
            },
            emailSubjectTh: {
              type: 'STRING',
              description: 'คำแปลภาษาไทยของ emailSubject เฉพาะเมื่อหัวข้อเป็นภาษาอังกฤษ (มิฉะนั้นเว้นไว้)',
            },
            grade: {
              type: 'STRING',
              enum: ['PROGRESS_27H', 'OUTREACH_27H'],
            },
            dueDateIso: {
              type: 'STRING',
              description: 'YYYY-MM-DD ในอนาคต เฉพาะเมื่อ actionType = SET_DUE_DATE',
            },
            dueDateReason: {
              type: 'STRING',
            },
          },
          required: ['actionType', 'title', 'draftText'],
        },
        unknownProducts: {
          type: 'ARRAY',
          description:
            'รายชื่อคำเรียกสินค้าที่ลูกค้าเอ่ยถึงแต่ไม่พบใน Catalog (ตามคำต้นฉบับ สูงสุด 2 รายการ)',
          items: {
            type: 'OBJECT',
            properties: {
              rawPhrase: { type: 'STRING' },
              contextNote: { type: 'STRING' },
            },
            required: ['rawPhrase'],
          },
        },
        memoryUpdates: {
          type: 'OBJECT',
          description:
            'อัปเดตความจำหลัก (Deal Core Memory) ของการ์ดและข้อมูลระยะยาวของ Account เมื่อทีมขายยืนยันข้อเท็จจริงใหม่หรือแจ้งเปลี่ยนเป้าหมายงาน (เช่น จากสอบถาม packaging เป็นผลิต OEM หรือสั่ง FG) — ละเว้นหากไม่มีข้อเท็จจริงใหม่',
          properties: {
            dealGoal: {
              type: 'STRING',
              description:
                'เป้าหมายจริงปัจจุบันของการ์ด 1-2 บรรทัด (ใส่เฉพาะเมื่อทีมขายยืนยันการเปลี่ยนทิศทาง/ขอบเขตงาน หรือสรุปเป้าหมายใหม่ชัดเจน)',
            },
            currentSpecs: {
              type: 'STRING',
              description:
                'สเปก/จำนวน/MOQ/ราคา/เงื่อนไขล่าสุดแบบเขียนทับของเก่า 1 บรรทัด (ใส่เฉพาะเมื่อมีตัวเลขหรือสเปกใหม่ที่ยืนยันแล้ว)',
            },
            resolvedQuestions: {
              type: 'ARRAY',
              items: { type: 'STRING' },
            },
            newDealFacts: {
              type: 'ARRAY',
              items: { type: 'STRING' },
            },
            accountProfilePatch: {
              type: 'OBJECT',
              properties: {
                preferredLanguage: {
                  type: 'STRING',
                  enum: ['th', 'en', 'zh-Hans', 'zh-Hant', 'mixed'],
                },
                marketRegion: { type: 'STRING' },
                buyerType: { type: 'STRING' },
                communicationStyle: { type: 'STRING' },
                preferredProducts: { type: 'ARRAY', items: { type: 'STRING' } },
                typicalOrderSize: { type: 'STRING' },
                deliveryPreference: { type: 'STRING' },
                specialRequirements: { type: 'ARRAY', items: { type: 'STRING' } },
              },
            },
          },
        },
      },
      required: ['replyText', 'sources', 'clarifyingQuestions'],
    },
  },
];

export interface AdvisorToolScope {
  dealId: string;
  companyId: string | null;
}

function parseRawExamples(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((v): v is string => typeof v === 'string' && v.trim().length > 0).slice(0, 6);
}

function asStringArray(raw: unknown, max: number): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    .map((v) => v.trim())
    .slice(0, max);
}

function asTrimmedString(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return '';
  return raw.trim().slice(0, maxLen);
}

function asClampedInt(raw: unknown, fallback: number, min: number, max: number): number {
  const n = typeof raw === 'number' ? Math.trunc(raw) : Number.parseInt(String(raw ?? ''), 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

async function execGetActivityDetails(
  scope: AdvisorToolScope,
  args: Record<string, unknown>
): Promise<Record<string, unknown>> {
  const activityIds = asStringArray(args.activityIds, 10);
  const query = asTrimmedString(args.query, 120);
  const offset = asClampedInt(args.offset, 0, 0, 200);
  const limit = asClampedInt(args.limit, 10, 1, 20);

  let rows;
  if (activityIds.length > 0) {
    rows = await prisma.activityLog.findMany({
      where: {
        opportunityId: scope.dealId,
        id: { in: activityIds },
      },
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        content: true,
        type: true,
        createdAt: true,
        user: { select: { name: true } },
        replies: {
          orderBy: { createdAt: 'asc' },
          select: {
            id: true,
            content: true,
            createdAt: true,
            user: { select: { name: true } },
          },
        },
      },
    });
  } else if (query) {
    rows = await prisma.activityLog.findMany({
      where: {
        opportunityId: scope.dealId,
        parentId: null,
        NOT: [{ content: { startsWith: '[URGENT_' } }],
        OR: [
          { content: { contains: query, mode: 'insensitive' } },
          { replies: { some: { content: { contains: query, mode: 'insensitive' } } } },
        ],
      },
      orderBy: { createdAt: 'desc' },
      take: limit,
      select: {
        id: true,
        content: true,
        type: true,
        createdAt: true,
        user: { select: { name: true } },
        replies: {
          orderBy: { createdAt: 'asc' },
          select: {
            id: true,
            content: true,
            createdAt: true,
            user: { select: { name: true } },
          },
        },
      },
    });
    rows = rows.reverse();
  } else {
    rows = await prisma.activityLog.findMany({
      where: {
        opportunityId: scope.dealId,
        parentId: null,
        NOT: [{ content: { startsWith: '[URGENT_' } }],
      },
      orderBy: { createdAt: 'desc' },
      skip: offset,
      take: limit,
      select: {
        id: true,
        content: true,
        type: true,
        createdAt: true,
        user: { select: { name: true } },
        replies: {
          orderBy: { createdAt: 'asc' },
          select: {
            id: true,
            content: true,
            createdAt: true,
            user: { select: { name: true } },
          },
        },
      },
    });
    rows = rows.reverse();
  }

  return {
    totalReturned: rows.length,
    activities: rows.map((row) => ({
      id: row.id,
      dateThai: formatThaiTimestamp(row.createdAt),
      dateIso: row.createdAt.toISOString(),
      author: row.user?.name || (row.type === 'SYSTEM_UPDATE' ? 'System' : 'User'),
      type: row.type,
      fullContent: cleanActivityTextForAi(row.content),
      replies: row.replies.map((r) => ({
        id: r.id,
        dateThai: formatThaiTimestamp(r.createdAt),
        author: r.user?.name || 'User',
        fullContent: cleanActivityTextForAi(r.content),
      })),
    })),
  };
}

async function execGetQuotationDetails(
  scope: AdvisorToolScope,
  args: Record<string, unknown>
): Promise<Record<string, unknown>> {
  const quoteNumber = asTrimmedString(args.quoteNumber, 60);

  const whereClause = quoteNumber
    ? {
        quoteNumber: { equals: quoteNumber, mode: 'insensitive' as const },
        OR: [
          { opportunityId: scope.dealId },
          ...(scope.companyId ? [{ companyId: scope.companyId }] : []),
        ],
      }
    : { opportunityId: scope.dealId };

  const quotations = await prisma.quotation.findMany({
    where: whereClause,
    orderBy: { createdAt: 'desc' },
    take: 5,
    select: {
      quoteNumber: true,
      documentType: true,
      status: true,
      currency: true,
      incoterm: true,
      paymentTerm: true,
      shippedTo: true,
      note: true,
      subtotalAmount: true,
      discountAmount: true,
      vatAmount: true,
      totalAmount: true,
      totalCartons: true,
      totalPieces: true,
      createdAt: true,
      validUntil: true,
      items: {
        orderBy: { sortOrder: 'asc' },
        take: 100,
        select: {
          sortOrder: true,
          itemType: true,
          productNameSnapshot: true,
          formulaNameSnapshot: true,
          brandSnapshot: true,
          quantity: true,
          units: true,
          cartonQtySnapshot: true,
          unitPrice: true,
          discount: true,
          totalPrice: true,
        },
      },
    },
  });

  return {
    totalReturned: quotations.length,
    quotations: quotations.map((q) => ({
      quoteNumber: q.quoteNumber,
      documentType: q.documentType,
      status: q.status,
      createdThai: formatThaiTimestamp(q.createdAt),
      validUntil: q.validUntil ? formatThaiTimestamp(q.validUntil) : null,
      currency: q.currency,
      incoterm: q.incoterm,
      paymentTerm: q.paymentTerm,
      shippedTo: q.shippedTo,
      note: q.note,
      subtotalAmount: q.subtotalAmount,
      discountAmount: q.discountAmount,
      vatAmount: q.vatAmount,
      totalAmount: q.totalAmount,
      totalCartons: q.totalCartons,
      totalPieces: q.totalPieces,
      items: q.items.map((it) => ({
        order: it.sortOrder,
        type: it.itemType,
        productName: it.productNameSnapshot,
        formula: it.formulaNameSnapshot,
        brand: it.brandSnapshot,
        cartons: it.quantity,
        units: it.units,
        piecesPerCarton: it.cartonQtySnapshot,
        unitPrice: it.unitPrice,
        discount: it.discount,
        totalPrice: it.totalPrice,
      })),
    })),
  };
}

async function execSearchProductCatalog(
  scope: AdvisorToolScope,
  args: Record<string, unknown>
): Promise<Record<string, unknown>> {
  const query = asTrimmedString(args.query, 160);
  if (!query) {
    return { error: 'query is required', products: [], aliases: [] };
  }

  const scopeKeys = scope.companyId ? [scope.companyId, 'GLOBAL'] : ['GLOBAL'];
  const [rawProducts, rawAliases, customPrices] = await Promise.all([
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
    scope.companyId
      ? prisma.companyPrice.findMany({
          where: { companyId: scope.companyId },
          select: { variantId: true, price: true, currency: true },
        })
      : Promise.resolve([]),
  ]);

  const customPriceMap = new Map(
    customPrices.map((cp) => [cp.variantId, { price: cp.price, currency: cp.currency }])
  );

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
    searchText: query,
    companyId: scope.companyId,
    catalog,
    aliases,
    maxProducts: 12,
    maxAliases: 10,
  });

  return {
    expandedQuery: expandThaiCosmeticSearchText(query),
    matchedAliases: matched.matchedAliases.map((ma) => ({
      phrase: ma.alias.normalizedPhrase,
      productName: ma.product.name,
      variantFormula: ma.variant?.formula ?? null,
      cartonQuantity: ma.product.cartonQuantity,
    })),
    matchedProducts: matched.matchedProducts.map((p) => ({
      name: p.name,
      brand: p.brand,
      category: p.category,
      piecesPerCarton: p.cartonQuantity,
      variants: p.variants.map((v) => {
        const custom = customPriceMap.get(v.id);
        return {
          formula: v.formula,
          thaiName: v.thaiName,
          standardPriceTHB: v.price,
          customAccountPrice: custom ? `${custom.price} ${custom.currency}` : null,
        };
      }),
    })),
  };
}

async function execSearchDealMessages(
  scope: AdvisorToolScope,
  args: Record<string, unknown>
): Promise<Record<string, unknown>> {
  const query = asTrimmedString(args.query, 120);
  const includeOtherAccountDeals = Boolean(args.includeOtherAccountDeals);

  const boundThreads = await prisma.channelThread.findMany({
    where: {
      status: 'ACTIVE',
      OR: [
        { pinnedOpportunityId: scope.dealId },
        ...(scope.companyId ? [{ platform: 'WHATSAPP_COEX' as const, companyId: scope.companyId }] : []),
      ],
    },
    select: { id: true },
  });
  const boundThreadIds = boundThreads.map((t) => t.id);

  const extScopeFilter =
    boundThreadIds.length > 0
      ? { OR: [{ opportunityId: scope.dealId }, { threadId: { in: boundThreadIds } }] }
      : { opportunityId: scope.dealId };

  const { exactTerms, stemTerms } = parseGmailSearchTerms(query);
  const allTerms = [...exactTerms, ...stemTerms].slice(0, 12);
  const extKeywordOr =
    allTerms.length > 0
      ? allTerms.flatMap((term) => [
          { textContent: { contains: term, mode: 'insensitive' as const } },
          { transcriptOrOcr: { contains: term, mode: 'insensitive' as const } },
        ])
      : null;

  const [matchedExtMessages, teamChat, notes, otherDeals] = await Promise.all([
    prisma.externalMessage.findMany({
      where: extKeywordOr
        ? { AND: [extScopeFilter, { OR: extKeywordOr }] }
        : extScopeFilter,
      orderBy: { occurredAt: 'desc' },
      take: 25,
      select: {
        id: true,
        threadId: true,
        senderType: true,
        senderDisplayName: true,
        messageType: true,
        textContent: true,
        transcriptOrOcr: true,
        occurredAt: true,
        thread: { select: { platform: true } },
      },
    }),
    prisma.dealTeamChatMessage.findMany({
      where: {
        opportunityId: scope.dealId,
        parentId: null,
        ...(query
          ? {
              OR: [
                { content: { contains: query, mode: 'insensitive' } },
                { replies: { some: { content: { contains: query, mode: 'insensitive' } } } },
              ],
            }
          : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: 15,
      select: {
        id: true,
        content: true,
        createdAt: true,
        user: { select: { name: true } },
        replies: {
          orderBy: { createdAt: 'asc' },
          select: {
            content: true,
            createdAt: true,
            user: { select: { name: true } },
          },
        },
      },
    }),
    prisma.note.findMany({
      where: {
        opportunityId: scope.dealId,
        ...(query ? { content: { contains: query, mode: 'insensitive' } } : {}),
      },
      orderBy: [{ isCompleted: 'asc' }, { updatedAt: 'desc' }],
      take: 15,
      select: {
        content: true,
        isCompleted: true,
        isPinned: true,
        createdAt: true,
        author: { select: { name: true } },
      },
    }),
    includeOtherAccountDeals && scope.companyId
      ? prisma.opportunity.findMany({
          where: {
            companyId: scope.companyId,
            id: { not: scope.dealId },
          },
          orderBy: { updatedAt: 'desc' },
          take: 10,
          select: {
            id: true,
            topic: true,
            status: true,
            type: true,
            value: true,
            currency: true,
            stage: { select: { name: true } },
            aiIntelligence: { select: { summaryText: true } },
          },
        })
      : Promise.resolve([]),
  ]);

  const extMessages =
    extKeywordOr && matchedExtMessages.length > 0
      ? await expandExternalMessageMatchesWithNeighbors(matchedExtMessages, 2)
      : matchedExtMessages;

  return {
    externalMessages: extMessages.reverse().map((m) => ({
      dateThai: formatThaiTimestamp(m.occurredAt),
      platform: platformThaiLabel(m.thread.platform as AiChannelPlatform),
      sender: `${m.senderType}/${m.senderDisplayName || 'Unknown'}`,
      text: m.textContent,
      transcriptOrOcr: m.transcriptOrOcr,
    })),
    teamChat: teamChat.reverse().map((m) => ({
      dateThai: formatThaiTimestamp(m.createdAt),
      author: m.user?.name || 'Team',
      fullContent: cleanActivityTextForAi(m.content),
      replies: m.replies.map((r) => ({
        dateThai: formatThaiTimestamp(r.createdAt),
        author: r.user?.name || 'Team',
        fullContent: cleanActivityTextForAi(r.content),
      })),
    })),
    notes: notes.map((n) => ({
      status: n.isCompleted ? 'COMPLETED' : 'OPEN',
      pinned: n.isPinned,
      author: n.author?.name || 'Staff',
      fullContent: n.content,
    })),
    ...(includeOtherAccountDeals
      ? {
          otherAccountDeals: otherDeals.map((d) => ({
            topic: d.topic,
            status: d.status,
            type: d.type,
            stage: d.stage?.name ?? null,
            value: d.value ? `${d.value.toLocaleString()} ${d.currency || 'THB'}` : null,
            summary: d.aiIntelligence?.summaryText ?? null,
          })),
        }
      : {}),
  };
}

async function execGetAccountPurchaseHistory(
  scope: AdvisorToolScope,
  args: Record<string, unknown>
): Promise<Record<string, unknown>> {
  if (!scope.companyId) {
    return {
      hasCompany: false,
      note: 'This deal card is not linked to a Company/Account yet.',
      products: [],
      recentQuotations: [],
    };
  }

  const confirmedOnly = Boolean(args.confirmedOnly);
  const productQuery = asTrimmedString(args.productQuery, 120);

  const [rawQuotations, rawCustomPrices] = await Promise.all([
    prisma.quotation.findMany({
      where: {
        companyId: scope.companyId,
        status: { not: 'REJECTED' },
      },
      orderBy: { createdAt: 'desc' },
      take: 40,
      select: {
        quoteNumber: true,
        documentType: true,
        status: true,
        currency: true,
        totalAmount: true,
        totalCartons: true,
        totalPieces: true,
        createdAt: true,
        opportunity: { select: { topic: true, status: true } },
        items: {
          orderBy: { sortOrder: 'asc' },
          take: 60,
          select: {
            productNameSnapshot: true,
            formulaNameSnapshot: true,
            brandSnapshot: true,
            variantId: true,
            quantity: true,
            units: true,
            unitPrice: true,
            totalPrice: true,
          },
        },
      },
    }),
    prisma.companyPrice.findMany({
      where: { companyId: scope.companyId },
      select: { variantId: true, price: true, currency: true },
    }),
  ]);

  const customPricesByVariantId = new Map(
    rawCustomPrices.map((cp) => [cp.variantId, { price: cp.price, currency: cp.currency }])
  );

  const summary = summarizeAccountPurchaseHistory({
    quotations: rawQuotations.map((q) => ({
      quoteNumber: q.quoteNumber,
      documentType: q.documentType,
      status: q.status,
      currency: q.currency,
      totalAmount: q.totalAmount,
      totalCartons: q.totalCartons,
      totalPieces: q.totalPieces,
      createdAt: q.createdAt,
      opportunityTopic: q.opportunity?.topic ?? null,
      opportunityStatus: q.opportunity?.status ?? null,
      items: q.items.map((it) => ({
        productName: it.productNameSnapshot || '',
        formula: it.formulaNameSnapshot,
        brand: it.brandSnapshot,
        variantId: it.variantId,
        cartons: it.quantity,
        units: it.units,
        unitPrice: it.unitPrice,
        totalPrice: it.totalPrice,
      })),
    })),
    customPricesByVariantId,
    confirmedOnly,
    productQuery,
  });

  return {
    hasCompany: true,
    ...summary,
  };
}

async function execSearchAccountGmail(
  scope: AdvisorToolScope,
  args: Record<string, unknown>
): Promise<Record<string, unknown>> {
  if (!scope.companyId) {
    return {
      hasCompany: false,
      connected: false,
      note: 'This deal card is not linked to a Company/Account yet, so Account Gmail cannot be searched.',
      threads: [],
    };
  }

  const query = asTrimmedString(args.query, 140);
  const limit = asClampedInt(args.limit, 15, 1, 15);
  const history = await fetchAccountGmailHistory({
    companyId: scope.companyId,
    dealId: scope.dealId,
    keyword: query || null,
    maxPerMailbox: limit,
  });

  if (!history.hasAnyConnected) {
    return { hasCompany: true, connected: false, note: 'No shared Gmail mailbox is connected yet.', threads: [] };
  }

  return formatAdvisorGmailSearchResult({
    history,
    query: query || null,
    formatDateThai: formatThaiTimestamp,
  });
}

/**
 * Executes one read-only JIT Advisor tool strictly scoped to the authorized deal/company.
 * Never mutates database state; any write action MUST go through user-approved draftAction.
 */
export async function executeAdvisorReadTool(
  scope: AdvisorToolScope,
  toolName: string,
  args: Record<string, unknown>
): Promise<Record<string, unknown>> {
  switch (toolName) {
    case 'get_activity_details':
      return execGetActivityDetails(scope, args);
    case 'get_quotation_details':
      return execGetQuotationDetails(scope, args);
    case 'search_product_catalog':
      return execSearchProductCatalog(scope, args);
    case 'search_deal_messages':
      return execSearchDealMessages(scope, args);
    case 'get_account_purchase_history':
      return execGetAccountPurchaseHistory(scope, args);
    case 'search_account_gmail':
      return execSearchAccountGmail(scope, args);
    default:
      return { error: `Unknown read-only tool: ${toolName}` };
  }
}
