"use server";

import prisma from "@/lib/prisma";
import { requireOpportunityAccess, notifyPrivatePipelineUpdate } from "@/lib/pipeline-security";
import { requireAnyMenuPermission } from "@/lib/access/menu-guard";
import { aiGateway } from "@/lib/ai/gateway";
import { GoogleGeminiAdapter } from "@/lib/ai/adapters/gemini";
import {
  buildDealIntelligenceContext,
  formatDealContextForPrompt,
} from "@/lib/ai-agent/context";
import type { Prisma } from "@prisma/client";

// Ensure Gemini adapter is registered
aiGateway.registerAdapter("GOOGLE_GEMINI", new GoogleGeminiAdapter());

export interface DealSummaryData {
  urgencyLevel?: "CRITICAL" | "WARNING" | "NORMAL";
  ballInCourt?: "US" | "COUNTERPARTY" | "BOTH" | "WAITING_SCHEDULE";
  ballInCourtLabel?: string;
  silenceBusinessDays?: number;
  overview?: string;
  keyHighlights?: string[];
  blockers?: string[];
  nextSteps?: string[];
  keyContactsOrRefs?: string[];
  [key: string]: unknown;
}

export interface DealSummaryUsage {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  costUsd: number;
  costThb: number;
}

export interface DealSummaryResponse {
  success: boolean;
  data?: DealSummaryData;
  generatedAt?: string;
  isOutdated?: boolean;
  newerActivitiesCount?: number;
  usage?: DealSummaryUsage;
  error?: string;
  message?: string;
}

function calculateGeminiCost(inputTokens: number, outputTokens: number) {
  const USD_TO_THB = 35.5;
  // Gemini 1.5 / 2.5 Flash pricing: $0.075 / 1M input tokens, $0.30 / 1M output tokens
  const inputCostUsd = (inputTokens / 1_000_000) * 0.075;
  const outputCostUsd = (outputTokens / 1_000_000) * 0.30;
  const costUsd = inputCostUsd + outputCostUsd;
  const costThb = costUsd * USD_TO_THB;
  return { costUsd, costThb };
}

async function recordMonthlyAiUsage(inputTokens: number, outputTokens: number, totalTokens: number, costUsd: number, costThb: number) {
  const now = new Date();
  const yearMonth = `${now.getFullYear()}_${String(now.getMonth() + 1).padStart(2, '0')}`;
  const configId = `ai_monthly_usage_${yearMonth}`;

  try {
    const existing = await prisma.systemConfig.findUnique({ where: { id: configId } });
    let data = {
      yearMonth,
      totalCalls: 0,
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      costUsd: 0,
      costThb: 0,
      budgetLimitUsd: 1.00,
      updatedAt: now.toISOString(),
    };

    if (existing?.googleRefreshToken) {
      try {
        data = { ...data, ...JSON.parse(existing.googleRefreshToken) };
      } catch {}
    }

    data.totalCalls += 1;
    data.inputTokens += inputTokens;
    data.outputTokens += outputTokens;
    data.totalTokens += totalTokens;
    data.costUsd += costUsd;
    data.costThb += costThb;
    data.updatedAt = now.toISOString();

    await prisma.systemConfig.upsert({
      where: { id: configId },
      update: { googleRefreshToken: JSON.stringify(data) },
      create: { id: configId, googleRefreshToken: JSON.stringify(data) },
    });
  } catch (err) {
    console.error("[AI Usage] Failed to record monthly usage:", err);
  }
}

async function checkAiBudget(): Promise<{ allowed: boolean; monthlyCostUsd: number; budgetLimitUsd: number }> {
  const now = new Date();
  const yearMonth = `${now.getFullYear()}_${String(now.getMonth() + 1).padStart(2, '0')}`;
  const configId = `ai_monthly_usage_${yearMonth}`;

  let budgetLimitUsd = 1.00;
  try {
    const globalCfg = await prisma.systemConfig.findUnique({ where: { id: "ai_budget_limit" } });
    if (globalCfg?.googleRefreshToken) {
      const parsed = JSON.parse(globalCfg.googleRefreshToken);
      if (typeof parsed.limitUsd === "number") budgetLimitUsd = parsed.limitUsd;
    }
  } catch {}

  try {
    const existing = await prisma.systemConfig.findUnique({ where: { id: configId } });
    if (existing?.googleRefreshToken) {
      const data = JSON.parse(existing.googleRefreshToken);
      const monthlyCostUsd = data.costUsd || 0;
      const effectiveLimit = budgetLimitUsd || data.budgetLimitUsd || 1.00;
      if (monthlyCostUsd >= effectiveLimit) {
        return { allowed: false, monthlyCostUsd, budgetLimitUsd: effectiveLimit };
      }
      return { allowed: true, monthlyCostUsd, budgetLimitUsd: effectiveLimit };
    }
  } catch {}

  return { allowed: true, monthlyCostUsd: 0, budgetLimitUsd };
}

const DEFAULT_DEAL_SUMMARY_SCHEMA = {
  type: "object",
  properties: {
    urgencyLevel: {
      type: "string",
      enum: ["CRITICAL", "WARNING", "NORMAL"],
      description:
        "CRITICAL = การ์ดแดง/เลยกำหนด/เงียบเกิน 5 วันทำการ/ลูกค้าเร่งหรือบ่น, WARNING = การ์ดเหลือง/เงียบ 3-5 วันทำการ/ต้องตามเร็วๆ นี้, NORMAL = ปกติและยังอยู่ในรอบเวลา",
    },
    ballInCourt: {
      type: "string",
      enum: ["US", "COUNTERPARTY", "BOTH", "WAITING_SCHEDULE"],
      description:
        "US = ฝั่งเรายังค้างทำหรือค้างตอบ, COUNTERPARTY = รอฝั่งลูกค้า/หน่วยงานตอบกลับ, BOTH = ต้องประสานงานร่วมกัน, WAITING_SCHEDULE = รอถึงกำหนดนัดหรือวันผลิต/ส่งมอบ",
    },
    ballInCourtLabel: {
      type: "string",
      description:
        "สรุปสั้น 1 บรรทัดว่าตอนนี้ติดอยู่ที่ใครและเงียบมากี่วันแล้ว (อ้างอิงตัวเลขวันทำการจริงจากข้อมูลเวลาปัจจุบัน)",
    },
    overview: {
      type: "string",
      description:
        "สรุปสถานการณ์ปัจจุบัน 2-3 บรรทัดแบบตรงประเด็น ระบุว่าเรื่องถึงขั้นตอนไหน ล่าสุดเกิดอะไรขึ้นเมื่อวันที่เท่าไหร่ และเทียบกับวันนี้ถือว่าล่าช้าหรือยัง",
    },
    keyHighlights: {
      type: "array",
      items: { type: "string" },
      description:
        "ข้อเท็จจริงสำคัญล่าสุด 2-4 ข้อ (ระบุตัวเลขจริง เช่น สูตร/สินค้า, MOQ, ยอดใบเสนอราคา, วันลงทะเบียน, แพลตฟอร์ม, วันผลิต/ส่งมอบ)",
    },
    blockers: {
      type: "array",
      items: { type: "string" },
      description:
        "ปัญหา อุปสรรค ความล่าช้า หรือความเสี่ยงที่เกิดขึ้นจริงตอนนี้ (ระบุระยะเวลาที่ค้างจริง ห้ามเขียนกว้างๆ)",
    },
    nextSteps: {
      type: "array",
      items: { type: "string" },
      description:
        "แอ็กชันถัดไปที่ลงมือทำได้ทันที 1-3 ข้อ โดยระบุช่องทาง/เบอร์โทร/ชื่อผู้ติดต่อ และประเด็นที่ต้องถามหรือส่งให้ชัดเจน (ห้ามเขียนคำกว้างๆ อย่าง 'ติดตามอย่างต่อเนื่อง')",
    },
    keyContactsOrRefs: {
      type: "array",
      items: { type: "string" },
      description:
        "ข้อมูลอ้างอิงที่ต้องใช้ทันที เช่น เบอร์โทร, อีเมล, ช่องทางแชทที่ผูกไว้, เลขใบเสนอราคา, เลขใบจอง/Invoice",
    },
  },
  required: [
    "urgencyLevel",
    "ballInCourt",
    "ballInCourtLabel",
    "overview",
    "keyHighlights",
    "blockers",
    "nextSteps",
  ],
};

import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";

const DEFAULT_SYSTEM_INSTRUCTION = `คุณคือ "SB Interlab AI Deal Intelligence Analyst" ผู้ช่วยวิเคราะห์การ์ดงานของโรงงาน OEM/ODM เครื่องสำอางและสกินแคร์ (SB Interlab)
หน้าที่ของคุณคืออ่านข้อมูลทั้งหมดของการ์ด (เวลาปัจจุบัน, ความคืบหน้า Activity, To-Do, แชททีมภายใน, ใบเสนอราคา, Production Flow และแชทลูกค้า LINE/WhatsApp) แล้วสรุปเป็น Executive Brief ภาษาไทยที่ตรงประเด็นและนำไปลงมือทำได้ทันที

กฎเหล็ก:
1. ตอบเป็นภาษาไทยเท่านั้น ชัด กระชับ ไม่อ้อมค้อม และไม่เขียนประโยคน้ำท่วมทุ่ง
2. ห้ามแต่งเติมข้อมูล ตัวเลข ยอดเงิน เบอร์โทร หรือวันที่เองเด็ดขาด — ใช้เฉพาะข้อเท็จจริงที่ปรากฏในข้อมูล
3. ต้องคำนึงถึง "วันนี้คือวันที่เท่าไหร่" และ "เงียบมากี่วันทำการแล้ว" เสมอ:
   - หากเงียบเกิน 5 วันทำการหรือเลย Due Date แล้ว ต้องเตือนตรงๆ ใน blockers และ nextSteps ว่าเลยเวลารอแล้ว ควรจี้/โทรตามทันที
   - ห้ามใช้คำเลื่อนลอยอย่าง "หากยังไม่ได้รับการติดต่อภายในระยะเวลาที่เหมาะสม" หรือ "ติดตามอย่างต่อเนื่อง"
4. ปรับมุมมองตามประเภทงานและช่องทางที่ผูกไว้:
   - งานขาย OEM/ODM/Export (Sales Deal): เน้นสูตร/ตัวอย่าง, อย./เอกสาร, Packaging, MOQ, ราคา/ใบเสนอราคา, Production Flow และวันโหลดตู้
   - งานภายใน/ราชการ/ประสานงาน (Internal Task / Phone-Only): เน้นเบอร์โทร/ผู้ประสานงาน, เลขลงทะเบียน/เงื่อนไข, สิ่งที่ค้างรอคำตอบ และสคริปต์คำถามที่ต้องโทรจี้รอบถัดไป
   - หากการ์ดไม่ได้ผูกแชท LINE/WhatsApp ห้ามแนะนำให้ตอบแชทลูกค้า ให้ระบุช่องทางโทร/อีเมลตามข้อมูลจริง
5. ใน nextSteps ต้องระบุให้ชัดว่า "ทำอะไร + ช่องทาง/เบอร์ไหน + ถาม/แจ้งเรื่องอะไร"`;

const DEFAULT_TASK_INSTRUCTION = `วิเคราะห์บริบททั้งหมดของการ์ดด้านบนโดยเทียบกับ "วันที่ปัจจุบัน" แล้วสรุปเป็น JSON ตาม Schema:
1. ประเมิน urgencyLevel และ ballInCourt ให้ตรงความจริงว่าตอนนี้งานติดอยู่ที่ใครและค้างมานานแค่ไหน
2. overview: สรุปสถานการณ์จริงตอนนี้ (2-3 บรรทัด)
3. keyHighlights: ข้อเท็จจริงสำคัญที่ต้องรู้ก่อนคุยรอบถัดไป (2-4 ข้อ)
4. blockers: อุปสรรค ความล่าช้า หรือความเสี่ยงที่เกิดขึ้นจริงตอนนี้
5. nextSteps: แอ็กชันที่ทำได้ทันที 1-3 ข้อ (พร้อมเบอร์โทร/ช่องทาง/ประเด็นชัดเจน)
6. keyContactsOrRefs: เบอร์โทร เลขเอกสาร หรือช่องทางสำคัญที่ใช้หยิบมาทำงานต่อได้ทันที`;

export async function getDefaultPromptConfig(): Promise<{ systemInstruction: string; taskInstruction: string; customInstruction: string }> {
  return {
    systemInstruction: DEFAULT_SYSTEM_INSTRUCTION,
    taskInstruction: DEFAULT_TASK_INSTRUCTION,
    customInstruction: "",
  };
}

export async function getDefaultSystemInstruction(): Promise<string> {
  return DEFAULT_SYSTEM_INSTRUCTION;
}

export interface DealSummaryPromptConfig {
  systemInstruction: string;
  taskInstruction: string;
  customInstruction: string;
  jsonSchema: string;
  isCustom: boolean;
}

/**
 * ดึงการตั้งค่า Prompt ของ Deal Summary (ถ้าไม่มีการตั้งค่าไว้จะคืนค่า Default)
 */
export async function getDealSummaryPromptConfig(): Promise<DealSummaryPromptConfig> {
  const configRow = await prisma.systemConfig.findUnique({
    where: { id: "deal_summary_prompt" },
  });

  if (configRow?.googleRefreshToken) {
    try {
      const val = JSON.parse(configRow.googleRefreshToken);
      if (val && typeof val === "object" && !val.isReset) {
        return {
          systemInstruction: val.systemInstruction || DEFAULT_SYSTEM_INSTRUCTION,
          taskInstruction: val.taskInstruction || DEFAULT_TASK_INSTRUCTION,
          customInstruction: val.customInstruction || "",
          jsonSchema: val.jsonSchema || JSON.stringify(DEFAULT_DEAL_SUMMARY_SCHEMA, null, 2),
          isCustom: true,
        };
      }
    } catch {
      // fallback to default
    }
  }

  return {
    systemInstruction: DEFAULT_SYSTEM_INSTRUCTION,
    taskInstruction: DEFAULT_TASK_INSTRUCTION,
    customInstruction: "",
    jsonSchema: JSON.stringify(DEFAULT_DEAL_SUMMARY_SCHEMA, null, 2),
    isCustom: false,
  };
}

/**
 * บันทึกการตั้งค่า Prompt (เฉพาะ ADMIN เท่านั้น)
 */
export async function saveDealSummaryPromptConfig(data: { 
  systemInstruction: string; 
  taskInstruction?: string; 
  customInstruction: string;
  jsonSchema?: string;
}) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.email || session.user.role !== "ADMIN") {
    throw new Error("Unauthorized: Only ADMIN can configure AI prompts.");
  }

  // ตรวจสอบความถูกต้องของ JSON Schema ถ้ามีการส่งมา
  let validatedJsonSchema = JSON.stringify(DEFAULT_DEAL_SUMMARY_SCHEMA, null, 2);
  if (data.jsonSchema?.trim()) {
    try {
      const parsed = JSON.parse(data.jsonSchema);
      if (!parsed || typeof parsed !== "object") {
        throw new Error("JSON Schema ต้องเป็น Object");
      }
      validatedJsonSchema = JSON.stringify(parsed, null, 2);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "รูปแบบ JSON ไม่ถูกต้อง";
      throw new Error(`Invalid JSON Schema: ${msg}`);
    }
  }

  const payload = {
    systemInstruction: data.systemInstruction.trim(),
    taskInstruction: (data.taskInstruction || DEFAULT_TASK_INSTRUCTION).trim(),
    customInstruction: data.customInstruction.trim(),
    jsonSchema: validatedJsonSchema,
    isReset: false,
  };

  await prisma.systemConfig.upsert({
    where: { id: "deal_summary_prompt" },
    update: { googleRefreshToken: JSON.stringify(payload) },
    create: { id: "deal_summary_prompt", googleRefreshToken: JSON.stringify(payload) },
  });

  return { success: true, message: "Prompt configuration saved successfully." };
}

/**
 * คืนค่า Prompt เป็นค่าเริ่มต้นจากระบบ (เฉพาะ ADMIN เท่านั้น)
 */
export async function resetDealSummaryPromptConfig() {
  const session = await getServerSession(authOptions);
  if (!session?.user?.email || session.user.role !== "ADMIN") {
    throw new Error("Unauthorized: Only ADMIN can reset AI prompts.");
  }

  await prisma.systemConfig.deleteMany({
    where: { id: "deal_summary_prompt" },
  });

  return {
    success: true,
    message: "Prompt reset to default successfully.",
    data: {
      systemInstruction: DEFAULT_SYSTEM_INSTRUCTION,
      taskInstruction: DEFAULT_TASK_INSTRUCTION,
      customInstruction: "",
      jsonSchema: JSON.stringify(DEFAULT_DEAL_SUMMARY_SCHEMA, null, 2),
      isCustom: false,
    },
  };
}

/**
 * ดึงบทสรุป AI ล่าสุดของดีลนี้ที่มีบันทึกไว้ในระบบ
 */
export async function getLatestDealSummary(dealId: string): Promise<DealSummaryResponse> {
  try {
    const { actor } = await requireOpportunityAccess(dealId, { capability: 'deal:view' });
    await requireAnyMenuPermission(actor.id, actor.role, ['pipeline.summary']);

    const summaryRow = await prisma.systemConfig.findUnique({
      where: { id: `deal_summary_${dealId}` },
    });

    if (summaryRow?.googleRefreshToken) {
      try {
        const payload = JSON.parse(summaryRow.googleRefreshToken);
        if (payload && payload.summaryData) {
          const generatedAt = payload.generatedAt || summaryRow.updatedAt.toISOString();
          const genDate = new Date(generatedAt);

          // ตรวจสอบว่ามีกิจกรรมหรือคอมเมนต์ใหม่หลังจากสร้างบทสรุปหรือไม่
          const newerActivitiesCount = await prisma.activityLog.count({
            where: {
              opportunityId: dealId,
              createdAt: { gt: genDate },
            },
          });

          // ตรวจสอบว่าตัวดีลมีการอัปเดตข้อมูลหลังจากสร้างสรุปหรือไม่
          const deal = await prisma.opportunity.findUnique({
            where: { id: dealId },
            select: { updatedAt: true },
          });

          const isDealUpdatedAfter = deal?.updatedAt ? deal.updatedAt.getTime() > genDate.getTime() + 1000 : false;
          const isOutdated = newerActivitiesCount > 0 || isDealUpdatedAfter;

          let usage = payload.usage;
          if (!usage && payload.summaryData) {
            const approxTokens = Math.round(JSON.stringify(payload.summaryData).length / 2.5) + 1200;
            const { costUsd, costThb } = calculateGeminiCost(approxTokens - 400, 400);
            usage = {
              inputTokens: approxTokens - 400,
              outputTokens: 400,
              totalTokens: approxTokens,
              costUsd,
              costThb,
            };
          }

          return {
            success: true,
            data: payload.summaryData,
            generatedAt,
            isOutdated,
            newerActivitiesCount,
            usage,
          };
        }
      } catch {
        // fallback
      }
    }

    return { success: true, data: undefined };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Failed to load summary";
    return { success: false, error: "UNAUTHORIZED", message: msg };
  }
}

/**
 * สั่งให้ AI วิเคราะห์และสร้างบทสรุปของดีลนี้แบบ One-Click
 */
export async function generateDealSummary(dealId: string): Promise<DealSummaryResponse> {
  try {
    const { actor } = await requireOpportunityAccess(dealId, { capability: 'deal:interact' });
    await requireAnyMenuPermission(actor.id, actor.role, ['pipeline.summary']);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Unauthorized";
    return { success: false, error: "UNAUTHORIZED", message: msg };
  }

  // ตรวจสอบงบประมาณ AI รายเดือนก่อนเรียกใช้งาน
  const budgetCheck = await checkAiBudget();
  if (!budgetCheck.allowed) {
    return {
      success: false,
      error: "BUDGET_EXCEEDED",
      message: `การใช้งาน AI เกินงบประมาณรายเดือนที่กำหนด ($${budgetCheck.budgetLimitUsd.toFixed(2)} USD) แล้ว กรุณาตรวจสอบในหน้า General Settings`,
    };
  }

  // 1. ดึงบริบทการ์ดครบทุกมิติ (เวลาปัจจุบัน, Activity ที่ล้าง tag แล้ว, Notes/To-Do, Team Chat, Quotation, Progress Flow, ช่องทางแชทที่ผูกไว้)
  const ctx = await buildDealIntelligenceContext(dealId);
  if (!ctx) {
    return { success: false, error: "DEAL_NOT_FOUND", message: "ไม่พบข้อมูลดีลนี้ในระบบ" };
  }

  // 2. ตรวจสอบ API Key
  const apiKey = process.env.GOOGLE_GEMINI_API_KEY || process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || "";

  if (!apiKey.trim()) {
    return {
      success: false,
      error: "NO_API_KEY",
      message: "ยังไม่ได้ตั้งค่า Gemini API Key กรุณาระบุ GOOGLE_GEMINI_API_KEY ในไฟล์ .env",
    };
  }

  // 3. ประกอบ Prompt จาก Unified 360-degree Context
  const formattedContext = formatDealContextForPrompt(ctx);
  const promptConfig = await getDealSummaryPromptConfig();
  const effectiveSystemInstruction = promptConfig.systemInstruction || DEFAULT_SYSTEM_INSTRUCTION;
  const effectiveTaskInstruction = promptConfig.taskInstruction || DEFAULT_TASK_INSTRUCTION;

  let prompt = `${formattedContext}

${effectiveTaskInstruction}`;

  if (promptConfig.customInstruction?.trim()) {
    prompt += `\n\nคำสั่งพิเศษเพิ่มเติมจากผู้ดูแลระบบ:\n${promptConfig.customInstruction.trim()}`;
  }

  // 4. เตรียม Schema และเรียก AI Gateway
  let effectiveSchema: Record<string, unknown> = DEFAULT_DEAL_SUMMARY_SCHEMA;
  if (promptConfig.jsonSchema?.trim()) {
    try {
      effectiveSchema = JSON.parse(promptConfig.jsonSchema);
    } catch (e) {
      console.warn("[Deal Summary] Failed to parse custom jsonSchema, fallback to default", e);
    }
  }

  try {
    const adapter = aiGateway.getAdapter("GOOGLE_GEMINI");

    // ใช้ gemini-2.5-flash เป็นหลัก และ fallback เป็น gemini-2.5-flash-lite (แทน 1.5 ที่เก่าแล้ว)
    let aiResult;
    try {
      aiResult = await adapter.generateStructured<DealSummaryData>({
        providerKey: "GOOGLE_GEMINI",
        modelId: "gemini-2.5-flash",
        secretKey: apiKey,
        systemInstruction: effectiveSystemInstruction,
        prompt,
        schema: effectiveSchema,
        temperature: 0.2,
        timeoutMs: 25000,
      });
    } catch (firstErr) {
      console.warn("[Deal Summary] gemini-2.5-flash failed, falling back to gemini-2.5-flash-lite:", firstErr);
      aiResult = await adapter.generateStructured<DealSummaryData>({
        providerKey: "GOOGLE_GEMINI",
        modelId: "gemini-2.5-flash-lite",
        secretKey: apiKey,
        systemInstruction: effectiveSystemInstruction,
        prompt,
        schema: effectiveSchema,
        temperature: 0.2,
        timeoutMs: 25000,
      });
    }

    const summaryData: DealSummaryData = {
      ...aiResult.data,
      silenceBusinessDays: ctx.timing.silenceBusinessDays,
    };
    const now = new Date();

    // 5. คำนวณ Token และต้นทุน
    const inputTokens = aiResult.usage?.inputTokens || 0;
    const outputTokens = aiResult.usage?.outputTokens || 0;
    const totalTokens = aiResult.usage?.totalTokens || (inputTokens + outputTokens);
    const { costUsd, costThb } = calculateGeminiCost(inputTokens, outputTokens);

    const usage: DealSummaryUsage = {
      inputTokens,
      outputTokens,
      totalTokens,
      costUsd,
      costThb,
    };

    // 6. บันทึกยอดใช้งานสะสมรายเดือน + บันทึกผลลงทั้ง DealIntelligenceState และ SystemConfig (backward compatible)
    await Promise.all([
      recordMonthlyAiUsage(inputTokens, outputTokens, totalTokens, costUsd, costThb),
      prisma.systemConfig.upsert({
        where: { id: `deal_summary_${dealId}` },
        update: {
          googleRefreshToken: JSON.stringify({
            summaryData,
            generatedAt: now.toISOString(),
            usage,
          }),
        },
        create: {
          id: `deal_summary_${dealId}`,
          googleRefreshToken: JSON.stringify({
            summaryData,
            generatedAt: now.toISOString(),
            usage,
          }),
        },
      }),
      prisma.dealIntelligenceState.upsert({
        where: { opportunityId: dealId },
        update: {
          summaryText: summaryData.overview || null,
          riskFlagsJson: (summaryData.blockers || []) as unknown as Prisma.InputJsonValue,
          openCommitmentsJson: (summaryData.nextSteps || []) as unknown as Prisma.InputJsonValue,
          commercialSnapshotJson: {
            urgencyLevel: summaryData.urgencyLevel ?? "NORMAL",
            ballInCourt: summaryData.ballInCourt ?? null,
            ballInCourtLabel: summaryData.ballInCourtLabel ?? null,
            silenceBusinessDays: ctx.timing.silenceBusinessDays,
            keyContactsOrRefs: summaryData.keyContactsOrRefs ?? [],
          } as unknown as Prisma.InputJsonValue,
          version: { increment: 1 },
        },
        create: {
          opportunityId: dealId,
          summaryText: summaryData.overview || null,
          riskFlagsJson: (summaryData.blockers || []) as unknown as Prisma.InputJsonValue,
          openCommitmentsJson: (summaryData.nextSteps || []) as unknown as Prisma.InputJsonValue,
          commercialSnapshotJson: {
            urgencyLevel: summaryData.urgencyLevel ?? "NORMAL",
            ballInCourt: summaryData.ballInCourt ?? null,
            ballInCourtLabel: summaryData.ballInCourtLabel ?? null,
            silenceBusinessDays: ctx.timing.silenceBusinessDays,
            keyContactsOrRefs: summaryData.keyContactsOrRefs ?? [],
          } as unknown as Prisma.InputJsonValue,
        },
      }),
    ]);

    // Fire-and-forget Pusher event for other collaborators
    void notifyPrivatePipelineUpdate(dealId, { action: 'DEAL_SUMMARY_UPDATED', dealId }).catch(() => {});

    return {
      success: true,
      data: summaryData,
      generatedAt: now.toISOString(),
      isOutdated: false,
      newerActivitiesCount: 0,
      usage,
    };
  } catch (err: unknown) {
    const errorMessage = err instanceof Error ? err.message : "เกิดข้อผิดพลาดในการเชื่อมต่อกับ AI";
    console.error("[Deal Summary] Error generating summary:", errorMessage);
    return {
      success: false,
      error: "AI_CALL_FAILED",
      message: `ไม่สามารถสร้างบทสรุปได้: ${errorMessage}`,
    };
  }
}

/**
 * ตรวจสอบว่าดีลใดบ้างที่มีการสรุปผล AI เรียบร้อยแล้ว
 * ส่งกลับเป็น Record<dealId, boolean> เพื่อใช้แสดงไอคอน Bot บน KanbanCard
 */
export async function getDealsWithSummaryMap(dealIds: string[]): Promise<Record<string, boolean>> {
  if (!dealIds || dealIds.length === 0) return {};

  try {
    const ids = dealIds.map(id => `deal_summary_${id}`);
    const rows = await prisma.systemConfig.findMany({
      where: {
        id: { in: ids },
        googleRefreshToken: { not: null },
      },
      select: { id: true, googleRefreshToken: true },
    });

    const result: Record<string, boolean> = {};
    for (const row of rows) {
      if (!row.googleRefreshToken) continue;
      try {
        const payload = JSON.parse(row.googleRefreshToken);
        if (payload && payload.summaryData) {
          const dealId = row.id.replace('deal_summary_', '');
          result[dealId] = true;
        }
      } catch {
        // Ignore JSON parse errors for corrupt configs
      }
    }
    return result;
  } catch (error) {
    console.error('[Deal Summary] Failed to fetch deals summary map:', error);
    return {};
  }
}

