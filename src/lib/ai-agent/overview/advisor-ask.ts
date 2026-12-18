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
} from '../types';
import { loadPlaybookAndFewShot, loadSharedProductBrain } from './product-brain-loader';
import { parseCachedSnapshot, sanitizeSources } from './snapshot-codec';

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
   - เมื่อร่างข้อความตอบกลับ (\`actionType = SEND_EXTERNAL_REPLY\`): เลือก \`channel\` ให้ตรงช่องทางจริง (\`EMAIL\` พร้อม \`emailTo\` + \`emailSubject\` สำหรับตอบเมล, \`WHATSAPP_COEX\` สำหรับ WhatsApp, หรือ \`LINE_GROUP\` สำหรับร่างคัดลอกไปวางใน LINE) และสำหรับอีเมล (\`EMAIL\`) ต้องจัดย่อหน้าเว้นบรรทัดว่างให้สวยงามเสมอ
   - เมื่อตรวจสอบข้อมูลครบถ้วนแล้ว ให้เรียกเครื่องมือ \`submit_advisor_response\` เป็นขั้นตอนสุดท้ายเสมอ`;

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
    ...ctx.externalMessages
      .slice(0, 12)
      .map((m) => `${m.textContent || ''} ${m.transcriptOrOcr || ''}`),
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

  const staticContextPrefix = [
    staticPrefix,
    ...(playbookText ? ['', '=== ความจำ Playbook ของทีม ===', playbookText] : []),
  ].join('\n');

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
    runOverviewBackgroundJob(async () => {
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
