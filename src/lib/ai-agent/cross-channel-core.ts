/**
 * Pure Verified Cross-Channel & Pipeline B2B Instinct Engine
 * (`src/lib/ai-agent/cross-channel-core.ts`).
 *
 * Zero `server-only` imports so client UI, server actions, and unit tests share one contract:
 * - Delta Window + Blind-Spot compaction (never drops key files due to short stickers/greetings)
 * - Deterministic Draft Guard (blocks unrequested Approve & Post on advisory questions like "ทำไงดี")
 * - Concise Context-First Pipeline B2B Instinct (separates SALES_DEAL vs INTERNAL_TASK vs PARTNERSHIP)
 */

import type {
  AiAdvisorActionType,
  AiChannelPlatform,
  AiOverviewScope,
} from './types';

export type CrossChannelSourceKind = 'LINE' | 'WHATSAPP' | 'GMAIL';
export type VerifiedReplyChannel = 'EMAIL' | 'WHATSAPP_COEX' | 'LINE_GROUP' | null;

export interface CrossChannelRawMessage {
  occurredAtIso: string;
  direction: string;
  sender: string;
  messageType: 'TEXT' | 'IMAGE' | 'FILE' | 'AUDIO' | 'OTHER' | 'EMAIL';
  text: string;
  hasUnscannedMedia?: boolean;
  mediaLabel?: string | null;
}

export interface CrossChannelDeltaBucket {
  channel: CrossChannelSourceKind;
  displayName: string;
  totalMessagesInChannel: number;
  messages: CrossChannelRawMessage[];
  /** Optional channel-specific cutoff (ms) used to measure post-cutoff truncation accurately. */
  cutoffMs?: number;
  /** Number of newer post-cutoff messages already omitted by the DB query cap (if any). */
  queryOverflowCount?: number;
}

export interface CrossChannelTruncationInfo {
  channel: CrossChannelSourceKind;
  label: string;
  coveredFromIso: string;
  omittedCount: number;
}

const DEFAULT_TURN_MERGE_GAP_MS = 3 * 60 * 1000;
const MAX_MERGED_TURN_CHARS = 700;
const MAX_MERGED_TURN_BUBBLES = 8;

/**
 * Merges rapid-fire consecutive TEXT chat bubbles from the same sender within 3 minutes
 * (common in LINE / WhatsApp where people press Enter per phrase) into single coherent turns.
 * Never merges EMAIL messages or IMAGE/FILE/AUDIO items so attachments and timestamps stay intact.
 */
export function mergeConsecutiveChatBubbles(
  messages: readonly CrossChannelRawMessage[],
  options?: { maxGapMs?: number; maxChars?: number; maxBubbles?: number }
): CrossChannelRawMessage[] {
  if (messages.length <= 1) return [...messages];
  const maxGapMs = options?.maxGapMs ?? DEFAULT_TURN_MERGE_GAP_MS;
  const maxChars = options?.maxChars ?? MAX_MERGED_TURN_CHARS;
  const maxBubbles = options?.maxBubbles ?? MAX_MERGED_TURN_BUBBLES;

  const merged: CrossChannelRawMessage[] = [];
  let prevLastMs = 0;
  let prevBubbleCount = 0;

  for (const msg of messages) {
    const msgMs = Date.parse(msg.occurredAtIso);
    const isMergeableText = msg.messageType === 'TEXT' && !msg.hasUnscannedMedia;
    const prev = merged.length > 0 ? merged[merged.length - 1] : null;
    const prevIsMergeableText = Boolean(
      prev && prev.messageType === 'TEXT' && !prev.hasUnscannedMedia
    );

    const canMerge =
      Boolean(prev) &&
      isMergeableText &&
      prevIsMergeableText &&
      prev!.direction === msg.direction &&
      prev!.sender.trim().toLowerCase() === msg.sender.trim().toLowerCase() &&
      Number.isFinite(msgMs) &&
      Number.isFinite(prevLastMs) &&
      msgMs >= prevLastMs &&
      msgMs - prevLastMs <= maxGapMs &&
      prevBubbleCount < maxBubbles &&
      prev!.text.length + msg.text.length + 3 <= maxChars;

    if (canMerge && prev) {
      const nextText = msg.text.trim();
      if (nextText) {
        prev.text = prev.text.trim() ? `${prev.text.trim()} | ${nextText}` : nextText;
      }
      prevLastMs = msgMs;
      prevBubbleCount += 1;
    } else {
      merged.push({ ...msg });
      prevLastMs = msgMs;
      prevBubbleCount = 1;
    }
  }

  return merged;
}

const NOISE_ONLY_TEXT_RE =
  /^(?:ok|okay|k|kk|thanks|thank you|thx|noted|good morning|good afternoon|good evening|hi|hello|happy new year|merry christmas|สวัสดี|สวัสดีปีใหม่|ครับ|ค่ะ|ขอบคุณ|ขอบคุณครับ|ขอบคุณค่ะ|โอเค|รับทราบ|\(ชอบ\)|\(รักนะ\)|👍|🙏|👌|😊|🎉)+[.!?\s]*$/i;

export function isNoiseOnlyCrossChannelText(text: string | null | undefined): boolean {
  const trimmed = (text ?? '').trim();
  if (!trimmed) return true;
  return NOISE_ONLY_TEXT_RE.test(trimmed);
}

/**
 * Natural-Language Prompt Channel Focus Router for Unified AI Mode:
 * When the salesperson explicitly asks to look inside ONE channel (e.g., "อ่านใน Gmail",
 * "ที่คุยกันทาง LINE", "ค้นเฉพาะ WhatsApp"), returns that channel so AI narrows its focus
 * and calls the right JIT search tool without needing manual UI mode toggles.
 * Returns `null` when asking generally or comparing 2+ channels (stays Unified All-Channels).
 */
export function detectExplicitChannelFocus(
  question: string
): Exclude<AiOverviewScope, 'all'> | null {
  const q = question.trim();
  if (!q) return null;

  // Explicit cross-channel comparison / omnichannel asks stay unified
  if (/(?:ทุกช่องทาง|ข้ามช่องทาง|เทียบ.*กับ|เปรียบเทียบ|all\s+channels|cross[- ]channel)/i.test(q)) {
    return null;
  }

  const hits: Array<Exclude<AiOverviewScope, 'all'>> = [];
  if (/(?:gmail|อีเมล|ทางเมล|ในเมล|email|e-mail)/i.test(q)) hits.push('gmail');
  if (/(?:whatsapp|วอทส์แอพ|วอตส์แอพ|ทาง\s*wa\b|ใน\s*wa\b)/i.test(q)) hits.push('whatsapp');
  if (/(?:\bline\b|ทางไลน์|ในไลน์|กลุ่มไลน์|แชทไลน์)/i.test(q)) hits.push('line');
  if (/(?:เฉพาะ\s*activity|ใน\s*activity\s*เท่านั้น|เฉพาะหน้า\s*activity|activity\s*only)/i.test(q)) {
    hits.push('activity');
  }

  if (hits.length !== 1) return null;

  // Require an explicit channel-scoping cue (reading/searching/checking/chatting in that channel),
  // not merely mentioning "send via email" when asking generally about the deal.
  const hasScopeCue =
    /(?:อ่าน|ดู|เช็ค|ตรวจ|ค้น|หา|สรุป|เฉพาะ|ใน|ทาง|จาก|ที่คุย|ล่าสุดใน|ประวัติ|check|read|search|from|in|only|on)\s*/i.test(
      q
    );
  return hasScopeCue ? hits[0] : null;
}

/**
 * Channel-focus directive for either explicit per-channel calls OR natural-language
 * single-channel requests inside Unified AI Mode (e.g., "อ่านใน Gmail", "ที่คุยทาง LINE").
 */
export function buildPromptChannelFocusDirective(
  focus: Exclude<AiOverviewScope, 'all'> | null,
  fromNaturalLanguage = false
): string | null {
  if (!focus) return null;
  const prefix = fromNaturalLanguage
    ? '=== โฟกัสเฉพาะช่องทางตามคำสั่งใน Prompt:'
    : '=== ขอบเขตช่องทางที่ใช้งานอยู่:';
  switch (focus) {
    case 'activity':
      return `${prefix} ACTIVITY & QUOTATION ===\n- ตอบโดยยึดข้อมูลจาก Activity Logs และ Quotations ของดีลนี้เป็นหลักเท่านั้น ห้ามนำข้อความจาก Gmail / WhatsApp / LINE มาปน`;
    case 'gmail':
      return `${prefix} GMAIL ===\n- โฟกัสประวัติอีเมล (Gmail) ของลูกค้ารายนี้เป็นหลัก (เรียก \`search_account_gmail\` เพื่ออ่านเนื้อหาอีเมลเต็มก่อนตอบเสมอ) หากไม่มีอีเมลที่เกี่ยวข้องให้แจ้งตรงๆ`;
    case 'whatsapp':
      return `${prefix} WHATSAPP ===\n- โฟกัสประวัติแชท WhatsApp ของลูกค้ารายนี้เป็นหลัก (เรียก \`search_deal_messages\` ค้นประวัติ WhatsApp ก่อนสรุปหากข้อมูลล่าสุดยังไม่ครบ) หากไม่มีประวัติแชทให้แจ้งตรงๆ`;
    case 'line':
      return `${prefix} LINE ===\n- โฟกัสประวัติแชทกลุ่ม LINE ของลูกค้ารายนี้เป็นหลัก (เรียก \`search_deal_messages\` ค้นประวัติ LINE ก่อนสรุปหากข้อมูลล่าสุดยังไม่ครบ) หากไม่มีข้อความที่เกี่ยวข้องให้แจ้งตรงๆ`;
  }
}

/**
 * Concise, context-first B2B instinct for /pipeline AI Mode (lightweight, zero rigid scripts).
 * Respects `SALES_DEAL` vs `INTERNAL_TASK` vs `PARTNERSHIP` automatically.
 */
export const PIPELINE_B2B_CONCISE_INSTINCT = `=== หลักคิดเชิงกลยุทธ์ประจำ /pipeline (Context-First — ไม่ท่องสูตรแข็ง) ===
- แยกมุมวิเคราะห์ตามประเภทการ์ดเสมอ:
  * SALES_DEAL (OBM/OEM/Order/Quotation/Sample): โฟกัสจุดติดขัดจริงที่ขวางไม่ให้ดีลขยับไปขั้นถัดไป (ราคาเป้าหมาย/MOQ, ฟีดแบ็กเฉพาะจุดของ Sample/ฉลาก, Reverse Timeline จากกำหนดโหลดตู้/วันเปิดตัวเพื่อล็อกมัดจำ/PO, หรือการแจ้งแผนแก้ล่วงหน้าเมื่อผลิตล่าช้า)
  * INTERNAL_TASK (งานภายใน/สต็อก/เอกสาร/แก้ปัญหาที่ไม่ใช่การปิดยอดขาย): โฟกัสผู้รับผิดชอบ, จุดที่รอตัดสินใจภายใน และกำหนดเสร็จ — ห้ามใช้ภาษาเร่งปิดยอดขายหรือขอ PO
  * PARTNERSHIP: โฟกัสส่งมอบงานตามแผน, เอกสารขึ้นทะเบียน/3PL และกรอบเวลาที่ตกลงกัน
- คุณภาพข้อความติดตามผล (ห้ามเขียนกลวงๆ): หลีกเลี่ยง "Just following up" หรือ "Just checking in" โดยไม่มีเหตุผลใหม่ — ทุกครั้งที่ร่างข้อความให้ระบุจุดอ้างอิงที่ชัดเจน (เช่น กำหนดคิวผลิต, ทางเลือกปรับจำนวน, หรือคำถามปลายปิดที่ตอบง่าย 1 ข้อ)`;

/**
 * Honesty & verification contract injected ONLY during Verified Cross-Channel Check (`scope='all'`).
 */
export const VERIFIED_CROSS_CHANNEL_HONESTY_RULES = `=== กฎเหล็ก Verified Cross-Channel Check (ห้ามมั่วข้ามดีล & ห้ามกลบ Conflict) ===
1. TOPIC VERIFICATION (เทียบกับชื่อการ์ดนี้และ siblingOpenDeals เสมอ):
   - หากข้อความจาก LINE / WhatsApp / Gmail ระบุชัดว่าเป็นเรื่องของดีลพี่น้อง (siblingOpenDeals) หรือเป็นยอดรวม/โหลดตู้ของออร์เดอร์อื่นที่ไม่ใช่การ์ดนี้ → **ฟันธงชัดเจนตั้งแต่บรรทัดแรกว่า "ไม่ใช่ของดีล [ชื่อการ์ดนี้] โดยตรง"** ห้ามตอบแบบแบ่งรับแบ่งสู้หรือนำมาปนกับดีลนี้ แล้วค่อยอธิบายว่าเกี่ยวข้องกับดีลอื่นอย่างไร
   - หากข้อความจาก LINE / WhatsApp / Gmail **ไม่ได้ระบุชื่อสินค้า/เลขเอกสารชัดเจน** (ใช้สรรพนามเช่น "the order", "deposit", "the file") และบริษัทนี้มี siblingOpenDeals เปิดอยู่ร่วมด้วย → **ห้ามเดาเหมาว่าเป็นดีลนี้ 100%** ให้ติดป้ายชัดเจนว่า "⚠️ แชทไม่ได้ระบุชื่อสินค้าชัดเจน และมีดีลอื่นเปิดอยู่ โปรดตรวจสอบว่าตรงกับการ์ดนี้ก่อนดำเนินการ"
2. CONFLICT SURFACING (ห้ามแอบเลือกเชื่อฝั่งเดียวเงียบๆ):
   - หากตัวเลข (จำนวนชิ้น/ลัง/ราคา/ยอดค้าง/MOQ) หรือสถานะใน Activity ขัดแย้งกับ LINE / WhatsApp / Gmail ของดีลเดียวกัน → ต้องแยกหัวข้อ "⚠️ พบข้อมูลไม่ตรงกันระหว่างช่องทาง" แสดงเทียบทั้ง 2 ฝั่งพร้อมวันที่ชัดเจน (เช่น เดิมใน Activity ระบุเท่าไร → ล่าสุดในแชทปรับเป็นเท่าไร)
   - ลำดับความน่าเชื่อถือ: ข้อตกลง/ยอดสั่งซื้อ/ไฟล์ล่าสุดจากลูกค้าใน LINE/WhatsApp/Gmail/Quotation ที่มีวันที่ใหม่กว่า เชื่อถือได้สูงกว่าโน้ต Activity ที่เก่ากว่า; ส่วนต้นทุน/มาร์จิ้น/แผนภายในโรงงาน ให้ยึด Activity เป็นหลัก
3. BLIND-SPOT HONESTY (พูดความจริงเรื่องจุดบอด):
   - หากในรายการมีไฟล์แนบ (PDF/Excel/ZIP) หรือรูปภาพที่ยังไม่ถูก OCR ([UNSCANNED_MEDIA]) ต้องระบุชื่อไฟล์/จำนวนรูปที่ยังไม่ได้อ่านเนื้อหา 1 บรรทัด
   - หากแชทมีการอ้างอิงถึง **แชทกลุ่ม WhatsApp ("in group", "ในกลุ่ม")** หรือ **การโทรคุย/LINE Call/WhatsApp Call** ที่ระบบ CRM ไม่สามารถดึงเนื้อหาเข้ามาได้ ต้องเตือนจุดบอดตรงๆ 1 บรรทัดและห้ามเดาข้อตกลงในกลุ่มหรือสายโทรเองเด็ดขาด
4. DRILL-DOWN BEFORE GUESSING (ค้นให้สุดก่อนสรุปว่าตรงกัน):
   - หากผู้ใช้ถามเทียบตัวเลข/เงื่อนไขระหว่าง Activity กับแชท (เช่น จำนวนขวด, MOQ, ราคา, ยอดมัดจำ) แล้ว Activity ล่าสุดไม่ได้พิมพ์ตัวเลขตั้งต้นไว้ **ห้ามสรุปว่าข้อมูลตรงกันทันที** — ต้องเรียก \`get_activity_details({ query: "<คีย์เวิร์ด เช่น MOQ หรือ 100ml หรือ ชื่อสินค้า>" })\` ค้นประวัติ Activity เก่าและ \`get_quotation_details()\` เพื่อดูตัวเลขตั้งต้นก่อนเสมอ!
   - หากต้นเรื่องของตัวเลขหรือไฟล์ในแชทหลุดขอบหน้าต่างข้อความล่าสุด (เห็นคำว่า "older messages exist") → เรียก \`search_deal_messages\` / \`search_account_gmail\` ค้นย้อนหลังด้วยคีย์เวิร์ดก่อนสรุปเสมอ!`;

/**
 * Compacts delta messages from newer external channels into a bounded prompt block
 * (~30 messages / 3,800 chars max per channel) while preserving every file, image,
 * and meaningful message even if surrounded by short stickers or greetings.
 */
export function buildVerifiedCrossChannelDeltaBlock(params: {
  dealTopic: string;
  dealType: string;
  siblingOpenDeals: readonly string[];
  connectedChannelLabels?: readonly string[];
  latestActivityAtIso: string | null;
  buckets: readonly CrossChannelDeltaBucket[];
  maxMessagesPerChannel?: number;
  maxCharsPerChannel?: number;
  maxLineChars?: number;
  mergeConsecutiveBubbles?: boolean;
}): {
  promptBlock: string;
  unscannedMediaLabels: string[];
  includedChannels: CrossChannelSourceKind[];
  truncatedChannels: CrossChannelTruncationInfo[];
} {
  const maxMsgs = params.maxMessagesPerChannel ?? 30;
  const maxChars = params.maxCharsPerChannel ?? 3800;
  const maxLineChars = params.maxLineChars ?? 260;
  const shouldMerge = params.mergeConsecutiveBubbles !== false;
  const unscannedMediaLabels: string[] = [];
  const includedChannels: CrossChannelSourceKind[] = [];
  const truncatedChannels: CrossChannelTruncationInfo[] = [];
  const sections: string[] = [];

  sections.push(`=== VERIFIED CROSS-CHANNEL DELTA (ข้อมูลใหม่กว่า Activity ล่าสุด) ===`);
  sections.push(
    `- การ์ดเป้าหมาย: "${params.dealTopic}" (${params.dealType}) | Activity ล่าสุด: ${
      params.latestActivityAtIso ? params.latestActivityAtIso.slice(0, 16).replace('T', ' ') : 'ยังไม่มี'
    }`
  );
  if (params.connectedChannelLabels) {
    sections.push(
      `- ช่องทางสื่อสารที่เชื่อมต่อจริงกับลูกค้านี้ (ห้ามอ้างหรือร่างส่งไปยังช่องทางที่ไม่ได้เชื่อมต่อเด็ดขาด!): ${
        params.connectedChannelLabels.length > 0
          ? params.connectedChannelLabels.join(', ')
          : 'ยังไม่ได้ผูก LINE / WhatsApp (ใช้ Email หรือคัดลอกข้อความเท่านั้น)'
      }`
    );
  }
  sections.push(
    `- ดีลอื่นที่เปิดอยู่ของบริษัทเดียวกัน (siblingOpenDeals — ห้ามนำมาปน!): ${
      params.siblingOpenDeals.length > 0 ? params.siblingOpenDeals.join(' ; ') : 'ไม่มี (บริษัทนี้มีดีลเปิดอยู่เพียงการ์ดเดียว)'
    }`
  );

  for (const bucket of params.buckets) {
    if (bucket.messages.length === 0) continue;
    includedChannels.push(bucket.channel);

    const prepared =
      shouldMerge && bucket.channel !== 'GMAIL'
        ? mergeConsecutiveChatBubbles(bucket.messages)
        : bucket.messages;

    // Keep all meaningful/media messages; collapse runs of trivial greetings/stickers
    const selected: CrossChannelRawMessage[] = [];
    let consecutiveNoise = 0;
    for (const msg of prepared) {
      const isNoise =
        msg.messageType === 'TEXT' &&
        !msg.hasUnscannedMedia &&
        NOISE_ONLY_TEXT_RE.test(msg.text.trim());
      if (isNoise) {
        consecutiveNoise++;
        if (consecutiveNoise > 1) continue;
      } else {
        consecutiveNoise = 0;
      }
      selected.push(msg);
      if (msg.hasUnscannedMedia) {
        const lbl =
          msg.mediaLabel?.trim() ||
          `${bucket.channel} ${msg.messageType} (${msg.occurredAtIso.slice(0, 10)})`;
        if (!unscannedMediaLabels.includes(lbl)) {
          unscannedMediaLabels.push(lbl);
        }
      }
    }

    const bounded = selected.slice(-maxMsgs);
    const droppedByTurnCap = selected.slice(0, Math.max(0, selected.length - bounded.length));
    const lines: string[] = [];
    let charBudget = 0;
    // Walk newest-first to guarantee freshest messages always fit, then reverse to chronological
    const keptNewestFirst: string[] = [];
    let firstKeptIdx = bounded.length;
    for (let i = bounded.length - 1; i >= 0; i--) {
      const m = bounded[i];
      const tag = m.hasUnscannedMedia ? ' [UNSCANNED_MEDIA]' : '';
      const line = `- ${m.occurredAtIso.slice(0, 16).replace('T', ' ')} [${m.direction} · ${m.sender}]${tag}: ${m.text
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, maxLineChars)}`;
      if (charBudget + line.length > maxChars && keptNewestFirst.length >= 6) {
        break;
      }
      keptNewestFirst.push(line);
      firstKeptIdx = i;
      charBudget += line.length + 1;
    }
    lines.push(...keptNewestFirst.reverse());

    const droppedByCharCap = bounded.slice(0, firstKeptIdx);
    const cutoffMs = bucket.cutoffMs ?? 0;
    const droppedPostCutoff = [...droppedByTurnCap, ...droppedByCharCap].filter((m) => {
      if (cutoffMs <= 0) return true;
      const ms = Date.parse(m.occurredAtIso);
      return Number.isFinite(ms) && ms > cutoffMs + 60_000;
    }).length;
    const totalOmittedPostCutoff = (bucket.queryOverflowCount ?? 0) + droppedPostCutoff;
    const earliestKeptMsg = bounded[firstKeptIdx] ?? bounded[0];
    if (totalOmittedPostCutoff > 0 && earliestKeptMsg) {
      const chLabel =
        bucket.channel === 'WHATSAPP'
          ? 'WhatsApp'
          : bucket.channel === 'GMAIL'
            ? 'Gmail'
            : 'LINE';
      truncatedChannels.push({
        channel: bucket.channel,
        label: chLabel,
        coveredFromIso: earliestKeptMsg.occurredAtIso,
        omittedCount: totalOmittedPostCutoff,
      });
    }

    const olderCount = Math.max(0, bucket.totalMessagesInChannel - keptNewestFirst.length);
    const olderNote =
      totalOmittedPostCutoff > 0 && earliestKeptMsg
        ? ` (TRUNCATED: ${totalOmittedPostCutoff} newer messages before ${earliestKeptMsg.occurredAtIso.slice(0, 16).replace('T', ' ')} omitted due to high chat volume)`
        : olderCount > 0
          ? ` (${olderCount} older messages exist — use search_deal_messages / search_account_gmail if origin context is missing)`
          : '';
    sections.push(
      `\n[${bucket.channel} · ${bucket.displayName}${olderNote}]\n${lines.join('\n')}`
    );
  }

  if (includedChannels.length === 0) {
    sections.push(
      `\n[ผลตรวจข้ามช่องทาง]: ไม่พบข้อความใหม่ใน LINE / WhatsApp / Gmail หลัง Activity ล่าสุด (Activity คือข้อมูลที่สดที่สุดแล้ว)`
    );
  }

  if (unscannedMediaLabels.length > 0) {
    sections.push(
      `\n[BLIND_SPOTS · ไฟล์/รูปที่ยังไม่ได้อ่านเนื้อหา]: ${unscannedMediaLabels.slice(0, 8).join(', ')}`
    );
  }

  sections.push(`\n${VERIFIED_CROSS_CHANNEL_HONESTY_RULES}`);

  return {
    promptBlock: sections.join('\n'),
    unscannedMediaLabels,
    includedChannels,
    truncatedChannels,
  };
}

/**
 * Deterministic Server Guard for /pipeline AI Mode:
 * Prevents Gemini from emitting an unrequested `Approve & Post` / email / todo / due-date
 * draft card when the user only asked a diagnostic or advisory question (e.g. "ทำไงดี").
 */
export function resolvePipelineAllowedDraftAction(params: {
  question: string;
  requestedActionType?: AiAdvisorActionType;
  slashActionType?: AiAdvisorActionType | null;
}): { allowDraft: boolean; forcedActionType?: AiAdvisorActionType } {
  const explicit = params.requestedActionType ?? params.slashActionType ?? undefined;
  if (explicit) {
    return { allowDraft: true, forcedActionType: explicit };
  }

  const q = params.question.trim();
  if (!q) return { allowDraft: false };

  // Explicit natural-language execution intents (reply, log, todo, due date)
  const asksToDraftExternal =
    /(?:ร่าง|เขียนเมล|เขียนอีเมล|เขียนข้อความ|ตอบเค้า|ตอบลูกค้า|บอกลูกค้า|ส่งเมล|ส่งอีเมล|ส่งไลน์|ส่งข้อความ|ช่วยตอบ|แต่งข้อความ|draft\b|write\s+(?:an?\s+)?(?:email|reply|message)|compose\b|reply\s+to\s+)/i.test(
      q
    );
  const asksToLogActivity =
    /(?:บันทึก(?:ลง)?|จดโน้ต|จดลง|สรุปลง\s*activity|โพสต์ลง|อัปเดตลง\s*activity|sync.*activity|log\s+(?:this|it|update|activity|note)|post\s+(?:an?\s+)?update)/i.test(
      q
    );
  const asksToCreateTodo =
    /(?:สร้าง\s*to-?do|เพิ่ม\s*to-?do|จด\s*to-?do|add\s+to-?do|create\s+to-?do|สร้างงานค้าง)/i.test(
      q
    );
  const asksToSetDueDate =
    /(?:ตั้ง\s*due|เลื่อน\s*due|เปลี่ยนวันนัด|กำหนดวันติดตาม|set\s+due|reschedule\s+due|move\s+due)/i.test(
      q
    );

  if (asksToDraftExternal || asksToLogActivity || asksToCreateTodo || asksToSetDueDate) {
    return { allowDraft: true };
  }

  // Diagnostic / advisory / verification questions -> MUST NOT emit unrequested draft cards
  const isAdvisoryOrQuestion =
    /(?:ทำไง|ทำยังไง|ควรทำ|แนะนำ|วิเคราะห์|สรุป|เช็ค|ตรวจ|เกิดอะไร|สถานะ|อัปเดตล่าสุด|ขัดแย้ง|conflict|ต่างกัน|มีอะไรใหม่|อธิบาย|เปรียบเทียบ|what\s+should|how\s+should|next\s+step|status|summary|check\b|analy)/i.test(
      q
    ) || /[?？]$/.test(q);

  if (isAdvisoryOrQuestion) {
    return { allowDraft: false };
  }

  return { allowDraft: true };
}

/**
 * Deterministic Server Channel Guard for SEND_EXTERNAL_REPLY drafts:
 * Never allows Gemini to emit `WHATSAPP_COEX` or `LINE_GROUP` unless that platform
 * actually has conversation history (`lastMessageAt != null`) OR was explicitly requested
 * by name in the salesperson's own prompt (prevents "Send to WhatsApp" appearing on
 * accounts like Shukri that only have an empty 0-message WhatsApp binding and chat on LINE).
 */
export function resolveVerifiedReplyChannel(params: {
  requestedChannel?: string | null;
  userQuestion?: string;
  effectiveScope?: AiOverviewScope;
  boundChannels: ReadonlyArray<{ platform: AiChannelPlatform; lastMessageAt: Date | null }>;
  deltaChannels?: readonly CrossChannelSourceKind[];
  hasEmailRecipient: boolean;
}): VerifiedReplyChannel {
  const hasAnyWhatsApp = params.boundChannels.some((c) => c.platform === 'WHATSAPP_COEX');
  const hasAnyLine = params.boundChannels.some((c) => c.platform === 'LINE_GROUP');
  const hasActiveWhatsApp = params.boundChannels.some(
    (c) => c.platform === 'WHATSAPP_COEX' && c.lastMessageAt !== null
  );
  const hasActiveLine = params.boundChannels.some(
    (c) => c.platform === 'LINE_GROUP' && c.lastMessageAt !== null
  );
  const hasEmail =
    params.hasEmailRecipient ||
    Boolean(params.deltaChannels?.includes('GMAIL')) ||
    params.effectiveScope === 'gmail';

  const q = params.userQuestion ?? '';
  const userExplicitWhatsApp = /whatsapp|วอทส์แอพ|วอตส์แอพ|wa\b/i.test(q);
  const userExplicitLine = /\bline\b|ไลน์/i.test(q);
  const userExplicitEmail = /gmail|e-?mail|อีเมล|ส่งเมล/i.test(q);

  if (params.effectiveScope === 'gmail') return 'EMAIL';
  if (params.effectiveScope === 'whatsapp') return hasAnyWhatsApp ? 'WHATSAPP_COEX' : null;
  if (params.effectiveScope === 'line') return hasAnyLine ? 'LINE_GROUP' : null;

  // Honor explicit user channel instruction only if that channel is connected
  if (userExplicitWhatsApp && hasAnyWhatsApp) return 'WHATSAPP_COEX';
  if (userExplicitLine && hasAnyLine) return 'LINE_GROUP';
  if (userExplicitEmail && hasEmail) return 'EMAIL';

  // Validate model-requested channel strictly against ACTIVE conversation channels (not 0-message stubs)
  if (params.requestedChannel === 'WHATSAPP_COEX' && hasActiveWhatsApp) return 'WHATSAPP_COEX';
  if (params.requestedChannel === 'LINE_GROUP' && hasActiveLine) return 'LINE_GROUP';
  if (params.requestedChannel === 'EMAIL' && hasEmail) return 'EMAIL';

  // Fall back to the channel with verified newest activity first
  for (const ch of params.deltaChannels ?? []) {
    if (ch === 'LINE' && hasActiveLine) return 'LINE_GROUP';
    if (ch === 'WHATSAPP' && hasActiveWhatsApp) return 'WHATSAPP_COEX';
    if (ch === 'GMAIL' && hasEmail) return 'EMAIL';
  }

  // Otherwise pick the most recently active bound interactive channel, then Email
  const mostRecentActive = [...params.boundChannels]
    .filter(
      (c): c is { platform: 'LINE_GROUP' | 'WHATSAPP_COEX'; lastMessageAt: Date } =>
        (c.platform === 'LINE_GROUP' || c.platform === 'WHATSAPP_COEX') &&
        c.lastMessageAt !== null
    )
    .sort((a, b) => b.lastMessageAt.getTime() - a.lastMessageAt.getTime())[0];

  if (mostRecentActive) return mostRecentActive.platform;
  if (hasEmail) return 'EMAIL';
  return null;
}
