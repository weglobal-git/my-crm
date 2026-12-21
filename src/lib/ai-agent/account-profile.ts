import 'server-only';

import { Prisma } from '@prisma/client';
import prisma from '@/lib/prisma';
import { aiGateway } from '@/lib/ai/gateway';
import { GoogleGeminiAdapter } from '@/lib/ai/adapters/gemini';
import {
  formatAccountLivingProfileForPrompt,
  isAccountProfilePopulated,
  mergeAccountLivingProfile,
  sanitizeAccountLivingProfile,
  type AccountLivingProfile,
  type AccountLivingProfilePatch,
} from './memory-profile';

aiGateway.registerAdapter('GOOGLE_GEMINI', new GoogleGeminiAdapter());

const ACCOUNT_PROFILE_REFRESH_SCHEMA = {
  type: 'object',
  properties: {
    preferredLanguage: {
      type: 'string',
      nullable: true,
      enum: ['th', 'en', 'zh-Hans', 'zh-Hant', 'mixed'],
      description: 'ภาษาหลักที่ลูกค้ารายนี้ใช้สื่อสารจริงจากหลักฐานแชท/ประเทศ',
    },
    marketRegion: {
      type: 'string',
      nullable: true,
      description: 'ประเทศ/ตลาด/ภูมิภาคหลัก (สั้นๆ เช่น "Belgium (EU)" หรือ "Thailand - Pattaya")',
    },
    buyerType: {
      type: 'string',
      nullable: true,
      description: 'ลักษณะธุรกิจ (เช่น "OEM Brand Owner", "Spa / Beauty Distributor", "Export Trader")',
    },
    communicationStyle: {
      type: 'string',
      nullable: true,
      description: 'สไตล์การสื่อสารและช่องทางที่ชอบ (1 ประโยคสั้นๆ จากหลักฐานจริง)',
    },
    keyContacts: {
      type: 'array',
      description: 'ผู้ติดต่อหลักสูงสุด 4 คน (ใส่ salutation เฉพาะเมื่อมีหลักฐานชัดเจน ห้ามเดาเพศ/อายุเองเด็ดขาด!)',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          role: { type: 'string', nullable: true },
          salutation: { type: 'string', nullable: true },
        },
        required: ['name'],
      },
    },
    preferredProducts: {
      type: 'array',
      description: 'หมวดสินค้า/ชื่อสินค้าที่ลูกค้ารายนี้เคยสั่งหรือสนใจประจำ สูงสุด 6 รายการ',
      items: { type: 'string' },
    },
    typicalOrderSize: {
      type: 'string',
      nullable: true,
      description: 'ขนาดคำสั่งซื้อปกติ (เช่น "2-10 cartons" หรือ "OEM MOQ 1,000+ pcs")',
    },
    deliveryPreference: {
      type: 'string',
      nullable: true,
      description: 'รูปแบบจัดส่ง/Incoterm ประจำ (เช่น "FOB Bangkok", "Factory pickup")',
    },
    specialRequirements: {
      type: 'array',
      description: 'ข้อกำหนดถาวรสำคัญ สูงสุด 5 ข้อ (เช่น "Halal", "COA", "FDA/อย.", "Paraben-free") — ห้ามใส่ข้อมูลชั่วคราวของดีลเดียว',
      items: { type: 'string' },
    },
    relationshipSummary: {
      type: 'string',
      nullable: true,
      description: 'สรุปภาพรวมความสัมพันธ์กับลูกค้ารายนี้ 1-2 ประโยคสั้นๆ ไม่เกิน 200 ตัวอักษร',
    },
  },
  required: ['keyContacts', 'preferredProducts', 'specialRequirements'],
};

const PROFILE_STALE_MS = 7 * 24 * 60 * 60 * 1000; // Refresh automatically at most once every 7 days unless triggered on deal close

export function shouldBackgroundRefreshCompanyProfile(
  lastRefreshedAt: Date | null | undefined,
  now: Date = new Date()
): boolean {
  if (!lastRefreshedAt) return true;
  return now.getTime() - lastRefreshedAt.getTime() >= PROFILE_STALE_MS;
}

/**
 * Zero-LLM fast overwrite merge used when Ask Anything extracts a confirmed durable account fact
 * (e.g., preferred language, market region, buyer type, or permanent product requirement).
 */
export async function applyAccountProfilePatch(
  companyId: string,
  patch: AccountLivingProfilePatch
): Promise<AccountLivingProfile | null> {
  if (!companyId) return null;

  const existingRow = await prisma.companyAiProfile.findUnique({
    where: { companyId },
    select: { profileJson: true },
  });

  const merged = mergeAccountLivingProfile(existingRow?.profileJson, patch);
  if (!isAccountProfilePopulated(merged)) return null;

  const summaryText = formatAccountLivingProfileForPrompt(merged);

  await prisma.companyAiProfile.upsert({
    where: { companyId },
    update: {
      profileJson: merged as unknown as Prisma.InputJsonValue,
      summaryText,
      version: { increment: 1 },
    },
    create: {
      companyId,
      profileJson: merged as unknown as Prisma.InputJsonValue,
      summaryText,
    },
  });

  return merged;
}

/**
 * Out-of-band "Dreaming" Account Living Profile Synthesizer (~300 tokens hard cap):
 * Distills durable commercial signals from Company fields, Contacts, past WON/LOST deals,
 * historical Quotations, Custom Prices, recent deal summaries, external chat snippets,
 * and any existing Account AI cache (`account_ai_<companyId>`) into a single bounded JSON profile.
 * Always overwrites in place — NEVER appends — so DB & Prompt cannot bloat over years.
 */
export async function refreshCompanyAiProfile(
  companyId: string,
  options?: { force?: boolean }
): Promise<{ refreshed: boolean; profile?: AccountLivingProfile }> {
  if (!companyId) return { refreshed: false };

  const apiKey =
    process.env.GOOGLE_GEMINI_API_KEY ||
    process.env.GEMINI_API_KEY ||
    process.env.GOOGLE_API_KEY ||
    '';
  if (!apiKey.trim()) return { refreshed: false };

  const [company, existingProfile, pastDeals, pastQuotations, customPrices, legacyAccountAi] =
    await Promise.all([
      prisma.company.findUnique({
        where: { id: companyId },
        select: {
          id: true,
          name: true,
          displayName: true,
          type: true,
          country: true,
          notes: true,
          contacts: {
            where: { isActive: true },
            take: 6,
            select: { name: true, role: true, email: true, phone: true },
          },
        },
      }),
      prisma.companyAiProfile.findUnique({
        where: { companyId },
        select: { profileJson: true, lastRefreshedAt: true },
      }),
      prisma.opportunity.findMany({
        where: { companyId },
        orderBy: { updatedAt: 'desc' },
        take: 10,
        select: {
          topic: true,
          type: true,
          status: true,
          value: true,
          currency: true,
          lossReason: true,
          aiIntelligence: { select: { summaryText: true } },
        },
      }),
      prisma.quotation.findMany({
        where: { companyId },
        orderBy: { createdAt: 'desc' },
        take: 6,
        select: {
          quoteNumber: true,
          status: true,
          currency: true,
          incoterm: true,
          totalAmount: true,
          totalCartons: true,
          items: {
            take: 6,
            select: { productNameSnapshot: true, formulaNameSnapshot: true },
          },
        },
      }),
      prisma.companyPrice.findMany({
        where: { companyId },
        orderBy: { updatedAt: 'desc' },
        take: 10,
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
      }),
      prisma.systemConfig.findUnique({
        where: { id: `account_ai_${companyId}` },
        select: { googleRefreshToken: true },
      }),
    ]);

  if (!company) return { refreshed: false };
  if (
    !options?.force &&
    existingProfile?.lastRefreshedAt &&
    !shouldBackgroundRefreshCompanyProfile(existingProfile.lastRefreshedAt)
  ) {
    return { refreshed: false };
  }

  // Pull a tiny sample of recent customer messages for language/style signals
  const recentCustomerMsgs = await prisma.externalMessage.findMany({
    where: {
      senderType: 'CUSTOMER',
      OR: [
        { thread: { companyId } },
        { opportunity: { companyId } },
      ],
    },
    orderBy: { occurredAt: 'desc' },
    take: 8,
    select: { textContent: true, transcriptOrOcr: true, senderDisplayName: true },
  });

  // Skip LLM call if this company has zero meaningful signals beyond its name
  const hasAnySignal = Boolean(
    company.country ||
      company.notes ||
      company.contacts.length > 0 ||
      pastDeals.length > 0 ||
      pastQuotations.length > 0 ||
      customPrices.length > 0 ||
      recentCustomerMsgs.length > 0 ||
      legacyAccountAi?.googleRefreshToken
  );
  if (!hasAnySignal) return { refreshed: false };

  let legacySummarySnippet = '';
  if (legacyAccountAi?.googleRefreshToken) {
    try {
      const parsedLegacy = JSON.parse(legacyAccountAi.googleRefreshToken) as {
        persona?: string;
        companyProfile?: { businessSummary?: string; country?: string };
        purchasingPattern?: { orderFrequency?: string; priceSensitivity?: string };
      };
      const parts = [
        parsedLegacy.companyProfile?.businessSummary,
        parsedLegacy.persona,
        parsedLegacy.purchasingPattern?.orderFrequency,
        parsedLegacy.purchasingPattern?.priceSensitivity,
      ].filter(Boolean);
      legacySummarySnippet = parts.join(' | ').slice(0, 500);
    } catch {
      // ignore malformed legacy cache
    }
  }

  const currentProfileText = existingProfile?.profileJson
    ? formatAccountLivingProfileForPrompt(sanitizeAccountLivingProfile(existingProfile.profileJson))
    : null;

  const evidenceBlock = [
    `บริษัท: ${company.displayName || company.name} | ประเภท: ${company.type} | ประเทศในระบบ: ${company.country || 'ไม่ระบุ'}`,
    company.notes ? `โน้ตบริษัท: ${company.notes.slice(0, 300)}` : null,
    company.contacts.length > 0
      ? `ผู้ติดต่อ: ${company.contacts.map((c) => `${c.name}${c.role ? ` (${c.role})` : ''}`).join(', ')}`
      : null,
    legacySummarySnippet ? `ข้อมูลวิเคราะห์ Account เดิม: ${legacySummarySnippet}` : null,
    pastDeals.length > 0
      ? `ประวัติดีลล่าสุด (${pastDeals.length}):\n${pastDeals
          .map(
            (d) =>
              `- [${d.status}] ${d.topic}${d.value ? ` (${d.value.toLocaleString()} ${d.currency || 'THB'})` : ''}${d.lossReason ? ` · แพ้เพราะ: ${d.lossReason}` : ''}${d.aiIntelligence?.summaryText ? ` · ${d.aiIntelligence.summaryText.slice(0, 120)}` : ''}`
          )
          .join('\n')}`
      : null,
    pastQuotations.length > 0
      ? `ประวัติใบเสนอราคา:\n${pastQuotations
          .map(
            (q) =>
              `- ${q.quoteNumber} (${q.status}) ${q.totalAmount.toLocaleString()} ${q.currency}${q.incoterm ? ` · ${q.incoterm}` : ''} · ${q.totalCartons} ลัง · สินค้า: ${q.items.map((it) => it.productNameSnapshot).filter(Boolean).slice(0, 4).join(', ')}`
          )
          .join('\n')}`
      : null,
    customPrices.length > 0
      ? `ราคาพิเศษที่ตกลงไว้: ${customPrices
          .map((cp) => `${cp.variant.product.name} (${cp.variant.formula}): ${cp.price} ${cp.currency}`)
          .join(', ')}`
      : null,
    recentCustomerMsgs.length > 0
      ? `ตัวอย่างแชทลูกค้าล่าสุด (เพื่อดูภาษาและสไตล์การสื่อสาร):\n${recentCustomerMsgs
          .map((m) => `- ${m.senderDisplayName || 'Customer'}: ${(m.textContent || m.transcriptOrOcr || '').slice(0, 180)}`)
          .join('\n')}`
      : null,
    currentProfileText ? `Profile ปัจจุบัน (อัปเดตเขียนทับให้แม่นขึ้น ไม่ต้องต่อท้ายของเก่าที่ล้าสมัย):\n${currentProfileText}` : null,
  ]
    .filter(Boolean)
    .join('\n\n');

  const systemInstruction = `คุณคือระบบ "Account Memory Consolidator" ของโรงงานเครื่องสำอาง SB Interlab (OEM/ODM & Export)
หน้าที่ของคุณคือย่อยข้อมูลลูกค้าให้เป็น Account Living Profile ขนาดกะทัดรัด (~300 tokens) สำหรับให้ AI Sales Advisor อ่านทุกครั้งที่เปิดการ์ดของลูกค้ารายนี้
กฎเหล็ก 4 ข้อ:
1. เก็บเฉพาะ "ข้อเท็จจริงระยะยาวที่มีหลักฐานจริง" (ประเทศ, ภาษาหลัก, ประเภทลูกค้า, สไตล์การสื่อสาร, สินค้าที่ชอบ/เคยซื้อ, ขนาดสั่งซื้อปกติ, Incoterm/การจัดส่ง, เงื่อนไขพิเศษ เช่น Halal/อย./COA)
2. ห้ามเก็บข้อมูลชั่วคราวของดีลเดียว (เช่น "อยู่พัทยาอีก 1 สัปดาห์" หรือ "รอส่งพรุ่งนี้") ลง Account Profile เด็ดขาด!
3. ห้ามเดาเพศ อายุ ศาสนา หรือข้อมูลส่วนตัวของลูกค้าเอง — ใส่ salutation เฉพาะเมื่อลูกค้าใช้คำลงท้าย/คำนำหน้าชัดเจนในหลักฐานเท่านั้น
4. ถ้าข้อมูลไหนยังไม่มีหลักฐาน ให้ส่ง null หรือ [] ห้ามแต่งเรื่องเอง`;

  try {
    const adapter = aiGateway.getAdapter('GOOGLE_GEMINI');
    let res;
    try {
      res = await adapter.generateStructured<AccountLivingProfilePatch>({
        providerKey: 'GOOGLE_GEMINI',
        modelId: 'gemini-3.1-flash-lite',
        usageFeature: 'account_profile_ai',
        secretKey: apiKey,
        systemInstruction,
        prompt: evidenceBlock,
        schema: ACCOUNT_PROFILE_REFRESH_SCHEMA,
        temperature: 0.15,
        maxOutputTokens: 600,
        timeoutMs: 20_000,
      });
    } catch {
      res = await adapter.generateStructured<AccountLivingProfilePatch>({
        providerKey: 'GOOGLE_GEMINI',
        modelId: 'gemini-2.5-flash',
        usageFeature: 'account_profile_ai',
        secretKey: apiKey,
        systemInstruction,
        prompt: evidenceBlock,
        schema: ACCOUNT_PROFILE_REFRESH_SCHEMA,
        temperature: 0.15,
        maxOutputTokens: 600,
        timeoutMs: 20_000,
      });
    }

    const now = new Date();
    // Overwrite in place with strict ~300-token hard sanitizer
    const nextProfile = mergeAccountLivingProfile(
      existingProfile?.profileJson,
      res.data,
      now.toISOString()
    );
    const summaryText = formatAccountLivingProfileForPrompt(nextProfile);

    await prisma.companyAiProfile.upsert({
      where: { companyId },
      update: {
        profileJson: nextProfile as unknown as Prisma.InputJsonValue,
        summaryText,
        lastRefreshedAt: now,
        version: { increment: 1 },
      },
      create: {
        companyId,
        profileJson: nextProfile as unknown as Prisma.InputJsonValue,
        summaryText,
        lastRefreshedAt: now,
      },
    });

    return { refreshed: true, profile: nextProfile };
  } catch (err) {
    console.warn('[ACCOUNT-AI-PROFILE-REFRESH-WARN]', companyId, err);
    return { refreshed: false };
  }
}
