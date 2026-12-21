import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { aiGateway } from "@/lib/ai/gateway";
import { requirePlanAdmin } from "@/lib/plan/auth";
import { getResolvedExportApiSecrets } from "@/lib/plan/config";
import { getCountryConfig } from "@/lib/plan/constants";
import { parseSbPartnerDossier } from "@/lib/plan/core/ai-auto-screen";
import { getPitchBlocks } from "@/lib/plan/core/pitch-blocks";
import {
  extractSenderDisplayName,
  shortenCompanyNameForProse,
} from "@/lib/plan/core/pitch-builder";
import {
  B2B_HUMANIZER_PROMPT_RULES,
  humanizeOutreachText,
} from "@/lib/plan/core/pitch-humanizer";
import {
  ensureFullCompanySignature,
  formatEmailDraftParagraphs,
} from "@/lib/plan/core/gmail-helpers";
import { formatBangkokDateAnchor } from "@/lib/plan/core/tracking-ai-overview";
import type {
  AiReplySuggestionDto,
  GmailHistoryMessageDto,
} from "@/lib/plan/core/tracking-types";
import { fetchExportLearningPromptBlock } from "@/lib/plan/export-ai-learning";
import { fetchEntityGmailHistory } from "@/lib/plan/gmail-client";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  try {
    await requirePlanAdmin();
    const body = (await request.json().catch(() => ({}))) as {
      entityId?: string;
      messages?: GmailHistoryMessageDto[];
      userGuidance?: string;
      mode?: "reply" | "replyAll" | "forward" | "new";
      currentDraft?: string;
      refineMode?: "shorter" | "polite" | "regenerate";
    };

    const entityId = typeof body.entityId === "string" ? body.entityId.trim() : "";
    if (!entityId) {
      return NextResponse.json({ error: "entityId is required" }, { status: 400 });
    }

    const [entity, latestArtifact, pitchBlocksState, secrets] = await Promise.all([
      prisma.exportEntity.findUnique({
        where: { id: entityId },
        select: {
          id: true,
          canonicalName: true,
          countryCode: true,
          trackingStage: true,
          trackingGoal: true,
          carriedBrandsJson: true,
          qualificationSummaryTh: true,
          contacts: {
            where: { employmentStatus: { not: "DEPARTED" } },
            select: { fullName: true, jobTitle: true, email: true },
            take: 8,
          },
        },
      }),
      prisma.exportResearchArtifact.findFirst({
        where: { entityId, reviewStatus: "APPROVED" },
        orderBy: { createdAt: "desc" },
        select: { summaryTh: true, structuredFindingsJson: true },
      }),
      getPitchBlocks(prisma),
      getResolvedExportApiSecrets(),
    ]);

    if (!entity) {
      return NextResponse.json({ error: "Company not found" }, { status: 404 });
    }

    const learningBlock = await fetchExportLearningPromptBlock({
      countryCode: entity.countryCode,
      aiCategory:
        entity.trackingGoal === "SERVICE_PARTNER"
          ? "PARTNER_SERVICE"
          : "B2B_BUYER_LEAD",
    }).catch(() => "");

    let messages: GmailHistoryMessageDto[] = Array.isArray(body.messages)
      ? body.messages
      : [];
    if (messages.length === 0) {
      const history = await fetchEntityGmailHistory(entityId);
      messages = history.messages;
    }

    const cfg = getCountryConfig(entity.countryCode);
    const shortCompany = shortenCompanyNameForProse(entity.canonicalName);
    const senderName = extractSenderDisplayName(pitchBlocksState.blocks);
    const signatureBlock = pitchBlocksState.blocks.find((b) => b.category === "SIGNATURE");
    const signatureEn =
      signatureBlock?.body ||
      `Best regards,\n${senderName}\nOverseas Sales Manager\nSB Interlab Co., Ltd. | Thailand\nwww.carebeau-enjoy.com`;
    const signatureTh =
      signatureBlock?.bodyTh ||
      `ขอแสดงความนับถือ\n${senderName}\nOverseas Sales Manager\nSB Interlab Co., Ltd. | Thailand\nwww.carebeau-enjoy.com`;

    const dossier = parseSbPartnerDossier(latestArtifact?.structuredFindingsJson);
    const humanMessages = messages.filter((m) => !m.isAutomatedNoise);
    const recentThread = (humanMessages.length > 0 ? humanMessages : messages).slice(-8);
    const lastMsg = recentThread[recentThread.length - 1] ?? null;
    const lastSubject = lastMsg?.subject || `Carebeau from Thailand for ${shortCompany}`;
    const defaultReSubject = /^re:/i.test(lastSubject)
      ? lastSubject
      : `Re: ${lastSubject}`;

    const nowIso = new Date().toISOString();

    if (!secrets.geminiApiKey) {
      const fallbackEn =
        lastMsg?.direction === "RECEIVED"
          ? `Hi team,\n\nThanks for getting back to me. I'd be happy to share a short list of Carebeau items that fit ${cfg.name}, along with rough factory pricing, starting MOQs, and samples for your team to test.\n\nWould you prefer I email over our top 5 body and spa care SKUs first, or jump on a quick 15-minute call this week?\n\n${signatureEn}`
          : `Hi team,\n\nJust following up on my note below about bringing Carebeau from our factory in Thailand to ${shortCompany}. Happy to send over a short list of ready-to-sell items, rough MOQs, or free samples whenever convenient.\n\nIf someone else on your team handles new brands, could you point me their way?\n\n${signatureEn}`;

      const fallbackTh =
        lastMsg?.direction === "RECEIVED"
          ? `สวัสดีทีมงาน ${shortCompany} ครับ\n\nขอบคุณที่ตอบกลับครับ ผมยินดีส่งรายการสินค้า Carebeau ที่เหมาะกับตลาด ${cfg.name} พร้อมราคาโรงงานเบื้องต้น MOQ เริ่มต้น และตัวอย่างสินค้าให้ทีมลองเทสต์ดูครับ\n\nสะดวกให้ผมส่งรายการ 5 สินค้าหลักไปทางอีเมลก่อน หรือนัดคุยสั้นๆ 15 นาทีในสัปดาห์นี้ดีครับ\n\n${signatureTh}`
          : `สวัสดีทีมงาน ${shortCompany} ครับ\n\nขอติดตามอีเมลด้านล่างเรื่องนำแบรนด์ Carebeau จากโรงงานเราที่ไทยไปทำตลาดกับ ${shortCompany} ครับ ยินดีส่งรายการสินค้าที่พร้อมขาย MOQ เบื้องต้น หรือตัวอย่างสินค้าให้ลองดูได้เลยนะครับ\n\nหากมีท่านอื่นในทีมดูแลเรื่องรับแบรนด์ใหม่ รบกวนช่วยแนะนำให้ผมทีนะครับ\n\n${signatureTh}`;

      const fallback: AiReplySuggestionDto = {
        situationSummaryTh: [
          lastMsg
            ? lastMsg.direction === "RECEIVED"
              ? `ลูกค้าตอบกลับล่าสุดหัวข้อ "${lastMsg.subject}" — ควรตอบกลับเร็วภายใน 24 ชม.`
              : `เราส่งอีเมลล่าสุดหัวข้อ "${lastMsg.subject}" ไปแล้วและยังรอคำตอบ`
            : `ยังไม่มีประวัติอีเมลกับ ${shortCompany} ในระบบ Gmail`,
        ],
        recommendedStrategyTh:
          lastMsg?.direction === "RECEIVED"
            ? "ตอบรับประเด็นที่ลูกค้าถามตรงจุด เสนอส่งรายการสินค้า Carebeau 4-5 กลุ่มพร้อมตัวอย่างสินค้า และเปิดทางนัด Video Call หรือ Visit"
            : "ส่ง Follow-up สั้นๆ แบบไม่กดดัน เน้นเสนอส่งตัวอย่างสินค้าและถามหาผู้รับผิดชอบฝ่ายจัดซื้อ/แบรนด์",
        nextMoveTag: lastMsg?.direction === "RECEIVED" ? "Send Selection & Samples" : "Gentle Follow-Up",
        replySubject: defaultReSubject,
        replySubjectTh: `ตอบกลับ: ${lastSubject}`,
        replyBodyEn: humanizeOutreachText(fallbackEn),
        replyBodyTh: fallbackTh,
        generatedAt: nowIso,
      };
      return NextResponse.json({ success: true, suggestion: fallback });
    }

    const threadTranscript =
      recentThread.length > 0
        ? recentThread
            .map((m, idx) => {
              const role = m.direction === "SENT" ? "US (SB Interlab)" : `CUSTOMER (${shortCompany})`;
              return [
                `--- Message ${idx + 1} [${role}] | Date: ${m.date} | Subject: ${m.subject} ---`,
                `From: ${m.from} -> To: ${m.to}`,
                m.bodyText.slice(0, 1200),
              ].join("\n");
            })
            .join("\n\n")
        : "No Gmail conversation yet. Draft a polite initial outreach or follow-up.";

    const userGuidance = typeof body.userGuidance === "string" ? body.userGuidance.trim() : "";
    const currentDraft = typeof body.currentDraft === "string" ? body.currentDraft.trim() : "";
    const refineNote =
      body.refineMode === "shorter"
        ? "Rewrite the current draft to be noticeably shorter and crisper (3-5 lines) while keeping all facts intact."
        : body.refineMode === "polite"
          ? "Rewrite the current draft to sound warmer and more executive B2B polite without stiff AI phrasing."
          : body.refineMode === "regenerate"
            ? "Write a fresh alternative version keeping the same factual intent."
            : "";
    const modeNote =
      body.mode === "forward"
        ? "COMPOSE MODE: FORWARD — Write a concise cover note introducing the forwarded email below (do NOT duplicate the forwarded email text)."
        : body.mode === "replyAll"
          ? "COMPOSE MODE: REPLY ALL — Address the primary recipient while keeping Cc colleagues in mind."
          : body.mode === "new"
            ? "COMPOSE MODE: NEW EMAIL"
            : "COMPOSE MODE: REPLY / FOLLOW-UP IN THREAD";
    const { todayThaiDisplay } = formatBangkokDateAnchor();

    const prompt = [
      `You are an expert B2B Export Sales Coach advising ${senderName} (Overseas Sales Manager at SB Interlab Co., Ltd., Thailand — direct manufacturer of Carebeau skincare/hair care, 40+ years, 300+ SKUs, 40+ countries, ASEAN ATIGA Form D, ISO 22716 GMP, CICOT Halal).`,
      `CURRENT DATE (Asia/Bangkok): ${todayThaiDisplay}`,
      modeNote,
      ``,
      `COMPANY CONTEXT:`,
      `- Company: ${entity.canonicalName} (call them "${shortCompany}" in prose) | Market: ${cfg.name} (${entity.countryCode})`,
      `- Current Tracking Stage: ${entity.trackingStage || "PITCH_SENT"}`,
      `- Known Brands: ${Array.isArray(entity.carriedBrandsJson) ? (entity.carriedBrandsJson as string[]).join(", ") : "N/A"}`,
      `- Contacts: ${entity.contacts.map((c) => `${c.fullName || ""} (${c.jobTitle || ""}, ${c.email || ""})`).join(" ; ") || "N/A"}`,
      `- Research Summary: ${latestArtifact?.summaryTh || entity.qualificationSummaryTh || "N/A"}`,
      ...(dossier
        ? [
            `- Partner Verdict: ${dossier.verdict} | Conflict (${dossier.conflictRisk}): ${dossier.conflictNotes}`,
            `- Recommended Hero SKUs: ${dossier.recommendedHeroSkus.join(", ")}`,
            `- Entry Angle: ${dossier.pitchAngle}`,
          ]
        : []),
      ``,
      `GMAIL CONVERSATION HISTORY (chronological, oldest to newest):`,
      threadTranscript,
      ...(currentDraft ? ["", `CURRENT DRAFT IN COMPOSER:\n${currentDraft.slice(0, 2000)}`] : []),
      ...(refineNote ? ["", `REFINE INSTRUCTION: ${refineNote}`] : []),
      ...(userGuidance ? ["", `USER SPECIAL INSTRUCTION FOR THIS REPLY: ${userGuidance}`] : []),
      ...(learningBlock ? ["", learningBlock] : []),
      ``,
      `TASK:`,
      `1. Analyze the exact situation from the latest email(s) and produce 2-3 concise Thai bullet points (situationSummaryTh) explaining what the buyer is signaling (or if awaiting reply, what to do next).`,
      `2. Write a sharp, actionable commercial strategy in Thai (recommendedStrategyTh) tailored to SB Interlab's OBM-first Carebeau goal (avoid rival conflicts noted in dossier; focus on moving toward samples, video call, pricing negotiation, or on-site visit).`,
      `3. Pick a short English action badge (nextMoveTag, 2-4 words, e.g. "Answer & Send Samples", "Gentle Follow-Up", "Book Video Call", "Schedule Visit", "Negotiate MOQ").`,
      `4. Draft the EXACT reply email body in plain, warm, human Gmail English (replyBodyEn, 70-140 words, NO signature at the bottom because we append it verbatim) and natural Thai translation (replyBodyTh, NO signature). Keep the exact sender name "${senderName}". If the last email is from US with no customer reply yet, write a short, friendly 3-4 line bump follow-up.`,
      `5. Suggest replySubject (use "${defaultReSubject}" when replying to an existing thread) and replySubjectTh.`,
      ``,
      B2B_HUMANIZER_PROMPT_RULES,
    ].join("\n");

    const schema = {
      type: "OBJECT",
      properties: {
        situationSummaryTh: { type: "ARRAY", items: { type: "STRING" } },
        recommendedStrategyTh: { type: "STRING" },
        nextMoveTag: { type: "STRING" },
        replySubject: { type: "STRING" },
        replySubjectTh: { type: "STRING" },
        replyBodyEn: { type: "STRING" },
        replyBodyTh: { type: "STRING" },
      },
      required: [
        "situationSummaryTh",
        "recommendedStrategyTh",
        "nextMoveTag",
        "replySubject",
        "replySubjectTh",
        "replyBodyEn",
        "replyBodyTh",
      ],
    };

    const adapter = aiGateway.getAdapter("GOOGLE_GEMINI");
    const aiRes = await adapter.generateStructured<{
      situationSummaryTh: string[];
      recommendedStrategyTh: string;
      nextMoveTag: string;
      replySubject: string;
      replySubjectTh: string;
      replyBodyEn: string;
      replyBodyTh: string;
    }>({
      providerKey: "GOOGLE_GEMINI",
      modelId: "gemini-2.5-flash",
      usageFeature: "radar_gmail_reply",
      secretKey: secrets.geminiApiKey,
      prompt,
      schema,
      temperature: 0.75,
      maxOutputTokens: 1600,
      timeoutMs: 25_000,
    });

    const cleanBodyEn = formatEmailDraftParagraphs(
      humanizeOutreachText(aiRes.data.replyBodyEn)
    );
    const finalBodyEn = ensureFullCompanySignature(cleanBodyEn, signatureEn, "EN");

    const cleanBodyTh = formatEmailDraftParagraphs((aiRes.data.replyBodyTh || "").trim());
    const finalBodyTh = ensureFullCompanySignature(cleanBodyTh, signatureTh, "TH");

    const suggestion: AiReplySuggestionDto = {
      situationSummaryTh: (aiRes.data.situationSummaryTh || [])
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 4),
      recommendedStrategyTh: (aiRes.data.recommendedStrategyTh || "").trim(),
      nextMoveTag: (aiRes.data.nextMoveTag || "Follow Up").trim().slice(0, 32),
      replySubject: humanizeOutreachText(aiRes.data.replySubject || defaultReSubject)
        .replace(/\s+/g, " ")
        .trim(),
      replySubjectTh: (aiRes.data.replySubjectTh || defaultReSubject).trim(),
      replyBodyEn: finalBodyEn,
      replyBodyTh: finalBodyTh,
      generatedAt: nowIso,
    };

    return NextResponse.json({ success: true, suggestion });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to suggest reply";
    const status = msg.includes("Forbidden")
      ? 403
      : msg.includes("Unauthorized")
        ? 401
        : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}
