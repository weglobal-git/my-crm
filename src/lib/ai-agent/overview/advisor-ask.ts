import 'server-only';

import { after } from 'next/server';
import { Prisma } from '@prisma/client';
import prisma from '@/lib/prisma';
import type { PipelineActor } from '@/lib/pipeline-security';
import { formatEmailDraftParagraphs } from '@/lib/plan/core/gmail-helpers';
import { normalizeAliasPhrase } from '@/lib/quotation/quotation-ai-parser';
import {
  buildDealIntelligenceContext,
  formatDealContextSections,
} from '../context';
import {
  ADVISOR_TERMINAL_TOOL_NAME,
  ADVISOR_TOOL_DECLARATIONS,
  executeAdvisorReadTool,
} from '../advisor-tools';
import { runGeminiAdvisorAgentLoop } from '../gemini-agent-loop';
import { filterUnknownProductTerms } from '../product-brain-policy';
import {
  buildScopedAdvisorDirective,
  mergeDealWorkingMemory,
  type AccountLivingProfilePatch,
} from '../memory-profile';
import { applyAccountProfilePatch } from '../account-profile';
import { parseAdvisorSlashCommand } from '../slash-commands';
import type {
  AiAdvisorActionType,
  AiAdvisorAskResponse,
  AiAdvisorChatMessage,
  AiAdvisorDraftAction,
  AiHighlightAnnotation,
  AiOverviewScope,
} from '../types';
import {
  buildHighlightAnnotationsPromptBlock,
  sanitizeHighlightAnnotations,
} from '../highlight-annotations';
import {
  formatDealMediaIndexForPrompt,
  replyTextMentionsImageFilename,
  resolveVerifiedResponseMedia,
  shouldExposeMediaIndexForQuestion,
  type DealMediaCatalogEntry,
} from '../deal-media-core';
import { loadVerifiedDealMediaCatalog } from './advisor-media-loader';
import { loadPlaybookAndFewShot, loadSharedProductBrain } from './product-brain-loader';
import { parseCachedSnapshot, sanitizeSources } from './snapshot-codec';
import {
  isPredominantlyThaiText,
  normalizeMultilineDraftText,
} from '../bilingual-draft-core';
import {
  buildPromptChannelFocusDirective,
  detectExplicitChannelFocus,
  PIPELINE_B2B_CONCISE_INSTINCT,
  resolvePipelineAllowedDraftAction,
  resolveVerifiedReplyChannel,
} from '../cross-channel-core';
import { loadVerifiedCrossChannelDeltaForDeal } from '../cross-channel-server';

export function runOverviewBackgroundJob(task: () => Promise<void> | void) {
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

interface AdvisorAskLlmResponse {
  replyText: string;
  sources?: string[];
  clarifyingQuestions?: string[];
  followUpSuggestions?: string[];
  attachedMediaIds?: string[];
  suggestedNextCommand?: 'reply' | 'activity' | 'todo' | 'due' | null;
  draftAction?: {
    actionType: AiAdvisorActionType;
    title: string;
    draftText: string;
    draftTextTh?: string | null;
    channel?: 'LINE_GROUP' | 'WHATSAPP_COEX' | 'EMAIL' | null;
    emailTo?: string | null;
    emailCc?: string | null;
    emailSubject?: string | null;
    emailSubjectTh?: string | null;
    grade?: 'PROGRESS_27H' | 'OUTREACH_27H' | null;
    dueDateIso?: string | null;
    dueDateReason?: string | null;
  } | null;
  unknownProducts?: Array<{ rawPhrase: string; contextNote?: string | null }>;
  memoryUpdates?: {
    dealGoal?: string | null;
    currentSpecs?: string | null;
    resolvedQuestions?: string[];
    newDealFacts?: string[];
    accountProfilePatch?: AccountLivingProfilePatch | null;
  } | null;
}

const ADVISOR_STATIC_SYSTEM_INSTRUCTION = `คุณคือ "SB Interlab AI Senior Sales Advisor" คู่คิดเชิงกลยุทธ์ประจำการ์ดดีลนี้

กฎเหล็กด้านความแม่นยำและการใช้เครื่องมือ (MANDATORY GROUNDING & JIT TOOL RULES):
1. ห้ามตอบจากข้อความที่ถูกตัดทอนเด็ดขาด (Zero Silent Truncation):
   - หากรายการใน Activity Logs Index, Quotations Index, Team Chat Index หรือ External Messages Index มีป้าย [TRUNCATED +... chars — MUST call ...] หรือ [call get_quotation_details(...)] และคำถามของผู้ใช้เกี่ยวข้องกับรายการนั้น -> **คุณต้องเรียก tool อ่านข้อมูลฉบับเต็มก่อน (get_activity_details, get_quotation_details, search_deal_messages) แล้วจึงสรุปคำตอบเสมอ!**
   - ห้ามแกล้งทำเป็นว่าพรีวิวที่เห็นคือข้อมูลทั้งหมดเด็ดขาด
2. ห้ามผสมเหตุการณ์จากคนละวันเข้าด้วยกัน (Strict Chronological Attribution):
   - ระบุวันที่และผู้โพสต์กำกับข้อเท็จจริงสำคัญเสมอ
   - หากมีหลายเหตุการณ์คนละวันต้องแยกสรุปตามวันที่ชัดเจน ห้ามนำรายการของวันเก่าไปแปะว่าเป็นของวันใหม่!
3. การตรวจสอบแค็ตตาล็อกสินค้า (Shared Product Brain + Live Catalog Search):
   - อิงข้อเท็จจริง 100% จากข้อมูลการ์ด, Account Living Profile, Deal Working State, แชททุกภาษา (ไทย/อังกฤษ/จีน), และ Catalog — ห้ามแต่งราคา, สต็อก, MOQ หรือจำนวนชิ้นต่อลังเอง
   - หากผู้ใช้ถามถึงสเปก/ราคา/จำนวนชิ้นต่อลังของสินค้าที่ยังไม่ปรากฏใน Shared Product Brain เบื้องต้น ให้เรียก \`search_product_catalog\` เพื่อตรวจจากฐานข้อมูลจริงทันที
4. กฎการแยกขอบเขตเมื่อลูกค้ารายเดียวกันมีหลายการ์ด (Strict Topic-Scoped Isolation):
   - Gmail, WhatsApp และ LINE เป็นช่องทางรวมระดับบริษัท (Account-Shared) ซึ่งอาจมีการคุยหลายโปรเจกต์ในแชทหรือเมลเดียวกัน
   - ยึดหัวข้อการ์ดนี้ + Activity Logs ของการ์ดนี้เป็นแกนหลักเสมอ และใช้รายชื่อ \`siblingOpenDeals\` แยกเรื่องของการ์ดอื่นออก
5. รูปแบบคำตอบและการส่งผลลัพธ์:
   - ห้ามเขียนคำถามถามต่อซ้ำลงใน \`replyText\` หากใส่ไว้ใน \`clarifyingQuestions\` แล้ว
   - ใส่ \`unknownProducts\` เฉพาะชื่อสินค้าที่ลูกค้าเอ่ยถึงแต่ไม่พบใน Catalog ตามคำต้นฉบับ (สูงสุด 2 รายการ)
   - เมื่อร่างข้อความตอบกลับ (\`actionType = SEND_EXTERNAL_REPLY\`): เลือก \`channel\` ให้ตรงช่องทางจริง และ **แยกโทนภาษาตามช่องทางอย่างเคร่งครัด**:
     * **WhatsApp / LINE (\`WHATSAPP_COEX\` / \`LINE_GROUP\`):** ต้องเป็น **ภาษาแชตสั้น เป็นธรรมชาติเหมือนคนพิมพ์คุยกันจริง (2–3 ประโยค 1 ย่อหน้าสั้นๆ)** โดยดูสไตล์การคุยจริงของทีมในประวัติแชตเก่าเป็นหลัก **ห้าม**เขียนแบบอีเมลเด็ดขาด (ห้ามขึ้นต้นด้วย \`Dear Mr./Ms.\`, \`Good day!\`, \`I hope this finds you well\` และห้ามลงท้ายด้วย \`Best regards,\` หรือ \`Export Team\`) ใช้ภาษาแชตที่เป็นกันเอง เช่น \`Hi Humphrey, just checking in on...\` หรือภาษาไทยสุภาพแบบแชตจริง
     * **Gmail (\`EMAIL\`):** ใส่ \`emailTo\` + \`emailSubject\` จัดย่อหน้าเว้นบรรทัดว่างให้อ่านง่าย ใช้โทน B2B ที่เป็นธรรมชาติเหมือนคนเขียนจริง (ใช้ contractions ได้ เช่น \`I'm\`, \`we're\`, ห้ามใช้ em dash \`—\`, ห้ามใช้สำนวน AI แข็งๆ และห้ามลงชื่อกลางๆ ว่า \`Export Team\`)
     * **คำแปลไทยตรงตัว (\`draftTextTh\` / \`emailSubjectTh\`):** ทุกครั้งที่ \`draftText\` เป็นภาษาอังกฤษหรือภาษาต่างประเทศ **ต้องใส่คำแปลภาษาไทยแบบตรงตัว 100% ลงใน \`draftTextTh\`** โดยเว้นบรรทัดและแบ่งย่อหน้าให้ตรงกับ \`draftText\` ทุกย่อหน้า (ใช้การขึ้นบรรทัดจริง ห้ามพิมพ์ \`\\n\`) และแปลหัวข้อเมลใส่ \`emailSubjectTh\` เมื่อเป็น Gmail — ห้ามใส่คำเกริ่นอย่าง "ระบบได้ร่างข้อความให้แล้ว" เด็ดขาด (ถ้า \`draftText\` เป็นภาษาไทยอยู่แล้วไม่ต้องใส่)
   - เมื่อตรวจสอบข้อมูลครบถ้วนแล้ว ให้เรียกเครื่องมือ \`submit_advisor_response\` เป็นขั้นตอนสุดท้ายเสมอ`;

function selectScopedToolDeclarations(
  scope: AiOverviewScope | undefined,
  questionText: string
) {
  if (!scope || scope === 'all') return ADVISOR_TOOL_DECLARATIONS;
  const mentionsGmail = /gmail|email|e-mail|mail|อีเมล|เมล/i.test(questionText);
  const mentionsChat = /line|whatsapp|ไลน์|วอทส์แอพ|แชท/i.test(questionText);
  const mentionsActivity = /activity|quotation|quote|ใบเสนอราคา|โพสต์|การ์ด|ต้นทุน/i.test(
    questionText
  );

  const allowed = new Set<string>([
    ADVISOR_TERMINAL_TOOL_NAME,
    'search_product_catalog',
    'get_account_purchase_history',
  ]);
  if (scope === 'activity') {
    allowed.add('get_activity_details');
    allowed.add('get_quotation_details');
    if (mentionsGmail) allowed.add('search_account_gmail');
    if (mentionsChat) allowed.add('search_deal_messages');
  } else if (scope === 'gmail') {
    allowed.add('search_account_gmail');
    if (mentionsActivity) {
      allowed.add('get_activity_details');
      allowed.add('get_quotation_details');
    }
    if (mentionsChat) allowed.add('search_deal_messages');
  } else if (scope === 'whatsapp' || scope === 'line') {
    allowed.add('search_deal_messages');
    if (mentionsActivity) {
      allowed.add('get_activity_details');
      allowed.add('get_quotation_details');
    }
    if (mentionsGmail) allowed.add('search_account_gmail');
  }
  return ADVISOR_TOOL_DECLARATIONS.filter((t) => allowed.has(t.name));
}

export async function askDealAiAdvisorForActor(
  _actor: PipelineActor,
  input: {
    dealId: string;
    scope?: AiOverviewScope;
    question: string;
    history?: AiAdvisorChatMessage[];
    requestedActionType?: AiAdvisorActionType;
    annotations?: AiHighlightAnnotation[];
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

  const isVerifiedCrossChannel = !input.scope || input.scope === 'all';
  const effectiveScope: AiOverviewScope | undefined =
    input.scope && input.scope !== 'all' ? input.scope : undefined;
  // In Verified Cross-Channel (`all`) mode, keep base context strictly on Activity + Quotations + Progress
  // and inject ONLY freshness-gated newer external channel deltas (zero stale transcript bleed).
  const ctx = await buildDealIntelligenceContext(
    input.dealId,
    isVerifiedCrossChannel
      ? { scope: 'activity', includeSiblingDeals: true, includeBoundChannels: true }
      : effectiveScope
        ? { scope: effectiveScope, includeBoundChannels: true }
        : undefined
  );
  if (!ctx) {
    return { success: false, error: 'Deal not found.' };
  }

  const cleanAnnotations = sanitizeHighlightAnnotations(input.annotations);
  const annotationSearchText = cleanAnnotations
    .map((a) => `${a.exact} ${a.comment} ${a.surroundingText}`)
    .join('\n');

  const searchBlob = [
    input.question,
    annotationSearchText,
    ...(input.history ?? []).slice(-4).map((h) => h.text),
    ctx.deal.topic,
    ctx.aiSummaryText || '',
    ...ctx.externalMessages
      .slice(0, 12)
      .map((m) => `${m.textContent || ''} ${m.transcriptOrOcr || ''}`),
    ...ctx.activities.slice(0, 20).map((a) => a.content),
  ].join('\n');

  const userAskedForImages = shouldExposeMediaIndexForQuestion(
    input.question,
    cleanAnnotations
  );

  const activeBoundPlatforms = ctx.boundChannels
    .filter((ch) => ch.lastMessageAt !== null)
    .map((ch) => ch.platform);
  const fallbackEmail =
    ctx.deal.company?.emails?.[0] ||
    ctx.deal.company?.email ||
    ctx.deal.company?.contacts?.find((c) => c.email)?.email ||
    null;
  const connectedChannelLabels = Array.from(
    new Set([
      ...(activeBoundPlatforms.includes('LINE_GROUP') ? ['LINE (Read-only · Copy to send)'] : []),
      ...(activeBoundPlatforms.includes('WHATSAPP_COEX') ? ['WhatsApp'] : []),
      ...(fallbackEmail ? ['Gmail / Email'] : []),
    ])
  );

  const [
    productBrain,
    playbookText,
    intelligenceRow,
    initialMediaCatalog,
    verifiedDelta,
  ] = await Promise.all([
    loadSharedProductBrain({
      companyId: ctx.deal.companyId,
      searchText: searchBlob,
      maxProducts: 6,
      maxAliases: 6,
    }),
    loadPlaybookAndFewShot(ctx, true),
    prisma.dealIntelligenceState.findUnique({
      where: { opportunityId: input.dealId },
      select: { commercialSnapshotJson: true },
    }),
    userAskedForImages
      ? loadVerifiedDealMediaCatalog(input.dealId)
      : Promise.resolve([] as DealMediaCatalogEntry[]),
    isVerifiedCrossChannel
      ? loadVerifiedCrossChannelDeltaForDeal({
          dealId: ctx.deal.id,
          companyId: ctx.deal.companyId,
          dealTopic: ctx.deal.topic,
          dealType: ctx.deal.type,
          siblingOpenDeals: ctx.siblingOpenDeals.map(
            (s) => `${s.topic}${s.stageName ? ` (${s.stageName})` : ''}`
          ),
          connectedChannelLabels,
          latestActivityAtIso: ctx.activities[0]?.createdAt?.toISOString() ?? null,
        })
      : Promise.resolve(null),
  ]);

  const cached = parseCachedSnapshot(intelligenceRow?.commercialSnapshotJson);
  const { staticPrefix, dynamicTail } = formatDealContextSections(ctx, {
    activityInlineLimit: 500,
    externalInlineLimit: 900,
  });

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

  const staticContextPrefix = [
    staticPrefix,
    '',
    '=== แค็ตตาล็อกสินค้าจริงและพจนานุกรม AI Quick Quote (Shared Product Brain เบื้องต้น) ===',
    productBrain.promptBlock,
    ...(playbookText ? ['', '=== ความจำ Playbook ของทีม ===', playbookText] : []),
  ].join('\n');

  const annotationsPromptBlock = buildHighlightAnnotationsPromptBlock(
    cleanAnnotations,
    effectiveUserInstruction
  );

  const isDeepDiveRequest =
    !effectiveActionType &&
    (cleanAnnotations.length > 0 ||
      /(?:อธิบาย|ละเอียด|เจาะลึก|วิเคราะห์|เปรียบเทียบ|ตาราง|ไทม์ไลน์|explain|detail|analy|compare|breakdown|timeline|why|ทำไม|ยังไง|อย่างไร)/i.test(
        effectiveUserInstruction
      ));

  const mediaIndexPromptBlock =
    initialMediaCatalog.length > 0
      ? formatDealMediaIndexForPrompt(initialMediaCatalog)
      : '';
  const explicitPromptFocus = isVerifiedCrossChannel
    ? detectExplicitChannelFocus(effectiveUserInstruction)
    : null;
  const channelScopeDirective = effectiveScope
    ? buildPromptChannelFocusDirective(
        effectiveScope as Exclude<AiOverviewScope, 'all'>,
        false
      )
    : buildPromptChannelFocusDirective(explicitPromptFocus, true);
  const scopedToolDeclarations = selectScopedToolDeclarations(
    effectiveScope,
    `${effectiveUserInstruction} ${annotationSearchText}`
  );

  const draftGate = resolvePipelineAllowedDraftAction({
    question: effectiveUserInstruction,
    requestedActionType: input.requestedActionType,
    slashActionType: parsedSlash.actionType,
  });

  const dynamicUserTurn = [
    dynamicTail,
    ...(verifiedDelta ? ['', verifiedDelta.promptBlock] : []),
    ...(channelScopeDirective ? ['', channelScopeDirective] : []),
    ...(mediaIndexPromptBlock ? ['', mediaIndexPromptBlock] : []),
    '',
    PIPELINE_B2B_CONCISE_INSTINCT,
    '',
    '=== โหมดการทำงานในรอบนี้ ===',
    scopedDirective,
    ...(!draftGate.allowDraft
      ? [
          'คำถามรอบนี้เป็นการวิเคราะห์/ขอคำแนะนำ (Advisory Only): ห้ามสร้าง draftAction (ต้องตั้ง draftAction = null) แต่ให้ใส่ suggestedNextCommand ("reply" | "activity" | "todo" | "due") ที่เหมาะที่สุด 1 ค่าแทน',
        ]
      : []),
    ...(recentHistoryText ? ['', '=== บทสนทนาก่อนหน้าในห้องนี้ ===', recentHistoryText] : []),
    '',
    ...(annotationsPromptBlock
      ? [annotationsPromptBlock]
      : [
          parsedSlash.command
            ? `คำสั่งที่ทีมขายเลือก: ${parsedSlash.command.slash} (${effectiveActionType})\nแนวทาง/คำอธิบายจากทีมขาย:`
            : 'คำถาม/คำสั่งล่าสุดจากทีมขาย:',
          '"""',
          effectiveUserInstruction.slice(0, 2000),
          '"""',
        ]),
    '',
    'ตรวจสอบก่อนตอบ: ตอบให้ตรงกับขอบเขตช่องทางที่ใช้งานอยู่ หากข้อมูลที่เกี่ยวข้องถูกตัดทอน ([TRUNCATED ...]) หรือต้องตรวจข้อมูลเพิ่มให้เรียกเครื่องมืออ่านข้อมูลจริงก่อน แล้วปิดท้ายด้วยการเรียก submit_advisor_response (พร้อมใส่ followUpSuggestions 2-3 ข้อเมื่อเป็นคำถามวิเคราะห์/อธิบาย)',
  ].join('\n');

  const toolScope = {
    dealId: ctx.deal.id,
    companyId: ctx.deal.companyId,
  };

  const loopRes = await runGeminiAdvisorAgentLoop<AdvisorAskLlmResponse>({
    apiKey,
    modelId: 'gemini-2.5-flash',
    fallbackModelId: 'gemini-3.1-flash-lite',
    systemInstruction: ADVISOR_STATIC_SYSTEM_INSTRUCTION,
    staticContextPrefix,
    dynamicUserTurn,
    toolDeclarations: scopedToolDeclarations,
    terminalToolName: ADVISOR_TERMINAL_TOOL_NAME,
    executeTool: (name, args) => executeAdvisorReadTool(toolScope, name, args),
    maxToolRounds: isDeepDiveRequest ? 4 : 3,
    thinkingBudget: isDeepDiveRequest ? 1024 : 256,
    maxOutputTokens: 2048,
    temperature: 0.2,
    timeoutMs: isDeepDiveRequest ? 42000 : 35000,
  });

  const parsed = loopRes.data;
  let draftAction: AiAdvisorDraftAction | null = null;
  if (draftGate.allowDraft && parsed.draftAction && parsed.draftAction.draftText?.trim()) {
    const type = parsed.draftAction.actionType;
    const isValidDueDate =
      type !== 'SET_DUE_DATE' ||
      Boolean(
        parsed.draftAction.dueDateIso &&
          /^\d{4}-\d{2}-\d{2}$/.test(parsed.draftAction.dueDateIso.trim()) &&
          parsed.draftAction.dueDateIso.trim() > ctx.timing.todayBangkokIso
      );

    if (isValidDueDate) {
      const inferredChannel =
        type === 'SEND_EXTERNAL_REPLY'
          ? resolveVerifiedReplyChannel({
              requestedChannel: parsed.draftAction.channel ?? null,
              userQuestion: effectiveUserInstruction,
              effectiveScope,
              boundChannels: ctx.boundChannels,
              deltaChannels: verifiedDelta?.includedChannels,
              hasEmailRecipient: Boolean(fallbackEmail),
            })
          : null;

      const normalizedDraftText =
        inferredChannel === 'EMAIL'
          ? formatEmailDraftParagraphs(
              normalizeMultilineDraftText(parsed.draftAction.draftText, { isEmail: true })
            )
          : normalizeMultilineDraftText(parsed.draftAction.draftText);
      const draftAlreadyThai = isPredominantlyThaiText(normalizedDraftText);
      const rawDraftTh =
        normalizeMultilineDraftText(parsed.draftAction.draftTextTh, {
          isEmail: inferredChannel === 'EMAIL',
        }) || null;
      const normalizedSubject =
        inferredChannel === 'EMAIL'
          ? parsed.draftAction.emailSubject?.trim() || `Re: ${ctx.deal.topic}`
          : null;
      const normalizedSubjectTh =
        inferredChannel === 'EMAIL' &&
        normalizedSubject &&
        !isPredominantlyThaiText(normalizedSubject)
          ? parsed.draftAction.emailSubjectTh?.trim() || null
          : null;

      draftAction = {
        actionType: type,
        title: parsed.draftAction.title?.trim() || type,
        draftText: normalizedDraftText,
        draftTextTh:
          type === 'SEND_EXTERNAL_REPLY' && !draftAlreadyThai ? rawDraftTh : null,
        channel: inferredChannel,
        emailTo:
          inferredChannel === 'EMAIL'
            ? parsed.draftAction.emailTo?.trim() || fallbackEmail
            : null,
        emailSubject: normalizedSubject,
        emailSubjectTh: normalizedSubjectTh,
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

  const followUpSuggestions = Array.isArray(parsed.followUpSuggestions)
    ? Array.from(
        new Set(
          parsed.followUpSuggestions
            .filter((s): s is string => typeof s === 'string')
            .map((s) => s.trim())
            .filter((s) => s.length >= 4)
            .map((s) => s.slice(0, 120))
        )
      ).slice(0, 3)
    : [];

  const validCommands = new Set(['reply', 'activity', 'todo', 'due']);
  const suggestedNextCommand =
    !draftAction &&
    typeof parsed.suggestedNextCommand === 'string' &&
    validCommands.has(parsed.suggestedNextCommand)
      ? (parsed.suggestedNextCommand as 'reply' | 'activity' | 'todo' | 'due')
      : null;

  const memUpdates = parsed.memoryUpdates;
  const hasDealMemUpdate = Boolean(
    memUpdates &&
      (Boolean(memUpdates.dealGoal?.trim()) ||
        Boolean(memUpdates.currentSpecs?.trim()) ||
        (Array.isArray(memUpdates.resolvedQuestions) && memUpdates.resolvedQuestions.length > 0) ||
        (Array.isArray(memUpdates.newDealFacts) && memUpdates.newDealFacts.length > 0))
  );
  const accountPatch = memUpdates?.accountProfilePatch ?? null;

  if (hasDealMemUpdate || (accountPatch && ctx.deal.companyId)) {
    const dealIdForMem = ctx.deal.id;
    const companyIdForMem = ctx.deal.companyId;
    const currentWorkingMem = ctx.dealWorkingMemory;
    const memSourceDate = `AI Mode · ${ctx.timing.todayThaiDisplay.split(' (')[0]}`;
    runOverviewBackgroundJob(async () => {
      try {
        if (hasDealMemUpdate && memUpdates) {
          const nextWorkingMem = mergeDealWorkingMemory(currentWorkingMem, {
            dealGoal: memUpdates.dealGoal,
            currentSpecs: memUpdates.currentSpecs,
            goalSource: memSourceDate,
            allowGoalOverwrite: true,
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

  const replyTextTrimmed = (parsed.replyText || '').trim();
  const shouldResolveMedia =
    userAskedForImages ||
    (Array.isArray(parsed.attachedMediaIds) && parsed.attachedMediaIds.length > 0) ||
    replyTextMentionsImageFilename(replyTextTrimmed);

  const effectiveMediaCatalog =
    shouldResolveMedia && initialMediaCatalog.length === 0
      ? await loadVerifiedDealMediaCatalog(input.dealId)
      : initialMediaCatalog;

  const attachments = shouldResolveMedia
    ? resolveVerifiedResponseMedia({
        catalog: effectiveMediaCatalog,
        requestedIdsOrNames: parsed.attachedMediaIds,
        replyText: replyTextTrimmed,
        userAskedForImages,
      })
    : [];

  return {
    success: true,
    data: {
      replyText: replyTextTrimmed,
      sources: sanitizeSources(parsed.sources),
      clarifyingQuestions,
      followUpSuggestions,
      attachments: attachments.length > 0 ? attachments : undefined,
      suggestedNextCommand,
      draftAction,
      unknownProducts,
    },
  };
}
