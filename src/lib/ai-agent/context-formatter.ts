import { formatBangkokDueDateDisplay } from '@/lib/business-days';
import {
  formatAccountLivingProfileForPrompt,
  formatDealWorkingMemoryForPrompt,
  type AccountLivingProfile,
  type DealWorkingMemory,
} from './memory-profile';
import { formatProductionFlowForAiPrompt } from './production-flow-signals';
import type { AiChannelPlatform } from './types';

export interface SilenceMetrics {
  todayBangkokIso: string;
  todayThaiDisplay: string;
  lastActivityAt: Date | null;
  silenceCalendarDays: number;
  silenceBusinessDays: number;
  timingStatus: 'RED_OVERDUE' | 'YELLOW_DUE_TODAY' | 'NORMAL' | 'CLOSED';
  dueDateStatusText: string;
}

export interface DealContextActivityReply {
  id: string;
  authorName: string;
  content: string;
  createdAt: Date;
}

export interface DealContextActivityItem {
  id: string;
  authorName: string;
  type: string;
  content: string;
  createdAt: Date;
  replies: DealContextActivityReply[];
}

export interface DealContextTeamChatReply {
  id: string;
  authorName: string;
  content: string;
  createdAt: Date;
}

export interface DealContextTeamChatItem {
  id: string;
  authorName: string;
  content: string;
  createdAt: Date;
  replies: DealContextTeamChatReply[];
}

export interface DealContextQuotationItem {
  productName: string;
  formula: string | null;
  quantity: number;
  units: number;
  cartonQty: number | null;
  unitPrice: number;
  totalPrice: number;
}

export interface DealContextQuotation {
  id: string;
  quoteNumber: string;
  status: string;
  totalAmount: number;
  currency: string;
  incoterm: string | null;
  totalCartons: number;
  totalPieces: number;
  createdAt: Date;
  items: DealContextQuotationItem[];
}

export interface DealContextExternalMessage {
  id: string;
  threadId: string;
  platform: AiChannelPlatform;
  senderType: string;
  senderDisplayName: string | null;
  messageType: string;
  textContent: string | null;
  transcriptOrOcr: string | null;
  batchStatus: string;
  occurredAt: Date;
}

export interface DealIntelligenceContext {
  deal: {
    id: string;
    topic: string;
    type: string;
    status: string;
    value: number | null;
    currency: string | null;
    dueDate: Date | null;
    goodsReadyDate: Date | null;
    goodsLoadingDate: Date | null;
    factoryConfirmedReadyDate: Date | null;
    reserveId: string | null;
    invoiceId: string | null;
    pipelineStageId: string | null;
    companyId: string | null;
    ownerId: string;
    aiEnabled: boolean;
    createdAt: Date;
    updatedAt: Date;
    stage: { id: string; name: string; order: number } | null;
    company: {
      id: string;
      name: string;
      displayName: string | null;
      type: string;
      country: string | null;
      phone: string | null;
      email: string | null;
      phones: string[];
      emails: string[];
      contacts: Array<{
        id: string;
        name: string;
        role: string | null;
        phone: string | null;
        email: string | null;
        phones?: string[];
        emails?: string[];
      }>;
    } | null;
    owner: {
      id: string;
      name: string | null;
      isAiSystemUser: boolean;
      departments: Array<{ id: string; name: string }>;
    };
    teamMembers: Array<{ id: string; name: string | null }>;
    progressFlow: {
      status: string;
      steps: Array<{
        order: number;
        code: string;
        title: string;
        status: string;
        slaDueAt: Date | null;
        dataJson?: unknown;
        ownerDepartment?: { name: string } | null;
      }>;
    } | null;
  };
  timing: SilenceMetrics;
  activities: DealContextActivityItem[];
  notes: Array<{
    id: string;
    content: string;
    isCompleted: boolean;
    isPinned: boolean;
    authorName: string;
    createdAt: Date;
  }>;
  teamChat: DealContextTeamChatItem[];
  quotations: DealContextQuotation[];
  boundChannels: Array<{
    id: string;
    platform: AiChannelPlatform;
    externalThreadId: string;
    displayName: string | null;
    phoneE164: string | null;
    lastMessageAt: Date | null;
    lastCustomerMessageAt: Date | null;
  }>;
  externalMessages: DealContextExternalMessage[];
  hasInteractiveChatChannel: boolean;
  isPhoneOrOfflineOnly: boolean;
  detectedPhones: string[];
  aiSummaryText: string | null;
  dealWorkingMemory: DealWorkingMemory;
  accountProfile: AccountLivingProfile;
  accountProfileLastRefreshedAt: Date | null;
  accountHistoricalDeals: Array<{
    topic: string;
    status: string;
    value: number | null;
    currency: string | null;
  }>;
  accountCustomPrices: Array<{
    productName: string;
    formula: string;
    price: number;
    currency: string;
  }>;
  siblingOpenDeals: Array<{
    id: string;
    topic: string;
    type: string;
    stageName: string | null;
    summaryText: string | null;
  }>;
  recentGmailThreads?: Array<{
    subject: string;
    from: string;
    direction: 'RECEIVED' | 'SENT';
    dateIso: string;
    snippet: string;
    mailboxEmail: string;
  }>;
}

export function formatThaiTimestamp(date: Date): string {
  return new Date(date).toLocaleDateString('th-TH', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Bangkok',
  });
}

export function platformThaiLabel(platform: AiChannelPlatform): string {
  switch (platform) {
    case 'LINE_GROUP':
      return 'LINE กลุ่ม';
    case 'LINE_1TO1_STAFF':
      return 'LINE ส่วนตัว (Copilot)';
    case 'WHATSAPP_COEX':
      return 'WhatsApp';
    case 'EMAIL':
      return 'Email';
    case 'PHONE_OFFLINE':
      return 'โทรคุย / งานประสานงาน (ไม่มีแชท)';
    default:
      return platform;
  }
}

/**
 * Formats a single Activity Log entry for the AI Context Index.
 * NEVER truncates silently: whenever content or replies exceed the compact inline budget,
 * it explicitly emits the remaining char count and exact `get_activity_details(["<id>"])` directive.
 */
export function formatActivityIndexLine(
  entry: DealContextActivityItem,
  options?: {
    inlineLimit?: number;
    maxInlineReplies?: number;
    replyInlineLimit?: number;
    suppressToolCallHints?: boolean;
  }
): string {
  const inlineLimit = options?.inlineLimit ?? 500;
  const maxInlineReplies = options?.maxInlineReplies ?? 3;
  const replyInlineLimit = options?.replyInlineLimit ?? 220;
  const suppressHints = Boolean(options?.suppressToolCallHints);

  const header = `[id=${entry.id} | ${formatThaiTimestamp(entry.createdAt)} | ${entry.authorName}]`;
  let body: string;
  if (entry.content.length <= inlineLimit) {
    body = entry.content;
  } else {
    const remaining = entry.content.length - inlineLimit;
    body = suppressHints
      ? `${entry.content.slice(0, inlineLimit)}... (+${remaining} chars)`
      : `${entry.content.slice(0, inlineLimit)}... [TRUNCATED +${remaining} chars — MUST call get_activity_details(["${entry.id}"]) before listing items or answering specifics from this post!]`;
  }

  const lines = [`${header}: ${body}`];

  if (entry.replies.length > 0) {
    const shownReplies = entry.replies.slice(0, maxInlineReplies);
    let anyReplyTruncated = false;

    for (const r of shownReplies) {
      let rText = r.content;
      if (rText.length > replyInlineLimit) {
        anyReplyTruncated = true;
        rText = `${rText.slice(0, replyInlineLimit)}... (+${r.content.length - replyInlineLimit} chars)`;
      }
      lines.push(`  ↳ [${formatThaiTimestamp(r.createdAt)}] ${r.authorName}: ${rText}`);
    }

    const hiddenCount = entry.replies.length - shownReplies.length;
    if (!suppressHints && (hiddenCount > 0 || anyReplyTruncated)) {
      lines.push(
        `  ↳ [ยังมี reply เพิ่มเติม${hiddenCount > 0 ? ` อีก ${hiddenCount} ข้อความ` : ''} — call get_activity_details(["${entry.id}"]) เพื่ออ่านครบทั้งหมด]`
      );
    }
  }

  return lines.join('\n');
}

/**
 * Formats a Quotation header plus compact preview of its line items,
 * signaling `get_quotation_details` so the Agent can inspect full SKU/price tables on demand.
 */
export function formatQuotationIndexLine(
  q: DealContextQuotation,
  options?: { suppressToolCallHints?: boolean }
): string {
  const base = `- ${q.quoteNumber} (${q.status}): ${q.totalAmount.toLocaleString()} ${q.currency} · ${q.totalCartons} ลัง / ${q.totalPieces} ชิ้น${q.incoterm ? ` · ${q.incoterm}` : ''}`;
  if (q.items.length === 0) {
    return base;
  }
  const previewLimit = options?.suppressToolCallHints ? 8 : 3;
  const previewNames = q.items
    .slice(0, previewLimit)
    .map((it) => `${it.productName}${it.formula ? ` (${it.formula})` : ''}`)
    .join(', ');
  const moreSuffix = q.items.length > previewLimit ? ` +อีก ${q.items.length - previewLimit} รายการ` : '';
  return options?.suppressToolCallHints
    ? `${base} | ${q.items.length} รายการ: ${previewNames}${moreSuffix}`
    : `${base} | ${q.items.length} รายการ: ${previewNames}${moreSuffix} [call get_quotation_details("${q.quoteNumber}") for full line items, formulas & unit prices]`;
}

/**
 * Formats an external LINE/WhatsApp message with higher inline limit (900 chars)
 * and explicit truncation notice whenever OCR/PDF or long chat exceeds the inline cap.
 */
export function formatExternalMessageIndexLine(
  m: DealContextExternalMessage,
  options?: { inlineLimit?: number; suppressToolCallHints?: boolean }
): string {
  const inlineLimit = options?.inlineLimit ?? 900;
  const fullBody = [
    m.textContent,
    m.transcriptOrOcr ? `(ถอดเสียง/OCR: ${m.transcriptOrOcr})` : '',
  ]
    .filter(Boolean)
    .join(' ')
    .trim();

  let rendered = fullBody;
  if (fullBody.length > inlineLimit) {
    const remaining = fullBody.length - inlineLimit;
    rendered = options?.suppressToolCallHints
      ? `${fullBody.slice(0, inlineLimit)}... (+${remaining} chars)`
      : `${fullBody.slice(0, inlineLimit)}... [TRUNCATED +${remaining} chars — call search_deal_messages() for full message/OCR]`;
  }

  return `[${formatThaiTimestamp(m.occurredAt)}] [${platformThaiLabel(m.platform)}] ${m.senderType}/${m.senderDisplayName || 'Unknown'}: ${rendered}`;
}

export function formatTeamChatIndexLine(
  m: DealContextTeamChatItem,
  options?: { inlineLimit?: number; maxInlineReplies?: number; suppressToolCallHints?: boolean }
): string {
  const inlineLimit = options?.inlineLimit ?? 450;
  const maxInlineReplies = options?.maxInlineReplies ?? 2;
  const suppressHints = Boolean(options?.suppressToolCallHints);

  let body = m.content;
  if (body.length > inlineLimit) {
    const remaining = body.length - inlineLimit;
    body = suppressHints
      ? `${body.slice(0, inlineLimit)}... (+${remaining} chars)`
      : `${body.slice(0, inlineLimit)}... [TRUNCATED +${remaining} chars — call search_deal_messages() for full team chat]`;
  }

  const lines = [`[${formatThaiTimestamp(m.createdAt)}] ${m.authorName}: ${body}`];
  if (m.replies.length > 0) {
    const shown = m.replies.slice(0, maxInlineReplies);
    for (const r of shown) {
      const rBody =
        r.content.length > 220
          ? `${r.content.slice(0, 220)}... (+${r.content.length - 220} chars)`
          : r.content;
      lines.push(`  ↳ [${formatThaiTimestamp(r.createdAt)}] ${r.authorName}: ${rBody}`);
    }
    if (!suppressHints && m.replies.length > maxInlineReplies) {
      lines.push(
        `  ↳ [+อีก ${m.replies.length - maxInlineReplies} reply — call search_deal_messages() เพื่ออ่านทั้งหมด]`
      );
    }
  }
  return lines.join('\n');
}

/**
 * Splits Deal 360 Context into:
 * - `staticPrefix`: Stable deal/account/index content placed FIRST to maximize Gemini 2.5
 *   Implicit Context Caching hits (up to 90% input token discount once prefix >= 1,024 tokens).
 * - `dynamicTail`: Volatile time/silence metrics & working state placed LAST so changing clocks
 *   or turn-by-turn working memory never busts the cached static prefix.
 */
export function formatDealContextSections(
  ctx: DealIntelligenceContext,
  options?: {
    activityInlineLimit?: number;
    externalInlineLimit?: number;
    gmailSnippetLimit?: number;
    suppressToolCallHints?: boolean;
  }
): { staticPrefix: string; dynamicTail: string } {
  const { deal, timing } = ctx;
  const suppressHints = Boolean(options?.suppressToolCallHints);
  const gmailSnippetLimit = options?.gmailSnippetLimit ?? (suppressHints ? 550 : 180);

  const dealTypeLabel =
    deal.type === 'INTERNAL_TASK'
      ? 'งานภายใน/ประสานงาน (Internal Task)'
      : deal.type === 'PARTNERSHIP'
      ? 'ความร่วมมือ/พาร์ทเนอร์ (Partnership)'
      : 'งานขาย (Sales Deal)';

  const timingLabel =
    timing.timingStatus === 'RED_OVERDUE'
      ? 'การ์ดแดง (RED — เกินกำหนดอัปเดต/เลย Due Date แล้ว ต้องดำเนินการด่วน)'
      : timing.timingStatus === 'YELLOW_DUE_TODAY'
      ? 'การ์ดเหลือง (YELLOW — ใกล้ครบกำหนด/ครบกำหนดวันนี้)'
      : timing.timingStatus === 'CLOSED'
      ? 'ปิดงานแล้ว'
      : 'ปกติ';

  const channelsText =
    ctx.boundChannels.length === 0
      ? 'ยังไม่ได้ผูกช่องทางแชท (ถือเป็นงานโทรคุย/อัปเดตด้วยตนเอง — ห้ามเสนอส่งข้อความแชทลูกค้า)'
      : ctx.boundChannels
          .map((ch) => {
            const label = platformThaiLabel(ch.platform);
            const detail = ch.displayName || ch.phoneE164 || ch.externalThreadId;
            const activityNote = ch.lastMessageAt
              ? ` (คุยล่าสุด ${formatThaiTimestamp(ch.lastMessageAt)})`
              : ' (ผูกไว้แต่ไม่เคยมีประวัติแชทเลย — ห้ามเลือกร่างส่งช่องทางนี้เว้นแต่ทีมขายระบุชื่อช่องทางนี้ชัดเจน)';
            return `- ${label}: ${detail}${activityNote}`;
          })
          .join('\n');

  const contactLines = [
    ...(deal.company?.contacts ?? []).map(
      (c) =>
        `- ${c.name}${c.role ? ` (${c.role})` : ''}${c.phone ? ` โทร: ${c.phone}` : ''}${c.email ? ` อีเมล: ${c.email}` : ''}`
    ),
    ...(ctx.detectedPhones.length > 0
      ? [`- เบอร์โทรที่พบในการ์ด/ประวัติ: ${ctx.detectedPhones.join(', ')}`]
      : []),
  ];

  const activitiesOrdered = ctx.activities.slice().reverse();
  const activitiesText =
    activitiesOrdered.length === 0
      ? 'ยังไม่มีบันทึกกิจกรรม'
      : [
          ...activitiesOrdered.map((a) =>
            formatActivityIndexLine(a, {
              inlineLimit: options?.activityInlineLimit,
              suppressToolCallHints: suppressHints,
            })
          ),
          ...(!suppressHints && ctx.activities.length >= 25
            ? [
                '[หมายเหตุ: ดัชนีนี้แสดง 25 รายการล่าสุด — หากต้องตรวจประวัติเก่ากว่านี้ ให้เรียก get_activity_details({ offset: 25 })]',
              ]
            : []),
        ].join('\n');

  const noteInlineCap = suppressHints ? 700 : 350;
  const notesText =
    ctx.notes.length === 0
      ? 'ไม่มี To-Do / Note'
      : ctx.notes
          .map((n) => {
            const body =
              n.content.length > noteInlineCap
                ? suppressHints
                  ? `${n.content.slice(0, noteInlineCap)}... (+${n.content.length - noteInlineCap} chars)`
                  : `${n.content.slice(0, noteInlineCap)}... [TRUNCATED +${n.content.length - noteInlineCap} chars — call search_deal_messages()]`
                : n.content;
            return `- [${n.isCompleted ? 'เสร็จแล้ว' : 'ค้างอยู่'}${n.isPinned ? '/ปักหมุด' : ''}] ${body}`;
          })
          .join('\n');

  const teamChatText =
    ctx.teamChat.length === 0
      ? 'ไม่มีแชทภายในทีม'
      : ctx.teamChat
          .slice()
          .reverse()
          .map((m) =>
            formatTeamChatIndexLine(m, {
              inlineLimit: suppressHints ? 700 : 450,
              suppressToolCallHints: suppressHints,
            })
          )
          .join('\n');

  const quotationsText =
    ctx.quotations.length === 0
      ? 'ยังไม่มีใบเสนอราคา'
      : ctx.quotations
          .map((q) => formatQuotationIndexLine(q, { suppressToolCallHints: suppressHints }))
          .join('\n');

  const flowText = deal.progressFlow
    ? formatProductionFlowForAiPrompt({
        flowStatus: deal.progressFlow.status,
        factoryConfirmedReadyDate: deal.factoryConfirmedReadyDate,
        goodsLoadingDate: deal.goodsLoadingDate,
        steps: deal.progressFlow.steps.map((s) => ({
          order: s.order,
          code: s.code,
          title: s.title,
          status: s.status,
          slaDueAt: s.slaDueAt,
          dataJson: s.dataJson,
          ownerDepartmentName: s.ownerDepartment?.name ?? null,
        })),
      })
    : 'ยังไม่เริ่ม Production Flow';

  const extMessagesText =
    ctx.externalMessages.length === 0
      ? 'ยังไม่มีข้อความแชทจากช่องทางภายนอกที่ซิงก์เข้ามา'
      : ctx.externalMessages
          .slice()
          .reverse()
          .map((m) =>
            formatExternalMessageIndexLine(m, {
              inlineLimit: options?.externalInlineLimit,
              suppressToolCallHints: suppressHints,
            })
          )
          .join('\n');

  const accountProfileBlock = formatAccountLivingProfileForPrompt(ctx.accountProfile);
  const dealWorkingMemoryBlock = formatDealWorkingMemoryForPrompt(ctx.dealWorkingMemory);

  const staticPrefix = [
    `=== ข้อมูลการ์ดและคู่ค้า ===`,
    `- หัวข้องาน: ${deal.topic}`,
    `- ประเภท: ${dealTypeLabel} | สถานะ: ${deal.status}`,
    `- Stage ปัจจุบัน: id="${deal.stage?.id || ''}" name="${deal.stage?.name || 'ไม่ระบุ'}"`,
    `- บริษัท/หน่วยงาน: ${deal.company?.displayName || deal.company?.name || 'ไม่ระบุ'} (ประเภท: ${deal.company?.type || 'N/A'}, ประเทศ: ${deal.company?.country || 'N/A'})`,
    `- ผู้รับผิดชอบ: ${deal.owner.name || 'ไม่ระบุ'}${deal.teamMembers.length > 0 ? ` | ทีมร่วม: ${deal.teamMembers.map((m) => m.name).join(', ')}` : ''}`,
    `- มูลค่า: ${deal.value ? `${deal.value.toLocaleString()} ${deal.currency || 'THB'}` : 'ไม่ระบุ'}${deal.reserveId ? ` | ใบจอง: ${deal.reserveId}` : ''}${deal.invoiceId ? ` | Invoice: ${deal.invoiceId}` : ''}`,
    deal.factoryConfirmedReadyDate
      ? `- วันสินค้าพร้อมผลิตเสร็จ (Factory Ready): ${formatBangkokDueDateDisplay(deal.factoryConfirmedReadyDate)}`
      : null,
    deal.goodsLoadingDate
      ? `- วันโหลดตู้/ส่งมอบ (Loading Date): ${formatBangkokDueDateDisplay(deal.goodsLoadingDate)}`
      : null,
    contactLines.length > 0 ? `- ข้อมูลติดต่ออ้างอิง:\n${contactLines.join('\n')}` : null,
    accountProfileBlock
      ? `\n=== Account Living Profile (ความจำระยะยาวของลูกค้า — ใช้ปรับโทน/ภาษาและเข้าใจบริบทลูกค้า) ===\n${accountProfileBlock}`
      : null,
    ctx.accountHistoricalDeals.length > 0
      ? `\n=== ประวัติดีลเก่าของบริษัทนี้ (Account History) ===\n${ctx.accountHistoricalDeals
          .map(
            (d) =>
              `- [${d.status}] ${d.topic}${d.value ? ` (${d.value.toLocaleString()} ${d.currency || 'THB'})` : ''}`
          )
          .join('\n')}${
          !suppressHints && deal.company?.id
            ? `\n- [หากต้องการตรวจรายการ SKU ที่เคยสั่งซื้อ/ใบเสนอราคาย้อนหลังข้ามการ์ด หรือวิเคราะห์รอบสั่งซ้ำ ให้เรียก get_account_purchase_history()]`
            : ''
        }`
      : !suppressHints && deal.company?.id
      ? `\n=== ประวัติการซื้อระดับบริษัท (On-Demand) ===\n- [หากถูกถามว่าลูกค้าเคยซื้อสินค้าอะไร กี่ลัง หรือควรเสนอสินค้าไหนเพิ่ม ให้เรียก get_account_purchase_history()]`
      : null,
    ctx.accountCustomPrices.length > 0
      ? `\n=== ราคาพิเศษที่เคยตกลงกับลูกค้ารายนี้ (Custom Account Prices) ===\n${ctx.accountCustomPrices
          .map((cp) => `- ${cp.productName} (${cp.formula}): ${cp.price.toLocaleString()} ${cp.currency}`)
          .join('\n')}`
      : null,
    ctx.siblingOpenDeals.length > 0
      ? `\n=== การ์ด/โปรเจกต์อื่นที่เปิดอยู่ของลูกค้ารายเดียวกัน (ห้ามนำแชทของโปรเจกต์อื่นมาปนลงการ์ดนี้!) ===\n${ctx.siblingOpenDeals
          .map(
            (s) =>
              `- "${s.topic}" (${s.type}${s.stageName ? ` · ${s.stageName}` : ''})${
                s.summaryText ? `: ${s.summaryText.slice(0, 140)}` : ''
              }`
          )
          .join('\n')}`
      : null,
    ``,
    `=== ช่องทางสื่อสารที่ผูกไว้กับการ์ดนี้ ===`,
    channelsText,
    ctx.recentGmailThreads && ctx.recentGmailThreads.length > 0
      ? [
          ``,
          suppressHints
            ? `=== อีเมลล่าสุดระดับบริษัท (Account-Shared Gmail — อ่านเฉพาะเรื่องที่เกี่ยวกับ "${deal.topic}" ห้ามนำอีเมลของโปรเจกต์/การ์ดอื่นมาปน!) ===`
            : `=== อีเมลล่าสุดระดับบริษัท (Account-Shared Gmail Metadata — อ่านเฉพาะเรื่องที่เกี่ยวกับ "${deal.topic}" ห้ามนำอีเมลของโปรเจกต์/การ์ดอื่นมาปน! หากต้องอ่านเนื้อหาเต็มให้เรียก search_account_gmail()) ===`,
          ...ctx.recentGmailThreads.slice(0, 5).map((t) => {
            const d = new Date(t.dateIso);
            const dateStr = Number.isNaN(d.getTime()) ? '' : formatThaiTimestamp(d);
            const dirLabel = t.direction === 'RECEIVED' ? 'ลูกค้าส่งมา' : `เราส่งออก (${t.mailboxEmail})`;
            return `- [${dateStr} · ${dirLabel}] Subject: "${t.subject}" | From: ${t.from} | Body: ${t.snippet.slice(0, gmailSnippetLimit)}`;
          }),
        ].join('\n')
      : !suppressHints && deal.company?.id
      ? `- [หากถูกถามเกี่ยวกับอีเมล/Gmail ที่โต้ตอบกับบริษัทนี้ (เช่น export@ / salesexport@ / PI / Packing List / ใบเสนอราคาทางเมล) ให้เรียก search_account_gmail()]`
      : null,
    ``,
    `=== Production Flow ===`,
    flowText,
    ``,
    `=== ใบเสนอราคา (Quotations Index) ===`,
    quotationsText,
    ``,
    `=== To-Do / Notes ในการ์ด ===`,
    notesText,
    ``,
    `=== แชทภายในทีม (Team Chat Index) ===`,
    teamChatText,
    ``,
    `=== ประวัติแชทจากช่องทางภายนอก (LINE / WhatsApp Index) ===`,
    extMessagesText,
    ``,
    `=== ประวัติกิจกรรมล่าสุด (Activity Logs Index — เรียงเก่าไปใหม่) ===`,
    activitiesText,
  ]
    .filter((line) => line !== null)
    .join('\n');

  const dynamicTail = [
    `=== เวลาปัจจุบันและสถานะความคืบหน้า (CRITICAL TIME AWARENESS) ===`,
    `- วันนี้คือ: ${timing.todayThaiDisplay}`,
    `- สถานะการ์ด: ${timingLabel}`,
    `- อัปเดตล่าสุดเมื่อ: ${timing.lastActivityAt ? formatThaiTimestamp(timing.lastActivityAt) : 'ไม่ระบุ'} (เงียบ/ไม่มีความเคลื่อนไหวมาแล้ว ${timing.silenceCalendarDays} วันปฏิทิน / ${timing.silenceBusinessDays} วันทำการ)`,
    `- กำหนดนัด (Due Date): ${timing.dueDateStatusText}`,
    dealWorkingMemoryBlock
      ? `\n=== Deal Working State (สถานะคำถามค้างและข้อมูลที่ทีมยืนยันแล้วในการ์ดนี้) ===\n${dealWorkingMemoryBlock}`
      : null,
    ctx.aiSummaryText
      ? `\n=== AI Summary ล่าสุดของการ์ดนี้ (ขอบเขตโปรเจกต์ปัจจุบัน) ===\n${ctx.aiSummaryText.slice(0, 600)}`
      : null,
  ]
    .filter((line) => line !== null)
    .join('\n');

  return { staticPrefix, dynamicTail };
}

/**
 * Formats the 360-degree deal context into a single cache-friendly prompt block
 * (Static Prefix first, Dynamic Time/Working State last).
 */
export function formatDealContextForPrompt(
  ctx: DealIntelligenceContext,
  options?: {
    activityInlineLimit?: number;
    externalInlineLimit?: number;
    gmailSnippetLimit?: number;
    suppressToolCallHints?: boolean;
  }
): string {
  const { staticPrefix, dynamicTail } = formatDealContextSections(ctx, options);
  return `${staticPrefix}\n\n${dynamicTail}`;
}

export interface RawAccountQuotationHistoryRow {
  quoteNumber: string;
  documentType: string;
  status: string;
  currency: string;
  totalAmount: number;
  totalCartons: number;
  totalPieces: number;
  createdAt: Date;
  opportunityTopic: string | null;
  opportunityStatus: string | null;
  items: Array<{
    productName: string;
    formula: string | null;
    brand: string | null;
    variantId: string | null;
    cartons: number;
    units: number;
    unitPrice: number;
    totalPrice: number;
  }>;
}

export interface AccountPurchasedProductSummary {
  productName: string;
  formula: string | null;
  brand: string | null;
  quotedOrOrderedCount: number;
  confirmedOrderCount: number;
  totalCartons: number;
  totalPieces: number;
  lastUnitPrice: number;
  currency: string;
  customAccountPrice: string | null;
  lastActivityThai: string;
  daysSinceLastActivity: number;
}

/**
 * Pure aggregator for on-demand `get_account_purchase_history` tool.
 * Summarizes company-wide QuotationItem history into deduplicated SKU totals and reorder recency
 * so AI gets rich purchase memory ONLY when explicitly asked (0 token overhead on normal opens).
 */
export function summarizeAccountPurchaseHistory(params: {
  quotations: RawAccountQuotationHistoryRow[];
  customPricesByVariantId: Map<string, { price: number; currency: string }>;
  confirmedOnly?: boolean;
  productQuery?: string;
  now?: Date;
}): {
  totalQuotationsScanned: number;
  confirmedQuotationsCount: number;
  products: AccountPurchasedProductSummary[];
  recentQuotations: Array<{
    quoteNumber: string;
    status: string;
    dateThai: string;
    totalAmount: number;
    currency: string;
    totalCartons: number;
    dealTopic: string | null;
    dealStatus: string | null;
  }>;
} {
  const nowMs = (params.now ?? new Date()).getTime();
  const queryLower = (params.productQuery || '').trim().toLowerCase();

  const isConfirmedQuote = (q: RawAccountQuotationHistoryRow): boolean =>
    q.status === 'APPROVED' ||
    q.status === 'INVOICED' ||
    q.opportunityStatus === 'WON';

  const eligibleQuotes = params.confirmedOnly
    ? params.quotations.filter(isConfirmedQuote)
    : params.quotations.filter((q) => q.status !== 'REJECTED');

  const confirmedQuotationsCount = eligibleQuotes.filter(isConfirmedQuote).length;

  interface Bucket {
    productName: string;
    formula: string | null;
    brand: string | null;
    quotedOrOrderedCount: number;
    confirmedOrderCount: number;
    totalCartons: number;
    totalPieces: number;
    lastUnitPrice: number;
    currency: string;
    customAccountPrice: string | null;
    lastDate: Date;
  }

  const buckets = new Map<string, Bucket>();

  for (const q of eligibleQuotes) {
    const confirmed = isConfirmedQuote(q);
    for (const item of q.items) {
      const name = item.productName.trim();
      if (!name) continue;
      if (queryLower) {
        const hay = `${name} ${item.formula || ''} ${item.brand || ''}`.toLowerCase();
        if (!hay.includes(queryLower)) continue;
      }

      const key = `${name.toLowerCase()}||${(item.formula || '').trim().toLowerCase()}`;
      const custom = item.variantId
        ? params.customPricesByVariantId.get(item.variantId) ?? null
        : null;
      const customStr = custom ? `${custom.price.toLocaleString()} ${custom.currency}` : null;

      const existing = buckets.get(key);
      if (!existing) {
        buckets.set(key, {
          productName: name,
          formula: item.formula,
          brand: item.brand,
          quotedOrOrderedCount: 1,
          confirmedOrderCount: confirmed ? 1 : 0,
          totalCartons: item.cartons,
          totalPieces: item.units,
          lastUnitPrice: item.unitPrice,
          currency: q.currency,
          customAccountPrice: customStr,
          lastDate: q.createdAt,
        });
      } else {
        existing.quotedOrOrderedCount += 1;
        if (confirmed) existing.confirmedOrderCount += 1;
        existing.totalCartons += item.cartons;
        existing.totalPieces += item.units;
        if (customStr && !existing.customAccountPrice) {
          existing.customAccountPrice = customStr;
        }
        if (q.createdAt.getTime() > existing.lastDate.getTime()) {
          existing.lastDate = q.createdAt;
          existing.lastUnitPrice = item.unitPrice;
          existing.currency = q.currency;
        }
      }
    }
  }

  const products: AccountPurchasedProductSummary[] = Array.from(buckets.values())
    .sort((a, b) => {
      if (b.confirmedOrderCount !== a.confirmedOrderCount) {
        return b.confirmedOrderCount - a.confirmedOrderCount;
      }
      return b.lastDate.getTime() - a.lastDate.getTime();
    })
    .slice(0, 30)
    .map((b) => ({
      productName: b.productName,
      formula: b.formula,
      brand: b.brand,
      quotedOrOrderedCount: b.quotedOrOrderedCount,
      confirmedOrderCount: b.confirmedOrderCount,
      totalCartons: b.totalCartons,
      totalPieces: b.totalPieces,
      lastUnitPrice: b.lastUnitPrice,
      currency: b.currency,
      customAccountPrice: b.customAccountPrice,
      lastActivityThai: formatThaiTimestamp(b.lastDate),
      daysSinceLastActivity: Math.max(
        0,
        Math.floor((nowMs - b.lastDate.getTime()) / (24 * 60 * 60 * 1000))
      ),
    }));

  const recentQuotations = eligibleQuotes.slice(0, 10).map((q) => ({
    quoteNumber: q.quoteNumber,
    status: q.status,
    dateThai: formatThaiTimestamp(q.createdAt),
    totalAmount: q.totalAmount,
    currency: q.currency,
    totalCartons: q.totalCartons,
    dealTopic: q.opportunityTopic,
    dealStatus: q.opportunityStatus,
  }));

  return {
    totalQuotationsScanned: eligibleQuotes.length,
    confirmedQuotationsCount,
    products,
    recentQuotations,
  };
}
