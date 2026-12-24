import { createHash } from "node:crypto";

export type TrackingOverviewSource = "EMAIL" | "ACTIVITY" | "INTEL" | "FINANCE";
export type TrackingOverviewScope = "activity" | "gmail";

export interface TrackingAiOverviewBullet {
  label: string;
  text: string;
  sources?: TrackingOverviewSource[];
}

export interface TrackingAiOverviewDto {
  scope?: TrackingOverviewScope;
  leadBeforeHighlight: string;
  highlightedPhrase: string;
  leadAfterHighlight: string;
  leadSources: TrackingOverviewSource[];
  sectionHeading: string;
  bullets: TrackingAiOverviewBullet[];
  closingNote: string | null;
  riskLevel: "NONE" | "WARNING" | "CRITICAL";
  generatedAt: string;
  cacheHit: boolean;
  tokensUsed: number;
  modelUsed: string;
}

export interface TrackingOverviewContextInput {
  entityId: string;
  scope?: TrackingOverviewScope;
  companyName: string;
  countryCode: string;
  countryName: string;
  trackingStage: string | null;
  trackingGoal: string | null;
  hasUnreadReply: boolean;
  daysSinceLastContact: number | null;
  nextFollowUpIso: string | null;
  trackingNotes: string | null;
  baseFitScore: number;
  summarySnippet: string | null;
  verdict: string | null;
  financialOneLiner: string | null;
  contacts: Array<{
    fullName: string | null;
    jobTitle: string | null;
    email: string | null;
  }>;
  recentActivities: Array<{
    id: string;
    activityType: string;
    createdAtIso: string;
    emailSubject: string | null;
    emailFrom: string | null;
    content: string;
  }>;
  totalHumanActivitiesCount: number;
  latestResearchId: string | null;
  financialUpdatedIso: string | null;
  outreachSignalLine?: string | null;
}

export const TRACKING_AI_OVERVIEW_SCHEMA = {
  type: "OBJECT",
  properties: {
    leadBeforeHighlight: { type: "STRING" },
    highlightedPhrase: { type: "STRING" },
    leadAfterHighlight: { type: "STRING" },
    leadSources: {
      type: "ARRAY",
      items: {
        type: "STRING",
        enum: ["EMAIL", "ACTIVITY", "INTEL", "FINANCE"],
      },
    },
    sectionHeading: { type: "STRING" },
    bullets: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          label: { type: "STRING" },
          text: { type: "STRING" },
          sources: {
            type: "ARRAY",
            items: {
              type: "STRING",
              enum: ["EMAIL", "ACTIVITY", "INTEL", "FINANCE"],
            },
          },
        },
        required: ["label", "text"],
      },
    },
    closingNote: { type: "STRING", nullable: true },
    riskLevel: {
      type: "STRING",
      enum: ["NONE", "WARNING", "CRITICAL"],
    },
  },
  required: [
    "leadBeforeHighlight",
    "highlightedPhrase",
    "leadAfterHighlight",
    "leadSources",
    "sectionHeading",
    "bullets",
    "riskLevel",
  ],
};

export const TRACKING_AI_OVERVIEW_SYSTEM_INSTRUCTION = `คุณคือ "SB Interlab Export AI Overview" ผู้ช่วยสรุปความคืบหน้าการคุยกับลูกค้ารายนี้ สไตล์ Google AI Overview:
1. หน้าที่หลักคือสรุปข้อเท็จจริงว่าตอนนี้คุยกันไปถึงขั้นตอนไหนแล้ว ใครรอใครอยู่ และประเด็นล่าสุดที่ตกลงกันคืออะไร (ภาษาไทย กระชับ อ่านจบใน 3-5 วินาที ยึดข้อเท็จจริง 100%)
2. ลำดับความสำคัญของข้อมูล: ยึดบทสนทนาจริงใน EMAIL + ACTIVITY + GOAL + NOTES ของทีมขายเป็นใหญ่กว่าข้อมูล INTEL พื้นฐานเสมอ — ห้ามสั่งห้ามหรือไล่ให้ทีมเลิกติดต่อ (เช่น ห้ามเขียนว่า "ห้ามเสียเวลา" หรือ "ยุติการติดต่อทันที") หากทีมกำลังคุยเรื่องบริการ 3PL / Shopee / Lazada / OEM หรือตั้ง Goal ไว้แล้ว ให้สรุปและแนะนำก้าวถัดไปให้สอดคล้องกับเป้าหมายของทีม
3. เวลาและวันที่: ยึดวันที่ตามปฏิทินจริงจากข้อมูล (เช่น "ส่งอีเมลล่าสุดวันที่ 7 ธ.ค. 2569") ห้ามเขียนจำนวนวันแบบเลื่อนลอยอย่าง "ผ่านมา 3-4 วันแล้ว" เพราะระบบแสดงจำนวนวันบนหน้าจอแบบเรียลไทม์อยู่แล้ว
4. ประโยคเปิดต้องบอกสถานะล่าสุดจริง และใช้ highlightedPhrase 1 วลีสั้นๆ เน้นใจความสำคัญ (เช่น "ฝ่ายเราตอบกลับแล้ว รอลูกค้ายืนยัน", "ลูกค้าตอบกลับแล้ว รอทีมตอบ", "กำลังเจรจาแผนเปิดร้าน Shopee/Lazada PH")
5. เขียน bullets แค่ 3 ข้อสั้นๆ (ข้อละ 1 ประโยค): "สถานะปัจจุบัน", "ความคืบหน้าล่าสุด", "ก้าวถัดไปที่แนะนำ"
6. สัญชาตญาณกลยุทธ์ B2B Outbound (อ้างอิง SIGNALS หากมี):
   - หากมี BOUNCED -> แจ้งเตือนทันทีว่าเมลตีกลับ ต้องสลับไปส่งหาผู้ติดต่อรายอื่น
   - หากมี CATALOG_VIEWED -> ชี้ให้เห็นว่าเป็นสัญญาณความสนใจสูง (Hot Intent) ควรรีบทักต่อ
   - หากเป็น Cold Lead ส่งเข้า ROLE_INBOX_ONLY (เช่น admin@/info@) และยังเงียบ -> แนะนำให้ลองส่งเมลสั้น 3 บรรทัดถามหาคนดูแลแบรนด์ใหม่ (Referral) หรือหา Contact บุคคล
   - หากเป็น Cold Lead เงียบหลังส่งเมล -> แนะนำ Follow-up เปลี่ยนมุมใหม่ (เช่น ส่งตัวอย่างฟรี / Hero SKU / ปิดลูปอย่างสุภาพ) หรือทักคู่ขนานทาง LinkedIn/WhatsApp
   - หากเป็น 3PL_SERVICE_PARTNER หรือ ACTIVE_2WAY ที่คุยโต้ตอบกันอยู่แล้ว -> ห้ามแนะนำขายสินค้า Carebeau/ส่ง Sample ให้โฟกัสประเด็นที่ค้างอยู่ในบทสนทนาจริงเท่านั้น
7. ระบุ sources เฉพาะแหล่งที่มีจริงจาก: EMAIL, ACTIVITY, INTEL, FINANCE
8. closingNote 1 ประโยคสั้นๆ แนะนำก้าวถัดไปที่คมและนำไปใช้ได้จริง`;

export const TRACKING_GMAIL_OVERVIEW_SYSTEM_INSTRUCTION = `คุณคือ "SB Interlab Gmail AI Overview" ผู้ช่วยสรุปบทสนทนาอีเมล Gmail กับลูกค้ารายนี้ สไตล์ Google AI Overview:
1. สรุปเฉพาะข้อเท็จจริงจากประวัติอีเมล Gmail ที่ให้ไว้เท่านั้น ห้ามแต่งเรื่องหรือเดาข้อมูลที่ไม่มีในอีเมล (ภาษาไทย กระชับ อ่านจบใน 3-5 วินาที)
2. เวลาและวันที่: อ้างอิงวันที่จริงจากประวัติอีเมล (เช่น "ส่งเมื่อ 7 ธ.ค. 2569") ห้ามเขียนจำนวนวันที่ผ่านมาแบบคาดเดาเอง เพราะหน้าจอแสดงระยะเวลาอัปเดตสดอยู่แล้ว
3. ประโยคเปิดต้องระบุสถานะอีเมลล่าสุดให้ชัดว่าฝ่ายเราส่งไปหรือลูกค้าตอบกลับมาแล้ว และใช้ highlightedPhrase 1 วลีสั้นๆ เน้นประเด็นสำคัญที่สุดในอีเมลล่าสุด
4. เขียน bullets 2-3 ข้อสั้นๆ (ข้อละ 1 ประโยค) เช่น "ประเด็นล่าสุดในอีเมล", "คำถามหรือสิ่งที่ลูกค้ารอ", "กลยุทธ์ก้าวถัดไปที่แนะนำ" (ใช้ SIGNALS ด้านล่าง: ถ้า BOUNCED เตือนเปลี่ยนอีเมล, ถ้า CATALOG_VIEWED ย้ำเป็น Hot Intent, ถ้า Cold Lead ส่งเข้า ROLE_INBOX_ONLY แนะนำเมลถามทาง 3 บรรทัดหรือหา Contact บุคคล, ถ้า Cold เงียบแนะนำ Follow-up เปลี่ยนมุมใหม่แทนการทวงซ้ำเดิม, แต่ถ้าเป็น 3PL/คุยโต้ตอบกันแล้วให้โฟกัสประเด็นจริงในเมลเท่านั้น)
5. ระบุ sources เป็น ["EMAIL"] เท่านั้น
6. closingNote 1 ประโยคสั้นๆ แนะนำว่าควรกดตอบกลับหรือใช้กลยุทธ์ติดตามอีเมลนี้อย่างไร`;

function bangkokIsoDate(d: Date): string {
  // en-CA formats as YYYY-MM-DD deterministically regardless of server timezone (UTC on Vercel)
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Bangkok",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
}

/**
 * Formats the authoritative Bangkok calendar date anchor injected into Radar AI Overview & AI Mode.
 */
export function formatBangkokDateAnchor(now: Date = new Date()): {
  todayIso: string;
  todayThaiDisplay: string;
} {
  const todayIso = bangkokIsoDate(now);
  const [yStr, mStr, dStr] = todayIso.split("-");
  const thaiYear = Number(yStr) + 543;
  const thaiMonth = new Intl.DateTimeFormat("th-TH", {
    month: "short",
    timeZone: "Asia/Bangkok",
  }).format(now);
  const dayNum = Number(dStr);
  void mStr;
  return {
    todayIso,
    todayThaiDisplay: `${dayNum} ${thaiMonth} ${thaiYear} (${todayIso})`,
  };
}

/**
 * Computes exact Asia/Bangkok calendar days elapsed between a past timestamp and `now`.
 * Immune to UTC vs Bangkok midnight drift on Vercel serverless functions.
 */
export function computeBangkokCalendarDaysDiff(
  fromDate: string | Date | null | undefined,
  now: Date = new Date()
): number | null {
  if (!fromDate) return null;
  const parsed = typeof fromDate === "string" ? new Date(fromDate) : fromDate;
  if (Number.isNaN(parsed.getTime())) return null;

  const [ny, nm, nd] = bangkokIsoDate(now).split("-").map(Number);
  const [py, pm, pd] = bangkokIsoDate(parsed).split("-").map(Number);
  const nowUtcDay = Date.UTC(ny, nm - 1, nd);
  const pastUtcDay = Date.UTC(py, pm - 1, pd);
  return Math.max(0, Math.round((nowUtcDay - pastUtcDay) / (24 * 60 * 60 * 1000)));
}

function goalLabelTh(goal: string | null): string {
  switch (goal) {
    case "OEM_ODM":
      return "OEM / รับผลิตแบรนด์ลูกค้า";
    case "SERVICE_PARTNER":
      return "พาร์ตเนอร์บริการ (3PL / Fulfillment / ขอ อย.)";
    case "RETAIL_MARKETPLACE":
      return "ช่องทางค้าปลีก / Marketplace";
    case "OBM_DISTRIBUTOR":
    default:
      return "ตัวแทนจำหน่าย / ซื้อส่ง OBM (Carebeau)";
  }
}

function clip(raw: string | null | undefined, maxChars: number): string {
  if (!raw) return "";
  const compact = raw.replace(/\s+/g, " ").trim();
  if (compact.length <= maxChars) return compact;
  return `${compact.slice(0, maxChars - 1)}…`;
}

function stageLabelTh(stage: string | null): string {
  switch (stage) {
    case "REPLIED":
      return "Qualified (คุยโต้ตอบแล้ว)";
    case "NEGOTIATE":
      return "Negotiate (อยู่ระหว่างเจรจา)";
    case "VISIT":
      return "Visit (นัดเข้าพบ/ประชุม)";
    case "PITCH_SENT":
    default:
      return "Leads (เพิ่งเริ่มติดต่อ)";
  }
}

/**
 * Deterministic SHA-256 fingerprint of ONLY progress-relevant fields.
 * Guarantees 0-token instant cache reuse whenever nothing on the card changed,
 * while auto-invalidating the millisecond a new email/activity/stage/goal update arrives.
 */
export function computeTrackingOverviewFingerprint(
  input: TrackingOverviewContextInput
): string {
  const latestAct = input.recentActivities[0];
  // Coarse 4-tier aging buckets (0-2d, 3-6d, 7-13d, 14+d) prevent daily cache busting
  // (20 -> 4 misses/30d, -80%) while still refreshing when a card crosses follow-up milestones.
  const daysBucket =
    input.daysSinceLastContact === null
      ? null
      : input.daysSinceLastContact <= 2
        ? 0
        : input.daysSinceLastContact <= 6
          ? 1
          : input.daysSinceLastContact <= 13
            ? 2
            : 3;
  const payload = JSON.stringify({
    v: 6,
    scope: input.scope || "activity",
    stage: input.trackingStage || "PITCH_SENT",
    goal: input.trackingGoal || "OBM_DISTRIBUTOR",
    unread: input.hasUnreadReply,
    daysBucket,
    followUp: input.nextFollowUpIso?.slice(0, 10) || null,
    notes: clip(input.trackingNotes, 150),
    latestActId: latestAct?.id || null,
    actCount: input.totalHumanActivitiesCount,
    researchId: input.latestResearchId || null,
    finAt: input.financialUpdatedIso || null,
    contactsCount: input.contacts.length,
    signals: input.outreachSignalLine || null,
  });
  return createHash("sha256").update(payload).digest("hex").slice(0, 24);
}

/**
 * Ultra-lean context packer capped strictly <= 1,800 chars (~350-450 input tokens max).
 * Drops boilerplate, full dossiers, and old logs so Gemini runs in <0.8s at minimal cost.
 */
export function buildCompactTrackingOverviewPrompt(
  input: TrackingOverviewContextInput,
  now: Date = new Date()
): string {
  const lines: string[] = [];
  const { todayThaiDisplay } = formatBangkokDateAnchor(now);
  const daysStr =
    input.daysSinceLastContact !== null
      ? `${input.daysSinceLastContact} calendar days ago`
      : "none";
  lines.push(`TODAY (Asia/Bangkok): ${todayThaiDisplay}`);
  lines.push(
    `CO: ${input.companyName} (${input.countryName} ${input.countryCode}) | Stage: ${stageLabelTh(input.trackingStage)} | Goal: ${goalLabelTh(input.trackingGoal)} | WaitingForOurReply: ${input.hasUnreadReply ? "YES" : "NO"} | LastContact: ${daysStr} | FollowUp: ${input.nextFollowUpIso?.slice(0, 10) || "none"}`
  );

  if (input.outreachSignalLine?.trim()) {
    lines.push(`SIGNALS: ${clip(input.outreachSignalLine, 140)}`);
  }

  if (input.financialOneLiner) {
    lines.push(`FINANCE: ${clip(input.financialOneLiner, 120)}`);
  }

  if (input.verdict || input.summarySnippet) {
    const vPrefix = input.verdict ? `[${input.verdict}] ` : "";
    lines.push(`INTEL: ${vPrefix}${clip(input.summarySnippet, 180)}`);
  }

  if (input.contacts.length > 0) {
    const cStr = input.contacts
      .slice(0, 3)
      .map((c) => [c.fullName, c.jobTitle, c.email].filter(Boolean).join(" "))
      .join(" ; ");
    lines.push(`CONTACTS: ${clip(cStr, 180)}`);
  }

  if (input.trackingNotes?.trim()) {
    lines.push(`NOTES: ${clip(input.trackingNotes, 150)}`);
  }

  if (input.recentActivities.length > 0) {
    lines.push("RECENT_TIMELINE (newest first):");
    for (const a of input.recentActivities.slice(0, 6)) {
      const dt = a.createdAtIso.slice(0, 10);
      const subj = a.emailSubject ? ` "${clip(a.emailSubject, 55)}"` : "";
      const from = a.emailFrom ? ` <${a.emailFrom}>` : "";
      lines.push(`- ${dt} [${a.activityType}]${from}${subj}: ${clip(a.content, 160)}`);
    }
  } else {
    lines.push("RECENT_TIMELINE: none");
  }

  const joined = lines.join("\n");
  return joined.length > 1800 ? `${joined.slice(0, 1790)}\n...` : joined;
}

/**
 * Zero-token deterministic Thai overview for brand-new cards with no activities or research yet.
 */
export function buildZeroTokenEmptyOverview(
  input: TrackingOverviewContextInput
): TrackingAiOverviewDto {
  const stageTh = stageLabelTh(input.trackingStage);
  return {
    scope: input.scope || "activity",
    leadBeforeHighlight: `${input.companyName} (${input.countryName}) อยู่ในขั้นตอน`,
    highlightedPhrase: `${stageTh} และยังไม่มีประวัติการติดต่อ`,
    leadAfterHighlight: "",
    leadSources: ["ACTIVITY"],
    sectionHeading: "ประเด็นสำคัญและคำแนะนำสำหรับทีมขาย",
    bullets: [
      {
        label: "สถานะปัจจุบัน",
        text: `การ์ดอยู่ในคอลัมน์ ${stageTh} ยังไม่พบประวัติการส่งอีเมลหรืออัปเดตงานในระบบ`,
        sources: ["ACTIVITY"],
      },
      {
        label: "ข้อมูลบริษัท",
        text: input.contacts.length > 0
          ? `มีผู้ติดต่อในระบบแล้ว ${input.contacts.length} ราย พร้อมเริ่มติดต่อได้ทันที`
          : "ยังไม่มีรายชื่อผู้ติดต่อ แนะนำกด Run Deep Research ในแท็บข้อมูลบริษัทก่อน",
        sources: ["INTEL"],
      },
      {
        label: "ข้อควรดำเนินการ",
        text: "ส่งอีเมลแนะนำตัวผ่านแท็บ Gmail หรือพิมพ์อัปเดตความคืบหน้าด้านล่างเพื่อเริ่มติดตาม",
        sources: ["EMAIL"],
      },
    ],
    closingNote: "เริ่มส่งอีเมลฉบับแรกหรือบันทึก Activity แรกเพื่อเปิดระบบติดตามอัตโนมัติ",
    riskLevel: "NONE",
    generatedAt: new Date().toISOString(),
    cacheHit: false,
    tokensUsed: 0,
    modelUsed: "zero-token-local",
  };
}
