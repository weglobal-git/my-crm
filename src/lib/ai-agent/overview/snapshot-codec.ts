import type {
  AiOverviewScope,
  AiOverviewSourceKind,
  DealAiOverviewDTO,
} from '../types';
import {
  parseActivitySyncStoredState,
  type ActivitySyncStoredState,
} from '../activity-sync-core';

export const VALID_SOURCES = new Set<AiOverviewSourceKind>([
  'LINE',
  'WHATSAPP',
  'EMAIL',
  'ACTIVITY',
  'QUOTATION',
  'CATALOG',
]);

export const ALL_OVERVIEW_SCOPES = [
  'activity',
  'gmail',
  'whatsapp',
  'line',
  'all',
] as const;

export const ALLOWED_SOURCES_BY_SCOPE: Record<
  AiOverviewScope,
  ReadonlySet<AiOverviewSourceKind>
> = {
  activity: new Set<AiOverviewSourceKind>(['ACTIVITY', 'QUOTATION', 'CATALOG']),
  gmail: new Set<AiOverviewSourceKind>(['EMAIL', 'CATALOG']),
  whatsapp: new Set<AiOverviewSourceKind>(['WHATSAPP', 'CATALOG']),
  line: new Set<AiOverviewSourceKind>(['LINE', 'CATALOG']),
  all: VALID_SOURCES,
};

export const SCOPED_OVERVIEW_CACHE_VERSION = 4;

export const AI_OVERVIEW_SCHEMA = {
  type: 'object',
  properties: {
    leadBeforeHighlight: {
      type: 'string',
      description:
        'ข้อความเกริ่นสั้นๆ ก่อนช่วงไฮไลต์ เช่น "ดีลนี้ลูกค้า" หรือ "ลูกค้ากำลังรอ" (ภาษาไทยกระชับ 3-8 คำ)',
    },
    highlightedPhrase: {
      type: 'string',
      description:
        'ประโยคหัวใจสำคัญที่สุด 1 วลีสั้นๆ ที่จะเน้นสีฟ้าเข้มแบบ Google AI Overview (เช่น "ยืนยันคำสั่งซื้อและขอใบเสนอราคาใหม่", "รอคำตอบเรื่องจำนวนขวดต่อลังและสต็อก")',
    },
    leadAfterHighlight: {
      type: 'string',
      description: 'ข้อความต่อท้ายสั้นๆ เพื่อปิดประโยคนำให้สมบูรณ์ 1 ประโยค',
    },
    leadSources: {
      type: 'array',
      items: {
        type: 'string',
        enum: ['LINE', 'WHATSAPP', 'EMAIL', 'ACTIVITY', 'QUOTATION', 'CATALOG'],
      },
    },
    sectionHeading: {
      type: 'string',
      description:
        'หัวข้อย่อยสั้นๆ เหมือน Google AI Overview เช่น "ประเด็นสำคัญและแนวทางถัดไป:" หรือ "ข้อมูลสินค้าและสิ่งที่ต้องตรวจสอบ:"',
    },
    bullets: {
      type: 'array',
      description: 'รายการสรุปสั้นๆ 2-4 ข้อที่สแกนอ่านจบใน 5 วินาที',
      items: {
        type: 'object',
        properties: {
          label: {
            type: 'string',
            description:
              'คำขึ้นต้นตัวหนา 2-5 คำ เช่น "สินค้าที่ตรงแค็ตตาล็อก", "คำถามค้างจากลูกค้า", "คำแนะนำจาก Advisor"',
          },
          text: {
            type: 'string',
            description:
              'รายละเอียด 1-2 ประโยคที่อิงข้อเท็จจริงจากแชท/Activity/ใบเสนอราคา/แค็ตตาล็อกเท่านั้น',
          },
          sources: {
            type: 'array',
            items: {
              type: 'string',
              enum: ['LINE', 'WHATSAPP', 'EMAIL', 'ACTIVITY', 'QUOTATION', 'CATALOG'],
            },
          },
        },
        required: ['label', 'text'],
      },
    },
    closingNote: {
      type: 'string',
      nullable: true,
      description:
        'ประโยคสรุปปิดท้ายสั้นๆ 1 บรรทัด เช่น แนวทางถัดไปที่ Sales Advisor แนะนำ (ถ้าไม่จำเป็นส่ง null)',
    },
    unknownProducts: {
      type: 'array',
      description:
        'รายชื่อคำเรียกสินค้าที่ลูกค้าเอ่ยถึงในแชท/บริบท แต่ยังไม่พบในพจนานุกรม AI Quick Quote หรือแค็ตตาล็อกสินค้าที่ให้มา (สูงสุด 2 รายการ — ถ้าพบสินค้าในแค็ตตาล็อกแล้วหรือไม่มีสินค้าที่สงสัยให้ส่ง [])',
      items: {
        type: 'object',
        properties: {
          rawPhrase: { type: 'string' },
          contextNote: { type: 'string', nullable: true },
        },
        required: ['rawPhrase'],
      },
    },
    openCustomerQuestions: {
      type: 'array',
      description:
        'รายการสั้นๆ 0-4 ข้อ ของสิ่งที่ลูกค้ากำลังรอคำตอบหรือข้อมูลสำคัญที่ยังขาดอยู่ในการ์ดนี้ — ส่ง [] หากไม่มีคำถามค้าง',
      items: { type: 'string' },
    },
    dealGoal: {
      type: 'string',
      nullable: true,
      description:
        'เป้าหมายจริง ณ ปัจจุบันของการ์ดนี้ 1-2 บรรทัด (ไม่ยึดติดชื่อการ์ดถ้าบริบทเปลี่ยนไปแล้ว เช่น "เดิม: สอบถาม packaging → ปัจจุบัน: ผลิต OEM ครีมรักแร้ 88 รอโอนมัดจำ 50%") — หากมี siblingOpenDeals ห้ามนำเรื่องของดีลอื่นมาใส่',
    },
    currentSpecs: {
      type: 'string',
      nullable: true,
      description:
        'สเปก/ตัวเลข/เงื่อนไขหลักล่าสุดของการ์ดนี้ 1 บรรทัดแบบเขียนทับของเก่า (เช่น "ครีมรักแร้ 88 · 10,008 ชิ้น (139 ลัง) · กระปุกส้ม 30ml · 36.6 บ./ชิ้น · 50/50") ส่ง null หากยังไม่ระบุ',
    },
    riskLevel: {
      type: 'string',
      enum: ['NONE', 'WARNING', 'CRITICAL'],
    },
  },
  required: [
    'leadBeforeHighlight',
    'highlightedPhrase',
    'leadAfterHighlight',
    'leadSources',
    'sectionHeading',
    'bullets',
    'unknownProducts',
    'openCustomerQuestions',
    'riskLevel',
  ],
};

export interface OverviewLlmResponse {
  leadBeforeHighlight: string;
  highlightedPhrase: string;
  leadAfterHighlight: string;
  leadSources: string[];
  sectionHeading: string;
  bullets: Array<{ label: string; text: string; sources?: string[] }>;
  closingNote?: string | null;
  unknownProducts?: Array<{ rawPhrase: string; contextNote?: string | null }>;
  openCustomerQuestions?: string[];
  dealGoal?: string | null;
  currentSpecs?: string | null;
  riskLevel: 'NONE' | 'WARNING' | 'CRITICAL';
}

export interface CachedOverviewSnapshot {
  aiOverview: DealAiOverviewDTO | null;
  scopedOverviews: Partial<Record<AiOverviewScope, DealAiOverviewDTO>>;
  scopedOverviewVersions: Partial<Record<AiOverviewScope, number>>;
  scopedFingerprints: Partial<Record<AiOverviewScope, string>>;
  dismissedUnknownPhrases: string[];
  activitySyncState: ActivitySyncStoredState;
}

export function parseJsonObject(val: unknown): Record<string, unknown> {
  if (val && typeof val === 'object' && !Array.isArray(val)) {
    return val as Record<string, unknown>;
  }
  return {};
}

export function sanitizeSources(
  raw: unknown,
  allowedScopeSources?: ReadonlySet<AiOverviewSourceKind>
): AiOverviewSourceKind[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<AiOverviewSourceKind>();
  const out: AiOverviewSourceKind[] = [];
  for (const s of raw) {
    const up = typeof s === 'string' ? (s.trim().toUpperCase() as AiOverviewSourceKind) : null;
    if (
      up &&
      VALID_SOURCES.has(up) &&
      (!allowedScopeSources || allowedScopeSources.has(up)) &&
      !seen.has(up)
    ) {
      seen.add(up);
      out.push(up);
    }
  }
  return out.slice(0, 4);
}

export function parseCachedSnapshot(raw: unknown): CachedOverviewSnapshot {
  const obj = parseJsonObject(raw);
  const dismissedUnknownPhrases = Array.isArray(obj.dismissedUnknownPhrases)
    ? obj.dismissedUnknownPhrases.filter(
        (s): s is string => typeof s === 'string' && s.trim().length > 0
      )
    : [];

  const isValidOverview = (val: unknown): val is DealAiOverviewDTO => {
    if (!val || typeof val !== 'object' || Array.isArray(val)) return false;
    const rec = val as Record<string, unknown>;
    return typeof rec.highlightedPhrase === 'string' || typeof rec.leadBeforeHighlight === 'string';
  };

  const legacyOverview = isValidOverview(obj.aiOverview) ? obj.aiOverview : null;
  const scopedOverviews: Partial<Record<AiOverviewScope, DealAiOverviewDTO>> = {};
  const scopedOverviewVersions: Partial<Record<AiOverviewScope, number>> = {};
  const scopedFingerprints: Partial<Record<AiOverviewScope, string>> = {};
  const rawScoped = parseJsonObject(obj.scopedOverviews);
  const rawVersions = parseJsonObject(obj.scopedOverviewVersions);
  const rawFingerprints = parseJsonObject(obj.scopedFingerprints);

  for (const key of ALL_OVERVIEW_SCOPES) {
    if (isValidOverview(rawScoped[key])) {
      scopedOverviews[key] = rawScoped[key];
    }
    const ver = rawVersions[key];
    if (typeof ver === 'number' && Number.isFinite(ver)) {
      scopedOverviewVersions[key] = ver;
    }
    const fp = rawFingerprints[key];
    if (typeof fp === 'string' && fp.trim()) {
      scopedFingerprints[key] = fp;
    }
  }

  if (!scopedOverviews.activity && legacyOverview) {
    scopedOverviews.activity = legacyOverview;
  }

  return {
    aiOverview: scopedOverviews.activity ?? legacyOverview,
    scopedOverviews,
    scopedOverviewVersions,
    scopedFingerprints,
    dismissedUnknownPhrases,
    activitySyncState: parseActivitySyncStoredState(obj.activitySyncState),
  };
}

export function parseRawExamples(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((v): v is string => typeof v === 'string' && v.trim().length > 0).slice(0, 6);
}

export function buildZeroTokenEmptyOverview(
  dealTopicLabel: string,
  targetScope: AiOverviewScope
): DealAiOverviewDTO {
  const emptyLabel =
    targetScope === 'all'
      ? 'ยังไม่มีความเคลื่อนไหวในทุกช่องทางของการ์ดนี้'
      : targetScope === 'activity'
      ? 'ยังไม่มีบันทึก Activity ในการ์ดนี้'
      : targetScope === 'gmail'
      ? 'ยังไม่มีประวัติอีเมล Gmail กับลูกค้ารายนี้'
      : targetScope === 'whatsapp'
      ? 'ยังไม่มีข้อความแชทใน WhatsApp'
      : 'ยังไม่มีข้อความในกลุ่ม LINE';

  return {
    scope: targetScope,
    leadBeforeHighlight: `${dealTopicLabel}:`,
    highlightedPhrase: emptyLabel,
    leadAfterHighlight: '',
    leadSources: [
      targetScope === 'gmail'
        ? 'EMAIL'
        : targetScope === 'whatsapp'
        ? 'WHATSAPP'
        : targetScope === 'line'
        ? 'LINE'
        : 'ACTIVITY',
    ],
    sectionHeading:
      targetScope === 'all'
        ? 'ภาพรวมทุกช่องทาง'
        : targetScope === 'activity'
        ? 'สถานะแท็บ Activity'
        : 'สถานะช่องทางนี้',
    bullets: [],
    closingNote:
      targetScope === 'all'
        ? 'เมื่อมีบันทึก Activity, ใบเสนอราคา, หรือแชท/อีเมลจากลูกค้า AI จะสรุปภาพรวมข้ามทุกช่องทางให้ในการ์ดนี้'
        : targetScope === 'activity'
        ? 'ยังไม่มีการอัปเดตความคืบหน้าหรือใบเสนอราคาในแท็บนี้ เมื่อทีมขายบันทึก Activity แล้ว AI Overview จะสรุปให้เฉพาะข้อมูลจริงในการ์ดนี้'
        : targetScope === 'gmail'
        ? 'เมื่อมีอีเมลโต้ตอบเข้ามากับลูกค้า AI Overview จะสรุปประเด็นและคำถามค้างให้อัตโนมัติ'
        : 'เมื่อมีข้อความใหม่เข้ามาในช่องทางนี้ AI Overview จะสรุปให้เฉพาะช่องทางนี้โดยไม่ปนกับแท็บอื่น',
    unknownProducts: [],
    sourcePreviews: [],
    riskLevel: 'NONE',
    generatedAt: new Date().toISOString(),
    hasInteractiveChat: false,
    activeInteractiveChannel: null,
  };
}

/**
 * Extracts a concise 1-line summary from cached DealIntelligenceState (0 Gemini tokens)
 * prioritizing holistic `all` -> `activity` -> newest scoped overview -> `summaryText`.
 */
export function extractCachedOverviewHeadline(
  rawSnapshot: unknown,
  fallbackSummaryText?: string | null
): {
  headline: string | null;
  closingNote: string | null;
  generatedAt: string | null;
  scope: AiOverviewScope | null;
} {
  const cached = parseCachedSnapshot(rawSnapshot);
  const preferred =
    cached.scopedOverviews.all ??
    cached.scopedOverviews.activity ??
    cached.scopedOverviews.gmail ??
    cached.scopedOverviews.whatsapp ??
    cached.scopedOverviews.line ??
    cached.aiOverview;

  if (preferred) {
    const joined = [
      preferred.leadBeforeHighlight,
      preferred.highlightedPhrase,
      preferred.leadAfterHighlight,
    ]
      .filter(Boolean)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (joined) {
      return {
        headline: joined.slice(0, 220),
        closingNote: preferred.closingNote?.trim().slice(0, 180) || null,
        generatedAt: preferred.generatedAt || null,
        scope: preferred.scope ?? null,
      };
    }
  }

  const fb = fallbackSummaryText?.replace(/\s+/g, ' ').trim();
  return {
    headline: fb ? fb.slice(0, 220) : null,
    closingNote: null,
    generatedAt: null,
    scope: null,
  };
}
