/**
 * Pure Core Logic for On-Demand Activity Sync Drafts (`1B` Purple Shimmer Card).
 *
 * Zero `server-only` imports so client UI, server actions, and unit tests share one contract:
 * - Excludes `[DUE DATE:...]` & `[TIER:0H]` notes from advancing the sync cutoff
 * - Per-Channel Watermark (`syncedThroughByChannel: { LINE, WHATSAPP, GMAIL }`) capped at 14 days
 * - 7-Day Lookback with Hard Floor (catches missed pre-cutoff updates without resurrecting synced/dismissed items)
 * - WhatsApp Group / Phone Call off-system reference blind-spot detection
 * - Bounded Executive State-Change Summary prompt builder (3-5 Thai bullets, never bloats over 30 days)
 */

import {
  isNoiseOnlyCrossChannelText,
  type CrossChannelSourceKind,
  type CrossChannelTruncationInfo,
} from './cross-channel-core';

export type ActivitySyncSourceChannel = CrossChannelSourceKind;

export type SyncedThroughByChannel = Partial<Record<ActivitySyncSourceChannel, string>>;

export interface ActivitySyncChannelSummary {
  channel: ActivitySyncSourceChannel;
  label: string;
  newerCount: number;
  latestAtIso: string;
}

export interface ActivitySyncDraftCache {
  /** Earliest cutoff ISO used when generating this draft. */
  cutoffIso: string | null;
  /** Timestamp of the newest external message already incorporated into this draft. */
  draftedThroughIso: string;
  /** Concise Thai executive summary ready for Review / Edit / Post. */
  draftText: string;
  /** Channels cited in this draft (LINE / WHATSAPP / GMAIL). */
  sources: ActivitySyncSourceChannel[];
  /** False when AI confirmed newer chats belong to a different sibling deal or are noise. */
  isRelevantToDeal: boolean;
  /** Short Thai explanation when `isRelevantToDeal` is false. */
  irrelevanceReason: string | null;
  /** True when ambiguous shared chat + siblingOpenDeals requires human verification before Post. */
  hasSiblingWarning: boolean;
  /** True when messages reference an off-system WhatsApp Group or phone call. */
  hasOffSystemWarning?: boolean;
  /** Honest Thai notice when high-volume chats exceeded the 120-message/budget window. */
  truncationNotice?: string | null;
  siblingCount: number;
  unscannedMediaLabels: string[];
  generatedAtIso: string;
}

export interface ActivitySyncStoredState {
  dismissedUntilIso: string | null;
  syncedThroughByChannel: SyncedThroughByChannel;
  cachedDraft: ActivitySyncDraftCache | null;
}

export interface ActivitySyncStatusDTO {
  hasNewerUpdates: boolean;
  latestActivityAtIso: string | null;
  latestExternalAtIso: string | null;
  newerChannels: ActivitySyncChannelSummary[];
  totalNewerCount: number;
  unscannedMediaCount: number;
  siblingOpenDealsCount: number;
  cachedDraft: ActivitySyncDraftCache | null;
  /** Number of newer meaningful external messages that arrived AFTER `cachedDraft.draftedThroughIso`. */
  additionalNewerAfterDraftCount: number;
}

export const SYNC_CUTOFF_GRACE_MS = 60_000;
export const MAX_BOARD_SYNC_LOOKBACK_MS = 14 * 24 * 60 * 60 * 1000;
export const DRAFT_CATCHUP_LOOKBACK_MS = 7 * 24 * 60 * 60 * 1000;
export const ACTIVITY_SYNC_MAX_MESSAGES_QUERY = 120;
export const ACTIVITY_SYNC_MAX_PROMPT_TURNS = 60;
export const ACTIVITY_SYNC_MAX_PROMPT_CHARS = 9000;
export const ACTIVITY_SYNC_MAX_LINE_CHARS = 450;

export function formatActivitySyncTruncationNotice(
  truncatedChannels: readonly CrossChannelTruncationInfo[]
): string | null {
  if (!truncatedChannels || truncatedChannels.length === 0) return null;
  const parts = truncatedChannels.map((item) => {
    const d = new Date(item.coveredFromIso);
    const dateLabel = Number.isNaN(d.getTime())
      ? item.coveredFromIso.slice(0, 16)
      : d.toLocaleString('th-TH', {
          day: 'numeric',
          month: 'short',
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
          timeZone: 'Asia/Bangkok',
        });
    return `${item.label} (ตั้งแต่ ${dateLabel} เป็นต้นมา · ก่อนหน้านั้นอีก ${item.omittedCount} ข้อความไม่ได้รวม)`;
  });
  return `ช่วงนี้มีแชทปริมาณมาก ร่างนี้สรุปเฉพาะช่วงล่าสุดใน ${parts.join(' และ ')}`;
}

const VALID_SYNC_CHANNELS = new Set<ActivitySyncSourceChannel>(['LINE', 'WHATSAPP', 'GMAIL']);

const OFF_SYSTEM_REF_RE =
  /(?:\bin\s+(?:the\s+)?(?:wa\s+|whatsapp\s+)?group\b|\bwhatsapp\s+group\b|\bgroup\s+chat\b|ในกลุ่ม|คุยในกลุ่ม|กลุ่ม\s*(?:wa|whatsapp)|\bas\s+discussed\s+(?:on|by)\s+(?:the\s+)?(?:phone|call)\b|\bby\s+phone\b|\bphone\s+call\b|ตามที่โทรคุย|โทรคุยแล้ว|โทรแจ้งแล้ว)/i;

/**
 * Due Date changes (`[DUE DATE: ...]`) and `[TIER:0H]` quick notes do NOT represent
 * syncing customer chats and must NEVER mask earlier LINE / WhatsApp / Gmail updates.
 */
export function isSubstantiveSyncActivityLog(content: string | null | undefined): boolean {
  const trimmed = (content ?? '').trim();
  if (!trimmed) return false;
  if (/^\[DUE DATE:/i.test(trimmed)) return false;
  if (/^\[TIER:0H\]/i.test(trimmed)) return false;
  return true;
}

export function detectExternalOffSystemReferences(
  texts: ReadonlyArray<string | null | undefined>
): boolean {
  return texts.some((t) => Boolean(t && OFF_SYSTEM_REF_RE.test(t)));
}

function parseSafeMs(iso: string | null | undefined): number {
  if (!iso) return 0;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) && ms > 0 ? ms : 0;
}

/**
 * Legacy global cutoff helper (kept for compatibility).
 */
export function computeEffectiveSyncCutoffMs(
  latestActivityAtIso: string | null,
  dismissedUntilIso: string | null
): number {
  return Math.max(parseSafeMs(latestActivityAtIso), parseSafeMs(dismissedUntilIso));
}

/**
 * Per-Channel Detection Watermark (used by both Kanban board badge & Activity banner):
 * - Uses `max(latestSubstantiveActivityAt, dismissedUntilIso, syncedThroughByChannel[channel])`
 * - Enforces a 14-day ceiling (`nowMs - 14d`) so multi-month-old chats never cause Alert Fatigue.
 */
export function computePerChannelSyncCutoffMs(params: {
  channel: ActivitySyncSourceChannel;
  latestSubstantiveActivityAtIso: string | null;
  dismissedUntilIso: string | null;
  syncedThroughByChannel?: SyncedThroughByChannel;
  nowMs?: number;
}): number {
  const nowMs = params.nowMs ?? Date.now();
  const fourteenDaysAgo = Math.max(0, nowMs - MAX_BOARD_SYNC_LOOKBACK_MS);
  const actMs = parseSafeMs(params.latestSubstantiveActivityAtIso);
  const disMs = parseSafeMs(params.dismissedUntilIso);
  const chSyncedMs = parseSafeMs(params.syncedThroughByChannel?.[params.channel]);
  return Math.max(fourteenDaysAgo, actMs, disMs, chSyncedMs);
}

/**
 * Per-Channel 7-Day Catch-Up Lookback Cutoff (used ONLY when user clicks `ร่างสรุปลง Activity`):
 * - Looks back up to 7 days before `latestSubstantiveActivityAt` so AI can catch missed
 *   updates from another channel (e.g., Sale logged a call/WhatsApp but missed yesterday's Gmail).
 * - Strictly respects the Hard Floor: NEVER looks back past `dismissedUntilIso`,
 *   `syncedThroughByChannel[channel]`, or the 14-day ceiling (zero zombie resurrections!).
 */
export function computePerChannelDraftLookbackMs(params: {
  channel: ActivitySyncSourceChannel;
  latestSubstantiveActivityAtIso: string | null;
  dismissedUntilIso: string | null;
  syncedThroughByChannel?: SyncedThroughByChannel;
  ignoreDismiss?: boolean;
  nowMs?: number;
}): number {
  const nowMs = params.nowMs ?? Date.now();
  const fourteenDaysAgo = Math.max(0, nowMs - MAX_BOARD_SYNC_LOOKBACK_MS);
  const disMs = params.ignoreDismiss ? 0 : parseSafeMs(params.dismissedUntilIso);
  const chSyncedMs = parseSafeMs(params.syncedThroughByChannel?.[params.channel]);
  const hardFloor = Math.max(fourteenDaysAgo, disMs, chSyncedMs);

  const actMs = parseSafeMs(params.latestSubstantiveActivityAtIso);
  if (actMs <= 0) return hardFloor;

  const lookbackStart = Math.max(0, actMs - DRAFT_CATCHUP_LOOKBACK_MS);
  return Math.max(hardFloor, lookbackStart);
}

export function isMeaningfulSyncCandidate(msg: {
  occurredAtMs: number;
  messageType: string;
  text: string | null;
  hasMedia?: boolean;
  cutoffMs: number;
}): boolean {
  if (msg.cutoffMs > 0 && msg.occurredAtMs <= msg.cutoffMs + SYNC_CUTOFF_GRACE_MS) {
    return false;
  }
  if (
    msg.hasMedia ||
    msg.messageType === 'FILE' ||
    msg.messageType === 'IMAGE' ||
    msg.messageType === 'AUDIO' ||
    msg.messageType === 'EMAIL'
  ) {
    return true;
  }
  return !isNoiseOnlyCrossChannelText(msg.text);
}

export interface BoardThreadSyncCandidate {
  platform: 'LINE_GROUP' | 'WHATSAPP_COEX';
  messages: ReadonlyArray<{
    occurredAt: Date;
    messageType: string;
    textContent: string | null;
  }>;
}

/**
 * Pure, zero-LLM evaluator used by the batched /pipeline Kanban board loader
 * to decide whether a card should display the purple AI Activity Sync star icon.
 */
export function evaluateBoardCardActivitySync(params: {
  latestActivityAtIso: string | null;
  storedState: ActivitySyncStoredState;
  threads: readonly BoardThreadSyncCandidate[];
  nowMs?: number;
}): { hasSyncUpdate: boolean; channelsLabel?: string } {
  const { latestActivityAtIso, storedState, threads, nowMs } = params;
  if (threads.length === 0) return { hasSyncUpdate: false };

  const lineCutoffMs = computePerChannelSyncCutoffMs({
    channel: 'LINE',
    latestSubstantiveActivityAtIso: latestActivityAtIso,
    dismissedUntilIso: storedState.dismissedUntilIso,
    syncedThroughByChannel: storedState.syncedThroughByChannel,
    nowMs,
  });
  const waCutoffMs = computePerChannelSyncCutoffMs({
    channel: 'WHATSAPP',
    latestSubstantiveActivityAtIso: latestActivityAtIso,
    dismissedUntilIso: storedState.dismissedUntilIso,
    syncedThroughByChannel: storedState.syncedThroughByChannel,
    nowMs,
  });

  // Validate cached draft against latest Activity & Dismiss timestamps
  let validDraft = storedState.cachedDraft;
  if (validDraft) {
    const genMs = parseSafeMs(validDraft.generatedAtIso);
    const actMs = parseSafeMs(latestActivityAtIso);
    const disMs = parseSafeMs(storedState.dismissedUntilIso);
    if (genMs <= 0 || genMs < actMs || genMs < disMs) {
      validDraft = null;
    }
  }
  const draftThroughMs = parseSafeMs(validDraft?.draftedThroughIso);

  let hasLine = false;
  let hasWhatsApp = false;
  let hasAdditionalAfterDraft = false;

  for (const t of threads) {
    const channelCutoffMs = t.platform === 'LINE_GROUP' ? lineCutoffMs : waCutoffMs;
    for (const m of t.messages) {
      const ms = m.occurredAt.getTime();
      const isMedia =
        m.messageType === 'IMAGE' || m.messageType === 'FILE' || m.messageType === 'AUDIO';
      if (
        !isMeaningfulSyncCandidate({
          occurredAtMs: ms,
          messageType: m.messageType,
          text: m.textContent,
          hasMedia: isMedia,
          cutoffMs: channelCutoffMs,
        })
      ) {
        continue;
      }
      if (t.platform === 'LINE_GROUP') hasLine = true;
      else hasWhatsApp = true;

      if (validDraft && draftThroughMs > 0 && ms > draftThroughMs + SYNC_CUTOFF_GRACE_MS) {
        hasAdditionalAfterDraft = true;
      }
    }
  }

  if (!hasLine && !hasWhatsApp) return { hasSyncUpdate: false };
  if (validDraft && !validDraft.isRelevantToDeal && !hasAdditionalAfterDraft) {
    return { hasSyncUpdate: false };
  }

  const labels = [
    ...(hasLine ? ['LINE'] : []),
    ...(hasWhatsApp ? ['WhatsApp'] : []),
  ];
  return { hasSyncUpdate: true, channelsLabel: labels.join(' · ') };
}

/**
 * Pure check for whether an open deal has a Gmail message newer than its GMAIL watermark
 * (used by the async `board-gmail-alerts` endpoint so Gmail sync stars match the Activity drawer).
 */
export function evaluateBoardCardGmailSync(params: {
  latestGmailMs: number;
  latestActivityAtIso: string | null;
  storedState: ActivitySyncStoredState;
  nowMs?: number;
}): boolean {
  const { latestGmailMs, latestActivityAtIso, storedState, nowMs } = params;
  if (!Number.isFinite(latestGmailMs) || latestGmailMs <= 0) return false;

  const gmailCutoffMs = computePerChannelSyncCutoffMs({
    channel: 'GMAIL',
    latestSubstantiveActivityAtIso: latestActivityAtIso,
    dismissedUntilIso: storedState.dismissedUntilIso,
    syncedThroughByChannel: storedState.syncedThroughByChannel,
    nowMs,
  });
  if (latestGmailMs <= gmailCutoffMs + SYNC_CUTOFF_GRACE_MS) return false;

  const validDraft = storedState.cachedDraft;
  if (validDraft && !validDraft.isRelevantToDeal) {
    const genMs = parseSafeMs(validDraft.generatedAtIso);
    const actMs = parseSafeMs(latestActivityAtIso);
    const disMs = parseSafeMs(storedState.dismissedUntilIso);
    const draftThroughMs = parseSafeMs(validDraft.draftedThroughIso);
    if (
      genMs > 0 &&
      genMs >= actMs &&
      genMs >= disMs &&
      draftThroughMs > 0 &&
      latestGmailMs <= draftThroughMs + SYNC_CUTOFF_GRACE_MS
    ) {
      return false;
    }
  }
  return true;
}

export function mergeSyncedThroughByChannel(
  existing: SyncedThroughByChannel | undefined,
  channels: readonly ActivitySyncSourceChannel[],
  throughIso: string
): SyncedThroughByChannel {
  const next: SyncedThroughByChannel = { ...(existing ?? {}) };
  const incomingMs = parseSafeMs(throughIso);
  if (incomingMs <= 0) return next;
  for (const ch of channels) {
    if (!VALID_SYNC_CHANNELS.has(ch)) continue;
    const prevMs = parseSafeMs(next[ch]);
    if (incomingMs > prevMs) {
      next[ch] = throughIso;
    }
  }
  return next;
}

export function parseActivitySyncStoredState(raw: unknown): ActivitySyncStoredState {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { dismissedUntilIso: null, syncedThroughByChannel: {}, cachedDraft: null };
  }
  const rec = raw as Record<string, unknown>;
  const dismissedUntilIso =
    typeof rec.dismissedUntilIso === 'string' && rec.dismissedUntilIso.trim()
      ? rec.dismissedUntilIso.trim()
      : null;

  const syncedThroughByChannel: SyncedThroughByChannel = {};
  if (
    rec.syncedThroughByChannel &&
    typeof rec.syncedThroughByChannel === 'object' &&
    !Array.isArray(rec.syncedThroughByChannel)
  ) {
    const rawMap = rec.syncedThroughByChannel as Record<string, unknown>;
    for (const ch of VALID_SYNC_CHANNELS) {
      const val = rawMap[ch];
      if (typeof val === 'string' && val.trim()) {
        syncedThroughByChannel[ch] = val.trim();
      }
    }
  }

  let cachedDraft: ActivitySyncDraftCache | null = null;
  if (rec.cachedDraft && typeof rec.cachedDraft === 'object' && !Array.isArray(rec.cachedDraft)) {
    const d = rec.cachedDraft as Record<string, unknown>;
    if (typeof d.draftedThroughIso === 'string' && typeof d.generatedAtIso === 'string') {
      const rawSources = Array.isArray(d.sources) ? d.sources : [];
      const sources = rawSources.filter(
        (s): s is ActivitySyncSourceChannel =>
          typeof s === 'string' && VALID_SYNC_CHANNELS.has(s as ActivitySyncSourceChannel)
      );
      cachedDraft = {
        cutoffIso: typeof d.cutoffIso === 'string' ? d.cutoffIso : null,
        draftedThroughIso: d.draftedThroughIso,
        draftText: typeof d.draftText === 'string' ? d.draftText : '',
        sources,
        isRelevantToDeal: d.isRelevantToDeal !== false,
        irrelevanceReason: typeof d.irrelevanceReason === 'string' ? d.irrelevanceReason : null,
        hasSiblingWarning: Boolean(d.hasSiblingWarning),
        hasOffSystemWarning: Boolean(d.hasOffSystemWarning),
        truncationNotice:
          typeof d.truncationNotice === 'string' && d.truncationNotice.trim()
            ? d.truncationNotice.trim()
            : null,
        siblingCount: typeof d.siblingCount === 'number' ? d.siblingCount : 0,
        unscannedMediaLabels: Array.isArray(d.unscannedMediaLabels)
          ? d.unscannedMediaLabels.filter((x): x is string => typeof x === 'string').slice(0, 6)
          : [],
        generatedAtIso: d.generatedAtIso,
      };
    }
  }

  return { dismissedUntilIso, syncedThroughByChannel, cachedDraft };
}

/**
 * Keeps AI-drafted Activity updates crisp and bounded even if 30 days of chat accumulated.
 */
export function normalizeActivitySyncDraftText(raw: string): string {
  return raw
    .replace(/\r\n/g, '\n')
    .replace(/\[UNSCANNED_MEDIA:\s*([^\]]+)\]/gi, '(แนบไฟล์/รูป: $1)')
    .replace(/\[UNSCANNED_MEDIA\]/gi, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, 900);
}

export const ACTIVITY_SYNC_DRAFT_SCHEMA = {
  type: 'object',
  properties: {
    isRelevantToDeal: {
      type: 'boolean',
      description:
        'true หากมีข้อมูลใหม่หรือข้อมูลตกหล่นใน LINE/WhatsApp/Gmail ที่เกี่ยวข้องกับการ์ดดีลนี้และยังไม่เคยลง Activity; false หากชัดเจนว่าเป็นเรื่องของดีลพี่น้อง (siblingOpenDeals), ซ้ำกับ Activity ที่ลงไปแล้วทั้งหมด, หรือเป็นเพียงคำทักทาย/สติกเกอร์',
    },
    irrelevanceReason: {
      type: 'string',
      nullable: true,
      description:
        'ระบุเหตุผลสั้นๆ 1 ประโยคภาษาไทยเมื่อ isRelevantToDeal = false (เช่น "ข้อความล่าสุดใน WhatsApp เป็นเรื่องยอดค้างของดีลอื่น ไม่ใช่การ์ดนี้")',
    },
    hasSiblingWarning: {
      type: 'boolean',
      description:
        'true เมื่อบริษัทนี้มี siblingOpenDeals เปิดอยู่ และข้อความในแชทไม่ได้ระบุชื่อสินค้า/เอกสารชัดเจน จึงควรเตือนให้ทีมขายตรวจก่อนกด Post',
    },
    hasOffSystemWarning: {
      type: 'boolean',
      description:
        'true เมื่อแชทมีการอ้างอิงถึงแชทกลุ่ม WhatsApp ("in group" / "ในกลุ่ม") หรือการโทรคุย ("by phone" / "ตามที่โทรคุย") ที่ระบบ CRM ไม่สามารถดึงเนื้อหาเข้ามาได้',
    },
    draftText: {
      type: 'string',
      description:
        'ร่างข้อความอัปเดต Activity ภาษาไทยที่กระชับ ชัดเจน พร้อมโพสต์จริง (3-5 บรรทัด, ไม่เกิน 600 ตัวอักษร) แบบ State-Change Executive Summary: สรุปเฉพาะความคืบหน้าล่าสุด + ประเด็นสำคัญที่ตกหล่นจากช่วง 7 วันที่ยังไม่เคยลง Activity พร้อมระบุช่องทางและวันที่ (เช่น "[อัปเดตจาก WhatsApp · 22 ธ.ค.]") — ห้ามเขียนซ้ำสิ่งที่ Sale จดลง Activity ไปแล้ว ห้ามแต่งข้อมูลเอง',
    },
    sources: {
      type: 'array',
      items: { type: 'string', enum: ['LINE', 'WHATSAPP', 'GMAIL'] },
    },
  },
  required: ['isRelevantToDeal', 'hasSiblingWarning', 'hasOffSystemWarning', 'draftText', 'sources'],
};

export interface ActivitySyncLlmResponse {
  isRelevantToDeal: boolean;
  irrelevanceReason?: string | null;
  hasSiblingWarning: boolean;
  hasOffSystemWarning?: boolean;
  draftText: string;
  sources: ActivitySyncSourceChannel[];
}

export function buildActivitySyncPromptInputs(params: {
  dealTopic: string;
  dealType: string;
  coreMemoryBlock: string | null;
  recentActivitiesBlock: string;
  verifiedDeltaBlock: string;
  todayThaiDisplay: string;
  offSystemRefDetected?: boolean;
}): { systemInstruction: string; prompt: string } {
  const systemInstruction = `คุณคือผู้ช่วยสรุปความคืบหน้าลง Activity Log ของระบบ CRM (SB Interlab)
หน้าที่ของคุณคืออ่านข้อความจาก LINE / WhatsApp / Gmail (รวมช่วง Lookback เก็บตกไม่เกิน 7 วัน) แล้วเทียบกับ Activity ล่าสุด 5 โพสต์ เพื่อร่างข้อความอัปเดต **ภาษาไทย** เฉพาะสิ่งที่ยังไม่ได้บันทึก

กฎเหล็ก:
1. **ห้ามเขียนซ้ำ + เก็บตกเฉพาะสิ่งที่ตกหล่น (Zero-Duplication Catch-Up):**
   - เทียบกับ "Activity ล่าสุดบนการ์ด 5 โพสต์" อย่างละเอียด: ประเด็น/ตัวเลข/ข้อความใดที่ทีมขายจดลง Activity ไปแล้ว **ให้ข้าม ห้ามเขียนซ้ำ**
   - หากพบประเด็นสำคัญใน LINE / WhatsApp / Gmail ช่วง Lookback ที่ **ยังไม่เคยถูกจดลง Activity** (เช่น ลูกค้าส่งเมลเมื่อวาน หรือคอนเฟิร์มสเปกกล่องไว้แต่ Sale ลืมลง) → **ให้หยิบมารวมในร่างด้วยพร้อมระบุวันที่และช่องทาง**
2. **ยึดเป้าหมายจริงของการ์ด (Core Memory) และแยกดีลพี่น้อง (siblingOpenDeals) อย่างเคร่งครัด:**
   - ถ้าข้อความใหม่ชัดเจนว่าเป็นเรื่องของดีลอื่นใน siblingOpenDeals หรือเป็นแค่สติกเกอร์/สวัสดีปีใหม่ หรือซ้ำกับ Activity ทั้งหมดแล้ว → ตั้ง \`isRelevantToDeal = false\`
   - ถ้าแชทไม่ได้ระบุชื่อสินค้าชัดและมี siblingOpenDeals เปิดอยู่ร่วมด้วย → ตั้ง \`hasSiblingWarning = true\`
3. **เตือนจุดบอดนอกระบบ (WhatsApp Group / โทรศัพท์):**
   - หากแชทมีการอ้างอิงถึง "กลุ่ม WhatsApp" ("in group", "ในกลุ่ม") หรือ "การโทรคุย" ที่ระบบไม่ได้บันทึกเนื้อหาไว้ → ตั้ง \`hasOffSystemWarning = true\` และห้ามเดาเนื้อหาในกลุ่ม/สายโทรเอง
4. **State-Change Summary (กระชับ 3–5 บรรทัดเสมอ แม้สะสม 30 วัน):**
   - ไม่เกิน 550 ตัวอักษร ขึ้นต้นด้วยหัวข้อสั้นๆ พร้อมช่องทางและวันที่ แล้วตามด้วย bullet 2–4 ข้อ
   - หากมีไฟล์/รูปที่ยังไม่ OCR ให้ระบุเป็นภาษาไทยสั้นๆ เช่น "(แนบรูปภาพ)" หรือ "(แนบไฟล์ชื่อ ...)" ห้ามพิมพ์แท็กระบบอย่าง "[UNSCANNED_MEDIA]" ลงในข้อความร่าง และห้ามเดาเนื้อหาข้างใน`;

  const prompt = [
    `วันนี้: ${params.todayThaiDisplay}`,
    `การ์ดเป้าหมาย: "${params.dealTopic}" (${params.dealType})`,
    ...(params.offSystemRefDetected
      ? ['[ระบบตรวจพบคำอ้างอิงถึงแชทกลุ่ม WhatsApp หรือการโทรคุยในข้อความด้านล่าง — ต้องตั้ง hasOffSystemWarning = true]']
      : []),
    ...(params.coreMemoryBlock
      ? ['', '=== Deal Core Memory (เข็มทิศเป้าหมายปัจจุบันของการ์ด) ===', params.coreMemoryBlock]
      : []),
    '',
    '=== Activity ล่าสุดบนการ์ด 5 โพสต์ (อะไรที่อยู่ในนี้แล้ว ห้ามเขียนซ้ำ!) ===',
    params.recentActivitiesBlock || 'ยังไม่มีบันทึก Activity บนการ์ดนี้',
    '',
    params.verifiedDeltaBlock,
    '',
    'กรุณาวิเคราะห์ความเกี่ยวข้องและร่างข้อความอัปเดต Activity ภาษาไทยตาม JSON Schema',
  ].join('\n');

  return { systemInstruction, prompt };
}
