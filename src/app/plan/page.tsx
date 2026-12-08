import { redirect } from "next/navigation";
import { getCachedServerSession } from "@/lib/auth";
import { isPlanAdminRole } from "@/lib/plan/auth";
import { getExportPlanSnapshot } from "@/lib/plan/plan-snapshot";
import type { MarketPlatform } from "@/lib/plan/constants";
import { ExportPlanView } from "@/components/plan/ExportPlanView";

export const dynamic = "force-dynamic";

export default async function ExportPlanPage({
  searchParams,
}: {
  searchParams?: Promise<{
    year?: string | string[];
    month?: string | string[];
    hs?: string | string[];
    country?: string | string[];
    platform?: string | string[];
  }>;
}) {
  const session = await getCachedServerSession();
  if (!session?.user?.id || !isPlanAdminRole(session.user.role)) {
    redirect("/");
  }

  const resolved = await searchParams;
  const yearStr = typeof resolved?.year === "string" ? resolved.year : undefined;
  const monthStr = typeof resolved?.month === "string" ? resolved.month : undefined;
  const hsCode = typeof resolved?.hs === "string" ? resolved.hs : "ALL";
  const country = typeof resolved?.country === "string" ? resolved.country : null;
  const platform = (typeof resolved?.platform === "string" ? resolved.platform : "ALL") as MarketPlatform;

  const initialSnapshot = await getExportPlanSnapshot({
    year: yearStr ? parseInt(yearStr, 10) : undefined,
    month: monthStr ? parseInt(monthStr, 10) : undefined,
    hsCode,
    country,
    platform,
  });

  return <ExportPlanView initialSnapshot={initialSnapshot} />;
}
