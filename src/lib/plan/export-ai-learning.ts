import "server-only";

import type { AgentLearningRuleCategory, Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import { aiGateway } from "@/lib/ai/gateway";
import {
  selectActivePlaybookRulesForPrompt,
  type PlaybookRuleCandidate,
} from "@/lib/ai-agent/learning-policy";
import {
  normalizeLearningPattern,
  type AiLearningRuleCategory,
  type AiLearningRuleStatus,
} from "@/lib/ai-agent/types";
import { getResolvedExportApiSecrets } from "./config";
import { computeEditDiffSignificance } from "./core/inbound-lead-triage";

export const EXPORT_DEPT_SCOPE = "DEPT:EXPORT";

export interface ExportLearningRuleDto {
  id: string;
  scopeKey: string;
  category: string;
  status: string;
  instructionText: string;
  sourceSummary: string | null;
  approveCount: number;
  editCount: number;
  rejectCount: number;
  isPinned: boolean;
  updatedAt: string;
}

export interface ExportLearningPlaybookResponse {
  rules: ExportLearningRuleDto[];
  recentEditPairsCount: number;
  feedbackCount: number;
}

/**
 * Loads bounded Active Playbook Rules from the shared CRM `AgentLearningRule` table
 * (unified with /pipeline!) + up to 2 dynamic few-shot examples from real Export Sales edits.
 * Strictly capped <= 1,100 chars so prompt tokens never grow over years of operation.
 */
export async function fetchExportLearningPromptBlock(params: {
  countryCode?: string | null;
  aiCategory?: string | null;
}): Promise<string> {
  const scopes = ["GLOBAL", EXPORT_DEPT_SCOPE];
  const cc = params.countryCode?.trim().toUpperCase();
  if (cc && /^[A-Z]{2}$/.test(cc)) {
    scopes.push(`COUNTRY:${cc}`);
  }

  const [rawRules, recentEdits] = await Promise.all([
    prisma.agentLearningRule.findMany({
      where: {
        status: "ACTIVE",
        scopeKey: { in: scopes },
        category: { in: ["REPLY_STYLE", "ROUTING_RULE", "RISK_RULE"] },
      },
      orderBy: [{ isPinned: "desc" }, { lastUsedAt: "desc" }],
      take: 30,
      select: {
        id: true,
        scopeKey: true,
        category: true,
        status: true,
        normalizedPattern: true,
        instructionText: true,
        approveCount: true,
        editCount: true,
        rejectCount: true,
        isPinned: true,
        lastUsedAt: true,
      },
    }),
    prisma.exportInboundEmailLog.findMany({
      where: {
        aiDraftText: { not: null },
        finalSentText: { not: null },
      },
      orderBy: { sentAt: "desc" },
      take: 15,
      select: {
        countryCode: true,
        aiCategory: true,
        aiDraftText: true,
        finalSentText: true,
      },
    }),
  ]);

  const candidates: PlaybookRuleCandidate[] = rawRules.map((r) => ({
    id: r.id,
    scopeKey: r.scopeKey,
    category: r.category as AiLearningRuleCategory,
    status: r.status as AiLearningRuleStatus,
    normalizedPattern: r.normalizedPattern,
    instructionText: r.instructionText,
    approveCount: r.approveCount,
    editCount: r.editCount,
    rejectCount: r.rejectCount,
    isPinned: r.isPinned,
    lastUsedAt: r.lastUsedAt,
  }));

  const { positiveRules, negativeRules } = selectActivePlaybookRulesForPrompt(
    candidates,
    { maxPositive: 8, maxNegative: 4 }
  );

  // Rank real human-edited replies matching country or category first
  const fewShots = recentEdits
    .filter((e) => computeEditDiffSignificance(e.aiDraftText, e.finalSentText).changed)
    .sort((a, b) => {
      const scoreA =
        (cc && a.countryCode === cc ? 4 : 0) +
        (params.aiCategory && a.aiCategory === params.aiCategory ? 3 : 0);
      const scoreB =
        (cc && b.countryCode === cc ? 4 : 0) +
        (params.aiCategory && b.aiCategory === params.aiCategory ? 3 : 0);
      return scoreB - scoreA;
    })
    .slice(0, 2);

  const lines: string[] = [];
  if (positiveRules.length > 0) {
    lines.push("SB EXPORT SELF-LEARNED PLAYBOOK RULES (FOLLOW STRICTLY):");
    for (const r of positiveRules) {
      lines.push(`- [${r.scopeKey}/${r.category}] ${r.instructionText}`);
    }
  }
  if (negativeRules.length > 0) {
    lines.push("AVOID THESE PATTERNS:");
    for (const r of negativeRules) {
      lines.push(`- ${r.instructionText}`);
    }
  }
  if (fewShots.length > 0) {
    lines.push("REAL HUMAN-EDITED REPLY STYLE EXAMPLES (MIRROR THIS TONE):");
    for (const ex of fewShots) {
      const tag = [ex.countryCode, ex.aiCategory].filter(Boolean).join("/");
      lines.push(
        `- (${tag || "Export"}) Team sent: "${(ex.finalSentText || "").replace(/\s+/g, " ").trim().slice(0, 190)}"`
      );
    }
  }

  return lines.join("\n").slice(0, 1200);
}

/**
 * Records when Export Sales approves or edits an AI-drafted email before sending.
 * Non-blocking: reinforces active rules on clean send, or extracts a reusable rule
 * via Gemini when a meaningful human correction occurs.
 */
export async function recordExportReplyEditDiff(params: {
  countryCode?: string | null;
  aiCategory?: string | null;
  aiDraft: string;
  finalSent: string;
  userId?: string | null;
}): Promise<{ learned: boolean; ruleId?: string }> {
  const diff = computeEditDiffSignificance(params.aiDraft, params.finalSent);
  if (!diff.changed) {
    // Clean approval without edit -> reinforce top active export reply rules lightly
    await prisma.agentLearningRule
      .updateMany({
        where: {
          status: "ACTIVE",
          scopeKey: EXPORT_DEPT_SCOPE,
          category: "REPLY_STYLE",
        },
        data: {
          approveCount: { increment: 1 },
          lastUsedAt: new Date(),
        },
      })
      .catch(() => undefined);
    return { learned: false };
  }

  const secrets = await getResolvedExportApiSecrets();
  const geminiKey =
    secrets.geminiApiKey ||
    process.env.GOOGLE_GEMINI_API_KEY ||
    process.env.GEMINI_API_KEY ||
    "";
  if (!geminiKey.trim()) return { learned: false };

  const cc = params.countryCode?.trim().toUpperCase();
  const allowedScopes = [
    EXPORT_DEPT_SCOPE,
    "GLOBAL",
    ...(cc && /^[A-Z]{2}$/.test(cc) ? [`COUNTRY:${cc}`] : []),
  ];

  const existing = await prisma.agentLearningRule.findMany({
    where: {
      status: "ACTIVE",
      scopeKey: { in: allowedScopes },
      category: { in: ["REPLY_STYLE", "ROUTING_RULE"] },
    },
    take: 15,
    select: { id: true, scopeKey: true, category: true, instructionText: true },
  });

  const prompt = [
    `Compare an AI-drafted export sales email vs the FINAL email edited and sent by SB Interlab's Export Manager.`,
    `Extract AT MOST ONE concise, reusable long-term rule (1 sentence, no specific customer names or dates) ONLY if the edit reveals a real policy/tone/routing preference (e.g., how to handle retail buyers in Vietnam, avoiding FOB prices in first email, asking for MOQ/channels, preferred closing style).`,
    `If the edit is just minor wording polish, return action="IGNORE".`,
    ``,
    `Context: Country=${cc || "Unknown"} | Category=${params.aiCategory || "B2B"}`,
    `Allowed Scopes: ${allowedScopes.join(", ")}`,
    `Existing Rules:`,
    existing.map((r) => `- [${r.id}] (${r.scopeKey}/${r.category}) ${r.instructionText}`).join("\n") || "(none)",
    ``,
    `AI DRAFT:`,
    params.aiDraft.slice(0, 700),
    ``,
    `FINAL HUMAN-SENT EMAIL:`,
    params.finalSent.slice(0, 700),
  ].join("\n");

  const schema = {
    type: "OBJECT",
    properties: {
      action: {
        type: "STRING",
        enum: ["IGNORE", "REINFORCE", "PROPOSE_NEW"],
      },
      targetRuleId: { type: "STRING" },
      scopeKey: { type: "STRING" },
      category: { type: "STRING", enum: ["REPLY_STYLE", "ROUTING_RULE"] },
      instructionText: { type: "STRING" },
      reason: { type: "STRING" },
    },
    required: ["action", "reason"],
  };

  try {
    const res = await aiGateway.getAdapter("GOOGLE_GEMINI").generateStructured<{
      action: "IGNORE" | "REINFORCE" | "PROPOSE_NEW";
      targetRuleId?: string;
      scopeKey?: string;
      category?: "REPLY_STYLE" | "ROUTING_RULE";
      instructionText?: string;
      reason: string;
    }>({
      providerKey: "GOOGLE_GEMINI",
      modelId: "gemini-3.1-flash-lite",
      usageFeature: "radar_inbound_triage",
      secretKey: geminiKey.trim(),
      prompt,
      schema,
      temperature: 0.1,
      maxOutputTokens: 240,
      timeoutMs: 10_000,
    });

    const d = res.data;
    if (d.action === "REINFORCE" && d.targetRuleId) {
      const hit = existing.find((e) => e.id === d.targetRuleId);
      if (hit) {
        await prisma.agentLearningRule.update({
          where: { id: hit.id },
          data: { editCount: { increment: 1 }, lastUsedAt: new Date() },
        });
        return { learned: true, ruleId: hit.id };
      }
    }

    if (
      d.action === "PROPOSE_NEW" &&
      d.instructionText &&
      d.instructionText.trim().length >= 10
    ) {
      const scopeKey = allowedScopes.includes(d.scopeKey || "")
        ? (d.scopeKey as string)
        : EXPORT_DEPT_SCOPE;
      const category: AgentLearningRuleCategory =
        d.category === "ROUTING_RULE" ? "ROUTING_RULE" : "REPLY_STYLE";
      const cleanInstruction = d.instructionText.trim().slice(0, 280);
      const normalizedPattern = normalizeLearningPattern(cleanInstruction).slice(0, 140);
      if (!normalizedPattern) return { learned: false };

      const upserted = await prisma.agentLearningRule.upsert({
        where: {
          scopeKey_category_normalizedPattern: {
            scopeKey,
            category,
            normalizedPattern,
          },
        },
        create: {
          scopeKey,
          category,
          status: "ACTIVE",
          normalizedPattern,
          instructionText: cleanInstruction,
          sourceSummary: (d.reason || "Learned from Export Sales reply edit").slice(0, 220),
          rawExamples: [
            {
              before: params.aiDraft.slice(0, 180),
              after: params.finalSent.slice(0, 180),
              capturedAt: new Date().toISOString(),
            },
          ] as Prisma.InputJsonValue,
          editCount: 1,
          createdById: params.userId || null,
          lastUsedAt: new Date(),
        },
        update: {
          editCount: { increment: 1 },
          status: "ACTIVE",
          lastUsedAt: new Date(),
        },
        select: { id: true },
      });
      return { learned: true, ruleId: upserted.id };
    }
  } catch {
    // Non-blocking best-effort learning
  }

  return { learned: false };
}

export async function pinManualExportLearningRule(params: {
  instructionText: string;
  category?: "REPLY_STYLE" | "ROUTING_RULE" | "RISK_RULE";
  scopeKey?: string;
  userId: string;
}): Promise<ExportLearningRuleDto> {
  const cleanInstruction = params.instructionText.trim().slice(0, 300);
  if (cleanInstruction.length < 6) {
    throw new Error("Rule instruction must be at least 6 characters.");
  }
  const scopeKey = params.scopeKey?.trim() || EXPORT_DEPT_SCOPE;
  const category: AgentLearningRuleCategory = params.category ?? "REPLY_STYLE";
  const normalizedPattern = normalizeLearningPattern(cleanInstruction).slice(0, 140);

  const row = await prisma.agentLearningRule.upsert({
    where: {
      scopeKey_category_normalizedPattern: {
        scopeKey,
        category,
        normalizedPattern,
      },
    },
    create: {
      scopeKey,
      category,
      status: "ACTIVE",
      normalizedPattern,
      instructionText: cleanInstruction,
      sourceSummary: "Pinned manually by Export Sales",
      isPinned: true,
      approveCount: 1,
      createdById: params.userId,
      reviewedById: params.userId,
      reviewedAt: new Date(),
      lastUsedAt: new Date(),
    },
    update: {
      instructionText: cleanInstruction,
      status: "ACTIVE",
      isPinned: true,
      reviewedById: params.userId,
      reviewedAt: new Date(),
      lastUsedAt: new Date(),
    },
  });

  return {
    id: row.id,
    scopeKey: row.scopeKey,
    category: row.category,
    status: row.status,
    instructionText: row.instructionText,
    sourceSummary: row.sourceSummary,
    approveCount: row.approveCount,
    editCount: row.editCount,
    rejectCount: row.rejectCount,
    isPinned: row.isPinned,
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function listExportLearningPlaybook(): Promise<ExportLearningPlaybookResponse> {
  const [rules, recentEditPairsCount, feedbackCount] = await Promise.all([
    prisma.agentLearningRule.findMany({
      where: {
        status: "ACTIVE",
        OR: [
          { scopeKey: EXPORT_DEPT_SCOPE },
          { scopeKey: "GLOBAL" },
          { scopeKey: { startsWith: "COUNTRY:" } },
        ],
        category: { in: ["REPLY_STYLE", "ROUTING_RULE", "RISK_RULE"] },
      },
      orderBy: [{ isPinned: "desc" }, { editCount: "desc" }, { lastUsedAt: "desc" }],
      take: 40,
    }),
    prisma.exportInboundEmailLog.count({
      where: { aiDraftText: { not: null }, finalSentText: { not: null } },
    }),
    prisma.exportInboundEmailLog.count({
      where: { humanFeedback: { not: null } },
    }),
  ]);

  return {
    rules: rules.map((r) => ({
      id: r.id,
      scopeKey: r.scopeKey,
      category: r.category,
      status: r.status,
      instructionText: r.instructionText,
      sourceSummary: r.sourceSummary,
      approveCount: r.approveCount,
      editCount: r.editCount,
      rejectCount: r.rejectCount,
      isPinned: r.isPinned,
      updatedAt: r.updatedAt.toISOString(),
    })),
    recentEditPairsCount,
    feedbackCount,
  };
}

export async function archiveExportLearningRule(ruleId: string): Promise<void> {
  await prisma.agentLearningRule.update({
    where: { id: ruleId },
    data: { status: "ARCHIVED", isPinned: false },
  });
}
