import { NextRequest, NextResponse } from "next/server";
import { executeGlobalSearch } from "@/lib/search/global-search-server";

export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = {
  "Cache-Control": "private, no-store",
} as const;

export async function GET(req: NextRequest) {
  try {
    const rawQ = req.nextUrl.searchParams.get("q") ?? "";
    const query = rawQ.slice(0, 120);
    const data = await executeGlobalSearch(query);
    return NextResponse.json(data, { headers: NO_STORE_HEADERS });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Global search failed";
    const status =
      message === "Unauthorized"
        ? 401
        : message === "Forbidden" || message.startsWith("Forbidden")
        ? 403
        : 500;
    return NextResponse.json(
      { error: status === 500 ? "Global search failed" : message },
      { status, headers: NO_STORE_HEADERS }
    );
  }
}
