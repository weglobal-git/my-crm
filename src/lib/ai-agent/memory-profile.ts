import type { AiAdvisorActionType } from './types';
import type { AdvisorSlashCommandName } from './slash-commands';

export type AccountPreferredLanguage = 'th' | 'en' | 'zh-Hans' | 'zh-Hant' | 'mixed';

export interface AccountKeyContact {
  name: string;
  role: string | null;
  salutation: string | null;
}

/**
 * Fixed-schema Bounded Account Living Profile (~300 tokens / ~1.2 KB max per Company).
 * Updated strictly by overwrite/merge — NEVER append-only — so it cannot bloat over years.
 */
export interface AccountLivingProfile {
  preferredLanguage: AccountPreferredLanguage | null;
  marketRegion: string | null;
  buyerType: string | null;
  communicationStyle: string | null;
  keyContacts: AccountKeyContact[];
  preferredProducts: string[];
  commercialPreferences: {
    typicalOrderSize: string | null;
    deliveryPreference: string | null;
    specialRequirements: string[];
  };
  relationshipSummary: string | null;
  updatedAt: string | null;
}

export interface AccountLivingProfilePatch {
  preferredLanguage?: string | null;
  marketRegion?: string | null;
  buyerType?: string | null;
  communicationStyle?: string | null;
  keyContacts?: Array<{ name?: string; role?: string | null; salutation?: string | null }>;
  preferredProducts?: string[];
  typicalOrderSize?: string | null;
  deliveryPreference?: string | null;
  specialRequirements?: string[];
  relationshipSummary?: string | null;
}

/**
 * Deal-scoped Core & Working Memory stored inside existing `DealIntelligenceState.openCommitmentsJson`.
 * Bounded overwrite-only slots (~250 tokens max) so AI knows the card's living goal and latest specs
 * without re-reading months of raw history or accumulating contradicting append-only numbers.
 */
export interface DealWorkingMemory {
  /** Dynamic living objective of this deal card (may pivot away from original card title). */
  dealGoal?: string | null;
  /** Single overwrite slot for latest confirmed SKU/qty/MOQ/price/payment terms. */
  currentSpecs?: string | null;
  /** Provenance tag showing source & date of last Core Memory update (e.g. "Activity + LINE · 21 ธ.ค. 2569"). */
  goalSource?: string | null;
  openCustomerQuestions: string[];
  knownDealFacts: string[];
  updatedAt: string | null;
}

const VALID_LANGUAGES = new Set<AccountPreferredLanguage>([
  'th',
  'en',
  'zh-Hans',
  'zh-Hant',
  'mixed',
]);

function cleanShortString(raw: unknown, maxLen: number): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.replace(/\s+/g, ' ').trim();
  if (!cleaned) return null;
  return cleaned.slice(0, maxLen);
}

function dedupeBoundedStrings(
  items: unknown[],
  maxItems: number,
  maxLen: number
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of items) {
    const cleaned = cleanShortString(raw, maxLen);
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
    if (out.length >= maxItems) break;
  }
  return out;
}

function normalizeLanguage(raw: unknown): AccountPreferredLanguage | null {
  if (typeof raw !== 'string') return null;
  const t = raw.trim();
  if (VALID_LANGUAGES.has(t as AccountPreferredLanguage)) {
    return t as AccountPreferredLanguage;
  }
  const lower = t.toLowerCase();
  if (lower === 'thai' || lower === 'th-th') return 'th';
  if (lower === 'english' || lower === 'en-us' || lower === 'en-gb') return 'en';
  if (lower === 'zh' || lower === 'zh-cn' || lower === 'chinese') return 'zh-Hans';
  if (lower === 'zh-tw' || lower === 'zh-hk') return 'zh-Hant';
  return null;
}

export function createEmptyAccountLivingProfile(): AccountLivingProfile {
  return {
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
}

/**
 * Enforces the hard ~300-token budget on any raw JSON read from DB or LLM output.
 */
export function sanitizeAccountLivingProfile(raw: unknown): AccountLivingProfile {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return createEmptyAccountLivingProfile();
  }
  const rec = raw as Record<string, unknown>;
  const commRaw =
    rec.commercialPreferences &&
    typeof rec.commercialPreferences === 'object' &&
    !Array.isArray(rec.commercialPreferences)
      ? (rec.commercialPreferences as Record<string, unknown>)
      : {};

  const rawContacts = Array.isArray(rec.keyContacts) ? rec.keyContacts : [];
  const seenContact = new Set<string>();
  const keyContacts: AccountKeyContact[] = [];
  for (const c of rawContacts) {
    if (!c || typeof c !== 'object') continue;
    const crec = c as Record<string, unknown>;
    const name = cleanShortString(crec.name, 50);
    if (!name) continue;
    const key = name.toLowerCase();
    if (seenContact.has(key)) continue;
    seenContact.add(key);
    keyContacts.push({
      name,
      role: cleanShortString(crec.role, 50),
      salutation: cleanShortString(crec.salutation, 20),
    });
    if (keyContacts.length >= 4) break;
  }

  return {
    preferredLanguage: normalizeLanguage(rec.preferredLanguage),
    marketRegion: cleanShortString(rec.marketRegion, 60),
    buyerType: cleanShortString(rec.buyerType, 60),
    communicationStyle: cleanShortString(rec.communicationStyle, 140),
    keyContacts,
    preferredProducts: dedupeBoundedStrings(
      Array.isArray(rec.preferredProducts) ? rec.preferredProducts : [],
      6,
      60
    ),
    commercialPreferences: {
      typicalOrderSize: cleanShortString(
        commRaw.typicalOrderSize ?? rec.typicalOrderSize,
        60
      ),
      deliveryPreference: cleanShortString(
        commRaw.deliveryPreference ?? rec.deliveryPreference,
        100
      ),
      specialRequirements: dedupeBoundedStrings(
        Array.isArray(commRaw.specialRequirements)
          ? commRaw.specialRequirements
          : Array.isArray(rec.specialRequirements)
          ? rec.specialRequirements
          : [],
        5,
        60
      ),
    },
    relationshipSummary: cleanShortString(rec.relationshipSummary, 220),
    updatedAt: cleanShortString(rec.updatedAt, 32),
  };
}

/**
 * Fixed-schema overwrite merge: incoming non-empty durable facts replace old scalar fields,
 * and arrays keep the newest deduplicated items within hard bounds.
 */
export function mergeAccountLivingProfile(
  existingRaw: unknown,
  patch: AccountLivingProfilePatch,
  nowIso: string = new Date().toISOString()
): AccountLivingProfile {
  const existing = sanitizeAccountLivingProfile(existingRaw);

  const mergedContacts = [
    ...(Array.isArray(patch.keyContacts) ? patch.keyContacts : []),
    ...existing.keyContacts,
  ];

  const mergedProducts = [
    ...(Array.isArray(patch.preferredProducts) ? patch.preferredProducts : []),
    ...existing.preferredProducts,
  ];

  const mergedSpecialReqs = [
    ...(Array.isArray(patch.specialRequirements) ? patch.specialRequirements : []),
    ...existing.commercialPreferences.specialRequirements,
  ];

  return sanitizeAccountLivingProfile({
    preferredLanguage:
      normalizeLanguage(patch.preferredLanguage) ?? existing.preferredLanguage,
    marketRegion: cleanShortString(patch.marketRegion, 60) ?? existing.marketRegion,
    buyerType: cleanShortString(patch.buyerType, 60) ?? existing.buyerType,
    communicationStyle:
      cleanShortString(patch.communicationStyle, 140) ?? existing.communicationStyle,
    keyContacts: mergedContacts,
    preferredProducts: mergedProducts,
    commercialPreferences: {
      typicalOrderSize:
        cleanShortString(patch.typicalOrderSize, 60) ??
        existing.commercialPreferences.typicalOrderSize,
      deliveryPreference:
        cleanShortString(patch.deliveryPreference, 100) ??
        existing.commercialPreferences.deliveryPreference,
      specialRequirements: mergedSpecialReqs,
    },
    relationshipSummary:
      cleanShortString(patch.relationshipSummary, 220) ?? existing.relationshipSummary,
    updatedAt: nowIso.slice(0, 10),
  });
}

export function isAccountProfilePopulated(profile: AccountLivingProfile): boolean {
  return Boolean(
    profile.preferredLanguage ||
      profile.marketRegion ||
      profile.buyerType ||
      profile.communicationStyle ||
      profile.keyContacts.length > 0 ||
      profile.preferredProducts.length > 0 ||
      profile.commercialPreferences.typicalOrderSize ||
      profile.commercialPreferences.deliveryPreference ||
      profile.commercialPreferences.specialRequirements.length > 0 ||
      profile.relationshipSummary
  );
}

/**
 * Compact ~6-line Account Core Block injected into AI Overview / Ask Anything.
 */
export function formatAccountLivingProfileForPrompt(
  profile: AccountLivingProfile
): string | null {
  if (!isAccountProfilePopulated(profile)) return null;

  const lines: string[] = [];
  const metaParts: string[] = [];
  if (profile.marketRegion) metaParts.push(`ตลาด/ประเทศ: ${profile.marketRegion}`);
  if (profile.preferredLanguage) metaParts.push(`ภาษาหลัก: ${profile.preferredLanguage}`);
  if (profile.buyerType) metaParts.push(`ประเภทลูกค้า: ${profile.buyerType}`);
  if (metaParts.length > 0) lines.push(`- ${metaParts.join(' | ')}`);

  if (profile.communicationStyle) {
    lines.push(`- สไตล์การสื่อสาร: ${profile.communicationStyle}`);
  }
  if (profile.keyContacts.length > 0) {
    lines.push(
      `- ผู้ติดต่อหลัก: ${profile.keyContacts
        .map((c) => {
          const prefix = c.salutation ? `${c.salutation} ` : '';
          return `${prefix}${c.name}${c.role ? ` (${c.role})` : ''}`;
        })
        .join(', ')}`
    );
  }
  if (profile.preferredProducts.length > 0) {
    lines.push(`- สินค้า/หมวดที่สนใจประจำ: ${profile.preferredProducts.join(', ')}`);
  }

  const commParts: string[] = [];
  if (profile.commercialPreferences.typicalOrderSize) {
    commParts.push(`ขนาดสั่งซื้อปกติ: ${profile.commercialPreferences.typicalOrderSize}`);
  }
  if (profile.commercialPreferences.deliveryPreference) {
    commParts.push(`การจัดส่ง: ${profile.commercialPreferences.deliveryPreference}`);
  }
  if (profile.commercialPreferences.specialRequirements.length > 0) {
    commParts.push(
      `เงื่อนไขพิเศษ: ${profile.commercialPreferences.specialRequirements.join(', ')}`
    );
  }
  if (commParts.length > 0) lines.push(`- รูปแบบการค้า: ${commParts.join(' | ')}`);

  if (profile.relationshipSummary) {
    lines.push(`- ภาพรวมความสัมพันธ์: ${profile.relationshipSummary}`);
  }

  return lines.join('\n');
}

/**
 * Parses `DealIntelligenceState.openCommitmentsJson` safely (supports legacy `[]` or object).
 */
export function parseDealWorkingMemory(raw: unknown): DealWorkingMemory {
  if (!raw || typeof raw !== 'object') {
    return {
      dealGoal: null,
      currentSpecs: null,
      goalSource: null,
      openCustomerQuestions: [],
      knownDealFacts: [],
      updatedAt: null,
    };
  }
  if (Array.isArray(raw)) {
    return {
      dealGoal: null,
      currentSpecs: null,
      goalSource: null,
      openCustomerQuestions: dedupeBoundedStrings(raw, 5, 140),
      knownDealFacts: [],
      updatedAt: null,
    };
  }
  const rec = raw as Record<string, unknown>;
  return {
    dealGoal: cleanShortString(rec.dealGoal, 220),
    currentSpecs: cleanShortString(rec.currentSpecs, 260),
    goalSource: cleanShortString(rec.goalSource, 80),
    openCustomerQuestions: dedupeBoundedStrings(
      Array.isArray(rec.openCustomerQuestions) ? rec.openCustomerQuestions : [],
      5,
      140
    ),
    knownDealFacts: dedupeBoundedStrings(
      Array.isArray(rec.knownDealFacts) ? rec.knownDealFacts : [],
      5,
      160
    ),
    updatedAt: cleanShortString(rec.updatedAt, 32),
  };
}

function questionMatchesResolved(question: string, resolved: string): boolean {
  const qNorm = question.toLowerCase().replace(/\s+/g, ' ').trim();
  const rNorm = resolved.toLowerCase().replace(/\s+/g, ' ').trim();
  if (!qNorm || !rNorm) return false;
  if (qNorm === rNorm || qNorm.includes(rNorm) || rNorm.includes(qNorm)) {
    return true;
  }
  const rTokens = rNorm.split(/\s+/).filter((t) => t.length >= 3);
  if (rTokens.length === 0) return false;
  const overlap = rTokens.filter((t) => qNorm.includes(t)).length;
  return overlap >= Math.min(2, rTokens.length) && overlap / rTokens.length >= 0.6;
}

/**
 * Updates Deal Core & Working Memory in bounded overwrite style:
 * - Overwrites `dealGoal` / `currentSpecs` / `goalSource` when authorized (anti-poisoning guard)
 * - Ticks off resolved questions & replaces/adds open questions (max 5)
 * - Replaces or prepends durable deal constraints (max 5 — never piles up contradicting prices)
 */
export function mergeDealWorkingMemory(
  existingRaw: unknown,
  updates: {
    dealGoal?: string | null;
    currentSpecs?: string | null;
    goalSource?: string | null;
    /** Anti-poisoning guard: false blocks overwriting dealGoal from unverified multi-deal shared chats. */
    allowGoalOverwrite?: boolean;
    replaceOpenQuestions?: string[];
    addOpenQuestions?: string[];
    resolvedQuestions?: string[];
    replaceKnownFacts?: string[];
    newDealFacts?: string[];
  },
  nowIso: string = new Date().toISOString()
): DealWorkingMemory {
  const existing = parseDealWorkingMemory(existingRaw);
  const canOverwriteGoal = updates.allowGoalOverwrite !== false;

  const incomingGoal = cleanShortString(updates.dealGoal, 220);
  const incomingSpecs = cleanShortString(updates.currentSpecs, 260);
  const incomingSource = cleanShortString(updates.goalSource, 80);

  const nextDealGoal =
    canOverwriteGoal && incomingGoal ? incomingGoal : existing.dealGoal ?? null;
  const nextCurrentSpecs =
    canOverwriteGoal && incomingSpecs ? incomingSpecs : existing.currentSpecs ?? null;
  const nextGoalSource =
    canOverwriteGoal && (incomingGoal || incomingSpecs) && incomingSource
      ? incomingSource
      : existing.goalSource ?? null;

  let nextQuestions =
    updates.replaceOpenQuestions !== undefined
      ? dedupeBoundedStrings(updates.replaceOpenQuestions, 5, 140)
      : [...existing.openCustomerQuestions];

  if (Array.isArray(updates.resolvedQuestions) && updates.resolvedQuestions.length > 0) {
    const resolvedClean = updates.resolvedQuestions
      .map((s) => cleanShortString(s, 140))
      .filter((s): s is string => Boolean(s));
    nextQuestions = nextQuestions.filter(
      (q) => !resolvedClean.some((r) => questionMatchesResolved(q, r))
    );
  }

  if (Array.isArray(updates.addOpenQuestions) && updates.addOpenQuestions.length > 0) {
    nextQuestions = dedupeBoundedStrings(
      [...nextQuestions, ...updates.addOpenQuestions],
      5,
      140
    );
  }

  const nextFacts =
    updates.replaceKnownFacts !== undefined
      ? dedupeBoundedStrings(updates.replaceKnownFacts, 5, 160)
      : dedupeBoundedStrings(
          [
            ...(Array.isArray(updates.newDealFacts) ? updates.newDealFacts : []),
            ...existing.knownDealFacts,
          ],
          5,
          160
        );

  return {
    dealGoal: nextDealGoal,
    currentSpecs: nextCurrentSpecs,
    goalSource: nextGoalSource,
    openCustomerQuestions: nextQuestions,
    knownDealFacts: nextFacts,
    updatedAt: nowIso,
  };
}

export function formatDealWorkingMemoryForPrompt(memory: DealWorkingMemory): string | null {
  const hasCore = Boolean(memory.dealGoal || memory.currentSpecs);
  if (
    !hasCore &&
    memory.openCustomerQuestions.length === 0 &&
    memory.knownDealFacts.length === 0
  ) {
    return null;
  }
  const lines: string[] = [];
  if (memory.dealGoal) {
    lines.push(
      `- เป้าหมายจริงปัจจุบันของการ์ด (Living Goal${memory.goalSource ? ` · ${memory.goalSource}` : ''}): ${memory.dealGoal}`
    );
  }
  if (memory.currentSpecs) {
    lines.push(`- สเปก/เงื่อนไขล่าสุด (Current Specs): ${memory.currentSpecs}`);
  }
  if (hasCore) {
    lines.push(
      '  (หมายเหตุ: Core Memory เป็นเข็มทิศนำทางเท่านั้น — หากข้อมูลดิบใน Activity/Quotation/แชทล่าสุดใหม่กว่าหรือขัดแย้ง ให้ยึดหลักฐานดิบเป็นหลักเสมอ)'
    );
  }
  if (memory.openCustomerQuestions.length > 0) {
    lines.push('รายการที่ลูกค้ายังรอคำตอบ (Open Customer Questions):');
    for (const q of memory.openCustomerQuestions) {
      lines.push(`- [ ] ${q}`);
    }
  }
  if (memory.knownDealFacts.length > 0) {
    lines.push('ข้อจำกัดและเงื่อนไขระยะยาวของดีลนี้:');
    for (const f of memory.knownDealFacts) {
      lines.push(`- [✓] ${f}`);
    }
  }
  return lines.join('\n');
}

/**
 * Scoped Directive Router (Context Engineering — zero unused-command prompt bloat):
 * Loads ONLY the specific rules required for the active slash command or general advisor mode.
 */
export function buildScopedAdvisorDirective(params: {
  actionType?: AiAdvisorActionType;
  slashName?: AdvisorSlashCommandName | null;
  todayBangkokIso: string;
}): string {
  const { actionType, slashName, todayBangkokIso } = params;
  const cmdLabel = slashName ? `"/${slashName}"` : actionType ? `"${actionType}"` : null;

  if (actionType === 'SEND_EXTERNAL_REPLY') {
    return `โหมดคำสั่ง ${cmdLabel} (ร่างข้อความตอบลูกค้า):
- ต้องสร้าง draftAction ด้วย actionType="SEND_EXTERNAL_REPLY" เสมอ
- ยึดแนวทางและเงื่อนไขที่ทีมขายพิมพ์ต่อท้ายเป็นหลักอันดับ 1 แล้วเกลาให้สุภาพ มืออาชีพ เป็นธรรมชาติ
- ใช้ภาษาเดียวกับลูกค้า (ไทย / อังกฤษ / จีนตัวย่อ-ตัวเต็ม ตามแชทหรือ Account Profile — เว้นแต่ทีมขายระบุภาษาอื่น)
- ใช้สเปก/จำนวนชิ้นต่อลัง/ราคาจริงจาก Catalog เท่านั้น (ห้ามแต่งตัวเลขเอง) และอ้างอิงโทนจาก Account Profile
- ใน replyText ให้เขียนสั้นๆ 1 บรรทัดว่าเตรียมร่างให้ตรวจและแก้ไขก่อนกด Approve แล้ว (หากยังมีจุดสำคัญที่ควรเช็กก่อนส่ง ใส่ใน clarifyingQuestions ได้สูงสุด 1 ข้อ)`;
  }

  if (actionType === 'LOG_ACTIVITY') {
    return `โหมดคำสั่ง ${cmdLabel} (ร่างบันทึก Activity Log):
- ต้องสร้าง draftAction ด้วย actionType="LOG_ACTIVITY" เสมอ
- ยึดเนื้อหาที่ทีมขายระบุเป็นหลัก แล้วเรียบเรียงเป็นบันทึกความคืบหน้าเชิงธุรกิจ 1-2 ประโยคที่กระชับ ชัดเจน (ระบุสินค้า/ตัวเลข/ผู้ติดต่อ/ผลลัพธ์ — ห้ามคัดลอก AI Overview มาวางดื้อๆ)
- ใน replyText เขียนสั้นๆ 1 บรรทัดว่าเตรียมร่าง Activity ให้ตรวจสอบก่อนกด Approve แล้ว`;
  }

  if (actionType === 'CREATE_TODO') {
    return `โหมดคำสั่ง ${cmdLabel} (ร่างรายการ To-Do):
- ต้องสร้าง draftAction ด้วย actionType="CREATE_TODO" เสมอ
- ยึดสิ่งที่ทีมขายสั่งเป็นหลัก เรียบเรียงเป็นงานที่ลงมือทำต่อได้ทันที 1 ข้อที่ชัดเจน พร้อมชื่อ/เบอร์โทร/รายละเอียดจำเป็น
- ใน replyText เขียนสั้นๆ 1 บรรทัดว่าเตรียมร่าง To-Do ให้ตรวจสอบก่อนกด Approve แล้ว`;
  }

  if (actionType === 'SET_DUE_DATE') {
    return `โหมดคำสั่ง ${cmdLabel} (ตั้งวันติดตามงาน Due Date):
- ต้องสร้าง draftAction ด้วย actionType="SET_DUE_DATE" เสมอ พร้อม dueDateIso (YYYY-MM-DD ในอนาคตที่มากกว่า ${todayBangkokIso}) และ dueDateReason สั้นๆ
- ใน replyText เขียนสั้นๆ 1 บรรทัดว่าเตรียมวันนัดหมายให้ตรวจสอบก่อนกด Approve แล้ว`;
  }

  // General Consultative Sales Advisor mode (Natural Language Auto-Intent — no slash commands needed)
  return `โหมดที่ปรึกษาการขายอัจฉริยะ (Natural Language Auto-Intent Sales Advisor):
- วิเคราะห์เจตนาจากประโยคภาษาธรรมชาติของทีมขายโดยไม่ต้องรอคำสั่ง "/":
  * หากทีมขายต้องการให้ตอบ/บอก/ร่างข้อความส่งลูกค้า (เช่น "บอกลูกค้าว่า...", "ตอบเค้าว่า...", "ร่างข้อความ...", "reply...") → สร้าง draftAction ด้วย actionType="SEND_EXTERNAL_REPLY" ในภาษาของลูกค้า (ไทย/อังกฤษ/จีนตามแชทหรือ Account Profile) โดยใช้สเปกจริงจาก Catalog เท่านั้น
  * หากทีมขายต้องการบันทึก/สรุปลง Activity หรือวางแชท/โน้ตดิบมาให้ช่วยเรียบเรียง → สร้าง draftAction ด้วย actionType="LOG_ACTIVITY" เป็นบันทึกธุรกิจกระชับ 1-2 ประโยค
  * หากทีมขายระบุวันนัดติดตามงาน/Due Date (หรือเตือนความจำนัดติดตาม) → สร้าง draftAction ด้วย actionType="SET_DUE_DATE" พร้อม dueDateIso (YYYY-MM-DD ที่มากกว่า ${todayBangkokIso}) และ dueDateReason
  * หากเป็นคำถามปรึกษา/เช็คข้อมูล/วิเคราะห์/อธิบาย (เช่น "อธิบาย", "รายละเอียด", "สรุปให้หน่อย", "วิเคราะห์", หรือคำถามเจาะจงจากไฮไลต์) → ส่ง draftAction = null และใช้โหมด **Adaptive Depth (ห้ามก๊อปสรุปสั้นๆ จาก AI Overview มาพูดวนซ้ำเด็ดขาด!)**:
    1. เรียก JIT tools (get_quotation_details, get_activity_details, search_deal_messages, search_account_gmail, search_product_catalog) เพื่อดึงข้อมูลต้นฉบับจริงที่ลึกกว่า AI Overview เสมอเมื่อมีหลักฐานให้อ่านเพิ่ม
    2. จัดโครงสร้างคำตอบให้อ่านง่ายชัดเจน:
       - ใช้หัวข้อ \`###\` แบ่งประเด็น (เช่น สถานการณ์และลำดับเหตุการณ์จริงพร้อมวันที่/ผู้ส่ง, รายละเอียดสินค้า/จำนวน/ราคา/เงื่อนไข, จุดค้างคาหรือความเสี่ยง, แนวทางเดินดีลต่อ)
       - ใช้ **ตาราง Markdown (\`| คอลัมน์ | ... |\`)** ทุกครั้งที่ต้องแจกแจงหลาย SKU, เปรียบเทียบราคา/สูตร, เงื่อนไขสัญญา, หรือไทม์ไลน์หลายวัน
    3. ใส่ \`followUpSuggestions\` 2–3 ข้อสั้นๆ ที่แตะแล้วถามเจาะลึกหรือสั่งงานต่อได้จริงทันที (อิงข้อมูลการ์ดนี้เท่านั้น เช่น ถามรายละเอียดใบเสนอราคา, เช็กประวัติซื้อเก่า, หรือร่างข้อความติดตาม)
- ตรวจดูรายการ "[ ] Open Customer Questions" ที่ยังค้างอยู่เทียบกับสิ่งที่ทีมขายเพิ่งบอก:
  * ถ้ายังมีจุดตัดสินใจสำคัญที่ขาดก่อนตอบลูกค้าได้ → ใส่คำถามสั้นๆ 1-2 ข้อใน clarifyingQuestions
  * ห้ามถามซ้ำสิ่งที่มีคำตอบอยู่แล้วใน "[✓]" หรือแชท/Catalog/ประวัติ และส่ง clarifyingQuestions: [] ทันทีหากข้อมูลครบแล้วหรือเป็นคำถามเช็กข้อมูลธรรมดา
- หากทีมขายให้ข้อเท็จจริงใหม่หรือตอบคำถามที่ค้างอยู่ → อัปเดต memoryUpdates (resolvedQuestions / newDealFacts / accountProfilePatch เฉพาะข้อมูลระยะยาวที่ยืนยันแล้ว — ห้ามใส่เรื่องชั่วคราวหรือเดาเพศ/อายุ)`;
}
