import type { AiAdvisorActionType, AiOverviewScope } from './types';

export interface SmartOverviewChip {
  id: string;
  label: string;
  actionType: AiAdvisorActionType;
  prompt: string;
}

export interface SmartOverviewChipsInput {
  scope?: AiOverviewScope;
  hasPendingAiPlan: boolean;
  hasCustomerChat: boolean;
  hasInteractiveChat: boolean;
  activeInteractiveChannel: 'LINE_GROUP' | 'WHATSAPP_COEX' | null;
  riskLevel: 'NONE' | 'WARNING' | 'CRITICAL';
  isEmptyNewCard: boolean;
}

/**
 * Pure selector for contextual 1-click AI Overview action chips.
 * Replaces static developer-style slash commands (/reply, /activity, /todo, /due)
 * with 1–3 context-aware natural actions that match the card's actual state.
 */
export function buildSmartOverviewChips(input: SmartOverviewChipsInput): SmartOverviewChip[] {
  if (input.scope === 'gmail') {
    return [
      {
        id: 'draft-gmail-reply',
        label: 'Draft Gmail reply',
        actionType: 'SEND_EXTERNAL_REPLY',
        prompt:
          '/reply ช่วยร่างอีเมลตอบกลับลูกค้าทาง Gmail (channel="EMAIL") จากอีเมลล่าสุดที่เกี่ยวกับดีลนี้ให้สุภาพ กระชับ และอ้างอิงข้อมูลสินค้าจริง',
      },
      {
        id: 'log-gmail-activity',
        label: 'Log email to Activity',
        actionType: 'LOG_ACTIVITY',
        prompt:
          '/activity ช่วยสรุปความคืบหน้าล่าสุดจากอีเมล Gmail ของดีลนี้เป็นบันทึก Activity สั้นกระชับ 1-2 ประโยค',
      },
    ];
  }

  if (input.scope === 'whatsapp') {
    return [
      {
        id: 'draft-wa-reply',
        label: 'Draft WhatsApp reply',
        actionType: 'SEND_EXTERNAL_REPLY',
        prompt:
          '/reply ช่วยร่างข้อความตอบกลับลูกค้าทาง WhatsApp (channel="WHATSAPP_COEX") จากแชทล่าสุดของดีลนี้ให้สุภาพ กระชับ และอ้างอิงสเปกจริงจาก Catalog',
      },
      {
        id: 'log-wa-activity',
        label: 'Log chat to Activity',
        actionType: 'LOG_ACTIVITY',
        prompt:
          '/activity ช่วยสรุปความคืบหน้าล่าสุดจากแชท WhatsApp ของดีลนี้เป็นบันทึก Activity สั้นกระชับ 1-2 ประโยค',
      },
    ];
  }

  if (input.scope === 'line') {
    return [
      {
        id: 'draft-line-reply',
        label: 'Draft LINE reply (Copy)',
        actionType: 'SEND_EXTERNAL_REPLY',
        prompt:
          '/reply ช่วยร่างข้อความตอบกลับสำหรับคัดลอกไปวางในกลุ่ม LINE (channel="LINE_GROUP") จากแชทล่าสุดของดีลนี้ให้กระชับและถูกต้อง',
      },
      {
        id: 'log-line-activity',
        label: 'Log LINE to Activity',
        actionType: 'LOG_ACTIVITY',
        prompt:
          '/activity ช่วยสรุปความคืบหน้าล่าสุดจากกลุ่ม LINE ของดีลนี้เป็นบันทึก Activity สั้นกระชับ 1-2 ประโยค',
      },
    ];
  }

  const replyLabel =
    input.activeInteractiveChannel === 'WHATSAPP_COEX'
      ? 'Draft WhatsApp reply'
      : input.activeInteractiveChannel === 'LINE_GROUP'
      ? 'Draft LINE reply'
      : 'Draft reply';

  if (input.isEmptyNewCard) {
    return [
      {
        id: 'draft-intro',
        label: 'Draft intro message',
        actionType: 'SEND_EXTERNAL_REPLY',
        prompt:
          'ช่วยร่างข้อความทักทายและแนะนำตัวสำหรับลูกค้าใหม่รายนี้ให้สุภาพ กระชับ และเป็นมืออาชีพ',
      },
    ];
  }

  if (input.hasPendingAiPlan || input.hasCustomerChat) {
    const chips: SmartOverviewChip[] = [
      {
        id: 'draft-reply',
        label: replyLabel,
        actionType: 'SEND_EXTERNAL_REPLY',
        prompt:
          'ช่วยร่างข้อความตอบกลับลูกค้าจากแชทล่าสุดให้สุภาพ กระชับ และอ้างอิงสเปกจริงจาก Catalog',
      },
      {
        id: 'log-activity',
        label: 'Summarize to Activity',
        actionType: 'LOG_ACTIVITY',
        prompt:
          'ช่วยสรุปความคืบหน้าล่าสุดจากแชทและการ์ดนี้เป็นบันทึก Activity สั้นกระชับ 1-2 ประโยค',
      },
    ];
    if (input.riskLevel === 'WARNING' || input.riskLevel === 'CRITICAL') {
      chips.push({
        id: 'set-due',
        label: 'Set follow-up date',
        actionType: 'SET_DUE_DATE',
        prompt: 'ช่วยแนะนำและตั้งวันติดตามงาน (Due Date) ที่เหมาะสมสำหรับดีลนี้',
      });
    }
    return chips;
  }

  if (input.riskLevel === 'WARNING' || input.riskLevel === 'CRITICAL') {
    return [
      {
        id: 'draft-followup',
        label: 'Draft follow-up',
        actionType: 'SEND_EXTERNAL_REPLY',
        prompt:
          'การ์ดนี้เงียบมาระยะหนึ่งแล้ว ช่วยร่างข้อความทักติดตามลูกค้าอย่างสุภาพและเป็นธรรมชาติ',
      },
      {
        id: 'set-due',
        label: 'Set follow-up date',
        actionType: 'SET_DUE_DATE',
        prompt: 'ช่วยแนะนำและตั้งวันติดตามงาน (Due Date) ที่เหมาะสมสำหรับดีลนี้',
      },
    ];
  }

  return [
    {
      id: 'draft-followup',
      label: input.hasInteractiveChat ? replyLabel : 'Draft follow-up',
      actionType: 'SEND_EXTERNAL_REPLY',
      prompt: 'ช่วยร่างข้อความทักติดตามหรืออัปเดตลูกค้าตามสถานะล่าสุดของการ์ดนี้',
    },
    {
      id: 'log-activity',
      label: 'Log quick update',
      actionType: 'LOG_ACTIVITY',
      prompt: 'ช่วยสรุปสถานะล่าสุดของการ์ดนี้เป็นบันทึก Activity สั้นกระชับ',
    },
  ];
}

/**
 * Formats pasted chat logs or rough sales notes into a focused rewrite-to-Activity prompt
 * when the user clicks the Sparkles (AI Rewrite) shortcut from the Activity composer.
 */
export function buildRewriteActivityPrompt(rawText: string): string {
  const cleaned = rawText.trim();
  if (!cleaned) {
    return 'ช่วยสรุปความคืบหน้าล่าสุดของการ์ดนี้เป็นบันทึก Activity ที่กระชับและชัดเจน';
  }
  return `ช่วยเรียบเรียงและสรุปข้อความ/แชทดิบต่อไปนี้ให้เป็นบันทึก Activity เชิงธุรกิจที่กระชับ ชัดเจน และคงตัวเลข/ชื่อสินค้า/ชื่อผู้ติดต่อที่สำคัญครบถ้วน:\n\n"""\n${cleaned.slice(0, 1800)}\n"""`;
}
