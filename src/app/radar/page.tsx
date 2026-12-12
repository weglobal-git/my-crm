import { redirect } from "next/navigation";
import "maplibre-gl/dist/maplibre-gl.css";
import { resolveAccessContext } from "@/lib/access/access-context";
import { canUserAccessPlan } from "@/lib/plan/auth";
import { getCachedExportPlanSnapshot } from "@/lib/plan/plan-snapshot-cache";
import { getExportTrackingSnapshot } from "@/lib/plan/tracking-snapshot";
import type { MarketPlatform } from "@/lib/plan/constants";
import {
  PlanWorkspaceShell,
  type PlanWorkspaceMode,
} from "@/components/plan/PlanWorkspaceShell";

export const dynamic = "force-dynamic";

export default async function ExportRadarPage({
  searchParams,
}: {
  searchParams?: Promise<{
    view?: string | string[];
    year?: string | string[];
    month?: string | string[];
    hs?: string | string[];
    country?: string | string[];
    platform?: string | string[];
  }>;
}) {
  let allowed = false;
  try {
    const ctx = await resolveAccessContext();
    allowed = await canUserAccessPlan(ctx);
  } catch {
    allowed = false;
  }
  if (!allowed) {
    redirect("/");
  }

  const resolved = await searchParams;
  const viewStr = typeof resolved?.view === "string" ? resolved.view.toLowerCase() : "";
  const initialMode: PlanWorkspaceMode = viewStr === "markets" ? "markets" : "tracking";

  const yearStr = typeof resolved?.year === "string" ? resolved.year : undefined;
  const monthStr = typeof resolved?.month === "string" ? resolved.month : undefined;
  const hsCode = typeof resolved?.hs === "string" ? resolved.hs : "ALL";
  const country = typeof resolved?.country === "string" ? resolved.country : null;
  const platform = (
    typeof resolved?.platform === "string" ? resolved.platform : "ALL"
  ) as MarketPlatform;

  const [initialSnapshot, initialTracking] = await Promise.all([
    getCachedExportPlanSnapshot({
      year: yearStr ? parseInt(yearStr, 10) : undefined,
      month: monthStr ? parseInt(monthStr, 10) : undefined,
      hsCode,
      country,
      platform,
    }),
    getExportTrackingSnapshot(),
  ]);

  return (
    <PlanWorkspaceShell
      initialMode={initialMode}
      initialSnapshot={initialSnapshot}
      initialTracking={initialTracking}
    />
  );
}
