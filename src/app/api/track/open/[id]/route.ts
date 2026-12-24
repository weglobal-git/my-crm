import { NextRequest, NextResponse } from "next/server";
import { recordEmailOpenPixelHit } from "@/lib/plan/outreach-bounce-server";

export const dynamic = "force-dynamic";

// Transparent 1x1 GIF (43 bytes)
const TRANSPARENT_1X1_GIF = Buffer.from(
  "R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7",
  "base64"
);

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  if (id) {
    const userAgent = request.headers.get("user-agent");
    await recordEmailOpenPixelHit({ activityId: id, userAgent }).catch(() => undefined);
  }

  return new NextResponse(TRANSPARENT_1X1_GIF, {
    status: 200,
    headers: {
      "Content-Type": "image/gif",
      "Content-Length": String(TRANSPARENT_1X1_GIF.length),
      "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0",
      Pragma: "no-cache",
      Expires: "0",
    },
  });
}
