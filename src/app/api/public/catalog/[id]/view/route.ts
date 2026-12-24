import { NextRequest, NextResponse } from "next/server";
import { recordCatalogSheetView } from "@/lib/plan/outreach-tracking-server";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const body = (await request.json().catch(() => ({}))) as {
      sessionId?: string;
      durationSec?: number;
      clickedItem?: string | null;
    };
    const sessionId = typeof body.sessionId === "string" ? body.sessionId.trim() : "";
    if (!id || !sessionId) {
      return NextResponse.json({ ok: false }, { status: 400 });
    }
    const userAgent = request.headers.get("user-agent");
    const result = await recordCatalogSheetView({
      catalogId: id,
      sessionId,
      durationSec: typeof body.durationSec === "number" ? body.durationSec : 2,
      clickedItem: typeof body.clickedItem === "string" ? body.clickedItem : null,
      userAgent,
    });
    return NextResponse.json({ ok: true, recorded: result.recorded });
  } catch {
    return NextResponse.json({ ok: false }, { status: 200 });
  }
}
