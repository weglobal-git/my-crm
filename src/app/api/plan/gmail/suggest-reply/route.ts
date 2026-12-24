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
import {
  buildRoleInboxReferralDraft,
  computeOutreachSequenceState,
  getSequenceStepDef,
} from "@/lib/plan/core/outreach-playbook";
import {
  buildLiveOutreachSignalsBlock,
  ENTERPRISE_B2B_OUTREACH_INSTINCT_RULES,
} from "@/lib/plan/core/outreach-ai-instinct";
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
      sequenceStep?: number | "referral";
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
    const lastSubject = lastMsg?.subject || `Carebeau x ${shortCompany}`;
    const defaultReSubject = /^re:/i.test(lastSubject)
      ? lastSubject
      : `Re: ${lastSubject}`;

    const sequenceState = computeOutreachSequenceState({
      messages: recentThread,
      trackingStage: entity.trackingStage,
    });
    const isColdProductLead =
      entity.trackingGoal !== "SERVICE_PARTNER" && !sequenceState.hasCustomerReply;
    const isReferralMode = body.sequenceStep === "referral" && isColdProductLead;
    const requestedStepNum =
      typeof body.sequenceStep === "number" && body.sequenceStep >= 1 && body.sequenceStep <= 5
        ? body.sequenceStep
        : isColdProductLead && sequenceState.isAwaitingReply
          ? sequenceState.recommendedStep.stepNumber
          : null;
    const activeSequenceStep =
      isColdProductLead && requestedStepNum ? getSequenceStepDef(requestedStepNum) : null;
    const liveSignalsBlock = buildLiveOutreachSignalsBlock({
      trackingGoal: entity.trackingGoal,
      trackingStage: entity.trackingStage,
      messages: recentThread,
      contacts: entity.contacts,
    });

    const nowIso = new Date().toISOString();

    if (isReferralMode) {
      const refDraft = buildRoleInboxReferralDraft({
        companyName: entity.canonicalName,
        countryName: cfg.name,
        retailers: dossier?.keyRetailAccounts ?? [],
        senderName,
        signatureEn,
      });
      const suggestion: AiReplySuggestionDto = {
        situationSummaryTh: [
          `ปลายทางเป็นอีเมลกลาง (Role Inbox) — การส่งเมลถามชื่อผู้รับผิดชอบสั้นๆ 3 บรรทัดมีโอกาสได้รับคำตอบและถูก Forward ให้ Buyer สูงกว่าเมลขายของ 3-5 เท่า`,
        ],
        recommendedStrategyTh:
          "ส่งเมลสั้น 3 บรรทัดแบบไม่ขายของ เพื่อขอชื่อ/อีเมลคนดูแลคัดเลือกแบรนด์ใหม่ เมื่ออีกฝ่ายตอบกลับระบบจะดูด Contact เข้าให้อัตโนมัติ",
        nextMoveTag: "3-Line Referral",
        replySubject: refDraft.subject,
        replySubjectTh: refDraft.subjectTh,
        replyBodyEn: refDraft.bodyEn,
        replyBodyTh: ensureFullCompanySignature(refDraft.bodyTh, signatureTh, "TH"),
        generatedAt: nowIso,
      };
      return NextResponse.json({ success: true, suggestion });
    }

    if (!secrets.geminiApiKey) {
      const fallbackEn =
        lastMsg?.direction === "RECEIVED"
          ? `Hi team,\n\nThanks for getting back to me. I'd be happy to share a short list of Carebeau items that fit ${cfg.name}, along with rough factory pricing, starting MOQs, and samples for your team to test.\n\nWould you prefer I email over our top 5 body and spa care SKUs first, or jump on a quick 15-minute call this week?\n\n${signatureEn}`
          : activeSequenceStep?.stepNumber === 5
            ? `Hi team,\n\nIt looks like adding a Thai body and spa care line might not be a priority for ${shortCompany} right now, so I'll close the loop here and won't keep following up.\n\nIf you ever revisit new brands next quarter, feel free to reply anytime.\n\n${signatureEn}`
            : activeSequenceStep?.stepNumber === 4
              ? `Hi team,\n\nQuick check on my earlier note about Carebeau. If someone else on your team handles new personal care brand sourcing, could you point me their way?\n\n${signatureEn}`
              : activeSequenceStep?.stepNumber === 3
                ? `Hi team,\n\nSharing two Carebeau items that move especially well across ASEAN retail: our Spa Salt Scrub and Goat Milk Shower Cream, backed by Form D ATIGA duty support.\n\nMind if I send a short 1-page overview with starting MOQs?\n\n${signatureEn}`
                : `Hi team,\n\nOne quick thing I forgot to mention about Carebeau: our team prepares full local cosmetic registration documents and can ship a free sample box for ${shortCompany} to test.\n\nWould you like me to send a small sample set over?\n\n${signatureEn}`;

      const fallbackTh =
        lastMsg?.direction === "RECEIVED"
          ? `สวัสดีทีมงาน ${shortCompany} ครับ\n\nขอบคุณที่ตอบกลับครับ ผมยินดีส่งรายการสินค้า Carebeau ที่เหมาะกับตลาด ${cfg.name} พร้อมราคาโรงงานเบื้องต้น MOQ เริ่มต้น และตัวอย่างสินค้าให้ทีมลองเทสต์ดูครับ\n\nสะดวกให้ผมส่งรายการ 5 สินค้าหลักไปทางอีเมลก่อน หรือนัดคุยสั้นๆ 15 นาทีในสัปดาห์นี้ดีครับ\n\n${signatureTh}`
          : activeSequenceStep?.stepNumber === 5
            ? `สวัสดีทีมงาน ${shortCompany} ครับ\n\nดูเหมือนช่วงนี้ทีมอาจจะยังไม่ได้เปิดรับแบรนด์ Body Care จากไทยเพิ่ม ผมขออนุญาตปิดเรื่องนี้ไว้ก่อนนะครับ จะได้ไม่รบกวนต่อ\n\nหากไตรมาสหน้ากำลังมองหาโรงงานไทย ทักกลับมาได้ตลอดเลยครับ\n\n${signatureTh}`
            : activeSequenceStep?.stepNumber === 4
              ? `สวัสดีทีมงาน ${shortCompany} ครับ\n\nขออนุญาตเช็คสั้นๆ ครับ หากเรื่องคัดเลือกแบรนด์กลุ่ม Personal Care ใหม่อยู่ที่ท่านอื่นในทีม รบกวนแนะนำชื่อหรืออีเมลให้ผมหน่อยได้ไหมครับ\n\n${signatureTh}`
              : activeSequenceStep?.stepNumber === 3
                ? `สวัสดีทีมงาน ${shortCompany} ครับ\n\nขอแชร์สินค้าขายดี 2 ตัวของ Carebeau ในตลาดอาเซียนคือ Spa Salt Scrub และ Goat Milk Shower Cream พร้อมเอกสาร Form D ช่วยลดภาษีนำเข้า\n\nสะดวกให้ผมส่งไฟล์สรุป 1 หน้าพร้อม MOQ เริ่มต้นไปให้ดูไหมครับ\n\n${signatureTh}`
                : `สวัสดีทีมงาน ${shortCompany} ครับ\n\nลืมแจ้งไปครับว่าโรงงานเราเตรียมเอกสารจดแจ้ง อย. ปลายทางให้ครบ และยินดีส่ง Sample Box ของ Carebeau ไปให้ทีม ${shortCompany} ลองเทสต์ฟรีได้เลยครับ\n\nสะดวกให้ผมจัดส่งชุดตัวอย่างไปให้ลองไหมครับ\n\n${signatureTh}`;

      const fallback: AiReplySuggestionDto = {
        situationSummaryTh: [
          lastMsg
            ? lastMsg.direction === "RECEIVED"
              ? `ลูกค้าตอบกลับล่าสุดหัวข้อ "${lastMsg.subject}" — ควรตอบกลับเร็วภายใน 24 ชม.`
              : `เราส่งออกไปแล้ว ${sequenceState.outboundTouchCount} ครั้ง ยังไม่ได้รับคำตอบ — แนะนำใช้ ${activeSequenceStep?.label || "Step 2: Free Samples"}`
            : `ยังไม่มีประวัติอีเมลกับ ${shortCompany} ในระบบ Gmail`,
        ],
        recommendedStrategyTh:
          lastMsg?.direction === "RECEIVED"
            ? "ตอบรับประเด็นที่ลูกค้าถามตรงจุด เสนอส่งรายการสินค้า Carebeau 4-5 กลุ่มพร้อมตัวอย่างสินค้า และเปิดทางนัด Video Call หรือ Visit"
            : activeSequenceStep?.strategyTh ||
              "ส่ง Follow-up สั้นๆ เปลี่ยนมุมใหม่ (เสนอส่ง Sample ฟรี + เอกสารจดแจ้ง)",
        nextMoveTag:
          lastMsg?.direction === "RECEIVED"
            ? "Send Selection & Samples"
            : activeSequenceStep?.shortLabel || "Step 2 · Samples",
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
      `- Current Tracking Stage: ${entity.trackingStage || "PITCH_SENT"} | Goal: ${entity.trackingGoal || "OBM_DISTRIBUTOR"}`,
      `- Known Brands: ${Array.isArray(entity.carriedBrandsJson) ? (entity.carriedBrandsJson as string[]).join(", ") : "N/A"}`,
      `- Contacts: ${entity.contacts.map((c) => `${c.fullName || ""} (${c.jobTitle || ""}, ${c.email || ""})`).join(" ; ") || "N/A"}`,
      ``,
      liveSignalsBlock,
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
      ...(activeSequenceStep && lastMsg?.direction !== "RECEIVED"
        ? [
            "",
            `ACTIVE OUTBOUND SEQUENCE STEP (${activeSequenceStep.label} | prior unanswered touches=${sequenceState.outboundTouchCount}):`,
            activeSequenceStep.aiGoalEn,
            `CRITICAL: Never write "Just following up" or "Just checking in" without a fresh angle. Keep it concise, warm, and single-CTA.`,
          ]
        : []),
      ...(currentDraft ? ["", `CURRENT DRAFT IN COMPOSER:\n${currentDraft.slice(0, 2000)}`] : []),
      ...(refineNote ? ["", `REFINE INSTRUCTION: ${refineNote}`] : []),
      ...(userGuidance ? ["", `USER SPECIAL INSTRUCTION FOR THIS REPLY: ${userGuidance}`] : []),
      ...(learningBlock ? ["", learningBlock] : []),
      ``,
      `TASK:`,
      `1. Analyze the exact situation from the latest email(s) and produce 2-3 concise Thai bullet points (situationSummaryTh) explaining what the buyer is signaling (or if awaiting reply, what to do next).`,
      `2. Write a sharp, actionable commercial strategy in Thai (recommendedStrategyTh) tailored to SB Interlab's OBM-first Carebeau goal (avoid rival conflicts noted in dossier; focus on moving toward samples, video call, pricing negotiation, or on-site visit).`,
      `3. Pick a short English action badge (nextMoveTag, 2-4 words, e.g. "Answer & Send Samples", "Gentle Follow-Up", "Book Video Call", "Schedule Visit", "Negotiate MOQ").`,
      `4. Draft the EXACT reply email body in plain, warm, human Gmail English (replyBodyEn, 40-110 words for active replies or 30-65 words for unanswered follow-up bumps, NO signature at the bottom because we append it verbatim) and natural Thai translation (replyBodyTh, NO signature). Keep the exact sender name "${senderName}". Always end with ONE clear low-friction CTA.`,
      `5. Suggest replySubject (use "${defaultReSubject}" when replying to an existing thread) and replySubjectTh.`,
      ``,
      ENTERPRISE_B2B_OUTREACH_INSTINCT_RULES,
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
