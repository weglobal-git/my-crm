import { NextRequest, NextResponse } from "next/server";
import { requirePlanAdmin } from "@/lib/plan/auth";
import { fetchEntityGmailHistory } from "@/lib/plan/gmail-client";

export const dynamic = "force-dynamic";

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    await requirePlanAdmin();
    const { id } = await context.params;
    if (!id) {
      return NextResponse.json({ error: "Missing entity id" }, { status: 400 });
    }
    const history = await fetchEntityGmailHistory(id);
    return NextResponse.json(history);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to load Gmail history";
    const status = msg.includes("Forbidden")
      ? 403
      : msg.includes("Unauthorized")
        ? 401
        : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}
