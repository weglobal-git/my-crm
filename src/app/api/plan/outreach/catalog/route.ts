import { NextRequest, NextResponse } from "next/server";
import { requirePlanAdmin } from "@/lib/plan/auth";
import {
  createOrReuseTrackedCatalogLink,
  getEntityOutreachTrackingSummary,
  resolvePublicTrackingOrigin,
} from "@/lib/plan/outreach-tracking-server";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    await requirePlanAdmin();
    const entityId = request.nextUrl.searchParams.get("entityId")?.trim() || "";
    if (!entityId) {
      return NextResponse.json({ error: "entityId is required" }, { status: 400 });
    }
    const origin = resolvePublicTrackingOrigin(request.nextUrl.origin);
    const summary = await getEntityOutreachTrackingSummary(entityId, origin);
    return NextResponse.json(summary);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to load outreach tracking";
    const status = msg.includes("Forbidden") ? 403 : msg.includes("Unauthorized") ? 401 : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}

export async function POST(request: NextRequest) {
  try {
    const actor = await requirePlanAdmin();
    const body = (await request.json().catch(() => ({}))) as {
      entityId?: string;
      forceNew?: boolean;
    };
    const entityId = typeof body.entityId === "string" ? body.entityId.trim() : "";
    if (!entityId) {
      return NextResponse.json({ error: "entityId is required" }, { status: 400 });
    }
    const origin = resolvePublicTrackingOrigin(request.nextUrl.origin);
    const created = await createOrReuseTrackedCatalogLink({
      entityId,
      userId: actor.userId,
      origin,
      forceNew: Boolean(body.forceNew),
    });
    return NextResponse.json({ success: true, ...created });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to create catalog link";
    const status = msg.includes("Forbidden")
      ? 403
      : msg.includes("Unauthorized")
        ? 401
        : msg.includes("not found")
          ? 404
          : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}
