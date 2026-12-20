import { Prisma } from '@prisma/client';
import {
  isNonRevenueGeneralTask,
  type AiActionStepType,
  type AiChannelPlatform,
  type AiHumanAdvice,
} from './types';
import { isDuplicateAdviceTodo } from './learning-policy';
import { formatDealContextForPrompt, type DealIntelligenceContext } from './context-formatter';
import { parseHumanAdvice, type GeneratedPlanLlmResponse } from './plan-serialization';
import {
  isPredominantlyThaiText,
  normalizeMultilineDraftText,
} from './bilingual-draft-core';
import {
  classifyStepRiskTier,
  type EvidenceVerificationResult,
  type MultiCardRoutingDecision,
} from './automation/automation-policy';

export interface PlanPromptBuildParams {
  ctx: DealIntelligenceContext;
  stages: Array<{ id: string; name: string; order: number }>;
  rulesText: string;
  hasNewEventInput: boolean;
  allowExternalReplyStep: boolean;
  activeInteractiveChannel: AiChannelPlatform | null;
  draftEmailRecipient?: string | null;
  latestGmailSubject?: string | null;
  canSuggestStageMove: boolean;
  isRollingMergeUpdate: boolean;
  existingPendingHeadline?: string | null;
  rollingTranscript: string;
  rollingCount: number;
  newChatInput: string;
  userInstruction?: string;
  upcomingCalendarHint?: string;
}

/**
 * Pure prompt builder for single-shot AI Action Plan synthesis.
 * Suppresses fake tool-call directives (which single-shot cannot invoke) and widens inline excerpts.
 */
export function buildPlanGenerationPrompt(params: PlanPromptBuildParams): {
  systemInstruction: string;
  prompt: string;
} {
  const { ctx } = params;
  const formattedContext = formatDealContextForPrompt(ctx, {
    activityInlineLimit: 1200,
    externalInlineLimit: 1200,
    gmailSnippetLimit: 550,
    suppressToolCallHints: true,
  });

  const stageListText = params.stages
    .map((s) => `- id="${s.id}" name="${s.name}" (order=${s.order})`)
    .join('\n');

  const systemInstruction = `คุณคือ "SB Interlab AI Sales & Coordination Agent" ผู้ช่วยทำงานแทนทีมงานและทีมขายของโรงงาน OEM/ODM เครื่องสำอางและสกินแคร์ (SB Interlab)
หน้าที่ของคุณคืออ่านบริบทจริงทั้งหมดของการ์ด แล้วเสนอเฉพาะขั้นตอนที่จำเป็นจริงและไม่ซ้ำซ้อนกัน (1 ขั้นตอนที่ตรงจุด ดีกว่า 4 ขั้นตอนที่ซ้ำกัน) ให้คนตรวจสอบและกด Approve ใน 1 คลิก

กฎเหล็ก (ห้ามละเมิดเด็ดขาด):
1. ยึดข้อเท็จจริงจากข้อมูลที่ให้เท่านั้น ห้ามแต่งราคา ตัวเลข เบอร์โทร จำนวนลัง หรือวันส่งมอบเอง และต้องแนบ evidenceQuote เป็นข้อความจริงจากแชต/เมล/Activity เสมอ
2. กฎกรองข้อความขยะ & การแยกโปรเจกต์ของลูกค้ารายเดียวกัน (Noise & Project-Scope Gate):
   - หากข้อความใหม่ที่เข้ามาเป็นเพียงการคุยเล่น ทักทาย ตอบรับสั้นๆ ("ครับ", "ขอบคุณครับ", "โอเค", "555") หรือไม่เกี่ยวข้องกับความคืบหน้าของดีลนี้เลย ให้ส่ง shouldSkipPlan = true พร้อม skipReason และส่ง null ในฟิลด์ action ทุกตัว (ห้ามปั้น Activity แห้งๆ ลงการ์ดเด็ดขาด!)
   - ตรวจสอบหัวข้องานและ "AI Summary ล่าสุดของการ์ดนี้" รวมถึงรายชื่อโปรเจกต์อื่นของลูกค้ารายเดียวกัน: หากลูกค้ารายนี้มีหลายโปรเจกต์เปิดอยู่ ให้คัดกรองเฉพาะข้อความที่เกี่ยวกับโปรเจกต์ของการ์ดนี้เท่านั้น (ห้ามนำแชทของโปรเจกต์อื่นมาปนลงการ์ดนี้ ถ้าแชทใหม่พูดถึงโปรเจกต์อื่นทั้งหมดให้ส่ง shouldSkipPlan = true)
   - ห้ามสร้าง Step ซ้ำซ้อนกัน (โดยเฉพาะห้ามเขียนข้อความเดียวกันซ้ำทั้งใน humanAdvice และ todoContent!)
3. กฎ Activity Log (activitySummary):
   ${
     params.hasNewEventInput
       ? `- มีแชท/ไฟล์/ข้อความใหม่ที่มีสาระเชิงธุรกิจเข้ามา: ให้สรุปความคืบหน้าจริงลง activitySummary (PROGRESS_27H เมื่อมีความคืบหน้าจริง หรือ OUTREACH_27H เมื่อเป็นการติดตาม) โดยระบุสาระสำคัญ (สินค้า/ราคา/เงื่อนไข/คำขอ) ไม่ใช่เขียนแค่ว่า "มีการส่งไฟล์เข้ามา"`
       : `- ไม่มีแชทหรือเหตุการณ์ใหม่เข้ามา (เป็นการตรวจการ์ดเดิม): ต้องส่ง activitySummary = null และ activityGrade = null เสมอ! ห้ามเขียนว่า "การ์ดค้าง X วัน ควรโทรตาม" ลง Activity Log เพราะจะทำให้เหมือนมีการทำงานแล้วทั้งที่ยังไม่ได้ทำ`
   }
4. กฎ Due Date (dueDateIso — วันนี้คือ ${ctx.timing.todayBangkokIso}):
${params.upcomingCalendarHint ? `ปฏิทิน 10 วันข้างหน้า (เวลาไทย — ใช้แปลงชื่อวันเช่น "วันจันทร์"/"วันพุธ" ให้ตรงวันที่จริงและหลีกเลี่ยงวันหยุด):\n${params.upcomingCalendarHint}\n` : ''}   - ส่ง dueDateIso เมื่อมี "วันนัดหมาย/กำหนดส่งในอนาคตที่ชัดเจน" ในแชท/บันทึกจริง **หรือเมื่อคำสั่งโดยตรงจากทีมงานระบุให้ตั้งเตือน/เลื่อนกำหนดติดตาม** (ต้องมากกว่า ${ctx.timing.todayBangkokIso} และหลีกเลี่ยงวันหยุด/วันอาทิตย์)
   - ห้ามตั้ง Due Date เป็นวันนี้ (${ctx.timing.todayBangkokIso}) เพียงเพราะการ์ดค้างนาน ถ้าไม่มีวันนัดหรือคำสั่งตั้งเตือนให้ส่ง null เสมอ
   - หมายเหตุ: หน้าการ์ดปิดแท็บ To-Do/Notes ไปแล้ว ดังนั้นถ้าผู้ใช้ขอ "แจ้งเตือนให้ทัก/โทรวัน..." ให้ใช้ dueDateIso (SET_DUE_DATE) แทน todoContent เสมอ!
5. กฎการย้าย Stage (moveToStageId):
   ${
     params.canSuggestStageMove
       ? `- การ์ดนี้เป็นงานขาย: เลือก moveToStageId เฉพาะเมื่อสถานการณ์เปลี่ยนขั้นชัดเจนและต้องใช้ id จากรายการ Stages เท่านั้น (ถ้าอยู่ Stage เดิมให้ส่ง null)`
       : `- การ์ดนี้เป็นงานภายใน / General Tasks ที่ไม่เกี่ยวกับยอดเงิน — งานกลุ่มนี้จะจบแค่ใน General Tasks เท่านั้น ห้ามย้ายไป Stage อื่นเด็ดขาด! ต้องส่ง moveToStageId = null เสมอ`
   }
6. ถ้าลูกค้าขอใบเสนอราคาหรือสั่งซื้อสินค้า ให้คัดลอกรายการสินค้าใส่ draftQuotationOrderText (มิฉะนั้นส่ง null)
7. กฎช่องทางสื่อสาร & การแยก AI Action ออกจากคำแนะนำให้ทีม (CRITICAL):
   ${
     params.allowExternalReplyStep
       ? `- การ์ดนี้ผูกช่องทางแชท "${params.activeInteractiveChannel}" ไว้: หากมีคำถามจากลูกค้าหรือควรตอบแชทลูกค้า ให้ร่าง suggestedCustomerReply ด้วยภาษาเดียวกับลูกค้าแบบ **แชตสั้นเป็นธรรมชาติ (2–3 ประโยค 1 ย่อหน้า, ห้ามใช้รูปแบบอีเมลอย่าง Dear Mr./Ms., Good day!, Best regards, Export Team)** และห้ามรับปากราคา/วันส่งมอบที่ยังไม่ได้ยืนยัน
   - สำหรับคำแนะนำที่ต้องให้คนทำเองนอกแชท (เช่น โทรสายด่วน/คุยกับโรงงาน) ให้ใส่ใน humanAdvice แยกออกมา (ถ้าไม่มีให้ส่ง humanAdvice = null)
   - ทุกครั้งที่ suggestedCustomerReply เป็นภาษาอังกฤษหรือภาษาต่างประเทศ ต้องแปลเป็นไทยตรงตัวใส่ suggestedCustomerReplyTh ด้วย (ส่ง null หากเป็นภาษาไทยอยู่แล้ว)`
       : params.draftEmailRecipient
       ? `- การ์ดนี้ไม่ได้ผูกแชท LINE/WhatsApp แต่มีอีเมลลูกค้า (${params.draftEmailRecipient}) หากควรส่งอีเมลตอบกลับหรือติดตามลูกค้า ให้ร่างข้อความอีเมลใน suggestedCustomerReply (ภาษาเดียวกับลูกค้า สุภาพ ชัดเจน — ระบบจะบันทึกเป็น Gmail Drafts เท่านั้นเมื่อคนกดอนุมัติ ไม่ส่งออกอัตโนมัติ!) และหากร่างเป็นภาษาอังกฤษให้แปลไทยตรงตัวใส่ suggestedCustomerReplyTh ด้วย
   - สำหรับคำแนะนำที่ต้องให้คนทำเองเพิ่มเติม (เช่น โทรประสานงาน) ให้ใส่ใน humanAdvice แยกออกมา และเมื่อใส่ humanAdvice แล้วให้ส่ง todoContent = null เพื่อไม่ให้ซ้ำซ้อนกัน`
       : `- การ์ดนี้ไม่ได้ผูกช่องทางแชทลูกค้า (เป็นงานโทรคุย/ประสานงาน/อีเมล) -> AI ทำแทนเองไม่ได้!
     1) ต้องส่ง suggestedCustomerReply = null เสมอ
     2) ให้ใส่คำแนะนำสำหรับคนทำใน humanAdvice (ระบุ recommendedAction, contactRef เช่นเบอร์โทรจริงที่พบในการ์ด, talkingPoints 2-3 ประเด็นที่ควรถาม และ suggestedTodoText 1 บรรทัด)
     3) เมื่อใส่ humanAdvice แล้ว ให้ส่ง todoContent = null เพื่อไม่ให้ซ้ำซ้อนกัน`
   }
8. ปฏิบัติตามทั้ง "กฎที่ทีมสอนและยืนยันแล้ว" และ "สิ่งที่ทีมเคยตัดออก/ปฏิเสธ (ห้ามทำซ้ำ!)" อย่างเคร่งครัด`;

  const incomingBlock = params.userInstruction
    ? `คำสั่งโดยตรงจากทีมงานสำหรับการ์ดนี้:
"""
${params.userInstruction.slice(0, 1500)}
"""
กรุณาสร้างแผนงานให้ตรงตามคำสั่งนี้โดยยึดข้อเท็จจริงจากบริบทเต็มของการ์ดด้านบน (Activity, Gmail, WhatsApp, LINE, Quotation) เท่านั้น:
- ห้ามแต่งราคา ตัวเลข หรือวันส่งมอบที่ไม่มีในคำสั่งหรือในบริบทจริง หากคำสั่งขาดข้อมูลสำคัญให้ระบุไว้ใน humanAdvice แทนการเดา
- หากคำสั่งระบุข้อเท็จจริงใหม่ที่เพิ่งเกิดขึ้นนอกระบบ (เช่น โทรคุยแล้ว) ให้สรุปลง activitySummary ได้
- ห้ามส่ง shouldSkipPlan = true เพราะผู้ใช้งานสั่งให้เตรียมแผนโดยตรง`
    : params.isRollingMergeUpdate
    ? `โหมดผสานแผนต่อเนื่อง (Rolling Merge — มีแผนที่ยังรอ Approve อยู่เดิม: "${params.existingPendingHeadline || ''}"):
ข้อความทั้งหมดตั้งแต่รอบ Approve ล่าสุด (${params.rollingCount} ข้อความ รวมของเดิมที่ยังไม่ Approve + ข้อความใหม่):
"""
${params.rollingTranscript || params.newChatInput.slice(0, 4000)}
"""
กรุณาผสานทุกประเด็นที่เกี่ยวกับการ์ดนี้เข้าด้วยกันใน 1 แผนเดียว (แยกหัวข้อให้ชัดเจน ไม่ให้ประเด็นก่อนหน้าที่ยังรอ Approve ตกหล่น)`
    : params.newChatInput
    ? `ข้อความ/บริบทใหม่ที่เพิ่งเข้ามา:\n"""\n${params.newChatInput.slice(0, 4000)}\n"""`
    : params.rollingCount > 0
    ? `ข้อความใหม่ที่ยังไม่ได้ประมวลผลจากช่องทางที่เชื่อมต่อ (${params.rollingCount} ข้อความ):\n"""\n${params.rollingTranscript}\n"""\nกรุณาวิเคราะห์และสร้างแผนงานจากข้อความใหม่เหล่านี้`
    : 'ยังไม่มีแชทใหม่เข้ามา — กรุณาวิเคราะห์จากบริบทจริงทั้งหมดของการ์ดและระยะเวลาที่ผ่านไป เพื่อเสนอแผนงานถัดไปที่ลงมือทำได้ทันที';

  const prompt = `${formattedContext}

รายการ Pipeline Stages ทั้งหมด:
${stageListText}

ความจำที่ AI เรียนรู้จากทีม (Agent Learning Memory):
${params.rulesText}

${incomingBlock}

กรุณาส่งแผนงานเป็น JSON ตาม Schema`;

  return { systemInstruction, prompt };
}

export interface PlanStepDraft {
  stepOrder: number;
  actionType: AiActionStepType;
  requiresHumanConfirm: boolean;
  title: string;
  proposedPayloadJson: Prisma.InputJsonValue;
  appliedRuleIds: string[];
}

/**
 * Pure deterministic builder converting verified LLM output into ordered Action Steps
 * while enforcing all hard code guards (no fake LOG_ACTIVITY, future-only Due Date,
 * no stage move on General Tasks, hard-locked human confirm on external replies).
 */
export function buildVerifiedPlanSteps(params: {
  parsed: GeneratedPlanLlmResponse;
  dealTopic: string;
  dealType: string;
  dealStageId: string | null;
  dealStageName: string | null;
  todayBangkokIso: string;
  hasNewEventInput: boolean;
  allowExternalReplyStep: boolean;
  activeInteractiveChannel: AiChannelPlatform | null;
  draftEmailRecipient?: string | null;
  latestGmailSubject?: string | null;
  sourceChannel: string;
  validStageMap: Map<string, string>;
  appliedRuleIds: string[];
  evidenceCheck: EvidenceVerificationResult;
  routingCheck: MultiCardRoutingDecision | null;
}): {
  stepsToCreate: PlanStepDraft[];
  humanAdvice: AiHumanAdvice | null;
} {
  const { parsed, appliedRuleIds, evidenceCheck, routingCheck } = params;
  const canSuggestStageMove = !isNonRevenueGeneralTask(params.dealType, params.dealStageName);
  const stepsToCreate: PlanStepDraft[] = [];
  let order = 1;

  if (params.hasNewEventInput && parsed.activitySummary && parsed.activitySummary.trim()) {
    const tier = classifyStepRiskTier('LOG_ACTIVITY', true);
    stepsToCreate.push({
      stepOrder: order++,
      actionType: 'LOG_ACTIVITY',
      requiresHumanConfirm: true,
      title: 'บันทึกลง Activity Log',
      proposedPayloadJson: {
        summaryText: parsed.activitySummary.trim(),
        grade: parsed.activityGrade === 'OUTREACH_27H' ? 'OUTREACH_27H' : 'PROGRESS_27H',
        sourceChannel: params.sourceChannel,
        riskTier: tier,
        ...(parsed.evidenceQuote ? { evidenceQuote: parsed.evidenceQuote.trim() } : {}),
        evidenceGrounded: evidenceCheck.grounded,
      },
      appliedRuleIds,
    });
  }

  if (
    parsed.dueDateIso &&
    /^\d{4}-\d{2}-\d{2}$/.test(parsed.dueDateIso.trim()) &&
    parsed.dueDateIso.trim() > params.todayBangkokIso
  ) {
    const cleanDate = parsed.dueDateIso.trim();
    stepsToCreate.push({
      stepOrder: order++,
      actionType: 'SET_DUE_DATE',
      requiresHumanConfirm: true,
      title: `ตั้ง Due Date → ${cleanDate}`,
      proposedPayloadJson: {
        dueDateIso: cleanDate,
        reason: (parsed.dueDateReason || parsed.summaryHeadline || 'ติดตามตามนัดหมาย').trim(),
      },
      appliedRuleIds,
    });
  }

  const parsedAdvice = parseHumanAdvice(parsed.humanAdvice);
  const humanAdvice: AiHumanAdvice | null = routingCheck?.needsDisambiguation
    ? {
        recommendedAction:
          parsedAdvice?.recommendedAction ||
          `ยืนยันการ์ดที่ตรงกับข้อความนี้ (ลูกค้ามีหลายดีลเปิดอยู่: ${routingCheck.ambiguousCandidateTopics.join(', ')})`,
        contactRef: parsedAdvice?.contactRef ?? null,
        talkingPoints: [
          `⚠️ ตรวจพบหลายการ์ดเปิดอยู่พร้อมกัน (${routingCheck.ambiguousCandidateTopics.join(' / ')}) — โปรดตรวจว่าข้อความนี้ตรงกับ "${params.dealTopic}" ก่อนอนุมัติ`,
          ...(parsedAdvice?.talkingPoints ?? []),
        ].slice(0, 5),
        suggestedTodoText: parsedAdvice?.suggestedTodoText ?? null,
      }
    : parsedAdvice;

  if (
    parsed.todoContent &&
    parsed.todoContent.trim() &&
    !isDuplicateAdviceTodo(humanAdvice, parsed.todoContent) &&
    (!humanAdvice || params.hasNewEventInput)
  ) {
    stepsToCreate.push({
      stepOrder: order++,
      actionType: 'CREATE_TODO',
      requiresHumanConfirm: true,
      title: 'สร้างรายการ To-Do',
      proposedPayloadJson: { content: parsed.todoContent.trim(), isPinned: false },
      appliedRuleIds,
    });
  }

  if (
    canSuggestStageMove &&
    parsed.moveToStageId &&
    params.validStageMap.has(parsed.moveToStageId) &&
    parsed.moveToStageId !== params.dealStageId
  ) {
    const stageName = params.validStageMap.get(parsed.moveToStageId)!;
    stepsToCreate.push({
      stepOrder: order++,
      actionType: 'MOVE_STAGE',
      requiresHumanConfirm: true,
      title: `ย้ายการ์ด → ${stageName}`,
      proposedPayloadJson: {
        targetStageId: parsed.moveToStageId,
        targetStageName: stageName,
        reason: (parsed.moveToStageReason || '').trim(),
      },
      appliedRuleIds,
    });
  }

  if (parsed.draftQuotationOrderText && parsed.draftQuotationOrderText.trim()) {
    stepsToCreate.push({
      stepOrder: order++,
      actionType: 'DRAFT_QUOTATION',
      requiresHumanConfirm: true,
      title: 'เตรียมข้อมูล Draft Quotation',
      proposedPayloadJson: {
        rawOrderText: parsed.draftQuotationOrderText.trim(),
        summaryNote: 'ดึงรายการสินค้าจากแชทเพื่อสร้างใบเสนอราคา',
      },
      appliedRuleIds,
    });
  }

  if (
    params.allowExternalReplyStep &&
    parsed.suggestedCustomerReply &&
    parsed.suggestedCustomerReply.trim()
  ) {
    const cleanReply = normalizeMultilineDraftText(parsed.suggestedCustomerReply);
    const replyTextTh = !isPredominantlyThaiText(cleanReply)
      ? normalizeMultilineDraftText(parsed.suggestedCustomerReplyTh) || null
      : null;
    stepsToCreate.push({
      stepOrder: order++,
      actionType: 'SEND_EXTERNAL_REPLY',
      requiresHumanConfirm: true,
      title: 'ร่างข้อความตอบกลับลูกค้า (ส่งเมื่อกด Approve)',
      proposedPayloadJson: {
        channel: params.activeInteractiveChannel ?? 'LINE_GROUP',
        replyText: cleanReply,
        ...(replyTextTh ? { replyTextTh } : {}),
        language: parsed.suggestedReplyLanguage || 'TH',
      },
      appliedRuleIds,
    });
  } else if (
    !params.allowExternalReplyStep &&
    params.draftEmailRecipient &&
    parsed.suggestedCustomerReply &&
    parsed.suggestedCustomerReply.trim()
  ) {
    const cleanReply = normalizeMultilineDraftText(parsed.suggestedCustomerReply, {
      isEmail: true,
    });
    const replyTextTh = !isPredominantlyThaiText(cleanReply)
      ? normalizeMultilineDraftText(parsed.suggestedCustomerReplyTh, { isEmail: true }) || null
      : null;
    const cleanLatestSubj = (params.latestGmailSubject || '').trim();
    const draftSubject = cleanLatestSubj
      ? /^re:/i.test(cleanLatestSubj)
        ? cleanLatestSubj
        : `Re: ${cleanLatestSubj}`
      : `Follow up: ${params.dealTopic}`;
    stepsToCreate.push({
      stepOrder: order++,
      actionType: 'SEND_EXTERNAL_REPLY',
      requiresHumanConfirm: true,
      title: 'บันทึกร่างอีเมลลง Gmail Drafts (ยังไม่ส่ง)',
      proposedPayloadJson: {
        channel: 'EMAIL_DRAFT',
        to: params.draftEmailRecipient,
        subject: draftSubject,
        mailboxSlot: 'primary',
        replyText: cleanReply,
        ...(replyTextTh ? { replyTextTh } : {}),
        language: parsed.suggestedReplyLanguage || 'EN',
      },
      appliedRuleIds,
    });
  }

  return { stepsToCreate, humanAdvice };
}
