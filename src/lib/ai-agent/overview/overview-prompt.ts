import { formatDealContextForPrompt, type DealIntelligenceContext } from '../context';
import type { AccountLivingProfile } from '../memory-profile';
import type {
  AiOverviewBullet,
  AiOverviewScope,
  AiSourcePreviewItem,
  DealAiOverviewDTO,
} from '../types';
import {
  ALLOWED_SOURCES_BY_SCOPE,
  sanitizeSources,
  type OverviewLlmResponse,
} from './snapshot-codec';

export const EMPTY_SCOPED_MEMORY = {
  dealGoal: null as string | null,
  currentSpecs: null as string | null,
  goalSource: null as string | null,
  openCustomerQuestions: [] as string[],
  knownDealFacts: [] as string[],
  updatedAt: null,
};

const EMPTY_ACCOUNT_PROFILE: AccountLivingProfile = {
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

export function buildScopedIntelligenceContext(
  ctx: DealIntelligenceContext,
  scope: AiOverviewScope,
  humanActivities: DealIntelligenceContext['activities'],
  scopedMessages: DealIntelligenceContext['externalMessages']
): DealIntelligenceContext {
  const latestHumanActivityDate = humanActivities[0]?.createdAt ?? null;
  const scopedActivityTiming =
    scope === 'activity' || scope === 'all'
      ? { ...ctx.timing, lastActivityAt: latestHumanActivityDate }
      : ctx.timing;

  if (scope === 'all') {
    return {
      ...ctx,
      timing: scopedActivityTiming,
      activities: humanActivities,
    };
  }
  if (scope === 'activity') {
    return {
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
      dealWorkingMemory: EMPTY_SCOPED_MEMORY,
      accountProfile: EMPTY_ACCOUNT_PROFILE,
    };
  }
  if (scope === 'gmail') {
    return {
      ...ctx,
      activities: [],
      notes: [],
      teamChat: [],
      quotations: [],
      boundChannels: [],
      externalMessages: [],
      detectedPhones: [],
      aiSummaryText: null,
      dealWorkingMemory: EMPTY_SCOPED_MEMORY,
      accountProfile: EMPTY_ACCOUNT_PROFILE,
    };
  }
  if (scope === 'whatsapp') {
    return {
      ...ctx,
      activities: [],
      notes: [],
      teamChat: [],
      quotations: [],
      boundChannels: ctx.boundChannels.filter((c) => c.platform === 'WHATSAPP_COEX'),
      externalMessages: scopedMessages,
      recentGmailThreads: [],
      aiSummaryText: null,
      dealWorkingMemory: EMPTY_SCOPED_MEMORY,
      accountProfile: EMPTY_ACCOUNT_PROFILE,
    };
  }
  return {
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
    dealWorkingMemory: EMPTY_SCOPED_MEMORY,
    accountProfile: EMPTY_ACCOUNT_PROFILE,
  };
}

export function buildOverviewPromptInputs(args: {
  scope: AiOverviewScope;
  dealTopic: string;
  scopedCtx: DealIntelligenceContext;
  productBrainPromptBlock: string;
  playbookText: string;
  verifiedDeltaBlock?: string | null;
}): { systemInstruction: string; prompt: string } {
  const { scope, dealTopic, scopedCtx, productBrainPromptBlock, playbookText, verifiedDeltaBlock } =
    args;

  const compactScopedCtx: DealIntelligenceContext = {
    ...scopedCtx,
    activities: scopedCtx.activities.slice(0, 10),
    externalMessages: scopedCtx.externalMessages.slice(0, 14),
  };
  const formattedContext = formatDealContextForPrompt(compactScopedCtx, {
    activityInlineLimit: 450,
    externalInlineLimit: 500,
    gmailSnippetLimit: 400,
    suppressToolCallHints: true,
  });

  const scopeDirective =
    scope === 'all'
      ? `โหมด "ภาพรวมทั้งการ์ด (Unified Deal Brain)": เชื่อมข้อมูลจริงจาก Activity Logs, ใบเสนอราคา, Due Date และเฉพาะข้อความใหม่ล่าสุดที่ยืนยันแล้วจาก LINE/WhatsApp/Gmail (Verified Delta) ของการ์ด "${dealTopic}" เข้าด้วยกันเป็นภาพเดียว
- แยกโปรเจกต์อื่นออกอย่างเคร่งครัดตาม siblingOpenDeals (ห้ามเอาเรื่องของดีลอื่นมาปน)
- อัปเดต \`dealGoal\` ให้สะท้อนเป้าหมายจริง ณ ปัจจุบัน (หากบริบทพัฒนาจากชื่อการ์ดเดิม เช่น จากสอบถาม packaging เป็นผลิต OEM หรือสั่ง FG ให้ระบุร่องรอยสั้นๆ "เดิม: ... → ปัจจุบัน: ...") และอัปเดต \`currentSpecs\` ด้วยตัวเลข/สเปกล่าสุดแบบเขียนทับของเก่า`
      : scope === 'activity'
      ? 'โฟกัสเฉพาะแท็บ "Activity" ของการ์ดนี้: สรุปความคืบหน้าจาก Activity Logs, ใบเสนอราคา, Due Date และสถานะดีลเท่านั้น'
      : scope === 'gmail'
      ? `โฟกัสเฉพาะแท็บ "Gmail": สรุปสาระสำคัญและคำถามค้างจากอีเมล Gmail ที่เกี่ยวกับดีล "${dealTopic}" เท่านั้น พร้อมแนวทางการตอบอีเมล`
      : scope === 'whatsapp'
      ? `โฟกัสเฉพาะแท็บ "WhatsApp": สรุปการสนทนาและความต้องการของลูกค้าในแชท WhatsApp ที่เกี่ยวกับดีล "${dealTopic}" เท่านั้น พร้อมคำแนะนำในการตอบ WhatsApp`
      : `โฟกัสเฉพาะแท็บ "LINE (Read-only)": สรุปความเคลื่อนไหวและประเด็นสำคัญจากกลุ่ม LINE ที่เกี่ยวกับดีล "${dealTopic}" เท่านั้น พร้อมคำแนะนำที่ทีมขายควรนำไปตอบในแอป LINE`;

  const systemInstruction = `คุณคือ "SB Interlab AI Overview & Sales Advisor" ผู้ช่วยที่ปรึกษาการขายระดับมืออาชีพของโรงงานเครื่องสำอาง OEM/ODM (SB Interlab)
ขอบเขตปัจจุบัน: ${scopeDirective}

สไตล์การตอบของคุณต้องเหมือน "Google AI Overview":
1. สงบ กระชับ สแกนอ่านจบใน 5 วินาที — ห้ามยัดเยียดเป็น Step 1, 2, 3, 4
2. สรุปเป็นภาษาไทยที่เข้าใจง่าย ยึดข้อเท็จจริง 100% ห้ามแต่งราคา จำนวนขวดต่อลัง สต็อก หรือวันส่งมอบเอง
3. แยกโปรเจกต์ของลูกค้ารายเดียวกันอย่างเคร่งครัดตาม siblingOpenDeals
4. ถ้าลูกค้าถามเรื่องสินค้าและพบในแค็ตตาล็อกหรือพจนานุกรม AI Quick Quote ให้ระบุตัวเลขจริงพร้อมแท็ก CATALOG; ถ้าไม่พบให้ใส่คำเรียกสั้นๆ ลงใน unknownProducts (สูงสุด 2 คำ)
5. ใส่ bullets ไม่เกิน 3-4 ข้อ ข้อละ 1-2 ประโยค พร้อมแท็กแหล่งที่มา (LINE, WHATSAPP, EMAIL, ACTIVITY, QUOTATION, CATALOG)`;

  const prompt = `${formattedContext}
${verifiedDeltaBlock ? `\n${verifiedDeltaBlock}\n` : ''}
=== แค็ตตาล็อกสินค้าจริงและพจนานุกรม AI Quick Quote (Shared Product Brain) ===
${productBrainPromptBlock}

${playbookText ? `=== ความจำ Playbook ของทีม ===\n${playbookText}\n` : ''}
กรุณาสรุปเป็น Google-style AI Overview ตาม JSON Schema`;

  return { systemInstruction, prompt };
}

export function mapOverviewResponseToDto(args: {
  scope: AiOverviewScope;
  dealTopic: string;
  hasInteractiveChatChannel: boolean;
  scopedMessages: DealIntelligenceContext['externalMessages'];
  parsed: OverviewLlmResponse;
  filteredUnknowns: DealAiOverviewDTO['unknownProducts'];
}): DealAiOverviewDTO {
  const {
    scope,
    dealTopic,
    hasInteractiveChatChannel,
    scopedMessages,
    parsed,
    filteredUnknowns,
  } = args;

  const allowedSources = ALLOWED_SOURCES_BY_SCOPE[scope];
  const bullets: AiOverviewBullet[] = (Array.isArray(parsed.bullets) ? parsed.bullets : [])
    .filter((b) => b && typeof b.text === 'string' && b.text.trim().length > 0)
    .slice(0, 4)
    .map((b) => ({
      label: (b.label || '').trim() || 'ประเด็นสำคัญ',
      text: b.text.trim(),
      sources: sanitizeSources(b.sources, allowedSources),
    }));

  const sourcePreviews: AiSourcePreviewItem[] = scopedMessages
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

  return {
    scope,
    leadBeforeHighlight: (parsed.leadBeforeHighlight || '').trim(),
    highlightedPhrase: (parsed.highlightedPhrase || dealTopic).trim(),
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
    hasInteractiveChat:
      scope === 'whatsapp' || scope === 'line' || (scope === 'all' && hasInteractiveChatChannel),
    activeInteractiveChannel:
      scope === 'whatsapp'
        ? 'WHATSAPP_COEX'
        : scope === 'line'
        ? 'LINE_GROUP'
        : null,
  };
}
