import { NextResponse } from "next/server";
import { z } from "zod";
import { requirePlanAdmin } from "@/lib/plan/auth";
import {
  archiveExportLearningRule,
  listExportLearningPlaybook,
  pinManualExportLearningRule,
} from "@/lib/plan/export-ai-learning";

export const dynamic = "force-dynamic";

const LearningPostSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("PIN_RULE"),
    instructionText: z.string().trim().min(6).max(300),
    category: z.enum(["REPLY_STYLE", "ROUTING_RULE", "RISK_RULE"]).optional(),
    scopeKey: z.string().trim().max(40).optional(),
  }),
  z.object({
    action: z.literal("ARCHIVE_RULE"),
    ruleId: z.string().min(1),
  }),
]);

/**
 * GET /api/plan/ai-learning
 * Returns unified Export AI Self-Learning Playbook rules stored in the shared
 * CRM `AgentLearningRule` table (connected with /pipeline).
 */
export async function GET() {
  try {
    await requirePlanAdmin();
    const playbook = await listExportLearningPlaybook();
    return NextResponse.json(playbook);
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : "Failed to load AI learning playbook";
    const status = msg.includes("Forbidden")
      ? 403
      : msg.includes("Unauthorized")
        ? 401
        : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}

export async function POST(request: Request) {
  try {
    const actor = await requirePlanAdmin();
    const raw = await request.json().catch(() => null);
    const parsed = LearningPostSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid rule input" },
        { status: 400 }
      );
    }

    if (parsed.data.action === "PIN_RULE") {
      const rule = await pinManualExportLearningRule({
        instructionText: parsed.data.instructionText,
        category: parsed.data.category ?? "REPLY_STYLE",
        scopeKey: parsed.data.scopeKey || "DEPT:EXPORT",
        userId: actor.userId,
      });
      return NextResponse.json({ success: true, rule });
    }

    if (parsed.data.action === "ARCHIVE_RULE") {
      await archiveExportLearningRule(parsed.data.ruleId);
      return NextResponse.json({ success: true });
    }

    return NextResponse.json({ error: "Unsupported action" }, { status: 400 });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "AI learning action failed";
    const status = msg.includes("Forbidden")
      ? 403
      : msg.includes("Unauthorized")
        ? 401
        : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}
