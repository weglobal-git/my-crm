import { after } from 'next/server';
import {
  isExternalCustomerStep,
  type AgentActionPlanDTO,
  type AgentActionStepDTO,
  type AiActionPlanStatus,
  type AiActionStepStatus,
  type AiActionStepType,
  type AiHumanAdvice,
  type AiSourcePreviewItem,
} from './types';

export function runBackgroundJob(task: () => Promise<void> | void) {
  try {
    after(task);
  } catch {
    void Promise.resolve()
      .then(task)
      .catch((err) => {
        console.error('[AI-AGENT-BG-JOB-ERROR]', err);
      });
  }
}

export function parseJsonObject(val: unknown): Record<string, unknown> {
  if (val && typeof val === 'object' && !Array.isArray(val)) {
    return val as Record<string, unknown>;
  }
  return {};
}

function parseSourcePreviews(val: unknown): AiSourcePreviewItem[] {
  if (!Array.isArray(val)) return [];
  return val
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item): AiSourcePreviewItem => ({
      id: typeof item.id === 'string' ? item.id : undefined,
      senderType:
        item.senderType === 'CUSTOMER' || item.senderType === 'STAFF' || item.senderType === 'SYSTEM'
          ? item.senderType
          : 'CUSTOMER',
      senderName: typeof item.senderName === 'string' ? item.senderName : 'Customer',
      text: typeof item.text === 'string' ? item.text : '',
      occurredAt: typeof item.occurredAt === 'string' ? item.occurredAt : undefined,
      platform:
        item.platform === 'LINE_GROUP' ||
        item.platform === 'LINE_1TO1_STAFF' ||
        item.platform === 'WHATSAPP_COEX' ||
        item.platform === 'EMAIL' ||
        item.platform === 'PHONE_OFFLINE' ||
        item.platform === 'MANUAL'
          ? item.platform
          : undefined,
    }))
    .filter((item) => item.text.trim().length > 0);
}

export function parseRawExamples(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    .map((v) => v.trim())
    .slice(0, 5);
}

export function parseHumanAdvice(val: unknown): AiHumanAdvice | null {
  if (!val || typeof val !== 'object' || Array.isArray(val)) return null;
  const obj = val as Record<string, unknown>;
  const recommendedAction =
    typeof obj.recommendedAction === 'string' ? obj.recommendedAction.trim() : '';
  const talkingPoints = Array.isArray(obj.talkingPoints)
    ? obj.talkingPoints
        .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
        .map((s) => s.trim())
        .slice(0, 5)
    : [];
  if (!recommendedAction && talkingPoints.length === 0) return null;
  return {
    recommendedAction: recommendedAction || 'คำแนะนำสำหรับผู้รับผิดชอบงาน',
    contactRef: typeof obj.contactRef === 'string' && obj.contactRef.trim() ? obj.contactRef.trim() : null,
    talkingPoints,
    suggestedTodoText:
      typeof obj.suggestedTodoText === 'string' && obj.suggestedTodoText.trim()
        ? obj.suggestedTodoText.trim()
        : null,
  };
}

export function serializePlan(plan: {
  id: string;
  opportunityId: string;
  threadId: string | null;
  triggerSource: string;
  sourceMessageIds: string[];
  sourcePreviewJson: unknown;
  humanAdviceJson?: unknown;
  summaryHeadline: string;
  status: string;
  confidence: number | null;
  decidedById: string | null;
  decidedBy?: { name: string | null } | null;
  decidedAt: Date | null;
  cancelReasonTag: string | null;
  createdAt: Date;
  steps: Array<{
    id: string;
    planId: string;
    stepOrder: number;
    actionType: string;
    requiresHumanConfirm: boolean;
    title: string;
    proposedPayloadJson: unknown;
    finalPayloadJson: unknown;
    status: string;
    feedbackScore: number | null;
    appliedRuleIds: string[];
    executedResultJson: unknown;
    errorMessage: string | null;
  }>;
}): AgentActionPlanDTO {
  return {
    id: plan.id,
    opportunityId: plan.opportunityId,
    threadId: plan.threadId,
    triggerSource: plan.triggerSource,
    sourceMessageIds: plan.sourceMessageIds || [],
    sourcePreviews: parseSourcePreviews(plan.sourcePreviewJson),
    humanAdvice: parseHumanAdvice(plan.humanAdviceJson),
    summaryHeadline: plan.summaryHeadline,
    status: plan.status as AiActionPlanStatus,
    confidence: plan.confidence,
    decidedById: plan.decidedById,
    decidedByName: plan.decidedBy?.name ?? null,
    decidedAt: plan.decidedAt ? plan.decidedAt.toISOString() : null,
    cancelReasonTag: plan.cancelReasonTag,
    createdAt: plan.createdAt.toISOString(),
    steps: plan.steps
      .slice()
      .sort((a, b) => a.stepOrder - b.stepOrder)
      .map(
        (s): AgentActionStepDTO => ({
          id: s.id,
          planId: s.planId,
          stepOrder: s.stepOrder,
          actionType: s.actionType as AiActionStepType,
          requiresHumanConfirm: isExternalCustomerStep(s.actionType as AiActionStepType)
            ? true
            : s.requiresHumanConfirm,
          title: s.title,
          proposedPayload: parseJsonObject(s.proposedPayloadJson),
          finalPayload: s.finalPayloadJson ? parseJsonObject(s.finalPayloadJson) : null,
          status: s.status as AiActionStepStatus,
          feedbackScore: s.feedbackScore,
          appliedRuleIds: s.appliedRuleIds || [],
          executedResult: s.executedResultJson ? parseJsonObject(s.executedResultJson) : null,
          errorMessage: s.errorMessage,
        })
      ),
  };
}

export const AI_ACTION_PLAN_SCHEMA = {
  type: 'object',
  properties: {
    shouldSkipPlan: {
      type: 'boolean',
      description:
        'ส่ง true เฉพาะเมื่อแชทที่เพิ่งเข้ามาเป็นเพียงการคุยเล่น สติกเกอร์ คำทักทาย/ขอบคุณสั้นๆ หรือข้อความที่ไม่มีความคืบหน้า/คำถามเชิงธุรกิจสำหรับดีลนี้ (เพื่อให้ระบบเงียบและไม่สร้างแผนงานขยะ)',
    },
    skipReason: {
      type: 'string',
      nullable: true,
      description: 'เหตุผลสั้นๆ เมื่อ shouldSkipPlan = true (มิฉะนั้นส่ง null)',
    },
    summaryHeadline: {
      type: 'string',
      description: 'สรุปสั้นๆ 1 บรรทัดภาษาไทยว่าเกิดอะไรขึ้นและ AI เสนอให้ทำอะไร',
    },
    evidenceQuote: {
      type: 'string',
      nullable: true,
      description:
        'คัดลอกข้อความจริง 1 ประโยคสั้นๆ (ตรงตัวจากแชต อีเมล หรือ Activity ล่าสุดในการ์ด) ที่ใช้เป็นหลักฐานสนับสนุนแผนงานนี้ ห้ามแต่งข้อความเอง',
    },
    confidence: {
      type: 'number',
      description: 'ความมั่นใจ 0.0 ถึง 1.0',
    },
    riskLevel: {
      type: 'string',
      enum: ['NONE', 'WARNING', 'CRITICAL'],
      description:
        'CRITICAL = ลูกค้าบ่น/ขู่ยกเลิก/ค้างตอบนาน/กระทบวันส่งมอบ, WARNING = ต่อราคาแรง/เงียบหลังเสนอราคา/ต้องตามด่วน, NONE = ปกติ',
    },
    activitySummary: {
      type: 'string',
      nullable: true,
      description:
        'ข้อความสรุปความคืบหน้าใหม่สำหรับบันทึกลง Activity Log — ต้องส่ง null หากไม่มีเหตุการณ์/แชท/สายโทรใหม่เกิดขึ้นจริง (ห้ามบันทึกข้อความเตือนซ้ำๆ ว่าการ์ดค้างลง Activity)',
    },
    activityGrade: {
      type: 'string',
      enum: ['PROGRESS_27H', 'OUTREACH_27H'],
      nullable: true,
    },
    dueDateIso: {
      type: 'string',
      nullable: true,
      description:
        'วันนัดติดตามในอนาคต (YYYY-MM-DD, ต้องมากกว่าวันนี้เท่านั้น) — เฉพาะเมื่อมีวันนัด/กำหนดส่งจริงระบุในบริบท ห้ามตั้งเป็นวันนี้เพียงเพราะการ์ดค้าง',
    },
    dueDateReason: {
      type: 'string',
      nullable: true,
    },
    todoContent: {
      type: 'string',
      nullable: true,
      description: 'งานที่ผู้รับผิดชอบต้องทำต่อ 1 ข้อที่ชัดเจนพร้อมเบอร์โทร/ผู้ติดต่อ/ประเด็น (ถ้าไม่มีให้เป็น null)',
    },
    moveToStageId: {
      type: 'string',
      nullable: true,
      description:
        'ID ของ Stage ถัดไป (เฉพาะงานขาย SALES_DEAL ที่เปลี่ยนขั้นชัดเจนเท่านั้น — ห้ามย้ายงาน INTERNAL_TASK หรือ General Tasks ให้ส่ง null เสมอ)',
    },
    moveToStageReason: {
      type: 'string',
      nullable: true,
    },
    draftQuotationOrderText: {
      type: 'string',
      nullable: true,
      description: 'รายการสั่งซื้อ/ขอราคาที่ดึงจากแชท (เฉพาะเมื่อลูกค้าขอใบเสนอราคาหรือสั่งสินค้า มิฉะนั้นเป็น null)',
    },
    suggestedCustomerReply: {
      type: 'string',
      nullable: true,
      description: 'ร่างข้อความตอบกลับลูกค้า (ภาษาเดียวกับลูกค้า สุภาพ มืออาชีพ ไม่แต่งราคาเอง — จะรอคนกด Confirm เสมอ)',
    },
    suggestedCustomerReplyTh: {
      type: 'string',
      nullable: true,
      description:
        'คำแปลภาษาไทยแบบตรงตัวของ suggestedCustomerReply สำหรับให้ทีมขายตรวจความหมายก่อนส่ง (ใส่เสมอเมื่อข้อความตอบกลับเป็นภาษาอังกฤษ/ต่างประเทศ ส่ง null หากเป็นภาษาไทยอยู่แล้ว)',
    },
    suggestedReplyLanguage: {
      type: 'string',
      enum: ['TH', 'EN', 'MIXED'],
      nullable: true,
    },
    humanAdvice: {
      type: 'object',
      nullable: true,
      description:
        'คำแนะนำสำหรับคนลงมือทำเอง (ใช้เมื่อ AI ไม่สามารถลงมือทำแทนได้ เช่น ต้องโทรตามเบอร์ 02-507-7858 หรือส่งเอกสารภายนอก — ถ้าไม่มีคำแนะนำสำหรับคนทำเองให้ส่ง null)',
      properties: {
        recommendedAction: {
          type: 'string',
          description: 'สรุป 1 บรรทัดว่าแนะนำให้ทีมทำอะไร (เช่น โทรติดตามความคืบหน้าโครงการ TOP THAI กับเจ้าหน้าที่ DITP)',
        },
        contactRef: {
          type: 'string',
          nullable: true,
          description: 'เบอร์โทร/ชื่อผู้ติดต่อ/อีเมลที่ใช้ติดต่อได้ทันที (เช่น 02-507-7858)',
        },
        talkingPoints: {
          type: 'array',
          items: { type: 'string' },
          description: 'รายการคำถามหรือประเด็นที่ควรถาม/แจ้ง 2-3 ข้อที่เฉพาะเจาะจงจากบริบทการ์ด',
        },
        suggestedTodoText: {
          type: 'string',
          nullable: true,
          description: 'ข้อความสั้น 1 บรรทัด เผื่อผู้ใช้กดปุ่มบันทึกคำแนะนำนี้เป็น To-Do',
        },
      },
      required: ['recommendedAction', 'talkingPoints'],
    },
  },
  required: ['summaryHeadline', 'confidence', 'riskLevel'],
};

export interface GeneratedPlanLlmResponse {
  shouldSkipPlan?: boolean;
  skipReason?: string | null;
  summaryHeadline: string;
  evidenceQuote?: string | null;
  confidence: number;
  riskLevel: 'NONE' | 'WARNING' | 'CRITICAL';
  activitySummary?: string | null;
  activityGrade?: 'PROGRESS_27H' | 'OUTREACH_27H' | null;
  dueDateIso?: string | null;
  dueDateReason?: string | null;
  todoContent?: string | null;
  moveToStageId?: string | null;
  moveToStageReason?: string | null;
  draftQuotationOrderText?: string | null;
  suggestedCustomerReply?: string | null;
  suggestedCustomerReplyTh?: string | null;
  suggestedReplyLanguage?: 'TH' | 'EN' | 'MIXED' | null;
  humanAdvice?: {
    recommendedAction: string;
    contactRef?: string | null;
    talkingPoints: string[];
    suggestedTodoText?: string | null;
  } | null;
}
